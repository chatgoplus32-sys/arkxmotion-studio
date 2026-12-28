// Klien pilihan provider Video Faceless & Motion Grafis (Nexabot/Gemini BYOK).
// Muller tetap lewat src/lib/muller.ts. API key Gemini hanya dikirim sekali
// saat disimpan; server tidak pernah mengembalikannya utuh.
import { useAuthStore } from '@/stores/authStore'
import type { FacelessProvider, FacelessService } from '../../shared/facelessProvider'

export type { FacelessProvider }

const API = '/api/faceless-provider'

export interface FacelessProviderStatus {
  nexabot: { harga: number; adminGratis: boolean }
  gemini: { tersimpan: boolean; hint: string; harga: number }
}

export interface FacelessProviderJob {
  id: string
  provider: 'nexabot' | 'gemini'
  service: FacelessService
  status: string
  stage: string
  progress: number
  lines: string[]
  caption: string
  hashtags: string[]
  videoUrl: string
  error: string
  price: number
}

async function panggil(path: string, init?: RequestInit): Promise<any> {
  const token = useAuthStore.getState().token
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || `Permintaan gagal (HTTP ${res.status})`)
  return data
}

export async function facelessProviderStatus(): Promise<FacelessProviderStatus> {
  return panggil('/status')
}

export async function simpanKunciGeminiFaceless(apiKey: string): Promise<{ tersimpan: boolean; hint: string }> {
  return panggil('/gemini-key', { method: 'PUT', body: JSON.stringify({ apiKey }) })
}

export async function hapusKunciGeminiFaceless(): Promise<void> {
  await panggil('/gemini-key', { method: 'DELETE' })
}

export async function buatJobFacelessProvider(body: {
  service: FacelessService
  provider: 'nexabot' | 'gemini'
  topic: string
  duration: number
  jenis: string
  voice: string
}): Promise<{ job: FacelessProviderJob; deducted: number }> {
  return panggil('/jobs', { method: 'POST', body: JSON.stringify(body) })
}

export async function statusJobFacelessProvider(id: string): Promise<FacelessProviderJob> {
  const data = await panggil(`/jobs/${encodeURIComponent(id)}`)
  return data.job
}
