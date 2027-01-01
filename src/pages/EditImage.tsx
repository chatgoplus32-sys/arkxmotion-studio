import { useState, useRef, useEffect } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Select, Label, Textarea, EmptyState } from '@/components/ui'
import { MaintenanceBanner } from '@/components/ui/MaintenanceBanner'
import { Loader2, Upload, Trash2, Download, X, ImagePlus, ExternalLink, Search, Copy, ClipboardCheck } from 'lucide-react'
import { useProviderManager, PROVIDER_CONFIGS, SERVER_MANAGED_PROVIDERS } from '@/stores/providerManager'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { withTokenRotation } from '@/lib/tokenRotation'
import { submitRunningHubImageEdit, pollRunningHubTask } from '@/lib/runninghub'
import { useRunninghubPricing, rhModelPrice } from '@/lib/runninghubPricing'
import { buildSeaviPayload, generateSeaviImage, fetchSeaviBalance, getSeaviSpec } from '@/lib/seavi'
import { useProviderPricing } from '@/lib/effectivePricing'
import { FREEBEAT_IMAGE_MODELS, buildFreebeatImageItem, createFreebeatImageBatch, pollFreebeatBatch, getFreebeatModel } from '@/lib/freebeat'
import { chargeSeaviWallet, refundSeaviWallet, fetchSeaviWallet } from '@/lib/seaviWallet'
import { fetchNexabotWallet, chargeNexabotWallet, refundNexabotWallet, nexabotRemainingLabel, premiumCreditStatusLabel, nexavidsPackageStatusLabel, nexabotFreeForModel, nexabotPreferServerKey, NEXABOT_PRICE_FALLBACK, type NexabotWallet } from '@/lib/nexabotWallet'
import { fetchKieWallet, chargeKieWallet, refundKieWallet, kiePreferServerKey, type KieWallet } from '@/lib/kieWallet'
import { KIE_IMAGE_MODELS, KIE_IMAGE_ASPECTS, KIE_IMAGE_QUALITIES, KIE_IMAGE_FORMATS, augmentKieImageEditPrompt, buildKieImagePayload, kieImageModelCharge, uploadKieImageReference, submitKieImageTask, pollKieImageTask } from '@/lib/kieImage'
import { formatRp } from '@/lib/payment'
import {
  buildUniverseAiPayload, getUniverseAiParsed, submitUniverseAiGeneration, pollUniverseAiStatus,
  UniverseAiJobFailed, UniverseAiSubmitError, formatUniverseAiRupiah, universeAiCatalogEntriesByKind, universeAiComboPrice,
} from '@/lib/universeai'
import { fetchUniverseAiWallet, chargeUniverseAiWallet, refundUniverseAiWallet, type UniverseAiWallet } from '@/lib/universeaiWallet'
import { normalizeMullerModels, mullerKategori, mullerTersedia, mullerModeMeta, mullerModelMeta, mullerHargaMulai, mullerVariantPrice, mullerEstimate, mullerTaskId, mullerModels, mullerCreateTask, pollMullerTask, mullerDeduct, mullerRefund, mullerWallet, type MullerModel } from '@/lib/muller'
import { normalizeImage } from '@/lib/roboneo'
import { addBgLog, getLogs, addResult, removeResult, persistResultToR2, clearLogs as clearBgLogs, startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks'
import { startBackgroundPolling } from '@/lib/backgroundPolling'
import { loadVideoBlob } from '@/lib/videoStorage'
import { ARKXVIDS_MEDIA_LIMITS, ARKXVIDS_PROMPT_MAX, ARKXVIDS_RATIOS, arkxvidsPayloadError } from '@/lib/arkxvids'

type EditProvider = 'riverside' | 'nexabot' | 'runninghub' | 'seavi' | 'freebeat' | 'kie' | 'universeai' | 'muller'

const SEAVI_IMAGE_UI_MODELS = [
  { value: 'sv:gpt_image_2_server15', label: 'GPT Image 2 · S15 (ARKX SV labs)', cr: 1, apiModel: 'gpt_image_2_server15' },
  { value: 'sv:nano_banana_2_lite_server15', label: 'Nano Banana 2 Lite · S15 (ARKX SV labs)', cr: 1, apiModel: 'nano_banana_2_lite_server15' },
  { value: 'sv:nano_banana_2_server15', label: 'Nano Banana 2 · S15 (ARKX SV labs)', cr: 1, apiModel: 'nano_banana_2_server15' },
  { value: 'sv:nano_banana_pro_server15', label: 'Nano Banana Pro · S15 (ARKX SV labs)', cr: 1, apiModel: 'nano_banana_pro_server15' },
  { value: 'sv:seedream_4_server15', label: 'Seedream 4 · S15 (ARKX SV labs)', cr: 1, apiModel: 'seedream_4_server15' },
  { value: 'sv:seedream_4_5_server15', label: 'Seedream 4.5 · S15 (ARKX SV labs)', cr: 1, apiModel: 'seedream_4_5_server15' },
  { value: 'sv:seavi_image_server15', label: 'ARKX SV labs Image · S15 (1-2 ref)', cr: 1, apiModel: 'seavi_image_server15' },
]

const PROVIDER_OPTIONS: Array<{ value: EditProvider; label: string; icon: string }> = [
  { value: 'nexabot', label: 'ARKX Nxbot (GPT Image)', icon: '🔮' },
  // Opsi RunningHub disembunyikan sementara: provider KOID.
  { value: 'seavi', label: 'ARKX SV labs', icon: '🌌' },
  // Kie AI: kunci member (Providers) atau kunci server lewat saldo Kie AI
  // (wallet /api/kie-wallet) — bukan SERVER_MANAGED_PROVIDERS murni, tapi
  // tetap tampil di sini karena alur server-key-nya sudah ada.
  { value: 'kie', label: 'Kie AI (Seedream 5.0)', icon: '✨' },
  { value: 'universeai', label: 'ARKX Studio', icon: '🌌' },
  { value: 'muller', label: 'ARKX Muller', icon: '🎬' },
].filter(o => ([...SERVER_MANAGED_PROVIDERS, 'kie'] as readonly string[]).includes(o.value)) as Array<{ value: EditProvider; label: string; icon: string }>

interface ImageModelOption {
  value: string
  label: string
  cr: number
  apiModel: string
  /** Id model upstream untuk endpoint yang menerima parameter `model`. */
  upstreamModel?: string
}

const RIVERSIDE_IMAGE_MODELS: ImageModelOption[] = [
  { value: 'rs-img:gpt-image-2', label: 'GPT Image 2', cr: 8, apiModel: 'gpt-image-2' },
  { value: 'rs-img:flux-2-pro', label: 'FLUX 2 Pro', cr: 8, apiModel: 'flux-2-pro' },
  { value: 'rs-img:seedream-4.5', label: 'Seedream 4.5', cr: 10, apiModel: 'seedream-4.5' },
  { value: 'rs-img:nano-banana-2', label: 'Nano Banana 2', cr: 6, apiModel: 'nano-banana-2' },
  { value: 'rs-img:ideogram-4', label: 'Ideogram 4', cr: 8, apiModel: 'ideogram-4' },
  { value: 'rs-img:recraft-v3', label: 'Recraft V3', cr: 8, apiModel: 'recraft-v3' },
]

// Katalog image nexabot.id (16 Nov 2026, sinkron /api/v1/image — semua 0,1 kredit).
const NB_NANO_MODELS: string[] = ['nano_banana_2', 'nano_banana_2_lite', 'nano_banana_pro', 'nano_banana', 'nano_banana_pro_2_1']
/** Enum aspect resmi POST /api/v1/image untuk Nano Banana Pro 2.1 (dokumen resmi Des 2026). */
const NB_ASPECTS_PRO21 = ['auto', '1:1', '16:9', '9:16', '4:5', '5:4', '3:2', '2:3']
const NB_NANO_NANO2: string[] = ['nano_banana_2']
const NB_ASPECTS_STANDARD = ['auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16']
const NB_ASPECTS_NANO2 = [...NB_ASPECTS_STANDARD, '4:1', '1:4', '8:1', '1:8']
const NB_IMAGE_SIZES = [
  { v: 'landscape_4_3', label: 'Landscape 4:3' },
  { v: 'landscape_16_9', label: 'Landscape 16:9' },
  { v: 'square_hd', label: 'Square HD' },
  { v: 'square', label: 'Square 1:1' },
  // Upstream `image_size` memakai label orientasi: portrait_4_3 = 3:4 dan
  // portrait_16_9 = 9:16. Ditampilkan sebagai rasio supaya tidak rancu.
  { v: 'portrait_4_3', label: 'Portrait 3:4' },
  { v: 'portrait_16_9', label: 'Portrait 9:16' },
  { v: 'auto', label: 'Auto' },
]
const NEXABOT_IMAGE_MODELS: ImageModelOption[] = [
  { value: 'nb:nano_banana_2', label: 'Nano Banana 2 (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'nano_banana_2' },
  { value: 'nb:nano_banana_2_lite', label: 'Nano Banana 2 Lite (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'nano_banana_2_lite' },
  { value: 'nb:nano_banana_pro', label: 'Nano Banana Pro (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'nano_banana_pro' },
  // Nano Banana Pro 2.1: mesin resmi POST /api/v1/image (dokumen resmi Des
  // 2026) — edit ber-referensi kuncinya model ini.
  { value: 'nb:nano_banana_pro_2_1', label: 'Nano Banana Pro 2.1 (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'nano_banana_pro_2_1' },
  { value: 'nb:nano_banana', label: 'Nano Banana (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'nano_banana' },
  { value: 'nb:gpt_image_2', label: 'GPT Image 2 (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'gpt_image_2' },
  { value: 'nb:gpt_image_2_5_flare', label: 'GPT Image 2.5 Flare — Teks + Edit Gambar (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'gpt_image_2_5_flare' },
  { value: 'nb:gpt_image_2_5_sunburst', label: 'GPT Image 2.5 Sunburst — Teks + Edit Gambar (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'gpt_image_2_5_sunburst' },
  // Id model MAI milik nexabot.id memakai bentuk mai_image_25/26 tanpa
  // underscore di versi minornya (mai_image_25_pro, bukan mai_image_2_5_pro).
  // Bentuk lama membuat upstream menjawab 404 (ditemukan 15 Nov 2026 dengan
  // membandingkan bundle /image-generator nexabot.id).
  { value: 'nb:mai_image_2_6_flash', label: 'MAI Image 2.6 Flash (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'mai_image_26_flash' },
  { value: 'nb:mai_image_2_6', label: 'MAI Image 2.6 (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'mai_image_26' },
  { value: 'nb:mai_image_2_5', label: 'MAI Image 2.5 (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'mai_image_25' },
  { value: 'nb:mai_image_2_5_pro', label: 'MAI Image 2.5 Pro (ARKX Nxbot)', cr: 0.1, apiModel: 'gpt-image', upstreamModel: 'mai_image_25_pro' },
  // Jalur lama mode `img` tetap ada supaya tidak menghilangkan pilihan pengguna.
  { value: 'nb:img', label: '✨ GPT Image (ARKX Nxbot)', cr: 0.1, apiModel: 'img' },
  // ARKXVids 2.0 mode img (POST /api/v1/premium): tarif member 0,5 Premium
  // Credit/gambar = Rp500 (shared/pricing.ts nexavids_img), khusus API key.
  { value: 'nb:nexavids_img', label: 'ARKXVids 2.0 Image — Premium (ARKX Nxbot)', cr: 0.5, apiModel: 'nexavids_img', upstreamModel: 'nexavids_2_0' },
]

const RUNNINGHUB_IMAGE_MODELS = [
  { value: 'rh:kontext-edit', label: 'FLUX Kontext Edit', cr: 0, apiModel: 'kontext-edit' },
]

// Kie AI — Seedream 5.0 image-to-image. `cr` = tarif Rupiah default wallet
// Kie (Rp 1.500/generate, bisa diubah admin); harga upstream Kie per task
// mulai 0,5 kredit/gambar (Pro, kie.ai/pricing) — keputusan harga final
// masih terbuka, lihat deskripsi PR. `apiModel` = slug model Kie persis.
const KIE_IMAGE_UI_MODELS: ImageModelOption[] = KIE_IMAGE_MODELS.map((m) => ({
  value: m.key,
  label: m.label,
  cr: 1500,
  apiModel: m.model,
}))

// Freebeat: seluruh katalog live (31 model) — kredit dipotong langsung di
// akun freebeat upstream (user paste API key sendiri), tanpa wallet lokal.
// ARKX Studio (UniverseAI): katalog image live dari shared/universeaiSpec —
// harga per combo dihitung dari resolusi terpilih di handler.
const UNIVERSEAI_IMAGE_UI_MODELS: ImageModelOption[] = universeAiCatalogEntriesByKind('image').map((e) => ({
  value: e.value,
  label: `${e.name} (ARKX Studio)`,
  cr: e.minPrice,
  apiModel: e.apiModel,
}))

const FREEBEAT_UI_MODELS = FREEBEAT_IMAGE_MODELS.map((m) => ({
  value: `fb:${m.id}`,
  label: m.label,
  cr: 0,
  apiModel: m.id,
}))

const ALL_MODELS: Record<EditProvider, ImageModelOption[]> = {
  riverside: RIVERSIDE_IMAGE_MODELS,
  nexabot: NEXABOT_IMAGE_MODELS,
  runninghub: RUNNINGHUB_IMAGE_MODELS,
  seavi: SEAVI_IMAGE_UI_MODELS,
  freebeat: FREEBEAT_UI_MODELS,
  kie: KIE_IMAGE_UI_MODELS,
  universeai: UNIVERSEAI_IMAGE_UI_MODELS,
  // ARKX Muller: katalog dinamis dari GET /models (kategori gambar) — lihat mullerCatalog.
  muller: [],
}

const PROVIDER_LABEL: Record<EditProvider, string> = {
  nexabot: 'ARKX Nxbot (GPT Image)',
  riverside: 'Riverside',
  runninghub: 'RunningHub (Kontext)',
  seavi: 'ARKX SV labs',
  freebeat: 'Freebeat AI',
  kie: 'Kie AI (Seedream 5.0)',
  universeai: 'ARKX Studio',
  muller: 'ARKX Muller',
}

const RIVERSIDE_PLAYGROUND_URL = 'https://riverside.com/dashboard/studios/surahs-studio-2hkky/playground?mode=image'

interface GalleryItem {
  id: string
  url: string
  prompt: string
  provider: string
  model: string
  createdAt: string
}

const GALLERY_KEY = 'arkxmotion.editimage.gallery'

/** URL yang boleh disimpan — blob: sah karena byte-nya ada di IndexedDB. */
function persistableUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://') || url.startsWith('/') || url.startsWith('blob:')
}

function loadGallery(): GalleryItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(GALLERY_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    const valid = raw.filter((g: any) => g && typeof g.url === 'string' && persistableUrl(g.url))
    if (valid.length !== raw.length) {
      try { localStorage.setItem(GALLERY_KEY, JSON.stringify(valid.slice(0, 200))) } catch {}
    }
    // Item blob: tetap tinggal di storage — URL-nya mati setelah reload, jadi
    // jangan dirender dulu; dipulihkan dari IndexedDB oleh efek restore di bawah.
    return valid.filter((g: any) => !g.url.startsWith('blob:'))
  } catch { return [] }
}
function saveGallery(items: GalleryItem[]) {
  const persistable = items.filter((g) => g && typeof g.url === 'string' && persistableUrl(g.url))
  localStorage.setItem(GALLERY_KEY, JSON.stringify(persistable.slice(0, 200)))
}

export default function EditImagePage() {
  const addToast = useToastStore((s) => s.addToast)
  const { keys, fetchMaintenance } = useProviderManager()
  const { token: authToken, user } = useAuthStore()
  // Harga efektif RunningHub dari System Settings (admin).
  const rhPricing = useRunninghubPricing()
  // Token wallet ARKX SV labs (1 token = Rp 1.700). Null = belum dimuat / tamu.
  const [seaviTokens, setSeaviTokens] = useState<number | null>(null)
  // Wallet ARKX Nxbot (Rp 150/generate). Null = belum dimuat / tamu.
  const [nbWallet, setNbWallet] = useState<NexabotWallet | null>(null)
  // usage_id pemotongan yang masih bisa di-refund kalau generate gagal.
  const nbChargeRef = useRef<number | null>(null)
  // Generate ini ditanggung paket (Unlimited/Booster) → kredensial server.
  const nbCoveredRef = useRef(false)
  // Wallet Kie AI (default Rp 1.500/generate, harga admin). Null = belum dimuat / tamu.
  const [kieWallet, setKieWallet] = useState<KieWallet | null>(null)
  // usage_id pemotongan Kie yang masih bisa di-refund kalau generate gagal.
  const kieChargeRef = useRef<number | null>(null)
  // Wallet ARKX Studio (UniverseAI): harga per combo dari katalog live.
  const [universeAiWallet, setUniverseAiWallet] = useState<UniverseAiWallet | null>(null)
  const universeAiChargeRef = useRef<{ batchId: string; usageId: number | null } | null>(null)
  const [uaAspect, setUaAspect] = useState('')
  const [uaResolution, setUaResolution] = useState('')
  // ARKX Muller (server-managed): katalog gambar live + wallet Rupiah.
  const [mullerCatalog, setMullerCatalog] = useState<MullerModel[]>([])
  const [mullerSaldo, setMullerSaldo] = useState<{ balance: number; server_key?: { available: boolean; reason?: string } } | null>(null)
  const mullerChargeRef = useRef<number | null>(null)
  const [muAspect, setMuAspect] = useState('')
  const [muResolution, setMuResolution] = useState('')

  const [provider, setProvider] = useState<EditProvider>('nexabot')
  const [imgUrl, setImgUrl] = useState<string | null>(null)
  const [imgFile, setImgFile] = useState<File | null>(null)
  // ARKX SV labs: rasio per model (string '9:16' dst), '' = default model.
  const [seaviAspect, setSeaviAspect] = useState('')
  // Freebeat: rasio via parameter `size` — hanya untuk model yang menerimanya.
  const [freebeatAspect, setFreebeatAspect] = useState('')
  const [refFiles, setRefFiles] = useState<File[]>([])
  const [refUrls, setRefUrls] = useState<string[]>([])
  const refPickerRef = useRef<HTMLInputElement | null>(null)
  const [model, setModel] = useState(NEXABOT_IMAGE_MODELS[0].value)
  // Parameter per keluarga model ARKX Nxbot (dokumentasi /api/v1/image):
  // nano_banana_* → aspect (+ resolution untuk 2/pro); gpt_image_* & mai_image_*
  // → image_size.
  const [nbAspect, setNbAspect] = useState<string>('auto')
  const [nbResolution, setNbResolution] = useState<string>('1K')
  const [nbImageSize, setNbImageSize] = useState<string>('landscape_4_3')
  const handleModelChange = (v: string) => {
    setModel(v)
    setSeaviAspect('')
    setFreebeatAspect('')
    setUaAspect('')
    setUaResolution('')
    setMuAspect('')
    setMuResolution('')
    const nm = NEXABOT_IMAGE_MODELS.find((m) => m.value === v)
    const up = nm?.upstreamModel || ''
    setNbAspect(up === 'nano_banana_2' || up === 'nano_banana_pro_2_1' ? 'auto' : '1:1')
    setNbResolution('1K')
    setNbImageSize('landscape_4_3')
  }
  const [prompt, setPrompt] = useState('')
  const [generating, setGenerating] = useState(false)
  const [logs, setLogs] = useState<Array<{ time: string; msg: string; level: string }>>(() => getLogs())
  const [gallery, setGallery] = useState<GalleryItem[]>(() => loadGallery())
  const [gallerySearch, setGallerySearch] = useState('')
  const [logCopied, setLogCopied] = useState(false)
  const filePickerRef = useRef<HTMLInputElement | null>(null)

  const editModels: ImageModelOption[] = provider === 'muller'
    ? mullerCatalog.map((m) => ({ value: m.id, label: m.name || m.id, cr: mullerHargaMulai(m), apiModel: m.id, estimate: mullerEstimate(m) } as any))
    : provider === 'universeai'
      ? universeAiCatalogEntriesByKind('image').map((e) => ({ value: e.value, label: `${e.name} (ARKX Studio)`, cr: e.minPrice, apiModel: e.apiModel }))
      : ALL_MODELS[provider]
  const currentModel = editModels.find((m) => m.value === model) || editModels[0]
  // Semua model ARKX Nxbot kecuali jalur lama `nb:img` memakai endpoint premium
  // `/api/v1/image` (sinkron, dokumentasi publik). Keluarga model menentukan
  // parameter yang dikirim: nano_banana_* (aspect/resolution) vs gpt/mai (image_size).
  const isGpt25 = provider === 'nexabot' && model !== 'nb:img'
  const nbUpstream = currentModel?.upstreamModel || ''
  // ARKXVids 2.0 mode Generate Image: referensi s.d. 10 (live options
  // max_images_by_mode.img=10; model gambar lain
  // tetap 10), 8 rasio Premium Generator, prompt maks 12.000.
  const isArkxvidsImg = provider === 'nexabot' && nbUpstream === 'nexavids_2_0'
  const refMax = 10
  const nbIsNano = isGpt25 && NB_NANO_MODELS.includes(nbUpstream)
  const nbHasResolution = nbIsNano && (nbUpstream === 'nano_banana_2' || nbUpstream === 'nano_banana_pro')
  const nbAspectOptions = NB_NANO_NANO2.includes(nbUpstream) ? NB_ASPECTS_NANO2 : nbUpstream === 'nano_banana_pro_2_1' ? NB_ASPECTS_PRO21 : NB_ASPECTS_STANDARD
  const isSeavi = provider === 'seavi'
  const isKie = provider === 'kie'
  const isUniverseAi = provider === 'universeai'
  const isMuller = provider === 'muller'
  const mullerObj = isMuller ? mullerCatalog.find((m) => m.id === model) || null : null
  const mullerMeta = mullerObj ? mullerModelMeta(mullerObj) : null
  const mullerMode0 = mullerObj ? mullerModeMeta(mullerObj) : null
  const mullerPromptRequired = mullerMode0?.prompt === 'required'
  const mullerServerReady = !!mullerSaldo?.server_key?.available
  const uaParsed = isUniverseAi && currentModel ? getUniverseAiParsed(currentModel.value) : null
  const uaCombos = uaParsed?.spec.prices.filter((c) => c.mode === uaParsed.mode.value) ?? []
  const uaCombo = uaCombos.find((c) => c.resolution === (uaResolution || uaParsed?.spec.defaults.resolution)) ?? uaCombos[0]
  const uaPriceNow = (uaParsed && uaCombo ? universeAiComboPrice(uaParsed.apiModel, uaParsed.modeValue, uaCombo.duration, uaCombo.resolution) : null) ?? currentModel?.cr ?? 0
  // Parameter Seedream 5.0 image-to-image (docs.kie.ai): rasio, kualitas
  // (basic = 2K, high = Ultra), format output.
  const [kieAspect, setKieAspect] = useState<string>('1:1')
  const [kieQuality, setKieQuality] = useState<string>('basic')
  const [kieFormat, setKieFormat] = useState<string>('png')
  useProviderPricing() // refetch cache effective pricing; getSeaviSpec membaca override admin
  const seaviSpec = isSeavi && currentModel ? getSeaviSpec((currentModel as any).apiModel || '') : undefined
  const seaviAspects = seaviSpec?.aspects || []
  const isFreebeat = provider === 'freebeat'
  const freebeatSpec = isFreebeat && currentModel ? getFreebeatModel((currentModel as any).apiModel) : undefined
  const freebeatAspects = freebeatSpec?.aspects || []
  // Rasio tampil untuk model yang menerimanya (ARKX SV labs / Freebeat).
  const aspectOptions = isMuller ? (mullerMeta?.aspects ?? []) : isSeavi ? seaviAspects : isUniverseAi ? (uaParsed?.spec.aspects ?? []) : freebeatAspects
  const aspectValue = isMuller ? muAspect : isSeavi ? seaviAspect : isUniverseAi ? uaAspect : freebeatAspect
  const setAspectValue = (v: string) => { if (isMuller) setMuAspect(v); else if (isSeavi) setSeaviAspect(v); else if (isUniverseAi) setUaAspect(v); else setFreebeatAspect(v) }
  const providerKeyCount = keys[provider]?.length || 0
  const hasActiveKey = keys[provider]?.some((k) => k.status !== 'invalid' && k.status !== 'expired') || false
  // Kunci ARKX Nxbot milik server: member yang punya saldo/Unlimited/Booster boleh
  // generate tanpa API key pribadi. Kelayakannya dihitung relay lewat /balance.
  const nexabotServerReady = !!nbWallet?.server_key?.available
  // Kunci Kie AI milik server: member yang sudah top up saldo Kie boleh
  // generate tanpa API key pribadi. Kelayakannya dihitung relay lewat /balance.
  const kieServerReady = !!kieWallet?.server_key?.available
  const universeAiServerReady = !!universeAiWallet?.server_key?.available
  // Jalur server dipakai hanya bila member tidak membawa API key Kie sendiri.
  const kieUseServer = kieWallet ? kiePreferServerKey(kieWallet, hasActiveKey) : false
  // Tarif (Rp) model Kie yang dipilih — harga per model dari wallet (override
  // admin System Settings sudah diterapkan), fallback tarif default.
  const kieChargeNow = kieImageModelCharge(kieWallet, currentModel?.apiModel || '')
  const nbFreeForCurrentModel = provider === 'nexabot' && nexabotFreeForModel(nbWallet, currentModel?.apiModel)

  const addLog = (msg: string, level: 'debug' | 'info' | 'warn' | 'error' | 'success' = 'info') => {
    addBgLog(msg, level, provider)
    setLogs(getLogs())
  }

  useEffect(() => {
    fetchMaintenance()
  }, [fetchMaintenance])

  useEffect(() => {
    if (provider !== 'seavi' || !authToken) { if (provider !== 'seavi') setSeaviTokens(null); return }
    fetchSeaviWallet(authToken).then((w) => { if (w) setSeaviTokens(w.tokens) }).catch(() => {})
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'nexabot' || !authToken) { if (provider !== 'nexabot') setNbWallet(null); return }
    const muat = () => fetchNexabotWallet(authToken).then((w) => { if (w) setNbWallet(w) }).catch(() => {})
    muat()
    // Baru beli Premium Credit / paket NexaVids di tab lain → status
    // langsung segar saat kembali ke halaman ini.
    const segarkan = () => { if (document.visibilityState === 'visible') muat() }
    window.addEventListener('focus', segarkan)
    document.addEventListener('visibilitychange', segarkan)
    return () => {
      window.removeEventListener('focus', segarkan)
      document.removeEventListener('visibilitychange', segarkan)
    }
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'kie' || !authToken) { if (provider !== 'kie') setKieWallet(null); return }
    fetchKieWallet(authToken).then((w) => { if (w) setKieWallet(w) }).catch(() => {})
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'universeai' || !authToken) { if (provider !== 'universeai') setUniverseAiWallet(null); return }
    fetchUniverseAiWallet(authToken).then((w) => { if (w) setUniverseAiWallet(w) }).catch(() => {})
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'muller' || !authToken) { if (provider !== 'muller') setMullerSaldo(null); return }
    mullerWallet(authToken).then((w) => setMullerSaldo(w)).catch(() => {})
    mullerModels('').then((d) => {
      const list = normalizeMullerModels(d).filter((m) => mullerTersedia(m) && ['gambar', 'upscale-foto', 'face-swap'].includes(mullerKategori(m)))
      setMullerCatalog(list)
      setModel((prev) => (list.some((m) => m.id === prev) ? prev : list[0]?.id || prev))
    }).catch(() => {})
  }, [provider, authToken])

  useEffect(() => {
    startBackgroundPolling()
    const sync = () => setLogs(getLogs())
    window.addEventListener('arkxmotion-tasks-changed', sync)
    return () => window.removeEventListener('arkxmotion-tasks-changed', sync)
  }, [])

  // Pulihkan item galeri blob: dari IndexedDB — byte-nya disimpan addResult()
  // dengan id yang sama; URL blob: di storage hanya penanda yang mati tiap
  // reload. Yang bytenya sudah tak ada dibuang agar tak jadi gambar rusak.
  useEffect(() => {
    let batal = false
    ;(async () => {
      try {
        const raw = JSON.parse(localStorage.getItem(GALLERY_KEY) || '[]')
        if (!Array.isArray(raw)) return
        const hidup: GalleryItem[] = []
        const matiIdx: number[] = []
        for (let i = 0; i < raw.length; i++) {
          const g = raw[i]
          if (!g || typeof g.url !== 'string' || !g.url.startsWith('blob:')) continue
          if (typeof g.id !== 'string') { matiIdx.push(i); continue }
          try {
            const blob = await loadVideoBlob(g.id)
            if (blob) hidup.push({ ...g, url: URL.createObjectURL(blob) })
            else matiIdx.push(i)
          } catch { matiIdx.push(i) }
        }
        if (batal) return
        if (matiIdx.length) {
          try {
            const sisa = raw.filter((_: any, i: number) => !matiIdx.includes(i))
            localStorage.setItem(GALLERY_KEY, JSON.stringify(sisa.slice(0, 200)))
          } catch {}
        }
        if (!hidup.length) return
        setGallery((prev) => {
          const prevById = new Map(prev.map((p) => [p.id, p]))
          const hidupById = new Map(hidup.map((h) => [h.id, h]))
          const hasil: GalleryItem[] = []
          const terpakai = new Set<string>()
          // Susun sesuai urutan storage; item blob pakai versi yang baru hidup.
          for (const g of raw) {
            if (!g || typeof g.id !== 'string' || terpakai.has(g.id)) continue
            if (typeof g.url === 'string' && g.url.startsWith('blob:')) {
              const r = hidupById.get(g.id)
              if (r) { hasil.push(r); terpakai.add(g.id) }
            } else {
              const p = prevById.get(g.id)
              if (p) { hasil.push(p); terpakai.add(g.id) }
            }
          }
          // Item yang lahir selama pemulihan berjalan (belum ada di snapshot).
          for (const p of prev) if (!terpakai.has(p.id)) hasil.unshift(p)
          return hasil
        })
      } catch { /* biarkan galeri tampil tanpa item pulihan */ }
    })()
    return () => { batal = true }
  }, [])

  const handleFileChange = (files: FileList | null) => {
    const file = files?.[0]
    if (file) {
      setImgUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
        return URL.createObjectURL(file)
      })
      setImgFile(file)
    }
  }

  const addRefFiles = (files: FileList | null) => {
    if (!files?.length) return
    const incoming = Array.from(files).slice(0, Math.max(0, refMax - refFiles.length))
    if (!incoming.length) return
    setRefFiles((prev) => [...prev, ...incoming])
    setRefUrls((prev) => [...prev, ...incoming.map((f) => URL.createObjectURL(f))])
  }

  const removeRef = (index: number) => {
    setRefUrls((prev) => {
      if (prev[index]) URL.revokeObjectURL(prev[index])
      return prev.filter((_, i) => i !== index)
    })
    setRefFiles((prev) => prev.filter((_, i) => i !== index))
  }

  // Freebeat: text-to-image boleh tanpa gambar; model edit-only (Qwen Edit)
  // tetap wajib upload gambar input.
  const freebeatNeedsImage = isFreebeat && !!freebeatSpec?.editOnly
  const canGenerate = ((provider === 'nexabot' || provider === 'universeai' || (isMuller && (mullerMode0?.images.min ?? 0) === 0) || (isFreebeat && !freebeatNeedsImage) || !!imgFile) && !generating && (!!prompt.trim() || (isMuller && !mullerPromptRequired)) && (hasActiveKey || (provider === 'nexabot' && nexabotServerReady) || (provider === 'kie' && kieServerReady) || (provider === 'universeai' && universeAiServerReady) || (isMuller && mullerServerReady)))

  /**
   * Kredensial untuk satu job ARKX Nxbot. Generate yang ditanggung paket memakai
   * kunci server — API key pribadi yang kosong tidak boleh menggagalkannya.
   * Di luar itu kunci/cookie pribadi dipakai bila ada; kalau tidak, relay
   * menyuntikkan kunci milik server. `ticket` (usage_id dari /deduct) selalu
   * ikut — relay menolaknya hanya di jalur kunci server, dan tiket itulah yang
   * mengikat satu potongan saldo ke satu job.
   */
  const buildNexabotAuth = async (): Promise<any> => {
    const mod = await import('@/lib/nexabot')
    const apiKey = mod.getNexabotApiKey()
    const cookies = mod.getNexabotCookies()
    const ticket = nbChargeRef.current
    // server_key dari state bisa basi (paket di-approve admin saat halaman sudah
    // terbuka) — baca ulang sebelum memutuskan, supaya generate yang ditanggung
    // paket tidak jatuh ke API key pribadi yang kosong (402 upstream).
    let serverReady = nexabotServerReady
    if (authToken) {
      const fresh = await fetchNexabotWallet(authToken).catch(() => null)
      if (fresh) {
        setNbWallet(fresh)
        serverReady = !!fresh.server_key?.available
      }
    }
    if (nexabotPreferServerKey({
      hasOwnKey: !!(apiKey || cookies),
      serverReady,
      coveredByPackage: nbCoveredRef.current,
      isAdmin: user?.role === 'admin',
    })) return { master: true, ticket }
    if (apiKey || cookies) return { apiKey, cookies, ticket }
    throw new Error('ARKX Nxbot: tidak ada API key aktif dan kunci server belum tersedia — tambahkan API key di halaman Providers atau top up / ambil Premium Booster dulu.')
  }

  const handleGenerate = async () => {
    if (isArkxvidsImg && prompt.trim().length > ARKXVIDS_PROMPT_MAX) {
      addToast(`Prompt ${prompt.trim().length.toLocaleString('id-ID')} karakter — maksimal 12.000 karakter untuk ARKXVids 2.0.`, 'error')
      return
    }
    if (isArkxvidsImg && refFiles.length > 10) {
      addToast(`ARKXVids 2.0 menerima maks 10 gambar referensi (sekarang ${refFiles.length}).`, 'error')
      return
    }
    if (!prompt.trim() && !(isMuller && !mullerPromptRequired)) {
      addToast('Prompt harus diisi', 'error')
      return
    }
    if (!hasActiveKey && !(provider === 'nexabot' && nexabotServerReady) && !(provider === 'kie' && kieServerReady) && !(provider === 'universeai' && universeAiServerReady) && !(isMuller && mullerServerReady)) {
      addToast(`Tidak ada API key aktif untuk ${PROVIDER_CONFIGS[provider]?.name || provider}`, 'error')
      return
    }
    // ARKX Nxbot: saldo dipotong di muka (server yang memutuskan gratis/tidak).
    // Cek awal hanya jalan kalau wallet sudah dimuat — wallet null berarti
    // masih muat, bukan saldo kosong, dan /deduct yang tetap jadi penentu.
    if (provider === 'nexabot' && user?.role !== 'admin' && nbWallet && !nbFreeForCurrentModel
      && !(String(currentModel?.apiModel || '').startsWith('nexavids_') && (nbWallet.premium_credits ?? 0) >= 0.5)
      && (nbWallet.balance < (nbWallet.price ?? NEXABOT_PRICE_FALLBACK))) {
      addToast(`Saldo ARKX Nxbot tidak cukup (${formatRp(nbWallet.balance)}). Top up saldo atau Premium Credit ARKXVids di halaman Top Up ARKX Nxbot.`, 'error')
      return
    }
    // Kie AI: saldo dipotong di muka (server yang memutuskan harga).
    if (provider === 'kie' && user?.role !== 'admin' && kieWallet && kieUseServer && (kieWallet.balance < kieChargeNow)) {
      addToast(`Saldo Kie AI tidak cukup (${formatRp(kieWallet.balance)}). Top up di halaman Top Up Kie AI.`, 'error')
      return
    }
    // ARKX Studio: saldo dipotong per combo di handler (harga live provider).
    if (provider === 'universeai' && user?.role !== 'admin' && universeAiWallet && (universeAiWallet.balance < uaPriceNow)) {
      addToast(`Saldo ARKX Studio tidak cukup (${formatRp(universeAiWallet.balance)}). Top up di halaman Top Up ARKX Studio.`, 'error')
      return
    }

    setGenerating(true)
    setLogs([])
    clearBgLogs()
    const trackId = startGenerationTask({
      page: 'edit-image',
      model: currentModel.label,
      prompt: prompt.trim().slice(0, 500),
      provider,
    })
    addLog(`🚀 Mulai generate gambar`, 'info')
    addLog(`   Provider: ${PROVIDER_LABEL[provider]}`, 'debug')
    addLog(`   Model: ${currentModel.label}`, 'debug')
    addLog(`   Mode: ${isSeavi ? (refFiles.length ? `Edit + ${refFiles.length} referensi` : 'Text to Image') : provider === 'nexabot' ? (refFiles.length ? `Edit + ${refFiles.length} referensi` : 'Text to Image') : isFreebeat ? (imgFile ? 'Edit Gambar' : 'Text to Image') : (imgFile ? 'Edit Gambar + Prompt' : 'Text to Image')}`, 'debug')
    addLog(`   Prompt: "${prompt.trim().slice(0, 80)}${prompt.trim().length > 80 ? '...' : ''}"`, 'debug')

    try {
      if (provider === 'nexabot') {
        // Billing user: 1 gambar = Rp 150 (Rp 0 selama Unlimited/Booster aktif,
        // ditegakkan server). Admin bebas. `usage_id` disimpan untuk refund dan
        // dikirim sebagai tiket payment ke relay.
        if (authToken && user?.role !== 'admin') {
          const charge = await chargeNexabotWallet(authToken, currentModel?.apiModel || 'gpt-image')
          nbChargeRef.current = charge.usageId
          nbCoveredRef.current = charge.unlimited
          setNbWallet((w) => (w ? { ...w, balance: charge.balance, premium_credits: charge.premiumCredits } : w))
          addLog(charge.premiumDeducted > 0
            ? `💎 Premium Credit ARKXVids terpotong 0,5 ✓ sisa ${charge.premiumCredits} kredit`
            : charge.unlimited
              ? `🎟️ ${isArkxvidsImg && nbWallet?.nexavids_unlimited?.active ? 'Unlimited Premium NexaVids 2.0' : nbWallet?.unlimited?.active ? 'Paket Unlimited' : 'Premium Booster'} aktif — gambar ini gratis`
              : `💰 Saldo ARKX Nxbot terpotong ${formatRp(charge.deducted)} ✓ sisa ${formatRp(charge.balance)}`, 'success')
        } else if (user?.role === 'admin') {
          addLog('⚡ Admin mode — skip saldo', 'info')
        }
        if (isGpt25) await handleGenerateGpt25()
        else await handleGenerateNexabot()
      } else if (provider === 'universeai') {
        await handleGenerateUniverseAi()
      } else if (provider === 'muller') {
        await handleGenerateMuller()
      } else if (provider === 'kie') {
        // Billing Kie: 1 gambar = harga wallet (default Rp 1.500, harga
        // admin). Admin bebas. `usage_id` disimpan untuk refund dan dikirim
        // sebagai tiket ke relay emixkie.
        if (authToken && user?.role !== 'admin' && kieUseServer) {
          const charge = await chargeKieWallet(authToken, currentModel?.apiModel || '')
          kieChargeRef.current = charge.usageId ?? null
          setKieWallet((w) => (w ? { ...w, balance: charge.balance } : w))
          addLog(`💰 Saldo Kie AI terpotong ${formatRp(charge.deducted)} ✓ sisa ${formatRp(charge.balance)}`, 'success')
        } else if (user?.role === 'admin') {
          addLog('⚡ Admin mode — skip saldo', 'info')
        }
        await handleGenerateKie()
      } else if (provider === 'runninghub') {
        await handleGenerateRunningHub()
      } else if (provider === 'seavi') {
        await handleGenerateSeavi()
      } else if (provider === 'freebeat') {
        await handleGenerateFreebeat()
      } else {
        await handleGenerateRiverside()
      }
    } catch (err: any) {
      if (provider === 'nexabot' && nbChargeRef.current && authToken) {
        const refundedBalance = await refundNexabotWallet(authToken, nbChargeRef.current)
        nbChargeRef.current = null
        if (refundedBalance != null) {
          addLog(`💸 Saldo ARKX Nxbot dikembalikan ✓ sisa ${formatRp(refundedBalance)}`, 'warn')
          setNbWallet((w) => (w ? { ...w, balance: refundedBalance } : w))
        }
      }
      if (provider === 'kie' && kieChargeRef.current && authToken) {
        const refundedBalance = await refundKieWallet(authToken, { usage_id: kieChargeRef.current })
        kieChargeRef.current = null
        if (refundedBalance != null) {
          addLog(`💸 Saldo Kie AI dikembalikan ✓ sisa ${formatRp(refundedBalance)}`, 'warn')
          setKieWallet((w) => (w ? { ...w, balance: refundedBalance } : w))
        }
      }
      if (provider === 'universeai' && universeAiChargeRef.current && authToken &&
        (err instanceof UniverseAiJobFailed || (err instanceof UniverseAiSubmitError && err.beforeTask))) {
        const refundedBalance = await refundUniverseAiWallet(authToken, { batch_id: universeAiChargeRef.current.batchId })
        universeAiChargeRef.current = null
        if (refundedBalance != null) {
          addLog(`💸 Saldo ARKX Studio dikembalikan ✓ sisa ${formatRp(refundedBalance)}`, 'warn')
          setUniverseAiWallet((w) => (w ? { ...w, balance: refundedBalance } : w))
        }
      }
      if (provider === 'muller' && mullerChargeRef.current && authToken) {
        await mullerRefund(authToken, mullerChargeRef.current)
        mullerChargeRef.current = null
        const segar = await mullerWallet(authToken).catch(() => null)
        if (segar) {
          addLog(`💸 Saldo ARKX Muller dikembalikan ✓ sisa ${formatRp(segar.balance)}`, 'warn')
          setMullerSaldo(segar)
        }
      }
      addLog(`❌ Error: ${err.message}`, 'error')
      addToast(`Generate gagal: ${err.message}`, 'error')
    } finally {
      removeActiveTask(trackId)
      nbChargeRef.current = null
      nbCoveredRef.current = false
      kieChargeRef.current = null
      universeAiChargeRef.current = null
      mullerChargeRef.current = null
      setGenerating(false)
    }
  }

  /**
   * Edit gambar ARKX Nxbot BER-REFERENSI dengan model yang dipilih member.
   * Nano memakai Nano Banana Pro 2.1; GPT Image/MAI (termasuk GPT Image 2.5
   * Flare/Sunburst) diteruskan sebagai model edit ke /api/v1/image bersama
   * referensi `images`, atau ke jalur job mode=img bila kredensialnya cookie
   * (generator web selalu Nano, jadi tidak boleh dipakai untuk GPT/MAI).
   * Prompt diaugmentasi penjaga identitas; billing tetap satu tiket yang
   * sama (auth membawa ticket dari /deduct) dan refund saat gagal tetap
   * jalan lewat catch handleGenerate.
   */
  const runNexabotReferenceEdit = async (
    lib: any,
    auth: any,
    opts: { model?: string; aspect?: string; resolution?: string; imageSize?: string },
  ) => {
    const modelAwal = opts.model || currentModel?.upstreamModel || 'nano_banana_2'
    const editGpt = lib.nexabotImageFamily(modelAwal) === 'gpt-mai'
    const references: string[] = []
    for (const f of refFiles) {
      const small = await lib.compressForApi(f, 1024, 0.72)
      // GPT Image/MAI upstream bisa mengabaikan data URI dan menghasilkan
      // text-to-image. Upload dulu ke CDN ARKX dan kirim URL https publik;
      // data URI hanya cadangan bila upload gagal.
      if (editGpt) {
        const { uploadBlobToCdn } = await import('@/lib/cdn')
        const uploaded = await uploadBlobToCdn(small, small.name || `gpt-ref-${Date.now()}.jpg`).catch(() => ({ ok: false as const, error: 'upload gagal' }))
        if (uploaded.ok && uploaded.url) {
          references.push(uploaded.url)
          continue
        }
        addLog('Upload referensi ke CDN gagal — memakai data URI sebagai cadangan...', 'warn')
      }
      references.push(await new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result))
        r.onerror = () => reject(new Error('Gagal membaca file referensi'))
        r.readAsDataURL(small)
      }))
    }
    const promptEdit = lib.augmentNexabotImageEditPrompt(prompt.trim(), references.length)
    // Orchestrator 4 session untuk jalur kunci server (fallback otomatis).
    if (auth.master && (nbChargeRef.current || user?.role === 'admin') && authToken) {
      const { runOrchestratedNexabotJob } = await import('@/lib/nexabotOrchestrator')
      const url = await runOrchestratedNexabotJob({
        token: authToken,
        model: currentModel?.upstreamModel || 'nano_banana_2',
        payload: {
          prompt: promptEdit,
          refs: references,
          aspect: opts.aspect,
          resolution: opts.resolution,
          image_size: opts.imageSize,
          use_unlimited: true,
        },
        chargeUsageId: nbChargeRef.current,
        isAdmin: user?.role === 'admin',
        onEnqueued: (jobId) => {
          nbChargeRef.current = null
          addLog(`🧵 Masuk antrean server #${jobId}...`, 'info')
        },
        onProgress: (job) => addLog(`Antrean server: ${job.queueStatus}...`, 'debug'),
      })
      if (url) return { url }
    }
    const modelEdit = opts.model || currentModel?.upstreamModel || 'nano_banana_2'
    const route = lib.nexabotImageEditRoute(auth, references.length, modelEdit)
    const jalur = route === 'generators-image' ? 'generator web' : '/image sinkron'
    const labelEdit = lib.nexabotImageFamily(modelEdit) === 'nano' ? 'Nano Banana Pro 2.1' : currentModel.label
    addLog(`[1/3] Edit gambar dengan ${labelEdit} (${references.length} referensi) via ${jalur}...`, 'info')
    const hasil = await lib.runWithNexabotThrottleRetry(() => (route === 'generators-image'
      ? lib.generateNexabotGeneratorsImage({ prompt: promptEdit, model: modelEdit, aspect: opts.aspect, resolution: opts.resolution, imageSize: opts.imageSize, references }, auth)
      : lib.generateNexabotImageResilient({ prompt: promptEdit, model: modelEdit, aspect: opts.aspect, resolution: opts.resolution, imageSize: opts.imageSize, references }, auth, { onLog: (m: string) => addLog(m, 'debug') })), {
      onThrottle: (waitSeconds: number) => {
        addLog(`Antrean generate ARKX Nxbot penuh — menunggu ${waitSeconds}s lalu submit otomatis...`, 'warn')
      },
    })
    return hasil
  }

  const handleGenerateNexabot = async () => {
    const lib = await import('@/lib/nexabot')
    const auth = await buildNexabotAuth()

    // Model lama nb:img tidak punya upstreamModel; bila ada referensi, pakai
    // jalur referensi (model default Nano Banana 2) supaya referensi tidak
    // lagi dibuang diam-diam. Tanpa referensi, jalur job lama tidak berubah.
    let finalUrl: string
    if (refFiles.length) {
      const hasil = await runNexabotReferenceEdit(lib, auth, {})
      finalUrl = hasil.url
      addLog(`   ✓ Selesai!`, 'success')
    } else {
      const { submitNexabot, pollNexabotJob, downloadNexabotResult } = lib
      // Orchestrator 4 session untuk jalur kunci server; fallback ke relay lama.
      let urlOrkestrator: string | null = null
      if (auth.master && (nbChargeRef.current || user?.role === 'admin') && authToken) {
        const { runOrchestratedNexabotJob } = await import('@/lib/nexabotOrchestrator')
        urlOrkestrator = await runOrchestratedNexabotJob({
          token: authToken,
          model: currentModel?.apiModel || 'gpt-image',
          payload: { mode: 'img', prompt: prompt.trim() },
          chargeUsageId: nbChargeRef.current,
          isAdmin: user?.role === 'admin',
          onEnqueued: (jobId) => {
            nbChargeRef.current = null
            addLog(`   🧵 Masuk antrean server #${jobId}...`, 'info')
          },
          onProgress: (job) => addLog(`   Antrean server: ${job.queueStatus}...`, 'debug'),
        })
      }
      if (urlOrkestrator) {
        addLog(`   ✓ Selesai!`, 'success')
        finalUrl = urlOrkestrator
      } else {
      addLog(`[1/3] 📤 Submit job ke ARKX Nxbot (text to image)...`, 'info')
      const result = await submitNexabot({
        mode: 'img',
        prompt: prompt.trim(),
      }, auth)

      if (!result.ok || !result.jobId) {
        throw new Error(result.error || 'Submit gagal')
      }

      addLog(`   ✓ Job ID: ${result.jobId}`, 'success')
      if (result.creditCost) addLog(`   💰 Biaya: 0.1 kredit (image)`, 'debug')

      addLog(`[2/3] ⏳ Polling status...`, 'info')
      const job = await pollNexabotJob(result.jobId, auth, (msg) => {
        addLog(`   ${msg}`, 'debug')
      })

      if (job.status === 'failed') {
        throw new Error(job.error || 'Job gagal')
      }
      addLog(`   ✓ Status: ${job.status}`, 'success')

      addLog(`[3/3] 📥 Download hasil...`, 'info')
      const dlResult = await downloadNexabotResult(result.jobId, auth)
      if (!dlResult.ok || !dlResult.url) {
        throw new Error(dlResult.error || 'Download gagal')
      }
      addLog(`   ✓ Selesai!`, 'success')
      finalUrl = dlResult.url
      }
    }

    const item: GalleryItem = {
      id: `editimg-${Date.now()}`,
      url: finalUrl,
      prompt: prompt.trim(),
      provider: 'nexabot',
      model: currentModel.label,
      createdAt: new Date().toISOString(),
    }
    setGallery((prev) => {
      const updated = [item, ...prev]
      saveGallery(updated)
      return updated
    })
    addResult({
      id: item.id,
      url: item.url,
      prompt: item.prompt,
      date: new Date().toISOString(),
      page: 'edit-image',
      provider: 'nexabot',
      model: item.model,
    })
    persistResultToR2(item.id, item.url)
    window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    addToast('Generate gambar selesai!', 'success')
  }

  const handleGenerateGpt25 = async () => {
    // Edit BER-REFERENSI tidak lagi lewat jalur job /api/v1/generate mode=img:
    // `media` di sana tidak terbukti dipakai upstream sebagai referensi, dan
    // prompt mentah membuat hasilnya jadi karakter berbeda (lihat
    // runNexabotReferenceEdit). Text-to-image murni tetap memakai jalur job
    // lama yang sudah bagus. EKSPERIMEN Des 2026: kalau /image sinkron
    // timeout (524), Resilient mencoba jalur job async dengan referensi
    // sebagai `images` (+ `media`) — lihat generateNexabotImageJobExperiment;
    // hasilnya HARUS diperiksa manusia (identitas terjaga atau tidak).
    // Catatan soal /image sinkron: upstream memang menolak cookie di sana (401) — tapi lewat RELAY, member tanpa kredensial
    // sendiri dilayani kunci API pool server (+ tiket), dan member bersesi
    // cookie dialihkan ke generator web /api/generators/image yang menerima
    // cookie. Jalur job /api/v1/gpt-image sudah mati upstream (404).
    const lib = await import('@/lib/nexabot')
    const auth = await buildNexabotAuth()

    const sizeLabel = nbIsNano
      ? nbAspect
      : NB_IMAGE_SIZES.find((s) => s.v === nbImageSize)?.label ?? nbImageSize

    let finalUrl: string
    let creditCost: number | undefined
    let creditBalance: number | undefined

    if (nbUpstream === 'nexavids_2_0') {
      // ARKXVids 2.0 mode img: submit/poll/simpan lewat relay /nexavids
      // (API key + Premium Credit). Referensi dikompresi jadi data URI.
      const { submitNexabotNexavids, pollNexabotJob, saveNexabotResult } = lib
      const nvAspect = (ARKXVIDS_RATIOS as readonly string[]).includes(nbAspect) ? nbAspect : '1:1'
      const references: string[] = []
      for (const f of refFiles.slice(0, 10)) {
        // Referensi di-crop ke rasio pilihan: upstream bisa mengikuti
        // rasio referensi dan mengabaikan aspect_ratio.
        const small = await lib.compressForApi(f, ARKXVIDS_MEDIA_LIMITS.imageMaxPx, ARKXVIDS_MEDIA_LIMITS.imageQuality, { aspectRatio: nvAspect })
        references.push(await new Promise<string>((resolve, reject) => {
          const r = new FileReader()
          r.onload = () => resolve(String(r.result))
          r.onerror = () => reject(new Error('Gagal membaca file referensi'))
          r.readAsDataURL(small)
        }))
      }
      const payloadErr = arkxvidsPayloadError(references)
      if (payloadErr) throw new Error(payloadErr)
      addLog(`[1/3] Submit ARKXVids 2.0 Image (${references.length} referensi, ${nvAspect})...`, 'info')
      const submitted = await submitNexabotNexavids({
        mode: 'img',
        prompt: prompt.trim(),
        aspectRatio: nvAspect,
        images: references.length > 0 ? references : undefined,
      }, auth)
      if (!submitted.ok || !submitted.jobId) throw new Error(submitted.error || 'Submit ARKXVids gagal')
      addLog(`   ✓ Job ID: ${submitted.jobId}`, 'success')
      addLog(`[2/3] Polling status...`, 'info')
      await pollNexabotJob(submitted.jobId, auth, (msg) => addLog(`   ${msg}`, 'debug'), {
        path: `/nexavids/job/${submitted.jobId}`,
        maxAttempts: 300,
        maxTotalMs: 30 * 60 * 1000,
      })
      addLog(`[3/3] Menyimpan hasil permanen...`, 'info')
      const saved = await saveNexabotResult(submitted.jobId, auth, `nexavids-${submitted.jobId}.png`, `/nexavids/save/${submitted.jobId}`, { aspectRatio: nvAspect })
      if (!saved.ok || !saved.url) throw new Error(saved.error || 'Simpan hasil ARKXVids gagal')
      finalUrl = saved.url
      creditCost = submitted.creditCost ?? 0.5
      creditBalance = submitted.creditBalance
      addLog(`   ✓ Selesai (ARKXVids 2.0)`, 'success')
    } else if (refFiles.length) {
      const hasil = await runNexabotReferenceEdit(lib, auth, {
        model: currentModel?.upstreamModel,
        aspect: nbIsNano ? nbAspect : undefined,
        resolution: nbHasResolution ? nbResolution : undefined,
        imageSize: nbIsNano ? undefined : nbImageSize,
      })
      finalUrl = hasil.url
      creditCost = hasil.creditCost
      creditBalance = hasil.creditBalance
      addLog(`   ✓ Selesai (model ${hasil.model ?? currentModel?.upstreamModel ?? 'default'}${hasil.viaJobExperiment ? ' — via job async (eksperimen images)' : hasil.viaGeneratorsImage ? ' — via generator web (Nano Banana Pro 2.1)' : hasil.viaJobFallback ? ' — via fallback job' : ''})`, 'success')
    } else {
      const { submitNexabot, pollNexabotJob, downloadNexabotResult, runWithNexabotThrottleRetry } = lib
      addLog(`[1/3] Submit ${currentModel.label} (${sizeLabel}${nbHasResolution ? `, ${nbResolution}` : ''}) via jalur job Unlimited...`, 'info')
      const submitted = await runWithNexabotThrottleRetry(() => submitNexabot({
        mode: 'img',
        prompt: prompt.trim(),
        model: currentModel?.upstreamModel,
        aspect: nbIsNano
          ? (/^(1:1|4:5|5:4)$/.test(nbAspect) ? 1 : /^(9:16|3:4|2:3|1:4|1:8)$/.test(nbAspect) ? 5 : 2)
          : undefined,
      }, auth), {
        onThrottle: (waitSeconds) => {
          addLog(`Antrean generate ARKX Nxbot penuh — menunggu ${waitSeconds}s lalu submit otomatis...`, 'warn')
        },
      })

      if (!submitted.ok || !submitted.jobId) {
        throw new Error(submitted.error || 'Submit gambar gagal')
      }
      addLog(`   ✓ Job ID: ${submitted.jobId}`, 'success')

      addLog(`[2/3] Polling status...`, 'info')
      const job = await pollNexabotJob(submitted.jobId, auth, (msg) => addLog(`   ${msg}`, 'debug'))
      if (job.status === 'failed') throw new Error(job.error || 'Job gambar gagal')
      addLog(`   ✓ Status: ${job.status}`, 'success')

      addLog(`[3/3] Download hasil...`, 'info')
      const dlResult = await downloadNexabotResult(submitted.jobId, auth)
      if (!dlResult.ok || !dlResult.url) throw new Error(dlResult.error || 'Download gambar gagal')
      finalUrl = dlResult.url
      creditCost = submitted.creditCost
      creditBalance = submitted.creditBalance
      addLog(`   ✓ Selesai (model ${currentModel?.upstreamModel ?? 'default'})`, 'success')
    }

    if (!finalUrl.startsWith('blob:')) {
      try {
        const dl = await fetch(finalUrl)
        if (dl.ok) finalUrl = URL.createObjectURL(await dl.blob())
      } catch { /* pakai URL upstream kalau unduhan gagal */ }
    }

    addLog(`   Biaya: ${creditCost ?? 0.1} kredit${creditBalance != null ? ` — sisa saldo ${creditBalance}` : ''}`, 'debug')

    const item: GalleryItem = {
      id: `editimg-${Date.now()}`,
      url: finalUrl,
      prompt: prompt.trim(),
      provider: 'nexabot',
      model: currentModel.label,
      createdAt: new Date().toISOString(),
    }
    setGallery((prev) => {
      const updated = [item, ...prev]
      saveGallery(updated)
      return updated
    })
    addResult({
      id: item.id,
      url: item.url,
      prompt: item.prompt,
      date: item.createdAt,
      page: 'edit-image',
      provider: 'nexabot',
      model: item.model,
    })
    window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    addToast('Generate gambar selesai!', 'success')
  }

  /**
   * Edit gambar Kie AI (Seedream 5.0 image-to-image) — async create → poll.
   *
   * Alur mengikuti Motion Control Kie yang sudah ada: referensi diunggah
   * dulu jadi URL publik (utama R2 ARKX, cadangan host upload Kie), lalu
   * submit task lewat relay `/api/public/emixkie` dan polling recordInfo
   * tiap 5 detik. Kunci member dipakai langsung; kunci server (sentinel)
   * dipasang relay dari pool Kie dengan tiket /deduct yang sudah dipotong
   * di handleGenerate. Prompt diaugmentasi penjaga identitas seperti
   * ARKX Nxbot supaya orang di foto tidak berubah menjadi orang lain.
   * Jalur ARKX Nxbot tidak disentuh sama sekali oleh fungsi ini.
   */
  const handleGenerateKie = async () => {
    if (!imgFile) throw new Error('Upload 1 gambar referensi dulu untuk edit gambar Kie AI')
    const { getEmixKieKey } = await import('@/lib/emixKie')
    const { SERVER_KEY } = await import('@/lib/providerServerKey')
    const ownKey = getEmixKieKey('kie')
    const useServer = kiePreferServerKey(kieWallet, !!ownKey)
    const apiKey = useServer ? SERVER_KEY : ownKey
    if (!apiKey) {
      throw new Error('Tidak ada API key Kie AI aktif dan kunci server belum tersedia — tambahkan API key di halaman Providers atau top up saldo Kie AI dulu.')
    }

    addLog(`[1/3] 🖼️ Mengunggah referensi...`, 'info')
    const imageUrl = await uploadKieImageReference(imgFile, apiKey, kieChargeRef.current)
    if (!/^https?:\/\//i.test(imageUrl)) throw new Error('URL referensi tidak valid untuk Kie AI')
    addLog(`   ✓ Referensi terunggah: ${imageUrl.slice(0, 60)}...`, 'success')

    const promptEdit = augmentKieImageEditPrompt(prompt.trim(), 1)
    const payload = buildKieImagePayload({
      model: currentModel?.apiModel || 'seedream/5-pro-image-to-image',
      prompt: promptEdit,
      imageUrls: [imageUrl],
      aspectRatio: kieAspect,
      quality: kieQuality,
      outputFormat: kieFormat,
    })

    addLog(`[2/3] 🚀 Submit ${currentModel.label}...`, 'info')
    // Fallback rotasi (live 2026-12-08 14:15 WIB): kunci Kie member sendiri
    // yang habis kredit tidak boleh langsung gagal — coba sekali lagi lewat
    // token pool server (relay merotasi antar token pool). Hanya untuk
    // kegagalan kredit; kunci member yang ditolak (401/403) tidak di-fallback.
    const serverFallback = !useServer && kieServerReady && authToken
      ? {
          toServerKey: async () => {
            addLog('🔄 Kunci Kie AI sendiri habis kredit — coba token server Kie AI...', 'warn')
            if (user?.role === 'admin') return { apiKey: SERVER_KEY }
            const charge = await chargeKieWallet(authToken, currentModel?.apiModel || '')
            kieChargeRef.current = charge.usageId ?? null
            setKieWallet((w) => (w ? { ...w, balance: charge.balance } : w))
            addLog(`💰 Saldo Kie AI terpotong ${formatRp(charge.deducted)} ✓ sisa ${formatRp(charge.balance)}`, 'success')
            return { apiKey: SERVER_KEY, chargeId: charge.usageId ?? null }
          },
        }
      : undefined
    // Submit mengembalikan kunci EFEKTIF pembuat task — poll harus memakai
    // kunci itu, bukan kunci awal (live 2026-12-09: submit jatuh ke token
    // pool server, poll pakai kunci member → "recordInfo is null").
    const submitted = await submitKieImageTask(apiKey, payload, kieChargeRef.current, serverFallback)
    addLog(`   ✓ Task: ${submitted.taskId.slice(0, 24)}...`, 'success')
    if (submitted.apiKey !== apiKey) addLog('   Polling memakai token server Kie AI...', 'debug')

    addLog(`[3/3] ⏳ Polling status (maks 10 menit)...`, 'info')
    const hasil = await pollKieImageTask(submitted.apiKey, submitted.taskId, {
      chargeId: submitted.chargeId ?? kieChargeRef.current,
      onLog: (m) => addLog(`   ${m}`, 'debug'),
    })
    if (!hasil.imageUrl) throw new Error('Kie AI selesai tanpa URL gambar')
    addLog(`   ✓ Selesai!`, 'success')

    let finalUrl = hasil.imageUrl
    try {
      const dl = await fetch(finalUrl)
      if (dl.ok) finalUrl = URL.createObjectURL(await dl.blob())
    } catch { /* pakai URL upstream kalau unduhan gagal */ }

    const item: GalleryItem = {
      id: `editimg-${Date.now()}`,
      url: finalUrl,
      prompt: prompt.trim(),
      provider: 'kie',
      model: currentModel.label,
      createdAt: new Date().toISOString(),
    }
    setGallery((prev) => {
      const updated = [item, ...prev]
      saveGallery(updated)
      return updated
    })
    addResult({
      id: item.id,
      url: item.url,
      prompt: item.prompt,
      date: item.createdAt,
      page: 'edit-image',
      provider: 'kie',
      model: item.model,
    })
    window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    addToast('Gambar Kie AI selesai!', 'success')
  }

  /** Unggah file ke catbox via relay server (mengikuti pola uploadToCatbox lib roboneo). */
  const uploadToCatboxFile = async (file: File): Promise<string> => {
    const { uploadToCatbox } = await import('@/lib/roboneo')
    return uploadToCatbox(file)
  }

  const handleGenerateUniverseAi = async () => {
    if (!uaParsed) throw new Error('Model ARKX Studio tidak dikenal')
    if (!authToken) throw new Error('Login dulu untuk memakai ARKX Studio (server-managed, tanpa API key member).')

    addLog(`[1/3] 🖼️ Menyiapkan referensi...`, 'info')
    const refInput = [imgFile, ...refFiles].filter((f): f is File => !!f).slice(0, uaParsed.mode.maxImages)
    const imageUrls: string[] = []
    for (const f of refInput) {
      const u = await uploadToCatboxFile(f)
      imageUrls.push(u)
      addLog(`   ✓ Referensi terunggah: ${u.slice(0, 60)}...`, 'success')
    }

    const built = buildUniverseAiPayload(uaParsed, {
      prompt: prompt.trim(),
      imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
      aspectRatio: uaAspect || undefined,
      resolution: uaResolution || undefined,
    })

    if (user?.role !== 'admin') {
      if ((universeAiWallet?.balance ?? 0) < built.price) {
        throw new Error(`Saldo ARKX Studio tidak cukup (${formatRp(universeAiWallet?.balance ?? 0)}, butuh ${formatRp(built.price)}). Top up di halaman Top Up ARKX Studio.`)
      }
      const charge = await chargeUniverseAiWallet(authToken, built.comboKey, 1)
      universeAiChargeRef.current = { batchId: charge.batchId, usageId: charge.usageId ?? null }
      setUniverseAiWallet((w) => (w ? { ...w, balance: charge.balance } : w))
      addLog(`💰 Saldo ARKX Studio terpotong ${formatRp(charge.deducted)} ✓ sisa ${formatRp(charge.balance)}`, 'success')
    } else {
      addLog('⚡ Admin mode — skip saldo', 'info')
    }

    addLog(`[2/3] 🚀 Submit ${currentModel.label}...`, 'info')
    const submitted = await submitUniverseAiGeneration(built.payload, universeAiChargeRef.current?.usageId ?? null)
    addLog(`   ✓ Task: ${submitted.taskId.slice(0, 24)}...`, 'success')

    addLog(`[3/3] ⏳ Polling status...`, 'info')
    const { url } = await pollUniverseAiStatus(submitted.taskId, {
      onLog: (m) => addLog(`   ${m}`, 'debug'),
      onStatus: (t) => addLog(`   ${t}`, 'debug'),
    })
    addLog(`   ✓ Selesai!`, 'success')

    let finalUrl = url
    try {
      const dl = await fetch(finalUrl)
      if (dl.ok) finalUrl = URL.createObjectURL(await dl.blob())
    } catch { /* pakai URL upstream kalau unduhan gagal */ }

    const item: GalleryItem = {
      id: `editimg-${Date.now()}`,
      url: finalUrl,
      prompt: prompt.trim(),
      provider: 'universeai',
      model: currentModel.label,
      createdAt: new Date().toISOString(),
    }
    setGallery((prev) => {
      const updated = [item, ...prev]
      saveGallery(updated)
      return updated
    })
    addResult({
      id: item.id,
      url: item.url,
      prompt: item.prompt,
      date: item.createdAt,
      page: 'edit-image',
      provider: 'universeai',
      model: item.model,
    })
    window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    addToast('Gambar ARKX Studio selesai!', 'success')
  }

  const handleGenerateMuller = async () => {
    if (!authToken) throw new Error('Login dulu untuk memakai ARKX Muller (server-managed, tanpa API key member).')
    const mObj = mullerCatalog.find((m) => m.id === model)
    if (!mObj) throw new Error('Model ARKX Muller tidak dikenal — muat ulang katalog dulu')
    const modeMeta = mullerModeMeta(mObj)
    const mode = modeMeta?.mode || undefined
    const resolution = muResolution || (typeof mObj.raw.default_resolution === 'string' ? mObj.raw.default_resolution : undefined) || undefined
    if (modeMeta?.prompt === 'required' && !prompt.trim()) throw new Error('Prompt wajib diisi untuk model ini')
    const maxImages = modeMeta?.images.max ?? 3
    const minImages = modeMeta?.images.min ?? 0

    addLog(`[1/3] 🖼️ Menyiapkan referensi ARKX Muller...`, 'info')
    const refInput = [imgFile, ...refFiles].filter((f): f is File => !!f).slice(0, Math.max(maxImages, 0))
    if (refInput.length < minImages) throw new Error(`Model ini butuh minimal ${minImages} gambar referensi`)
    const imageUrls: string[] = []
    for (const f of refInput) {
      const u = await uploadToCatboxFile(f)
      imageUrls.push(u)
      addLog(`   ✓ Referensi terunggah: ${u.slice(0, 60)}...`, 'success')
    }

    const body: Record<string, unknown> = { model: mObj.id, send_to_telegram: false }
    if (mode) body.mode = mode
    if (prompt.trim()) body.prompt = prompt.trim()
    if (imageUrls.length) body.images = imageUrls
    if (resolution) body.resolution = resolution
    if (muAspect) body.aspect_ratio = muAspect

    let usageId: number | undefined
    try {
      // Harga live Muller (1 Kredit = Rp1) ditahan dari wallet sebelum order.
      const potong = await mullerDeduct(authToken, { model: mObj.id, mode, resolution })
      usageId = potong.usage_id
      mullerChargeRef.current = usageId
      if (user?.role !== 'admin') {
        addLog(`💰 Saldo ARKX Muller ${potong.estimate ? 'ditahan ±' : 'terpotong '}${formatRp(potong.deducted)}${potong.estimate ? ' (harga perkiraan — kelebihan biaya akhir dikembalikan otomatis, kekurangan ditanggung operator)' : ''} ✓ sisa ${formatRp(potong.balance)}`, 'success')
      } else {
        addLog('⚡ Admin mode — skip saldo', 'info')
      }
      setMullerSaldo((w) => (w ? { ...w, balance: potong.balance } : w))

      addLog(`[2/3] 🚀 Submit ${mObj.name || mObj.id}...`, 'info')
      const data = await mullerCreateTask('', body, usageId)
      const taskId = mullerTaskId(data)
      if (!taskId) throw new Error('Muller tidak mengembalikan ID task')
      addLog(`   ✓ Task: ${taskId.slice(0, 24)}...`, 'success')

      addLog(`[3/3] ⏳ Polling status...`, 'info')
      const { url } = await pollMullerTask(taskId, {
        timeoutMs: 15 * 60_000,
        onStatus: (t) => addLog(`   ${t}`, 'debug'),
      })
      addLog(`   ✓ Selesai!`, 'success')

      let finalUrl = url
      try {
        const dl = await fetch(finalUrl)
        if (dl.ok) finalUrl = URL.createObjectURL(await dl.blob())
      } catch { /* pakai URL upstream kalau unduhan gagal */ }

      const item: GalleryItem = {
        id: `editimg-muller-${taskId}`,
        url: finalUrl,
        prompt: prompt.trim(),
        provider: 'muller',
        model: mObj.name || mObj.id,
        createdAt: new Date().toISOString(),
      }
      setGallery((prev) => {
        const updated = [item, ...prev]
        saveGallery(updated)
        return updated
      })
      addResult({
        id: item.id,
        url: item.url,
        prompt: item.prompt,
        date: item.createdAt,
        page: 'edit-image',
        provider: 'muller',
        model: item.model,
      })
      window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
      addToast('Gambar ARKX Muller selesai!', 'success')
    } catch (e: any) {
      // Belum/ditolak pasti sebelum job terbentuk → tiket dikembalikan
      // (relay juga mengembalikan otomatis untuk penolakan pasti).
      if (usageId) await mullerRefund(authToken, usageId)
      throw e
    }
  }

  const handleGenerateSeavi = async () => {
    if (!seaviSpec) throw new Error('Model ARKX SV labs tidak dikenal')

    addLog(`[1/3] 🖼️ Menyiapkan referensi...`, 'info')
    // Referensi dipadatkan lalu diunggah ke catbox (API ARKX SV labs makan URL publik).
    const imageUrls: string[] = []
    for (const f of refFiles) {
      const u = await uploadToCatboxFile(f)
      imageUrls.push(u)
      addLog(`   ✓ Referensi terunggah: ${u.slice(0, 60)}...`, 'success')
    }

    const payload = buildSeaviPayload(seaviSpec, {
      imageUrls,
      prompt: prompt.trim(),
      aspectRatio: seaviAspect || undefined,
    })

    // Wallet token internal: potong di depan (model image = 1 token).
    // Tamu tanpa login tetap bisa memakai key sendiri tanpa potongan.
    const seaviIsAdmin = user?.role === 'admin'
    let seaviBatchId = ''
    let seaviUsageId: number | null = null
    if (!seaviIsAdmin && authToken) {
      if ((seaviTokens ?? 0) < seaviSpec.tokens) {
        throw new Error(`Token ARKX SV labs tidak cukup (${seaviTokens ?? 0} token, butuh ${seaviSpec.tokens} token). Top up di halaman Top Up ARKX SV labs (Rp 3.400 = 2 token).`)
      }
      addLog(`[1/3] 💰 Memotong ${seaviSpec.tokens} token ARKX SV labs...`, 'info')
      const charge = await chargeSeaviWallet(authToken, seaviSpec.id, 1)
      seaviBatchId = charge.batchId
      seaviUsageId = charge.usageId ?? null
      setSeaviTokens(charge.tokens)
      addLog(`[1/3] ✅ Token terpotong ✓ sisa ${charge.tokens} token`, 'success')
    }

    try {
    const rotation = await withTokenRotation<string>(
      'seavi',
      async (apiKey, keyInfo) => {
        addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info')
        const bal = await fetchSeaviBalance(apiKey)
        if (bal.ok && typeof bal.balance === 'number') {
          addLog(`   💰 Saldo: ${bal.balance} token`, 'debug')
        }
        addLog(`[2/3] 🚀 Submit ${seaviSpec.label}...`, 'info')
        return await generateSeaviImage(apiKey, payload, seaviUsageId, {
          onLog: (msg, level) => addLog(msg, level as any),
        })
      },
      {
        // Tanpa API key sendiri: member yang sudah top up memakai kunci server.
        allowServerKey: true,
        onKeySwitch: (from, to, attempt) => {
          addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn')
        },
        onError: (err, key) => {
          addLog(`⚠️ Key "${key.name}" bermasalah: ${err.message}`, 'warn')
        },
      },
    )
    if (!rotation.ok || !rotation.result) throw new Error(rotation.error || 'Generation failed')

    addLog(`[3/3] 📥 Mengunduh hasil PNG...`, 'info')
    const res = await fetch(rotation.result)
    if (!res.ok) throw new Error(`Gagal mengunduh hasil: HTTP ${res.status}`)
    const blob = await res.blob()
    const finalUrl = URL.createObjectURL(blob)

    const item: GalleryItem = {
      id: `editimg-${Date.now()}`,
      url: finalUrl,
      prompt: prompt.trim(),
      provider: 'seavi',
      model: currentModel.label,
      createdAt: new Date().toISOString(),
    }
    setGallery((prev) => {
      const updated = [item, ...prev]
      saveGallery(updated)
      return updated
    })
    addResult({
      id: item.id,
      url: item.url,
      prompt: item.prompt,
      date: item.createdAt,
      page: 'edit-image',
      provider: 'seavi',
      model: item.model,
    })
    window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    addToast('Gambar ARKX SV labs selesai!', 'success')
    } catch (err: any) {
      if (seaviBatchId && authToken && !seaviIsAdmin) {
        addLog(`💸 Refund ${seaviSpec.tokens} token...`, 'warn')
        const refunded = await refundSeaviWallet(authToken, {
          batch_id: seaviBatchId,
          onLog: (msg, level) => addLog(msg, level as any),
        })
        if (refunded != null) {
          setSeaviTokens(refunded)
          addLog(`✅ Refund berhasil ✓ sisa ${refunded} token`, 'success')
        }
      }
      throw err
    }
  }

  /**
   * Freebeat: generate (businessType 9) atau edit (businessType 11 + URL
   * publik). Kredit dipotong langsung di akun freebeat upstream — app ini
   * tidak menagih apa pun. Satu key aktif user dipakai langsung.
   */
  const handleGenerateFreebeat = async () => {
    const spec = freebeatSpec
    if (!spec) throw new Error('Model Freebeat tidak dikenal')

    const keyEntry = (keys.freebeat || []).find((k) => k.status !== 'invalid' && k.status !== 'expired' && k.key)
    if (!keyEntry) throw new Error('Tidak ada API key Freebeat aktif — tambahkan di halaman Providers')

    // Edit mode: gambar input diunggah ke catbox dulu (API freebeat makan URL publik).
    let imageUrl: string | undefined
    if (imgFile) {
      addLog(`[1/3] 🖼️ Mengunggah gambar input ke catbox...`, 'info')
      imageUrl = await uploadToCatboxFile(imgFile)
      addLog(`   ✓ Terunggah: ${imageUrl.slice(0, 60)}...`, 'success')
    }

    const item = buildFreebeatImageItem(spec, {
      prompt: prompt.trim(),
      imageUrl,
      aspect: freebeatSpec?.aspects.includes(freebeatAspect) ? freebeatAspect : undefined,
    })

    addLog(`[2/3] 🚀 Submit batch ${spec.label}${imageUrl ? ' (edit)' : ''}...`, 'info')
    const created = await createFreebeatImageBatch(keyEntry.key, item)
    if (!created.batchId) throw new Error('Batch ditolak upstream — batchId kosong')
    addLog(`   ✓ Batch: ${created.batchId.slice(0, 48)}`, 'success')
    if (created.needCredits) addLog(`   💰 Perkiraan biaya: ${created.needCredits} kredit`, 'debug')
    if (created.itemMessage) addLog(`   ℹ️ ${created.itemMessage}`, 'debug')

    addLog(`[3/3] ⏳ Polling status (maks 8 menit)...`, 'info')
    const q = await pollFreebeatBatch(keyEntry.key, created.batchId, {
      serialNo: created.serialNo,
      onLog: (m) => addLog(`   ${m}`, 'debug'),
    })

    const okItem = q.items.find((i) => i.imageUrl)
    if (!okItem?.imageUrl) {
      const failed = q.items.find((i) => i.errorMessage)
      throw new Error(
        failed
          ? `Gagal: ${failed.errorMessage}${failed.errorCode != null ? ` (code ${failed.errorCode})` : ''}`
          : `Batch ${q.status} tanpa gambar`,
      )
    }
    const used = okItem.usedCredits || created.needCredits || 0
    addLog(`   ✓ Selesai — ${used ? `${used} kredit terpakai` : 'selesai'}`, 'success')

    // Hasil: URL publik — unduh ke blob agar galeri bertahan via IndexedDB.
    addLog(`[3/3] 📥 Mengunduh hasil...`, 'info')
    const res = await fetch(okItem.imageUrl)
    if (!res.ok) throw new Error(`Gagal mengunduh hasil: HTTP ${res.status}`)
    const blob = await res.blob()
    const finalUrl = URL.createObjectURL(blob)

    const itemGallery: GalleryItem = {
      id: `editimg-${Date.now()}`,
      url: finalUrl,
      prompt: prompt.trim(),
      provider: 'freebeat',
      model: currentModel.label,
      createdAt: new Date().toISOString(),
    }
    setGallery((prev) => {
      const updated = [itemGallery, ...prev]
      saveGallery(updated)
      return updated
    })
    addResult({
      id: itemGallery.id,
      url: itemGallery.url,
      prompt: itemGallery.prompt,
      date: itemGallery.createdAt,
      page: 'edit-image',
      provider: 'freebeat',
      model: itemGallery.model,
    })
    window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
    addToast('Gambar Freebeat selesai!', 'success')
  }

  const handleGenerateRunningHub = async () => {
    if (!imgFile) {
      addToast('Upload gambar terlebih dahulu untuk mode edit', 'error')
      return
    }

    addLog(`[1/3] 🖼️ Normalisasi gambar...`, 'info')
    let upFile = imgFile
    try {
      upFile = await normalizeImage(imgFile, (msg) => addLog(`   ${msg}`, 'debug'))
      addLog(`   ✓ Siap: ${(upFile.size / 1024).toFixed(0)}KB`, 'debug')
    } catch (e: any) {
      addLog(`   ⚠️ Normalisasi gagal, pakai file asli: ${e.message}`, 'warn')
    }

    const rotation = await withTokenRotation<string>(
      provider,
      async (apiKey, keyInfo) => {
        addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info')
        addLog(`[2/3] 🚀 Submit ke RunningHub Kontext...`, 'info')

        const submit = await submitRunningHubImageEdit({
          imageFile: upFile,
          prompt: prompt.trim(),
          apiKey,
        })
        addLog(`   ✓ Task: ${submit.taskId.slice(0, 20)}...`, 'success')

        addLog(`[3/3] ⏳ Polling hasil...`, 'info')
        const url = await pollRunningHubTask(submit.taskId, (status, pct) => {
          addLog(`   ${status} ${pct}%`, 'debug')
        }, 600000, apiKey, 'FLUX Kontext Edit (RunningHub)')
        return url
      },
      {
        allowServerKey: true,
        onKeySwitch: (from, to, attempt) => {
          addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn')
        },
        onError: (err, key) => {
          addLog(`⚠️ Key "${key.name}" error: ${err.message}`, 'warn')
        },
      }
    )

    if (rotation.ok && rotation.result) {
      const item: GalleryItem = {
        id: `editimg-${Date.now()}`,
        url: rotation.result,
        prompt: prompt.trim(),
        provider: 'runninghub',
        model: currentModel.label,
        createdAt: new Date().toISOString(),
      }
      setGallery((prev) => {
        const updated = [item, ...prev]
        saveGallery(updated)
        return updated
      })
      addResult({
        id: item.id,
        url: item.url,
        prompt: item.prompt,
        date: new Date().toISOString(),
        page: 'edit-image',
        provider: 'runninghub',
        model: item.model,
      })
      persistResultToR2(item.id, item.url)
      window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
      addLog(`[3/3] ✅ Selesai ✓`, 'success')
      addToast('Edit gambar selesai!', 'success')
    } else {
      throw new Error(rotation.error || 'Generation failed')
    }
  }

  const handleGenerateRiverside = async () => {    if (!imgFile) {
      addToast('Upload gambar terlebih dahulu untuk mode edit', 'error')
      return
    }

    const rotation = await withTokenRotation<string>(
      provider,
      async (apiKey, keyInfo) => {
        addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info')
        addLog(`[1/3] 🖼️ Uploading image ke Riverside...`, 'info')

        const { generateRiversideImage } = await import('@/lib/riverside')
        const result = await generateRiversideImage({
          token: apiKey,
          modelId: (currentModel as any).apiModel || 'gpt-image-2',
          prompt: prompt.trim(),
          imageFile: imgFile,
          onLog: (msg, level = 'info') => {
            addLog(msg, level as any)
          },
        })

        if (!result.ok) {
          throw new Error(result.error || 'Image edit failed')
        }

        addLog(`[3/3] ✅ Selesai ✓`, 'success')
        return result.imageUrl!
      },
      {
        onKeySwitch: (from, to, attempt) => {
          addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn')
        },
        onError: (err, key) => {
          addLog(`⚠️ Key "${key.name}" error: ${err.message}`, 'warn')
        },
      }
    )

    if (rotation.ok && rotation.result) {
      const item: GalleryItem = {
        id: `editimg-${Date.now()}`,
        url: rotation.result,
        prompt: prompt.trim(),
        provider: 'riverside',
        model: currentModel.label,
        createdAt: new Date().toISOString(),
      }
      setGallery((prev) => {
        const updated = [item, ...prev]
        saveGallery(updated)
        return updated
      })
      addResult({
        id: item.id,
        url: item.url,
        prompt: item.prompt,
        date: new Date().toISOString(),
        page: 'edit-image',
        provider: 'riverside',
        model: item.model,
      })
      persistResultToR2(item.id, item.url)
      window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
      addToast('Edit gambar selesai!', 'success')
    } else {
      throw new Error(rotation.error || 'Generation failed')
    }
  }

  const filteredGallery = gallery.filter((g) =>
    !gallerySearch ||
    g.prompt.toLowerCase().includes(gallerySearch.toLowerCase()) ||
    g.model.toLowerCase().includes(gallerySearch.toLowerCase())
  )

  const removeGalleryItem = (id: string) => {
    removeResult(id)
    setGallery((prev) => {
      const updated = prev.filter((e) => e.id !== id)
      saveGallery(updated)
      return updated
    })
  }

  const copyAllLogs = async () => {
    const text = logs.map((l) => `[${l.time}] ${l.msg}`).join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setLogCopied(true)
      addToast('Log disalin ke clipboard', 'success')
      setTimeout(() => setLogCopied(false), 2000)
    } catch {
      addToast('Gagal copy log', 'error')
    }
  }

  const clearLogs = () => {
    setLogs([])
    clearBgLogs()
    addToast('Log dihapus permanen', 'info')
  }

  const downloadItem = async (item: GalleryItem) => {
    try {
      const res = await fetch(item.url, { mode: 'cors' })
      const blob = await res.blob()
      const ext = /\\.(png|jpe?g|webp)(\\?|$)/i.exec(item.url)?.[1]?.toLowerCase() || 'jpg'
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `edit-image-${item.id}.${ext}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    } catch {
      window.open(item.url, '_blank')
    }
  }

  return (
    <PageContent>
      <PageHeader
        eyebrow="Generate"
        title="Edit"
        highlight="Image"
        desc="Edit gambar dengan AI — upload foto, pilih model, tulis prompt, hasil langsung."
      />

      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Config Panel */}
          <div className="lg:col-span-1 space-y-5">
            <Section title="Konfigurasi" sub="Pilih provider & model AI">
              <div className="space-y-4">
                <Label>Provider</Label>
                <Select
                  value={provider}
                  onChange={(e) => {
                    const newProvider = e.target.value as EditProvider
                    setProvider(newProvider)
                    setModel(ALL_MODELS[newProvider][0]?.value || '')
                  }}
                  disabled={generating}
                  options={PROVIDER_OPTIONS.map((p) => ({
                    value: p.value,
                    label: `${p.icon} ${p.label}`,
                  }))}
                />

                <MaintenanceBanner providerId={provider} />

                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>API Keys: <b className={providerKeyCount > 0 ? 'text-emerald-500' : 'text-destructive'}>{providerKeyCount}</b> tersedia</span>
                  {!hasActiveKey && (
                    <a href="/providers" className="text-primary hover:underline font-medium">Tambah API key →</a>
                  )}
                </div>

                <Label>Model AI</Label>
                <Select
                  value={model}
                  onChange={(e) => handleModelChange(e.target.value)}
                  disabled={generating}
                  options={editModels.map((m) => {
                    const fb = provider === 'freebeat' ? getFreebeatModel((m as any).apiModel) : undefined
                    return {
                      value: m.value,
                      label: provider === 'nexabot'
                        ? String((m as any).apiModel || '').startsWith('nexavids_')
                          ? `${m.label} — 0,5 Premium Credit/gambar (Rp500)`
                          : `${m.label} — ${formatRp(nbWallet?.price ?? NEXABOT_PRICE_FALLBACK)}/gambar`
                        : provider === 'runninghub'
                          ? `${m.label} — ${formatRp(rhModelPrice(rhPricing, 'submit-image-edit'))}/gambar`
                          : provider === 'freebeat'
                            ? `${m.label} — ${fb?.credits != null ? `${fb.credits} kredit` : 'kredit bervariasi'}`
                            : provider === 'seavi'
                              ? `${m.label} — ${getSeaviSpec((m as any).apiModel || '')?.tokens ?? (m as any).cr ?? 1} token`
                              : provider === 'kie'
                                ? `${m.label} — ${formatRp(kieImageModelCharge(kieWallet, (m as any).apiModel || ''))}/gambar`
                                : provider === 'muller'
                                  ? `${m.label} — mulai ${(m as any).estimate ? '±' : ''}${formatRp((m as any).cr)}/gambar (harga live Muller${(m as any).estimate ? ', perkiraan — kelebihan dikembalikan, kekurangan ditanggung operator' : ''})`
                                  : provider === 'universeai'
                                  ? `${m.label} — mulai ${formatRp((m as any).cr)}/gambar`
                                  : `${m.label} — $${((m as any).cr / 1000).toFixed(3)}`,
                    }
                  })}
                />

                {aspectOptions.length > 0 && (
                  <div className="space-y-2">
                    <Label>Rasio</Label>
                    <div className="flex flex-wrap gap-2">
                      {(['', ...aspectOptions] as string[]).map((v) => (
                        <button
                          key={v || 'default'}
                          type="button"
                          disabled={generating}
                          onClick={() => setAspectValue(v)}
                          className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${aspectValue === v ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                        >
                          {v || 'Default'}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {isUniverseAi && uaParsed && uaParsed.spec.resolutions.length > 0 && (
                  <div className="space-y-2">
                    <Label>Resolusi</Label>
                    <div className="flex flex-wrap gap-2">
                      {uaParsed.spec.resolutions.map((r) => {
                        const combo = uaCombos.find((c) => c.resolution === r)
                        const selected = (uaResolution || uaParsed.spec.defaults.resolution) === r
                        return (
                          <button
                            key={r}
                            type="button"
                            disabled={generating}
                            onClick={() => setUaResolution(r)}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${selected ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                          >
                            {r}{combo ? ` · ${formatUniverseAiRupiah(combo.price)}` : ''}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {isMuller && mullerObj && mullerMeta && mullerMeta.resolutions.length > 0 && (
                  <div className="space-y-2">
                    <Label>Resolusi</Label>
                    <div className="flex flex-wrap gap-2">
                      {mullerMeta.resolutions.map((r) => {
                        const harga = mullerVariantPrice(mullerObj, mullerMode0?.mode, undefined, r)
                        const defRes = typeof mullerObj.raw.default_resolution === 'string' ? mullerObj.raw.default_resolution : mullerMeta.resolutions[0]
                        const selected = (muResolution || defRes) === r
                        return (
                          <button
                            key={r}
                            type="button"
                            disabled={generating}
                            onClick={() => setMuResolution(r)}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${selected ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                          >
                            {r}{harga ? ` · ~${formatRp(harga)}` : ''}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {isGpt25 && nbIsNano && (
                  <>
                    <div className="space-y-2">
                      <Label>Rasio</Label>
                      <div className="flex flex-wrap gap-2">
                        {nbAspectOptions.map((v) => (
                          <button
                            key={v}
                            type="button"
                            disabled={generating}
                            onClick={() => setNbAspect(v)}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${nbAspect === v ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </div>
                    {nbHasResolution && (
                      <div className="space-y-2">
                        <Label>Resolusi</Label>
                        <div className="flex flex-wrap gap-2">
                          {(['0.5K', '1K', '2K', '4K'] as const).map((v) => (
                            <button
                              key={v}
                              type="button"
                              disabled={generating}
                              onClick={() => setNbResolution(v)}
                              className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${nbResolution === v ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {isArkxvidsImg && (
                  <div className="space-y-2">
                    <Label>Aspek Rasio</Label>
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Aspek rasio ARKXVids">
                      {ARKXVIDS_RATIOS.map((v) => (
                        <button
                          key={v}
                          type="button"
                          disabled={generating}
                          aria-pressed={nbAspect === v}
                          onClick={() => setNbAspect(v)}
                          className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${nbAspect === v ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-muted-foreground">ARKXVids 2.0 Generate Image — 0,5 Premium Credit (Rp500) per gambar, referensi s.d. 10 gambar.</p>
                  </div>
                )}

                {isGpt25 && !nbIsNano && !isArkxvidsImg && (
                  <div className="space-y-2">
                    <Label>Ukuran gambar</Label>
                    <div className="flex flex-wrap gap-2">
                      {NB_IMAGE_SIZES.map(({ v, label }) => (
                        <button
                          key={v}
                          type="button"
                          disabled={generating}
                          onClick={() => setNbImageSize(v)}
                          className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${nbImageSize === v ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {isKie && (
                  <>
                    <div className="space-y-2">
                      <Label>Rasio</Label>
                      <div className="flex flex-wrap gap-2">
                        {KIE_IMAGE_ASPECTS.map((v) => (
                          <button
                            key={v}
                            type="button"
                            disabled={generating}
                            onClick={() => setKieAspect(v)}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${kieAspect === v ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>Kualitas</Label>
                      <div className="flex flex-wrap gap-2">
                        {KIE_IMAGE_QUALITIES.map((v) => (
                          <button
                            key={v}
                            type="button"
                            disabled={generating}
                            onClick={() => setKieQuality(v)}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${kieQuality === v ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                          >
                            {v === 'basic' ? 'Basic (2K)' : 'High (Ultra)'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>Format</Label>
                      <div className="flex flex-wrap gap-2">
                        {KIE_IMAGE_FORMATS.map((v) => (
                          <button
                            key={v}
                            type="button"
                            disabled={generating}
                            onClick={() => setKieFormat(v)}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${kieFormat === v ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent/40'}`}
                          >
                            {v.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <div className="flex items-center justify-between gap-2">
                  <Label>Prompt</Label>
                  {isArkxvidsImg && (
                    <span className="text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                      {prompt.length.toLocaleString('id-ID')}/{ARKXVIDS_PROMPT_MAX.toLocaleString('id-ID')}
                    </span>
                  )}
                </div>
                <Textarea
                  rows={4}
                  value={prompt}
                  maxLength={isArkxvidsImg ? ARKXVIDS_PROMPT_MAX : undefined}
                  onChange={(e) => setPrompt(e.target.value)}
                  disabled={generating}
                  placeholder={isArkxvidsImg
                    ? 'Deskripsikan gambar yang diinginkan… sebut referensi sebagai @Image1, @Image2, dst.'
                    : provider === 'nexabot'
                    ? 'Deskripsikan gambar yang diinginkan — mis. "kucing berdiri di atas bulan", "potret wanita di taman bunga"...'
                    : 'Deskripsikan edit yang diinginkan — mis. "ubah latar jadi studio neon", "buat versi kartun", "tambah cahaya dramatis"...'
                  }
                />

                <div className="bg-primary/5 border border-primary/20 rounded-lg p-3 text-xs text-muted-foreground space-y-1">
                  <div className="font-medium text-foreground">💡 ARKX Nxbot Image</div>
                  <div>• <b>Text to Image</b> — cukup tulis prompt</div>
                  {provider === 'nexabot' && user?.role === 'admin' ? (
                    <div>• ⚡ Admin — tanpa potong saldo</div>
                  ) : provider === 'nexabot' ? (
                    <>
                      <div>• 💰 {formatRp(nbWallet?.price ?? NEXABOT_PRICE_FALLBACK)}/gambar dari saldo ARKX Nxbot</div>
                      <div>• 💎 Premium Credit: <b>{premiumCreditStatusLabel(nbWallet)}</b> (0,5/generate; kredit baru berlaku 48 jam — top up di jalur Premium)</div>
                      {nbWallet?.nexavids_unlimited?.active && <div>• ♾️ {nexavidsPackageStatusLabel(nbWallet)} — ARKXVids 2.0 gratis</div>}
                      {nbWallet?.unlimited?.active ? (
                        <div>• ♾️ Unlimited aktif — gratis model reguler ({nexabotRemainingLabel(nbWallet.unlimited)}); ARKXVids 2.0 gratis hanya dengan Paket Unlimited Premium NexaVids 2.0 Rp15.000/hari</div>
                      ) : nbFreeForCurrentModel ? (
                        <div>• 🚀 Premium Booster aktif — GPT Image unlimited ({nexabotRemainingLabel(nbWallet?.booster_unlimited)})</div>
                      ) : (
                        <div>• ♾️ Paket Unlimited tersedia lewat Top Up ARKX Nxbot.</div>
                      )}
                    </>
                  ) : provider === 'freebeat' ? (
                    <>
                      <div>• 🍌 <b>Text to Image</b> — cukup tulis prompt; upload 1 gambar untuk mode <b>edit</b></div>
                      <div>• 💰 Kredit dipotong <b>langsung di akun freebeat Anda</b> (bukan saldo app)</div>
                      <div>• 🎨 {FREEBEAT_IMAGE_MODELS.length} model — Nano Banana 2, Z-Image Turbo (3 kredit), Kling Image V3, Qwen, Wan, Seedream, Flux, GPT-Image</div>
                      {freebeatSpec?.creditsNote && <div>• ℹ️ {freebeatSpec.label}: {freebeatSpec.creditsNote}</div>}
                    </>
                  ) : provider === 'kie' ? (
                    <>
                      <div>• 🖼️ <b>Edit gambar</b> — upload 1 foto referensi, tulis perintah editnya</div>
                      <div>• 💰 {formatRp(kieChargeNow)}/gambar dari saldo Kie AI{kieServerReady ? ' (kunci server)' : ' — atau gratis pakai API key Kie AI sendiri'}</div>
                      <div>• ⚡ Seedream 5.0 — Pro (presisi), Flash (cepat), Lite (ringan); async, hasil beberapa menit</div>
                    </>
                  ) : (
                    <div>• 💰 0.1 kredit/gambar • ♾️ Gratis kalau Unlimited aktif</div>
                  )}
                  {provider !== 'freebeat' && (
                    <div>• ⚠️ Untuk edit gambar, gunakan <b>Riverside</b> atau <b>RunningHub (Kontext)</b></div>
                  )}
                </div>

                <div className="flex flex-col gap-2 pt-2">
                  <Button onClick={handleGenerate} disabled={!canGenerate} loading={generating}>
                    {generating ? 'Memproses...' : !hasActiveKey && provider === 'nexabot' && nexabotServerReady ? 'Generate dengan kunci server' : provider === 'nexabot' && nbFreeForCurrentModel ? 'Generate • Unlimited aktif' : (imgFile ? 'Edit Gambar' : 'Generate Gambar')}
                  </Button>
                  {provider === 'riverside' && (
                    <a
                      href={RIVERSIDE_PLAYGROUND_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-background h-10 px-4 text-sm font-medium hover:bg-accent hover:text-accent-foreground transition-all"
                    >
                      <ExternalLink className="h-4 w-4" />
                      Buka di Riverside Playground
                    </a>
                  )}
                </div>

                {!hasActiveKey && provider !== 'nexabot' && (
                  <div className="text-[11px] text-blue-400 bg-blue-500/10 rounded-lg p-2 border border-blue-500/20">
                    Tambahkan API key <b>{PROVIDER_LABEL[provider]}</b> di halaman <b>Providers</b> untuk bisa generate dari sini.
                  </div>
                )}
                {provider === 'nexabot' && !hasActiveKey && nexabotServerReady && (
                  <div className="text-[11px] text-blue-400 bg-blue-500/10 rounded-lg p-2 border border-blue-500/20">
                    Generate memakai <b>kunci ARKX Nxbot milik server</b> — {formatRp(nbWallet?.price ?? NEXABOT_PRICE_FALLBACK)}/gambar dari saldo, atau gratis selama Unlimited / Premium Booster aktif.
                  </div>
                )}
                {provider === 'kie' && !hasActiveKey && kieServerReady && (
                  <div className="text-[11px] text-blue-400 bg-blue-500/10 rounded-lg p-2 border border-blue-500/20">
                    Generate memakai <b>kunci Kie AI milik server</b> — {formatRp(kieChargeNow)}/gambar dari saldo Kie AI. Top up di halaman Top Up Kie AI.
                  </div>
                )}
                {provider === 'universeai' && (
                  <div className="text-[11px] text-blue-400 bg-blue-500/10 rounded-lg p-2 border border-blue-500/20">
                    Generate memakai <b>kunci server ARKX Studio</b> — {formatRp(uaPriceNow)}/gambar dari saldo ARKX Studio. Top up di halaman Top Up ARKX Studio.
                  </div>
                )}
                {provider === 'muller' && (
                  <div className="text-[11px] text-blue-400 bg-blue-500/10 rounded-lg p-2 border border-blue-500/20">
                    Generate memakai <b>kunci server ARKX Muller</b> — harga live Muller per gambar (1 Kredit = Rp1) dari saldo ARKX Muller (saldo {formatRp(mullerSaldo?.balance ?? 0)}). Top up di halaman <a href="/topup/muller" className="underline">Top Up ARKX Muller</a>.
                  </div>
                )}
              </div>
            </Section>
          </div>

          {/* Image Panel */}
          <div className="lg:col-span-2 space-y-5">
            <Section
              title={isGpt25 || provider === 'universeai' || provider === 'muller' ? '🖼️ Gambar Referensi (Opsional)' : provider === 'nexabot' || isFreebeat ? '🖼️ Gambar (Opsional)' : '🖼️ Gambar Input'}
              sub={isArkxvidsImg ? 'Kosongkan untuk buat gambar dari prompt; upload hingga 10 gambar referensi (@Image1, @Image2, dst.)' : isGpt25 ? 'Kosongkan untuk text-to-image; upload hingga 10 gambar untuk edit dengan model yang dipilih'  : provider === 'universeai' ? 'Opsional — kosongkan untuk text-to-image, upload untuk edit dari referensi' : provider === 'muller' ? 'Sesuai model Muller: kosongkan untuk text-to-image, upload untuk edit/upscale/face swap' : provider === 'nexabot' ? 'Hingga 10 gambar — model premium ARKX Nxbot menerima referensi langsung' : isFreebeat ? 'Upload 1 gambar untuk mode edit — kosongkan untuk Text to Image' : 'Upload 1 gambar untuk diedit'}
              right={
                <button
                  onClick={() => (isGpt25 ? refPickerRef.current : filePickerRef.current)?.click()}
                  className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold border border-border cursor-pointer hover:bg-accent/40"
                >
                  <Upload className="h-4 w-4" /> Upload
                </button>
              }
            >
              <input
                ref={filePickerRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => { if (e.target.files) handleFileChange(e.target.files); e.target.value = '' }}
              />
              <input
                ref={refPickerRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => { addRefFiles(e.target.files); e.target.value = '' }}
              />
              {isGpt25 ? (
                <div className="space-y-3">
                  {refUrls.length === 0 ? (
                    <button
                      onClick={() => refPickerRef.current?.click()}
                      className="w-full p-10 text-sm text-muted-foreground border border-dashed border-border rounded-xl hover:bg-accent/30 transition-all"
                    >
                      <ImagePlus className="h-8 w-8 mx-auto mb-2 opacity-60" />
                      Belum ada gambar referensi — tap untuk pilih (0/{refMax})
                    </button>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {refUrls.map((url, i) => (
                        <div key={url} className="relative rounded-lg overflow-hidden border border-border bg-black/40">
                          <img src={url} alt={`Referensi ${i + 1}`} className="w-full h-24 object-cover" />
                          {!generating && (
                            <button
                              onClick={() => removeRef(i)}
                              className="absolute top-1 right-1 h-6 w-6 grid place-items-center rounded-full bg-black/70 text-white hover:bg-black/90"
                              title="Hapus referensi"
                              aria-label={`Hapus referensi ${i + 1}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      ))}
                      {refUrls.length < refMax && (
                        <button
                          onClick={() => refPickerRef.current?.click()}
                          disabled={generating}
                          className="h-24 grid place-items-center rounded-lg border border-dashed border-border text-muted-foreground hover:bg-accent/30 transition-all"
                          title="Tambah referensi"
                        >
                          <ImagePlus className="h-6 w-6 opacity-60" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="text-xs text-muted-foreground">Referensi <b>{refUrls.length}/{refMax}</b> — ada gambar = mode edit model terpilih; kosong = text-to-image</div>
                </div>
              ) : !imgUrl ? (
                <button
                  onClick={() => filePickerRef.current?.click()}
                  className="w-full p-10 text-sm text-muted-foreground border border-dashed border-border rounded-xl hover:bg-accent/30 transition-all"
                >
                  <ImagePlus className="h-8 w-8 mx-auto mb-2 opacity-60" />
                  {provider === 'nexabot'
                    ? 'ARKX Nxbot tidak mendukung edit gambar — gunakan Riverside untuk edit gambar'
                    : isFreebeat
                      ? 'Opsional — upload untuk mode edit, kosongkan untuk Text to Image'
                      : 'Tap atau tarik gambar untuk diedit'
                  }
                </button>
              ) : (
                <div className="relative rounded-xl overflow-hidden border border-border bg-black/40">
                  <img src={imgUrl} alt="Gambar yang akan diedit" className="w-full max-h-[420px] object-contain" />
                  {!generating && (
                    <button
                      onClick={() => { if (imgUrl) URL.revokeObjectURL(imgUrl); setImgUrl(null); setImgFile(null) }}
                      className="absolute top-2 right-2 h-7 w-7 grid place-items-center rounded-full bg-black/70 text-white hover:bg-black/90"
                      title="Hapus gambar"
                      aria-label="Hapus gambar yang akan diedit"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {generating && (
                    <div className="absolute inset-0 bg-black/50 grid place-items-center">
                      <div className="flex flex-col items-center gap-2">
                        <Loader2 className="h-8 w-8 animate-spin text-primary" />
                        <span className="text-xs text-muted-foreground">Mengedit gambar...</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </Section>

            {/* Log */}
            <Section
              title="📋 Log"
              sub={`Total ${logs.length} entri`}
              right={
                logs.length > 0 ? (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={copyAllLogs}
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-card/60 px-2.5 py-1 text-xs hover:text-foreground hover:border-primary/50 transition"
                      title="Copy semua log"
                    >
                      {logCopied ? <ClipboardCheck className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      {logCopied ? 'Copied!' : 'Copy'}
                    </button>
                    <button
                      onClick={clearLogs}
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-card/60 px-2.5 py-1 text-xs hover:text-destructive hover:border-destructive/50 transition"
                      title="Hapus semua log"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Hapus
                    </button>
                  </div>
                ) : undefined
              }
            >
              <div className="rounded-xl border border-border/60 bg-black/40 p-2 max-h-52 overflow-y-auto overflow-x-hidden text-[11px] font-mono min-w-0">
                {logs.length === 0 ? (
                  <div className="text-muted-foreground px-1 py-2">Belum ada log.</div>
                ) : logs.map((log, i) => (
                  <div key={i} className={`break-all min-w-0 ${
                    log.level === 'error' ? 'text-red-400' :
                    log.level === 'warn' ? 'text-blue-400' :
                    log.level === 'success' ? 'text-emerald-400' :
                    'text-muted-foreground'
                  }`}>
                    [{log.time}] {log.msg}
                  </div>
                ))}
              </div>
            </Section>
          </div>
        </div>

        {/* Gallery */}
        <Section
          title="Gallery Hasil"
          sub="Gambar hasil edit"
          right={
            <div className="flex items-center gap-2 rounded-full border border-border bg-card/50 px-3 py-2">
              <Search className="h-3.5 w-3.5 text-muted-foreground" />
              <input
                value={gallerySearch}
                onChange={(e) => setGallerySearch(e.target.value)}
                placeholder="Cari prompt/model…"
                className="w-40 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
          }
        >
          {filteredGallery.length === 0 ? (
            <EmptyState icon={<ImagePlus className="h-8 w-8" />} title="Belum ada hasil" description="Hasil edit gambar akan muncul di sini" />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {filteredGallery.map((item) => (
                <div key={item.id} className="rounded-xl overflow-hidden border border-border/60 bg-card/40 group">
                  <a href={item.url} target="_blank" rel="noreferrer" className="block relative bg-black/40">
                    <img src={item.url} alt={item.prompt?.slice(0, 80) || 'Hasil edit gambar'} className="w-full h-auto object-contain" loading="lazy" />
                  </a>
                  <div className="p-2 text-[11px] text-muted-foreground space-y-0.5">
                    <div className="truncate" title={item.prompt}>💬 {item.prompt}</div>
                    <div className="truncate">🎙️ {item.model}</div>
                    <div className="flex items-center justify-between gap-1 pt-1">
                      <span className="truncate">{new Date(item.createdAt).toLocaleString()}</span>
                      <span className="flex gap-1 shrink-0">
                        <button onClick={() => downloadItem(item)}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-card/60 px-2 py-1 hover:text-foreground hover:border-primary/50 transition" title="Download">
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => removeGalleryItem(item.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-card/60 px-2 py-1 hover:text-destructive hover:border-destructive/50 transition" title="Hapus">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </PageContent>
  )
}
