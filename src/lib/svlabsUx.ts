/**
 * ARKX SV labs (provider `seavi`) di halaman Image to Video (jalur
 * Model Video Biasa) — sumber kebenaran UI bersama.
 *
 * Ritme yang sama dengan Omni Flash Nxbot: member memilih MODEL AI
 * dulu, lalu membaca kebutuhan model itu, mengatur ukuran/durasi,
 * baru melampirkan media, menulis prompt, dan generate. Urutan ini
 * tidak boleh kebalik (upload dulu baru pilih model).
 *
 * Aturan lampiran/durasi/rasio/token TIDAK dikarang di sini: semuanya
 * diturunkan dari spec katalog `SEAVI_MODELS` (src/lib/seavi.ts) yang
 * juga dipakai payload submit + billing. Modul ini hanya memberi
 * nama bersih, pengelompokan, dan penjelasan bahasa Indonesia.
 * Value katalog (`sv:*`), apiModel, tarif token, dan billing tidak
 * berubah.
 */
import { SEAVI_MODELS, type SeaviModelSpec } from './seavi.js'

export type SvlabsGroupId = 'sederhana' | 'banyak-foto' | 'referensi' | 'panjang'

export interface SvlabsGroup {
  id: SvlabsGroupId
  label: string
  desc: string
}

export const SVLABS_GROUPS: SvlabsGroup[] = [
  {
    id: 'sederhana',
    label: '📷 Foto Jadi Video (paling sederhana)',
    desc: 'Cukup 1 foto + prompt. Cocok untuk yang baru pertama kali.',
  },
  {
    id: 'banyak-foto',
    label: '🧩 Banyak Foto Jadi Video',
    desc: 'Beberapa foto referensi digabung dalam satu video.',
  },
  {
    id: 'referensi',
    label: '🎬 Referensi Foto + Video (+ Audio)',
    desc: 'Foto wajib, video & audio referensi boleh ditambah bila modelnya mendukung.',
  },
  {
    id: 'panjang',
    label: '⏱️ Video Panjang (sampai 30–45 detik)',
    desc: 'Durasi lebih panjang dari model lain, referensi foto/video/audio lengkap.',
  },
]

interface SvlabsCatalogEntry {
  /** Value katalog halaman (`sv:<apiModel>`). */
  value: string
  group: SvlabsGroupId
  /** Nama bersih untuk member (tanpa kode server yang membingungkan). */
  label: string
  /** Pembeda nyata, terutama dua model bernama sama "Wan 3.0". */
  pembeda: string
  badge?: string
  promptPlaceholder: string
}

const CONTOH_FOTO = 'Contoh: orang di foto tersenyum lalu melambai ke kamera, rambut tertiup angin pelan...'
const CONTOH_MULTI = 'Contoh: gabungkan orang dari foto pertama memakai produk dari foto kedua, berjalan di pasar malam...'
const CONTOH_REF = 'Contoh: tiru gerakan dari video referensi, orangnya tetap seperti di foto, suasana sinematik...'

/** 16 model video SV labs di katalog halaman, urutan tampil per kelompok. */
export const SVLABS_CATALOG: SvlabsCatalogEntry[] = [
  // ── Foto jadi video (1 foto) ──
  { value: 'sv:kling25_turbo_server23', group: 'sederhana', label: 'Kling 2.5 Turbo', pembeda: 'Paling cepat · 1 foto', badge: 'Disarankan untuk pemula', promptPlaceholder: CONTOH_FOTO },
  { value: 'sv:kling3_server10', group: 'sederhana', label: 'Kling 3', pembeda: '1 foto · durasi 6/10 detik', promptPlaceholder: CONTOH_FOTO },
  { value: 'sv:kling21pro_server10', group: 'sederhana', label: 'Kling 2.1 Pro', pembeda: '1 foto · durasi 5/10 detik', promptPlaceholder: CONTOH_FOTO },
  { value: 'sv:sora2_server10', group: 'sederhana', label: 'Sora 2', pembeda: '1 foto · ukuran mengikuti foto', promptPlaceholder: CONTOH_FOTO },
  { value: 'sv:wan30_server19', group: 'sederhana', label: 'Wan 3.0 (bisa audio)', pembeda: 'Server 19 · 1 foto + audio referensi opsional', promptPlaceholder: CONTOH_FOTO },
  { value: 'sv:wan3_server23', group: 'sederhana', label: 'Wan 3.0 (1 foto saja)', pembeda: 'Server 23 · 1 foto, tanpa audio/video referensi', promptPlaceholder: CONTOH_FOTO },
  // ── Banyak foto ──
  { value: 'sv:grok_imagine_s15', group: 'banyak-foto', label: 'Grok Imagine', pembeda: '1–7 foto referensi', promptPlaceholder: CONTOH_MULTI },
  { value: 'sv:seedance2_multi_s15', group: 'banyak-foto', label: 'Seedance 2 Multi', pembeda: '1–2 foto referensi', promptPlaceholder: CONTOH_MULTI },
  // ── Referensi foto + video (+ audio) ──
  { value: 'sv:seedance2_mini_omni_server23', group: 'referensi', label: 'Seedance 2 Mini Omni', pembeda: '1–8 foto + 1 video opsional · 1 token', badge: 'Referensi lengkap, 1 token', promptPlaceholder: CONTOH_REF },
  { value: 'sv:wan30_omni_server23', group: 'referensi', label: 'Wan 3.0 Omni', pembeda: '1–10 foto + maks 2 video opsional · 1 token', promptPlaceholder: CONTOH_REF },
  { value: 'sv:seedance2_omni_server10', group: 'referensi', label: 'Seedance 2 Omni', pembeda: '1–9 foto + video & audio opsional', promptPlaceholder: CONTOH_REF },
  { value: 'sv:gemini_omni_server19', group: 'referensi', label: 'Gemini Omni', pembeda: '1–9 foto + maks 3 video & audio opsional', promptPlaceholder: CONTOH_REF },
  { value: 'sv:gemini_omni_12_server10', group: 'referensi', label: 'Gemini Omni 1.2', pembeda: '1–9 foto + video & audio opsional', promptPlaceholder: CONTOH_REF },
  // ── Video panjang ──
  { value: 'sv:wan30_prime_server19', group: 'panjang', label: 'Wan 3.0 Prime', pembeda: 'Sampai 30 detik · foto + video + audio', promptPlaceholder: CONTOH_REF },
  { value: 'sv:seedance25_server10', group: 'panjang', label: 'Seedance 2.5', pembeda: 'Sampai 30 detik · 1–20 foto + video + audio', promptPlaceholder: CONTOH_REF },
  { value: 'sv:happywan_server19', group: 'panjang', label: 'HappyWan', pembeda: 'Sampai 45 detik · 1–50 foto + video + audio · prompt boleh kosong', promptPlaceholder: 'Boleh dikosongkan — atau tulis arah videonya, mis. kamera bergerak pelan mengelilingi subjek...' },
]

export interface SvlabsModelMeta extends SvlabsCatalogEntry {
  apiModel: string
  spec: SeaviModelSpec
  /** Token per generate (mengikuti override admin bila spec diberikan). */
  tokens: number
  minImages: number
  maxImages: number
  /** Video referensi: 0 = tidak menerima; min selalu 0 (opsional). */
  maxVideos: number
  audio: boolean
  promptOptional: boolean
  promptMax: number
  aspects: string[]
  durations: number[]
}

export function svlabsApiModelOfValue(value: string): string {
  return value.startsWith('sv:') ? value.slice(3) : value
}

export function svlabsMetaOfValue(
  value: string,
  specOverride?: SeaviModelSpec,
): SvlabsModelMeta | null {
  const entry = SVLABS_CATALOG.find((m) => m.value === value)
  if (!entry) return null
  const apiModel = svlabsApiModelOfValue(value)
  const spec = specOverride && specOverride.id === apiModel ? specOverride : SEAVI_MODELS[apiModel]
  if (!spec) return null
  return {
    ...entry,
    apiModel,
    spec,
    tokens: spec.tokens,
    minImages: spec.imageMode === 'none' ? 0 : spec.imageMin ?? (spec.imageMode === 'single' ? 1 : 0),
    maxImages: spec.imageMode === 'none' ? 0 : spec.imageMode === 'single' ? 1 : spec.imageMax ?? 0,
    maxVideos: spec.videoMode === 'none' ? 0 : spec.videoMax ?? 1,
    audio: !!spec.audio,
    promptOptional: spec.promptRequired === false,
    promptMax: spec.promptMax ?? 0,
    aspects: spec.aspects ?? [],
    durations: spec.durations ?? [],
  }
}

export function svlabsModelsInGroup(group: SvlabsGroupId): SvlabsModelMeta[] {
  return SVLABS_CATALOG
    .filter((m) => m.group === group)
    .map((m) => svlabsMetaOfValue(m.value))
    .filter((m): m is SvlabsModelMeta => !!m)
}

/** Badge kebutuhan input untuk kartu model, mis. "📷 1–9 foto · 🎬 video opsional · 🎵 audio opsional". */
export function svlabsInputBadges(meta: SvlabsModelMeta): string[] {
  const badges: string[] = []
  badges.push(meta.maxImages === 1
    ? '📷 1 foto wajib'
    : `📷 ${meta.minImages}–${meta.maxImages} foto wajib`)
  if (meta.maxVideos > 0) {
    badges.push(meta.maxVideos === 1 ? '🎬 1 video opsional' : `🎬 maks ${meta.maxVideos} video opsional`)
  }
  if (meta.audio) badges.push('🎵 audio opsional')
  badges.push(meta.promptOptional ? '✍️ prompt boleh kosong' : '✍️ prompt wajib')
  return badges
}

/** Penjelasan cara pakai model terpilih (langkah 4), bahasa sederhana. */
export function svlabsCaraPakai(meta: SvlabsModelMeta): string[] {
  const lines: string[] = []
  lines.push(meta.maxImages === 1
    ? 'Siapkan tepat 1 foto — foto ini yang akan dihidupkan jadi video.'
    : `Siapkan ${meta.minImages}–${meta.maxImages} foto referensi (orang, produk, tempat) yang mau muncul di video.`)
  if (meta.maxVideos > 0) {
    lines.push(meta.maxVideos === 1
      ? 'Video referensi boleh ditambah 1 (opsional) — gerak/gaya videonya jadi panduan. Tanpa video pun tetap bisa.'
      : `Video referensi boleh ditambah sampai ${meta.maxVideos} (opsional) — gerak/gayanya jadi panduan. Tanpa video pun tetap bisa.`)
  }
  if (meta.audio) {
    lines.push('Audio referensi boleh ditambah 1 (opsional) — jadi panduan suara/musik. Ini audio masukan dari kamu, bukan janji suara hasil.')
  }
  lines.push(meta.promptOptional
    ? 'Prompt boleh dikosongkan; isi bila mau mengarahkan hasil videonya.'
    : 'Prompt wajib diisi — tulis apa yang terjadi di videonya.')
  if (meta.aspects.length === 0) {
    lines.push('Ukuran video mengikuti foto yang kamu upload — tidak ada pilihan rasio untuk model ini.')
  }
  return lines
}

export function svlabsRatioLabel(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'Lebar 16:9 (Landscape)'
    case '9:16': return 'Tegak 9:16 (Portrait)'
    case '1:1': return 'Kotak 1:1'
    case '4:3': return 'Lebar 4:3'
    case '3:4': return 'Tegak 3:4'
    default: return ratio
  }
}

export function svlabsRatioHint(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'YouTube / layar lebar'
    case '9:16': return 'Reels / TikTok / Shorts'
    case '1:1': return 'Feed persegi'
    case '4:3': return 'Layar klasik lebar'
    case '3:4': return 'Potret tegak'
    default: return ''
  }
}

/**
 * Validasi sebelum generate (alasan tampil di dekat tombol, sebelum
 * token dipotong). Mengembalikan pesan Indonesia atau null bila siap.
 * Saldo token dicek terpisah oleh halaman (datanya dari wallet).
 */
export function svlabsValidate(
  meta: SvlabsModelMeta,
  prompt: string,
  counts: { images: number; videos: number; audios: number },
): string | null {
  if (counts.images < meta.minImages) {
    return meta.maxImages === 1
      ? `${meta.label} butuh tepat 1 foto — lampirkan dulu di langkah 6.`
      : `${meta.label} butuh minimal ${meta.minImages} foto — lampirkan dulu di langkah 6.`
  }
  if (counts.images > meta.maxImages) {
    return `${meta.label} menerima maks ${meta.maxImages} foto (sekarang ${counts.images}). Hapus kelebihannya di langkah 6.`
  }
  if (counts.videos > meta.maxVideos) {
    return meta.maxVideos === 0
      ? `${meta.label} tidak memakai video referensi. Hapus videonya di langkah 6.`
      : `${meta.label} menerima maks ${meta.maxVideos} video referensi (sekarang ${counts.videos}).`
  }
  if (counts.audios > 0 && !meta.audio) {
    return `${meta.label} tidak memakai audio referensi. Hapus audionya di langkah 6.`
  }
  if (counts.audios > 1) return `${meta.label} menerima maks 1 audio referensi.`
  if (!meta.promptOptional && !prompt.trim()) {
    return 'Prompt wajib diisi — tulis deskripsi videonya di langkah 7.'
  }
  if (meta.promptMax > 0 && prompt.trim().length > meta.promptMax) {
    return `Prompt terlalu panjang untuk ${meta.label}: maks ${meta.promptMax.toLocaleString('id-ID')} karakter (sekarang ${prompt.trim().length.toLocaleString('id-ID')}).`
  }
  return null
}
