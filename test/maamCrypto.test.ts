import test from 'node:test'
import assert from 'node:assert/strict'
import {
  encryptMaamSecret,
  decryptMaamSecret,
  fingerprintMaamSecret,
} from '../server/lib/maamCrypto.js'
import { ensureMaamTables } from '../server/lib/maamDb.js'
import { maamEnabled } from '../server/lib/maamConfig.js'

test('AES-GCM roundtrip and tamper detection', () => {
  const enc = encryptMaamSecret('sessionid=abc')
  assert.notEqual(enc.ciphertext, 'sessionid=abc')
  assert.equal(decryptMaamSecret(enc), 'sessionid=abc')
  assert.throws(() => decryptMaamSecret({ ...enc, authTag: '00'.repeat(16) }))
  assert.equal(fingerprintMaamSecret('sessionid=abc'), fingerprintMaamSecret('sessionid=abc'))
  assert.notEqual(fingerprintMaamSecret('sessionid=abc'), fingerprintMaamSecret('sessionid=abd'))
})

test('maam schema is idempotent', () => {
  ensureMaamTables()
  ensureMaamTables()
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
