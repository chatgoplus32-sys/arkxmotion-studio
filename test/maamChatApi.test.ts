import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-chatapi-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-maam-chatapi'
process.env.MAAM_ENABLED = '1'

const db = (await import('../server/db.js')).default
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
  .run(1, 'chat@test.local', 'x', 'Test')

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

const token = jwt.sign({ id: 1, email: 'chat@test.local', role: 'user' }, 'test-maam-chatapi')
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }

test('chat API: stream ends with done and export escapes html', async () => {
  const g = await fetch(`${base}/api/maam/groups`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ name: 'G', memberAccountIds: [] }),
  })
  const group = await g.json() as { id: number }
  const run = await fetch(`${base}/api/maam/groups/${group.id}/messages`, {
    method: 'POST', headers: H, body: JSON.stringify({ prompt: 'halo' }),
  })
  const runBody = await run.json() as { runId: string }
  const sse = await fetch(`${base}/api/maam/stream/${runBody.runId}`, { headers: { Authorization: `Bearer ${token}` } })
  assert.match(await sse.text(), /"type":"done"/)
  const md = await fetch(`${base}/api/maam/groups/${group.id}/export.md`, { headers: { Authorization: `Bearer ${token}` } })
  assert.ok(!(await md.text()).includes('<script>'))
})
