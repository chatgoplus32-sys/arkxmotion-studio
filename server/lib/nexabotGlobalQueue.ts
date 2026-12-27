// Antrean global Nexabot: satu sumber kebenaran persisten di SQLite.
// Klaim memakai UPDATE bersyarat di dalam transaksi sehingga dua pekerja
// tidak pernah mendapat job yang sama.
import db from '../db.js'

export type QueueStatus =
  | 'QUEUED' | 'ASSIGNED' | 'SUBMITTING' | 'PROCESSING'
  | 'COMPLETED' | 'FAILED' | 'CANCELLED'

export interface GlobalJob {
  id: number
  userId: number
  provider: string
  model: string
  sessionId: string | null
  providerJobId: string
  queueStatus: QueueStatus
  creditsReserved: number
  creditsCharged: number
  resultUrl: string
  priority: number
  createdAt: number
  startedAt: number | null
  completedAt: number | null
  errorMessage: string
  idempotencyKey: string
  /** Permintaan generate asli member (prompt, media, opsi). */
  payload: unknown
  /** usage_id saldo yang direservasi saat dispatch (untuk refund/rekonsiliasi). */
  chargeUsageId: number | null
}

/** Batas per member (spec §6.8). */
export const MEMBER_MAX_QUEUED = 10
export const MEMBER_MAX_ACTIVE = 2

/** Batas menunggu di antrean sebelum job digagalkan (default tetap 30 menit). */
export const DEFAULT_QUEUE_MAX_WAIT_MINUTES = 30
export function queueMaxWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.NEXABOT_QUEUE_MAX_WAIT_MINUTES)
  return (Number.isFinite(n) && n > 0 ? n : DEFAULT_QUEUE_MAX_WAIT_MINUTES) * 60_000
}
/**
 * Batas payload JSON (~10 MB). Media 6 MB setelah base64 masih muat, tapi
 * payload raksasa tidak boleh membengkakkan SQLite atau memori worker.
 */
export const MAX_PAYLOAD_CHARS = 10_000_000

export class QueueLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QueueLimitError'
  }
}

/** Kolom yang boleh diubah lewat markState (selain queue_status). */
const PATCH_COLUMNS = {
  sessionId: 'session_id',
  providerJobId: 'provider_job_id',
  creditsReserved: 'credits_reserved',
  creditsCharged: 'credits_charged',
  resultUrl: 'result_url',
  errorMessage: 'error_message',
  startedAt: 'started_at',
  completedAt: 'completed_at',
  chargeUsageId: 'charge_usage_id',
} as const

const TERMINAL = new Set<QueueStatus>(['COMPLETED', 'FAILED', 'CANCELLED'])

function toJob(row: any): GlobalJob {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    provider: row.provider,
    model: row.model,
    sessionId: row.session_id ?? null,
    providerJobId: row.provider_job_id || '',
    queueStatus: row.queue_status,
    creditsReserved: Number(row.credits_reserved) || 0,
    creditsCharged: Number(row.credits_charged) || 0,
    resultUrl: row.result_url || '',
    priority: Number(row.priority) || 0,
    createdAt: Number(row.created_at),
    startedAt: row.started_at ?? null,
    completedAt: row.completed_at ?? null,
    errorMessage: row.error_message || '',
    idempotencyKey: row.idempotency_key,
    payload: row.payload_json ? (() => { try { return JSON.parse(row.payload_json) } catch { return null } })() : null,
    chargeUsageId: row.charge_usage_id ?? null,
  }
}

export function enqueue(input: {
  userId: number
  model: string
  priority?: number
  idempotencyKey: string
  payload?: unknown
  /** usage_id yang sudah dipotong halaman member; server tinggal me-reserve. */
  chargeUsageId?: number
}): { jobId: number; created: boolean } {
  const existing = db.prepare('SELECT id FROM nexabot_global_job WHERE idempotency_key = ?').get(input.idempotencyKey) as { id: number } | undefined
  if (existing) return { jobId: existing.id, created: false }

  // Batas per member dihitung saat enqueue (spec §6.8). Job yang sudah selesai
  // tidak dihitung; yang dihitung hanya QUEUED.
  const queued = (db.prepare(
    "SELECT COUNT(*) AS n FROM nexabot_global_job WHERE user_id = ? AND queue_status = 'QUEUED'",
  ).get(input.userId) as { n: number }).n
  if (queued >= MEMBER_MAX_QUEUED) {
    throw new QueueLimitError(`Batas ${MEMBER_MAX_QUEUED} job menunggu per member tercapai. Tunggu job lain selesai.`)
  }
  const payloadJson = input.payload === undefined ? '' : JSON.stringify(input.payload)
  if (payloadJson.length > MAX_PAYLOAD_CHARS) {
    throw new QueueLimitError(`Payload terlalu besar (${payloadJson.length} karakter, maks ${MAX_PAYLOAD_CHARS}). Kurangi ukuran media.`)
  }
  try {
    const info = db.prepare(
      `INSERT INTO nexabot_global_job (user_id, model, priority, created_at, idempotency_key, payload_json, charge_usage_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.userId, input.model, input.priority ?? 0, Date.now(), input.idempotencyKey,
      payloadJson, input.chargeUsageId ?? null,
    )
    return { jobId: Number(info.lastInsertRowid), created: true }
  } catch (e: any) {
    // Balapan dua enqueue dengan kunci sama: UNIQUE menang sekali.
    if (String(e?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const row = db.prepare('SELECT id FROM nexabot_global_job WHERE idempotency_key = ?').get(input.idempotencyKey) as { id: number }
      return { jobId: row.id, created: false }
    }
    throw e
  }
}

/** Ambil job QUEUED paling penting; atomik lewat UPDATE bersyarat. */
export function claimNext(): GlobalJob | null {
  const claim = db.transaction((): GlobalJob | null => {
    // FIFO: job tertua dilayani dulu (admin priority tetap di atas). Putaran
    // pertama adil: member dengan banyak job aktif dilewati supaya satu orang
    // tidak memonopoli keempat pool selama member lain mengantre. Putaran
    // kedua mengisi lane yang kosong: kalau tidak ada member lain yang bisa
    // dilayani, job tertua tetap diambil walau melewati cap aktif — lane
    // kosong tidak boleh idle sementara antrean berisi (selesai-ganti).
    const adil = db.prepare(
      `SELECT * FROM nexabot_global_job
       WHERE queue_status = 'QUEUED'
         AND user_id NOT IN (
           SELECT user_id FROM nexabot_global_job
           WHERE queue_status IN ('ASSIGNED', 'SUBMITTING', 'PROCESSING')
           GROUP BY user_id HAVING COUNT(*) >= ?
         )
       ORDER BY priority DESC, created_at ASC, id ASC
       LIMIT 1`,
    ).get(MEMBER_MAX_ACTIVE) as any
    const row = adil ?? db.prepare(
      `SELECT * FROM nexabot_global_job
       WHERE queue_status = 'QUEUED'
       ORDER BY priority DESC, created_at ASC, id ASC
       LIMIT 1`,
    ).get() as any
    if (!row) return null
    const info = db.prepare(
      `UPDATE nexabot_global_job SET queue_status = 'ASSIGNED', started_at = ?
       WHERE id = ? AND queue_status = 'QUEUED'`,
    ).run(Date.now(), row.id)
    if (info.changes !== 1) return null
    return toJob({ ...row, queue_status: 'ASSIGNED', started_at: Date.now() })
  })
  return claim()
}

export function markState(jobId: number, status: QueueStatus, patch: Partial<GlobalJob> = {}): void {
  const sets = ['queue_status = ?']
  const values: unknown[] = [status]
  for (const [key, column] of Object.entries(PATCH_COLUMNS)) {
    const value = (patch as any)[key]
    if (value === undefined) continue
    sets.push(`${column} = ?`)
    values.push(value)
  }
  if (TERMINAL.has(status) && (patch as any).completedAt === undefined) {
    sets.push('completed_at = ?')
    values.push(Date.now())
  }
  values.push(jobId)
  db.prepare(`UPDATE nexabot_global_job SET ${sets.join(', ')} WHERE id = ?`).run(...values)
}

/** Ubah kolom job tanpa menyentuh status antrean (dipakai reservasi wallet). */
export function updateJob(jobId: number, patch: Partial<GlobalJob>): void {
  const sets: string[] = []
  const values: unknown[] = []
  for (const [key, column] of Object.entries(PATCH_COLUMNS)) {
    const value = (patch as any)[key]
    if (value === undefined) continue
    sets.push(`${column} = ?`)
    values.push(value)
  }
  if (!sets.length) return
  values.push(jobId)
  db.prepare(`UPDATE nexabot_global_job SET ${sets.join(', ')} WHERE id = ?`).run(...values)
}

/** Batalkan hanya job milik user yang masih QUEUED. */
export function cancelQueued(jobId: number, userId: number): boolean {
  const info = db.prepare(
    `UPDATE nexabot_global_job SET queue_status = 'CANCELLED', completed_at = ?
     WHERE id = ? AND user_id = ? AND queue_status = 'QUEUED'`,
  ).run(Date.now(), jobId, userId)
  return info.changes > 0
}

export function listByUser(userId: number): GlobalJob[] {
  const rows = db.prepare(
    'SELECT * FROM nexabot_global_job WHERE user_id = ? ORDER BY created_at DESC, id DESC',
  ).all(userId) as any[]
  return rows.map(toJob)
}

export function getJob(jobId: number): GlobalJob | null {
  const row = db.prepare('SELECT * FROM nexabot_global_job WHERE id = ?').get(jobId) as any
  return row ? toJob(row) : null
}
