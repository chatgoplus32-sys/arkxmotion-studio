/**
 * SEGEL fase-2 audit UI: Dashboard berorientasi tugas — Quick Generate di
 * atas, baris statistik di bawah grid utama, dan panel teknis (grafik +
 * status provider) di balik "Detail Penggunaan" yang default tertutup.
 * Halaman buat-video menampilkan banner langkah berbahasa awam.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('dashboard: detail penggunaan collapsible & statistik di bawah grid utama', () => {
  const s = baca('../src/pages/Dashboard.tsx')
  assert.ok(s.includes('Detail Penggunaan'), 'toggle Detail Penggunaan harus ada')
  assert.ok(s.includes('useState(false)') && s.includes('detailOpen'), 'detail default tertutup')
  const iQuick = s.indexOf('Quick Generate')
  const iStatsRow = s.indexOf('Kredit Terpakai')
  const iDetail = s.indexOf('Detail Penggunaan')
  assert.ok(iQuick > -1 && iStatsRow > iQuick, 'baris statistik sesudah Quick Generate')
  assert.ok(iDetail > iQuick, 'Detail Penggunaan sesudah Quick Generate')
  assert.ok(!s.includes("{h?.latencyMs ?? '—'}ms"), 'latensi ms teknis tidak lagi tampil ke member')
  assert.ok(s.includes("label: 'Shorts Studio'"), 'Quick Generate memuat Shorts Studio')
  assert.ok(s.includes("label: 'Auto Content'"), 'Quick Generate memuat Auto Content')
})

test('motion & image-to-video: banner langkah awam', () => {
  assert.ok(baca('../src/pages/Motion.tsx').includes('Cara pakai Motion Control'), 'banner langkah Motion ada')
  assert.ok(baca('../src/pages/ImageToVideo.tsx').includes('Cara pakai Image to Video'), 'banner langkah ImageToVideo ada')
})
