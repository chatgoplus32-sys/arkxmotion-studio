import test from 'node:test'
import assert from 'node:assert/strict'
import { detectTokenError } from '../src/lib/tokenRotation.js'
import { emixKieRequiredCredits } from '../src/lib/emixKie.js'

test('biaya Kie dihitung dari 3 detik yang dideklarasikan', () => {
  assert.equal(emixKieRequiredCredits('kling-3.0/motion-control', '720p'), 69) // 3 × 22.7
  assert.equal(emixKieRequiredCredits('kling-3.0/motion-control', '1080p'), 91) // 3 × 30.2
  assert.equal(emixKieRequiredCredits('kling-2.6/motion-control', '720p'), 38) // 3 × 12.6
})

test('kredit habis di Kie memicu rotasi ke kunci berikutnya', () => {
  assert.equal(detectTokenError('kie', new Error('Credits insufficient : Your current balance isn’t enough')), true)
  assert.equal(detectTokenError('kie', new Error('402 Payment Required')), true)
  assert.equal(detectTokenError('kie', new Error('Quota exceeded')), true)
})

test('error auth Kie juga memicu rotasi', () => {
  assert.equal(detectTokenError('kie', new Error('401 Unauthorized')), true)
  assert.equal(detectTokenError('kie', new Error('Invalid API key')), true)
})

test('error network ikut rotasi agar key lain bisa dicoba', () => {
  assert.equal(detectTokenError('kie', new Error('Failed to fetch')), true)
  assert.equal(detectTokenError('kie', new Error('NetworkError')), true)
})
