// Klien orchestrator Nexabot untuk halaman member.
//
// Alur baru: enqueue → server memilih salah satu dari empat session → poll
// status → hasil. Kalau orchestrator tidak aktif (503), pemanggil kembali ke
// relay lama tanpa mengubah saldo (potongan hanya terjadi saat dispatch).

export interface OrchestratorJobView {
  id: number
  model: string
  queueStatus: 'QUEUED' | 'ASSIGNED' | 'SUBMITTING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
  resultUrl: string
  errorMessage: string
  createdAt: number
  startedAt: number | null
  completedAt: number | null
}

async function readJson(res: Response): Promise<any> {
  try { return await res.json() } catch { return null }
}

/** Apakah server menjalankan orchestrator multi-session? */
export async function fetchOrchestratorCapability(signal?: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch('/api/nexabot/activity/capabilities', { signal })
    if (!res.ok) return false
    const data = await readJson(res)
    return data?.orchestrator === true
  } catch {
    return false
  }
}

/**
 * Masukkan job ke antrean global. `null` berarti orchestrator belum aktif dan
 * halaman harus memakai relay lama. Error lain dilempar.
 */
export async function enqueueOrchestratorJob(
  token: string,
  input: { model: string; payload: unknown; chargeUsageId?: number },
): Promise<{ jobId: number; created: boolean } | null> {
  const res = await fetch('/api/nexabot/activity', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  })
  if (res.status === 503) return null
  const data = await readJson(res)
  if (!res.ok) throw new Error(data?.error || `Gagal mengantre (HTTP ${res.status})`)
  return { jobId: Number(data.jobId), created: data.created === true }
}

export async function getOrchestratorJob(token: string, jobId: number): Promise<OrchestratorJobView> {
  const res = await fetch(`/api/nexabot/activity/${jobId}`, { headers: { Authorization: `Bearer ${token}` } })
  const data = await readJson(res)
  if (!res.ok || !data?.job) throw new Error(data?.error || `Gagal memuat job (HTTP ${res.status})`)
  return data.job as OrchestratorJobView
}

/** Poll sampai job terminal. Mengembalikan URL hasil saat COMPLETED. */
export async function waitForOrchestratorJob(
  token: string,
  jobId: number,
  opts: { intervalMs?: number; onProgress?: (job: OrchestratorJobView) => void; signal?: AbortSignal } = {},
): Promise<string> {
  const interval = Math.max(1, opts.intervalMs ?? 3000)
  for (;;) {
    if (opts.signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError')
    const job = await getOrchestratorJob(token, jobId)
    opts.onProgress?.(job)
    if (job.queueStatus === 'COMPLETED') {
      if (!job.resultUrl) throw new Error('Job selesai tanpa URL hasil')
      return job.resultUrl
    }
    if (job.queueStatus === 'FAILED') throw new Error(job.errorMessage || 'Job gagal diproses')
    if (job.queueStatus === 'CANCELLED') throw new Error('Job dibatalkan')
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
}

/** Batalkan job yang masih QUEUED. */
export async function cancelOrchestratorJob(token: string, jobId: number): Promise<boolean> {
  const res = await fetch(`/api/nexabot/activity/${jobId}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  })
  return res.ok
}
