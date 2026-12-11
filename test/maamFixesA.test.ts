import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-fixesA-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.MAAM_ENCRYPTION_KEY = '01'.repeat(32)

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(id, `fixa${id}@test.local`, 'x', 'Test')
}

const { createMaamAccount, listMaamAccounts, updateMaamAccount } = await import('../server/lib/maamAccounts.js')
const { encryptMaamSecretEnvelope, decryptMaamSecretEnvelope } = await import('../server/lib/maamCrypto.js')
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
  const enc = encryptMaamSecretEnvelope('sessionid=abc')
  const original = process.env.MAAM_ENCRYPTION_KEY
  process.env.MAAM_ENCRYPTION_KEY = '09'.repeat(32)
  assert.throws(() => decryptMaamSecretEnvelope(enc), /kunci/i)
  process.env.MAAM_ENCRYPTION_KEY = original
})

test('sync import restores groups', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'A' })
  await createMaamGroup(1, { name: 'G', memberAccountIds: [a.id] })
  const bundle = await exportMaamBundle(1, 'rahasia-kuat-123')
  const res = await importMaamBundle(2, bundle.bytes, 'rahasia-kuat-123')
  assert.equal(res.groups, 1)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM maam_groups WHERE user_id = 2').get() as { n: number }).n, 1)
})

test('muse status is honest when Noise channel unavailable', async () => {
  // Stub meniru muse.ai: auth_check mengembalikan { ok: true } (sesi valid),
  // tetapi endpoint langganan tidak merespons dengan data kuota — status
  // harus tetap jujur: authenticated tanpa kuota, bukan angka palsu.
  const upstream = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/api/auth/check') return res.end('{"ok":true}')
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
