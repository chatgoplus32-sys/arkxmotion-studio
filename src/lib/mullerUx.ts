/**
 * ARKX Muller (provider `muller`) di halaman Image to Video (jalur
 * Model Video Biasa) — sumber kebenaran UI bersama.
 *
 * Ritme yang sama dengan Nxbot, SV labs, PSbot, Drghi, dan Studio:
 * member memilih MODEL AI dulu, lalu cara pakai/mode model itu,
 * mengatur ukuran/durasi/resolusi, baru melampirkan media, menulis
 * prompt, dan generate. Urutan ini tidak boleh kebalik (upload dulu
 * baru pilih model).
 *
 * Bedanya: katalog Muller DINAMIS dari relay (`GET /models` lewat
 * `mullerModels`) — model, mode, batas media, durasi/resolusi, dan
 * harga datang saat runtime, bukan konstanta di kode. Modul ini hanya
 * menata apa pun yang datang itu dengan aman: kelompok keluarga dari
 * `mullerFamily` (model tak dikenal tetap tampil rapi di kelompok
 * cadangan "Lainnya", tidak hilang), badge/kebutuhan dari metadata
 * mode katalog (`mullerModes`), dan harga dari variant katalog yang
 * sama dengan yang ditagih wallet (`mullerVariantPrice` + deduct
 * server). Harga bertanda estimate ditampilkan ± (ditahan lalu
 * di-settle dari pemakaian nyata), bukan sebagai harga pasti. Field
 * yang tidak diberikan katalog tidak diklaim UI. Value model, tarif,
 * wallet/charge/refund/antrean tidak berubah.
 */
import {
  MULLER_PROMPT_MAX,
  mullerEstimate,
  mullerFamily,
  mullerHargaMulai,
  mullerModeMeta,
  mullerModeOptions,
  mullerModelMeta,
  mullerModes,
  mullerVariantPrice,
  mullerVariantPriceType,
  type MullerModeMeta,
  type MullerModel,
} from './muller'

export type MullerFilterId = 'semua' | 'tanpa-foto' | 'foto' | 'video' | 'audio'

export const MULLER_FILTERS: Array<{ id: MullerFilterId; label: string }> = [
  { id: 'semua', label: 'Semua model' },
  { id: 'tanpa-foto', label: '✍️ Bisa tanpa foto' },
  { id: 'foto', label: '📷 Pakai foto' },
  { id: 'video', label: '🎬 Pakai video referensi' },
  { id: 'audio', label: '🎵 Bisa pakai audio' },
]

export interface MullerUxMeta {
  model: MullerModel
  id: string
  /** Nama bersih untuk member (nama katalog, atau id bila katalog tak memberi nama). */
  label: string
  familyKey: string
  familyLabel: string
  /** Mode nyata model ini dari katalog runtime, urutan katalog. */
  modes: MullerModeMeta[]
  /** Harga variant termurah semua mode (harga "mulai"); 0 = katalog tak memberi harga. */
  minPrice: number
  /** Harga variant termahal semua mode; 0 = katalog tak memberi harga. */
  maxPrice: number
  /** Ada harga perkiraan (±) di katalog model ini. */
  estimate: boolean
  /** Pembeda nyata: jumlah cara pakai · durasi · resolusi dari katalog. */
  pembeda: string
  aspects: string[]
  promptMax: number
  promptPlaceholder: string
}

export interface MullerUxGroup {
  key: string
  label: string
  desc: string
  models: MullerUxMeta[]
}

const CONTOH_TEKS = 'Contoh: drone terbang pelan di atas kota saat matahari terbenam, lampu jalan mulai menyala, sinematik...'
const CONTOH_FOTO = 'Contoh: orang di foto tersenyum lalu melambai ke kamera, rambut tertiup angin pelan, kamera bergerak pelan...'
const CONTOH_MULTI = 'Contoh: gabungkan orang dan produk dari foto referensi, berjalan di pasar malam yang ramai...'
const CONTOH_REF = 'Contoh: tiru gerakan dari video referensi, orangnya tetap seperti di foto, suasana sinematik...'

function durasiLabelDari(durations: number[]): string {
  const unik = [...new Set(durations)].sort((a, b) => a - b)
  if (unik.length === 0) return ''
  if (unik.length > 4) return `${unik[0]}–${unik[unik.length - 1]} detik`
  return `${unik.join('/')} detik`
}

function hargaVariantSemua(m: MullerModel): number[] {
  const prices: number[] = []
  const modes = Array.isArray(m.raw?.modes) ? m.raw.modes : []
  for (const md of modes) {
    if (!md || typeof md !== 'object') continue
    for (const v of Array.isArray(md.variants) ? md.variants : []) {
      const harga = Number(v?.price)
      if (Number.isFinite(harga) && harga > 0 && v?.available !== false) prices.push(harga)
    }
  }
  return prices
}

export function mullerUxMetaOf(m: MullerModel): MullerUxMeta {
  const family = mullerFamily(m)
  const modes = mullerModes(m)
  const prices = hargaVariantSemua(m)
  const metaAll = mullerModelMeta(m)
  const pembedaBagian = [
    modes.length > 1 ? `${modes.length} cara pakai` : '',
    durasiLabelDari(metaAll.durations),
    metaAll.resolutions.length ? metaAll.resolutions.join('/') : '',
  ].filter(Boolean)
  return {
    model: m,
    id: m.id,
    label: m.name || m.id,
    familyKey: family.key,
    familyLabel: family.label,
    modes,
    minPrice: mullerHargaMulai(m),
    maxPrice: prices.length ? Math.max(...prices) : 0,
    estimate: mullerEstimate(m),
    pembeda: pembedaBagian.join(' · ') || 'Model video katalog live Muller',
    aspects: metaAll.aspects,
    promptMax: MULLER_PROMPT_MAX,
    promptPlaceholder: modes.some((md) => md.video.required)
      ? CONTOH_REF
      : modes.some((md) => md.images.max > 1)
        ? CONTOH_MULTI
        : modes.some((md) => md.images.max === 0)
          ? CONTOH_TEKS
          : CONTOH_FOTO,
  }
}

/**
 * Katalog runtime ditata per keluarga (keluarga terbanyak dulu,
 * "Lainnya" selalu terakhir), di dalam kelompok harga mulai termurah
 * dulu (model tanpa harga katalog di belakang). Model apa pun yang
 * datang dari relay tetap tampil — tidak ada yang disembunyikan di
 * sini; penyaringan kategori/tersedia tetap urusan pemuat katalog.
 */
export function mullerUxGroups(catalog: MullerModel[]): MullerUxGroup[] {
  const byFamily = new Map<string, MullerUxGroup>()
  for (const m of catalog) {
    const meta = mullerUxMetaOf(m)
    const group = byFamily.get(meta.familyKey) || {
      key: meta.familyKey,
      label: meta.familyLabel,
      desc: meta.familyKey === 'lain'
        ? 'Model katalog live lain yang belum masuk keluarga di atas — tetap bisa dipakai seperti biasa.'
        : `Keluarga ${meta.familyLabel} dari katalog live Muller. Harga dan kebutuhan tiap model tertera di kartunya.`,
      models: [],
    }
    group.models.push(meta)
    byFamily.set(meta.familyKey, group)
  }
  const groups = [...byFamily.values()]
  for (const g of groups) {
    g.models.sort((a, b) =>
      ((a.minPrice || Number.MAX_SAFE_INTEGER) - (b.minPrice || Number.MAX_SAFE_INTEGER))
      || a.label.localeCompare(b.label))
  }
  return groups.sort((a, b) =>
    ((a.key === 'lain' ? 1 : 0) - (b.key === 'lain' ? 1 : 0))
    || b.models.length - a.models.length
    || a.label.localeCompare(b.label))
}

export function mullerUxCatalog(catalog: MullerModel[]): MullerUxMeta[] {
  return mullerUxGroups(catalog).flatMap((g) => g.models)
}

/** Mode efektif model (pilihan member, atau default katalog). */
export function mullerUxModeSpec(meta: MullerUxMeta, mode?: string): MullerModeMeta | null {
  return mullerModeMeta(meta.model, mode || undefined)
}

const MODE_LABEL_ID: Record<string, string> = {
  t2v: 'Video dari Teks',
  'text-to-video': 'Video dari Teks',
  text2video: 'Video dari Teks',
  i2v: 'Foto Jadi Video',
  'image-to-video': 'Foto Jadi Video',
  sfv: 'Foto Awal Jadi Video',
  'start-frame': 'Foto Awal Jadi Video',
  f2f: 'Foto Awal + Akhir',
  'first-end-frame': 'Foto Awal + Akhir',
  'first-last-frame': 'Foto Awal + Akhir',
  subject: 'Subjek Konsisten',
  r2v: 'Referensi Video + Foto',
  'reference-to-video': 'Referensi Video + Foto',
  v2v: 'Video Referensi Jadi Video',
  'video-to-video': 'Video Referensi Jadi Video',
  extend: 'Lanjutkan Video',
  edit: 'Edit Video',
  'video-edit': 'Edit Video',
}

export interface MullerUxModeMeta {
  mode: string
  labelId: string
  /** Label asli katalog, ditampilkan kecil bila beda dari label Indonesia. */
  labelKatalog: string
  desc: string
}

/** Label mode Indonesia + penjelasan dari batas media katalog mode itu. */
export function mullerUxModeMetaOf(meta: MullerUxMeta, mode: string): MullerUxModeMeta {
  const spec = meta.modes.find((md) => md.mode === mode) || meta.modes[0]
  const labelKatalog = spec?.label || mode
  const labelId = MODE_LABEL_ID[mode.toLowerCase()] || labelKatalog
  return {
    mode,
    labelId,
    labelKatalog,
    desc: spec ? `Kebutuhan: ${mullerUxModeButuh(meta, mode)}.` : '',
  }
}

export interface MullerUxLimits {
  minImages: number
  maxImages: number
  video: 'none' | 'optional' | 'required'
  maxVideos: number
  videoMinSeconds: number
  videoMaxSeconds: number
  audio: 'none' | 'optional' | 'required'
  maxAudios: number
  audioMaxSeconds: number
  prompt: 'required' | 'optional' | 'not_used'
}

/**
 * Batas lampiran satu mode — persis metadata katalog yang divalidasi
 * halaman dan dikirim submit (video/audio dikirim hanya bila mode
 * mewajibkan atau memberi batas detik > 0).
 */
export function mullerUxModeLimits(meta: MullerUxMeta, mode: string): MullerUxLimits | null {
  const spec = meta.modes.find((md) => md.mode === mode) || meta.modes[0]
  if (!spec) return null
  const videoOk = spec.video.required || spec.video.maxSeconds > 0
  const audioOk = spec.audio.required || spec.audio.maxSeconds > 0
  return {
    minImages: spec.images.min,
    maxImages: spec.images.max,
    video: spec.video.required ? 'required' : videoOk ? 'optional' : 'none',
    maxVideos: videoOk ? 1 : 0,
    videoMinSeconds: spec.video.minSeconds,
    videoMaxSeconds: spec.video.maxSeconds,
    audio: spec.audio.required ? 'required' : audioOk ? 'optional' : 'none',
    maxAudios: audioOk ? 1 : 0,
    audioMaxSeconds: spec.audio.maxSeconds,
    prompt: spec.prompt,
  }
}

/** Kebutuhan lampiran mode dalam satu kalimat pendek. */
export function mullerUxModeButuh(meta: MullerUxMeta, mode: string): string {
  const lim = mullerUxModeLimits(meta, mode)
  if (!lim) return 'kebutuhan mengikuti katalog live'
  const foto = lim.maxImages === 0
    ? 'tanpa foto'
    : lim.minImages === 0
      ? `foto opsional maks ${lim.maxImages}`
      : lim.maxImages === 1
        ? 'tepat 1 foto'
        : lim.minImages === lim.maxImages
          ? `tepat ${lim.maxImages} foto`
          : `${lim.minImages}–${lim.maxImages} foto`
  const video = lim.video === 'required'
    ? '1 video wajib'
    : lim.video === 'optional' ? 'video opsional maks 1' : ''
  const audio = lim.audio === 'required'
    ? '1 audio wajib'
    : lim.audio === 'optional' ? 'audio opsional maks 1' : ''
  const prompt = lim.prompt === 'required'
    ? 'prompt wajib'
    : lim.prompt === 'not_used' ? 'tanpa prompt' : 'prompt boleh kosong'
  return [foto, video, audio, prompt].filter(Boolean).join(' + ')
}

/** Badge kebutuhan input untuk kartu model (semua cara pakai model itu). */
export function mullerUxInputBadges(meta: MullerUxMeta): string[] {
  const badges: string[] = []
  if (meta.modes.length === 0) return badges
  const bisaTanpaFoto = meta.modes.some((md) => md.images.min === 0 && !md.video.required)
  const maxFoto = Math.max(...meta.modes.map((md) => md.images.max))
  const minFoto = Math.min(...meta.modes.map((md) => md.images.min))
  if (bisaTanpaFoto) badges.push('✍️ bisa tanpa foto')
  if (maxFoto > 0) {
    badges.push(minFoto === 0
      ? `📷 foto opsional maks ${maxFoto}`
      : maxFoto === 1
        ? '📷 1 foto wajib'
        : `📷 ${minFoto}–${maxFoto} foto`)
  }
  if (meta.modes.some((md) => md.video.required)) {
    badges.push(meta.modes.every((md) => md.video.required)
      ? '🎬 1 video referensi wajib'
      : '🎬 bisa pakai video referensi')
  } else if (meta.modes.some((md) => md.video.maxSeconds > 0)) {
    badges.push('🎬 video referensi opsional')
  }
  if (meta.modes.some((md) => md.audio.required)) {
    badges.push('🎵 1 audio referensi wajib')
  } else if (meta.modes.some((md) => md.audio.maxSeconds > 0)) {
    badges.push('🎵 audio referensi opsional')
  }
  if (meta.modes.length > 1) badges.push(`${meta.modes.length} cara pakai`)
  return badges
}

/** Model lolos filter kemampuan yang dipilih member? */
export function mullerUxLolosFilter(meta: MullerUxMeta, filter: MullerFilterId): boolean {
  switch (filter) {
    case 'tanpa-foto': return meta.modes.some((md) => md.images.min === 0 && !md.video.required)
    case 'foto': return meta.modes.some((md) => md.images.max > 0)
    case 'video': return meta.modes.some((md) => md.video.required || md.video.maxSeconds > 0)
    case 'audio': return meta.modes.some((md) => md.audio.required || md.audio.maxSeconds > 0)
    default: return true
  }
}

/** Model cocok dengan kata pencarian + filter (semua kata harus ketemu). */
export function mullerUxCocok(meta: MullerUxMeta, query: string, filter: MullerFilterId): boolean {
  if (!mullerUxLolosFilter(meta, filter)) return false
  const q = query.trim().toLowerCase()
  if (!q) return true
  const hay = [
    meta.label, meta.id, meta.pembeda, meta.familyLabel,
    mullerUxInputBadges(meta).join(' '),
    meta.modes.map((md) => `${mullerUxModeMetaOf(meta, md.mode).labelId} ${md.label}`).join(' '),
    meta.minPrice > 0 && meta.minPrice <= 1000 ? 'murah' : '',
  ].join(' ').toLowerCase()
  return q.split(/\s+/).every((w) => hay.includes(w))
}

/** Pilihan durasi/resolusi mode ini dari variant katalog. */
export function mullerUxModeOptions(meta: MullerUxMeta, mode: string): { durations: number[]; resolutions: string[] } {
  return mullerModeOptions(meta.model, mode)
}

/**
 * Harga pilihan saat ini dari variant katalog yang sama dengan yang
 * ditagih wallet. `estimate` = angka perkiraan (±), di-settle dari
 * pemakaian nyata. Harga 0 = katalog tidak memberi harga variant ini
 * (UI tidak mengklaim angka; server yang menentukan saat deduct).
 */
export function mullerUxHarga(
  meta: MullerUxMeta,
  mode: string,
  duration?: number,
  resolution?: string,
): { price: number; estimate: boolean } {
  return {
    price: mullerVariantPrice(meta.model, mode, duration, resolution),
    estimate: mullerVariantPriceType(meta.model, mode, duration, resolution) === 'estimate' || meta.estimate,
  }
}

/** Harga mulai satu mode (variant termurah mode itu); 0 bila tak ada. */
export function mullerUxModeMinPrice(meta: MullerUxMeta, mode: string): number {
  return mullerVariantPrice(meta.model, mode)
}

/** Penjelasan cara pakai model + mode terpilih (langkah 4). */
export function mullerUxCaraPakai(meta: MullerUxMeta, mode: string): string[] {
  const lines: string[] = []
  const lim = mullerUxModeLimits(meta, mode)
  if (!lim) {
    lines.push('Katalog live tidak memberi rincian cara pakai model ini — ikuti keterangan di langkah berikutnya.')
    return lines
  }
  const modeMeta = mullerUxModeMetaOf(meta, mode)
  if (meta.modes.length > 1) {
    lines.push(`Model ini punya ${meta.modes.length} cara pakai — kamu sedang memilih "${modeMeta.labelId}". Ganti cara pakainya di kartu mode di bawah bila mau yang lain.`)
  }
  if (lim.maxImages === 0 && lim.video === 'none' && lim.audio === 'none') {
    lines.push('Tidak perlu upload apa pun untuk mode ini.')
  } else {
    if (lim.maxImages > 0) {
      lines.push(lim.minImages === 0
        ? `Foto boleh ditambah sampai ${lim.maxImages} (opsional) sebagai referensi orang/produk/tempat.`
        : lim.maxImages === 1
          ? 'Siapkan tepat 1 foto — foto ini yang akan jadi bahan videonya.'
          : lim.minImages === lim.maxImages
            ? `Siapkan tepat ${lim.maxImages} foto referensi.`
            : `Siapkan ${lim.minImages}–${lim.maxImages} foto referensi (orang, produk, tempat) yang mau muncul di video.`)
    }
    if (lim.video === 'required') {
      lines.push(`Siapkan 1 video referensi${lim.videoMaxSeconds ? ` (maks ${lim.videoMaxSeconds} detik${lim.videoMinSeconds ? `, min ${lim.videoMinSeconds} detik` : ''})` : ''} — gerakan/gayanya jadi panduan hasil video.`)
    } else if (lim.video === 'optional') {
      lines.push(`Video referensi boleh ditambah 1 (opsional${lim.videoMaxSeconds ? `, maks ${lim.videoMaxSeconds} detik` : ''}).`)
    }
    if (lim.audio === 'required') {
      lines.push(`Siapkan 1 file audio referensi (wajib${lim.audioMaxSeconds ? `, maks ${lim.audioMaxSeconds} detik` : ''}).`)
    } else if (lim.audio === 'optional') {
      lines.push(`Audio referensi boleh ditambah 1 file (opsional${lim.audioMaxSeconds ? `, maks ${lim.audioMaxSeconds} detik` : ''}).`)
    }
  }
  lines.push(lim.prompt === 'required'
    ? 'Prompt wajib diisi — jelaskan video yang kamu mau.'
    : lim.prompt === 'not_used'
      ? 'Mode ini tidak memakai prompt.'
      : 'Prompt boleh dikosongkan; isi bila mau mengarahkan hasil videonya.')
  const opts = mullerUxModeOptions(meta, mode)
  if (opts.durations.length > 0 || opts.resolutions.length > 0) {
    lines.push(`Durasi ${durasiLabelDari(opts.durations) || 'mengikuti model'}${opts.resolutions.length ? ` · resolusi ${opts.resolutions.join('/')}` : ''} — pilihan yang tersedia diatur di langkah 5, harga mengikuti pilihan katalog live.`)
  } else {
    lines.push('Durasi dan resolusi mengikuti model katalog live — tidak ada pilihan yang perlu diatur.')
  }
  if (meta.estimate) {
    lines.push('Harga model ini perkiraan (±): saldo ditahan sebesar perkiraan, kelebihan biaya akhir dikembalikan otomatis.')
  }
  return lines
}

export function mullerUxRatioLabel(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'Lebar 16:9 (Landscape)'
    case '9:16': return 'Tegak 9:16 (Portrait)'
    case '1:1': return 'Kotak 1:1'
    case '4:3': return '4:3'
    case '3:4': return 'Tegak 3:4'
    case '21:9': return 'Sinema 21:9'
    case 'auto': return 'Otomatis (ikut foto)'
    default: return ratio
  }
}

export function mullerUxRatioHint(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'YouTube / layar lebar'
    case '9:16': return 'Reels / TikTok / Shorts'
    case '1:1': return 'Feed persegi'
    case '21:9': return 'Layar sinema'
    case 'auto': return 'Mengikuti foto sumber'
    default: return ''
  }
}

/**
 * Validasi sebelum generate (alasan tampil di dekat tombol, sebelum
 * saldo Rupiah dipotong). Cermin validasi + submit Muller yang ada:
 * media per mode katalog, durasi media referensi, prompt wajib/
 * opsional/tidak dipakai + batas API. Saldo dicek terpisah halaman.
 * Null = boleh generate.
 */
export function mullerUxValidate(
  meta: MullerUxMeta,
  mode: string,
  prompt: string,
  counts: { images: number; videos: number; audios: number },
  opts: { videoSeconds?: number; audioSeconds?: number } = {},
): string | null {
  const lim = mullerUxModeLimits(meta, mode)
  if (!lim) return 'Model ARKX Muller tidak dikenal — muat ulang katalog di langkah 3.'
  const modeLabel = mullerUxModeMetaOf(meta, mode).labelId
  if (counts.images < lim.minImages) {
    return lim.maxImages === 1
      ? `Mode ${modeLabel} butuh tepat 1 foto — lampirkan dulu di langkah 6.`
      : lim.minImages === lim.maxImages
        ? `Mode ${modeLabel} butuh tepat ${lim.maxImages} foto — lampirkan dulu di langkah 6.`
        : `Mode ${modeLabel} butuh minimal ${lim.minImages} foto — lampirkan dulu di langkah 6.`
  }
  if (counts.images > lim.maxImages) {
    return lim.maxImages === 0
      ? `Mode ${modeLabel} tidak memakai foto. Hapus fotonya di langkah 6, atau ganti cara pakai di langkah 4.`
      : `Mode ${modeLabel} menerima maks ${lim.maxImages} foto (sekarang ${counts.images}). Hapus kelebihannya di langkah 6.`
  }
  if (lim.video === 'required' && counts.videos < 1) {
    return `Mode ${modeLabel} butuh 1 video referensi — lampirkan dulu di langkah 6.`
  }
  if (lim.video === 'none' && counts.videos > 0) {
    return `Mode ${modeLabel} tidak memakai video referensi. Hapus videonya di langkah 6, atau ganti cara pakai di langkah 4.`
  }
  if (counts.videos > lim.maxVideos) {
    return `${meta.label} mode ${modeLabel} menerima maks ${lim.maxVideos} video (sekarang ${counts.videos}).`
  }
  if (opts.videoSeconds && lim.videoMaxSeconds && opts.videoSeconds > lim.videoMaxSeconds + 0.5) {
    return `Video referensi ${Math.round(opts.videoSeconds)} detik melebihi batas mode ini (maks ${lim.videoMaxSeconds} detik).`
  }
  if (opts.videoSeconds && lim.videoMinSeconds && opts.videoSeconds + 0.5 < lim.videoMinSeconds) {
    return `Video referensi ${Math.round(opts.videoSeconds)} detik terlalu pendek untuk mode ini (min ${lim.videoMinSeconds} detik).`
  }
  if (lim.audio === 'required' && counts.audios < 1) {
    return `Mode ${modeLabel} butuh 1 file audio referensi — lampirkan dulu di langkah 6.`
  }
  if (lim.audio === 'none' && counts.audios > 0) {
    return `Mode ${modeLabel} tidak memakai audio referensi. Hapus audionya di langkah 6, atau ganti cara pakai di langkah 4.`
  }
  if (counts.audios > lim.maxAudios) {
    return `${meta.label} mode ${modeLabel} menerima maks ${lim.maxAudios} audio (sekarang ${counts.audios}).`
  }
  if (opts.audioSeconds && lim.audioMaxSeconds && opts.audioSeconds > lim.audioMaxSeconds + 0.5) {
    return `Audio referensi ${Math.round(opts.audioSeconds)} detik melebihi batas mode ini (maks ${lim.audioMaxSeconds} detik).`
  }
  const teks = prompt.trim()
  if (lim.prompt === 'required' && !teks) {
    return `Mode ${modeLabel} butuh prompt — tulis deskripsi videonya di langkah 7.`
  }
  if (teks.length > MULLER_PROMPT_MAX) {
    return `Prompt terlalu panjang: maks ${MULLER_PROMPT_MAX.toLocaleString('id-ID')} karakter (sekarang ${teks.length.toLocaleString('id-ID')}).`
  }
  return null
}
