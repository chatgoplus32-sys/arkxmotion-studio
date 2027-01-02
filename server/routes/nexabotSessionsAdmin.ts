// API admin untuk empat session Nexabot. Tidak pernah mengembalikan cookie,
// API key, atau payload terenkripsi.
import { Router, type Response } from 'express'
import { authenticateToken, requireAdmin, type AuthRequest } from '../middleware/auth.js'
import {
  isValidSessionId,
  getSession,
  listSessions,
  setAvailability,
  setHealth,
  upsertSession,
} from '../lib/nexabotSessionManager.js'
import { probeSession } from '../lib/nexabotSessionHealth.js'
import { orchestratorEnabled } from '../lib/nexabotOrchestratorWorker.js'
import { getSessionLock } from '../lib/nexabotSessionLock.js'
import { refundChargeForJob } from './nexabotWallet.js'
import db from '../db.js'
import { getBackupStatus } from '../lib/backupR2.js'

const router = Router()
router.use(authenticateToken, requireAdmin)

const ACTIONS = new Set(['test', 'reauthenticate', 'enable', 'disable', 'pause', 'resume'])

function isSessionId(id: string): boolean {
  return isValidSessionId(id)
}

/** Angka operasional per session untuk kartu admin (tanpa kredensial). */
function sessionStats(sessionId: string, concurrencyLimit: number) {
  const held = getSessionLock(sessionId)
  const active = held?.leaseUntil && held.leaseUntil > Date.now() ? 1 : 0
  const row = db.prepare(
    `SELECT
       SUM(CASE WHEN queue_status IN ('ASSIGNED','SUBMITTING','PROCESSING') AND upstream_done_at IS NULL THEN 1 ELSE 0 END) AS active,
       SUM(CASE WHEN queue_status = 'PROCESSING' AND upstream_done_at IS NOT NULL THEN 1 ELSE 0 END) AS finalizing,
       SUM(CASE WHEN queue_status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed,
       SUM(CASE WHEN queue_status = 'FAILED' THEN 1 ELSE 0 END) AS failed
     FROM nexabot_global_job WHERE session_id = ?`,
  ).get(sessionId) as { active: number | null; finalizing: number | null; completed: number | null; failed: number | null }
  return {
    availableSlots: Math.max(0, concurrencyLimit - active),
    activeJobs: Number(row?.active || 0),
    finalizingJobs: Number(row?.finalizing || 0),
    completedJobs: Number(row?.completed || 0),
    failedJobs: Number(row?.failed || 0),
    // Slot 0/1 dengan activeJobs 0 = lock sedang dipegang percobaan
    // submit yang belum/sudah tidak tercatat sebagai job aktif session
    // ini. Tanpa field ini fluktuasi itu tampak seperti counter rusak.
    lockHeld: active === 1,
    lockJobId: active === 1 ? (held?.jobId ?? null) : null,
    lockLeaseUntil: active === 1 ? (held?.leaseUntil ?? null) : null,
  }
}

/**
 * Tiket saldo yang masih dipegang job gagal/ambigu. Admin melihat semuanya
 * sebelum memutuskan refund — tidak ada refund otomatis di jalur ini.
 */
router.get('/tickets', (_req, res: Response) => {
  const rows = db.prepare(
    `SELECT t.usage_id, t.user_id, t.job_id, t.state, t.updated_at,
            u.cost, u.status AS usage_status,
            g.id AS global_job_id, g.queue_status, g.error_message
     FROM nexabot_charge_ticket t
     JOIN nexabot_usage u ON u.id = t.usage_id
     LEFT JOIN nexabot_global_job g ON g.charge_usage_id = t.usage_id
     WHERE t.state = 'reserved' AND u.status = 'used'
     ORDER BY t.updated_at ASC LIMIT 200`,
  ).all()
  res.json({ tickets: rows })
})

/** Refund manual yang diaudit untuk satu tiket. Hanya admin yang bisa. */
router.post('/tickets/:usageId/refund', (req: AuthRequest, res: Response) => {
  const usageId = Number(req.params.usageId)
  if (!Number.isInteger(usageId) || usageId <= 0) return res.status(400).json({ error: 'usageId tidak valid' })
  const result = refundChargeForJob(usageId)
  if (!result.ok) return res.status(409).json({ error: 'Tiket tidak bisa direfund (sudah dipakai upstream atau sudah direfund)' })
  try {
    db.prepare(
      `INSERT INTO notifications (title, message, type, target, link) VALUES (?, ?, 'info', 'admins', ?)`,
    ).run('Refund tiket Nexabot', `Admin ${req.user?.email || 'admin'} me-refund usage #${usageId}.`, '/admin/nexabot-sessions')
  } catch { /* notifikasi opsional */ }
  res.json({ ok: true })
})


/**
 * Satu layar kesehatan operasional admin: antrean, job 24 jam, refund,
 * session, dan backup off-site. Masalah terlihat dari sini, bukan dari
 * komplain member. Tanpa kredensial/prompt member.
 */
router.get('/health-summary', (_req, res: Response) => {
  const sejak = Date.now() - 24 * 60 * 60 * 1000
  const antrean = db.prepare(
    `SELECT queue_status AS status, COUNT(*) AS jumlah FROM nexabot_global_job
     WHERE queue_status IN ('QUEUED','ASSIGNED','SUBMITTING','PROCESSING')
     GROUP BY queue_status`,
  ).all()
  const job24 = db.prepare(
    `SELECT
       SUM(CASE WHEN queue_status = 'COMPLETED' THEN 1 ELSE 0 END) AS selesai,
       SUM(CASE WHEN queue_status = 'FAILED' THEN 1 ELSE 0 END) AS gagal,
       AVG(CASE WHEN queue_status = 'COMPLETED' AND completed_at IS NOT NULL AND started_at IS NOT NULL
                THEN (completed_at - started_at) / 1000.0 END) AS rata_detik
     FROM nexabot_global_job WHERE created_at >= ?`,
  ).get(sejak) as { selesai: number | null; gagal: number | null; rata_detik: number | null }
  const gagalTerbaru = db.prepare(
    `SELECT id, model, error_message, created_at FROM nexabot_global_job
     WHERE queue_status = 'FAILED' AND created_at >= ?
     ORDER BY created_at DESC LIMIT 10`,
  ).all(sejak)
  const refund24 = db.prepare(
    `SELECT COUNT(*) AS jumlah, COALESCE(SUM(cost), 0) AS total
     FROM nexabot_usage WHERE status = 'refunded' AND created_at >= datetime('now', '-1 day')`,
  ).get() as { jumlah: number; total: number }
  const sessions = listSessions().map((session) => ({
    id: session.id,
    label: session.label,
    // SessionView membawa healthStatus; field `health` lama selalu null
    // sehingga ringkasan kesehatan menyembunyikan status aslinya.
    health: session.healthStatus,
    healthStatus: session.healthStatus,
    creditBalance: session.creditBalance,
    creditCheckedAt: session.creditCheckedAt,
    packageExpiresAt: session.packageExpiresAt,
    unlimitedActive: session.unlimitedActive,
    lastErrorCode: session.lastErrorCode,
    lastErrorAt: session.lastErrorAt,
    lastSuccessAt: session.lastSuccessAt,
    enabled: session.enabled,
    paused: session.paused,
    ...sessionStats(session.id, session.verifiedConcurrencyLimit),
  }))
  res.json({
    ok: true,
    antrean,
    job24Jam: {
      selesai: Number(job24?.selesai || 0),
      gagal: Number(job24?.gagal || 0),
      rataDetik: job24?.rata_detik ? Math.round(job24.rata_detik) : null,
    },
    gagalTerbaru,
    refund24Jam: refund24,
    rekonsiliasi: (() => {
      // Saldo terpotong harus bisa dijelaskan: usage 'used' 24 jam vs
      // job selesai + tiket reserved yatim. Selisih = bahan investigasi.
      const used = db.prepare(
        `SELECT COUNT(*) AS jumlah, COALESCE(SUM(cost),0) AS total FROM nexabot_usage
         WHERE status = 'used' AND created_at >= datetime('now','-1 day')`,
      ).get() as { jumlah: number; total: number }
      const yatim = db.prepare(
        `SELECT COUNT(*) AS jumlah FROM nexabot_charge_ticket t
         JOIN nexabot_usage u ON u.id = t.usage_id
         WHERE t.state = 'reserved' AND u.status = 'used'
           AND t.updated_at < ?`,
      ).get(Date.now() - 60 * 60 * 1000) as { jumlah: number }
      return { usageUsed24Jam: used, tiketReservedYatimLebih1Jam: Number(yatim?.jumlah || 0) }
    })(),
    funnel: (() => {
      const q = (sql: string) => Number((db.prepare(sql).get() as any)?.c || 0)
      return {
        totalMember: q(`SELECT COUNT(*) AS c FROM users WHERE role = 'user'`),
        memberBaru7Hari: q(`SELECT COUNT(*) AS c FROM users WHERE role = 'user' AND created_at >= datetime('now','-7 day')`),
        memberPro: q(`SELECT COUNT(*) AS c FROM users WHERE role = 'user' AND plan != 'free'`),
        memberGenerate7Hari: q(`SELECT COUNT(DISTINCT user_id) AS c FROM nexabot_usage WHERE created_at >= datetime('now','-7 day')`),
        modelTerlaris7Hari: db.prepare(
          `SELECT model, COUNT(*) AS jumlah, COALESCE(SUM(cost),0) AS total FROM nexabot_usage
           WHERE status = 'used' AND created_at >= datetime('now','-7 day')
           GROUP BY model ORDER BY jumlah DESC LIMIT 10`,
        ).all(),
      }
    })(),
    sessions,
    orchestratorEnabled: orchestratorEnabled(),
    backup: getBackupStatus(),
  })
})

router.get('/', (_req, res: Response) => {
  const sessions = listSessions().map((session) => ({
    ...session,
    ...sessionStats(session.id, session.verifiedConcurrencyLimit),
  }))
  res.json({ sessions, orchestratorEnabled: orchestratorEnabled() })
})

router.post('/:id/:action', async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id || '')
    const action = String(req.params.action || '')
    if (!isSessionId(id)) return res.status(404).json({ error: 'Session tidak dikenal' })
    if (!ACTIONS.has(action)) return res.status(404).json({ error: 'Aksi tidak dikenal' })

    switch (action) {
      case 'test': {
        const result = await probeSession(id, { segar: true })
        return res.json({ ok: true, result })
      }
      case 'reauthenticate': {
        const { sessionId, kind, secret, apiKey } = req.body || {}
        // sessionId eksplisit wajib: mencegah kredensial masuk ke session yang salah.
        if (!sessionId || String(sessionId) !== id) {
          return res.status(400).json({ error: 'sessionId wajib diisi dan harus sama dengan session pada URL' })
        }
        if (kind !== 'cookie' && kind !== 'api_key') {
          return res.status(400).json({ error: 'kind harus cookie atau api_key' })
        }
        if (!secret || typeof secret !== 'string') {
          return res.status(400).json({ error: 'secret wajib diisi' })
        }
        const existing = getSession(id)
        upsertSession({
          id,
          label: existing?.label || id,
          authenticationType: kind,
          secret,
          apiKey: typeof apiKey === 'string' ? apiKey : undefined,
        })
        setHealth(id, 'VALID')
        return res.json({ ok: true, message: 'Kredensial session diperbarui' })
      }
      case 'enable': setAvailability(id, true, false); break
      case 'disable': setAvailability(id, false, false); break
      case 'pause': setAvailability(id, true, true); break
      case 'resume': setAvailability(id, true, false); break
    }
    return res.json({ ok: true })
  } catch (error: any) {
    console.error('[nexabot-sessions-admin]', error?.message || error)
    return res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
