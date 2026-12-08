import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-dot-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-maam-dot'

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
  .run(1, 'dot@test.local', 'x', 'Test')

let server: http.Server
let base = ''

before(async () => {
  server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/oauth/token') return res.end(JSON.stringify({ access_token: 'access-1', refresh_token: 'refresh-1' }))
    res.statusCode = 404
    res.end('{}')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  process.env.MAAM_DOT_BASE = base
})

after(() => {
  server.close()
  delete process.env.MAAM_DOT_BASE
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

const { dotPkce, verifyDotState, exchangeDotCode, dotProtocol } = await import('../server/lib/maamProtocols/dot.js')

test('dot PKCE and callback state expiry', async () => {
  const p = dotPkce()
  assert.notEqual(p.verifier, p.challenge)
  db.prepare('INSERT OR REPLACE INTO maam_oauth_states (state, user_id, provider, code_verifier, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(p.state, 1, 'dot', p.verifier, Date.now() + 60000)
  db.prepare('INSERT OR REPLACE INTO maam_oauth_states (state, user_id, provider, code_verifier, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run('expired-state', 1, 'dot', 'v', 0)
  assert.equal(verifyDotState(p.state), true)
  assert.equal(verifyDotState('expired-state'), false)
  const t = await exchangeDotCode('code', p.verifier)
  assert.equal(t.accessToken, 'access-1')
  assert.equal(typeof dotProtocol.status, 'function')
})
