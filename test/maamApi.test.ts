import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-api-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.MAAM_ENCRYPTION_KEY ??= 'ab'.repeat(32)
process.env.JWT_SECRET = 'test-secret-maam-api'
process.env.MAAM_ENABLED = '1'

const db = (await import('../server/db.js')).default
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default

for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
    .run(id, `maam${id}@api.local`, 'x', 'Test')
}

const app = express()
app.use(express.json())
app.use('/api/maam', maamApiRoutes)
app.use('/api/maam', maamRoutes)
let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(() => {
  server.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

const tok = (id: number) => jwt.sign({ id, email: `${id}@api.local`, role: 'user' }, 'test-secret-maam-api')

async function apiAs(id: number, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok(id)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

test('maam router: flag, auth, isolation, no secret in response', async () => {
  const created = await apiAs(1, 'POST', '/api/maam/accounts', { provider: 'hark', alias: 'A' })
  assert.equal(created.status, 201)
  const id = created.body.id
  const secret = await apiAs(1, 'POST', `/api/maam/accounts/${id}/secrets`, { kind: 'cookie', value: 'sessionid=x' })
  assert.equal(secret.status, 200)
  const list = await apiAs(1, 'GET', '/api/maam/accounts')
  assert.ok(!JSON.stringify(list.body).includes('sessionid=x'))
  assert.equal(list.body.accounts[0].has_secret, true)
  assert.equal((await apiAs(2, 'PATCH', `/api/maam/accounts/${id}`, { alias: 'hack' })).status, 404)
  assert.equal((await apiAs(2, 'DELETE', `/api/maam/accounts/${id}`)).status, 404)
  const state = await apiAs(1, 'GET', '/api/maam/state')
  assert.equal(state.body.enabled, true)
  // Gerbang Pro Fase 1: user free ditolak 403 di semua endpoint REST kami.
  db.prepare("UPDATE users SET plan = 'free' WHERE id = 1").run()
  assert.equal((await apiAs(1, 'GET', '/api/maam/state')).status, 403)
  db.prepare("UPDATE users SET plan = 'pro' WHERE id = 1").run()
})

test('maam fail(): kunci enkripsi tidak valid → 500 dengan kode + request-id, tanpa isi secret', async () => {
  const created = await apiAs(1, 'POST', '/api/maam/accounts', { provider: 'muse', alias: 'KunciRusak' })
  assert.equal(created.status, 201)
  const id = created.body.id
  const prevKey = process.env.MAAM_ENCRYPTION_KEY
  process.env.MAAM_ENCRYPTION_KEY = 'bukan-64-hex'
  try {
    const res = await apiAs(1, 'POST', `/api/maam/accounts/${id}/secrets`, { kind: 'cookie', value: 'sessionid=rahasia' })
    assert.equal(res.status, 500)
    assert.equal(res.body.code, 'ENCRYPTION_KEY_INVALID')
    assert.match(res.body.error, /MAAM_ENCRYPTION_KEY harus 64 karakter hex/)
    assert.match(String(res.body.requestId ?? ''), /^[a-z0-9]+-[a-z0-9]+$/)
    assert.ok(!JSON.stringify(res.body).includes('sessionid=rahasia'), 'respons tidak boleh membocorkan isi secret')
  } finally {
    if (prevKey === undefined) delete process.env.MAAM_ENCRYPTION_KEY
    else process.env.MAAM_ENCRYPTION_KEY = prevKey
  }
  // Setelah kunci dipulihkan, simpan secret jalan normal lagi.
  const ok = await apiAs(1, 'POST', `/api/maam/accounts/${id}/secrets`, { kind: 'cookie', value: 'sessionid=x' })
  assert.equal(ok.status, 200)
})

test('buat akun: field camelCase form (dailyLimit/quotaPausePercent) tidak terbuang; state melaporkan enkripsi', async () => {
  const created = await apiAs(1, 'POST', '/api/maam/accounts', {
    provider: 'hark', alias: 'BatasHarian', dailyLimit: 7, quotaPausePercent: 80,
  })
  assert.equal(created.status, 201)
  assert.equal(created.body.daily_limit, 7)
  assert.equal(created.body.quota_pause_percent, 80)
  const state = await apiAs(1, 'GET', '/api/maam/state')
  assert.equal(state.body.enabled, true)
  assert.equal(state.body.encryptionConfigured, true)
})
