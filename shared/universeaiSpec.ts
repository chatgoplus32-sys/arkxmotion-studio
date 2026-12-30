// ─── ARKX Studio (api.universeai.id/v1) — katalog model video MVP ────────────
// Sumber kebenaran tunggal spesifikasi + harga untuk relay server, wallet,
// dan katalog UI Image to Video. Harga & isian disalin dari GET /models live
// (dicek 9 Des 2026, saldo akun operator; audit ulang 20 Des 2026).
// Audit 20 Des 2026: +hwlite, wan4v_std, wan4v_prime, wan3_ref_720p,
// kling4_720p, seedance_2_15s (video biasa), kling_mc_26_pro, kmc_30_pro,
// motion_control_std (Motion Control) — semua dari GET /models live;
// nonax_video_v2 dari notice resmi API 20 Des 2026 (belum muncul di
// /models saat audit). Harga model lama TIDAK berubah (tanpa drift).
// Audit 23 Des 2026: +k45_video (Kling 4.5) dan +pixverse_v7 (PixVerse
// V7) dari docs resmi api.universeai.id/v1/docs.md (rilis 21 Des 2026) —
// mode/durasi/aspek/harga combo apa adanya dari docs, tanpa markup.
// Upstream bisa berubah kapan saja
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
// Audit 29 Des 2026 vs developer API UniverseAI (keputusan user: ikut
// harga API, BUKAN harga web): harga API banyak model = harga di file
// ini (90% dari harga web). Patch ke harga web sebelumnya dibalik.
// Yang diubah ke tabel docs API: Kling 4.5, Seedance 2.5 Flash Plus,
// Seedance 2.6 Flash, Seedance 2.5 Pro, Seedance 2.5 Video, dan
// HappyWAN 4.0 Video Promo. Seedance 2.6/2.5 Flash/2.5 Official/Official
// 30s, tarif per detik HappyWAN 4.0/Video/Video Prime, WAN Prime Spicy
// 20dtk, Premium Spicy, Minimax H3 Video, Omni Flash Referens sudah
// persis API. PixVerse V7 TIDAK diubah: verifikasi ulang docs gagal
// (tidak ada di pilihan docs/daftar aktif, diduga maintenance).
// Lanjutan audit 29 Des 2026 (docs API): tarif per detik HappyWAN 4.0
// Prime, Minimax H3 Spicy, MuseAI, Nano Banana 3, Seedream 5.0 Pro,
// Nonax Cover, Suno v6 Mini, Motion Control 15s, Upscale Video sudah
// persis API. Diubah ke API: Nonax Video v2 (3000/4500 -> 2700/4050),
// Suno v6 Studio (900 -> 2700), Suno v6 Wild (900 -> 1800), Suno Cover
// v6 (900 -> 2700). PixVerse V7 tetap tidak ada di API (maintenance
// notice 29 Des 01.23-01.24) — harga tidak diubah. MAGI 2/Kling 4.0/
// WAN Lite/Prime 30s/Pro/Promo 30S/Reference/Premium/OmniFlash 1.2/
// Seedance 2.0/Promo 15s tidak ada di API. Gambar GPT Image 2.6
// (1K 720), Kling Image 4.0 (2K 900; combo 4K 1350 di kode tanpa
// padanan API, dipertahankan menunggu keputusan), Seedream 5.5 Flash,
// Qween (2K 1350) sudah persis API. Diubah ke API: Seedream 5.5 Spicy
// 1.5K/2K 1800/2700 -> 1440/2160 (API juga punya 1K 1080, combo 1K
// belum ditambah — opsi terpisah), Seedance 2.5 Flash mode v2v 30dtk
// 17550/18900 -> 18450/19800; v2v Seedance 2.5 Official sudah persis
// API. Upscale Bytedance/Proteus: combo tumpang tindih (30/60dtk x
// 1080p/2k) disamakan ke tabel API (2700/3600/5400/7200); struktur
// katalog kode beda dari API (kode 30/60 + varian fps tanpa 15dtk/4k,
// API 15/30/60 x 1080p/2k/4k tanpa fps) — restruktur katalog/UI/relay
// pekerjaan terpisah menunggu keputusan, combo fps tidak diubah.
// Model API yang belum ada di katalog ini (Seedance 2.6 Official,
// Nonax Motion V2/V3, LipSync V2) tidak ditambahkan di patch ini.

// Sinkron harga otomatis (30 Des 2026): harga combo di file ini adalah
// harga awal/fallback. Bila UNIVERSEAI_PRICE_SYNC_MODE=apply, snapshot
// GET /models (server/lib/universeaiPriceSync.ts) menimpa angka per combo
// dan model yang absen/maintenance 3 poll berurutan dinonaktifkan.
// Model baru 30 Des dari docs API: seedance26_official,
// seedance26_oflash, wan_30_s2, muse_2, nonax_motion_30s (V2 20S),
// nonax_motion_v3_hd_plus, nonax_motion_30s_v1, lipsync_v2.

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

/** Baris harga eksplisit: satu tabel harga untuk satu atau beberapa mode. */
const hargaPer = (modes: string[], combos: Array<[string, string, number]>): UniverseAiPrice[] =>
  modes.flatMap((mode) => combos.map(([duration, resolution, price]) => ({ mode, duration, resolution, price })))

/** Durasi teks/foto/frame HappyWAN: 2–45 detik. */
const HAPPY_DURATIONS = Array.from({ length: 44 }, (_, i) => String(i + 2))
/** Durasi HappyWAN 4.0 Video (wan4v_*): bebas per detik, 4–45 detik. */
const WAN4V_DURATIONS = Array.from({ length: 42 }, (_, i) => String(i + 4))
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

export const UNIVERSEAI_MODELS: Record<string, UniverseAiModelSpec> = {
  seedance26_video: {
    id: 'seedance26_video', name: 'Seedance 2.6', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['720p', '1080p', '4k'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['15', '30'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30'] }],
    prices: hargaPer(['image-to-video', 'first-end-frame', 'text-to-video'], [['15', '720p', 33750], ['15', '1080p', 96300], ['15', '4k', 148500], ['30', '720p', 67500], ['30', '1080p', 191250], ['30', '4k', 297000]]),
  },
  seedance26_flash: {
    id: 'seedance26_flash', name: 'Seedance 2.6 Flash', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['720p', '1080p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['15', '30'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30'] }],
    prices: hargaPer(['image-to-video', 'first-end-frame', 'text-to-video'], [['15', '720p', 11250], ['15', '1080p', 18000], ['30', '720p', 20250], ['30', '1080p', 33750]]),
  },
  seedance_pro_video: {
    id: 'seedance_pro_video', name: 'Seedance 2.5 Pro', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['15', '30'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30'] }],
    prices: hargaPer(['image-to-video', 'first-end-frame', 'text-to-video'], [['15', '480p', 11700], ['15', '720p', 12600], ['30', '480p', 21600], ['30', '720p', 22500]]),
  },
  seedance_video: {
    id: 'seedance_video', name: 'Seedance 2.5 Video', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['15', '30'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30'] }],
    prices: hargaPer(['image-to-video', 'first-end-frame', 'text-to-video'], [['15', '480p', 11700], ['30', '480p', 21600]]),
  },
  seedance_official: {
    id: 'seedance_official', name: 'Seedance 2.5 Official', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 15, promptRequired: true, durations: ['15', '30'] }, { value: 'video-to-video', label: 'Video ke Video', minImages: 0, maxImages: 15, promptRequired: true, durations: ['15', '30'], video: 'required' }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30'] }],
    prices: [...hargaPer(['image-to-video', 'text-to-video'], [['15', '480p', 9450], ['15', '720p', 10350], ['30', '480p', 17550], ['30', '720p', 18450]]), ...hargaPer(['video-to-video'], [['15', '480p', 13500], ['15', '720p', 14850], ['30', '480p', 25650], ['30', '720p', 27000]])],
  },
  seedance_cadangan_30s: {
    id: 'seedance_cadangan_30s', name: 'Seedance 2.5 Official 30s', stable: false, promptMax: 15000,
    durations: ['30'], resolutions: ['480p', '720p'], aspects: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    defaults: { duration: '30', resolution: '480p', aspect: '16:9' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['30'], audio: 'optional' }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['30'], audio: 'optional' }],
    prices: hargaPer(['image-to-video', 'text-to-video'], [['30', '480p', 17550], ['30', '720p', 18450]]),
  },
  seedance_flash_plus: {
    id: 'seedance_flash_plus', name: 'Seedance 2.5 Flash Plus', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }],
    prices: hargaPer(['image-to-video'], [['15', '480p', 10800], ['15', '720p', 12600], ['30', '480p', 19800], ['30', '720p', 21600]]),
  },
  magi_2: {
    id: 'magi_2', name: 'MAGI 2', stable: false, promptMax: 15000,
    durations: ['30'], resolutions: ['1080p'], aspects: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '30', resolution: '1080p', aspect: '16:9' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['30'] }, { value: 'video-to-video', label: 'Video to Video', minImages: 0, maxImages: 10, promptRequired: true, durations: ['30'], video: 'required' }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['30'] }],
    prices: hargaPer(['image-to-video', 'video-to-video', 'text-to-video'], [['30', '1080p', 31500]]),
  },
  kling_motion_26: {
    id: 'kling_motion_26', name: 'Kling Motion Control 2.6', stable: false, promptMax: 2000,
    durations: ['30'], resolutions: ['std', 'pro'], aspects: [],
    defaults: { duration: '30', resolution: 'std', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['30'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['30', 'std', 2700], ['30', 'pro', 3375]]),
  },
  kling_motion_30: {
    id: 'kling_motion_30', name: 'Kling Motion Control 3.0', stable: false, promptMax: 2000,
    durations: ['30'], resolutions: ['std'], aspects: [],
    defaults: { duration: '30', resolution: 'std', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['30'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['30', 'std', 3375]]),
  },
  happywan: {
    id: 'happywan', name: 'HappyWAN 4.0', stable: true, promptMax: 20000,
    durations: HAPPY_DURATIONS, resolutions: ['480p', '720p', '1080p'], aspects: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'],
    defaults: { duration: '2', resolution: '720p', aspect: '16:9' }, sendDuration: true,
    editMode: 'video-to-video',
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'] }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 50, promptRequired: true, durations: ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'], audio: 'optional' }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'] }, { value: 'video-to-video', label: 'Edit Video', minImages: 0, maxImages: 50, promptRequired: true, durations: EDIT_BILLED_DURATIONS, video: 'required', audio: 'optional', aspectUsed: false }],
    prices: perSecondPrices(['text-to-video', 'image-to-video', 'first-end-frame', 'video-to-video'], [{ resolution: '480p', first: 6930, per: 720 }, { resolution: '720p', first: 8550, per: 1440 }, { resolution: '1080p', first: 11250, per: 2880 }], 'video-to-video'),
  },
  wan4_prime: {
    id: 'wan4_prime', name: 'HappyWAN 4.0 Prime', stable: false, promptMax: 20000,
    durations: HAPPY_DURATIONS, resolutions: ['480p', '720p', '1080p'], aspects: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'],
    defaults: { duration: '2', resolution: '720p', aspect: '16:9' }, sendDuration: true,
    editMode: 'video-to-video',
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'] }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 50, promptRequired: true, durations: ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'], audio: 'optional' }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'] }, { value: 'video-to-video', label: 'Edit Video', minImages: 0, maxImages: 50, promptRequired: true, durations: EDIT_BILLED_DURATIONS, video: 'required', audio: 'optional', aspectUsed: false }],
    prices: perSecondPrices(['text-to-video', 'image-to-video', 'first-end-frame', 'video-to-video'], [{ resolution: '480p', first: 8100, per: 1350 }, { resolution: '720p', first: 10800, per: 2700 }, { resolution: '1080p', first: 16200, per: 5400 }], 'video-to-video'),
  },
  wan4v_std: {
    id: 'wan4v_std', name: 'HappyWAN 4.0 Video', stable: false, promptMax: 20000,
    durations: WAN4V_DURATIONS, resolutions: ['480p'], aspects: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'],
    defaults: { duration: '4', resolution: '480p', aspect: '16:9' }, sendDuration: true,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 50, promptRequired: true, audio: 'optional' }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true }],
    prices: perSecondPrices(['text-to-video', 'image-to-video', 'first-end-frame'], [{ resolution: '480p', first: 6930, per: 720 }], '').filter((p) => Number(p.duration) >= 4),
  },
  wan4v_prime: {
    id: 'wan4v_prime', name: 'HappyWAN 4.0 Video Prime', stable: false, promptMax: 20000,
    durations: WAN4V_DURATIONS, resolutions: ['480p'], aspects: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'],
    defaults: { duration: '4', resolution: '480p', aspect: '16:9' }, sendDuration: true,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 50, promptRequired: true, audio: 'optional' }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true }],
    prices: perSecondPrices(['text-to-video', 'image-to-video', 'first-end-frame'], [{ resolution: '480p', first: 8100, per: 1350 }], '').filter((p) => Number(p.duration) >= 4),
  },
  wan4_promo: {
    id: 'wan4_promo', name: 'HappyWAN 4.0 Video Promo', stable: false, promptMax: 25000,
    durations: ['15', '30', '45'], resolutions: ['std', 'prime'], aspects: ['16:9', '9:16', '1:1'],
    defaults: { duration: '15', resolution: 'std', aspect: '16:9' }, sendDuration: true,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30', '45'] }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 50, promptRequired: true, durations: ['15', '30', '45'], audio: 'optional' }],
    prices: hargaPer(['text-to-video', 'image-to-video'], [['15', 'std', 5400], ['15', 'prime', 6300], ['30', 'std', 9900], ['30', 'prime', 11700], ['45', 'std', 14400], ['45', 'prime', 17100]]),
  },
  wan4p_30s: {
    id: 'wan4p_30s', name: 'HappyWAN 4.0 Promo 30S', stable: false, promptMax: 19500,
    durations: ['30'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '30', resolution: '480p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['30'] }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 50, promptRequired: true, durations: ['30'] }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['30'] }],
    prices: hargaPer(['text-to-video', 'image-to-video', 'first-end-frame'], [['30', '480p', 9900], ['30', '720p', 13500]]),
  },
  hwlite: {
    id: 'hwlite', name: 'HappyWAN Promo 15s', stable: false, promptMax: 4000,
    durations: ['15'], resolutions: ['480p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 10, promptRequired: true }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true }, { value: 'video-to-video', label: 'Video to Video', minImages: 0, maxImages: 10, promptRequired: true, video: 'required' }],
    prices: hargaPer(['text-to-video', 'image-to-video', 'first-end-frame', 'video-to-video'], [['15', '480p', 3150]]),
  },
  seedance_pro_30s: {
    id: 'seedance_pro_30s', name: 'Seedance 2.5 Flash', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }, { value: 'video-to-video', label: 'Video ke Video', minImages: 0, maxImages: 10, promptRequired: true, durations: ['15', '30'], video: 'required' }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30'] }],
    prices: [...hargaPer(['image-to-video', 'text-to-video'], [['15', '480p', 6750], ['15', '720p', 7650], ['30', '480p', 12150], ['30', '720p', 13050]]), ...hargaPer(['video-to-video'], [['15', '480p', 9450], ['15', '720p', 10800], ['30', '480p', 18450], ['30', '720p', 19800]])],
  },
  wan_30_std: {
    id: 'wan_30_std', name: 'WAN 3.0 Premium', stable: false, promptMax: 4500,
    durations: ['30', '15'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'first-end-frame', label: 'Image to Video', minImages: 0, maxImages: 2, promptRequired: true, durations: ['30'] }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 9, promptRequired: true, durations: ['15', '30'], video: 'optional' }],
    prices: [...hargaPer(['first-end-frame'], [['30', '480p', 10800], ['30', '720p', 13500]]), ...hargaPer(['image-to-video'], [['15', '480p', 8100], ['15', '720p', 10800], ['30', '480p', 10800], ['30', '720p', 13500]])],
  },
  wan_30_prime: {
    id: 'wan_30_prime', name: 'WAN 3.0 Prime 30s', stable: false, promptMax: 4500,
    durations: ['30'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '30', resolution: '480p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 0, maxImages: 2, promptRequired: true, durations: ['30'] }],
    prices: hargaPer(['image-to-video'], [['30', '480p', 6750], ['30', '720p', 7650]]),
  },
  wan_30_pro: {
    id: 'wan_30_pro', name: 'WAN 3.0 Pro', stable: true, promptMax: 15000,
    durations: ['30', '14'], resolutions: ['480p', '1080p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '30', resolution: '480p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 9, promptRequired: true, durations: ['30'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['30'] }, { value: 'video-to-video', label: 'Video ke Video', minImages: 1, maxImages: 9, promptRequired: true, durations: ['14'], video: 'required' }],
    prices: [...hargaPer(['image-to-video', 'text-to-video'], [['30', '480p', 7200], ['30', '1080p', 10350]]), ...hargaPer(['video-to-video'], [['14', '480p', 7200], ['14', '1080p', 10350]])],
  },
  wan_30_lite: {
    id: 'wan_30_lite', name: 'WAN 3.0 Lite 14s', stable: true, promptMax: 20000,
    durations: ['14'], resolutions: ['480p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '14', resolution: '480p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Image to Video', minImages: 1, maxImages: 9, promptRequired: true, durations: ['14'] }, { value: 'video-to-video', label: 'Video to Video', minImages: 1, maxImages: 9, promptRequired: true, durations: ['14'], video: 'required' }],
    prices: [...hargaPer(['image-to-video'], [['14', '480p', 4500]]), ...hargaPer(['video-to-video'], [['14', '480p', 5400]])],
  },
  wan3_ref_720p: {
    id: 'wan3_ref_720p', name: 'WAN 3.0 Reference 30s', stable: true, promptMax: 5000,
    durations: ['30', '15'], resolutions: ['720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '30', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 9, promptRequired: true, durations: ['30'] }, { value: 'video-to-video', label: 'Video to Video', minImages: 0, maxImages: 9, promptRequired: true, durations: ['15'], video: 'required' }],
    prices: [...hargaPer(['image-to-video'], [['30', '720p', 8100]]), ...hargaPer(['video-to-video'], [['15', '720p', 6750]])],
  },
  wan30_prime_spicy: {
    id: 'wan30_prime_spicy', name: 'WAN 3.0 Prime Spicy', stable: false, promptMax: 15000,
    durations: ['20', '30'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '20', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['20', '30'] }],
    prices: hargaPer(['image-to-video'], [['20', '480p', 19350], ['20', '720p', 20250], ['30', '480p', 26100], ['30', '720p', 27000]]),
  },
  wan30_premium_spicy: {
    id: 'wan30_premium_spicy', name: 'WAN 3.0 Premium Spicy', stable: true, promptMax: 20000,
    durations: ['15', '30'], resolutions: ['480p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }],
    prices: hargaPer(['image-to-video'], [['15', '480p', 15300], ['30', '480p', 28800]]),
  },
  kling4_720p: {
    id: 'kling4_720p', name: 'Kling 4.0', stable: false, promptMax: 5000,
    durations: ['15', '20'], resolutions: ['720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15'] }, { value: 'subject', label: 'Image to Video', minImages: 1, maxImages: 1, promptRequired: true, durations: ['15', '20'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['20'] }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 2, maxImages: 2, promptRequired: true, durations: ['20'] }],
    prices: [...hargaPer(['image-to-video'], [['15', '720p', 6300]]), ...hargaPer(['subject', 'text-to-video', 'first-end-frame'], [['20', '720p', 6300]])],
  },
  k45_video: {
    id: 'k45_video', name: 'Kling 4.5', stable: false, promptMax: 50000,
    durations: ['15', '30', '45'], resolutions: ['480p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '480p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30', '45'] }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['15', '30', '45'] }],
    prices: hargaPer(['text-to-video', 'first-end-frame'], [['15', '480p', 13140], ['30', '480p', 20880], ['45', '480p', 28530]]),
  },
  seedance_2_15s: {
    id: 'seedance_2_15s', name: 'Seedance 2.0 15s', stable: false, promptMax: 2000,
    durations: ['15'], resolutions: ['720p'], aspects: ['9:16', '16:9', '1:1', '4:3'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Image to Video', minImages: 1, maxImages: 1, promptRequired: true, durations: ['15'] }],
    prices: hargaPer(['image-to-video'], [['15', '720p', 3600]]),
  },
  kling_mc_26_pro: {
    id: 'kling_mc_26_pro', name: 'Kling 2.6 MC Pro', stable: false, promptMax: 2000,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 30 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 30 detik)', '1080p', 2250]]),
  },
  kmc_26_pro: {
    id: 'kmc_26_pro', name: 'Kling Motion 2.6 Pro', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 30 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 30 detik)', '1080p', 3600]]),
  },
  kmc_30_std: {
    id: 'kmc_30_std', name: 'Kling Motion 3.0 Standard', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['720p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '720p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 30 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 30 detik)', '720p', 3600]]),
  },
  kmc_26_std: {
    id: 'kmc_26_std', name: 'Kling Motion 2.6 Standard', stable: true, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['720p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '720p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 30 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 30 detik)', '720p', 2700]]),
  },
  kmc_30_pro: {
    id: 'kmc_30_pro', name: 'Kling Motion 3.0 Pro', stable: true, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 30 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 30 detik)', '1080p', 4500]]),
  },
  motion_control_15s: {
    id: 'motion_control_15s', name: 'Motion Control 15s', stable: true, promptMax: 2000,
    durations: ['15 detik'], resolutions: ['720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15 detik', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['15 detik'], video: 'required' }],
    prices: hargaPer(['image-to-video'], [['15 detik', '720p', 1800]]),
  },
  motion_control_std: {
    id: 'motion_control_std', name: 'Kling MC Std', stable: true, promptMax: 2000,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['720p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '720p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 30 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 30 detik)', '720p', 2700]]),
  },
  mmx_h3_spicy: {
    id: 'mmx_h3_spicy', name: 'Minimax H3 Video', stable: false, promptMax: 5000,
    durations: ['15'], resolutions: ['720p', '1080p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 9, promptRequired: true, durations: ['15'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15'] }, { value: 'subject', label: 'Konsisten Karakter', minImages: 1, maxImages: 1, promptRequired: true, durations: ['15'] }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 2, maxImages: 2, promptRequired: true, durations: ['15'] }],
    prices: hargaPer(['image-to-video', 'text-to-video', 'subject', 'first-end-frame'], [['15', '720p', 4950], ['15', '1080p', 5850]]),
  },
  minimaxh3_spicy: {
    id: 'minimaxh3_spicy', name: 'Minimax H3 Spicy', stable: true, promptMax: 20000,
    durations: ['15'], resolutions: ['pro_05m', 'pro_075m', 'max_05m', 'max_075m'], aspects: ['9:16', '16:9', '1:1'],
    defaults: { duration: '15', resolution: 'pro_05m', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15'] }],
    prices: hargaPer(['image-to-video'], [['15', 'pro_05m', 2700], ['15', 'pro_075m', 4500], ['15', 'max_05m', 4500], ['15', 'max_075m', 8100]]),
  },
  omni_flash_i2v: {
    id: 'omni_flash_i2v', name: 'OmniFlash 1.2', stable: true, promptMax: 5000,
    durations: ['15 detik'], resolutions: ['720p', '1080p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15 detik', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'i2v', label: 'Foto ke Video', minImages: 1, maxImages: 3, promptRequired: true, durations: ['15 detik'] }, { value: 'sfv', label: 'Frame Awal ke Video', minImages: 1, maxImages: 1, promptRequired: true, durations: ['15 detik'] }, { value: 't2v', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15 detik'] }, { value: 'extend', label: 'Perpanjang Video', minImages: 0, maxImages: 0, promptRequired: false, durations: ['15 detik'], video: 'required' }],
    prices: hargaPer(['i2v', 'sfv', 't2v', 'extend'], [['15 detik', '720p', 540], ['15 detik', '1080p', 540]]),
  },
  omni_flash_r2v: {
    id: 'omni_flash_r2v', name: 'Omni Flash Referens', stable: false, promptMax: 5000,
    durations: ['10 detik'], resolutions: ['720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '10 detik', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'r2v', label: 'Referensi ke Video', minImages: 1, maxImages: 1, promptRequired: true, durations: ['10 detik'], video: 'required' }],
    prices: hargaPer(['r2v'], [['10 detik', '720p', 630]]),
  },
  muse_ai: {
    id: 'muse_ai', name: 'MuseAI Video 10s', stable: true, promptMax: 7000,
    durations: ['10 detik'], resolutions: ['720p'], aspects: ['auto', '9:16', '16:9'],
    defaults: { duration: '10 detik', resolution: '720p', aspect: 'auto' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 4, promptRequired: true, durations: ['10 detik'] }],
    prices: hargaPer(['image-to-video'], [['10 detik', '720p', 180]]),
  },
  nonax_video_v2: {
    id: 'nonax_video_v2', name: 'Nonax Video v2', stable: false, promptMax: 12000,
    durations: ['15', '30'], resolutions: ['720p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true }, { value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true }],
    prices: hargaPer(['text-to-video', 'image-to-video'], [['15', '720p', 2700], ['30', '720p', 4050]]),
  },
  pixverse_v7: {
    id: 'pixverse_v7', name: 'PixVerse V7', stable: false, promptMax: 20000,
    durations: ['15', '30', '60'], resolutions: ['720p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30', '60'] }, { value: 'subject', label: 'Subjek', minImages: 1, maxImages: 1, promptRequired: true, durations: ['15', '30', '60'] }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30', '60'] }, { value: 'video-to-video', label: 'Video ke Video', minImages: 0, maxImages: 10, promptRequired: true, durations: ['15', '30'], video: 'required' }],
    prices: [...hargaPer(['text-to-video', 'subject', 'image-to-video'], [['15', '720p', 4950], ['30', '720p', 6750], ['60', '720p', 9450]]), ...hargaPer(['video-to-video'], [['15', '720p', 6750], ['30', '720p', 9450]])],
  },
  video_upscale: {
    id: 'video_upscale', name: 'Upscale Video', stable: false, promptMax: 2000,
    durations: ['Ikut video'], resolutions: ['1080p', '4K'], aspects: [],
    defaults: { duration: 'Ikut video', resolution: '1080p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'upscale', label: 'Upscale Video', minImages: 0, maxImages: 0, promptRequired: false, durations: ['Ikut video'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['upscale'], [['Ikut video', '1080p', 1800], ['Ikut video', '4K', 3600]]),
  },
  upscale_bytedance: {
    id: 'upscale_bytedance', name: 'Upscale Bytedance', stable: false, promptMax: 20000,
    durations: ['30', '60'], resolutions: ['1080p', '1080p60', '2k', '2k60'], aspects: [],
    defaults: { duration: '30', resolution: '1080p', aspect: '' }, sendDuration: true,
    modes: [{ value: 'upscale', label: 'Upscale Video', minImages: 0, maxImages: 0, promptRequired: false, durations: ['30', '60'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['upscale'], [['30', '1080p', 2700], ['30', '1080p60', 4500], ['30', '2k', 3600], ['30', '2k60', 9900], ['60', '1080p', 5400], ['60', '1080p60', 9000], ['60', '2k', 7200], ['60', '2k60', 19800]]),
  },
  upscale_proteus: {
    id: 'upscale_proteus', name: 'Upscale Proteus', stable: false, promptMax: 20000,
    durations: ['30', '60'], resolutions: ['1080p', '1080p60', '2k', '2k60'], aspects: [],
    defaults: { duration: '30', resolution: '1080p', aspect: '' }, sendDuration: true,
    modes: [{ value: 'upscale', label: 'Upscale Video', minImages: 0, maxImages: 0, promptRequired: false, durations: ['30', '60'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['upscale'], [['30', '1080p', 2700], ['30', '1080p60', 6300], ['30', '2k', 3600], ['30', '2k60', 13500], ['60', '1080p', 5400], ['60', '1080p60', 12600], ['60', '2k', 7200]]),
  },
  seedance26_official: {
    id: 'seedance26_official', name: 'Seedance 2.6 Official', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['720p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }, { value: 'video-to-video', label: 'Video ke Video', minImages: 0, maxImages: 10, promptRequired: true, durations: ['15', '30'], video: 'required' }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['15', '30'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30'] }],
    prices: [...hargaPer(['image-to-video', 'first-end-frame', 'text-to-video'], [['15', '720p', 18450], ['30', '720p', 36000]]), ...hargaPer(['video-to-video'], [['15', '720p', 32850], ['30', '720p', 67050]])],
  },
  seedance26_oflash: {
    id: 'seedance26_oflash', name: 'Seedance 2.6 Flash Official', stable: false, promptMax: 15000,
    durations: ['15', '30'], resolutions: ['720p'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '15', resolution: '720p', aspect: '9:16' }, sendDuration: true,
    modes: [{ value: 'image-to-video', label: 'Foto ke Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['15', '30'] }, { value: 'video-to-video', label: 'Video ke Video', minImages: 0, maxImages: 10, promptRequired: true, durations: ['15', '30'], video: 'required' }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['15', '30'] }, { value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['15', '30'] }],
    prices: [...hargaPer(['image-to-video', 'first-end-frame', 'text-to-video'], [['15', '720p', 9450], ['30', '720p', 17550]]), ...hargaPer(['video-to-video'], [['15', '720p', 17550], ['30', '720p', 32850]])],
  },
  wan_30_s2: {
    id: 'wan_30_s2', name: 'Wan 3.0 Video Edit 15s', stable: true, promptMax: 10000,
    durations: ['15 detik'], resolutions: ['480p', '720p'], aspects: ['9:16', '16:9'],
    defaults: { duration: '15 detik', resolution: '480p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'video-to-video', label: 'Video ke Video', minImages: 0, maxImages: 10, promptRequired: true, durations: ['15 detik'], video: 'required' }],
    prices: hargaPer(['video-to-video'], [['15 detik', '480p', 10800], ['15 detik', '720p', 13500]]),
  },
  muse_2: {
    id: 'muse_2', name: 'Muse 2', stable: false, promptMax: 32000,
    durations: ['30'], resolutions: ['720p'], aspects: ['9:16', '16:9', '1:1'],
    defaults: { duration: '30', resolution: '720p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'text-to-video', label: 'Teks ke Video', minImages: 0, maxImages: 0, promptRequired: true, durations: ['30'], audio: 'optional' }, { value: 'image-to-video', label: 'Reference to Video', minImages: 1, maxImages: 10, promptRequired: true, durations: ['30'], audio: 'optional' }, { value: 'first-end-frame', label: 'Frame Awal & Akhir', minImages: 1, maxImages: 2, promptRequired: true, durations: ['30'], audio: 'optional' }, { value: 'video-to-video', label: 'Video Referensi', minImages: 0, maxImages: 0, promptRequired: true, durations: ['30'], video: 'required', audio: 'optional' }],
    prices: hargaPer(['text-to-video', 'image-to-video', 'first-end-frame', 'video-to-video'], [['30', '720p', 1800]]),
  },
  nonax_motion_30s: {
    id: 'nonax_motion_30s', name: 'Nonax Motion V2 20S', stable: true, promptMax: 2500,
    durations: ['Ikut video (maks 20 detik)'], resolutions: ['1080p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 20 detik)', resolution: '1080p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 20 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 20 detik)', '1080p', 5400]]),
  },
  nonax_motion_v3_hd_plus: {
    id: 'nonax_motion_v3_hd_plus', name: 'Nonax Motion V3 HD+', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 30 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 30 detik)', '1080p', 5400]]),
  },
  nonax_motion_30s_v1: {
    id: 'nonax_motion_30s_v1', name: 'Nonax Motion 30s', stable: false, promptMax: 2500,
    durations: ['Ikut video (maks 30 detik)'], resolutions: ['1080p'], aspects: [],
    defaults: { duration: 'Ikut video (maks 30 detik)', resolution: '1080p', aspect: '' }, sendDuration: false,
    modes: [{ value: 'image-to-video', label: 'Motion Control', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut video (maks 30 detik)'], video: 'required', aspectUsed: false }],
    prices: hargaPer(['image-to-video'], [['Ikut video (maks 30 detik)', '1080p', 5400]]),
  },
  lipsync_v2: {
    id: 'lipsync_v2', name: 'LipSync V2 1080p (30s)', stable: false, promptMax: 2500,
    durations: ['Ikut audio (maks 30 detik)'], resolutions: ['1080p'], aspects: ['9:16', '16:9'],
    defaults: { duration: 'Ikut audio (maks 30 detik)', resolution: '1080p', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'lipsync', label: 'LipSync', minImages: 1, maxImages: 1, promptRequired: false, durations: ['Ikut audio (maks 30 detik)'], audio: 'required' }],
    prices: hargaPer(['lipsync'], [['Ikut audio (maks 30 detik)', '1080p', 5400]]),
  },
  hq_nano_banana_3: {
    id: 'hq_nano_banana_3', name: 'Nano Banana 3', kind: 'image', stable: true, promptMax: 20000,
    durations: [], resolutions: ['1K', '2K', '4K'], aspects: ['auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16', '4:1', '1:4', '8:1', '1:8'],
    defaults: { duration: '', resolution: '1K', aspect: 'auto' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 14, promptRequired: true }],
    prices: hargaPer(['image'], [['', '1K', 585], ['', '2K', 765], ['', '4K', 990]]),
  },
  hq_gpt_image_26: {
    id: 'hq_gpt_image_26', name: 'GPT Image 2.6', kind: 'image', stable: true, promptMax: 20000,
    durations: [], resolutions: ['1K'], aspects: ['auto', '1:1', '16:9', '9:16', '3:2', '2:3', '21:9', '4:3'],
    defaults: { duration: '', resolution: '1K', aspect: 'auto' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Latar Otomatis', minImages: 0, maxImages: 16, promptRequired: true }, { value: 'transparent', label: 'Latar Transparan', minImages: 0, maxImages: 16, promptRequired: true }, { value: 'opaque', label: 'Latar Pekat', minImages: 0, maxImages: 16, promptRequired: true }],
    prices: hargaPer(['image', 'transparent', 'opaque'], [['', '1K', 720]]),
  },
  hq_kling_image_4: {
    id: 'hq_kling_image_4', name: 'Kling Image 4.0', kind: 'image', stable: false, promptMax: 20000,
    durations: [], resolutions: ['2K', '4K'], aspects: ['auto', '9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9', '21:9'],
    defaults: { duration: '', resolution: '2K', aspect: 'auto' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 10, promptRequired: true }],
    prices: hargaPer(['image'], [['', '2K', 900], ['', '4K', 1350]]),
  },
  hq_seedream_5_pro: {
    id: 'hq_seedream_5_pro', name: 'Seedream 5.0 Pro', kind: 'image', stable: true, promptMax: 3000,
    durations: [], resolutions: [], aspects: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    defaults: { duration: '', resolution: '', aspect: '1:1' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 10, promptRequired: true }],
    prices: hargaPer(['image'], [['', '', 585]]),
  },
  nonax_cover: {
    id: 'nonax_cover', name: 'Nonax Cover', kind: 'audio', stable: true, promptMax: 3000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, lyricsMax: 5000, title: true, styleMax: 200 },
    modes: [{ value: 'cover', label: 'Cover lagu', minImages: 0, maxImages: 0, promptRequired: false, audio: 'required', aspectUsed: false }],
    prices: hargaPer(['cover'], [['', '', 1800]]),
  },
  suno_v6: {
    id: 'suno_v6', name: 'Suno v6 Studio', kind: 'audio', stable: true, promptMax: 5000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, lyricsMax: 5000, title: true },
    modes: [{ value: 'music', label: 'Buat lagu', minImages: 0, maxImages: 0, promptRequired: true, aspectUsed: false }],
    prices: hargaPer(['music'], [['', '', 2700]]),
  },
  suno_v6_mini: {
    id: 'suno_v6_mini', name: 'Suno v6 Mini', kind: 'audio', stable: false, promptMax: 5000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, lyricsMax: 5000, title: true },
    modes: [{ value: 'music', label: 'Buat lagu', minImages: 0, maxImages: 0, promptRequired: true, aspectUsed: false }],
    prices: hargaPer(['music'], [['', '', 900]]),
  },
  suno_v6_wild: {
    id: 'suno_v6_wild', name: 'Suno v6 Wild', kind: 'audio', stable: false, promptMax: 5000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, lyricsMax: 5000, title: true },
    modes: [{ value: 'music', label: 'Buat lagu', minImages: 0, maxImages: 0, promptRequired: true, aspectUsed: false }],
    prices: hargaPer(['music'], [['', '', 1800]]),
  },
  suno_cover_v6: {
    id: 'suno_cover_v6', name: 'Suno Cover v6', kind: 'audio', stable: false, promptMax: 1000,
    durations: [], resolutions: [], aspects: [],
    defaults: { duration: '', resolution: '', aspect: '' }, sendDuration: false,
    music: { lyrics: true, title: true },
    modes: [{ value: 'cover', label: 'Cover lagu', minImages: 0, maxImages: 0, promptRequired: false, audio: 'required', aspectUsed: false }],
    prices: hargaPer(['cover'], [['', '', 2700]]),
  },
  hq_seedream_55_flash: {
    id: 'hq_seedream_55_flash', name: 'Seedream 5.5 Flash', kind: 'image', stable: false, promptMax: 5000,
    durations: [], resolutions: ['1K', '1.5K', '2K'], aspects: ['1:1', '9:16', '16:9'],
    defaults: { duration: '', resolution: '1K', aspect: '1:1' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 10, promptRequired: true }],
    prices: hargaPer(['image'], [['', '1K', 900], ['', '1.5K', 1260], ['', '2K', 1800]]),
  },
  hq_seedream_55_spicy: {
    id: 'hq_seedream_55_spicy', name: 'Seedream 5.5 Spicy', kind: 'image', stable: true, promptMax: 4000,
    durations: [], resolutions: ['1.5K', '2K'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '2:3', '3:2', '21:9'],
    defaults: { duration: '', resolution: '1.5K', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 5, promptRequired: true }],
    prices: hargaPer(['image'], [['', '1.5K', 1440], ['', '2K', 2160]]),
  },
  hq_qwen_image_3: {
    id: 'hq_qwen_image_3', name: 'Qween Image 3.0 Spicy', kind: 'image', stable: true, promptMax: 4000,
    durations: [], resolutions: ['2K'], aspects: ['9:16', '16:9', '1:1', '4:3', '3:4', '2:3', '3:2', '21:9'],
    defaults: { duration: '', resolution: '2K', aspect: '9:16' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 3, promptRequired: true }],
    prices: hargaPer(['image'], [['', '2K', 1350]]),
  },
  hq_muse_image: {
    id: 'hq_muse_image', name: 'MuseAI Image', kind: 'image', stable: true, promptMax: 32000,
    durations: [], resolutions: [], aspects: ['16:9', '9:16', '1:1'],
    defaults: { duration: '', resolution: '', aspect: '1:1' }, sendDuration: false,
    modes: [{ value: 'image', label: 'Buat gambar', minImages: 0, maxImages: 10, promptRequired: true }],
    prices: hargaPer(['image'], [['', '', 180]]),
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
    return mode?.label !== 'Motion Control' && mode?.label !== 'LipSync' && e.mode !== 'upscale'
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
