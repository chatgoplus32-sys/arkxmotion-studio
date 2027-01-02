// ─── Voice-over Natural TTS bawaan NexaBot (server-side) ────────────────────
//
// Keputusan user 2027-01-02: voice-over ARKX Animasi (Narasi Bebas) TIDAK
// lagi memakai API Gemini. Script tetap Gemini, video tetap Omni NexaBot,
// dan suara narator memakai Natural TTS bawaan provider NexaBot yang sama
// dengan menu VoiceOver (job mode `tts`, payload persis {mode, prompt,
// voice} — lihat submitNexabotNaturalTtsResult di src/lib/nexabot.ts).
//
// Jalur server: submit lewat sesi cookie pool yang sama dengan render scene
// (submitNexabotOmniSession, paket Unlimited pool), poll status sesi, unduh
// hasil sesi, lalu normalisasi ke WAV mono 24 kHz supaya tempelSuaraVideo +
// timing subtitle (durasiWavDetik) bekerja apa pun format balikan upstream
// (wav/mp3/m4a). Browser member tidak dibebani dan tidak ada charge wallet
// tambahan: harga scene Rp150 sudah termasuk voice-over sejak jalur Gemini,
// biaya internalnya kini lane/kuota paket pool yang sama dengan videonya.
//
// Kegagalan TIDAK diam-diam balik ke Gemini TTS: error jelas dilempar ke
// pemanggil (worker: scene error, Retry finishing job video yang sama tanpa
// potong saldo baru; preview: pesan error ke UI).
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ARKX_API_NEXABOT_TTS_VOICES } from '../../shared/arkxApi.js'
import {
  fetchNexabotOmniDownloadSession,
  fetchNexabotOmniStatusSession,
  submitNexabotOmniSession,
  type NexabotStatusResult,
  type NexabotSubmitResult,
} from './arkxNexabot.js'
import { fetchAman } from './unduhAman.js'

const execFileAsync = promisify(execFile)

/** Daftar voice Natural TTS NexaBot (satu sumber: katalog ARKX API). */
export const NEXABOT_TTS_VOICES = ARKX_API_NEXABOT_TTS_VOICES
export const NEXABOT_TTS_VOICE_SET = new Set<string>(ARKX_API_NEXABOT_TTS_VOICES)
/** Batas teks per panggilan VO Animasi (scene maks 250 karakter di route). */
export const MAKS_KARAKTER_VO_NEXABOT = 2500
/** Tenggat total satu voice-over preview gratis (submit antre lane +
 *  poll + unduh). Voice-over scene berbayar TIDAK memakai cap longgar
 *  ini: worker meneruskan tenggatPadaMs = sisa budget finalisasi. */
export const TENGGAT_VO_NEXABOT_MS = 150_000
/** Cap upaya submit penolakan non-MODEL_BUSY yang bisa diulang
 *  (rate-limit/render ditolak sesaat): total 3x, bukan 240 detik/80
 *  putaran untuk penolakan yang nyaris permanen. MODEL_BUSY beda:
 *  antre lane sah, ditunggu sampai tenggat (cap putaran pengaman). */
export const MAKS_UPAYA_SUBMIT_TTS_NON_BUSY = 3
export const MAKS_PUTARAN_SUBMIT_TTS_BUSY = 90
/** Satu panggilan submit dibatasi: kandidat pool di dalam
 *  submitNexabotOmniSession bisa 180 detik/kandidat tanpa batas total
 *  dari sisi pemanggil. Lewat cap ini submit dianggap AMBIGU (job
 *  mungkin lahir tanpa id) — tidak diulang, tidak dobel kredit pool. */
export const MAKS_SUBMIT_TTS_MS = 60_000
/** Kapasitas TTS bersamaan global: maks 4 job TTS jalan, preview
 *  gratis maks 1 slot supaya submit scene berbayar selalu punya ruang
 *  dan didahulukan di antrean. Lane pool sendiri tetap latch upstream. */
export const MAKS_TTS_BERSAMAAN = 4
export const MAKS_TTS_PREVIEW_BERSAMAAN = 1

export type PrioritasTts = 'berbayar' | 'preview'

const tidur = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))

function galatAbortTts(): Error & { nonRetryable?: boolean } {
  const e = new Error('Voice-over NexaBot Natural TTS dibatalkan (deadline finalisasi habis)') as Error & { nonRetryable?: boolean }
  e.nonRetryable = true
  return e
}

async function tidurAbortable(
  ms: number,
  signal: AbortSignal | undefined,
  tidurFn: (ms: number) => Promise<void>,
): Promise<void> {
  if (signal?.aborted) throw galatAbortTts()
  if (!signal) return tidurFn(ms)
  await Promise.race([
    tidurFn(ms),
    new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(galatAbortTts()), { once: true })
    }),
  ])
  if (signal.aborted) throw galatAbortTts()
}

/**
 * Antre prioritas TTS: slot total berbatas, preview berbatas lebih
 * kecil, penunggu berbayar selalu dipilih sebelum preview. Abort/
 * tenggat membuang penunggu dari antrean (slot tidak bocor).
 */
export function buatAntrePrioritasTts(maksTotal: number, maksPreview: number): {
  ambil: (prioritas: PrioritasTts, signal?: AbortSignal) => Promise<() => void>
  aktif: () => number
  menunggu: () => number
} {
  let aktifTotal = 0
  let aktifPreview = 0
  interface Penunggu {
    prioritas: PrioritasTts
    resolve: (lepas: () => void) => void
    reject: (e: Error) => void
    signal?: AbortSignal
    onAbort?: () => void
  }
  const antre: Penunggu[] = []
  const bolehJalan = (prioritas: PrioritasTts): boolean =>
    aktifTotal < maksTotal && (prioritas === 'berbayar' || aktifPreview < maksPreview)
  const buatPelepas = (prioritas: PrioritasTts): (() => void) => {
    let sudah = false
    return () => {
      if (sudah) return
      sudah = true
      aktifTotal = Math.max(0, aktifTotal - 1)
      if (prioritas === 'preview') aktifPreview = Math.max(0, aktifPreview - 1)
      // Bangunkan penunggu: berbayar dulu (FIFO di kelasnya), lalu preview.
      for (;;) {
        const idxBerbayar = antre.findIndex((x) => x.prioritas === 'berbayar')
        const idx = idxBerbayar >= 0 ? idxBerbayar : antre.findIndex((x) => bolehJalan(x.prioritas))
        if (idx < 0 || !bolehJalan(antre[idx].prioritas)) break
        const [berikut] = antre.splice(idx, 1)
        if (berikut.signal && berikut.onAbort) berikut.signal.removeEventListener('abort', berikut.onAbort)
        aktifTotal += 1
        if (berikut.prioritas === 'preview') aktifPreview += 1
        berikut.resolve(buatPelepas(berikut.prioritas))
      }
    }
  }
  return {
    ambil: (prioritas, signal) => {
      if (signal?.aborted) return Promise.reject(galatAbortTts())
      // Berbayar tidak menyalip penunggu berbayar lain; preview tidak
      // menyalip siapa pun yang sedang menunggu slot yang bisa ia pakai.
      const adaPenungguBerbayar = antre.some((x) => x.prioritas === 'berbayar')
      if (bolehJalan(prioritas) && !adaPenungguBerbayar && (prioritas === 'berbayar' || antre.length === 0)) {
        aktifTotal += 1
        if (prioritas === 'preview') aktifPreview += 1
        return Promise.resolve(buatPelepas(prioritas))
      }
      return new Promise<() => void>((resolve, reject) => {
        const penunggu: Penunggu = { prioritas, resolve, reject, signal }
        if (signal) {
          penunggu.onAbort = () => {
            const idx = antre.indexOf(penunggu)
            if (idx >= 0) antre.splice(idx, 1)
            reject(galatAbortTts())
          }
          signal.addEventListener('abort', penunggu.onAbort, { once: true })
        }
        antre.push(penunggu)
      })
    },
    aktif: () => aktifTotal,
    menunggu: () => antre.length,
  }
}

const antreTtsGlobal = buatAntrePrioritasTts(MAKS_TTS_BERSAMAAN, MAKS_TTS_PREVIEW_BERSAMAAN)

export interface OpsiPanggilanTts {
  signal?: AbortSignal
  timeoutMs: number
}

export interface DepsVoiceoverNexabot {
  submit?: (payload: Record<string, unknown>, opsi?: OpsiPanggilanTts) => Promise<NexabotSubmitResult>
  status?: (jobId: string, accountId: string, opsi?: OpsiPanggilanTts) => Promise<NexabotStatusResult>
  unduhSesi?: (jobId: string, accountId: string, opsi?: OpsiPanggilanTts) => Promise<Buffer | null>
  unduhUrl?: (url: string, opsi?: OpsiPanggilanTts) => Promise<Buffer>
  konversiWav?: (audio: Buffer, opsi?: OpsiPanggilanTts) => Promise<Buffer>
  tidur?: (ms: number) => Promise<void>
  sekarang?: () => number
  tenggatMs?: number
  /** Tenggat absolut (sisa budget finalisasi worker). Mengalahkan tenggatMs. */
  tenggatPadaMs?: number
  /** Abort deadline finalisasi: menghentikan antre/submit/poll/unduh. */
  signal?: AbortSignal
  /** Scene berbayar didahulukan dari preview gratis. Default preview. */
  prioritas?: PrioritasTts
  /** Cap satu panggilan submit (tes bisa mengecilkan). */
  maksSubmitMs?: number
  /** Antre prioritas injeksi tes; default antre global proses. */
  antre?: ReturnType<typeof buatAntrePrioritasTts>
  /** Dicatat pemanggil (usage upstream pool) begitu job TTS lahir. */
  onJobDibuat?: (accountId: string) => void
  /**
   * Job/hasil TTS yang sudah tersimpan pemanggil (DB scene) dari
   * percobaan sebelumnya: poll/unduh job yang SAMA, tanpa submit baru
   * — retry finishing tidak membakar lane NexaBot lagi. Job yang
   * terbukti mati (status failed / hasil 404-410) melempar error
   * bertanda ttsJobMati supaya pemanggil membersihkan simpanan dan
   * percobaan berikutnya submit segar, bukan mengulang job mati.
   */
  jobTersimpan?: { jobId: string; accountId: string; resultUrl?: string }
  /** Dipanggil sinkron begitu job TTS lahir (simpan ke DB sebelum poll). */
  onJobTersimpan?: (job: { jobId: string; accountId: string; resultUrl: string }) => void
}

/** Error job TTS tersimpan yang terbukti mati di upstream. */
export function galatTtsJobMati(pesan: string): Error & { ttsJobMati: true } {
  const e = new Error(pesan) as Error & { ttsJobMati: true }
  e.ttsJobMati = true
  return e
}
export function apakahTtsJobMati(e: unknown): boolean {
  return !!(e as { ttsJobMati?: unknown } | null)?.ttsJobMati
}

/**
 * Cache preview voice per voice (teks contoh tetap per voice):
 * preview berulang voice yang sama tidak submit TTS baru. Panggilan
 * bersamaan voice yang sama berbagi satu janji (satu submit), hasil
 * gagal tidak di-cache, entri kedaluwarsa sesudah ttlMs. Kapasitas
 * dibatasi jumlah voice katalog. Cache hidup di memori proses —
 * restart mengosongkannya (preview berikutnya submit sekali lagi).
 */
export function buatCachePreviewVoice(ttlMs: number = 24 * 60 * 60 * 1000): {
  ambil: (voice: string, buat: () => Promise<Buffer>) => Promise<{ wav: Buffer; dariCache: boolean }>
  ukuran: () => number
} {
  const tersimpan = new Map<string, { wav: Buffer; padaMs: number }>()
  const berjalan = new Map<string, Promise<Buffer>>()
  return {
    ambil: async (voice, buat) => {
      const kunci = String(voice || '').trim()
      const ada = tersimpan.get(kunci)
      if (ada && Date.now() - ada.padaMs < ttlMs) return { wav: ada.wav, dariCache: true }
      if (ada) tersimpan.delete(kunci)
      const janjiAda = berjalan.get(kunci)
      if (janjiAda) return { wav: await janjiAda, dariCache: true }
      const janji = (async () => {
        const wav = await buat()
        if (tersimpan.size >= NEXABOT_TTS_VOICES.length) {
          const tertua = tersimpan.keys().next().value
          if (tertua !== undefined) tersimpan.delete(tertua)
        }
        tersimpan.set(kunci, { wav, padaMs: Date.now() })
        return wav
      })()
      berjalan.set(kunci, janji)
      try {
        return { wav: await janji, dariCache: false }
      } finally {
        berjalan.delete(kunci)
      }
    },
    ukuran: () => tersimpan.size,
  }
}

/** Penolakan submit yang aman dicoba ulang: lane sibuk / gangguan sesaat
 *  SEBELUM job dibuat. Submit ambigu tidak pernah diulang di sini. */
function submitBisaDiulang(submit: Extract<NexabotSubmitResult, { ok: false }>): boolean {
  if (submit.ambiguous === true) return false
  const pesan = String(submit.error || '').toLowerCase()
  return submit.code === 'MODEL_BUSY'
    || /ditolak mesin render|render.*ditolak|rate.?limit|429|sibuk|busy|temporarily|try again/i.test(pesan)
}

async function unduhSesiBawaan(jobId: string, accountId: string, opsi?: OpsiPanggilanTts): Promise<Buffer | null> {
  const res = await fetchNexabotOmniDownloadSession(jobId, accountId, { timeoutMs: Math.min(45_000, opsi?.timeoutMs ?? 45_000), attempts: 2 })
  if (!res) return null
  const buf = Buffer.from(await res.arrayBuffer())
  return buf.length ? buf : null
}

async function unduhUrlBawaan(url: string, opsi?: OpsiPanggilanTts): Promise<Buffer> {
  const hasil = await fetchAman(url, { timeoutMs: Math.min(45_000, opsi?.timeoutMs ?? 45_000), maksBytes: 32 * 1024 * 1024 })
  return hasil.buffer
}

/** Normalisasi audio apa pun (wav/mp3/m4a/ogg) ke WAV PCM mono 24 kHz. */
export async function konversiAudioKeWav(audio: Buffer, opsi: OpsiPanggilanTts = { timeoutMs: 60_000 }): Promise<Buffer> {
  if (!audio.length) throw new Error('Voice-over NexaBot Natural TTS kosong')
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'arkx-vo-nexabot-'))
  try {
    const masuk = path.join(dir, 'masuk')
    const keluar = path.join(dir, 'keluar.wav')
    await fsp.writeFile(masuk, audio)
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-protocol_whitelist', 'file,crypto,pipe', '-i', masuk,
      '-vn', '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', keluar,
    ], { timeout: Math.max(1, Math.min(60_000, opsi.timeoutMs)), killSignal: 'SIGKILL', signal: opsi.signal, maxBuffer: 4 * 1024 * 1024 })
    const wav = await fsp.readFile(keluar)
    if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF') {
      throw new Error('Voice-over NexaBot Natural TTS bukan audio valid')
    }
    return wav
  } catch (e: any) {
    if (opsi.signal?.aborted) throw galatAbortTts()
    if (/bukan audio valid|kosong/.test(String(e?.message || ''))) throw e
    throw new Error(`Voice-over NexaBot Natural TTS gagal dibaca sebagai audio (${String(e?.stderr || e?.message || e).slice(-200)})`)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

/**
 * Buat voice-over satu scene lewat Natural TTS NexaBot di pool server.
 * Mengembalikan WAV. Melempar error jelas bila gagal — tidak ada fallback
 * ke provider lain.
 *
 * Batas (audit kapasitas): antre prioritas global (berbayar > preview,
 * preview maks 1 bersamaan), tenggat total terikat tenggatPadaMs
 * pemanggil (sisa budget finalisasi) atau cap preview, satu submit
 * maks MAKS_SUBMIT_TTS_MS lalu ambigu, penolakan non-MODEL_BUSY maks
 * MAKS_UPAYA_SUBMIT_TTS_NON_BUSY upaya, MODEL_BUSY ditunggu sampai
 * tenggat, poll/unduh/konversi per panggilan berbatas sisa tenggat,
 * AbortSignal menghentikan antre/tidur/poll dan membunuh ffmpeg
 * konversi. Panggilan submit/status upstream yang sudah terlanjur
 * jalan tidak bisa ditarik dari sini (arkxNexabot belum menerima
 * signal) — hasilnya diabaikan sesudah abort/timeout dan submit
 * timeout diperlakukan ambigu supaya tidak submit ulang dobel.
 */
export async function buatVoiceoverNexabot(
  text: string,
  voice: string,
  deps: DepsVoiceoverNexabot = {},
): Promise<Buffer> {
  const bersih = String(text || '').trim().slice(0, MAKS_KARAKTER_VO_NEXABOT)
  if (!bersih) throw new Error('Voice-over NexaBot Natural TTS: teks kosong')
  const suara = String(voice || '').trim()
  if (!NEXABOT_TTS_VOICE_SET.has(suara)) {
    throw new Error(`Voice-over NexaBot Natural TTS: voice "${suara || '(kosong)'}" tidak dikenal — pilih salah satu dari ${NEXABOT_TTS_VOICES.join(', ')}`)
  }
  const submit = deps.submit ?? ((payload: Record<string, unknown>) => submitNexabotOmniSession(payload))
  const status = deps.status ?? fetchNexabotOmniStatusSession
  const unduhSesi = deps.unduhSesi ?? unduhSesiBawaan
  const unduhUrl = deps.unduhUrl ?? unduhUrlBawaan
  const konversi = deps.konversiWav ?? konversiAudioKeWav
  const tidurFn = deps.tidur ?? tidur
  const sekarang = deps.sekarang ?? Date.now
  const signal = deps.signal
  const tenggat = deps.tenggatPadaMs ?? (sekarang() + (deps.tenggatMs ?? TENGGAT_VO_NEXABOT_MS))
  const sisaMs = () => tenggat - sekarang()
  const cekBatal = (): void => { if (signal?.aborted) throw galatAbortTts() }

  // Race satu panggilan upstream dengan sisa tenggat + abort + cap
  // per panggilan. Timeout submit = ambigu (ditandai pemanggil).
  const panggilBerbatas = async <T>(
    fn: (opsi: OpsiPanggilanTts) => Promise<T>,
    capMs: number,
  ): Promise<T> => {
    cekBatal()
    const batasMs = Math.min(capMs, sisaMs())
    if (batasMs <= 0) throw new Error('Voice-over NexaBot Natural TTS: tenggat habis — coba lagi nanti')
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    try {
      return await Promise.race([
        fn({ signal, timeoutMs: batasMs }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`__tts_timeout_${batasMs}`)), batasMs)
          if (signal) {
            onAbort = () => reject(galatAbortTts())
            signal.addEventListener('abort', onAbort, { once: true })
          }
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
      if (signal && onAbort) signal.removeEventListener('abort', onAbort)
    }
  }

  const lepasAntre = await (deps.antre ?? antreTtsGlobal).ambil(deps.prioritas ?? 'preview', signal)
  try {
    // Submit: lane pool bisa penuh oleh render scene lain — tunggu
    // giliran dalam tenggat. Payload persis kontrak Natural TTS
    // NexaBot: {mode:'tts', prompt, voice}.
    let upayaNonBusy = 0
    let putaranBusy = 0
    // Resume job TTS tersimpan (retry finishing): poll/unduh job yang
    // sama, TANPA submit baru — lane NexaBot tidak dibakar lagi untuk
    // voice-over yang sudah pernah dibuat. resultUrl tersimpan berarti
    // job sudah selesai: langsung unduh.
    const simpanan = deps.jobTersimpan
    const dariSimpanan = !!(simpanan && (simpanan.jobId || simpanan.resultUrl))
    let hasilSubmit: NexabotSubmitResult = dariSimpanan
      ? {
          ok: true,
          upstreamTaskId: simpanan!.jobId || '',
          accountId: simpanan!.accountId || '',
          upstreamKind: 'job',
          completed: !!simpanan!.resultUrl,
          resultUrl: simpanan!.resultUrl || '',
        }
      : (undefined as unknown as NexabotSubmitResult)
    for (;;) {
      if (dariSimpanan) break
      try {
        hasilSubmit = await panggilBerbatas(
          (opsi) => submit({ mode: 'tts', prompt: bersih, voice: suara }, opsi),
          deps.maksSubmitMs ?? MAKS_SUBMIT_TTS_MS,
        )
      } catch (e: any) {
        if (String(e?.message || '').startsWith('__tts_timeout_')) {
          throw new Error('Voice-over NexaBot Natural TTS: submit tidak jelas diterima upstream (melewati batas satu submit) — tekan Retry, jangan buat batch baru')
        }
        throw e
      }
      if (hasilSubmit.ok === true) break
      if (!submitBisaDiulang(hasilSubmit)) break
      if (hasilSubmit.code === 'MODEL_BUSY') {
        putaranBusy += 1
        if (putaranBusy > MAKS_PUTARAN_SUBMIT_TTS_BUSY || sisaMs() <= 0) {
          throw new Error('Voice-over NexaBot Natural TTS: semua jalur ARKX Nxbot sibuk terlalu lama — coba lagi nanti')
        }
        const jeda = Math.min(Math.max((hasilSubmit.retryAfterSeconds ?? 5) * 1000, 2_000), 5_000)
        await tidurAbortable(Math.min(jeda, Math.max(0, sisaMs())), signal, tidurFn)
      } else {
        upayaNonBusy += 1
        if (upayaNonBusy >= MAKS_UPAYA_SUBMIT_TTS_NON_BUSY || sisaMs() <= 0) break
        await tidurAbortable(Math.min(3_000 * upayaNonBusy, Math.max(0, sisaMs())), signal, tidurFn)
      }
    }
    if (hasilSubmit.ok === false) {
      // Ambigu: job mungkin sudah lahir di pool tanpa id. Jangan submit
      // ulang (kredit pool dobel) dan jangan pura-pura sukses.
      throw new Error(hasilSubmit.ambiguous === true
        ? `Voice-over NexaBot Natural TTS: submit tidak jelas diterima upstream (${hasilSubmit.error}) — tekan Retry, jangan buat batch baru`
        : `Voice-over NexaBot Natural TTS gagal: ${hasilSubmit.error}`)
    }
    if (!dariSimpanan) {
      deps.onJobDibuat?.(hasilSubmit.accountId)
      // Simpan job SEBELUM poll/unduh (sinkron di pemanggil): crash/
      // gagal finishing sesudah titik ini me-resume job yang sama.
      deps.onJobTersimpan?.({
        jobId: hasilSubmit.upstreamTaskId || '',
        accountId: hasilSubmit.accountId || '',
        resultUrl: hasilSubmit.completed ? String(hasilSubmit.resultUrl || '') : '',
      })
    }

    // Job bisa langsung selesai di respons submit (completed + resultUrl).
    let resultUrl = hasilSubmit.completed ? String(hasilSubmit.resultUrl || '') : ''
    if (!hasilSubmit.completed) {
      let jedaPoll = 2_000
      while (true) {
        if (sisaMs() <= 0) {
          throw new Error('Voice-over NexaBot Natural TTS: timeout menunggu hasil — tekan Retry, saldo scene tidak dipotong lagi')
        }
        let st: NexabotStatusResult
        try {
          st = await panggilBerbatas(
            (opsi) => status(hasilSubmit.upstreamTaskId, hasilSubmit.accountId, opsi),
            30_000,
          )
        } catch (e: any) {
          if (signal?.aborted) throw galatAbortTts()
          if (!String(e?.message || '').startsWith('__tts_timeout_')) throw e
          st = { state: 'unknown', error: 'poll status melewati batas satu panggilan' }
        }
        if (st.state === 'success') {
          resultUrl = st.resultUrl || ''
          // Perbarui simpanan dengan URL hasil: retry berikutnya
          // langsung unduh tanpa poll/submit lagi.
          if (resultUrl) {
            deps.onJobTersimpan?.({ jobId: hasilSubmit.upstreamTaskId, accountId: hasilSubmit.accountId, resultUrl })
          }
          break
        }
        if (st.state === 'failed') {
          const pesan = `Voice-over NexaBot Natural TTS gagal di upstream: ${st.error || 'job gagal'}`
          // Job tersimpan yang gagal terminal tidak akan hidup lagi:
          // tandai mati supaya pemanggil membersihkan simpanan dan
          // retry berikutnya submit segar (bukan loop job mati).
          throw dariSimpanan ? galatTtsJobMati(pesan) : new Error(pesan)
        }
        // processing/unknown: gangguan baca status sesaat bukan vonis gagal.
        await tidurAbortable(Math.min(jedaPoll, Math.max(0, sisaMs())), signal, tidurFn)
        jedaPoll = Math.min(jedaPoll * 1.5, 8_000)
      }
    }

    // Unduh: endpoint sesi akun pembuat dulu, URL hasil sebagai cadangan.
    let audio: Buffer | null = null
    let sebabUnduh = ''
    // Completed sinkron tanpa job_id (2xx + download_url): tidak ada
    // job sesi untuk diunduh, langsung pakai URL hasil di bawah.
    if (hasilSubmit.upstreamTaskId) {
      try {
        audio = await panggilBerbatas(
          (opsi) => unduhSesi(hasilSubmit.upstreamTaskId, hasilSubmit.accountId, opsi),
          45_000,
        )
      } catch (e: any) {
        if (signal?.aborted) throw galatAbortTts()
        sebabUnduh = String(e?.message || e).slice(0, 160)
      }
    }
    if (!audio?.length && /^https?:\/\//i.test(resultUrl)) {
      try {
        audio = await panggilBerbatas((opsi) => unduhUrl(resultUrl, opsi), 45_000)
      } catch (e: any) {
        if (signal?.aborted) throw galatAbortTts()
        sebabUnduh = String(e?.message || e).slice(0, 160)
      }
    }
    if (!audio?.length) {
      const pesan = `Voice-over NexaBot Natural TTS selesai tetapi audio gagal diunduh${sebabUnduh ? ` (${sebabUnduh})` : ''} — tekan Retry`
      // Hasil tersimpan yang sudah 404/410 (kedaluwarsa ±30 menit)
      // tidak akan kembali: tandai mati, retry berikut submit segar.
      throw dariSimpanan && /HTTP (404|410)\b/.test(sebabUnduh) ? galatTtsJobMati(pesan) : new Error(pesan)
    }
    return await panggilBerbatas((opsi) => konversi(audio!, opsi), 60_000)
  } finally {
    lepasAntre()
  }
}
