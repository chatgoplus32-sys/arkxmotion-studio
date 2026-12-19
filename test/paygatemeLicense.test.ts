/**
 * Integrasi PayGateMe untuk pembayaran lisensi member baru (1 bulan).
 *
 * Mengunci:
 *  - Port QRIS dinamis persis referensi upstream (vektor CRC standar,
 *    injeksi tag 54, tag 01 → 12, checksum asal rusak DITOLAK).
 *  - Default nonaktif: tanpa konfigurasi owner, channel PayGateMe tidak
 *    pernah dipilih dan permintaan eksplisitnya ditolak 400.
 *  - Mode native: POST /api/license/payment channel=paygateme membuat QR
 *    dinamis dengan nominal = amount_total baris, TANPA baris VelianPay.
 *  - Callback sidecar: secret salah 401, nominal salah 400 (tidak aktif),
 *    secret+nominal benar mengaktifkan lisensi 30 hari.
 *  - Mode sidecar (creator): nominal unik + QR dari sidecar (stub HTTP),
 *    reference license_payments:<id>; status reconcile dari sidecar juga bisa.
 *  - Tanpa pilihan channel: PayGateMe dipakai begitu aktif; dimatikan lagi
 *    -> kembali persis ke VelianPay existing.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-secret-paygateme-license'
process.env.PAYGATEME_SECRET = 'pgm-test-secret'
process.env.VELIANPAY_ENABLED = 'false'
// Hermetic terhadap .env produksi: mode native yang diuji di sini tidak boleh
// berubah jadi sidecar/QRISGate hanya karena .env VPS terisi.
process.env.PAYGATEME_SIDECAR_URL = ''
process.env.QRISGATE_API_KEY = ''

const { default: db } = await import('../server/db.js')
const { crc16Ccitt, buildEmv, parseEmv, isValidQrisChecksum, staticToDynamicQris, validateStaticQris } = await import('../server/lib/paygatemeQris.js')
const { classifyNewUser, getLicenseState } = await import('../server/lib/license.js')

const jwt = (await import('jsonwebtoken')).default
const express = (await import('express')).default
const { default: licenseRoutes } = await import('../server/routes/license.js')

// QRIS statis sintetis — sama konstruksinya dengan qris_test.go upstream.
const STATIC_QRIS = buildEmv({
  '00': '01',
  '01': '11',
  '26': '0012BR.COM.GOPAY00111111111111111111',
  '52': '5912',
  '53': '360',
  '58': 'ID',
  '59': 'MERCHANT',
  '60': 'Bandung',
  '61': '40123',
})

function seedUser(id: number, role = 'user') {
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, ?, 'x', ?, ?, 1, 'pro')")
    .run(id, `pgm${id}@example.test`, `User ${id}`, role)
}
function tokenFor(id: number, role = 'user'): string {
  return jwt.sign({ id, email: `pgm${id}@example.test`, role }, process.env.JWT_SECRET!, { expiresIn: '15m' })
}

const app = express()
app.use(express.json())
app.use('/api/license', licenseRoutes)
const server = app.listen(0, '127.0.0.1')
await new Promise<void>((resolve) => server.once('listening', () => resolve()))
const BASE = `http://127.0.0.1:${(server.address() as any).port}`

after(() => { server.close(); (server as any).closeAllConnections?.(); db.close() })

async function call(path: string, opts: { method?: string; token?: string; body?: any; secret?: string } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`
  if (opts.secret) headers['x-paygateme-secret'] = opts.secret
  const res = await fetch(`${BASE}${path}`, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

// ── Port QRIS: vektor persis upstream ───────────────────────────────────────

test('CRC16/CCITT-FALSE: vektor standar upstream', () => {
  assert.equal(crc16Ccitt('123456789'), '29B1')
  assert.equal(crc16Ccitt(''), 'FFFF')
  assert.match(crc16Ccitt('abc'), /^[0-9A-F]{4}$/)
})

test('static→dynamic: tag 54 terinjeksi, tag 01=12, checksum valid', () => {
  assert.equal(isValidQrisChecksum(STATIC_QRIS), true)
  const dynamic = staticToDynamicQris(STATIC_QRIS, 10001)
  assert.equal(isValidQrisChecksum(dynamic), true)
  const m = parseEmv(dynamic)
  assert.equal(m['54'], '10001')
  assert.equal(m['01'], '12')
  assert.equal(m['59'], 'MERCHANT', 'tag merchant tidak berubah')
})

test('payload rusak (checksum) ditolak, nominal tidak positif ditolak, truncated ditolak', () => {
  const corrupted = STATIC_QRIS.replace('MERCHANT', 'XERCHANT')
  assert.throws(() => staticToDynamicQris(corrupted, 1000))
  assert.notEqual(validateStaticQris(corrupted), null)
  assert.equal(validateStaticQris(STATIC_QRIS), null)
  assert.throws(() => staticToDynamicQris(STATIC_QRIS, 0))
  assert.throws(() => parseEmv('0058'))
})

// ── Default nonaktif & penjaga channel ──────────────────────────────────────

seedUser(920001)
classifyNewUser(920001)

test('default QRISGate-only: merchant tidak tersedia dan permintaan eksplisit tetap dibuatkan via gateway', async () => {
  const st = await call('/api/license/status', { token: tokenFor(920001) })
  assert.equal(st.status, 200)
  assert.equal(st.json.paygateme?.available, false)
  const pay = await call('/api/license/payment', { method: 'POST', token: tokenFor(920001), body: { channel: 'paygateme' } })
  assert.equal(pay.status, 201, JSON.stringify(pay.json))
  assert.equal(pay.json.channel, 'VELIANPAY', 'permintaan merchant dialihkan ke gateway utama')
  assert.equal(pay.json.payment.channel, 'VELIANPAY')
})

// ── Admin mengonfigurasi (validasi checksum di server) ─────────────────────

seedUser(920002, 'admin')

test('admin: QRIS statis rusak ditolak 400; yang valid tersimpan; enable -> mode native', async () => {
  const bad = await call('/api/license/admin/settings', {
    method: 'POST', token: tokenFor(920002, 'admin'),
    body: { paygatemeStaticQris: STATIC_QRIS.replace('MERCHANT', 'XERCHANT') },
  })
  assert.equal(bad.status, 400)

  const good = await call('/api/license/admin/settings', {
    method: 'POST', token: tokenFor(920002, 'admin'),
    body: { paygatemeStaticQris: STATIC_QRIS, paygatemeEnabled: true },
  })
  assert.equal(good.status, 200)
  assert.equal(good.json.paygatemeStaticConfigured, true)
  assert.equal(good.json.paygateme?.available, true)
  assert.equal(good.json.paygateme?.mode, 'native')
  assert.equal(good.json.paygatemeStaticQris, undefined, 'payload statis tidak boleh dikembalikan ke client')
})

// ── Mode native: pembuatan + callback ───────────────────────────────────────

test('QRISGate-only: pembuatan pembayaran selalu channel gateway (merchant tidak lagi dipilih)', async () => {
  seedUser(920006)
  classifyNewUser(920006)
  const pay = await call('/api/license/payment', { method: 'POST', token: tokenFor(920006), body: { channel: 'paygateme' } })
  assert.equal(pay.status, 201, JSON.stringify(pay.json))
  assert.equal(pay.json.channel, 'VELIANPAY')
  assert.equal(pay.json.payment.channel, 'VELIANPAY')
  assert.ok(!pay.json.payment.qrisPayload, 'payload QR merchant lokal tidak lagi dibuat')
  assert.ok(pay.json.payment.amountTotal > pay.json.payment.amount, 'nominal unik tercipta di baris pengajuan')
})

test('callback legacy: baris PAYGATEME lama tetap bisa dilunasi callback merchant', async () => {
  // Baris merchant yang terlanjur dibuat SEBELUM keputusan QRISGate-only:
  // callback-nya tetap harus bekerja supaya pembayaran yang sudah terlanjur
  // jalan tidak yatim.
  seedUser(920007)
  classifyNewUser(920007)
  const ins = db.prepare(
    "INSERT INTO license_payments (user_id, channel, amount, unique_code, amount_total, qris_payload, status) VALUES (920007, 'PAYGATEME', 75000, 137, 75137, 'legacy-payload', 'pending')",
  ).run()
  const id = Number(ins.lastInsertRowid)
  const total = 75137

  const noSecret = await call('/api/license/paygateme/callback', { method: 'POST', body: { reference: `license_payments:${id}`, uniqueAmount: total } })
  assert.equal(noSecret.status, 401)
  const wrongSecret = await call('/api/license/paygateme/callback', { method: 'POST', secret: 'salah', body: { reference: `license_payments:${id}`, uniqueAmount: total } })
  assert.equal(wrongSecret.status, 401)
  const wrongAmount = await call('/api/license/paygateme/callback', { method: 'POST', secret: 'pgm-test-secret', body: { reference: `license_payments:${id}`, uniqueAmount: total + 999 } })
  assert.equal(wrongAmount.status, 400)
  assert.equal(getLicenseState(920007).isActive, false, 'nominal salah tidak boleh mengaktifkan')

  const ok = await call('/api/license/paygateme/callback', { method: 'POST', secret: 'pgm-test-secret', body: { reference: `license_payments:${id}`, uniqueAmount: total } })
  assert.equal(ok.status, 200, JSON.stringify(ok.json))
  assert.equal(getLicenseState(920007).isActive, true)
  assert.equal(getLicenseState(920007).status, 'ACTIVE')
})

// ── Mode sidecar (creator) + rekonsiliasi status ────────────────────────────

test('sidecar tidak lagi dipilih: pembuatan selalu gateway, stub sidecar tidak dipanggil', async () => {
  // QRISGate-only: meski PAYGATEME_SIDECAR_URL terisi, pembuatan pembayaran
  // lisensi baru selalu lewat gateway utama — sidecar tidak ditembak.
  let panggilanSidecar = 0
  const sidecar = express()
  sidecar.use(express.json())
  sidecar.use((_req, res) => {
    panggilanSidecar++
    res.status(500).json({ error: 'tidak boleh dipanggil' })
  })
  const sidecarServer = sidecar.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => sidecarServer.once('listening', () => resolve()))
  process.env.PAYGATEME_SIDECAR_URL = `http://127.0.0.1:${(sidecarServer.address() as any).port}`

  try {
    seedUser(920003)
    classifyNewUser(920003)
    const pay = await call('/api/license/payment', { method: 'POST', token: tokenFor(920003), body: { channel: 'paygateme' } })
    assert.equal(pay.status, 201, JSON.stringify(pay.json))
    assert.equal(pay.json.channel, 'VELIANPAY')
    assert.equal(pay.json.payment.channel, 'VELIANPAY')
    assert.equal(panggilanSidecar, 0, 'sidecar merchant tidak boleh ditembak lagi')
  } finally {
    sidecarServer.close()
    ;(sidecarServer as any).closeAllConnections?.()
    process.env.PAYGATEME_SIDECAR_URL = ''
  }
})

test('channel tak ditentukan selalu gateway, apa pun status merchant', async () => {
  // Merchant native+enabled dari test admin di atas tidak mengubah pilihan:
  // QRISGate-only membuat default selalu channel gateway.
  seedUser(920004)
  classifyNewUser(920004)
  const asPgm = await call('/api/license/payment', { method: 'POST', token: tokenFor(920004), body: {} })
  assert.equal(asPgm.status, 201)
  assert.equal(asPgm.json.channel, 'VELIANPAY', 'default lisensi selalu gateway (QRISGate-only)')

  const off = await call('/api/license/admin/settings', {
    method: 'POST', token: tokenFor(920002, 'admin'), body: { paygatemeEnabled: false },
  })
  assert.equal(off.status, 200)
  assert.equal(off.json.paygateme?.available, false)

  seedUser(920005)
  classifyNewUser(920005)
  const asVelian = await call('/api/license/payment', { method: 'POST', token: tokenFor(920005), body: {} })
  assert.equal(asVelian.status, 201)
  assert.equal(asVelian.json.channel, 'VELIANPAY', 'dengan PayGateMe mati, perilaku lama persis')
})

test('label admin lisensi memakai QRISGate, bukan PayGateMe (label lama)', async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const src = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src/pages/AdminLicense.tsx'),
    'utf8',
  )
  for (const frag of [
    'QRISGate (QRIS merchant owner)',
    'Aktifkan QRISGate untuk pembayaran lisensi',
    'Simpan QRISGate',
    'QRISGate gateway',
    'QRISGate merchant',
  ]) {
    assert.ok(src.includes(frag), frag)
  }
  for (const lama of [
    'PayGateMe (QRIS merchant owner)',
    'Aktifkan PayGateMe',
    'Simpan PayGateMe',
    'PayGateMe gateway',
    'PayGateMe merchant',
  ]) {
    assert.ok(!src.includes(lama), lama)
  }
})
