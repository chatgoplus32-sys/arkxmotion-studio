/**
 * Paket Uang & Kepercayaan item 3 — pembayaran QRISGate tidak buta:
 * webhook order tidak dikenal / expired / lunas setelah checkout ditutup /
 * event asing / signature invalid / create gagal semuanya tercatat di
 * payment_verify_log + alert admin (notifikasi panel yang ada), paid_late
 * konsisten dengan CHECK constraint, panel admin menampilkan webhook
 * terakhir / poll terakhir / pending tertua, dan webhook bebas rate-limit
 * publik yang salah.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import express from 'express'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-secret-qrisgate-alert'
process.env.QRISGATE_API_KEY = 'qg_test_key'
process.env.QRISGATE_WEBHOOK_SECRET = 'whsec_test_rahasia'
delete process.env.PAYGATEME_API_KEY
delete process.env.PAYGATEME_ENABLED

const { default: db } = await import('../server/db.js')
const { createVelianpayPayment, pollVelianpayPayments, infoPanelPembayaran } = await import('../server/lib/velianpay.js')
const qrisgateWebhookRoutes = (await import('../server/routes/qrisgateWebhook.js')).default

let createCount = 0
let gagalCreate = false
const originalFetch = globalThis.fetch
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url || input)
  if (!url.startsWith('https://qrisgate.web.id/')) return originalFetch(input, init)
  if (url === 'https://qrisgate.web.id/api/v1/transactions' && init?.method === 'POST') {
    if (gagalCreate) return Response.json({ error: 'gateway down' }, { status: 500 })
    createCount++
    const body = JSON.parse(String(init.body || '{}'))
    const id = `trx_qga_${createCount}`
    return Response.json({
      success: true,
      data: {
        transaction_id: id,
        external_order_id: body.external_order_id,
        total_amount: Number(body.amount) + 7,
        qr_image_base64: 'data:image/png;base64,FAKEPNG',
        checkout_url: `https://qrisgate.web.id/pay/${id}`,
        status: 'PENDING',
      },
    }, { status: 201 })
  }
  const m = /\/api\/v1\/transactions\/([^/]+)$/.exec(url)
  if (m) {
    return Response.json({ success: true, data: { transaction_id: m[1], status: 'PENDING', total_amount: 0 } })
  }
  return Response.json({ error: 'tidak dikenal' }, { status: 404 })
}) as typeof fetch

const app = express()
app.use('/api/public/qrisgate/webhook', express.raw({ type: '*/*', limit: '256kb' }), qrisgateWebhookRoutes)
const server = app.listen(0, '127.0.0.1')
await new Promise<void>((resolve) => server.once('listening', () => resolve()))
const BASE = `http://127.0.0.1:${(server.address() as any).port}`
after(() => { globalThis.fetch = originalFetch; server.close(); db.close() })

const SECRET = 'whsec_test_rahasia'
function seedUser(id: number) {
  db.prepare("INSERT INTO users (id, email, password, name, approved, plan) VALUES (?, ?, 'x', ?, 1, 'pro')")
    .run(id, `qga${id}@example.test`, `User ${id}`)
}
function seedTopup(userId: number, amount: number): number {
  const info = db.prepare(
    `INSERT INTO muller_topup (user_id, amount, unique_code, amount_total, status) VALUES (?, ?, 137, ?, 'pending')`,
  ).run(userId, amount, amount + 137)
  return Number(info.lastInsertRowid)
}
async function buatCheckout(userId: number, amount: number) {
  const refId = seedTopup(userId, amount)
  const created = await createVelianpayPayment({
    refTable: 'muller_topup', refId, userId, baseAmount: amount, description: 'Top-up Muller',
  })
  assert.ok(created)
  const row = db.prepare(
    "SELECT id, order_id, payment_id, status FROM velianpay_payment WHERE ref_table = 'muller_topup' AND ref_id = ?",
  ).get(refId) as { id: number; order_id: string; payment_id: string; status: string }
  return { refId, created, row }
}
const saldoMuller = (id: number) =>
  (db.prepare('SELECT balance FROM muller_balance WHERE user_id = ?').get(id) as { balance: number } | undefined)?.balance ?? 0
const jumlahLog = (action: string) =>
  (db.prepare("SELECT COUNT(*) AS n FROM payment_verify_log WHERE source = 'qrisgate' AND action = ?").get(action) as { n: number }).n
const jumlahNotifAdmin = (judulLike: string) =>
  (db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE target = 'admins' AND title LIKE ?").get(judulLike) as { n: number }).n
const statusCheckout = (id: number) =>
  (db.prepare('SELECT status FROM velianpay_payment WHERE id = ?').get(id) as { status: string }).status

async function kirimWebhook(payload: any, opts: { secret?: string } = {}) {
  const raw = JSON.stringify(payload)
  const ts = Math.floor(Date.now() / 1000)
  const signature = crypto.createHmac('sha256', opts.secret || SECRET).update(`${ts}.${raw}`).digest('hex')
  const res = await originalFetch(`${BASE}/api/public/qrisgate/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-qrisgate-timestamp': String(ts),
      'x-qrisgate-signature': signature,
    },
    body: raw,
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

test('webhook order tidak dikenal: 200 tapi tercatat + alert admin, replay tidak spam', async () => {
  const payload = {
    event: 'payment.paid', transaction_id: 'trx_asing',
    external_order_id: 'qrisgate-muller_topup-999999-a0', total_amount: 50007,
  }
  const r1 = await kirimWebhook(payload)
  assert.equal(r1.status, 200)
  assert.equal(jumlahLog('webhook_received'), 1, 'webhook valid tercatat untuk panel webhook terakhir')
  assert.equal(jumlahLog('webhook_unknown_order'), 1)
  assert.equal(jumlahNotifAdmin('%order tidak dikenal%'), 1)

  const r2 = await kirimWebhook(payload)
  assert.equal(r2.status, 200)
  assert.equal(jumlahLog('webhook_unknown_order'), 1, 'replay order asing yang sama tidak menggandakan log/alert')
  assert.equal(jumlahNotifAdmin('%order tidak dikenal%'), 1)
})

test('webhook expired: checkout ditutup, tercatat + alert (pengajuan masih pending), replay tidak spam', async () => {
  seedUser(960001)
  const { row } = await buatCheckout(960001, 40000)
  const payload = { event: 'payment.expired', transaction_id: row.payment_id, external_order_id: row.order_id }
  const r1 = await kirimWebhook(payload)
  assert.equal(r1.status, 200)
  assert.equal(statusCheckout(row.id), 'expired')
  assert.equal(jumlahLog('webhook_expired'), 1)
  assert.equal(jumlahNotifAdmin('%Checkout QRISGate kedaluwarsa%'), 1)

  const r2 = await kirimWebhook(payload)
  assert.equal(r2.status, 200)
  assert.equal(statusCheckout(row.id), 'expired')
  assert.equal(jumlahNotifAdmin('%Checkout QRISGate kedaluwarsa%'), 1, 'replay expired tidak alert ulang')
})

test('lunas setelah checkout expired + pengajuan pending: tetap dikredit sekali + tercatat', async () => {
  seedUser(960002)
  const { row } = await buatCheckout(960002, 50000)
  await kirimWebhook({ event: 'payment.expired', transaction_id: row.payment_id, external_order_id: row.order_id })
  assert.equal(statusCheckout(row.id), 'expired')

  const payload = {
    event: 'payment.paid', transaction_id: row.payment_id,
    external_order_id: row.order_id, total_amount: 50007,
  }
  const r1 = await kirimWebhook(payload)
  assert.equal(r1.status, 200)
  assert.equal(saldoMuller(960002), 50007, 'uang yang masuk setelah expired tidak boleh hilang')
  assert.equal(statusCheckout(row.id), 'paid')
  assert.equal(jumlahLog('late_paid_approved'), 1)
  assert.equal(jumlahNotifAdmin('%sudah dikredit%'), 1)

  const r2 = await kirimWebhook(payload)
  assert.equal(r2.status, 200)
  assert.equal(saldoMuller(960002), 50007, 'replay tidak kredit dobel')
})

test('lunas setelah expired + pengajuan tidak pending: paid_late (lolos CHECK) + alert, tanpa kredit', async () => {
  seedUser(960003)
  const { refId, row } = await buatCheckout(960003, 60000)
  await kirimWebhook({ event: 'payment.expired', transaction_id: row.payment_id, external_order_id: row.order_id })
  db.prepare("UPDATE muller_topup SET status = 'rejected' WHERE id = ?").run(refId)

  const payload = {
    event: 'payment.paid', transaction_id: row.payment_id,
    external_order_id: row.order_id, total_amount: 60007,
  }
  const r1 = await kirimWebhook(payload)
  assert.equal(r1.status, 200)
  assert.equal(saldoMuller(960003), 0, 'pengajuan rejected tidak dikredit otomatis')
  assert.equal(statusCheckout(row.id), 'paid_late', 'paid_late harus konsisten dengan CHECK constraint')
  assert.equal(jumlahLog('late_paid_unreconciled'), 1)
  assert.equal(jumlahNotifAdmin('%belum terekonsiliasi%'), 1)

  const r2 = await kirimWebhook(payload)
  assert.equal(r2.status, 200)
  assert.equal(statusCheckout(row.id), 'paid_late')
  assert.equal(jumlahNotifAdmin('%belum terekonsiliasi%'), 1, 'replay paid_late tidak spam alert')
  assert.equal(saldoMuller(960003), 0)
})

test('webhook event tidak dikenal: tercatat + alert admin', async () => {
  seedUser(960004)
  const { row } = await buatCheckout(960004, 70000)
  const r = await kirimWebhook({
    event: 'payment.refunded', transaction_id: row.payment_id,
    external_order_id: row.order_id, total_amount: 70007,
  })
  assert.equal(r.status, 200)
  assert.equal(statusCheckout(row.id), 'pending', 'event asing tidak mengubah status/kredit')
  assert.equal(saldoMuller(960004), 0)
  assert.equal(jumlahLog('webhook_unknown_event'), 1)
  assert.equal(jumlahNotifAdmin('%event tidak dikenal%'), 1)
})

test('signature invalid: 401, tercatat + alert admin ter-throttle', async () => {
  const payload = { event: 'payment.paid', external_order_id: 'qrisgate-apa-pun', total_amount: 1000 }
  const r1 = await kirimWebhook(payload, { secret: 'secret-salah' })
  assert.equal(r1.status, 401)
  assert.equal(jumlahLog('webhook_signature_invalid'), 1)
  assert.equal(jumlahNotifAdmin('%signature tidak valid%'), 1)

  const r2 = await kirimWebhook(payload, { secret: 'secret-salah' })
  assert.equal(r2.status, 401)
  assert.equal(jumlahLog('webhook_signature_invalid'), 1, 'serangan signature tidak membanjiri log/panel')
  assert.equal(jumlahNotifAdmin('%signature tidak valid%'), 1)
})

test('create QRISGate gagal: tercatat per order + alert admin ter-throttle', async () => {
  seedUser(960005)
  gagalCreate = true
  try {
    const ref1 = seedTopup(960005, 80000)
    const hasil1 = await createVelianpayPayment({
      refTable: 'muller_topup', refId: ref1, userId: 960005, baseAmount: 80000, description: 'Top-up Muller',
    })
    assert.equal(hasil1, null)
    assert.equal(jumlahLog('create_failed'), 1)
    assert.equal(jumlahNotifAdmin('%Checkout QRIS QRISGate gagal%'), 1)

    const ref2 = seedTopup(960005, 81000)
    const hasil2 = await createVelianpayPayment({
      refTable: 'muller_topup', refId: ref2, userId: 960005, baseAmount: 81000, description: 'Top-up Muller',
    })
    assert.equal(hasil2, null)
    assert.equal(jumlahLog('create_failed'), 2, 'log per order tetap ditulis')
    assert.equal(jumlahNotifAdmin('%Checkout QRIS QRISGate gagal%'), 1, 'alert create di-throttle 60 detik')
  } finally {
    gagalCreate = false
  }
})

test('panel admin: webhook terakhir, poll terakhir, pending tertua, paid_late', async () => {
  seedUser(960006)
  const { refId, row } = await buatCheckout(960006, 90000)
  // Umur 2 jam + cek valid terakhir 11 menit lalu: jatuh tempo menurut
  // jadwal due adaptif (bucket 2–24 jam = tiap 10 menit).
  db.prepare("UPDATE velianpay_payment SET created_at = datetime('now', '-2 hours'), updated_at = datetime('now', '-11 minutes') WHERE id = ?").run(row.id)

  const poll = await pollVelianpayPayments()
  assert.ok(poll.checked >= 1)

  const info = infoPanelPembayaran()
  assert.ok(info.last_webhook_at, 'webhook terakhir harus terlihat di panel')
  assert.match(info.last_webhook_detail || '', /Webhook/)
  assert.ok(info.last_signature_invalid_at, 'signature invalid terakhir terlihat')
  assert.ok(info.last_poll_at, 'poll terakhir harus terlihat di panel')
  assert.match(info.last_poll_detail || '', /dicek/)
  assert.equal(info.oldest_pending?.order_id, row.order_id, 'pending tertua adalah checkout 2 jam lalu')
  assert.equal(info.oldest_pending?.ref_id, refId)
  assert.ok((info.oldest_pending?.age_seconds || 0) >= 7000)
  assert.ok(info.paid_late >= 1, 'paid_late menunggu rekonsiliasi terlihat di panel')
})

test('webhook QRISGate bebas rate-limit publik + panel menampilkan tiga info gateway', () => {
  const index = fs.readFileSync(new URL('../server/index.ts', import.meta.url), 'utf8')
  assert.match(index, /startsWith\('\/qrisgate\/webhook'\)/, 'webhook QRISGate dikecualikan dari rate-limit publik')
  const panel = fs.readFileSync(new URL('../src/pages/AdminTopup.tsx', import.meta.url), 'utf8')
  assert.match(panel, /Webhook terakhir/)
  assert.match(panel, /Poll terakhir/)
  assert.match(panel, /Pending tertua/)
  assert.match(panel, /paid_late/)
})
