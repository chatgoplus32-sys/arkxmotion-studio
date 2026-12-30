/**
 * ARKX Studio (provider `universeai`) di halaman Image to Video (jalur
 * Model Video Biasa) — sumber kebenaran UI bersama.
 *
 * Ritme yang sama dengan Nxbot, SV labs, PSbot, dan Drghi: member
 * memilih MODEL AI dulu, lalu cara pakai/mode model itu, mengatur
 * ukuran/durasi/resolusi, baru melampirkan media, menulis prompt, dan
 * generate. Urutan ini tidak boleh kebalik (upload dulu baru pilih
 * model).
 *
 * Katalog halaman berisi 96 entri (model × mode) dari 37 model video
 * biasa — model gambar/musik, Motion Control, dan Upscale tinggal di
 * halamannya masing-masing (lihat `universeAiImageToVideoCatalogEntries`
 * di shared/universeaiSpec.ts). Di sini 37 model itu ditata per
 * keluarga supaya pemula tidak tenggelam; mode dipilih di langkah 4
 * dan tetap mengkodekan value katalog yang sama persis
 * (`ua:<apiModel>:<mode>`).
 *
 * Aturan lampiran/mode/durasi/rasio/harga TIDAK dikarang di sini:
 * semuanya diturunkan dari spec shared yang juga dipakai payload
 * submit (`buildUniverseAiPayload`) + billing wallet per combo
 * model|mode|durasi|resolusi. Harga tampil dibaca dari harga efektif
 * server (sinkron API + pin admin) lewat effectivePricing, jadi harga
 * tampil = harga tagih. Model HappyWAN
 * bertarif per detik: totalnya dihitung dari combo harga yang sama,
 * bukan angka karangan. Value katalog, apiModel, tarif, dan billing
 * tidak berubah.
 */
import {
  UNIVERSEAI_MODELS,
  parseUniverseAiModelValue,
  universeAiComboKey,
  universeAiImageToVideoCatalogEntries,
  universeAiModeDurations,
  type UniverseAiModeSpec,
  type UniverseAiModelSpec,
  type UniverseAiPrice,
} from '../../shared/universeaiSpec.js'
import { isUniverseAiComboDisabledClient, universeAiEffectivePrice } from './effectivePricing.js'

export type StudioGroupId = 'seedance' | 'happywan' | 'wan' | 'kling-minimax' | 'lainnya'

export interface StudioGroup {
  id: StudioGroupId
  label: string
  desc: string
}

export const STUDIO_GROUPS: StudioGroup[] = [
  {
    id: 'seedance',
    label: '🌱 Seedance',
    desc: 'Keluarga Seedance 2.0–2.6: dari teks, foto, frame awal+akhir, sampai video referensi. Durasi 15–30 detik.',
  },
  {
    id: 'happywan',
    label: '🐴 HappyWAN',
    desc: 'Video panjang sampai 45 detik, foto referensi sampai 50, ada mode edit video. Sebagian bertarif per detik — totalnya selalu ditampilkan sebelum generate.',
  },
  {
    id: 'wan',
    label: '🌊 Wan 3.0',
    desc: 'Keluarga Wan 3.0: foto jadi video 14–30 detik dan video referensi, harga menengah.',
  },
  {
    id: 'kling-minimax',
    label: '🎞️ Kling & MiniMax',
    desc: 'Kling 4.0/4.5 dan MiniMax H3: teks, foto, subjek konsisten, dan frame awal+akhir.',
  },
  {
    id: 'lainnya',
    label: '✨ Lainnya',
    desc: 'PixVerse V7, OmniFlash, MuseAI, MAGI 2, dan Nonax — termasuk yang paling murah di ARKX Studio.',
  },
]

/** Keluarga model menurut id katalog; model baru yang belum dikenal masuk Lainnya. */
export function studioGroupOf(apiModel: string): StudioGroupId {
  if (apiModel.startsWith('seedance')) return 'seedance'
  if (apiModel === 'happywan' || apiModel === 'hwlite' || apiModel.startsWith('wan4')) return 'happywan'
  if (apiModel.startsWith('wan_30') || apiModel.startsWith('wan3') || apiModel.startsWith('wan30')) return 'wan'
  if (apiModel.startsWith('kling') || apiModel.startsWith('k45') || apiModel.startsWith('mmx') || apiModel.startsWith('minimax')) return 'kling-minimax'
  return 'lainnya'
}

export type StudioFilterId = 'semua' | 'tanpa-foto' | 'foto' | 'video' | 'audio'

export const STUDIO_FILTERS: Array<{ id: StudioFilterId; label: string }> = [
  { id: 'semua', label: 'Semua model' },
  { id: 'tanpa-foto', label: '✍️ Bisa tanpa foto' },
  { id: 'foto', label: '📷 Pakai foto' },
  { id: 'video', label: '🎬 Pakai video referensi' },
  { id: 'audio', label: '🎵 Bisa pakai audio' },
]

export interface StudioModelMeta {
  apiModel: string
  spec: UniverseAiModelSpec
  group: StudioGroupId
  /** Nama bersih untuk member (nama katalog apa adanya). */
  label: string
  /** Pembeda nyata: jumlah cara pakai · durasi · resolusi. */
  pembeda: string
  /** Mode nyata model ini yang tampil di halaman ini, urutan katalog. */
  modes: UniverseAiModeSpec[]
  /** Harga combo termurah semua mode model ini (harga "mulai"). */
  minPrice: number
  /** Harga combo termahal semua mode (edit per detik bisa sangat besar). */
  maxPrice: number
  /** Ada tarif per detik (harga naik mengikuti durasi). */
  perDetik: boolean
  promptMax: number
  aspects: string[]
  promptPlaceholder: string
}

const CONTOH_TEKS = 'Contoh: drone terbang pelan di atas kota saat matahari terbenam, lampu jalan mulai menyala, sinematik...'
const CONTOH_FOTO = 'Contoh: orang di foto tersenyum lalu melambai ke kamera, rambut tertiup angin pelan, kamera bergerak pelan...'
const CONTOH_MULTI = 'Contoh: gabungkan orang dan produk dari foto referensi, berjalan di pasar malam yang ramai...'
const CONTOH_REF = 'Contoh: tiru gerakan dari video referensi, orangnya tetap seperti di foto, suasana sinematik...'
const CONTOH_EDIT = 'Contoh: ubah suasana video jadi malam hari dengan lampu neon, gerakannya tetap sama...'

function durasiLabelDari(durations: string[]): string {
  const numerik = durations.map((d) => Number.parseInt(d, 10)).filter((d) => Number.isFinite(d))
  const unik = [...new Set(numerik)].sort((a, b) => a - b)
  if (unik.length === 0) return durations[0] || ''
  if (unik.length > 4) return `${unik[0]}–${unik[unik.length - 1]} detik`
  return `${unik.join('/')} detik`
}

function metaDariSpec(spec: UniverseAiModelSpec, modes: UniverseAiModeSpec[]): StudioModelMeta {
  const combos = spec.prices.filter((p) => modes.some((m) => m.value === p.mode))
  const prices = combos.map((c) => universeAiEffectivePrice(universeAiComboKey(spec.id, c.mode, c.duration, c.resolution), c.price))
  // Durasi mode edit = detik tertagih (2× sumber), bukan durasi hasil —
  // jangan ikutkan ke pembeda kartu.
  const durations = modes
    .filter((m) => spec.editMode !== m.value)
    .flatMap((m) => universeAiModeDurations(spec, m))
  const resolutions = [...new Set(combos.map((c) => c.resolution).filter(Boolean))]
  const perDetik = modes.some((m) => resolutions.some((r) => studioPerSecondRate(spec, m.value, r) != null))
  return {
    apiModel: spec.id,
    spec,
    group: studioGroupOf(spec.id),
    label: spec.name,
    pembeda: `${modes.length} cara pakai · ${durasiLabelDari(durations)}${resolutions.length ? ` · ${resolutions.join('/')}` : ''}`,
    modes,
    minPrice: prices.length ? Math.min(...prices) : 0,
    maxPrice: prices.length ? Math.max(...prices) : 0,
    perDetik,
    promptMax: spec.promptMax,
    aspects: spec.aspects,
    promptPlaceholder: modes.some((m) => spec.editMode === m.value)
      ? CONTOH_EDIT
      : modes.some((m) => m.video === 'required')
        ? CONTOH_REF
        : modes.some((m) => m.maxImages > 1)
          ? CONTOH_MULTI
          : modes.some((m) => m.minImages === 0 && m.maxImages === 0)
            ? CONTOH_TEKS
            : CONTOH_FOTO,
  }
}

/**
 * 37 model video ARKX Studio di halaman ini, urutan kelompok keluarga
 * lalu harga mulai termurah. Diturunkan dari entri katalog halaman
 * (96 model×mode) supaya tidak ada model yang hilang/bertambah diam-diam.
 */
export function studioCatalog(): StudioModelMeta[] {
  const entries = universeAiImageToVideoCatalogEntries().filter((e) =>
    e.combos.some((c) => !isUniverseAiComboDisabledClient(universeAiComboKey(e.apiModel, c.mode, c.duration, c.resolution))))
  const byModel = new Map<string, UniverseAiModeSpec[]>()
  for (const e of entries) {
    const spec = UNIVERSEAI_MODELS[e.apiModel]
    const mode = spec?.modes.find((m) => m.value === e.mode)
    if (!spec || !mode) continue
    byModel.set(e.apiModel, [...(byModel.get(e.apiModel) || []), mode])
  }
  const groupOrder = new Map(STUDIO_GROUPS.map((g, i) => [g.id, i]))
  return [...byModel.entries()]
    .map(([apiModel, modes]) => metaDariSpec(UNIVERSEAI_MODELS[apiModel], modes))
    .sort((a, b) =>
      (groupOrder.get(a.group)! - groupOrder.get(b.group)!)
      || a.minPrice - b.minPrice
      || a.label.localeCompare(b.label))
}

export function studioModelsInGroup(group: StudioGroupId): StudioModelMeta[] {
  return studioCatalog().filter((m) => m.group === group)
}

export interface StudioParsedMeta {
  meta: StudioModelMeta
  mode: UniverseAiModeSpec
}

/** Meta dari value katalog `ua:<apiModel>:<mode>`; null bila bukan model halaman ini. */
export function studioMetaOfValue(value: string): StudioParsedMeta | null {
  const parsed = parseUniverseAiModelValue(value || '')
  if (!parsed) return null
  const meta = studioCatalog().find((m) => m.apiModel === parsed.spec.id)
  const mode = meta?.modes.find((m) => m.value === parsed.mode.value)
  return meta && mode ? { meta, mode } : null
}

export function studioValueFor(apiModel: string, mode: string): string {
  return `ua:${apiModel}:${mode}`
}

/** Cara pakai awal yang paling mudah: teks dulu, lalu foto, video terakhir. */
export function studioDefaultMode(meta: StudioModelMeta): string {
  const urutan = ['text-to-video', 't2v', 'image-to-video', 'i2v', 'sfv', 'first-end-frame', 'subject']
  for (const v of urutan) {
    if (meta.modes.some((m) => m.value === v)) return v
  }
  return meta.modes[0]?.value || 'image-to-video'
}

export function studioModeSpecOf(meta: StudioModelMeta, mode: string): UniverseAiModeSpec {
  return meta.modes.find((m) => m.value === mode) || meta.modes[0]
}

export interface StudioModeMeta {
  mode: string
  labelId: string
  labelEn: string
  desc: string
}

/** Label mode yang jujur untuk model ini (value sama bisa beda arti per model). */
export function studioModeMetaOf(meta: StudioModelMeta, mode: string): StudioModeMeta {
  const m = studioModeSpecOf(meta, mode)
  const labelEn = m.label
  if (meta.spec.editMode === m.value) {
    return { mode: m.value, labelId: 'Edit Video', labelEn, desc: 'Upload 1 video yang mau diedit, boleh ditambah foto/audio referensi. Harga mengikuti durasi video sumber (dihitung 2×).' }
  }
  switch (m.value) {
    case 'text-to-video':
    case 't2v':
      return { mode: m.value, labelId: 'Video dari Teks', labelEn, desc: 'Tidak perlu upload — video dibuat dari prompt tulisan saja.' }
    case 'sfv':
      return { mode: m.value, labelId: 'Foto Awal Jadi Video', labelEn, desc: 'Tepat 1 foto jadi gambar awal, lalu dihidupkan mengikuti prompt.' }
    case 'first-end-frame':
      if (m.label === 'Image to Video' && m.minImages === 0) {
        return { mode: m.value, labelId: 'Foto Jadi Video', labelEn, desc: 'Foto referensi boleh ditambah sampai 2, atau tanpa foto sama sekali.' }
      }
      return m.minImages >= 2
        ? { mode: m.value, labelId: 'Foto Awal + Akhir', labelEn, desc: 'Tepat 2 foto: foto pertama jadi awal video, foto kedua jadi akhirnya.' }
        : { mode: m.value, labelId: 'Foto Awal + Akhir', labelEn, desc: '1–2 foto: foto pertama jadi awal video, foto kedua (bila ada) jadi akhirnya.' }
    case 'subject':
      if (meta.apiModel === 'pixverse_v7') {
        return { mode: m.value, labelId: 'Subjek (1 foto)', labelEn, desc: 'Tepat 1 foto subjek (orang/produk) yang jadi pemeran utama videonya.' }
      }
      return { mode: m.value, labelId: 'Subjek Konsisten', labelEn, desc: 'Tepat 1 foto subjek (orang/produk) yang jadi pemeran utama videonya.' }
    case 'video-to-video':
      if (meta.apiModel === 'pixverse_v7') {
        return { mode: m.value, labelId: 'Edit Video (video acuan)', labelEn, desc: 'Upload 1 video acuan yang mau diubah mengikuti prompt, boleh ditambah foto referensi sampai 10.' }
      }
      return { mode: m.value, labelId: 'Video Referensi Jadi Video', labelEn, desc: 'Gerakan/gaya video referensi jadi panduan, subjeknya dari foto kamu.' }
    case 'extend':
      return { mode: m.value, labelId: 'Lanjutkan Video', labelEn, desc: 'Upload 1 video, hasilnya kelanjutan dari video itu. Prompt boleh dikosongkan.' }
    case 'r2v':
      return { mode: m.value, labelId: 'Referensi Video + Foto', labelEn, desc: '1 foto + 1 video referensi: gerakan videonya ditiru subjek dari foto.' }
    case 'image-to-video':
    case 'i2v':
    default:
      if (m.label === 'Reference to Video') {
        return { mode: m.value, labelId: 'Foto Referensi Jadi Video', labelEn, desc: `Upload ${m.minImages}–${m.maxImages} foto referensi (orang, produk, tempat), lalu jelaskan videonya di prompt.` }
      }
      if (m.minImages === 0) {
        return { mode: m.value, labelId: 'Teks atau Foto Jadi Video', labelEn, desc: 'Tanpa foto: video dari prompt saja. Dengan foto: foto jadi referensi/awal videonya.' }
      }
      return {
        mode: m.value, labelId: 'Foto Jadi Video', labelEn,
        desc: m.maxImages === 1
          ? 'Tepat 1 foto yang dihidupkan jadi video mengikuti prompt.'
          : `Upload ${m.minImages}–${m.maxImages} foto yang jadi bahan videonya, lalu jelaskan gerakannya di prompt.`,
      }
  }
}

export interface StudioModeLimits {
  minImages: number
  maxImages: number
  video: 'none' | 'optional' | 'required'
  maxVideos: number
  audio: 'none' | 'optional' | 'required'
  maxAudios: number
  promptRequired: boolean
}

/** Batas lampiran satu mode — persis spec yang divalidasi payload. */
export function studioModeLimits(meta: StudioModelMeta, mode: string): StudioModeLimits {
  const m = studioModeSpecOf(meta, mode)
  return {
    minImages: m.minImages,
    maxImages: m.maxImages,
    video: m.video ?? 'none',
    maxVideos: m.video ? 1 : 0,
    audio: m.audio ?? 'none',
    maxAudios: m.audio ? 1 : 0,
    promptRequired: m.promptRequired,
  }
}

/** Kebutuhan lampiran mode dalam satu kalimat pendek. */
export function studioModeButuh(meta: StudioModelMeta, mode: string): string {
  const lim = studioModeLimits(meta, mode)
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
  const prompt = lim.promptRequired ? 'prompt wajib' : 'prompt boleh kosong'
  return [foto, video, audio, prompt].filter(Boolean).join(' + ')
}

/** Badge kebutuhan input untuk kartu model (semua cara pakai model itu). */
export function studioInputBadges(meta: StudioModelMeta): string[] {
  const badges: string[] = []
  const bisaTanpaFoto = meta.modes.some((m) => m.minImages === 0 && m.video !== 'required')
  const maxFoto = Math.max(...meta.modes.map((m) => m.maxImages))
  const minFoto = Math.min(...meta.modes.map((m) => m.minImages))
  if (bisaTanpaFoto) badges.push('✍️ bisa tanpa foto')
  if (maxFoto > 0) {
    badges.push(minFoto === 0
      ? `📷 foto opsional maks ${maxFoto}`
      : maxFoto === 1
        ? '📷 1 foto wajib'
        : `📷 ${minFoto}–${maxFoto} foto`)
  }
  if (meta.modes.some((m) => m.video === 'required')) {
    badges.push(meta.modes.every((m) => m.video === 'required')
      ? '🎬 1 video referensi wajib'
      : '🎬 bisa pakai video referensi')
  } else if (meta.modes.some((m) => m.video === 'optional')) {
    badges.push('🎬 video referensi opsional')
  }
  if (meta.modes.some((m) => m.audio)) badges.push('🎵 audio referensi opsional')
  if (meta.modes.length > 1) badges.push(`${meta.modes.length} cara pakai`)
  return badges
}

/** Model lolos filter kemampuan yang dipilih member? */
export function studioLolosFilter(meta: StudioModelMeta, filter: StudioFilterId): boolean {
  switch (filter) {
    case 'tanpa-foto': return meta.modes.some((m) => m.minImages === 0 && m.video !== 'required')
    case 'foto': return meta.modes.some((m) => m.maxImages > 0)
    case 'video': return meta.modes.some((m) => !!m.video)
    case 'audio': return meta.modes.some((m) => !!m.audio)
    default: return true
  }
}

/** Combo harga satu mode (sumber: spec.prices yang ditagih wallet). */
export function studioCombos(meta: StudioModelMeta, mode: string): UniverseAiPrice[] {
  return meta.spec.prices
    .filter((p) => p.mode === mode)
    .filter((p) => !isUniverseAiComboDisabledClient(universeAiComboKey(meta.apiModel, p.mode, p.duration, p.resolution)))
    .map((p) => ({ ...p, price: universeAiEffectivePrice(universeAiComboKey(meta.apiModel, p.mode, p.duration, p.resolution), p.price) }))
}

export function studioResolutions(meta: StudioModelMeta, mode: string): string[] {
  return [...new Set(studioCombos(meta, mode).map((c) => c.resolution).filter(Boolean))]
}

/** Durasi combo satu mode, urutan katalog (bisa "15 detik"/"Ikut video"). */
export function studioDurations(meta: StudioModelMeta, mode: string): string[] {
  return [...new Set(studioCombos(meta, mode).map((c) => c.duration))]
}

export interface StudioPerSecond {
  /** Detik pertama yang sudah termasuk harga dasar. */
  firstSeconds: number
  firstPrice: number
  /** Tambahan per detik berikutnya. */
  perSecond: number
}

/**
 * Tarif per detik mode+resolusi ini, hanya bila combo harganya benar-benar
 * linear mengikuti durasi (HappyWAN). Null = harga flat per combo.
 */
export function studioPerSecondRate(
  spec: UniverseAiModelSpec,
  mode: string,
  resolution: string,
): StudioPerSecond | null {
  const combos = spec.prices
    .filter((p) => p.mode === mode && p.resolution === resolution && /^\d+$/.test(p.duration))
    .map((p) => ({ d: Number(p.duration), price: universeAiEffectivePrice(universeAiComboKey(spec.id, p.mode, p.duration, p.resolution), p.price) }))
    .sort((a, b) => a.d - b.d)
  if (combos.length < 3) return null
  const per = (combos[1].price - combos[0].price) / (combos[1].d - combos[0].d)
  if (!Number.isFinite(per) || per <= 0) return null
  for (const c of combos) {
    if (c.price !== combos[0].price + per * (c.d - combos[0].d)) return null
  }
  return { firstSeconds: combos[0].d, firstPrice: combos[0].price, perSecond: per }
}

export interface StudioComboPilihan {
  duration: string
  resolution: string
  price: number
  /** Value state kualitas halaman (`<durasi>|<resolusi>` atau `edit|<resolusi>`). */
  qualityValue: string
  isEdit: boolean
}

/**
 * Combo efektif dari state kualitas halaman. Kualitas basi (dari provider/
 * model lain) jatuh ke combo wajar: durasi 15 detik bila ada, resolusi
 * default spec bila ada — sama dengan yang akan dipilih langkah 5.
 * Mode edit: harga baru diketahui setelah durasi video sumber terbaca
 * (detik tertagih 2× sumber); sebelum itu price = harga minimum resolusi
 * itu dan `pricePasti` false lewat studioHargaPasti().
 */
export function studioComboPilihan(
  meta: StudioModelMeta,
  mode: string,
  quality: string,
  billedSeconds: number | null,
): StudioComboPilihan | null {
  const combos = studioCombos(meta, mode)
  if (combos.length === 0) return null
  const isEdit = meta.spec.editMode === mode
  if (isEdit) {
    const resDariQuality = quality.startsWith('edit|') ? quality.slice(5) : ''
    const resolutions = studioResolutions(meta, mode)
    const resolution = resolutions.includes(resDariQuality)
      ? resDariQuality
      : resolutions.includes(meta.spec.defaults.resolution)
        ? meta.spec.defaults.resolution
        : resolutions[0]
    const combo = billedSeconds != null
      ? combos.find((c) => c.resolution === resolution && Number(c.duration) === billedSeconds)
      : undefined
    const minRes = Math.min(...combos.filter((c) => c.resolution === resolution).map((c) => c.price))
    return {
      duration: billedSeconds != null ? String(billedSeconds) : '',
      resolution,
      price: combo?.price ?? minRes,
      qualityValue: `edit|${resolution}`,
      isEdit: true,
    }
  }
  const exact = combos.find((c) => `${c.duration}|${c.resolution}` === quality)
  if (exact) {
    return { duration: exact.duration, resolution: exact.resolution, price: exact.price, qualityValue: quality, isEdit: false }
  }
  const wajar = combos.find((c) => c.duration === '15' && c.resolution === meta.spec.defaults.resolution)
    || combos.find((c) => c.duration === meta.spec.defaults.duration && c.resolution === meta.spec.defaults.resolution)
    || combos.find((c) => c.duration === '15')
    || combos[0]
  return {
    duration: wajar.duration,
    resolution: wajar.resolution,
    price: wajar.price,
    qualityValue: `${wajar.duration}|${wajar.resolution}`,
    isEdit: false,
  }
}

/** Harga combo sudah pasti (mode edit butuh durasi video sumber terbaca). */
export function studioHargaPasti(meta: StudioModelMeta, mode: string, billedSeconds: number | null): boolean {
  return meta.spec.editMode !== mode || billedSeconds != null
}

/** Penjelasan cara pakai model + mode terpilih (langkah 4). */
export function studioCaraPakai(meta: StudioModelMeta, mode: string): string[] {
  const lines: string[] = []
  const modeMeta = studioModeMetaOf(meta, mode)
  if (meta.modes.length > 1) {
    lines.push(`Model ini punya ${meta.modes.length} cara pakai — kamu sedang memilih "${modeMeta.labelId}". Ganti cara pakainya di kartu mode di bawah bila mau yang lain.`)
  }
  const lim = studioModeLimits(meta, mode)
  if (lim.maxImages === 0 && lim.video === 'none' && lim.audio === 'none') {
    lines.push('Tidak perlu upload apa pun — cukup tulis prompt deskripsi videonya.')
  } else {
    if (lim.maxImages > 0) {
      lines.push(lim.minImages === 0
        ? `Foto boleh ditambah sampai ${lim.maxImages} (opsional) sebagai referensi orang/produk/tempat.`
        : lim.maxImages === 1
          ? 'Siapkan tepat 1 foto — foto ini yang akan jadi bahan videonya.'
          : lim.minImages === lim.maxImages
            ? `Siapkan tepat ${lim.maxImages} foto${mode === 'first-end-frame' ? ': foto pertama jadi awal video, foto kedua jadi akhirnya' : ' referensi'}.`
            : `Siapkan ${lim.minImages}–${lim.maxImages} foto referensi (orang, produk, tempat) yang mau muncul di video.`)
    }
    if (lim.video === 'required') {
      lines.push(meta.spec.editMode === mode
        ? 'Siapkan 1 video yang mau diedit.'
        : mode === 'extend'
          ? 'Siapkan 1 video yang mau dilanjutkan.'
          : 'Siapkan 1 video referensi — gerakan/gayanya jadi panduan hasil video.')
    } else if (lim.video === 'optional') {
      lines.push('Video referensi boleh ditambah 1 (opsional).')
    }
    if (lim.audio === 'optional') {
      lines.push('Audio referensi boleh ditambah 1 file (opsional).')
    } else if (lim.audio === 'required') {
      lines.push('Siapkan 1 file audio referensi (wajib).')
    }
  }
  lines.push(lim.promptRequired
    ? 'Prompt wajib diisi — jelaskan video yang kamu mau.'
    : 'Prompt boleh dikosongkan; isi bila mau mengarahkan hasil videonya.')
  const durations = studioDurations(meta, mode)
  const resolutions = studioResolutions(meta, mode)
  if (meta.spec.editMode === mode) {
    lines.push('Harga edit mengikuti durasi video sumber: detik tertagih = 2× durasi sumber (dibulatkan ke atas, maks 45 detik sumber). Total pastinya tampil di langkah 8 setelah video dilampirkan.')
  } else if (meta.perDetik && durations.length > 4) {
    lines.push(`Durasi bisa dipilih ${durasiLabelDari(durations)} di langkah 5 — model ini bertarif per detik, jadi makin panjang makin mahal. Totalnya tampil sebelum generate.`)
  } else {
    lines.push(`Durasi ${durasiLabelDari(durations)}${resolutions.length ? ` · resolusi ${resolutions.join('/')}` : ''} — pilihan yang tersedia diatur di langkah 5, harga mengikuti combo yang dipilih.`)
  }
  return lines
}

export function studioRatioLabel(ratio: string): string {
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

export function studioRatioHint(ratio: string): string {
  switch (ratio) {
    case '16:9': return 'YouTube / layar lebar'
    case '9:16': return 'Reels / TikTok / Shorts'
    case '1:1': return 'Feed persegi'
    case '21:9': return 'Layar sinema'
    case 'auto': return 'Mengikuti foto sumber'
    default: return ''
  }
}

/** Rasio yang benar-benar dikirim untuk mode ini (kosong = mengikuti sumber). */
export function studioAspects(meta: StudioModelMeta, mode: string): string[] {
  const m = studioModeSpecOf(meta, mode)
  if (m.aspectUsed === false) return []
  return meta.aspects
}

/**
 * Validasi sebelum generate (alasan tampil di dekat tombol, sebelum
 * saldo Rupiah dipotong). Cermin `buildUniverseAiPayload`: media per
 * mode, prompt wajib/opsional + batas spec, rasio, dan detik tertagih
 * mode edit. Saldo dicek terpisah oleh halaman. Null = boleh generate.
 */
export function studioValidate(
  meta: StudioModelMeta,
  mode: string,
  prompt: string,
  counts: { images: number; videos: number; audios: number },
  opts: { ratio?: string; billedSeconds?: number | null } = {},
): string | null {
  const lim = studioModeLimits(meta, mode)
  const modeLabel = studioModeMetaOf(meta, mode).labelId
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
    return meta.spec.editMode === mode
      ? `Mode ${modeLabel} butuh 1 video yang mau diedit — lampirkan dulu di langkah 6.`
      : mode === 'extend'
        ? `Mode ${modeLabel} butuh 1 video yang mau dilanjutkan — lampirkan dulu di langkah 6.`
        : `Mode ${modeLabel} butuh 1 video referensi — lampirkan dulu di langkah 6.`
  }
  if (lim.video === 'none' && counts.videos > 0) {
    return `Mode ${modeLabel} tidak memakai video referensi. Hapus videonya di langkah 6, atau ganti cara pakai di langkah 4.`
  }
  if (counts.videos > lim.maxVideos) {
    return `${meta.label} mode ${modeLabel} menerima maks ${lim.maxVideos} video (sekarang ${counts.videos}). Hapus kelebihannya di langkah 6.`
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
  const teks = prompt.trim()
  if (lim.promptRequired && !teks) {
    return `Mode ${modeLabel} butuh prompt — tulis deskripsi videonya di langkah 7.`
  }
  if (meta.promptMax > 0 && teks.length > meta.promptMax) {
    return `Prompt terlalu panjang untuk ${meta.label}: maks ${meta.promptMax.toLocaleString('id-ID')} karakter (sekarang ${teks.length.toLocaleString('id-ID')}).`
  }
  const aspects = studioAspects(meta, mode)
  const autoOnly = aspects.length === 1 && aspects[0] === 'auto'
  if (!autoOnly && aspects.length > 0 && opts.ratio && !aspects.includes(opts.ratio)) {
    return `Bentuk ${opts.ratio} tidak didukung ${meta.label} — pilih bentuk lain di langkah 5 (${aspects.join(', ')}).`
  }
  if (meta.spec.editMode === mode && opts.billedSeconds == null) {
    return 'Durasi video yang diedit belum terbaca — tunggu sebentar setelah melampirkan video, lalu coba lagi.'
  }
  return null
}
