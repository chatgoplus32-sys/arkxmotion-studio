// Aktivitas generate milik member sendiri. Session yang menangani job tidak
// pernah ditampilkan di sini.
import { Router, type Response } from 'express'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'
import { listByUser } from '../lib/nexabotGlobalQueue.js'

const router = Router()

router.get('/', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
    const jobs = listByUser(req.user.id).map((job) => ({
      id: job.id,
      model: job.model,
      queueStatus: job.queueStatus,
      resultUrl: job.resultUrl,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
    }))
    res.json({ jobs })
  } catch (error: any) {
    console.error('[nexabot-activity]', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
