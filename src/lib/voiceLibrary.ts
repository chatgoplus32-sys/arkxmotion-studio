/**
 * Voice Library NexaVoice 2.0 — logika murni untuk halaman Voice Over:
 * filter tab Semua/Clone/Desain, chip ekspresi, tag skrip, bahasa yang
 * bisa dicari, parameter lanjutan, dan preset desain lokal.
 *
 * TIDAK mengimpor modul browser/storage: dipakai halaman + test.
 * Desain suara di sini adalah preset `instruct` lokal (localStorage),
 * BUKAN voice_id upstream — UI wajib menyebutkannya apa adanya.
 */
import { SHORTS_DEFAULT_VOICES, SHORTS_DEFAULT_VOICE_ID } from '../../shared/shortsVoices.js'

export interface LibraryVoice {
  id: string
  name: string
  provider?: string
  gender?: string
  ages?: string[]
  characters?: string[]
  scenarios?: string[]
  languages?: string[]
  language?: string
  style?: string
  instruct?: string
  description?: string
  traits?: string[]
  sample?: string
  sampleUrl?: string
  isCloned?: boolean
  /** demo | clone | cloned | custom | designed | design-local | … */
  kind?: string
  source?: string
}

export type VoiceLibraryTab = 'all' | 'clone' | 'design'

export const VOICE_LIBRARY_TABS: { value: VoiceLibraryTab; label: string }[] = [
  { value: 'all', label: 'Semua Suara' },
  { value: 'clone', label: 'Suara Saya' },
  { value: 'design', label: 'Desain' },
]

// ── Layanan suara (pemetaan Nexabot 2026-12-23) ──────────────────────
// Dua provider di satu kartu: ElevenLabs (jalur web /api/generators/voice,
// daftar suara kaya metadata) dan Natural TTS (NexaVoice 2.0, API resmi
// POST /api/v1/voice). Keduanya terbukti di relay studio; tarif member
// keduanya model katalog 'elevenlabs' Rp30 (harga tampil = tagih wallet).
export type VoiceProviderId = 'elevenlabs' | 'natural'

// Natural dulu + jadi default halaman: ElevenLabs upstream bisa gangguan
// (daftar kosong/gagal), Natural TTS + clone TIDAK boleh ikut terblokir.
export const VOICE_PROVIDERS: { id: VoiceProviderId; label: string; desc: string }[] = [
  {
    id: 'natural',
    label: 'Natural TTS',
    desc: '30 suara bawaan Nexabot (default Achernar), clone & preset desain, chip ekspresi, speed, efek.',
  },
  {
    id: 'elevenlabs',
    label: 'ElevenLabs',
    desc: 'Ratusan suara siap pakai, 5 sub-model v4–turbo, bahasa output bisa dipilih.',
  },
]

export const DEFAULT_VOICE_PROVIDER: VoiceProviderId = 'natural'

/** 30 suara natural bawaan Nexabot — selalu ada, tanpa daftar ElevenLabs. */
export const NATURAL_DEFAULT_VOICE_ID = SHORTS_DEFAULT_VOICE_ID

export function naturalDefaultVoices(): LibraryVoice[] {
  return SHORTS_DEFAULT_VOICES.map((name) => ({
    id: name,
    name: name === NATURAL_DEFAULT_VOICE_ID ? `${name} · default` : name,
    provider: 'Natural TTS',
    kind: 'default',
    language: 'Indonesian',
    languages: [],
  }))
}

export function isNaturalDefaultVoice(id: string): boolean {
  return (SHORTS_DEFAULT_VOICES as readonly string[]).includes(id)
}

/**
 * Daftar Natural = 30 bawaan + suara upstream (demo/clone/desain) + clone
 * lokal, dedupe per id. Daftar upstream gagal/kosong pun Natural tetap
 * bisa generate dengan suara bawaan.
 */
export function gabungSuaraNatural<T extends LibraryVoice>(upstream: T[], lokal: T[] = []): (T | LibraryVoice)[] {
  const hasil: (T | LibraryVoice)[] = [...naturalDefaultVoices()]
  const ada = new Set(hasil.map((v) => v.id))
  for (const v of [...upstream, ...lokal]) {
    if (!v?.id || ada.has(v.id)) continue
    ada.add(v.id)
    hasil.push(v)
  }
  return hasil
}

/** ElevenLabs kosong/gagal dimuat = gangguan; hanya status, bukan blokir. */
export function statusElevenLabs(jumlahSuara: number, error?: string | null): { gangguan: boolean; label: string } {
  if (jumlahSuara > 0 && !error) return { gangguan: false, label: 'Normal' }
  return { gangguan: true, label: 'Sedang gangguan' }
}

/** Generate ElevenLabs tanpa suara/gagal → fallback Natural default. */
export function perluFallbackNatural(provider: VoiceProviderId, elevenVoiceId: string): boolean {
  return provider === 'elevenlabs' && !elevenVoiceId.trim()
}

/** Label sub-model ElevenLabs persis UI Nexabot terbaru; id dari bundle web. */
export const ELEVENLABS_MODEL_LABELS: Record<string, string> = {
  eleven_v4: 'v4 · paling ekspresif',
  eleven_v3: 'v3 · ekspresif & natural',
  eleven_multilingual_v2: 'v2 · multilingual stabil',
  eleven_turbo_v2_5: 'turbo 2.5 · cepat & hemat',
  eleven_turbo_v2: 'turbo 2 · tercepat',
}

/** Batas clone yang benar-benar divalidasi relay/API NexaVoice kita. */
export const CLONE_LIMITS = { maxBytes: 25 * 1024 * 1024, minSeconds: 5, maxSeconds: 20 } as const

export const VOICE_LIBRARY_PAGE = 120

export interface VoiceFacetFilter {
  gender: string
  age: string
  character: string
  scenario: string
}

export const EMPTY_FACET_FILTER: VoiceFacetFilter = { gender: '', age: '', character: '', scenario: '' }

/** Opsi filter library dari metadata suara yang benar-benar ada. */
export function voiceFacetOptions(voices: LibraryVoice[]): Record<keyof VoiceFacetFilter, string[]> {
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort()
  return {
    gender: uniq(voices.map((v) => v.gender || '')),
    age: uniq(voices.flatMap((v) => v.ages || [])),
    character: uniq(voices.flatMap((v) => v.characters || [])),
    scenario: uniq(voices.flatMap((v) => v.scenarios || [])),
  }
}

/** Filter tab + pencarian + facet (Gender/Usia/Karakter/Skenario). */
export function filterVoiceLibraryFacets(
  voices: LibraryVoice[],
  tab: VoiceLibraryTab,
  query: string,
  facets: VoiceFacetFilter,
): LibraryVoice[] {
  return filterVoiceLibrary(voices, tab, query).filter((v) => {
    if (facets.gender && v.gender !== facets.gender) return false
    if (facets.age && !(v.ages || []).includes(facets.age)) return false
    if (facets.character && !(v.characters || []).includes(facets.character)) return false
    if (facets.scenario && !(v.scenarios || []).includes(facets.scenario)) return false
    return true
  })
}

const KIND_CLONE = new Set(['clone', 'cloned', 'custom'])
const KIND_DESIGN = new Set(['design', 'designed', 'design-local'])

export function isCloneVoice(v: LibraryVoice): boolean {
  return !!v.isCloned || KIND_CLONE.has(String(v.kind || '').toLowerCase())
}

export function isDesignVoice(v: LibraryVoice): boolean {
  return KIND_DESIGN.has(String(v.kind || '').toLowerCase())
}

export function isLocalDesignVoice(v: LibraryVoice): boolean {
  return String(v.kind || '').toLowerCase() === 'design-local'
}

/** Label badge tipe suara untuk kartu library. */
export function voiceKindLabel(v: LibraryVoice): string {
  const kind = String(v.kind || '').toLowerCase()
  if (kind === 'demo') return 'Demo'
  if (kind === 'default') return 'Bawaan'
  if (isLocalDesignVoice(v)) return 'Desain lokal'
  if (isDesignVoice(v)) return 'Desain'
  if (isCloneVoice(v)) return 'Clone'
  return 'Library'
}

/**
 * Hanya suara clone yang boleh dihapus lewat relay DELETE upstream.
 * Preset desain lokal dihapus dari localStorage saja (ditangani UI),
 * suara demo/library bersama tidak pernah bisa dihapus dari sini.
 */
export function isDeletableCloneVoice(v: LibraryVoice): boolean {
  if (isLocalDesignVoice(v) || isDesignVoice(v)) return false
  if (String(v.kind || '').toLowerCase() === 'demo') return false
  if (v.id === 'demo0001') return false
  return isCloneVoice(v)
}

/** Sifat suara untuk ditampilkan di kartu (gender, umur, karakter, instruct…). */
export function voiceTraits(v: LibraryVoice): string[] {
  const out: string[] = []
  const push = (x?: string) => {
    const s = String(x || '').trim()
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s)
  }
  push(v.gender)
  for (const x of v.ages || []) push(x)
  for (const x of v.characters || []) push(x)
  for (const x of v.scenarios || []) push(x)
  for (const x of v.traits || []) push(x)
  push(v.style)
  if (v.instruct) for (const part of v.instruct.split(',')) push(part)
  return out
}

export function voiceLanguagesLabel(v: LibraryVoice): string {
  const list = (v.languages || []).filter(Boolean)
  if (list.length > 0) return list.join(', ')
  if (v.language) return v.language
  // Dokumentasi upstream: languages [] = suara bekerja untuk semua bahasa.
  return 'Semua bahasa'
}

export function voiceSampleUrl(v: LibraryVoice): string | null {
  const url = String(v.sampleUrl || v.sample || '').trim()
  return url || null
}

export function filterVoiceLibrary(
  voices: LibraryVoice[],
  tab: VoiceLibraryTab,
  query: string,
): LibraryVoice[] {
  const q = query.trim().toLowerCase()
  return voices.filter((v) => {
    if (tab === 'clone' && !isCloneVoice(v)) return false
    if (tab === 'design' && !isDesignVoice(v)) return false
    if (!q) return true
    const haystack = [
      v.name,
      v.provider || '',
      v.gender || '',
      v.language || '',
      v.style || '',
      v.instruct || '',
      v.description || '',
      voiceKindLabel(v),
      ...(v.ages || []),
      ...(v.characters || []),
      ...(v.scenarios || []),
      ...(v.traits || []),
      ...(v.languages || []),
    ].join(' ').toLowerCase()
    return q.split(/\s+/).every((word) => haystack.includes(word))
  })
}

// ── Chip ekspresi cepat ──────────────────────────────────────────────
// Nilai chip = trait bahasa Inggris yang dimengerti `instruct` upstream
// (contoh dokumentasi: "female, young adult, high pitch, whisper").
// Chip dalam grup yang sama saling menggantikan (female ↔ male, dst).
export interface ExpressionChip {
  value: string
  label: string
  group: 'gender' | 'age' | 'pitch' | 'style'
}

export const EXPRESSION_CHIPS: ExpressionChip[] = [
  { value: 'female', label: 'Perempuan', group: 'gender' },
  { value: 'male', label: 'Laki-laki', group: 'gender' },
  { value: 'young adult', label: 'Dewasa muda', group: 'age' },
  { value: 'middle-aged', label: 'Paruh baya', group: 'age' },
  { value: 'elderly', label: 'Lansia', group: 'age' },
  { value: 'low pitch', label: 'Nada rendah', group: 'pitch' },
  { value: 'high pitch', label: 'Nada tinggi', group: 'pitch' },
  { value: 'whisper', label: 'Berbisik', group: 'style' },
]

export function instructParts(instruct: string): string[] {
  return instruct.split(',').map((s) => s.trim()).filter(Boolean)
}

export function hasExpressionChip(instruct: string, chip: string): boolean {
  return instructParts(instruct).some((p) => p.toLowerCase() === chip.toLowerCase())
}

/** Nyalakan/matikan chip di instruct; chip segrup lain ikut dilepas. */
export function toggleExpressionChip(instruct: string, chipValue: string): string {
  const chip = EXPRESSION_CHIPS.find((c) => c.value === chipValue)
  const parts = instructParts(instruct)
  if (hasExpressionChip(instruct, chipValue)) {
    return parts.filter((p) => p.toLowerCase() !== chipValue.toLowerCase()).join(', ')
  }
  const segrup = new Set(
    EXPRESSION_CHIPS.filter((c) => chip && c.group === chip.group).map((c) => c.value),
  )
  const sisa = parts.filter((p) => !segrup.has(p.toLowerCase()))
  return [...sisa, chipValue].join(', ')
}

// ── Tag skrip ────────────────────────────────────────────────────────
// Tag diselipkan langsung di teks (dokumentasi: [laughter], [pause 500ms]).
export const SCRIPT_TAGS: { tag: string; label: string }[] = [
  { tag: '[laughter]', label: 'Tertawa' },
  { tag: '[sigh]', label: 'Menghela napas' },
  { tag: '[pause 500ms]', label: 'Jeda 0,5 detik' },
  { tag: '[pause 1s]', label: 'Jeda 1 detik' },
]

/** Sisipkan tag di posisi kursor (atau akhir teks) dengan spasi seperlunya. */
export function insertScriptTag(
  text: string,
  tag: string,
  cursor?: number | null,
): { text: string; cursor: number } {
  const pos = cursor == null || cursor < 0 || cursor > text.length ? text.length : cursor
  const sebelum = text.slice(0, pos)
  const sesudah = text.slice(pos)
  const spasiDepan = sebelum && !/\s$/.test(sebelum) ? ' ' : ''
  const spasiBelakang = sesudah && !/^\s/.test(sesudah) ? ' ' : sesudah ? '' : ' '
  const hasil = `${sebelum}${spasiDepan}${tag}${spasiBelakang}${sesudah}`
  return { text: hasil, cursor: pos + spasiDepan.length + tag.length + spasiBelakang.length }
}

// ── Bahasa output ────────────────────────────────────────────────────
// Model mendukung 658 bahasa dan API menerima NAMA bahasa
// (mis. "indonesian", "english", "japanese"). Daftar ini nama bahasa
// umum yang masuk akal — value selalu nama bahasa Inggris huruf kecil,
// bukan kode yang dikarang. Bahasa di luar daftar tetap bisa diketik
// bebas di UI (diteruskan apa adanya ke upstream).
export interface VoiceLanguage {
  /** Nama bahasa untuk API (huruf kecil). */
  value: string
  label: string
}

const BAHASA: [string, string][] = [
  ['indonesian', 'Bahasa Indonesia'],
  ['english', 'English'],
  ['malay', 'Melayu'],
  ['javanese', 'Jawa'],
  ['sundanese', 'Sunda'],
  ['japanese', 'Jepang'],
  ['korean', 'Korea'],
  ['chinese', 'Mandarin'],
  ['cantonese', 'Kanton'],
  ['arabic', 'Arab'],
  ['hindi', 'Hindi'],
  ['urdu', 'Urdu'],
  ['bengali', 'Bengali'],
  ['tamil', 'Tamil'],
  ['telugu', 'Telugu'],
  ['marathi', 'Marathi'],
  ['punjabi', 'Punjabi'],
  ['gujarati', 'Gujarati'],
  ['kannada', 'Kannada'],
  ['malayalam', 'Malayalam'],
  ['thai', 'Thai'],
  ['vietnamese', 'Vietnam'],
  ['tagalog', 'Tagalog (Filipino)'],
  ['burmese', 'Myanmar'],
  ['khmer', 'Khmer'],
  ['lao', 'Laos'],
  ['nepali', 'Nepali'],
  ['sinhala', 'Sinhala'],
  ['pashto', 'Pashto'],
  ['persian', 'Persia (Farsi)'],
  ['turkish', 'Turki'],
  ['hebrew', 'Ibrani'],
  ['spanish', 'Spanyol'],
  ['portuguese', 'Portugis'],
  ['french', 'Prancis'],
  ['german', 'Jerman'],
  ['italian', 'Italia'],
  ['dutch', 'Belanda'],
  ['russian', 'Rusia'],
  ['ukrainian', 'Ukraina'],
  ['polish', 'Polandia'],
  ['czech', 'Ceko'],
  ['slovak', 'Slovakia'],
  ['hungarian', 'Hungaria'],
  ['romanian', 'Rumania'],
  ['bulgarian', 'Bulgaria'],
  ['greek', 'Yunani'],
  ['swedish', 'Swedia'],
  ['norwegian', 'Norwegia'],
  ['danish', 'Denmark'],
  ['finnish', 'Finlandia'],
  ['icelandic', 'Islandia'],
  ['irish', 'Irlandia'],
  ['welsh', 'Welsh'],
  ['catalan', 'Katalan'],
  ['basque', 'Basque'],
  ['galician', 'Galicia'],
  ['serbian', 'Serbia'],
  ['croatian', 'Kroasia'],
  ['bosnian', 'Bosnia'],
  ['slovenian', 'Slovenia'],
  ['macedonian', 'Makedonia'],
  ['albanian', 'Albania'],
  ['lithuanian', 'Lituania'],
  ['latvian', 'Latvia'],
  ['estonian', 'Estonia'],
  ['georgian', 'Georgia'],
  ['armenian', 'Armenia'],
  ['azerbaijani', 'Azerbaijan'],
  ['kazakh', 'Kazakh'],
  ['uzbek', 'Uzbek'],
  ['kyrgyz', 'Kirgiz'],
  ['tajik', 'Tajik'],
  ['turkmen', 'Turkmen'],
  ['mongolian', 'Mongolia'],
  ['tibetan', 'Tibet'],
  ['amharic', 'Amharik'],
  ['hausa', 'Hausa'],
  ['yoruba', 'Yoruba'],
  ['igbo', 'Igbo'],
  ['swahili', 'Swahili'],
  ['somali', 'Somalia'],
  ['zulu', 'Zulu'],
  ['xhosa', 'Xhosa'],
  ['afrikaans', 'Afrikaans'],
  ['maori', 'Maori'],
  ['hawaiian', 'Hawaii'],
  ['samoan', 'Samoa'],
  ['latin', 'Latin'],
  ['esperanto', 'Esperanto'],
]

export const VOICE_LANGUAGES: VoiceLanguage[] = BAHASA.map(([value, label]) => ({ value, label }))

export const DEFAULT_VOICE_LANGUAGE = 'indonesian'

export function searchVoiceLanguages(query: string): VoiceLanguage[] {
  const q = query.trim().toLowerCase()
  if (!q) return VOICE_LANGUAGES
  return VOICE_LANGUAGES.filter(
    (l) => l.value.includes(q) || l.label.toLowerCase().includes(q),
  )
}

export function voiceLanguageName(value: string): string {
  const found = VOICE_LANGUAGES.find((l) => l.value === value)
  if (found) return found.label
  const bersih = value.trim()
  return bersih ? bersih.charAt(0).toUpperCase() + bersih.slice(1) : 'Bahasa Indonesia'
}

// ── Parameter lanjutan ───────────────────────────────────────────────
export interface AdvancedVoiceParams {
  guidanceScale: number
  numStep: number
  tShift: number
  seed?: number
  duration?: number
}

export const ADVANCED_DEFAULTS = { guidanceScale: 2, numStep: 32, tShift: 0.1 } as const

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/**
 * Validasi parameter lanjutan ke rentang dokumentasi upstream:
 * guidance_scale 0.5–4, num_step 8–64, t_shift 0–1.
 * Seed/duration kosong atau tidak sah = tidak dikirim (acak/otomatis).
 */
export function buildAdvancedParams(input: {
  guidanceScale?: number | string | null
  numStep?: number | string | null
  tShift?: number | string | null
  seed?: number | string | null
  duration?: number | string | null
}): AdvancedVoiceParams {
  const angka = (v: number | string | null | undefined, fallback: number): number => {
    if (v === '' || v == null) return fallback
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }
  const hasil: AdvancedVoiceParams = {
    guidanceScale: clamp(angka(input.guidanceScale, ADVANCED_DEFAULTS.guidanceScale), 0.5, 4),
    numStep: Math.round(clamp(angka(input.numStep, ADVANCED_DEFAULTS.numStep), 8, 64)),
    tShift: clamp(angka(input.tShift, ADVANCED_DEFAULTS.tShift), 0, 1),
  }
  if (input.seed !== '' && input.seed != null) {
    const seed = Number(input.seed)
    if (Number.isFinite(seed) && seed >= 0) hasil.seed = Math.trunc(seed)
  }
  if (input.duration !== '' && input.duration != null) {
    const duration = Number(input.duration)
    if (Number.isFinite(duration) && duration > 0) hasil.duration = Math.min(1200, duration)
  }
  return hasil
}

// ── Preset desain lokal ──────────────────────────────────────────────
export interface DesignPreset {
  id: string
  name: string
  instruct: string
  /** Suara dasar yang dipakai saat preset dipilih (voice_id upstream). */
  voiceId?: string
  voiceName?: string
  language?: string
  effectPreset?: string
  speed?: number
  createdAt: string
}

export const DESIGN_PRESETS_KEY = 'arkxmotion.nexavoice.designPresets'

export function parseDesignPresets(raw: string | null): DesignPreset[] {
  try {
    const list = raw ? JSON.parse(raw) : []
    if (!Array.isArray(list)) return []
    return list
      .filter((p: any) => p && p.id && p.name && typeof p.instruct === 'string')
      .map((p: any) => ({
        id: String(p.id),
        name: String(p.name).slice(0, 60),
        instruct: String(p.instruct).slice(0, 500),
        voiceId: p.voiceId ? String(p.voiceId) : undefined,
        voiceName: p.voiceName ? String(p.voiceName) : undefined,
        language: p.language ? String(p.language) : undefined,
        effectPreset: p.effectPreset ? String(p.effectPreset) : undefined,
        speed: typeof p.speed === 'number' && Number.isFinite(p.speed) ? p.speed : undefined,
        createdAt: String(p.createdAt || ''),
      }))
  } catch {
    return []
  }
}

export function upsertDesignPreset(
  presets: DesignPreset[],
  preset: DesignPreset,
): DesignPreset[] {
  return [preset, ...presets.filter((p) => p.id !== preset.id)].slice(0, 60)
}

export function removeDesignPreset(presets: DesignPreset[], id: string): DesignPreset[] {
  return presets.filter((p) => p.id !== id)
}

/** Preset desain sebagai kartu library (kind design-local, bukan voice_id). */
export function designPresetToVoice(preset: DesignPreset): LibraryVoice {
  return {
    id: `design:${preset.id}`,
    name: preset.name,
    provider: 'Preset lokal ARKX',
    kind: 'design-local',
    instruct: preset.instruct,
    language: preset.language ? voiceLanguageName(preset.language) : undefined,
    description: preset.voiceName
      ? `Preset ekspresi di atas suara ${preset.voiceName}`
      : 'Preset ekspresi lokal',
  }
}
