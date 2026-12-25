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
const { biayaAkhirTaskMuller, settleMullerUsage } = await import('../server/lib/mullerSettle.js')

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

    // Per detik: durasi diukur server dari mediaUrl. Angka mediaSeconds
    // dari klien (mengaku 1 detik) diabaikan — yang ditagih 12 detik probe.
    const probe12 = async () => 12.9
    const perDetik = await hargaMuller(
      { model: 'muller-motion', mediaSeconds: 1, mediaUrl: 'https://cdn.example/audio.mp3' },
      { probeDurasiMedia: probe12 },
    )
    assert.equal(perDetik.ok && perDetik.price, 295 * 12)
    assert.equal(perDetik.ok && perDetik.mediaSeconds, 12)

    const lantai = await hargaMuller(
      { model: 'muller-motion', mediaUrl: 'https://cdn.example/audio.mp3' },
      { probeDurasiMedia: async () => 2 },
    )
    assert.equal(lantai.ok && lantai.price, 295 * 5)

    // Tanpa mediaUrl: ditolak walau klien mengirim mediaSeconds besar/kecil
    // — tidak ada fallback ke angka klien.
    const tanpaUrl = await hargaMuller({ model: 'muller-motion', mediaSeconds: 120 })
    assert.equal(tanpaUrl.ok, false)
    assert.match(!tanpaUrl.ok ? tanpaUrl.error : '', /mediaUrl|diunggah|dibaca server/)

    // Durasi server tidak terbaca (probe gagal): tolak sebelum charge.
    const probeGagal = await hargaMuller(
      { model: 'muller-motion', mediaSeconds: 5, mediaUrl: 'https://cdn.example/rusak.mp3' },
      { probeDurasiMedia: async () => { throw new Error('Durasi media tidak terbaca server') } },
    )
    assert.equal(probeGagal.ok, false)

    // Model bukan per_second: mediaUrl tidak diunduh/di-probe sama sekali.
    let probeDipanggil = false
    const flat = await hargaMuller(
      { model: 'kling-4-0', mode: 't2v', duration: 5, resolution: '720p', mediaUrl: 'https://cdn.example/x.mp4' },
      { probeDurasiMedia: async () => { probeDipanggil = true; return 99 } },
    )
    assert.equal(flat.ok && flat.price, 1000)
    assert.equal(probeDipanggil, false)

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

// Fixture berbentuk baris /pricing live 2026-12-18 (modes[], estimate,
// unavailable, per_song, resolusi '1k').
const ROWS_LIVE = [
  { model: 'magi-2', mode: null, modes: ['t2v', 'i2v', 'f2f', 'r2v'], duration: 5, resolution: '1080p', price: 9173, price_type: 'estimate', unit: 'per_video', available: true },
  { model: 'magi-2', mode: null, modes: ['t2v', 'i2v', 'f2f', 'r2v'], duration: 30, resolution: '1080p', price: 55040, price_type: 'estimate', unit: 'per_video', available: true },
  { model: 'wan-3-0-max-r5', mode: null, modes: ['t2v', 'i2v', 'f2f', 'r2v'], duration: 5, resolution: '720p', price: 6500, price_type: 'fixed', unit: 'per_video', available: true },
  { model: 'wan-3-0-max-r5', mode: 'v2v', modes: null, duration: 5, resolution: '720p', price: 13000, price_type: 'fixed', unit: 'per_video', available: true },
  { model: 'lyria-3-5-music-r6', mode: null, modes: ['default'], duration: 150, resolution: null, price: 1200, price_type: 'fixed', unit: 'per_song', available: true },
  { model: 'lyria-clip-30s-r6', mode: null, modes: ['default'], duration: 30, resolution: null, price: 950, price_type: 'fixed', unit: 'per_song', available: true },
  { model: 'gpt-image-2-v17', mode: 'default', modes: null, duration: null, resolution: '1k', price: 150, price_type: 'fixed', unit: 'per_image', available: true },
  { model: 'nano-banana-pro-v17', mode: 'default', modes: null, duration: null, resolution: '2k', price: null, price_type: 'fixed', unit: 'per_image', available: false },
  // Baris unavailable berharga tidak boleh mengalahkan baris tersedia.
  { model: 'model-campur', mode: 'default', duration: null, resolution: '1k', price: 100, unit: 'per_image', available: false },
  { model: 'model-campur', mode: 'default', duration: null, resolution: '1k', price: 200, unit: 'per_image', available: true },
  { model: 'omni-flash', mode: 'text', duration: 10, resolution: null, price: 400, price_type: 'fixed', unit: 'per_video', available: true },
  { model: 'muse', mode: 'default', duration: 10, resolution: null, price: 300, price_type: 'fixed', unit: 'per_video', available: true },
]

test('pilihBarisHarga: modes[], unavailable, case resolusi, per_song (bentuk live)', () => {
  // modes[] plural: mode order harus ada di daftar baris.
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'magi-2', mode: 'r2v', duration: 30, resolution: '1080p' })?.price, 55040)
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'magi-2', mode: 't2v', duration: 5, resolution: '1080P' })?.price, 9173)
  // v2v adalah baris mode tunggal terpisah dari baris modes[] t2v/i2v/f2f/r2v.
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'wan-3-0-max-r5', mode: 'v2v', duration: 5, resolution: '720p' })?.price, 13000)
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'wan-3-0-max-r5', mode: 'i2v', duration: 5, resolution: '720p' })?.price, 6500)
  // per_song Lyria.
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'lyria-3-5-music-r6', mode: 'default', duration: 150 })?.price, 1200)
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'lyria-clip-30s-r6', mode: 'default', duration: 30 })?.price, 950)
  // Resolusi '1K' dari UI cocok dengan '1k' di pricing; V17 flat 150.
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'gpt-image-2-v17', mode: 'default', resolution: '1K' })?.price, 150)
  // Baris unavailable tidak ikut pool bila ada baris tersedia.
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'model-campur', mode: 'default', resolution: '1k' })?.price, 200)
  // Harga naik Des 2026 tercermin di baris live.
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'omni-flash', mode: 'text', duration: 10 })?.price, 400)
  assert.equal(pilihBarisHarga(ROWS_LIVE, { model: 'muse', mode: 'default', duration: 10 })?.price, 300)
})

test('hargaMuller: estimate diteruskan, per_song apa adanya, V17 unavailable ditolak', async () => {
  process.env.MULLER_API_KEY = 'mlr_live_test'
  const fetchAsli = globalThis.fetch
  globalThis.fetch = (async () => ({ json: async () => ({ data: ROWS_LIVE }) })) as any
  try {
    const magi = await hargaMuller({ model: 'magi-2', mode: 't2v', duration: 5, resolution: '1080p' })
    assert.deepEqual(magi.ok && { price: magi.price, estimate: magi.estimate }, { price: 9173, estimate: true })
    const lyria = await hargaMuller({ model: 'lyria-3-5-music-r6', mode: 'default', duration: 150 })
    assert.deepEqual(lyria.ok && { price: lyria.price, unit: lyria.unit, estimate: lyria.estimate }, { price: 1200, unit: 'per_song', estimate: false })
    const mati = await hargaMuller({ model: 'nano-banana-pro-v17', mode: 'default', resolution: '2k' })
    assert.equal(mati.ok, false)
    assert.match(!mati.ok ? mati.error : '', /tidak tersedia/)
  } finally {
    globalThis.fetch = fetchAsli
    delete process.env.MULLER_API_KEY
  }
})

test('settle estimate: kelebihan kembali, kekurangan ditanggung operator, idempoten, admin dilewati', () => {
  // Biaya akhir hanya dari penanda settle/total, bukan cost polos.
  assert.equal(biayaAkhirTaskMuller({ status: 'succeeded', cost: 520, refunded: 22, billing: { price_type: 'estimate', held: 542, extra_charged: 0, settled: true } }), 520)
  assert.equal(biayaAkhirTaskMuller({ status: 'succeeded', cost: 1250, billing: { unit: 'per_second', total: 1250 } }), 1250)
  assert.equal(biayaAkhirTaskMuller({ status: 'succeeded', cost: 400 }), null)
  assert.equal(biayaAkhirTaskMuller({ status: 'succeeded', cost: 0, billing: { settled: true } }), null)

  db.prepare("INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (991, 'settle@test.local', 'x', 'Settle Uji', 'user', 1)").run()
  db.prepare('INSERT OR REPLACE INTO muller_balance (user_id, balance) VALUES (991, 10000)').run()
  const usage = db.prepare("INSERT INTO muller_usage (user_id, model, cost, units, status) VALUES (991, 'nano-banana-pro', 875, 1, 'used')").run()
  const usageId = Number(usage.lastInsertRowid)
  // Ditahan 875, biaya akhir 787 → 88 kembali, sekali saja.
  assert.deepEqual(settleMullerUsage(usageId, 787), { settled: true, diff: 88, operatorShortfall: 0 })
  assert.deepEqual(settleMullerUsage(usageId, 787), { settled: false, diff: 0, operatorShortfall: 0 })
  assert.equal(db.prepare('SELECT balance FROM muller_balance WHERE user_id = 991').get().balance, 10088)
  assert.equal(db.prepare('SELECT cost FROM muller_usage WHERE id = ?').get(usageId).cost, 787)
  // Biaya akhir ternyata 900 (> tahanan awal 875): kebijakan operator —
  // member TIDAK ditagih tambahan, saldo tidak berubah, kekurangan tercatat.
  assert.deepEqual(settleMullerUsage(usageId, 900), { settled: true, diff: 0, operatorShortfall: 113 })
  assert.equal(db.prepare('SELECT balance FROM muller_balance WHERE user_id = 991').get().balance, 10088)
  assert.equal(db.prepare('SELECT cost FROM muller_usage WHERE id = ?').get(usageId).cost, 787)
  assert.equal(db.prepare('SELECT operator_shortfall FROM muller_usage WHERE id = ?').get(usageId).operator_shortfall, 113)
  // Settle dobel dengan biaya akhir sama: tidak catat/log kedua.
  assert.deepEqual(settleMullerUsage(usageId, 900), { settled: false, diff: 0, operatorShortfall: 0 })
  const logShortfall = db.prepare(
    "SELECT COUNT(*) AS n FROM payment_verify_log WHERE source = 'muller-settle' AND ref_id = ? AND action = 'operator_shortfall'",
  ).get(usageId)
  assert.equal(logShortfall.n, 1)
  // Saldo kecil tidak pernah jadi negatif karena settle kekurangan.
  const usage2 = db.prepare("INSERT INTO muller_usage (user_id, model, cost, units, status) VALUES (991, 'magi-2', 9173, 1, 'used')").run()
  const usage2Id = Number(usage2.lastInsertRowid)
  db.prepare('UPDATE muller_balance SET balance = 10 WHERE user_id = 991').run()
  assert.deepEqual(settleMullerUsage(usage2Id, 12000), { settled: true, diff: 0, operatorShortfall: 2827 })
  assert.equal(db.prepare('SELECT balance FROM muller_balance WHERE user_id = 991').get().balance, 10)
  // Usage admin (cost 0) tidak disentuh; usage refunded tidak di-settle.
  const adminUsage = db.prepare("INSERT INTO muller_usage (user_id, model, cost, units, status) VALUES (991, 'magi-2', 0, 1, 'used')").run()
  assert.deepEqual(settleMullerUsage(Number(adminUsage.lastInsertRowid), 9173), { settled: false, diff: 0, operatorShortfall: 0 })
  db.prepare("UPDATE muller_usage SET status = 'refunded' WHERE id = ?").run(usageId)
  assert.deepEqual(settleMullerUsage(usageId, 100), { settled: false, diff: 0, operatorShortfall: 0 })
})
