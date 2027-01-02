// ─── Worker batch ARKX Animasi (server-side) ───────────────────────────────
//
// Dulu batch 3/4/6 scene ARKX Animasi hanya hidup di browser: tab ditutup →
// job mati, scene yang belum jalan tidak pernah dibuat, dan penggabungan
// ffmpeg hilang. Sekarang satu baris `animasi_batch` + baris scene per scene
// diproses worker server (pola yang sama dengan affiliateBulkWorker):
//   1. klaim scene (queued → generating) lewat UPDATE bersyarat;
//   2. potong wallet ARKX Nxbot lewat potongSaldoNexabotServer (usage_id
//      disimpan supaya refund idempoten); admin tidak dipotong;
//   3. cek kelayakan sesi cookie server, lalu submit lewat sesi cookie pool
//      ARKX Nxbot (sama seperti Affiliate Automation), tunggu lane bebas bila
//      MODEL_BUSY;
//   4. simpan upstream_job_id + account_id SEBELUM poll, supaya restart server
//      melanjutkan poll yang sama, bukan submit ulang;
//   5. poll sampai selesai/gagal, unduh hasil, buat voice-over TTS (mode
//      narasi), tempel suara + subtitle + musik via ffmpeg server, simpan
//      permanen (storeMedia);
//   6. setelah semua scene selesai, gabung via ffmpeg dan simpan hasil akhir.
//
// Refund:
//   - gagal SEBELUM job dibuat secara PASTI (submit ditolak eksplisit,
//     lane tenggat) → saldo scene direfund (autoRefundUsage, idempoten).
//   - submit AMBIGU (timeout/5xx/2xx tanpa job id: job mungkin sudah
//     terbentuk di pool tanpa id) → saldo DITAHAN, scene error dengan
//     penanda terstruktur [submit-ambigu:<epochMs>] di field error
//     (tidak ada kolom bebas di animasi_batch_scene). Retry TIDAK boleh
//     submit baru selama tenggat rekonsiliasi 30 menit (kredit pool
//     bisa dobel); sesudah tenggat penyapu berkala merefund usage dan
//     membuka kunci, baru submit baru boleh. Admin tanpa usage sama:
//     terkunci selama tenggat, dibuka penyapu tanpa refund.
//   - job upstream menyatakan gagal → Nxbot sendiri mengembalikan kredit akun
//     server; wallet member ikut direfund.
//   - timeout/belum jelas SETELAH job dibuat → TIDAK direfund; scene ditandai
//     error dengan usage_id + upstream_job_id UTUH. Retry scene seperti itu
//     adalah REKONSILIASI: poll/unduh job yang SAMA, tanpa potong saldo dan
//     tanpa submit baru (antrekanUlangSceneBatch) — bukan terkunci 409
//     selamanya padahal member sudah membayar dan belum menerima video.
//     Job yang ternyata gagal saat rekonsiliasi direfund di cabang poll,
//     sesudah itu retry berikutnya submit baru seperti biasa.
//   - scene sukses di upstream tetapi gagal diunduh/disimpan → sama:
//     video_url hasil disimpan sebelum unduh, error mempertahankan
//     usage/job, Retry mengambil job yang sama tanpa charge dobel.
// STOP kooperatif: run 'stopping' → scene in-flight dibatalkan (refund bila
// belum ada job, atau error rekonsiliasi bila sudah), scene antre = stopped,
// scene generating yatim (stop + restart, tidak ada run yang memprosesnya)
// ditandai error yang bisa di-retry, bukan generating selamanya.
// Finalisasi batch (failed/done/stopped) atomik terhadap retry: retry yang
// masuk saat worker memfinalisasi membuat finalisasi batal dan antrean
// dipindai ulang, bukan scene queued yatim di batch final.
import { createHash } from 'node:crypto'
import db from '../db.js'
import { potongSaldoNexabotServer } from '../routes/nexabotWallet.js'
import { autoRefundUsage } from './autoRefund.js'
import {
  fetchNexabotOmniDownloadSession,
  fetchNexabotOmniStatusSession,
  nexabotOmniSessionAvailability,
  submitNexabotOmniSession,
  validateNexabotPayload,
  validateOmniFlashPayload,
} from './arkxNexabot.js'
import { serverAccounts, serverCookieEligible } from './nexabotAccounts.js'
import { recordSessionUsage } from './nexabotUpstreamUsage.js'
import { nexabotSessionParallelism } from './nexabotQueueSettings.js'
import { storeMedia, makeSecureStorageKey, DISK_FILE_BASE, R2_OBJECT_BASE, UPLOAD_DIR, getR2Client, r2BucketName } from './mediaStorage.js'
import { durasiWavDetik, gabungVideoDariFile, gabungVideoDracinDariFile, rencanaSuaraScene, tempelSuaraVideo } from './ffmpegServer.js'
import { apakahTtsJobMati, buatVoiceoverNexabot } from './nexabotNaturalTts.js'
import { buatAss } from './shortsWorker.js'
import { cleanVideoWatermark, peringatanWatermarkBelumBersih } from './watermarkCleaner.js'
import { isAdminUser } from './nexabotChargeTicket.js'
import { amankanPromptAwalDracin, catatanRetrySafetyDracin, ditolakSafetyFilterDracin, lembutkanPromptSafetyDracin, MAKS_PROMPT_PAYLOAD_DRACIN, MAKS_RETRY_SAFETY_DRACIN, PESAN_SAFETY_FINAL_DRACIN } from '../../shared/dracinSafety.js'
import { fetchAman } from './unduhAman.js'
import { bersihkanEkorSceneDracin, hasilLolosTanpaBuktiVerifikasiDracin, teksDiharapkanDariVoiceoverDracin, verifikasiAudioSceneDracin } from './dracinVerifikasi.js'

const APP_URL = (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')
const TICK_MS = 5_000
const POLL_MS = 8_000
/** Jeda poll adaptif sama seperti Affiliate/Generate: rapat di awal supaya
 *  scene selesai terdeteksi cepat (poll rata 8 detik menambah jeda mati
 *  rata-rata 4 detik per scene), melonggar bila render memang lama. */
/** Pekerja scene = lane pool + ruang finalisasi. Pekerja memegang scene
 *  selama poll+unduh+cleaning+simpan; bila pekerja persis sebanyak lane,
 *  scene berikutnya baru submit sesudah scene sebelumnya SELESAI
 *  finalisasi padahal lane render-nya sudah bebas sejak upstream done
 *  (episode 6 scene 4 lane terasa lemot bergelombang). +2 pekerja ekstra
 *  menunggu lane lewat latch submit yang sama, jadi lane kosong langsung
 *  terisi tanpa oversubmit. Admin = member, Animasi = Dracin. */
export function konkurensiPekerjaScene(pool: number, totalScene: number): number {
  return Math.max(1, Math.min(Math.max(1, pool) + 2, Math.max(1, totalScene)))
}
export function jedaPollSceneBerikutnya(msBerlalu: number): number {
  if (msBerlalu < 60_000) return 2_000
  if (msBerlalu < 180_000) return 4_000
  return POLL_MS
}
// 10 menit, bukan 20: render sehat terukur <4 menit; lebih lama hampir
// pasti antre kuota upstream (insiden #2187 17m53s). Terminal + refund
// cepat lebih baik daripada scene menggantung lalu gagal juga.
const MAKS_POLL_MS = 10 * 60 * 1000
/**
 * Jendela status tidak terbaca (unknown) sebelum scene boleh divonis.
 * Dulu vonis hanya dari hitungan 12x gagal berurutan: poll adaptif
 * awal berjeda 2 detik, jadi 12x gagal cepat = ~24 detik lalu error
 * "Status tidak bisa dibaca 12x" (insiden dracin 28 Des 2026 15:56
 * WIB Scene 1+3, scene lain bersih) — padahal render sehat saja
 * 43-214 detik dan file upstream baru kedaluwarsa 30 menit sesudah
 * job selesai. Sekarang berbasis WAKTU: gangguan sesaat
 * (429/5xx/timeout/sesi ditolak) ditunggu 5 menit penuh, lalu
 * rekonsiliasi otomatis job yang sama (maks 2x, jeda 45s/2m) jauh
 * sebelum kedaluwarsa; job benar hilang (404/410 akun pembuat +
 * semua kandidat) diberi tenggang replikasi 2 menit, lalu terminal
 * refund + Ulangi scene saja. Admin = member, Animasi = Dracin
 * (satu worker yang sama).
 */
export const POLL_UNKNOWN_JENDELA_MS = 5 * 60 * 1000
export const POLL_JOB_HILANG_JENDELA_MS = 2 * 60 * 1000

export type KeputusanPollUnknown = 'tunggu' | 'hilang-terminal' | 'rekonsiliasi-otomatis'

export function putuskanPollUnknownScene(params: {
  gagalBeruntun: number
  unknownSejakMs: number
  sekarangMs: number
  jobHilang: boolean
}): KeputusanPollUnknown {
  const berlaluMs = Math.max(0, params.sekarangMs - params.unknownSejakMs)
  if (params.jobHilang) {
    return berlaluMs >= POLL_JOB_HILANG_JENDELA_MS ? 'hilang-terminal' : 'tunggu'
  }
  return berlaluMs >= POLL_UNKNOWN_JENDELA_MS ? 'rekonsiliasi-otomatis' : 'tunggu'
}
const SUBMIT_TENGGAT_MS = 10 * 60 * 1000
const tidur = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))

/** Penolakan submit yang wajar dicoba ulang: mesin render menolak, sibuk,
 *  atau error jaringan sesaat. 'ambiguous' TIDAK boleh diulang di sini sebab
 *  job mungkin sudah terbentuk tanpa id — jalurnya tahan saldo + penanda
 *  ambigu + tenggat rekonsiliasi (lihat header), BUKAN refund + submit baru. */
function submitBisaDiulang(submit: any): boolean {
  if (!submit || submit.ok === true) return false
  if (submit.ambiguous === true) return false
  const kode = String(submit.code || '')
  const pesan = String(submit.error || '').toLowerCase()
  return kode === 'MODEL_BUSY'
    || /ditolak mesin render|render.*ditolak|rate.?limit|429|timeout|sibuk|busy|temporarily|try again/i.test(pesan)
}

/** Jalan ulang fn sampai sukses atau percobaan habis (jeda misi bertambah). */
export async function cobaUlang<T>(
  percobaanMaks: number,
  fn: () => Promise<T>,
  jedaMs: (percobaan: number) => number = (n) => Math.min(15_000, 3_000 * 2 ** n),
): Promise<T> {
  let terakhir: any = null
  for (let percobaan = 0; percobaan < percobaanMaks; percobaan++) {
    try {
      return await fn()
    } catch (e: any) {
      terakhir = e
      // Penolakan permanen (mis. SSRF guard) tidak akan berubah diulang.
      if (e?.nonRetryable) break
      if (percobaan >= percobaanMaks - 1) break
      await tidur(jedaMs(percobaan))
    }
  }
  throw terakhir
}

/** Batas keras finalisasi per scene Animasi + Drama Cina (samakan dengan
 *  Generate Omni commit 5b2a5d8, insiden #2167 FINALIZING >4 menit):
 *  bersihkan watermark + verifikasi/suara + simpan total <=300 detik (30 Des 2026: 60 detik terbukti mustahil saat 3 scene selesai bersamaan dan cleaner antre; server 15 vCPU),
 *  lewat itu terminal jujur (error retry finishing job yang sama tanpa
 *  potong baru), tidak menggantung, tidak simpan berwatermark.
 *  Lapisan di dalamnya juga dibatasi: simpan 15 detik, cleaning satu
 *  lintasan (slot child 5s + child 40s + engine 30s di
 *  watermarkCleaner), satu geometri terbaik.
 *
 *  Unduh hasil upstream SENGAJA di luar budget 60 detik itu (insiden
 *  dracin 28 Des 2026 08:08 WIB: Scene 1,2,4,5 "hasil sudah jadi
 *  tetapi gagal diunduh"): scene 1080p 15 detik belasan MB dan 4-6
 *  scene selesai bersamaan berebut bandwidth upstream, jadi timeout
 *  unduh 15 detik per percobaan di dalam budget 60 detik membunuh
 *  unduhan yang sebenarnya sehat (sebelum ee44e7f unduh 60s x3).
 *  Unduh dapat budget sendiri yang realistis tapi tetap terminal:
 *  total <=120 detik, per percobaan <=45 detik, maks 3 percobaan
 *  bergantian sumber (URL hasil <-> endpoint download sesi) supaya
 *  satu sumber lambat tidak menelan semua percobaan. */
export const FINALISASI_SCENE_DEADLINE_MS = 600_000
export const UNDUH_SCENE_TIMEOUT_MS = 15_000
export const SIMPAN_SCENE_TIMEOUT_MS = 15_000
export const UNDUH_HASIL_SCENE_DEADLINE_MS = 120_000
export const UNDUH_HASIL_SCENE_PERCOBAAN_TIMEOUT_MS = 45_000

export interface DepsUnduhHasilScene {
  hasilUrl: string
  /** Unduh dari URL hasil upstream dengan timeout per percobaan. */
  unduhUrl: (url: string, timeoutMs: number) => Promise<Buffer>
  /** Unduh dari endpoint download sesi cookie dengan timeout per percobaan. */
  unduhSesi: (timeoutMs: number) => Promise<Buffer>
  /** Poll ulang status upstream untuk URL hasil segar (status sukses bisa
   *  tiba sebelum URL/file hasil siap diunduh). */
  segarkanHasilUrl?: () => Promise<string>
  deadlineMs?: number
  percobaanTimeoutMs?: number
  tidur?: (ms: number) => Promise<void>
  /** Abort deadline finalisasi: berhenti di antara percobaan/jeda. */
  signal?: AbortSignal
}

/**
 * Unduh buffer hasil scene yang sudah jadi di upstream, andal di dalam
 * budget unduh sendiri. Status sukses upstream bisa tiba SEBELUM file
 * hasil siap diunduh (insiden dracin 28 Des 2026 15:06 WIB Scene 4:
 * "unduhan upstream tidak tersedia" sementara Scene 2/5/6 bersih):
 * percobaan gagal-cepat (404/409/kosong) bukan vonis terminal, jadi
 * unduhan ditunggu + diulang otomatis bergantian sumber (URL hasil
 * <-> endpoint sesi) dengan jeda membesar 2s/4s/8s/15s dan URL hasil
 * disegarkan lewat poll ulang, sampai file siap atau budget habis.
 * Dulu maks 3 percobaan jeda 1-2 detik: file belum siap beberapa detik
 * saja langsung error dan user dipaksa Retry manual berulang.
 * Timeout tiap percobaan = min(45 detik, sisa budget); unduhan lambat
 * tapi sehat tetap muat, budget habis tetap terminal. Buffer kosong
 * dianggap gagal. Melempar error terakhir (dengan sebab HTTP) bila
 * semua percobaan gagal; pemanggil membedakan 404 persisten sesudah
 * jendela tunggu penuh (job hilang, refund terminal) dari gangguan
 * sesaat (Retry job yang sama tanpa potong baru).
 *
 * HTTP 410 BEDA dari 404/409: upstream menghapus file hasil 30 menit
 * sesudah job selesai (lihat pesanErrorUpstream di routes/nexabot),
 * jadi 410 = file sudah kedaluwarsa permanen, bukan belum siap.
 * Insiden dracin 28 Des 2026 15:17 WIB Scene 1/3/4: unduhan awal
 * gagal, user Retry sesudah jendela 30 menit lewat, semua sumber
 * menjawab 410, tetapi kode hanya mengenal 404 sebagai terminal —
 * scene terjebak "tekan Retry" selamanya dan masalah terasa berulang
 * tiga kali. Karena itu 410 tidak ditunggu: sumber lain dicoba
 * SEKETIKA (URL mati belum tentu endpoint sesi ikut mati), dan bila
 * kedua sumber 410 (atau tidak ada URL dan sesi 410) langsung
 * terminal supaya pemanggil refund + generate ulang scene saja.
 */
export async function unduhHasilScene(deps: DepsUnduhHasilScene): Promise<Buffer> {
  const deadlineMs = deps.deadlineMs ?? UNDUH_HASIL_SCENE_DEADLINE_MS
  const percobaanTimeoutMs = deps.percobaanTimeoutMs ?? UNDUH_HASIL_SCENE_PERCOBAAN_TIMEOUT_MS
  const tidurFn = deps.tidur ?? tidur
  const mulai = Date.now()
  let hasilUrl = deps.hasilUrl
  // Sisa budget di bawah ambang ini tidak layak memulai percobaan baru.
  const ambangSisaMs = Math.min(5_000, deadlineMs / 4)
  let terakhir: unknown = new Error('unduhan upstream tidak tersedia')
  const MAKS_PERCOBAAN = 8
  // Sumber yang sudah menjawab 410 (file kedaluwarsa permanen): tidak
  // dicoba lagi, tidak ditunggu. Kedua sumber 410 = terminal seketika.
  const sumber410 = new Set<'url' | 'sesi'>()
  for (let percobaan = 0; percobaan < MAKS_PERCOBAAN; percobaan++) {
    if (deps.signal?.aborted) throw new Error('unduh hasil scene dibatalkan (deadline finalisasi habis)')
    const sisaMs = deadlineMs - (Date.now() - mulai)
    if (sisaMs < ambangSisaMs) break
    // Segarkan URL hasil sebelum percobaan ulang / bila belum ada:
    // poll sukses pertama bisa tanpa URL atau URL-nya belum aktif.
    if (percobaan > 0 && deps.segarkanHasilUrl) {
      try {
        const segar = await deps.segarkanHasilUrl()
        if (segar) hasilUrl = segar
      } catch { /* URL lama/sesi tetap dicoba */ }
    }
    // Bergantian sumber, tetapi lewati sumber yang sudah 410: URL
    // kedaluwarsa tidak hidup lagi hanya karena ditunggu/di-poll ulang
    // (poll memberi URL yang sama yang sudah mati).
    let pakaiUrl = !!hasilUrl && percobaan % 2 === 0
    if (pakaiUrl && sumber410.has('url')) pakaiUrl = false
    if (!pakaiUrl && sumber410.has('sesi') && hasilUrl && !sumber410.has('url')) pakaiUrl = true
    const timeoutMs = Math.min(percobaanTimeoutMs, deadlineMs - (Date.now() - mulai))
    if (timeoutMs < ambangSisaMs) break
    let kena410 = false
    try {
      const buf = pakaiUrl
        ? await deps.unduhUrl(hasilUrl, timeoutMs)
        : await deps.unduhSesi(timeoutMs)
      if (buf.length > 0 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return buf
      terakhir = new Error(buf.length > 0 ? 'unduhan upstream bukan MP4 valid' : 'unduhan upstream kosong')
    } catch (e) {
      terakhir = e
      if (/HTTP 410\b/.test(String((e as Error)?.message || e))) {
        kena410 = true
        sumber410.add(pakaiUrl ? 'url' : 'sesi')
        // Kedua sumber kedaluwarsa (atau satu-satunya sumber): file
        // benar hilang, terminal sekarang — jangan habiskan budget
        // 120 detik dan jangan suruh user Retry job yang sama.
        if (sumber410.has('sesi') && (!hasilUrl || sumber410.has('url'))) break
      }
    }
    // 410: coba sumber lain SEKETIKA tanpa jeda tunggu file siap.
    if (kena410) continue
    if (percobaan < MAKS_PERCOBAAN - 1) {
      // Jeda membesar menunggu file siap; diskalakan ke budget supaya
      // test budget kecil tetap terminal cepat.
      const jedaMs = Math.min(2_000 * 2 ** percobaan, 15_000, deadlineMs / 8)
      if (deadlineMs - (Date.now() - mulai) <= jedaMs + ambangSisaMs) break
      if (deps.signal) {
        await Promise.race([
          tidurFn(jedaMs),
          new Promise<never>((_, reject) => deps.signal!.addEventListener(
            'abort', () => reject(new Error('unduh hasil scene dibatalkan (deadline finalisasi habis)')), { once: true },
          )),
        ])
      } else {
        await tidurFn(jedaMs)
      }
    }
  }
  throw terakhir instanceof Error ? terakhir : new Error(String(terakhir))
}

/**
 * Kontrol deadline finalisasi satu scene: AbortController yang
 * di-abort timer deadline, diteruskan ke tahap-tahap (cleaning child
 * dibunuh, TTS berhenti antre/poll, ffmpeg tempel dibunuh) — bukan
 * Promise.race lama yang memvonis scene tetapi meninggalkan
 * cleaning/TTS/ffmpeg yatim memakan CPU/lane. denganBatas menerima
 * fungsi (signal) => Promise supaya tahap menerima signal anak
 * berbatas budget tahapnya sendiri; bentuk janji lama tetap diterima
 * untuk pemanggil/tes lama (race saja, tanpa signal ke dalam janji).
 */
export interface KontrolFinalisasiScene {
  signal: AbortSignal
  tenggatPadaMs: number
  sisaMs: () => number
  batalkan: (sebab?: string) => void
  selesai: () => void
  denganBatas: <T>(
    tahapFn: Promise<T> | ((signal: AbortSignal) => Promise<T>),
    tahap: string,
    budgetTahapMs?: number,
  ) => Promise<T>
}

export function buatKontrolFinalisasiScene(
  deadlineMs: number = FINALISASI_SCENE_DEADLINE_MS,
  mulaiMs: number = Date.now(),
): KontrolFinalisasiScene {
  const tenggatPadaMs = mulaiMs + deadlineMs
  const induk = new AbortController()
  const timer = setTimeout(() => induk.abort(new Error('deadline finalisasi scene habis')), Math.max(0, tenggatPadaMs - Date.now()))
  timer.unref?.()
  const galatLewatBatas = (tahap: string): Error & { nonRetryable?: boolean } => {
    const e = new Error(
      `Finalisasi scene melewati batas ${Math.round(deadlineMs / 1000)} detik di tahap ${tahap} (unduh/bersihkan watermark/simpan)`,
    ) as Error & { nonRetryable?: boolean }
    // cobaUlang tidak boleh mengulang sesudah deadline habis.
    e.nonRetryable = true
    return e
  }
  return {
    signal: induk.signal,
    tenggatPadaMs,
    sisaMs: () => tenggatPadaMs - Date.now(),
    batalkan: (sebab) => { if (!induk.signal.aborted) induk.abort(new Error(sebab || 'finalisasi dibatalkan')) },
    selesai: () => clearTimeout(timer),
    denganBatas: async <T>(
      tahapFn: Promise<T> | ((signal: AbortSignal) => Promise<T>),
      tahap: string,
      budgetTahapMs?: number,
    ): Promise<T> => {
      const sisaMs = tenggatPadaMs - Date.now()
      if (sisaMs <= 0 || induk.signal.aborted) throw galatLewatBatas(tahap)
      const batasMs = Math.min(sisaMs, budgetTahapMs ?? sisaMs)
      const anak = new AbortController()
      const teruskanAbort = () => anak.abort(induk.signal.reason)
      induk.signal.addEventListener('abort', teruskanAbort, { once: true })
      let timerTahap: ReturnType<typeof setTimeout> | undefined
      try {
        const janji = typeof tahapFn === 'function'
          ? (tahapFn as (signal: AbortSignal) => Promise<T>)(anak.signal)
          : tahapFn
        return await Promise.race([
          janji,
          new Promise<never>((_, reject) => {
            timerTahap = setTimeout(() => {
              // Budget tahap/deadline habis: abort signal tahap supaya
              // proses di dalamnya (ffmpeg/child/TTS) benar berhenti.
              anak.abort(new Error(`tahap ${tahap} melewati budget`))
              reject(galatLewatBatas(tahap))
            }, batasMs)
          }),
        ])
      } catch (e: any) {
        if (induk.signal.aborted && !/melewati batas/.test(String(e?.message || ''))) throw galatLewatBatas(tahap)
        throw e
      } finally {
        if (timerTahap) clearTimeout(timerTahap)
        induk.signal.removeEventListener('abort', teruskanAbort)
      }
    },
  }
}

export function buatBatasFinalisasiScene(
  deadlineMs: number = FINALISASI_SCENE_DEADLINE_MS,
  mulaiMs: number = Date.now(),
): <T>(janji: Promise<T>, tahap: string) => Promise<T> {
  const kontrol = buatKontrolFinalisasiScene(deadlineMs, mulaiMs)
  return async <T>(janji: Promise<T>, tahap: string): Promise<T> => {
    try {
      return await kontrol.denganBatas(janji, tahap)
    } finally {
      kontrol.selesai()
    }
  }
}

/** Budget per tahap finalisasi (total tetap FINALISASI_SCENE_DEADLINE_MS):
 *  cleaning lintasan tunggal terukur puluhan detik, 480s longgar tapi
 *  menyisakan ruang tempel+simpan; verifikasi dialog sejalan timeout
 *  transkripsi 90s di dracinVerifikasi; tempel ffmpeg 15s video 180s;
 *  simpan 30s (storeMedia sendiri 15s). TTS tidak punya budget tahap
 *  sendiri: tenggatnya persis sisa budget finalisasi. */
export const BUDGET_TAHAP_CLEANING_MS = 480_000
export const BUDGET_TAHAP_VERIFIKASI_DIALOG_MS = 120_000
export const BUDGET_TAHAP_BERSIH_EKOR_MS = 180_000
export const BUDGET_TAHAP_TEMPEL_SUARA_MS = 180_000
export const BUDGET_TAHAP_SIMPAN_MS = 30_000

/** Satu referensi sheet tokoh; urutan array = urutan cast di prompt. */
export interface MediaTokoh {
  tokohId: string
  url: string
}

export interface AnimasiInput {
  /**
   * Per scene daftar sheet tokoh TERURUT sesuai cast:
   * mediaByScene[idx] = [{tokohId: 'c2', url}, {tokohId: 'c1', url}].
   * Bentuk record lama {c1: url} dari batch tersimpan tetap dibaca
   * (diurutkan c1,c2,c3 oleh urlMediaTerurut).
   */
  mediaByScene?: Array<MediaTokoh[] | Record<string, string>>
  scenes: Array<{ scene: number; role: string; voiceover: string; video_prompt: string }>
  aspectRatio: '9:16' | '16:9'
  model: 'omni_flash' | 'omni_lama'
  useFixedVoice: boolean
  /** Voice Natural TTS NexaBot (Achernar/Achird/dkk) untuk semua scene. */
  voice: string
  /** Legacy gaya pembacaan Gemini TTS: batch lama tetap terbaca, tetapi
   *  Natural TTS NexaBot tidak menerima delivery — field ini diabaikan. */
  delivery: string
  subtitle: boolean
  subStyle: string
  subPosition: 'top' | 'middle' | 'bottom'
  subColor: string
  musicUrl: string
  musicVolume: number
  karakterUrl: string
  duration: number
  /** Musik dipasang sekali di hasil gabungan (batch baru); batch lama
   *  tanpa flag ini tetap musik per scene seperti sebelumnya. */
  musicDiGabungan?: boolean
  /** Drama Cina: konsistensi karakter selalu ditambahkan di prompt; tanpa TTS/subtitle. */
  mode?: 'animasi' | 'dracin'
  /** Kunci idempotensi pembuatan batch dari klien (anti dobel-bayar). */
  clientBatchId?: string
  /** Format dracin: scene 6x15 atau storyboard 18 shot x 5 detik. */
  format?: 'scene' | 'storyboard'
  /** Snapshot episode dracin (cerita/tokoh/lokasi/rencana/scenes) supaya
   *  form + panel bisa dibuka lagi sesudah reload/pindah perangkat —
   *  dulu hanya localStorage browser, reload mengosongkan tampilan. */
  episode?: unknown
}

interface BatchRow {
  id: number
  user_id: number
  status: string
  input_json: string
  merged_url: string
  error: string
  merge_status?: string
  merge_error?: string
}

interface SceneRow {
  id: number
  batch_id: number
  idx: number
  status: string
  usage_id: number | null
  upstream_job_id: string
  upstream_account_id: string
  video_url: string
  final_url: string
  error: string
  upaya_safety?: number
  upaya_dialog?: number
  prompt_override?: string
  klaim_token?: string
  watermark_bersih?: number
  watermark_skor_pada?: string
  finishing_ulang?: number
  /** Awal hold scene error berjob (epoch ms, persisten). */
  hold_berjob_pada_ms?: number
  /** Upaya rekonsiliasi otomatis persisten (bukan memori proses). */
  upaya_rekonsiliasi?: number
  /** Jadwal retry finishing otomatis berikutnya (epoch ms, 0 = tidak ada).
   *  Persisten: restart server tidak menghilangkan jadwal (dulu setTimeout
   *  memori — restart di jendela jeda = retry hilang, file upstream
   *  kedaluwarsa ±30 menit sebelum user menekan Retry manual). */
  next_retry_at?: number
  /** Job/hasil TTS persisten: retry finishing memakai job/hasil yang sama,
   *  tidak submit TTS baru (tidak membakar lane NexaBot lagi). */
  tts_job_id?: string
  tts_account_id?: string
  tts_result_url?: string
  tts_wav_url?: string
  /** Sidik teks+voice TTS tersimpan; beda sidik = hasil lama tidak dipakai. */
  tts_kunci?: string
  updated_at?: string
}

const runsAktif = new Set<number>()
let schedulerStarted = false

/**
 * Sebab unduh yang berarti file hasil upstream BENAR hilang:
 * 404 persisten sesudah jendela tunggu file siap, atau 410 file
 * kedaluwarsa (upstream menghapus file 30 menit sesudah selesai).
 * Keduanya terminal: refund + generate ulang scene saja. Dulu hanya
 * 404 yang dikenal, jadi 410 terjebak "tekan Retry" selamanya
 * (insiden dracin 28 Des 2026 15:17 WIB Scene 1/3/4).
 */
export function hasilUpstreamHilang(sebab: string): boolean {
  return /HTTP (404|410)\b/.test(sebab)
}

/**
 * Retry unduh OTOMATIS untuk kegagalan sesaat (timeout/jaringan):
 * file upstream hanya hidup 30 menit sesudah job selesai, jadi
 * menunggu user menekan Retry manual adalah cara pasti kedaluwarsa
 * jadi 410. Scene diantrekan ulang sebagai rekonsiliasi job yang
 * sama (tanpa potong/submit baru) sesudah jeda singkat, maks 2x,
 * jauh di dalam jendela 30 menit.
 *
 * Jumlah upaya + awal hold PERSISTEN di DB (upaya_rekonsiliasi,
 * hold_berjob_pada_ms): dulu hitungan di memori proses, restart
 * meresetnya dan scene error berjob tua tidak pernah terminal.
 * Sekarang penyapu (sapuUsageYatimScene) merefund terminal sesudah
 * ambang hold, walau proses restart berkali-kali.
 */
export const MAKS_REKONSILIASI_OTOMATIS = 2
const JEDA_REKONSILIASI_OTOMATIS_MS = [45_000, 120_000]
/**
 * Ambang terminal hold scene error berjob. File hasil upstream
 * kedaluwarsa 30 menit sesudah job selesai dan render sehat <10
 * menit, jadi:
 * - upaya otomatis habis (2x) + hold >=35 menit: file pasti lewat
 *   jendela unduh, rekonsiliasi lagi tidak akan menemukan hasil;
 * - hold >=60 menit apa pun upayanya (termasuk gagal finishing
 *   watermark/TTS): dua kali jendela kedaluwarsa file.
 * Sesudah ambang: refund terminal via autoRefundUsage (hasil
 * diperiksa) + jejak job dibersihkan supaya Ulangi submit baru, atau
 * eskalasi admin jujur bila refund tidak bisa dibuktikan.
 */
export const MAKS_HOLD_BERJOB_MS = 60 * 60 * 1000
export const MAKS_HOLD_BERJOB_UPAYA_HABIS_MS = 35 * 60 * 1000

export function holdBerjobTerminal(umurHoldMs: number, upayaRekonsiliasi: number): boolean {
  return umurHoldMs >= MAKS_HOLD_BERJOB_MS
    || (upayaRekonsiliasi >= MAKS_REKONSILIASI_OTOMATIS && umurHoldMs >= MAKS_HOLD_BERJOB_UPAYA_HABIS_MS)
}

/**
 * Reset awal hold + jadwal retry (unduh hasil sukses / terminal refund).
 * upaya_rekonsiliasi SENGAJA tidak direset di sini: unduh sukses yang
 * diikuti gagal finishing (TTS/ffmpeg/simpan) lalu retry otomatis akan
 * mengunduh sukses lagi — bila upaya ikut direset tiap unduh, retry
 * finishing berputar tanpa batas dan tidak pernah terminal/manual.
 * Upaya hanya direset job baru, scene done, dan submit-baru.
 */
function resetHoldScene(sceneId: number): void {
  try {
    pastikanKolomHoldScene()
    db.prepare('UPDATE animasi_batch_scene SET hold_berjob_pada_ms = 0, next_retry_at = 0 WHERE id = ?').run(sceneId)
  } catch { /* kolom dijamin pastikanKolomHoldScene; jangan jatuhkan scene */ }
}

/**
 * Jadwalkan retry finishing/rekonsiliasi otomatis PERSISTEN: upaya +
 * next_retry_at ditulis ke DB dalam klaim atomik yang sama, lalu tick
 * worker (prosesRetryFinishingJatuhTempo) yang mengantrekannya saat
 * jatuh tempo. Dulu jadwalnya setTimeout memori proses: restart server
 * di jendela jeda 45 detik/2 menit menghilangkan retry-nya, scene
 * menunggu Retry manual padahal file upstream kedaluwarsa ±30 menit.
 * Maks MAKS_REKONSILIASI_OTOMATIS (2x) per job, admin = member,
 * Animasi = Dracin (satu worker).
 */
export function jadwalkanRekonsiliasiOtomatis(
  batchId: number, idx: number, sceneId: number, sekarangMs: number = Date.now(),
): boolean {
  void batchId; void idx // jadwal murni dari baris scene; tick membaca batch/idx dari DB
  pastikanKolomHoldScene()
  const baris = db.prepare('SELECT upaya_rekonsiliasi FROM animasi_batch_scene WHERE id = ?').get(sceneId) as { upaya_rekonsiliasi?: number } | undefined
  if (!baris) return false
  const upaya = baris.upaya_rekonsiliasi ?? 0
  if (upaya >= MAKS_REKONSILIASI_OTOMATIS) return false
  const jeda = JEDA_REKONSILIASI_OTOMATIS_MS[upaya] ?? 120_000
  // Klaim upaya + jadwal secara atomik bersyarat nilai lama: dua jalur
  // gagal bersamaan tidak bisa sama-sama menjadwalkan upaya yang sama.
  const klaim = db.prepare(
    `UPDATE animasi_batch_scene
     SET upaya_rekonsiliasi = upaya_rekonsiliasi + 1,
         next_retry_at = ?,
         hold_berjob_pada_ms = CASE WHEN hold_berjob_pada_ms = 0 THEN ? ELSE hold_berjob_pada_ms END
     WHERE id = ? AND upaya_rekonsiliasi = ? AND upaya_rekonsiliasi < ?`,
  ).run(sekarangMs + jeda, sekarangMs, sceneId, upaya, MAKS_REKONSILIASI_OTOMATIS)
  return klaim.changes === 1
}

/**
 * Jalankan retry finishing yang jadwal persistennya jatuh tempo
 * (dipanggil tiap tick worker + tick pertama sesudah restart).
 * Scene diantrekan ulang sebagai rekonsiliasi job yang sama tanpa
 * potong/submit baru. Jadwal basi (scene sudah done/queued/manual
 * retry, batch stopping, upaya habis) dibersihkan supaya tidak
 * dipindai selamanya; kegagalan antre sesaat selain itu membiarkan
 * jadwal tetap ada untuk tick berikut (di dalam jendela kedaluwarsa
 * file upstream). Mengembalikan jumlah scene yang diantrekan.
 */
export function prosesRetryFinishingJatuhTempo(sekarangMs: number = Date.now()): number {
  pastikanKolomHoldScene()
  const jatuhTempo = db.prepare(
    `SELECT s.id, s.batch_id, s.idx, s.status, s.upaya_rekonsiliasi, b.status AS status_batch
     FROM animasi_batch_scene s JOIN animasi_batch b ON b.id = s.batch_id
     WHERE COALESCE(s.next_retry_at, 0) > 0 AND s.next_retry_at <= ?
     ORDER BY s.next_retry_at LIMIT 50`,
  ).all(sekarangMs) as Array<{ id: number; batch_id: number; idx: number; status: string; upaya_rekonsiliasi?: number; status_batch: string }>
  let diantrekan = 0
  for (const scene of jatuhTempo) {
    const bersihkanJadwal = () => db.prepare(
      'UPDATE animasi_batch_scene SET next_retry_at = 0 WHERE id = ? AND next_retry_at > 0 AND next_retry_at <= ?',
    ).run(scene.id, sekarangMs)
    if (scene.status !== 'error' && scene.status !== 'stopped') { bersihkanJadwal(); continue }
    if (scene.status_batch === 'stopping' || scene.status_batch === 'stopped') { bersihkanJadwal(); continue }
    try {
      const hasil = antrekanUlangSceneBatch(scene.batch_id, scene.idx, { bolehSaatBatchJalan: true })
      if (hasil.ok) {
        // antrekanUlangSceneBatch sudah membersihkan next_retry_at.
        diantrekan += 1
        console.log(`[animasi-worker] retry finishing otomatis scene ${scene.idx + 1} batch ${scene.batch_id}: rekonsiliasi job yang sama (upaya ${scene.upaya_rekonsiliasi ?? 0}/${MAKS_REKONSILIASI_OTOMATIS}, jadwal persisten)`)
      } else if (hasil.ok === false && hasil.status === 404) {
        bersihkanJadwal()
      }
      // 409 (mis. batch baru stopping): jadwal dibiarkan, tick berikut
      // menilai ulang; sapuan hold terminal tetap jadi jaring terakhir.
    } catch (e) {
      console.warn('[animasi-worker] retry finishing jatuh tempo gagal:', String((e as Error)?.message || e).slice(0, 160))
    }
  }
  return diantrekan
}

/**
 * URL media satu scene dalam urutan deterministik yang sama dengan urutan
 * cast di prompt REFERENCE IMAGES. Bentuk array pasangan dipakai apa
 * adanya (cast bisa c2,c1); record lama diurutkan kunci c1,c2,c3 lalu
 * kunci lain alfabetis — bukan urutan Object.values yang tak terjamin
 * untuk batch tersimpan lama.
 */
export function urlMediaTerurut(
  entry: MediaTokoh[] | Record<string, string> | undefined | null,
): string[] {
  if (!entry) return []
  if (Array.isArray(entry)) {
    return entry.map((x) => String(x?.url || '')).filter(Boolean)
  }
  const peringkat = (k: string) => {
    const m = /^c(\d+)$/.exec(k)
    return m ? Number(m[1]) : 1000
  }
  return Object.entries(entry)
    .sort(([a], [b]) => peringkat(a) - peringkat(b) || a.localeCompare(b))
    .map(([, url]) => String(url || ''))
    .filter(Boolean)
}

function bacaInput(batch: BatchRow): AnimasiInput {
  const raw = JSON.parse(batch.input_json || '{}') as Partial<AnimasiInput>
  const mode = raw.mode === 'dracin' ? 'dracin' : 'animasi'
  return {
    scenes: Array.isArray(raw.scenes) ? raw.scenes : [],
    aspectRatio: raw.aspectRatio === '16:9' ? '16:9' : '9:16',
    // Drama Cina dikunci Omni Flash 1.2: omni_lama via API tidak boleh
    // menyelundup lewat batch tersimpan/client lama.
    model: mode === 'dracin' ? 'omni_flash' : raw.model === 'omni_lama' ? 'omni_lama' : 'omni_flash',
    useFixedVoice: raw.useFixedVoice === true,
    voice: String(raw.voice || ''),
    delivery: String(raw.delivery || 'natural'),
    subtitle: raw.subtitle === true,
    subStyle: String(raw.subStyle || 'karaoke'),
    subPosition: raw.subPosition === 'top' || raw.subPosition === 'middle' ? raw.subPosition : 'bottom',
    subColor: String(raw.subColor || '#FFD400'),
    musicUrl: String(raw.musicUrl || ''),
    musicVolume: Math.min(0.4, Math.max(0.05, Number(raw.musicVolume) || 0.16)),
    karakterUrl: String(raw.karakterUrl || ''),
    // Durasi terkunci per format: scene 15 detik, storyboard lama
    // 5 detik. Batch berdurasi lain tidak bisa menyelundup lewat input.
    duration: raw.format === 'storyboard' ? 5 : 15,
    format: raw.format === 'storyboard' ? 'storyboard' : 'scene',
    musicDiGabungan: raw.musicDiGabungan === true,
    mode: raw.mode === 'dracin' ? 'dracin' : 'animasi',
    mediaByScene: Array.isArray(raw.mediaByScene) ? raw.mediaByScene : undefined,
    // Snapshot episode WAJIB diteruskan: cue subtitle
    // dibaca dari sini saat merge. Tanpa ini subtitle tidak pernah
    // terbakar walau toggle nyala.
    episode: raw.episode && typeof raw.episode === 'object' ? raw.episode : undefined,
  }
}

/** Scene boleh ikut digabung: bersih terverifikasi, atau seam-blur berlabel peringatan jujur. */
function sceneLayakGabung(x: SceneRow): boolean {
  return x.status === 'done' && !!x.final_url &&
    (x.watermark_bersih === 1 || String(x.error || '').startsWith('Peringatan: watermark'))
}

function simpanScene(id: number, fields: Partial<Pick<SceneRow, 'status' | 'usage_id' | 'upstream_job_id' | 'upstream_account_id' | 'video_url' | 'final_url' | 'error' | 'upaya_safety' | 'upaya_dialog' | 'prompt_override' | 'watermark_bersih' | 'watermark_skor_pada' | 'finishing_ulang' | 'hold_berjob_pada_ms' | 'upaya_rekonsiliasi' | 'next_retry_at' | 'tts_job_id' | 'tts_account_id' | 'tts_result_url' | 'tts_wav_url' | 'tts_kunci'>>): void {
  const set: string[] = []
  const params: unknown[] = []
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue
    set.push(`${k} = ?`)
    params.push(v)
  }
  if (!set.length) return
  set.push('updated_at = CURRENT_TIMESTAMP')
  db.prepare(`UPDATE animasi_batch_scene SET ${set.join(', ')} WHERE id = ?`).run(...params, id)
}

function batchBerhenti(id: number): boolean {
  const row = db.prepare('SELECT status FROM animasi_batch WHERE id = ?').get(id) as { status: string } | undefined
  return !row || row.status === 'stopping' || row.status === 'stopped'
}

/**
 * Hasil refund yang boleh diklaim ke member/log. Pemanggil yang
 * menulis "saldo direfund" WAJIB memeriksa status ini: refund yang
 * gagal (baris usage hilang/status tak dikenal/exception) tidak boleh
 * diklaim berhasil. Kontrak return autoRefundUsage ditafsirkan tahan
 * bentuk boolean/number/objek {refunded} karena refund atomik sedang
 * dikerjakan terpisah.
 */
export type StatusRefundScene = 'direfund' | 'sudah-direfund' | 'tanpa-usage' | 'gagal'

export function tafsirkanHasilRefund(hasil: unknown): boolean {
  if (hasil === true) return true
  if (typeof hasil === 'number') return hasil > 0
  if (hasil && typeof hasil === 'object') {
    const o = hasil as { refunded?: unknown; status?: unknown }
    // Kontrak Paket 1: klaim direfund hanya sah status
    // refunded/already_refunded; not_found/invalid bukan refund.
    if (typeof o.status === 'string') return o.status === 'refunded' || o.status === 'already_refunded'
    return o.refunded === true || (typeof o.refunded === 'number' && o.refunded > 0)
  }
  return false
}

function refund(usageId: number | null | undefined): StatusRefundScene {
  if (!usageId) return 'tanpa-usage'
  try {
    const hasil: unknown = autoRefundUsage('nexabot_usage', 'nexabot_balance', usageId)
    const statusHasil = (hasil as { status?: unknown } | null)?.status
    if (statusHasil === 'already_refunded') return 'sudah-direfund'
    if (tafsirkanHasilRefund(hasil)) return 'direfund'
    if (statusHasil === 'not_found' || statusHasil === 'invalid') return 'gagal'
    const status = (db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(usageId) as { status: string } | undefined)?.status
    return status === 'refunded' ? 'sudah-direfund' : 'gagal'
  } catch (e: any) {
    console.warn(`[animasi-worker] refund usage ${usageId} gagal: ${String(e?.message || e).slice(0, 160)}`)
    return 'gagal'
  }
}

export function refundBerhasil(status: StatusRefundScene): boolean {
  return status === 'direfund' || status === 'sudah-direfund'
}

/** Frasa jujur untuk pesan scene; kosong untuk admin tanpa usage. */
export function frasaRefundScene(status: StatusRefundScene): string {
  switch (status) {
    case 'direfund': return 'saldo scene ini direfund'
    case 'sudah-direfund': return 'saldo scene ini sudah direfund'
    case 'tanpa-usage': return ''
    case 'gagal': return 'saldo scene ini BELUM berhasil direfund — hubungi admin'
  }
}

/**
 * Kolom persisten hold berjob + upaya rekonsiliasi. Ditambah di sini
 * (bukan server/db.ts) supaya worker yang memakainya menjamin kolomnya
 * ada di DB lama; idempoten lewat PRAGMA.
 */
export function pastikanKolomHoldScene(): void {
  const kolom = db.prepare('PRAGMA table_info(animasi_batch_scene)').all() as { name: string }[]
  if (!kolom.length) return
  if (!kolom.some((c) => c.name === 'hold_berjob_pada_ms')) {
    db.exec('ALTER TABLE animasi_batch_scene ADD COLUMN hold_berjob_pada_ms INTEGER NOT NULL DEFAULT 0')
  }
  if (!kolom.some((c) => c.name === 'upaya_rekonsiliasi')) {
    db.exec('ALTER TABLE animasi_batch_scene ADD COLUMN upaya_rekonsiliasi INTEGER NOT NULL DEFAULT 0')
  }
  // Jadwal retry finishing persisten + job/hasil TTS persisten
  // (Paket Uang & Kepercayaan item 5): restart tidak menghilangkan
  // jadwal, retry tidak submit TTS baru.
  for (const [nama, ddl] of [
    ['next_retry_at', 'ALTER TABLE animasi_batch_scene ADD COLUMN next_retry_at INTEGER NOT NULL DEFAULT 0'],
    ['tts_job_id', "ALTER TABLE animasi_batch_scene ADD COLUMN tts_job_id TEXT NOT NULL DEFAULT ''"],
    ['tts_account_id', "ALTER TABLE animasi_batch_scene ADD COLUMN tts_account_id TEXT NOT NULL DEFAULT ''"],
    ['tts_result_url', "ALTER TABLE animasi_batch_scene ADD COLUMN tts_result_url TEXT NOT NULL DEFAULT ''"],
    ['tts_wav_url', "ALTER TABLE animasi_batch_scene ADD COLUMN tts_wav_url TEXT NOT NULL DEFAULT ''"],
    ['tts_kunci', "ALTER TABLE animasi_batch_scene ADD COLUMN tts_kunci TEXT NOT NULL DEFAULT ''"],
  ] as const) {
    if (!kolom.some((c) => c.name === nama)) db.exec(ddl)
  }
}
pastikanKolomHoldScene()

// ─── Penanda ambigu/intent + plafon job otomatis + semaphore finalisasi ───
//
// animasi_batch_scene tidak punya kolom bebas (status/usage/job/video/
// final/error/upaya_*/prompt_override/klaim_token/watermark_*/finishing),
// dan skema di server/db.ts bukan milik perubahan ini. Penanda karena itu
// terstruktur di AWAL field error: `[submit-ambigu:<epochMs>] pesan…`,
// `[intent-submit:<epochMs>] …`, `[intent-potong:<epochMs>] …`.
// Kolom khusus (mis. ambigu_pada INTEGER) tetap lebih bersih untuk
// jangka panjang — dilaporkan sebagai usulan skema terpisah.
export const TENGGAT_REKONSILIASI_AMBIGU_MS = 30 * 60 * 1000
/** Usage 'used' animasi/dracin yang tidak dirujuk scene mana pun dan
 *  lebih tua dari ini = yatim crash di jendela potong→simpan usage_id. */
export const AMBANG_USAGE_YATIM_MS = 60 * 60 * 1000
/** Plafon total job OTOMATIS per scene (submit pertama + retry safety +
 *  retry dialog): safety maks 5 + dialog 1 + awal 1 dulu bisa 7 job. */
export const MAKS_JOB_OTOMATIS_PER_SCENE = 6

export type JenisPenandaScene = 'submit-ambigu' | 'intent-submit' | 'intent-potong'
export interface PenandaScene { jenis: JenisPenandaScene; padaMs: number }

export function buatPenandaScene(jenis: JenisPenandaScene, padaMs: number, pesan: string): string {
  return `[${jenis}:${Math.trunc(padaMs)}] ${pesan}`
}

export function bacaPenandaScene(error: string | null | undefined): PenandaScene | null {
  const m = /^\[(submit-ambigu|intent-submit|intent-potong):(\d{10,})\]/.exec(String(error || ''))
  if (!m) return null
  const padaMs = Number(m[2])
  return Number.isFinite(padaMs) ? { jenis: m[1] as JenisPenandaScene, padaMs } : null
}

/** 'menunggu' = dalam tenggat rekonsiliasi, submit baru DILARANG. */
export function statusPenandaScene(
  error: string | null | undefined,
  sekarangMs: number = Date.now(),
): 'tidak-ada' | 'menunggu' | 'kedaluwarsa' {
  const penanda = bacaPenandaScene(error)
  if (!penanda) return 'tidak-ada'
  return sekarangMs - penanda.padaMs >= TENGGAT_REKONSILIASI_AMBIGU_MS ? 'kedaluwarsa' : 'menunggu'
}

export function pesanAmbiguScene(padaMs: number, sebab: string, adaUsage: boolean): string {
  return buatPenandaScene('submit-ambigu', padaMs,
    `Submit scene belum terkonfirmasi (${sebab.slice(0, 160)}): job mungkin sudah terbentuk di ARKX Nxbot tanpa id tercatat, jadi ${adaUsage ? 'saldo ditahan (belum direfund)' : 'scene ditahan'} dan submit baru dilarang selama tenggat rekonsiliasi 30 menit agar kredit pool tidak dobel. Sesudah tenggat, ${adaUsage ? 'saldo direfund otomatis lalu' : ''} scene boleh diulang.`)
}

/** Job otomatis berikutnya (retry safety/dialog) masih dalam plafon? */
export function bolehJobOtomatisBerikutnya(upayaSafety: number, upayaDialog: number): boolean {
  return 1 + Math.max(0, upayaSafety) + Math.max(0, upayaDialog) < MAKS_JOB_OTOMATIS_PER_SCENE
}

/**
 * Plafon biaya retry per EPISODE/batch: total retry otomatis
 * (safety + dialog) semua scene maks 6, jadi total job otomatis per
 * episode maks 12 (6 awal + 6 retry), bukan 36. Retry manual member
 * (berbayar, me-reset upaya scene itu) tidak dihitung di sini.
 */
export const MAKS_RETRY_OTOMATIS_PER_BATCH = 6

/**
 * Klaim satu jatah retry otomatis batch secara atomik: hitung total
 * upaya semua scene + naikkan upaya scene ini dalam satu transaksi
 * IMMEDIATE, jadi scene paralel tidak bisa sama-sama lolos plafon.
 * Mengembalikan false bila plafon episode sudah tercapai (scene
 * tidak di-retry otomatis lagi; refund member yang sudah terjadi
 * tetap berlaku, tidak ada potong ulang).
 */
export function klaimRetryOtomatisBatch(batchId: number, sceneId: number, jenis: 'safety' | 'dialog'): boolean {
  const kolom = jenis === 'safety' ? 'upaya_safety' : 'upaya_dialog'
  const klaim = db.transaction((): boolean => {
    const baris = db.prepare(
      'SELECT COALESCE(SUM(COALESCE(upaya_safety,0) + COALESCE(upaya_dialog,0)), 0) AS total FROM animasi_batch_scene WHERE batch_id = ?',
    ).get(batchId) as { total: number }
    if (Number(baris.total) >= MAKS_RETRY_OTOMATIS_PER_BATCH) return false
    db.prepare(`UPDATE animasi_batch_scene SET ${kolom} = COALESCE(${kolom},0) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(sceneId)
    return true
  })
  const boleh = klaim.immediate()
  if (!boleh) {
    console.warn(`[animasi-worker] plafon retry otomatis per episode tercapai batch ${batchId} (maks ${MAKS_RETRY_OTOMATIS_PER_BATCH} retry / ${MAKS_RETRY_OTOMATIS_PER_BATCH + 6} job) — scene ${sceneId} tidak di-retry otomatis lagi (${jenis})`)
  }
  return boleh
}

/**
 * Semaphore FIFO sederhana dengan timeout/abort antre: penunggu yang
 * timeout/abort dibuang dari antrean dan slot tidak bocor/berpindah ke
 * penunggu basi. Pelepas idempoten: panggil berkali-kali = satu pelepasan.
 */
export interface OpsiAmbilSemaphore {
  timeoutMs?: number
  signal?: AbortSignal
}

export function buatSemaphore(maks: number): {
  ambil: (opsi?: OpsiAmbilSemaphore) => Promise<() => void>
  aktif: () => number
  menunggu: () => number
} {
  const batas = Math.max(1, Math.trunc(maks) || 1)
  let aktif = 0
  const antre: Array<{
    resolve: (lepas: () => void) => void
    reject: (e: Error) => void
    timer?: ReturnType<typeof setTimeout>
    signal?: AbortSignal
    onAbort?: () => void
  }> = []
  const buatPelepas = (): (() => void) => {
    let sudah = false
    return () => {
      if (sudah) return
      sudah = true
      const berikut = antre.shift()
      if (berikut) {
        if (berikut.timer) clearTimeout(berikut.timer)
        if (berikut.signal && berikut.onAbort) berikut.signal.removeEventListener('abort', berikut.onAbort)
        berikut.resolve(buatPelepas()) // slot berpindah tangan, aktif tetap
      } else aktif = Math.max(0, aktif - 1)
    }
  }
  return {
    ambil: (opsi = {}) => {
      if (opsi.signal?.aborted) return Promise.reject(new Error('antre semaphore dibatalkan'))
      if (aktif < batas && antre.length === 0) {
        aktif += 1
        return Promise.resolve(buatPelepas())
      }
      return new Promise<() => void>((resolve, reject) => {
        const penunggu: (typeof antre)[number] = { resolve, reject, signal: opsi.signal }
        const buang = (e: Error) => {
          const idx = antre.indexOf(penunggu)
          if (idx >= 0) antre.splice(idx, 1)
          reject(e)
        }
        if (opsi.timeoutMs !== undefined) {
          penunggu.timer = setTimeout(
            () => buang(new Error(`antre semaphore melewati ${Math.round(opsi.timeoutMs! / 1000)} detik`)),
            Math.max(0, opsi.timeoutMs),
          )
          penunggu.timer.unref?.()
        }
        if (opsi.signal) {
          penunggu.onAbort = () => buang(new Error('antre semaphore dibatalkan'))
          opsi.signal.addEventListener('abort', penunggu.onAbort, { once: true })
        }
        antre.push(penunggu)
      })
    },
    aktif: () => aktif,
    menunggu: () => antre.length,
  }
}

/**
 * Semaphore byte (weighted FIFO): reservasi buffer global. Kepala
 * antrean yang belum muat menahan yang di belakang (anti-starvasi
 * reservasi merge besar), jadi total byte buffer yang dipegang jalur
 * animasi tidak pernah melewati batas walau banyak batch bersamaan.
 */
export function buatSemaphoreByte(maksBytes: number): {
  ambil: (bytes: number, opsi?: OpsiAmbilSemaphore) => Promise<() => void>
  terpakai: () => number
  menunggu: () => number
} {
  const batas = Math.max(1, Math.trunc(maksBytes) || 1)
  let terpakai = 0
  const antre: Array<{
    bytes: number
    resolve: (lepas: () => void) => void
    reject: (e: Error) => void
    timer?: ReturnType<typeof setTimeout>
    signal?: AbortSignal
    onAbort?: () => void
  }> = []
  const buatPelepas = (bytes: number): (() => void) => {
    let sudah = false
    return () => {
      if (sudah) return
      sudah = true
      terpakai = Math.max(0, terpakai - bytes)
      while (antre.length && terpakai + antre[0].bytes <= batas) {
        const berikut = antre.shift()!
        if (berikut.timer) clearTimeout(berikut.timer)
        if (berikut.signal && berikut.onAbort) berikut.signal.removeEventListener('abort', berikut.onAbort)
        terpakai += berikut.bytes
        berikut.resolve(buatPelepas(berikut.bytes))
      }
    }
  }
  return {
    ambil: (bytes, opsi = {}) => {
      const perlu = Math.min(batas, Math.max(1, Math.trunc(bytes) || 1))
      if (opsi.signal?.aborted) return Promise.reject(new Error('antre buffer dibatalkan'))
      if (antre.length === 0 && terpakai + perlu <= batas) {
        terpakai += perlu
        return Promise.resolve(buatPelepas(perlu))
      }
      return new Promise<() => void>((resolve, reject) => {
        const penunggu: (typeof antre)[number] = { bytes: perlu, resolve, reject, signal: opsi.signal }
        const buang = (e: Error) => {
          const idx = antre.indexOf(penunggu)
          if (idx >= 0) antre.splice(idx, 1)
          reject(e)
        }
        if (opsi.timeoutMs !== undefined) {
          penunggu.timer = setTimeout(
            () => buang(new Error(`antre buffer melewati ${Math.round(opsi.timeoutMs! / 1000)} detik`)),
            Math.max(0, opsi.timeoutMs),
          )
          penunggu.timer.unref?.()
        }
        if (opsi.signal) {
          penunggu.onAbort = () => buang(new Error('antre buffer dibatalkan'))
          opsi.signal.addEventListener('abort', penunggu.onAbort, { once: true })
        }
        antre.push(penunggu)
      })
    },
    terpakai: () => terpakai,
    menunggu: () => antre.length,
  }
}

// ─── Batas kapasitas global Animasi/Dracin (VPS 15 vCPU/20 GB) ──────
//
// Konservatif supaya tools lain di situs live tidak terganggu:
// - batch berjalan bersamaan maks 4 (batch lain tetap queued di DB,
//   bukan antre memori; batch stopping selalu boleh masuk untuk
//   finalisasi stop). Dulu tick menjalankan sampai 10 batch sekaligus.
// - pekerja scene global maks 12 (= 2x pool 6 lane: 6 render + ruang
//   finalisasi/TTS; pekerja kebanyakan menunggu poll). Per batch tetap
//   pool+2. Dulu 10 batch x 8 pekerja = 80 scene in-flight.
// - finalisasi (cleaning+ffmpeg+simpan) maks 3 seperti sebelumnya,
//   slot diambil SEBELUM unduh hasil (bukan sesudah buffer 200MB di
//   tangan sambil antre).
// - merge maks 1 global (re-encode 1080 CPU-berat), satu antrean DB
//   yang sama untuk merge otomatis + manual. Dulu merge manual 5
//   bersamaan + merge otomatis tanpa batas.
// - byte buffer global maks 512MB reservasi: scene 64MB/reservasi
//   (unduh scene dibatasi 64MB, hasil 15s belasan MB; cleaning
//   menyalin buffer), merge 256MB/reservasi (scene di disk, output
//   dibaca sekali maks 256MB). Sisa RAM untuk API/tools lain.
const batasEnv = (nama: string, bawaan: number, min: number, maks: number): number => {
  const n = Math.trunc(Number(process.env[nama]))
  return Number.isFinite(n) && n > 0 ? Math.min(maks, Math.max(min, n)) : bawaan
}
export const MAKS_BATCH_BERJALAN_GLOBAL = batasEnv('ANIMASI_BATCH_MAKS', 4, 1, 8)
export const MAKS_PEKERJA_SCENE_GLOBAL = batasEnv('ANIMASI_PEKERJA_SCENE_MAKS', 12, 2, 24)
export const MAKS_FINALISASI_GLOBAL = batasEnv('ANIMASI_FINALISASI_MAKS', 3, 1, 8)
export const MAKS_MERGE_GLOBAL = 1
export const MAKS_BUFFER_GLOBAL_BYTES = batasEnv('ANIMASI_BUFFER_MAKS_MB', 512, 128, 2048) * 1024 * 1024
export const RESERVASI_BUFFER_SCENE_BYTES = 64 * 1024 * 1024
export const RESERVASI_BUFFER_MERGE_BYTES = 256 * 1024 * 1024
/** Antre slot finalisasi+buffer sebelum unduh: lewat ini scene error
 *  rekonsiliasi job yang sama (auto-retry), bukan menggantung. */
export const MAKS_ANTRE_SLOT_FINALISASI_MS = 600_000
/** Deadline merge total (unduh scene ke disk + ffmpeg + simpan). */
export const DEADLINE_MERGE_MS = 720_000

const semaphoreFinalisasiGlobal = buatSemaphore(MAKS_FINALISASI_GLOBAL)
const semaphorePekerjaSceneGlobal = buatSemaphore(MAKS_PEKERJA_SCENE_GLOBAL)
const semaphoreMergeGlobal = buatSemaphore(MAKS_MERGE_GLOBAL)
const semaphoreBufferGlobal = buatSemaphoreByte(MAKS_BUFFER_GLOBAL_BYTES)

/**
 * Ambil slot semaphore dalam irisan pendek sambil memeriksa pembatalan
 * (batch di-stop operator) supaya penunggu slot tidak buta terhadap
 * stop selama antre panjang. Total antre dibatasi maksMs bila diisi.
 */
async function ambilSlotSambilCekBatal(
  ambil: (opsi: OpsiAmbilSemaphore) => Promise<() => void>,
  opsi: { maksMs?: number; dibatalkan?: () => boolean; label: string },
): Promise<() => void> {
  const mulai = Date.now()
  for (;;) {
    if (opsi.dibatalkan?.()) throw new Error(`${opsi.label} dibatalkan (batch dihentikan operator)`)
    const sisa = opsi.maksMs === undefined ? 5_000 : opsi.maksMs - (Date.now() - mulai)
    if (sisa <= 0) throw new Error(`${opsi.label} melewati batas antre ${Math.round((opsi.maksMs ?? 0) / 1000)} detik`)
    try {
      return await ambil({ timeoutMs: Math.min(5_000, sisa) })
    } catch (e: any) {
      if (!/antre (semaphore|buffer) melewati/.test(String(e?.message || ''))) throw e
      // Irisan habis: cek batal/total lalu antre lagi (FIFO per irisan;
      // penunggu lama bisa disalip sesaat oleh pendatang baru di celah
      // irisan — diterima, batas total tetap dijaga).
    }
  }
}

/**
 * Catat pemakaian upstream worker ke nexabot_upstream_usage (selama ini
 * hanya relay/orchestrator yang mencatat; job worker Animasi/Dracin
 * tidak terlihat di audit pool). Kredensial akun pembuat job hanya
 * diteruskan ke recordSessionUsage yang menyimpan sidik jarinya —
 * tidak pernah ditulis/di-log di sini. Akun tak dikenal (sudah keluar
 * pool) = tidak dicatat, kembalikan false; pencatatan tidak pernah
 * menjatuhkan scene.
 */
export function catatUsageUpstreamWorker(userId: number, accountId: string, statusCode: number): boolean {
  try {
    const akun = serverAccounts().find((a) => a.id === accountId)
    const secret = akun?.cookie || akun?.apiKey || ''
    if (!akun || !secret) return false
    recordSessionUsage({
      userId,
      sessionId: accountId,
      credentialKind: akun.cookie ? 'cookie' : 'api-key',
      secret,
      statusCode,
      route: 'submit',
    })
    return true
  } catch {
    return false
  }
}

/**
 * Klaim satu scene antre untuk diproses: queued → generating lewat UPDATE
 * bersyarat. Hanya pemenang klaim (changes = 1) yang boleh memproses;
 * worker/proses lain yang memindai antrean yang sama kalah dan melewati
 * scene ini, jadi tidak ada proses dobel (dobel potong/dobel submit).
 * Scene 'generating' berjob adalah resume restart dan tidak diklaim di
 * sini — ia dilanjutkan poll-nya oleh pemindai antrean.
 */
/** Lease scene dianggap basi sesudah sekian ms tanpa heartbeat. */
export const LEASE_SCENE_BASI_MS = 120_000

function tokenKlaimBaru(): string {
  return `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** Umur lease dari updated_at SQLite (UTC 'YYYY-MM-DD HH:MM:SS'). */
export function umurLeaseSceneMs(updatedAt: string | undefined, sekarang = Date.now()): number {
  if (!updatedAt) return Infinity
  const t = Date.parse(updatedAt.replace(' ', 'T') + 'Z')
  return Number.isFinite(t) ? sekarang - t : Infinity
}

export function klaimSceneUntukProses(sceneId: number): boolean {
  const hasil = db.prepare(
    "UPDATE animasi_batch_scene SET status = 'generating', klaim_token = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued'",
  ).run(tokenKlaimBaru(), sceneId)
  return hasil.changes === 1
}

/**
 * Ambil alih scene 'generating' HANYA bila lease-nya basi (pemilik lama
 * mati/restart, heartbeat berhenti). Lease segar tidak pernah disentuh:
 * scene itu sedang diproses run lain (tunggu lane/submit/poll) dan
 * memvonisnya "tidak bisa dilacak" adalah bug live 2026-12-27.
 * Mengembalikan token baru bila menang, null bila masih milik run lain.
 */
export function ambilAlihSceneGenerating(scene: Pick<SceneRow, 'id' | 'updated_at'>): string | null {
  if (umurLeaseSceneMs(scene.updated_at) < LEASE_SCENE_BASI_MS) return null
  const token = tokenKlaimBaru()
  const hasil = db.prepare(
    `UPDATE animasi_batch_scene SET klaim_token = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND status = 'generating'
       AND updated_at <= datetime('now', '-120 seconds')`,
  ).run(token, scene.id)
  return hasil.changes === 1 ? token : null
}

/** Heartbeat lease selama scene diproses (token pemilik saja). */
export function detakLeaseScene(sceneId: number): void {
  db.prepare(
    "UPDATE animasi_batch_scene SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'generating'",
  ).run(sceneId)
}

/**
 * Finalisasi STOP: hanya scene yang masih antre (queued) yang ditandai
 * stopped. Scene in-flight (generating, apalagi sudah berbayar/berjob)
 * TIDAK ditimpa stopped di sini — nasibnya diputuskan jalur prosesnya
 * sendiri (error belum-jelas tanpa refund, atau selesai), supaya status
 * dan uangnya tidak berbohong.
 */
export function tandaiSceneAntreStopped(batchId: number): void {
  db.prepare("UPDATE animasi_batch_scene SET status = 'stopped', error = CASE WHEN error = '' THEN 'Dihentikan operator.' ELSE error END, updated_at = CURRENT_TIMESTAMP WHERE batch_id = ? AND status = 'queued'").run(batchId)
}

/**
 * Rencana retry satu scene error/stopped:
 * - 'rekonsiliasi': scene sudah membayar (usage 'used') dan job upstream
 *   tercatat — atau admin tanpa usage tetapi berjob. Retry HANYA
 *   mem-poll/mengunduh job yang sama; usage_id + upstream_job_id +
 *   video_url dipertahankan, tidak ada potong saldo/submit baru, jadi
 *   tidak mungkin charge dobel. Ini jalur scene yang sukses tetapi gagal
 *   diunduh/disimpan, timeout poll, dan stop sesudah job dibuat — dulu
 *   semuanya terkunci 409 "hubungi admin" selamanya: berbayar, tanpa
 *   video, tanpa jalan keluar.
 * - 'submit-baru': usage sudah direfund (job dinyatakan gagal / gagal
 *   sebelum job) atau belum pernah dipotong — jejak lama dibersihkan,
 *   worker memotong + submit seperti percobaan pertama.
 * - 'terkunci': usage 'used' tetapi job TIDAK tercatat (crash di tengah
 *   submit: job mungkin terbentuk tanpa id) atau baris usage hilang.
 *   Submit baru bisa menggandakan job upstream. Scene berpenanda
 *   ambigu/intent terkunci HANYA selama tenggat rekonsiliasi 30 menit;
 *   sesudahnya 'submit-baru' (pemanggil merefund usage yang masih
 *   'used' lebih dulu — penyapu berkala biasanya sudah melakukannya).
 *   Berlaku admin (tanpa usage) juga: yang dilindungi kredit pool.
 */
export type RencanaRetryScene = 'rekonsiliasi' | 'submit-baru' | 'terkunci'

export function rencanaRetryScene(
  scene: { usage_id: number | null; upstream_job_id: string; video_url?: string; error?: string },
  statusUsage: string | null | undefined,
  sekarangMs: number = Date.now(),
): RencanaRetryScene {
  // Hasil sinkron completed+resultUrl tanpa job_id: URL hasil
  // tersimpan adalah bukti berbayar; Retry mengunduh URL yang sama
  // tanpa potong/submit baru (bukan terkunci ambigu).
  if (!scene.upstream_job_id && scene.video_url) {
    if (scene.usage_id && statusUsage !== 'used' && statusUsage !== 'refunded') return 'terkunci'
    return statusUsage === 'refunded' ? 'submit-baru' : 'rekonsiliasi'
  }
  if (!scene.upstream_job_id) {
    const statusPenanda = statusPenandaScene(scene.error, sekarangMs)
    if (statusPenanda === 'menunggu') return 'terkunci'
    if (statusPenanda === 'kedaluwarsa') {
      // Tenggat lewat: job yatim tidak ditemukan, refund + submit baru.
      // Baris usage hilang tetap terkunci — uang member jangan ditebak.
      if (scene.usage_id && statusUsage !== 'used' && statusUsage !== 'refunded') return 'terkunci'
      return 'submit-baru'
    }
  }
  if (scene.usage_id) {
    if (statusUsage === 'used') return scene.upstream_job_id ? 'rekonsiliasi' : 'terkunci'
    if (statusUsage === 'refunded') return 'submit-baru'
    return 'terkunci' // baris usage hilang/status tak dikenal: jangan tebak uang member
  }
  return scene.upstream_job_id ? 'rekonsiliasi' : 'submit-baru'
}

export type HasilAntreUlangScene =
  | { ok: true; rencana: RencanaRetryScene }
  | { ok: false; status: 404 | 409; error: string }

/**
 * Antrekan ulang satu scene gagal secara ATOMIK (satu transaksi sinkron:
 * baca batch+scene, putuskan, tulis — tidak ada await di tengah, jadi
 * retry ganda / stop / finalisasi worker tidak bisa menyela di antara
 * cek dan tulis; UPDATE bersyarat menjaga proses lain yang balapan).
 * Scene hanya berpindah dari error/stopped; pemenang pertama yang
 * mengantrekan, retry berikutnya melihat queued/generating dan ditolak
 * 409 — tidak ada jalur yang membersihkan usage/job scene in-flight
 * lalu memicu potong+submit kedua.
 */
export function antrekanUlangSceneBatch(
  batchId: number,
  idx: number,
  opsi: { bolehSaatBatchJalan: boolean; generateLagiBerbayar?: boolean },
): HasilAntreUlangScene {
  const jalankan = db.transaction((): HasilAntreUlangScene => {
    const batch = db.prepare('SELECT * FROM animasi_batch WHERE id = ?').get(batchId) as BatchRow | undefined
    if (!batch) return { ok: false, status: 404, error: 'Batch tidak ditemukan' }
    const scene = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND idx = ?').get(batchId, idx) as SceneRow | undefined
    if (!scene) return { ok: false, status: 404, error: 'Scene tidak ditemukan' }
    const generateLagi = opsi.generateLagiBerbayar === true && scene.status === 'done' && scene.watermark_bersih === 1
    if (scene.status === 'done' && scene.watermark_bersih === 1 && !generateLagi) {
      return { ok: false, status: 409, error: 'Scene ini sudah selesai — tidak perlu diulang.' }
    }
    // Scene done lama tanpa bukti bersih (final_url sebelum gerbang
    // keras, masih berwatermark): boleh diulang sebagai rekonsiliasi
    // finishing job yang sama, tanpa potong/submit baru.
    if (scene.status === 'queued' || scene.status === 'generating') {
      return { ok: false, status: 409, error: 'Scene ini sedang dibuat — tunggu hasilnya dulu.' }
    }
    if (batch.status === 'stopping') {
      return { ok: false, status: 409, error: 'Batch sedang dihentikan — tunggu berhenti dulu untuk mengulang scene.' }
    }
    if (!opsi.bolehSaatBatchJalan && (batch.status === 'queued' || batch.status === 'running')) {
      return { ok: false, status: 409, error: 'Batch masih berjalan — tunggu selesai dulu untuk mengulang scene.' }
    }
    if (String(scene.error || '').startsWith('[hold-terminal:')) {
      return { ok: false, status: 409, error: 'Scene ini sedang difinalisasi otomatis (hold job lama melewati ambang) — tunggu sebentar lalu tekan Ulangi.' }
    }
    const statusUsage = scene.usage_id
      ? (db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(scene.usage_id) as { status: string } | undefined)?.status
      : undefined
    // Generate Lagi scene selesai = submit BARU berbayar; usage lama
    // TIDAK direfund (video lama sudah terkirim) dan tidak direkonsiliasi.
    const rencana = generateLagi ? 'submit-baru' as const : rencanaRetryScene(scene, statusUsage)
    if (rencana === 'terkunci') {
      const penanda = bacaPenandaScene(scene.error)
      if (penanda && !scene.upstream_job_id) {
        const sisaMenit = Math.max(1, Math.ceil(
          (penanda.padaMs + TENGGAT_REKONSILIASI_AMBIGU_MS - Date.now()) / 60_000,
        ))
        return {
          ok: false,
          status: 409,
          error: `Submit scene ini belum terkonfirmasi dan job-nya mungkin sudah terbentuk tanpa id tercatat, jadi submit baru dilarang selama tenggat rekonsiliasi (sisa ±${sisaMenit} menit) agar tidak dobel. ${scene.usage_id ? 'Saldo ditahan dan akan direfund otomatis sesudah tenggat, lalu' : 'Sesudah tenggat'} scene boleh diulang.`,
        }
      }
      return {
        ok: false,
        status: 409,
        error: 'Saldo scene ini sudah terpotong tetapi job-nya tidak tercatat, jadi hasilnya belum bisa dipastikan tanpa risiko dobel — hubungi admin sebelum mengulang.',
      }
    }
    if (!generateLagi && rencana === 'submit-baru' && scene.usage_id && statusUsage === 'used') {
      // Satu-satunya jalan submit-baru dengan usage masih 'used' adalah
      // penanda ambigu yang tenggatnya lewat: refund DULU (idempoten,
      // di transaksi yang sama) sebelum jejak usage dibersihkan di
      // bawah, supaya uang member tidak hilang jadi usage yatim.
      // Hasil refund diperiksa: gagal = jangan bersihkan jejak dan
      // jangan klaim saldo kembali.
      if (!refundBerhasil(refund(scene.usage_id))) {
        return { ok: false, status: 409, error: 'Saldo scene ini belum berhasil direfund otomatis — hubungi admin sebelum mengulang, supaya tidak terpotong dobel.' }
      }
    }
    const ubahScene = rencana === 'rekonsiliasi'
      // Pertahankan usage_id/upstream_job_id/upstream_account_id/video_url:
      // worker melanjutkan poll+unduh job yang sama, tanpa potong/submit baru.
      ? db.prepare("UPDATE animasi_batch_scene SET status = 'queued', final_url = '', watermark_bersih = 0, watermark_skor_pada = '', finishing_ulang = 0, next_retry_at = 0, error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('error','stopped','done')").run(scene.id)
      : db.prepare("UPDATE animasi_batch_scene SET status = 'queued', usage_id = NULL, upstream_job_id = '', upstream_account_id = '', video_url = '', final_url = '', watermark_bersih = 0, watermark_skor_pada = '', finishing_ulang = 0, error = '', upaya_safety = 0, upaya_dialog = 0, prompt_override = '', hold_berjob_pada_ms = 0, upaya_rekonsiliasi = 0, next_retry_at = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('error','stopped','done')").run(scene.id)
    if (ubahScene.changes !== 1) {
      return { ok: false, status: 409, error: 'Scene ini sedang dibuat — tunggu hasilnya dulu.' }
    }
    // Batch running tetap running (worker aktif memindai ulang antrean;
    // finalisasinya batal bila antrean ini muncul di tengah finalisasi).
    // Batch final/stopped dihidupkan lagi. Stopping sudah ditolak di atas
    // dan syarat status di sini menjaga balapan proses lain: bila batch
    // berubah jadi stopping, seluruh transaksi dibatalkan.
    const ubahBatch = db.prepare(
      "UPDATE animasi_batch SET status = CASE WHEN status = 'running' THEN 'running' ELSE 'queued' END, merged_url = '', error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'stopping'",
    ).run(batchId)
    if (ubahBatch.changes !== 1) {
      throw new Error('__retry_batch_stopping__')
    }
    return { ok: true, rencana }
  })
  try {
    return jalankan()
  } catch (e: any) {
    if (e?.message === '__retry_batch_stopping__') {
      return { ok: false, status: 409, error: 'Batch sedang dihentikan — tunggu berhenti dulu untuk mengulang scene.' }
    }
    throw e
  }
}

/**
 * Antrekan FINISHING ULANG satu scene done (klaim bersih lama false
 * positive sebelum cleaner skor template d62f0e1): worker mengunduh
 * job asli upstream + cleaner baru, tanpa potong saldo/submit baru,
 * member+admin sama. final_url lama DIPERTAHANKAN selama proses dan
 * hanya diganti bila pengganti terverifikasi skor template; gagal =
 * file lama tetap + pesan jelas. Atomik seperti retry.
 */
export function antrekanFinishingUlangScene(
  batchId: number,
  idx: number,
): HasilAntreUlangScene {
  const jalankan = db.transaction((): HasilAntreUlangScene => {
    const batch = db.prepare('SELECT * FROM animasi_batch WHERE id = ?').get(batchId) as BatchRow | undefined
    if (!batch) return { ok: false, status: 404, error: 'Batch tidak ditemukan' }
    const scene = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND idx = ?').get(batchId, idx) as SceneRow | undefined
    if (!scene) return { ok: false, status: 404, error: 'Scene tidak ditemukan' }
    if (scene.status === 'queued' || scene.status === 'generating') {
      return { ok: false, status: 409, error: 'Scene ini sedang diproses — tunggu hasilnya dulu.' }
    }
    if (scene.status !== 'done' || !scene.final_url) {
      return { ok: false, status: 409, error: 'Finishing ulang hanya untuk scene selesai yang punya hasil — scene gagal memakai tombol Ulangi.' }
    }
    if (!scene.upstream_job_id) {
      return { ok: false, status: 409, error: 'Job asli scene ini tidak tercatat, jadi finishing ulang dari hasil upstream tidak bisa dijalankan tanpa risiko potong baru — hubungi admin.' }
    }
    if (batch.status === 'stopping') {
      return { ok: false, status: 409, error: 'Batch sedang dihentikan — tunggu berhenti dulu untuk finishing ulang.' }
    }
    const ubahScene = db.prepare(
      "UPDATE animasi_batch_scene SET status = 'queued', finishing_ulang = 1, next_retry_at = 0, error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'done' AND final_url <> '' AND upstream_job_id <> ''",
    ).run(scene.id)
    if (ubahScene.changes !== 1) {
      return { ok: false, status: 409, error: 'Scene ini sedang diproses — tunggu hasilnya dulu.' }
    }
    // merged_url lama dipertahankan di DB; publik menandainya perlu
    // verifikasi sampai semua scene terbukti skor template, lalu
    // finalisasi worker menggabung ulang otomatis dari file bersih.
    const ubahBatch = db.prepare(
      "UPDATE animasi_batch SET status = CASE WHEN status = 'running' THEN 'running' ELSE 'queued' END, error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'stopping'",
    ).run(batchId)
    if (ubahBatch.changes !== 1) throw new Error('__retry_batch_stopping__')
    return { ok: true, rencana: 'rekonsiliasi' }
  })
  try {
    return jalankan()
  } catch (e: any) {
    if (e?.message === '__retry_batch_stopping__') {
      return { ok: false, status: 409, error: 'Batch sedang dihentikan — tunggu berhenti dulu untuk finishing ulang.' }
    }
    throw e
  }
}

/**
 * Penyapu usage yatim + kunci ambigu (dipanggil berkala dari tick
 * worker, ter-throttle). Idempoten: refund lewat autoRefundUsage
 * (usage 'used' sekali saja) dan pembaruan scene bersyarat keadaan
 * yang sama, jadi sapuan ganda/race retry tidak menggandakan apa pun.
 *
 * 1. Scene error/stopped berpenanda ambigu/intent yang tenggat 30
 *    menitnya lewat, atau scene error/stopped TANPA penanda tetapi
 *    usage 'used' tanpa job dan sudah tua (legacy terkunci admin):
 *    refund usage, pesan dibuka kunci — Retry berikutnya submit baru.
 *    Admin tanpa usage: penanda dibersihkan saja.
 * 2. Scene generating lease-basi tanpa job tetapi berusage/berpenanda
 *    (crash di tengah submit, batch-nya mungkin final sehingga tidak
 *    dipindai lagi): divonis error berpenanda ambigu (tenggat dari
 *    penanda intent/heartbeat terakhir), BUKAN langsung refund —
 *    job yatim mungkin masih jalan di pool.
 * 3. Usage 'used' label animasi/dracin yang tidak dirujuk scene mana
 *    pun dan lebih tua dari AMBANG_USAGE_YATIM_MS: yatim jendela
 *    potong→simpan usage_id (crash di antaranya), direfund.
 * Scene berjob yang masih dalam ambang hold tidak disentuh
 * (rekonsiliasi job sama); lewat ambang hold = refund terminal/
 * eskalasi admin (lihat kandidatBerjob di bawah).
 */
export function sapuUsageYatimScene(sekarangMs: number = Date.now()): {
  direfund: number
  dibukaKunci: number
  yatimDirefund: number
  holdTerminal: number
  eskalasiAdmin: number
} {
  pastikanKolomHoldScene()
  let direfund = 0
  let dibukaKunci = 0
  let yatimDirefund = 0
  let holdTerminal = 0
  let eskalasiAdmin = 0

  // ── Scene error/stopped BERJOB (atau hasil sinkron ber-video_url) ──
  // Dulu penyapu hanya menyentuh scene tanpa job: scene berjob yang
  // gagal unduh/finishing ditahan saldonya selamanya bila user tidak
  // menekan Retry. Sekarang umur hold + upaya persisten menentukan
  // terminal (holdBerjobTerminal): refund diperiksa hasilnya, jejak
  // job dibersihkan, Ulangi submit baru. Refund yang tidak bisa
  // dibuktikan = eskalasi admin jujur, saldo TIDAK diklaim kembali.
  const kandidatBerjob = db.prepare(
    `SELECT s.*, u.status AS status_usage
     FROM animasi_batch_scene s
     LEFT JOIN nexabot_usage u ON u.id = s.usage_id
     WHERE (s.upstream_job_id <> '' OR s.video_url <> '')
       AND s.status IN ('error','stopped')
       AND COALESCE(s.finishing_ulang, 0) = 0
     ORDER BY s.id LIMIT 200`,
  ).all() as Array<SceneRow & { status_usage: string | null }>
  for (const scene of kandidatBerjob) {
    const umurSceneMs = umurLeaseSceneMs(scene.updated_at, sekarangMs)
    let holdPadaMs = scene.hold_berjob_pada_ms ?? 0
    if (!holdPadaMs) {
      // Cap awal hold dari updated_at error (tanpa mengubah updated_at).
      holdPadaMs = sekarangMs - (Number.isFinite(umurSceneMs) ? umurSceneMs : 0)
      db.prepare('UPDATE animasi_batch_scene SET hold_berjob_pada_ms = ? WHERE id = ? AND hold_berjob_pada_ms = 0')
        .run(holdPadaMs, scene.id)
    }
    const umurHoldMs = sekarangMs - holdPadaMs
    if (!holdBerjobTerminal(umurHoldMs, scene.upaya_rekonsiliasi ?? 0)) continue
    // Eskalasi segar (<30 menit) tidak dicoba ulang tiap sapuan;
    // sesudah itu refund dicoba lagi (admin mungkin sudah membetulkan).
    const eskalasiLama = /^\[eskalasi-admin:(\d+)\]/.exec(String(scene.error || ''))
    if (eskalasiLama && sekarangMs - Number(eskalasiLama[1]) < 30 * 60 * 1000) continue
    // Klaim terminal dulu (penanda hold-terminal memblokir Retry
    // rekonsiliasi balapan); crash sesudah klaim dilanjutkan sapuan
    // berikut karena penanda ini tidak dilewati.
    if (!String(scene.error || '').startsWith('[hold-terminal:')) {
      const klaim = db.prepare(
        "UPDATE animasi_batch_scene SET error = ? WHERE id = ? AND status IN ('error','stopped') AND error = ?",
      ).run(`[hold-terminal:${sekarangMs}] ${scene.error || ''}`, scene.id, scene.error)
      if (klaim.changes !== 1) continue
    }
    const eskalasi = (sebab: string): void => {
      const hasil = db.prepare(
        `UPDATE animasi_batch_scene SET error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN ('error','stopped')`,
      ).run(
        `[eskalasi-admin:${sekarangMs}] Hasil scene ini tidak bisa diambil lagi sesudah batas hold ${Math.round(MAKS_HOLD_BERJOB_MS / 60_000)} menit dan saldo scene ini BELUM berhasil direfund otomatis (${sebab}) — hubungi admin untuk pengembalian saldo, jangan buat batch baru untuk scene ini.`,
        scene.id,
      )
      if (hasil.changes === 1) eskalasiAdmin += 1
    }
    if (scene.usage_id && scene.status_usage !== 'used' && scene.status_usage !== 'refunded') {
      eskalasi('baris usage tidak ditemukan/status tidak dikenal')
      continue
    }
    let statusRefund: StatusRefundScene = 'tanpa-usage'
    if (scene.usage_id && scene.status_usage === 'used') {
      statusRefund = refund(scene.usage_id)
      if (!refundBerhasil(statusRefund)) {
        eskalasi('refund otomatis gagal')
        continue
      }
      if (statusRefund === 'direfund') direfund += 1
    } else if (scene.usage_id) {
      statusRefund = 'sudah-direfund'
    }
    const frasa = frasaRefundScene(statusRefund)
    const hasil = db.prepare(
      `UPDATE animasi_batch_scene
       SET upstream_job_id = '', upstream_account_id = '', video_url = '',
           hold_berjob_pada_ms = 0, upaya_rekonsiliasi = 0, next_retry_at = 0,
           error = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status IN ('error','stopped')`,
    ).run(
      `Hasil job scene ini tidak bisa diambil lagi sesudah batas hold (file upstream kedaluwarsa 30 menit, upaya otomatis habis/batas ${Math.round(MAKS_HOLD_BERJOB_MS / 60_000)} menit tercapai)${frasa ? ` — ${frasa}` : ''}, tekan Ulangi untuk generate ulang scene ini saja.`,
      scene.id,
    )
    if (hasil.changes === 1) holdTerminal += 1
  }

  const kandidat = db.prepare(
    `SELECT s.*, u.status AS status_usage
     FROM animasi_batch_scene s
     LEFT JOIN nexabot_usage u ON u.id = s.usage_id
     WHERE s.upstream_job_id = '' AND s.video_url = ''
       AND s.status IN ('error','stopped','generating')
       AND (s.usage_id IS NOT NULL OR s.error LIKE '[submit-ambigu:%' OR s.error LIKE '[intent-%')
     ORDER BY s.id LIMIT 200`,
  ).all() as Array<SceneRow & { status_usage: string | null }>
  for (const scene of kandidat) {
    const penanda = bacaPenandaScene(scene.error)
    const umurSceneMs = umurLeaseSceneMs(scene.updated_at, sekarangMs)
    if (scene.status === 'generating') {
      if (umurSceneMs < LEASE_SCENE_BASI_MS) continue // pemilik masih hidup
      if (!scene.usage_id && !penanda) continue // resume normal tanpa jejak bayar/submit
      const padaMs = penanda?.padaMs ?? (sekarangMs - umurSceneMs)
      const hasil = db.prepare(
        "UPDATE animasi_batch_scene SET status = 'error', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'generating' AND upstream_job_id = ''",
      ).run(pesanAmbiguScene(padaMs, 'proses terputus sesudah submit dimulai', !!scene.usage_id), scene.id)
      if (hasil.changes === 1) dibukaKunci += 1
      continue
    }
    const kedaluwarsa = penanda
      ? sekarangMs - penanda.padaMs >= TENGGAT_REKONSILIASI_AMBIGU_MS
      : umurSceneMs >= TENGGAT_REKONSILIASI_AMBIGU_MS
    if (!kedaluwarsa) continue
    let statusRefund: StatusRefundScene = 'tanpa-usage'
    if (scene.usage_id && scene.status_usage === 'used') {
      statusRefund = refund(scene.usage_id)
      if (!refundBerhasil(statusRefund)) continue // jangan buka kunci/klaim refund
      if (statusRefund === 'direfund') direfund += 1
    } else if (scene.usage_id && scene.status_usage === 'refunded') {
      statusRefund = 'sudah-direfund'
    } else if (scene.usage_id) {
      continue // baris usage hilang: jangan tebak uang member
    }
    const frasa = frasaRefundScene(statusRefund)
    const hasil = db.prepare(
      "UPDATE animasi_batch_scene SET error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('error','stopped') AND upstream_job_id = '' AND error = ?",
    ).run(
      `Submit scene sebelumnya tidak terkonfirmasi dan job yatimnya tidak ditemukan sesudah tenggat rekonsiliasi 30 menit${frasa ? ` — ${frasa} otomatis` : ''}, tekan Ulangi untuk generate ulang scene ini saja.`,
      scene.id,
      scene.error,
    )
    if (hasil.changes === 1) dibukaKunci += 1
  }
  const batasYatim = new Date(sekarangMs - AMBANG_USAGE_YATIM_MS).toISOString().replace('T', ' ').slice(0, 19)
  const yatim = db.prepare(
    `SELECT id FROM nexabot_usage
     WHERE status = 'used' AND batch_id IN ('animasi','dracin')
       AND created_at <= ?
       AND id NOT IN (SELECT usage_id FROM animasi_batch_scene WHERE usage_id IS NOT NULL)
     ORDER BY id LIMIT 100`,
  ).all(batasYatim) as Array<{ id: number }>
  for (const baris of yatim) {
    if (tafsirkanHasilRefund(autoRefundUsage('nexabot_usage', 'nexabot_balance', baris.id))) yatimDirefund += 1
  }
  if (direfund || dibukaKunci || yatimDirefund || holdTerminal || eskalasiAdmin) {
    console.log(`[animasi-worker] penyapu usage yatim: refund ambigu=${direfund} kunci dibuka=${dibukaKunci} usage yatim direfund=${yatimDirefund} hold berjob terminal=${holdTerminal} eskalasi admin=${eskalasiAdmin}`)
  }
  return { direfund, dibukaKunci, yatimDirefund, holdTerminal, eskalasiAdmin }
}

let sapuanTerakhirMs = 0
function sapuUsageYatimBerkala(): void {
  const sekarang = Date.now()
  if (sekarang - sapuanTerakhirMs < 60_000) return
  sapuanTerakhirMs = sekarang
  try {
    sapuUsageYatimScene(sekarang)
  } catch (e: any) {
    console.warn('[animasi-worker] penyapu usage yatim gagal:', String(e?.message || e).slice(0, 160))
  }
}

/**
 * Finalisasi STOP satu batch: scene antre → stopped, scene generating
 * YATIM → error yang bisa di-retry, batch → stopped, dalam satu transaksi.
 * Prasyarat pemanggil: tidak ada run aktif yang sedang memproses scene
 * batch ini (worker memanggilnya sesudah antrean run-nya habis, atau saat
 * tick menemukan batch stopping/stopped tanpa run — mis. sesudah restart).
 * Tanpa ini, scene generating berjob pada batch yang di-stop lalu server
 * restart tidak pernah disentuh lagi: batch stopped tidak dipindai tick
 * dan retry menolak scene generating — yatim selamanya, sudah berbayar.
 * Jejak usage/job/video_url dipertahankan supaya Retry = rekonsiliasi
 * job yang sama tanpa charge dobel.
 */
export function finalisasiStopBatch(batchId: number): void {
  db.transaction(() => {
    tandaiSceneAntreStopped(batchId)
    const yatim = db.prepare(
      "SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND status = 'generating'",
    ).all(batchId) as SceneRow[]
    for (const scene of yatim) {
      // Lease segar = run lain masih memproses scene ini; jangan vonis.
      if (umurLeaseSceneMs(scene.updated_at) < LEASE_SCENE_BASI_MS) continue
      const penandaYatim = bacaPenandaScene(scene.error)
      const pesan = scene.upstream_job_id
        ? 'Dihentikan operator; job sudah dibuat di ARKX Nxbot sehingga saldo belum direfund — tekan Retry untuk memeriksa/mengambil job yang sama tanpa potong saldo baru.'
        : scene.usage_id || penandaYatim
          // Terpotong/berintent tanpa job tercatat = ambigu: tahan +
          // tenggat rekonsiliasi, penyapu merefund sesudahnya — bukan
          // terkunci hubungi-admin selamanya.
          ? pesanAmbiguScene(
              penandaYatim?.padaMs ?? (Date.now() - umurLeaseSceneMs(scene.updated_at)),
              'dihentikan operator sesudah submit dimulai tetapi job belum tercatat',
              !!scene.usage_id,
            )
          : 'Dihentikan operator; job sebelumnya tidak bisa dilacak. Silakan Retry scene ini.'
      db.prepare("UPDATE animasi_batch_scene SET status = 'error', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'generating'")
        .run(pesan, scene.id)
    }
    db.prepare("UPDATE animasi_batch SET status = 'stopped', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued','running','stopping','stopped')")
      .run(batchId)
  })()
}

/**
 * Coba finalisasi batch (done/failed) secara atomik terhadap retry.
 * Keputusan diambil dari baris TERBARU di dalam transaksi:
 * - 'antrean': masih ada scene queued/generating (retry masuk saat worker
 *   memfinalisasi) → batch TIDAK ditandai final; pemanggil memindai ulang
 *   antrean. Dulu finalisasi menimpa status jadi failed dan scene retry
 *   tertinggal queued di batch final — tidak dipindai tick, retry menolak
 *   scene queued, yatim selamanya.
 * - 'berhenti': batch stopping/stopped (stop masuk saat finalisasi/merge)
 *   → pemanggil menjalankan finalisasiStopBatch.
 * - 'final': status batch ditulis dari fields (atau hasil callback atas
 *   scene terbaru, untuk hitungan selesai/gagal yang tidak basi).
 */
export function cobaFinalisasiBatch(
  batchId: number,
  fields: Partial<Pick<BatchRow, 'status' | 'merged_url' | 'error'>> | ((scenes: SceneRow[]) => Partial<Pick<BatchRow, 'status' | 'merged_url' | 'error'>>),
): 'final' | 'antrean' | 'berhenti' {
  return db.transaction((): 'final' | 'antrean' | 'berhenti' => {
    const batch = db.prepare('SELECT * FROM animasi_batch WHERE id = ?').get(batchId) as BatchRow | undefined
    if (!batch || batch.status === 'stopping' || batch.status === 'stopped') return 'berhenti'
    const scenes = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(batchId) as SceneRow[]
    if (scenes.some((x) => x.status === 'queued' || x.status === 'generating')) return 'antrean'
    const isi = typeof fields === 'function' ? fields(scenes) : fields
    const set: string[] = []
    const params: unknown[] = []
    for (const [k, v] of Object.entries(isi)) {
      if (v === undefined) continue
      set.push(`${k} = ?`)
      params.push(v)
    }
    if (!set.length) return 'antrean'
    set.push('updated_at = CURRENT_TIMESTAMP')
    const hasil = db.prepare(
      `UPDATE animasi_batch SET ${set.join(', ')} WHERE id = ? AND status IN ('queued','running')`,
    ).run(...params, batchId)
    return hasil.changes === 1 ? 'final' : 'berhenti'
  })()
}

/**
 * Batch yang perlu disentuh tick: yang aktif (queued/running/stopping)
 * PLUS batch final yang masih menyimpan scene queued/generating (yatim
 * sisa stop+restart atau race retry-vs-finalisasi dari sebelum perbaikan
 * ini). Batch stopped yatim difinalisasi stop (scene jadi error/stopped
 * yang bisa di-retry); batch failed/done yatim diproses lagi antreannya.
 * Batch final bersih tidak pernah dipilih, jadi tidak ada loop.
 */
export function batchPerluDiproses(): BatchRow[] {
  return db.prepare(
    `SELECT * FROM animasi_batch
     WHERE status IN ('queued','running','stopping')
        OR (status IN ('stopped','failed','done')
            AND EXISTS (SELECT 1 FROM animasi_batch_scene s
                        WHERE s.batch_id = animasi_batch.id
                          AND s.status IN ('queued','generating')))
     ORDER BY id LIMIT 10`,
  ).all() as BatchRow[]
}

/** Batas unduhan media karakter (sheet/foto) — streaming berhenti di sini. */
export const MAKS_MEDIA_KARAKTER_BYTES = 8 * 1024 * 1024
/** Batas unduhan buffer satu scene/musik: hasil scene 15 detik
 *  belasan MB, 64MB longgar; dulu 200MB di memori sambil antre slot. */
export const MAKS_BUFFER_VIDEO_BYTES = 64 * 1024 * 1024
export const MAKS_BUFFER_MUSIK_BYTES = 32 * 1024 * 1024
/** Batas baca output merge ke memori untuk storeMedia. */
export const MAKS_BUFFER_GABUNGAN_BYTES = 256 * 1024 * 1024

/**
 * URL https → data URI base64 untuk media ARKX Nxbot (maks 8MB).
 * Lewat fetchAman: SSRF guard (https saja, IP privat/metadata diblokir,
 * DNS dicek semua alamat, redirect manual maks 3 divalidasi tiap hop)
 * dan batas ukuran streaming.
 */
async function ambilMedia(url: string, label: string): Promise<{ media?: string; gagal?: string }> {
  if (!url) return {}
  try {
    const hasil = await cobaUlang(2, () => fetchAman(url, {
      maksBytes: MAKS_MEDIA_KARAKTER_BYTES,
      timeoutMs: 20_000,
      appUrl: APP_URL,
    }))
    // Whitelist MIME: content-type upstream tidak dipercaya mentah
    // jadi data URI (text/html dsb. ditolak, bukan diteruskan).
    const musik = label.toLowerCase().includes('musik')
    const mimeMentah = String(hasil.contentType || '').toLowerCase()
    const mimeSah = musik
      ? /^audio\/(mpeg|mp3|wav|x-wav|ogg|mp4|aac)$/.test(mimeMentah)
      : /^image\/(jpeg|png|webp|gif)$/.test(mimeMentah)
    if (mimeMentah && !mimeSah) {
      return { gagal: `${label} bukan berkas ${musik ? 'audio' : 'gambar'} yang sah (${mimeMentah})` }
    }
    const mime = mimeSah ? mimeMentah : (musik ? 'audio/mpeg' : 'image/jpeg')
    return { media: `data:${mime};base64,${hasil.buffer.toString('base64')}` }
  } catch (e: any) {
    if (e?.status) return { gagal: `${label} gagal diambil (HTTP ${e.status})` }
    return { gagal: `${label} gagal diambil (${e?.message || 'tidak bisa diakses'})` }
  }
}

/**
 * Unduh buffer (hasil upstream, final_url internal, musik) dengan SSRF
 * guard yang sama; same-origin APP_URL (disk internal) boleh, CDN publik
 * https tetap jalan, batas streaming 200MB.
 */
async function ambilBuffer(url: string, timeoutMs: number = 60_000, maksBytes: number = MAKS_BUFFER_VIDEO_BYTES): Promise<Buffer> {
  const hasil = await fetchAman(url, {
    maksBytes,
    timeoutMs,
    appUrl: APP_URL,
  })
  return hasil.buffer
}

/**
 * Deteksi format audio dari magic bytes (bukan percaya content-type):
 * mp3 (ID3/frame sync), wav (RIFF/WAVE), ogg (OggS), flac (fLaC),
 * m4a/mp4 (ftyp), aac (ADTS), webm (EBML). Null = bukan audio yang
 * dikenal ffmpeg tempel/merge. Murni, untuk preflight + tes.
 */
export function deteksiFormatAudioMusik(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null
  if (buf.toString('ascii', 0, 3) === 'ID3') return 'mp3'
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0) {
    // Frame sync MPEG audio (mp3) atau ADTS (aac: layer bits 00).
    return (buf[1] & 0x06) === 0 ? 'aac' : 'mp3'
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return 'wav'
  if (buf.toString('ascii', 0, 4) === 'OggS') return 'ogg'
  if (buf.toString('ascii', 0, 4) === 'fLaC') return 'flac'
  if (buf.toString('ascii', 4, 8) === 'ftyp') return 'm4a'
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm'
  return null
}

/**
 * Preflight musik Animasi SEBELUM batch dibuat/dibayar: URL harus bisa
 * diunduh (SSRF guard yang sama), ukuran dalam batas merge
 * (MAKS_BUFFER_MUSIK_BYTES, streaming berhenti di batas), dan isinya
 * benar audio (magic bytes). Dulu musik yang rusak/kedaluwarsa baru
 * ketahuan saat merge — scene sudah dibayar semua dan gabungan jalan
 * buntu. Melempar Error berpesan jelas; route menolak batch sebelum
 * potong saldo apa pun. Admin = member.
 */
export async function preflightMusikAnimasi(
  musicUrl: string,
  deps: { unduh?: (url: string) => Promise<{ buffer: Buffer; contentType?: string }> } = {},
): Promise<{ format: string; bytes: number }> {
  const url = String(musicUrl || '').trim()
  if (!/^https:\/\//i.test(url)) {
    throw new Error('URL musik latar tidak valid (harus https) — periksa file musiknya, batch belum dibuat dan saldo belum dipotong.')
  }
  let hasil: { buffer: Buffer; contentType?: string }
  try {
    hasil = deps.unduh
      ? await deps.unduh(url)
      : await fetchAman(url, { maksBytes: MAKS_BUFFER_MUSIK_BYTES, timeoutMs: 30_000, appUrl: APP_URL })
  } catch (e: any) {
    throw new Error(`Musik latar tidak bisa diunduh untuk diperiksa (${String(e?.message || e).slice(0, 160)}) — ganti file musiknya, batch belum dibuat dan saldo belum dipotong.`)
  }
  const buf = hasil.buffer
  if (!buf?.length || buf.length < 1024) {
    throw new Error('File musik latar kosong/terlalu kecil — ganti file musiknya, batch belum dibuat dan saldo belum dipotong.')
  }
  if (buf.length > MAKS_BUFFER_MUSIK_BYTES) {
    throw new Error(`File musik latar melewati batas ${Math.round(MAKS_BUFFER_MUSIK_BYTES / 1024 / 1024)}MB — pakai file yang lebih kecil, batch belum dibuat dan saldo belum dipotong.`)
  }
  const format = deteksiFormatAudioMusik(buf)
  if (!format) {
    throw new Error(`File musik latar bukan audio yang dikenal (mp3/wav/ogg/flac/m4a/aac)${hasil.contentType ? ` — server menjawab ${String(hasil.contentType).slice(0, 60)}` : ''}. Ganti file musiknya, batch belum dibuat dan saldo belum dipotong.`)
  }
  return { format, bytes: buf.length }
}

/**
 * Ambil file final scene milik sendiri TANPA lewat domain publik:
 * final_url r2-object dibaca langsung dari R2 (GetObject), r2-file dari
 * disk uploads. Jalur publik (Cloudflare -> route proxy -> R2) terukur
 * ~1MB/detik sehingga merge 3 scene batch 39 timeout 180 detik dan
 * batch gagal digabung padahal scene selesai. Gagal jalur langsung ->
 * jatuh ke ambilBuffer publik seperti sebelumnya.
 */
async function ambilBufferInternal(url: string, timeoutMs: number = 180_000, maksBytes: number = MAKS_BUFFER_VIDEO_BYTES): Promise<Buffer> {
  try {
    const pathname = new URL(url).pathname
    if (pathname.startsWith(`${R2_OBJECT_BASE}/`)) {
      const key = decodeURIComponent(pathname.slice(R2_OBJECT_BASE.length + 1))
      const r2 = await getR2Client()
      if (r2 && key && !key.includes('..')) {
        const hasil = await r2.client.send(
          new r2.GetObjectCommand({ Bucket: r2BucketName(), Key: key }),
          { abortSignal: AbortSignal.timeout(timeoutMs) },
        )
        const buf = Buffer.from(await hasil.Body.transformToByteArray())
        if (buf.length > maksBytes) throw new Error(`file internal melewati batas ${Math.round(maksBytes / 1024 / 1024)}MB`)
        if (buf.length) return buf
      }
    } else if (pathname.startsWith(`${DISK_FILE_BASE}/`)) {
      const key = decodeURIComponent(pathname.slice(DISK_FILE_BASE.length + 1))
      if (key && !key.includes('..')) {
        const fs = await import('node:fs')
        const pathMod = await import('node:path')
        const stat = await fs.promises.stat(pathMod.join(UPLOAD_DIR, key))
        if (stat.size > maksBytes) throw new Error(`file internal melewati batas ${Math.round(maksBytes / 1024 / 1024)}MB`)
        const buf = await fs.promises.readFile(pathMod.join(UPLOAD_DIR, key))
        if (buf.length) return buf
      }
    }
  } catch (e: any) {
    console.warn(`[animasi-worker] ambil internal gagal, jatuh ke publik: ${String(e?.message || e).slice(0, 160)}`)
  }
  return ambilBuffer(url, timeoutMs, maksBytes)
}

/** Sidik teks+voice untuk hasil TTS tersimpan satu scene. */
export function kunciTtsScene(text: string, voice: string): string {
  return createHash('sha256').update(`${voice}\0${String(text || '').trim()}`).digest('hex')
}

/**
 * Voice-over Natural TTS NexaBot untuk satu scene (mode narasi).
 * Keputusan user 2027-01-02: VO Animasi dari provider NexaBot (job mode
 * tts di pool sesi yang sama dengan videonya), bukan API Gemini — script
 * tetap Gemini, video tetap Omni. Tidak ada kuota Gemini harian dan tidak
 * ada charge wallet tambahan di sini: harga scene Rp150 sudah termasuk
 * voice-over, biaya internalnya lane/paket pool. Gagal = error jelas,
 * TIDAK diam-diam balik ke Gemini TTS; scene masuk jalur retry finishing
 * job video yang sama tanpa potong saldo baru. Admin = member.
 *
 * Job/hasil TTS PERSISTEN di baris scene (tts_job_id/account/result_url/
 * wav_url + sidik teks+voice): retry finishing sesudah gagal
 * TTS/ffmpeg/simpan memakai WAV tersimpan, atau me-resume job TTS yang
 * sama — tidak submit TTS baru, lane NexaBot tidak dibakar lagi untuk
 * voice-over yang sudah jadi. Job tersimpan yang terbukti mati
 * dibersihkan supaya retry berikut submit segar. WAV disimpan dengan
 * kunci tak-tertebak dan URL-nya tidak pernah diekspos ke publik
 * (publik() route hanya menyerahkan field scene terpilih).
 */
async function buatVoiceover(
  userId: number, sceneId: number, text: string, voice: string,
  opsi: { signal?: AbortSignal; tenggatPadaMs?: number } = {},
): Promise<Buffer> {
  pastikanKolomHoldScene()
  const kunci = kunciTtsScene(text, voice)
  const baris = db.prepare(
    'SELECT tts_job_id, tts_account_id, tts_result_url, tts_wav_url, tts_kunci FROM animasi_batch_scene WHERE id = ?',
  ).get(sceneId) as SceneRow | undefined
  const simpananCocok = baris?.tts_kunci === kunci
  if (simpananCocok && baris?.tts_wav_url) {
    try {
      const wav = await ambilBufferInternal(baris.tts_wav_url, 30_000, 32 * 1024 * 1024)
      if (wav.length >= 44 && wav.toString('ascii', 0, 4) === 'RIFF') return wav
    } catch { /* WAV tersimpan hilang/kedaluwarsa: resume job/submit di bawah */ }
  }
  let wav: Buffer
  try {
    wav = await buatVoiceoverNexabot(text, voice, {
      // Scene berbayar: prioritas di atas preview gratis, tenggat persis
      // sisa budget finalisasi, abort deadline menghentikan TTS.
      prioritas: 'berbayar',
      signal: opsi.signal,
      tenggatPadaMs: opsi.tenggatPadaMs,
      onJobDibuat: (accountId) => { catatUsageUpstreamWorker(userId, accountId, 200) },
      jobTersimpan: simpananCocok && (baris?.tts_job_id || baris?.tts_result_url)
        ? { jobId: baris.tts_job_id || '', accountId: baris.tts_account_id || '', resultUrl: baris.tts_result_url || '' }
        : undefined,
      onJobTersimpan: (job) => {
        simpanScene(sceneId, {
          tts_job_id: job.jobId, tts_account_id: job.accountId,
          tts_result_url: job.resultUrl, tts_kunci: kunci,
        })
      },
    })
  } catch (e) {
    if (apakahTtsJobMati(e)) {
      // Job/hasil tersimpan mati: bersihkan supaya retry otomatis/
      // manual berikut submit TTS segar, bukan mengulang job mati.
      simpanScene(sceneId, { tts_job_id: '', tts_account_id: '', tts_result_url: '', tts_wav_url: '', tts_kunci: kunci })
    }
    throw e
  }
  // Simpan WAV hasil untuk retry finishing berikutnya. Gagal simpan
  // tidak menggagalkan scene (WAV sudah di tangan + job tersimpan).
  try {
    const key = makeSecureStorageKey('animasi-tts', 'wav')
    const stored = await storeMedia(wav, {
      ext: 'wav', mimeType: 'audio/wav', prefix: 'animasi-tts', key,
      timeoutMs: SIMPAN_SCENE_TIMEOUT_MS, latarBelakangR2: true,
      onR2Selesai: (cdnUrl, k) => {
        db.prepare("UPDATE animasi_batch_scene SET tts_wav_url = ? WHERE id = ? AND tts_wav_url LIKE '%' || ?")
          .run(cdnUrl, sceneId, k)
      },
    })
    simpanScene(sceneId, {
      tts_wav_url: stored.cdnUrl || `${APP_URL}${DISK_FILE_BASE}/${stored.key}`,
      tts_kunci: kunci,
    })
  } catch (e: any) {
    console.warn(`[animasi-worker] simpan WAV TTS scene ${sceneId} gagal (job TTS tetap tersimpan): ${String(e?.message || e).slice(0, 160)}`)
  }
  return wav
}

async function simpanVideo(
  buf: Buffer, prefix: string,
  onR2Selesai?: (cdnUrl: string, key: string) => void,
): Promise<string> {
  // Disk-dulu + R2 latar (sama seperti generate biasa): scene/merge
  // tidak menunggu upload R2; merge membaca final_url disk langsung.
  // onR2Selesai mengganti URL tersimpan ke R2 begitu upload selesai.
  const stored = await storeMedia(buf, {
    ext: 'mp4', mimeType: 'video/mp4', prefix,
    timeoutMs: SIMPAN_SCENE_TIMEOUT_MS, latarBelakangR2: true, onR2Selesai,
  })
  return stored.cdnUrl || `${APP_URL}${DISK_FILE_BASE}/${stored.key}`
}

/** Selesaikan satu scene: submit (bila perlu) → poll → unduh → suara/ffmpeg → simpan. */
async function prosesScene(
  batch: BatchRow,
  scene: SceneRow,
  input: AnimasiInput,
  admin: boolean,
  opsi: { promptOverride?: string; upayaSafety?: number; upayaDialog?: number } = {},
): Promise<void> {
  const upayaSafety = opsi.upayaSafety ?? scene.upaya_safety ?? 0
  const upayaDialog = opsi.upayaDialog ?? scene.upaya_dialog ?? 0
  const promptOverrideTersimpan = opsi.promptOverride ?? (scene.prompt_override || undefined)
  let usageId: number | null = scene.usage_id ?? null
  let jobId = scene.upstream_job_id || ''
  let accountId = scene.upstream_account_id || ''
  // Hasil sinkron completed+resultUrl tanpa job_id (parseSubmitSuccess
  // Paket 1): video_url tersimpan = hasil sudah jadi, lanjut unduh URL
  // itu — jangan poll job kosong, jangan submit/potong baru.
  let hasilUrlSinkron = !jobId && scene.video_url ? scene.video_url : ''
  let sudahPunyaJob = !!jobId || !!hasilUrlSinkron
  // True sesudah poll menyatakan job sukses: kegagalan sesudah titik ini
  // (unduh/watermark/TTS/ffmpeg/simpan) BUKAN kegagalan render — saldo
  // tidak direfund, tidak ada auto-retry safety/submit baru; Retry manual
  // merekonsiliasi job yang sama tanpa charge dobel.
  let hasilSudahJadi = false
  const pesanBerhentiBerjob =
    'Dihentikan operator; job sudah dibuat di ARKX Nxbot sehingga saldo belum direfund — tekan Retry untuk memeriksa/mengambil job yang sama tanpa potong saldo baru.'
  // Finishing ulang scene done: hasil lama sudah dibayar + terkirim.
  // Kegagalan apa pun TIDAK merefund, TIDAK menghapus final lama, dan
  // TIDAK mengenerate ulang — scene kembali done dengan file lama +
  // pesan jelas, tombol Finishing ulang tetap tersedia.
  const finishingUlang = scene.finishing_ulang === 1 && !!scene.final_url
  const finalLama = scene.final_url || ''
  // Slot cap finalisasi + reservasi buffer global (diambil SEBELUM
  // unduh hasil); pelepas idempoten dipanggil di finally + sebelum
  // rekursi dialog/safety supaya rekursi tidak memegang slot selama
  // submit+poll berikutnya (deadlock cap) dan tidak ada jalur return
  // yang membocorkan slot. Kontrol deadline finalisasi meng-abort
  // tahap-tahap (cleaning/TTS/ffmpeg) saat batas habis.
  let lepasSlotFinalisasi: (() => void) | null = null
  let lepasBufferScene: (() => void) | null = null
  let kontrolFinalisasi: KontrolFinalisasiScene | null = null
  const lepaskanSlotFinalisasi = (): void => {
    const lepas = lepasSlotFinalisasi
    lepasSlotFinalisasi = null
    lepas?.()
  }
  const lepaskanBufferScene = (): void => {
    const lepas = lepasBufferScene
    lepasBufferScene = null
    lepas?.()
  }
  const lepaskanSlotDanBuffer = (): void => {
    lepaskanSlotFinalisasi()
    lepaskanBufferScene()
  }
  const pulihkanFinishingUlang = (pesan: string): void => {
    simpanScene(scene.id, {
      // File lama hanya boleh diklaim bersih bila skor template-nya
      // tercatat (watermark_skor_pada terisi); klaim lama 1 tanpa skor
      // adalah false-positive cleaner lama dan tidak diteruskan.
      status: 'done', final_url: finalLama,
      watermark_bersih: scene.watermark_skor_pada ? (scene.watermark_bersih ?? 0) : 0,
      finishing_ulang: 0,
      error: `Finishing ulang watermark belum berhasil (${pesan}) — file lama tetap dipertahankan dan bisa diunduh; tekan Finishing ulang watermark untuk mencoba lagi tanpa potong saldo baru.`,
    })
  }

  // Terminal refund jujur: jejak job hanya dibersihkan bila refund
  // terbukti (atau admin tanpa usage); refund gagal = eskalasi admin,
  // jejak utuh untuk penyapu/admin, saldo tidak diklaim kembali.
  const terminalRefundScene = (sebab: string): void => {
    const statusRefund = refund(usageId)
    if (refundBerhasil(statusRefund) || statusRefund === 'tanpa-usage') {
      resetHoldScene(scene.id)
      const frasa = frasaRefundScene(statusRefund)
      simpanScene(scene.id, {
        status: 'error', upstream_job_id: '', upstream_account_id: '', video_url: '',
        error: `${sebab}${frasa ? ` — ${frasa}` : ''}, tekan Ulangi untuk generate ulang scene ini saja.`,
      })
    } else {
      simpanScene(scene.id, {
        status: 'error',
        error: `[eskalasi-admin:${Date.now()}] ${sebab} — saldo scene ini BELUM berhasil direfund otomatis, hubungi admin untuk pengembalian saldo.`,
      })
    }
  }

  // Ambil reservasi buffer LALU slot finalisasi SEBELUM unduh hasil:
  // buffer tidak lagi dipegang sambil antre slot. Urutan ini juga
  // anti-deadlock terhadap merge (merge: slot merge -> buffer; scene
  // menunggu buffer tidak memegang slot finalisasi).
  const ambilSlotFinalisasiScene = async (): Promise<boolean> => {
    try {
      if (!lepasBufferScene) {
        lepasBufferScene = await ambilSlotSambilCekBatal(
          (opsi) => semaphoreBufferGlobal.ambil(RESERVASI_BUFFER_SCENE_BYTES, opsi),
          { maksMs: MAKS_ANTRE_SLOT_FINALISASI_MS, dibatalkan: () => !finishingUlang && batchBerhenti(batch.id), label: 'antre buffer finalisasi scene' },
        )
      }
      lepasSlotFinalisasi = await ambilSlotSambilCekBatal(
        (opsi) => semaphoreFinalisasiGlobal.ambil(opsi),
        { maksMs: MAKS_ANTRE_SLOT_FINALISASI_MS, dibatalkan: () => !finishingUlang && batchBerhenti(batch.id), label: 'antre slot finalisasi scene' },
      )
      return true
    } catch (e: any) {
      lepaskanSlotDanBuffer()
      if (!finishingUlang && batchBerhenti(batch.id)) {
        simpanScene(scene.id, { status: 'error', error: pesanBerhentiBerjob })
      } else if (finishingUlang) {
        pulihkanFinishingUlang(String(e?.message || e).slice(0, 160))
      } else {
        const otomatis = jadwalkanRekonsiliasiOtomatis(batch.id, scene.idx, scene.id)
        simpanScene(scene.id, { status: 'error', error: otomatis
          ? `Hasil sudah jadi di ARKX Nxbot tetapi antre finalisasi penuh (${String(e?.message || e).slice(0, 120)}). Pengambilan job yang sama diulang otomatis tanpa potong saldo baru — tidak perlu menekan apa pun.`
          : `Hasil sudah jadi di ARKX Nxbot tetapi antre finalisasi penuh (${String(e?.message || e).slice(0, 120)}). Saldo belum direfund — tekan Retry untuk mengambil job yang sama tanpa potong saldo baru.` })
      }
      return false
    }
  }

  try {
    // Penjaga ambigu di pintu masuk: scene tanpa job yang masih dalam
    // tenggat rekonsiliasi TIDAK boleh submit baru lewat jalur mana pun
    // (resume/rekursi/panggilan langsung), admin+member sama. Tenggat
    // lewat: refund usage lama dulu, baru percobaan bersih di bawah.
    if (!sudahPunyaJob && !finishingUlang) {
      const statusPenandaAwal = statusPenandaScene(scene.error)
      if (statusPenandaAwal === 'menunggu') {
        simpanScene(scene.id, { status: 'error', error: scene.error })
        return
      }
      if (statusPenandaAwal === 'kedaluwarsa' && usageId) {
        if (!refundBerhasil(refund(usageId))) {
          simpanScene(scene.id, { status: 'error', error: '[eskalasi-admin:' + Date.now() + '] Saldo scene ini belum berhasil direfund sesudah tenggat rekonsiliasi — hubungi admin sebelum mengulang, supaya tidak terpotong dobel.' })
          return
        }
        usageId = null
        simpanScene(scene.id, { usage_id: null, error: '' })
      }
    }
    if (batchBerhenti(batch.id)) {
      if (finishingUlang) {
        pulihkanFinishingUlang('batch dihentikan operator')
      } else if (sudahPunyaJob) {
        simpanScene(scene.id, { status: 'error', error: pesanBerhentiBerjob })
      } else {
        const frasa = frasaRefundScene(refund(usageId))
        simpanScene(scene.id, { status: 'stopped', error: `Dihentikan operator${frasa ? `; ${frasa}` : ''}.` })
      }
      return
    }

    // Siapkan media karakter untuk scene ini (dipakai saat submit).
    // Drama Cina: SEMUA character sheet tokoh cast scene ini dikirim
    // (mode i2v menerima 1-5 gambar ingredients, urutan = urutan cast di
    // prompt REFERENCE IMAGES). Dulu hanya gambar pertama yang dikirim
    // lalu break — tokoh lain tanpa referensi, wajah/busana berubah antar
    // scene (bukti frame Episode 1 live 2026-12-24).
    const mediaKarakter: string[] = []
    if (!sudahPunyaJob) {
      const kandidatUrl = input.mode === 'dracin'
        ? urlMediaTerurut(input.mediaByScene?.[scene.idx])
        : (input.karakterUrl ? [input.karakterUrl] : [])
      for (const url of kandidatUrl.slice(0, 5)) {
        const ambil = await ambilMedia(url, 'Foto karakter')
        if (ambil.gagal) throw new Error(ambil.gagal)
        if (ambil.media) mediaKarakter.push(ambil.media)
      }
    }
    const adaMediaKarakter = mediaKarakter.length > 0

    if (!sudahPunyaJob && batchBerhenti(batch.id)) {
      const frasa = frasaRefundScene(refund(usageId))
      simpanScene(scene.id, { status: 'stopped', error: `Dihentikan operator sebelum submit${frasa ? `; ${frasa}` : ''}.` })
      return
    }
    if (!sudahPunyaJob) {
      if (!usageId && !admin) {
        // Tulis-sebelum-aksi: intent potong tercatat SEBELUM saldo
        // dipotong, usage_id disimpan seketika sesudahnya (sinkron,
        // tanpa await di antara). Crash di jendela sempit itu
        // meninggalkan penanda intent + usage yatim tak-terujuk yang
        // direfund penyapu — bukan potongan hilang tanpa jejak.
        simpanScene(scene.id, { error: buatPenandaScene('intent-potong', Date.now(), 'Memotong saldo scene…') })
        const potong = potongSaldoNexabotServer(batch.user_id, adaMediaKarakter ? 'i2v' : 't2v', input.mode === 'dracin' ? 'dracin' : 'animasi')
        if (potong.ok === false) throw new Error(potong.error)
        usageId = potong.hasil.usageId
        simpanScene(scene.id, { usage_id: usageId, error: '' })
      }
      if (!admin) {
        const layak = serverCookieEligible(batch.user_id)
        if (!layak.ok) {
          refund(usageId)
          throw new Error(layak.reason)
        }
      }

      // Pencegahan hulu: prompt Dracin percobaan pertama sudah
      // dibersihkan dari pemicu kekerasan fisik paling keras (batch lama
      // yang prompt-nya tersimpan sebelum revisi5 ikut aman); retry
      // safety memakai promptOverride hasil pelembutan progresif.
      let prompt = promptOverrideTersimpan
        ?? (input.mode === 'dracin'
          ? amankanPromptAwalDracin(input.scenes[scene.idx]?.video_prompt ?? '')
          : input.scenes[scene.idx]?.video_prompt ?? '')
      if (adaMediaKarakter && input.mode === 'dracin' && !/REFERENCE IMAGES|Keep each character/i.test(prompt)) {
        prompt += '\n\nCONTINUITY LOCK: keep every character\'s face, hairstyle, body and outfit identical to their character-sheet reference image in every frame and every scene, unless the story explicitly plans a costume change. All characters are Indonesian. NO burned-in text, timecode, timestamp, name labels, lower thirds, HUD, fps counter, camera overlay or watermark anywhere in frame.'
      }
      // Omni Lama diteruskan sebagai model sungguhan (validateNexabotPayload
      // 'omni_lama' -> _upstreamModel): mode t2v/sfv saja, durasi tetap
      // 10 detik di upstream. Dulu field model dibuang validateOmniFlash
      // sehingga pilihan Omni Lama selalu jadi Omni Flash 15 detik.
      const pakaiOmniLama = input.mode !== 'dracin' && input.model === 'omni_lama'
      const hasilValidasi = pakaiOmniLama
        ? validateNexabotPayload('omni_lama', {
            mode: adaMediaKarakter ? 'sfv' : 't2v',
            prompt,
            aspect_ratio: input.aspectRatio,
            resolution: 720,
            ...(adaMediaKarakter ? { media: mediaKarakter.slice(0, 1) } : {}),
          })
        : validateOmniFlashPayload({
            mode: adaMediaKarakter ? 'i2v' : 't2v',
            prompt,
            aspect_ratio: input.aspectRatio,
            // Drama Cina submit 1080 (finishing merge juga 1080); mode animasi lain tetap 720.
            resolution: input.mode === 'dracin' ? 1080 : 720,
            duration: input.duration,
            ...(adaMediaKarakter ? { media: mediaKarakter } : {}),
          }, input.mode === 'dracin' ? { maksPrompt: MAKS_PROMPT_PAYLOAD_DRACIN } : {})
      const validasi = hasilValidasi.ok === true
        ? { ok: true as const, payload: 'value' in hasilValidasi ? hasilValidasi.value.payload : hasilValidasi.payload }
        : hasilValidasi
      if (validasi.ok === false) {
        refund(usageId)
        throw new Error(validasi.error)
      }

      // Tulis-sebelum-aksi submit: intent + timestamp tercatat SEBELUM
      // request pertama dikirim (admin juga, kredit pool yang
      // dilindungi). Crash/submit ambigu sesudah titik ini terbaca
      // sebagai ambigu bertenggat, bukan scene bebas submit ulang.
      simpanScene(scene.id, { error: buatPenandaScene('intent-submit', Date.now(), 'Mengirim submit scene ke ARKX Nxbot…') })
      const tenggat = Date.now() + SUBMIT_TENGGAT_MS
      const MAKS_SUBMIT = 3
      let submit = await submitNexabotOmniSession(validasi.payload)
      let percobaanSubmit = 1
      while (submit.ok === false && (submit.code === 'MODEL_BUSY' || submitBisaDiulang(submit))) {
        if (submit.code !== 'MODEL_BUSY' && percobaanSubmit >= MAKS_SUBMIT) break
        percobaanSubmit += 1
        if (Date.now() > tenggat) {
          const frasa = frasaRefundScene(refund(usageId))
          throw new Error(`Semua jalur ARKX Nxbot sibuk lebih dari 10 menit${frasa ? ` — ${frasa}` : ''}, coba lagi nanti.`)
        }
        // Tidur retry DIBATASI 5 detik: submit berikutnya memeriksa latch
        // lane secara lokal dulu (tanpa menembak upstream bila semua lane
        // sibuk), jadi retry rapat aman dan lane yang baru bebas langsung
        // terisi scene berikutnya (selesai-ganti), bukan menunggu sampai
        // 60 detik sementara lane kosong terlihat di admin.
        const cek = nexabotOmniSessionAvailability()
        if (cek.ok === false) await tidur(Math.min(Math.max((cek.retryAfterSeconds ?? 5) * 1000, 2_000), 5_000))
        else await tidur(2_000)
        if (batchBerhenti(batch.id)) {
          const frasa = frasaRefundScene(refund(usageId))
          simpanScene(scene.id, { status: 'stopped', error: `Dihentikan operator${frasa ? `; ${frasa}` : ''}.` })
          return
        }
        submit = await submitNexabotOmniSession(validasi.payload)
      }
      if (submit.ok === false) {
        if (submit.ambiguous === true) {
          // AMBIGU (timeout/5xx/2xx tanpa job id): job mungkin sudah
          // terbentuk di pool. JANGAN refund (retry submit baru =
          // kredit pool dobel untuk satu potongan) dan JANGAN masuk
          // retry safety. Tahan usage, tandai error rekonsiliasi
          // bertenggat 30 menit; penyapu merefund + membuka kunci
          // sesudahnya bila job yatim tidak ditemukan. Akun pembuat
          // tidak diketahui pada respons ambigu, jadi pemakaian
          // upstream cabang ini tidak bisa diatribusikan ke akun pool.
          simpanScene(scene.id, {
            status: 'error',
            error: pesanAmbiguScene(Date.now(), `ARKX Nxbot: ${submit.error}`, !!usageId),
          })
          return
        }
        // Penolakan pasti sebelum job dibuat: refund seperti semula.
        refund(usageId)
        throw new Error(`ARKX Nxbot: ${submit.error}`)
      }
      jobId = submit.upstreamTaskId
      accountId = submit.accountId
      // Completed sinkron tanpa job_id tetapi ada resultUrl (2xx +
      // download_url): hasil sudah jadi. Simpan URL-nya seketika,
      // lewati poll job kosong, langsung unduh di bawah. Retry gagal
      // unduh/finishing merekonsiliasi URL tersimpan ini.
      hasilUrlSinkron = submit.completed && submit.resultUrl ? submit.resultUrl : ''
      // job_id+account_id disimpan seketika (sinkron) sebelum poll/
      // await apa pun; penanda intent dibersihkan. Job baru = hold/
      // upaya rekonsiliasi lama direset.
      simpanScene(scene.id, {
        upstream_job_id: jobId, upstream_account_id: accountId, error: '',
        ...(hasilUrlSinkron ? { video_url: hasilUrlSinkron } : {}),
        hold_berjob_pada_ms: 0, upaya_rekonsiliasi: 0, next_retry_at: 0,
      })
      sudahPunyaJob = true
      catatUsageUpstreamWorker(batch.user_id, accountId, 200)
    }

    // ── Poll (juga jalur resume setelah restart) ──
    const mulaiPoll = Date.now()
    let gagalBeruntun = 0
    let unknownSejakMs = 0
    let sebabPoll = ''
    let logUnknownTerakhirMs = 0
    let hasilUrl = ''
    // Finishing ulang dengan job asli kedaluwarsa (poll unknown terus /
    // failed / timeout): jangan pulihkan dulu — turun ke unduhan yang
    // jatuh ke file final lama sebagai sumber pembersihan.
    let pakaiFinalLama = false
    if (hasilUrlSinkron) {
      hasilUrl = hasilUrlSinkron
      hasilSudahJadi = true
    }
    while (!hasilUrlSinkron) {
      if (batchBerhenti(batch.id)) {
        if (finishingUlang) pulihkanFinishingUlang('batch dihentikan operator')
        else simpanScene(scene.id, { status: 'error', error: pesanBerhentiBerjob })
        return
      }
      const st = await fetchNexabotOmniStatusSession(jobId, accountId)
      if (st.state === 'success') {
        hasilUrl = st.resultUrl
        hasilSudahJadi = true
        // Simpan URL hasil SEBELUM unduh: bila proses mati/gagal sesudah
        // titik ini, scene tetap memegang bukti hasil berbayarnya dan
        // Retry merekonsiliasi job yang sama (poll ulang + unduh), bukan
        // submit/potong baru.
        if (hasilUrl) simpanScene(scene.id, { video_url: hasilUrl })
        break
      }
      if (st.state === 'failed') {
        if (finishingUlang) { pakaiFinalLama = true; break }
        refund(usageId)
        throw new Error(st.error || 'Render ARKX Nxbot gagal')
      }
      if (st.state === 'unknown') {
        const sekarangMs = Date.now()
        if (!unknownSejakMs) unknownSejakMs = sekarangMs
        gagalBeruntun += 1
        sebabPoll = st.error
        // Sebab persis tercatat (HTTP/timeout/sesi ditolak/job hilang)
        // tanpa kredensial: log pertama + maks 1x/menit selama unknown.
        if (!logUnknownTerakhirMs || sekarangMs - logUnknownTerakhirMs >= 60_000) {
          logUnknownTerakhirMs = sekarangMs
          console.warn(`[animasi-worker] poll scene ${scene.idx + 1} batch ${batch.id} job ${jobId} tidak terbaca ${gagalBeruntun}x (${Math.round((sekarangMs - unknownSejakMs) / 1000)}s): ${sebabPoll}`)
        }
        const keputusan = putuskanPollUnknownScene({
          gagalBeruntun,
          unknownSejakMs,
          sekarangMs,
          jobHilang: st.jobHilang === true,
        })
        if (keputusan === 'hilang-terminal') {
          // 404/410 persisten melewati tenggang replikasi: job benar
          // hilang di upstream. Refund terminal + jejak job mati
          // dibersihkan, Ulangi generate scene ini saja — bukan Retry
          // memeriksa job yang sama selamanya.
          if (finishingUlang) { pakaiFinalLama = true; break }
          terminalRefundScene(`Job upstream tidak ditemukan lagi (${sebabPoll})`)
          return
        }
        if (keputusan === 'rekonsiliasi-otomatis') {
          // Gangguan sesaat persisten 5 menit: jangan vonis hilang dan
          // jangan menunggu Retry manual sampai file kedaluwarsa 30
          // menit. Rekonsiliasi otomatis job yang sama (maks 2x).
          if (finishingUlang) { pakaiFinalLama = true; break }
          const otomatis = jadwalkanRekonsiliasiOtomatis(batch.id, scene.idx, scene.id)
          simpanScene(scene.id, { status: 'error', error: otomatis
            ? `Status job belum bisa dibaca (${sebabPoll}). Pemeriksaan job yang sama diulang otomatis sebelum hasil kedaluwarsa, tanpa potong saldo baru — tidak perlu menekan apa pun.`
            : `Status job belum bisa dibaca (${sebabPoll}). Saldo belum direfund — tekan Retry untuk memeriksa job yang sama tanpa potong saldo baru.` })
          return
        }
        // Masih dalam jendela unknown: tunggu dengan backoff lebih
        // longgar daripada poll processing (tiap poll unknown mencoba
        // semua kandidat sesi; menembak 2 detik sekali justru memicu
        // 429 upstream). Batas keras total poll tetap ada di bawah.
        if (sekarangMs - mulaiPoll > MAKS_POLL_MS + POLL_UNKNOWN_JENDELA_MS) {
          if (finishingUlang) { pakaiFinalLama = true; break }
          terminalRefundScene(`Status job tidak bisa dibaca melewati batas poll (${sebabPoll})`)
          return
        }
        const unknownBerlaluMs = sekarangMs - unknownSejakMs
        await tidur(unknownBerlaluMs < 60_000 ? 5_000 : unknownBerlaluMs < 180_000 ? 10_000 : 15_000)
        continue
      }
      // processing terbaca lagi: jendela unknown reset.
      gagalBeruntun = 0
      unknownSejakMs = 0
      sebabPoll = ''
      if (Date.now() - mulaiPoll > MAKS_POLL_MS) {
        if (finishingUlang) { pakaiFinalLama = true; break }
        terminalRefundScene('Render scene melewati batas 10 menit di provider (kemungkinan antre kuota upstream)')
        return
      }
      await tidur(jedaPollSceneBerikutnya(Date.now() - mulaiPoll))
    }

    // Slot finalisasi + reservasi buffer diambil SEBELUM unduh (bukan
    // sesudah buffer di tangan sambil antre). Clock deadline
    // finalisasi mulai saat slot didapat dan mencakup unduh+cleaning+
    // TTS+tempel+simpan, jadi slot tidak pernah dipegang >600 detik;
    // antre slot sendiri dibatasi MAKS_ANTRE_SLOT_FINALISASI_MS.
    if (!(await ambilSlotFinalisasiScene())) return
    const tMulaiFinalisasiScene = Date.now()
    kontrolFinalisasi = buatKontrolFinalisasiScene(FINALISASI_SCENE_DEADLINE_MS, tMulaiFinalisasiScene)
    const denganBatasFinalisasi = kontrolFinalisasi.denganBatas

    // ── Unduh hasil upstream ──
    // Budget unduh SENDIRI (total <=120 detik, per percobaan <=45 detik,
    // maks 3 percobaan bergantian URL hasil <-> endpoint sesi), di luar
    // budget finalisasi cleaning 60 detik di bawah: file scene 1080p
    // belasan MB yang selesai bersamaan 4-6 scene tidak muat di timeout
    // unduh 15 detik (insiden dracin 08:08 WIB Scene 1,2,4,5 gagal
    // diunduh padahal hasil sudah jadi). Kegagalan jaringan sesaat tidak
    // boleh mengubah scene berbayar yang sudah jadi menjadi error.
    // Bila tetap gagal, usage/job/video_url utuh dan Retry
    // merekonsiliasi job yang sama tanpa charge dobel.
    const tMulaiUnduhHasil = Date.now()
    let videoBuf: Buffer
    try {
      if (pakaiFinalLama) throw new Error('job asli kedaluwarsa — pakai file final lama')
      videoBuf = await unduhHasilScene({
        hasilUrl,
        signal: kontrolFinalisasi.signal,
        segarkanHasilUrl: async () => {
          if (!jobId) return '' // hasil sinkron: tidak ada job untuk di-poll
          const stSegar = await fetchNexabotOmniStatusSession(jobId, accountId)
          if (stSegar.state === 'success' && stSegar.resultUrl) {
            simpanScene(scene.id, { video_url: stSegar.resultUrl })
            return stSegar.resultUrl
          }
          return ''
        },
        unduhUrl: (url, timeoutMs) => ambilBuffer(url, timeoutMs),
        unduhSesi: async (timeoutMs) => {
          // Hasil sinkron tanpa job: sumber sesi tidak ada (410 =
          // jangan ditunggu, URL hasil tetap dicoba).
          if (!jobId) throw new Error('unduhan upstream tidak tersedia (HTTP 410)')
          let statusHttp = 0
          const res = await fetchNexabotOmniDownloadSession(jobId, accountId, {
            timeoutMs, attempts: 1, onHttpStatus: (st) => { statusHttp = st },
          })
          if (!res || !res.ok) throw new Error(statusHttp ? `unduhan upstream tidak tersedia (HTTP ${statusHttp})` : 'unduhan upstream tidak tersedia')
          // Body dibaca di dalam sisa timeout percobaan yang sama:
          // header cepat tapi body macet tidak boleh menggantung.
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            return Buffer.from(await Promise.race([
              res.arrayBuffer(),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(`unduh sesi melewati ${Math.round(timeoutMs / 1000)} detik`)), timeoutMs)
              }),
            ]))
          } finally {
            if (timer) clearTimeout(timer)
          }
        },
      })
      resetHoldScene(scene.id)
      console.log(`[animasi-worker] unduh hasil scene ${scene.idx + 1} batch ${batch.id}: ${(videoBuf.length / 1024 / 1024).toFixed(1)}MB dalam ${Date.now() - tMulaiUnduhHasil}ms`)
    } catch (eUnduh: any) {
      console.warn(`[animasi-worker] unduh hasil scene ${scene.idx + 1} batch ${batch.id} gagal sesudah ${Date.now() - tMulaiUnduhHasil}ms: ${String(eUnduh?.message || eUnduh).slice(0, 200)}`)
      if (finishingUlang) {
        // Job asli upstream kedaluwarsa tidak bisa diunduh lagi (insiden
        // batch 23 live 27 Des 2026): finishing ulang jatuh ke file final
        // lama sebagai sumber pembersihan. Gerbang verifikasi di bawah
        // tetap menentukan — hasil hanya mengganti final lama bila
        // terverifikasi bersih, selain itu file lama dipulihkan jujur.
        let bufFallback: Buffer | null = null
        try {
          const buf = await ambilBufferInternal(finalLama, UNDUH_HASIL_SCENE_PERCOBAAN_TIMEOUT_MS)
          if (buf.length > 0) bufFallback = buf
        } catch { /* pulihkan di bawah */ }
        if (!bufFallback) { pulihkanFinishingUlang('hasil job asli gagal diunduh dari upstream'); return }
        videoBuf = bufFallback
      } else {
        // Sebab persis wajib tampil (insiden Retry dracin 08:20 gagal
        // tanpa sebab terlihat): HTTP/timeout/kuota membedakan file
        // hilang (404 persisten / 410 kedaluwarsa 30 menit: terminal
        // + refund + generate ulang scene saja) dari gangguan sesaat
        // (unduh diulang OTOMATIS sebelum file kedaluwarsa, bukan
        // menunggu Retry manual user sampai jadi 410).
        const sebabUnduh = String(eUnduh?.message || eUnduh).slice(0, 160)
        if (hasilUpstreamHilang(sebabUnduh)) {
          // Jejak job mati dibersihkan hanya bila refund terbukti
          // (terminalRefundScene); admin tanpa usage sama.
          terminalRefundScene(`Hasil job upstream sudah kedaluwarsa/tidak tersedia (${sebabUnduh})`)
        } else {
          const otomatis = jadwalkanRekonsiliasiOtomatis(batch.id, scene.idx, scene.id)
          simpanScene(scene.id, { status: 'error', error: otomatis
            ? `Hasil sudah jadi di ARKX Nxbot tetapi gagal diunduh (${sebabUnduh}). Unduhan diulang otomatis sebelum file kedaluwarsa, tanpa potong saldo baru — tidak perlu menekan apa pun.`
            : `Hasil sudah jadi di ARKX Nxbot tetapi gagal diunduh (${sebabUnduh}). Saldo belum direfund — tekan Retry untuk mengambil job yang sama tanpa potong saldo baru.` })
        }
        return
      }
    }

    if (batchBerhenti(batch.id) && !finishingUlang) {
      kontrolFinalisasi.batalkan('batch dihentikan operator')
      simpanScene(scene.id, { status: 'error', error: pesanBerhentiBerjob })
      return
    }

    // ── Bersihkan watermark upstream: remover khusus Gemini ──
    // ARKX Animasi & Drama Cina memakai Omni Flash 1.2 ARKX Nxbot, jadi
    // hasil mentahnya berwatermark Gemini — tanpa langkah ini tombol
    // Unduh per scene menyerahkan video berwatermark. Remover khusus
    // Gemini (sampling rapat + exact/contour + katalog paksa +
    // verifikasi akhir rapat) sama seperti Affiliate Automation.
    // Gerbang keras watermark (live 2026-12-27 hasil dracin masih
    // berwatermark): cleaning gagal/tidak terverifikasi TIDAK BOLEH
    // jadi final_url yang bisa diunduh. Dulu kegagalan hanya jadi
    // peringatan oranye dan video berwatermark tetap disimpan.
    // Sekarang: exception transien diulang finishing sekali dari
    // buffer asli (logika menu Watermark Remover persis, tidak
    // diubah); tetap gagal/tidak terverifikasi = scene error terminal
    // jelas tanpa final_url. Job/usage/video_url utuh, Retry manual
    // merekonsiliasi job yang sama (unduh + finishing ulang) tanpa
    // potong saldo baru.
    const tMulaiBersihScene = Date.now()
    // Voice-over jalan PARALEL dengan cleaning: menunggu lane NexaBot
    // tidak lagi serial sesudah cleaning di dalam slot finalisasi.
    // Tenggat TTS = sisa budget finalisasi (tenggatPadaMs kontrol),
    // prioritas berbayar, abort deadline menghentikannya. Bila
    // cleaning selesai duluan dan TTS masih menunggu lane, slot
    // finalisasi dilepas selama menunggu (lihat bagian suara).
    let ttsSelesai = false
    const janjiTts = (input.mode !== 'dracin' && input.useFixedVoice && input.scenes[scene.idx]?.voiceover)
      ? denganBatasFinalisasi(buatVoiceover(batch.user_id, scene.id, input.scenes[scene.idx].voiceover, input.voice, {
          signal: kontrolFinalisasi.signal,
          tenggatPadaMs: kontrolFinalisasi.tenggatPadaMs,
        }), 'voice-over')
      : null
    janjiTts?.then(() => { ttsSelesai = true }, () => { ttsSelesai = true })
    // Verifikasi dialog Dracin jalan PARALEL dengan cleaning watermark:
    // audio tidak berubah oleh cleaner, dan transkripsi terukur ~34
    // detik sendiri (batch 40 scene 1) — serial membuat finalisasi
    // 66,7 detik padahal cleaning 1080p ~27 detik. Hasil ditunggu
    // sesudah gerbang watermark di bawah.
    const diharapkanDialog = input.mode === 'dracin' && !finishingUlang
      ? teksDiharapkanDariVoiceoverDracin(input.scenes[scene.idx]?.voiceover || '')
      : ''
    const janjiVerifikasiDialog = diharapkanDialog
      ? denganBatasFinalisasi(() => verifikasiAudioSceneDracin(videoBuf, batch.user_id, diharapkanDialog), 'verifikasi dialog', BUDGET_TAHAP_VERIFIKASI_DIALOG_MS)
          // Timeout/gagal verifikasi = lolos TANPA bukti dengan alasan
          // eksplisit — dulu dipetakan alasan:null persis seperti
          // dialog terverifikasi cocok.
          .catch((e: any) => hasilLolosTanpaBuktiVerifikasiDracin(
            `verifikasi dialog tidak selesai (${String(e?.message || e).slice(0, 140)})`,
          ))
      : null
    let bersihWatermark: Awaited<ReturnType<typeof cleanVideoWatermark>> | null = null
    let galatWatermark = ''
    // Satu lintasan cleaning saja (logika menu terkunci, samakan Generate
    // 5b2a5d8): pengulangan penuh kedua = finalisasi menit-menitan.
    // Gagal/tidak terverifikasi tetap gerbang keras di bawah + Retry
    // finishing manual tanpa potong baru.
    try {
      bersihWatermark = await denganBatasFinalisasi(
        (signal) => cleanVideoWatermark(videoBuf, { bergerak: true, geminiKhusus: true, signal }),
        'bersihkan watermark',
        BUDGET_TAHAP_CLEANING_MS,
      )
    } catch (e: any) {
      galatWatermark = String(e?.message || e).slice(0, 200)
    }
    if (bersihWatermark) {
      console.log(
        `[animasi-worker] scene ${scene.idx + 1} batch ${batch.id} watermark: ${bersihWatermark.via}` +
        (bersihWatermark.applied ? '' : ' (TIDAK dibersihkan)') +
        ` terverifikasi=${String(bersihWatermark.terverifikasi)}` +
        (bersihWatermark.reason ? ` — ${String(bersihWatermark.reason).slice(0, 160)}` : ''),
      )
    }
    // Seam blur (jalur landscape/menu): bintang tertutup blur katalog
    // lebar — boleh disimpan sebagai hasil dengan peringatan jujur dan
    // watermark_bersih=0 (tidak diklaim bersih), bukan digagalkan total.
    const seamDiblur = !!bersihWatermark?.applied && bersihWatermark.via === 'seam-area' && !!bersihWatermark.buffer?.length
    if (!bersihWatermark || !bersihWatermark.applied || (bersihWatermark.terverifikasi !== true && !seamDiblur)) {
      kontrolFinalisasi.batalkan('cleaning watermark gagal')
      const sebab = galatWatermark || String(bersihWatermark?.reason || 'hasil cleaning tidak terverifikasi bersih').slice(0, 200)
      if (finishingUlang) { pulihkanFinishingUlang(sebab); return }
      simpanScene(scene.id, {
        status: 'error',
        final_url: '',
        watermark_bersih: 0,
        error: `Watermark scene ini belum berhasil dibersihkan (${sebab}), jadi video berwatermark tidak disimpan untuk diunduh. Saldo belum direfund — tekan Retry untuk mengulang finishing job yang sama tanpa potong saldo baru.`,
      })
      return
    }
    videoBuf = bersihWatermark.buffer

    // ── Verifikasi transkrip dialog native (Drama Cina) ──
    // Dialog terbukti hilang/menyimpang/anomali ekor: ulangi scene SEKALI
    // otomatis dengan kunci dialog persis. Percobaan gagal direfund dulu
    // lalu dipotong ulang, jadi hasil akhir tetap satu potongan (pola
    // retry safety). Transkripsi yang gagal sendiri = lolos tanpa bukti,
    // bukan alasan mengulang scene berbayar. Kegagalan kedua: video tetap
    // disimpan dengan peringatan jujur di scene, bukan dibuang.
    let peringatanDialog = ''
    if (input.mode === 'dracin' && !finishingUlang) {
      const diharapkan = diharapkanDialog
      const verifikasi = janjiVerifikasiDialog
        ? await janjiVerifikasiDialog
        : await denganBatasFinalisasi(() => verifikasiAudioSceneDracin(videoBuf, batch.user_id, diharapkan), 'verifikasi dialog', BUDGET_TAHAP_VERIFIKASI_DIALOG_MS)
      console.log(`[dracin] scene ${scene.idx + 1} batch ${batch.id} transkrip: "${String(verifikasi.transkrip || '').slice(0, 300)}" diharapkan: "${diharapkan.slice(0, 300)}" ok=${verifikasi.ok}`)
      // Anomali hanya ekor sesudah dialog terakhir: bisukan di
      // finishing + verifikasi transkrip ulang, selesai tanpa
      // generate ulang scene berbayar (pola terbukti Affiliate).
      if (!verifikasi.ok && verifikasi.transkrip) {
        const bersihEkor = await denganBatasFinalisasi(() => bersihkanEkorSceneDracin(videoBuf, batch.user_id, diharapkan, verifikasi.transkrip), 'bersihkan ekor dialog', BUDGET_TAHAP_BERSIH_EKOR_MS)
        if (bersihEkor.ok) {
          videoBuf = bersihEkor.buffer
          console.log(`[dracin] scene ${scene.idx + 1} batch ${batch.id}: ${bersihEkor.catatan}`)
          verifikasi.ok = true
          verifikasi.alasan = null
        }
      }
      if (!verifikasi.ok && upayaDialog < 1 && bolehJobOtomatisBerikutnya(upayaSafety, upayaDialog) && !batchBerhenti(batch.id) && klaimRetryOtomatisBatch(batch.id, scene.id, 'dialog')) {
        lepaskanSlotDanBuffer()
        kontrolFinalisasi.batalkan('retry dialog otomatis')
        if (!refundBerhasil(refund(usageId)) && usageId) {
          // Refund gagal: jangan potong ulang (dobel). Eskalasi jujur.
          simpanScene(scene.id, { status: 'error', error: `[eskalasi-admin:${Date.now()}] Dialog scene belum cocok dan saldo scene ini BELUM berhasil direfund untuk pengulangan otomatis — hubungi admin.` })
          return
        }
        const promptKunci = `DIALOG LOCK (first rule, overrides everything): audio starts at second 0. Speak ONLY these exact Indonesian words, in order, one speaker at a time, no greeting, no added words, no repeated phrase, no gibberish tail, music ducked far below the voices: "${diharapkan}"\n\n${amankanPromptAwalDracin(input.scenes[scene.idx]?.video_prompt ?? '')}`
        simpanScene(scene.id, { status: 'generating', usage_id: null, upstream_job_id: '', upstream_account_id: '', video_url: '', hold_berjob_pada_ms: 0, upaya_rekonsiliasi: 0, upaya_dialog: upayaDialog + 1, prompt_override: promptKunci, error: `Dialog scene belum cocok (${verifikasi.alasan || 'transkrip menyimpang'}) — mengulang otomatis sekali dengan kunci dialog persis…` })
        await prosesScene(
          batch,
          { ...scene, usage_id: null, upstream_job_id: '', upstream_account_id: '' },
          input,
          admin,
          { promptOverride: promptKunci, upayaSafety, upayaDialog: upayaDialog + 1 },
        )
        return
      }
      if (!verifikasi.ok) {
        peringatanDialog = `Peringatan: dialog scene ini belum terverifikasi cocok (${verifikasi.alasan || 'transkrip menyimpang'})${bolehJobOtomatisBerikutnya(upayaSafety, upayaDialog) ? ' sesudah satu pengulangan otomatis' : ` dan plafon ${MAKS_JOB_OTOMATIS_PER_SCENE} job otomatis per scene sudah tercapai`}. Video tetap disimpan.`
      } else if (verifikasi.alasan) {
        // Lolos tanpa bukti (transkripsi gagal/timeout): dicatat di
        // scene, bukan diklaim terverifikasi cocok.
        console.warn(`[dracin] scene ${scene.idx + 1} batch ${batch.id}: ${verifikasi.alasan}`)
        peringatanDialog = `Catatan: dialog scene ini lolos tanpa bukti verifikasi (${verifikasi.alasan}). Video tetap disimpan.`
      }
    }

    // ── Suara, subtitle, musik (ffmpeg server) ──
    // Drama Cina: audio bawaan model dipertahankan (dialog + lip sync dari
    // model) — tidak ada TTS/subtitle/tempel audio.
    let akhirBuf = videoBuf
    if (input.mode !== 'dracin' && input.useFixedVoice && input.scenes[scene.idx]?.voiceover) {
      // TTS sudah jalan paralel cleaning. Masih menunggu lane? Lepas
      // slot finalisasi (buffer tetap direservasi untuk videoBuf)
      // supaya scene lain bisa finalisasi, lalu ambil slot lagi untuk
      // tempel+simpan. Deadline finalisasi tetap berjalan.
      let wav: Buffer
      if (janjiTts && !ttsSelesai) {
        lepaskanSlotFinalisasi()
        try {
          wav = await janjiTts
        } catch (e) {
          throw e
        }
        if (!(await ambilSlotFinalisasiScene())) return
      } else {
        wav = await janjiTts!
      }
      // Timing subtitle mengikuti durasi TTS ASLI (sesudah rencana
      // atempo), bukan diratakan ke seluruh durasi scene.
      const durasiSceneEfektif = input.model === 'omni_lama' ? 10 : input.duration
      const rencana = rencanaSuaraScene(durasiSceneEfektif, durasiWavDetik(wav))
      let assText: string | undefined
      if (input.subtitle && input.subStyle !== 'none') {
        assText = buatAss(
          [{ narration: input.scenes[scene.idx].voiceover, seconds: Math.max(1, rencana.durasiSuara || durasiSceneEfektif) }],
          input.subStyle,
          input.subPosition,
          { aspectRatio: input.aspectRatio, subColor: input.subColor },
        )
      }
      // Batch baru: musik dipasang sekali di gabungan. Batch lama tanpa
      // flag tetap per scene, tetapi kegagalan unduh TIDAK ditelan diam.
      let music: Buffer | undefined
      if (input.musicUrl && !input.musicDiGabungan) {
        music = await denganBatasFinalisasi(() => ambilBuffer(input.musicUrl, UNDUH_SCENE_TIMEOUT_MS, MAKS_BUFFER_MUSIK_BYTES), 'unduh musik', UNDUH_SCENE_TIMEOUT_MS)
          .catch((e: any) => { throw new Error(`Musik latar gagal diunduh (${String(e?.message || e).slice(0, 120)}) — finishing diulang otomatis; bila tetap gagal, Retry scene ini tanpa potong saldo baru.`) })
      }
      akhirBuf = await denganBatasFinalisasi((signal) => tempelSuaraVideo(videoBuf, wav, { assText, music, musicVolume: input.musicVolume, signal, tenggatPadaMs: kontrolFinalisasi!.tenggatPadaMs }), 'tempel suara', BUDGET_TAHAP_TEMPEL_SUARA_MS)
    }

    // Simpan permanen satu percobaan terbatas 15 detik (storeMedia
    // sendiri jatuh ke disk bila R2 gagal); pengulangan 3x120 detik
    // dulu membuat finalisasi menggantung. Gagal simpan tetap error
    // rekonsiliasi di catch (usage/job/video_url utuh, Retry finishing
    // tanpa potong baru), video berwatermark tidak pernah disimpan.
    const msBersihScene = Date.now() - tMulaiBersihScene
    const tMulaiSimpanScene = Date.now()
    const finalUrl = await denganBatasFinalisasi(() => simpanVideo(akhirBuf, 'animasi-batch', (cdnUrl, key) => {
      db.prepare("UPDATE animasi_batch_scene SET final_url = ? WHERE id = ? AND final_url LIKE '%' || ?")
        .run(cdnUrl, scene.id, key)
    }), 'simpan hasil', BUDGET_TAHAP_SIMPAN_MS)
    console.log(`[animasi-worker] timing finalisasi scene ${scene.idx + 1} batch ${batch.id} mode=${input.mode}: bersihFinishing=${msBersihScene}ms simpan=${Date.now() - tMulaiSimpanScene}ms total=${Date.now() - tMulaiFinalisasiScene}ms`)
    // Watermark sudah gerbang keras di atas; peringatan tersisa hanya
    // dialog yang benar-benar anomali sesudah retry.
    const peringatan = seamDiblur
      ? `${peringatanWatermarkBelumBersih(String(bersihWatermark.reason || 'pojok diblur lebar').slice(0, 160))} Scene ini memakai jalur blur pojok (seperti menu Watermark Remover) — watermark tertutup blur, bukan terverifikasi bersih exact.${peringatanDialog ? ` ${peringatanDialog}` : ''}`
      : peringatanDialog
    simpanScene(scene.id, { status: 'done', video_url: hasilUrl || scene.video_url || '', final_url: finalUrl, watermark_bersih: seamDiblur ? 0 : 1, watermark_skor_pada: seamDiblur ? '' : new Date().toISOString(), finishing_ulang: 0, hold_berjob_pada_ms: 0, upaya_rekonsiliasi: 0, next_retry_at: 0, error: peringatan, prompt_override: '' })
  } catch (e: any) {
    const pesanMentah = String(e?.message || e || 'Gagal membuat video')
    if (finishingUlang) {
      pulihkanFinishingUlang(pesanMentah.slice(0, 200))
      return
    }
    // Refund hanya bila job belum pernah dibuat (kalau sudah, keputusan refund
    // dibuat di cabang poll di atas supaya tidak menggandakan).
    // Hasil diperiksa: retry safety hanya boleh potong ulang bila
    // refund percobaan gagal terbukti (atau admin tanpa usage).
    const statusRefundCatch: StatusRefundScene = !sudahPunyaJob ? refund(usageId) : 'tanpa-usage'
    const bolehPotongUlang = refundBerhasil(statusRefundCatch) || statusRefundCatch === 'tanpa-usage'
    // Drama Cina ditolak safety filter: coba ulang OTOMATIS sampai
    // MAKS_RETRY_SAFETY_DRACIN× dengan pelembutan progresif level 1–5
    // (live 2026-12-24: 2× belum cukup, penolakan sebagian stokastik),
    // member tidak menekan apa pun. Percobaan gagal sudah direfund di
    // atas/di cabang poll, jadi percobaan berikut memotong ulang dan
    // hasil akhir tetap satu potongan; scene yang sudah selesai tidak
    // pernah masuk jalur ini. Selama retry, status scene tetap
    // 'generating' dengan catatan retry (bukan error final) supaya UI
    // menampilkan scene sedang dicoba ulang otomatis.
    if (!hasilSudahJadi && bolehPotongUlang && input.mode === 'dracin' && ditolakSafetyFilterDracin(pesanMentah) && upayaSafety < MAKS_RETRY_SAFETY_DRACIN && bolehJobOtomatisBerikutnya(upayaSafety, upayaDialog) && !batchBerhenti(batch.id) && klaimRetryOtomatisBatch(batch.id, scene.id, 'safety')) {
      lepaskanSlotDanBuffer()
      kontrolFinalisasi?.batalkan('retry safety otomatis')
      const promptAsli = promptOverrideTersimpan ?? amankanPromptAwalDracin(input.scenes[scene.idx]?.video_prompt ?? '')
      const promptLembut = lembutkanPromptSafetyDracin(promptAsli, (upayaSafety + 1) as 1 | 2 | 3 | 4 | 5)
      simpanScene(scene.id, { status: 'generating', usage_id: null, upstream_job_id: '', upstream_account_id: '', video_url: '', hold_berjob_pada_ms: 0, upaya_rekonsiliasi: 0, upaya_safety: upayaSafety + 1, upaya_dialog: upayaDialog, prompt_override: promptLembut, error: catatanRetrySafetyDracin(upayaSafety + 1) })
      await prosesScene(
        batch,
        { ...scene, usage_id: null, upstream_job_id: '', upstream_account_id: '' },
        input,
        admin,
        // upayaDialog DITERUSKAN (dulu hilang di rekursi safety,
        // sehingga plafon total job otomatis bisa dilampaui).
        { promptOverride: promptLembut, upayaSafety: upayaSafety + 1, upayaDialog },
      )
      return
    }
    // Gagal finishing sesudah hasil jadi (TTS/ffmpeg tempel/simpan/
    // musik per scene): dulu hanya Retry manual, padahal file upstream
    // kedaluwarsa ±30 menit dan user bisa sedang tidak membuka halaman.
    // Sekarang dijadwalkan retry otomatis persisten maks 2x (job yang
    // sama, TTS tersimpan dipakai lagi) seperti gagal unduh; sesudah
    // upaya habis barulah pesan Retry manual. Batch yang sedang
    // dihentikan operator tidak dijadwalkan.
    const otomatisFinishing = hasilSudahJadi && !batchBerhenti(batch.id)
      ? jadwalkanRekonsiliasiOtomatis(batch.id, scene.idx, scene.id)
      : false
    const pesan = !bolehPotongUlang && !hasilSudahJadi
      ? `[eskalasi-admin:${Date.now()}] ${pesanMentah.slice(0, 300)} — saldo scene ini BELUM berhasil direfund otomatis, hubungi admin untuk pengembalian saldo.`
      : hasilSudahJadi
      // Render sudah sukses+berbayar; yang gagal hanya pengambilan/
      // penyimpanan hasil. Jangan klaim saldo direfund (tidak) dan
      // jangan arahkan submit baru: Retry merekonsiliasi job yang sama.
      ? otomatisFinishing
        ? `Hasil scene sudah jadi di ARKX Nxbot tetapi finishing gagal (${pesanMentah.slice(0, 200)}). Finishing job yang sama diulang otomatis tanpa potong saldo baru — tidak perlu menekan apa pun.`
        : `Hasil scene sudah jadi di ARKX Nxbot tetapi gagal diambil/disimpan (${pesanMentah.slice(0, 200)}). Saldo belum direfund — tekan Retry untuk mengambil job yang sama tanpa potong saldo baru.`
      : input.mode === 'dracin' && ditolakSafetyFilterDracin(pesanMentah)
        ? PESAN_SAFETY_FINAL_DRACIN
        : pesanMentah.slice(0, 400)
    simpanScene(scene.id, { status: 'error', error: pesan })
  } finally {
    kontrolFinalisasi?.selesai()
    lepaskanSlotDanBuffer()
  }
}


/**
 * Gabung scene + simpan hasil dalam SATU antrean merge global
 * (MAKS_MERGE_GLOBAL=1) untuk merge otomatis worker dan merge manual:
 * dulu merge manual jalan 5 bersamaan dan merge otomatis tanpa batas,
 * masing-masing memuat semua buffer scene Promise.all ke memori.
 * Sekarang scene diunduh SEKUENSIAL ke file disk (cap 64MB/scene),
 * ffmpeg membaca file, output dibaca sekali (cap 256MB) di bawah
 * reservasi buffer global, deadline merge total DEADLINE_MERGE_MS
 * dengan AbortSignal yang membunuh ffmpeg. Musik latar dipasang
 * SEKALI di gabungan; kegagalan unduh musik dilaporkan jujur.
 */
async function gabungkanSceneDanSimpan(
  scenes: SceneRow[],
  input: AnimasiInput,
  batchId: number,
): Promise<string> {
  const lepasMerge = await ambilSlotSambilCekBatal(
    (opsi) => semaphoreMergeGlobal.ambil(opsi),
    { maksMs: 15 * 60_000, label: 'antre merge global' },
  )
  let lepasBuffer: (() => void) | null = null
  const kontrol = buatKontrolFinalisasiScene(DEADLINE_MERGE_MS)
  const fsp = await import('node:fs/promises')
  const os = await import('node:os')
  const pathMod = await import('node:path')
  const dir = await fsp.mkdtemp(pathMod.join(os.tmpdir(), 'arkx-animasi-merge-worker-'))
  try {
    lepasBuffer = await ambilSlotSambilCekBatal(
      (opsi) => semaphoreBufferGlobal.ambil(RESERVASI_BUFFER_MERGE_BYTES, opsi),
      { maksMs: MAKS_ANTRE_SLOT_FINALISASI_MS, label: 'antre buffer merge' },
    )
    const inputPaths: string[] = []
    for (let i = 0; i < scenes.length; i++) {
      const sisa = kontrol.sisaMs()
      if (sisa <= 0) throw new Error(`Merge melewati batas ${Math.round(DEADLINE_MERGE_MS / 1000)} detik saat mengunduh scene`)
      const buf = await ambilBufferInternal(scenes[i].final_url, Math.min(180_000, sisa), MAKS_BUFFER_VIDEO_BYTES)
      const fileScene = pathMod.join(dir, `scene_${i}.mp4`)
      await fsp.writeFile(fileScene, buf)
      inputPaths.push(fileScene)
    }
    const outPath = pathMod.join(dir, 'merged.mp4')
    const opsiFfmpeg = { signal: kontrol.signal, tenggatPadaMs: kontrol.tenggatPadaMs, timeoutMs: DEADLINE_MERGE_MS }
    if (input.mode === 'dracin') {
      // Dracin selalu finishing re-encode 1080 (satu scene pun) +
      // subtitle Indonesia dibakar dari timestamp dialog/narasi snapshot
      // episode (bukan teks gambar model). Scene yang digabung bisa
      // subset, jadi cue dipetakan lewat idx scene aslinya.
      const epScenes = Array.isArray((input.episode as any)?.scenes) ? (input.episode as any).scenes : []
      const storyboard = input.format === 'storyboard'
      const subtitlePerScene = !input.subtitle ? scenes.map(() => []) : scenes.map((row) => {
        const ep = epScenes[storyboard ? Math.floor(row.idx / 3) : row.idx]
        if (!ep) return []
        // Storyboard: cue hanya yang mulai di jendela shot ini (5 detik),
        // timestamp digeser ke awal shot.
        const jendelaMulai = storyboard ? (row.idx % 3) * 5 : 0
        const dalamJendela = (start: number) => !storyboard || (start >= jendelaMulai && start < jendelaMulai + 5)
        const namaTokoh = new Map<string, string>(
          (Array.isArray((input.episode as any)?.tokoh) ? (input.episode as any).tokoh : [])
            .map((t: any) => [String(t?.id || ''), String(t?.nama || '')]),
        )
        const gantiPlaceholder = (teks: string) => teks.replace(/\{(c\d+)\}/g, (m, id) => namaTokoh.get(id) || m)
        const dialog = (Array.isArray(ep.lines) ? ep.lines : [])
          .filter((l: any) => dalamJendela(Number(l?.start) || 0))
          .map((l: any) => ({
            start: (Number(l?.start) || 0) - jendelaMulai, end: (Number(l?.end) || 0) - jendelaMulai, text: gantiPlaceholder(String(l?.text || '')),
          }))
        const narasi = (Array.isArray(ep.narasi) ? ep.narasi : [])
          .filter((n: any) => dalamJendela(Number(n?.start) || 0))
          .map((n: any) => ({
            start: (Number(n?.start) || 0) - jendelaMulai, end: (Number(n?.end) || 0) - jendelaMulai, text: gantiPlaceholder(String(n?.text || '')), narasi: true,
          }))
        return [...dialog, ...narasi].sort((a, b) => a.start - b.start)
      })
      await gabungVideoDracinDariFile(inputPaths, outPath, input.aspectRatio, { ...opsiFfmpeg, subtitlePerScene })
    } else if (input.musicUrl && input.musicDiGabungan) {
      let musicPath = ''
      try {
        const music = await ambilBuffer(input.musicUrl, Math.min(60_000, Math.max(1, kontrol.sisaMs())), MAKS_BUFFER_MUSIK_BYTES)
        musicPath = pathMod.join(dir, 'music')
        await fsp.writeFile(musicPath, music)
      } catch (e: any) {
        throw new Error(`Musik latar gagal diunduh untuk hasil gabungan (${String(e?.message || e).slice(0, 140)}) — scene tetap selesai dan tidak perlu dibayar ulang: gabungkan tanpa musik, atau ganti musiknya lalu gabungkan lagi.`)
      }
      await gabungVideoDariFile(inputPaths, outPath, { musicPath, musicVolume: input.musicVolume, ...opsiFfmpeg })
    } else {
      await gabungVideoDariFile(inputPaths, outPath, opsiFfmpeg)
    }
    const stat = await fsp.stat(outPath)
    if (stat.size > MAKS_BUFFER_GABUNGAN_BYTES) {
      throw new Error(`Hasil gabungan ${Math.round(stat.size / 1024 / 1024)}MB melewati batas buffer ${Math.round(MAKS_BUFFER_GABUNGAN_BYTES / 1024 / 1024)}MB`)
    }
    const gabung = await fsp.readFile(outPath)
    return await cobaUlang(3, () => simpanVideo(gabung, 'animasi-batch-merged', (cdnUrl, key) => {
      db.prepare("UPDATE animasi_batch SET merged_url = ? WHERE id = ? AND merged_url LIKE '%' || ?")
        .run(cdnUrl, batchId, key)
    }), (n) => 1_000 * 2 ** n)
  } finally {
    kontrol.selesai()
    lepasBuffer?.()
    lepasMerge()
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** Proses satu batch sampai selesai (semua scene + gabung). */
async function prosesBatch(batch: BatchRow): Promise<void> {
  const input = bacaInput(batch)
  const admin = isAdminUser(batch.user_id)
  // Transisi ke running BERSYARAT: stop yang masuk sesudah tick memilih
  // batch ini (queued → stopping) tidak boleh ditimpa jadi running.
  // Batch final yatim (failed/done masih berantrean, sisa race lama)
  // dihidupkan lagi hanya bila antreannya memang ada.
  db.prepare(
    `UPDATE animasi_batch SET status = 'running', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND (status = 'queued'
       OR (status IN ('failed','done') AND EXISTS (
         SELECT 1 FROM animasi_batch_scene s
         WHERE s.batch_id = animasi_batch.id AND s.status IN ('queued','generating'))))`,
  ).run(batch.id)
  if (batchBerhenti(batch.id)) {
    // Batch stopping/stopped tanpa run aktif (stop sebelum tick jalan,
    // atau stop + restart): finalisasi stop menyembuhkan scene antre
    // dan generating yatim jadi stopped/error yang bisa di-retry.
    finalisasiStopBatch(batch.id)
    return
  }

  // Scene paralel sebanyak akun cookie pool (4 akun = 4 scene jalan
  // bersamaan di akun berbeda), bukan cap tetap 3 yang menyisakan satu
  // lane menganggur. Lane sibuk tetap ditunggu di prosesScene.
  const konkurensi = konkurensiPekerjaScene(nexabotSessionParallelism() || 1, input.scenes.length || 1)
  const jalankanScene = async (scene: SceneRow): Promise<'selesai' | 'milik-lain'> => {
    if (batchBerhenti(batch.id)) return 'selesai'
    // Lease segar milik run lain: jangan pegang slot pekerja global.
    if (scene.status === 'generating' && umurLeaseSceneMs(scene.updated_at) < LEASE_SCENE_BASI_MS) {
      return 'milik-lain'
    }
    // Cap pekerja scene GLOBAL antar-batch: scene tetap queued di DB
    // selama menunggu slot (klaim sesudah slot didapat).
    let lepasPekerja: (() => void) | null = null
    try {
      lepasPekerja = await ambilSlotSambilCekBatal(
        (opsi) => semaphorePekerjaSceneGlobal.ambil(opsi),
        { dibatalkan: () => batchBerhenti(batch.id), label: 'antre pekerja scene global' },
      )
    } catch {
      return 'selesai' // batch dihentikan selama antre slot pekerja
    }
    try {
      if (batchBerhenti(batch.id)) return 'selesai'
      // Klaim sungguhan sebelum proses: scene antre hanya dimenangkan satu
      // pemroses (lease token + heartbeat).
      if (scene.status === 'queued' && !klaimSceneUntukProses(scene.id)) return 'milik-lain'
      if (scene.status === 'generating') {
        // Scene generating hanya diambil alih bila lease-nya BASI (pemilik
        // mati/restart). Lease segar = run lain sedang memprosesnya
        // (tunggu lane/submit/poll, belum ada job/usage tercatat) — dulu
        // scene seperti ini divonis "tidak bisa dilacak setelah restart"
        // padahal tidak ada restart (live 2026-12-27 scene 1-4+6).
        if (!ambilAlihSceneGenerating(scene)) return 'milik-lain'
        if (!scene.upstream_job_id && !scene.video_url && (scene.usage_id || bacaPenandaScene(scene.error))) {
          // Sudah terpotong/berintent submit tetapi job tidak tercatat
          // dan pemilik lama benar-benar mati: ambigu (job mungkin
          // terbentuk tanpa id), jangan submit ulang diam-diam. Tahan
          // saldo + penanda bertenggat; penyapu merefund + membuka
          // kunci sesudah 30 menit. Admin berintent sama perlakuannya.
          // Hasil sinkron ber-video_url BUKAN ambigu: lanjut unduh URL.
          const penandaLama = bacaPenandaScene(scene.error)
          simpanScene(scene.id, {
            status: 'error',
            error: pesanAmbiguScene(
              penandaLama?.padaMs ?? (Date.now() - umurLeaseSceneMs(scene.updated_at)),
              'proses terputus sesudah submit dimulai (restart)',
              !!scene.usage_id,
            ),
          })
          return 'selesai'
        }
        // Tanpa job DAN tanpa usage (atau berjob untuk resume poll, atau
        // state retry safety/dialog tersimpan): lanjutkan otomatis dari
        // sini — retry manual bukan syarat normal.
      }
      const detak = setInterval(() => { try { detakLeaseScene(scene.id) } catch { /* abaikan */ } }, 20_000)
      detak.unref?.()
      try {
        await prosesScene(batch, scene, input, admin)
      } finally {
        clearInterval(detak)
      }
      return 'selesai'
    } finally {
      lepasPekerja?.()
    }
  }

  // Pindai ulang antrean + finalisasi atomik: scene gagal yang
  // diantrekan ulang SAAT batch berjalan ATAU saat worker sedang
  // memfinalisasi (failed/done) harus ikut diproses run ini. Finalisasi
  // yang menemukan antrean baru batal ('antrean') dan loop memindai
  // lagi — bukan menimpa batch jadi final dengan scene queued yatim.
  while (true) {
    if (batchBerhenti(batch.id)) {
      // Stop masuk selama drain: scene in-flight run ini sudah selesai
      // memutuskan nasibnya; sisanya (antre/generating yatim) difinalisasi
      // stop, bukan dipindai ulang tanpa akhir.
      finalisasiStopBatch(batch.id)
      return
    }
    const antrean = db.prepare("SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND status IN ('queued','generating') ORDER BY idx").all(batch.id) as SceneRow[]
    if (antrean.length > 0) {
      let adaMilikLain = false
      const pekerja = async () => {
        while (antrean.length > 0) {
          const scene = antrean.shift() as SceneRow
          if (await jalankanScene(scene) === 'milik-lain') adaMilikLain = true
        }
      }
      await Promise.all(Array.from({ length: Math.min(konkurensi, antrean.length || 1) }, pekerja))
      // Scene milik run lain (lease segar): tunggu sebentar sebelum
      // pindai ulang, jangan spin memvonis/mengulang antrean yang sama.
      if (adaMilikLain) await tidur(5_000)
      // Antrean snapshot habis, tetapi retry bisa masuk selama drain;
      // putaran berikut memindai ulang sebelum finalisasi apa pun.
      continue
    }

    if (batchBerhenti(batch.id)) {
      finalisasiStopBatch(batch.id)
      return
    }

    const semua = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(batch.id) as SceneRow[]
    const selesai = semua.filter((x) => sceneLayakGabung(x))
    if (semua.length === 0 || selesai.length !== semua.length) {
      const hasil = cobaFinalisasiBatch(batch.id, (scenes) => {
        const jadi = scenes.filter((x) => sceneLayakGabung(x)).length
        const gagal = scenes.filter((x) => x.status === 'error').length
        return {
          status: 'failed',
          error: scenes.length === 0
            ? 'Batch tidak punya scene.'
            : `${jadi}/${scenes.length} scene berhasil${gagal ? `, ${gagal} gagal` : ''}. Ulangi scene yang gagal atau gabungkan yang jadi.`,
        }
      })
      if (hasil === 'final') return
      if (hasil === 'berhenti') {
        finalisasiStopBatch(batch.id)
        return
      }
      continue // retry masuk di tengah finalisasi: proses antreannya
    }

    // Semua scene done: gabung. Selama merge (unduh+ffmpeg+simpan bisa
    // lama) stop/retry bisa masuk, jadi penulisan status done lewat
    // cobaFinalisasiBatch yang membaca ulang keadaan terbaru.
    let mergedUrl: string
    try {
      // Satu antrean merge global dari disk (gabungkanSceneDanSimpan).
      mergedUrl = await gabungkanSceneDanSimpan(semua, input, batch.id)
    } catch (e: any) {
      const hasil = cobaFinalisasiBatch(batch.id, {
        status: 'failed',
        error: `Scene berhasil tetapi gagal digabung: ${String(e?.message || e).slice(0, 300)}`,
      })
      if (hasil === 'final') return
      if (hasil === 'berhenti') {
        finalisasiStopBatch(batch.id)
        return
      }
      continue
    }
    const hasil = cobaFinalisasiBatch(batch.id, { status: 'done', merged_url: mergedUrl, error: '' })
    if (hasil === 'final') return
    if (hasil === 'berhenti') {
      // Stop masuk saat merge: hormati stop (batch stopped), tetapi
      // hasil gabungan yang sudah jadi tetap disimpan sebagai merged_url.
      db.prepare("UPDATE animasi_batch SET merged_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('stopping','stopped')")
        .run(mergedUrl, batch.id)
      finalisasiStopBatch(batch.id)
      return
    }
    // 'antrean': scene berubah selama merge; proses antrean lalu gabung ulang.
  }
}

const mergeAktif = new Set<number>()

/**
 * Antrekan merge manual ke background (idempoten: klik dobel = satu job).
 * Anti jalan buntu musik: opsi.tanpaMusik menggabung tanpa musik latar,
 * opsi.musicUrlBaru mengganti musik batch (sudah di-preflight route)
 * lalu menggabung — keduanya TANPA membayar ulang scene yang sudah
 * selesai. Pilihan ditulis ke input_json batch supaya merge otomatis/
 * retry berikutnya memakai pilihan yang sama.
 */
export function antrekanMergeBatch(
  batchId: number,
  opsi: { tanpaMusik?: boolean; musicUrlBaru?: string } = {},
): { ok: true; merge_status: string } | { ok: false; status: number; error: string } {
  const batch = db.prepare('SELECT * FROM animasi_batch WHERE id = ?').get(batchId) as BatchRow | undefined
  if (!batch) return { ok: false, status: 404, error: 'Batch tidak ditemukan' }
  const scenes = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(batchId) as SceneRow[]
  if (scenes.some((x) => x.status === 'queued' || x.status === 'generating')) {
    return { ok: false, status: 409, error: 'Batch masih berjalan — tunggu selesai dulu untuk menggabung.' }
  }
  if (scenes.filter((x) => sceneLayakGabung(x)).length < 2) {
    return { ok: false, status: 400, error: 'Minimal 2 scene selesai untuk digabung' }
  }
  if (batch.merge_status === 'queued' || batch.merge_status === 'running') {
    return { ok: true, merge_status: batch.merge_status }
  }
  if (opsi.tanpaMusik || opsi.musicUrlBaru) {
    let input: Record<string, unknown> = {}
    try { input = JSON.parse(batch.input_json || '{}') } catch { input = {} }
    input.musicUrl = opsi.tanpaMusik ? '' : String(opsi.musicUrlBaru)
    input.musicDiGabungan = true
    db.prepare("UPDATE animasi_batch SET input_json = ?, merge_status = 'queued', merge_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(JSON.stringify(input), batchId)
  } else {
    db.prepare("UPDATE animasi_batch SET merge_status = 'queued', merge_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(batchId)
  }
  kickAnimasiBatch()
  return { ok: true, merge_status: 'queued' }
}

let mergeAntreanBerjalan = false

async function prosesMergeAntrean(): Promise<void> {
  if (mergeAntreanBerjalan) return
  mergeAntreanBerjalan = true
  try {
    // Restart di tengah merge: running basi (>20 menit) diantrekan lagi.
    db.prepare("UPDATE animasi_batch SET merge_status = 'queued' WHERE merge_status = 'running' AND updated_at < datetime('now', '-20 minutes')").run()
    // Satu antrean merge berbatas: diproses SEKUENSIAL (dulu 5
    // bersamaan), antrean berikutnya diambil tick berikut.
    const antre = db.prepare("SELECT id FROM animasi_batch WHERE merge_status = 'queued' ORDER BY id LIMIT 5").all() as { id: number }[]
    for (const { id } of antre) {
      if (mergeAktif.has(id)) continue
      const klaim = db.prepare("UPDATE animasi_batch SET merge_status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND merge_status = 'queued'").run(id)
      if (klaim.changes !== 1) continue
      mergeAktif.add(id)
      const mulai = Date.now()
      try {
        const mergedUrl = await gabungBatchSelesai(id)
        const scenes = db.prepare('SELECT status FROM animasi_batch_scene WHERE batch_id = ?').all(id) as { status: string }[]
        const semuaDone = scenes.length > 0 && scenes.every((x) => x.status === 'done')
        db.prepare(`UPDATE animasi_batch SET merge_status = 'done', merge_error = '', merged_url = ?,
          status = CASE WHEN ? THEN 'done' ELSE status END,
          error = CASE WHEN ? THEN '' ELSE error END, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
          .run(mergedUrl, semuaDone ? 1 : 0, semuaDone ? 1 : 0, id)
        console.log(`[animasi-worker] merge background batch ${id} selesai ${Math.round((Date.now() - mulai) / 1000)} dtk`)
      } catch (e: any) {
        const pesan = String(e?.message || e).slice(0, 300)
        db.prepare("UPDATE animasi_batch SET merge_status = 'failed', merge_error = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(pesan, `Scene berhasil tetapi gagal digabung: ${pesan}`, id)
        console.error(`[animasi-worker] merge background batch ${id} gagal:`, pesan)
      } finally {
        mergeAktif.delete(id)
      }
    }
  } finally {
    mergeAntreanBerjalan = false
  }
}

/**
 * Pilih batch yang boleh mulai di tick ini: maks MAKS_BATCH_BERJALAN_
 * GLOBAL run bersamaan; batch stopping selalu boleh masuk (finalisasi
 * stop tidak boleh tertahan cap), batch aktif tidak dipilih lagi.
 * Batch yang tidak terpilih tetap queued di DB untuk tick berikut.
 */
export function pilihBatchUntukTick(
  batches: BatchRow[],
  aktifIds: ReadonlySet<number>,
  maksBerjalan: number = MAKS_BATCH_BERJALAN_GLOBAL,
): BatchRow[] {
  const terpilih: BatchRow[] = []
  let berjalan = aktifIds.size
  for (const batch of batches) {
    if (aktifIds.has(batch.id)) continue
    if (batch.status === 'stopping') {
      terpilih.push(batch)
      berjalan += 1
      continue
    }
    if (berjalan >= maksBerjalan) continue
    terpilih.push(batch)
    berjalan += 1
  }
  return terpilih
}

function jalankanTick(): void {
  // Jadwal retry finishing persisten yang jatuh tempo (termasuk sisa
  // sebelum restart) diantrekan dulu supaya batch-nya ikut tick ini.
  try { prosesRetryFinishingJatuhTempo() } catch (e: any) {
    console.warn('[animasi-worker] proses retry finishing jatuh tempo gagal:', String(e?.message || e).slice(0, 160))
  }
  sapuUsageYatimBerkala()
  void prosesMergeAntrean().catch((e) => console.error('[animasi-worker] antre merge gagal:', e?.message || e))
  for (const batch of pilihBatchUntukTick(batchPerluDiproses(), runsAktif)) {
    runsAktif.add(batch.id)
    prosesBatch(batch)
      .catch((e) => {
        console.error('[animasi-worker] batch gagal:', e?.message || e)
        // Finalisasi kegagalan pun atomik terhadap retry/stop: jangan
        // menimpa batch jadi failed bila antrean retry baru masuk
        // (tick berikutnya memprosesnya) atau operator sedang stop.
        const hasil = cobaFinalisasiBatch(batch.id, {
          status: 'failed',
          error: String(e?.message || e).slice(0, 300),
        })
        if (hasil === 'berhenti') finalisasiStopBatch(batch.id)
      })
      .finally(() => runsAktif.delete(batch.id))
  }
}

/** Mulai scheduler sekali; tick juga melanjutkan batch yang terputus restart. */
export function startAnimasiWorker(): void {
  if (schedulerStarted) return
  schedulerStarted = true
  setTimeout(() => jalankanTick(), 10_000).unref()
  setInterval(() => jalankanTick(), TICK_MS).unref()
  console.log('[animasi-worker] aktif — memproses batch ARKX Animasi di latar.')
}

/** Gabungkan scene doneyg jadi dari batch selesai/gagal (endpoint Gabungkan). */
export async function gabungBatchSelesai(batchId: number): Promise<string> {
  const semua = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(batchId) as SceneRow[]
  const selesai = semua.filter((x) => sceneLayakGabung(x))
  if (selesai.length < 2) throw new Error('Minimal 2 scene selesai untuk digabung')
  // Mode/aspek dari input batch tersimpan: dracin memakai finishing
  // 1080 yang sama dengan merge otomatis worker. Satu antrean merge
  // global dari disk untuk keduanya (gabungkanSceneDanSimpan).
  const batchRow = db.prepare('SELECT input_json FROM animasi_batch WHERE id = ?').get(batchId) as { input_json: string } | undefined
  const input = bacaInput({ input_json: batchRow?.input_json ?? '{}' } as BatchRow)
  const mergedUrl = await gabungkanSceneDanSimpan(selesai, input, batchId)
  // Retry yang masuk selama merge mengantrekan scene lagi: merged_url
  // hasil gabungan sebagian ini basi dan tidak boleh menimpa batch yang
  // sedang jalan lagi. Worker menggabung ulang sesudah scene itu jadi.
  const hasil = db.prepare(
    `UPDATE animasi_batch SET merged_url = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND NOT EXISTS (
       SELECT 1 FROM animasi_batch_scene s
       WHERE s.batch_id = animasi_batch.id AND s.status IN ('queued','generating'))`,
  ).run(mergedUrl, batchId)
  if (hasil.changes !== 1) {
    throw new Error('Batch berubah selama penggabungan (ada scene yang diantrekan ulang) — tunggu scene selesai lalu gabungkan lagi.')
  }
  return mergedUrl
}

/**
 * Batch aktif milik user UNTUK MODE INI saja. Tabel animasi_batch dipakai
 * bersama ARKX Animasi dan Drama Cina; cek aktif tanpa mode membuat
 * Animasi menunggu giliran selama episode dracin berjalan walau lane
 * cookie kosong (live 28 Des 2026: dracin memakai 2 lane, Animasi
 * terblokir, 4 lane terlihat kosong di admin). Satu batch aktif per mode
 * tetap dijaga (anti dobel belanja mode yang sama); mode lain boleh
 * jalan bersamaan dan scene keduanya bersaing lane sehat lewat latch
 * lane + retry submit, jadi lane kosong langsung terisi.
 */
export function batchAktifUntukMode(userId: number, mode: 'animasi' | 'dracin'): boolean {
  const row = mode === 'dracin'
    ? db.prepare(
      `SELECT id FROM animasi_batch
       WHERE user_id = ? AND status IN ('queued','running','stopping')
         AND json_extract(input_json, '$.mode') = 'dracin' LIMIT 1`,
    ).get(userId)
    : db.prepare(
      `SELECT id FROM animasi_batch
       WHERE user_id = ? AND status IN ('queued','running','stopping')
         AND COALESCE(json_extract(input_json, '$.mode'), 'animasi') <> 'dracin' LIMIT 1`,
    ).get(userId)
  return !!row
}

/** Picu pemrosesan segera setelah batch dibuat/di-retry. */
export function kickAnimasiBatch(): void {
  setTimeout(() => jalankanTick(), 50).unref()
}
