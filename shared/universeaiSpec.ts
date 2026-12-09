// ─── ARKX Studio (api.universeai.id/v1) — katalog model video MVP ────────────
// Sumber kebenaran tunggal spesifikasi + harga untuk relay server, wallet,
// dan katalog UI Image to Video. Harga & isian disalin dari GET /models live
// (dicek 9 Des 2026, saldo akun operator). Upstream bisa berubah kapan saja
// (model maintenance hilang dari /models) — relay tetap menolak combo yang
// tidak ada di katalog ini, dan error upstream diteruskan apa adanya.
//
// MVP sengaja hanya mode teks/foto/frame (tanpa video-to-video, extend, r2v,
// motion control, gambar, dan musik) supaya jalur wallet + polling teruji
// dulu sebelum diperluas.

export interface UniverseAiModeSpec {
  /** Nilai `mode` upstream. */
  value: string
  label: string
  minImages: number
  maxImages: number
  promptRequired: boolean
  /** Durasi khusus mode; null = durations level model. */
  durations?: string[] | null
}

export interface UniverseAiPrice {
  mode: string
  duration: string
  resolution: string
  price: number
}

export interface UniverseAiModelSpec {
  id: string
  name: string
  stable: boolean
  promptMax: number
  durations: string[]
  resolutions: string[]
  aspects: string[]
  defaults: { duration: string; resolution: string; aspect: string }
  /** false = durasi tetap di upstream (omni/muse): jangan kirim `duration`. */
  sendDuration: boolean
  modes: UniverseAiModeSpec[]
  prices: UniverseAiPrice[]
}

const t2v = (value = 'text-to-video'): UniverseAiModeSpec => ({
  value, label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true,
})
const i2v = (minImages: number, maxImages: number, durations?: string[] | null): UniverseAiModeSpec => ({
  value: 'image-to-video', label: 'Foto ke Video', minImages, maxImages, promptRequired: true, durations,
})
const fef = (minImages: number, maxImages: number, durations?: string[] | null): UniverseAiModeSpec => ({
  value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages, maxImages, promptRequired: true, durations,
})

const seedancePrices = (p480_15: number, p720_15: number, p480_30: number, p720_30: number, modes: string[]): UniverseAiPrice[] =>
  modes.flatMap((mode) => [
    { mode, duration: '15', resolution: '480p', price: p480_15 },
    ...(p720_15 ? [{ mode, duration: '15', resolution: '720p', price: p720_15 }] : []),
    { mode, duration: '30', resolution: '480p', price: p480_30 },
    ...(p720_30 ? [{ mode, duration: '30', resolution: '720p', price: p720_30 }] : []),
  ])

const ASPECTS_6 = ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9']
const ASPECTS_2 = ['9:16', '16:9']

export const UNIVERSEAI_MODELS: Record<string, UniverseAiModelSpec> = {
  seedance_pro_video: {
    id: 'seedance_pro_video', name: 'Seedance 2.5 Pro', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_6,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10), fef(1, 2), t2v()],
    prices: seedancePrices(11700, 21600, 19800, 39600, ['image-to-video', 'first-end-frame', 'text-to-video']),
  },
  seedance_video: {
    id: 'seedance_video', name: 'Seedance 2.5 Video', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p'], aspects: ASPECTS_6,
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10), fef(1, 2), t2v()],
    prices: seedancePrices(11700, 0, 19800, 0, ['image-to-video', 'first-end-frame', 'text-to-video']),
  },
  seedance_official: {
    id: 'seedance_official', name: 'Seedance 2.5 Official', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 15), t2v()],
    prices: seedancePrices(9450, 10350, 17550, 18450, ['image-to-video', 'text-to-video']),
  },
  seedance_flash_plus: {
    id: 'seedance_flash_plus', name: 'Seedance 2.5 Flash Plus', stable: true, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_6,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10)],
    prices: seedancePrices(7650, 13950, 13050, 24750, ['image-to-video']),
  },
  seedance_pro_30s: {
    id: 'seedance_pro_30s', name: 'Seedance 2.5 Flash', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10), t2v()],
    prices: seedancePrices(6750, 7650, 12150, 13050, ['image-to-video', 'text-to-video']),
  },
  seedance_2_15s: {
    id: 'seedance_2_15s', name: 'Seedance 2.0 15s', stable: false, promptMax: 2000,
    durations: ['15'], resolutions: ['720p'], aspects: ['9:16', '16:9', '1:1', '4:3'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 1)],
    prices: [{ mode: 'image-to-video', duration: '15', resolution: '720p', price: 3600 }],
  },
  wan_30_std: {
    id: 'wan_30_std', name: 'WAN 3.0 Premium', stable: true, promptMax: 4500,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [
      fef(0, 2, ['30']),
      { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 9, promptRequired: true },
    ],
    prices: [
      { mode: 'first-end-frame', duration: '30', resolution: '480p', price: 10800 },
      { mode: 'first-end-frame', duration: '30', resolution: '720p', price: 13500 },
      { mode: 'image-to-video', duration: '15', resolution: '480p', price: 8100 },
      { mode: 'image-to-video', duration: '15', resolution: '720p', price: 10800 },
      { mode: 'image-to-video', duration: '30', resolution: '480p', price: 10800 },
      { mode: 'image-to-video', duration: '30', resolution: '720p', price: 13500 },
    ],
  },
  wan_30_prime: {
    id: 'wan_30_prime', name: 'WAN 3.0 Prime 30s', stable: false, promptMax: 4500,
    durations: ['30'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '30', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [fef(0, 2)],
    prices: [
      { mode: 'first-end-frame', duration: '30', resolution: '480p', price: 6750 },
      { mode: 'first-end-frame', duration: '30', resolution: '720p', price: 7650 },
    ],
  },
  wan3_ref_720p: {
    id: 'wan3_ref_720p', name: 'WAN 3.0 Reference 30s', stable: false, promptMax: 5000,
    durations: ['30'], resolutions: ['720p'], aspects: ASPECTS_2,
    defaults: { duration: '30', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 9, ['30'])],
    prices: [{ mode: 'image-to-video', duration: '30', resolution: '720p', price: 8100 }],
  },
  wan_30_pro: {
    id: 'wan_30_pro', name: 'WAN 3.0 Pro', stable: false, promptMax: 15000,
    durations: ['30'], resolutions: ['480p', '1080p'], aspects: ASPECTS_2,
    defaults: { duration: '30', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 9, ['30']), t2v()],
    prices: [
      { mode: 'image-to-video', duration: '30', resolution: '480p', price: 7200 },
      { mode: 'image-to-video', duration: '30', resolution: '1080p', price: 10350 },
      { mode: 'text-to-video', duration: '30', resolution: '480p', price: 7200 },
      { mode: 'text-to-video', duration: '30', resolution: '1080p', price: 10350 },
    ],
  },
  wan_30_lite: {
    id: 'wan_30_lite', name: 'WAN 3.0 Lite 14s', stable: false, promptMax: 20000,
    durations: ['14'], resolutions: ['480p'], aspects: ASPECTS_2,
    defaults: { duration: '14', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 9)],
    prices: [{ mode: 'image-to-video', duration: '14', resolution: '480p', price: 4500 }],
  },
  wan30_premium_spicy: {
    id: 'wan30_premium_spicy', name: 'WAN 3.0 Premium Spicy', stable: true, promptMax: 20000,
    durations: ['15', '30'], resolutions: ['480p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10)],
    prices: [
      { mode: 'image-to-video', duration: '15', resolution: '480p', price: 13500 },
      { mode: 'image-to-video', duration: '30', resolution: '480p', price: 27000 },
    ],
  },
  kling_40: {
    id: 'kling_40', name: 'Kling 4 Flash', stable: false, promptMax: 20000,
    durations: ['20', '15'], resolutions: ['720p', '1080p'], aspects: ASPECTS_2,
    defaults: { duration: '20', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [
      { value: 'subject', label: 'Foto Subjek ke Video', minImages: 1, maxImages: 1, promptRequired: true, durations: ['20'] },
      i2v(2, 9, ['15']),
      t2v(),
      fef(2, 2, ['20']),
    ],
    prices: [
      { mode: 'subject', duration: '20', resolution: '720p', price: 6300 },
      { mode: 'subject', duration: '20', resolution: '1080p', price: 7650 },
      { mode: 'image-to-video', duration: '15', resolution: '720p', price: 6300 },
      { mode: 'image-to-video', duration: '15', resolution: '1080p', price: 7650 },
      { mode: 'text-to-video', duration: '20', resolution: '720p', price: 6300 },
      { mode: 'text-to-video', duration: '20', resolution: '1080p', price: 7650 },
      { mode: 'first-end-frame', duration: '20', resolution: '720p', price: 6300 },
      { mode: 'first-end-frame', duration: '20', resolution: '1080p', price: 7650 },
    ],
  },
  kling4_720p: {
    id: 'kling4_720p', name: 'Kling 4.0', stable: false, promptMax: 5000,
    durations: ['15', '20'], resolutions: ['720p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [
      i2v(1, 10, ['15']),
      { value: 'subject', label: 'Foto Subjek ke Video', minImages: 1, maxImages: 1, promptRequired: true, durations: ['20'] },
      { ...t2v(), durations: ['20'] },
      fef(2, 2, ['20']),
    ],
    prices: [
      { mode: 'image-to-video', duration: '15', resolution: '720p', price: 6300 },
      { mode: 'subject', duration: '20', resolution: '720p', price: 6300 },
      { mode: 'text-to-video', duration: '20', resolution: '720p', price: 6300 },
      { mode: 'first-end-frame', duration: '20', resolution: '720p', price: 6300 },
    ],
  },
  omni_flash_i2v: {
    id: 'omni_flash_i2v', name: 'OmniFlash 1.2', stable: true, promptMax: 5000,
    durations: ['15 detik'], resolutions: ['720p', '1080p'], aspects: ASPECTS_2,
    defaults: { duration: '15 detik', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [
      { value: 't2v', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true },
      { value: 'sfv', label: 'Frame Awal ke Video', minImages: 1, maxImages: 1, promptRequired: true },
      { value: 'i2v', label: 'Foto ke Video', minImages: 1, maxImages: 3, promptRequired: true },
    ],
    prices: ['t2v', 'sfv', 'i2v'].flatMap((mode) => [
      { mode, duration: '15 detik', resolution: '720p', price: 540 },
      { mode, duration: '15 detik', resolution: '1080p', price: 540 },
    ]),
  },
  muse_ai: {
    id: 'muse_ai', name: 'MuseAI Video 10s', stable: true, promptMax: 7000,
    durations: ['10 detik'], resolutions: ['720p'], aspects: ['auto', '9:16', '16:9'],
    defaults: { duration: '10 detik', resolution: '720p', aspect: 'auto' }, sendDuration: false,
    modes: [i2v(1, 4)],
    prices: [{ mode: 'image-to-video', duration: '10 detik', resolution: '720p', price: 180 }],
  },
}

/** Kunci combo yang dibayar wallet: `<apiModel>|<mode>|<durasi>|<resolusi>`. */
export function universeAiComboKey(apiModel: string, mode: string, duration: string, resolution: string): string {
  return `${apiModel}|${mode}|${duration}|${resolution}`
}

export const UNIVERSEAI_MODEL_PRICES: Record<string, number> = Object.fromEntries(
  Object.values(UNIVERSEAI_MODELS).flatMap((m) =>
    m.prices.map((p) => [universeAiComboKey(m.id, p.mode, p.duration, p.resolution), p.price] as const),
  ),
)

export const UNIVERSEAI_DEFAULT_CHARGE = 1000

export interface UniverseAiCombo {
  apiModel: string
  mode: string
  duration: string
  resolution: string
  price: number
}

export function parseUniverseAiComboKey(key: string | null | undefined): UniverseAiCombo | null {
  const parts = String(key || '').trim().split('|')
  if (parts.length !== 4) return null
  const [apiModel, mode, duration, resolution] = parts
  const price = getUniverseAiPrice(apiModel, mode, duration, resolution)
  return price == null ? null : { apiModel, mode, duration, resolution, price }
}

export function getUniverseAiPrice(apiModel: string, mode: string, duration: string, resolution: string): number | null {
  const spec = UNIVERSEAI_MODELS[apiModel]
  if (!spec) return null
  return spec.prices.find((p) => p.mode === mode && p.duration === duration && p.resolution === resolution)?.price ?? null
}

export function getUniverseAiModeSpec(apiModel: string, mode: string): UniverseAiModeSpec | undefined {
  return UNIVERSEAI_MODELS[apiModel]?.modes.find((m) => m.value === mode)
}

/** Durasi yang berlaku untuk satu mode (khusus mode menang atas level model). */
export function universeAiModeDurations(spec: UniverseAiModelSpec, mode: UniverseAiModeSpec): string[] {
  return mode.durations && mode.durations.length > 0 ? mode.durations : spec.durations
}

export interface UniverseAiCatalogEntry {
  /** Nilai model di UI: `ua:<apiModel>:<mode>`. */
  value: string
  apiModel: string
  mode: string
  label: string
  name: string
  stable: boolean
  minPrice: number
  combos: UniverseAiPrice[]
}

/** Satu entri katalog UI per (model, mode) — mode terkunci di pilihan model. */
export function universeAiCatalogEntries(): UniverseAiCatalogEntry[] {
  return Object.values(UNIVERSEAI_MODELS).flatMap((spec) =>
    spec.modes.map((mode) => {
      const combos = spec.prices.filter((p) => p.mode === mode.value)
      return {
        value: `ua:${spec.id}:${mode.value}`,
        apiModel: spec.id,
        mode: mode.value,
        label: `${spec.name} — ${mode.label}`,
        name: spec.name,
        stable: spec.stable,
        minPrice: combos.length ? Math.min(...combos.map((c) => c.price)) : UNIVERSEAI_DEFAULT_CHARGE,
        combos,
      }
    }),
  )
}

/** Parse nilai model UI `ua:<apiModel>:<mode>` → spec model + mode. */
export function parseUniverseAiModelValue(value: string): { spec: UniverseAiModelSpec; mode: UniverseAiModeSpec } | null {
  const m = /^ua:([^:]+):(.+)$/.exec(String(value || '').trim())
  if (!m) return null
  const spec = UNIVERSEAI_MODELS[m[1]]
  const mode = spec?.modes.find((x) => x.value === m[2])
  return spec && mode ? { spec, mode } : null
}
