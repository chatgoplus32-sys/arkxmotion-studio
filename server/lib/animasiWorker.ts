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
import { storeMedia, DISK_FILE_BASE, R2_OBJECT_BASE, UPLOAD_DIR, getR2Client, r2BucketName } from './mediaStorage.js'
import { durasiWavDetik, gabungVideo, gabungVideoDracin, rencanaSuaraScene, tempelSuaraVideo } from './ffmpegServer.js'
import { ALLOWED_VOICES, DELIVERY, MAX_TEXT_CHARS, TTS_MODEL, mintaGeminiTts, wavDariJawabanTts } from './geminiTts.js'
import { finalizeStudioUsage, pesanBatasStudioAi, reserveStudioUsage, studioGeminiKey } from './studioAi.js'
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
      await tidurFn(jedaMs)
    }
  }
  throw terakhir instanceof Error ? terakhir : new Error(String(terakhir))
}

export function buatBatasFinalisasiScene(
  deadlineMs: number = FINALISASI_SCENE_DEADLINE_MS,
  mulaiMs: number = Date.now(),
): <T>(janji: Promise<T>, tahap: string) => Promise<T> {
  return async <T>(janji: Promise<T>, tahap: string): Promise<T> => {
    const sisaMs = deadlineMs - (Date.now() - mulaiMs)
    const galatLewatBatas = (): Error & { nonRetryable?: boolean } => {
      const e = new Error(
        `Finalisasi scene melewati batas ${Math.round(deadlineMs / 1000)} detik di tahap ${tahap} (unduh/bersihkan watermark/simpan)`,
      ) as Error & { nonRetryable?: boolean }
      // cobaUlang tidak boleh mengulang sesudah deadline habis.
      e.nonRetryable = true
      return e
    }
    if (sisaMs <= 0) throw galatLewatBatas()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        janji,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(galatLewatBatas()), sisaMs)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}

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
  voice: string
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
 * jauh di dalam jendela 30 menit. Hitungan di memori proses:
 * restart menghilangkan jadwal, Retry manual tetap jalan.
 */
const upayaRekonsiliasiOtomatis = new Map<number, number>()
export const MAKS_REKONSILIASI_OTOMATIS = 2
const JEDA_REKONSILIASI_OTOMATIS_MS = [45_000, 120_000]

function jadwalkanRekonsiliasiOtomatis(batchId: number, idx: number, sceneId: number): boolean {
  const upaya = upayaRekonsiliasiOtomatis.get(sceneId) ?? 0
  if (upaya >= MAKS_REKONSILIASI_OTOMATIS) return false
  upayaRekonsiliasiOtomatis.set(sceneId, upaya + 1)
  const jeda = JEDA_REKONSILIASI_OTOMATIS_MS[upaya] ?? 120_000
  setTimeout(() => {
    try {
      const hasil = antrekanUlangSceneBatch(batchId, idx, { bolehSaatBatchJalan: true })
      if (hasil.ok) {
        console.log(`[animasi-worker] rekonsiliasi otomatis scene ${idx + 1} batch ${batchId}: rekonsiliasi job yang sama (upaya ${upaya + 1}/${MAKS_REKONSILIASI_OTOMATIS})`)
        kickAnimasiBatch()
      }
    } catch (e) {
      console.warn('[animasi-worker] jadwal rekonsiliasi otomatis gagal:', String((e as Error)?.message || e).slice(0, 160))
    }
  }, jeda).unref()
  return true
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
    // Durasi scene terkunci 15 detik (Omni Lama 10 detik di upstream);
    // batch lama berdurasi lain tidak lagi bisa menyelundup lewat input.
    duration: 15,
    musicDiGabungan: raw.musicDiGabungan === true,
    mode: raw.mode === 'dracin' ? 'dracin' : 'animasi',
    mediaByScene: Array.isArray(raw.mediaByScene) ? raw.mediaByScene : undefined,
  }
}

/** Scene boleh ikut digabung: bersih terverifikasi, atau seam-blur berlabel peringatan jujur. */
function sceneLayakGabung(x: SceneRow): boolean {
  return x.status === 'done' && !!x.final_url &&
    (x.watermark_bersih === 1 || String(x.error || '').startsWith('Peringatan: watermark'))
}

function simpanScene(id: number, fields: Partial<Pick<SceneRow, 'status' | 'usage_id' | 'upstream_job_id' | 'upstream_account_id' | 'video_url' | 'final_url' | 'error' | 'upaya_safety' | 'upaya_dialog' | 'prompt_override' | 'watermark_bersih' | 'watermark_skor_pada' | 'finishing_ulang'>>): void {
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

function refund(usageId: number | null | undefined): void {
  if (usageId) autoRefundUsage('nexabot_usage', 'nexabot_balance', usageId)
}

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
 * Semaphore FIFO sederhana. Dipakai sebagai cap finalisasi GLOBAL
 * antar-user/batch: cleaning watermark + verifikasi + ffmpeg + simpan
 * adalah tahap CPU-berat; tanpa cap, banyak batch bersamaan (pekerja
 * per batch pool+2) bisa menumpuk finalisasi sampai semua timeout.
 * Pelepas idempoten: panggil berkali-kali = satu pelepasan.
 */
export function buatSemaphore(maks: number): {
  ambil: () => Promise<() => void>
  aktif: () => number
  menunggu: () => number
} {
  const batas = Math.max(1, Math.trunc(maks) || 1)
  let aktif = 0
  const antre: Array<() => void> = []
  const buatPelepas = (): (() => void) => {
    let sudah = false
    return () => {
      if (sudah) return
      sudah = true
      const berikut = antre.shift()
      if (berikut) berikut() // slot berpindah tangan, aktif tetap
      else aktif = Math.max(0, aktif - 1)
    }
  }
  return {
    ambil: () => {
      if (aktif < batas) {
        aktif += 1
        return Promise.resolve(buatPelepas())
      }
      return new Promise<() => void>((resolve) => {
        antre.push(() => resolve(buatPelepas()))
      })
    },
    aktif: () => aktif,
    menunggu: () => antre.length,
  }
}

export const MAKS_FINALISASI_GLOBAL = Math.min(8, Math.max(1,
  Math.trunc(Number(process.env.ANIMASI_FINALISASI_MAKS)) || 3))
const semaphoreFinalisasiGlobal = buatSemaphore(MAKS_FINALISASI_GLOBAL)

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
  scene: { usage_id: number | null; upstream_job_id: string; error?: string },
  statusUsage: string | null | undefined,
  sekarangMs: number = Date.now(),
): RencanaRetryScene {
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
      refund(scene.usage_id)
    }
    const ubahScene = rencana === 'rekonsiliasi'
      // Pertahankan usage_id/upstream_job_id/upstream_account_id/video_url:
      // worker melanjutkan poll+unduh job yang sama, tanpa potong/submit baru.
      ? db.prepare("UPDATE animasi_batch_scene SET status = 'queued', final_url = '', watermark_bersih = 0, watermark_skor_pada = '', finishing_ulang = 0, error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('error','stopped','done')").run(scene.id)
      : db.prepare("UPDATE animasi_batch_scene SET status = 'queued', usage_id = NULL, upstream_job_id = '', upstream_account_id = '', video_url = '', final_url = '', watermark_bersih = 0, watermark_skor_pada = '', finishing_ulang = 0, error = '', upaya_safety = 0, upaya_dialog = 0, prompt_override = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('error','stopped','done')").run(scene.id)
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
      "UPDATE animasi_batch_scene SET status = 'queued', finishing_ulang = 1, error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'done' AND final_url <> '' AND upstream_job_id <> ''",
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
 * Scene berjob tidak pernah disentuh: nasibnya rekonsiliasi job sama.
 */
export function sapuUsageYatimScene(sekarangMs: number = Date.now()): {
  direfund: number
  dibukaKunci: number
  yatimDirefund: number
} {
  let direfund = 0
  let dibukaKunci = 0
  let yatimDirefund = 0
  const kandidat = db.prepare(
    `SELECT s.*, u.status AS status_usage
     FROM animasi_batch_scene s
     LEFT JOIN nexabot_usage u ON u.id = s.usage_id
     WHERE s.upstream_job_id = ''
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
    if (scene.usage_id && scene.status_usage === 'used') {
      refund(scene.usage_id)
      direfund += 1
    } else if (scene.usage_id && scene.status_usage !== 'refunded') {
      continue // baris usage hilang: jangan tebak uang member
    }
    const hasil = db.prepare(
      "UPDATE animasi_batch_scene SET error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('error','stopped') AND upstream_job_id = '' AND error = ?",
    ).run(
      scene.usage_id
        ? 'Submit scene sebelumnya tidak terkonfirmasi dan job yatimnya tidak ditemukan sesudah tenggat rekonsiliasi 30 menit — saldo scene ini sudah direfund otomatis, tekan Ulangi untuk generate ulang scene ini saja.'
        : 'Submit scene sebelumnya tidak terkonfirmasi dan job yatimnya tidak ditemukan sesudah tenggat rekonsiliasi 30 menit — tekan Ulangi untuk generate ulang scene ini saja.',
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
    if (autoRefundUsage('nexabot_usage', 'nexabot_balance', baris.id).refunded === 1) yatimDirefund += 1
  }
  if (direfund || dibukaKunci || yatimDirefund) {
    console.log(`[animasi-worker] penyapu usage yatim: refund ambigu=${direfund} kunci dibuka=${dibukaKunci} usage yatim direfund=${yatimDirefund}`)
  }
  return { direfund, dibukaKunci, yatimDirefund }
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
/** Batas unduhan buffer hasil video/musik — longgar untuk video 15–60 dtk. */
export const MAKS_BUFFER_VIDEO_BYTES = 200 * 1024 * 1024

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
    const mime = hasil.contentType || (label.toLowerCase().includes('musik') ? 'audio/mpeg' : 'image/jpeg')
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
async function ambilBuffer(url: string, timeoutMs: number = 60_000): Promise<Buffer> {
  const hasil = await fetchAman(url, {
    maksBytes: MAKS_BUFFER_VIDEO_BYTES,
    timeoutMs,
    appUrl: APP_URL,
  })
  return hasil.buffer
}

/**
 * Ambil file final scene milik sendiri TANPA lewat domain publik:
 * final_url r2-object dibaca langsung dari R2 (GetObject), r2-file dari
 * disk uploads. Jalur publik (Cloudflare -> route proxy -> R2) terukur
 * ~1MB/detik sehingga merge 3 scene batch 39 timeout 180 detik dan
 * batch gagal digabung padahal scene selesai. Gagal jalur langsung ->
 * jatuh ke ambilBuffer publik seperti sebelumnya.
 */
async function ambilBufferInternal(url: string, timeoutMs: number = 180_000): Promise<Buffer> {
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
        if (buf.length) return buf
      }
    } else if (pathname.startsWith(`${DISK_FILE_BASE}/`)) {
      const key = decodeURIComponent(pathname.slice(DISK_FILE_BASE.length + 1))
      if (key && !key.includes('..')) {
        const fs = await import('node:fs')
        const pathMod = await import('node:path')
        const buf = await fs.promises.readFile(pathMod.join(UPLOAD_DIR, key))
        if (buf.length) return buf
      }
    }
  } catch (e: any) {
    console.warn(`[animasi-worker] ambil internal gagal, jatuh ke publik: ${String(e?.message || e).slice(0, 160)}`)
  }
  return ambilBuffer(url, timeoutMs)
}

/** Voice-over Gemini untuk satu scene (mode narasi). */
async function buatVoiceover(userId: number, text: string, voice: string, delivery: string): Promise<Buffer> {
  const apiKey = studioGeminiKey()
  if (!apiKey) throw new Error('TTS belum dikonfigurasi admin (kunci Gemini AI Studio kosong)')
  // Gerbang kuota harian yang sama dengan relay Gemini: reservasi atomik
  // SEBELUM upstream (admin bebas cap, tetap tercatat). Dulu worker hanya
  // mencatat pemakaian, jadi batch berulang memakai TTS tanpa batas.
  const reservasi = reserveStudioUsage(userId, TTS_MODEL, 'tts')
  if (reservasi.ok === false) {
    throw new Error(`${pesanBatasStudioAi(reservasi.terpakai, reservasi.batas, reservasi.resetAt)} Voice-over scene ini dilewati hari ini.`)
  }
  const mulai = Date.now()
  let res: globalThis.Response
  try {
    res = await cobaUlang(3, async () => {
      const r = await mintaGeminiTts(apiKey, { text: text.slice(0, MAX_TEXT_CHARS), voice, delivery })
      if (r.status === 429 || r.status === 503) throw new Error(`TTS sibuk (HTTP ${r.status})`)
      return r
    })
  } catch (e) {
    finalizeStudioUsage(reservasi.id, TTS_MODEL, 0, Date.now() - mulai)
    throw e
  }
  finalizeStudioUsage(reservasi.id, TTS_MODEL, res.status, Date.now() - mulai)
  if (!res.ok) throw new Error(`TTS gagal (HTTP ${res.status})`)
  const wav = wavDariJawabanTts(await res.json().catch(() => null))
  if (!wav) throw new Error('TTS tidak mengembalikan audio WAV')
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
  let sudahPunyaJob = !!jobId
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
  // Slot cap finalisasi global (diambil sesudah unduh hasil); pelepas
  // idempoten dipanggil di finally + sebelum rekursi dialog/safety
  // supaya rekursi tidak memegang slot selama submit+poll berikutnya
  // (deadlock cap) dan tidak ada jalur return yang membocorkan slot.
  let lepasSlotFinalisasi: (() => void) | null = null
  const lepaskanSlotFinalisasi = (): void => {
    const lepas = lepasSlotFinalisasi
    lepasSlotFinalisasi = null
    lepas?.()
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
        refund(usageId)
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
        refund(usageId)
        simpanScene(scene.id, { status: 'stopped', error: 'Dihentikan operator; saldo direfund.' })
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
      refund(usageId)
      simpanScene(scene.id, { status: 'stopped', error: 'Dihentikan operator sebelum submit; saldo direfund.' })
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
          refund(usageId)
          throw new Error('Semua jalur ARKX Nxbot sibuk lebih dari 10 menit — saldo direfund, coba lagi nanti.')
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
          refund(usageId)
          simpanScene(scene.id, { status: 'stopped', error: 'Dihentikan operator; saldo direfund.' })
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
      // job_id+account_id disimpan seketika (sinkron) sebelum poll/
      // await apa pun; penanda intent dibersihkan.
      simpanScene(scene.id, { upstream_job_id: jobId, upstream_account_id: accountId, error: '' })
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
    while (true) {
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
          upayaRekonsiliasiOtomatis.delete(scene.id)
          refund(usageId)
          simpanScene(scene.id, { status: 'error', upstream_job_id: '', upstream_account_id: '', video_url: '', error: `Job upstream tidak ditemukan lagi (${sebabPoll}) — saldo scene ini dikembalikan, tekan Ulangi untuk generate ulang scene ini saja.` })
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
          refund(usageId)
          simpanScene(scene.id, { status: 'error', upstream_job_id: '', upstream_account_id: '', video_url: '', error: `Status job tidak bisa dibaca melewati batas poll (${sebabPoll}) — saldo scene ini dikembalikan, tekan Ulangi untuk generate ulang scene ini saja.` })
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
        refund(usageId)
        simpanScene(scene.id, { status: 'error', error: `Render scene melewati batas 10 menit di provider (kemungkinan antre kuota upstream) — saldo scene ini dikembalikan, tekan Ulangi untuk generate ulang.` })
        return
      }
      await tidur(jedaPollSceneBerikutnya(Date.now() - mulaiPoll))
    }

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
        segarkanHasilUrl: async () => {
          const stSegar = await fetchNexabotOmniStatusSession(jobId, accountId)
          if (stSegar.state === 'success' && stSegar.resultUrl) {
            simpanScene(scene.id, { video_url: stSegar.resultUrl })
            return stSegar.resultUrl
          }
          return ''
        },
        unduhUrl: (url, timeoutMs) => ambilBuffer(url, timeoutMs),
        unduhSesi: async (timeoutMs) => {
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
      upayaRekonsiliasiOtomatis.delete(scene.id)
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
          upayaRekonsiliasiOtomatis.delete(scene.id)
          refund(usageId)
          // Jejak job mati dibersihkan: member sesudah refund memang
          // submit-baru, tetapi admin tanpa usage akan direkonsiliasi
          // ke job kedaluwarsa yang sama selamanya bila job_id utuh.
          simpanScene(scene.id, { status: 'error', upstream_job_id: '', upstream_account_id: '', video_url: '', error: `Hasil job upstream sudah kedaluwarsa/tidak tersedia (${sebabUnduh}) — saldo scene ini dikembalikan, tekan Ulangi untuk generate ulang scene ini saja.` })
        } else {
          const otomatis = jadwalkanRekonsiliasiOtomatis(batch.id, scene.idx, scene.id)
          simpanScene(scene.id, { status: 'error', error: otomatis
            ? `Hasil sudah jadi di ARKX Nxbot tetapi gagal diunduh (${sebabUnduh}). Unduhan diulang otomatis sebelum file kedaluwarsa, tanpa potong saldo baru — tidak perlu menekan apa pun.`
            : `Hasil sudah jadi di ARKX Nxbot tetapi gagal diunduh (${sebabUnduh}). Saldo belum direfund — tekan Retry untuk mengambil job yang sama tanpa potong saldo baru.` })
        }
        return
      }
    }

    // Cap finalisasi GLOBAL antar-user/batch (semaphore): cleaning +
    // verifikasi + ffmpeg + simpan CPU-berat tidak menumpuk tanpa
    // batas saat banyak batch selesai bersamaan. Clock deadline
    // finalisasi mulai SESUDAH slot didapat + buffer di tangan, jadi
    // antre slot tidak memakan budget cleaning scene ini.
    lepasSlotFinalisasi = await semaphoreFinalisasiGlobal.ambil()
    if (batchBerhenti(batch.id) && !finishingUlang) {
      simpanScene(scene.id, { status: 'error', error: pesanBerhentiBerjob })
      return
    }
    const tMulaiFinalisasiScene = Date.now()
    const denganBatasFinalisasi = buatBatasFinalisasiScene(FINALISASI_SCENE_DEADLINE_MS, tMulaiFinalisasiScene)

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
    // Verifikasi dialog Dracin jalan PARALEL dengan cleaning watermark:
    // audio tidak berubah oleh cleaner, dan transkripsi terukur ~34
    // detik sendiri (batch 40 scene 1) — serial membuat finalisasi
    // 66,7 detik padahal cleaning 1080p ~27 detik. Hasil ditunggu
    // sesudah gerbang watermark di bawah.
    const diharapkanDialog = input.mode === 'dracin' && !finishingUlang
      ? teksDiharapkanDariVoiceoverDracin(input.scenes[scene.idx]?.voiceover || '')
      : ''
    const janjiVerifikasiDialog = diharapkanDialog
      ? denganBatasFinalisasi(verifikasiAudioSceneDracin(videoBuf, batch.user_id, diharapkanDialog), 'verifikasi dialog')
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
        cleanVideoWatermark(videoBuf, { bergerak: true, geminiKhusus: true }),
        'bersihkan watermark',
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
        : await denganBatasFinalisasi(verifikasiAudioSceneDracin(videoBuf, batch.user_id, diharapkan), 'verifikasi dialog')
      console.log(`[dracin] scene ${scene.idx + 1} batch ${batch.id} transkrip: "${String(verifikasi.transkrip || '').slice(0, 300)}" diharapkan: "${diharapkan.slice(0, 300)}" ok=${verifikasi.ok}`)
      // Anomali hanya ekor sesudah dialog terakhir: bisukan di
      // finishing + verifikasi transkrip ulang, selesai tanpa
      // generate ulang scene berbayar (pola terbukti Affiliate).
      if (!verifikasi.ok && verifikasi.transkrip) {
        const bersihEkor = await denganBatasFinalisasi(bersihkanEkorSceneDracin(videoBuf, batch.user_id, diharapkan, verifikasi.transkrip), 'bersihkan ekor dialog')
        if (bersihEkor.ok) {
          videoBuf = bersihEkor.buffer
          console.log(`[dracin] scene ${scene.idx + 1} batch ${batch.id}: ${bersihEkor.catatan}`)
          verifikasi.ok = true
          verifikasi.alasan = null
        }
      }
      if (!verifikasi.ok && upayaDialog < 1 && bolehJobOtomatisBerikutnya(upayaSafety, upayaDialog) && !batchBerhenti(batch.id)) {
        lepaskanSlotFinalisasi()
        refund(usageId)
        const promptKunci = `DIALOG LOCK (first rule, overrides everything): audio starts at second 0. Speak ONLY these exact Indonesian words, in order, one speaker at a time, no greeting, no added words, no repeated phrase, no gibberish tail, music ducked far below the voices: "${diharapkan}"\n\n${amankanPromptAwalDracin(input.scenes[scene.idx]?.video_prompt ?? '')}`
        simpanScene(scene.id, { status: 'generating', usage_id: null, upstream_job_id: '', upstream_account_id: '', upaya_dialog: upayaDialog + 1, prompt_override: promptKunci, error: `Dialog scene belum cocok (${verifikasi.alasan || 'transkrip menyimpang'}) — mengulang otomatis sekali dengan kunci dialog persis…` })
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
      const wav = await denganBatasFinalisasi(buatVoiceover(batch.user_id, input.scenes[scene.idx].voiceover, input.voice, input.delivery), 'voice-over')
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
        music = await denganBatasFinalisasi(ambilBuffer(input.musicUrl, UNDUH_SCENE_TIMEOUT_MS), 'unduh musik')
          .catch((e: any) => { throw new Error(`Musik latar gagal diunduh (${String(e?.message || e).slice(0, 120)}) — periksa file musik lalu Retry scene ini.`) })
      }
      akhirBuf = await denganBatasFinalisasi(tempelSuaraVideo(videoBuf, wav, { assText, music, musicVolume: input.musicVolume }), 'tempel suara')
    }

    // Simpan permanen satu percobaan terbatas 15 detik (storeMedia
    // sendiri jatuh ke disk bila R2 gagal); pengulangan 3x120 detik
    // dulu membuat finalisasi menggantung. Gagal simpan tetap error
    // rekonsiliasi di catch (usage/job/video_url utuh, Retry finishing
    // tanpa potong baru), video berwatermark tidak pernah disimpan.
    const msBersihScene = Date.now() - tMulaiBersihScene
    const tMulaiSimpanScene = Date.now()
    const finalUrl = await denganBatasFinalisasi(simpanVideo(akhirBuf, 'animasi-batch', (cdnUrl, key) => {
      db.prepare("UPDATE animasi_batch_scene SET final_url = ? WHERE id = ? AND final_url LIKE '%' || ?")
        .run(cdnUrl, scene.id, key)
    }), 'simpan hasil')
    console.log(`[animasi-worker] timing finalisasi scene ${scene.idx + 1} batch ${batch.id} mode=${input.mode}: bersihFinishing=${msBersihScene}ms simpan=${Date.now() - tMulaiSimpanScene}ms total=${Date.now() - tMulaiFinalisasiScene}ms`)
    // Watermark sudah gerbang keras di atas; peringatan tersisa hanya
    // dialog yang benar-benar anomali sesudah retry.
    const peringatan = seamDiblur
      ? `${peringatanWatermarkBelumBersih(String(bersihWatermark.reason || 'pojok diblur lebar').slice(0, 160))} Scene ini memakai jalur blur pojok (seperti menu Watermark Remover) — watermark tertutup blur, bukan terverifikasi bersih exact.${peringatanDialog ? ` ${peringatanDialog}` : ''}`
      : peringatanDialog
    simpanScene(scene.id, { status: 'done', video_url: hasilUrl || scene.video_url || '', final_url: finalUrl, watermark_bersih: seamDiblur ? 0 : 1, watermark_skor_pada: seamDiblur ? '' : new Date().toISOString(), finishing_ulang: 0, error: peringatan, prompt_override: '' })
  } catch (e: any) {
    const pesanMentah = String(e?.message || e || 'Gagal membuat video')
    if (finishingUlang) {
      pulihkanFinishingUlang(pesanMentah.slice(0, 200))
      return
    }
    // Refund hanya bila job belum pernah dibuat (kalau sudah, keputusan refund
    // dibuat di cabang poll di atas supaya tidak menggandakan).
    if (!sudahPunyaJob) refund(usageId)
    // Drama Cina ditolak safety filter: coba ulang OTOMATIS sampai
    // MAKS_RETRY_SAFETY_DRACIN× dengan pelembutan progresif level 1–5
    // (live 2026-12-24: 2× belum cukup, penolakan sebagian stokastik),
    // member tidak menekan apa pun. Percobaan gagal sudah direfund di
    // atas/di cabang poll, jadi percobaan berikut memotong ulang dan
    // hasil akhir tetap satu potongan; scene yang sudah selesai tidak
    // pernah masuk jalur ini. Selama retry, status scene tetap
    // 'generating' dengan catatan retry (bukan error final) supaya UI
    // menampilkan scene sedang dicoba ulang otomatis.
    if (!hasilSudahJadi && input.mode === 'dracin' && ditolakSafetyFilterDracin(pesanMentah) && upayaSafety < MAKS_RETRY_SAFETY_DRACIN && bolehJobOtomatisBerikutnya(upayaSafety, upayaDialog) && !batchBerhenti(batch.id)) {
      lepaskanSlotFinalisasi()
      const promptAsli = promptOverrideTersimpan ?? amankanPromptAwalDracin(input.scenes[scene.idx]?.video_prompt ?? '')
      const promptLembut = lembutkanPromptSafetyDracin(promptAsli, (upayaSafety + 1) as 1 | 2 | 3 | 4 | 5)
      simpanScene(scene.id, { status: 'generating', usage_id: null, upstream_job_id: '', upstream_account_id: '', upaya_safety: upayaSafety + 1, upaya_dialog: upayaDialog, prompt_override: promptLembut, error: catatanRetrySafetyDracin(upayaSafety + 1) })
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
    const pesan = hasilSudahJadi
      // Render sudah sukses+berbayar; yang gagal hanya pengambilan/
      // penyimpanan hasil. Jangan klaim saldo direfund (tidak) dan
      // jangan arahkan submit baru: Retry merekonsiliasi job yang sama.
      ? `Hasil scene sudah jadi di ARKX Nxbot tetapi gagal diambil/disimpan (${pesanMentah.slice(0, 200)}). Saldo belum direfund — tekan Retry untuk mengambil job yang sama tanpa potong saldo baru.`
      : input.mode === 'dracin' && ditolakSafetyFilterDracin(pesanMentah)
        ? PESAN_SAFETY_FINAL_DRACIN
        : pesanMentah.slice(0, 400)
    simpanScene(scene.id, { status: 'error', error: pesan })
  } finally {
    lepaskanSlotFinalisasi()
  }
}


/**
 * Gabung scene Animasi + musik latar SEKALI di hasil gabungan (kontinu
 * antar-scene, fade + ducking di ffmpegServer). Kegagalan unduh musik
 * dilaporkan sebagai error gabungan yang bisa di-retry — bukan ditelan
 * diam sampai user mengira musik terpasang.
 */
async function gabungAnimasiDenganMusik(buffers: Buffer[], input: AnimasiInput): Promise<Buffer> {
  if (!input.musicUrl || !input.musicDiGabungan) return gabungVideo(buffers)
  let music: Buffer
  try {
    music = await ambilBuffer(input.musicUrl, 60_000)
  } catch (e: any) {
    throw new Error(`Musik latar gagal diunduh untuk hasil gabungan (${String(e?.message || e).slice(0, 140)}) — scene tetap selesai, periksa file musik lalu tekan Gabungkan lagi.`)
  }
  return gabungVideo(buffers, { music, musicVolume: input.musicVolume })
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
      if (!scene.upstream_job_id && (scene.usage_id || bacaPenandaScene(scene.error))) {
        // Sudah terpotong/berintent submit tetapi job tidak tercatat
        // dan pemilik lama benar-benar mati: ambigu (job mungkin
        // terbentuk tanpa id), jangan submit ulang diam-diam. Tahan
        // saldo + penanda bertenggat; penyapu merefund + membuka
        // kunci sesudah 30 menit. Admin berintent sama perlakuannya.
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
      // Unduh scene paralel berbatas 15 detik: serial 60 detik/scene
      // membuat merge episode jadi tahap paling lambat sesudah render.
      const buffers = await Promise.all(semua.map((x) => ambilBufferInternal(x.final_url, 180_000)))
      // Dracin selalu finishing re-encode 1080 (satu scene pun); animasi lama tetap gabungVideo.
      const gabung = input.mode === 'dracin'
        ? await gabungVideoDracin(buffers, input.aspectRatio)
        : await gabungAnimasiDenganMusik(buffers, input)
      mergedUrl = await cobaUlang(3, () => simpanVideo(gabung, 'animasi-batch-merged', (cdnUrl, key) => {
        db.prepare("UPDATE animasi_batch SET merged_url = ? WHERE id = ? AND merged_url LIKE '%' || ?")
          .run(cdnUrl, batch.id, key)
      }), (n) => 1_000 * 2 ** n)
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

/** Antrekan merge manual ke background (idempoten: klik dobel = satu job). */
export function antrekanMergeBatch(batchId: number): { ok: true; merge_status: string } | { ok: false; status: number; error: string } {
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
  db.prepare("UPDATE animasi_batch SET merge_status = 'queued', merge_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(batchId)
  kickAnimasiBatch()
  return { ok: true, merge_status: 'queued' }
}

async function prosesMergeAntrean(): Promise<void> {
  // Restart di tengah merge: running basi (>20 menit) diantrekan lagi.
  db.prepare("UPDATE animasi_batch SET merge_status = 'queued' WHERE merge_status = 'running' AND updated_at < datetime('now', '-20 minutes')").run()
  const antre = db.prepare("SELECT id FROM animasi_batch WHERE merge_status = 'queued' ORDER BY id LIMIT 5").all() as { id: number }[]
  for (const { id } of antre) {
    if (mergeAktif.has(id)) continue
    const klaim = db.prepare("UPDATE animasi_batch SET merge_status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND merge_status = 'queued'").run(id)
    if (klaim.changes !== 1) continue
    mergeAktif.add(id)
    const mulai = Date.now()
    gabungBatchSelesai(id)
      .then((mergedUrl) => {
        const scenes = db.prepare('SELECT status FROM animasi_batch_scene WHERE batch_id = ?').all(id) as { status: string }[]
        const semuaDone = scenes.length > 0 && scenes.every((x) => x.status === 'done')
        db.prepare(`UPDATE animasi_batch SET merge_status = 'done', merge_error = '', merged_url = ?,
          status = CASE WHEN ? THEN 'done' ELSE status END,
          error = CASE WHEN ? THEN '' ELSE error END, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
          .run(mergedUrl, semuaDone ? 1 : 0, semuaDone ? 1 : 0, id)
        console.log(`[animasi-worker] merge background batch ${id} selesai ${Math.round((Date.now() - mulai) / 1000)} dtk`)
      })
      .catch((e: any) => {
        const pesan = String(e?.message || e).slice(0, 300)
        db.prepare("UPDATE animasi_batch SET merge_status = 'failed', merge_error = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(pesan, `Scene berhasil tetapi gagal digabung: ${pesan}`, id)
        console.error(`[animasi-worker] merge background batch ${id} gagal:`, pesan)
      })
      .finally(() => mergeAktif.delete(id))
  }
}

function jalankanTick(): void {
  sapuUsageYatimBerkala()
  void prosesMergeAntrean().catch((e) => console.error('[animasi-worker] antre merge gagal:', e?.message || e))
  for (const batch of batchPerluDiproses()) {
    if (runsAktif.has(batch.id)) continue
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
  const buffers = await Promise.all(selesai.map((x) => ambilBufferInternal(x.final_url, 180_000)))
  // Mode/aspek dari input batch tersimpan: dracin memakai finishing 1080
  // yang sama dengan merge otomatis worker; animasi lama tetap gabungVideo.
  const batchRow = db.prepare('SELECT input_json FROM animasi_batch WHERE id = ?').get(batchId) as { input_json: string } | undefined
  const input = bacaInput({ input_json: batchRow?.input_json ?? '{}' } as BatchRow)
  const gabung = input.mode === 'dracin'
    ? await gabungVideoDracin(buffers, input.aspectRatio)
    : await gabungAnimasiDenganMusik(buffers, input)
  const mergedUrl = await simpanVideo(gabung, 'animasi-batch-merged', (cdnUrl, key) => {
    db.prepare("UPDATE animasi_batch SET merged_url = ? WHERE id = ? AND merged_url LIKE '%' || ?")
      .run(cdnUrl, batchId, key)
  })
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
