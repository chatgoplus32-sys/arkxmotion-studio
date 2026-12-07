// Regresi bug login: pendaftaran menyimpan email apa adanya, sementara login
// mencari dalam huruf kecil — akun dengan huruf kapital tidak bisa masuk,
// tidak bisa cek status, dan tidak bisa reset password selamanya.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import bcrypt from 'bcryptjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-auth-email.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-secret-auth-email'

const db = (await import('../server/db.js')).default as any
const authRoutes = (await import('../server/routes/auth.js')).default

const app = express()
app.use(express.json())
app.use('/api/auth', authRoutes)

const PASSWORD = 'rahasia123'
let server: ReturnType<typeof app.listen>
let base = ''

async function api(method: string, route: string, body?: unknown) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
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
  // Akun lama sengaja disimpan dengan huruf kapital, persis seperti
  // pendaftaran sebelum perbaikan.
  db.prepare("INSERT INTO users (email, password, name, role, approved, email_verified) VALUES (?, ?, 'User Lama', 'user', 1, 1)")
    .run('User.Lama@Example.com', hash)
  db.prepare("INSERT INTO users (email, password, name, role, approved, email_verified) VALUES (?, ?, 'User Status', 'user', 1, 1)")
    .run('Status@Example.com', hash)
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('login huruf kecil menemukan akun lama berhuruf kapital lalu menormalkan email', async () => {
  const res = await api('POST', '/api/auth/login', { email: 'user.lama@example.com', password: PASSWORD })
  assert.equal(res.status, 200, res.text)
  assert.ok(res.body?.token, 'token harus dikembalikan')
  const row = db.prepare('SELECT email FROM users WHERE id = ?').get(res.body.user.id) as { email: string }
  assert.equal(row.email, 'user.lama@example.com')
})

test('login dengan huruf kapital juga bekerja setelah email tersimpan normal', async () => {
  const res = await api('POST', '/api/auth/login', { email: 'USER.LAMA@EXAMPLE.COM', password: PASSWORD })
  assert.equal(res.status, 200, res.text)
})

test('cek status & lupa password menemukan akun beremail huruf kapital', async () => {
  const status = await api('POST', '/api/auth/status', { email: 'status@example.com' })
  assert.equal(status.status, 200)
  assert.equal(status.body?.found, true, 'status harus menemukan akun lama')

  const forgot = await api('POST', '/api/auth/forgot-password', { email: 'Status@Example.com' })
  assert.equal(forgot.status, 200)
  const row = db.prepare("SELECT reset_token FROM users WHERE email = 'Status@Example.com'").get() as { reset_token: string | null }
  assert.ok(row.reset_token, 'token reset harus dibuat untuk akun berhuruf kapital')
})

test('pendaftaran menyimpan email huruf kecil dan menolak duplikat beda huruf', async () => {
  const first = await api('POST', '/api/auth/register', {
    email: 'Daftar@Example.COM', password: PASSWORD, name: 'User Baru',
  })
  assert.equal(first.status, 201, first.text)
  const row = db.prepare("SELECT email FROM users WHERE email = 'daftar@example.com'").get() as { email: string } | undefined
  assert.ok(row, 'email tersimpan dalam huruf kecil')

  const duplicate = await api('POST', '/api/auth/register', {
    email: 'daftar@example.com', password: PASSWORD, name: 'User Kembar',
  })
  assert.equal(duplicate.status, 409)
})
