// Kontrak Product Showcase -> route Animasi: halaman mengirim 1 scene
// (15 dtk) / 2 scene (30 dtk) mode 'showcase', voice mati = voiceover
// kosong. Dulu route hanya menerima 3/4/6 + voiceover wajib sehingga
// fitur mati total. Mode animasi biasa tetap 3/4/6.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-product-showcase-route.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'uji-showcase-route'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
const animasiRoutes = (await import('../server/routes/animasi.js')).default

const ADMIN_ID = 41
const token = jwt.sign({ id: ADMIN_ID, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)
const app = express()
app.use(express.json({ limit: '50mb' }))
app.use('/api/animasi', animasiRoutes)
let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, 'admin@test.local', 'x', 'Admin', 'admin', 1, 'pro')",
  ).run(ADMIN_ID)
})
after(async () => {
  await new Promise((resolve) => server.close(resolve))
  // db tidak ditutup: tick worker batch uji masih bisa jalan sesudahnya.
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})
beforeEach(() => {
  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
})

async function post(body: unknown) {
  const res = await fetch(`${base}/api/animasi/batches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, data: await res.json().catch(() => null) as any }
}

const scene = (i: number, voiceover = 'Kenalin produk ini, kualitasnya premium!') => ({
  scene: i + 1, role: 'Showcase', voiceover, video_prompt: `Orbit produk ${i + 1}`,
})
const payloadShowcase = (jumlah: number, voiceOn = true) => ({
  mode: 'showcase',
  scenes: Array.from({ length: jumlah }, (_, i) => scene(i, voiceOn ? undefined : '')),
  aspectRatio: '9:16',
  model: 'omni_flash',
  useFixedVoice: voiceOn,
  voice: voiceOn ? 'Achird' : '',
  subtitle: voiceOn,
  musicUrl: 'https://cdn.test/musik.mp3',
  karakterUrl: 'https://cdn.test/produk.png',
  duration: 15,
})

test('showcase 1 scene (15 detik) diterima, mode tersimpan', async () => {
  const hasil = await post(payloadShowcase(1))
  assert.equal(hasil.status, 201, JSON.stringify(hasil.data))
  assert.equal(hasil.data.batch.input.mode, 'showcase')
  assert.equal(hasil.data.batch.scenes.length, 1)
})

test('showcase 2 scene (30 detik) diterima', async () => {
  const hasil = await post(payloadShowcase(2))
  assert.equal(hasil.status, 201, JSON.stringify(hasil.data))
  assert.equal(hasil.data.batch.scenes.length, 2)
})

test('showcase voice mati: voiceover kosong diterima, subtitle mati', async () => {
  const hasil = await post(payloadShowcase(1, false))
  assert.equal(hasil.status, 201, JSON.stringify(hasil.data))
  assert.equal(hasil.data.batch.input.useFixedVoice, false)
  assert.equal(hasil.data.batch.input.subtitle, false)
  assert.equal(hasil.data.batch.input.scenes[0].voiceover, '')
})

test('showcase voice nyala tapi voiceover kosong tetap ditolak', async () => {
  const payload = payloadShowcase(1)
  payload.scenes[0].voiceover = ''
  const hasil = await post(payload)
  assert.equal(hasil.status, 400, JSON.stringify(hasil.data))
})

test('mode animasi biasa 1 scene tetap ditolak; showcase 3 scene ditolak', async () => {
  const animasi = await post({ duration: 15, scenes: [scene(0)] })
  assert.equal(animasi.status, 400, JSON.stringify(animasi.data))
  const showcase3 = await post(payloadShowcase(3))
  assert.equal(showcase3.status, 400, JSON.stringify(showcase3.data))
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM animasi_batch').get().c, 0)
})

test('merged_url showcase 1 scene tampil (musik terpasang di gabungan)', async () => {
  const info = db.prepare(
    "INSERT INTO animasi_batch (user_id, input_json, status, merged_url) VALUES (?, ?, 'done', 'https://cdn.test/merged.mp4')",
  ).run(ADMIN_ID, JSON.stringify({ mode: 'showcase', scenes: [scene(0)], musicUrl: 'https://cdn.test/musik.mp3' }))
  const id = Number(info.lastInsertRowid)
  db.prepare(
    "INSERT INTO animasi_batch_scene (batch_id, idx, status, final_url, watermark_bersih, watermark_skor_pada) VALUES (?, 0, 'done', 'https://cdn.test/scene.mp4', 1, '2027-01-02')",
  ).run(id)
  const res = await fetch(`${base}/api/animasi/batches/${id}`, { headers: { Authorization: `Bearer ${token}` } })
  const data: any = await res.json().catch(() => null)
  assert.equal(res.status, 200, JSON.stringify(data))
  assert.equal(data.batch.merged_url, 'https://cdn.test/merged.mp4')
})

test('overlay promo server: ASS badge+harga coret+promo+CTA, sanitasi teks jahat', async () => {
  const { buatAssOverlayPromoShowcase, normalisasiOverlayPromoShowcase } = await import('../server/lib/ffmpegServer.ts')
  const overlay = normalisasiOverlayPromoShowcase({
    hargaCoret: 'Rp299rb', hargaPromo: 'Rp149rb', diskonPersen: 50,
    badgeDiskon: '-50%', cta: 'Klik keranjang kuningnya sekarang!',
    teks: ['DISKON 50%'],
  })
  assert.ok(overlay)
  const ass = buatAssOverlayPromoShowcase(overlay!, '9:16', 15)
  assert.ok(ass.includes('BadgeDiskon') && ass.includes('-50%'), 'badge diskon')
  assert.ok(ass.includes('HargaCoret') && ass.includes('Rp299rb'), 'harga coret')
  assert.ok(ass.includes('HargaPromo') && ass.includes('Rp149rb'), 'harga promo')
  assert.ok(ass.includes('CtaPromo') && ass.includes('keranjang kuning'), 'CTA')
  // Teks jahat: tag ASS, newline, kontrol, kepanjangan.
  const jahat = normalisasiOverlayPromoShowcase({
    hargaCoret: '{\\pos(0,0)}Rp999rb\nBarisBaru',
    hargaPromo: 'Rp1rb' + 'x'.repeat(200),
    diskonPersen: 9999,
    badgeDiskon: '{\\an8}-99%',
    cta: 'Klik {\\c&HFF&}sekarang\\Nsekarang',
    teks: ['a'.repeat(500)],
  })
  assert.ok(jahat)
  assert.equal(jahat!.diskonPersen, 99)
  assert.ok(!/[{}<>\\]/.test(jahat!.hargaCoret + jahat!.badgeDiskon + jahat!.cta), 'tag ASS dibuang')
  assert.ok(jahat!.hargaPromo.length <= 24 && jahat!.cta.length <= 80, 'panjang dibatasi')
  const assJahat = buatAssOverlayPromoShowcase(jahat!, '9:16', 15)
  assert.ok(!assJahat.includes('\\pos(0,0)') && !assJahat.includes('\\an8'), 'tidak ada injeksi ASS dari teks user')
  assert.equal(normalisasiOverlayPromoShowcase(null), null)
  assert.equal(normalisasiOverlayPromoShowcase({}), null, 'overlay kosong = null, batch jalan tanpa overlay')
})
