// ─── Sweeper tiket charge ARKX SV labs/RunningHub yang macet (P1-1 audit animasi) ───
// Potongan saldo ARKX SV labs/RH terjadi di browser SEBELUM submit; refund hanya jalan
// di blok `catch` halaman / poll. Kalau tab ditutup atau crash di antara potong
// dan submit, atau saat polling, tidak ada yang mengembalikan — `rhPendingCharges`
// hanya Map di memori dan ARKX SV labs tidak terdaftar di `pendingCharges` sama sekali.
//
// Sweeper ini menutup celah itu dari sisi server, memakai jejak yang SUDAH ada:
// `provider_charge_ticket` mencatat `last_job_id` untuk tiap usage (`noteChargeTicketJob`),
// jadi tiket yang sudah dipakai untuk membuat job tapi usagenya masih `used`
// setelah 24 jam bisa diperiksa status upstream-nya.
//
// Aturan refund — sengaja konservatif, jangan pernah refund buta:
//   - Hanya tiket 1-job (`max_jobs = 1`). Usage multi-job hanya menyimpan
//     `last_job_id` terakhir; refund penuh bisa mengembalikan job yang sukses.
//   - Refund HANYA bila upstream memastikan job FAILED / dibatalkan / tidak
//     ditemukan (404). COMPLETED = jangan refund (hasil didapat user).
//     Masih jalan / upstream tidak terjangkau / status tidak dikenal = lewati,
//     coba lagi di sweep berikutnya.
//   - Refund lewat `autoRefundUsage` (idempoten, berbasis status) — aman
//     dipanggil ulang dan tidak pernah menggandakan saldo.
//   - Umur 24 jam jauh melewati timeout poll klien (1 jam) + TTL tiket (2 jam),
//     jadi job yang masih hidup tidak mungkin tersapu.
//
// TIDAK diubah di sini: logika pool, tiket, klasifikasi consuming, timeout poll.

import db from '../db.js'
import { autoRefundUsage } from './autoRefund.js'
import { masterKey, PROVIDER_SPECS, type ServerKeyProvider } from './providerMasterKey.js'
import { rhPoolTokenById, rhTaskTokenId } from './runninghubPool.js'

/** Umur minimum tiket sebelum dianggap macet (24 jam). */
export const STUCK_CHARGE_MAX_AGE_MS = 24 * 60 * 60 * 1000

const SEAVI_UPSTREAM = (process.env.SEAVI_BASE || 'https://api.seavilabs.site/v1').replace(/\/+$/, '')
const RUNNINGHUB_BASE = 'https://www.runninghub.ai'

export type UpstreamJobStatus = 'completed' | 'failed' | 'running' | 'unknown' | 'not-found'

export interface StuckChargeCandidate {
  provider: 'seavi' | 'runninghub'
  usageId: number
  userId: number
  maxJobs: number
  usedJobs: number
  lastJobId: string
  updatedAt: number
}

export interface SweepSkipped {
  provider: string
  usageId: number
  lastJobId: string
  reason: string
}

export interface SweepSummary {
  checked: number
  refunded: number
  refundedAmount: number
  skipped: SweepSkipped[]
}

type SweepDeps = {
  now?: number
  fetchImpl?: typeof fetch
  checkRunningHubTask?: (taskId: string) => Promise<UpstreamJobStatus>
  checkSeaviJob?: (jobId: string) => Promise<UpstreamJobStatus>
}

/**
 * Tiket yang sudah dipakai membuat job (`used_jobs > 0`, `last_job_id` terisi),
 * usagenya masih `used`, dan tidak disentuh lebih dari 24 jam.
 */
export function findStuckChargeCandidates(now = Date.now()): StuckChargeCandidate[] {
  const batas = now - STUCK_CHARGE_MAX_AGE_MS
  const out: StuckChargeCandidate[] = []
  for (const provider of ['seavi', 'runninghub'] as const) {
    const tabel = PROVIDER_SPECS[provider].usageTable
    const rows = db.prepare(`
      SELECT t.usage_id AS usageId, t.user_id AS userId, t.max_jobs AS maxJobs,
             t.used_jobs AS usedJobs, t.last_job_id AS lastJobId, t.updated_at AS updatedAt
      FROM provider_charge_ticket t
      JOIN ${tabel} u ON u.id = t.usage_id
      WHERE t.provider = ? AND t.used_jobs > 0 AND t.last_job_id IS NOT NULL
        AND t.updated_at < ? AND u.status = 'used'
    `).all(provider, batas) as Array<{
      usageId: number
      userId: number
      maxJobs: number
      usedJobs: number
      lastJobId: string
      updatedAt: number
    }>
    for (const r of rows) out.push({ provider, ...r })
  }
  return out
}

/** Status task RunningHub lewat token afinitas pembuat task (pool). */
export async function checkRunningHubTask(
  taskId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamJobStatus> {
  const tokenId = rhTaskTokenId(taskId)
  if (tokenId === null) return 'unknown'
  const cand = rhPoolTokenById(tokenId)
  if (!cand) return 'unknown'
  let res: Response
  try {
    res = await fetchImpl(`${RUNNINGHUB_BASE}/openapi/v2/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cand.token}` },
      body: JSON.stringify({ taskId }),
      signal: AbortSignal.timeout(30000),
    })
  } catch {
    return 'unknown'
  }
  if (res.status === 404) return 'not-found'
  let data: any
  try { data = await res.json() } catch { return 'unknown' }
  const taskData = data?.data || data || {}
  const status = String(taskData.status || data?.status || '').toUpperCase()
  if (['COMPLETED', 'SUCCESS', 'FINISHED'].includes(status)) return 'completed'
  if (status === 'FAILED') return 'failed'
  // Kode error non-nol tanpa status FAILED = respons penolakan, bukan status
  // task — jangan jadikan dasar refund.
  const code = data?.code ?? data?.errorCode
  if (code !== undefined && code !== 0 && code !== '0' && code !== '') return 'unknown'
  if (['QUEUED', 'RUNNING', 'PENDING', 'PROCESSING'].includes(status) || status === '') return 'running'
  return 'unknown'
}

/** Status job ARKX SV labs lewat kunci operator server. */
export async function checkSeaviJob(
  jobId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamJobStatus> {
  const kunci = masterKey('seavi')
  if (!kunci) return 'unknown'
  let res: Response
  try {
    res = await fetchImpl(`${SEAVI_UPSTREAM}/generate/${encodeURIComponent(jobId)}/status`, {
      headers: { Authorization: `Bearer ${kunci}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(30000),
    })
  } catch {
    return 'unknown'
  }
  if (res.status === 404) return 'not-found'
  let data: any
  try { data = await res.json() } catch { return 'unknown' }
  const status = String(data?.status || '').toLowerCase()
  if (status === 'completed') return 'completed'
  if (status === 'failed' || status === 'cancelled') return 'failed'
  if (['queued', 'running', 'pending', 'processing', 'starting'].includes(status) || status === '') return 'running'
  return 'unknown'
}

/** Satu putaran sweep: periksa kandidat macet, refund hanya yang pasti gagal. */
export async function sweepStuckCharges(deps: SweepDeps = {}): Promise<SweepSummary> {
  const now = deps.now ?? Date.now()
  const fetchImpl = deps.fetchImpl ?? fetch
  const checkRh = deps.checkRunningHubTask ?? ((taskId: string) => checkRunningHubTask(taskId, fetchImpl))
  const checkSeavi = deps.checkSeaviJob ?? ((jobId: string) => checkSeaviJob(jobId, fetchImpl))
  const summary: SweepSummary = { checked: 0, refunded: 0, refundedAmount: 0, skipped: [] }
  const kandidat = findStuckChargeCandidates(now)
  for (const c of kandidat) {
    summary.checked += 1
    // Multi-job hanya menyimpan last_job_id terakhir — refund penuh berisiko
    // mengembalikan job lain yang sukses. Lewati untuk refund manual/admin.
    if (c.maxJobs !== 1) {
      summary.skipped.push({ provider: c.provider, usageId: c.usageId, lastJobId: c.lastJobId, reason: 'multi-job' })
      console.log(`[stuck-charge] lewati ${c.provider} usage=${c.usageId} (multi-job, max_jobs=${c.maxJobs})`)
      continue
    }
    const status = c.provider === 'runninghub' ? await checkRh(c.lastJobId) : await checkSeavi(c.lastJobId)
    if (status === 'failed' || status === 'not-found') {
      const spec = PROVIDER_SPECS[c.provider as ServerKeyProvider]
      const hasil = autoRefundUsage(spec.usageTable, spec.balanceTable, c.usageId)
      if (hasil.refunded) {
        summary.refunded += 1
        summary.refundedAmount += hasil.amount
        console.warn(
          `[stuck-charge] refund ${c.provider} usage=${c.usageId} user=${c.userId} ` +
          `job=${c.lastJobId} (${status}) — ${hasil.amount} unit dikembalikan`,
        )
      } else {
        summary.skipped.push({ provider: c.provider, usageId: c.usageId, lastJobId: c.lastJobId, reason: 'sudah-direfund' })
      }
      continue
    }
    const reason = status === 'completed' ? 'completed' : status === 'running' ? 'masih-jalan' : 'status-tidak-diketahui'
    summary.skipped.push({ provider: c.provider, usageId: c.usageId, lastJobId: c.lastJobId, reason })
    console.log(`[stuck-charge] lewati ${c.provider} usage=${c.usageId} job=${c.lastJobId} (${reason})`)
  }
  return summary
}

/** Jadwalkan sweeper: sekali saat boot + tiap 6 jam (seiring retention). */
export function startStuckChargeSweeper(): void {
  const jalan = () => {
    sweepStuckCharges().catch((err) => {
      console.error('[stuck-charge] sweep gagal:', err?.message || err)
    })
  }
  jalan()
  setInterval(jalan, 6 * 60 * 60 * 1000).unref()
}
