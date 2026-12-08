import test from 'node:test'
import assert from 'node:assert/strict'
import { MaamApiError, formatMaamError, maamErrorFromResponse } from '../src/lib/maamApiError.ts'

test('maamErrorFromResponse: pesan, kode, dan request-id dipertahankan', () => {
  const err = maamErrorFromResponse(500, {
    error: 'MAAM_ENCRYPTION_KEY belum dikonfigurasi',
    code: 'ENCRYPTION_KEY_MISSING',
    requestId: 'abc123',
  })
  assert.ok(err instanceof MaamApiError)
  assert.equal(err.message, 'MAAM_ENCRYPTION_KEY belum dikonfigurasi')
  assert.equal(err.status, 500)
  assert.equal(err.code, 'ENCRYPTION_KEY_MISSING')
  assert.equal(err.requestId, 'abc123')
})

test('maamErrorFromResponse: tanpa body error → HTTP <status>', () => {
  const err = maamErrorFromResponse(500, {})
  assert.equal(err.message, 'HTTP 500')
  assert.equal(err.status, 500)
  assert.equal(err.code, undefined)
  assert.equal(err.requestId, undefined)
})

test('maamErrorFromResponse: body bukan objek → HTTP <status>', () => {
  const err = maamErrorFromResponse(429, null)
  assert.equal(err.message, 'HTTP 429')
  assert.equal(err.code, undefined)
})

test('formatMaamError: teks status memuat HTTP + kode + request-id', () => {
  const formatted = formatMaamError(
    new MaamApiError('Batas akun Multi-Agent tercapai (100/user)', 429, 'ACCOUNT_LIMIT', 'req9'),
  )
  assert.equal(formatted.title, 'Batas akun Multi-Agent tercapai (100/user)')
  assert.equal(formatted.detail, 'HTTP 429 · ACCOUNT_LIMIT · id req9')
  assert.equal(formatted.code, 'ACCOUNT_LIMIT')
  assert.equal(formatted.requestId, 'req9')
})

test('formatMaamError: error biasa → judul saja, tanpa detail', () => {
  const formatted = formatMaamError(new Error('Gagal terhubung'))
  assert.equal(formatted.title, 'Gagal terhubung')
  assert.equal(formatted.detail, '')
})
