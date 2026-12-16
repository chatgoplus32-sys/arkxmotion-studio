// Adapter API: memakai API key untuk endpoint API resmi. Endpoint yang
// menolak cookie tidak pernah dikirimi cookie oleh adapter ini.
import { getSession } from './nexabotSessionManager.js'
import {
  NEXABOT_ADAPTER_TIMEOUTS,
  NexabotAdapterError,
  nexabotAuthHeaders,
  type JobStatus,
  type NexabotAdapter,
} from '../../shared/nexabotEndpointAuth.js'
import { errorFromResponse, jobStatusFromBody, nexabotFetch } from './nexabotBrowserAdapter.js'

const baseUrl = () => (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')

function requireApiKeySession(sessionId: string): string {
  const session = getSession(sessionId)
  if (!session) throw new NexabotAdapterError(`Session ${sessionId} tidak ditemukan`, { status: 0 })
  if (session.authenticationType !== 'api_key') {
    throw new NexabotAdapterError(`Session ${sessionId} bukan sesi API key`, { status: 0 })
  }
  const key = session.apiKey || session.secret
  if (!key) throw new NexabotAdapterError(`Session ${sessionId} tidak punya API key`, { status: 0 })
  return key
}

export const apiAdapter: NexabotAdapter = {
  async authenticate(sessionId: string): Promise<void> {
    requireApiKeySession(sessionId)
  },

  async submit(input): Promise<{ providerJobId: string }> {
    const apiKey = requireApiKeySession(input.sessionId)
    if (!input.chargeToken) throw new NexabotAdapterError('chargeToken wajib untuk submit', { status: 0 })
    const response = await nexabotFetch(
      `${baseUrl()}/api/v1/api`,
      {
        method: 'POST',
        headers: {
          ...nexabotAuthHeaders({ kind: 'api_key', secret: apiKey }, baseUrl()),
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ ...(input.payload as object || {}), model: input.model }),
      },
      NEXABOT_ADAPTER_TIMEOUTS.submit,
    )
    if (!response.ok) throw await errorFromResponse(response)
    const bodyText = await response.text()
    let data: any = null
    try { data = JSON.parse(bodyText) } catch { /* bukan JSON */ }
    const id = data?.job_id ?? data?.id ?? data?.task_id
    if (id == null) throw new NexabotAdapterError('Upstream tidak mengembalikan job id', { status: response.status })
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
