/**
 * Gateway QRISGate (pengganti gateway utama): create checkout dinamis,
 * webhook payment.paid bertanda tangan HMAC (raw body), polling status,
 * nominal di bawah harga dasar tidak di-approve, dan idempotensi webhook.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import express from 'express'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-secret-qrisgate'
process.env.QRISGATE_API_KEY = 'qg_test_key'
process.env.QRISGATE_WEBHOOK_SECRET = 'whsec_test_rahasia'
delete process.env.PAYGATEME_API_KEY
delete process.env.PAYGATEME_ENABLED

const { default: db } = await import('../server/db.js')
const { createVelianpayPayment, pollVelianpayPayments } = await import('../server/lib/velianpay.js')
const { verifyQrisgateSignature } = await import('../server/lib/qrisgate.js')
const qrisgateWebhookRoutes = (await import('../server/routes/qrisgateWebhook.js')).default

// ── API QRISGate palsu ───────────────────────────────────────────────────────
let createCount = 0
const statusByTx = new Map<string, { status: string; total_amount: number }>()
const authHeaders: Array<string | undefined> = []
const originalFetch = globalThis.fetch
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url || input)
  if (!url.startsWith('https://qrisgate.web.id/')) return originalFetch(input, init)
  const headers = (init?.headers || {}) as Record<string, string>
  authHeaders.push(headers.Authorization)
  if (url === 'https://qrisgate.web.id/api/v1/transactions' && init?.method === 'POST') {
    createCount++
    const body = JSON.parse(String(init.body || '{}'))
    const id = `trx_qg_${createCount}`
    const total = Number(body.amount) + 7
    statusByTx.set(id, { status: 'PENDING', total_amount: total })
    return Response.json({
      success: true,
      data: {
        transaction_id: id,
        external_order_id: body.external_order_id,
        base_amount: Number(body.amount),
        unique_code: 7,
        total_amount: total,
        qr_string: '000201010212qrisgate',
        qr_image_base64: body.include_qr_image ? 'data:image/png;base64,FAKEPNG' : null,
        checkout_url: `https://qrisgate.web.id/pay/${id}`,
        status: 'PENDING',
      },
    }, { status: 201 })
  }
  const m = /\/api\/v1\/transactions\/([^/]+)$/.exec(url)
  if (m) {
    const st = statusByTx.get(m[1]) || { status: 'PENDING', total_amount: 0 }
    return Response.json({ success: true, data: { transaction_id: m[1], status: st.status, total_amount: st.total_amount } })
  }
  return Response.json({ error: 'tidak dikenal' }, { status: 404 })
}) as typeof fetch

const app = express()
app.use('/api/public/qrisgate/webhook', express.raw({ type: '*/*', limit: '256kb' }), qrisgateWebhookRoutes)
const server = app.listen(0, '127.0.0.1')
await new Promise<void>((resolve) => server.once('listening', () => resolve()))
const BASE = `http://127.0.0.1:${(server.address() as any).port}`
after(() => { globalThis.fetch = originalFetch; server.close(); db.close() })

function seedUser(id: number) {
  db.prepare("INSERT INTO users (id, email, password, name, approved, plan) VALUES (?, ?, 'x', ?, 1, 'pro')")
    .run(id, `qg${id}@example.test`, `User ${id}`)
}
function seedTopup(userId: number, amount: number): number {
  const info = db.prepare(
    `INSERT INTO muller_topup (user_id, amount, unique_code, amount_total, status) VALUES (?, ?, 137, ?, 'pending')`,
  ).run(userId, amount, amount + 137)
  return Number(info.lastInsertRowid)
}
const saldoMuller = (id: number) => (db.prepare('SELECT balance FROM muller_balance WHERE user_id = ?').get(id) as { balance: number } | undefined)?.balance ?? 0
const SECRET = 'whsec_test_rahasia'
function tandaTangan(raw: string, ts: number, secret = SECRET): string {
  return crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex')
}
async function kirimWebhook(payload: any, opts: { signature?: string; timestamp?: number; secret?: string } = {}) {
  const raw = JSON.stringify(payload)
  const ts = opts.timestamp ?? Math.floor(Date.now() / 1000)
  const res = await originalFetch(`${BASE}/api/public/qrisgate/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-qrisgate-timestamp': String(ts),
      'x-qrisgate-signature': opts.signature ?? tandaTangan(raw, ts, opts.secret),
    },
    body: raw,
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

test('create QRISGate: checkout dinamis + reuse, Authorization Bearer terkirim', async () => {
  seedUser(950001)
  const refId = seedTopup(950001, 40000)
  const first = await createVelianpayPayment({ refTable: 'muller_topup', refId, userId: 950001, baseAmount: 40000, description: 'Top-up Muller' })
  assert.ok(first)
  assert.equal(first.payable_amount, 40007)
  assert.equal(first.unique_code, 7)
  assert.match(first.checkout_url, /^https:\/\/qrisgate\.web\.id\/pay\/trx_qg_/)
  assert.ok(first.qris_image.startsWith('data:image/'))
  assert.equal(createCount, 1)
  assert.equal(authHeaders[0], 'Bearer qg_test_key')

  const rowRef = db.prepare('SELECT amount_total, status FROM muller_topup WHERE id = ?').get(refId) as { amount_total: number; status: string }
  assert.equal(rowRef.amount_total, 40007)
  const rowPg = db.prepare("SELECT order_id FROM velianpay_payment WHERE ref_table = 'muller_topup' AND ref_id = ?").get(refId) as { order_id: string }
  assert.match(rowPg.order_id, /^qrisgate-muller_topup-\d+-a0$/)

  const again = await createVelianpayPayment({ refTable: 'muller_topup', refId, userId: 950001, baseAmount: 40000, description: 'Top-up Muller' })
  assert.equal(again?.payable_amount, 40007)
  assert.equal(createCount, 1, 'checkout pending dipakai ulang, tidak membuat transaksi baru')
})

test('webhook payment.paid valid: approve sekali, replay tidak dobel kredit', async () => {
  seedUser(950002)
  const refId = seedTopup(950002, 50000)
  const created = await createVelianpayPayment({ refTable: 'muller_topup', refId, userId: 950002, baseAmount: 50000, description: 'Top-up Muller' })
  assert.ok(created)
  const rowPg = db.prepare("SELECT order_id, payment_id FROM velianpay_payment WHERE ref_table = 'muller_topup' AND ref_id = ?").get(refId) as { order_id: string; payment_id: string }

  const payload = {
    event: 'payment.paid', transaction_id: rowPg.payment_id, external_order_id: rowPg.order_id,
    base_amount: 50000, unique_code: 7, total_amount: 50007, paid_at: new Date().toISOString(),
  }
  const r1 = await kirimWebhook(payload)
  assert.equal(r1.status, 200, JSON.stringify(r1.body))
  assert.equal(saldoMuller(950002), 50007)

  const r2 = await kirimWebhook(payload)
  assert.equal(r2.status, 200)
  assert.equal(saldoMuller(950002), 50007, 'webhook replay tidak boleh kredit dua kali')
})

test('webhook signature salah / timestamp basi ditolak 401 tanpa kredit', async () => {
  seedUser(950003)
  const refId = seedTopup(950003, 60000)
  const created = await createVelianpayPayment({ refTable: 'muller_topup', refId, userId: 950003, baseAmount: 60000, description: 'Top-up Muller' })
  assert.ok(created)
  const rowPg = db.prepare("SELECT order_id FROM velianpay_payment WHERE ref_table = 'muller_topup' AND ref_id = ?").get(refId) as { order_id: string }
  const payload = { event: 'payment.paid', transaction_id: 'trx_palsu', external_order_id: rowPg.order_id, base_amount: 60000, unique_code: 7, total_amount: 60007 }

  const salah = await kirimWebhook(payload, { secret: 'secret-salah' })
  assert.equal(salah.status, 401)
  assert.equal(saldoMuller(950003), 0)

  const basi = await kirimWebhook(payload, { timestamp: Math.floor(Date.now() / 1000) - 3600 })
  assert.equal(basi.status, 401)
  assert.equal(saldoMuller(950003), 0)

  // Prefix sha256= tetap diterima.
  const raw = JSON.stringify(payload)
  const ts = Math.floor(Date.now() / 1000)
  const okPrefix = await kirimWebhook(payload, { timestamp: ts, signature: `sha256=${tandaTangan(raw, ts)}` })
  assert.equal(okPrefix.status, 200)
  assert.equal(saldoMuller(950003), 60007)
})

test('webhook nominal di bawah harga dasar tidak di-approve', async () => {
  seedUser(950004)
  const refId = seedTopup(950004, 70000)
  const created = await createVelianpayPayment({ refTable: 'muller_topup', refId, userId: 950004, baseAmount: 70000, description: 'Top-up Muller' })
  assert.ok(created)
  const rowPg = db.prepare("SELECT order_id FROM velianpay_payment WHERE ref_table = 'muller_topup' AND ref_id = ?").get(refId) as { order_id: string }
  const r = await kirimWebhook({ event: 'payment.paid', transaction_id: 'trx_qg_x', external_order_id: rowPg.order_id, base_amount: 70000, unique_code: 7, total_amount: 1000 })
  assert.equal(r.status, 200)
  assert.equal(saldoMuller(950004), 0)
  const rowRef = db.prepare('SELECT status FROM muller_topup WHERE id = ?').get(refId) as { status: string }
  assert.equal(rowRef.status, 'pending')
})

test('polling status QRISGate PAID mengkredit sekali (jalur pollVelianpayPayments)', async () => {
  seedUser(950005)
  const refId = seedTopup(950005, 80000)
  const created = await createVelianpayPayment({ refTable: 'muller_topup', refId, userId: 950005, baseAmount: 80000, description: 'Top-up Muller' })
  assert.ok(created)
  const rowPg = db.prepare("SELECT order_id, payment_id FROM velianpay_payment WHERE ref_table = 'muller_topup' AND ref_id = ?").get(refId) as { order_id: string; payment_id: string }
  statusByTx.set(rowPg.payment_id, { status: 'PAID', total_amount: 80007 })

  const r1 = await pollVelianpayPayments({ orderId: rowPg.order_id })
  assert.equal(r1.paid, 1)
  assert.equal(saldoMuller(950005), 80007)
  const r2 = await pollVelianpayPayments({ orderId: rowPg.order_id })
  assert.equal(r2.paid, 0)
  assert.equal(saldoMuller(950005), 80007)
})

test('auto-approve lisensi: polling QRISGate PAID mengaktifkan lisensi tanpa webhook', async () => {
  const { classifyNewUser, getLicenseState } = await import('../server/lib/license.js')
  seedUser(950006)
  classifyNewUser(950006)
  assert.equal(getLicenseState(950006).isActive, false)

  const refId = (() => {
    const info = db.prepare(
      "INSERT INTO license_payments (user_id, channel, amount, unique_code, amount_total, status) VALUES (950006, 'VELIANPAY', 75000, 137, 75137, 'pending')",
    ).run()
    return Number(info.lastInsertRowid)
  })()
  const created = await createVelianpayPayment({ refTable: 'license_payments', refId, userId: 950006, baseAmount: 75000, description: 'Lisensi Bulanan — uji' })
  assert.ok(created)
  const rowPg = db.prepare("SELECT order_id, payment_id FROM velianpay_payment WHERE ref_table = 'license_payments' AND ref_id = ?").get(refId) as { order_id: string; payment_id: string }
  assert.match(rowPg.order_id, /^qrisgate-/)
  statusByTx.set(rowPg.payment_id, { status: 'PAID', total_amount: created.payable_amount })

  const r = await pollVelianpayPayments({ orderId: rowPg.order_id })
  assert.equal(r.paid, 1)
  assert.equal(getLicenseState(950006).isActive, true, 'lisensi aktif otomatis dari polling QRISGate')
})

test('verifyQrisgateSignature: valid, prefix sha256=, tamper & format salah ditolak', () => {
  const raw = '{"event":"payment.paid"}'
  const ts = Math.floor(Date.now() / 1000)
  const sig = tandaTangan(raw, ts)
  assert.equal(verifyQrisgateSignature({ rawBody: raw, signature: sig, timestamp: ts, secret: SECRET }), true)
  assert.equal(verifyQrisgateSignature({ rawBody: raw, signature: `sha256=${sig}`, timestamp: String(ts), secret: SECRET }), true)
  assert.equal(verifyQrisgateSignature({ rawBody: `${raw} `, signature: sig, timestamp: ts, secret: SECRET }), false)
  assert.equal(verifyQrisgateSignature({ rawBody: raw, signature: 'bukan-hex', timestamp: ts, secret: SECRET }), false)
  assert.equal(verifyQrisgateSignature({ rawBody: raw, signature: sig, timestamp: ts - 301, secret: SECRET }), false)
})
