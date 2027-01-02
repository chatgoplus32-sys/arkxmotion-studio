import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import {
  UNIVERSEAI_MIN_TOPUP,
  UNIVERSEAI_TOPUP_MAX,
  UNIVERSEAI_TOPUP_PRESETS,
} from '../../shared/pricing.js'
import { parseUniverseAiComboKey } from '../../shared/universeaiSpec.js'
import { providerUnitCharge } from '../lib/providerPricing.js'
import { isUniverseAiComboDisabled } from '../lib/universeaiPriceSync.js'
import { keyEligibility } from '../lib/providerMasterKey.js'
import { logPaymentVerify, nextUniqueCode } from '../lib/qrisPayment.js'
import { canClientRefund } from '../lib/refundGuard.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { catatReservasiPromo, promoResponse, siapkanPromoTopup } from '../lib/promoTopup.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'

const router = Router()

function ensureBalance(userId: number): number {
  db.prepare('INSERT OR IGNORE INTO universeai_balance (user_id, balance) VALUES (?, 0)').run(userId)
  const row = db.prepare('SELECT balance FROM universeai_balance WHERE user_id = ?').get(userId) as { balance: number }
  return row.balance
}

router.get('/balance', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)
    const balance = ensureBalance(walletUserId)
    const kunciServer = keyEligibility('universeai', walletUserId)
    res.json({
      balance,
      presets: UNIVERSEAI_TOPUP_PRESETS,
      min_topup: UNIVERSEAI_MIN_TOPUP,
      max_topup: UNIVERSEAI_TOPUP_MAX,
      server_key: { available: kunciServer.ok, reason: kunciServer.reason },
    })
  } catch (error) {
    console.error('Get universeai balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/topup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const { amount, proof_note } = req.body
    const topupAmount = Math.round(Number(amount))
    if (!Number.isInteger(topupAmount) || topupAmount < UNIVERSEAI_MIN_TOPUP) {
      return res.status(400).json({ error: `Minimal topup Rp ${UNIVERSEAI_MIN_TOPUP.toLocaleString('id-ID')}` })
    }
    if (topupAmount > UNIVERSEAI_TOPUP_MAX) {
      return res.status(400).json({ error: `Maksimal topup Rp ${UNIVERSEAI_TOPUP_MAX.toLocaleString('id-ID')}` })
    }
    const walletUserId = walletUserIdFor(userId)
    const promo = siapkanPromoTopup(req.body?.promo_code, walletUserId, 'universeai', topupAmount)
    if ('error' in promo) return res.status(promo.status).json({ error: promo.error })
    const { unique_code, amount_total } = nextUniqueCode(promo.payBase)
    const refId = db.transaction(() => {
      const result = db.prepare(
      'INSERT INTO universeai_topup (user_id, amount, unique_code, amount_total, proof_note, status) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(walletUserId, topupAmount, unique_code, amount_total, proof_note || '', 'pending')
    const id = Number(result.lastInsertRowid)
      if (promo.hitung) catatReservasiPromo(promo.hitung, walletUserId, id)
      return id
    })()
    const velianpay = await createVelianpayPayment({
      refTable: 'universeai_topup',
      refId,
      userId: walletUserId,
      baseAmount: promo.payBase,
      description: `Top up ARKX Studio — user #${userId}`,
    })
    const topup = db.prepare('SELECT * FROM universeai_topup WHERE id = ?').get(refId)
    res.status(201).json({ topup, velianpay, promo: promoResponse(promo.hitung), message: 'Topup diajukan — bayar QRIS, saldo masuk otomatis saat lunas' })
  } catch (error) {
    console.error('ARKX Studio topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/topups/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const topups = db.prepare('SELECT * FROM universeai_topup WHERE user_id = ? ORDER BY created_at DESC').all(walletUserIdFor(userId))
    res.json({ topups })
  } catch (error) {
    console.error('List my universeai topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/deduct', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)
    const model = String(req.body?.model || '').trim()
    if (!parseUniverseAiComboKey(model)) {
      return res.status(400).json({ error: 'Combo model ARKX Studio tidak tersedia' })
    }
    if (isUniverseAiComboDisabled(model)) {
      return res.status(409).json({ error: 'Model ARKX Studio ini sedang maintenance di provider', code: 'MODEL_DISABLED' })
    }
    const units = Math.max(1, Math.min(50, Math.floor(Number(req.body?.quantity) || 1)))
    const unitPrice = providerUnitCharge('universeai', model)
    // Harga bisa berubah oleh sinkronisasi API di antara tampil dan klik:
    // klien yang mengirim harga yang dilihatnya dilindungi dari potongan
    // diam-diam dengan angka lain.
    const expected = req.body?.expected_unit_price
    if (expected != null && Number(expected) !== unitPrice) {
      return res.status(409).json({
        error: 'Harga model berubah, periksa harga terbaru lalu coba lagi',
        code: 'PRICE_CHANGED',
        unit_price: unitPrice,
      })
    }
    const cost = unitPrice * units
    ensureBalance(walletUserId)
    const deducted = db.prepare(
      'UPDATE universeai_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance >= ?',
    ).run(cost, walletUserId, cost)
    if (deducted.changes === 0) {
      const balance = ensureBalance(walletUserId)
      return res.status(400).json({ error: 'Saldo ARKX Studio tidak cukup', balance, required: cost })
    }
    const insert = db.prepare(
      'INSERT INTO universeai_usage (user_id, model, cost, units, batch_id, status) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(walletUserId, model, cost, units, String(req.body?.batch_id || ''), 'used')
    res.json({ balance: ensureBalance(walletUserId), deducted: cost, usage_id: Number(insert.lastInsertRowid) })
  } catch (error) {
    console.error('ARKX Studio deduct error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/refund', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)
    const usageId = Number(req.body?.usage_id)
    const batchId = String(req.body?.batch_id || '')
    const model = String(req.body?.model || '').trim()
    let usage: { id: number; cost: number } | undefined
    if (Number.isInteger(usageId) && usageId > 0) {
      usage = db.prepare("SELECT * FROM universeai_usage WHERE id = ? AND user_id = ? AND status = 'used'")
        .get(usageId, walletUserId) as { id: number; cost: number } | undefined
    } else if (batchId) {
      usage = db.prepare("SELECT * FROM universeai_usage WHERE user_id = ? AND batch_id = ? AND status = 'used'")
        .get(walletUserId, batchId) as { id: number; cost: number } | undefined
    } else if (model) {
      usage = db.prepare("SELECT * FROM universeai_usage WHERE user_id = ? AND model = ? AND status = 'used' ORDER BY id DESC LIMIT 1")
        .get(walletUserId, model) as { id: number; cost: number } | undefined
    }
    if (!usage) return res.status(404).json({ error: 'Usage not found' })
    // P0-10: tolak refund klien bila job sudah dibuat upstream (bukti tiket
    // relay). Refund tetap boleh untuk job yang tidak pernah dibuat / gagal
    // sebelum submit — jalur resume & catch error frontend mengandalkan ini.
    const gate = canClientRefund('universeai', usage.id)
    if (gate.ok === false) {
      logPaymentVerify({ source: 'universeai-wallet', refTable: 'universeai_usage', refId: usage.id, amount: usage.cost, action: 'client_refund_denied', detail: gate.error })
      return res.status(409).json({ error: gate.error })
    }
    // Conditional update makes refund idempotent under concurrent calls.
    // Status + kredit + penanda refund_credited_at SATU transaksi:
    // crash di antaranya tidak meninggalkan usage refunded tanpa saldo
    // (rekonsiliasi autoRefundUsage membaca penanda itu).
    const refunded = db.transaction(() => {
      const changed = db.prepare("UPDATE universeai_usage SET status = 'refunded', refund_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'used'").run(usage.id)
      if (changed.changes === 0) return false
      ensureBalance(walletUserId)
      db.prepare('UPDATE universeai_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?')
        .run(usage.cost, walletUserId)
      return true
    })()
    if (!refunded) return res.status(404).json({ error: 'Usage not found' })
    logPaymentVerify({ source: 'universeai-wallet', refTable: 'universeai_usage', refId: usage.id, amount: usage.cost, action: 'client_refund' })
    res.json({ balance: ensureBalance(walletUserId), refunded: usage.cost })
  } catch (error) {
    console.error('ARKX Studio refund error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
