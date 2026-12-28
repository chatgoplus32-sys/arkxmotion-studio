// Hasil Saya: penanda hapus persisten untuk hasil server milik sendiri.
import { Router, type Response } from 'express'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'
import { daftarHasilDihapus, tandaiHasilDihapus, type RefHasilServer } from '../lib/hasilSayaHapus.js'

const router = Router()

router.get('/dihapus', authenticateToken, (req: AuthRequest, res: Response) => {
  if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
  res.json({ dihapus: daftarHasilDihapus(req.user.id) })
})

router.post('/hapus', authenticateToken, (req: AuthRequest, res: Response) => {
  if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
  const mentah = Array.isArray(req.body?.refs) ? req.body.refs : null
  if (!mentah || mentah.length === 0 || mentah.length > 500) {
    return res.status(400).json({ error: 'refs wajib berisi 1-500 hasil server' })
  }
  const refs: RefHasilServer[] = mentah.map((r: any) => ({
    sumber: r?.sumber,
    refId: typeof r?.refId === 'string' ? r.refId.slice(0, 80) : '',
  }))
  const hasil = tandaiHasilDihapus(req.user.id, refs)
  res.json({ ok: true, ...hasil })
})

export default router
