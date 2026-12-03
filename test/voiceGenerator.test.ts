import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_VOICE_SETTINGS,
  VOICE_MODELS,
  applyVoiceDefaults,
  buildVoicePayload,
  filterVoices,
  languageForModel,
  voiceFacets,
  voiceLanguageLabel,
  EMPTY_VOICE_FILTER,
  type VoiceFilter,
} from '../src/lib/voiceGenerator.js'
import type { NexabotVoiceOption } from '../src/lib/nexabot.js'

const voice = (v: Partial<NexabotVoiceOption> & { id: string; name: string }): NexabotVoiceOption => ({
  provider: 'ElevenLabs',
  ...v,
})

test('model ElevenLabs sesuai bundle live: 5 model dengan cakupan bahasa berbeda', () => {
  assert.deepEqual(VOICE_MODELS.map((m) => m.id), [
    'eleven_v4',
    'eleven_v3',
    'eleven_multilingual_v2',
    'eleven_turbo_v2_5',
    'eleven_turbo_v2',
  ])
  const v4 = VOICE_MODELS.find((m) => m.id === 'eleven_v4')!
  const v3 = VOICE_MODELS.find((m) => m.id === 'eleven_v3')!
  const turbo = VOICE_MODELS.find((m) => m.id === 'eleven_turbo_v2')!
  assert.ok(v4.languages.includes('id-id'))
  assert.ok(v4.languages.includes('jv-id'))
  assert.ok(v3.languages.includes('su-id'))
  assert.ok(v3.languages.includes('id-id'))
  assert.deepEqual(turbo.languages, ['en-us', 'en-gb', 'en-au', 'en-ie', 'en-sco', 'en-ca', 'en-nz'])
  assert.equal(voiceLanguageLabel('id-id'), 'Bahasa Indonesia')
  assert.equal(voiceLanguageLabel('jv-id'), 'Jawa')
  assert.equal(voiceLanguageLabel('zz-zz'), 'ZZ-ZZ')
})

test('ganti model mengarahkan bahasa ke bahasa pertama yang didukung', () => {
  assert.equal(languageForModel('eleven_turbo_v2', 'id-id'), 'en-us')
  assert.equal(languageForModel('eleven_v4', 'id-id'), 'id-id')
  assert.equal(languageForModel('eleven_v4', 'jv-id'), 'jv-id')
  // su-id hanya didukung v3 — v4 mengarahkan ke bahasa pertama yang didukung
  assert.equal(languageForModel('eleven_v4', 'su-id'), 'af-za')
  assert.equal(languageForModel('eleven_v3', 'su-id'), 'su-id')
})

test('pilih voice memakai defaultModel/defaults/languages dari metadata voice', () => {
  const v = voice({
    id: 'v1',
    name: 'Brand Voice',
    defaultModel: 'eleven_v3',
    defaults: { style: 0.8, speed: 1.1 },
    languages: ['jv-id', 'id-id'],
  })
  const next = applyVoiceDefaults(v, 'id-id')
  assert.equal(next.model, 'eleven_v3')
  assert.deepEqual(next.settings, { ...DEFAULT_VOICE_SETTINGS, style: 0.8, speed: 1.1 })
  assert.equal(next.language, 'id-id')

  const polos = applyVoiceDefaults(voice({ id: 'v2', name: 'Cloned' }), 'id-id')
  assert.equal(polos.model, 'eleven_v4')
  assert.deepEqual(polos.settings, DEFAULT_VOICE_SETTINGS)
  assert.equal(polos.language, 'id-id')
})

test('filter pustaka suara: scope, teks, gender, umur, karakter, skenario, bahasa', () => {
  const list = [
    voice({ id: 'a', name: 'Marco', gender: 'male', ages: ['young'], characters: ['narrator'], scenarios: ['ads'], languages: ['id-id'], isCloned: false }),
    voice({ id: 'b', name: 'Jada', gender: 'female', ages: ['adult'], characters: ['chef'], scenarios: ['food'], languages: ['en-us'], isCloned: false }),
    voice({ id: 'c', name: 'Brand Voice', gender: 'female', ages: ['adult'], characters: ['chef'], scenarios: ['food'], languages: [], isCloned: true }),
  ]
  const f = (over: Partial<VoiceFilter> = {}): VoiceFilter => ({ ...EMPTY_VOICE_FILTER, ...over })

  assert.deepEqual(filterVoices(list, f()).map((v) => v.id), ['a', 'b'])
  assert.deepEqual(filterVoices(list, f({ scope: 'mine' })).map((v) => v.id), ['c'])
  assert.deepEqual(filterVoices(list, f({ query: 'chef' })).map((v) => v.id), ['b'])
  assert.deepEqual(filterVoices(list, f({ gender: 'male' })).map((v) => v.id), ['a'])
  assert.deepEqual(filterVoices(list, f({ age: 'adult' })).map((v) => v.id), ['b'])
  assert.deepEqual(filterVoices(list, f({ character: 'chef' })).map((v) => v.id), ['b'])
  assert.deepEqual(filterVoices(list, f({ scenario: 'food' })).map((v) => v.id), ['b'])
  assert.deepEqual(filterVoices(list, f({ language: 'id-id' })).map((v) => v.id), ['a'])
  // voice tanpa metadata bahasa tidak disembunyikan filter bahasa
  assert.deepEqual(filterVoices(list, f({ scope: 'mine', language: 'id-id' })).map((v) => v.id), ['c'])
})

test('facets dari upstream dipakai, fallback dihitung dari daftar voice', () => {
  const list = [
    voice({ id: 'a', name: 'A', gender: 'male', ages: ['young'], characters: ['narrator'], scenarios: ['ads'] }),
    voice({ id: 'b', name: 'B', gender: 'female', ages: ['adult'], characters: ['chef'], scenarios: ['food'] }),
  ]
  assert.deepEqual(voiceFacets(list, null), {
    genders: ['female', 'male'],
    ages: ['adult', 'young'],
    characters: ['chef', 'narrator'],
    scenarios: ['ads', 'food'],
  })
  assert.deepEqual(voiceFacets(list, { genders: ['custom'] }).genders, ['custom'])
})

test('payload TTS mengirim model + lima pengaturan ekspresi (kontrak live)', () => {
  const p = buildVoicePayload({
    text: 'Halo',
    speakerId: 'v1',
    languageCode: '',
    model: '',
    settings: DEFAULT_VOICE_SETTINGS,
  })
  assert.deepEqual(p, {
    text: 'Halo',
    speakerId: 'v1',
    languageCode: 'id-id',
    model: 'eleven_v4',
    style: 0.35,
    stability: 0.5,
    similarityBoost: 0.75,
    speed: 1,
    pitch: 0,
  })
})
