import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-wire-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.MAAM_ENCRYPTION_KEY ??= 'ab'.repeat(32)
process.env.JWT_SECRET = 'test-maam-wire'
process.env.MAAM_ENABLED = '1'

const db = (await import('../server/db.js')).default
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
  .run(1, 'wire@test.local', 'x', 'Test')

let upstream: http.Server
let appServer: ReturnType<typeof express.application.listen>
let base = ''
const app = express()
app.use(express.json())
app.use('/api/maam', maamApiRoutes)
app.use('/api/maam', maamRoutes)

before(async () => {
  upstream = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/auth/get-session') return res.end(JSON.stringify({ ok: true }))
    if (req.url === '/billing/summary') return res.end(JSON.stringify({ daily: { used: 1, limit: 5 } }))
    res.statusCode = 404
    res.end('{}')
  })
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r))
  process.env.MAAM_HARK_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`
  appServer = app.listen(0)
  await new Promise((r) => appServer.once('listening', r))
  base = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`
})

after(() => {
  upstream.close()
  appServer.close()
  delete process.env.MAAM_HARK_BASE
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

const token = jwt.sign({ id: 1, email: 'wire@test.local', role: 'user' }, 'test-maam-wire')

test('account test calls protocol status for provider', async () => {
  const created = await fetch(`${base}/api/maam/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ provider: 'hark', alias: 'A' }),
  })
  const account = await created.json() as { id: number }
  await fetch(`${base}/api/maam/accounts/${account.id}/secrets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ kind: 'cookie', value: 'sid=abc' }),
  })
  const res = await fetch(`${base}/api/maam/accounts/${account.id}/test`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  })
  const body = await res.json() as { auth: string }
  assert.equal(body.auth, 'authenticated')
})
