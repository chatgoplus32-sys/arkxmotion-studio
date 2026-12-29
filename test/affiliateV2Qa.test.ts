// ─── Gerbang QA V2 (Fase 2 Paket 5, 29 Des 2026) ─────────────────────────
// Mengunci kontrak rencana Fase 2 Paket 5 dengan adaptor mock (tanpa
// ASR/visual/media produksi, tanpa generate live, tanpa charge nyata):
// QA memeriksa file final saja, ambang berversi tercatat, dataset
// kalibrasi kelas kegagalan lama ditolak/diterima sesuai label, gagal
// terklasifikasi berakhir terminal + refund, error/timeout tidak
// meloloskan dan tidak menggantung, QA ulang tidak menggandakan
// delivered/refund.
import test from 'node:test'
import Database from 'better-sqlite3'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const {
  AFFILIATE_V2_QA_THRESHOLDS,
  DATASET_KALIBRASI_QA_AFFILIATE_V2,
  daftarQaAffiliateV2Tertunda,
  jalankanQaAffiliateV2,
  kemiripanTranskripQaAffiliateV2,
  kunciQaAffiliateV2,
  nilaiAudioQaAffiliateV2,
  nilaiVisualQaAffiliateV2,
} = await import('../server/lib/affiliateV2Qa.js')
const { ensureAffiliateV2Schema } = await import('../server/lib/affiliateV2Schema.js')
const { getAffiliateV2Job, listAffiliateV2Attempts } =
  await import('../server/lib/affiliateV2Jobs.js')
const { createAffiliateV2Worker } = await import('../server/lib/affiliateV2Worker.js')
import type {
  AffiliateV2QaAdapter,
  AffiliateV2QaFrame,
} from '../server/lib/affiliateV2Qa.js'
import type { AffiliateV2Style } from '../shared/affiliateV2Styles.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

const DIALOG =
  'Kaos hitam ini bahannya adem dan jatuhnya rapi dipakai harian. ' +
  'Sudah cek keranjang kuningnya belum?'
const CTA = 'Sudah cek keranjang kuningnya belum?'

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

function visualBersih(ubah: Partial<AffiliateV2QaFrame> = {}) {
  return {
    frames: (['awal', 'tengah', 'akhir'] as const).map((posisi) => ({
      ...frameBersih(posisi),
      ...ubah,
    })),
    skor_produk: 0.9,
    skor_wajah: null,
    karakter_konsisten: true,
    background_teramati: 'kamar terang jendela kiri',
    metode: 'mock-visual',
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

let userBerikutnya = 7500
let kunciBerikutnya = 0

/** Satu job ter-charge berstatus qa dengan file final tercatat. */
function buatJobQa(
  db: Database.Database,
  opsi: {
    dialog?: string
    cta?: string
    labelAi?: string
    charge?: boolean
    status?: string
    visibleMode?: string
    batchId?: number
    userId?: number
    videoIndex?: number
  } = {},
): { userId: number; jobId: number; batchId: number } {
  const userId = opsi.userId ?? userBerikutnya++
  if (!opsi.userId) {
    db.prepare(
      "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Member Uji', 'user', 1)",
    ).run(userId, `v2q-${userId}@test.local`)
  }
  let batchId = opsi.batchId
  if (!batchId) {
    const campaign = db
      .prepare(
        `INSERT INTO affiliate_v2_campaign (user_id, platform, style_key, visible_mode, status)
         VALUES (?, 'tiktok', 'review_kamera', ?, 'active')`,
      )
      .run(userId, opsi.visibleMode ?? 'face_product')
    const batch = db
      .prepare(
        `INSERT INTO affiliate_v2_batch
           (user_id, campaign_id, size, seed, submit_idempotency_key)
         VALUES (?, ?, 5, 'seed-uji', ?)`,
      )
      .run(userId, Number(campaign.lastInsertRowid), `qa-uji-${kunciBerikutnya++}`)
    batchId = Number(batch.lastInsertRowid)
  }
  const finalUrl = `https://contoh.test/final-qa-${kunciBerikutnya}.mp4`
  const job = db
    .prepare(
      `INSERT INTO affiliate_v2_job
         (batch_id, user_id, video_index, status, dialog, cta, attempt_count,
          charge_usage_id, charge_amount, charge_idempotency_key,
          final_file_url, final_file_key, final_file_json, qa_report_json)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1000, ?, ?, ?, ?, ?)`,
    )
    .run(
      batchId,
      userId,
      opsi.videoIndex ?? 0,
      opsi.status ?? 'qa',
      opsi.dialog ?? DIALOG,
      opsi.cta ?? CTA,
      opsi.charge === false ? null : 700000 + kunciBerikutnya,
      opsi.charge === false ? null : `charge-qa-${kunciBerikutnya}`,
      finalUrl,
      `affiliate-v2-final/qa-${kunciBerikutnya}.mp4`,
      JSON.stringify({
        finishing_version: 1,
        bytes: 2048,
        sha256: 'abc123',
        watermark: { mode: 'omni', via: 'gemini-exact', terverifikasi: true },
        label_ai: { status: opsi.labelAi ?? 'menunggu_gerbang_kepatuhan' },
      }),
      JSON.stringify({ tahap: 'menunggu_qa' }),
    )
  const jobId = Number(job.lastInsertRowid)
  kunciBerikutnya += 1
  db.prepare(
    `INSERT INTO affiliate_v2_attempt
       (job_id, user_id, attempt_number, upstream_job_id, upstream_account_id,
        qa_classification, started_at, finished_at)
     VALUES (?, ?, 1, 'up-uji-1', 'lane-uji-1',
             'finishing_selesai_menunggu_qa', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
  ).run(jobId, userId)
  return { userId, jobId, batchId }
}

interface CatatanMock { transkrip: number; probe: number; visual: number }

function adaptorMock(
  catatan: CatatanMock,
  ubah: Partial<AffiliateV2QaAdapter> = {},
): AffiliateV2QaAdapter {
  return {
    async transkripFinal(ctx) {
      catatan.transkrip += 1
      assert.equal(ctx.finalFileUrl, ctx.job.final_file_url)
      return { teks: ctx.job.dialog, metode: 'mock-asr' }
    },
    async probeFinal() {
      catatan.probe += 1
      return {
        durationSeconds: 15,
        width: 720,
        height: 1280,
        mimeType: 'video/mp4',
        hasAudio: true,
        playable: true,
        bytes: 2048,
        sha256: 'abc123',
      }
    },
    async nilaiVisual() {
      catatan.visual += 1
      return visualBersih()
    },
    ...ubah,
  }
}

function catatanBaru(): CatatanMock {
  return { transkrip: 0, probe: 0, visual: 0 }
}

function walletUji(catatanRefund: { panggilan: number }) {
  return {
    charge: () => {
      throw new Error('QA tidak charge')
    },
    refund: ({ amount }: { amount: number }) => {
      catatanRefund.panggilan += 1
      return { refunded: true, amount }
    },
  }
}

test('dataset kalibrasi kelas kegagalan lama ditolak/diterima sesuai label', () => {
  assert.ok(DATASET_KALIBRASI_QA_AFFILIATE_V2.length >= 10)
  for (const kasus of DATASET_KALIBRASI_QA_AFFILIATE_V2) {
    const audio = nilaiAudioQaAffiliateV2(kasus.transkrip, kasus.dialog, kasus.cta)
    const visual = nilaiVisualQaAffiliateV2(
      { ...visualBersih(kasus.ubahVisual), skor_produk: kasus.skorProduk ?? 0.9 },
      { visibleMode: 'face_product', characterSource: 'ai_default' },
    )
    const kegagalan = [...audio.kegagalan, ...visual.kegagalan]
    if (kasus.transkripSaudara) {
      const mirip = kemiripanTranskripQaAffiliateV2(kasus.transkrip, kasus.transkripSaudara)
      if (mirip >= AFFILIATE_V2_QA_THRESHOLDS.kemiripanNarasiAntarVideoMaks) {
        kegagalan.push('qa_narasi_identik')
      }
    }
    assert.equal(kegagalan.length === 0, kasus.lolosDiharapkan, kasus.nama)
    if (kasus.klasifikasiDiharapkan) {
      assert.ok(
        kegagalan.includes(kasus.klasifikasiDiharapkan),
        `${kasus.nama}: ${kegagalan.join(',')}`,
      )
    }
  }
})

test('audio: cakupan 90%, CTA pertanyaan utuh sekali terakhir, toleransi ASR terdefinisi', () => {
  const bersih = nilaiAudioQaAffiliateV2(DIALOG, DIALOG, CTA)
  assert.equal(bersih.lolos, true)
  assert.equal(bersih.cakupan, 1)
  assert.equal(bersih.ctaTerucap, 1)
  // Varian ASR wajar: imbuhan dan singkatan disamakan.
  const varian = nilaiAudioQaAffiliateV2(
    'Kaos hitam ini bahan adem dan jatuhnya rapi dipakai harian. Sudah cek keranjang kuning belum?',
    DIALOG,
    CTA,
  )
  assert.equal(varian.lolos, true, JSON.stringify(varian))
  // Di bawah 90% runtuh.
  const runtuh = nilaiAudioQaAffiliateV2(
    'Kaos hitam adem rapi. Sudah cek keranjang kuningnya belum?',
    DIALOG,
    CTA,
  )
  assert.ok(runtuh.kegagalan.includes('qa_dialog_runtuh'))
  assert.ok(runtuh.cakupan < AFFILIATE_V2_QA_THRESHOLDS.cakupanDialogMin)
})

test('lolos: delivered result_url=file final, laporan ambang+transkrip+skor tercatat, label AI jujur', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobQa(db)
  const catatan = catatanBaru()
  const refund = { panggilan: 0 }
  const hasil = await jalankanQaAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatan),
    wallet: walletUji(refund),
    log: () => {},
  })
  assert.equal(hasil.outcome, 'delivered')
  const job = getAffiliateV2Job(userId, jobId, db)!
  assert.equal(job.status, 'delivered')
  assert.equal(job.result_url, job.final_file_url)
  assert.equal(refund.panggilan, 0)
  const laporan = job.qa_report as Record<string, any>
  assert.equal(laporan.lolos, true)
  assert.equal(laporan.qa_version, AFFILIATE_V2_QA_THRESHOLDS.version)
  assert.equal(laporan.ambang.cakupanDialogMin, 0.9)
  assert.equal(laporan.transkrip, DIALOG)
  assert.equal(laporan.audio.cakupan, 1)
  assert.equal(laporan.visual.skor_produk, 0.9)
  // Label AI belum diputuskan: dicatat menunggu, tidak diklaim dinilai.
  assert.equal(laporan.label_ai.status, 'menunggu_gerbang_kepatuhan')
  assert.equal(laporan.label_ai.dinilai, false)
  assert.equal(listAffiliateV2Attempts(userId, jobId, db)[0].qa_classification, 'qa_lolos')
  // QA ulang idempoten: tidak menjalankan adaptor lagi.
  const ulang = await jalankanQaAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatan),
    wallet: walletUji(refund),
    log: () => {},
  })
  assert.equal(ulang.outcome, 'sudah_selesai')
  assert.equal(catatan.transkrip, 1)
})

test('gagal audio terklasifikasi: terminal + refund tepat sekali, QA ulang tidak dobel', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobQa(db)
  const catatan = catatanBaru()
  const refund = { panggilan: 0 }
  const adapter = adaptorMock(catatan, {
    async transkripFinal() {
      return { teks: `Halo semuanya ${DIALOG}` }
    },
  })
  const hasil = await jalankanQaAffiliateV2(userId, jobId, {
    database: db,
    adapter,
    wallet: walletUji(refund),
    log: () => {},
  })
  assert.equal(hasil.outcome, 'failed_terminal')
  assert.equal(hasil.classification, 'qa_sapaan')
  assert.equal(hasil.suggestedAction, 'generate_ulang')
  const job = getAffiliateV2Job(userId, jobId, db)!
  assert.equal(job.status, 'refunded')
  assert.equal(job.result_url, '')
  assert.equal(refund.panggilan, 1)
  const ulang = await jalankanQaAffiliateV2(userId, jobId, {
    database: db,
    adapter,
    wallet: walletUji(refund),
    log: () => {},
  })
  assert.equal(ulang.outcome, 'sudah_selesai')
  assert.equal(refund.panggilan, 1)
})

test('ekor saja: klasifikasi primer ekor dengan saran bisukan finishing Paket 6', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobQa(db)
  const hasil = await jalankanQaAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru(), {
      async transkripFinal() {
        return { teks: `${DIALOG} sini yang pertama` }
      },
    }),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.equal(hasil.classification, 'qa_ekor_sesudah_cta')
  assert.equal(hasil.suggestedAction, 'bisukan_ekor_finishing')
})

test('visual/file/billing gagal terklasifikasi, label AI diwajibkan belum diterapkan gagal', async () => {
  const db = buatDb()
  const visual = buatJobQa(db)
  const hasilVisual = await jalankanQaAffiliateV2(visual.userId, visual.jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru(), {
      async nilaiVisual() {
        return visualBersih({ watermark_terlihat: true })
      },
    }),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.equal(hasilVisual.classification, 'qa_watermark_tersisa')

  const file = buatJobQa(db)
  const hasilFile = await jalankanQaAffiliateV2(file.userId, file.jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru(), {
      async probeFinal() {
        return {
          durationSeconds: 9,
          width: 1280,
          height: 720,
          mimeType: 'video/mp4',
          hasAudio: false,
          playable: true,
          bytes: 2048,
        }
      },
    }),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.equal(hasilFile.classification, 'qa_file_tidak_valid')

  const billing = buatJobQa(db, { charge: false })
  const hasilBilling = await jalankanQaAffiliateV2(billing.userId, billing.jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru()),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.equal(hasilBilling.classification, 'qa_billing_tidak_sesuai')
  assert.equal(hasilBilling.suggestedAction, 'terminal')

  const label = buatJobQa(db)
  const hasilLabel = await jalankanQaAffiliateV2(label.userId, label.jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru()),
    wallet: walletUji({ panggilan: 0 }),
    aiLabelRequired: true,
    log: () => {},
  })
  assert.equal(hasilLabel.classification, 'qa_label_ai_belum')
})

test('QA error dan timeout tidak meloloskan, tidak menggantung, refund tercatat', async () => {
  const db = buatDb()
  const error = buatJobQa(db)
  const refundError = { panggilan: 0 }
  const hasilError = await jalankanQaAffiliateV2(error.userId, error.jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru(), {
      async transkripFinal() {
        throw new Error('ASR upstream gagal')
      },
    }),
    wallet: walletUji(refundError),
    log: () => {},
  })
  assert.equal(hasilError.outcome, 'failed_terminal')
  assert.equal(hasilError.classification, 'qa_error')
  assert.equal(hasilError.suggestedAction, 'ulang_qa')
  assert.equal(getAffiliateV2Job(error.userId, error.jobId, db)!.status, 'refunded')
  assert.equal(refundError.panggilan, 1)

  const timeout = buatJobQa(db)
  const hasilTimeout = await jalankanQaAffiliateV2(timeout.userId, timeout.jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru(), {
      transkripFinal: () => new Promise(() => {}),
    }),
    wallet: walletUji({ panggilan: 0 }),
    thresholds: { stageTimeoutMs: 20 },
    log: () => {},
  })
  assert.equal(hasilTimeout.classification, 'qa_timeout')
  assert.equal(getAffiliateV2Job(timeout.userId, timeout.jobId, db)!.status, 'refunded')
})

test('klaim segar dihormati, klaim basi restart diambil alih, daftar tertunda benar', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobQa(db)
  db.prepare(
    "UPDATE affiliate_v2_job SET qa_started_at = CURRENT_TIMESTAMP, qa_idempotency_key = ? WHERE id = ?",
  ).run(kunciQaAffiliateV2(jobId, 1), jobId)
  const catatan = catatanBaru()
  const segar = await jalankanQaAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatan),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.equal(segar.outcome, 'diklaim_proses_lain')
  assert.equal(catatan.transkrip, 0)
  assert.equal(daftarQaAffiliateV2Tertunda({ database: db }).length, 0)

  db.prepare(
    "UPDATE affiliate_v2_job SET qa_started_at = datetime('now', '-11 minutes') WHERE id = ?",
  ).run(jobId)
  assert.deepEqual(
    daftarQaAffiliateV2Tertunda({ database: db }).map((j) => j.id),
    [jobId],
  )
  const basi = await jalankanQaAffiliateV2(userId, jobId, {
    database: db,
    adapter: adaptorMock(catatan),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.equal(basi.outcome, 'delivered')
})

test('narasi/background sama dengan saudara batch ditolak', async () => {
  const db = buatDb()
  const pertama = buatJobQa(db)
  const lolos = await jalankanQaAffiliateV2(pertama.userId, pertama.jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru()),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.equal(lolos.outcome, 'delivered')
  const kedua = buatJobQa(db, {
    userId: pertama.userId,
    batchId: pertama.batchId,
    videoIndex: 1,
  })
  const hasil = await jalankanQaAffiliateV2(kedua.userId, kedua.jobId, {
    database: db,
    adapter: adaptorMock(catatanBaru()),
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  assert.equal(hasil.outcome, 'failed_terminal')
  const laporan = getAffiliateV2Job(kedua.userId, kedua.jobId, db)!.qa_report as Record<string, any>
  assert.ok(laporan.kegagalan.includes('qa_narasi_identik'))
  assert.ok(laporan.kegagalan.includes('qa_background_sama'))
})

test('worker: QA tertunda dipulihkan tick, tanpa adaptor QA berhenti di qa', async () => {
  const db = buatDb()
  const { userId, jobId } = buatJobQa(db)
  const gaya: Record<AffiliateV2Style, boolean> = {
    review_kamera: true,
    pov_pakai: true,
    storytelling: true,
    unboxing: true,
    demo_cara_pakai: true,
    racun_live: true,
  }
  const upstream = {
    async generate() {
      throw new Error('tidak ada job antre di test ini')
    },
  }
  const tanpaQa = createAffiliateV2Worker({
    database: db,
    adapter: upstream,
    enabled: true,
    styleFlags: gaya,
    wallet: walletUji({ panggilan: 0 }),
    log: () => {},
  })
  const tickTanpa = await tanpaQa.tick()
  assert.equal(tickTanpa.qaRecovered, 0)
  assert.equal(getAffiliateV2Job(userId, jobId, db)!.status, 'qa')

  const denganQa = createAffiliateV2Worker({
    database: db,
    adapter: upstream,
    enabled: true,
    styleFlags: gaya,
    wallet: walletUji({ panggilan: 0 }),
    qaAdapter: adaptorMock(catatanBaru()),
    log: () => {},
  })
  const tick = await denganQa.tick()
  assert.equal(tick.qaRecovered, 1)
  assert.equal(tick.qaDelivered, 1)
  assert.equal(getAffiliateV2Job(userId, jobId, db)!.status, 'delivered')
})

test('isolasi sumber: flag mati, adaptor produksi tidak disambungkan, modul bersama tidak diubah', () => {
  const worker = read('server/lib/affiliateV2Worker.ts')
  assert.match(worker, /qaAdapter\?: AffiliateV2QaAdapter/)
  assert.match(worker, /createAffiliateV2Worker\(\)/)
  assert.doesNotMatch(worker, /qaAdapter:\s*buat|qaAdapter:\s*\{/)
  const qa = read('server/lib/affiliateV2Qa.ts')
  assert.match(qa, /kataNormalAffiliate/)
  assert.doesNotMatch(qa, /transkripAudioAsliAffiliate\(|studioGeminiKey|fetch\(/)
  const flags = read('server/lib/featureFlags.ts')
  assert.match(flags, /AFFILIATE_V2_ENABLED = false/)
})
