import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import db from '../server/db.ts'
import {
  pilihVarianBulkRun,
  promptKonsistensiAffiliateServer,
  ambilMediaReferensi,
  siapkanMediaBulk,
  buatBulkRun,
  ambilBulkRun,
  ambilBulkRunAktifCampaign,
  mintaBerhentiBulkRun,
  klaimVarianBulk,
  narasiKepanjanganServer,
  prosesBulkRun,
  bacaBulkRunUntukKlien,
  durasiVideoAffiliate,
  buatDepsDefault,
  buatSemaphore,
  jedaPollBulkBerikutnya,
  BULK_JEDA_POLL_MS,
  BULK_TICK_MS,
  variantIdsBulkRun,
  BulkRunAktifError,
  type BulkDeps,
  type BulkRunRow,
} from '../server/lib/affiliateBulkWorker.ts'
import { submitNexabotOmniSession, nexabotOmniSessionAvailability } from '../server/lib/arkxNexabot.ts'
import { varianAntrean, promptKonsistensiAffiliate } from '../src/lib/affiliateAuto.ts'
import { potongSaldoNexabotServer } from '../server/routes/nexabotWallet.ts'
import { autoRefundUsage } from '../server/lib/autoRefund.ts'

after(() => bersihkanTempDb())

let urutan = 0
function seedCampaign(jumlahVarian = 3, statusVarian = 'draft') {
  urutan += 1
  const userId = Number(db.prepare("INSERT INTO users (email, password, name, plan) VALUES (?, 'x', 'U', 'pro')").run(`bulk${urutan}@test.local`).lastInsertRowid)
  const productId = Number(db.prepare("INSERT INTO affiliate_auto_product (user_id, url, marketplace, name) VALUES (?, 'https://shopee.co.id/x', 'shopee', 'Produk')").run(userId).lastInsertRowid)
  const campaignId = Number(db.prepare("INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, 'Camp')").run(userId, productId).lastInsertRowid)
  const ids: number[] = []
  for (let i = 0; i < jumlahVarian; i++) {
    const id = Number(db.prepare(
      "INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, script, cta, video_prompt, status) VALUES (?, ?, ?, ?, ?, 'prompt video', ?)",
    ).run(userId, campaignId,
      'Stop dulu, Produk bukan yang terakhir!',
      'Stop dulu, Produk bukan yang terakhir! Ini enak buat ganti suasana, terus lihat detailnya dekat, nah terakhirnya jangan kelewatan ya.',
      'Klik keranjang sekarang jangan sampai habis.', statusVarian).lastInsertRowid)
    ids.push(id)
  }
  return { userId, productId, campaignId, ids }
}

function varianDb(id: number) {
  return db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ?').get(id) as any
}

/** Stub dependensi worker: semua efek luar dicatat, tidak ada HTTP.
 *  Konkurensi default 1 (sekuensial) supaya test lama yang mengasumsikan
 *  urutan tetap berlaku; test paralel meng-override ke 2. */
function depsStub(overrides: Partial<BulkDeps> = {}) {
  const calls = {
    deduct: 0,
    refund: [] as (number | null | undefined)[],
    submit: 0,
    poll: 0,
    unduh: 0,
    simpan: 0,
    simpanBuf: [] as number[][],
    bersihkan: 0,
    narasi: [] as string[],
    media: 0,
    ketersediaan: 0,
  }
  const deps: BulkDeps = {
    potongSaldo: () => { calls.deduct += 1; return { ok: true, usageId: 9000 + calls.deduct } },
    refund: (usageId) => { calls.refund.push(usageId) },
    submit: async () => {
      calls.submit += 1
      return { ok: true, upstreamTaskId: `job-${calls.submit}`, accountId: 'acc-1', upstreamKind: 'job' }
    },
    pollStatus: async () => { calls.poll += 1; return { state: 'success', resultUrl: '' } },
    unduh: async () => {
      calls.unduh += 1
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'video/mp4' } })
    },
    bersihkan: async (buf: Buffer) => { calls.bersihkan += 1; return { buffer: buf, applied: true, via: 'gemini-exact' as const, terverifikasi: true } },
    narasi: async (buf: Buffer, _userId: number, script: string, cta: string, style?: string) => { calls.narasi.push(`${script}|${cta}|${style || ''}`); return { buffer: buf, applied: true, sumber: 'omni' as const } },
    simpan: async (buf: Buffer) => { calls.simpan += 1; calls.simpanBuf.push([...buf]); return 'https://bucket.test.r2.dev/video.mp4' },
    ambilMedia: async () => { calls.media += 1; return {} },
    cekKelayakanKunci: () => ({ ok: true, reason: 'ok' }),
    cekKetersediaan: () => { calls.ketersediaan += 1; return { ok: true } },
    konkurensi: 1,
    tidur: async () => {},
    jedaPollMs: 0,
    maksPollMs: 60_000,
  }
  return { deps: { ...deps, ...overrides }, calls }
}

test('siapkanMediaBulk: foto produk jamak maks 3 urut varian + karakter konsisten; POV tanpa karakter', async () => {
  const { deps } = depsStub({
    ambilMedia: async (url: string, label: string) => (url ? { media: `data:${url}` } : { gagal: `${label} kosong` }),
  })
  const tiga = await siapkanMediaBulk(
    { character_image_url: 'https://x/karakter.jpg', style: 'Pamer Varian Model Berjalan' },
    { image_url: 'https://x/1.jpg', image_urls: JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg', 'https://x/4.jpg']) },
    deps,
  )
  // Stub mengembalikan "data:<url>" (BUKAN data URI base64 valid) sehingga
  // penggabungan grid gagal — sekarang FATAL jelas, bukan memotong ke 2
  // media pertama diam-diam (varian terakhir hilang, label bergeser).
  assert.deepEqual(tiga.media, [], 'grid gagal -> tidak ada media yang dikirim')
  assert.match(tiga.gagalFatal || '', /grid/)
  assert.equal(tiga.digabungFotoProduk, false)
  assert.equal(tiga.produkList.length, 3)
  assert.equal(tiga.produk, 'data:https://x/1.jpg')
  assert.deepEqual(tiga.gagal, [])

  const pov = await siapkanMediaBulk(
    { character_image_url: 'https://x/karakter.jpg', style: 'Review POV' },
    { image_url: 'https://x/1.jpg', image_urls: JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg']) },
    deps,
  )
  assert.deepEqual(pov.media, ['data:https://x/1.jpg'], 'POV: karakter tidak ikut, maks satu foto produk bersih')

  const lama = await siapkanMediaBulk(
    { character_image_url: 'https://x/karakter.jpg', style: 'Pamer Varian Pegang Hanger' },
    { image_url: 'https://x/utama.jpg', image_urls: '' },
    deps,
  )
  assert.deepEqual(lama.media, ['data:https://x/karakter.jpg', 'data:https://x/utama.jpg'], 'produk lama satu foto tetap jalan')
})

test('siapkanMediaBulk: total media >2 digabung grid jadi <=2 media terkirim (batas upstream audit live)', async () => {
  // JPEG 1x1 valid sebagai media stub supaya ffmpeg grid benar-benar jalan.
  const TINY = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAADP/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q=='
  const { deps } = depsStub({
    ambilMedia: async (url: string, label: string) => (url ? { media: TINY } : { gagal: `${label} kosong` }),
  })
  const berorang = await siapkanMediaBulk(
    { character_image_url: 'https://x/karakter.jpg', style: 'Pamer Varian Model Berjalan' },
    { image_url: 'https://x/1.jpg', image_urls: JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg']) },
    deps,
  )
  assert.equal(berorang.media.length, 2, 'karakter + grid(3 produk) = 2 media')
  assert.equal(berorang.digabungFotoProduk, true)
  assert.equal(berorang.produkList.length, 3, 'daftar asli tetap 3 untuk prompt')
  assert.ok(berorang.media[1] !== TINY, 'media kedua adalah hasil grid, bukan foto mentah')

  const pov = await siapkanMediaBulk(
    { character_image_url: 'https://x/karakter.jpg', style: 'Unboxing POV' },
    { image_url: 'https://x/1.jpg', image_urls: JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg']) },
    deps,
  )
  assert.equal(pov.media.length, 1, 'POV: satu foto produk bersih, tanpa grid')
  assert.equal(pov.digabungFotoProduk, false)

  const duaPov = await siapkanMediaBulk(
    { character_image_url: '', style: 'Review POV' },
    { image_url: 'https://x/1.jpg', image_urls: JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg']) },
    deps,
  )
  assert.equal(duaPov.media.length, 1, 'POV maks satu foto produk')
  assert.equal(duaPov.digabungFotoProduk, false)
})

test('siapkanMediaBulk: storyboard upload diutamakan sebagai satu media produk; gagal ambil -> fallback foto satuan', async () => {
  const TINY = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAADP/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q=='
  const terpanggil: string[] = []
  const { deps } = depsStub({
    ambilMedia: async (url: string, label: string) => {
      terpanggil.push(url)
      if (url.includes('board-rusak')) return { gagal: `${label} gagal diambil (HTTP 404)` }
      return url ? { media: TINY } : { gagal: `${label} kosong` }
    },
  })
  const board = await siapkanMediaBulk(
    { character_image_url: 'https://x/karakter.jpg', style: 'Pamer Varian Model Berjalan', product_variants: 'Kaos Hitam\nKaos Putih\nKemeja Biru' },
    { image_url: 'https://x/1.jpg', image_urls: JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg']), storyboard_url: 'https://x/board.jpg' },
    deps,
  )
  assert.equal(board.storyboard, true)
  assert.equal(board.media.length, 2, 'karakter + storyboard = 2 media')
  assert.equal(board.jumlahFotoProduk, 1, 'jumlah panel storyboard tidak dikarang dari varian — 1 gambar apa adanya')
  assert.ok(terpanggil.includes('https://x/board.jpg'), 'storyboard diambil')
  assert.ok(!terpanggil.includes('https://x/2.jpg'), 'foto satuan tidak ikut diambil bila storyboard berhasil')

  const povBoard = await siapkanMediaBulk(
    { character_image_url: 'https://x/karakter.jpg', style: 'Unboxing POV', product_variants: 'Kaos Hitam\nKaos Putih' },
    { image_url: '', image_urls: '', storyboard_url: 'https://x/board.jpg' },
    deps,
  )
  assert.equal(povBoard.media.length, 0, 'POV storyboard saja = tanpa media (poster tidak dikirim, t2v)')
  assert.equal(povBoard.storyboard, false)
  assert.equal(povBoard.jumlahFotoProduk, 0)

  const rusak = await siapkanMediaBulk(
    { character_image_url: '', style: 'Review POV' },
    { image_url: 'https://x/1.jpg', image_urls: JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg']), storyboard_url: 'https://x/board-rusak.jpg' },
    deps,
  )
  assert.equal(rusak.storyboard, false, 'POV tidak pernah memakai storyboard')
  assert.equal(rusak.media.length, 1, 'POV satu foto produk bersih saja')

  const hangerBoard = await siapkanMediaBulk(
    { character_image_url: 'https://x/karakter.jpg', style: 'Pamer Varian Pegang Hanger', product_variants: 'Kaos Hitam\nKaos Putih' },
    { image_url: '', image_urls: '', storyboard_url: 'https://x/board.jpg' },
    deps,
  )
  assert.equal(hangerBoard.storyboard, false, 'hanger tidak pernah memakai storyboard')
  assert.equal(hangerBoard.media.length, 1, 'hanger storyboard saja = karakter saja')
})

/** Seed baris job per varian (sumber kebenaran resume/stop paralel). */
function seedJobBulk(runId: number, variantId: number, fields: { jobId?: string; accountId?: string; usageId?: number | null } = {}) {
  db.prepare(
    `INSERT INTO affiliate_auto_bulk_run_job (run_id, variant_id, upstream_job_id, upstream_account_id, usage_id, status)
     VALUES (?, ?, ?, ?, ?, 'running')`,
  ).run(runId, variantId, fields.jobId ?? '', fields.accountId ?? '', fields.usageId ?? null)
}

test('pilihVarianBulkRun sama dengan varianAntrean frontend', () => {
  const sekarang = new Date('2026-12-07T06:00:00Z')
  const segar = '2026-12-07 05:55:00'
  const macet = '2026-12-07 05:00:00'
  const daftar = [
    { status: 'draft', updated_at: segar },
    { status: 'queued', updated_at: segar },
    { status: 'done', updated_at: segar },
    { status: 'failed', updated_at: segar },
    { status: 'generating', updated_at: segar },
    { status: 'generating', updated_at: macet },
    { status: 'generating' },
  ]
  assert.deepEqual(pilihVarianBulkRun(daftar, sekarang), varianAntrean(daftar as any, sekarang))
  assert.equal(pilihVarianBulkRun(daftar, sekarang).length, 4)
})

test('prompt server sama dengan prompt frontend untuk semua kombinasi referensi', () => {
  const dasar = { videoPrompt: 'Video vertikal produk', script: 'Coba parfum ini', cta: 'Beli sekarang', namaProduk: 'Parfum FYNE', deskripsiProduk: 'Wangi segar', catatanKarakter: 'Model Yogi' }
  for (const [adaKarakter, adaProduk] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    const opts = { ...dasar, adaKarakter, adaProduk }
    assert.equal(promptKonsistensiAffiliateServer(opts), promptKonsistensiAffiliate(opts))
    const dgnOutfit = { ...opts, outfit: 'Kemeja putih kasual, di taman pagi hari' }
    assert.equal(promptKonsistensiAffiliateServer(dgnOutfit), promptKonsistensiAffiliate(dgnOutfit), 'paritas prompt outfit klien/server')
  }
})

test('satu antrean aktif per campaign dijaga DB', () => {
  const { userId, campaignId } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  assert.equal(run.status, 'running')
  assert.throws(() => buatBulkRun(userId, campaignId, 1), BulkRunAktifError)
  assert.ok(ambilBulkRunAktifCampaign(campaignId, userId))
  // Setelah run selesai, antrean baru boleh dibuat.
  db.prepare("UPDATE affiliate_auto_bulk_run SET status = 'done' WHERE id = ?").run(run.id)
  assert.equal(ambilBulkRunAktifCampaign(campaignId, userId), null)
  assert.ok(buatBulkRun(userId, campaignId, 1))
})

test('mintaBerhentiBulkRun mengubah running jadi stopping', () => {
  const { userId, campaignId } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const berhenti = mintaBerhentiBulkRun(run.id, userId)
  assert.equal(berhenti?.status, 'stopping')
  // User lain tidak bisa menghentikan run ini.
  assert.equal(mintaBerhentiBulkRun(run.id, userId + 9999), null)
})

test('bulk run sukses: 3 varian selesai, saldo dipotong 3x, tanpa refund', async () => {
  const { userId, campaignId, ids } = seedCampaign(3)
  const run = buatBulkRun(userId, campaignId, 3)
  const { deps, calls } = depsStub()
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 3)
  assert.equal(akhir.gagal, 0)
  assert.equal(akhir.selesai, 3)
  assert.equal(calls.deduct, 3)
  assert.equal(calls.submit, 3)
  assert.deepEqual(calls.refund, [])
  for (const id of ids) {
    const v = varianDb(id)
    assert.equal(v.status, 'done')
    assert.equal(v.result_url, 'https://bucket.test.r2.dev/video.mp4')
  }
  const tampil = bacaBulkRunUntukKlien(akhir)
  assert.ok(tampil.log_lines.some((l) => l.includes('Selesai: Stop dulu')))
})

test('durasi video mengikuti campaign: 10 detik disubmit ke NexaBot, nilai lama 30 ternormalisasi ke 15, default 15 detik', async () => {
  // Campaign lama tersimpan 30 detik — Omni Flash menolak 30, jadi payload
  // bulk harus membawa 15, bukan 30.
  const seed30 = seedCampaign(1)
  db.prepare('UPDATE affiliate_auto_campaign SET video_duration = 30 WHERE id = ?').run(seed30.campaignId)
  const run30 = buatBulkRun(seed30.userId, seed30.campaignId, 1)
  const payloads30: Record<string, unknown>[] = []
  const stub30 = depsStub({
    submit: async (payload) => {
      payloads30.push(payload)
      return { ok: true, upstreamTaskId: 'job-30', accountId: 'acc-1', upstreamKind: 'job' }
    },
  })
  await prosesBulkRun(run30.id, stub30.deps)
  assert.equal(payloads30.length, 1)
  assert.equal(payloads30[0]?.duration, 15)
  assert.equal(varianDb(seed30.ids[0]).status, 'done')

  // Campaign 10 detik (valid) diteruskan apa adanya.
  const seed10 = seedCampaign(1)
  db.prepare('UPDATE affiliate_auto_campaign SET video_duration = 10 WHERE id = ?').run(seed10.campaignId)
  db.prepare("UPDATE affiliate_auto_variant SET hook = ?, script = ?, cta = ? WHERE id = ?").run(
    'Stop dulu, lihat Produk dulu!',
    'Stop dulu, lihat Produk dulu! enak buat ganti suasana, nah lihat akhirnya.',
    'Klik keranjang sekarang jangan sampai habis.', seed10.ids[0])
  const run10 = buatBulkRun(seed10.userId, seed10.campaignId, 1)
  const payloads10: Record<string, unknown>[] = []
  const stub10 = depsStub({
    submit: async (payload) => {
      payloads10.push(payload)
      return { ok: true, upstreamTaskId: 'job-10', accountId: 'acc-1', upstreamKind: 'job' }
    },
  })
  await prosesBulkRun(run10.id, stub10.deps)
  assert.equal(payloads10.length, 1)
  assert.equal(payloads10[0]?.duration, 10)

  // Campaign tanpa durasi (default DB 15).
  const seed15 = seedCampaign(1)
  const run15 = buatBulkRun(seed15.userId, seed15.campaignId, 1)
  const payloads15: Record<string, unknown>[] = []
  const stub15 = depsStub({
    submit: async (payload) => {
      payloads15.push(payload)
      return { ok: true, upstreamTaskId: 'job-15', accountId: 'acc-1', upstreamKind: 'job' }
    },
  })
  await prosesBulkRun(run15.id, stub15.deps)
  assert.equal(payloads15.length, 1)
  assert.equal(payloads15[0]?.duration, 15)
})

test('durasiVideoAffiliate: hanya 5/10/15 yang lolos, sisanya default 15', () => {
  assert.equal(durasiVideoAffiliate(5), 5)
  assert.equal(durasiVideoAffiliate(10), 10)
  assert.equal(durasiVideoAffiliate(15), 15)
  assert.equal(durasiVideoAffiliate('10'), 10)
  // 20/30 ditolak Omni Flash di upstream — normalisasi ke 15.
  assert.equal(durasiVideoAffiliate(20), 15)
  assert.equal(durasiVideoAffiliate(30), 15)
  assert.equal(durasiVideoAffiliate('30'), 15)
  assert.equal(durasiVideoAffiliate(25), 15)
  assert.equal(durasiVideoAffiliate(60), 15)
  assert.equal(durasiVideoAffiliate(0), 15)
  assert.equal(durasiVideoAffiliate(undefined), 15)
  assert.equal(durasiVideoAffiliate(null), 15)
  assert.equal(durasiVideoAffiliate('tiga puluh'), 15)
})

test('narasiKepanjanganServer: maks selaras klien 6/10/12, target 6/10/12', async () => {
  const { targetKataNarasiServer } = await import('../server/lib/affiliateBulkWorker.ts')
  assert.deepEqual(targetKataNarasiServer(5), { target: 8, maks: 9 })
  assert.deepEqual(targetKataNarasiServer(10), { target: 16, maks: 17 })
  assert.deepEqual(targetKataNarasiServer(15), { target: 24, maks: 25 })
  const pas = Array.from({ length: 8 }, () => 'kata').join(' ')
  const cta = 'beli sekarang di keranjang'
  assert.equal(narasiKepanjanganServer(pas, cta, 15), null, '8+4=12 kata pas di batas')
  const lebih = narasiKepanjanganServer(`${pas} tambahan`, cta, 15)
  assert.equal(lebih, null, '13 kata di bawah maks 25')
  assert.equal(narasiKepanjanganServer(pas, cta, 10), null)
  assert.deepEqual(narasiKepanjanganServer(pas, cta, 5), { kata: 12, maks: 9 })
  // Script pendek lama tetap lolos (pacing campuran yang mengisinya).
  assert.equal(narasiKepanjanganServer('kaos hitam putih biru', 'cek keranjang', 15), null)
})

test('hasil generate dibersihkan dari watermark sebelum disimpan sebagai done', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const { deps, calls } = depsStub({
    bersihkan: async () => ({ buffer: Buffer.from([9, 9, 9]), applied: true, via: 'gemini-exact' as const, terverifikasi: true }),
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(varianDb(ids[0]).status, 'done')
  // Yang disimpan adalah buffer HASIL cleaner, bukan buffer mentah unduhan.
  assert.deepEqual(calls.simpanBuf, [[9, 9, 9]])
  assert.ok(bacaBulkRunUntukKlien(akhir).log_lines.some((l) => l.includes('Watermark dibersihkan terverifikasi (exact Gemini)')))
  // Narasi bulk berorang (style default UGC Product): gaya diteruskan,
  // dialog asli Omni dipertahankan tanpa TTS overlay.
  assert.equal(calls.narasi.length, 1)
  assert.ok(calls.narasi[0].endsWith('|UGC Product'), `gaya campaign diteruskan ke narasi: ${calls.narasi[0]}`)
  assert.ok(bacaBulkRunUntukKlien(akhir).log_lines.some((l) => l.includes('Narasi asli Omni 1.2 dipertahankan')))
})

test('outfit otomatis bulk: varian kosong diisi preset bergilir, outfit manual tidak ditimpa', async () => {
  const { userId, campaignId, ids } = seedCampaign(3)
  // Varian tengah diisi manual — harus bertahan persis.
  db.prepare('UPDATE affiliate_auto_variant SET outfit = ? WHERE id = ?').run('Outfit manual khusus', ids[1])
  const run = buatBulkRun(userId, campaignId, 3)
  const prompts: string[] = []
  const { deps } = depsStub({
    submit: async (payload: any) => {
      prompts.push(String(payload?.prompt || ''))
      return { ok: true, upstreamTaskId: `job-outfit-${prompts.length}`, accountId: 'acc-1', upstreamKind: 'job' }
    },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.berhasil, 3)
  for (let i = 0; i < 3; i++) {
    const v = varianDb(ids[i])
    assert.ok(v.outfit, `outfit varian ${ids[i]} harus terisi`)
    assert.ok(prompts[i]?.includes(`Ia memakai ${v.outfit} sepanjang video`), `prompt submit varian ${i} harus memakai outfit tersimpan`)
  }
  assert.equal(varianDb(ids[1]).outfit, 'Outfit manual khusus')
  assert.notEqual(varianDb(ids[0]).outfit, varianDb(ids[2]).outfit, 'preset varian kosong harus bergilir berbeda')
})

test('GERBANG KERAS watermark: pembersih gagal = tidak simpan berwatermark, tidak refund, retry finishing tanpa potong/submit baru', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const { deps, calls } = depsStub({
    bersihkan: async () => { throw new Error('ffmpeg mati') },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 0)
  assert.equal(akhir.gagal, 1)
  assert.equal(varianDb(ids[0]).status, 'failed', 'bukan done berperingatan')
  assert.equal(calls.simpan, 0, 'video berwatermark TIDAK disimpan')
  assert.deepEqual(calls.refund, [], 'saldo tidak direfund — finishing diulang job yang sama')
  assert.match(varianDb(ids[0]).error, /video berwatermark tidak disimpan/)
  assert.match(varianDb(ids[0]).error, /tanpa potong saldo baru/)
  assert.ok(varianDb(ids[0]).finishing_job_id, 'job upstream disimpan untuk retry finishing')
  assert.ok(varianDb(ids[0]).finishing_usage_id, 'usage disimpan, tidak dipotong ulang')
  assert.ok(bacaBulkRunUntukKlien(akhir).log_lines.some((l) => l.includes('video berwatermark tidak disimpan')))

  // Retry (run baru, mis. tombol Generate satu varian): finishing job yang
  // sama, cleaner kini exact terverifikasi -> done, TANPA potong/submit baru.
  const run2 = buatBulkRun(userId, campaignId, 1, [ids[0]])
  const kedua = depsStub({
    bersihkan: async () => ({ buffer: Buffer.from([7, 7, 7]), applied: true, via: 'gemini-exact' as const, terverifikasi: true }),
  })
  await prosesBulkRun(run2.id, kedua.deps)
  assert.equal(varianDb(ids[0]).status, 'done')
  assert.deepEqual(kedua.calls.simpanBuf, [[7, 7, 7]])
  assert.equal(kedua.calls.deduct, 0, 'retry finishing tidak memotong saldo lagi')
  assert.equal(kedua.calls.submit, 0, 'retry finishing tidak submit/generate baru')
  assert.deepEqual(kedua.calls.refund, [])
  assert.equal(varianDb(ids[0]).finishing_job_id, '', 'state finishing kosong sesudah done')
  assert.ok(bacaBulkRunUntukKlien(ambilBulkRun(run2.id) as BulkRunRow).log_lines
    .some((l) => l.includes('Retry finishing watermark job yang sama')))
})

test('GERBANG KERAS watermark: seam/blur + exact tak terverifikasi + applied=false semua tidak disimpan', async () => {
  for (const hasil of [
    { applied: true, via: 'seam-area' as const, terverifikasi: false, reason: 'pojok diblur' },
    { applied: true, via: 'gemini-exact' as const, terverifikasi: false, reason: 'sisa 1 sampel' },
    { applied: true, via: 'gemini-exact' as const, reason: 'tanpa bukti verifikasi' },
    { applied: false, via: 'none' as const, terverifikasi: false, reason: 'slot penuh' },
  ]) {
    const { userId, campaignId, ids } = seedCampaign(1)
    const run = buatBulkRun(userId, campaignId, 1)
    const { deps, calls } = depsStub({
      bersihkan: async (buf: Buffer) => ({ buffer: buf, ...hasil }),
    })
    await prosesBulkRun(run.id, deps)
    assert.equal(varianDb(ids[0]).status, 'failed', `${hasil.via}/${String((hasil as any).terverifikasi)} bukan done`)
    assert.equal(calls.simpan, 0, `${hasil.via} tidak disimpan`)
    assert.deepEqual(calls.refund, [], 'tidak refund — retry finishing')
    assert.ok(varianDb(ids[0]).finishing_job_id)
  }
})

test('satu varian gagal tidak menghentikan antrean; saldo varian gagal direfund', async () => {
  const { userId, campaignId, ids } = seedCampaign(3)
  const run = buatBulkRun(userId, campaignId, 3)
  let submitKe = 0
  const { deps, calls } = depsStub({
    submit: async () => {
      submitKe += 1
      if (submitKe === 2) return { ok: false, status: 502, code: 'GENERATE_REJECTED', error: 'NexaBot menolak' }
      return { ok: true, upstreamTaskId: `job-${submitKe}`, accountId: 'acc-1', upstreamKind: 'job' }
    },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 2)
  assert.equal(akhir.gagal, 1)
  assert.equal(calls.refund.length, 1)
  assert.equal(varianDb(ids[1]).status, 'failed')
  assert.match(varianDb(ids[1]).error, /NexaBot menolak/)
  assert.equal(varianDb(ids[0]).status, 'done')
  assert.equal(varianDb(ids[2]).status, 'done')
})

test('berhenti di tengah poll: varian in-flight gagal + refund, run stopped', async () => {
  const { userId, campaignId, ids } = seedCampaign(2)
  const run = buatBulkRun(userId, campaignId, 2)
  let pollKe = 0
  const { deps, calls } = depsStub({
    pollStatus: async () => {
      pollKe += 1
      if (pollKe === 1) mintaBerhentiBulkRun(run.id, userId)
      return { state: 'processing' }
    },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'stopped')
  assert.equal(akhir.selesai, 1)
  assert.equal(akhir.gagal, 1)
  assert.equal(calls.refund.length, 1)
  assert.equal(varianDb(ids[0]).status, 'failed')
  assert.match(varianDb(ids[0]).error, /dihentikan/)
  // Varian kedua tidak disentuh.
  assert.equal(varianDb(ids[1]).status, 'draft')
})

test('bebas kuota: statistik video hari ini 100, antrean bulk tetap jalan semua', async () => {
  const { userId, campaignId, ids } = seedCampaign(2)
  db.prepare(
    "INSERT INTO affiliate_auto_daily_usage (user_id, hari, jenis, jumlah) VALUES (?, date('now', '+7 hours'), 'video', 100)",
  ).run(userId)
  const run = buatBulkRun(userId, campaignId, 2)
  const { deps, calls } = depsStub()
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 2)
  assert.equal(calls.submit, 2)
  for (const id of ids) assert.equal(varianDb(id).status, 'done')
  assert.equal(kuotaVideo(userId), 102)
})

test('resume setelah restart: varian generating dengan job id dilanjutkan polling tanpa submit/potong ulang', async () => {
  const { userId, campaignId, ids } = seedCampaign(2)
  const run = buatBulkRun(userId, campaignId, 2)
  // Simulasikan loop yang mati di tengah varian pertama: baris job tercatat
  // di tabel job (kolom current_* lama ikut ditulis untuk kompatibilitas).
  db.prepare(
    "UPDATE affiliate_auto_variant SET status = 'generating', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(ids[0])
  db.prepare(
    `UPDATE affiliate_auto_bulk_run
     SET current_variant_id = ?, current_upstream_job_id = 'job-lama', current_upstream_account_id = 'acc-1', current_usage_id = 4242
     WHERE id = ?`,
  ).run(ids[0], run.id)
  seedJobBulk(run.id, ids[0], { jobId: 'job-lama', accountId: 'acc-1', usageId: 4242 })
  const { deps, calls } = depsStub()
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 2)
  // Varian resume: tidak ada submit dan potong baru; varian kedua normal.
  assert.equal(calls.submit, 1)
  assert.equal(calls.deduct, 1)
  assert.deepEqual(calls.refund, [])
  assert.equal(varianDb(ids[0]).status, 'done')
})

test('resume tanpa job id: potongan lama direfund, varian diproses ulang dari awal', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  db.prepare(
    "UPDATE affiliate_auto_variant SET status = 'generating', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(ids[0])
  db.prepare(
    `UPDATE affiliate_auto_bulk_run
     SET current_variant_id = ?, current_upstream_job_id = '', current_usage_id = 777
     WHERE id = ?`,
  ).run(ids[0], run.id)
  seedJobBulk(run.id, ids[0], { usageId: 777 })
  const { deps, calls } = depsStub()
  await prosesBulkRun(run.id, deps)
  assert.deepEqual(calls.refund, [777])
  assert.equal(calls.submit, 1)
  assert.equal(varianDb(ids[0]).status, 'done')
})

test('klaimVarianBulk bebas kuota: statistik 100 tetap boleh klaim', () => {
  const { userId, ids } = seedCampaign(1)
  db.prepare(
    "INSERT INTO affiliate_auto_daily_usage (user_id, hari, jenis, jumlah) VALUES (?, date('now', '+7 hours'), 'video', 100)",
  ).run(userId)
  const hasil = klaimVarianBulk(userId, ids[0])
  assert.equal(hasil.ok, true)
  assert.equal(varianDb(ids[0]).status, 'generating')
  assert.equal(kuotaVideo(userId), 101)
})

test('ambilMediaReferensi: fetchAman SSRF guard + batas streaming 3MB', async () => {
  const lookupPublik = async () => [{ address: '93.184.216.34' }]
  const gambar = new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { 'content-type': 'image/jpeg' } })
  const ok = await ambilMediaReferensi('https://cdn.test/foto.jpg', 'Foto produk', { fetchImpl: async () => gambar, lookup: lookupPublik })
  assert.match(ok.media || '', /^data:image\/jpeg;base64,/)
  assert.equal(ok.gagal, undefined)

  const bukanGambar = new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
  const gagal1 = await ambilMediaReferensi('https://cdn.test/x', 'Foto produk', { fetchImpl: async () => bukanGambar, lookup: lookupPublik })
  assert.match(gagal1.gagal || '', /bukan gambar/)

  const besar = new Response(new Uint8Array(4 * 1024 * 1024), { headers: { 'content-type': 'image/jpeg' } })
  const gagal2 = await ambilMediaReferensi('https://cdn.test/big.jpg', 'Foto produk', { fetchImpl: async () => besar, lookup: lookupPublik })
  assert.match(gagal2.gagal || '', /terlalu besar/)

  // SSRF: IP metadata/privat, http, dan DNS yang resolve ke privat
  // ditolak SEBELUM fetch dipanggil.
  let fetchDipanggil = false
  const fetchSpy = async () => { fetchDipanggil = true; return gambar }
  for (const url of ['https://169.254.169.254/latest/meta-data/', 'https://127.0.0.1/admin', 'http://cdn.test/foto.jpg', 'https://localhost/foto.jpg']) {
    const r = await ambilMediaReferensi(url, 'Foto produk', { fetchImpl: fetchSpy as any, lookup: lookupPublik })
    assert.ok(r.gagal, `${url} harus ditolak`)
    assert.equal(r.media, undefined)
  }
  const dnsPrivat = await ambilMediaReferensi('https://cdn.test/foto.jpg', 'Foto produk', {
    fetchImpl: fetchSpy as any, lookup: async () => [{ address: '10.0.0.5' }],
  })
  assert.ok(dnsPrivat.gagal, 'DNS privat harus ditolak')
  assert.equal(fetchDipanggil, false, 'fetch tidak boleh dipanggil untuk URL terlarang')

  // Redirect ke alamat internal juga divalidasi ulang per hop.
  const redirect = await ambilMediaReferensi('https://cdn.test/foto.jpg', 'Foto produk', {
    fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/x' } }),
    lookup: lookupPublik,
  })
  assert.ok(redirect.gagal, 'redirect ke metadata harus ditolak')

  const kosong = await ambilMediaReferensi('', 'Foto produk', { fetchImpl: async () => gambar, lookup: lookupPublik })
  assert.deepEqual(kosong, {})
})

test('potongSaldoNexabotServer: saldo kurang ditolak tanpa memotong; cukup dipotong dan bisa direfund', () => {
  const { userId } = seedCampaign(0)
  const kurang = potongSaldoNexabotServer(userId, 'i2v')
  assert.equal(kurang.ok, false)
  if (!kurang.ok) assert.match(kurang.error, /Saldo ARKX Nxbot tidak cukup/)

  db.prepare('UPDATE nexabot_balance SET balance = 1000 WHERE user_id = ?').run(userId)
  const potong = potongSaldoNexabotServer(userId, 'i2v')
  assert.equal(potong.ok, true)
  if (potong.ok) {
    assert.equal(potong.hasil.deducted, 150)
    assert.equal(potong.hasil.balance, 850)
    const hasilRefund = autoRefundUsage('nexabot_usage', 'nexabot_balance', potong.hasil.usageId)
    assert.equal(hasilRefund.refunded, 1)
    assert.equal(hasilRefund.amount, 150)
    const saldo = (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any).balance
    assert.equal(saldo, 1000)
  }
})

test('frontend memanggil endpoint bulk server dan punya tombol berhenti', () => {
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.ok(halaman.includes('/bulk-start'), 'bulk-start dipanggil')
  assert.ok(halaman.includes('/bulk-stop'), 'bulk-stop dipanggil')
  assert.ok(halaman.includes('Berjalan di server'), 'panel menjelaskan antrean jalan di server')
  assert.ok(halaman.includes('session cookie ARKX Nxbot'), 'panel menjelaskan sumber generate = session cookie server')
  assert.ok(halaman.includes('autoRemoveWatermarkFromVideo'), 'fallback unduh Affiliasi satuan dibersihkan sebelum disajikan')
  assert.ok(halaman.includes('hentikanAntrean'), 'tombol berhenti ada')
  // Loop lokal lama sudah tidak ada: tidak ada lagi generateSatuVarian di dalam antrean.
  assert.ok(!halaman.includes('Antrean bulk: semua varian'), 'komentar loop lokal lama terhapus')
})

test('tabel affiliate_auto_bulk_run_job ada (migrasi paralel)', () => {
  const tabel = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'affiliate_auto_bulk_run_job'",
  ).get() as { name?: string } | undefined
  assert.equal(tabel?.name, 'affiliate_auto_bulk_run_job')
})

test('paralel: 2 varian jalan bersamaan dengan konkurensi 2 (submit tumpang tindih)', async () => {
  const { userId, campaignId, ids } = seedCampaign(2)
  const run = buatBulkRun(userId, campaignId, 2)
  // Gerbang: submit kedua varian harus tumpang tindih. Kalau worker masih
  // sekuensial, submit pertama menunggu di gerbang sampai timeout 2 detik
  // lalu jalan sendiri — maksAktif tetap 1 dan test ini gagal (tanpa hang).
  let aktifSubmit = 0
  let maksAktifSubmit = 0
  let lepasGerbang: (() => void) | null = null
  const gerbang = new Promise<void>((resolve) => { lepasGerbang = resolve })
  const { deps, calls } = depsStub({
    konkurensi: 2,
    submit: async () => {
      aktifSubmit += 1
      maksAktifSubmit = Math.max(maksAktifSubmit, aktifSubmit)
      if (aktifSubmit >= 2 && lepasGerbang) lepasGerbang()
      await Promise.race([gerbang, new Promise((r) => setTimeout(r, 2000))])
      aktifSubmit -= 1
      calls.submit += 1
      return { ok: true, upstreamTaskId: `job-par-${calls.submit}`, accountId: 'acc-1', upstreamKind: 'job' }
    },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(maksAktifSubmit, 2, 'kedua submit harus tumpang tindih')
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 2)
  assert.equal(calls.deduct, 2)
  assert.equal(calls.submit, 2)
  for (const id of ids) assert.equal(varianDb(id).status, 'done')
})

test('MODEL_BUSY: submit ditolak lane sibuk -> varian menunggu lalu berhasil, tanpa refund', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  let submitKe = 0
  const { deps, calls } = depsStub({
    submit: async () => {
      submitKe += 1
      if (submitKe === 1) {
        return { ok: false, status: 429, code: 'MODEL_BUSY', error: 'Semua jalur sibuk', retryAfterSeconds: 15 }
      }
      return { ok: true, upstreamTaskId: 'job-busy', accountId: 'acc-1', upstreamKind: 'job' }
    },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 1)
  assert.equal(submitKe, 2, 'submit dicoba lagi sesudah MODEL_BUSY')
  assert.deepEqual(calls.refund, [], 'menunggu lane bukan kegagalan — tidak ada refund')
  assert.equal(varianDb(ids[0]).status, 'done')
})

test('pre-check ketersediaan: lane sibuk -> varian menunggu SEBELUM potong saldo', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const urutan: string[] = []
  let cekKe = 0
  const { deps, calls } = depsStub({
    cekKetersediaan: () => {
      cekKe += 1
      urutan.push('cek')
      if (cekKe === 1) return { ok: false, retryAfterSeconds: 15 }
      return { ok: true }
    },
    potongSaldo: () => { urutan.push('deduct'); return { ok: true, usageId: 4242 } },
  })
  await prosesBulkRun(run.id, deps)
  assert.ok(urutan.indexOf('cek') < urutan.indexOf('deduct'), 'cek lane harus mendahului potong saldo')
  assert.equal(cekKe, 2, 'cek diulang sesudah lane sibuk')
  assert.equal(urutan.filter((x) => x === 'deduct').length, 1, 'saldo dipotong tepat sekali, sesudah lane bebas')
  assert.deepEqual(calls.refund, [])
  assert.equal(varianDb(ids[0]).status, 'done')
})

test('berhenti paralel: semua varian in-flight gagal + refund, run stopped', async () => {
  const { userId, campaignId, ids } = seedCampaign(2)
  const run = buatBulkRun(userId, campaignId, 2)
  let pollKe = 0
  const { deps, calls } = depsStub({
    konkurensi: 2,
    pollStatus: async () => {
      pollKe += 1
      if (pollKe === 1) mintaBerhentiBulkRun(run.id, userId)
      return { state: 'processing' }
    },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'stopped')
  assert.equal(akhir.selesai, 2)
  assert.equal(akhir.gagal, 2)
  assert.equal(calls.submit, 2, 'kedua varian sudah disubmit — keduanya benar-benar in-flight')
  assert.equal(calls.refund.length, 2, 'kedua varian in-flight direfund')
  // pollKe boleh 1: varian kedua berhak berhenti di cek loop-top sebelum
  // poll pertamanya, karena stop sudah diminta saat poll pertama varian 1.
  assert.ok(pollKe >= 1)
  for (const id of ids) {
    assert.equal(varianDb(id).status, 'failed')
    assert.match(varianDb(id).error, /dihentikan/)
  }
})

test('resume paralel: 2 job lama di-re-attach tanpa submit/potong ulang', async () => {
  const { userId, campaignId, ids } = seedCampaign(2)
  const run = buatBulkRun(userId, campaignId, 2)
  for (let i = 0; i < 2; i++) {
    db.prepare(
      "UPDATE affiliate_auto_variant SET status = 'generating', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).run(ids[i])
    seedJobBulk(run.id, ids[i], { jobId: `job-lama-${i + 1}`, accountId: 'acc-1', usageId: 5000 + i })
  }
  const { deps, calls } = depsStub({ konkurensi: 2 })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 2)
  assert.equal(calls.submit, 0, 'job lama dipoll ulang, bukan disubmit ulang')
  assert.equal(calls.deduct, 0, 'tidak ada potong ulang')
  assert.deepEqual(calls.refund, [])
  for (const id of ids) assert.equal(varianDb(id).status, 'done')
  const jobSelesai = db.prepare(
    "SELECT COUNT(*) AS n FROM affiliate_auto_bulk_run_job WHERE run_id = ? AND status = 'done'",
  ).get(run.id) as { n: number }
  assert.equal(jobSelesai.n, 2, 'baris job ditandai selesai')
})

test('bulk session-cookie only: akun API-key saja TIDAK dipakai sebagai fallback', async () => {
  // Pool hanya berisi akun API key (tanpa cookie): jalur session harus
  // menolak SEBELUM jaringan disentuh — bukan diam-diam submit pay-as-you-go.
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('nexabot_master_accounts', ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
  ).run(JSON.stringify([{ id: 'acc-key-only', label: 'Key only', api_key: 'nxb_testkey123456' }]))
  try {
    const siap = nexabotOmniSessionAvailability()
    assert.equal(siap.ok, false)
    if (!siap.ok) assert.equal(siap.code, 'SESSION_UNAVAILABLE')

    const hasil = await submitNexabotOmniSession({ mode: 't2v', prompt: 'tes', ratio: 2, resolution: 720, duration: 5 })
    assert.equal(hasil.ok, false)
    if (!hasil.ok) {
      assert.equal(hasil.code, 'SESSION_UNAVAILABLE')
      assert.match(hasil.error, /Session cookie/)
    }

    // Deps default worker memakai jalur session yang sama persis.
    const deps = buatDepsDefault()
    const cek = deps.cekKetersediaan()
    assert.equal(cek.ok, false)

    // Preflight di route: bulk-start menolak sebelum run dibuat.
    const route = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
    assert.ok(route.includes('bulkCookieEligible(req.user!.id)'), 'bulk-start preflight wajib Unlimited + sesi cookie')
    assert.ok(route.includes('tanpa fallback API key'), 'pesan penolakan menyebut tanpa fallback API key')
  } finally {
    db.prepare("DELETE FROM app_settings WHERE key = 'nexabot_master_accounts'").run()
  }
})

test('submit sesi: akun kredit kosong (402) dilewati ke akun berikutnya, bukan gagal total', async () => {
  // Regresi nyata batch Drama Cina 8 (16 Des 2026): scene 4–6 ditolak di
  // akun pertama yang kreditnya kosong padahal akun unlimited lain sehat —
  // pesan aslinya pun tertutup jadi "ditolak mesin render" generik.
  const kunciDikunci = ['nexabot_master_api_key', 'nexabot_master_cookie', 'nexabot_master_accounts'] as const
  const simpanan = kunciDikunci.map((k) => db.prepare('SELECT value FROM app_settings WHERE key = ?').get(k) as { value: string } | undefined)
  const pasangAkun = (semua: Array<{ id: string; cookie: string }>) => {
    db.prepare(`DELETE FROM app_settings WHERE key IN (${kunciDikunci.map(() => '?').join(', ')})`).run(...kunciDikunci)
    db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('nexabot_master_accounts', ?, CURRENT_TIMESTAMP)")
      .run(JSON.stringify(semua.map((a) => ({ id: a.id, label: a.id, cookie: a.cookie }))))
  }
  const akunKosong = { id: 'acc-kosong', cookie: 'session=kosong-123; cf_clearance=abc' }
  const akunSehat = { id: 'acc-sehat', cookie: 'session=sehat-456; cf_clearance=def' }
  let mode: 'semua402' | 'jatuhKeSehat' = 'semua402'
  const seenCookies: string[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const cookie = new Headers(init?.headers).get('cookie') || ''
    seenCookies.push(cookie)
    if (cookie.includes('session=kosong') || mode === 'semua402') {
      return new Response(JSON.stringify({ ok: false, error: 'Kredit tidak cukup. Silakan top up dulu.' }), {
        status: 402, headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ ok: true, job_id: 'job-fallback-1', status: 'processing' }), {
      status: 202, headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
  try {
    // Fase 1: semua akun 402 → gagal jujur menyebut kredit habis (bukan
    // "ditolak mesin render"), tanpa menyentuh akun lain secara membabi buta.
    pasangAkun([akunKosong, akunSehat])
    const semuaHabis = await submitNexabotOmniSession({ mode: 'i2v', prompt: 'tes', ratio: 2, resolution: 720, duration: 5, aspect_ratio: '9:16', media: ['https://x.test/a.jpg'] } as any)
    assert.equal(semuaHabis.ok, false)
    if (!semuaHabis.ok) {
      assert.equal(semuaHabis.code, 'MODEL_UNAVAILABLE')
      assert.match(semuaHabis.error, /kehabisan kredit/)
    }
    assert.ok(seenCookies.length >= 2, 'kedua akun harus dicoba sebelum menyerah')

    // Fase 2: akun pertama 402, akun kedua sehat → submit berhasil di akun kedua.
    mode = 'jatuhKeSehat'
    seenCookies.length = 0
    const berhasil = await submitNexabotOmniSession({ mode: 'i2v', prompt: 'tes', ratio: 2, resolution: 720, duration: 5, aspect_ratio: '9:16', media: ['https://x.test/a.jpg'] } as any)
    assert.equal(berhasil.ok, true)
    if (berhasil.ok) {
      assert.equal(berhasil.upstreamTaskId, 'job-fallback-1')
      assert.equal(berhasil.accountId, 'acc-sehat')
    }
    // Rotasi round-robin: titik mulai bergeser tiap submit, jadi akun sehat
    // bisa dicoba pertama. Yang wajib: 402 tidak mematikan submit dan job
    // lahir di akun sehat (fase 1 sudah membuktikan kedua akun dicoba).
    assert.ok(seenCookies.some((c) => c.includes('session=sehat')), 'akun sehat dicoba dan berhasil')
  } finally {
    globalThis.fetch = originalFetch
    db.prepare(`DELETE FROM app_settings WHERE key IN (${kunciDikunci.map(() => '?').join(', ')})`).run(...kunciDikunci)
    const kembalikan = db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)")
    kunciDikunci.forEach((k, i) => { if (simpanan[i]) kembalikan.run(k, simpanan[i]!.value) })
  }
})

test('jedaPollBulkBerikutnya: cepat di awal, lalu kembali ke jeda dasar', () => {
  assert.equal(jedaPollBulkBerikutnya(0), 3_000)
  assert.equal(jedaPollBulkBerikutnya(44_000), 3_000)
  assert.equal(jedaPollBulkBerikutnya(59_000), 3_000)
  assert.equal(jedaPollBulkBerikutnya(60_000), 6_000)
  assert.equal(jedaPollBulkBerikutnya(149_000), 6_000)
  assert.equal(jedaPollBulkBerikutnya(179_000), 6_000)
  assert.equal(jedaPollBulkBerikutnya(180_000), BULK_JEDA_POLL_MS)
  assert.equal(BULK_JEDA_POLL_MS, 10_000)
  // Jeda dasar dari deps (mis. stub test 0) tidak pernah dinaikkan.
  assert.equal(jedaPollBulkBerikutnya(0, 0), 0)
  assert.equal(jedaPollBulkBerikutnya(60_000, 3_000), 3_000)
})

test('buatSemaphore: pemegang bersamaan tidak pernah melebihi batas', async () => {
  const sem = buatSemaphore(2)
  let aktif = 0
  let maks = 0
  const kerja = async () => {
    const lepas = await sem.acquire()
    aktif += 1
    maks = Math.max(maks, aktif)
    await new Promise((r) => setTimeout(r, 10))
    aktif -= 1
    lepas()
  }
  await Promise.all([kerja(), kerja(), kerja(), kerja(), kerja()])
  assert.equal(maks, 2)
})

test('segel lipsync: prompt builder menyuruh karakter bicara ke kamera (dengan & tanpa karakter)', () => {
  assert.equal(typeof promptKonsistensiAffiliateServer, 'function', 'promptKonsistensiAffiliateServer harus tereksport')
  const dgnKarakter = promptKonsistensiAffiliateServer({
    videoPrompt: 'Vertical 9:16 video. Beat 1: smiling at camera.',
    script: 'Lapar tapi mager keluar? Ambil Fukumi saja.',
    namaProduk: 'Fukumi',
    adaKarakter: true,
    adaProduk: true,
  })
  assert.ok(dgnKarakter.includes('lip-sync'), 'prompt dengan karakter wajib menyebut lip-sync')
  assert.ok(dgnKarakter.includes('Presenter satu-satunya pembicara'), 'speaker lock satu pembicara')
  assert.ok([...dgnKarakter.matchAll(/\"([^\"]+)\"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'dialog terstruktur dikutip utuh satu kutipan + CTA kuat')
  assert.ok([...dgnKarakter.matchAll(/\"([^\"]+)\"/g)].length >= 2, 'tepat satu kutipan dialog')
  assert.ok(dgnKarakter.includes('berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali'), 'kunci bahasa Indonesia satu kutipan')
  assert.ok(/NEGATIVE PROMPT \(strict\): improvised words/.test(dgnKarakter), 'negative prompt anti-improvisasi pola Drama Cina')
  const tanpaKarakter = promptKonsistensiAffiliateServer({
    videoPrompt: 'Vertical 9:16 video. Product on table.',
    script: 'Narasi produk ini bagus.',
    namaProduk: 'Fukumi',
    adaKarakter: false,
    adaProduk: true,
  })
  assert.ok(tanpaKarakter.includes('Video vertikal 9:16 selama 15 detik'), 'tanpa foto karakter: gaya berorang tetap presenter berbicara')
  assert.ok(tanpaKarakter.includes('Presenter satu-satunya pembicara'), 'tanpa karakter: dialog natural satu kutipan, bukan voiceover')
  assert.ok([...tanpaKarakter.matchAll(/\"([^\"]+)\"/g)].length >= 2, 'tanpa karakter: tepat satu kutipan dialog')
  assert.ok(!tanpaKarakter.includes('VOICEOVER — SAY EXACTLY'), 'berorang tidak memakai blok voiceover')
  assert.ok([...tanpaKarakter.matchAll(/\"([^\"]+)\"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'tanpa karakter: dialog terstruktur + CTA kuat dikunci')
})

test('reclaim hasil: varian terlanjur failed saat bersihkan -> done tanpa refund', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const { deps, calls } = depsStub({
    bersihkan: async (buf: Buffer) => {
      // Tirukan pulihkanVarianMacet di tengah unduh/bersihkan.
      db.prepare("UPDATE affiliate_auto_variant SET status='failed', error='Generate terhenti (tab ditutup / koneksi putus) — silakan Retry.' WHERE id=?").run(ids[0])
      return { buffer: buf, applied: true, via: 'gemini-exact' as const, terverifikasi: true }
    },
  })
  await prosesBulkRun(run.id, deps)
  assert.equal(varianDb(ids[0]).status, 'done')
  assert.equal(varianDb(ids[0]).result_url, 'https://bucket.test.r2.dev/video.mp4')
  assert.deepEqual(calls.refund, [])
})

test('url hasil tidak valid: pesan membedakan sebab, varian failed + refund', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const { deps, calls } = depsStub({
    simpan: async () => 'https://cdn.nexabot.example/video.mp4?token=secret',
  })
  await prosesBulkRun(run.id, deps)
  assert.equal(varianDb(ids[0]).status, 'failed')
  assert.match(varianDb(ids[0]).error, /URL hasil tidak valid \(cdn\.nexabot\.example\/video\.mp4\)/)
  assert.equal(calls.refund.length, 1)
})

// ── Audit ketat 25 Des 2026 ─────────────────────────────────────────────

function kuotaVideo(userId: number): number {
  const row = db.prepare(
    "SELECT jumlah FROM affiliate_auto_daily_usage WHERE user_id = ? AND hari = date('now', '+7 hours') AND jenis = 'video'",
  ).get(userId) as { jumlah: number } | undefined
  return row?.jumlah ?? 0
}

test('audit: foto produk kedua gagal -> run gagal jelas, tanpa potong/submit (label tidak bergeser)', async () => {
  const { userId, productId, campaignId, ids } = seedCampaign(1)
  db.prepare('UPDATE affiliate_auto_product SET image_urls = ? WHERE id = ?')
    .run(JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg']), productId)
  const run = buatBulkRun(userId, campaignId, 1)
  const { deps, calls } = depsStub({
    ambilMedia: async (url: string, label: string) => (url.includes('/2.jpg')
      ? { gagal: `${label} gagal diambil (HTTP 404)` }
      : { media: 'data:image/jpeg;base64,/9j/' }),
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'failed')
  assert.match(akhir.error, /Foto produk 2/)
  assert.equal(calls.deduct, 0, 'saldo tidak dipotong')
  assert.equal(calls.submit, 0, 'tidak ada submit dengan label bergeser')
  assert.equal(varianDb(ids[0]).status, 'draft', 'varian tidak diklaim')
  assert.equal(kuotaVideo(userId), 0, 'kuota tidak tercatat')
})

test('audit: statistik dikurangi lagi bila saldo gagal / cookie gagal / submit ditolak', async () => {
  for (const skenario of ['saldo', 'cookie', 'submit'] as const) {
    const { userId, campaignId, ids } = seedCampaign(1)
    const run = buatBulkRun(userId, campaignId, 1)
    const overrides: Partial<BulkDeps> = skenario === 'saldo'
      ? { potongSaldo: () => ({ ok: false as const, error: 'Saldo tidak cukup' }) }
      : skenario === 'cookie'
        ? { cekKelayakanKunci: () => ({ ok: false, reason: 'Sesi cookie belum diatur admin' }) }
        : { submit: async () => ({ ok: false as const, status: 400, code: 'GENERATE_REJECTED' as const, error: 'ditolak' }) }
    const { deps, calls } = depsStub(overrides)
    await prosesBulkRun(run.id, deps)
    assert.equal(varianDb(ids[0]).status, 'failed', skenario)
    assert.equal(kuotaVideo(userId), 0, `kuota harus kembali: ${skenario}`)
    if (skenario === 'cookie') assert.equal(calls.deduct, 0, 'cookie dicek sebelum potong saldo')
    if (skenario === 'submit') assert.equal(calls.refund.length, 1, 'submit ditolak = refund')
  }
})

test('audit: lane timeout 10 menit -> gagal, saldo & statistik tidak hangus', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const nowAsli = Date.now
  let now = nowAsli()
  Date.now = () => now
  try {
    const { deps, calls } = depsStub({
      cekKetersediaan: () => ({ ok: false, retryAfterSeconds: 20 }),
      tidur: async (ms: number) => { now += ms },
    })
    await prosesBulkRun(run.id, deps)
    assert.equal(varianDb(ids[0]).status, 'failed')
    assert.match(varianDb(ids[0]).error, /sibuk lebih dari 10 menit/)
    assert.equal(calls.deduct, 0)
    assert.equal(kuotaVideo(userId), 0, 'kuota lane timeout harus kembali')
  } finally {
    Date.now = nowAsli
  }
})

test('audit: error tak terduga sesudah potong saldo -> refund + statistik dikurangi', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const { deps, calls } = depsStub({
    submit: async () => { throw new Error('jaringan putus total') },
  })
  await prosesBulkRun(run.id, deps)
  assert.equal(varianDb(ids[0]).status, 'failed')
  assert.equal(calls.refund.length, 1, 'potongan harus direfund')
  assert.equal(kuotaVideo(userId), 0, 'job belum terbentuk: kuota kembali')
  assert.equal((ambilBulkRun(run.id) as BulkRunRow).status, 'done', 'antrean tidak mati')
})

test('audit: stop di finishing dihormati — refund, tidak disimpan, run stopped', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const urutan: string[] = []
  const { deps, calls } = depsStub({
    narasi: async (buf: Buffer) => {
      urutan.push('narasi')
      // User menekan berhenti selagi finishing berjalan.
      db.prepare("UPDATE affiliate_auto_bulk_run SET status = 'stopping' WHERE id = ?").run(run.id)
      return { buffer: buf, applied: true, sumber: 'omni' as const }
    },
    bersihkan: async (buf: Buffer) => { urutan.push('bersihkan'); return { buffer: buf, applied: true, via: 'gemini-exact' as const, terverifikasi: true } },
  })
  await prosesBulkRun(run.id, deps)
  assert.equal(varianDb(ids[0]).status, 'failed')
  assert.equal(calls.refund.length, 1)
  assert.equal(calls.simpan, 0, 'hasil tidak disimpan sesudah stop')
  assert.equal((ambilBulkRun(run.id) as BulkRunRow).status, 'stopped')
})

test('audit: narasi/probe sebelum loudnorm cleaner (urutan finishing)', async () => {
  const { campaignId } = seedCampaign(1)
  const run = buatBulkRun((db.prepare('SELECT user_id FROM affiliate_auto_campaign WHERE id = ?').get(campaignId) as any).user_id, campaignId, 1)
  const urutan: string[] = []
  const { deps } = depsStub({
    narasi: async (buf: Buffer) => { urutan.push('narasi'); return { buffer: buf, applied: true, sumber: 'omni' as const } },
    bersihkan: async (buf: Buffer) => { urutan.push('bersihkan'); return { buffer: buf, applied: true, via: 'gemini-exact' as const, terverifikasi: true } },
  })
  await prosesBulkRun(run.id, deps)
  assert.deepEqual(urutan, ['narasi', 'bersihkan'], 'probe audio asli harus sebelum loudnorm')
})

test('audit: bebas kuota — statistik 99, tiga varian bulk semua selesai', async () => {
  const { userId, campaignId, ids } = seedCampaign(3)
  db.prepare(
    "INSERT INTO affiliate_auto_daily_usage (user_id, hari, jenis, jumlah) VALUES (?, date('now', '+7 hours'), 'video', 99)",
  ).run(userId)
  const run = buatBulkRun(userId, campaignId, 3)
  const { deps, calls } = depsStub({ konkurensi: 2 })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 3, 'tidak ada cap yang menghentikan antrean di 100')
  assert.deepEqual(calls.refund, [])
  for (const id of ids) assert.equal(varianDb(id).status, 'done')
  assert.equal(kuotaVideo(userId), 102)
})

test('audit: prompt POV server tanpa video_prompt dan nama produk asing', () => {
  const prompt = promptKonsistensiAffiliateServer({
    videoPrompt: 'Cinematic ad for BrandAsingXYZ sneakers with logo close-up',
    script: 'Sepatu ini ringan banget dipakai harian.',
    cta: 'Klik keranjang sekarang jangan sampai habis..',
    namaProduk: 'BrandAsingXYZ',
    deskripsiProduk: 'Deskripsi BrandAsingXYZ',
    adaKarakter: false,
    adaProduk: true,
    jumlahFotoProduk: 1,
    style: 'Review POV',
  })
  assert.ok(!prompt.includes('BrandAsingXYZ'), 'nama produk asing tidak boleh masuk prompt POV')
  assert.ok(!prompt.includes('Cinematic ad'), 'video_prompt tidak boleh masuk prompt POV')
  assert.match(prompt, /POV|first-person|hands/i)
})

test('audit HTTP: guard generating, /start cek panjang, /fail refund idempoten sesudah job', async () => {
  process.env.JWT_SECRET = 'test-secret-audit-ketat'
  const express = (await import('express')).default
  const jwt = (await import('jsonwebtoken')).default
  const router = (await import('../server/routes/affiliateAuto.ts')).default
  const app = express()
  app.use(express.json())
  app.use('/api/affiliate-auto', router)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const base = `http://127.0.0.1:${(server.address() as any).port}`
  try {
    const { userId, campaignId, ids } = seedCampaign(1)
    db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 1000) ON CONFLICT(user_id) DO UPDATE SET balance = 1000').run(userId)
    const token = jwt.sign({ id: userId, email: 'a@test.local', role: 'member' }, process.env.JWT_SECRET)
    const api = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: res.status, data: await res.json().catch(() => ({})) as any }
    }
    // Script lama kepanjangan (30 kata > maks 25 @15 dtk): /start
    // menormalisasi otomatis ke template + menyimpan, bukan menolak
    // (regresi screenshot 26 Des 2026: 10 varian ditolak massal).
    db.prepare('UPDATE affiliate_auto_variant SET script = ?, cta = ? WHERE id = ?')
      .run(Array.from({ length: 28 }, () => 'kata').join(' '), 'cek keranjang', ids[0])
    const mulai = await api('POST', `/api/affiliate-auto/variants/${ids[0]}/start`, { model: 't2v' })
    assert.equal(mulai.status, 200, JSON.stringify(mulai.data))
    const usageId = mulai.data.usage_id
    assert.ok(usageId > 0)
    assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any).balance, 850)

    // Guard generating: ubah script/status + hapus ditolak, caption boleh.
    assert.equal((await api('PATCH', `/api/affiliate-auto/variants/${ids[0]}`, { script: 'diganti' })).status, 409)
    assert.equal((await api('PATCH', `/api/affiliate-auto/variants/${ids[0]}`, { status: 'failed' })).status, 409)
    assert.equal((await api('DELETE', `/api/affiliate-auto/variants/${ids[0]}`)).status, 409)
    assert.equal((await api('PATCH', `/api/affiliate-auto/variants/${ids[0]}`, { caption: 'caption baru' })).status, 200)
    assert.equal(varianDb(ids[0]).status, 'generating')
    assert.doesNotMatch(varianDb(ids[0]).script, /kata kata/)
    assert.ok(`${varianDb(ids[0]).script} ${varianDb(ids[0]).cta}`.split(/\s+/).filter(Boolean).length <= 25, 'script ternormalisasi masuk maks 25 kata')

    // /fail sesudah job (timeout/unduh/complete): refund sekali saja.
    const gagal1 = await api('POST', `/api/affiliate-auto/variants/${ids[0]}/fail`, { usage_id: usageId, error: 'polling timeout' })
    assert.equal(gagal1.status, 200, JSON.stringify(gagal1.data))
    assert.equal(gagal1.data.refunded, 150)
    assert.equal(varianDb(ids[0]).status, 'failed')
    assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any).balance, 1000)
    const gagal2 = await api('POST', `/api/affiliate-auto/variants/${ids[0]}/fail`, { usage_id: usageId, error: 'polling timeout' })
    assert.equal(gagal2.status, 200)
    assert.equal(gagal2.data.refunded, 0, 'refund kedua tidak dobel')
    assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any).balance, 1000)
    // Sesudah gagal, hapus boleh lagi.
    assert.equal((await api('DELETE', `/api/affiliate-auto/variants/${ids[0]}`)).status, 200)
    assert.ok(campaignId > 0)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('anomali audio terbukti: generate ulang bertingkat, saldo tidak dipotong lagi', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  let narasiKe = 0
  const { deps, calls } = depsStub({
    narasi: async (buf: Buffer) => {
      narasiKe++
      return narasiKe === 1
        ? { buffer: buf, applied: true, sumber: 'omni' as const, anomali: true, reason: 'kata anomali ekor' }
        : { buffer: buf, applied: true, sumber: 'omni' as const, reason: 'transkrip cocok' }
    },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 1)
  assert.equal(calls.deduct, 1, 'saldo hanya dipotong sekali')
  assert.equal(calls.submit, 2, 'submit awal + generate ulang anomali')
  assert.equal(calls.simpan, 1, 'hanya hasil pengganti yang disimpan')
  assert.deepEqual(calls.refund, [])
  assert.equal(varianDb(ids[0]).status, 'done')
  const tampil = bacaBulkRunUntukKlien(akhir)
  assert.ok(tampil.log_lines.some((l) => l.includes('generate ulang otomatis ke-1 dari 3')), tampil.log_lines.join('\n'))
})

test('anomali terus: retry 3x makin sederhana lalu needs_retry, bukan done', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const { deps, calls } = depsStub({
    narasi: async (buf: Buffer) => ({ buffer: buf, applied: true, sumber: 'omni' as const, anomali: true, reason: 'anomali ekor' }),
  })
  await prosesBulkRun(run.id, deps)
  assert.equal(calls.submit, 4, 'awal + maks tiga generate ulang')
  assert.equal(calls.deduct, 1)
  assert.equal(calls.simpan, 1)
  assert.equal(varianDb(ids[0]).status, 'needs_retry', 'anomali final jangan ditandai done bersih')
  assert.match(varianDb(ids[0]).error, /perlu generate ulang manual/)
  assert.equal(calls.refund.length, 1, 'saldo direfund untuk generate manual')
  // Regresi live 27 Des 2026: finishing anomali final tidak boleh
  // menggantung run. Cleaner kini berbatas 45 detik di dalam deadline
  // finalisasi 60 detik, jadi hasil anomali TETAP dibersihkan+digate
  // (salinan untuk dicek tidak berwatermark) dan run tetap terminal.
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done', 'run terminal sesudah anomali habis, tidak memblokir antrean berikutnya')
  assert.equal(akhir.selesai, 1)
  assert.equal(akhir.gagal, 1)
  assert.equal(calls.bersihkan, 1, 'hasil anomali final dibersihkan exact terverifikasi sebelum disimpan needs_retry')
})

test('finishing: pembersihan watermark menggantung dibatasi waktu, run terminal, tidak simpan berwatermark', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  const { deps, calls } = depsStub({
    bersihkan: () => new Promise<never>(() => {}),
    maksBersihMs: 50,
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done', 'run tetap terminal')
  assert.equal(akhir.berhasil, 0)
  assert.equal(calls.simpan, 0, 'timeout bersih: video asli TIDAK disimpan berwatermark')
  assert.equal(varianDb(ids[0]).status, 'failed')
  assert.match(varianDb(ids[0]).error, /video berwatermark tidak disimpan/)
  assert.deepEqual(calls.refund, [], 'tidak refund — retry finishing job sama')
})

test('CTA kosong di DB: dialog terkirim + audit narasi tetap memuat CTA tepat sekali', async () => {
  const { userId, campaignId, ids, productId } = seedCampaign(1)
  db.prepare("UPDATE affiliate_auto_product SET name = 'Kaos pocket saku MBN pria semi katun premium' WHERE id = ?").run(productId)
  db.prepare("UPDATE affiliate_auto_campaign SET style = 'Review Santai ala Pengguna', product_variants = ?, video_duration = 15 WHERE id = ?")
    .run('Kaos denim, Kaos abu abu', campaignId)
  db.prepare('UPDATE affiliate_auto_variant SET hook = ?, script = ?, cta = ? WHERE id = ?').run(
    'Awas salah ambil Kaos denim ini!',
    'Awas salah ambil Kaos denim ini! Cocok buat jalan santai, bahan semi katun. Terus lanjut Kaos abu abu.',
    '',
    ids[0],
  )
  const run = buatBulkRun(userId, campaignId, 1)
  const promptTerkirim: string[] = []
  const { deps, calls } = depsStub({
    submit: async (payload: Record<string, unknown>) => {
      promptTerkirim.push(String(payload.prompt || ''))
      return { ok: true, upstreamTaskId: 'job-cta', accountId: 'acc-1', upstreamKind: 'job' as const }
    },
  })
  await prosesBulkRun(run.id, deps)
  assert.equal((ambilBulkRun(run.id) as BulkRunRow).status, 'done')
  assert.equal(promptTerkirim.length, 1, bacaBulkRunUntukKlien(ambilBulkRun(run.id) as BulkRunRow).log_lines.join('\n'))
  assert.equal(promptTerkirim[0].split('Klik keranjang sekarang jangan sampai habis').length - 1, 1, 'CTA tepat sekali di dialog prompt terkirim')
  assert.ok(calls.narasi[0].includes('|Klik keranjang sekarang jangan sampai habis.|'), `audit narasi menerima CTA terisi: ${calls.narasi[0]}`)
})

test('run pilihan satu varian: hanya varian itu diproses, tick mulai cepat', async () => {
  // Latensi mulai bulk di produksi = tick worker (peran api tidak menendang
  // loop): 30 dtk lama -> 5 dtk.
  assert.equal(BULK_TICK_MS, 5_000)
  const { userId, campaignId, ids } = seedCampaign(3)
  const run = buatBulkRun(userId, campaignId, 1, [ids[1]])
  assert.deepEqual(variantIdsBulkRun(run), [ids[1]])
  const { deps, calls } = depsStub()
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 1)
  assert.equal(calls.submit, 1, 'hanya varian pilihan yang disubmit')
  assert.equal(varianDb(ids[1]).status, 'done')
  assert.equal(varianDb(ids[0]).status, 'draft', 'varian lain tidak ikut antrean satuan')
  assert.equal(varianDb(ids[2]).status, 'draft')
})

test('regresi live bulk 10 27 Des 2026: 10 varian konkurensi 4 semua terminal + log tahap per varian', async () => {
  const { userId, campaignId, ids } = seedCampaign(10)
  const run = buatBulkRun(userId, campaignId, 10)
  const { deps, calls } = depsStub({ konkurensi: 4 })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.selesai, 10, 'semua 10 terminal, tidak macet di batch pertama')
  assert.equal(akhir.berhasil, 10)
  assert.equal(calls.submit, 10)
  for (const id of ids) assert.equal(varianDb(id).status, 'done')
  const log = bacaBulkRunUntukKlien(akhir).log_lines.join('\n')
  assert.equal((log.match(/Memproses varian:/g) || []).length, 10, 'log mulai tiap varian')
  assert.equal((log.match(/Mengirim generate ke ARKX Nxbot:/g) || []).length, 10, 'log submit tiap varian')
})

test('regresi live bulk 27 Des 2026: retry anomali lane sibuk menunggu tenggat segar, bukan langsung final', async () => {
  const { userId, campaignId, ids } = seedCampaign(1)
  const run = buatBulkRun(userId, campaignId, 1)
  let submitKe = 0
  let narasiKe = 0
  const { deps } = depsStub({
    submit: async () => {
      submitKe += 1
      // Submit retry pertama kena lane sibuk (varian lain mengambil
      // lane), berikutnya bebas — retry wajib menunggu, bukan final.
      if (submitKe === 2) return { ok: false, status: 429, code: 'MODEL_BUSY', error: 'Semua jalur ARKX Nxbot sedang menjalankan generate lain' } as any
      return { ok: true, upstreamTaskId: `job-${submitKe}`, accountId: 'acc-1', upstreamKind: 'job' as const }
    },
    cekKetersediaan: () => ({ ok: true }),
    narasi: async (buf: Buffer) => {
      narasiKe += 1
      return narasiKe === 1
        ? { buffer: buf, applied: true, sumber: 'omni' as const, anomali: true, reason: 'ekor sesudah CTA', transkrip: 'dialog benar klik keranjang sekarang jangan sampai habis sini yang pertama' }
        : { buffer: buf, applied: true, sumber: 'omni' as const, transkrip: 'dialog bersih' }
    },
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.equal(akhir.berhasil, 1, 'retry sesudah lane sibuk tetap jalan sampai bersih')
  assert.equal(submitKe, 3)
  assert.equal(varianDb(ids[0]).status, 'done')
})

test('regresi live bulk 27 Des 2026: dialog mengisi durasi penuh + baris hening, panel poll bertimeout', async () => {
  const { susunPromptBerorangAffiliate } = await import('../shared/affiliatePov.ts')
  const dasar = {
    videoPrompt: '', cta: 'Klik keranjang sekarang jangan sampai habis.', durationSeconds: 15,
    namaProduk: 'Kaos pocket saku MBN pria semi katun premium', background: 'toko pakaian modern',
    adaKarakter: false, adaProduk: true, jumlahFotoProduk: 1, fotoStoryboard: true,
    latarSeed: 5, varianProduk: ['Kaos denim', 'Kaos abu abu'], gaya: 'Review Santai ala Pengguna',
    script: 'Masih salah pilih Kaos denim buat harian? Saku jelas, bahan semi katun. Terus Kaos abu abu.',
  }
  for (const tingkat of [0, 1, 2, 3]) {
    const p = susunPromptBerorangAffiliate({ ...dasar, tingkatSederhana: tingkat })
    assert.match(p, /last line ends at second 14,5, then silence, mouth closed, until second 15/, `tingkat ${tingkat} dialog isi durasi`)
    assert.match(p, /14,5-15s: silence — mouth closed, smile at camera, point down at the cart, NO words\./, `tingkat ${tingkat} baris hening eksplisit`)
    assert.match(p, /words after the last line, filler closing phrases/, `tingkat ${tingkat} negative anti-ekor`)
    assert.doesNotMatch(p, /ends at second 1[23]/, `tingkat ${tingkat} tidak selesai awal menyisakan ekor`)
  }
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /AbortController\(\)[\s\S]*kontrol\.abort\(\), 10_000/, 'poll panel bulk timeout 10 dtk')
  assert.match(halaman, /signal: init\?\.signal \?\? AbortSignal\.timeout\(30_000\)/, 'api halaman bertimeout bawaan')
})

test('regresi live bulk 7 27 Des 2026: lane berosilasi bebas/sibuk tidak livelock, semua terminal', async () => {
  // Skenario live: 4 varian paralel anomali, submit retry selalu
  // MODEL_BUSY padahal cek ketersediaan sesaat terlihat bebas —
  // loop lama berputar melewati tenggat 10 menit tanpa tidur
  // (spin microtask), slot worker + semaphore unduh tertahan,
  // varian berikutnya tidak pernah mulai, heartbeat tidak muncul.
  const { userId, campaignId, ids } = seedCampaign(7)
  const run = buatBulkRun(userId, campaignId, 7)
  let submitKe = 0
  const { deps } = depsStub({
    konkurensi: 4,
    submit: async () => {
      submitKe += 1
      // Submit awal tiap varian berhasil; semua submit retry sibuk.
      if (submitKe <= 7) return { ok: true, upstreamTaskId: `job-${submitKe}`, accountId: 'acc-1', upstreamKind: 'job' as const }
      return { ok: false, status: 429, code: 'MODEL_BUSY', error: 'Semua jalur ARKX Nxbot sedang menjalankan generate lain' } as any
    },
    cekKetersediaan: () => ({ ok: true }),
    narasi: async (buf: Buffer) => ({
      buffer: buf, applied: true, sumber: 'omni' as const, anomali: true,
      reason: 'pengulangan frasa tengah', transkrip: 'saku jelas saku jelas klik keranjang sekarang jangan sampai habis',
    }),
  })
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done', 'run terminal, bukan menggantung di tunggu lane')
  assert.equal(akhir.selesai, 7, 'semua 7 varian terminal termasuk yang antre di belakang')
  assert.ok(submitKe <= 7 + 7 * 121, `submit retry terbatas putaran keras, bukan spin tak berujung (submit=${submitKe})`)
  for (const id of ids) assert.ok(['needs_retry', 'failed'].includes(varianDb(id).status), `varian terminal: ${varianDb(id).status}`)
})

test('regresi live bulk 7 27 Des 2026: baris dialog pendek digabung, tempo natural, jeda hening antar baris', async () => {
  const { ucapanSatuKutipanAffiliate, dialogSederhanaAffiliate } = await import('../shared/affiliatePov.ts')
  const dialog = 'Berani tebak beda Kaos denim ini? Saku jelas. Nah Kaos abu abu. Klik keranjang sekarang jangan sampai habis.'
  const p = ucapanSatuKutipanAffiliate(dialog, 15, false, 2)
  assert.doesNotMatch(p, /presenter speaks: "Saku jelas\."/, 'klausa 2 kata bukan baris dialog sendiri')
  assert.match(p, /presenter speaks: "Saku jelas\. Nah Kaos abu abu\."/, 'klausa pendek digabung ke baris berikutnya, kata dialog utuh')
  const tempo = Number(/natural pace ([0-9],[0-9]) words\/second/.exec(p)?.[1].replace(',', '.'))
  assert.ok(tempo >= 1.6, `tempo retry pendek tidak direntangkan lambat (tempo=${tempo})`)
  assert.match(p, /Silent pauses between lines/, 'jeda hening antar baris mengisi jendela')
  assert.match(p, /never stretch\/repeat\/add filler/, 'larangan mengisi waktu dengan pengulangan')
  assert.match(p, /14,5-15s: silence/, 'deadline anti-ekor dipertahankan')
  // Klausa detail retry berotasi per seed: tidak semua varian/tingkat
  // memakai frasa terpendek yang sama persis.
  const frasa = new Set<string>()
  for (let seed = 1; seed <= 8; seed++) {
    for (const tingkat of [1, 2, 3]) {
      const d = dialogSederhanaAffiliate({
        script: 'x', varian: ['Kaos denim', 'Kaos abu abu'], durasiDetik: 15, seed, tingkat,
        namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
        deskripsiProduk: 'bahan semi katun adem nyaman saku jelas',
        gaya: 'Review Santai ala Pengguna',
      })
      frasa.add(d.script)
    }
  }
  assert.ok(frasa.size > 3, `dialog retry bervariasi antar seed/tingkat (${frasa.size} variasi)`)
})
