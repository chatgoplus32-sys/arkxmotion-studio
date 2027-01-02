/**
 * Migrasi CHECK velianpay_payment: database produksi lama tidak memuat
 * 'paid_late' di CHECK status, sehingga UPDATE paid_late selalu melempar
 * constraint error (uang lunas setelah checkout ditutup tidak tertandai,
 * notifikasi/log sesudahnya tidak jalan). Boot server harus membangun
 * ulang tabel sekali dengan data + qris_image utuh.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(os.tmpdir(), `arkxmotion-paidlate-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })

const requireRepo = createRequire(path.join(__dirname, '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

// Skema lama persis sebelum perbaikan (CHECK tanpa paid_late, qris_image
// hasil ALTER belakangan) + satu baris checkout expired.
{
  const lama = new Database(DB_PATH)
  lama.exec(`
    CREATE TABLE velianpay_payment (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL UNIQUE,
      payment_id TEXT NOT NULL DEFAULT '',
      ref_table TEXT NOT NULL,
      ref_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      base_amount INTEGER NOT NULL,
      unique_code INTEGER NOT NULL DEFAULT 0,
      payable_amount INTEGER NOT NULL,
      checkout_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid', 'expired', 'failed', 'cancelled', 'canceled')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      paid_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    ALTER TABLE velianpay_payment ADD COLUMN qris_image TEXT NOT NULL DEFAULT '';
    INSERT INTO velianpay_payment
      (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, status, qris_image)
    VALUES
      ('qrisgate-muller_topup-1-a0', 'trx_lama', 'muller_topup', 1, 42, 50000, 7, 50007, 'https://qrisgate.web.id/pay/trx_lama', 'expired', 'data:image/png;base64,LAMA');
  `)
  lama.close()
}

process.env.ARKXMOTION_DB_PATH = DB_PATH
const { default: db } = await import('../server/db.js')
after(() => {
  db.close()
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('boot membangun ulang CHECK: data utuh dan paid_late bisa ditulis', () => {
  const row = db.prepare('SELECT * FROM velianpay_payment WHERE order_id = ?')
    .get('qrisgate-muller_topup-1-a0') as any
  assert.ok(row, 'baris checkout lama tidak hilang saat migrasi')
  assert.equal(row.status, 'expired')
  assert.equal(row.payable_amount, 50007)
  assert.equal(row.qris_image, 'data:image/png;base64,LAMA', 'kolom qris_image ikut terbawa')

  const info = db.prepare("UPDATE velianpay_payment SET status = 'paid_late' WHERE id = ?").run(row.id)
  assert.equal(info.changes, 1, 'paid_late lolos CHECK sesudah migrasi')

  const definisi = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'velianpay_payment'",
  ).get() as { sql: string }
  assert.match(definisi.sql, /'paid_late'/)
  const indeks = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'velianpay_payment'",
  ).all() as Array<{ name: string }>
  assert.ok(indeks.some((i) => i.name === 'idx_velianpay_payment_status'), 'indeks status dibuat ulang')
  assert.ok(indeks.some((i) => i.name === 'idx_velianpay_payment_ref'), 'indeks ref dibuat ulang')
})
