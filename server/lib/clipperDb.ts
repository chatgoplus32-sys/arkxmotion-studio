/**
 * Tabel & helper fitur Clipper (cuplik.online).
 *
 * Tabel dibuat di sini (CREATE TABLE IF NOT EXISTS) — bukan di `server/db.ts`
 * inti — supaya fitur baru tidak menyentuh migrasi bersama. Dipanggil saat
 * modul route Clipper dimuat, jadi tabel selalu ada sebelum handler jalan.
 *
 * Saldo Clipper (Rupiah) TERPISAH dari wallet provider lain. Analisis
 * (`/plans`) gratis; hanya render yang menagih. Paket Unlimited harian
 * membebaskan sejumlah klip per hari selama masa berlaku.
 */
import db from '../db.js'
import { findClipperUnlimitedPackage } from '../../shared/pricing.js'

let ensured = false

/** Buat semua tabel Clipper sekali per proses (idempoten). */
export function ensureClipperTables(): void {
  if (ensured) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS clipper_balance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL,
      balance INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS clipper_topup (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'balance' CHECK(kind IN ('balance', 'unlimited')),
      days INTEGER NOT NULL DEFAULT 0,
      package_slug TEXT NOT NULL DEFAULT '',
      unique_code INTEGER NOT NULL DEFAULT 0,
      amount_total INTEGER,
      pay_ref TEXT NOT NULL DEFAULT '',
      paid_amount INTEGER,
      paid_at DATETIME,
      proof_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      admin_note TEXT NOT NULL DEFAULT '',
      started_at DATETIME,
      expires_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS clipper_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'render',
      ref_id TEXT NOT NULL DEFAULT '',
      amount INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'used' CHECK(status IN ('used', 'refunded')),
      note TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS clipper_unlimited (
      user_id INTEGER PRIMARY KEY,
      expires_at DATETIME,
      daily_quota INTEGER NOT NULL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS clipper_unlimited_usage (
      user_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      clips INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, day),
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  ensured = true
}

/** Pastikan baris saldo ada; kembalikan saldo saat ini. */
export function ensureClipperBalance(userId: number): number {
  const row = db.prepare('SELECT balance FROM clipper_balance WHERE user_id = ?').get(userId) as { balance: number } | undefined
  if (row) return row.balance
  db.prepare('INSERT INTO clipper_balance (user_id, balance) VALUES (?, 0)').run(userId)
  return 0
}

/**
 * Kunci hari kuota unlimited — memakai zona WIB supaya "hari ini" di UI sama
 * dengan hari yang dihitung server (SQLite menyimpan waktu UTC).
 */
export function clipperDayKey(now: number = Date.now()): string {
  return new Date(now + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** Hari (WIB) dari DATETIME SQLite yang tersimpan tanpa penanda zona. */
function dayKeyOfSqlite(datetime: string): string {
  const ms = new Date(String(datetime).replace(' ', 'T') + 'Z').getTime()
  return clipperDayKey(Number.isFinite(ms) ? ms : Date.now())
}

export interface ClipperUnlimitedStatus {
  active: boolean
  expires_at: string | null
  daily_quota: number
  used_today: number
  remaining_today: number
}

/** Status paket unlimited harian milik satu wallet. */
export function clipperUnlimitedStatus(userId: number): ClipperUnlimitedStatus {
  const kosong: ClipperUnlimitedStatus = { active: false, expires_at: null, daily_quota: 0, used_today: 0, remaining_today: 0 }
  const row = db.prepare('SELECT expires_at, daily_quota FROM clipper_unlimited WHERE user_id = ?').get(userId) as
    | { expires_at: string | null; daily_quota: number }
    | undefined
  if (!row?.expires_at) return kosong
  const end = new Date(String(row.expires_at).replace(' ', 'T') + 'Z').getTime()
  if (!Number.isFinite(end) || end <= Date.now()) return { ...kosong, expires_at: row.expires_at, daily_quota: row.daily_quota || 0 }
  const day = clipperDayKey()
  const used = (db.prepare('SELECT clips FROM clipper_unlimited_usage WHERE user_id = ? AND day = ?').get(userId, day) as { clips: number } | undefined)?.clips || 0
  const quota = row.daily_quota || 0
  return {
    active: true,
    expires_at: row.expires_at,
    daily_quota: quota,
    used_today: used,
    remaining_today: Math.max(0, quota - used),
  }
}

/** DATETIME SQLite (UTC, 'YYYY-MM-DD HH:MM:SS') dari epoch milidetik. */
function sqliteDatetime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

function sisaHari(expiresAt: string | null): number {
  if (!expiresAt) return 0
  const end = new Date(String(expiresAt).replace(' ', 'T') + 'Z').getTime()
  if (!Number.isFinite(end)) return 0
  return Math.max(0, Math.ceil((end - Date.now()) / 86400000))
}

export interface ClipperActivationResult {
  name: string
  expires_at: string | null
  days_left: number
  days: number
  daily_quota: number
}

/**
 * Aktifkan baris `clipper_topup` kind='unlimited' (approve admin / VelianPay).
 *
 * Keputusan Lead: pembelian saat paket masih aktif MENUMPUK dari expiry
 * terJAUH, bukan reset. Satu baris `clipper_unlimited` per user, jadi expiry
 * baru = max(sekarang, expiry lama) + durasi paket.
 */
export function activateClipperUnlimited(topup: any, adminNote: string): ClipperActivationResult {
  const id: number = topup.id
  const userId: number = topup.user_id
  const pkg = findClipperUnlimitedPackage(topup.package_slug)
  const days = Number(topup.days) || pkg?.days || 1
  const quota = pkg?.dailyQuota ?? 0

  const prior = db.prepare('SELECT expires_at FROM clipper_unlimited WHERE user_id = ?').get(userId) as { expires_at: string | null } | undefined
  const priorMs = prior?.expires_at ? new Date(String(prior.expires_at).replace(' ', 'T') + 'Z').getTime() : 0
  const baseMs = Math.max(Date.now(), Number.isFinite(priorMs) ? priorMs : 0)
  const expiresAt = sqliteDatetime(baseMs + days * 86400000)

  db.transaction(() => {
    db.prepare(`
      INSERT INTO clipper_unlimited (user_id, expires_at, daily_quota, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id) DO UPDATE SET
        expires_at = excluded.expires_at,
        daily_quota = excluded.daily_quota,
        updated_at = CURRENT_TIMESTAMP
    `).run(userId, expiresAt, quota)

    db.prepare(`
      UPDATE clipper_topup
         SET status = 'approved', admin_note = ?, started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
             expires_at = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?
    `).run(adminNote || '', expiresAt, id)
  })()

  return {
    name: pkg?.label || `Unlimited Clipper ${days} hari`,
    expires_at: expiresAt,
    days_left: sisaHari(expiresAt),
    days,
    daily_quota: quota,
  }
}

/** Key hari kuota unlimited dari sebuah baris usage (untuk mengembalikan jatah). */
export function unlimitedUsageDay(usage: { created_at?: string | null }): string {
  return usage.created_at ? dayKeyOfSqlite(usage.created_at) : clipperDayKey()
}

// Tabel dibuat begitu modul ini dimuat: `nextUniqueCode`/`approveTopupRef` di
// qrisPayment menyentuh semua tabel QRIS_TABLES (termasuk clipper_topup), jadi
// tabelnya harus ada walau route Clipper belum pernah dipanggil.
ensureClipperTables()
