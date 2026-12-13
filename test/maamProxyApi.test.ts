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
process.env.MAAM_ENCRYPTION_KEY = 'ab'.repeat(32)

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
  // Kredensial node terenkripsi di DB, bukan plaintext.
  const rawNode = db.prepare('SELECT url FROM maam_proxy_nodes WHERE pool_id = ?').get(p.body.id) as { url: string }
  assert.ok(rawNode.url.startsWith('v1:'), 'url node berkredensial harus terenkripsi di DB')
  assert.ok(!rawNode.url.includes('pass'))
  const detail = await api(1, 'GET', `/api/maam/proxy/pools/${p.body.id}`)
  assert.ok(!JSON.stringify(detail.body).includes('pass'), 'respons detail tidak membocorkan password')
  const res = await api(1, 'GET', '/api/maam/accounts/1/proxy')
  assert.ok(!JSON.stringify(res.body).includes('pass'))
  assert.equal((await api(2, 'GET', `/api/maam/proxy/pools/${p.body.id}`)).status, 404)
})

test('hapus pool: node ikut terhapus, akun jadi direct, user lain tidak bisa', async () => {
  const p = await api(1, 'POST', '/api/maam/proxy/pools', { name: 'PoolHapus' })
  assert.equal(p.status, 201)
  const poolId = p.body.id
  assert.equal((await api(1, 'POST', `/api/maam/proxy/pools/${poolId}/nodes`, { url: 'http://proxy.example:8080' })).status, 201)
  assert.equal((await api(1, 'PATCH', '/api/maam/accounts/1/proxy', { proxy_pool_id: poolId })).status, 200)
  assert.equal((await api(1, 'GET', '/api/maam/accounts/1/proxy')).body.mode, 'pool')

  // User lain tidak bisa menghapus pool milik user 1.
  assert.equal((await api(2, 'DELETE', `/api/maam/proxy/pools/${poolId}`)).status, 404)

  const hapus = await api(1, 'DELETE', `/api/maam/proxy/pools/${poolId}`)
  assert.equal(hapus.status, 200)
  assert.equal(hapus.body.ok, true)
  assert.equal((await api(1, 'GET', `/api/maam/proxy/pools/${poolId}`)).status, 404)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM maam_proxy_nodes WHERE pool_id = ?').get(poolId).n, 0, 'node ikut terhapus')
  assert.equal((await api(1, 'GET', '/api/maam/accounts/1/proxy')).body.mode, 'direct', 'akun yang menunjuk pool menjadi direct')
  // Hapus kedua kali -> 404.
  assert.equal((await api(1, 'DELETE', `/api/maam/proxy/pools/${poolId}`)).status, 404)
})

test('vpn-test: akun direct dilaporkan jujur, user lain 404, URL proxy tidak bocor', async () => {
  const p = await api(1, 'POST', '/api/maam/proxy/pools', { name: 'PoolVpnTest' })
  const poolId = p.body.id
  await api(1, 'POST', `/api/maam/proxy/pools/${poolId}/nodes`, { url: 'http://user:rahasia@proxy.example:8080' })

  // Akun tanpa binding: direct, tanpa memanggil jaringan.
  const direct = await api(1, 'POST', '/api/maam/accounts/1/vpn-test')
  assert.equal(direct.status, 200)
  assert.equal(direct.body.mode, 'direct')
  assert.ok(!JSON.stringify(direct.body).includes('rahasia'))

  // Binding pool lalu uji: URL/kredensial proxy tidak boleh muncul walau
  // endpoint node tidak bisa dihubungi. Fetch keluar di-stub (offline) supaya
  // tes tidak bergantung jaringan dan tidak menggantung di suite paralel.
  await api(1, 'PATCH', '/api/maam/accounts/1/proxy', { proxy_pool_id: poolId })
  const originalFetch = globalThis.fetch
  // Hanya koneksi keluar (bukan server tes lokal) yang di-stub offline.
  globalThis.fetch = ((input: any, init?: any) => {
    const url = typeof input === 'string' ? input : input?.url || String(input)
    if (url.includes('127.0.0.1') || url.includes('localhost')) return originalFetch(input, init)
    throw new Error('offline test')
  }) as typeof fetch
  let viaPool
  try {
    viaPool = await api(1, 'POST', '/api/maam/accounts/1/vpn-test')
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.equal(viaPool.status, 200)
  assert.equal(viaPool.body.mode, 'proxy')
  assert.ok(!JSON.stringify(viaPool.body).includes('rahasia'), 'password proxy tidak boleh bocor')
  assert.ok(!JSON.stringify(viaPool.body).includes('proxy.example'), 'host proxy tidak boleh bocor')

  // Akun milik user lain tetap tidak bisa diakses.
  assert.equal((await api(2, 'POST', '/api/maam/accounts/1/vpn-test')).status, 404)
  await api(1, 'DELETE', `/api/maam/proxy/pools/${poolId}`)
})

test('MAAM_ENABLED=0: /state jujur false dan endpoint data 503 (bukan selalu aktif)', async () => {
  process.env.MAAM_ENABLED = '0'
  try {
    const state = await api(1, 'GET', '/api/maam/state')
    assert.equal(state.status, 200)
    assert.equal(state.body.enabled, false)
    assert.deepEqual(state.body.accounts, [])
    const pools = await api(1, 'GET', '/api/maam/proxy/pools')
    assert.equal(pools.status, 503)
    assert.equal(pools.body.code, 'MAAM_DISABLED')
    const rpc = await api(1, 'POST', '/api/maam/get_manager_state', {})
    assert.equal(rpc.status, 503)
    assert.equal(rpc.body.code, 'MAAM_DISABLED')
  } finally {
    process.env.MAAM_ENABLED = '1'
  }
})

test('RPC delete_proxy_pool menghapus pool milik sendiri', async () => {
  const p = await api(1, 'POST', '/api/maam/proxy/pools', { name: 'PoolRpc' })
  assert.equal(p.status, 201)
  const res = await api(1, 'POST', '/api/maam/delete_proxy_pool', { args: { poolId: p.body.id } })
  assert.equal(res.status, 200)
  assert.equal((await api(1, 'GET', `/api/maam/proxy/pools/${p.body.id}`)).status, 404)
})
