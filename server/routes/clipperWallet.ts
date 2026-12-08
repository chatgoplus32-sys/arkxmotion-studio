/**
 * Wallet Clipper (cuplik.online) untuk member — mount `/api/clipper-wallet`.
 *
 * Analisis `/plans` gratis; yang berbayar hanya render. Saldo Clipper (Rp)
 * TERPISAH dari wallet provider lain. Selain saldo, member bisa membeli Paket
 * Unlimited Harian (kuota klip gratis/hari, masa berlaku menumpuk bila dibeli
 * lagi saat masih aktif).
 *
 * Pembayaran memakai VelianPay (sama seperti provider lain) dengan fallback
 * approve admin di `/api/admin/topup`. Tabel dibuat di `server/lib/clipperDb.ts`.
 */
import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import {
  CLIPPER_MIN_TOPUP,
  CLIPPER_TOPUP_MAX,
  CLIPPER_TOPUP_PRESETS,
  CLIPPER_SERVER_CLIP_PRICE,
  CLIPPER_UNLIMITED_PACKAGES,
  findClipperUnlimitedPackage,
} from '../../shared/pricing.js'
import { providerUnitCharge } from '../lib/providerPricing.js'
import { isAdminUser } from '../lib/providerMasterKey.js'
import { keyEligibility } from '../lib/providerMasterKey.js'
import { nextUniqueCode } from '../lib/qrisPayment.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { ensureClipperTables, ensureClipperBalance, clipperUnlimitedStatus } from '../lib/clipperDb.js'

ensureClipperTables()

const router = Router()

router.get('/balance', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    const balance = ensureClipperBalance(walletUserId)
    const unlimited = clipperUnlimitedStatus(walletUserId)
    // Relay sudah punya kunci server cuplik untuk member ini? Jawaban dipakai
    // UI apa adanya, bukan ditebak dari saldo di browser.
    const kunciServer = keyEligibility('clipper', walletUserId)

    const adminBilled = isAdminUser(userId)
    res.json({
      balance,
      clip_price: adminBilled ? CLIPPER_SERVER_CLIP_PRICE : providerUnitCharge('clipper'),
      server_billed: adminBilled,
      packages: CLIPPER_TOPUP_PRESETS,
      presets: CLIPPER_TOPUP_PRESETS,
      min_topup: CLIPPER_MIN_TOPUP,
      max_topup: CLIPPER_TOPUP_MAX,
      unlimited,
      unlimited_packages: CLIPPER_UNLIMITED_PACKAGES,
      server_key: { available: kunciServer.ok, reason: kunciServer.reason },
    })
  } catch (error) {
    console.error('Get clipper balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/topup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const kind = req.body?.kind === 'unlimited' ? 'unlimited' : 'balance'
    const proofNote = String(req.body?.proof_note || '').slice(0, 300)

    let amount: number
    let days = 0
    let packageSlug = ''

    if (kind === 'unlimited') {
      const pkg = findClipperUnlimitedPackage(req.body?.package_slug)
      if (!pkg) {
        return res.status(400).json({ error: 'Paket unlimited tidak dikenal' })
      }
      amount = pkg.price
      days = pkg.days
      packageSlug = pkg.slug
    } else {
      amount = Math.round(Number(req.body?.amount))
      if (!Number.isInteger(amount) || amount <= 0) {
        return res.status(400).json({ error: 'Nominal top up tidak valid' })
      }
      if (amount < CLIPPER_MIN_TOPUP) {
        return res.status(400).json({ error: `Minimal top up Rp ${CLIPPER_MIN_TOPUP.toLocaleString('id-ID')}` })
      }
      if (amount > CLIPPER_TOPUP_MAX) {
        return res.status(400).json({ error: `Maksimal top up Rp ${CLIPPER_TOPUP_MAX.toLocaleString('id-ID')}` })
      }
    }

    // Kode unik 3 digit → bayar tepat `amount_total` untuk verifikasi email.
    const { unique_code, amount_total } = nextUniqueCode(amount)

    const result = db.prepare(
      'INSERT INTO clipper_topup (user_id, amount, kind, days, package_slug, unique_code, amount_total, proof_note, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(userId, amount, kind, days, packageSlug, unique_code, amount_total, proofNote, 'pending')
    const refId = Number(result.lastInsertRowid)

    const velianpay = await createVelianpayPayment({
      refTable: 'clipper_topup',
      refId,
      userId,
      baseAmount: amount,
      description:
        kind === 'unlimited'
          ? `Paket Unlimited Clipper ${days} hari — user #${userId}`
          : `Top up saldo Clipper Rp ${amount.toLocaleString('id-ID')} — user #${userId}`,
    })

    const topup = db.prepare('SELECT * FROM clipper_topup WHERE id = ?').get(refId)
    res.status(201).json({ topup, velianpay, message: 'Topup diajukan — bayar QRIS VelianPay, saldo masuk otomatis saat lunas' })
  } catch (error) {
    console.error('Clipper topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/topups/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const topups = db.prepare('SELECT * FROM clipper_topup WHERE user_id = ? ORDER BY created_at DESC').all(userId)
    const unlimited = clipperUnlimitedStatus(walletUserIdFor(userId))
    res.json({ topups, unlimited })
  } catch (error) {
    console.error('List my clipper topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/unlimited', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    res.json({
      unlimited: clipperUnlimitedStatus(walletUserIdFor(userId)),
      packages: CLIPPER_UNLIMITED_PACKAGES,
    })
  } catch (error) {
    console.error('Get clipper unlimited error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
