/**
 * Email akun Multi-Agent: harus tersimpan, tampil di daftar (state), dan
 * akun lama yang email-nya dulu ditaruh di alias tetap terbaca.
 */
process.env.MAAM_ENCRYPTION_KEY ??= 'cd'.repeat(32)
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-email-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
const { createMaamAccount, listMaamAccounts, updateMaamAccount } = await import('../server/lib/maamAccounts.js')

ensureMaamTables()
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
  .run(1, 'owner@test.local', 'x', 'Owner')

after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

test('email eksplisit tersimpan & ikut terkirim di daftar akun', async () => {
  const a = await createMaamAccount(1, {
    provider: 'muse',
    alias: 'Muse utama',
    email: 'agen1@example.com',
  })
  const list = await listMaamAccounts(1)
  assert.equal(list.length, 1)
  assert.equal(list[0]!.email, 'agen1@example.com')

  const patched = await updateMaamAccount(1, a.id, { email: 'agen1-baru@example.com' })
  assert.equal(patched.email, 'agen1-baru@example.com')
  assert.equal((await listMaamAccounts(1))[0]!.email, 'agen1-baru@example.com')
})

test('alias berbentuk email otomatis jadi email (akun lama / form satu kolom)', async () => {
  db.prepare('INSERT INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(2, 'owner2@test.local', 'x', 'Owner 2')
  await createMaamAccount(2, { provider: 'hark', alias: 'agent2@provider.test' })
  const row = await listMaamAccounts(2)
  assert.equal(row[0]!.email, 'agent2@provider.test')
})

test('kolom email hasil migrasi terbaca walau disimpan NULL di alias biasa', async () => {
  db.prepare('INSERT INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(3, 'owner3@test.local', 'x', 'Owner 3')
  const a = await createMaamAccount(3, { provider: 'cue', alias: 'Cue tanpa email' })
  const row = db.prepare('SELECT email FROM maam_accounts WHERE id = ?').get(a.id) as { email: string | null }
  assert.equal(row.email, null)
  assert.equal((await listMaamAccounts(3))[0]!.email, null)
})
