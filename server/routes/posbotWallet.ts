import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { POSBOT_MIN_TOPUP, POSBOT_TOPUP_MAX, POSBOT_TOPUP_PRESETS } from '../../shared/pricing.js'
import { providerUnitCharge } from '../lib/providerPricing.js'
import { keyEligibility } from '../lib/providerMasterKey.js'
import { logPaymentVerify, nextUniqueCode } from '../lib/qrisPayment.js'
import { canClientRefund } from '../lib/refundGuard.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { catatReservasiPromo, promoResponse, siapkanPromoTopup } from '../lib/promoTopup.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'

const router = Router()

// Sistem saldo ARKX PSbot sama dengan ARKX SV labs (saldo di server, dipotong per generate,
// relay memasang kunci server dengan tiket pembayaran). Bedanya satuan: ARKX PSbot
// dihitung dalam RUPIAH, bukan token, mengikuti tarif developer upstream.
router.get('/balance', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    let row = db.prepare('SELECT balance FROM posbot_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
    if (!row) {
      db.prepare('INSERT INTO posbot_balance (user_id, balance) VALUES (?, 0)').run(walletUserId)
      row = { balance: 0 }
    }
    // Relay boleh memakai kunci server untuk member ini? UI memakai jawaban
    // server apa adanya, bukan menebak dari saldo di browser.
    const kunciServer = keyEligibility('posbot', walletUserId)
    res.json({
      balance: row.balance,
      presets: POSBOT_TOPUP_PRESETS,
      min_topup: POSBOT_MIN_TOPUP,
      max_topup: POSBOT_TOPUP_MAX,
      server_key: { available: kunciServer.ok, reason: kunciServer.reason },
    })
  } catch (error) {
    console.error('Get posbot balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/topup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const { amount, proof_note } = req.body
    const topupAmount = Math.round(Number(amount))
    if (!Number.isInteger(topupAmount) || topupAmount < POSBOT_MIN_TOPUP) {
      return res.status(400).json({ error: `Minimal topup Rp ${POSBOT_MIN_TOPUP.toLocaleString('id-ID')}` })
    }
    if (topupAmount > POSBOT_TOPUP_MAX) {
      return res.status(400).json({ error: `Maksimal topup Rp ${POSBOT_TOPUP_MAX.toLocaleString('id-ID')}` })
    }

    // Kode unik 3 digit → bayar tepat `amount_total` untuk verifikasi email.
    const promo = siapkanPromoTopup(req.body?.promo_code, userId, 'posbot', topupAmount)
    if ('error' in promo) return res.status(promo.status).json({ error: promo.error })
    const { unique_code, amount_total } = nextUniqueCode(promo.payBase)

    const refId = db.transaction(() => {
      const result = db.prepare(
      'INSERT INTO posbot_topup (user_id, amount, unique_code, amount_total, proof_note, status) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, topupAmount, unique_code, amount_total, proof_note || '', 'pending')
    const id = Number(result.lastInsertRowid)
      if (promo.hitung) catatReservasiPromo(promo.hitung, userId, id)
      return id
    })()

    const velianpay = await createVelianpayPayment({
      refTable: 'posbot_topup',
      refId,
      userId,
      baseAmount: promo.payBase,
      description: `Top up ARKX PSbot — user #${userId}`,
    })

    const topup = db.prepare('SELECT * FROM posbot_topup WHERE id = ?').get(refId)
    res.status(201).json({ topup, velianpay, promo: promoResponse(promo.hitung), message: 'Topup diajukan — bayar QRIS PayGateMe, saldo masuk otomatis saat lunas' })
  } catch (error) {
    console.error('Posbot topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/topups/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const topups = db.prepare(
      'SELECT * FROM posbot_topup WHERE user_id = ? ORDER BY created_at DESC'
    ).all(userId)
    res.json({ topups })
  } catch (error) {
    console.error('List my posbot topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/deduct', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    const { model, quantity, batch_id } = req.body
    // Tarif per model (Rp) ada di shared/pricing.ts — sama dengan yang dipakai
    // katalog UI, jadi angka yang ditampilkan tidak bisa berbeda dari yang dipotong.
    const units = Math.max(1, Math.min(50, Number(quantity) || 1))
    const cost = providerUnitCharge('posbot', model) * units

    let row = db.prepare('SELECT balance FROM posbot_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
    if (!row) {
      db.prepare('INSERT INTO posbot_balance (user_id, balance) VALUES (?, 0)').run(walletUserId)
      row = { balance: 0 }
    }

    if (row.balance < cost) {
      return res.status(400).json({ error: 'Saldo ARKX PSbot tidak cukup', balance: row.balance, required: cost })
    }

    db.prepare('UPDATE posbot_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(cost, walletUserId)
    // `units` = jumlah job yang dibayar. Tiket relay memakai angka ini sebagai
    // batas, jadi satu potongan multi-slot tidak bisa dipakai lebih dari bayar.
    const insert = db.prepare('INSERT INTO posbot_usage (user_id, model, cost, units, batch_id, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(walletUserId, model || '', cost, units, batch_id || '', 'used')

    const updated = db.prepare('SELECT balance FROM posbot_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({ balance: updated.balance, deducted: cost, usage_id: Number(insert.lastInsertRowid) })
  } catch (error) {
    console.error('Posbot deduct error:', error)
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
        "SELECT * FROM posbot_usage WHERE user_id = ? AND batch_id = ? AND status = 'used'"
      ).get(walletUserId, batch_id) as { id: number; cost: number } | undefined
    } else if (model) {
      usage = db.prepare(
        "SELECT * FROM posbot_usage WHERE user_id = ? AND model = ? AND status = 'used' ORDER BY id DESC LIMIT 1"
      ).get(walletUserId, model) as { id: number; cost: number } | undefined
    }

    if (!usage) return res.status(404).json({ error: 'Usage not found' })

    // P0-10: tolak refund klien bila job sudah dibuat upstream (bukti tiket
    // relay). Refund tetap boleh untuk job yang tidak pernah dibuat / gagal
    // sebelum submit — jalur resume & catch error frontend mengandalkan ini.
    const gate = canClientRefund('posbot', usage.id)
    if (gate.ok === false) {
      logPaymentVerify({ source: 'posbot-wallet', refTable: 'posbot_usage', refId: usage.id, amount: usage.cost, action: 'client_refund_denied', detail: gate.error })
      return res.status(409).json({ error: gate.error })
    }

    // Conditional update: dua panggilan bersamaan hanya satu yang berhasil
    // mengkredit (pola ARKX Drghi).
    // Status + kredit + penanda refund_credited_at SATU transaksi:
    // crash di antaranya tidak meninggalkan usage refunded tanpa saldo
    // (rekonsiliasi autoRefundUsage membaca penanda itu).
    const refunded = db.transaction(() => {
      const changed = db.prepare("UPDATE posbot_usage SET status = 'refunded', refund_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'used'").run(usage.id)
      if (changed.changes === 0) return false
      db.prepare('UPDATE posbot_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(usage.cost, walletUserId)
      return true
    })()
    if (!refunded) return res.status(404).json({ error: 'Usage not found' })
    logPaymentVerify({ source: 'posbot-wallet', refTable: 'posbot_usage', refId: usage.id, amount: usage.cost, action: 'client_refund' })

    const updated = db.prepare('SELECT balance FROM posbot_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({ balance: updated.balance, refunded: usage.cost })
  } catch (error) {
    console.error('Posbot refund error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
