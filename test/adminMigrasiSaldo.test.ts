import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-migrasi-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-migrasi-saldo'

const db = (await import('../server/db.js')).default
const routes = (await import('../server/routes/adminMigrasiSaldo.js')).default

db.prepare('INSERT INTO users (id, email, password, name, role, plan, approved) VALUES (1, ?, ?, ?, ?, ?, 1)')
  .run('admin@test.local', 'x', 'Admin', 'admin', 'free')
db.prepare('INSERT INTO users (id, email, password, name, role, plan, approved) VALUES (2, ?, ?, ?, ?, ?, 1)')
  .run('member@test.local', 'x', 'Member', 'user', 'pro')
db.prepare('INSERT INTO posbot_balance (user_id, balance) VALUES (2, 50000)').run()
db.prepare('INSERT INTO seavi_balance (user_id, balance) VALUES (2, 10)').run()

const app = express()
app.use(express.json())
app.use('/api/admin/migrasi-saldo', routes)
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
const token = (id: number, role: string) => jwt.sign({ id, email: `${id}@test.local`, role }, 'test-migrasi-saldo')
const ADMIN = { 'Content-Type': 'application/json', Authorization: `Bearer ${token(1, 'admin')}` }
const MEMBER = { 'Content-Type': 'application/json', Authorization: `Bearer ${token(2, 'user')}` }

async function migrasi(headers: Record<string, string>, body: unknown) {
  const res = await fetch(`${base}/api/admin/migrasi-saldo`, {
    method: 'POST', headers, body: JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}
const saldo = (tabel: string) =>
  (db.prepare(`SELECT balance FROM ${tabel} WHERE user_id = 2`).get() as any)?.balance ?? 0

test('member biasa ditolak 403', async () => {
  const r = await migrasi(MEMBER, {
    user_id: 2, from_provider: 'posbot', to_provider: 'seavi', nominal: 1700,
    reason: 'tes', idempotency_key: 'k-member',
  })
  assert.equal(r.status, 403)
  assert.equal(saldo('posbot_balance'), 50000)
})

test('posbot Rp50.000 -> seavi: 29 token, sisa Rp700 tetap, total nilai tetap', async () => {
  const r = await migrasi(ADMIN, {
    user_id: 2, from_provider: 'posbot', to_provider: 'seavi', nominal: 50000,
    reason: 'PosBot gangguan', idempotency_key: 'k-1',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.migrasi.amount_to, 29)
  assert.equal(r.body.migrasi.amount_from, 49300)
  assert.equal(r.body.migrasi.sisa_rp_tetap_di_asal, 700)
  assert.equal(saldo('posbot_balance'), 700)
  assert.equal(saldo('seavi_balance'), 39)
  // total nilai Rp: 700 + 39*1700 = 50000 + 10*1700
  assert.equal(saldo('posbot_balance') + saldo('seavi_balance') * 1700, 67000)
})

test('idempoten: klik ganda key sama tidak dobel', async () => {
  const r = await migrasi(ADMIN, {
    user_id: 2, from_provider: 'posbot', to_provider: 'seavi', nominal: 50000,
    reason: 'PosBot gangguan', idempotency_key: 'k-1',
  })
  assert.equal(r.status, 200)
  assert.equal(r.body.migrasi.idempotent, true)
  assert.equal(saldo('posbot_balance'), 700)
  assert.equal(saldo('seavi_balance'), 39)
})

test('saldo kurang ditolak, tidak ada perubahan (atomik)', async () => {
  const r = await migrasi(ADMIN, {
    user_id: 2, from_provider: 'posbot', to_provider: 'nexabot', nominal: 999999,
    reason: 'tes', idempotency_key: 'k-2',
  })
  assert.equal(r.status, 400)
  assert.equal(saldo('posbot_balance'), 700)
  assert.equal(saldo('nexabot_balance'), 0)
})

test('asal = tujuan dan nominal 0 ditolak', async () => {
  assert.equal((await migrasi(ADMIN, {
    user_id: 2, from_provider: 'posbot', to_provider: 'posbot', nominal: 100,
    reason: 'x', idempotency_key: 'k-3',
  })).status, 400)
  assert.equal((await migrasi(ADMIN, {
    user_id: 2, from_provider: 'posbot', to_provider: 'nexabot', nominal: 0,
    reason: 'x', idempotency_key: 'k-4',
  })).status, 400)
})

test('seavi -> posbot semua saldo: token x Rp1.700, riwayat tercatat', async () => {
  const r = await migrasi(ADMIN, {
    user_id: 2, from_provider: 'seavi', to_provider: 'posbot', semua: true,
    reason: 'balik', idempotency_key: 'k-5',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(saldo('seavi_balance'), 0)
  assert.equal(saldo('posbot_balance'), 700 + 39 * 1700)

  const res = await fetch(`${base}/api/admin/migrasi-saldo/history`, { headers: ADMIN })
  const d = (await res.json()) as any
  assert.equal(d.history.length, 2)
  assert.equal(d.history[0].reason, 'balik')
  assert.equal(d.history[0].admin_email, 'admin@test.local')
  assert.equal(d.history[1].from_before, 50000)
  assert.equal(d.history[1].to_after, 39)
})
