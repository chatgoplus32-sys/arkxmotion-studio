import { Router, Response } from 'express'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import {
  PROVIDER_PROMO,
  PromoError,
  buatPromo,
  daftarPromo,
  hitungPromo,
  providerPromoValid,
  riwayatPromo,
  ubahPromo,
} from '../lib/promoTopup.js'

const router = Router()

function tanganiError(res: Response, err: unknown, konteks: string) {
  if (err instanceof PromoError) return res.status(err.status).json({ error: err.message })
  console.error(`[promo-topup] ${konteks}:`, err)
  return res.status(500).json({ error: 'Promo gagal diproses' })
}

/**
 * Pratinjau kode promo untuk member: bayar berapa vs saldo masuk berapa.
 * Read-only — tidak memesan kuota; reservasi baru lahir saat invoice topup
 * dibuat, dan kuota hanya terpakai saat pembayaran lunas.
 */
router.post('/preview', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const provider = req.body?.provider
    if (!providerPromoValid(provider)) {
      return res.status(400).json({ error: 'Provider topup tidak dikenal' })
    }
    const hitung = hitungPromo({
      code: req.body?.code,
      userId,
      provider,
      amount: Number(req.body?.amount),
    })
    res.json({
      ok: true,
      promo: {
        code: hitung.code,
        description: hitung.promo.description,
        provider,
        amount: hitung.amount,
        discount: hitung.discount,
        pay_base: hitung.pay_base,
        credit_amount: hitung.credit_amount,
      },
    })
  } catch (err) {
    tanganiError(res, err, 'preview')
  }
})

// ── Admin ─────────────────────────────────────────────────────────────────
router.get('/admin/list', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  res.json({
    promos: daftarPromo(),
    providers: Object.entries(PROVIDER_PROMO).map(([id, p]) => ({ id, label: p.label })),
  })
})

router.post('/admin', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const promo = buatPromo(req.user!.id, req.body || {})
    res.status(201).json({ ok: true, promo })
  } catch (err) {
    tanganiError(res, err, 'buat')
  }
})

router.patch('/admin/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Promo tidak valid' })
    const promo = ubahPromo(req.user!.id, id, req.body || {})
    res.json({ ok: true, promo })
  } catch (err) {
    tanganiError(res, err, 'ubah')
  }
})

router.get('/admin/history', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  res.json({ history: riwayatPromo(Number(req.query.limit) || 100) })
})

export default router
