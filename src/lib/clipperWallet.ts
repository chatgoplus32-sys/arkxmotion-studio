// ─── Klien wallet Clipper (cuplik.online) ───────────────────────────────────
// Saldo RUPIAH khusus Clipper + Paket Unlimited Harian, TERPISAH dari wallet
// provider lain. Analisis gratis; hanya render yang memotong saldo. Angka &
// kelayakan kunci server dibaca dari server apa adanya, bukan ditebak browser.
//
// Dipakai halaman /topup/clipper dan /tools/clipper.
import { useCallback, useEffect, useState } from 'react'
import { useAuthStore } from '@/stores/authStore'

const API = '/api/clipper-wallet'

export interface ClipperUnlimitedStatus {
  active: boolean
  expires_at: string | null
  daily_quota: number
  used_today: number
  remaining_today: number
}

export interface ClipperUnlimitedPackage {
  slug: string
  label: string
  price: number
  days: number
  dailyQuota: number
}

export interface ClipperWallet {
  balance: number
  clip_price: number
  presets: number[]
  min_topup: number
  max_topup: number
  unlimited: ClipperUnlimitedStatus
  unlimited_packages: ClipperUnlimitedPackage[]
  server_key: { available: boolean; reason?: string }
  /** Admin: biaya Rp200/klip ditanggung akun Cuplik server, bukan wallet member. */
  server_billed?: boolean
}

export interface ClipperTopup {
  id: number
  amount: number
  kind: 'balance' | 'unlimited'
  days: number
  package_slug: string | null
  unique_code: number | null
  amount_total: number | null
  proof_note: string | null
  status: 'pending' | 'approved' | 'rejected'
  admin_note: string | null
  started_at: string | null
  expires_at: string | null
  created_at: string
}

export interface ClipperCheckout {
  checkout_url?: string
  payable_amount?: number
  unique_code?: number
  qris_image?: string
  expires_at?: string | null
}

export const CLIPPER_PRESET_FALLBACKS: number[] = [25000, 50000, 100000, 250000, 500000, 1000000]
export const CLIPPER_MIN_TOPUP_FALLBACK = 10000
export const CLIPPER_MAX_TOPUP_FALLBACK = 5000000
export const CLIPPER_UNLIMITED_FALLBACK: ClipperUnlimitedPackage[] = [
  { slug: 'clipper_unlimited_daily', label: 'Unlimited Clipper 1 Hari', price: 10000, days: 1, dailyQuota: 20 },
]

const KOSONG_UNLIMITED: ClipperUnlimitedStatus = {
  active: false,
  expires_at: null,
  daily_quota: 0,
  used_today: 0,
  remaining_today: 0,
}

function authHeaders(token: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

function normalizeWallet(data: any): ClipperWallet {
  return {
    balance: Number(data?.balance) || 0,
    clip_price: Number(data?.clip_price) || 700,
    presets: Array.isArray(data?.presets) && data.presets.length > 0 ? data.presets.map(Number) : CLIPPER_PRESET_FALLBACKS,
    min_topup: Number(data?.min_topup) || CLIPPER_MIN_TOPUP_FALLBACK,
    max_topup: Number(data?.max_topup) || CLIPPER_MAX_TOPUP_FALLBACK,
    unlimited: data?.unlimited
      ? {
          active: !!data.unlimited.active,
          expires_at: data.unlimited.expires_at ?? null,
          daily_quota: Number(data.unlimited.daily_quota) || 0,
          used_today: Number(data.unlimited.used_today) || 0,
          remaining_today: Number(data.unlimited.remaining_today) || 0,
        }
      : KOSONG_UNLIMITED,
    unlimited_packages:
      Array.isArray(data?.unlimited_packages) && data.unlimited_packages.length > 0
        ? data.unlimited_packages
        : CLIPPER_UNLIMITED_FALLBACK,
    server_key: data?.server_key
      ? { available: !!data.server_key.available, reason: data.server_key.reason }
      : { available: false, reason: undefined },
    server_billed: !!data?.server_billed,
  }
}

/** GET /balance — null bila gagal (UI memakai nilai default). */
export async function fetchClipperWallet(token: string): Promise<ClipperWallet | null> {
  try {
    const res = await fetch(`${API}/balance`, { headers: authHeaders(token) })
    if (!res.ok) return null
    return normalizeWallet(await res.json())
  } catch {
    return null
  }
}

/** GET /topups/mine */
export async function fetchClipperTopups(token: string): Promise<{ topups: ClipperTopup[]; unlimited: ClipperUnlimitedStatus } | null> {
  try {
    const res = await fetch(`${API}/topups/mine`, { headers: authHeaders(token) })
    if (!res.ok) return null
    const data = await res.json()
    return {
      topups: Array.isArray(data?.topups) ? data.topups : [],
      unlimited: data?.unlimited ? normalizeWallet({ unlimited: data.unlimited }).unlimited : KOSONG_UNLIMITED,
    }
  } catch {
    return null
  }
}

export interface ClipperTopupResult {
  topup: ClipperTopup
  velianpay: ClipperCheckout | null
}

/** Ajukan top up saldo (amount) atau beli/perpanjang Unlimited (kind + package_slug). */
export async function submitClipperTopup(
  token: string,
  body: { amount: number; proof_note?: string; promo_code?: string } | { kind: 'unlimited'; package_slug: string; proof_note?: string },
): Promise<ClipperTopupResult> {
  const res = await fetch(`${API}/topup`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error || 'Gagal mengajukan top up Clipper')
  return { topup: data.topup, velianpay: data.velianpay ?? null }
}

/** Tanggal/jam zona Asia/Jakarta. Server menyimpan DATETIME UTC tanpa sufiks. */
export function formatClipperWib(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '-'
  const normalized = /Z|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso.replace(' ', 'T')}Z`
  const d = new Date(normalized)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: 'Asia/Jakarta',
  })
}

/**
 * Hook ringkas untuk halaman Clipper: saldo, harga per klip, status unlimited,
 * dan kelayakan kunci server. Refresh ulang lewat `reload()`.
 */
export function useClipperWallet() {
  const token = useAuthStore((s) => s.token)
  const [wallet, setWallet] = useState<ClipperWallet | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  const reload = useCallback(async () => {
    if (!token) { setWallet(null); setLoading(false); return }
    const next = await fetchClipperWallet(token)
    setWallet(next)
    setError(!next)
    setLoading(false)
  }, [token])

  useEffect(() => { void reload() }, [reload])

  return { token, wallet, loading, error, reload }
}
