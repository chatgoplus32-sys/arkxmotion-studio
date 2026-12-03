import test from 'node:test'
import assert from 'node:assert/strict'
import { AA2_MOTION_MODELS, aa2MotionCredits, aa2MotionPrompt, AA2_MOTION_PROMPT } from '../src/lib/aa2Motion.js'

test('model Motion Control aa2gen: KIE 68 & EMIX 60 kredit flat per video', () => {
  assert.deepEqual(AA2_MOTION_MODELS.map((m) => [m.key, m.code, m.provider, m.credits]), [
    ['kie:aa2-motion', 'kiemc', 'kie', 68],
    ['emix:aa2-motion', 'emixmc', 'emix', 60],
  ])
  for (const m of AA2_MOTION_MODELS) {
    assert.equal(m.model, 'kling-3.0/motion-control')
    assert.equal(m.cr, m.credits)
  }
})

test('tarif flat hanya berlaku untuk model aa2gen', () => {
  assert.equal(aa2MotionCredits('kie:aa2-motion'), 68)
  assert.equal(aa2MotionCredits('emix:aa2-motion'), 60)
  assert.equal(aa2MotionCredits('kie:kling-3.0-motion'), null)
  assert.equal(aa2MotionCredits(''), null)
})

test('prompt bawaan aa2gen dipakai saat user mengosongkan prompt', () => {
  assert.match(AA2_MOTION_PROMPT, /Keep the motion, pose and timing/)
  assert.equal(aa2MotionPrompt('   '), AA2_MOTION_PROMPT)
  assert.equal(aa2MotionPrompt('  gerakan pelan  '), 'gerakan pelan')
})
