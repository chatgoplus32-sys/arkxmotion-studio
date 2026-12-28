// Relatif + ekstensi .js: modul ini juga dimuat test Node (tsx) yang memakai
// resolusi nodenext dan tidak tahu alias `@/`, sedangkan Vite memetakan
// './x.js' ke './x.ts' saat build.
import {
  NEXABOT_SUBMIT_RETRY,
  describeNexabotStatus,
  isNexabotTransientStatus,
  describeNexabotFetchError,
  nexabotHttpVerdict,
  nexabotRetryDelayMs,
  nexabotSubmit429Decision,
  nexabotSubmitFetchErrorMessage,
  type NexabotBackoffOptions,
} from './nexabotRetry.js'
import { cleanupPathLabel, type CleanupVia } from './watermark-labels.js'
import { buildVoicePayload, DEFAULT_VOICE_SETTINGS, type VoiceFacets, type VoiceSettings } from './voiceGenerator.js'
import { normalizeOmniR2vPayload } from '../../shared/nexabotOmniR2v.js'
import { premiumBetaModel } from '../../shared/premiumBetaSpec.js'

const NEXABOT_BASE = '/api/public/nexabot'

/**
 * Opsi ketahanan untuk submit/poll ARKX Nxbot. Nilai default = perilaku produksi;
 * test mengecilkan jedanya supaya tidak menunggu detik-an.
 */
export interface NexabotRetryOptions extends NexabotBackoffOptions {
  /** Total percobaan (1 = tanpa retry). */
  maxAttempts?: number
  /**
   * Batas total waktu yang dihabiskan satu submit (termasuk jeda mengantre).
   * Submit ARKX Nxbot sekarang sabar karena antriannya ada di relay, bukan di
   * browser — lihat NEXABOT_SUBMIT_RETRY.
   */
  budgetMs?: number
  /**
   * Batas waktu khusus menunggu antrean relay (`queued: true`). Akun ARKX Nxbot
   * hanya menjalankan satu job, jadi antrean bisa berjalan belasan menit;
   * jumlah percobaan tidak dipakai sebagai batas untuk antrean.
   */
  queueBudgetMs?: number
  /** Diberi tahu setiap kali kita menunggu sebelum mencoba lagi. */
  onRetry?: (info: { attempt: number; status: number | null; delayMs: number; message: string }) => void
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)))

/**
 * true kalau 429 ini berasal dari antrean relay kita (`queued: true`), bukan dari
 * ARKX Nxbot. Klien menampilkannya sebagai "giliran member lain sedang jalan", dan
 * tetap aman diulang: relay tidak pernah mengirim request itu ke upstream.
 */
function isAntreanRelay(text: string): boolean {
  try {
    return JSON.parse(text)?.queued === true
  } catch {
    return false
  }
}

/**
 * Pesan `error` dari body JSON relay, kalau ada. Dipakai jalur kunci server:
 * relay membalas alasan kelayakan (saldo kosong, batas harian, dst.) dan alasan
 * itu jauh lebih berguna bagi user daripada status HTTP mentah.
 */
function jsonErrorMessage(text: string): string | null {
  try {
    const parsed = JSON.parse(text)
    return typeof parsed?.error === 'string' && parsed.error.trim() ? parsed.error.trim() : null
  } catch {
    return null
  }
}

/**
 * Upstream kadang menjawab halaman HTML (404/5xx Next.js) — jangan lempar
 * HTML mentah ke log/user. Pesan JSON upstream tetap dipakai bila ada.
 */
function sanitizeNexabotHttpError(status: number, errText: string): string {
  const pesan = jsonErrorMessage(errText)
  if (pesan) return pesan
  // 524 = Cloudflare timeout: origin ARKX Nxbot terlalu lama membalas (insiden
  // Des 2026: 8 menit lalu "ARKX Nxbot HTTP 524: " tanpa isi). Jangan tampilkan
  // kode kosong ke user — jelaskan dan suruh coba lagi.
  if (status === 524) {
    return 'ARKX Nxbot: server ARKX Nxbot timeout (HTTP 524) — generate terlalu lama, coba lagi sebentar lagi'
  }
  if (/^\s*<!doctype html|^\s*<html/i.test(errText)) {
    return `ARKX Nxbot: upstream mengembalikan halaman error (HTTP ${status}) — endpoint mungkin berubah, hubungi admin`
  }
  return `ARKX Nxbot HTTP ${status}: ${errText.slice(0, 200)}`
}

function getStoredProviderKey(provider: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem('arkxmotion.providers')
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const keys = parsed[provider] || []
    const active = keys.find((k: any) => k.status === 'active' || k.status === 'unknown')
    return active?.key || keys[0]?.key || null
  } catch { return null }
}

/**
 * JWT login app, kalau ada. Dikirim ke relay /api/public/nexabot supaya
 * pemakaian kuota upstream bisa diatribusikan ke member yang memicunya — tanpa
 * itu, biaya job seorang member tidak bisa dibedakan dari pemakaian orang lain.
 *
 * Relay ini memang terbuka (klien boleh memakai kredensial nexabot-nya sendiri
 * tanpa akun app), jadi ketiadaan token bukan error: yang hilang hanya
 * atribusinya, dan biaya itu tetap tercatat tanpa user.
 */
export function appAuthHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {}
  try {
    const token = localStorage.getItem('arkxmotion_token')
    return token ? { Authorization: `Bearer ${token}` } : {}
  } catch {
    return {}
  }
}

/**
 * Header login app untuk relay, dengan token yang masih hidup.
 *
 * Access token app cuma 15 menit dan perpanjangannya bergantung pada tick latar
 * di App.tsx. Tab yang dibekukan browser tidak menjalankan tick itu, sementara
 * job ARKX Nxbot tetap berjalan puluhan menit — poll berikutnya berangkat dengan
 * token mati dan relay menjawab 400 "hanya untuk member yang login". Semua
 * request relay memperbarui sesi dulu di tempat, jadi tidak mengandalkan tick.
 */
async function appAuthHeadersFresh(): Promise<Record<string, string>> {
  try {
    const { getAppAuthToken } = await import('./cdn')
    const token = await getAppAuthToken()
    return token ? { Authorization: `Bearer ${token}` } : appAuthHeaders()
  } catch {
    return appAuthHeaders()
  }
}

/**
 * Perbarui sesi app; true kalau token baru benar-benar didapat.
 * Dipakai pemanggil yang barusan ditolak relay karena identitas, supaya
 * permintaan read-only-nya bisa langsung diulang.
 */
async function segarkanSesiApp(): Promise<boolean> {
  try {
    const { getAppAuthToken } = await import('./cdn')
    return !!(await getAppAuthToken())
  } catch {
    return false
  }
}

/**
 * Apakah penolakan ini dari RELAY KITA soal sesi app, bukan soal kunci ARKX Nxbot?
 * Teksnya berasal dari server/routes/nexabot.ts dan server/lib/providerRelay.ts.
 */
export function isNexabotRelayIdentityError(status: number | null | undefined, text: string): boolean {
  if (status !== 400 && status !== 401 && status !== 403) return false
  return /member yang login|token app|Login dulu untuk memakai|Sesi pengguna tidak dikenali/i.test(text || '')
}

/** Berapa kali satu request boleh diulang setelah sesi app diperbarui. */
const MAKS_ULANG_IDENTITAS = 3

// Predikat error murni tinggal di lib/providerErrorPatterns.ts supaya modul
// yang hanya butuh klasifikasi error tidak menarik seluruh klien ARKX Nxbot ke
// bundle awal. Re-export di sini supaya import lama tetap jalan.
export { isNexabotRotatableError } from './providerErrorPatterns'

/**
 * Sesi app mati di tengah job.
 *
 * Kunci ARKX Nxbot-nya tidak terbukti rusak, dan job-nya sudah dibuat & dibayar.
 * Rotasi kunci di titik ini hanya menghabiskan kunci sehat lalu menagih job baru,
 * jadi tokenRotation mengecualikan kelas error ini (seperti NexabotResultError).
 */
export class NexabotAppSessionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NexabotAppSessionError'
  }
}
export function getNexabotApiKey(): string | null {
  return getStoredProviderKey('nexabot')
}

/**
 * Cookie sesi login nexabot.id (mode session). Dipakai untuk generate lewat
 * endpoint web `/api/v1/generate` — kalau akun punya paket Unlimited, generate
 * jalan tanpa dipotong kredit seperti jalur API key (pay-as-you-go).
 */
export function getNexabotCookies(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem('arkxmotion.providers')
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const keys = parsed['nexabot'] || []
    const active = keys.find((k: any) => k.cookies && (k.status === 'active' || k.status === 'unknown'))
    return active?.cookies || keys.find((k: any) => k.cookies)?.cookies || null
  } catch { return null }
}

/**
 * Normalisasi input cookie session dari berbagai bentuk paste:
 *  - string cookie mentah:      `session=abc; x=1`
 *  - header dump:               `Cookie: session=abc; x=1`
 *  - "Copy as cURL (bash)":     `curl '...' -H 'cookie: session=abc; x=1' ...`
 *  - "Copy as fetch" (JS):      `fetch('...', { headers: { cookie: 'session=abc' } })`
 *  - JSON:                      `{"cookie":"session=abc"}`
 *
 * Ini penting karena cookie sesi biasanya HttpOnly sehingga `document.cookie`
 * TIDAK memuatnya — "Copy as cURL" dari tab Network adalah cara yang andal.
 */
export function parseNexabotCookieInput(raw: string): string {
  let s = (raw || '').trim()
  if (!s) return ''

  // Header Cookie di cURL / header dump (boleh dibungkus tanda kutip).
  // Capture wajib mulai dengan non-spasi supaya backtracking `\s*` tidak
  // menghasilkan nilai kosong (mis. `cookie: "..."` → spasi ikut tertangkap).
  const headerMatch = s.match(/(?:^|[\s'"-])(?:cookie|Cookie):\s*([^'"\r\n\s][^'"\r\n]*)/)
  if (headerMatch?.[1]?.trim()) return headerMatch[1].trim()

  // JSON (Copy as fetch / Node).
  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      const obj = JSON.parse(s)
      const c = obj?.cookie || obj?.Cookie || obj?.headers?.cookie || obj?.headers?.Cookie
      if (typeof c === 'string' && c.trim()) return c.trim()
    } catch { /* bukan JSON valid — lanjut sebagai string biasa */ }
  }

  // "Copy as fetch" tapi bukan JSON valid (kutip tunggal) — ambil setelah cookie:.
  const looseMatch = s.match(/cookie\s*:\s*['"]?\s*([^'"\r\n;\s][^'"\r\n]*)/i)
  if (looseMatch?.[1]?.trim()) return looseMatch[1].trim()

  // Bersihkan sisa prefix/quotes.
  s = s.replace(/^-+[Hh]?\s*/, '').replace(/^['"]+|['"]+$/g, '').trim()
  return s
}

/**
 * Normalisasi input API key ARKX Nxbot dari berbagai bentuk paste:
 *  - key mentah:             `nxb_abc123…`
 *  - header:                 `x-api-key: nxb_abc123…`
 *  - "Copy as cURL (bash)":  `curl '…' -H 'x-api-key: nxb_abc123…' …`
 *  - "Copy as fetch" (JSON): `{"headers":{"x-api-key":"nxb_abc123…"}}`
 *
 * Mengembalikan '' kalau input jelas bukan API key (mis. cURL cookie) supaya UI
 * menolak dengan pesan ramah, bukan menembak header invalid ke fetch().
 */
export function parseNexabotApiKeyInput(raw: string): string {
  let s = (raw || '').trim()
  if (!s) return ''

  // JSON (Copy as fetch / Node).
  if (s.startsWith('{')) {
    try {
      const obj = JSON.parse(s)
      const h = obj?.headers || obj?.Headers || obj
      const k = h?.['x-api-key'] || h?.['X-Api-Key'] || obj?.api_key || obj?.apiKey
      if (typeof k === 'string' && k.trim()) return k.trim().replace(/^["']+|["']+$/g, '')
    } catch { /* bukan JSON valid — lanjut */ }
  }

  // Header x-api-key di cURL / header dump (boleh dibungkus tanda kutip).
  const header = s.match(/(?:x-api-key|api[-_]?key)\s*[:=]\s*['"]?([A-Za-z0-9_.-]{6,})/i)
  if (header) return header[1]

  // Token ARKX Nxbot yang dikenali (nxb_… / nxa_live_…).
  const token = s.match(/\b(nxa_[A-Za-z0-9_-]{6,}|nxb_[A-Za-z0-9_-]{6,})\b/)
  if (token) return token[1]

  // Jelas bukan API key (cURL cookie / URL) — jangan menebak.
  if (/(^|\s)curl\b/i.test(s) || /(^|\s)-H\s/.test(s) || /cookie\s*:/i.test(s) || /https?:\/\//i.test(s)) {
    return ''
  }

  // Key mentah: buang newline/kutip/bullet, tolak yang masih multi-token.
  s = s.replace(/[\r\n]+/g, ' ').trim().replace(/^[•*\s-]+|[•*\s-]+$/g, '').replace(/^["']+|["']+$/g, '').trim()
  if (!s || /\s/.test(s)) return ''
  return s
}

/**
 * Nilai header HTTP WAJIB satu baris & tanpa karakter kontrol. Kalau tidak,
 * browser melempar `Failed to execute 'fetch' on 'Window': Invalid value`.
 */
function safeHeaderValue(value: string): string {
  return String(value).replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, '').trim()
}

/**
 * Auth ARKX Nxbot. Tiga jalur:
 *  - `cookies` — sesi login nexabot.id (paket Unlimited, tanpa potong kredit);
 *  - `apiKey`  — kunci pribadi nxb_… (pay-as-you-go);
 *  - `master`  — tanpa kredensial dari browser: relay ARKXMotion menyuntikkan
 *    kunci milik server setelah memverifikasi kelayakan member (top up).
 *    Hanya `Authorization: Bearer <token app>` yang dikirim klien.
 *
 * `ticket` adalah `usage_id` dari /api/nexabot/deduct. Relay menolak submit
 * yang memakai kredensial server tanpa tiket ini, jadi satu potongan saldo
 * tidak bisa dipakai untuk banyak job. Untuk kunci/cookie pribadi header ini
 * diabaikan.
 */
export interface NexabotAuth {
  apiKey?: string | null
  cookies?: string | null
  master?: boolean
  ticket?: number | string | null
}

function normalizeAuth(auth: NexabotAuth | string | undefined): NexabotAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  return auth ? { ...auth } : {}
}

function fillAuthFromStorage(auth: NexabotAuth): NexabotAuth {
  // Jalur kunci server HARUS tetap `master` beserta tiketnya sampai ke relay:
  // kalau kredensial pribadi ikut diisi (atau master/ticket terbuang di sini),
  // relay tidak memakai kunci server dan guard "tidak ada API key" menolak job
  // milik member yang memang sengaja tidak membawa kredensial (member sudah
  // membayar lewat tiket /api/nexabot/deduct).
  if (auth.master) return auth
  // Tanpa kredensial eksplisit dan bukan jalur kunci server (mis. operasi baca
  // yang dipakai tanpa auth), isi dari penyimpanan seperti sebelumnya; ticket
  // ikut dibiarkan (rute baca memang mengabaikannya).
  if (auth.apiKey || auth.cookies) return auth
  return { ...auth, apiKey: getNexabotApiKey(), cookies: getNexabotCookies() }
}

/**
 * Header auth untuk proxy ARKXMotion. Browsers TIDAK boleh men-set header
 * `Cookie` langsung, jadi cookie dikirim sebagai `X-Nexabot-Cookie` dan proxy
 * yang menerjemahkannya ke header `Cookie` upstream.
 * Mode session (cookie) menang atas API key karena hanya jalur web yang
 * menghormati paket Unlimited.
 */
function normalizeValues(auth: NexabotAuth): { apiKey: string; cookies: string } {
  const cookies = auth.cookies ? safeHeaderValue(parseNexabotCookieInput(String(auth.cookies))) : ''
  const apiKey = auth.apiKey ? safeHeaderValue(parseNexabotApiKeyInput(String(auth.apiKey))) : ''
  return { cookies, apiKey }
}

function authHeaders(auth: NexabotAuth): Record<string, string> {
  const { cookies, apiKey } = normalizeValues(auth)
  const headers: Record<string, string> = {}
  if (cookies) headers['X-Nexabot-Cookie'] = cookies
  else if (apiKey) headers['X-Api-Key'] = apiKey

  // Tiket pembayaran hanya berarti di jalur kredensial server (relay yang
  // memeriksa); rute baca mengabaikannya.
  const ticket = auth.ticket !== undefined && auth.ticket !== null ? safeHeaderValue(String(auth.ticket)) : ''
  if (ticket) headers['X-Nexabot-Charge'] = ticket

  return headers
}

/**
 * Apakah error ini berarti cookie sesi (jalur Unlimited) tidak lagi valid?
 *
 * Dipakai untuk memicu fallback otomatis session → API key di tengah job:
 *  - pesan eksplisit dari submitNexabot (401/403 / "session cookie kedaluwarsa");
 *  - halaman HTML login yang diteruskan proxy apa adanya saat polling/download —
 *    cookie kedaluwarsa membuat upstream membalas HTML, sehingga klien gagal
 *    parse JSON ("bukan JSON"). Gejala inilah yang paling sering muncul kalau
 *    sesi habis saat job sedang berjalan.
 *
 * Sengaja TIDAK menganggap error API key (mis. "API key tidak valid") sebagai
 * masalah sesi supaya fallback tidak berputar-putar.
 *
 * Juga TIDAK untuk dua error yang kuncinya terbukti sehat: hasil gagal
 * disimpan (NexabotResultError) dan sesi APP kedaluwarsa (NexabotAppSessionError).
 * Fallback di sini = mengirim job BARU, jadi salah kelas berarti kredit terpotong
 * dua kali untuk video yang sama.
 */
export function isNexabotSessionError(err: unknown): boolean {
  const msg = typeof err === 'string' ? err : (err as any)?.message || ''
  if (!msg) return false
  const name = (err as any)?.name
  if (name === 'NexabotAppSessionError' || name === 'NexabotResultError') return false
  if (/session|cookie|kedaluwarsa|login ulang|sign\s*in/i.test(msg)) return true
  if (/\b(401|403)\b/.test(msg)) return true
  if (/unauthorized|forbidden|not authenticated/i.test(msg)) return true
  if (/bukan JSON|<html|<!doctype/i.test(msg)) return true
  return false
}

// ═══════════════════════════════════════════════════════════════════
// BALANCE CHECK
// ═══════════════════════════════════════════════════════════════════

import { NEXABOT_CHECK_TIMEOUT_MS, NEXABOT_PROBE_TIMEOUT_MS } from './nexabot-constants.js'
export { NEXABOT_CHECK_TIMEOUT_MS, NEXABOT_PROBE_TIMEOUT_MS }

export interface NexabotProbeOptions {
  /** Timeout satu probe ke proxy (ms); default {@link NEXABOT_PROBE_TIMEOUT_MS}. */
  timeoutMs?: number
}

export async function checkNexabotBalance(apiKey: string, opts: NexabotProbeOptions = {}): Promise<{
  ok: boolean
  balance: number | null
  creditCost: number | null
  /** Telegram ID yang terikat ke API key ini — ARKX Nxbot menagihkan biaya ke akun ini. */
  telegramId?: string | null
  registered?: boolean
  error?: string
  /**
   * true kalau kegagalan datang dari gateway ARKX Nxbot (timeout / 429 / 5xx),
   * BUKAN dari key-nya. Pemanggil memakainya supaya key/sesi tidak ditandai
   * invalid hanya karena upstream sedang lambat (lihat Providers.tsx).
   */
  transient?: boolean
  /** Status HTTP dari proxy, kalau ada (untuk log/UI). */
  status?: number | null
}> {
  const timeoutMs = opts.timeoutMs ?? NEXABOT_PROBE_TIMEOUT_MS
  const key = parseNexabotApiKeyInput(apiKey)
  if (!key) {
    return {
      ok: false, balance: null, creditCost: null,
      error: apiKey
        ? 'Format API key ARKX Nxbot tidak dikenali (bukan nxb_…). Kalau yang kamu tempel adalah cURL cookie, pakai panel Session.'
        : 'Tidak ada API key — baris ini sepertinya mode session (cookie). Cek lewat panel Session, bukan cek saldo.',
    }
  }
  try {
    const res = await fetch(`${NEXABOT_BASE}/credit`, {
      method: 'GET',
      // Token app wajib ikut: kunci yang ternyata milik pool server hanya dilayani
      // untuk pemakai yang login. Tanpa ini relay menjawab 400 dan UI menyalahkan
      // kuncinya ("Perbarui API key") padahal kuncinya sehat.
      headers: { 'X-Api-Key': safeHeaderValue(key), ...(await appAuthHeadersFresh()) },
      // ARKX Nxbot /credit menggantung TANPA response untuk key yang tidak dikenal,
      // jadi tanpa timeout cek saldo bisa nge-hang selamanya.
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      if (res.status === 401) {
        return { ok: false, balance: null, creditCost: null, error: 'API key tidak valid', status: 401, transient: false }
      }
      // 429/504 dari proxy artinya ARKX Nxbot yang bermasalah, bukan key-nya —
      // jelaskan supaya user tidak buru-buru menghapus key.
      return {
        ok: false,
        balance: null,
        creditCost: null,
        error: describeNexabotStatus(res.status),
        status: res.status,
        transient: isNexabotTransientStatus(res.status),
      }
    }
    const data = await res.json()
    if (!data.ok) {
      return { ok: false, balance: null, creditCost: null, error: data.error || 'Gagal cek saldo' }
    }
    return {
      ok: true,
      balance: data.credit ?? null,
      creditCost: data.credit_cost ?? null,
      telegramId: data.telegram_id ?? null,
      registered: data.registered === true,
      transient: false,
      status: res.status,
    }
  } catch (err: any) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    return {
      ok: false,
      balance: null,
      creditCost: null,
      // Timeout / koneksi putus = masalah jaringan atau gateway, bukan key-nya.
      transient: true,
      status: null,
      error: timedOut
        ? `Timeout cek saldo ARKX Nxbot (${Math.round(timeoutMs / 1000)}s) — ARKX Nxbot menggantung (biasanya key tidak dikenal). Kalau akun punya paket Unlimited, pakai mode Session (cookie): tidak perlu cek saldo.`
        : (err.message || 'Network error'),
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// SESSION INFO (mode cookie) — status sesi + paket Unlimited
// ═══════════════════════════════════════════════════════════════════

/** Info sesi hasil probe cookie login nexabot.id. */
export interface NexabotSessionInfo {
  ok: boolean
  active: boolean
  unlimited: boolean
  plan: string | null
  /** Nilai mentah masa berlaku (bisa ISO date atau teks). */
  until: string | null
  untilMs: number | null
  balance: number | null
  telegramId: string | null
  email: string | null
  error?: string
  /**
   * true kalau probe gagal karena gateway ARKX Nxbot (timeout / 429 / 5xx) — sesi
   * belum tentu mati, jadi jangan sampai cookie-nya dicap invalid.
   */
  transient?: boolean
  /** Status HTTP respons proxy, kalau ada. */
  status?: number | null
}

const EMPTY_SESSION: NexabotSessionInfo = {
  ok: false, active: false, unlimited: false, plan: null,
  until: null, untilMs: null, balance: null, telegramId: null, email: null,
  transient: false, status: null,
}

/** Cari nilai pertama di objek bersarang yang key-nya cocok dengan regex. */
function findDeep(
  obj: any,
  test: (key: string, value: any) => boolean,
  depth = 0
): any {
  if (!obj || typeof obj !== 'object' || depth > 5) return undefined
  for (const [k, v] of Object.entries(obj)) {
    if (test(k, v)) return v
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object') {
      const r = findDeep(v, test, depth + 1)
      if (r !== undefined) return r
    }
  }
  return undefined
}

function pickString(obj: any, re: RegExp): string | null {
  const v = findDeep(obj, (k, val) => re.test(k) && (typeof val === 'string' || typeof val === 'number'))
  return v != null && v !== '' ? String(v) : null
}

function pickNumber(obj: any, re: RegExp): number | null {
  const v = findDeep(obj, (k, val) =>
    re.test(k) && (typeof val === 'number' || (typeof val === 'string' && /^-?\d+(\.\d+)?$/.test(val.trim())))
  )
  if (v == null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function pickBool(obj: any, re: RegExp): boolean | null {
  const v = findDeep(obj, (k, val) => re.test(k) && (typeof val === 'boolean' || val === 0 || val === 1))
  if (typeof v === 'boolean') return v
  if (v === 1) return true
  if (v === 0) return false
  return null
}

/**
 * Probe status sesi cookie lewat proxy `/session` (upstream GET /api/v1/credits).
 * Parsing bersifat heuristik karena bentuk respons web ARKX Nxbot bisa berubah;
 * kalau tidak ada field yang dikenali, `active` tetap true tapi `unlimited`
 * false supaya UI jujur menampilkan "belum terverifikasi".
 */
export async function checkNexabotSession(cookies: string, opts: NexabotProbeOptions = {}): Promise<NexabotSessionInfo> {
  const timeoutMs = opts.timeoutMs ?? NEXABOT_PROBE_TIMEOUT_MS
  const cookieHeader = safeHeaderValue(parseNexabotCookieInput(cookies))
  if (!cookieHeader) {
    return { ...EMPTY_SESSION, error: 'Cookie session kosong / format tidak dikenali — paste cookie atau hasil “Copy as cURL”.' }
  }
  try {
    let res = await fetch(`${NEXABOT_BASE}/session`, {
      method: 'GET',
      headers: { 'X-Nexabot-Cookie': cookieHeader },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (res.status === 404) {
      // Fallback: sebagian host/rewrite memangkas path — pakai bentuk query.
      res = await fetch(`${NEXABOT_BASE}?action=session`, {
        method: 'GET',
        headers: { 'X-Nexabot-Cookie': cookieHeader },
        signal: AbortSignal.timeout(timeoutMs),
      })
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ...EMPTY_SESSION,
        error: 'Cookie sesi ditolak/kedaluwarsa. Kalau kamu pakai `document.cookie`, cookie sesi HttpOnly tidak ikut — ambil ulang lewat Network → Copy as cURL, lalu paste di panel Session.',
      }
    }
    if (!res.ok) {
      return {
        ...EMPTY_SESSION,
        error: res.status === 404
          ? 'Endpoint cek sesi tidak ditemukan (404) — server backend masih versi lama. Restart `npm run dev:server` (atau deploy ulang API) lalu coba lagi.'
          : `Cek sesi gagal: ${describeNexabotStatus(res.status)}`,
        // Catatan: 429/504 di sini = upstream sedang membatasi/menggantung,
        // BUKAN berarti cookie-nya mati. Pesannya dibedakan supaya user tidak
        // buru-buru login ulang hanya karena hiccup sesaat.
        status: res.status,
        transient: isNexabotTransientStatus(res.status),
      }
    }

    const raw = await res.json().catch(() => null)
    if (!raw || raw.ok === false) {
      return { ...EMPTY_SESSION, error: raw?.error || 'Respons sesi tidak dikenali' }
    }

    // Gabungkan wrapper {data:{...}} ke level atas agar pencarian lebih luas.
    const body = raw?.data && typeof raw.data === 'object' ? { ...raw, ...raw.data } : raw

    const unlimitedFlag = pickBool(body, /^(is_?)?unlimited(_active|_access)?$/i)
    const plan = pickString(body, /^(plan|plan_name|package|package_name|subscription|subscription_type|tier|product)$/i)
    const until = pickString(body, /(unlimited_until|expire[sd]?_at|expiry|valid_until|active_until|end_date|until)$/i)
    const balance = pickNumber(body, /^(credit|credits|balance|remaining_credits|credit_balance)$/i)
    const telegramId = pickString(body, /^(telegram_id|telegram_?user_?id|user_id)$/i)
    const email = pickString(body, /^(email|mail)$/i)

    let untilMs: number | null = null
    if (until) {
      const t = Date.parse(until)
      untilMs = Number.isNaN(t) ? null : t
    }
    const expiredByDate = untilMs != null && untilMs < Date.now()
    const planLooksUnlimited = !!plan && /unlimited/i.test(plan)
    const unlimited = !expiredByDate && (
      unlimitedFlag === true || planLooksUnlimited || (untilMs != null && unlimitedFlag !== false)
    )

    return {
      ok: true,
      active: !expiredByDate,
      unlimited,
      plan,
      until,
      untilMs,
      balance,
      telegramId,
      email,
      error: expiredByDate ? 'Masa berlaku paket sudah berakhir' : undefined,
      transient: false,
      status: res.status,
    }
  } catch (err: any) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    return {
      ...EMPTY_SESSION,
      // Timeout/koneksi putus bukan tanda cookie mati — tandai transient supaya
      // pemanggil tidak mencabut status key sesi ini.
      transient: true,
      error: timedOut ? `Timeout cek sesi ARKX Nxbot (${Math.round(timeoutMs / 1000)}s)` : (err?.message || 'Network error'),
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// PERINGATAN DINI SESI (dipakai pemantau latar belakang & badge jalur)
// ═══════════════════════════════════════════════════════════════════
// Logikanya sengaja murni (tanpa store/efek) supaya bisa diuji langsung dan
// dipakai ulang oleh pemantau (nexabotSessionMonitor.ts) maupun badge jalur.

export type NexabotSessionWarningLevel = 'expired' | 'expiring' | 'stale'

export interface NexabotSessionWarning {
  level: NexabotSessionWarningLevel
  /** Pesan siap ditampilkan sebagai toast. */
  message: string
  /** Isi browser notification. */
  body: string
  /** Sisa waktu sampai paket berakhir (null kalau tidak diketahui). */
  remainingMs: number | null
}

/** Peringatan lebih awal: paket Unlimited berakhir kurang dari 24 jam lagi. */
export const NEXABOT_EXPIRING_WINDOW_MS = 24 * 60 * 60 * 1000
/** Cookie yang tidak pernah diperbarui selama ini dianggap "mungkin basi". */
export const NEXABOT_STALE_COOKIE_MS = 24 * 60 * 60 * 1000
/** Paket yang baru lewat < 12 jam: tanggal bisa saja masih "hari ini" lokal. */
const NEXABOT_FRESH_EXPIRY_MS = 12 * 60 * 60 * 1000

/** "3 jam", "25 menit", "2 hari" — dipakai pesan toast & badge jalur. */
export function formatNexabotDuration(ms: number): string {
  if (ms <= 0) return 'sudah berakhir'
  const mins = Math.max(1, Math.round(ms / 60000))
  if (mins < 60) return `${mins} menit`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours} jam`
  return `${Math.round(hours / 24)} hari`
}

/**
 * Turunkan peringatan dini dari hasil probe sesi.
 *
 * Mengembalikan null kalau tidak ada yang perlu diperingatkan — termasuk saat
 * probe gagal (`ok:false`): status yang tidak terbaca sudah ditampilkan jujur di
 * badge jalur, jadi tidak perlu jadi toast berulang.
 *
 * Deteksi memakai data yang benar-benar tersedia: `until`/`untilMs` (tanggal
 * berakhir paket) dan `cookiesAt` (kapan cookie terakhir berubah) sebagai proxy
 * umur cookie — cookie sesi tidak mengirim `Expires` ke klien.
 */
export function nexabotSessionWarning(
  session: NexabotSessionInfo | null,
  opts: { cookiesAt?: number | null; now?: number } = {}
): NexabotSessionWarning | null {
  if (!session || !session.ok) return null
  const now = opts.now ?? Date.now()

  if (!session.active) {
    const untilMs = session.untilMs
    const baruSaja = untilMs != null && now - untilMs < NEXABOT_FRESH_EXPIRY_MS
    return {
      level: 'expired',
      message: baruSaja
        ? `⚠️ Masa berlaku paket Unlimited ARKX Nxbot baru saja berakhir (${session.until}). Login ulang di nexabot.id agar generate tetap tanpa potong kredit — kalau tidak, generate otomatis beralih ke API key (0,3 cr/video Omni Flash 1.2).`
        : '⚠️ Sesi Unlimited ARKX Nxbot sudah kedaluwarsa. Perbarui cookie (extension ARKX Nxbot / login ulang di nexabot.id) — tanpa itu generate otomatis beralih ke API key pay-as-you-go (0,3 cr/video Omni Flash 1.2).',
      body: 'Sesi Unlimited ARKX Nxbot berakhir. Login ulang / perbarui cookie sebelum generate berikutnya.',
      remainingMs: untilMs != null ? untilMs - now : null,
    }
  }

  const remainingMs = session.untilMs != null ? session.untilMs - now : null
  if (remainingMs != null && remainingMs <= NEXABOT_EXPIRING_WINDOW_MS) {
    return {
      level: 'expiring',
      message: `⏳ Sesi Unlimited ARKX Nxbot berakhir ${formatNexabotDuration(remainingMs)} lagi${session.until ? ` (${session.until})` : ''}. Perbarui cookie sebelum menjalankan generate panjang — kalau sesi mati di tengah job, generate otomatis beralih ke API key (0,3 cr/video Omni Flash 1.2).`,
      body: `Paket Unlimited berakhir ${formatNexabotDuration(remainingMs)} lagi. Perbarui cookie sesi lewat extension ARKX Nxbot.`,
      remainingMs,
    }
  }

  const cookiesAt = opts.cookiesAt ?? null
  if (cookiesAt && now - cookiesAt >= NEXABOT_STALE_COOKIE_MS) {
    const age = formatNexabotDuration(now - cookiesAt)
    return {
      level: 'stale',
      message: `🍪 Cookie sesi ARKX Nxbot sudah ${age} tidak diperbarui. Pastikan extension ARKX Nxbot / tab nexabot.id tetap terbuka — kalau sesi mati di tengah job, generate otomatis beralih ke API key pay-as-you-go (0,3 cr/video Omni Flash 1.2).`,
      body: `Cookie sesi ARKX Nxbot berumur ${age}. Buka nexabot.id agar extension mengirim cookie segar.`,
      remainingMs,
    }
  }

  return null
}

// ═══════════════════════════════════════════════════════════════════
// SUBMIT VIDEO GENERATION
// ═══════════════════════════════════════════════════════════════════

export type NexabotMode = 't2v' | 'sfv' | 'i2v' | 'r2v' | 'extend' | 'img' | 'music' | 'tts'

export interface NexabotSubmitParams {
  mode: NexabotMode
  prompt: string
  ratio?: number       // 1 = 16:9, 2 = 9:16 (video + extend)
  aspect?: number      // img: 1 = 1:1, 2 = 16:9, 5 = 9:16 (docs & /api/v1/modes)
  voice?: string       // untuk tts (default upstream: Achernar)
  media?: string[]     // base64 data URI
  /**
   * Referensi gambar sebagai data URI — EKSPERIMEN Des 2026: dikirim
   * BERSAMA `media` saat fallback job edit ber-referensi (jalur /image
   * timeout 524). Dokumen /api/v1/api mode img tidak mencantumkan parameter
   * ini, tapi endpoint web internal juga tidak terdokumentasi dan ternyata
   * ada — jadi dites apakah upstream menghormatinya.
   */
  images?: string[]
  refs?: string[]
  reference_images?: string[]
  references?: string[]
  /** 720 | 1080 — hanya mode video (t2v/sfv/i2v/r2v); lihat GET /api/v1/modes.
   *  Extend SELALU 1080p — parameter resolution diabaikan upstream. */
  resolution?: number
  /**
   * Durasi video dalam detik — mode Google Vids t2v/sfv/i2v/extend
   * (docs nexabot.id/api-docs: default 15 detik, rentang 1–60).
   * Diabaikan untuk mode lain (r2v mengikuti video sumber, Omni Lama
   * berdurasi tetap 10 detik di upstream).
   */
  duration?: number
  /**
   * ID Telegram yang ditagihkan (parameter resmi ARKX Nxbot: "user id for credit
   * billing"). Kalau kosong, ARKX Nxbot memakai akun default milik API key.
   * Paket Unlimited ARKX Nxbot terikat ke akun Telegram — isi ini dengan akun
   * pemilik paket supaya request ditagihkan ke akun tersebut.
   */
  telegramId?: string
  /**
   * Id model video upstream: 'omni_flash' | 'omni_lama'. OPSIONAL — untuk
   * mode video upstream memakai default `omni_flash` (Omni Flash 1.2), jadi
   * jalur umum tidak perlu mengirimnya. Field ini dipakai Omni Lama 10s
   * (`omni_lama`) dari katalog Image to Video. Nilai 'omni_flash' tidak
   * pernah ikut dikirim (sama dengan default).
   */
  model?: string
}

export interface NexabotSubmitResult {
  ok: boolean
  jobId?: string
  status?: string
  downloadUrl?: string
  creditCost?: number
  creditBalance?: number
  estSeconds?: number
  model?: string
  modelLabel?: string
  resolution?: string | number
  duration?: number
  /** Rasio yang diakui upstream pada respons submit (premium). */
  aspectRatio?: string
  unlimited?: boolean
  error?: string
}

export async function submitNexabot(
  params: NexabotSubmitParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotRetryOptions = {}
): Promise<NexabotSubmitResult> {
  const {
    maxAttempts = NEXABOT_SUBMIT_RETRY.attempts,
    baseMs = NEXABOT_SUBMIT_RETRY.baseMs,
    maxMs = NEXABOT_SUBMIT_RETRY.maxMs,
    budgetMs = NEXABOT_SUBMIT_RETRY.budgetMs,
    queueBudgetMs = NEXABOT_SUBMIT_RETRY.queueBudgetMs,
    random,
    onRetry,
  } = opts
  const mulai = Date.now()
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  const session = !!cookies
  if (!apiKey && !cookies && !auth.master) {
    throw new Error('ARKX Nxbot: tidak ada API key / cookie session yang valid — cek format di halaman Providers')
  }

  // Video to Reference Omni Flash 1.2: kontrak distabilkan di satu helper
  // bersama — prompt wajib, media[0] video + media[1] gambar opsional,
  // rasio 16:9/9:16, resolusi 720/1080, duration diabaikan.
  const r2v = params.mode === 'r2v'
    ? normalizeOmniR2vPayload({
        mode: params.mode,
        prompt: params.prompt,
        media: params.media,
        ratio: params.ratio,
        resolution: params.resolution,
        duration: params.duration,
        model: params.model,
      })
    : null
  if (r2v && 'error' in r2v) throw new Error(r2v.error)

  const body: Record<string, any> = r2v && r2v.ok
    ? { ...r2v.payload }
    : {
        mode: params.mode,
        prompt: params.prompt,
      }
  if (!r2v) {
    if (params.ratio !== undefined) body.ratio = params.ratio
    if (params.aspect !== undefined) body.aspect = params.aspect
    if (params.voice) body.voice = params.voice
    if (params.media) body.media = params.media
    // EKSPERIMEN Des 2026 (lihat `images` di NexabotSubmitParams): referensi
    // mode img sebagai `images`, bersama `media` — salah satu yang dihormati
    // upstream. Hanya dikirim bila ada isinya.
    if (params.images?.length) body.images = params.images
    if (params.refs?.length) body.refs = params.refs
    if (params.reference_images?.length) body.reference_images = params.reference_images
    if (params.references?.length) body.references = params.references
    // Resolusi video (720|1080) — mode video saja; img/music/tts menolaknya.
    if (params.resolution !== undefined && ['t2v', 'sfv', 'i2v'].includes(params.mode)) {
      body.resolution = params.resolution
    }
  }
  // Durasi video (detik) — mode Google Vids t2v/sfv/i2v/extend saja; docs
  // nexabot.id/api-docs: default 15 detik, rentang 1–60. r2v mengikuti
  // durasi video sumber dan Omni Lama berdurasi tetap di upstream.
  if (params.duration !== undefined && ['t2v', 'sfv', 'i2v', 'extend'].includes(params.mode)) {
    body.duration = Math.min(60, Math.max(1, Math.round(params.duration)))
  }
  // telegram_id hanya dipakai jalur API key (billing). Di mode session, akun
  // sudah ditentukan oleh cookie login.
  if (params.telegramId && !session) body.telegram_id = params.telegramId
  // `model` hanya dikirim kalau BUKAN default upstream (`omni_flash`) — lima
  // mode Omni Flash cukup jalan tanpa field ini. Yang mengirim nilai
  // non-default: Omni Lama 10s ('omni_lama') dari katalog Image to Video.
  if (params.model && params.model !== 'omni_flash') body.model = params.model

  // Mode session → endpoint web /generate (menghormati paket Unlimited).
  // Mode API key → /submit (pay-as-you-go: 0,3 cr/video Omni Flash 1.2,
  // 0,2 cr Omni Lama 10s, 0,15 cr request non-video).
  const endpoint = session ? `${NEXABOT_BASE}/generate` : `${NEXABOT_BASE}/submit`
  console.log(`[nexabot] Submit ${params.mode} via ${session ? 'session(cookie)' : 'api-key'}: ${params.prompt.slice(0, 50)}...`)

  const attempts = Math.max(1, maxAttempts)
  // Loop TIDAK dibatasi `attempts`: 429 dari antrean relay boleh diulang selama
  // anggaran antreannya masih ada (relay yang tahu kapan lane bebas).
  let attempt = 0
  let identitasDiperbarui = 0
  while (true) {
    attempt++
    let res: Response
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(auth),
          ...(await appAuthHeadersFresh()),
        },
        body: JSON.stringify(body),
      })
    } catch (err) {
      // Fetch gagal total (koneksi putus/timeout): jangan diulang otomatis —
      // job bisa saja sudah terbentuk sebelum koneksi mati. Pesan mentah
      // browser ("Failed to fetch") diterjemahkan jadi keterangan yang jelas.
      throw new Error(nexabotSubmitFetchErrorMessage(err))
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      // Yang ditolak relay adalah SESI APP kita (access token 15 menit mati —
      // tab yang dibekukan browser tidak menjalankan tick perpanjangan sesi di
      // App.tsx), bukan kunci ARKX Nxbot. Segarkan sesi, lalu ulangi request ini.
      if (isNexabotRelayIdentityError(res.status, errText)) {
        if (identitasDiperbarui < MAKS_ULANG_IDENTITAS && (await segarkanSesiApp())) {
          identitasDiperbarui++
          continue
        }
        throw new NexabotAppSessionError(
          'Sesi app kedaluwarsa — login ulang lalu generate lagi. Kunci ARKX Nxbot Anda tidak bermasalah, jadi jangan ganti API key.',
        )
      }
      if (res.status === 401 || res.status === 403) {
        if (auth.master) {
          throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot: kunci server ditolak (HTTP ${res.status})`)
        }
        throw new Error(session
          ? 'ARKX Nxbot: session cookie kedaluwarsa — login ulang di nexabot.id lalu paste cookie baru'
          : 'ARKX Nxbot: API key tidak valid')
      }
      if (res.status === 402) {
        // Jalur kunci server memakai 402 untuk tiket pembayaran yang tidak sah
        // (bukan kredit upstream) — pesannya harus sampai apa adanya.
        if (auth.master) throw new Error(jsonErrorMessage(errText) || 'ARKX Nxbot: pembayaran generate belum terverifikasi server')
        throw new Error('ARKX Nxbot: Kredit tidak cukup (perlu 0.15)')
      }

      // Retry HANYA untuk 429. Upstream menolak permintaan rate-limited tanpa
      // membuat job, jadi mengulang tidak menghasilkan job/kredit ganda. Untuk
      // 5xx & timeout kita sengaja TIDAK mengulang: job bisa saja sudah terbentuk
      // di sana (kredit 0.15 hangus dua kali kalau asal ulang).
      //
      // 429 dari antrean relay (queued: true) juga diulang: relay sudah menahan
      // permintaan ini selama slot antreannya sendiri, jadi klien hanya perlu
      // bersabar sampai giliran kosong — bukan menganggapnya kegagalan.
      if (res.status === 429) {
        const keputusan = nexabotSubmit429Decision({
          attempt,
          attempts,
          retryAfterHeader: res.headers.get('retry-after'),
          errText,
          antrianSendiri: isAntreanRelay(errText),
          sisaBudgetMs: budgetMs - (Date.now() - mulai),
          sisaQueueBudgetMs: queueBudgetMs - (Date.now() - mulai),
          sudahMenungguMs: Date.now() - mulai,
          opts: { baseMs, maxMs, random },
        })
        if (keputusan.ulang) {
          onRetry?.({ attempt, status: res.status, delayMs: keputusan.delayMs, message: keputusan.message })
          console.warn(`[nexabot] Submit ${res.status} (${keputusan.message}) — coba lagi dalam ${Math.round(keputusan.delayMs / 1000)}s`)
          await sleep(keputusan.delayMs)
          continue
        }
        throw new Error(keputusan.akhir || `ARKX Nxbot: ${keputusan.message}`)
      }

      // 503 throttle "Server gambar sedang dibatasi upstream" = ditolak SEBELUM
      // job dibuat (hitungan mundur di body) → aman diulang terjadwal.
      if (res.status === 503) {
        const waitSeconds = parseNexabotThrottleSeconds(errText)
        if (waitSeconds != null) throw new NexabotThrottleError(waitSeconds)
      }

      // Kunci server: relay menolak dengan alasan kelayakan (saldo kosong,
      // batas harian, kunci induk dimatikan). Tampilkan alasan itu apa adanya.
      if (auth.master) {
        throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot HTTP ${res.status}: ${errText.slice(0, 200)}`)
      }

      throw new Error(`ARKX Nxbot HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }

    const data = await res.json()
    if (!data.ok) {
      throw new Error(data.error || 'ARKX Nxbot: Submit gagal')
    }

    return {
      ok: true,
      jobId: data.job_id,
      status: data.status,
      downloadUrl: data.download_url,
      creditCost: data.credit_cost,
      creditBalance: data.credit_balance,
      estSeconds: data.est_seconds,
      model: data.model,
      modelLabel: data.model_label,
      resolution: data.resolution,
      duration: data.duration,
      unlimited: data.unlimited,
    }
  }
}

/**
 * Submit Veo 3.1 (endpoint khusus /api/v1/veo lewat relay /veo).
 * Mode t2v/i2v (1-3 gambar), durasi 4/6/8 detik, rasio 1=16:9 / 2=9:16.
 * Khusus API key / kunci server — sesi cookie tidak diterima upstream.
 * 429 (slot paket penuh / jeda 5 detik) aman diulang: belum ada job.
 */
export async function submitNexabotVeo(
  params: { mode: 't2v' | 'i2v'; prompt: string; duration?: number; ratio?: number; media?: string[] },
  authOverride?: NexabotAuth | string,
  opts: NexabotRetryOptions = {}
): Promise<NexabotSubmitResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !auth.master) {
    throw new Error(cookies
      ? 'Veo 3.1 butuh API key ARKX Nxbot — sesi cookie tidak diterima. Tambahkan API key di halaman Providers atau top up saldo ARKX Nxbot.'
      : 'ARKX Nxbot: tidak ada API key yang valid — cek halaman Providers')
  }
  const body: Record<string, any> = {
    mode: params.mode,
    prompt: params.prompt,
    duration: params.duration ?? 8,
    ratio: params.ratio ?? 1,
  }
  if (params.media?.length) body.media = params.media

  const maxAttempts = Math.max(1, opts.maxAttempts ?? 24)
  for (let attempt = 1; ; attempt++) {
    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}/veo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
        body: JSON.stringify(body),
      })
    } catch (err) {
      throw new Error(nexabotSubmitFetchErrorMessage(err))
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      if (res.status === 429 && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000
        opts.onRetry?.({ attempt, status: 429, delayMs, message: jsonErrorMessage(errText) || 'slot Veo penuh / jeda submit' })
        await sleep(delayMs)
        continue
      }
      if (res.status === 402) throw new Error(jsonErrorMessage(errText) || 'ARKX Nxbot: kredit tidak cukup untuk Veo 3.1 (perlu 0,05 kredit atau paket Veo Unlimited)')
      if (res.status === 503) throw new Error(jsonErrorMessage(errText) || 'Veo 3.1 sedang tidak tersedia di ARKX Nxbot — coba lagi nanti, saldo tidak terpotong.')
      throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot Veo HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }
    const data = await res.json()
    if (!data.ok) throw new Error(data.error || 'ARKX Nxbot Veo: submit gagal')
    return {
      ok: true,
      jobId: data.job_id,
      status: data.status,
      downloadUrl: data.download_url,
      creditCost: data.credit_cost,
      creditBalance: data.credit_balance,
      estSeconds: data.est_seconds,
      model: data.model,
      modelLabel: data.model_label,
      duration: data.duration,
      unlimited: data.unlimited,
    }
  }
}

export type NexabotNexavidsMode = 't2v' | 'i2v' | 'r2v' | 'extend' | 'img'

export interface NexabotNexavidsParams {
  mode: NexabotNexavidsMode
  prompt: string
  /** 9:16 | 16:9 | 1:1 | 4:3 | 3:4 | 21:9 | 2:3 | 3:2 (default video 16:9, img 1:1). */
  aspectRatio?: string
  /** Video saja: 4–30 detik (extend = tambahan). Diabaikan untuk img. */
  durationSec?: number
  /** Data URI gambar (i2v wajib 1–20; img/r2v/extend opsional). */
  images?: string[]
  /** Data URI video referensi (r2v wajib 1–5). */
  referenceVideos?: string[]
  /** Data URI video sumber (extend wajib). */
  previousVideo?: string
}

/**
 * Submit ARKXVids 2.0 (POST /api/v1/premium model nexavids lewat relay
 * /nexavids): Premium — 0,5 Premium Credit per generate, HANYA API key
 * (kunci server / API key pribadi), sesi cookie tidak diterima. 429 aman
 * diulang (belum ada job); selain itu tanpa retry (menghindari job ganda).
 */
export async function submitNexabotNexavids(
  params: NexabotNexavidsParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotRetryOptions = {}
): Promise<NexabotSubmitResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !auth.master) {
    throw new Error(cookies
      ? 'ARKXVids 2.0 butuh API key ARKX Nxbot dengan Premium Credit — sesi cookie tidak diterima. Tambahkan API key di halaman Providers atau pakai kunci server.'
      : 'ARKX Nxbot: tidak ada API key yang valid — cek halaman Providers')
  }
  // Prompt ARKXVids 2.0 maks 12.000 karakter (docs resmi) — gagal cepat di
  // klien dengan pesan jelas, bukan ditolak relay setelah upload media.
  const prompt = String(params.prompt || '').trim()
  if (!prompt) throw new Error('ARKXVids 2.0: prompt wajib diisi')
  if (prompt.length > 12000) {
    throw new Error(`ARKXVids 2.0: prompt ${prompt.length.toLocaleString('id-ID')} karakter — maksimal 12.000 karakter.`)
  }
  // Kombinasi media terlarang ditolak di klien juga — jangan sampai lampiran
  // dibuang diam-diam di relay/upstream.
  if (params.mode === 't2v' && (params.images?.length || params.referenceVideos?.length || params.previousVideo)) {
    throw new Error('ARKXVids 2.0 mode t2v tidak menerima lampiran — pakai mode i2v/r2v/extend/img untuk media.')
  }
  if ((params.mode === 'i2v' || params.mode === 'img') && (params.referenceVideos?.length || params.previousVideo)) {
    throw new Error(`ARKXVids 2.0 mode ${params.mode} tidak menerima video — pakai mode r2v/extend.`)
  }
  if (params.mode === 'extend' && params.referenceVideos?.length) {
    throw new Error('ARKXVids 2.0 mode extend hanya 1 video sumber (previous_video), tanpa video referensi.')
  }
  if (params.mode === 'r2v' && params.previousVideo) {
    throw new Error('ARKXVids 2.0 mode r2v tidak menerima previous_video — pakai mode extend.')
  }
  const body: Record<string, any> = {
    mode: params.mode,
    prompt,
    aspect_ratio: params.aspectRatio || (params.mode === 'img' ? '1:1' : '16:9'),
  }
  if (params.mode !== 'img') body.duration_sec = params.durationSec ?? 10
  if (params.images?.length) body.images = params.images
  if (params.referenceVideos?.length) body.reference_videos = params.referenceVideos
  if (params.previousVideo) body.previous_video = params.previousVideo

  const maxAttempts = Math.max(1, opts.maxAttempts ?? 24)
  for (let attempt = 1; ; attempt++) {
    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}/nexavids`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
        body: JSON.stringify(body),
      })
    } catch (err) {
      throw new Error(nexabotSubmitFetchErrorMessage(err))
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      if (res.status === 429 && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000
        opts.onRetry?.({ attempt, status: 429, delayMs, message: jsonErrorMessage(errText) || 'slot ARKXVids penuh / jeda submit' })
        await sleep(delayMs)
        continue
      }
      // 503 Premium Generator (docs): model/gateway sesaat tidak tersedia
      // atau user record sibuk, Premium Credit TIDAK disimpan/dipotong —
      // penolakan sebelum job, jadi aman diulang beberapa kali. Dulu
      // langsung gagal di depan member padahal percobaan berikutnya jalan.
      if (res.status === 503 && attempt <= 3) {
        const delayMs = attempt * 10_000
        opts.onRetry?.({ attempt, status: 503, delayMs, message: jsonErrorMessage(errText) || 'ARKXVids 2.0 sesaat tidak tersedia di upstream' })
        await sleep(delayMs)
        continue
      }
      if (res.status === 402) throw new Error(jsonErrorMessage(errText) || 'Premium Credit ARKX Nxbot tidak cukup atau sudah kedaluwarsa untuk ARKXVids 2.0 (perlu 0,5 Premium Credit) — top up di nexabot.id/credits#premium-credit.')
      if (res.status === 503) throw new Error(jsonErrorMessage(errText) || 'ARKXVids 2.0 sedang tidak tersedia — coba lagi nanti, saldo tidak terpotong.')
      throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot ARKXVids HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }
    const data = await res.json()
    if (!data.ok) throw new Error(data.error || 'ARKX Nxbot ARKXVids: submit gagal')
    return {
      ok: true,
      jobId: data.job_id,
      status: data.status,
      downloadUrl: data.download_url,
      creditCost: data.credit_cost,
      creditBalance: data.premium_credit_balance,
      estSeconds: data.est_seconds,
      model: data.model,
      modelLabel: data.model_label,
      duration: data.duration_sec,
      aspectRatio: typeof data.aspect_ratio === 'string' ? data.aspect_ratio : undefined,
    }
  }
}

// ─── HappyWAN 2.0 (endpoint khusus /happywan) ──────────────────────────────
// Premium Credit 0,5 (10 dtk) / 0,75 (15 dtk) upstream; member ditagih
// Rp500/Rp1.000 lewat wallet (happywan / happywan_15s). Khusus API key.

export type NexabotHappywanMode = 't2v' | 'i2v' | 'r2v' | 'v2v'

export interface NexabotHappywanParams {
  mode: NexabotHappywanMode
  prompt?: string
  /** 16:9 | 9:16 | 4:3 | 3:4 | 21:9 | 1:1 (t2v/r2v; default 16:9). */
  aspectRatio?: string
  /** 10 atau 15 detik (default 10). */
  durationSec?: 10 | 15
  /** i2v: frame pertama (data URI gambar). */
  image?: string
  /** i2v: frame akhir opsional. */
  lastFrame?: string
  /** v2v: video sumber (data URI video). */
  video?: string
  referenceImages?: string[]
  referenceVideos?: string[]
  referenceAudios?: string[]
}

/**
 * Submit HappyWAN 2.0 (endpoint khusus /api/v1/happywan lewat relay
 * /happywan): Premium Credit, HANYA API key (kunci server / API key pribadi),
 * sesi cookie tidak diterima. 429 aman diulang (belum ada job).
 */
export async function submitNexabotHappywan(
  params: NexabotHappywanParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotRetryOptions = {}
): Promise<NexabotSubmitResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !auth.master) {
    throw new Error(cookies
      ? 'HappyWAN butuh API key ARKX Nxbot dengan Premium Credit — sesi cookie tidak diterima. Tambahkan API key di halaman Providers atau pakai kunci server.'
      : 'ARKX Nxbot: tidak ada API key yang valid — cek halaman Providers')
  }
  const prompt = String(params.prompt || '').trim()
  if (prompt.length > 4000) {
    throw new Error(`HappyWAN: prompt ${prompt.length.toLocaleString('id-ID')} karakter — maksimal 4.000 karakter.`)
  }
  const body: Record<string, any> = {
    mode: params.mode,
    duration_sec: params.durationSec === 15 ? 15 : 10,
  }
  if (prompt) body.prompt = prompt
  if (params.aspectRatio) body.aspect_ratio = params.aspectRatio
  if (params.image) body.image = params.image
  if (params.lastFrame) body.last_frame = params.lastFrame
  if (params.video) body.video = params.video
  if (params.referenceImages?.length) body.reference_images = params.referenceImages
  if (params.referenceVideos?.length) body.reference_videos = params.referenceVideos
  if (params.referenceAudios?.length) body.reference_audios = params.referenceAudios

  const maxAttempts = Math.max(1, opts.maxAttempts ?? 24)
  for (let attempt = 1; ; attempt++) {
    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}/happywan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
        body: JSON.stringify(body),
      })
    } catch (err) {
      throw new Error(nexabotSubmitFetchErrorMessage(err))
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      if (res.status === 429 && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000
        opts.onRetry?.({ attempt, status: 429, delayMs, message: jsonErrorMessage(errText) || 'slot HappyWAN penuh / jeda submit' })
        await sleep(delayMs)
        continue
      }
      if (res.status === 402) throw new Error(jsonErrorMessage(errText) || 'Premium Credit ARKX Nxbot tidak cukup atau sudah kedaluwarsa untuk HappyWAN (0,5 untuk 10 dtk / 0,75 untuk 15 dtk) — top up di nexabot.id/credits#premium-credit.')
      if (res.status === 503) throw new Error(jsonErrorMessage(errText) || 'HappyWAN sedang tidak tersedia — coba lagi nanti, saldo tidak terpotong.')
      throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot HappyWAN HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }
    const data = await res.json()
    if (!data.ok) throw new Error(data.error || 'ARKX Nxbot HappyWAN: submit gagal')
    return {
      ok: true,
      jobId: data.job_id,
      status: data.status,
      downloadUrl: data.download_url,
      creditCost: data.credit_cost,
      creditBalance: data.premium_credit_balance,
      estSeconds: data.est_seconds,
      model: data.model,
      modelLabel: data.model_label,
      duration: data.duration_sec,
    }
  }
}

// ─── Seedance 2.5 Flash (endpoint khusus /seedance25flash) ────────────────
// Docs resmi 23 Des 2026 (POST /api/v1/premium, model seedance25flash):
// 1 Premium Credit per video; member ditagih Rp2.000 (2 kredit) lewat wallet
// (seedance25flash_<mode>). Mode t2v/i2v/r2v, 4–25 detik (720p maks 12),
// 480p/720p, audio opsional, HANYA gambar (maks 10). Khusus API key.

export type NexabotSeedance25FlashMode = 't2v' | 'i2v' | 'r2v'

export interface NexabotSeedance25FlashParams {
  mode: NexabotSeedance25FlashMode
  prompt: string
  /** 16:9 | 9:16 | 1:1 | 4:3 | 3:4 | 21:9 | 9:21 | adaptive (default 16:9). */
  aspectRatio?: string
  /** 4–25 detik (default 10; 720p maks 12). */
  durationSec?: number
  /** 480p | 720p (default 480p). */
  resolution?: '480p' | '720p'
  /** Audio hasil (default true di upstream). */
  audio?: boolean
  /** i2v/r2v: gambar referensi (data URI gambar, maks 10). */
  images?: string[]
}

/**
 * Submit Seedance 2.5 Flash lewat relay /seedance25flash (API Premium
 * Generator resmi). Premium Credit, HANYA API key. 429 aman diulang (belum
 * ada job).
 */
export async function submitNexabotSeedance25Flash(
  params: NexabotSeedance25FlashParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotRetryOptions = {}
): Promise<NexabotSubmitResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !auth.master) {
    throw new Error(cookies
      ? 'Seedance 2.5 Flash butuh API key ARKX Nxbot dengan Premium Credit — sesi cookie tidak diterima. Tambahkan API key di halaman Providers atau pakai kunci server.'
      : 'ARKX Nxbot: tidak ada API key yang valid — cek halaman Providers')
  }
  const prompt = String(params.prompt || '').trim()
  if (!prompt) throw new Error('Seedance 2.5 Flash: prompt wajib diisi.')
  if (prompt.length > 2500) {
    throw new Error(`Seedance 2.5 Flash: prompt ${prompt.length.toLocaleString('id-ID')} karakter — maksimal 2.500 karakter.`)
  }
  const durasi = Math.round(Number(params.durationSec ?? 10))
  if (!Number.isFinite(durasi) || durasi < 4 || durasi > 25) throw new Error('Seedance 2.5 Flash: durasi harus 4–25 detik.')
  if (params.resolution === '720p' && durasi > 12) throw new Error('Seedance 2.5 Flash: 720p maksimal 12 detik (480p sampai 25 detik).')
  const body: Record<string, any> = {
    mode: params.mode,
    prompt,
    duration_sec: durasi,
    resolution: params.resolution || '480p',
  }
  if (params.aspectRatio) body.aspect_ratio = params.aspectRatio
  if (params.audio !== undefined) body.audio = params.audio
  if (params.images?.length) body.images = params.images

  const maxAttempts = Math.max(1, opts.maxAttempts ?? 24)
  for (let attempt = 1; ; attempt++) {
    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}/seedance25flash`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
        body: JSON.stringify(body),
      })
    } catch (err) {
      throw new Error(nexabotSubmitFetchErrorMessage(err))
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      if (res.status === 429 && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000
        opts.onRetry?.({ attempt, status: 429, delayMs, message: jsonErrorMessage(errText) || 'slot Seedance penuh / jeda submit' })
        await sleep(delayMs)
        continue
      }
      if (res.status === 402) throw new Error(jsonErrorMessage(errText) || 'Premium Credit ARKX Nxbot tidak cukup atau sudah kedaluwarsa untuk Seedance 2.5 Flash (1 kredit) — top up di nexabot.id/credits#premium-credit.')
      if (res.status === 503) throw new Error(jsonErrorMessage(errText) || 'Seedance 2.5 Flash sedang tidak tersedia — coba lagi nanti, saldo tidak terpotong.')
      throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot Seedance 2.5 Flash HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }
    const data = await res.json()
    if (!data.ok) throw new Error(data.error || 'ARKX Nxbot Seedance 2.5 Flash: submit gagal')
    return {
      ok: true,
      jobId: data.job_id,
      status: data.status,
      downloadUrl: data.download_url,
      creditCost: data.credit_cost,
      creditBalance: data.premium_credit_balance,
      estSeconds: data.est_seconds,
      model: data.model,
      modelLabel: data.model_label,
      duration: data.duration_sec,
    }
  }
}


// ─── Premium Beta (54 model, relay /premium-beta) ────────────────────────
// Flat 0,75 Premium Credit upstream; member Rp1.000. Khusus API key.
export interface NexabotPremiumBetaParams {
  model: string
  mode: string
  prompt: string
  aspectRatio?: string
  durationSec?: number
  resolution?: string
  images?: string[]
  referenceVideos?: string[]
  referenceAudios?: string[]
}

export async function submitNexabotPremiumBeta(
  params: NexabotPremiumBetaParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotRetryOptions = {}
): Promise<NexabotSubmitResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !auth.master) {
    throw new Error(cookies
      ? 'Premium Beta butuh API key ARKX Nxbot dengan Premium Credit — sesi cookie tidak diterima. Tambahkan API key di halaman Providers atau pakai kunci server.'
      : 'ARKX Nxbot: tidak ada API key yang valid — cek halaman Providers')
  }
  const prompt = String(params.prompt || '').trim()
  if (!prompt && premiumBetaModel(params.model)?.promptMode === 'required') throw new Error('Premium Beta: prompt wajib diisi.')
  const body: Record<string, any> = {
    model: params.model,
    mode: params.mode,
    prompt,
    duration_seconds: Math.round(Number(params.durationSec ?? 5)),
  }
  if (params.aspectRatio) body.aspect_ratio = params.aspectRatio
  if (params.resolution) body.resolution = params.resolution
  if (params.images?.length) body.images = params.images
  if (params.referenceVideos?.length) body.reference_videos = params.referenceVideos
  if (params.referenceAudios?.length) body.reference_audios = params.referenceAudios
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 24)
  for (let attempt = 1; ; attempt++) {
    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}/premium-beta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
        body: JSON.stringify(body),
      })
    } catch (err) {
      throw new Error(nexabotSubmitFetchErrorMessage(err))
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      if (res.status === 429 && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000
        opts.onRetry?.({ attempt, status: 429, delayMs, message: jsonErrorMessage(errText) || 'slot Premium Beta penuh / jeda submit' })
        await sleep(delayMs)
        continue
      }
      if (res.status === 402) throw new Error(jsonErrorMessage(errText) || 'Premium Credit ARKX Nxbot tidak cukup untuk Premium Beta (0,75 kredit) — top up di nexabot.id/credits#premium-credit.')
      // Body non-JSON (HTML gateway) tidak pernah ditampilkan mentah.
      throw new Error(jsonErrorMessage(errText) || (res.status >= 500
        ? 'Server penyedia sedang sibuk/timeout sesaat — coba lagi, saldo yang terpotong dikembalikan otomatis bila job tidak terbentuk.'
        : `Premium Beta ditolak penyedia (HTTP ${res.status}) — coba lagi.`))
    }
    const data = await res.json()
    if (!data.ok) throw new Error(data.error || 'ARKX Nxbot Premium Beta: submit gagal')
    return {
      ok: true,
      jobId: data.job_id,
      status: data.status,
      downloadUrl: data.download_url,
      creditCost: data.credit_cost,
      creditBalance: data.premium_credit_balance,
      estSeconds: data.est_seconds,
      model: data.model,
      modelLabel: data.model_label,
      duration: data.duration_sec,
    }
  }
}

// ─── Model premium jalur web Premium Generator (relay /premium-web) ────
// HappyWan 45s 480p, Seedance 2.5 Flash 30s 480p, Kling Motion Control 3.0:
// belum ada endpoint API resmi, jadi relay meneruskan ke endpoint web
// /api/premium/generate dengan SESI COOKIE (akun server/member) — API key
// tidak diterima. Billing member 1,5 Premium Credit = Rp1.500.

export type NexabotPremiumWebModel = 'happywan45' | 'seedance25flash' | 'seedance26flash' | 'klingmotion3'
export type NexabotPremiumWebMode = 't2v' | 'i2v' | 'r2v' | 'motion'

export interface NexabotPremiumWebParams {
  model: NexabotPremiumWebModel
  mode: NexabotPremiumWebMode
  prompt: string
  /** 16:9 | 9:16 | 1:1 | 4:3 | 3:4 | 21:9 (happywan45/seedance; default 16:9). */
  aspectRatio?: string
  /** Kling Motion Control saja: 720p (default) atau 1080p. */
  resolution?: '720p' | '1080p'
  /** Data URI gambar (i2v 1-2; r2v opsional; motion tepat 1 gambar karakter). */
  images?: string[]
  /** Data URI video (r2v opsional; motion tepat 1 video gerakan). */
  referenceVideos?: string[]
}

const PREMIUM_WEB_PROMPT_MAKS: Record<NexabotPremiumWebModel, number> = {
  happywan45: 20000,
  seedance25flash: 30000,
  seedance26flash: 30000,
  klingmotion3: 2500,
}

const PREMIUM_WEB_LABEL: Record<NexabotPremiumWebModel, string> = {
  happywan45: 'HappyWan 45s 480p',
  seedance25flash: 'Seedance 2.5 Flash 30s 480p',
  seedance26flash: 'Seedance 2.6 25s 720p',
  klingmotion3: 'Kling Motion Control 3.0',
}

/**
 * Submit model premium jalur web lewat relay /premium-web. Hanya sesi
 * cookie (master server atau cookie member) — API key pribadi ditolak
 * relay dengan pesan jelas. 429 aman diulang (belum ada job).
 */
export async function submitNexabotPremiumWeb(
  params: NexabotPremiumWebParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotRetryOptions = {}
): Promise<NexabotSubmitResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  const label = PREMIUM_WEB_LABEL[params.model]
  if (!cookies && !auth.master) {
    throw new Error(apiKey
      ? `${label} butuh sesi cookie ARKX Nxbot — API key tidak diterima model premium jalur web. Pakai cookie sesi di halaman Providers atau generate lewat sesi cookie akun Premium Credit milik server (top up Premium Credit).`
      : 'ARKX Nxbot: tidak ada sesi cookie yang valid — cek halaman Providers')
  }
  const prompt = String(params.prompt || '').trim()
  if (!prompt) throw new Error(`${label}: prompt wajib diisi`)
  const promptMaks = PREMIUM_WEB_PROMPT_MAKS[params.model]
  if (prompt.length > promptMaks) {
    throw new Error(`${label}: prompt ${prompt.length.toLocaleString('id-ID')} karakter — maksimal ${promptMaks.toLocaleString('id-ID')} karakter.`)
  }
  const body: Record<string, any> = {
    model: params.model,
    mode: params.mode,
    prompt,
  }
  if (params.aspectRatio) body.aspect_ratio = params.aspectRatio
  if (params.resolution) body.resolution = params.resolution
  if (params.images?.length) body.images = params.images
  if (params.referenceVideos?.length) body.reference_videos = params.referenceVideos

  const maxAttempts = Math.max(1, opts.maxAttempts ?? 24)
  for (let attempt = 1; ; attempt++) {
    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}/premium-web`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
        body: JSON.stringify(body),
      })
    } catch (err) {
      throw new Error(nexabotSubmitFetchErrorMessage(err))
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      if (res.status === 429 && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000
        opts.onRetry?.({ attempt, status: 429, delayMs, message: jsonErrorMessage(errText) || `slot ${label} penuh / jeda submit` })
        await sleep(delayMs)
        continue
      }
      if (res.status === 402) throw new Error(jsonErrorMessage(errText) || `Premium Credit ARKX Nxbot tidak cukup atau sudah kedaluwarsa untuk ${label} (perlu 1,5 Premium Credit) — top up di nexabot.id/credits#premium-credit.`)
      if (res.status === 503) throw new Error(jsonErrorMessage(errText) || `${label} sedang tidak tersedia — coba lagi nanti, saldo tidak terpotong.`)
      throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot ${label} HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }
    const data = await res.json()
    if (!data.ok) throw new Error(data.error || `ARKX Nxbot ${label}: submit gagal`)
    return {
      ok: true,
      jobId: data.job_id,
      status: data.status,
      downloadUrl: data.download_url,
      creditCost: data.credit_cost,
      creditBalance: data.premium_credit_balance,
      estSeconds: data.est_seconds,
      model: data.model,
      modelLabel: data.model_label,
      duration: data.duration_sec ?? data.duration,
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// THROTTLE UPSTREAM (HTTP 503 "Server gambar sedang dibatasi upstream")
// ═══════════════════════════════════════════════════════════════════

/**
 * Ambil hitungan mundur (detik) dari body 503 throttle nexabot.id,
 * mis. `... Coba lagi dalam ~141s.` → 141. null kalau tidak ada.
 */
/**
 * Ambil jumlah detik tunggu dari pesan throttle ARKX Nxbot. Menangani dua format:
 *  - "coba lagi dalam ~30 s" / "coba lagi dalam 30 detik"
 *  - "Jeda mode unlimited: tunggu 1 menit 10 detik lagi sebelum generate berikutnya"
 *  - "Jeda mode unlimited: tunggu 45 detik lagi ..."
 *
 * Kalau tidak dikenali, klien pakai delay default kecil (2–5s) dan menyerah
 * setelah ±13s — padahal jeda ARKX Nxbot bisa >1 menit. Itu persis yang bikin
 * generate add-on gagal walau paket Unlimited aktif.
 */
export function parseNexabotThrottleSeconds(errText: string): number | null {
  const teks = String(errText || '')
  // Format "coba lagi dalam ~N s/detik"
  const m = /coba lagi dalam\s*~?\s*(\d+)\s*(?:s|detik)/i.exec(teks)
  if (m) return Math.max(1, Number(m[1]))

  // Format "tunggu N menit M detik lagi" (N bisa 0)
  const mm = /tunggu\s*(\d+)\s*menit\s*(?:(\d+)\s*detik)?/i.exec(teks)
  if (mm) {
    const total = Number(mm[1]) * 60 + Number(mm[2] || 0)
    if (total > 0) return total
  }

  // Format "tunggu N detik lagi" (tanpa menit)
  const md = /tunggu\s*(\d+)\s*detik/i.exec(teks)
  if (md) {
    const total = Number(md[1])
    if (total > 0) return total
  }

  return null
}

/**
 * Kegagalan job premium-web di tahap menyiapkan akun upstream: upstream
 * menjawab "Generation failed. Your Premium Credit has been refunded"
 * dalam hitungan detik sesudah submit diterima — terbukti sesaat dari
 * backend (job yang sama persis berhasil beberapa menit kemudian, kasus
 * nyata 20 Des 2026: seedance25flash t2v + happywan45 r2v tiga kali
 * beruntun di akun yang sama). Job gagal seperti ini PASTI sudah
 * dibatalkan upstream dan kredit Premium Credit-nya direfund, jadi submit
 * ulang tidak menggandakan biaya; saldo member juga sudah dikembalikan
 * relay lewat refundTiketJobGagal saat polling melihat status failed.
 * Pesan spesifik lain (moderasi, media tidak valid, dsb.) TIDAK boleh
 * diulang otomatis — tidak akan berubah hasilnya.
 */
export function nexabotPremiumWebTransientFailure(message: string | null | undefined): boolean {
  const m = String(message || '')
  // BUG lama: pollNexabotJob menerjemahkan pesan upstream ini ke bahasa
  // Indonesia sebelum melempar error, jadi regex Inggris saja TIDAK PERNAH
  // cocok di jalur nyata dan retry premium tidak pernah jalan. Cocokkan
  // kedua bentuknya, plus "took too long" (job terminal, kredit direfund
  // upstream — submit ulang adalah satu-satunya jalan member).
  return /generation failed\.?\s*your premium credits?\s+(?:has|have) been refunded/i.test(m)
    || /render gagal di upstream dan kredit Premium sudah dikembalikan/i.test(m)
    || /generation took too long/i.test(m)
    || /render terlalu lama dan dihentikan upstream/i.test(m)
}

/** Jalan ulang `fn` bila gagal dengan kegagalan premium-web sesaat di atas (maks 3x submit, jeda 30 dtk). */
export async function runWithNexabotPremiumRetry<T>(
  fn: () => Promise<T>,
  hooks?: {
    onRetry?: (info: { attempt: number; delayMs: number; message: string }) => void | Promise<void>
    sleep?: (ms: number) => Promise<void>
    maxAttempts?: number
  }
): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(3, hooks?.maxAttempts ?? 3))
  const tunggu = hooks?.sleep ?? sleep
  let terakhir: unknown = null
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn()
    } catch (e: any) {
      terakhir = e
      const pesan = String(e?.message || '')
      if (attempt >= maxAttempts || !nexabotPremiumWebTransientFailure(pesan)) throw e
      const delayMs = 30_000
      // onRetry boleh async: pemanggil memakai jeda ini untuk refund +
      // charge ulang tiket member (tiket lama sudah direfund relay saat
      // job gagal terminal, jadi submit ulang dengan tiket lama ditolak).
      await hooks?.onRetry?.({ attempt, delayMs, message: pesan })
      await tunggu(delayMs)
    }
  }
  throw terakhir
}

/** Error throttle dengan info tunggu — dipakai submit untuk retry terjadwal. */
export class NexabotThrottleError extends Error {
  readonly waitSeconds: number
  constructor(waitSeconds: number) {
    super(`ARKX Nxbot dibatasi upstream — tunggu ${waitSeconds}s lalu dicoba otomatis`)
    this.name = 'NexabotThrottleError'
    this.waitSeconds = waitSeconds
  }
}

/**
 * Submit ulang yang sadar-throttle: menjalankan `fn` (satu panggilan submit).
 * Kalau kena 503 throttle, tunggu PERSIS sesuai anjuran upstream (dikurangi
 * 3s, min. 5s) lalu coba lagi — berulang sampai jatah total habis.
 * 503 ini eksplisit "ditolak sebelum job dibuat" (ada hitungan mundur di
 * body), jadi aman diulang tanpa risiko job/kredit ganda — beda dari 5xx acak.
 */
export async function runWithNexabotThrottleRetry<T>(
  fn: () => Promise<T>,
  hooks?: {
    onThrottle?: (waitSeconds: number) => void
    maxTotalMs?: number
    sleep?: (ms: number) => Promise<void>
  }
): Promise<T> {
  const maxTotalMs = hooks?.maxTotalMs ?? 15 * 60 * 1000
  const sleep = hooks?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const startedAt = Date.now()
  for (;;) {
    try {
      return await fn()
    } catch (err) {
      if (!(err instanceof NexabotThrottleError)) throw err
      if (Date.now() - startedAt + err.waitSeconds * 1000 > maxTotalMs) {
        throw new Error(
          `ARKX Nxbot masih dibatasi upstream (tunggu ±${Math.round(err.waitSeconds)}s) ` +
          `dan melebihi batas tunggu ${Math.round(maxTotalMs / 60000)} menit. Coba lagi nanti.`,
        )
      }
      hooks?.onThrottle?.(err.waitSeconds)
      await sleep(Math.max(5, err.waitSeconds - 3) * 1000)
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// POLL JOB STATUS
// ═══════════════════════════════════════════════════════════════════

export interface NexabotJob {
  id: string
  status: 'queued' | 'processing' | 'done' | 'failed'
  mode: string
  prompt: string
  progress?: string
  error?: string | null
}

export interface NexabotPollResult {
  ok: boolean
  job?: NexabotJob
  error?: string
}

/**
 * Cari semua URL hasil (http/https) di dalam payload job yang sudah selesai.
 *
 * Sebagian provider mengembalikan beberapa varian asset di payload yang sama
 * (mis. `*_nowatermark`, `hd`, `master`, `final`) selain `download_url`.
 * Fungsi ini dipakai untuk (a) diagnostik satu kali saat job selesai dan
 * (b) landasan pemilihan asset terbaik — tanpa menebak nama field-nya.
 *
 * Hanya menggali object/array (bukan string besar seperti base64 media), jadi
 * aman dipanggil pada payload penuh.
 */
export function findNexabotResultUrls(value: unknown): { path: string; url: string }[] {
  const out: { path: string; url: string }[] = []
  const seen = new Set<unknown>()
  const URL_KEY = /url|download|output|result|video|file|asset|media|link/i

  const walk = (node: any, path: string, depth: number) => {
    if (out.length >= 25 || depth > 6 || node == null) return
    if (typeof node === 'string') {
      if (/^https?:\/\//i.test(node) && URL_KEY.test(path)) out.push({ path, url: node })
      return
    }
    if (typeof node !== 'object') return
    if (seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) {
      node.slice(0, 10).forEach((v, i) => walk(v, `${path}[${i}]`, depth + 1))
      return
    }
    for (const [k, v] of Object.entries(node)) {
      walk(v, path ? `${path}.${k}` : k, depth + 1)
    }
  }

  walk(value, '', 0)
  return out
}

/**
 * Batas kegagalan TRANSIENT berturut-turut sebelum kita menyerah. Dengan jeda
 * backoff (maks 15s) ini setara ~3 menit upstream tidak bisa dihubungi — cukup
 * lama untuk melewati hiccup gateway, tapi tidak menggantung user selamanya.
 */
const MAX_CONSECUTIVE_TRANSIENT = 12

/**
 * Poll status job sampai selesai. Respons READ-ONLY, jadi aman diulang: satu
 * poll yang meleset (proxy 504 karena upstream menggantung, atau 429 rate limit)
 * TIDAK menggagalkan job yang masih `queued` di ARKX Nxbot — kita tunggu sebentar
 * lalu tanya lagi, menghormati `Retry-After` kalau upstream mengirimnya.
 *
 * Yang tetap dianggap fatal: 4xx selain 429 (sesi mati / job hilang), halaman
 * HTML (cookie kedaluwarsa — biar fallback session→API key jalan), dan
 * `status: failed` dari upstream.
 */
export async function pollNexabotJob(
  jobId: string,
  authOverride: NexabotAuth | string,
  onProgress?: (msg: string) => void,
  opts: NexabotRetryOptions & { maxTotalMs?: number; path?: string; stuckMs?: number; maksRegresiRender?: number } = {}
): Promise<NexabotJob> {
  const { maxAttempts = 120, baseMs = 3000, maxMs = 15000, maxTotalMs = 20 * 60 * 1000, stuckMs = 8 * 60 * 1000, maksRegresiRender = 3, path, random, onRetry } = opts
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !cookies && !auth.master) throw new Error('ARKX Nxbot: tidak ada API key / cookie session yang valid')

  // Catat jobId di server: kalau tab ditutup, job ini bisa dilanjutkan lagi.
  if (typeof window !== 'undefined') {
    void import('./jobTracking').then(({ trackGenerationJob }) =>
      trackGenerationJob({
        provider: 'nexabot',
        jobId,
        // auth.master = polling memakai kunci server lewat relay → worker
        // antrean boleh mem-poll job ini; kunci member → 'client' (tidak).
        credentialSource: auth.master ? 'server' : 'client',
      })).catch(() => {})
  }

  const attempts = Math.max(1, maxAttempts)
  const startedAt = Date.now()
  let attempt = 0
  let identitasDiperbarui = 0
  let transientStreak = 0
  let delayMs = baseMs
  let lastStatus = ''
  let lastProgress = ''
  // Deteksi macet: tahap+progres yang sama persis selama stuckMs tanpa
  // kemajuan apa pun (kasus nyata 21 Des 2026: HappyWAN upstream macet di
  // "Submitting to model…" ±24 menit sampai upstream menyerah). Poll yang
  // berhasil (200) sebelumnya tidak pernah memeriksa batas apa pun.
  let stuckKey = ''
  let stuckSince = startedAt
  // Regresi render: job sudah masuk render ("Processing model…") lalu balik
  // lagi ke tahap submit/waking — upstream mengulang job dari awal, bukan
  // maju. Kasus nyata 22 Des 2026 (NexaVids i2v 30s): Processing→Waking→
  // Submitting berputar 4× selama ±11 menit sampai upstream membunuh job
  // ("Generation took too long"). Timer macet di bawah selalu ter-reset
  // tiap teks berubah, jadi pola ini lolos sampai timeout upstream.
  let pernahRender = false
  let regresiRender = 0
  let pollSebelumnyaSubmitLoop = false
  // Kategori tahap pengiriman: 'pra-submit' (trying/waking/server busy)
  // -> 'terkirim' (submitting to NexaVids/model) adalah KEMAJUAN, bukan
  // macet (kasus nyata 25 Des 2026: Trying 151s lalu Submitting, job
  // masih jalan di web Nexabot tapi dinyatakan error di 304s). Timer
  // macet di-reset sekali saat maju pra-submit -> terkirim; bolak-balik
  // kategori sesudahnya adalah loop dan tidak me-reset lagi.
  let kategoriSubmit = ''
  let gantiKategoriSubmit = 0

  /** Satu kegagalan transient: tunggu lalu lanjut, atau menyerah kalau kebanyakan. */
  const retryLater = (info: { status: number | null; message: string; retryAfterHeader?: string | null }) => {
    transientStreak++
    delayMs = nexabotRetryDelayMs({
      attempt: transientStreak,
      retryAfterHeader: info.retryAfterHeader,
      opts: { baseMs, maxMs, random },
    })
    onRetry?.({ attempt, status: info.status, delayMs, message: info.message })
    console.warn(`[nexabot] Poll ${attempt} gagal (${info.message}) — coba lagi dalam ${Math.round(delayMs / 1000)}s`)

    const elapsedMs = Date.now() - startedAt
    if (transientStreak >= MAX_CONSECUTIVE_TRANSIENT) {
      throw new Error(`ARKX Nxbot tidak merespons (${transientStreak} percobaan berturut-turut gagal) — cek status job ${jobId} di nexabot.id, lalu coba lagi.`)
    }
    if (elapsedMs > maxTotalMs) {
      throw new Error(`ARKX Nxbot polling timeout (${Math.round(elapsedMs / 1000)}s) — cek status job ${jobId} di nexabot.id.`)
    }
  }

  while (attempt < attempts) {
    if (attempt > 0) {
      onProgress?.(`Polling Nexabot ${attempt + 1}/${attempts} (${Math.round((Date.now() - startedAt) / 1000)}s)${lastStatus ? ` — ${lastStatus}${lastProgress ? `/${lastProgress}` : ''}` : ''}...`)
      await sleep(delayMs)
    }
    attempt++

    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}${path ?? `/job/${jobId}`}`, {
        method: 'GET',
        // Tanpa timeout, satu poll yang menggantung di relay/upstream
        // menahan UI sampai gateway menyerah (504 belasan menit, kasus
        // satuan Affiliate 27 Des 2026). 30 dtk > kebijakan proxy job
        // (25 dtk x2 percobaan server bisa 50 dtk; yang penting fetch
        // klien tidak menggantung tanpa batas) — kegagalan masuk jalur
        // transient retryLater di bawah, job tidak digagalkan.
        signal: AbortSignal.timeout(60_000),
        // Mode kunci server tidak punya header kredensial: relay butuh token
        // login app untuk memverifikasi kelayakan member.
        headers: { ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
      })
    } catch (err: any) {
      // Jaringan/proxy putus — bukan berarti job-nya gagal. Pesan lognya
      // keterangan yang jelas, bukan "Failed to fetch" mentah dari browser.
      retryLater({ status: null, message: describeNexabotFetchError(err) })
      continue
    }

    const verdict = nexabotHttpVerdict(res.status)

    if (verdict === 'fatal') {
      const errText = await res.text().catch(() => '')
      // Yang ditolak relay adalah SESI APP kita (access token 15 menit mati —
      // tab yang dibekukan browser tidak menjalankan tick perpanjangan sesi di
      // App.tsx), bukan kunci ARKX Nxbot. Segarkan sesi, lalu ulangi request ini.
      if (isNexabotRelayIdentityError(res.status, errText)) {
        if (identitasDiperbarui < MAKS_ULANG_IDENTITAS && (await segarkanSesiApp())) {
          identitasDiperbarui++
          continue
        }
        throw new NexabotAppSessionError(
          `Sesi app kedaluwarsa di tengah job ${jobId.slice(0, 8)} — login ulang, hasilnya masih bisa diambil ±30 menit di nexabot.id. Kunci ARKX Nxbot Anda tidak bermasalah, jadi jangan ganti API key.`,
        )
      }
      if (res.status === 401 || res.status === 403) {
        if (auth.master) {
          throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot: kunci server ditolak (HTTP ${res.status})`)
        }
        throw new Error('ARKX Nxbot: session cookie kedaluwarsa — login ulang di nexabot.id lalu paste cookie baru')
      }
      if (auth.master) {
        const alasan = jsonErrorMessage(errText)
        if (alasan) throw new Error(alasan)
      }
      throw new Error(`ARKX Nxbot job tidak ditemukan atau gagal — ${describeNexabotStatus(res.status)}${errText ? `: ${errText.slice(0, 120)}` : ''}`)
    }

    if (verdict === 'retry') {
      retryLater({
        status: res.status,
        message: describeNexabotStatus(res.status),
        retryAfterHeader: res.headers.get('retry-after'),
      })
      continue
    }

    const contentType = res.headers.get('content-type') || ''
    const text = await res.text()
    // Halaman HTML = halaman login (cookie mati). Dibiarkan fatal supaya lapisan
    // fallback session → API key bisa mengambil alih.
    if (!contentType.includes('application/json') || text.trim().startsWith('<')) {
      throw new Error(`ARKX Nxbot API mengembalikan error (bukan JSON). Response: ${text.slice(0, 200)}`)
    }

    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error(`ARKX Nxbot API mengembalikan error (bukan JSON). Response: ${text.slice(0, 200)}`)
    }

    if (!data.ok) {
      retryLater({ status: res.status, message: data.error || 'respons belum ok' })
      continue
    }

    // Sebagian endpoint (mis. Seedance) membalas job di root, bukan di `job`.
    const job = (data.job ?? data) as NexabotJob
    transientStreak = 0
    delayMs = nexabotRetryDelayMs({ attempt: 1, opts: { baseMs, maxMs, random } })

    lastProgress = typeof (job as any).progress === 'string' ? (job as any).progress : ''
    if (job.status !== lastStatus) {
      lastStatus = job.status
      console.log(`[nexabot] Poll ${attempt}: status=${job.status}${job.progress ? ` ${job.progress}` : ''}`)
    }

    // Docs memakai `done`; sebagian respons (mis. Seedance) bisa memakai
    // varian lain — diterima semua supaya polling tidak menunggu sampai timeout.
    const status = String(job.status || '').toLowerCase()
    if (status === 'done' || status === 'completed' || status === 'success' || status === 'succeeded') {
      // Diagnostik sekali per job: laporkan URL hasil yang benar-benar tersedia
      // di payload (`download_url` saja belum tentu satu-satunya varian).
      // Berguna untuk memutuskan asset mana yang diunduh agar hasil bersih.
      const assets = findNexabotResultUrls(data)
      if (assets.length > 0) {
        console.log(`[nexabot] Asset di payload job:`, assets.map((a) => `${a.path} → ${a.url.slice(0, 120)}`))
      } else {
        console.log(`[nexabot] Payload job selesai tanpa URL hasil — unduhan lewat /download/${jobId}`)
      }
      return job
    }

    // Macet = tidak pernah keluar dari kelompok tahap pengiriman
    // (preparing/uploading/submitting/"trying to submit"/"waking
    // account"/"server busy") selama stuckMs. Teks-teks itu satu kelompok:
    // upstream yang berputar di antaranya (kasus nyata 21 Des 2026:
    // ARKXVids 41 menit tanpa masuk render) tidak me-reset timer, tapi
    // progres render yang berubah ("Processing model… 81%") selalu
    // me-reset — jadi job sah yang sedang me-render tidak kena.
    const loopText = `${String((job as any).stage || '')} ${lastProgress}`.toLowerCase()
    const inSubmitLoop = /trying to submit|submitting|waking account|server busy|auto retrying|preparing|uploading|waiting/.test(loopText)
    if (inSubmitLoop) {
      // Baru saja mundur dari render ke submit-loop = satu regresi. Tiga kali
      // regresi berarti upstream mengulang job ini dari awal terus-menerus
      // (kasus nyata 22 Des 2026 di atas) — berhenti lewat jalur refund yang
      // sama seperti deteksi macet, bukan menunggu upstream membunuh job.
      if (pernahRender && !pollSebelumnyaSubmitLoop) {
        regresiRender++
        if (regresiRender >= maksRegresiRender) {
          const errRegresi = new Error(
            `ARKX Nxbot job berputar mengulang submit/render ${regresiRender}× tanpa selesai (terakhir di tahap "${lastProgress || String((job as any).stage || status)}", job ${jobId.slice(0, 8)}…) — upstream kemungkinan mengulang job ini dari awal. Kredit direfund otomatis bila job gagal di upstream; coba lagi nanti, atau kurangi durasi / jumlah gambar.`,
          )
          if (typeof window !== 'undefined') {
            void import('./jobTracking').then(({ finishGenerationJob }) =>
              finishGenerationJob({ provider: 'nexabot', jobId, status: 'failed', error: errRegresi.message })).catch(() => {})
          }
          throw Object.assign(errRegresi, { name: 'NexabotJobFailed' })
        }
      }
      pollSebelumnyaSubmitLoop = true
      const kategori = /submitting/.test(loopText) ? 'terkirim' : 'pra-submit'
      if (kategori !== kategoriSubmit) {
        if (kategoriSubmit) gantiKategoriSubmit++
        const maju = kategoriSubmit === 'pra-submit' && kategori === 'terkirim' && gantiKategoriSubmit <= 1
        kategoriSubmit = kategori
        if (maju) stuckSince = Date.now()
      }
      if (stuckKey !== 'submit-loop') {
        stuckKey = 'submit-loop'
        stuckSince = Date.now()
      } else if (Date.now() - stuckSince >= stuckMs) {
        // Job BELUM tentu gagal — di web Nexabot bisa masih berjalan.
        // Jangan tandai tracking failed supaya resume/Hasil Saya bisa
        // mengambil hasilnya; member jangan generate ulang (dobel bayar).
        const errStuck = new Error(
          `ARKX Nxbot masih memproses di tahap "${lastProgress || String((job as any).stage || status)}" selama ${Math.round((Date.now() - stuckSince) / 1000)}s (job ${jobId.slice(0, 8)}…) — job ini mungkin masih berjalan di Nexabot, jadi JANGAN generate ulang. Cek Hasil Saya / nexabot.id beberapa menit lagi; kredit direfund otomatis hanya bila job benar-benar gagal di upstream.`,
        )
        throw Object.assign(errStuck, { name: 'NexabotJobStuck' })
      }
    } else {
      if (/processing|rendering|generating/.test(loopText)) pernahRender = true
      pollSebelumnyaSubmitLoop = false
      stuckKey = ''
      stuckSince = Date.now()
    }
    if (Date.now() - startedAt >= maxTotalMs) {
      throw new Error(`ARKX Nxbot polling timeout (${Math.round((Date.now() - startedAt) / 1000)}s) — cek status job ${jobId} di nexabot.id.`)
    }

    if (status === 'failed' || status === 'error' || status === 'cancelled' || status === 'canceled') {
      // Tandai job tracking failed agar resume tidak menghidupkan job yang
      // upstream sudah gagalkan (kasus nyata 24 Des 2026: baris tetap pending).
      if (typeof window !== 'undefined') {
        void import('./jobTracking').then(({ finishGenerationJob }) =>
          finishGenerationJob({ provider: 'nexabot', jobId, status: 'failed', error: String((job as any).error || '') })).catch(() => {})
      }
      // Pesan upstream berbahasa Inggris dibiarkan mentah sebelumnya ("Generation
      // took too long...") — diterjemahkan ke keterangan yang bisa ditindak.
      const mentah = String(job.error || 'Unknown error')
      const pesan = /took too long/i.test(mentah)
        ? 'render terlalu lama dan dihentikan upstream (kredit premium/saldo sudah dikembalikan otomatis) — coba lagi, atau kurangi durasi / jumlah gambar'
        : /rejected by the safety filter/i.test(mentah)
          ? 'konten ditolak filter keamanan upstream (paling sering: wajah/identitas orang jelas terlihat, anak-anak, konten 18+, kekerasan, atau karakter/merek berhak cipta) dan kredit sudah dikembalikan otomatis — coba video/gambar atau prompt lain'
        : /generation failed\.?\s*your premium credits?\s+(?:has|have) been refunded/i.test(mentah)
          ? 'render gagal di upstream dan kredit Premium sudah dikembalikan otomatis (bukan potongan Anda) — coba lagi dengan durasi lebih pendek atau audio dimatikan; mode bergambar sedang bermasalah di upstream'
          : mentah
      throw Object.assign(new Error(`ARKX Nxbot job gagal: ${pesan}`), { name: 'NexabotJobFailed' })
    }
  }

  throw new Error(`ARKX Nxbot polling timeout (${Math.round((Date.now() - startedAt) / 1000)}s, ${attempt} percobaan)`)
}

// ═══════════════════════════════════════════════════════════════════
// DOWNLOAD RESULT
// ═══════════════════════════════════════════════════════════════════

/**
 * Gagal di tahap unduh/simpan HASIL, padahal job sudah dibuat & selesai.
 *
 * Ini bukan tanda kunci mati: rotasi kunci setelah titik ini tidak akan
 * menyelamatkan hasil yang sudah jadi, dan bisa menagih job baru. Pemanggil
 * menandai error dengan kelas ini supaya token rotation tidak menghapus kunci
 * yang sebenarnya sehat.
 */
export class NexabotResultError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NexabotResultError'
  }
}

export async function downloadNexabotResult(
  jobId: string,
  authOverride: NexabotAuth | string,
  /** Override path relay bila endpoint hasil bukan `/download/:id` (Seedance). */
  path?: string
): Promise<{ ok: boolean; url?: string; error?: string; blobUrl?: string }> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !cookies && !auth.master) return { ok: false, error: 'ARKX Nxbot: tidak ada API key / cookie session yang valid' }
  // Unduh hasil yang sudah jadi: 502 sesaat di endpoint unduh upstream
  // pernah menggagalkan video yang sudah selesai me-render (live 22 Des
  // 2026) — ulangi beberapa kali untuk kegagalan 5xx/jaringan; body HTML
  // halaman error jangan ditumpahkan mentah ke UI.
  let lastError = 'Download gagal'
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${NEXABOT_BASE}${path ?? `/download/${jobId}`}`, {
        method: 'GET',
        headers: { ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
      })

      if (!res.ok) {
        const errText = await res.text().catch(() => '')
        const alasan = auth.master ? jsonErrorMessage(errText) : null
        const ringkas = errText.trim().startsWith('<') ? '(respons HTML upstream)' : errText.slice(0, 200)
        lastError = alasan || `Download gagal: HTTP ${res.status} ${ringkas}`
        if (res.status >= 500 && attempt < 2) {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)))
          continue
        }
        return { ok: false, error: lastError }
      }

      const contentType = res.headers.get('content-type') || ''

      // ARKX Nxbot download endpoint returns binary video directly (not JSON)
      if (contentType.includes('application/json')) {
        // Legacy: JSON response with URL
        const data = await res.json()
        if (!data.ok) {
          return { ok: false, error: data.error || 'Download gagal' }
        }
        return { ok: true, url: data.url }
      }

      // Binary response — use blob URL directly for preview & download
      // (external hosting services unreliable: CORS, tmpfiles returns HTML, etc.)
      const blob = await res.blob()
      console.log(`[nexabot] Downloaded ${blob.size} bytes as ${contentType}`)

      const blobUrl = URL.createObjectURL(blob)
      console.log(`[nexabot] Created blob URL for preview: ${blobUrl.slice(0, 60)}...`)
      return { ok: true, url: blobUrl, blobUrl }
    } catch (err: any) {
      lastError = err?.message || 'Download error'
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)))
        continue
      }
      return { ok: false, error: lastError }
    }
  }
  return { ok: false, error: lastError }
}

/**
 * Simpan hasil job secara permanen — diunduh & disimpan oleh SERVER.
 *
 * Jalur lama mengunduh file ke browser (blob:) lalu mengunggahnya kembali,
 * jadi file besar melintasi koneksi member dua kali dan tahap "simpan ke CDN"
 * bisa makan menit-menitan. Di sini server yang menarik hasil dari ARKX Nxbot dan
 * menuliskannya ke R2/disk, jadi member hanya menunggu satu arah.
 */
export type HasilPollSimpanNexabot =
  | { kind: 'done'; data: any }
  | { kind: 'failed'; error: string }
  | { kind: 'restart' }
  | { kind: 'timeout'; error: string }

/**
 * Polling status job simpan latar di server (GET /save-status/:id).
 *
 * Simpan hasil sekarang async: POST /save menjawab 202 + save_id seketika,
 * server mengunduh + membersihkan watermark + menyimpan di latar, dan
 * fungsi ini menunggu hasilnya. Dulu semuanya sinkron dalam satu request
 * dan Cloudflare memutusnya sebagai HTTP 524 setelah ~100 detik tanpa
 * respons (insiden 27 Des 2026) — polling pendek seperti ini tidak pernah
 * menabrak batas itu.
 *
 * - 404 `save_job_not_found` (server restart/deploy di tengah jalan) →
 *   `restart`: pemanggil mendaftarkan ulang simpan-nya, hasil upstream
 *   masih bisa diunduh jadi aman.
 * - Gangguan sesaat saat polling (5xx/524/jaringan) ditunggu, bukan
 *   menggagalkan simpan yang sedang berjalan di server.
 */
export async function pollNexabotSaveStatus(
  saveId: string,
  appToken: string,
  deps?: {
    fetchImpl?: typeof fetch
    sleep?: (ms: number) => Promise<void>
    now?: () => number
    deadlineMs?: number
    onProgress?: (detikBerjalan: number, stage?: string) => void
  },
): Promise<HasilPollSimpanNexabot> {
  const fetchImpl = deps?.fetchImpl ?? fetch
  const sleep = deps?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = deps?.now ?? Date.now
  const deadlineMs = deps?.deadlineMs ?? 45 * 60 * 1000
  const mulai = now()
  let progressTerakhir = 0
  let stageTerakhir: string | undefined
  for (;;) {
    const berjalanMs = now() - mulai
    if (berjalanMs >= deadlineMs) {
      return {
        kind: 'timeout',
        error: `Simpan di server belum selesai setelah ${Math.round(deadlineMs / 60000)} menit — hasil tetap diproses server, cek Hasil Saya sebentar lagi`,
      }
    }
    try {
      const res = await fetchImpl(`${NEXABOT_BASE}/save-status/${encodeURIComponent(saveId)}`, {
        headers: { Authorization: `Bearer ${appToken}` },
        signal: AbortSignal.timeout(30_000),
      })
      const data = await res.json().catch(() => null)
      if (res.status === 404 && data?.code === 'save_job_not_found') {
        return { kind: 'restart' }
      }
      if (data?.ok && data?.url) return { kind: 'done', data }
      if (data?.save_status === 'failed' || (data?.ok === false && res.status < 500)) {
        return { kind: 'failed', error: data?.error || `Simpan gagal: HTTP ${res.status}` }
      }
      if (typeof data?.stage === 'string') stageTerakhir = data.stage
      // processing / antre, atau gangguan sesaat (5xx/524): tunggu lalu poll lagi.
    } catch {
      // Jaringan sesaat putus: job di server tidak terpengaruh, poll lagi.
    }
    const detik = Math.floor((now() - mulai) / 1000)
    if (deps?.onProgress && detik >= 30 && detik - progressTerakhir >= 30) {
      progressTerakhir = detik
      deps.onProgress(detik, stageTerakhir)
    }
    await sleep(now() - mulai < 60_000 ? 2000 : 5000)
  }
}

export async function saveNexabotResult(
  jobId: string,
  authOverride: NexabotAuth | string,
  filename?: string,
  /** Override path relay simpan bila bukan `/save/:id` (Seedance). */
  path?: string,
  /** Narasi affiliate: teks script+CTA + gaya campaign. Berorang =
   *  dialog asli Omni dipertahankan server; POV = voiceover native Omni dipertahankan. */
  opts?: { narasi?: string; narasiStyle?: string; narasiAudioMode?: string; narasiModel?: string; aspectRatio?: string; onProgress?: (detikBerjalan: number, stage?: string) => void }
): Promise<{ ok: boolean; url?: string; error?: string; timingMs?: { unduh: number; bersih: number; narasi_rasio: number; simpan_cdn: number; total: number; potongan_unduh: number }; watermark?: { applied: boolean; via: string; terverifikasi?: boolean; peringatan?: string }; watermarkGate?: boolean; narasi?: { applied: boolean; sumber?: string; reason?: string; anomali?: boolean; tiketRetry?: number } }> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !cookies && !auth.master) return { ok: false, error: 'ARKX Nxbot: tidak ada API key / cookie session yang valid' }
  try {
    const { getAppAuthToken } = await import('./cdn')
    const appToken = await getAppAuthToken()
    if (!appToken) return { ok: false, error: 'Sesi berakhir — login ulang untuk menyimpan hasil.' }

    // POST /save mendaftarkan job simpan latar dan menjawab 202 + save_id
    // (server lama yang masih sinkron menjawab URL langsung — keduanya
    // ditangani). Bila server restart di tengah pembersihan, status job
    // hilang (404) dan simpan didaftarkan ulang, maks 3 kali.
    let data: any = null
    let statusTerakhir = 0
    for (let percobaan = 0; percobaan < 3; percobaan++) {
      const res = await fetch(`${NEXABOT_BASE}${path ?? `/save/${jobId}`}`, {
        method: 'POST',
        headers: {
          ...authHeaders(auth),
          Authorization: `Bearer ${appToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ filename: filename || undefined, narasi: opts?.narasi || undefined, narasiStyle: opts?.narasiStyle || undefined, narasiAudioMode: opts?.narasiAudioMode || undefined, narasiModel: opts?.narasiModel || undefined, aspect_ratio: opts?.aspectRatio || undefined }),
      })
      statusTerakhir = res.status
      data = await res.json().catch(() => null)
      if (res.status === 202 && data?.processing && data?.save_id) {
        const poll = await pollNexabotSaveStatus(String(data.save_id), appToken, {
          onProgress: opts?.onProgress,
        })
        if (poll.kind === 'restart') {
          if (percobaan === 2) {
            return { ok: false, error: 'Server restart berulang saat menyimpan hasil — coba simpan lagi sebentar lagi' }
          }
          continue
        }
        if (poll.kind !== 'done') return { ok: false, error: poll.error }
        data = poll.data
      }
      break
    }

    if (!data?.ok || !data?.url) {
      return {
        ok: false,
        error: data?.error || `Simpan gagal: HTTP ${statusTerakhir}`,
        ...(data?.watermark && typeof data.watermark === 'object' ? { watermark: data.watermark } : {}),
        ...(data?.watermark_gate ? { watermarkGate: true } : {}),
      }
    }
    // Server relay membersihkan watermark video sebelum menyimpan (jalur yang
    // sama dengan bulk Affiliate Automation) — TAPI pembersih server bisa
    // gagal diam-diam (`applied: false`, video asli tetap disimpan). Hasil
    // ARKX Nxbot TIDAK BOLEH sampai ke member berwatermark: bila server belum
    // membersihkan, bersihkan di browser sekarang — sebelum URL dicatat
    // selesai di job tracking maupun dikembalikan ke halaman.
    const watermarkServer = data.watermark && typeof data.watermark === 'object' ? data.watermark : undefined
    let finalUrl = data.url
    let watermark = watermarkServer
    // via 'tidak-perlu' = model tanpa watermark (bukan Omni Flash 1.2):
    // jangan bersihkan di browser, hasil server apa adanya yang final.
    if (!watermarkServer?.applied && watermarkServer?.via !== 'tidak-perlu' && typeof window !== 'undefined') {
      const outcome = await bersihkanHasilNexabotDiKlien({
        url: data.url,
        jobId,
        fileName: filename,
        permanent: true,
        onNotice: (message, tone) => {
          console[tone === 'warning' ? 'warn' : 'log'](`[nexabot] ${message}`)
        },
      })
      finalUrl = outcome.url
      if (outcome.cleaned) watermark = { applied: true, via: outcome.via }
    }
    // Hasil sudah permanen di server → job tidak perlu dilanjutkan lagi.
    if (typeof window !== 'undefined') {
      void import('./jobTracking').then(({ finishGenerationJob }) =>
        finishGenerationJob({ provider: 'nexabot', jobId, status: 'done', resultUrl: finalUrl })).catch(() => {})
    }
    return {
      ok: true,
      url: finalUrl,
      timingMs: data.timing_ms && typeof data.timing_ms === 'object' ? data.timing_ms : undefined,
      watermark,
      narasi: data.narasi && typeof data.narasi === 'object' ? data.narasi : undefined,
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) }
  }
}

// ─── Pembersihan watermark sisi klien untuk hasil ARKX Nxbot ───────────────
//
// Hasil generate ARKX Nxbot (Omni/Veo) selalu melewati watermark remover
// SEBELUM sampai ke member: jalur utama dibersihkan server relay saat
// disimpan (saveNexabotResult), dan bila pembersih server gagal, fungsi di
// bawah ini membersihkannya di browser dengan tangga yang sama (auto-watermark)
// lalu mengunggah hasilnya. Gagal total di kedua lapis tetap mengembalikan
// video asli + notice yang jelas — hasil yang sudah dibayar tidak boleh hilang,
// tapi tidak pernah diam-diam berwatermark tanpa tercatat di log.

export interface NexabotCleanDeps {
  fetchBlob?: (url: string) => Promise<Blob>
  clean?: (blob: Blob, fileName: string) => Promise<{ blob: Blob; via: string; frames: number }>
  upload?: (blob: Blob, fileName: string) => Promise<{ ok: boolean; url?: string; error?: string }>
}

interface NexabotCleanOutcome {
  url: string
  cleaned: boolean
  via: string
  frames: number
}

function nexabotLooksVideo(fileNameOrUrl: string): boolean {
  const bersih = (fileNameOrUrl || '').split(/[?#]/)[0].toLowerCase()
  return /\.(mp4|mov|webm|m4v)$/.test(bersih)
}

async function bersihkanHasilNexabotDiKlien(opts: {
  url: string
  jobId: string
  fileName?: string
  /** URL sudah permanen di server — bila bersih gagal, kembalikan apa adanya. */
  permanent?: boolean
  onNotice?: (message: string, tone?: 'info' | 'warning' | 'success') => void
  deps?: NexabotCleanDeps
}): Promise<NexabotCleanOutcome> {
  const { url, jobId, permanent } = opts
  const fileName = opts.fileName || `nexabot-${jobId}.mp4`
  if (!nexabotLooksVideo(fileName) && !nexabotLooksVideo(url)) {
    return { url, cleaned: false, via: 'none', frames: 0 }
  }
  const notice = opts.onNotice || (() => {})
  const fetchBlob = opts.deps?.fetchBlob || (async (u: string) => {
    const r = await fetch(u)
    if (!r.ok) throw new Error(`Unduh hasil gagal: HTTP ${r.status}`)
    return r.blob()
  })
  const clean = opts.deps?.clean || (async (blob: Blob, name: string) => {
    const { autoRemoveWatermarkFromVideo } = await import('./auto-watermark')
    const bersih = await autoRemoveWatermarkFromVideo(
      new File([blob], name, { type: blob.type || 'video/mp4' }),
      {},
    )
    return { blob: bersih.blob, via: bersih.via, frames: bersih.frames }
  })
  const upload = opts.deps?.upload || (async (blob: Blob, name: string) => {
    const { uploadBlobToCdn } = await import('./cdn')
    return uploadBlobToCdn(blob, name)
  })

  notice('Watermark belum dibersihkan server — membersihkan hasil ARKX Nxbot di browser...', 'warning')
  let blob: Blob
  try {
    blob = await fetchBlob(url)
  } catch (e: any) {
    notice(`Gagal mengambil hasil untuk dibersihkan (${e?.message || e}) — video asli tetap dipakai`, 'warning')
    return { url, cleaned: false, via: 'none', frames: 0 }
  }

  let hasilBlob = blob
  let cleaned = false
  let via = 'none'
  let frames = 0
  try {
    const bersih = await clean(blob, fileName)
    hasilBlob = bersih.blob
    cleaned = true
    via = bersih.via
    frames = bersih.frames
  } catch (e: any) {
    notice(`Pembersihan watermark gagal (${e?.message || e}) — video asli tetap dipakai`, 'warning')
    if (permanent) return { url, cleaned: false, via: 'none', frames: 0 }
  }

  try {
    const up = await upload(hasilBlob, fileName)
    if (up.ok && up.url) {
      if (cleaned) {
        notice(`Watermark dibersihkan (${cleanupPathLabel(via as CleanupVia)}, ${frames} frame)`, 'success')
      }
      return { url: up.url, cleaned, via, frames }
    }
    notice(`Unggah hasil bersih gagal (${up.error || 'tidak diketahui'}) — memakai URL asli`, 'warning')
  } catch (e: any) {
    notice(`Unggah hasil bersih gagal (${e?.message || e}) — memakai URL asli`, 'warning')
  }
  return { url, cleaned: false, via: 'none', frames: 0 }
}

/**
 * Jaminan hasil ARKX Nxbot bersih dari watermark untuk pemanggil: bila
 * `watermarkApplied` true, URL dikembalikan apa adanya; selain itu hasil
 * dibersihkan dulu (browser) lalu diunggah permanen. Kegagalan total
 * mengembalikan URL asli dengan notice — tidak pernah melempar.
 */
export async function ensureNexabotResultCleaned(opts: {
  url: string
  watermarkApplied?: boolean
  jobId: string
  fileName?: string
  /** URL sudah permanen — bila bersih gagal, jangan unggah ulang. */
  permanent?: boolean
  onNotice?: (message: string, tone?: 'info' | 'warning' | 'success') => void
  deps?: NexabotCleanDeps
}): Promise<string> {
  if (opts.watermarkApplied) return opts.url
  // Di luar browser (test Node) mesin watermark tidak bisa jalan — kecuali
  // deps bersih/diunggah disuntikkan test.
  if (typeof window === 'undefined' && !opts.deps) return opts.url
  const outcome = await bersihkanHasilNexabotDiKlien(opts)
  return outcome.url
}

// ═══════════════════════════════════════════════════════════════════
// IMAGE COMPRESSION FOR API (aggressive — target <500KB raw)
// ARKX Nxbot API rejects payloads > ~2MB; base64 adds 33% overhead
// so raw image must be <500KB → base64 <667KB → JSON body <1MB
// ═══════════════════════════════════════════════════════════════════

/**
 * Nama wadah gambar dari magic bytes untuk pesan yang jelas saat browser
 * menolak men-decode: HEIC/HEIF dari galeri HP sering bernama `.jpg`
 * padahal isinya HEVC, dan AVIF/BMP/TIFF juga tidak selalu terbaca.
 */
export function sniffImageContainer(head: Uint8Array): string | null {
  const ascii = (from: number, len: number) =>
    Array.from(head.slice(from, from + len)).map((b) => String.fromCharCode(b)).join('')
  if (head.length >= 12 && ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4)
    if (['heic', 'heix', 'hevc', 'hevx'].includes(brand)) return 'HEIC'
    if (brand === 'mif1' || brand === 'msf1' || brand === 'heif') return 'HEIF'
    if (brand === 'avif' || brand === 'avis') return 'AVIF'
    return 'MP4/HEIF'
  }
  // JPEG XL: codestream FF0A FF0A atau box JXL di offset 4 — browser desktop
  // sering menolaknya walau bernama .jpg dari unduhan.
  if (head.length >= 4 && head[0] === 0xff && head[1] === 0x0a && head[2] === 0xff && head[3] === 0x0a) return 'JPEG XL'
  if (head.length >= 8 && ascii(4, 4) === 'JXL ') return 'JPEG XL'
  // JPEG 2000: codestream FF4F FF51 atau signature JP2 di awal file.
  if (head.length >= 4 && head[0] === 0xff && head[1] === 0x4f && head[2] === 0xff && head[3] === 0x51) return 'JPEG 2000'
  if (head.length >= 8 && head[4] === 0x6a && head[5] === 0x50 && head[6] === 0x20 && head[7] === 0x20) return 'JPEG 2000'
  if (head.length >= 4 && ascii(0, 4) === 'qoif') return 'QOI'
  if (head.length >= 4 && ascii(0, 4) === '%PDF') return 'PDF (bukan gambar)'
  if (head.length >= 4 && ascii(0, 4).toLowerCase() === '<svg') return 'SVG'
  if (head.length >= 5 && ascii(0, 5) === '<?xml') return 'SVG'
  if (head.length >= 2 && head[0] === 0x42 && head[1] === 0x4d) return 'BMP'
  if (head.length >= 4
    && ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a) || (head[0] === 0x4d && head[1] === 0x4d)))
    return 'TIFF'
  if (head.length >= 3 && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) return 'GIF'
  return null
}

/** Deteksi mime gambar web aman dari magic bytes (PNG/JPEG/WebP). */
export function sniffWebImageMime(head: Uint8Array): string | null {
  if (head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png'
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head.length >= 12
    && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46
    && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return 'image/webp'
  return null
}

/** Muat file gambar sebagai drawable: elemen Image dulu, lalu createImageBitmap. */
async function loadDrawableImage(file: File): Promise<{ source: CanvasImageSource & { width: number; height: number }; cleanup: () => void }> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Image load failed'))
      el.src = URL.createObjectURL(file)
    })
    return { source: img, cleanup: () => URL.revokeObjectURL(img.src) }
  } catch {
    const bmp = await createImageBitmap(file)
    return { source: bmp as CanvasImageSource & { width: number; height: number }, cleanup: () => bmp.close() }
  }
}

export async function compressForApi(
  file: File,
  maxLongestPx = 768,
  quality = 0.6,
  opts: { aspectRatio?: string } = {}
): Promise<File> {
  let drawable: { source: CanvasImageSource & { width: number; height: number }; cleanup: () => void }
  try {
    drawable = await loadDrawableImage(file)
  } catch {
    // Browser tidak bisa men-decode file ini (mis. HEIC/AVIF dari galeri).
    // 1) Bila isinya ternyata sudah PNG/JPG/WEBP (magic bytes) dan ukurannya
    //    masuk akal untuk payload API, lewatkan apa adanya.
    let head = new Uint8Array()
    try { head = new Uint8Array(await file.slice(0, 12).arrayBuffer()) } catch { /* abaikan */ }
    if (sniffWebImageMime(head) && file.size <= 12_000_000) return file
    // 2) Selain itu konversi di server lewat relay (ffmpeg bisa HEIC/AVIF/dll),
    //    sekalian crop ke rasio perintah bila diminta.
    let statusKonversi = 0
    try {
      const kirimKonversi = async () => fetch(`${NEXABOT_BASE}/convert-image${opts.aspectRatio ? `?aspect=${encodeURIComponent(opts.aspectRatio)}` : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', ...(await appAuthHeadersFresh()) },
        body: file,
      })
      let res = await kirimKonversi()
      // Token app kedaluwarsa jangan sampai dilaporkan sebagai "format salah":
      // segarkan sesi sekali lalu ulangi pengiriman yang sama.
      if ((res.status === 401 || res.status === 403) && await segarkanSesiApp()) {
        res = await kirimKonversi()
      }
      statusKonversi = res.status
      const data: any = await res.json().catch(() => null)
      const m = /^data:image\/jpeg;base64,(.+)$/s.exec(String(data?.dataUri || ''))
      if (res.ok && data?.ok && m) {
        const bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))
        const hasil = new File([bytes], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' })
        console.log(`[nexabot] compressForApi: ${file.name} dikonversi server → ${hasil.name} (${(hasil.size / 1024).toFixed(0)}KB)`)
        return hasil
      }
      console.warn(`[nexabot] compressForApi: konversi server gagal untuk ${file.name} (HTTP ${res.status}): ${String(data?.error || '').slice(0, 160)}`)
    } catch { /* lanjut ke cadangan & error format di bawah */ }
    // 2b) Isinya terbukti JPEG/PNG/WebP asli dari magic bytes walau browser
    //     gagal men-decode (CMYK, 12-bit, dimensi raksasa) — jangan blokir di
    //     klien dengan pesan format yang salah. Selama ukurannya masih masuk
    //     akal untuk payload (langkah 1 sudah menangani <=12MB dari jalur
    //     ini), kirim file aslinya dan biarkan relay/upstream yang menangani.
    if (sniffWebImageMime(head) && file.size <= 20_000_000) {
      console.warn(`[nexabot] compressForApi: ${file.name} tidak ter-decode browser & konversi server gagal (HTTP ${statusKonversi || 'jaringan'}) — memakai file asli apa adanya`)
      return file
    }
    // 3) Gagal semua: sebut format SEBENARNYA (isi file), bukan hanya mime
    //    yang diklaim ekstensinya (mime browser cuma tebakan dari .jpg).
    const jenis = sniffImageContainer(head)
    throw new Error(
      `Gambar "${file.name}" tidak bisa dibaca (${jenis ? `isinya ${jenis} walau ekstensinya ${file.type || 'tidak dikenal'}` : `isinya tidak dikenali sebagai gambar walau ber-ekstensi ${file.type || 'tidak dikenal'} — kemungkinan file rusak atau unduhan dari galeri/cloud belum lengkap`}). `
      + 'Unduh ulang / buka di galeri-editor lalu simpan ulang sebagai JPG atau PNG, lalu coba lagi.',
    )
  }
  const blob = await new Promise<Blob>((resolve, reject) => {
    const img = drawable.source
    try {
      let { width, height } = img
      // Center-crop ke rasio perintah bila diminta — upstream HappyWAN i2v
      // mengabaikan aspect_ratio dan memakai rasio frame sumber (kasus nyata
      // 20 Des 2026: perintah 9:16 menghasilkan 612x668 / 854x480 landscape).
      let sx = 0, sy = 0, sw = width, sh = height
      // Rasio ditulis 9:16 di seluruh app — dulu di-split '/' sehingga
      // crop rasio di browser tidak pernah terjadi sama sekali.
      const target = (opts.aspectRatio || '').split(/[:/]/).map(Number)
      if (target.length === 2 && target[0] > 0 && target[1] > 0 && width > 0 && height > 0) {
        const rasioTarget = target[0] / target[1]
        const rasioSumber = width / height
        if (Math.abs(rasioSumber - rasioTarget) / rasioTarget > 0.01) {
          if (rasioSumber > rasioTarget) {
            sw = Math.round(height * rasioTarget)
            sx = Math.round((width - sw) / 2)
          } else {
            sh = Math.round(width / rasioTarget)
            sy = Math.round((height - sh) / 2)
          }
        }
      }
      // Scale down if needed (dari area crop, bukan frame penuh)
      let outW = sw, outH = sh
      if (outW > maxLongestPx || outH > maxLongestPx) {
        const scale = maxLongestPx / Math.max(outW, outH)
        outW = Math.round(outW * scale)
        outH = Math.round(outH * scale)
      }
      const canvas = document.createElement('canvas')
      canvas.width = outW
      canvas.height = outH
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH)
      canvas.toBlob((b) => {
        if (b) resolve(b)
        else reject(new Error('Canvas toBlob failed'))
      }, 'image/jpeg', quality)
    } catch (e) {
      reject(e instanceof Error ? e : new Error('Gambar gagal diproses'))
    } finally {
      drawable.cleanup()
    }
  })

  const result = new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), {
    type: 'image/jpeg',
  })
  console.log(`[nexabot] compressForApi: ${file.name} (${(file.size / 1024).toFixed(0)}KB) → ${result.name} (${(result.size / 1024).toFixed(0)}KB) @ ${maxLongestPx}px q${quality}`)
  return result
}


// ═══════════════════════════════════════════════════════════════════
// GPT IMAGE 2.5 (nexabot.id/gpt-image)
// ═══════════════════════════════════════════════════════════════════
//
// Beda dengan submitNexabot di atas: endpoint khusus gambar dengan rasio dan
// hingga 10 gambar referensi. Kontraknya diuji langsung ke nexabot.id — respons
// submit memuat `id`, bukan `job_id`; statusnya menyiapkan `images[]` lengkap
// dengan URL, jadi tidak ada tahap download terpisah seperti lama.

/** Enum rasio milik nexabot.id (angka, bukan string): 1 = 1:1, 2 = 16:9, 5 = 9:16. */
export type NexabotGptImageAspect = 1 | 2 | 5

export const GPT_IMAGE_REFERENCES_MAX = 10

export interface NexabotGptImageParams {
  prompt: string
  aspect?: NexabotGptImageAspect
  /** Data URI (data:image/...;base64,...) — maksimum 10, mengikuti halaman web. */
  references?: string[]
  /**
   * Id model image nexabot.id (update 11 Nov 2026, diperbaiki 15 Nov 2026):
   * nano_banana_2, nano_banana_2_lite, nano_banana_pro, nano_banana, gpt_image_2,
   * gpt_image_2_5_flare, gpt_image_2_5_sunburst, mai_image_26_flash,
   * mai_image_26, mai_image_25, mai_image_25_pro — semuanya 0,1 kredit.
   * Id MAI memakai mai_image_25/26 tanpa underscore di minor version;
   * bentuk mai_image_2_5_x dan mai_image_2_6_x tidak dikenal upstream (HTTP 404).
   * Kosong = perilaku lama (GPT Image 2.5 bawaan halaman web).
   */
  model?: string
}

export interface NexabotGptImageSubmitResult {
  ok: boolean
  id?: string
  /** Biaya aktual dari upstream (kredit) — 0,1 pada pengujian nyata. */
  cost?: number
  /** Sisa saldo setelah submit, langsung dari upstream. */
  creditBalance?: number
  error?: string
}

export interface NexabotGptImageImage {
  url: string
  width?: number
  height?: number
}

export interface NexabotGptImageJob {
  status: string
  progress?: number
  phase?: string
  images?: NexabotGptImageImage[]
  error?: { message?: string } | string | null
}

/**
 * Hasil gpt-image datang sebagai path RELATIF di origin nexabot.id yang butuh
 * auth (diuji: HEAD tanpa kredensial → 401), sehingga <img> tidak bisa memakai
 *nya. Alihkan ke rute download relay yang menyuntikkan kredensial.
 */
function gptImageDownloadUrl(raw: string): string {
  const m = /^\/api\/v1\/gpt-image\/([^/?]+)\/download(\?.*)?$/.exec(raw)
  if (m) return `${NEXABOT_BASE}/gpt-image/${m[1]}/download${m[2] || ''}`
  return raw
}

export async function submitNexabotGptImage(
  params: NexabotGptImageParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotRetryOptions = {}
): Promise<NexabotGptImageSubmitResult> {
  const {
    maxAttempts = NEXABOT_SUBMIT_RETRY.attempts,
    baseMs = NEXABOT_SUBMIT_RETRY.baseMs,
    maxMs = NEXABOT_SUBMIT_RETRY.maxMs,
    budgetMs = NEXABOT_SUBMIT_RETRY.budgetMs,
    queueBudgetMs = NEXABOT_SUBMIT_RETRY.queueBudgetMs,
    random,
    onRetry,
  } = opts
  const mulai = Date.now()
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !cookies && !auth.master) {
    throw new Error('ARKX Nxbot: tidak ada API key / cookie session yang valid — cek format di halaman Providers')
  }
  const session = !!cookies

  const body: Record<string, any> = {
    prompt: params.prompt,
    aspect: params.aspect ?? 2,
    references: (params.references || []).slice(0, GPT_IMAGE_REFERENCES_MAX),
  }
  // Model dipilih user (12 model, Des 2026). Tidak dikirim saat kosong supaya
  // request model lama tidak berubah sama sekali.
  if (params.model) body.model = params.model

  console.log(`[nexabot] GPT Image submit (${body.aspect}, refs: ${body.references.length})`)

  const attempts = Math.max(1, maxAttempts)
  let attempt = 0
  let identitasDiperbarui = 0
  while (true) {
    attempt++
    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}/gpt-image`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(auth),
          ...(await appAuthHeadersFresh()),
        },
        body: JSON.stringify(body),
      })
    } catch (err) {
      throw new Error(nexabotSubmitFetchErrorMessage(err))
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      // Yang ditolak relay adalah SESI APP kita (access token 15 menit mati —
      // tab yang dibekukan browser tidak menjalankan tick perpanjangan sesi di
      // App.tsx), bukan kunci ARKX Nxbot. Segarkan sesi, lalu ulangi request ini.
      if (isNexabotRelayIdentityError(res.status, errText)) {
        if (identitasDiperbarui < MAKS_ULANG_IDENTITAS && (await segarkanSesiApp())) {
          identitasDiperbarui++
          continue
        }
        throw new NexabotAppSessionError(
          'Sesi app kedaluwarsa — login ulang lalu generate lagi. Kunci ARKX Nxbot Anda tidak bermasalah, jadi jangan ganti API key.',
        )
      }
      if (res.status === 401 || res.status === 403) {
        if (auth.master) throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot: kunci server ditolak (HTTP ${res.status})`)
        throw new Error(session
          ? 'ARKX Nxbot: session cookie kedaluwarsa — login ulang di nexabot.id lalu paste cookie baru'
          : 'ARKX Nxbot: API key tidak valid')
      }
      if (res.status === 402) {
        if (auth.master) throw new Error(jsonErrorMessage(errText) || 'ARKX Nxbot: pembayaran generate belum terverifikasi server')
        throw new Error('ARKX Nxbot: Kredit tidak cukup (perlu 0.1)')
      }

      // Retry HANYA untuk 429: upstream menolak rate-limited tanpa membuat job.
      // 5xx/timeout sengaja tidak diulang — job bisa sudah terbentuk (kredit ganda).
      // Kecuali 503 throttle (hitungan mundur di body) — lihat submitNexabot.
      if (res.status === 503) {
        const waitSeconds = parseNexabotThrottleSeconds(errText)
        if (waitSeconds != null) throw new NexabotThrottleError(waitSeconds)
      }
      if (res.status === 429) {
        const keputusan = nexabotSubmit429Decision({
          attempt,
          attempts,
          retryAfterHeader: res.headers.get('retry-after'),
          errText,
          antrianSendiri: isAntreanRelay(errText),
          sisaBudgetMs: budgetMs - (Date.now() - mulai),
          sisaQueueBudgetMs: queueBudgetMs - (Date.now() - mulai),
          sudahMenungguMs: Date.now() - mulai,
          opts: { baseMs, maxMs, random },
        })
        if (keputusan.ulang) {
          onRetry?.({ attempt, status: res.status, delayMs: keputusan.delayMs, message: keputusan.message })
          console.warn(`[nexabot] GPT Image ${res.status} (${keputusan.message}) — coba lagi dalam ${Math.round(keputusan.delayMs / 1000)}s`)
          await sleep(keputusan.delayMs)
          continue
        }
        throw new Error(keputusan.akhir || `ARKX Nxbot: ${keputusan.message}`)
      }

      throw new Error(`ARKX Nxbot HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }

    const data = await res.json()
    const id = data.id || data.job_id || data.taskId
    if (!data.ok || !id) {
      throw new Error(data.error || 'ARKX Nxbot: submit GPT Image gagal')
    }
    return { ok: true, id, cost: data.cost, creditBalance: data.credit_balance }
  }
}

/**
 * Poll sampai `completed`/`failed`, maksimum 6 menit seperti halaman web-nya.
 * `onProgress` dipanggil tiap perubahan progress/phase untuk log UI.
 */
export async function pollNexabotGptImage(
  jobId: string,
  authOverride?: NexabotAuth | string,
  onProgress?: (msg: string) => void,
  opts: NexabotRetryOptions & { maxTotalMs?: number } = {}
): Promise<NexabotGptImageJob> {
  const { maxAttempts = 180, baseMs = 2000, maxMs = 10000, maxTotalMs = 6 * 60 * 1000, random, onRetry } = opts
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !cookies && !auth.master) throw new Error('ARKX Nxbot: tidak ada API key / cookie session yang valid')

  const attempts = Math.max(1, maxAttempts)
  const startedAt = Date.now()
  let attempt = 0
  let identitasDiperbarui = 0
  let transientStreak = 0
  let delayMs = baseMs
  let lastProgress = -1
  let lastPhase = ''

  while (attempt < attempts) {
    if (attempt > 0) {
      await sleep(delayMs)
    }
    attempt++

    let res: Response
    try {
      res = await fetch(`${NEXABOT_BASE}/gpt-image/${encodeURIComponent(jobId)}`, {
        headers: { ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
      })
    } catch (err: any) {
      // Jaringan/proxy putus — bukan berarti job gagal.
      transientStreak++
      delayMs = nexabotRetryDelayMs({ attempt: transientStreak, opts: { baseMs, maxMs, random } })
      onRetry?.({ attempt, status: null, delayMs, message: err?.message || 'koneksi terputus' })
      if (transientStreak >= MAX_CONSECUTIVE_TRANSIENT) {
        throw new Error(`ARKX Nxbot tidak merespons (${transientStreak} percobaan berturut-turut gagal) — cek status GPT Image ${jobId} di nexabot.id.`)
      }
      if (Date.now() - startedAt > maxTotalMs) {
        throw new Error(`ARKX Nxbot polling timeout (${Math.round((Date.now() - startedAt) / 1000)}s) — cek status GPT Image ${jobId} di nexabot.id.`)
      }
      continue
    }

    const verdict = nexabotHttpVerdict(res.status)
    if (verdict === 'fatal') {
      const errText = await res.text().catch(() => '')
      // Yang ditolak relay adalah SESI APP kita (access token 15 menit mati —
      // tab yang dibekukan browser tidak menjalankan tick perpanjangan sesi di
      // App.tsx), bukan kunci ARKX Nxbot. Segarkan sesi, lalu ulangi request ini.
      if (isNexabotRelayIdentityError(res.status, errText)) {
        if (identitasDiperbarui < MAKS_ULANG_IDENTITAS && (await segarkanSesiApp())) {
          identitasDiperbarui++
          continue
        }
        throw new NexabotAppSessionError(
          `Sesi app kedaluwarsa di tengah job GPT Image ${jobId.slice(0, 8)} — login ulang, hasilnya masih bisa diambil ±30 menit. Kunci ARKX Nxbot Anda tidak bermasalah, jadi jangan ganti API key.`,
        )
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error('ARKX Nxbot: session cookie kedaluwarsa — login ulang di nexabot.id lalu paste cookie baru')
      }
      throw new Error(`ARKX Nxbot GPT Image tidak ditemukan atau gagal — ${describeNexabotStatus(res.status)}${errText ? `: ${errText.slice(0, 120)}` : ''}`)
    }
    if (verdict === 'retry') {
      transientStreak++
      delayMs = nexabotRetryDelayMs({ attempt: transientStreak, retryAfterHeader: res.headers.get('retry-after'), opts: { baseMs, maxMs, random } })
      onRetry?.({ attempt, status: res.status, delayMs, message: describeNexabotStatus(res.status) })
      if (transientStreak >= MAX_CONSECUTIVE_TRANSIENT || Date.now() - startedAt > maxTotalMs) {
        throw new Error(`ARKX Nxbot tidak merespons (${describeNexabotStatus(res.status)}) — cek status GPT Image ${jobId} di nexabot.id.`)
      }
      continue
    }

    const data = await res.json().catch(() => null)
    if (!data?.ok || !data.job) {
      throw new Error(data?.error || 'ARKX Nxbot: respons status GPT Image tidak valid')
    }
    const job: NexabotGptImageJob = data.job
    // URL hasil dialihkan ke relay (lihat gptImageDownloadUrl) begitu status
    // diproses — sekali di sini, semua pemakai (galeri, unduh, R2) konsisten.
    if (Array.isArray(job.images)) {
      job.images = job.images.map((im) =>
        im && typeof im.url === 'string' ? { ...im, url: gptImageDownloadUrl(im.url) } : im,
      )
    }

    if (job.status === 'completed') return job
    if (job.status === 'failed') {
      const msg = typeof job.error === 'string' ? job.error : job.error?.message
      throw new Error(msg || 'ARKX Nxbot: generate GPT Image gagal')
    }

    transientStreak = 0
    if (typeof job.progress === 'number' && job.progress !== lastProgress) {
      lastProgress = job.progress
      onProgress?.(`  ${job.progress}%${job.phase ? ` — ${job.phase}` : ''}`)
    }
    if (job.phase && job.phase !== lastPhase) {
      lastPhase = job.phase
      onProgress?.(`  ${job.phase}`)
    }

    if (Date.now() - startedAt > maxTotalMs) {
      throw new Error(`ARKX Nxbot polling timeout (${Math.round((Date.now() - startedAt) / 1000)}s) — cek status GPT Image ${jobId} di nexabot.id.`)
    }
  }

  throw new Error(`ARKX Nxbot: polling GPT Image ${jobId} berhenti setelah ${attempts} percobaan.`)
}

/**
 * Unduh byte hasil GPT Image dari relay DENGAN header auth.
 *
 * Kenapa perlu: URL hasil dialihkan ke rute download relay yang menuntut
 * kredensial (diuji: tanpa header -> 400), sehingga `<img>` galeri tidak
 * bisa memakainya. Fungsi ini mengambil byte dengan autentikasi lalu
 * pemanggil menyimpannya di browser (IndexedDB lewat addResult) — tanpa R2.
 * Menerima URL mentah upstream (/api/v1/...) maupun yang sudah dialihkan
 * poll (idempoten, lihat gptImageDownloadUrl).
 */
export async function downloadNexabotGptImage(
  rawUrl: string,
  authOverride?: NexabotAuth | string,
): Promise<{ ok: boolean; blob?: Blob; error?: string }> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  try {
    const res = await fetch(gptImageDownloadUrl(rawUrl), {
      headers: { ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
    })
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      return { ok: false, error: `HTTP ${res.status}${errText ? ` — ${errText.slice(0, 160)}` : ''}` }
    }
    const contentType = res.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      const data = await res.json().catch(() => null)
      return { ok: false, error: data?.error || 'respons upstream bukan gambar' }
    }
    const blob = await res.blob()
    if (!blob.size) return { ok: false, error: 'file kosong' }
    return { ok: true, blob }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'gagal mengunduh hasil GPT Image' }
  }
}

// ═══════════════════════════════════════════════════════════════════
// CLONE VOICE + ELEVENLABS
// ═══════════════════════════════════════════════════════════════════
//
// Cookie sesi memakai kontrak web nexabot.id/voice-generator (metadata voice
// lengkap + pengaturan ekspresi). API key memakai API resmi v1:
//   GET  /api/v1/voices      → { voices: [{ voice_id, ... }] }
//   POST /api/v1/voice/clone → multipart: file, name, gender
//   POST /api/v1/voice       → { text, voice_id, language_code, speed }
// Relay memilih jalur dari jenis kredensial; klien tetap memakai
// /api/public/nexabot/*.

export interface NexabotVoiceOption {
  id: string
  name: string
  provider: string
  /** Metadata lengkap dari /api/generators/voices (dipakai filter & panel ekspresi). */
  gender?: string
  ages?: string[]
  characters?: string[]
  scenarios?: string[]
  languages?: string[]
  style?: string
  sample?: string
  isCloned?: boolean
  /** NexaVoice 2.0: demo | clone | designed | … dari GET /api/v1/voices. */
  kind?: string
  /** NexaVoice 2.0: sample_url pratinjau (sering null di upstream). */
  sampleUrl?: string
  /** NexaVoice 2.0: bahasa suara (tunggal); languages [] = semua bahasa. */
  language?: string
  /** NexaVoice 2.0: trait vokal bawaan suara. */
  instruct?: string
  description?: string
  traits?: string[]
  /** Rute asal voice: ID ElevenLabs langsung tidak boleh ke endpoint Nexabot. */
  source?: 'nexabot' | 'elevenlabs'
  defaultModel?: string
  defaults?: Partial<VoiceSettings>
  features?: Partial<Record<keyof VoiceSettings, boolean>>
}

// Bentuk respons asli upstream tidak selalu punya `id`:
//   clone → { ok:true, voice:{ userId, name:"gvWMqSJaJuOBpgm6GoAA",
//             displayName:"podace ok", provider:"elevenlabs", … } }
// Di situ `name` adalah voice id ElevenLabs dan `displayName` nama yang diisi
// pengguna, jadi id harus dicari di beberapa kemungkinan field.
const POLA_ID_VOICE = /^[A-Za-z0-9_-]{16,}$/

/** Daftar voice terakhir yang berhasil dimuat (cadangan saat sesi habis). */
const NEXABOT_VOICES_CACHE = 'arkxmotion.nexabot.voiceList'
const NEXAVOICE_VOICES_CACHE = 'arkxmotion.nexavoice.voiceList'

/** Pesan ramah untuk penolakan relay/upstream, termasuk halaman HTML 502. */
function pesanGagalUpstream(status: number, text: string): string {
  const json = jsonErrorMessage(text)
  if (json) return json
  if (status === 502 || status === 503 || status === 504) {
    return `Server ARKX Nxbot sedang gangguan (HTTP ${status}). Coba lagi beberapa saat.`
  }
  if (status === 401) {
    return 'Sesi web ARKX Nxbot kedaluwarsa. Login ulang di nexabot.id, lalu perbarui cookie di halaman Providers.'
  }
  if (status === 400) return 'Kredensial ARKX Nxbot belum lengkap (API key atau cookie).'
  return `Permintaan ke ARKX Nxbot gagal (HTTP ${status}).`
}

function bacaIdVoice(v: any): string {
  if (!v || typeof v !== 'object') return ''
  for (const k of [v.id, v.voiceId, v.voice_id, v.speakerId, v.speaker_id, v.voice]) {
    if (k && String(k).trim()) return String(k).trim()
  }
  const nama = String(v.name || '').trim()
  if (nama && !nama.includes(' ') && POLA_ID_VOICE.test(nama)) return nama
  return ''
}

function bacaNamaVoice(v: any, cadangan: string): string {
  if (!v || typeof v !== 'object') return cadangan
  const label = String(v.displayName || v.display_name || v.label || v.title || '').trim()
  if (label) return label
  const nama = String(v.name || '').trim()
  if (nama && nama !== bacaIdVoice(v)) return nama
  return cadangan
}

/** Daftar voice siap pakai (ElevenLabs / MiniMax / Microsoft) dari upstream. */
/** Metadata lengkap voice dari /api/generators/voices (filter + ekspresi). */
function voiceDariUpstream(v: any): NexabotVoiceOption {
  const list = (x: any): string[] => Array.isArray(x) ? x.map(String).filter(Boolean) : []
  const angka = (x: any): number | undefined =>
    typeof x === 'number' && Number.isFinite(x) ? x : undefined
  const hasil: NexabotVoiceOption = {
    id: bacaIdVoice(v),
    name: bacaNamaVoice(v, String(v?.name || v?.label || v?.title || '')),
    provider: String(v.provider || 'ElevenLabs'),
  }
  if (v.gender) hasil.gender = String(v.gender)
  if (v.ages) hasil.ages = list(v.ages)
  if (v.characters) hasil.characters = list(v.characters)
  if (v.scenarios) hasil.scenarios = list(v.scenarios)
  if (v.languages) hasil.languages = list(v.languages)
  if (v.style) hasil.style = String(v.style)
  if (v.sample) hasil.sample = String(v.sample)
  if (v.sample_url || v.sampleUrl) hasil.sampleUrl = String(v.sample_url || v.sampleUrl)
  if (v.kind) hasil.kind = String(v.kind)
  if (v.language) hasil.language = String(v.language)
  if (v.instruct) hasil.instruct = String(v.instruct)
  if (v.description) hasil.description = String(v.description)
  if (v.traits) hasil.traits = Array.isArray(v.traits) ? list(v.traits) : [String(v.traits)]
  if (typeof v.isCloned === 'boolean') hasil.isCloned = v.isCloned
  else if (['clone', 'cloned', 'custom'].includes(String(v.kind || '').toLowerCase())) hasil.isCloned = true
  if (v.defaultModel) hasil.defaultModel = String(v.defaultModel)
  const defaults: Partial<VoiceSettings> = {}
  for (const k of ['style', 'stability', 'similarityBoost', 'speed', 'pitch'] as const) {
    const n = angka(v.defaults?.[k])
    if (n !== undefined) defaults[k] = n
  }
  if (Object.keys(defaults).length > 0) hasil.defaults = defaults
  const features: Partial<Record<keyof VoiceSettings, boolean>> = {}
  for (const k of ['style', 'stability', 'similarityBoost', 'speed', 'pitch'] as const) {
    if (typeof v.features?.[k] === 'boolean') features[k] = v.features[k]
  }
  if (Object.keys(features).length > 0) hasil.features = features
  return hasil
}

export interface NexabotVoiceLibrary {
  voices: NexabotVoiceOption[]
  facets: VoiceFacets | null
}

export interface NexabotVoiceLibraryQuery {
  /** true = daftar NexaVoice 2.0 (GET /api/v1/voices lewat relay, API key dulu). */
  nexavoice?: boolean
  q?: string
  gender?: string
  custom?: boolean
}

export async function fetchNexabotVoiceLibrary(
  authOverride?: NexabotAuth | string,
  query?: NexabotVoiceLibraryQuery,
): Promise<NexabotVoiceLibrary> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  // Daftar terakhir yang berhasil disimpan di browser: `/voices` butuh sesi web
  // ARKX Nxbot, jadi tanpa cadangan ini pemilih suara jadi kosong begitu sesi
  // kedaluwarsa.
  const kunciCache = query?.nexavoice ? NEXAVOICE_VOICES_CACHE : NEXABOT_VOICES_CACHE
  const bacaCache = (): NexabotVoiceOption[] => {
    try {
      const raw = localStorage.getItem(kunciCache)
      const list = raw ? JSON.parse(raw) : []
      return Array.isArray(list) ? list : []
    } catch { return [] }
  }
  try {
    const qs = new URLSearchParams()
    if (query?.nexavoice) qs.set('source', 'nexavoice')
    if (query?.q) qs.set('q', query.q)
    if (query?.gender) qs.set('gender', query.gender)
    if (query?.custom) qs.set('custom', '1')
    const res = await fetch(`${NEXABOT_BASE}/voices${qs.size ? `?${qs}` : ''}`, {
      headers: { ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
    })
    const text = await res.text().catch(() => '')
    let data: any
    try { data = JSON.parse(text) } catch { data = null }
    if (!res.ok || !data || data.ok === false) {
      const sisa = bacaCache()
      console.warn('[fetchNexabotVoices] gagal:', res.status, text.slice(0, 200))
      if (sisa.length > 0) return { voices: sisa, facets: null }
      throw new Error(pesanGagalUpstream(res.status, text))
    }
    const daftar = Array.isArray(data.voices) ? data.voices : []
    const hasil = daftar
      .map(voiceDariUpstream)
      .filter((v: NexabotVoiceOption) => v.id && v.name)
    if (hasil.length > 0) {
      try { localStorage.setItem(kunciCache, JSON.stringify(hasil)) } catch { /* kuota penuh */ }
    }
    const f = data.facets || {}
    const facets: VoiceFacets = {
      genders: Array.isArray(f.genders) ? f.genders.map(String) : [],
      ages: Array.isArray(f.ages) ? f.ages.map(String) : [],
      characters: Array.isArray(f.characters) ? f.characters.map(String) : [],
      scenarios: Array.isArray(f.scenarios) ? f.scenarios.map(String) : [],
    }
    return { voices: hasil, facets }
  } catch (e: any) {
    const sisa = bacaCache()
    console.warn('[fetchNexabotVoices] error:', e.message)
    if (sisa.length > 0) return { voices: sisa, facets: null }
    throw new Error(e?.message || 'Daftar suara tidak bisa dimuat')
  }
}

export async function fetchNexabotVoices(
  authOverride?: NexabotAuth | string,
): Promise<NexabotVoiceOption[]> {
  return (await fetchNexabotVoiceLibrary(authOverride)).voices
}

export interface NexabotVoiceCloneParams {
  file: File | Blob
  name: string
  gender: 'female' | 'male' | string
  /** NexaVoice 2.0: transkrip sample (kosong = auto-transcribe upstream). */
  refText?: string
  /** NexaVoice 2.0: bahasa sample, mis. "Indonesian" (default Auto). */
  language?: string
}

/** Clone voice dari sample audio (multipart, sama seperti halaman upstream). */
export async function submitNexabotVoiceClone(
  params: NexabotVoiceCloneParams,
  authOverride?: NexabotAuth | string,
): Promise<NexabotVoiceOption> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const fd = new FormData()
  const namaFile = params.file instanceof File ? params.file.name : 'sample.wav'
  fd.append('files', params.file, namaFile)
  fd.append('name', params.name)
  fd.append('gender', params.gender)
  if (params.refText?.trim()) fd.append('ref_text', params.refText.trim())
  if (params.language?.trim()) fd.append('language', params.language.trim())

  const res = await fetch(`${NEXABOT_BASE}/voice-clone`, {
    method: 'POST',
    // Content-Type sengaja tidak di-set: browser menambahkan boundary-nya.
    headers: { ...authHeaders(auth), ...(await appAuthHeadersFresh()) },
    body: fd,
  })

  const text = await res.text().catch(() => '')
  let data: any
  try { data = JSON.parse(text) } catch { data = null }
  if (!res.ok || !data || data.ok === false) {
    throw new Error(data?.error || pesanGagalUpstream(res.status, text))
  }
  const v = data.voice || data.data?.voice || data
  const id = bacaIdVoice(v)
  if (!id) {
    throw new Error('Clone voice selesai tanpa speaker id (respons upstream: ' + text.slice(0, 160) + ')')
  }
  return {
    id,
    name: bacaNamaVoice(v, params.name),
    provider: String(v.provider || 'NexaVoice 2.0'),
    gender: v.gender ? String(v.gender) : params.gender,
    kind: String(v.kind || 'clone'),
    isCloned: true,
  }
}

export interface NexabotVoiceTimestamp {
  text: string
  start: number
  end?: number
}

export interface NexabotElevenLabsResult {
  url: string
  timestamps: NexabotVoiceTimestamp[]
  voiceId?: string
  creditCost?: number
  creditBalance?: number
  /** Durasi audio (detik) dari respons NexaVoice 2.0, bila dikirim upstream. */
  duration?: number
}

/** Normalisasi timestamp kata dari respons voice API v1 / web. */
export function parseNexabotVoiceTimestamps(value: unknown): NexabotVoiceTimestamp[] {
  if (!Array.isArray(value)) return []
  const hasil: NexabotVoiceTimestamp[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const text = String(row.text ?? row.word ?? '').trim()
    const start = Number(row.start ?? row.start_time ?? row.startTime)
    const endRaw = row.end ?? row.end_time ?? row.endTime
    const end = endRaw == null ? undefined : Number(endRaw)
    if (!text || !Number.isFinite(start) || start < 0) continue
    hasil.push({
      text,
      start,
      ...(end != null && Number.isFinite(end) && end > start ? { end } : {}),
    })
  }
  return hasil.sort((a, b) => a.start - b.start)
}

function formatSrtTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000))
  const ms = totalMs % 1000
  const totalSeconds = Math.floor(totalMs / 1000)
  const detik = totalSeconds % 60
  const menit = Math.floor(totalSeconds / 60) % 60
  const jam = Math.floor(totalSeconds / 3600)
  return `${String(jam).padStart(2, '0')}:${String(menit).padStart(2, '0')}:${String(detik).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

/** Timestamp kata → SRT, satu kata per cue. */
export function nexabotTimestampsToSrt(timestamps: NexabotVoiceTimestamp[]): string {
  return timestamps.map((item, index) => {
    const next = timestamps[index + 1]
    const end = item.end && item.end > item.start
      ? item.end
      : next && next.start > item.start
        ? next.start
        : item.start + 0.4
    return `${index + 1}\n${formatSrtTime(item.start)} --> ${formatSrtTime(end)}\n${item.text}`
  }).join('\n\n') + (timestamps.length ? '\n' : '')
}

export interface NexabotElevenLabsParams {
  /** Layanan: elevenlabs = jalur web ElevenLabs, natural = NexaVoice 2.0 API. */
  provider?: 'elevenlabs' | 'natural'
  /** Mode resmi /api/v1/voice untuk voice demo/clone: natural | clone. */
  voiceMode?: 'natural' | 'clone'
  text: string
  /** Id voice upstream (hasil clone atau dari daftar /voices). */
  speakerId: string
  languageCode?: string
  /** Model ElevenLabs — eleven_v4 | eleven_v3 | multilingual_v2 | turbo... */
  model?: string
  /** Pengaturan ekspresi; default mengikuti halaman nexabot.id/voice-generator. */
  style?: number
  stability?: number
  similarityBoost?: number
  speed?: number
  pitch?: number
  /** NexaVoice 2.0: nama/kode bahasa output, mis. "indonesian", "english". */
  language?: string
  /** NexaVoice 2.0: trait vokal, mis. "female, young adult, high pitch, whisper". */
  instruct?: string
  /** NexaVoice 2.0: broadcast | cinematic | podcast | warm | bright | raw. */
  effectPreset?: string
  /** NexaVoice 2.0: langkah kualitas 8–64 (default 32). */
  numStep?: number
  /** NexaVoice 2.0: 0.5–4 (default 2). */
  guidanceScale?: number
  /** NexaVoice 2.0: 0–1 (default 0.1). */
  tShift?: number
  /** NexaVoice 2.0: seed tetap untuk hasil yang bisa diulang. */
  seed?: number
  /** NexaVoice 2.0: target durasi dalam detik (opsional). */
  duration?: number
}

/** Teks → suara ElevenLabs. Mengembalikan URL audio hasil. */
export async function submitNexabotElevenLabsResult(
  params: NexabotElevenLabsParams,
  authOverride?: NexabotAuth | string,
): Promise<NexabotElevenLabsResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  // Upstream nexabot.id sering membalas 502/504 sesaat (teramati berulang
  // 22 Des 2026): generate yang gagal transient dicoba ulang otomatis
  // maks 3x dengan jeda naik — tarif upstream voice hanya 0,02 kredit dan
  // gagal upstream direfund otomatis, jadi retry jauh lebih murah daripada
  // menyerah di percobaan pertama.
  const cobaSekali = async (): Promise<NexabotElevenLabsResult> => {
  const res = await fetch(`${NEXABOT_BASE}/elevenlabs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(auth),
      ...(await appAuthHeadersFresh()),
    },
    body: JSON.stringify((() => {
      const payload = buildVoicePayload({
        text: params.text,
        speakerId: params.speakerId,
        languageCode: params.languageCode || 'id-id',
        model: params.model || 'eleven_v4',
        settings: {
          style: params.style ?? DEFAULT_VOICE_SETTINGS.style,
          stability: params.stability ?? DEFAULT_VOICE_SETTINGS.stability,
          similarityBoost: params.similarityBoost ?? DEFAULT_VOICE_SETTINGS.similarityBoost,
          speed: params.speed ?? DEFAULT_VOICE_SETTINGS.speed,
          pitch: params.pitch ?? DEFAULT_VOICE_SETTINGS.pitch,
        },
      })
      if (params.provider) payload.provider = params.provider
      if (params.voiceMode) payload.voiceMode = params.voiceMode
      // Parameter NexaVoice 2.0 — hanya jalur API key di relay yang memakainya.
      if (params.language) payload.language = params.language
      if (params.instruct) payload.instruct = params.instruct
      if (params.effectPreset) payload.effect_preset = params.effectPreset
      if (params.numStep != null) payload.num_step = params.numStep
      if (params.guidanceScale != null) payload.guidance_scale = params.guidanceScale
      if (params.tShift != null) payload.t_shift = params.tShift
      if (params.seed != null) payload.seed = params.seed
      if (params.duration != null) payload.duration = params.duration
      return payload
    })()),
  })

  const text = await res.text().catch(() => '')
  let data: any
  try { data = JSON.parse(text) } catch { data = null }
  if (!res.ok || !data || data.ok === false) {
    throw Object.assign(new Error(data?.error || pesanGagalUpstream(res.status, text)), { status: res.status })
  }
  const hasil = data.result || data
  const url = String(hasil.audioUrl || hasil.audio_url || hasil.url || '')
  if (!url) throw new Error('Generate ElevenLabs selesai tanpa URL audio')
  return {
    url,
    timestamps: parseNexabotVoiceTimestamps(hasil.timestamps ?? data.timestamps),
    voiceId: String(hasil.voice_id || hasil.voiceId || data.voice_id || data.voiceId || '') || undefined,
    creditCost: typeof (hasil.credit_cost ?? data.credit_cost) === 'number'
      ? (hasil.credit_cost ?? data.credit_cost)
      : undefined,
    creditBalance: typeof (hasil.credit_balance ?? data.credit_balance) === 'number'
      ? (hasil.credit_balance ?? data.credit_balance)
      : undefined,
    duration: typeof (hasil.duration ?? data.duration) === 'number'
      ? (hasil.duration ?? data.duration)
      : undefined,
  }
  }
  let errorTerakhir: any = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await cobaSekali()
    } catch (e: any) {
      errorTerakhir = e
      const status = Number(e?.status || 0)
      const transient = [429, 500, 502, 503, 504].includes(status)
        || /fetch failed|Failed to fetch|network|timed out|timeout|gangguan/i.test(String(e?.message || ''))
      if (!transient || attempt === 2) throw e
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)))
    }
  }
  throw errorTerakhir
}

/**
 * Natural TTS bawaan Nexabot (Achernar/Achird/dkk): jalur resminya BUKAN
 * POST /api/v1/voice (itu voice_id demo/clone/desain NexaVoice), melainkan
 * job mode `tts` dengan payload persis {mode, prompt, voice} — sama seperti
 * nexabot_tts di katalog API. Mengirim nama bawaan sebagai voice_id +
 * language "indonesian" ke /api/v1/voice membuat upstream menjawab 502
 * (kasus Alexander 26 Des 2026, voice Achird 658 karakter), padahal di
 * Nexabot sendiri generate-nya normal. Bahasa mengikuti teks prompt;
 * endpoint ini tidak menerima language/speed/effect.
 * Submit 502/503/504 sesaat diulang maks 3x dengan tiket charge yang sama
 * (auth diteruskan apa adanya) — saldo member tidak dipotong ulang, dan
 * relay juga failover ke akun server lain sebelum menjawab 5xx.
 */
export async function submitNexabotNaturalTtsResult(
  params: { text: string; voice: string },
  authOverride?: NexabotAuth | string,
  onProgress?: (msg: string) => void,
): Promise<NexabotElevenLabsResult> {
  let errorTerakhir: any = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const submitted = await submitNexabot(
        { mode: 'tts', prompt: params.text, voice: params.voice || 'Achernar' },
        authOverride,
      )
      if (!submitted.ok || !submitted.jobId) {
        if (submitted.downloadUrl) {
          return { url: submitted.downloadUrl, timestamps: [], voiceId: params.voice, creditCost: submitted.creditCost, creditBalance: submitted.creditBalance }
        }
        throw new Error('Natural TTS: submit job gagal tanpa job id')
      }
      const job: any = await pollNexabotJob(submitted.jobId, authOverride, onProgress, {
        maxAttempts: 120, baseMs: 2000, maxMs: 8000, maxTotalMs: 10 * 60 * 1000,
      })
      const urlLangsung = String(job?.download_url || job?.downloadUrl || job?.url || job?.result_url || '')
      if (/^https?:\/\//i.test(urlLangsung)) {
        return { url: urlLangsung, timestamps: [], voiceId: params.voice, creditCost: submitted.creditCost, creditBalance: submitted.creditBalance }
      }
      const dl = await downloadNexabotResult(submitted.jobId, authOverride)
      if (!dl.ok || !dl.url) throw new Error(dl.error || 'Natural TTS: gagal mengunduh hasil job')
      return { url: dl.url, timestamps: [], voiceId: params.voice, creditCost: submitted.creditCost, creditBalance: submitted.creditBalance }
    } catch (e: any) {
      errorTerakhir = e
      // Job yang sudah lahir (gagal terminal/macet/poll timeout) tidak boleh
      // di-submit ulang — hanya penolakan submit 5xx sesaat yang diulang.
      const pesan = String(e?.message || '')
      const transientSubmit = /HTTP (502|503|504)|gangguan|bad gateway|gateway timeout/i.test(pesan)
        && !/job gagal|job berputar|masih memproses|polling timeout/i.test(pesan)
      if (!transientSubmit || attempt === 2) throw e
      onProgress?.(`Natural TTS kena 5xx sesaat — coba lagi otomatis (${attempt + 2}/3), tanpa potong saldo lagi...`)
      await sleep(2000 * (attempt + 1))
    }
  }
  throw errorTerakhir
}

/** Teks → suara ElevenLabs. Mengembalikan URL audio hasil. */
export async function submitNexabotElevenLabs(
  params: NexabotElevenLabsParams,
  authOverride?: NexabotAuth | string,
): Promise<string> {
  return (await submitNexabotElevenLabsResult(params, authOverride)).url
}

/** Hapus voice hasil clone — relay memilih DELETE /api/v1/voice/clone (API key) atau /api/generators/voices/:id (cookie). */
export async function deleteNexabotVoice(
  voiceId: string,
  authOverride?: NexabotAuth | string,
): Promise<void> {
  const id = String(voiceId || '').trim()
  if (!id) throw new Error('Voice ID wajib diisi')
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const res = await fetch(`${NEXABOT_BASE}/voices/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {
      ...authHeaders(auth),
      ...(await appAuthHeadersFresh()),
    },
  })
  const text = await res.text().catch(() => '')
  let data: any
  try { data = JSON.parse(text) } catch { data = null }
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || pesanGagalUpstream(res.status, text))
  }
}

// ═══════════════════════════════════════════════════════════════
// Image Generator premium — dokumentasi publik nexabot.id (per 16 Nov 2026)
// + dokumen resmi POST /api/v1/image (Des 2026, dari Isabella):
// endpoint sinkron ini auth API key saja. Edit ber-referensi keluarga Nano
// dipetakan ke Nano Banana Pro 2.1, sedangkan GPT Image/MAI (termasuk GPT
// Image 2.5 Flare/Sunburst) dipertahankan sebagai model edit yang dipilih:
// model + `image_size` + referensi `images` (alias `refs`) dikirim apa adanya.
// Text-to-image bebas model apa saja lewat jalur job.
//
// POST /api/v1/image (sinkron): menunggu sampai gambar jadi, TIDAK ada
// job_id/poll/download terpisah — respons berisi url akhir. 0,1 kredit per
// gambar (tidak ditanggung API Unlimited upstream).
//
//   Nano Banana models: aspect (+ resolution untuk nano_banana_2 & pro saja).
//   Nano Banana Pro 2.1: aspect HANYA enum dokumen (auto, 1:1, 16:9, 9:16,
//     4:5, 5:4, 3:2, 2:3), tanpa resolution.
//   GPT Image & MAI models: image_size.
//   reference_images: data URI atau URL https, maksimum 10.
// ═══════════════════════════════════════════════════════════════

export const NEXABOT_PREMIUM_IMAGE_MODELS = [
  'nano_banana_2', 'nano_banana_2_lite', 'nano_banana_pro', 'nano_banana',
  'nano_banana_pro_2_1',
  'gpt_image_2', 'gpt_image_2_5_flare', 'gpt_image_2_5_sunburst',
  'mai_image_26_flash', 'mai_image_26', 'mai_image_25', 'mai_image_25_pro',
] as const

export const NANO_IMAGE_MODELS = ['nano_banana_2', 'nano_banana_2_lite', 'nano_banana_pro', 'nano_banana', 'nano_banana_pro_2_1'] as const
export const NANO_RESOLUTION_MODELS = ['nano_banana_2', 'nano_banana_pro'] as const
/** Nano Banana 2 punya rasio sinematik ekstra (4:1, 1:4, 8:1, 1:8). */
export const NANO_ASPECTS_STANDARD = ['auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16'] as const
export const NANO2_EXTRA_ASPECTS = ['4:1', '1:4', '8:1', '1:8'] as const
/** Enum aspect resmi POST /api/v1/image untuk Nano Banana Pro 2.1 (dokumen resmi Des 2026). */
export const NANO_PRO21_ASPECTS = ['auto', '1:1', '16:9', '9:16', '4:5', '5:4', '3:2', '2:3'] as const
export const IMAGE_RESOLUTIONS = ['0.5K', '1K', '2K', '4K'] as const
export const IMAGE_SIZES = ['landscape_4_3', 'landscape_16_9', 'square_hd', 'square', 'portrait_4_3', 'portrait_16_9', 'auto'] as const

export type NexabotImageModel = (typeof NEXABOT_PREMIUM_IMAGE_MODELS)[number]

/** Keluarga parameter model: nano (aspect/resolution) vs gpt/mai (image_size). */
export function nexabotImageFamily(model: string | undefined | null): 'nano' | 'gpt-mai' {
  return model && (NANO_IMAGE_MODELS as readonly string[]).includes(model) ? 'nano' : 'gpt-mai'
}

/**
 * Model efektif untuk edit ber-referensi.
 *
 * Keluarga Nano tetap memakai Nano Banana Pro 2.1 (jalur edit resmi yang
 * sudah terbukti menjaga identitas). GPT Image/MAI TIDAK boleh diam-diam
 * diganti Nano: GPT Image 2.5 Flare/Sunburst memang model generate + edit,
 * jadi id yang dipilih member diteruskan ke /api/v1/image bersama referensi.
 */
export function nexabotImageEditEffectiveModel(model: string | undefined | null): string {
  const dipilih = String(model || '').trim()
  if (!dipilih || nexabotImageFamily(dipilih) === 'nano') return 'nano_banana_pro_2_1'
  return dipilih
}

export interface NexabotImageParams {
  prompt: string
  /** Id model premium — default nano_banana_2 (sesuai dokumen). */
  model?: string
  /** Hanya nano models. */
  aspect?: string
  /** Hanya nano_banana_2 & nano_banana_pro. */
  resolution?: string
  /** Hanya gpt/mai models. */
  imageSize?: string
  /** Data URI atau URL https, maksimum 10. */
  references?: string[]
}

export interface NexabotImageResult {
  ok: true
  url: string
  model?: string
  /** Diisi upstream saat request tanpa refs dilayani oleh Nano Banana Pro. */
  fallback?: boolean
  requestedModel?: string
  creditCost?: number
  creditBalance?: number
  /** Hasil berasal dari fallback jalur job /api/v1/gpt-image (mesin sinkron mati). */
  viaJobFallback?: boolean
  /** Hasil berasal dari jalur job /api/v1/gpt-image langsung (bukan sinkron). */
  viaGptImageJob?: boolean
  /** Hasil berasal dari endpoint web /api/generators/image (pengganti gpt-image). */
  viaGeneratorsImage?: boolean
  /** Hasil berasal dari fallback EKSPERIMEN jalur job async mode=img dengan `images` (saat /image timeout 524). */
  viaJobExperiment?: boolean
}

const NANO_ASPECTS_SET = (model: string): readonly string[] =>
  model === 'nano_banana_2'
    ? [...NANO_ASPECTS_STANDARD, ...NANO2_EXTRA_ASPECTS]
    : model === 'nano_banana_pro_2_1'
      ? NANO_PRO21_ASPECTS
      : NANO_ASPECTS_STANDARD

/**
 * Augmentasi prompt edit gambar ber-referensi: perintahkan model menjaga
 * identitas orang di foto referensi.
 *
 * Kenapa perlu: prompt mentah ("pakai kacamata") tidak memberi tahu model
 * bahwa wajah di foto referensi harus dipertahankan — model bebas
 * mengimajinasikan ulang orangnya dan hasilnya jadi karakter berbeda.
 * Instruksi memakai bahasa prompt pengguna (Indonesia bila terdeteksi kata
 * Indonesia, Inggris bila tidak) dan TIDAK mengubah perintah aslinya — hanya
 * menambahkan penjaga identitas di depannya. Tanpa referensi prompt
 * dikembalikan apa adanya.
 */
export function augmentNexabotImageEditPrompt(prompt: string, refCount: number): string {
  const teks = prompt.trim()
  if (refCount <= 0 || !teks) return prompt
  const jamakId = refCount > 1 ? 'foto-foto referensi' : 'foto referensi'
  const jamakEn = refCount > 1 ? 'reference photos' : 'reference photo'
  const indonesia =
    /\b(pakai|tambahkan|tambah|ubah|ganti|jadikan|buatkan|bikin|dengan|seorang|pria|wanita|laki-laki|perempuan|foto|wajah|rambut|kacamata|baju|topi|senyum|berdiri|duduk|tolong|jangan|tetap|persis|aslinya|orang|anak|bayi|kakek|nenek)\b/i.test(teks)
  if (indonesia) {
    return `EDIT gambar referensi terlampir, jangan membuat gambar baru dari teks saja. Pertahankan subjek utama, wajah, identitas, penampilan, dan komposisi ${jamakId} persis seperti aslinya kecuali bagian yang diminta berubah. Hanya ubah sesuai perintah berikut dan jangan mengubah orangnya menjadi orang lain: ${teks}`
  }
  return `EDIT the attached reference image; do not create a new image from text alone. Keep the main subject, face, identity, appearance, and composition of the ${jamakEn} exactly as they are except for the requested change. Only change what the following instruction asks for, and do not turn them into a different person: ${teks}`
}

/**
 * Jalur edit gambar ARKX Nxbot berdasarkan kredensial & ada-tidaknya referensi.
 *
 * - Tanpa referensi → 'legacy-job': jalur job /generate mode=img yang lama
 *   (text-to-image sudah bagus di sana, jangan diubah).
 * - Referensi Nano + sesi cookie sendiri → 'generators-image': endpoint
 *   sinkron /api/v1/image menolak cookie upstream (401), sedangkan endpoint
 *   web /api/generators/image menerima cookie dan membawa `refs`.
 * - Referensi GPT Image/MAI + sesi cookie sendiri → 'image-sync': generator
 *   web selalu Nano Banana Pro 2.1 dan jalur job mode=img terbukti bisa
 *   mengabaikan referensi (hasil seperti text-to-image), jadi edit GPT/MAI
 *   dipaksa ke /api/v1/image sinkron. generateNexabotImageResilient
 *   mengganti auth cookie menjadi kunci server + tiket yang sama.
 * - Referensi + API key sendiri / kunci server → 'image-sync': /api/v1/image
 *   (kunci server disuntikkan relay dari pool; referensi diteruskan relay
 *   sebagai `images`). Nano dipetakan ke Pro 2.1; GPT Image/MAI dipertahankan.
 */
export type NexabotImageEditRoute = 'image-sync' | 'generators-image' | 'image-job' | 'legacy-job'

export function nexabotImageEditRoute(
  auth: { apiKey?: string | null; cookies?: string | null; master?: boolean; ticket?: number | string | null },
  refCount: number,
  model?: string | null,
): NexabotImageEditRoute {
  if (refCount <= 0) return 'legacy-job'
  if (auth.cookies && !auth.master) {
    return model && nexabotImageFamily(model) === 'gpt-mai' ? 'image-sync' : 'generators-image'
  }
  return 'image-sync'
}

export async function generateNexabotImage(
  params: NexabotImageParams,
  authOverride?: NexabotAuth | string,
): Promise<NexabotImageResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !cookies && !auth.master) {
    throw new Error('ARKX Nxbot: tidak ada API key / cookie session yang valid — cek format di halaman Providers')
  }

  const model = params.model || 'nano_banana_2'
  const body: Record<string, unknown> = { prompt: params.prompt, model }
  if (nexabotImageFamily(model) === 'nano') {
    const aspects = NANO_ASPECTS_SET(model)
    body.aspect = params.aspect && aspects.includes(params.aspect) ? params.aspect : (model === 'nano_banana_2' || model === 'nano_banana_pro_2_1' ? 'auto' : '1:1')
    if ((NANO_RESOLUTION_MODELS as readonly string[]).includes(model)) {
      body.resolution = params.resolution && (IMAGE_RESOLUTIONS as readonly string[]).includes(params.resolution) ? params.resolution : '1K'
    }
  } else {
    body.image_size = params.imageSize && (IMAGE_SIZES as readonly string[]).includes(params.imageSize) ? params.imageSize : 'landscape_4_3'
  }
  if (params.references?.length) {
    const refs = params.references.slice(0, 10)
    // Kirim semua nama alias yang pernah dipakai dokumen/upstream. Live
    // 21 Des 2026: GPT Image 2.5 dengan satu nama field saja menghasilkan
    // gambar seperti text-to-image (referensi diabaikan), jadi jangan
    // bergantung pada satu alias.
    body.images = refs
    body.refs = refs
    body.reference_images = refs
    body.references = refs
  }

  console.log(`[nexabot] Image submit (model: ${model}, refs: ${(body.reference_images as string[] | undefined)?.length || 0})`)

  const res = await fetch(`${NEXABOT_BASE}/image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(auth),
      ...(await appAuthHeadersFresh()),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(300_000),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    // Yang ditolak relay adalah SESI APP kita, bukan kunci ARKX Nxbot — segarkan, ulangi.
    if (isNexabotRelayIdentityError(res.status, errText)) {
      if (await segarkanSesiApp()) {
        return generateNexabotImage(params, authOverride)
      }
      throw new NexabotAppSessionError(
        'Sesi app kedaluwarsa — login ulang lalu generate lagi. Kunci ARKX Nxbot Anda tidak bermasalah, jadi jangan ganti API key.',
      )
    }
    if (res.status === 401 || res.status === 403) {
      if (auth.master) throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot: kunci server ditolak (HTTP ${res.status})`)
      throw new Error(cookies
        ? 'ARKX Nxbot: session cookie kedaluwarsa — login ulang di nexabot.id lalu paste cookie baru'
        : 'ARKX Nxbot: API key tidak valid')
    }
    if (res.status === 402) {
      if (auth.master) throw new Error(jsonErrorMessage(errText) || 'ARKX Nxbot: pembayaran generate belum terverifikasi server')
      throw new Error('ARKX Nxbot: Kredit tidak cukup (perlu 0.1)')
    }
    if (res.status === 429) {
      const errJson = (() => { try { return JSON.parse(errText) } catch { return null } })()
      if (errJson?.queued) {
        const tunggu = Number(errJson?.retry_after_seconds) || 30
        throw new NexabotThrottleError(tunggu)
      }
      throw new Error('ARKX Nxbot: terlalu banyak permintaan — coba lagi sebentar lagi')
    }
    if (res.status === 503) {
      const hasRefs = Array.isArray(body.reference_images) && body.reference_images.length > 0
      throw new Error('ARKX Nxbot: mesin gambar sedang penuh' + (hasRefs ? ' (request dengan referensi — coba lagi 2–3 menit; kredit tidak terpotong)' : ''))
    }
    // 524 / body HTML: jangan lempar HTML mentah ke log/user (lihat
    // sanitizeNexabotHttpError — dipakai jalur generators sejak PR #74).
    // Status lain tetap format lama supaya pesan JSON upstream utuh.
    throw new Error(
      res.status === 524 || /^\s*<!doctype html|^\s*<html/i.test(errText)
        ? sanitizeNexabotHttpError(res.status, errText)
        : `ARKX Nxbot HTTP ${res.status}: ${errText.slice(0, 200)}`,
    )
  }

  const data = await res.json()
  const url = data?.url
  if (data?.ok === false || !url) {
    throw new Error(data?.error || 'ARKX Nxbot: generate gambar gagal')
  }
  return {
    ok: true,
    url: String(url),
    model: data.model,
    fallback: !!data.fallback,
    requestedModel: data.requested_model,
    creditCost: data.credit_cost,
    creditBalance: data.credit_balance,
  }
}

// ═══════════════════════════════════════════════════════════════
// FALLBACK — mesin /api/v1/image mati / menolak kredensial → endpoint web
// /api/generators/image (nexabot.id/image-generator)
//
// 16 Nov 2026: endpoint sinkron /api/v1/image menjawab HTTP 502
// {"error":"image engine initialization failed (401).","refunded":true} untuk
// model non-GPT (nano_banana*, mai_image*) — mesin per-model di sisi
// nexabot.id gagal init dan kredit di-refund upstream.
// Des 2026: /api/v1/image juga menolak kredensial server pool (401 — pool
// tampaknya cookie-only, bukan API key), dan jalur job /api/v1/gpt-image
// yang dulu dipakai sebagai fallback SUDAH MATI upstream (404 halaman HTML).
// Penggantinya adalah endpoint web /api/generators/image (dibaca dari bundle
// halaman image-generator): sinkron, menerima sesi cookie, membawa `refs`.
// Fungsi ini mencoba jalur sinkron dulu, lalu otomatis beralih ke sana saat
// mesinnya mati atau kredensial ditolak, dan mengembalikan bentuk
// NexabotImageResult yang sama supaya pemanggil (EditImage dkk.) tidak perlu
// berubah. Model yang diminta TIDAK dipakai di jalur fallback: endpoint web
// selalu memakai Nano Banana Pro 2.1 saat ada referensi.
// ═══════════════════════════════════════════════════════════════

/** Kegagalan mesin gambar di sisi upstream — BUKAN masalah kredensial kita. */
export function isNexabotImageEngineError(message: string | undefined | null): boolean {
  return !!message && /image engine|engine initialization|initialization failed/i.test(message)
}

/**
 * Penolakan kredensial upstream (HTTP 401/403) — kunci server ditolak relay,
 * API key sendiri tidak valid, atau cookie sesi kedaluwarsa. BUKAN mesin mati
 * (lihat isNexabotImageEngineError) dan BUKAN saldo habis (402): jalur job
 * /api/v1/gpt-image menerima cookie maupun API key, jadi fallback ke sana
 * masih layak dicoba sekali.
 *
 * Termasuk 400 relay "tidak punya API key": pool server tidak punya API key
 * sama sekali, jadi /api/v1/image tidak bisa dipakai — fallback ke generator
 * web (sesi cookie) adalah satu-satunya jalan. Tanpa ini, edit ber-referensi
 * gagal langsung padahal cookie pool tersedia.
 */
export function isNexabotCredentialRejection(message: string | undefined | null): boolean {
  return !!message && /kunci server ditolak|ditolak penyedia|API key tidak valid|cookie kedaluwarsa|tidak punya API key/i.test(message)
}

/**
 * Timeout upstream saat /api/v1/image sinkron: HTTP 524 (Cloudflare —
 * generasi lebih lama dari ~100 detik, Des 2026) atau fetch yang diaborsi
 * timeout klien (300 detik). BUKAN mesin mati dan BUKAN kredensial —
 * fallback-nya jalur job async (bukan generator web yang sama sinkronnya
 * dan sama-sama 524).
 */
export function isNexabotUpstreamTimeout(message: string | undefined | null): boolean {
  return !!message && /HTTP 524|server ARKX Nxbot timeout|timed out|TimeoutError/i.test(message)
}

/**
 * Peta rasio string → enum angka gpt-image (1 = 1:1, 2 = 16:9, 5 = 9:16).
 * Model gpt/mai memakai image_size, bukan aspect — dipetakan juga dari situ.
 * Rasio tanpa padanan persis (21:9, 4:3, 4:1, ...) diambil yang terdekat.
 */
function nexabotAspectToGptImage(aspect?: string, imageSize?: string): NexabotGptImageAspect {
  const rasio = aspect
    || (imageSize === 'portrait_4_3' || imageSize === 'portrait_16_9' ? '9:16'
      : imageSize === 'square_hd' || imageSize === 'square' ? '1:1' : undefined)
  switch (rasio) {
    case '1:1': case '4:5': case '5:4': return 1
    case '9:16': case '3:4': case '2:3': case '1:4': case '1:8': return 5
    default: return 2 // 'auto' & semua rasio landscape terdekat ke 16:9
  }
}

export interface NexabotImageResilientOptions {
  /** Log progres fallback (ditampilkan di UI halaman pemanggil). */
  onLog?: (msg: string) => void
  /** Opsi polling job fallback — dipakai test supaya jeda nyaris nol. */
  poll?: NexabotRetryOptions & { maxTotalMs?: number }
}

/**
 * Jalur job /api/v1/gpt-image untuk edit gambar ber-referensi (dipakai halaman
 * web nexabot.id): submit {prompt, aspect, references, model?} → poll → unduh
 * sebagai blob. Menerima cookie sesi, API key, maupun kunci server (tiket).
 * Dipakai langsung untuk sesi cookie (yang tidak bisa memakai /image sinkron)
 * dan sebagai fallback generateNexabotImageResilient saat mesin sinkron mati
 * atau menolak kredensial.
 */
export async function generateNexabotGptImageJob(
  params: NexabotImageParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotImageResilientOptions = {},
): Promise<NexabotImageResult> {
  const onLog = opts.onLog
  const model = params.model || 'nano_banana_2'
  const referensi = (params.references || []).slice(0, GPT_IMAGE_REFERENCES_MAX)
  const isNano = nexabotImageFamily(model) === 'nano'
  const jalankan = async (modelDipakai?: string): Promise<{ job: NexabotGptImageJob; submit: NexabotGptImageSubmitResult }> => {
    const submit = await submitNexabotGptImage({
      prompt: params.prompt,
      aspect: nexabotAspectToGptImage(isNano ? params.aspect : undefined, isNano ? undefined : params.imageSize),
      references: referensi,
      ...(modelDipakai ? { model: modelDipakai } : {}),
    }, authOverride)
    if (!submit.ok || !submit.id) {
      throw new Error(submit.error || 'ARKX Nxbot: submit job GPT Image gagal')
    }
    const job = await pollNexabotGptImage(submit.id, authOverride, (msg) => onLog?.(`   ${msg}`), opts.poll)
    if (job.status !== 'completed') {
      throw new Error('ARKX Nxbot: job GPT Image tidak selesai')
    }
    return { job, submit }
  }

  let hasil: { job: NexabotGptImageJob; submit: NexabotGptImageSubmitResult }
  try {
    hasil = await jalankan(model)
  } catch (errSubmit: any) {
    // Auth/throttle/mesin job yang juga mati → tidak ada yang bisa diselamatkan.
    if (errSubmit instanceof NexabotAppSessionError || errSubmit instanceof NexabotThrottleError) throw errSubmit
    const pesan = String(errSubmit?.message || '')
    if (isNexabotImageEngineError(pesan)) throw errSubmit
    // Penolakan kredensial juga langsung dilempar: mengulang tanpa `model`
    // tidak akan memperbaiki kunci/cookie yang ditolak upstream.
    if (isNexabotCredentialRejection(pesan)) throw errSubmit
    // Model tertentu mungkin belum didukung mesin job — ulang tanpa `model`
    // (upstream memakai default GPT Image 2.5) supaya tetap ada hasil.
    onLog?.(`⚠️ Model ${model} ditolak mesin job (${pesan.slice(0, 90)}) — memakai default GPT Image 2.5...`)
    hasil = await jalankan(undefined)
  }

  const urlJob = hasil.job.images?.[0]?.url
  if (!urlJob) {
    throw new Error('ARKX Nxbot: job GPT Image tidak menghasilkan gambar')
  }
  // URL hasil butuh kredensial (lihat gptImageDownloadUrl) — unduh sebagai
  // blob di sini, pemanggil menerima blob: URL yang siap dipakai <img>.
  const dl = await downloadNexabotGptImage(urlJob, authOverride)
  if (!dl.ok || !dl.blob) {
    throw new Error(dl.error || 'ARKX Nxbot: gagal mengunduh hasil GPT Image')
  }
  return {
    ok: true,
    url: URL.createObjectURL(dl.blob),
    model,
    creditCost: hasil.submit.cost,
    creditBalance: hasil.submit.creditBalance,
    viaGptImageJob: true,
  }
}

/**
 * Edit gambar ber-referensi lewat endpoint web ARKX Nxbot /api/generators/image
 * (kontrak dibaca dari bundle halaman nexabot.id/image-generator, Des 2026):
 * POST {prompt, refs, aspect, use_unlimited} → {ok, image:{id, url}, credit_cost}.
 * Sinkron seperti /api/v1/image dan mengembalikan url akhir yang sama
 * bentuknya, tapi menerima sesi cookie (jalur web) — inilah pengganti
 * /api/v1/gpt-image yang sudah mati upstream (404 halaman HTML).
 * Model yang diminta TIDAK dikirim: endpoint ini selalu memakai Nano Banana
 * Pro 2.1 ("flow") saat ada referensi.
 */
export async function generateNexabotGeneratorsImage(
  params: NexabotImageParams,
  authOverride?: NexabotAuth | string,
): Promise<NexabotImageResult> {
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const { apiKey, cookies } = normalizeValues(auth)
  if (!apiKey && !cookies && !auth.master) {
    throw new Error('ARKX Nxbot: tidak ada API key / cookie session yang valid — cek format di halaman Providers')
  }

  const referensi = (params.references || []).slice(0, 10)
  const aspect = params.aspect || 'auto'
  console.log(`[nexabot] Generators Image submit (refs: ${referensi.length}, aspect: ${aspect})`)

  const res = await fetch(`${NEXABOT_BASE}/generators-image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(auth),
      ...(await appAuthHeadersFresh()),
    },
    body: JSON.stringify({ prompt: params.prompt, references: referensi, aspect }),
    signal: AbortSignal.timeout(300_000),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    // Yang ditolak relay adalah SESI APP kita, bukan kunci ARKX Nxbot — segarkan, ulangi.
    if (isNexabotRelayIdentityError(res.status, errText)) {
      if (await segarkanSesiApp()) {
        return generateNexabotGeneratorsImage(params, authOverride)
      }
      throw new NexabotAppSessionError(
        'Sesi app kedaluwarsa — login ulang lalu generate lagi. Kunci ARKX Nxbot Anda tidak bermasalah, jadi jangan ganti API key.',
      )
    }
    if (res.status === 401 || res.status === 403) {
      if (auth.master) throw new Error(jsonErrorMessage(errText) || `ARKX Nxbot: kunci server ditolak (HTTP ${res.status})`)
      throw new Error(cookies
        ? 'ARKX Nxbot: session cookie kedaluwarsa — login ulang di nexabot.id lalu paste cookie baru'
        : 'ARKX Nxbot: API key tidak valid')
    }
    if (res.status === 402) {
      if (auth.master) throw new Error(jsonErrorMessage(errText) || 'ARKX Nxbot: pembayaran generate belum terverifikasi server')
      throw new Error('ARKX Nxbot: Kredit tidak cukup (perlu 0.1)')
    }
    if (res.status === 429) {
      const errJson = (() => { try { return JSON.parse(errText) } catch { return null } })()
      if (errJson?.queued) {
        throw new NexabotThrottleError(Number(errJson?.retry_after_seconds) || 30)
      }
      throw new Error('ARKX Nxbot: terlalu banyak permintaan — coba lagi sebentar lagi')
    }
    if (res.status === 503) {
      throw new Error('ARKX Nxbot: mesin gambar sedang penuh')
    }
    throw new Error(sanitizeNexabotHttpError(res.status, errText))
  }

  const data = await res.json()
  const url = data?.image?.url || data?.url
  if (data?.ok === false || !url) {
    throw new Error(data?.error || 'ARKX Nxbot: generate gambar gagal')
  }
  return {
    ok: true,
    url: String(url),
    // Endpoint web ini tidak menerima pilihan model: edit ber-referensi
    // selalu dilayani Nano Banana Pro 2.1, jadi hasil dicatat apa adanya.
    model: 'nano_banana_pro_2_1',
    creditCost: data.credit_cost,
    creditBalance: data.credit_balance,
    viaGeneratorsImage: true,
  }
}

/**
 * EKSPERIMEN Des 2026 — edit ber-referensi lewat jalur job async mode=img
 * (POST /api/v1/api, 202 + job_id, poll /api/v1/jobs/:id, unduh hasil)
 * dengan referensi sebagai `images` (DAN `media`).
 *
 * Latar: /api/v1/image sinkron 524 karena generasi Pro 2.1 > ~100 detik
 * (batas Cloudflare), dan jalur web /api/generators/image juga 524 tiga
 * kali. Jalur job async (~22 detik, ada polling) tidak kena timeout ini —
 * tapi dokumen /api/v1/api mode img HANYA mencantumkan prompt + aspect,
 * tanpa parameter referensi. Dokumen yang sama juga tidak mencantumkan
 * /api/generators/image yang ternyata ada, jadi kemungkinan upstream
 * menerima `images` walau tidak didokumentasikan masih terbuka.
 *
 * Perilaku jujur: fungsi ini TIDAK tahu apakah upstream memakai referensi
 * atau mengabaikannya — hasilnya HARUS diperiksa manusia (apakah wajah di
 * foto referensi dipertahankan). Kalau hasilnya karakter berbeda, berarti
 * jalur job memang tidak bisa edit ber-referensi dan eksperimen ini gagal.
 * Submit model GPT Image/MAI yang dipilih (mis. GPT Image 2.5) supaya edit
 * tidak jatuh ke model lain; keluarga Nano tetap tanpa model (upstream
 * default omni_flash, sama seperti perilaku lama). Tiket yang sama dipakai
 * ulang: percobaan
 * /image yang 524 tidak menghanguskan tiket (5xx tidak consume/release di
 * relay), jadi klaim ulang di rute 'submit' sah — tapi tagihan job
 * (~0,15–0,3 kr bila upstream menagih) BISA nambah di atas apa pun yang
 * ditagih /image yang 524 (tidak diketahui). Admin tidak kena tiket sama
 * sekali. Catatan: reservasi tiket relay kedaluwarsa 2 menit — percobaan
 * /image yang 524-nya datang setelah >2 menit bisa membuat klaim ulang
 * ditolak untuk member non-Admin (coba generate sekali lagi dengan tiket
 * baru); Admin tidak kena ini.
 */
export async function generateNexabotImageJobExperiment(
  params: NexabotImageParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotImageResilientOptions = {},
): Promise<NexabotImageResult> {
  const onLog = opts.onLog
  const referensi = (params.references || []).slice(0, 10)
  const modelJob = params.model && nexabotImageFamily(params.model) === 'gpt-mai' ? params.model : undefined
  const submitted = await submitNexabot({
    mode: 'img',
    prompt: params.prompt,
    aspect: nexabotAspectToGptImage(params.aspect, params.imageSize),
    ...(modelJob ? { model: modelJob } : {}),
    ...(referensi.length ? { media: referensi, images: referensi, refs: referensi, reference_images: referensi, references: referensi } : {}),
  }, authOverride)
  if (!submitted.ok || !submitted.jobId) {
    throw new Error('ARKX Nxbot: submit job gambar gagal')
  }
  onLog?.(`   ✓ Job ID: ${submitted.jobId} (jalur job async)`)
  const job = await pollNexabotJob(submitted.jobId, authOverride, (msg) => onLog?.(`   ${msg}`), opts.poll)
  if (job.status === 'failed') {
    throw new Error(job.error || 'ARKX Nxbot job gambar gagal')
  }
  const dl = await downloadNexabotResult(submitted.jobId, authOverride)
  if (!dl.ok || !dl.url) {
    throw new Error(dl.error || 'ARKX Nxbot: gagal mengunduh hasil job gambar')
  }
  return {
    ok: true,
    url: dl.url,
    model: submitted.model || modelJob || 'omni_flash',
    creditCost: submitted.creditCost,
    creditBalance: submitted.creditBalance,
    viaJobExperiment: true,
  }
}

/**
 * generateNexabotImage + fallback otomatis:
 * - Nano: mesin sinkron mati / kredensial ditolak → endpoint web
 *   /api/generators/image (sama-sama Nano Banana Pro 2.1);
 * - GPT Image/MAI: mesin sinkron mati / kredensial ditolak → jalur job
 *   mode=img dengan model yang sama + referensi, BUKAN generator web yang
 *   akan mengganti model menjadi Nano;
 * - timeout upstream (HTTP 524) → jalur job async dengan `images`
 *   (generateNexabotImageJobExperiment) — generator web sama-sama sinkron
 *   dan sama-sama 524, jadi bukan fallback yang masuk akal di sini.
 * Throttle & sesi app diteruskan apa adanya supaya pemanggil
 * (runWithNexabotThrottleRetry) tetap bisa mengulang.
 */
export async function generateNexabotImageResilient(
  params: NexabotImageParams,
  authOverride?: NexabotAuth | string,
  opts: NexabotImageResilientOptions = {},
): Promise<NexabotImageResult> {
  const onLog = opts.onLog
  // Nano dipetakan ke Pro 2.1; GPT Image/MAI (termasuk GPT Image 2.5)
  // dipertahankan supaya upload gambar benar-benar diedit model pilihan.
  const modelEfektif = nexabotImageEditEffectiveModel(params.model)
  const paramsEfektif = { ...params, model: modelEfektif }
  const authAwal = fillAuthFromStorage(normalizeAuth(authOverride))
  const editGptBerReferensi = nexabotImageFamily(modelEfektif) === 'gpt-mai' && !!params.references?.length
  // Cookie tidak bisa /api/v1/image dan jalur job mode=img mengabaikan
  // referensi GPT (live: hasil seperti text-to-image). Pakai kunci server
  // relay + tiket member yang sama; jangan diam-diam jatuh ke job/Nano.
  const authEfektif = editGptBerReferensi && authAwal.cookies && !authAwal.master
    ? { master: true, ticket: authAwal.ticket }
    : authOverride
  try {
    return await generateNexabotImage(paramsEfektif, authEfektif)
  } catch (err: any) {
    if (err instanceof NexabotAppSessionError || err instanceof NexabotThrottleError) throw err
    // Timeout upstream (524): coba jalur job async EKSPERIMEN. Tiket yang
    // sama dipakai ulang (authOverride yang sama diteruskan) — percobaan
    // /image yang 524 tidak menghanguskan tiket di relay.
    if (isNexabotUpstreamTimeout(err?.message)) {
      if (editGptBerReferensi) throw err
      onLog?.(`⚠️ /api/v1/image timeout (${String(err?.message || '').slice(0, 90)}) — mencoba jalur job async (eksperimen images)...`)
      const hasil = await generateNexabotImageJobExperiment(paramsEfektif, authOverride, opts)
      return { ...hasil, viaJobFallback: true }
    }
    const mesinMati = isNexabotImageEngineError(err?.message)
    const kredensialDitolak = isNexabotCredentialRejection(err?.message)
    if (!mesinMati && !kredensialDitolak) throw err

    // Tiket/deduksi yang sama dipakai ulang secara sah di jalur fallback —
    // tidak ada potongan kedua; refund saat gagal tetap jalan di pemanggil.
    if (editGptBerReferensi) {
      // Jangan fallback ke job mode=img: upstream mengabaikan referensi di
      // sana dan hasilnya text-to-image. Gagal jelas lebih baik daripada
      // hasil salah yang tetap memotong saldo.
      throw err
    }

    onLog?.(mesinMati
      ? `⚠️ Mesin /api/v1/image mati (${String(err?.message || '').slice(0, 90)}) — beralih ke generator web (Nano Banana Pro 2.1)...`
      : `⚠️ /api/v1/image menolak kredensial (${String(err?.message || '').slice(0, 90)}) — beralih ke generator web (Nano Banana Pro 2.1)...`)

    const hasil = await generateNexabotGeneratorsImage(paramsEfektif, authOverride)
    return { ...hasil, viaJobFallback: true }
  }
}

/**
 * Gambar ber-referensi untuk halaman fitur (Virtual Try-On, Travel Photo,
 * Upscaler) — pengganti jalur job /api/v1/gpt-image yang SUDAH MATI upstream
 * (Des 2026: POST ke sana menjawab 404 halaman HTML Next.js, diverifikasi
 * ulang 18 Des 2026; halaman /gpt-image-nya juga 404). Halaman-halaman itu
 * dulu menembak submitNexabotGptImage langsung sehingga selalu gagal 404.
 *
 * Jalur yang hidup (sama seperti edit ber-referensi di EditImage):
 * - sesi cookie → endpoint web /api/generators/image (`refs`);
 * - API key / kunci server → /api/v1/image sinkron (`images`, model
 *   nano_banana_pro_2_1) dengan fallback generator web / job async dari
 *   generateNexabotImageResilient.
 * Rasio memakai enum angka lama halaman (1 = 1:1, 2 = 16:9, 5 = 9:16) dan
 * dipetakan ke string aspect kedua endpoint. Model efektif selalu Nano
 * Banana Pro 2.1 — bukan GPT Image lagi.
 */
export async function generateNexabotReferenceImage(
  params: { prompt: string; aspect?: NexabotGptImageAspect; references: string[] },
  authOverride?: NexabotAuth | string,
  opts: NexabotImageResilientOptions = {},
): Promise<NexabotImageResult> {
  const aspect = params.aspect === 1 ? '1:1' : params.aspect === 5 ? '9:16' : '16:9'
  const auth = fillAuthFromStorage(normalizeAuth(authOverride))
  const route = nexabotImageEditRoute(auth, params.references.length, 'nano_banana_pro_2_1')
  const imageParams: NexabotImageParams = {
    prompt: params.prompt,
    model: 'nano_banana_pro_2_1',
    aspect,
    references: params.references,
  }
  if (route === 'generators-image') return generateNexabotGeneratorsImage(imageParams, authOverride)
  return generateNexabotImageResilient(imageParams, authOverride, opts)
}
