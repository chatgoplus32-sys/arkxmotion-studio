import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import {
  KIE_MIN_TOPUP,
  KIE_TOPUP_MAX,
  KIE_TOPUP_PRESETS,
} from '../../shared/pricing.js'
import { getProviderPricing, providerUnitCharge } from '../lib/providerPricing.js'
import { isAdminUser, keyEligibility } from '../lib/providerMasterKey.js'
import { logPaymentVerify, nextUniqueCode } from '../lib/qrisPayment.js'
import { canClientRefund } from '../lib/refundGuard.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { catatReservasiPromo, promoResponse, siapkanPromoTopup } from '../lib/promoTopup.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { getKieMigrationPreview, KIE_MIGRATE_ALL_BATCH, listKieMigrations, migrateAllRunningHubToKie, migrateRunningHubToKie } from '../lib/kieMigration.js'

const router = Router()

// Saldo Kie AI dalam RUPIAH (sama seperti RunningHub/ARKX PSbot). Member top up →
// relay memasang token master Kie dari pool operator dan memotong saldo per
// generate Motion Control. Harga per model, default Rp 1.500/generate — bisa
// diedit admin di Harga Token & Wallet (shared/pricing.ts + app_settings).
// HARGA Rp 1.500 DIKONFIRMASI JAMES 2026-12-04 untuk semua model Motion Control Kie.
router.get('/balance', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    let row = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
    if (!row) {
      db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 0)').run(walletUserId)
      row = { balance: 0 }
    }
    const kunciServer = keyEligibility('kie', walletUserId)
    res.json({
      balance: row.balance,
      presets: KIE_TOPUP_PRESETS,
      min_topup: KIE_MIN_TOPUP,
      max_topup: KIE_TOPUP_MAX,
      charge: providerUnitCharge('kie'),
      // Harga efektif per model (override admin sudah diterapkan) — dipakai
      // halaman Edit Image supaya tarif yang tampil & cek saldo mengikuti
      // model Seedream yang dipilih, bukan tarif default.
      models: getProviderPricing('kie').catalog,
      server_key: { available: kunciServer.ok, reason: kunciServer.reason },
    })
  } catch (error) {
    console.error('Get kie balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/topup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const { amount, proof_note } = req.body
    const topupAmount = Math.round(Number(amount))
    if (!Number.isInteger(topupAmount) || topupAmount < KIE_MIN_TOPUP) {
      return res.status(400).json({ error: `Minimal topup Rp ${KIE_MIN_TOPUP.toLocaleString('id-ID')}` })
    }
    if (topupAmount > KIE_TOPUP_MAX) {
      return res.status(400).json({ error: `Maksimal topup Rp ${KIE_TOPUP_MAX.toLocaleString('id-ID')}` })
    }

    const promo = siapkanPromoTopup(req.body?.promo_code, userId, 'kie', topupAmount)
    if ('error' in promo) return res.status(promo.status).json({ error: promo.error })
    const { unique_code, amount_total } = nextUniqueCode(promo.payBase)
    const refId = db.transaction(() => {
      const result = db.prepare(
      'INSERT INTO kie_topup (user_id, amount, unique_code, amount_total, proof_note, status) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, topupAmount, unique_code, amount_total, proof_note || '', 'pending')
    const id = Number(result.lastInsertRowid)
      if (promo.hitung) catatReservasiPromo(promo.hitung, userId, id)
      return id
    })()

    const velianpay = await createVelianpayPayment({
      refTable: 'kie_topup',
      refId,
      userId,
      baseAmount: promo.payBase,
      description: `Top up Kie AI — user #${userId}`,
    })

    const topup = db.prepare('SELECT * FROM kie_topup WHERE id = ?').get(refId)
    res.status(201).json({ topup, velianpay, promo: promoResponse(promo.hitung), message: 'Topup request submitted, waiting payment verification' })
  } catch (error) {
    console.error('Kie topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/topups/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const topups = db.prepare('SELECT * FROM kie_topup WHERE user_id = ? ORDER BY created_at DESC').all(userId)
    res.json({ topups })
  } catch (error) {
    console.error('List my kie topups error:', error)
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
    const cost = admin ? 0 : providerUnitCharge('kie', model) * units

    let row = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(walletUserId) as { balance: number } | undefined
    if (!row) {
      db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 0)').run(walletUserId)
      row = { balance: 0 }
    }

    if (!admin && row.balance < cost) {
      return res.status(400).json({ error: 'Saldo Kie AI tidak cukup', balance: row.balance, required: cost })
    }

    if (cost > 0) {
      db.prepare('UPDATE kie_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(cost, walletUserId)
    }
    const insert = db.prepare('INSERT INTO kie_usage (user_id, model, cost, units, batch_id, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(walletUserId, model || '', cost, units, batch_id || '', 'used')

    const updated = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({ balance: updated.balance, deducted: cost, usage_id: Number(insert.lastInsertRowid) })
  } catch (error) {
    console.error('Kie deduct error:', error)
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
      usage = db.prepare("SELECT * FROM kie_usage WHERE id = ? AND user_id = ? AND status = 'used'")
        .get(Number(usage_id), walletUserId) as { id: number; cost: number } | undefined
    } else if (batch_id) {
      usage = db.prepare("SELECT * FROM kie_usage WHERE user_id = ? AND batch_id = ? AND status = 'used'")
        .get(walletUserId, batch_id) as { id: number; cost: number } | undefined
    } else if (model) {
      usage = db.prepare("SELECT * FROM kie_usage WHERE user_id = ? AND model = ? AND status = 'used' ORDER BY id DESC LIMIT 1")
        .get(walletUserId, model) as { id: number; cost: number } | undefined
    }

    if (!usage) return res.status(404).json({ error: 'Usage not found' })

    // P0-10: tolak refund klien bila job sudah dibuat upstream (bukti tiket
    // relay). Refund tetap boleh untuk job yang tidak pernah dibuat / gagal
    // sebelum submit — jalur resume & catch error frontend mengandalkan ini.
    const gate = canClientRefund('kie', usage.id)
    if (gate.ok === false) {
      logPaymentVerify({ source: 'kie-wallet', refTable: 'kie_usage', refId: usage.id, amount: usage.cost, action: 'client_refund_denied', detail: gate.error })
      return res.status(409).json({ error: gate.error })
    }

    // Conditional update: dua panggilan bersamaan hanya satu yang berhasil
    // mengkredit (pola ARKX Drghi).
    // Status + kredit + penanda refund_credited_at SATU transaksi:
    // crash di antaranya tidak meninggalkan usage refunded tanpa saldo
    // (rekonsiliasi autoRefundUsage membaca penanda itu).
    const refunded = db.transaction(() => {
      const changed = db.prepare("UPDATE kie_usage SET status = 'refunded', refund_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'used'").run(usage.id)
      if (changed.changes === 0) return false
      if (usage.cost > 0) {
        db.prepare('UPDATE kie_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(usage.cost, walletUserId)
      }
      return true
    })()
    if (!refunded) return res.status(404).json({ error: 'Usage not found' })
    logPaymentVerify({ source: 'kie-wallet', refTable: 'kie_usage', refId: usage.id, amount: usage.cost, action: 'client_refund' })

    const updated = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({ balance: updated.balance, refunded: usage.cost })
  } catch (error) {
    console.error('Kie refund error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Migrasi saldo RunningHub → Kie AI (admin only) ───────────────────────
// JANGAN dijalankan tanpa persetujuan James & tanpa token Kie di pool.
// Satu user hanya bisa dimigrasi sekali (idempotent, lihat kieMigration.ts).
// Body: { user_id } atau { user_ids: [...] } (maks 100 per panggilan).
router.post('/migrate', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const adminId = req.user?.id ?? null
    const note = String(req.body?.note || '').trim().slice(0, 300)
    const ids: unknown[] = Array.isArray(req.body?.user_ids)
      ? req.body.user_ids
      : req.body?.user_id != null
        ? [req.body.user_id]
        : []
    if (ids.length === 0) return res.status(400).json({ error: 'user_id wajib diisi' })
    if (ids.length > 100) return res.status(400).json({ error: 'Maksimal 100 member per panggilan migrasi' })

    const results: Array<ReturnType<typeof migrateRunningHubToKie> | { userId: number; error: string }> = []
    for (const raw of ids) {
      const uid = Number(raw)
      if (!Number.isInteger(uid) || uid <= 0) {
        results.push({ userId: uid, error: 'Member tidak valid' })
        continue
      }
      const user = db.prepare('SELECT id FROM users WHERE id = ?').get(uid) as { id: number } | undefined
      if (!user) {
        results.push({ userId: uid, error: 'Member tidak ditemukan' })
        continue
      }
      try {
        results.push(migrateRunningHubToKie(uid, adminId, note))
      } catch (err: any) {
        results.push({ userId: uid, error: err?.message || 'Migrasi gagal' })
      }
    }
    console.log(`[kie-migrate] admin #${adminId} migrasi ${results.length} member:`, JSON.stringify(results))
    res.json({ ok: true, results })
  } catch (error) {
    console.error('Kie migrate error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Pratinjau + migrasi semua (admin only) ──────────────────────────────
// Preview dipakai tombol "Migrasi Semua" di AdminTopup (tab Kie) supaya
// admin melihat angka sebelum menekan tombol. Migrate-all memproses maks
// 100 member per panggilan dan melaporkan sisa — UI mengulang sampai
// hasMore false, jadi satu request tidak pernah menggantung lama.
router.get('/migrate-preview', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    res.json({ ok: true, preview: getKieMigrationPreview() })
  } catch (error) {
    console.error('Kie migrate preview error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/migrate-all', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const adminId = req.user?.id ?? null
    const note = String(req.body?.note || '').trim().slice(0, 300)
    const limit = Number(req.body?.limit) || KIE_MIGRATE_ALL_BATCH
    const summary = migrateAllRunningHubToKie(adminId, note, limit)
    console.log(`[kie-migrate-all] admin #${adminId} batch:`, JSON.stringify(summary))
    res.json({ ok: true, ...summary })
  } catch (error) {
    console.error('Kie migrate-all error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/migrations', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const limit = Number(req.query.limit) || 100
    res.json({ migrations: listKieMigrations(limit) })
  } catch (error) {
    console.error('List kie migrations error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
