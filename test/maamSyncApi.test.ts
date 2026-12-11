import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-syncapi-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-maam-syncapi'
process.env.MAAM_ENABLED = '1'

const db = (await import('../server/db.js')).default
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
  .run(1, 'syncapi@test.local', 'x', 'Test')

const app = express()
app.use(express.json({ limit: '20mb' }))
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
const token = jwt.sign({ id: 1, email: 'syncapi@test.local', role: 'user' }, 'test-maam-syncapi')
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
async function api(method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

test('sync API requires passphrase and returns honest cloud flag', async () => {
  assert.equal((await api('POST', '/api/maam/sync/export', {})).status, 400)
  const info = await api('GET', '/api/maam/sync/info')
  assert.equal(info.body.cloudSync, false)
  const exported = await api('POST', '/api/maam/sync/export', { passphrase: 'rahasia-kuat-123' })
  assert.equal(exported.status, 200)
  const imported = await api('POST', '/api/maam/sync/import', {
    passphrase: 'rahasia-kuat-123',
    bundle: exported.body.bundle,
  })
  assert.equal(imported.status, 200)
})
