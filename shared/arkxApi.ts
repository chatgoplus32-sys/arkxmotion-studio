// ─── Katalog ARKX API (reseller) — SATU sumber kebenaran ────────────────────
// Portal (/portal), docs (/portal/docs), dashboard, dan API eksternal
// (/api/v1/*) semuanya membaca katalog ini lewat endpoint
// GET /api/arkx-api/catalogue. Harga reseller khusus portal ini
// (keputusan James 2026-12-06): Motion Control Standard Rp1.500/generate,
// Pro Rp2.500/generate, Omni Flash ARKX Nxbot Rp500/generate. Fitur ARKX Nxbot
// lain mengikuti harga katalog member ARKX yang berlaku (default
// Rp150/generate, ElevenLabs Rp30/generate) dan dihitung server. Paket
// unlimited ARKX Nxbot reseller Rp25.000/7 hari mencakup semua fitur ARKX Nxbot,
// bukan Motion Control.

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

export const ARKX_API_OMNI_FLASH_PRICE = 500
export const ARKX_API_OMNI_FLASH_MODES = ['t2v', 'sfv', 'i2v', 'r2v', 'extend'] as const
export type ArkxApiOmniFlashMode = (typeof ARKX_API_OMNI_FLASH_MODES)[number]
export const ARKX_API_OMNI_LAMA_MODES = ['t2v', 'sfv'] as const
/** Paket unlimited semua fitur ARKX Nxbot untuk reseller (bukan Motion Control). */
export const ARKX_API_NEXABOT_UNLIMITED_PRICE = 25000
export const ARKX_API_NEXABOT_UNLIMITED_DAYS = 7
/** Model gambar premium ARKX Nxbot yang didukung server ARKX (/api/v1/image). */
export const ARKX_API_NEXABOT_IMAGE_MODELS = [
  'nano_banana_2', 'nano_banana_2_lite', 'nano_banana_pro', 'nano_banana',
  'nano_banana_pro_2_1',
  'gpt_image_2', 'gpt_image_2_5_flare', 'gpt_image_2_5_sunburst',
  'mai_image_26_flash', 'mai_image_26', 'mai_image_25', 'mai_image_25_pro',
] as const
/** Voice TTS ARKX Nxbot (mode tts) yang dikenal ARKX. */
export const ARKX_API_NEXABOT_TTS_VOICES = [
  'Achernar', 'Achird', 'Algenib', 'Algieba', 'Alnilam', 'Aoede', 'Autonoe',
  'Callirrhoe', 'Charon', 'Despina', 'Enceladus', 'Erinome', 'Fenrir', 'Gacrux',
  'Iapetus', 'Kore', 'Laomedeia', 'Leda', 'Orus', 'Puck', 'Pulcherrima',
  'Rasalgethi', 'Sadachbia', 'Sadaltager', 'Schedar', 'Sulafat', 'Umbriel',
  'Vindemiatrix', 'Zephyr', 'Zubenelgenubi',
] as const
export const ARKX_API_ELEVENLABS_MODELS = [
  'eleven_v4', 'eleven_v3', 'eleven_multilingual_v2', 'eleven_turbo_v2_5', 'eleven_turbo_v2',
] as const

export interface ArkxApiModel {
  id: string
  label: string
  category: 'Motion Control' | 'ARKX Nxbot Video' | 'ARKX Nxbot Gambar' | 'ARKX Nxbot Audio' | 'ARKX Nxbot Voice'
  provider: 'dirghi' | 'nexabot'
  kind: 'video' | 'image' | 'audio' | 'voice'
  resolution: string
  maxDurationSeconds: number
  aspectRatios: string[]
  /** Mode generate yang diterima model ini, bila ada. */
  modes?: readonly string[]
  /** Pilihan sub-model/voice yang diterima, bila ada. */
  options?: readonly string[]
  /** Harga dasar Rupiah per generate; fitur ARKX Nxbot non-Omni dihitung server dari harga member berlaku. */
  basePrice: number
  status: 'ready'
}

export const ARKX_API_MODELS: ArkxApiModel[] = [
  {
    id: 'kling_2.6_std',
    label: 'Kling MC 2.6 Standard',
    category: 'Motion Control',
    provider: 'dirghi',
    kind: 'video',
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
    provider: 'dirghi',
    kind: 'video',
    resolution: '1080p',
    maxDurationSeconds: 30,
    aspectRatios: ['9:16', '16:9'],
    basePrice: 2500,
    status: 'ready',
  },
  {
    id: 'kling_3.0_mc_std',
    label: 'Kling MC 3.0 Standard',
    category: 'Motion Control',
    provider: 'dirghi',
    kind: 'video',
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
    provider: 'dirghi',
    kind: 'video',
    resolution: '1080p',
    maxDurationSeconds: 30,
    aspectRatios: ['9:16', '16:9'],
    basePrice: 2500,
    status: 'ready',
  },
  {
    id: 'omni_flash',
    label: 'Omni Flash 1.2 (ARKX Nxbot)',
    category: 'ARKX Nxbot Video',
    provider: 'nexabot',
    kind: 'video',
    resolution: '720p/1080p',
    // Durasi t2v/sfv/i2v/extend 1-60 detik (default 15); r2v mengikuti
    // video sumber. Lihat validasi server + docs portal.
    maxDurationSeconds: 60,
    aspectRatios: ['9:16', '16:9'],
    modes: ARKX_API_OMNI_FLASH_MODES,
    basePrice: ARKX_API_OMNI_FLASH_PRICE,
    status: 'ready',
  },
  {
    id: 'omni_lama',
    label: 'Omni Lama 10s (ARKX Nxbot)',
    category: 'ARKX Nxbot Video',
    provider: 'nexabot',
    kind: 'video',
    resolution: '720p/1080p',
    maxDurationSeconds: 10,
    aspectRatios: ['9:16', '16:9'],
    modes: ARKX_API_OMNI_LAMA_MODES,
    basePrice: 150,
    status: 'ready',
  },
  {
    id: 'nexabot_image',
    label: 'Image Generator Premium (ARKX Nxbot)',
    category: 'ARKX Nxbot Gambar',
    provider: 'nexabot',
    kind: 'image',
    resolution: '0.5K-4K (model tertentu)',
    maxDurationSeconds: 0,
    aspectRatios: ['auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16'],
    options: ARKX_API_NEXABOT_IMAGE_MODELS,
    basePrice: 150,
    status: 'ready',
  },
  {
    id: 'nexabot_gpt_image',
    label: 'GPT Image (ARKX Nxbot)',
    category: 'ARKX Nxbot Gambar',
    provider: 'nexabot',
    kind: 'image',
    resolution: '-',
    maxDurationSeconds: 0,
    aspectRatios: ['1:1', '16:9', '9:16'],
    basePrice: 150,
    status: 'ready',
  },
  {
    id: 'nexabot_music',
    label: 'Music Generator (ARKX Nxbot)',
    category: 'ARKX Nxbot Audio',
    provider: 'nexabot',
    kind: 'audio',
    resolution: '-',
    maxDurationSeconds: 0,
    aspectRatios: [],
    modes: ['music'],
    basePrice: 150,
    status: 'ready',
  },
  {
    id: 'nexabot_tts',
    label: 'Voice Over / TTS (ARKX Nxbot)',
    category: 'ARKX Nxbot Audio',
    provider: 'nexabot',
    kind: 'audio',
    resolution: '-',
    maxDurationSeconds: 0,
    aspectRatios: [],
    modes: ['tts'],
    options: ARKX_API_NEXABOT_TTS_VOICES,
    basePrice: 150,
    status: 'ready',
  },
  {
    id: 'nexabot_elevenlabs',
    label: 'ElevenLabs TTS (ARKX Nxbot)',
    category: 'ARKX Nxbot Voice',
    provider: 'nexabot',
    kind: 'audio',
    resolution: '-',
    maxDurationSeconds: 0,
    aspectRatios: [],
    options: ARKX_API_ELEVENLABS_MODELS,
    basePrice: 30,
    status: 'ready',
  },
  {
    id: 'nexabot_voice_clone',
    label: 'Clone Voice (ARKX Nxbot)',
    category: 'ARKX Nxbot Voice',
    provider: 'nexabot',
    kind: 'voice',
    resolution: '-',
    maxDurationSeconds: 0,
    aspectRatios: [],
    basePrice: 150,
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
