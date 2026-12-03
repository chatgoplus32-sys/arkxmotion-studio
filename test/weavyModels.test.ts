import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WEAVY_MOTION_MODELS,
  WEAVY_MOTION_PROMPT,
  weavyModelByKey,
  weavyRequiredCredits,
  weavyUpstreamModel,
} from '../src/lib/weavyModels.js'

test('katalog Weavy: 3 model aa2gen + Kling 3.0 Pro (dirghi-studio)', () => {
  assert.deepEqual(WEAVY_MOTION_MODELS.map((m) => [m.code, m.credits]), [
    ['wvmc26', 68],
    ['wvmc26p', 109],
    ['wvmc30s', 123],
    ['wvmc30p', 180],
  ])
  for (const m of WEAVY_MOTION_MODELS) {
    assert.match(m.upstreamModel, /^fal-ai\/kling-video\/v[23]\.\d\/(standard|pro)\/motion-control$/)
    assert.equal(m.minSeconds, 3)
    assert.equal(m.maxSeconds, 30)
  }
})

test('key dropdown wv:* dipetakan ke kode aa2gen & id node upstream', () => {
  assert.equal(weavyModelByKey('wv:wvmc26p')?.label, 'KLING V2.6 PRO (Weavy)')
  assert.equal(weavyUpstreamModel('wv:wvmc26'), 'fal-ai/kling-video/v2.6/standard/motion-control')
  assert.equal(weavyUpstreamModel('wv:wvmc26p'), 'fal-ai/kling-video/v2.6/pro/motion-control')
  assert.equal(weavyUpstreamModel('wv:wvmc30s'), 'fal-ai/kling-video/v3.0/standard/motion-control')
  assert.equal(weavyUpstreamModel('wv:wvmc30p'), 'fal-ai/kling-video/v3.0/pro/motion-control')
  // fallback model pertama untuk key tak dikenal
  assert.equal(weavyUpstreamModel('wv:lama'), 'fal-ai/kling-video/v2.6/standard/motion-control')
})

test('tarif per slot memakai kredit aa2gen (bukan tarif lama 21–84)', () => {
  assert.equal(weavyRequiredCredits('wv:wvmc26'), 68)
  assert.equal(weavyRequiredCredits('wv:wvmc26p'), 109)
  assert.equal(weavyRequiredCredits('wv:wvmc30s'), 123)
  assert.equal(weavyRequiredCredits('wv:wvmc30p'), 180)
  assert.equal(weavyRequiredCredits(''), 68)
})

test('prompt bawaan Motion Control Weavy dipakai bila user mengosongkan prompt', () => {
  assert.match(WEAVY_MOTION_PROMPT, /Keep the motion, pose and timing from the reference video/)
  assert.match(WEAVY_MOTION_PROMPT, /no distortion/)
})
