import { Router, type Request, type Response } from 'express'
import { authenticateToken, requireAdmin } from '../middleware/auth.js'
import {
  assertProjectBrightsAuthorized,
  getProjectBrightsAuditLogs,
  getProjectBrightsStatus,
  setProjectBrightsEnabled,
} from '../lib/projectBrights.js'
import { PROJECTBRIGHTS_ERROR_CODE } from '../../shared/projectBrights.js'

const publicRouter = Router()
const adminRouter = Router()

publicRouter.get('/status', (_req: Request, res: Response) => {
  res.json({ ok: true, ...getProjectBrightsStatus() })
})

/**
 * Endpoint generate sengaja tidak diimplementasikan. Permintaan apa pun
 * ditolak dengan kode stabil supaya frontend tidak bisa mengira provider siap.
 */
publicRouter.post('/generate', (_req: Request, res: Response) => {
  try {
    assertProjectBrightsAuthorized()
    res.status(503).json({ ok: false, code: 'NOT_IMPLEMENTED', message: 'Integrasi belum tersedia' })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Integrasi belum tersedia'
    res.status(403).json({ ok: false, code: PROJECTBRIGHTS_ERROR_CODE, message })
  }
})

adminRouter.get('/settings', authenticateToken, requireAdmin, (_req: Request, res: Response) => {
  res.json({
    ok: true,
    ...getProjectBrightsStatus(),
    testConnectionAvailable: false,
    credentialFields: [],
    auditLogs: getProjectBrightsAuditLogs(),
  })
})

adminRouter.post(
  '/settings',
  authenticateToken,
  requireAdmin,
  (req: Request, res: Response) => {
    const raw = req.body?.enabled
    if (typeof raw !== 'boolean') {
      res.status(400).json({ ok: false, message: 'enabled harus boolean' })
      return
    }
    setProjectBrightsEnabled(raw)
    res.json({ ok: true, ...getProjectBrightsStatus() })
  }
)

export { adminRouter }
export default publicRouter
