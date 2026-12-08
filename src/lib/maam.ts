import { useAuthStore } from '@/stores/authStore'

const API = '/api/maam'

export type MaamProvider = 'muse' | 'hark' | 'cue' | 'dot' | 'xiaodou'
export type MaamSecretKind = 'cookie' | 'token' | 'oauth' | 'api_key'

export interface MaamStateAccount {
  id: number
  user_id: number
  provider: MaamProvider
  alias: string
  uuid: string
  status_auth: string
  cookie_expiry: string | null
  proxy_url: string | null
  proxy_pool_id: number | null
  lightweight_chat: number
  active_agent: string | null
  created_at: string
  updated_at: string
  quota: unknown
  has_secret: boolean
}

function headers() {
  const token = useAuthStore.getState().token
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...headers(), ...(init?.headers || {}) } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data as T
}

export async function fetchMaamState(): Promise<{ enabled: boolean; accounts: MaamStateAccount[] }> {
  return request('/state')
}

export async function createMaamAccount(input: { provider: MaamProvider; alias: string }): Promise<MaamStateAccount> {
  return request('/accounts', { method: 'POST', body: JSON.stringify(input) })
}

export async function saveMaamSecret(id: number, kind: MaamSecretKind, value: string): Promise<void> {
  await request(`/accounts/${id}/secrets`, { method: 'POST', body: JSON.stringify({ kind, value }) })
}

export async function deleteMaamAccount(id: number): Promise<void> {
  await request(`/accounts/${id}`, { method: 'DELETE' })
}

export async function testMaamAccount(id: number): Promise<{ auth: string; note?: string }> {
  return request(`/accounts/${id}/test`, { method: 'POST' })
}
