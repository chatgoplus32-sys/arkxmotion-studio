// Adapter API: memakai API key untuk endpoint API resmi. Endpoint yang
// menolak cookie tidak pernah dikirimi cookie oleh adapter ini.
import { getSession } from './nexabotSessionManager.js'
import {
  NEXABOT_ADAPTER_TIMEOUTS,
  NexabotAdapterError,
  credentialMayServe,
  nexabotAuthHeaders,
  type JobStatus,
  type NexabotAdapter,
  type NexabotSubmitResult,
} from '../../shared/nexabotEndpointAuth.js'
import { errorFromResponse, extractResultUrl, jobStatusFromBody, nexabotFetch } from './nexabotBrowserAdapter.js'

const baseUrl = () => (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')

/**
 * API key milik session. Akun cookie-primary boleh menyimpan API key sebagai
 * cadangan (spec §7.1) untuk endpoint yang menolak cookie.
 */
function requireApiKeySession(sessionId: string): string {
  const session = getSession(sessionId)
  if (!session) throw new NexabotAdapterError(`Session ${sessionId} tidak ditemukan`, { status: 0 })
  const key = session.apiKey || (session.authenticationType === 'api_key' ? session.secret : '')
  if (!key) throw new NexabotAdapterError(`Session ${sessionId} tidak punya API key`, { status: 0 })
  return key
}

/**
 * Payload multipart yang bisa disimpan di antrean JSON: file dikirim sebagai
 * data URL base64, lalu dibangun ulang menjadi FormData saat dispatch
 * (dipakai voice clone yang butuh file audio).
 */
function multipartBody(payload: any): FormData | null {
  const spec = payload?.multipart
  if (!spec) return null
  const form = new FormData()
  for (const [key, value] of Object.entries(spec.fields || {})) form.append(key, String(value))
  for (const file of spec.files || []) {
    const match = String(file?.dataUrl || '').match(/^data:([^;]+);base64,(.*)$/)
    if (!match) continue
    form.append(
      String(file.field),
      new Blob([Buffer.from(match[2], 'base64')], { type: file.type || match[1] }),
      String(file.filename || 'file'),
    )
  }
  return form
}

export const apiAdapter: NexabotAdapter = {
  async authenticate(sessionId: string): Promise<void> {
    requireApiKeySession(sessionId)
  },

  async submit(input): Promise<NexabotSubmitResult> {
    const apiKey = requireApiKeySession(input.sessionId)
    if (!input.chargeToken) throw new NexabotAdapterError('chargeToken wajib untuk submit', { status: 0 })
    const endpoint = input.endpoint || '/api/v1/api'
    if (!credentialMayServe('api_key', endpoint)) {
      throw new NexabotAdapterError(`Endpoint ${endpoint} menolak API key`, { status: 0 })
    }
    const form = multipartBody(input.payload)
    const response = await nexabotFetch(
      `${baseUrl()}${endpoint}`,
      {
        method: 'POST',
        headers: {
          ...nexabotAuthHeaders({ kind: 'api_key', secret: apiKey }, baseUrl()),
          // FormData: boundary diatur fetch, jangan set Content-Type manual.
          ...(form ? {} : { 'Content-Type': 'application/json' }),
          Accept: 'application/json',
        },
        body: form ?? JSON.stringify({ ...(input.payload as object || {}), model: input.model }),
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
    const apiKey = requireApiKeySession(sessionId)
    const response = await nexabotFetch(
      `${baseUrl()}/api/v1/jobs/${encodeURIComponent(providerJobId)}`,
      {
        method: 'GET',
        headers: { ...nexabotAuthHeaders({ kind: 'api_key', secret: apiKey }, baseUrl()), Accept: 'application/json' },
      },
      NEXABOT_ADAPTER_TIMEOUTS.poll,
    )
    if (!response.ok) throw await errorFromResponse(response)
    return jobStatusFromBody(await response.text())
  },

  async downloadResult(providerJobId: string, sessionId: string): Promise<string> {
    const apiKey = requireApiKeySession(sessionId)
    const response = await nexabotFetch(
      `${baseUrl()}/api/v1/jobs/${encodeURIComponent(providerJobId)}/download`,
      {
        method: 'GET',
        headers: { ...nexabotAuthHeaders({ kind: 'api_key', secret: apiKey }, baseUrl()), Accept: 'application/json, */*' },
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
