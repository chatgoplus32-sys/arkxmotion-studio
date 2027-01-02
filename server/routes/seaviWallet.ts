import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { SEAVI_MIN_TOPUP, SEAVI_PACKAGES, SEAVI_TOKEN_PRICE, findSeaviPackage } from '../../shared/pricing.js'
import { providerUnitCharge } from '../lib/providerPricing.js'
import { keyEligibility } from '../lib/providerMasterKey.js'
import { logPaymentVerify, nextUniqueCode } from '../lib/qrisPayment.js'
import { canClientRefund } from '../lib/refundGuard.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { catatReservasiPromo, promoResponse, siapkanPromoTopup } from '../lib/promoTopup.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'

const router = Router()

router.get('/balance', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    let row = db.prepare('SELECT balance FROM seavi_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
    if (!row) {
      db.prepare('INSERT INTO seavi_balance (user_id, balance) VALUES (?, 0)').run(walletUserId)
      row = { balance: 0 }
    }
    // Relay boleh memakai kunci server untuk member ini? UI memakai jawaban
    // server apa adanya, bukan menebak dari saldo di browser.
    const kunciServer = keyEligibility('seavi', walletUserId)
    res.json({
      balance: row.balance,
      tokens: row.balance,
      packages: SEAVI_PACKAGES,
      min_topup: SEAVI_MIN_TOPUP,
      token_price: SEAVI_TOKEN_PRICE,
      server_key: { available: kunciServer.ok, reason: kunciServer.reason },
    })
  } catch (error) {
    console.error('Get seavi balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/topup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const { package_slug, proof_note } = req.body
    const plan = findSeaviPackage(package_slug)
    if (!plan) {
      return res.status(400).json({ error: 'Paket tidak dikenal. Pilih 2-5 Token (Rp 3.400-Rp 8.500).' })
    }
    if (plan.price < SEAVI_MIN_TOPUP) {
      return res.status(400).json({ error: `Minimal topup Rp ${SEAVI_MIN_TOPUP.toLocaleString('id-ID')}` })
    }

    // Kode unik 3 digit → bayar tepat `amount_total` untuk verifikasi email.
    const promo = siapkanPromoTopup(req.body?.promo_code, userId, 'seavi', plan.price)
    if ('error' in promo) return res.status(promo.status).json({ error: promo.error })
    const { unique_code, amount_total } = nextUniqueCode(promo.payBase)

    const refId = db.transaction(() => {
      const result = db.prepare(
      'INSERT INTO seavi_topup (user_id, amount, tokens, unique_code, amount_total, package_slug, proof_note, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(userId, plan.price, plan.tokens, unique_code, amount_total, plan.slug, proof_note || '', 'pending')
    const id = Number(result.lastInsertRowid)
      if (promo.hitung) catatReservasiPromo(promo.hitung, userId, id)
      return id
    })()

    const velianpay = await createVelianpayPayment({
      refTable: 'seavi_topup',
      refId,
      userId,
      baseAmount: promo.payBase,
      description: `Top up ARKX SV labs ${plan.label} — user #${userId}`,
    })

    const topup = db.prepare('SELECT * FROM seavi_topup WHERE id = ?').get(refId)
    res.status(201).json({ topup, velianpay, promo: promoResponse(promo.hitung), message: 'Topup diajukan — bayar QRIS PayGateMe, saldo masuk otomatis saat lunas' })
  } catch (error) {
    console.error('ARKX SV labs topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/topups/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const topups = db.prepare(
      'SELECT * FROM seavi_topup WHERE user_id = ? ORDER BY created_at DESC'
    ).all(userId)
    res.json({ topups })
  } catch (error) {
    console.error('List my seavi topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/deduct', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    const { model, quantity, batch_id } = req.body
    // Tarif per model (token) ada di shared/pricing.ts — sama dengan yang
    // dipakai endpoint publik /api/public/pricing, jadi angka yang
    // ditampilkan ke user tidak bisa berbeda dari yang dipotong di sini.
    const units = Math.max(1, Math.min(50, Number(quantity) || 1))
    const cost = providerUnitCharge('seavi', model) * units

    let row = db.prepare('SELECT balance FROM seavi_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
    if (!row) {
      db.prepare('INSERT INTO seavi_balance (user_id, balance) VALUES (?, 0)').run(walletUserId)
      row = { balance: 0 }
    }

    if (row.balance < cost) {
      return res.status(400).json({ error: 'Token ARKX SV labs tidak cukup', balance: row.balance, tokens: row.balance, required: cost })
    }

    db.prepare('UPDATE seavi_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(cost, walletUserId)
    // `units` = jumlah job yang dibayar. Tiket relay memakai angka ini sebagai
    // batas, jadi satu potongan multi-slot tidak bisa dipakai lebih dari bayar.
    const insert = db.prepare('INSERT INTO seavi_usage (user_id, model, cost, units, batch_id, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(walletUserId, model || '', cost, units, batch_id || '', 'used')

    const updated = db.prepare('SELECT balance FROM seavi_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({ balance: updated.balance, tokens: updated.balance, deducted: cost, usage_id: Number(insert.lastInsertRowid) })
  } catch (error) {
    console.error('ARKX SV labs deduct error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/refund', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    const { batch_id, model } = req.body

    let usage
    if (batch_id) {
      usage = db.prepare(
        "SELECT * FROM seavi_usage WHERE user_id = ? AND batch_id = ? AND status = 'used'"
      ).get(walletUserId, batch_id) as { id: number; cost: number } | undefined
    } else if (model) {
      usage = db.prepare(
        "SELECT * FROM seavi_usage WHERE user_id = ? AND model = ? AND status = 'used' ORDER BY id DESC LIMIT 1"
      ).get(walletUserId, model) as { id: number; cost: number } | undefined
    }

    if (!usage) {
      // Sudah direfund server (relay melihat status job gagal final, atau
      // sweeper) → bukan error: kembalikan saldo terkini supaya UI bisa
      // menampilkan token yang sudah kembali, bukan saldo basi. Idempoten,
      // tidak mengkredit dua kali.
      if (batch_id) {
        const sudah = db.prepare(
          "SELECT id FROM seavi_usage WHERE user_id = ? AND batch_id = ? AND status = 'refunded'"
        ).get(walletUserId, batch_id) as { id: number } | undefined
        if (sudah) {
          const updated = db.prepare('SELECT balance FROM seavi_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
          return res.json({ balance: updated?.balance ?? 0, tokens: updated?.balance ?? 0, refunded: 0, already_refunded: true })
        }
      }
      return res.status(404).json({ error: 'Usage not found' })
    }

    // P0-10: tolak refund klien bila job sudah dibuat upstream (bukti tiket
    // relay). Refund tetap boleh untuk job yang tidak pernah dibuat / gagal
    // sebelum submit — jalur resume & catch error frontend mengandalkan ini.
    const gate = canClientRefund('seavi', usage.id)
    if (gate.ok === false) {
      logPaymentVerify({ source: 'seavi-wallet', refTable: 'seavi_usage', refId: usage.id, amount: usage.cost, action: 'client_refund_denied', detail: gate.error })
      return res.status(409).json({ error: gate.error })
    }

    // Conditional update: dua panggilan bersamaan hanya satu yang berhasil
    // mengkredit (pola ARKX Drghi).
    // Status + kredit + penanda refund_credited_at SATU transaksi:
    // crash di antaranya tidak meninggalkan usage refunded tanpa saldo
    // (rekonsiliasi autoRefundUsage membaca penanda itu).
    const refunded = db.transaction(() => {
      const changed = db.prepare("UPDATE seavi_usage SET status = 'refunded', refund_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'used'").run(usage.id)
      if (changed.changes === 0) return false
      db.prepare('UPDATE seavi_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(usage.cost, walletUserId)
      return true
    })()
    if (!refunded) return res.status(404).json({ error: 'Usage not found' })
    logPaymentVerify({ source: 'seavi-wallet', refTable: 'seavi_usage', refId: usage.id, amount: usage.cost, action: 'client_refund' })

    const updated = db.prepare('SELECT balance FROM seavi_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({ balance: updated.balance, tokens: updated.balance, refunded: usage.cost })
  } catch (error) {
    console.error('ARKX SV labs refund error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
