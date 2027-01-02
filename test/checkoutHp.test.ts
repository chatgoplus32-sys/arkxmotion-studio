/**
 * Item 3 Paket UX Member — Checkout HP (QRISGate):
 *  - salin nominal persis termasuk kode unik (clipboard + fallback HP lama)
 *  - unduh gambar QR (blob, fallback buka langsung)
 *  - countdown hanya dari expires_at server/gateway (disimpan + dikembalikan)
 *  - tombol "Sudah bayar, cek sekarang": hanya pemilik, rate-limit wajar,
 *    idempoten — klik berkali-kali/bersamaan webhook/polling tidak dobel kredit
 *  - hasil jelas: belum terbayar / lunas / kedaluwarsa
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'
import jwt from 'jsonwebtoken'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'checkout-hp-test-secret'
process.env.QRISGATE_API_KEY = 'qg_test_key'
process.env.QRISGATE_WEBHOOK_SECRET = 'whsec_test_rahasia'
delete process.env.PAYGATEME_API_KEY
delete process.env.PAYGATEME_ENABLED

const { default: db } = await import('../server/db.js')
const { createVelianpayPayment, pollVelianpayPayments } = await import('../server/lib/velianpay.js')
const { processQrisgateEvent } = await import('../server/lib/qrisgate.js')
const { parseCheckoutExpiry } = await import('../server/lib/checkoutExpiry.js')
const paymentsRoutes = (await import('../server/routes/payments.js')).default
const { resetCekManualUntukTes } = await import('../server/routes/payments.js')
const {
  nominalUntukDisalin, salinTeks, sisaCountdownMs, formatCountdown,
  namaFileQr, unduhGambarQr,
} = await import('../src/lib/checkoutHp.ts')

// ── QRISGate palsu ───────────────────────────────────────────────────────────
const EXPIRES_AT = new Date(Date.now() + 15 * 60_000).toISOString()
let createCount = 0
let statusCount = 0
let statusDelayMs = 0
const statusByTx = new Map<string, { status: string; total_amount: number }>()
const originalFetch = globalThis.fetch
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url || input)
  if (!url.startsWith('https://qrisgate.web.id/')) return originalFetch(input, init)
  if (url === 'https://qrisgate.web.id/api/v1/transactions' && init?.method === 'POST') {
    createCount++
    const body = JSON.parse(String(init.body || '{}'))
    const id = `trx_hp_${createCount}`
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
        qr_image_base64: 'data:image/png;base64,FAKEPNG',
        checkout_url: `https://qrisgate.web.id/pay/${id}`,
        status: 'PENDING',
        expires_at: EXPIRES_AT,
      },
    }, { status: 201 })
  }
  const m = /\/api\/v1\/transactions\/([^/]+)$/.exec(url)
  if (m) {
    statusCount++
    if (statusDelayMs) await new Promise((r) => setTimeout(r, statusDelayMs))
    const st = statusByTx.get(m[1]) || { status: 'PENDING', total_amount: 0 }
    return Response.json({
      success: true,
      data: { transaction_id: m[1], status: st.status, total_amount: st.total_amount, expires_at: EXPIRES_AT },
    })
  }
  return Response.json({ error: 'tidak dikenal' }, { status: 404 })
}) as typeof fetch

const app = express()
app.use(express.json())
app.use('/api/payments', paymentsRoutes)
const server = app.listen(0, '127.0.0.1')
await new Promise<void>((resolve) => server.once('listening', () => resolve()))
const BASE = `http://127.0.0.1:${(server.address() as any).port}`
after(() => { globalThis.fetch = originalFetch; server.close(); db.close() })

const tokenUser = (id: number, role = 'user') =>
  jwt.sign({ id, email: `hp${id}@example.test`, role }, process.env.JWT_SECRET!)
function seedUser(id: number, role = 'user') {
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, ?, 'x', ?, ?, 1, 'pro')")
    .run(id, `hp${id}@example.test`, `User ${id}`, role)
}
function seedTopup(userId: number, amount: number): number {
  const info = db.prepare(
    `INSERT INTO muller_topup (user_id, amount, unique_code, amount_total, status) VALUES (?, ?, 137, ?, 'pending')`,
  ).run(userId, amount, amount + 137)
  return Number(info.lastInsertRowid)
}
const saldo = (id: number) =>
  (db.prepare('SELECT balance FROM muller_balance WHERE user_id = ?').get(id) as { balance: number } | undefined)?.balance ?? 0
async function buatCheckout(userId: number, amount: number) {
  const refId = seedTopup(userId, amount)
  const checkout = await createVelianpayPayment({
    refTable: 'muller_topup', refId, userId, baseAmount: amount, description: 'Top-up Muller',
  })
  assert.ok(checkout)
  const row = db.prepare(
    "SELECT order_id, payment_id, expires_at FROM velianpay_payment WHERE ref_table = 'muller_topup' AND ref_id = ?",
  ).get(refId) as { order_id: string; payment_id: string; expires_at: string | null }
  return { refId, checkout, ...row }
}
async function cekManual(token: string | null, refId: number, refTable = 'muller_topup') {
  const res = await originalFetch(`${BASE}/api/payments/qris/check-status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ refTable, refId }),
  })
  return { status: res.status, body: await res.json().catch(() => null) as any }
}

// ── Salin nominal persis ─────────────────────────────────────────────────────
test('nominal tersalin persis termasuk kode unik, tanpa Rp/pemisah', async () => {
  assert.equal(nominalUntukDisalin(50007), '50007')
  assert.equal(nominalUntukDisalin(150007), '150007')
  assert.equal(nominalUntukDisalin(0), null)
  assert.equal(nominalUntukDisalin(null), null)

  let tersalin = ''
  const ok = await salinTeks(nominalUntukDisalin(50007)!, {
    clipboard: { writeText: async (t: string) => { tersalin = t } },
    dokumen: null,
  })
  assert.equal(ok, true)
  assert.equal(tersalin, '50007', 'yang masuk clipboard harus persis nominal uniknya')
})

test('salin fallback HP lama: clipboard ditolak/absen → textarea execCommand', async () => {
  const dibuat: any[] = []
  const dokumenPalsu = {
    createElement: () => {
      const el: any = { value: '', style: {}, setAttribute() {}, focus() {}, select() {}, setSelectionRange() {} }
      dibuat.push(el)
      return el
    },
    body: { appendChild() {}, removeChild() {} },
    execCommand: (perintah: string) => perintah === 'copy',
  }
  const ok = await salinTeks('75007', {
    clipboard: { writeText: async () => { throw new Error('izin ditolak') } },
    dokumen: dokumenPalsu as any,
  })
  assert.equal(ok, true)
  assert.equal(dibuat[0].value, '75007')

  const gagal = await salinTeks('75007', { clipboard: null, dokumen: null })
  assert.equal(gagal, false, 'tanpa jalur salin apa pun harus jujur gagal')
})

// ── Countdown dari expiry server ─────────────────────────────────────────────
test('countdown dihitung dari expires_at server, bukan karangan klien', () => {
  const sekarang = Date.parse('2027-01-02T13:00:00.000Z')
  assert.equal(sisaCountdownMs('2027-01-02T13:15:00.000Z', sekarang), 15 * 60_000)
  assert.equal(formatCountdown(15 * 60_000), '15:00')
  assert.equal(formatCountdown(61_000), '01:01')
  assert.equal(formatCountdown(3_661_000), '1:01:01')
  assert.ok((sisaCountdownMs('2027-01-02T12:59:00.000Z', sekarang) ?? 0) < 0)
  assert.equal(sisaCountdownMs(null, sekarang), null, 'tanpa expiry server tidak ada countdown')
  assert.equal(sisaCountdownMs('bukan-tanggal', sekarang), null)

  assert.equal(parseCheckoutExpiry(EXPIRES_AT), EXPIRES_AT)
  assert.equal(parseCheckoutExpiry(Math.floor(Date.parse(EXPIRES_AT) / 1000)), new Date(Math.floor(Date.parse(EXPIRES_AT) / 1000) * 1000).toISOString())
  assert.equal(parseCheckoutExpiry('sampah'), null)
  assert.equal(parseCheckoutExpiry(null), null)
})

test('create checkout QRISGate: expires_at gateway disimpan + dikembalikan + dipakai ulang', async () => {
  seedUser(960001)
  const { refId, checkout, expires_at } = await buatCheckout(960001, 40000)
  assert.equal(checkout.expires_at, EXPIRES_AT)
  assert.equal(expires_at, EXPIRES_AT, 'expiry harus tersimpan di velianpay_payment')
  const sebelum = createCount
  const lagi = await createVelianpayPayment({
    refTable: 'muller_topup', refId, userId: 960001, baseAmount: 40000, description: 'Top-up Muller',
  })
  assert.equal(lagi?.expires_at, EXPIRES_AT, 'checkout reuse tetap membawa expiry yang sama')
  assert.equal(createCount, sebelum)
})

// ── Unduh QR ─────────────────────────────────────────────────────────────────
test('unduh QR: blob data-URL jadi file png bernama nominal; fetch gagal → buka langsung', async () => {
  assert.equal(namaFileQr(50007), 'qris-arkxmotion-50007.png')
  const klik: any[] = []
  const dokumenPalsu = {
    createElement: () => {
      const el: any = { click() { klik.push({ href: el.href, download: el.download, target: el.target }) } }
      return el
    },
    body: { appendChild() {}, removeChild() {} },
  }
  const cara = await unduhGambarQr('data:image/png;base64,FAKEPNG', 50007, {
    fetchFn: (async () => new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 })) as typeof fetch,
    dokumen: dokumenPalsu as any,
    buatObjectUrl: () => 'blob:qr-palsu',
    cabutObjectUrl: () => {},
  })
  assert.equal(cara, 'blob')
  assert.deepEqual(klik[0], { href: 'blob:qr-palsu', download: 'qris-arkxmotion-50007.png', target: undefined })

  klik.length = 0
  const cara2 = await unduhGambarQr('https://cdn.example.test/qr.png', 50007, {
    fetchFn: (async () => { throw new Error('CORS') }) as typeof fetch,
    dokumen: dokumenPalsu as any,
  })
  assert.equal(cara2, 'langsung')
  assert.equal(klik[0].href, 'https://cdn.example.test/qr.png')
  assert.equal(klik[0].target, '_blank')
})

// ── Cek manual: belum / rate-limit / otorisasi ───────────────────────────────
test('cek manual belum terbayar + rate-limit jeda per checkout', async () => {
  seedUser(960002)
  const { refId } = await buatCheckout(960002, 50000)
  resetCekManualUntukTes()
  const r1 = await cekManual(tokenUser(960002), refId)
  assert.equal(r1.status, 200, JSON.stringify(r1.body))
  assert.equal(r1.body.status, 'pending')
  assert.match(r1.body.detail, /Belum terbayar/)
  assert.equal(r1.body.expires_at, EXPIRES_AT)
  assert.equal(saldo(960002), 0)

  const sebelum = statusCount
  const r2 = await cekManual(tokenUser(960002), refId)
  assert.equal(r2.status, 429, 'klik beruntun harus kena rate-limit')
  assert.ok(r2.body.retry_after_seconds >= 1)
  assert.equal(statusCount, sebelum, 'rate-limit tidak boleh mengetuk gateway lagi')
})

test('cek manual hanya pemilik: user lain & admin bukan pemilik ditolak 404 tanpa kredit', async () => {
  seedUser(960003)
  seedUser(960004)
  seedUser(960005, 'admin')
  const { refId, payment_id } = await buatCheckout(960003, 60000)
  statusByTx.set(payment_id, { status: 'PAID', total_amount: 60007 })
  resetCekManualUntukTes()
  const sebelum = statusCount

  const orangLain = await cekManual(tokenUser(960004), refId)
  assert.equal(orangLain.status, 404)
  const adminBukanPemilik = await cekManual(tokenUser(960005, 'admin'), refId)
  assert.equal(adminBukanPemilik.status, 404, 'admin=member: cek manual hanya untuk pemilik checkout')
  const tanpaToken = await cekManual(null, refId)
  assert.equal(tanpaToken.status, 401)
  assert.equal(statusCount, sebelum, 'penolakan otorisasi tidak boleh mengetuk gateway')
  assert.equal(saldo(960003), 0, 'cek oleh bukan pemilik tidak boleh mengkredit')

  // Pemiliknya sendiri bisa — dan admin yang checkout sendiri juga bisa.
  const pemilik = await cekManual(tokenUser(960003), refId)
  assert.equal(pemilik.body.status, 'paid')
  assert.equal(saldo(960003), 60007)

  const milikAdmin = await buatCheckout(960005, 30000)
  statusByTx.set(milikAdmin.payment_id, { status: 'PAID', total_amount: 30007 })
  resetCekManualUntukTes()
  const adminSendiri = await cekManual(tokenUser(960005, 'admin'), milikAdmin.refId)
  assert.equal(adminSendiri.body.status, 'paid')
  assert.equal(saldo(960005), 30007)
})

// ── Cek manual idempoten ─────────────────────────────────────────────────────
test('cek manual lunas idempoten: klik bersamaan + ulang + webhook + polling tidak dobel kredit', async () => {
  seedUser(960006)
  const { refId, payment_id, order_id } = await buatCheckout(960006, 80000)
  statusByTx.set(payment_id, { status: 'PAID', total_amount: 80007 })
  resetCekManualUntukTes()
  statusDelayMs = 60
  const sebelum = statusCount
  const hasil = await Promise.all(
    Array.from({ length: 5 }, () => cekManual(tokenUser(960006), refId)),
  )
  statusDelayMs = 0
  for (const r of hasil) {
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.status, 'paid')
    assert.match(r.body.detail, /LUNAS/)
  }
  assert.equal(statusCount - sebelum, 1, 'klik bersamaan bergabung ke satu panggilan gateway')
  assert.equal(saldo(960006), 80007, 'kredit tepat sekali')

  // Klik lagi sesudah lunas: dijawab lokal, tanpa gateway, tanpa kredit ulang.
  const sebelum2 = statusCount
  const lagi = await cekManual(tokenUser(960006), refId)
  assert.equal(lagi.body.status, 'paid')
  assert.equal(statusCount, sebelum2)
  assert.equal(saldo(960006), 80007)

  // Webhook replay + polling sesudah cek manual: tetap sekali.
  processQrisgateEvent({
    event: 'payment.paid', transaction_id: payment_id, external_order_id: order_id,
    base_amount: 80000, unique_code: 7, total_amount: 80007,
  })
  await pollVelianpayPayments({ orderId: order_id })
  assert.equal(saldo(960006), 80007, 'webhook/polling sesudah cek manual tidak dobel kredit')
})

test('cek manual kedaluwarsa: hasil jelas, tanpa kredit; bayar mepet sesudahnya tetap dikredit sekali', async () => {
  seedUser(960007)
  const { refId, payment_id } = await buatCheckout(960007, 45000)
  statusByTx.set(payment_id, { status: 'EXPIRED', total_amount: 45007 })
  resetCekManualUntukTes()
  const r1 = await cekManual(tokenUser(960007), refId)
  assert.equal(r1.body.status, 'expired')
  assert.match(r1.body.detail, /Kedaluwarsa/)
  assert.equal(saldo(960007), 0)
  const row = db.prepare(
    "SELECT status FROM velianpay_payment WHERE ref_table = 'muller_topup' AND ref_id = ?",
  ).get(refId) as { status: string }
  assert.equal(row.status, 'expired')

  // Ternyata member sudah membayar mepet kedaluwarsa: cek berikutnya lunas.
  statusByTx.set(payment_id, { status: 'PAID', total_amount: 45007 })
  resetCekManualUntukTes()
  const r2 = await cekManual(tokenUser(960007), refId)
  assert.equal(r2.body.status, 'paid')
  assert.equal(saldo(960007), 45007)
})

// ── Segel UI ─────────────────────────────────────────────────────────────────
test('segel UI checkout HP: salin/unduh/countdown/cek manual terpasang di komponen bersama', () => {
  const panel = readFileSync(new URL('../src/components/QrisPayment.tsx', import.meta.url), 'utf8')
  assert.match(panel, /Salin nominal/)
  assert.match(panel, /Unduh QR/)
  assert.match(panel, /Sudah bayar, cek sekarang/)
  assert.match(panel, /CountdownCheckout/)
  assert.match(panel, /expiresAt/)
  // Halaman topup standar meneruskan identitas pengajuan + expiry server.
  for (const [halaman, tabel] of [
    ['NexaBotTopup', 'nexabot_topup'],
    ['SeaviTopup', 'seavi_topup'],
    ['UniverseAiTopup', 'universeai_topup'],
    ['License', 'license_payments'],
  ] as const) {
    const s = readFileSync(new URL(`../src/pages/${halaman}.tsx`, import.meta.url), 'utf8')
    assert.ok(s.includes(`refTable="${tabel}"`), `${halaman} belum meneruskan refTable`)
    assert.ok(s.includes('expiresAt='), `${halaman} belum meneruskan expiresAt`)
  }
})
