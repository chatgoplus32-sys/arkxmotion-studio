import test from 'node:test'
import assert from 'node:assert/strict'
import {
  nexabotTimestampsToSrt,
  parseNexabotVoiceTimestamps,
} from '../src/lib/nexabot.js'

test('parseNexabotVoiceTimestamps: normalisasi, sortir, dan buang baris rusak', () => {
  assert.deepEqual(parseNexabotVoiceTimestamps([
    { text: 'dunia', start: 0.4, end: 0.9 },
    { word: 'Halo', start_time: 0 },
    { text: '', start: 1 },
    { text: 'rusak', start: 'x' },
    null,
  ]), [
    { text: 'Halo', start: 0 },
    { text: 'dunia', start: 0.4, end: 0.9 },
  ])
  assert.deepEqual(parseNexabotVoiceTimestamps(undefined), [])
})

test('nexabotTimestampsToSrt: cue memakai start berikutnya / end eksplisit', () => {
  assert.equal(nexabotTimestampsToSrt([
    { text: 'Halo', start: 0 },
    { text: 'dunia', start: 0.4, end: 0.9 },
  ]), [
    '1',
    '00:00:00,000 --> 00:00:00,400',
    'Halo',
    '',
    '2',
    '00:00:00,400 --> 00:00:00,900',
    'dunia',
    '',
  ].join('\n'))
  assert.equal(nexabotTimestampsToSrt([]), '')
})
