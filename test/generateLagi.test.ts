import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('Image to Video: Generate Lagi = form baru, bukan generate ulang form sama', () => {
  const page = baca('src/pages/ImageToVideo.tsx')
  assert.match(page, /const generateLagiFormBaru = \(\) => \{/)
  assert.match(page, /setPrompt\(''\)/)
  assert.match(page, /setImgFile\(null\); setImgUrl\(null\)/)
  assert.match(page, /pasangNbLampiran\(\{ files: \[\], urls: \[\] \}\)/)
  assert.match(page, /setMullerImages\(\[\]\)/)
  // 7 panel provider memakai reset; tidak ada tombol Generate Lagi yang
  // langsung memanggil handleGenerate (form sama) lagi.
  assert.equal((page.match(/onClick=\{generateLagiFormBaru\}/g) || []).length, 7)
  assert.doesNotMatch(page, /onClick=\{handleGenerate\}>\s*\n\s*<Rocket[^>]*\/> Generate Lagi/)
  // Hasil sebelumnya tidak dihapus dari galeri/riwayat.
  assert.doesNotMatch(page, /generateLagiFormBaru[\s\S]{0,900}setResults\(\[\]\)/)
})

test('Motion Control: Generate Lagi mengosongkan prompt + slot', () => {
  const page = baca('src/pages/Motion.tsx')
  assert.match(page, /const generateLagiFormBaru = \(\) => \{/)
  assert.match(page, /setSlots\(\[createSlot\(\)\]\)/)
  assert.equal((page.match(/onClick=\{generateLagiFormBaru\}/g) || []).length, 1)
})

test('Product Showcase + Animation Generator + Animasi + LipSync punya Generate Lagi di hasil', () => {
  for (const rel of [
    'src/pages/ProductShowcasePage.tsx',
    'src/pages/AnimationGeneratorPage.tsx',
    'src/pages/HealthAnimPage.tsx',
    'src/pages/LipSync.tsx',
  ]) {
    const page = baca(rel)
    assert.match(page, /const generateLagiFormBaru = \(\) => \{/, rel)
    assert.match(page, /onClick=\{generateLagiFormBaru\}[^>]*>[\s\S]{0,120}Generate Lagi/, rel)
    assert.match(page, /window\.scrollTo\(\{ top: 0/, rel)
  }
  assert.match(baca('src/pages/ProductShowcasePage.tsx'), /pilihFoto\(null\)/)
  assert.match(baca('src/pages/AnimationGeneratorPage.tsx'), /setPrompt\(''\)/)
  assert.match(baca('src/pages/HealthAnimPage.tsx'), /setOmniNarasi\(''\)/)
  assert.match(baca('src/pages/LipSync.tsx'), /setFoto\(null\); setAudio\(null\)/)
})

test('Generate Lagi tidak hilang sendiri sesudah berhasil', () => {
  const page = baca('src/pages/ImageToVideo.tsx')
  // Akar masalah: panel status auto-hide 3 detik di finally, tombol ada
  // di dalam panel itu. Sekarang auto-hide hanya bila gagal.
  assert.match(page, /if \(!successRef\.current\) \{\s*\n\s*setTimeout\(\(\) => \{[\s\S]{0,300}show: false/)
  assert.match(page, /setTampilGenerateLagi\(true\)/)
  assert.equal((page.match(/tampilGenerateLagi && results\.length > 0/g) || []).length, 7)
  // Hanya hilang saat user menekan Generate Lagi / mulai generate baru.
  assert.equal((page.match(/setTampilGenerateLagi\(false\)/g) || []).length, 2)
  // Menu lain: tombol terikat hasil persisten, tanpa timer auto-hide hasil.
  for (const rel of ['src/pages/ProductShowcasePage.tsx', 'src/pages/AnimationGeneratorPage.tsx', 'src/pages/LipSync.tsx']) {
    assert.doesNotMatch(baca(rel), /setTimeout\([^)]*setHasil\(null\)|setTimeout\([^)]*setTask\(null\)/, rel)
  }
})
