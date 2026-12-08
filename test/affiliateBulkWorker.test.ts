import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import db from '../server/db.ts'
import {
  pilihVarianBulkRun,
  promptKonsistensiAffiliateServer,
  ambilMediaReferensi,
  buatBulkRun,
  ambilBulkRun,
  ambilBulkRunAktifCampaign,
  mintaBerhentiBulkRun,
  klaimVarianBulk,
  prosesBulkRun,
  bacaBulkRunUntukKlien,
  durasiVideoAffiliate,
  BulkRunAktifError,
  type BulkDeps,
  type BulkRunRow,
} from '../server/lib/affiliateBulkWorker.ts'
import { varianAntrean, promptKonsistensiAffiliate } from '../src/lib/affiliateAuto.ts'
import { potongSaldoNexabotServer } from '../server/routes/nexabotWallet.ts'
import { autoRefundUsage } from '../server/lib/autoRefund.ts'

after(() => bersihkanTempDb())

let urutan = 0
function seedCampaign(jumlahVarian = 3, statusVarian = 'draft') {
  urutan += 1
  const userId = Number(db.prepare("INSERT INTO users (email, password, name) VALUES (?, 'x', 'U')").run(`bulk${urutan}@test.local`).lastInsertRowid)
  const productId = Number(db.prepare("INSERT INTO affiliate_auto_product (user_id, url, marketplace, name) VALUES (?, 'https://shopee.co.id/x', 'shopee', 'Produk')").run(userId).lastInsertRowid)
  const campaignId = Number(db.prepare("INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, 'Camp')").run(userId, productId).lastInsertRowid)
  const ids: number[] = []
  for (let i = 0; i < jumlahVarian; i++) {
    const id = Number(db.prepare(
      "INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, script, video_prompt, status) VALUES (?, ?, ?, 'skrip', 'prompt video', ?)",
    ).run(userId, campaignId, `Hook ${i + 1}`, statusVarian).lastInsertRowid)
    ids.push(id)
  }
  return { userId, productId, campaignId, ids }
}

function varianDb(id: number) {
  return db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ?').get(id) as any
}

/** Stub dependensi worker: semua efek luar dicatat, tidak ada HTTP. */
function depsStub(overrides: Partial<BulkDeps> = {}) {
  const calls = {
    deduct: 0,
    refund: [] as (number | null | undefined)[],
    submit: 0,
    poll: 0,
    unduh: 0,
    simpan: 0,
    media: 0,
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
    simpan: async () => { calls.simpan += 1; return 'https://bucket.test.r2.dev/video.mp4' },
    ambilMedia: async () => { calls.media += 1; return {} },
    cekKelayakanKunci: () => ({ ok: true, reason: 'ok' }),
    tidur: async () => {},
    jedaPollMs: 0,
    maksPollMs: 60_000,
  }
  return { deps: { ...deps, ...overrides }, calls }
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
  const dasar = { videoPrompt: 'Video vertikal produk', script: 'Coba parfum ini', namaProduk: 'Parfum FYNE', deskripsiProduk: 'Wangi segar', catatanKarakter: 'Model Yogi' }
  for (const [adaKarakter, adaProduk] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    const opts = { ...dasar, adaKarakter, adaProduk }
    assert.equal(promptKonsistensiAffiliateServer(opts), promptKonsistensiAffiliate(opts))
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
  assert.ok(tampil.log_lines.some((l) => l.includes('Selesai: Hook 1')))
})

test('durasi video mengikuti campaign: 30 detik disubmit ke NexaBot, default 15 detik', async () => {
  // Campaign 30 detik.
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
  assert.equal(payloads30[0]?.duration, 30)
  assert.equal(varianDb(seed30.ids[0]).status, 'done')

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

test('durasiVideoAffiliate: hanya 15/20/30 yang lolos, sisanya default 15', () => {
  assert.equal(durasiVideoAffiliate(15), 15)
  assert.equal(durasiVideoAffiliate(20), 20)
  assert.equal(durasiVideoAffiliate(30), 30)
  assert.equal(durasiVideoAffiliate('30'), 30)
  assert.equal(durasiVideoAffiliate(25), 15)
  assert.equal(durasiVideoAffiliate(60), 15)
  assert.equal(durasiVideoAffiliate(0), 15)
  assert.equal(durasiVideoAffiliate(undefined), 15)
  assert.equal(durasiVideoAffiliate(null), 15)
  assert.equal(durasiVideoAffiliate('tiga puluh'), 15)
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

test('cap video harian habis: run berakhir tanpa menyentuh varian dan tanpa potong saldo', async () => {
  const { userId, campaignId, ids } = seedCampaign(2)
  db.prepare(
    "INSERT INTO affiliate_auto_daily_usage (user_id, hari, jenis, jumlah) VALUES (?, date('now'), 'video', 30)",
  ).run(userId)
  const run = buatBulkRun(userId, campaignId, 2)
  const { deps, calls } = depsStub()
  await prosesBulkRun(run.id, deps)
  const akhir = ambilBulkRun(run.id) as BulkRunRow
  assert.equal(akhir.status, 'done')
  assert.match(akhir.error, /Batas generate video harian/)
  assert.equal(calls.deduct, 0)
  assert.equal(calls.submit, 0)
  for (const id of ids) assert.equal(varianDb(id).status, 'draft')
})

test('resume setelah restart: varian generating dengan job id dilanjutkan polling tanpa submit/potong ulang', async () => {
  const { userId, campaignId, ids } = seedCampaign(2)
  const run = buatBulkRun(userId, campaignId, 2)
  // Simulasikan loop yang mati di tengah varian pertama.
  db.prepare(
    "UPDATE affiliate_auto_variant SET status = 'generating', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(ids[0])
  db.prepare(
    `UPDATE affiliate_auto_bulk_run
     SET current_variant_id = ?, current_upstream_job_id = 'job-lama', current_upstream_account_id = 'acc-1', current_usage_id = 4242
     WHERE id = ?`,
  ).run(ids[0], run.id)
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
  const { deps, calls } = depsStub()
  await prosesBulkRun(run.id, deps)
  assert.deepEqual(calls.refund, [777])
  assert.equal(calls.submit, 1)
  assert.equal(varianDb(ids[0]).status, 'done')
})

test('klaimVarianBulk menolak saat cap harian habis dan mengembalikan capHabis', () => {
  const { userId, ids } = seedCampaign(1)
  db.prepare(
    "INSERT INTO affiliate_auto_daily_usage (user_id, hari, jenis, jumlah) VALUES (?, date('now'), 'video', 30)",
  ).run(userId)
  const hasil = klaimVarianBulk(userId, ids[0])
  assert.equal(hasil.ok, false)
  if (!hasil.ok) assert.equal(hasil.capHabis, true)
  assert.equal(varianDb(ids[0]).status, 'draft')
})

test('ambilMediaReferensi: gambar jadi data URI, bukan gambar dan oversize ditolak dengan alasan', async () => {
  const gambar = new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { 'content-type': 'image/jpeg' } })
  const ok = await ambilMediaReferensi('https://cdn.test/foto.jpg', 'Foto produk', async () => gambar)
  assert.match(ok.media || '', /^data:image\/jpeg;base64,/)
  assert.equal(ok.gagal, undefined)

  const bukanGambar = new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
  const gagal1 = await ambilMediaReferensi('https://cdn.test/x', 'Foto produk', async () => bukanGambar)
  assert.match(gagal1.gagal || '', /bukan gambar/)

  const besar = new Response(new Uint8Array(4 * 1024 * 1024), { headers: { 'content-type': 'image/jpeg' } })
  const gagal2 = await ambilMediaReferensi('https://cdn.test/big.jpg', 'Foto produk', async () => besar)
  assert.match(gagal2.gagal || '', /terlalu besar/)

  const kosong = await ambilMediaReferensi('', 'Foto produk', async () => gambar)
  assert.deepEqual(kosong, {})
})

test('potongSaldoNexabotServer: saldo kurang ditolak tanpa memotong; cukup dipotong dan bisa direfund', () => {
  const { userId } = seedCampaign(0)
  const kurang = potongSaldoNexabotServer(userId, 'i2v')
  assert.equal(kurang.ok, false)
  if (!kurang.ok) assert.match(kurang.error, /Saldo NexaBot tidak cukup/)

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
  assert.ok(halaman.includes('hentikanAntrean'), 'tombol berhenti ada')
  // Loop lokal lama sudah tidak ada: tidak ada lagi generateSatuVarian di dalam antrean.
  assert.ok(!halaman.includes('Antrean bulk: semua varian'), 'komentar loop lokal lama terhapus')
})
