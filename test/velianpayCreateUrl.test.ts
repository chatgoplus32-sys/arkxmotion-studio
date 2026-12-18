/**
 * SEGEL: create checkout PayGateMe hanya menyimpan nilai sah ke
 * `checkout_url` (URL http/https) dan `qris_image` (URL gambar, data URI
 * gambar, atau payload EMV QRIS yang dirender server). Nilai sampah dari
 * API disimpan sebagai '' — TANPA menggagalkan pembayaran.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.PAYGATEME_API_KEY = 'test-only'
process.env.PAYGATEME_BASE_URL = 'https://payget.test'
// Hermetic terhadap .env produksi: kunci QRISGate asli tidak boleh mengubah
// jalur gateway yang diuji file ini.
process.env.QRISGATE_API_KEY = ''

const realFetch = globalThis.fetch
const { default: db } = await import('../server/db.js')
const { createVelianpayPayment, isPaidStatus } = await import('../server/lib/velianpay.js')

// Data API dikendalikan per-tes lewat `apiData`; URL endpoint tak relevan.
let apiData: Record<string, unknown> = {}
globalThis.fetch = async () =>
  Response.json({ data: { id: 'pg-url-1', pay_amount: 1100, ...apiData } })

db.prepare("INSERT INTO users (id,email,password,name) VALUES (1,'url1@example.test','x','URL Test')").run()

let topupId = 0
function seedPendingTopup(): number {
  topupId++
  // Isolasi skenario: guard anti-spam gateway (18 Des 2026) memakai ulang
  // checkout pending user+tabel+nominal yang sama lintas pengajuan — tanpa
  // ini, skenario berikutnya menerima QR skenario sebelumnya. Tandai
  // checkout skenario sebelumnya expired agar tiap tes menguji respons
  // gateway-nya sendiri; perilaku reuse dikunci di paygatemeAutoApprove.test.
  db.prepare("UPDATE velianpay_payment SET status = 'expired' WHERE ref_table = 'runninghub_topup' AND status = 'pending'").run()
  db.prepare("INSERT INTO runninghub_topup (id,user_id,amount,status) VALUES (?,1,1000,'pending')").run(topupId)
  return topupId
}
function payRow(refId: number): { checkout_url: string; qris_image: string; payable_amount: number; unique_code: number } {
  return db
    .prepare('SELECT checkout_url, qris_image, payable_amount, unique_code FROM velianpay_payment WHERE ref_id = ? ORDER BY id DESC LIMIT 1')
    .get(refId) as { checkout_url: string; qris_image: string; payable_amount: number; unique_code: number }
}

after(() => {
  globalThis.fetch = realFetch
  db.close()
})

test('(a) URL valid lolos apa adanya, baris dibuat nominal benar', async () => {
  const id = seedPendingTopup()
  apiData = {
    payment_link: 'https://pay.payget.test/abc?x=1',
    qris_image_url: 'https://cdn.payget.test/q.png',
  }
  const r = await createVelianpayPayment({ refTable: 'runninghub_topup', refId: id, userId: 1, baseAmount: 1000, description: 'test' })
  assert.ok(r, 'pembayaran harus dibuat')
  assert.equal(r!.checkout_url, 'https://pay.payget.test/abc?x=1')
  assert.equal(r!.qris_image, 'https://cdn.payget.test/q.png')
  const row = payRow(id)
  assert.equal(row.checkout_url, 'https://pay.payget.test/abc?x=1')
  assert.equal(row.qris_image, 'https://cdn.payget.test/q.png')
  assert.equal(row.payable_amount, 1100)
  assert.equal(row.unique_code, 100)
})

test("(b) 'bukan-url' → checkout_url '' tapi baris tetap dibuat", async () => {
  const id = seedPendingTopup()
  apiData = { payment_link: 'bukan-url' }
  const r = await createVelianpayPayment({ refTable: 'runninghub_topup', refId: id, userId: 1, baseAmount: 1000, description: 'test' })
  assert.ok(r, 'field URL tak sah TIDAK boleh menggagalkan pembayaran')
  assert.equal(r!.checkout_url, '')
  const row = payRow(id)
  assert.equal(row.checkout_url, '')
  assert.equal(row.payable_amount, 1100)
  assert.equal(row.unique_code, 100)
})

test('(c) data URI gambar dari PayGateMe diterima apa adanya (kontrak qris_image)', async () => {
  const id = seedPendingTopup()
  apiData = { qris_image_url: 'data:image/png;base64,AAAA' }
  const r = await createVelianpayPayment({ refTable: 'runninghub_topup', refId: id, userId: 1, baseAmount: 1000, description: 'test' })
  assert.ok(r)
  assert.equal(r!.qris_image, 'data:image/png;base64,AAAA')
  const row = payRow(id)
  assert.equal(row.qris_image, 'data:image/png;base64,AAAA')
  assert.equal(row.payable_amount, 1100)
  assert.equal(row.unique_code, 100)
})

test('fallback qris_image_url juga divalidasi', async () => {
  const id = seedPendingTopup()
  apiData = { qris_image_url: 'not a url at all' }
  const r = await createVelianpayPayment({ refTable: 'runninghub_topup', refId: id, userId: 1, baseAmount: 1000, description: 'test' })
  assert.ok(r)
  assert.equal(r!.qris_image, '')
  assert.equal(payRow(id).qris_image, '')
})


test('create gagal (jaringan): tercatat create_failed + alert admin, return null', async () => {
  const id = seedPendingTopup()
  globalThis.fetch = async () => { throw new Error('ECONNRESET simulasi') }
  try {
    const r = await createVelianpayPayment({
      refTable: 'runninghub_topup', refId: id, userId: 1, baseAmount: 1000, description: 'test alert',
    })
    assert.equal(r, null)
  } finally {
    globalThis.fetch = async () =>
      Response.json({ data: { id: 'pg-url-1', pay_amount: 1100, ...apiData } })
  }
  const log = db.prepare(
    "SELECT ref_table, ref_id, detail FROM payment_verify_log WHERE source='velianpay' AND action='create_failed' ORDER BY id DESC LIMIT 1",
  ).get() as { ref_table: string; ref_id: number; detail: string } | undefined
  assert.ok(log, 'kegagalan jaringan harus tercatat sebagai create_failed (dulu hanya console.warn)')
  assert.equal(log.ref_table, 'runninghub_topup')
  assert.equal(log.ref_id, id)
  assert.match(log.detail, /ECONNRESET/)
  const notif = db.prepare(
    "SELECT title, message FROM notifications WHERE target='admins' AND title LIKE '%PayGateMe%' ORDER BY id DESC LIMIT 1",
  ).get() as { title: string; message: string } | undefined
  assert.ok(notif, 'admin harus dapat alert saat checkout gagal dibuat')
  assert.match(notif.message, /ECONNRESET/)
})

test('isPaidStatus: status lunas resmi, sinonim, dan paid_at', () => {
  for (const status of ['paid', 'PAID', 'success', 'settled', 'completed', 'capture']) {
    assert.equal(isPaidStatus({ status }), true, `status ${status} harus lunas`)
  }
  assert.equal(isPaidStatus({ status: 'pending', paid_at: '2026-12-10T11:40:00Z' }), true, 'paid_at terisi = lunas')
  assert.equal(isPaidStatus({ status: 'pending', paid_at: null }), false)
  assert.equal(isPaidStatus({ status: 'expired' }), false)
  assert.equal(isPaidStatus(null), false)
})
