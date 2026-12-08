// ─── Klien wallet Kie AI ────────────────────────────────────────────────────
// Saldo RUPIAH per user, harga per model Motion Control — default Rp 1.500/
// generate, diedit admin lewat Harga Token & Wallet. Member top up → relay
// memasang token master Kie dari pool operator dengan tiket pembayaran dari
// /deduct. Tanpa top up, member tetap bisa memakai API key Kie AI miliknya
// sendiri (passthrough).
//
// Dipakai halaman /topup/kie dan alur generate Motion Control Kie
// (lewat proxyEmixKie dengan sentinel kunci server).
import { useEffect, useState } from 'react'
import { useAuthStore } from '@/stores/authStore'
const API = '/api/kie-wallet'

export interface KieWallet {
  balance: number
  min_topup: number
  max_topup: number
  presets: number[]
  /** Harga per generate untuk model paling umum/default (Rp) — ditampilkan di halaman top up. */
  charge?: number
  /** Harga efektif per model (Rp), kunci = slug model — dari katalog server (override admin sudah diterapkan). */
  models?: Record<string, number>
  server_key?: { available: boolean; reason?: string }
}

export const KIE_PRESET_FALLBACKS: number[] = [25000, 50000, 100000, 250000, 500000, 1000000]

function authHeaders(token: string) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

export async function fetchKieWallet(token: string): Promise<KieWallet | null> {
  try {
    const res = await fetch(`${API}/balance`, { headers: authHeaders(token) })
    if (!res.ok) return null
    const data = await res.json()
    const presets: number[] = Array.isArray(data.presets) && data.presets.length > 0
      ? data.presets
      : KIE_PRESET_FALLBACKS
    const models: Record<string, number> = {}
    if (data.models && typeof data.models === 'object' && !Array.isArray(data.models)) {
      for (const [k, v] of Object.entries(data.models as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) models[k] = Math.round(v)
      }
    }
    return {
      balance: Number(data.balance) || 0,
      min_topup: data.min_topup ?? 10000,
      max_topup: data.max_topup ?? 5000000,
      presets,
      charge: typeof data.charge === 'number' ? data.charge : undefined,
      models: Object.keys(models).length > 0 ? models : undefined,
      server_key: data.server_key && typeof data.server_key === 'object'
        ? { available: !!data.server_key.available, reason: data.server_key.reason }
        : undefined,
    }
  } catch {
    return null
  }
}

export interface KieCharge {
  balance: number
  deducted: number
  batchId: string
  usageId?: number
}

export async function chargeKieWallet(
  token: string,
  model?: string,
  quantity = 1,
  batchId?: string,
): Promise<KieCharge> {
  const batch = batchId || `kie-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const res = await fetch(`${API}/deduct`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ model: model || '', quantity, batch_id: batch }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Gagal memotong saldo Kie AI')
  return {
    balance: Number(data.balance) || 0,
    deducted: data.deducted ?? 0,
    batchId: batch,
    usageId: typeof data.usage_id === 'number' && data.usage_id > 0 ? data.usage_id : undefined,
  }
}

export async function refundKieWallet(
  token: string,
  opts: { batch_id?: string; model?: string; usage_id?: number },
): Promise<number | null> {
  try {
    const body = opts.usage_id
      ? { usage_id: opts.usage_id }
      : opts.batch_id
        ? { batch_id: opts.batch_id }
        : { model: opts.model || '' }
    const res = await fetch(`${API}/refund`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify(body),
    })
    if (!res.ok) return null
    const data = await res.json()
    return typeof data.balance === 'number' ? data.balance : null
  } catch {
    return null
  }
}

/**
 * Boleh tidaknya alur generate memakai jalur token server Kie AI: hanya
 * kalau relay bilang layak (sudah top up / admin) dan member tidak membawa
 * API key sendiri.
 */
export function kiePreferServerKey(wallet: KieWallet | null | undefined, hasOwnKey: boolean): boolean {
  if (hasOwnKey) return false
  return !!wallet?.server_key?.available
}

/**
 * Hook kecil untuk halaman Kie AI: true bila relay bilang member ini boleh
 * generate lewat token master server (sudah top up / admin) — tanpa key sendiri.
 * Token sesi dibaca langsung dari auth store, jadi halaman cukup memanggil
 * `useKieServerReady()` tanpa param.
 */
export function useKieServerReady(): boolean {
  const token = useAuthStore((s) => s.token)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!token) { setReady(false); return }
    let alive = true
    fetchKieWallet(token)
      .then((w) => { if (alive) setReady(!!w?.server_key?.available) })
      .catch(() => {})
    return () => { alive = false }
  }, [token])
  return ready
}
