// ─── ARKX Shorts Studio: worker API resmi YT Short ARKX Nxbot ─────────────
// Satu "short" dibuat PENUH oleh API resmi Nxbot (POST /api/v1/yt-short):
// script AI/suai member -> voice-over -> gambar per scene -> musik ducking ->
// Ken Burns + transisi + subtitle teranimasi -> render MP4 9:16.
// Worker di sini hanya mengorkestrasi: submit (kandidat API key pool server),
// poll progres, unduh hasil, BERSIHKAN watermark (jalur yang sama dengan
// bulk Affiliate Automation), simpan permanen, tandai done. Server restart
// di tengah jalan bisa dilanjutkan dari upstream_job_id yang tersimpan —
// bukan gagal+refund membabi-buta. Gagal total: status failed, saldo member
// direfund lewat autoRefundUsage, pemilik diberi notifikasi.
// (Pipeline lama — script Gemini + TTS/gambar per scene + rakit ffmpeg
// sendiri — digantikan API resmi ini sejak fitur dihidupkan kembali.)
import db from '../db.js'
import { alertGenerateBerhasil } from './alerts.js'
import {
  acquireNexabotSubmitSlot,
  fetchNexabotUpstream,
  markNexabotJobFinished,
  markNexabotJobRunning,
  markNexabotLaneCooldown,
  nexabotSubmitLaneKey,
  touchNexabotJob,
} from '../../shared/nexabotProxy.js'
import { serverAccounts, type ServerAccount } from './nexabotAccounts.js'
import { getNexabotSubmitQueueConfig } from './nexabotQueueSettings.js'
import {
  cooldownLane,
  ensureLaneRunning,
  finishLaneByJobId,
  holdLaneUnknown,
  laneBusyDb,
  laneLeaseMsForAction,
  markLaneRunning,
  releaseLane,
  startLaneHeartbeat,
  tryClaimLane,
  type LaneClaim,
} from './nexabotLaneClaim.js'
import { storeMedia, DISK_FILE_BASE } from './mediaStorage.js'
import { autoRefundUsage } from './autoRefund.js'
import { createNotification } from './notifications.js'
import { SHORTS_DEFAULT_VOICE_ID } from '../../shared/shortsVoices.js'

const tidur = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))
const APP_URL = (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')
const NEXABOT_BASE = () => (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')
const POLL_INTERVAL_MS = 8_000
const MAKS_POLL_MS = 20 * 60 * 1000
/** Poll status yang gagal berurutan sebelum job divonis gagal. Satu poll
 *  gagal sesaat (restart deploy, jaringan upstream putus sebentar) TIDAK
 *  boleh mematikan job yang di upstream-nya sedang/ sudah berhasil. */
const POLL_GAGAL_MAKS = 12
const STATUS_SELESAI = new Set(['done', 'completed', 'success', 'finished', 'complete', 'succeeded', 'ready'])
const STATUS_GAGAL = new Set(['failed', 'error', 'cancelled', 'canceled'])
const MAKS_TUNGGU_SUBMIT_MS = 10 * 60 * 1000
const MAKS_HASIL_BYTES = 200 * 1024 * 1024

export interface ShortsInput {
  topic: string
  seconds: number
  voiceId: string
  language: string
  tone: string
  /** 'topic' = AI menulis; 'script' = pakai script member sendiri. */
  source?: 'topic' | 'script'
  scriptText?: string
  /** Jumlah gambar/scene (3-15). */
  scenes?: number
  imageStyle?: string
  orientation?: 'portrait' | 'landscape'
  subColor?: string
  musicVolume?: number
  /** Kecepatan voice 0,8-1,25. */
  voiceSpeed?: number
  /** karaoke|bold|box|neon|classic|none */
  subStyle?: string
  /** top|middle|bottom */
  subPosition?: string
  motion?: string
  quality?: number
  /** 'auto' atau gaya musik; 'none' = tanpa musik. */
  music?: string
  /** Value persis dari picker Nxbot; 'cut' lama masih diterima sebagai 'none'. */
  transition?: string
  /** Diabaikan sejak API resmi (selalu gambar per scene + gerakan). */
  visual?: 'image' | 'video'
}
interface Scene { narration: string; imagePrompt: string }
interface Script { title: string; hook: string; scenes: Scene[]; caption: string; hashtags: string; renderedSeconds?: number }

interface JobRow {
  id: number
  user_id: number
  status: string
  input_json: string
  script_json: string
  result_url: string
  usage_id: number | null
  upstream_job_id?: string
  upstream_account_id?: string
}

/** Jumlah scene dari durasi — sama dengan dashboard Nxbot:
 *  15 dtk = 4, 30 dtk = 7, 45 dtk = 10, 60 dtk = 13 gambar. */
export function jumlahScene(seconds: number): number {
  switch (Number(seconds)) {
    case 15: return 4
    case 30: return 7
    case 45: return 10
    case 60: return 13
    default: return 7
  }
}

/** Batas kata narasi untuk durasi (1,8 kata/detik, sama seperti affiliate). */
export function maksKataShorts(seconds: number): number {
  return Math.round(1.8 * (Number(seconds) || 30))
}

/** Format waktu ASS: H:MM:SS.cc (dipertahankan untuk kompatibilitas ekspor). */
function assTime(t: number): string {
  const cs = Math.max(0, Math.round(t * 100))
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), sec = Math.floor((cs % 6000) / 100), c = cs % 100
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(c).padStart(2, '0')}`
}

/** Bersihkan teks untuk ASS (tag override `{}` dan baris baru). */
function assEscape(text: string): string {
  return text.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
}

/**
 * Subtitle ASS dengan sinkronisasi per kata (karaoke) — dipertahankan sebagai
 * helper ekspor; render utama kini dilakukan API YT Short Nxbot.
 */
export function buatAss(
  scenes: { narration: string; seconds: number }[],
  style = 'karaoke',
  position = 'bottom',
  opts: { aspectRatio?: string; subColor?: string } = {},
): string {
  if (style === 'none') return ''
  const align = position === 'top' ? 8 : position === 'middle' ? 5 : 2
  const marginV = position === 'top' ? 64 : position === 'middle' ? 0 : 56
  // Warna ASS = &HAABBGGRR. Kuning #FACC15 -> &H0015CCFA.
  const preset: Record<string, { size: number; bold: number; primary: string; secondary: string; outline: number; shadow: number; border: number; back: string }> = {
    karaoke: { size: 34, bold: 1, primary: '&H0015CCFA', secondary: '&H00FFFFFF', outline: 2, shadow: 1, border: 1, back: '&H80000000' },
    bold: { size: 40, bold: 1, primary: '&H00FFFFFF', secondary: '&H00FFFFFF', outline: 3, shadow: 2, border: 1, back: '&H80000000' },
    box: { size: 34, bold: 1, primary: '&H00FFFFFF', secondary: '&H00FFFFFF', outline: 0, shadow: 0, border: 3, back: '&HA0000000' },
    neon: { size: 36, bold: 1, primary: '&H00FFFF00', secondary: '&H00FFFF00', outline: 3, shadow: 3, border: 1, back: '&H80000000' },
    classic: { size: 26, bold: 0, primary: '&H00FFFFFF', secondary: '&H00FFFFFF', outline: 2, shadow: 1, border: 1, back: '&H80000000' },
  }
  const st = { ...(preset[style] || preset.karaoke) }
  // Warna pilihan user (#RRGGBB -> ASS &H00BBGGRR) menimpa warna utama preset.
  const warna = /^#([0-9a-f]{6})$/i.exec(String(opts.subColor || ''))
  if (warna) {
    const hex = warna[1]
    st.primary = `&H00${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`.toUpperCase()
  }
  // Kanvas mengikuti rasio video: 16:9 landscape, selain itu portrait.
  const landscape = opts.aspectRatio === '16:9'
  const playResX = landscape ? 1280 : 720
  const playResY = landscape ? 720 : 1280
  const header = [
    '[Script Info]', 'ScriptType: v4.00+', 'WrapStyle: 1', 'ScaledBorderAndShadow: yes', `PlayResX: ${playResX}`, `PlayResY: ${playResY}`, '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,DejaVu Sans,${st.size},${st.primary},${st.secondary},&H00000000,${st.back},${st.bold},0,0,0,100,100,0,0,${st.border},${st.outline},${st.shadow},${align},24,24,${marginV},1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  let t = 0
  for (const sc of scenes) {
    const kata = assEscape(sc.narration).split(' ').filter(Boolean)
    const grup: string[][] = []
    for (let i = 0; i < kata.length; i += 3) grup.push(kata.slice(i, i + 3))
    const per = grup.length ? sc.seconds / grup.length : sc.seconds
    for (const g of grup) {
      const total = g.reduce((n, w) => n + w.length + 1, 0)
      let teks = ''
      for (const w of g) {
        const cs = Math.max(1, Math.round((per * 100 * (w.length + 1)) / total))
        teks += `{\\k${cs}}${w} `
      }
      header.push(`Dialogue: 0,${assTime(t)},${assTime(t + per)},Default,,0,0,0,,${teks.trim()}`)
      t += per
    }
  }
  return header.join('\n') + '\n'
}

// ── Pemetaan input UI -> payload API YT Short ───────────────────────────────
const BAHASA_API: Record<string, string> = {
  indonesia: 'id', id: 'id', english: 'en', en: 'en', melayu: 'ms', malay: 'ms', ms: 'ms',
  es: 'es', spanish: 'es', pt: 'pt', portuguese: 'pt', fr: 'fr', french: 'fr', de: 'de', german: 'de', hi: 'hi', hindi: 'hi', ar: 'ar', arabic: 'ar', ja: 'ja', japanese: 'ja', ko: 'ko', korean: 'ko',
}
const TONE_API: Record<string, string> = {
  fakta: 'facts', facts: 'facts', cerita: 'story', story: 'story',
  misteri: 'mystery', mystery: 'mystery', horor: 'mystery',
  motivasi: 'motivation', motivation: 'motivation', edukasi: 'education', education: 'education',
  berita: 'news', news: 'news', lucu: 'funny', funny: 'funny',
}
const MUSIC_API: Record<string, string> = {
  auto: 'auto', epic: 'epic', lofi: 'lofi', pop: 'upbeat', upbeat: 'upbeat',
  dark: 'suspense', suspense: 'suspense', piano: 'piano', corporate: 'corporate', none: 'none',
}
/** Opsi Editing dari dashboard Nxbot yt-short-generator (dibaca dari bundle
 *  resmi 13 Des 2026). Value harus persis diteruskan ke API — jangan ditebak
 *  atau dipetakan ke 'auto'/'smooth' lagi. */
export const SHORTS_LANGUAGE_API = new Set(Object.keys(BAHASA_API))
export const SHORTS_TONE_API = new Set(Object.keys(TONE_API))
export const SHORTS_MUSIC_API = new Set(Object.keys(MUSIC_API))
const IMAGE_STYLE_API = new Set(['auto', 'cinematic', 'documentary', 'anime', '3d', 'comic', 'watercolor', 'neon', 'flat', 'history'])
export const SHORTS_IMAGE_STYLE_API = IMAGE_STYLE_API
export const SHORTS_MOTION_API = new Set([
  'auto', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'none',
  'parallax_auto', 'parallax_orbit', 'parallax_horizontal', 'parallax_vertical',
  'parallax_sway', 'parallax_zoom', 'parallax_dolly',
])
export const SHORTS_TRANSITION_API = new Set([
  'mix', 'fade', 'slide', 'zoom', 'wipe', 'circle', 'smooth', 'glitch', 'none',
])
export const SHORTS_ORIENTATION_API = new Set(['portrait', 'landscape'])
export const SHORTS_SUB_COLORS = ['#FFD400', '#39FF14', '#00E5FF', '#FF3B6B', '#FFFFFF', '#FF8A00'] as const

export function payloadYtShort(input: ShortsInput & { scenes: number }): Record<string, unknown> {
  const source = input.source === 'script' ? 'script' : 'topic'
  const language = BAHASA_API[String(input.language || '').toLowerCase()] || 'id'
  const imageStyle = IMAGE_STYLE_API.has(String(input.imageStyle || '')) ? String(input.imageStyle) : 'auto'
  const payload: Record<string, unknown> = {
    prompt: source === 'script' ? (input.scriptText || '') : (input.topic || ''),
    source,
    language,
    seconds: [15, 30, 45, 60].includes(Number(input.seconds)) ? Number(input.seconds) : 45,
    scenes: Math.min(15, Math.max(3, Math.floor(Number(input.scenes)) || jumlahScene(input.seconds))),
    tone: TONE_API[String(input.tone || '').toLowerCase()] || 'facts',
    image_style: imageStyle,
    voice_speed: Math.min(1.25, Math.max(0.8, Number(input.voiceSpeed) || 1)),
    subtitle_style: ['karaoke', 'bold', 'box', 'neon', 'classic', 'none'].includes(String(input.subStyle))
      ? String(input.subStyle) : 'karaoke',
    subtitle_position: ['top', 'middle', 'bottom'].includes(String(input.subPosition))
      ? String(input.subPosition) : 'bottom',
    motion: SHORTS_MOTION_API.has(String(input.motion || '')) ? String(input.motion) : 'auto',
    // Kompatibilitas job lama: 'cut' → 'none', 'smooth' tetap, sisanya dari picker baru.
    transition: String(input.transition) === 'cut' ? 'none'
      : SHORTS_TRANSITION_API.has(String(input.transition || '')) ? String(input.transition) : 'mix',
    orientation: SHORTS_ORIENTATION_API.has(String(input.orientation || '')) ? String(input.orientation) : 'portrait',
    subtitle_color: SHORTS_SUB_COLORS.includes(String(input.subColor || '') as any) ? String(input.subColor) : '#FFD400',
    music_volume: Math.min(0.4, Math.max(0.05, Number(input.musicVolume) || 0.16)),
    music: MUSIC_API[String(input.music || 'auto').toLowerCase()] || 'auto',
    resolution: Number(input.quality) === 1080 ? 1080 : 720,
  }
  // Voice kosong -> default bawaan Nexabot (Achernar), bukan tanpa voice.
  payload.voice_id = input.voiceId || SHORTS_DEFAULT_VOICE_ID
  return payload
}

/** Persentase progres dari status + teks tahap upstream (untuk UI kita). */
export function progressDariStatusYtShort(status: string, progressText: string): number {
  const s = String(status || '').toLowerCase()
  const t = String(progressText || '').toLowerCase()
  if (s === 'done' || s === 'completed' || s === 'success') return 100
  if (s === 'queued' || s === 'pending') return 5
  if (t.includes('render') || t.includes('editing')) return 85
  const frac = /(\d+)\s*\/\s*(\d+)/.exec(t)
  if ((t.includes('voice') || t.includes('image') || t.includes('music')) && frac) {
    const total = Number(frac[2])
    const now = Number(frac[1])
    if (total > 0) return Math.min(80, 30 + Math.round(50 * (now / total)))
  }
  if (t.includes('voice') || t.includes('music') || t.includes('image')) return 50
  if (t.includes('script')) return 20
  return 40
}

function setJob(id: number, patch: {
  stage?: string; progress?: number; script_json?: string; result_url?: string
  error?: string; status?: string; upstream_job_id?: string; upstream_account_id?: string
}): void {
  const sets: string[] = []
  const args: unknown[] = []
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    sets.push(`${k} = ?`)
    args.push(v)
  }
  sets.push('updated_at = CURRENT_TIMESTAMP')
  db.prepare(`UPDATE shorts_job SET ${sets.join(', ')} WHERE id = ?`).run(...args, id)
}

function scriptInput(row: JobRow): ShortsInput & { scenes: number } {
  const raw = JSON.parse(row.input_json || '{}') as Partial<ShortsInput>
  const seconds = [15, 30, 45, 60].includes(Number(raw.seconds)) ? Number(raw.seconds) : 30
  const style = String(raw.subStyle || 'karaoke')
  return {
    topic: String(raw.topic || ''),
    seconds,
    voiceId: String(raw.voiceId || ''),
    language: String(raw.language || 'Indonesia'),
    tone: String(raw.tone || 'edukasi'),
    source: raw.source === 'script' ? 'script' : 'topic',
    scriptText: String(raw.scriptText || '').slice(0, 1100),
    scenes: Math.min(15, Math.max(3, Math.floor(Number(raw.scenes)) || jumlahScene(seconds))),
    imageStyle: String(raw.imageStyle || 'auto'),
    voiceSpeed: Math.min(1.25, Math.max(0.8, Number(raw.voiceSpeed) || 1)),
    subStyle: ['karaoke', 'bold', 'box', 'neon', 'classic', 'none'].includes(style) ? style : 'karaoke',
    subPosition: ['top', 'middle', 'bottom'].includes(String(raw.subPosition)) ? String(raw.subPosition) : 'bottom',
    motion: SHORTS_MOTION_API.has(String(raw.motion || '')) ? String(raw.motion) : 'auto',
    quality: Number(raw.quality) === 1080 ? 1080 : 720,
    music: String(raw.music || 'auto').slice(0, 40),
    orientation: SHORTS_ORIENTATION_API.has(String(raw.orientation || '')) ? String(raw.orientation) as 'portrait' | 'landscape' : 'portrait',
    subColor: SHORTS_SUB_COLORS.includes(String(raw.subColor || '') as any) ? String(raw.subColor) : '#FFD400',
    musicVolume: Math.min(0.4, Math.max(0.05, Number(raw.musicVolume) || 0.16)),
    transition: String(raw.transition) === 'cut' ? 'cut'
      : SHORTS_TRANSITION_API.has(String(raw.transition || '')) ? String(raw.transition) : 'mix',
    visual: raw.visual === 'video' ? 'video' : 'image',
  }
}

function notifikasi(userId: number, ok: boolean, message: string, link: string): void {
  try {
    createNotification({
      userId,
      type: ok ? 'success' : 'error',
      title: ok ? 'Shorts selesai' : 'Shorts gagal',
      message,
      link,
    })
  } catch { /* notifikasi tidak boleh menggagalkan worker */ }
}

// ── Klien API YT Short (kandidat API key pool server, lane-aware) ───────────
interface Kandidat { account: ServerAccount; apiKey: string; laneKey: string }

/** Penunjuk round-robin Shorts: submit mulai dari akun berikutnya. */
let penunjukRotasiShorts = 0

function kandidatApiKey(): Kandidat[] {
  const akun = serverAccounts().filter((a) => !!a.apiKey)
  const terputar = akun.length > 1
    ? akun.map((_, i) => akun[(penunjukRotasiShorts + i) % akun.length])
    : akun
  if (akun.length > 1) penunjukRotasiShorts = (penunjukRotasiShorts + 1) % akun.length
  return terputar
    .map((a) => ({
      account: a,
      apiKey: a.apiKey!,
      laneKey: nexabotSubmitLaneKey({ kind: 'api-key', source: 'master', secret: a.apiKey! }),
    }))
}

function urutKandidat(daftar: Kandidat[], accountId?: string): Kandidat[] {
  if (!accountId) return daftar
  const own = daftar.filter((k) => k.account.id === accountId)
  return own.length ? [...own, ...daftar.filter((k) => k.account.id !== accountId)] : daftar
}

async function submitYtShort(
  payload: Record<string, unknown>,
  onBusy?: () => void,
): Promise<{ jobId: string; kandidat: Kandidat }> {
  const tenggat = Date.now() + MAKS_TUNGGU_SUBMIT_MS
  for (;;) {
    const daftar = kandidatApiKey()
    if (daftar.length === 0) {
      throw new Error('Kunci API ARKX Nxbot server belum diatur admin — Shorts tidak bisa dibuat')
    }
    let sibuk = false
    let kreditHabis = false
    let authDitolak = false
    for (const kandidat of daftar) {
      const kredensial = { kind: 'api-key', secret: kandidat.apiKey }
      if (laneBusyDb(kredensial).busy) { sibuk = true; continue }
      const slot = await acquireNexabotSubmitSlot(kandidat.laneKey, getNexabotSubmitQueueConfig())
      if (!slot) { sibuk = true; continue }
      // Klaim lane DB atomik sebelum submit (arbiter antar-proses melawan
      // relay/orchestrator/Animasi di kredensial yang sama).
      const leaseMs = laneLeaseMsForAction('submit')
      let klaim: LaneClaim | null = null
      let klaimBeres = false
      let stopHeartbeat: (() => void) | null = null
      try {
        let hasilKlaim
        try {
          hasilKlaim = tryClaimLane(kredensial, { ownerKind: 'shorts', leaseMs })
        } catch {
          hasilKlaim = { ok: false as const }
        }
        if (!hasilKlaim.ok) { sibuk = true; continue }
        klaim = hasilKlaim.claim
        stopHeartbeat = startLaneHeartbeat(klaim, leaseMs)
        const { response } = await fetchNexabotUpstream(`${NEXABOT_BASE()}/api/v1/yt-short`, {
          method: 'POST',
          headers: { 'x-api-key': kandidat.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload),
        }, { action: 'submit' })
        const text = await response.text()
        let json: any = null
        try { json = JSON.parse(text) } catch { /* body bukan JSON */ }
        const jobId = String(json?.job_id || json?.job?.id || '')
        if ((response.status === 202 || response.status === 200) && jobId) {
          const estSeconds = Number(json?.est_seconds) || null
          if (!markLaneRunning(klaim, jobId, { estSeconds })) {
            console.warn(`[shorts] klaim lane job ${jobId.slice(0, 16)} gagal CAS running — lease reservasi kedaluwarsa di tengah submit`)
          }
          klaimBeres = true
          markNexabotJobRunning(kandidat.laneKey, jobId, { estSeconds })
          return { jobId, kandidat }
        }
        if (response.status === 429) {
          cooldownLane(kredensial, undefined, { token: klaim.token, ownerKind: 'shorts' })
          klaimBeres = true
          markNexabotLaneCooldown(kandidat.laneKey)
          sibuk = true
          continue
        }
        if (response.status === 402) { kreditHabis = true; continue }
        if (response.status === 401 || response.status === 403) { authDitolak = true; continue }
        if (response.status >= 500 || response.status === 408 || response.status === 200 || response.status === 202) {
          // Respons hilang/ambigu: job mungkin terbentuk tanpa id yang
          // terbaca — tahan lane running-unknown lease idle pendek.
          holdLaneUnknown(klaim)
          klaimBeres = true
          throw new Error(`Submit YT Short tidak terkonfirmasi (HTTP ${response.status} tanpa job id)`)
        }
        // Penolakan pasti (400 dsb) — kandidat lain akan menolak hal yang sama.
        throw new Error(String(json?.error || `YT Short ditolak upstream (HTTP ${response.status})`).slice(0, 300))
      } catch (e: any) {
        if (e?.message && !/YT Short ditolak/.test(e.message) && !/fetch|network|timeout|timed out|ECONN|socket/i.test(e.message)) throw e
        if (/YT Short ditolak/.test(e?.message || '')) throw e
        // Jaringan putus sesudah POST: job bisa sudah terbentuk tanpa id —
        // gagalkan (refund) daripada submit ulang dan menagih dobel. Lane
        // ditahan running-unknown lease idle pendek, bukan dibebaskan.
        if (klaim && !klaimBeres) {
          holdLaneUnknown(klaim)
          klaimBeres = true
        }
        throw new Error(`Submit YT Short tidak terkonfirmasi (${String(e?.message || e).slice(0, 160)})`)
      } finally {
        stopHeartbeat?.()
        // Belum settle = penolakan pasti (402/401/403/4xx): bebaskan klaim.
        if (klaim && !klaimBeres) releaseLane(klaim)
        slot.release()
      }
    }
    if (Date.now() >= tenggat) {
      throw new Error(
        kreditHabis && !sibuk
          ? 'Kredit ARKX Nxbot server habis untuk YT Short (0,3 kredit/video) — hubungi admin'
          : authDitolak && !sibuk
            ? 'Kunci API ARKX Nxbot server ditolak upstream — hubungi admin'
            : 'Semua slot YT Short sibuk lebih dari 10 menit — coba lagi nanti',
      )
    }
    onBusy?.()
    await tidur(15_000)
  }
}

async function pollYtShort(jobId: string, kandidatUtama: Kandidat | undefined): Promise<any> {
  const daftar = urutKandidat(kandidatApiKey(), kandidatUtama?.account.id)
  let terakhir = ''
  for (const kandidat of daftar) {
    try {
      const { response } = await fetchNexabotUpstream(
        `${NEXABOT_BASE()}/api/v1/yt-short/${encodeURIComponent(jobId)}`,
        { method: 'GET', headers: { 'x-api-key': kandidat.apiKey, Accept: 'application/json' } },
        { action: 'job' },
      )
      const text = await response.text()
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        terakhir = `HTTP ${response.status}`
        continue
      }
      if (!response.ok) { terakhir = `HTTP ${response.status}`; continue }
      const json = JSON.parse(text)
      return json?.job ?? json
    } catch (e: any) {
      terakhir = String(e?.message || e)
    }
  }
  throw new Error(`Status YT Short tidak bisa diambil${terakhir ? ` (${terakhir})` : ''}`)
}

async function bacaBufferTerbatas(res: Response): Promise<Buffer> {
  if (!res.body) throw new Error('ARKX Nxbot tidak mengirim data')
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAKS_HASIL_BYTES) {
      await reader.cancel().catch(() => {})
      throw new Error('Hasil video terlalu besar untuk disimpan (maks 200 MB)')
    }
    chunks.push(Buffer.from(value))
  }
  if (total === 0) throw new Error('Hasil video kosong')
  return Buffer.concat(chunks)
}

async function unduhHasilYtShort(job: any, kandidat: Kandidat | undefined): Promise<Buffer> {
  const videoUrl = String(job?.video_url || '')
  if (videoUrl) {
    const res = await fetch(videoUrl, { signal: AbortSignal.timeout(180_000) })
    if (res.ok) return bacaBufferTerbatas(res)
    console.warn(`[shorts] video_url langsung HTTP ${res.status} — coba endpoint download`)
  }
  const daftar = urutKandidat(kandidatApiKey(), kandidat?.account.id)
  for (const k of daftar) {
    const { response } = await fetchNexabotUpstream(
      `${NEXABOT_BASE()}/api/v1/yt-short/${encodeURIComponent(String(job?.id || ''))}/download`,
      { method: 'GET', headers: { 'x-api-key': k.apiKey, Accept: '*/*' }, redirect: 'follow' },
      { action: 'download' },
    )
    if (response.ok) return bacaBufferTerbatas(response)
    try { await response.body?.cancel() } catch { /* abaikan */ }
  }
  throw new Error('Hasil YT Short tidak bisa diunduh dari ARKX Nxbot')
}

// ── Orkestrasi job ────────────────────────────────────────────────────────
async function proses(id: number, opts?: { rescue?: boolean }): Promise<void> {
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ?').get(id) as JobRow | undefined
  if (!row) return
  // Resume setelah restart hanya untuk job yang sudah punya upstream id;
  // job running tanpa upstream id tidak bisa dilacak -> gagal+refund di pulihkan.
  // Rescue: job yang terlanjur 'failed' padahal upstream-nya berhasil
  // (poll/unduh gagal sesaat) — dicoba diselesaikan lagi dari upstream id.
  const rescue = !!opts?.rescue && row.status === 'failed' && !!row.upstream_job_id
  if (row.status !== 'queued' && row.status !== 'running' && !rescue) return
  if (rescue) {
    setJob(id, { status: 'running', stage: 'Menyelamatkan hasil dari YT Short…' })
    console.warn(`[shorts] job ${id} diselamatkan — upstream ${row.upstream_job_id} dicek ulang`)
  }
  const input = scriptInput(row)
  try {
    let upstreamJobId = String(row.upstream_job_id || '')
    let kandidat: Kandidat | undefined
    if (!upstreamJobId) {
      setJob(id, { status: 'running', stage: 'Mengirim ke YT Short Nxbot', progress: 5 })
      const sub = await submitYtShort(payloadYtShort(input), () => {
        setJob(id, { stage: 'Menunggu slot YT Short…', progress: 5 })
      })
      upstreamJobId = sub.jobId
      kandidat = sub.kandidat
      setJob(id, { upstream_job_id: upstreamJobId, upstream_account_id: kandidat.account.id })
    } else {
      setJob(id, { status: 'running', stage: 'Melanjutkan YT Short', progress: 40 })
      kandidat = kandidatApiKey().find((k) => k.account.id === String(row.upstream_account_id || ''))
    }

    const tenggat = Date.now() + MAKS_POLL_MS
    let job: any = null
    let pollGagalBerurut = 0
    for (;;) {
      // Job ini masih hidup: heartbeat latch lane DB supaya tidak
      // kedaluwarsa idle di tengah render dan lane ditembak job lain.
      // Baris hilang (restart/clear admin) diklaim ulang bila lane bebas.
      if (kandidat) ensureLaneRunning({ kind: 'api-key', secret: kandidat.apiKey }, upstreamJobId, { ownerKind: 'shorts' })
      touchNexabotJob(upstreamJobId)
      try {
        job = await pollYtShort(upstreamJobId, kandidat)
        pollGagalBerurut = 0
      } catch (e: any) {
        // Gangguan sesaat (deploy/restart, jaringan): jangan vonis gagal.
        // Tetap hidupkan job dan coba lagi pada tick berikutnya.
        pollGagalBerurut++
        if (pollGagalBerurut >= POLL_GAGAL_MAKS) {
          throw new Error(`Status YT Short tidak bisa diambil berurutan ${pollGagalBerurut}x (${String(e?.message || e).slice(0, 160)}) — job upstream ${upstreamJobId} mungkin sudah selesai, akan diselamatkan otomatis`)
        }
        setJob(id, { stage: 'Menghubungkan ulang ke YT Short…', progress: 45 })
        if (Date.now() >= tenggat) throw new Error('Waktu tunggu YT Short habis (20 menit) — coba lagi')
        await tidur(POLL_INTERVAL_MS)
        continue
      }
      const status = String(job?.status || '').toLowerCase()
      const teksProgres = String(job?.progress || '')
      if (STATUS_SELESAI.has(status)) break
      if (STATUS_GAGAL.has(status)) {
        finishLaneByJobId(upstreamJobId)
        markNexabotJobFinished(upstreamJobId)
        throw new Error(String(job?.error || 'YT Short gagal di upstream').slice(0, 300))
      }
      setJob(id, {
        stage: (teksProgres || status).slice(0, 120),
        progress: progressDariStatusYtShort(status, teksProgres),
      })
      if (Date.now() >= tenggat) throw new Error('Waktu tunggu YT Short habis (20 menit) — coba lagi')
      await tidur(POLL_INTERVAL_MS)
    }

    setJob(id, { stage: 'Mengunduh & membersihkan watermark', progress: 92 })
    let mentah: Buffer | null = null
    let unduhErr: any = null
    for (let percobaan = 1; percobaan <= 3 && !mentah; percobaan++) {
      try {
        mentah = await unduhHasilYtShort({ ...job, id: upstreamJobId }, kandidat)
      } catch (e: any) {
        unduhErr = e
        if (percobaan < 3) {
          console.warn(`[shorts] job ${id} unduh percobaan ${percobaan} gagal — diulang:`, e?.message || e)
          await tidur(15_000)
        }
      }
    }
    if (!mentah) throw unduhErr || new Error('Hasil YT Short tidak bisa diunduh dari ARKX Nxbot')
    const bufferHasil = mentah
    // Hasil Shorts Studio dari web NexaBot asli TANPA watermark (verifikasi
    // manual pengguna di situs NexaBot, 27 Des 2026) — pembersihan di sini
    // justru membuat artefak diamond palsu dari plan keliru pada video
    // yang sudah bersih. Jadi Shorts TIDAK dibersihkan; jalur Omni 1.2
    // lain (Animasi/Drama Cina/Affiliate/Text-to-Video/Image-to-Video)
    // tetap lewat remover khusus Gemini di cleaner server.
    const watermark: { applied: boolean; via: string; reason: string; terverifikasi?: boolean } = {
      applied: false,
      via: 'none',
      reason: 'Hasil Shorts Studio NexaBot asli tanpa watermark upstream — pembersihan tidak diperlukan',
      terverifikasi: true,
    }
    console.log(`[shorts] job ${id} watermark: none (upstream bersih, tanpa pembersihan)`)
    const stored = await storeMedia(bufferHasil, { ext: 'mp4', mimeType: 'video/mp4', prefix: 'shorts' })
    const url = stored.cdnUrl || `${APP_URL}${DISK_FILE_BASE}/${stored.key}`
    try { finishLaneByJobId(upstreamJobId); markNexabotJobFinished(upstreamJobId) } catch { /* lane best-effort */ }
    const script: Script & { watermark: typeof watermark } = {
      title: String(job?.title || input.topic || 'Shorts').slice(0, 120),
      hook: '',
      scenes: [],
      caption: '',
      hashtags: '',
      renderedSeconds: Number(job?.duration) || input.seconds,
      watermark,
    }
    setJob(id, {
      status: 'done',
      stage: watermark.terverifikasi ? 'Selesai · tanpa watermark' : 'Selesai · watermark belum bersih',
      progress: 100, result_url: url,
      script_json: JSON.stringify(script),
    })
    notifikasi(
      row.user_id, true,
      `${script.title} — short kamu sudah jadi dan bisa diunduh.` +
        (watermark.terverifikasi ? ' Hasilnya tanpa watermark.' : ' Catatan: watermark belum berhasil dibersihkan bersih total, video tetap disimpan — periksa pojok kanan-bawah.'),
      '/generate/shorts',
    )
    try {
      const u = row.usage_id ? db.prepare('SELECT id, cost FROM nexabot_usage WHERE id = ?').get(row.usage_id) as { id: number; cost: number } | undefined : undefined
      alertGenerateBerhasil({
        userId: row.user_id,
        trxId: u ? `AM-${u.id}` : `AM-${id}`,
        model: 'YT Short (ARKX Nxbot)',
        hargaLabel: u ? (u.cost > 0 ? `Rp ${u.cost.toLocaleString('id-ID')}` : 'Paket Unlimited (Rp0)') : 'Sesuai saldo/paket',
      })
    } catch { /* notifikasi tidak boleh menggagalkan worker */ }
  } catch (err: any) {
    const pesan = String(err?.message || err).slice(0, 500)
    console.error(`[shorts] job ${id} gagal: ${pesan} (upstream ${String(row.upstream_job_id || 'belum ada')}${rescue ? ', mode rescue — refund tidak diulang' : ''})`)
    setJob(id, { status: 'failed', stage: 'Gagal', error: pesan })
    // Klaim refund di notifikasi mengikuti HASIL autoRefundUsage, bukan
    // diasumsikan: usage hilang/refund melempar = sebut apa adanya.
    let catatanRefund = ''
    if (row.usage_id && !rescue) {
      try {
        const hasil = autoRefundUsage('nexabot_usage', 'nexabot_balance', row.usage_id)
        catatanRefund = hasil.status === 'refunded' || hasil.status === 'already_refunded'
          ? ' Saldo otomatis dikembalikan.'
          : ' Saldo belum bisa dikembalikan otomatis — hubungi admin.'
      } catch (e: any) {
        console.error(`[shorts] refund job ${id} gagal:`, e?.message || e)
        catatanRefund = ' Saldo belum bisa dikembalikan otomatis — hubungi admin.'
      }
    }
    if (!rescue) {
      notifikasi(row.user_id, false, `Short gagal dibuat: ${pesan}.${catatanRefund}`, '/generate/shorts')
    }
  }
}

// Satu job pada satu waktu dalam proses ini; sisanya antre berurutan.
let rantai: Promise<void> = Promise.resolve()
// Job yang sudah masuk rantai proses ini — poll berkala worker tidak boleh
// menendang job yang sama berulang kali selama rantai masih sibuk.
const diantre = new Set<number>()

/** Masukkan job ke antrean proses. Tidak melempar. */
export function kickShortsJob(id: number): void {
  if (diantre.has(id)) return
  diantre.add(id)
  rantai = rantai
    .then(() => proses(id))
    .catch((e) => console.error('[shorts] job gagal:', e))
    .finally(() => diantre.delete(id))
}

/**
 * Ambil job `queued` dari DB dan masukkan ke rantai. Dipoll berkala oleh
 * proses worker: route buat-job di proses API (peran 'api') tidak lagi
 * memproses shorts di event loop HTTP, jadi poll inilah yang memulai job
 * baru. Hanya `queued` — job `running` yang macet ditangani
 * pulihkanShortsJobs() saat boot, bukan di sini, supaya job yang sedang
 * berjalan di proses ini tidak divonis gagal.
 */
export function kickQueuedShortsJobs(): number {
  const antre = db.prepare("SELECT id FROM shorts_job WHERE status = 'queued' ORDER BY id").all() as { id: number }[]
  for (const q of antre) kickShortsJob(q.id)
  return antre.length
}

/**
 * Pemulihan saat boot: job `running` DENGAN upstream_job_id dilanjutkan
 * polling-nya (job di upstream tetap hidup); sisanya gagal + refund.
 * Job `queued` dimasukkan lagi ke antrean.
 */
export function pulihkanShortsJobs(): void {
  // Selamatkan job gagal yang upstream-nya mungkin sudah berhasil tapi
  // gagal diambil/diunduh di percobaan pertama (7 hari terakhir saja).
  try {
    const gagal = db.prepare(
      `SELECT id FROM shorts_job
        WHERE status = 'failed' AND upstream_job_id IS NOT NULL AND upstream_job_id != ''
          AND created_at >= datetime('now', '-7 days')
        ORDER BY id DESC LIMIT 10`,
    ).all() as { id: number }[]
    for (const g of gagal) {
      rantai = rantai.then(() => proses(g.id, { rescue: true })).catch((e) => console.error('[shorts] rescue gagal:', e))
    }
    if (gagal.length) console.log(`[shorts] ${gagal.length} job gagal lama dicek ulang ke upstream untuk diselamatkan`)
  } catch (e) { console.warn('[shorts] cek penyelamatan gagal:', e) }
  const mati = db.prepare("SELECT id, user_id, usage_id, upstream_job_id FROM shorts_job WHERE status = 'running'").all() as JobRow[]
  for (const m of mati) {
    if (m.upstream_job_id) {
      kickShortsJob(m.id)
      continue
    }
    setJob(m.id, { status: 'failed', stage: 'Gagal', error: 'Server restart saat proses berjalan' })
    let catatanRefund = ''
    if (m.usage_id) {
      try {
        const hasil = autoRefundUsage('nexabot_usage', 'nexabot_balance', m.usage_id)
        catatanRefund = hasil.status === 'refunded' || hasil.status === 'already_refunded'
          ? ' Saldo otomatis dikembalikan.'
          : ' Saldo belum bisa dikembalikan otomatis — hubungi admin.'
      } catch (e: any) {
        console.error(`[shorts] refund job ${m.id} saat pemulihan gagal:`, e?.message || e)
        catatanRefund = ' Saldo belum bisa dikembalikan otomatis — hubungi admin.'
      }
    }
    notifikasi(m.user_id, false, `Short gagal karena server restart.${catatanRefund}`, '/generate/shorts')
  }
  const antre = db.prepare("SELECT id FROM shorts_job WHERE status = 'queued' ORDER BY id").all() as { id: number }[]
  for (const q of antre) kickShortsJob(q.id)
}
