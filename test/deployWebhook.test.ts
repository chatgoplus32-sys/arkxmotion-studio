import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { verifikasiSignatureGithub } from '../server/routes/deployWebhook.ts'

test('signature github valid diterima, salah ditolak', () => {
  const body = Buffer.from('{"ref":"refs/heads/main"}')
  const sig = 'sha256=' + crypto.createHmac('sha256', 'rahasia').update(body).digest('hex')
  assert.equal(verifikasiSignatureGithub(body, sig, 'rahasia'), true)
  assert.equal(verifikasiSignatureGithub(body, sig, 'salah'), false)
  assert.equal(verifikasiSignatureGithub(body, '', 'rahasia'), false)
  assert.equal(verifikasiSignatureGithub(body, sig, ''), false)
})
