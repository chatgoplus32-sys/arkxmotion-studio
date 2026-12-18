/**
 * Regresi auto-approve PayGateMe (gateway utama) + channel lisensi sidecar.
 *
 * Mengunci bug yang ditemukan audit 18 Des 2026:
 *  - Checkout PayGateMe QR-only (tanpa checkout_url) tidak dipakai ulang oleh
 *    tombol Coba lagi/membership -> payment gateway baru tiap refresh.
 *  - Status checkout lama VelianPay ditanyakan ke PayGateMe begitu
 *    PAYGATEME_API_KEY terpasang -> lunas tidak pernah terdeteksi.
 *  - Gateway melaporkan lunas di bawah harga dasar tetap di-approve.
 *  - Webhook hanya menerima header/secret VelianPay lama.
 *  - Lisensi sidecar yang callback-nya terlewat hanya direkonsiliasi saat
 *    user membuka halaman status.
 *  - Callback sidecar bisa mengaktifkan baris channel lain / tanpa nominal.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import crypto from 'node:crypto'
import express from 'express'
import jwt from 'jsonwebtoken'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-secret-paygateme-auto'
process.env.PAYGATEME_API_KEY = 'test-only'
process.env.PAYGATEME_BASE_URL = 'https://payget.test'
process.env.VELIANPAY_ENABLED = 'true'
process.env.VELIANPAY_API_KEY = 'test-only'
process.env.VELIANPAY_BASE_URL = 'https://velian.test'
process.env.PAYGATEME_SIDECAR_URL = 'http://sidecar.test'
process.env.PAYGATEME_SECRET = 'sidecar-test-secret'
process.env.PAYGATEME_WEBHOOK_SECRET = 'webhook-test-secret'
// Hermetic terhadap .env produksi: kunci QRISGate asli tidak boleh mengubah
// jalur gateway yang diuji file ini.
process.env.QRISGATE_API_KEY = ''

const { default: db } = await import('../server/db.js')
const { createVelianpayPayment, pollVelianpayPayments, paygatemeSuspendedUntil } = await import('../server/lib/velianpay.js')
const { matchIncomingAmount } = await import('../server/lib/qrisPayment.js')
const { pollPaygatemeLicensePayments } = await import('../server/lib/paygateme.js')
const paymentsRoutes = (await import('../server/routes/payments.js')).default
const velianpayWebhookRoutes = (await import('../server/routes/velianpayWebhook.js')).default
const licenseRoutes = (await import('../server/routes/license.js')).default

// ── Gateway palsu ───────────────────────────────────────────────────────────
let createCount = 0
const statusByPaymentId = new Map<string, { status: string; pay_amount: number }>()
const fetchLog: string[] = []
const originalFetch = globalThis.fetch
globalThis.fetch = async (input: any, init?: any) => {
  const url = String(input?.url || input)
  fetchLog.push(url)
  if (url.startsWith('https://payget.test/v1/payments') && init?.method === 'POST') {
    createCount++
    const body = JSON.parse(String(init.body || '{}'))
    const id = `pg-${createCount}`
    const payAmount = Number(body.amount) + 137
    statusByPaymentId.set(id, { status: 'pending', pay_amount: payAmount })
    // Bentuk QR-only: payload QRIS mentah, TANPA checkout_url.
    return Response.json({ data: { id, pay_amount: payAmount, qris: '00020101021226670018ID.CO.QRIS.WWW0118936009153000000000020920000000000303UMI5204541453033605802ID5914MERCHANT TEST6007JAKARTA61051011062070703A0163041234' } })
  }
  if (url.startsWith('https://payget.test/v1/payments/')) {
    const id = decodeURIComponent(url.split('/').pop() || '')
    const st = statusByPaymentId.get(id) || { status: 'pending', pay_amount: 0 }
    return Response.json({ data: { id, status: st.status, pay_amount: st.pay_amount } })
  }
  if (url.startsWith('https://velian.test/api/v1/orders/')) {
    return Response.json({ success: true, data: { status: 'paid', final_amount: 45137 } })
  }
  if (url.startsWith('http://sidecar.test/payments/')) {
    const id = decodeURIComponent(url.split('/').pop() || '')
    return Response.json({ id, reference: 'license_payments:1', baseAmount: 75000, uniqueAmount: 75137, qrString: 'qr', status: 'paid' })
  }
  return originalFetch(input, init)
}
after(() => { globalThis.fetch = originalFetch; server.close(); (server as any).closeAllConnections?.(); db.close() })

const app = express()
app.use('/api/public/velianpay/webhook', express.raw({ type: '*/*', limit: '256kb' }), velianpayWebhookRoutes)
app.use(express.json())
app.use('/api/payments', paymentsRoutes)
app.use('/api/license', licenseRoutes)
const server = app.listen(0, '127.0.0.1')
await new Promise<void>((resolve) => server.once('listening', () => resolve()))
const BASE = `http://127.0.0.1:${(server.address() as any).port}`

function seedUser(id: number) {
  db.prepare("INSERT INTO users (id, email, password, name, approved, plan) VALUES (?, ?, 'x', ?, 1, 'pro')")
    .run(id, `pgauto${id}@example.test`, `User ${id}`)
}
function tokenFor(id: number): string {
  return jwt.sign({ id, email: `pgauto${id}@example.test`, role: 'user' }, process.env.JWT_SECRET!, { expiresIn: '15m' })
}
function seedTopup(table: string, userId: number, amount: number): number {
  const info = db.prepare(
    `INSERT INTO ${table} (user_id, amount, unique_code, amount_total, status) VALUES (?, ?, 137, ?, 'pending')`,
  ).run(userId, amount, amount + 137)
  return Number(info.lastInsertRowid)
}

seedUser(930001)

test('checkout QR-only dipakai ulang: recreate & create kedua tidak membuat payment baru', async () => {
  const refId = seedTopup('muller_topup', 930001, 40000)
  const first = await createVelianpayPayment({ refTable: 'muller_topup', refId, userId: 930001, baseAmount: 40000, description: 'Top-up Muller' })
  assert.ok(first)
  assert.equal(first.checkout_url, '')
  assert.ok(first.qris_image.startsWith('data:image/'), 'payload QRIS mentah dirender jadi gambar')
  assert.equal(first.payable_amount, 40137)
  assert.equal(createCount, 1)

  const res = await fetch(`${BASE}/api/payments/qris/recreate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenFor(930001)}` },
    body: JSON.stringify({ refTable: 'muller_topup', refId }),
  })
  const json: any = await res.json()
  assert.equal(res.status, 200)
  assert.equal(json.payable_amount, 40137)
  assert.ok(json.qris_image)
  assert.equal(createCount, 1, 'recreate tidak boleh membuat payment gateway baru')

  const again = await createVelianpayPayment({ refTable: 'muller_topup', refId, userId: 930001, baseAmount: 40000, description: 'Top-up Muller' })
  assert.equal(again?.payable_amount, 40137)
  assert.equal(createCount, 1)
})

test('poll PayGateMe status PAID (kapital) mengkredit sekali saja', async () => {
  const row = db.prepare("SELECT payment_id FROM velianpay_payment WHERE ref_table = 'muller_topup'").get() as { payment_id: string }
  statusByPaymentId.set(row.payment_id, { status: 'PAID', pay_amount: 40137 })
  const r1 = await pollVelianpayPayments()
  assert.equal(r1.paid, 1)
  const bal = db.prepare('SELECT balance FROM muller_balance WHERE user_id = 930001').get() as { balance: number }
  assert.equal(bal.balance, 40137)
  const r2 = await pollVelianpayPayments()
  assert.equal(r2.paid, 0)
  const bal2 = db.prepare('SELECT balance FROM muller_balance WHERE user_id = 930001').get() as { balance: number }
  assert.equal(bal2.balance, 40137, 'poll ulang tidak mengkredit dua kali')
})

test('VelianPay mati: baris legacy tidak ditanyakan ke gateway mana pun, tetap approve via pencocok nominal', async () => {
  const refId = seedTopup('posbot_topup', 930001, 45000)
  db.prepare(
    `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status)
     VALUES ('legacy-ref-1', '', 'posbot_topup', ?, 930001, 45000, 137, 45137, 'https://velian.test/pay', '', 'pending')`,
  ).run(refId)
  fetchLog.length = 0
  const r = await pollVelianpayPayments()
  assert.equal(r.paid, 0)
  assert.ok(!fetchLog.some((u) => u.includes('velian.test')), 'tidak boleh ada panggilan ke VelianPay')
  assert.ok(!fetchLog.some((u) => u.includes('legacy-ref-1')), 'baris legacy tidak ditanyakan ke PayGateMe juga')
  let row = db.prepare('SELECT status FROM posbot_topup WHERE id = ?').get(refId) as { status: string }
  assert.equal(row.status, 'pending')
  // Dana yang telanjur masuk tetap terdeteksi pencocok nominal (Android/paste).
  const m = matchIncomingAmount(45137, { source: 'android' })
  assert.equal(m.action, 'auto_approved')
  row = db.prepare('SELECT status FROM posbot_topup WHERE id = ?').get(refId) as { status: string }
  assert.equal(row.status, 'approved')
})

test('PAYGATEME_API_KEY kosong: checkout null (fallback manual), bukan VelianPay', async () => {
  const refId = seedTopup('kie_topup', 930001, 60000)
  const saved = process.env.PAYGATEME_API_KEY
  delete process.env.PAYGATEME_API_KEY
  fetchLog.length = 0
  try {
    const checkout = await createVelianpayPayment({ refTable: 'kie_topup', refId, userId: 930001, baseAmount: 60000, description: 'Top-up Kie' })
    assert.equal(checkout, null)
    assert.ok(!fetchLog.some((u) => u.includes('velian.test')), 'key kosong tidak boleh fallback ke VelianPay')
    const n = db.prepare("SELECT COUNT(*) AS c FROM velianpay_payment WHERE ref_table = 'kie_topup' AND ref_id = ?").get(refId) as { c: number }
    assert.equal(n.c, 0, 'tidak ada baris checkout gateway mati')
  } finally {
    process.env.PAYGATEME_API_KEY = saved
  }
})

test('gateway lunas di bawah harga dasar tidak di-approve, tercatat mismatch', async () => {
  const refId = seedTopup('muse_topup', 930001, 48000)
  db.prepare(
    `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status)
     VALUES ('muse_topup-ref', 'pg-mismatch', 'muse_topup', ?, 930001, 48000, 137, 48137, '', 'data:image/png;base64,x', 'pending')`,
  ).run(refId)
  statusByPaymentId.set('pg-mismatch', { status: 'paid', pay_amount: 1000 })
  const r = await pollVelianpayPayments()
  assert.equal(r.paid, 0)
  const row = db.prepare('SELECT status FROM muse_topup WHERE id = ?').get(refId) as { status: string }
  assert.equal(row.status, 'pending')
  const log = db.prepare("SELECT action FROM payment_verify_log WHERE ref_table = 'muse_topup' AND ref_id = ? AND action = 'amount_mismatch'").get(refId)
  assert.ok(log, 'mismatch harus tercatat untuk rekonsiliasi admin')
})

test('webhook varian PayGateMe (header + sha256=) memicu poll terarah; signature salah 401', async () => {
  const refId = seedTopup('sml_topup', 930001, 30000)
  db.prepare(
    `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status)
     VALUES ('sml-hook-ref', 'pg-hook', 'sml_topup', ?, 930001, 30000, 137, 30137, '', 'data:image/png;base64,x', 'pending')`,
  ).run(refId)
  statusByPaymentId.set('pg-hook', { status: 'paid', pay_amount: 30137 })
  const body = JSON.stringify({ reference: 'sml-hook-ref', status: 'paid' })
  const sig = crypto.createHmac('sha256', 'webhook-test-secret').update(body).digest('hex')

  const bad = await fetch(`${BASE}/api/public/velianpay/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-paygateme-signature': 'sha256=deadbeef' },
    body,
  })
  assert.equal(bad.status, 401)
  assert.equal((db.prepare('SELECT status FROM sml_topup WHERE id = ?').get(refId) as any).status, 'pending')

  const ok = await fetch(`${BASE}/api/public/velianpay/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-paygateme-signature': `sha256=${sig}` },
    body,
  })
  assert.equal(ok.status, 200)
  assert.equal((db.prepare('SELECT status FROM sml_topup WHERE id = ?').get(refId) as any).status, 'approved')
})

test('poller latar lisensi sidecar mengaktifkan pembayaran lunas tanpa user membuka status', async () => {
  seedUser(930002)
  const info = db.prepare(
    `INSERT INTO license_payments (user_id, transaction_type, channel, amount, unique_code, amount_total, pay_ref, status)
     VALUES (930002, 'LICENSE_PAYMENT', 'PAYGATEME', 75000, 137, 75137, 'sidecar-1', 'pending')`,
  ).run()
  const refId = Number(info.lastInsertRowid)
  const r = await pollPaygatemeLicensePayments()
  assert.equal(r.approved, 1)
  assert.equal((db.prepare('SELECT status FROM license_payments WHERE id = ?').get(refId) as any).status, 'approved')
  const mem = db.prepare('SELECT status FROM license_memberships WHERE user_id = 930002').get() as { status: string }
  assert.equal(mem.status, 'ACTIVE')
  const r2 = await pollPaygatemeLicensePayments()
  assert.equal(r2.approved, 0, 'poll ulang tidak mengaktifkan dua kali')
})

test('callback sidecar menolak baris channel lain dan callback tanpa nominal', async () => {
  seedUser(930003)
  const vel = db.prepare(
    `INSERT INTO license_payments (user_id, transaction_type, channel, amount, unique_code, amount_total, status)
     VALUES (930003, 'LICENSE_PAYMENT', 'VELIANPAY', 75000, 137, 75137, 'pending')`,
  ).run()
  const velId = Number(vel.lastInsertRowid)
  const res1 = await fetch(`${BASE}/api/license/paygateme/callback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-paygateme-secret': 'sidecar-test-secret' },
    body: JSON.stringify({ reference: `license_payments:${velId}`, paymentId: 'sidecar-x', uniqueAmount: 75137 }),
  })
  assert.equal(res1.status, 400)
  assert.equal((db.prepare('SELECT status FROM license_payments WHERE id = ?').get(velId) as any).status, 'pending')

  seedUser(930004)
  const pgm = db.prepare(
    `INSERT INTO license_payments (user_id, transaction_type, channel, amount, unique_code, amount_total, pay_ref, status)
     VALUES (930004, 'LICENSE_PAYMENT', 'PAYGATEME', 75000, 137, 75137, 'sidecar-2', 'pending')`,
  ).run()
  const pgmId = Number(pgm.lastInsertRowid)
  const res2 = await fetch(`${BASE}/api/license/paygateme/callback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-paygateme-secret': 'sidecar-test-secret' },
    body: JSON.stringify({ reference: `license_payments:${pgmId}`, paymentId: 'sidecar-2' }),
  })
  assert.equal(res2.status, 400)
  assert.equal((db.prepare('SELECT status FROM license_payments WHERE id = ?').get(pgmId) as any).status, 'pending')
})

// ── Anti-spam gateway (suspensi akun 18 Des 2026: "transaksi kadaluarsa
// sampai ratusan") ──────────────────────────────────────────────────────────

test('submit ganda lintas pengajuan: checkout pending user+nominal sama dipakai ulang, nominal lain tetap baru', async () => {
  seedUser(930005)
  const sebelum = createCount
  const refA = seedTopup('sml_topup', 930005, 30000)
  const first = await createVelianpayPayment({ refTable: 'sml_topup', refId: refA, userId: 930005, baseAmount: 30000, description: 'Top-up SML' })
  assert.ok(first)
  assert.equal(createCount, sebelum + 1)

  // Pengajuan baru (baris topup baru seperti jalur saldo), user+nominal sama.
  const refB = seedTopup('sml_topup', 930005, 30000)
  const dup = await createVelianpayPayment({ refTable: 'sml_topup', refId: refB, userId: 930005, baseAmount: 30000, description: 'Top-up SML' })
  assert.equal(dup?.payable_amount, first.payable_amount, 'checkout pengajuan pertama dipakai ulang')
  assert.equal(createCount, sebelum + 1, 'tidak ada payment gateway baru untuk submit ganda')

  // Nominal berbeda adalah niat beli berbeda — tetap payment baru.
  const refC = seedTopup('sml_topup', 930005, 45000)
  const beda = await createVelianpayPayment({ refTable: 'sml_topup', refId: refC, userId: 930005, baseAmount: 45000, description: 'Top-up SML' })
  assert.ok(beda)
  assert.notEqual(beda.payable_amount, first.payable_amount)
  assert.equal(createCount, sebelum + 2)
})

test('webhook menerima signature hex kapital', async () => {
  const refId = seedTopup('sml_topup', 930001, 25000)
  db.prepare(
    `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status)
     VALUES ('sml-hook-upper', 'pg-hook-upper', 'sml_topup', ?, 930001, 25000, 137, 25137, '', 'data:image/png;base64,x', 'pending')`,
  ).run(refId)
  statusByPaymentId.set('pg-hook-upper', { status: 'paid', pay_amount: 25137 })
  const body = JSON.stringify({ reference: 'sml-hook-upper', status: 'paid' })
  const sig = crypto.createHmac('sha256', 'webhook-test-secret').update(body).digest('hex').toUpperCase()
  const ok = await fetch(`${BASE}/api/public/velianpay/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-paygateme-signature': sig },
    body,
  })
  assert.equal(ok.status, 200)
  assert.equal((db.prepare('SELECT status FROM sml_topup WHERE id = ?').get(refId) as any).status, 'approved')
})

test('rekonsiliasi pasif lisensi menolak nominal sidecar yang tidak sama dengan tagihan', async () => {
  seedUser(930006)
  const info = db.prepare(
    `INSERT INTO license_payments (user_id, transaction_type, channel, amount, unique_code, amount_total, pay_ref, status)
     VALUES (930006, 'LICENSE_PAYMENT', 'PAYGATEME', 75000, 137, 76000, 'sidecar-9', 'pending')`,
  ).run()
  const refId = Number(info.lastInsertRowid)
  const res = await fetch(`${BASE}/api/license/status`, { headers: { Authorization: `Bearer ${tokenFor(930006)}` } })
  assert.equal(res.status, 200)
  // Mock sidecar melaporkan uniqueAmount 75137 (paid) — tagihan 76000, tidak boleh aktif.
  assert.equal((db.prepare('SELECT status FROM license_payments WHERE id = ?').get(refId) as any).status, 'pending')
})

test('circuit breaker: kegagalan create <30 detik untuk pengajuan sama tidak mengetuk gateway lagi', async () => {
  seedUser(930007)
  const refId = seedTopup('kie_topup', 930007, 60000)
  const log = db.prepare(
    "INSERT INTO payment_verify_log (source, ref_table, ref_id, amount, action, detail) VALUES ('velianpay', 'kie_topup', ?, 60000, 'create_failed', 'PayGateMe HTTP 403 test')",
  ).run(refId)
  try {
    const sebelum = createCount
    const checkout = await createVelianpayPayment({ refTable: 'kie_topup', refId, userId: 930007, baseAmount: 60000, description: 'Top-up Kie' })
    assert.equal(checkout, null, 'fallback manual, bukan payment baru')
    assert.equal(createCount, sebelum, 'gateway tidak dipanggil dalam jendela backoff')
  } finally {
    db.prepare('DELETE FROM payment_verify_log WHERE id = ?').run(log.lastInsertRowid)
  }
})

test('circuit breaker suspensi: account_suspended aktif membuat create berhenti tanpa memanggil gateway', async () => {
  seedUser(930008)
  const refId = seedTopup('kie_topup', 930008, 60000)
  const sampai = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z')
  const log = db.prepare(
    "INSERT INTO payment_verify_log (source, ref_table, ref_id, amount, action, detail) VALUES ('velianpay', 'kie_topup', ?, 60000, 'create_failed', ?)",
  ).run(refId, `PayGateMe HTTP 403 {"code":"account_suspended","error":"Akun ditangguhkan sampai ${sampai}. Jangan spam."}`)
  try {
    const sebelum = createCount
    const checkout = await createVelianpayPayment({ refTable: 'kie_topup', refId, userId: 930008, baseAmount: 60000, description: 'Top-up Kie' })
    assert.equal(checkout, null)
    assert.equal(createCount, sebelum, 'gateway tidak dipanggil selama suspensi')
  } finally {
    db.prepare('DELETE FROM payment_verify_log WHERE id = ?').run(Number(log.lastInsertRowid))
  }
})

test('paygatemeSuspendedUntil: sampai masa depan terbaca untuk notice member, lampau = null', () => {
  const sampai = new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z')
  const log = db.prepare(
    "INSERT INTO payment_verify_log (source, ref_table, ref_id, amount, action, detail) VALUES ('velianpay', 'kie_topup', 930008, 60000, 'create_failed', ?)",
  ).run(`PayGateMe HTTP 403 {"code":"account_suspended","error":"Akun ditangguhkan sampai ${sampai}. Jangan spam."}`)
  try {
    assert.equal(paygatemeSuspendedUntil(), sampai)
  } finally {
    db.prepare('DELETE FROM payment_verify_log WHERE id = ?').run(Number(log.lastInsertRowid))
  }
  assert.equal(paygatemeSuspendedUntil(), null)
})

test('segel sumber: config publik + QrisPanel menampilkan notice suspensi sampai jam X', () => {
  const lic = readFileSync(new URL('../server/routes/license.ts', import.meta.url), 'utf8')
  assert.match(lic, /gatewaySuspendedUntil: paygatemeSuspendedUntil\(\)/)
  const panel = readFileSync(new URL('../src/components/QrisPayment.tsx', import.meta.url), 'utf8')
  assert.match(panel, /gatewaySuspendedUntil/)
  assert.match(panel, /sedang ditangguhkan sampai/)
})
