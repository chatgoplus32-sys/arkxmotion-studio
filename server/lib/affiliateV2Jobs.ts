// ─── Layanan campaign, batch, dan job Affiliate Automation V2 ────────────
// Fase 1 Paket 7: status job per video adalah mesin status eksplisit,
// status batch turunan penghitung job (bukan sumber kebenaran kedua), uang
// mengikuti model tagih di muka + refund idempoten tanpa menyentuh modul
// dompet bersama. Layanan ini hanya mencatat tautan charge dan kunci
// idempotensi refund; eksekusi refund di dompet adalah fase eksekusi
// generate, memakai kunci yang sama agar tidak dobel. Semua kueri
// berlingkup user_id. Skema dibuat malas di belakang gerbang flag Paket 1;
// selama flag mati tidak ada route yang memanggil layanan ini.
import type Database from 'better-sqlite3'
import db from '../db.js'
import type { AffiliateV2AngleCard, AffiliateV2AngleHistoryEntry } from '../../shared/affiliateV2AnglePlanner.js'
import type { AffiliateV2Platform } from '../../shared/affiliateV2TruthSheet.js'
import type { AffiliateV2Style } from '../../shared/affiliateV2Styles.js'
import type { AffiliateV2VisibleMode } from '../../shared/affiliateV2StyleCards.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'

export class AffiliateV2JobsError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

// ─── Mesin status job ──────────────────────────────────────────────────────
export const AFFILIATE_V2_JOB_STATUSES = [
  'planned',
  'script_validated',
  'queued',
  'generating',
  'finishing',
  'qa',
  'delivered',
  'retrying',
  'failed_terminal',
  'refunded',
  'cancelled',
] as const
export type AffiliateV2JobStatus = (typeof AFFILIATE_V2_JOB_STATUSES)[number]

/** Percobaan generate maksimal per video: 1 awal + 2 retry terklasifikasi. */
export const AFFILIATE_V2_JOB_MAX_ATTEMPTS = 3

const TRANSISI_SAH: Record<AffiliateV2JobStatus, AffiliateV2JobStatus[]> = {
  planned: ['script_validated', 'cancelled'],
  script_validated: ['queued', 'cancelled'],
  queued: ['generating', 'cancelled'],
  // Kegagalan upstream/finishing/QA berakhir retry terklasifikasi atau
  // gagal terminal; tidak ada status menggantung. Pembatalan hanya sebelum
  // generate dimulai, sesuai kebijakan blueprint.
  generating: ['finishing', 'retrying', 'failed_terminal'],
  finishing: ['qa', 'retrying', 'failed_terminal'],
  qa: ['delivered', 'retrying', 'failed_terminal'],
  delivered: [],
  // Paket 6: retry finishing/QA kembali ke tahap itu tanpa attempt baru;
  // retry generate kembali antre. Targetnya tercatat di retry_target.
  retrying: ['queued', 'finishing', 'qa', 'failed_terminal'],
  failed_terminal: ['refunded'],
  refunded: [],
  cancelled: [],
}

export function isLegalAffiliateV2JobTransition(
  from: AffiliateV2JobStatus,
  to: AffiliateV2JobStatus,
): boolean {
  return TRANSISI_SAH[from]?.includes(to) ?? false
}

const STATUS_TERMINAL: ReadonlySet<AffiliateV2JobStatus> = new Set([
  'delivered',
  'refunded',
  'cancelled',
])

export type AffiliateV2BatchStatus =
  | 'active'
  | 'completed'
  | 'partially_failed'
  | 'failed'
  | 'cancelled'

export interface AffiliateV2BatchCounters {
  total: number
  delivered: number
  failed: number
  completed: number
  cancelled: number
}

/** Status batch murni turunan penghitung job. */
export function deriveAffiliateV2BatchStatus(
  counters: AffiliateV2BatchCounters,
): AffiliateV2BatchStatus {
  if (counters.total === 0 || counters.completed < counters.total) return 'active'
  if (counters.delivered === counters.total) return 'completed'
  if (counters.delivered > 0) return 'partially_failed'
  if (counters.cancelled === counters.total) return 'cancelled'
  return 'failed'
}

// ─── Tipe baris dan masukan ────────────────────────────────────────────────
export interface AffiliateV2Campaign {
  id: number
  user_id: number
  name: string
  platform: AffiliateV2Platform
  style_key: AffiliateV2Style
  visible_mode: AffiliateV2VisibleMode
  character_source: 'ai_default' | 'face_photo'
  character_image_url: string
  face_photo_delete_at: string | null
  character_preview_url: string
  character_preview_status: 'belum' | 'menunggu_persetujuan' | 'disetujui' | 'ditolak'
  character_preview: Record<string, unknown>
  character_sheet: Record<string, unknown>
  character_approved_at: string | null
  status: 'draft' | 'active' | 'archived'
  created_at: string
  updated_at: string
}

export interface AffiliateV2CampaignInput {
  name?: string
  platform: AffiliateV2Platform
  style_key: AffiliateV2Style
  visible_mode: AffiliateV2VisibleMode
  character_source?: 'ai_default' | 'face_photo'
  character_image_url?: string
  /** Jadwal hapus foto wajah; angkanya keputusan retensi yang masih terbuka. */
  face_photo_delete_at?: string | null
  status?: 'draft' | 'active' | 'archived'
}

export interface AffiliateV2JobInput {
  angle: AffiliateV2AngleCard
  dialog?: string
  hook?: string
  cta?: string
  caption?: string
  hashtags?: string[]
  prompt_json?: unknown
  validator_report?: unknown
  /** Hanya planned atau script_validated; status lain lahir dari transisi. */
  initial_status?: 'planned' | 'script_validated'
  charge_usage_id?: number | null
}

export interface AffiliateV2BatchInput {
  campaign_id: number
  size: number
  seed: string
  submit_idempotency_key: string
  /** Potret versi: truth sheet, kartu gaya, bank CTA/momen, aturan klaim, skema prompt. */
  versions: Record<string, unknown>
  price_snapshot: Record<string, unknown>
  is_pilot?: boolean
  parent_batch_id?: number | null
  jobs: AffiliateV2JobInput[]
}

export interface AffiliateV2Job {
  id: number
  batch_id: number
  user_id: number
  video_index: number
  status: AffiliateV2JobStatus
  angle: AffiliateV2AngleCard
  dialog: string
  hook: string
  cta: string
  caption: string
  hashtags: string[]
  prompt_json: unknown
  validator_report: unknown
  attempt_count: number
  charge_usage_id: number | null
  charge_amount: number
  charge_idempotency_key: string | null
  refund_amount: number
  refund_idempotency_key: string | null
  refunded_at: string | null
  result_url: string
  /** File final hasil finishing yang diperiksa QA; kosong sebelum finishing lolos. */
  final_file_url: string
  final_file_key: string
  final_file: Record<string, unknown>
  finishing_idempotency_key: string | null
  finishing_started_at: string | null
  qa_idempotency_key: string | null
  qa_started_at: string | null
  qa_report: unknown
  finishing_retry_count: number
  qa_retry_count: number
  tail_mute_count: number
  retry_target: 'queued' | 'finishing' | 'qa' | null
  retry_not_before: string | null
  retry: Record<string, unknown>
  error_code: string
  error_message: string
  created_at: string
  updated_at: string
}

export interface AffiliateV2Batch {
  id: number
  user_id: number
  campaign_id: number
  size: number
  seed: string
  status: AffiliateV2BatchStatus
  submit_idempotency_key: string
  versions: Record<string, unknown>
  price_snapshot: Record<string, unknown>
  delivered_count: number
  failed_count: number
  completed_count: number
  is_pilot: boolean
  parent_batch_id: number | null
  pilot_batch_id: number | null
  pilot_state:
    | 'tidak_ada'
    | 'menunggu_pilot'
    | 'pilot_lolos'
    | 'pilot_gagal_menunggu_keputusan'
    | 'dilanjutkan_user'
    | 'dibatalkan_user'
  pilot_decision_at: string | null
  created_at: string
  updated_at: string
  finished_at: string | null
}

export interface AffiliateV2Attempt {
  id: number
  job_id: number
  user_id: number
  attempt_number: number
  upstream_job_id: string
  upstream_account_id: string
  qa_classification: string
  retry_reason: string
  metrics: Record<string, unknown>
  started_at: string | null
  finished_at: string | null
  created_at: string
  updated_at: string
}

interface JobRow {
  id: number
  batch_id: number
  user_id: number
  video_index: number
  status: AffiliateV2JobStatus
  angle_json: string
  dialog: string
  hook: string
  cta: string
  caption: string
  hashtags_json: string
  prompt_json: string
  validator_report_json: string
  attempt_count: number
  charge_usage_id: number | null
  charge_amount: number
  charge_idempotency_key: string | null
  refund_amount: number
  refund_idempotency_key: string | null
  refunded_at: string | null
  result_url: string
  final_file_url: string
  final_file_key: string
  final_file_json: string
  finishing_idempotency_key: string | null
  finishing_started_at: string | null
  qa_idempotency_key: string | null
  qa_started_at: string | null
  qa_report_json: string
  finishing_retry_count: number
  qa_retry_count: number
  tail_mute_count: number
  retry_target: 'queued' | 'finishing' | 'qa' | null
  retry_not_before: string | null
  retry_json: string
  error_code: string
  error_message: string
  created_at: string
  updated_at: string
}

interface BatchRow extends Omit<AffiliateV2Batch, 'versions' | 'price_snapshot' | 'is_pilot'> {
  versions_json: string
  price_snapshot_json: string
  is_pilot: number
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function toJob(row: JobRow): AffiliateV2Job {
  return {
    id: row.id,
    batch_id: row.batch_id,
    user_id: row.user_id,
    video_index: row.video_index,
    status: row.status,
    angle: parseJson(row.angle_json, {} as AffiliateV2AngleCard),
    dialog: row.dialog,
    hook: row.hook,
    cta: row.cta,
    caption: row.caption,
    hashtags: parseJson<string[]>(row.hashtags_json, []),
    prompt_json: parseJson(row.prompt_json, {}),
    validator_report: parseJson(row.validator_report_json, {}),
    attempt_count: row.attempt_count,
    charge_usage_id: row.charge_usage_id,
    charge_amount: row.charge_amount ?? 0,
    charge_idempotency_key: row.charge_idempotency_key ?? null,
    refund_amount: row.refund_amount ?? 0,
    refund_idempotency_key: row.refund_idempotency_key,
    refunded_at: row.refunded_at,
    result_url: row.result_url,
    final_file_url: row.final_file_url ?? '',
    final_file_key: row.final_file_key ?? '',
    final_file: parseJson(row.final_file_json ?? '{}', {}),
    finishing_idempotency_key: row.finishing_idempotency_key ?? null,
    finishing_started_at: row.finishing_started_at ?? null,
    qa_idempotency_key: row.qa_idempotency_key ?? null,
    qa_started_at: row.qa_started_at ?? null,
    qa_report: parseJson(row.qa_report_json, {}),
    finishing_retry_count: row.finishing_retry_count ?? 0,
    qa_retry_count: row.qa_retry_count ?? 0,
    tail_mute_count: row.tail_mute_count ?? 0,
    retry_target: row.retry_target ?? null,
    retry_not_before: row.retry_not_before ?? null,
    retry: parseJson(row.retry_json ?? '{}', {}),
    error_code: row.error_code,
    error_message: row.error_message,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

interface CampaignRow extends Omit<
  AffiliateV2Campaign,
  'character_preview' | 'character_sheet'
> {
  character_preview_json: string
  character_sheet_json: string
}

function toCampaign(row: CampaignRow): AffiliateV2Campaign {
  const { character_preview_json, character_sheet_json, ...rest } = row
  return {
    ...rest,
    character_preview_url: row.character_preview_url ?? '',
    character_preview_status: row.character_preview_status ?? 'belum',
    character_preview: parseJson(character_preview_json ?? '{}', {}),
    character_sheet: parseJson(character_sheet_json ?? '{}', {}),
    character_approved_at: row.character_approved_at ?? null,
  }
}

function toBatch(row: BatchRow): AffiliateV2Batch {
  const { versions_json, price_snapshot_json, is_pilot, ...rest } = row
  return {
    ...rest,
    versions: parseJson(versions_json, {}),
    price_snapshot: parseJson(price_snapshot_json, {}),
    is_pilot: is_pilot === 1,
  }
}

function jobRow(
  database: Database.Database,
  userId: number,
  jobId: number,
): JobRow | undefined {
  return database
    .prepare('SELECT * FROM affiliate_v2_job WHERE id = ? AND user_id = ?')
    .get(jobId, userId) as JobRow | undefined
}

function batchRow(
  database: Database.Database,
  userId: number,
  batchId: number,
): BatchRow | undefined {
  return database
    .prepare('SELECT * FROM affiliate_v2_batch WHERE id = ? AND user_id = ?')
    .get(batchId, userId) as BatchRow | undefined
}

/**
 * Hitung ulang penghitung dan status turunan batch dari job-nya. Dipanggil
 * di dalam transaksi yang sama dengan setiap perubahan status job, jadi
 * penghitung tidak pernah menyimpang dari baris job.
 */
function refreshBatchCounters(database: Database.Database, batchId: number): void {
  const rows = database
    .prepare('SELECT status, COUNT(*) AS n FROM affiliate_v2_job WHERE batch_id = ? GROUP BY status')
    .all(batchId) as { status: AffiliateV2JobStatus; n: number }[]
  const counters: AffiliateV2BatchCounters = {
    total: 0,
    delivered: 0,
    failed: 0,
    completed: 0,
    cancelled: 0,
  }
  for (const row of rows) {
    counters.total += row.n
    if (row.status === 'delivered') counters.delivered += row.n
    if (row.status === 'failed_terminal' || row.status === 'refunded') counters.failed += row.n
    if (row.status === 'cancelled') counters.cancelled += row.n
    if (STATUS_TERMINAL.has(row.status)) counters.completed += row.n
  }
  const status = deriveAffiliateV2BatchStatus(counters)
  database
    .prepare(
      `UPDATE affiliate_v2_batch
         SET delivered_count = ?, failed_count = ?, completed_count = ?,
             status = ?,
             finished_at = CASE WHEN ? = 'active' THEN NULL
                                ELSE COALESCE(finished_at, CURRENT_TIMESTAMP) END,
             updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .run(counters.delivered, counters.failed, counters.completed, status, status, batchId)
}

// ─── Campaign ──────────────────────────────────────────────────────────────
export function createAffiliateV2Campaign(
  userId: number,
  input: AffiliateV2CampaignInput,
  database: Database.Database = db,
): AffiliateV2Campaign {
  ensureAffiliateV2Schema(database)
  const info = database
    .prepare(
      `INSERT INTO affiliate_v2_campaign
         (user_id, name, platform, style_key, visible_mode, character_source,
          character_image_url, face_photo_delete_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      input.name ?? '',
      input.platform,
      input.style_key,
      input.visible_mode,
      input.character_source ?? 'ai_default',
      input.character_image_url ?? '',
      input.face_photo_delete_at ?? null,
      input.status ?? 'draft',
    )
  return getAffiliateV2Campaign(userId, Number(info.lastInsertRowid), database)!
}

export function getAffiliateV2Campaign(
  userId: number,
  campaignId: number,
  database: Database.Database = db,
): AffiliateV2Campaign | null {
  ensureAffiliateV2Schema(database)
  const row = database
    .prepare('SELECT * FROM affiliate_v2_campaign WHERE id = ? AND user_id = ?')
    .get(campaignId, userId) as CampaignRow | undefined
  return row ? toCampaign(row) : null
}

// ─── Batch dan job ─────────────────────────────────────────────────────────
export interface AffiliateV2BatchCreateResult {
  batch: AffiliateV2Batch
  jobs: AffiliateV2Job[]
  /** false bila kunci idempotensi submit sudah pernah dipakai user ini. */
  created: boolean
}

export function createAffiliateV2Batch(
  userId: number,
  input: AffiliateV2BatchInput,
  database: Database.Database = db,
): AffiliateV2BatchCreateResult {
  ensureAffiliateV2Schema(database)
  const isPilot = input.is_pilot === true
  if (isPilot ? input.size !== 1 : ![5, 10, 15].includes(input.size)) {
    throw new AffiliateV2JobsError(
      400,
      'BATCH_SIZE_INVALID',
      isPilot ? 'Batch pilot berisi tepat satu video.' : 'Ukuran batch harus 5, 10, atau 15.',
    )
  }
  if (!input.submit_idempotency_key.trim()) {
    throw new AffiliateV2JobsError(
      400,
      'SUBMIT_KEY_REQUIRED',
      'Kunci idempotensi submit wajib diisi.',
    )
  }
  if (input.jobs.length !== input.size) {
    throw new AffiliateV2JobsError(
      400,
      'BATCH_JOBS_MISMATCH',
      `Jumlah job (${input.jobs.length}) harus sama dengan ukuran batch (${input.size}).`,
    )
  }
  if (!getAffiliateV2Campaign(userId, input.campaign_id, database)) {
    throw new AffiliateV2JobsError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign tidak ditemukan.')
  }

  // Klik ganda dengan kunci yang sama menghasilkan batch yang sama.
  const existing = database
    .prepare(
      'SELECT * FROM affiliate_v2_batch WHERE user_id = ? AND submit_idempotency_key = ?',
    )
    .get(userId, input.submit_idempotency_key) as BatchRow | undefined
  if (existing) {
    return {
      batch: toBatch(existing),
      jobs: listAffiliateV2Jobs(userId, existing.id, database),
      created: false,
    }
  }

  const buat = database.transaction((): number => {
    const info = database
      .prepare(
        `INSERT INTO affiliate_v2_batch
           (user_id, campaign_id, size, seed, submit_idempotency_key,
            versions_json, price_snapshot_json, is_pilot, parent_batch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        userId,
        input.campaign_id,
        input.size,
        String(input.seed),
        input.submit_idempotency_key,
        JSON.stringify(input.versions ?? {}),
        JSON.stringify(input.price_snapshot ?? {}),
        isPilot ? 1 : 0,
        input.parent_batch_id ?? null,
      )
    const batchId = Number(info.lastInsertRowid)
    const insertJob = database.prepare(
      `INSERT INTO affiliate_v2_job
         (batch_id, user_id, video_index, status, angle_json, dialog, hook,
          cta, caption, hashtags_json, prompt_json, validator_report_json,
          charge_usage_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    input.jobs.forEach((job, index) => {
      insertJob.run(
        batchId,
        userId,
        job.angle?.index ?? index,
        job.initial_status ?? 'planned',
        JSON.stringify(job.angle ?? {}),
        job.dialog ?? '',
        job.hook ?? '',
        job.cta ?? '',
        job.caption ?? '',
        JSON.stringify(job.hashtags ?? []),
        JSON.stringify(job.prompt_json ?? {}),
        JSON.stringify(job.validator_report ?? {}),
        job.charge_usage_id ?? null,
      )
    })
    refreshBatchCounters(database, batchId)
    return batchId
  })

  let batchId: number
  try {
    batchId = buat()
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (
      message.includes('idx_affiliate_v2_batch_one_active') ||
      message.includes('UNIQUE constraint failed: affiliate_v2_batch.campaign_id')
    ) {
      throw new AffiliateV2JobsError(
        409,
        'BATCH_AKTIF_SUDAH_ADA',
        'Campaign ini masih punya batch aktif. Tunggu selesai atau batalkan dulu.',
      )
    }
    if (message.includes('UNIQUE constraint failed: affiliate_v2_batch.user_id')) {
      // Balapan submit ganda: kunci yang sama sudah masuk lebih dulu.
      const winner = database
        .prepare(
          'SELECT * FROM affiliate_v2_batch WHERE user_id = ? AND submit_idempotency_key = ?',
        )
        .get(userId, input.submit_idempotency_key) as BatchRow
      return {
        batch: toBatch(winner),
        jobs: listAffiliateV2Jobs(userId, winner.id, database),
        created: false,
      }
    }
    throw error
  }
  return {
    batch: toBatch(batchRow(database, userId, batchId)!),
    jobs: listAffiliateV2Jobs(userId, batchId, database),
    created: true,
  }
}

export function getAffiliateV2Batch(
  userId: number,
  batchId: number,
  database: Database.Database = db,
): AffiliateV2Batch | null {
  ensureAffiliateV2Schema(database)
  const row = batchRow(database, userId, batchId)
  return row ? toBatch(row) : null
}

export function listAffiliateV2Jobs(
  userId: number,
  batchId: number,
  database: Database.Database = db,
): AffiliateV2Job[] {
  ensureAffiliateV2Schema(database)
  const rows = database
    .prepare(
      'SELECT * FROM affiliate_v2_job WHERE batch_id = ? AND user_id = ? ORDER BY video_index',
    )
    .all(batchId, userId) as JobRow[]
  return rows.map(toJob)
}

export function getAffiliateV2Job(
  userId: number,
  jobId: number,
  database: Database.Database = db,
): AffiliateV2Job | null {
  ensureAffiliateV2Schema(database)
  const row = jobRow(database, userId, jobId)
  return row ? toJob(row) : null
}

// ─── Transisi status dan percobaan ─────────────────────────────────────────
export interface AffiliateV2JobTransitionPatch {
  result_url?: string
  final_file_url?: string
  final_file_key?: string
  final_file?: Record<string, unknown>
  qa_report?: unknown
  error_code?: string
  error_message?: string
  charge_usage_id?: number
  charge_amount?: number
  charge_idempotency_key?: string
  /** Id upstream untuk baris attempt yang lahir saat masuk generating. */
  upstream_job_id?: string
  upstream_account_id?: string
  /** Target retry Paket 6; queued = generate ulang (membakar attempt). */
  retry_target?: 'queued' | 'finishing' | 'qa' | null
  retry_not_before?: string | null
  retry?: Record<string, unknown>
}

export function transitionAffiliateV2Job(
  userId: number,
  jobId: number,
  to: AffiliateV2JobStatus,
  patch: AffiliateV2JobTransitionPatch = {},
  database: Database.Database = db,
): AffiliateV2Job {
  ensureAffiliateV2Schema(database)
  const row = jobRow(database, userId, jobId)
  if (!row) {
    throw new AffiliateV2JobsError(404, 'JOB_NOT_FOUND', 'Job tidak ditemukan.')
  }
  if (to === 'refunded') {
    // Refund hanya lewat pencatatan idempoten berkunci, tidak pernah
    // transisi status polos, agar tidak ada refund tanpa kunci.
    throw new AffiliateV2JobsError(
      409,
      'REFUND_HARUS_IDEMPOTEN',
      'Refund dicatat lewat recordAffiliateV2JobRefund dengan kunci idempotensi.',
    )
  }
  if (!isLegalAffiliateV2JobTransition(row.status, to)) {
    throw new AffiliateV2JobsError(
      409,
      'TRANSISI_TIDAK_SAH',
      `Job berstatus ${row.status} tidak bisa pindah ke ${to}.`,
    )
  }
  if (to === 'delivered' && !(patch.result_url ?? row.result_url)) {
    throw new AffiliateV2JobsError(
      400,
      'RESULT_URL_REQUIRED',
      'Job hanya bisa terkirim bila file final yang lolos QA tercatat.',
    )
  }
  // Urutan finishing SEBELUM QA dikunci (Fase 2 Paket 4, prinsip
  // terkunci 11): masuk QA wajib membawa file final hasil finishing,
  // dan file terkirim harus file final yang sama persis — tidak ada
  // transformasi/penggantian file sesudah QA tanpa QA ulang.
  if (to === 'qa' && !(patch.final_file_url ?? row.final_file_url)) {
    throw new AffiliateV2JobsError(
      400,
      'FINAL_FILE_REQUIRED',
      'Job hanya bisa masuk QA bila file final hasil finishing tercatat.',
    )
  }
  if (
    to === 'delivered' &&
    row.final_file_url &&
    (patch.result_url ?? row.result_url) !== row.final_file_url
  ) {
    throw new AffiliateV2JobsError(
      409,
      'FILE_FINAL_BERUBAH_SESUDAH_QA',
      'File terkirim harus file final yang sama dengan yang diperiksa QA.',
    )
  }
  if (patch.final_file_url && to !== 'qa') {
    throw new AffiliateV2JobsError(
      409,
      'FINAL_FILE_HANYA_SAAT_QA',
      'File final hanya dicatat pada transisi finishing ke QA.',
    )
  }
  // Retry finishing/QA/bisukan ekor (target finishing/qa) tidak membakar
  // attempt generate, jadi tetap sah pada attempt terakhir. Retry generate
  // (target queued atau tanpa target, perilaku lama) ditolak bila habis.
  if (
    to === 'retrying' &&
    patch.retry_target !== 'finishing' &&
    patch.retry_target !== 'qa' &&
    row.attempt_count >= AFFILIATE_V2_JOB_MAX_ATTEMPTS
  ) {
    throw new AffiliateV2JobsError(
      409,
      'PERCOBAAN_HABIS',
      'Percobaan generate sudah habis; job harus gagal terminal dan refund.',
    )
  }
  if (to === 'generating' && row.attempt_count >= AFFILIATE_V2_JOB_MAX_ATTEMPTS) {
    throw new AffiliateV2JobsError(
      409,
      'PERCOBAAN_HABIS',
      'Percobaan generate sudah habis; job tidak bisa generate lagi.',
    )
  }

  const jalan = database.transaction(() => {
    if (to === 'generating') {
      // Satu baris attempt per percobaan, lahir bersamaan dengan transisi
      // agar attempt_count dan tabel attempt tidak pernah menyimpang.
      database
        .prepare(
          `INSERT INTO affiliate_v2_attempt
             (job_id, user_id, attempt_number, upstream_job_id,
              upstream_account_id, started_at)
           VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        )
        .run(
          jobId,
          userId,
          row.attempt_count + 1,
          patch.upstream_job_id ?? '',
          patch.upstream_account_id ?? '',
        )
    }
    database
      .prepare(
        `UPDATE affiliate_v2_job
           SET status = ?,
               attempt_count = attempt_count + ?,
               result_url = COALESCE(?, result_url),
               final_file_url = CASE WHEN ? = 'generating' THEN ''
                                     ELSE COALESCE(?, final_file_url) END,
               final_file_key = CASE WHEN ? = 'generating' THEN ''
                                     ELSE COALESCE(?, final_file_key) END,
               final_file_json = CASE WHEN ? = 'generating' THEN '{}'
                                      ELSE COALESCE(?, final_file_json) END,
               finishing_idempotency_key = CASE WHEN ? = 'generating' THEN NULL
                                                ELSE finishing_idempotency_key END,
               finishing_started_at = CASE WHEN ? = 'generating' THEN NULL
                                           WHEN ? = 'retrying' AND ? = 'finishing' THEN NULL
                                           ELSE finishing_started_at END,
               qa_idempotency_key = CASE WHEN ? = 'generating' THEN NULL
                                         ELSE qa_idempotency_key END,
               qa_started_at = CASE WHEN ? = 'generating' THEN NULL
                                    WHEN (? = 'retrying' AND ? = 'qa') OR ? = 'qa' THEN NULL
                                    ELSE qa_started_at END,
               qa_report_json = COALESCE(?, qa_report_json),
               error_code = COALESCE(?, error_code),
               error_message = COALESCE(?, error_message),
               charge_usage_id = COALESCE(?, charge_usage_id),
               charge_amount = COALESCE(?, charge_amount),
               charge_idempotency_key = COALESCE(?, charge_idempotency_key),
               finishing_retry_count = CASE WHEN ? = 'generating' THEN 0
                                            ELSE finishing_retry_count END,
               qa_retry_count = CASE WHEN ? = 'generating' THEN 0
                                     ELSE qa_retry_count END,
               tail_mute_count = CASE WHEN ? = 'generating' THEN 0
                                      ELSE tail_mute_count END,
               retry_target = CASE WHEN ? = 'retrying' THEN ?
                                   WHEN ? IN ('generating','delivered','failed_terminal','cancelled') THEN NULL
                                   ELSE retry_target END,
               retry_not_before = CASE WHEN ? = 'retrying' THEN ?
                                       WHEN ? IN ('generating','delivered','failed_terminal','cancelled') THEN NULL
                                       ELSE retry_not_before END,
               retry_json = COALESCE(?, retry_json),
               updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ?`,
      )
      .run(
        to,
        to === 'generating' ? 1 : 0,
        patch.result_url ?? null,
        to,
        patch.final_file_url ?? null,
        to,
        patch.final_file_key ?? null,
        to,
        patch.final_file === undefined ? null : JSON.stringify(patch.final_file),
        to,
        to,
        to,
        patch.retry_target ?? null,
        to,
        to,
        to,
        patch.retry_target ?? null,
        to,
        patch.qa_report === undefined ? null : JSON.stringify(patch.qa_report),
        patch.error_code ?? null,
        patch.error_message ?? null,
        patch.charge_usage_id ?? null,
        patch.charge_amount ?? null,
        patch.charge_idempotency_key ?? null,
        to,
        to,
        to,
        to,
        patch.retry_target ?? null,
        to,
        to,
        patch.retry_not_before ?? null,
        to,
        patch.retry === undefined ? null : JSON.stringify(patch.retry),
        jobId,
        userId,
      )
    refreshBatchCounters(database, row.batch_id)
  })
  jalan()
  return toJob(jobRow(database, userId, jobId)!)
}

export interface AffiliateV2AttemptFinish {
  qa_classification?: string
  retry_reason?: string
  upstream_job_id?: string
  upstream_account_id?: string
  /** Target retry Paket 6; queued = generate ulang (membakar attempt). */
  retry_target?: 'queued' | 'finishing' | 'qa' | null
  retry_not_before?: string | null
  retry?: Record<string, unknown>
}

/** Tutup baris attempt terakhir dengan klasifikasi QA dan alasan retry. */
export function finishAffiliateV2Attempt(
  userId: number,
  jobId: number,
  finish: AffiliateV2AttemptFinish = {},
  database: Database.Database = db,
): AffiliateV2Attempt {
  ensureAffiliateV2Schema(database)
  const row = jobRow(database, userId, jobId)
  if (!row) {
    throw new AffiliateV2JobsError(404, 'JOB_NOT_FOUND', 'Job tidak ditemukan.')
  }
  const attempt = database
    .prepare(
      `SELECT * FROM affiliate_v2_attempt
        WHERE job_id = ? AND user_id = ?
        ORDER BY attempt_number DESC LIMIT 1`,
    )
    .get(jobId, userId) as AffiliateV2Attempt | undefined
  if (!attempt) {
    throw new AffiliateV2JobsError(
      409,
      'ATTEMPT_NOT_FOUND',
      'Job ini belum punya percobaan generate.',
    )
  }
  database
    .prepare(
      `UPDATE affiliate_v2_attempt
         SET qa_classification = COALESCE(?, qa_classification),
             retry_reason = COALESCE(?, retry_reason),
             upstream_job_id = COALESCE(NULLIF(?, ''), upstream_job_id),
             upstream_account_id = COALESCE(NULLIF(?, ''), upstream_account_id),
             finished_at = COALESCE(finished_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .run(
      finish.qa_classification ?? null,
      finish.retry_reason ?? null,
      finish.upstream_job_id ?? '',
      finish.upstream_account_id ?? '',
      attempt.id,
    )
  const segar = database
    .prepare('SELECT * FROM affiliate_v2_attempt WHERE id = ?')
    .get(attempt.id) as AffiliateV2Attempt & { metrics_json?: string }
  return { ...segar, metrics: parseJson(segar.metrics_json ?? '{}', {}) }
}

export function listAffiliateV2Attempts(
  userId: number,
  jobId: number,
  database: Database.Database = db,
): AffiliateV2Attempt[] {
  ensureAffiliateV2Schema(database)
  const rows = database
    .prepare(
      `SELECT * FROM affiliate_v2_attempt
        WHERE job_id = ? AND user_id = ? ORDER BY attempt_number`,
    )
    .all(jobId, userId) as (AffiliateV2Attempt & { metrics_json?: string })[]
  return rows.map((row) => ({ ...row, metrics: parseJson(row.metrics_json ?? '{}', {}) }))
}

// ─── Tautan uang idempoten ─────────────────────────────────────────────────
/** Tautkan tagihan di muka; menautkan ulang id yang sama adalah no-op. */
export function linkAffiliateV2JobCharge(
  userId: number,
  jobId: number,
  chargeUsageId: number,
  database: Database.Database = db,
): AffiliateV2Job {
  ensureAffiliateV2Schema(database)
  const row = jobRow(database, userId, jobId)
  if (!row) {
    throw new AffiliateV2JobsError(404, 'JOB_NOT_FOUND', 'Job tidak ditemukan.')
  }
  if (row.charge_usage_id !== null && row.charge_usage_id !== chargeUsageId) {
    throw new AffiliateV2JobsError(
      409,
      'CHARGE_SUDAH_TERTAUT',
      'Job ini sudah tertaut ke tagihan lain.',
    )
  }
  database
    .prepare(
      `UPDATE affiliate_v2_job
         SET charge_usage_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    )
    .run(chargeUsageId, jobId, userId)
  return toJob(jobRow(database, userId, jobId)!)
}

export interface AffiliateV2RefundResult {
  job: AffiliateV2Job
  /** false bila refund dengan kunci yang sama sudah tercatat sebelumnya. */
  recorded: boolean
}

/**
 * Catat refund terminal secara idempoten. Kunci yang sama dijalankan dua
 * kali menghasilkan tepat satu catatan refund; kunci berbeda sesudah refund
 * tercatat ditolak. Eksekusi uangnya di dompet memakai kunci yang sama.
 */
export function recordAffiliateV2JobRefund(
  userId: number,
  jobId: number,
  refundIdempotencyKey: string,
  database: Database.Database = db,
  refundAmount = 0,
): AffiliateV2RefundResult {
  ensureAffiliateV2Schema(database)
  if (!refundIdempotencyKey.trim()) {
    throw new AffiliateV2JobsError(
      400,
      'REFUND_KEY_REQUIRED',
      'Kunci idempotensi refund wajib diisi.',
    )
  }
  const row = jobRow(database, userId, jobId)
  if (!row) {
    throw new AffiliateV2JobsError(404, 'JOB_NOT_FOUND', 'Job tidak ditemukan.')
  }
  if (row.status === 'refunded') {
    if (row.refund_idempotency_key === refundIdempotencyKey) {
      return { job: toJob(row), recorded: false }
    }
    throw new AffiliateV2JobsError(
      409,
      'REFUND_SUDAH_TERCATAT',
      'Job ini sudah refund dengan kunci lain.',
    )
  }
  if (row.status !== 'failed_terminal') {
    throw new AffiliateV2JobsError(
      409,
      'REFUND_TIDAK_SAH',
      `Job berstatus ${row.status} tidak bisa refund; hanya gagal terminal yang refund.`,
    )
  }
  const jalan = database.transaction(() => {
    database
      .prepare(
        `UPDATE affiliate_v2_job
           SET status = 'refunded', refund_idempotency_key = ?,
               refund_amount = ?,
               refunded_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND status = 'failed_terminal'`,
      )
      .run(refundIdempotencyKey, refundAmount, jobId, userId)
    refreshBatchCounters(database, row.batch_id)
  })
  try {
    jalan()
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('UNIQUE constraint failed: affiliate_v2_job.refund_idempotency_key')) {
      throw new AffiliateV2JobsError(
        409,
        'REFUND_KEY_DIPAKAI',
        'Kunci refund ini sudah dipakai job lain.',
      )
    }
    throw error
  }
  return { job: toJob(jobRow(database, userId, jobId)!), recorded: true }
}

// ─── Riwayat angle untuk perencana Paket 5 ─────────────────────────────────
export interface AffiliateV2AngleHistoryQuery {
  campaign_id: number
  /** Nama produk truth sheet; campaign lain produk sama ikut dihitung. */
  product_name?: string
  exclude_batch_id?: number
}

/**
 * Angle yang sudah dipakai campaign sebelumnya untuk produk yang sama,
 * dalam bentuk masukan riwayat perencana Paket 5. Tanpa nama produk,
 * riwayat dibatasi campaign yang sama.
 */
export function getAffiliateV2AngleHistory(
  userId: number,
  query: AffiliateV2AngleHistoryQuery,
  database: Database.Database = db,
): AffiliateV2AngleHistoryEntry[] {
  ensureAffiliateV2Schema(database)
  const rows = database
    .prepare(
      `SELECT j.angle_json AS angle_json
         FROM affiliate_v2_job j
         JOIN affiliate_v2_batch b ON b.id = j.batch_id
        WHERE j.user_id = ?
          AND (? IS NULL OR b.id != ?)
          AND (
            b.campaign_id = ?
            OR (
              ? != '' AND EXISTS (
                SELECT 1 FROM affiliate_v2_product_truth t
                 WHERE t.campaign_id = b.campaign_id
                   AND t.user_id = j.user_id
                   AND lower(trim(t.product_name)) = lower(trim(?))
              )
            )
          )
        ORDER BY j.id`,
    )
    .all(
      userId,
      query.exclude_batch_id ?? null,
      query.exclude_batch_id ?? null,
      query.campaign_id,
      query.product_name ?? '',
      query.product_name ?? '',
    ) as { angle_json: string }[]
  const history: AffiliateV2AngleHistoryEntry[] = []
  for (const row of rows) {
    const angle = parseJson<Partial<AffiliateV2AngleCard>>(row.angle_json, {})
    if (angle.hook_type && angle.pain_point && angle.background) {
      history.push({
        hook_type: angle.hook_type,
        pain_point: angle.pain_point,
        background: angle.background,
      })
    }
  }
  return history
}
