import test from 'node:test'
import assert from 'node:assert/strict'
import { activityTitle } from '../src/lib/activityTitle.js'

test('prompt "(no prompt)" diganti label halaman yang dibaca manusia', () => {
  assert.equal(activityTitle({ prompt: '(no prompt)', page: 'motion' }), 'Motion Control')
  assert.equal(activityTitle({ prompt: '   ', page: 'image-to-video' }), 'Image to Video')
})

test('model dipakai bila prompt kosong', () => {
  assert.equal(activityTitle({ prompt: '', model: 'Kling V3 Pro', page: 'motion' }), 'Kling V3 Pro')
})

test('prompt asli tetap dipakai', () => {
  assert.equal(activityTitle({ prompt: 'Dance tiktok', page: 'motion' }), 'Dance tiktok')
})
