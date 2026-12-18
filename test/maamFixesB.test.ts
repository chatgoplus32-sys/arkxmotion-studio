import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-fixesB-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-maam-fixesB'
process.env.MAAM_ENABLED = '1'
process.env.MAAM_STAGING_SECRET = 'test-staging-secret'

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
    .run(id, `fixb${id}@test.local`, 'x', 'Test')
}

const { maamSafeFetch } = await import('../server/lib/maamProtocols/http.js')
const { validateMaamProxyUrl } = await import('../server/lib/maamProxy.js')
const { startGroupRun, subscribeRun, resolveMaamApproval } = await import('../server/lib/maamOrchestrator.js')
const { createMaamAccount } = await import('../server/lib/maamAccounts.js')
const { createMaamGroup } = await import('../server/lib/maamGroups.js')
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default

let upstream: http.Server
let appServer: ReturnType<typeof express.application.listen>
let base = ''
const app = express()
app.use(express.json())
app.use('/api/maam', maamApiRoutes)
app.use('/api/maam', maamRoutes)

before(async () => {
  upstream = http.createServer((req, res) => {
    if (req.url === '/redirect') {
      res.statusCode = 302
      res.setHeader('Location', 'http://169.254.169.254/latest/meta-data/')
      return res.end()
    }
    res.setHeader('Content-Type', 'application/json')
    res.end('{}')
  })
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r))
  process.env.MAAM_HARK_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`
  appServer = app.listen(0)
  await new Promise((r) => appServer.once('listening', r))
  base = `http://127.0.0.1:${(appServer.address() as any).port}`
})

after(() => {
  upstream.close()
  appServer.close()
  delete process.env.MAAM_HARK_BASE
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

test('maamSafeFetch revalidates redirects', async () => {
  await assert.rejects(
    () => maamSafeFetch(`${process.env.MAAM_HARK_BASE}/redirect`, {}, 'hark'),
    /tidak diizinkan/i,
  )
})

test('proxy URL guard blocks numeric and special loopback addresses', () => {
  assert.throws(() => validateMaamProxyUrl('http://2130706433:80'), /tidak diizinkan/i)
  assert.throws(() => validateMaamProxyUrl('http://0.0.0.0:80'), /tidak diizinkan/i)
  assert.throws(() => validateMaamProxyUrl('http://[::ffff:127.0.0.1]:80'), /tidak diizinkan/i)
})

test('SSE stream rejects foreign user and closes unknown run', async () => {
  const token = jwt.sign({ id: 1, email: 'fixb1@test.local', role: 'user' }, 'test-maam-fixesB')
  const other = jwt.sign({ id: 2, email: 'fixb2@test.local', role: 'user' }, 'test-maam-fixesB')
  const res = await fetch(`${base}/api/maam/stream/does-not-exist`, { headers: { Authorization: `Bearer ${token}` } })
  assert.equal(res.status, 200)
  assert.match(await res.text(), /"type":"done"/)

  const a = await createMaamAccount(1, { provider: 'hark', alias: 'A' })
  const g = await createMaamGroup(1, { name: 'G', memberAccountIds: [a.id] })
  const run = await fetch(`${base}/api/maam/groups/${g.id}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ prompt: 'halo' }),
  })
  const { runId } = await run.json() as { runId: string }
  const foreign = await fetch(`${base}/api/maam/stream/${runId}`, { headers: { Authorization: `Bearer ${other}` } })
  assert.equal(foreign.status, 404)
  assert.doesNotMatch(foreign.headers.get('content-type') || '', /text\/event-stream/, 'penolakan kepemilikan harus sebelum header SSE dikirim')
  void subscribeRun
  void startGroupRun
  void resolveMaamApproval
})

test('endpoint staging grup: cookie HttpOnly + redirect; grup orang lain 404', async () => {
  const token = jwt.sign({ id: 1, email: 'fixb1@test.local', role: 'user' }, 'test-maam-fixesB')
  const other = jwt.sign({ id: 2, email: 'fixb2@test.local', role: 'user' }, 'test-maam-fixesB')
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'S' })
  const g = await createMaamGroup(1, { name: 'GStaging', memberAccountIds: [a.id] })
  const res = await fetch(`${base}/api/maam/groups/${g.id}/staging`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'manual',
  })
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), `/staging/${g.id}/`)
  const sc = res.headers.get('set-cookie') || ''
  assert.match(sc, new RegExp(`arkx_staging_${g.id}=`), 'cookie token per grup dipasang')
  assert.match(sc, /HttpOnly/)
  assert.match(sc, /SameSite=Lax/)
  const foreign = await fetch(`${base}/api/maam/groups/${g.id}/staging`, { headers: { Authorization: `Bearer ${other}` } })
  assert.equal(foreign.status, 404, 'grup orang lain tidak boleh memberi token')
})

test('hark/cue OAuth callback does not store raw code as token', async () => {
  const token = jwt.sign({ id: 1, email: 'fixb1@test.local', role: 'user' }, 'test-maam-fixesB')
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'H' })
  const state = 'hark-state-1'
  db.prepare('INSERT OR REPLACE INTO maam_oauth_states (state, user_id, provider, account_id, code_verifier, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(state, 1, 'hark', a.id, 'v', Date.now() + 60000)
  const res = await fetch(`${base}/api/maam/oauth/hark/callback?state=${state}&code=abc`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'manual',
  })
  assert.equal(res.status, 400)
  const secrets = db.prepare('SELECT COUNT(*) AS n FROM maam_secrets WHERE account_id = ?').get(a.id) as { n: number }
  assert.equal(secrets.n, 0)
})
