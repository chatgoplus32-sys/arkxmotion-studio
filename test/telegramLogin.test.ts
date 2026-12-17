// Login Telegram untuk akun yang SUDAH tertaut (chat id tersimpan di akun).
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import express from 'express'
import bcrypt from 'bcryptjs'
import type { AddressInfo } from 'node:net'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-telegram-login.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-secret-telegram-login'
process.env.TELEGRAM_BOT_TOKEN = '123456:bot-token-uji'

const db = (await import('../server/db.js')).default as any
const authRoutes = (await import('../server/routes/auth.js')).default

const app = express()
app.use(express.json())
app.use('/api/auth', authRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

function sign(fields: Record<string, string>, botToken = process.env.TELEGRAM_BOT_TOKEN!): string {
  const dcs = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n')
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest()
  return crypto.createHmac('sha256', secret).update(dcs).digest('hex')
}

function initDataFor(userId: number): string {
  const fields = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: 'q',
    user: JSON.stringify({ id: userId, first_name: 'Member', username: 'member_uji' }),
  }
  return new URLSearchParams({ ...fields, hash: sign(fields) }).toString()
}

async function post(initData: string) {
  const res = await fetch(`${base}/api/auth/telegram`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData }),
  })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* bukan JSON */ }
  return { status: res.status, json }
}

let unlinkedToken = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const hash = await bcrypt.hash('rahasia123', 10)
  db.prepare("INSERT INTO users (email, password, name, role, approved, email_verified) VALUES (?, ?, 'Tertaut', 'user', 1, 1)").run('linked@test.local', hash)
  const user = db.prepare("SELECT id FROM users WHERE email = 'linked@test.local'").get() as { id: number }
  db.prepare('UPDATE users SET telegram_user_id = ? WHERE id = ?').run('987654321', user.id)

  db.prepare("INSERT INTO users (email, password, name, role, approved, email_verified) VALUES (?, ?, 'Belum Tertaut', 'user', 1, 1)").run('unlinked@test.local', hash)
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'unlinked@test.local', password: 'rahasia123' }),
  })
  unlinkedToken = (await res.json()).token
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('akun tertaut bisa login lewat Telegram dan mendapat token', async () => {
  const res = await post(initDataFor(987654321))
  assert.equal(res.status, 200)
  assert.ok(res.json.token)
  assert.equal(res.json.user.name, 'Tertaut')
})

test('chat id yang belum tertaut ditolak tanpa membuat akun', async () => {
  const sebelum = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n
  const res = await post(initDataFor(111222333))
  assert.equal(res.status, 401)
  assert.match(String(res.json.error), /tertaut|hubungkan/i)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, sebelum)
})

test('initData palsu ditolak', async () => {
  const valid = initDataFor(987654321)
  const params = new URLSearchParams(valid)
  params.set('user', JSON.stringify({ id: 987654321, first_name: 'Penyusup' }))
  assert.equal((await post(params.toString())).status, 401)
})

test('member yang login bisa menautkan Telegram lalu masuk lewat Telegram', async () => {
  const link = await fetch(`${base}/api/auth/telegram/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${unlinkedToken}` },
    body: JSON.stringify({ initData: initDataFor(555666777) }),
  })
  assert.equal(link.status, 200)
  assert.equal((await post(initDataFor(555666777))).status, 200)
})

test('chat id yang sudah tertaut ke akun lain tidak bisa dipakai', async () => {
  const link = await fetch(`${base}/api/auth/telegram/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${unlinkedToken}` },
    body: JSON.stringify({ initData: initDataFor(987654321) }),
  })
  assert.equal(link.status, 409)
})

test('tanpa TELEGRAM_BOT_TOKEN rutenya menolak dengan jelas', async () => {
  const initData = initDataFor(987654321) // tandatangani dulu, baru hapus token
  const token = process.env.TELEGRAM_BOT_TOKEN
  delete process.env.TELEGRAM_BOT_TOKEN
  const res = await post(initData)
  process.env.TELEGRAM_BOT_TOKEN = token
  assert.equal(res.status, 503)
})
