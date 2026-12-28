/**
 * Omni Flash khusus provider ARKX Nxbot di halaman Image to Video
 * (jalur Model Video Biasa) — sumber kebenaran UI bersama.
 *
 * Pakem Nexabot Video Generator: member memilih MODEL AI dulu, lalu
 * MODE, lalu mengatur ukuran/kualitas, baru melampirkan media sesuai
 * mode itu, menulis prompt, dan generate. Urutan ini tidak boleh
 * kebalik (upload dulu baru pilih jenis) dan tidak loncat-loncat.
 *
 * Value katalog (`nb:t2v` dst), apiModel, upstreamModel, tarif, dan
 * billing TIDAK berubah — modul ini hanya memetakan value yang sudah
 * ada ke model + mode yang mudah dimengerti member pemula.
 */
import { omniExtendPromptOrDefault } from '../../shared/nexabotOmniExtend.js'

export type OmniNxbotModelId = 'flash' | 'lama'
export type OmniNxbotMode = 't2v' | 'sfv' | 'i2v' | 'r2v' | 'extend'

export interface OmniNxbotModeMeta {
  mode: OmniNxbotMode
  /** Label utama bahasa Indonesia sederhana. */
  labelId: string
  /** Nama mode upstream sebagai sublabel kecil. */
  label: string
  icon: string
  /** Kebutuhan lampiran, ditulis untuk member pemula. */
  desc: string
  minImages: number
  maxImages: number
  minVideos: number
  maxVideos: number
  /** Total lampiran yang ditampilkan sebagai ATTACH n/maks. */
  attachMax: number
  promptOptional: boolean
  promptPlaceholder: string
}

export const OMNI_NXBOT_MODES: OmniNxbotModeMeta[] = [
  {
    mode: 't2v',
    labelId: 'Video dari Teks',
    label: 'Text to Video',
    icon: '✍️',
    desc: 'Tanpa lampiran — cukup tulis prompt',
    minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0,
    attachMax: 0,
    promptOptional: false,
    promptPlaceholder: 'Contoh: drone terbang pelan di atas kota saat senja, lampu kota mulai menyala, suasana sinematik...',
  },
  {
    mode: 'sfv',
    labelId: 'Foto Awal Jadi Video',
    label: 'Start Frame to Video',
    icon: '🖼️',
    desc: 'Tepat 1 foto sebagai gambar awal video',
    minImages: 1, maxImages: 1, minVideos: 0, maxVideos: 0,
    attachMax: 1,
    promptOptional: false,
    promptPlaceholder: 'Contoh: orang di foto tersenyum lalu melambai ke kamera, rambut tertiup angin pelan...',
  },
  {
    mode: 'i2v',
    labelId: 'Bahan Gambar Jadi Video',
    label: 'Ingredients to Video',
    icon: '🧩',
    desc: '1–5 foto bahan/referensi dalam satu video',
    minImages: 1, maxImages: 5, minVideos: 0, maxVideos: 0,
    attachMax: 5,
    promptOptional: false,
    promptPlaceholder: 'Contoh: gabungkan orang dari foto pertama memakai produk dari foto kedua, berjalan di pasar malam...',
  },
  {
    mode: 'r2v',
    labelId: 'Referensi Video',
    label: 'Reference Video to Video',
    icon: '🎬',
    desc: '1 video wajib + 1 foto opsional — gerakan video ditiru',
    minImages: 0, maxImages: 1, minVideos: 1, maxVideos: 1,
    attachMax: 2,
    promptOptional: false,
    promptPlaceholder: 'Contoh: tiru gerakan dari video referensi, tapi orangnya memakai pakaian dari foto...',
  },
  {
    mode: 'extend',
    labelId: 'Lanjutkan Video',
    label: 'Extend Video',
    icon: '⏩',
    desc: '1 video sumber — AI menyambung kelanjutannya',
    minImages: 0, maxImages: 0, minVideos: 1, maxVideos: 1,
    attachMax: 1,
    promptOptional: true,
    promptPlaceholder: 'Boleh dikosongkan. Contoh: dia berbalik, tersenyum ke kamera, lalu melambai...',
  },
]

export function omniNxbotModeMeta(mode: OmniNxbotMode): OmniNxbotModeMeta {
  return OMNI_NXBOT_MODES.find((m) => m.mode === mode) || OMNI_NXBOT_MODES[0]
}

export interface OmniNxbotModelMeta {
  id: OmniNxbotModelId
  label: string
  icon: string
  badge?: string
  desc: string
  modes: OmniNxbotMode[]
  /** Value katalog per mode — persis value lama, tidak berubah makna. */
  valueByMode: Partial<Record<OmniNxbotMode, string>>
}

export const OMNI_NXBOT_MODELS: OmniNxbotModelMeta[] = [
  {
    id: 'flash',
    label: 'Omni Flash 1.2',
    icon: '⚡',
    badge: 'Disarankan',
    desc: 'Model utama — 5 mode, durasi 3–15 detik, 720p/1080p.',
    modes: ['t2v', 'sfv', 'i2v', 'r2v', 'extend'],
    valueByMode: {
      t2v: 'nb:t2v', sfv: 'nb:sfv', i2v: 'nb:i2v', r2v: 'nb:r2v', extend: 'nb:extend',
    },
  },
  {
    id: 'lama',
    label: 'Omni Lama 10 detik',
    icon: '🕰️',
    badge: 'Lebih murah',
    desc: 'Varian lama — durasi tetap 10 detik, 2 mode saja.',
    modes: ['t2v', 'sfv'],
    valueByMode: { t2v: 'nb:lama_t2v', sfv: 'nb:lama_sfv' },
  },
]

export function omniNxbotModelMeta(id: OmniNxbotModelId): OmniNxbotModelMeta {
  return OMNI_NXBOT_MODELS.find((m) => m.id === id) || OMNI_NXBOT_MODELS[0]
}

/** Value katalog Omni Nxbot → model + mode, atau null bila bukan Omni. */
export function omniNxbotOfValue(
  value: string,
): { modelId: OmniNxbotModelId; mode: OmniNxbotMode } | null {
  for (const model of OMNI_NXBOT_MODELS) {
    for (const mode of model.modes) {
      if (model.valueByMode[mode] === value) return { modelId: model.id, mode }
    }
  }
  return null
}

export function omniNxbotIsValue(value: string): boolean {
  return omniNxbotOfValue(value) !== null
}

/**
 * Value katalog untuk model + mode yang dipilih. Bila mode tidak ada di
 * model itu (mis. Ingredients di Omni Lama), jatuh ke mode pertama
 * model tersebut — jangan mengarang mode baru.
 */
export function omniNxbotValueFor(modelId: OmniNxbotModelId, mode: OmniNxbotMode): string {
  const model = omniNxbotModelMeta(modelId)
  return model.valueByMode[mode] || model.valueByMode[model.modes[0]]!
}

export function omniNxbotModeFor(modelId: OmniNxbotModelId, mode: OmniNxbotMode): OmniNxbotMode {
  const model = omniNxbotModelMeta(modelId)
  return model.modes.includes(mode) ? mode : model.modes[0]
}

/** Durasi Omni Flash 1.2 mengikuti pakem upstream: 3–15 detik step 1. */
export const OMNI_NXBOT_DURATION = { min: 3, max: 15, default: 15 } as const

/**
 * String quality katalog yang sama seperti sebelumnya (`<detik>-<resolusi>`
 * atau `<resolusi>` saja untuk Reference) — hanya rentang durasinya yang
 * diperluas agar nilai slider benar-benar terkirim.
 */
export function omniNxbotQualityValue(
  modelId: OmniNxbotModelId,
  mode: OmniNxbotMode,
  duration: number,
  resolution: string,
): string {
  if (modelId === 'lama') return `10-${resolution === '1080' ? '1080' : '720'}`
  if (mode === 'r2v') return resolution === '1080' ? '1080' : '720'
  if (mode === 'extend') {
    const d = Math.min(OMNI_NXBOT_DURATION.max, Math.max(OMNI_NXBOT_DURATION.min, Math.round(duration) || OMNI_NXBOT_DURATION.default))
    return `${d}-1080`
  }
  const d = Math.min(OMNI_NXBOT_DURATION.max, Math.max(OMNI_NXBOT_DURATION.min, Math.round(duration) || OMNI_NXBOT_DURATION.default))
  return `${d}-${resolution === '1080' ? '1080' : '720'}`
}

export function omniNxbotParseQuality(
  value: string,
): { duration: number; resolution: string } {
  const m = /^(\d+)-(720|1080)$/.exec(value || '')
  if (m) return { duration: Number(m[1]), resolution: m[2] }
  if (value === '1080' || value === '720') {
    return { duration: OMNI_NXBOT_DURATION.default, resolution: value }
  }
  return { duration: OMNI_NXBOT_DURATION.default, resolution: '720' }
}

/**
 * Alasan belum bisa generate untuk Omni Nxbot (prompt/media), bahasa
 * Indonesia sederhana. Null = siap. Prompt Extend opsional.
 */
export function omniNxbotValidate(
  mode: OmniNxbotMode,
  prompt: string,
  imageCount: number,
  videoCount: number,
): string | null {
  const meta = omniNxbotModeMeta(mode)
  if (videoCount < meta.minVideos) {
    return mode === 'extend'
      ? 'Lampirkan dulu 1 video sumber yang mau dilanjutkan di langkah 6.'
      : 'Lampirkan dulu 1 video referensi di langkah 6.'
  }
  if (videoCount > meta.maxVideos) {
    return `Mode ${meta.labelId} menerima maks ${meta.maxVideos} video (sekarang ${videoCount}). Hapus video berlebih dulu.`
  }
  if (imageCount < meta.minImages) {
    return meta.minImages === meta.maxImages
      ? `Lampirkan dulu tepat ${meta.minImages} foto di langkah 6.`
      : `Lampirkan dulu ${meta.minImages}–${meta.maxImages} foto di langkah 6 (sekarang ${imageCount}).`
  }
  if (imageCount > meta.maxImages) {
    return meta.maxImages === 0
      ? `Mode ${meta.labelId} tidak memakai foto — hapus foto yang terlampir dulu.`
      : `Mode ${meta.labelId} menerima maks ${meta.maxImages} foto (sekarang ${imageCount}). Hapus foto berlebih dulu.`
  }
  if (!meta.promptOptional && !prompt.trim()) {
    return 'Tulis prompt dulu di langkah 7 — deskripsi video yang kamu mau.'
  }
  return null
}

/**
 * Penanda payload estafet Omni Flash 1.2. Payload ini hanya untuk antrean
 * server (orchestrator) jalur kunci server: `model: 'omni_flash'` adalah
 * penanda internal enqueue/router agar job selalu dilayani sesi cookie
 * server. Field ini TIDAK pernah diteruskan ke upstream (omni_flash adalah
 * model default upstream untuk /api/v1/generate).
 */
export const OMNI_FLASH_ESTAFET_MODEL = 'omni_flash' as const

export interface OmniFlashEstafetPayload {
  model: typeof OMNI_FLASH_ESTAFET_MODEL
  mode: OmniNxbotMode
  prompt: string
  media?: string[]
  aspect_ratio?: '16:9' | '9:16'
  resolution?: number
  duration?: number
}

/**
 * Bangun payload estafet Omni Flash 1.2 dari nilai UI yang SUDAH siap
 * (prompt sudah termasuk teksnya, media sudah terkompresi + ter-encode
 * base64 dengan urutan sesuai mode). Resolusi tidak dikirim untuk Extend
 * (hasil selalu 1080p) dan durasi tidak dikirim untuk Reference (mengikuti
 * video sumber). Server memvalidasi ulang payload ini dengan validator
 * yang sama sebelum masuk antrean.
 *
 * Prompt Extend boleh kosong di UI, tapi payload estafet tidak boleh:
 * prompt kosong diganti prompt kelanjutan bawaan (shared/nexabotOmniExtend)
 * supaya antrean server tidak menolaknya sebagai prompt wajib.
 */
export function buildOmniFlashEstafetPayload(input: {
  mode: OmniNxbotMode
  prompt: string
  media?: string[]
  aspectRatio?: string | null
  resolution?: number | string | null
  duration?: number | null
}): OmniFlashEstafetPayload {
  const payload: OmniFlashEstafetPayload = {
    model: OMNI_FLASH_ESTAFET_MODEL,
    mode: input.mode,
    prompt: input.mode === 'extend'
      ? omniExtendPromptOrDefault(input.prompt)
      : input.prompt.trim(),
  }
  if (input.media?.length) payload.media = [...input.media]
  if (input.aspectRatio === '16:9' || input.aspectRatio === '9:16') {
    payload.aspect_ratio = input.aspectRatio
  }
  if (input.mode !== 'extend') {
    const resolution = Number(String(input.resolution ?? '').replace(/p$/i, ''))
    payload.resolution = resolution === 1080 ? 1080 : 720
  }
  if (input.mode !== 'r2v') {
    const duration = Math.round(Number(input.duration))
    payload.duration = Number.isFinite(duration)
      ? Math.min(OMNI_NXBOT_DURATION.max, Math.max(OMNI_NXBOT_DURATION.min, duration))
      : OMNI_NXBOT_DURATION.default
  }
  return payload
}

/** True bila payload adalah payload estafet Omni Flash 1.2 (cookie-only). */
export function isOmniFlashEstafetPayload(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const model = (raw as Record<string, unknown>).model
  return typeof model === 'string' && model.trim().toLowerCase() === OMNI_FLASH_ESTAFET_MODEL
}

export type OmniNxbotCostKind = 'admin' | 'unlimited' | 'saldo' | 'api-key-sendiri'

/**
 * Biaya yang SEBENARNYA dibayar member. Kredit upstream (0,3/0,2 cr)
 * adalah biaya akun server, bukan potongan wallet member, jadi tidak
 * pernah jadi label biaya utama di sini.
 */
export function omniNxbotCostLabel(kind: OmniNxbotCostKind, priceRp: number): string {
  if (kind === 'admin') return 'Gratis (admin)'
  if (kind === 'unlimited') return 'Gratis · Paket Unlimited'
  if (kind === 'api-key-sendiri') return 'API key sendiri'
  return `Saldo Rp${priceRp.toLocaleString('id-ID')}`
}
