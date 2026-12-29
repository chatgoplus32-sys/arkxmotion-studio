// ─── Campaign, batch, dan status job V2 (Fase 1 Paket 7, 29 Des 2026) ─────
// Mengunci kontrak desain Paket 7: satu batch aktif per campaign, submit
// idempoten, mesin status job dengan transisi sah/illegal, penghitung dan
// status batch turunan, attempt tercatat per percobaan dengan klasifikasi,
// refund idempoten tepat satu, tautan charge, snapshot versi, riwayat angle
// untuk perencana Paket 5, dan isolasi antar-user. Basis data sementara
// lokal, bukan produksi.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
const { default: db } = await import('../server/db.js')
const {
  AffiliateV2JobsError,
  createAffiliateV2Batch,
  createAffiliateV2Campaign,
  deriveAffiliateV2BatchStatus,
  finishAffiliateV2Attempt,
  getAffiliateV2AngleHistory,
  getAffiliateV2Batch,
  getAffiliateV2Campaign,
  getAffiliateV2Job,
  isLegalAffiliateV2JobTransition,
  linkAffiliateV2JobCharge,
  listAffiliateV2Attempts,
  listAffiliateV2Jobs,
  recordAffiliateV2JobRefund,
  transitionAffiliateV2Job,
} = await import('../server/lib/affiliateV2Jobs.js')
import type { AffiliateV2AngleCard } from '../shared/affiliateV2AnglePlanner.js'
import type { AffiliateV2JobInput } from '../server/lib/affiliateV2Jobs.js'

after(() => db.close())

let userBerikutnya = 7100
function buatUser(): number {
  const id = userBerikutnya++
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', 'user', 1)",
  ).run(id, `v2job-${id}@test.local`)
  return id
}

function kartuAngle(index: number): AffiliateV2AngleCard {
  return {
    index,
    hook_type: 'pertanyaan_penasaran',
    emotion: 'penasaran',
    pain_point: `momen uji ${index}`,
    action: 'pegang produk di samping wajah',
    background: `latar uji ${index}`,
    camera: 'medium_close_up',
    outfit_light: 'atasan netral, cahaya pagi',
    cta_index: index % 10,
    seed: `seed-${index}`,
  }
}

function jobUji(index: number, extra: Partial<AffiliateV2JobInput> = {}): AffiliateV2JobInput {
  return {
    angle: kartuAngle(index),
    dialog: `Dialog uji ${index}. Klik keranjang kuningnya sekarang ya.`,
    hook: `Dialog uji ${index}.`,
    cta: 'Klik keranjang kuningnya sekarang ya.',
    caption: `Caption uji ${index} #ad`,
    hashtags: ['#Uji'],
    prompt_json: { versi: 1, dialog: `Dialog uji ${index}.` },
    validator_report: { ok: true, failures: [] },
    initial_status: 'script_validated',
    ...extra,
  }
}

let kunciBerikutnya = 0
function campaignUji(userId: number) {
  return createAffiliateV2Campaign(userId, {
    name: 'Campaign Uji',
    platform: 'tiktok',
    style_key: 'review_kamera',
    visible_mode: 'face_product',
  })
}

function batchUji(
  userId: number,
  campaignId: number,
  extra: Record<string, unknown> = {},
) {
  const size = (extra.size as number) ?? 5
  return createAffiliateV2Batch(userId, {
    campaign_id: campaignId,
    size,
    seed: 'seed-batch-uji',
    submit_idempotency_key: `submit-${kunciBerikutnya++}`,
    versions: {
      truth_sheet: 3,
      style_card: 1,
      cta_bank: 1,
      moment_bank: 1,
      claim_rules: 1,
      prompt_schema: 1,
    },
    price_snapshot: { harga_satuan: 1000, total: 1000 * size },
    jobs: Array.from({ length: size }, (_, i) => jobUji(i)),
    ...extra,
  } as Parameters<typeof createAffiliateV2Batch>[1])
}

function assertJobsError(fn: () => unknown, code: string) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof AffiliateV2JobsError, `error layanan job, bukan ${String(error)}`)
    assert.equal((error as InstanceType<typeof AffiliateV2JobsError>).code, code)
    return true
  })
}

/** Antar satu job script_validated sampai terkirim lewat jalur sah penuh. */
function antarSampaiTerkirim(userId: number, jobId: number) {
  transitionAffiliateV2Job(userId, jobId, 'queued')
  transitionAffiliateV2Job(userId, jobId, 'generating')
  transitionAffiliateV2Job(userId, jobId, 'finishing')
  transitionAffiliateV2Job(userId, jobId, 'qa', {
    final_file_url: `https://contoh.test/video-${jobId}.mp4`,
  })
  return transitionAffiliateV2Job(userId, jobId, 'delivered', {
    result_url: `https://contoh.test/video-${jobId}.mp4`,
  })
}

test('batch dan job tercipta dengan snapshot versi, harga, dan penghitung awal', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  assert.equal(campaign.character_source, 'ai_default')
  assert.equal(campaign.face_photo_delete_at, null)

  const { batch, jobs, created } = batchUji(userId, campaign.id)
  assert.equal(created, true)
  assert.equal(batch.status, 'active')
  assert.equal(batch.size, 5)
  assert.deepEqual(batch.versions, {
    truth_sheet: 3,
    style_card: 1,
    cta_bank: 1,
    moment_bank: 1,
    claim_rules: 1,
    prompt_schema: 1,
  })
  assert.deepEqual(batch.price_snapshot, { harga_satuan: 1000, total: 5000 })
  assert.equal(batch.delivered_count, 0)
  assert.equal(batch.completed_count, 0)
  assert.equal(jobs.length, 5)
  assert.ok(jobs.every((job) => job.status === 'script_validated'))
  assert.equal(jobs[2].angle.background, 'latar uji 2')
  assert.deepEqual(jobs[2].hashtags, ['#Uji'])
})

test('submit ganda dengan kunci sama menghasilkan satu batch, kunci sama user lain terpisah', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  const pertama = batchUji(userId, campaign.id, { submit_idempotency_key: 'klik-ganda' })
  const kedua = batchUji(userId, campaign.id, { submit_idempotency_key: 'klik-ganda' })
  assert.equal(kedua.created, false)
  assert.equal(kedua.batch.id, pertama.batch.id)
  const jumlah = db
    .prepare('SELECT COUNT(*) AS n FROM affiliate_v2_batch WHERE user_id = ?')
    .get(userId) as { n: number }
  assert.equal(jumlah.n, 1)

  const userLain = buatUser()
  const campaignLain = campaignUji(userLain)
  const milikLain = batchUji(userLain, campaignLain.id, {
    submit_idempotency_key: 'klik-ganda',
  })
  assert.equal(milikLain.created, true)
  assert.notEqual(milikLain.batch.id, pertama.batch.id)
})

test('satu batch aktif per campaign ditegakkan, pilot dikecualikan, batch baru sesudah selesai', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  const { batch, jobs } = batchUji(userId, campaign.id)

  assertJobsError(() => batchUji(userId, campaign.id), 'BATCH_AKTIF_SUDAH_ADA')

  const pilot = batchUji(userId, campaign.id, {
    size: 1,
    is_pilot: true,
    parent_batch_id: batch.id,
  })
  assert.equal(pilot.batch.is_pilot, true)
  assert.equal(pilot.batch.parent_batch_id, batch.id)
  assert.equal(pilot.jobs.length, 1)

  for (const job of jobs) antarSampaiTerkirim(userId, job.id)
  const selesai = getAffiliateV2Batch(userId, batch.id)!
  assert.equal(selesai.status, 'completed')
  assert.equal(selesai.delivered_count, 5)
  assert.equal(selesai.completed_count, 5)
  assert.ok(selesai.finished_at)

  const berikut = batchUji(userId, campaign.id)
  assert.equal(berikut.created, true)
})

test('ukuran batch dan jumlah job divalidasi', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  assertJobsError(() => batchUji(userId, campaign.id, { size: 7 }), 'BATCH_SIZE_INVALID')
  assertJobsError(
    () => batchUji(userId, campaign.id, { size: 1 }),
    'BATCH_SIZE_INVALID',
  )
  assertJobsError(
    () =>
      createAffiliateV2Batch(userId, {
        campaign_id: campaign.id,
        size: 5,
        seed: 's',
        submit_idempotency_key: 'kurang-job',
        versions: {},
        price_snapshot: {},
        jobs: [jobUji(0)],
      }),
    'BATCH_JOBS_MISMATCH',
  )
  assertJobsError(
    () => batchUji(userId, 999999),
    'CAMPAIGN_NOT_FOUND',
  )
})

test('seluruh transisi sah diterima, termasuk retry terklasifikasi dari tiap tahap', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  const { jobs } = batchUji(userId, campaign.id, {
    jobs: [
      jobUji(0, { initial_status: 'planned' }),
      jobUji(1, { initial_status: 'planned' }),
      jobUji(2),
      jobUji(3),
      jobUji(4),
    ],
  })
  const [a, b, c, d, e] = jobs

  // planned -> script_validated -> queued -> generating -> retrying -> queued
  transitionAffiliateV2Job(userId, a.id, 'script_validated')
  transitionAffiliateV2Job(userId, a.id, 'queued')
  transitionAffiliateV2Job(userId, a.id, 'generating')
  finishAffiliateV2Attempt(userId, a.id, {
    qa_classification: 'upstream',
    retry_reason: 'upstream timeout',
  })
  transitionAffiliateV2Job(userId, a.id, 'retrying')
  transitionAffiliateV2Job(userId, a.id, 'queued')
  // generating -> finishing -> retrying (finishing gagal tidak menggantung)
  transitionAffiliateV2Job(userId, a.id, 'generating')
  transitionAffiliateV2Job(userId, a.id, 'finishing')
  finishAffiliateV2Attempt(userId, a.id, {
    qa_classification: 'watermark',
    retry_reason: 'watermark belum bersih',
  })
  transitionAffiliateV2Job(userId, a.id, 'retrying')
  transitionAffiliateV2Job(userId, a.id, 'queued')
  // generating -> finishing -> qa -> retrying -> queued -> ... -> delivered
  transitionAffiliateV2Job(userId, a.id, 'generating')
  transitionAffiliateV2Job(userId, a.id, 'finishing')
  transitionAffiliateV2Job(userId, a.id, 'qa', {
    final_file_url: 'https://contoh.test/a.mp4',
  })
  assertJobsError(() => transitionAffiliateV2Job(userId, a.id, 'retrying'), 'PERCOBAAN_HABIS')
  const terkirim = transitionAffiliateV2Job(userId, a.id, 'delivered', {
    result_url: 'https://contoh.test/a.mp4',
    qa_report: { ok: true },
  })
  assert.equal(terkirim.status, 'delivered')
  assert.equal(terkirim.attempt_count, 3)

  // planned -> cancelled; script_validated -> cancelled; queued -> cancelled
  assert.equal(transitionAffiliateV2Job(userId, b.id, 'cancelled').status, 'cancelled')
  assert.equal(transitionAffiliateV2Job(userId, c.id, 'cancelled').status, 'cancelled')
  transitionAffiliateV2Job(userId, d.id, 'queued')
  assert.equal(transitionAffiliateV2Job(userId, d.id, 'cancelled').status, 'cancelled')

  // generating -> failed_terminal -> refunded lewat pencatatan idempoten
  transitionAffiliateV2Job(userId, e.id, 'queued')
  transitionAffiliateV2Job(userId, e.id, 'generating')
  transitionAffiliateV2Job(userId, e.id, 'failed_terminal', {
    error_code: 'UPSTREAM_DITOLAK',
    error_message: 'Upstream menolak permintaan.',
  })
  const refund = recordAffiliateV2JobRefund(userId, e.id, 'refund-e')
  assert.equal(refund.job.status, 'refunded')

  // finishing -> failed_terminal dan qa -> failed_terminal, retrying -> failed_terminal
  const campaign2 = campaignUji(userId)
  const batch2 = batchUji(userId, campaign2.id)
  const [f, g, h] = batch2.jobs
  transitionAffiliateV2Job(userId, f.id, 'queued')
  transitionAffiliateV2Job(userId, f.id, 'generating')
  transitionAffiliateV2Job(userId, f.id, 'finishing')
  assert.equal(
    transitionAffiliateV2Job(userId, f.id, 'failed_terminal').status,
    'failed_terminal',
  )
  transitionAffiliateV2Job(userId, g.id, 'queued')
  transitionAffiliateV2Job(userId, g.id, 'generating')
  transitionAffiliateV2Job(userId, g.id, 'finishing')
  transitionAffiliateV2Job(userId, g.id, 'qa', {
    final_file_url: 'https://contoh.test/g.mp4',
  })
  assert.equal(
    transitionAffiliateV2Job(userId, g.id, 'failed_terminal').status,
    'failed_terminal',
  )
  transitionAffiliateV2Job(userId, h.id, 'queued')
  transitionAffiliateV2Job(userId, h.id, 'generating')
  transitionAffiliateV2Job(userId, h.id, 'retrying')
  assert.equal(
    transitionAffiliateV2Job(userId, h.id, 'failed_terminal').status,
    'failed_terminal',
  )
})

test('transisi ilegal ditolak, termasuk lompatan dan keluar dari status akhir', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  const { jobs } = batchUji(userId, campaign.id, {
    jobs: [jobUji(0, { initial_status: 'planned' }), jobUji(1), jobUji(2), jobUji(3), jobUji(4)],
  })
  const [a, b, c, d] = jobs
  assert.equal(isLegalAffiliateV2JobTransition('planned', 'delivered'), false)
  assertJobsError(() => transitionAffiliateV2Job(userId, a.id, 'delivered'), 'TRANSISI_TIDAK_SAH')
  assertJobsError(() => transitionAffiliateV2Job(userId, a.id, 'queued'), 'TRANSISI_TIDAK_SAH')
  assertJobsError(() => transitionAffiliateV2Job(userId, b.id, 'qa'), 'TRANSISI_TIDAK_SAH')
  assertJobsError(() => transitionAffiliateV2Job(userId, b.id, 'generating'), 'TRANSISI_TIDAK_SAH')

  antarSampaiTerkirim(userId, c.id)
  assertJobsError(() => transitionAffiliateV2Job(userId, c.id, 'queued'), 'TRANSISI_TIDAK_SAH')
  assertJobsError(() => transitionAffiliateV2Job(userId, c.id, 'cancelled'), 'TRANSISI_TIDAK_SAH')

  // Pembatalan sesudah generate mulai ditolak.
  transitionAffiliateV2Job(userId, d.id, 'queued')
  transitionAffiliateV2Job(userId, d.id, 'generating')
  assertJobsError(() => transitionAffiliateV2Job(userId, d.id, 'cancelled'), 'TRANSISI_TIDAK_SAH')
  // Refund tidak pernah transisi polos tanpa kunci.
  transitionAffiliateV2Job(userId, d.id, 'failed_terminal')
  assertJobsError(() => transitionAffiliateV2Job(userId, d.id, 'refunded'), 'REFUND_HARUS_IDEMPOTEN')

  // Terkirim tanpa file final ditolak.
  const e = jobs[4]
  transitionAffiliateV2Job(userId, e.id, 'queued')
  transitionAffiliateV2Job(userId, e.id, 'generating')
  transitionAffiliateV2Job(userId, e.id, 'finishing')
  transitionAffiliateV2Job(userId, e.id, 'qa', {
    final_file_url: 'https://contoh.test/e.mp4',
  })
  assertJobsError(() => transitionAffiliateV2Job(userId, e.id, 'delivered'), 'RESULT_URL_REQUIRED')
})

test('attempt tercatat per percobaan dengan klasifikasi dan id upstream', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  const { jobs } = batchUji(userId, campaign.id)
  const job = jobs[0]
  transitionAffiliateV2Job(userId, job.id, 'queued')
  transitionAffiliateV2Job(userId, job.id, 'generating', {
    upstream_job_id: 'up-1',
    upstream_account_id: 'akun-1',
  })
  finishAffiliateV2Attempt(userId, job.id, {
    qa_classification: 'dialog',
    retry_reason: 'dialog tidak persis',
  })
  transitionAffiliateV2Job(userId, job.id, 'retrying')
  transitionAffiliateV2Job(userId, job.id, 'queued')
  transitionAffiliateV2Job(userId, job.id, 'generating', { upstream_job_id: 'up-2' })
  transitionAffiliateV2Job(userId, job.id, 'finishing')
  transitionAffiliateV2Job(userId, job.id, 'qa', {
    final_file_url: 'https://contoh.test/ok.mp4',
  })
  finishAffiliateV2Attempt(userId, job.id, { qa_classification: 'lolos' })
  transitionAffiliateV2Job(userId, job.id, 'delivered', {
    result_url: 'https://contoh.test/ok.mp4',
  })

  const attempts = listAffiliateV2Attempts(userId, job.id)
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0].attempt_number, 1)
  assert.equal(attempts[0].upstream_job_id, 'up-1')
  assert.equal(attempts[0].upstream_account_id, 'akun-1')
  assert.equal(attempts[0].qa_classification, 'dialog')
  assert.equal(attempts[0].retry_reason, 'dialog tidak persis')
  assert.ok(attempts[0].started_at && attempts[0].finished_at)
  assert.equal(attempts[1].attempt_number, 2)
  assert.equal(attempts[1].qa_classification, 'lolos')
  assert.equal(getAffiliateV2Job(userId, job.id)!.attempt_count, 2)
})

test('penghitung dan status batch turunan benar, termasuk selesai sebagian gagal', () => {
  assert.equal(
    deriveAffiliateV2BatchStatus({ total: 5, delivered: 2, failed: 0, completed: 2, cancelled: 0 }),
    'active',
  )
  assert.equal(
    deriveAffiliateV2BatchStatus({ total: 5, delivered: 5, failed: 0, completed: 5, cancelled: 0 }),
    'completed',
  )
  assert.equal(
    deriveAffiliateV2BatchStatus({ total: 5, delivered: 3, failed: 2, completed: 5, cancelled: 0 }),
    'partially_failed',
  )
  assert.equal(
    deriveAffiliateV2BatchStatus({ total: 5, delivered: 0, failed: 5, completed: 5, cancelled: 0 }),
    'failed',
  )
  assert.equal(
    deriveAffiliateV2BatchStatus({ total: 5, delivered: 0, failed: 0, completed: 5, cancelled: 5 }),
    'cancelled',
  )

  const userId = buatUser()
  const campaign = campaignUji(userId)
  const { batch, jobs } = batchUji(userId, campaign.id)
  antarSampaiTerkirim(userId, jobs[0].id)
  antarSampaiTerkirim(userId, jobs[1].id)
  antarSampaiTerkirim(userId, jobs[2].id)
  transitionAffiliateV2Job(userId, jobs[3].id, 'queued')
  transitionAffiliateV2Job(userId, jobs[3].id, 'generating')
  transitionAffiliateV2Job(userId, jobs[3].id, 'failed_terminal')
  // Gagal terminal yang belum refund membuat batch tetap aktif.
  let sekarang = getAffiliateV2Batch(userId, batch.id)!
  assert.equal(sekarang.status, 'active')
  assert.equal(sekarang.failed_count, 1)
  recordAffiliateV2JobRefund(userId, jobs[3].id, 'refund-sebagian')
  transitionAffiliateV2Job(userId, jobs[4].id, 'cancelled')

  sekarang = getAffiliateV2Batch(userId, batch.id)!
  assert.equal(sekarang.status, 'partially_failed')
  assert.equal(sekarang.delivered_count, 3)
  assert.equal(sekarang.failed_count, 1)
  assert.equal(sekarang.completed_count, 5)
  assert.ok(sekarang.finished_at)
})

test('refund idempoten tepat satu, kunci lain dan status salah ditolak', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  const { jobs } = batchUji(userId, campaign.id)
  const [a, b] = jobs

  assertJobsError(() => recordAffiliateV2JobRefund(userId, a.id, 'r-1'), 'REFUND_TIDAK_SAH')

  transitionAffiliateV2Job(userId, a.id, 'queued')
  transitionAffiliateV2Job(userId, a.id, 'generating')
  transitionAffiliateV2Job(userId, a.id, 'failed_terminal')
  const pertama = recordAffiliateV2JobRefund(userId, a.id, 'r-1')
  assert.equal(pertama.recorded, true)
  assert.ok(pertama.job.refunded_at)
  const kedua = recordAffiliateV2JobRefund(userId, a.id, 'r-1')
  assert.equal(kedua.recorded, false)
  assert.equal(kedua.job.refunded_at, pertama.job.refunded_at)
  assertJobsError(() => recordAffiliateV2JobRefund(userId, a.id, 'r-lain'), 'REFUND_SUDAH_TERCATAT')

  transitionAffiliateV2Job(userId, b.id, 'queued')
  transitionAffiliateV2Job(userId, b.id, 'generating')
  transitionAffiliateV2Job(userId, b.id, 'failed_terminal')
  assertJobsError(() => recordAffiliateV2JobRefund(userId, b.id, 'r-1'), 'REFUND_KEY_DIPAKAI')
})

test('tautan charge idempoten, tagihan berbeda ditolak', () => {
  const userId = buatUser()
  const campaign = campaignUji(userId)
  const { jobs } = batchUji(userId, campaign.id)
  const job = jobs[0]
  assert.equal(linkAffiliateV2JobCharge(userId, job.id, 555).charge_usage_id, 555)
  assert.equal(linkAffiliateV2JobCharge(userId, job.id, 555).charge_usage_id, 555)
  assertJobsError(() => linkAffiliateV2JobCharge(userId, job.id, 556), 'CHARGE_SUDAH_TERTAUT')
})

test('data user lain tidak bisa dibaca atau diubah', () => {
  const userId = buatUser()
  const userLain = buatUser()
  const campaign = campaignUji(userId)
  const { batch, jobs } = batchUji(userId, campaign.id)

  assert.equal(getAffiliateV2Campaign(userLain, campaign.id), null)
  assert.equal(getAffiliateV2Batch(userLain, batch.id), null)
  assert.equal(getAffiliateV2Job(userLain, jobs[0].id), null)
  assert.deepEqual(listAffiliateV2Jobs(userLain, batch.id), [])
  assert.deepEqual(listAffiliateV2Attempts(userLain, jobs[0].id), [])
  assertJobsError(
    () => transitionAffiliateV2Job(userLain, jobs[0].id, 'queued'),
    'JOB_NOT_FOUND',
  )
  assertJobsError(
    () => recordAffiliateV2JobRefund(userLain, jobs[0].id, 'r-x'),
    'JOB_NOT_FOUND',
  )
  assertJobsError(() => batchUji(userLain, campaign.id), 'CAMPAIGN_NOT_FOUND')
  assert.deepEqual(
    getAffiliateV2AngleHistory(userLain, { campaign_id: campaign.id }),
    [],
  )
})

test('riwayat angle produk sama dari campaign sebelumnya untuk perencana', () => {
  const userId = buatUser()
  const campaignA = campaignUji(userId)
  const campaignB = campaignUji(userId)
  for (const campaign of [campaignA, campaignB]) {
    db.prepare(
      `INSERT INTO affiliate_v2_product_truth
         (user_id, campaign_id, status, product_name, platform)
       VALUES (?, ?, 'confirmed', 'Tumbler Stainless', 'tiktok')`,
    ).run(userId, campaign.id)
  }
  const batchA = batchUji(userId, campaignA.id)

  const riwayat = getAffiliateV2AngleHistory(userId, {
    campaign_id: campaignB.id,
    product_name: 'tumbler stainless',
  })
  assert.equal(riwayat.length, 5)
  assert.equal(riwayat[0].hook_type, 'pertanyaan_penasaran')
  assert.equal(riwayat[0].background, 'latar uji 0')

  const dikecualikan = getAffiliateV2AngleHistory(userId, {
    campaign_id: campaignB.id,
    product_name: 'Tumbler Stainless',
    exclude_batch_id: batchA.batch.id,
  })
  assert.deepEqual(dikecualikan, [])
})
