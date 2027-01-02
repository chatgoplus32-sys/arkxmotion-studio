// Item 2 Paket UX Member: riwayat lintas perangkat.
// - Batch Animasi tampil di Hasil Saya + resume dari daftar server,
//   tidak hanya localStorage perangkat yang sama.
// - Draft Dracin + character sheet berbayar tersimpan server per user.
// - Privasi ketat: hanya pemilik; user lain dan admin-bukan-pemilik
//   ditolak di endpoint ini, tanpa token 401.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const baca = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
const DB_PATH = path.join(os.tmpdir(), `arkxmotion-riwayat-lintas-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-riwayat-lintas-secret'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
// Tabel hapus Hasil Saya skema LAMA (tanpa animasi-server) + satu baris:
// migrasi lib harus mempertahankannya.
db.exec(`CREATE TABLE hasil_saya_dihapus (
  user_id INTEGER NOT NULL,
  sumber TEXT NOT NULL CHECK(sumber IN ('nexabot-server', 'dracin-server')),
  ref_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, sumber, ref_id)
)`)
const { tandaiHasilDihapus, daftarHasilDihapus } = await import('../server/lib/hasilSayaHapus.js')
const animasiRoutes = (await import('../server/routes/animasi.js')).default
const dracinRoutes = (await import('../server/routes/dracin.js')).default
const hasilRoutes = (await import('../server/routes/hasilSaya.js')).default
const { normalisasiDraftDracin, pilihDraftDracin, draftDracinKosong } =
  await import('../shared/dracinDraft.js')
const { petakanBatchAnimasiKeHasil, batchAnimasiUntukResume } =
  await import('../src/lib/animasiBatchHasil.js')

const PEMILIK = 41
const LAIN = 42
const ADMIN = 43
const tokenPemilik = jwt.sign({ id: PEMILIK, email: 'pemilik@test.local', role: 'user' }, JWT_SECRET)
const tokenLain = jwt.sign({ id: LAIN, email: 'lain@test.local', role: 'user' }, JWT_SECRET)
const tokenAdmin = jwt.sign({ id: ADMIN, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)

const app = express()
app.use(express.json({ limit: '10mb' }))
app.use('/api/animasi', animasiRoutes)
app.use('/api/dracin', dracinRoutes)
app.use('/api/hasil', hasilRoutes)

let server: ReturnType<typeof app.listen>
let base = ''
let batchAnimasiId = 0
let batchDracinId = 0

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const insUser = db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, ?, 'x', ?, ?, 1, 'pro')",
  )
  insUser.run(PEMILIK, 'pemilik@test.local', 'Pemilik', 'user')
  insUser.run(LAIN, 'lain@test.local', 'Lain', 'user')
  insUser.run(ADMIN, 'admin@test.local', 'Admin', 'admin')

  const inputAnimasi = {
    mode: 'animasi',
    scenes: [{ scene: 1, role: 'Hook', voiceover: 'Narasi pemilik', video_prompt: 'Kucing' }],
  }
  batchAnimasiId = Number(db.prepare(
    "INSERT INTO animasi_batch (user_id, status, input_json, merged_url) VALUES (?, 'done', ?, 'https://cdn/gabung-animasi.mp4')",
  ).run(PEMILIK, JSON.stringify(inputAnimasi)).lastInsertRowid)
  for (let idx = 0; idx < 3; idx++) {
    db.prepare(
      "INSERT INTO animasi_batch_scene (batch_id, idx, status, final_url, watermark_bersih, watermark_skor_pada) VALUES (?, ?, 'done', ?, 1, '2027-01-02')",
    ).run(batchAnimasiId, idx, `https://cdn/scene-animasi-${idx}.mp4`)
  }

  const inputDracin = {
    mode: 'dracin',
    scenes: [{ scene: 1, role: 'Drama', voiceover: 'Dialog', video_prompt: 'Istana' }],
    episode: { cerita: { judul: 'Judul Pemilik' }, tokoh: [] },
  }
  batchDracinId = Number(db.prepare(
    "INSERT INTO animasi_batch (user_id, status, input_json) VALUES (?, 'running', ?)",
  ).run(PEMILIK, JSON.stringify(inputDracin)).lastInsertRowid)
  db.prepare("INSERT INTO animasi_batch_scene (batch_id, idx, status) VALUES (?, 0, 'generating')")
    .run(batchDracinId)
  db.prepare(
    "INSERT INTO hasil_saya_dihapus (user_id, sumber, ref_id, created_at) VALUES (?, 'dracin-server', ?, 1)",
  ).run(PEMILIK, `batch-${batchDracinId}-merged`)
})

after(() => {
  server.close()
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB_PATH + suffix, { force: true }) } catch { /* sementara */ }
  }
})

async function req(pathname: string, token?: string, init: RequestInit = {}) {
  const res = await fetch(`${base}${pathname}`, {
    ...init,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  })
  return { status: res.status, data: await res.json().catch(() => null) as any }
}

const draftPemilik = (tersimpanPada: number) => ({
  versi: 1,
  tersimpanPada,
  kataKunci: 'istri dihina',
  judul: 'Judul Pemilik',
  konsep: 'Konsep rahasia pemilik',
  latar: 'modern-day Indonesia',
  cerita: { judul: 'Judul Pemilik', genre: 'Drama', settingEn: 'Jakarta', sinopsis: 'Sinopsis' },
  tokoh: [{ id: 'c1', nama: 'Sari', peran: 'Istri', umur: 28, sifat: [], penampilanEn: 'Woman', outfitEn: 'Dress' }],
  lokasi: [],
  episode: 2,
  rencana: null,
  scenes: [],
  sheets: {
    images: { c1: 'https://cdn/sheet-berbayar.png', c2: 'blob:http://lokal/mati' },
    nonaktif: [],
    sidik: { c1: 'sidik-c1' },
  },
  referensiWajah: { images: {}, sidik: {} },
  rasio: '9:16',
  subtitle: true,
})

test('tanpa token: draft + batch Animasi/Dracin ditolak 401', async () => {
  for (const [method, pathname] of [
    ['GET', '/api/dracin/draft'],
    ['PUT', '/api/dracin/draft'],
    ['DELETE', '/api/dracin/draft'],
    ['GET', '/api/animasi/batches'],
    ['GET', `/api/animasi/batches/${batchAnimasiId}`],
    ['GET', '/api/dracin/batches'],
    ['GET', `/api/dracin/batches/${batchDracinId}`],
  ] as const) {
    const { status } = await req(pathname, undefined, {
      method,
      ...(method === 'PUT' ? { body: JSON.stringify({ draft: draftPemilik(Date.now()) }) } : {}),
    })
    assert.equal(status, 401, `${method} ${pathname}`)
  }
})

test('pemilik: draft + sheet berbayar tersimpan server dan terbaca lagi', async () => {
  const pada = Date.now()
  const simpan = await req('/api/dracin/draft', tokenPemilik, {
    method: 'PUT',
    body: JSON.stringify({ draft: draftPemilik(pada) }),
  })
  assert.equal(simpan.status, 200, JSON.stringify(simpan.data))
  // Sheet blob lokal dibuang, sheet https berbayar dipertahankan.
  assert.deepEqual(Object.keys(simpan.data.draft.sheets.images), ['c1'])

  const bacaUlang = await req('/api/dracin/draft', tokenPemilik)
  assert.equal(bacaUlang.status, 200)
  assert.equal(bacaUlang.data.draft.judul, 'Judul Pemilik')
  assert.equal(bacaUlang.data.draft.konsep, 'Konsep rahasia pemilik')
  assert.equal(bacaUlang.data.draft.tokoh[0].nama, 'Sari')
  assert.equal(bacaUlang.data.draft.sheets.images.c1, 'https://cdn/sheet-berbayar.png')
  assert.equal(bacaUlang.data.draft.episode, 2)
})

test('user lain + admin-bukan-pemilik: draft/batch pemilik tidak terbaca', async () => {
  for (const [nama, token] of [['lain', tokenLain], ['admin', tokenAdmin]] as const) {
    const draft = await req('/api/dracin/draft', token)
    assert.equal(draft.status, 200, nama)
    assert.equal(draft.data.draft, null, `${nama} tidak boleh melihat draft pemilik`)

    const daftarAnimasi = await req('/api/animasi/batches', token)
    assert.equal(daftarAnimasi.status, 200, nama)
    assert.ok(!daftarAnimasi.data.batches.some((b: any) => b.id === batchAnimasiId),
      `${nama}: daftar Animasi tidak memuat batch pemilik`)

    const detailAnimasi = await req(`/api/animasi/batches/${batchAnimasiId}`, token)
    assert.equal(detailAnimasi.status, 404, `${nama}: detail batch Animasi pemilik ditolak`)

    const daftarDracin = await req('/api/dracin/batches', token)
    assert.ok(!daftarDracin.data.batches.some((b: any) => b.id === batchDracinId),
      `${nama}: daftar Dracin tidak memuat batch pemilik`)

    const detailDracin = await req(`/api/dracin/batches/${batchDracinId}`, token)
    assert.equal(detailDracin.status, 404, `${nama}: detail batch Dracin pemilik ditolak`)
  }
})

test('pemilik: daftar + detail batch Animasi/Dracin dari server (perangkat lain)', async () => {
  const daftar = await req('/api/animasi/batches', tokenPemilik)
  assert.equal(daftar.status, 200)
  const batch = daftar.data.batches.find((b: any) => b.id === batchAnimasiId)
  assert.ok(batch, 'batch Animasi pemilik ada di daftar server')
  assert.equal(batch.merged_url, 'https://cdn/gabung-animasi.mp4')
  assert.equal(batch.scenes[0].final_url, 'https://cdn/scene-animasi-0.mp4')

  const detail = await req(`/api/animasi/batches/${batchAnimasiId}`, tokenPemilik)
  assert.equal(detail.status, 200)
  assert.equal(detail.data.batch.id, batchAnimasiId)

  const detailDracin = await req(`/api/dracin/batches/${batchDracinId}`, tokenPemilik)
  assert.equal(detailDracin.status, 200)
})

test('draft user lain tidak menimpa draft pemilik; tulisan basi 409', async () => {
  const lain = await req('/api/dracin/draft', tokenLain, {
    method: 'PUT',
    body: JSON.stringify({ draft: { ...draftPemilik(Date.now()), judul: 'Judul Lain' } }),
  })
  assert.equal(lain.status, 200)
  const pemilik = await req('/api/dracin/draft', tokenPemilik)
  assert.equal(pemilik.data.draft.judul, 'Judul Pemilik', 'draft pemilik utuh')

  const basi = await req('/api/dracin/draft', tokenPemilik, {
    method: 'PUT',
    body: JSON.stringify({ draft: { ...draftPemilik(Date.now() - 60_000), judul: 'Basi' } }),
  })
  assert.equal(basi.status, 409)
  assert.equal(basi.data.draft.judul, 'Judul Pemilik')
  const sesudah = await req('/api/dracin/draft', tokenPemilik)
  assert.equal(sesudah.data.draft.judul, 'Judul Pemilik', 'tulisan basi tidak menimpa')

  // Hapus oleh user lain hanya menghapus draftnya sendiri.
  const hapusLain = await req('/api/dracin/draft', tokenLain, { method: 'DELETE' })
  assert.equal(hapusLain.status, 200)
  const pemilikLagi = await req('/api/dracin/draft', tokenPemilik)
  assert.equal(pemilikLagi.data.draft.judul, 'Judul Pemilik')
})

test('draft tidak valid ditolak, field asing dibuang', async () => {
  const rusak = await req('/api/dracin/draft', tokenPemilik, {
    method: 'PUT',
    body: JSON.stringify({ draft: 'bukan-objek' }),
  })
  assert.equal(rusak.status, 400)

  const hasil = normalisasiDraftDracin({ ...draftPemilik(Date.now()), jahat: 'x', __proto__: { a: 1 } })
  assert.equal(hasil.ok, true)
  if (hasil.ok) {
    assert.equal((hasil.draft as any).jahat, undefined)
    assert.equal(draftDracinKosong(hasil.draft), false)
  }
  const kosong = normalisasiDraftDracin({ tersimpanPada: Date.now() })
  assert.equal(kosong.ok, true)
  if (kosong.ok) assert.equal(draftDracinKosong(kosong.draft), true)
})

test('pilihDraftDracin: server hanya menang bila lebih baru', () => {
  const server = normalisasiDraftDracin(draftPemilik(2000))
  assert.equal(server.ok, true)
  if (!server.ok) return
  assert.equal(pilihDraftDracin(1000, server.draft), 'server')
  assert.equal(pilihDraftDracin(3000, server.draft), 'lokal')
  assert.equal(pilihDraftDracin(0, server.draft), 'server')
  assert.equal(pilihDraftDracin(1000, null), 'lokal')
  assert.equal(pilihDraftDracin(0, null), 'tidak-ada')
})

test('Hasil Saya: petakan batch Animasi (scene/gabungan/status/finishing)', () => {
  const items = petakanBatchAnimasiKeHasil([
    {
      id: 7, status: 'done', merged_url: 'https://cdn/gabung.mp4',
      input: { mode: 'animasi', scenes: [{ voiceover: 'Halo dunia' }] },
      scenes: [{ status: 'done', final_url: 'https://cdn/s1.mp4', watermark_bersih: true }],
      updated_at: '2027-01-02 10:00:00',
    },
    {
      id: 8, status: 'running',
      input: { mode: 'animasi', scenes: [{ voiceover: 'Sedang dibuat' }] },
      scenes: [{ status: 'generating' }, { status: 'queued' }],
    },
    {
      id: 9, status: 'failed', error: 'Scene gagal',
      input: { mode: 'showcase', scenes: [{ voiceover: '' }] },
      scenes: [{ status: 'error', error: 'Hasil lama scene ini belum terbukti bersih watermark — tekan Ulangi', watermark_bersih: false }],
    },
  ])
  const ref = items.map((i) => i.refId)
  assert.ok(ref.includes('batch-7-scene-0'))
  assert.ok(ref.includes('batch-7-merged'))
  const status = items.find((i) => i.refId === 'batch-8-status')
  assert.equal(status?.statusBatch, 'berjalan')
  assert.equal(status?.lanjutKe, '/generate/arkx-health?batch=8')
  const finishing = items.find((i) => i.refId === 'batch-9-scene-0-finishing')
  assert.equal(finishing?.perluFinishing, true)
  assert.equal(finishing?.source, 'Product Showcase')
  assert.equal(finishing?.lanjutKe, '/generate/product-showcase?batch=9')
  // Scene belum bersih tidak pernah jadi item unduh.
  assert.ok(!items.some((i) => i.refId === 'batch-9-scene-0'))
})

test('resume server: aktif/gagal terbaru per mode, selesai-tergabung dilewati', () => {
  const batches = [
    { id: 1, status: 'done', merged_url: 'https://cdn/a.mp4', input: { mode: 'animasi' }, scenes: [] },
    { id: 2, status: 'running', input: { mode: 'showcase' }, scenes: [] },
    { id: 3, status: 'failed', input: { mode: 'animasi' }, scenes: [{ status: 'error' }] },
    { id: 4, status: 'running', input: { mode: 'animasi' }, scenes: [] },
  ]
  assert.equal(batchAnimasiUntukResume(batches, 'animasi')?.id, 4, 'aktif animasi menang, showcase dilewati')
  assert.equal(batchAnimasiUntukResume(batches, 'showcase')?.id, 2)
  assert.equal(batchAnimasiUntukResume([batches[0]], 'animasi'), null,
    'selesai+tergabung tidak menimpa form setiap halaman dibuka')
  assert.equal(batchAnimasiUntukResume([batches[2]], 'animasi')?.id, 3, 'gagal bisa dilanjut retry')
})

test('hapus Hasil Saya animasi-server: pemilik diterima, orang lain ditolak, migrasi utuh', () => {
  // Baris skema lama tetap ada sesudah migrasi.
  assert.ok(daftarHasilDihapus(PEMILIK).includes(`dracin-server:batch-${batchDracinId}-merged`))

  const refs = [
    { sumber: 'animasi-server' as const, refId: `batch-${batchAnimasiId}-scene-0` },
    { sumber: 'animasi-server' as const, refId: `batch-${batchAnimasiId}-status` },
    // Mode salah: batch dracin lewat sumber animasi ditolak.
    { sumber: 'animasi-server' as const, refId: `batch-${batchDracinId}-scene-0` },
  ]
  const hasil = tandaiHasilDihapus(PEMILIK, refs)
  assert.equal(hasil.diterima.length, 2)
  assert.equal(hasil.ditolak.length, 1)

  const orang = tandaiHasilDihapus(LAIN, [refs[0]])
  assert.equal(orang.diterima.length, 0, 'user lain tidak bisa menandai hasil pemilik')
  const admin = tandaiHasilDihapus(ADMIN, [refs[0]])
  assert.equal(admin.diterima.length, 0, 'admin-bukan-pemilik tidak bisa menandai hasil pemilik')
})

test('UI tersambung: Hasil Saya, resume Animasi/Showcase, draft Dracin debounce+fallback', () => {
  const assets = baca('src/pages/Assets.tsx')
  assert.match(assets, /ambilBatchServer\('\/api\/animasi\/batches'\)/)
  assert.match(assets, /petakanBatchAnimasiKeHasil/)
  assert.match(assets, /animasi-server/)

  const health = baca('src/pages/HealthAnimPage.tsx')
  assert.match(health, /fetch\('\/api\/animasi\/batches'/)
  assert.match(health, /batchAnimasiUntukResume\(dataDaftar\?\.batches, 'animasi'\)/)
  assert.match(health, /URLSearchParams\(window\.location\.search\)\.get\('batch'\)/)
  // localStorage tetap fallback resume.
  assert.match(health, /arkx-animasi\.batchId/)

  const showcase = baca('src/pages/ProductShowcasePage.tsx')
  assert.match(showcase, /batchAnimasiUntukResume\(data\?\.batches, 'showcase'\)/)

  const dracin = baca('src/pages/DracinPage.tsx')
  assert.match(dracin, /ambilDraftDracinServer\(\)/)
  assert.match(dracin, /simpanDraftDracinServer\(draft\)/)
  assert.match(dracin, /\}, 1500\);/, 'simpan draft debounce 1,5 detik')
  assert.match(dracin, /pilihDraftDracin\(draftTersimpanPadaRef\.current, draft\)/)
  // Fallback lokal tetap ada.
  assert.match(dracin, /arkxHealthDracinBaru/)
  assert.match(dracin, /KUNCI_FORM_DRACIN/)
  assert.match(dracin, /KUNCI_SHEET_DRACIN/)

  const route = baca('server/routes/dracin.ts')
  assert.match(route, /router\.get\('\/draft', authenticateToken/)
  assert.match(route, /router\.put\('\/draft', authenticateToken/)
  assert.match(route, /router\.delete\('\/draft', authenticateToken/)
})
