import test from 'node:test'
import assert from 'node:assert/strict'
import { EMIX_KIE_MODELS } from '../src/lib/emixKie.js'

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
