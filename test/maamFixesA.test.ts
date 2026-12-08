import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-fixesA-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.MAAM_SECRET_KEY = Buffer.alloc(32, 1).toString('base64')

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(id, `fixa${id}@test.local`, 'x', 'Test')
}

const { createMaamAccount, listMaamAccounts, updateMaamAccount } = await import('../server/lib/maamAccounts.js')
const { encryptMaamSecret, decryptMaamSecret } = await import('../server/lib/maamCrypto.js')
const { exportMaamBundle, importMaamBundle } = await import('../server/lib/maamSync.js')
const { createMaamGroup } = await import('../server/lib/maamGroups.js')
const { museProtocol } = await import('../server/lib/maamProtocols/muse.js')

test.after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

test('public account projection masks proxy credentials', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'A' })
  await updateMaamAccount(1, a.id, { proxy_url: 'http://user:pass@proxy.example:8080' })
  const list = await listMaamAccounts(1)
  assert.ok(!JSON.stringify(list).includes('user:pass'))
  assert.ok(!JSON.stringify(list).includes('proxy.example'))
})

test('secret decryption reports key mismatch clearly', () => {
  const enc = encryptMaamSecret('sessionid=abc')
  const original = process.env.MAAM_SECRET_KEY
  process.env.MAAM_SECRET_KEY = Buffer.alloc(32, 9).toString('base64')
  assert.throws(() => decryptMaamSecret(enc), /kunci/i)
  process.env.MAAM_SECRET_KEY = original
})

test('sync import restores groups', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'A' })
  await createMaamGroup(1, { name: 'G', memberAccountIds: [a.id] })
  const bundle = await exportMaamBundle(1, 'rahasia')
  const res = await importMaamBundle(2, bundle.bytes, 'rahasia')
  assert.equal(res.groups, 1)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM maam_groups WHERE user_id = 2').get() as { n: number }).n, 1)
})

test('muse status is honest when Noise channel unavailable', async () => {
  const upstream = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end('{}')
  })
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r))
  process.env.MAAM_MUSE_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`
  try {
    const account = await createMaamAccount(1, { provider: 'muse', alias: 'M' })
    const row = db.prepare('SELECT * FROM maam_accounts WHERE id = ?').get(account.id) as any
    const st = await museProtocol.status(row, { cookies: 'sid=x' })
    assert.match(st.note || '', /status-only|tidak tersedia/i)
  } finally {
    upstream.close()
    delete process.env.MAAM_MUSE_BASE
  }
})
