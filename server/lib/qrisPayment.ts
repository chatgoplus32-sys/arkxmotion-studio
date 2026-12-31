/**
 * QRIS manual + verifikasi otomatis lewat email notifikasi bank/e-wallet.
 *
 * QRIS statis tidak punya API, jadi identitas pembayaran dipindahkan ke
 * NOMINAL: tiap pengajuan top-up diberi kode unik 3 digit (Rp 50.000 →
 * Rp 50.137). Parser email (paymentEmailWatcher) / VelianPay mengekstrak
 * nominal masuk, lalu `matchIncomingAmount` mencocokkannya ke baris pending
 * lewat `amount_total` — approve/kredit saldo berjalan tanpa campur tangan
 * admin.
 *
 * Mode per tabel (semuanya otomatis penuh):
 *  - 'credit' : wallet (CreatePulse/ARKX Nxbot saldo/ARKX SV labs/ARKX PSbot) → saldo masuk.
 *               Pengecualian: kind='unlimited' di nexabot_topup = AKTIVASI
 *               paket (penumpukan masa berlaku), bukan kredit saldo.
 *  - 'manual' : provider manual — uang masuk divalidasi lalu ditandai LUNAS
 *               + status approved otomatis; admin tinggal menyerahkan
 *               kunci/akses provider.
 */
import db from '../db.js'
import { creditRecurringCommission } from './affiliate.js'
import { alertInfo } from './alerts.js'
import { activateUnlimitedTopup } from './unlimitedActivation.js'
import { kreditPremiumTopup } from './nexabotPremium.js'
import { activateClipperUnlimited } from './clipperDb.js'
import { approveMembershipPaymentRow, approveProPaymentRow, approveAddonPaymentRow } from './membershipActivation.js'
import { arkxApiTopupCredit } from './arkxApi.js'
import { approveLicensePaymentRow } from './license.js'
import { redemptionUntukRef, tandaiPromoTerpakai } from './promoTopup.js'

// ── Registry tabel top-up yang bisa diverifikasi ──────────────────────────
interface QrisTable {
  table: string
  label: string
  mode: 'credit' | 'manual'
  balanceTable?: string
  /** Kolom baris top-up yang dikredit ke saldo ('amount' Rp / 'tokens'). */
  creditColumn?: 'amount' | 'tokens'
}

export const QRIS_TABLES: QrisTable[] = [
  { table: 'provider_topup_request', label: 'Top-up Manual Provider', mode: 'manual' },
  { table: 'createpulse_topup', label: 'Top-up CreatePulse', mode: 'credit', balanceTable: 'createpulse_balance', creditColumn: 'amount' },
  { table: 'muse_topup', label: 'Top-up MuseAI', mode: 'credit', balanceTable: 'muse_balance', creditColumn: 'amount' },
  // kind='balance' → kredit saldo; kind='unlimited' → aktivasi paket.
  { table: 'nexabot_topup', label: 'Top-up ARKX Nxbot', mode: 'credit', balanceTable: 'nexabot_balance', creditColumn: 'amount' },
  { table: 'seavi_topup', label: 'Top-up ARKX SV labs', mode: 'credit', balanceTable: 'seavi_balance', creditColumn: 'tokens' },
  { table: 'posbot_topup', label: 'Top-up ARKX PSbot', mode: 'credit', balanceTable: 'posbot_balance', creditColumn: 'amount' },
  { table: 'runninghub_topup', label: 'Top-up RunningHub', mode: 'credit', balanceTable: 'runninghub_balance', creditColumn: 'amount' },
  { table: 'kie_topup', label: 'Top-up Kie AI', mode: 'credit', balanceTable: 'kie_balance', creditColumn: 'amount' },
  { table: 'dirghi_topup', label: 'Top-up ARKX Drghi', mode: 'credit', balanceTable: 'dirghi_balance', creditColumn: 'amount' },
  { table: 'sml_topup', label: 'Top-up ARKX SML', mode: 'credit', balanceTable: 'sml_balance', creditColumn: 'amount' },
  { table: 'muller_topup', label: 'Top-up ARKX Muller', mode: 'credit', balanceTable: 'muller_balance', creditColumn: 'amount' },
  { table: 'universeai_topup', label: 'Top-up ARKX Studio', mode: 'credit', balanceTable: 'universeai_balance', creditColumn: 'amount' },
  // ARKX API reseller: saldo Rupiah partner portal.
  { table: 'arkx_api_topup', label: 'Top-up ARKX API', mode: 'credit', balanceTable: 'arkx_api_balance', creditColumn: 'amount' },
  // Clipper: kind='balance' → kredit saldo; kind='unlimited' → aktivasi paket harian.
  { table: 'clipper_topup', label: 'Top-up Clipper', mode: 'credit', balanceTable: 'clipper_balance', creditColumn: 'amount' },
  // Pembayaran member (join Pro) & upgrade Pro — aktivasi akun, bukan saldo.
  { table: 'membership_payments', label: 'Pembayaran Member (Join Pro)', mode: 'manual' },
  { table: 'pro_payments', label: 'Upgrade Pro', mode: 'manual' },
  // Add-on Akun (3 email siap pakai / 30 hari) — aktivasi periode, bukan saldo.
  { table: 'account_addon_payments', label: 'Add-on Akun (3 Email/Bulan)', mode: 'manual' },
  // Token Bank — pembayaran mengonfirmasi SEMUA order dalam satu bulk_id.
  { table: 'token_orders', label: 'Beli Token', mode: 'manual' },
  // License System V1 — pembayaran lisensi member BARU (Rp75rb/30 hari).
  // Terdaftar supaya poller/webhook VelianPay + pencocokan nominal existing
  // bisa memprosesnya; handleRow mengaktifkannya via approveLicensePaymentRow
  // yang TIDAK menyentuh saldo wallet / plan existing mana pun.
  { table: 'license_payments', label: 'Lisensi Bulanan (Member Baru)', mode: 'manual' },
]

/** Baris pending hanya dicocokkan selama jendela ini sejak diajukan. */
const MATCH_WINDOW_HOURS = 24

// ── Kode unik ─────────────────────────────────────────────────────────────
/**
 * Kode unik 3 digit yang membuat `amount_total` belum dipakai baris pending
 * lain di tabel yang sama — dua user dengan nominal sama tidak boleh saling
 * berebut satu email notifikasi.
 */
export function nextUniqueCode(amount: number): { unique_code: number; amount_total: number } {
  // better-sqlite3 tidak menerima placeholder untuk nama tabel, jadi nama
  // tabel hanya boleh datang dari QRIS_TABLES (daftar putih di atas).
  // Collision dicek ke SELURUH tabel supaya dua pengajuan beda-provider
  // tidak pernah berbagi satu nominal (pemenang pertama yang dicocokkan).
  const q = () =>
    QRIS_TABLES.map((t) => `SELECT 1 FROM ${t.table} WHERE amount_total = ? AND status = 'pending' LIMIT 1`)

  const stmts = q().map((sql) => db.prepare(sql))
  const isTaken = (total: number) => stmts.some((s) => s.get(total))
  const seen = new Set<number>()
  for (let i = 0; i < 900; i++) {
    const code = 100 + Math.floor(Math.random() * 900)
    if (seen.has(code)) continue
    seen.add(code)
    const total = amount + code
    if (!isTaken(total)) return { unique_code: code, amount_total: total }
  }
  // Jalur darurat: telusuri seluruh rentang sampai ketemu yang bebas.
  for (let code = 100; code <= 999; code++) {
    const total = amount + code
    if (!isTaken(total)) return { unique_code: code, amount_total: total }
  }
  // Semua 900 kode untuk nominal ini sedang dipakai baris pending. JANGAN
  // mengembalikan amount_total duplikat diam-diam: dua baris pending dengan
  // nominal sama membuat pencocokan pembayaran ambigu (yang salah bisa
  // ter-approve). Gagal keras supaya pengajuan ditolak dan bisa dicoba lagi
  // setelah baris pending lama kedaluwarsa/diproses.
  throw new Error(
    `Kode unik QRIS habis untuk nominal ${amount}: semua amount_total ${amount + 100}-${amount + 999} masih dipakai baris pending. Coba lagi nanti.`,
  )
}

// ── Log audit ─────────────────────────────────────────────────────────────
export function logPaymentVerify(entry: {
  source?: string
  refTable?: string
  refId?: number | null
  amount?: number
  action: string
  emailFrom?: string
  emailSubject?: string
  detail?: string
}): void {
  try {
    db.prepare(
      `INSERT INTO payment_verify_log (source, ref_table, ref_id, amount, action, email_from, email_subject, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      entry.source || 'email',
      entry.refTable || '',
      entry.refId ?? null,
      Math.round(entry.amount || 0),
      entry.action,
      (entry.emailFrom || '').slice(0, 200),
      (entry.emailSubject || '').slice(0, 300),
      (entry.detail || '').slice(0, 500),
    )
  } catch (e) {
    console.warn('[qris] Gagal menulis payment_verify_log:', e)
  }
}

// ── Notifikasi (in-app bell) + alert webhook ──────────────────────────────
function insertNotification(title: string, message: string, type: 'info' | 'success' | 'warning', target: 'users' | 'admins', userId: number | null): void {
  try {
    db.prepare('INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, ?, ?, ?)').run(
      title, message, type, target, userId,
    )
  } catch (e) {
    console.warn('[qris] Gagal menulis notifikasi:', e)
  }
}

// ── Pencocokan & approve ──────────────────────────────────────────────────
interface PendingRow {
  id: number
  user_id: number
  amount: number
  amount_total: number | null
  [key: string]: any
}

/**
 * Cocokkan nominal masuk ke baris pending. Mengembalikan ringkasan hasil
 * untuk log; kalau cocok, baris langsung diproses (kredit atau tanda lunas).
 */
export function matchIncomingAmount(
  amount: number,
  ref: IncomingRef = {},
): { action: string; table?: string; id?: number; detail: string } {
  if (!Number.isFinite(amount) || amount <= 0) return { action: 'skip_invalid', detail: 'Nominal tidak valid' }

  // Kandidat terlama dulu supaya dua pembayaran bernilai sama tidak saling
  // menyalip. Jendela 24 jam: email lama tidak boleh meng-approve baris baru.
  for (const t of QRIS_TABLES) {
    const where = [
      'amount_total = ?',
      "status = 'pending'",
      "created_at >= datetime('now', ?)",
    ].join(' AND ')
    const row = db
      .prepare(`SELECT * FROM ${t.table} WHERE ${where} ORDER BY created_at ASC LIMIT 1`)
      .get(amount, `-${MATCH_WINDOW_HOURS} hours`) as PendingRow | undefined
    if (!row) continue
    return handleRow(t, row, amount, ref)
  }

  logPaymentVerify({
    source: ref.source || 'email',
    amount,
    action: 'no_match',
    emailFrom: ref.from,
    emailSubject: ref.subject,
    detail: `Tidak ada baris pending dengan amount_total ${amount} (jendela ${MATCH_WINDOW_HOURS} jam)`,
  })
  return { action: 'no_match', detail: `Tidak ada baris pending untuk ${amount}` }
}

/**
 * Cari baris pending yang cocok dengan nominal — READ-ONLY, tanpa efek
 * samping. Dipakai email watcher (P0-11: mode notifikasi saja) untuk
 * menandai email mana yang butuh review admin; approve tetap lewat jalur
 * manual (VelianPay force-verify / /match-text / approve admin).
 */
export function findPendingRowForAmount(
  amount: number,
): { table: string; id: number; user_id: number } | null {
  if (!Number.isFinite(amount) || amount <= 0) return null
  for (const t of QRIS_TABLES) {
    const where = [
      'amount_total = ?',
      "status = 'pending'",
      "created_at >= datetime('now', ?)",
    ].join(' AND ')
    const row = db
      .prepare(`SELECT id, user_id FROM ${t.table} WHERE ${where} ORDER BY created_at ASC LIMIT 1`)
      .get(amount, `-${MATCH_WINDOW_HOURS} hours`) as { id: number; user_id: number } | undefined
    if (row) return { table: t.table, id: row.id, user_id: row.user_id }
  }
  return null
}

type IncomingRef = { from?: string; subject?: string; source?: 'email' | 'android' | 'paste' | 'velianpay' | 'qrisgate' }

/**
 * Approve baris top-up langsung dari identitas tabel+id (dipakai VelianPay:
 * webhook/polling status tahu PERSIS baris mana yang dibayar, tidak perlu
 * mencocokkan nominal). Logika kredit/tanda-lunas sama dengan pencocokan.
 */
/**
 * Token Bank: satu checkout membayar banyak token sekaligus (bulk_id).
 * Token sudah ditandai 'sold' saat order dibuat (anti-oversell); pembayaran
 * yang terverifikasi mengubah semua order dalam bulk itu jadi 'confirmed'.
 */
function confirmTokenBankBulk(
  row: PendingRow,
  paid: number,
  ref: IncomingRef,
): { action: string; table: string; id: number; detail: string } {
  const bulkId = String(row.bulk_id || '')
  const orders = bulkId
    ? db.prepare("SELECT * FROM token_orders WHERE bulk_id = ? AND user_id = ? AND status = 'pending'").all(bulkId, row.user_id) as PendingRow[]
    : [row]
  db.transaction(() => {
    for (const o of orders) {
      db.prepare(
        `UPDATE token_orders SET status = 'confirmed', paid_amount = ?, paid_at = CURRENT_TIMESTAMP,
           pay_ref = ? WHERE id = ? AND status = 'pending'`,
      ).run(paid, (ref.subject || ref.from || '').slice(0, 300), o.id)
    }
  })()
  insertNotification(
    'Token Dibeli — Siap Dipakai ✅',
    `${orders.length} token pembayarannya terverifikasi otomatis. Buka menu Beli Token → Pesanan Saya untuk mengunduh catatan token kamu.`,
    'success', 'users', row.user_id,
  )
  insertNotification(
    '💰 Token Bank Terbayar (auto)',
    `Order ${bulkId || `#${row.id}`} — ${orders.length} token, Rp ${paid.toLocaleString('id-ID')} terverifikasi via ${ref.source || 'velianpay'}.`,
    'success', 'admins', null,
  )
  logPaymentVerify({
    source: ref.source || 'velianpay', refTable: 'token_orders', refId: row.id,
    amount: paid, action: 'auto_approved',
    detail: `${orders.length} order dikonfirmasi (bulk ${bulkId || '-'})`,
  })
  return { action: 'auto_approved', table: 'token_orders', id: row.id, detail: `${orders.length} token dikonfirmasi` }
}


/** Identitas pembayar untuk notif Telegram: nama + email akun (partner
 *  portal memakai akun user tertautnya). Kegagalan lookup tidak boleh
 *  menggagalkan pembayaran — cukup user_id seperti sebelumnya. */
function infoUserAlert(row: PendingRow): Record<string, string> {
  const out: Record<string, string> = { user_id: String(row.user_id ?? '-') }
  try {
    let uid = row.user_id ? Number(row.user_id) : 0
    if (!uid && row.partner_id) {
      const pr = db.prepare('SELECT user_id FROM arkx_api_partner WHERE id = ?').get(row.partner_id) as { user_id: number | null } | undefined
      if (pr?.user_id) uid = Number(pr.user_id)
    }
    if (uid) {
      out.user_id = String(uid)
      const u = db.prepare('SELECT name, email FROM users WHERE id = ?').get(uid) as { name: string; email: string } | undefined
      if (u) {
        if (u.name) out.nama = u.name
        if (u.email) out.email = u.email
      }
    }
  } catch { /* lookup gagal: notif tetap terkirim dengan user_id */ }
  return out
}

/** Satu pintu keputusan: semaunya benar-benar otomatis penuh. */
function handleRow(
  t: QrisTable,
  row: PendingRow,
  paid: number,
  ref: IncomingRef,
): { action: string; table?: string; id?: number; detail: string } {
  sudahDikreditKomisi.clear()
  const hasil = handleRowJenis(t, row, paid, ref)
  // Komisi berulang untuk cabang yang belum memanggil helper di dalam
  // transaksinya. Helper sendiri idempoten via tx_key UNIQUE, jadi pemanggilan
  // ganda pun tidak bisa mengkredit dua kali.
  if ((hasil.action === 'auto_approved' || hasil.action === 'auto_activated') && !sudahDikreditKomisi.has(`${t.table}:${row.id}`)) {
    // membership & lisensi pertama sudah punya komisi join di fungsi lama;
    // perpanjangan lisensi & semua transaksi lain masuk komisi berulang.
    if (t.table !== 'membership_payments' && t.table !== 'license_payments') {
      db.transaction(() => creditRecurringCommission({
        txKey: `${t.table}:${row.id}`,
        refTable: t.table, refId: row.id, userId: row.user_id,
        grossAmount: Number(row.amount) || paid, transactionType: t.label, source: ref.source || 'qris',
      }))()
    }
  }
  // SATU notifikasi Telegram untuk SEMUA pembayaran lunas (topup wallet,
  // portal, unlimited, join/upgrade Pro, add-on, token bank, provider
  // manual) — terpusat di sini supaya tidak ada jalur yang lupa memberi
  // tahu admin.
  if (hasil.action === 'auto_approved' || hasil.action === 'auto_activated') {
    alertInfo('💰 Pembayaran Masuk — ARKXMOTION STUDIO', {
      jenis: t.label,
      id: String(hasil.id ?? row.id),
      nominal: `Rp ${Math.round(paid).toLocaleString('id-ID')}`,
      ...infoUserAlert(row),
      sumber: ref.source === 'velianpay' ? 'PayGateMe' : ref.source === 'qrisgate' ? 'QRISGate' : ref.source || 'gateway',
      status: hasil.action === 'auto_activated' ? 'LUNAS — paket/akun aktif otomatis' : 'LUNAS — saldo dikredit otomatis',
      detail: hasil.detail,
    })
  }
  return hasil
}

const sudahDikreditKomisi = new Set<string>()

function handleRowJenis(
  t: QrisTable,
  row: PendingRow,
  paid: number,
  ref: IncomingRef,
): { action: string; table?: string; id?: number; detail: string } {
  // Member → akun langsung Pro; Upgrade Pro → plan Pro. Keduanya kirim email
  // + notifikasi sendiri, jadi lewat wrapper di bawah (bukan approveManual).
  if (t.table === 'membership_payments') {
    const r = approveMembershipPaymentRow(row.id, ref.source || 'manual')
    return r.ok
      ? { action: 'auto_activated', table: t.table, id: row.id, detail: 'Akun Pro diaktifkan' }
      : { action: 'activate_failed', table: t.table, id: row.id, detail: r.reason || 'gagal aktivasi' }
  }
  if (t.table === 'pro_payments') {
    const r = approveProPaymentRow(row.id, ref.source || 'manual')
    return r.ok
      ? { action: 'auto_activated', table: t.table, id: row.id, detail: 'Plan Pro diaktifkan' }
      : { action: 'activate_failed', table: t.table, id: row.id, detail: r.reason || 'gagal aktivasi' }
  }
  if (t.table === 'account_addon_payments') {
    const r = approveAddonPaymentRow(row.id, ref.source || 'manual')
    return r.ok
      ? { action: 'auto_activated', table: t.table, id: row.id, detail: 'Add-on Akun aktif 30 hari' }
      : { action: 'activate_failed', table: t.table, id: row.id, detail: r.reason || 'gagal aktivasi' }
  }
  if (t.table === 'nexabot_topup' && row.kind === 'unlimited') {
    return activateUnlimitedRef(t, row, paid, ref)
  }
  if (t.table === 'nexabot_topup' && String(row.package_slug || '').startsWith('nexavids_')) {
    return activatePremiumCreditRef(t, row, paid, ref)
  }
  if (t.table === 'clipper_topup' && row.kind === 'unlimited') {
    return activateClipperRef(t, row, paid, ref)
  }
  if (t.table === 'license_payments') {
    const r = approveLicensePaymentRow(row.id, ref.source || 'manual', paid)
    return r.ok
      ? { action: 'auto_activated', table: t.table, id: row.id, detail: `Lisensi aktif sampai ${r.periodEnd}` }
      : { action: 'activate_failed', table: t.table, id: row.id, detail: r.reason || 'gagal aktivasi lisensi' }
  }
  if (t.table === 'token_orders') return confirmTokenBankBulk(row, paid, ref)
  if (t.mode === 'credit') return approveCredit(t, row, paid, ref)
  return approveManual(t, row, paid, ref)
}

/** Aktivasi Paket Unlimited otomatis saat pembayaran terverifikasi. */
function activateUnlimitedRef(
  t: QrisTable,
  row: PendingRow,
  paid: number,
  ref: IncomingRef,
): { action: string; table: string; id: number; detail: string } {
  const act = activateUnlimitedTopup(row, `Aktif otomatis (${ref.source || 'email'}) — pembayaran Rp ${Math.round(paid).toLocaleString('id-ID')}`)
  sudahDikreditKomisi.add(`${t.table}:${row.id}`)
  creditRecurringCommission({
    txKey: `nexabot_topup:${row.id}`, refTable: 'nexabot_topup', refId: row.id,
    userId: row.user_id, grossAmount: Number(row.amount) || paid, transactionType: `Paket Unlimited — ${act.name}`, source: ref.source || 'qris',
  })
  insertNotification(
    'Paket Unlimited Aktif ✅',
    `Paket ${act.name} aktif sampai ${act.expires_at || '-'} (${act.days_left} hari). Selamat menikmati!`,
    'success',
    'users',
    row.user_id,
  )
  insertNotification(
    '💰 Paket Unlimited Aktif (auto)',
    `${t.label} #${row.id} — Paket ${act.name} aktif sampai ${act.expires_at || '-'}. Pembayaran Rp ${Math.round(paid).toLocaleString('id-ID')} terverifikasi otomatis.`,
    'success',
    'admins',
    null,
  )
  logPaymentVerify({
    source: ref.source || 'email',
    refTable: t.table,
    refId: row.id,
    amount: paid,
    action: 'auto_activated',
    emailFrom: ref.from,
    emailSubject: ref.subject,
    detail: `Paket ${act.name} aktif sampai ${act.expires_at}`,
  })
  return { action: 'auto_activated', table: t.table, id: row.id, detail: `Paket ${act.name} aktif sampai ${act.expires_at}` }
}

/** Kredit Premium Credit NexaVids otomatis saat pembayaran terverifikasi. */
function activatePremiumCreditRef(
  t: QrisTable,
  row: PendingRow,
  paid: number,
  ref: IncomingRef,
): { action: string; table: string; id: number; detail: string } {
  const r = kreditPremiumTopup(row, `Aktif otomatis (${ref.source || 'email'}) — pembayaran Rp ${Math.round(paid).toLocaleString('id-ID')}`)
  creditRecurringCommission({
    txKey: `nexabot_topup:${row.id}`, refTable: 'nexabot_topup', refId: row.id,
    userId: row.user_id, grossAmount: Number(row.amount) || paid, transactionType: 'Premium Credit', source: ref.source || 'qris',
  })
  insertNotification(
    'Premium Credit NexaVids Masuk ✅',
    `${r.credits.toLocaleString('id-ID')} Premium Credit (berlaku 48 jam) sudah masuk — siap dipakai untuk NexaVids 2.0 video & gambar (0,5 kredit per generate).`,
    'success',
    'users',
    row.user_id,
  )
  insertNotification(
    '💰 Premium Credit NexaVids Masuk (auto)',
    `${t.label} #${row.id} — ${r.credits} Premium Credit terverifikasi otomatis. Pembayaran Rp ${Math.round(paid).toLocaleString('id-ID')}.`,
    'success',
    'admins',
    null,
  )
  logPaymentVerify({
    source: ref.source || 'email',
    refTable: t.table,
    refId: row.id,
    amount: paid,
    action: 'auto_activated',
    emailFrom: ref.from,
    emailSubject: ref.subject,
    detail: `${r.credits} Premium Credit NexaVids dikredit (lot 48 jam)`,
  })
  return { action: 'auto_activated', table: t.table, id: row.id, detail: `${r.credits} Premium Credit NexaVids dikredit` }
}

/** Aktivasi Paket Unlimited Clipper otomatis saat pembayaran terverifikasi. */
function activateClipperRef(
  t: QrisTable,
  row: PendingRow,
  paid: number,
  ref: IncomingRef,
): { action: string; table: string; id: number; detail: string } {
  const act = activateClipperUnlimited(row, `Aktif otomatis (${ref.source || 'email'}) — pembayaran Rp ${Math.round(paid).toLocaleString('id-ID')}`)
  sudahDikreditKomisi.add(`${t.table}:${row.id}`)
  creditRecurringCommission({
    txKey: `clipper_topup:${row.id}`, refTable: 'clipper_topup', refId: row.id,
    userId: row.user_id, grossAmount: Number(row.amount) || paid, transactionType: `Paket Unlimited Clipper — ${act.name}`, source: ref.source || 'qris',
  })
  insertNotification(
    'Paket Unlimited Clipper Aktif ✅',
    `Paket ${act.name} aktif sampai ${act.expires_at || '-'} (${act.days_left} hari). Selamat menikmati!`,
    'success',
    'users',
    row.user_id,
  )
  insertNotification(
    '💰 Paket Unlimited Clipper Aktif (auto)',
    `${t.label} #${row.id} — Paket ${act.name} aktif sampai ${act.expires_at || '-'}. Pembayaran Rp ${Math.round(paid).toLocaleString('id-ID')} terverifikasi otomatis.`,
    'success',
    'admins',
    null,
  )
  logPaymentVerify({
    source: ref.source || 'email',
    refTable: t.table,
    refId: row.id,
    amount: paid,
    action: 'auto_activated',
    emailFrom: ref.from,
    emailSubject: ref.subject,
    detail: `Paket ${act.name} aktif sampai ${act.expires_at}`,
  })
  return { action: 'auto_activated', table: t.table, id: row.id, detail: `Paket ${act.name} aktif sampai ${act.expires_at}` }
}

export function approveTopupRef(
  table: string,
  id: number,
  paid: number,
  ref: IncomingRef,
): { action: string; table?: string; id?: number; detail: string } {
  const t = QRIS_TABLES.find((x) => x.table === table)
  if (!t) return { action: 'unknown_table', detail: `Tabel tidak dikenal: ${table}` }
  const row = db.prepare(`SELECT * FROM ${t.table} WHERE id = ?`).get(id) as (PendingRow & { status: string }) | undefined
  if (row?.status === 'approved') return { action: 'already_approved', table, id, detail: 'Sudah disetujui; tidak dikredit ulang' }
  if (!row || row.status !== 'pending') return { action: 'no_pending_row', detail: `Baris ${table} #${id} tidak pending` }
  return handleRow(t, row, paid, ref)
}

/** Bayar = saldo masuk: tandai lunas + kredit saldo + beri tahu user & admin. */
function approveCredit(t: QrisTable, row: PendingRow, paid: number, ref: IncomingRef): { action: string; table: string; id: number; detail: string } {
  // Kredit yang diterima = apa yang benar-benar masuk (termasuk kode unik).
  // ARKX SV labs dikredit dalam TOKEN (kolom tokens), bukan rupiah.
  let credit = t.creditColumn === 'tokens' ? Number(row?.tokens) || 0 : paid
  // Klaim kondisional pending -> approved DI DALAM transaksi yang sama dengan
  // kredit saldo + ledger: hanya pemenang klaim (changes === 1) yang boleh
  // mengkredit. Baris yang sudah approved (retry/race) tidak dikredit ulang,
  // dan kegagalan di tengah me-rollback status maupun saldo sekaligus.
  const claimed = db.transaction((): boolean => {
    const info = db.prepare(
      `UPDATE ${t.table}
          SET status = 'approved', paid_amount = ?, paid_at = CURRENT_TIMESTAMP,
              pay_ref = ?, admin_note = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'pending'`,
    ).run(paid, (ref.subject || ref.from || '').slice(0, 300), 'Terverifikasi otomatis via email notifikasi', row.id)
    if (info.changes === 0) return false

    // Promo kode diskon: member membayar pay_base (lebih murah) tetapi
    // saldo masuk nominal PENUH. Redemption ditandai used di transaksi
    // yang sama — kuota hanya terpakai saat pembayaran sukses dan retry
    // webhook tidak bisa mengkredit/menghanguskan dua kali.
    const promoRedemption = redemptionUntukRef(t.table, row.id)
    const promoAktif = promoRedemption?.status === 'pending' ? promoRedemption : null
    if (promoAktif) {
      tandaiPromoTerpakai(t.table, row.id)
      if (t.creditColumn !== 'tokens') credit = Number(row.amount) || promoAktif.amount
    }

    if (t.table === 'arkx_api_topup') {
      // Top up pertama approved: saldo = nominal dasar - Rp50rb; berikutnya penuh.
      const arkxCredit = arkxApiTopupCredit(row as any, paid)
      credit = arkxCredit.credit
      db.prepare('UPDATE arkx_api_topup SET credit_amount = ?, is_first_topup = ? WHERE id = ?')
        .run(credit, arkxCredit.isFirst ? 1 : 0, row.id)
      // Wallet ARKX API dimiliki partner; akun portal tidak punya user_id.
      // Baris lama (partner_id kosong, user_id terisi) tetap dikredit ke
      // baris saldo user_id-nya dan ditautkan ke partner bila ada.
      const partner = row.partner_id
        ? (db.prepare('SELECT id, user_id FROM arkx_api_partner WHERE id = ?').get(row.partner_id) as { id: number; user_id: number | null } | undefined)
        : row.user_id
          ? (db.prepare('SELECT id, user_id FROM arkx_api_partner WHERE user_id = ?').get(row.user_id) as { id: number; user_id: number | null } | undefined)
          : undefined
      const bal = partner
        ? (db.prepare('SELECT id FROM arkx_api_balance WHERE partner_id = ?').get(partner.id) as { id: number } | undefined)
        : undefined
      const legacyBal = !bal && row.user_id
        ? (db.prepare('SELECT id FROM arkx_api_balance WHERE user_id = ?').get(row.user_id) as { id: number } | undefined)
        : undefined
      if (bal) {
        db.prepare('UPDATE arkx_api_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(credit, bal.id)
      } else if (legacyBal) {
        db.prepare('UPDATE arkx_api_balance SET balance = balance + ?, partner_id = COALESCE(partner_id, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(credit, partner?.id ?? null, legacyBal.id)
      } else {
        db.prepare('INSERT INTO arkx_api_balance (partner_id, user_id, balance) VALUES (?, ?, ?)')
          .run(partner?.id ?? null, row.user_id ?? partner?.user_id ?? null, credit)
      }
      const after = partner
        ? (db.prepare('SELECT balance FROM arkx_api_balance WHERE partner_id = ?').get(partner.id) as { balance: number })
        : (db.prepare('SELECT balance FROM arkx_api_balance WHERE user_id = ?').get(row.user_id) as { balance: number })
      db.prepare(
        `INSERT INTO arkx_api_ledger (user_id, partner_id, topup_id, delta, balance_after, reason)
         VALUES (?, ?, ?, ?, ?, 'topup')`,
      ).run(row.user_id ?? partner?.user_id ?? null, partner?.id ?? null, row.id, credit, after.balance)
    } else {
      const bal = db.prepare(`SELECT balance FROM ${t.balanceTable} WHERE user_id = ?`).get(row.user_id) as { balance: number } | undefined
      if (!bal) {
        db.prepare(`INSERT INTO ${t.balanceTable} (user_id, balance) VALUES (?, ?)`).run(row.user_id, credit)
      } else {
        db.prepare(`UPDATE ${t.balanceTable} SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`).run(credit, row.user_id)
      }
      // Komisi 25% dari nominal yang benar-benar dibayar (paid), di dalam
      // transaksi yang sama dengan klaim approved + kredit saldo.
      if (t.table !== 'arkx_api_topup') {
        sudahDikreditKomisi.add(`${t.table}:${row.id}`)
        creditRecurringCommission({
          txKey: `${t.table}:${row.id}`,
          refTable: t.table, refId: row.id, userId: row.user_id,
          // Komisi dari yang benar-benar dibayar: dengan promo itu pay_base,
          // bukan nominal penuh yang menjadi saldo.
          grossAmount: promoAktif ? promoAktif.pay_base : Number(row.amount) || paid,
          transactionType: t.label, source: ref.source || 'qris',
        })
      }
    }
    return true
  })()

  if (!claimed) {
    return { action: 'already_approved', table: t.table, id: row.id, detail: 'Sudah disetujui; tidak dikredit ulang' }
  }

  const unit = t.creditColumn === 'tokens' ? 'token' : 'Rupiah'
  if (row.user_id) {
    insertNotification(
      'Pembayaran Masuk — Saldo Dikredit ✅',
      `${t.label} Rp ${paid.toLocaleString('id-ID')} terverifikasi otomatis. ${credit.toLocaleString('id-ID')} ${unit} sudah masuk ke saldo kamu.`,
      'success',
      'users',
      row.user_id,
    )
  }
  insertNotification(
    '💰 Pembayaran QRIS Masuk (auto)',
    `${t.label} #${row.id} — Rp ${paid.toLocaleString('id-ID')} terverifikasi via email, saldo member sudah dikredit otomatis.`,
    'success',
    'admins',
    null,
  )

  logPaymentVerify({
    source: ref.source || 'email',
    refTable: t.table,
    refId: row.id,
    amount: paid,
    action: 'auto_approved',
    emailFrom: ref.from,
    emailSubject: ref.subject,
    detail: `Saldo dikredit ${credit} ${unit}`,
  })
  return { action: 'auto_approved', table: t.table, id: row.id, detail: `Saldo dikredit ${credit} ${unit}` }
}

/**
 * Provider manual: uang masuk tervalidasi → langsung AUTO-APPROVED (tidak ada
 * saldo untuk dikredit). Admin tinggal menyerahkan kunci/akses provider;
 * notifikasi admin memberi tahu.
 */
function approveManual(t: QrisTable, row: PendingRow, paid: number, ref: IncomingRef): { action: string; table: string; id: number; detail: string } {
  const info = db.prepare(
    `UPDATE ${t.table}
        SET status = 'approved', paid_amount = ?, paid_at = CURRENT_TIMESTAMP,
            pay_ref = ?, admin_note = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'pending'`,
  ).run(paid, (ref.subject || ref.from || '').slice(0, 300), `Pembayaran terverifikasi via ${ref.source || 'email'} — auto-approved`, row.id)
  if (info.changes === 0) {
    return { action: 'already_approved', table: t.table, id: row.id, detail: 'Sudah disetujui; tidak diproses ulang' }
  }

  insertNotification(
    'Pembayaran Diterima ✅',
    `${t.label} Rp ${paid.toLocaleString('id-ID')} sudah tervalidasi. Admin segera menyerahkan kunci/akses provider kamu.`,
    'success',
    'users',
    row.user_id,
  )
  insertNotification(
    '💰 Pembayaran Masuk (auto-approved)',
    `${t.label} #${row.id} — Rp ${paid.toLocaleString('id-ID')} terverifikasi; kunci/akses provider BELUM diserahkan — segera proses.`,
    'warning',
    'admins',
    null,
  )

  logPaymentVerify({
    source: ref.source || 'email',
    refTable: t.table,
    refId: row.id,
    amount: paid,
    action: 'auto_approved',
    emailFrom: ref.from,
    emailSubject: ref.subject,
    detail: 'Provider manual — auto-approved',
  })
  return { action: 'auto_approved', table: t.table, id: row.id, detail: 'Otomatis disetujui' }
}

// ── Parser nominal dari teks email ────────────────────────────────────────
/**
 * Ekstrak seluruh kandidat nominal Rupiah dari teks notifikasi transfer.
 * Format yang dikenal: "Rp 50.137", "Rp50137", "50.137,00", "IDR 50,137.00",
 * "sebesar Rp50.137". Pemisah ribuan (./,) dipakai untuk menebak satuan,
 * bukan asal membuang karakter.
 */
export function extractAmounts(text: string): number[] {
  const out = new Set<number>()
  const re = /(?:rp|idr|rp\.)\s*([\d][\d.,]*)/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const n = parseIdrNumber(m[1])
    if (n !== null && n >= 100) out.add(n)
  }
  // Kandidat tanpa awalan Rp (beberapa bank hanya menulis angka) — hanya
  // ambil yang punya pemisah ribuan, supaya angka tanggal/id tidak ikut.
  const bare = /(?<![\w.-])(\d{1,3}(?:[.,]\d{3})+)(?![\w-])/g
  while ((m = bare.exec(text)) !== null) {
    const n = parseIdrNumber(m[1])
    if (n !== null && n >= 100) out.add(n)
  }
  return [...out]
}

function parseIdrNumber(raw: string): number | null {
  let s = raw.replace(/\s+/g, '')
  // Buang trailing decimal jelas seperti ",00" / ".00" setelah pemisah lain.
  if (/^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})$/.test(s)) {
    s = s.replace(/[.,]\d{2}$/, '')
  } else if (/^\d+[.,]\d{2}$/.test(s) && !/^\d{1,3}[.,]\d{3}$/.test(s)) {
    // "50137.00" gaya barat → buang desimal. "50.137" tetap dipertahankan
    // sebagai ribuan karena pola 3-digit di belakang pemisah.
    s = s.replace(/[.,]\d{2}$/, '')
  }
  if (!/^\d+$/.test(s)) {
    // Sisa kasus: buang pemisah yang TIDAK berkelompok 3 (angka acak).
    const parts = s.split(/[.,]/)
    if (parts.length > 1 && parts.slice(1).every((p) => p.length === 3)) {
      s = parts.join('')
    } else {
      s = s.replace(/[.,]/g, '')
    }
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
