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
  const bundle = await exportMaamBundle(1, 'rahasia-kuat-123')
  assert.match(bundle.filename, /arkxmotion-maam-.*\.maam/)
  const res = await importMaamBundle(2, bundle.bytes, 'rahasia-kuat-123')
  assert.equal(res.accounts, 1)
  assert.deepEqual(res.conflicts, [])
  await assert.rejects(() => importMaamBundle(2, bundle.bytes, 'salah'), /passphrase/i)
  await assert.rejects(() => importMaamBundle(2, Buffer.alloc(17 * 1024 * 1024), 'rahasia-kuat-123'), /16 MB|ukuran/i)
})

test('export passphrase pendek ditolak; import menghormati batas 100 akun/user', async () => {
  await assert.rejects(() => exportMaamBundle(1, 'pendek'), /12 karakter/)
  // User 2 saat ini punya 1 akun hasil roundtrip di atas — isi sampai 99.
  const ada = (db.prepare('SELECT COUNT(*) n FROM maam_accounts WHERE user_id = 2').get() as { n: number }).n
  const ins = db.prepare('INSERT INTO maam_accounts (user_id, provider_id, alias, uuid) VALUES (2, ?, ?, ?)')
  for (let i = ada; i < 99; i++) ins.run('hark', `Filler${i}`, `uuid-filler-${i}`)
  // Akun BARU di user 1 (uuid belum ada di user 2) supaya import benar-benar
  // menyisipkan akun baru dan menembus batas — bukan konflik UUID lama.
  db.prepare('INSERT INTO maam_accounts (user_id, provider_id, alias, uuid) VALUES (1, ?, ?, ?)')
    .run('hark', 'Baru', 'uuid-sync-baru')
  // Isi satu lagi supaya total user 2 tepat 100 sebelum import.
  ins.run('hark', 'Filler100', 'uuid-filler-100')
  const bundle = await exportMaamBundle(1, 'rahasia-kuat-123')
  await assert.rejects(() => importMaamBundle(2, bundle.bytes, 'rahasia-kuat-123'), /ACCOUNT_LIMIT/)
  const total = (db.prepare('SELECT COUNT(*) n FROM maam_accounts WHERE user_id = 2').get() as { n: number }).n
  assert.equal(total, 100)
})
