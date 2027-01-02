import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import {
  RUNNINGHUB_MIN_TOPUP,
  RUNNINGHUB_TOPUP_MAX,
  RUNNINGHUB_TOPUP_PRESETS,
} from '../../shared/pricing.js'
import { providerUnitCharge } from '../lib/providerPricing.js'
import { isAdminUser, keyEligibility } from '../lib/providerMasterKey.js'
import { logPaymentVerify } from '../lib/qrisPayment.js'
import { canClientRefund } from '../lib/refundGuard.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'

const router = Router()

// Saldo RunningHub dalam RUPIAH (sama seperti ARKX PSbot). Member top up → relay
// memasang token master dari pool operator dan memotong saldo per generate.
// Harga per model (action), default Rp 2.500/generate — bisa diedit admin
// di Harga Token & Wallet (shared/pricing.ts + app_settings).
router.get('/balance', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    let row = db.prepare('SELECT balance FROM runninghub_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
    if (!row) {
      db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 0)').run(walletUserId)
      row = { balance: 0 }
    }
    const kunciServer = keyEligibility('runninghub', walletUserId)
    res.json({
      balance: row.balance,
      presets: RUNNINGHUB_TOPUP_PRESETS,
      min_topup: RUNNINGHUB_MIN_TOPUP,
      max_topup: RUNNINGHUB_TOPUP_MAX,
      charge: providerUnitCharge('runninghub'),
      server_key: { available: kunciServer.ok, reason: kunciServer.reason },
    })
  } catch (error) {
    console.error('Get runninghub balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Top up RunningHub DITUTUP SEMENTARA (provider KOID/mati, keputusan James
// 2026-12-05). Sengaja 410 Gone, bukan 404: klien lama langsung tahu alurnya
// ditutup dan diarahkan ke Kie AI. Saldo yang sudah ada, riwayat top up,
// /deduct, /refund, dan migrasi ke Kie AI TIDAK disentuh — hanya pengajuan
// top up BARU yang ditolak. Top up lama yang masih pending tetap bisa
// auto-approve lewat QRIS_TABLES (runninghub_topup tetap terdaftar di sana).
router.post('/topup', authenticateToken, (_req: AuthRequest, res: Response) => {
  return res.status(410).json({
    error:
      'Top up RunningHub dihentikan sementara — provider RunningHub sudah tidak aktif (KOID). ' +
      'Saldo RunningHub kamu yang lama dimigrasi ke Kie AI; top up Kie AI di /topup/kie.',
  })
})

router.get('/topups/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const topups = db.prepare('SELECT * FROM runninghub_topup WHERE user_id = ? ORDER BY created_at DESC').all(userId)
    res.json({ topups })
  } catch (error) {
    console.error('List my runninghub topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/deduct', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    const { model, quantity, batch_id } = req.body
    const units = Math.max(1, Math.min(50, Number(quantity) || 1))

    // Admin pemilik pool: tidak dipotong (relay juga melewati tiket untuk admin).
    // Usage tetap dicatat dengan cost 0 supaya jejak generate konsisten.
    const admin = isAdminUser(walletUserId)
    const cost = admin ? 0 : providerUnitCharge('runninghub', model) * units

    let row = db.prepare('SELECT balance FROM runninghub_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
    if (!row) {
      db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 0)').run(walletUserId)
      row = { balance: 0 }
    }

    if (!admin && row.balance < cost) {
      return res.status(400).json({ error: 'Saldo RunningHub tidak cukup', balance: row.balance, required: cost })
    }

    if (cost > 0) {
      db.prepare('UPDATE runninghub_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(cost, walletUserId)
    }
    const insert = db.prepare('INSERT INTO runninghub_usage (user_id, model, cost, units, batch_id, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(walletUserId, model || '', cost, units, batch_id || '', 'used')

    const updated = db.prepare('SELECT balance FROM runninghub_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({ balance: updated.balance, deducted: cost, usage_id: Number(insert.lastInsertRowid) })
  } catch (error) {
    console.error('Runninghub deduct error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/refund', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    const { batch_id, model, usage_id } = req.body

    let usage
    if (usage_id) {
      usage = db.prepare("SELECT * FROM runninghub_usage WHERE id = ? AND user_id = ? AND status = 'used'")
        .get(Number(usage_id), walletUserId) as { id: number; cost: number } | undefined
    } else if (batch_id) {
      usage = db.prepare("SELECT * FROM runninghub_usage WHERE user_id = ? AND batch_id = ? AND status = 'used'")
        .get(walletUserId, batch_id) as { id: number; cost: number } | undefined
    } else if (model) {
      usage = db.prepare("SELECT * FROM runninghub_usage WHERE user_id = ? AND model = ? AND status = 'used' ORDER BY id DESC LIMIT 1")
        .get(walletUserId, model) as { id: number; cost: number } | undefined
    }

    if (!usage) return res.status(404).json({ error: 'Usage not found' })

    // P0-10: tolak refund klien bila job sudah dibuat upstream (bukti tiket
    // relay). Refund tetap boleh untuk job yang tidak pernah dibuat / gagal
    // sebelum submit — jalur resume & catch error frontend mengandalkan ini.
    const gate = canClientRefund('runninghub', usage.id)
    if (gate.ok === false) {
      logPaymentVerify({ source: 'runninghub-wallet', refTable: 'runninghub_usage', refId: usage.id, amount: usage.cost, action: 'client_refund_denied', detail: gate.error })
      return res.status(409).json({ error: gate.error })
    }

    // Conditional update: dua panggilan bersamaan hanya satu yang berhasil
    // mengkredit (pola ARKX Drghi).
    // Status + kredit + penanda refund_credited_at SATU transaksi:
    // crash di antaranya tidak meninggalkan usage refunded tanpa saldo
    // (rekonsiliasi autoRefundUsage membaca penanda itu).
    const refunded = db.transaction(() => {
      const changed = db.prepare("UPDATE runninghub_usage SET status = 'refunded', refund_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'used'").run(usage.id)
      if (changed.changes === 0) return false
      if (usage.cost > 0) {
        db.prepare('UPDATE runninghub_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(usage.cost, walletUserId)
      }
      return true
    })()
    if (!refunded) return res.status(404).json({ error: 'Usage not found' })
    logPaymentVerify({ source: 'runninghub-wallet', refTable: 'runninghub_usage', refId: usage.id, amount: usage.cost, action: 'client_refund' })

    const updated = db.prepare('SELECT balance FROM runninghub_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({ balance: updated.balance, refunded: usage.cost })
  } catch (error) {
    console.error('Runninghub refund error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router