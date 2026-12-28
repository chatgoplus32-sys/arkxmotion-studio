// ─── Jalur Paket Premium: satu ritme 1–6 untuk kedua model ────────────────
// Keluhan Citra 2026-12-23: Seedance 2.5 Flash promptnya dobel (panel
// premium + prompt umum di bawah sama-sama tampil) dan urutan langkah
// membingungkan. Segel ini mengunci: langkah 1 model → 2 mode →
// 3 ukuran/durasi → 4 lampiran → 5 prompt (SATU kotak per model) →
// 6 ringkasan & generate, grid umum tersembunyi khusus Seedance Premium,
// dan jalur Biasa tidak berubah.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')

const idx = (needle: string) => {
  const i = src.indexOf(needle)
  assert.ok(i >= 0, `tidak ditemukan: ${needle}`)
  return i
}

test('Seedance 2.5 Flash Premium dihapus: tidak ada panel/kartu Seedance', () => {
  assert.doesNotMatch(src, /id="seedance-premium"/)
  assert.doesNotMatch(src, /Generate Seedance 2\.5 Flash/)
  assert.doesNotMatch(src, /premiumModel === 'seedance'/)
})

test('langkah premium 1–6 berurutan untuk ARKXVids 2.0 (ukuran sebelum lampiran & prompt)', () => {
  const model = idx('◆ 1 · Pilih Model Premium')
  const mode = src.indexOf('◆ 2 · Pilih mau buat apa', idx('id="arkxvids-premium"'))
  const ukuran = idx("◆ 3 · Atur ukuran${nvModeUi !== 'img' ? ' & durasi' : ''}")
  const lampiran = idx('◆ 4 · Lampirkan gambar/video')
  const prompt = idx("'◆ 5 · Tulis prompt'")
  const ringkasan = idx('◆ 6 · Periksa ringkasan &amp; buat')
  assert.ok(model < mode && mode < ukuran && ukuran < lampiran && lampiran < prompt && prompt < ringkasan)
})

test('ARKXVids: satu prompt di langkah 5, ukuran/durasi tidak lagi di bawah prompt', () => {
  const promptSection = idx("'◆ 5 · Tulis prompt'")
  const sesudahPrompt = src.slice(promptSection, idx('◆ 6 · Periksa ringkasan &amp; buat'))
  assert.doesNotMatch(sesudahPrompt, /Atur ukuran/)
  assert.doesNotMatch(sesudahPrompt, /ARKXVIDS_RATIOS\.map/)
})

test('prompt & pilihan terakhir dipertahankan saat ganti model premium', () => {
  assert.match(src, /premiumModelTerakhirRef/)
  const pilih = src.slice(idx('const pilihModelPremium'), idx('const handleArkxvidsMode'))
  assert.doesNotMatch(pilih, /setPrompt\(/)
  // Masuk jalur Premium memulihkan model premium terakhir, bukan selalu ARKXVids.
  assert.match(src, /const modelPremiumTerakhir = premiumModelTerakhirRef\.current/)
})

test('jalur Biasa tidak berubah: picker & prompt umum tetap ada di luar Premium', () => {
  assert.match(src, /'4 · Pilih Model, Tulis Prompt & Buat Video'/)
  assert.match(src, /\{!isPremiumJalur && \(\s*<ModelPicker/)
  // ARKXVids tetap dikeluarkan dari picker biasa.
  assert.match(src, /models\.filter\(\(m\) => !String\(m\.apiModel \|\| ''\)\.startsWith\('nexavids_'\)\)/)
})
