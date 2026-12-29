// ─── Endpoint campaign dan batch V2 (Fase 2 Paket 1, 29 Des 2026) ────────
// Mengunci kontrak rencana Fase 2 Paket 1: buat/lihat/ubah campaign,
// submit batch menjalankan perencana + mesin naskah + validator server,
// job berhenti script_validated tanpa generate dan tanpa charge, submit
// ganda idempoten, satu batch aktif per campaign, penolakan pra-saldo
// terstruktur, pilot menunjuk induk, batalkan job belum generate, dan
// isolasi antar-user. Basis data sementara lokal, bukan produksi.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
const { default: db } = await import('../server/db.js')
const {
  AffiliateV2CampaignBatchError,
  ambilBatchV2,
  ambilCampaignV2,
  batalkanBatchV2,
  batalkanJobV2,
  buatCampaignV2,
  daftarBatchV2,
  daftarCampaignV2,
  submitBatchV2,
  ubahCampaignV2,
} = await import('../server/lib/affiliateV2CampaignBatch.js')
const { confirmAffiliateV2TruthSheet, createAffiliateV2TruthSheet, getAffiliateV2TruthSheet } =
  await import('../server/lib/affiliateV2TruthSheet.js')
import type { AffiliateV2Style } from '../shared/affiliateV2Styles.js'

after(() => db.close())

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

const SEMUA_GAYA_MENYALA: Record<AffiliateV2Style, boolean> = {
  review_kamera: true,
  pov_pakai: true,
  storytelling: true,
  unboxing: true,
  demo_cara_pakai: true,
  racun_live: true,
}

let userBerikutnya = 7200
function buatUser(): number {
  const id = userBerikutnya++
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', 'user', 1)",
  ).run(id, `v2cb-${id}@test.local`)
  return id
}

function campaignSah(userId: number, extra: Record<string, unknown> = {}) {
  const campaign = buatCampaignV2(userId, {
    name: 'Kemeja Linen',
    platform: 'tiktok',
    style_key: 'review_kamera',
    visible_mode: 'face_product',
    ...extra,
  })
  // Paket 6: pratinjau karakter disetujui sebelum submit batch.
  db.prepare(
    `UPDATE affiliate_v2_campaign
        SET character_preview_url = 'https://contoh.test/karakter.jpg',
            character_preview_status = 'disetujui',
            character_approved_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
  ).run(campaign.id)
  return campaign
}

function truthSheetTerkonfirmasi(userId: number, campaignId: number) {
  createAffiliateV2TruthSheet(userId, {
    campaign_id: campaignId,
    product_name: 'Kemeja Linen',
    category: 'fashion',
    platform: 'tiktok',
    photo_urls: ['https://contoh.test/kemeja.jpg'],
    variants: ['Putih', 'Hitam'],
    selected_variant: 'Putih',
    visible_features: ['potongannya longgar', 'warnanya netral'],
    pain_points: ['outfit untuk acara keluarga'],
  })
  return confirmAffiliateV2TruthSheet(userId, campaignId, { photo_rights_confirmed: true })
}

let kunciBerikutnya = 0
const kunciBaru = () => `submit-uji-${kunciBerikutnya++}`

function assertGalat(fn: () => unknown, code: string, status?: number) {
  assert.throws(fn, (err: unknown) => {
    if (!(err instanceof AffiliateV2CampaignBatchError)) return false
    if (err.code !== code) return false
    return status === undefined || err.status === status
  })
}

test('campaign dibuat, terbaca, terdaftar, dan pilihan langkah 2 tersimpan', () => {
  const userId = buatUser()
  const campaign = campaignSah(userId)
  assert.equal(campaign.status, 'draft')
  assert.equal(ambilCampaignV2(userId, campaign.id).id, campaign.id)
  assert.equal(daftarCampaignV2(userId).length, 1)

  const diubah = ubahCampaignV2(userId, campaign.id, {
    style_key: 'pov_pakai',
    visible_mode: 'pov_hands',
  })
  assert.equal(diubah.style_key, 'pov_pakai')
  assert.equal(diubah.visible_mode, 'pov_hands')
  assert.equal(diubah.platform, 'tiktok', 'platform tidak berubah')

  assertGalat(() => ubahCampaignV2(userId, campaign.id, { platform: 'shopee' }), 'PLATFORM_TERKUNCI', 400)
  assertGalat(
    () => buatCampaignV2(userId, { platform: 'tiktok', style_key: 'review_kamera', visible_mode: 'pov_hands' }),
    'CAMPAIGN_TIDAK_SAH',
    400,
  )
  assertGalat(
    () =>
      buatCampaignV2(userId, {
        platform: 'tiktok',
        style_key: 'review_kamera',
        visible_mode: 'face_product',
        character_source: 'face_photo',
      }),
    'CAMPAIGN_TIDAK_SAH',
    400,
  )
})

test('submit batch merencanakan dan memvalidasi tanpa generate dan tanpa charge', () => {
  const userId = buatUser()
  const campaign = campaignSah(userId)
  truthSheetTerkonfirmasi(userId, campaign.id)

  const detail = submitBatchV2(
    userId,
    campaign.id,
    { size: 5, submit_idempotency_key: kunciBaru(), seed: 'uji-1' },
    { styleFlags: SEMUA_GAYA_MENYALA },
  )
  assert.equal(detail.created, true)
  assert.equal(detail.generate_open, false)
  assert.equal(detail.price.price_per_video, null, 'harga belum ditetapkan, bukan angka karangan')
  assert.equal(detail.price.charged, false)
  assert.equal(detail.jobs.length, 5)
  for (const job of detail.jobs) {
    assert.equal(job.status, 'script_validated', 'job berhenti tervalidasi, worker belum mengambil')
    assert.equal(job.status_label, 'Antre')
    assert.equal(job.charge_usage_id, null, 'tidak ada charge saldo')
    assert.equal(job.attempt_count, 0, 'tidak ada percobaan generate')
    assert.ok(job.dialog.length > 0 && job.cta.length > 0)
    assert.ok(job.caption.includes('#ad'))
  }
  assert.equal(new Set(detail.jobs.map((j) => j.angle.background)).size, 5, 'latar semua berbeda')
  const versions = detail.batch.versions as Record<string, unknown>
  for (const kunci of ['truth_sheet', 'style_card', 'cta_bank', 'moment_bank', 'claim_rules', 'prompt_schema']) {
    assert.ok(versions[kunci] !== undefined, `snapshot versi memuat ${kunci}`)
  }
  assert.equal(getAffiliateV2TruthSheet(userId, campaign.id).status, 'locked', 'truth sheet terkunci pada submit pertama')
  assert.equal(ambilCampaignV2(userId, campaign.id).status, 'active')
  assert.equal(daftarBatchV2(userId, campaign.id).length, 1)
})

test('submit ganda dengan kunci sama menghasilkan batch yang sama', () => {
  const userId = buatUser()
  const campaign = campaignSah(userId)
  truthSheetTerkonfirmasi(userId, campaign.id)
  const kunci = kunciBaru()
  const pertama = submitBatchV2(
    userId,
    campaign.id,
    { size: 5, submit_idempotency_key: kunci, seed: 'uji-2' },
    { styleFlags: SEMUA_GAYA_MENYALA },
  )
  const kedua = submitBatchV2(
    userId,
    campaign.id,
    { size: 5, submit_idempotency_key: kunci, seed: 'uji-2' },
    { styleFlags: SEMUA_GAYA_MENYALA },
  )
  assert.equal(kedua.created, false)
  assert.equal(kedua.batch.id, pertama.batch.id)
  assert.deepEqual(
    kedua.jobs.map((j) => j.id),
    pertama.jobs.map((j) => j.id),
    'tidak ada job ganda',
  )
})

test('satu batch aktif per campaign; sesudah dibatalkan bisa submit lagi', () => {
  const userId = buatUser()
  const campaign = campaignSah(userId)
  truthSheetTerkonfirmasi(userId, campaign.id)
  const detail = submitBatchV2(
    userId,
    campaign.id,
    { size: 5, submit_idempotency_key: kunciBaru(), seed: 'uji-3' },
    { styleFlags: SEMUA_GAYA_MENYALA },
  )
  assertGalat(
    () =>
      submitBatchV2(
        userId,
        campaign.id,
        { size: 5, submit_idempotency_key: kunciBaru(), seed: 'uji-4' },
        { styleFlags: SEMUA_GAYA_MENYALA },
      ),
    'BATCH_AKTIF_SUDAH_ADA',
    409,
  )
  assertGalat(
    () => ubahCampaignV2(userId, campaign.id, { style_key: 'storytelling' }),
    'BATCH_AKTIF_SUDAH_ADA',
    409,
  )

  const batalSatu = batalkanJobV2(userId, detail.jobs[0].id)
  assert.equal(batalSatu.status, 'cancelled')
  assert.equal(batalSatu.status_label, 'Dibatalkan, saldo tidak terpakai')
  const batalSemua = batalkanBatchV2(userId, detail.batch.id)
  assert.ok(batalSemua.jobs.every((j) => j.status === 'cancelled'))
  assert.equal(batalSemua.batch.status, 'cancelled')

  const lagi = submitBatchV2(
    userId,
    campaign.id,
    { size: 10, submit_idempotency_key: kunciBaru(), seed: 'uji-5' },
    { styleFlags: SEMUA_GAYA_MENYALA },
  )
  assert.equal(lagi.jobs.length, 10)
})

test('penolakan pra-saldo terstruktur: draf, gaya belum dibuka, ukuran salah', () => {
  const userId = buatUser()
  const campaign = campaignSah(userId)

  assertGalat(
    () =>
      submitBatchV2(
        userId,
        campaign.id,
        { size: 5, submit_idempotency_key: kunciBaru() },
        { styleFlags: SEMUA_GAYA_MENYALA },
      ),
    'TRUTH_SHEET_BELUM_ADA',
    422,
  )

  createAffiliateV2TruthSheet(userId, {
    campaign_id: campaign.id,
    product_name: 'Kemeja Linen',
    category: 'fashion',
    platform: 'tiktok',
    photo_urls: ['https://contoh.test/kemeja.jpg'],
    visible_features: ['potongannya longgar'],
  })
  assertGalat(
    () =>
      submitBatchV2(
        userId,
        campaign.id,
        { size: 5, submit_idempotency_key: kunciBaru() },
        { styleFlags: SEMUA_GAYA_MENYALA },
      ),
    'TRUTH_SHEET_BELUM_TERKONFIRMASI',
    422,
  )

  confirmAffiliateV2TruthSheet(userId, campaign.id, { photo_rights_confirmed: true })
  // Flag per gaya bawaan semuanya mati: gaya belum dibuka, batch tidak lahir.
  assertGalat(
    () => submitBatchV2(userId, campaign.id, { size: 5, submit_idempotency_key: kunciBaru() }),
    'GAYA_BELUM_DIBUKA',
    422,
  )
  assertGalat(
    () =>
      submitBatchV2(
        userId,
        campaign.id,
        { size: 7, submit_idempotency_key: kunciBaru() },
        { styleFlags: SEMUA_GAYA_MENYALA },
      ),
    'BATCH_SIZE_INVALID',
    400,
  )
  assert.equal(daftarBatchV2(userId, campaign.id).length, 0, 'penolakan tidak menyimpan batch')
})

test('suntingan naskah melanggar menolak submit lewat gerbang yang sama', () => {
  const userId = buatUser()
  const campaign = campaignSah(userId)
  truthSheetTerkonfirmasi(userId, campaign.id)
  const kunci = kunciBaru()
  assert.throws(
    () =>
      submitBatchV2(
        userId,
        campaign.id,
        {
          size: 5,
          submit_idempotency_key: kunci,
          seed: 'uji-6',
          edited_dialogs: [
            'Halo semuanya, kemeja ini paling bagus dan stok terbatas, buruan beli sekarang juga ya.',
            '',
            '',
            '',
            '',
          ],
        },
        { styleFlags: SEMUA_GAYA_MENYALA },
      ),
    (err: unknown) =>
      err instanceof AffiliateV2CampaignBatchError &&
      err.code === 'NASKAH_TIDAK_LOLOS_VALIDATOR' &&
      err.failures.length > 0,
  )
  assert.equal(daftarBatchV2(userId, campaign.id).length, 0)
})

test('pilot satu video menunjuk batch induk dan tidak menghalangi batch aktif', () => {
  const userId = buatUser()
  const campaign = campaignSah(userId)
  truthSheetTerkonfirmasi(userId, campaign.id)
  const induk = submitBatchV2(
    userId,
    campaign.id,
    { size: 5, submit_idempotency_key: kunciBaru(), seed: 'uji-7' },
    { styleFlags: SEMUA_GAYA_MENYALA },
  )
  const pilot = submitBatchV2(
    userId,
    campaign.id,
    {
      size: 1,
      is_pilot: true,
      parent_batch_id: induk.batch.id,
      submit_idempotency_key: kunciBaru(),
      seed: 'uji-7-pilot',
    },
    { styleFlags: SEMUA_GAYA_MENYALA },
  )
  assert.equal(pilot.batch.is_pilot, true)
  assert.equal(pilot.batch.parent_batch_id, induk.batch.id)
  assert.equal(pilot.jobs.length, 1)
  assert.equal(pilot.jobs[0].status, 'script_validated')

  assertGalat(
    () =>
      submitBatchV2(
        userId,
        campaign.id,
        { size: 1, is_pilot: true, submit_idempotency_key: kunciBaru() },
        { styleFlags: SEMUA_GAYA_MENYALA },
      ),
    'PARENT_BATCH_INVALID',
    400,
  )
})

test('data user lain tidak terbaca dan tidak bisa dibatalkan', () => {
  const pemilik = buatUser()
  const orangLain = buatUser()
  const campaign = campaignSah(pemilik)
  truthSheetTerkonfirmasi(pemilik, campaign.id)
  const detail = submitBatchV2(
    pemilik,
    campaign.id,
    { size: 5, submit_idempotency_key: kunciBaru(), seed: 'uji-8' },
    { styleFlags: SEMUA_GAYA_MENYALA },
  )
  assertGalat(() => ambilCampaignV2(orangLain, campaign.id), 'CAMPAIGN_NOT_FOUND', 404)
  assertGalat(() => ambilBatchV2(orangLain, detail.batch.id), 'BATCH_NOT_FOUND', 404)
  assertGalat(() => batalkanJobV2(orangLain, detail.jobs[0].id), 'JOB_NOT_FOUND', 404)
  assertGalat(
    () =>
      submitBatchV2(
        orangLain,
        campaign.id,
        { size: 5, submit_idempotency_key: kunciBaru() },
        { styleFlags: SEMUA_GAYA_MENYALA },
      ),
    'CAMPAIGN_NOT_FOUND',
    404,
  )
  assert.equal(daftarCampaignV2(orangLain).length, 0)
})

test('route campaign/batch di belakang gerbang flag yang sama, tanpa generate', () => {
  const route = read('server/routes/affiliateV2.ts')
  const gerbang = route.indexOf('AFFILIATE_V2_DISABLED')
  const auth = route.indexOf('router.use(authenticateToken')
  assert.ok(gerbang > 0 && auth > gerbang, 'gerbang 503 sebelum auth')
  for (const endpoint of [
    "router.post('/campaign'",
    "router.get('/campaign'",
    "router.patch('/campaign/:campaignId'",
    "router.post('/campaign/:campaignId/batch'",
    "router.get('/batch/:batchId'",
    "router.post('/job/:jobId/cancel'",
  ]) {
    assert.ok(route.includes(endpoint), `route memuat ${endpoint}`)
  }
  assert.ok(!route.includes('/generate'), 'tidak ada endpoint generate di paket ini')
  const lib = read('src/lib/affiliateV2.ts')
  for (const fn of ['buatCampaignV2', 'ubahCampaignV2', 'submitBatchV2', 'ambilBatchV2', 'batalkanJobV2']) {
    assert.ok(lib.includes(fn), `klien UI memuat ${fn}`)
  }
  assert.ok(lib.includes('AFFILIATE_V2_GENERATE_OPEN = false'), 'generate tetap belum dibuka')
  assert.ok(lib.includes('AFFILIATE_V2_PRICE_PER_VIDEO: number | null = null'), 'harga tetap belum ditetapkan')
})
