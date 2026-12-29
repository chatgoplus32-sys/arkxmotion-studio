// ─── Finishing sebelum QA Affiliate Automation V2 ────────────────────────
// Fase 2 Paket 4 (29 Des 2026): tahap finishing lengkap SEBELUM QA
// (prinsip terkunci 11 blueprint). Job `finishing` menghasilkan file
// final yang persis diperiksa QA Paket 5; transisi finishing -> qa
// mencatat file final itu, dan mesin status menolak file terkirim yang
// berbeda dari file final (tidak ada transformasi sesudah QA tanpa QA
// ulang).
//
// Isi finishing mengikuti rencana Fase 2 Paket 4: pembersihan watermark
// Omni dengan logika Watermark Remover persis lewat modul bersama yang
// TIDAK diubah (cleanVideoWatermark geminiKhusus + normalisasi loudness
// di dalamnya), gerbang keras watermarkExactTerverifikasi tanpa
// melonggarkan (seam/blur/sisa/tanpa bukti = gagal, bukan disimpan
// berperingatan), model tanpa watermark simpan langsung, label AI dan
// subtitle terbakar hanya bila diminta eksplisit dan adaptornya ada —
// gerbang kepatuhan label AI belum diputuskan user, jadi keadaan
// bawaannya dicatat jujur "menunggu_gerbang_kepatuhan", bukan diklaim
// sudah berlabel. File final disimpan lewat mediaStorage yang ada.
//
// Kegagalan finishing terklasifikasi (kode + tindakan saran untuk retry
// terklasifikasi Paket 6) dan pada paket ini berakhir gagal terminal
// dengan refund idempoten Paket 3 — saldo tidak ditahan menunggu klik
// user seperti perilaku lama. Penangan retry Paket 6 dari worker boleh
// mengintersepsi klasifikasi `tindakan_saran` menjadi retrying; tanpa
// penangan perilaku terminal Paket 4 dipertahankan.
//
// Adaptor nyata belum disambungkan ke worker produksi dan gerbang
// kepatuhan belum lulus: layanan ini hanya berjalan bila adaptor
// disuntikkan eksplisit (test memakai mock; tidak ada kontak
// provider/media produksi dari paket ini). Flag V2 tetap mati.
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import db from '../db.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'
import {
  finishAffiliateV2Attempt,
  getAffiliateV2Job,
  transitionAffiliateV2Job,
  type AffiliateV2Job,
} from './affiliateV2Jobs.js'
import {
  refundAffiliateV2Job,
  type AffiliateV2WalletAdapter,
} from './affiliateV2Billing.js'
import {
  cleanVideoWatermark,
  watermarkExactTerverifikasi,
  FILTER_NORMALISASI_AUDIO_AFFILIATE,
  type CleanVideoResult,
} from './watermarkCleaner.js'
import { storeMedia, DISK_FILE_BASE } from './mediaStorage.js'

/**
 * Konfigurasi finishing berversi. Angka batas waktu/lease BELUM final
 * dan bukan keputusan user; dikunci dari bukti tahap bukti live.
 */
export const AFFILIATE_V2_FINISHING_CONFIG = {
  version: 1,
  /** Batas satu panggilan tahap adaptor finishing; lewat = timeout. */
  stageTimeoutMs: 3 * 60_000,
  /**
   * Klaim finishing lebih tua dari ini dianggap peninggalan restart dan
   * boleh diambil alih; klaim segar milik proses lain tidak disentuh,
   * jadi finishing yang sama tidak berjalan dobel.
   */
  claimLeaseMs: 10 * 60_000,
  /** File final kosong/terlalu kecil bukan video yang bisa diperiksa QA. */
  minFinalBytes: 1024,
} as const

export type AffiliateV2FinishingConfig = {
  [K in keyof typeof AFFILIATE_V2_FINISHING_CONFIG]: number
}

/** Klasifikasi kegagalan finishing; bahan retry terklasifikasi Paket 6. */
export type AffiliateV2FinishingClassification =
  | 'finishing_raw_tidak_ada'
  | 'finishing_unduh_gagal'
  | 'finishing_watermark_tidak_terverifikasi'
  | 'finishing_tahap_tidak_tersedia'
  | 'finishing_file_tidak_valid'
  | 'finishing_simpan_gagal'
  | 'finishing_timeout'

/** Tindakan yang disarankan klasifikasi; eksekusinya urusan Paket 6. */
export type AffiliateV2FinishingSuggestedAction =
  | 'ulang_finishing'
  | 'generate_ulang'
  | 'terminal'

const TINDAKAN_SARAN: Record<
  AffiliateV2FinishingClassification,
  AffiliateV2FinishingSuggestedAction
> = {
  // Raw hilang di upstream: finishing ulang tidak menolong.
  finishing_raw_tidak_ada: 'generate_ulang',
  finishing_unduh_gagal: 'ulang_finishing',
  // Watermark belum terverifikasi bersih: finishing ulang job yang sama
  // (pola lama), bukan generate ulang dan bukan simpan berperingatan.
  finishing_watermark_tidak_terverifikasi: 'ulang_finishing',
  finishing_tahap_tidak_tersedia: 'terminal',
  finishing_file_tidak_valid: 'generate_ulang',
  finishing_simpan_gagal: 'ulang_finishing',
  finishing_timeout: 'ulang_finishing',
}

export class AffiliateV2FinishingError extends Error {
  code: string
  classification: AffiliateV2FinishingClassification
  constructor(
    code: string,
    message: string,
    classification: AffiliateV2FinishingClassification,
  ) {
    super(message)
    this.code = code
    this.classification = classification
  }
}

/** Konteks satu finishing yang diserahkan ke adaptor. */
export interface AffiliateV2FinishingContext {
  job: AffiliateV2Job
  attemptNumber: number
  /** URL hasil mentah upstream dari catatan tahap generate; bukan final. */
  upstreamResultUrl: string
  upstreamJobId: string
  upstreamAccountId: string
  /** Kunci deterministik per job+percobaan; simpan final memakainya. */
  idempotencyKey: string
}

export interface AffiliateV2FinishingStoredFile {
  url: string
  key: string
  storage: string
}

export interface AffiliateV2FinishingProbe {
  durationSeconds?: number
  width?: number
  height?: number
  mimeType?: string
}

/**
 * Adaptor finishing: satu-satunya pintu layanan ini ke unduhan raw,
 * pembersih watermark, dan penyimpanan. Test memakai mock; adaptor
 * bawaan di bawah memakai modul bersama yang ada dan hanya berjalan
 * bila disuntikkan eksplisit sesudah gerbang kepatuhan.
 */
export interface AffiliateV2FinishingAdapter {
  unduhRaw(ctx: AffiliateV2FinishingContext): Promise<Buffer>
  bersihkanWatermark(
    buffer: Buffer,
    ctx: AffiliateV2FinishingContext,
  ): Promise<CleanVideoResult>
  simpanFinal(
    buffer: Buffer,
    ctx: AffiliateV2FinishingContext,
  ): Promise<AffiliateV2FinishingStoredFile>
  /** Metadata dasar file final; opsional, QA Paket 5 memeriksa penuh. */
  probeFinal?(
    buffer: Buffer,
    ctx: AffiliateV2FinishingContext,
  ): Promise<AffiliateV2FinishingProbe>
  /** Bakar label AI ke file; hanya dipanggil bila diminta eksplisit. */
  terapkanLabelAi?(
    buffer: Buffer,
    ctx: AffiliateV2FinishingContext,
  ): Promise<Buffer>
  /** Bakar subtitle dialog ke file; hanya bila dipilih eksplisit. */
  bakarSubtitle?(
    buffer: Buffer,
    ctx: AffiliateV2FinishingContext,
  ): Promise<Buffer>
}

export interface AffiliateV2FinishingOptions {
  database?: Database.Database
  adapter: AffiliateV2FinishingAdapter
  config?: Partial<AffiliateV2FinishingConfig>
  /** Wallet refund terminal; bawaan adaptor wallet produksi Paket 3. */
  wallet?: AffiliateV2WalletAdapter
  /**
   * 'omni' (bawaan): watermark gate keras wajib lolos.
   * 'tanpa_watermark': model lain, simpan langsung tanpa cleaner.
   */
  watermark?: 'omni' | 'tanpa_watermark'
  /** Label AI dibakar hanya bila true; keputusan gerbang kepatuhan. */
  aiLabelRequired?: boolean
  /** Subtitle terbakar hanya bila dipilih user. */
  subtitleDipilih?: boolean
  /**
   * Penangan retry terklasifikasi Paket 6 (disuntikkan worker). Tanpa
   * ini perilaku Paket 4 dipertahankan: gagal terminal + refund.
   */
  tanganiKegagalan?: (
    info: AffiliateV2FinishingFailureInfo,
  ) => AffiliateV2FinishingFailureDecision | Promise<AffiliateV2FinishingFailureDecision>
  now?: () => Date
  log?: (message: string) => void
}

export interface AffiliateV2FinishingResult {
  job: AffiliateV2Job
  outcome: 'qa' | 'failed_terminal' | 'retrying' | 'sudah_selesai' | 'diklaim_proses_lain'
  classification?: AffiliateV2FinishingClassification
  suggestedAction?: AffiliateV2FinishingSuggestedAction
}

/** Info kegagalan finishing untuk penangan retry Paket 6. */
export interface AffiliateV2FinishingFailureInfo {
  userId: number
  jobId: number
  job: AffiliateV2Job
  classification: AffiliateV2FinishingClassification
  suggestedAction: AffiliateV2FinishingSuggestedAction
  code: string
  message: string
}

export type AffiliateV2FinishingFailureDecision =
  | { aksi: 'terminal' }
  | {
      aksi: 'retry'
      target: 'queued' | 'finishing' | 'qa'
      retry: Record<string, unknown>
      retryNotBefore: string | null
    }

export function kunciFinishingAffiliateV2(jobId: number, attemptNumber: number): string {
  return `affiliate-v2-finishing:${jobId}:${attemptNumber}`
}

/** Sniff kontainer MP4/MOV (ftyp) — metadata dasar tanpa ffprobe. */
function kontainerVideo(buffer: Buffer): string | null {
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    return 'video/mp4'
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return 'video/webm'
  }
  return null
}

export async function jalankanFinishingAffiliateV2(
  userId: number,
  jobId: number,
  options: AffiliateV2FinishingOptions,
): Promise<AffiliateV2FinishingResult> {
  const database = options.database ?? db
  const config: AffiliateV2FinishingConfig = {
    ...AFFILIATE_V2_FINISHING_CONFIG,
    ...options.config,
  }
  const now = options.now ?? (() => new Date())
  const log = options.log ?? ((message: string) => console.log(message))
  ensureAffiliateV2Schema(database)

  const awal = getAffiliateV2Job(userId, jobId, database)
  if (!awal) {
    throw new AffiliateV2FinishingError(
      'JOB_NOT_FOUND',
      'Job tidak ditemukan.',
      'finishing_raw_tidak_ada',
    )
  }
  // Idempotensi: finishing yang sudah menghasilkan file final (job di QA
  // atau sesudahnya) tidak diproses ulang dan tidak membuat file kedua.
  if (awal.final_file_url && awal.status !== 'finishing') {
    return { job: awal, outcome: 'sudah_selesai' }
  }
  if (awal.status !== 'finishing') {
    return { job: awal, outcome: 'sudah_selesai' }
  }

  const idempotencyKey = kunciFinishingAffiliateV2(jobId, awal.attempt_count)
  // Klaim atomik ber-lease: hanya satu proses yang menjalankan finishing
  // job ini; klaim segar proses lain dihormati, klaim basi peninggalan
  // restart boleh diambil alih. Kunci idempotensi dicatat bersama klaim.
  const cutoff = new Date(now().getTime() - config.claimLeaseMs)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19)
  const klaim = database
    .prepare(
      `UPDATE affiliate_v2_job
         SET finishing_idempotency_key = ?,
             finishing_started_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND status = 'finishing'
         AND (finishing_started_at IS NULL OR finishing_started_at <= ?)`,
    )
    .run(idempotencyKey, jobId, userId, cutoff)
  if (klaim.changes === 0) {
    return {
      job: getAffiliateV2Job(userId, jobId, database)!,
      outcome: 'diklaim_proses_lain',
    }
  }

  const job = getAffiliateV2Job(userId, jobId, database)!
  const catatan = (job.qa_report ?? {}) as Record<string, unknown>
  const ctx: AffiliateV2FinishingContext = {
    job,
    attemptNumber: job.attempt_count,
    upstreamResultUrl: String(catatan.upstream_result_url ?? ''),
    upstreamJobId: String(catatan.upstream_job_id ?? ''),
    upstreamAccountId: String(catatan.upstream_account_id ?? ''),
    idempotencyKey,
  }
  const durasiTahapMs: Record<string, number> = {}
  const tMulai = now().getTime()

  async function tahap<T>(
    nama: string,
    classification: AffiliateV2FinishingClassification,
    jalan: () => Promise<T>,
  ): Promise<T> {
    const t0 = now().getTime()
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        jalan(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new AffiliateV2FinishingError(
                  'FINISHING_TIMEOUT',
                  `Tahap finishing ${nama} melewati batas waktu.`,
                  'finishing_timeout',
                ),
              ),
            config.stageTimeoutMs,
          )
          timeout.unref?.()
        }),
      ])
    } catch (error) {
      if (error instanceof AffiliateV2FinishingError) throw error
      throw new AffiliateV2FinishingError(
        `FINISHING_${nama.toUpperCase()}_GAGAL`,
        error instanceof Error ? error.message : `Tahap finishing ${nama} gagal.`,
        classification,
      )
    } finally {
      if (timeout) clearTimeout(timeout)
      durasiTahapMs[nama] = Math.max(0, now().getTime() - t0)
    }
  }

  try {
    if (!ctx.upstreamResultUrl) {
      throw new AffiliateV2FinishingError(
        'FINISHING_RAW_TIDAK_ADA',
        'Hasil mentah upstream tidak tercatat; tidak ada yang bisa di-finishing.',
        'finishing_raw_tidak_ada',
      )
    }
    let buffer = await tahap('unduh_raw', 'finishing_unduh_gagal', () =>
      options.adapter.unduhRaw(ctx),
    )
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new AffiliateV2FinishingError(
        'FINISHING_RAW_KOSONG',
        'Hasil mentah upstream kosong.',
        'finishing_file_tidak_valid',
      )
    }

    const watermarkMode = options.watermark ?? 'omni'
    let watermark: Record<string, unknown>
    let loudness: Record<string, unknown>
    if (watermarkMode === 'omni') {
      const bersih = await tahap(
        'watermark',
        'finishing_watermark_tidak_terverifikasi',
        () => options.adapter.bersihkanWatermark(buffer, ctx),
      )
      // Gerbang keras modul lama, tidak dilonggarkan: hanya exact
      // terverifikasi yang boleh menjadi file final. Seam/blur, sisa,
      // applied=false, dan tanpa bukti verifikasi semuanya gagal.
      if (!watermarkExactTerverifikasi(bersih)) {
        const sebab = !bersih.applied
          ? `pembersih gagal: ${String(bersih.reason || bersih.via).slice(0, 160)}`
          : bersih.via === 'seam-area'
            ? `hasil hanya blur pojok (seam-area), bukan exact: ${String(bersih.reason || '').slice(0, 160)}`
            : `exact belum terverifikasi bersih: ${String(bersih.reason || bersih.via).slice(0, 160)}`
        throw new AffiliateV2FinishingError(
          'FINISHING_WATERMARK_TIDAK_TERVERIFIKASI',
          sebab,
          'finishing_watermark_tidak_terverifikasi',
        )
      }
      buffer = bersih.buffer
      watermark = { mode: 'omni', via: bersih.via, terverifikasi: true }
      // Normalisasi loudness berjalan di dalam cleaner bersama
      // (normalisasiAudio) dengan filter yang sama seperti jalur lama.
      loudness = { diterapkan: true, filter: FILTER_NORMALISASI_AUDIO_AFFILIATE }
    } else {
      watermark = { mode: 'tanpa_watermark', via: 'none', terverifikasi: null }
      loudness = { diterapkan: false, alasan: 'model_tanpa_watermark_simpan_langsung' }
    }

    let labelAi: Record<string, unknown>
    if (options.aiLabelRequired) {
      if (!options.adapter.terapkanLabelAi) {
        throw new AffiliateV2FinishingError(
          'FINISHING_LABEL_AI_TIDAK_TERSEDIA',
          'Label AI diwajibkan tetapi adaptor label belum tersedia; file tidak diklaim berlabel.',
          'finishing_tahap_tidak_tersedia',
        )
      }
      buffer = await tahap('label_ai', 'finishing_tahap_tidak_tersedia', () =>
        options.adapter.terapkanLabelAi!(buffer, ctx),
      )
      labelAi = { status: 'diterapkan' }
    } else {
      // Gerbang kepatuhan label AI belum diputuskan user: dicatat apa
      // adanya, bukan dianggap tercakup disclosure #ad di caption.
      labelAi = { status: 'menunggu_gerbang_kepatuhan' }
    }

    let subtitle: Record<string, unknown>
    if (options.subtitleDipilih) {
      if (!options.adapter.bakarSubtitle) {
        throw new AffiliateV2FinishingError(
          'FINISHING_SUBTITLE_TIDAK_TERSEDIA',
          'Subtitle dipilih tetapi adaptor subtitle belum tersedia.',
          'finishing_tahap_tidak_tersedia',
        )
      }
      buffer = await tahap('subtitle', 'finishing_tahap_tidak_tersedia', () =>
        options.adapter.bakarSubtitle!(buffer, ctx),
      )
      subtitle = { status: 'terbakar' }
    } else {
      subtitle = { status: 'tidak_dipilih' }
    }

    // File final hanya dicatat bila benar-benar ada dan metadata
    // dasarnya terverifikasi: ukuran masuk akal + kontainer video.
    const mimeType = kontainerVideo(buffer)
    if (buffer.length < config.minFinalBytes || !mimeType) {
      throw new AffiliateV2FinishingError(
        'FINISHING_FILE_TIDAK_VALID',
        'File hasil finishing bukan video yang valid atau terlalu kecil.',
        'finishing_file_tidak_valid',
      )
    }
    const probe = options.adapter.probeFinal
      ? await tahap('probe', 'finishing_file_tidak_valid', () =>
          options.adapter.probeFinal!(buffer, ctx),
        )
      : {}

    const tersimpan = await tahap('simpan_final', 'finishing_simpan_gagal', () =>
      options.adapter.simpanFinal(buffer, ctx),
    )
    if (!tersimpan?.url || tersimpan.url === ctx.upstreamResultUrl) {
      // Raw upstream tidak pernah diserahkan sebagai file final.
      throw new AffiliateV2FinishingError(
        'FINISHING_SIMPAN_TIDAK_VALID',
        'Penyimpanan file final tidak mengembalikan URL final yang berbeda dari raw.',
        'finishing_simpan_gagal',
      )
    }

    const finalFile: Record<string, unknown> = {
      finishing_version: config.version,
      idempotency_key: idempotencyKey,
      attempt_number: job.attempt_count,
      storage: tersimpan.storage,
      key: tersimpan.key,
      bytes: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      mime_type: probe.mimeType ?? mimeType,
      duration_seconds: probe.durationSeconds ?? null,
      width: probe.width ?? null,
      height: probe.height ?? null,
      watermark,
      loudness,
      label_ai: labelAi,
      subtitle,
      durasi_tahap_ms: durasiTahapMs,
      durasi_finishing_ms: Math.max(0, now().getTime() - tMulai),
      selesai_at: now().toISOString(),
    }
    // Catat file final + masuk QA dalam satu transisi: tidak ada keadaan
    // file final tercatat tetapi job masih finishing yang bisa diproses
    // ulang menjadi file kedua.
    const sesudah = transitionAffiliateV2Job(
      userId,
      jobId,
      'qa',
      {
        final_file_url: tersimpan.url,
        final_file_key: tersimpan.key,
        final_file: finalFile,
        qa_report: {
          tahap: 'menunggu_qa',
          upstream_job_id: ctx.upstreamJobId,
          upstream_account_id: ctx.upstreamAccountId,
          finishing_version: config.version,
        },
        error_code: '',
        error_message: '',
      },
      database,
    )
    try {
      finishAffiliateV2Attempt(
        userId,
        jobId,
        { qa_classification: 'finishing_selesai_menunggu_qa' },
        database,
      )
    } catch {
      // Attempt sudah tertutup tahap generate; klasifikasi finishing
      // tetap tercatat di final_file_json.
    }
    return { job: sesudah, outcome: 'qa' }
  } catch (error) {
    const gagal =
      error instanceof AffiliateV2FinishingError
        ? error
        : new AffiliateV2FinishingError(
            'FINISHING_GAGAL',
            error instanceof Error ? error.message : 'Finishing gagal.',
            'finishing_simpan_gagal',
          )
    const tindakan = TINDAKAN_SARAN[gagal.classification]
    try {
      finishAffiliateV2Attempt(
        userId,
        jobId,
        { qa_classification: gagal.classification, retry_reason: gagal.code },
        database,
      )
    } catch {
      // Attempt belum lahir/tertutup: status berikutnya tetap dicatat.
    }
    // Retry terklasifikasi Paket 6: penangan worker boleh mengintersepsi
    // kegagalan ini menjadi retrying (tanpa refund, tanpa charge ulang).
    // Tanpa penangan atau keputusan terminal: perilaku Paket 4.
    if (options.tanganiKegagalan) {
      const keputusan = await options.tanganiKegagalan({
        userId,
        jobId,
        job: getAffiliateV2Job(userId, jobId, database) ?? job,
        classification: gagal.classification,
        suggestedAction: tindakan,
        code: gagal.code,
        message: gagal.message,
      })
      if (keputusan.aksi === 'retry') {
        const retrying = transitionAffiliateV2Job(
          userId,
          jobId,
          'retrying',
          {
            error_code: gagal.code,
            error_message: gagal.message,
            retry_target: keputusan.target,
            retry_not_before: keputusan.retryNotBefore,
            retry: keputusan.retry,
            qa_report: {
              tahap: 'finishing_gagal_retry',
              // Catatan raw upstream dipertahankan: ulang finishing
              // mengunduh raw yang sama tanpa generate ulang.
              upstream_job_id: ctx.upstreamJobId,
              upstream_account_id: ctx.upstreamAccountId,
              upstream_result_url: ctx.upstreamResultUrl,
              klasifikasi: gagal.classification,
              tindakan_saran: tindakan,
              finishing_version: config.version,
              durasi_tahap_ms: durasiTahapMs,
              durasi_finishing_ms: Math.max(0, now().getTime() - tMulai),
            },
          },
          database,
        )
        return {
          job: retrying,
          outcome: 'retrying',
          classification: gagal.classification,
          suggestedAction: tindakan,
        }
      }
    }
    // Terklasifikasi, tidak menggantung, saldo tidak ditahan: gagal
    // terminal + refund idempoten Paket 3.
    const terminal = transitionAffiliateV2Job(
      userId,
      jobId,
      'failed_terminal',
      {
        error_code: gagal.code,
        error_message: gagal.message,
        qa_report: {
          tahap: 'finishing_gagal',
          klasifikasi: gagal.classification,
          tindakan_saran: tindakan,
          finishing_version: config.version,
          durasi_tahap_ms: durasiTahapMs,
          durasi_finishing_ms: Math.max(0, now().getTime() - tMulai),
        },
      },
      database,
    )
    try {
      refundAffiliateV2Job(userId, jobId, { wallet: options.wallet, database })
    } catch (refundError) {
      log(
        `[affiliate-v2] refund finishing job ${jobId} tertunda: ${(refundError as Error)?.message || refundError}`,
      )
    }
    return {
      job: getAffiliateV2Job(userId, jobId, database) ?? terminal,
      outcome: 'failed_terminal',
      classification: gagal.classification,
      suggestedAction: tindakan,
    }
  }
}

/**
 * Ambil job `finishing` yang klaimnya kosong/basi (peninggalan restart
 * atau belum pernah diambil) untuk dipulihkan worker. Job dengan klaim
 * segar milik proses lain tidak dikembalikan.
 */
export function daftarFinishingAffiliateV2Tertunda(
  options: {
    database?: Database.Database
    config?: Partial<AffiliateV2FinishingConfig>
    now?: () => Date
    limit?: number
  } = {},
): { id: number; user_id: number }[] {
  const database = options.database ?? db
  const config: AffiliateV2FinishingConfig = {
    ...AFFILIATE_V2_FINISHING_CONFIG,
    ...options.config,
  }
  const now = options.now ?? (() => new Date())
  ensureAffiliateV2Schema(database)
  const cutoff = new Date(now().getTime() - config.claimLeaseMs)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19)
  return database
    .prepare(
      `SELECT id, user_id FROM affiliate_v2_job
        WHERE status = 'finishing'
          AND (finishing_started_at IS NULL OR finishing_started_at <= ?)
        ORDER BY updated_at, id
        LIMIT ?`,
    )
    .all(cutoff, options.limit ?? 10) as { id: number; user_id: number }[]
}

/**
 * Adaptor finishing bawaan dari modul bersama yang ada, TANPA mengubah
 * modul itu: watermark Omni persis jalur affiliate lama
 * (normalisasiAudio + bergerak + geminiKhusus), simpan lewat
 * mediaStorage. Unduh raw diserahkan pemanggil (jalur session pool
 * Paket berikutnya) karena URL raw upstream tidak boleh diunduh
 * sembarangan dari sini. Adaptor ini TIDAK disambungkan ke worker
 * produksi pada paket ini.
 */
export function buatAdaptorFinishingAffiliateV2(deps: {
  unduhRaw: (ctx: AffiliateV2FinishingContext) => Promise<Buffer>
}): AffiliateV2FinishingAdapter {
  return {
    unduhRaw: deps.unduhRaw,
    bersihkanWatermark: (buffer) =>
      cleanVideoWatermark(buffer, {
        normalisasiAudio: true,
        bergerak: true,
        geminiKhusus: true,
      }),
    simpanFinal: async (buffer) => {
      const stored = await storeMedia(buffer, {
        ext: 'mp4',
        mimeType: 'video/mp4',
        prefix: 'affiliate-v2-final',
      })
      return {
        url: stored.cdnUrl ?? `${DISK_FILE_BASE}/${stored.key}`,
        key: stored.key,
        storage: stored.storage,
      }
    },
  }
}
