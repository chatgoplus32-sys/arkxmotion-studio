import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-inject-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-inject-unlimited'

const db = (await import('../server/db.js')).default
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default

db.prepare('INSERT INTO users (id, email, password, name, role, plan, approved) VALUES (1, ?, ?, ?, ?, ?, 1)')
  .run('admin@test.local', 'x', 'Admin', 'admin', 'free')
db.prepare('INSERT INTO users (id, email, password, name, role, plan, approved) VALUES (2, ?, ?, ?, ?, ?, 1)')
  .run('member@test.local', 'x', 'Member', 'user', 'free')
db.prepare('INSERT INTO users (id, email, password, name, role, plan, approved) VALUES (3, ?, ?, ?, ?, ?, 1)')
  .run('plain@test.local', 'x', 'Plain', 'user', 'free')
db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (2, 5000)').run()

const app = express()
app.use(express.json())
app.use('/api/admin/topup', adminTopupRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
before(async () => {
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as any).port}`
})
after(() => {
  server.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})
const token = (id: number, role: string) =>
  jwt.sign({ id, email: `${id}@test.local`, role }, 'test-inject-unlimited')
const ADMIN = { 'Content-Type': 'application/json', Authorization: `Bearer ${token(1, 'admin')}` }
const PLAIN = { 'Content-Type': 'application/json', Authorization: `Bearer ${token(3, 'user')}` }

async function inject(headers: Record<string, string>, body: unknown) {
  const res = await fetch(`${base}/api/admin/topup/inject`, {
    method: 'POST', headers, body: JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

test('inject paket Unlimited ARKX Nxbot: aktif, tercatat, saldo tidak berubah', async () => {
  const res = await inject(ADMIN, {
    user_id: 2, provider: 'nexabot', kind: 'unlimited', package_slug: 'unlimited_monthly', note: 'promo',
  })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.kind, 'unlimited')
  assert.equal(res.body.unlimited.active, true)
  assert.ok(res.body.unlimited.days_left >= 29 && res.body.unlimited.days_left <= 30, `days_left ${res.body.unlimited.days_left}`)
  assert.equal(res.body.balance, 5000, 'saldo tidak ikut terpotong/bertambah')

  const row = db.prepare("SELECT * FROM nexabot_topup WHERE user_id = 2 ORDER BY id DESC LIMIT 1").get() as any
  assert.equal(row.kind, 'unlimited')
  assert.equal(row.package_slug, 'unlimited_monthly')
  assert.equal(row.days, 30)
  assert.equal(row.status, 'approved')
  assert.equal(row.proof_note, '[inject]')
  assert.ok(row.expires_at, 'expires_at terisi dari aktivasi')

  const notif = db.prepare("SELECT title FROM notifications WHERE user_id = 2 ORDER BY id DESC LIMIT 1").get() as any
  assert.match(notif.title, /Unlimited/)
})

test('inject unlimited kedua menumpuk masa berlaku sekelas', async () => {
  const pertama = db.prepare("SELECT expires_at FROM nexabot_topup WHERE user_id = 2 ORDER BY id DESC LIMIT 1").get() as { expires_at: string }
  const res = await inject(ADMIN, {
    user_id: 2, provider: 'nexabot', kind: 'unlimited', package_slug: 'unlimited_weekly', note: 'bonus',
  })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.ok(res.body.unlimited.expires_at > pertama.expires_at, 'expiry baru menumpuk di atas yang lama')
  assert.ok(res.body.unlimited.days_left >= 36, `days_left menumpuk: ${res.body.unlimited.days_left}`)
})

test('validasi: slug tak dikenal 400, provider lain 400, non-admin 403', async () => {
  assert.equal((await inject(ADMIN, { user_id: 2, provider: 'nexabot', kind: 'unlimited', package_slug: 'tidak-ada' })).status, 400)
  assert.equal((await inject(ADMIN, { user_id: 2, provider: 'createpulse', kind: 'unlimited', package_slug: 'unlimited_monthly' })).status, 400)
  assert.equal((await inject(PLAIN, { user_id: 2, provider: 'nexabot', kind: 'unlimited', package_slug: 'unlimited_weekly' })).status, 403)
  assert.equal((await inject(ADMIN, { user_id: 9999, provider: 'nexabot', kind: 'unlimited', package_slug: 'unlimited_weekly' })).status, 404)
})
