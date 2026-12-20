/**
 * SEGEL fase-3 audit UI: CTA berbahasa awam konsisten, error generate
 * memberi jalan keluar, judul seksi tanpa emoji, palette memuat route
 * SML & topup yang dulu yatim, ProgressBar bersama berlabel, dan
 * ImageToVideo pemilih model kartu ramah pemula + parameter teknis dalam "Pengaturan tambahan".
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('CTA & status berbahasa awam', () => {
  const motion = baca('../src/pages/Motion.tsx')
  assert.ok(motion.includes('Buat Semua Video'), 'CTA Motion awam')
  assert.ok(!motion.includes('Generate Semua'), 'CTA lama hilang')
  const itv = baca('../src/pages/ImageToVideo.tsx')
  assert.ok(!itv.includes("text: 'Processing...'"), 'status Processing hilang di ITV')
  assert.ok(itv.includes('Sedang membuat…'), 'status ITV berbahasa Indonesia')
  assert.ok(baca('../src/pages/ClipGenius.tsx').includes('Memproses…'), 'ClipGenius berbahasa Indonesia')
})

test('error & empty state memberi jalan keluar', () => {
  assert.ok(baca('../src/pages/Motion.tsx').includes('Video belum berhasil dibuat'), 'toast error Motion ramah')
  assert.ok(baca('../src/pages/ImageToVideo.tsx').includes('Video belum berhasil dibuat'), 'toast error ITV ramah')
  const motion = baca('../src/pages/Motion.tsx')
  assert.ok(motion.includes('Belum ada layanan yang bisa dipakai'), 'EmptyState Motion awam')
  assert.ok(motion.includes('Hubungkan Layanan AI'), 'EmptyState Motion punya CTA')
})

test('judul seksi tanpa emoji di AutoContent & ImageToVideo', () => {
  const ac = baca('../src/pages/AutoContent.tsx')
  assert.ok(ac.includes('"1. Pilih Template"'), 'penomoran AutoContent teks polos')
  assert.ok(!ac.includes('1️⃣'), 'emoji penomoran AutoContent hilang')
  const itv = baca('../src/pages/ImageToVideo.tsx')
  assert.ok(!itv.includes('title="🖼️'), 'emoji judul Media Input ITV hilang')
  assert.ok(!itv.includes('🚀 Konfirmasi'), 'emoji Konfirmasi ITV hilang')
})

test('palette memuat route yatim & label selaras sidebar', () => {
  const pal = baca('../src/components/layout/CommandPalette.tsx')
  for (const r of ['/generate/sml', '/topup/createpulse', '/topup/sml']) {
    assert.ok(pal.includes(`route: '${r}'`), `palette harus memuat ${r}`)
  }
  assert.ok(pal.includes("label: 'Hasil Saya'"), 'palette Hasil Saya')
  assert.ok(pal.includes("label: 'Pengaturan Akun'"), 'palette Pengaturan Akun')
})

test('ProgressBar bersama berlabel & ITV pengaturan tambahan', () => {
  assert.ok(baca('../src/components/ui/ProgressBar.tsx').includes('aria-label={label'), 'ProgressBar punya aria-label')
  const itv = baca('../src/pages/ImageToVideo.tsx')
  assert.ok(itv.includes('Pengaturan tambahan'), 'ITV punya Pengaturan tambahan')
  assert.ok(itv.includes('<ModelPicker'), 'ITV pemilih model kartu selalu terlihat')
  assert.ok(itv.includes('showAdvanced'), 'ITV state showAdvanced ada')
})

test('promosi AUTO Studio di dashboard + a11y & versi SW studio', () => {
  const dash = baca('../src/pages/Dashboard.tsx')
  assert.ok(dash.includes("navigate('/generate/video-edit')"), 'dashboard menautkan AUTO Studio')
  assert.ok(dash.includes('ARKX AUTO Studio'), 'label AUTO Studio di dashboard')
  const studio = baca('../public/studio/index.html')
  assert.ok(studio.includes('aria-label="Putar atau jeda pratinjau"'), 'btnPlay berlabel')
  assert.ok(studio.includes('aria-label="Kembali ke awal video"'), 'btnStart berlabel')
  assert.ok(baca('../public/studio/sw.js').includes("const VERSION = 'v5'"), 'SW studio versi mutakhir')
  assert.ok(baca('../public/studio/README.md').includes('bundle'), 'README provenance bundle ada')
})
