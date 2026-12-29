// ─── Charge di muka dan refund idempoten V2 (Fase 2 Paket 3) ─────────────
// Mengunci kontrak rencana Fase 2 Paket 3 dengan wallet uji lokal (bukan
// saldo nyata): snapshot belum ditetapkan menolak charge jujur, charge
// seluruh batch atomik sebelum antre, saldo kurang menolak sebelum ada
// job antre, klik ganda tidak memotong dua kali, kegagalan di tengah
// charge mengembalikan potongan panggilan itu, admin tidak ditagih tapi
// biayanya tercatat, refund terminal/batal tepat sekali dan status
// refunded hanya sesudah wallet mengembalikan, sapuan refund tertunda
// idempoten, rekonsiliasi per batch terbaca, dan fungsi nominal wallet
// produksi idempoten di basis data lokal.
import test, { after } from 'node:test'
import Database from 'better-sqlite3'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
const { default: dbGlobal } = await import('../server/db.js')
const {
  AffiliateV2BillingError,
  chargeAffiliateV2Batch,
  parseAffiliateV2PriceSnapshot,
  refundAffiliateV2Job,
  rekonsiliasiAffiliateV2Batch,
  sapuRefundAffiliateV2,
} = await import('../server/lib/affiliateV2Billing.js')
const { ensureAffiliateV2Schema } = await import('../server/lib/affiliateV2Schema.js')
const { getAffiliateV2Job, listAffiliateV2Jobs, transitionAffiliateV2Job } = await import(
  '../server/lib/affiliateV2Jobs.js'
)
const { batalkanBatchV2, batalkanJobV2, buatCampaignV2, submitBatchV2 } = await import(
  '../server/lib/affiliateV2CampaignBatch.js'
)
const { confirmAffiliateV2TruthSheet, createAffiliateV2TruthSheet, getAffiliateV2TruthSheet } =
  await import('../server/lib/affiliateV2TruthSheet.js')
const { createAffiliateV2Worker } = await import('../server/lib/affiliateV2Worker.js')
const { potongSaldoNexabotNominal, refundSaldoNexabotNominal, saldoNexabotServer } =
  await import('../server/routes/nexabotWallet.js')
import type { AffiliateV2WalletAdapter } from '../server/lib/affiliateV2Billing.js'
import type { AffiliateV2Style } from '../shared/affiliateV2Styles.js'

after(() => dbGlobal.close())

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
const SNAPSHOT = { version: 1, price_per_video: 1000, currency: 'IDR', status: 'ditetapkan' } as const

/** Wallet uji lokal: idempoten per kunci charge dan per usage refund. */
class WalletUji implements AffiliateV2WalletAdapter {
  saldo: number
  charges = new Map<string, { usageId: number; amount: number; refunded: boolean }>()
  panggilanCharge = 0
  panggilanRefund = 0
  gagalChargePadaPanggilan = -1
  gagalRefund = false
  private usageBerikutnya = 1
  constructor(saldoAwal: number) {
    this.saldo = saldoAwal
  }
  balance() {
    return this.saldo
  }
  charge({ amount, idempotencyKey }: { amount: number; idempotencyKey: string }) {
    this.panggilanCharge += 1
    const lama = this.charges.get(idempotencyKey)
    if (lama && !lama.refunded) {
      return { usageId: lama.usageId, deducted: lama.amount, idempotent: true }
    }
    if (this.panggilanCharge === this.gagalChargePadaPanggilan) {
      throw new AffiliateV2BillingError(502, 'WALLET_GAGAL_UJI', 'Wallet uji gagal di tengah charge.')
    }
    if (this.saldo < amount) {
      throw new AffiliateV2BillingError(402, 'SALDO_TIDAK_CUKUP', 'Saldo uji tidak cukup.')
    }
    this.saldo -= amount
    const usageId = this.usageBerikutnya++
    this.charges.set(idempotencyKey, { usageId, amount, refunded: false })
    return { usageId, deducted: amount }
  }
  refund({ usageId, amount }: { usageId: number; amount: number }) {
    this.panggilanRefund += 1
    if (this.gagalRefund) {
      throw new AffiliateV2BillingError(502, 'REFUND_WALLET_GAGAL', 'Wallet uji gagal refund.')
    }
    for (const catatan of this.charges.values()) {
      if (catatan.usageId === usageId) {
        if (catatan.refunded) return { refunded: false, amount: catatan.amount }
        catatan.refunded = true
        this.saldo += catatan.amount
        return { refunded: true, amount: catatan.amount }
      }
    }
    return { refunded: false, amount }
  }
}

function buatDb(): Database.Database {
  const database = new Database(':memory:')
  database.exec(
    'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password TEXT, name TEXT, role TEXT, approved INTEGER)',
  )
  ensureAffiliateV2Schema(database)
  return database
}

let userBerikutnya = 7400
let kunciBerikutnya = 0
function buatBatch(
  database: Database.Database,
  options: {
    snapshot?: unknown
    jumlahJob?: number
    status?: string
    role?: string
  } = {},
): { userId: number; campaignId: number; batchId: number; jobIds: number[] } {
  const userId = userBerikutnya++
  database
    .prepare(
      "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', ?, 1)",
    )
    .run(userId, `v2b-${userId}@test.local`, options.role ?? 'user')
  const campaign = database
    .prepare(
      `INSERT INTO affiliate_v2_campaign (user_id, platform, style_key, visible_mode, status)
       VALUES (?, 'tiktok', 'review_kamera', 'face_product', 'active')`,
    )
    .run(userId)
  const campaignId = Number(campaign.lastInsertRowid)
  const jumlahJob = options.jumlahJob ?? 5
  const batch = database
    .prepare(
      `INSERT INTO affiliate_v2_batch
         (user_id, campaign_id, size, seed, submit_idempotency_key, price_snapshot_json)
       VALUES (?, ?, ?, 'seed-uji', ?, ?)`,
    )
    .run(
      userId,
      campaignId,
      jumlahJob,
      `billing-uji-${kunciBerikutnya++}`,
      JSON.stringify(options.snapshot ?? SNAPSHOT),
    )
  const batchId = Number(batch.lastInsertRowid)
  const jobIds: number[] = []
  for (let i = 0; i < jumlahJob; i++) {
    const job = database
      .prepare(
        `INSERT INTO affiliate_v2_job (batch_id, user_id, video_index, status, dialog)
         VALUES (?, ?, ?, ?, 'dialog terkunci')`,
      )
      .run(batchId, userId, i, options.status ?? 'script_validated')
    jobIds.push(Number(job.lastInsertRowid))
  }
  return { userId, campaignId, batchId, jobIds }
}

function assertBillingGalat(fn: () => unknown, code: string, status?: number) {
  assert.throws(fn, (err: unknown) => {
    if (!(err instanceof AffiliateV2BillingError)) return false
    return err.code === code && (status === undefined || err.status === status)
  })
}

test('snapshot harga: belum ditetapkan jujur, bentuk tidak sah ditolak', () => {
  assert.deepEqual(parseAffiliateV2PriceSnapshot(null), {
    version: null,
    price_per_video: null,
    currency: 'IDR',
    status: 'belum_ditetapkan',
  })
  assert.deepEqual(parseAffiliateV2PriceSnapshot({}), {
    version: null,
    price_per_video: null,
    currency: 'IDR',
    status: 'belum_ditetapkan',
  })
  assert.deepEqual(parseAffiliateV2PriceSnapshot(SNAPSHOT), { ...SNAPSHOT })
  for (const tidakSah of [
    { version: 1, price_per_video: 0, currency: 'IDR', status: 'ditetapkan' },
    { version: 1, price_per_video: 1000.5, currency: 'IDR', status: 'ditetapkan' },
    { price_per_video: 1000, currency: 'IDR', status: 'ditetapkan' },
    { version: 1, price_per_video: 1000, currency: 'USD', status: 'ditetapkan' },
    { version: null, price_per_video: 1000, currency: 'IDR', status: 'belum_ditetapkan' },
  ]) {
    assertBillingGalat(() => parseAffiliateV2PriceSnapshot(tidakSah), 'HARGA_SNAPSHOT_TIDAK_SAH', 422)
  }
})

test('snapshot belum ditetapkan: charge ditolak, wallet dan antrean tidak disentuh', () => {
  const database = buatDb()
  const { userId, batchId, jobIds } = buatBatch(database, {
    snapshot: { version: null, price_per_video: null, currency: 'IDR', status: 'belum_ditetapkan' },
  })
  const wallet = new WalletUji(100_000)
  assertBillingGalat(
    () => chargeAffiliateV2Batch(userId, batchId, { wallet, database }),
    'HARGA_BELUM_DITETAPKAN',
    422,
  )
  assert.equal(wallet.saldo, 100_000)
  assert.equal(wallet.panggilanCharge, 0)
  for (const jobId of jobIds) {
    const job = getAffiliateV2Job(userId, jobId, database)!
    assert.equal(job.status, 'script_validated', 'job tidak antre tanpa harga')
    assert.equal(job.charge_usage_id, null)
  }
  const rekonsiliasi = rekonsiliasiAffiliateV2Batch(userId, batchId, database)
  assert.equal(rekonsiliasi.price.status, 'belum_ditetapkan')
  assert.equal(rekonsiliasi.totals.charged, 0)
  assert.equal(rekonsiliasi.balanced, true)
})

test('charge seluruh batch atomik sebelum antre, klik ganda tidak memotong lagi', () => {
  const database = buatDb()
  const { userId, batchId, jobIds } = buatBatch(database)
  const wallet = new WalletUji(10_000)
  const hasil = chargeAffiliateV2Batch(userId, batchId, { wallet, database })
  assert.equal(hasil.charged, true)
  assert.equal(hasil.total, 5000)
  assert.equal(wallet.saldo, 5000, '5 video x Rp1.000 terpotong tepat sekali')
  for (const job of hasil.jobs) {
    assert.equal(job.status, 'queued', 'job antre hanya sesudah ter-charge')
    assert.ok(job.charge_usage_id)
    assert.equal(job.charge_amount, 1000)
    assert.ok(job.charge_idempotency_key)
  }
  const lagi = chargeAffiliateV2Batch(userId, batchId, { wallet, database })
  assert.equal(lagi.idempotent, true)
  assert.equal(lagi.charged, false)
  assert.equal(wallet.saldo, 5000, 'klik ganda tidak memotong dua kali')
  assert.equal(wallet.panggilanCharge, 5)
  assert.deepEqual(
    lagi.jobs.map((job) => job.charge_usage_id),
    hasil.jobs.map((job) => job.charge_usage_id),
  )
  const rekonsiliasi = rekonsiliasiAffiliateV2Batch(userId, batchId, database)
  assert.deepEqual(rekonsiliasi.totals, {
    charged: 5000,
    refunded: 0,
    net: 5000,
    pending_refund_count: 0,
    pending_refund_amount: 0,
  })
  assert.equal(rekonsiliasi.balanced, true)
  assert.equal(jobIds.length, 5)
})

test('saldo kurang untuk seluruh batch menolak sebelum ada job antre', () => {
  const database = buatDb()
  const { userId, batchId, jobIds } = buatBatch(database)
  const wallet = new WalletUji(4999)
  assertBillingGalat(
    () => chargeAffiliateV2Batch(userId, batchId, { wallet, database }),
    'SALDO_TIDAK_CUKUP',
    402,
  )
  assert.equal(wallet.saldo, 4999)
  assert.equal(wallet.panggilanCharge, 0, 'tidak menjalankan sebagian diam-diam')
  for (const jobId of jobIds) {
    assert.equal(getAffiliateV2Job(userId, jobId, database)?.status, 'script_validated')
  }
})

test('kegagalan di tengah charge mengembalikan potongan panggilan itu', () => {
  const database = buatDb()
  const { userId, batchId, jobIds } = buatBatch(database)
  const wallet = new WalletUji(10_000)
  wallet.gagalChargePadaPanggilan = 3
  assertBillingGalat(
    () => chargeAffiliateV2Batch(userId, batchId, { wallet, database }),
    'WALLET_GAGAL_UJI',
    502,
  )
  assert.equal(wallet.saldo, 10_000, 'dua potongan pertama dikompensasi refund')
  for (const jobId of jobIds) {
    const job = getAffiliateV2Job(userId, jobId, database)!
    assert.equal(job.status, 'script_validated', 'tidak ada job antre tanpa bayar')
    assert.equal(job.charge_usage_id, null, 'tidak ada saldo terpotong tanpa job')
    assert.equal(job.charge_idempotency_key, null)
  }
  // Retry sesudah wallet sehat: total terpotong tetap tepat satu batch.
  wallet.gagalChargePadaPanggilan = -1
  const hasil = chargeAffiliateV2Batch(userId, batchId, { wallet, database })
  assert.equal(hasil.charged, true)
  assert.equal(wallet.saldo, 5000)
  assert.ok(hasil.jobs.every((job) => job.status === 'queued'))
})

test('admin tidak ditagih, nominal snapshot tetap tercatat sebagai biaya', () => {
  const database = buatDb()
  const { userId, batchId } = buatBatch(database, { role: 'admin' })
  const wallet = new WalletUji(0)
  const hasil = chargeAffiliateV2Batch(userId, batchId, { wallet, database })
  assert.equal(hasil.admin_waived, true)
  assert.equal(wallet.panggilanCharge, 0, 'admin tidak dipotong')
  assert.ok(hasil.jobs.every((job) => job.status === 'queued'))
  assert.ok(hasil.jobs.every((job) => job.charge_usage_id === null))
  assert.ok(hasil.jobs.every((job) => job.charge_amount === 1000), 'biaya metrik tercatat')
  const rekonsiliasi = rekonsiliasiAffiliateV2Batch(userId, batchId, database)
  assert.equal(rekonsiliasi.admin_waived, true)
  assert.equal(rekonsiliasi.totals.charged, 5000)
})

test('refund gagal terminal tepat sekali, status refunded sesudah wallet kembali', () => {
  const database = buatDb()
  const { userId, batchId, jobIds } = buatBatch(database)
  const wallet = new WalletUji(10_000)
  chargeAffiliateV2Batch(userId, batchId, { wallet, database })
  transitionAffiliateV2Job(userId, jobIds[0], 'generating', {}, database)
  transitionAffiliateV2Job(userId, jobIds[0], 'failed_terminal', { error_code: 'UJI' }, database)

  const hasil = refundAffiliateV2Job(userId, jobIds[0], { wallet, database })
  assert.equal(hasil.recorded, true)
  assert.equal(hasil.amount, 1000)
  assert.equal(hasil.job.status, 'refunded')
  assert.equal(wallet.saldo, 6000)
  const lagi = refundAffiliateV2Job(userId, jobIds[0], { wallet, database })
  assert.equal(lagi.recorded, false)
  assert.equal(wallet.saldo, 6000, 'refund ganda tidak mengembalikan dua kali')
  assert.equal(wallet.panggilanRefund, 1)

  // Job yang belum terminal tidak bisa refund.
  assertBillingGalat(
    () => refundAffiliateV2Job(userId, jobIds[1], { wallet, database }),
    'REFUND_TIDAK_SAH',
    409,
  )
  const rekonsiliasi = rekonsiliasiAffiliateV2Batch(userId, batchId, database)
  assert.equal(rekonsiliasi.totals.refunded, 1000)
  assert.equal(rekonsiliasi.totals.net, 4000)
  assert.equal(rekonsiliasi.balanced, true)
})

test('refund wallet gagal: status tetap terminal, sapuan mengulang sampai tercatat', () => {
  const database = buatDb()
  const { userId, batchId, jobIds } = buatBatch(database)
  const wallet = new WalletUji(10_000)
  chargeAffiliateV2Batch(userId, batchId, { wallet, database })
  transitionAffiliateV2Job(userId, jobIds[0], 'generating', {}, database)
  transitionAffiliateV2Job(userId, jobIds[0], 'failed_terminal', {}, database)

  wallet.gagalRefund = true
  assertBillingGalat(
    () => refundAffiliateV2Job(userId, jobIds[0], { wallet, database }),
    'REFUND_WALLET_GAGAL',
    502,
  )
  assert.equal(
    getAffiliateV2Job(userId, jobIds[0], database)?.status,
    'failed_terminal',
    'belum dinyatakan saldo kembali sebelum wallet benar-benar mengembalikan',
  )
  let rekonsiliasi = rekonsiliasiAffiliateV2Batch(userId, batchId, database)
  assert.equal(rekonsiliasi.totals.pending_refund_count, 1)
  assert.equal(rekonsiliasi.totals.pending_refund_amount, 1000)
  assert.equal(rekonsiliasi.balanced, false)

  const sapuGagal = sapuRefundAffiliateV2({ wallet, database })
  assert.deepEqual(sapuGagal, { checked: 1, refunded: 0, pending: 1 })
  wallet.gagalRefund = false
  const sapu = sapuRefundAffiliateV2({ wallet, database })
  assert.deepEqual(sapu, { checked: 1, refunded: 1, pending: 0 })
  assert.equal(getAffiliateV2Job(userId, jobIds[0], database)?.status, 'refunded')
  assert.equal(wallet.saldo, 6000)
  assert.deepEqual(sapuRefundAffiliateV2({ wallet, database }), {
    checked: 0,
    refunded: 0,
    pending: 0,
  })
  rekonsiliasi = rekonsiliasiAffiliateV2Batch(userId, batchId, database)
  assert.equal(rekonsiliasi.balanced, true)
})

test('batal job dan batch ter-charge mengembalikan saldo tepat sekali', () => {
  const database = buatDb()
  const { userId, batchId, jobIds } = buatBatch(database)
  const wallet = new WalletUji(10_000)
  chargeAffiliateV2Batch(userId, batchId, { wallet, database })

  const batal = batalkanJobV2(userId, jobIds[0], database, { wallet })
  assert.equal(batal.status, 'cancelled')
  assert.equal(batal.refund_status, 'tercatat')
  assert.ok(batal.refunded_at)
  assert.equal(batal.refund_amount, 1000)
  assert.equal(wallet.saldo, 6000)

  const detail = batalkanBatchV2(userId, batchId, database, { wallet })
  assert.ok(detail.jobs.every((job) => job.status === 'cancelled'))
  assert.equal(wallet.saldo, 10_000, 'seluruh batch batal, saldo kembali utuh')
  assert.equal(detail.billing.totals.charged, 5000)
  assert.equal(detail.billing.totals.refunded, 5000)
  assert.equal(detail.billing.totals.net, 0)
  assert.equal(detail.billing.balanced, true)
  // Sapuan sesudahnya tidak mengembalikan lagi.
  assert.deepEqual(sapuRefundAffiliateV2({ wallet, database }), {
    checked: 0,
    refunded: 0,
    pending: 0,
  })
  assert.equal(wallet.saldo, 10_000)
})

test('isolasi: batch dan job user lain tidak terbaca billing', () => {
  const database = buatDb()
  const { batchId, jobIds } = buatBatch(database)
  const wallet = new WalletUji(10_000)
  assertBillingGalat(
    () => chargeAffiliateV2Batch(999999, batchId, { wallet, database }),
    'BATCH_NOT_FOUND',
    404,
  )
  assertBillingGalat(
    () => refundAffiliateV2Job(999999, jobIds[0], { wallet, database }),
    'JOB_NOT_FOUND',
    404,
  )
  assertBillingGalat(
    () => rekonsiliasiAffiliateV2Batch(999999, batchId, database),
    'BATCH_NOT_FOUND',
    404,
  )
})

function campaignSiapSubmit(database: Database.Database, role = 'user') {
  const userId = userBerikutnya++
  database
    .prepare(
      "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', ?, 1)",
    )
    .run(userId, `v2bs-${userId}@test.local`, role)
  const campaign = buatCampaignV2(
    userId,
    { name: 'Kemeja Linen', platform: 'tiktok', style_key: 'review_kamera', visible_mode: 'face_product' },
    database,
  )
  createAffiliateV2TruthSheet(
    userId,
    {
      campaign_id: campaign.id,
      product_name: 'Kemeja Linen',
      category: 'fashion',
      platform: 'tiktok',
      photo_urls: ['https://contoh.test/kemeja.jpg'],
      variants: ['Putih'],
      selected_variant: 'Putih',
      visible_features: ['potongannya longgar'],
      pain_points: ['outfit untuk acara keluarga'],
    },
    database,
  )
  confirmAffiliateV2TruthSheet(userId, campaign.id, { photo_rights_confirmed: true }, database)
  // Paket 6: pratinjau karakter disetujui sebelum submit batch.
  database
    .prepare(
      `UPDATE affiliate_v2_campaign
          SET character_preview_url = 'https://contoh.test/karakter.jpg',
              character_preview_status = 'disetujui',
              character_approved_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
    )
    .run(campaign.id)
  return { userId, campaignId: campaign.id }
}

test('submit snapshot ditetapkan: charge atomik, job antre, submit ganda tanpa potong lagi', () => {
  const database = buatDb()
  const { userId, campaignId } = campaignSiapSubmit(database)
  const wallet = new WalletUji(10_000)
  const kunci = `submit-billing-${kunciBerikutnya++}`
  const detail = submitBatchV2(
    userId,
    campaignId,
    { size: 5, submit_idempotency_key: kunci, seed: 'billing-1' },
    { styleFlags: SEMUA_GAYA_MENYALA, priceSnapshot: SNAPSHOT, wallet },
    database,
  )
  assert.equal(detail.created, true)
  assert.equal(detail.price.status, 'ditetapkan')
  assert.equal(detail.price.price_per_video, 1000)
  assert.equal(detail.price.charged, true)
  assert.ok(detail.jobs.every((job) => job.status === 'queued'))
  assert.equal(wallet.saldo, 5000)
  assert.equal(detail.billing.totals.net, 5000)

  const lagi = submitBatchV2(
    userId,
    campaignId,
    { size: 5, submit_idempotency_key: kunci, seed: 'billing-1' },
    { styleFlags: SEMUA_GAYA_MENYALA, priceSnapshot: SNAPSHOT, wallet },
    database,
  )
  assert.equal(lagi.created, false)
  assert.equal(lagi.batch.id, detail.batch.id)
  assert.equal(wallet.saldo, 5000, 'submit ganda tidak memotong dua kali')
})

test('submit saldo kurang: tidak ada batch, truth sheet tidak terkunci, saldo utuh', () => {
  const database = buatDb()
  const { userId, campaignId } = campaignSiapSubmit(database)
  const wallet = new WalletUji(4999)
  assert.throws(
    () =>
      submitBatchV2(
        userId,
        campaignId,
        { size: 5, submit_idempotency_key: `submit-billing-${kunciBerikutnya++}` },
        { styleFlags: SEMUA_GAYA_MENYALA, priceSnapshot: SNAPSHOT, wallet },
        database,
      ),
    (err: unknown) =>
      err instanceof Error && (err as { code?: string }).code === 'SALDO_TIDAK_CUKUP',
  )
  assert.equal(wallet.saldo, 4999)
  assert.equal(wallet.panggilanCharge, 0)
  const batch = database
    .prepare('SELECT COUNT(*) AS n FROM affiliate_v2_batch WHERE campaign_id = ?')
    .get(campaignId) as { n: number }
  assert.equal(batch.n, 0, 'penolakan pra-saldo tidak membuat batch')
  assert.equal(getAffiliateV2TruthSheet(userId, campaignId, database).status, 'confirmed')
})

test('submit charge gagal di wallet: batch ikut batal, tidak ada job antre tanpa bayar', () => {
  const database = buatDb()
  const { userId, campaignId } = campaignSiapSubmit(database)
  const wallet = new WalletUji(10_000)
  wallet.gagalChargePadaPanggilan = 2
  // Wallet tanpa balance(): penolakan terjadi di tengah charge, bukan cek awal.
  const walletTanpaCekSaldo: AffiliateV2WalletAdapter = {
    charge: (input) => wallet.charge(input),
    refund: (input) => wallet.refund(input),
  }
  assert.throws(
    () =>
      submitBatchV2(
        userId,
        campaignId,
        { size: 5, submit_idempotency_key: `submit-billing-${kunciBerikutnya++}` },
        { styleFlags: SEMUA_GAYA_MENYALA, priceSnapshot: SNAPSHOT, wallet: walletTanpaCekSaldo },
        database,
      ),
    (err: unknown) =>
      err instanceof Error && (err as { code?: string }).code === 'WALLET_GAGAL_UJI',
  )
  assert.equal(wallet.saldo, 10_000, 'potongan pertama dikompensasi')
  const batch = database
    .prepare('SELECT COUNT(*) AS n FROM affiliate_v2_batch WHERE campaign_id = ?')
    .get(campaignId) as { n: number }
  assert.equal(batch.n, 0, 'batch batal bersama charge-nya')
  assert.equal(getAffiliateV2TruthSheet(userId, campaignId, database).status, 'confirmed')
})

test('admin gagal terminal: refund tercatat nol tanpa menyentuh wallet', () => {
  const database = buatDb()
  const { userId, batchId, jobIds } = buatBatch(database, { role: 'admin', jumlahJob: 1 })
  const wallet = new WalletUji(0)
  chargeAffiliateV2Batch(userId, batchId, { wallet, database })
  transitionAffiliateV2Job(userId, jobIds[0], 'generating', {}, database)
  transitionAffiliateV2Job(userId, jobIds[0], 'failed_terminal', {}, database)
  const hasil = refundAffiliateV2Job(userId, jobIds[0], { wallet, database })
  assert.equal(hasil.recorded, true)
  assert.equal(hasil.amount, 0)
  assert.equal(hasil.job.status, 'refunded')
  assert.equal(wallet.panggilanRefund, 0)
})

test('worker hanya mengambil job antre ter-charge', async () => {
  const database = buatDb()
  const belumCharge = buatBatch(database, { jumlahJob: 1 })
  const antreTanpaKunci = buatBatch(database, { jumlahJob: 1, status: 'queued' })
  const tercharge = buatBatch(database, { jumlahJob: 1 })
  const wallet = new WalletUji(10_000)
  chargeAffiliateV2Batch(tercharge.userId, tercharge.batchId, { wallet, database })
  let dipanggil = 0
  const worker = createAffiliateV2Worker({
    database,
    enabled: true,
    styleFlags: SEMUA_GAYA_MENYALA,
    log: () => {},
    wallet,
    adapter: {
      async generate(ctx) {
        dipanggil += 1
        return { upstreamJobId: `up-${ctx.job.id}`, upstreamAccountId: 'lane-uji', resultUrl: 'https://contoh.test/x.mp4' }
      },
    },
  })
  const hasil = await worker.tick()
  assert.equal(hasil.claimed, 1)
  assert.equal(dipanggil, 1)
  assert.equal(getAffiliateV2Job(belumCharge.userId, belumCharge.jobIds[0], database)?.status, 'script_validated')
  assert.equal(getAffiliateV2Job(antreTanpaKunci.userId, antreTanpaKunci.jobIds[0], database)?.status, 'queued')
  assert.equal(getAffiliateV2Job(tercharge.userId, tercharge.jobIds[0], database)?.status, 'finishing')
  assert.equal(listAffiliateV2Jobs(tercharge.userId, tercharge.batchId, database).length, 1)
})

test('wallet produksi nominal: idempoten, saldo kurang, kunci beda nominal, refund tepat sekali', () => {
  const userId = 7501
  dbGlobal
    .prepare(
      "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, 'v2wallet@test.local', 'x', 'Wallet Uji', 'user', 1)",
    )
    .run(userId)
  dbGlobal.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 3000)').run(userId)

  const potong = potongSaldoNexabotNominal(userId, 1000, 'affiliate-v2:charge:uji:1')
  assert.equal(potong.ok, true)
  if (potong.ok !== true) throw new Error('potong harus ok')
  assert.equal(potong.hasil.deducted, 1000)
  assert.equal(saldoNexabotServer(userId), 2000)

  const lagi = potongSaldoNexabotNominal(userId, 1000, 'affiliate-v2:charge:uji:1')
  assert.equal(lagi.ok, true)
  if (lagi.ok !== true) throw new Error('potong idempoten harus ok')
  assert.equal(lagi.hasil.usageId, potong.hasil.usageId)
  assert.equal(lagi.hasil.idempoten, true)
  assert.equal(saldoNexabotServer(userId), 2000, 'kunci sama tidak memotong dua kali')

  const bedaNominal = potongSaldoNexabotNominal(userId, 500, 'affiliate-v2:charge:uji:1')
  assert.equal(bedaNominal.ok, false)
  assert.equal(saldoNexabotServer(userId), 2000)

  const kurang = potongSaldoNexabotNominal(userId, 5000, 'affiliate-v2:charge:uji:2')
  assert.equal(kurang.ok, false)
  assert.equal(saldoNexabotServer(userId), 2000, 'saldo kurang tidak menyentuh saldo')

  const refund = refundSaldoNexabotNominal(potong.hasil.usageId)
  assert.deepEqual(refund, { ok: true, refunded: true, amount: 1000 })
  assert.equal(saldoNexabotServer(userId), 3000)
  const refundLagi = refundSaldoNexabotNominal(potong.hasil.usageId)
  assert.deepEqual(refundLagi, { ok: true, refunded: false, amount: 1000 })
  assert.equal(saldoNexabotServer(userId), 3000, 'refund ganda no-op')
  assert.deepEqual(refundSaldoNexabotNominal(99999999), { ok: false, refunded: false, amount: 0 })
})

test('isolasi: flag mati, route billing di belakang gerbang, wallet lama tidak ditulis ulang', () => {
  const flags = read('server/lib/featureFlags.ts')
  assert.ok(flags.includes('export const AFFILIATE_V2_ENABLED = false'), 'flag tetap mati')
  const route = read('server/routes/affiliateV2.ts')
  assert.ok(route.includes("'/batch/:batchId/billing'"), 'rekonsiliasi terbaca lewat route')
  assert.ok(
    route.indexOf('AFFILIATE_V2_DISABLED') < route.indexOf("'/batch/:batchId/billing'"),
    'gerbang flag mendahului endpoint billing',
  )
  assert.ok(!route.includes('priceSnapshot'), 'route produksi tidak menyerahkan snapshot ditetapkan')
  const billing = read('server/lib/affiliateV2Billing.ts')
  assert.ok(!billing.includes('nexabotGlobalQueue'), 'billing tidak menyentuh antrean global')
})
