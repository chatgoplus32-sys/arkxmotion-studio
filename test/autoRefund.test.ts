// ─── Refund otomatis dari Sisi Server saat gagal SEBELUM job terbentuk ──────
// Sampai 15 Nov 2026, pengembalian saldo/token hanya terjadi kalau FRONTEND
// memanggil /refund. Itu menjadikan saldo member bergantung pada halaman "ingat"
// memanggilnya di jalur gagal — dan member menutup tab / restart / bug di catch
// artinya saldo terpotong tanpa job sama sekali.
//
// Sekarang server mengembalikan saldonya sendiri di titik pelepasan tiket:
//   - settleTicket (Seavi/Posbot/RunningHub): upstream menolak sebelum job
//     (429/400/401/403/404/409/422, atau 503 "coba lagi") → saldo/token
//     dikembalikan otomatis, tidak menunggu klien;
//   - autoRefundUsage: idempoten — refund ganda (klien DAN server) tidak pernah
//     menggandakan saldo, pemanggilan sesudah usage `refunded` = no-op;
//   - 5xx/timeout sengaja TIDAK direfund di relay: job bisa saja sudah terbentuk.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-autorefund-${process.pid}-${Date.now()}.db`)
const PREFIX_DB_TES = 'arkxmotion-autorefund-'
function bersihkanSisaDbTes() {
  let nama: string[]
  try {
    nama = fs.readdirSync(os.tmpdir())
  } catch {
    return // tmpdir tidak terbaca — bukan tugas tes ini
  }
  const batas = Date.now() - 60 * 60 * 1000
  for (const n of nama) {
    if (!n.startsWith(PREFIX_DB_TES)) continue
    const p = path.join(os.tmpdir(), n)
    try {
      if (fs.statSync(p).mtimeMs > batas) continue // masih ditulis run lain
      fs.rmSync(p, { force: true })
    } catch {
      /* terkunci atau sudah hilang — abaikan */
    }
  }
}
bersihkanSisaDbTes()
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })

process.env.ARKXMOTION_DB_PATH = DB_PATH

const { createRequire } = await import('node:module')
const requireRepo = createRequire(path.join(__dirname, '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

const { settleTicket } = await import('../server/lib/providerRelay.js')
const { autoRefundUsage } = await import('../server/lib/autoRefund.js')

function jalankanSql(sql: string, ...args: unknown[]) {
  const db = new Database(DB_PATH)
  const info = db.prepare(sql).run(...args)
  db.close()
  return info
}

function bacaSql<T = any>(sql: string, ...args: unknown[]): T[] {
  const db = new Database(DB_PATH)
  const rows = db.prepare(sql).all(...args) as T[]
  db.close()
  return rows
}

const MEMBER = 5101
const TABEL = {
  seavi: { usage: 'seavi_usage', balance: 'seavi_balance', cost: 2 },
  posbot: { usage: 'posbot_usage', balance: 'posbot_balance', cost: 1000 },
  runninghub: { usage: 'runninghub_usage', balance: 'runninghub_balance', cost: 1500 },
} as const

function seedUsage(provider: keyof typeof TABEL, userId: number, cost?: number) {
  const spec = TABEL[provider]
  const harga = cost ?? spec.cost
  const info = jalankanSql(
    `INSERT INTO ${spec.usage} (user_id, model, cost, units, batch_id, status) VALUES (?, 'uji', ?, 1, ?, 'used')`,
    userId,
    harga,
    `b-${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  )
  return Number(info.lastInsertRowid)
}

function seedBalance(provider: keyof typeof TABEL, userId: number, balance: number) {
  jalankanSql(`INSERT INTO ${TABEL[provider].balance} (user_id, balance) VALUES (?, ?)`, userId, balance)
}

function saldo(provider: keyof typeof TABEL, userId: number) {
  return bacaSql<{ balance: number }>(
    `SELECT balance FROM ${TABEL[provider].balance} WHERE user_id = ?`,
    userId,
  )[0]?.balance
}

function statusUsage(provider: keyof typeof TABEL, usageId: number) {
  return bacaSql<{ status: string }>(
    `SELECT status FROM ${TABEL[provider].usage} WHERE id = ?`,
    usageId,
  )[0]?.status
}

before(() => {
  for (const [id, email] of [
    [MEMBER, 'member-autorefund@test.local'],
    [5102, 'member2-autorefund@test.local'],
    [5103, 'member3-autorefund@test.local'],
    [5104, 'member4-autorefund@test.local'],
    [5105, 'member5-autorefund@test.local'],
    [5106, 'member6-autorefund@test.local'],
    [5107, 'member7-autorefund@test.local'],
    [5108, 'member8-autorefund@test.local'],
    [5109, 'member9-autorefund@test.local'],
    [5110, 'member10-autorefund@test.local'],
  ] as const) {
    jalankanSql(
      `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', 'user', 1)`,
      id,
      email,
    )
  }
  seedBalance('seavi', 5102, 10)
  seedBalance('posbot', 5102, 50000)
  seedBalance('runninghub', 5102, 100000)
  seedBalance('seavi', MEMBER, 1) // cost 0 case: usage dengan cost 0 tidak mengembalikan saldo
})

after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

test('Seavi: upstream 429 → token TIDAK direfund (client mengulang dengan usage_id yang sama)', () => {
  seedBalance('seavi', 5103, 10)
  const usageId = seedUsage('seavi', 5103, 2)
  settleTicket('seavi', usageId, 429, '{"ok":false,"error":"rate limited"}')
  assert.equal(saldo('seavi', 5103), 10, '429 bukan refund: client akan mengulang dengan usage_id yang sama')
  assert.equal(statusUsage('seavi', usageId), 'used', 'usage harus tetap used agar klaim ulang diterima')
})

test('PosBot: parameter ditolak (400) → saldo dikembalikan otomatis', () => {
  seedBalance('posbot', 5104, 50000)
  const usageId = seedUsage('posbot', 5104, 1000)
  settleTicket('posbot', usageId, 400, '{"error":"param salah"}')
  assert.equal(saldo('posbot', 5104), 51000, 'Rp harus kembali (+1000)')
  assert.equal(statusUsage('posbot', usageId), 'refunded')
})

test('RunningHub: forbidden (403) → saldo dikembalikan otomatis', () => {
  seedBalance('runninghub', 5105, 100000)
  const usageId = seedUsage('runninghub', 5105, 1500)
  settleTicket('runninghub', usageId, 403, '{"ok":false,"error":"forbidden"}')
  assert.equal(saldo('runninghub', 5105), 101500, 'Rp harus kembali (+1500)')
  assert.equal(statusUsage('runninghub', usageId), 'refunded')
})

test('503 "coba lagi" (pre-job) → dikembalikan; 503/500 (ambigu) → tidak', () => {
  seedBalance('runninghub', 5106, 100000)
  const usageRetry = seedUsage('runninghub', 5106)
  settleTicket('runninghub', usageRetry, 503, 'coba lagi dalam 30 detik')
  assert.equal(saldo('runninghub', 5106), 101500, '503 "coba lagi" = pre-job → harus kembali')

  const usageAmbigu = seedUsage('runninghub', 5106)
  settleTicket('runninghub', usageAmbigu, 503, 'internal error')
  assert.equal(saldo('runninghub', 5106), 101500, '503 ambigu = job mungkin sudah terbentuk → TIDAK dikembalikan')
  assert.equal(statusUsage('runninghub', usageAmbigu), 'used')

  const usageServer = seedUsage('runninghub', 5106)
  settleTicket('runninghub', usageServer, 500, '{"error":"boom"}')
  assert.equal(saldo('runninghub', 5106), 101500, '500 = job mungkin sudah terbentuk → TIDAK dikembalikan')
  assert.equal(statusUsage('runninghub', usageServer), 'used')
})

test('Job berhasil terbentuk (2xx + job id) → TIDAK dikembalikan', () => {
  const usageId = seedUsage('seavi', 5102)
  settleTicket('seavi', usageId, 200, '{"id":"sv-job-1"}')
  assert.equal(saldo('seavi', 5102), 10, 'job dibuat → tiket hangus, saldo tetap terpotong')
  assert.equal(statusUsage('seavi', usageId), 'used', 'usage tetap used (bukan refunded)')
})

test('autoRefundUsage: idempoten — pemanggilan ganda tidak menggandakan saldo', () => {
  const usageId = seedUsage('posbot', 5102)
  const pertama = autoRefundUsage('posbot_usage', 'posbot_balance', usageId)
  const kedua = autoRefundUsage('posbot_usage', 'posbot_balance', usageId)
  assert.equal(pertama.refunded, 1)
  assert.equal(pertama.amount, 1000)
  assert.equal(pertama.status, 'refunded')
  assert.equal(kedua.refunded, 0, 'refund ganda harus no-op')
  assert.equal(kedua.amount, 0)
  assert.equal(kedua.status, 'already_refunded', 'sudah refunded dibedakan dari tidak ditemukan')
  assert.equal(saldo('posbot', 5102), 51000, 'saldo tidak boleh bertambah dua kali')
})

test('autoRefundUsage: usage cost 0 → usage refunded, saldo tetap', () => {
  const usageId = seedUsage('seavi', MEMBER, 0)
  const sebelum = saldo('seavi', MEMBER)
  const hasil = autoRefundUsage('seavi_usage', 'seavi_balance', usageId)
  assert.equal(hasil.refunded, 1, 'usage cost 0 tetap ditandai refunded')
  assert.equal(hasil.amount, 0, 'tidak ada uang yang kembali')
  assert.equal(saldo('seavi', MEMBER), sebelum, 'saldo tidak boleh berubah')
  assert.equal(statusUsage('seavi', usageId), 'refunded')
})

test('autoRefundUsage: usage tidak ada / usageId tidak valid → aman, tanpa efek', () => {
  const sebelum = saldo('posbot', 5102)
  assert.deepEqual(autoRefundUsage('posbot_usage', 'posbot_balance', null), { refunded: 0, amount: 0, status: 'invalid' })
  assert.deepEqual(autoRefundUsage('posbot_usage', 'posbot_balance', NaN), { refunded: 0, amount: 0, status: 'invalid' })
  assert.deepEqual(autoRefundUsage('posbot_usage', 'posbot_balance', 999999), { refunded: 0, amount: 0, status: 'not_found' })
  assert.equal(saldo('posbot', 5102), sebelum)
})

test('429 tidak refund; refund manual klien tetap mengembalikan saldo tepat sekali', () => {
  const usageId = seedUsage('runninghub', 5102)
  settleTicket('runninghub', usageId, 429, 'rate limited')
  assert.equal(saldo('runninghub', 5102), 100000, '429 tidak mengubah saldo')
  assert.equal(statusUsage('runninghub', usageId), 'used', 'usage tetap used agar retry diterima')

  // Klien yang akhirnya menyerah setelah retry menghubungi /refund.
  const pertama = autoRefundUsage('runninghub_usage', 'runninghub_balance', usageId)
  assert.equal(pertama.refunded, 1, 'refund manual klien harus berhasil')
  assert.equal(saldo('runninghub', 5102), 101500)

  // Pemanggilan kedua (mis. client mengulang refund) harus no-op.
  const tetap = autoRefundUsage('runninghub_usage', 'runninghub_balance', usageId)
  assert.equal(tetap.refunded, 0)
  assert.equal(saldo('runninghub', 5102), 101500, 'saldo tidak boleh bertambah dua kali')
})

test('autoRefundUsage: penanda refund_credited_at terisi bersama kreditnya', () => {
  seedBalance('posbot', 5107, 5000)
  const usageId = seedUsage('posbot', 5107, 1000)
  const hasil = autoRefundUsage('posbot_usage', 'posbot_balance', usageId)
  assert.equal(hasil.status, 'refunded')
  const baris = bacaSql<{ status: string; refund_credited_at: string | null }>(
    'SELECT status, refund_credited_at FROM posbot_usage WHERE id = ?', usageId,
  )[0]
  assert.equal(baris.status, 'refunded')
  assert.ok(baris.refund_credited_at, 'penanda kredit harus terisi')
  assert.equal(saldo('posbot', 5107), 6000)
})

test('autoRefundUsage: rekonsiliasi usage refunded yang saldonya belum masuk (crash jalur lama)', () => {
  seedBalance('posbot', 5108, 5000)
  const usageId = seedUsage('posbot', 5108, 1000)
  // Simulasi crash lama: status sudah refunded, saldo belum masuk,
  // penanda kosong — refund ulang dulu no-op dan uang hilang permanen.
  jalankanSql("UPDATE posbot_usage SET status = 'refunded', refund_credited_at = NULL WHERE id = ?", usageId)
  const hasil = autoRefundUsage('posbot_usage', 'posbot_balance', usageId)
  assert.equal(hasil.refunded, 1)
  assert.equal(hasil.amount, 1000)
  assert.equal(hasil.status, 'refunded')
  assert.equal(hasil.reconciled, true)
  assert.equal(saldo('posbot', 5108), 6000, 'kredit tertinggal harus masuk tepat sekali')
  const kedua = autoRefundUsage('posbot_usage', 'posbot_balance', usageId)
  assert.equal(kedua.status, 'already_refunded')
  assert.equal(saldo('posbot', 5108), 6000, 'rekonsiliasi tidak boleh menggandakan saldo')
})

test('autoRefundUsage: crash di tengah kredit membatalkan status juga (satu transaksi)', () => {
  seedBalance('posbot', 5109, 5000)
  const usageId = seedUsage('posbot', 5109, 1000)
  // Trigger abort mensimulasikan crash/gagal tepat saat kredit saldo:
  // tanpa transaksi, usage akan tertinggal refunded tanpa saldo.
  jalankanSql(`CREATE TRIGGER gagal_kredit_uji BEFORE UPDATE ON posbot_balance
               WHEN NEW.user_id = 5109 BEGIN SELECT RAISE(ABORT, 'crash uji'); END`)
  try {
    assert.throws(() => autoRefundUsage('posbot_usage', 'posbot_balance', usageId), /crash uji/)
  } finally {
    jalankanSql('DROP TRIGGER gagal_kredit_uji')
  }
  assert.equal(statusUsage('posbot', usageId), 'used', 'status harus ikut batal, bukan refunded tanpa saldo')
  assert.equal(saldo('posbot', 5109), 5000)
  const hasil = autoRefundUsage('posbot_usage', 'posbot_balance', usageId)
  assert.equal(hasil.status, 'refunded')
  assert.equal(saldo('posbot', 5109), 6000, 'refund ulang sesudah crash berhasil tepat sekali')
})

test('autoRefundUsage: baris saldo hilang tidak membuat kredit lenyap', () => {
  const usageId = seedUsage('posbot', 5110, 1000)
  const hasil = autoRefundUsage('posbot_usage', 'posbot_balance', usageId)
  assert.equal(hasil.status, 'refunded')
  assert.equal(saldo('posbot', 5110), 1000, 'kredit harus membuat baris saldo, bukan hilang')
})

test('autoRefundUsage: usage Premium Credit refunded tanpa penanda tidak direkonsiliasi sebagai Rupiah', () => {
  jalankanSql('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, ?)', 5110, 5000)
  const info = jalankanSql(
    "INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status, premium_credit) VALUES (?, 'uji', 150, 'b-premium-uji', 'refunded', 4)",
    5110,
  )
  const hasil = autoRefundUsage('nexabot_usage', 'nexabot_balance', Number(info.lastInsertRowid))
  assert.equal(hasil.status, 'already_refunded')
  assert.equal(hasil.amount, 0)
  const baris = bacaSql<{ balance: number }>('SELECT balance FROM nexabot_balance WHERE user_id = ?', 5110)[0]
  assert.equal(baris.balance, 5000, 'kompensasi Premium Credit tidak boleh dobel sebagai Rupiah')
})
