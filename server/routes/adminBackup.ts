import { Router, Response } from 'express'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import {
  downloadBackup, getBackupStatus, listBackups, rescheduleBackupScheduler,
  restoreBackup, runBackup, saveBackupSettings,
} from '../lib/backupR2.js'
import { appendBackupAudit, readBackupAudit } from '../lib/pendingRestore.js'
import { dbPath } from '../db.js'

const router = Router()
router.use(authenticateToken, requireAdmin)

router.get('/', async (_req: AuthRequest, res: Response) => {
  const daftar = await listBackups()
  res.json({ status: getBackupStatus(), ...daftar, audit: readBackupAudit(dbPath, 50) })
})

router.post('/run', async (req: AuthRequest, res: Response) => {
  const result = await runBackup('manual')
  appendBackupAudit(dbPath, { action: 'backup-manual-request', adminId: req.user!.id, ok: result.ok, offsite: result.offsite })
  // Jangan kirim path absolut server ke browser.
  res.json({ ok: result.ok, r2Key: result.r2Key || null, offsite: result.offsite, skipped: result.skipped, error: result.error })
})

router.get('/download', async (req: AuthRequest, res: Response) => {
  try {
    const source = String(req.query.source || '')
    const key = String(req.query.key || '')
    const bytes = await downloadBackup(source, key)
    appendBackupAudit(dbPath, { action: 'backup-download', adminId: req.user!.id, source, key })
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', `attachment; filename="${key.split('/').pop()}"`)
    res.send(bytes)
  } catch (err: any) {
    res.status(400).json({ error: String(err?.message || err) })
  }
})

router.post('/restore', async (req: AuthRequest, res: Response) => {
  const { source, key, confirmation } = req.body || {}
  const hasil = await restoreBackup({
    source: String(source || ''), key: String(key || ''),
    confirmation: String(confirmation || ''),
    adminId: req.user!.id, adminEmail: (req.user as any)?.email,
  })
  res.status(hasil.ok ? 200 : 400).json(hasil)
})

router.put('/settings', (req: AuthRequest, res: Response) => {
  const settings = saveBackupSettings(req.body || {})
  const scheduler = rescheduleBackupScheduler()
  appendBackupAudit(dbPath, { action: 'backup-settings', adminId: req.user!.id, settings })
  res.json({ ok: true, settings, scheduler })
})

export default router
