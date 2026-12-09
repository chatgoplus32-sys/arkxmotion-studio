/**
 * Voice Generator — kontrak & helper murni, port dari halaman
 * nexabot.id/voice-generator (bundle di-fetch 3 Des 2026).
 *
 * TIDAK boleh mengimpor modul browser/storage: dipakai bersama oleh halaman,
 * lib ARKX Nxbot, dan test.
 */
import type { NexabotVoiceOption } from './nexabot'

export interface VoiceSettings {
  style: number
  stability: number
  similarityBoost: number
  speed: number
  pitch: number
}

export type VoiceSettingKey = keyof VoiceSettings

export interface VoiceModel {
  id: string
  label: string
  hint: string
  languages: string[]
}

export interface VoiceFacets {
  genders: string[]
  ages: string[]
  characters: string[]
  scenarios: string[]
}

export interface VoiceFilter {
  scope: 'library' | 'mine'
  query: string
  gender: string
  age: string
  character: string
  scenario: string
  language: string
}

export const EMPTY_VOICE_FILTER: VoiceFilter = {
  scope: 'library',
  query: '',
  gender: '',
  age: '',
  character: '',
  scenario: '',
  language: '',
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  style: 0.35,
  stability: 0.5,
  similarityBoost: 0.75,
  speed: 1,
  pitch: 0,
}

/** 33 bahasa ElevenLabs v2 / multilingual. */
const S = 'en-us en-gb en-au en-ie en-sco en-ca en-nz de-de it-it es-es pl-pl ja-jp zh-cn hi-in fr-fr ko-kr pt-pt id-id nl-nl tr-tr sv-se bg-bg ro-ro ar-ae cs-cz el-gr fi-fi hr-hr ms-my sk-sk da-dk ta-in uk-ua ru-ru'.split(' ')

export const VOICE_MODELS: VoiceModel[] = [
  {
    id: 'eleven_v4',
    label: 'v4 · paling ekspresif',
    hint: '95 bahasa · ekspresi & emosi terbaik',
    languages: 'af-za am-et ar-ae hy-am as-in ast-es az-az be-by bn-bd bs-ba bg-bg my-mm yue-hk ca-es ceb-ph hr-hr cs-cz da-dk nl-nl en-us en-gb en-au en-ie en-sco en-ca en-nz et-ee fil-ph fi-fi fr-fr ff-sn gl-es ka-ge de-de el-gr gu-in ha-ng he-il hi-in hu-hu is-is id-id it-it ja-jp jv-id kam-ke kn-in kk-kz ko-kr ky-kg lo-la lv-lv ln-cd lt-lt lg-ug lb-lu mk-mk ms-my ml-in mt-mt zh-cn mi-nz mr-in mn-mn ne-np nb-no oc-fr or-in ps-af fa-ir pl-pl pt-br pa-in ro-ro ru-ru sr-rs sn-zw sd-pk sk-sk sl-si so-so ckb-iq es-419 sw-ke sv-se tg-tj ta-in te-in th-th tr-tr uk-ua ur-pk uz-uz vi-vn cy-gb wo-sn zu-za'.split(' '),
  },
  {
    id: 'eleven_v3',
    label: 'v3 · bahasa langka',
    hint: '13 bahasa tambahan (Jawa, Sunda, dll.)',
    languages: [...'ha-ng ig-ng jv-id su-id ceb-ph pa-in tg-tj ky-kg ht-ht haw-us be-by fy-nl lb-lu'.split(' '), ...S],
  },
  {
    id: 'eleven_multilingual_v2',
    label: 'v2 multilingual',
    hint: '33 bahasa · stabil',
    languages: S,
  },
  {
    id: 'eleven_turbo_v2_5',
    label: 'turbo 2.5 · cepat',
    hint: '37 bahasa · latensi rendah',
    languages: 'en-us en-gb en-au en-ie en-sco en-ca en-nz de-de it-it es-es pl-pl ja-jp zh-cn hi-in fr-fr ko-kr pt-pt id-id nl-nl tr-tr sv-se bg-bg ro-ro ar-ae cs-cz el-gr fi-fi hr-hr ms-my sk-sk da-dk ta-in uk-ua ru-ru hu-hu vi-vn no-no'.split(' '),
  },
  {
    id: 'eleven_turbo_v2',
    label: 'turbo 2 · tercepat',
    hint: 'hanya bahasa Inggris',
    languages: ['en-us', 'en-gb', 'en-au', 'en-ie', 'en-sco', 'en-ca', 'en-nz'],
  },
]

const LABELS: Record<string, string> = {
  'id-id': 'Bahasa Indonesia',
  'en-us': 'English (US)',
  'en-gb': 'English (UK)',
  'en-au': 'English (Australia)',
  'en-ca': 'English (Canada)',
  'jv-id': 'Jawa',
  'su-id': 'Sunda',
  'ms-my': 'Melayu',
  'ar-ae': 'Arab',
  'zh-cn': 'Mandarin',
  'ja-jp': 'Jepang',
  'ko-kr': 'Korea',
  'hi-in': 'Hindi',
  'th-th': 'Thai',
  'vi-vn': 'Vietnam',
  'fr-fr': 'Prancis',
  'de-de': 'Jerman',
  'es-es': 'Spanyol',
  'pt-br': 'Portugal (Brasil)',
  'fil-ph': 'Filipino',
}

export function voiceLanguageLabel(code: string): string {
  return LABELS[code] || code.toUpperCase()
}

export function voiceModel(id: string): VoiceModel | undefined {
  return VOICE_MODELS.find((m) => m.id === id)
}

/** Bahasa fallback saat model diganti: pakai bahasa pertama yang didukung. */
export function languageForModel(modelId: string, current: string): string {
  const languages = voiceModel(modelId)?.languages || []
  return languages.length > 0 && !languages.includes(current) ? languages[0] : current
}

/**
 * Saat voice dipilih, halaman ARKX Nxbot mengambil defaultModel/defaults/
 * languages dari metadata voice itu (lihat bundle voice-generator).
 */
export function applyVoiceDefaults(
  voice: NexabotVoiceOption | null | undefined,
  currentLanguage: string,
): { model: string; settings: VoiceSettings; language: string } {
  const model = voice?.defaultModel || 'eleven_v4'
  const settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, ...(voice?.defaults || {}) }
  const languages = voice?.languages || []
  const language = languages.length > 0 && !languages.includes(currentLanguage)
    ? languages[0]
    : currentLanguage
  return { model, settings, language }
}

/** Filter pustaka suara — sama persis dengan logika bundle nexabot. */
export function filterVoices(
  voices: NexabotVoiceOption[],
  f: VoiceFilter,
): NexabotVoiceOption[] {
  const q = f.query.trim().toLowerCase()
  return voices.filter((v) => {
    if (f.scope === 'mine' ? !v.isCloned : !!v.isCloned) return false
    if (q && ![v.name, v.style || '', ...(v.characters || []), ...(v.scenarios || [])]
      .join(' ').toLowerCase().includes(q)) return false
    if (f.gender && v.gender !== f.gender) return false
    if (f.age && !(v.ages || []).includes(f.age)) return false
    if (f.character && !(v.characters || []).includes(f.character)) return false
    if (f.scenario && !(v.scenarios || []).includes(f.scenario)) return false
    if (f.language && (v.languages || []).length > 0 && !(v.languages || []).includes(f.language)) return false
    return true
  })
}

/** Opsi filter: dari `facets` upstream, dengan fallback dari daftar voice. */
export function voiceFacets(voices: NexabotVoiceOption[], facets?: Partial<VoiceFacets> | null): VoiceFacets {
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort()
  const fromVoices = (pick: (v: NexabotVoiceOption) => string[]) =>
    uniq(voices.flatMap(pick))
  return {
    genders: uniq(facets?.genders || fromVoices((v) => (v.gender ? [v.gender] : []))),
    ages: uniq(facets?.ages || fromVoices((v) => v.ages || [])),
    characters: uniq(facets?.characters || fromVoices((v) => v.characters || [])),
    scenarios: uniq(facets?.scenarios || fromVoices((v) => v.scenarios || [])),
  }
}

/** Payload POST /api/generators/voice — kunci sama dengan bundle nexabot. */
export function buildVoicePayload(args: {
  text: string
  speakerId: string
  languageCode: string
  model: string
  settings: VoiceSettings
}): Record<string, unknown> {
  return {
    text: args.text,
    speakerId: args.speakerId,
    languageCode: args.languageCode || 'id-id',
    model: args.model || 'eleven_v4',
    style: args.settings.style,
    stability: args.settings.stability,
    similarityBoost: args.settings.similarityBoost,
    speed: args.settings.speed,
    pitch: args.settings.pitch,
  }
}
