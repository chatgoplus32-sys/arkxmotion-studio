// Adapter browser: memakai cookie sesi Web untuk endpoint yang memang
// membutuhkan login web. Kredensial hanya dibaca dari session yang diberikan.
import { getSession } from './nexabotSessionManager.js'
import {
  NEXABOT_ADAPTER_TIMEOUTS,
  NexabotAdapterError,
  credentialMayServe,
  isTransientStatus,
  nexabotAuthHeaders,
  parseRetryAfter,
  type JobStatus,
  type NexabotAdapter,
  type NexabotSubmitResult,
} from '../../shared/nexabotEndpointAuth.js'
import { isNexabotStockEmptyText } from './nexabotStock.js'

const baseUrl = () => (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')

function requireCookieSession(sessionId: string): string {
  const session = getSession(sessionId)
  if (!session) throw new NexabotAdapterError(`Session ${sessionId} tidak ditemukan`, { status: 0 })
  if (session.authenticationType !== 'cookie') {
    throw new NexabotAdapterError(`Session ${sessionId} bukan sesi cookie`, { status: 0 })
  }
  if (!session.secret) throw new NexabotAdapterError(`Session ${sessionId} tidak punya cookie`, { status: 0 })
  return session.secret
}

/** Fetch ber-timeout dengan error terklasifikasi; tidak pernah me-log kredensial. */
export async function nexabotFetch(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string | FormData },
  timeoutMs: number,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (e: any) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError'
    throw new NexabotAdapterError(
      timeout ? `Upstream timeout setelah ${timeoutMs}ms` : 'Gagal terhubung ke upstream',
      { status: 0, transient: true },
    )
  }
}

/** Ubah respons non-2xx menjadi error yang membawa status + Retry-After. */
export async function errorFromResponse(response: Response): Promise<NexabotAdapterError> {
  const retryAfterSeconds = parseRetryAfter(response.headers.get('Retry-After'))
  let detail = ''
  try { detail = (await response.text()).slice(0, 200) } catch { /* body tidak terbaca */ }
  return new NexabotAdapterError(
    `Upstream HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
    { status: response.status, retryAfterSeconds, transient: isTransientStatus(response.status) },
  )
}

/**
 * Bentuk respons upstream: `{"ok":true,"job":{"status":"done","storage_url":"…"}}`.
 * Status dan URL ada di dalam `job`, bukan di level atas — membaca yang atas saja
 * membuat job yang sudah selesai tampak PROCESSING selamanya.
 */
/** URL hasil dari respons sinkron (gambar): beberapa bentuk yang pernah terlihat. */
export function extractResultUrl(data: any): string | null {
  const url = data?.image?.url ?? data?.url ?? data?.result_url ?? data?.data?.url ?? data?.data?.image?.url
  return typeof url === 'string' && url.trim() ? url.trim() : null
}

export function jobStatusFromBody(bodyText: string): JobStatus {
  let data: any = null
  try { data = JSON.parse(bodyText) } catch { /* bukan JSON */ }
  const job = data?.job ?? data?.data?.job ?? data?.data ?? data ?? {}
  const raw = String(job.status ?? job.state ?? data?.status ?? '').toLowerCase()
  const resultUrl: string | undefined =
    job.storage_url ?? job.url ?? job.result_url ?? job.video_url ?? job.image_url ?? job.output?.url
    ?? data?.url ?? data?.result_url ?? undefined
  if (['done', 'completed', 'success', 'succeeded'].includes(raw)) return { state: 'completed', resultUrl }
  // Kuota upstream habis bisa datang saat status masih queued/processing
  // (insiden job #2187: PROCESSING 17m53s lalu FAILED "Server quota is
  // currently exhausted"). Begitu teks kuota muncul job ini tidak akan
  // render — gagalkan sekarang supaya lane pindah/refund cepat, bukan
  // ditahan PROCESSING menit-menitan menunggu upstream menyerah sendiri.
  const teksGalat = String(job.error || job.message || job.detail || data?.error || data?.message || '')
  if (teksGalat && isNexabotStockEmptyText(teksGalat)) {
    return { state: 'failed', error: teksGalat.slice(0, 200) }
  }
  if (['failed', 'error', 'cancelled', 'canceled', 'quota_exhausted', 'exhausted'].includes(raw)) {
    return { state: 'failed', error: String(job.error || job.message || raw) }
  }
  return { state: raw ? 'processing' : 'pending', resultUrl }
}

export const browserAdapter: NexabotAdapter = {
  async authenticate(sessionId: string): Promise<void> {
    requireCookieSession(sessionId)
  },

  async submit(input): Promise<NexabotSubmitResult> {
    const cookie = requireCookieSession(input.sessionId)
    if (!input.chargeToken) throw new NexabotAdapterError('chargeToken wajib untuk submit', { status: 0 })
    const endpoint = input.endpoint || '/api/v1/generate'
    if (!credentialMayServe('cookie', endpoint)) {
      throw new NexabotAdapterError(`Endpoint ${endpoint} menolak sesi cookie`, { status: 0 })
    }
    // Model kosong = field model tidak dikirim sama sekali (estafet Omni
    // Flash 1.2 memakai model default upstream). Model dari payload juga
    // dibuang dalam kasus itu supaya marker internal tidak bocor ke upstream.
    const bodyPayload: Record<string, unknown> = { ...((input.payload as object) || {}) }
    if (typeof input.model === 'string' && input.model) bodyPayload.model = input.model
    else delete bodyPayload.model
    const response = await nexabotFetch(
      `${baseUrl()}${endpoint}`,
      {
        method: 'POST',
        headers: {
          ...nexabotAuthHeaders({ kind: 'cookie', secret: cookie }, baseUrl()),
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(bodyPayload),
      },
      NEXABOT_ADAPTER_TIMEOUTS.submit,
    )
    if (!response.ok) throw await errorFromResponse(response)
    const bodyText = await response.text()
    let data: any = null
    try { data = JSON.parse(bodyText) } catch { /* bukan JSON */ }
    const id = data?.job_id ?? data?.id ?? data?.task_id
    if (id == null) {
      const url = extractResultUrl(data)
      if (url) return { resultUrl: url }
      throw new NexabotAdapterError('Upstream tidak mengembalikan job id', { status: response.status })
    }
    return { providerJobId: String(id).slice(0, 200) }
  },

  async pollStatus(providerJobId: string, sessionId: string): Promise<JobStatus> {
    const cookie = requireCookieSession(sessionId)
    const response = await nexabotFetch(
      `${baseUrl()}/api/v1/jobs/${encodeURIComponent(providerJobId)}`,
      {
        method: 'GET',
        headers: { ...nexabotAuthHeaders({ kind: 'cookie', secret: cookie }, baseUrl()), Accept: 'application/json' },
      },
      NEXABOT_ADAPTER_TIMEOUTS.poll,
    )
    if (!response.ok) throw await errorFromResponse(response)
    return jobStatusFromBody(await response.text())
  },

  async downloadResult(providerJobId: string, sessionId: string): Promise<string> {
    const cookie = requireCookieSession(sessionId)
    const response = await nexabotFetch(
      `${baseUrl()}/api/v1/jobs/${encodeURIComponent(providerJobId)}/download`,
      {
        method: 'GET',
        headers: { ...nexabotAuthHeaders({ kind: 'cookie', secret: cookie }, baseUrl()), Accept: 'application/json, */*' },
      },
      NEXABOT_ADAPTER_TIMEOUTS.download,
    )
    if (!response.ok) throw await errorFromResponse(response)
    const bodyText = await response.text()
    try {
      const data = JSON.parse(bodyText)
      const url = data?.url ?? data?.result_url
      if (url) return String(url)
    } catch { /* bukan JSON */ }
    if (response.url && response.url !== `${baseUrl()}/api/v1/jobs/${providerJobId}/download`) return response.url
    if (/^https?:\/\//.test(bodyText.trim())) return bodyText.trim()
    throw new NexabotAdapterError('Hasil unduhan tidak berisi URL', { status: response.status })
  },
}
