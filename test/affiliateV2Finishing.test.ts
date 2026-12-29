// ─── Finishing sebelum QA V2 (Fase 2 Paket 4, 29 Des 2026) ──────────────
// Mengunci kontrak rencana Fase 2 Paket 4 dengan adaptor mock (tanpa
// provider/media produksi, tanpa generate live, tanpa charge nyata):
// finishing menghasilkan file final tercatat sebelum QA, gerbang keras
// watermark tidak dilonggarkan, kegagalan terklasifikasi berakhir
// terminal + refund (saldo tidak ditahan), raw tidak pernah jadi final,
// klaim ber-lease + idempotensi mencegah file dobel sesudah restart,
// dan tidak ada transformasi sesudah QA.
import test from 'node:test'
import Database from 'better-sqlite3'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const {
  AFFILIATE_V2_FINISHING_CONFIG,
  daftarFinishingAffiliateV2Tertunda,
  jalankanFinishingAffiliateV2,
  kunciFinishingAffiliateV2,
} = await import('../server/lib/affiliateV2Finishing.js')
const { ensureAffiliateV2Schema } = await import('../server/lib/affiliateV2Schema.js')
const { getAffiliateV2Job, listAffiliateV2Attempts, transitionAffiliateV2Job } =
  await import('../server/lib/affiliateV2Jobs.js')
const { createAffiliateV2Worker } = await import('../server/lib/affiliateV2Worker.js')
import type { AffiliateV2FinishingAdapter } from '../server/lib/affiliateV2Finishing.js'
import type { AffiliateV2Style } from '../shared/affiliateV2Styles.js'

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

/** Buffer video MP4 minimal valid untuk sniff kontainer (ftyp + isi). */
function bufferVideo(isi = 'x'): Buffer {
  const kepala = Buffer.alloc(16)
  kepala.writeUInt32BE(16, 0)
  kepala.write('ftypisom', 4, 'ascii')
  return Buffer.concat([kepala, Buffer.alloc(2048, isi)])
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

/** Satu job ter-charge berstatus finishing dengan catatan raw upstream. */
function buatJobFinishing(
  db: Database.Database,
  opsi: { rawUrl?: string; status?: string } = {},
): { userId: number; jobId: number } {
  const userId = userBerikutnya++
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', 'user', 1)",
  ).run(userId, `v2f-${userId}@test.local`)
  const campaign = db
    .prepare(
      `INSERT INTO affiliate_v2_campaign (user_id, platform, style_key, visible_mode, status)
       VALUES (?, 'tiktok', 'review_kamera', 'face_product', 'active')`,
    )
    .run(userId)
  const batch = db
    .prepare(
      `INSERT INTO affiliate_v2_batch
         (user_id, campaign_id, size, seed, submit_idempotency_key)
       VALUES (?, ?, 1, 'seed-uji', ?)`,
    )
    .run(userId, Number(campaign.lastInsertRowid), `finishing-uji-${kunciBerikutnya++}`)
  const batchId = Number(batch.lastInsertRowid)
  const job = db
    .prepare(
      `INSERT INTO affiliate_v2_job
         (batch_id, user_id, video_index, status, dialog, attempt_count,
          charge_usage_id, charge_amount, charge_idempotency_key, qa_report_json)
       VALUES (?, ?, 0, ?, 'dialog terkunci', 1, ?, 1000, ?, ?)`,
    )
    .run(
      batchId,
      userId,
      opsi.status ?? 'finishing',
      600000 + kunciBerikutnya,
      `charge-finishing-${kunciBerikutnya}`,
      JSON.stringify({
        tahap: 'menunggu_finishing',
        upstream_job_id: 'up-uji-1',
        upstream_account_id: 'lane-uji-1',
        upstream_result_url: opsi.rawUrl ?? 'https://contoh.test/mentah.mp4',
      }),
    )
  const jobId = Number(job.lastInsertRowid)
  db.prepare(
    `INSERT INTO affiliate_v2_attempt
       (job_id, user_id, attempt_number, upstream_job_id, upstream_account_id,
        qa_classification, started_at, finished_at)
     VALUES (?, ?, 1, 'up-uji-1', 'lane-uji-1',
             'generate_selesai_menunggu_finishing', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
  ).run(jobId, userId)
  return { userId, jobId }
}

interface CatatanMock {
  unduh: number
  bersih: number
  simpan: number
  kunciSimpan: string[]
}

function adaptorMock(
  catatan: CatatanMock,
  ubah: Partial<AffiliateV2FinishingAdapter> = {},
): AffiliateV2FinishingAdapter {
  return {
    async unduhRaw() {
      catatan.unduh += 1
      return bufferVideo('r')
    },
    async bersihkanWatermark(_buffer) {
      catatan.bersih += 1
      return { buffer: bufferVideo('b'), applied: true, via: 'gemini-exact', terverifikasi: true }
    },
    async simpanFinal(_buffer, ctx) {
      catatan.simpan += 1
      catatan.kunciSimpan.push(ctx.idempotencyKey)
      return {
        url: `https://contoh.test/final-${ctx.job.id}.mp4`,
        key: `affiliate-v2-final/${ctx.job.id}.mp4`,
        storage: 'disk',
      }
    },
    async probeFinal() {
      return { durationSeconds: 15, width: 720, height: 1280, mimeType: 'video/mp4' }
    },
    ...ubah,
  }
}

function catatanBaru(): CatatanMock {
  return { unduh: 0, bersih: 0, simpan: 0, kunciSimpan: [] }
}

function walletUji(catatanRefund: { panggilan: number }) {
  return {
    charge: () => {
      throw new Error('finishing tidak charge')
    },
    refund: ({ amount }: { amount: number }) => {
      catatanRefund.panggilan += 1
      return { refunded: true, amount }
    },
  }
}

test('sukses: file final tercatat, job masuk QA, raw bukan final, metrik versi+durasi ada', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobFinishing(db)
  const catatan = catatanBaru()
  const refund = { panggilan: 0 }
  const hasil = await jalankanFinishingAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatan),
    wallet: walletUji(refund),
    log: () => {},
  })
  assert.equal(hasil.outcome, 'qa')
  const job = getAffiliateV2Job(userId, jobId, db)!
  assert.equal(job.status, 'qa')
  assert.equal(job.final_file_url, `https://contoh.test/final-${jobId}.mp4`)
  assert.equal(job.result_url, '', 'result_url hanya sesudah QA lolos')
  assert.notEqual(job.final_file_url, 'https://contoh.test/mentah.mp4')
  assert.equal(job.finishing_idempotency_key, kunciFinishingAffiliateV2(jobId, 1))
  assert.deepEqual(catatan.kunciSimpan, [kunciFinishingAffiliateV2(jobId, 1)])
  const final = job.final_file as Record<string, any>
  assert.equal(final.finishing_version, AFFILIATE_V2_FINISHING_CONFIG.version)
  assert.equal(final.bytes, bufferVideo('b').length)
  assert.match(String(final.sha256), /^[0-9a-f]{64}$/)
  assert.equal(final.duration_seconds, 15)
  assert.equal(final.width, 720)
  assert.equal(final.watermark.terverifikasi, true)
  assert.equal(final.loudness.diterapkan, true)
  assert.equal(final.label_ai.status, 'menunggu_gerbang_kepatuhan')
  assert.equal(final.subtitle.status, 'tidak_dipilih')
  assert.equal(typeof final.durasi_finishing_ms, 'number')
  assert.equal(typeof final.durasi_tahap_ms.watermark, 'number')
  assert.equal(refund.panggilan, 0)
  const attempts = listAffiliateV2Attempts(userId, jobId, db)
  assert.equal(attempts[0].qa_classification, 'finishing_selesai_menunggu_qa')
})

test('idempoten: finishing ulang sesudah QA tidak membuat file kedua', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobFinishing(db)
  const catatan = catatanBaru()
  const opsi = {
    database: db,
    adapter: adaptorMock(catatan),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  }
  await jalankanFinishingAffiliateV2(userId, jobId, opsi)
  const lagi = await jalankanFinishingAffiliateV2(userId, jobId, opsi)
  assert.equal(lagi.outcome, 'sudah_selesai')
  assert.equal(catatan.simpan, 1)
  assert.equal(catatan.unduh, 1)
})

test('gerbang keras: seam/blur, sisa, dan tanpa bukti verifikasi gagal terminal + refund', async () => {
  for (const bersih of [
    { buffer: bufferVideo(), applied: true, via: 'seam-area' as const, terverifikasi: false },
    { buffer: bufferVideo(), applied: true, via: 'gemini-exact' as const, terverifikasi: false },
    { buffer: bufferVideo(), applied: true, via: 'gemini-exact' as const },
    { buffer: bufferVideo(), applied: false, via: 'none' as const, terverifikasi: false },
  ]) {
    const db = buatDb()
    const { userId, jobId } = buatJobFinishing(db)
    const catatan = catatanBaru()
    const refund = { panggilan: 0 }
    const hasil = await jalankanFinishingAffiliateV2(userId, jobId, {
      database: db,
      adapter: adaptorMock(catatan, { bersihkanWatermark: async () => bersih }),
      wallet: walletUji(refund),
      log: () => {},
    })
    assert.equal(hasil.outcome, 'failed_terminal')
    assert.equal(hasil.classification, 'finishing_watermark_tidak_terverifikasi')
    assert.equal(hasil.suggestedAction, 'ulang_finishing')
    assert.equal(catatan.simpan, 0, 'file belum bersih tidak pernah disimpan')
    const job = getAffiliateV2Job(userId, jobId, db)!
    assert.equal(job.final_file_url, '')
    assert.equal(job.status, 'refunded', 'saldo tidak ditahan menunggu klik')
    assert.equal(job.refund_amount, 1000)
    assert.equal(refund.panggilan, 1)
  }
})

test('kegagalan terklasifikasi: unduh, simpan, file tidak valid, raw tidak ada', async () => {
  const kasus: {
    nama: string
    rawUrl?: string
    ubah: Partial<AffiliateV2FinishingAdapter>
    klasifikasi: string
    tindakan: string
  }[] = [
    {
      nama: 'unduh gagal',
      ubah: { unduhRaw: async () => { throw new Error('upstream menolak') } },
      klasifikasi: 'finishing_unduh_gagal',
      tindakan: 'ulang_finishing',
    },
    {
      nama: 'simpan gagal',
      ubah: { simpanFinal: async () => { throw new Error('disk penuh') } },
      klasifikasi: 'finishing_simpan_gagal',
      tindakan: 'ulang_finishing',
    },
    {
      nama: 'simpan mengembalikan raw',
      ubah: {
        simpanFinal: async () => ({
          url: 'https://contoh.test/mentah.mp4',
          key: 'x',
          storage: 'disk',
        }),
      },
      klasifikasi: 'finishing_simpan_gagal',
      tindakan: 'ulang_finishing',
    },
    {
      nama: 'file bukan video',
      ubah: {
        bersihkanWatermark: async () => ({
          buffer: Buffer.alloc(4096, 'z'),
          applied: true,
          via: 'gemini-exact' as const,
          terverifikasi: true,
        }),
      },
      klasifikasi: 'finishing_file_tidak_valid',
      tindakan: 'generate_ulang',
    },
    {
      nama: 'raw tidak tercatat',
      rawUrl: '',
      ubah: {},
      klasifikasi: 'finishing_raw_tidak_ada',
      tindakan: 'generate_ulang',
    },
  ]
  for (const k of kasus) {
    const db = buatDb()
    const { userId, jobId } = buatJobFinishing(db, { rawUrl: k.rawUrl })
    const refund = { panggilan: 0 }
    const hasil = await jalankanFinishingAffiliateV2(userId, jobId, {
      database: db,
      adapter: adaptorMock(catatanBaru(), k.ubah),
      wallet: walletUji(refund),
      log: () => {},
    })
    assert.equal(hasil.outcome, 'failed_terminal', k.nama)
    assert.equal(hasil.classification, k.klasifikasi, k.nama)
    assert.equal(hasil.suggestedAction, k.tindakan, k.nama)
    const job = getAffiliateV2Job(userId, jobId, db)!
    assert.equal(job.status, 'refunded', k.nama)
    assert.equal(job.final_file_url, '', k.nama)
    const laporan = job.qa_report as Record<string, unknown>
    assert.equal(laporan.klasifikasi, k.klasifikasi, k.nama)
    assert.equal(laporan.tindakan_saran, k.tindakan, k.nama)
  }
})

test('timeout tahap terklasifikasi dan tidak menggantung', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobFinishing(db)
  const hasil = await jalankanFinishingAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru(), {
      unduhRaw: () => new Promise<Buffer>(() => {}),
    }),
    wallet: walletUji({ panggilan: 0 }),
    config: { stageTimeoutMs: 20 },
    log: () => {},
  })
  assert.equal(hasil.outcome, 'failed_terminal')
  assert.equal(hasil.classification, 'finishing_timeout')
  assert.equal(getAffiliateV2Job(userId, jobId, db)?.status, 'refunded')
})

test('label AI/subtitle diminta tapi adaptor tidak ada: gagal jujur, bukan klaim', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobFinishing(db)
  const hasil = await jalankanFinishingAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru()),
    wallet: walletUji({ panggilan: 0 }),
    aiLabelRequired: true,
    log: () => {},
  })
  assert.equal(hasil.classification, 'finishing_tahap_tidak_tersedia')
  assert.equal(hasil.suggestedAction, 'terminal')

  const db2 = buatDb()
  const kedua = buatJobFinishing(db2)
  const catatan = catatanBaru()
  const hasil2 = await jalankanFinishingAffiliateV2(kedua.userId, kedua.jobId, {
    database: db2,
    adapter: adaptorMock(catatan, {
      terapkanLabelAi: async (buffer) => buffer,
      bakarSubtitle: async (buffer) => buffer,
    }),
    wallet: walletUji({ panggilan: 0 }),
    aiLabelRequired: true,
    subtitleDipilih: true,
    log: () => {},
  })
  assert.equal(hasil2.outcome, 'qa')
  const final = getAffiliateV2Job(kedua.userId, kedua.jobId, db2)!.final_file as Record<string, any>
  assert.equal(final.label_ai.status, 'diterapkan')
  assert.equal(final.subtitle.status, 'terbakar')
})

test('model tanpa watermark: simpan langsung tanpa cleaner, dicatat jujur', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobFinishing(db)
  const catatan = catatanBaru()
  const hasil = await jalankanFinishingAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatan),
    wallet: walletUji({ panggilan: 0 }),
    watermark: 'tanpa_watermark',
    log: () => {},
  })
  assert.equal(hasil.outcome, 'qa')
  assert.equal(catatan.bersih, 0)
  const final = getAffiliateV2Job(userId, jobId, db)!.final_file as Record<string, any>
  assert.equal(final.watermark.mode, 'tanpa_watermark')
  assert.equal(final.loudness.diterapkan, false)
})

test('klaim segar proses lain dihormati; klaim basi restart diambil alih tepat sekali', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobFinishing(db)
  db.prepare(
    "UPDATE affiliate_v2_job SET finishing_started_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(jobId)
  const catatan = catatanBaru()
  const opsi = {
    database: db,
    adapter: adaptorMock(catatan),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  }
  const ditahan = await jalankanFinishingAffiliateV2(userId, jobId, opsi)
  assert.equal(ditahan.outcome, 'diklaim_proses_lain')
  assert.equal(catatan.unduh, 0)
  assert.equal(daftarFinishingAffiliateV2Tertunda({ database: db }).length, 0)

  // Restart: klaim menua melewati lease, finishing tertunda terdaftar
  // dan pengambilalihan menghasilkan tepat satu file final.
  db.prepare(
    "UPDATE affiliate_v2_job SET finishing_started_at = datetime('now', '-30 minutes') WHERE id = ?",
  ).run(jobId)
  assert.deepEqual(
    daftarFinishingAffiliateV2Tertunda({ database: db }).map((r) => r.id),
    [jobId],
  )
  const [a, b] = await Promise.all([
    jalankanFinishingAffiliateV2(userId, jobId, opsi),
    jalankanFinishingAffiliateV2(userId, jobId, opsi),
  ])
  assert.equal([a.outcome, b.outcome].filter((o) => o === 'qa').length, 1)
  assert.equal(catatan.simpan, 1, 'tidak ada file final dobel')
  assert.equal(getAffiliateV2Job(userId, jobId, db)?.status, 'qa')
})

test('urutan dikunci mesin status: QA wajib file final, terkirim wajib file yang sama', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobFinishing(db)
  assert.throws(
    () => transitionAffiliateV2Job(userId, jobId, 'qa', {}, db),
    /file final hasil finishing/,
  )
  await jalankanFinishingAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru()),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.throws(
    () =>
      transitionAffiliateV2Job(
        userId,
        jobId,
        'delivered',
        { result_url: 'https://contoh.test/file-lain.mp4' },
        db,
      ),
    /file final yang sama/,
  )
  const finalUrl = getAffiliateV2Job(userId, jobId, db)!.final_file_url
  const terkirim = transitionAffiliateV2Job(
    userId,
    jobId,
    'delivered',
    { result_url: finalUrl },
    db,
  )
  assert.equal(terkirim.status, 'delivered')
})

test('worker + finishing: generate sukses lanjut QA; gagal finishing terminal + refund; tertunda dipulihkan', async () => {
  const db = buatDb()
  // Job antre ter-charge untuk jalur worker penuh.
  const userId = userBerikutnya++
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', 'user', 1)",
  ).run(userId, `v2f-${userId}@test.local`)
  const campaign = db
    .prepare(
      `INSERT INTO affiliate_v2_campaign (user_id, platform, style_key, visible_mode, status)
       VALUES (?, 'tiktok', 'review_kamera', 'face_product', 'active')`,
    )
    .run(userId)
  const batch = db
    .prepare(
      `INSERT INTO affiliate_v2_batch (user_id, campaign_id, size, seed, submit_idempotency_key)
       VALUES (?, ?, 1, 'seed-uji', ?)`,
    )
    .run(userId, Number(campaign.lastInsertRowid), `finishing-worker-${kunciBerikutnya++}`)
  const job = db
    .prepare(
      `INSERT INTO affiliate_v2_job
         (batch_id, user_id, video_index, status, dialog,
          charge_usage_id, charge_amount, charge_idempotency_key)
       VALUES (?, ?, 0, 'queued', 'dialog terkunci', ?, 1000, ?)`,
    )
    .run(Number(batch.lastInsertRowid), userId, 700000 + kunciBerikutnya, `charge-worker-${kunciBerikutnya}`)
  const jobId = Number(job.lastInsertRowid)
  // Job finishing tertunda peninggalan restart.
  const tertunda = buatJobFinishing(db)

  const catatan = catatanBaru()
  const refund = { panggilan: 0 }
  const worker = createAffiliateV2Worker({
    database: db,
    enabled: true,
    styleFlags: SEMUA_GAYA_MENYALA,
    log: () => {},
    wallet: walletUji(refund),
    adapter: {
      async generate(ctx) {
        return {
          upstreamJobId: `up-${ctx.job.id}`,
          upstreamAccountId: 'lane-uji-1',
          resultUrl: `https://contoh.test/mentah-${ctx.job.id}.mp4`,
        }
      },
    },
    finishingAdapter: adaptorMock(catatan),
  })
  const tick = await worker.tick()
  assert.equal(tick.finishingRecovered, 1)
  assert.equal(tick.finishingToQa, 2)
  assert.equal(getAffiliateV2Job(userId, jobId, db)?.status, 'qa')
  assert.equal(getAffiliateV2Job(tertunda.userId, tertunda.jobId, db)?.status, 'qa')
  assert.equal(refund.panggilan, 0)
})

test('isolasi: adaptor bawaan memakai modul bersama tanpa mengubahnya; produksi tanpa adaptor finishing', () => {
  const finishing = read('server/lib/affiliateV2Finishing.ts')
  assert.match(finishing, /cleanVideoWatermark\(buffer, \{/)
  assert.match(finishing, /normalisasiAudio: true/)
  assert.match(finishing, /geminiKhusus: true/)
  assert.match(finishing, /watermarkExactTerverifikasi\(bersih\)/)
  assert.match(finishing, /storeMedia\(buffer/)
  const worker = read('server/lib/affiliateV2Worker.ts')
  assert.match(worker, /finishingAdapter\?: AffiliateV2FinishingAdapter/)
  // Registrasi produksi tetap tanpa adaptor apa pun (flag mati, gerbang
  // kepatuhan belum lulus): tidak ada finishing/generate live.
  assert.match(worker, /workerProduksi = createAffiliateV2Worker\(\)/)
  assert.doesNotMatch(worker, /buatAdaptorFinishingAffiliateV2/)
})
