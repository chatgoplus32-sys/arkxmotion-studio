// Router multi-session Nexabot: memilih session sehat dengan slot terbesar,
// round-robin saat kapasitas sama, lalu men-submit lewat adapter yang cocok.
// Job yang sudah disubmit tidak pernah dipindah session di sini.
import crypto from 'node:crypto'
import db from '../db.js'
import { getSession, listSessions, setHealth, type SessionView } from './nexabotSessionManager.js'
import { recordSessionUsage } from './nexabotUpstreamUsage.js'
import { claimNext, getJob, markState, type GlobalJob } from './nexabotGlobalQueue.js'
import { walletUserIdFor } from './effectiveWallet.js'
import { acquireSessionLock, activeLockCount, releaseSessionLock } from './nexabotSessionLock.js'
import { browserAdapter } from './nexabotBrowserAdapter.js'
import { apiAdapter } from './nexabotApiAdapter.js'
import {
  NEXABOT_ADAPTER_TIMEOUTS,
  NexabotAdapterError,
  authKindForEndpoint,
  credentialMayServe,
} from '../../shared/nexabotEndpointAuth.js'
import { consumeChargeTicket, reserveChargeForJob } from './nexabotChargeTicket.js'
import { isAdminUser } from './nexabotChargeTicket.js'
import { potongSaldoNexabotServer, refundChargeForJob } from '../routes/nexabotWallet.js'

const RR_SETTING = 'nexabot_session_rr_cursor'

/**
 * Endpoint upstream untuk sebuah model, sesuai jenis auth session.
 * Gambar: jalur web `/api/v1/generate` (cookie) atau API resmi
 * `/api/v1/image` (API key). Veo hanya jalur web. Video Omni lewat
 * `/api/v1/generate` (cookie) atau `/api/v1/api` (API key).
 */
export function endpointForModel(model: string, authType: string): string {
  const m = String(model || '')
  const isApiKey = authType === 'api_key'
  if (/^(nano_banana|gpt_image|mai_image)/i.test(m)) return isApiKey ? '/api/v1/image' : '/api/v1/generate'
  if (/^veo/i.test(m)) return '/api/v1/veo'
  return isApiKey ? '/api/v1/api' : '/api/v1/generate'
}

function readCursor(): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(RR_SETTING) as { value: string } | undefined
  return row?.value || ''
}

function advanceCursor(sessionId: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(RR_SETTING, sessionId)
}

function availableSlots(session: SessionView, now = Date.now()): number {
  return Math.max(0, session.verifiedConcurrencyLimit - activeLockCount(session.id, now))
}

/** Session yang boleh menerima job, terurut: slot terbanyak lalu round-robin. */
export function candidateSessions(model: string, now = Date.now()): SessionView[] {
  const eligible = listSessions().filter((s) => {
    if (!s.enabled || s.paused) return false
    if (!['VALID', 'DEGRADED'].includes(s.healthStatus)) return false
    // Endpoint yang menolak cookie tidak boleh dilayani session cookie, dst.
    const kind = s.authenticationType === 'api_key' ? 'api_key' : 'cookie'
    if (!credentialMayServe(kind, endpointForModel(model, s.authenticationType))) return false
    return availableSlots(s, now) > 0
  })
  const cursor = readCursor()
  const order = listSessions().map((s) => s.id)
  const start = cursor ? (order.indexOf(cursor) + 1) % Math.max(order.length, 1) : 0
  const rrRank = (id: string) => {
    const i = order.indexOf(id)
    return i < 0 ? order.length : (i - start + order.length) % order.length
  }
  return eligible.sort((a, b) => {
    const slots = availableSlots(b, now) - availableSlots(a, now)
    if (slots !== 0) return slots
    return rrRank(a.id) - rrRank(b.id)
  })
}

function safeErrorMessage(error: unknown): string {
  const err = error as NexabotAdapterError
  if (err?.name === 'NexabotAdapterError') {
    return `session error: HTTP ${err.status || 'koneksi'}${err.retryAfterSeconds ? ` (retry ${err.retryAfterSeconds}s)` : ''}`
  }
  return 'session error: kegagalan tak terduga'
}

/**
 * Ambil satu job QUEUED dan coba kirim ke session yang tersedia.
 * true = job berhasil disubmit dan kini PROCESSING.
 */
export async function routeNextJob(): Promise<boolean> {
  const job: GlobalJob | null = claimNext()
  if (!job) return false

  const candidates = candidateSessions(job.model)
  if (!candidates.length) {
    markState(job.id, 'QUEUED', { startedAt: null, errorMessage: 'semua session sibuk/tidak tersedia' })
    return false
  }

  for (const session of candidates) {
    const token = crypto.randomUUID()
    // Lease harus menutupi seluruh submit (timeout 180s) supaya session tidak
    // dicuri job lain saat request masih berjalan.
    if (!acquireSessionLock(session.id, token, job.id, NEXABOT_ADAPTER_TIMEOUTS.submit + 60_000)) continue
    markState(job.id, 'ASSIGNED', { sessionId: session.id })

    // Saldo direservasi SAAT DISPATCH, bukan saat enqueue: job yang menunggu
    // di antrean tidak menahan uang member.
    let usageId = 0
    let charged = 0
    let providerJobId = ''
    const adapter = session.authenticationType === 'cookie' ? browserAdapter : apiAdapter
    try {
      if (!isAdminUser(job.userId)) {
        if (job.chargeUsageId) {
          // Halaman member sudah memotong saldo; jangan potong lagi. Cukup
          // reservasi tiket itu (TTL 2 menit diperpanjang saat dipakai).
          // usageId diisi dulu supaya kegagalan reservasi tetap me-refund.
          usageId = job.chargeUsageId
          const reserved = reserveChargeForJob(walletUserIdFor(job.userId), job.chargeUsageId, job.id)
          if (!reserved.ok) throw new Error(reserved.error || 'reservasi saldo gagal')
          charged = getJob(job.id)?.creditsReserved ?? 0
        } else {
          const potong = potongSaldoNexabotServer(job.userId, job.model, `orchestrator-${job.id}`)
          if (potong.ok === false) {
            releaseSessionLock(session.id, token)
            markState(job.id, 'FAILED', { errorMessage: potong.error })
            return false
          }
          usageId = potong.hasil.usageId
          charged = potong.hasil.deducted
          const reserved = reserveChargeForJob(walletUserIdFor(job.userId), usageId, job.id)
          if (!reserved.ok) throw new Error(reserved.error || 'reservasi saldo gagal')
          markState(job.id, 'ASSIGNED', { chargeUsageId: usageId })
        }
      }

      markState(job.id, 'SUBMITTING')
      const endpoint = endpointForModel(job.model, session.authenticationType)
      const result = await adapter.submit({
        sessionId: session.id,
        model: job.model,
        payload: job.payload ?? {},
        chargeToken: usageId ? `usage-${usageId}` : `job-${job.id}`,
        endpoint,
      })
      providerJobId = result.providerJobId
      if (usageId) consumeChargeTicket(usageId, providerJobId)
      // Laporan biaya upstream: session_id + sidik jari, bukan kredensial.
      const stored = getSession(session.id)
      if (stored) {
        const kind = authKindForEndpoint(endpoint) === 'api_key' ? 'api-key' : 'cookie'
        recordSessionUsage({
          userId: job.userId,
          sessionId: session.id,
          credentialKind: kind,
          secret: kind === 'api-key' ? (stored.apiKey || stored.secret) : stored.secret,
          statusCode: 200,
        })
      }
      markState(job.id, 'PROCESSING', { providerJobId, creditsCharged: charged })
      advanceCursor(session.id)
      return true
    } catch (error) {
      const err = error as NexabotAdapterError
      releaseSessionLock(session.id, token)
      if (providerJobId) {
        // Submit sebenarnya berhasil; jangan pernah submit ulang.
        markState(job.id, 'PROCESSING', { providerJobId })
        return false
      }
      if (err?.status === 401 || err?.status === 403) {
        // Kredensial session ini tidak sah: hentikan session, coba yang lain.
        // Upstream menolak → saldo aman untuk dikembalikan.
        setHealth(session.id, 'UNHEALTHY', 'AUTH_FAILURE')
        if (usageId) refundChargeForJob(usageId)
        continue
      }
      if (err?.status === 429) {
        // Upstream sibuk, job tidak dibuat. Ruling: refund di sini (bukan
        // sekadar melepas reservasi) karena orchestrator tidak menyimpan
        // usage yang sama antar percobaan; refund mencegah saldo tertahan.
        if (usageId) refundChargeForJob(usageId)
        continue
      }
      if (err && [400, 402, 404, 422].includes(err.status)) {
        // Penolakan jelas sebelum job dibuat.
        if (usageId) refundChargeForJob(usageId)
        markState(job.id, 'FAILED', { errorMessage: safeErrorMessage(error) })
        return false
      }
      if (!err || err.name !== 'NexabotAdapterError') {
        // Error lokal (bug/DB): submit tidak pernah berjalan → refund aman.
        if (usageId) refundChargeForJob(usageId)
        markState(job.id, 'FAILED', { errorMessage: safeErrorMessage(error) })
        return false
      }
      if (err.status === 0) {
        // Koneksi putus/timeout saat submit: request bisa saja sudah diterima
        // upstream. Jangan refund diam-diam; biarkan tiket untuk rekonsiliasi.
        markState(job.id, 'FAILED', { errorMessage: 'Koneksi ke upstream hilang saat submit — status belum pasti, periksa sebelum refund' })
        return false
      }
      // Timeout/5xx ambigu: request bisa saja sudah diterima upstream. Jangan
      // pernah submit ulang otomatis tanpa provider_job_id; tiket dibiarkan
      // untuk rekonsiliasi admin, bukan direfund diam-diam.
      markState(job.id, 'FAILED', { errorMessage: safeErrorMessage(error) })
      return false
    }
  }

  markState(job.id, 'QUEUED', {
    startedAt: null,
    sessionId: null,
    errorMessage: 'semua session sibuk/tidak tersedia',
  })
  return false
}
