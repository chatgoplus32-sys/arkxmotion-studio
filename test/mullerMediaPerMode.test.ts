/**
 * SEGEL media per model Muller: input gambar/video/audio mengikuti kemampuan
 * mode model terpilih, media tidak terbawa saat ganti mode, durasi video/audio
 * divalidasi terhadap batas katalog, dan payload hanya mengirim media yang
 * didukung mode itu.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('Image to Video: input per mode + validasi durasi + clamp payload', () => {
  const s = baca('../src/pages/ImageToVideo.tsx')
  // Input mengikuti mode: foto, video referensi, audio referensi
  for (const needle of ["mullerModeSpec.images.max > 0", "mullerModeSpec.video.required || mullerModeSpec.video.maxSeconds > 0", "mullerModeSpec.audio.required || mullerModeSpec.audio.maxSeconds > 0"]) {
    assert.ok(s.includes(needle), `input media per mode hilang: ${needle}`)
  }
  // Ganti mode: media mode lama dibuang/dibatasi
  assert.ok(s.includes('specBaru.images.max === 0 ? [] : prev.slice(0, specBaru.images.max)'), 'foto dibatasi saat ganti mode')
  assert.ok(s.includes('if (!specBaru.video.required && specBaru.video.maxSeconds === 0) setMullerVideo(null)'), 'video dibuang bila mode baru tidak mendukung')
  assert.ok(s.includes('if (!specBaru.audio.required && specBaru.audio.maxSeconds === 0) setMullerAudio(null)'), 'audio dibuang bila mode baru tidak mendukung')
  // Durasi divalidasi dari metadata file
  assert.ok(s.includes('deteksiDurasiMedia(f)'), 'durasi media dideteksi dari file')
  assert.ok(s.includes('melebihi batas mode ini'), 'video/audio terlalu panjang ditolak dengan pesan jelas')
  assert.ok(s.includes('terlalu pendek untuk mode ini'), 'video di bawah batas minimum ditolak')
  assert.ok(s.includes("setMullerDuration('')") && s.includes("setMullerResolution('')"), 'durasi/resolusi di-reset saat ganti model')
  // Payload hanya media yang didukung
  assert.ok(s.includes('mullerBody.images = mullerImageUrls.slice(0, mullerModeSpec.images.max)'), 'payload foto di-clamp')
  assert.ok(s.includes('if (mullerVideoUrl && (mullerModeSpec.video.required'), 'payload video dijaga mode')
  assert.ok(s.includes('if (mullerAudioUrl && (mullerModeSpec.audio.required'), 'payload audio dijaga mode')
})

test('Lip Sync: audio wajib/maks per mode dan reset saat ganti model', () => {
  const s = baca('../src/pages/LipSync.tsx')
  assert.ok(s.includes('modeMeta.audio.required') && s.includes('modeMeta?.audio.maxSeconds'), 'batas audio dari mode model')
  assert.ok(s.includes('setAudio(null)'), 'audio dikosongkan saat ganti model')
  assert.ok(s.includes('audioDetik'), 'durasi audio ditampilkan/diisi')
})

test('pilihan durasi selalu tampil bila katalog punya durasi (termasuk satu pilihan)', () => {
  const s = baca('../src/pages/ImageToVideo.tsx')
  assert.ok(s.includes('mullerModeOpts.durations.length > 0'), 'dropdown durasi muncul untuk >=1 pilihan')
  assert.ok(s.includes('Model ini memakai durasi tetap'), 'durasi tunggal dijelaskan, bukan disembunyikan')
  assert.ok(s.includes('(mullerMetaAll?.aspects.length ?? 0) > 0'), 'aspek rasio tampil bila ada')
})
