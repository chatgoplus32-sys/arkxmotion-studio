// Aktivitas generate milik member sendiri. Session yang menangani job tidak
// pernah ditampilkan di sini.
import crypto from 'node:crypto'
import { Router, type Response } from 'express'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'
import { cancelQueued, enqueue, getJob, listByUser, QueueLimitError } from '../lib/nexabotGlobalQueue.js'
import { orchestratorEnabled } from '../lib/nexabotOrchestratorWorker.js'

const router = Router()

function activityView(job: ReturnType<typeof listByUser>[number]) {
  return {
    id: job.id,
    model: job.model,
    queueStatus: job.queueStatus,
    resultUrl: job.resultUrl,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
  }
}

router.get('/', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
    res.json({ jobs: listByUser(req.user.id).map(activityView) })
  } catch (error: any) {
    console.error('[nexabot-activity]', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * Jalur Generate baru (fire-and-forget): member mengirim permintaan, server
 * mengantrekannya, dan dispatcher yang memilih session. Relay lama tetap
 * dipakai halaman yang belum dipindah dan kredensial pribadi member.
 */
router.post('/', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
    if (!orchestratorEnabled()) {
      return res.status(503).json({ error: 'Orkestrator multi-session belum aktif. Gunakan alur generate biasa.' })
    }
    const model = String(req.body?.model || '').trim().slice(0, 80)
    const payload = req.body?.payload
    if (!model || payload === undefined || payload === null) {
      return res.status(400).json({ error: 'model dan payload wajib diisi' })
    }

    const userId = req.user.id
    // Kunci idempoten diturunkan SERVER dari isi permintaan: klik ganda tidak
    // membuat dua job, dan klien tidak bisa memakai kunci milik orang lain.
    const fingerprint = crypto.createHash('sha256')
      .update(JSON.stringify({ userId, model, payload }))
      .digest('hex').slice(0, 24)
    let key = `member-${userId}-${fingerprint}`
    let { jobId, created } = enqueue({ userId, model, payload, idempotencyKey: key })
    if (!created) {
      const prior = getJob(jobId)
      // Permintaan identik SETELAH job lama selesai = generate baru, bukan duplikat.
      if (prior && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(prior.queueStatus)) {
        key = `${key}-${Date.now()}`
        ;({ jobId, created } = enqueue({ userId, model, payload, idempotencyKey: key }))
      }
    }
    return res.status(created ? 201 : 200).json({ ok: true, jobId, created })
  } catch (error: any) {
    if (error instanceof QueueLimitError) return res.status(429).json({ error: error.message })
    console.error('[nexabot-activity] enqueue', error?.message || error)
    return res.status(500).json({ error: 'Internal server error' })
  }
})

/** Batalkan job yang masih menunggu di antrean. */
router.post('/:id/cancel', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
    const jobId = Number(req.params.id)
    if (!Number.isInteger(jobId) || jobId <= 0) return res.status(400).json({ error: 'id tidak valid' })
    if (!cancelQueued(jobId, req.user.id)) {
      return res.status(404).json({ error: 'Job tidak ditemukan atau sudah diproses' })
    }
    res.json({ ok: true })
  } catch (error: any) {
    console.error('[nexabot-activity] cancel', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
