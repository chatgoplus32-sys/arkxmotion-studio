import test from 'node:test'
import assert from 'node:assert/strict'
import { detectTokenError } from '../src/lib/tokenRotation.js'
import { emixKieRequiredCredits } from '../src/lib/emixKie.js'

test('biaya Emix/Kie mengikuti tarif aktual hasil pengukuran member', () => {
  // 24 detik 720p terukur 68,1 kredit → 2,84/detik.
  assert.equal(emixKieRequiredCredits('720p', 24), 69)
  assert.equal(emixKieRequiredCredits('1080p', 24), 91)
  assert.equal(emixKieRequiredCredits('720p', 1), 9) // minimum 3 detik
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

test('error network ikut rotasi agar key lain bisa dicoba', () => {
  assert.equal(detectTokenError('kie', new Error('Failed to fetch')), true)
  assert.equal(detectTokenError('kie', new Error('NetworkError')), true)
})
