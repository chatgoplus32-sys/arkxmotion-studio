import { Router } from 'express'
import type { Request } from 'express'
import { userIdFromToken } from '../lib/appToken.js'
import { pendingFor, submitBridgeResult } from '../lib/weavyBridge.js'

/**
 * Endpoint untuk bookmarklet yang berjalan di tab app.weavy.ai milik member.
 * Identitas memakai JWT ARKX (X-App-Token), sama seperti relay Weavy utama.
 */
const router = Router()

function userId(req: Request): number | null {
  const h = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(h) ? h[0] : h)
}

router.get('/pending', (req, res) => {
  const id = userId(req)
  if (id == null) return res.status(401).json({ ok: false, error: 'X-App-Token wajib' })
  const request = pendingFor(id)
  return res.json({ ok: true, request })
})

router.post('/result', (req, res) => {
  const id = userId(req)
  if (id == null) return res.status(401).json({ ok: false, error: 'X-App-Token wajib' })
  const body = req.body || {}
  const taskId = String(body.id || '')
  if (!taskId) return res.status(400).json({ ok: false, error: 'id wajib diisi' })

  const diterima = submitBridgeResult(taskId, id, {
    status: Number(body.status) || 0,
    data: body.data ?? null,
    error: body.error ? String(body.error) : undefined,
  })
  if (!diterima) return res.status(404).json({ ok: false, error: 'Antrean tidak ditemukan' })
  return res.json({ ok: true })
})

export default router
