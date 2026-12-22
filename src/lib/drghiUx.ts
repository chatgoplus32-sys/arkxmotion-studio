/**
 * ARKX Drghi (provider `dirghi`) di halaman Image to Video (jalur
 * Model Video Biasa) — sumber kebenaran UI bersama.
 *
 * Ritme yang sama dengan Nxbot, SV labs, dan PSbot: member memilih
 * MODEL AI dulu, lalu membaca kebutuhan/mode model itu, mengatur
 * ukuran/durasi, baru melampirkan media, menulis prompt, dan
 * generate. Urutan ini tidak boleh kebalik (upload dulu baru pilih
 * model).
 *
 * Aturan lampiran/mode/durasi/rasio/harga TIDAK dikarang di sini:
 * semuanya diturunkan dari spec katalog `DIRGHI_MODELS`
 * (src/lib/dirghi.ts) yang juga dipakai payload submit + billing,
 * termasuk harga override admin lewat `getDirghiSpec`. Modul ini
 * hanya memberi nama bersih, pengelompokan, dan penjelasan bahasa
 * Indonesia. Value katalog (`dg:*`), apiModel, tarif, dan billing
 * tidak berubah. Model motion (Kling MC) tidak ada di halaman ini —
 * itu halaman Motion; yang ditata di sini 10 model kategori video.
 */
import { getDirghiSpec, type DirghiModelSpec, type DirghiModeSpec } from './dirghi.js'

export type DrghiGroupId = 'teks-foto' | 'foto' | 'referensi'

export interface DrghiGroup {
  id: DrghiGroupId
  label: string
  desc: string
}

export const DRGHI_GROUPS: DrghiGroup[] = [
  {
    id: 'teks-foto',
    label: '✍️ Teks atau Foto Jadi Video',
    desc: 'Bisa mulai dari tulisan saja tanpa foto, atau ditambah foto/video referensi. MiniMax H3 punya 5 cara pakai di langkah 4.',
  },
  {
    id: 'foto',
    label: '📷 Foto Jadi Video (Wan 3.0)',
    desc: 'Wajib upload tepat 1 foto — foto itu yang dihidupkan jadi video panjang 14–30 detik.',
  },
  {
    id: 'referensi',
    label: '🎬 Referensi Video',
    desc: 'Video referensi jadi panduan gerakan, foto jadi subjeknya.',
  },
]

interface DrghiCatalogEntry {
  /** Value katalog halaman (`dg:<apiModel>`). */
  value: string
  group: DrghiGroupId
  /** Nama bersih untuk member. */
  label: string
  /** Pembeda nyata: durasi/resolusi/mode/kebutuhan. */
  pembeda: string
  badge?: string
  promptPlaceholder: string
}

const CONTOH_TEKS = 'Contoh: drone terbang pelan di atas kota saat matahari terbenam, lampu jalan mulai menyala, sinematik...'
const CONTOH_FOTO = 'Contoh: orang di foto tersenyum lalu melambai ke kamera, rambut tertiup angin pelan, kamera bergerak pelan...'
const CONTOH_MULTI = 'Contoh: gabungkan orang dan produk dari foto referensi, berjalan di pasar malam yang ramai...'
const CONTOH_REF = 'Contoh: tiru gerakan dari video referensi, orangnya tetap seperti di foto, suasana sinematik...'

/**
 * 10 model video Drghi di katalog halaman, urutan tampil per
 * kelompok kemampuan. Kelompok ditentukan mode nyata di spec:
 * bisa tanpa foto = teks-foto, wajib 1 foto tanpa video = foto,
 * wajib video referensi = referensi.
 */
export const DRGHI_CATALOG: DrghiCatalogEntry[] = [
  // ── Teks atau foto jadi video (bisa tanpa foto) ──
  { value: 'dg:grok_imagine', group: 'teks-foto', label: 'Grok Imagine Video', pembeda: '15 detik · 720p · tanpa foto, atau 1 foto referensi', promptPlaceholder: CONTOH_TEKS },
  { value: 'dg:minimax_h3_480p', group: 'teks-foto', label: 'MiniMax H3 · 480p', pembeda: '5–15 detik · 5 cara pakai: kreasi bebas, subjek, foto awal+akhir, edit video, multi-referensi', badge: 'Paling murah', promptPlaceholder: CONTOH_MULTI },
  { value: 'dg:minimax_h3_768p', group: 'teks-foto', label: 'MiniMax H3 · 768p', pembeda: '5–15 detik · lebih tajam dari 480p · 5 cara pakai yang sama', promptPlaceholder: CONTOH_MULTI },
  { value: 'dg:minimax_h3_1080p', group: 'teks-foto', label: 'MiniMax H3 · 1080p', pembeda: '5–15 detik · paling tajam · 5 cara pakai yang sama', promptPlaceholder: CONTOH_MULTI },
  // ── Foto jadi video (Wan 3.0, wajib tepat 1 foto) ──
  { value: 'dg:wan_3.0', group: 'foto', label: 'Wan 3.0', pembeda: '14–30 detik · 480/720p · tepat 1 foto', badge: 'Paling murah di Wan', promptPlaceholder: CONTOH_FOTO },
  { value: 'dg:wan_3.0_prime_720p_14s', group: 'foto', label: 'Wan 3.0 Prime · 14 detik', pembeda: '720p · tepat 1 foto', promptPlaceholder: CONTOH_FOTO },
  { value: 'dg:wan_3.0_720p_20s', group: 'foto', label: 'Wan 3.0 HD · 20 detik', pembeda: '720p · tepat 1 foto', promptPlaceholder: CONTOH_FOTO },
  { value: 'dg:wan_3.0_prime_480p_29s', group: 'foto', label: 'Wan 3.0 Prime · 29 detik', pembeda: '480p · video lebih panjang · tepat 1 foto', promptPlaceholder: CONTOH_FOTO },
  { value: 'dg:wan_3.0_480p_30s', group: 'foto', label: 'Wan 3.0 Standard · 30 detik', pembeda: '480p · paling panjang di Wan foto · tepat 1 foto', promptPlaceholder: CONTOH_FOTO },
  // ── Referensi video ──
  { value: 'dg:wan_3.0_ref', group: 'referensi', label: 'Wan 3.0 Referensi Video', pembeda: '15 detik · 720p · 1 video wajib + 1–6 foto', promptPlaceholder: CONTOH_REF },
]

export interface DrghiModeMeta {
  mode: string
  labelId: string
  labelEn: string
  desc: string
}

/**
 * Label mode untuk member. Mode `i2v` artinya beda per model:
 * Grok = teks atau foto, Wan = foto jadi video — labelnya
 * disesuaikan di `drghiModeMetaOf` menurut spec modelnya.
 */
export const DRGHI_MODE_META: Record<string, DrghiModeMeta> = {
  i2v: {
    mode: 'i2v', labelId: 'Foto Jadi Video', labelEn: 'Image to Video',
    desc: 'Foto yang kamu upload dihidupkan jadi video mengikuti prompt.',
  },
  r2v: {
    mode: 'r2v', labelId: 'Referensi Video', labelEn: 'Reference to Video',
    desc: 'Gerakan/gaya video referensi ditiru, subjeknya dari foto kamu.',
  },
  free_creation: {
    mode: 'free_creation', labelId: 'Kreasi Bebas', labelEn: 'Free Creation',
    desc: 'Buat video dari prompt saja, boleh ditambah 1 foto referensi.',
  },
  subject: {
    mode: 'subject', labelId: 'Subjek', labelEn: 'Subject',
    desc: 'Tepat 1 foto subjek (orang/produk) yang jadi pemeran utama videonya.',
  },
  first_last: {
    mode: 'first_last', labelId: 'Foto Awal + Akhir', labelEn: 'First & Last Frame',
    desc: 'Tepat 2 foto: foto pertama jadi awal video, foto kedua jadi akhirnya.',
  },
  video_edit: {
    mode: 'video_edit', labelId: 'Edit Video', labelEn: 'Video Edit',
    desc: 'Upload 1 video yang mau diedit, boleh ditambah 1 foto referensi.',
  },
  multi_ref: {
    mode: 'multi_ref', labelId: 'Multi-Referensi', labelEn: 'Multi-Reference',
    desc: 'Gabungkan banyak referensi: sampai 9 foto dan/atau 3 video.',
  },
}

export interface DrghiModelMeta extends DrghiCatalogEntry {
  apiModel: string
  spec: DirghiModelSpec
  /** Harga Rupiah per generate (mengikuti override admin). */
  price: number
  /** Label durasi spec (mis. "15 dtk", "5–15 dtk", "14–30 dtk"). */
  durationLabel: string
  /** Pilihan durasi yang benar-benar dikirim (MiniMax H3 saja). */
  durations: number[]
  resolution: string
  /** Mode nyata model ini dari spec, urutan tampil. */
  modes: DirghiModeSpec[]
  promptMax: number
  /** Rasio yang benar-benar dikirim upstream (spec.aspects). */
  aspects: string[]
}

export function drghiApiModelOfValue(value: string): string {
  return value.startsWith('dg:') ? value.slice(3) : value
}

export function drghiMetaOfValue(
  value: string,
  specOverride?: DirghiModelSpec,
): DrghiModelMeta | null {
  const entry = DRGHI_CATALOG.find((m) => m.value === value)
  if (!entry) return null
  const apiModel = drghiApiModelOfValue(value)
  const spec = specOverride && specOverride.id === apiModel ? specOverride : getDirghiSpec(apiModel)
  if (!spec || spec.category !== 'video') return null
  return {
    ...entry,
    apiModel,
    spec,
    price: spec.price,
    durationLabel: spec.durationLabel,
    durations: spec.durations ?? [],
    resolution: spec.resolution,
    modes: spec.modes,
    promptMax: spec.promptMax,
    aspects: spec.aspects,
  }
}

export function drghiModelsInGroup(group: DrghiGroupId): DrghiModelMeta[] {
  return DRGHI_CATALOG
    .filter((m) => m.group === group)
    .map((m) => drghiMetaOfValue(m.value))
    .filter((m): m is DrghiModelMeta => !!m)
}

/** Mode awal yang paling mudah & sah untuk model ini. */
export function drghiDefaultMode(meta: DrghiModelMeta): string {
  return meta.modes[0]?.id ?? 'i2v'
}

export function drghiModeSpecOf(meta: DrghiModelMeta, mode: string): DirghiModeSpec {
  return meta.modes.find((m) => m.id === mode) || meta.modes[0]
}

/** Label mode yang jujur untuk model ini (i2v Grok ≠ i2v Wan). */
export function drghiModeMetaOf(meta: DrghiModelMeta, mode: string): DrghiModeMeta {
  if (mode === 'i2v' && meta.apiModel === 'grok_imagine') {
    return {
      mode: 'i2v', labelId: 'Teks atau Foto Jadi Video', labelEn: 'Text / Image to Video',
      desc: 'Tanpa foto: video dibuat dari prompt saja. Dengan 1 foto: foto itu jadi referensi/awal videonya.',
    }
  }
  return DRGHI_MODE_META[mode] ?? { mode, labelId: mode, labelEn: mode, desc: '' }
}

export interface DrghiModeLimits {
  minImages: number
  maxImages: number
  /** Video referensi: 'none' tidak menerima, 'optional' boleh, 'required' wajib. */
  video: 'none' | 'optional' | 'required'
  maxVideos: number
}

/** Batas lampiran satu mode — persis spec yang divalidasi payload. */
export function drghiModeLimits(meta: DrghiModelMeta, mode: string): DrghiModeLimits {
  const m = drghiModeSpecOf(meta, mode)
  return {
    minImages: m.imageMin,
    maxImages: m.imageMax,
    video: m.video,
    maxVideos: m.video === 'none' ? 0 : m.videoMax ?? 1,
  }
}

/** Kebutuhan lampiran mode dalam satu kalimat pendek. */
export function drghiModeButuh(meta: DrghiModelMeta, mode: string): string {
  const lim = drghiModeLimits(meta, mode)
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
    ? lim.maxVideos === 1 ? '1 video wajib' : `${lim.maxVideos} video wajib`
    : lim.video === 'optional'
      ? `video opsional maks ${lim.maxVideos}`
      : ''
  return [foto, video].filter(Boolean).join(' + ')
}

/** Badge kebutuhan input untuk kartu model (semua mode model itu). */
export function drghiInputBadges(meta: DrghiModelMeta): string[] {
  const badges: string[] = []
  const bisaTanpaFoto = meta.modes.some((m) => m.imageMin === 0)
  const maxFoto = Math.max(...meta.modes.map((m) => m.imageMax))
  const minFoto = Math.min(...meta.modes.map((m) => m.imageMin))
  if (bisaTanpaFoto) badges.push('✍️ bisa tanpa foto')
  if (maxFoto > 0) {
    badges.push(minFoto === 0
      ? `📷 foto opsional maks ${maxFoto}`
      : maxFoto === 1
        ? '📷 1 foto wajib'
        : `📷 ${minFoto}–${maxFoto} foto`)
  }
  const videoModes = meta.modes.filter((m) => m.video !== 'none')
  if (videoModes.length > 0) {
    const semuaWajib = videoModes.every((m) => m.video === 'required') && videoModes.length === meta.modes.length
    badges.push(semuaWajib ? '🎬 1 video referensi wajib' : '🎬 bisa pakai video referensi')
  }
  badges.push('✍️ prompt boleh kosong')
  return badges
}

/** Penjelasan cara pakai model + mode terpilih (langkah 4). */
export function drghiCaraPakai(meta: DrghiModelMeta, mode: string): string[] {
  const lines: string[] = []
  const modeMeta = drghiModeMetaOf(meta, mode)
  if (meta.modes.length > 1) {
    lines.push(`Model ini punya ${meta.modes.length} cara pakai — kamu sedang memilih "${modeMeta.labelId}". Ganti cara pakainya di kartu mode di bawah bila mau yang lain.`)
  }
  const lim = drghiModeLimits(meta, mode)
  if (lim.maxImages === 0 && lim.video === 'none') {
    lines.push('Tidak perlu upload apa pun — cukup tulis prompt deskripsi videonya.')
  } else {
    if (lim.maxImages > 0) {
      lines.push(lim.minImages === 0
        ? `Foto boleh ditambah sampai ${lim.maxImages} (opsional) sebagai referensi orang/produk/tempat.`
        : lim.maxImages === 1
          ? 'Siapkan tepat 1 foto — foto ini yang akan dihidupkan jadi video.'
          : lim.minImages === lim.maxImages
            ? `Siapkan tepat ${lim.maxImages} foto${mode === 'first_last' ? ': foto pertama jadi awal video, foto kedua jadi akhirnya' : ' referensi'}.`
            : `Siapkan ${lim.minImages}–${lim.maxImages} foto referensi (orang, produk, tempat) yang mau muncul di video.`)
    }
    if (lim.video === 'required') {
      lines.push(mode === 'video_edit'
        ? 'Siapkan 1 video yang mau diedit.'
        : 'Siapkan 1 video referensi — gerakan/gayanya jadi panduan hasil video.')
    } else if (lim.video === 'optional') {
      lines.push(`Video referensi boleh ditambah sampai ${lim.maxVideos} (opsional).`)
    }
  }
  if (meta.apiModel === 'grok_imagine') {
    lines.push('Prompt boleh dikosongkan asal ada foto; tanpa foto, prompt wajib diisi.')
  } else if (mode === 'multi_ref') {
    lines.push('Prompt boleh dikosongkan asal ada foto/video referensi; tanpa referensi, prompt wajib diisi.')
  } else {
    lines.push('Prompt boleh dikosongkan; isi bila mau mengarahkan hasil videonya.')
  }
  lines.push(meta.durations.length > 0
    ? `Durasi bisa dipilih ${meta.durations.join('/')} detik di langkah 5 · ${meta.resolution}. Harga sama untuk semua durasi model ini.`
    : `Durasi ${meta.durationLabel} · ${meta.resolution} — terkunci untuk model ini, tidak bisa diubah.`)
  return lines
}

export function drghiRatioLabel(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'Lebar 16:9 (Landscape)'
    case '9:16': return 'Tegak 9:16 (Portrait)'
    case '1:1': return 'Kotak 1:1'
    default: return ratio
  }
}

export function drghiRatioHint(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'YouTube / layar lebar'
    case '9:16': return 'Reels / TikTok / Shorts'
    case '1:1': return 'Feed persegi'
    default: return ''
  }
}

/**
 * Validasi sebelum generate (alasan tampil di dekat tombol, sebelum
 * saldo Rupiah dipotong). Cermin `buildDirghiPayload`: media per
 * mode, syarat foto/prompt Grok & multi_ref, batas prompt spec.
 * Prompt Drghi memang boleh kosong (pengecualian validasi lama).
 * Saldo dicek terpisah oleh halaman. Mengembalikan pesan atau null.
 */
export function drghiValidate(
  meta: DrghiModelMeta,
  mode: string,
  prompt: string,
  counts: { images: number; videos: number; audios: number },
): string | null {
  const lim = drghiModeLimits(meta, mode)
  const modeLabel = drghiModeMetaOf(meta, mode).labelId
  if (counts.audios > 0) {
    return `${meta.label} tidak memakai audio referensi. Hapus audionya di langkah 6.`
  }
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
    return mode === 'video_edit'
      ? `Mode ${modeLabel} butuh 1 video yang mau diedit — lampirkan dulu di langkah 6.`
      : `Mode ${modeLabel} butuh 1 video referensi — lampirkan dulu di langkah 6.`
  }
  if (lim.video === 'none' && counts.videos > 0) {
    return `Mode ${modeLabel} tidak memakai video referensi. Hapus videonya di langkah 6, atau ganti cara pakai di langkah 4.`
  }
  if (counts.videos > lim.maxVideos) {
    return `${meta.label} mode ${modeLabel} menerima maks ${lim.maxVideos} video (sekarang ${counts.videos}). Hapus kelebihannya di langkah 6.`
  }
  const teks = prompt.trim()
  if (meta.apiModel === 'grok_imagine' && counts.images === 0 && !teks) {
    return 'Grok Imagine butuh foto atau prompt — lampirkan foto di langkah 6, atau tulis prompt di langkah 7.'
  }
  if (mode === 'multi_ref' && counts.images === 0 && counts.videos === 0 && !teks) {
    return 'Mode Multi-Referensi butuh prompt atau media referensi — lampirkan di langkah 6, atau tulis prompt di langkah 7.'
  }
  if (meta.promptMax > 0 && teks.length > meta.promptMax) {
    return `Prompt terlalu panjang untuk ${meta.label}: maks ${meta.promptMax.toLocaleString('id-ID')} karakter (sekarang ${teks.length.toLocaleString('id-ID')}).`
  }
  return null
}
