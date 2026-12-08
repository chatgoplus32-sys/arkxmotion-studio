import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-proxy-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
  .run(1, 'proxy@test.local', 'x', 'Test')
db.prepare('INSERT OR IGNORE INTO maam_accounts (id, user_id, provider_id, alias, uuid) VALUES (?, ?, ?, ?, ?)')
  .run(1, 1, 'hark', 'H', 'uuid-proxy')

const {
  parseMaamProxyUrl,
  validateMaamProxyUrl,
  pinNodeForAccount,
  markMaamProxyFailure,
  resolveMaamProxy,
} = await import('../server/lib/maamProxy.js')

test.after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

test('proxy: stable pin, SSRF guard, failure cooldown, no direct fallback', async () => {
  const nodes = ['http://a.example:80', 'http://b.example:80', 'http://c.example:80']
  assert.equal(pinNodeForAccount('uuid-1', nodes), pinNodeForAccount('uuid-1', nodes))
  assert.throws(() => validateMaamProxyUrl('http://169.254.169.254'), /tidak diizinkan/i)
  const parsed = parseMaamProxyUrl('http://user:pass@proxy.example:8080')
  assert.equal(parsed.username, 'user')
  assert.equal(parsed.port, 8080)

  const pool = db.prepare('INSERT INTO maam_proxy_pools (user_id, name) VALUES (?, ?)').run(1, 'P')
  const poolId = Number(pool.lastInsertRowid)
  for (let i = 0; i < nodes.length; i++) {
    db.prepare('INSERT INTO maam_proxy_nodes (user_id, pool_id, url) VALUES (?, ?, ?)')
      .run(1, poolId, nodes[i])
  }
  db.prepare('UPDATE maam_accounts SET proxy_pool_id = ? WHERE id = ?').run(poolId, 1)
  const nodeIds = (db.prepare('SELECT id FROM maam_proxy_nodes WHERE pool_id = ?').all(poolId) as { id: number }[]).map((n) => n.id)
  markMaamProxyFailure(nodeIds[0]!)
  markMaamProxyFailure(nodeIds[0]!)
  markMaamProxyFailure(nodeIds[1]!)
  markMaamProxyFailure(nodeIds[1]!)
  markMaamProxyFailure(nodeIds[2]!)
  markMaamProxyFailure(nodeIds[2]!)
  await assert.rejects(() => resolveMaamProxy(1, 1), /node/i)
})
