// Probe kesehatan empat session Nexabot. Endpoint probe mengikuti aturan
// kompatibilitas kredensial: cookie hanya untuk endpoint web, API key untuk
// endpoint API. Probe read-only — tidak pernah submit job.
import db from '../db.js'
import { getSession, listSessions, setHealth } from './nexabotSessionManager.js'

export type HealthStatus =
  | 'VALID' | 'DEGRADED' | 'EXPIRED' | 'AUTH_FAILURE'
  | 'PROVIDER_UNAVAILABLE' | 'RATE_LIMITED' | 'REVOKED' | 'REFRESH_REQUIRED'

export interface HealthResult {
  sessionId: string
  classification: HealthStatus
  /** Status yang ditulis ke DB ('VALID' | 'DEGRADED' | 'UNHEALTHY'). */
  health: 'VALID' | 'DEGRADED' | 'UNHEALTHY'
  httpStatus: number
}

const PROBE_TIMEOUT_MS = 20_000
const BASE = () => (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')

/** Klasifikasi hasil probe. Jangan pernah mematikan session karena gangguan sementara. */
export function classifyProbe(status: number, bodyText: string): HealthStatus {
  const text = String(bodyText || '').toLowerCase()
  if (/harus login|must login|login lewat web|session (expired|invalid)/.test(text)) return 'REVOKED'
  if (status === 401 || status === 403) return 'AUTH_FAILURE'
  if (status === 429) return 'RATE_LIMITED'
  if (status >= 500 || status === 408 || status === 0) return 'PROVIDER_UNAVAILABLE'
  if (status >= 200 && status < 300) return 'VALID'
  if (status >= 400) return 'EXPIRED'
  return 'PROVIDER_UNAVAILABLE'
}

function healthFor(classification: HealthStatus): HealthResult['health'] {
  if (classification === 'VALID') return 'VALID'
  if (classification === 'AUTH_FAILURE' || classification === 'REVOKED' || classification === 'EXPIRED') return 'UNHEALTHY'
  return 'DEGRADED'
}

const inFlight = new Map<string, Promise<HealthResult>>()

function notifyAdminOnce(sessionId: string, classification: HealthStatus): void {
  try {
    const existing = db.prepare(
      `SELECT id FROM notifications WHERE target = 'admins' AND title = ? AND message LIKE ? AND read = 0 LIMIT 1`,
    ).get('Session Nexabot bermasalah', `%${sessionId}%`)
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

async function probe(id: string): Promise<HealthResult> {
  const session = getSession(id)
  if (!session) throw new Error(`Session ${id} tidak ditemukan`)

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

  const classification = classifyProbe(status, bodyText)
  const health = healthFor(classification)
  if (health === 'UNHEALTHY') {
    setHealth(id, 'UNHEALTHY', classification)
    notifyAdminOnce(id, classification)
  } else if (health === 'VALID') {
    setHealth(id, 'VALID')
  } else {
    setHealth(id, 'DEGRADED', classification)
  }
  return { sessionId: id, classification, health, httpStatus: status }
}

/** Single-flight per session: dua pemanggil bersamaan berbagi satu request. */
export function probeSession(id: string): Promise<HealthResult> {
  const running = inFlight.get(id)
  if (running) return running
  const promise = probe(id).finally(() => inFlight.delete(id))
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
