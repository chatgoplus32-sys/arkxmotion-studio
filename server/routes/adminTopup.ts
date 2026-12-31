import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import { activateUnlimitedTopup } from '../lib/unlimitedActivation.js'
import { getNexabotPricing } from './nexabotWallet.js'
import { activateClipperUnlimited, ensureClipperTables } from '../lib/clipperDb.js'
import { arkxApiTopupCredit } from '../lib/arkxApi.js'
import { creditRecurringCommission, findAffiliatePurchaseByTopup, finalizeAffiliatePurchaseApprove, rejectAffiliatePurchaseByTopup, notifyAffiliatePurchaseDecision } from '../lib/affiliate.js'
import { kreditPremiumTopup, premiumCreditExpiry } from '../lib/nexabotPremium.js'
import { batalkanReservasiPromo, redemptionUntukRef, tandaiPromoTerpakai } from '../lib/promoTopup.js'

ensureClipperTables()

const router = Router()

/**
 * Peta tabel wallet per provider. Nama tabel TIDAK pernah diambil mentah dari
 * request — hanya dipilih dari daftar putih ini, jadi tidak ada jalan untuk
 * menyuntik nama tabel lewat parameter `provider`.
 */
const WALLETS = {
  createpulse: { topup: 'createpulse_topup', balance: 'createpulse_balance', credit: 'amount' },
  nexabot: { topup: 'nexabot_topup', balance: 'nexabot_balance', credit: 'amount' },
  // ARKX SV labs: saldo dalam TOKEN — approve menambah `tokens`, bukan `amount` (Rp).
  seavi: { topup: 'seavi_topup', balance: 'seavi_balance', credit: 'tokens' },
  // ARKX PSbot: saldo dalam RUPIAH seperti CreatePulse/ARKX Nxbot (kredit via `amount`).
  posbot: { topup: 'posbot_topup', balance: 'posbot_balance', credit: 'amount' },
  // RunningHub: saldo Rupiah, tarif flat per generate (pool token master operator).
  runninghub: { topup: 'runninghub_topup', balance: 'runninghub_balance', credit: 'amount' },
  // Kie AI: saldo Rupiah, tarif flat per generate Motion Control (pool token master operator).
  kie: { topup: 'kie_topup', balance: 'kie_balance', credit: 'amount' },
  dirghi: { topup: 'dirghi_topup', balance: 'dirghi_balance', credit: 'amount' },
  universeai: { topup: 'universeai_topup', balance: 'universeai_balance', credit: 'amount' },
  sml: { topup: 'sml_topup', balance: 'sml_balance', credit: 'amount' },
  muller: { topup: 'muller_topup', balance: 'muller_balance', credit: 'amount' },
  // ARKX API reseller: saldo Rupiah partner portal.
  arkxapi: { topup: 'arkx_api_topup', balance: 'arkx_api_balance', credit: 'amount' },
  // Clipper: saldo Rupiah untuk potong klip (kind='unlimited' = paket harian).
  clipper: { topup: 'clipper_topup', balance: 'clipper_balance', credit: 'amount' },
} as const
type WalletKey = keyof typeof WALLETS

/**
 * Provider wajib eksplisit dan ada di whitelist. Provider tak dikenal (atau
 * kosong) TIDAK PERNAH jatuh ke CreatePulse — salah ketik provider tidak
 * boleh meng-approve/mengredit wallet yang salah; pemanggil menjawab 400.
 */
function resolveWallet(value: unknown): { key: WalletKey; wallet: (typeof WALLETS)[WalletKey] } | null {
  if (typeof value !== 'string' || !(value in WALLETS)) return null
  const key = value as WalletKey
  return { key, wallet: WALLETS[key] }
}

const UNKNOWN_PROVIDER_ERROR =
  'Provider tidak dikenal — wajib salah satu dari: ' + Object.keys(WALLETS).join(', ') + '.'

router.get('/pending', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const resolved = resolveWallet(req.query.provider)
    if (!resolved) return res.status(400).json({ error: UNKNOWN_PROVIDER_ERROR })
    const w = resolved.wallet
    const topups = w.topup === 'arkx_api_topup'
      ? db.prepare(`
          SELECT t.*, COALESCE(u.email, a.email) AS email,
                 COALESCE(u.name, a.username, p.platform_name) AS user_name
          FROM arkx_api_topup t
          LEFT JOIN users u ON t.user_id = u.id
          LEFT JOIN arkx_api_partner p ON p.id = t.partner_id
          LEFT JOIN arkx_api_account a ON a.id = p.account_id
          WHERE t.status = 'pending'
          ORDER BY t.created_at ASC
        `).all()
      : db.prepare(`
          SELECT t.*, u.email, u.name as user_name
          FROM ${w.topup} t
          JOIN users u ON t.user_id = u.id
          WHERE t.status = 'pending'
          ORDER BY t.created_at ASC
        `).all()
    res.json({ topups, provider: resolved.key })
  } catch (error) {
    console.error('List pending topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/all', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const resolved = resolveWallet(req.query.provider)
    if (!resolved) return res.status(400).json({ error: UNKNOWN_PROVIDER_ERROR })
    const w = resolved.wallet
    const topups = w.topup === 'arkx_api_topup'
      ? db.prepare(`
          SELECT t.*, COALESCE(u.email, a.email) AS email,
                 COALESCE(u.name, a.username, p.platform_name) AS user_name
          FROM arkx_api_topup t
          LEFT JOIN users u ON t.user_id = u.id
          LEFT JOIN arkx_api_partner p ON p.id = t.partner_id
          LEFT JOIN arkx_api_account a ON a.id = p.account_id
          ORDER BY t.created_at DESC
        `).all()
      : db.prepare(`
          SELECT t.*, u.email, u.name as user_name
          FROM ${w.topup} t
          JOIN users u ON t.user_id = u.id
          ORDER BY t.created_at DESC
        `).all()
    res.json({ topups, provider: resolved.key })
  } catch (error) {
    console.error('List all topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.patch('/approve', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const resolved = resolveWallet(req.body?.provider)
    if (!resolved) return res.status(400).json({ error: UNKNOWN_PROVIDER_ERROR })
    const w = resolved.wallet
    const { id, admin_note } = req.body
    if (!id) return res.status(400).json({ error: 'Topup id required' })

    // SATU transaksi untuk seluruh approve: klaim status pending -> approved
    // (update kondisional), kredit saldo, dan ledger (arkxapi) commit atau
    // rollback bersama. Crash/gagal di tengah tidak meninggalkan baris
    // approved tanpa saldo, dan retry tidak bisa mengkredit dua kali karena
    // baris yang sudah approved tidak lagi memenuhi syarat status='pending'.
    type ApproveResult =
      | { kind: 'not_found' }
      | { kind: 'unlimited'; topup: any; isClipper: boolean; act: { name: string; expires_at: string | null; days_left: number }; balance: number }
      | { kind: 'credit'; topup: any; credit: number; balance: number }
      | { kind: 'premium'; topup: any; credits: number; premiumCredits: number; expiresAt: string | null; balance: number }

    const result = db.transaction((): ApproveResult => {
      const topup = db.prepare(`SELECT * FROM ${w.topup} WHERE id = ? AND status = ?`).get(id, 'pending') as any
      if (!topup) return { kind: 'not_found' }

      // Paket Unlimited: approve = aktifkan masa berlaku, BUKAN menambah
      // saldo. Aktivasi ikut transaksi ini (transaksi bersarang clipper
      // menjadi savepoint) supaya status + masa berlaku atomik.
      if (topup.kind === 'unlimited') {
        const claimed = db.prepare(
          `UPDATE ${w.topup} SET status = 'approved', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'`,
        ).run(admin_note || '', id)
        if (claimed.changes === 0) return { kind: 'not_found' }
        const isClipper = w.topup === 'clipper_topup'
        const act = isClipper
          ? activateClipperUnlimited(topup, admin_note || '')
          : activateUnlimitedTopup(topup, admin_note || '')
        const affPurchase = w.topup === 'nexabot_topup' ? findAffiliatePurchaseByTopup(Number(id)) : undefined
        if (affPurchase?.status === 'pending') {
          finalizeAffiliatePurchaseApprove(Number(id), `${act.name} aktif ${act.days} hari${act.expires_at ? ` s/d ${act.expires_at} UTC` : ''}`)
        } else {
          creditRecurringCommission({
            txKey: `${w.topup}:${id}`, refTable: w.topup, refId: id, userId: topup.user_id,
            grossAmount: Number(topup.amount) || 0,
            transactionType: `Paket Unlimited — ${act.name}`, source: 'admin_approve',
          })
        }
        const balance = db.prepare(`SELECT balance FROM ${w.balance} WHERE user_id = ?`).get(topup.user_id) as { balance: number } | undefined
        return { kind: 'unlimited', topup, isClipper, act, balance: balance?.balance || 0 }
      }

      // Premium Credit NexaVids (slug nexavids_*): approve manual harus
      // mengkredit lot Premium Credit (48 jam), BUKAN saldo Rupiah —
      // sama seperti verifikasi otomatis QRIS. Tanpa cabang ini member
      // membayar paket kredit tapi saldo Premium-nya tidak bertambah.
      if (w.topup === 'nexabot_topup' && String(topup.package_slug || '').startsWith('nexavids_')) {
        const affPremium = findAffiliatePurchaseByTopup(Number(id))
        const hasil = kreditPremiumTopup(topup, admin_note || 'Disetujui admin', { skipCommission: affPremium?.status === 'pending' })
        if (affPremium?.status === 'pending') finalizeAffiliatePurchaseApprove(Number(id), `${hasil.credits} Premium Credit aktif 48 jam`)
        const bal = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(topup.user_id) as { balance: number } | undefined
        return {
          kind: 'premium' as const,
          topup,
          credits: hasil.credits,
          premiumCredits: hasil.balanceUnits / 4,
          expiresAt: premiumCreditExpiry(topup.user_id).expires_at,
          balance: bal?.balance || 0,
        }
      }

      const approvedInfo = db.prepare(`UPDATE ${w.topup} SET status = 'approved', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'`).run(admin_note || '', id)
      if (approvedInfo.changes === 0) return { kind: 'not_found' }

      // ARKX SV labs dikredit dalam token (`tokens`), wallet lain dalam Rupiah. Kalau
      // pembayaran dengan kode unik, user membayar amount_total (nominal + kode);
      // itulah yang dikredit supaya nominal yang masuk = saldo yang masuk.
      // Promo kode diskon: bayar lebih murah, saldo masuk nominal PENUH,
      // redemption ditandai used di transaksi approve yang sama.
      const promoRedemption = redemptionUntukRef(w.topup, Number(id))
      const promoAktif = promoRedemption?.status === 'pending' ? promoRedemption : null
      if (promoAktif) tandaiPromoTerpakai(w.topup, Number(id))
      let credit =
        w.credit === 'tokens'
          ? Number((topup as any)[w.credit]) || 0
          : promoAktif
            ? Number(topup.amount) || promoAktif.amount
            : Number((topup as any).amount_total) || Number((topup as any)[w.credit]) || 0
      let updated: { balance: number }
      if (w.topup === 'arkx_api_topup') {
        // Aturan sama dengan auto-approve: pertama approved -Rp50rb, berikutnya penuh.
        // Dihitung di dalam transaksi setelah klaim status; baris ini sendiri
        // dikecualikan dari hitungan "sudah ada approved" oleh helper.
        const arkxCredit = arkxApiTopupCredit(topup, credit)
        credit = arkxCredit.credit
        db.prepare('UPDATE arkx_api_topup SET credit_amount = ?, is_first_topup = ? WHERE id = ?')
          .run(credit, arkxCredit.isFirst ? 1 : 0, id)
        // Wallet dimiliki partner; akun portal tidak punya user_id.
        const partner = topup.partner_id
          ? (db.prepare('SELECT id, user_id FROM arkx_api_partner WHERE id = ?').get(topup.partner_id) as { id: number; user_id: number | null } | undefined)
          : topup.user_id
            ? (db.prepare('SELECT id, user_id FROM arkx_api_partner WHERE user_id = ?').get(topup.user_id) as { id: number; user_id: number | null } | undefined)
            : undefined
        const bal = partner
          ? (db.prepare('SELECT id FROM arkx_api_balance WHERE partner_id = ?').get(partner.id) as { id: number } | undefined)
          : undefined
        const legacyBal = !bal && topup.user_id
          ? (db.prepare('SELECT id FROM arkx_api_balance WHERE user_id = ?').get(topup.user_id) as { id: number } | undefined)
          : undefined
        if (bal) {
          db.prepare('UPDATE arkx_api_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(credit, bal.id)
        } else if (legacyBal) {
          db.prepare('UPDATE arkx_api_balance SET balance = balance + ?, partner_id = COALESCE(partner_id, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(credit, partner?.id ?? null, legacyBal.id)
        } else {
          db.prepare('INSERT INTO arkx_api_balance (partner_id, user_id, balance) VALUES (?, ?, ?)')
            .run(partner?.id ?? null, topup.user_id ?? partner?.user_id ?? null, credit)
        }
        updated = partner
          ? (db.prepare('SELECT balance FROM arkx_api_balance WHERE partner_id = ?').get(partner.id) as { balance: number })
          : (db.prepare('SELECT balance FROM arkx_api_balance WHERE user_id = ?').get(topup.user_id) as { balance: number })
        db.prepare(
          `INSERT INTO arkx_api_ledger (user_id, partner_id, topup_id, delta, balance_after, reason)
           VALUES (?, ?, ?, ?, ?, 'topup')`,
        ).run(topup.user_id ?? partner?.user_id ?? null, partner?.id ?? null, id, credit, updated.balance)
      } else {
        const bal = db.prepare(`SELECT balance FROM ${w.balance} WHERE user_id = ?`).get(topup.user_id) as { balance: number } | undefined
        if (!bal) {
          db.prepare(`INSERT INTO ${w.balance} (user_id, balance) VALUES (?, ?)`).run(topup.user_id, credit)
        } else {
          db.prepare(`UPDATE ${w.balance} SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`).run(credit, topup.user_id)
        }
        updated = db.prepare(`SELECT balance FROM ${w.balance} WHERE user_id = ?`).get(topup.user_id) as { balance: number }
      }
      const affBalance = w.topup === 'nexabot_topup' ? findAffiliatePurchaseByTopup(Number(id)) : undefined
      if (affBalance?.status === 'pending') {
        finalizeAffiliatePurchaseApprove(Number(id), `Saldo ARKX Nxbot sekarang Rp ${updated.balance.toLocaleString('id-ID')}`)
      } else if (w.topup !== 'arkx_api_topup') {
        creditRecurringCommission({
          txKey: `${w.topup}:${id}`, refTable: w.topup, refId: id, userId: topup.user_id,
          grossAmount: promoAktif ? promoAktif.pay_base : Number(topup.amount) || 0,
          transactionType: `Top-up ${w.topup}`, source: 'admin_approve',
        })
      }
      return { kind: 'credit', topup, credit, balance: updated.balance }
    })()

    if (result.kind === 'not_found') return res.status(404).json({ error: 'Pending topup not found' })
    if (w.topup === 'nexabot_topup') notifyAffiliatePurchaseDecision(Number(id), true, 'Sudah aktif.')

    // Notifikasi di luar transaksi: gagal notifikasi tidak boleh membatalkan
    // approve yang sudah commit.
    if (result.kind === 'unlimited') {
      try {
        db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)").run(
          result.isClipper ? 'Paket Unlimited Clipper Aktif ✅' : 'Paket Unlimited Aktif ✅',
          `Paket ${result.act.name} aktif sampai ${result.act.expires_at || '-'} (${result.act.days_left} hari). Selamat menikmati!`,
          result.topup.user_id,
        )
      } catch (e) { console.warn('[adminTopup] Gagal kirim notifikasi paket:', e) }
      return res.json({
        message: `Paket ${result.act.name} aktif sampai ${result.act.expires_at || '-'}`,
        balance: result.balance,
        unlimited: { active: true, expires_at: result.act.expires_at, days_left: result.act.days_left },
      })
    }

    if (result.kind === 'premium') {
      try {
        db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)").run(
          'Premium Credit Masuk ✅',
          `${result.credits} Premium Credit sudah masuk (total ${result.premiumCredits} kredit), berlaku 48 jam s/d ${result.expiresAt || '-'}.`,
          result.topup.user_id,
        )
      } catch (e) { console.warn('[adminTopup] Gagal kirim notifikasi premium:', e) }
      return res.json({
        message: `${result.credits} Premium Credit aktif s/d ${result.expiresAt || '-'}`,
        balance: result.balance,
        premium_credits: result.premiumCredits,
        premium_credit_expires_at: result.expiresAt,
      })
    }

    if (result.topup.user_id) {
      try {
        db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)").run(
          'Topup Disetujui — Saldo Masuk ✅',
          `Topup kamu disetujui. Saldo Rp ${result.credit.toLocaleString('id-ID')} sudah masuk ke akun kamu.`,
          result.topup.user_id,
        )
      } catch (e) { console.warn('[adminTopup] Gagal kirim notifikasi topup:', e) }
    }
    res.json({ message: 'Topup approved', balance: result.balance })
  } catch (error) {
    console.error('Approve topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.patch('/reject', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const resolved = resolveWallet(req.body?.provider)
    if (!resolved) return res.status(400).json({ error: UNKNOWN_PROVIDER_ERROR })
    const w = resolved.wallet
    const { id, admin_note } = req.body
    if (!id) return res.status(400).json({ error: 'Topup id required' })

    // Satu transaksi: klaim reject + pengembalian saldo komisi reservasi
    // (bila ini pengajuan beli paket dari komisi) commit/rollback bersama.
    const rejectedOk = db.transaction(() => {
      const topup = db.prepare(`SELECT * FROM ${w.topup} WHERE id = ? AND status = ?`).get(id, 'pending') as any
      if (!topup) return false
      const rejected = db.prepare(`UPDATE ${w.topup} SET status = 'rejected', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'`).run(admin_note || '', id)
      if (rejected.changes === 0) return false
      // Reject = promo tidak terpakai; reservasi kuota dibebaskan.
      batalkanReservasiPromo(w.topup, Number(id))
      if (w.topup === 'nexabot_topup') rejectAffiliatePurchaseByTopup(Number(id), admin_note || '')
      return true
    })()
    if (!rejectedOk) return res.status(404).json({ error: 'Pending topup not found' })
    if (w.topup === 'nexabot_topup') notifyAffiliatePurchaseDecision(Number(id), false, admin_note || '')

    res.json({ message: 'Topup rejected' })
  } catch (error) {
    console.error('Reject topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.get('/balance/:userId', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const resolved = resolveWallet(req.query.provider)
    if (!resolved) return res.status(400).json({ error: UNKNOWN_PROVIDER_ERROR })
    const w = resolved.wallet
    const userId = parseInt(String(req.params.userId), 10)
    let bal = db.prepare(`SELECT balance FROM ${w.balance} WHERE user_id = ?`).get(userId) as { balance: number } | undefined
    if (!bal) bal = { balance: 0 }
    res.json({ balance: bal.balance })
  } catch (error) {
    console.error('Get user balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/** Batas penyuntikan saldo manual — anti salah ketik nominal raksasa. */
const INJECT_MAX_RP = 100_000_000
const INJECT_MAX_TOKENS = 100_000

/**
 * Inject saldo langsung oleh admin (di luar alur top-up member) — mis. promo.
 * Hanya provider yang punya dompet member (createpulse/nexabot/seavi) yang bisa
 * di-inject; provider berbasis kunci sendiri tidak punya saldo untuk ditambah.
 * Tabel diambil dari whitelist WALLETS, jadi `provider` tak pernah mentah.
 */
router.post('/inject', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const providerKey = String(req.body?.provider || '')
    // ARKX API sengaja TIDAK bisa di-inject lewat sini: inject membuat baris
    // arkx_api_topup 'approved' tanpa ledger dan — karena baris approved
    // pertama menentukan aturan top up pertama (150rb -> saldo 100rb) —
    // bisa dipakai melewati potongan Rp50rb itu. Penyesuaian saldo partner
    // yang sah lewat balance-adjust (tercatat di ledger sebagai
    // admin_adjustment dan tidak menyentuh status top up pertama).
    if (providerKey === 'arkxapi') {
      return res.status(400).json({
        error: 'Inject saldo ARKX API tidak diizinkan lewat endpoint ini — gunakan penyesuaian saldo partner (Admin API Partners → balance-adjust) agar tercatat di ledger dan aturan top up pertama tetap berlaku.',
      })
    }
    if (!(providerKey in WALLETS)) {
      return res.status(400).json({ error: 'Provider ini tidak punya saldo layanan — yang bisa di-inject hanya CreatePulse / ARKX Nxbot / ARKX PSbot / RunningHub / Clipper / Kie AI / ARKX Drghi / ARKX Studio (Rp) atau ARKX SV labs (token).' })
    }
    const w = WALLETS[providerKey as WalletKey]

    // ── Inject Paket Unlimited ARKX Nxbot ──────────────────────────────────
    // Admin mengaktifkan paket unlimited untuk member langsung (promo/ganti
    // rugi) tanpa alur top-up: baris nexabot_topup kind='unlimited' dibuat
    // approved + diaktivasi dengan penumpukan masa berlaku yang sama seperti
    // approve manual. Durasi dari katalog harga efektif server (bisa diatur
    // admin di pricing), bukan dari klien.
    if (String(req.body?.kind || 'balance') === 'unlimited') {
      if (providerKey !== 'nexabot') {
        return res.status(400).json({ error: 'Inject paket Unlimited saat ini khusus provider ARKX Nxbot' })
      }
      const slug = String(req.body?.package_slug || '')
      const plan = getNexabotPricing().packages.find((p: any) => p.slug === slug)
      if (!plan) return res.status(400).json({ error: 'Paket Unlimited tidak dikenal' })
      const userIdU = Number(req.body?.user_id)
      if (!Number.isInteger(userIdU) || userIdU <= 0) return res.status(400).json({ error: 'Member tidak valid' })
      const userU = db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(userIdU) as { id: number; email: string; name: string } | undefined
      if (!userU) return res.status(404).json({ error: 'Member tidak ditemukan' })
      const noteU = String(req.body?.note || '').trim().slice(0, 300)
      const adminNoteU = noteU || 'Inject paket Unlimited oleh admin'
      const act = db.transaction(() => {
        const info = db.prepare(
          `INSERT INTO nexabot_topup (user_id, amount, kind, days, package_slug, status, proof_note, admin_note)
           VALUES (?, ?, 'unlimited', ?, ?, 'approved', '[inject]', ?)`,
        ).run(userIdU, Number(plan.price) || 0, Number(plan.days) || 7, slug, adminNoteU)
        const row = db.prepare('SELECT * FROM nexabot_topup WHERE id = ?').get(Number(info.lastInsertRowid)) as any
        return activateUnlimitedTopup(row, adminNoteU)
      })()
      try {
        db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)").run(
          'Paket Unlimited Aktif ✅',
          `Paket ${act.name} aktif sampai ${act.expires_at || '-'} (${act.days_left} hari). Selamat menikmati!`,
          userIdU,
        )
      } catch (e) { console.warn('[adminTopup] Gagal kirim notifikasi inject unlimited:', e) }
      const balU = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userIdU) as { balance: number } | undefined
      return res.json({
        message: `Paket ${act.name} aktif sampai ${act.expires_at || '-'} untuk ${userU.name || userU.email}`,
        provider: providerKey,
        user_id: userIdU,
        kind: 'unlimited',
        package_slug: slug,
        unlimited: { active: true, expires_at: act.expires_at, days_left: act.days_left },
        balance: balU?.balance || 0,
      })
    }

    const isSeavi = providerKey === 'seavi'
    const unit = isSeavi ? 'token' : 'Rp'
    const max = isSeavi ? INJECT_MAX_TOKENS : INJECT_MAX_RP

    const userId = Number(req.body?.user_id)
    const credit = Math.round(Number(req.body?.amount))
    const note = String(req.body?.note || '').trim().slice(0, 300)

    if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: 'Member tidak valid' })
    if (!Number.isInteger(credit) || credit <= 0) return res.status(400).json({ error: `Nominal harus bilangan bulat positif (${unit})` })
    if (credit > max) return res.status(400).json({ error: `Nominal terlalu besar (maks ${max.toLocaleString('id-ID')} ${unit})` })

    const user = db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(userId) as { id: number; email: string; name: string } | undefined
    if (!user) return res.status(404).json({ error: 'Member tidak ditemukan' })

    const adminNote = note || 'Inject saldo oleh admin'
    db.transaction(() => {
      const bal = db.prepare(`SELECT balance FROM ${w.balance} WHERE user_id = ?`).get(userId) as { balance: number } | undefined
      if (!bal) db.prepare(`INSERT INTO ${w.balance} (user_id, balance) VALUES (?, ?)`).run(userId, credit)
      else db.prepare(`UPDATE ${w.balance} SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`).run(credit, userId)

      // Jejak audit di tabel topup provider — tampil di riwayat approval admin.
      if (isSeavi) {
        db.prepare(`INSERT INTO ${w.topup} (user_id, amount, tokens, status, proof_note, admin_note) VALUES (?, 0, ?, 'approved', '[inject]', ?)`).run(userId, credit, adminNote)
      } else {
        db.prepare(`INSERT INTO ${w.topup} (user_id, amount, status, proof_note, admin_note) VALUES (?, ?, 'approved', '[inject]', ?)`).run(userId, credit, adminNote)
      }
    })()

    const updated = db.prepare(`SELECT balance FROM ${w.balance} WHERE user_id = ?`).get(userId) as { balance: number }
    res.json({
      message: `Berhasil inject ${credit.toLocaleString('id-ID')} ${unit} ke ${user.name || user.email}`,
      provider: providerKey,
      user_id: userId,
      credited: credit,
      balance: updated.balance,
    })
  } catch (error) {
    console.error('Inject balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
