// ─── Penyaji objek R2 lewat server sendiri ──────────────────────────────────
//
// Panel storage owner hanya memberi kredensial S3 (tanpa opsi Public Access),
// jadi hasil generate di R2 harus bisa diputar dari domain aplikasi:
//  1. URL media R2 memakai proxy kita saat tidak ada URL publik bucket.
//  2. Key objek divalidasi (tidak boleh path traversal / folder internal).
//  3. Tanpa kredensial R2, route menjawab 404 jujur (bukan 500 / crash).
//  4. Route membaca GetObject dengan Range agar video bisa di-stream.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'

process.env.APP_URL = 'https://app.uji.test'
// '' bukan delete: dotenv tidak menimpa variabel terisi, jadi .env produksi
// tidak bocor masuk bila ada modul yang memuat dotenv belakangan.
process.env.R2_PUBLIC_URL = ''
process.env.R2_ACCOUNT_ID = ''
process.env.R2_ACCESS_KEY_ID = ''
process.env.R2_SECRET_ACCESS_KEY = ''
process.env.R2_BUCKET_NAME = ''

const { r2ObjectUrl, R2_OBJECT_BASE } = await import('../server/lib/mediaStorage.ts')
const { default: publicR2ObjectRoutes, validR2ObjectKey } = await import('../server/routes/publicR2Object.ts')

test('tanpa URL publik bucket, media R2 memakai proxy aplikasi sendiri', () => {
  assert.equal(R2_OBJECT_BASE, '/api/public/r2-object')
  assert.equal(
    r2ObjectUrl('videos/2026/abc.mp4'),
    'https://app.uji.test/api/public/r2-object/videos/2026/abc.mp4',
  )
})

test('key objek valid diterima, traversal & folder internal ditolak', () => {
  assert.equal(validR2ObjectKey('videos/2026/a.mp4'), 'videos/2026/a.mp4')
  assert.equal(validR2ObjectKey('/videos/a.mp4'), 'videos/a.mp4')
  for (const buruk of ['', '..%2Fetc/passwd', 'videos/../rahasia', '_verify/x.txt', 'video\\a.mp4', ' spasi a.mp4', 'a'.repeat(600)]) {
    assert.equal(validR2ObjectKey(buruk), null, `harus ditolak: ${buruk.slice(0, 30)}`)
  }
})

test('route: key tak valid 400; kredensial R2 kosong 404 jujur', async () => {
  const app = express()
  app.use(R2_OBJECT_BASE, publicR2ObjectRoutes)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((r) => server.once('listening', () => r()))
  const base = `http://127.0.0.1:${(server.address() as any).port}`
  try {
    const invalid = await fetch(`${base}${R2_OBJECT_BASE}/..%2Fetc%2Fpasswd`)
    assert.equal(invalid.status, 400)
    const tanpaR2 = await fetch(`${base}${R2_OBJECT_BASE}/videos/abc.mp4`)
    assert.equal(tanpaR2.status, 404)
    assert.match(String((await tanpaR2.json() as any).error), /belum dikonfigurasi/i)
  } finally {
    server.close()
    ;(server as any).closeAllConnections?.()
  }
})

test('segel sumber: GetObject + Range + pipeline, storeMedia memakai r2ObjectUrl', () => {
  const route = readFileSync(new URL('../server/routes/publicR2Object.ts', import.meta.url), 'utf8')
  assert.match(route, /GetObjectCommand/)
  assert.match(route, /Range: range/)
  assert.match(route, /pipeline\(obj\.Body/)
  const storage = readFileSync(new URL('../server/lib/mediaStorage.ts', import.meta.url), 'utf8')
  assert.match(storage, /cdnUrl: r2ObjectUrl\(key\)/)
  assert.doesNotMatch(
    storage,
    /\$\{R2_BUCKET_NAME\}\.\$\{R2_ACCOUNT_ID\}\.r2\.dev/,
    'tidak ada lagi fallback URL r2.dev yang bisa mati tanpa Public Access',
  )
  const index = readFileSync(new URL('../server/index.ts', import.meta.url), 'utf8')
  assert.match(index, /app\.use\(R2_OBJECT_BASE, publicR2ObjectRoutes\)/)
})
