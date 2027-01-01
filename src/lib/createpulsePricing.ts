// ─── Harga efektif CreatePulse untuk UI ────────────────────────────────────
// Sumber kebenaran: app_settings (`provider_pricing`) di server — diedit admin
// di System Settings → Harga Token & Wallet, dibaca klien tiap kali lewat
// /api/public/pricing. File ini hanya CERMIN tampilan + cache 60 detik;
// angka yang terpotong selalu harga dari server (/deduct memakai providerUnitCharge).
//
// Kunci model = apiModel yang dikirim ke upstream & /deduct.
import { useEffect, useState } from 'react'
export const CREATEPULSE_PRICE_FALLBACK: Record<string, number> = {
  // Hanya Muse 2.0 yang dipakai (Image to Video, admin saja), harga per durasi.
  // Harga API CreatePulse ($0,011/$0,022/$0,032) × kurs situs Rp18.000/$.
  'muse-2.0-10s': 198,
  'muse-2.0-20s': 396,
  'muse-2.0-30s': 576,
}

export const CREATEPULSE_DEFAULT_FALLBACK = 198

export interface CreatepulsePricing {
  /** Harga efektif per model (Rp/generate). */
  models: Record<string, number>
  /** Tarif untuk model yang tidak tercantum. */
  defaultPrice: number
}

const FALLBACK: CreatepulsePricing = {
  models: { ...CREATEPULSE_PRICE_FALLBACK },
  defaultPrice: CREATEPULSE_DEFAULT_FALLBACK,
}

let cache: { at: number; data: CreatepulsePricing } | null = null
const TTL_MS = 60 * 1000

/** Ambil harga efektif dari server; jatuh ke cermin bawaan kalau gagal. */
export async function fetchCreatepulsePricing(): Promise<CreatepulsePricing> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.data
  try {
    const res = await fetch('/api/public/pricing')
    if (!res.ok) return FALLBACK
    const data = await res.json()
    const cp = data?.providers?.createpulse
    const serverModels = cp?.models && typeof cp.models === 'object' ? cp.models : {}
    const defaultPrice = Number(cp?.default_price) || CREATEPULSE_DEFAULT_FALLBACK
    const merged = { ...CREATEPULSE_PRICE_FALLBACK }
    for (const [k, v] of Object.entries(serverModels)) {
      const n = Number(v)
      if (Number.isFinite(n) && n > 0) merged[k] = n
    }
    const eff: CreatepulsePricing = { models: merged, defaultPrice }
    cache = { at: Date.now(), data: eff }
    return eff
  } catch {
    return FALLBACK
  }
}

/** Harga efektif model (Rp); Muse 2.0 per durasi 10/20/30 detik. */
export function cpModelPrice(pricing: CreatepulsePricing, model?: string, duration?: number | null): number {
  if (!model) return pricing.defaultPrice
  if (model === 'muse-2.0') {
    const d = [10, 20, 30].includes(Number(duration)) ? Number(duration) : 10
    return pricing.models[`muse-2.0-${d}s`] ?? CREATEPULSE_PRICE_FALLBACK[`muse-2.0-${d}s`]
  }
  return pricing.models[model] ?? pricing.defaultPrice
}

/**
 * Hook ringan untuk komponen yang butuh menampilkan harga CreatePulse.
 * Selama memuat (atau kalau server tidak menjawab) memakai cermin bawaan
 * supaya tidak ada angka kosong di UI.
 */
export function useCreatepulsePricing(): CreatepulsePricing {
  const [pricing, setPricing] = useState<CreatepulsePricing>(() => cache?.data ?? FALLBACK)
  useEffect(() => {
    let hidup = true
    fetchCreatepulsePricing().then((p) => { if (hidup) setPricing(p) })
    return () => { hidup = false }
  }, [])
  return pricing
}
