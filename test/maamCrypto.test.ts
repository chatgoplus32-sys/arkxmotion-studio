import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-crypto-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.MAAM_ENCRYPTION_KEY = 'ab'.repeat(32)
const {
  encryptMaamSecretEnvelope,
  decryptMaamSecretEnvelope,
  fingerprintMaamSecret,
  isMaamEncryptionConfigured,
} = await import('../server/lib/maamCrypto.js')
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
const { maamEnabled } = await import('../server/lib/maamConfig.js')

test('envelope roundtrip and tamper detection', () => {
  const enc = encryptMaamSecretEnvelope('sessionid=abc')
  assert.notEqual(enc.ciphertext, 'sessionid=abc')
  assert.equal(decryptMaamSecretEnvelope(enc), 'sessionid=abc')
  assert.throws(() => decryptMaamSecretEnvelope({ ...enc, ciphertext: 'v1:AA==:AA==:AA==' }))
  assert.equal(fingerprintMaamSecret('sessionid=abc'), fingerprintMaamSecret('sessionid=abc'))
  assert.notEqual(fingerprintMaamSecret('sessionid=abc'), fingerprintMaamSecret('sessionid=abd'))
})

test('maam schema is idempotent', () => {
  ensureMaamTables()
  ensureMaamTables()
})

test('isMaamEncryptionConfigured: boolean saja, tanpa nilai kunci', () => {
  // Di file test ini kunci di-set valid ('ab' x32) di atas.
  assert.equal(isMaamEncryptionConfigured(), true)
  const prev = process.env.MAAM_ENCRYPTION_KEY
  process.env.MAAM_ENCRYPTION_KEY = 'bukan-64-hex'
  assert.equal(isMaamEncryptionConfigured(), false)
  delete process.env.MAAM_ENCRYPTION_KEY
  assert.equal(isMaamEncryptionConfigured(), false)
  if (prev !== undefined) process.env.MAAM_ENCRYPTION_KEY = prev
})

test.after(() => {
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

test('maam flag reads env', () => {
  const before = process.env.MAAM_ENABLED
  process.env.MAAM_ENABLED = '1'
  assert.equal(maamEnabled(), true)
  process.env.MAAM_ENABLED = '0'
  assert.equal(maamEnabled(), false)
  if (before === undefined) delete process.env.MAAM_ENABLED
  else process.env.MAAM_ENABLED = before
})
