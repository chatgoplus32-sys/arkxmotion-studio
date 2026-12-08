import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-sync-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(id, `sync${id}@test.local`, 'x', 'Test')
}
const acc = db.prepare('INSERT INTO maam_accounts (user_id, provider_id, alias, uuid) VALUES (?, ?, ?, ?)')
  .run(1, 'hark', 'A', 'uuid-sync')
const accountId = Number(acc.lastInsertRowid)
db.prepare('INSERT INTO maam_secrets (user_id, account_id, kind, ciphertext, iv, auth_tag) VALUES (?, ?, ?, ?, ?, ?)')
  .run(1, accountId, 'cookie', 'cipher', 'iv', 'tag')

const { exportMaamBundle, importMaamBundle } = await import('../server/lib/maamSync.js')

test.after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

test('bundle roundtrip, wrong passphrase, size cap', async () => {
  const bundle = await exportMaamBundle(1, 'rahasia')
  assert.match(bundle.filename, /arkxmotion-maam-.*\.maam/)
  const res = await importMaamBundle(2, bundle.bytes, 'rahasia')
  assert.equal(res.accounts, 1)
  assert.deepEqual(res.conflicts, [])
  await assert.rejects(() => importMaamBundle(2, bundle.bytes, 'salah'), /passphrase/i)
  await assert.rejects(() => importMaamBundle(2, Buffer.alloc(17 * 1024 * 1024), 'rahasia'), /16 MB|ukuran/i)
})
