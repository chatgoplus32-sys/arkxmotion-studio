import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-proxyapi-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-maam-proxyapi'
process.env.MAAM_ENABLED = '1'

const db = (await import('../server/db.js')).default
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default
for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
    .run(id, `pa${id}@test.local`, 'x', 'Test')
}
db.prepare('INSERT OR IGNORE INTO maam_accounts (id, user_id, provider_id, alias, uuid) VALUES (?, ?, ?, ?, ?)')
  .run(1, 1, 'hark', 'H', 'uuid-pa')

const app = express()
app.use(express.json())
app.use('/api/maam', maamApiRoutes)
app.use('/api/maam', maamRoutes)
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
const token = (id: number) => jwt.sign({ id, email: `${id}@test.local`, role: 'user' }, 'test-maam-proxyapi')
async function api(id: number, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token(id)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

test('proxy pool API masks credentials and isolates users', async () => {
  const p = await api(1, 'POST', '/api/maam/proxy/pools', { name: 'P' })
  assert.equal(p.status, 201)
  const node = await api(1, 'POST', `/api/maam/proxy/pools/${p.body.id}/nodes`, { url: 'http://user:pass@proxy.example:8080' })
  assert.equal(node.status, 201)
  const res = await api(1, 'GET', '/api/maam/accounts/1/proxy')
  assert.ok(!JSON.stringify(res.body).includes('pass'))
  assert.equal((await api(2, 'GET', `/api/maam/proxy/pools/${p.body.id}`)).status, 404)
})
