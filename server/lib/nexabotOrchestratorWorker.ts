// Worker orchestrator Nexabot: dispatch job baru dan menuntaskan job yang
// sedang berjalan. Seluruh loop hidup di balik NEXABOT_ORCHESTRATOR_ENABLED
// (default mati) supaya relay lama tetap jadi jalur utama sampai diaktifkan.
import db from '../db.js'
import { markState } from './nexabotGlobalQueue.js'
import { routeNextJob } from './nexabotMultiSessionRouter.js'
import { runHealthChecks } from './nexabotSessionHealth.js'
import { getSession, setHealth } from './nexabotSessionManager.js'
import { lockForJob, releaseSessionLock, renewSessionLock } from './nexabotSessionLock.js'
import { browserAdapter } from './nexabotBrowserAdapter.js'
import { apiAdapter } from './nexabotApiAdapter.js'
import { createNotification } from './notifications.js'
import { NexabotAdapterError } from '../../shared/nexabotEndpointAuth.js'

/** Flag dibaca setiap tick supaya bisa dimatikan tanpa restart. */
export function orchestratorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return ['1', 'true'].includes(String(env.NEXABOT_ORCHESTRATOR_ENABLED || '').toLowerCase())
}

const MAX_DISPATCH_PER_TICK = 4
const MAX_POLL_PER_TICK = 20
/** Submit yang terputus (worker mati) tidak boleh diulang buta setelah ini. */
const SUBMITTING_STALE_MS = 10 * 60 * 1000

export async function dispatchTick(deps = { routeNextJob }): Promise<number> {
  if (!orchestratorEnabled()) return 0
  let dispatched = 0
  while (dispatched < MAX_DISPATCH_PER_TICK && await deps.routeNextJob()) dispatched++
  return dispatched
}

function notify(userId: number, title: string, message: string): void {
  try {
    createNotification({ userId, type: 'info', title, message, link: '/my-generation-activity' })
  } catch { /* notifikasi tidak boleh menghentikan worker */ }
}

function releaseJobLock(jobId: number): void {
  const held = lockForJob(jobId)
  if (held?.lockToken) releaseSessionLock(held.sessionId, held.lockToken)
}

/**
 * Poll semua job SUBMITTING/PROCESSING. Job yang sudah disubmit TIDAK PERNAH
 * dipindah session: polling memakai session yang tercatat di job.
 * Tetap berjalan saat flag dimatikan supaya job yang sudah jalan tuntas
 * (drain), bukan ditinggal.
 */
export async function pollInFlightJobs(): Promise<number> {
  const rows = db.prepare(
    `SELECT * FROM nexabot_global_job
     WHERE queue_status IN ('SUBMITTING', 'PROCESSING')
     ORDER BY id ASC LIMIT ?`,
  ).all(MAX_POLL_PER_TICK) as any[]

  let finished = 0
  for (const row of rows) {
    // Submit yang terputus tanpa provider_job_id: jangan submit ulang buta.
    if (row.queue_status === 'SUBMITTING' && !row.provider_job_id) {
      if (Date.now() - Number(row.started_at || 0) < SUBMITTING_STALE_MS) continue
      markState(row.id, 'FAILED', {
        errorMessage: 'Submit terputus saat worker berhenti — status upstream ambigu, periksa manual sebelum refund.',
      })
      releaseJobLock(row.id)
      finished++
      continue
    }

    const session = row.session_id ? getSession(row.session_id) : null
    if (!session) {
      // Session hilang dari konfigurasi: hentikan dengan jelas, jangan pindah.
      markState(row.id, 'FAILED', { errorMessage: 'Session pencatat job tidak ditemukan' })
      releaseJobLock(row.id)
      finished++
      continue
    }

    const adapter = session.authenticationType === 'cookie' ? browserAdapter : apiAdapter
    try {
      const status = await adapter.pollStatus(row.provider_job_id, session.id)
      const held = lockForJob(row.id)
      if (held?.lockToken) renewSessionLock(held.sessionId, held.lockToken)

      if (status.state === 'completed') {
        const url = status.resultUrl || await adapter.downloadResult(row.provider_job_id, session.id)
        markState(row.id, 'COMPLETED', { resultUrl: url })
        releaseJobLock(row.id)
        notify(Number(row.user_id), 'Generate selesai', `Job #${row.id} (${row.model}) sudah selesai. Hasilnya siap diunduh.`)
        finished++
      } else if (status.state === 'failed') {
        markState(row.id, 'FAILED', { errorMessage: status.error || 'Upstream melaporkan job gagal' })
        releaseJobLock(row.id)
        notify(Number(row.user_id), 'Generate gagal', `Job #${row.id} (${row.model}) gagal diproses. Hubungi admin bila saldo tidak kembali.`)
        finished++
      }
      // pending/processing: biarkan lock dipegang sampai terminal.
    } catch (error) {
      const err = error as NexabotAdapterError
      if (err?.status === 401 || err?.status === 403) {
        setHealth(session.id, 'UNHEALTHY', 'AUTH_FAILURE')
      }
      // Gangguan sementara (timeout/5xx/429) tidak mengubah status job.
    }
  }
  return finished
}

export async function drainTick(deps = { pollInFlightJobs }): Promise<number> {
  return deps.pollInFlightJobs()
}

/** Loop produksi. Mengembalikan fungsi berhenti untuk shutdown/test. */
export function startNexabotOrchestrator(): () => void {
  const dispatchTimer = setInterval(() => { void dispatchTick().catch((e) => console.error('[nexabot-orchestrator] dispatch:', e)) }, 2_000)
  const drainTimer = setInterval(() => { void drainTick().catch((e) => console.error('[nexabot-orchestrator] drain:', e)) }, 2_000)
  const healthTimer = setInterval(() => {
    if (!orchestratorEnabled()) return
    void runHealthChecks().catch((e) => console.error('[nexabot-orchestrator] health:', e))
  }, 60_000)
  for (const timer of [dispatchTimer, drainTimer, healthTimer]) timer.unref()
  return () => {
    clearInterval(dispatchTimer)
    clearInterval(drainTimer)
    clearInterval(healthTimer)
  }
}
