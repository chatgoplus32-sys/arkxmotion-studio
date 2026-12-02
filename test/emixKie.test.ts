import test from 'node:test'
import assert from 'node:assert/strict'
import { EMIX_KIE_MODELS, emixKieRequiredCredits } from '../src/lib/emixKie.js'

test('hanya model motion control yang terverifikasi yang tersedia', () => {
  assert.deepEqual(
    EMIX_KIE_MODELS.map((m) => m.key).sort(),
    [
      'emix:kling-2.6-motion',
      'emix:kling-3.0-motion',
      'kie:kling-2.6-motion',
      'kie:kling-3.0-motion',
    ],
  )
})

test('setiap model memiliki endpoint provider dan biaya yang jelas', () => {
  for (const m of EMIX_KIE_MODELS) {
    assert.ok(['emix', 'kie'].includes(m.provider))
    assert.match(m.model, /motion-control$/)
    assert.ok(m.cr > 0)
    assert.ok(m.label.length > 0)
  }
})

test('biaya label dropdown sama dengan preflight dan rotasi (satu sumber kebenaran)', () => {
  for (const m of EMIX_KIE_MODELS) {
    assert.equal(m.cr, emixKieRequiredCredits(m.model, '720p'))
    assert.equal(emixKieRequiredCredits(m.model, '1080p') > m.cr, true)
  }
  const emix3 = EMIX_KIE_MODELS.find((m) => m.key === 'emix:kling-3.0-motion')
  const kie3 = EMIX_KIE_MODELS.find((m) => m.key === 'kie:kling-3.0-motion')
  assert.equal(emix3?.cr, 69)
  assert.equal(kie3?.cr, 69)
})
