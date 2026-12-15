// ─── ARKX Studio (api.universeai.id/v1) — katalog model video MVP ────────────
// Sumber kebenaran tunggal spesifikasi + harga untuk relay server, wallet,
// dan katalog UI Image to Video. Harga & isian disalin dari GET /models live
// (dicek 9 Des 2026, saldo akun operator). Upstream bisa berubah kapan saja
// (model maintenance hilang dari /models) — relay tetap menolak combo yang
// tidak ada di katalog ini, dan error upstream diteruskan apa adanya.
//
// Fase 1: mode teks/foto/frame. Fase 2 (9 Des 2026): video-to-video, extend,
// r2v, motion control, dan upscale. Fase 3: model gambar (Image Studio).
// Fase 4: model musik Suno/cover (Music Studio). Fase 5: HappyWAN 4.0 &
// Prime dengan harga per detik dari GET /models (per_second): total =
// harga 2 detik pertama + tarif/detik × (detik tertagih − 2).
// Audit harga 9 Des 2026 terhadap GET /models live: TANPA MARKUP — semua
// harga di file ini = harga live apa adanya. Model yang hilang dari
// /models (maintenance) dibuang dari katalog; model baru live ditambahkan
// dengan harga live-nya.

export interface UniverseAiModeSpec {
  /** Nilai `mode` upstream. */
  value: string
  label: string
  minImages: number
  maxImages: number
  promptRequired: boolean
  /** Durasi khusus mode; null = durations level model. */
  durations?: string[] | null
  /** Kebutuhan video referensi mode ini; undefined = mode tidak menerima video. */
  video?: 'required' | 'optional' | null
  /** Kebutuhan audio referensi mode ini (cover); undefined = tidak menerima audio. */
  audio?: 'required' | 'optional' | null
  /** false = aspek tidak dikirim untuk mode ini (edit video mengikuti sumber). */
  aspectUsed?: boolean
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
  /** Jenis generate upstream; undefined = video (model lama). */
  kind?: 'video' | 'image' | 'audio'
  stable: boolean
  promptMax: number
  durations: string[]
  resolutions: string[]
  aspects: string[]
  defaults: { duration: string; resolution: string; aspect: string }
  /** false = durasi tetap di upstream (omni/muse): jangan kirim `duration`. */
  sendDuration: boolean
  /** Kemampuan musik (kind audio): lirik/TTS judul/style dari GET /models. */
  music?: { lyrics?: boolean; lyricsMax?: number; title?: boolean; styleMax?: number }
  /**
   * Mode edit yang ditagih per detik dari durasi video sumber ×2 (HappyWAN).
   * `duration` yang dikirim klien = detik tertagih (genap, dari pengukuran
   * video sumber) untuk memilih combo harga; relay membuangnya sebelum
   * diteruskan ke upstream karena upstream mengabaikannya.
   */
  editMode?: string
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
const v2v = (minImages: number, maxImages: number, durations?: string[] | null): UniverseAiModeSpec => ({
  value: 'video-to-video', label: 'Video ke Video', minImages, maxImages, promptRequired: true, video: 'required', durations,
})
const motionMode = (): UniverseAiModeSpec => ({
  value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, video: 'required',
})

const seedancePrices = (p480_15: number, p720_15: number, p480_30: number, p720_30: number, modes: string[]): UniverseAiPrice[] =>
  modes.flatMap((mode) => [
    { mode, duration: '15', resolution: '480p', price: p480_15 },
    ...(p720_15 ? [{ mode, duration: '15', resolution: '720p', price: p720_15 }] : []),
    { mode, duration: '30', resolution: '480p', price: p480_30 },
    ...(p720_30 ? [{ mode, duration: '30', resolution: '720p', price: p720_30 }] : []),
  ])

const ASPECTS_6 = ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9']
const ASPECTS_HAPPY = ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4']
/** Durasi teks/foto/frame HappyWAN: 2–45 detik. */
const HAPPY_DURATIONS = Array.from({ length: 44 }, (_, i) => String(i + 2))
/** Detik tertagih mode edit: 2× sumber (genap 2–90). */
const EDIT_BILLED_DURATIONS = Array.from({ length: 45 }, (_, i) => String((i + 1) * 2))

interface PerSecondRate { resolution: string; first: number; per: number }

/** Combo harga per detik: mode biasa memakai durasinya sendiri; mode edit memakai detik tertagih. */
function perSecondPrices(modes: string[], rates: PerSecondRate[], editMode: string): UniverseAiPrice[] {
  return modes.flatMap((mode) => {
    const durations = mode === editMode ? EDIT_BILLED_DURATIONS : HAPPY_DURATIONS
    return durations.flatMap((duration) => {
      const d = Number(duration)
      return rates.map((r) => ({ mode, duration, resolution: r.resolution, price: r.first + r.per * (d - 2) }))
    })
  })
}

function happyModes(): UniverseAiModeSpec[] {
  return [
    t2v(),
    { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 50, promptRequired: true, audio: 'optional' },
    fef(1, 2),
    {
      value: 'video-to-video', label: 'Edit Video', minImages: 0, maxImages: 50,
      promptRequired: true, video: 'required', audio: 'optional', aspectUsed: false,
      durations: EDIT_BILLED_DURATIONS,
    },
  ]
}
const ASPECTS_2 = ['9:16', '16:9']

export const UNIVERSEAI_MODELS: Record<string, UniverseAiModelSpec> = {
  seedance_pro_video: {
    id: 'seedance_pro_video', name: 'Seedance 2.5 Pro', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_6,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10), fef(1, 2), t2v(), v2v(0, 10)],
    prices: [...seedancePrices(11700, 21600, 19800, 39600, ['image-to-video', 'first-end-frame', 'text-to-video']), ...seedancePrices(19800, 39600, 36000, 76500, ['video-to-video'])],
  },
  seedance_video: {
    id: 'seedance_video', name: 'Seedance 2.5 Video', stable: true, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p'], aspects: ASPECTS_6,
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10), fef(1, 2), t2v(), v2v(0, 10)],
    prices: [...seedancePrices(11700, 0, 19800, 0, ['image-to-video', 'first-end-frame', 'text-to-video']), ...seedancePrices(19800, 0, 36000, 0, ['video-to-video'])],
  },
  seedance_official: {
    id: 'seedance_official', name: 'Seedance 2.5 Official', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 15), t2v(), v2v(0, 15)],
    prices: [...seedancePrices(9450, 10350, 17550, 18450, ['image-to-video', 'text-to-video']), ...seedancePrices(13500, 14850, 25650, 27000, ['video-to-video'])],
  },
  seedance_flash_plus: {
    id: 'seedance_flash_plus', name: 'Seedance 2.5 Flash Plus', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_6,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10)],
    prices: seedancePrices(7650, 13950, 13050, 24750, ['image-to-video']),
  },
  seedance_pro_30s: {
    id: 'seedance_pro_30s', name: 'Seedance 2.5 Flash', stable: true, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10), t2v(), v2v(0, 10)],
    prices: [...seedancePrices(6750, 7650, 12150, 13050, ['image-to-video', 'text-to-video']), ...seedancePrices(9450, 10800, 17550, 18900, ['video-to-video'])],
  },
  seedance_2_15s: {
    id: 'seedance_2_15s', name: 'Seedance 2.0 15s', stable: false, promptMax: 2000,
    durations: ['15'], resolutions: ['720p'], aspects: ['9:16', '16:9', '1:1', '4:3'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 1)],
    prices: [{ mode: 'image-to-video', duration: '15', resolution: '720p', price: 3600 }],
  },
  wan_30_std: {
    id: 'wan_30_std', name: 'WAN 3.0 Premium', stable: false, promptMax: 4500,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [
      fef(0, 2, ['30']),
      { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 9, promptRequired: true, video: 'optional' },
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
    id: 'wan3_ref_720p', name: 'WAN 3.0 Reference 30s', stable: true, promptMax: 5000,
    durations: ['30'], resolutions: ['720p'], aspects: ASPECTS_2,
    defaults: { duration: '30', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 9, ['30']), v2v(0, 9, ['15'])],
    prices: [
      { mode: 'image-to-video', duration: '30', resolution: '720p', price: 8100 },
      { mode: 'video-to-video', duration: '15', resolution: '720p', price: 6750 },
    ],
  },
  wan_30_pro: {
    id: 'wan_30_pro', name: 'WAN 3.0 Pro', stable: false, promptMax: 15000,
    durations: ['30', '14'], resolutions: ['480p', '1080p'], aspects: ASPECTS_2,
    defaults: { duration: '30', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 9, ['30']), { ...t2v(), durations: ['30'] }, v2v(0, 9, ['14'])],
    prices: [
      { mode: 'image-to-video', duration: '30', resolution: '480p', price: 7200 },
      { mode: 'image-to-video', duration: '30', resolution: '1080p', price: 10350 },
      { mode: 'text-to-video', duration: '30', resolution: '480p', price: 7200 },
      { mode: 'text-to-video', duration: '30', resolution: '1080p', price: 10350 },
      { mode: 'video-to-video', duration: '14', resolution: '480p', price: 7200 },
      { mode: 'video-to-video', duration: '14', resolution: '1080p', price: 10350 },
    ],
  },
  wan_30_lite: {
    id: 'wan_30_lite', name: 'WAN 3.0 Lite 14s', stable: false, promptMax: 20000,
    durations: ['14'], resolutions: ['480p'], aspects: ASPECTS_2,
    defaults: { duration: '14', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 9), v2v(0, 9)],
    prices: [
      { mode: 'image-to-video', duration: '14', resolution: '480p', price: 4500 },
      { mode: 'video-to-video', duration: '14', resolution: '480p', price: 5400 },
    ],
  },
  // Kling 4 (dulu "Kling 4 Flash", id tidak berubah): subject/i2v/t2v kini
  // 15/30 detik (20 dihapus); video-to-video 14/29 (video acuan lebih panjang
  // dipotong upstream ke durasi pilihan); first-end-frame DIHAPUS upstream.
  kling_40: {
    id: 'kling_40', name: 'Kling 4', stable: false, promptMax: 20000,
    durations: ['15', '30', '14', '29'], resolutions: ['720p', '1080p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [
      { value: 'subject', label: 'Foto Subjek ke Video', minImages: 1, maxImages: 1, promptRequired: true, durations: ['15', '30'] },
      i2v(2, 9, ['15', '30']),
      { ...t2v(), durations: ['15', '30'] },
      v2v(0, 9, ['14', '29']),
    ],
    prices: [
      { mode: 'subject', duration: '15', resolution: '720p', price: 6300 },
      { mode: 'subject', duration: '15', resolution: '1080p', price: 7650 },
      { mode: 'subject', duration: '30', resolution: '720p', price: 12600 },
      { mode: 'subject', duration: '30', resolution: '1080p', price: 13950 },
      { mode: 'image-to-video', duration: '15', resolution: '720p', price: 6300 },
      { mode: 'image-to-video', duration: '15', resolution: '1080p', price: 7650 },
      { mode: 'image-to-video', duration: '30', resolution: '720p', price: 12600 },
      { mode: 'image-to-video', duration: '30', resolution: '1080p', price: 13950 },
      { mode: 'text-to-video', duration: '15', resolution: '720p', price: 6300 },
      { mode: 'text-to-video', duration: '15', resolution: '1080p', price: 7650 },
      { mode: 'text-to-video', duration: '30', resolution: '720p', price: 12600 },
      { mode: 'text-to-video', duration: '30', resolution: '1080p', price: 13950 },
      { mode: 'video-to-video', duration: '14', resolution: '720p', price: 6300 },
      { mode: 'video-to-video', duration: '14', resolution: '1080p', price: 7650 },
      { mode: 'video-to-video', duration: '29', resolution: '720p', price: 12600 },
      { mode: 'video-to-video', duration: '29', resolution: '1080p', price: 13950 },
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
      { value: 'extend', label: 'Perpanjang Video', minImages: 0, maxImages: 0, promptRequired: false, video: 'required' },
    ],
    prices: ['t2v', 'sfv', 'i2v', 'extend'].flatMap((mode) => [
      { mode, duration: '15 detik', resolution: '720p', price: 540 },
      { mode, duration: '15 detik', resolution: '1080p', price: 540 },
    ]),
  },
  muse_ai: {
    id: 'muse_ai', name: 'MuseAI Video 10s', stable: false, promptMax: 7000,
    durations: ['10 detik'], resolutions: ['720p'], aspects: ['auto', '9:16', '16:9'],
    defaults: { duration: '10 detik', resolution: '720p', aspect: 'auto' }, sendDuration: false,
    modes: [i2v(1, 4)],
    prices: [{ mode: 'image-to-video', duration: '10 detik', resolution: '720p', price: 180 }],
  },
  magi_2: {
    id: 'magi_2', name: 'MAGI 2', stable: false, promptMax: 15000,
    durations: ['30'], resolutions: ['1080p'], aspects: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '30', resolution: '1080p', aspect: '16:9' }, sendDuration: true,
    modes: [i2v(1, 10), v2v(0, 10), t2v()],
    prices: ['image-to-video', 'video-to-video', 'text-to-video'].map((mode) => ({ mode, duration: '30', resolution: '1080p', price: 39600 })),
  },
  wan30_std_refvideo: {
    id: 'wan30_std_refvideo', name: 'WAN 3.0 Video Edit 15s', stable: false, promptMax: 20000,
    durations: ['15 detik'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '15 detik', resolution: '480p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'video-to-video', label: 'Referensi ke Video', minImages: 1, maxImages: 10, promptRequired: true, video: 'required' }],
    prices: [
      { mode: 'video-to-video', duration: '15 detik', resolution: '480p', price: 4950 },
      { mode: 'video-to-video', duration: '15 detik', resolution: '720p', price: 5850 },
    ],
  },
  wan30_prime_spicy: {
    id: 'wan30_prime_spicy', name: 'WAN 3.0 Prime Spicy', stable: false, promptMax: 15000,
    durations: ['20', '30'], resolutions: ['480p', '720p'], aspects: ASPECTS_2,
    defaults: { duration: '20', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10)],
    prices: [
      { mode: 'image-to-video', duration: '20', resolution: '480p', price: 22950 },
      { mode: 'image-to-video', duration: '20', resolution: '720p', price: 24300 },
      { mode: 'image-to-video', duration: '30', resolution: '480p', price: 25200 },
      { mode: 'image-to-video', duration: '30', resolution: '720p', price: 27000 },
    ],
  },
  mmx_h3_spicy: {
    id: 'mmx_h3_spicy', name: 'Minimax H3 Video', stable: false, promptMax: 5000,
    durations: ['15'], resolutions: ['720p', '1080p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [
      i2v(1, 9),
      t2v(),
      { value: 'subject', label: 'Konsisten Karakter', minImages: 1, maxImages: 1, promptRequired: true },
      fef(2, 2),
    ],
    prices: ['image-to-video', 'text-to-video', 'subject', 'first-end-frame'].flatMap((mode) => [
      { mode, duration: '15', resolution: '720p', price: 4950 },
      { mode, duration: '15', resolution: '1080p', price: 5850 },
    ]),
  },
  minimaxh3_spicy: {
    id: 'minimaxh3_spicy', name: 'Minimax H3 Spicy', stable: true, promptMax: 20000,
    durations: ['15'], resolutions: ['pro_05m', 'pro_075m', 'max_05m', 'max_075m'], aspects: ['9:16', '16:9', '1:1'],
    defaults: { duration: '15', resolution: 'pro_05m', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10)],
    prices: [
      { mode: 'image-to-video', duration: '15', resolution: 'pro_05m', price: 2700 },
      { mode: 'image-to-video', duration: '15', resolution: 'pro_075m', price: 4500 },
      { mode: 'image-to-video', duration: '15', resolution: 'max_05m', price: 4500 },
      { mode: 'image-to-video', duration: '15', resolution: 'max_075m', price: 8100 },
    ],
  },
  omni_flash_r2v: {
    id: 'omni_flash_r2v', name: 'Omni Flash Referens', stable: false, promptMax: 5000,
    durations: ['10 detik'], resolutions: ['720p'], aspects: ASPECTS_2,
    defaults: { duration: '10 detik', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'r2v', label: 'Referensi ke Video', minImages: 1, maxImages: 1, promptRequired: true, video: 'required' }],
    prices: [{ mode: 'r2v', duration: '10 detik', resolution: '720p', price: 630 }],
  },
  nonax_motion_30s: {
    id: 'nonax_motion_30s', name: 'Nonax Motion 30S', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '1080p', price: 4500 }],
  },
  kling_mc_26_std: {
    id: 'kling_mc_26_std', name: 'Kling 2.6 MC Std', stable: false, promptMax: 2000,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['720p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '720p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '720p', price: 1800 }],
  },
  kling_mc_26_pro: {
    id: 'kling_mc_26_pro', name: 'Kling 2.6 MC Pro', stable: false, promptMax: 2000,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '1080p', price: 2250 }],
  },
  kmc_30_pro: {
    id: 'kmc_30_pro', name: 'Kling Motion 3.0 Pro', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '1080p', price: 4500 }],
  },
  kmc_26_pro: {
    id: 'kmc_26_pro', name: 'Kling Motion 2.6 Pro', stable: true, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '1080p', price: 3600 }],
  },
  kmc_30_std: {
    id: 'kmc_30_std', name: 'Kling Motion 3.0 Standard', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['720p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '720p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '720p', price: 3600 }],
  },
  kmc_26_std: {
    id: 'kmc_26_std', name: 'Kling Motion 2.6 Standard', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['720p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '720p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '720p', price: 2700 }],
  },
  motion_control_pro: {
    id: 'motion_control_pro', name: 'Motion Control v3 pro', stable: false, promptMax: 2000,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '1080p', price: 4500 }],
  },
  motion_control_std: {
    id: 'motion_control_std', name: 'Kling MC Std', stable: true, promptMax: 2000,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['720p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '720p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '720p', price: 2700 }],
  },
  motion_hd_plus: {
    id: 'motion_hd_plus', name: 'Motion Control HD+ 1080p', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: ASPECTS_2,
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: '9:16' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '1080p', price: 4500 }],
  },
  motion_control_15s: {
    id: 'motion_control_15s', name: 'Motion Control 15s', stable: true, promptMax: 2000,
    durations: ['15 detik'], resolutions: ['720p'], aspects: ASPECTS_2,
    defaults: { duration: '15 detik', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: '15 detik', resolution: '720p', price: 1800 }],
  },
  video_upscale: {
    id: 'video_upscale', name: 'Upscale Video', stable: true, promptMax: 2000,
    durations: ['Ikut video'], resolutions: ['1080p', '4K'], aspects: ['auto'],
    defaults: { duration: 'Ikut video', resolution: '1080p', aspect: 'auto' }, sendDuration: false,
    modes: [{ value: 'upscale', label: 'Upscale Video', minImages: 0, maxImages: 0, promptRequired: false, video: 'required' }],
    prices: [
      { mode: 'upscale', duration: 'Ikut video', resolution: '1080p', price: 1800 },
      { mode: 'upscale', duration: 'Ikut video', resolution: '4K', price: 3600 },
    ],
  },

  hq_seedream_5_pro: {
    id: 'hq_seedream_5_pro', name: 'Seedream 5.0 Pro', kind: 'image', stable: true, promptMax: 3000,
    durations: [], resolutions: [], aspects: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '', resolution: '', aspect: '1:1' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 10, promptRequired: true }],
    prices: [{ mode: 'image', duration: '', resolution: '', price: 585 }],
  },
  hq_gpt_image_25_flare: {
    id: 'hq_gpt_image_25_flare', name: 'GPT Image 2.5 Flare', kind: 'image', stable: false, promptMax: 20000,
    durations: [], resolutions: ['1K', '2K', '4K'],
    aspects: ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', '27:16', '16:27', '9:8', '8:9'],
    defaults: { duration: '', resolution: '1K', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 16, promptRequired: true }],
    prices: [
      { mode: 'image', duration: '', resolution: '1K', price: 1170 },
      { mode: 'image', duration: '', resolution: '2K', price: 1530 },
      { mode: 'image', duration: '', resolution: '4K', price: 1980 },
    ],
  },
  hq_gpt_image_25_sunburst: {
    id: 'hq_gpt_image_25_sunburst', name: 'GPT Image 2.5 Sunburst', kind: 'image', stable: true, promptMax: 20000,
    durations: [], resolutions: ['1K', '2K', '4K'],
    aspects: ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', '27:16', '16:27', '9:8', '8:9'],
    defaults: { duration: '', resolution: '1K', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 16, promptRequired: true }],
    prices: [
      { mode: 'image', duration: '', resolution: '1K', price: 1170 },
      { mode: 'image', duration: '', resolution: '2K', price: 1530 },
      { mode: 'image', duration: '', resolution: '4K', price: 1980 },
    ],
  },
  hq_seedream_55_flash: {
    id: 'hq_seedream_55_flash', name: 'Seedream 5.5 Flash', kind: 'image', stable: true, promptMax: 5000,
    durations: [], resolutions: ['1K', '1.5K', '2K'], aspects: ['1:1', '9:16', '16:9'],
    defaults: { duration: '', resolution: '1K', aspect: '1:1' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 10, promptRequired: true }],
    prices: [
      { mode: 'image', duration: '', resolution: '1K', price: 900 },
      { mode: 'image', duration: '', resolution: '1.5K', price: 1260 },
      { mode: 'image', duration: '', resolution: '2K', price: 1800 },
    ],
  },

  suno_v6: {
    id: 'suno_v6', name: 'Suno v6 Studio', kind: 'audio', stable: true, promptMax: 5000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, lyricsMax: 5000, title: true },
    modes: [{ value: 'music', label: 'Buat lagu', minImages: 0, maxImages: 0, promptRequired: true, aspectUsed: false }],
    prices: [{ mode: 'music', duration: '', resolution: '', price: 900 }],
  },
  suno_v6_mini: {
    id: 'suno_v6_mini', name: 'Suno v6 Mini', kind: 'audio', stable: false, promptMax: 5000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, lyricsMax: 5000, title: true },
    modes: [{ value: 'music', label: 'Buat lagu', minImages: 0, maxImages: 0, promptRequired: true, aspectUsed: false }],
    prices: [{ mode: 'music', duration: '', resolution: '', price: 900 }],
  },
  suno_v6_wild: {
    id: 'suno_v6_wild', name: 'Suno v6 Wild', kind: 'audio', stable: false, promptMax: 5000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, lyricsMax: 5000, title: true },
    modes: [{ value: 'music', label: 'Buat lagu', minImages: 0, maxImages: 0, promptRequired: true, aspectUsed: false }],
    prices: [{ mode: 'music', duration: '', resolution: '', price: 900 }],
  },
  nonax_cover: {
    id: 'nonax_cover', name: 'Nonax Cover', kind: 'audio', stable: false, promptMax: 3000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, lyricsMax: 5000, title: true, styleMax: 200 },
    modes: [{ value: 'cover', label: 'Cover lagu', minImages: 0, maxImages: 0, promptRequired: false, audio: 'required', aspectUsed: false }],
    prices: [{ mode: 'cover', duration: '', resolution: '', price: 1800 }],
  },

  happywan: {
    id: 'happywan', name: 'HappyWAN 4.0', stable: true, promptMax: 20000,
    durations: HAPPY_DURATIONS, resolutions: ['480p', '720p', '1080p'], aspects: ASPECTS_HAPPY,
    defaults: { duration: '2', resolution: '720p', aspect: '16:9' }, sendDuration: true,
    editMode: 'video-to-video',
    modes: happyModes(),
    prices: perSecondPrices(['text-to-video', 'image-to-video', 'first-end-frame', 'video-to-video'], [
      { resolution: '480p', first: 6930, per: 720 },
      { resolution: '720p', first: 8550, per: 1440 },
      { resolution: '1080p', first: 11250, per: 2880 },
    ], 'video-to-video'),
  },
  wan4_prime: {
    id: 'wan4_prime', name: 'HappyWAN 4.0 Prime', stable: false, promptMax: 20000,
    durations: HAPPY_DURATIONS, resolutions: ['480p', '720p', '1080p'], aspects: ASPECTS_HAPPY,
    defaults: { duration: '2', resolution: '720p', aspect: '16:9' }, sendDuration: true,
    editMode: 'video-to-video',
    modes: happyModes(),
    prices: perSecondPrices(['text-to-video', 'image-to-video', 'first-end-frame', 'video-to-video'], [
      { resolution: '480p', first: 8100, per: 1350 },
      { resolution: '720p', first: 10800, per: 2700 },
      { resolution: '1080p', first: 16200, per: 5400 },
    ], 'video-to-video'),
  },

  kling_mc_30_std: {
    id: 'kling_mc_30_std', name: 'Kling MC 3.0 Std', stable: false, promptMax: 2000,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['720p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '720p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '720p', price: 3150 }],
  },
  kling_mc_30_pro: {
    id: 'kling_mc_30_pro', name: 'Kling MC 3.0 Pro', stable: false, promptMax: 2000,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: ['auto'],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: 'auto' }, sendDuration: false,
    modes: [motionMode()],
    prices: [{ mode: 'image-to-video', duration: 'Ikut video (maks 30 detik)', resolution: '1080p', price: 3600 }],
  },
  hq_seedream_55: {
    id: 'hq_seedream_55', name: 'Seedream 5.5', kind: 'image', stable: true, promptMax: 5000,
    durations: [], resolutions: ['1K', '1.5K', '2K'],
    aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '2:3', '3:2', '21:9', 'auto'],
    defaults: { duration: '', resolution: '1K', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 10, promptRequired: true }],
    prices: [
      { mode: 'image', duration: '', resolution: '1K', price: 1170 },
      { mode: 'image', duration: '', resolution: '1.5K', price: 1530 },
      { mode: 'image', duration: '', resolution: '2K', price: 1980 },
    ],
  },

  wan30_premium_spicy: {
    id: 'wan30_premium_spicy', name: 'WAN 3.0 Premium Spicy', stable: false, promptMax: 20000,
    durations: ['15', '30'], resolutions: ['480p'], aspects: ASPECTS_2,
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10)],
    prices: [
      { mode: 'image-to-video', duration: '15', resolution: '480p', price: 13500 },
      { mode: 'image-to-video', duration: '30', resolution: '480p', price: 27000 },
    ],
  },

  wan30_max_spicy: {
    id: 'wan30_max_spicy', name: 'WAN 3.0 Max Spicy', stable: false, promptMax: 15000,
    durations: ['20'], resolutions: ['480p'], aspects: ASPECTS_2,
    defaults: { duration: '20', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [i2v(1, 10)],
    prices: [{ mode: 'image-to-video', duration: '20', resolution: '480p', price: 13500 }],
  },
  hq_nano_banana_21: {
    id: 'hq_nano_banana_21', name: 'Nano Banana 2.1', kind: 'image', stable: false, promptMax: 3000,
    durations: [], resolutions: [], aspects: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '', resolution: '', aspect: '16:9' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 10, promptRequired: true }],
    prices: [{ mode: 'image', duration: '', resolution: '', price: 585 }],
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
  kind: 'video' | 'image' | 'audio'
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
        kind: spec.kind ?? 'video',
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

/** Entri katalog untuk satu jenis generate (image/audio menyusul di halamannya). */
export function universeAiCatalogEntriesByKind(kind: 'video' | 'image' | 'audio'): UniverseAiCatalogEntry[] {
  return universeAiCatalogEntries().filter((e) => e.kind === kind)
}

/** Entri katalog khusus halaman Image to Video: hanya video biasa —
 * model gambar/musik dan mode Motion Control tidak ikut di sini (mereka
 * tinggal di Edit Image / Music / Motion Control). */
export function universeAiImageToVideoCatalogEntries(): UniverseAiCatalogEntry[] {
  return universeAiCatalogEntriesByKind('video').filter((e) => {
    const mode = UNIVERSEAI_MODELS[e.apiModel]?.modes.find((m) => m.value === e.mode)
    // Motion Control tinggal di menu Motion Control; Upscale di menu Upscale Video.
    return mode?.label !== 'Motion Control' && e.mode !== 'upscale'
  })
}

/** Entri katalog khusus Motion Control (mode berlabel "Motion Control"). */
export function universeAiMotionCatalogEntries(): UniverseAiCatalogEntry[] {
  return universeAiCatalogEntries().filter(
    (e) => UNIVERSEAI_MODELS[e.apiModel]?.modes.find((m) => m.value === e.mode)?.label === 'Motion Control',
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
