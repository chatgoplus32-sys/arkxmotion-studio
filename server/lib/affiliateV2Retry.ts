// ─── Retry terklasifikasi Affiliate Automation V2 ────────────────────────
// Fase 2 Paket 6 (29 Des 2026): kegagalan upstream/finishing/QA tidak lagi
// langsung terminal bila klasifikasinya menyarankan perbaikan. Aturan
// terkunci blueprint: maksimal 3 percobaan generate total per video
// (1 awal + 2 retry) tanpa potongan tambahan — charge melekat ke job,
// bukan attempt, jadi retry tidak pernah charge ulang. Retry finishing,
// QA, dan bisukan ekor TIDAK membakar attempt generate karena tahap itu
// yang gagal, bukan generate-nya; penghitungnya terpisah per attempt dan
// direset saat attempt generate baru lahir. Sesudah batas habis atau
// klasifikasi terminal: failed_terminal + refund idempoten Paket 3.
//
// Bisukan ekor hanya untuk kegagalan ekor tunggal dengan dialog utuh
// (klasifikasi primer qa_ekor_sesudah_cta dari Paket 5, yang hanya jadi
// primer bila tidak ada kegagalan audio lain): file final berubah lewat
// adaptor mockable, lalu QA ulang atas file baru itu — file lama tidak
// pernah terkirim. Tanpa adaptor bisukan, jalurnya generate ulang.
//
// Semua adaptor di sini mockable dan TIDAK disambungkan ke produksi:
// worker produksi tetap tanpa adaptor dan flag tetap mati.
import type Database from 'better-sqlite3'
import db from '../db.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'
import {
  AFFILIATE_V2_JOB_MAX_ATTEMPTS,
  getAffiliateV2Job,
  type AffiliateV2Job,
} from './affiliateV2Jobs.js'
import type {
  AffiliateV2FinishingFailureInfo,
  AffiliateV2FinishingFailureDecision,
} from './affiliateV2Finishing.js'
import type {
  AffiliateV2QaFailureInfo,
  AffiliateV2QaFailureDecision,
} from './affiliateV2Qa.js'

/**
 * Konfigurasi retry berversi. Batas 3 attempt adalah aturan terkunci
 * blueprint; batas retry tahap dan backoff BELUM final dan bukan
 * keputusan user — dikunci dari bukti live Paket 7-8.
 */
export const AFFILIATE_V2_RETRY_CONFIG = {
  version: 1,
  maxGenerateAttempts: AFFILIATE_V2_JOB_MAX_ATTEMPTS,
  /** Ulang finishing per attempt generate sebelum generate ulang/terminal. */
  maxFinishingRetriesPerAttempt: 2,
  /** Ulang QA per attempt generate sebelum terminal (infra QA, bukan video). */
  maxQaRetriesPerAttempt: 2,
  /** Bisukan ekor per attempt generate; sesudah itu generate ulang. */
  maxTailMutesPerAttempt: 1,
  /** Jeda sebelum retry generate diambil worker lagi. */
  generateRetryBackoffMs: 60_000,
} as const

export type AffiliateV2RetryConfig = {
  [K in keyof typeof AFFILIATE_V2_RETRY_CONFIG]: number
}

export type AffiliateV2RetryAction =
  | 'generate_ulang'
  | 'ulang_finishing'
  | 'ulang_qa'
  | 'bisukan_ekor'
  | 'terminal'

export interface AffiliateV2RetryDecision {
  aksi: AffiliateV2RetryAction
  /** Target status sesudah retrying; null bila terminal. */
  target: 'queued' | 'finishing' | 'qa' | null
  alasan: string
  /** true hanya untuk generate ulang: attempt berikutnya terbakar. */
  membakarAttempt: boolean
}

export interface AffiliateV2RetryInput {
  sumber: 'upstream' | 'finishing' | 'qa'
  klasifikasi: string
  /** tindakan_saran dari Paket 4/5 atau klasifikasi upstream worker. */
  tindakanSaran: string
  attemptCount: number
  finishingRetryCount: number
  qaRetryCount: number
  tailMuteCount: number
  /** Adaptor bisukan ekor tersedia; tanpa itu ekor = generate ulang. */
  tailMuteTersedia?: boolean
  config?: Partial<AffiliateV2RetryConfig>
}

/**
 * Keputusan retry murni dari klasifikasi + penghitung. Tidak menyentuh
 * database/saldo: pemanggil yang mengeksekusi transisi dan refund.
 */
export function putuskanRetryAffiliateV2(
  input: AffiliateV2RetryInput,
): AffiliateV2RetryDecision {
  const config: AffiliateV2RetryConfig = { ...AFFILIATE_V2_RETRY_CONFIG, ...input.config }
  const sisaGenerate = input.attemptCount < config.maxGenerateAttempts
  const generateUlang = (alasan: string): AffiliateV2RetryDecision =>
    sisaGenerate
      ? { aksi: 'generate_ulang', target: 'queued', alasan, membakarAttempt: true }
      : {
          aksi: 'terminal',
          target: null,
          alasan: `${alasan} Percobaan generate sudah habis (${config.maxGenerateAttempts}); gagal terminal dan saldo kembali.`,
          membakarAttempt: false,
        }
  const terminal = (alasan: string): AffiliateV2RetryDecision => ({
    aksi: 'terminal',
    target: null,
    alasan,
    membakarAttempt: false,
  })

  switch (input.tindakanSaran) {
    case 'terminal':
      return terminal(
        `Klasifikasi ${input.klasifikasi} bersifat terminal; retry tidak menolong.`,
      )
    case 'ulang_finishing':
      if (input.finishingRetryCount < config.maxFinishingRetriesPerAttempt) {
        return {
          aksi: 'ulang_finishing',
          target: 'finishing',
          alasan: `Finishing diulang tanpa attempt generate baru (${input.finishingRetryCount + 1}/${config.maxFinishingRetriesPerAttempt}).`,
          membakarAttempt: false,
        }
      }
      return generateUlang('Retry finishing habis untuk attempt ini.')
    case 'ulang_qa':
      if (input.qaRetryCount < config.maxQaRetriesPerAttempt) {
        return {
          aksi: 'ulang_qa',
          target: 'qa',
          alasan: `QA diulang atas file final yang sama tanpa attempt generate baru (${input.qaRetryCount + 1}/${config.maxQaRetriesPerAttempt}).`,
          membakarAttempt: false,
        }
      }
      // Infra QA yang terus gagal bukan kesalahan video; generate ulang
      // tidak memperbaiki pemeriksa. Terminal + refund, tidak menggantung.
      return terminal('Retry QA habis; pemeriksa QA tidak bisa menilai file final.')
    case 'bisukan_ekor_finishing':
      // Hanya ekor tunggal: klasifikasi primer ini dari Paket 5 menjamin
      // dialog utuh dan tidak ada kegagalan audio lain.
      if (input.klasifikasi !== 'qa_ekor_sesudah_cta') {
        return generateUlang('Bisukan ekor hanya untuk ekor tunggal sesudah CTA.')
      }
      if (!input.tailMuteTersedia) {
        return generateUlang('Adaptor bisukan ekor belum tersedia.')
      }
      if (input.tailMuteCount < config.maxTailMutesPerAttempt) {
        return {
          aksi: 'bisukan_ekor',
          target: 'qa',
          alasan: 'Ekor suara sesudah CTA dibisukan dengan fade, lalu QA ulang atas file berubah.',
          membakarAttempt: false,
        }
      }
      return generateUlang('Bisukan ekor sudah pernah dicoba untuk attempt ini.')
    case 'generate_ulang':
    default:
      return generateUlang(
        `Klasifikasi ${input.klasifikasi} wajib generate ulang dengan prompt disederhanakan.`,
      )
  }
}

/** Catatan retry yang disimpan di job dan diserahkan ke attempt berikut. */
export function catatanRetryAffiliateV2(
  keputusan: AffiliateV2RetryDecision,
  input: { sumber: string; klasifikasi: string; kode: string },
): Record<string, unknown> {
  return {
    retry_version: AFFILIATE_V2_RETRY_CONFIG.version,
    aksi: keputusan.aksi,
    target: keputusan.target,
    alasan: keputusan.alasan,
    sumber: input.sumber,
    klasifikasi: input.klasifikasi,
    kode: input.kode,
    membakar_attempt: keputusan.membakarAttempt,
    // Prompt retry disederhanakan (blueprint Bagian 11) tanpa mengubah
    // dialog/CTA terkunci: staging dibuat lebih sederhana, satu aksi,
    // background tenang, tidak ada elemen tambahan.
    prompt_retry:
      keputusan.aksi === 'generate_ulang'
        ? {
            disederhanakan: true,
            catatan:
              'Satu aksi sederhana, background tenang, produk jelas sejak awal, dialog terkunci diucapkan persis lalu berhenti.',
          }
        : null,
    diputuskan_at: new Date().toISOString(),
  }
}

function waktuDb(tanggal: Date): string {
  return tanggal.toISOString().replace('T', ' ').slice(0, 19)
}

export function retryNotBeforeAffiliateV2(
  keputusan: AffiliateV2RetryDecision,
  config: Partial<AffiliateV2RetryConfig> = {},
  now: () => Date = () => new Date(),
): string | null {
  if (keputusan.aksi !== 'generate_ulang') return null
  const backoff = config.generateRetryBackoffMs ?? AFFILIATE_V2_RETRY_CONFIG.generateRetryBackoffMs
  if (backoff <= 0) return null
  return waktuDb(new Date(now().getTime() + backoff))
}

// ─── Metrik ekonomi per attempt ────────────────────────────────────────────
export interface AffiliateV2AttemptMetricEvent {
  tahap: 'generate' | 'finishing' | 'qa' | 'bisukan_ekor' | 'retry' | 'terminal' | 'delivered'
  klasifikasi?: string
  tindakan?: string
  durasi_ms?: number | null
  /** Biaya tahap bila adaptor melaporkannya; null = tidak diketahui. */
  biaya?: number | null
  lane?: string
  at: string
}

/**
 * Tambahkan peristiwa metrik ke attempt terakhir job. Biaya yang tidak
 * dilaporkan adaptor dicatat null, tidak dikarang.
 */
export function catatMetrikAttemptAffiliateV2(
  userId: number,
  jobId: number,
  peristiwa: Omit<AffiliateV2AttemptMetricEvent, 'at'>,
  database: Database.Database = db,
  now: () => Date = () => new Date(),
): void {
  ensureAffiliateV2Schema(database)
  const attempt = database
    .prepare(
      `SELECT id, metrics_json FROM affiliate_v2_attempt
        WHERE job_id = ? AND user_id = ? ORDER BY attempt_number DESC LIMIT 1`,
    )
    .get(jobId, userId) as { id: number; metrics_json: string } | undefined
  if (!attempt) return
  let metrics: Record<string, unknown> = {}
  try {
    metrics = JSON.parse(attempt.metrics_json || '{}') as Record<string, unknown>
  } catch {
    metrics = {}
  }
  const events = Array.isArray(metrics.events) ? metrics.events : []
  events.push({ ...peristiwa, at: now().toISOString() })
  metrics.events = events
  metrics.metrics_version = AFFILIATE_V2_RETRY_CONFIG.version
  database
    .prepare(
      'UPDATE affiliate_v2_attempt SET metrics_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    )
    .run(JSON.stringify(metrics), attempt.id)
}

export interface AffiliateV2RetryEconomicsGroup {
  style_key: string
  visible_mode: string
  category: string
  platform: string
  cta: string
  jobs: number
  delivered: number
  failed_terminal: number
  attempts: number
  /** Job lolos pada attempt pertama. */
  first_pass_delivered: number
  /** Rata-rata attempt per video terkirim; null bila belum ada terkirim. */
  attempts_per_delivered: number | null
  /** Jumlah biaya tahap yang dilaporkan adaptor; null bila tidak ada data. */
  reported_cost_total: number | null
  classifications: Record<string, number>
}

/**
 * Ringkasan ekonomi retry satu batch (bahan faktor retry rumus harga):
 * per gaya/mode/kategori/platform/kalimat CTA. Angka hanya dari attempt
 * dan metrik tercatat; biaya kosong tetap null, bukan nol karangan.
 */
export function ringkasanEkonomiRetryAffiliateV2(
  userId: number,
  batchId: number,
  database: Database.Database = db,
): { batch_id: number; groups: AffiliateV2RetryEconomicsGroup[] } {
  ensureAffiliateV2Schema(database)
  const rows = database
    .prepare(
      `SELECT j.id AS job_id, j.status AS status, j.attempt_count AS attempt_count,
              j.cta AS cta, c.style_key AS style_key, c.visible_mode AS visible_mode,
              c.platform AS platform,
              COALESCE((SELECT t.category FROM affiliate_v2_product_truth t
                         WHERE t.campaign_id = c.id ORDER BY t.version DESC LIMIT 1),
                       'lainnya') AS category
         FROM affiliate_v2_job j
         JOIN affiliate_v2_batch b ON b.id = j.batch_id
         JOIN affiliate_v2_campaign c ON c.id = b.campaign_id
        WHERE j.batch_id = ? AND j.user_id = ?
        ORDER BY j.video_index`,
    )
    .all(batchId, userId) as {
    job_id: number
    status: string
    attempt_count: number
    cta: string
    style_key: string
    visible_mode: string
    platform: string
    category: string
  }[]
  const groups = new Map<string, AffiliateV2RetryEconomicsGroup>()
  for (const row of rows) {
    const kunci = [row.style_key, row.visible_mode, row.category, row.platform, row.cta].join('|')
    let group = groups.get(kunci)
    if (!group) {
      group = {
        style_key: row.style_key,
        visible_mode: row.visible_mode,
        category: row.category,
        platform: row.platform,
        cta: row.cta,
        jobs: 0,
        delivered: 0,
        failed_terminal: 0,
        attempts: 0,
        first_pass_delivered: 0,
        attempts_per_delivered: null,
        reported_cost_total: null,
        classifications: {},
      }
      groups.set(kunci, group)
    }
    group.jobs += 1
    group.attempts += row.attempt_count
    if (row.status === 'delivered') {
      group.delivered += 1
      if (row.attempt_count <= 1) group.first_pass_delivered += 1
    }
    if (row.status === 'failed_terminal' || row.status === 'refunded') {
      group.failed_terminal += 1
    }
    const attempts = database
      .prepare(
        'SELECT qa_classification, metrics_json FROM affiliate_v2_attempt WHERE job_id = ?',
      )
      .all(row.job_id) as { qa_classification: string; metrics_json: string }[]
    for (const attempt of attempts) {
      if (attempt.qa_classification) {
        group.classifications[attempt.qa_classification] =
          (group.classifications[attempt.qa_classification] ?? 0) + 1
      }
      try {
        const metrics = JSON.parse(attempt.metrics_json || '{}') as {
          events?: { biaya?: number | null }[]
        }
        for (const event of metrics.events ?? []) {
          if (typeof event.biaya === 'number') {
            group.reported_cost_total = (group.reported_cost_total ?? 0) + event.biaya
          }
        }
      } catch {
        // Metrik rusak tidak mengarang angka.
      }
    }
  }
  for (const group of groups.values()) {
    group.attempts_per_delivered =
      group.delivered > 0
        ? Math.round((group.attempts / group.delivered) * 1000) / 1000
        : null
  }
  return { batch_id: batchId, groups: [...groups.values()] }
}

// ─── Bisukan ekor (mockable) ───────────────────────────────────────────────
export interface AffiliateV2TailMuteContext {
  job: AffiliateV2Job
  /** File final yang gagal QA ekor; hasil bisukan adalah file BARU. */
  finalFileUrl: string
  finalFileKey: string
  /** Laporan QA gagal, termasuk timestamp kata untuk titik fade. */
  qaReport: Record<string, unknown>
  idempotencyKey: string
}

export interface AffiliateV2TailMuteResult {
  url: string
  key: string
  storage?: string
  sha256?: string
  bytes?: number
  /** Titik mulai fade sesudah CTA, detik; dicatat apa adanya. */
  fadeStartSeconds?: number
  biaya?: number | null
  durasi_ms?: number | null
}

/**
 * Adaptor bisukan ekor: satu-satunya pintu ke pemotongan/fade audio file
 * final. Test memakai mock; adaptor nyata (ffmpeg) disambungkan sesudah
 * gerbang kepatuhan, bukan di paket ini.
 */
export interface AffiliateV2TailMuteAdapter {
  bisukanEkor(ctx: AffiliateV2TailMuteContext): Promise<AffiliateV2TailMuteResult>
}

export interface AffiliateV2RetryHandlerOptions {
  database?: Database.Database
  config?: Partial<AffiliateV2RetryConfig>
  tailMuteAdapter?: AffiliateV2TailMuteAdapter
  now?: () => Date
  log?: (message: string) => void
}

function naikkanPenghitung(
  database: Database.Database,
  jobId: number,
  kolom: 'finishing_retry_count' | 'qa_retry_count' | 'tail_mute_count',
): void {
  database
    .prepare(
      `UPDATE affiliate_v2_job SET ${kolom} = ${kolom} + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    )
    .run(jobId)
}

/**
 * Penangan kegagalan finishing untuk worker: memutuskan retry dari
 * tindakan_saran Paket 4. Mengembalikan 'retry' hanya bila job benar-benar
 * akan diulang; selain itu layanan finishing menjalankan terminal+refund
 * seperti Paket 4.
 */
export function buatPenanganRetryFinishingAffiliateV2(
  options: AffiliateV2RetryHandlerOptions = {},
): (info: AffiliateV2FinishingFailureInfo) => AffiliateV2FinishingFailureDecision {
  const database = options.database ?? db
  const now = options.now ?? (() => new Date())
  return (info) => {
    const job = getAffiliateV2Job(info.userId, info.jobId, database) ?? info.job
    const keputusan = putuskanRetryAffiliateV2({
      sumber: 'finishing',
      klasifikasi: info.classification,
      tindakanSaran: info.suggestedAction,
      attemptCount: job.attempt_count,
      finishingRetryCount: job.finishing_retry_count,
      qaRetryCount: job.qa_retry_count,
      tailMuteCount: job.tail_mute_count,
      config: options.config,
    })
    catatMetrikAttemptAffiliateV2(
      info.userId,
      info.jobId,
      { tahap: 'finishing', klasifikasi: info.classification, tindakan: keputusan.aksi },
      database,
      now,
    )
    if (keputusan.aksi === 'terminal' || !keputusan.target) return { aksi: 'terminal' }
    if (keputusan.aksi === 'ulang_finishing') {
      naikkanPenghitung(database, info.jobId, 'finishing_retry_count')
    }
    return {
      aksi: 'retry',
      target: keputusan.target,
      retry: catatanRetryAffiliateV2(keputusan, {
        sumber: 'finishing',
        klasifikasi: info.classification,
        kode: info.code,
      }),
      retryNotBefore: retryNotBeforeAffiliateV2(keputusan, options.config, now),
    }
  }
}

/**
 * Penangan kegagalan QA untuk worker: generate ulang, ulang QA, bisukan
 * ekor tunggal lalu QA ulang file berubah, atau terminal.
 */
export function buatPenanganRetryQaAffiliateV2(
  options: AffiliateV2RetryHandlerOptions = {},
): (info: AffiliateV2QaFailureInfo) => Promise<AffiliateV2QaFailureDecision> {
  const database = options.database ?? db
  const now = options.now ?? (() => new Date())
  const log = options.log ?? ((message: string) => console.log(message))
  return async (info) => {
    const job = getAffiliateV2Job(info.userId, info.jobId, database) ?? info.job
    const keputusan = putuskanRetryAffiliateV2({
      sumber: 'qa',
      klasifikasi: info.classification,
      tindakanSaran: info.suggestedAction,
      attemptCount: job.attempt_count,
      finishingRetryCount: job.finishing_retry_count,
      qaRetryCount: job.qa_retry_count,
      tailMuteCount: job.tail_mute_count,
      tailMuteTersedia: Boolean(options.tailMuteAdapter),
      config: options.config,
    })
    const biayaQa = [info.report.asr, info.report.visual]
      .map((bagian) => (bagian as { biaya?: unknown } | undefined)?.biaya)
      .filter((biaya): biaya is number => typeof biaya === 'number')
    catatMetrikAttemptAffiliateV2(
      info.userId,
      info.jobId,
      {
        tahap: 'qa',
        klasifikasi: info.classification,
        tindakan: keputusan.aksi,
        biaya: biayaQa.length ? biayaQa.reduce((a, b) => a + b, 0) : null,
        durasi_ms:
          typeof info.report.durasi_qa_ms === 'number' ? info.report.durasi_qa_ms : null,
      },
      database,
      now,
    )
    if (keputusan.aksi === 'terminal' || !keputusan.target) return { aksi: 'terminal' }

    if (keputusan.aksi === 'bisukan_ekor') {
      try {
        const hasil = await options.tailMuteAdapter!.bisukanEkor({
          job,
          finalFileUrl: job.final_file_url,
          finalFileKey: job.final_file_key,
          qaReport: info.report,
          idempotencyKey: `affiliate-v2-bisukan-ekor:${job.id}:${job.attempt_count}:${job.tail_mute_count + 1}`,
        })
        if (!hasil?.url || hasil.url === job.final_file_url) {
          throw new Error('Bisukan ekor tidak mengembalikan file baru yang berbeda.')
        }
        naikkanPenghitung(database, info.jobId, 'tail_mute_count')
        catatMetrikAttemptAffiliateV2(
          info.userId,
          info.jobId,
          {
            tahap: 'bisukan_ekor',
            klasifikasi: info.classification,
            tindakan: 'qa_ulang_file_berubah',
            biaya: hasil.biaya ?? null,
            durasi_ms: hasil.durasi_ms ?? null,
          },
          database,
          now,
        )
        return {
          aksi: 'retry',
          target: 'qa',
          retry: catatanRetryAffiliateV2(keputusan, {
            sumber: 'qa',
            klasifikasi: info.classification,
            kode: info.code,
          }),
          retryNotBefore: null,
          finalFile: {
            url: hasil.url,
            key: hasil.key,
            file: {
              ...job.final_file,
              ...(hasil.sha256 ? { sha256: hasil.sha256 } : { sha256: null }),
              ...(typeof hasil.bytes === 'number' ? { bytes: hasil.bytes } : {}),
              bisukan_ekor: {
                dari_url: job.final_file_url,
                ke_url: hasil.url,
                storage: hasil.storage ?? null,
                fade_start_seconds: hasil.fadeStartSeconds ?? null,
                attempt_number: job.attempt_count,
                selesai_at: now().toISOString(),
              },
            },
          },
        }
      } catch (error) {
        log(
          `[affiliate-v2] bisukan ekor job ${info.jobId} gagal: ${(error as Error)?.message || error}`,
        )
        // Bisukan gagal: jatuh ke generate ulang bila attempt tersisa.
        const cadangan = putuskanRetryAffiliateV2({
          sumber: 'qa',
          klasifikasi: info.classification,
          tindakanSaran: 'generate_ulang',
          attemptCount: job.attempt_count,
          finishingRetryCount: job.finishing_retry_count,
          qaRetryCount: job.qa_retry_count,
          tailMuteCount: job.tail_mute_count,
          config: options.config,
        })
        if (cadangan.aksi === 'terminal' || !cadangan.target) return { aksi: 'terminal' }
        return {
          aksi: 'retry',
          target: cadangan.target,
          retry: catatanRetryAffiliateV2(cadangan, {
            sumber: 'qa',
            klasifikasi: info.classification,
            kode: 'BISUKAN_EKOR_GAGAL',
          }),
          retryNotBefore: retryNotBeforeAffiliateV2(cadangan, options.config, now),
        }
      }
    }

    if (keputusan.aksi === 'ulang_qa') {
      naikkanPenghitung(database, info.jobId, 'qa_retry_count')
    }
    return {
      aksi: 'retry',
      target: keputusan.target,
      retry: catatanRetryAffiliateV2(keputusan, {
        sumber: 'qa',
        klasifikasi: info.classification,
        kode: info.code,
      }),
      retryNotBefore: retryNotBeforeAffiliateV2(keputusan, options.config, now),
    }
  }
}
