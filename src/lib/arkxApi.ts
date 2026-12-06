// Klien Portal ARKX API. Katalog & harga selalu diambil dari server
// (GET /api/arkx-api/catalogue) supaya portal, docs, dashboard, dan API
// eksternal tidak pernah menampilkan angka yang berbeda.

export interface ArkxApiModel {
  id: string
  label: string
  category: string
  provider?: string
  kind?: string
  resolution: string
  maxDurationSeconds: number
  aspectRatios: string[]
  modes?: string[]
  options?: string[]
  price: number
  status: string
}

export interface ArkxNexabotPackage {
  active: boolean
  price: number
  days: number
  expiresAt: string | null
  scope?: string
}

export interface ArkxCatalogue {
  models: ArkxApiModel[]
  minTopup: number
  firstTopupMin: number
  firstTopupDeduction: number
  topupPresets: number[]
  nexabotUnlimitedPackage: { price: number; days: number; scope: string }
}

export async function fetchArkxCatalogue(): Promise<ArkxCatalogue> {
  const res = await fetch('/api/arkx-api/catalogue')
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.models) throw new Error(data?.error || 'Katalog gagal dimuat')
  return {
    models: data.models,
    minTopup: data.minTopup ?? 10000,
    firstTopupMin: data.firstTopupMin ?? 150000,
    firstTopupDeduction: data.firstTopupDeduction ?? 50000,
    topupPresets: data.topupPresets ?? [10000, 25000, 50000, 100000],
    nexabotUnlimitedPackage: data.nexabotUnlimitedPackage ?? { price: 25000, days: 7, scope: 'nexabot' },
  }
}

export interface ArkxPartner {
  id: number
  platformType: string
  estimatedRendersPerDay: string
  platformName: string
  platformUrl: string
  picContact: string
  integrationPlan: string
  status: 'pending' | 'approved' | 'rejected' | 'suspended'
  adminNote: string
  concurrentLimit: number
  createdAt: string
}

export interface ArkxApiKeyRow {
  id: number
  name: string
  prefix: string
  last4: string
  revoked_at: string | null
  last_used_at: string | null
  created_at: string
}

export interface ArkxTask {
  task_id: string
  model: string
  status: 'processing' | 'success' | 'failed'
  result_url: string | null
  result?: Record<string, unknown> | null
  download_url?: string | null
  error: string | null
  charge_amount: number
  package_covered?: boolean
  refunded: boolean
  created_at: string
}

export interface ArkxTopup {
  id: number
  amount: number
  credit_amount?: number | null
  is_first_topup?: number
  status: 'pending' | 'approved' | 'rejected'
  unique_code?: number | null
  amount_total?: number | null
  created_at: string
}

export interface ArkxLedgerRow {
  id: number
  task_id: string | null
  topup_id: number | null
  delta: number
  balance_after: number
  reason: string
  note?: string
  created_at: string
}

export interface ArkxPortalAccount {
  id: number
  username: string
  email: string
  name: string
}

export interface ArkxUsageWindow {
  tasks: number
  spend: number
  success: number
  failed: number
}
export interface ArkxUsageSummary {
  today: ArkxUsageWindow
  last7Days: ArkxUsageWindow
  last30Days: ArkxUsageWindow
}
export interface ArkxUsageByModel {
  model: string
  tasks: number
  spend: number
}

export interface ArkxMe {
  identity?: 'portal' | 'member'
  account?: ArkxPortalAccount | null
  partner: ArkxPartner | null
  balance: number
  nexabotPackage?: ArkxNexabotPackage | null
  activeTasks?: number
  usageSummary?: ArkxUsageSummary | null
  usageByModel?: ArkxUsageByModel[]
  keys: ArkxApiKeyRow[]
  tasks: ArkxTask[]
  topups: ArkxTopup[]
  ledger: ArkxLedgerRow[]
  isFirstTopup: boolean
  firstTopupMin: number
  firstTopupDeduction: number
  minTopup: number
  topupPresets: number[]
}

export async function arkxFetch(token: string, path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`/api/arkx-api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `Permintaan gagal (${res.status})`)
  return data
}

// ── Sesi portal mandiri (terpisah dari sesi member) ─────────────────────────
// Token portal disimpan dengan kunci sendiri dan tidak pernah dipakai untuk
// route member; server juga menolaknya di sana (secret berbeda).
const PORTAL_TOKEN_KEY = 'arkx_portal_token'
const PORTAL_REFRESH_KEY = 'arkx_portal_refresh'

export function getPortalToken(): string | null {
  try { return localStorage.getItem(PORTAL_TOKEN_KEY) } catch { return null }
}
export function getPortalRefreshToken(): string | null {
  try { return localStorage.getItem(PORTAL_REFRESH_KEY) } catch { return null }
}
export function savePortalTokens(token: string, refreshToken: string) {
  try {
    localStorage.setItem(PORTAL_TOKEN_KEY, token)
    localStorage.setItem(PORTAL_REFRESH_KEY, refreshToken)
  } catch { /* storage tidak tersedia */ }
}
export function clearPortalTokens() {
  try {
    localStorage.removeItem(PORTAL_TOKEN_KEY)
    localStorage.removeItem(PORTAL_REFRESH_KEY)
  } catch { /* abaikan */ }
}

async function portalAuthPost(path: string, body: unknown): Promise<any> {
  const res = await fetch(`/api/arkx-api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `Permintaan gagal (${res.status})`)
  if (data?.token && data?.refreshToken) savePortalTokens(data.token, data.refreshToken)
  return data
}

export function portalRegister(body: Record<string, unknown>) {
  return portalAuthPost('/portal/register', body)
}
export function portalLogin(identifier: string, password: string) {
  return portalAuthPost('/portal/login', { identifier, password })
}
export async function portalLogout() {
  const refreshToken = getPortalRefreshToken()
  clearPortalTokens()
  if (!refreshToken) return
  try {
    await fetch('/api/arkx-api/portal/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })
  } catch { /* sesi lokal sudah dibersihkan */ }
}

async function refreshPortalSession(): Promise<string | null> {
  const refreshToken = getPortalRefreshToken()
  if (!refreshToken) return null
  try {
    const data = await portalAuthPost('/portal/refresh', { refreshToken })
    return data?.token || null
  } catch {
    clearPortalTokens()
    return null
  }
}

/**
 * Fetch dashboard portal: pakai token portal (refresh sekali bila kedaluwarsa),
 * atau token member lama sebagai fallback untuk partner yang terhubung member.
 */
export async function arkxPartnerFetch(path: string, init: RequestInit = {}, memberToken?: string | null): Promise<any> {
  const portalToken = getPortalToken()
  const token = portalToken || memberToken
  if (!token) throw new Error('Belum masuk ke portal API.')
  try {
    return await arkxFetch(token, path, init)
  } catch (e: any) {
    if (!portalToken) throw e
    const fresh = await refreshPortalSession()
    if (!fresh) throw e
    return arkxFetch(fresh, path, init)
  }
}

export const PORTAL_PLATFORM_TYPES = [
  'Bot Telegram',
  'Web SaaS/Generator',
  'Bot Discord/WhatsApp',
  'Mobile App',
  'Otomasi Sistem/API',
  'Lainnya',
]
export const PORTAL_ESTIMATES = ['10-50', '50-200', '>200']
