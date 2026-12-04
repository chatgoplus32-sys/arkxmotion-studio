// ─── Migrasi saldo RunningHub → Kie AI (1:1 Rupiah) ────────────────────────
// RunningHub KOID: saldo member yang sudah top up RunningHub dipindahkan ke
// saldo Kie AI supaya member bisa langsung generate Motion Control Kie.
// Keputusan James (2026-12-04):
//   - konversi 1:1 Rupiah (saldo RunningHub dalam Rp → saldo Kie dalam Rp,
//     jumlah sama persis);
//   - wallet Kie dalam Rupiah;
//   - saldo RunningHub DI-NOL-KAN setelah migrasi.
// Migrasi ini HANYA dijalankan admin lewat POST /api/kie-wallet/migrate
// (per user / daftar user) atau POST /api/kie-wallet/migrate-all (semua
// member bersaldo, per batch — lihat migrateAllRunningHubToKie di bawah).
// Bukan otomatis saat deploy, bukan saat server boot. Fungsinya di sini
// murni logika + transaksi supaya bisa dites dengan SQLite sementara.
//
// Jaminan:
//   - transaksional: kredit Kie + baris topup approved + baris audit +
//     peng-nol-an RunningHub terjadi dalam SATU transaksi;
//   - idempotent: satu user hanya bisa dimigrasi sekali — baris audit
//     'completed' dengan idempotency_key `rh2kie:<user_id>` membuat
//     pemanggilan kedua mengembalikan { already: true } tanpa mengubah saldo;
//   - teraudit: setiap migrasi mencatat admin yang menjalankan, jumlah
//     sumber & tujuan, kurs, dan waktu.
import db from '../db.js'

export const KIE_MIGRATION_RATE = '1:1'

export function kieMigrationIdempotencyKey(userId: number): string {
  return `rh2kie:${userId}`
}

export interface KieMigrationResult {
  already: boolean
  /** true bila ada saldo yang benar-benar dipindahkan (> 0). */
  migrated: boolean
  userId: number
  runninghubAmount: number
  kieAmount: number
  rate: string
  kieBalance: number
  runninghubBalance: number
}

/**
 * Migrasi satu user. Saldo RunningHub 0 (dan belum pernah dimigrasi) =
 * tidak ada yang dipindahkan — tetap dicatat sebagai baris audit supaya
 * pemanggilan berikutnya tidak mengulang dan admin bisa melihat jejaknya.
 */
export function migrateRunningHubToKie(userId: number, adminId: number | null, note = ''): KieMigrationResult {
  const uid = Number(userId)
  if (!Number.isInteger(uid) || uid <= 0) throw new Error('Member tidak valid')
  const key = kieMigrationIdempotencyKey(uid)

  const existing = db.prepare(
    "SELECT * FROM kie_balance_migrations WHERE idempotency_key = ? AND status = 'completed'",
  ).get(key) as { runninghub_amount: number; kie_amount: number } | undefined
  if (existing) {
    const kie = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(uid) as { balance: number } | undefined
    const rh = db.prepare('SELECT balance FROM runninghub_balance WHERE user_id = ?').get(uid) as { balance: number } | undefined
    return {
      already: true,
      migrated: false,
      userId: uid,
      runninghubAmount: existing.runninghub_amount,
      kieAmount: existing.kie_amount,
      rate: KIE_MIGRATION_RATE,
      kieBalance: kie?.balance ?? 0,
      runninghubBalance: rh?.balance ?? 0,
    }
  }

  const hasil = db.transaction(() => {
    const rh = db.prepare('SELECT balance FROM runninghub_balance WHERE user_id = ?').get(uid) as { balance: number } | undefined
    const jumlah = Math.max(0, Math.round(Number(rh?.balance) || 0))

    if (jumlah > 0) {
      const kie = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(uid) as { balance: number } | undefined
      if (!kie) db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, ?)').run(uid, jumlah)
      else db.prepare('UPDATE kie_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(jumlah, uid)

      db.prepare(
        "INSERT INTO kie_topup (user_id, amount, status, proof_note, admin_note) VALUES (?, ?, 'approved', '[migrasi-runninghub]', ?)",
      ).run(uid, jumlah, note || 'Migrasi saldo RunningHub (KOID) ke Kie AI 1:1 Rupiah')
    }

    db.prepare(
      `INSERT INTO kie_balance_migrations (user_id, idempotency_key, runninghub_amount, kie_amount, rate, status, admin_id, note)
       VALUES (?, ?, ?, ?, ?, 'completed', ?, ?)`,
    ).run(uid, key, jumlah, jumlah, KIE_MIGRATION_RATE, adminId, note || '')

    // Nol-kan saldo sumber di transaksi yang sama — tidak ada jendela di mana
    // saldo sudah masuk Kie tapi RunningHub masih bisa dipakai.
    if (rh) {
      db.prepare('UPDATE runninghub_balance SET balance = 0, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(uid)
    }

    const kieAkhir = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(uid) as { balance: number } | undefined
    return {
      already: false,
      migrated: jumlah > 0,
      userId: uid,
      runninghubAmount: jumlah,
      kieAmount: jumlah,
      rate: KIE_MIGRATION_RATE,
      kieBalance: kieAkhir?.balance ?? 0,
      runninghubBalance: 0,
    }
  })()
  return hasil
}

export interface KieMigrationPreview {
  /** Member dengan saldo RunningHub > 0 yang belum pernah dimigrasi. */
  toMigrateCount: number
  /** Total Rupiah yang akan dipindahkan (1:1). */
  toMigrateTotal: number
  /** Member yang sudah punya baris audit 'completed' (sudah diproses, dilewati). */
  alreadyMigratedCount: number
  /** Baris saldo RunningHub 0 yang belum pernah dimigrasi (dilewati). */
  zeroBalanceCount: number
  /** Total saldo RunningHub semua member saat ini (sebelum migrasi). */
  remainingRunninghubTotal: number
}

const MIGRATED_SQL = `EXISTS (
  SELECT 1 FROM kie_balance_migrations m
  WHERE m.user_id = b.user_id AND m.status = 'completed'
)`

/** Pratinjau migrasi semua: berapa member & berapa Rupiah yang akan pindah. */
export function getKieMigrationPreview(): KieMigrationPreview {
  const toMigrate = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(b.balance), 0) AS t
    FROM runninghub_balance b
    JOIN users u ON u.id = b.user_id
    WHERE b.balance > 0 AND NOT ${MIGRATED_SQL}
  `).get() as { c: number; t: number }
  const already = db.prepare(`
    SELECT COUNT(*) AS c FROM kie_balance_migrations WHERE status = 'completed'
  `).get() as { c: number }
  const zero = db.prepare(`
    SELECT COUNT(*) AS c
    FROM runninghub_balance b
    WHERE b.balance <= 0 AND NOT ${MIGRATED_SQL}
  `).get() as { c: number }
  const remaining = db.prepare(`
    SELECT COALESCE(SUM(balance), 0) AS t FROM runninghub_balance
  `).get() as { t: number }
  return {
    toMigrateCount: Number(toMigrate.c) || 0,
    toMigrateTotal: Number(toMigrate.t) || 0,
    alreadyMigratedCount: Number(already.c) || 0,
    zeroBalanceCount: Number(zero.c) || 0,
    remainingRunninghubTotal: Number(remaining.t) || 0,
  }
}

export interface KieMigrateAllSummary {
  /** Member yang saldonya benar-benar dipindahkan pada panggilan ini. */
  migratedCount: number
  /** Total Rupiah yang dipindahkan pada panggilan ini. */
  totalMigrated: number
  /** Member yang sudah dimigrasi sebelumnya (dilewati, dari pratinjau). */
  skippedAlready: number
  /** Baris saldo RunningHub 0 (dilewati, dari pratinjau). */
  skippedZero: number
  /** Per user yang gagal (user lain tetap diproses). */
  errors: Array<{ userId: number; error: string }>
  /** Jumlah kandidat yang diproses pada panggilan ini. */
  processedCount: number
  /** Member yang masih menunggu dimigrasi setelah panggilan ini. */
  remainingCount: number
  /** true bila masih ada yang menunggu — panggil lagi untuk batch berikut. */
  hasMore: boolean
}

/** Satu batch migrasi semua (maks 100 member per panggilan). */
export const KIE_MIGRATE_ALL_BATCH = 100

/**
 * Migrasi semua member bersaldo RunningHub > 0 yang belum pernah dimigrasi.
 * Dibatasi satu batch per panggilan supaya satu request tidak menggantung
 * terlalu lama bila member sangat banyak — pemanggil mengulang sampai
 * `hasMore` false. Per user memakai migrateRunningHubToKie, jadi jaminan
 * yang sama berlaku (1:1, transaksional per user, idempotent, RunningHub
 * di-nol-kan, teraudit). Satu user gagal tidak membatalkan user lain.
 */
export function migrateAllRunningHubToKie(
  adminId: number | null,
  note = '',
  limit = KIE_MIGRATE_ALL_BATCH,
): KieMigrateAllSummary {
  const batchLimit = Math.max(1, Math.min(KIE_MIGRATE_ALL_BATCH, Math.round(Number(limit) || KIE_MIGRATE_ALL_BATCH)))
  const preview = getKieMigrationPreview()
  const candidates = db.prepare(`
    SELECT b.user_id AS user_id, b.balance AS balance
    FROM runninghub_balance b
    JOIN users u ON u.id = b.user_id
    WHERE b.balance > 0 AND NOT ${MIGRATED_SQL}
    ORDER BY b.user_id ASC
    LIMIT ?
  `).all(batchLimit) as Array<{ user_id: number; balance: number }>

  let migratedCount = 0
  let totalMigrated = 0
  let skippedAlready = 0
  const errors: Array<{ userId: number; error: string }> = []

  for (const c of candidates) {
    try {
      const hasil = migrateRunningHubToKie(Number(c.user_id), adminId, note)
      if (hasil.already) skippedAlready += 1
      else if (hasil.migrated) {
        migratedCount += 1
        totalMigrated += hasil.kieAmount
      }
    } catch (err: any) {
      errors.push({ userId: Number(c.user_id), error: err?.message || 'Migrasi gagal' })
    }
  }

  const remaining = getKieMigrationPreview()
  return {
    migratedCount,
    totalMigrated,
    skippedAlready: preview.alreadyMigratedCount + skippedAlready,
    skippedZero: preview.zeroBalanceCount,
    errors,
    processedCount: candidates.length,
    remainingCount: remaining.toMigrateCount,
    hasMore: remaining.toMigrateCount > 0,
  }
}

/** Daftar audit migrasi (terbaru dulu) untuk halaman/endpoint admin. */
export function listKieMigrations(limit = 100) {
  return db.prepare(`
    SELECT m.*, u.email, u.name as user_name, a.email as admin_email
    FROM kie_balance_migrations m
    LEFT JOIN users u ON u.id = m.user_id
    LEFT JOIN users a ON a.id = m.admin_id
    ORDER BY m.created_at DESC
    LIMIT ?
  `).all(Math.max(1, Math.min(500, Number(limit) || 100)))
}
