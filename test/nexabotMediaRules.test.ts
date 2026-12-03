import test from 'node:test'
import assert from 'node:assert/strict'
import { NB_MEDIA_RULES, nbMaxImages, nbMediaRule, nbValidateMedia } from '../src/lib/nexabotMediaRules.js'

test('update i2v nexabot: 1-5 gambar ingredient (bukan 1-3 lagi)', () => {
  assert.deepEqual(NB_MEDIA_RULES.i2v, { minImages: 1, maxImages: 5, minVideos: 0, maxVideos: 0 })
  assert.equal(nbMaxImages('i2v'), 5)
  assert.equal(nbMediaRule('i2v').maxImages, 5)
  assert.equal(nbValidateMedia('i2v', 5, 0), null)
  assert.match(String(nbValidateMedia('i2v', 6, 0)), /1-5/)
  assert.match(String(nbValidateMedia('i2v', 0, 0)), /1-5/)
})

test('mode lain tetap mengikuti kontrak nexabot', () => {
  assert.equal(nbMaxImages('sfv'), 1)
  assert.equal(nbMaxImages('t2v'), 0)
  assert.deepEqual(NB_MEDIA_RULES.r2v, { minImages: 0, maxImages: 1, minVideos: 1, maxVideos: 1 })
  assert.equal(nbValidateMedia('r2v', 1, 1), null)
  assert.match(String(nbValidateMedia('r2v', 0, 0)), /video referensi/)
  assert.equal(nbValidateMedia('extend', 0, 1), null)
  assert.equal(nbValidateMedia('t2v', 0, 0), null)
  assert.match(String(nbValidateMedia('sfv', 2, 0)), /tepat 1 gambar/)
})

test('mode tak dikenal jatuh ke aturan t2v (tanpa media)', () => {
  assert.deepEqual(nbMediaRule('mode-aneh'), NB_MEDIA_RULES.t2v)
  assert.equal(nbMaxImages(''), 0)
})
