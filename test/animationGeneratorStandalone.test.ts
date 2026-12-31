import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NAV_ITEMS, searchNav } from '../src/lib/navMenu.ts'

const baca = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const PAGE = baca('src/pages/AnimationGeneratorPage.tsx')
const HEALTH = baca('src/pages/HealthAnimPage.tsx')
const APP = baca('src/App.tsx')
const PALETTE = baca('src/components/layout/CommandPalette.tsx')
const META = baca('src/lib/routeMeta.ts')

test('menu/bar sendiri: Animation Generator di grup Buat Video, Pro, bisa dicari', () => {
  const item = NAV_ITEMS.find((i) => i.href === '/generate/animation-generator')
  assert.ok(item, 'menu Animation Generator tidak ada')
  assert.equal(item.label, 'Animation Generator')
  assert.equal(item.group, 'video')
  assert.equal(item.pro, true)
  assert.ok(searchNav('animation generator').some((i) => i.href === '/generate/animation-generator'))
  assert.ok(searchNav('voxel').some((i) => i.href === '/generate/animation-generator'))
})

test('route + palette + routeMeta Animation Generator Pro', () => {
  assert.ok(APP.includes('<Route path="/generate/animation-generator" element={<ProRoute><AnimationGeneratorPage /></ProRoute>} />'))
  assert.ok(PALETTE.includes("id: 'animation-generator'") && PALETTE.includes("route: '/generate/animation-generator'"))
  assert.ok(META.includes("'/generate/animation-generator': ['Animation Generator', 'Buat Video']"))
})

test('alur satu halaman NexaBot: prompt, gaya, durasi, voice, subtitle, musik, satu Generate', () => {
  for (const teks of ['Animation Prompt', 'Style · voxel 3D by default', 'Duration', 'Voice-over', 'Language', 'Subtitles · synced to the voice', 'Background music', 'Generate Animation'])
    assert.ok(PAGE.includes(teks), teks)
  assert.ok(PAGE.includes('MAKS_PROMPT_ANIMATION') && PAGE.includes('{prompt.length}/{MAKS_PROMPT_ANIMATION}'))
  assert.ok(PAGE.includes('disabled={berjalan || !prompt.trim()}'), 'Generate nonaktif saat prompt kosong')
  // Satu klik langsung: susun scene Gemini lalu POST batch di fungsi yang sama.
  const gen = PAGE.slice(PAGE.indexOf('const generate = async'))
  assert.ok(gen.indexOf('callGeminiRelay') < gen.indexOf("fetch('/api/animasi/batches'"), 'scene disusun sebelum batch dalam satu alur')
  assert.ok(!PAGE.includes('Buat Scene'), 'tidak ada langkah buat scene terpisah')
  assert.ok(PAGE.includes("aspectRatio: '16:9'") && PAGE.includes("model: 'omni_flash'"))
  assert.ok(PAGE.includes('DOWNLOAD') && PAGE.includes('DELETE ALL') && PAGE.includes('CANCEL'))
  assert.ok(PAGE.includes('/stop'), 'cancel memakai endpoint stop batch')
  assert.ok(PAGE.includes('audio ambient bawaan model'), 'musik tanpa file dijelaskan jujur')
})

test('mode dikeluarkan dari fitur Animasi, Dari Topik & Narasi Bebas utuh', () => {
  assert.ok(!HEALTH.includes('Animation Generator'), 'HealthAnimPage masih memuat Animation Generator')
  assert.ok(!HEALTH.includes("omniMode === 'animasi'"))
  assert.ok(HEALTH.includes('Dari Topik') && HEALTH.includes('Narasi Bebas'))
  assert.ok(HEALTH.includes("useState<'topik' | 'narasi'>('topik')"))
})
