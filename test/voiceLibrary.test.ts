import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CLONE_LIMITS,
  ELEVENLABS_MODEL_LABELS,
  EMPTY_FACET_FILTER,
  VOICE_LIBRARY_PAGE,
  VOICE_LIBRARY_TABS,
  VOICE_PROVIDERS,
  buildAdvancedParams,
  designPresetToVoice,
  filterVoiceLibrary,
  filterVoiceLibraryFacets,
  voiceFacetOptions,
  hasExpressionChip,
  insertScriptTag,
  isDeletableCloneVoice,
  parseDesignPresets,
  removeDesignPreset,
  searchVoiceLanguages,
  toggleExpressionChip,
  upsertDesignPreset,
  voiceKindLabel,
  voiceLanguagesLabel,
  voiceSampleUrl,
  type DesignPreset,
  type LibraryVoice,
} from '../src/lib/voiceLibrary.js'

const voices: LibraryVoice[] = [
  { id: 'demo0001', name: 'Demo Voice', kind: 'demo', language: 'English', languages: [], sampleUrl: undefined },
  { id: 'c1', name: 'Suara Brand', kind: 'clone', isCloned: true, gender: 'female', language: 'Indonesian', sampleUrl: 'https://cdn.example/c1.wav' },
  { id: 'c2', name: 'Narator Pria', isCloned: true, gender: 'male', instruct: 'male, low pitch' },
  { id: 'd1', name: 'Desain Upstream', kind: 'designed', instruct: 'female, whisper' },
  { id: 'design:x1', name: 'Preset Ceria', kind: 'design-local', instruct: 'female, young adult, high pitch' },
]

test('filter library: tab Semua/Clone/Desain', () => {
  assert.deepEqual(filterVoiceLibrary(voices, 'all', '').map((v) => v.id),
    ['demo0001', 'c1', 'c2', 'd1', 'design:x1'])
  assert.deepEqual(filterVoiceLibrary(voices, 'clone', '').map((v) => v.id), ['c1', 'c2'])
  assert.deepEqual(filterVoiceLibrary(voices, 'design', '').map((v) => v.id), ['d1', 'design:x1'])
})

test('filter library: pencarian nama, sifat, bahasa, badge', () => {
  assert.deepEqual(filterVoiceLibrary(voices, 'all', 'brand').map((v) => v.id), ['c1'])
  assert.deepEqual(filterVoiceLibrary(voices, 'all', 'female whisper').map((v) => v.id), ['d1'])
  assert.deepEqual(filterVoiceLibrary(voices, 'all', 'indonesian').map((v) => v.id), ['c1'])
  assert.deepEqual(filterVoiceLibrary(voices, 'clone', 'desain').map((v) => v.id), [])
  assert.equal(voiceKindLabel(voices[0]), 'Demo')
  assert.equal(voiceKindLabel(voices[1]), 'Clone')
  assert.equal(voiceKindLabel(voices[4]), 'Desain lokal')
})

test('preview & bahasa: sample_url null jujur, languages [] = semua bahasa', () => {
  assert.equal(voiceSampleUrl(voices[0]), null)
  assert.equal(voiceSampleUrl(voices[1]), 'https://cdn.example/c1.wav')
  assert.equal(voiceLanguagesLabel({ id: 'x', name: 'X', languages: [] }), 'Semua bahasa')
  assert.equal(voiceLanguagesLabel(voices[1]), 'Indonesian')
})

test('hapus hanya suara clone, bukan demo/desain/library', () => {
  assert.equal(isDeletableCloneVoice(voices[0]), false)
  assert.equal(isDeletableCloneVoice(voices[1]), true)
  assert.equal(isDeletableCloneVoice(voices[2]), true)
  assert.equal(isDeletableCloneVoice(voices[3]), false)
  assert.equal(isDeletableCloneVoice(voices[4]), false)
  assert.equal(isDeletableCloneVoice({ id: 's1', name: 'Stok' }), false)
})

test('chip ekspresi: toggle, grup saling menggantikan, teks bebas utuh', () => {
  let instruct = toggleExpressionChip('', 'female')
  assert.equal(instruct, 'female')
  instruct = toggleExpressionChip(instruct, 'young adult')
  instruct = toggleExpressionChip(instruct, 'high pitch')
  assert.equal(instruct, 'female, young adult, high pitch')
  // Grup gender: male menggantikan female
  instruct = toggleExpressionChip(instruct, 'male')
  assert.equal(instruct, 'young adult, high pitch, male')
  // Grup pitch: low pitch menggantikan high pitch
  instruct = toggleExpressionChip(instruct, 'low pitch')
  assert.equal(instruct, 'young adult, male, low pitch')
  // Toggle off
  instruct = toggleExpressionChip(instruct, 'young adult')
  assert.equal(instruct, 'male, low pitch')
  assert.equal(hasExpressionChip(instruct, 'male'), true)
  assert.equal(hasExpressionChip(instruct, 'whisper'), false)
  // Teks bebas pengguna tidak dibuang
  assert.equal(toggleExpressionChip('cheerful narrator', 'whisper'), 'cheerful narrator, whisper')
  assert.equal(toggleExpressionChip('elderly, warm', 'young adult'), 'warm, young adult')
})

test('tag skrip disisipkan di kursor dengan spasi seperlunya', () => {
  assert.deepEqual(insertScriptTag('Halo dunia', '[laughter]'),
    { text: 'Halo dunia [laughter] ', cursor: 22 })
  assert.deepEqual(insertScriptTag('Halo dunia', '[pause 500ms]', 4),
    { text: 'Halo [pause 500ms] dunia', cursor: 18 })
  assert.equal(insertScriptTag('', '[sigh]').text, '[sigh] ')
})

test('bahasa searchable: nama bahasa API, default Indonesian tersedia', () => {
  assert.ok(searchVoiceLanguages('').length >= 80)
  assert.deepEqual(searchVoiceLanguages('jepang').map((l) => l.value), ['japanese'])
  assert.deepEqual(searchVoiceLanguages('indo').map((l) => l.value), ['indonesian'])
  assert.deepEqual(searchVoiceLanguages('xyz-tidak-ada'), [])
  // Value selalu nama bahasa, bukan kode
  for (const l of searchVoiceLanguages('')) assert.match(l.value, /^[a-z ]+$/)
})

test('parameter lanjutan divalidasi ke rentang dokumentasi', () => {
  assert.deepEqual(buildAdvancedParams({}), { guidanceScale: 2, numStep: 32, tShift: 0.1 })
  assert.deepEqual(
    buildAdvancedParams({ guidanceScale: 99, numStep: 1000, tShift: -1, seed: '42', duration: '12.5' }),
    { guidanceScale: 4, numStep: 64, tShift: 0, seed: 42, duration: 12.5 },
  )
  assert.deepEqual(
    buildAdvancedParams({ guidanceScale: 0, numStep: 1, tShift: 2, seed: '', duration: '' }),
    { guidanceScale: 0.5, numStep: 8, tShift: 1 },
  )
  // Seed/duration tidak sah tidak dikirim
  const hasil = buildAdvancedParams({ seed: 'abc', duration: -3 })
  assert.equal('seed' in hasil, false)
  assert.equal('duration' in hasil, false)
})

test('preset desain lokal: parse, upsert, hapus, jadi kartu library', () => {
  const preset: DesignPreset = {
    id: 'x1', name: 'Preset Ceria', instruct: 'female, young adult',
    voiceId: 'demo0001', voiceName: 'Demo Voice', language: 'indonesian',
    effectPreset: 'warm', speed: 1.1, createdAt: '2026-12-22T00:00:00.000Z',
  }
  assert.deepEqual(parseDesignPresets(JSON.stringify([preset])), [preset])
  assert.deepEqual(parseDesignPresets('bukan json'), [])
  assert.deepEqual(parseDesignPresets(null), [])
  assert.deepEqual(parseDesignPresets(JSON.stringify([{ id: 'y' }])), [])

  const daftar = upsertDesignPreset([], preset)
  const diperbarui = upsertDesignPreset(daftar, { ...preset, name: 'Preset Baru' })
  assert.equal(diperbarui.length, 1)
  assert.equal(diperbarui[0].name, 'Preset Baru')
  assert.deepEqual(removeDesignPreset(diperbarui, 'x1'), [])

  const kartu = designPresetToVoice(preset)
  assert.equal(kartu.id, 'design:x1')
  assert.equal(kartu.kind, 'design-local')
  assert.match(kartu.description || '', /Demo Voice/)
})

test('provider ElevenLabs/Natural + label sub-model persis Nexabot terbaru', () => {
  assert.deepEqual(VOICE_PROVIDERS.map((p) => p.id), ['elevenlabs', 'natural'])
  assert.deepEqual(VOICE_PROVIDERS.map((p) => p.label), ['ElevenLabs', 'Natural TTS'])
  assert.deepEqual(Object.values(ELEVENLABS_MODEL_LABELS), [
    'v4 · paling ekspresif',
    'v3 · ekspresif & natural',
    'v2 · multilingual stabil',
    'turbo 2.5 · cepat & hemat',
    'turbo 2 · tercepat',
  ])
  assert.deepEqual(VOICE_LIBRARY_TABS.map((t) => t.label), ['Semua Suara', 'Suara Saya', 'Desain'])
  assert.equal(VOICE_LIBRARY_PAGE, 120)
  assert.deepEqual({ ...CLONE_LIMITS }, { maxBytes: 25 * 1024 * 1024, minSeconds: 5, maxSeconds: 20 })
})

test('filter facet library: gender/usia/karakter/skenario dari metadata', () => {
  const daftar: LibraryVoice[] = [
    { id: 'a', name: 'Marco', gender: 'male', ages: ['Young Adult'], characters: ['Natural'], scenarios: ['Narration'] },
    { id: 'b', name: 'Sari', gender: 'female', ages: ['Young Adult'], characters: ['Warm'], scenarios: ['Podcast'] },
    { id: 'c', name: 'Clone Saya', isCloned: true, gender: 'male', ages: ['Middle Aged'], characters: ['Deep'], scenarios: ['Narration'] },
  ]
  assert.deepEqual(voiceFacetOptions(daftar).gender, ['female', 'male'])
  assert.deepEqual(
    filterVoiceLibraryFacets(daftar, 'all', '', { ...EMPTY_FACET_FILTER, gender: 'male', scenario: 'Narration' }).map((v) => v.id),
    ['a', 'c'],
  )
  assert.deepEqual(
    filterVoiceLibraryFacets(daftar, 'clone', '', { ...EMPTY_FACET_FILTER, character: 'Deep' }).map((v) => v.id),
    ['c'],
  )
  assert.deepEqual(
    filterVoiceLibraryFacets(daftar, 'all', 'sari', { ...EMPTY_FACET_FILTER, age: 'Young Adult' }).map((v) => v.id),
    ['b'],
  )
})

test('halaman Voice Over: ritme 1-5, provider diteruskan, tanpa kontrol palsu ElevenLabs', () => {
  const page = readFileSync(new URL('../src/pages/VoiceOver.tsx', import.meta.url), 'utf8')
  const urutan = ['1 · Pilih Layanan Suara', '2 · Suara Terpilih', '3 · Model', '4 · Tulis Skrip', '5 · Periksa Biaya']
  let pos = -1
  for (const label of urutan) {
    const next = page.indexOf(label)
    assert.ok(next > pos, `${label} harus berurutan`)
    pos = next
  }
  assert.match(page, /provider: 'elevenlabs'/)
  assert.match(page, /provider: 'natural'/)
  assert.match(page, /Tampilkan \{Math\.min\(VOICE_LIBRARY_PAGE/)
  // Stability/similarity tidak ditampilkan sebagai kontrol ElevenLabs.
  assert.doesNotMatch(page, /Stability|Similarity|Speaker Boost/)
  const relay = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(relay, /providerVoice === 'elevenlabs'/)
  assert.match(relay, /\['cookie'\]/)
})
