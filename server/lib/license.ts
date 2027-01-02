/**
 * License System V1 — KHUSUS MEMBER BARU (addendum proteksi existing).
 *
 * Prinsip yang dikunci modul ini:
 *  - Klasifikasi hidup di `license_memberships`, BUKAN di `users.plan`.
 *    `plan='pro'` existing tidak pernah ditimpa/diturunkan modul ini.
 *  - Akun TANPA baris klasifikasi = member EXISTING. License Guard selalu
 *    meloloskan mereka (fail-open), termasuk saat tabel modul ini belum ada
 *    di DB lama — kegagalan modul lisensi tidak boleh mengunci member lama.
 *  - Hanya registrasi normal setelah modul aktif yang diklasifikasikan
 *    MONTHLY_LICENSE (lihat classifyNewUser, dipanggil auth.ts setelah
 *    INSERT user berhasil, dalam try/catch terpisah).
 *  - Pembayaran lisensi (tabel license_payments) terpisah tegas dari top up:
 *    approve di sini tidak mengkredit saldo dari nominal lisensi, dan top up
 *    existing TIDAK PERNAH memperpanjang lisensi. Satu-satunya sentuhan saldo
 *    adalah bonus member baru sekali seumur akun (grantNewMemberBonus...).
 *  - Aktivasi otomatis saat pembayaran terverifikasi (VelianPay poll/webhook
 *    existing lewat approveTopupRef, atau pencocokan nominal email/paste),
 *    sesuai keputusan owner "auto approve". Approve/reject manual admin di
 *    routes/license.ts tetap ada sebagai jalur rekonsiliasi.
 */
import db from '../db.js'
import { sendEmail, appUrl } from '../mailer.js'
import { creditCommissionForLicensePayment, creditRecurringCommission } from './affiliate.js'
import { walletUserIdFor } from './effectiveWallet.js'

export const LICENSE_PERIOD_DAYS = 30
export const LICENSE_FEE_DEFAULT = 75000

// ── Harga & saklar guard (app_settings, pola sama dengan membership) ───────

export function getLicenseFee(): number {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'license_fee'").get() as { value: string } | undefined
    const fee = Number(row?.value)
    return Number.isFinite(fee) && fee > 0 ? fee : LICENSE_FEE_DEFAULT
  } catch {
    return LICENSE_FEE_DEFAULT
  }
}

export function setLicenseFee(fee: number): void {
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('license_fee', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
  ).run(String(Math.round(fee)))
}

/** Harga upgrade Lifetime manual (sekali bayar ke admin, di luar gateway). */
export const LIFETIME_FEE_DEFAULT = 250000

export function getLifetimeFee(): number {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'lifetime_upgrade_fee'").get() as { value: string } | undefined
    const fee = Number(row?.value)
    return Number.isFinite(fee) && fee > 0 ? fee : LIFETIME_FEE_DEFAULT
  } catch {
    return LIFETIME_FEE_DEFAULT
  }
}

export function setLifetimeFee(fee: number): void {
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('lifetime_upgrade_fee', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
  ).run(String(Math.round(fee)))
}

/** Saklar rollback: '0' = guard tidak memblokir siapa pun. Default aktif. */
export function isLicenseGuardEnabled(): boolean {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'license_guard_enabled'").get() as { value: string } | undefined
    if (!row) return true
    return String(row.value).trim().toLowerCase() !== '0'
  } catch {
    // Modul/tabel belum siap: jangan pernah mengunci siapa pun karena lisensi.
    return false
  }
}

export function setLicenseGuardEnabled(enabled: boolean): void {
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('license_guard_enabled', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
  ).run(enabled ? '1' : '0')
}

// ── Bonus saldo member baru ─────────────────────────────────────────────────
// Sekali seumur akun, saat lisensi PERTAMA member baru aktif. Saldo masuk ke
// nexabot_balance (saldo yang dipotong Product Showcase). Nominal default
// Rp3.000 = 10 video showcase 15 detik pada tarif saat fitur dibuat; admin
// bisa mengubah nominal / mematikan program via app_settings (Admin Lisensi)
// tanpa deploy ulang.

export const NEW_MEMBER_BONUS_DEFAULT = 3000
export const NEW_MEMBER_BONUS_REASON = 'Bonus member baru'

export function getNewMemberBonusAmount(): number {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'new_member_bonus_amount'").get() as { value: string } | undefined
    if (!row) return NEW_MEMBER_BONUS_DEFAULT
    const amount = Number(row.value)
    return Number.isFinite(amount) && amount >= 0 ? Math.round(amount) : NEW_MEMBER_BONUS_DEFAULT
  } catch {
    return NEW_MEMBER_BONUS_DEFAULT
  }
}

export function setNewMemberBonusAmount(amount: number): void {
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('new_member_bonus_amount', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
  ).run(String(Math.max(0, Math.round(amount))))
}

/** Kill switch bonus. Default aktif; '0' = pemberian baru berhenti. */
export function isNewMemberBonusEnabled(): boolean {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'new_member_bonus_enabled'").get() as { value: string } | undefined
    if (!row) return true
    return String(row.value).trim().toLowerCase() !== '0'
  } catch {
    return false
  }
}

export function setNewMemberBonusEnabled(enabled: boolean): void {
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('new_member_bonus_enabled', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
  ).run(enabled ? '1' : '0')
}

export interface NewMemberBonusConfig {
  enabled: boolean
  amount: number
}

export function getNewMemberBonusConfig(): NewMemberBonusConfig {
  return { enabled: isNewMemberBonusEnabled(), amount: getNewMemberBonusAmount() }
}

/**
 * Beri bonus member baru bila pembayaran lisensi ini adalah lisensi pertama
 * akun terklasifikasi MONTHLY_LICENSE. WAJIB dipanggil di dalam transaksi
 * approveLicensePaymentRow, SEBELUM upsert license_memberships (upsert itu
 * mengubah kind menjadi MONTHLY_LICENSE untuk siapa pun, jadi kelayakan
 * harus dinilai dari klasifikasi sebelum aktivasi ini).
 *
 * Batas anti-retroaktif: akun tanpa baris klasifikasi = member existing,
 * tidak pernah dapat bonus. Akun yang sudah punya pembayaran lisensi
 * approved lain (lisensi pertama sebelum fitur ini ada, lalu perpanjangan)
 * juga tidak dapat. Idempotensi keras di PRIMARY KEY grant per user +
 * UNIQUE license_payment_id: replay webhook, approve ganda, dan race antar
 * proses tidak bisa menggandakan saldo.
 *
 * Mengembalikan nominal yang benar-benar dikredit (0 = tidak diberi).
 */
export function grantNewMemberBonusForLicensePayment(paymentId: number, userId: number): number {
  const config = getNewMemberBonusConfig()
  if (!config.enabled || config.amount <= 0) return 0

  // Pembayaran pemicu wajib milik user ini dan sudah approved (di dalam
  // transaksi approve statusnya baru saja diklaim menjadi approved).
  const payment = db.prepare('SELECT status FROM license_payments WHERE id = ? AND user_id = ?').get(paymentId, userId) as
    | { status: string }
    | undefined
  if (!payment || payment.status !== 'approved') return 0

  const membership = db.prepare('SELECT kind FROM license_memberships WHERE user_id = ?').get(userId) as
    | { kind: string }
    | undefined
  if (!membership || membership.kind !== 'MONTHLY_LICENSE') return 0

  const user = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role: string } | undefined
  if (!user || user.role === 'admin') return 0

  // Lisensi pertama = belum ada pembayaran lisensi approved LAIN. Pembayaran
  // ini sendiri sudah berstatus approved di dalam transaksi approve.
  const prior = db.prepare(
    "SELECT COUNT(*) AS n FROM license_payments WHERE user_id = ? AND status = 'approved' AND id <> ?",
  ).get(userId, paymentId) as { n: number }
  if (prior.n > 0) return 0

  const walletUserId = walletUserIdFor(userId)
  // Klaim grant dulu: baris unik per user adalah gerbang sekali-seumur-akun.
  const claim = db.prepare(
    'INSERT INTO new_member_bonus_grants (user_id, wallet_user_id, license_payment_id, amount, reason) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING',
  ).run(userId, walletUserId, paymentId, config.amount, NEW_MEMBER_BONUS_REASON)
  if (claim.changes === 0) return 0

  // Riwayat saldo member: baris topup approved pola admin inject, dengan
  // penanda proof_note khusus supaya funnel admin tidak menghitungnya
  // sebagai pembayaran member (lihat adminFunnel).
  const topup = db.prepare(
    "INSERT INTO nexabot_topup (user_id, amount, kind, status, proof_note, admin_note) VALUES (?, ?, 'balance', 'approved', '[bonus-member-baru]', ?)",
  ).run(walletUserId, config.amount, `${NEW_MEMBER_BONUS_REASON} — saldo untuk video Product Showcase pertamamu`)
  const topupId = Number(topup.lastInsertRowid)

  db.prepare(
    `INSERT INTO nexabot_balance (user_id, balance) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = CURRENT_TIMESTAMP`,
  ).run(walletUserId, config.amount)
  const after = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
  db.prepare('UPDATE new_member_bonus_grants SET topup_id = ?, balance_after = ? WHERE user_id = ?')
    .run(topupId, after.balance, userId)
  return config.amount
}

// ── Tanggal DB ──────────────────────────────────────────────────────────────

function parseDbDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const d = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z')
  return Number.isNaN(d.getTime()) ? null : d
}

function formatDbDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
  )
}

// ── Klasifikasi & status efektif ────────────────────────────────────────────

export type LicenseKind = 'EXISTING' | 'MONTHLY_LICENSE' | 'LIFETIME'

export interface LicenseState {
  /** EXISTING bila tidak ada baris klasifikasi — termasuk semua akun lama. */
  kind: LicenseKind
  /** Status efektif: periode lampau selalu terbaca EXPIRED walau kolom status belum diperbarui cron. */
  status: 'EXISTING' | 'PENDING_PAYMENT' | 'ACTIVE' | 'EXPIRED'
  isActive: boolean
  periodStart: string | null
  periodEnd: string | null
}

interface LicenseRow {
  kind: string
  status: string
  period_start: string | null
  period_end: string | null
}

/**
 * Klasifikasikan user yang BARU terdaftar setelah modul aktif.
 * INSERT OR IGNORE: aman dipanggil ulang, tidak pernah mengklasifikasi ulang
 * akun yang sudah punya baris. Pemanggil wajib membungkus try/catch supaya
 * kegagalan modul lisensi tidak menggagalkan registrasi existing.
 */
export function classifyNewUser(userId: number): void {
  db.prepare(
    "INSERT OR IGNORE INTO license_memberships (user_id, kind, status) VALUES (?, 'MONTHLY_LICENSE', 'PENDING_PAYMENT')",
  ).run(userId)
}

export function getLicenseState(userId: number): LicenseState {
  let row: LicenseRow | undefined
  try {
    row = db.prepare('SELECT kind, status, period_start, period_end FROM license_memberships WHERE user_id = ?').get(userId) as LicenseRow | undefined
  } catch {
    row = undefined
  }
  if (!row) {
    return { kind: 'EXISTING', status: 'EXISTING', isActive: true, periodStart: null, periodEnd: null }
  }
  // Lifetime (upgrade manual admin): aktif selamanya, tanpa period_end.
  if (row.kind === 'LIFETIME') {
    return { kind: 'LIFETIME', status: 'ACTIVE', isActive: true, periodStart: row.period_start, periodEnd: null }
  }
  if (row.kind !== 'MONTHLY_LICENSE') {
    return { kind: 'EXISTING', status: 'EXISTING', isActive: true, periodStart: null, periodEnd: null }
  }
  const end = parseDbDate(row.period_end)
  const active = !!end && end.getTime() > Date.now()
  return {
    kind: 'MONTHLY_LICENSE',
    status: active ? 'ACTIVE' : end ? 'EXPIRED' : 'PENDING_PAYMENT',
    isActive: active,
    periodStart: row.period_start,
    periodEnd: row.period_end,
  }
}

// ── Log audit (tulis langsung; hindari siklus impor dengan qrisPayment) ────

function logLicenseVerify(entry: { source: string; refId: number; amount?: number; action: string; detail: string }): void {
  try {
    db.prepare(
      'INSERT INTO payment_verify_log (source, ref_table, ref_id, amount, action, email_from, email_subject, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(entry.source || 'manual', 'license_payments', entry.refId, Math.round(entry.amount || 0), entry.action, '', '', entry.detail.slice(0, 500))
  } catch (e) {
    console.warn('[license] Gagal menulis payment_verify_log:', e)
  }
}

function notifyUsers(title: string, message: string, type: string, userId: number | null): void {
  try {
    db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, ?, ?, ?)").run(
      title, message, type, userId ? 'users' : 'admins', userId,
    )
  } catch (e) {
    console.warn('[license] notif gagal:', e)
  }
}

// ── Aktivasi / penolakan ────────────────────────────────────────────────────

export interface LicenseActivationResult {
  ok: boolean
  reason?: string
  email?: string
  name?: string
  userId?: number
  periodEnd?: string
  /** Bonus saldo member baru yang dikredit pada aktivasi ini (0/tidak ada = tidak diberi). */
  bonusAmount?: number
}

/**
 * Setujui satu pembayaran lisensi + aktifkan/perpanjang 30 hari.
 * Perpanjangan dihitung dari period_end terakhir bila masih aktif,
 * jadi member yang memperpanjang lebih awal tidak kehilangan sisa masa.
 *
 * Untuk member baru, pembayaran lisensi pertama ADALAH pembayaran join
 * (pengganti fee join lama): akun sekaligus disetujui + Pro persis seperti
 * approveMembershipPaymentRow, supaya ia bisa login. Ini hanya berlaku
 * untuk akun MONTHLY_LICENSE (pembayaran lisensi tidak pernah dibuat
 * untuk member existing/admin), dan pada perpanjangan statement-nya no-op
 * (approved/pro_since dipertahankan). Semua tabel *_balance/*_topup
 * existing tetap tidak disentuh.
 */
export function approveLicensePaymentRow(id: number | string, source = 'manual', paidAmount?: number): LicenseActivationResult {
  const pid = Number(id)
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, reason: 'id_tidak_valid' }
  const payment = db.prepare(
    'SELECT lp.id, lp.user_id, lp.status, lp.amount, lp.amount_total, u.email, u.name, u.role FROM license_payments lp JOIN users u ON u.id = lp.user_id WHERE lp.id = ?',
  ).get(pid) as
    | { id: number; user_id: number; status: string; amount: number; amount_total: number | null; email: string; name: string; role: string }
    | undefined
  if (!payment) return { ok: false, reason: 'tidak_ditemukan' }
  if (payment.status === 'approved') return { ok: false, reason: 'sudah_approve' }
  if (payment.status !== 'pending') return { ok: false, reason: 'sudah_diproses' }

  const paid = Math.round(paidAmount && paidAmount > 0 ? paidAmount : payment.amount_total || payment.amount || 0)

  const current = (() => {
    try {
      return db.prepare('SELECT period_end FROM license_memberships WHERE user_id = ?').get(payment.user_id) as { period_end: string | null } | undefined
    } catch {
      return undefined
    }
  })()
  const now = new Date()
  const currentEnd = parseDbDate(current?.period_end)
  const periodStart = currentEnd && currentEnd > now ? currentEnd : now
  const periodEnd = new Date(periodStart.getTime() + LICENSE_PERIOD_DAYS * 24 * 60 * 60 * 1000)
  const startText = formatDbDate(periodStart)
  const endText = formatDbDate(periodEnd)

  let bonusAmount = 0
  let alreadyClaimed = false
  db.transaction(() => {
    // Klaim pending -> approved adalah gerbang idempotensi aktivasi: proses
    // lain yang memenangkan race membuat update ini 0 baris, dan seluruh
    // efek samping (periode, komisi, bonus) dilewati.
    const claimed = db.prepare(
      "UPDATE license_payments SET status = 'approved', paid_amount = ?, paid_at = CURRENT_TIMESTAMP, period_start = ?, period_end = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'",
    ).run(paid || null, startText, endText, pid)
    if (claimed.changes === 0) {
      alreadyClaimed = true
      return
    }
    // Bonus member baru dinilai SEBELUM upsert membership di bawah mengubah
    // kind menjadi MONTHLY_LICENSE. Transaksi bersarang = savepoint:
    // kegagalan bonus tidak membatalkan aktivasi lisensi, dan tidak
    // meninggalkan grant setengah jadi. Komisi referral tidak berubah.
    try {
      bonusAmount = db.transaction(() => grantNewMemberBonusForLicensePayment(pid, payment.user_id))()
    } catch (e) {
      console.warn('[license] bonus member baru gagal:', e)
      bonusAmount = 0
    }
    db.prepare(
      `INSERT INTO license_memberships (user_id, kind, status, period_start, period_end, updated_at)
       VALUES (?, 'MONTHLY_LICENSE', 'ACTIVE', ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id) DO UPDATE SET kind = 'MONTHLY_LICENSE', status = 'ACTIVE',
         period_start = excluded.period_start, period_end = excluded.period_end, updated_at = CURRENT_TIMESTAMP`,
    ).run(payment.user_id, startText, endText)
    // Join member baru: lunas lisensi pertama = akun aktif + Pro (bukan
    // hanya lisensi) — sama seperti pembayaran join lama. COALESCE menjaga
    // pro_since asli pada perpanjangan berikutnya.
    db.prepare(
      "UPDATE users SET approved = 1, email_verified = 1, plan = 'pro', pro_since = COALESCE(pro_since, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND role <> 'admin'",
    ).run(payment.user_id)
    // Komisi afiliasi 25% dari lisensi pertama (join member baru lewat
    // referral) — di dalam transaksi yang sama supaya atomik; perpanjangan
    // berikutnya tidak menghasilkan komisi (dijaga di fungsi komisi).
    // Kegagalan komisi TIDAK boleh membatalkan aktivasi lisensi.
    try {
      const komisiJoin = creditCommissionForLicensePayment(pid, source)
      // Perpanjangan lisensi (bukan join pertama) tetap memberi komisi berulang
      // 25% dari nominal yang dibayar.
      if (!komisiJoin) {
        creditRecurringCommission({
          txKey: `license_payments:${pid}`, refTable: 'license_payments', refId: pid,
          userId: payment.user_id, grossAmount: Number(payment.amount) || 0,
          transactionType: 'Perpanjangan Lisensi Bulanan', source: source || 'manual',
        })
      }
    } catch (e) {
      console.warn('[affiliate] komisi lisensi gagal:', e)
    }
  })()

  if (alreadyClaimed) return { ok: false, reason: 'sudah_approve' }

  const endLabel = periodEnd.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const bonusLabel = bonusAmount > 0 ? ` Bonus saldo member baru Rp ${bonusAmount.toLocaleString('id-ID')} juga sudah masuk ke saldo ARKX Nxbot kamu.` : ''

  void sendEmail({
    to: payment.email,
    subject: 'Lisensi Bulanan Aktif — ARKXMotion Studio ✅',
    text: `Halo ${payment.name},\n\nPembayaran lisensi bulanan kamu telah diterima dan lisensi aktif sampai ${endLabel}. Semua fitur generate sudah terbuka.${bonusLabel}\n\nBuka: ${appUrl()}/license\n— ARKXMotion Studio`,
    html: `<p>Halo <b>${payment.name}</b>,</p><p>Pembayaran <b>lisensi bulanan</b> kamu diterima. Lisensi aktif sampai <b>${endLabel}</b> dan semua fitur generate sudah terbuka.${bonusLabel}</p><p><a href="${appUrl()}/license" style="background:#d4a017;color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700">Buka Lisensi Saya</a></p>`,
  }).catch((e) => console.warn('[license] email gagal:', e?.message || e))

  notifyUsers('Lisensi Bulanan Aktif ✅', `Pembayaran lisensi kamu disetujui — lisensi aktif sampai ${endLabel}.${bonusLabel}`, 'success', payment.user_id)
  if (bonusAmount > 0) {
    notifyUsers('Bonus Member Baru 🎁', `Saldo ARKX Nxbot kamu bertambah Rp ${bonusAmount.toLocaleString('id-ID')} — cukup untuk video Product Showcase pertamamu. Lihat riwayatnya di halaman saldo ARKX Nxbot.`, 'success', payment.user_id)
  }
  notifyUsers('Lisensi Bulanan Masuk (auto)', `Member ${payment.name} (${payment.email}) — license_payments #${pid} aktif sampai ${endText} (${source}).`, 'success', null)

  logLicenseVerify({ source, refId: pid, amount: paid, action: 'auto_activated', detail: `Lisensi aktif sampai ${endText}` })
  return { ok: true, email: payment.email, name: payment.name, userId: payment.user_id, periodEnd: endText, bonusAmount }
}

export interface LifetimeUpgradeResult {
  ok: boolean
  reason?: string
  userId?: number
  amount?: number
  email?: string
  name?: string
}

export interface LifetimeCandidate {
  userId: number
  email: string
  name: string
  status: string
  isActive: boolean
  periodStart: string | null
  periodEnd: string | null
}

/**
 * Ubah member MONTHLY_LICENSE menjadi LIFETIME — upgrade MANUAL pilihan
 * admin: user membayar langsung ke admin di luar gateway, admin approve di
 * sini setelah pembayaran diterima. Sekali approve, kind berubah permanen
 * menjadi LIFETIME (aktif selamanya, period_end NULL, guard tidak pernah
 * mengunci). Hanya untuk akun yang memang sedang MONTHLY_LICENSE; member
 * existing/admin ditolak. Setiap approve tercatat di lifetime_upgrades.
 */
export function approveLifetimeUpgrade(
  userId: number,
  adminUserId: number,
  opts: { amount?: number; note?: string } = {},
): LifetimeUpgradeResult {
  const uid = Number(userId)
  if (!Number.isInteger(uid) || uid <= 0) return { ok: false, reason: 'id_tidak_valid' }
  const user = db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(uid) as
    | { id: number; email: string; name: string; role: string }
    | undefined
  if (!user) return { ok: false, reason: 'tidak_ditemukan' }
  if (user.role === 'admin') return { ok: false, reason: 'admin_dikecualikan' }

  const row = db.prepare('SELECT kind FROM license_memberships WHERE user_id = ?').get(uid) as
    | { kind: string }
    | undefined
  if (!row || (row.kind !== 'MONTHLY_LICENSE' && row.kind !== 'LIFETIME')) {
    return { ok: false, reason: 'bukan_monthly_license' }
  }
  if (row.kind === 'LIFETIME') return { ok: false, reason: 'sudah_lifetime' }

  const amount = opts.amount && opts.amount > 0 ? Math.round(opts.amount) : getLifetimeFee()
  let auditId = 0
  try {
    db.transaction(() => {
      const upd = db.prepare(
        "UPDATE license_memberships SET kind = 'LIFETIME', status = 'ACTIVE', period_end = NULL, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND kind = 'MONTHLY_LICENSE'",
      ).run(uid)
      if (!upd.changes) throw new Error('sudah_lifetime')
      const ins = db.prepare('INSERT INTO lifetime_upgrades (user_id, amount, admin_id, note) VALUES (?, ?, ?, ?)')
        .run(uid, amount, adminUserId, String(opts.note || '').trim().slice(0, 300))
      auditId = Number(ins.lastInsertRowid)
    })()
  } catch (e: any) {
    if (String(e?.message || '') === 'sudah_lifetime') return { ok: false, reason: 'sudah_lifetime' }
    throw e
  }

  notifyUsers(
    'Upgrade Lifetime Aktif ♾️',
    'Lisensi bulanan kamu diubah menjadi LIFETIME oleh admin — tidak ada lagi masa berlaku atau perpanjangan. Semua fitur generate terbuka selamanya.',
    'success',
    uid,
  )
  try {
    db.prepare(
      'INSERT INTO payment_verify_log (source, ref_table, ref_id, amount, action, email_from, email_subject, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('manual-admin', 'lifetime_upgrades', auditId, amount, 'lifetime_approved', '', '', `Upgrade lifetime ${user.name} (${user.email}) oleh admin #${adminUserId}`)
  } catch (e) {
    console.warn('[license] log lifetime gagal:', e)
  }
  return { ok: true, userId: uid, amount, email: user.email, name: user.name }
}

/** Kandidat upgrade lifetime: akun MONTHLY_LICENSE saja (cari email/nama/id). */
export function listLifetimeCandidates(q: string, limit = 20): LifetimeCandidate[] {
  const query = String(q || '').trim()
  const lim = Math.min(50, Math.max(1, Math.floor(limit) || 20))
  const rows = db.prepare(
    `SELECT u.id, u.email, u.name
       FROM license_memberships lm JOIN users u ON u.id = lm.user_id
      WHERE lm.kind = 'MONTHLY_LICENSE'
        AND (u.email LIKE ? OR u.name LIKE ? OR CAST(u.id AS TEXT) = ?)
      ORDER BY lm.period_end ASC, u.id ASC
      LIMIT ?`,
  ).all(`%${query}%`, `%${query}%`, query, lim) as Array<{ id: number; email: string; name: string }>
  return rows.map((r) => {
    const state = getLicenseState(r.id)
    return {
      userId: r.id,
      email: r.email,
      name: r.name,
      status: state.status,
      isActive: state.isActive,
      periodStart: state.periodStart,
      periodEnd: state.periodEnd,
    }
  })
}

/** Tolak pembayaran lisensi pending (jalur manual admin). */
export function rejectLicensePaymentRow(id: number | string, adminNote = '', source = 'manual'): LicenseActivationResult {
  const pid = Number(id)
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, reason: 'id_tidak_valid' }
  const payment = db.prepare(
    'SELECT lp.id, lp.user_id, lp.status, u.email, u.name FROM license_payments lp JOIN users u ON u.id = lp.user_id WHERE lp.id = ?',
  ).get(pid) as { id: number; user_id: number; status: string; email: string; name: string } | undefined
  if (!payment) return { ok: false, reason: 'tidak_ditemukan' }
  if (payment.status !== 'pending') return { ok: false, reason: 'sudah_diproses' }

  db.prepare(
    "UPDATE license_payments SET status = 'rejected', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'",
  ).run(String(adminNote || '').slice(0, 500), pid)

  notifyUsers('Pembayaran Lisensi Ditolak', `Pembayaran lisensi kamu ditolak${adminNote ? `: ${adminNote}` : '.'} Silakan bayar ulang dari halaman Lisensi.`, 'error', payment.user_id)
  logLicenseVerify({ source, refId: pid, action: 'rejected', detail: String(adminNote || '').slice(0, 300) })
  return { ok: true, email: payment.email, name: payment.name, userId: payment.user_id }
}
