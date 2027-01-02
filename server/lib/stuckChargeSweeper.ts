// ─── Sweeper tiket charge ARKX SV labs/RunningHub yang macet (P1-1 audit animasi) ───
// Potongan saldo ARKX SV labs/RH terjadi di browser SEBELUM submit; refund hanya jalan
// di blok `catch` halaman / poll. Kalau tab ditutup atau crash di antara potong
// dan submit, atau saat polling, tidak ada yang mengembalikan — `rhPendingCharges`
// hanya Map di memori dan ARKX SV labs tidak terdaftar di `pendingCharges` sama sekali.
//
// Sweeper ini menutup celah itu dari sisi server, memakai jejak yang SUDAH ada:
// `provider_charge_ticket` mencatat `last_job_id` untuk tiap usage (`noteChargeTicketJob`),
// jadi tiket yang sudah dipakai untuk membuat job tapi usagenya masih `used`
// setelah 40 menit bisa diperiksa status upstream-nya.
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
//   - Umur kandidat 40 menit (rentang 35–45): melewati timeout poll klien
//     Seavi (±12,5 menit) dan durasi generate normal, tetapi refund tetap
//     hanya atas bukti upstream FAILED/404 — job yang masih jalan atau
//     sudah completed dilewati, jadi tab yang masih terbuka tidak
//     terganggu dan tidak ada refund untuk hasil yang didapat member.
//     Sweep berjalan tiap 45 menit (rentang 30–60) + sekali saat boot,
//     menggantikan jadwal lama 2 jam/6 jam yang membuat member menunggu
//     berjam-jam untuk kepastian saldo.
//
// TIDAK diubah di sini: logika pool, tiket, klasifikasi consuming, timeout poll.

import db from '../db.js'
import { autoRefundUsage } from './autoRefund.js'
import { masterKey, PROVIDER_SPECS, type ServerKeyProvider } from './providerMasterKey.js'
import { rhPoolTokenById, rhTaskTokenId } from './runninghubPool.js'
import { pollDirghiJob, pollNexabotJob, pollPosbotJob, pollUniverseAiJob, type PollHasil } from './queueWorker.js'
import { kieBodyCode, kiePoolCandidates, kiePoolTokenById, kieTaskTokenId } from './kiePool.js'
import { kieUpstreamFetch } from './kieTransport.js'
import { kieTaskState } from './kieStatus.js'
import { MuseApiError, museRequest } from './museAi.js'
import { biayaAkhirTaskMuller, settleMullerUsage } from './mullerSettle.js'

/**
 * Umur minimum tiket sebelum diperiksa: 40 menit (env hanya diterima di
 * rentang 35–45 menit supaya konfigurasi lama tidak mengembalikan
 * penantian berjam-jam). Aman dipercepat karena refund tetap mensyaratkan
 * bukti upstream FAILED/404 — bukan sekadar umur.
 */
export const STUCK_CHARGE_MAX_AGE_MS = (() => {
  const n = Number(process.env.STUCK_CHARGE_MAX_AGE_MS)
  return Number.isFinite(n) && n >= 35 * 60 * 1000 && n <= 45 * 60 * 1000
    ? Math.floor(n)
    : 40 * 60 * 1000
})()

/** Interval sweep: 45 menit (env hanya diterima di rentang 30–60 menit). */
export const STUCK_CHARGE_SWEEP_INTERVAL_MS = (() => {
  const n = Number(process.env.STUCK_CHARGE_SWEEP_INTERVAL_MS)
  return Number.isFinite(n) && n >= 30 * 60 * 1000 && n <= 60 * 60 * 1000
    ? Math.floor(n)
    : 45 * 60 * 1000
})()

/**
 * Batas keras: setelah ini job yang TIDAK terbukti selesai tetap direfund
 * walau upstream masih bilang "running" atau tidak bisa dihubungi. Durasi
 * generate terlama di katalog puluhan menit; 72 jam berarti job itu praktis
 * mati dan member tidak boleh menunggu tanpa kepastian. Bisa diatur lewat env.
 */
export const STUCK_CHARGE_HARD_AGE_MS = (() => {
  const n = Number(process.env.STUCK_CHARGE_HARD_AGE_MS)
  return Number.isFinite(n) && n >= STUCK_CHARGE_MAX_AGE_MS ? Math.floor(n) : 72 * 60 * 60 * 1000
})()

/** Provider yang tiketnya disapu dari `provider_charge_ticket` (+ Nxbot terpisah). */
export type SweepProvider =
  | 'nexabot'
  | 'seavi'
  | 'posbot'
  | 'runninghub'
  | 'dirghi'
  | 'universeai'
  | 'sml'
  | 'muller'
  | 'kie'
  | 'muse'

const SEAVI_UPSTREAM = (process.env.SEAVI_BASE || 'https://api.seavilabs.site/v1').replace(/\/+$/, '')
const RUNNINGHUB_BASE = 'https://www.runninghub.ai'

export type UpstreamJobStatus = 'completed' | 'failed' | 'running' | 'unknown' | 'not-found'

export interface StuckChargeCandidate {
  provider: SweepProvider
  usageId: number
  userId: number
  maxJobs: number
  usedJobs: number
  lastJobId: string | null
  updatedAt: number
}

export interface SweepSkipped {
  provider: string
  usageId: number
  lastJobId: string | null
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
  /** Pemeriksa generik per provider (dipakai test & provider baru). */
  checkJob?: (provider: SweepProvider, jobId: string) => Promise<UpstreamJobStatus>
}

/**
 * Tiket yang sudah dipakai membuat job (`used_jobs > 0`, `last_job_id` terisi),
 * usagenya masih `used`, dan tidak disentuh lebih dari 40 menit.
 */
export function findStuckChargeCandidates(now = Date.now()): StuckChargeCandidate[] {
  const batas = now - STUCK_CHARGE_MAX_AGE_MS
  const out: StuckChargeCandidate[] = []
  const providerBertiket = ['seavi', 'posbot', 'runninghub', 'dirghi', 'universeai', 'sml', 'muller', 'kie'] as const
  for (const provider of providerBertiket) {
    const tabel = PROVIDER_SPECS[provider].usageTable
    const rows = db.prepare(`
      SELECT t.usage_id AS usageId, t.user_id AS userId, t.max_jobs AS maxJobs,
             t.used_jobs AS usedJobs, t.last_job_id AS lastJobId, t.updated_at AS updatedAt
      FROM provider_charge_ticket t
      JOIN ${tabel} u ON u.id = t.usage_id
      WHERE t.provider = ? AND t.used_jobs > 0
        AND t.updated_at < ? AND u.status = 'used'
    `).all(provider, batas) as Array<{
      usageId: number
      userId: number
      maxJobs: number
      usedJobs: number
      lastJobId: string | null
      updatedAt: number
    }>
    for (const r of rows) out.push({ provider, ...r })
  }

  // ARKX Nxbot menyimpan tiketnya di tabel sendiri; satu tiket = satu job.
  const nx = db.prepare(`
    SELECT t.usage_id AS usageId, t.user_id AS userId, 1 AS maxJobs,
           1 AS usedJobs, t.job_id AS lastJobId, t.updated_at AS updatedAt
    FROM nexabot_charge_ticket t
    JOIN nexabot_usage u ON u.id = t.usage_id
    WHERE t.state IN ('consumed', 'reserved')
      AND t.updated_at < ? AND u.status = 'used'
  `).all(batas) as Array<{
    usageId: number
    userId: number
    maxJobs: number
    usedJobs: number
    lastJobId: string | null
    updatedAt: number
  }>
  for (const r of nx) out.push({ provider: 'nexabot', ...r })

  // MuseAI juga memakai provider_charge_ticket, tetapi bukan ServerKeyProvider
  // (kredensialnya kunci operator Muse, bukan pool provider).
  const muse = db.prepare(`
    SELECT t.usage_id AS usageId, t.user_id AS userId, 1 AS maxJobs,
           1 AS usedJobs, t.last_job_id AS lastJobId, t.updated_at AS updatedAt
    FROM provider_charge_ticket t
    JOIN muse_usage u ON u.id = t.usage_id
    WHERE t.provider = 'muse' AND t.used_jobs > 0 AND t.last_job_id IS NOT NULL
      AND t.updated_at < ? AND u.status = 'used'
  `).all(batas) as Array<{
    usageId: number
    userId: number
    maxJobs: number
    usedJobs: number
    lastJobId: string
    updatedAt: number
  }>
  for (const r of muse) out.push({ provider: 'muse', ...r })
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

const MULLER_BASE = (process.env.MULLER_BASE || 'https://mullerai.id/api/open/v1').replace(/\/+$/, '')
const SML_BASE = (process.env.SML_BASE || 'https://api.smlgen1.biz.id/sml-api/v1').replace(/\/+$/, '')

/** Status teks upstream → keadaan yang bisa diputuskan (konservatif). */
function dariStatusTeks(status: string): UpstreamJobStatus {
  const t = status.trim().toLowerCase()
  if (['completed', 'complete', 'success', 'succeeded', 'done', 'finished', 'ready'].includes(t)) return 'completed'
  if (['failed', 'failure', 'error', 'cancelled', 'canceled', 'timeout', 'timed_out', 'expired'].includes(t)) return 'failed'
  if (!t) return 'unknown'
  if (['queued', 'running', 'pending', 'processing', 'starting', 'in_progress'].includes(t)) return 'running'
  return 'unknown'
}

/** Status task ARKX Muller lewat kunci operator. */
export async function checkMullerTask(taskId: string, fetchImpl: typeof fetch = fetch): Promise<UpstreamJobStatus> {
  return (await checkMullerTaskDetail(taskId, fetchImpl)).status
}

/** Status + biaya akhir task Muller (untuk settle estimate tiket macet). */
export async function checkMullerTaskDetail(
  taskId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: UpstreamJobStatus; biayaAkhir: number | null }> {
  const kunci = masterKey('muller')
  if (!kunci) return { status: 'unknown', biayaAkhir: null }
  try {
    const res = await fetchImpl(`${MULLER_BASE}/tasks/${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${kunci}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(30000),
    })
    if (res.status === 404) return { status: 'not-found', biayaAkhir: null }
    if (!res.ok) return { status: 'unknown', biayaAkhir: null }
    const data: any = await res.json().catch(() => null)
    return {
      status: dariStatusTeks(String(data?.status ?? data?.data?.status ?? '')),
      biayaAkhir: biayaAkhirTaskMuller(data),
    }
  } catch {
    return { status: 'unknown', biayaAkhir: null }
  }
}

/** Status job ARKX SML lewat kunci operator. */
export async function checkSmlJob(jobId: string, fetchImpl: typeof fetch = fetch): Promise<UpstreamJobStatus> {
  const kunci = masterKey('sml')
  if (!kunci) return 'unknown'
  try {
    const res = await fetchImpl(`${SML_BASE}/status/${encodeURIComponent(jobId)}`, {
      headers: { Authorization: `Bearer ${kunci}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(30000),
    })
    if (res.status === 404) return 'not-found'
    if (!res.ok) return 'unknown'
    const data: any = await res.json().catch(() => null)
    return dariStatusTeks(String(data?.status ?? data?.data?.status ?? ''))
  } catch {
    return 'unknown'
  }
}

/** Status task Kie AI lewat token pool pembuat task (afinitas DB) atau kandidat pertama.
 *  Kind token pembuat menentukan transport: key = recordInfo Bearer,
 *  web = forwarder recordInfo dengan cookie login (di-pacing). */
export async function checkKieTask(taskId: string, fetchImpl: typeof fetch = fetch): Promise<UpstreamJobStatus> {
  const tokenId = kieTaskTokenId(taskId)
  const cand = (tokenId !== null ? kiePoolTokenById(tokenId, { allowUnusable: true }) : null) ?? kiePoolCandidates()[0] ?? null
  if (!cand) return 'unknown'
  try {
    const res = await kieUpstreamFetch(cand.kind, cand.token, 'status', {
      taskId,
      fetchImpl,
      signal: AbortSignal.timeout(30000),
    })
    if (res.status === 404) return 'not-found'
    if (!res.ok) return 'unknown'
    const data: any = await res.json().catch(() => null)
    const code = kieBodyCode(data)
    if (code === 404) return 'not-found'
    if (code !== null && code !== 200) return 'unknown'
    return kieTaskState(data)
  } catch {
    return 'unknown'
  }
}

/** Status video MuseAI lewat kunci operator (`/videos/{id}`). */
export async function checkMuseVideoTask(taskId: string): Promise<UpstreamJobStatus> {
  try {
    const data: any = await museRequest(`/videos/${encodeURIComponent(taskId)}`, {}, { method: 'GET', timeoutMs: 60000 })
    const status = String(data?.status || data?.data?.status || '').toLowerCase()
    if (['succeeded', 'success', 'completed', 'complete', 'done', 'finished'].includes(status)) return 'completed'
    if (['failed', 'error', 'cancelled', 'canceled', 'expired'].includes(status)) return 'failed'
    if (['processing', 'running', 'queued', 'pending', 'waiting', 'in_progress'].includes(status) || !status) return 'running'
    return 'unknown'
  } catch (e) {
    if (e instanceof MuseApiError && e.status === 404) return 'not-found'
    return 'unknown'
  }
}

/** Terjemahkan hasil poller queue ke status sweeper. */
function dariPollHasil(h: PollHasil): UpstreamJobStatus {
  switch (h.keadaan) {
    case 'selesai': return 'completed'
    case 'gagal': return 'failed'
    case 'tidak-ditemukan': return 'not-found'
    case 'berjalan': return 'running'
    default: return 'unknown'
  }
}

/** Pemeriksa bawaan per provider (dipakai bila test tidak menyuntik stub). */
function checkerBawaan(provider: SweepProvider): (jobId: string) => Promise<UpstreamJobStatus> {
  switch (provider) {
    case 'seavi': return (id) => checkSeaviJob(id)
    case 'runninghub': return (id) => checkRunningHubTask(id)
    case 'posbot': return async (id) => dariPollHasil(await pollPosbotJob(id))
    case 'dirghi': return async (id) => dariPollHasil(await pollDirghiJob(id))
    case 'universeai': return async (id) => dariPollHasil(await pollUniverseAiJob(id))
    case 'nexabot': return async (id) => dariPollHasil(await pollNexabotJob(id))
    case 'muller': return (id) => checkMullerTask(id)
    case 'sml': return (id) => checkSmlJob(id)
    case 'kie': return (id) => checkKieTask(id)
    case 'muse': return (id) => checkMuseVideoTask(id)
  }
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
    const umur = now - c.updatedAt
    const batasKeras = umur >= STUCK_CHARGE_HARD_AGE_MS

    // Tidak ada job id yang tercatat: submit tidak pernah dikonfirmasi.
    // Jangan pernah refund cepat (bisa jadi job terbentuk tapi respons hilang);
    // setelah batas keras, tidak ada bukti apa pun yang bisa dipelihara.
    if (!c.lastJobId) {
      if (!batasKeras) {
        summary.skipped.push({ provider: c.provider, usageId: c.usageId, lastJobId: null, reason: 'tanpa-job-id' })
        continue
      }
      const specTanpaJob = c.provider === 'nexabot'
        ? { usageTable: 'nexabot_usage', balanceTable: 'nexabot_balance' }
        : c.provider === 'muse'
          ? { usageTable: 'muse_usage', balanceTable: 'muse_balance' }
          : PROVIDER_SPECS[c.provider as ServerKeyProvider]
      const hasilTanpaJob = autoRefundUsage(specTanpaJob.usageTable, specTanpaJob.balanceTable, c.usageId)
      if (hasilTanpaJob.refunded) {
        summary.refunded += 1
        summary.refundedAmount += hasilTanpaJob.amount
        console.warn(`[stuck-charge] refund ${c.provider} usage=${c.usageId} user=${c.userId} (tanpa job id, batas waktu keras) — ${hasilTanpaJob.amount} unit dikembalikan`)
      } else {
        summary.skipped.push({ provider: c.provider, usageId: c.usageId, lastJobId: null, reason: hasilTanpaJob.status === 'already_refunded' ? 'sudah-direfund' : `refund-${hasilTanpaJob.status}` })
      }
      continue
    }

    let biayaAkhirMuller: number | null = null
    const status = c.provider === 'runninghub'
      ? await checkRh(c.lastJobId)
      : c.provider === 'seavi'
        ? await checkSeavi(c.lastJobId)
        : deps.checkJob
          ? await deps.checkJob(c.provider, c.lastJobId)
          : c.provider === 'muller'
            ? await checkMullerTaskDetail(c.lastJobId, fetchImpl).then((d) => { biayaAkhirMuller = d.biayaAkhir; return d.status })
            : await checkerBawaan(c.provider)(c.lastJobId)
    // Task Muller selesai tapi tab member tertutup sebelum polling terakhir:
    // rekonsiliasi selisih estimate/tarif acuan di sini (idempoten).
    if (c.provider === 'muller' && status === 'completed' && biayaAkhirMuller != null) {
      const hasilSettle = settleMullerUsage(c.usageId, biayaAkhirMuller)
      if (hasilSettle.settled) {
        console.log(`[stuck-charge] settle muller usage=${c.usageId} job=${c.lastJobId} refund=${hasilSettle.diff} shortfallOperator=${hasilSettle.operatorShortfall}`)
      }
    }
    if (status === 'failed' || status === 'not-found' || (batasKeras && status !== 'completed')) {
      const spec = c.provider === 'nexabot'
        ? { usageTable: 'nexabot_usage', balanceTable: 'nexabot_balance' }
        : c.provider === 'muse'
          ? { usageTable: 'muse_usage', balanceTable: 'muse_balance' }
          : PROVIDER_SPECS[c.provider as ServerKeyProvider]
      const hasil = autoRefundUsage(spec.usageTable, spec.balanceTable, c.usageId)
      if (hasil.refunded) {
        summary.refunded += 1
        summary.refundedAmount += hasil.amount
        console.warn(
          `[stuck-charge] refund ${c.provider} usage=${c.usageId} user=${c.userId} ` +
          `job=${c.lastJobId} (${status}${batasKeras && status !== 'failed' && status !== 'not-found' ? ', batas waktu keras' : ''}) — ${hasil.amount} unit dikembalikan`,
        )
      } else {
        summary.skipped.push({ provider: c.provider, usageId: c.usageId, lastJobId: c.lastJobId, reason: hasil.status === 'already_refunded' ? 'sudah-direfund' : `refund-${hasil.status}` })
      }
      continue
    }
    const reason = status === 'completed' ? 'completed' : status === 'running' ? 'masih-jalan' : 'status-tidak-diketahui'
    summary.skipped.push({ provider: c.provider, usageId: c.usageId, lastJobId: c.lastJobId, reason })
    console.log(`[stuck-charge] lewati ${c.provider} usage=${c.usageId} job=${c.lastJobId} (${reason})`)
  }
  return summary
}

/** Jadwalkan sweeper: sekali saat boot + tiap 45 menit. */
export function startStuckChargeSweeper(): void {
  const jalan = () => {
    sweepStuckCharges().catch((err) => {
      console.error('[stuck-charge] sweep gagal:', err?.message || err)
    })
  }
  jalan()
  setInterval(jalan, STUCK_CHARGE_SWEEP_INTERVAL_MS).unref()
  console.log(
    `[stuck-charge] sweeper aktif — kandidat umur ≥${Math.round(STUCK_CHARGE_MAX_AGE_MS / 60000)} menit, sweep tiap ${Math.round(STUCK_CHARGE_SWEEP_INTERVAL_MS / 60000)} menit`,
  )
}
