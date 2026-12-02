import test from 'node:test'
import assert from 'node:assert/strict'
import { detectTokenError, EMIX_KIE_REQUIRED_CREDITS } from '../src/lib/tokenRotation.js'

test('biaya minimum Emix/Kie mengikuti contoh callback resmi Kie', () => {
  assert.equal(EMIX_KIE_REQUIRED_CREDITS, 1.23)
})

test('kredit habis di Emix/Kie memicu rotasi ke kunci berikutnya', () => {
  for (const provider of ['emix', 'kie'] as const) {
    assert.equal(detectTokenError(provider, new Error('Credits insufficient : Your current balance isn’t enough')), true)
    assert.equal(detectTokenError(provider, new Error('402 Payment Required')), true)
    assert.equal(detectTokenError(provider, new Error('Quota exceeded')), true)
  }
})

test('error auth Emix/Kie juga memicu rotasi', () => {
  for (const provider of ['emix', 'kie'] as const) {
    assert.equal(detectTokenError(provider, new Error('401 Unauthorized')), true)
    assert.equal(detectTokenError(provider, new Error('Invalid API key')), true)
  }
})

test('error network tidak ikut mematikan kunci', () => {
  assert.equal(detectTokenError('kie', new Error('Timeout menunggu hasil')), false)
})
