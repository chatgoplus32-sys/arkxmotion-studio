import { Router, Response, raw } from 'express'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import {
  AffiliateError,
  AFFILIATE_RATE,
  getAffiliateOverview,
  requestWithdrawal,
  ajukanWithdrawal,
  listAdminWithdrawals,
  processWithdrawal,
  getAffiliateBalances,
  ensureAffiliateAccount,
  tulisAuditAffiliate,
  creditRecurringCommission,
  reverseRecurringCommission,
  getAffiliateCommissionStats,
  listRecurringCommissions,
  getAffiliateRedeemOptions,
  listAffiliatePackagePurchases,
  redeemAffiliateBalance,
} from '../lib/affiliate.js'
import { getLicenseFee } from '../lib/license.js'
import db from '../db.js'

const router = Router()

/** Ringkasan afiliasi milik member yang login. */
router.get('/me', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    // Presentasi komisi join mengikuti harga lisensi yang berlaku sekarang
    // (join member baru = lisensi pertama), bukan fee join lama.
    const baseAmount = getLicenseFee()
    res.json({
      ...getAffiliateOverview(req.user!.id),
      stats: getAffiliateCommissionStats(req.user!.id),
      balances: getAffiliateBalances(req.user!.id),
      transactions: listRecurringCommissions({ affiliateUserId: req.user!.id, limit: 100 }),
      redeemOptions: getAffiliateRedeemOptions(),
      packagePurchases: listAffiliatePackagePurchases(req.user!.id),
      joinCommission: {
        rate: AFFILIATE_RATE,
        baseAmount,
        amount: Math.round((baseAmount * AFFILIATE_RATE) / 100),
      },
    })
  } catch (error) {
    console.error('Affiliate me error:', error)
    res.status(500).json({ error: 'Gagal memuat data afiliasi' })
  }
})

/** Ajukan pencairan saldo afiliasi (diproses manual oleh admin). */
router.post('/withdraw', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const id = ajukanWithdrawal(req.user!.id, {
      amount: Number(req.body?.amount),
      bankName: String(req.body?.bankName ?? ''),
      accountNumber: String(req.body?.accountNumber ?? ''),
      accountHolder: String(req.body?.accountHolder ?? ''),
      note: String(req.body?.note ?? ''),
    }, String(req.body?.destination ?? ''))
    res.status(201).json({ ok: true, id, balances: getAffiliateBalances(req.user!.id) })
  } catch (error) {
    if (error instanceof AffiliateError) return res.status(400).json({ error: error.message })
    console.error('Affiliate withdraw error:', error)
    res.status(500).json({ error: 'Gagal mengajukan pencairan' })
  }
})

/** Ajukan beli paket/saldo dari saldo komisi — approval manual admin di approval top up. */
router.post('/redeem', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const hasil = redeemAffiliateBalance(req.user!.id, {
      kind: String(req.body?.kind || '') as 'balance' | 'unlimited' | 'premium',
      slug: String(req.body?.slug || ''),
      amount: Number(req.body?.amount),
      idempotencyKey: String(req.body?.idempotencyKey || ''),
    })
    res.status(hasil.idempoten ? 200 : 201).json({
      ok: true,
      purchase: hasil,
      balances: getAffiliateBalances(req.user!.id),
      packagePurchases: listAffiliatePackagePurchases(req.user!.id),
    })
  } catch (error) {
    if (error instanceof AffiliateError) return res.status(400).json({ error: error.message })
    console.error('Affiliate redeem error:', error)
    res.status(500).json({ error: 'Gagal mengajukan beli paket dari saldo komisi' })
  }
})

/** Daftar pengajuan pencairan — admin. */
router.get('/admin/withdrawals', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    res.json({ items: listAdminWithdrawals(String(req.query.status ?? '')) })
  } catch (error) {
    console.error('Affiliate admin list error:', error)
    res.status(500).json({ error: 'Gagal memuat pengajuan' })
  }
})

/** Tandai pencairan lunas / tolak (saldo dikembalikan) — admin. */
router.post('/admin/withdrawals/:id/:action', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const action = String(req.params.action)
    if (!['approved', 'processing', 'paid', 'rejected'].includes(action)) {
      return res.status(400).json({ error: 'Aksi tidak dikenal' })
    }
    const userId = processWithdrawal(
      Number(req.params.id),
      action as 'approved' | 'processing' | 'paid' | 'rejected',
      String(req.body?.admin_note ?? req.body?.adminNote ?? ''),
      String(req.body?.proofUrl ?? ''),
    )
    res.json({ ok: true, userId })
  } catch (error) {
    if (error instanceof AffiliateError) return res.status(400).json({ error: error.message })
    console.error('Affiliate admin process error:', error)
    res.status(500).json({ error: 'Gagal memproses pengajuan' })
  }
})

/** Ringkasan seluruh affiliate + transaksi komisi — admin. */
router.get('/admin/overview', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const affiliates = db.prepare(
      `SELECT u.id AS userId, u.name, u.email, u.referral_code AS referralCode,
              a.balance, a.total_earned AS totalEarned, a.total_withdrawn AS totalWithdrawn,
              COALESCE(a.status,'active') AS status,
              (SELECT COUNT(*) FROM users r WHERE r.referred_by = u.id) AS totalReferrals,
              (SELECT COALESCE(SUM(gross_amount),0) FROM affiliate_transaction_commissions c
                 WHERE c.affiliate_user_id = u.id AND c.status IN ('available','withdrawn')) AS referralOmzet,
              (SELECT COALESCE(SUM(amount),0) FROM affiliate_transaction_commissions c
                 WHERE c.affiliate_user_id = u.id AND c.status IN ('available','withdrawn')) AS recurringCommission
         FROM affiliate_accounts a JOIN users u ON u.id = a.user_id
        ORDER BY a.total_earned DESC`,
    ).all()
    const totals = db.prepare(
      `SELECT COUNT(*) AS txCount, COALESCE(SUM(gross_amount),0) AS omzet, COALESCE(SUM(amount),0) AS komisi
         FROM affiliate_transaction_commissions WHERE status IN ('available','withdrawn')`,
    ).get()
    res.json({
      affiliates,
      totals,
      transactions: listRecurringCommissions({ limit: 200 }),
      ledger: db.prepare(
        `SELECT l.id, l.affiliate_user_id AS affiliateUserId, u.name AS affiliateName,
                l.category, l.action, l.delta, l.balance_after AS balanceAfter,
                l.ref_table AS refTable, l.ref_id AS refId, l.actor, l.detail, l.created_at AS createdAt
           FROM affiliate_balance_ledger l JOIN users u ON u.id = l.affiliate_user_id
          ORDER BY l.id DESC LIMIT 100`,
      ).all(),
      audit: db.prepare(
        `SELECT l.id, l.affiliate_user_id AS affiliateUserId, u.name AS affiliateName,
                l.action, l.amount_delta AS amountDelta, l.balance_after AS balanceAfter,
                l.ref_table AS refTable, l.ref_id AS refId, l.actor, l.detail, l.created_at AS createdAt
           FROM affiliate_audit_log l JOIN users u ON u.id = l.affiliate_user_id
          ORDER BY l.id DESC LIMIT 100`,
      ).all(),
      rate: AFFILIATE_RATE,
    })
  } catch (error) {
    console.error('Affiliate admin overview error:', error)
    res.status(500).json({ error: 'Gagal memuat ringkasan affiliate' })
  }
})

/** Aktifkan / nonaktifkan akun affiliate — admin. */
router.patch('/admin/affiliates/:id/status', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  const status = String(req.body?.status || '')
  if (!Number.isInteger(id) || id <= 0 || !['active', 'disabled'].includes(status)) {
    return res.status(400).json({ error: 'Status tidak valid' })
  }
  ensureAffiliateAccount(id)
  db.prepare("UPDATE affiliate_accounts SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?").run(status, id)
  const after = db.prepare('SELECT balance FROM affiliate_accounts WHERE user_id = ?').get(id) as { balance: number }
  tulisAuditAffiliate(id, status === 'active' ? 'enable' : 'disable', 0, after.balance, 'affiliate_accounts', id, 'admin', `Affiliate ${status} oleh admin`)
  res.json({ ok: true, status })
})

/** Koreksi manual saldo komisi + audit log — admin saja. */
router.post('/admin/commission/adjust', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const userId = Number(req.body?.userId)
  const delta = Math.round(Number(req.body?.delta) || 0)
  const alasan = String(req.body?.reason || '').trim().slice(0, 200)
  if (!Number.isInteger(userId) || userId <= 0 || !delta || alasan.length < 5) {
    return res.status(400).json({ error: 'userId, delta (bukan 0), dan alasan (min 5 karakter) wajib diisi' })
  }
  ensureAffiliateAccount(userId)
  const after = db.transaction(() => {
    db.prepare(
      `UPDATE affiliate_accounts
          SET balance = MAX(0, balance + ?),
              total_earned = CASE WHEN ? > 0 THEN total_earned + ? ELSE total_earned END,
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
    ).run(delta, delta, delta, userId)
    const row = db.prepare('SELECT balance FROM affiliate_accounts WHERE user_id = ?').get(userId) as { balance: number }
    tulisAuditAffiliate(userId, 'admin_adjust', delta, row.balance, 'manual_adjust', 0, 'admin', alasan)
    return row.balance
  })()
  res.json({ ok: true, balance: after })
})

/** Reversal komisi bila transaksi dibatalkan/refund setelah berhasil — admin. */
router.post('/admin/commission/reverse', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const txKey = String(req.body?.txKey || '').trim()
  if (!txKey) return res.status(400).json({ error: 'txKey wajib diisi' })
  const reversed = db.transaction(() => reverseRecurringCommission(txKey, 'admin', String(req.body?.reason || '').slice(0, 200)))()
  res.json({ ok: true, reversed })
})
/** Unggah bukti transfer manual (gambar) untuk pengajuan withdrawal — admin. */
router.post('/admin/withdrawals/:id/proof', authenticateToken, requireAdmin, raw({ type: () => true, limit: '12mb' }), async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID tidak valid' })
    const row = db.prepare('SELECT id, status FROM affiliate_withdrawals WHERE id = ?').get(id) as { id: number; status: string } | undefined
    if (!row) return res.status(404).json({ error: 'Pengajuan tidak ditemukan' })
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'File bukti kosong' })
    const head = req.body.subarray(0, 12)
    const mime = head[0] === 0x89 && head[1] === 0x50 ? 'image/png'
      : head[0] === 0xff && head[1] === 0xd8 ? 'image/jpeg'
      : head.length >= 12 && head.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : ''
    if (!mime) return res.status(400).json({ error: 'Bukti transfer harus JPG / PNG / WEBP' })
    const { storeMedia } = await import('../lib/mediaStorage.js')
    const stored = await storeMedia(req.body, { ext: mime.split('/')[1], mimeType: mime, prefix: 'affiliate-proof' })
    const url = stored.cdnUrl || ''
    db.prepare('UPDATE affiliate_withdrawals SET proof_url = ? WHERE id = ?').run(url, id)
    res.json({ ok: true, proofUrl: url })
  } catch (error) {
    console.error('Affiliate proof upload error:', error)
    res.status(500).json({ error: 'Gagal mengunggah bukti transfer' })
  }
})

export default router
