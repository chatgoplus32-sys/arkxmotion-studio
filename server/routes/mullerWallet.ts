import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import {
  MULLER_MIN_TOPUP,
  MULLER_TOPUP_MAX,
  MULLER_TOPUP_PRESETS,
} from '../../shared/pricing.js'
import { hargaMuller } from '../lib/mullerPricing.js'
import { keyEligibility, isAdminUser } from '../lib/providerMasterKey.js'
import { logPaymentVerify, nextUniqueCode } from '../lib/qrisPayment.js'
import { canClientRefund } from '../lib/refundGuard.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { catatReservasiPromo, promoResponse, siapkanPromoTopup } from '../lib/promoTopup.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { ambilScriptMuller, layananScriptMuller, lepasTiketScriptMuller, tandaiScriptMuller } from '../lib/mullerScripts.js'
import { ikatMediaTiketMuller } from '../lib/mullerMediaBinding.js'

const router = Router()

function ensureBalance(userId: number): number {
  db.prepare('INSERT OR IGNORE INTO muller_balance (user_id, balance) VALUES (?, 0)').run(userId)
  const row = db.prepare('SELECT balance FROM muller_balance WHERE user_id = ?').get(userId) as { balance: number }
  return row.balance
}

router.get('/balance', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)
    const balance = ensureBalance(walletUserId)
    const kunciServer = keyEligibility('muller', walletUserId)
    res.json({
      balance,
      presets: MULLER_TOPUP_PRESETS,
      min_topup: MULLER_MIN_TOPUP,
      max_topup: MULLER_TOPUP_MAX,
      server_key: { available: kunciServer.ok, reason: kunciServer.reason },
    })
  } catch (error) {
    console.error('Get muller balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/topup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const { amount, proof_note } = req.body
    const topupAmount = Math.round(Number(amount))
    if (!Number.isInteger(topupAmount) || topupAmount < MULLER_MIN_TOPUP) {
      return res.status(400).json({ error: `Minimal topup Rp ${MULLER_MIN_TOPUP.toLocaleString('id-ID')}` })
    }
    if (topupAmount > MULLER_TOPUP_MAX) {
      return res.status(400).json({ error: `Maksimal topup Rp ${MULLER_TOPUP_MAX.toLocaleString('id-ID')}` })
    }
    const walletUserId = walletUserIdFor(userId)
    const promo = siapkanPromoTopup(req.body?.promo_code, walletUserId, 'muller', topupAmount)
    if ('error' in promo) return res.status(promo.status).json({ error: promo.error })
    const { unique_code, amount_total } = nextUniqueCode(promo.payBase)
    const refId = db.transaction(() => {
      const result = db.prepare(
      'INSERT INTO muller_topup (user_id, amount, unique_code, amount_total, proof_note, status) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(walletUserId, topupAmount, unique_code, amount_total, proof_note || '', 'pending')
    const id = Number(result.lastInsertRowid)
      if (promo.hitung) catatReservasiPromo(promo.hitung, walletUserId, id)
      return id
    })()
    const velianpay = await createVelianpayPayment({
      refTable: 'muller_topup',
      refId,
      userId: walletUserId,
      baseAmount: promo.payBase,
      description: `Top up ARKX Muller — user #${userId}`,
    })
    const topup = db.prepare('SELECT * FROM muller_topup WHERE id = ?').get(refId)
    res.status(201).json({ topup, velianpay, promo: promoResponse(promo.hitung), message: 'Topup diajukan — bayar QRIS, saldo masuk otomatis saat lunas' })
  } catch (error) {
    console.error('ARKX Muller topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/topups/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const topups = db.prepare('SELECT * FROM muller_topup WHERE user_id = ? ORDER BY created_at DESC').all(walletUserIdFor(userId))
    res.json({ topups })
  } catch (error) {
    console.error('List my muller topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/deduct', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)
    const model = String(req.body?.model || '').trim().slice(0, 80)
    if (!model) return res.status(400).json({ error: 'Model ARKX Muller wajib diisi' })
    const units = 1
    const riset = req.body?.research === true
    // Video Faceless / Motion Grafis: potongan terikat draft naskah. Harga
    // diambil dari price draft yang dicatat relay saat naskah ditulis —
    // BUKAN angka dari klien — dan tiketnya hanya bisa dipakai approve
    // draft itu (dicek relay). Model diisi server, bukan klien.
    const scriptService = layananScriptMuller(req.body?.script_service)
    const scriptId = String(req.body?.script_id || '').trim()
    const script = scriptService && scriptId ? ambilScriptMuller(scriptService, scriptId) : undefined
    if (req.body?.script_service !== undefined || req.body?.script_id !== undefined) {
      if (!scriptService || !script || script.user_id !== walletUserId) {
        return res.status(404).json({ error: 'Naskah tidak ditemukan' })
      }
      if (['processing', 'completed'].includes(script.status)) {
        return res.status(409).json({ error: 'Naskah ini sudah disetujui' })
      }
      if (script.price <= 0) {
        return res.status(400).json({ error: 'Harga naskah belum terbaca dari Muller — buat naskah ulang' })
      }
      if (script.usage_id != null) {
        // Idempoten: deduct ulang draft yang sama (mis. jaringan putus)
        // mengembalikan tiket yang sama, tidak memotong dua kali.
        const lama = db.prepare("SELECT id, cost FROM muller_usage WHERE id = ? AND user_id = ? AND status = 'used'")
          .get(script.usage_id, walletUserId) as { id: number; cost: number } | undefined
        // Admin: tiket lama cost 0 (tanpa potongan) juga idempoten — tanpa ini
        // deduct ulang admin selalu kena 409 "harga berubah" dan approve macet.
        if (lama && (lama.cost === script.price || (isAdminUser(userId) && lama.cost === 0))) {
          return res.json({ balance: ensureBalance(walletUserId), deducted: lama.cost, usage_id: lama.id, admin: isAdminUser(userId), estimate: false, label: '' })
        }
        if (lama) return res.status(409).json({ error: 'Harga naskah berubah sesudah saldo dipotong — hubungi admin' })
        tandaiScriptMuller(scriptService, scriptId, { usageId: null })
      }
    }
    // Admin memakai akun server tanpa potongan (sama seperti provider lain).
    const admin = isAdminUser(userId)
    let cost = 0
    let estimate = false
    let labelHarga = ''
    let detikTagih: number | undefined
    let mediaUrlTagih: string | undefined
    if (!admin && script) {
      cost = script.price
    } else if (!admin && riset) {
      // Riset TikTok Shop: 300 Kredit per ambil data (video bisa >1 ambil —
      // halaman mengirim kelipatan 300 dari field cost jawaban upstream).
      const amt = Number(req.body?.amount)
      cost = Number.isInteger(amt) && amt >= 300 && amt <= 30000 && amt % 300 === 0 ? amt : 300
    } else if (!admin) {
      // Model per_second: klien mengirim mediaUrl (media yang sudah
      // diunggah ke CDN) dan server mengukur durasinya sendiri sebelum
      // memotong saldo. mediaSeconds dari klien TIDAK diteruskan — angka
      // itu bisa dikecilkan untuk undercharge (lihat mullerPricing.ts).
      mediaUrlTagih = typeof req.body?.mediaUrl === 'string' ? req.body.mediaUrl.trim().slice(0, 2048) : undefined
      const harga = await hargaMuller({
        model,
        mode: req.body?.mode ? String(req.body.mode) : undefined,
        duration: Number(req.body?.duration) || undefined,
        resolution: req.body?.resolution ? String(req.body.resolution) : undefined,
        mediaUrl: mediaUrlTagih,
      })
      if (!harga.ok) return res.status(400).json({ error: 'error' in harga ? harga.error : 'Harga model tidak terbaca' })
      cost = harga.price * units
      detikTagih = harga.mediaSeconds
      // Harga estimate (±) hanya ditahan: kelebihan biaya akhir kembali ke
      // wallet ini saat task selesai, kekurangan ditanggung operator
      // (kebijakan owner 2026-12-18, lihat mullerSettle.ts).
      estimate = harga.estimate
      labelHarga = harga.label
    }
    ensureBalance(walletUserId)
    // Potong saldo + usage + binding media satu transaksi: tidak ada tiket
    // berbayar tanpa binding (celah submit media lebih panjang dari yang
    // dibayar), dan kegagalan tulis binding tidak meninggalkan potongan
    // tanpa tiket. Binding hanya untuk order /tasks — tiket riset/draft
    // memang tidak boleh dipakai submit /tasks (dicek relay).
    const hasilPotong = db.transaction((): { ok: true; usageId: number } | { ok: false } => {
      if (!admin) {
        const deducted = db.prepare(
          'UPDATE muller_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance >= ?',
        ).run(cost, walletUserId, cost)
        if (deducted.changes === 0) return { ok: false }
      }
      const insert = db.prepare(
        'INSERT INTO muller_usage (user_id, model, cost, units, batch_id, status) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(walletUserId, scriptService ? `muller-${scriptService}` : model, cost, units, String(req.body?.batch_id || ''), 'used')
      const usageId = Number(insert.lastInsertRowid)
      if (!admin && !script && !riset) {
        ikatMediaTiketMuller({
          usageId,
          userId: walletUserId,
          model,
          // Hanya per_second yang terikat mediaUrl persis yang diukur
          // server; model flat cukup terikat modelnya.
          mediaUrl: detikTagih != null ? mediaUrlTagih : undefined,
          mediaSeconds: detikTagih,
          mode: req.body?.mode ? String(req.body.mode) : undefined,
          duration: Number(req.body?.duration) || undefined,
          resolution: req.body?.resolution ? String(req.body.resolution) : undefined,
        })
      }
      if (scriptService && scriptId) {
        tandaiScriptMuller(scriptService, scriptId, { usageId })
      }
      return { ok: true, usageId }
    })()
    if (!hasilPotong.ok) {
      const balance = ensureBalance(walletUserId)
      return res.status(400).json({ error: 'Saldo ARKX Muller tidak cukup', balance, required: cost })
    }
    res.json({ balance: ensureBalance(walletUserId), deducted: cost, usage_id: hasilPotong.usageId, admin, estimate, label: labelHarga, ...(detikTagih != null ? { media_seconds: detikTagih } : {}) })
  } catch (error) {
    console.error('ARKX Muller deduct error:', error)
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
      usage = db.prepare("SELECT * FROM muller_usage WHERE id = ? AND user_id = ? AND status = 'used'")
        .get(usageId, walletUserId) as { id: number; cost: number } | undefined
    } else if (batchId) {
      usage = db.prepare("SELECT * FROM muller_usage WHERE user_id = ? AND batch_id = ? AND status = 'used'")
        .get(walletUserId, batchId) as { id: number; cost: number } | undefined
    } else if (model) {
      usage = db.prepare("SELECT * FROM muller_usage WHERE user_id = ? AND model = ? AND status = 'used' ORDER BY id DESC LIMIT 1")
        .get(walletUserId, model) as { id: number; cost: number } | undefined
    }
    if (!usage) return res.status(404).json({ error: 'Usage not found' })
    // P0-10: tolak refund klien bila job sudah dibuat upstream (bukti tiket
    // relay). Refund tetap boleh untuk job yang tidak pernah dibuat / gagal
    // sebelum submit — jalur resume & catch error frontend mengandalkan ini.
    const gate = canClientRefund('muller', usage.id)
    if (gate.ok === false) {
      logPaymentVerify({ source: 'muller-wallet', refTable: 'muller_usage', refId: usage.id, amount: usage.cost, action: 'client_refund_denied', detail: gate.error })
      return res.status(409).json({ error: gate.error })
    }
    // Conditional update makes refund idempotent under concurrent calls.
    // Status + kredit + penanda refund_credited_at SATU transaksi:
    // crash di antaranya tidak meninggalkan usage refunded tanpa saldo
    // (rekonsiliasi autoRefundUsage membaca penanda itu).
    const refunded = db.transaction(() => {
      const changed = db.prepare("UPDATE muller_usage SET status = 'refunded', refund_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'used'").run(usage.id)
      if (changed.changes === 0) return false
      ensureBalance(walletUserId)
      db.prepare('UPDATE muller_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?')
        .run(usage.cost, walletUserId)
      return true
    })()
    if (!refunded) return res.status(404).json({ error: 'Usage not found' })
    lepasTiketScriptMuller(usage.id)
    logPaymentVerify({ source: 'muller-wallet', refTable: 'muller_usage', refId: usage.id, amount: usage.cost, action: 'client_refund' })
    res.json({ balance: ensureBalance(walletUserId), refunded: usage.cost })
  } catch (error) {
    console.error('ARKX Muller refund error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
