/**
 * Email akun Multi-Agent dibaca OTOMATIS (bukan input manual):
 *  - dari struktur respons provider saat cek status,
 *  - dari claim JWT cookie sesi / OAuth token,
 *  - tersimpan ke akun lewat saveMaamAccountStatus,
 *  - tidak pernah menimpa email lama saat deteksi gagal.
 */
process.env.MAAM_ENCRYPTION_KEY ??= 'ef'.repeat(32)
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-email-auto-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
const { createMaamAccount, listMaamAccounts, saveMaamAccountStatus } = await import('../server/lib/maamAccounts.js')
const { extractEmailFromUnknown, emailFromJwt, emailFromCookieHeader, emailFromCredential } = await import('../server/lib/maamEmail.js')

ensureMaamTables()
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
  .run(1, 'owner@test.local', 'x', 'Owner')

after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

function jwt(payload: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${enc({ alg: 'none' })}.${enc(payload)}.sig`
}

test('extractEmailFromUnknown: nested user.email prioritas, lalu email generik', () => {
  assert.equal(extractEmailFromUnknown({ data: { user: { email: 'nested@example.com' } } }), 'nested@example.com')
  assert.equal(extractEmailFromUnknown({ username: 'flat@example.com' }), 'flat@example.com')
  assert.equal(extractEmailFromUnknown({ quota: { used: 3 }, note: 'tidak ada' }), null)
  // field bernama email menang atas string email acak di tempat lain
  assert.equal(extractEmailFromUnknown({ bio: 'kontak: random@example.com', user_email: 'utama@example.com' }), 'utama@example.com')
})

test('emailFromJwt & emailFromCookieHeader membaca claim sesi tanpa menyimpan token', () => {
  const tok = jwt({ sub: 'u1', email: 'sesi@example.com' })
  assert.equal(emailFromJwt(tok), 'sesi@example.com')
  assert.equal(emailFromCookieHeader(`foo=bar; session=${tok}; datr=xyz`), 'sesi@example.com')
  assert.equal(emailFromCookieHeader('sessionid=abc; datr=xyz'), null)
  assert.equal(emailFromCredential({ oauth: { accessToken: jwt({ preferred_username: 'oauth@example.com' }) } }), 'oauth@example.com')
})

test('saveMaamAccountStatus mengisi email otomatis & tidak menghapusnya saat deteksi kosong', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'Hark 1' })
  await saveMaamAccountStatus(1, a.id, 'authenticated', null, 'auto@example.com')
  assert.equal((await listMaamAccounts(1))[0]!.email, 'auto@example.com')

  await saveMaamAccountStatus(1, a.id, 'unknown', null, null)
  assert.equal((await listMaamAccounts(1))[0]!.email, 'auto@example.com', 'deteksi gagal tidak menghapus email tersimpan')

  await saveMaamAccountStatus(1, a.id, 'authenticated', null, 'ganti@example.com')
  assert.equal((await listMaamAccounts(1))[0]!.email, 'ganti@example.com', 'email baru hasil deteksi menggantikan yang lama')
})
