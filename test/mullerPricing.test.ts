// ─── Harga live ARKX Muller + skema wallet ──────────────────────────────────
// Wallet Muller memotong saldo sebesar harga dari GET /pricing Muller
// (1 Kredit = Rp1, tanpa markup). Test ini mengunci tiga hal:
//   1. tabel muller_balance / muller_topup / muller_usage benar-benar dibuat
//      di db.ts (bug copy dari SML sempat hanya membuat muller_usage);
//   2. pilihBarisHarga memilih baris mode/durasi/resolusi yang persis;
//   3. hargaMuller mengalikan tarif per_second dengan durasi media acuan
//      (dengan lantai min_billable_seconds) dan menolak model tak dikenal.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(os.tmpdir(), `arkxmotion-muller-pricing-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
delete process.env.MULLER_API_KEY

const db = (await import('../server/db.js')).default as any
const { pilihBarisHarga, hargaMuller } = await import('../server/lib/mullerPricing.js')

after(() => {
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('skema: tabel wallet muller_* dibuat db.ts', () => {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'muller_%'").all() as { name: string }[]
  const names = new Set(rows.map((r: { name: string }) => r.name))
  assert.equal(names.has('muller_balance'), true)
  assert.equal(names.has('muller_topup'), true)
  assert.equal(names.has('muller_usage'), true)
})

const ROWS = [
  { model: 'kling-4-0', mode: 't2v', duration: 5, resolution: '720p', price: 1000, unit: 'per_video' },
  { model: 'kling-4-0', mode: 't2v', duration: 5, resolution: '1080p', price: 2500, unit: 'per_video' },
  { model: 'kling-4-0', mode: 'i2v', duration: 10, resolution: '720p', price: 2000, unit: 'per_video' },
  { model: 'kling-4-0', price: 9999, unit: 'per_video' },
  { model: 'muller-motion', price: 295, unit: 'per_second', min_billable_seconds: 5 },
  { model: 'muller-motion', mode: '30s', price: 250, unit: 'per_second', min_billable_seconds: 5 },
  { model: 'model-mati', price: 500, unit: 'per_video', available: false },
]

test('pilihBarisHarga: baris persis mengalahkan baris generik', () => {
  const tepat = pilihBarisHarga(ROWS, { model: 'kling-4-0', mode: 't2v', duration: 5, resolution: '1080p' })
  assert.equal(tepat?.price, 2500)
  const modeSaja = pilihBarisHarga(ROWS, { model: 'kling-4-0', mode: 'i2v' })
  assert.equal(modeSaja?.price, 2000)
  const generik = pilihBarisHarga(ROWS, { model: 'kling-4-0' })
  assert.equal(generik?.price, 9999)
  // Seri tier per-detik tanpa mode terpilih → harga tertinggi (295).
  assert.equal(pilihBarisHarga(ROWS, { model: 'muller-motion' })?.price, 295)
  // Mode eksplisit tetap memilih tier yang dimaksud.
  assert.equal(pilihBarisHarga(ROWS, { model: 'muller-motion', mode: '30s' })?.price, 250)
  assert.equal(pilihBarisHarga(ROWS, { model: 'tidak-ada' }), null)
  assert.equal(pilihBarisHarga([], { model: 'kling-4-0' }), null)
})

test('hargaMuller: per_video persis, per_second × detik media, model asing ditolak', async () => {
  // Tanpa kunci server → error jelas, bukan harga karangan.
  delete process.env.MULLER_API_KEY
  const tanpaKunci = await hargaMuller({ model: 'kling-4-0' })
  assert.equal(tanpaKunci.ok, false)

  process.env.MULLER_API_KEY = 'mlr_live_test'
  const fetchAsli = globalThis.fetch
  globalThis.fetch = (async () => ({ json: async () => ({ data: ROWS }) })) as any
  try {
    const video = await hargaMuller({ model: 'kling-4-0', mode: 't2v', duration: 5, resolution: '720p' })
    assert.deepEqual(video.ok && { price: video.price, unit: video.unit }, { price: 1000, unit: 'per_video' })

    const perDetik = await hargaMuller({ model: 'muller-motion', mediaSeconds: 12.9 })
    assert.equal(perDetik.ok && perDetik.price, 295 * 12)

    const lantai = await hargaMuller({ model: 'muller-motion', mediaSeconds: 2 })
    assert.equal(lantai.ok && lantai.price, 295 * 5)

    const tanpaDetik = await hargaMuller({ model: 'muller-motion' })
    assert.equal(tanpaDetik.ok, false)

    const asing = await hargaMuller({ model: 'model-hantu' })
    assert.equal(asing.ok, false)

    const mati = await hargaMuller({ model: 'model-mati' })
    assert.equal(mati.ok, false)
    assert.match(!mati.ok ? mati.error : '', /tidak tersedia/)
  } finally {
    globalThis.fetch = fetchAsli
    delete process.env.MULLER_API_KEY
  }
})
