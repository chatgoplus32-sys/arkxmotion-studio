import test from 'node:test'
import assert from 'node:assert/strict'
import {
  describeProjectBrightsStatus,
  ProjectBrightsError,
  PROJECTBRIGHTS_ERROR_CODE,
} from '../shared/projectBrights.js'

test('status selalu menandakan belum terotorisasi tanpa kapabilitas generate', () => {
  for (const enabled of [false, true]) {
    const status = describeProjectBrightsStatus(enabled)
    assert.equal(status.provider, 'projectbrights')
    assert.equal(status.authorized, false)
    assert.deepEqual(status.capabilities, [])
    assert.match(status.message, /otorisasi|API resmi/i)
  }
})

test('status aktif vs nonaktif berbeda, sama-sama aman', () => {
  const off = describeProjectBrightsStatus(false)
  const on = describeProjectBrightsStatus(true)
  assert.equal(off.status, 'disabled')
  assert.equal(on.status, 'authorization_required')
  assert.equal(on.enabled, true)
})

test('error ternormalisasi dengan kode stabil', () => {
  const err = new ProjectBrightsError()
  assert.equal(err.code, PROJECTBRIGHTS_ERROR_CODE)
  assert.equal(err.name, 'ProjectBrightsError')
})
