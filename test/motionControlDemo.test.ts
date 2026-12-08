import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEMO = readFileSync(path.join(ROOT, 'src/components/landing/MotionControlDemo.tsx'), 'utf8')

/**
 * Sisa temuan mobile audit 2026-12-05: video demo Motion Control dilaporkan
 * "Tidak dapat memutar media" di struktur halaman. Akar penyebab yang
 * terverifikasi dari kode + serving: file-nya ada dan valid (H.264, faststart,
 * 200 video/mp4 dari produksi), tapi <video> berawal TANPA src (lazy saat
 * masuk viewport) dan preload="none" sehingga browser tidak pernah mengunduh
 * apa pun sampai play() dipanggil — di status belum termuat itu browser
 * melaporkannya sebagai tidak dapat diputar. Guard source-level supaya
 * perbaikan tidak hilang diam-diam. Tidak ada browser di sini — verifikasi
 * visual tetap tugas James setelah deploy.
 */

test('video demo: preload metadata supaya keluar dari status belum termuat', () => {
  assert.ok(DEMO.includes('preload="metadata"'), 'preload video harus "metadata"')
  assert.ok(!DEMO.includes('preload="none"'), 'preload="none" masih ada')
})

test('video demo: load() eksplisit saat src dipasang', () => {
  assert.ok(DEMO.includes('videoRef.current?.load()'), 'load() eksplisit tidak ditemukan')
})

test('video demo: punya aria-label supaya struktur halaman tidak menampilkan teks error browser', () => {
  assert.ok(DEMO.includes('aria-label="Video demo hasil Motion Control'), 'aria-label video tidak ditemukan')
})

test('video demo: kegagalan dimuat ditangani jujur, bukan kotak hitam', () => {
  assert.ok(DEMO.includes('videoFailed'), 'state videoFailed tidak ditemukan')
  assert.ok(DEMO.includes('onError={() => setVideoFailed(true)}'), 'onError video tidak ditemukan')
  assert.ok(DEMO.includes('canCompare'), 'gerbang compare canCompare tidak ditemukan')
  assert.ok(DEMO.includes('Video demo tidak dapat dimuat'), 'pesan jujur saat video gagal tidak ditemukan')
})

test('video demo: slider Before/After hanya aktif kalau video bisa diputar', () => {
  assert.ok(DEMO.includes('clipPath: canCompare'), 'clip gambar tidak digerbang canCompare')
  assert.ok(DEMO.includes('{canCompare && ('), 'overlay Before/After tidak digerbang canCompare')
})

test('video demo: aset benar-benar ada di repo dan path-nya cocok', () => {
  const mp4 = path.join(ROOT, 'public/demo/motion-after.mp4')
  assert.ok(existsSync(mp4), 'public/demo/motion-after.mp4 tidak ada')
  assert.ok(statSync(mp4).size > 100_000, 'motion-after.mp4 terlalu kecil — bukan video sungguhan')
  assert.ok(DEMO.includes("'/demo/motion-after.mp4'"), 'path video tidak menunjuk /demo/motion-after.mp4')
  assert.ok(existsSync(path.join(ROOT, 'public/demo/motion-before.webp')), 'poster motion-before.webp tidak ada')
})
