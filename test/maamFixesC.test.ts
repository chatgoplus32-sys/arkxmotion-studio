import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-fixesC-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.MAAM_ENCRYPTION_KEY ??= 'ab'.repeat(32)
process.env.JWT_SECRET = 'test-maam-fixesC'
process.env.MAAM_ENABLED = '1'

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
  .run(1, 'fixc@test.local', 'x', 'Test')

const { createMaamAccount, saveMaamSecret } = await import('../server/lib/maamAccounts.js')
const { createMaamGroup, appendMaamMessage } = await import('../server/lib/maamGroups.js')
const { markMaamProxyFailure } = await import('../server/lib/maamProxy.js')
const { harkProtocol } = await import('../server/lib/maamProtocols/hark.js')
const { startGroupRun, subscribeRun, resolveMaamApproval } = await import('../server/lib/maamOrchestrator.js')
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.js'
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default

let upstream: http.Server
let appServer: ReturnType<typeof express.application.listen>
let base = ''
const app = express()
app.use(express.json({ limit: '20mb' }))
app.use('/api/maam', maamApiRoutes)
app.use('/api/maam', maamRoutes)

before(async () => {
  upstream = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ok: true }))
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

test('adapter status respects proxy pool cooldown instead of going direct', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'P' })
  await saveMaamSecret(1, a.id, 'cookie', 'sid=abc')
  const pool = db.prepare('INSERT INTO maam_proxy_pools (user_id, name) VALUES (?, ?)').run(1, 'Pool')
  const poolId = Number(pool.lastInsertRowid)
  const node = db.prepare('INSERT INTO maam_proxy_nodes (user_id, pool_id, url) VALUES (?, ?, ?)')
    .run(1, poolId, 'http://user:pass@proxy.example:8080')
  markMaamProxyFailure(Number(node.lastInsertRowid))
  markMaamProxyFailure(Number(node.lastInsertRowid))
  db.prepare('UPDATE maam_accounts SET proxy_pool_id = ? WHERE id = ?').run(poolId, a.id)
  const row = db.prepare('SELECT * FROM maam_accounts WHERE id = ?').get(a.id) as any
  const st = await harkProtocol.status(row, { cookies: 'sid=abc' })
  assert.notEqual(st.auth, 'authenticated')
})

test('approval pauses run and executes provider decision before continuing', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'H' })
  const g = await createMaamGroup(1, { name: 'G', memberAccountIds: [a.id] })
  const decisions: string[] = []
  let sendCalls = 0
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() {
        sendCalls++
        if (sendCalls === 1) {
          yield { type: 'approval' as const, approvalId: 'ap-1', at: Date.now() }
          return
        }
        yield { type: 'text' as const, text: 'setelah approval', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval(_a: any, _c: any, _id: string, decision: string) { decisions.push(decision) },
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'tolong', { deps })
  const seen: string[] = []
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout menunggu approval')), 5000)
    subscribeRun(runId, (e) => {
      seen.push(e.type)
      if (e.type === 'approval') {
        resolveMaamApproval(1, runId, e.approvalId!, 'approve').catch(reject)
      }
      if (e.type === 'done') { clearTimeout(timer); resolve() }
    }, 1)
  })
  assert.deepEqual(decisions, ['approve'])
  assert.equal(sendCalls, 2)
})

test('markdown export escapes link syntax', async () => {
  const token = jwt.sign({ id: 1, email: 'fixc@test.local', role: 'user' }, 'test-maam-fixesC')
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'M' })
  const g = await createMaamGroup(1, { name: 'MD', memberAccountIds: [a.id] })
  await appendMaamMessage(1, g.id, a.id, 'agent', 'Klik ![x](https://evil.example/pixel) dan [Login](https://phish.example)')
  const res = await fetch(`${base}/api/maam/groups/${g.id}/export.md`, { headers: { Authorization: `Bearer ${token}` } })
  const text = await res.text()
  assert.ok(!text.includes('](https://evil.example'), 'export md masih berisi link markdown mentah')
  assert.ok(!text.includes('](https://phish.example'), 'export md masih berisi link markdown mentah')
})
