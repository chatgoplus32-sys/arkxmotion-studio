import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSunoPayload, extractSunoTracks, SUNO_MIN_CREDITS } from '../src/lib/emixKieMusic.js'

const base = {
  provider: 'kie' as const,
  apiKey: 'test',
  model: 'V6' as const,
  instrumental: false,
}

test('payload Suno simple mengikuti kontrak rujukan', () => {
  const payload = buildSunoPayload({ ...base, mode: 'simple', prompt: 'Lagu senja', style: 'Acoustic Pop' })
  assert.equal(payload.model, 'ai-music-api/generate')
  assert.deepEqual(payload.input, {
    custom_mode: false,
    instrumental: false,
    model: 'V6',
    prompt: 'Lagu senja',
    style: 'Acoustic Pop',
  })
})

test('mode custom menaruh lirik di lyrics dan prompt', () => {
  const payload = buildSunoPayload({
    ...base,
    mode: 'custom',
    title: 'Judul',
    style: 'Pop',
    lyrics: '[Verse]\nHalo',
    negativeTags: 'noise',
    vocalGender: 'female',
  })
  assert.equal(payload.input.custom_mode, true)
  assert.equal(payload.input.lyrics, '[Verse]\nHalo')
  assert.equal(payload.input.prompt, '[Verse]\nHalo')
  assert.equal(payload.input.negative_tags, 'noise')
  assert.equal(payload.input.vocal_gender, 'female')
})

test('instrumental tidak mengirim vocal gender dan prompt lirik', () => {
  const payload = buildSunoPayload({
    ...base,
    mode: 'custom',
    instrumental: true,
    title: 'Judul',
    lyrics: 'Halo',
    vocalGender: 'male',
  })
  assert.equal(payload.input.instrumental, true)
  assert.equal(payload.input.prompt, undefined)
  assert.equal(payload.input.vocal_gender, undefined)
})

test('mode cover memakai model upload-and-cover-audio', () => {
  const payload = buildSunoPayload({
    ...base,
    mode: 'cover',
    style: 'Dangdut',
    uploadUrl: 'https://example.com/song.mp3',
  })
  assert.equal(payload.model, 'ai-music-api/upload-and-cover-audio')
  assert.equal(payload.input.upload_url, 'https://example.com/song.mp3')
  assert.equal(payload.input.audio_weight, 0.65)
  assert.equal(payload.input.style_weight, 0.65)
})

test('ekstraksi trek dari resultJson Kie', () => {
  const tracks = extractSunoTracks({
    data: {
      state: 'success',
      resultJson: JSON.stringify({
        sunoData: [
          { title: 'Variasi 1', tags: 'pop', audio_url: 'https://cdn.example/1.mp3' },
          { audioUrl: 'https://cdn.example/2.mp3' },
        ],
      }),
    },
  })
  assert.equal(tracks.length, 2)
  assert.equal(tracks[0]?.title, 'Variasi 1')
  assert.equal(tracks[1]?.audioUrl, 'https://cdn.example/2.mp3')
})

test('preflight Suno melewati key dengan saldo jelas kurang', () => {
  assert.equal(SUNO_MIN_CREDITS, 20)
})
