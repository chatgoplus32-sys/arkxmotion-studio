// ─── Katalog ARKX API (reseller) — SATU sumber kebenaran ────────────────────
// Portal (/portal), docs (/portal/docs), dashboard, dan API eksternal
// (/api/v1/*) semuanya membaca katalog ini lewat endpoint
// GET /api/arkx-api/catalogue. Harga efektif dihitung server dari
// providerUnitCharge('dirghi', model) (bisa diubah admin di Harga Token &
// Wallet); angka di sini adalah harga dasar/asumsi awal Rp1.500/generate
// Motion Control, sama dengan harga member saat ini.
//
// MVP hanya mengekspos model Motion Control Dirghi yang sudah terbukti live
// di ARKX. Model lain (termasuk model Ready non-Motion) sengaja TIDAK ada di
// katalog ini sampai jalur reseller teruji.

export const ARKX_API_MIN_TOPUP = 10000
/** Top up pertama reseller: bayar minimal Rp150rb, saldo masuk nominal - Rp50rb. */
export const ARKX_API_FIRST_TOPUP_MIN = 150000
export const ARKX_API_FIRST_TOPUP_DEDUCTION = 50000
export const ARKX_API_TOPUP_MAX = 5000000
export const ARKX_API_TOPUP_PRESETS = [10000, 25000, 50000, 100000, 150000, 250000, 500000] as const
export const ARKX_API_FIRST_TOPUP_PRESETS = [150000, 250000, 500000] as const
export const ARKX_API_MIN_CONCURRENT_LIMIT = 12
export const ARKX_API_DEFAULT_CONCURRENT_LIMIT = 12
export const ARKX_API_MAX_CONCURRENT_LIMIT = 20
export const ARKX_API_RATE_LIMIT_PER_MINUTE = 120
export const ARKX_API_GENERATE_RATE_LIMIT_PER_MINUTE = 30
export const ARKX_API_KEY_PREFIX = 'arkx-live-'

export interface ArkxApiModel {
  id: string
  label: string
  category: 'Motion Control'
  resolution: string
  maxDurationSeconds: number
  aspectRatios: string[]
  /** Harga dasar Rupiah per generate; harga efektif bisa dioverride admin. */
  basePrice: number
  status: 'ready'
}

export const ARKX_API_MODELS: ArkxApiModel[] = [
  {
    id: 'kling_2.6_std',
    label: 'Kling MC 2.6 Standard',
    category: 'Motion Control',
    resolution: '720p',
    maxDurationSeconds: 30,
    aspectRatios: ['9:16', '16:9'],
    basePrice: 1500,
    status: 'ready',
  },
  {
    id: 'kling_2.6_pro',
    label: 'Kling MC 2.6 Pro',
    category: 'Motion Control',
    resolution: '1080p',
    maxDurationSeconds: 30,
    aspectRatios: ['9:16', '16:9'],
    basePrice: 1500,
    status: 'ready',
  },
  {
    id: 'kling_3.0_mc_std',
    label: 'Kling MC 3.0 Standard',
    category: 'Motion Control',
    resolution: '720p',
    maxDurationSeconds: 30,
    aspectRatios: ['9:16', '16:9'],
    basePrice: 1500,
    status: 'ready',
  },
  {
    id: 'kling_3.0_mc_pro',
    label: 'Kling MC 3.0 Pro',
    category: 'Motion Control',
    resolution: '1080p',
    maxDurationSeconds: 30,
    aspectRatios: ['9:16', '16:9'],
    basePrice: 1500,
    status: 'ready',
  },
]

export function findArkxApiModel(model: string | null | undefined): ArkxApiModel | undefined {
  const id = String(model || '').trim()
  return ARKX_API_MODELS.find((m) => m.id === id)
}

export const ARKX_API_PLATFORM_TYPES = [
  'Bot Telegram',
  'Web SaaS/Generator',
  'Bot Discord/WhatsApp',
  'Mobile App',
  'Otomasi Sistem/API',
  'Lainnya',
] as const

export const ARKX_API_ESTIMATED_RENDERS = ['10-50', '50-200', '>200'] as const
