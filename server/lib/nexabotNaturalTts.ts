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
/** Tenggat total satu voice-over (submit antre lane + poll + unduh). */
export const TENGGAT_VO_NEXABOT_MS = 240_000

const tidur = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))

export interface DepsVoiceoverNexabot {
  submit?: (payload: Record<string, unknown>) => Promise<NexabotSubmitResult>
  status?: (jobId: string, accountId: string) => Promise<NexabotStatusResult>
  unduhSesi?: (jobId: string, accountId: string) => Promise<Buffer | null>
  unduhUrl?: (url: string) => Promise<Buffer>
  konversiWav?: (audio: Buffer) => Promise<Buffer>
  tidur?: (ms: number) => Promise<void>
  sekarang?: () => number
  tenggatMs?: number
  /** Dicatat pemanggil (usage upstream pool) begitu job TTS lahir. */
  onJobDibuat?: (accountId: string) => void
}

/** Penolakan submit yang aman dicoba ulang: lane sibuk / gangguan sesaat
 *  SEBELUM job dibuat. Submit ambigu tidak pernah diulang di sini. */
function submitBisaDiulang(submit: Extract<NexabotSubmitResult, { ok: false }>): boolean {
  if (submit.ambiguous === true) return false
  const pesan = String(submit.error || '').toLowerCase()
  return submit.code === 'MODEL_BUSY'
    || /ditolak mesin render|render.*ditolak|rate.?limit|429|sibuk|busy|temporarily|try again/i.test(pesan)
}

async function unduhSesiBawaan(jobId: string, accountId: string): Promise<Buffer | null> {
  const res = await fetchNexabotOmniDownloadSession(jobId, accountId, { timeoutMs: 45_000, attempts: 2 })
  if (!res) return null
  const buf = Buffer.from(await res.arrayBuffer())
  return buf.length ? buf : null
}

async function unduhUrlBawaan(url: string): Promise<Buffer> {
  const hasil = await fetchAman(url, { timeoutMs: 45_000, maksBytes: 32 * 1024 * 1024 })
  return hasil.buffer
}

/** Normalisasi audio apa pun (wav/mp3/m4a/ogg) ke WAV PCM mono 24 kHz. */
export async function konversiAudioKeWav(audio: Buffer): Promise<Buffer> {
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
    ], { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 })
    const wav = await fsp.readFile(keluar)
    if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF') {
      throw new Error('Voice-over NexaBot Natural TTS bukan audio valid')
    }
    return wav
  } catch (e: any) {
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
  const submit = deps.submit ?? submitNexabotOmniSession
  const status = deps.status ?? fetchNexabotOmniStatusSession
  const unduhSesi = deps.unduhSesi ?? unduhSesiBawaan
  const unduhUrl = deps.unduhUrl ?? unduhUrlBawaan
  const konversi = deps.konversiWav ?? konversiAudioKeWav
  const tidurFn = deps.tidur ?? tidur
  const sekarang = deps.sekarang ?? Date.now
  const tenggat = sekarang() + (deps.tenggatMs ?? TENGGAT_VO_NEXABOT_MS)
  const sisaMs = () => tenggat - sekarang()

  // Submit: lane pool bisa penuh oleh render scene lain — tunggu giliran
  // dalam tenggat, sama seperti submit scene. Payload persis kontrak
  // Natural TTS NexaBot: {mode:'tts', prompt, voice} (tanpa delivery/
  // language/speed — endpoint ini tidak menerimanya).
  let hasilSubmit = await submit({ mode: 'tts', prompt: bersih, voice: suara })
  while (hasilSubmit.ok === false && submitBisaDiulang(hasilSubmit)) {
    if (sisaMs() <= 0) {
      throw new Error('Voice-over NexaBot Natural TTS: semua jalur ARKX Nxbot sibuk terlalu lama — coba lagi nanti')
    }
    const jeda = hasilSubmit.code === 'MODEL_BUSY'
      ? Math.min(Math.max((hasilSubmit.retryAfterSeconds ?? 5) * 1000, 2_000), 5_000)
      : 3_000
    await tidurFn(Math.min(jeda, Math.max(0, sisaMs())))
    hasilSubmit = await submit({ mode: 'tts', prompt: bersih, voice: suara })
  }
  if (hasilSubmit.ok === false) {
    // Ambigu: job mungkin sudah lahir di pool tanpa id. Jangan submit
    // ulang (kredit pool dobel) dan jangan pura-pura sukses.
    throw new Error(hasilSubmit.ambiguous === true
      ? `Voice-over NexaBot Natural TTS: submit tidak jelas diterima upstream (${hasilSubmit.error}) — tekan Retry, jangan buat batch baru`
      : `Voice-over NexaBot Natural TTS gagal: ${hasilSubmit.error}`)
  }
  deps.onJobDibuat?.(hasilSubmit.accountId)

  // Job bisa langsung selesai di respons submit (completed + resultUrl).
  let resultUrl = hasilSubmit.completed ? String(hasilSubmit.resultUrl || '') : ''
  if (!hasilSubmit.completed) {
    let jedaPoll = 2_000
    while (true) {
      if (sisaMs() <= 0) {
        throw new Error('Voice-over NexaBot Natural TTS: timeout menunggu hasil — tekan Retry, saldo scene tidak dipotong lagi')
      }
      const st = await status(hasilSubmit.upstreamTaskId, hasilSubmit.accountId)
      if (st.state === 'success') {
        resultUrl = st.resultUrl || ''
        break
      }
      if (st.state === 'failed') {
        throw new Error(`Voice-over NexaBot Natural TTS gagal di upstream: ${st.error || 'job gagal'}`)
      }
      // processing/unknown: gangguan baca status sesaat bukan vonis gagal.
      await tidurFn(Math.min(jedaPoll, Math.max(0, sisaMs())))
      jedaPoll = Math.min(jedaPoll * 1.5, 8_000)
    }
  }

  // Unduh: endpoint sesi akun pembuat dulu, URL hasil sebagai cadangan.
  let audio: Buffer | null = null
  let sebabUnduh = ''
  try {
    audio = await unduhSesi(hasilSubmit.upstreamTaskId, hasilSubmit.accountId)
  } catch (e: any) {
    sebabUnduh = String(e?.message || e).slice(0, 160)
  }
  if (!audio?.length && /^https?:\/\//i.test(resultUrl)) {
    try {
      audio = await unduhUrl(resultUrl)
    } catch (e: any) {
      sebabUnduh = String(e?.message || e).slice(0, 160)
    }
  }
  if (!audio?.length) {
    throw new Error(`Voice-over NexaBot Natural TTS selesai tetapi audio gagal diunduh${sebabUnduh ? ` (${sebabUnduh})` : ''} — tekan Retry`)
  }
  return konversi(audio)
}
