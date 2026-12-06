// Klien Portal ARKX API. Katalog & harga selalu diambil dari server
// (GET /api/arkx-api/catalogue) supaya portal, docs, dashboard, dan API
// eksternal tidak pernah menampilkan angka yang berbeda.

export interface ArkxApiModel {
  id: string
  label: string
  category: string
  resolution: string
  maxDurationSeconds: number
  aspectRatios: string[]
  price: number
  status: string
}

export interface ArkxCatalogue {
  models: ArkxApiModel[]
  minTopup: number
  topupPresets: number[]
}

export async function fetchArkxCatalogue(): Promise<ArkxCatalogue> {
  const res = await fetch('/api/arkx-api/catalogue')
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.models) throw new Error(data?.error || 'Katalog gagal dimuat')
  return {
    models: data.models,
    minTopup: data.minTopup ?? 10000,
    topupPresets: data.topupPresets ?? [10000, 25000, 50000, 100000],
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
  error: string | null
  charge_amount: number
  refunded: boolean
  created_at: string
}

export interface ArkxTopup {
  id: number
  amount: number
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
  reason: 'topup' | 'charge' | 'refund'
  created_at: string
}

export interface ArkxMe {
  partner: ArkxPartner | null
  balance: number
  keys: ArkxApiKeyRow[]
  tasks: ArkxTask[]
  topups: ArkxTopup[]
  ledger: ArkxLedgerRow[]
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
