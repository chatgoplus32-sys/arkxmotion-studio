// ─── Test email watcher (P0-11, mode notifikasi saja) ────────────────────────
// Eksploitasi yang ditutup: email palsu ("Transfer berhasil Rp 50.137")
// dari pengirim mana pun yang tahu alamat inbox + nominal pending member
// dulu langsung meng-approve top-up (saldo/Pro/token gratis). Sekarang
// watcher TIDAK PERNAH meng-approve dari email: email yang cocok hanya
// dicatat (payment_verify_log action `email_match_review`) + notifikasi
// admin; approve tetap lewat VelianPay / /match-text / approve admin.
//
// IMAP dipalsukan lewat seam `createClient` di checkPaymentEmailOnce —
// tidak ada koneksi keluar dari test ini.
import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-payment-email-watcher.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
// Inbox palsu supaya paymentEmailReady() true (tidak ada koneksi sungguhan —
// klien IMAP selalu disuntikkan test).
process.env.PAYMENT_IMAP_HOST = 'imap.test.local'
process.env.PAYMENT_IMAP_USER = 'inbox@test.local'
process.env.PAYMENT_IMAP_PASS = 'palsu'

const db = (await import('../server/db.js')).default as any
const watcher = await import('../server/lib/paymentEmailWatcher.js')

const USER_ID = 1
const AMOUNT = 50137

function seedPendingTopup(amountTotal = AMOUNT): number {
  const res = db
    .prepare("INSERT INTO nexabot_topup (user_id, amount, amount_total, status) VALUES (?, ?, ?, 'pending')")
    .run(USER_ID, 50000, amountTotal)
  return Number(res.lastInsertRowid)
}

function topupStatus(id: number): string {
  return (db.prepare('SELECT status FROM nexabot_topup WHERE id = ?').get(id) as { status: string }).status
}

function balanceOf(): number {
  const row = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(USER_ID) as { balance: number } | undefined
  return row?.balance ?? 0
}

function countLog(action: string, refTable = ''): number {
  const row = refTable
    ? (db.prepare('SELECT COUNT(*) AS n FROM payment_verify_log WHERE action = ? AND ref_table = ?').get(action, refTable) as { n: number })
    : (db.prepare('SELECT COUNT(*) AS n FROM payment_verify_log WHERE action = ?').get(action) as { n: number })
  return row.n
}

function countAdminNotifications(): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE target = 'admins'").get() as { n: number }).n
}

/** Email mentah minimal (From/Subject/body teks). */
function rawEmail(from: string, subject: string, body: string): string {
  return [
    `From: ${from}`,
    'To: inbox@test.local',
    `Subject: ${subject}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    body,
  ].join('\r\n')
}

/** Klien IMAP palsu: menghasilkan pesan-pesan yang diberikan, mencatat \Seen. */
function fakeClient(messages: Array<{ uid: number; raw: string }>, seen: number[]) {
  return {
    connect: async () => {},
    getMailboxLock: async () => ({ release: () => {} }),
    fetch: async function* (_query: unknown, _opts: unknown) {
      for (const m of messages) yield { uid: m.uid, source: Buffer.from(m.raw, 'utf-8') }
    },
    messageFlagsAdd: async (uid: number, _flags: string[], _opts: unknown) => { seen.push(uid) },
    logout: async () => {},
  }
}

beforeEach(() => {
  db.prepare("INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (1, 'u@test.local', 'x', 'User Uji', 'user', 1)").run()
  db.prepare('DELETE FROM nexabot_topup').run()
  db.prepare('DELETE FROM nexabot_balance').run()
  db.prepare('DELETE FROM payment_verify_log').run()
  db.prepare('DELETE FROM notifications').run()
  db.prepare("DELETE FROM app_settings WHERE key LIKE 'payment_email_%'").run()
})

after(async () => {
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

// ─── Keputusan per pesan (fungsi murni) ──────────────────────────────────────

test('evaluatePaymentEmailMessage: promo → ignore; transaksi tanpa nominal → no_amount; transaksi + nominal → review', () => {
  const promo = watcher.evaluatePaymentEmailMessage({
    from: 'promo@bank.example', subject: 'Promo cashback akhir tahun', text: 'Dapatkan cashback 10%!',
  })
  assert.equal(promo.decision, 'ignore')

  const tanpaNominal = watcher.evaluatePaymentEmailMessage({
    from: 'notif@bank.example', subject: 'Transfer berhasil', text: 'Transfer Anda berhasil.',
  })
  assert.equal(tanpaNominal.decision, 'no_amount')

  const cocok = watcher.evaluatePaymentEmailMessage({
    from: 'siapa-saja@evil.example', subject: 'Transfer berhasil',
    text: 'Transfer masuk Rp 50.137 dari Rekening 1234.',
  })
  assert.equal(cocok.decision, 'review')
  assert.ok(cocok.amounts.includes(50137), `nominal harus terdeteksi, dapat ${cocok.amounts}`)
})

// ─── Siklus dengan IMAP palsu ────────────────────────────────────────────────

test('email palsu yang cocok nominal → TIDAK mengkredit; dicatat review + notifikasi admin', async () => {
  const topupId = seedPendingTopup()
  const seen: number[] = []
  const client = fakeClient(
    [{ uid: 11, raw: rawEmail('penyerang@evil.example', 'Transfer berhasil', 'Transfer masuk Rp 50.137. Terima kasih.') }],
    seen,
  )
  const result = await watcher.checkPaymentEmailOnce({ createClient: () => client as never })

  assert.equal(result.error, undefined, `siklus harus tanpa error, dapat ${result.error}`)
  assert.equal(result.checked, 1)
  assert.equal(result.matched, 1, 'email yang cocok dihitung sebagai matched (butuh review)')
  // Inti P0-11: tidak ada yang berubah di sisi uang.
  assert.equal(topupStatus(topupId), 'pending', 'top-up harus TETAP pending')
  assert.equal(balanceOf(), 0, 'saldo tidak boleh dikredit')
  // Jejak review ada, jejak approve tidak ada.
  assert.equal(countLog('email_match_review', 'nexabot_topup'), 1)
  assert.equal(countLog('auto_approved'), 0)
  assert.equal(countLog('auto_activated'), 0)
  // Admin diberitahu.
  assert.ok(countAdminNotifications() >= 1, 'harus ada notifikasi admin')
  const note = db.prepare("SELECT title, message FROM notifications WHERE target = 'admins' ORDER BY id DESC LIMIT 1").get() as { title: string; message: string }
  assert.match(note.title, /butuh review/i)
  assert.match(note.message, new RegExp(String(topupId)))
  // Pesan ditandai \Seen supaya tidak diproses ulang.
  assert.deepEqual(seen, [11])
})

test('email transaksi tanpa baris pending yang cocok → tidak ada saldo, log email_no_match', async () => {
  const seen: number[] = []
  const client = fakeClient(
    [{ uid: 21, raw: rawEmail('notif@bank.example', 'Transfer berhasil', 'Transfer masuk Rp 99.999.') }],
    seen,
  )
  const result = await watcher.checkPaymentEmailOnce({ createClient: () => client as never })
  assert.equal(result.checked, 1)
  assert.equal(result.matched, 0)
  assert.equal(countLog('email_no_match'), 1)
  assert.equal(balanceOf(), 0)
  assert.deepEqual(seen, [21])
})

test('email promo → diabaikan (skipped), tidak ada saldo', async () => {
  const seen: number[] = []
  const client = fakeClient(
    [{ uid: 31, raw: rawEmail('promo@bank.example', 'Promo cashback', 'Cashback Rp 50.137 untuk Anda!') }],
    seen,
  )
  const result = await watcher.checkPaymentEmailOnce({ createClient: () => client as never })
  assert.equal(result.checked, 1)
  assert.equal(result.skipped, 1)
  assert.equal(countLog('ignored_sender'), 1)
  assert.equal(balanceOf(), 0)
})

test('getPaymentEmailStatus: mode notify_only, auto_approve false', () => {
  const status = watcher.getPaymentEmailStatus()
  assert.equal(status.mode, 'notify_only')
  assert.equal(status.auto_approve, false)
  assert.equal(status.ready, true)
})

// ─── Regresi TLS (P1-17, permukaan serangan yang sama) ───────────────────────

test('watcher tidak lagi mematikan verifikasi sertifikat TLS IMAP', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'lib', 'paymentEmailWatcher.ts'), 'utf-8')
  assert.ok(!src.includes('rejectUnauthorized'), 'jangan kembalikan tls: { rejectUnauthorized: false } — MITM bisa menyuntikkan email palsu')
  assert.ok(!src.includes('matchIncomingAmount'), 'watcher tidak boleh lagi memanggil matchIncomingAmount (auto-approve)')
})
