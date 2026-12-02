import test from 'node:test'
import assert from 'node:assert/strict'
import { detectTokenError } from '../src/lib/tokenRotation.js'
import { emixKieRequiredCredits } from '../src/lib/emixKie.js'

test('biaya Emix/Kie mengikuti tarif resmi per detik', () => {
  assert.equal(emixKieRequiredCredits('720p', 5), 55)
  assert.equal(emixKieRequiredCredits('1080p', 5), 90)
  assert.equal(emixKieRequiredCredits('720p', 1), 33) // minimum 3 detik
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
