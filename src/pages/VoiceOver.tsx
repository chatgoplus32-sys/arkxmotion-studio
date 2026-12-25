import { useState, useRef, useEffect, useMemo } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Label, EmptyState } from '@/components/ui'
import { LogDetailActions } from '@/components/ui/LogDetailActions'
import {
  Loader2, Download, Volume2, Sparkles, CheckCircle2, AlertCircle, Clock, Copy,
  Trash2, RefreshCw, Search, X, Play, Upload, Mic, Wand2, SlidersHorizontal, ChevronDown,
} from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import {
  submitNexabotElevenLabsResult,
  submitNexabotNaturalTtsResult,
  submitNexabotVoiceClone,
  deleteNexabotVoice,
  fetchNexabotVoiceLibrary,
  getNexabotApiKey,
  getNexabotCookies,
  type NexabotVoiceOption,
} from '@/lib/nexabot'
import { fetchNexabotWallet, chargeNexabotWallet, refundNexabotWallet, nexabotPreferServerKey, NEXABOT_PRICE_FALLBACK, type NexabotWallet } from '@/lib/nexabotWallet'
import { nexabotPriceForModel } from '../../shared/pricing'
import {
  ADVANCED_DEFAULTS,
  CLONE_LIMITS,
  DESIGN_PRESETS_KEY,
  ELEVENLABS_MODEL_LABELS,
  EMPTY_FACET_FILTER,
  VOICE_LIBRARY_PAGE,
  VOICE_PROVIDERS,
  EXPRESSION_CHIPS,
  SCRIPT_TAGS,
  VOICE_LIBRARY_TABS,
  DEFAULT_VOICE_PROVIDER,
  NATURAL_DEFAULT_VOICE_ID,
  gabungSuaraNatural,
  isNaturalDefaultVoice,
  naturalDefaultVoices,
  perluFallbackNatural,
  statusElevenLabs,
  buildAdvancedParams,
  designPresetToVoice,
  filterVoiceLibrary,
  filterVoiceLibraryFacets,
  hasExpressionChip,
  insertScriptTag,
  isDeletableCloneVoice,
  isLocalDesignVoice,
  parseDesignPresets,
  removeDesignPreset,
  searchVoiceLanguages,
  toggleExpressionChip,
  upsertDesignPreset,
  voiceKindLabel,
  voiceLanguageName,
  voiceLanguagesLabel,
  voiceSampleUrl,
  voiceFacetOptions,
  voiceTraits,
  type DesignPreset,
  type VoiceFacetFilter,
  type VoiceProviderId,
  type LibraryVoice,
  type VoiceLibraryTab,
} from '@/lib/voiceLibrary'
import { VOICE_MODELS, languageForModel, voiceLanguageLabel } from '@/lib/voiceGenerator'
import { uploadBlobToCdn } from '@/lib/cdn'
import { logGenerationStart, logGenerationComplete, logGenerationFailed } from '@/lib/generationLog'
import { addResult, startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import { usePageActive } from '@/hooks/usePageActive'

// Voice Over memakai NexaVoice 2.0 (POST /api/v1/voice, sinkron) lewat relay:
// daftar suara dari GET /voices?source=nexavoice (demo + clone/desain akun),
// clone dari dialog upload (POST /voice-clone), hapus clone lewat relay
// DELETE /voices/:id. API key tidak pernah ke browser. Tarif generate model
// 'elevenlabs' (Rp30) — harga tampil diambil dari katalog yang sama dengan
// yang ditagih server; clone ditagih model 'tts' seperti halaman Clone Voice.
// Desain suara = preset instruct lokal (localStorage), BUKAN voice_id
// upstream — disebut apa adanya di UI.
const DEMO_VOICE: NexabotVoiceOption = {
  id: 'demo0001', name: 'Demo Voice', provider: 'NexaVoice 2.0', kind: 'demo', language: 'English',
}

const EFFECTS = [
  { value: 'broadcast', label: 'Broadcast' },
  { value: 'cinematic', label: 'Cinematic' },
  { value: 'podcast', label: 'Podcast' },
  { value: 'warm', label: 'Warm' },
  { value: 'bright', label: 'Bright' },
  { value: 'raw', label: 'Raw (tanpa finishing)' },
] as const

// Kode bahasa hanya untuk jalur web cadangan relay; jalur API NexaVoice
// memakai nama bahasa. Bahasa di luar peta ini jatuh ke id-id di jalur web.
const LANGUAGE_CODES: Record<string, string> = {
  indonesian: 'id-id', english: 'en-us', japanese: 'ja-jp', korean: 'ko-kr',
  chinese: 'zh-cn', arabic: 'ar-sa', malay: 'ms-my', spanish: 'es-es',
  french: 'fr-fr', german: 'de-de', javanese: 'jv-id', sundanese: 'su-id',
  thai: 'th-th', vietnamese: 'vi-vn', hindi: 'hi-in', portuguese: 'pt-br',
  dutch: 'nl-nl', russian: 'ru-ru', turkish: 'tr-tr', italian: 'it-it',
  tagalog: 'fil-ph',
}

const MAX_CHARS = 5000
const CLONE_MAX_BYTES = CLONE_LIMITS.maxBytes
const CLONED_KEY = 'arkxmotion.nexabot.clonedVoices'

interface HistoryItem {
  time: string
  voice: string
  url: string
}

interface LogEntry {
  time: string
  msg: string
  level: 'info' | 'warn' | 'error' | 'success' | 'debug'
}

const selectCls = 'w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50'
const inputCls = 'w-full px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50'
const formatRp = (n: number) => `Rp${new Intl.NumberFormat('id-ID').format(Math.round(n))}`

function readAudioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const audio = document.createElement('audio')
    audio.preload = 'metadata'
    const done = (d: number) => {
      URL.revokeObjectURL(url)
      resolve(Number.isFinite(d) ? d : 0)
    }
    audio.onloadedmetadata = () => done(audio.duration)
    audio.onerror = () => done(0)
    audio.src = url
  })
}

/** Clone yang pernah dibuat dari browser ini (kunci sama dengan Clone Voice). */
function bacaCloneLokal(): NexabotVoiceOption[] {
  try {
    const raw = localStorage.getItem(CLONED_KEY)
    const list = raw ? JSON.parse(raw) : []
    if (!Array.isArray(list)) return []
    return list
      .filter((v: any) => v && v.id && v.source !== 'elevenlabs')
      .map((v: any) => ({
        ...v,
        id: String(v.id),
        name: String(v.name || 'Cloned Voice'),
        provider: String(v.provider || 'NexaVoice 2.0'),
        kind: String(v.kind || 'clone'),
        isCloned: true,
      }))
  } catch {
    return []
  }
}

function simpanCloneLokal(voice: NexabotVoiceOption) {
  try {
    const baru = [{ ...voice, isCloned: true }, ...bacaCloneLokal().filter((v) => v.id !== voice.id)].slice(0, 40)
    localStorage.setItem(CLONED_KEY, JSON.stringify(baru))
  } catch { /* localStorage penuh/diblokir */ }
}

function hapusCloneLokal(id: string) {
  try {
    localStorage.setItem(CLONED_KEY, JSON.stringify(bacaCloneLokal().filter((v) => v.id !== id)))
  } catch { /* abaikan */ }
}

export default function VoiceOverPage() {
  const addToast = useToastStore((s) => s.addToast)
  const { token: authToken, user } = useAuthStore()

  const [prompt, setPrompt] = useState('')
  const [provider, setProvider] = useState<VoiceProviderId>(DEFAULT_VOICE_PROVIDER)
  const [elevenVoices, setElevenVoices] = useState<NexabotVoiceOption[]>([])
  const [elevenVoiceId, setElevenVoiceId] = useState('')
  const [elevenModel, setElevenModel] = useState('eleven_v4')
  const [elevenLang, setElevenLang] = useState('id-id')
  const [elevenLangQuery, setElevenLangQuery] = useState('')
  const [modelPanelOpen, setModelPanelOpen] = useState(false)
  const [voices, setVoices] = useState<NexabotVoiceOption[]>(() => gabungSuaraNatural<NexabotVoiceOption>([DEMO_VOICE]) as NexabotVoiceOption[])
  const [voiceId, setVoiceId] = useState(NATURAL_DEFAULT_VOICE_ID)
  const [elevenError, setElevenError] = useState<string | null>(null)
  const [elevenDimuat, setElevenDimuat] = useState(false)
  const [voicesLoading, setVoicesLoading] = useState(false)
  const [language, setLanguage] = useState<string>('indonesian')
  const [langQuery, setLangQuery] = useState('Bahasa Indonesia')
  const [langOpen, setLangOpen] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [effectPreset, setEffectPreset] = useState<string>('broadcast')
  const [instruct, setInstruct] = useState('')
  const [loading, setLoading] = useState(false)
  const [taskStatus, setTaskStatus] = useState<'idle' | 'submitting' | 'running' | 'success' | 'error'>('idle')
  const [statusText, setStatusText] = useState('')
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [resultDuration, setResultDuration] = useState<number | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [wallet, setWallet] = useState<NexabotWallet | null>(null)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])

  // Library / desain / clone
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [libraryTab, setLibraryTab] = useState<VoiceLibraryTab>('all')
  const [libraryQuery, setLibraryQuery] = useState('')
  const [facetFilter, setFacetFilter] = useState<VoiceFacetFilter>(EMPTY_FACET_FILTER)
  const [libraryLimit, setLibraryLimit] = useState(VOICE_LIBRARY_PAGE)
  const [designPresets, setDesignPresets] = useState<DesignPreset[]>(() =>
    parseDesignPresets(typeof localStorage !== 'undefined' ? localStorage.getItem(DESIGN_PRESETS_KEY) : null))
  const [activeDesignId, setActiveDesignId] = useState<string | null>(null)
  const [designOpen, setDesignOpen] = useState(false)
  const [designName, setDesignName] = useState('')
  const [designInstruct, setDesignInstruct] = useState('')
  const [cloneOpen, setCloneOpen] = useState(false)
  const [cloneFile, setCloneFile] = useState<File | null>(null)
  const [cloneDuration, setCloneDuration] = useState(0)
  const [cloneName, setCloneName] = useState('')
  const [cloneGender, setCloneGender] = useState<'female' | 'male'>('female')
  const [cloneRefText, setCloneRefText] = useState('')
  const [cloneLoading, setCloneLoading] = useState(false)
  const [cloneError, setCloneError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)

  // Parameter lanjutan
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [guidanceScale, setGuidanceScale] = useState<number>(ADVANCED_DEFAULTS.guidanceScale)
  const [numStep, setNumStep] = useState<number>(ADVANCED_DEFAULTS.numStep)
  const [tShift, setTShift] = useState<number>(ADVANCED_DEFAULTS.tShift)
  const [seed, setSeed] = useState('')
  const [durationTarget, setDurationTarget] = useState('')

  const chargeRef = useRef<number | null>(null)
  const coveredRef = useRef(false)
  const promptRef = useRef<HTMLTextAreaElement | null>(null)
  const previewRef = useRef<HTMLAudioElement | null>(null)

  const addLog = (msg: string, level: LogEntry['level'] = 'info') => {
    const time = new Date().toLocaleTimeString('id-ID')
    setLogs((prev) => [...prev, { time, msg, level }].slice(-200))
  }
  const clearLogs = () => setLogs([])

  const isAdmin = user?.role === 'admin'
  // Harga tampil = tarif tagih: generate model 'elevenlabs', clone model 'tts'.
  const price = nexabotPriceForModel('elevenlabs', wallet?.price ?? NEXABOT_PRICE_FALLBACK)
  const clonePrice = nexabotPriceForModel('tts', wallet?.price ?? NEXABOT_PRICE_FALLBACK)

  const isEleven = provider === 'elevenlabs'
  const naturalVoice = voices.find((v) => v.id === voiceId) || (naturalDefaultVoices()[0] as NexabotVoiceOption)
  const elevenVoice = elevenVoices.find((v) => v.id === elevenVoiceId) || elevenVoices[0] || null
  const selectedVoice = isEleven ? (elevenVoice || naturalVoice) : naturalVoice
  const elevenStatus = statusElevenLabs(elevenVoices.length, elevenDimuat ? elevenError : null)
  const activeVoiceId = isEleven ? (elevenVoice?.id || '') : voiceId
  const activeDesign = !isEleven ? (designPresets.find((p) => p.id === activeDesignId) || null) : null
  const libraryItems = useMemo<LibraryVoice[]>(
    () => isEleven ? elevenVoices : [...voices, ...designPresets.map(designPresetToVoice)],
    [isEleven, elevenVoices, voices, designPresets],
  )
  const libraryFiltered = useMemo(
    () => filterVoiceLibraryFacets(libraryItems, libraryTab, libraryQuery, facetFilter),
    [libraryItems, libraryTab, libraryQuery, facetFilter],
  )
  const libraryVisible = libraryFiltered.slice(0, libraryLimit)
  const facetOptions = useMemo(() => voiceFacetOptions(libraryItems), [libraryItems])
  const elevenModelInfo = VOICE_MODELS.find((m) => m.id === elevenModel) || VOICE_MODELS[0]
  const elevenLangOptions = elevenModelInfo.languages.filter((code) => {
    const q = elevenLangQuery.trim().toLowerCase()
    return !q || code.includes(q) || voiceLanguageLabel(code).toLowerCase().includes(q)
  })
  const languageOptions = useMemo(() => searchVoiceLanguages(langQuery), [langQuery])
  const canRun = !!prompt.trim() && prompt.trim().length <= MAX_CHARS && (!!activeVoiceId || perluFallbackNatural(provider, activeVoiceId)) && !!authToken && !loading &&
    (isAdmin || !!wallet?.unlimited.active || (wallet?.balance ?? 0) >= price)

  // Auth mengikuti halaman Clone Voice: kunci server bila paket menanggung
  // atau tidak ada kredensial sendiri; tiket = potongan saldo sesi ini.
  const buildAuth = async (): Promise<any> => {
    const apiKey = getNexabotApiKey()
    const cookies = getNexabotCookies()
    const ticket = chargeRef.current
    let serverReady = !!wallet?.server_key?.available
    if (authToken) {
      const fresh = await fetchNexabotWallet(authToken).catch(() => null)
      if (fresh) {
        setWallet(fresh)
        serverReady = !!fresh.server_key?.available
      }
    }
    if (nexabotPreferServerKey({
      hasOwnKey: !!(apiKey || cookies),
      serverReady,
      coveredByPackage: coveredRef.current,
      isAdmin: user?.role === 'admin',
    })) return { master: true, ticket }
    if (apiKey || cookies) return { apiKey, cookies, ticket }
    throw new Error('ARKX Nxbot: tidak ada API key/sesi sendiri dan kredensial server belum tersedia — top up ARKX Nxbot / ambil paket, atau tambahkan API key di halaman Providers.')
  }

  const loadVoices = async () => {
    if (!authToken) return
    setVoicesLoading(true)
    try {
      const auth = await buildAuth()
      const { voices: list } = await fetchNexabotVoiceLibrary(auth, { nexavoice: true })
      // Voice ElevenLabs langsung (source='elevenlabs') hanya bisa lewat
      // halaman Clone Voice; di sini tampilkan voice NexaVoice saja.
      const nexabotVoices = list.filter((v) => v.source !== 'elevenlabs')
      const lokal = bacaCloneLokal().filter((v) => !nexabotVoices.some((x) => x.id === v.id))
      // 30 suara bawaan selalu di depan: Natural tidak bergantung daftar
      // upstream/ElevenLabs; clone upstream+lokal menyusul.
      const gabung = gabungSuaraNatural<NexabotVoiceOption>(
        nexabotVoices.some((v) => v.id === DEMO_VOICE.id) ? nexabotVoices : [DEMO_VOICE, ...nexabotVoices],
        lokal,
      ) as NexabotVoiceOption[]
      setVoices(gabung)
      setVoiceId((prev) => (gabung.some((v) => v.id === prev) ? prev : NATURAL_DEFAULT_VOICE_ID))
      addLog(`🎙️ ${gabung.length} suara dimuat (demo + clone/desain di akun yang dipakai)`, 'success')
    } catch (err: any) {
      // Daftar gagal dimuat tidak mengunci Natural: 30 bawaan + clone lokal.
      const lokal = bacaCloneLokal()
      const gabung = gabungSuaraNatural<NexabotVoiceOption>([DEMO_VOICE], lokal) as NexabotVoiceOption[]
      setVoices(gabung)
      setVoiceId((prev) => (gabung.some((v) => v.id === prev) ? prev : NATURAL_DEFAULT_VOICE_ID))
      addLog(`⚠️ Daftar suara upstream gagal dimuat (${err?.message || 'error'}) — Natural tetap bisa dengan suara bawaan ${NATURAL_DEFAULT_VOICE_ID}`, 'warn')
    } finally {
      setVoicesLoading(false)
    }
  }

  const loadElevenVoices = async () => {
    if (!authToken) return
    setVoicesLoading(true)
    try {
      const auth = await buildAuth()
      const { voices: list } = await fetchNexabotVoiceLibrary(auth)
      const stok = list.filter((v) => v.source !== 'elevenlabs')
      setElevenVoices(stok)
      setElevenDimuat(true)
      setElevenError(stok.length ? null : 'Daftar suara ElevenLabs kosong')
      setElevenVoiceId((prev) => (stok.some((v) => v.id === prev) ? prev : (stok.find((v) => !v.isCloned)?.id || stok[0]?.id || '')))
      addLog(`🎙️ ${stok.length} suara ElevenLabs dimuat dari library upstream`, 'success')
    } catch (err: any) {
      // Gangguan ElevenLabs hanya status: Natural + clone tetap jalan.
      setElevenDimuat(true)
      setElevenError(err?.message || 'Daftar suara ElevenLabs gagal dimuat')
      addLog(`⚠️ ElevenLabs sedang gangguan (${err?.message || 'error'}) — Natural TTS & clone tetap bisa generate`, 'warn')
    } finally {
      setVoicesLoading(false)
    }
  }

  useEffect(() => {
    if (!authToken) return
    fetchNexabotWallet(authToken).then((w) => { if (w) setWallet(w) }).catch(() => {})
    void loadVoices()
    void loadElevenVoices()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken])

  const simpanPresets = (presets: DesignPreset[]) => {
    setDesignPresets(presets)
    try { localStorage.setItem(DESIGN_PRESETS_KEY, JSON.stringify(presets)) } catch { /* penuh */ }
  }

  const pakaiBahasa = (value: string, label: string) => {
    setLanguage(value)
    setLangQuery(label)
    setLangOpen(false)
  }

  const applyLibraryVoice = (item: LibraryVoice) => {
    if (isLocalDesignVoice(item)) {
      const preset = designPresets.find((p) => `design:${p.id}` === item.id)
      if (!preset) return
      setActiveDesignId(preset.id)
      if (preset.voiceId && voices.some((v) => v.id === preset.voiceId)) setVoiceId(preset.voiceId)
      setInstruct(preset.instruct)
      if (preset.language) pakaiBahasa(preset.language, voiceLanguageName(preset.language))
      if (preset.effectPreset) setEffectPreset(preset.effectPreset)
      if (preset.speed) setSpeed(preset.speed)
      addToast(`🎨 Preset desain "${preset.name}" dipakai (preset ekspresi lokal)`)
    } else if (isEleven) {
      setElevenVoiceId(item.id)
      const dm = (item as NexabotVoiceOption).defaultModel
      if (dm && VOICE_MODELS.some((m) => m.id === dm)) {
        setElevenModel(dm)
        setElevenLang((prev) => languageForModel(dm, prev))
      }
      addToast(`🗣️ Suara "${item.name}" dipilih`)
    } else {
      setActiveDesignId(null)
      setVoiceId(item.id)
      if (item.instruct) setInstruct(item.instruct)
      addToast(`🗣️ Suara "${item.name}" dipilih`)
    }
    setLibraryOpen(false)
    setConfirmDeleteId(null)
  }

  const togglePreview = (item: LibraryVoice) => {
    const url = voiceSampleUrl(item)
    if (!url) return
    const audio = previewRef.current
    if (!audio) return
    if (playingId === item.id) {
      audio.pause()
      setPlayingId(null)
      return
    }
    audio.src = url
    void audio.play().then(() => setPlayingId(item.id)).catch(() => {
      setPlayingId(null)
      addToast('⚠️ Pratinjau gagal diputar.', 'warning')
    })
  }

  const hapusSuara = async (item: LibraryVoice) => {
    if (isLocalDesignVoice(item)) {
      const id = item.id.replace(/^design:/, '')
      simpanPresets(removeDesignPreset(designPresets, id))
      if (activeDesignId === id) setActiveDesignId(null)
      setConfirmDeleteId(null)
      addToast('🗑️ Preset desain lokal dihapus')
      return
    }
    if (!isDeletableCloneVoice(item)) return
    setDeletingId(item.id)
    try {
      const auth = await buildAuth()
      await deleteNexabotVoice(item.id, auth)
      hapusCloneLokal(item.id)
      setVoices((prev) => prev.filter((v) => v.id !== item.id))
      setElevenVoices((prev) => prev.filter((v) => v.id !== item.id))
      if (voiceId === item.id) setVoiceId(NATURAL_DEFAULT_VOICE_ID)
      if (elevenVoiceId === item.id) setElevenVoiceId('')
      setConfirmDeleteId(null)
      addToast(`🗑️ Suara clone "${item.name}" dihapus`)
      addLog(`🗑️ Suara clone ${item.name} dihapus dari akun ARKX Nxbot yang dipakai relay`, 'success')
    } catch (err: any) {
      addToast(`❌ Gagal menghapus: ${err?.message || err}`, 'error')
    } finally {
      setDeletingId(null)
    }
  }

  const bukaDesign = () => {
    setDesignName(activeDesign?.name || '')
    setDesignInstruct(instruct)
    setDesignOpen(true)
  }

  const simpanDesign = () => {
    const name = designName.trim()
    const presetInstruct = designInstruct.trim()
    if (!name) { addToast('⚠️ Isi nama desain dulu (contoh: Narator Wanita Ceria).', 'warning'); return }
    if (!presetInstruct) { addToast('⚠️ Isi karakter vokal dulu — pakai chip ekspresi atau tulis sendiri.', 'warning'); return }
    const preset: DesignPreset = {
      id: activeDesign && activeDesign.name === name ? activeDesign.id : `d${Date.now().toString(36)}`,
      name: name.slice(0, 60),
      instruct: presetInstruct.slice(0, 500),
      voiceId,
      voiceName: selectedVoice.name,
      language,
      effectPreset,
      speed,
      createdAt: new Date().toISOString(),
    }
    simpanPresets(upsertDesignPreset(designPresets, preset))
    setActiveDesignId(preset.id)
    setInstruct(preset.instruct)
    setDesignOpen(false)
    addToast(`🎨 Desain "${preset.name}" tersimpan sebagai preset lokal & langsung dipakai`)
  }

  const pilihCloneFile = async (file: File | null) => {
    setCloneFile(file)
    setCloneDuration(0)
    if (!file) return
    if (file.size > CLONE_MAX_BYTES) {
      addToast('⚠️ File maksimal 25 MB.', 'warning')
      setCloneFile(null)
      return
    }
    const durasi = await readAudioDuration(file)
    setCloneDuration(durasi)
    if (durasi && (durasi < 5 || durasi > 20)) {
      addToast(`⚠️ Sample ${durasi.toFixed(1)} detik — upstream meminta 5–20 detik, satu pembicara.`, 'warning')
    }
  }

  const runClone = async () => {
    if (!authToken) { addToast('⚠️ Login dulu untuk clone suara.', 'warning'); return }
    if (!cloneFile) { addToast('⚠️ Pilih file sample audio dulu (WAV/MP3/M4A/WEBM/OGG).', 'warning'); return }
    const name = cloneName.trim()
    if (!name) { addToast('⚠️ Isi nama suara dulu (contoh: Suara Brand).', 'warning'); return }
    if (cloneDuration && (cloneDuration < 5 || cloneDuration > 20)) {
      addToast('⚠️ Durasi sample harus 5–20 detik.', 'warning')
      return
    }
    setCloneLoading(true)
    chargeRef.current = null
    coveredRef.current = false
    let usageId: number | null = null
    try {
      // Tarif clone sama dengan halaman Clone Voice: model 'tts'.
      if (!isAdmin) {
        const charge = await chargeNexabotWallet(authToken, 'tts')
        usageId = charge.usageId
        chargeRef.current = charge.usageId
        coveredRef.current = charge.unlimited
        setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(charge.unlimited
          ? '🎟️ Paket Unlimited aktif — clone ini gratis'
          : `💰 Clone: saldo terpotong ${formatRp(charge.deducted)} ✓`, 'success')
      }
      const auth = await buildAuth()
      addLog(`🧬 Meng-clone suara "${name}" lewat relay ARKX Nxbot...`, 'info')
      const voice = await submitNexabotVoiceClone({
        file: cloneFile,
        name: name.slice(0, 60),
        gender: cloneGender,
        refText: cloneRefText.trim() || undefined,
        language: voiceLanguageName(language),
      }, auth)
      setCloneError(null)
      simpanCloneLokal(voice)
      setVoices((prev) => [{ ...voice, isCloned: true, kind: voice.kind || 'clone' }, ...prev.filter((v) => v.id !== voice.id)])
      // Clone hidup di jalur Natural: pindah provider supaya generate
      // berikutnya benar-benar memakai suara clone ini, bukan ElevenLabs.
      setProvider('natural')
      setVoiceId(voice.id)
      setActiveDesignId(null)
      setCloneOpen(false)
      setCloneFile(null)
      setCloneName('')
      setCloneRefText('')
      addLog(`✅ Clone selesai: ${voice.name} (${voice.id}) — langsung dipilih`, 'success')
      addToast('🧬 Clone suara selesai & langsung dipilih!')
      void loadVoices()
    } catch (err: any) {
      // Clone gangguan ditandai jelas; Natural TTS tetap bisa generate.
      setCloneError(err?.message || String(err))
      addLog(`⚠️ Clone suara sedang gangguan: ${err?.message || err} — Natural TTS tetap bisa generate`, 'error')
      addToast(`⚠️ Clone sedang gangguan: ${err?.message || err}. Natural TTS tetap bisa dipakai.`, 'error')
      if (authToken && usageId && !isAdmin && !coveredRef.current) {
        const refunded = await refundNexabotWallet(authToken, usageId)
        if (refunded !== null) {
          setWallet((w) => (w ? { ...w, balance: refunded } : w))
          addLog('↩️ Saldo clone dikembalikan (refund) ✓', 'success')
        }
      }
    } finally {
      chargeRef.current = null
      setCloneLoading(false)
    }
  }

  const sisipTag = (tag: string) => {
    const el = promptRef.current
    const hasil = insertScriptTag(prompt, tag, el?.selectionStart ?? null)
    setPrompt(hasil.text)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(hasil.cursor, hasil.cursor)
    })
  }

  const runTts = async () => {
    if (!authToken) {
      addToast('⚠️ Login dulu untuk memakai Voice Over.', 'warning')
      return
    }
    const text = prompt.trim()
    if (!text) {
      addToast('⚠️ Tulis teks yang mau dijadikan suara dulu!', 'warning')
      return
    }
    if (text.length > MAX_CHARS) {
      addToast(`⚠️ Teks maksimal ${MAX_CHARS} karakter.`, 'warning')
      return
    }
    // ElevenLabs gangguan/kosong tidak memblokir: generate otomatis
    // fallback ke Natural default (satu charge yang sama, tanpa dobel).
    const fallbackNatural = perluFallbackNatural(provider, activeVoiceId)
    if (!activeVoiceId && !fallbackNatural) {
      addToast('⚠️ Pilih suara dulu.', 'warning')
      return
    }

    setLoading(true)
    setError(null)
    setResultUrl(null)
    setResultDuration(undefined)
    setTaskStatus('submitting')
    setStatusText('Menyiapkan...')
    setLogs([])
    chargeRef.current = null
    coveredRef.current = false
    const trackId = startGenerationTask({
      page: 'voice-over',
      model: `Voice Over · ${provider} · ${activeVoiceId}`,
      prompt: text.slice(0, 500),
      provider: 'nexabot',
    })

    const startTime = Date.now()
    const voiceName = activeDesign ? `${activeDesign.name} (desain lokal · ${selectedVoice.name})` : selectedVoice.name
    const advanced = buildAdvancedParams({ guidanceScale, numStep, tShift, seed, duration: durationTarget })
    if (fallbackNatural) addLog(`⚠️ ElevenLabs sedang gangguan — otomatis memakai Natural TTS ${NATURAL_DEFAULT_VOICE_ID}`, 'warn')
    addLog(isEleven && !fallbackNatural ? `🎙️ ElevenLabs ${ELEVENLABS_MODEL_LABELS[elevenModel]} — voice: ${voiceName}, bahasa: ${elevenLang}, ${text.length} karakter` : `🎙️ NexaVoice 2.0 — voice: ${voiceName}, bahasa: ${language}, ${text.length} karakter`)

    const logId = await logGenerationStart({
      page: 'voice-over',
      provider: 'nexabot',
      model: `${provider} · ${activeVoiceId}`,
      prompt: text.slice(0, 500),
      credits: 0,
      slot_count: 1,
    })

    let usageId: number | null = null
    try {
      // [1/3] Potong saldo (gratis kalau admin / paket Unlimited aktif).
      if (!isAdmin) {
        const charge = await chargeNexabotWallet(authToken, 'elevenlabs')
        usageId = charge.usageId
        chargeRef.current = charge.usageId
        coveredRef.current = charge.unlimited
        setWallet((w) => (w ? { ...w, balance: charge.balance } : w))
        addLog(charge.unlimited
          ? `[1/3] 🎟️ Paket Unlimited aktif — generate ini gratis`
          : `[1/3] 💰 Saldo terpotong ${formatRp(charge.deducted)} ✓`, 'success')
      } else {
        addLog(`[1/3] ⚡ Admin mode — skip saldo`, 'info')
      }

      // [2/3] Generate sinkron lewat relay (NexaVoice 2.0 / web generator).
      setTaskStatus('running')
      setStatusText(isEleven ? 'Membuat suara ElevenLabs di ARKX Nxbot...' : 'Membuat suara di ARKX Nxbot (NexaVoice 2.0)...')
      addLog(`[2/3] 🚀 Generate suara...`, 'info')
      const auth = await buildAuth()
      if (auth.master) addLog('🏦 Memakai kunci ARKX Nxbot milik server', 'info')
      // Voice bawaan (Achernar/Achird/dkk) = job mode tts resmi Nexabot
      // {mode, prompt, voice}; BUKAN voice_id ke /api/v1/voice (502).
      const generateNaturalBawaan = (voice: string) =>
        submitNexabotNaturalTtsResult({ text, voice }, auth, (msg) => addLog(`   ${msg}`))
      let hasil
      if (fallbackNatural) {
        hasil = await generateNaturalBawaan(NATURAL_DEFAULT_VOICE_ID)
      } else if (!isEleven && isNaturalDefaultVoice(voiceId)) {
        hasil = await generateNaturalBawaan(voiceId)
      } else try {
        hasil = await submitNexabotElevenLabsResult(isEleven ? {
          provider: 'elevenlabs',
          text,
          speakerId: activeVoiceId,
          languageCode: elevenLang,
          model: elevenModel,
        } : {
          provider: 'natural',
          voiceMode: selectedVoice.isCloned || selectedVoice.kind === 'clone' ? 'clone' : 'natural',
          text,
          speakerId: voiceId,
          languageCode: LANGUAGE_CODES[language] || 'id-id',
          language,
          speed,
          effectPreset,
          instruct: instruct.trim() || undefined,
          guidanceScale: advanced.guidanceScale,
          numStep: advanced.numStep,
          tShift: advanced.tShift,
          seed: advanced.seed,
          duration: advanced.duration,
        }, auth)
      } catch (errEleven: any) {
        if (!isEleven) throw errEleven
        // ElevenLabs gagal sesudah charge: coba Natural default dengan
        // tiket/charge yang sama — refund hanya bila fallback ikut gagal.
        addLog(`⚠️ ElevenLabs gagal (${errEleven?.message || errEleven}) — fallback otomatis ke Natural TTS ${NATURAL_DEFAULT_VOICE_ID}, tanpa potong saldo lagi`, 'warn')
        setElevenDimuat(true)
        setElevenError(errEleven?.message || 'ElevenLabs gagal generate')
        hasil = await generateNaturalBawaan(NATURAL_DEFAULT_VOICE_ID)
      }
      addLog(`✅ Audio diterima dari upstream${hasil.duration ? ` (${hasil.duration.toFixed(2)} detik)` : ''}`, 'success')
      if (hasil.creditCost != null) {
        addLog(`💳 Kredit upstream: ${hasil.creditCost}${hasil.creditBalance != null ? ` · sisa ${hasil.creditBalance}` : ''}`, 'info')
      }

      // [3/3] Simpan permanen ke CDN; gagal pun URL upstream tetap dipakai.
      setStatusText('Menyimpan hasil...')
      let finalUrl = hasil.url
      try {
        addLog(`[3/3] 📤 Menyimpan hasil permanen ke CDN...`, 'info')
        const blob = await (await fetch(hasil.url)).blob()
        const up = await uploadBlobToCdn(blob, `nexavoice-${Date.now()}.wav`, (pct) => {
          setStatusText(`Upload CDN ${pct}%...`)
        })
        if (up.ok && up.url) {
          finalUrl = up.url
          addLog(`[3/3] 📤 Hasil tersimpan permanen ✓`, 'success')
        } else {
          addLog(`[3/3] ⚠️ Simpan permanen gagal (${up.error}), pakai URL upstream`, 'warn')
        }
      } catch (e: any) {
        addLog(`[3/3] ⚠️ Simpan permanen gagal (${e.message}), pakai URL upstream`, 'warn')
      }

      setResultUrl(finalUrl)
      setResultDuration(hasil.duration)
      setTaskStatus('success')
      setStatusText('')
      addLog(`✅ Selesai ✓ ${finalUrl.slice(0, 60)}...`, 'success')
      addResult({
        id: `nexavoice-${Date.now()}`,
        url: finalUrl,
        prompt: text.slice(0, 500),
        date: new Date().toISOString(),
        page: 'voice-over',
        kind: 'audio',
        provider: 'nexabot',
        model: `Voice Over · ${voiceName}`,
      })
      setHistory((prev) => [
        { time: new Date().toLocaleTimeString('id-ID'), voice: voiceName, url: finalUrl },
        ...prev,
      ])
      if (logId) logGenerationComplete(logId, { status: 'completed', result_url: finalUrl, duration_ms: Date.now() - startTime })
      addToast('✅ Voice Over selesai!', 'success')
    } catch (e: any) {
      setTaskStatus('error')
      setError(e.message || 'Unknown error')
      addLog(`❌ Gagal: ${e.message || e}`, 'error')
      // Generate gagal → kembalikan saldo yang sudah terpotong.
      if (authToken && usageId && !isAdmin && !coveredRef.current) {
        const refunded = await refundNexabotWallet(authToken, usageId)
        if (refunded !== null) {
          setWallet((w) => (w ? { ...w, balance: refunded } : w))
          addLog(`↩️ Saldo dikembalikan (refund) ✓`, 'success')
        }
      }
      if (logId) logGenerationFailed(logId, e.message || 'Unknown error', Date.now() - startTime)
      addToast(`❌ ${e.message || 'Voice Over gagal'}`, 'error')
    } finally {
      removeActiveTask(trackId)
      chargeRef.current = null
      setLoading(false)
    }
  }

  const pageActive = usePageActive()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pageActive) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canRun) {
        e.preventDefault()
        void runTts()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const chipRow = (value: string, onChange: (next: string) => void) => (
    <div className="flex flex-wrap gap-1.5">
      {EXPRESSION_CHIPS.map((chip) => {
        const aktif = hasExpressionChip(value, chip.value)
        return (
          <button
            key={chip.value}
            type="button"
            onClick={() => onChange(toggleExpressionChip(value, chip.value))}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
              aktif
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-surface-secondary text-muted-foreground border-border hover:text-foreground hover:border-primary/50'
            }`}
            title={chip.value}
          >
            {chip.label}
          </button>
        )
      })}
    </div>
  )

  const dialogShell = (judul: string, onClose: () => void, children: React.ReactNode, lebar = 'max-w-3xl') => (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={judul}
        className={`w-full ${lebar} max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-border bg-background p-5 shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-foreground">{judul}</h2>
          <button type="button" onClick={onClose} className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-secondary" aria-label="Tutup">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )

  return (
    <PageContent>
      <PageHeader
        title="🎙️ Voice Over"
        desc="Ubah teks menjadi suara dengan ElevenLabs atau Natural TTS (NexaVoice 2.0) di ARKX Nxbot. Urutannya jelas: pilih layanan, pilih suara, atur model & bahasa, tulis skrip, periksa biaya, lalu generate."
        actions={(
          <div className="flex gap-2">
            <Button size="lg" onClick={() => setCloneOpen(true)} disabled={!authToken || loading}>
              <Mic className="h-4 w-4 mr-2" /> CLONE
            </Button>
            {provider === 'natural' && (
              <Button size="lg" variant="outline" onClick={bukaDesign} disabled={loading}>
                <Wand2 className="h-4 w-4 mr-2" /> PRESET DESAIN
              </Button>
            )}
          </div>
        )}
      />

      {/* Feature badges */}
      <div className="flex flex-wrap gap-2 mb-6">
        {['🎙️ ElevenLabs v4–turbo', '🗣️ Natural TTS · NexaVoice 2.0', '🧬 Clone + Library ratusan suara', `💠 ${formatRp(price)}/generate`].map((badge) => (
          <span key={badge} className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">{badge}</span>
        ))}
      </div>

      {!authToken && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Login dulu untuk memakai fitur ini.
        </div>
      )}
      {authToken && !isAdmin && wallet && !wallet.unlimited.active && wallet.balance < price && (
        <div className="mb-6 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-yellow-500 text-sm">
          ⚠️ Saldo ARKX Nxbot tidak cukup ({formatRp(wallet.balance)}). Top up atau ambil Paket Unlimited di halaman <strong>Top Up ARKX Nxbot</strong>.
        </div>
      )}

      {(cloneError || (elevenDimuat && elevenStatus.gangguan)) && (
        <div className="mb-6 rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4 text-sm text-yellow-500">
          ⚠️ {cloneError && elevenDimuat && elevenStatus.gangguan
            ? 'ElevenLabs & clone suara sedang gangguan'
            : cloneError ? 'Clone suara sedang gangguan' : 'ElevenLabs sedang gangguan'}
          {cloneError ? ` (${cloneError})` : ''}. <strong>Natural TTS normal</strong> — tetap bisa generate dengan 30 suara bawaan (default {NATURAL_DEFAULT_VOICE_ID}). Gagal sesudah charge = saldo kembali otomatis.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Input */}
        <Section title="🎙️ Buat Voice Over" className="!p-6">
          {/* 1 · Layanan */}
          <div className="mb-5">
            <Label className="mb-2 block">1 · Pilih Layanan Suara</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {VOICE_PROVIDERS.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  disabled={loading}
                  onClick={() => { setProvider(pr.id); setLibraryTab('all'); setFacetFilter(EMPTY_FACET_FILTER); setLibraryLimit(VOICE_LIBRARY_PAGE) }}
                  className={`rounded-xl border p-4 text-left transition-colors ${provider === pr.id ? 'border-primary bg-primary/10' : 'border-border bg-surface-secondary/50 hover:border-primary/50'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{pr.id === 'elevenlabs' ? '◆ ' : '🎬 '}{pr.label}</span>
                    <span className="flex items-center gap-1.5">
                      {pr.id === 'elevenlabs' && elevenDimuat && elevenStatus.gangguan && (
                        <span className="px-2 py-0.5 rounded-full bg-yellow-500/15 text-yellow-500 text-[11px] font-semibold">⚠️ Sedang gangguan</span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[11px] font-semibold">
                        {wallet?.unlimited.active ? 'Gratis Unlimited' : `${formatRp(price)}/generate`}
                      </span>
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">{pr.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {isEleven && elevenDimuat && elevenStatus.gangguan && (
            <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/10 p-4 text-sm text-yellow-500">
              <span className="flex-1">⚠️ ElevenLabs sedang gangguan{elevenError ? ` (${elevenError})` : ''}. Natural TTS &amp; clone tetap bisa generate — tombol generate akan otomatis memakai Natural {NATURAL_DEFAULT_VOICE_ID}.</span>
              <Button size="sm" variant="outline" onClick={() => setProvider('natural')}>Pakai Natural TTS</Button>
            </div>
          )}

          {/* 2 · Kartu suara terpilih */}
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <Label>2 · Suara Terpilih</Label>
              <button
                type="button"
                onClick={() => void (isEleven ? loadElevenVoices() : loadVoices())}
                disabled={voicesLoading || loading}
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline disabled:opacity-40"
              >
                <RefreshCw className={`h-3 w-3 ${voicesLoading ? 'animate-spin' : ''}`} /> Muat ulang
              </button>
            </div>
            <div className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                <Volume2 className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground truncate">
                    {isEleven && !elevenVoice ? (voicesLoading && !elevenDimuat ? 'Memuat suara…' : `ElevenLabs gangguan — fallback Natural ${NATURAL_DEFAULT_VOICE_ID}`) : activeDesign ? activeDesign.name : selectedVoice.name}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-semibold uppercase tracking-wide">
                    {activeDesign ? 'Desain lokal' : voiceKindLabel(selectedVoice)}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground truncate">
                  {activeDesign
                    ? `Preset ekspresi di atas suara ${selectedVoice.name} · ${activeDesign.instruct}`
                    : `${selectedVoice.provider} · ${voiceLanguagesLabel(selectedVoice)}${voiceTraits(selectedVoice).length ? ` · ${voiceTraits(selectedVoice).join(', ')}` : ''}`}
                </div>
              </div>
              <Button onClick={() => { setLibraryOpen(true); setConfirmDeleteId(null) }} disabled={loading}>
                Ganti
              </Button>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {isEleven
                ? 'Suara dari library ElevenLabs upstream. Clone lewat kunci server tersimpan di akun ARKX Nxbot server dan bisa tampil ke member lain.'
                : 'Clone lewat kunci server tersimpan di akun ARKX Nxbot server. Preset desain = ekspresi lokal di browser ini, bukan voice_id upstream.'}
            </div>
          </div>

          {/* 3 · Model & bahasa */}
          {isEleven && (
            <div className="mb-4 rounded-xl border border-border">
              <button type="button" onClick={() => setModelPanelOpen((o) => !o)} className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-foreground">
                <span>3 · Model &amp; Bahasa <span className="text-[11px] font-normal text-muted-foreground">({ELEVENLABS_MODEL_LABELS[elevenModel]} · {voiceLanguageLabel(elevenLang)})</span></span>
                <ChevronDown className={`h-4 w-4 transition-transform ${modelPanelOpen ? 'rotate-180' : ''}`} />
              </button>
              {modelPanelOpen && (
                <div className="space-y-4 px-4 pb-4">
                  <div>
                    <Label className="mb-2 block">Model ElevenLabs</Label>
                    <select value={elevenModel} disabled={loading} className={selectCls}
                      onChange={(e) => { setElevenModel(e.target.value); setElevenLang((prev) => languageForModel(e.target.value, prev)) }}>
                      {VOICE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{ELEVENLABS_MODEL_LABELS[m.id] || m.label}</option>
                      ))}
                    </select>
                    <div className="mt-1 text-[11px] text-muted-foreground">{elevenModelInfo.hint} · harga sama untuk semua sub-model: {formatRp(price)}/generate.</div>
                  </div>
                  <div>
                    <Label className="mb-2 block">Bahasa Output ({elevenModelInfo.languages.length} pilihan model ini)</Label>
                    <input type="text" value={elevenLangQuery} disabled={loading} className={`${inputCls} mb-2`}
                      placeholder="Cari bahasa… (mis. Indonesia / id-id)" onChange={(e) => setElevenLangQuery(e.target.value)} />
                    <select value={elevenLang} disabled={loading} className={selectCls} onChange={(e) => setElevenLang(e.target.value)}>
                      {elevenLangOptions.map((code) => (
                        <option key={code} value={code}>{voiceLanguageLabel(code)} ({code})</option>
                      ))}
                    </select>
                    <div className="mt-1 text-[11px] text-muted-foreground">Sebagian suara bisa mengabaikan bahasa yang tidak didukungnya.</div>
                  </div>
                </div>
              )}
            </div>
          )}

          {!isEleven && (<>
          <Label className="mb-2 block">3 · Bahasa, Efek &amp; Ekspresi (Natural TTS)</Label>
          {/* Bahasa searchable + effect */}
          <div className="grid grid-cols-2 gap-3 mb-4">
            <div className="relative">
              <Label className="mb-2 block">🌐 Bahasa Output</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                  type="text"
                  value={langQuery}
                  onFocus={() => { setLangQuery(''); setLangOpen(true) }}
                  onChange={(e) => { setLangQuery(e.target.value); setLangOpen(true) }}
                  onBlur={() => {
                    window.setTimeout(() => {
                      setLangOpen(false)
                      setLangQuery((q) => {
                        const ketik = q.trim()
                        if (!ketik) return voiceLanguageName(language)
                        const cocok = searchVoiceLanguages(ketik)[0]
                        if (cocok && (cocok.value === ketik.toLowerCase() || cocok.label.toLowerCase() === ketik.toLowerCase())) {
                          setLanguage(cocok.value)
                          return cocok.label
                        }
                        // Bahasa bebas di luar daftar: diteruskan apa adanya
                        // (API menerima nama bahasa, model 658 bahasa).
                        setLanguage(ketik.toLowerCase())
                        return ketik
                      })
                    }, 150)
                  }}
                  className={`${inputCls} pl-9`}
                  placeholder="Cari bahasa… (mis. Jepang)"
                  disabled={loading}
                />
              </div>
              {langOpen && (
                <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border bg-background shadow-xl">
                  {languageOptions.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-muted-foreground">
                      Tidak ada di daftar — tekan Tab/klik luar untuk memakai nama bahasa ini apa adanya.
                    </div>
                  ) : languageOptions.map((l) => (
                    <button
                      key={l.value}
                      type="button"
                      onMouseDown={(e) => { e.preventDefault(); pakaiBahasa(l.value, l.label) }}
                      className={`block w-full px-3 py-2 text-left text-sm hover:bg-surface-secondary ${l.value === language ? 'text-primary font-medium' : 'text-foreground'}`}
                    >
                      {l.label} <span className="text-[11px] text-muted-foreground">({l.value})</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-1 text-[11px] text-muted-foreground">Model 658 bahasa — daftar ini bahasa umum, nama lain bisa diketik bebas.</div>
            </div>
            <div>
              <Label className="mb-2 block">🎚️ Effect Preset</Label>
              <select value={effectPreset} onChange={(e) => setEffectPreset(e.target.value)} className={selectCls} disabled={loading}>
                {EFFECTS.map((e) => (
                  <option key={e.value} value={e.value}>{e.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Speed */}
          <div className="mb-4">
            <Label className="mb-2 block">⏩ Kecepatan: <span className="text-primary">{speed.toFixed(2)}×</span></Label>
            <input
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="w-full accent-primary"
              disabled={loading}
            />
          </div>

          {/* Karakter vokal + chip ekspresi */}
          <div className="mb-4">
            <Label className="mb-2 block">🎭 Karakter Vokal <span className="text-muted-foreground font-normal">(opsional — klik chip atau tulis sendiri)</span></Label>
            <div className="mb-2">{chipRow(instruct, setInstruct)}</div>
            <input
              type="text"
              value={instruct}
              onChange={(e) => setInstruct(e.target.value)}
              className={inputCls}
              placeholder='Contoh: female, young adult, high pitch, whisper'
              disabled={loading}
            />
          </div>

          </>)}

          {/* 4 · Prompt + tag skrip */}
          <div className="mb-4">
            <Label className="mb-2 block">4 · Tulis Skrip yang Dibacakan</Label>
            <textarea
              ref={promptRef}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full h-40 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
              placeholder="Tulis atau tempel teks di sini (maks 5000 karakter). Contoh: Halo, selamat datang di channel kami!"
              disabled={loading}
            />
            {!isEleven && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground mr-1">Sisipkan tag ekspresi:</span>
              {SCRIPT_TAGS.map((t) => (
                <button
                  key={t.tag}
                  type="button"
                  onClick={() => sisipTag(t.tag)}
                  disabled={loading}
                  className="px-2.5 py-1 rounded-full bg-surface-secondary border border-border text-[11px] text-muted-foreground hover:text-foreground hover:border-primary/50 disabled:opacity-40"
                  title={t.label}
                >
                  {t.tag} · {t.label}
                </button>
              ))}
            </div>
            )}
            <div className={`mt-1 text-[11px] ${prompt.trim().length > MAX_CHARS ? 'text-red-400' : 'text-muted-foreground'}`}>
              {prompt.trim().length} / {MAX_CHARS} karakter
            </div>
          </div>

          {/* Parameter lanjutan Natural TTS */}
          {!isEleven && (
          <div className="mb-4 rounded-xl border border-border">
            <button
              type="button"
              onClick={() => setAdvancedOpen((o) => !o)}
              className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-foreground"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-primary" /> Parameter Lanjutan
                <span className="text-[11px] font-normal text-muted-foreground">(opsional, untuk yang paham)</span>
              </span>
              <ChevronDown className={`h-4 w-4 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
            </button>
            {advancedOpen && (
              <div className="space-y-4 px-4 pb-4">
                <div>
                  <Label className="mb-1 block">Guidance Scale: <span className="text-primary">{guidanceScale.toFixed(1)}</span> <span className="text-muted-foreground font-normal">(0,5–4, default 2)</span></Label>
                  <input type="range" min={0.5} max={4} step={0.1} value={guidanceScale} onChange={(e) => setGuidanceScale(Number(e.target.value))} className="w-full accent-primary" disabled={loading} />
                </div>
                <div>
                  <Label className="mb-1 block">Quality Steps (num_step): <span className="text-primary">{numStep}</span> <span className="text-muted-foreground font-normal">(8–64, default 32 — makin tinggi makin bagus & lambat)</span></Label>
                  <input type="range" min={8} max={64} step={1} value={numStep} onChange={(e) => setNumStep(Number(e.target.value))} className="w-full accent-primary" disabled={loading} />
                </div>
                <div>
                  <Label className="mb-1 block">T-Shift: <span className="text-primary">{tShift.toFixed(2)}</span> <span className="text-muted-foreground font-normal">(0–1, default 0,1)</span></Label>
                  <input type="range" min={0} max={1} step={0.05} value={tShift} onChange={(e) => setTShift(Number(e.target.value))} className="w-full accent-primary" disabled={loading} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="mb-1 block">Seed <span className="text-muted-foreground font-normal">(kosong = acak)</span></Label>
                    <input type="number" min={0} value={seed} onChange={(e) => setSeed(e.target.value)} className={inputCls} placeholder="acak" disabled={loading} />
                  </div>
                  <div>
                    <Label className="mb-1 block">Target Durasi (detik) <span className="text-muted-foreground font-normal">(opsional)</span></Label>
                    <input type="number" min={0} step="0.5" value={durationTarget} onChange={(e) => setDurationTarget(e.target.value)} className={inputCls} placeholder="otomatis" disabled={loading} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setGuidanceScale(ADVANCED_DEFAULTS.guidanceScale)
                    setNumStep(ADVANCED_DEFAULTS.numStep)
                    setTShift(ADVANCED_DEFAULTS.tShift)
                    setSeed('')
                    setDurationTarget('')
                  }}
                  className="text-xs text-primary hover:underline"
                >
                  Kembalikan ke default
                </button>
              </div>
            )}
          </div>

          )}

          {/* 5 · Periksa biaya */}
          <div className="mb-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
            <div className="font-medium text-foreground mb-1">5 · Periksa Biaya</div>
            <div className="text-muted-foreground">
              {isEleven ? `ElevenLabs ${ELEVENLABS_MODEL_LABELS[elevenModel]}` : 'Natural TTS (NexaVoice 2.0)'} · {selectedVoice.name} · {prompt.trim().length} karakter
            </div>
            <div className="mt-1 text-foreground">
              {isAdmin ? 'Mode admin — tanpa potong saldo.'
                : wallet?.unlimited.active ? 'Gratis — Paket Unlimited aktif.'
                : <>Biaya <strong>{formatRp(price)}</strong>{wallet ? <> · saldo {formatRp(wallet.balance)} · sisa setelah generate {formatRp(Math.max(0, wallet.balance - price))}</> : ''}. Gagal = saldo kembali.</>}
            </div>
            {!activeVoiceId && <div className="mt-1 text-red-400">Pilih suara dulu di langkah 2.</div>}
            {!prompt.trim() && <div className="mt-1 text-amber-400">Tulis skrip dulu di langkah 4.</div>}
          </div>

          <Button
            onClick={runTts}
            disabled={!canRun}
            className="w-full"
            size="lg"
            title="Ctrl+Enter untuk jalankan"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {taskStatus === 'submitting' ? '🚀 Menyiapkan...' : taskStatus === 'running' ? `⏳ ${statusText || 'Membuat suara...'}` : `🚀 Generate ${isEleven ? 'ElevenLabs' : 'Natural TTS'} · ${wallet?.unlimited.active && !isAdmin ? 'Gratis Unlimited' : formatRp(price)}`}
          </Button>
          <div className="mt-2 text-[11px] text-muted-foreground text-center">Generate menunggu sampai suara jadi di upstream (biasanya beberapa detik, maks ±3 menit) — jangan tutup halaman ini.</div>
        </Section>

        {/* Right: Output */}
        <Section title="📤 Hasil" className="!p-6">
          <div className="mb-4">
            {taskStatus === 'idle' && (
              <span className="text-sm text-muted-foreground">Belum ada generate yang dijalankan.</span>
            )}
            {taskStatus === 'submitting' && (
              <span className="text-sm text-blue-400 flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> Menyiapkan...
              </span>
            )}
            {taskStatus === 'running' && (
              <span className="text-sm text-blue-400 flex items-center gap-2">
                <Clock className="h-4 w-4 animate-spin" /> {statusText || 'Memproses...'}
              </span>
            )}
            {taskStatus === 'success' && (
              <span className="text-sm text-green-400 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" /> Selesai!{resultDuration ? ` (${resultDuration.toFixed(2)} detik)` : ''}
              </span>
            )}
            {taskStatus === 'error' && (
              <span className="text-sm text-red-400 flex items-center gap-2">
                <AlertCircle className="h-4 w-4" /> Error: {error || 'Unknown error'}
                <button
                  type="button"
                  onClick={runTts}
                  disabled={loading}
                  className="ml-2 px-2 py-0.5 rounded border border-red-400/40 text-xs hover:bg-red-500/20"
                >
                  Coba lagi
                </button>
              </span>
            )}
          </div>

          <div className="min-h-[140px]">
            {resultUrl ? (
              <div className="rounded-lg border border-border overflow-hidden">
                <div className="p-4 bg-surface-secondary">
                  <audio src={resultUrl} controls className="w-full" />
                </div>
                <div className="p-2 flex items-center justify-center gap-4">
                  <a href={resultUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">🔗 Buka Full</a>
                  <a href={resultUrl} download className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    <Download className="h-3 w-3" /> Download
                  </a>
                </div>
              </div>
            ) : (
              <EmptyState icon={<Volume2 className="h-12 w-12" />} title="Belum ada hasil" description="Pilih suara, tulis teks, lalu klik Buat Voice Over." />
            )}
          </div>

          {/* History */}
          {history.length > 0 && (
            <div className="mt-6 pt-4 border-t border-border">
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-2">Riwayat</div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {history.map((h, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-xs py-1 border-b border-border/50">
                    <Volume2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="text-muted-foreground">{h.time}</span>
                    <span className="text-muted-foreground truncate">{h.voice}</span>
                    <a href={h.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline shrink-0">buka</a>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Section>
      </div>

      {/* Log Detail */}
      <Section title="🧾 Log Detail" sub={`Total ${logs.length} entri`}>
        <LogDetailActions logs={logs} onClear={clearLogs} />
        <div className="flex gap-2 mb-2">
          <button
            onClick={() => {
              const text = logs.map((l) => `[${l.time}] ${l.msg}`).join('\n')
              navigator.clipboard.writeText(text)
              addToast('📋 Log dicopy!')
            }}
            disabled={logs.length === 0}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-secondary text-xs text-muted-foreground hover:text-foreground disabled:opacity-40 transition-colors"
          >
            <Copy className="h-3 w-3" /> Copy
          </button>
          <button
            onClick={() => { setLogs([]); addToast('🗑️ Log dihapus') }}
            disabled={logs.length === 0}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-secondary text-xs text-muted-foreground hover:text-foreground disabled:opacity-40 transition-colors"
          >
            <Trash2 className="h-3 w-3" /> Hapus
          </button>
        </div>
        <div className="rounded-xl border border-border/60 bg-black/40 p-2 max-h-64 overflow-y-auto overflow-x-hidden text-[11px] font-mono min-w-0">
          {logs.length === 0 ? (
            <div className="text-muted-foreground px-1 py-2">Belum ada log. Jalankan generate untuk melihat detail proses.</div>
          ) : logs.map((log, i) => (
            <div key={i} className={`break-all min-w-0 px-1 py-0.5 ${
              log.level === 'error' ? 'text-red-400' :
              log.level === 'warn' ? 'text-amber-400' :
              log.level === 'success' ? 'text-emerald-400' :
              'text-muted-foreground'
            }`}>
              [{log.time}] {log.msg}
            </div>
          ))}
        </div>
      </Section>

      {/* ── Dialog Voice Library ── */}
      {libraryOpen && dialogShell('🗣️ Voice Library', () => setLibraryOpen(false), (
        <div>
          <audio ref={previewRef} onEnded={() => setPlayingId(null)} className="hidden" />
          <div className="mb-3 flex flex-wrap gap-2">
            {VOICE_LIBRARY_TABS.filter((tab) => !isEleven || tab.value !== 'design').map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => { setLibraryTab(tab.value); setConfirmDeleteId(null); setLibraryLimit(VOICE_LIBRARY_PAGE) }}
                className={`px-4 py-2 rounded-full text-sm font-medium border transition-colors ${
                  libraryTab === tab.value
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-surface-secondary text-muted-foreground border-border hover:text-foreground'
                }`}
              >
                {tab.label}
                <span className="ml-1.5 text-[11px] opacity-75">
                  {filterVoiceLibrary(libraryItems, tab.value, '').length}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => void (isEleven ? loadElevenVoices() : loadVoices())}
              disabled={voicesLoading}
              className="ml-auto inline-flex items-center gap-1 px-3 py-2 text-xs text-primary hover:underline disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${voicesLoading ? 'animate-spin' : ''}`} /> Muat ulang
            </button>
          </div>
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={libraryQuery}
              onChange={(e) => { setLibraryQuery(e.target.value); setLibraryLimit(VOICE_LIBRARY_PAGE) }}
              className={`${inputCls} pl-10 py-2.5`}
              placeholder="Cari nama, bahasa, aksen…"
            />
          </div>
          <div className="mb-3 grid grid-cols-2 lg:grid-cols-4 gap-2">
            {([
              ['gender', 'Gender', facetOptions.gender],
              ['age', 'Usia', facetOptions.age],
              ['character', 'Karakter', facetOptions.character],
              ['scenario', 'Skenario', facetOptions.scenario],
            ] as const).map(([key, label, options]) => (
              <select key={key} value={facetFilter[key]} className={selectCls} aria-label={`Filter ${label}`}
                onChange={(e) => { setFacetFilter((f) => ({ ...f, [key]: e.target.value })); setLibraryLimit(VOICE_LIBRARY_PAGE) }}>
                <option value="">{label}: Semua</option>
                {options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ))}
          </div>
          <div className="mb-3 text-xs text-muted-foreground">
            {libraryFiltered.length} suara cocok · menampilkan {libraryVisible.length}
            {(facetFilter.gender || facetFilter.age || facetFilter.character || facetFilter.scenario || libraryQuery) && (
              <button type="button" className="ml-2 text-primary hover:underline"
                onClick={() => { setFacetFilter(EMPTY_FACET_FILTER); setLibraryQuery(''); setLibraryLimit(VOICE_LIBRARY_PAGE) }}>
                Reset filter
              </button>
            )}
          </div>
          {libraryTab === 'design' && (
            <p className="mb-3 text-xs text-muted-foreground">
              Desain di sini adalah <strong>preset ekspresi lokal</strong> (tersimpan di browser ini) yang dipakai di atas suara dasar — bukan voice_id upstream. Suara desain upstream, bila ada di akun, ikut tampil di tab ini.
            </p>
          )}
          {libraryFiltered.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {libraryTab === 'clone'
                ? 'Belum ada suara clone. Klik CLONE di atas untuk membuat dari sample audio.'
                : libraryTab === 'design'
                  ? 'Belum ada preset desain. Klik DESIGN di atas untuk membuat karakter vokal sendiri.'
                  : 'Tidak ada suara yang cocok dengan pencarian.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {libraryVisible.map((item) => {
                const sample = voiceSampleUrl(item)
                const terpilih = isLocalDesignVoice(item)
                  ? activeDesignId === item.id.replace(/^design:/, '')
                  : isEleven ? elevenVoiceId === item.id : !activeDesignId && voiceId === item.id
                const bisaHapus = isLocalDesignVoice(item) || isDeletableCloneVoice(item)
                return (
                  <div key={item.id} className={`rounded-xl border p-4 ${terpilih ? 'border-primary bg-primary/5' : 'border-border bg-surface-secondary/50'}`}>
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                        <Volume2 className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground truncate">{item.name}</span>
                          <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-semibold uppercase tracking-wide">
                            {voiceKindLabel(item)}
                          </span>
                          {terpilih && <span className="text-[10px] font-semibold text-green-400 uppercase">Terpilih</span>}
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {voiceTraits(item).length ? voiceTraits(item).join(' · ') : item.provider || 'NexaVoice 2.0'}
                        </div>
                        <div className="text-xs text-muted-foreground">🌐 {voiceLanguagesLabel(item)}</div>
                        {item.description && <div className="text-xs text-muted-foreground truncate">{item.description}</div>}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {sample ? (
                        <button
                          type="button"
                          onClick={() => togglePreview(item)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-secondary border border-border text-xs text-foreground hover:border-primary/50"
                        >
                          <Play className="h-3.5 w-3.5" /> {playingId === item.id ? 'Stop' : 'Preview'}
                        </button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">Tidak ada pratinjau untuk suara ini</span>
                      )}
                      <Button size="sm" className="ml-auto" onClick={() => applyLibraryVoice(item)} disabled={terpilih}>
                        {terpilih ? 'Dipakai' : 'Pakai'}
                      </Button>
                      {bisaHapus && confirmDeleteId !== item.id && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-500/30 text-xs text-red-400 hover:bg-red-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Hapus
                        </button>
                      )}
                    </div>
                    {confirmDeleteId === item.id && (
                      <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
                        {isLocalDesignVoice(item)
                          ? `Hapus preset desain "${item.name}" dari browser ini?`
                          : `Hapus suara clone "${item.name}" permanen dari akun ARKX Nxbot yang dipakai relay? Tindakan ini tidak bisa dibatalkan.`}
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            onClick={() => void hapusSuara(item)}
                            disabled={deletingId === item.id}
                            className="px-3 py-1.5 rounded-lg bg-red-500 text-white text-xs font-medium disabled:opacity-50"
                          >
                            {deletingId === item.id ? 'Menghapus…' : 'Ya, hapus'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-3 py-1.5 rounded-lg border border-border text-xs text-foreground"
                          >
                            Batal
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {libraryFiltered.length > libraryVisible.length && (
            <Button variant="outline" className="w-full mt-4" onClick={() => setLibraryLimit((n) => n + VOICE_LIBRARY_PAGE)}>
              Tampilkan {Math.min(VOICE_LIBRARY_PAGE, libraryFiltered.length - libraryVisible.length)} Lagi
            </Button>
          )}
          <Button className="w-full mt-3" onClick={() => { setLibraryOpen(false); setCloneOpen(true) }} disabled={!authToken}>
            <Mic className="h-4 w-4 mr-2" /> CLONE SUARA
          </Button>
        </div>
      ))}

      {/* ── Dialog Clone ── */}
      {cloneOpen && dialogShell('🧬 Clone Suara', () => !cloneLoading && setCloneOpen(false), (
        <div className="space-y-4">
          {cloneError && (
            <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-3 text-sm text-yellow-500">
              ⚠️ Clone suara sedang gangguan ({cloneError}). Natural TTS tetap normal dan bisa generate; saldo clone yang gagal sudah dikembalikan.
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            Upload sample suara <strong>5–20 detik, satu pembicara</strong>, tanpa musik dan minim noise
            (WAV/MP3/M4A/WEBM/OGG, maks 25 MB). Suara hasil clone langsung bisa dipakai di Voice Over.
            Biaya clone <strong>{formatRp(clonePrice)}</strong>{wallet?.unlimited.active ? ' — gratis dengan Paket Unlimited aktif' : ''}, gagal = saldo kembali.
            Batas ini yang divalidasi relay kami (API NexaVoice); halaman Nexabot menampilkan saran berbeda (maks 10 MB, 30 detik+).
          </p>
          <div>
            <Label className="mb-2 block">🎧 File Sample Audio</Label>
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-border bg-surface-secondary/50 p-4 hover:border-primary/50">
              <Upload className="h-6 w-6 text-primary shrink-0" />
              <span className="min-w-0 text-sm text-foreground truncate">
                {cloneFile
                  ? `${cloneFile.name}${cloneDuration ? ` · ${cloneDuration.toFixed(1)} detik` : ''}`
                  : 'Klik untuk pilih file audio…'}
              </span>
              <input
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg"
                className="hidden"
                onChange={(e) => void pilihCloneFile(e.target.files?.[0] || null)}
                disabled={cloneLoading}
              />
            </label>
            {cloneDuration > 0 && (cloneDuration < 5 || cloneDuration > 20) && (
              <div className="mt-1 text-[11px] text-red-400">Durasi {cloneDuration.toFixed(1)} detik — upstream meminta 5–20 detik.</div>
            )}
          </div>
          <div>
            <Label className="mb-2 block">🏷️ Nama Suara</Label>
            <input
              type="text"
              value={cloneName}
              onChange={(e) => setCloneName(e.target.value)}
              className={inputCls}
              placeholder="Contoh: Suara Brand Saya"
              maxLength={60}
              disabled={cloneLoading}
            />
          </div>
          <div>
            <Label className="mb-2 block">👤 Gender Suara</Label>
            <div className="grid grid-cols-2 gap-2">
              {([['female', 'Perempuan'], ['male', 'Laki-laki']] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setCloneGender(value)}
                  className={`py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                    cloneGender === value
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-surface-secondary text-muted-foreground border-border hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <Label className="mb-2 block">📝 Transkrip Sample <span className="text-muted-foreground font-normal">(opsional — kosong = ditranskrip otomatis)</span></Label>
            <textarea
              value={cloneRefText}
              onChange={(e) => setCloneRefText(e.target.value)}
              className={`${inputCls} h-20 resize-none`}
              placeholder="Tulis persis yang diucapkan di sample…"
              disabled={cloneLoading}
            />
            <div className="mt-1 text-[11px] text-muted-foreground">
              Bahasa sample mengikuti Bahasa Output saat ini: {voiceLanguageName(language)}.
              Clone lewat kunci server tersimpan di akun ARKX Nxbot server dan tampil di Voice Library.
            </div>
          </div>
          <Button onClick={runClone} disabled={cloneLoading || !cloneFile || !cloneName.trim()} className="w-full" size="lg">
            {cloneLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Mic className="h-4 w-4 mr-2" />}
            {cloneLoading ? 'Meng-clone suara…' : `🧬 Clone Suara · ${formatRp(clonePrice)}`}
          </Button>
        </div>
      ), 'max-w-xl')}

      {/* ── Dialog Design ── */}
      {designOpen && dialogShell('🎨 Design Suara', () => setDesignOpen(false), (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Desain suara adalah <strong>preset karakter vokal (instruct)</strong> yang disimpan di browser ini
            dan dipakai di atas suara dasar <strong>{selectedVoice.name}</strong> — bukan voice_id baru di upstream.
            Preset tersimpan muncul di Voice Library tab <strong>Desain</strong> dan bisa dipakai lagi kapan saja. Gratis.
          </p>
          <div>
            <Label className="mb-2 block">🏷️ Nama Desain</Label>
            <input
              type="text"
              value={designName}
              onChange={(e) => setDesignName(e.target.value)}
              className={inputCls}
              placeholder="Contoh: Narator Wanita Ceria"
              maxLength={60}
            />
          </div>
          <div>
            <Label className="mb-2 block">🎭 Karakter Vokal</Label>
            <div className="mb-2">{chipRow(designInstruct, setDesignInstruct)}</div>
            <textarea
              value={designInstruct}
              onChange={(e) => setDesignInstruct(e.target.value)}
              className={`${inputCls} h-24 resize-none`}
              placeholder="Contoh: female, young adult, high pitch, cheerful narrator"
            />
            <div className="mt-1 text-[11px] text-muted-foreground">
              Bahasa ({voiceLanguageName(language)}), efek ({effectPreset}), dan kecepatan ({speed.toFixed(2)}×) saat ini ikut tersimpan di preset.
            </div>
          </div>
          <Button onClick={simpanDesign} className="w-full" size="lg">
            <Wand2 className="h-4 w-4 mr-2" /> Simpan & Pakai Desain
          </Button>
        </div>
      ), 'max-w-xl')}
    </PageContent>
  )
}
