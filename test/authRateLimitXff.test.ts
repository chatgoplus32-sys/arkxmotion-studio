// ─── Regresi P0-8: rate limit login & register bisa di-bypass lewat ────────
// X-Forwarded-For palsu. clientIp lama di server/routes/auth.ts mengambil
// entri PERTAMA XFF — penyerang tinggal mengganti IP tiap percobaan dan
// batas 5 login/15 menit atau 5 register/jam tidak pernah kena. Sekarang
// clientIp memakai resolveArkxClientIp: socket adalah sumber tepercaya,
// XFF hanya dipakai bila socket loopback/private, dan yang dipakai adalah
// entri TERAKHIR (yang ditambahkan nginx lokal via
// $proxy_add_x_forwarded_for — IP asli selalu di ekor).
//
// Simulasi nginx di test ini: tiap request mengirim XFF
// "<IP palsu yang berganti>, <IP tetap>" — entri pertama palsu (seperti
// yang dikirim penyerang), entri terakhir tetap (seperti yang di-append
// nginx). Tanpa perbaikan, tiap percobaan tercatat sebagai IP berbeda.
import { bersihkanTempDb } from './helpers/tempDb.js'
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import express from 'express'
import bcrypt from 'bcryptjs'

process.env.JWT_SECRET = 'test-jwt-secret-auth-xff-only'

const db = (await import('../server/db.js')).default as any
const authRoutes = (await import('../server/routes/auth.js')).default
const { resolveArkxClientIp } = await import('../server/lib/arkxApi.js')

const app = express()
app.use(express.json())
app.use('/api/auth', authRoutes)

const PASSWORD = 'rahasia123'
let server: ReturnType<typeof app.listen>
let base = ''

// IP "asli" korban (yang di-append nginx di ekor XFF) — tetap di semua
// percobaan serangan; yang berganti hanya entri pertama (palsu).
const IP_ASLI = '203.0.113.9'
const xffPalsu = (i: number) => `10.0.0.${i + 1}, ${IP_ASLI}`

async function api(method: string, route: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* respons bukan JSON */ }
  return { status: res.status, body: json, text }
}

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const hash = await bcrypt.hash(PASSWORD, 10)
  for (const email of ['korban-xff@test.local', 'korban-tanpa-xff@test.local']) {
    db.prepare(
      "INSERT INTO users (email, password, name, role, approved, email_verified) VALUES (?, ?, 'Korban', 'user', 1, 1)",
    ).run(email, hash)
  }
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  bersihkanTempDb()
})

test('login gagal 6x dengan XFF palsu berbeda → request ke-6 harus 429', async () => {
  for (let i = 0; i < 5; i += 1) {
    const res = await api('POST', '/api/auth/login',
      { email: 'korban-xff@test.local', password: 'salah-terus' },
      { 'X-Forwarded-For': xffPalsu(i) })
    assert.equal(res.status, 401, `percobaan ${i + 1} harus 401, dapat ${res.status}: ${res.text}`)
  }
  // Entri pertama XFF diganti lagi — tanpa perbaikan ini lolos sebagai "IP baru".
  const blocked = await api('POST', '/api/auth/login',
    { email: 'korban-xff@test.local', password: PASSWORD },
    { 'X-Forwarded-For': `198.51.100.77, ${IP_ASLI}` })
  assert.equal(blocked.status, 429, `percobaan ke-6 harus 429: ${blocked.text}`)
})

test('IP lain (entri terakhir XFF berbeda) tidak ikut terblokir', async () => {
  const res = await api('POST', '/api/auth/login',
    { email: 'korban-xff@test.local', password: PASSWORD },
    { 'X-Forwarded-For': `9.9.9.9, 203.0.113.10` })
  assert.equal(res.status, 200, res.text)
  assert.ok(res.body?.token, 'token harus dikembalikan untuk IP yang berbeda')
})

test('tanpa XFF, IP socket dipakai untuk rate limit login', async () => {
  for (let i = 0; i < 5; i += 1) {
    const res = await api('POST', '/api/auth/login',
      { email: 'korban-tanpa-xff@test.local', password: 'salah-terus' })
    assert.equal(res.status, 401, `percobaan ${i + 1} harus 401, dapat ${res.status}: ${res.text}`)
  }
  const blocked = await api('POST', '/api/auth/login',
    { email: 'korban-tanpa-xff@test.local', password: PASSWORD })
  assert.equal(blocked.status, 429, `percobaan ke-6 tanpa XFF harus 429: ${blocked.text}`)
})

test('register 6x dengan XFF palsu berbeda → request ke-6 harus 429', async () => {
  for (let i = 0; i < 5; i += 1) {
    const res = await api('POST', '/api/auth/register',
      { email: `daftar${i}@test.local`, password: PASSWORD, name: `User ${i}` },
      { 'X-Forwarded-For': `10.1.0.${i + 1}, 203.0.113.77` })
    assert.equal(res.status, 201, `pendaftaran ${i + 1} harus 201, dapat ${res.status}: ${res.text}`)
  }
  const blocked = await api('POST', '/api/auth/register',
    { email: 'daftar5@test.local', password: PASSWORD, name: 'User 5' },
    { 'X-Forwarded-For': `198.51.100.88, 203.0.113.77` })
  assert.equal(blocked.status, 429, `pendaftaran ke-6 harus 429: ${blocked.text}`)
})

test('resolveArkxClientIp: socket publik mengabaikan XFF, socket loopback pakai entri terakhir', () => {
  // Di belakang nginx lokal: entri awal bisa dipalsukan, entri terakhir asli.
  assert.equal(resolveArkxClientIp('127.0.0.1', '1.2.3.4, 203.0.113.9'), '203.0.113.9')
  assert.equal(resolveArkxClientIp('::ffff:127.0.0.1', '1.2.3.4, 203.0.113.9'), '203.0.113.9')
  // Socket publik: XFF diabaikan total — tidak ada proxy tepercaya di depan.
  assert.equal(resolveArkxClientIp('198.51.100.7', '1.2.3.4'), '198.51.100.7')
  // Tanpa socket / tanpa XFF: jangan percaya header, pakai socket.
  assert.equal(resolveArkxClientIp('', '1.2.3.4'), 'unknown')
  assert.equal(resolveArkxClientIp('127.0.0.1', undefined), '127.0.0.1')
})
