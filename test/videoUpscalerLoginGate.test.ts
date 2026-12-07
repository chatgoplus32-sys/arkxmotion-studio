// ─── Regresi P1-3 audit animasi: /generate/video-upscaler wajib login ─────
// Halaman RunningHub disembunyikan dari menu karena provider KOID, tapi
// route-nya tetap hidup. Yang dipastikan tes ini HANYA bagian amannya:
// route video-upscaler berada di dalam subtree <ProtectedRoute> (shell `/*`),
// jadi tanpa login member tidak bisa membukanya lewat URL langsung.
//
// Yang SENGAJA tidak diputuskan di sini: mematikan relay RunningHub,
// mengembalikan 3 halaman ke menu, dan membungkus upscaler dengan ProRoute —
// ketiganya keputusan produk yang butuh cek live pool RunningHub.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8')

test('/generate/video-upscaler berada di dalam subtree <ProtectedRoute>', () => {
  const idxProtectedBuka = app.indexOf('<ProtectedRoute>')
  const idxProtectedTutup = app.indexOf('</ProtectedRoute>')
  const idxUpscaler = app.indexOf('path="/generate/video-upscaler"')
  assert.ok(idxProtectedBuka !== -1, 'ProtectedRoute tidak ditemukan di App.tsx')
  assert.ok(idxProtectedTutup !== -1, 'penutup ProtectedRoute tidak ditemukan di App.tsx')
  assert.ok(idxUpscaler !== -1, 'route video-upscaler tidak ditemukan di App.tsx')
  assert.ok(
    idxProtectedBuka < idxUpscaler && idxUpscaler < idxProtectedTutup,
    'route video-upscaler harus berada di antara <ProtectedRoute> dan </ProtectedRoute>',
  )
})

test('route video-upscaler TIDAK dibungkus ProRoute (keputusan produk, bukan di PR ini)', () => {
  const baris = app.split('\n').find((b) => b.includes('path="/generate/video-upscaler"'))
  assert.ok(baris, 'route video-upscaler tidak ditemukan di App.tsx')
  assert.ok(!baris.includes('ProRoute'), 'route video-upscaler tidak boleh diam-diam jadi ProRoute di PR ini')
})
