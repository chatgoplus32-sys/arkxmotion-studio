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

test('disembunyikan sementara: menu + pencarian tidak menampilkan Animation Generator', () => {
  assert.ok(!NAV_ITEMS.some((i) => i.href === '/generate/animation-generator'), 'menu Animation Generator harus tersembunyi')
  assert.ok(!searchNav('animation generator').some((i) => i.href === '/generate/animation-generator'))
  assert.ok(!searchNav('voxel').some((i) => i.href === '/generate/animation-generator'))
})

test('route + palette digerbangi flag, routeMeta tetap untuk dimunculkan lagi', () => {
  assert.ok(APP.includes('ANIMATION_GENERATOR_ENABLED ? <ProRoute><AnimationGeneratorPage /></ProRoute> : <FeaturePausedPage'))
  assert.ok(APP.includes('Animation Generator sedang dinonaktifkan sementara'))
  assert.match(PALETTE, /ANIMATION_GENERATOR_ENABLED\s*\n?\s*\?/)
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
  assert.ok(PAGE.includes('aspectRatio: rasio') && PAGE.includes("model: 'omni_flash'"), 'rasio terpilih dipakai submit')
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


test('gabungan otomatis + resume hasil: antre merge, banner benar, kunci dipertahankan', () => {
  assert.ok(PAGE.includes('keadaanBatchAnimation(batch)'), 'keputusan banner dari helper murni')
  assert.ok(PAGE.includes("keadaan === 'antre-gabung'"), 'semua done tanpa merged_url mengantrekan gabungan')
  assert.ok(PAGE.includes('/api/animasi/batches/${batchId}/merge'), 'merge diantrekan ke server')
  assert.ok(PAGE.includes('Selesaikan Hasil'), 'tombol selesaikan hasil sebagai jalan keluar')
  // Kunci batch hanya dilepas DELETE ALL / batch hilang, bukan saat sukses:
  // hasil harus bertahan sesudah reload.
  assert.equal(PAGE.split('removeItem(KUNCI_BATCH)').length - 1, 2)
  assert.ok(PAGE.includes('batchId: data.batch.id, prompt: validasi.prompt, gaya, durasi, rasio'), 'meta resume termasuk rasio')
  const animasi = baca('server/routes/animasi.ts')
  const dracin = baca('server/routes/dracin.ts')
  for (const rute of [animasi, dracin]) {
    assert.ok(rute.includes('sceneLayak.length >= 2'), 'merged_url tampil untuk scene layak gabung')
    assert.ok(!rute.includes('sceneBersih'), 'gerbang bersih-exact lama sudah diganti')
    assert.ok(rute.includes('adaBelumBersih'), 'gerbang watermark belum bersih tetap ada')
  }
})

test('pure flow NexaBot + rasio: tanpa istilah scene ke user, 9:16/16:9 dipakai', () => {
  assert.ok(PAGE.includes('Aspect Ratio') && PAGE.includes('RASIO_ANIMATION'))
  assert.ok(PAGE.includes('terapkanRasioAnimation('), 'instruksi komposisi rasio masuk prompt video')
  assert.ok(PAGE.includes('Rasio frame: ${rasio}'), 'rasio masuk instruksi penyusunan')
  assert.ok(PAGE.includes("aspect-[9/16]"), 'hasil portrait tampil tegak')
  assert.ok(PAGE.includes('role="progressbar"'), 'progres persen, bukan panel per scene')
  for (const bocor of ['Scene {s.scene}', 'scene selesai', 'Gabungan {hasil.scenes}', 'Unduh MP4', 'scene gagal'])
    assert.ok(!PAGE.includes(bocor), `istilah Health Animasi bocor ke user: ${bocor}`)
  const lib = baca('src/lib/animationGenerator.ts')
  assert.ok(lib.includes("id: '16:9'") && lib.includes("id: '9:16'") && !lib.includes("id: '1:1'"), 'hanya rasio yang didukung pipeline')
})

test('samakan temuan NexaBot: placeholder, Enhance prompt, Add image karakter, tahap proses', () => {
  assert.ok(PAGE.includes('Describe your animation — scene, characters, action, camera…'), 'placeholder persis NexaBot')
  assert.ok(PAGE.includes('Enhance prompt') && PAGE.includes('enhancePrompt'), 'tombol Enhance prompt')
  assert.ok(PAGE.includes('tanpa potong saldo') && PAGE.includes('promptmu tetap dipakai apa adanya'), 'enhance gratis, gagal prompt tetap')
  assert.ok(PAGE.includes('Add image') && PAGE.includes('karakterUrl,') && !PAGE.includes("karakterUrl: ''"), 'Add image memakai karakterUrl pipeline')
  assert.ok(PAGE.includes('pastikanKarakterKonsisten'), 'karakter referensi konsisten')
  assert.ok(PAGE.includes("labelTahapAnimation('storyboard')") && PAGE.includes("labelTahapAnimation('generating'") && PAGE.includes("labelTahapAnimation('finishing')"), 'tahap proses NexaBot')
  assert.ok(PAGE.includes('promptHasil'), 'kartu hasil menampilkan prompt')
})
