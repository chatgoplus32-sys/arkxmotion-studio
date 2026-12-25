// ─── Regresi P1-3 audit animasi: /generate/video-upscaler wajib login ─────
// Halaman RunningHub disembunyikan dari menu karena provider KOID, tapi
// route-nya tetap hidup. Yang dipastikan tes ini HANYA bagian amannya:
// route video-upscaler berada di dalam subtree <ProtectedRoute> (shell `/*`),
// jadi tanpa login member tidak bisa membukanya lewat URL langsung.
//
// Keputusan produk sekarang: video-upscaler fitur Pro (ProRoute di
// App.tsx, sama seperti halaman generate lain) — test ini memastikan
// gerbang login + Pro itu tidak hilang diam-diam.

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

test('route video-upscaler dibungkus ProRoute (fitur Pro)', () => {
  const baris = app.split('\n').find((b) => b.includes('path="/generate/video-upscaler"'))
  assert.ok(baris, 'route video-upscaler tidak ditemukan di App.tsx')
  assert.ok(baris.includes('<ProRoute><VideoUpscalerPage /></ProRoute>'), 'route video-upscaler harus ProRoute')
})
