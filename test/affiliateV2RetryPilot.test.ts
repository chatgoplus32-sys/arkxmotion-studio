// ─── Retry/pilot/pratinjau karakter V2 (Fase 2 Paket 6, 29 Des 2026) ─────
// Mengunci kontrak rencana Fase 2 Paket 6 dengan adaptor mock (tanpa
// generate live, tanpa charge nyata, tanpa media produksi): retry
// terklasifikasi maksimal 3 attempt generate tanpa charge ulang, retry
// finishing/QA/bisukan ekor tidak membakar attempt, ekor tunggal
// dibisukan lalu QA ulang file berubah, terminal + refund tepat sekali
// sesudah batas habis, pilot menahan sisa batch dan gagalnya tidak
// membakar sisa, pratinjau karakter disetujui sebelum submit, dan
// metrik ekonomi attempt tercatat.
import test from 'node:test'
import Database from 'better-sqlite3'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const { ensureAffiliateV2Schema } = await import('../server/lib/affiliateV2Schema.js')
const { getAffiliateV2Batch, getAffiliateV2Campaign, getAffiliateV2Job, listAffiliateV2Attempts } =
  await import('../server/lib/affiliateV2Jobs.js')
const {
  AffiliateV2UpstreamError,
  createAffiliateV2Worker,
} = await import('../server/lib/affiliateV2Worker.js')
const { putuskanRetryAffiliateV2, ringkasanEkonomiRetryAffiliateV2 } = await import(
  '../server/lib/affiliateV2Retry.js'
)
const {
  batalkanSisaBatchSesudahPilotGagalAffiliateV2,
  buatPratinjauKarakterAffiliateV2,
  lanjutkanBatchSesudahPilotGagalAffiliateV2,
  setujuiPratinjauKarakterAffiliateV2,
  tolakPratinjauKarakterAffiliateV2,
} = await import('../server/lib/affiliateV2Pilot.js')
const { buatCampaignV2, submitBatchV2 } = await import(
  '../server/lib/affiliateV2CampaignBatch.js'
)
const { confirmAffiliateV2TruthSheet, createAffiliateV2TruthSheet } = await import(
  '../server/lib/affiliateV2TruthSheet.js'
)
import type { AffiliateV2Style } from '../shared/affiliateV2Styles.js'
import type { AffiliateV2UpstreamAdapter } from '../server/lib/affiliateV2Worker.js'
import type { AffiliateV2FinishingAdapter } from '../server/lib/affiliateV2Finishing.js'
import type { AffiliateV2QaAdapter, AffiliateV2QaFrame } from '../server/lib/affiliateV2Qa.js'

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
const CTA = 'Sudah cek keranjang kuningnya belum?'
const dialogUntuk = (i: number) =>
  `Kaos hitam varian${i} ini bahannya adem dan jatuhnya rapi dipakai harian. ${CTA}`

function buatDb(): Database.Database {
  const database = new Database(':memory:')
  database.exec(
    'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password TEXT, name TEXT, role TEXT, approved INTEGER)',
  )
  ensureAffiliateV2Schema(database)
  return database
}

let userBerikutnya = 7600
let kunciBerikutnya = 0

function buatBatch(
  db: Database.Database,
  jumlahJob: number,
  opsi: { isPilot?: boolean; parentBatchId?: number; pilotState?: string } = {},
): { userId: number; campaignId: number; batchId: number; jobIds: number[] } {
  const userId = userBerikutnya++
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', 'user', 1)",
  ).run(userId, `v2r-${userId}@test.local`)
  const campaign = db
    .prepare(
      `INSERT INTO affiliate_v2_campaign (user_id, platform, style_key, visible_mode, status)
       VALUES (?, 'tiktok', 'review_kamera', 'face_product', 'active')`,
    )
    .run(userId)
  const campaignId = Number(campaign.lastInsertRowid)
  const batchId = buatBatchDiCampaign(db, userId, campaignId, jumlahJob, opsi)
  const jobIds = (
    db
      .prepare('SELECT id FROM affiliate_v2_job WHERE batch_id = ? ORDER BY video_index')
      .all(batchId) as { id: number }[]
  ).map((r) => r.id)
  return { userId, campaignId, batchId, jobIds }
}

function buatBatchDiCampaign(
  db: Database.Database,
  userId: number,
  campaignId: number,
  jumlahJob: number,
  opsi: { isPilot?: boolean; parentBatchId?: number; pilotState?: string } = {},
): number {
  const batch = db
    .prepare(
      `INSERT INTO affiliate_v2_batch
         (user_id, campaign_id, size, seed, submit_idempotency_key, is_pilot,
          parent_batch_id, pilot_state)
       VALUES (?, ?, ?, 'seed-uji', ?, ?, ?, ?)`,
    )
    .run(
      userId,
      campaignId,
      opsi.isPilot ? 1 : jumlahJob <= 5 ? 5 : jumlahJob <= 10 ? 10 : 15,
      `retry-uji-${kunciBerikutnya++}`,
      opsi.isPilot ? 1 : 0,
      opsi.parentBatchId ?? null,
      opsi.pilotState ?? 'tidak_ada',
    )
  const batchId = Number(batch.lastInsertRowid)
  for (let i = 0; i < jumlahJob; i++) {
    db.prepare(
      `INSERT INTO affiliate_v2_job
         (batch_id, user_id, video_index, status, dialog, cta,
          charge_usage_id, charge_amount, charge_idempotency_key)
       VALUES (?, ?, ?, 'queued', ?, ?, ?, 1000, ?)`,
    ).run(
      batchId,
      userId,
      i,
      dialogUntuk(kunciBerikutnya * 10 + i),
      CTA,
      800000 + kunciBerikutnya * 100 + i,
      `charge-retry-${kunciBerikutnya}-${i}`,
    )
  }
  return batchId
}

function bufferVideo(isi = 'x'): Buffer {
  const kepala = Buffer.alloc(16)
  kepala.writeUInt32BE(16, 0)
  kepala.write('ftypisom', 4, 'ascii')
  return Buffer.concat([kepala, Buffer.alloc(2048, isi)])
}

function adaptorFinishing(
  ubah: Partial<AffiliateV2FinishingAdapter> = {},
): AffiliateV2FinishingAdapter {
  return {
    async unduhRaw() {
      return bufferVideo('r')
    },
    async bersihkanWatermark() {
      return { buffer: bufferVideo('b'), applied: true, via: 'gemini-exact', terverifikasi: true }
    },
    async simpanFinal(_buffer, ctx) {
      return {
        url: `https://contoh.test/final-${ctx.job.id}-a${ctx.attemptNumber}.mp4`,
        key: `affiliate-v2-final/${ctx.job.id}-a${ctx.attemptNumber}.mp4`,
        storage: 'disk',
      }
    },
    async probeFinal() {
      return { durationSeconds: 15, width: 720, height: 1280, mimeType: 'video/mp4' }
    },
    ...ubah,
  }
}

function frameBersih(posisi: AffiliateV2QaFrame['posisi']): AffiliateV2QaFrame {
  return {
    posisi,
    produk_terlihat: true,
    jumlah_produk: 1,
    produk_sesuai: true,
    morphing_parah: false,
    jumlah_orang: 1,
    wajah_terlihat: true,
    mulut_terlihat: true,
    wajah_sesuai_referensi: null,
    background_sesuai: true,
    background_kosong: false,
    watermark_terlihat: false,
    teks_logo_mengganggu: false,
    safe_zone: true,
  }
}

function adaptorQa(ubah: Partial<AffiliateV2QaAdapter> = {}): AffiliateV2QaAdapter {
  return {
    async transkripFinal(ctx) {
      return { teks: ctx.job.dialog, metode: 'mock-asr', biaya: 10 }
    },
    async probeFinal(ctx) {
      return {
        durationSeconds: 15,
        width: 720,
        height: 1280,
        mimeType: 'video/mp4',
        hasAudio: true,
        playable: true,
        bytes: 2064,
        sha256: (ctx.job.final_file.sha256 as string) ?? undefined,
      }
    },
    async nilaiVisual(ctx) {
      return {
        frames: (['awal', 'tengah', 'akhir'] as const).map(frameBersih),
        skor_produk: 0.9,
        skor_wajah: null,
        karakter_konsisten: true,
        background_teramati: `latar-job-${ctx.job.id}-a${ctx.attemptNumber}`,
        metode: 'mock-visual',
        biaya: 5,
      }
    },
    ...ubah,
  }
}

function workerUji(
  db: Database.Database,
  adapter: AffiliateV2UpstreamAdapter,
  extra: Record<string, unknown> = {},
  refund = { panggilan: 0 },
) {
  return createAffiliateV2Worker({
    database: db,
    adapter,
    enabled: true,
    styleFlags: SEMUA_GAYA_MENYALA,
    log: () => {},
    retryConfig: { generateRetryBackoffMs: 0 },
    wallet: {
      charge: () => {
        throw new Error('retry tidak boleh charge ulang')
      },
      refund: ({ amount }: { amount: number }) => {
        refund.panggilan += 1
        return { refunded: true, amount }
      },
    },
    ...extra,
  })
}

const adaptorSukses: AffiliateV2UpstreamAdapter = {
  async generate(ctx) {
    return {
      upstreamJobId: `up-${ctx.job.id}-${ctx.attemptNumber}`,
      upstreamAccountId: `lane-${ctx.attemptNumber}`,
      resultUrl: `https://contoh.test/mentah-${ctx.job.id}-${ctx.attemptNumber}.mp4`,
      biayaProvider: 100,
    }
  },
}

test('keputusan retry murni mengikuti tindakan_saran dan batas attempt', () => {
  const dasar = {
    attemptCount: 1,
    finishingRetryCount: 0,
    qaRetryCount: 0,
    tailMuteCount: 0,
  }
  assert.equal(
    putuskanRetryAffiliateV2({
      ...dasar, sumber: 'finishing', klasifikasi: 'finishing_unduh_gagal',
      tindakanSaran: 'ulang_finishing',
    }).membakarAttempt,
    false,
  )
  assert.equal(
    putuskanRetryAffiliateV2({
      ...dasar, sumber: 'qa', klasifikasi: 'qa_error', tindakanSaran: 'ulang_qa',
      qaRetryCount: 2,
    }).aksi,
    'terminal',
    'retry QA habis terminal, bukan generate ulang',
  )
  assert.equal(
    putuskanRetryAffiliateV2({
      ...dasar, sumber: 'qa', klasifikasi: 'qa_sapaan', tindakanSaran: 'generate_ulang',
      attemptCount: 3,
    }).aksi,
    'terminal',
  )
  assert.equal(
    putuskanRetryAffiliateV2({
      ...dasar, sumber: 'qa', klasifikasi: 'qa_ekor_sesudah_cta',
      tindakanSaran: 'bisukan_ekor_finishing', tailMuteTersedia: false,
    }).aksi,
    'generate_ulang',
    'tanpa adaptor bisukan jatuh ke generate ulang',
  )
  assert.equal(
    putuskanRetryAffiliateV2({
      ...dasar, sumber: 'qa', klasifikasi: 'qa_label_ai_belum', tindakanSaran: 'terminal',
    }).aksi,
    'terminal',
  )
})

test('upstream gagal jelas di-retry maks 3 attempt tanpa charge ulang, lalu sukses', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 1)
  const refund = { panggilan: 0 }
  const konteks: { attempt: number; exclude: string[]; retry: unknown }[] = []
  let gagal = 0
  const adapter: AffiliateV2UpstreamAdapter = {
    async generate(ctx) {
      konteks.push({
        attempt: ctx.attemptNumber,
        exclude: ctx.excludeUpstreamAccountIds,
        retry: ctx.retry,
      })
      if (gagal < 2) {
        gagal += 1
        throw new AffiliateV2UpstreamError('UPSTREAM_429', '429 rate limit lane.', false, `lane-gagal-${gagal}`)
      }
      return adaptorSukses.generate(ctx)
    },
  }
  const worker = workerUji(
    db,
    adapter,
    { finishingAdapter: adaptorFinishing(), qaAdapter: adaptorQa() },
    refund,
  )
  assert.equal((await worker.tick()).retrying, 1)
  assert.equal(getAffiliateV2Job(userId, jobIds[0], db)?.status, 'retrying')
  assert.equal((await worker.tick()).retrying, 1)
  const hasil = await worker.tick()
  assert.equal(hasil.qaDelivered, 1)
  const job = getAffiliateV2Job(userId, jobIds[0], db)!
  assert.equal(job.status, 'delivered')
  assert.equal(job.attempt_count, 3)
  assert.equal(refund.panggilan, 0, 'tidak ada refund dan tidak ada charge ulang')
  assert.equal(konteks[1].attempt, 2)
  assert.ok(konteks[1].retry, 'attempt retry membawa catatan prompt disederhanakan')
  assert.deepEqual(konteks[1].exclude, ['lane-gagal-1'], 'retry pindah lane dari lane 429')
  assert.equal(listAffiliateV2Attempts(userId, jobIds[0], db).length, 3)
})

test('upstream gagal terus: attempt ketiga terminal dan refund tepat sekali', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 1)
  const refund = { panggilan: 0 }
  const adapter: AffiliateV2UpstreamAdapter = {
    async generate() {
      throw new AffiliateV2UpstreamError('UPSTREAM_DITOLAK', 'Provider menolak.')
    },
  }
  const worker = workerUji(db, adapter, {}, refund)
  await worker.tick()
  await worker.tick()
  const hasil = await worker.tick()
  assert.equal(hasil.failedTerminal, 1)
  const job = getAffiliateV2Job(userId, jobIds[0], db)!
  assert.equal(job.status, 'refunded')
  assert.equal(job.attempt_count, 3)
  assert.equal(refund.panggilan, 1)
  await worker.tick()
  assert.equal(refund.panggilan, 1, 'tick berikutnya tidak refund dobel')
})

test('retry finishing tidak membakar attempt generate', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 1)
  const refund = { panggilan: 0 }
  let unduh = 0
  const finishing = adaptorFinishing({
    async unduhRaw() {
      unduh += 1
      if (unduh === 1) throw new Error('unduh raw putus')
      return bufferVideo('r')
    },
  })
  const hasil = await workerUji(
    db,
    adaptorSukses,
    { finishingAdapter: finishing, qaAdapter: adaptorQa() },
    refund,
  ).tick()
  assert.equal(hasil.qaDelivered, 1)
  const job = getAffiliateV2Job(userId, jobIds[0], db)!
  assert.equal(job.status, 'delivered')
  assert.equal(job.attempt_count, 1, 'attempt generate tidak terbakar retry finishing')
  assert.equal(job.finishing_retry_count, 1)
  assert.equal(refund.panggilan, 0)
})

test('finishing gagal terus: retry tahap habis, generate ulang, akhirnya terminal refund', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 1)
  const refund = { panggilan: 0 }
  const finishing = adaptorFinishing({
    async unduhRaw() {
      throw new Error('raw selalu gagal diunduh')
    },
  })
  const worker = workerUji(
    db,
    adaptorSukses,
    { finishingAdapter: finishing, qaAdapter: adaptorQa() },
    refund,
  )
  for (let i = 0; i < 5; i++) await worker.tick()
  const job = getAffiliateV2Job(userId, jobIds[0], db)!
  assert.equal(job.status, 'refunded')
  assert.equal(job.attempt_count, 3, 'maksimal 3 attempt generate total')
  assert.equal(refund.panggilan, 1)
})

test('retry QA error tidak membakar attempt; sapaan generate ulang sampai terminal', async () => {
  const db = buatDb()
  const pertama = buatBatch(db, 1)
  let transkrip = 0
  const qaErrorSekali = adaptorQa({
    async transkripFinal(ctx) {
      transkrip += 1
      if (transkrip === 1) throw new Error('ASR timeout')
      return { teks: ctx.job.dialog, metode: 'mock-asr' }
    },
  })
  await workerUji(db, adaptorSukses, {
    finishingAdapter: adaptorFinishing(),
    qaAdapter: qaErrorSekali,
  }).tick()
  const job1 = getAffiliateV2Job(pertama.userId, pertama.jobIds[0], db)!
  assert.equal(job1.status, 'delivered')
  assert.equal(job1.attempt_count, 1)
  assert.equal(job1.qa_retry_count, 1)

  const kedua = buatBatch(db, 1)
  const refund = { panggilan: 0 }
  const qaSapaan = adaptorQa({
    async transkripFinal(ctx) {
      return { teks: `Halo semuanya. ${ctx.job.dialog}`, metode: 'mock-asr' }
    },
  })
  const worker = workerUji(
    db,
    adaptorSukses,
    { finishingAdapter: adaptorFinishing(), qaAdapter: qaSapaan },
    refund,
  )
  for (let i = 0; i < 4; i++) await worker.tick()
  const job2 = getAffiliateV2Job(kedua.userId, kedua.jobIds[0], db)!
  assert.equal(job2.status, 'refunded')
  assert.equal(job2.attempt_count, 3)
  assert.equal(refund.panggilan, 1)
})

test('ekor tunggal dibisukan lalu QA ulang file berubah; ekor+sapaan tidak dibisukan', async () => {
  const db = buatDb()
  const { userId, jobIds } = buatBatch(db, 1)
  let bisukan = 0
  const qa = adaptorQa({
    async transkripFinal(ctx) {
      const ekor = ctx.finalFileUrl.includes('bisukan') ? '' : ' Makasih sudah nonton ya.'
      return { teks: `${ctx.job.dialog}${ekor}`, metode: 'mock-asr' }
    },
    async probeFinal(ctx) {
      return {
        durationSeconds: 15, width: 720, height: 1280, mimeType: 'video/mp4',
        hasAudio: true, playable: true, bytes: 2064,
        sha256: (ctx.job.final_file.sha256 as string) ?? undefined,
      }
    },
  })
  const hasil = await workerUji(db, adaptorSukses, {
    finishingAdapter: adaptorFinishing(),
    qaAdapter: qa,
    tailMuteAdapter: {
      async bisukanEkor(ctx) {
        bisukan += 1
        return {
          url: `https://contoh.test/final-${ctx.job.id}-bisukan.mp4`,
          key: `affiliate-v2-final/${ctx.job.id}-bisukan.mp4`,
          storage: 'disk',
          sha256: 'def456',
          bytes: 2064,
          fadeStartSeconds: 13.5,
        }
      },
    },
  }).tick()
  assert.equal(hasil.qaDelivered, 1)
  assert.equal(bisukan, 1)
  const job = getAffiliateV2Job(userId, jobIds[0], db)!
  assert.equal(job.status, 'delivered')
  assert.equal(job.attempt_count, 1, 'bisukan ekor tidak membakar attempt')
  assert.equal(job.tail_mute_count, 1)
  assert.match(job.result_url, /bisukan/, 'file terkirim adalah file berubah yang di-QA ulang')
  assert.equal(job.result_url, job.final_file_url)

  // Ekor plus sapaan: klasifikasi primer bukan ekor, wajib generate ulang.
  const kedua = buatBatch(db, 1)
  let bisukan2 = 0
  const qaKotor = adaptorQa({
    async transkripFinal(ctx) {
      return { teks: `Halo semuanya. ${ctx.job.dialog} Makasih ya.`, metode: 'mock-asr' }
    },
  })
  await workerUji(db, adaptorSukses, {
    finishingAdapter: adaptorFinishing(),
    qaAdapter: qaKotor,
    tailMuteAdapter: {
      async bisukanEkor() {
        bisukan2 += 1
        throw new Error('tidak boleh dipanggil')
      },
    },
  }).tick()
  assert.equal(bisukan2, 0)
  assert.equal(getAffiliateV2Job(kedua.userId, kedua.jobIds[0], db)?.status, 'retrying')
})

test('pilot delivered membuka sisa batch; sebelum itu sisa ditahan', async () => {
  const db = buatDb()
  const induk = buatBatch(db, 5, { pilotState: 'menunggu_pilot' })
  const pilotBatchId = buatBatchDiCampaign(db, induk.userId, induk.campaignId, 1, {
    isPilot: true,
    parentBatchId: induk.batchId,
  })
  db.prepare('UPDATE affiliate_v2_batch SET pilot_batch_id = ? WHERE id = ?').run(
    pilotBatchId,
    induk.batchId,
  )
  const worker = workerUji(db, adaptorSukses, {
    finishingAdapter: adaptorFinishing(),
    qaAdapter: adaptorQa(),
  })
  const tick1 = await worker.tick()
  assert.equal(tick1.claimed, 1, 'hanya pilot yang diambil')
  assert.equal(tick1.qaDelivered, 1)
  for (const jobId of induk.jobIds) {
    const job = getAffiliateV2Job(induk.userId, jobId, db)!
    assert.equal(job.status, 'queued', 'sisa batch ditahan selama pilot berjalan')
    assert.equal(job.attempt_count, 0)
  }
  assert.equal(
    getAffiliateV2Batch(induk.userId, induk.batchId, db)?.pilot_state,
    'pilot_lolos',
  )
  const tick2 = await worker.tick()
  assert.ok(tick2.claimed >= 1, 'sisa batch dibuka sesudah pilot lolos')
})

test('pilot gagal terminal tidak membakar sisa; user lanjut atau batal refund penuh', async () => {
  const db = buatDb()
  const buatKasus = () => {
    const induk = buatBatch(db, 5, { pilotState: 'menunggu_pilot' })
    const pilotBatchId = buatBatchDiCampaign(db, induk.userId, induk.campaignId, 1, {
      isPilot: true,
      parentBatchId: induk.batchId,
    })
    db.prepare('UPDATE affiliate_v2_batch SET pilot_batch_id = ? WHERE id = ?').run(
      pilotBatchId,
      induk.batchId,
    )
    return induk
  }
  const adapterAmbigu: AffiliateV2UpstreamAdapter = {
    async generate() {
      throw new AffiliateV2UpstreamError('UPSTREAM_5XX', 'Gateway 502.', true)
    },
  }

  const lanjut = buatKasus()
  const refundLanjut = { panggilan: 0 }
  await workerUji(db, adapterAmbigu, {}, refundLanjut).tick()
  assert.equal(
    getAffiliateV2Batch(lanjut.userId, lanjut.batchId, db)?.pilot_state,
    'pilot_gagal_menunggu_keputusan',
  )
  for (const jobId of lanjut.jobIds) {
    assert.equal(getAffiliateV2Job(lanjut.userId, jobId, db)?.attempt_count, 0)
    assert.equal(getAffiliateV2Job(lanjut.userId, jobId, db)?.status, 'queued')
  }
  // Tick berikutnya tetap menahan sisa sebelum keputusan user.
  const tickTahan = await workerUji(db, adaptorSukses, {
    finishingAdapter: adaptorFinishing(),
    qaAdapter: adaptorQa(),
  }).tick()
  assert.equal(tickTahan.claimed, 0)
  lanjutkanBatchSesudahPilotGagalAffiliateV2(lanjut.userId, lanjut.batchId, db)
  const tickLanjut = await workerUji(db, adaptorSukses, {
    finishingAdapter: adaptorFinishing(),
    qaAdapter: adaptorQa(),
  }).tick()
  assert.ok(tickLanjut.claimed >= 1, 'keputusan lanjut membuka sisa batch')

  const dbBatal = buatDb()
  const buatKasusBatal = () => {
    const induk = buatBatch(dbBatal, 5, { pilotState: 'menunggu_pilot' })
    const pilotBatchId = buatBatchDiCampaign(dbBatal, induk.userId, induk.campaignId, 1, {
      isPilot: true,
      parentBatchId: induk.batchId,
    })
    dbBatal.prepare('UPDATE affiliate_v2_batch SET pilot_batch_id = ? WHERE id = ?').run(
      pilotBatchId,
      induk.batchId,
    )
    return induk
  }
  const batal = buatKasusBatal()
  const refundBatal = { panggilan: 0 }
  await workerUji(dbBatal, adapterAmbigu, {}, refundBatal).tick()
  const sesudah = batalkanSisaBatchSesudahPilotGagalAffiliateV2(batal.userId, batal.batchId, {
    database: dbBatal,
    wallet: {
      charge: () => {
        throw new Error('batal pilot tidak charge')
      },
      refund: ({ amount }: { amount: number }) => {
        refundBatal.panggilan += 1
        return { refunded: true, amount }
      },
    },
  })
  assert.equal(sesudah.pilot_state, 'dibatalkan_user')
  for (const jobId of batal.jobIds) {
    assert.equal(getAffiliateV2Job(batal.userId, jobId, dbBatal)?.status, 'cancelled')
  }
  assert.equal(refundBatal.panggilan, 6, 'pilot 1 + sisa 5 refund tepat sekali per job')
})

test('pratinjau karakter disetujui sebelum submit; ditolak menahan; foto wajah tanpa adaptor', async () => {
  const db = buatDb()
  const userId = userBerikutnya++
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', 'user', 1)",
  ).run(userId, `v2r-${userId}@test.local`)
  const campaign = buatCampaignV2(
    userId,
    { name: 'Kemeja', platform: 'tiktok', style_key: 'review_kamera', visible_mode: 'face_product' },
    db,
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
      pain_points: ['outfit acara keluarga'],
    },
    db,
  )
  confirmAffiliateV2TruthSheet(userId, campaign.id, { photo_rights_confirmed: true }, db)
  assert.throws(
    () =>
      submitBatchV2(
        userId,
        campaign.id,
        { size: 5, submit_idempotency_key: `preview-${kunciBerikutnya++}` },
        { styleFlags: SEMUA_GAYA_MENYALA },
        db,
      ),
    (err: unknown) =>
      err instanceof Error &&
      (err as { code?: string }).code === 'PRATINJAU_KARAKTER_BELUM_DISETUJUI',
  )
  // Tanpa adaptor: menolak jujur, bukan gambar karangan.
  await assert.rejects(
    buatPratinjauKarakterAffiliateV2(userId, campaign.id, { database: db }),
    (err: unknown) =>
      err instanceof Error &&
      (err as { code?: string }).code === 'PRATINJAU_KARAKTER_BELUM_TERSEDIA',
  )
  const adapter = {
    async buatPratinjau() {
      return {
        previewUrl: 'https://contoh.test/karakter-ai.jpg',
        characterSheet: { deskripsi: 'perempuan 30an, hijab krem, senyum tenang' },
      }
    },
  }
  const pratinjau = await buatPratinjauKarakterAffiliateV2(userId, campaign.id, {
    database: db,
    adapter,
  })
  assert.equal(pratinjau.character_preview_status, 'menunggu_persetujuan')
  tolakPratinjauKarakterAffiliateV2(userId, campaign.id, db)
  assert.equal(
    getAffiliateV2Campaign(userId, campaign.id, db)?.character_preview_status,
    'ditolak',
  )
  await buatPratinjauKarakterAffiliateV2(userId, campaign.id, { database: db, adapter })
  const disetujui = setujuiPratinjauKarakterAffiliateV2(userId, campaign.id, db)
  assert.equal(disetujui.character_preview_status, 'disetujui')
  assert.ok(disetujui.character_approved_at)
  assert.equal(disetujui.character_sheet.terkunci, true)

  const induk = submitBatchV2(
    userId,
    campaign.id,
    { size: 5, submit_idempotency_key: `preview-${kunciBerikutnya++}`, seed: 'pilot-uji' },
    { styleFlags: SEMUA_GAYA_MENYALA },
    db,
  )
  assert.equal(induk.batch.pilot_state, 'menunggu_pilot')
  const pilot = submitBatchV2(
    userId,
    campaign.id,
    {
      size: 1,
      is_pilot: true,
      parent_batch_id: induk.batch.id,
      submit_idempotency_key: `preview-${kunciBerikutnya++}`,
      seed: 'pilot-uji-1',
    },
    { styleFlags: SEMUA_GAYA_MENYALA },
    db,
  )
  const indukSegar = getAffiliateV2Batch(userId, induk.batch.id, db)!
  assert.equal(indukSegar.pilot_batch_id, pilot.batch.id)
  assert.equal(indukSegar.pilot_state, 'menunggu_pilot')
})

test('metrik ekonomi attempt tercatat per gaya/mode/kategori/CTA', async () => {
  const db = buatDb()
  const { userId, batchId, jobIds } = buatBatch(db, 1)
  await workerUji(db, adaptorSukses, {
    finishingAdapter: adaptorFinishing(),
    qaAdapter: adaptorQa(),
  }).tick()
  assert.equal(getAffiliateV2Job(userId, jobIds[0], db)?.status, 'delivered')
  const ringkasan = ringkasanEkonomiRetryAffiliateV2(userId, batchId, db)
  assert.equal(ringkasan.groups.length, 1)
  const group = ringkasan.groups[0]
  assert.equal(group.style_key, 'review_kamera')
  assert.equal(group.cta, CTA)
  assert.equal(group.delivered, 1)
  assert.equal(group.first_pass_delivered, 1)
  assert.equal(group.attempts_per_delivered, 1)
  assert.equal(group.reported_cost_total, 100, 'biaya provider tercatat apa adanya')
  const attempts = listAffiliateV2Attempts(userId, jobIds[0], db)
  const events = (attempts[0].metrics.events ?? []) as { tahap: string }[]
  assert.ok(events.some((e) => e.tahap === 'generate'))
  assert.ok(events.some((e) => e.tahap === 'delivered'))
})

test('isolasi: adaptor produksi tidak disambungkan, flag dan gerbang route utuh', () => {
  const worker = read('server/lib/affiliateV2Worker.ts')
  assert.match(worker, /createAffiliateV2Worker\(\)/, 'registrasi produksi tanpa adaptor')
  assert.doesNotMatch(worker, /tailMuteAdapter:\s*buat|adapter:\s*buatAdaptor/)
  const routes = read('server/routes/affiliateV2.ts')
  assert.match(routes, /AFFILIATE_V2_DISABLED/)
  assert.match(routes, /character-preview/)
  assert.match(routes, /pilot\/continue/)
  const retry = read('server/lib/affiliateV2Retry.ts')
  assert.doesNotMatch(retry, /from '\.\/watermarkCleaner|from '\.\/mediaStorage|nexabotWallet/)
})
