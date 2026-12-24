/**
 * Afiliasi member — komisi 25% dari pembayaran JOIN member baru yang datang
 * lewat link referral member lain: fee join lama (membership_payments)
 * maupun lisensi pertama Rp75.000 (license_payments, pengganti join untuk
 * member baru). Sekali per pembayaran join; perpanjangan lisensi berikutnya
 * TIDAK menghasilkan komisi. Saldo afiliasi TERPISAH dari saldo generate
 * provider; pencairan diproses manual oleh admin.
 */
import { randomInt } from 'node:crypto'
import db from '../db.js'
import { logPaymentVerify } from './qrisPayment.js'

/** Persen komisi dari nominal join (base fee, bukan nominal + kode unik). */
export const AFFILIATE_RATE = 25
/** Minimal penarikan supaya admin tidak dibanjiri permintaan kecil. */
export const MIN_WITHDRAWAL = 50000

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 6

export interface AffiliateOverview {
  referralCode: string
  balance: number
  totalEarned: number
  totalWithdrawn: number
  totalReferrals: number
  commissions: Array<{ id: number; amount: number; rate: number; source: string; createdAt: string; referredName: string }>
  withdrawals: Array<{ id: number; amount: number; destination: string; note: string; status: string; adminNote: string; createdAt: string; processedAt: string | null }>
}

function generateCode(): string {
  let out = ''
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return `ARKX-${out}`
}

/** Beri kode referral ke user (dipanggil saat daftar & saat /me kalau belum ada). */
export function assignReferralCode(userId: number): string {
  const existing = db.prepare('SELECT referral_code FROM users WHERE id = ?').get(userId) as { referral_code: string | null } | undefined
  if (existing?.referral_code) return existing.referral_code
  for (let attempt = 0; attempt < 12; attempt++) {
    const code = generateCode()
    const used = db.prepare('SELECT 1 FROM users WHERE referral_code = ?').get(code)
    if (used) continue
    db.prepare('UPDATE users SET referral_code = ? WHERE id = ? AND referral_code IS NULL').run(code, userId)
    const saved = db.prepare('SELECT referral_code FROM users WHERE id = ?').get(userId) as { referral_code: string }
    if (saved.referral_code) return saved.referral_code
  }
  throw new Error('Gagal membuat kode referral yang unik')
}

/** Cari pemilik kode; kode invalid diabaikan saat registrasi. */
export function resolveReferralCode(code: unknown): number | null {
  const clean = String(code ?? '').trim().toUpperCase()
  if (!clean || clean.length > 32) return null
  const row = db.prepare('SELECT id FROM users WHERE referral_code = ?').get(clean) as { id: number } | undefined
  return row?.id ?? null
}

export function ensureAffiliateAccount(userId: number): void {
  db.prepare('INSERT OR IGNORE INTO affiliate_accounts (user_id) VALUES (?)').run(userId)
}

/**
 * Kredit komisi untuk SATU pembayaran join. Dipanggil dari dalam transaksi
 * approveMembershipPaymentRow supaya approval & komisi menjadi satu transaksi
 * (atomik). UNIQUE payment_id mencegah komisi dobel walaupun dipanggil dua kali.
 */
export function creditCommissionForPayment(paymentId: number, source: string): number | null {
  const payment = db.prepare(
    `SELECT mp.id, mp.amount, mp.user_id, u.referred_by, u.name AS referred_name
       FROM membership_payments mp JOIN users u ON u.id = mp.user_id WHERE mp.id = ?`,
  ).get(paymentId) as { id: number; amount: number; user_id: number; referred_by: number | null; referred_name: string } | undefined
  if (!payment?.referred_by || payment.referred_by === payment.user_id) return null

  const amount = Math.round((payment.amount * AFFILIATE_RATE) / 100)
  if (amount <= 0) return null

  const inserted = db.prepare(
    `INSERT OR IGNORE INTO affiliate_commissions
       (affiliate_user_id, referred_user_id, payment_id, amount, rate, source)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(payment.referred_by, payment.user_id, payment.id, amount, AFFILIATE_RATE, source || 'manual')
  if (!inserted.changes) return null

  ensureAffiliateAccount(payment.referred_by)
  db.prepare(
    `UPDATE affiliate_accounts
        SET balance = balance + ?, total_earned = total_earned + ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?`,
  ).run(amount, amount, payment.referred_by)
  try {
    db.prepare(
      "INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)",
    ).run(
      'Komisi Afiliasi Masuk',
      `Member ${payment.referred_name} bergabung lewat link kamu. Komisi Rp ${amount.toLocaleString('id-ID')} ditambahkan ke saldo afiliasi.`,
      payment.referred_by,
    )
  } catch (e) {
    console.warn('[affiliate] notifikasi gagal:', e)
  }
  logPaymentVerify({
    source: 'affiliate',
    refTable: 'membership_payments',
    refId: payment.id,
    amount,
    action: 'affiliate_commission',
    detail: `Komisi ${AFFILIATE_RATE}% dari join ${payment.referred_name} untuk user #${payment.referred_by}`,
  })
  return amount
}

/**
 * Kredit komisi untuk pembayaran lisensi PERTAMA member baru (join via
 * lisensi Rp75.000). Dipanggil dari dalam transaksi approveLicensePaymentRow
 * SETELAH status pembayaran berubah approved, supaya hitungan "pembayaran
 * approved pertama" akurat di transaksi yang sama. Perpanjangan (approved
 * ke-2+) tidak menghasilkan komisi — komisi hanya per join, persis seperti
 * fee join lama. UNIQUE license_payment_id mencegah dobel.
 */
export function creditCommissionForLicensePayment(licensePaymentId: number, source: string): number | null {
  const payment = db.prepare(
    `SELECT lp.id, lp.amount, lp.user_id, u.referred_by, u.name AS referred_name
       FROM license_payments lp JOIN users u ON u.id = lp.user_id WHERE lp.id = ?`,
  ).get(licensePaymentId) as { id: number; amount: number; user_id: number; referred_by: number | null; referred_name: string } | undefined
  if (!payment?.referred_by || payment.referred_by === payment.user_id) return null

  // Hanya pembayaran lisensi approved PERTAMA yang merupakan join. Approve
  // dipanggil setelah UPDATE status di transaksi yang sama, jadi hitungan
  // approved saat ini inklusif pembayaran ini.
  const approvedCount = (db.prepare(
    "SELECT COUNT(*) AS n FROM license_payments WHERE user_id = ? AND status = 'approved'",
  ).get(payment.user_id) as { n: number }).n
  if (approvedCount !== 1) return null

  // Satu komisi join per member referral — jangan dobel dengan komisi fee
  // join lama bila akun yang sama sempat membayar keduanya.
  const sudahAda = db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM affiliate_commissions WHERE referred_user_id = ?) AS a,
       (SELECT COUNT(*) FROM affiliate_commissions_license WHERE referred_user_id = ?) AS b`,
  ).get(payment.user_id, payment.user_id) as { a: number; b: number }
  if (sudahAda.a > 0 || sudahAda.b > 0) return null

  // Basis komisi = nominal lisensi (amount), BUKAN amount_total (+kode unik).
  const amount = Math.round((payment.amount * AFFILIATE_RATE) / 100)
  if (amount <= 0) return null

  const inserted = db.prepare(
    `INSERT OR IGNORE INTO affiliate_commissions_license
       (affiliate_user_id, referred_user_id, license_payment_id, amount, rate, source)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(payment.referred_by, payment.user_id, payment.id, amount, AFFILIATE_RATE, source || 'manual')
  if (!inserted.changes) return null

  ensureAffiliateAccount(payment.referred_by)
  db.prepare(
    `UPDATE affiliate_accounts
        SET balance = balance + ?, total_earned = total_earned + ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?`,
  ).run(amount, amount, payment.referred_by)
  try {
    db.prepare(
      "INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)",
    ).run(
      'Komisi Afiliasi Masuk',
      `Member ${payment.referred_name} bergabung lewat link kamu. Komisi Rp ${amount.toLocaleString('id-ID')} ditambahkan ke saldo afiliasi.`,
      payment.referred_by,
    )
  } catch (e) {
    console.warn('[affiliate] notifikasi gagal:', e)
  }
  logPaymentVerify({
    source: 'affiliate',
    refTable: 'license_payments',
    refId: payment.id,
    amount,
    action: 'affiliate_commission',
    detail: `Komisi ${AFFILIATE_RATE}% dari lisensi pertama ${payment.referred_name} untuk user #${payment.referred_by}`,
  })
  return amount
}

export function getAffiliateOverview(userId: number): AffiliateOverview {
  const code = assignReferralCode(userId)
  ensureAffiliateAccount(userId)
  const acc = db.prepare('SELECT balance, total_earned, total_withdrawn FROM affiliate_accounts WHERE user_id = ?').get(userId) as {
    balance: number
    total_earned: number
    total_withdrawn: number
  }
  // Komisi fee join lama dan lisensi pertama sama-sama "join via link" —
  // daftar & hitungannya digabung (urut terbaru), tabelnya terpisah.
  const totalReferrals =
    (db.prepare('SELECT COUNT(*) AS n FROM affiliate_commissions WHERE affiliate_user_id = ?').get(userId) as { n: number }).n +
    (db.prepare('SELECT COUNT(*) AS n FROM affiliate_commissions_license WHERE affiliate_user_id = ?').get(userId) as { n: number }).n
  const commissions = [
    ...(db.prepare(
      `SELECT ac.id, ac.amount, ac.rate, ac.source, ac.created_at AS createdAt, u.name AS referredName
         FROM affiliate_commissions ac JOIN users u ON u.id = ac.referred_user_id
        WHERE ac.affiliate_user_id = ? ORDER BY ac.id DESC LIMIT 50`,
    ).all(userId) as AffiliateOverview['commissions']),
    ...(db.prepare(
      `SELECT ac.id, ac.amount, ac.rate, ac.source, ac.created_at AS createdAt, u.name AS referredName
         FROM affiliate_commissions_license ac JOIN users u ON u.id = ac.referred_user_id
        WHERE ac.affiliate_user_id = ? ORDER BY ac.id DESC LIMIT 50`,
    ).all(userId) as AffiliateOverview['commissions']),
  ]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id - a.id)
    .slice(0, 50)
  const withdrawals = db.prepare(
    `SELECT id, amount, destination, note, status, admin_note AS adminNote, created_at AS createdAt, processed_at AS processedAt
       FROM affiliate_withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 50`,
  ).all(userId) as AffiliateOverview['withdrawals']
  return {
    referralCode: code,
    balance: acc.balance,
    totalEarned: acc.total_earned,
    totalWithdrawn: acc.total_withdrawn,
    totalReferrals,
    commissions,
    withdrawals,
  }
}

export class AffiliateError extends Error {}

export interface WithdrawalInput {
  amount: number
  bankName: string
  accountNumber: string
  accountHolder: string
  note?: string
}

export function requestWithdrawal(userId: number, amount: number, destination: string, note: string, bank?: { bankName?: string; accountNumber?: string; accountHolder?: string }): number {
  return ajukanWithdrawal(userId, {
    amount,
    bankName: bank?.bankName || '',
    accountNumber: bank?.accountNumber || '',
    accountHolder: bank?.accountHolder || '',
    note,
  }, destination)
}

/** Ajukan pencairan: reservasi saldo (available -> reserved) + data bank + notifikasi. */
export function ajukanWithdrawal(userId: number, input: WithdrawalInput, fallbackDestination = ''): number {
  ensureAffiliateAccount(userId)
  const jumlah = Math.round(Number(input.amount) || 0)
  if (!Number.isInteger(jumlah) || jumlah < MIN_WITHDRAWAL) {
    throw new AffiliateError(`Minimal penarikan ${MIN_WITHDRAWAL.toLocaleString('id-ID')} Rupiah`)
  }
  const bankName = String(input.bankName || '').trim().slice(0, 100)
  const accountNumber = String(input.accountNumber || '').trim().slice(0, 60)
  const accountHolder = String(input.accountHolder || '').trim().slice(0, 120)
  const catatan = String(input.note || '').trim().slice(0, 300)
  const dest = [bankName, accountNumber, accountHolder].filter(Boolean).join(' | ')
    || String(fallbackDestination || '').trim().slice(0, 200)
  if (dest.length < 5) throw new AffiliateError('Data rekening bank (bank, nomor rekening, nama pemilik) wajib diisi')

  let id = 0
  db.transaction(() => {
    // SELECT ... + UPDATE kondisional saldo >= amount dalam satu transaksi
    // mencegah penarikan ganda / melebihi saldo tersedia.
    const diubah = db.prepare(
      'UPDATE affiliate_accounts SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance >= ?',
    ).run(jumlah, userId, jumlah)
    if (diubah.changes === 0) throw new AffiliateError('Saldo komisi tersedia tidak cukup')
    const res = db.prepare(
      `INSERT INTO affiliate_withdrawals
         (user_id, amount, destination, note, status, bank_name, account_number, account_holder)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
    ).run(userId, jumlah, dest, catatan, bankName, accountNumber, accountHolder)
    id = Number(res.lastInsertRowid)
    const sisa = (db.prepare('SELECT balance FROM affiliate_accounts WHERE user_id = ?').get(userId) as { balance: number }).balance
    tulisAuditAffiliate(userId, 'withdraw_reserve', -jumlah, sisa, 'affiliate_withdrawals', id, 'member', `Pengajuan pencairan Rp${jumlah} — saldo direservasi`)
    catatLedger(userId, 'reserved', 'reserve', jumlah, sisa, 'affiliate_withdrawals', id, 'member', `Reservasi withdrawal #${id}`)
  })()
  kirimNotifikasiAfiliasi(userId, 'Withdrawal Diajukan', `Pengajuan pencairan Rp ${jumlah.toLocaleString('id-ID')} berhasil dibuat. Saldo direservasi, menunggu proses admin.`)
  return id
}

export function listAdminWithdrawals(status?: string) {
  const where = status === 'pending' || status === 'paid' || status === 'rejected' ? 'WHERE w.status = ?' : ''
  const params = where ? [status] : []
  return db.prepare(
    `SELECT w.id, w.user_id AS userId, u.email, u.name, w.amount, w.destination, w.note,
            w.status, w.admin_note AS adminNote, w.created_at AS createdAt, w.processed_at AS processedAt
       FROM affiliate_withdrawals w JOIN users u ON u.id = w.user_id
       ${where} ORDER BY w.id DESC LIMIT 100`,
  ).all(...params)
}

export type WithdrawalAction = 'approved' | 'processing' | 'paid' | 'rejected'
const URUTAN_STATUS: Record<string, number> = { pending: 0, approved: 1, processing: 2, paid: 3, rejected: 99 }

/** Transisi status withdrawal oleh admin, lengkap dengan ledger & notifikasi. */
export function processWithdrawal(
  id: number,
  action: WithdrawalAction,
  adminNote: string,
  proofUrl?: string,
): number {
  const row = db.prepare('SELECT * FROM affiliate_withdrawals WHERE id = ?').get(id) as
    | { id: number; user_id: number; amount: number; status: string; bank_name?: string; account_number?: string; proof_url?: string }
    | undefined
  if (!row) throw new AffiliateError('Permintaan tidak ditemukan')
  if (!['approved', 'processing', 'paid', 'rejected'].includes(action)) throw new AffiliateError('Aksi tidak dikenal')
  if (row.status === 'paid' || row.status === 'rejected') throw new AffiliateError('Permintaan sudah selesai')
  if (action !== 'rejected' && action !== 'paid' && URUTAN_STATUS[action] <= URUTAN_STATUS[row.status]) {
    throw new AffiliateError(`Status ${row.status} tidak bisa mundur ke ${action}`)
  }
  if (action === 'paid' && !String(proofUrl || row.proof_url || '').trim()) {
    throw new AffiliateError('Bukti transfer wajib diunggah sebelum konfirmasi PAID')
  }
  const note = String(adminNote ?? '').trim().slice(0, 300)
  const bukti = String(proofUrl || '').trim().slice(0, 500)

  db.transaction(() => {
    db.prepare(
      `UPDATE affiliate_withdrawals
          SET status = ?, admin_note = ?, proof_url = CASE WHEN ? <> '' THEN ? ELSE proof_url END,
              processed_at = CASE WHEN ? IN ('paid','rejected') THEN CURRENT_TIMESTAMP ELSE processed_at END,
              paid_at = CASE WHEN ? = 'paid' THEN CURRENT_TIMESTAMP ELSE paid_at END
        WHERE id = ?`,
    ).run(action, note, bukti, bukti, action, action, id)
    const acc = db.prepare('SELECT balance FROM affiliate_accounts WHERE user_id = ?').get(row.user_id) as { balance: number }
    if (action === 'rejected') {
      // Kembalikan saldo yang direservasi ke AVAILABLE.
      db.prepare('UPDATE affiliate_accounts SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(row.amount, row.user_id)
      const sisa = (db.prepare('SELECT balance FROM affiliate_accounts WHERE user_id = ?').get(row.user_id) as { balance: number }).balance
      tulisAuditAffiliate(row.user_id, 'withdraw_reject', row.amount, sisa, 'affiliate_withdrawals', id, 'admin', `Penolakan withdrawal #${id}: ${note}`)
      catatLedger(row.user_id, 'available', 'withdraw_return', row.amount, sisa, 'affiliate_withdrawals', id, 'admin', `Saldo dikembalikan dari withdrawal #${id}`)
      catatLedger(row.user_id, 'reserved', 'withdraw_release', -row.amount, acc.balance, 'affiliate_withdrawals', id, 'admin', `Reservasi dilepas withdrawal #${id}`)
    } else if (action === 'paid') {
      db.prepare('UPDATE affiliate_accounts SET total_withdrawn = total_withdrawn + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(row.amount, row.user_id)
      catatLedger(row.user_id, 'paid', 'withdraw_paid', row.amount, row.amount, 'affiliate_withdrawals', id, 'admin', `Transfer manual selesai withdrawal #${id}${bukti ? ` (bukti: ${bukti})` : ''}`)
      catatLedger(row.user_id, 'reserved', 'withdraw_settle', -row.amount, acc.balance, 'affiliate_withdrawals', id, 'admin', `Reservasi selesai withdrawal #${id}`)
    }
  })()
  const label: Record<WithdrawalAction, [string, string]> = {
    approved: ['Withdrawal Disetujui', `Pengajuan Rp ${row.amount.toLocaleString('id-ID')} disetujui admin, menunggu transfer.`],
    processing: ['Withdrawal Sedang Diproses', `Transfer manual Rp ${row.amount.toLocaleString('id-ID')} sedang diproses admin.`],
    paid: ['Withdrawal Dibayarkan ✅', `Transfer Rp ${row.amount.toLocaleString('id-ID')} sudah selesai${bukti ? ' — bukti transfer tersedia di riwayat' : ''}.`],
    rejected: ['Withdrawal Ditolak', `Pengajuan Rp ${row.amount.toLocaleString('id-ID')} ditolak${note ? `: ${note}` : ''}. Saldo dikembalikan.`],
  }
  kirimNotifikasiAfiliasi(row.user_id, label[action][0], label[action][1])
  return row.user_id
}

function kirimNotifikasiAfiliasi(userId: number, title: string, message: string): void {
  try {
    db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)")
      .run(title.slice(0, 200), message.slice(0, 2000), userId)
  } catch { /* notifikasi tidak boleh menggagalkan transaksi */ }
}

/** Catat perubahan saldo ke ledger AVAILABLE / RESERVED / PAID. */
export function catatLedger(
  userId: number, category: 'available' | 'reserved' | 'paid', action: string, delta: number,
  balanceAfter: number, refTable: string, refId: number, actor: string, detail: string,
): void {
  db.prepare(
    `INSERT INTO affiliate_balance_ledger
       (affiliate_user_id, category, action, delta, balance_after, ref_table, ref_id, actor, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(userId, category, action, delta, balanceAfter, refTable, refId, actor, detail.slice(0, 500))
}

/** Saldo terpisah: AVAILABLE, RESERVED (sedang withdrawal), PAID. */
export function getAffiliateBalances(userId: number) {
  const reserved = (db.prepare(
    `SELECT COALESCE(SUM(amount),0) AS s FROM affiliate_withdrawals
      WHERE user_id = ? AND status IN ('pending','approved','processing')`,
  ).get(userId) as { s: number }).s
  const paid = (db.prepare('SELECT COALESCE(total_withdrawn,0) AS s FROM affiliate_accounts WHERE user_id = ?').get(userId) as { s: number }).s
  const available = (db.prepare('SELECT COALESCE(balance,0) AS s FROM affiliate_accounts WHERE user_id = ?').get(userId) as { s: number }).s
  return { available, reserved, paid, totalEarned: available + reserved + paid }
}

// ═══════════════════════════════════════════════════════════════════════════
// UPGRADE 24 Des 2026 — Komisi 25% BERULANG dari seluruh transaksi berbayar
// member referral (top up provider, paket unlimited, premium credit, pro,
// add-on, token, lisensi lanjutan, dll). Fungsi join lama di atas TIDAK
// diubah: komisi join tetap sekali per member; transaksi berikutnya masuk ke
// affiliate_transaction_commissions dengan tx_key unik (anti-dobel).
// ═══════════════════════════════════════════════════════════════════════════

export interface RecurringCommissionInput {
  /** Kunci unik transaksi global, mis. `nexabot_topup:123` — mencegah komisi ganda. */
  txKey: string
  refTable: string
  refId: number
  userId: number
  /** Nominal bersih yang benar-benar dibayar (bukan amount_total + kode unik). */
  grossAmount: number
  transactionType: string
  source?: string
}

export function tulisAuditAffiliate(
  affiliateUserId: number,
  action: string,
  delta: number,
  balanceAfter: number,
  refTable: string,
  refId: number,
  actor: string,
  detail: string,
): void {
  db.prepare(
    `INSERT INTO affiliate_audit_log
       (affiliate_user_id, action, amount_delta, balance_after, ref_table, ref_id, actor, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(affiliateUserId, action, delta, balanceAfter, refTable, refId, actor, detail.slice(0, 500))
}

/**
 * Kredit komisi 25% untuk SATU transaksi sukses. WAJIB dipanggil di dalam
 * transaksi database approval yang sama. Mengembalikan nominal komisi yang
 * baru dikredit (0 bila tak ada referral / sudah ada / self-referral / nonaktif).
 */
export function creditRecurringCommission(input: RecurringCommissionInput): number {
  const gross = Math.round(Number(input.grossAmount) || 0)
  if (gross <= 0) return 0
  const user = db.prepare('SELECT id, referred_by, name FROM users WHERE id = ?').get(input.userId) as
    | { id: number; referred_by: number | null; name: string }
    | undefined
  const affiliateId = Number(user?.referred_by || 0)
  // Anti self-referral & hanya member yang terikat referral permanen.
  if (!affiliateId || affiliateId === input.userId) return 0
  const aff = db.prepare('SELECT status FROM affiliate_accounts WHERE user_id = ?').get(affiliateId) as
    | { status: string }
    | undefined
  if (aff?.status === 'disabled') return 0

  const amount = Math.round((gross * AFFILIATE_RATE) / 100)
  if (amount <= 0) return 0

  const inserted = db.prepare(
    `INSERT OR IGNORE INTO affiliate_transaction_commissions
       (tx_key, affiliate_user_id, referred_user_id, ref_table, ref_id, transaction_type,
        gross_amount, commission_rate, amount, status, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?)`,
  ).run(
    input.txKey, affiliateId, input.userId, input.refTable, input.refId,
    input.transactionType, gross, AFFILIATE_RATE, amount, input.source || '',
  )
  if (!inserted.changes) return 0

  ensureAffiliateAccount(affiliateId)
  db.prepare(
    `UPDATE affiliate_accounts
        SET balance = balance + ?, total_earned = total_earned + ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?`,
  ).run(amount, amount, affiliateId)
  const sesudah = (db.prepare('SELECT balance FROM affiliate_accounts WHERE user_id = ?').get(affiliateId) as { balance: number }).balance
  tulisAuditAffiliate(
    affiliateId, 'commission', amount, sesudah, input.refTable, input.refId,
    input.source || 'system',
    `Komisi ${AFFILIATE_RATE}% (Rp${amount}) dari ${input.transactionType} Rp${gross} milik member #${input.userId} (${user?.name || ''})`,
  )
  try {
    db.prepare(
      "INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'success', 'users', ?)",
    ).run(
      'Komisi Afiliasi Masuk',
      `Transaksi ${input.transactionType} Rp ${gross.toLocaleString('id-ID')} dari member ${user?.name || 'referral'} menghasilkan komisi Rp ${amount.toLocaleString('id-ID')} (${AFFILIATE_RATE}%).`,
      affiliateId,
    )
  } catch { /* notifikasi tidak boleh menggagalkan approval */ }
  logPaymentVerify({
    source: 'affiliate',
    refTable: input.refTable,
    refId: input.refId,
    amount,
    action: 'affiliate_commission_recurring',
    detail: `Komisi ${AFFILIATE_RATE}% dari ${input.transactionType} untuk affiliate #${affiliateId}`,
  })
  return amount
}

/** Reversal komisi bila transaksi dibatalkan/refund setelah berhasil. */
export function reverseRecurringCommission(txKey: string, actor = 'system', alasan = ''): number {
  const row = db.prepare(
    "SELECT * FROM affiliate_transaction_commissions WHERE tx_key = ? AND status = 'available'",
  ).get(txKey) as
    | { id: number; affiliate_user_id: number; amount: number; ref_table: string; ref_id: number; referred_user_id: number }
    | undefined
  if (!row) return 0
  const updated = db.prepare(
    "UPDATE affiliate_transaction_commissions SET status = 'reversed', note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'available'",
  ).run(alasan.slice(0, 200), row.id)
  if (!updated.changes) return 0
  const acc = db.prepare('SELECT balance FROM affiliate_accounts WHERE user_id = ?').get(row.affiliate_user_id) as { balance: number } | undefined
  const potong = Math.min(row.amount, Math.max(0, acc?.balance || 0))
  if (potong > 0) {
    db.prepare(
      `UPDATE affiliate_accounts SET balance = balance - ?, total_earned = MAX(0, total_earned - ?), updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
    ).run(potong, potong, row.affiliate_user_id)
  }
  const sesudah = (db.prepare('SELECT balance FROM affiliate_accounts WHERE user_id = ?').get(row.affiliate_user_id) as { balance: number }).balance
  tulisAuditAffiliate(
    row.affiliate_user_id, 'reversal', -potong, sesudah, row.ref_table, row.ref_id,
    actor, `Reversal komisi transaksi ${txKey}${alasan ? ` — ${alasan}` : ''}`,
  )
  return potong
}

/** Ringkasan dashboard affiliate yang menggabungkan komisi join lama + berulang. */
export function getAffiliateCommissionStats(userId: number) {
  const today = db.prepare(
    `SELECT COALESCE(SUM(amount),0) AS s FROM affiliate_transaction_commissions
      WHERE affiliate_user_id = ? AND status IN ('available','withdrawn') AND date(created_at) = date('now','localtime')`,
  ).get(userId) as { s: number }
  const month = db.prepare(
    `SELECT COALESCE(SUM(amount),0) AS s FROM affiliate_transaction_commissions
      WHERE affiliate_user_id = ? AND status IN ('available','withdrawn') AND strftime('%Y-%m', created_at) = strftime('%Y-%m','now','localtime')`,
  ).get(userId) as { s: number }
  const ringkasan = db.prepare(
    `SELECT COUNT(*) AS txCount, COALESCE(SUM(gross_amount),0) AS omzet, COALESCE(SUM(amount),0) AS komisi
       FROM affiliate_transaction_commissions
      WHERE affiliate_user_id = ? AND status IN ('available','withdrawn')`,
  ).get(userId) as { txCount: number; omzet: number; komisi: number }
  const referralCount = (db.prepare('SELECT COUNT(*) AS n FROM users WHERE referred_by = ?').get(userId) as { n: number }).n
  return {
    totalMembers: referralCount,
    totalTransactions: ringkasan.txCount,
    totalOmzet: ringkasan.omzet,
    totalCommission: ringkasan.komisi,
    commissionToday: today.s,
    commissionThisMonth: month.s,
    rate: AFFILIATE_RATE,
  }
}

/** Daftar riwayat komisi berulang lengkap untuk dashboard affiliate & admin. */
export function listRecurringCommissions(opts: { affiliateUserId?: number; limit?: number } = {}) {
  const where = opts.affiliateUserId ? 'WHERE ac.affiliate_user_id = ?' : ''
  const params: unknown[] = opts.affiliateUserId ? [opts.affiliateUserId] : []
  const limit = Math.max(1, Math.min(200, Number(opts.limit) || 100))
  return db.prepare(
    `SELECT ac.id, ac.tx_key AS txKey, ac.affiliate_user_id AS affiliateUserId,
            af.name AS affiliateName, ac.referred_user_id AS referredUserId,
            ru.name AS referredName, ac.ref_table AS refTable, ac.ref_id AS refId,
            ac.transaction_type AS transactionType, ac.gross_amount AS grossAmount,
            ac.commission_rate AS commissionRate, ac.amount, ac.status, ac.note,
            ac.created_at AS createdAt, ac.updated_at AS updatedAt
       FROM affiliate_transaction_commissions ac
       JOIN users af ON af.id = ac.affiliate_user_id
       JOIN users ru ON ru.id = ac.referred_user_id
       ${where} ORDER BY ac.id DESC LIMIT ?`,
  ).all(...params, limit)
}
