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
//   - gagal SEBELUM job dibuat (submit ditolak/ambigu, lane tenggat) →
//     saldo scene direfund (autoRefundUsage, idempoten).
//   - job upstream menyatakan gagal → Nxbot sendiri mengembalikan kredit akun
//     server; wallet member ikut direfund.
//   - timeout/belum jelas SETELAH job dibuat → TIDAK direfund; scene ditandai
//     error "belum jelas" untuk rekonsiliasi admin (job bisa tetap jadi).
// STOP kooperatif: run 'stopping' → scene in-flight dibatalkan (refund bila
// belum ada job, atau ditandai belum jelas bila sudah), scene antre = stopped.
import db from '../db.js'
import { potongSaldoNexabotServer } from '../routes/nexabotWallet.js'
import { autoRefundUsage } from './autoRefund.js'
import {
  fetchNexabotOmniDownloadSession,
  fetchNexabotOmniStatusSession,
  nexabotOmniSessionAvailability,
  submitNexabotOmniSession,
  validateOmniFlashPayload,
} from './arkxNexabot.js'
import { serverCookieEligible } from './nexabotAccounts.js'
import { storeMedia, DISK_FILE_BASE } from './mediaStorage.js'
import { gabungVideo, tempelSuaraVideo } from './ffmpegServer.js'
import { ALLOWED_VOICES, DELIVERY, MAX_TEXT_CHARS, TTS_MODEL, mintaGeminiTts, wavDariJawabanTts } from './geminiTts.js'
import { recordStudioUsage, studioGeminiKey } from './studioAi.js'
import { buatAss } from './shortsWorker.js'
import { cleanVideoWatermark } from './watermarkCleaner.js'
import { isAdminUser } from './nexabotChargeTicket.js'
import { amankanPromptAwalDracin, catatanRetrySafetyDracin, ditolakSafetyFilterDracin, lembutkanPromptSafetyDracin, MAKS_RETRY_SAFETY_DRACIN, PESAN_SAFETY_FINAL_DRACIN } from '../../shared/dracinSafety.js'
import { fetchAman } from './unduhAman.js'

const APP_URL = (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')
const TICK_MS = 5_000
const POLL_MS = 8_000
const MAKS_POLL_MS = 20 * 60 * 1000
const POLL_GAGAL_MAKS = 12
const SUBMIT_TENGGAT_MS = 10 * 60 * 1000
const tidur = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))

/** Penolakan submit yang wajar dicoba ulang: mesin render menolak, sibuk,
 *  atau error jaringan sesaat. 'ambiguous' TIDAK boleh diulang di sini sebab
 *  job mungkin sudah terbentuk tanpa id — refund + gagal tetap jalurnya. */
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
  /** Drama Cina: konsistensi karakter selalu ditambahkan di prompt; tanpa TTS/subtitle. */
  mode?: 'animasi' | 'dracin'
}

interface BatchRow {
  id: number
  user_id: number
  status: string
  input_json: string
  merged_url: string
  error: string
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
}

const runsAktif = new Set<number>()
let schedulerStarted = false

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
    duration: Math.min(60, Math.max(5, Number(raw.duration) || 15)),
    mode: raw.mode === 'dracin' ? 'dracin' : 'animasi',
    mediaByScene: Array.isArray(raw.mediaByScene) ? raw.mediaByScene : undefined,
  }
}

function simpanScene(id: number, fields: Partial<Pick<SceneRow, 'status' | 'usage_id' | 'upstream_job_id' | 'upstream_account_id' | 'video_url' | 'final_url' | 'error'>>): void {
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

function simpanBatch(id: number, fields: Partial<Pick<BatchRow, 'status' | 'merged_url' | 'error'>>): void {
  const set: string[] = []
  const params: unknown[] = []
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue
    set.push(`${k} = ?`)
    params.push(v)
  }
  if (!set.length) return
  set.push('updated_at = CURRENT_TIMESTAMP')
  db.prepare(`UPDATE animasi_batch SET ${set.join(', ')} WHERE id = ?`).run(...params, id)
}

function batchBerhenti(id: number): boolean {
  const row = db.prepare('SELECT status FROM animasi_batch WHERE id = ?').get(id) as { status: string } | undefined
  return !row || row.status === 'stopping' || row.status === 'stopped'
}

function refund(usageId: number | null | undefined): void {
  if (usageId) autoRefundUsage('nexabot_usage', 'nexabot_balance', usageId)
}

/**
 * Klaim satu scene antre untuk diproses: queued → generating lewat UPDATE
 * bersyarat. Hanya pemenang klaim (changes = 1) yang boleh memproses;
 * worker/proses lain yang memindai antrean yang sama kalah dan melewati
 * scene ini, jadi tidak ada proses dobel (dobel potong/dobel submit).
 * Scene 'generating' berjob adalah resume restart dan tidak diklaim di
 * sini — ia dilanjutkan poll-nya oleh pemindai antrean.
 */
export function klaimSceneUntukProses(sceneId: number): boolean {
  const hasil = db.prepare(
    "UPDATE animasi_batch_scene SET status = 'generating', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued'",
  ).run(sceneId)
  return hasil.changes === 1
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
async function ambilBuffer(url: string): Promise<Buffer> {
  const hasil = await fetchAman(url, {
    maksBytes: MAKS_BUFFER_VIDEO_BYTES,
    timeoutMs: 60_000,
    appUrl: APP_URL,
  })
  return hasil.buffer
}

/** Voice-over Gemini untuk satu scene (mode narasi). */
async function buatVoiceover(userId: number, text: string, voice: string, delivery: string): Promise<Buffer> {
  const apiKey = studioGeminiKey()
  if (!apiKey) throw new Error('TTS belum dikonfigurasi admin (kunci Gemini AI Studio kosong)')
  const mulai = Date.now()
  const res = await cobaUlang(3, async () => {
    const r = await mintaGeminiTts(apiKey, { text: text.slice(0, MAX_TEXT_CHARS), voice, delivery })
    if (r.status === 429 || r.status === 503) throw new Error(`TTS sibuk (HTTP ${r.status})`)
    return r
  })
  recordStudioUsage(userId, TTS_MODEL, 'tts', res.status, Date.now() - mulai)
  if (!res.ok) throw new Error(`TTS gagal (HTTP ${res.status})`)
  const wav = wavDariJawabanTts(await res.json().catch(() => null))
  if (!wav) throw new Error('TTS tidak mengembalikan audio WAV')
  return wav
}

async function simpanVideo(buf: Buffer, prefix: string): Promise<string> {
  const stored = await storeMedia(buf, { ext: 'mp4', mimeType: 'video/mp4', prefix })
  return stored.cdnUrl || `${APP_URL}${DISK_FILE_BASE}/${stored.key}`
}

/** Selesaikan satu scene: submit (bila perlu) → poll → unduh → suara/ffmpeg → simpan. */
async function prosesScene(
  batch: BatchRow,
  scene: SceneRow,
  input: AnimasiInput,
  admin: boolean,
  opsi: { promptOverride?: string; upayaSafety?: number } = {},
): Promise<void> {
  const upayaSafety = opsi.upayaSafety ?? 0
  let usageId: number | null = scene.usage_id ?? null
  let jobId = scene.upstream_job_id || ''
  let accountId = scene.upstream_account_id || ''
  let sudahPunyaJob = !!jobId

  try {
    if (batchBerhenti(batch.id)) {
      if (sudahPunyaJob) {
        simpanScene(scene.id, { status: 'error', error: 'Dihentikan operator; job sudah dibuat di ARKX Nxbot sehingga saldo tidak direfund otomatis.' })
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
        const potong = potongSaldoNexabotServer(batch.user_id, adaMediaKarakter ? 'i2v' : 't2v', input.mode === 'dracin' ? 'dracin' : 'animasi')
        if (potong.ok === false) throw new Error(potong.error)
        usageId = potong.hasil.usageId
        simpanScene(scene.id, { usage_id: usageId })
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
      let prompt = opsi.promptOverride
        ?? (input.mode === 'dracin'
          ? amankanPromptAwalDracin(input.scenes[scene.idx]?.video_prompt ?? '')
          : input.scenes[scene.idx]?.video_prompt ?? '')
      if (adaMediaKarakter && input.mode === 'dracin' && !/REFERENCE IMAGES|Keep each character/i.test(prompt)) {
        prompt += '\n\nCONTINUITY LOCK: keep every character\'s face, hairstyle, body and outfit identical to their character-sheet reference image in every frame and every scene, unless the story explicitly plans a costume change. All characters are Indonesian. NO burned-in text, timecode, timestamp, name labels, lower thirds, HUD, fps counter, camera overlay or watermark anywhere in frame.'
      }
      const validasi = validateOmniFlashPayload({
        mode: adaMediaKarakter ? 'i2v' : 't2v',
        prompt,
        aspect_ratio: input.aspectRatio,
        resolution: 720,
        duration: input.duration,
        ...(adaMediaKarakter ? { media: mediaKarakter } : {}),
        ...(!adaMediaKarakter && input.model === 'omni_lama' ? { model: 'omni_lama' } : {}),
      })
      if (validasi.ok === false) {
        refund(usageId)
        throw new Error(validasi.error)
      }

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
        const cek = nexabotOmniSessionAvailability()
        if (cek.ok === false) await tidur(Math.min(Math.max((cek.retryAfterSeconds ?? 15) * 1000, 5_000), 60_000))
        else await tidur(5_000)
        if (batchBerhenti(batch.id)) {
          refund(usageId)
          simpanScene(scene.id, { status: 'stopped', error: 'Dihentikan operator; saldo direfund.' })
          return
        }
        submit = await submitNexabotOmniSession(validasi.payload)
      }
      if (submit.ok === false) {
        // Ambigu: job mungkin sudah terbentuk tanpa id; menahan uang lebih buruk.
        refund(usageId)
        throw new Error(`ARKX Nxbot: ${submit.error}`)
      }
      jobId = submit.upstreamTaskId
      accountId = submit.accountId
      simpanScene(scene.id, { upstream_job_id: jobId, upstream_account_id: accountId })
      sudahPunyaJob = true
    }

    // ── Poll (juga jalur resume setelah restart) ──
    const mulaiPoll = Date.now()
    let gagalBeruntun = 0
    let hasilUrl = ''
    while (true) {
      if (batchBerhenti(batch.id)) {
        simpanScene(scene.id, { status: 'error', error: 'Dihentikan operator; job sudah dibuat di ARKX Nxbot sehingga saldo tidak direfund otomatis.' })
        return
      }
      const st = await fetchNexabotOmniStatusSession(jobId, accountId)
      if (st.state === 'success') {
        hasilUrl = st.resultUrl
        break
      }
      if (st.state === 'failed') {
        refund(usageId)
        throw new Error(st.error || 'Render ARKX Nxbot gagal')
      }
      gagalBeruntun = st.state === 'unknown' ? gagalBeruntun + 1 : 0
      if (gagalBeruntun >= POLL_GAGAL_MAKS) {
        // Job mungkin tetap jadi: jangan refund, tandai untuk admin.
        simpanScene(scene.id, { status: 'error', error: `Status tidak bisa dibaca ${POLL_GAGAL_MAKS}× berturut-turut; job ${jobId} mungkin tetap selesai di ARKX Nxbot. Saldo belum direfund.` })
        return
      }
      if (Date.now() - mulaiPoll > MAKS_POLL_MS) {
        simpanScene(scene.id, { status: 'error', error: `Batas waktu pantau habis; job ${jobId} mungkin tetap selesai di ARKX Nxbot. Saldo belum direfund.` })
        return
      }
      await tidur(POLL_MS)
    }

    // ── Unduh hasil upstream ──
    let videoBuf: Buffer | null = null
    if (hasilUrl) {
      try { videoBuf = await ambilBuffer(hasilUrl) } catch { videoBuf = null }
    }
    if (!videoBuf) {
      const res = await fetchNexabotOmniDownloadSession(jobId, accountId)
      if (!res || !res.ok) {
        simpanScene(scene.id, { status: 'error', error: 'Hasil jadi tetapi gagal diunduh dari ARKX Nxbot. Saldo belum direfund — coba Retry.' })
        return
      }
      videoBuf = Buffer.from(await res.arrayBuffer())
    }

    // ── Bersihkan watermark upstream (pola Affiliate Automation) ──
    // Hasil mentah dari ARKX Nxbot berwatermark — tanpa langkah ini tombol
    // Unduh per scene menyerahkan video berwatermark. Gagal bersih BUKAN
    // gagal scene: video sudah dibayar, simpan apa adanya.
    try {
      const bersih = await cleanVideoWatermark(videoBuf)
      videoBuf = bersih.buffer
    } catch { /* simpan video asli */ }

    // ── Suara, subtitle, musik (ffmpeg server) ──
    // Drama Cina: audio bawaan model dipertahankan (dialog + lip sync dari
    // model) — tidak ada TTS/subtitle/tempel audio.
    let akhirBuf = videoBuf
    if (input.mode !== 'dracin' && input.useFixedVoice && input.scenes[scene.idx]?.voiceover) {
      const wav = await buatVoiceover(batch.user_id, input.scenes[scene.idx].voiceover, input.voice, input.delivery)
      let assText: string | undefined
      if (input.subtitle && input.subStyle !== 'none') {
        assText = buatAss(
          [{ narration: input.scenes[scene.idx].voiceover, seconds: input.duration }],
          input.subStyle,
          input.subPosition,
        )
      }
      let music: Buffer | undefined
      if (input.musicUrl) {
        music = await ambilBuffer(input.musicUrl).catch(() => undefined)
      }
      akhirBuf = await tempelSuaraVideo(videoBuf, wav, { assText, music, musicVolume: input.musicVolume })
    }

    const finalUrl = await simpanVideo(akhirBuf, 'animasi-batch')
    simpanScene(scene.id, { status: 'done', video_url: hasilUrl, final_url: finalUrl, error: '' })
  } catch (e: any) {
    const pesanMentah = String(e?.message || e || 'Gagal membuat video')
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
    if (input.mode === 'dracin' && ditolakSafetyFilterDracin(pesanMentah) && upayaSafety < MAKS_RETRY_SAFETY_DRACIN && !batchBerhenti(batch.id)) {
      const promptAsli = opsi.promptOverride ?? amankanPromptAwalDracin(input.scenes[scene.idx]?.video_prompt ?? '')
      simpanScene(scene.id, { status: 'generating', usage_id: null, upstream_job_id: '', upstream_account_id: '', error: catatanRetrySafetyDracin(upayaSafety + 1) })
      await prosesScene(
        batch,
        { ...scene, usage_id: null, upstream_job_id: '', upstream_account_id: '' },
        input,
        admin,
        { promptOverride: lembutkanPromptSafetyDracin(promptAsli, (upayaSafety + 1) as 1 | 2 | 3 | 4 | 5), upayaSafety: upayaSafety + 1 },
      )
      return
    }
    const pesan = input.mode === 'dracin' && ditolakSafetyFilterDracin(pesanMentah)
      ? PESAN_SAFETY_FINAL_DRACIN
      : pesanMentah.slice(0, 400)
    simpanScene(scene.id, { status: 'error', error: pesan })
  }
}

/** Proses satu batch sampai selesai (semua scene + gabung). */
async function prosesBatch(batch: BatchRow): Promise<void> {
  const input = bacaInput(batch)
  const admin = isAdminUser(batch.user_id)
  if (batch.status === 'queued') simpanBatch(batch.id, { status: 'running' })

  const konkurensi = Math.max(1, Math.min(3, input.scenes.length || 1))
  const jalankanScene = async (scene: SceneRow) => {
    if (batchBerhenti(batch.id)) return
    // Klaim sungguhan sebelum proses: scene antre hanya dimenangkan satu
    // pemroses. Scene generating (resume berjob/berusage) lanjut seperti
    // sebelumnya tanpa klaim ulang.
    if (scene.status === 'queued' && !klaimSceneUntukProses(scene.id)) return
    if (scene.status === 'generating' && !scene.upstream_job_id && !scene.usage_id) {
      // Sisa restart tanpa jejak job: tidak bisa dilacak → gagal (tanpa refund,
      // karena tidak ada usage yang tercatat untuk direfund di sini).
      simpanScene(scene.id, { status: 'error', error: 'Job sebelumnya tidak bisa dilacak setelah restart. Silakan Retry scene ini.' })
      return
    }
    await prosesScene(batch, scene, input, admin)
  }

  // Pindai ulang antrean: scene gagal yang diantrekan ulang SAAT batch
  // masih berjalan (tombol "Ulangi Scene Gagal" untuk scene lain) harus
  // ikut diproses run ini, bukan yatim setelah batch ditandai failed.
  while (true) {
    const antrean = db.prepare("SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND status IN ('queued','generating') ORDER BY idx").all(batch.id) as SceneRow[]
    if (antrean.length === 0) break
    const pekerja = async () => {
      while (antrean.length > 0) {
        const scene = antrean.shift() as SceneRow
        await jalankanScene(scene)
      }
    }
    await Promise.all(Array.from({ length: Math.min(konkurensi, antrean.length || 1) }, pekerja))
    if (batchBerhenti(batch.id)) break
  }

  if (batchBerhenti(batch.id)) {
    tandaiSceneAntreStopped(batch.id)
    simpanBatch(batch.id, { status: 'stopped' })
    return
  }

  const semua = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(batch.id) as SceneRow[]
  const selesai = semua.filter((x) => x.status === 'done' && x.final_url)
  if (selesai.length !== semua.length) {
    const gagal = semua.filter((x) => x.status === 'error').length
    simpanBatch(batch.id, { status: 'failed', error: `${selesai.length}/${semua.length} scene berhasil${gagal ? `, ${gagal} gagal` : ''}. Ulangi scene yang gagal atau gabungkan yang jadi.` })
    return
  }

  try {
    const buffers: Buffer[] = []
    for (const x of semua) buffers.push(await ambilBuffer(x.final_url))
    const gabung = buffers.length > 1 ? await gabungVideo(buffers) : buffers[0]
    const mergedUrl = await simpanVideo(gabung, 'animasi-batch-merged')
    simpanBatch(batch.id, { status: 'done', merged_url: mergedUrl, error: '' })
  } catch (e: any) {
    simpanBatch(batch.id, { status: 'failed', error: `Scene berhasil tetapi gagal digabung: ${String(e?.message || e).slice(0, 300)}` })
  }
}

function jalankanTick(): void {
  const rows = db.prepare("SELECT * FROM animasi_batch WHERE status IN ('queued','running','stopping') ORDER BY id LIMIT 10").all() as BatchRow[]
  for (const batch of rows) {
    if (runsAktif.has(batch.id)) continue
    runsAktif.add(batch.id)
    prosesBatch(batch)
      .catch((e) => {
        console.error('[animasi-worker] batch gagal:', e?.message || e)
        simpanBatch(batch.id, { status: 'failed', error: String(e?.message || e).slice(0, 300) })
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
  const selesai = semua.filter((x) => x.status === 'done' && x.final_url)
  if (selesai.length < 2) throw new Error('Minimal 2 scene selesai untuk digabung')
  const buffers: Buffer[] = []
  for (const x of selesai) buffers.push(await ambilBuffer(x.final_url))
  const gabung = await gabungVideo(buffers)
  const mergedUrl = await simpanVideo(gabung, 'animasi-batch-merged')
  db.prepare("UPDATE animasi_batch SET merged_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(mergedUrl, batchId)
  return mergedUrl
}

/** Picu pemrosesan segera setelah batch dibuat/di-retry. */
export function kickAnimasiBatch(): void {
  setTimeout(() => jalankanTick(), 50).unref()
}
