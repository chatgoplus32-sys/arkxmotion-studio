// Klien orchestrator Nexabot untuk halaman member.
//
// Alur baru: enqueue → server memilih salah satu dari empat session → poll
// status → hasil. Kalau orchestrator tidak aktif (503), pemanggil kembali ke
// relay lama tanpa mengubah saldo (potongan hanya terjadi saat dispatch).

export interface OrchestratorJobView {
  id: number
  model: string
  queueStatus: 'QUEUED' | 'ASSIGNED' | 'SUBMITTING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
  /** Posisi antrean dari server saat QUEUED (1 = berikutnya); null bila tidak mengantre. Server tidak mengirim ETA untuk antrean ini — jangan mengarangnya di UI. */
  queuePosition?: number | null
  resultUrl: string
  errorMessage: string
  createdAt: number
  startedAt: number | null
  upstreamDoneAt?: number | null
  completedAt: number | null
  finalizing?: boolean
  timings?: { queueMs: number | null; renderMs: number | null; finalizeMs: number | null; totalMs: number | null }
}

async function readJson(res: Response): Promise<any> {
  try { return await res.json() } catch { return null }
}

/** Error HTTP dengan status, supaya polling bisa bedakan sementara vs fatal. */
export class OrchestratorHttpError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'OrchestratorHttpError'
    this.status = status
  }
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
 * Error enqueue yang berarti payload ditolak validasi server (400/422):
 * payload yang sama TIDAK boleh disubmit ulang lewat relay lama (itu
 * membypass antrean + validasi server) — halaman harus melempar error ini
 * supaya tiket saldonya direfund catch luar. Error transient lain
 * (jaringan, 5xx selain 503 yang sudah jadi `null`) tetap boleh fallback.
 */
export function isOrchestratorEnqueueValidationError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status
  return status === 400 || status === 422
}

/**
 * Masukkan job ke antrean global. `null` berarti orchestrator belum aktif dan
 * halaman harus memakai relay lama. Error lain dilempar sebagai
 * OrchestratorHttpError yang membawa status HTTP (0 = gagal jaringan),
 * supaya pemanggil bisa membedakan penolakan validasi (400/422, jangan
 * fallback) dari kegagalan transient (boleh fallback ke relay lama).
 */
export async function enqueueOrchestratorJob(
  token: string,
  input: { model: string; payload: unknown; chargeUsageId?: number },
): Promise<{ jobId: number; created: boolean } | null> {
  let res: Response
  try {
    res = await fetch('/api/nexabot/activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    })
  } catch {
    throw new OrchestratorHttpError('Tidak bisa terhubung ke server', 0)
  }
  if (res.status === 503) return null
  const data = await readJson(res)
  if (!res.ok) {
    throw new OrchestratorHttpError(data?.error || `Gagal mengantre (HTTP ${res.status})`, res.status)
  }
  return { jobId: Number(data.jobId), created: data.created === true }
}

export async function getOrchestratorJob(token: string, jobId: number): Promise<OrchestratorJobView> {
  let res: Response
  try {
    res = await fetch(`/api/nexabot/activity/${jobId}`, { headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new OrchestratorHttpError('Tidak bisa terhubung ke server', 0)
  }
  const data = await readJson(res)
  if (!res.ok || !data?.job) {
    throw new OrchestratorHttpError(data?.error || `Gagal memuat job (HTTP ${res.status})`, res.status)
  }
  return data.job as OrchestratorJobView
}

/** Poll sampai job terminal. Mengembalikan URL hasil saat COMPLETED. */
export async function waitForOrchestratorJob(
  token: string,
  jobId: number,
  opts: { intervalMs?: number; onProgress?: (job: OrchestratorJobView) => void; signal?: AbortSignal } = {},
): Promise<string> {
  const interval = Math.max(1, opts.intervalMs ?? 3000)
  let transientFailures = 0
  for (;;) {
    if (opts.signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError')
    let job: OrchestratorJobView
    try {
      job = await getOrchestratorJob(token, jobId)
      transientFailures = 0
    } catch (error) {
      const status = (error as { status?: number })?.status
      // 502/503/504/timeout biasa terjadi saat server restart deploy. Job di
      // server tetap jalan, jadi tunggu dengan backoff, bukan menyerah.
      const transient = status === 0 || status === 429 || (typeof status === 'number' && status >= 500)
      if (!transient || ++transientFailures > 120) throw error
      await new Promise((resolve) => setTimeout(resolve, Math.min(interval * transientFailures, 15_000)))
      continue
    }
    opts.onProgress?.(job)
    if (job.queueStatus === 'COMPLETED') {
      if (!job.resultUrl) throw new Error('Job selesai tanpa URL hasil')
      return job.resultUrl
    }
    if (job.queueStatus === 'FAILED') {
      const pesan = String(job.errorMessage || 'Job gagal diproses')
      // Tiket yang sudah direfund sebelum submit bukan kerusakan yang perlu
      // ditakuti member: tidak ada potongan yang hangus, cukup ulangi.
      if (/Tiket pembayaran sudah tidak berlaku/i.test(pesan)) {
        throw new Error('Pembayaran job ini sudah dikembalikan (refund) sebelum dikirim ke ARKX Nxbot, jadi tidak ada potongan saldo. Silakan generate ulang.')
      }
      throw new Error(pesan)
    }
    if (job.queueStatus === 'CANCELLED') throw new Error('Job dibatalkan')
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
}

/**
 * Satu langkah untuk halaman mana pun: masukkan job ke antrean server lalu
 * tunggu hasil.
 * - `null` = orchestrator tidak aktif → halaman lanjut ke jalur lama.
 * - `onEnqueued` dipanggil SETELAH job dibuat; halaman harus melepas tiket
 *   saldonya karena charge/refund selanjutnya dipegang server.
 * - Error setelah enqueue dilempar (job tetap diproses server), bukan fallback.
 */
export async function runOrchestratedNexabotJob(input: {
  token: string | null
  model: string
  payload: unknown
  chargeUsageId: number | null | undefined
  /** Admin tidak punya tiket saldo tapi wajib ikut antrean yang sama. */
  isAdmin?: boolean
  onEnqueued: (jobId: number) => void
  onProgress?: (job: OrchestratorJobView) => void
}): Promise<string | null> {
  if (!input.token || (!input.chargeUsageId && !input.isAdmin)) return null
  const enqueued = await enqueueOrchestratorJob(input.token, {
    model: input.model,
    payload: input.payload,
    chargeUsageId: input.chargeUsageId ?? undefined,
  })
  if (!enqueued) return null
  input.onEnqueued(enqueued.jobId)
  return waitForOrchestratorJob(input.token, enqueued.jobId, { onProgress: input.onProgress })
}

/** Batalkan job yang masih QUEUED. */
export async function cancelOrchestratorJob(token: string, jobId: number): Promise<boolean> {
  const res = await fetch(`/api/nexabot/activity/${jobId}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  })
  return res.ok
}
