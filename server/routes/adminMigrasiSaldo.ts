import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import {
  MigrasiSaldoError,
  PROVIDER_MIGRASI,
  migrasiSaldo,
  providerMigrasiValid,
  riwayatMigrasi,
  saldoSemuaProvider,
} from '../lib/migrasiSaldo.js'
import { SEAVI_TOKEN_PRICE } from '../../shared/pricing.js'

const router = Router()
router.use(authenticateToken, requireAdmin)

/** Daftar member + saldo semua provider untuk satu member. */
router.get('/members', (req: AuthRequest, res: Response) => {
  const q = String(req.query.q || '').trim()
  const members = db
    .prepare(
      `SELECT id, name, email, role, plan FROM users
       WHERE (? = '' OR email LIKE ? OR name LIKE ?)
       ORDER BY id DESC LIMIT 50`,
    )
    .all(q, `%${q}%`, `%${q}%`)
  res.json({ members })
})

router.get('/member/:id', (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  const member = db.prepare('SELECT id, name, email, role, plan FROM users WHERE id = ?').get(id)
  if (!member) return res.status(404).json({ error: 'Member tidak ditemukan' })
  res.json({ member, providers: saldoSemuaProvider(id), seavi_token_price: SEAVI_TOKEN_PRICE })
})

router.get('/providers', (_req: AuthRequest, res: Response) => {
  res.json({
    providers: Object.entries(PROVIDER_MIGRASI).map(([id, p]) => ({ id, label: p.label, unit: p.unit })),
    seavi_token_price: SEAVI_TOKEN_PRICE,
  })
})

router.get('/history', (_req: AuthRequest, res: Response) => {
  res.json({ history: riwayatMigrasi(50) })
})

router.post('/', (req: AuthRequest, res: Response) => {
  try {
    const { user_id, from_provider, to_provider, nominal, semua, reason, idempotency_key } = req.body || {}
    if (!providerMigrasiValid(from_provider) || !providerMigrasiValid(to_provider)) {
      return res.status(400).json({ error: 'Provider tidak dikenal' })
    }
    const hasil = migrasiSaldo({
      adminId: req.user!.id,
      userId: Number(user_id),
      from: from_provider,
      to: to_provider,
      nominal: semua ? 'semua' : Number(nominal),
      reason: typeof reason === 'string' ? reason : '',
      idempotencyKey: String(idempotency_key || ''),
    })
    res.json({ ok: true, migrasi: hasil })
  } catch (err) {
    if (err instanceof MigrasiSaldoError) return res.status(err.status).json({ error: err.message })
    console.error('[admin-migrasi-saldo]', err)
    res.status(500).json({ error: 'Migrasi saldo gagal' })
  }
})

export default router
