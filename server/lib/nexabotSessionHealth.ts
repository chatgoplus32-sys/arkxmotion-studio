// Probe kesehatan session Nexabot, sadar kredit & masa berlaku paket.
// Endpoint probe mengikuti aturan kompatibilitas kredensial: cookie hanya
// untuk endpoint web, API key untuk endpoint API. Probe read-only — tidak
// pernah submit job.
//
// Dulu probe hanya membaca status HTTP: akun yang kreditnya habis tetap
// kembali VALID selama endpoint menjawab 200, lalu router mengirim job
// ke akun kosong itu dan member menanggung gagal kuota + refund. Sekarang
// body probe di-parse (parser bersama shared/nexabotCreditsStatus):
// - kredit terbaca 0 tanpa Unlimited aktif -> NO_CREDIT (UNHEALTHY,
//   router melewatinya sampai probe berikutnya membaca kredit lagi);
// - kredit 0 tapi Unlimited aktif -> LOW_CREDIT (DEGRADED, tidak VALID,
//   masih bisa dirouting karena paketnya yang membayar generate);
// - kredit tipis -> LOW_CREDIT + alert admin;
// - masa berlaku paket < 48 jam (atau sudah lewat) -> alert admin.
// Untuk sesi cookie, masa berlaku diambil dari /api/auth/me bila body
// credits tidak memuat sinyal paket (bentuk live credits hanya
// {ok, telegram_id, registered, credit}) — pola yang sama dengan
// checkMasterCookie. Alert hanya ke notifikasi panel admin + log server
// yang sudah ada; tidak ada pesan eksternal baru.
import db from '../db.js'
import { getSession, listSessions, recordProbeKredit, setHealth } from './nexabotSessionManager.js'
import { parseNexabotCreditsStatus, type NexabotCreditsStatus } from '../../shared/nexabotCreditsStatus.js'

export type HealthStatus =
  | 'VALID' | 'DEGRADED' | 'EXPIRED' | 'AUTH_FAILURE'
  | 'PROVIDER_UNAVAILABLE' | 'RATE_LIMITED' | 'REVOKED' | 'REFRESH_REQUIRED'
  | 'NO_CREDIT' | 'LOW_CREDIT'

export interface HealthResult {
  sessionId: string
  classification: HealthStatus
  /** Status yang ditulis ke DB ('VALID' | 'DEGRADED' | 'UNHEALTHY'). */
  health: 'VALID' | 'DEGRADED' | 'UNHEALTHY'
  httpStatus: number
  /** Saldo kredit biasa terbaca dari body probe; null = tidak terbaca. */
  creditBalance: number | null
  /** Masa berlaku paket (epoch ms) terbaca dari probe; null = tidak terbaca. */
  packageExpiresAt: number | null
  unlimitedActive: boolean | null
}

/** Kredit di bawah/sama ambang ini dianggap tipis (alert admin). */
export const KREDIT_TIPIS_AMBANG = 5
/** Alert admin bila masa berlaku paket tinggal kurang dari ini. */
export const EXPIRY_ALERT_MS = 48 * 60 * 60 * 1000

const PROBE_TIMEOUT_MS = 20_000
const BASE = () => (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')

function parseBody(bodyText: string, now: number): { raw: any; parsed: NexabotCreditsStatus | null } {
  try {
    const raw = JSON.parse(bodyText)
    if (!raw || typeof raw !== 'object') return { raw: null, parsed: null }
    return { raw, parsed: parseNexabotCreditsStatus(raw, now) }
  } catch {
    return { raw: null, parsed: null }
  }
}

function classifyDariParsed(
  status: number,
  bodyText: string,
  raw: any,
  parsed: NexabotCreditsStatus | null,
): HealthStatus {
  const text = String(bodyText || '').toLowerCase()
  if (/harus login|must login|login lewat web|session (expired|invalid)/.test(text)) return 'REVOKED'
  if (status === 401 || status === 403) return 'AUTH_FAILURE'
  if (status === 429) return 'RATE_LIMITED'
  if (status >= 500 || status === 408 || status === 0) return 'PROVIDER_UNAVAILABLE'
  if (status >= 200 && status < 300) {
    // 200 tapi body bilang tidak terautentikasi / ok:false bukan VALID.
    if (parsed?.authenticated === false) return 'REVOKED'
    if (raw && raw.ok === false) return 'EXPIRED'
    const balance = parsed?.balance ?? null
    if (balance !== null && balance <= 0) {
      // Kredit habis: hanya paket Unlimited aktif yang masih bisa
      // membayar generate; tanpa itu akun tidak layak menerima job.
      return parsed?.unlimited ? 'LOW_CREDIT' : 'NO_CREDIT'
    }
    if (balance !== null && balance <= KREDIT_TIPIS_AMBANG && !parsed?.unlimited) return 'LOW_CREDIT'
    return 'VALID'
  }
  if (status >= 400) return 'EXPIRED'
  return 'PROVIDER_UNAVAILABLE'
}

/** Klasifikasi hasil probe. Jangan pernah mematikan session karena gangguan sementara. */
export function classifyProbe(status: number, bodyText: string, now: number = Date.now()): HealthStatus {
  const { raw, parsed } = parseBody(bodyText, now)
  return classifyDariParsed(status, bodyText, raw, parsed)
}

function healthFor(classification: HealthStatus): HealthResult['health'] {
  if (classification === 'VALID') return 'VALID'
  if (
    classification === 'AUTH_FAILURE' || classification === 'REVOKED'
    || classification === 'EXPIRED' || classification === 'NO_CREDIT'
  ) return 'UNHEALTHY'
  return 'DEGRADED'
}

const inFlight = new Map<string, Promise<HealthResult>>()

function notifyAdminOnce(sessionId: string, classification: HealthStatus): void {
  try {
    const existing = db.prepare(
      `SELECT id FROM notifications WHERE target = 'admins' AND title = ? AND message LIKE ? AND read = 0 LIMIT 1`,
    ).get('Session Nexabot bermasalah', `%${sessionId} %`)
    if (existing) return
    db.prepare(
      `INSERT INTO notifications (title, message, type, target, link)
       VALUES (?, ?, 'warning', 'admins', ?)`,
    ).run(
      'Session Nexabot bermasalah',
      `${sessionId} ditandai ${classification}. Job baru dihentikan untuk session ini; session lain tetap berjalan. Buka Nexabot Sessions untuk test atau reauthenticate.`,
      '/admin/nexabot-sessions',
    )
  } catch (e: any) {
    console.warn('[nexabot-health] notifikasi admin gagal:', e?.message || e)
  }
}

/**
 * Alert admin kredit tipis / expiry dekat lewat notifikasi panel admin
 * yang sudah ada (target admins, link halaman session) + log server.
 * Dedupe selama notifikasi yang sama belum dibaca, supaya probe tiap
 * menit tidak membanjiri panel. Tidak mengirim pesan eksternal apa pun.
 */
function alertAdminSekali(title: string, sessionId: string, message: string): void {
  console.warn(`[nexabot-health] ${title}: ${message}`)
  try {
    // Dedupe per session (pola "ID " supaya _1 tidak tertukar _10) dan
    // throttle 6 jam walau sudah dibaca: probe jalan tiap menit, alert
    // yang sama tidak boleh kembali tiap menit sesudah admin membacanya.
    const existing = db.prepare(
      `SELECT id FROM notifications WHERE target = 'admins' AND title = ? AND message LIKE ?
         AND (read = 0 OR created_at > datetime('now', '-6 hours')) LIMIT 1`,
    ).get(title, `%${sessionId} %`)
    if (existing) return
    db.prepare(
      `INSERT INTO notifications (title, message, type, target, link)
       VALUES (?, ?, 'warning', 'admins', ?)`,
    ).run(title, message, '/admin/nexabot-sessions')
  } catch (e: any) {
    console.warn('[nexabot-health] notifikasi admin gagal:', e?.message || e)
  }
}

function alertKreditDanExpiry(
  sessionId: string,
  classification: HealthStatus,
  parsed: NexabotCreditsStatus | null,
  now: number,
): void {
  if (!parsed) return
  if (classification === 'LOW_CREDIT' && parsed.balance !== null) {
    alertAdminSekali(
      'Kredit Nexabot tipis',
      sessionId,
      `${sessionId} kreditnya tinggal ${parsed.balance} (ambang tipis ${KREDIT_TIPIS_AMBANG})${parsed.unlimited ? ' — paket Unlimited masih aktif, tapi top up/perpanjang sebelum habis' : ''}. Buka Nexabot Sessions untuk melihat pool.`,
    )
  }
  if (parsed.untilMs !== null && parsed.untilMs - now < EXPIRY_ALERT_MS) {
    const sisaJam = Math.round((parsed.untilMs - now) / 3_600_000)
    alertAdminSekali(
      'Paket Nexabot hampir kedaluwarsa',
      sessionId,
      sisaJam <= 0
        ? `${sessionId} masa berlaku paketnya sudah lewat (${new Date(parsed.untilMs).toISOString()}). Perpanjang atau ganti akun supaya pool tidak menyusut.`
        : `${sessionId} masa berlaku paketnya tinggal ~${sisaJam} jam (${new Date(parsed.untilMs).toISOString()}). Perpanjang atau siapkan akun pengganti.`,
    )
  }
}

// Masa berlaku paket sesi cookie hidup di /api/auth/me, bukan di body
// credits. Cache per session: expiry berubah lambat, probe credits tiap
// menit tidak perlu ikut memukul auth/me tiap menit.
const AUTH_ME_CACHE_MS = 10 * 60 * 1000
const authMeCache = new Map<string, { at: number; parsed: NexabotCreditsStatus | null }>()

async function ambilStatusAuthMe(
  sessionId: string,
  headers: Record<string, string>,
  now: number,
  segar = false,
): Promise<NexabotCreditsStatus | null> {
  const simpan = authMeCache.get(sessionId)
  if (!segar && simpan && now - simpan.at < AUTH_ME_CACHE_MS) return simpan.parsed
  let parsed: NexabotCreditsStatus | null = null
  try {
    const response = await fetch(`${BASE()}/api/auth/me`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    if (response.ok) {
      const raw = await response.json().catch(() => null) as any
      if (raw && typeof raw === 'object') {
        const hasil = parseNexabotCreditsStatus(raw, now)
        // authenticated:false eksplisit = tidak ada sesi; field paketnya
        // tidak boleh dipakai (pola checkMasterCookie).
        parsed = hasil.authenticated === false ? null : hasil
      }
    }
  } catch {
    parsed = null // auth/me gagal tidak pernah menggagalkan probe credits
  }
  authMeCache.set(sessionId, { at: now, parsed })
  return parsed
}

async function probe(id: string, segar = false): Promise<HealthResult> {
  const session = getSession(id)
  if (!session) throw new Error(`Session ${id} tidak ditemukan`)
  const now = Date.now()

  const isCookie = session.authenticationType === 'cookie'
  const url = isCookie ? `${BASE()}/api/v1/credits` : `${BASE()}/api/v1/api/credit`
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (isCookie) {
    headers.Cookie = session.secret
    headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
    headers.Origin = BASE()
    headers.Referer = `${BASE()}/`
  } else {
    headers['x-api-key'] = session.apiKey || session.secret
  }

  let status = 0
  let bodyText = ''
  try {
    const response = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    status = response.status
    bodyText = await response.text().catch(() => '')
  } catch (e: any) {
    // Timeout/jaringan = gangguan sementara, bukan bukti auth salah.
    console.warn(`[nexabot-health] ${id} probe gagal: ${e?.name || 'error'}`)
    status = 0
  }

  const { raw, parsed: parsedCredits } = parseBody(bodyText, now)
  let parsed = parsedCredits
  // Sesi cookie yang body credits-nya tanpa sinyal paket: lengkapi masa
  // berlaku/Unlimited dari auth/me supaya routing expiry-first dan
  // alert <48 jam punya data. Saldo kredit tetap dari credits.
  if (
    isCookie && status >= 200 && status < 300 && parsedCredits
    && parsedCredits.untilMs === null && parsedCredits.unlimitedFlag === null && parsedCredits.plan === null
  ) {
    const auth = await ambilStatusAuthMe(id, headers, now, segar)
    if (auth && (auth.unlimitedFlag !== null || auth.plan !== null || auth.untilMs !== null || auth.expired)) {
      parsed = {
        ...parsedCredits,
        unlimited: auth.unlimited,
        expired: auth.expired,
        plan: auth.plan,
        until: auth.until,
        untilMs: auth.untilMs,
        unlimitedFlag: auth.unlimitedFlag,
      }
    }
  }

  const classification = classifyDariParsed(status, bodyText, raw, parsed)
  const health = healthFor(classification)
  const creditBalance = status >= 200 && status < 300 ? (parsed?.balance ?? null) : null
  const packageExpiresAt = status >= 200 && status < 300 ? (parsed?.untilMs ?? null) : null
  const unlimitedActive = status >= 200 && status < 300 && parsed
    ? (parsed.expired ? false : parsed.unlimited ? true : parsed.unlimitedFlag)
    : null
  if (status >= 200 && status < 300 && parsed) {
    try {
      recordProbeKredit(id, { creditBalance, packageExpiresAt, unlimitedActive }, now)
    } catch (e: any) {
      console.warn('[nexabot-health] simpan hasil probe gagal:', e?.message || e)
    }
  }
  if (health === 'UNHEALTHY') {
    setHealth(id, 'UNHEALTHY', classification)
    notifyAdminOnce(id, classification)
  } else if (health === 'VALID') {
    setHealth(id, 'VALID')
  } else {
    setHealth(id, 'DEGRADED', classification)
  }
  if (status >= 200 && status < 300) alertKreditDanExpiry(id, classification, parsed, now)
  return { sessionId: id, classification, health, httpStatus: status, creditBalance, packageExpiresAt, unlimitedActive }
}

/**
 * Single-flight per session: dua pemanggil bersamaan berbagi satu request.
 * `segar` (tombol Test admin) melewati cache auth/me supaya hasil yang
 * dilihat admin benar-benar keadaan sekarang.
 */
export function probeSession(id: string, opts: { segar?: boolean } = {}): Promise<HealthResult> {
  const running = inFlight.get(id)
  if (running) return running
  const promise = probe(id, !!opts.segar).finally(() => inFlight.delete(id))
  inFlight.set(id, promise)
  return promise
}

/** Probe semua session yang terdaftar; satu gagal tidak menghentikan lainnya. */
export async function runHealthChecks(): Promise<HealthResult[]> {
  const ids = listSessions().map((s) => s.id)
  const settled = await Promise.allSettled(ids.map((id) => probeSession(id)))
  return settled
    .filter((r): r is PromiseFulfilledResult<HealthResult> => r.status === 'fulfilled')
    .map((r) => r.value)
}
