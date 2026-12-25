/**
 * ARKXVids 2.0 Premium — sumber kebenaran UI bersama (halaman generate video
 * + Edit Image), mengikuti Premium Generator upstream (model `nexavids`,
 * POST /api/v1/premium) dengan identitas ARKX sendiri.
 *
 * Satu model, lima mode. Biaya flat 0,5 Premium Credit (tarif member Rp500,
 * shared/pricing.ts `nexavids_*`) berapa pun durasinya; gagal = refund
 * otomatis. Tidak ada resolusi/quantity/seed/negative prompt/enhance —
 * upstream memang tidak menyediakannya, jadi UI tidak mengarangnya.
 */

export type ArkxvidsMode = 't2v' | 'i2v' | 'r2v' | 'extend' | 'img'

export interface ArkxvidsModeMeta {
  mode: ArkxvidsMode
  /** Nama mode seperti upstream (Inggris) — member mengenalinya dari sana. */
  label: string
  /** Nama mode bahasa Indonesia sederhana — label utama kartu mode. */
  labelId: string
  /** Penjelasan singkat bahasa Indonesia untuk member pemula. */
  desc: string
  /** Value katalog halaman generate video untuk mode ini. */
  modelValue: string
  /** Nama tagih/billing (`nexavids_<mode>`, shared/pricing.ts). */
  apiModel: string
  minImages: number
  maxImages: number
  minVideos: number
  maxVideos: number
  /** Batas total lampiran yang ditampilkan sebagai ATTACH n/maks. */
  attachMax: number
}

export const ARKXVIDS_MODES: ArkxvidsModeMeta[] = [
  {
    mode: 't2v', label: 'Text to Video', labelId: 'Video dari Teks', desc: 'Buat video dari tulisan saja, tanpa unggah media',
    modelValue: 'nb:nvx_t2v', apiModel: 'nexavids_t2v',
    minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0, attachMax: 0,
  },
  {
    mode: 'i2v', label: 'Image to Video', labelId: 'Gambar Jadi Video', desc: 'Animasikan 1–20 gambar menjadi video',
    modelValue: 'nb:nvx_i2v', apiModel: 'nexavids_i2v',
    minImages: 1, maxImages: 20, minVideos: 0, maxVideos: 0, attachMax: 20,
  },
  {
    mode: 'r2v', label: 'Video Reference to Video', labelId: 'Video Referensi', desc: 'Pakai s.d. 5 video + 20 gambar sebagai referensi (@Video1, @Image1)',
    modelValue: 'nb:nvx_r2v', apiModel: 'nexavids_r2v',
    minImages: 0, maxImages: 20, minVideos: 1, maxVideos: 5, attachMax: 25,
  },
  {
    mode: 'extend', label: 'Extend Video', labelId: 'Lanjutkan Video', desc: 'Lanjutkan 1 video yang sudah ada (+ s.d. 20 gambar)',
    modelValue: 'nb:nvx_extend', apiModel: 'nexavids_extend',
    minImages: 0, maxImages: 20, minVideos: 1, maxVideos: 1, attachMax: 21,
  },
  {
    // Live GET /api/v1/premium/options (25 Des 2026): max_images_by_mode
    // img=10 (mode video 20) — menawarkan 20 membuat submit 11–20 gambar
    // ditolak upstream setelah member menunggu. Samakan dengan live.
    mode: 'img', label: 'Generate Image', labelId: 'Buat Gambar', desc: 'Buat gambar dari prompt (0–10 gambar referensi)',
    modelValue: 'nb:nvx_img', apiModel: 'nexavids_img',
    minImages: 0, maxImages: 10, minVideos: 0, maxVideos: 0, attachMax: 10,
  },
]

export function arkxvidsModeMeta(mode: string): ArkxvidsModeMeta {
  return ARKXVIDS_MODES.find((m) => m.mode === mode) || ARKXVIDS_MODES[0]
}

/** Mode dari nama tagih katalog (`nexavids_r2v` → `r2v`); null bila bukan ARKXVids. */
export function arkxvidsModeOfApiModel(apiModel: string | undefined | null): ArkxvidsMode | null {
  const m = /^nexavids_(t2v|i2v|r2v|extend|img)$/.exec(String(apiModel || ''))
  return m ? (m[1] as ArkxvidsMode) : null
}

/** Chip aspect ratio, urutan persis Premium Generator upstream. */
export const ARKXVIDS_RATIOS = ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9', '2:3', '3:2'] as const

export const ARKXVIDS_DURATION = { min: 4, max: 30, default: 10 } as const

/**
 * Batas durasi per mode di upstream NexaVids. Audit ulang 25 Des 2026
 * (API langsung, key server yang sama, tanpa relay kami): t2v 30 dtk ->
 * file 30,0 dtk; i2v 1 gambar 30 dtk -> 30,0 dtk; i2v 3 gambar 30 dtk ->
 * 30,0 dtk; i2v sheet storyboard + prompt "Animasikan storyboard tanpa
 * grid" 30 dtk -> 30,0 dtk. Satu-satunya job yang hasilnya 20 dtk adalah
 * yang lewat relay kami (gambar di-crop server) — jadi penyebabnya
 * perlakuan relay, bukan upstream. Semua mode kembali maks 30 dtk.
 * Catatan rasio (25 Des 2026, laporan member): hasil i2v/img tetap bisa
 * mengikuti rasio gambar sumber walau aspect_ratio dikirim, jadi frame
 * i2v/img di-center-crop ke rasio perintah di browser + relay, dan hasil
 * akhir dinormalisasi ke rasio perintah saat disimpan di server.
 */
export function arkxvidsMaxDurationSec(mode: string): number {
  void mode
  return ARKXVIDS_DURATION.max
}
export const ARKXVIDS_PROMPT_MAX = 12_000
/** Biaya flat per generate (video maupun gambar). */
export const ARKXVIDS_CREDIT_COST = 0.5
export const ARKXVIDS_PRICE_RP = 500

export const ARKXVIDS_PROMPT_PLACEHOLDER =
  'Deskripsikan video/gambar yang kamu mau… Untuk Extend, tulis hanya yang terjadi selanjutnya. '
  + 'Sebut lampiran dengan @Image1, @Image2, @Video1, @Video2 sesuai nomornya.'

/**
 * Batas ukuran yang JUJUR untuk jalur kita. Upstream menerima gambar ≤8 MB
 * dan video ≤120 MB, tetapi media dikirim sebagai base64 di body JSON relay
 * yang dibatasi 32 MB — jadi video 120 MB tidak mungkin lewat. Gambar
 * dikompresi di browser (maks 1280px), video dikompresi ke target di bawah,
 * dan total payload dijaga sebelum saldo dipotong.
 */
export const ARKXVIDS_MEDIA_LIMITS = {
  /** File gambar mentah dari member (sebelum kompresi browser). */
  imageRawMaxBytes: 25 * 1024 * 1024,
  /** File video mentah dari member (sebelum kompresi browser). */
  videoRawMaxBytes: 120 * 1024 * 1024,
  /** Target kompresi gambar: sisi terpanjang + kualitas JPEG. */
  imageMaxPx: 1280,
  imageQuality: 0.8,
  /** Target kompresi satu video (MB) — dibagi rata bila banyak video. */
  videoTargetMaxMb: 12,
  videoTargetMinMb: 4,
  /** Anggaran total media mentah terkompresi agar base64-nya muat JSON 32 MB. */
  totalMediaMaxBytes: 20 * 1024 * 1024,
  /** Batas karakter data URI total (base64) yang aman di bawah limit JSON. */
  totalDataUriMaxChars: 28_000_000,
} as const

/** Target kompresi per video (MB) supaya totalnya tetap di anggaran payload. */
export function arkxvidsVideoTargetMb(videoCount: number): number {
  const n = Math.max(1, Math.floor(videoCount) || 1)
  const bagi = Math.floor((ARKXVIDS_MEDIA_LIMITS.totalMediaMaxBytes / 1024 / 1024) / n)
  return Math.max(ARKXVIDS_MEDIA_LIMITS.videoTargetMinMb, Math.min(ARKXVIDS_MEDIA_LIMITS.videoTargetMaxMb, bagi))
}

const IMAGE_TYPES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif',
  'image/avif', 'image/heic', 'image/heif',
])
const VIDEO_TYPES = new Set([
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', 'video/x-matroska',
])
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv)$/i

export function arkxvidsFileKind(file: { type?: string; name?: string }): 'image' | 'video' | null {
  const type = String(file.type || '').toLowerCase()
  if (IMAGE_TYPES.has(type) || type.startsWith('image/')) return 'image'
  if (VIDEO_TYPES.has(type) || type.startsWith('video/')) return 'video'
  const name = String(file.name || '')
  if (IMAGE_EXT.test(name)) return 'image'
  if (VIDEO_EXT.test(name)) return 'video'
  return null
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
}

/**
 * Validasi lokal SEBELUM saldo dipotong: prompt, jumlah media per mode,
 * jenis + ukuran file mentah. Mengembalikan pesan alasan (bahasa Indonesia,
 * siap tampil di dekat tombol Generate) atau null bila siap generate.
 */
export function arkxvidsValidate(
  mode: ArkxvidsMode,
  prompt: string,
  images: Array<{ type?: string; name?: string; size?: number }>,
  videos: Array<{ type?: string; name?: string; size?: number }>,
  durationSec?: number,
): string | null {
  if (mode !== 'img' && durationSec != null && Number.isFinite(durationSec) && durationSec > arkxvidsMaxDurationSec(mode)) {
    return `Mode ${arkxvidsModeMeta(mode).labelId} maksimal ${arkxvidsMaxDurationSec(mode)} detik — upstream hanya merender sampai ${arkxvidsMaxDurationSec(mode)} detik untuk mode ini (durasi lebih panjang dipotong diam-diam). Pilih ${arkxvidsMaxDurationSec(mode)} detik atau kurang.`
  }
  const meta = arkxvidsModeMeta(mode)
  const teks = String(prompt || '').trim()
  if (!teks) return 'Tulis prompt dulu — deskripsi video/gambar yang kamu mau.'
  if (teks.length > ARKXVIDS_PROMPT_MAX) {
    return `Prompt ${teks.length.toLocaleString('id-ID')} karakter — maksimal 12.000 karakter.`
  }
  if (images.length < meta.minImages) {
    return mode === 'i2v'
      ? 'Mode Gambar Jadi Video butuh minimal 1 gambar — tambahkan lewat tombol + di panel lampiran.'
      : `Mode ${meta.labelId} butuh minimal ${meta.minImages} gambar.`
  }
  if (images.length > meta.maxImages) {
    return meta.maxImages === 0
      ? `Mode ${meta.labelId} tidak memakai gambar — hapus lampiran gambar atau ganti mode.`
      : `Maksimal ${meta.maxImages} gambar (sekarang ${images.length}) — hapus kelebihannya.`
  }
  if (videos.length < meta.minVideos) {
    return mode === 'extend'
      ? 'Mode Lanjutkan Video butuh 1 video sumber yang mau dilanjutkan — tambahkan lewat tombol + di panel lampiran.'
      : 'Mode Video Referensi butuh minimal 1 video referensi — tambahkan lewat tombol + di panel lampiran.'
  }
  if (videos.length > meta.maxVideos) {
    return meta.maxVideos === 0
      ? `Mode ${meta.labelId} tidak memakai video — hapus lampiran video atau ganti mode.`
      : mode === 'extend'
        ? 'Mode Lanjutkan Video hanya menerima tepat 1 video sumber — hapus video kelebihannya.'
        : `Maksimal ${meta.maxVideos} video referensi (sekarang ${videos.length}) — hapus kelebihannya.`
  }
  for (const f of images) {
    if (arkxvidsFileKind(f) !== 'image') return `File "${f.name || 'gambar'}" bukan gambar yang didukung (JPG/PNG/WEBP/GIF/AVIF/HEIC).`
    if ((f.size || 0) > ARKXVIDS_MEDIA_LIMITS.imageRawMaxBytes) {
      return `Gambar "${f.name || ''}" terlalu besar (${mb(f.size || 0)}, maks 25 MB) — perkecil dulu lalu coba lagi.`
    }
  }
  for (const f of videos) {
    if (arkxvidsFileKind(f) !== 'video') return `File "${f.name || 'video'}" bukan video yang didukung (MP4/MOV/WEBM/M4V/MKV).`
    if ((f.size || 0) > ARKXVIDS_MEDIA_LIMITS.videoRawMaxBytes) {
      return `Video "${f.name || ''}" terlalu besar (${mb(f.size || 0)}, maks 120 MB) — potong/perkecil dulu lalu coba lagi.`
    }
  }
  return null
}

/** Panjang data URI base64 untuk sekian byte media (+ awalan `data:…;base64,`). */
export function arkxvidsDataUriChars(bytes: number): number {
  return Math.ceil(Math.max(0, bytes) / 3) * 4 + 32
}

/**
 * Guard total payload setelah media dikompresi & di-encode, sebelum submit
 * (dan sebelum saldo dipotong di panel video). null = aman dikirim.
 */
export function arkxvidsPayloadError(dataUris: string[]): string | null {
  const total = dataUris.reduce((sum, uri) => sum + uri.length, 0)
  if (total <= ARKXVIDS_MEDIA_LIMITS.totalDataUriMaxChars) return null
  return 'Total lampiran terlalu besar untuk dikirim sekaligus — kurangi jumlah/ukuran gambar atau video, lalu coba lagi. Saldo belum dipotong.'
}

/**
 * Jalur halaman Image to Video: ARKXVids 2.0 adalah PAKET PREMIUM dengan
 * bar sendiri, terpisah dari model biasa, supaya member pemula tidak bingung
 * memilih dan tidak salah mengira biayanya termasuk Paket Unlimited.
 * Default selalu jalur biasa; jalur premium hanya terbuka bila member
 * mengetuk kartu Premium-nya, atau lewat deep-link sah
 * (`?jalur=premium` / `?model=arkxvids`).
 */
export type ArkxvidsJalur = 'biasa' | 'premium'

export function arkxvidsJalurAwal(search: string): ArkxvidsJalur {
  try {
    const q = new URLSearchParams(String(search || '').replace(/^\?/, ''))
    const jalur = (q.get('jalur') || '').toLowerCase()
    const model = (q.get('model') || '').toLowerCase()
    if (jalur === 'premium' || jalur === 'arkxvids') return 'premium'
    if (model === 'arkxvids' || model === 'arkxvids-2.0' || model === 'premium') return 'premium'
  } catch { /* query rusak = jalur biasa */ }
  return 'biasa'
}

/** Value katalog mode ARKXVids (`nb:nvx_*`) — tidak boleh tampil di picker jalur biasa. */
export function arkxvidsIsModelValue(value: string | undefined | null): boolean {
  return /^nb:nvx_(t2v|i2v|r2v|extend|img)$/.test(String(value || ''))
}
