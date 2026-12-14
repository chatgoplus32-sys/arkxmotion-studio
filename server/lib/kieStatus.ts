/**
 * Status task Kie AI dari respons `/jobs/recordInfo`.
 *
 * Kie memakai HTTP 200 untuk banyak error, jadi status dibaca dari body:
 * `data.state` (dokumen resmi: waiting / queuing / generating / success / fail)
 * dengan cadangan `data.status` untuk bentuk lama. Konservatif: teks yang tidak
 * dikenal = 'unknown' (jangan pernah jadi dasar refund).
 */
export type KieTaskState = 'completed' | 'failed' | 'running' | 'unknown'

export function kieTaskState(data: unknown): KieTaskState {
  const d = data as { data?: { state?: unknown; status?: unknown }; state?: unknown; status?: unknown } | null
  const raw = d?.data?.state ?? d?.data?.status ?? d?.state ?? d?.status
  const s = String(raw ?? '').trim().toLowerCase()
  if (['success', 'succeeded', 'completed', 'complete', 'done', 'finished'].includes(s)) return 'completed'
  if (['fail', 'failed', 'failure', 'error', 'cancelled', 'canceled', 'timeout', 'expired'].includes(s)) return 'failed'
  if (['waiting', 'queuing', 'queueing', 'generating', 'running', 'pending', 'processing', 'in_progress'].includes(s)) return 'running'
  return 'unknown'
}
