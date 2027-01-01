// Helper murni untuk pemilih model Image to Video yang ramah pemula.
// Semua diturunkan dari label katalog yang sudah ada — tidak mengubah
// value/harga/model yang bisa dipilih, hanya penyajiannya.

export type ModelCategory = 'teks' | 'gambar' | 'referensi' | 'motion' | 'perpanjang' | 'lainnya'

export const CATEGORY_LABELS: Record<ModelCategory, { label: string; hint: string; icon: string }> = {
  teks: { label: 'Dari Teks', hint: 'Cukup tulis deskripsi, tanpa unggah gambar', icon: '✍️' },
  gambar: { label: 'Dari Gambar', hint: 'Unggah foto, lalu foto itu dianimasikan', icon: '🖼️' },
  referensi: { label: 'Pakai Referensi', hint: 'Pakai gambar/video contoh sebagai panduan', icon: '🎬' },
  motion: { label: 'Motion Control', hint: '1 gambar karakter + 1 video gerakan', icon: '🎭' },
  perpanjang: { label: 'Perpanjang / Edit Video', hint: 'Lanjutkan atau ubah video yang sudah ada', icon: '⏩' },
  lainnya: { label: 'Lainnya', hint: 'Model video lainnya', icon: '🎥' },
}

export interface PickerModel {
  value: string
  label: string
  cr: number
  apiModel?: string
  familyLabel?: string
}

export interface ModelPresentation {
  /** Nama bersih tanpa emoji, tanpa nama provider berulang, tanpa awalan mode. */
  name: string
  category: ModelCategory
  /** Keluarga model polos (Seedance, Kling, WAN, …) untuk chip kelompok. */
  family: string
  badges: string[]
  premium: boolean
}

const EMOJI_PREFIX = /^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B50}\u{26A1}\s]+/u

/** Buang emoji di awal dan akhiran "(Nama Provider)" dari label katalog. */
export function cleanModelLabel(label: string): string {
  return label
    .replace(EMOJI_PREFIX, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/\s*⭐\s*/g, ' ')
    .trim()
}

/** Mode ARKX Studio terkunci di value `ua:<apiModel>:<mode>` — lebih akurat dari label. */
export function universeAiModeOf(value: string): string | null {
  return /^ua:[^:]+:(.+)$/.exec(String(value || '').trim())?.[1] || null
}

export function modelCategory(model: PickerModel): ModelCategory {
  const text = `${model.label} ${model.apiModel || ''} ${model.value}`.toLowerCase()
  if (/motion control|klingmc|_motion\b/.test(text)) return 'motion'
  // ARKX Studio: kategori dari mode aslinya, bukan kata di label (label
  // "Reference to Video" di sana tetap berarti dari gambar, dan
  // "Teks ke Video" tidak boleh jatuh ke kategori gambar).
  const uaMode = universeAiModeOf(model.value)
  if (uaMode) {
    if (uaMode === 'text-to-video' || uaMode === 't2v') return 'teks'
    if (uaMode === 'extend') return 'perpanjang'
    if (uaMode === 'video-to-video') return /edit/i.test(model.label) ? 'perpanjang' : 'referensi'
    if (uaMode === 'r2v') return 'referensi'
    return 'gambar'
  }
  if (/extend|perpanjang|video_edit|edit video|omni-flash-edit/.test(text)) return 'perpanjang'
  if (/reference|r2v|ref-to|ref2v|multi|ingredients/.test(text)) return 'referensi'
  if (/text to video|t2v|dari teks/.test(text)) return 'teks'
  if (/image to video|i2v|start frame|sfv|first & last|first_last|subject|subjek/.test(text)) return 'gambar'
  // Halaman ini Image to Video: model tanpa penanda mode dianggap dari gambar.
  return 'gambar'
}

export function modelBadges(model: PickerModel): string[] {
  const label = model.label
  const badges: string[] = []
  const duration = label.match(/(\d+)\s*(?:dtk|detik|s)\b/i)
  if (duration) badges.push(`${duration[1]} detik`)
  const resolution = label.match(/\b(480p|720p|1080p|2k|4k)\b/i)
  if (resolution) badges.push(resolution[1].toUpperCase().replace('P', 'p'))
  const images = label.match(/\((\d+-\d+|\d+)\s*(?:img|gambar)\)/i) || label.match(/(\d+-\d+|\d+)\s*(?:img|gambar)\b/i)
  if (images) badges.push(`${images[1]} gambar`)
  if (/1 gambar \+ 1 video/i.test(label)) badges.push('1 gambar + 1 video')
  if (/audio/i.test(label)) badges.push('Ada audio')
  return [...new Set(badges)].slice(0, 4)
}

/** Keluarga model dari kata kunci nama/id — dipakai untuk chip kelompok. */
export function modelFamily(model: PickerModel): string {
  if (model.familyLabel) return model.familyLabel
  const hay = `${model.apiModel || ''} ${model.label} ${model.value}`.toLowerCase()
  if (/nexavids|arkxvids/.test(hay)) return 'ARKXVids'
  if (/seedance/.test(hay)) return 'Seedance'
  if (/happywan|happy wan|hwlite|wan4/.test(hay)) return 'HappyWAN'
  if (/kling/.test(hay)) return 'Kling'
  if (/wan/.test(hay)) return 'WAN'
  if (/grok/.test(hay)) return 'Grok'
  if (/sora/.test(hay)) return 'Sora'
  if (/minimax|mmx_h3/.test(hay)) return 'MiniMax'
  if (/omni/.test(hay)) return 'Omni Flash'
  if (/veo/.test(hay)) return 'Veo'
  if (/muse/.test(hay)) return 'MuseAI'
  if (/magi/.test(hay)) return 'MAGI'
  if (/nonax/.test(hay)) return 'Nonax'
  return 'Lainnya'
}

const MODE_PHRASE_PREFIX = /^(text to video|start frame|ingredients|image to video|reference|extend|motion control|perpanjang|dari teks|dari gambar)\b/i

export function presentModel(model: PickerModel): ModelPresentation {
  const cleaned = cleanModelLabel(model.label)
  const parts = cleaned.split(' — ')
  let name: string
  // Awalan mode bisa didahului emoji yang tidak ikut ter-strip regex emoji
  // (mis. "⏩ Extend Video …") — buang simbol di depan sebelum dites supaya
  // nama modelnya (bagian sesudah "—") yang tampil, bukan frasa modenya.
  const firstPart = (parts[0] || '').replace(/^[^\p{L}\p{N}]+/u, '')
  if (universeAiModeOf(model.value) || !MODE_PHRASE_PREFIX.test(firstPart)) {
    // ARKX Studio: "Nama Model — Mode" (nama model di depan).
    // Provider lain tanpa awalan mode: bagian depan adalah nama modelnya
    // (mis. "Kling 3 · S10 — 6/10s" → "Kling 3").
    name = (parts[0] || cleaned).replace(/·\s*S\d+\b/g, '').replace(/\s{2,}/g, ' ').trim()
  } else {
    // Label ARKX Nxbot berbentuk "Mode — Nama Model".
    name = parts.slice(1).join(' — ').trim()
  }
  // Badge Premium: label ber kata "Premium" ATAU model ARKX Nxbot yang
  // memang ditagih Premium Credit (nexavids*, happywan* termasuk
  // happywan45_*, seedance25flash_*, klingmotion3_* — cermin
  // isPremiumCreditModelName di nexabotWallet). HappyWAN API labelnya
  // tanpa kata "Premium" sehingga dulu tidak terdeteksi. Dibatasi ke
  // value `nb:` supaya HappyWAN provider lain (token/Rupiah) tidak ikut.
  const apiLower = String(model.apiModel || '').toLowerCase()
  const isNbPremiumCredit = model.value.startsWith('nb:')
    && (apiLower.startsWith('nexavids') || apiLower.startsWith('happywan') || apiLower.startsWith('seedance25flash') || apiLower.startsWith('seedance26flash') || apiLower.startsWith('klingmotion3') || apiLower.startsWith('minimax-h3') || apiLower.startsWith('premiumbeta_'))
  const premium = /premium/i.test(model.label) || isNbPremiumCredit
  if (isNbPremiumCredit && name && !/premium/i.test(name)) name = `${name} Premium`
  return {
    name: name || cleaned,
    category: modelCategory(model),
    family: modelFamily(model),
    badges: modelBadges(model),
    premium,
  }
}

export interface CategoryGroup {
  category: ModelCategory
  count: number
}

/** Kategori yang benar-benar ada di daftar model, urut alur pemula. */
export function categoryGroups(models: PickerModel[]): CategoryGroup[] {
  const order: ModelCategory[] = ['teks', 'gambar', 'referensi', 'motion', 'perpanjang', 'lainnya']
  const counts = new Map<ModelCategory, number>()
  for (const m of models) {
    const c = modelCategory(m)
    counts.set(c, (counts.get(c) || 0) + 1)
  }
  return order.filter((c) => counts.has(c)).map((c) => ({ category: c, count: counts.get(c)! }))
}

export type ModelSort = 'rekomendasi' | 'termurah'

export interface FamilyGroup {
  family: string
  count: number
}

/** Kelompok keluarga model yang benar-benar ada, terbanyak dulu. */
export function familyGroups(models: PickerModel[]): FamilyGroup[] {
  const counts = new Map<string, number>()
  for (const m of models) {
    const f = modelFamily(m)
    counts.set(f, (counts.get(f) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([family, count]) => ({ family, count }))
    .sort((a, b) => b.count - a.count || a.family.localeCompare(b.family))
}

export function filterModels<T extends PickerModel>(
  models: T[],
  opts: { category?: ModelCategory | 'semua'; search?: string; sort?: ModelSort; family?: string },
): T[] {
  const q = (opts.search || '').trim().toLowerCase()
  const out = models.filter((m) => {
    if (opts.category && opts.category !== 'semua' && modelCategory(m) !== opts.category) return false
    if (opts.family && modelFamily(m) !== opts.family) return false
    if (!q) return true
    const p = presentModel(m)
    const haystack = `${m.label} ${p.name} ${CATEGORY_LABELS[p.category].label} ${p.family}`.toLowerCase()
    return q.split(/\s+/).every((word) => haystack.includes(word))
  })
  if (opts.sort === 'termurah') return [...out].sort((a, b) => a.cr - b.cr)
  return out
}

/** Value model termurah (untuk badge "Termurah"); null bila seri/semua sama. */
export function cheapestModelValue(models: PickerModel[]): string | null {
  if (models.length < 2) return null
  const sorted = [...models].sort((a, b) => a.cr - b.cr)
  if (sorted[0].cr === sorted[sorted.length - 1].cr) return null
  return sorted[0].value
}

/** Kisaran harga ringkas untuk kartu provider, mis. "Rp1.000–6.000" / "1–2 token". */
export function priceRangeLabel(models: PickerModel[], format: (cr: number) => string): string | null {
  if (!models.length) return null
  const prices = models.map((m) => m.cr).filter((n) => Number.isFinite(n))
  if (!prices.length) return null
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  return min === max ? format(min) : `${format(min)}–${format(max)}`
}
