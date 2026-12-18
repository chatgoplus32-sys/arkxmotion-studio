/**
 * Join member baru = LISENSI (pengganti fee join Rp250rb untuk pendaftar
 * setelah aktivasi). Mengunci keputusan owner 13 Des 2026:
 *  - Register baru terklasifikasi MONTHLY_LICENSE, approved=0.
 *  - POST /api/membership/payment (fee join lama) DITOLAK untuk akun itu
 *    (code LICENSE_REQUIRED) dan QRIS join lama by-email juga tertutup.
 *  - Bayar lisensi via payment-by-token (VelianPay) / PayGateMe native:
 *    lunas -> akun approved + plan pro + lisensi aktif 30 hari -> bisa login.
 *  - Pendaftar pra-aktivasi (tanpa baris klasifikasi) tetap menyelesaikan
 *    pembayaran join lama persis seperti semula.
 *  - Member existing ditolak dari endpoint lisensi-by-token (EXISTING_MEMBER).
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-secret-license-join'
process.env.PAYGATEME_SECRET = 'pgm-join-test-secret'
process.env.VELIANPAY_ENABLED = 'false'
// Hermetic terhadap .env produksi: mode native yang diuji tidak boleh
// berubah jadi sidecar/QRISGate hanya karena .env VPS terisi.
process.env.PAYGATEME_SIDECAR_URL = ''
process.env.QRISGATE_API_KEY = ''

const { default: db } = await import('../server/db.js')
const { getLicenseState } = await import('../server/lib/license.js')
const { matchIncomingAmount } = await import('../server/lib/qrisPayment.js')
const { buildEmv, parseEmv } = await import('../server/lib/paygatemeQris.js')
const { setPaygatemeEnabled, setPaygatemeStaticQris } = await import('../server/lib/paygateme.js')

const express = (await import('express')).default
const { default: authRoutes } = await import('../server/routes/auth.js')
const { default: licenseRoutes } = await import('../server/routes/license.js')
const { default: membershipRoutes } = await import('../server/routes/membership.js')
const { default: paymentsRoutes } = await import('../server/routes/payments.js')

const app = express()
app.use(express.json())
app.use('/api/auth', authRoutes)
app.use('/api/license', licenseRoutes)
app.use('/api/membership', membershipRoutes)
app.use('/api/payments', paymentsRoutes)
const server = app.listen(0, '127.0.0.1')
await new Promise<void>((resolve) => server.once('listening', () => resolve()))
const BASE = `http://127.0.0.1:${(server.address() as any).port}`

after(() => { server.close(); (server as any).closeAllConnections?.(); db.close() })

async function call(path: string, body?: any, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => ({})) }
}

async function register(email: string) {
  const r = await call('/api/auth/register', { email, password: 'password-kuat-12', name: 'Tester Join' })
  assert.equal(r.status, 201, JSON.stringify(r.json))
  return r.json as { paymentToken: string; needsApproval: boolean }
}

function userByEmail(email: string) {
  return db.prepare('SELECT id, approved, plan, pro_since FROM users WHERE email = ?').get(email) as any
}

test('member baru: fee join lama ditutup, lisensi jadi satu-satunya jalan join', async () => {
  const { paymentToken } = await register('baru1@test.dev')
  const u = userByEmail('baru1@test.dev')
  assert.equal(u.approved, 0)
  assert.equal(u.plan, 'free')
  assert.equal(getLicenseState(u.id).kind, 'MONTHLY_LICENSE')

  // Jalur 250rb lama tertutup untuk akun ini — dua pintu sekaligus.
  const feeJoin = await call('/api/membership/payment', { token: paymentToken })
  assert.equal(feeJoin.status, 400)
  assert.equal(feeJoin.json.code, 'LICENSE_REQUIRED')
  const joinRows = db.prepare('SELECT COUNT(*) AS n FROM membership_payments WHERE user_id = ?').get(u.id) as any
  assert.equal(joinRows.n, 0, 'tidak ada baris fee join yang tercipta')

  const qrisLama = await call('/api/payments/qris/membership', { email: 'baru1@test.dev' })
  assert.equal(qrisLama.status, 400)
  assert.equal(qrisLama.json.code, 'LICENSE_REQUIRED')

  // Bayar lisensi via token (VelianPay), nominal dikunci server Rp75.000+.
  const pay = await call('/api/license/payment-by-token', { token: paymentToken, channel: 'velianpay' })
  assert.equal(pay.status, 201, JSON.stringify(pay.json))
  assert.equal(pay.json.channel, 'VELIANPAY')
  assert.equal(pay.json.payment.amount, 75000)
  assert.ok(pay.json.payment.amountTotal > 75000)

  // Status pendaftaran memuat info lisensi untuk halaman cek status.
  const st = await call('/api/auth/status', { email: 'baru1@test.dev' })
  assert.equal(st.json.licenseKind, 'MONTHLY_LICENSE')
  assert.equal(st.json.licensePayment?.status, 'pending')
  assert.equal(st.json.licensePayment?.amountTotal, pay.json.payment.amountTotal)

  // Lunas terdeteksi (mesin nominal existing) -> akun aktif + Pro + lisensi.
  const matched = matchIncomingAmount(pay.json.payment.amountTotal, { source: 'email', from: 'bank@test.dev', subject: 'QRIS masuk' })
  assert.equal(matched.action, 'auto_activated')
  assert.equal(matched.table, 'license_payments')

  const after1 = userByEmail('baru1@test.dev')
  assert.equal(after1.approved, 1, 'akun langsung boleh login setelah lisensi lunas')
  assert.equal(after1.plan, 'pro')
  assert.ok(after1.pro_since)
  assert.equal(getLicenseState(u.id).isActive, true)

  const login = await call('/api/auth/login', { email: 'baru1@test.dev', password: 'password-kuat-12' })
  assert.equal(login.status, 200, JSON.stringify(login.json))
  assert.equal(login.json.user?.plan, 'pro')
})

test('member baru via PayGateMe native: QR dinamis -> callback -> akun aktif', async () => {
  setPaygatemeStaticQris(buildEmv({
    '00': '01', '01': '11', '26': '0012BR.COM.GOPAY00111111111111111111',
    '52': '5912', '53': '360', '58': 'ID', '59': 'MERCHANT', '60': 'Bandung', '61': '40123',
  }))
  setPaygatemeEnabled(true)

  await register('baru2@test.dev')
  const u2 = userByEmail('baru2@test.dev')

  // Halaman cek status memakai jalur email (tanpa token).
  const pay = await call('/api/license/payment-by-token', { email: 'baru2@test.dev', channel: 'paygateme' })
  assert.equal(pay.status, 201, JSON.stringify(pay.json))
  assert.equal(pay.json.channel, 'PAYGATEME')
  const m = parseEmv(pay.json.payment.qrisPayload)
  assert.equal(Number(m['54']), pay.json.payment.amountTotal)

  const cb = await call('/api/license/paygateme/callback',
    { reference: `license_payments:${pay.json.payment.id}`, uniqueAmount: pay.json.payment.amountTotal },
    { 'x-paygateme-secret': 'pgm-join-test-secret' })
  assert.equal(cb.status, 200, JSON.stringify(cb.json))

  const after2 = userByEmail('baru2@test.dev')
  assert.equal(after2.approved, 1)
  assert.equal(after2.plan, 'pro')
  assert.equal(getLicenseState(u2.id).isActive, true)
})

test('pendaftar pra-aktivasi (tanpa klasifikasi) tetap bisa join lewat fee lama', async () => {
  // Simulasi akun yang daftar tepat sebelum modul aktif: approved=0, payment_token ada, TANPA baris lisensi.
  db.prepare(
    "INSERT INTO users (email, password, name, role, approved, email_verified, plan, payment_token) VALUES ('lama@test.dev', 'x', 'Pendaftar Lama', 'user', 0, 1, 'free', 'tok-lama-123')",
  ).run()
  const lama = userByEmail('lama@test.dev')
  assert.equal(getLicenseState(lama.id).kind, 'EXISTING')

  const pay = await call('/api/membership/payment', { token: 'tok-lama-123' })
  assert.equal(pay.status, 201, JSON.stringify(pay.json))
  assert.equal(pay.json.amount, 250000, 'fee join lama tetap untuk pendaftar pra-aktivasi')

  const matched = matchIncomingAmount(pay.json.amountTotal, { source: 'email', from: 'bank@test.dev', subject: 'QRIS masuk' })
  assert.equal(matched.action, 'auto_activated')
  assert.equal(matched.table, 'membership_payments')
  const afterLama = userByEmail('lama@test.dev')
  assert.equal(afterLama.approved, 1)
  assert.equal(afterLama.plan, 'pro')
})

test('member existing ditolak dari endpoint lisensi by-token (EXISTING_MEMBER)', async () => {
  const r = await call('/api/license/payment-by-token', { email: 'lama@test.dev' })
  assert.equal(r.status, 400)
  assert.equal(r.json.code, 'EXISTING_MEMBER')
})
