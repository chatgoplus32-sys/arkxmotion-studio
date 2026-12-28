import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { PageHeader, PageContent } from '@/components/layout'
import { Section, Button, Select, Label, Textarea, EmptyState, Badge, BalanceBadge } from '@/components/ui'
import { MaintenanceBanner } from '@/components/ui/MaintenanceBanner'
import { Image, Upload, Rocket, Loader2, Trash2, Key, ExternalLink, Download, X, Copy, Check, Eraser, BrainCircuit, Music } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Swipeable } from '@/components/Swipeable'
import { useProviderManager, PROVIDER_CONFIGS, ProviderId, SERVER_MANAGED_PROVIDERS } from '@/stores/providerManager'
import { getSeaviSpec, generateWithSeavi, fetchSeaviBalance, buildSeaviPayload, seaviDurationOptions } from '@/lib/seavi'
import { downloadExternalViaProxy } from '@/lib/downloadExternal'
import { buildPosbotPayload, getPosbotSpec, submitPosbotGeneration, pollPosbotStatus, PosbotJobFailed, POSBOT_MODE_LABELS, posbotModeSummary } from '@/lib/posbot'
import { buildDirghiPayload, getDirghiSpec, submitDirghiGeneration, pollDirghiStatus, DirghiJobFailed, DirghiSubmitError } from '@/lib/dirghi'
import { buildUniverseAiPayload, getUniverseAiParsed, submitUniverseAiGeneration, pollUniverseAiStatus, UniverseAiJobFailed, UniverseAiSubmitError, formatUniverseAiRupiah } from '@/lib/universeai'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { uploadToCatbox, submitRoboneoI2V, pollRoboneoI2V, checkRoboneoBalance, uploadImageForRoboneo,
isRoboneoFormatError, compressVideo, normalizeImage } from '@/lib/roboneo'
import { generateWithFramia } from '@/lib/framia'
import { runLeonardoVideo } from '@/lib/leonardo'
import { leonardoVideoQualityOptions } from '@/lib/leonardo-video'
import { withTokenRotation, detectTokenError } from '@/lib/tokenRotation'
import {
  getActiveTasks,
  addActiveTask,
  removeActiveTask,
  getLogs,
  getResults,
  addBgLog,
  addResult,
  persistResultToR2,
  removeResult,
  clearLogs,
  clearResults,
  registerGenerationController,
  throwIfGenerationStopped,
  isGenerationStopped,
} from '@/lib/backgroundTasks'
import { startBackgroundPolling } from '@/lib/backgroundPolling'
import type { CompletedResult } from '@/lib/backgroundTasks'
import { logGenerationStart, logGenerationComplete, logGenerationFailed } from '@/lib/generationLog'
import { isNotificationDeliveryReady, setNotificationsEnabled, requestNotificationPermission, promptForNotificationsIfNeeded, notifyGenerationComplete } from '@/lib/notify'
import { uploadToCdn } from '@/lib/cdn'
// Label jalur dari modul kecil (tanpa dependensi berat). Mesin watermark
// (chunk ~1 MB) diimpor dinamis di dalam handler klik, bukan saat halaman
// dimuat — halaman tidak butuh mesin itu sampai member menekan tombolnya.
import { cleanupPathLabel } from '@/lib/watermark-labels'
import { parsePremiumBetaBillingName, premiumBetaMediaSlots, premiumBetaCekMedia, premiumBetaModel } from '../../shared/premiumBetaSpec'
import { isLowConfidenceRejection } from '@/lib/watermark-engine'
import { precheckProviderBalance } from '@/lib/balancePrecheck'
import type { NexabotSessionInfo } from '@/lib/nexabot'

import { PROVIDER_MODELS, QUALITY_OPTIONS, RATIOS, MODEL_RATIO_RESTRICTIONS, TEMPLATES, CREATEPULSE_API } from './image-to-video/constants'

import VideoPlayer from './image-to-video/VideoPlayer'
import ModelPicker from './image-to-video/ModelPicker'
import { priceRangeLabel } from './image-to-video/modelPicker'
import { nexabotPathPill } from './image-to-video/nexabotPathPill'
import { fetchNexabotWallet, chargeNexabotWallet, refundNexabotWallet, nexabotRemainingLabel, premiumCreditStatusLabel, nexavidsPackageStatusLabel, nexabotFreeForModel, nexabotPreferServerKey, isPremiumCreditModelName, isPremiumWebModelName, premiumUnitsForModel, NEXABOT_PRICE_FALLBACK, NEXABOT_BOOSTER_COMING_SOON, type NexabotWallet } from '@/lib/nexabotWallet'
import { fetchSeaviWallet, chargeSeaviWallet, refundSeaviWallet } from '@/lib/seaviWallet'
import { fetchPosbotWallet, chargePosbotWallet, refundPosbotWallet, type PosbotWallet } from '@/lib/posbotWallet'
import { fetchDirghiWallet, chargeDirghiWallet, refundDirghiWallet, type DirghiWallet } from '@/lib/dirghiWallet'
import { fetchUniverseAiWallet, chargeUniverseAiWallet, refundUniverseAiWallet, type UniverseAiWallet } from '@/lib/universeaiWallet'
import { normalizeMullerModels, mullerKategori, mullerTersedia, mullerFamily, deteksiDurasiMedia, mullerModes, mullerModeMeta, mullerModelMeta, mullerModeOptions, mullerHargaMulai, mullerVariantPrice, mullerEstimate, mullerTaskId, mullerModels, mullerCreateTask, pollMullerTask, mullerDeduct, mullerRefund, mullerWallet, type MullerModel } from '@/lib/muller'
import {
  MULLER_FILTERS, mullerUxCaraPakai, mullerUxCocok, mullerUxGroups,
  mullerUxHarga, mullerUxInputBadges, mullerUxModeButuh, mullerUxModeLimits,
  mullerUxModeMetaOf, mullerUxModeMinPrice, mullerUxModeOptions,
  mullerUxRatioHint, mullerUxRatioLabel, mullerUxValidate, type MullerFilterId,
} from '@/lib/mullerUx'
import { useCreatepulsePricing, cpModelPrice } from '@/lib/createpulsePricing'
import { isServerKey } from '@/lib/providerServerKey'
import { useProviderPricing, overrideFor } from '@/lib/effectivePricing'
import { formatRp } from '@/lib/payment'
import { useRunninghubPricing, rhModelPrice } from '@/lib/runninghubPricing'
import { runNexabotJobWithSessionFallback } from './image-to-video/nexabotSessionFallback'
import { runWithNexabotThrottleRetry, NexabotResultError, ensureNexabotResultCleaned } from '@/lib/nexabot'
import { friendlyFetchErrorMessage } from '@/lib/nexabotRetry'
import { nbMaxImages, nbValidateMedia, nbLampiranGantiGambar, nbLampiranPasangAudio, nbLampiranPasangVideo, nbLampiranHapusGambar, nbLampiranPangkasBeta, nbLampiranTambahGambar, nbLampiranTambahMedia, type NbLampiran } from '@/lib/nexabotMediaRules'
import {
  ARKXVIDS_DURATION, ARKXVIDS_MEDIA_LIMITS, ARKXVIDS_MODES, ARKXVIDS_PROMPT_MAX,
  ARKXVIDS_PROMPT_PLACEHOLDER, ARKXVIDS_RATIOS, arkxvidsFileKind, arkxvidsIsModelValue,
  arkxvidsJalurAwal, arkxvidsModeMeta, arkxvidsModeOfApiModel, arkxvidsPayloadError,
  arkxvidsValidate, arkxvidsMaxDurationSec, arkxvidsVideoTargetMb,
  type ArkxvidsJalur, type ArkxvidsMode,
} from '@/lib/arkxvids'
import { isProviderCardReady, providerStatusLabel } from '@/lib/providerReadiness'
import {
  OMNI_NXBOT_DURATION, OMNI_NXBOT_MODELS, OMNI_NXBOT_MODES, buildOmniFlashEstafetPayload, omniNxbotCostLabel,
  omniNxbotModeFor, omniNxbotModeMeta, omniNxbotModelMeta, omniNxbotOfValue,
  omniNxbotParseQuality, omniNxbotQualityValue, omniNxbotValidate, omniNxbotValueFor,
  type OmniNxbotCostKind, type OmniNxbotMode, type OmniNxbotModelId,
} from '@/lib/omniflashNxbot'
import {
  SVLABS_GROUPS, svlabsCaraPakai, svlabsInputBadges, svlabsMetaOfValue,
  svlabsModelsInGroup, svlabsRatioHint, svlabsRatioLabel, svlabsValidate,
} from '@/lib/svlabsUx'
import {
  PSBOT_GROUPS, PSBOT_MODE_META, psbotCaraPakai, psbotDefaultMode,
  psbotInputBadges, psbotMetaOfValue, psbotModeLimits, psbotModelsInGroup,
  psbotRatioHint, psbotRatioLabel, psbotValidate,
} from '@/lib/psbotUx'
import type { PosbotMode } from '@/lib/posbot'
import {
  DRGHI_GROUPS, drghiCaraPakai, drghiDefaultMode, drghiInputBadges,
  drghiMetaOfValue, drghiModeButuh, drghiModeLimits, drghiModeMetaOf,
  drghiModelsInGroup, drghiRatioHint, drghiRatioLabel, drghiValidate,
} from '@/lib/drghiUx'
import {
  STUDIO_FILTERS, STUDIO_GROUPS, studioAspects, studioCaraPakai,
  studioCatalog, studioComboPilihan, studioDefaultMode, studioDurations,
  studioHargaPasti, studioInputBadges, studioLolosFilter, studioMetaOfValue,
  studioModeButuh, studioModeLimits, studioModeMetaOf, studioModelsInGroup,
  studioPerSecondRate, studioRatioHint, studioRatioLabel, studioResolutions,
  studioValidate, studioValueFor, type StudioFilterId,
} from '@/lib/studioUx'

// Voice default untuk mode Voice Over ARKX Nxbot — salah satu nama dari daftar
// voice resmi ARKX Nxbot (GET /api/v1/modes → voices).
const NEXABOT_DEFAULT_VOICE = 'Achernar'

// Provider yang tampil di halaman Image to Video.
const I2V_PROVIDER_IDS: ProviderId[] = ['nexabot', 'seavi', 'posbot', 'dirghi', 'universeai', 'muller']

// Bahasa sehari-hari untuk pemilih provider — hindari istilah model/keys mentah.
const I2V_PROVIDER_HINTS: Partial<Record<ProviderId, { tagline: string; recommended?: boolean }>> = {
  nexabot: { tagline: 'Paling mudah untuk pemula — Omni Flash dari teks, foto, bahan gambar, referensi video, sampai lanjutkan video.', recommended: true },
  seavi: { tagline: 'Banyak model populer (Kling, Seedance, Wan) — bayar pakai token, 1–2 token per video.' },
  posbot: { tagline: 'Banyak pilihan model (Grok, Seedance, Wan, Kling, Omni Flash) — bayar saldo Rupiah per video, harga jelas di tiap model.' },
  dirghi: { tagline: 'Grok, Wan video panjang, dan MiniMax H3 5 cara pakai — bayar saldo Rupiah per video, harga jelas di tiap model.' },
  universeai: { tagline: '33 model (Seedance, HappyWAN, Wan, Kling, PixVerse, OmniFlash) — bayar saldo Rupiah, harga persis tampil sebelum generate.' },
  muller: { tagline: 'Katalog model video live dari Muller — bayar saldo Rupiah, harga terlihat di tiap model sebelum generate.' },
}

// Kredit yang ditampilkan ke member untuk model ARKX Nxbot. Model premium
// jalur web: `cr` katalog = kredit upstream (1,5), sedangkan tarif member
// mengikuti Rupiahnya (HappyWAN 45s 2,5 cr, Seedance 2 cr, Kling 1,5 cr —
// premiumUnitsForModel). Kartu model & kisaran harga provider harus memakai
// angka member ini, bukan angka upstream.
function nexabotMemberCredit(m: { cr: number; apiModel?: string }): number {
  return isPremiumWebModelName(m.apiModel) ? premiumUnitsForModel(m.apiModel) / 4 : m.cr
}

export default function ImageToVideoPage() {
  const { keys, routing, fetchMaintenance } = useProviderManager()
  // Harga efektif RunningHub (System Settings admin) — untuk label biaya RH.
  const rhPricing = useRunninghubPricing()

  // ── ARKX Nxbot: session (Unlimited) vs API key (pay-as-you-go) ──
  // Cookie bisa berubah kapan saja karena extension auto-sync, jadi status sesi
  // di-probe ulang tiap nilai cookie berubah.
  const nexabotCookies = keys.nexabot?.find((k) => !!k.cookies)?.cookies || ''
  const [nexabotSession, setNexabotSession] = useState<NexabotSessionInfo | null>(null)
  const [nexabotChecking, setNexabotChecking] = useState(false)

  useEffect(() => {
    if (!nexabotCookies) { setNexabotSession(null); setNexabotChecking(false); return }
    let cancelled = false
    setNexabotChecking(true)
    ;(async () => {
      try {
        const { checkNexabotSession } = await import('@/lib/nexabot')
        const info = await checkNexabotSession(nexabotCookies)
        if (!cancelled) setNexabotSession(info)
      } catch (e: any) {
        if (!cancelled) setNexabotSession({
          ok: false, active: false, unlimited: false, plan: null,
          until: null, untilMs: null, balance: null, telegramId: null, email: null,
          error: e?.message || 'Gagal cek sesi',
        })
      } finally {
        if (!cancelled) setNexabotChecking(false)
      }
    })()
    return () => { cancelled = true }
  }, [nexabotCookies])
  const addToast = useToastStore((s) => s.addToast)
  const { token: authToken, user } = useAuthStore()
  const [cpBalance, setCpBalance] = useState(0)
  // Harga CreatePulse efektif dari server (System Settings → Harga Token & Wallet)
  // dipakai untuk tampilan; angka yang terpotong tetap dari server /deduct.
  const createpulsePricing = useCreatepulsePricing()
  const cpCost = (apiModel?: string) => cpModelPrice(createpulsePricing, apiModel)
  // Wallet ARKX Nxbot user (harga/generate dari server) + status Paket Unlimited
  // (varian Mingguan/Bulanan/Tahunan — mana pun yang sedang aktif).
  const [nbWallet, setNbWallet] = useState<NexabotWallet | null>(null)
  // Kelayakan kunci server ARKX SV labs — dihitung relay dan dikirim lewat /balance,
  // jadi kartu provider tidak menebak dari ada-tidaknya API key.
  const [seaviServerReady, setSeaviServerReady] = useState(false)
  // usage_id pemotongan yang masih bisa di-refund kalau generate gagal.
  const nbChargeRef = useRef<number | null>(null)
  // Token wallet ARKX SV labs user (1 token = Rp 1.700). Null = belum dimuat / tamu.
  const [seaviTokens, setSeaviTokens] = useState<number | null>(null)
  // batch_id pemotongan yang masih bisa di-refund kalau generate gagal.
  const seaviChargeRef = useRef<string | null>(null)
  // usage_id potongan aktif — tiket relay saat member memakai kunci server.
  const seaviChargeIdRef = useRef<number | null>(null)
  // Kelayakan kunci server ARKX PSbot — dihitung relay, dikirim lewat /balance.
  const [posbotServerReady, setPosbotServerReady] = useState(false)
  // Alasan bila belum memenuhi syarat (mis. saldo kosong) — dipakai untuk label kartu.
  const [posbotServerReason, setPosbotServerReason] = useState<string | null>(null)
  // Saldo Rupiah wallet ARKX PSbot user. Null = belum dimuat / tamu.
  const [posbotWallet, setPosbotWallet] = useState<PosbotWallet | null>(null)
  // batch_id + usage_id potongan ARKX PSbot yang masih bisa di-refund bila gagal.
  const posbotChargeRef = useRef<string | null>(null)
  const posbotChargeIdRef = useRef<number | null>(null)
  // Session-only closures retain the original metadata, credential and charge/log IDs.
  const posbotRecoveryRef = useRef<{
    jobCode: string
    run: () => Promise<void>
    fail: (error: Error) => Promise<void>
  } | null>(null)
  const [posbotUnresolved, setPosbotUnresolved] = useState(false)
  const posbotStartingRef = useRef(false)
  const [dirghiServerReady, setDirghiServerReady] = useState(false)
  const [dirghiServerReason, setDirghiServerReason] = useState<string | null>(null)
  const [dirghiWallet, setDirghiWallet] = useState<DirghiWallet | null>(null)
  // ARKX Muller (server-managed): katalog video live + wallet Rupiah (harga live Muller).
  const [mullerSaldo, setMullerSaldo] = useState<{ balance: number; server_key?: { available: boolean; reason?: string } } | null>(null)
  const [mullerCatalog, setMullerCatalog] = useState<MullerModel[]>([])
  // Keadaan katalog live Muller untuk panel langkah 3: loading/kosong/
  // gagal ditampilkan jujur (dengan tombol coba lagi), bukan halaman rusak.
  const [mullerCatalogStatus, setMullerCatalogStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [mullerCatalogTick, setMullerCatalogTick] = useState(0)
  const mullerChargeRef = useRef<number | null>(null)
  const dirghiChargeRef = useRef<string | null>(null)
  const dirghiChargeIdRef = useRef<number | null>(null)
  const dirghiRecoveryRef = useRef<{ taskId: string; run: () => Promise<void>; fail: (error: Error) => Promise<void> } | null>(null)
  const [dirghiUnresolved, setDirghiUnresolved] = useState(false)
  const [dirghiAmbiguous, setDirghiAmbiguous] = useState(false)
  const dirghiAmbiguousRef = useRef(false)
  const dirghiStartingRef = useRef(false)
  const [universeAiServerReady, setUniverseAiServerReady] = useState(false)
  const [universeAiServerReason, setUniverseAiServerReason] = useState<string | null>(null)
  const [universeAiWallet, setUniverseAiWallet] = useState<UniverseAiWallet | null>(null)
  const universeAiChargeRef = useRef<string | null>(null)
  const universeAiChargeIdRef = useRef<number | null>(null)
  // Detik tertagih mode edit HappyWAN: 2× ceil(durasi sumber, maks 45) dari metadata video referensi.
  const [universeAiBilledSeconds, setUniverseAiBilledSeconds] = useState<number | null>(null)
  // Audio referensi ARKX Studio (1 file) — hanya mode yang menerima audio
  // (HappyWAN i2v/edit: opsional). Disimpan terpisah dari refFiles supaya
  // invariant urutan [gambar..., video?] tidak rusak.
  const [universeAiAudioFile, setUniverseAiAudioFile] = useState<File | null>(null)
  const universeAiAudioInputRef = useRef<HTMLInputElement>(null)

  const [imgUrl, setImgUrl] = useState<string | null>(null)
  const [imgFile, setImgFile] = useState<File | null>(null)
  const [startFrameFile, setStartFrameFile] = useState<File | null>(null)
  const [endFrameFile, setEndFrameFile] = useState<File | null>(null)
  const [refFiles, setRefFiles] = useState<File[]>([])
  const [startFrameUrl, setStartFrameUrl] = useState<string | null>(null)
  const [endFrameUrl, setEndFrameUrl] = useState<string | null>(null)
  const [refUrls, setRefUrls] = useState<string[]>([])
  // Cermin sinkron lampiran Nxbot/Beta: handler upload membaca daftar
  // TERBARU dari sini, bukan closure render. Upload foto yang tiba
  // sebelum render audio commit tidak boleh membuang audio avatar
  // (kegagalan live VEED Fabric 2.0 28 Des 2026, dua kali).
  const nbLampiranRef = useRef<NbLampiran>({ files: [], urls: [] })
  useEffect(() => { nbLampiranRef.current = { files: refFiles, urls: refUrls } }, [refFiles, refUrls])
  const pasangNbLampiran = (next: NbLampiran) => {
    nbLampiranRef.current.urls.forEach((u) => {
      if (u.startsWith('blob:') && !next.urls.includes(u)) URL.revokeObjectURL(u)
    })
    nbLampiranRef.current = next
    setRefFiles(next.files)
    setRefUrls(next.urls)
  }
  // Seedance 2.6 Replica (RunningHub): 1-5 gambar referensi karakter + storyboard.
  const [sd26Files, setSd26Files] = useState<File[]>([])
  const [sd26Urls, setSd26Urls] = useState<string[]>([])
  // Provider default: ikuti routing user, tapi jatuh ke provider pertama yang
  // terlihat bila routing menunjuk provider yang disembunyikan.
  const I2V_VISIBLE_FALLBACK: ProviderId = I2V_PROVIDER_IDS[0]
  const providerBiasaAwal: ProviderId = (I2V_PROVIDER_IDS as readonly string[]).includes(routing['image-to-video'] || '')
    ? routing['image-to-video']
    : I2V_VISIBLE_FALLBACK
  // ── Dua jalur yang tegas terpisah ─────────────────────────────────────
  // ARKXVids 2.0 adalah PAKET PREMIUM dengan bar sendiri; model lain tetap
  // di jalur biasa persis seperti sebelumnya. Default halaman dibuka =
  // jalur biasa, kecuali deep-link sah (?jalur=premium / ?model=arkxvids).
  // Mode premium tetap dikodekan sebagai model katalog nb:nvx_<mode> +
  // provider nexabot supaya logika generate/billing yang sudah terbukti
  // tidak berubah — yang dipisah hanya tampilan & cara memilihnya.
  const [jalur, setJalur] = useState<ArkxvidsJalur>(() =>
    arkxvidsJalurAwal(typeof window !== 'undefined' ? window.location.search : ''))
  const isPremiumJalur = jalur === 'premium'
  // Mode premium terakhir yang dipilih member (bertahan saat bolak-balik jalur).
  const [nvMode, setNvMode] = useState<ArkxvidsMode>('t2v')
  // Pilihan jalur biasa terakhir (provider/model/rasio/kualitas) + rasio
  // premium terakhir, supaya pindah jalur tidak mengacak pilihan member.
  const biasaTerakhirRef = useRef<{ provider: ProviderId; model: string; ratio: string; quality: string }>({
    provider: providerBiasaAwal, model: '', ratio: '9:16', quality: 'std',
  })
  const nvRatioTerakhirRef = useRef('16:9')
  const [provider, setProvider] = useState<ProviderId>(isPremiumJalur ? 'nexabot' : providerBiasaAwal)
  const [model, setModel] = useState(isPremiumJalur ? 'nb:nvx_t2v' : '')
  const [ratio, setRatio] = useState(isPremiumJalur ? '16:9' : '9:16')
  const [quality, setQuality] = useState(isPremiumJalur ? String(ARKXVIDS_DURATION.default) : 'std')
  // ARKXVids 2.0: durasi slider 4–30 detik (default 10), bertahan antar mode
  // video dan hilang di mode Generate Image — seperti Premium Generator.
  const [nvDuration, setNvDuration] = useState<number>(ARKXVIDS_DURATION.default)
  // Jalur Premium kini punya dua model: ARKXVids 2.0 (default) dan Seedance
  // 2.5 Flash (API Premium resmi, relay /seedance25flash).
  const [premiumModel, setPremiumModel] = useState<'arkxvids' | 'seedance' | 'beta'>('arkxvids')
  // Seedance premium hanya ditawarkan bila entri katalognya tampil — bisa
  // disembunyikan sementara saat upstream bermasalah (MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA).
  const sd25PremiumTersedia = PROVIDER_MODELS.nexabot.some((m) => String(m.apiModel || '').startsWith('seedance25flash_'))
  // Pilihan terakhir tiap model premium (mode/rasio/kualitas) supaya ganti
  // model premium tidak mengacak pilihan member; prompt satu state bersama
  // dan tidak pernah dihapus saat ganti model/jalur.
  const premiumModelTerakhirRef = useRef<'arkxvids' | 'seedance' | 'beta'>('arkxvids')
  const sd25TerakhirRef = useRef<{ model: string; ratio: string; quality: string }>({
    model: 'nb:sd25f_t2v', ratio: '16:9', quality: '',
  })
  const betaTerakhirRef = useRef<{ model: string; ratio: string; quality: string }>({
    model: '', ratio: '16:9', quality: '',
  })
  const premiumBetaModels = PROVIDER_MODELS.nexabot.filter((m) => String(m.apiModel || '').startsWith('premiumbeta_'))
  // Default audio MATI: uji live 23 Des 2026 menunjukkan t2v 25 dtk dengan audio
  // aktif gagal di upstream, sedangkan audio mati sukses (kredit selalu direfund bila
  // gagal). Toggle tetap tersedia bila member mau mencoba.
  const [sd25Audio, setSd25Audio] = useState(false)
  const nvAttachRef = useRef<HTMLInputElement>(null)
  const omniAttachRef = useRef<HTMLInputElement>(null)
  const [omniExtendBusyId, setOmniExtendBusyId] = useState<string | null>(null)
  // ARKX PSbot: mode aktif (t2v/i2v/sfv/f2f/r2v) untuk model yang mendukung >1 mode.
  const [posbotMode, setPosbotMode] = useState('')
  const [svSearch, setSvSearch] = useState('')
  const [psSearch, setPsSearch] = useState('')
  const [dgSearch, setDgSearch] = useState('')
  const [stSearch, setStSearch] = useState('')
  const [stFilter, setStFilter] = useState<StudioFilterId>('semua')
  const [muSearch, setMuSearch] = useState('')
  const [muFilter, setMuFilter] = useState<MullerFilterId>('semua')
  const [dirghiMode, setDirghiMode] = useState('')
  const [mullerMode, setMullerMode] = useState('')
  const [mullerDuration, setMullerDuration] = useState('')
  const [mullerResolution, setMullerResolution] = useState('')
  const [mullerAspect, setMullerAspect] = useState('')
  const [mullerImages, setMullerImages] = useState<Array<{ file: File; url: string }>>([])
  const [mullerVideo, setMullerVideo] = useState<{ file: File; url: string } | null>(null)
  const [mullerAudio, setMullerAudio] = useState<{ file: File; url: string } | null>(null)
  const [mullerMediaDurasi, setMullerMediaDurasi] = useState<{ video?: number; audio?: number }>({})
  const [tplIdx, setTplIdx] = useState(0)
  const [prompt, setPrompt] = useState('')
  const [results, setResults] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('createpulse.results')
      if (saved) {
        const parsed: string[] = JSON.parse(saved)
        // blob: URL mati setelah reload → buang agar tak request ERR_FILE_NOT_FOUND
        return parsed
          .filter((url) => typeof url === 'string' && (url.startsWith('http') || url.startsWith('/')))
          .map((url) =>
            url.startsWith('http') ? url : `https://createpulse.online${url}`
          )
      }
      return []
    } catch {
      return []
    }
  })
  const [galleryItems, setGalleryItems] = useState<CompletedResult[]>(() => {
    try {
      return getResults().filter((r) => r.page === 'image-to-video')
    } catch {
      return []
    }
  })
  const [galleryFilter, setGalleryFilter] = useState<string>('all')
  const [gallerySearch, setGallerySearch] = useState('')
  const [showPreview, setShowPreview] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [status, setStatus] = useState({ show: false, text: '', pct: 0, time: '' })
  const [compressDialog, setCompressDialog] = useState<{ msg: string; pct?: number } | null>(null)
  const [generating, setGenerating] = useState(() => getActiveTasks().filter((t) => t.page === 'image-to-video').length > 0)
  const [logs, setLogs] = useState<Array<{ time: string; msg: string; level: string }>>(() => getLogs())
  const generatingRef = useRef(false)
  const successRef = useRef(false)

  const addLog = (msg: string, level: 'debug' | 'info' | 'warn' | 'error' | 'success' = 'info', provider?: string) => {
    addBgLog(msg, level, provider)
    setLogs(getLogs())
  }

  const inputRef = useRef<HTMLInputElement>(null)
  const startFrameRef = useRef<HTMLInputElement>(null)
  const endFrameRef = useRef<HTMLInputElement>(null)
  const refInputRef = useRef<HTMLInputElement>(null)
  const videoRefInputRef = useRef<HTMLInputElement>(null)
  const seaviAudioInputRef = useRef<HTMLInputElement>(null)
  const sd26InputRef = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)

  const [notifEnabled, setNotifEnabled] = useState(() => isNotificationDeliveryReady())

  const toggleNotifications = async () => {
    if (!notifEnabled) {
      const granted = await requestNotificationPermission()
      if (granted) {
        setNotificationsEnabled(true)
        setNotifEnabled(true)
        addToast('Notifikasi diaktifkan', 'success')
      } else {
        addToast('Izin notifikasi belum diberikan — cek pengaturan browser', 'error')
      }
    } else {
      setNotificationsEnabled(false)
      setNotifEnabled(false)
      addToast('Notifikasi dimatikan', 'info')
    }
  }

  const [cdnUploading, setCdnUploading] = useState<Record<string, boolean>>({})
  const [cdnUrls, setCdnUrls] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem('arkxmotion_cdn_urls') || '{}')
    } catch { return {} }
  })

  const handleCdnUpload = async (itemId: string, videoUrl: string) => {
    setCdnUploading((prev) => ({ ...prev, [itemId]: true }))
    const result = await uploadToCdn(videoUrl)
    setCdnUploading((prev) => ({ ...prev, [itemId]: false }))

    if (result.ok && result.url) {
      setCdnUrls((prev) => {
        const next = { ...prev, [itemId]: result.url! }
        localStorage.setItem('arkxmotion_cdn_urls', JSON.stringify(next))
        return next
      })
      addToast('Video di-upload ke CDN ✓', 'success')
    } else {
      addToast(`Gagal upload ke CDN: ${result.error}`, 'error')
    }
  }

  const handleCopyCdnUrl = (url: string) => {
    navigator.clipboard.writeText(url)
    addToast('Link CDN disalin!', 'success')
  }

  // ── Hapus watermark sekali klik dari galeri ────────────────────────
  // Tangga yang SAMA dengan halaman Watermark Remover (lib/auto-watermark):
  // mesin AI resmi di iframe → pola Gemini exact → area kanan-bawah.
  const [wmBusy, setWmBusy] = useState<Record<string, { pct: number; stage: string }>>({})
  const [wmRefused, setWmRefused] = useState<Record<string, boolean>>({})
  const wmBusyRef = useRef<Set<string>>(new Set())

  const nameHintFor = (prompt?: string) => (prompt || 'video').slice(0, 40).replace(/[^\w-]+/g, '_') || 'video'

  const fetchItemVideo = async (url: string): Promise<Blob> => {
    if (url.startsWith('blob:') || url.startsWith('/')) {
      const res = await fetch(url)
      if (!res.ok) throw new Error('Gagal membaca video')
      return res.blob()
    }
    // URL eksternal: coba langsung (CORS), lalu proxy same-origin.
    try {
      const res = await fetch(url)
      const ct = (res.headers.get('content-type') || '').toLowerCase()
      if (res.ok && !ct.includes('html')) return await res.blob()
    } catch { /* CORS — lanjut proxy */ }
    const res = await fetch(`/api/public/video-proxy?url=${encodeURIComponent(url)}`)
    if (!res.ok) throw new Error('Gagal mengunduh video sumber')
    return res.blob()
  }

  const downloadCleanVideo = (blob: Blob, nameHint: string) => {
    const out = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = out
    a.download = `${nameHint}-nowm.mp4`
    document.body.appendChild(a)
    a.click()
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(out) }, 10000)
  }

  const handleRemoveWatermark = async (item: { id: string; url: string; prompt?: string }) => {
    if (wmBusyRef.current.has(item.id)) return
    wmBusyRef.current.add(item.id)
    const setStage = (stage: string, pct: number) =>
      setWmBusy((prev) => ({ ...prev, [item.id]: { pct: Math.round(pct), stage } }))
    setStage('Mengunduh video…', 0)
    // Unduh chunk mesin watermark paralel dengan unduhan video sumber.
    const watermarkMod = import('@/lib/auto-watermark')
    try {
      const blob = await fetchItemVideo(item.url)
      if (blob.size < 1024) throw new Error('Gagal mengunduh video sumber')

      const nameHint = nameHintFor(item.prompt)
      const file = new File([blob], `${nameHint}.mp4`, { type: blob.type || 'video/mp4' })
      const { autoRemoveWatermarkFromVideo } = await watermarkMod
      const { blob: clean, frames, via, engineRefused } = await autoRemoveWatermarkFromVideo(file, {
        onProgress: setStage,
        onNotice: (message, tone) => addToast(message, tone),
      })
      setWmRefused((prev) => ({ ...prev, [item.id]: engineRefused }))
      downloadCleanVideo(clean, nameHint)
      addToast(`🧽 Watermark dibersihkan (${cleanupPathLabel(via)}, ${frames} frame) — video bersih diunduh`, 'success')
    } catch (e: any) {
      addToast(`Gagal hapus watermark: ${e?.message || e}`, 'error')
    } finally {
      wmBusyRef.current.delete(item.id)
      setWmBusy((prev) => { const next = { ...prev }; delete next[item.id]; return next })
    }
  }

  // Mesin kurang yakin dengan posisi watermarknya. Ekspor paksa bisa lebih
  // buruk dari video asal, jadi hanya jalan kalau member menekan ini sendiri.
  const handleForceEngine = async (item: { id: string; url: string; prompt?: string }) => {
    if (wmBusyRef.current.has(item.id)) return
    wmBusyRef.current.add(item.id)
    const setStage = (stage: string, pct: number) =>
      setWmBusy((prev) => ({ ...prev, [item.id]: { pct: Math.round(pct), stage } }))
    setStage('Mengunduh video…', 0)
    const watermarkMod = import('@/lib/auto-watermark')
    try {
      const blob = await fetchItemVideo(item.url)
      const nameHint = nameHintFor(item.prompt)
      const file = new File([blob], `${nameHint}.mp4`, { type: blob.type || 'video/mp4' })
      const { cleanVideoWatermarkWithEngine } = await watermarkMod
      const { blob: clean, frames } = await cleanVideoWatermarkWithEngine(file, { allowLowConfidence: true, onProgress: setStage })
      downloadCleanVideo(clean, nameHint)
      addToast(`🧽 Mesin AI memaksa ekspor (${frames ?? 0} frame) — video diunduh`, 'success')
    } catch (e: any) {
      if (isLowConfidenceRejection(e)) addToast('ℹ️ Mesin AI tetap tidak yakin — tidak ada file baru dibuat.', 'info')
      else addToast(`Mesin AI gagal: ${String(e?.message || e).slice(0, 120)}`, 'error')
    } finally {
      wmBusyRef.current.delete(item.id)
      setWmBusy((prev) => { const next = { ...prev }; delete next[item.id]; return next })
    }
  }

  useEffect(() => {
    fetchMaintenance()
  }, [fetchMaintenance])

  useEffect(() => {
    // Jangan persist blob: URL — hanya hidup di sesi dokumen ini
    const persistable = results.filter((u) => typeof u === 'string' && (u.startsWith('http') || u.startsWith('/')))
    if (persistable.length !== results.length) {
      try {
        const saved = JSON.parse(localStorage.getItem('createpulse.results') || '[]')
        if (Array.isArray(saved) && saved.some((u: any) => typeof u === 'string' && u.startsWith('blob:'))) {
          localStorage.setItem('createpulse.results', JSON.stringify(persistable))
          return
        }
      } catch {}
    }
    localStorage.setItem('createpulse.results', JSON.stringify(persistable))
  }, [results])

  useEffect(() => {
    startBackgroundPolling()

    const sync = () => {
      setLogs(getLogs())
      const bgResults = getResults()
      if (bgResults.length > 0) {
        setResults((prev) => {
          const existing = new Set(prev)
          const newUrls = bgResults.map((r) => r.url).filter((u) => !existing.has(u))
          return newUrls.length > 0 ? [...newUrls, ...prev] : prev
        })
      }
    }

    window.addEventListener('arkxmotion-tasks-changed', sync)
    return () => window.removeEventListener('arkxmotion-tasks-changed', sync)
  }, [])

  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  const handleDownload = useCallback(async (url: string, index: number, itemId?: string) => {
    if (itemId) setDownloadingId(itemId)
    try {
      // Detect extension from URL
      let ext = 'mp4'
      if (url.includes('.webm')) ext = 'webm'
      else if (url.includes('.mov')) ext = 'mov'
      else if (url.includes('.png')) ext = 'png'
      else if (url.includes('.jpg') || url.includes('.jpeg')) ext = 'jpg'
      const filename = `video-${Date.now()}-${index}.${ext}`

      // Blob URL: download directly (no proxy needed)
      if (url.startsWith('blob:')) {
        console.log('[download] blob URL detected, downloading directly')
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        return
      }

      // Try DIRECT browser fetch first — host COS RunningHub mengirim ACAO:* dan
      // jalur browser→COS jauh lebih cepat daripada browser→VPS→COS (proxy slow ~0,3 MB/s).
      const isExternal = /^https?:\/\//i.test(url) && !url.includes(window.location.origin)
      if (isExternal) {
        // 1) Unduh streaming lewat proxy dengan attachment → browser simpan
        //    langsung ke disk (tanpa buffer seluruh file di memori; ini jalur
        //    yang membuat video besar / Motion Control gagal di ponsel).
        const viaProxy = await downloadExternalViaProxy(url, filename)
        if (viaProxy) return
        let blob: Blob | null = null
        // 2) Fallback: direct fetch blob (pernah buffer memori)
        try {
          console.log('[download] direct fetch:', url.slice(0, 100))
          const res = await fetch(url)
          const ct = (res.headers.get('content-type') || '').toLowerCase()
          if (res.ok && !ct.includes('html') && !ct.includes('json')) {
            const b = await res.blob()
            if (b.size >= 1024) blob = b
          }
        } catch {
          // CORS / jaringan gagal → lanjut proxy
        }
        // 3) Fallback: proxy VPS → blob (lama; paling lambat terhadap memori)
        if (!blob) {
          try {
            const proxyUrl = `/api/public/video-proxy?url=${encodeURIComponent(url)}`
            console.log('[download] proxy fetch:', proxyUrl.slice(0, 120))
            const res = await fetch(proxyUrl)
            const contentType = res.headers.get('content-type') || ''
            if (res.ok && (contentType.includes('video') || contentType.includes('octet-stream'))) {
              const b = await res.blob()
              if (b.size >= 1024) blob = b
            }
          } catch {
            // fallthrough
          }
        }
        if (blob) {
          const blobUrl = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = blobUrl
          a.download = filename
          document.body.appendChild(a)
          a.click()
          // Delay revoke to ensure download starts
          setTimeout(() => {
            document.body.removeChild(a)
            URL.revokeObjectURL(blobUrl)
          }, 1000)
          return
        }
        // 4) Semua gagal — tautan langsung (bila disalahkan jadi tab baru)
        console.error('[download] proxy streaming & blob failed, opening url')
        window.open(url, '_blank')
        return
      } else {
        // Same-origin: download directly
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
      }
    } catch (err) {
      console.error('[download] error:', err)
      window.open(url, '_blank')
    } finally {
      setDownloadingId(null)
    }
  }, [])

  const priceTick = useProviderPricing()
  // Harga efektif ARKX SV labs (token) & ARKX PSbot (Rp) dari System Settings — cache 60 detik;
  // `priceTick` memicu re-render begitu data /api/public/pricing masuk sehingga
  // angka di menu model ikut berubah tanpa reload.
  const models = useMemo(() => {
    if (provider === 'muller') {
      // Urut per keluarga lalu nama supaya daftar 30+ model tidak acak.
      return mullerCatalog
        .map((m) => ({ value: m.id, label: m.name || m.id, cr: mullerHargaMulai(m), provider: 'muller' as ProviderId, apiModel: m.id, upstreamModel: undefined, family: mullerFamily(m).key, familyLabel: mullerFamily(m).label, estimate: mullerEstimate(m) }))
        .sort((a, b) => a.familyLabel.localeCompare(b.familyLabel) || a.label.localeCompare(b.label))
    }
    const base = PROVIDER_MODELS[provider] || []
    if (provider !== 'posbot' && provider !== 'seavi' && provider !== 'dirghi') return base
    return base.map((m) => {
      const id = m.apiModel || m.value.split(':')[1] || m.value
      const ov = overrideFor(provider as 'posbot' | 'seavi' | 'dirghi', id)
      return ov == null ? m : { ...m, cr: ov }
    })
    // priceTick memicu recompute dari cache terbaru
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, priceTick, mullerCatalog])
  const currentModel = models.find((m) => m.value === model) || models[0]
  // ARKX Nxbot Omni Flash 1.2 — 4 jenis mengikuti nexabot.id/video-generator:
  const isNb = provider === 'nexabot'
  // ARKX SV labs: mode input dipandu SEAVI_MODELS (gambar multi, video & audio referensi).
  const isSeavi = provider === 'seavi'
  const seaviSpec = isSeavi && currentModel ? getSeaviSpec(currentModel.apiModel || '') : undefined
  // ARKX PSbot: tarif dalam Rupiah; spesifikasi model menentukan media yang wajib.
  const isPosbot = provider === 'posbot'
  const posbotSpec = isPosbot && currentModel
    ? getPosbotSpec(currentModel.apiModel || model.replace(/^pb:/, ''))
    : undefined
  const posbotModes = posbotSpec?.modes ?? []
  const posbotImageMax = posbotSpec
    ? (posbotSpec.imageMode === 'none' ? 0 : posbotSpec.imageMode === 'single' ? 1 : posbotSpec.imageMax ?? 0)
    : 0
  const posbotImageMin = posbotSpec
    ? (posbotSpec.imageMode === 'none' ? 0 : posbotSpec.imageMin ?? (posbotSpec.imageMode === 'single' ? 1 : 0))
    : 0
  const posbotVideoOk = !!posbotSpec && posbotSpec.videoMode !== 'none'
  const isDirghi = provider === 'dirghi'
  const dirghiSpec = isDirghi && currentModel ? getDirghiSpec(currentModel.apiModel || model.replace(/^dg:/, '')) : undefined
  const dirghiModeSpec = dirghiSpec?.modes.find((m) => m.id === dirghiMode) || dirghiSpec?.modes[0]
  const dirghiImageMin = dirghiModeSpec?.imageMin ?? 0
  const dirghiImageMax = dirghiModeSpec?.imageMax ?? 0
  const dirghiVideoMax = !dirghiModeSpec || dirghiModeSpec.video === 'none' ? 0 : dirghiModeSpec.videoMax ?? 1
  const dirghiVideoRequired = dirghiModeSpec?.video === 'required'
  const dirghiVideoUrls = refFiles.flatMap((f, i) => f.type.startsWith('video/') ? [refUrls[i]] : [])
  const isUniverseAi = provider === 'universeai'
  const universeAiParsed = isUniverseAi && currentModel ? getUniverseAiParsed(currentModel.value) : null
  const universeAiImageMin = universeAiParsed?.mode.minImages ?? 0
  const universeAiImageMax = universeAiParsed?.mode.maxImages ?? 0
  const universeAiVideoRequired = universeAiParsed?.mode.video === 'required'
  const universeAiVideoOptional = universeAiParsed?.mode.video === 'optional'
  const universeAiVideoMax = universeAiVideoRequired || universeAiVideoOptional ? 1 : 0
  const universeAiAudioRequired = universeAiParsed?.mode.audio === 'required'
  // Dashboard API selalu menampilkan zona video/audio yang didukung model
  // (semua mode) — mode lain yang menerima video/audio dipakai untuk
  // tombol pindah mode saat mode aktif tidak menerimanya.
  const universeAiVideoModeLain = universeAiParsed?.spec.modes.find((m) => m.video === 'required' && m.value !== universeAiParsed.mode.value)
    || universeAiParsed?.spec.modes.find((m) => m.video === 'optional' && m.value !== universeAiParsed.mode.value)
  const universeAiAudioModeLain = universeAiParsed?.spec.modes.find((m) => m.audio && m.value !== universeAiParsed.mode.value)
  const universeAiAudioOptional = universeAiParsed?.mode.audio === 'optional'
  const universeAiAudioMax = universeAiAudioRequired || universeAiAudioOptional ? 1 : 0
  const universeAiVideoUrls = refFiles.flatMap((f, i) => f.type.startsWith('video/') ? [refUrls[i]] : [])
  const isMuller = provider === 'muller'
  const mullerObj = isMuller && currentModel ? mullerCatalog.find((m) => m.id === (currentModel.apiModel || model)) || null : null
  const mullerModeSpec = mullerObj ? mullerModeMeta(mullerObj, mullerMode || undefined) : null
  const mullerMetaAll = mullerObj ? mullerModelMeta(mullerObj) : null
  const mullerModeOpts = mullerObj && mullerModeSpec ? mullerModeOptions(mullerObj, mullerModeSpec.mode) : { durations: [] as number[], resolutions: [] as string[] }
  const mullerDurationEff = mullerDuration ? Number(mullerDuration) : (typeof mullerObj?.raw.default_duration === 'number' ? mullerObj.raw.default_duration : mullerModeOpts.durations[0])
  const mullerResolutionEff = mullerResolution || (typeof mullerObj?.raw.default_resolution === 'string' ? mullerObj.raw.default_resolution : undefined) || mullerModeOpts.resolutions[0]
  const universeAiIsEdit = !!(universeAiParsed && universeAiParsed.spec.editMode === universeAiParsed.mode.value)
  const seaviImageMax = seaviSpec ? (seaviSpec.imageMode === 'none' ? 0 : seaviSpec.imageMode === 'single' ? 1 : seaviSpec.imageMax ?? 0) : 0
  const seaviVideoMode = seaviSpec ? seaviSpec.videoMode : 'none'
  const nbApiModel = isNb ? (currentModel?.apiModel || 't2v') : ''
  // Seedance 2.0 Replica (RunningHub): gambar + prompt storyboard → video.
  const isRhSeedance = provider === 'runninghub' && currentModel?.apiModel === 'seedance2'
  // Seedance 2.6 Replica (RunningHub): 1-5 gambar referensi karakter + storyboard → video.
  const isRhSeedance26 = provider === 'runninghub' && currentModel?.apiModel === 'seedance26'
  // Harga RunningHub efektif dari System Settings (admin).
  const rhAction = isRhSeedance ? 'submit-seedance2' : isRhSeedance26 ? 'submit-seedance2.6' : 'submit-h3-i2v'
  const rhCost = rhModelPrice(rhPricing, rhAction)
  const SD26_MAX_IMAGES = 5
  const isNbT2V = isNb && nbApiModel === 't2v'
  const isNbSFV = isNb && nbApiModel === 'sfv'
  const isNbI2V = isNb && (nbApiModel === 'i2v' || nbApiModel === 'veo_i2v' || nbApiModel === 'nexavids_i2v' || nbApiModel === 'happywan45_i2v' || nbApiModel === 'seedance25flash_i2v' || nbApiModel === 'seedance26flash_i2v')
  const isNbVeo = isNb && (nbApiModel === 'veo_t2v' || nbApiModel === 'veo_i2v')
  const isNbR2V = isNb && (nbApiModel === 'r2v' || nbApiModel === 'nexavids_r2v' || nbApiModel === 'happywan45_r2v' || nbApiModel === 'seedance25flash_r2v' || nbApiModel === 'seedance26flash_r2v')
  const isNbOmniFlash = isNb && nbApiModel === 'r2v'
  // Model premium jalur web Premium Generator (sesi cookie, 1,5 Premium
  // Credit): HappyWan 45s / Seedance 2.5 Flash / Kling Motion Control 3.0.
  const isNbPremiumWeb = isNb && isPremiumWebModelName(nbApiModel)
  const isNbKlingMotion = isNb && nbApiModel === 'klingmotion3_motion'
  const isNbPremiumWebT2V = isNbPremiumWeb && nbApiModel.endsWith('_t2v')
  const isNbPremiumBeta = isNb && nbApiModel.startsWith('premiumbeta_')
  const nbBetaMode = isNbPremiumBeta ? nbApiModel.split('_').pop() || 't2v' : ''
  const nbBetaModeLabel = ({ t2v: 'Text to Video', i2v: 'Image to Video', r2v: 'Reference to Video', v2v: 'Video to Video', extend: 'Extend Video', motion: 'Motion Control', a2v: 'Audio to Video', avatar: 'Avatar' } as Record<string, string>)[nbBetaMode] || nbBetaMode.toUpperCase()
  const nbBetaSpec = isNbPremiumBeta ? parsePremiumBetaBillingName(nbApiModel) : null
  const nbBetaPromptOpsional = !!nbBetaSpec && nbBetaSpec.model.promptMode !== 'required'
  const nbBetaSlots = nbBetaSpec ? premiumBetaMediaSlots(nbBetaSpec.model, nbBetaMode) : []
  const nbBetaMaksKind = (kind: string) => nbBetaSlots.filter((x) => x.kind === kind).reduce((n, x) => n + x.max, 0)
  const nbBetaButuhAudio = nbBetaMaksKind('audio') > 0
  const nbBetaSlotLabel = nbBetaSlots.map((x) => `${x.label} ${x.min > 0 ? '(wajib)' : `(opsional${x.max > 1 ? `, maks ${x.max}` : ''})`}`).join(' · ')
  const nbAudioFiles = refFiles.filter((f) => f.type.startsWith('audio/'))
  // NexaVids 2.0 Premium: apiModel nexavids_<mode> — mode efektifnya
  // t2v/i2v/r2v/extend yang sama dengan jalur Omni di halaman ini.
  // Panel premium hanya hidup di jalur Premium — di jalur biasa entri
  // ARKXVids tidak tampil di picker mana pun (lihat filter ModelPicker).
  const isNbNexavids = isPremiumJalur && isNb && nbApiModel.startsWith('nexavids_')
  // ARKXVids 2.0: satu model, mode aktif dari apiModel katalog (nexavids_*).
  const nvModeUi: ArkxvidsMode = arkxvidsModeOfApiModel(nbApiModel) || 't2v'
  const nvMeta = arkxvidsModeMeta(nvModeUi)
  // Batas durasi render nyata upstream per mode (i2v maks 20 dtk — audit
  // live 25 Des 2026: minta 30 dtk, file jadi 20 dtk).
  const nvMaxDurasi = arkxvidsMaxDurationSec(nvModeUi)
  useEffect(() => {
    if (nvDuration > nvMaxDurasi) {
      setNvDuration(nvMaxDurasi)
      setQuality(String(nvMaxDurasi))
    }
  }, [nvModeUi, nvDuration, nvMaxDurasi])
  const nvImageFiles = refFiles.filter((f) => f.type.startsWith('image/'))
  const nvVideoFiles = refFiles.filter((f) => f.type.startsWith('video/'))
  // Alasan generate belum bisa jalan (prompt/media) — tampil di dekat tombol
  // Generate dan memblokir klik, jauh sebelum saldo dipotong.
  const nvValidationError = isNbNexavids
    ? arkxvidsValidate(nvModeUi, prompt, nvImageFiles, nvVideoFiles, nvDuration)
    : null
  // Saldo jalur Premium: dibayar Premium Credit 0,5 ATAU saldo Rupiah Rp500
  // (logika billing yang ada) — bukan gratis oleh Paket Unlimited/Booster.
  const nvSaldoPremium = nbWallet?.premium_credits ?? 0
  const nvSaldoRupiah = nbWallet?.balance ?? 0
  const nvPaketAktif = !!nbWallet?.nexavids_unlimited?.active
  const nvSaldoCukup = user?.role === 'admin' || nvPaketAktif || nvSaldoPremium >= 0.5 || nvSaldoRupiah >= 500
  // ── Omni Flash khusus ARKX Nxbot (jalur Biasa) ─────────────────────
  // Ritme: pilih model AI → mode → ukuran/kualitas → lampirkan →
  // prompt → periksa & buat. Hanya hidup di jalur Biasa + provider
  // nexabot + value katalog Omni; provider lain & jalur Premium
  // memakai alur lama persis seperti sebelumnya.
  const omniOf = !isPremiumJalur && isNb ? omniNxbotOfValue(model) : null
  const isOmniNxbot = !!omniOf
  const omniModelId: OmniNxbotModelId = omniOf?.modelId || 'flash'
  const omniMode: OmniNxbotMode = omniOf?.mode || 't2v'
  const omniModelMeta = omniNxbotModelMeta(omniModelId)
  const omniMeta = omniNxbotModeMeta(omniMode)
  const omniImageFiles = refFiles.filter((f) => f.type.startsWith('image/'))
  const omniVideoFiles = refFiles.filter((f) => f.type.startsWith('video/'))
  const omniQualityParsed = omniNxbotParseQuality(quality)
  const omniHargaRp = nbWallet?.price ?? NEXABOT_PRICE_FALLBACK
  const omniCostKind: OmniNxbotCostKind = user?.role === 'admin'
    ? 'admin'
    : nexabotFreeForModel(nbWallet, nbApiModel)
      ? 'unlimited'
      : !authToken && (keys.nexabot?.some((k) => k.status !== 'invalid' && k.status !== 'expired') || false)
        ? 'api-key-sendiri'
        : 'saldo'
  const omniCostLabel = omniCostKind === 'unlimited' && !nbWallet?.unlimited?.active
    ? 'Gratis · Premium Booster'
    : omniNxbotCostLabel(omniCostKind, omniHargaRp)
  const omniSaldoCukup = omniCostKind !== 'saldo' || (nbWallet?.balance ?? 0) >= omniHargaRp
  const omniValidationError = isOmniNxbot
    ? omniNxbotValidate(omniMode, prompt, omniImageFiles.length, omniVideoFiles.length)
    : null
  // Apakah generate mode ini sedang bebas potongan saldo? Unlimited reguler
  // membebaskan semua mode; Premium Booster membebaskan Omni Flash 1.2
  // (t2v/sfv/i2v/r2v/extend), Omni Lama 10s, dan GPT Image.
  // Server tetap satu-satunya yang memotong saldo; flag ini hanya mencegah UI
  // menolak job yang sebenarnya gratis (saldo 0 + pass aktif).
  const nbFreeForCurrentMode = isNb && nexabotFreeForModel(nbWallet, nbApiModel)
  const nbVideoIdx = refFiles.findIndex((f) => f.type.startsWith('video/'))
  const nbVideoUrl = nbVideoIdx >= 0 ? refUrls[nbVideoIdx] ?? null : null
  // ARKX SV labs: audio referensi (Seedance 2.5 & gemini omni — spec.audio).
  const seaviAudioIdx = refFiles.findIndex((f) => f.type.startsWith('audio/'))
  const seaviAudioUrl = seaviAudioIdx >= 0 ? refUrls[seaviAudioIdx] ?? null : null
  // Gambar input = semua refUrls sebelum non-gambar pertama (invariant:
  // [gambar..., video?, audio?] — gambar selalu kontigu di depan).
  const firstNonImageIdx = refFiles.findIndex((f) => f && !f.type.startsWith('image/'))
  const nbImageUrls = firstNonImageIdx >= 0 ? refUrls.slice(0, firstNonImageIdx) : refUrls

  const hasImgFile = !!imgFile
  const qualityOptions = useMemo(() => {
    const providerQualities = QUALITY_OPTIONS[provider] || QUALITY_OPTIONS.createpulse
    const leonardoDynamicOptions = provider === 'leonardo' && model ? leonardoVideoQualityOptions(model, ratio) : []
    let opts = provider === 'leonardo'
      ? leonardoDynamicOptions.map((opt) => ({
          value: opt.value,
          label: opt.label,
          mult: 1,
          duration: opt.seconds,
          cr: opt.cr,
          sizeTier: opt.tierId as string,
          resolution: undefined as string | undefined,
          sound: opt.audio ? 'on' : undefined,
        }))
      : (providerQualities[model] || providerQualities.default || [])
    // Veo I2V only supports 8 seconds
    if (provider === 'firefly' && model.includes('veo') && hasImgFile) {
      opts = opts.filter((q) => q.duration === 8)
    }
    // ARKX SV labs: opsi durasi SELALU dari spesifikasi model provider (satu
    // sumber) — bukan daftar duplikat di katalog yang bisa melenceng.
    if (provider === 'seavi' && seaviSpec) {
      const dariSpec = seaviDurationOptions(seaviSpec)
      if (dariSpec.length > 0) opts = dariSpec
    }
    return opts
  }, [provider, model, ratio, hasImgFile, seaviSpec])
  const currentQuality = qualityOptions.find((q) => q.value === quality) || qualityOptions[0]
  // ── Jalur Premium · Seedance 2.5 Flash: opsi dari katalog durasi/resolusi ──
  const sd25PremiumOpts = QUALITY_OPTIONS.nexabot[model] || []
  const sd25PremiumRes = String(currentQuality?.resolution || '480')
  const sd25PremiumResolutions = [...new Set(sd25PremiumOpts.map((q) => String(q.resolution || '480')))]
  const sd25PremiumDurations = sd25PremiumOpts
    .filter((q) => String(q.resolution || '480') === sd25PremiumRes)
    .map((q) => q.duration)
  const isSd25Premium = isPremiumJalur && premiumModel === 'seedance'
  const sd25ModeUi = model === 'nb:sd25f_i2v' ? 'i2v' : model === 'nb:sd25f_r2v' ? 'r2v' : 't2v'
  const sd25ImageCount = refFiles.filter((f) => f.type.startsWith('image/')).length
  const sd25SaldoCukup = user?.role === 'admin' || nvSaldoPremium >= 2 || nvSaldoRupiah >= 2000
  // Alasan belum bisa generate Seedance — tampil di ringkasan langkah 6,
  // sebelum saldo dipotong (validasi submit tetap di validateGenerate).
  const sd25ValidationError = !isSd25Premium ? null
    : !prompt.trim() ? 'Tulis prompt dulu di langkah 5.'
    : prompt.trim().length > 2500 ? 'Prompt maksimal 2.500 karakter — pendekkan dulu di langkah 5.'
    : sd25ModeUi !== 't2v' && sd25ImageCount < 1 ? 'Mode ini butuh minimal 1 gambar — lampirkan di langkah 4.'
    : sd25ModeUi !== 't2v' && sd25ImageCount > 10 ? 'Maksimal 10 gambar — kurangi lampiran di langkah 4.'
    : null
  // ── ARKX SV labs (jalur Biasa) ─────────────────────────────────────
  // Ritme: pilih model AI → kebutuhan model → ukuran/durasi →
  // lampirkan → prompt → periksa & buat. Hanya hidup di jalur Biasa +
  // provider seavi + value katalog SV labs; provider lain, Nxbot, dan
  // jalur Premium memakai alur masing-masing persis seperti sebelumnya.
  const svMeta = !isPremiumJalur && isSeavi ? svlabsMetaOfValue(model, seaviSpec) : null
  const isSvLabs = !!svMeta
  const svImageFiles = refFiles.filter((f) => f.type.startsWith('image/'))
  const svVideoFiles = refFiles.filter((f) => f.type.startsWith('video/'))
  const svAudioFiles = refFiles.filter((f) => f.type.startsWith('audio/'))
  const svCounts = { images: svImageFiles.length, videos: svVideoFiles.length, audios: svAudioFiles.length }
  const svValidationError = svMeta ? svlabsValidate(svMeta, prompt, svCounts) : null
  const svTokenCukup = !svMeta || user?.role === 'admin' || !authToken || (seaviTokens ?? 0) >= svMeta.tokens
  const svDurasiLabel = currentQuality?.duration ? `${currentQuality.duration} detik` : '—'
  // ── ARKX PSbot (jalur Biasa) ───────────────────────────────────────
  // Ritme: pilih model AI → kebutuhan/mode → ukuran/durasi →
  // lampirkan → prompt → periksa & buat. Hanya hidup di jalur Biasa +
  // provider posbot + value katalog PSbot; provider lain, Nxbot, SV
  // labs, dan jalur Premium memakai alur masing-masing.
  const psMeta = !isPremiumJalur && isPosbot ? psbotMetaOfValue(model, posbotSpec) : null
  const isPsbot = !!psMeta
  const psMode: PosbotMode = psMeta
    ? (psMeta.modes.includes(posbotMode as PosbotMode) ? posbotMode as PosbotMode : psbotDefaultMode(psMeta))
    : 'i2v'
  const psLimits = psMeta ? psbotModeLimits(psMeta, psMode) : null
  const psImageFiles = refFiles.filter((f) => f.type.startsWith('image/'))
  const psVideoFiles = refFiles.filter((f) => f.type.startsWith('video/'))
  const psAudioFiles = refFiles.filter((f) => f.type.startsWith('audio/'))
  const psCounts = { images: psImageFiles.length, videos: psVideoFiles.length, audios: psAudioFiles.length }
  const psValidationError = psMeta ? psbotValidate(psMeta, psMode, prompt, psCounts) : null
  const psSaldoCukup = !psMeta || user?.role === 'admin' || !authToken || (posbotWallet?.balance ?? 0) >= psMeta.price
  // ── ARKX Drghi (jalur Biasa) ───────────────────────────────────────
  // Ritme: pilih model AI → kebutuhan/mode → ukuran/durasi →
  // lampirkan → prompt → periksa & buat. Hanya hidup di jalur Biasa +
  // provider dirghi + value katalog Drghi; provider lain, Nxbot, SV
  // labs, PSbot, dan jalur Premium memakai alur masing-masing.
  const dgMeta = !isPremiumJalur && isDirghi ? drghiMetaOfValue(model, dirghiSpec) : null
  const isDrghiUx = !!dgMeta
  const dgMode: string = dgMeta
    ? (dgMeta.modes.some((m) => m.id === dirghiMode) ? dirghiMode : drghiDefaultMode(dgMeta))
    : 'i2v'
  const dgLimits = dgMeta ? drghiModeLimits(dgMeta, dgMode) : null
  const dgImageFiles = refFiles.filter((f) => f.type.startsWith('image/'))
  const dgVideoFiles = refFiles.filter((f) => f.type.startsWith('video/'))
  const dgAudioFiles = refFiles.filter((f) => f.type.startsWith('audio/'))
  const dgCounts = { images: dgImageFiles.length, videos: dgVideoFiles.length, audios: dgAudioFiles.length }
  const dgValidationError = dgMeta ? drghiValidate(dgMeta, dgMode, prompt, dgCounts) : null
  // Drghi server-managed: wajib login, saldo Rupiah dipotong per model.
  const dgSaldoKurang = !!dgMeta && user?.role !== 'admin' && !!authToken && !!dirghiWallet && dirghiWallet.balance < dgMeta.price
  const dgDurasiLabel = dgMeta
    ? dgMeta.durations.length > 0
      ? `${currentQuality?.duration ?? 15} detik`
      : dgMeta.durationLabel.replace(' dtk', ' detik')
    : '—'
  // ── ARKX Studio (jalur Biasa) ──────────────────────────────────────
  // Ritme: pilih model AI → cara pakai/mode → ukuran/durasi/resolusi →
  // lampirkan → prompt → periksa & buat. Hanya hidup di jalur Biasa +
  // provider universeai + value katalog Studio; provider lain, Nxbot,
  // SV labs, PSbot, Drghi, dan jalur Premium memakai alur masing-masing.
  // Foto utama (imgFile) ikut terhitung sebagai foto pertama, sama
  // seperti submit/validasi lama; audio dari slot audio Studio sendiri.
  const stParsed = !isPremiumJalur && isUniverseAi ? studioMetaOfValue(model) : null
  const isStudioUx = !!stParsed
  const stMeta = stParsed?.meta ?? null
  const stMode: string = stParsed?.mode.value ?? 'image-to-video'
  const stLimits = stMeta ? studioModeLimits(stMeta, stMode) : null
  const stImageFiles = refFiles.filter((f) => f.type.startsWith('image/'))
  const stVideoFiles = refFiles.filter((f) => f.type.startsWith('video/'))
  const stCounts = {
    images: stImageFiles.length + (imgFile ? 1 : 0),
    videos: stVideoFiles.length,
    audios: universeAiAudioFile ? 1 : 0,
  }
  const stCombo = stMeta ? studioComboPilihan(stMeta, stMode, quality, universeAiBilledSeconds) : null
  const stHargaPasti = stMeta ? studioHargaPasti(stMeta, stMode, universeAiBilledSeconds) : true
  const stValidationError = stMeta
    ? studioValidate(stMeta, stMode, prompt, stCounts, { ratio, billedSeconds: universeAiBilledSeconds })
    : null
  // Studio server-managed: wajib login, saldo Rupiah dipotong per combo.
  const stSaldoKurang = !!stMeta && !!stCombo && stHargaPasti && user?.role !== 'admin'
    && !!authToken && !!universeAiWallet && universeAiWallet.balance < stCombo.price
  const stDurasiLabel = stCombo
    ? stCombo.isEdit
      ? universeAiBilledSeconds != null
        ? `ikut video sumber (${universeAiBilledSeconds} detik tertagih)`
        : 'ikut video sumber (2× durasi sumber)'
      : /^\d+$/.test(stCombo.duration)
        ? `${stCombo.duration} detik`
        : stCombo.duration
    : '—'
  const universeAiEffectiveDuration = universeAiIsEdit ? (universeAiBilledSeconds ?? undefined) : currentQuality?.duration
  // ── ARKX Muller (jalur Biasa) ──────────────────────────────────────
  // Ritme: pilih model AI → cara pakai/mode → ukuran/durasi/resolusi →
  // lampirkan → prompt → periksa & buat. Katalognya dinamis dari relay:
  // model/mode/batas media/harga dibaca dari data runtime yang sama
  // dengan submit lama; provider lain dan jalur Premium tidak disentuh.
  // Media Muller tetap di state-nya sendiri (mullerImages/Video/Audio)
  // seperti submit/recovery yang sudah terbukti.
  const isMullerUx = !isPremiumJalur && isMuller
  const muGroups = useMemo(() => mullerUxGroups(mullerCatalog), [mullerCatalog])
  const muMeta = isMullerUx && mullerObj
    ? muGroups.flatMap((g) => g.models).find((m) => m.id === mullerObj.id) ?? null
    : null
  const muMode: string = mullerModeSpec?.mode ?? ''
  const muLimits = muMeta && muMode ? mullerUxModeLimits(muMeta, muMode) : null
  const muHarga = muMeta && muMode
    ? mullerUxHarga(muMeta, muMode, mullerDurationEff, mullerResolutionEff)
    : { price: 0, estimate: false }
  const muCounts = {
    images: mullerImages.length,
    videos: mullerVideo ? 1 : 0,
    audios: mullerAudio ? 1 : 0,
  }
  const muValidationError = muMeta && muMode
    ? mullerUxValidate(muMeta, muMode, prompt, muCounts, {
        videoSeconds: mullerMediaDurasi.video,
        audioSeconds: mullerMediaDurasi.audio,
      })
    : null
  // Muller server-managed: wajib login, saldo Rupiah dipotong harga live.
  const muSaldoKurang = !!muMeta && muHarga.price > 0 && user?.role !== 'admin'
    && !!authToken && !!mullerSaldo && mullerSaldo.balance < muHarga.price
  const muDurasiLabel = mullerDurationEff != null ? `${mullerDurationEff} detik` : 'mengikuti model'
  const muKatalogHarga = mullerCatalog.map((m) => mullerHargaMulai(m)).filter((h) => h > 0)
  const muKatalogMinPrice = muKatalogHarga.length > 0 ? Math.min(...muKatalogHarga) : 0

  const totalCredits = currentModel ? (currentQuality?.cr ?? Math.round(currentModel.cr * (currentQuality?.mult || 1))) : 0
  // ARKX Nxbot: tampilkan kredit sebagai desimal (0.3 cr Omni Flash 1.2 / 0.2 cr
  // Omni Lama 10s), bukan bulatkan ke 0
  // Model premium: cr katalog/opsi = kredit upstream; yang ditampilkan ke
  // member adalah tarif membernya (HappyWAN 45s 2,5 cr, Seedance 2 cr,
  // Kling 1,5 cr, HappyWAN 15 dtk 1,5 cr).
  const displayCredits = provider === 'nexabot'
    ? (isNbPremiumWeb
      ? premiumUnitsForModel(nbApiModel) / 4
      : nbApiModel.startsWith('happywan_') && currentQuality?.value === '15'
        ? premiumUnitsForModel('happywan_15s') / 4
        : (totalCredits || 0.3))
    : totalCredits
  // Mode yang sudah dibebaskan paket JANGAN menampilkan harga kredit upstream
  // (mis. 0,2 cr Omni Lama): itu biaya akun server, bukan tagihan member. Tanpa
  // ini user membaca "Est. Cost 0.2 cr" padahal saldo rupiahnya tidak tersentuh.
  const nbCostLabel = provider === 'nexabot'
    ? (isNbNexavids ? '0,5 Premium Credit (Rp500)' : nbFreeForCurrentMode ? 'Rp 0 · gratis' : `${displayCredits} cr`)
    : null

  const providerKeyCount = keys[provider]?.length || 0
  const hasActiveKey = keys[provider]?.some((k) => k.status !== 'invalid' && k.status !== 'expired') || false
  // Kunci ARKX Nxbot milik server: member yang sudah top up (Unlimited aktif atau
  // saldo > 0) bisa generate tanpa API key pribadi. Kelayakannya dihitung relay
  // dan dikirim lewat /balance, jadi UI tidak menebak.
  const nexabotServerReady = !!nbWallet?.server_key?.available
  // ARKX SV labs: relay memasang kunci operator untuk member yang sudah top up.
  const serverKeyReady = (provider === 'nexabot' && nexabotServerReady)
    || (provider === 'seavi' && seaviServerReady)
    || (provider === 'posbot' && posbotServerReady)
    || (provider === 'dirghi' && dirghiServerReady)
    || (provider === 'universeai' && universeAiServerReady)
    || (provider === 'muller' && !!mullerSaldo?.server_key?.available)
  // Kredensial ALL server-managed: UI tidak boleh memblokir hanya karena flag
  // wallet belum termuat/basi. Relay yang memutuskan kelayakan (saldo/admin)
  // dan mengembalikan pesan yang jelas bila kunci server belum diatur.
  const pakaiKunciServer = (SERVER_MANAGED_PROVIDERS as readonly string[]).includes(provider)
  const summaryReady = provider === 'createpulse' || hasActiveKey || serverKeyReady
  const summaryReason = provider === 'posbot' ? posbotServerReason
    : provider === 'dirghi' ? dirghiServerReason
    : provider === 'universeai' ? universeAiServerReason
    : provider === 'nexabot' ? nbWallet?.server_key?.reason : null
  const summaryLabel = providerStatusLabel({ ready: summaryReady, serverReason: summaryReason })

  const isVeoI2V = provider === 'firefly' && model.includes('veo') && !!imgFile

  useEffect(() => {
    if (models.length > 0 && !models.find((m) => m.value === model)) {
      setModel(models[0].value)
    }
  }, [provider, models, model])

  const modelRestrictions = MODEL_RATIO_RESTRICTIONS[currentModel?.apiModel || '']
  const availableRatios = modelRestrictions || RATIOS

  useEffect(() => {
    if (isVeoI2V && ratio !== '16:9') setRatio('16:9')
  }, [isVeoI2V, ratio])

  useEffect(() => {
    // ARKX Studio: rasio mengikuti spec model (termasuk 3:4/21:9 yang
    // tidak ada di RATIOS halaman) — pembatas lama tidak boleh menimpanya.
    if (isStudioUx) return
    if (modelRestrictions && !modelRestrictions.includes(ratio)) {
      setRatio(modelRestrictions[0])
    }
  }, [modelRestrictions, ratio, isStudioUx])

  // ARKX SV labs: buang media referensi yang tidak didukung model aktif supaya state
  // lama (dari model lain) tidak memicu error lokal saat submit.
  // Invariant urutan refFiles tetap [gambar..., video?, audio?].
  useEffect(() => {
    if (provider !== 'seavi' || !seaviSpec) return
    const videoOk = seaviSpec.videoMode !== 'none'
    const audioOk = !!seaviSpec.audio
    const hasVideo = refFiles.some((f) => f.type.startsWith('video/'))
    const hasAudio = refFiles.some((f) => f.type.startsWith('audio/'))
    if ((hasVideo && !videoOk) || (hasAudio && !audioOk)) {
      setRefFiles((prev) => prev.filter((f) =>
        f.type.startsWith('image/') ||
        (videoOk && f.type.startsWith('video/')) ||
        (audioOk && f.type.startsWith('audio/'))))
      setRefUrls((prev) => prev.filter((_, i) => {
        const t = refFiles[i]?.type || ''
        return t.startsWith('image/') ||
          (videoOk && t.startsWith('video/')) ||
          (audioOk && t.startsWith('audio/'))
      }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, seaviSpec])

  // ARKX PSbot: mode default mengikuti ritme baru (model r2v → Referensi
  // Video; model bisa t2v → Video dari Teks yang paling mudah; sisanya
  // mode pertama model itu); media yang tidak didukung model aktif dibuang.
  // Invariant urutan refFiles tetap [gambar..., video?, audio?].
  useEffect(() => {
    if (!isPosbot || !posbotSpec) { setPosbotMode(''); return }
    const modes = posbotSpec.modes ?? []
    const psTarget = psbotMetaOfValue(`pb:${posbotSpec.id}`, posbotSpec)
    const next = psTarget ? psbotDefaultMode(psTarget) : (modes[0] || '')
    setPosbotMode((prev) => (modes.length > 1 && (modes as string[]).includes(prev) ? prev : next))

    const videoOk = posbotSpec.videoMode !== 'none'
    const imageOk = posbotSpec.imageMode !== 'none'
    const audioOk = !!posbotSpec.audio
    const keep = (t: string) =>
      (t.startsWith('image/') && imageOk) ||
      (t.startsWith('video/') && videoOk) ||
      (t.startsWith('audio/') && audioOk)
    const hasUnsupported = refFiles.some((f) => !keep(f.type))
    if (hasUnsupported) {
      setRefFiles((prev) => prev.filter((f) => keep(f.type)))
      setRefUrls((prev) => prev.filter((_, i) => keep(refFiles[i]?.type || '')))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPosbot, posbotSpec])

  useEffect(() => {
    if (!isDirghi || !dirghiSpec) return
    const activeMode = dirghiSpec.modes.find((m) => m.id === dirghiMode) || dirghiSpec.modes[0]
    if (!activeMode) return
    if (dirghiMode !== activeMode.id) setDirghiMode(activeMode.id)
    const videoMax = activeMode.video === 'none' ? 0 : activeMode.videoMax ?? 1
    const kept = [
      ...refFiles.filter((f) => f.type.startsWith('image/')).slice(0, activeMode.imageMax),
      ...refFiles.filter((f) => f.type.startsWith('video/')).slice(0, videoMax),
    ]
    if (kept.length !== refFiles.length || kept.some((f, i) => f !== refFiles[i])) {
      setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
      setRefFiles(kept)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDirghi, dirghiSpec, dirghiMode])

  useEffect(() => {
    if (qualityOptions.length > 0 && !qualityOptions.find((q) => q.value === quality)) {
      setQuality(qualityOptions[0].value)
    }
  }, [model, qualityOptions, quality])

  useEffect(() => {
    if (provider === 'createpulse' && authToken) {
      fetch('/api/createpulse/balance', {
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((r) => r.json())
        .then((d) => setCpBalance(d.balance || 0))
        .catch(() => {})
    }
  }, [provider, authToken])

  useEffect(() => {
    if (!authToken) return
    // Dimuat juga saat provider lain dipilih: kartu ARKX Nxbot perlu tahu apakah
    // kunci server tersedia SEBELUM user memilihnya, supaya status "Siap
    // dipakai" tidak baru muncul setelah diklik.
    fetchNexabotWallet(authToken).then((w) => { if (w) setNbWallet(w) }).catch(() => {})
    // Member yang baru beli Premium Credit / paket NexaVids di tab lain
    // harus langsung melihat saldo & status aktifnya saat kembali ke sini.
    const segarkanWallet = () => {
      if (document.visibilityState === 'visible') {
        fetchNexabotWallet(authToken).then((w) => { if (w) setNbWallet(w) }).catch(() => {})
      }
    }
    window.addEventListener('focus', segarkanWallet)
    document.addEventListener('visibilitychange', segarkanWallet)
    fetchSeaviWallet(authToken).then((w) => setSeaviServerReady(!!w?.server_key?.available)).catch(() => {})
    fetchPosbotWallet(authToken).then((w) => {
      setPosbotServerReady(!!w?.server_key?.available)
      setPosbotServerReason(w?.server_key?.reason || null)
    }).catch(() => {})
    fetchDirghiWallet(authToken).then((w) => {
      setDirghiServerReady(!!w?.server_key?.available)
      setDirghiServerReason(w?.server_key?.reason || null)
      if (w) setDirghiWallet(w)
    }).catch(() => {})
    fetchUniverseAiWallet(authToken).then((w) => {
      setUniverseAiServerReady(!!w?.server_key?.available)
      setUniverseAiServerReason(w?.server_key?.reason || null)
      if (w) setUniverseAiWallet(w)
    }).catch(() => {})
    mullerWallet(authToken).then((w) => { if (w) setMullerSaldo(w) }).catch(() => {})
    return () => {
      window.removeEventListener('focus', segarkanWallet)
      document.removeEventListener('visibilitychange', segarkanWallet)
    }
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'seavi' || !authToken) { if (provider !== 'seavi') setSeaviTokens(null); return }
    fetchSeaviWallet(authToken).then((w) => { if (w) setSeaviTokens(w.tokens) }).catch(() => {})
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'posbot' || !authToken) { if (provider !== 'posbot') setPosbotWallet(null); return }
    fetchPosbotWallet(authToken).then((w) => { if (w) setPosbotWallet(w) }).catch(() => {})
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'dirghi' || !authToken) return
    fetchDirghiWallet(authToken).then((w) => {
      if (!w) return
      setDirghiWallet(w)
      setDirghiServerReady(!!w.server_key?.available)
      setDirghiServerReason(w.server_key?.reason || null)
    }).catch(() => {})
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'universeai' || !authToken) return
    fetchUniverseAiWallet(authToken).then((w) => {
      if (!w) return
      setUniverseAiWallet(w)
      setUniverseAiServerReady(!!w.server_key?.available)
      setUniverseAiServerReason(w.server_key?.reason || null)
    }).catch(() => {})
  }, [provider, authToken])

  useEffect(() => {
    if (provider !== 'muller') return
    if (!authToken) { setMullerCatalogStatus('idle'); return }
    let live = true
    setMullerCatalogStatus('loading')
    mullerModels('').then((d) => {
      if (!live) return
      setMullerCatalog(normalizeMullerModels(d).filter((m) => mullerTersedia(m) && mullerKategori(m) === 'video'))
      setMullerCatalogStatus('ready')
    }).catch(() => { if (live) setMullerCatalogStatus('error') })
    mullerWallet(authToken).then((w) => setMullerSaldo(w)).catch(() => {})
    return () => { live = false }
  }, [provider, authToken, mullerCatalogTick])

  // Ganti model Muller: mode/durasi/resolusi ikut default katalog, media dikosongkan.
  useEffect(() => {
    if (!isMuller || !mullerObj) return
    const modes = mullerModes(mullerObj)
    const want = typeof mullerObj.raw.default_mode === 'string' ? mullerObj.raw.default_mode : modes[0]?.mode || ''
    setMullerMode((prev) => (modes.some((x) => x.mode === prev) ? prev : want))
    setMullerImages([])
    setMullerVideo(null)
    setMullerAudio(null)
    setMullerMediaDurasi({})
    // Durasi/resolusi/aspek milik model lama tidak boleh terbawa: variant
    // model baru bisa berbeda dan harga akan salah.
    setMullerDuration('')
    setMullerResolution('')
    setMullerAspect('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMuller, mullerObj?.id])

  // Ukur durasi video referensi untuk harga mode edit HappyWAN (2× sumber).
  useEffect(() => {
    const vf = refFiles.find((f) => f.type.startsWith('video/'))
    if (!vf) { setUniverseAiBilledSeconds(null); return }
    let live = true
    const objUrl = URL.createObjectURL(vf)
    const el = document.createElement('video')
    el.preload = 'metadata'
    el.src = objUrl
    el.onloadedmetadata = () => {
      URL.revokeObjectURL(objUrl)
      if (live && Number.isFinite(el.duration)) {
        setUniverseAiBilledSeconds(Math.min(90, Math.max(2, Math.ceil(el.duration) * 2)))
      }
    }
    el.onerror = () => { URL.revokeObjectURL(objUrl); if (live) setUniverseAiBilledSeconds(null) }
    return () => { live = false; URL.revokeObjectURL(objUrl) }
  }, [refFiles])

  // Batas media mengikuti model terpilih: pangkas foto berlebih saat ganti
  // model (mis. Seedance 10 → Kling subject 1) dan kosongkan audio bila
  // mode baru tidak menerima audio.
  useEffect(() => {
    if (!isUniverseAi) return
    if (universeAiAudioMax === 0 && universeAiAudioFile) setUniverseAiAudioFile(null)
    const imgs = refFiles.filter((f) => f.type.startsWith('image/'))
    const allowedRefs = Math.max(0, universeAiImageMax - (imgFile ? 1 : 0))
    if (imgs.length <= allowedRefs) return
    const keepImgs = imgs.slice(0, allowedRefs)
    const rest = refFiles.filter((f) => !f.type.startsWith('image/'))
    const next = [...keepImgs, ...rest]
    setRefUrls(next.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [universeAiImageMax, universeAiAudioMax, isUniverseAi])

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

  const handleStartFrameChange = (files: FileList | null) => {
    const file = files?.[0]
    if (file) {
      setStartFrameFile(file)
      setStartFrameUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
        return URL.createObjectURL(file)
      })
    }
  }

  const handleEndFrameChange = (files: FileList | null) => {
    const file = files?.[0]
    if (file) {
      setEndFrameFile(file)
      setEndFrameUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
        return URL.createObjectURL(file)
      })
    }
  }

  const handleRefChange = (files: FileList | null) => {
    if (!files) return
    // 6 = 5 gambar ingredient (i2v) + 1 video referensi (r2v/extend).
    const newFiles = Array.from(files).slice(0, 6 - refFiles.length)
    if (newFiles.length > 0) {
      setRefFiles((prev) => [...prev, ...newFiles].slice(0, 6))
      setRefUrls((prev) => [...prev, ...newFiles.map((f) => URL.createObjectURL(f))].slice(0, 6))
    }
  }

  const removeRef = (index: number) => {
    setRefFiles((prev) => prev.filter((_, i) => i !== index))
    setRefUrls((prev) => {
      const target = prev[index]
      if (target && target.startsWith('blob:')) URL.revokeObjectURL(target)
      return prev.filter((_, i) => i !== index)
    })
  }

  // Seedance 2.6 Replica: kelola sampai 5 gambar referensi karakter.
  const handleSd26Change = (files: FileList | null) => {
    if (!files) return
    const incoming = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (incoming.length === 0) return
    const added = incoming.slice(0, SD26_MAX_IMAGES - sd26Files.length)
    if (added.length === 0) return
    setSd26Files((prev) => [...prev, ...added].slice(0, SD26_MAX_IMAGES))
    setSd26Urls((prev) => [...prev, ...added.map((f) => URL.createObjectURL(f))].slice(0, SD26_MAX_IMAGES))
  }

  const removeSd26 = (index: number) => {
    setSd26Files((prev) => prev.filter((_, i) => i !== index))
    setSd26Urls((prev) => {
      const target = prev[index]
      if (target && target.startsWith('blob:')) URL.revokeObjectURL(target)
      return prev.filter((_, i) => i !== index)
    })
  }

  // ARKX Nxbot/Beta: semua handler lampiran membaca daftar terbaru dari
  // cermin sinkron nbLampiranRef + helper murni, jadi urutan upload apa
  // pun (audio dulu / foto dulu / ganti foto) tidak membuang lampiran
  // jenis lain. Audio avatar/referensi WAJIB dipertahankan saat foto
  // diganti (kegagalan live VEED Fabric 2.0 28 Des 2026).
  const handleNbImagesChange = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const max = nbMaxImages(nbApiModel) || 1
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, max)
    if (imgs.length === 0) return
    const urls = imgs.map((f) => URL.createObjectURL(f))
    // Beta slot multi (frame awal+akhir / referensi): tombol Tambah
    // MENAMBAH, bukan mengganti yang sudah terpasang.
    const sudahAda = nbLampiranRef.current.files.some((f) => f.type.startsWith('image/'))
    pasangNbLampiran(isNbPremiumBeta && sudahAda && max > 1
      ? nbLampiranTambahGambar(nbLampiranRef.current, imgs, urls, max)
      : nbLampiranGantiGambar(nbLampiranRef.current, imgs, urls))
  }

  const removeNbImage = (index: number) => {
    pasangNbLampiran(nbLampiranHapusGambar(nbLampiranRef.current, index))
  }

  const handleVideoRefChange = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const vids = Array.from(files).filter((f) => f.type.startsWith('video/'))
    if (vids.length === 0) return
    // Beta: video referensi bisa banyak sesuai slot model; slot tunggal
    // (sumber/gerakan) tetap ganti. Non-Beta perilaku lama.
    if (isNbPremiumBeta && nbBetaMaksKind('video') > 1) {
      pasangNbLampiran(nbLampiranTambahMedia(nbLampiranRef.current, vids, vids.map((f) => URL.createObjectURL(f)), nbBetaMaksKind('video')))
      return
    }
    pasangNbLampiran(nbLampiranPasangVideo(nbLampiranRef.current, vids[0], URL.createObjectURL(vids[0])))
  }

  const handleBetaAudioChange = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const auds = Array.from(files).filter((f) => f.type.startsWith('audio/'))
    if (auds.length === 0) return
    if (nbBetaMaksKind('audio') > 1) {
      pasangNbLampiran(nbLampiranTambahMedia(nbLampiranRef.current, auds, auds.map((f) => URL.createObjectURL(f)), nbBetaMaksKind('audio')))
      return
    }
    pasangNbLampiran(nbLampiranPasangAudio(nbLampiranRef.current, auds[0], URL.createObjectURL(auds[0])))
  }

  // Switch model/mode Beta: pangkas lampiran mengikuti mode tujuan —
  // avatar ke avatar foto+audio tetap terpasang, mode tanpa audio
  // melepas audio dengan pemberitahuan, tidak hilang diam-diam.
  const pangkasLampiranBeta = (value: string) => {
    const apiModel = String(premiumBetaModels.find((m) => m.value === value)?.apiModel || '')
    if (!apiModel) return
    const next = nbLampiranPangkasBeta(nbLampiranRef.current, apiModel)
    if (next.files.length !== nbLampiranRef.current.files.length) {
      pasangNbLampiran(next)
      addToast(`Lampiran disesuaikan dengan model Beta terpilih (${next.files.length} file dipertahankan, sisanya dilepas)`, 'info')
    }
  }

  // ── Pindah jalur Biasa ⇄ Premium ───────────────────────────────────────
  // Prompt yang sudah diketik TIDAK dihapus. Pilihan terakhir tiap jalur
  // (provider/model biasa, mode + rasio premium) diingat dan dipulihkan.
  // Lampiran yang tidak diterima jalur/mode tujuan dipangkas DENGAN
  // pemberitahuan, tidak hilang diam-diam.
  const pangkasLampiranUntukMode = (mode: ArkxvidsMode) => {
    const meta = arkxvidsModeMeta(mode)
    const imgs = refFiles.filter((f) => f.type.startsWith('image/')).slice(0, meta.maxImages)
    const vids = refFiles.filter((f) => f.type.startsWith('video/')).slice(0, meta.maxVideos)
    const kept = [...imgs, ...vids]
    if (kept.length !== refFiles.length) {
      setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
      setRefFiles(kept)
      addToast(`Lampiran disesuaikan dengan mode ${meta.labelId} (${kept.length} file dipertahankan, sisanya dilepas)`, 'info')
    }
  }

  const pilihJalur = (tujuan: ArkxvidsJalur) => {
    if (tujuan === jalur) return
    if (tujuan === 'premium') {
      // Simpan pilihan jalur biasa apa adanya untuk dipulihkan nanti.
      biasaTerakhirRef.current = { provider, model, ratio, quality }
      const meta = arkxvidsModeMeta(nvMode)
      const modelPremiumTerakhir = premiumModelTerakhirRef.current
      setJalur('premium')
      setPremiumModel(modelPremiumTerakhir)
      setProvider('nexabot')
      if (modelPremiumTerakhir === 'beta') {
        const beta = betaTerakhirRef.current
        const value = beta.model || premiumBetaModels[0]?.value || ''
        setModel(value)
        setRatio(beta.ratio)
        const opt = (QUALITY_OPTIONS.nexabot[value] || []).find((q) => q.value === beta.quality)
          || (QUALITY_OPTIONS.nexabot[value] || [])[0]
        if (opt) setQuality(opt.value)
        pangkasLampiranBeta(value)
      } else if (modelPremiumTerakhir === 'seedance') {
        const sd = sd25TerakhirRef.current
        setModel(sd.model)
        setRatio(sd.ratio)
        const opt = (QUALITY_OPTIONS.nexabot[sd.model] || []).find((q) => q.value === sd.quality)
          || (QUALITY_OPTIONS.nexabot[sd.model] || [])[0]
        if (opt) setQuality(opt.value)
      } else {
        setModel(meta.modelValue)
        setRatio(nvMode === 'img' ? '1:1' : nvRatioTerakhirRef.current)
        setQuality(String(nvDuration))
        pangkasLampiranUntukMode(nvMode)
      }
      addToast('Jalur Paket Premium — berbayar Premium Credit per generate, kecuali Paket Unlimited Premium NexaVids 2.0 aktif. Ikuti langkah 1–6 berurutan.', 'info')
    } else {
      nvRatioTerakhirRef.current = ratio
      const biasa = biasaTerakhirRef.current
      setJalur('biasa')
      setProvider(biasa.provider)
      // Model biasa terakhir dipulihkan; bila belum pernah memilih (atau
      // entah bagaimana menunjuk ARKXVids), kosongkan agar efek model
      // memilih model pertama provider itu — bukan ARKXVids.
      setModel(arkxvidsIsModelValue(biasa.model) ? '' : biasa.model)
      setRatio(biasa.ratio)
      setQuality(biasa.quality)
      addToast(refFiles.length > 0
        ? 'Jalur Model Video Biasa — lampiranmu tetap terbawa, cek di langkah 3 dan sesuaikan dengan model yang dipilih.'
        : 'Jalur Model Video Biasa — semua layanan & model seperti sebelumnya.', 'info')
    }
  }

  // Picker jalur biasa tidak pernah berisi ARKXVids; handler ini hanya
  // untuk model biasa. (Bila value premium entah bagaimana masuk, arahkan
  // ke jalur Premium-nya, bukan diam-diam mencampur panel.)
  const handleSelectModel = (value: string) => {
    if (arkxvidsIsModelValue(value)) {
      pilihJalur('premium')
      return
    }
    setModel(value)
  }

  useEffect(() => {
    if (!isPremiumJalur || premiumModel !== 'seedance' || sd25PremiumTersedia) return
    setPremiumModel('arkxvids')
    setProvider('nexabot')
    setModel('nb:nvx_t2v')
    setQuality(String(ARKXVIDS_DURATION.default))
    setRatio('16:9')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPremiumJalur, premiumModel, sd25PremiumTersedia])

  const pilihModelPremium = (m: 'arkxvids' | 'seedance' | 'beta') => {
    if (m === premiumModel) return
    // Simpan pilihan model yang ditinggalkan, pulihkan pilihan terakhir
    // model tujuan. Prompt tidak disentuh (satu state bersama).
    if (premiumModel === 'seedance') {
      sd25TerakhirRef.current = { model, ratio, quality }
    } else if (premiumModel === 'beta') {
      betaTerakhirRef.current = { model, ratio, quality }
    } else if (nvMode !== 'img') {
      nvRatioTerakhirRef.current = ratio
    }
    premiumModelTerakhirRef.current = m
    setPremiumModel(m)
    setProvider('nexabot')
    if (m === 'beta') {
      const beta = betaTerakhirRef.current
      const value = beta.model || premiumBetaModels[0]?.value || ''
      setModel(value)
      setRatio(beta.ratio)
      const opt = (QUALITY_OPTIONS.nexabot[value] || []).find((q) => q.value === beta.quality)
        || (QUALITY_OPTIONS.nexabot[value] || [])[0]
      if (opt) setQuality(opt.value)
      pangkasLampiranBeta(value)
    } else if (m === 'seedance') {
      const sd = sd25TerakhirRef.current
      setModel(sd.model)
      setRatio(sd.ratio)
      const opt = (QUALITY_OPTIONS.nexabot[sd.model] || []).find((q) => q.value === sd.quality)
        || (QUALITY_OPTIONS.nexabot[sd.model] || [])[0]
      if (opt) setQuality(opt.value)
      // Lampiran Seedance hanya gambar (maks 10); video ARKXVids dilepas
      // dengan pemberitahuan, gambar dipertahankan.
      const imgs = refFiles.filter((f) => f.type.startsWith('image/')).slice(0, 10)
      if (imgs.length !== refFiles.length) {
        setRefUrls(imgs.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
        setRefFiles(imgs)
        addToast(`Lampiran disesuaikan untuk Seedance 2.5 Flash (${imgs.length} gambar dipertahankan, sisanya dilepas)`, 'info')
      }
    } else {
      const meta = arkxvidsModeMeta(nvMode)
      setModel(meta.modelValue)
      setQuality(String(nvDuration))
      setRatio(nvMode === 'img' ? '1:1' : nvRatioTerakhirRef.current)
      pangkasLampiranUntukMode(nvMode)
    }
  }

  const pilihSd25Mode = (mode: 't2v' | 'i2v' | 'r2v') => {
    const value = `nb:sd25f_${mode}`
    setModel(value)
    const opt = (QUALITY_OPTIONS.nexabot[value] || [])[0]
    if (opt) setQuality(opt.value)
    if (mode === 't2v') { setRefFiles([]); setRefUrls([]) }
  }

  const pilihSd25Kualitas = (dur: number, res: string) => {
    const opt = (QUALITY_OPTIONS.nexabot[model] || []).find(
      (q) => q.duration === dur && String(q.resolution || '480') === res,
    )
    if (opt) setQuality(opt.value)
  }

  const handleArkxvidsMode = (mode: ArkxvidsMode) => {
    const meta = arkxvidsModeMeta(mode)
    const sebelumnya = nvModeUi
    setNvMode(mode)
    setModel(meta.modelValue)
    // Rasio otomatis seperti upstream: masuk Buat Gambar → 1:1, kembali
    // ke mode video → rasio video terakhir. Antar mode video bertahan.
    if (mode === 'img') {
      if (sebelumnya !== 'img') nvRatioTerakhirRef.current = ratio
      setRatio('1:1')
    } else if (sebelumnya === 'img') setRatio(nvRatioTerakhirRef.current)
    if (mode !== 'img') setQuality(String(nvDuration))
    // Pangkas lampiran yang tidak diterima mode baru (urutan [gambar, video]
    // dipertahankan) dengan pemberitahuan, supaya tidak ada media terlarang
    // yang ikut terkirim dan tidak ada file hilang diam-diam.
    pangkasLampiranUntukMode(mode)
  }

  // Satu pool lampiran tombol "+": gambar + video campur, dibatasi per jenis
  // sesuai mode. Kelebihan/jenis salah ditolak dengan alasan, bukan dibuang diam-diam.
  const handleArkxvidsAttach = (files: FileList | null) => {
    if (!files?.length) return
    const imgs = [...nvImageFiles]
    const vids = [...nvVideoFiles]
    let ditolak = ''
    for (const f of Array.from(files)) {
      const kind = arkxvidsFileKind(f)
      if (kind === 'image' && imgs.length < nvMeta.maxImages) imgs.push(f)
      else if (kind === 'video' && vids.length < nvMeta.maxVideos) vids.push(f)
      else if (!ditolak) {
        ditolak = kind === 'image'
          ? `Mode ${nvMeta.labelId} menerima maks ${nvMeta.maxImages} gambar.`
          : kind === 'video'
            ? `Mode ${nvMeta.labelId} menerima maks ${nvMeta.maxVideos} video.`
            : `File "${f.name}" tidak didukung — pakai gambar (JPG/PNG/WEBP) atau video (MP4/MOV/WEBM).`
      }
    }
    if (ditolak) addToast(ditolak, 'error')
    const kept = [...imgs, ...vids]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }


  // ── Omni Flash ARKX Nxbot: pilih model → mode → lampiran ──────────
  // Ganti model/mode memangkas media yang tidak diterima mode tujuan
  // DENGAN toast; urutan refFiles [gambar…, video?] dipertahankan.
  const pangkasLampiranOmni = (mode: OmniNxbotMode) => {
    const meta = omniNxbotModeMeta(mode)
    const imgs = refFiles.filter((f) => f.type.startsWith('image/')).slice(0, meta.maxImages)
    const vids = refFiles.filter((f) => f.type.startsWith('video/')).slice(0, meta.maxVideos)
    const kept = [...imgs, ...vids]
    if (kept.length !== refFiles.length) {
      setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
      setRefFiles(kept)
      addToast(`Lampiran disesuaikan dengan mode ${meta.labelId} (${kept.length} file dipertahankan, sisanya dilepas)`, 'info')
    }
  }

  const pilihOmniModelMode = (modelId: OmniNxbotModelId, mode: OmniNxbotMode) => {
    const modeEff = omniNxbotModeFor(modelId, mode)
    const parsed = omniNxbotParseQuality(quality)
    setModel(omniNxbotValueFor(modelId, modeEff))
    setQuality(omniNxbotQualityValue(modelId, modeEff, parsed.duration, parsed.resolution))
    pangkasLampiranOmni(modeEff)
  }

  const pilihOmniModel = (modelId: OmniNxbotModelId) => {
    if (modelId === omniModelId) return
    const modeEff = omniNxbotModeFor(modelId, omniMode)
    pilihOmniModelMode(modelId, omniMode)
    addToast(modeEff !== omniMode
      ? `${omniNxbotModelMeta(modelId).label} hanya punya mode Video dari Teks & Foto Awal Jadi Video — mode diganti ke ${omniNxbotModeMeta(modeEff).labelId}.`
      : `Model ${omniNxbotModelMeta(modelId).label} dipilih. Lanjut pilih mau buat apa di langkah 4.`, 'info')
  }

  const pilihOmniMode = (mode: OmniNxbotMode) => {
    if (mode === omniMode) return
    pilihOmniModelMode(omniModelId, mode)
  }

  // Satu pool lampiran Omni: gambar + video dibatasi per jenis sesuai
  // mode. "Tambah" benar-benar menambah; kelebihan/salah jenis ditolak
  // dengan alasan jelas, bukan dipotong diam-diam.
  const handleOmniAttach = (files: FileList | null) => {
    if (!files?.length) return
    const imgs = [...omniImageFiles]
    const vids = [...omniVideoFiles]
    let ditolak = ''
    for (const f of Array.from(files)) {
      if (f.type.startsWith('image/') && imgs.length < omniMeta.maxImages) imgs.push(f)
      else if (f.type.startsWith('video/') && vids.length < omniMeta.maxVideos) vids.push(f)
      else if (!ditolak) {
        ditolak = f.type.startsWith('image/')
          ? omniMeta.maxImages === 0
            ? `Mode ${omniMeta.labelId} tidak memakai foto.`
            : `Mode ${omniMeta.labelId} menerima maks ${omniMeta.maxImages} foto.`
          : f.type.startsWith('video/')
            ? omniMeta.maxVideos === 0
              ? `Mode ${omniMeta.labelId} tidak memakai video.`
              : `Mode ${omniMeta.labelId} menerima maks ${omniMeta.maxVideos} video.`
            : `File "${f.name}" tidak didukung — pakai foto (JPG/PNG/WEBP) atau video (MP4/MOV/WEBM).`
      }
    }
    if (ditolak) addToast(ditolak, 'error')
    const kept = [...imgs, ...vids]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }


  // ── ARKX SV labs: pilih model → lampiran per jenis ────────────────
  // Ganti model memangkas media yang tidak diterima model tujuan
  // DENGAN toast; urutan refFiles [gambar…, video…, audio?] dipertahankan.
  const pilihSvModel = (value: string) => {
    const target = svlabsMetaOfValue(value)
    if (!target || value === model) return
    setModel(value)
    if (target.aspects.length > 0 && !target.aspects.includes(ratio)) {
      setRatio(target.aspects.includes('9:16') ? '9:16' : target.aspects[0])
    }
    const opts = seaviDurationOptions(target.spec)
    const samaDurasi = opts.find((q) => q.duration === currentQuality?.duration)
    if (samaDurasi) setQuality(samaDurasi.value)
    else if (opts[0]) setQuality(opts[0].value)
    const imgs = refFiles.filter((f) => f.type.startsWith('image/')).slice(0, target.maxImages)
    const vids = refFiles.filter((f) => f.type.startsWith('video/')).slice(0, target.maxVideos)
    const auds = target.audio ? refFiles.filter((f) => f.type.startsWith('audio/')).slice(0, 1) : []
    const kept = [...imgs, ...vids, ...auds]
    if (kept.length !== refFiles.length) {
      setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
      setRefFiles(kept)
      addToast(`Lampiran disesuaikan dengan ${target.label} (${kept.length} file dipertahankan, sisanya dilepas)`, 'info')
    }
  }

  // Lampiran SV labs per jenis: "Tambah" benar-benar menambah sampai
  // batas model; kelebihan/salah jenis ditolak dengan alasan jelas.
  const handleSvAttach = (kind: 'image' | 'video' | 'audio', files: FileList | null) => {
    if (!files?.length || !svMeta) return
    const maks = kind === 'image' ? svMeta.maxImages : kind === 'video' ? svMeta.maxVideos : svMeta.audio ? 1 : 0
    const namaJenis = kind === 'image' ? 'foto' : kind === 'video' ? 'video referensi' : 'audio referensi'
    const imgs = [...svImageFiles]
    const vids = [...svVideoFiles]
    const auds = [...svAudioFiles]
    const tujuan = kind === 'image' ? imgs : kind === 'video' ? vids : auds
    let ditolak = ''
    for (const f of Array.from(files)) {
      if (!f.type.startsWith(`${kind}/`)) {
        if (!ditolak) ditolak = `File "${f.name}" bukan ${namaJenis}.`
      } else if (tujuan.length < maks) {
        tujuan.push(f)
      } else if (!ditolak) {
        ditolak = maks === 0
          ? `${svMeta.label} tidak memakai ${namaJenis}.`
          : `${svMeta.label} menerima maks ${maks} ${namaJenis}. Hapus dulu yang lama bila mau ganti.`
      }
    }
    if (ditolak) addToast(ditolak, 'error')
    const kept = [...imgs, ...vids, ...auds]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }

  // ── ARKX PSbot: pilih model → mode → lampiran per jenis ───────────
  // Ganti model/mode memangkas media yang tidak diterima mode tujuan
  // DENGAN toast; urutan refFiles [gambar…, video?] dipertahankan.
  // Audio tidak pernah diterima model video PSbot di halaman ini.
  const pangkasLampiranPs = (target: NonNullable<typeof psMeta>, mode: PosbotMode) => {
    const lim = psbotModeLimits(target, mode)
    const imgs = refFiles.filter((f) => f.type.startsWith('image/')).slice(0, lim.maxImages)
    const vids = lim.video === 'required'
      ? refFiles.filter((f) => f.type.startsWith('video/')).slice(0, 1)
      : []
    const kept = [...imgs, ...vids]
    if (kept.length !== refFiles.length) {
      setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
      setRefFiles(kept)
      addToast(`Lampiran disesuaikan dengan ${target.label} mode ${PSBOT_MODE_META[mode]?.labelId ?? mode} (${kept.length} file dipertahankan, sisanya dilepas)`, 'info')
    }
  }

  const pilihPsModel = (value: string) => {
    const target = psbotMetaOfValue(value)
    if (!target || value === model) return
    const mode = psbotDefaultMode(target)
    setModel(value)
    setPosbotMode(mode)
    if (target.aspects.length > 0 && !target.aspects.includes(ratio)) {
      setRatio(target.aspects.includes('9:16') ? '9:16' : target.aspects[0])
    }
    setQuality('fixed')
    pangkasLampiranPs(target, mode)
  }

  const pilihPsMode = (mode: PosbotMode) => {
    if (!psMeta || mode === psMode) return
    setPosbotMode(mode)
    pangkasLampiranPs(psMeta, mode)
  }

  // Lampiran PSbot per jenis: "Tambah" benar-benar menambah sampai
  // batas mode; kelebihan/salah jenis ditolak dengan alasan jelas.
  const handlePsAttach = (kind: 'image' | 'video', files: FileList | null) => {
    if (!files?.length || !psMeta || !psLimits) return
    const maks = kind === 'image' ? psLimits.maxImages : psLimits.video === 'required' ? 1 : 0
    const namaJenis = kind === 'image' ? 'foto' : 'video referensi'
    const imgs = [...psImageFiles]
    const vids = [...psVideoFiles]
    const tujuan = kind === 'image' ? imgs : vids
    let ditolak = ''
    for (const f of Array.from(files)) {
      if (!f.type.startsWith(`${kind}/`)) {
        if (!ditolak) ditolak = `File "${f.name}" bukan ${namaJenis}.`
      } else if (tujuan.length < maks) {
        tujuan.push(f)
      } else if (!ditolak) {
        ditolak = maks === 0
          ? `Mode ${PSBOT_MODE_META[psMode]?.labelId ?? psMode} tidak memakai ${namaJenis}.`
          : `${psMeta.label} mode ${PSBOT_MODE_META[psMode]?.labelId ?? psMode} menerima maks ${maks} ${namaJenis}. Hapus dulu yang lama bila mau ganti.`
      }
    }
    if (ditolak) addToast(ditolak, 'error')
    const kept = [...imgs, ...vids]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }

  // ── ARKX Drghi: pilih model → mode → lampiran per jenis ───────────
  // Ganti model/mode memangkas media yang tidak diterima mode tujuan
  // DENGAN toast; urutan refFiles [gambar…, video…] dipertahankan.
  // Audio tidak pernah diterima model video Drghi di halaman ini.
  const pangkasLampiranDg = (target: NonNullable<typeof dgMeta>, mode: string) => {
    const lim = drghiModeLimits(target, mode)
    const imgs = refFiles.filter((f) => f.type.startsWith('image/')).slice(0, lim.maxImages)
    const vids = refFiles.filter((f) => f.type.startsWith('video/')).slice(0, lim.maxVideos)
    const kept = [...imgs, ...vids]
    if (kept.length !== refFiles.length) {
      setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
      setRefFiles(kept)
      addToast(`Lampiran disesuaikan dengan ${target.label} mode ${drghiModeMetaOf(target, mode).labelId} (${kept.length} file dipertahankan, sisanya dilepas)`, 'info')
    }
  }

  const pilihDgModel = (value: string) => {
    const target = drghiMetaOfValue(value)
    if (!target || value === model) return
    const mode = drghiDefaultMode(target)
    setModel(value)
    setDirghiMode(mode)
    if (target.aspects.length > 0 && !target.aspects.includes(ratio)) {
      setRatio(target.aspects.includes('9:16') ? '9:16' : target.aspects[0])
    }
    // MiniMax H3: durasi pilihan 5/10/15 (default 15, sama dengan
    // payload); model lain durasinya terkunci ('fixed').
    setQuality(target.durations.length > 0 ? `d${target.durations.includes(15) ? 15 : target.durations[0]}` : 'fixed')
    pangkasLampiranDg(target, mode)
  }

  const pilihDgMode = (mode: string) => {
    if (!dgMeta || mode === dgMode) return
    setDirghiMode(mode)
    pangkasLampiranDg(dgMeta, mode)
  }

  // Lampiran Drghi per jenis: "Tambah" benar-benar menambah sampai
  // batas mode; kelebihan/salah jenis ditolak dengan alasan jelas.
  const handleDgAttach = (kind: 'image' | 'video', files: FileList | null) => {
    if (!files?.length || !dgMeta || !dgLimits) return
    const maks = kind === 'image' ? dgLimits.maxImages : dgLimits.maxVideos
    const namaJenis = kind === 'image' ? 'foto' : 'video referensi'
    const imgs = [...dgImageFiles]
    const vids = [...dgVideoFiles]
    const tujuan = kind === 'image' ? imgs : vids
    let ditolak = ''
    for (const f of Array.from(files)) {
      if (!f.type.startsWith(`${kind}/`)) {
        if (!ditolak) ditolak = `File "${f.name}" bukan ${namaJenis}.`
      } else if (tujuan.length < maks) {
        tujuan.push(f)
      } else if (!ditolak) {
        ditolak = maks === 0
          ? `Mode ${drghiModeMetaOf(dgMeta, dgMode).labelId} tidak memakai ${namaJenis}.`
          : `${dgMeta.label} mode ${drghiModeMetaOf(dgMeta, dgMode).labelId} menerima maks ${maks} ${namaJenis}. Hapus dulu yang lama bila mau ganti.`
      }
    }
    if (ditolak) addToast(ditolak, 'error')
    const kept = [...imgs, ...vids]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }

  // ── ARKX Studio: pilih model → mode → lampiran per jenis ──────────
  // Ganti model/mode memangkas media yang tidak diterima mode tujuan
  // DENGAN toast; urutan refFiles [gambar…, video…] dipertahankan,
  // foto utama (imgFile) terhitung foto pertama, audio di slotnya
  // sendiri (universeAiAudioFile) seperti submit lama.
  const pangkasLampiranSt = (target: NonNullable<typeof stMeta>, mode: string) => {
    const lim = studioModeLimits(target, mode)
    let berubah = false
    if (imgFile && lim.maxImages === 0) {
      setImgFile(null)
      setImgUrl(null)
      berubah = true
    }
    const ruangFotoRef = Math.max(0, lim.maxImages - (imgFile && lim.maxImages > 0 ? 1 : 0))
    const imgs = refFiles.filter((f) => f.type.startsWith('image/')).slice(0, ruangFotoRef)
    const vids = refFiles.filter((f) => f.type.startsWith('video/')).slice(0, lim.maxVideos)
    const kept = [...imgs, ...vids]
    if (kept.length !== refFiles.length) {
      setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
      setRefFiles(kept)
      berubah = true
    }
    if (universeAiAudioFile && lim.maxAudios === 0) {
      setUniverseAiAudioFile(null)
      berubah = true
    }
    if (berubah) {
      addToast(`Lampiran disesuaikan dengan ${target.label} mode ${studioModeMetaOf(target, mode).labelId} (yang tidak diterima mode ini dilepas)`, 'info')
    }
  }

  const sesuaikanRasioSt = (target: NonNullable<typeof stMeta>, mode: string) => {
    const aspects = studioAspects(target, mode)
    if (aspects.length > 0 && !aspects.includes(ratio)) {
      setRatio(aspects.includes('9:16') ? '9:16' : aspects[0])
    }
  }

  const pilihStModel = (apiModel: string) => {
    const target = studioCatalog().find((m) => m.apiModel === apiModel)
    if (!target || target.apiModel === stMeta?.apiModel) return
    const mode = studioDefaultMode(target)
    setModel(studioValueFor(target.apiModel, mode))
    const combo = studioComboPilihan(target, mode, '', null)
    if (combo) setQuality(combo.qualityValue)
    sesuaikanRasioSt(target, mode)
    pangkasLampiranSt(target, mode)
  }

  const pilihStMode = (mode: string) => {
    if (!stMeta || mode === stMode) return
    setModel(studioValueFor(stMeta.apiModel, mode))
    const combo = studioComboPilihan(stMeta, mode, quality, universeAiBilledSeconds)
    if (combo) setQuality(combo.qualityValue)
    sesuaikanRasioSt(stMeta, mode)
    pangkasLampiranSt(stMeta, mode)
  }

  // Lampiran Studio per jenis: "Tambah" benar-benar menambah sampai
  // batas mode; kelebihan/salah jenis ditolak dengan alasan jelas.
  const handleStAttach = (kind: 'image' | 'video' | 'audio', files: FileList | null) => {
    if (!files?.length || !stMeta || !stLimits) return
    const namaJenis = kind === 'image' ? 'foto' : kind === 'video' ? 'video referensi' : 'audio referensi'
    if (kind === 'audio') {
      const f = Array.from(files)[0]
      if (!f.type.startsWith('audio/')) {
        addToast(`File "${f.name}" bukan audio referensi.`, 'error')
      } else if (stLimits.maxAudios === 0) {
        addToast(`Mode ${studioModeMetaOf(stMeta, stMode).labelId} tidak memakai audio referensi.`, 'error')
      } else if (universeAiAudioFile) {
        addToast(`${stMeta.label} menerima maks 1 audio referensi. Hapus dulu yang lama bila mau ganti.`, 'error')
      } else {
        setUniverseAiAudioFile(f)
      }
      return
    }
    const maks = kind === 'image' ? stLimits.maxImages : stLimits.maxVideos
    const imgs = [...stImageFiles]
    const vids = [...stVideoFiles]
    const tujuan = kind === 'image' ? imgs : vids
    // Foto utama terhitung satu slot foto.
    let terpakai = tujuan.length + (kind === 'image' && imgFile ? 1 : 0)
    let ditolak = ''
    for (const f of Array.from(files)) {
      if (!f.type.startsWith(`${kind}/`)) {
        if (!ditolak) ditolak = `File "${f.name}" bukan ${namaJenis}.`
      } else if (terpakai < maks) {
        tujuan.push(f)
        terpakai++
      } else if (!ditolak) {
        ditolak = maks === 0
          ? `Mode ${studioModeMetaOf(stMeta, stMode).labelId} tidak memakai ${namaJenis}.`
          : `${stMeta.label} mode ${studioModeMetaOf(stMeta, stMode).labelId} menerima maks ${maks} ${namaJenis}. Hapus dulu yang lama bila mau ganti.`
      }
    }
    if (ditolak) addToast(ditolak, 'error')
    const kept = [...imgs, ...vids]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }


  // ── ARKX Muller: pilih model → mode → lampiran per jenis ──────────
  // Ganti model mengosongkan media (efek model Muller yang ada) dengan
  // toast; ganti mode memangkas media yang tidak diterima mode tujuan
  // DENGAN toast. State media Muller sendiri tidak berubah bentuknya.
  const pilihMuModel = (id: string) => {
    if (!id || id === mullerObj?.id) return
    if (mullerImages.length > 0 || mullerVideo || mullerAudio) {
      addToast('Lampiran dikosongkan karena ganti model — lampirkan lagi sesuai kebutuhan model baru di langkah 6.', 'info')
    }
    setModel(id)
  }

  const pilihMuMode = (mode: string) => {
    if (!muMeta || mode === muMode) return
    const lim = mullerUxModeLimits(muMeta, mode)
    setMullerMode(mode)
    setMullerDuration('')
    setMullerResolution('')
    if (!lim) return
    let berubah = false
    if (mullerImages.length > lim.maxImages) {
      setMullerImages((prev) => prev.slice(0, lim.maxImages))
      berubah = true
    }
    if (mullerVideo && lim.maxVideos === 0) { setMullerVideo(null); berubah = true }
    if (mullerAudio && lim.maxAudios === 0) { setMullerAudio(null); berubah = true }
    if (berubah) {
      setMullerMediaDurasi({})
      addToast(`Lampiran disesuaikan dengan mode ${mullerUxModeMetaOf(muMeta, mode).labelId} (yang tidak diterima mode ini dilepas)`, 'info')
    }
  }

  // Lampiran Muller per jenis: "Tambah" benar-benar menambah sampai
  // batas mode katalog; kelebihan/salah jenis/durasi media di luar
  // batas ditolak dengan alasan jelas (sama seperti panel lama).
  const handleMuAttach = async (kind: 'image' | 'video' | 'audio', files: FileList | null) => {
    if (!files?.length || !muMeta || !muLimits) return
    const namaJenis = kind === 'image' ? 'foto' : kind === 'video' ? 'video referensi' : 'audio referensi'
    const modeLabel = mullerUxModeMetaOf(muMeta, muMode).labelId
    if (kind === 'image') {
      const tujuan = [...mullerImages]
      let ditolak = ''
      for (const f of Array.from(files)) {
        if (!f.type.startsWith('image/')) {
          if (!ditolak) ditolak = `File "${f.name}" bukan foto.`
        } else if (tujuan.length < muLimits.maxImages) {
          tujuan.push({ file: f, url: URL.createObjectURL(f) })
        } else if (!ditolak) {
          ditolak = muLimits.maxImages === 0
            ? `Mode ${modeLabel} tidak memakai foto.`
            : `${muMeta.label} mode ${modeLabel} menerima maks ${muLimits.maxImages} foto. Hapus dulu yang lama bila mau ganti.`
        }
      }
      if (ditolak) addToast(ditolak, 'error')
      setMullerImages(tujuan)
      return
    }
    const f = Array.from(files)[0]
    if (!f.type.startsWith(`${kind}/`)) {
      addToast(`File "${f.name}" bukan ${namaJenis}.`, 'error')
      return
    }
    const maks = kind === 'video' ? muLimits.maxVideos : muLimits.maxAudios
    const sudahAda = kind === 'video' ? !!mullerVideo : !!mullerAudio
    if (maks === 0) {
      addToast(`Mode ${modeLabel} tidak memakai ${namaJenis}.`, 'error')
      return
    }
    if (sudahAda) {
      addToast(`${muMeta.label} menerima maks 1 ${namaJenis}. Hapus dulu yang lama bila mau ganti.`, 'error')
      return
    }
    const d = await deteksiDurasiMedia(f)
    const maksDetik = kind === 'video' ? muLimits.videoMaxSeconds : muLimits.audioMaxSeconds
    const minDetik = kind === 'video' ? muLimits.videoMinSeconds : 0
    if (maksDetik && d && d > maksDetik + 0.5) {
      addToast(`${kind === 'video' ? 'Video' : 'Audio'} referensi ${Math.round(d)} dtk melebihi batas mode ini (maks ${maksDetik} dtk)`, 'error')
      return
    }
    if (minDetik && d && d + 0.5 < minDetik) {
      addToast(`Video referensi ${Math.round(d)} dtk terlalu pendek untuk mode ini (min ${minDetik} dtk)`, 'error')
      return
    }
    if (kind === 'video') {
      setMullerVideo({ file: f, url: URL.createObjectURL(f) })
      setMullerMediaDurasi((x) => ({ ...x, video: d ?? undefined }))
    } else {
      setMullerAudio({ file: f, url: URL.createObjectURL(f) })
      setMullerMediaDurasi((x) => ({ ...x, audio: d ?? undefined }))
    }
  }

  // Extend dari kartu hasil Nxbot: ambil file hasil lewat jalur unduh
  // yang sudah ada (langsung → proxy same-origin), jadikan video sumber
  // mode Lanjutkan Video. Gagal ambil = tetap diantar ke mode Extend
  // dengan instruksi unduh manual + upload sendiri. Tidak ada charge
  // di langkah ini.
  const extendDariHasilOmni = async (item: { id: string; url: string; prompt?: string; ratio?: string }) => {
    if (omniExtendBusyId) return
    setOmniExtendBusyId(item.id)
    const keModeExtend = (file: File | null) => {
      if (isPremiumJalur) {
        biasaTerakhirRef.current = { provider: 'nexabot', model: 'nb:extend', ratio: item.ratio === '9:16' || item.ratio === '16:9' ? item.ratio : '9:16', quality: '15-1080' }
        pilihJalur('biasa')
      }
      setProvider('nexabot')
      setModel('nb:extend')
      setQuality('15-1080')
      if (item.ratio === '9:16' || item.ratio === '16:9') setRatio(item.ratio)
      if (file) {
        setRefFiles([file])
        setRefUrls([URL.createObjectURL(file)])
      } else {
        setRefFiles([])
        setRefUrls([])
      }
      setPrompt('')
      document.getElementById('omni-nxbot')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    try {
      const blob = await fetchItemVideo(item.url)
      if (blob.size < 1024) throw new Error('file hasil kosong')
      const file = new File([blob], `${nameHintFor(item.prompt)}-extend.mp4`, { type: blob.type || 'video/mp4' })
      keModeExtend(file)
      addToast('Video hasil sudah jadi video sumber di mode Lanjutkan Video. Tulis prompt kelanjutannya (boleh dikosongkan), lalu Generate.', 'success')
    } catch {
      keModeExtend(null)
      addToast('Video hasil belum bisa diambil otomatis. Unduh dulu videonya dari kartu hasil, lalu upload sendiri di langkah 6 mode Lanjutkan Video.', 'error')
    } finally {
      setOmniExtendBusyId(null)
    }
  }

  const handleAudioRefChange = (files: FileList | null) => {
    const file = files?.[0]
    if (!file || !file.type.startsWith('audio/')) return
    const url = URL.createObjectURL(file)
    const idx = refFiles.findIndex((f) => f.type.startsWith('audio/'))
    if (idx >= 0) {
      setRefFiles((prev) => prev.map((f, i) => (i === idx ? file : f)))
      setRefUrls((prev) => prev.map((u, i) => (i === idx ? url : u)))
    } else {
      // Audio selalu elemen terakhir (invariant: [gambar..., video?, audio?]).
      setRefFiles((prev) => [...prev, file])
      setRefUrls((prev) => [...prev, url])
    }
  }

  // ARKX SV labs non-MC: tambah (append) gambar sampai batas model, TANPA menimpa
  // gambar/video/audio referensi yang sudah ada. (handleNbImagesChange
  // menimpa seluruh set — cocok untuk Nexabot, salah untuk Seedance 2.5.)
  // Invariant urutan refFiles: [gambar..., video?, audio?].
  const handleSeaviImagesChange = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const max = seaviImageMax > 0 ? seaviImageMax : 0
    if (max === 0) return
    const incoming = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (incoming.length === 0) return
    const nonImgs = refFiles.filter((f) => !f.type.startsWith('image/'))
    const nonImgUrls = nonImgs.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f))
    const oldImgs = refFiles.filter((f) => f.type.startsWith('image/'))
    const merged = [...oldImgs, ...incoming].slice(0, max)
    const mergedUrls = merged.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f))
    setRefFiles([...merged, ...nonImgs])
    setRefUrls([...mergedUrls, ...nonImgUrls])
  }

  // ARKX PSbot: jumlah gambar mengikuti spec model (I2V 1-4, R2V 1-10, dst.).
  const handlePosbotImagesChange = (files: FileList | null) => {
    if (!files || files.length === 0 || posbotImageMax <= 0) return
    const incoming = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (incoming.length === 0) return
    const nonImgs = refFiles.filter((f) => !f.type.startsWith('image/'))
    const nonImgUrls = nonImgs.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f))
    const oldImgs = refFiles.filter((f) => f.type.startsWith('image/'))
    const merged = [...oldImgs, ...incoming].slice(0, posbotImageMax)
    const mergedUrls = merged.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f))
    setRefFiles([...merged, ...nonImgs])
    setRefUrls([...mergedUrls, ...nonImgUrls])
  }

  const handleDirghiImagesChange = (files: FileList | null) => {
    if (!files?.length || dirghiImageMax <= 0) return
    const incoming = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (!incoming.length) return
    const videos = refFiles.filter((f) => f.type.startsWith('video/'))
    const merged = [...refFiles.filter((f) => f.type.startsWith('image/')), ...incoming].slice(0, dirghiImageMax)
    const kept = [...merged, ...videos]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }

  const handleUniverseAiImagesChange = (files: FileList | null) => {
    if (!files?.length || universeAiImageMax <= 0) return
    const incoming = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (!incoming.length) return
    const merged = [...refFiles.filter((f) => f.type.startsWith('image/')), ...incoming].slice(0, universeAiImageMax)
    setRefUrls(merged.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(merged)
  }

  const handleUniverseAiVideoChange = (files: FileList | null) => {
    if (!files?.length || universeAiVideoMax <= 0) return
    const incoming = Array.from(files).filter((f) => f.type.startsWith('video/'))
    if (!incoming.length) return
    const images = refFiles.filter((f) => f.type.startsWith('image/'))
    const merged = [...refFiles.filter((f) => f.type.startsWith('video/')), ...incoming].slice(0, universeAiVideoMax)
    const kept = [...images, ...merged]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }

  const handleDirghiVideosChange = (files: FileList | null) => {
    if (!files?.length || dirghiVideoMax <= 0) return
    const incoming = Array.from(files).filter((f) => f.type.startsWith('video/'))
    if (!incoming.length) return
    const images = refFiles.filter((f) => f.type.startsWith('image/'))
    const merged = [...refFiles.filter((f) => f.type.startsWith('video/')), ...incoming].slice(0, dirghiVideoMax)
    const kept = [...images, ...merged]
    setRefUrls(kept.map((f) => refUrls[refFiles.indexOf(f)] || URL.createObjectURL(f)))
    setRefFiles(kept)
  }

  const refreshGallery = () => {
    setGalleryItems(getResults().filter((r) => r.page === 'image-to-video'))
  }

  const removeGalleryItem = (id: string) => {
    removeResult(id)
    refreshGallery()
  }

  const saveGalleryItem = (url: string) => {
    const item: CompletedResult = {
      id: `result-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      url,
      prompt: prompt.trim() || '(no prompt)',
      date: new Date().toISOString(),
      page: 'image-to-video',
      provider,
      model: currentModel?.label || model,
      ratio,
      duration: currentQuality?.duration,
      credits: totalCredits,
      // blob: URL preview input mati setelah reload — jangan simpan
      inputImageUrl: imgUrl && !imgUrl.startsWith('blob:') ? imgUrl : undefined,
    }
    // addResult otomatis skip blob: URL (lihat backgroundTasks) agar tak jadi ERR_FILE_NOT_FOUND
    addResult(item, { notify: false })
    refreshGallery()
    persistResultToR2(item.id, url)
  }

  const filteredGallery = galleryItems.filter((item) => {
    // blob: URL dari sesi lama sudah mati — jangan render agar tak ERR_FILE_NOT_FOUND
    if (!item.url) return false
    if (galleryFilter !== 'all' && item.provider !== galleryFilter) return false
    if (gallerySearch && !item.prompt.toLowerCase().includes(gallerySearch.toLowerCase()) && !(item.model || '').toLowerCase().includes(gallerySearch.toLowerCase())) return false
    return true
  })

  
  const galleryProviders = Array.from(new Set(galleryItems.map((i) => i.provider).filter(Boolean)))

  const generateWithCreatePulse = async (apiKey: string) => {
    const duration = currentQuality?.duration || 10
    const cost = cpCost(currentModel?.apiModel)
    const isAdmin = user?.role === 'admin'
    // usage_id dari respons /deduct — referensi refund paling presisi. Kalau deduct
    // gagal, nilai ini tetap undefined sehingga catch TIDAK mengembalikan saldo yang
    // memang tidak pernah terpotong.
    let chargeUsageId: number | undefined

    if (!isAdmin) {
      if (cpBalance < cost) {
        throw new Error(`Saldo tidak cukup (Rp ${cpBalance.toLocaleString('id-ID')}). Top up minimal Rp 10.000`)
      }

      addLog(`[1/4] 💰 Deducting saldo Rp ${cost.toLocaleString('id-ID')}...`, 'info', 'createpulse')
      setStatus((s) => ({ ...s, text: 'Deducting saldo...', pct: 5 }))

      const deductRes = await fetch('/api/createpulse/deduct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ model: currentModel?.apiModel || 'dreamina-seedance-2.0' }),
      })
      if (!deductRes.ok) {
        const d = await deductRes.json().catch(() => ({}))
        throw new Error(d.error || 'Gagal deduct saldo')
      }
      const deductData = await deductRes.json()
      setCpBalance(deductData.balance)
      chargeUsageId = typeof deductData.usage_id === 'number' && deductData.usage_id > 0 ? deductData.usage_id : undefined
      addLog(`[1/4] ✅ Saldo terpotong ✓ sisa Rp ${deductData.balance.toLocaleString('id-ID')}`, 'success', 'createpulse')
    } else {
      addLog(`[1/4] ⚡ Admin mode — skip saldo`, 'info', 'createpulse')
    }

    let batchId = ''
    try {
      addLog(`[2/4] 📤 Preparing images...`, 'info', 'createpulse')
      setStatus((s) => ({ ...s, text: 'Uploading images...', pct: 10 }))

      let initImageUrl = startFrameFile ? await uploadToCatbox(startFrameFile) : undefined
      let finalEndFrameUrl = endFrameFile ? await uploadToCatbox(endFrameFile) : undefined
      let imageReferenceUrls: string[] = []
      for (const f of refFiles) {
        const url = await uploadToCatbox(f)
        imageReferenceUrls.push(url)
      }

      if (initImageUrl) addLog(`[2/4] ✅ Start frame uploaded`, 'success', 'createpulse')
      if (finalEndFrameUrl) addLog(`[2/4] ✅ End frame uploaded`, 'success', 'createpulse')
      if (imageReferenceUrls.length) addLog(`[2/4] ✅ References: ${imageReferenceUrls.length} image(s)`, 'success', 'createpulse')
      if (!initImageUrl && !finalEndFrameUrl && imageReferenceUrls.length === 0) {
        addLog(`[2/4] ℹ️ No images (text-to-video mode)`, 'info', 'createpulse')
      }

      const body: any = {
        kind: 'video',
        model: currentModel?.apiModel || 'dreamina-seedance-2.0',
        prompt,
        aspect: ratio,
        duration,
      }

      if (initImageUrl) body.init_image_url = initImageUrl
      if (finalEndFrameUrl) body.end_frame_url = finalEndFrameUrl
      if (imageReferenceUrls.length > 0) body.image_reference_urls = imageReferenceUrls

      addLog(`[3/4] 🚀 Submitting to CreatePulse...`, 'info', 'createpulse')
      addLog(`   → model: ${body.model}`, 'debug', 'createpulse')
      addLog(`   → ratio: ${ratio} | duration: ${duration}s`, 'debug', 'createpulse')
      setStatus((s) => ({ ...s, text: 'Submitting to CreatePulse...', pct: 20 }))

      // Relay CreatePulse kini wajib login + tiket pembayaran (P0-3): kirim JWT
      // app dan usage_id hasil /deduct sebagai X-Provider-Charge. X-API-Key
      // hanya dikirim kalau member memakai kunci CreatePulse sendiri; kunci
      // server tidak pernah menyentuh browser.
      const submitHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      }
      if (chargeUsageId != null) submitHeaders['X-Provider-Charge'] = String(chargeUsageId)
      if (apiKey && !isServerKey(apiKey)) submitHeaders['X-API-Key'] = apiKey

      const submitRes = await fetch(`${CREATEPULSE_API}?action=generate`, {
        method: 'POST',
        headers: submitHeaders,
        body: JSON.stringify(body),
      })

      if (!submitRes.ok) {
        const err = await submitRes.json().catch(() => ({}))
        addLog(`[3/4] ❌ Submit failed: HTTP ${submitRes.status} — ${err.error || 'unknown'}`, 'error', 'createpulse')
        throw new Error(err.error || `HTTP ${submitRes.status}`)
      }

      const submitData = await submitRes.json()
      if (!submitData.ok) {
        addLog(`[3/4] ❌ Submit failed: ${submitData.error || 'unknown'}`, 'error', 'createpulse')
        throw new Error(submitData.error || 'Submit failed')
      }

      batchId = submitData.batchId
      addLog(`[3/4] ✅ Task created ✓ batchId=${batchId}`, 'success', 'createpulse')
      setStatus((s) => ({ ...s, text: `Sedang membuat… (batch: ${batchId.slice(0, 8)}…)`, pct: 40 }))

      addLog(`[4/4] ⏳ Polling for result...`, 'info', 'createpulse')
      const maxPolls = 300
      for (let i = 0; i < maxPolls; i++) {
        await new Promise((r) => setTimeout(r, 4000))

        const pollHeaders: Record<string, string> = { Authorization: `Bearer ${authToken}` }
        if (apiKey && !isServerKey(apiKey)) pollHeaders['X-API-Key'] = apiKey

        const pollRes = await fetch(`${CREATEPULSE_API}?action=status&batchId=${batchId}`, {
          headers: pollHeaders,
        })

        if (!pollRes.ok) {
          addLog(`[4/4] ⚠️ Poll #${i + 1}: HTTP ${pollRes.status} (retrying...)`, 'warn', 'createpulse')
          continue
        }

        const pollData = await pollRes.json()
        const pct = Math.min(90, 40 + (i / maxPolls) * 50)
        addLog(`[4/4] Poll #${i + 1}: status=${pollData.status || 'unknown'}`, 'debug', 'createpulse')
        setStatus((s) => ({ ...s, text: `Status: ${pollData.status}...`, pct }))

        if (pollData.status === 'done' && pollData.url) {
          let videoUrl = pollData.url.startsWith('http')
            ? pollData.url
            : `https://createpulse.online${pollData.url}`
          if (/^https?:\/\/localhost:\d+/i.test(videoUrl)) {
            videoUrl = videoUrl.replace(/^https?:\/\/localhost:\d+/i, 'https://createpulse.online')
          }
          addLog(`[4/4] ✅ Done ✓ ${videoUrl.slice(0, 60)}...`, 'success', 'createpulse')
          return videoUrl
        }

        if (pollData.status === 'failed') {
          addLog(`[4/4] ❌ Failed: ${pollData.error || 'unknown'}`, 'error', 'createpulse')
          throw new Error(pollData.error || 'Generation failed')
        }
      }

      addLog(`[4/4] ❌ Timeout after ${maxPolls} polls`, 'error', 'createpulse')
      throw new Error('Timeout: generation took too long')
    } catch (err: any) {
      if (!isAdmin) {
        // chargeUsageId == null → deduct dibatalkan / gagal total, tidak ada saldo
        // yang perlu ATAU boleh dikembalikan (menghindari refund "menyasar" usage lain).
        const refundBody = chargeUsageId != null
          ? { usage_id: chargeUsageId }
          : batchId ? { batch_id: batchId } : null
        if (refundBody) {
          addLog(`💸 Refunding Rp ${cost.toLocaleString('id-ID')}...`, 'warn', 'createpulse')
          try {
            const refundRes = await fetch('/api/createpulse/refund', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
              body: JSON.stringify(refundBody),
            })
            if (refundRes.ok) {
              const rd = await refundRes.json()
              setCpBalance(rd.balance)
              addLog(`✅ Refund berhasil ✓ saldo Rp ${rd.balance.toLocaleString('id-ID')}`, 'success', 'createpulse')
            }
          } catch (e) { console.warn('[ImageToVideo] Refund gagal:', e) }
        } else {
          addLog('💰 Tidak ada potongan saldo yang perlu dikembalikan (deduct batal).', 'info', 'createpulse')
        }
      }
      throw err
    }
  }

  const validateGenerate = (): string | null => {
    if (provider !== 'dirghi' && !(provider === 'seavi' && seaviSpec?.promptRequired === false) && !(provider === 'posbot' && posbotSpec?.promptRequired === false) && !(provider === 'nexabot' && model === 'nb:extend') && !nbBetaPromptOpsional && !(provider === 'universeai' && universeAiParsed && !universeAiParsed.mode.promptRequired) && !(provider === 'muller' && mullerModeSpec && mullerModeSpec.prompt !== 'required') && !prompt.trim()) return 'Prompt harus diisi'
    if (!hasActiveKey && !pakaiKunciServer && provider !== 'roboneo' && provider !== 'createpulse')
      return `Tidak ada API key aktif untuk ${PROVIDER_CONFIGS[provider].name}`
    if (provider === 'createpulse' && !authToken) return 'Login dulu untuk memakai CreatePulse'
    if (provider === 'createpulse' && user?.role !== 'admin' && cpBalance < cpCost(currentModel?.apiModel)) return 'Saldo CreatePulse tidak cukup. Top up minimal Rp 10.000'
    // ARKX Nxbot: paket aktif untuk mode ini = gratis, jadi cek saldo hanya saat tidak aktif.
    if (provider === 'nexabot' && user?.role !== 'admin' && !nbFreeForCurrentMode
      // Model Premium Credit boleh dibayar dari saldo Premium Credit ATAU
      // saldo Rupiah sebesar tarif modelnya — jangan blokir hanya karena
      // saldo Rupiah di bawah tarif generate reguler.
      && !(isPremiumCreditModelName(nbApiModel) && ((nbWallet?.premium_credits ?? 0) >= premiumUnitsForModel(nbApiModel) / 4 || (nbWallet?.balance ?? 0) >= premiumUnitsForModel(nbApiModel) * 250))
      && (nbWallet?.balance ?? 0) < (nbWallet?.price ?? NEXABOT_PRICE_FALLBACK))
      // Booster sedang tidak dijual: jangan mengarahkan member ke paket yang
      // tombolnya mati. Paket Unlimited semua mode tetap mencakup Omni + GPT Image.
      return NEXABOT_BOOSTER_COMING_SOON
        ? `Saldo ARKX Nxbot tidak cukup (${formatRp(nbWallet?.balance ?? 0)}). Top up saldo (untuk Omni Flash 1.2) atau ambil Paket Unlimited semua mode — Omni dan GPT Image gratis — di halaman Top Up ARKX Nxbot.`
        : `Saldo ARKX Nxbot tidak cukup (${formatRp(nbWallet?.balance ?? 0)}). Top up saldo atau ambil Premium Booster Rp 15.000/hari — Omni dan GPT Image unlimited — di halaman Booster.`
    // ARKX SV labs: wallet token internal (deduct saat generate). Tamu tanpa login
    // tetap bisa memakai key sendiri tanpa potongan internal.
    if (provider === 'seavi' && seaviSpec && user?.role !== 'admin' && authToken && (seaviTokens ?? 0) < seaviSpec.tokens)
      return `Token ARKX SV labs tidak cukup (${seaviTokens ?? 0} token, butuh ${seaviSpec.tokens} token). Top up di halaman Top Up ARKX SV labs (Rp 3.400 = 2 token).`
    if (provider === 'roboneo' && !imgFile) return 'Roboneo membutuhkan gambar input'
    if (provider === 'seavi' && seaviSpec) {
      // Panel SV labs: validasi yang sama dengan alasan di dekat tombol
      // (media hanya dari pool lampirannya sendiri, sebelum token dipotong).
      if (isSvLabs) return svValidationError
      const imgs = refFiles.filter((f) => f.type.startsWith('image/')).length
      const vids = refFiles.filter((f) => f.type.startsWith('video/')).length
      if (seaviSpec.imageMode === 'single' && imgs !== 1) return `${seaviSpec.label} membutuhkan tepat 1 gambar`
      if (seaviSpec.imageMode === 'multi') {
        if (imgs < (seaviSpec.imageMin ?? 0)) return `${seaviSpec.label} butuh minimal ${seaviSpec.imageMin} gambar`
        if (imgs > (seaviSpec.imageMax ?? 0)) return `${seaviSpec.label} maksimal ${seaviSpec.imageMax} gambar`
      }
      if (seaviSpec.videoMode === 'single' && !seaviSpec.videoOptional && vids !== 1) return `${seaviSpec.label} membutuhkan tepat 1 video referensi`
      if (seaviSpec.videoMode === 'single' && seaviSpec.videoOptional && vids > 1) return `${seaviSpec.label} maksimal 1 video referensi`
      if (seaviSpec.videoMode === 'multi' && vids > (seaviSpec.videoMax ?? 0)) return `${seaviSpec.label} maksimal ${seaviSpec.videoMax} video`
      if (seaviSpec.promptRequired === true && !prompt.trim()) return 'Prompt wajib diisi'
    }
    if (provider === 'posbot' && posbotSpec) {
      // Panel PSbot: validasi yang sama dengan alasan di dekat tombol
      // (media per mode dari pool lampirannya sendiri, sebelum saldo
      // Rupiah dipotong). Builder di bawah tetap gerbang akhir.
      if (isPsbot && psValidationError) return psValidationError
      // Validasi lewat builder yang sama dengan submit: gambar multi, video
      // referensi, dan syarat per mode (t2v/sfv/i2v/f2f/r2v) dicek sebelum
      // ARKX PSbot memotong saldo Rupiah.
      const images = refFiles.filter((f) => f.type.startsWith('image/'))
      try {
        buildPosbotPayload(posbotSpec, {
          imageUrls: images.map((_, i) => `local-image-${i}`),
          videoUrl: refFiles.some((f) => f.type.startsWith('video/')) ? 'local-video' : undefined,
          audioUrl: refFiles.some((f) => f.type.startsWith('audio/')) ? 'local-audio' : undefined,
          prompt: prompt.trim(),
          aspectRatio: ratio,
          duration: currentQuality?.duration,
          mode: posbotMode || undefined,
        })
      } catch (e: any) {
        return e?.message || 'Media input tidak sesuai model ARKX PSbot'
      }
      // Wallet Rupiah internal: cek kecukupan saldo sebelum generate (potongan
      // sebenarnya terjadi di /deduct). Tamu tanpa login tetap pakai key sendiri.
      if (user?.role !== 'admin' && authToken && (posbotWallet?.balance ?? 0) < posbotSpec.price) {
        return `Saldo ARKX PSbot tidak cukup (${formatRp(posbotWallet?.balance ?? 0)}, butuh ${formatRp(posbotSpec.price)}). Top up di halaman Top Up ARKX PSbot.`
      }
    }
    if (provider === 'dirghi') {
      if (!authToken) return 'Login dulu untuk memakai ARKX Drghi (server-managed, tanpa API key member).'
      if (dirghiAmbiguousRef.current) return 'Submit ARKX Drghi sebelumnya belum jelas hasilnya. Jangan generate ulang dulu — hubungi admin agar task/saldo dicek.'
      if (!dirghiSpec || !dirghiModeSpec) return 'Model ARKX Drghi tidak dikenal'
      // Panel Drghi: validasi yang sama dengan alasan di dekat tombol
      // (media per mode dari pool lampirannya sendiri, sebelum saldo
      // Rupiah dipotong). Builder di bawah tetap gerbang akhir.
      if (isDrghiUx && dgValidationError) return dgValidationError
      try {
        buildDirghiPayload(dirghiSpec, {
          mode: dirghiModeSpec.id,
          imageUrls: refFiles.filter((f) => f.type.startsWith('image/')).map((_, i) => `https://example.com/dirghi-image-${i}.jpg`),
          videoUrls: refFiles.filter((f) => f.type.startsWith('video/')).map((_, i) => `https://example.com/dirghi-video-${i}.mp4`),
          prompt: prompt.trim(), aspectRatio: ratio, duration: currentQuality?.duration,
        })
      } catch (e: any) { return e?.message || 'Media input tidak sesuai model ARKX Drghi' }
      if (user?.role !== 'admin' && dirghiWallet && dirghiWallet.balance < dirghiSpec.price) {
        return `Saldo ARKX Drghi tidak cukup (${formatRp(dirghiWallet.balance)}, butuh ${formatRp(dirghiSpec.price)}). Top up di halaman Top Up ARKX Drghi.`
      }
    }
    if (provider === 'universeai') {
      if (!authToken) return 'Login dulu untuk memakai ARKX Studio (server-managed, tanpa API key member).'
      if (!universeAiParsed) return 'Model ARKX Studio tidak dikenal'
      // Panel Studio: validasi yang sama dengan alasan di dekat tombol
      // (media per mode dari pool lampirannya sendiri, sebelum saldo
      // Rupiah dipotong). Builder di bawah tetap gerbang akhir.
      if (isStudioUx && stValidationError) return stValidationError
      let built: ReturnType<typeof buildUniverseAiPayload>
      try {
        if (universeAiIsEdit && universeAiBilledSeconds == null) {
          return 'Durasi video referensi belum terbaca untuk mode edit — tunggu sebentar, lalu coba lagi.'
        }
        built = buildUniverseAiPayload(universeAiParsed, {
          imageUrls: [
            ...(imgFile ? ['https://example.com/universeai-main.jpg'] : []),
            ...refFiles.filter((f) => f.type.startsWith('image/')).map((_, i) => `https://example.com/universeai-image-${i}.jpg`),
          ],
          videoUrl: refFiles.some((f) => f.type.startsWith('video/')) ? 'https://example.com/universeai-video.mp4' : undefined,
          audioUrl: universeAiAudioFile ? 'https://example.com/universeai-audio.mp3' : undefined,
          prompt: prompt.trim(), aspectRatio: ratio, duration: universeAiEffectiveDuration, resolution: currentQuality?.resolution,
        })
      } catch (e: any) { return e?.message || 'Media input tidak sesuai model ARKX Studio' }
      if (user?.role !== 'admin' && universeAiWallet && universeAiWallet.balance < built.price) {
        return `Saldo ARKX Studio tidak cukup (${formatRp(universeAiWallet.balance)}, butuh ${formatRp(built.price)}). Top up di halaman Top Up ARKX Studio.`
      }
    }
    if (provider === 'muller') {
      if (!authToken) return 'Login dulu untuk memakai ARKX Muller (server-managed, tanpa API key member).'
      if (!mullerObj || !mullerModeSpec) return 'Model ARKX Muller tidak dikenal — muat ulang katalog'
      // Panel Muller: validasi yang sama dengan alasan di dekat tombol
      // (media per mode katalog live, sebelum saldo Rupiah dipotong).
      // Pemeriksaan lama di bawah + deduct server tetap gerbang akhir.
      if (isMullerUx && muValidationError) return muValidationError
      if (mullerModeSpec.prompt === 'required' && !prompt.trim()) return 'Prompt wajib diisi untuk model ini'
      if (mullerImages.length < mullerModeSpec.images.min) return `Mode ${mullerModeSpec.label} butuh minimal ${mullerModeSpec.images.min} foto`
      if (mullerModeSpec.images.max > 0 && mullerImages.length > mullerModeSpec.images.max) return `Mode ${mullerModeSpec.label} maksimal ${mullerModeSpec.images.max} foto`
      if (mullerModeSpec.video.required && !mullerVideo) return 'Mode ini wajib video referensi'
      if (mullerModeSpec.audio.required && !mullerAudio) return 'Mode ini wajib audio referensi'
      const harga = mullerVariantPrice(mullerObj, mullerModeSpec.mode, mullerDurationEff, mullerResolutionEff)
      if (user?.role !== 'admin' && harga > 0 && (mullerSaldo?.balance ?? 0) < harga) {
        return `Saldo ARKX Muller tidak cukup (${formatRp(mullerSaldo?.balance ?? 0)}, butuh ~${formatRp(harga)}). Top up di halaman Top Up ARKX Muller.`
      }
    }
    if (provider === 'runninghub' && isRhSeedance26) {
      if (sd26Files.length === 0) return 'Seedance 2.6 Storyboard membutuhkan minimal 1 gambar referensi'
    } else if (provider === 'runninghub' && !imgFile) return isRhSeedance
      ? 'Seedance 2.0 Storyboard membutuhkan 1 gambar referensi'
      : 'RunningHub H3 I2V membutuhkan gambar input'
    if (provider === 'nexabot') {
      const nbMode = currentModel?.apiModel
      // ARKXVids 2.0: validasi penuh (prompt 12.000, media per mode, ukuran
      // file) dari pool lampirannya sendiri — sebelum saldo dipotong.
      if (isNbNexavids) return nvValidationError
      // Omni Nxbot: media hanya dari pool lampirannya sendiri (refFiles) —
      // imgFile/startFrameFile milik provider lain tidak boleh ikut terhitung.
      if (isOmniNxbot) return omniValidationError
      if (isNbPremiumBeta && nbBetaSpec) {
        return premiumBetaCekMedia(nbBetaSpec.model, nbBetaMode, {
          images: refFiles.filter((f) => f.type.startsWith('image/')).length,
          videos: refFiles.filter((f) => f.type.startsWith('video/')).length,
          audios: refFiles.filter((f) => f.type.startsWith('audio/')).length,
        })
      }
      const nbImages = [imgFile, startFrameFile, ...refFiles].filter((f): f is File => !!f && f.type.startsWith('image/'))
      const nbVideo = refFiles.find((f) => f.type.startsWith('video/'))
      const nbMediaErr = nbValidateMedia(nbMode, nbImages.length, nbVideo ? 1 : 0)
      if (nbMediaErr) return nbMediaErr
      // r2v jalur web: minimal 1 media + batas lampiran total (struct aturan
      // media tidak bisa menyatakan "total", relay menegakkan hal yang sama).
      if (nbMode === 'happywan45_r2v' || nbMode === 'seedance25flash_r2v' || nbMode === 'seedance26flash_r2v') {
        const totalMaks = nbMode === 'happywan45_r2v' ? 20 : 10
        const total = nbImages.length + (nbVideo ? 1 : 0)
        if (total < 1) return 'Reference to Video butuh minimal 1 media referensi (gambar/video) — upload dulu di panel input.'
        if (total > totalMaks) return `Reference to Video menerima maks total ${totalMaks} lampiran (sekarang ${total}).`
      }
    }
    return null
  }

  const showPosbotInterruption = (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    setStatus((s) => ({ ...s, show: true, text: `Pengecekan terhenti: ${message}` }))
    addLog(`Pengecekan terhenti; job tetap dapat dilanjutkan: ${message}`, 'warn', 'posbot')
  }

  const resumePosbot = async () => {
    const recovery = posbotRecoveryRef.current
    if (!recovery || generatingRef.current) return
    generatingRef.current = true
    setGenerating(true)
    setStatus((s) => ({ ...s, show: true, text: `Mengecek job ${recovery.jobCode}...` }))
    try {
      await recovery.run()
    } catch (err) {
      if (err instanceof PosbotJobFailed) {
        await recovery.fail(err)
        posbotRecoveryRef.current = null
        setPosbotUnresolved(false)
        setStatus((s) => ({ ...s, text: err.message }))
      } else showPosbotInterruption(err)
    } finally {
      generatingRef.current = false
      setGenerating(false)
    }
  }

  const showDirghiInterruption = (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    setStatus((s) => ({ ...s, show: true, text: `Pengecekan terhenti: ${message}` }))
    addLog(`Pengecekan terhenti; job ARKX Drghi tetap dapat dilanjutkan tanpa submit ulang: ${message}`, 'warn', 'dirghi')
  }

  const resumeDirghi = async () => {
    const recovery = dirghiRecoveryRef.current
    if (!recovery || generatingRef.current) return
    generatingRef.current = true
    setGenerating(true)
    setStatus((s) => ({ ...s, show: true, text: `Mengecek job ARKX Drghi ${recovery.taskId}...` }))
    try { await recovery.run() } catch (err) {
      if (err instanceof DirghiJobFailed) {
        await recovery.fail(err)
        dirghiRecoveryRef.current = null
        setDirghiUnresolved(false)
        setStatus((s) => ({ ...s, text: err.message }))
      } else showDirghiInterruption(err)
    } finally { generatingRef.current = false; setGenerating(false) }
  }

  const handleGenerate = async () => {
    if (posbotRecoveryRef.current || dirghiRecoveryRef.current || generatingRef.current || posbotStartingRef.current || dirghiStartingRef.current) return
    // Guard double-submit sinkron untuk SEMUA provider: generatingRef
    // dikunci di sini, sebelum generateNew await validasi/precheck saldo
    // (dulu baru dikunci sesudah precheck, klik ganda bisa dobel charge).
    generatingRef.current = true
    if (provider === 'posbot') posbotStartingRef.current = true
    if (provider === 'dirghi') dirghiStartingRef.current = true
    try { await generateNew() } finally {
      generatingRef.current = false
      posbotStartingRef.current = false
      dirghiStartingRef.current = false
    }
  }

  const generateNew = async () => {
    // Panggil di dalam gestur klik: prompt izin yang muncul tanpa gestur
    // diabaikan Chrome, sehingga notifikasi selesai tidak pernah tampil.
    // Helper sendiri mengecek preferensi user — jangan digerbangi notifEnabled,
    // karena state itu false justru saat izin masih `default`.
    promptForNotificationsIfNeeded().then((granted) => { if (granted) setNotifEnabled(true) })

    const validationError = validateGenerate()
    if (validationError) {
      addToast(validationError, 'error')
      return
    }

    // Pre-check saldo vs estimasi biaya sebelum upload dimulai.
    // CreatePulse & ARKX SV labs dilewati: keduanya memakai wallet internal yang
    // dicek di validateGenerate + deduct/refund di alur generate sendiri.
    if (provider !== 'createpulse' && provider !== 'seavi') {
      // ARKX Nxbot yang sudah gratis lewat paket tidak perlu cek saldo kredit
      // pribadi: biaya upstream ditanggung kunci server.
      const lewatiPrecheck = provider === 'nexabot' && nbFreeForCurrentMode && nexabotServerReady
      if (!lewatiPrecheck) {
        const preOpts = {
          serverKey: (provider === 'nexabot' && nexabotServerReady) || (provider === 'muller' && !!mullerSaldo?.server_key?.available),
          // RunningHub: tanpa key sendiri, precheck cek wallet (token master
          // server untuk member yang sudah top up / admin).
          authToken: authToken || undefined,
          isAdmin: user?.role === 'admin',
        }
        const pre = await precheckProviderBalance(provider, totalCredits, preOpts as any)
        if (!pre.ok) {
          addLog(`❌ ${pre.error}`, 'error', provider)
          addToast(pre.error || 'Saldo tidak cukup', 'error')
          return
        }
      }
    }

    setGenerating(true)
    successRef.current = false
    generatingRef.current = true
    clearLogs()
    setLogs([])
    setStatus({ show: true, text: 'Validasi...', pct: 2, time: '' })

    addLog(`🚀 Mulai generate video`, 'info', provider)
    addLog(`   Provider: ${PROVIDER_CONFIGS[provider].name}`, 'debug', provider)
    addLog(`   Model: ${currentModel?.label || model}`, 'debug', provider)
    const resolusiLog = String(currentQuality?.resolution || '720')
    addLog(isNbNexavids
      ? `   Rasio: ${ratio} | Mode: ${nvMeta.label}${nvModeUi === 'img' ? '' : ` | Durasi: ${nvDuration}s`} | Biaya: 0,5 Premium Credit (Rp500)`
      : provider === 'nexabot'
        ? `   Rasio: ${ratio} | Resolusi: ${resolusiLog.endsWith('p') ? resolusiLog : `${resolusiLog}p`}`
        : `   Rasio: ${ratio} | Durasi: ${currentQuality?.duration || 5}s`, 'debug', provider)
    addLog(`   Prompt: "${prompt.trim().slice(0, 80)}${prompt.trim().length > 80 ? '...' : ''}"`, 'debug', provider)

    const currentUser = useAuthStore.getState().user
    const logId = currentUser ? await logGenerationStart({
      page: 'image-to-video',
      provider,
      model: currentModel?.label || model,
      prompt: prompt.slice(0, 500),
      credits: currentModel?.cr || 0,
      slot_count: 1,
    }) : null

    let activeTaskId: string | null = null

    // Task sesi SELALU dibuat sejak awal: melindungi halaman dari eviksi
    // keep-alive, indikator konsisten, dan pegangan End Task di Settings.
    // Pindah menu/tab tidak menghentikan proses.
    let ephemeralTaskId: string | null = null
    {
      ephemeralTaskId = `i2v-live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      registerGenerationController(ephemeralTaskId)
      addActiveTask({
        id: ephemeralTaskId,
        taskId: ephemeralTaskId,
        roomId: '',
        token: '',
        model: currentModel?.label || model,
        prompt: prompt.trim() || '(no prompt)',
        startedAt: Date.now(),
        page: 'image-to-video',
        provider,
        ephemeral: true,
      })
    }

    const startTime = Date.now()
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000)
      setStatus((s) => ({
        ...s,
        time: `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`,
      }))
    }, 1000)

    try {
      throwIfGenerationStopped(ephemeralTaskId)
      if (provider === 'createpulse') {
        const rotation = await withTokenRotation<string>(
          'createpulse',
          async (apiKey, keyInfo) => {
            addLog(`Trying key: ${keyInfo.name || keyInfo.id}`)
            return await generateWithCreatePulse(apiKey)
          },
          {
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn')
            },
            onError: (err, key) => {
              if (detectTokenError('createpulse', err)) {
                addLog(`Key "${key.name}" is invalid: ${err.message}`, 'warn')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, PROVIDER_CONFIGS[provider].name)
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
       } else if (provider === 'roboneo') {
         if (!imgFile) {
           addLog('❌ Roboneo membutuhkan gambar input', 'error', 'roboneo')
           throw new Error('No image provided')
         }

         const uploadWithRetry = async (retryCount = 0): Promise<string> => {
           addLog(`[1/3] 🖼️ Normalizing & uploading image...${retryCount > 0 ? ` (retry ${retryCount})` : ''}`, 'info', 'roboneo')
           setStatus((s) => ({ ...s, text: `Normalize & upload image${retryCount > 0 ? ` (retry ${retryCount})` : ''}...`, pct: 10 }))
           setCompressDialog({ msg: 'Normalisasi gambar...', pct: 0 })
           try {
             const url = await uploadImageForRoboneo(imgFile, (msg, pct) => {
               if (pct !== undefined) setCompressDialog({ msg, pct })
             })
             setCompressDialog(null)
             addLog(`[1/3] ✅ Image uploaded ✓`, 'success', 'roboneo')
             return url
           } catch (e: any) {
             setCompressDialog(null)
             addLog(`[1/3] ❌ Upload gagal: ${e.message}`, 'error', 'roboneo')
             throw e
           }
         }

         let imageUrl = await uploadWithRetry(0)

         const MAX_FORMAT_RETRIES = 2
         let formatRetries = 0

         const submitAndPoll = async (currentImageUrl: string, apiKey: string, keyInfo: any) => {
              const tokenIdx = keys.roboneo?.findIndex(k => k.key === apiKey) ?? 0
              const totalTokens = keys.roboneo?.length || 0
              addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id} (${tokenIdx + 1}/${totalTokens})`, 'info', 'roboneo')
              setStatus((s) => ({ ...s, text: `Submit Roboneo ${model} (token ${tokenIdx + 1}/${totalTokens})...`, pct: 15 }))

              const balanceResult = await checkRoboneoBalance(apiKey)
              if (!balanceResult.ok) {
                addLog(`Balance check: ${balanceResult.error}`, 'warn', 'roboneo')
                throw new Error(`Token Roboneo tidak valid: ${balanceResult.error}`)
              }
              if (balanceResult.isValidUser === false) {
                throw new Error('Token Roboneo tidak valid (is_valid_user=false). Silakan update token.')
              }
              if (balanceResult.balance !== null && balanceResult.balance <= 0) {
                throw new Error('Balance kosong! Tidak ada credit untuk generate.')
              }
              if (balanceResult.balance !== null && balanceResult.balance < totalCredits) {
                throw new Error(`Balance tidak cukup! Butuh ${totalCredits} credit, hanya ada ${balanceResult.balance}.`)
              }
              addLog(`💰 Balance: ${balanceResult.balance ?? 'unknown'} credits`, 'info', 'roboneo')

              const resolution = currentQuality?.resolution || quality?.match(/(\d+p)/)?.[1]
              const soundEnabled = currentQuality?.sound || (quality?.includes('on') || quality?.includes('audio') ? 'on' : 'off')
              const videoDuration = currentQuality?.duration || 10

               addLog(`[2/3] 🚀 Submitting to Roboneo ${model}...`, 'info', 'roboneo')
               addLog(`   → resolution: ${resolution || 'default'}`, 'debug', 'roboneo')
               addLog(`   → sound: ${soundEnabled} | duration: ${videoDuration}s`, 'debug', 'roboneo')
               const modelParts = model.split(':')
               const modelVersion = modelParts[1]?.includes('v21') ? 'v21' : 'v26'
               const { taskId, roomId, nodeId } = await submitRoboneoI2V({
                 accessToken: apiKey,
                 imageUrl: currentImageUrl,
                 prompt: prompt.trim() || undefined,
                 modelKey: model,
                 modelVersion,
                 ratio,
                 duration: videoDuration,
                 resolution,
                 sound: soundEnabled,
                 quality,
               })
              addLog(`[2/3] ✅ Task created ✓ id=${taskId.slice(0, 20)}...`, 'success', 'roboneo')

             addActiveTask({
               id: taskId,
               taskId,
               roomId,
               nodeId,
               token: apiKey,
               model: currentModel?.label || model,
               prompt: prompt.trim() || '(no prompt)',
               startedAt: Date.now(),
               page: 'image-to-video',
             })
             activeTaskId = taskId

             addLog(`[3/3] ⏳ Polling for result...`, 'info', 'roboneo')
             setStatus((s) => ({ ...s, text: 'Sedang membuat…', pct: 25 }))
             const videoUrl = await pollRoboneoI2V(
               apiKey, taskId, roomId,
               (status, pct) => {
                 addLog(`⏳ Roboneo ${status} (${pct}%)`, 'debug', 'roboneo')
                 setStatus((s) => ({ ...s, pct, text: `Roboneo ${status} (${pct}%)` }))
               },
               3600000,
               undefined,
               nodeId
             )
             setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
             addLog(`✅ Video selesai ✓`, 'success', 'roboneo')

             removeActiveTask(taskId)
             activeTaskId = null
             return { videoUrl, taskId, roomId }
         }

         const rotation = await withTokenRotation<{ videoUrl: string; taskId: string; roomId: string }>(
           'roboneo',
           async (apiKey, keyInfo) => {
             try {
               return await submitAndPoll(imageUrl, apiKey, keyInfo)
             } catch (err: any) {                if (isRoboneoFormatError(err.message) && formatRetries < MAX_FORMAT_RETRIES) {
                  formatRetries++

                 addLog(`⚠️ Format error detected (retry ${formatRetries}/${MAX_FORMAT_RETRIES}): re-uploading image...`, 'warn', 'roboneo')
                 setStatus((s) => ({ ...s, text: `Re-uploading image (retry ${formatRetries})...`, pct: 10 }))
                 imageUrl = await uploadWithRetry(formatRetries)
                 addLog(`✅ Re-uploaded ✓ new URL: ${imageUrl.slice(0, 80)}...`, 'success', 'roboneo')
                 return await submitAndPoll(imageUrl, apiKey, keyInfo)
               }
               throw err
             }
           },
           {
             requiredCredits: totalCredits,
             onKeySwitch: (from, to, attempt) => {
               addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'roboneo')
               if (activeTaskId) removeActiveTask(activeTaskId)
               activeTaskId = null
             },
             onError: (err, key) => {
               if (detectTokenError('roboneo', err)) {
                 addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'roboneo')
               }
             },
           }
         )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!.videoUrl, ...prev])
          addResult({
            id: `roboneo-${Date.now()}`,
            url: rotation.result!.videoUrl,
            prompt: prompt.trim() || '(no prompt)',
            date: new Date().toISOString(),
            page: 'image-to-video',
            provider,
            model: currentModel?.label || model,
            ratio,
            duration: currentQuality?.duration,
            credits: totalCredits,
            inputImageUrl: imgUrl && !imgUrl.startsWith('blob:') ? imgUrl : undefined,
            taskUrl: rotation.result!.roomId ? `https://www.roboneo.com/team_studio?room_id=${rotation.result!.roomId}` : undefined,
          }, { notify: false })
          persistResultToR2(`roboneo-${Date.now()}`, rotation.result!.videoUrl)
          refreshGallery()
          window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
          successRef.current = true
          notifyGenerationComplete(currentModel?.label || model, 'Roboneo')
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'roboneo')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'seavi') {
        if (!seaviSpec) throw new Error('Model ARKX SV labs tidak dikenal')
        const seaviImageUrls: string[] = []
        let seaviVideoUrls: string[] = []
        let seaviAudioUrl: string | undefined
        addLog(`[1/3] 🖼️ Menyiapkan media...`, 'info', 'seavi')
        for (const f of refFiles.filter((x) => x.type.startsWith('image/'))) {
          const u = await uploadToCatbox(f)
          seaviImageUrls.push(u)
          addLog(`[1/3] ✅ Gambar terunggah ✓ ${u.slice(0, 60)}...`, 'success', 'seavi')
        }
        const videoFiles = seaviSpec.videoMode === 'none'
          ? []
          : refFiles.filter((f) => f.type.startsWith('video/')).slice(0, seaviSpec.videoMax ?? 1)
        for (const videoFile of videoFiles) {
          const vu = await uploadToCatbox(videoFile)
          seaviVideoUrls.push(vu)
          addLog(`[1/3] ✅ Video referensi terunggah ✓`, 'success', 'seavi')
        }
        const audioFile = seaviSpec.audio ? refFiles.find((f) => f.type.startsWith('audio/')) : undefined
        if (audioFile) {
          seaviAudioUrl = await uploadToCatbox(audioFile)
          addLog(`[1/3] ✅ Audio terunggah ✓`, 'success', 'seavi')
        }

        // Validasi payload SEBELUM potong token — media yang tidak sesuai
        // (mis. video untuk model tanpa video_url) gagal cepat tanpa refund.
        try {
          buildSeaviPayload(seaviSpec, {
            imageUrls: seaviImageUrls,
            videoUrls: seaviVideoUrls,
            audioUrl: seaviAudioUrl,
            prompt: prompt.trim(),
            aspectRatio: ratio,
            duration: currentQuality?.duration,
          })
        } catch (e: any) {
          throw new Error(e?.message || 'Media input tidak sesuai model ARKX SV labs')
        }

        // Wallet token internal: potong di depan. Tamu tanpa login tetap bisa
        // memakai key sendiri tanpa potongan internal.
        const seaviIsAdmin = user?.role === 'admin'
        const seaviUnits = 1
        const seaviCost = seaviSpec.tokens * seaviUnits
        if (!seaviIsAdmin && authToken) {
          if ((seaviTokens ?? 0) < seaviCost) {
            throw new Error(`Token ARKX SV labs tidak cukup (${seaviTokens ?? 0} token, butuh ${seaviCost} token). Top up di halaman Top Up ARKX SV labs (Rp 3.400 = 2 token).`)
          }
          addLog(`[1/3] 💰 Memotong ${seaviCost} token ARKX SV labs...`, 'info', 'seavi')
          const charge = await chargeSeaviWallet(authToken, seaviSpec.id, seaviUnits)
          seaviChargeRef.current = charge.batchId
          seaviChargeIdRef.current = charge.usageId ?? null
          setSeaviTokens(charge.tokens)
          addLog(`[1/3] ✅ Token terpotong ✓ sisa ${charge.tokens} token`, 'success', 'seavi')
        } else if (seaviIsAdmin) {
          addLog(`[1/3] ⚡ Admin mode — skip token`, 'info', 'seavi')
        }

        const rotation = await withTokenRotation<string>(
          'seavi',
          async (apiKey, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'seavi')
            const bal = await fetchSeaviBalance(apiKey)
            if (bal.ok && typeof bal.balance === 'number') {
              addLog(`💰 Saldo: ${bal.balance} token`, 'info', 'seavi')
            }
            return await generateWithSeavi({
              apiKey,
              chargeId: seaviChargeIdRef.current,
              spec: seaviSpec,
              imageUrls: seaviImageUrls,
              videoUrls: seaviVideoUrls,
              audioUrl: seaviAudioUrl,
              prompt: prompt.trim(),
              aspectRatio: ratio,
              duration: currentQuality?.duration,
              onLog: (msg, level) => addLog(msg, level as any, 'seavi'),
              onStatus: (text, pct) => setStatus((s) => ({ ...s, pct, text: `[ARKX SV labs] ${text}` })),
            })
          },
          {
            // Tanpa API key sendiri: member yang sudah top up tetap bisa
            // generate lewat kunci server (relay menolak dengan pesan jelas
            // kalau syaratnya belum terpenuhi).
            allowServerKey: true,
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'seavi')
            },
            onError: (err, key) => {
              if (detectTokenError('seavi', err)) {
                addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'seavi')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          try {
            const blob = await fetch(rotation.result).then((r) => r.blob())
            addResult({
              id: `seavi-${Date.now()}`,
              url: URL.createObjectURL(blob),
              prompt: prompt.trim(),
              date: new Date().toISOString(),
              page: 'image-to-video',
              provider: 'seavi',
              model: currentModel?.label || model,
              ratio,
              duration: currentQuality?.duration,
              credits: totalCredits,
            }, { notify: false })
          } catch {
            addResult({
              id: `seavi-${Date.now()}`,
              url: rotation.result,
              prompt: prompt.trim(),
              date: new Date().toISOString(),
              page: 'image-to-video',
              provider: 'seavi',
              model: currentModel?.label || model,
              ratio,
              duration: currentQuality?.duration,
              credits: totalCredits,
            }, { notify: false })
          }
          refreshGallery()
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'ARKX SV labs')
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'seavi')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'posbot') {
        if (!posbotSpec) throw new Error('Model ARKX PSbot tidak dikenal')
        const spec = posbotSpec
        addLog(`[1/3] 🖼️ Menyiapkan media...`, 'info', 'posbot')
        const posbotImageUrls: string[] = []
        for (const f of refFiles.filter((x) => x.type.startsWith('image/'))) {
          const u = await uploadToCatbox(f)
          posbotImageUrls.push(u)
          addLog(`[1/3] ✅ Gambar terunggah ✓ ${u.slice(0, 60)}...`, 'success', 'posbot')
        }
        let posbotVideoUrl: string | undefined
        const posbotVideoFile = spec.videoMode !== 'none'
          ? refFiles.find((f) => f.type.startsWith('video/'))
          : undefined
        if (posbotVideoFile) {
          posbotVideoUrl = await uploadToCatbox(posbotVideoFile)
          addLog(`[1/3] ✅ Video referensi terunggah ✓`, 'success', 'posbot')
        }
        let posbotAudioUrl: string | undefined
        const posbotAudioFile = spec.audio ? refFiles.find((f) => f.type.startsWith('audio/')) : undefined
        if (posbotAudioFile) {
          posbotAudioUrl = await uploadToCatbox(posbotAudioFile)
          addLog(`[1/3] ✅ Audio terunggah ✓`, 'success', 'posbot')
        }
        const mediaMode = posbotMode || undefined

        // Validasi payload sebelum submit — ARKX PSbot memotong saldo saat POST
        // /generate sukses, jadi input yang salah harus gagal di sini.
        let payload: ReturnType<typeof buildPosbotPayload>
        try {
          payload = buildPosbotPayload(spec, {
            imageUrls: posbotImageUrls,
            videoUrl: posbotVideoUrl,
            audioUrl: posbotAudioUrl,
            duration: currentQuality?.duration,
            prompt: prompt.trim(),
            aspectRatio: ratio,
            mode: mediaMode,
          })
        } catch (e: any) {
          throw new Error(e?.message || 'Media input tidak sesuai model ARKX PSbot')
        }

        // Wallet Rupiah internal: potong di depan (sama seperti ARKX SV labs). Tamu
        // tanpa login & admin tidak dipotong; admin tetap bisa pakai key sendiri.
        const posbotIsAdmin = user?.role === 'admin'
        const posbotUnits = 1
        const posbotCost = spec.price * posbotUnits
        if (!posbotIsAdmin && authToken) {
          if ((posbotWallet?.balance ?? 0) < posbotCost) {
            throw new Error(`Saldo ARKX PSbot tidak cukup (${formatRp(posbotWallet?.balance ?? 0)}, butuh ${formatRp(posbotCost)}). Top up di halaman Top Up ARKX PSbot.`)
          }
          addLog(`[1/3] 💰 Memotong ${formatRp(posbotCost)} saldo ARKX PSbot...`, 'info', 'posbot')
          const charge = await chargePosbotWallet(authToken, spec.id, posbotUnits)
          posbotChargeRef.current = charge.batchId
          posbotChargeIdRef.current = charge.usageId ?? null
          setPosbotWallet((w) => (w ? { ...w, balance: charge.balance } : w))
          addLog(`[1/3] ✅ Saldo terpotong ✓ sisa ${formatRp(charge.balance)}`, 'success', 'posbot')
        } else if (posbotIsAdmin) {
          addLog(`[1/3] ⚡ Admin mode — skip potongan saldo`, 'info', 'posbot')
        }

        const rotation = await withTokenRotation<{ jobCode: string; apiKey: string }>(
          'posbot',
          async (apiKey, keyInfo) => {
            addLog(`Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'posbot')
            const jobCode = await submitPosbotGeneration(apiKey, payload, posbotChargeIdRef.current)
            return { jobCode, apiKey }
          },
          {
            // Tanpa API key sendiri: member yang sudah top up tetap bisa
            // generate lewat kunci server (relay menolak dengan pesan jelas
            // kalau syaratnya belum terpenuhi).
            allowServerKey: true,
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Kunci/saldo bermasalah! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'posbot')
            },
            onError: (err, key) => {
              if (detectTokenError('posbot', err)) {
                addLog(`⚠️ Key "${key.name}": ${err.message}`, 'warn', 'posbot')
              }
            },
          }
        )
        if (!rotation.ok || !rotation.result) throw new Error(rotation.error || 'ARKX PSbot generation failed')

        const { jobCode, apiKey } = rotation.result
        const chargeBatch = posbotChargeRef.current
        const chargeId = posbotChargeIdRef.current
        const rid = `posbot-${jobCode}`
        const monitorAndSave = async () => {
          const { url: videoUrl } = await pollPosbotStatus(apiKey, jobCode, {
            onLog: (msg, level) => addLog(msg, level as any, 'posbot'),
            onStatus: (text, pct) => setStatus((s) => ({ ...s, pct, text: `[ARKX PSbot] ${text}` })),
          })
          setResults((prev) => prev.includes(videoUrl) ? prev : [videoUrl, ...prev])
          addResult({
            id: rid,
            url: videoUrl,
            prompt: prompt.trim() || '(no prompt)',
            date: new Date().toISOString(),
            page: 'image-to-video',
            provider: 'posbot',
            model: currentModel?.label || model,
            ratio,
            duration: currentQuality?.duration,
            credits: totalCredits,
          }, { notify: false })
          persistResultToR2(rid, videoUrl)
          refreshGallery()
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: 'Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'ARKX PSbot')
          if (logId) logGenerationComplete(logId, { status: 'completed', result_url: videoUrl, duration_ms: Date.now() - startTime })
          posbotRecoveryRef.current = null
          setPosbotUnresolved(false)
        }
        posbotRecoveryRef.current = {
          jobCode,
          run: monitorAndSave,
          fail: async (error) => {
            if (chargeBatch && authToken) {
              const refunded = await refundPosbotWallet(authToken, { batch_id: chargeBatch })
              if (refunded != null) setPosbotWallet((w) => w ? { ...w, balance: refunded } : w)
            }
            if (logId) logGenerationFailed(logId, error.message, Date.now() - startTime)
            addLog(`Job ${jobCode} gagal (usage ${chargeId ?? 'admin'}): ${error.message}`, 'error', 'posbot')
          },
        }
        setPosbotUnresolved(true)
        await monitorAndSave()
      } else if (provider === 'dirghi') {
        if (!dirghiSpec || !dirghiModeSpec) throw new Error('Model ARKX Drghi tidak dikenal')
        if (!authToken) throw new Error('Login dulu untuk memakai ARKX Drghi')
        const spec = dirghiSpec
        addLog(`[1/3] 🖼️ Menyiapkan media ARKX Drghi...`, 'info', 'dirghi')
        const dirghiImageUrls: string[] = []
        for (const f of refFiles.filter((x) => x.type.startsWith('image/'))) {
          dirghiImageUrls.push(await uploadToCatbox(f))
          addLog(`[1/3] ✅ Foto terunggah ✓`, 'success', 'dirghi')
        }
        const dirghiUploadedVideoUrls: string[] = []
        for (const f of refFiles.filter((x) => x.type.startsWith('video/'))) {
          dirghiUploadedVideoUrls.push(await uploadToCatbox(f))
          addLog(`[1/3] ✅ Video referensi terunggah ✓`, 'success', 'dirghi')
        }
        let payload: ReturnType<typeof buildDirghiPayload>
        try {
          payload = buildDirghiPayload(spec, {
            mode: dirghiModeSpec.id, imageUrls: dirghiImageUrls, videoUrls: dirghiUploadedVideoUrls,
            prompt: prompt.trim(), aspectRatio: ratio, duration: currentQuality?.duration,
          })
        } catch (e: any) { throw new Error(e?.message || 'Media input tidak sesuai model ARKX Drghi') }
        if (user?.role !== 'admin') {
          if (dirghiWallet && dirghiWallet.balance < spec.price) {
            throw new Error(`Saldo ARKX Drghi tidak cukup (${formatRp(dirghiWallet.balance)}, butuh ${formatRp(spec.price)}). Top up di halaman Top Up ARKX Drghi.`)
          }
          addLog(`[1/3] 💰 Memotong ${formatRp(spec.price)} saldo ARKX Drghi...`, 'info', 'dirghi')
          const charge = await chargeDirghiWallet(authToken, spec.id, 1)
          dirghiChargeRef.current = charge.batchId
          dirghiChargeIdRef.current = charge.usageId ?? null
          setDirghiWallet((w) => (w ? { ...w, balance: charge.balance } : w))
          addLog(`[1/3] ✅ Saldo terpotong ✓ sisa ${formatRp(charge.balance)}`, 'success', 'dirghi')
        } else addLog(`[1/3] ⚡ Admin mode — skip potongan saldo`, 'info', 'dirghi')
        addLog(`[2/3] 🚀 Submit ${spec.label}...`, 'info', 'dirghi')
        const submitted = await submitDirghiGeneration(payload, dirghiChargeIdRef.current)
        const taskId = submitted.taskId
        const chargeBatch = dirghiChargeRef.current
        const chargeId = dirghiChargeIdRef.current
        const rid = `dirghi-${taskId}`
        addLog(`[2/3] ✅ Job ARKX Drghi dibuat ✓ ${taskId}`, 'success', 'dirghi')
        const monitorAndSave = async () => {
          const { url: videoUrl } = await pollDirghiStatus(taskId, {
            signal: registerGenerationController(ephemeralTaskId!),
            onLog: (msg, level) => addLog(msg, level as any, 'dirghi'),
            onStatus: (text, pct) => setStatus((s) => ({ ...s, pct, text: `[ARKX Drghi] ${text}` })),
          })
          setResults((prev) => prev.includes(videoUrl) ? prev : [videoUrl, ...prev])
          addResult({
            id: rid, url: videoUrl, prompt: prompt.trim() || '(no prompt)', date: new Date().toISOString(),
            page: 'image-to-video', provider: 'dirghi', model: currentModel?.label || model,
            ratio, duration: currentQuality?.duration, credits: totalCredits,
          }, { notify: false })
          persistResultToR2(rid, videoUrl)
          refreshGallery()
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: 'Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'ARKX Drghi')
          if (logId) logGenerationComplete(logId, { status: 'completed', result_url: videoUrl, duration_ms: Date.now() - startTime })
          dirghiRecoveryRef.current = null
          setDirghiUnresolved(false)
        }
        dirghiRecoveryRef.current = {
          taskId, run: monitorAndSave,
          fail: async (error) => {
            if (chargeBatch && authToken) {
              const refunded = await refundDirghiWallet(authToken, { batch_id: chargeBatch })
              if (refunded != null) setDirghiWallet((w) => w ? { ...w, balance: refunded } : w)
            }
            if (logId) logGenerationFailed(logId, error.message, Date.now() - startTime)
            addLog(`Job ARKX Drghi ${taskId} gagal (usage ${chargeId ?? 'admin'}): ${error.message}`, 'error', 'dirghi')
          },
        }
        setDirghiUnresolved(true)
        await monitorAndSave()
      } else if (provider === 'universeai') {
        if (!universeAiParsed) throw new Error('Model ARKX Studio tidak dikenal')
        if (!authToken) throw new Error('Login dulu untuk memakai ARKX Studio')
        const spec = universeAiParsed.spec
        addLog(`[1/3] 🖼️ Menyiapkan media ARKX Studio...`, 'info', 'universeai')
        const universeImageUrls: string[] = []
        const universeImageFiles = [imgFile, ...refFiles.filter((x) => x.type.startsWith('image/'))]
          .filter((f): f is File => !!f)
          .slice(0, universeAiImageMax)
        for (const f of universeImageFiles) {
          universeImageUrls.push(await uploadToCatbox(f))
          addLog(`[1/3] ✅ Foto terunggah ✓`, 'success', 'universeai')
        }
        let universeAudioUrl: string | undefined
        if (universeAiAudioFile) {
          universeAudioUrl = await uploadToCatbox(universeAiAudioFile, 'audio')
          addLog(`[1/3] ✅ Audio referensi terunggah ✓`, 'success', 'universeai')
        }
        let universeVideoUrl: string | undefined
        for (const f of refFiles.filter((x) => x.type.startsWith('video/'))) {
          universeVideoUrl = await uploadToCatbox(f)
          addLog(`[1/3] ✅ Video referensi terunggah ✓`, 'success', 'universeai')
          break
        }
        let built: ReturnType<typeof buildUniverseAiPayload>
        try {
          if (universeAiIsEdit && universeAiBilledSeconds == null) {
            throw new Error('Durasi video referensi belum terbaca untuk mode edit — tunggu sebentar, lalu coba lagi.')
          }
          built = buildUniverseAiPayload(universeAiParsed, {
            imageUrls: universeImageUrls, videoUrl: universeVideoUrl, audioUrl: universeAudioUrl, prompt: prompt.trim(), aspectRatio: ratio,
            duration: universeAiEffectiveDuration, resolution: currentQuality?.resolution,
          })
        } catch (e: any) { throw new Error(e?.message || 'Media input tidak sesuai model ARKX Studio') }
        if (user?.role !== 'admin') {
          if (universeAiWallet && universeAiWallet.balance < built.price) {
            throw new Error(`Saldo ARKX Studio tidak cukup (${formatRp(universeAiWallet.balance)}, butuh ${formatRp(built.price)}). Top up di halaman Top Up ARKX Studio.`)
          }
          addLog(`[1/3] 💰 Memotong ${formatRp(built.price)} saldo ARKX Studio...`, 'info', 'universeai')
          const charge = await chargeUniverseAiWallet(authToken, built.comboKey, 1)
          universeAiChargeRef.current = charge.batchId
          universeAiChargeIdRef.current = charge.usageId ?? null
          setUniverseAiWallet((w) => (w ? { ...w, balance: charge.balance } : w))
          addLog(`[1/3] ✅ Saldo terpotong ✓ sisa ${formatRp(charge.balance)}`, 'success', 'universeai')
        } else addLog(`[1/3] ⚡ Admin mode — skip potongan saldo`, 'info', 'universeai')
        addLog(`[2/3] 🚀 Submit ${spec.name}...`, 'info', 'universeai')
        const submitted = await submitUniverseAiGeneration(built.payload, universeAiChargeIdRef.current)
        const taskId = submitted.taskId
        const rid = `universeai-${taskId}`
        addLog(`[2/3] ✅ Job ARKX Studio dibuat ✓ ${taskId}`, 'success', 'universeai')
        const { url: videoUrl } = await pollUniverseAiStatus(taskId, {
          signal: registerGenerationController(ephemeralTaskId!),
          onLog: (msg, level) => addLog(msg, level as any, 'universeai'),
          onStatus: (text, pct) => setStatus((s) => ({ ...s, pct, text: `[ARKX Studio] ${text}` })),
        })
        addLog(`[3/3] ✅ Video ARKX Studio selesai ✓`, 'success', 'universeai')
        setResults((prev) => prev.includes(videoUrl) ? prev : [videoUrl, ...prev])
        addResult({
          id: rid, url: videoUrl, prompt: prompt.trim() || '(no prompt)', date: new Date().toISOString(),
          page: 'image-to-video', provider: 'universeai', model: currentModel?.label || model,
          ratio, duration: universeAiEffectiveDuration, credits: totalCredits,
        }, { notify: false })
        persistResultToR2(rid, videoUrl)
        refreshGallery()
        successRef.current = true
        setStatus((s) => ({ ...s, pct: 100, text: 'Selesai!' }))
        notifyGenerationComplete(currentModel?.label || model, 'ARKX Studio')
        if (logId) logGenerationComplete(logId, { status: 'completed', result_url: videoUrl, duration_ms: Date.now() - startTime })
      } else if (provider === 'muller') {
        if (!mullerObj || !mullerModeSpec) throw new Error('Model ARKX Muller tidak dikenal')
        if (!authToken) throw new Error('Login dulu untuk memakai ARKX Muller')
        addLog(`[1/3] 🖼️ Menyiapkan media ARKX Muller (${mullerModeSpec.label})...`, 'info', 'muller')
        const mullerImageUrls: string[] = []
        for (const it of mullerImages.slice(0, mullerModeSpec.images.max || mullerImages.length)) {
          mullerImageUrls.push(await uploadToCatbox(it.file))
          addLog(`[1/3] ✅ Foto terunggah ✓`, 'success', 'muller')
        }
        let mullerVideoUrl: string | undefined
        if (mullerVideo) {
          mullerVideoUrl = await uploadToCatbox(mullerVideo.file)
          addLog(`[1/3] ✅ Video referensi terunggah ✓`, 'success', 'muller')
        }
        let mullerAudioUrl: string | undefined
        if (mullerAudio) {
          mullerAudioUrl = await uploadToCatbox(mullerAudio.file, 'audio')
          addLog(`[1/3] ✅ Audio referensi terunggah ✓`, 'success', 'muller')
        }
        const mullerBody: Record<string, unknown> = { model: mullerObj.id, mode: mullerModeSpec.mode, send_to_telegram: false }
        if (prompt.trim()) mullerBody.prompt = prompt.trim()
        if (mullerImageUrls.length && mullerModeSpec.images.max > 0) mullerBody.images = mullerImageUrls.slice(0, mullerModeSpec.images.max)
        if (mullerVideoUrl && (mullerModeSpec.video.required || mullerModeSpec.video.maxSeconds > 0)) mullerBody.video = mullerVideoUrl
        if (mullerAudioUrl && (mullerModeSpec.audio.required || mullerModeSpec.audio.maxSeconds > 0)) mullerBody.audio = mullerAudioUrl
        if (mullerDurationEff != null) mullerBody.duration = mullerDurationEff
        if (mullerResolutionEff) mullerBody.resolution = mullerResolutionEff
        if (mullerAspect) mullerBody.aspect_ratio = mullerAspect

        const potong = await mullerDeduct(authToken, {
          model: mullerObj.id, mode: mullerModeSpec.mode,
          duration: mullerDurationEff, resolution: mullerResolutionEff,
        })
        mullerChargeRef.current = potong.usage_id
        if (user?.role !== 'admin') {
          addLog(`[1/3] 💰 Saldo ARKX Muller ${potong.estimate ? 'ditahan ±' : 'terpotong '}${formatRp(potong.deducted)}${potong.estimate ? ' (harga perkiraan — kelebihan biaya akhir dikembalikan otomatis, kekurangan ditanggung operator)' : ''} ✓ sisa ${formatRp(potong.balance)}`, 'success', 'muller')
        } else {
          addLog(`[1/3] ⚡ Admin mode — skip potongan saldo`, 'info', 'muller')
        }
        setMullerSaldo((w) => (w ? { ...w, balance: potong.balance } : w))

        addLog(`[2/3] 🚀 Submit ${mullerObj.name || mullerObj.id}...`, 'info', 'muller')
        const mullerData = await mullerCreateTask('', mullerBody, potong.usage_id)
        const mullerTaskIdVal = mullerTaskId(mullerData)
        if (!mullerTaskIdVal) throw new Error('Muller tidak mengembalikan ID task')
        addLog(`[2/3] ✅ Job ARKX Muller dibuat ✓ ${mullerTaskIdVal}`, 'success', 'muller')
        const { url: mullerUrl } = await pollMullerTask(mullerTaskIdVal, {
          signal: registerGenerationController(ephemeralTaskId!),
          timeoutMs: 120 * 60_000,
          onStatus: (text, pct) => setStatus((s) => ({ ...s, pct: pct || s.pct, text: `[ARKX Muller] ${text}` })),
        })
        setResults((prev) => prev.includes(mullerUrl) ? prev : [mullerUrl, ...prev])
        addResult({
          id: `muller-${mullerTaskIdVal}`, url: mullerUrl, prompt: prompt.trim() || '(no prompt)', date: new Date().toISOString(),
          page: 'image-to-video', provider: 'muller', model: mullerObj.name || mullerObj.id,
          ratio: mullerAspect || ratio, duration: mullerDurationEff, credits: mullerVariantPrice(mullerObj, mullerModeSpec.mode, mullerDurationEff, mullerResolutionEff) || 0,
        }, { notify: false })
        persistResultToR2(`muller-${mullerTaskIdVal}`, mullerUrl)
        refreshGallery()
        successRef.current = true
        setStatus((s) => ({ ...s, pct: 100, text: 'Selesai!' }))
        notifyGenerationComplete(mullerObj.name || mullerObj.id, 'ARKX Muller')
        if (logId) logGenerationComplete(logId, { status: 'completed', result_url: mullerUrl, duration_ms: Date.now() - startTime })
      } else if (provider === 'framia') {
        addLog(`[1/2] 🖼️ Preparing image...`, 'info', 'framia')
        let imageUrl: string | undefined
        if (imgFile) {
          imageUrl = await uploadToCatbox(imgFile)
          addLog(`[1/2] ✅ Image uploaded ✓`, 'success', 'framia')
        } else {
          addLog(`[1/2] ℹ️ No image provided (text-to-video mode)`, 'info', 'framia')
        }

        const rotation = await withTokenRotation<string>(
          'framia',
          async (apiKey, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'framia')
            return await generateWithFramia({
              apiKey,
              imageUrl,
              prompt: prompt.trim(),
              skillId: model,
              onLog: (msg, level) => addLog(msg, level as any, 'framia'),
              onStatus: (text, pct) => setStatus((s) => ({ ...s, pct, text: `[Framia] ${text}` })),
            })
          },
          {
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'framia')
            },
            onError: (err, key) => {
              if (detectTokenError('framia', err)) {
                addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'framia')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'Framia')
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'framia')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'firefly') {
        addLog(`[1/2] 🔥 Preparing image for Firefly...`, 'info', 'firefly')
        setStatus((s) => ({ ...s, text: 'Preparing...', pct: 5 }))

        const rotation = await withTokenRotation<string>(
          'firefly',
          async (apiKey, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'firefly')
            setStatus((s) => ({ ...s, text: `Submit Firefly ${model}...`, pct: 15 }))

            addLog(`[2/2] 🚀 Submitting to Firefly...`, 'info', 'firefly')
            addLog(`   → ratio: ${ratio} | duration: ${currentQuality?.duration || 5}s`, 'debug', 'firefly')

            const seedVal = Math.floor(Date.now() % 999999)
            const nonce = Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
            const arpSessionId = btoa(JSON.stringify({ sid: crypto.randomUUID(), ftr: `${Date.now()}_dUAL43-mnts-ants-d4_31ck__tt` }))

            // Upload image to Firefly storage if we have one
            let fireflyImageId = ''
            if (imgFile) {
              addLog(`[1/2] 📤 Uploading image to Firefly storage...`, 'info', 'firefly')
              try {
                const rawType = imgFile.type || 'image/png'
                const isJpeg = rawType.includes('jpeg') || rawType.includes('jpg')
                const contentType = isJpeg ? 'image/jpeg' : 'image/png'

                // Convert to PNG if not JPEG (Firefly only accepts image/png or image/jpeg)
                let uploadFile = imgFile
                if (!isJpeg && rawType !== 'image/png') {
                  addLog(`[1/2] 🔄 Converting ${rawType} → PNG...`, 'info', 'firefly')
                  const canvas = document.createElement('canvas')
                  const bmp = await createImageBitmap(imgFile)
                  canvas.width = bmp.width
                  canvas.height = bmp.height
                  canvas.getContext('2d')!.drawImage(bmp, 0, 0)
                  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
                  uploadFile = new File([blob], 'image.png', { type: 'image/png' })
                }

                const imgBuffer = await uploadFile.arrayBuffer()
                addLog(`[1/2] 📦 Image: ${contentType} (${Math.round(imgBuffer.byteLength / 1024)}KB)`, 'debug', 'firefly')

                // Upload directly to Firefly storage (bypass proxy for correct content-type)
                const uploadRes = await fetch('https://firefly-3p.ff.adobe.io/v2/storage/image', {
                  method: 'POST',
                  headers: {
                    'Authorization': `Bearer ${apiKey}`,
                    'x-api-key': 'clio-playground-web',
                    'x-nonce': nonce,
                    'x-arp-session-id': arpSessionId,
                    'content-type': contentType,
                    'accept': '*/*',
                    'origin': 'https://firefly.adobe.com',
                    'referer': 'https://firefly.adobe.com/',
                  },
                  body: imgBuffer,
                })
                const uploadData = await uploadRes.json().catch(() => ({}))
                addLog(`[1/2] 🔍 Upload response: status=${uploadRes.status} ${JSON.stringify(uploadData).slice(0, 300)}`, 'debug', 'firefly')
                if (uploadRes.ok && uploadData) {
                  fireflyImageId = uploadData.id || uploadData.storageId || uploadData.images?.[0]?.id || ''
                  addLog(`[1/2] ✅ Image uploaded to Firefly ✓ (id: ${fireflyImageId.slice(0, 30)}...)`, 'success', 'firefly')
                } else {
                  addLog(`[1/2] ⚠️ Firefly upload failed: status=${uploadRes.status} ${JSON.stringify(uploadData).slice(0, 200)}`, 'warn', 'firefly')
                }
              } catch (e: any) {
                addLog(`[1/2] ⚠️ Firefly upload error: ${e.message}`, 'warn', 'firefly')
              }
            } else {
              addLog(`[1/2] ℹ️ No image (text-to-video mode)`, 'info', 'firefly')
            }

            const isVeo = model.includes('veo')
            const isKling = model.includes('kling')
            const isRunway = model.includes('runway')
            const isLuma = model.includes('ray3')
            const isGemini = model.includes('gemini')
            addLog(`   → model: ${model}${isGemini ? ' (gemini-omni:omni-flash)' : ''}`, 'debug', 'firefly')
            // Veo I2V only supports 16:9
            const effectiveRatio = (isVeo && fireflyImageId) ? '16:9' : ratio
            const vidSize = effectiveRatio === '9:16' ? { width: 720, height: 1280 } : effectiveRatio === '1:1' ? { width: 1080, height: 1080 } : { width: 1280, height: 720 }
            // Veo I2V requires exactly 8 seconds
            const durationSec = (isVeo && fireflyImageId) ? 8 : (currentQuality?.duration || 5)

            let generateBody: Record<string, unknown> = {}
            const refBlobs = fireflyImageId
              ? [{ id: fireflyImageId, usage: 'general', order: 1 }]
              : []
            const imgModule = fireflyImageId ? 'image2video' : 'text2video'
            if (isVeo) {
              const isVeoRef = model.includes('ref')
              const veoVersion = model.includes('3.1-fast') ? '3.1-fast-generate' : isVeoRef ? '3.1-generate' : '3.1-generate'
              generateBody = {
                n: 1, seeds: [seedVal],
                modelId: 'veo',
                modelVersion: veoVersion,
                output: { storeInputs: true },
                prompt: prompt.trim(),
                size: vidSize,
                generateAudio: true,
                referenceBlobs: isVeoRef && fireflyImageId
                  ? [{ id: fireflyImageId, usage: 'asset' }]
                  : fireflyImageId ? refBlobs : [],
                generationMetadata: { module: isVeoRef && fireflyImageId ? 'image2video' : imgModule },
                modelSpecificPayload: {
                  parameters: { durationSeconds: durationSec, aspectRatio: effectiveRatio, addWaterMark: false },
                },
              }
            } else if (isKling) {
              const klingVersion = model.includes('pro') ? 'kling_v3_pro_i2v' : 'kling_v3_standard_i2v'
              generateBody = {
                n: 1, seeds: [seedVal],
                modelId: 'kling',
                modelVersion: klingVersion,
                output: { storeInputs: true },
                prompt: prompt.trim(),
                size: vidSize,
                duration: durationSec,
                generationMetadata: { module: imgModule },
                generationSettings: { aspectRatio: effectiveRatio },
                referenceBlobs: refBlobs.map(b => ({ ...b, usage: 'frame' })),
              }
            } else if (isRunway) {
              generateBody = {
                n: 1, seeds: [seedVal],
                modelId: 'runway-gen4-turbo',
                output: { storeInputs: true },
                prompt: prompt.trim(),
                size: vidSize,
                duration: durationSec,
                generateAudio: true,
                referenceBlobs: refBlobs,
                generationMetadata: { module: imgModule },
                modelSpecificPayload: {
                  parameters: { durationSeconds: durationSec, aspectRatio: effectiveRatio },
                },
              }
            } else if (isLuma) {
              generateBody = {
                n: 1, seeds: [seedVal],
                modelId: 'luma-ray3',
                output: { storeInputs: true },
                prompt: prompt.trim(),
                size: vidSize,
                duration: durationSec,
                generateAudio: true,
                referenceBlobs: refBlobs,
                generationMetadata: { module: imgModule },
                modelSpecificPayload: {
                  parameters: { durationSeconds: durationSec, aspectRatio: effectiveRatio },
                },
              }
            } else if (isGemini) {
              generateBody = {
                n: 1, seeds: [seedVal],
                modelId: 'gemini-omni',
                modelVersion: 'omni-flash',
                output: { storeInputs: true },
                prompt: prompt.trim(),
                size: vidSize,
                duration: durationSec,
                generateAudio: true,
                referenceBlobs: refBlobs.map(b => ({ ...b, usage: 'frame' })),
                generationMetadata: { module: imgModule },
                modelSpecificPayload: {
                  parameters: { durationSeconds: durationSec, aspectRatio: effectiveRatio },
                },
              }
            } else {
              // Default: firefly-video (Adobe Firefly native model)
              generateBody = {
                n: 1, seeds: [seedVal],
                modelId: 'firefly-video',
                output: { storeInputs: true },
                prompt: prompt.trim(),
                size: vidSize,
                generateAudio: true,
                referenceBlobs: refBlobs,
                generationMetadata: { module: imgModule },
                modelSpecificPayload: {
                  parameters: { durationSeconds: durationSec, aspectRatio: effectiveRatio, addWaterMark: false },
                },
              }
            }

            addLog(`   → referenceBlobs: ${JSON.stringify((generateBody.referenceBlobs as any[])?.map((b: any) => ({ id: b.id?.slice(0, 20) + '...', usage: b.usage })))}`, 'debug', 'firefly')
            addLog(`   → module: ${(generateBody.generationMetadata as Record<string, unknown>)?.module}`, 'debug', 'firefly')

            // POST /api/public/firefly wajib login member (tutup SSRF, P0 audit
            // animasi 7 Des 2026): JWT app dikirim di Authorization, token
            // Adobe tetap di X-Firefly-*. Token dibaca fresh tiap percobaan
            // supaya refresh berkala App.tsx ikut kepakai.
            await useAuthStore.getState().refreshIfExpiring()
            const fireflyAppToken = () => useAuthStore.getState().token
            if (!fireflyAppToken()) throw new Error('Login dulu untuk memakai Firefly')

            let submitRes: Response | null = null
            let submitData: any = null
            const maxRetries = 5
            for (let attempt = 1; attempt <= maxRetries; attempt++) {
              submitRes = await fetch('/api/public/firefly', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${fireflyAppToken() ?? ''}`,
                  'X-Firefly-Token': apiKey,
                  'X-Firefly-Api-Key': 'clio-playground-web',
                  'X-Firefly-Nonce': nonce,
                  'X-Firefly-Arp': arpSessionId,
                },
                body: JSON.stringify({
                  url: 'https://firefly-3p.ff.adobe.io/v2/3p-videos/generate-async',
                  method: 'POST',
                  body: generateBody,
                }),
              })

              // 401 = sesi login habis: jangan buang retry untuk ini.
              if (submitRes.status === 401) throw new Error('Sesi login habis — login ulang lalu coba lagi')

              if (submitRes.ok) {
                submitData = await submitRes.json()
                break
              }

              const errBody = await submitRes.json().catch(() => ({}))
              const errMsg = errBody.error || errBody.message || `HTTP ${submitRes.status}`
              const isRetryable = [408, 500, 502, 503, 504].includes(submitRes.status) || String(errMsg).includes('timeout') || String(errMsg).includes('under load') || String(errMsg).includes('busy')

              if (isRetryable && attempt < maxRetries) {
                const waitSec = Math.min(10 * Math.pow(2, attempt - 1), 120)
                addLog(`[2/2] ⚠️ Firefly busy (${errMsg}), retry #${attempt + 1}/${maxRetries} dalam ${waitSec}s...`, 'warn', 'firefly')
                setStatus((s) => ({ ...s, text: `Firefly busy, retry ${attempt + 1}/${maxRetries}...`, pct: 15 }))
                await new Promise((r) => setTimeout(r, waitSec * 1000))
                continue
              }

              addLog(`[2/2] ❌ Submit failed: HTTP ${submitRes.status} — ${errMsg}`, 'error', 'firefly')
              throw new Error(errMsg)
            }

            if (!submitData) throw new Error('Firefly: no response')

            addLog(`[2/2] 🔍 Response keys: ${JSON.stringify(Object.keys(submitData))}`, 'debug', 'firefly')
            if (submitData.data) addLog(`[2/2] 🔍 data keys: ${JSON.stringify(Object.keys(submitData.data))}`, 'debug', 'firefly')
            addLog(`[2/2] 🔍 Full response: ${JSON.stringify(submitData).slice(0, 800)}`, 'debug', 'firefly')

            let statusUrl = submitData.data?.links?.result?.href || submitData.data?.links?.result || submitData.data?.statusUrl || submitData.data?._links?.self?.href || submitData.statusUrl || submitData._links?.self?.href
            if (!statusUrl) throw new Error(`Firefly: statusUrl not found. Response: ${JSON.stringify(submitData).slice(0, 500)}`)

            // Rewrite EPO URL → BKS URL (OmniRoute pattern)
            try {
              const parsedUrl = new URL(statusUrl)
              if (parsedUrl.hostname.startsWith('firefly-epo')) {
                const epoId = parsedUrl.hostname.slice('firefly-epo'.length).split('.')[0] || ''
                const bksId = epoId.length > 4 ? epoId.slice(0, 4) : epoId
                const pathParts = parsedUrl.pathname.split('/').filter(Boolean)
                const jobId = pathParts[pathParts.length - 1] || ''
                if (jobId) {
                  statusUrl = `https://bks-epo${bksId}.adobe.io/v2/jobs/result/${jobId}?host=${parsedUrl.hostname}`
                  addLog(`   → Rewritten poll URL: ${statusUrl}`, 'debug', 'firefly')
                }
              }
            } catch { /* keep original */ }

            addLog(`[2/2] ✅ Job submitted ✓`, 'success', 'firefly')
            setStatus((s) => ({ ...s, text: 'Sedang membuat…', pct: 40 }))

            addLog(`⏳ Polling for result...`, 'info', 'firefly')
            const fireflyPollFetch = () => fetch('/api/public/firefly', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${useAuthStore.getState().token ?? ''}`,
                'X-Firefly-Token': apiKey,
              },
              body: JSON.stringify({ url: statusUrl, method: 'GET', pollMode: true }),
            })
            const maxPolls = 300
            for (let i = 0; i < maxPolls; i++) {
              await new Promise((r) => setTimeout(r, 3000))
              let pollRes = await fireflyPollFetch()
              if (pollRes.status === 401) {
                // Token app cuma hidup 15 menit, polling bisa selama itu:
                // refresh sekali lalu coba lagi; kalau tetap 401, sesi habis.
                const refreshed = await useAuthStore.getState().refresh()
                if (refreshed) pollRes = await fireflyPollFetch()
                if (pollRes.status === 401) throw new Error('Sesi login habis — login ulang lalu coba lagi')
              }
              if (!pollRes.ok) continue
              const pollData = await pollRes.json()
              if (i < 3 || i % 50 === 0) addLog(`🔍 Poll #${i + 1} raw: ${JSON.stringify(pollData).slice(0, 600)}`, 'debug', 'firefly')

              // BKS response: status/outputs at top level OR wrapped in data
              const pollPayload = pollData.data || pollData
              const status = (pollPayload.status || '').toUpperCase()

              // Check for presigned media URL (OmniRoute pattern)
              const outputs = pollPayload.outputs || pollPayload.result?.outputs || []
              const firstOutput = Array.isArray(outputs) ? outputs[0] : outputs
              const videoUrl = firstOutput?.video?.presignedUrl || firstOutput?.video?.url || firstOutput?.presignedUrl || firstOutput?.url

              if (videoUrl && videoUrl.startsWith('http')) {
                addLog(`✅ Done ✓ → ${videoUrl.slice(0, 80)}...`, 'success', 'firefly')
                return videoUrl
              }

              const pct = Math.min(95, 40 + (i / maxPolls) * 55)
              addLog(`Poll #${i + 1}: ${status || 'processing'}`, 'debug', 'firefly')
              setStatus((s) => ({ ...s, text: `Firefly ${status || 'processing'}...`, pct }))

              if (['FAILED', 'CANCELLED', 'CANCELED', 'ERROR'].includes(status)) {
                throw new Error(pollPayload.error?.message || pollPayload.errorMessage || 'Firefly: job failed')
              }
            }
            throw new Error('Firefly: timeout')
          },
          {
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'firefly')
            },
            onError: (err, key) => {
              if (detectTokenError('firefly', err)) {
                addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'firefly')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'Firefly')
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'firefly')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
       } else if (provider === 'leonardo') {
         if (!imgFile) {
           addLog('❌ Leonardo membutuhkan gambar input', 'error', 'leonardo')
           throw new Error('No image provided')
         }
         addLog(`[1/1] 🎨 Submitting to Leonardo...`, 'info', 'leonardo')
         setStatus((s) => ({ ...s, text: 'Submitting...', pct: 5 }))

        const rotation = await withTokenRotation<string>(
          'leonardo',
          async (apiKey, keyInfo) => {
            addLog(`🔑 Key: ${keyInfo.name || keyInfo.id}`, 'info', 'leonardo')

            const videoUrl = await runLeonardoVideo({
             token: apiKey,
             modelKey: model,
             prompt: prompt.trim(),
             aspectRatio: ratio,
             sizeTier: currentQuality?.sizeTier,
             duration: currentQuality?.duration || 5,
             imageFile: imgFile || undefined,
             onProgress: (text, pct) => {
               addLog(text, 'info', 'leonardo')
               if (pct !== undefined) setStatus((s) => ({ ...s, text, pct }))
             },
             onRotate: (idx, total, reason) => {
               addLog(`🔄 Token #${idx}/${total} — ${reason}`, 'warn', 'leonardo')
             },
           })
           return videoUrl
         },
         {
           requiredCredits: totalCredits,
           onKeySwitch: (from, to, attempt) => {
             addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'leonardo')
           },
           onError: (err, key) => {
             if (detectTokenError('leonardo', err)) {
               addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'leonardo')
             }
           },
         }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          addResult({
            id: `leonardo-${Date.now()}`,
            url: rotation.result!,
            prompt: prompt.trim() || '(no prompt)',
            date: new Date().toISOString(),
            page: 'image-to-video',
            provider,
            model: currentModel?.label || model,
            ratio,
            duration: currentQuality?.duration,
            credits: totalCredits,
            inputImageUrl: imgUrl && !imgUrl.startsWith('blob:') ? imgUrl : undefined,
          }, { notify: false })
          persistResultToR2(`leonardo-${Date.now()}`, rotation.result!)
          refreshGallery()
          window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'Leonardo')
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'leonardo')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'galleri5') {
        addLog(`[1/3] 🖼️ Preparing image...`, 'info', 'galleri5')
        if (!imgFile) throw new Error('G5 I2V membutuhkan gambar input')

        addLog(`[1/3] 🖼️ Uploading image to Catbox...`, 'info', 'galleri5')
        const imageUrl = await uploadToCatbox(imgFile)
        addLog(`[1/3] ✅ Image uploaded ✓`, 'success', 'galleri5')

        const { submitGalleri5I2V, pollGalleri5MotionControl, getGalleri5AuthHeaders, isGalleri5ModelRestricted, isGalleri5InsufficientBalance, getGalleri5ErrorMessage } = await import('@/lib/galleri5')

        const rotation = await withTokenRotation<string>(
          'galleri5',
          async (token) => {
            addLog(`🔑 Trying G5 token...`, 'info', 'galleri5')
            setStatus((s) => ({ ...s, text: 'Submit G5 I2V...', pct: 15 }))

            const authHeaders = await getGalleri5AuthHeaders(token)
            if (!authHeaders) throw new Error('G5: auth headers tidak valid')

            const submitResult = await submitGalleri5I2V({
              authHeaders,
              modelKey: model,
              imageUrl,
              imageFile: imgFile,
              prompt: prompt.trim() || undefined,
              duration: currentQuality?.duration || 10,
              onProgress: (msg, pct) => {
                addLog(`⏳ G5 ${msg}`, 'debug', 'galleri5')
                setStatus((s) => ({ ...s, pct: Math.min(pct || 0, 90), text: `G5 ${msg}` }))
              },
            })

            const taskId = submitResult.taskId
            addLog(`[2/3] ✅ Task created ✓ task=${taskId.slice(0, 20)}...`, 'success', 'galleri5')

            addActiveTask({
              id: taskId,
              taskId,
              roomId: '',
              token: token.slice(0, 50),
              model: currentModel?.label || model,
              prompt: prompt.trim() || '(no prompt)',
              startedAt: Date.now(),
              page: 'image-to-video',
            })
            activeTaskId = taskId

            addLog(`[3/3] ⏳ Polling for result...`, 'info', 'galleri5')
            setStatus((s) => ({ ...s, text: 'Sedang membuat…', pct: 25 }))

            let videoUrl: string
            if (/^https?:\/\//i.test(taskId)) {
              videoUrl = taskId
            } else {
              videoUrl = await pollGalleri5MotionControl(authHeaders, submitResult.sessionId, (msg, pct) => {
                addLog(`⏳ G5 ${msg}`, 'debug', 'galleri5')
                setStatus((s) => ({ ...s, pct: Math.min(pct || 0, 95), text: `G5 ${msg}` }))
              }, submitResult.orgId)
            }

            setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
            addLog(`✅ Video selesai ✓`, 'success', 'galleri5')

            removeActiveTask(taskId)
            activeTaskId = null
            return videoUrl
          },
          {
            requiredCredits: totalCredits,
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}`, 'warn', 'galleri5')
              if (activeTaskId) removeActiveTask(activeTaskId)
              activeTaskId = null
            },
            onError: (err, _key) => {
              if (detectTokenError('galleri5', err)) {
                addLog(`⚠️ Key is invalid: ${err.message}`, 'warn', 'galleri5')
              }
              // If model restricted, stop rotation and throw error
              if (isGalleri5ModelRestricted(err.message)) {
                const errorMsg = getGalleri5ErrorMessage(err)
                addLog(`❌ ${errorMsg}`, 'error', 'galleri5')
                throw new Error(errorMsg)
              }
              // If insufficient balance, log warning and let rotation continue to next token
              if (isGalleri5InsufficientBalance(err.message)) {
                addLog(`⚠️ ${err.message} - trying next token...`, 'warn', 'galleri5')
                return // Don't throw, let rotation continue
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'Galery5')
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'galleri5')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'oneover') {
        // ─── OneOver: Grok Video, Seedance 2.0, Seedance 2.5 ────────
        addLog(`[1/3] 🖼️ Preparing images...`, 'info', 'oneover')

        // Upload reference image to base64 if available
        let referenceImageBase64: string | undefined
        if (imgFile) {
          addLog(`[1/3] 🖼️ Converting image to base64...`, 'info', 'oneover')
          setStatus((s) => ({ ...s, text: 'Converting image...', pct: 5 }))
          const { fileToBase64 } = await import('@/lib/oneover')
          referenceImageBase64 = await fileToBase64(imgFile)
          addLog(`[1/3] ✅ Image ready ✓`, 'success', 'oneover')
        } else if (startFrameFile) {
          addLog(`[1/3] 🖼️ Converting start frame to base64...`, 'info', 'oneover')
          setStatus((s) => ({ ...s, text: 'Converting image...', pct: 5 }))
          const { fileToBase64 } = await import('@/lib/oneover')
          referenceImageBase64 = await fileToBase64(startFrameFile)
          addLog(`[1/3] ✅ Image ready ✓`, 'success', 'oneover')
        } else {
          addLog(`[1/3] ℹ️ Text-to-video mode (no image)`, 'info', 'oneover')
        }

        const rotation = await withTokenRotation<string>(
          'oneover',
          async (apiKey, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'oneover')

            const { generateWithOneOver } = await import('@/lib/oneover')

            const apiModel = currentModel?.apiModel || model.replace('oo:', '')
            addLog(`[2/3] 🚀 Submitting to OneOver ${apiModel}...`, 'info', 'oneover')
            setStatus((s) => ({ ...s, text: `Submit OneOver ${apiModel}...`, pct: 10 }))

            const videoUrl = await generateWithOneOver({
              apiKey,
              prompt: prompt.trim(),
              model: apiModel,
              duration: currentQuality?.duration || 10,
              resolution: currentQuality?.resolution || undefined,
              aspectRatio: ratio,
              generateAudio: currentQuality?.sound === 'on',
              referenceImageBase64,
              omniTask: referenceImageBase64 ? 'image_to_video' : 'text_to_video',
              onLog: (msg, level) => addLog(msg, level as any, 'oneover'),
              onStatus: (text, pct) => setStatus((s) => ({ ...s, text, pct })),
            })

            setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
            addLog(`✅ Video selesai ✓`, 'success', 'oneover')

            return videoUrl
          },
          {
            requiredCredits: totalCredits,
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Key invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'oneover')
            },
            onError: (err, key) => {
              if (detectTokenError('oneover', err)) {
                addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'oneover')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'OneOver')
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'oneover')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'genspark') {
        // ─── Genspark: Image-to-Video (14+ models) ────────
        const gensparkApiModel = currentModel?.apiModel || model.replace('gp:', '')
        addLog(`[1/3] 🖼️ Preparing image...`, 'info', 'genspark')

        let imageUrl: string | undefined
        if (imgFile) {
          addLog(`[1/3] 🖼️ Uploading image to Genspark...`, 'info', 'genspark')
          setStatus((s) => ({ ...s, text: 'Upload image...', pct: 10 }))
          const { uploadToGenspark } = await import('@/lib/genspark')
          imageUrl = await uploadToGenspark(imgFile)
          addLog(`[1/3] ✅ Image: ${imageUrl.slice(0, 60)}...`, 'success', 'genspark')
        } else {
          addLog(`[1/3] ℹ️ Text-to-video mode (no image)`, 'info', 'genspark')
        }

        const rotation = await withTokenRotation<string>(
          'genspark',
          async (apiKey, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'genspark')

            const { submitGensparkVideo, extractGensparkVideoUrl } = await import('@/lib/genspark')

            const duration = currentQuality?.duration || 10
            const aspectRatio = ratio

            addLog(`[2/3] 🚀 Submitting to Genspark ${gensparkApiModel} (${duration}s)...`, 'info', 'genspark')
            setStatus((s) => ({ ...s, text: `Submit Genspark ${gensparkApiModel}...`, pct: 20 }))

            const result = await submitGensparkVideo({
              prompt: prompt.trim() || undefined,
              model: gensparkApiModel,
              imageUrl,
              duration,
              aspectRatio,
              extraParams: {
                tier: quality === 'standard' ? 'standard' : quality === 'fast' ? 'fast' : 'standard',
                ...(currentQuality?.resolution ? { video_size: 'auto' } : {}),
              },
            })

            // Check for FAILURE in initial response
            const gv0 = result?.data?.generated_videos?.[0] as any
            if (gv0?.status === 'FAILURE' || gv0?.status === 'FAILED') {
              const reason = gv0.failure_reason || gv0.error_message || 'Unknown error'
              throw new Error(`Genspark gagal: ${reason}`)
            }

            let resultUrl = extractGensparkVideoUrl(result, { imageUrl })
            if (!resultUrl) {
              // Video still processing — poll for result
              const taskId = gv0?.task_id || result?.data?.task_id
              if (taskId) {
                addLog(`[2/3] ⏳ Video sedang diproses, polling...`, 'info', 'genspark')
                setStatus((s) => ({ ...s, text: 'Polling...', pct: 50 }))
                const { pollGensparkVideo } = await import('@/lib/genspark')
                resultUrl = await pollGensparkVideo(taskId, (msg) => {
                  addLog(`[2/3] ${msg}`, 'info', 'genspark')
                  setStatus((s) => ({ ...s, text: msg, pct: 70 }))
                })
              } else {
                throw new Error('No video URL and no task_id returned from Genspark')
              }
            }

            setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
            addLog(`[3/3] ✅ Video selesai ✓`, 'success', 'genspark')

            return resultUrl
          },
          {
            requiredCredits: totalCredits,
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Key invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'genspark')
            },
            onError: (err, key) => {
              if (detectTokenError('genspark', err)) {
                addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'genspark')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, 'Genspark AI')
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'genspark')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'riverside') {
        // ─── Riverside: playground GraphQL (real generation) ─────────────
        addLog(`[1/3] 🖼️ Menyiapkan generate Riverside...`, 'info', 'riverside')
        setStatus((s) => ({ ...s, text: 'Menyiapkan...', pct: 5 }))

        const rotation = await withTokenRotation<string>(
          'riverside',
          async (apiKey, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'riverside')

            const { generateRiversideVideo } = await import('@/lib/riverside')
            const apiModel = currentModel?.apiModel || model.replace('rs:', '')
            const duration = currentQuality?.duration || 8
            const resolution = currentQuality?.resolution
            const soundEnabled = currentQuality?.sound === 'on'

            addLog(`[2/3] 🚀 Submitting to Riverside ${apiModel} (${duration}s)...`, 'info', 'riverside')
            setStatus((s) => ({ ...s, text: `Submit Riverside ${apiModel}...`, pct: 15 }))

            const result = await generateRiversideVideo({
              token: apiKey,
              modelId: apiModel,
              prompt: prompt.trim(),
              aspectRatio: ratio,
              resolution,
              durationSeconds: duration,
              generateAudio: soundEnabled,
              imageFile: imgFile || startFrameFile,
              onLog: (msg, level = 'info') => {
                addLog(msg, level as any, 'riverside')
                setStatus((s) => ({ ...s, text: msg, pct: Math.min((s.pct || 0) + 5, 85) }))
              },
            })

            if (!result.ok || !result.videoUrl) {
              throw new Error(result.error || 'Riverside generation gagal')
            }

            setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
            addLog(`[3/3] ✅ Video selesai ✓ ${result.videoUrl.slice(0, 60)}...`, 'success', 'riverside')
            return result.videoUrl
          },
          {
            requiredCredits: totalCredits,
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'riverside')
            },
            onError: (err, key) => {
              if (detectTokenError('riverside', err)) {
                addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'riverside')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai' }))
          notifyGenerationComplete(currentModel?.label || model, PROVIDER_CONFIGS['riverside'].name)
          if (logId) logGenerationComplete(logId, { status: 'completed', result_url: rotation.result, duration_ms: Date.now() - startTime })
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'nexabot') {
        // ─── ARKX Nxbot: REST API (dua model video, default omni_flash) ───
        addLog(`[1/3] 🚀 Menyiapkan generate ARKX Nxbot...`, 'info', 'nexabot')
        setStatus((s) => ({ ...s, text: 'Menyiapkan...', pct: 5 }))

        // Billing user: 1 generate = Rp 150 (otomatis Rp 0 selama Paket Unlimited
        // aktif, ditegakkan server). Admin bebas. `usage_id`-nya disimpan supaya
        // pemotongan ini bisa di-refund tepat kalau generate gagal.
        //
        // Jalur kredensial selalu server bila relay siap (session pool
        // operator — lihat nexabotPreferServerKey); `gratisKarenaPaket` di
        // sini hanya untuk pesan log billing.
        // ARKXVids 2.0: media dikompresi, di-encode, dan dijaga total
        // payload-nya SEBELUM saldo dipotong — kegagalan media (terlalu
        // besar/format salah) tidak boleh terjadi setelah member membayar.
        // Hasil encode dipakai ulang oleh runNexabotJob di bawah.
        let nvMediaSiap: { images: string[]; referenceVideos: string[]; previousVideo: string } | null = null
        if (isNbNexavids) {
          const { compressForApi } = await import('@/lib/nexabot')
          const { fileToBase64 } = await import('@/lib/oneover')
          const images: string[] = []
          for (const f of nvImageFiles) {
            // i2v/img: frame/referensi di-center-crop ke rasio pilihan —
            // upstream bisa mengikuti rasio gambar sumber dan mengabaikan
            // aspect_ratio, jadi frame yang dikirim harus sudah berasio
            // perintah. r2v/extend: gambar hanya referensi isi, tidak
            // di-crop (rasio hasil dijaga normalisasi server saat simpan).
            images.push(await fileToBase64(await compressForApi(
              f, ARKXVIDS_MEDIA_LIMITS.imageMaxPx, ARKXVIDS_MEDIA_LIMITS.imageQuality,
              (nvModeUi === 'i2v' || nvModeUi === 'img') ? { aspectRatio: ratio } : {},
            )))
          }
          const targetMb = arkxvidsVideoTargetMb(nvVideoFiles.length)
          const videos: string[] = []
          for (const vf of nvVideoFiles) {
            addLog(`[1/3] 🎬 Menyiapkan video (${(vf.size / 1024 / 1024).toFixed(1)}MB → maks ±${targetMb}MB)...`, 'info', 'nexabot')
            const cv = await compressVideo(vf, targetMb, (msg, pct) => {
              setStatus((st) => ({ ...st, text: msg, pct: Math.min(pct || 0, 10) }))
            })
            if (cv.size > targetMb * 1024 * 1024) {
              throw new Error(`Video "${vf.name}" masih terlalu besar setelah kompresi (${(cv.size / 1024 / 1024).toFixed(1)}MB, maks ±${targetMb}MB untuk mode ini). Potong durasinya lalu coba lagi — saldo belum dipotong.`)
            }
            videos.push(await fileToBase64(cv))
          }
          const payloadErr = arkxvidsPayloadError([...images, ...videos])
          if (payloadErr) throw new Error(payloadErr)
          nvMediaSiap = {
            images,
            referenceVideos: nvModeUi === 'r2v' ? videos : [],
            previousVideo: nvModeUi === 'extend' ? (videos[0] || '') : '',
          }
        }

        // Omni Flash Nxbot: validasi + kompresi + encode media SELESAI
        // sebelum saldo dipotong — kegagalan media tidak boleh terjadi
        // setelah member membayar. Hasil encode dipakai runNexabotJob.
        let omniMediaSiap: string[] | null = null
        if (isOmniNxbot) {
          const { compressForApi } = await import('@/lib/nexabot')
          const { fileToBase64 } = await import('@/lib/oneover')
          const siap: string[] = []
          const kompresVideoOmni = async (vf: File, label: string, maksDetik?: number) => {
            addLog(`[1/3] 🎬 Menyiapkan ${label} (${(vf.size / 1024 / 1024).toFixed(1)}MB)...`, 'info', 'nexabot')
            let sumber = vf
            if (maksDetik) {
              const durasi = await deteksiDurasiMedia(vf)
              if (durasi != null && durasi > maksDetik + 0.05) {
                addLog(`[1/3] ✂️ ${label} ${durasi.toFixed(1)} detik — dipotong otomatis ke ${maksDetik} detik pertama`, 'info', 'nexabot')
                const { trimVideoFFmpeg } = await import('@/lib/ffmpeg-compress')
                sumber = await trimVideoFFmpeg(vf, maksDetik, (msg, pct) => {
                  setStatus((st) => ({ ...st, text: msg, pct: Math.min(pct || 0, 10) }))
                })
              }
            }
            const cv = await compressVideo(sumber, 6, (msg, pct) => {
              setStatus((st) => ({ ...st, text: msg, pct: Math.min(pct || 0, 10) }))
            })
            if (cv.size > 6 * 1024 * 1024) {
              throw new Error(`${label} masih terlalu besar setelah kompresi (${(cv.size / 1024 / 1024).toFixed(1)}MB, maks 6MB). Potong durasinya lalu coba lagi — saldo belum dipotong.`)
            }
            return fileToBase64(cv)
          }
          if (omniMode === 'sfv' || omniMode === 'i2v') {
            for (const f of omniImageFiles) siap.push(await fileToBase64(await compressForApi(f)))
          } else if (omniMode === 'r2v') {
            if (omniVideoFiles[0]) siap.push(await kompresVideoOmni(omniVideoFiles[0], 'video referensi', 10))
            if (omniImageFiles[0]) siap.push(await fileToBase64(await compressForApi(omniImageFiles[0])))
          } else if (omniMode === 'extend') {
            if (omniVideoFiles[0]) siap.push(await kompresVideoOmni(omniVideoFiles[0], 'video sumber'))
          }
          omniMediaSiap = siap
        }

        let gratisKarenaPaket = false
        // Model premium bertarif per durasi (HappyWAN 10/15 dtk) ditagih
        // dengan kunci model yang benar, bukan nama mode UI-nya. Di luar
        // blok charge supaya retry job premium bisa charge ulang tiket.
        const modelTagih = String(currentModel?.apiModel || '').startsWith('happywan_')
          ? (Number(currentQuality?.duration) === 15 ? 'happywan_15s' : 'happywan')
          : currentModel?.apiModel || 't2v'
        if (authToken && currentUser?.role !== 'admin') {
          const charge = await chargeNexabotWallet(authToken, modelTagih)
          nbChargeRef.current = charge.usageId
          gratisKarenaPaket = charge.unlimited
          setNbWallet((w) => (w ? { ...w, balance: charge.balance, premium_credits: charge.premiumCredits } : w))
          addLog(charge.premiumDeducted > 0
            ? `[1/3] 💎 Premium Credit terpotong ${charge.premiumDeducted.toLocaleString('id-ID')} ✓ sisa ${charge.premiumCredits} kredit`
            : charge.unlimited
              ? `[1/3] 🎟️ ${isNbNexavids && nbWallet?.nexavids_unlimited?.active ? 'Unlimited Premium NexaVids 2.0' : nbWallet?.unlimited?.active ? 'Paket Unlimited' : 'Premium Booster'} aktif — generate ini gratis`
              : `[1/3] 💰 Saldo terpotong ${formatRp(charge.deducted)} ✓ sisa ${formatRp(charge.balance)}`, 'success', 'nexabot')
        } else if (currentUser?.role === 'admin') {
          addLog(`[1/3] ⚡ Admin mode — skip saldo`, 'info', 'nexabot')
        }

        // Satu job ARKX Nxbot untuk auth tertentu. Dipisah dari pemilihan auth
        // supaya jalur kunci server tidak menduplikasi submit/poll/download.
        const runNexabotJob = async (
          apiKey: string | null,
          keyInfo: { id: string; name?: string; cookies?: string; telegramId?: string } | null,
          viaMaster = false
        ): Promise<string> => {
            // Mode session (cookie): generate lewat /api/v1/generate yang
            // menghormati paket Unlimited. Key tanpa cookie langsung lewat API
            // key (pay-as-you-go 0,3 cr/video Omni Flash 1.2). Key dengan cookie
            // yang mati di tengah job ditangani
            // runNexabotJobWithSessionFallback() di bawah.
            const sessionMode = !!keyInfo?.cookies
            if (viaMaster) {
              // Model premium jalur web memakai sesi cookie akun server
              // (ter-pin akun Premium Credit), bukan kunci/API key server.
              addLog(isPremiumWebModelName(String(currentModel?.apiModel || ''))
                ? '🏦 Memakai sesi cookie akun Premium Credit milik server — akses member terverifikasi, tanpa API key pribadi'
                : '🏦 Memakai kunci ARKX Nxbot milik server — akses member terverifikasi, tanpa API key pribadi', 'info', 'nexabot')
            } else {
              addLog(sessionMode
                ? `🍪 Trying session key: ${keyInfo?.name || keyInfo?.id} (Unlimited) → /api/v1/generate`
                : `🔑 Trying key: ${keyInfo?.name || keyInfo?.id} (API key) → /api/v1/api`, 'info', 'nexabot')
            }

            const {
              submitNexabot, submitNexabotVeo, submitNexabotNexavids, submitNexabotHappywan, submitNexabotSeedance25Flash, submitNexabotPremiumWeb, submitNexabotPremiumBeta, pollNexabotJob, downloadNexabotResult, saveNexabotResult,
            } = await import('@/lib/nexabot')
            const { fileToBase64 } = await import('@/lib/oneover')
            // ARKX Nxbot tidak punya parameter `model` di API-nya — yang menentukan hasil
            // adalah MODE. Jadi dropdown sekarang berisi mode, bukan nama model palsu.
            const apiModel = currentModel?.apiModel || 't2v'
            // Mapping param sesuai API resmi ARKX Nxbot (/api/v1/modes):
            //  • ratio (t2v/sfv/i2v): 1 = landscape, 2 = portrait
            //  • aspect (img):        1 = 1:1, 2 = 16:9, 5 = 9:16
            let ratioParam: number | undefined
            let aspectParam: number | undefined
            if (apiModel === 'img') {
              if (ratio === '1:1') aspectParam = 1
              else if (ratio === '16:9') aspectParam = 2
              else if (ratio === '9:16') aspectParam = 5
            } else if (apiModel === 't2v' || apiModel === 'sfv' || apiModel === 'i2v' || apiModel === 'extend' || apiModel === 'veo_t2v' || apiModel === 'veo_i2v') {
              if (ratio === '16:9') ratioParam = 1
              else if (ratio === '9:16') ratioParam = 2
            } else if (apiModel === 'r2v') {
              // r2v: bila ratio kosong, ikut orientasi video sumber
              if (ratio === '16:9') ratioParam = 1
              else if (ratio === '9:16') ratioParam = 2
            }
            // Resolusi video dari dropdown kualitas (720p/1080p)
            const nbResolution = apiModel === 't2v' || apiModel === 'sfv' || apiModel === 'i2v' || apiModel === 'r2v'
              ? (Number(currentQuality?.resolution) || 720)
              : undefined
            // Durasi video dari dropdown kualitas — mode Google Vids
            // t2v/sfv/i2v/extend (docs nexabot.id/api-docs: default 15 detik,
            // rentang 1–60). r2v mengikuti video sumber, jadi tidak dikirim.
            // NexaVids 2.0: apiModel nexavids_<mode> — mode efektifnya sama
            // dengan mode Omni di halaman ini, tapi submit/poll/simpan lewat
            // endpoint khusus /nexavids (API key + Premium Credit).
            const isNexavidsModel = (apiModel as string).startsWith('nexavids_')
            const isHappywanModel = (apiModel as string).startsWith('happywan_')
            // Seedance 2.5 Flash: apiModel seedance25flash_<mode> lewat API
            // Premium resmi (relay /seedance25flash), bukan jalur web lagi.
            const isSeedance25FlashModel = (apiModel as string).startsWith('seedance25flash_')
            const sdMode = isSeedance25FlashModel ? (apiModel as string).slice('seedance25flash_'.length) : apiModel
            // Model premium jalur web: apiModel <model>_<mode>, upstreamModel
            // adalah id model web-nya (happywan45/seedance25flash/klingmotion3).
            const isPremiumWebModel = isPremiumWebModelName(apiModel as string)
            const premiumWebUpstream = (currentModel?.upstreamModel || '') as 'happywan45' | 'seedance25flash' | 'seedance26flash' | 'klingmotion3'
            const premiumWebMode = isPremiumWebModel
              ? (apiModel as string).slice(premiumWebUpstream.length + 1)
              : apiModel
            const isPremiumBetaModel = (apiModel as string).startsWith('premiumbeta_')
            const pbetaUpstream = isPremiumBetaModel ? String(currentModel?.upstreamModel || '') : ''
            const pbetaMode = isPremiumBetaModel ? (apiModel as string).slice(`premiumbeta_${pbetaUpstream}_`.length) : apiModel
            const nvMode = isNexavidsModel ? (apiModel as string).slice('nexavids_'.length) : apiModel
            const hwMode = isHappywanModel ? (apiModel as string).slice('happywan_'.length) : apiModel
            // Kling Motion Control: durasi mengikuti video gerakan (3-15 dtk),
            // quality-nya duration 0 — jangan diisi 15 seolah durasi tetap.
            const nbDuration = isPremiumWebModel && premiumWebMode === 'motion'
              ? undefined
              : isNexavidsModel
                ? (nvMode === 'img' ? undefined : nvDuration)
                : apiModel === 't2v' || apiModel === 'sfv' || apiModel === 'i2v' || apiModel === 'extend' || apiModel === 'veo_t2v' || apiModel === 'veo_i2v' || isHappywanModel || isSeedance25FlashModel || isPremiumWebModel || isPremiumBetaModel
                  ? (Number(currentQuality?.duration) > 0 ? Number(currentQuality.duration) : isHappywanModel || isSeedance25FlashModel ? 10 : 15)
                  : undefined

            // Media input (base64 data URI) sesuai aturan tiap mode:
            //  • sfv: 1 gambar start frame · i2v: 1-3 gambar ingredient
            //  • r2v: media[0]=video + 1 gambar opsional (Omni Flash 1.2)
            //  • ARKX Nxbot (t2v): kirim semua gambar/video sebagai media reference
            // ARKX Nxbot: semua gambar input hidup di refFiles (panel input 4 jenis);
            // imgFile/startFrameFile milik provider lain dan tidak boleh bocor ke sini.
            const imageFiles = refFiles.filter((f) => f.type.startsWith('image/'))
            const videoFile = refFiles.find((f) => f.type.startsWith('video/'))

            // ARKX Nxbot: mode = jenis yang dipilih user. Validasi media ketat
            // sesuai docs (media salah = job gagal di upstream setelah antre):
            //   t2v tanpa media · sfv 1 gambar · i2v 1-5 gambar
            //   r2v video:1 + gambar opsional 0-1 · extend 1 video (mp4)
            type NbMode = import('@/lib/nexabot').NexabotMode
            const nbMode: NbMode = ((isNexavidsModel ? nvMode : isHappywanModel ? hwMode : isSeedance25FlashModel ? sdMode : isPremiumWebModel ? premiumWebMode : apiModel) as NbMode) || 't2v'
            if (nbMode === 'sfv' && imageFiles.length !== 1) {
              throw new Error('Start Frame to Video butuh tepat 1 gambar — upload dulu di panel input.')
            }
            if (nbMode === 'i2v' || (apiModel as string) === 'veo_i2v') {
              const errMedia = nbValidateMedia(apiModel, imageFiles.length, 0)
              if (errMedia) throw new Error(errMedia)
            }
            if (nbMode === 'r2v' && !videoFile && !isPremiumWebModel && !isSeedance25FlashModel) {
              throw new Error('Reference Video to Video butuh 1 video referensi — upload dulu di panel input.')
            }
            if (isSeedance25FlashModel && (sdMode === 'i2v' || sdMode === 'r2v') && imageFiles.length === 0) {
              throw new Error('Seedance 2.5 Flash butuh minimal 1 gambar referensi — upload dulu di panel input.')
            }
            if (isPremiumWebModel && premiumWebMode === 'r2v' && imageFiles.length === 0 && !videoFile) {
              throw new Error('Reference to Video butuh minimal 1 media referensi (gambar/video) — upload dulu di panel input.')
            }
            if (isPremiumWebModel && premiumWebMode === 'motion' && (imageFiles.length !== 1 || !videoFile)) {
              throw new Error('Kling Motion Control 3.0 butuh tepat 1 gambar karakter + 1 video gerakan — upload dulu di panel input.')
            }
            if (nbMode === 'extend' && !videoFile) {
              throw new Error('Extend Video butuh 1 video sumber (mp4) — upload dulu di panel input.')
            }

            // Media (base64 data URI) dibatasi sesuai aturan tiap mode:
            //   sfv = 1 gambar start frame · i2v = 1-5 gambar
            //   r2v = media[0]=video + 1 gambar opsional (Omni Flash 1.2)
            //   extend = 1 video sumber (mp4) · t2v = tanpa media
            const media: string[] = []
            // NexaVids memakai field media terpisah (images/reference_videos/
            // previous_video), bukan array `media` Omni.
            const nexImages: string[] = []
            const nexRefVideos: string[] = []
            const nexRefAudios: string[] = []
            let nexPrevVideo = ''
            if (isNexavidsModel && nvMediaSiap) {
              nexImages.push(...nvMediaSiap.images)
              nexRefVideos.push(...nvMediaSiap.referenceVideos)
              nexPrevVideo = nvMediaSiap.previousVideo
            } else if (isHappywanModel || isSeedance25FlashModel || isPremiumWebModel || isPremiumBetaModel) {
              const { compressForApi } = await import('@/lib/nexabot')
              const hwAspect = ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'].includes(ratio) ? ratio : undefined
              for (const f of imageFiles.slice(0, nbMaxImages(apiModel))) {
                // HappyWAN i2v + premium-web i2v (HappyWAN 45s/Seedance):
                // upstream mengikuti rasio frame sumber, jadi frame di-crop
                // ke rasio perintah sebelum submit.
                nexImages.push(await fileToBase64(await compressForApi(
                  f, 768, 0.6,
                  (isHappywanModel && hwMode === 'i2v') || (isSeedance25FlashModel && sdMode === 'i2v') || (isPremiumWebModel && premiumWebMode === 'i2v')
                    ? { aspectRatio: hwAspect } : {},
                )))
              }
              const videoFiles = refFiles.filter((f) => f.type.startsWith('video/'))
              if (isPremiumBetaModel) {
                for (const af of refFiles.filter((f) => f.type.startsWith('audio/')).slice(0, premiumBetaMediaSlots(premiumBetaModel(pbetaUpstream)!, pbetaMode).filter((x) => x.kind === 'audio').reduce((n, x) => n + x.max, 0) || 5)) {
                  nexRefAudios.push(await fileToBase64(af))
                }
              }
              if (nvMode === 'r2v' || (isPremiumWebModel && (premiumWebMode === 'r2v' || premiumWebMode === 'motion')) || (isPremiumBetaModel && ['r2v', 'motion', 'extend', 'v2v'].includes(pbetaMode))) {
                for (const vf of videoFiles.slice(0, isPremiumBetaModel ? premiumBetaMediaSlots(premiumBetaModel(pbetaUpstream)!, pbetaMode).filter((x) => x.kind === 'video').reduce((n, x) => n + x.max, 0) : 5)) {
                  addLog(`[2/3] 🎬 Menyiapkan video referensi (${(vf.size / 1024 / 1024).toFixed(1)}MB)...`, 'info', 'nexabot')
                  const cv = await compressVideo(vf, 6, (msg, pct) => {
                    setStatus((s) => ({ ...s, text: msg, pct: Math.min(pct || 0, 10) }))
                  })
                  if (cv.size > 6 * 1024 * 1024) {
                    throw new Error(`Video referensi terlalu besar (${(cv.size / 1024 / 1024).toFixed(1)}MB setelah kompresi, maks 6MB). Potong durasinya lalu coba lagi.`)
                  }
                  nexRefVideos.push(await fileToBase64(cv))
                }
              } else if (nvMode === 'extend') {
                const vf = videoFiles[0]
                if (vf) {
                  addLog(`[2/3] 🎬 Menyiapkan video sumber (${(vf.size / 1024 / 1024).toFixed(1)}MB)...`, 'info', 'nexabot')
                  const cv = await compressVideo(vf, 6, (msg, pct) => {
                    setStatus((s) => ({ ...s, text: msg, pct: Math.min(pct || 0, 10) }))
                  })
                  if (cv.size > 6 * 1024 * 1024) {
                    throw new Error(`Video sumber terlalu besar (${(cv.size / 1024 / 1024).toFixed(1)}MB setelah kompresi, maks 6MB). Potong durasinya lalu coba lagi.`)
                  }
                  nexPrevVideo = await fileToBase64(cv)
                }
              }
            } else if (omniMediaSiap) {
              // Sudah dikompresi + di-encode sebelum charge di atas.
              media.push(...omniMediaSiap)
            } else {
              // ARKX Nxbot: kompres agresif agar payload JSON < 1MB
              // (normalizeImage terlalu longgar — bisa 4MB + base64 overhead = 413)
              const { compressForApi } = await import('@/lib/nexabot')
              if (nbMode === 'sfv') {
                if (imageFiles[0]) media.push(await fileToBase64(await compressForApi(imageFiles[0])))
              } else if (nbMode === 'i2v' || (apiModel as string) === 'veo_i2v') {
                for (const f of imageFiles.slice(0, nbMaxImages(apiModel))) {
                  media.push(await fileToBase64(await compressForApi(f)))
                }
              } else if (nbMode === 'r2v') {
                // Omni Flash 1.2 r2v: media[0]=video + 1 image opsional
                // Video referensi wajib dikompresi dulu — file mentah dari HP
                // (puluhan MB) meledak jadi base64 dan jebol limit body JSON.
                if (videoFile) {
                  addLog(`[2/3] 🎬 Menyiapkan video referensi (${(videoFile.size / 1024 / 1024).toFixed(1)}MB)...`, 'info', 'nexabot')
                  let sumberRef = videoFile
                  const durasiRef = await deteksiDurasiMedia(videoFile)
                  if (durasiRef != null && durasiRef > 10.05) {
                    addLog(`[2/3] ✂️ Video referensi ${durasiRef.toFixed(1)} detik — dipotong otomatis ke 10 detik pertama`, 'info', 'nexabot')
                    const { trimVideoFFmpeg } = await import('@/lib/ffmpeg-compress')
                    sumberRef = await trimVideoFFmpeg(videoFile, 10, (msg, pct) => {
                      setStatus((s) => ({ ...s, text: msg, pct: Math.min(pct || 0, 10) }))
                    })
                  }
                  const refVideo = await compressVideo(sumberRef, 6, (msg, pct) => {
                    setStatus((s) => ({ ...s, text: msg, pct: Math.min(pct || 0, 10) }))
                  })
                  if (refVideo.size > 6 * 1024 * 1024) {
                    throw new Error(`Video referensi terlalu besar (${(refVideo.size / 1024 / 1024).toFixed(1)}MB setelah kompresi, maks 6MB). Potong durasinya lalu coba lagi.`)
                  }
                  media.push(await fileToBase64(refVideo))
                }
                for (const f of imageFiles.slice(0, 1)) {
                  media.push(await fileToBase64(await compressForApi(f)))
                }
              } else if (nbMode === 'extend') {
                // Extend: media[0] = 1 video sumber (mp4), tanpa gambar.
                // Kompresi sama seperti r2v — payload JSON harus < 1MB.
                addLog(`[2/3] 🎬 Menyiapkan video sumber (${(videoFile!.size / 1024 / 1024).toFixed(1)}MB)...`, 'info', 'nexabot')
                const srcVideo = await compressVideo(videoFile!, 6, (msg, pct) => {
                  setStatus((s) => ({ ...s, text: msg, pct: Math.min(pct || 0, 10) }))
                })
                if (srcVideo.size > 6 * 1024 * 1024) {
                  throw new Error(`Video sumber terlalu besar (${(srcVideo.size / 1024 / 1024).toFixed(1)}MB setelah kompresi, maks 6MB). Potong durasinya lalu coba lagi.`)
                }
                media.push(await fileToBase64(srcVideo))
              }
            }
            // Jalur orchestrator multi-session: bila server punya empat session
            // aktif, saldo yang SUDAH dipotong halaman ini dipakai sebagai tiket
            // (server tidak memotong dua kali) dan server yang memilih session,
            // memantau job, serta menyimpan hasilnya. 503 → kembali ke relay lama.
            // Admin tidak punya tiket (skip saldo) tapi WAJIB ikut antrean yang
            // sama: tanpa ini admin jatuh ke relay lama, berebut lane dengan
            // orchestrator di proses lain, kena 429 antrean penuh dan polling
            // putus saat tab di-reload (insiden uji rotasi 27 Des 2026).
            const isVeoModel = apiModel === 'veo_t2v' || apiModel === 'veo_i2v'
            // NexaVids tidak lewat orchestrator session (endpoint khusus
            // /nexavids + API key) — selalu jalur relay /nexavids di bawah.
            if (viaMaster && authToken && (nbChargeRef.current || currentUser?.role === 'admin') && !isNexavidsModel && !isHappywanModel && !isSeedance25FlashModel && !isPremiumWebModel && !isPremiumBetaModel) {
              const { enqueueOrchestratorJob, waitForOrchestratorJob } = await import('@/lib/nexabotOrchestrator')
              // Omni Flash 1.2 jalur kunci server: payload estafet cookie-only
              // (marker model omni_flash). Model/mode lain tetap payload lama
              // persis. Tiket hanya dilepas halaman setelah enqueue berhasil.
              const payloadOmniFlashEstafet = isOmniNxbot && omniModelId === 'flash'
                ? buildOmniFlashEstafetPayload({
                    mode: omniMode,
                    prompt: prompt.trim(),
                    media,
                    aspectRatio: ratio,
                    resolution: nbResolution,
                    duration: nbDuration,
                  })
                : null
              let enqueued: { jobId: number; created: boolean } | null = null
              try {
                enqueued = await enqueueOrchestratorJob(authToken, {
                  model: apiModel,
                  payload: payloadOmniFlashEstafet ?? (isVeoModel
                    ? {
                        mode: apiModel === 'veo_i2v' ? 'i2v' : 't2v',
                        prompt: prompt.trim(),
                        duration: nbDuration,
                        ratio: ratioParam,
                        media: media.length > 0 ? media : undefined,
                      }
                    : {
                        mode: nbMode,
                        prompt: prompt.trim(),
                        ratio: ratioParam,
                        aspect: aspectParam,
                        resolution: nbResolution,
                        duration: nbDuration,
                        voice: apiModel === 'tts' ? NEXABOT_DEFAULT_VOICE : undefined,
                        media: media.length > 0 ? media : undefined,
                        model: currentModel?.upstreamModel,
                      }),
                  chargeUsageId: nbChargeRef.current ?? undefined,
                })
              } catch (e: any) {
                addLog(`⚠️ Antrean server gagal (${e.message}) — kembali ke relay lama`, 'warn', 'nexabot')
              }
              if (enqueued) {
                // Setelah ini refund/charge job dipegang server, bukan halaman.
                nbChargeRef.current = null
                addLog(`[2/3] 🧵 Masuk antrean server job #${enqueued.jobId} — menunggu session...`, 'info', 'nexabot')
                setStatus((s) => ({ ...s, text: 'Menunggu session ARKX Nxbot...', pct: 18 }))
                let statusTerakhir = ''
                return await waitForOrchestratorJob(authToken, enqueued.jobId, {
                  onProgress: (job) => {
                    // Log hanya saat status berubah, bukan tiap 3 detik.
                    const tahap = job.finalizing ? 'FINALIZING (unduh + bersihkan watermark + simpan)' : job.queueStatus
                    if (tahap !== statusTerakhir) {
                      statusTerakhir = tahap
                      addLog(`🧵 Antrean server: ${tahap}`, 'debug', 'nexabot')
                    }
                    setStatus((s) => ({ ...s, text: `Antrean server: ${tahap}...`, pct: job.finalizing ? 92 : Math.min((s.pct || 15) + 2, 85) }))
                  },
                })
              }
            }

            // Jalur session → API key dengan pemulihan otomatis: kalau cookie
            // Unlimited kedaluwarsa di tengah job, helper mencoba ambil ulang
            // cookie (extension / penyimpanan) lalu mengulang job; kalau tetap
            // gagal, generate beralih ke API key pay-as-you-go milik key ini —
            // lengkap dengan notifikasi toast + log.
            return await runNexabotJobWithSessionFallback<string>(
              async (auth, via) => {
                addLog(`[2/3] 🚀 Submitting to ARKX Nxbot ${apiModel}${nbDuration ? ` · ${nbDuration} detik` : isPremiumWebModel && premiumWebMode === 'motion' ? ' · durasi mengikuti video gerakan (3–15 detik)' : ''} via ${via}...`, 'info', 'nexabot')
                setStatus((s) => ({ ...s, text: `Submit ARKX Nxbot ${apiModel}...`, pct: 15 }))

                let jobId = ''
                const isVeo = apiModel === 'veo_t2v' || apiModel === 'veo_i2v'
                // Retry untuk kegagalan prepare-account sesaat premium-web
                // (job gagal <±15 dtk dengan refund Premium Credit upstream):
                // submit → poll → gagal → submit ulang otomatis dengan tiket
                // saldo yang sama (relay sudah merefund usage yang gagal).
                const { runWithNexabotPremiumRetry } = await import('@/lib/nexabot')
                const jalankanSatuJobPremiumWeb = async () => {
                const submitSatu = isPremiumBetaModel
                  ? await submitNexabotPremiumBeta({
                      model: pbetaUpstream,
                      mode: pbetaMode,
                      prompt: prompt.trim(),
                      aspectRatio: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9', '2:3', '3:2', 'auto'].includes(ratio) ? ratio : '16:9',
                      durationSec: nbDuration ?? 5,
                      resolution: currentQuality?.resolution ? String(currentQuality.resolution).replace(/^(\d+)$/, '$1p') : undefined,
                      images: nexImages.length > 0 ? nexImages : undefined,
                      referenceVideos: nexRefVideos.length > 0 ? nexRefVideos : undefined,
                      referenceAudios: nexRefAudios.length > 0 ? nexRefAudios : undefined,
                    }, auth, {
                      onRetry: ({ attempt, delayMs, message }) => {
                        const detik = Math.ceil(delayMs / 1000)
                        addLog(`⏳ ${message} — submit Premium Beta diulang dalam ${detik}s (percobaan ${attempt})...`, 'warn', 'nexabot')
                        setStatus((s) => ({ ...s, text: `Mengantre di Premium Beta — ${detik}s...`, pct: 15 }))
                      },
                    })
                  : isPremiumWebModel
                  ? await submitNexabotPremiumWeb({
                      model: premiumWebUpstream,
                      mode: premiumWebMode as 't2v' | 'i2v' | 'r2v' | 'motion',
                      prompt: prompt.trim(),
                      aspectRatio: premiumWebUpstream === 'klingmotion3' ? undefined
                        : ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'].includes(ratio) ? ratio : '16:9',
                      resolution: premiumWebUpstream === 'klingmotion3'
                        ? (currentQuality?.resolution === '1080p' ? '1080p' : '720p')
                        : undefined,
                      images: nexImages.length > 0 ? nexImages : undefined,
                      referenceVideos: nexRefVideos.length > 0 ? nexRefVideos : undefined,
                    }, auth, {
                      onRetry: ({ attempt, delayMs, message }) => {
                        const detik = Math.ceil(delayMs / 1000)
                        addLog(`⏳ ${message} — submit premium jalur web diulang dalam ${detik}s (percobaan ${attempt})...`, 'warn', 'nexabot')
                        setStatus((s) => ({ ...s, text: `Mengantre di Premium Generator — ${detik}s...`, pct: 15 }))
                      },
                    })
                  : isSeedance25FlashModel
                  ? await submitNexabotSeedance25Flash({
                      mode: sdMode as 't2v' | 'i2v' | 'r2v',
                      prompt: prompt.trim(),
                      aspectRatio: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '9:21'].includes(ratio) ? ratio : '16:9',
                      durationSec: nbDuration ?? 10,
                      resolution: currentQuality?.resolution === '720p' ? '720p' : '480p',
                      images: nexImages.length > 0 ? nexImages : undefined,
                      audio: sd25Audio,
                    }, auth, {
                      onRetry: ({ attempt, delayMs, message }) => {
                        const detik = Math.ceil(delayMs / 1000)
                        addLog(`⏳ ${message} — submit Seedance diulang dalam ${detik}s (percobaan ${attempt})...`, 'warn', 'nexabot')
                        setStatus((s) => ({ ...s, text: `Mengantre di Seedance 2.5 Flash — ${detik}s...`, pct: 15 }))
                      },
                    })
                  : isHappywanModel
                  ? await submitNexabotHappywan({
                      mode: hwMode as 't2v' | 'i2v' | 'r2v' | 'v2v',
                      prompt: prompt.trim(),
                      aspectRatio: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'].includes(ratio) ? ratio : '16:9',
                      durationSec: nbDuration === 15 ? 15 : 10,
                      image: nexImages[0],
                      lastFrame: nexImages[1],
                    }, auth, {
                      onRetry: ({ attempt, delayMs, message }) => {
                        const detik = Math.ceil(delayMs / 1000)
                        addLog(`⏳ ${message} — submit HappyWAN diulang dalam ${detik}s (percobaan ${attempt})...`, 'warn', 'nexabot')
                        setStatus((s) => ({ ...s, text: `Mengantre di HappyWAN — ${detik}s...`, pct: 15 }))
                      },
                    })
                  : isNexavidsModel
                  ? await submitNexabotNexavids({
                      mode: nvMode as 't2v' | 'i2v' | 'r2v' | 'extend' | 'img',
                      prompt: prompt.trim(),
                      aspectRatio: ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9', '2:3', '3:2'].includes(ratio) ? ratio : '16:9',
                      durationSec: Math.min(nbDuration, arkxvidsMaxDurationSec(nvModeUi)),
                      images: nexImages.length > 0 ? nexImages : undefined,
                      referenceVideos: nexRefVideos.length > 0 ? nexRefVideos : undefined,
                      previousVideo: nexPrevVideo || undefined,
                    }, auth, {
                      onRetry: ({ attempt, delayMs, message }) => {
                        const detik = Math.ceil(delayMs / 1000)
                        addLog(`⏳ ${message} — submit NexaVids diulang dalam ${detik}s (percobaan ${attempt})...`, 'warn', 'nexabot')
                        setStatus((s) => ({ ...s, text: `Mengantre di NexaVids 2.0 — ${detik}s...`, pct: 15 }))
                      },
                    })
                  : isVeo
                  ? await submitNexabotVeo({
                      mode: apiModel === 'veo_i2v' ? 'i2v' : 't2v',
                      prompt: prompt.trim(),
                      duration: nbDuration,
                      ratio: ratioParam,
                      media: media.length > 0 ? media : undefined,
                    }, auth, {
                      onRetry: ({ attempt, delayMs, message }) => {
                        const detik = Math.ceil(delayMs / 1000)
                        addLog(`⏳ ${message} — submit Veo diulang dalam ${detik}s (percobaan ${attempt})...`, 'warn', 'nexabot')
                        setStatus((s) => ({ ...s, text: `Mengantre di Veo 3.1 — ${detik}s...`, pct: 15 }))
                      },
                    })
                  : await runWithNexabotThrottleRetry(() => submitNexabot({
                  mode: nbMode,
                  prompt: prompt.trim(),
                  ratio: ratioParam,
                  aspect: aspectParam,
                  resolution: nbResolution,
                  duration: nbDuration,
                  voice: apiModel === 'tts' ? NEXABOT_DEFAULT_VOICE : undefined,
                  media: media.length > 0 ? media : undefined,
                  // Model non-default (Omni Lama 10s → 'omni_lama'); undefined
                  // untuk Omni Flash sehingga upstream memakai defaultnya.
                  model: currentModel?.upstreamModel,
                  // Billing ARKX Nxbot mengikuti telegram_id (kalau diisi di halaman Providers).
                  // Di mode session field ini diabaikan — akun ditentukan oleh cookie.
                  telegramId: keyInfo?.telegramId,
                }, auth, {
                  // 429 diulang otomatis: upstream menolak TANPA membuat job, dan
                  // 429 dari antrean relay berarti giliran member lain sedang
                  // jalan — keduanya aman, jadi user tinggal menunggu.
                  onRetry: ({ attempt, status, delayMs, message }) => {
                    const detik = Math.ceil(delayMs / 1000)
                    addLog(`⏳ ${message} (HTTP ${status}) — submit diulang dalam ${detik}s (percobaan ${attempt})...`, 'warn', 'nexabot')
                    setStatus((s) => ({ ...s, text: `Mengantre di ARKX Nxbot — ${detik}s...`, pct: 15 }))
                  },
                }), {
                  // 503 throttle upstream: tunggu sesuai anjuran lalu submit
                  // ulang otomatis — user tidak perlu klik ulang (klik ulang
                  // justru memperbesar window throttle).
                  onThrottle: (waitSeconds) => {
                    addLog(`⏳ Server gambar ARKX Nxbot sedang dibatasi upstream — menunggu ${waitSeconds}s lalu submit otomatis...`, 'warn', 'nexabot')
                    setStatus((s) => ({ ...s, text: `Server gambar sibuk — menunggu ${waitSeconds}s (otomatis)...`, pct: 10 }))
                  },
                })
                if (!submitSatu.ok || !submitSatu.jobId) throw new Error(submitSatu.error || 'ARKX Nxbot submit gagal')
                if (isNexavidsModel && submitSatu.aspectRatio && submitSatu.aspectRatio !== ratio) {
                  addLog(`⚠️ Upstream mengakui rasio ${submitSatu.aspectRatio} (diminta ${ratio}) — hasil akhir dinormalisasi ke ${ratio} saat disimpan`, 'warn', 'nexabot')
                }
                jobId = submitSatu.jobId
                addLog(`✅ Task created ✓ id=${jobId.slice(0, 20)}...`, 'success', 'nexabot')
                setStatus((s) => ({ ...s, text: 'Memproses di ARKX Nxbot...', pct: 30 }))

                const hasilName = isNexavidsModel && nvMode === 'img' ? `nexabot-${jobId}.jpg` : `nexabot-${jobId}.mp4`
                let antreDiberitahu = false
                const pollMulai = Date.now()
                await pollNexabotJob(jobId, auth, (msg) => {
                  addLog(msg, 'debug', 'nexabot')
                  setStatus((s) => ({ ...s, text: msg, pct: Math.min((s.pct || 0) + 5, 85) }))
                  // Antrean upstream bisa belasan menit untuk video panjang:
                  // beri tahu sekali supaya member tidak mengira macet /
                  // generate ulang. Hasil tetap masuk Hasil Saya.
                  if (!antreDiberitahu && Date.now() - pollMulai > 3 * 60 * 1000) {
                    antreDiberitahu = true
                    addLog('⏳ Masih antre di server provider (video panjang bisa 5–45 menit saat ramai) — job sehat, jangan generate ulang. Boleh ditinggal: hasil masuk Hasil Saya dan ada notifikasi saat selesai.', 'warn', 'nexabot')
                  }
                }, {
                  path: isVeo ? `/veo/job/${jobId}` : isPremiumBetaModel ? `/premium-beta/job/${jobId}` : isPremiumWebModel ? `/premium-web/job/${jobId}` : isHappywanModel ? `/happywan/job/${jobId}` : isSeedance25FlashModel ? `/seedance25flash/job/${jobId}` : isNexavidsModel ? `/nexavids/job/${jobId}` : undefined,
                  // Veo bisa antre jauh lebih lama dari estimasi 75 detik docs;
                  // 120 poll (~9 menit) terbukti timeout saat job masih jalan.
                  // NexaVids extend/r2v juga bisa 2–5 menit + antre lane.
                  // stuckMs 45 menit jalur premium (antisipasi antrean ekstrem): job 30 detik bisa antre
                  // di tahap Submitting lebih dari 5 menit dan masih jalan
                  // di web Nexabot (kasus nyata 25 Des 2026 dinyatakan
                  // error di 304s padahal upstream masih memproses).
                  ...(isVeo || isNexavidsModel || isHappywanModel || isSeedance25FlashModel || isPremiumWebModel || isPremiumBetaModel || nbMode === 'r2v'
                    ? { maxAttempts: 1400, maxTotalMs: 90 * 60 * 1000, stuckMs: 45 * 60 * 1000 }
                    : {}),
                  // Docs Premium Generator: poll tiap 5-10 detik (batas baca
                  // 240/menit per kunci). Poll 3 detik dari banyak job
                  // paralel menabrak batas itu dan memicu 429 beruntun.
                  ...(isNexavidsModel ? { baseMs: 5000 } : {}),
                  // Poll status itu read-only, jadi hiccup upstream (proxy 504
                  // / rate limit) ditunggu dengan backoff, bukan menggagalkan job.
                  onRetry: ({ status, delayMs, message }) => {
                    const seconds = Math.ceil(delayMs / 1000)
                    addLog(`⏳ ARKX Nxbot ${message}${status ? ` (HTTP ${status})` : ''} — coba lagi dalam ${seconds}s...`, 'warn', 'nexabot')
                    setStatus((s) => ({ ...s, text: `ARKX Nxbot sibuk — menunggu ${seconds}s...` }))
                  },
                })

                setStatus((s) => ({ ...s, pct: 90, text: isNexavidsModel ? 'Menyimpan hasil...' : 'Membersihkan watermark & menyimpan hasil...' }))
                addLog(isNexavidsModel ? `[3/3] 📤 Menyimpan hasil permanen ke CDN (ARKXVids tanpa watermark, simpan langsung)...` : `[3/3] 📤 Menyimpan hasil permanen ke CDN (termasuk pembersihan watermark di server)...`, 'info', 'nexabot')
                const saved = await saveNexabotResult(jobId, auth, hasilName, isVeo ? `/veo/save/${jobId}` : isPremiumBetaModel ? `/premium-beta/save/${jobId}` : isPremiumWebModel ? `/premium-web/save/${jobId}` : isHappywanModel ? `/happywan/save/${jobId}` : isSeedance25FlashModel ? `/seedance25flash/save/${jobId}` : isNexavidsModel ? `/nexavids/save/${jobId}` : undefined,
                  {
                    ...(isNexavidsModel ? { aspectRatio: ratio } : {}),
                    // Simpan berjalan sebagai job latar di server (anti
                    // HTTP 524): beri tanda hidup tiap 30 detik supaya
                    // pembersihan watermark yang lama tidak dikira macet.
                    onProgress: (detik, stage) => addLog(`⏳ Masih ${stage === 'antre' ? 'antre simpan di server' : stage === 'unduh' ? 'mengunduh hasil dari upstream' : stage === 'simpan-cdn' ? 'menyimpan ke CDN' : stage === 'proses-hasil' ? 'memproses hasil di server' : 'membersihkan watermark'} (${detik}s) — job sehat, jangan generate ulang...`, 'debug', 'nexabot'),
                  })
                if (saved.ok && saved.url) {
                  setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
                  addLog(`[3/3] 📤 Hasil tersimpan permanen ✓`, 'success', 'nexabot')
                  if (saved.timingMs) {
                    const t = saved.timingMs
                    addLog(`[3/3] ⏱️ Rincian simpan server: unduh ${(t.unduh / 1000).toFixed(1)}s${t.potongan_unduh ? ` (${t.potongan_unduh} potongan paralel)` : ''} · bersih watermark ${(t.bersih / 1000).toFixed(1)}s · simpan CDN ${(t.simpan_cdn / 1000).toFixed(1)}s · total ${(t.total / 1000).toFixed(1)}s`, 'debug', 'nexabot')
                  }
                  if (saved.watermark?.applied) {
                    addLog(`[3/3] 🧽 Watermark sudah dibersihkan (${saved.watermark.via === 'gemini-exact' ? 'exact Gemini' : saved.watermark.via})`, 'success', 'nexabot')
                  }
                  addLog(`[3/3] ✅ Selesai ✓ ${saved.url.slice(0, 60)}...`, 'success', 'nexabot')
                  return saved.url
                }
                addLog(`[3/3] ⚠️ Simpan di server gagal (${saved.error}) — fallback unduh + unggah...`, 'warn', 'nexabot')

                const dl = await downloadNexabotResult(jobId, auth, isVeo ? `/veo/download/${jobId}` : isPremiumBetaModel ? `/premium-beta/download/${jobId}` : isPremiumWebModel ? `/premium-web/download/${jobId}` : isHappywanModel ? `/happywan/download/${jobId}` : isSeedance25FlashModel ? `/seedance25flash/download/${jobId}` : isNexavidsModel ? `/nexavids/download/${jobId}` : undefined)
                if (!dl.ok || !dl.url) throw new NexabotResultError(dl.error || 'ARKX Nxbot download gagal')

                let finalUrl = dl.url
                if (isNexavidsModel || isVeo || isHappywanModel || isSeedance25FlashModel || isPremiumBetaModel || isPremiumWebModel) {
                  // Yang ber-watermark hanya Omni Flash 1.2; model lain
                  // bersih — jangan bersihkan, langsung selesai
                  // (pembersihan memicu HTTP 524).
                  setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
                  addLog(`[3/3] ✅ Selesai ✓ ${finalUrl.slice(0, 60)}...`, 'success', 'nexabot')
                  return finalUrl
                }
                if (isNexavidsModel && nvMode === 'img') {
                  // Hasil gambar: tidak ada watermark video yang dibersihkan.
                  setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
                  addLog(`[3/3] ✅ Gambar selesai ✓ ${finalUrl.slice(0, 60)}...`, 'success', 'nexabot')
                  return finalUrl
                }
                {
                  // Fallback unduhan langsung: hasil WAJIB melewati watermark
                  // remover juga — helper yang sama dengan jalur utama
                  // (bersihkan di browser lalu unggah permanen; gagal bersih
                  // tetap mengunggah video asli + log, bukan menggagalkan hasil).
                  try {
                    setStatus((s) => ({ ...s, text: 'Membersihkan watermark...', pct: 92 }))
                    finalUrl = await ensureNexabotResultCleaned({
                      url: dl.url,
                      jobId,
                      fileName: hasilName,
                      onNotice: (message, tone) =>
                        addLog(message, tone === 'warning' ? 'warn' : tone === 'success' ? 'success' : 'info', 'nexabot'),
                    })
                    if (finalUrl !== dl.url) {
                      addLog(`[3/3] 📤 Hasil tersimpan permanen ✓`, 'success', 'nexabot')
                    }
                  } catch (e: any) {
                    addLog(`[3/3] ⚠️ Simpan permanen gagal (${e.message}), pakai URL sementara`, 'warn', 'nexabot')
                  }
                }
                setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
                addLog(`[3/3] ✅ Selesai ✓ ${finalUrl.slice(0, 60)}...`, 'success', 'nexabot')
                return finalUrl
                }
                // ARKXVids + premium-web: job gagal terminal sesaat di
                // upstream (kredit Premium direfund penyedia) di-submit
                // ulang otomatis maks 3x. Tiket member lama sudah direfund
                // relay saat polling melihat failed, jadi sebelum submit
                // ulang tiket di-refund (idempoten) lalu di-charge ulang —
                // member tetap membayar tepat satu generate yang berhasil,
                // dan relay tidak menolak tiket basi. Dulu ARKXVids tidak
                // ikut retry sama sekali: satu kegagalan sesaat = gagal.
                const percobaanJob = isPremiumWebModel || isNexavidsModel || isPremiumBetaModel
                  ? () => runWithNexabotPremiumRetry(jalankanSatuJobPremiumWeb, {
                      onRetry: async ({ attempt, message }) => {
                        addLog(`⏳ ${isNexavidsModel ? 'ARKXVids 2.0' : isPremiumBetaModel ? 'Premium Beta' : 'Premium Generator'} gagal sesaat di upstream (${message}) — submit ulang otomatis (percobaan ${attempt + 1})...`, 'warn', 'nexabot')
                        setStatus((s) => ({ ...s, text: 'Mengulang generate premium...', pct: 15 }))
                        if (authToken && currentUser?.role !== 'admin' && nbChargeRef.current) {
                          const lama = nbChargeRef.current
                          nbChargeRef.current = null
                          await refundNexabotWallet(authToken, lama)
                          const chargeBaru = await chargeNexabotWallet(authToken, modelTagih)
                          nbChargeRef.current = chargeBaru.usageId
                          auth.ticket = chargeBaru.usageId
                          setNbWallet((w) => (w ? { ...w, balance: chargeBaru.balance, premium_credits: chargeBaru.premiumCredits } : w))
                        }
                      },
                    })
                  : jalankanSatuJobPremiumWeb
                return await percobaanJob()
              },
              {
                // NexaVids/HappyWAN hanya API key — jangan mulai dari sesi
                // cookie. Model premium jalur web kebalikannya: hanya sesi
                // cookie, fallback API key dimatikan (endpoint web menolaknya).
                sessionCookies: isNexavidsModel || isHappywanModel || isPremiumBetaModel ? null : keyInfo?.cookies,
                apiKey: isPremiumWebModel ? null : apiKey,
                cookieSaja: isPremiumWebModel,
                master: viaMaster,
                // Bukti potong saldo: relay menolak kredensial server tanpa ini.
                ticket: nbChargeRef.current,
                keyId: keyInfo?.id,
                hooks: { log: addLog, notify: addToast },
              }
            )
        }

        let nexabotResult: string | null = null
        // nbWallet hanya diambil sekali saat halaman dibuka — kalau admin approve
        // paket SETELAH halaman itu terbuka, status server_key di state jadi basi
        // dan generate gratis jatuh ke API key pribadi yang kosong (402 upstream
        // "Kredit tidak cukup"). Baca ulang wallet sebelum memilih jalur, lalu
        // pakai nilai segarnya — bukan state yang menyimpan keputusan.
        let serverKeyReady = nexabotServerReady
        let serverKeyReason: string | null = nbWallet?.server_key?.reason || null
        if (authToken) {
          const fresh = await fetchNexabotWallet(authToken).catch(() => null)
          if (fresh) {
            setNbWallet(fresh)
            serverKeyReady = !!fresh.server_key?.available
            serverKeyReason = fresh.server_key?.reason ?? null
          }
        }
        const pakaiKunciServer = nexabotPreferServerKey({
          hasOwnKey: hasActiveKey,
          serverReady: serverKeyReady,
          coveredByPackage: gratisKarenaPaket,
          isAdmin: currentUser?.role === 'admin',
        })
        if (!pakaiKunciServer && gratisKarenaPaket) {
          addLog(`⚠️ Paket aktif tapi kunci ARKX Nxbot server belum tersedia (${serverKeyReason || 'tidak diketahui'}) — mencoba API key pribadi`, 'warn', 'nexabot')
        }
        if (pakaiKunciServer) {
          // Paket menanggung biaya generate ini: biaya upstream dibayar kunci
          // server. API key pribadi member yang kosong tidak boleh menggagalkan
          // generate yang sudah dia bayar lewat paket.
          addLog(isNbPremiumBeta || isNbNexavids
            ? '🏦 Menjalankan job lewat server dengan kunci Premium ARKX Nxbot milik server...'
            : '🏦 Menjalankan job lewat server dengan session cookie ARKX Nxbot milik server...', 'info', 'nexabot')
          nexabotResult = await runNexabotJob(null, null, true)
        } else if (hasActiveKey) {
          const rotation = await withTokenRotation<string>(
            'nexabot',
            (apiKey, keyInfo) => runNexabotJob(apiKey, keyInfo),
            {
              requiredCredits: totalCredits,
              onKeySwitch: (from, to, attempt) => {
                addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'nexabot')
              },
              onError: (err, key) => {
                if (detectTokenError('nexabot', err)) {
                  addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', 'nexabot')
                }
              },
            }
          )
          if (rotation.ok && rotation.result) nexabotResult = rotation.result
          else throw new Error(rotation.error || 'Generation failed')
        } else {
          throw new Error('ARKX Nxbot: tidak ada API key aktif dan kunci server belum tersedia — top up ARKX Nxbot dulu atau tambahkan API key di halaman Providers.')
        }

        if (nexabotResult) {
          setResults((prev) => [nexabotResult!, ...prev])
          saveGalleryItem(nexabotResult!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai' }))
          notifyGenerationComplete(currentModel?.label || model, PROVIDER_CONFIGS['nexabot'].name)
          if (logId) logGenerationComplete(logId, { status: 'completed', result_url: nexabotResult, duration_ms: Date.now() - startTime })
        } else {
          throw new Error('Generation failed')
        }
      } else if (provider === 'runninghub' && isRhSeedance) {
        // ─── RunningHub: Seedance 2.0 Replica (gambar + prompt storyboard → video) ───
        if (!imgFile) throw new Error('Seedance 2.0 Storyboard membutuhkan 1 gambar referensi')
        addLog(`[1/3] 🖼️ Menyiapkan gambar referensi...`, 'info', 'runninghub')

        const { submitRunningHubSeedance2, pollRunningHubTask } = await import('@/lib/runninghub')
        const SEEDANCE_ASPECT_MAP: Record<string, string> = {
          '1:1': '1:1 (Square)',
          '2:3': '2:3 (Portrait Photo)',
          '3:2': '3:2 (Photo)',
          '3:4': '3:4 (Portrait Standard)',
          '4:3': '4:3 (Standard)',
          '9:16': '9:16 (Portrait Widescreen)',
          '16:9': '16:9 (Widescreen)',
          '21:9': '21:9 (Ultrawide)',
        }
        const seedanceAspect = SEEDANCE_ASPECT_MAP[ratio] || '16:9 (Widescreen)'

        const rotation = await withTokenRotation<string>(
          'runninghub',
          async (token, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'runninghub')
            setStatus((s) => ({ ...s, text: 'Submit Seedance 2.0...', pct: 15 }))

            const submit = await submitRunningHubSeedance2({
              imageFile: imgFile!,
              prompt: prompt.trim(),
              aspectRatio: seedanceAspect,
              apiKey: token,
            })
            const taskId = submit.taskId
            addLog(`[2/3] ✅ Task created ✓ task=${taskId.slice(0, 20)}...`, 'success', 'runninghub')

            addActiveTask({
              id: taskId,
              taskId,
              roomId: '',
              nodeId: '',
              token,
              model: currentModel?.label || model,
              prompt: prompt.trim() || '(no prompt)',
              startedAt: Date.now(),
              page: 'image-to-video',
              provider: 'runninghub',
            })
            activeTaskId = taskId

            addLog(`[3/3] ⏳ Polling for result...`, 'info', 'runninghub')
            setStatus((s) => ({ ...s, text: 'Sedang membuat…', pct: 25 }))

            const videoUrl = await pollRunningHubTask(taskId, (status, pct) => {
              addLog(`⏳ RH ${status} (${pct}%)`, 'debug', 'runninghub')
              setStatus((s) => ({ ...s, pct: Math.min(pct || 0, 95), text: `RH ${status}` }))
            }, 3600000, token, currentModel?.value || 'RunningHub I2V')

            setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
            addLog(`✅ Video selesai ✓`, 'success', 'runninghub')

            removeActiveTask(taskId)
            activeTaskId = null
            return videoUrl
          },
          {
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'runninghub')
              if (activeTaskId) removeActiveTask(activeTaskId)
              activeTaskId = null
            },
            onError: (err, _key) => {
              if (detectTokenError('runninghub', err)) {
                addLog(`⚠️ Key is invalid: ${err.message}`, 'warn', 'runninghub')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, PROVIDER_CONFIGS[provider].name)
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'runninghub')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else if (provider === 'runninghub' && isRhSeedance26) {
        // ─── RunningHub: Seedance 2.6 Replica (multi gambar + prompt storyboard → video) ───
        if (sd26Files.length === 0) throw new Error('Seedance 2.6 Storyboard membutuhkan minimal 1 gambar referensi')
        addLog(`[1/3] 🖼️ Menyiapkan ${sd26Files.length} gambar referensi...`, 'info', 'runninghub')

        const { submitRunningHubSeedance26, pollRunningHubTask } = await import('@/lib/runninghub')
        const SEEDANCE26_ASPECT_MAP: Record<string, string> = {
          '1:1': '1:1 (Square)',
          '2:3': '2:3 (Portrait Photo)',
          '3:2': '3:2 (Photo)',
          '3:4': '3:4 (Portrait Standard)',
          '4:3': '4:3 (Standard)',
          '9:16': '9:16 (Portrait Widescreen)',
          '16:9': '16:9 (Widescreen)',
          '21:9': '21:9 (Ultrawide)',
        }
        const seedance26Aspect = SEEDANCE26_ASPECT_MAP[ratio] || '16:9 (Widescreen)'

        const rotation = await withTokenRotation<string>(
          'runninghub',
          async (token, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'runninghub')
            setStatus((s) => ({ ...s, text: 'Submit Seedance 2.6...', pct: 15 }))

            const submit = await submitRunningHubSeedance26({
              imageFiles: sd26Files,
              prompt: prompt.trim(),
              aspectRatio: seedance26Aspect,
              apiKey: token,
            })
            const taskId = submit.taskId
            addLog(`[2/3] ✅ Task created ✓ task=${taskId.slice(0, 20)}...`, 'success', 'runninghub')

            addActiveTask({
              id: taskId,
              taskId,
              roomId: '',
              nodeId: '',
              token,
              model: currentModel?.label || model,
              prompt: prompt.trim() || '(no prompt)',
              startedAt: Date.now(),
              page: 'image-to-video',
              provider: 'runninghub',
            })
            activeTaskId = taskId

            addLog(`[3/3] ⏳ Polling for result...`, 'info', 'runninghub')
            setStatus((s) => ({ ...s, text: 'Sedang membuat…', pct: 25 }))

            const videoUrl = await pollRunningHubTask(taskId, (status, pct) => {
              addLog(`⏳ RH ${status} (${pct}%)`, 'debug', 'runninghub')
              setStatus((s) => ({ ...s, pct: Math.min(pct || 0, 95), text: `RH ${status}` }))
            }, 3600000, token, currentModel?.value || 'RunningHub I2V')

            setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
            addLog(`✅ Video selesai ✓`, 'success', 'runninghub')

            removeActiveTask(taskId)
            activeTaskId = null
            return videoUrl
          },
          {
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'runninghub')
              if (activeTaskId) removeActiveTask(activeTaskId)
              activeTaskId = null
            },
            onError: (err, _key) => {
              if (detectTokenError('runninghub', err)) {
                addLog(`⚠️ Key is invalid: ${err.message}`, 'warn', 'runninghub')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, PROVIDER_CONFIGS[provider].name)
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'runninghub')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
} else if (provider === 'runninghub') {
        // ─── RunningHub: MiniMax H3 Ultra-HD Fast 8-Step I2V ───
        if (!imgFile) throw new Error('RunningHub H3 I2V membutuhkan gambar input')
        addLog(`[1/3] 🖼️ Normalisasi gambar...`, 'info', 'runninghub')
        let upFile = imgFile
        try {
          upFile = await normalizeImage(imgFile, (msg) => addLog(`   ${msg}`, 'debug', 'runninghub'))
          addLog(`   ✓ Siap: ${(upFile.size / 1024).toFixed(0)}KB`, 'debug', 'runninghub')
        } catch (e: any) {
          addLog(`   ⚠️ Normalisasi gagal, pakai file asli: ${e.message}`, 'warn', 'runninghub')
        }

        const { submitRunningHubH3I2V, pollRunningHubTask } = await import('@/lib/runninghub')
        const H3_ASPECTS = ['original', '1:1', '3:2', '4:3', '16:9', '2:3', '3:4', '9:16']
        const h3Aspect = H3_ASPECTS.includes(ratio) ? ratio : 'original'

        const rotation = await withTokenRotation<string>(
          'runninghub',
          async (token, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', 'runninghub')
            setStatus((s) => ({ ...s, text: 'Submit H3 I2V...', pct: 15 }))

            const submit = await submitRunningHubH3I2V({
              imageFile: upFile,
              prompt: prompt.trim(),
              steps: 8,
              aspectRatio: h3Aspect,
              apiKey: token,
            })
            const taskId = submit.taskId
            addLog(`[2/3] ✅ Task created ✓ task=${taskId.slice(0, 20)}...`, 'success', 'runninghub')

            addActiveTask({
              id: taskId,
              taskId,
              roomId: '',
              nodeId: '',
              token,
              model: currentModel?.label || model,
              prompt: prompt.trim() || '(no prompt)',
              startedAt: Date.now(),
              page: 'image-to-video',
              provider: 'runninghub',
            })
            activeTaskId = taskId

            addLog(`[3/3] ⏳ Polling for result...`, 'info', 'runninghub')
            setStatus((s) => ({ ...s, text: 'Sedang membuat…', pct: 25 }))

            const videoUrl = await pollRunningHubTask(taskId, (status, pct) => {
              addLog(`⏳ RH ${status} (${pct}%)`, 'debug', 'runninghub')
              setStatus((s) => ({ ...s, pct: Math.min(pct || 0, 95), text: `RH ${status}` }))
            }, 3600000, token, currentModel?.value || 'RunningHub I2V')

            setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
            addLog(`✅ Video selesai ✓`, 'success', 'runninghub')

            removeActiveTask(taskId)
            activeTaskId = null
            return videoUrl
          },
          {
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', 'runninghub')
              if (activeTaskId) removeActiveTask(activeTaskId)
              activeTaskId = null
            },
            onError: (err, _key) => {
              if (detectTokenError('runninghub', err)) {
                addLog(`⚠️ Key is invalid: ${err.message}`, 'warn', 'runninghub')
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          successRef.current = true
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai!' }))
          notifyGenerationComplete(currentModel?.label || model, PROVIDER_CONFIGS[provider].name)
          if (rotation.triedKeys > 1) {
            addLog(`✅ Used key: ${rotation.usedKey?.name} (after ${rotation.triedKeys} keys tried)`, 'success', 'runninghub')
          }
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      } else {
        addLog(`ℹ️ Using default provider flow for ${PROVIDER_CONFIGS[provider].name}`, 'info', provider)
        const rotation = await withTokenRotation<string>(
          provider,
          async (apiKey, keyInfo) => {
            addLog(`🔑 Trying key: ${keyInfo.name || keyInfo.id}`, 'info', provider)
            for (let i = 0; i <= 100; i += 10) {
              await new Promise((r) => setTimeout(r, 500))
              setStatus((s) => ({ ...s, pct: i, text: `Processing ${i}%...` }))
            }
            return 'https://example.com/result.mp4'
          },
          {
            onKeySwitch: (from, to, attempt) => {
              addLog(`🔄 Token invalid! Switching key #${attempt}: "${from.name}" → "${to.name}"`, 'warn', provider)
            },
            onError: (err, key) => {
              if (detectTokenError(provider, err)) {
                addLog(`⚠️ Key "${key.name}" is invalid: ${err.message}`, 'warn', provider)
              }
            },
          }
        )
        if (rotation.ok && rotation.result) {
          setResults((prev) => [rotation.result!, ...prev])
          saveGalleryItem(rotation.result!)
          setStatus((s) => ({ ...s, pct: 100, text: '✅ Selesai' }))
          addLog(`✅ Video selesai ✓`, 'success', provider)
          notifyGenerationComplete(currentModel?.label || model, PROVIDER_CONFIGS[provider].name)
          if (logId) logGenerationComplete(logId, { status: 'completed', result_url: rotation.result, duration_ms: Date.now() - startTime })
        } else {
          throw new Error(rotation.error || 'Generation failed')
        }
      }
      } catch (err: any) {
        if (provider === 'dirghi' && dirghiRecoveryRef.current) {
          if (!(err instanceof DirghiJobFailed)) { showDirghiInterruption(err); return }
          dirghiRecoveryRef.current = null
          setDirghiUnresolved(false)
        }
        if (provider === 'dirghi' && err instanceof DirghiSubmitError && !err.beforeTask) {
          dirghiAmbiguousRef.current = true
          setDirghiAmbiguous(true)
          setDirghiUnresolved(true)
          addLog(`⚠️ Submit ARKX Drghi belum jelas hasilnya; saldo tidak di-refund dan generate ulang diblokir agar tidak dobel: ${err.message}`, 'warn', 'dirghi')
          addToast('Submit ARKX Drghi belum jelas hasilnya. Jangan generate ulang dulu — hubungi admin.', 'error')
          setStatus((s) => ({ ...s, show: true, pct: 100, text: 'Submit ARKX Drghi belum jelas hasilnya — jangan generate ulang dulu.' }))
          return
        }
        if (provider === 'posbot' && posbotRecoveryRef.current) {
          if (!(err instanceof PosbotJobFailed)) {
            showPosbotInterruption(err)
            return
          }
          posbotRecoveryRef.current = null
          setPosbotUnresolved(false)
        }
        if (activeTaskId) removeActiveTask(activeTaskId)
        // ARKX Nxbot: kembalikan saldo yang sudah dipotong untuk generate ini.
        if (provider === 'nexabot' && nbChargeRef.current && authToken) {
          const refundedBalance = await refundNexabotWallet(authToken, nbChargeRef.current)
          nbChargeRef.current = null
          if (refundedBalance != null) {
            addLog(`💸 Saldo ARKX Nxbot dikembalikan ✓ sisa ${formatRp(refundedBalance)}`, 'warn', 'nexabot')
            setNbWallet((w) => (w ? { ...w, balance: refundedBalance } : w))
          }
        }
        // ARKX SV labs: kembalikan token yang sudah dipotong untuk generate ini.
        if (provider === 'seavi' && seaviChargeRef.current && authToken && !isGenerationStopped(ephemeralTaskId)) {
          const batch = seaviChargeRef.current
          seaviChargeRef.current = null
          const refunded = await refundSeaviWallet(authToken, { batch_id: batch })
          if (refunded != null) {
            addLog(`💸 Token ARKX SV labs dikembalikan ✓ sisa ${refunded} token`, 'warn', 'seavi')
            setSeaviTokens(refunded)
          }
        }
        // ARKX PSbot: kembalikan saldo Rupiah yang dipotong aplikasi bila generate
        // gagal. (Upstream ARKX PSbot juga me-refund saldo_gross miliknya sendiri.)
        if (provider === 'posbot' && posbotChargeRef.current && authToken && !isGenerationStopped(ephemeralTaskId)) {
          const batch = posbotChargeRef.current
          posbotChargeRef.current = null
          const refunded = await refundPosbotWallet(authToken, { batch_id: batch })
          if (refunded != null) {
            addLog(`💸 Saldo ARKX PSbot dikembalikan ✓ sisa ${formatRp(refunded)}`, 'warn', 'posbot')
            setPosbotWallet((w) => (w ? { ...w, balance: refunded } : w))
          }
        }
        if (provider === 'dirghi' && dirghiChargeRef.current && authToken &&
          (err instanceof DirghiJobFailed || (err instanceof DirghiSubmitError && err.beforeTask))) {
          const batch = dirghiChargeRef.current
          dirghiChargeRef.current = null
          dirghiChargeIdRef.current = null
          const refunded = await refundDirghiWallet(authToken, { batch_id: batch })
          if (refunded != null) {
            addLog(`💸 Saldo ARKX Drghi dikembalikan ✓ sisa ${formatRp(refunded)}`, 'warn', 'dirghi')
            setDirghiWallet((w) => (w ? { ...w, balance: refunded } : w))
          }
        }
        if (provider === 'universeai' && universeAiChargeRef.current && authToken &&
          (err instanceof UniverseAiJobFailed || (err instanceof UniverseAiSubmitError && err.beforeTask))) {
          const batch = universeAiChargeRef.current
          universeAiChargeRef.current = null
          universeAiChargeIdRef.current = null
          const refunded = await refundUniverseAiWallet(authToken, { batch_id: batch })
          if (refunded != null) {
            addLog(`💸 Saldo ARKX Studio dikembalikan ✓ sisa ${formatRp(refunded)}`, 'warn', 'universeai')
            setUniverseAiWallet((w) => (w ? { ...w, balance: refunded } : w))
          }
        }
        if (provider === 'muller' && mullerChargeRef.current && authToken && !isGenerationStopped(ephemeralTaskId)) {
          const usageIdMuller = mullerChargeRef.current
          mullerChargeRef.current = null
          await mullerRefund(authToken, usageIdMuller)
          const segarMuller = await mullerWallet(authToken).catch(() => null)
          if (segarMuller) {
            addLog(`💸 Saldo ARKX Muller dikembalikan ✓ sisa ${formatRp(segarMuller.balance)}`, 'warn', 'muller')
            setMullerSaldo(segarMuller)
          }
        }
       const keterangan = friendlyFetchErrorMessage(err.message).replace(/\.+$/, '')
       addLog(`❌ Error: ${keterangan}`, 'error', provider)
       addToast(`Video belum berhasil dibuat — ${keterangan}. Coba lagi, atau hubungi admin bila terus berulang.`, 'error')
       if (logId) logGenerationFailed(logId, keterangan, Date.now() - startTime)
       if (['roboneo', 'framia', 'createpulse'].includes(provider)) {
         addLog('⚠️ Credit mungkin sudah terpotong oleh server provider. Hubungi provider untuk refund jika gagal.', 'warn', provider)
       }
       setStatus((s) => ({ ...s, pct: 100, text: `❌ Error: ${keterangan}` }))
     } finally {
       clearInterval(timer)
       if (ephemeralTaskId) removeActiveTask(ephemeralTaskId)
       // Blok catch sudah menangani refund (kalau ada); sisanya dibuang supaya
       // generate berikutnya tidak me-refund catatan lama.
       nbChargeRef.current = null
       seaviChargeRef.current = null
       seaviChargeIdRef.current = null
       posbotChargeRef.current = null
       posbotChargeIdRef.current = null
       if (!dirghiAmbiguousRef.current) {
         dirghiChargeRef.current = null
         dirghiChargeIdRef.current = null
       }
       mullerChargeRef.current = null
       // Saldo/status paket berubah setiap generate: baca ulang dari server
       // supaya panel tidak menampilkan angka lama.
       if (provider === 'nexabot' && authToken) {
         const segar = await fetchNexabotWallet(authToken).catch(() => null)
         if (segar) setNbWallet(segar)
       }
       if (provider === 'dirghi' && authToken) {
         const segar = await fetchDirghiWallet(authToken).catch(() => null)
         if (segar) {
           setDirghiWallet(segar)
           setDirghiServerReady(!!segar.server_key?.available)
           setDirghiServerReason(segar.server_key?.reason || null)
         }
       }
       if (provider === 'muller' && authToken) {
         const segarMuller = await mullerWallet(authToken).catch(() => null)
         if (segarMuller) setMullerSaldo(segarMuller)
       }
      setCompressDialog(null)
      const wasGenerating = generatingRef.current
      setGenerating(false)
      generatingRef.current = false
      if (wasGenerating && successRef.current) {
        addToast(`Generate selesai: ${PROVIDER_CONFIGS[provider].icon} ${model}`, 'success')
        setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 200)
      }
      setTimeout(() => {
        if (!posbotRecoveryRef.current && !dirghiRecoveryRef.current && !dirghiAmbiguousRef.current && !generatingRef.current) setStatus((s) => ({ ...s, show: false }))
      }, 3000)
    }
  }

  // Ditampilkan di kartu provider ARKX Nxbot (lihat nexabotPathPill).
  const nexabotPill = nexabotPathPill(keys.nexabot, nexabotSession, nexabotChecking, nbWallet?.server_key)

  // Hanya provider di I2V_PROVIDER_IDS yang tampil sebagai kartu; sisanya
  // (wavespeed, framia, oneover, firefly, genspark, riverside) masih disembunyikan.
  const PROVIDER_IDS: ProviderId[] = I2V_PROVIDER_IDS

  return (
    <PageContent>
      <PageHeader
        eyebrow="Buat Video"
        title="Gambar Jadi"
        highlight="Video"
        desc="Ubah foto/gambar menjadi video, atau buat video dari tulisan saja. Pertama pilih jalurnya di bawah — Model Video Biasa atau Paket Premium (ARKXVids 2.0 / Seedance 2.5 Flash) — lalu ikuti langkahnya dari atas ke bawah."
      />

      {isPremiumJalur ? (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara pakai ARKXVids 2.0 Premium">
          <li><b className="text-foreground">◆ Premium:</b> 1. Pilih mau buat apa</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Lampirkan gambar/video (bila mode butuh)</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Tulis prompt</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">4.</b> Atur ukuran & durasi, klik <b className="text-foreground">Generate</b></li>
        </ol>
      ) : isSvLabs ? (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara pakai ARKX SV labs">
          <li><b className="text-foreground">1.</b> Pilih jalur Biasa</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Layanan ARKX SV labs</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Pilih model AI</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">4.</b> Baca kebutuhan model</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">5.</b> Atur ukuran &amp; durasi</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">6.</b> Lampirkan</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">7.</b> Tulis prompt</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">8.</b> Periksa &amp; klik <b className="text-foreground">Buat Video</b></li>
        </ol>
      ) : isPsbot ? (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara pakai ARKX PSbot">
          <li><b className="text-foreground">1.</b> Pilih jalur Biasa</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Layanan ARKX PSbot</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Pilih model AI</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">4.</b> Baca kebutuhan model</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">5.</b> Atur ukuran &amp; durasi</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">6.</b> Lampirkan</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">7.</b> Tulis prompt</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">8.</b> Periksa &amp; klik <b className="text-foreground">Buat Video</b></li>
        </ol>
      ) : isDrghiUx ? (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara pakai ARKX Drghi">
          <li><b className="text-foreground">1.</b> Pilih jalur Biasa</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Layanan ARKX Drghi</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Pilih model AI</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">4.</b> Baca kebutuhan model</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">5.</b> Atur ukuran &amp; durasi</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">6.</b> Lampirkan</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">7.</b> Tulis prompt</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">8.</b> Periksa &amp; klik <b className="text-foreground">Buat Video</b></li>
        </ol>
      ) : isStudioUx ? (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara pakai ARKX Studio">
          <li><b className="text-foreground">1.</b> Pilih jalur Biasa</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Layanan ARKX Studio</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Pilih model AI</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">4.</b> Baca kebutuhan model</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">5.</b> Atur ukuran &amp; durasi</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">6.</b> Lampirkan</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">7.</b> Tulis prompt</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">8.</b> Periksa &amp; klik <b className="text-foreground">Buat Video</b></li>
        </ol>
      ) : isMullerUx ? (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara pakai ARKX Muller">
          <li><b className="text-foreground">1.</b> Pilih jalur Biasa</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Layanan ARKX Muller</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Pilih model AI</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">4.</b> Baca kebutuhan model</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">5.</b> Atur ukuran &amp; durasi</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">6.</b> Lampirkan</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">7.</b> Tulis prompt</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">8.</b> Periksa &amp; klik <b className="text-foreground">Buat Video</b></li>
        </ol>
      ) : isOmniNxbot ? (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara pakai Omni Flash ARKX Nxbot">
          <li><b className="text-foreground">1.</b> Pilih jalur Biasa</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Layanan ARKX Nxbot</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Pilih model AI</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">4.</b> Pilih mau buat apa</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">5.</b> Atur ukuran &amp; kualitas</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">6.</b> Lampirkan</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">7.</b> Tulis prompt</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">8.</b> Periksa &amp; klik <b className="text-foreground">Buat Video</b></li>
        </ol>
      ) : (
        <ol className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-[12px] text-muted-foreground" aria-label="Cara pakai Gambar Jadi Video">
          <li><b className="text-foreground">1.</b> Pilih jalur (Biasa / Premium)</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">2.</b> Pilih layanan</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">3.</b> Unggah foto/video (bila modelnya butuh)</li>
          <li aria-hidden="true">→</li>
          <li><b className="text-foreground">4.</b> Pilih model, tulis prompt, klik <b className="text-foreground">Buat Video</b></li>
        </ol>
      )}


      {/* ARKX SML punya halaman sendiri (foto + video + audio referensi), tidak diduplikasi di sini.
          Di jalur Premium banner ini disembunyikan agar tidak membingungkan. */}
      {!isPremiumJalur && (
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-2.5">
        <span className="text-base" aria-hidden="true">🎞️</span>
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
          <b className="text-foreground">ARKX SML</b> (WAN 3.0, Seedance 2.5 VIP, Happy WAN/Prime) bisa dipakai dari halamannya sendiri dengan foto, video, dan audio referensi.
        </p>
        <Link to="/generate/sml"><Button size="sm" variant="outline" className="min-h-[36px]">Buka ARKX SML</Button></Link>
      </div>
      )}

      {/* ── Langkah pertama: pilih jalur. ARKXVids 2.0 = PAKET PREMIUM
          dengan bar sendiri, terpisah tegas dari model biasa supaya member
          pemula tidak bingung dan tidak salah kira soal biaya. ── */}
      <Section
        id="pilih-jalur"
        title="1 · Mau pakai jalur yang mana?"
        sub="Ketuk salah satu kartu besar di bawah. Kartu bertanda centang + tulisan 'Sedang dipakai' berarti jalur itu yang aktif. Bisa pindah jalur kapan saja — prompt yang sudah diketik tidak hilang."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="group" aria-label="Pilih jalur: Model Video Biasa atau ARKXVids 2.0 Premium">
          <button
            type="button"
            onClick={() => pilihJalur('biasa')}
            aria-pressed={!isPremiumJalur}
            className={`flex min-h-[132px] flex-col rounded-2xl border-2 p-4 text-left transition-all ${
              !isPremiumJalur
                ? 'border-primary bg-primary/5 shadow-sm'
                : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
            }`}
          >
            <span className="flex items-start gap-3">
              <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-background/60 text-2xl">🎬</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-base font-bold">Model Video Biasa</span>
                  <span className="rounded-full border border-success/20 bg-success/10 px-1.5 py-0.5 text-[9px] font-semibold text-success">Pilihan umum</span>
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  Semua layanan &amp; model seperti sebelumnya. Biaya mengikuti model yang dipilih
                  (saldo, token, atau Paket Unlimited sesuai layanannya).
                </span>
              </span>
              {!isPremiumJalur && (
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipakai">
                  <Check className="h-3.5 w-3.5" />
                </span>
              )}
            </span>
            <span className={`mt-3 inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${!isPremiumJalur ? 'border-primary/30 bg-primary/10 text-foreground' : 'border-border text-muted-foreground'}`}>
              {!isPremiumJalur ? '✓ Sedang dipakai' : 'Ketuk untuk pakai jalur ini'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => pilihJalur('premium')}
            aria-pressed={isPremiumJalur}
            className={`flex min-h-[132px] flex-col rounded-2xl border-2 p-4 text-left transition-all ${
              isPremiumJalur
                ? 'border-amber-400 bg-amber-400/10 shadow-sm'
                : 'border-amber-400/40 bg-amber-400/5 hover:-translate-y-0.5 hover:border-amber-400/70'
            }`}
          >
            <span className="flex items-start gap-3">
              <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-amber-400/40 bg-background/60 text-2xl">◆</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-base font-bold">Paket Premium</span>
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  Dua model premium: <b className="text-foreground">ARKXVids 2.0</b> (video &amp; gambar, 5 mode, s/d 30 detik)
                  {' '}dan <b className="text-foreground">Seedance 2.5 Flash</b>
                  <span className="ml-1 inline-flex rounded-full border border-success/40 bg-success/15 px-1.5 py-0.5 align-middle text-[9px] font-bold tracking-wide text-success">BARU</span>
                  {' '}(t2v/i2v/r2v, 4–25 detik, 480p/720p, audio).
                </span>
                <span className="mt-1.5 block text-xs font-semibold text-foreground">
                  0,5–2 Premium Credit per generate (ARKXVids Rp500 · Seedance Rp2.000) — <span className="text-amber-600 dark:text-amber-300">bukan Paket Unlimited</span>
                </span>
                {nbWallet && (
                  <span className="mt-1 block text-[11px] text-muted-foreground">
                    💎 Premium Credit kamu: <b className="text-foreground">{premiumCreditStatusLabel(nbWallet)}</b>
                    {' '}· saldo Rupiah {formatRp(nvSaldoRupiah)}
                    {nvPaketAktif && <span className="block font-semibold text-success">♾️ {nexavidsPackageStatusLabel(nbWallet)} — ARKXVIDS gratis</span>}
                  </span>
                )}
              </span>
              {isPremiumJalur && (
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-amber-400 text-black" title="Sedang dipakai">
                  <Check className="h-3.5 w-3.5" />
                </span>
              )}
            </span>
            <span className={`mt-3 inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${isPremiumJalur ? 'border-amber-400/60 bg-amber-400/20 text-foreground' : 'border-amber-400/40 text-muted-foreground'}`}>
              {isPremiumJalur ? '✓ Sedang dipakai' : 'Ketuk untuk pakai jalur Premium'}
            </span>
          </button>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
          Bingung? Kalau baru pertama kali, pakai <b className="text-foreground">Model Video Biasa</b> dulu.
          Jalur <b className="text-foreground">Premium</b> berisi ARKXVids 2.0 dan Seedance 2.5 Flash, selalu berbayar
          Premium Credit (atau saldo Rupiah) per generate — tidak gratis oleh Paket Unlimited.
        </p>
      </Section>

      {/* Provider Selection — hanya jalur Biasa. Di jalur Premium semua
          kontrol ini disembunyikan agar tidak bertabrakan dengan panel
          ARKXVids. */}
      {!isPremiumJalur && (
      <Section
        id="pilih-layanan"
        title="2 · Pilih Layanan Video"
        sub="Tentukan layanan yang membuat video. Klik salah satu kartu — kartu bertanda centang berarti sedang dipakai."
      >
        <div className="mb-3 flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2.5">
          <span className="text-base leading-none">💡</span>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <b className="text-foreground">Baru pertama kali?</b> Pilih <b className="text-foreground">ARKX Nxbot</b> yang bertanda "Disarankan" — tinggal top up saldo, tidak perlu API key sendiri.
            Semua layanan di bawah bisa dipakai tanpa API key pribadi selama saldo/token layanan itu sudah diisi.
            Kartu bertanda <b className="text-foreground">Siap dipakai</b> berarti saldonya sudah cukup untuk mulai.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3">
          {PROVIDER_IDS.map((pid) => {
            const config = PROVIDER_CONFIGS[pid]
            const providerModels = PROVIDER_MODELS[pid] || []
            const hint = I2V_PROVIDER_HINTS[pid]
            const isActive = provider === pid
            const ready = isProviderCardReady({
              pid, keys, nexabotServerReady, seaviServerReady, posbotServerReady, dirghiServerReady, universeAiServerReady,
              mullerServerReady: !!mullerSaldo?.server_key?.available || mullerCatalog.length > 0,
            })
            const statusReason = pid === 'posbot' ? posbotServerReason : pid === 'dirghi' ? dirghiServerReason : pid === 'universeai' ? universeAiServerReason : null
            const statusLabel = providerStatusLabel({ ready, serverReason: statusReason })

            return (
              <button
                key={pid}
                type="button"
                onClick={() => setProvider(pid)}
                aria-pressed={isActive}
                className={`flex h-full flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                  isActive
                    ? 'border-primary bg-primary/5 shadow-sm'
                    : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border bg-background/60 text-xl">
                    {config.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold">{config.name}</span>
                      {hint?.recommended && (
                        <span className="rounded-full border border-success/20 bg-success/10 px-1.5 py-0.5 text-[9px] font-semibold text-success">
                          Disarankan
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{hint?.tagline ?? config.description}</p>
                  </div>
                  {isActive && (
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipakai">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {pid === 'nexabot' ? (
                      <>2 model AI · <b className="text-foreground">{formatRp(nbWallet?.price ?? NEXABOT_PRICE_FALLBACK)}/video</b> atau gratis Paket Unlimited</>
                    ) : pid === 'seavi' ? (
                      <>16 model AI · <b className="text-foreground">1–2 token</b>/video</>
                    ) : pid === 'posbot' ? (
                      <>29 model AI · <b className="text-foreground">Rp1.000–6.000</b>/video</>
                    ) : pid === 'dirghi' ? (
                      <>10 model AI · <b className="text-foreground">Rp1.000–3.500</b>/video</>
                    ) : pid === 'universeai' ? (
                      <>33 model AI · <b className="text-foreground">mulai Rp180</b>/video</>
                    ) : pid === 'muller' ? (
                      mullerCatalog.length > 0 ? (
                        <>{mullerCatalog.length} model AI katalog live{muKatalogMinPrice > 0 ? <> · <b className="text-foreground">mulai {formatRp(muKatalogMinPrice)}</b>/video</> : <> · <b className="text-foreground">saldo Rupiah</b>/video</>}</>
                      ) : (
                        <>Katalog model live · <b className="text-foreground">saldo Rupiah</b>/video</>
                      )
                    ) : (<>
                    {providerModels.length} pilihan model
                    {(() => {
                      const range = priceRangeLabel(providerModels, (cr) => formatRp(cr))
                      return range ? <> · <b className="text-foreground">{range}</b>/video</> : null
                    })()}
                    </>)}
                  </span>
                  <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                    ready
                      ? 'border-success/20 bg-success/10 text-success'
                      : 'border-warning/20 bg-warning/10 text-warning'
                  }`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${ready ? 'bg-success' : 'bg-warning'}`} />
                    <span title={statusReason || undefined}>{statusLabel}</span>
                  </span>
                </div>
                {nexabotPill && pid === 'nexabot' && !nexabotPill.text.includes('pay-as-you-go') && (
                  <div className="mt-2 text-[10px] text-muted-foreground">
                    <span className={nexabotPill.className} title={nexabotPill.title}>{nexabotPill.text}</span>
                  </div>
                )}
              </button>
            )
          })}
        </div>

        <MaintenanceBanner providerId={provider} />

        {/* Ringkasan layanan aktif */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <div>
            Layanan dipilih: <b className="text-foreground">{PROVIDER_CONFIGS[provider].icon} {PROVIDER_CONFIGS[provider].name}</b>
          </div>
          <div>
            {provider === 'createpulse' ? (
              <>Akses: <b className="text-success">tanpa API key</b></>
            ) : hasActiveKey ? (
              <>Akses: <b className="text-success">{providerKeyCount} API key aktif</b></>
            ) : serverKeyReady ? (
              <>Akses: <b className="text-success">{nbWallet?.server_key?.kind === 'cookie' ? 'sesi server' : 'kunci server'}</b></>
            ) : (
              <>Akses: <b className="text-warning">belum ada API key</b></>
            )}
          </div>
          <div>
            Status: <b
              className={summaryReady ? 'text-success' : 'text-warning'}
              title={summaryReason || undefined}
            >
              {summaryLabel}
            </b>
          </div>
          <button
            onClick={toggleNotifications}
            className={`flex min-h-[44px] items-center gap-1.5 px-2.5 py-2 rounded-lg border text-[11px] transition sm:min-h-0 sm:py-1 ${
              notifEnabled
                ? 'border-success/30 bg-success/5 text-success'
                : 'border-border text-muted-foreground hover:border-primary/30'
            }`}
          >
            🔔 {notifEnabled ? 'Notifikasi ON' : 'Notifikasi OFF'}
          </button>
        </div>

        {/* CreatePulse Pricing Info */}
        {provider === 'createpulse' && (
          <div className="mt-3 p-3 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-primary">💜 CreatePulse {user?.role === 'admin' && '(Admin — Free)'}</div>
              {user?.role !== 'admin' && (
                <div className="text-xs">
                  Saldo: <b className={`font-bold ${cpBalance >= cpCost(currentModel?.apiModel) ? 'text-success' : 'text-destructive'}`}>
                    Rp {cpBalance.toLocaleString('id-ID')}
                  </b>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div>Seedance 2.0 (FAST · 10s): <b className="text-foreground">{user?.role === 'admin' ? 'GRATIS' : `Rp ${cpCost('dreamina-seedance-2.0').toLocaleString('id-ID')}`}</b></div>
              {user?.role !== 'admin' && <div>Failed generations: <b className="text-success">auto-refunded</b></div>}
            </div>
            {user?.role !== 'admin' && cpBalance < cpCost(currentModel?.apiModel) && (
              <div className="mt-2 text-[11px]">
                <a href="/topup/createpulse" className="text-primary hover:underline font-medium">
                  Top Up Saldo →
                </a>
              </div>
            )}
          </div>
        )}

        {/* ARKX Nxbot Pricing Info — saldo Rp 150/generate atau Paket Unlimited */}
        {provider === 'nexabot' && (
          <div className="mt-3 p-3 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-primary">
                ⚡ ARKX Nxbot {user?.role === 'admin' ? '(Admin — Free)' : `— ${formatRp(nbWallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate`}
              </div>
              {nbWallet?.unlimited.active ? (
                <Badge variant="success">
                  Unlimited · sisa {nexabotRemainingLabel(nbWallet.unlimited)}
                </Badge>
              ) : nbFreeForCurrentMode ? (
                <Badge variant="success">
                  Booster · sisa {nexabotRemainingLabel(nbWallet?.booster_unlimited)}
                </Badge>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div>
                Saldo: <b className={`font-bold ${nbFreeForCurrentMode || (nbWallet?.balance ?? 0) >= (nbWallet?.price ?? NEXABOT_PRICE_FALLBACK) ? 'text-success' : 'text-destructive'}`}>
                  {formatRp(nbWallet?.balance ?? 0)}
                </b>
              </div>
              {nbWallet?.unlimited.active ? (
                <div>Paket Unlimited {nbWallet?.package.days ?? 7} hari: <b className="text-success">Aktif</b></div>
              ) : nbFreeForCurrentMode ? (
                <div>Premium Booster: <b className="text-success">Aktif</b></div>
              ) : (
                <div>Top Up: <b className="text-foreground">{formatRp(nbWallet?.price ?? NEXABOT_PRICE_FALLBACK)}/generate</b></div>
              )}
              {nbWallet?.unlimited.active ? (
                <div>Status: <b className="text-success">GRATIS sampai paket habis</b></div>
              ) : nbFreeForCurrentMode ? (
                <div>Status: <b className="text-success">{currentModel?.label?.split('—')[0]?.trim() || 'Mode ini'} gratis · music/tts potong saldo</b></div>
              ) : (
                <div>Failed generations: <b className="text-success">auto-refunded</b></div>
              )}
            </div>
            <div className="mt-2 text-[11px] text-muted-foreground">
              💎 Premium Credit: <b className="text-foreground">{premiumCreditStatusLabel(nbWallet)}</b> (jalur ◆ Premium, 0,5/generate; kredit baru berlaku 48 jam)
              {nvPaketAktif && <span className="block font-semibold text-success">♾️ {nexavidsPackageStatusLabel(nbWallet)}</span>}
            </div>
            {user?.role !== 'admin' && !nbFreeForCurrentMode && (nbWallet?.balance ?? 0) < (nbWallet?.price ?? NEXABOT_PRICE_FALLBACK) && (
              <div className="mt-2 text-[11px]">
                <a href="/topup/nexabot" className="text-primary hover:underline font-medium">
                  Top Up Saldo ARKX Nxbot →
                </a>
              </div>
            )}
          </div>
        )}

        {/* ARKX SV labs Pricing Info — wallet token (1 token = Rp 1.700) */}
        {provider === 'seavi' && (
          <div className="mt-3 p-3 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-primary">
                🌌 ARKX SV labs {user?.role === 'admin' ? '(Admin — Free)' : `— ${seaviSpec ? `${seaviSpec.tokens} token` : '1–2 token'}/generate`}
              </div>
              {user?.role !== 'admin' && authToken && (
                <div className="text-xs">
                  Token: <b className={`font-bold ${(seaviTokens ?? 0) >= (seaviSpec?.tokens ?? 1) ? 'text-success' : 'text-destructive'}`}>
                    {seaviTokens ?? '…'} token
                  </b>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div>Model ARKX SV labs: <b className="text-foreground">1–2 token per generate</b> (biaya tiap model tertera di kartunya, langkah 3)</div>
              {user?.role !== 'admin' && <div>Failed generations: <b className="text-success">auto-refunded</b></div>}
            </div>
            {user?.role !== 'admin' && authToken && (seaviTokens ?? 0) < (seaviSpec?.tokens ?? 1) && (
              <div className="mt-2 text-[11px]">
                <a href="/topup/seavi" className="text-primary hover:underline font-medium">
                  Top Up Token (Rp 3.400 = 2 token) →
                </a>
              </div>
            )}
          </div>
        )}

        {/* ARKX PSbot Pricing Info — wallet Rupiah per model */}
        {provider === 'posbot' && (
          <div className="mt-3 p-3 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-primary">
                🤖 ARKX PSbot {user?.role === 'admin' ? '(Admin — Free)' : `— ${psMeta ? formatRp(psMeta.price) : 'Rp1.000–6.000'}/generate`}
              </div>
              {user?.role !== 'admin' && authToken && (
                <div className="text-xs">
                  Saldo: <b className={`font-bold ${psSaldoCukup ? 'text-success' : 'text-destructive'}`}>
                    {posbotWallet ? formatRp(posbotWallet.balance) : '…'}
                  </b>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div>Model ARKX PSbot: <b className="text-foreground">Rp1.000–6.000 per generate</b> (harga tiap model tertera di kartunya, langkah 3)</div>
              {user?.role !== 'admin' && <div>Generate gagal: <b className="text-success">saldo kembali otomatis</b></div>}
            </div>
            {user?.role !== 'admin' && authToken && !psSaldoCukup && (
              <div className="mt-2 text-[11px]">
                <a href="/topup/posbot" className="text-primary hover:underline font-medium">
                  Top Up Saldo ARKX PSbot →
                </a>
              </div>
            )}
          </div>
        )}

        {/* ARKX Drghi Pricing Info — wallet Rupiah per model */}
        {provider === 'dirghi' && (
          <div className="mt-3 p-3 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-primary">
                🐲 ARKX Drghi {user?.role === 'admin' ? '(Admin — Free)' : `— ${dgMeta ? formatRp(dgMeta.price) : 'Rp1.000–3.500'}/generate`}
              </div>
              {user?.role !== 'admin' && authToken && (
                <div className="text-xs">
                  Saldo: <b className={`font-bold ${!dgSaldoKurang ? 'text-success' : 'text-destructive'}`}>
                    {dirghiWallet ? formatRp(dirghiWallet.balance) : '…'}
                  </b>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div>Model ARKX Drghi: <b className="text-foreground">Rp1.000–3.500 per generate</b> (harga tiap model tertera di kartunya, langkah 3)</div>
              {user?.role !== 'admin' && <div>Generate gagal: <b className="text-success">saldo kembali otomatis</b></div>}
            </div>
            {user?.role !== 'admin' && authToken && dgSaldoKurang && (
              <div className="mt-2 text-[11px]">
                <a href="/topup/dirghi" className="text-primary hover:underline font-medium">
                  Top Up Saldo ARKX Drghi →
                </a>
              </div>
            )}
          </div>
        )}

        {/* ARKX Studio Pricing Info — wallet Rupiah per combo model/mode/durasi/resolusi */}
        {provider === 'universeai' && (
          <div className="mt-3 p-3 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-primary">
                🪐 ARKX Studio {user?.role === 'admin' ? '(Admin — Free)' : `— ${stCombo ? `${stHargaPasti ? '' : 'mulai '}${formatRp(stCombo.price)}` : 'mulai Rp180'}/generate`}
              </div>
              {user?.role !== 'admin' && authToken && (
                <div className="text-xs">
                  Saldo: <b className={`font-bold ${!stSaldoKurang ? 'text-success' : 'text-destructive'}`}>
                    {universeAiWallet ? formatRp(universeAiWallet.balance) : '…'}
                  </b>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div>33 model AI · <b className="text-foreground">mulai Rp180 per generate</b> (harga persis tiap model/durasi/resolusi tertera di langkah 3–5, totalnya di langkah 8)</div>
              {user?.role !== 'admin' && <div>Generate gagal: <b className="text-success">saldo kembali otomatis</b></div>}
            </div>
            {user?.role !== 'admin' && authToken && stSaldoKurang && (
              <div className="mt-2 text-[11px]">
                <a href="/topup/universeai" className="text-primary hover:underline font-medium">
                  Top Up Saldo ARKX Studio →
                </a>
              </div>
            )}
          </div>
        )}

        {/* ARKX Muller Pricing Info — wallet Rupiah, harga katalog live per variant */}
        {provider === 'muller' && (
          <div className="mt-3 p-3 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-primary">
                🧩 ARKX Muller {user?.role === 'admin' ? '(Admin — Free)' : muHarga.price > 0 ? `— ${muHarga.estimate ? '±' : ''}${formatRp(muHarga.price)}/generate` : '— harga katalog live per model'}
              </div>
              {user?.role !== 'admin' && authToken && (
                <div className="text-xs">
                  Saldo: <b className={`font-bold ${!muSaldoKurang ? 'text-success' : 'text-destructive'}`}>
                    {mullerSaldo ? formatRp(mullerSaldo.balance) : '…'}
                  </b>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div>Katalog live Muller{mullerCatalog.length > 0 ? <> · <b className="text-foreground">{mullerCatalog.length} model video</b></> : ''} (harga tiap model tertera di kartunya, langkah 3; tanda ± = perkiraan, kelebihan dikembalikan otomatis)</div>
              {user?.role !== 'admin' && <div>Generate gagal: <b className="text-success">saldo kembali otomatis</b></div>}
            </div>
            {user?.role !== 'admin' && authToken && muSaldoKurang && (
              <div className="mt-2 text-[11px]">
                <a href="/topup/muller" className="text-primary hover:underline font-medium">
                  Top Up Saldo ARKX Muller →
                </a>
              </div>
            )}
          </div>
        )}
      </Section>
      )}

      {/* ── Jalur Premium: pilih model premium (ARKXVids 2.0 / Seedance 2.5 Flash) ── */}
      {isPremiumJalur && (
        <Section
          title="◆ 1 · Pilih Model Premium"
          sub="Langkah pertama di Paket Premium: ketuk modelnya dulu, baru lanjut berurutan ke mode (2), ukuran & durasi (3), lampiran (4), prompt (5), lalu periksa biaya (6). Jangan lompat-lompat."
        >
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" role="group" aria-label="Pilih model premium">
            {([
              { id: 'arkxvids', nama: 'ARKXVids 2.0', ket: '5 mode · 0,5 Premium Credit (Rp500)/generate', ikon: '🎬' },
              { id: 'seedance', nama: 'Seedance 2.5 Flash', ket: 't2v/i2v/r2v · 4–25 dtk · 480p/720p · audio · 2 Premium Credit (Rp2.000)/generate', ikon: '⚡' },
              { id: 'beta', nama: 'Premium Beta', ket: '54 model Beta · semua mode · 1 Premium Credit (Rp1.000)/generate', ikon: '🧪' },
            ] as const).filter((m) => m.id !== 'seedance' || sd25PremiumTersedia).map((m) => {
              const aktif = premiumModel === m.id
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => pilihModelPremium(m.id)}
                  aria-pressed={aktif}
                  className={`flex min-h-[72px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                    aktif ? 'border-amber-400 bg-amber-400/10 shadow-sm' : 'border-border bg-card/30 hover:border-amber-400/50 hover:bg-card/60'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-bold">
                    <span aria-hidden="true" className="text-xl leading-none">{m.ikon}</span>
                    {m.nama}
                    {aktif && (
                      <span className="ml-auto grid h-5 w-5 place-items-center rounded-full bg-amber-400 text-black">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </span>
                  <span className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{m.ket}</span>
                </button>
              )
            })}
          </div>
        </Section>
      )}

      {isPremiumJalur && (
        <div className="-mt-2 mb-4 flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-amber-400/50 bg-amber-400/15 px-2 py-0.5 text-[11px] font-bold tracking-wide text-amber-600 dark:text-amber-300">PAKET PREMIUM</span>
          <span className="rounded-full border border-border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
            💎 Premium Credit: <b className="text-foreground">{user?.role === 'admin' ? 'admin — tanpa potongan saldo' : premiumCreditStatusLabel(nbWallet)}</b> · saldo Rupiah {formatRp(nvSaldoRupiah)}{nvPaketAktif ? ` · ♾️ ${nexavidsPackageStatusLabel(nbWallet)}` : ' · Unlimited Premium NexaVids 2.0 Rp15.000/hari di Top Up jalur Premium'}
          </span>
          <button
            type="button"
            onClick={() => pilihJalur('biasa')}
            className="ml-auto min-h-[44px] rounded-xl border border-border bg-background/60 px-3 py-2 text-xs font-semibold transition hover:border-primary/40"
          >
            ← Ganti jalur / kembali ke Model Biasa
          </button>
        </div>
      )}

      {isPremiumJalur && premiumModel === 'beta' && (
        <Section
          title="◆ 2 · Pilih Model Premium Beta"
          sub="54 model Beta, tarif flat Rp1.000 (1 Premium Credit) per generate. Ketuk kartu model + modenya, lalu atur ukuran & durasi, lampiran, dan prompt di langkah berikutnya."
        >
          <ModelPicker
            providerName="ARKX Nxbot Premium Beta"
            selectedValue={model}
            onSelect={(value) => {
              setModel(value)
              const opt = (QUALITY_OPTIONS.nexabot[value] || [])[0]
              if (opt) setQuality(opt.value)
              pangkasLampiranBeta(value)
            }}
            models={premiumBetaModels.map((m) => ({
              value: m.value,
              label: m.label,
              cr: nexabotMemberCredit(m),
              apiModel: m.apiModel,
              priceLabel: 'Rp1.000',
            }))}
          />
        </Section>
      )}

      {/* ── Jalur Premium · Seedance 2.5 Flash (API Premium resmi).
          Ritme sama dengan ARKXVids: 2 mode → 3 ukuran & durasi →
          4 lampiran → 5 prompt (SATU kotak) → 6 ringkasan & generate.
          Grid umum di bawah disembunyikan untuk model ini supaya tidak
          ada prompt/upload/tombol generate kedua. ── */}
      {isPremiumJalur && premiumModel === 'seedance' && sd25PremiumTersedia && (
        <div id="seedance-premium" className="space-y-4">
          <Section
            title="◆ 2 · Pilih mau buat apa"
            sub="Seedance 2.5 Flash — ketuk satu kartu mode. Setelah itu atur ukuran & durasi (langkah 3), lampirkan gambar bila modenya butuh (langkah 4), tulis prompt (langkah 5), lalu periksa biaya (langkah 6)."
          >
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" role="group" aria-label="Pilih mode Seedance 2.5 Flash">
              {([
                { mode: 't2v', ikon: '✍️', label: 'Video dari Teks', desc: 'Teks saja jadi video.', butuh: 'Tanpa lampiran' },
                { mode: 'i2v', ikon: '🧩', label: 'Foto Jadi Video', desc: 'Gambar pertama jadi adegan awal.', butuh: 'Butuh 1–10 gambar' },
                { mode: 'r2v', ikon: '🎬', label: 'Referensi Gambar', desc: 'Gambar referensi menjaga subjek/gaya.', butuh: 'Butuh 1–10 gambar' },
              ] as const).map((m) => {
                const aktif = sd25ModeUi === m.mode
                return (
                  <button
                    key={m.mode}
                    type="button"
                    onClick={() => pilihSd25Mode(m.mode)}
                    aria-pressed={aktif}
                    className={`flex min-h-[104px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                      aktif ? 'border-amber-400 bg-amber-400/10 shadow-sm' : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-amber-400/50 hover:bg-card/60'
                    }`}
                  >
                    <span className="flex items-start gap-2">
                      <span aria-hidden="true" className="text-2xl leading-none">{m.ikon}</span>
                      <span className="min-w-0 flex-1 block text-sm font-bold leading-snug">{m.label}</span>
                      {aktif && <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-amber-400 text-black"><Check className="h-3 w-3" /></span>}
                    </span>
                    <span className="mt-2 block text-[11px] leading-relaxed text-muted-foreground">{m.desc}</span>
                    <span className={`mt-auto pt-2 text-[11px] font-semibold ${aktif ? 'text-foreground' : 'text-muted-foreground'}`}>{aktif ? '✓ Mode ini yang dipakai · ' : ''}{m.butuh}</span>
                  </button>
                )
              })}
            </div>
          </Section>

          <Section
            title="◆ 3 · Atur ukuran & durasi"
            sub="Pilih rasio, resolusi, dan durasi dulu sebelum lampiran dan prompt. Biaya tetap 2 Premium Credit (Rp2.000) berapa pun pilihannya."
          >
            <Label className="mb-2 block">📐 Rasio Video</Label>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Rasio Seedance 2.5 Flash">
              {['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '9:21'].map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={ratio === r}
                  onClick={() => setRatio(r)}
                  className={`min-h-[44px] rounded-xl border-2 px-3.5 py-2 text-sm font-semibold transition ${ratio === r ? 'border-amber-400 bg-amber-400/15 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-amber-400/50'}`}
                >
                  {r}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">9:16 = tegak (Reels/TikTok) · 16:9 = lebar (YouTube) · 1:1 = kotak.</p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label className="mb-2 block">🖥️ Resolusi</Label>
                <select
                  value={sd25PremiumRes}
                  onChange={(e) => pilihSd25Kualitas(Number(currentQuality?.duration || sd25PremiumDurations[0] || 10), e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-border bg-card/40 px-3 text-sm"
                >
                  {sd25PremiumResolutions.map((r) => (
                    <option key={r} value={r}>{r}p{r === '720' ? ' (maks 12 dtk)' : ' (sampai 25 dtk)'}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="mb-2 block">⏱️ Durasi</Label>
                <select
                  value={String(currentQuality?.duration || '')}
                  onChange={(e) => pilihSd25Kualitas(Number(e.target.value), sd25PremiumRes)}
                  className="min-h-[44px] w-full rounded-xl border border-border bg-card/40 px-3 text-sm"
                >
                  {sd25PremiumDurations.map((d) => (
                    <option key={d} value={d}>{d} detik</option>
                  ))}
                </select>
              </div>
            </div>

            <label className="mt-4 flex min-h-[44px] items-center gap-2 text-sm">
              <input type="checkbox" checked={sd25Audio} onChange={(e) => setSd25Audio(e.target.checked)} className="h-4 w-4 accent-amber-400" />
              Audio hasil (suara) diaktifkan <span className="text-[11px] text-muted-foreground">— biarkan mati bila render gagal berulang</span>
            </label>
          </Section>

          <Section
            title="◆ 4 · Lampirkan gambar"
            sub={sd25ModeUi === 't2v'
              ? 'Mode Video dari Teks tidak perlu lampiran — langsung tulis prompt di langkah 5.'
              : `Mode ini butuh 1–10 gambar. Sekarang terpasang ${sd25ImageCount}/10 gambar.`}
          >
            {sd25ModeUi === 't2v' ? (
              <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-4 py-6 text-center">
                <div className="text-3xl">✍️</div>
                <div className="mt-1 text-sm text-muted-foreground">Video dari Teks — tanpa lampiran, cukup tulis prompt di langkah 5.</div>
              </div>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">GAMBAR {sd25ImageCount}/10</span>
                  <span className="text-[11px] text-muted-foreground">JPG/PNG/WEBP · sebut di prompt sebagai @Image1, @Image2, dst.</span>
                </div>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => { handleNbImagesChange(e.target.files); e.currentTarget.value = '' }}
                  className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-amber-400/20 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-foreground"
                />
                {refUrls.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {refFiles.map((f, i) => (
                      <div key={`${f.name}-${i}`} className="relative">
                        <img src={refUrls[i]} alt={f.name} className="h-16 w-16 rounded-lg object-cover border border-border" />
                        <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">@Image{i + 1}</span>
                        <button
                          type="button"
                          onClick={() => removeNbImage(i)}
                          className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-black/80 text-white"
                          title={`Hapus ${f.name}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </Section>

          <Section
            title="◆ 5 · Tulis prompt"
            sub="Satu kotak prompt saja untuk Seedance — inilah yang dikirim saat Generate. Jelaskan video yang kamu mau; untuk mode gambar, jelaskan gerakannya dan sebut @Image1, @Image2 sesuai nomor gambar."
          >
            <div className="flex items-center justify-between gap-2">
              <Label>Deskripsi video yang kamu mau</Label>
              <span className="text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                {prompt.length.toLocaleString('id-ID')}/2.500
              </span>
            </div>
            <textarea
              value={prompt}
              maxLength={2500}
              onChange={(e) => setPrompt(e.target.value)}
              className="mt-2 h-32 w-full resize-none rounded-xl border border-border bg-card/40 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400/50"
              placeholder="Contoh: perempuan tersenyum sambil berjalan di pantai saat matahari terbenam, kamera bergerak pelan mendekat, suasana hangat..."
            />
          </Section>

          <Section
            title="◆ 6 · Periksa ringkasan & buat"
            sub="Cek sekali lagi, lalu Generate. Kalau generate gagal, potongannya kembali otomatis."
          >
            <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-3.5 py-3 text-sm leading-relaxed" aria-live="polite">
              <span className="text-muted-foreground">
                Kamu memakai: <b className="text-foreground">◆ Seedance 2.5 Flash Premium</b>
                {' '}· {sd25ModeUi === 't2v' ? 'Video dari Teks' : sd25ModeUi === 'i2v' ? 'Foto Jadi Video' : 'Referensi Gambar'}
                {' '}· rasio {ratio} · {sd25PremiumRes}p · {currentQuality?.duration || '?'} detik
                {' '}· audio {sd25Audio ? 'aktif' : 'nonaktif'}
                {sd25ModeUi !== 't2v' ? ` · ${sd25ImageCount} gambar` : ''}
                {' '}· Biaya <b className="text-foreground">2 Premium Credit (Rp2.000)</b>
                {' '}· Saldo Premium kamu {nvSaldoPremium.toLocaleString('id-ID')} kredit, saldo Rupiah {formatRp(nvSaldoRupiah)}
              </span>
              <div className="mt-2 border-t border-border/60 pt-2">
                <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">PROMPT</span>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">{prompt.trim() || '(belum ditulis — isi di langkah 5)'}</p>
              </div>
            </div>
            <Button
              onClick={handleGenerate}
              disabled={generating || !!sd25ValidationError}
              className="mt-4 w-full"
              size="lg"
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Rocket className="h-4 w-4 mr-2" />}
              {generating ? 'Memproses…' : '🚀 Generate Seedance 2.5 Flash · 2 Premium Credit (Rp2.000)'}
            </Button>
            {sd25ValidationError && !generating ? (
              <p className="mt-2 text-xs text-warning" role="status">⚠️ Belum bisa Generate: {sd25ValidationError}</p>
            ) : !sd25SaldoCukup && !generating ? (
              <p className="mt-2 text-xs text-warning" role="status">
                ⚠️ Saldo Premium Credit / Rupiah belum cukup untuk 2 Premium Credit (Rp2.000).{' '}
                <a href="/topup/nexabot" className="font-semibold text-primary hover:underline">Top up dulu →</a>
              </p>
            ) : null}
            {status.show && (
              <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span>{status.text}</span>
                  <span className="font-mono text-muted-foreground">{status.time}</span>
                </div>
                <div role="progressbar" aria-label="Kemajuan pembuatan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.pct} className="mt-1 h-1 overflow-hidden rounded-full bg-border">
                  <div className="h-full bg-primary transition-all" style={{ width: `${status.pct}%` }} />
                </div>
              </div>
            )}
          </Section>
        </div>
      )}

      {/* ── Jalur Premium: hanya panel ARKXVids, tanpa kontrol jalur biasa ── */}
      {isPremiumJalur && premiumModel === 'arkxvids' && (
        <Section
          id="arkxvids-premium"
          title="◆ 2 · Pilih mau buat apa"
          sub="ARKXVids 2.0 — ketuk satu kartu mode. Setelah itu atur ukuran & durasi (langkah 3), lampirkan gambar/video bila modenya butuh (langkah 4), tulis prompt (langkah 5), lalu periksa biaya (langkah 6)."
        >
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-5" role="group" aria-label="Pilih mode ARKXVids 2.0 Premium">
            {ARKXVIDS_MODES.map((m) => {
              const aktif = nvModeUi === m.mode
              const ikon = m.mode === 't2v' ? '✍️' : m.mode === 'i2v' ? '🧩' : m.mode === 'r2v' ? '🎬' : m.mode === 'extend' ? '⏩' : '🖼️'
              const butuh = m.mode === 't2v'
                ? 'Tanpa lampiran'
                : m.mode === 'i2v'
                  ? 'Butuh 1–20 gambar'
                  : m.mode === 'r2v'
                    ? 'Butuh 1–5 video referensi'
                    : m.mode === 'extend'
                      ? 'Butuh 1 video yang mau dilanjutkan'
                      : m.mode === 'img' ? 'Gambar referensi opsional (0–10)' : 'Gambar referensi opsional (0–20)'
              return (
                <button
                  key={m.mode}
                  type="button"
                  onClick={() => handleArkxvidsMode(m.mode)}
                  aria-pressed={aktif}
                  className={`flex min-h-[124px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                    aktif
                      ? 'border-amber-400 bg-amber-400/10 shadow-sm'
                      : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-amber-400/50 hover:bg-card/60'
                  }`}
                >
                  <span className="flex items-start gap-2">
                    <span aria-hidden="true" className="text-2xl leading-none">{ikon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold leading-snug">{m.labelId}</span>
                      <span className="block text-[10px] text-muted-foreground">{m.label}</span>
                    </span>
                    {aktif && (
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-amber-400 text-black" title="Mode sedang dipakai">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </span>
                  <span className="mt-2 block text-[11px] leading-relaxed text-muted-foreground">{m.desc}</span>
                  <span className={`mt-auto pt-2 text-[11px] font-semibold ${aktif ? 'text-foreground' : 'text-muted-foreground'}`}>
                    {aktif ? '✓ Mode ini yang dipakai · ' : ''}{butuh}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground" role="note">
            <b className="text-foreground">Soal biaya, biar tidak salah paham:</b> {nvPaketAktif
              ? <>paket <b className="text-foreground">Unlimited Premium NexaVids 2.0</b> kamu aktif — Generate di jalur ini <b className="text-foreground">gratis tanpa potongan</b> selama masa berlaku.</>
              : <>setiap Generate di jalur ini memotong <b className="text-foreground">0,5 Premium Credit</b> dari saldo Premium kamu — kalau saldo Premium tidak cukup, dipotong dari <b className="text-foreground">saldo Rupiah Rp500</b>. Gratis hanya oleh <b className="text-foreground">Paket Unlimited Premium NexaVids 2.0 (Rp15.000/hari)</b>, bukan Paket Unlimited/Booster biasa.</>}
            Biaya tetap sama berapa pun durasinya (4–30 detik), dan kalau generate gagal, potongannya
            <b className="text-foreground"> kembali otomatis</b>.
            {!nvSaldoCukup && (
              <>
                {' '}<b className="text-warning">Saldo kamu belum cukup untuk 1× generate.</b>{' '}
                <a href="/topup/nexabot" className="font-semibold text-primary hover:underline">
                  Top up Premium Credit / saldo ARKX Nxbot →
                </a>
              </>
            )}
          </div>
        </Section>
      )}

      {isPremiumJalur && premiumModel === 'arkxvids' && (
        <Section
          title={`◆ 3 · Atur ukuran${nvModeUi !== 'img' ? ' & durasi' : ''}`}
          sub="Pilih rasio dan durasi dulu sebelum lampiran dan prompt. Biaya tetap 0,5 Premium Credit (Rp500) berapa pun durasinya."
        >
          <div className="space-y-4">
              <div>
                <Label>Ukuran (aspek rasio)</Label>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Aspek rasio ARKXVids">
                  {ARKXVIDS_RATIOS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={ratio === r}
                      onClick={() => setRatio(r)}
                      className={`min-h-[44px] rounded-xl border-2 px-3.5 py-2 text-sm font-semibold transition ${ratio === r ? 'border-amber-400 bg-amber-400/15 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-amber-400/50'}`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  9:16 = tegak (Reels/TikTok) · 16:9 = lebar (YouTube) · 1:1 = kotak.
                </p>
              </div>
              {nvModeUi !== 'img' && (
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Label>{nvModeUi === 'extend' ? 'Durasi tambahan' : 'Durasi'}</Label>
                    <span className="rounded-full border border-amber-400/40 bg-background/60 px-2 py-0.5 text-[11px] font-semibold">
                      {nvModeUi === 'extend' ? `+${nvDuration}s` : `${nvDuration}s`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Kurangi durasi 1 detik"
                      disabled={nvDuration <= ARKXVIDS_DURATION.min}
                      onClick={() => { const d = Math.max(ARKXVIDS_DURATION.min, nvDuration - 1); setNvDuration(d); setQuality(String(d)) }}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-card/40 text-lg font-bold transition hover:border-amber-400/50 disabled:opacity-40"
                    >−</button>
                    <input
                      type="range"
                      aria-label="Durasi video dalam detik"
                      min={ARKXVIDS_DURATION.min}
                      max={nvMaxDurasi}
                      step={1}
                      value={nvDuration}
                      onChange={(e) => { const d = Number(e.target.value); setNvDuration(d); setQuality(String(d)) }}
                      className="w-full accent-primary"
                    />
                    <button
                      type="button"
                      aria-label="Tambah durasi 1 detik"
                      disabled={nvDuration >= nvMaxDurasi}
                      onClick={() => { const d = Math.min(nvMaxDurasi, nvDuration + 1); setNvDuration(d); setQuality(String(d)) }}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-card/40 text-lg font-bold transition hover:border-amber-400/50 disabled:opacity-40"
                    >+</button>
                  </div>
                  <div className="flex justify-between text-[10px] text-muted-foreground">
                    <span>{ARKXVIDS_DURATION.min} detik</span>
                    <span>Biaya tetap 0,5 Premium Credit berapa pun durasinya</span>
                    <span>{nvMaxDurasi} detik</span>
                  </div>
                </div>
              )}
          </div>
        </Section>
      )}

      {/* ── Omni Flash khusus ARKX Nxbot (jalur Biasa): ritme berurutan
          model AI → mode → ukuran/kualitas → lampirkan → prompt →
          periksa & buat. Provider lain & jalur Premium tidak memakai
          tumpukan ini. ── */}
      {isOmniNxbot && (
        <div id="omni-nxbot" className="space-y-4">
          <Section
            title="3 · Pilih Model AI"
            sub="Ketuk model yang mau dipakai. Omni Flash 1.2 adalah model utama; Omni Lama varian lama yang lebih murah."
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="group" aria-label="Pilih model AI ARKX Nxbot">
              {OMNI_NXBOT_MODELS.map((m) => {
                const active = m.id === omniModelId
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => pilihOmniModel(m.id)}
                    className={`flex min-h-[104px] flex-col rounded-2xl border-2 p-4 text-left transition-all ${
                      active
                        ? 'border-primary bg-primary/5 shadow-sm'
                        : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                    }`}
                  >
                    <span className="flex items-start gap-3">
                      <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-background/60 text-2xl">{m.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-base font-bold">{m.label}</span>
                          {m.badge && (
                            <span className="rounded-full border border-success/20 bg-success/10 px-1.5 py-0.5 text-[9px] font-semibold text-success">{m.badge}</span>
                          )}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{m.desc}</span>
                        <span className="mt-1 block text-[11px] text-muted-foreground">
                          Biaya: <b className="text-foreground">{omniCostLabel}</b> per generate
                        </span>
                      </span>
                      {active && (
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipakai">
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </span>
                    <span className={`mt-3 inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${active ? 'border-primary/30 bg-primary/10 text-foreground' : 'border-border text-muted-foreground'}`}>
                      {active ? '✓ Sedang dipakai' : 'Ketuk untuk pakai model ini'}
                    </span>
                  </button>
                )
              })}
            </div>
          </Section>

          <Section
            title="4 · Pilih mau buat apa"
            sub={`Mode ${omniModelMeta.label}. Ketuk satu kartu — lampiran di langkah 6 mengikuti mode yang dipilih di sini.`}
          >
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="group" aria-label={`Pilih mode ${omniModelMeta.label}`}>
              {OMNI_NXBOT_MODES.filter((m) => omniModelMeta.modes.includes(m.mode)).map((m) => {
                const active = m.mode === omniMode
                return (
                  <button
                    key={m.mode}
                    type="button"
                    aria-pressed={active}
                    onClick={() => pilihOmniMode(m.mode)}
                    className={`min-h-[84px] rounded-2xl border-2 p-3.5 text-left transition-all ${
                      active
                        ? 'border-primary bg-primary/5 shadow-sm'
                        : 'border-border bg-card/30 hover:border-primary/40 hover:bg-card/60'
                    }`}
                  >
                    <span className="flex items-start gap-2.5">
                      <span aria-hidden="true" className="text-2xl leading-none">{m.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-bold leading-snug">{m.labelId}</span>
                        <span className="block text-[11px] text-muted-foreground">{m.label}</span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{m.desc}</span>
                      </span>
                      {active && (
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Mode sedang dipakai">
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
            {omniModelId === 'lama' && (
              <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
                Omni Lama hanya punya 2 mode di atas. Mau Bahan Gambar, Referensi Video, atau Lanjutkan Video?
                Ganti model ke <b className="text-foreground">Omni Flash 1.2</b> di langkah 3.
              </p>
            )}
          </Section>

          <Section
            title="5 · Atur ukuran & kualitas"
            sub="Pilih bentuk video, ketajaman, dan durasinya. Biaya tetap sama berapa pun durasinya."
          >
            <div className="space-y-4">
              <div>
                <Label>Bentuk video</Label>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Orientasi video Omni Flash">
                  {[
                    { value: '16:9', label: 'Lebar 16:9 (Landscape)', hint: 'YouTube / layar lebar' },
                    { value: '9:16', label: 'Tegak 9:16 (Portrait)', hint: 'Reels / TikTok / Shorts' },
                  ].map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={ratio === o.value}
                      onClick={() => setRatio(o.value)}
                      className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${ratio === o.value ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                    >
                      <span className="block text-sm font-semibold">{o.label}</span>
                      <span className="block text-[11px] text-muted-foreground">{o.hint}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Label>Ketajaman (resolusi)</Label>
                {omniMode === 'extend' ? (
                  <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                    Hasil Lanjutkan Video selalu <b className="text-foreground">1080p</b> — tidak perlu dipilih.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Resolusi video Omni Flash">
                    {[
                      { value: '720', label: '720p', hint: 'Lebih cepat' },
                      { value: '1080', label: '1080p', hint: 'Lebih tajam, proses lebih lama' },
                    ].map((r) => (
                      <button
                        key={r.value}
                        type="button"
                        aria-pressed={omniQualityParsed.resolution === r.value}
                        onClick={() => setQuality(omniNxbotQualityValue(omniModelId, omniMode, omniQualityParsed.duration, r.value))}
                        className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${omniQualityParsed.resolution === r.value ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                      >
                        <span className="block text-sm font-semibold">{r.label}</span>
                        <span className="block text-[11px] text-muted-foreground">{r.hint}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <Label>{omniMode === 'extend' ? 'Durasi tambahan' : 'Durasi'}</Label>
                  {omniModelId === 'flash' && omniMode !== 'r2v' && (
                    <span className="rounded-full border border-primary/30 bg-background/60 px-2 py-0.5 text-[11px] font-semibold">
                      {omniQualityParsed.duration} detik
                    </span>
                  )}
                </div>
                {omniModelId === 'lama' ? (
                  <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                    Omni Lama durasinya tetap <b className="text-foreground">10 detik</b> — tidak bisa diubah.
                  </p>
                ) : omniMode === 'r2v' ? (
                  <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                    Durasi mengikuti <b className="text-foreground">video referensi</b> yang kamu lampirkan di langkah 6 — tidak perlu diatur.
                  </p>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Kurangi durasi 1 detik"
                        disabled={omniQualityParsed.duration <= OMNI_NXBOT_DURATION.min}
                        onClick={() => setQuality(omniNxbotQualityValue(omniModelId, omniMode, omniQualityParsed.duration - 1, omniQualityParsed.resolution))}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-card/40 text-lg font-bold transition hover:border-primary/50 disabled:opacity-40"
                      >−</button>
                      <input
                        type="range"
                        aria-label="Durasi video dalam detik"
                        min={OMNI_NXBOT_DURATION.min}
                        max={OMNI_NXBOT_DURATION.max}
                        step={1}
                        value={omniQualityParsed.duration}
                        onChange={(e) => setQuality(omniNxbotQualityValue(omniModelId, omniMode, Number(e.target.value), omniQualityParsed.resolution))}
                        className="w-full accent-primary"
                      />
                      <button
                        type="button"
                        aria-label="Tambah durasi 1 detik"
                        disabled={omniQualityParsed.duration >= OMNI_NXBOT_DURATION.max}
                        onClick={() => setQuality(omniNxbotQualityValue(omniModelId, omniMode, omniQualityParsed.duration + 1, omniQualityParsed.resolution))}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-card/40 text-lg font-bold transition hover:border-primary/50 disabled:opacity-40"
                      >+</button>
                    </div>
                    <div className="flex justify-between text-[10px] text-muted-foreground">
                      <span>{OMNI_NXBOT_DURATION.min} detik</span>
                      <span>Biaya tetap {omniCostLabel} berapa pun durasinya</span>
                      <span>{OMNI_NXBOT_DURATION.max} detik</span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </Section>

          <Section
            title="6 · Lampirkan"
            sub={omniMode === 't2v'
              ? 'Mode Video dari Teks tidak perlu upload — langsung tulis prompt di langkah 7.'
              : `${omniMeta.labelId} — ${omniMeta.desc}.`}
          >
            {omniMode === 't2v' ? (
              <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-4 py-6 text-center">
                <div className="text-3xl">✍️</div>
                <div className="mt-1 text-sm text-muted-foreground">Mode ini tidak perlu upload.</div>
                <div className="text-[11px] text-muted-foreground">Ganti mode di langkah 4 kalau mau pakai foto/video.</div>
              </div>
            ) : (
              <>
                <input
                  ref={omniAttachRef}
                  type="file"
                  accept={omniMeta.maxVideos > 0 && omniMeta.maxImages > 0 ? 'image/*,video/*' : omniMeta.maxVideos > 0 ? 'video/*' : 'image/*'}
                  multiple={omniMeta.attachMax > 1}
                  hidden
                  onChange={(e) => { handleOmniAttach(e.target.files); e.target.value = '' }}
                />
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                    ATTACH {refFiles.length}/{omniMeta.attachMax}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {omniMeta.maxImages > 0 ? `${omniImageFiles.length}/${omniMeta.maxImages} foto` : ''}
                    {omniMeta.maxImages > 0 && omniMeta.maxVideos > 0 ? ' · ' : ''}
                    {omniMeta.maxVideos > 0 ? `${omniVideoFiles.length}/${omniMeta.maxVideos} video` : ''}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {refFiles.map((f, i) => {
                    const isVideo = f.type.startsWith('video/')
                    const nomor = refFiles.slice(0, i + 1).filter((x) => x.type.startsWith('video/') === isVideo).length
                    return (
                      <div key={`${f.name}-${i}`} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-black/40">
                        {isVideo
                          ? <video src={refUrls[i]} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                          : <img src={refUrls[i]} alt={`Foto ${nomor}`} className="h-full w-full object-cover" />}
                        <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          {isVideo ? `Video ${nomor}` : `Foto ${nomor}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeRef(i)}
                          aria-label={`Hapus ${isVideo ? 'video' : 'foto'} ${nomor}`}
                          className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                        >×</button>
                      </div>
                    )
                  })}
                  {refFiles.length < omniMeta.attachMax && (
                    <button
                      type="button"
                      onClick={() => omniAttachRef.current?.click()}
                      aria-label={omniMeta.maxVideos > 0 && omniMeta.maxImages > 0 ? 'Tambah foto atau video' : omniMeta.maxVideos > 0 ? 'Tambah video' : 'Tambah foto'}
                      className="aspect-square rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                    >
                      <div className="text-3xl leading-none">+</div>
                      <div className="mt-1 text-[10px] text-muted-foreground">
                        {omniMode === 'r2v' ? 'Video / foto' : omniMeta.maxVideos > 0 ? 'Video' : 'Foto'}
                      </div>
                    </button>
                  )}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                  {omniMode === 'sfv' && 'Wajib tepat 1 foto — foto ini jadi gambar awal videonya. Ketuk × untuk menghapus, lalu tambah foto lain bila mau ganti.'}
                  {omniMode === 'i2v' && 'Wajib 1–5 foto bahan. Tombol + menambah foto, bukan mengganti yang sudah ada.'}
                  {omniMode === 'r2v' && 'Wajib 1 video referensi maks 10 detik (lebih panjang dipotong otomatis; gerakannya ditiru) + boleh tambah 1 foto pendamping. Total maks 2 lampiran.'}
                  {omniMode === 'extend' && 'Wajib tepat 1 video sumber yang mau dilanjutkan. Hasilnya selalu 1080p. Bisa juga mulai dari tombol "Lanjutkan Video (Extend)" di kartu hasil di galeri bawah.'}
                  {' '}Foto/video dikompresi otomatis agar muat dikirim (video maks ±6 MB setelah kompresi).
                </p>
              </>
            )}
          </Section>

          <Section
            title="7 · Tulis perintah (prompt)"
            sub={omniMeta.promptOptional
              ? 'Prompt kelanjutan boleh dikosongkan — AI melanjutkan videonya sendiri. Isi bila mau mengarahkan kelanjutannya.'
              : 'Tulis deskripsi video yang kamu mau, sesederhana mungkin.'}
          >
            <Label>
              {omniMeta.promptOptional ? 'Prompt kelanjutan (boleh dikosongkan)' : 'Deskripsi video yang kamu mau'}
            </Label>
            <Textarea
              rows={6}
              className="min-h-[160px] resize-y text-[15px] leading-relaxed"
              placeholder={omniMeta.promptPlaceholder}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Section>

          <Section
            title="8 · Periksa & buat video"
            sub="Cek ringkasannya dulu. Kalau sudah benar, klik Buat Video."
          >
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-sm" aria-live="polite">
              <span className="text-muted-foreground">
                Kamu memakai: <b className="text-foreground">ARKX Nxbot · {omniModelMeta.label}</b>
                {' '}· {omniMeta.labelId} ({omniMeta.label})
                {' '}· {ratio === '9:16' ? 'Tegak 9:16 (Portrait)' : 'Lebar 16:9 (Landscape)'}
                {' '}· {omniMode === 'extend' ? '1080p' : `${omniQualityParsed.resolution}p`}
                {' '}· {omniModelId === 'lama' ? 'durasi tetap 10 detik' : omniMode === 'r2v' ? 'durasi mengikuti video referensi maks 10 detik' : `durasi ${omniMode === 'extend' ? '+' : ''}${omniQualityParsed.duration} detik`}
                {' '}· lampiran {refFiles.length}
                {' '}· Biaya <b className="text-foreground">{omniCostLabel}</b>
                {omniCostKind === 'saldo' && (
                  <>{' '}· Saldo kamu {formatRp(nbWallet?.balance ?? 0)}</>
                )}
                {omniCostKind === 'unlimited' && nbWallet?.unlimited?.active && (
                  <>{' '}· sisa paket {nexabotRemainingLabel(nbWallet.unlimited)}</>
                )}
                {!omniSaldoCukup && (
                  <>
                    {' '}· <b className="text-warning">saldo belum cukup</b>{' '}
                    <a href="/topup/nexabot" className="font-semibold text-primary hover:underline">Top up saldo ARKX Nxbot →</a>
                  </>
                )}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={() => setShowPreview(true)}
                disabled={generating || !!omniValidationError || !omniSaldoCukup}
                className="w-full sm:w-auto"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sedang membuat…
                  </>
                ) : (
                  <>
                    <Rocket className="h-4 w-4" />
                    Buat Video · {omniCostLabel}
                  </>
                )}
              </Button>
              {omniValidationError && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Belum bisa dibuat: {omniValidationError}</span>
              ) : !omniSaldoCukup && !generating ? (
                <span className="text-xs text-warning" role="status">
                  ⚠️ Saldo ARKX Nxbot belum cukup ({formatRp(nbWallet?.balance ?? 0)}, butuh {formatRp(omniHargaRp)}).{' '}
                  <a href="/topup/nexabot" className="font-semibold text-primary hover:underline">Top up dulu →</a>
                </span>
              ) : null}
            </div>

            {status.show && (
              <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span>{status.text}</span>
                  <span className="font-mono text-muted-foreground">{status.time}</span>
                </div>
                <div role="progressbar" aria-label="Kemajuan pembuatan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.pct} className="h-1 overflow-hidden rounded-full bg-border">
                  <div className="h-full bg-primary transition-all" style={{ width: `${status.pct}%` }} />
                </div>
                {!generating && status.pct === 100 && results.length > 0 && (
                  <Button size="sm" className="mt-3 w-full" onClick={handleGenerate}>
                    <Rocket className="h-4 w-4" /> Generate Lagi
                  </Button>
                )}
              </div>
            )}
          </Section>

          {showPreview && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm" onClick={() => setShowPreview(false)}>
              <div className="w-[min(480px,92%)] rounded-2xl border border-border bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold">Konfirmasi Generate</h3>
                  <button onClick={() => setShowPreview(false)} className="rounded-lg p-1 transition hover:bg-muted">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-3 text-sm">
                  <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3">
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Layanan</span>
                      <span className="font-medium">ARKX Nxbot</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Model AI</span>
                      <span className="font-medium">{omniModelMeta.label}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Mode</span>
                      <span className="font-medium">{omniMeta.labelId} ({omniMeta.label})</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Bentuk</span>
                      <span className="font-medium">{ratio === '9:16' ? 'Tegak 9:16 (Portrait)' : 'Lebar 16:9 (Landscape)'}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Durasi</span>
                      <span className="font-medium">
                        {omniModelId === 'lama'
                          ? 'Tetap 10 detik'
                          : omniMode === 'r2v'
                            ? 'Mengikuti video referensi'
                            : `${omniMode === 'extend' ? '+' : ''}${omniQualityParsed.duration} detik`}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Lampiran</span>
                      <span className="font-medium">{refFiles.length} file</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Biaya</span>
                      <span className="font-medium text-primary">{omniCostLabel}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <div className="mb-1 text-xs text-muted-foreground">Prompt</div>
                    <div className="max-h-24 overflow-y-auto break-words text-sm">
                      {prompt.trim() || '(tanpa prompt — AI melanjutkan video sendiri)'}
                    </div>
                  </div>
                </div>
                <div className="mt-5 flex gap-3">
                  <Button variant="outline" className="flex-1" onClick={() => setShowPreview(false)}>
                    Batal
                  </Button>
                  <Button className="flex-1" onClick={() => { setShowPreview(false); handleGenerate() }}>
                    <Rocket className="h-4 w-4" /> Generate Sekarang
                  </Button>
                </div>
              </div>
            </div>
          )}

          {compressDialog && (
            <div role="dialog" aria-modal="true" aria-live="polite" className="fixed inset-0 z-[80] flex items-center justify-center bg-background/70 px-4 backdrop-blur-sm">
              <div className="w-[min(360px,90%)] rounded-2xl border border-primary/40 bg-card/95 p-5 shadow-2xl shadow-primary/20">
                <div className="flex items-center gap-3">
                  <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
                  <div className="font-display text-sm text-foreground">Mengompres file.</div>
                </div>
                <div className="mt-3 break-words text-xs text-muted-foreground">{compressDialog.msg}</div>
                <div role="progressbar" aria-label="Kemajuan mengompres file" aria-valuemin={0} aria-valuemax={100} aria-valuenow={typeof compressDialog.pct === 'number' ? Math.max(0, Math.min(100, compressDialog.pct)) : undefined} className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className={`h-full bg-primary transition-all ${typeof compressDialog.pct === 'number' ? '' : 'animate-pulse'}`}
                    style={{ width: typeof compressDialog.pct === 'number' ? `${Math.max(0, Math.min(100, compressDialog.pct))}%` : '100%' }}
                  />
                </div>
                <div className="mt-3 text-center text-[10px] uppercase tracking-widest text-muted-foreground">Mohon tunggu sampai proses selesai</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── ARKX SV labs (jalur Biasa): ritme berurutan model AI →
          kebutuhan model → ukuran/durasi → lampirkan → prompt →
          periksa & buat. Provider lain, Nxbot, dan jalur Premium
          tidak memakai tumpukan ini. ── */}
      {isSvLabs && svMeta && (
        <div id="svlabs-ux" className="space-y-4">
          <Section
            title="3 · Pilih Model AI"
            sub="Ketuk satu kartu model. Kelompoknya disusun dari yang paling sederhana; biaya token tiap model tertera di kartunya dan tetap sama berapa pun durasinya."
          >
            <div className="mb-3">
              <Label>Cari model</Label>
              <input
                type="search"
                value={svSearch}
                onChange={(e) => setSvSearch(e.target.value)}
                placeholder="Ketik nama model, mis. Kling, Seedance, Wan, audio, panjang..."
                aria-label="Cari model ARKX SV labs"
                className="min-h-[48px] w-full rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm outline-none transition focus:border-primary/60"
              />
            </div>
            {SVLABS_GROUPS.map((group) => {
              const q = svSearch.trim().toLowerCase()
              const groupModels = svlabsModelsInGroup(group.id).filter((m) => {
                if (!q) return true
                const hay = `${m.label} ${m.pembeda} ${group.label} ${svlabsInputBadges(m).join(' ')} ${m.tokens} token`.toLowerCase()
                return q.split(/\s+/).every((w) => hay.includes(w))
              })
              if (groupModels.length === 0) return null
              return (
                <div key={group.id} className="mb-4 last:mb-0">
                  <div className="text-sm font-bold">{group.label}</div>
                  <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">{group.desc}</p>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3" role="group" aria-label={group.label}>
                    {groupModels.map((m) => {
                      const active = m.value === model
                      const tokensTampil = active ? svMeta.tokens : m.tokens
                      const durasiTampil = m.durations.length > 0
                        ? m.durations.length === 1
                          ? `${m.durations[0]} detik`
                          : `${Math.min(...m.durations)}–${Math.max(...m.durations)} detik`
                        : ''
                      return (
                        <button
                          key={m.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => pilihSvModel(m.value)}
                          className={`flex min-h-[118px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                            active
                              ? 'border-primary bg-primary/5 shadow-sm'
                              : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                          }`}
                        >
                          <span className="flex items-start gap-2">
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[15px] font-bold leading-snug">{m.label}</span>
                                {m.badge && (
                                  <span className="rounded-full border border-success/20 bg-success/10 px-1.5 py-0.5 text-[9px] font-semibold text-success">{m.badge}</span>
                                )}
                              </span>
                              <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{m.pembeda}</span>
                            </span>
                            {active && (
                              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipakai">
                                <Check className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </span>
                          <span className="mt-2 flex flex-wrap gap-1">
                            {svlabsInputBadges(m).map((b) => (
                              <span key={b} className="rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">{b}</span>
                            ))}
                            {durasiTampil && (
                              <span className="rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">⏱️ {durasiTampil}</span>
                            )}
                          </span>
                          <span className={`mt-auto pt-2 text-[12px] font-semibold ${active ? 'text-foreground' : 'text-muted-foreground'}`}>
                            {active ? '✓ Sedang dipakai · ' : ''}Biaya {tokensTampil} token per generate
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
            {svSearch.trim() && SVLABS_GROUPS.every((g) => svlabsModelsInGroup(g.id).every((m) => {
              const q = svSearch.trim().toLowerCase()
              const hay = `${m.label} ${m.pembeda} ${g.label} ${svlabsInputBadges(m).join(' ')} ${m.tokens} token`.toLowerCase()
              return !q.split(/\s+/).every((w) => hay.includes(w))
            })) && (
              <p className="rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center text-sm text-muted-foreground">
                Tidak ada model yang cocok dengan “{svSearch}”. Hapus kata pencariannya untuk melihat semua 16 model.
              </p>
            )}
          </Section>

          <Section
            title="4 · Kebutuhan model ini"
            sub={`Cara pakai ${svMeta.label} — siapkan ini dulu, baru lampirkan di langkah 6.`}
          >
            <div className="flex flex-wrap gap-1.5">
              {svlabsInputBadges(svMeta).map((b) => (
                <span key={b} className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium">{b}</span>
              ))}
              <span className="rounded-full border border-border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                Biaya {svMeta.tokens} token per generate
              </span>
            </div>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
              {svlabsCaraPakai(svMeta).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Section>

          <Section
            title="5 · Atur ukuran & durasi"
            sub="Hanya pilihan yang benar-benar didukung model ini yang ditampilkan. Biaya token tetap sama berapa pun durasinya."
          >
            <div className="space-y-4">
              <div>
                <Label>Bentuk video</Label>
                {svMeta.aspects.length === 0 ? (
                  <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                    Ukuran mengikuti <b className="text-foreground">foto yang kamu upload</b> — model ini tidak punya pilihan rasio.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2" role="group" aria-label={`Rasio video ${svMeta.label}`}>
                    {svMeta.aspects.map((r) => (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={ratio === r}
                        onClick={() => setRatio(r)}
                        className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${ratio === r ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                      >
                        <span className="block text-sm font-semibold">{svlabsRatioLabel(r)}</span>
                        <span className="block text-[11px] text-muted-foreground">{svlabsRatioHint(r)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <Label>Durasi video</Label>
                {qualityOptions.length <= 1 ? (
                  <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                    Durasi model ini tetap <b className="text-foreground">{svDurasiLabel}</b> — tidak bisa diubah.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2" role="group" aria-label={`Durasi video ${svMeta.label}`}>
                    {qualityOptions.map((q) => (
                      <button
                        key={q.value}
                        type="button"
                        aria-pressed={quality === q.value}
                        onClick={() => setQuality(q.value)}
                        className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${quality === q.value ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                      >
                        <span className="block text-sm font-semibold">{q.duration} detik</span>
                        <span className="block text-[11px] text-muted-foreground">Biaya tetap {svMeta.tokens} token</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Section>

          <Section
            title="6 · Lampirkan"
            sub={`${svMeta.label}: foto ${svMeta.minImages}–${svMeta.maxImages} wajib${svMeta.maxVideos > 0 ? ` · video referensi opsional maks ${svMeta.maxVideos}` : ''}${svMeta.audio ? ' · audio referensi opsional maks 1' : ''}. Tombol Tambah benar-benar menambah, bukan mengganti.`}
          >
            <input ref={inputRef} type="file" accept="image/*" multiple={svMeta.maxImages > 1} hidden onChange={(e) => { handleSvAttach('image', e.target.files); e.target.value = '' }} />
            <input ref={videoRefInputRef} type="file" accept="video/*" multiple={svMeta.maxVideos > 1} hidden onChange={(e) => { handleSvAttach('video', e.target.files); e.target.value = '' }} />
            <input ref={seaviAudioInputRef} type="file" accept="audio/*" hidden onChange={(e) => { handleSvAttach('audio', e.target.files); e.target.value = '' }} />
            <div className="space-y-4">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                    📷 FOTO {svCounts.images}/{svMeta.maxImages}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {svMeta.maxImages === 1 ? 'Wajib tepat 1 foto' : `Wajib ${svMeta.minImages}–${svMeta.maxImages} foto`} · JPG / PNG / WEBP
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {svImageFiles.map((f, n) => {
                    const i = refFiles.indexOf(f)
                    return (
                      <div key={`${f.name}-${i}`} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-black/40">
                        <img src={refUrls[i]} alt={`Foto ${n + 1}`} className="h-full w-full object-cover" />
                        <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">Foto {n + 1}</span>
                        <button
                          type="button"
                          onClick={() => removeRef(i)}
                          aria-label={`Hapus foto ${n + 1}`}
                          className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                        >×</button>
                      </div>
                    )
                  })}
                  {svCounts.images < svMeta.maxImages && (
                    <button
                      type="button"
                      onClick={() => inputRef.current?.click()}
                      aria-label="Tambah foto"
                      className="aspect-square rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                    >
                      <div className="text-3xl leading-none">+</div>
                      <div className="mt-1 text-[10px] text-muted-foreground">Tambah foto</div>
                    </button>
                  )}
                </div>
              </div>

              {svMeta.maxVideos > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                      🎬 VIDEO REFERENSI {svCounts.videos}/{svMeta.maxVideos}
                    </span>
                    <span className="text-[11px] text-muted-foreground">Opsional · MP4 / WEBM / MOV</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {svVideoFiles.map((f, n) => {
                      const i = refFiles.indexOf(f)
                      return (
                        <div key={`${f.name}-${i}`} className="relative aspect-video overflow-hidden rounded-xl border border-border bg-black/40">
                          <video src={refUrls[i]} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                          <span className="absolute bottom-1 left-1 max-w-[80%] truncate rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            Video {n + 1} · {f.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeRef(i)}
                            aria-label={`Hapus video referensi ${n + 1}`}
                            className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                          >×</button>
                        </div>
                      )
                    })}
                    {svCounts.videos < svMeta.maxVideos && (
                      <button
                        type="button"
                        onClick={() => videoRefInputRef.current?.click()}
                        aria-label="Tambah video referensi"
                        className="aspect-video rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                      >
                        <div className="text-3xl leading-none">+</div>
                        <div className="mt-1 text-[10px] text-muted-foreground">Tambah video (opsional)</div>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {svMeta.audio && (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                      🎵 AUDIO REFERENSI {svCounts.audios}/1
                    </span>
                    <span className="text-[11px] text-muted-foreground">Opsional · MP3 / WAV / M4A</span>
                  </div>
                  {svAudioFiles.length > 0 ? (
                    <div className="flex items-center gap-2 rounded-2xl border border-border bg-card/40 p-3">
                      <audio src={refUrls[refFiles.indexOf(svAudioFiles[0])]} controls className="h-9 w-full" />
                      <span className="max-w-[140px] truncate text-[11px] text-muted-foreground">{svAudioFiles[0].name}</span>
                      <button
                        type="button"
                        onClick={() => removeRef(refFiles.indexOf(svAudioFiles[0]))}
                        aria-label="Hapus audio referensi"
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80"
                      >×</button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => seaviAudioInputRef.current?.click()}
                      aria-label="Tambah audio referensi"
                      className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-primary/50 bg-primary/5 px-4 py-3 text-left transition hover:border-primary/70"
                    >
                      <span className="text-2xl">🎵</span>
                      <span>
                        <span className="block text-sm">Tambah audio referensi (opsional)</span>
                        <span className="block text-[11px] text-muted-foreground">Jadi panduan suara/musik video</span>
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </Section>

          <Section
            title="7 · Tulis perintah (prompt)"
            sub={svMeta.promptOptional
              ? 'Prompt boleh dikosongkan untuk model ini — isi bila mau mengarahkan hasil videonya.'
              : 'Tulis deskripsi video yang kamu mau, sesederhana mungkin.'}
          >
            <div className="flex items-center justify-between gap-2">
              <Label>{svMeta.promptOptional ? 'Deskripsi video (boleh dikosongkan)' : 'Deskripsi video yang kamu mau'}</Label>
              {svMeta.promptMax > 0 && (
                <span className="text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                  {prompt.length.toLocaleString('id-ID')}/{svMeta.promptMax.toLocaleString('id-ID')}
                </span>
              )}
            </div>
            <Textarea
              rows={6}
              className="min-h-[160px] resize-y text-[15px] leading-relaxed"
              placeholder={svMeta.promptPlaceholder}
              value={prompt}
              maxLength={svMeta.promptMax > 0 ? svMeta.promptMax : undefined}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Section>

          <Section
            title="8 · Periksa & buat video"
            sub="Cek ringkasannya dulu. Kalau sudah benar, klik Buat Video."
          >
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-sm" aria-live="polite">
              <span className="text-muted-foreground">
                Kamu memakai: <b className="text-foreground">ARKX SV labs · {svMeta.label}</b>
                {' '}· durasi {svDurasiLabel}
                {' '}· {svMeta.aspects.length > 0 ? svlabsRatioLabel(ratio) : 'ukuran mengikuti foto'}
                {' '}· lampiran {svCounts.images} foto
                {svMeta.maxVideos > 0 ? `, ${svCounts.videos} video` : ''}
                {svMeta.audio ? `, ${svCounts.audios} audio` : ''}
                {' '}· Biaya <b className="text-foreground">{svMeta.tokens} token</b>
                {user?.role === 'admin'
                  ? <> · <b className="text-success">Admin — gratis</b></>
                  : authToken
                    ? <>{' '}· Token kamu {seaviTokens ?? '…'} token{typeof seaviTokens === 'number' ? `, sisa setelah generate ${Math.max(0, seaviTokens - svMeta.tokens)} token` : ''}</>
                    : <> · memakai API key sendiri</>}
                {!svTokenCukup && (
                  <>
                    {' '}· <b className="text-warning">token belum cukup</b>{' '}
                    <a href="/topup/seavi" className="font-semibold text-primary hover:underline">Top up token (Rp 3.400 = 2 token) →</a>
                  </>
                )}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={() => setShowPreview(true)}
                disabled={generating || !!svValidationError || !svTokenCukup}
                className="w-full sm:w-auto"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sedang membuat…
                  </>
                ) : (
                  <>
                    <Rocket className="h-4 w-4" />
                    Buat Video · {svMeta.tokens} token
                  </>
                )}
              </Button>
              {svValidationError && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Belum bisa dibuat: {svValidationError}</span>
              ) : !svTokenCukup && !generating ? (
                <span className="text-xs text-warning" role="status">
                  ⚠️ Token ARKX SV labs belum cukup ({seaviTokens ?? 0} token, butuh {svMeta.tokens} token).{' '}
                  <a href="/topup/seavi" className="font-semibold text-primary hover:underline">Top up dulu →</a>
                </span>
              ) : null}
            </div>

            {status.show && (
              <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span>{status.text}</span>
                  <span className="font-mono text-muted-foreground">{status.time}</span>
                </div>
                <div role="progressbar" aria-label="Kemajuan pembuatan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.pct} className="h-1 overflow-hidden rounded-full bg-border">
                  <div className="h-full bg-primary transition-all" style={{ width: `${status.pct}%` }} />
                </div>
                {!generating && status.pct === 100 && results.length > 0 && (
                  <Button size="sm" className="mt-3 w-full" onClick={handleGenerate}>
                    <Rocket className="h-4 w-4" /> Generate Lagi
                  </Button>
                )}
              </div>
            )}
          </Section>

          {showPreview && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm" onClick={() => setShowPreview(false)}>
              <div className="w-[min(480px,92%)] rounded-2xl border border-border bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold">Konfirmasi Generate</h3>
                  <button onClick={() => setShowPreview(false)} className="rounded-lg p-1 transition hover:bg-muted">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-3 text-sm">
                  <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3">
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Layanan</span>
                      <span className="font-medium">ARKX SV labs</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Model AI</span>
                      <span className="font-medium">{svMeta.label}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Bentuk</span>
                      <span className="font-medium">{svMeta.aspects.length > 0 ? svlabsRatioLabel(ratio) : 'Mengikuti foto'}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Durasi</span>
                      <span className="font-medium">{svDurasiLabel}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Lampiran</span>
                      <span className="font-medium">
                        {svCounts.images} foto{svMeta.maxVideos > 0 ? `, ${svCounts.videos} video` : ''}{svMeta.audio ? `, ${svCounts.audios} audio` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Biaya</span>
                      <span className="font-medium text-primary">{user?.role === 'admin' ? 'Admin — gratis' : `${svMeta.tokens} token`}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <div className="mb-1 text-xs text-muted-foreground">Prompt</div>
                    <div className="max-h-24 overflow-y-auto break-words text-sm">
                      {prompt.trim() || '(tanpa prompt)'}
                    </div>
                  </div>
                </div>
                <div className="mt-5 flex gap-3">
                  <Button variant="outline" className="flex-1" onClick={() => setShowPreview(false)}>
                    Batal
                  </Button>
                  <Button className="flex-1" onClick={() => { setShowPreview(false); handleGenerate() }}>
                    <Rocket className="h-4 w-4" /> Generate Sekarang
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {isPsbot && psMeta && psLimits && (
        <div id="psbot-ux" className="space-y-4">
          <Section
            title="3 · Pilih Model AI"
            sub="Ketuk satu kartu model. Kelompoknya disusun dari cara pakainya; harga Rupiah tiap model tertera di kartunya dan tetap sama untuk model itu."
          >
            <div className="mb-3">
              <Label>Cari model</Label>
              <input
                type="search"
                value={psSearch}
                onChange={(e) => setPsSearch(e.target.value)}
                placeholder="Ketik nama model, mis. Grok, Seedance, Wan, Kling, Omni, referensi..."
                aria-label="Cari model ARKX PSbot"
                className="min-h-[48px] w-full rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm outline-none transition focus:border-primary/60"
              />
            </div>
            {PSBOT_GROUPS.map((group) => {
              const q = psSearch.trim().toLowerCase()
              const groupModels = psbotModelsInGroup(group.id).filter((m) => {
                if (!q) return true
                const hay = `${m.label} ${m.pembeda} ${group.label} ${psbotInputBadges(m).join(' ')} ${formatRp(m.price)} ${m.duration} detik`.toLowerCase()
                return q.split(/\s+/).every((w) => hay.includes(w))
              })
              if (groupModels.length === 0) return null
              return (
                <div key={group.id} className="mb-4 last:mb-0">
                  <div className="text-sm font-bold">{group.label}</div>
                  <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">{group.desc}</p>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3" role="group" aria-label={group.label}>
                    {groupModels.map((m) => {
                      const active = m.value === model
                      const hargaTampil = active ? psMeta.price : m.price
                      return (
                        <button
                          key={m.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => pilihPsModel(m.value)}
                          className={`flex min-h-[118px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                            active
                              ? 'border-primary bg-primary/5 shadow-sm'
                              : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                          }`}
                        >
                          <span className="flex items-start gap-2">
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[15px] font-bold leading-snug">{m.label}</span>
                                {m.badge && (
                                  <span className="rounded-full border border-success/20 bg-success/10 px-1.5 py-0.5 text-[9px] font-semibold text-success">{m.badge}</span>
                                )}
                              </span>
                              <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{m.pembeda}</span>
                            </span>
                            {active && (
                              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipakai">
                                <Check className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </span>
                          <span className="mt-2 flex flex-wrap gap-1">
                            {psbotInputBadges(m).map((b) => (
                              <span key={b} className="rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">{b}</span>
                            ))}
                            <span className="rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">⏱️ {m.duration} detik{m.resolution ? ` · ${m.resolution}` : ''}</span>
                          </span>
                          <span className={`mt-auto pt-2 text-[12px] font-semibold ${active ? 'text-foreground' : 'text-muted-foreground'}`}>
                            {active ? '✓ Sedang dipakai · ' : ''}Biaya {formatRp(hargaTampil)} per generate
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
            {psSearch.trim() && PSBOT_GROUPS.every((g) => psbotModelsInGroup(g.id).every((m) => {
              const q = psSearch.trim().toLowerCase()
              const hay = `${m.label} ${m.pembeda} ${g.label} ${psbotInputBadges(m).join(' ')} ${formatRp(m.price)} ${m.duration} detik`.toLowerCase()
              return !q.split(/\s+/).every((w) => hay.includes(w))
            })) && (
              <p className="rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center text-sm text-muted-foreground">
                Tidak ada model yang cocok dengan “{psSearch}”. Hapus kata pencariannya untuk melihat semua 29 model.
              </p>
            )}
          </Section>

          <Section
            title="4 · Kebutuhan model ini"
            sub={`Cara pakai ${psMeta.label} — siapkan ini dulu, baru lampirkan di langkah 6.`}
          >
            <div className="flex flex-wrap gap-1.5">
              {psbotInputBadges(psMeta).map((b) => (
                <span key={b} className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium">{b}</span>
              ))}
              <span className="rounded-full border border-border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                Biaya {formatRp(psMeta.price)} per generate
              </span>
            </div>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
              {psbotCaraPakai(psMeta, psMode).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {psMeta.modes.length > 1 && (
              <div className="mt-4">
                <Label>Pilih cara pakai model ini</Label>
                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label={`Cara pakai ${psMeta.label}`}>
                  {psMeta.modes.map((mode) => {
                    const mm = PSBOT_MODE_META[mode]
                    const aktif = mode === psMode
                    const lim = psbotModeLimits(psMeta, mode)
                    const butuh = mode === 't2v'
                      ? 'Tanpa lampiran'
                      : lim.video === 'required'
                        ? `1 video + ${lim.minImages === 0 ? `0–${lim.maxImages}` : lim.maxImages === 1 ? '1' : `${lim.minImages}–${lim.maxImages}`} foto`
                        : lim.maxImages === 1
                          ? 'Tepat 1 foto'
                          : `${lim.minImages}–${lim.maxImages} foto`
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={aktif}
                        onClick={() => pilihPsMode(mode)}
                        className={`flex min-h-[104px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                          aktif
                            ? 'border-primary bg-primary/5 shadow-sm'
                            : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                        }`}
                      >
                        <span className="flex items-start gap-2">
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-bold leading-snug">{mm?.labelId ?? mode}</span>
                            <span className="block text-[10px] text-muted-foreground">{mm?.labelEn}</span>
                          </span>
                          {aktif && (
                            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Cara pakai sedang dipakai">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </span>
                        <span className="mt-2 block text-[11px] leading-relaxed text-muted-foreground">{mm?.desc}</span>
                        <span className={`mt-auto pt-2 text-[11px] font-semibold ${aktif ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {aktif ? '✓ Cara ini yang dipakai · ' : ''}{butuh}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </Section>

          <Section
            title="5 · Atur ukuran & durasi"
            sub="Hanya pilihan yang benar-benar didukung model ini yang ditampilkan. Durasi dan harga model ini tetap."
          >
            <div className="space-y-4">
              <div>
                <Label>Bentuk video</Label>
                {psMeta.aspects.length === 0 ? (
                  <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                    Ukuran mengikuti <b className="text-foreground">model/foto yang kamu upload</b> — model ini tidak punya pilihan rasio yang dikirim.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2" role="group" aria-label={`Rasio video ${psMeta.label}`}>
                    {psMeta.aspects.map((r) => (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={ratio === r}
                        onClick={() => setRatio(r)}
                        className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${ratio === r ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                      >
                        <span className="block text-sm font-semibold">{psbotRatioLabel(r)}</span>
                        <span className="block text-[11px] text-muted-foreground">{psbotRatioHint(r)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <Label>Durasi &amp; kualitas</Label>
                <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                  Durasi tetap <b className="text-foreground">{psMeta.duration} detik</b>
                  {psMeta.resolution ? <> · <b className="text-foreground">{psMeta.resolution}</b></> : null}
                  {' '}— terkunci untuk model ini, tidak bisa diubah. Biaya tetap {formatRp(psMeta.price)}.
                </p>
              </div>
            </div>
          </Section>
          <Section
            title="6 · Lampirkan"
            sub={psLimits.maxImages === 0 && psLimits.video === 'none'
              ? `${psMeta.label} mode ${PSBOT_MODE_META[psMode]?.labelId ?? psMode} tidak perlu upload — langsung tulis prompt di langkah 7.`
              : `${psMeta.label} mode ${PSBOT_MODE_META[psMode]?.labelId ?? psMode}: ${psLimits.maxImages > 0 ? `foto ${psLimits.minImages}–${psLimits.maxImages}` : 'tanpa foto'}${psLimits.video === 'required' ? ' · 1 video referensi wajib' : ''}. Tombol Tambah benar-benar menambah, bukan mengganti.`}
          >
            <input ref={inputRef} type="file" accept="image/*" multiple={psLimits.maxImages > 1} hidden onChange={(e) => { handlePsAttach('image', e.target.files); e.target.value = '' }} />
            <input ref={videoRefInputRef} type="file" accept="video/*" hidden onChange={(e) => { handlePsAttach('video', e.target.files); e.target.value = '' }} />
            {psLimits.maxImages === 0 && psLimits.video === 'none' ? (
              <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                Mode ini <b className="text-foreground">tidak perlu upload</b>. Lanjut ke langkah 7 untuk menulis prompt.
              </p>
            ) : (
              <div className="space-y-4">
                {psLimits.maxImages > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        📷 FOTO {psCounts.images}/{psLimits.maxImages}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {psLimits.minImages === 0
                          ? `Opsional maks ${psLimits.maxImages} foto`
                          : psLimits.maxImages === 1
                            ? 'Wajib tepat 1 foto'
                            : `Wajib ${psLimits.minImages}–${psLimits.maxImages} foto`} · JPG / PNG / WEBP
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {psImageFiles.map((f, n) => {
                        const i = refFiles.indexOf(f)
                        return (
                          <div key={`${f.name}-${i}`} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-black/40">
                            <img src={refUrls[i]} alt={`Foto ${n + 1}`} className="h-full w-full object-cover" />
                            <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">Foto {n + 1}</span>
                            <button
                              type="button"
                              onClick={() => removeRef(i)}
                              aria-label={`Hapus foto ${n + 1}`}
                              className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                            >×</button>
                          </div>
                        )
                      })}
                      {psCounts.images < psLimits.maxImages && (
                        <button
                          type="button"
                          onClick={() => inputRef.current?.click()}
                          aria-label="Tambah foto"
                          className="aspect-square rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                        >
                          <div className="text-3xl leading-none">+</div>
                          <div className="mt-1 text-[10px] text-muted-foreground">Tambah foto</div>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {psLimits.video === 'required' && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        🎬 VIDEO REFERENSI {psCounts.videos}/1
                      </span>
                      <span className="text-[11px] text-muted-foreground">Wajib 1 video · MP4 / WEBM / MOV</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {psVideoFiles.map((f, n) => {
                        const i = refFiles.indexOf(f)
                        return (
                          <div key={`${f.name}-${i}`} className="relative aspect-video overflow-hidden rounded-xl border border-border bg-black/40">
                            <video src={refUrls[i]} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                            <span className="absolute bottom-1 left-1 max-w-[80%] truncate rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              Video {n + 1} · {f.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeRef(i)}
                              aria-label={`Hapus video referensi ${n + 1}`}
                              className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                            >×</button>
                          </div>
                        )
                      })}
                      {psCounts.videos < 1 && (
                        <button
                          type="button"
                          onClick={() => videoRefInputRef.current?.click()}
                          aria-label="Tambah video referensi"
                          className="aspect-video rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                        >
                          <div className="text-3xl leading-none">+</div>
                          <div className="mt-1 text-[10px] text-muted-foreground">Tambah video referensi</div>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Section>

          <Section
            title="7 · Tulis perintah (prompt)"
            sub={psMeta.promptRequired
              ? 'Tulis deskripsi video yang kamu mau, sesederhana mungkin.'
              : 'Prompt boleh dikosongkan untuk model ini — isi bila mau mengarahkan hasil videonya.'}
          >
            <div className="flex items-center justify-between gap-2">
              <Label>{psMeta.promptRequired ? 'Deskripsi video yang kamu mau' : 'Deskripsi video (boleh dikosongkan)'}</Label>
              {psMeta.promptMax > 0 && (
                <span className="text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                  {prompt.length.toLocaleString('id-ID')}/{psMeta.promptMax.toLocaleString('id-ID')}
                </span>
              )}
            </div>
            <Textarea
              rows={6}
              className="min-h-[160px] resize-y text-[15px] leading-relaxed"
              placeholder={psMeta.promptPlaceholder}
              value={prompt}
              maxLength={psMeta.promptMax > 0 ? psMeta.promptMax : undefined}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Section>

          <Section
            title="8 · Periksa & buat video"
            sub="Cek ringkasannya dulu. Kalau sudah benar, klik Buat Video."
          >
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-sm" aria-live="polite">
              <span className="text-muted-foreground">
                Kamu memakai: <b className="text-foreground">ARKX PSbot · {psMeta.label}</b>
                {' '}· {PSBOT_MODE_META[psMode]?.labelId ?? psMode}
                {' '}· durasi tetap {psMeta.duration} detik
                {psMeta.resolution ? ` · ${psMeta.resolution}` : ''}
                {' '}· {psMeta.aspects.length > 0 ? psbotRatioLabel(ratio) : 'ukuran mengikuti model/foto'}
                {' '}· lampiran {psCounts.images} foto
                {psLimits.video === 'required' ? `, ${psCounts.videos} video` : ''}
                {' '}· Biaya <b className="text-foreground">{formatRp(psMeta.price)}</b>
                {user?.role === 'admin'
                  ? <> · <b className="text-success">Admin — gratis</b></>
                  : authToken
                    ? <>{' '}· Saldo PSbot kamu {posbotWallet ? formatRp(posbotWallet.balance) : '…'}{posbotWallet ? `, sisa setelah generate ${formatRp(Math.max(0, posbotWallet.balance - psMeta.price))}` : ''}</>
                    : <> · memakai API key sendiri</>}
                {!psSaldoCukup && (
                  <>
                    {' '}· <b className="text-warning">saldo belum cukup</b>{' '}
                    <a href="/topup/posbot" className="font-semibold text-primary hover:underline">Top up saldo PSbot →</a>
                  </>
                )}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={() => setShowPreview(true)}
                disabled={generating || !!psValidationError || !psSaldoCukup}
                className="w-full sm:w-auto"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sedang membuat…
                  </>
                ) : (
                  <>
                    <Rocket className="h-4 w-4" />
                    Buat Video · {formatRp(psMeta.price)}
                  </>
                )}
              </Button>
              {psValidationError && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Belum bisa dibuat: {psValidationError}</span>
              ) : !psSaldoCukup && !generating ? (
                <span className="text-xs text-warning" role="status">
                  ⚠️ Saldo ARKX PSbot belum cukup ({posbotWallet ? formatRp(posbotWallet.balance) : '…'}, butuh {formatRp(psMeta.price)}).{' '}
                  <a href="/topup/posbot" className="font-semibold text-primary hover:underline">Top up dulu →</a>
                </span>
              ) : null}
            </div>

            {status.show && (
              <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span>{status.text}</span>
                  <span className="font-mono text-muted-foreground">{status.time}</span>
                </div>
                <div role="progressbar" aria-label="Kemajuan pembuatan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.pct} className="h-1 overflow-hidden rounded-full bg-border">
                  <div className="h-full bg-primary transition-all" style={{ width: `${status.pct}%` }} />
                </div>
                {!generating && status.pct === 100 && results.length > 0 && (
                  <Button size="sm" className="mt-3 w-full" onClick={handleGenerate}>
                    <Rocket className="h-4 w-4" /> Generate Lagi
                  </Button>
                )}
              </div>
            )}
          </Section>

          {showPreview && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm" onClick={() => setShowPreview(false)}>
              <div className="w-[min(480px,92%)] rounded-2xl border border-border bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold">Konfirmasi Generate</h3>
                  <button onClick={() => setShowPreview(false)} className="rounded-lg p-1 transition hover:bg-muted">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-3 text-sm">
                  <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3">
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Layanan</span>
                      <span className="font-medium">ARKX PSbot</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Model AI</span>
                      <span className="font-medium">{psMeta.label}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Cara pakai</span>
                      <span className="font-medium">{PSBOT_MODE_META[psMode]?.labelId ?? psMode}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Bentuk</span>
                      <span className="font-medium">{psMeta.aspects.length > 0 ? psbotRatioLabel(ratio) : 'Mengikuti model/foto'}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Durasi</span>
                      <span className="font-medium">Tetap {psMeta.duration} detik{psMeta.resolution ? ` · ${psMeta.resolution}` : ''}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Lampiran</span>
                      <span className="font-medium">
                        {psCounts.images} foto{psLimits.video === 'required' ? `, ${psCounts.videos} video` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Biaya</span>
                      <span className="font-medium text-primary">{user?.role === 'admin' ? 'Admin — gratis' : formatRp(psMeta.price)}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <div className="mb-1 text-xs text-muted-foreground">Prompt</div>
                    <div className="max-h-24 overflow-y-auto break-words text-sm">
                      {prompt.trim() || '(tanpa prompt)'}
                    </div>
                  </div>
                </div>
                <div className="mt-5 flex gap-3">
                  <Button variant="outline" className="flex-1" onClick={() => setShowPreview(false)}>
                    Batal
                  </Button>
                  <Button className="flex-1" onClick={() => { setShowPreview(false); handleGenerate() }}>
                    <Rocket className="h-4 w-4" /> Generate Sekarang
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {isDrghiUx && dgMeta && dgLimits && (
        <div id="drghi-ux" className="space-y-4">
          <Section
            title="3 · Pilih Model AI"
            sub="Ketuk satu kartu model. Kelompoknya disusun dari cara pakainya; harga Rupiah tiap model tertera di kartunya dan tetap sama untuk model itu."
          >
            <div className="mb-3">
              <Label>Cari model</Label>
              <input
                type="search"
                value={dgSearch}
                onChange={(e) => setDgSearch(e.target.value)}
                placeholder="Ketik nama model, mis. Grok, Wan, MiniMax, referensi, panjang..."
                aria-label="Cari model ARKX Drghi"
                className="min-h-[48px] w-full rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm outline-none transition focus:border-primary/60"
              />
            </div>
            {DRGHI_GROUPS.map((group) => {
              const q = dgSearch.trim().toLowerCase()
              const groupModels = drghiModelsInGroup(group.id).filter((m) => {
                if (!q) return true
                const hay = `${m.label} ${m.pembeda} ${group.label} ${drghiInputBadges(m).join(' ')} ${formatRp(m.price)} ${m.durationLabel} ${m.resolution}`.toLowerCase()
                return q.split(/\s+/).every((w) => hay.includes(w))
              })
              if (groupModels.length === 0) return null
              return (
                <div key={group.id} className="mb-4 last:mb-0">
                  <div className="text-sm font-bold">{group.label}</div>
                  <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">{group.desc}</p>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3" role="group" aria-label={group.label}>
                    {groupModels.map((m) => {
                      const active = m.value === model
                      const hargaTampil = active ? dgMeta.price : m.price
                      return (
                        <button
                          key={m.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => pilihDgModel(m.value)}
                          className={`flex min-h-[118px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                            active
                              ? 'border-primary bg-primary/5 shadow-sm'
                              : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                          }`}
                        >
                          <span className="flex items-start gap-2">
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[15px] font-bold leading-snug">{m.label}</span>
                                {m.badge && (
                                  <span className="rounded-full border border-success/20 bg-success/10 px-1.5 py-0.5 text-[9px] font-semibold text-success">{m.badge}</span>
                                )}
                              </span>
                              <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{m.pembeda}</span>
                            </span>
                            {active && (
                              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipakai">
                                <Check className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </span>
                          <span className="mt-2 flex flex-wrap gap-1">
                            {drghiInputBadges(m).map((b) => (
                              <span key={b} className="rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">{b}</span>
                            ))}
                            <span className="rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">⏱️ {m.durationLabel.replace(' dtk', ' detik')} · {m.resolution}</span>
                          </span>
                          <span className={`mt-auto pt-2 text-[12px] font-semibold ${active ? 'text-foreground' : 'text-muted-foreground'}`}>
                            {active ? '✓ Sedang dipakai · ' : ''}Biaya {formatRp(hargaTampil)} per generate
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
            {dgSearch.trim() && DRGHI_GROUPS.every((g) => drghiModelsInGroup(g.id).every((m) => {
              const q = dgSearch.trim().toLowerCase()
              const hay = `${m.label} ${m.pembeda} ${g.label} ${drghiInputBadges(m).join(' ')} ${formatRp(m.price)} ${m.durationLabel} ${m.resolution}`.toLowerCase()
              return !q.split(/\s+/).every((w) => hay.includes(w))
            })) && (
              <p className="rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center text-sm text-muted-foreground">
                Tidak ada model yang cocok dengan “{dgSearch}”. Hapus kata pencariannya untuk melihat semua 10 model.
              </p>
            )}
          </Section>

          <Section
            title="4 · Kebutuhan model ini"
            sub={`Cara pakai ${dgMeta.label} — siapkan ini dulu, baru lampirkan di langkah 6.`}
          >
            <div className="flex flex-wrap gap-1.5">
              {drghiInputBadges(dgMeta).map((b) => (
                <span key={b} className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium">{b}</span>
              ))}
              <span className="rounded-full border border-border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                Biaya {formatRp(dgMeta.price)} per generate
              </span>
            </div>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
              {drghiCaraPakai(dgMeta, dgMode).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {dgMeta.modes.length > 1 && (
              <div className="mt-4">
                <Label>Pilih cara pakai model ini</Label>
                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3" role="group" aria-label={`Cara pakai ${dgMeta.label}`}>
                  {dgMeta.modes.map((modeSpec) => {
                    const mm = drghiModeMetaOf(dgMeta, modeSpec.id)
                    const aktif = modeSpec.id === dgMode
                    return (
                      <button
                        key={modeSpec.id}
                        type="button"
                        aria-pressed={aktif}
                        onClick={() => pilihDgMode(modeSpec.id)}
                        className={`flex min-h-[104px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                          aktif
                            ? 'border-primary bg-primary/5 shadow-sm'
                            : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                        }`}
                      >
                        <span className="flex items-start gap-2">
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-bold leading-snug">{mm.labelId}</span>
                            <span className="block text-[10px] text-muted-foreground">{mm.labelEn}</span>
                          </span>
                          {aktif && (
                            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Cara pakai sedang dipakai">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </span>
                        <span className="mt-2 block text-[11px] leading-relaxed text-muted-foreground">{mm.desc}</span>
                        <span className={`mt-auto pt-2 text-[11px] font-semibold ${aktif ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {aktif ? '✓ Cara ini yang dipakai · ' : ''}{drghiModeButuh(dgMeta, modeSpec.id)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </Section>

          <Section
            title="5 · Atur ukuran & durasi"
            sub="Hanya pilihan yang benar-benar didukung model ini yang ditampilkan."
          >
            <div className="space-y-4">
              <div>
                <Label>Bentuk video</Label>
                <div className="flex flex-wrap gap-2" role="group" aria-label={`Rasio video ${dgMeta.label}`}>
                  {dgMeta.aspects.map((r) => (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={ratio === r}
                      onClick={() => setRatio(r)}
                      className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${ratio === r ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                    >
                      <span className="block text-sm font-semibold">{drghiRatioLabel(r)}</span>
                      <span className="block text-[11px] text-muted-foreground">{drghiRatioHint(r)}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label>Durasi &amp; kualitas</Label>
                {dgMeta.durations.length > 0 ? (
                  <>
                    <div className="flex flex-wrap gap-2" role="group" aria-label={`Durasi video ${dgMeta.label}`}>
                      {dgMeta.durations.map((d) => (
                        <button
                          key={d}
                          type="button"
                          aria-pressed={currentQuality?.duration === d}
                          onClick={() => setQuality(`d${d}`)}
                          className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${currentQuality?.duration === d ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                        >
                          <span className="block text-sm font-semibold">{d} detik</span>
                          <span className="block text-[11px] text-muted-foreground">{dgMeta.resolution} · {formatRp(dgMeta.price)}</span>
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                      Resolusi <b className="text-foreground">{dgMeta.resolution}</b> terkunci untuk model ini — mau resolusi lain, pilih kartu MiniMax H3 yang lain di langkah 3. Harga sama untuk semua durasi.
                    </p>
                  </>
                ) : (
                  <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                    Durasi <b className="text-foreground">{dgDurasiLabel}</b>
                    {' '}· <b className="text-foreground">{dgMeta.resolution}</b>
                    {' '}— terkunci untuk model ini, tidak bisa diubah. Biaya tetap {formatRp(dgMeta.price)}.
                  </p>
                )}
              </div>
            </div>
          </Section>

          <Section
            title="6 · Lampirkan"
            sub={dgLimits.maxImages === 0 && dgLimits.maxVideos === 0
              ? `${dgMeta.label} mode ${drghiModeMetaOf(dgMeta, dgMode).labelId} tidak perlu upload — langsung tulis prompt di langkah 7.`
              : `${dgMeta.label} mode ${drghiModeMetaOf(dgMeta, dgMode).labelId}: ${drghiModeButuh(dgMeta, dgMode)}. Tombol Tambah benar-benar menambah, bukan mengganti.`}
          >
            <input ref={inputRef} type="file" accept="image/*" multiple={dgLimits.maxImages > 1} hidden onChange={(e) => { handleDgAttach('image', e.target.files); e.target.value = '' }} />
            <input ref={videoRefInputRef} type="file" accept="video/*" multiple={dgLimits.maxVideos > 1} hidden onChange={(e) => { handleDgAttach('video', e.target.files); e.target.value = '' }} />
            {dgLimits.maxImages === 0 && dgLimits.maxVideos === 0 ? (
              <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                Mode ini <b className="text-foreground">tidak perlu upload</b>. Lanjut ke langkah 7 untuk menulis prompt.
              </p>
            ) : (
              <div className="space-y-4">
                {dgLimits.maxImages > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        📷 FOTO {dgCounts.images}/{dgLimits.maxImages}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {dgLimits.minImages === 0
                          ? `Opsional maks ${dgLimits.maxImages} foto`
                          : dgLimits.maxImages === 1
                            ? 'Wajib tepat 1 foto'
                            : dgLimits.minImages === dgLimits.maxImages
                              ? `Wajib tepat ${dgLimits.maxImages} foto`
                              : `Wajib ${dgLimits.minImages}–${dgLimits.maxImages} foto`} · JPG / PNG / WEBP
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {dgImageFiles.map((f, n) => {
                        const i = refFiles.indexOf(f)
                        return (
                          <div key={`${f.name}-${i}`} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-black/40">
                            <img src={refUrls[i]} alt={`Foto ${n + 1}`} className="h-full w-full object-cover" />
                            <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              {dgMode === 'first_last' ? (n === 0 ? 'Foto awal' : 'Foto akhir') : `Foto ${n + 1}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeRef(i)}
                              aria-label={`Hapus foto ${n + 1}`}
                              className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                            >×</button>
                          </div>
                        )
                      })}
                      {dgCounts.images < dgLimits.maxImages && (
                        <button
                          type="button"
                          onClick={() => inputRef.current?.click()}
                          aria-label="Tambah foto"
                          className="aspect-square rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                        >
                          <div className="text-3xl leading-none">+</div>
                          <div className="mt-1 text-[10px] text-muted-foreground">Tambah foto</div>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {dgLimits.maxVideos > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        🎬 {dgMode === 'video_edit' ? 'VIDEO YANG DIEDIT' : 'VIDEO REFERENSI'} {dgCounts.videos}/{dgLimits.maxVideos}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {dgLimits.video === 'required' ? 'Wajib 1 video' : `Opsional maks ${dgLimits.maxVideos} video`} · MP4 / WEBM / MOV
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {dgVideoFiles.map((f, n) => {
                        const i = refFiles.indexOf(f)
                        return (
                          <div key={`${f.name}-${i}`} className="relative aspect-video overflow-hidden rounded-xl border border-border bg-black/40">
                            <video src={refUrls[i]} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                            <span className="absolute bottom-1 left-1 max-w-[80%] truncate rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              Video {n + 1} · {f.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeRef(i)}
                              aria-label={`Hapus video referensi ${n + 1}`}
                              className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                            >×</button>
                          </div>
                        )
                      })}
                      {dgCounts.videos < dgLimits.maxVideos && (
                        <button
                          type="button"
                          onClick={() => videoRefInputRef.current?.click()}
                          aria-label="Tambah video referensi"
                          className="aspect-video rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                        >
                          <div className="text-3xl leading-none">+</div>
                          <div className="mt-1 text-[10px] text-muted-foreground">Tambah video referensi</div>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Section>

          <Section
            title="7 · Tulis perintah (prompt)"
            sub="Prompt boleh dikosongkan untuk model Drghi — isi bila mau mengarahkan hasil videonya."
          >
            <div className="flex items-center justify-between gap-2">
              <Label>Deskripsi video (boleh dikosongkan)</Label>
              {dgMeta.promptMax > 0 && (
                <span className="text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                  {prompt.length.toLocaleString('id-ID')}/{dgMeta.promptMax.toLocaleString('id-ID')}
                </span>
              )}
            </div>
            <Textarea
              rows={6}
              className="min-h-[160px] resize-y text-[15px] leading-relaxed"
              placeholder={dgMeta.promptPlaceholder}
              value={prompt}
              maxLength={dgMeta.promptMax > 0 ? dgMeta.promptMax : undefined}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Section>

          <Section
            title="8 · Periksa & buat video"
            sub="Cek ringkasannya dulu. Kalau sudah benar, klik Buat Video."
          >
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-sm" aria-live="polite">
              <span className="text-muted-foreground">
                Kamu memakai: <b className="text-foreground">ARKX Drghi · {dgMeta.label}</b>
                {' '}· {drghiModeMetaOf(dgMeta, dgMode).labelId}
                {' '}· durasi {dgDurasiLabel}
                {' '}· {dgMeta.resolution}
                {' '}· {drghiRatioLabel(ratio)}
                {' '}· lampiran {dgCounts.images} foto
                {dgLimits.maxVideos > 0 ? `, ${dgCounts.videos} video` : ''}
                {' '}· Biaya <b className="text-foreground">{formatRp(dgMeta.price)}</b>
                {user?.role === 'admin'
                  ? <> · <b className="text-success">Admin — gratis</b></>
                  : authToken
                    ? <>{' '}· Saldo Drghi kamu {dirghiWallet ? formatRp(dirghiWallet.balance) : '…'}{dirghiWallet ? `, sisa setelah generate ${formatRp(Math.max(0, dirghiWallet.balance - dgMeta.price))}` : ''}</>
                    : <> · login dulu untuk memakai ARKX Drghi</>}
                {dgSaldoKurang && (
                  <>
                    {' '}· <b className="text-warning">saldo belum cukup</b>{' '}
                    <a href="/topup/dirghi" className="font-semibold text-primary hover:underline">Top up saldo Drghi →</a>
                  </>
                )}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={() => setShowPreview(true)}
                disabled={generating || !!dgValidationError || dgSaldoKurang || !authToken}
                className="w-full sm:w-auto"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sedang membuat…
                  </>
                ) : (
                  <>
                    <Rocket className="h-4 w-4" />
                    Buat Video · {formatRp(dgMeta.price)}
                  </>
                )}
              </Button>
              {dgValidationError && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Belum bisa dibuat: {dgValidationError}</span>
              ) : !authToken && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Login dulu untuk memakai ARKX Drghi.</span>
              ) : dgSaldoKurang && !generating ? (
                <span className="text-xs text-warning" role="status">
                  ⚠️ Saldo ARKX Drghi belum cukup ({dirghiWallet ? formatRp(dirghiWallet.balance) : '…'}, butuh {formatRp(dgMeta.price)}).{' '}
                  <a href="/topup/dirghi" className="font-semibold text-primary hover:underline">Top up dulu →</a>
                </span>
              ) : null}
            </div>

            {status.show && (
              <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span>{status.text}</span>
                  <span className="font-mono text-muted-foreground">{status.time}</span>
                </div>
                <div role="progressbar" aria-label="Kemajuan pembuatan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.pct} className="h-1 overflow-hidden rounded-full bg-border">
                  <div className="h-full bg-primary transition-all" style={{ width: `${status.pct}%` }} />
                </div>
                {!generating && status.pct === 100 && results.length > 0 && (
                  <Button size="sm" className="mt-3 w-full" onClick={handleGenerate}>
                    <Rocket className="h-4 w-4" /> Generate Lagi
                  </Button>
                )}
              </div>
            )}
          </Section>

          {showPreview && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm" onClick={() => setShowPreview(false)}>
              <div className="w-[min(480px,92%)] rounded-2xl border border-border bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold">Konfirmasi Generate</h3>
                  <button onClick={() => setShowPreview(false)} className="rounded-lg p-1 transition hover:bg-muted">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-3 text-sm">
                  <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3">
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Layanan</span>
                      <span className="font-medium">ARKX Drghi</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Model AI</span>
                      <span className="font-medium">{dgMeta.label}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Cara pakai</span>
                      <span className="font-medium">{drghiModeMetaOf(dgMeta, dgMode).labelId}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Bentuk</span>
                      <span className="font-medium">{drghiRatioLabel(ratio)}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Durasi</span>
                      <span className="font-medium">{dgDurasiLabel} · {dgMeta.resolution}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Lampiran</span>
                      <span className="font-medium">
                        {dgCounts.images} foto{dgLimits.maxVideos > 0 ? `, ${dgCounts.videos} video` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Biaya</span>
                      <span className="font-medium text-primary">{user?.role === 'admin' ? 'Admin — gratis' : formatRp(dgMeta.price)}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <div className="mb-1 text-xs text-muted-foreground">Prompt</div>
                    <div className="max-h-24 overflow-y-auto break-words text-sm">
                      {prompt.trim() || '(tanpa prompt)'}
                    </div>
                  </div>
                </div>
                <div className="mt-5 flex gap-3">
                  <Button variant="outline" className="flex-1" onClick={() => setShowPreview(false)}>
                    Batal
                  </Button>
                  <Button className="flex-1" onClick={() => { setShowPreview(false); handleGenerate() }}>
                    <Rocket className="h-4 w-4" /> Generate Sekarang
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

            {isStudioUx && stMeta && stLimits && stCombo && (
        <div id="studio-ux" className="space-y-4">
          <Section
            title="3 · Pilih Model AI"
            sub="Ketuk satu kartu model. 33 model dikelompokkan per keluarga; harga di kartu adalah harga mulai model itu — harga persisnya mengikuti cara pakai, durasi, dan resolusi yang kamu pilih, dan totalnya selalu tampil sebelum generate."
          >
            <div className="mb-3">
              <Label>Cari model</Label>
              <input
                type="search"
                value={stSearch}
                onChange={(e) => setStSearch(e.target.value)}
                placeholder="Ketik nama model, mis. Seedance, HappyWAN, Wan, Kling, Omni, murah..."
                aria-label="Cari model ARKX Studio"
                className="min-h-[48px] w-full rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm outline-none transition focus:border-primary/60"
              />
            </div>
            <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Saring model menurut kebutuhan">
              {STUDIO_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={stFilter === f.id}
                  onClick={() => setStFilter(f.id)}
                  className={`min-h-[44px] rounded-full border-2 px-3.5 py-1.5 text-[12px] font-semibold transition ${stFilter === f.id ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {STUDIO_GROUPS.map((group) => {
              const q = stSearch.trim().toLowerCase()
              const groupModels = studioModelsInGroup(group.id).filter((m) => {
                if (!studioLolosFilter(m, stFilter)) return false
                if (!q) return true
                const hay = `${m.label} ${m.pembeda} ${group.label} ${studioInputBadges(m).join(' ')} ${m.modes.map((md) => studioModeMetaOf(m, md.value).labelId).join(' ')} ${formatRp(m.minPrice)} ${m.minPrice <= 1000 ? 'murah' : ''}`.toLowerCase()
                return q.split(/\s+/).every((w) => hay.includes(w))
              })
              if (groupModels.length === 0) return null
              return (
                <div key={group.id} className="mb-4 last:mb-0">
                  <div className="text-sm font-bold">{group.label}</div>
                  <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">{group.desc}</p>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3" role="group" aria-label={group.label}>
                    {groupModels.map((m) => {
                      const active = m.apiModel === stMeta.apiModel
                      return (
                        <button
                          key={m.apiModel}
                          type="button"
                          aria-pressed={active}
                          onClick={() => pilihStModel(m.apiModel)}
                          className={`flex min-h-[118px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                            active
                              ? 'border-primary bg-primary/5 shadow-sm'
                              : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                          }`}
                        >
                          <span className="flex items-start gap-2">
                            <span className="min-w-0 flex-1">
                              <span className="block text-[15px] font-bold leading-snug">{m.label}</span>
                              <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{m.pembeda}</span>
                            </span>
                            {active && (
                              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipakai">
                                <Check className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </span>
                          <span className="mt-2 flex flex-wrap gap-1">
                            {studioInputBadges(m).map((b) => (
                              <span key={b} className="rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">{b}</span>
                            ))}
                          </span>
                          <span className={`mt-auto pt-2 text-[12px] font-semibold ${active ? 'text-foreground' : 'text-muted-foreground'}`}>
                            {active ? '✓ Sedang dipakai · ' : ''}
                            {m.minPrice === m.maxPrice
                              ? `Biaya ${formatRp(m.minPrice)} per generate`
                              : `Biaya mulai ${formatRp(m.minPrice)} per generate`}
                            {m.perDetik ? ' · tarif per detik' : ''}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
            {STUDIO_GROUPS.every((g) => studioModelsInGroup(g.id).every((m) => {
              if (!studioLolosFilter(m, stFilter)) return true
              const q = stSearch.trim().toLowerCase()
              if (!q) return false
              const hay = `${m.label} ${m.pembeda} ${g.label} ${studioInputBadges(m).join(' ')} ${m.modes.map((md) => studioModeMetaOf(m, md.value).labelId).join(' ')} ${formatRp(m.minPrice)} ${m.minPrice <= 1000 ? 'murah' : ''}`.toLowerCase()
              return !q.split(/\s+/).every((w) => hay.includes(w))
            })) && (
              <p className="rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center text-sm text-muted-foreground">
                Tidak ada model yang cocok. Hapus kata pencarian / ganti saringannya untuk melihat semua 33 model.
              </p>
            )}
          </Section>

          <Section
            title="4 · Kebutuhan model ini"
            sub={`Cara pakai ${stMeta.label} — siapkan ini dulu, baru lampirkan di langkah 6.`}
          >
            <div className="flex flex-wrap gap-1.5">
              {studioInputBadges(stMeta).map((b) => (
                <span key={b} className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium">{b}</span>
              ))}
              <span className="rounded-full border border-border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                {stMeta.minPrice === stMeta.maxPrice
                  ? `Biaya ${formatRp(stMeta.minPrice)} per generate`
                  : `Biaya mulai ${formatRp(stMeta.minPrice)} per generate`}
              </span>
            </div>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
              {studioCaraPakai(stMeta, stMode).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {stMeta.modes.length > 1 && (
              <div className="mt-4">
                <Label>Pilih cara pakai model ini</Label>
                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label={`Cara pakai ${stMeta.label}`}>
                  {stMeta.modes.map((modeSpec) => {
                    const mm = studioModeMetaOf(stMeta, modeSpec.value)
                    const aktif = modeSpec.value === stMode
                    const comboMode = studioComboPilihan(stMeta, modeSpec.value, '', null)
                    return (
                      <button
                        key={modeSpec.value}
                        type="button"
                        aria-pressed={aktif}
                        onClick={() => pilihStMode(modeSpec.value)}
                        className={`flex min-h-[104px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                          aktif
                            ? 'border-primary bg-primary/5 shadow-sm'
                            : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                        }`}
                      >
                        <span className="flex items-start gap-2">
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-bold leading-snug">{mm.labelId}</span>
                            <span className="block text-[10px] text-muted-foreground">{mm.labelEn}</span>
                          </span>
                          {aktif && (
                            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Cara pakai sedang dipakai">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </span>
                        <span className="mt-2 block text-[11px] leading-relaxed text-muted-foreground">{mm.desc}</span>
                        <span className={`mt-auto pt-2 text-[11px] font-semibold ${aktif ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {aktif ? '✓ Cara ini yang dipakai · ' : ''}{studioModeButuh(stMeta, modeSpec.value)}
                          {comboMode ? ` · mulai ${formatRp(Math.min(...stMeta.spec.prices.filter((p) => p.mode === modeSpec.value).map((p) => p.price)))}` : ''}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </Section>

          <Section
            title="5 · Atur ukuran & durasi"
            sub="Hanya pilihan yang benar-benar didukung model ini yang ditampilkan. Harga mengikuti durasi & resolusi yang dipilih."
          >
            <div className="space-y-4">
              <div>
                <Label>Bentuk video</Label>
                {studioAspects(stMeta, stMode).length === 0 ? (
                  <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                    Bentuk video <b className="text-foreground">mengikuti video/foto sumber</b> — tidak perlu diatur untuk mode ini.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2" role="group" aria-label={`Rasio video ${stMeta.label}`}>
                    {studioAspects(stMeta, stMode).map((r) => (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={ratio === r}
                        onClick={() => setRatio(r)}
                        className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${ratio === r ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                      >
                        <span className="block text-sm font-semibold">{studioRatioLabel(r)}</span>
                        <span className="block text-[11px] text-muted-foreground">{studioRatioHint(r)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <Label>Durasi &amp; kualitas</Label>
                {(() => {
                  const resolutions = studioResolutions(stMeta, stMode)
                  const durations = studioDurations(stMeta, stMode)
                  const numerik = durations.filter((d) => /^\d+$/.test(d)).map(Number)
                  const rate = studioPerSecondRate(stMeta.spec, stMode, stCombo.resolution)
                  const comboUntuk = (duration: string, resolution: string) =>
                    stMeta.spec.prices.find((p) => p.mode === stMode && p.duration === duration && p.resolution === resolution)
                  return (
                    <div className="space-y-3">
                      {resolutions.length > 1 && (
                        <div className="flex flex-wrap gap-2" role="group" aria-label={`Resolusi video ${stMeta.label}`}>
                          {resolutions.map((res) => {
                            const combo = stCombo.isEdit
                              ? null
                              : comboUntuk(stCombo.duration, res)
                                || stMeta.spec.prices.find((p) => p.mode === stMode && p.resolution === res)
                            const hargaRes = stCombo.isEdit
                              ? Math.min(...stMeta.spec.prices.filter((p) => p.mode === stMode && p.resolution === res).map((p) => p.price))
                              : combo?.price
                            return (
                              <button
                                key={res}
                                type="button"
                                aria-pressed={stCombo.resolution === res}
                                onClick={() => setQuality(stCombo.isEdit ? `edit|${res}` : `${combo?.duration}|${res}`)}
                                className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${stCombo.resolution === res ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                              >
                                <span className="block text-sm font-semibold">{res}</span>
                                <span className="block text-[11px] text-muted-foreground">
                                  {hargaRes != null ? `${stCombo.isEdit ? 'mulai ' : ''}${formatRp(hargaRes)}` : ''}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                      {stCombo.isEdit ? (
                        <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                          Durasi hasil <b className="text-foreground">mengikuti video sumber</b> · {stCombo.resolution}.
                          Harga dihitung dari detik tertagih = 2× durasi sumber (dibulatkan ke atas, maks 45 detik sumber)
                          {rate ? <>: {rate.firstSeconds} detik tertagih pertama {formatRp(rate.firstPrice)}, lalu +{formatRp(rate.perSecond)}/detik tertagih</> : null}.
                          {universeAiBilledSeconds != null
                            ? <> Video kamu: <b className="text-foreground">{universeAiBilledSeconds} detik tertagih · total {formatRp(stCombo.price)}</b>.</>
                            : ' Lampirkan videonya di langkah 6 untuk melihat total pastinya.'}
                        </p>
                      ) : numerik.length > 6 ? (
                        <div>
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-sm font-semibold">{stCombo.duration} detik · {stCombo.resolution}</span>
                            <span className="text-sm font-semibold text-primary">{formatRp(stCombo.price)}</span>
                          </div>
                          <input
                            type="range"
                            min={Math.min(...numerik)}
                            max={Math.max(...numerik)}
                            step={1}
                            value={Number(stCombo.duration) || Math.min(...numerik)}
                            onChange={(e) => setQuality(`${e.target.value}|${stCombo.resolution}`)}
                            aria-label={`Durasi video ${stMeta.label} dalam detik`}
                            className="mt-2 w-full accent-primary"
                          />
                          <div className="flex justify-between text-[11px] text-muted-foreground">
                            <span>{Math.min(...numerik)} detik</span>
                            <span>{Math.max(...numerik)} detik</span>
                          </div>
                          {rate && (
                            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                              Tarif per detik {stCombo.resolution}: {rate.firstSeconds} detik pertama {formatRp(rate.firstPrice)}, lalu +{formatRp(rate.perSecond)}/detik berikutnya. Geser untuk mengubah durasi — totalnya ikut berubah.
                            </p>
                          )}
                        </div>
                      ) : durations.length > 1 ? (
                        <div className="flex flex-wrap gap-2" role="group" aria-label={`Durasi video ${stMeta.label}`}>
                          {durations.map((d) => {
                            const combo = comboUntuk(d, stCombo.resolution)
                              || stMeta.spec.prices.find((p) => p.mode === stMode && p.duration === d)
                            if (!combo) return null
                            const aktif = stCombo.duration === d && stCombo.resolution === combo.resolution
                            return (
                              <button
                                key={d}
                                type="button"
                                aria-pressed={aktif}
                                onClick={() => setQuality(`${d}|${combo.resolution}`)}
                                className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${aktif ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                              >
                                <span className="block text-sm font-semibold">{/^\d+$/.test(d) ? `${d} detik` : d}</span>
                                <span className="block text-[11px] text-muted-foreground">{combo.resolution} · {formatRp(combo.price)}</span>
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                          Durasi <b className="text-foreground">{stDurasiLabel}</b>
                          {stCombo.resolution ? <> · <b className="text-foreground">{stCombo.resolution}</b></> : null}
                          {' '}— terkunci untuk mode ini, tidak bisa diubah. Biaya {formatRp(stCombo.price)}.
                        </p>
                      )}
                    </div>
                  )
                })()}
              </div>
            </div>
          </Section>

          <Section
            title="6 · Lampirkan"
            sub={stLimits.maxImages === 0 && stLimits.maxVideos === 0 && stLimits.maxAudios === 0
              ? `${stMeta.label} mode ${studioModeMetaOf(stMeta, stMode).labelId} tidak perlu upload — langsung tulis prompt di langkah 7.`
              : `${stMeta.label} mode ${studioModeMetaOf(stMeta, stMode).labelId}: ${studioModeButuh(stMeta, stMode)}. Tombol Tambah benar-benar menambah, bukan mengganti.`}
          >
            <input ref={inputRef} type="file" accept="image/*" multiple={stLimits.maxImages > 1} hidden onChange={(e) => { handleStAttach('image', e.target.files); e.target.value = '' }} />
            <input ref={videoRefInputRef} type="file" accept="video/*" hidden onChange={(e) => { handleStAttach('video', e.target.files); e.target.value = '' }} />
            <input ref={universeAiAudioInputRef} type="file" accept="audio/*" hidden onChange={(e) => { handleStAttach('audio', e.target.files); e.target.value = '' }} />
            {stLimits.maxImages === 0 && stLimits.maxVideos === 0 && stLimits.maxAudios === 0 ? (
              <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                Mode ini <b className="text-foreground">tidak perlu upload</b>. Lanjut ke langkah 7 untuk menulis prompt.
              </p>
            ) : (
              <div className="space-y-4">
                {stLimits.maxImages > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        📷 FOTO {stCounts.images}/{stLimits.maxImages}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {stLimits.minImages === 0
                          ? `Opsional maks ${stLimits.maxImages} foto`
                          : stLimits.maxImages === 1
                            ? 'Wajib tepat 1 foto'
                            : stLimits.minImages === stLimits.maxImages
                              ? `Wajib tepat ${stLimits.maxImages} foto`
                              : `Wajib ${stLimits.minImages}–${stLimits.maxImages} foto`} · JPG / PNG / WEBP
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {imgFile && imgUrl && (
                        <div className="relative aspect-square overflow-hidden rounded-xl border border-border bg-black/40">
                          <img src={imgUrl} alt="Foto 1" className="h-full w-full object-cover" />
                          <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            {stMode === 'first-end-frame' ? 'Foto awal' : 'Foto 1'}
                          </span>
                          <button
                            type="button"
                            onClick={() => { setImgFile(null); setImgUrl(null) }}
                            aria-label="Hapus foto 1"
                            className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                          >×</button>
                        </div>
                      )}
                      {stImageFiles.map((f, n) => {
                        const i = refFiles.indexOf(f)
                        const nomor = n + 1 + (imgFile ? 1 : 0)
                        return (
                          <div key={`${f.name}-${i}`} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-black/40">
                            <img src={refUrls[i]} alt={`Foto ${nomor}`} className="h-full w-full object-cover" />
                            <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              {stMode === 'first-end-frame'
                                ? (nomor === 1 ? 'Foto awal' : 'Foto akhir')
                                : `Foto ${nomor}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeRef(i)}
                              aria-label={`Hapus foto ${nomor}`}
                              className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                            >×</button>
                          </div>
                        )
                      })}
                      {stCounts.images < stLimits.maxImages && (
                        <button
                          type="button"
                          onClick={() => inputRef.current?.click()}
                          aria-label="Tambah foto"
                          className="aspect-square rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                        >
                          <div className="text-3xl leading-none">+</div>
                          <div className="mt-1 text-[10px] text-muted-foreground">Tambah foto</div>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {stLimits.maxVideos > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        🎬 {stMeta.spec.editMode === stMode ? 'VIDEO YANG DIEDIT' : stMode === 'extend' ? 'VIDEO YANG DILANJUTKAN' : 'VIDEO REFERENSI'} {stCounts.videos}/{stLimits.maxVideos}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {stLimits.video === 'required' ? 'Wajib 1 video' : 'Opsional maks 1 video'} · MP4 / WEBM / MOV
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {stVideoFiles.map((f, n) => {
                        const i = refFiles.indexOf(f)
                        return (
                          <div key={`${f.name}-${i}`} className="relative aspect-video overflow-hidden rounded-xl border border-border bg-black/40">
                            <video src={refUrls[i]} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                            <span className="absolute bottom-1 left-1 max-w-[80%] truncate rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              Video {n + 1} · {f.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeRef(i)}
                              aria-label={`Hapus video referensi ${n + 1}`}
                              className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                            >×</button>
                          </div>
                        )
                      })}
                      {stCounts.videos < stLimits.maxVideos && (
                        <button
                          type="button"
                          onClick={() => videoRefInputRef.current?.click()}
                          aria-label="Tambah video referensi"
                          className="aspect-video rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70"
                        >
                          <div className="text-3xl leading-none">+</div>
                          <div className="mt-1 text-[10px] text-muted-foreground">Tambah video referensi</div>
                        </button>
                      )}
                    </div>
                    {stMeta.spec.editMode === stMode && stCounts.videos > 0 && (
                      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                        {universeAiBilledSeconds != null
                          ? <>Detik tertagih: <b className="text-foreground">{universeAiBilledSeconds} detik</b> (2× durasi sumber) · total <b className="text-foreground">{formatRp(stCombo.price)}</b> di {stCombo.resolution}.</>
                          : 'Mengukur durasi video untuk menghitung harga edit…'}
                      </p>
                    )}
                  </div>
                )}

                {stLimits.maxAudios > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        🎵 AUDIO REFERENSI {stCounts.audios}/{stLimits.maxAudios}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {stLimits.audio === 'required' ? 'Wajib 1 audio' : 'Opsional maks 1 audio'} · MP3 / WAV / M4A
                      </span>
                    </div>
                    {universeAiAudioFile ? (
                      <div className="rounded-lg border border-border bg-card/40 p-3">
                        <div className="mb-2 flex items-center gap-2">
                          <Music className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="flex-1 truncate text-xs text-muted-foreground">{universeAiAudioFile.name} ({(universeAiAudioFile.size / 1024 / 1024).toFixed(1)}MB)</span>
                          <button type="button" onClick={() => setUniverseAiAudioFile(null)} className="grid h-10 w-10 place-items-center rounded-full transition hover:bg-destructive/80" aria-label="Hapus audio">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <audio src={URL.createObjectURL(universeAiAudioFile)} controls className="w-full" />
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => universeAiAudioInputRef.current?.click()}
                        aria-label="Tambah audio referensi"
                        className="w-full rounded-xl border border-dashed border-primary/50 bg-primary/5 px-4 py-3 text-center transition hover:border-primary/70"
                      >
                        <div className="text-sm">Tap untuk upload <b>audio referensi</b></div>
                        <div className="text-[11px] text-muted-foreground">MP3 / WAV / M4A · maks 1 file</div>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </Section>

          <Section
            title="7 · Tulis perintah (prompt)"
            sub={stLimits.promptRequired
              ? 'Prompt wajib diisi untuk mode ini — jelaskan video yang kamu mau.'
              : 'Prompt boleh dikosongkan untuk mode ini — isi bila mau mengarahkan hasil videonya.'}
          >
            <div className="flex items-center justify-between gap-2">
              <Label>{stLimits.promptRequired ? 'Deskripsi video yang kamu mau' : 'Deskripsi video (boleh dikosongkan)'}</Label>
              {stMeta.promptMax > 0 && (
                <span className="text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                  {prompt.length.toLocaleString('id-ID')}/{stMeta.promptMax.toLocaleString('id-ID')}
                </span>
              )}
            </div>
            <Textarea
              rows={6}
              className="min-h-[160px] resize-y text-[15px] leading-relaxed"
              placeholder={stMeta.promptPlaceholder}
              value={prompt}
              maxLength={stMeta.promptMax > 0 ? stMeta.promptMax : undefined}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Section>

          <Section
            title="8 · Periksa & buat video"
            sub="Cek ringkasannya dulu. Kalau sudah benar, klik Buat Video."
          >
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-sm" aria-live="polite">
              <span className="text-muted-foreground">
                Kamu memakai: <b className="text-foreground">ARKX Studio · {stMeta.label}</b>
                {' '}· {studioModeMetaOf(stMeta, stMode).labelId}
                {' '}· durasi {stDurasiLabel}
                {stCombo.resolution ? <> · {stCombo.resolution}</> : null}
                {studioAspects(stMeta, stMode).length > 0 ? <> · {studioRatioLabel(ratio)}</> : null}
                {' '}· lampiran {stCounts.images} foto
                {stLimits.maxVideos > 0 ? `, ${stCounts.videos} video` : ''}
                {stLimits.maxAudios > 0 ? `, ${stCounts.audios} audio` : ''}
                {' '}· Biaya <b className="text-foreground">{stHargaPasti ? formatRp(stCombo.price) : `mulai ${formatRp(stCombo.price)} (total pasti setelah video dilampirkan)`}</b>
                {user?.role === 'admin'
                  ? <> · <b className="text-success">Admin — gratis</b></>
                  : authToken
                    ? <>{' '}· Saldo Studio kamu {universeAiWallet ? formatRp(universeAiWallet.balance) : '…'}{universeAiWallet && stHargaPasti ? `, sisa setelah generate ${formatRp(Math.max(0, universeAiWallet.balance - stCombo.price))}` : ''}</>
                    : <> · login dulu untuk memakai ARKX Studio</>}
                {stSaldoKurang && (
                  <>
                    {' '}· <b className="text-warning">saldo belum cukup</b>{' '}
                    <a href="/topup/universeai" className="font-semibold text-primary hover:underline">Top up saldo Studio →</a>
                  </>
                )}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={() => setShowPreview(true)}
                disabled={generating || !!stValidationError || stSaldoKurang || !authToken}
                className="w-full sm:w-auto"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sedang membuat…
                  </>
                ) : (
                  <>
                    <Rocket className="h-4 w-4" />
                    Buat Video · {stHargaPasti ? formatRp(stCombo.price) : `mulai ${formatRp(stCombo.price)}`}
                  </>
                )}
              </Button>
              {stValidationError && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Belum bisa dibuat: {stValidationError}</span>
              ) : !authToken && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Login dulu untuk memakai ARKX Studio.</span>
              ) : stSaldoKurang && !generating ? (
                <span className="text-xs text-warning" role="status">
                  ⚠️ Saldo ARKX Studio belum cukup ({universeAiWallet ? formatRp(universeAiWallet.balance) : '…'}, butuh {formatRp(stCombo.price)}).{' '}
                  <a href="/topup/universeai" className="font-semibold text-primary hover:underline">Top up dulu →</a>
                </span>
              ) : null}
            </div>

            {status.show && (
              <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span>{status.text}</span>
                  <span className="font-mono text-muted-foreground">{status.time}</span>
                </div>
                <div role="progressbar" aria-label="Kemajuan pembuatan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.pct} className="h-1 overflow-hidden rounded-full bg-border">
                  <div className="h-full bg-primary transition-all" style={{ width: `${status.pct}%` }} />
                </div>
                {!generating && status.pct === 100 && results.length > 0 && (
                  <Button size="sm" className="mt-3 w-full" onClick={handleGenerate}>
                    <Rocket className="h-4 w-4" /> Generate Lagi
                  </Button>
                )}
              </div>
            )}
          </Section>

          {showPreview && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm" onClick={() => setShowPreview(false)}>
              <div className="w-[min(480px,92%)] rounded-2xl border border-border bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold">Konfirmasi Generate</h3>
                  <button onClick={() => setShowPreview(false)} className="rounded-lg p-1 transition hover:bg-muted">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-3 text-sm">
                  <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3">
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Layanan</span>
                      <span className="font-medium">ARKX Studio</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Model AI</span>
                      <span className="font-medium">{stMeta.label}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Cara pakai</span>
                      <span className="font-medium">{studioModeMetaOf(stMeta, stMode).labelId}</span>
                    </div>
                    {studioAspects(stMeta, stMode).length > 0 && (
                      <div className="flex justify-between gap-3">
                        <span className="text-muted-foreground">Bentuk</span>
                        <span className="font-medium">{studioRatioLabel(ratio)}</span>
                      </div>
                    )}
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Durasi</span>
                      <span className="font-medium">{stDurasiLabel}{stCombo.resolution ? ` · ${stCombo.resolution}` : ''}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Lampiran</span>
                      <span className="font-medium">
                        {stCounts.images} foto{stLimits.maxVideos > 0 ? `, ${stCounts.videos} video` : ''}{stLimits.maxAudios > 0 ? `, ${stCounts.audios} audio` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Biaya</span>
                      <span className="font-medium text-primary">{user?.role === 'admin' ? 'Admin — gratis' : stHargaPasti ? formatRp(stCombo.price) : `mulai ${formatRp(stCombo.price)}`}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <div className="mb-1 text-xs text-muted-foreground">Prompt</div>
                    <div className="max-h-24 overflow-y-auto break-words text-sm">
                      {prompt.trim() || '(tanpa prompt)'}
                    </div>
                  </div>
                </div>
                <div className="mt-5 flex gap-3">
                  <Button variant="outline" className="flex-1" onClick={() => setShowPreview(false)}>
                    Batal
                  </Button>
                  <Button className="flex-1" onClick={() => { setShowPreview(false); handleGenerate() }}>
                    <Rocket className="h-4 w-4" /> Generate Sekarang
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

                  {isMullerUx && (
        <div id="muller-ux" className="space-y-4">
          <Section
            title="3 · Pilih Model AI"
            sub="Ketuk satu kartu model. Modelnya datang dari katalog live Muller dan dikelompokkan per keluarga; harga di kartu adalah harga mulai model itu — harga persisnya mengikuti cara pakai, durasi, dan resolusi yang kamu pilih, dan totalnya selalu tampil sebelum generate. Tanda ± berarti harga perkiraan."
          >
            {!authToken ? (
              <p className="rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center text-sm text-muted-foreground">
                Login dulu untuk memakai ARKX Muller — katalog model live dan saldo Rupiahmu dimuat setelah login. Atau pilih layanan lain di langkah 2.
              </p>
            ) : mullerCatalogStatus === 'loading' || mullerCatalogStatus === 'idle' ? (
              <p className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" /> Memuat katalog model live Muller…
              </p>
            ) : mullerCatalogStatus === 'error' ? (
              <div className="rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center">
                <p className="text-sm text-muted-foreground">
                  Katalog model Muller belum bisa dimuat. Coba lagi sebentar lagi, atau pilih layanan lain di langkah 2 supaya tetap bisa generate.
                </p>
                <Button size="sm" variant="outline" className="mt-3 min-h-[44px]" onClick={() => setMullerCatalogTick((v) => v + 1)}>
                  Coba muat katalog lagi
                </Button>
              </div>
            ) : mullerCatalog.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center">
                <p className="text-sm text-muted-foreground">
                  Katalog live Muller sedang tidak menyediakan model video. Coba muat lagi sebentar lagi, atau pilih layanan lain di langkah 2.
                </p>
                <Button size="sm" variant="outline" className="mt-3 min-h-[44px]" onClick={() => setMullerCatalogTick((v) => v + 1)}>
                  Coba muat katalog lagi
                </Button>
              </div>
            ) : (
              <>
                <div className="mb-3">
                  <Label>Cari model</Label>
                  <input
                    type="search"
                    value={muSearch}
                    onChange={(e) => setMuSearch(e.target.value)}
                    placeholder="Ketik nama model, mis. Kling, Seedance, Wan, Veo, murah..."
                    aria-label="Cari model ARKX Muller"
                    className="min-h-[48px] w-full rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm outline-none transition focus:border-primary/60"
                  />
                </div>
                <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Saring model menurut kebutuhan">
                  {MULLER_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={muFilter === f.id}
                      onClick={() => setMuFilter(f.id)}
                      className={`min-h-[44px] rounded-full border-2 px-3.5 py-1.5 text-[12px] font-semibold transition ${muFilter === f.id ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                {muGroups.map((group) => {
                  const groupModels = group.models.filter((m) => mullerUxCocok(m, muSearch, muFilter))
                  if (groupModels.length === 0) return null
                  return (
                    <div key={group.key} className="mb-4 last:mb-0">
                      <div className="text-sm font-bold">{group.label}</div>
                      <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">{group.desc}</p>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3" role="group" aria-label={group.label}>
                        {groupModels.map((m) => {
                          const active = m.id === muMeta?.id
                          return (
                            <button
                              key={m.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => pilihMuModel(m.id)}
                              className={`flex min-h-[118px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                                active
                                  ? 'border-primary bg-primary/5 shadow-sm'
                                  : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                              }`}
                            >
                              <span className="flex items-start gap-2">
                                <span className="min-w-0 flex-1">
                                  <span className="block text-[15px] font-bold leading-snug">{m.label}</span>
                                  <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{m.pembeda}</span>
                                </span>
                                {active && (
                                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipakai">
                                    <Check className="h-3.5 w-3.5" />
                                  </span>
                                )}
                              </span>
                              <span className="mt-2 flex flex-wrap gap-1">
                                {mullerUxInputBadges(m).map((b) => (
                                  <span key={b} className="rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">{b}</span>
                                ))}
                              </span>
                              <span className={`mt-auto pt-2 text-[12px] font-semibold ${active ? 'text-foreground' : 'text-muted-foreground'}`}>
                                {active ? '✓ Sedang dipakai · ' : ''}
                                {m.minPrice > 0
                                  ? m.minPrice === m.maxPrice
                                    ? `Biaya ${m.estimate ? '±' : ''}${formatRp(m.minPrice)} per generate`
                                    : `Biaya mulai ${m.estimate ? '±' : ''}${formatRp(m.minPrice)} per generate`
                                  : 'Harga mengikuti katalog live saat generate'}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
                {muGroups.every((g) => g.models.every((m) => !mullerUxCocok(m, muSearch, muFilter))) && (
                  <p className="rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-5 text-center text-sm text-muted-foreground">
                    Tidak ada model yang cocok. Hapus kata pencarian / ganti saringannya untuk melihat semua {mullerCatalog.length} model katalog live.
                  </p>
                )}
              </>
            )}
          </Section>

          <Section
            title="4 · Kebutuhan model ini"
            sub={muMeta ? `Cara pakai ${muMeta.label} — siapkan ini dulu, baru lampirkan di langkah 6.` : 'Pilih model dulu di langkah 3 — kebutuhan modelnya tampil di sini.'}
          >
            {!muMeta || !muLimits ? (
              <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                Belum ada model terpilih. Selesaikan langkah 3 dulu.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {mullerUxInputBadges(muMeta).map((b) => (
                    <span key={b} className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium">{b}</span>
                  ))}
                  <span className="rounded-full border border-border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                    {muMeta.minPrice > 0
                      ? muMeta.minPrice === muMeta.maxPrice
                        ? `Biaya ${muMeta.estimate ? '±' : ''}${formatRp(muMeta.minPrice)} per generate`
                        : `Biaya mulai ${muMeta.estimate ? '±' : ''}${formatRp(muMeta.minPrice)} per generate`
                      : 'Harga mengikuti katalog live saat generate'}
                  </span>
                </div>
                <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
                  {mullerUxCaraPakai(muMeta, muMode).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                {muMeta.modes.length > 1 && (
                  <div className="mt-4">
                    <Label>Pilih cara pakai model ini</Label>
                    <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label={`Cara pakai ${muMeta.label}`}>
                      {muMeta.modes.map((modeSpec) => {
                        const mm = mullerUxModeMetaOf(muMeta, modeSpec.mode)
                        const aktif = modeSpec.mode === muMode
                        const hargaMode = mullerUxModeMinPrice(muMeta, modeSpec.mode)
                        return (
                          <button
                            key={modeSpec.mode}
                            type="button"
                            aria-pressed={aktif}
                            onClick={() => pilihMuMode(modeSpec.mode)}
                            className={`flex min-h-[104px] flex-col rounded-2xl border-2 p-3.5 text-left transition-all ${
                              aktif
                                ? 'border-primary bg-primary/5 shadow-sm'
                                : 'border-border bg-card/30 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/60'
                            }`}
                          >
                            <span className="flex items-start gap-2">
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-bold leading-snug">{mm.labelId}</span>
                                {mm.labelKatalog !== mm.labelId && (
                                  <span className="block text-[10px] text-muted-foreground">{mm.labelKatalog}</span>
                                )}
                              </span>
                              {aktif && (
                                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Cara pakai sedang dipakai">
                                  <Check className="h-3 w-3" />
                                </span>
                              )}
                            </span>
                            <span className="mt-2 block text-[11px] leading-relaxed text-muted-foreground">{mm.desc}</span>
                            <span className={`mt-auto pt-2 text-[11px] font-semibold ${aktif ? 'text-foreground' : 'text-muted-foreground'}`}>
                              {aktif ? '✓ Cara ini yang dipakai · ' : ''}{mullerUxModeButuh(muMeta, modeSpec.mode)}
                              {hargaMode > 0 ? ` · mulai ${muMeta.estimate ? '±' : ''}${formatRp(hargaMode)}` : ''}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </Section>

          <Section
            title="5 · Atur ukuran & durasi"
            sub="Hanya pilihan yang benar-benar diberikan katalog live untuk model ini yang ditampilkan. Harga mengikuti durasi & resolusi yang dipilih."
          >
            {!muMeta || !muLimits ? (
              <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                Belum ada model terpilih. Selesaikan langkah 3 dulu.
              </p>
            ) : (
              <div className="space-y-4">
                <div>
                  <Label>Bentuk video</Label>
                  {muMeta.aspects.length === 0 ? (
                    <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                      Bentuk video <b className="text-foreground">mengikuti model katalog live</b> — tidak perlu diatur untuk model ini.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2" role="group" aria-label={`Rasio video ${muMeta.label}`}>
                      <button
                        type="button"
                        aria-pressed={mullerAspect === ''}
                        onClick={() => setMullerAspect('')}
                        className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${mullerAspect === '' ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                      >
                        <span className="block text-sm font-semibold">Default model</span>
                        <span className="block text-[11px] text-muted-foreground">Mengikuti bawaan katalog</span>
                      </button>
                      {muMeta.aspects.map((r) => (
                        <button
                          key={r}
                          type="button"
                          aria-pressed={mullerAspect === r}
                          onClick={() => setMullerAspect(r)}
                          className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${mullerAspect === r ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                        >
                          <span className="block text-sm font-semibold">{mullerUxRatioLabel(r)}</span>
                          <span className="block text-[11px] text-muted-foreground">{mullerUxRatioHint(r)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <Label>Durasi &amp; kualitas</Label>
                  {(() => {
                    const opts = mullerUxModeOptions(muMeta, muMode)
                    if (opts.durations.length === 0 && opts.resolutions.length === 0) {
                      return (
                        <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                          Durasi dan resolusi <b className="text-foreground">mengikuti model katalog live</b> — tidak ada pilihan yang perlu diatur.
                          {muHarga.price > 0 ? <> Biaya {muHarga.estimate ? '±' : ''}{formatRp(muHarga.price)}.</> : null}
                        </p>
                      )
                    }
                    return (
                      <div className="space-y-3">
                        {opts.resolutions.length > 1 ? (
                          <div className="flex flex-wrap gap-2" role="group" aria-label={`Resolusi video ${muMeta.label}`}>
                            {opts.resolutions.map((res) => {
                              const h = mullerUxHarga(muMeta, muMode, mullerDurationEff, res)
                              return (
                                <button
                                  key={res}
                                  type="button"
                                  aria-pressed={mullerResolutionEff === res}
                                  onClick={() => setMullerResolution(res)}
                                  className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${mullerResolutionEff === res ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                                >
                                  <span className="block text-sm font-semibold">{res}</span>
                                  <span className="block text-[11px] text-muted-foreground">
                                    {h.price > 0 ? `${h.estimate ? '±' : ''}${formatRp(h.price)}` : ''}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        ) : opts.resolutions.length === 1 ? (
                          <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                            Resolusi <b className="text-foreground">{opts.resolutions[0]}</b> — terkunci untuk mode ini, tidak bisa diubah.
                          </p>
                        ) : null}
                        {opts.durations.length > 1 ? (
                          <div className="flex flex-wrap gap-2" role="group" aria-label={`Durasi video ${muMeta.label}`}>
                            {opts.durations.map((d) => {
                              const h = mullerUxHarga(muMeta, muMode, d, mullerResolutionEff)
                              return (
                                <button
                                  key={d}
                                  type="button"
                                  aria-pressed={mullerDurationEff === d}
                                  onClick={() => setMullerDuration(String(d))}
                                  className={`min-h-[52px] rounded-xl border-2 px-3.5 py-2 text-left transition ${mullerDurationEff === d ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card/30 text-muted-foreground hover:border-primary/40'}`}
                                >
                                  <span className="block text-sm font-semibold">{d} detik</span>
                                  <span className="block text-[11px] text-muted-foreground">
                                    {mullerResolutionEff ? `${mullerResolutionEff} · ` : ''}{h.price > 0 ? `${h.estimate ? '±' : ''}${formatRp(h.price)}` : ''}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        ) : opts.durations.length === 1 ? (
                          <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                            Durasi <b className="text-foreground">{opts.durations[0]} detik</b>
                            {mullerResolutionEff ? <> · <b className="text-foreground">{mullerResolutionEff}</b></> : null}
                            {' '}— terkunci untuk mode ini, tidak bisa diubah.
                            {muHarga.price > 0 ? <> Biaya {muHarga.estimate ? '±' : ''}{formatRp(muHarga.price)}.</> : null}
                          </p>
                        ) : null}
                      </div>
                    )
                  })()}
                </div>
              </div>
            )}
          </Section>

          <Section
            title="6 · Lampirkan"
            sub={!muMeta || !muLimits
              ? 'Pilih model dulu di langkah 3 — lampirannya mengikuti kebutuhan model itu.'
              : muLimits.maxImages === 0 && muLimits.maxVideos === 0 && muLimits.maxAudios === 0
                ? `${muMeta.label} mode ${mullerUxModeMetaOf(muMeta, muMode).labelId} tidak perlu upload — langsung tulis prompt di langkah 7.`
                : `${muMeta.label} mode ${mullerUxModeMetaOf(muMeta, muMode).labelId}: ${mullerUxModeButuh(muMeta, muMode)}. Tombol Tambah benar-benar menambah, bukan mengganti.`}
          >
            {!muMeta || !muLimits ? (
              <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                Belum ada model terpilih. Selesaikan langkah 3 dulu.
              </p>
            ) : muLimits.maxImages === 0 && muLimits.maxVideos === 0 && muLimits.maxAudios === 0 ? (
              <p className="rounded-xl border border-border bg-background/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                Mode ini <b className="text-foreground">tidak perlu upload</b>. Lanjut ke langkah 7 untuk menulis prompt.
              </p>
            ) : (
              <div className="space-y-4">
                {muLimits.maxImages > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        📷 FOTO {muCounts.images}/{muLimits.maxImages}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {muLimits.minImages === 0
                          ? `Opsional maks ${muLimits.maxImages} foto`
                          : muLimits.maxImages === 1
                            ? 'Wajib tepat 1 foto'
                            : muLimits.minImages === muLimits.maxImages
                              ? `Wajib tepat ${muLimits.maxImages} foto`
                              : `Wajib ${muLimits.minImages}–${muLimits.maxImages} foto`} · JPG / PNG / WEBP
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {mullerImages.map((it, i) => (
                        <div key={`${it.file.name}-${i}`} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-black/40">
                          <img src={it.url} alt={`Foto ${i + 1}`} className="h-full w-full object-cover" />
                          <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            Foto {i + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => setMullerImages((prev) => prev.filter((_, x) => x !== i))}
                            aria-label={`Hapus foto ${i + 1}`}
                            className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                          >×</button>
                        </div>
                      ))}
                      {muCounts.images < muLimits.maxImages && (
                        <label className="grid aspect-square cursor-pointer place-items-center rounded-xl border border-dashed border-primary/50 bg-primary/5 text-center transition hover:border-primary/70">
                          <span>
                            <span className="block text-3xl leading-none">+</span>
                            <span className="mt-1 block text-[10px] text-muted-foreground">Tambah foto</span>
                          </span>
                          <input
                            type="file" accept="image/*" multiple={muLimits.maxImages > 1} hidden
                            aria-label="Tambah foto"
                            onChange={(e) => { handleMuAttach('image', e.target.files); e.target.value = '' }}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {muLimits.maxVideos > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        🎬 VIDEO REFERENSI {muCounts.videos}/{muLimits.maxVideos}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {muLimits.video === 'required' ? 'Wajib 1 video' : 'Opsional maks 1 video'}
                        {muLimits.videoMaxSeconds ? ` · maks ${muLimits.videoMaxSeconds} dtk` : ''}
                        {muLimits.videoMinSeconds ? ` · min ${muLimits.videoMinSeconds} dtk` : ''} · MP4 / WEBM / MOV
                      </span>
                    </div>
                    {mullerVideo ? (
                      <div className="relative aspect-video overflow-hidden rounded-xl border border-border bg-black/40">
                        <video src={mullerVideo.url} className="h-full w-full object-cover" controls />
                        <span className="absolute bottom-1 left-1 max-w-[80%] truncate rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          Video 1 · {mullerVideo.file.name}{mullerMediaDurasi.video ? ` · ${Math.round(mullerMediaDurasi.video)} dtk` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => { setMullerVideo(null); setMullerMediaDurasi((x) => ({ ...x, video: undefined })) }}
                          aria-label="Hapus video referensi"
                          className="absolute right-1 top-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                        >×</button>
                      </div>
                    ) : (
                      <label className="grid aspect-video cursor-pointer place-items-center rounded-xl border border-dashed border-primary/50 bg-primary/5 px-4 text-center transition hover:border-primary/70">
                        <span>
                          <span className="block text-3xl leading-none">+</span>
                          <span className="mt-1 block text-[11px] text-muted-foreground">Tambah video referensi</span>
                        </span>
                        <input
                          type="file" accept="video/*" hidden
                          aria-label="Tambah video referensi"
                          onChange={(e) => { handleMuAttach('video', e.target.files); e.target.value = '' }}
                        />
                      </label>
                    )}
                  </div>
                )}

                {muLimits.maxAudios > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        🎵 AUDIO REFERENSI {muCounts.audios}/{muLimits.maxAudios}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {muLimits.audio === 'required' ? 'Wajib 1 audio' : 'Opsional maks 1 audio'}
                        {muLimits.audioMaxSeconds ? ` · maks ${muLimits.audioMaxSeconds} dtk` : ''} · MP3 / WAV / M4A
                      </span>
                    </div>
                    {mullerAudio ? (
                      <div className="relative rounded-xl border border-border bg-card/40 px-3 py-2.5">
                        <div className="truncate pr-10 text-xs">{mullerAudio.file.name}{mullerMediaDurasi.audio ? ` · ${Math.round(mullerMediaDurasi.audio)} dtk` : ''}</div>
                        <audio src={mullerAudio.url} controls className="mt-1.5 w-full" />
                        <button
                          type="button"
                          onClick={() => { setMullerAudio(null); setMullerMediaDurasi((x) => ({ ...x, audio: undefined })) }}
                          aria-label="Hapus audio referensi"
                          className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-base leading-none text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                        >×</button>
                      </div>
                    ) : (
                      <label className="block cursor-pointer rounded-xl border border-dashed border-primary/50 bg-primary/5 px-4 py-3 text-center transition hover:border-primary/70">
                        <span className="block text-sm">Tap untuk upload <b>audio referensi</b></span>
                        <span className="block text-[11px] text-muted-foreground">MP3 / WAV / M4A · maks 1 file</span>
                        <input
                          type="file" accept="audio/*" hidden
                          aria-label="Tambah audio referensi"
                          onChange={(e) => { handleMuAttach('audio', e.target.files); e.target.value = '' }}
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>
            )}
          </Section>

          <Section
            title="7 · Tulis perintah (prompt)"
            sub={!muMeta || !muLimits
              ? 'Pilih model dulu di langkah 3.'
              : muLimits.prompt === 'required'
                ? 'Prompt wajib diisi untuk mode ini — jelaskan video yang kamu mau.'
                : muLimits.prompt === 'not_used'
                  ? 'Mode ini tidak memakai prompt — boleh langsung ke langkah 8.'
                  : 'Prompt boleh dikosongkan untuk mode ini — isi bila mau mengarahkan hasil videonya.'}
          >
            <div className="flex items-center justify-between gap-2">
              <Label>{muLimits?.prompt === 'required' ? 'Deskripsi video yang kamu mau' : 'Deskripsi video (boleh dikosongkan)'}</Label>
              {muMeta && (
                <span className="text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                  {prompt.length.toLocaleString('id-ID')}/{muMeta.promptMax.toLocaleString('id-ID')}
                </span>
              )}
            </div>
            <Textarea
              rows={6}
              className="min-h-[160px] resize-y text-[15px] leading-relaxed"
              placeholder={muMeta?.promptPlaceholder || 'Contoh: perempuan tersenyum sambil berjalan di pantai saat matahari terbenam, kamera bergerak pelan mendekat, suasana hangat...'}
              value={prompt}
              maxLength={muMeta?.promptMax}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Section>

          <Section
            title="8 · Periksa & buat video"
            sub="Cek ringkasannya dulu. Kalau sudah benar, klik Buat Video."
          >
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-sm" aria-live="polite">
              <span className="text-muted-foreground">
                {muMeta && muLimits ? (
                  <>
                    Kamu memakai: <b className="text-foreground">ARKX Muller · {muMeta.label}</b>
                    {' '}· {mullerUxModeMetaOf(muMeta, muMode).labelId}
                    {' '}· durasi {muDurasiLabel}
                    {mullerResolutionEff ? <> · {mullerResolutionEff}</> : null}
                    {mullerAspect ? <> · {mullerUxRatioLabel(mullerAspect)}</> : null}
                    {' '}· lampiran {muCounts.images} foto
                    {muLimits.maxVideos > 0 ? `, ${muCounts.videos} video` : ''}
                    {muLimits.maxAudios > 0 ? `, ${muCounts.audios} audio` : ''}
                    {' '}· Biaya <b className="text-foreground">{muHarga.price > 0 ? `${muHarga.estimate ? '±' : ''}${formatRp(muHarga.price)}${muHarga.estimate ? ' (perkiraan)' : ''}` : 'mengikuti katalog live saat generate'}</b>
                  </>
                ) : (
                  <>Belum ada model terpilih — selesaikan langkah 3 dulu.</>
                )}
                {user?.role === 'admin'
                  ? <> · <b className="text-success">Admin — gratis</b></>
                  : authToken
                    ? <>{' '}· Saldo Muller kamu {mullerSaldo ? formatRp(mullerSaldo.balance) : '…'}{mullerSaldo && muHarga.price > 0 ? `, sisa setelah generate ${formatRp(Math.max(0, mullerSaldo.balance - muHarga.price))}` : ''}</>
                    : <> · login dulu untuk memakai ARKX Muller</>}
                {muSaldoKurang && (
                  <>
                    {' '}· <b className="text-warning">saldo belum cukup</b>{' '}
                    <a href="/topup/muller" className="font-semibold text-primary hover:underline">Top up saldo Muller →</a>
                  </>
                )}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={() => setShowPreview(true)}
                disabled={generating || !muMeta || !!muValidationError || muSaldoKurang || !authToken}
                className="w-full sm:w-auto"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sedang membuat…
                  </>
                ) : (
                  <>
                    <Rocket className="h-4 w-4" />
                    Buat Video{muHarga.price > 0 ? ` · ${muHarga.estimate ? '±' : ''}${formatRp(muHarga.price)}` : ''}
                  </>
                )}
              </Button>
              {!authToken && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Login dulu untuk memakai ARKX Muller.</span>
              ) : mullerCatalogStatus === 'loading' && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Katalog model live sedang dimuat — tunggu sebentar.</span>
              ) : mullerCatalogStatus === 'error' && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Katalog model belum bisa dimuat — coba lagi di langkah 3, atau pilih layanan lain di langkah 2.</span>
              ) : !muMeta && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Pilih model dulu di langkah 3.</span>
              ) : muValidationError && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Belum bisa dibuat: {muValidationError}</span>
              ) : muSaldoKurang && !generating ? (
                <span className="text-xs text-warning" role="status">
                  ⚠️ Saldo ARKX Muller belum cukup ({mullerSaldo ? formatRp(mullerSaldo.balance) : '…'}, butuh {muHarga.estimate ? '±' : ''}{formatRp(muHarga.price)}).{' '}
                  <a href="/topup/muller" className="font-semibold text-primary hover:underline">Top up dulu →</a>
                </span>
              ) : null}
            </div>

            {status.show && (
              <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span>{status.text}</span>
                  <span className="font-mono text-muted-foreground">{status.time}</span>
                </div>
                <div role="progressbar" aria-label="Kemajuan pembuatan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.pct} className="h-1 overflow-hidden rounded-full bg-border">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${status.pct}%` }}
                  />
                </div>
                {!generating && status.pct === 100 && results.length > 0 && (
                  <Button size="sm" className="mt-3 w-full" onClick={handleGenerate}>
                    <Rocket className="h-4 w-4" /> Generate Lagi
                  </Button>
                )}
              </div>
            )}
          </Section>

          {showPreview && muMeta && muLimits && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm" onClick={() => setShowPreview(false)}>
              <div className="w-[min(480px,92%)] rounded-2xl border border-border bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold">Konfirmasi Generate</h3>
                  <button onClick={() => setShowPreview(false)} className="rounded-lg p-1 transition hover:bg-muted">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-3 text-sm">
                  <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3">
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Layanan</span>
                      <span className="font-medium">ARKX Muller</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Model AI</span>
                      <span className="font-medium">{muMeta.label}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Cara pakai</span>
                      <span className="font-medium">{mullerUxModeMetaOf(muMeta, muMode).labelId}</span>
                    </div>
                    {mullerAspect && (
                      <div className="flex justify-between gap-3">
                        <span className="text-muted-foreground">Bentuk</span>
                        <span className="font-medium">{mullerUxRatioLabel(mullerAspect)}</span>
                      </div>
                    )}
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Durasi</span>
                      <span className="font-medium">{muDurasiLabel}{mullerResolutionEff ? ` · ${mullerResolutionEff}` : ''}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Lampiran</span>
                      <span className="font-medium">
                        {muCounts.images} foto{muLimits.maxVideos > 0 ? `, ${muCounts.videos} video` : ''}{muLimits.maxAudios > 0 ? `, ${muCounts.audios} audio` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Biaya</span>
                      <span className="font-medium text-primary">{user?.role === 'admin' ? 'Admin — gratis' : muHarga.price > 0 ? `${muHarga.estimate ? '±' : ''}${formatRp(muHarga.price)}${muHarga.estimate ? ' (perkiraan)' : ''}` : 'mengikuti katalog live'}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <div className="mb-1 text-xs text-muted-foreground">Prompt</div>
                    <div className="max-h-24 overflow-y-auto break-words text-sm">
                      {prompt.trim() || '(tanpa prompt)'}
                    </div>
                  </div>
                </div>
                <div className="mt-5 flex gap-3">
                  <Button variant="outline" className="flex-1" onClick={() => setShowPreview(false)}>
                    Batal
                  </Button>
                  <Button className="flex-1" onClick={() => { setShowPreview(false); handleGenerate() }}>
                    <Rocket className="h-4 w-4" /> Generate Sekarang
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {!isOmniNxbot && !isSvLabs && !isPsbot && !isDrghiUx && !isStudioUx && !isMullerUx && !isSd25Premium && (
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3 [&>*]:min-w-[64px] sm:gap-5">
            {(provider === 'createpulse' || model === 'seedance-mini') ? (
              /* CreatePulse / Seedance Mini: Frames & References */
              <Section title="3 · Unggah Foto" sub="Foto awal, foto akhir, dan gambar referensi (opsional)">
                <input ref={startFrameRef} type="file" accept="image/*" hidden onChange={(e) => handleStartFrameChange(e.target.files)} />
                <input ref={endFrameRef} type="file" accept="image/*" hidden onChange={(e) => handleEndFrameChange(e.target.files)} />
                <input ref={refInputRef} type="file" accept="image/*" multiple hidden onChange={(e) => handleRefChange(e.target.files)} />
                <div className="grid grid-cols-3 gap-3 [&>*]:min-w-[64px]">
                  {/* Start Frame */}
                  <div>
                    <div className="text-[11px] text-muted-foreground mb-1.5 text-center">Start*</div>
                    {startFrameUrl ? (
                      <div className="relative aspect-square rounded-xl overflow-hidden border border-border">
                        <img src={startFrameUrl} alt="Start" className="w-full h-full object-cover" />
                        <button onClick={() => { setStartFrameFile(null); setStartFrameUrl(null) }} className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ) : (
                      <button onClick={() => startFrameRef.current?.click()} className="w-full aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition">
                        <div className="text-center">
                          <div className="text-lg">+</div>
                          <div className="text-[10px] text-muted-foreground">Start*</div>
                        </div>
                      </button>
                    )}
                  </div>

                  {/* End Frame */}
                  <div>
                    <div className="text-[11px] text-muted-foreground mb-1.5 text-center">End</div>
                    {endFrameUrl ? (
                      <div className="relative aspect-square rounded-xl overflow-hidden border border-border">
                        <img src={endFrameUrl} alt="End" className="w-full h-full object-cover" />
                        <button onClick={() => { setEndFrameFile(null); setEndFrameUrl(null) }} className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ) : (
                      <button onClick={() => endFrameRef.current?.click()} className="w-full aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition">
                        <div className="text-center">
                          <div className="text-lg">+</div>
                          <div className="text-[10px] text-muted-foreground">End</div>
                        </div>
                      </button>
                    )}
                  </div>

                  {/* References */}
                  <div>
                    <div className="text-[11px] text-muted-foreground mb-1.5 text-center">Ref*</div>
                    {refUrls.length > 0 ? (
                      <div className="space-y-2">
                        {refUrls.map((url, i) => (
                          <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-border">
                            <img src={url} alt={`Ref ${i + 1}`} className="w-full h-full object-cover" />
                            <button onClick={() => removeRef(i)} className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                          </div>
                        ))}
                        {refFiles.length < 4 && (
                          <button onClick={() => refInputRef.current?.click()} className="w-full aspect-square rounded-xl border border-dashed border-primary/40 bg-primary/5 grid place-items-center hover:border-primary/60 transition">
                            <div className="text-center">
                              <div className="text-lg">+</div>
                              <div className="text-[10px] text-muted-foreground">Add more</div>
                            </div>
                          </button>
                        )}
                      </div>
                    ) : (
                      <button onClick={() => refInputRef.current?.click()} className="w-full aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition">
                        <div className="text-center">
                          <div className="text-lg">+</div>
                          <div className="text-[10px] text-muted-foreground">Ref*</div>
                        </div>
                      </button>
                    )}
                  </div>
                </div>
              </Section>
            ) : isMuller ? (
              <Section
                title="3 · Unggah Foto/Video — ARKX Muller"
                sub={`${mullerModeSpec?.label || 'Video'} · ${mullerModeSpec ? (mullerModeSpec.images.max === 0 ? 'tanpa foto' : `${mullerModeSpec.images.min}-${mullerModeSpec.images.max} foto`) : ''}${mullerModeSpec?.video.required ? ' · video referensi wajib' : mullerModeSpec && mullerModeSpec.video.maxSeconds > 0 ? ' · video referensi opsional' : ''}${mullerModeSpec?.audio.required ? ' · audio referensi wajib' : mullerModeSpec && mullerModeSpec.audio.maxSeconds > 0 ? ' · audio referensi opsional' : ''} · harga live Muller per video`}
              >
                {mullerObj && mullerModes(mullerObj).length > 1 && (
                  <div className="mb-3">
                    <Label>Mode</Label>
                    <Select
                      value={mullerModeSpec?.mode || ''}
                      onChange={(e) => {
                        const modeBaru = e.target.value
                        setMullerMode(modeBaru)
                        setMullerDuration('')
                        setMullerResolution('')
                        // Media milik mode lama tidak boleh terbawa ke mode baru:
                        // buang yang tidak didukung (video/audio) & batasi foto.
                        const specBaru = mullerModeMeta(mullerObj, modeBaru)
                        if (specBaru) {
                          setMullerImages((prev) => (specBaru.images.max === 0 ? [] : prev.slice(0, specBaru.images.max)))
                          if (!specBaru.video.required && specBaru.video.maxSeconds === 0) setMullerVideo(null)
                          if (!specBaru.audio.required && specBaru.audio.maxSeconds === 0) setMullerAudio(null)
                          setMullerMediaDurasi({})
                        }
                      }}
                      options={mullerModes(mullerObj).map((mm) => ({ value: mm.mode, label: mm.label }))}
                    />
                  </div>
                )}
                {(mullerModeOpts.durations.length > 0 || mullerModeOpts.resolutions.length > 0 || (mullerMetaAll?.aspects.length ?? 0) > 0) && (
                  <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {mullerModeOpts.durations.length > 0 && (
                      <div>
                        <Label>Durasi (detik)</Label>
                        <Select
                          value={String(mullerDurationEff ?? '')}
                          onChange={(e) => setMullerDuration(e.target.value)}
                          options={mullerModeOpts.durations.map((d) => ({ value: String(d), label: `${d} dtk · ~${formatRp(mullerVariantPrice(mullerObj, mullerModeSpec?.mode, d, mullerResolutionEff))}` }))}
                        />
                        {mullerModeOpts.durations.length === 1 && (
                          <p className="mt-1 text-[11px] text-muted-foreground">Model ini memakai durasi tetap {mullerModeOpts.durations[0]} dtk.</p>
                        )}
                      </div>
                    )}
                    {mullerModeOpts.resolutions.length > 0 && (
                      <div>
                        <Label>Resolusi</Label>
                        <Select
                          value={mullerResolutionEff || ''}
                          onChange={(e) => setMullerResolution(e.target.value)}
                          options={mullerModeOpts.resolutions.map((r) => ({ value: r, label: r }))}
                        />
                      </div>
                    )}
                    {(mullerMetaAll?.aspects.length ?? 0) > 0 && (
                      <div>
                        <Label>Aspek Rasio</Label>
                        <Select
                          value={mullerAspect}
                          onChange={(e) => setMullerAspect(e.target.value)}
                          options={[{ value: '', label: 'Default model' }, ...(mullerMetaAll?.aspects || []).map((a) => ({ value: a, label: a }))]}
                        />
                      </div>
                    )}
                  </div>
                )}
                {mullerModeSpec && mullerModeSpec.images.max > 0 ? (
                  <div>
                    <div className="text-[11px] text-muted-foreground mb-1.5">
                      🖼️ Foto ({mullerModeSpec.images.min}-{mullerModeSpec.images.max}{mullerModeSpec.images.min > 0 ? ', wajib' : ', opsional'})
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {mullerImages.map((it, i) => (
                        <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-border">
                          <img src={it.url} alt={`foto ${i + 1}`} className="w-full h-full object-cover" />
                          <button type="button" onClick={() => setMullerImages((prev) => prev.filter((_, x) => x !== i))} aria-label="Hapus foto" className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                        </div>
                      ))}
                      {mullerImages.length < mullerModeSpec.images.max && (
                        <label className="aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition cursor-pointer text-center px-2">
                          <div>
                            <div className="text-2xl">➕</div>
                            <div className="text-[10px] mt-0.5">Tambah ({mullerImages.length}/{mullerModeSpec.images.max})</div>
                          </div>
                          <input
                            type="file" accept="image/*" multiple={mullerModeSpec.images.max > 1} hidden
                            onChange={(e) => {
                              const fs = Array.from(e.target.files || [])
                              setMullerImages((prev) => [...prev, ...fs.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, mullerModeSpec.images.max))
                              e.target.value = ''
                            }}
                          />
                        </label>
                      )}
                    </div>
                    {mullerImages.length === 0 && (
                      <p className="text-[11px] text-muted-foreground mt-1.5">Tap kotak + untuk upload foto{mullerModeSpec.images.min > 0 ? ' (wajib)' : ''} — JPG / PNG / WEBP.</p>
                    )}
                  </div>
                ) : (
                  <div className="aspect-[9/16] rounded-2xl border border-dashed border-border/60 bg-card/20 grid place-items-center text-center px-4">
                    <div><div className="text-3xl">✍️</div><div className="text-sm mt-1 text-muted-foreground">Mode ini tanpa foto — teks saja</div></div>
                  </div>
                )}
                {mullerModeSpec && (mullerModeSpec.video.required || mullerModeSpec.video.maxSeconds > 0) && (
                  <div className="mt-3">
                    <div className="text-[11px] text-muted-foreground mb-1.5">
                      🎬 Video Referensi ({mullerModeSpec.video.required ? 'wajib 1' : 'opsional'}{mullerModeSpec.video.maxSeconds ? `, maks ${mullerModeSpec.video.maxSeconds} dtk` : ''}{mullerModeSpec.video.minSeconds ? `, min ${mullerModeSpec.video.minSeconds} dtk` : ''})
                    </div>
                    {mullerVideo ? (
                      <div className="relative aspect-video rounded-2xl overflow-hidden border border-border">
                        <video src={mullerVideo.url} className="w-full h-full object-cover" controls />
                        <button type="button" onClick={() => setMullerVideo(null)} aria-label="Hapus video" className="absolute top-2 right-2 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ) : (
                      <label className="w-full aspect-video rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4 cursor-pointer">
                        <div>
                          <div className="text-3xl">🎬</div>
                          <div className="text-sm mt-1">Tap untuk upload <b>video referensi</b></div>
                          <div className="text-[11px] text-muted-foreground">MP4 / WEBM / MOV — gerakan & gaya ikut video ini</div>
                        </div>
                        <input
                          type="file" accept="video/*" hidden
                          onChange={async (e) => {
                            const f = e.target.files?.[0]
                            e.target.value = ''
                            if (!f) return
                            const maks = mullerModeSpec?.video.maxSeconds || 0
                            const min = mullerModeSpec?.video.minSeconds || 0
                            const d = await deteksiDurasiMedia(f)
                            if (maks && d && d > maks + 0.5) {
                              addToast(`Video referensi ${Math.round(d)} dtk melebihi batas mode ini (maks ${maks} dtk)`, 'error')
                              return
                            }
                            if (min && d && d + 0.5 < min) {
                              addToast(`Video referensi ${Math.round(d)} dtk terlalu pendek untuk mode ini (min ${min} dtk)`, 'error')
                              return
                            }
                            setMullerVideo({ file: f, url: URL.createObjectURL(f) })
                            setMullerMediaDurasi((x) => ({ ...x, video: d ?? undefined }))
                          }}
                        />
                      </label>
                    )}
                  </div>
                )}
                {mullerModeSpec && (mullerModeSpec.audio.required || mullerModeSpec.audio.maxSeconds > 0) && (
                  <div className="mt-3">
                    <div className="text-[11px] text-muted-foreground mb-1.5">
                      🎵 Audio Referensi ({mullerModeSpec.audio.required ? 'wajib 1' : `opsional${mullerModeSpec.audio.maxSeconds ? `, maks ${mullerModeSpec.audio.maxSeconds} dtk` : ''}`})
                    </div>
                    {mullerAudio ? (
                      <div className="relative rounded-2xl border border-border bg-card/40 px-3 py-2.5">
                        <div className="text-xs truncate pr-10">{mullerAudio.file.name}{mullerMediaDurasi.audio ? ` · ${Math.round(mullerMediaDurasi.audio)} dtk` : ''}</div>
                        <audio src={mullerAudio.url} controls className="w-full mt-1.5" />
                        <button type="button" onClick={() => setMullerAudio(null)} aria-label="Hapus audio" className="absolute top-2 right-2 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ) : (
                      <label className="w-full rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4 py-5 cursor-pointer">
                        <div>
                          <div className="text-2xl">🎵</div>
                          <div className="text-sm mt-1">Tap untuk upload <b>audio referensi</b></div>
                          <div className="text-[11px] text-muted-foreground">MP3 / WAV — suara/irama ikut audio ini (Seedance)</div>
                        </div>
                        <input
                          type="file" accept="audio/*" hidden
                          onChange={async (e) => {
                            const f = e.target.files?.[0]
                            e.target.value = ''
                            if (!f) return
                            const maks = mullerModeSpec?.audio.maxSeconds || 0
                            const d = await deteksiDurasiMedia(f)
                            if (maks && d && d > maks + 0.5) {
                              addToast(`Audio referensi ${Math.round(d)} dtk melebihi batas mode ini (maks ${maks} dtk)`, 'error')
                              return
                            }
                            setMullerAudio({ file: f, url: URL.createObjectURL(f) })
                            setMullerMediaDurasi((x) => ({ ...x, audio: d ?? undefined }))
                          }}
                        />
                      </label>
                    )}
                  </div>
                )}
                <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>Saldo ARKX Muller: <b className="text-foreground">{formatRp(mullerSaldo?.balance ?? 0)}</b> · harga final dari katalog live Muller</span>
                  <Link to="/topup/muller" className="font-medium text-primary hover: underline">Top Up ARKX Muller →</Link>
                </div>
              </Section>
            ) : isDirghi ? (
              <Section
                title="3 · Unggah Foto/Video — ARKX Drghi"
                sub={`${dirghiModeSpec?.label || 'Video'} · ${dirghiImageMax === 0 ? 'tanpa foto' : `${dirghiImageMin}-${dirghiImageMax} foto`}${dirghiVideoMax > 0 ? ` · ${dirghiVideoRequired ? '1' : `0-${dirghiVideoMax}`} video referensi` : ''} · saldo ${formatRp(dirghiWallet?.balance ?? 0)}`}
              >
                {dirghiSpec && dirghiSpec.modes.length > 1 && (
                  <div className="mb-3">
                    <Label>Mode MiniMax H3</Label>
                    <Select
                      value={dirghiModeSpec?.id || ''}
                      onChange={(e) => setDirghiMode(e.target.value)}
                      options={dirghiSpec.modes.map((m) => ({ value: m.id, label: m.label }))}
                    />
                    <div className="text-[11px] text-muted-foreground mt-1.5">
                      Tag prompt: @Image1, @Video1, @First Frame, @Last Frame.
                    </div>
                  </div>
                )}
                {dirghiImageMax > 0 ? (
                  <>
                    <input ref={inputRef} type="file" accept="image/*" multiple={dirghiImageMax > 1} hidden onChange={(e) => { handleDirghiImagesChange(e.target.files); e.target.value = '' }} />
                    {nbImageUrls.length > 0 ? (
                      <div className="grid grid-cols-3 gap-2">
                        {nbImageUrls.map((u, i) => (
                          <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-border">
                            <img src={u} alt={`foto ${i + 1}`} className="w-full h-full object-cover" />
                            <button onClick={() => removeNbImage(i)} aria-label="Hapus foto" className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                          </div>
                        ))}
                        {nbImageUrls.length < dirghiImageMax && (
                          <button onClick={() => inputRef.current?.click()} className="aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center">
                            <div><div className="text-2xl">➕</div><div className="text-[10px] mt-0.5">Tambah ({nbImageUrls.length}/{dirghiImageMax})</div></div>
                          </button>
                        )}
                      </div>
                    ) : (
                      <button onClick={() => inputRef.current?.click()} className="w-full aspect-[9/16] rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div>
                          <div className="text-3xl">🖼️</div>
                          <div className="text-sm mt-1">Tap untuk upload foto {dirghiImageMin > 0 ? '(wajib)' : '(opsional)'}</div>
                          <div className="text-[11px] text-muted-foreground">{dirghiImageMin}-{dirghiImageMax} foto · JPG / PNG / WEBP</div>
                        </div>
                      </button>
                    )}
                  </>
                ) : (
                  <div className="aspect-[9/16] rounded-2xl border border-dashed border-border/60 bg-card/20 grid place-items-center text-center px-4">
                    <div><div className="text-3xl">✍️</div><div className="text-sm mt-1 text-muted-foreground">Mode ini tanpa foto</div></div>
                  </div>
                )}
                {dirghiVideoMax > 0 && (
                  <div className="mt-3">
                    <input ref={videoRefInputRef} type="file" accept="video/*" multiple={dirghiVideoMax > 1} hidden onChange={(e) => { handleDirghiVideosChange(e.target.files); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">
                      🎬 Video Referensi ({dirghiVideoRequired ? 'wajib 1' : `opsional, maks ${dirghiVideoMax}`})
                    </div>
                    {dirghiVideoUrls.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2">
                        {dirghiVideoUrls.map((u, i) => (
                          <div key={i} className="relative aspect-video rounded-2xl overflow-hidden border border-border">
                            <video src={u} className="w-full h-full object-cover" controls />
                            <button onClick={() => removeRef(nbImageUrls.length + i)} aria-label="Hapus video" className="absolute top-2 right-2 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                          </div>
                        ))}
                        {dirghiVideoUrls.length < dirghiVideoMax && (
                          <button onClick={() => videoRefInputRef.current?.click()} className="w-full rounded-xl border border-dashed border-border/80 bg-card/30 py-3 text-xs hover:border-primary/60 transition">
                            Tambah video ({dirghiVideoUrls.length}/{dirghiVideoMax})
                          </button>
                        )}
                      </div>
                    ) : (
                      <button onClick={() => videoRefInputRef.current?.click()} className="w-full aspect-video rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div><div className="text-3xl">🎬</div><div className="text-sm mt-1">Tap untuk upload <b>video referensi</b></div><div className="text-[11px] text-muted-foreground">MP4 / WEBM / MOV</div></div>
                      </button>
                    )}
                  </div>
                )}
                <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>Saldo ARKX Drghi: <b className="text-foreground">{formatRp(dirghiWallet?.balance ?? 0)}</b></span>
                  <Link to="/topup/dirghi" className="font-medium text-primary hover:underline">Top Up ARKX Drghi →</Link>
                </div>
                {dirghiServerReason && <div className="mt-2 text-[11px] text-warning">{dirghiServerReason}</div>}
              </Section>
            ) : isUniverseAi ? (
              <Section
                title="3 · Unggah Foto/Video — ARKX Studio"
                sub={`${universeAiParsed?.mode.label || 'Video'} · ${universeAiImageMax === 0 ? 'tanpa foto' : `${universeAiImageMin}-${universeAiImageMax} foto`}${universeAiVideoRequired ? ' · video wajib 1' : universeAiVideoOptional ? ' · video opsional maks 1' : ''}${universeAiAudioRequired ? ' · audio wajib 1' : universeAiAudioOptional ? ' · audio opsional maks 1' : ''} · saldo ${formatRp(universeAiWallet?.balance ?? 0)}`}
              >
                {universeAiParsed && (
                  <div className="mb-3 rounded-lg border border-border/60 bg-card/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                    <span className="font-medium text-foreground">Isian {universeAiParsed.spec.name} — {universeAiParsed.mode.label}: </span>
                    Foto {universeAiImageMax === 0 ? '—' : universeAiImageMin === universeAiImageMax ? `${universeAiImageMax} foto` : `${universeAiImageMin}-${universeAiImageMax} foto`}
                    {' · '}Video {universeAiVideoRequired ? 'wajib 1 file' : universeAiVideoOptional ? 'opsional maks 1' : '—'}
                    {' · '}Audio {universeAiAudioRequired ? 'wajib 1 file' : universeAiAudioOptional ? 'opsional maks 1' : '—'}
                    {universeAiParsed.spec.sendDuration && universeAiParsed.spec.durations.length > 0 && (<>{' · '}Durasi {universeAiParsed.spec.durations.join(', ')}</>)}
                    {universeAiParsed.spec.resolutions.length > 0 && (<>{' · '}Resolusi {universeAiParsed.spec.resolutions.join(', ')}</>)}
                    {universeAiParsed.spec.aspects.length > 0 && (<>{' · '}Aspek {universeAiParsed.spec.aspects.join(', ')}</>)}
                  </div>
                )}
                {universeAiImageMax > 0 ? (
                  <>
                    <input ref={inputRef} type="file" accept="image/*" multiple={universeAiImageMax > 1} hidden onChange={(e) => { handleUniverseAiImagesChange(e.target.files); e.target.value = '' }} />
                    {nbImageUrls.length > 0 ? (
                      <div className="grid grid-cols-3 gap-2">
                        {nbImageUrls.map((u, i) => (
                          <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-border">
                            <img src={u} alt={`foto ${i + 1}`} className="w-full h-full object-cover" />
                            <button onClick={() => removeNbImage(i)} aria-label="Hapus foto" className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                          </div>
                        ))}
                        {nbImageUrls.length < universeAiImageMax && (
                          <button onClick={() => inputRef.current?.click()} className="aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center">
                            <div><div className="text-2xl">➕</div><div className="text-[10px] mt-0.5">Tambah ({nbImageUrls.length}/{universeAiImageMax})</div></div>
                          </button>
                        )}
                      </div>
                    ) : (
                      <button onClick={() => inputRef.current?.click()} className="w-full aspect-[9/16] rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div>
                          <div className="text-3xl">🖼️</div>
                          <div className="text-sm mt-1">Tap untuk upload foto {universeAiImageMin > 0 ? '(wajib)' : '(opsional)'}</div>
                          <div className="text-[11px] text-muted-foreground">{universeAiImageMin}-{universeAiImageMax} foto · JPG / PNG / WEBP</div>
                        </div>
                      </button>
                    )}
                  </>
                ) : (
                  <div className="aspect-[9/16] rounded-2xl border border-dashed border-border/60 bg-card/20 grid place-items-center text-center px-4">
                    <div><div className="text-3xl">✍️</div><div className="text-sm mt-1 text-muted-foreground">Mode ini tanpa foto</div></div>
                  </div>
                )}
                {universeAiVideoMax > 0 && (
                  <div className="mt-3">
                    <input ref={videoRefInputRef} type="file" accept="video/*" hidden onChange={(e) => { handleUniverseAiVideoChange(e.target.files); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">
                      🎬 Video Referensi ({universeAiVideoRequired ? 'wajib 1' : 'opsional maks 1'})
                    </div>
                    {universeAiVideoUrls.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2">
                        {universeAiVideoUrls.map((u, i) => (
                          <div key={i} className="relative aspect-video rounded-2xl overflow-hidden border border-border">
                            <video src={u} className="w-full h-full object-cover" controls />
                            <button onClick={() => removeRef(nbImageUrls.length + i)} aria-label="Hapus video" className="absolute top-2 right-2 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <button onClick={() => videoRefInputRef.current?.click()} className="w-full aspect-video rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div><div className="text-3xl">🎬</div><div className="text-sm mt-1">Tap untuk upload <b>video referensi</b></div><div className="text-[11px] text-muted-foreground">MP4 / WEBM / MOV</div></div>
                      </button>
                    )}
                  </div>
                )}
                {universeAiVideoMax === 0 && universeAiVideoModeLain && (
                  <div className="mt-3 rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-3 text-center opacity-70">
                    <div className="text-[11px] text-muted-foreground">
                      🎬 Video Referensi — tidak dipakai di mode {universeAiParsed?.mode.label}
                    </div>
                    <button
                      type="button"
                      onClick={() => setModel(`ua:${universeAiParsed!.spec.id}:${universeAiVideoModeLain.value}`)}
                      className="mt-1.5 text-[11px] font-medium text-primary hover:underline"
                    >
                      Pindah ke mode {universeAiVideoModeLain.label} untuk memakai video referensi →
                    </button>
                  </div>
                )}
                {universeAiAudioMax > 0 && (
                  <div className="mt-3">
                    <input ref={universeAiAudioInputRef} type="file" accept="audio/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setUniverseAiAudioFile(f); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">
                      🎵 Audio Referensi ({universeAiAudioRequired ? 'wajib 1' : 'opsional maks 1'})
                    </div>
                    {universeAiAudioFile ? (
                      <div className="rounded-lg border border-border bg-card/40 p-3">
                        <div className="flex items-center gap-2 mb-2">
                          <Music className="h-4 w-4 text-muted-foreground shrink-0" />
                          <span className="text-xs text-muted-foreground truncate flex-1">{universeAiAudioFile.name} ({(universeAiAudioFile.size / 1024 / 1024).toFixed(1)}MB)</span>
                          <button type="button" onClick={() => setUniverseAiAudioFile(null)} className="p-1 rounded-full hover:bg-destructive/80 transition-colors" aria-label="Hapus audio">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <audio src={URL.createObjectURL(universeAiAudioFile)} controls className="w-full" />
                      </div>
                    ) : (
                      <button onClick={() => universeAiAudioInputRef.current?.click()} className="w-full rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4 py-3">
                        <div><div className="text-sm">Tap untuk upload <b>audio referensi</b></div><div className="text-[11px] text-muted-foreground">MP3 / WAV / M4A · maks 1 file</div></div>
                      </button>
                    )}
                  </div>
                )}
                {universeAiAudioMax === 0 && universeAiAudioModeLain && (
                  <div className="mt-3 rounded-xl border border-dashed border-border/60 bg-card/20 px-4 py-3 text-center opacity-70">
                    <div className="text-[11px] text-muted-foreground">
                      🎵 Audio Referensi — tidak dipakai di mode {universeAiParsed?.mode.label}
                    </div>
                    <button
                      type="button"
                      onClick={() => setModel(`ua:${universeAiParsed!.spec.id}:${universeAiAudioModeLain.value}`)}
                      className="mt-1.5 text-[11px] font-medium text-primary hover:underline"
                    >
                      Pindah ke mode {universeAiAudioModeLain.label} untuk memakai audio referensi →
                    </button>
                  </div>
                )}
                <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>Saldo ARKX Studio: <b className="text-foreground">{formatRp(universeAiWallet?.balance ?? 0)}</b></span>
                  <Link to="/topup/universeai" className="font-medium text-primary hover:underline">Top Up ARKX Studio →</Link>
                </div>
                {universeAiServerReason && <div className="mt-2 text-[11px] text-warning">{universeAiServerReason}</div>}
              </Section>
            ) : isPosbot ? (
              /* ARKX PSbot: input mengikuti matriks mode model (T2V/I2V/SFV/F2F/R2V/V2V) */
              <Section
                title="3 · Unggah Foto/Video — ARKX PSbot"
                sub={`Mode: ${posbotModeSummary(posbotSpec!)}${posbotImageMax > 0
                  ? ` · ${posbotImageMax === 1 ? '1 gambar' : `${posbotImageMin}-${posbotImageMax} gambar`}`
                  : ' · tanpa gambar'}${posbotVideoOk ? ` · video referensi ${posbotSpec?.videoOptional ? 'opsional' : 'wajib'}` : ''}`}
              >
                {posbotModes.length > 1 && posbotSpec?.sendMode && (
                  <div className="mb-3">
                    <Label>Mode</Label>
                    <Select
                      value={posbotMode}
                      onChange={(e) => setPosbotMode(e.target.value)}
                      options={posbotModes.map((m) => ({ value: m, label: POSBOT_MODE_LABELS[m] ?? m }))}
                    />
                  </div>
                )}
                {posbotImageMax > 0 ? (
                  <>
                    <input ref={inputRef} type="file" accept="image/*" multiple={posbotImageMax > 1} hidden onChange={(e) => { handlePosbotImagesChange(e.target.files); e.target.value = '' }} />
                    {nbImageUrls.length > 0 ? (
                      <div className="grid grid-cols-3 gap-2">
                        {nbImageUrls.map((u, i) => (
                          <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-border">
                            <img src={u} alt={`gambar ${i + 1}`} className="w-full h-full object-cover" />
                            <button onClick={() => removeNbImage(i)} aria-label="Hapus gambar" className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                            {isNbPremiumBeta && <div className="absolute bottom-0 inset-x-0 bg-black/65 text-white text-[10px] px-1.5 py-1 text-center">{nbBetaSlots.filter((x) => x.kind === 'image').flatMap((x) => Array.from({ length: x.max }, () => x.label))[i] || `Gambar ${i + 1}`}</div>}
                          </div>
                        ))}
                        {nbImageUrls.length < posbotImageMax && (
                          <button onClick={() => inputRef.current?.click()} className="aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center">
                            <div>
                              <div className="text-2xl">➕</div>
                              <div className="text-[10px] mt-0.5">Tambah ({nbImageUrls.length}/{posbotImageMax})</div>
                            </div>
                          </button>
                        )}
                      </div>
                    ) : (
                      <button onClick={() => inputRef.current?.click()} className="w-full aspect-[9/16] rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div>
                          <div className="text-3xl">🖼️</div>
                          <div className="text-sm mt-1">Tap untuk upload gambar {posbotImageMin > 0 ? '(wajib)' : '(opsional)'}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {posbotImageMax === 1 ? '1 gambar' : `${posbotImageMin}-${posbotImageMax} gambar`} · JPG / PNG / WEBP
                          </div>
                        </div>
                      </button>
                    )}
                  </>
                ) : (
                  <div className="aspect-[9/16] rounded-2xl border border-dashed border-border/60 bg-card/20 grid place-items-center text-center px-4">
                    <div>
                      <div className="text-3xl">✍️</div>
                      <div className="text-sm mt-1 text-muted-foreground">Model ini tanpa gambar — cukup tulis prompt</div>
                    </div>
                  </div>
                )}
                {posbotVideoOk && (
                  <div className="mt-3">
                    <input ref={videoRefInputRef} type="file" accept="video/*" hidden onChange={(e) => { handleVideoRefChange(e.target.files); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">
                      🎬 Video Referensi ({posbotSpec?.videoOptional ? 'opsional' : 'wajib'}) — maks 30 detik
                    </div>
                    {nbVideoUrl ? (
                      <div className="relative aspect-video rounded-2xl overflow-hidden border border-border">
                        <video src={nbVideoUrl} className="w-full h-full object-cover" controls />
                        <button onClick={() => removeRef(nbVideoIdx)} className="absolute top-2 right-2 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ) : (
                      <button onClick={() => videoRefInputRef.current?.click()} className="w-full aspect-video rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div>
                          <div className="text-3xl">🎬</div>
                          <div className="text-sm mt-1">Tap untuk upload <b>video referensi</b></div>
                          <div className="text-[11px] text-muted-foreground">MP4 / WEBM / MOV — gerakan disalin ke gambar</div>
                        </div>
                      </button>
                    )}
                  </div>
                )}
              </Section>
            ) : isNbNexavids ? (
              /* ARKXVids 2.0: satu pool lampiran tombol + seperti Premium
                 Generator — thumbnail bernomor supaya @Image1/@Video1 jelas. */
              <Section
                title="◆ 4 · Lampirkan gambar/video"
                sub={nvModeUi === 't2v'
                  ? 'Video dari Teks — tanpa lampiran, cukup tulis prompt di langkah 5'
                  : `${nvMeta.labelId} (${nvMeta.label}) — ${nvMeta.desc}`}
              >
                {nvModeUi === 't2v' ? (
                  <div className="aspect-[9/16] rounded-2xl border border-dashed border-border/60 bg-card/20 grid place-items-center text-center px-4">
                    <div>
                      <div className="text-3xl">✍️</div>
                      <div className="text-sm mt-1 text-muted-foreground">Video dari Teks — cukup tulis prompt</div>
                      <div className="text-[11px] text-muted-foreground">Ganti mode di langkah 2 di atas kalau mau pakai gambar/video</div>
                    </div>
                  </div>
                ) : (
                  <>
                    <input
                      ref={nvAttachRef}
                      type="file"
                      accept={nvMeta.maxVideos > 0 ? 'image/*,video/*' : 'image/*'}
                      multiple
                      hidden
                      onChange={(e) => { handleArkxvidsAttach(e.target.files); e.target.value = '' }}
                    />
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                        ATTACH {refFiles.length}/{nvMeta.attachMax}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {nvImageFiles.length}/{nvMeta.maxImages} gambar
                        {nvMeta.maxVideos > 0 ? ` · ${nvVideoFiles.length}/${nvMeta.maxVideos} video` : ''}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {refFiles.map((f, i) => {
                        const isVideo = f.type.startsWith('video/')
                        const nomor = refFiles.slice(0, i + 1).filter((x) => x.type.startsWith('video/') === isVideo).length
                        return (
                          <div key={`${f.name}-${i}`} className="relative aspect-square rounded-xl overflow-hidden border border-border bg-black/40">
                            {isVideo
                              ? <video src={refUrls[i]} className="w-full h-full object-cover" muted playsInline preload="metadata" />
                              : <img src={refUrls[i]} alt={`Gambar ${nomor}`} className="w-full h-full object-cover" />}
                            <span className="absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              {isVideo ? `Video ${nomor} · @Video${nomor}` : `Gambar ${nomor} · @Image${nomor}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeRef(i)}
                              aria-label={`Hapus ${isVideo ? 'video' : 'gambar'} ${nomor}`}
                              className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                            >×</button>
                          </div>
                        )
                      })}
                      {refFiles.length < nvMeta.attachMax && (
                        <button
                          type="button"
                          onClick={() => nvAttachRef.current?.click()}
                          aria-label={nvMeta.maxVideos > 0 ? 'Tambah gambar atau video' : 'Tambah gambar'}
                          className="aspect-square rounded-xl border border-dashed border-primary/50 bg-primary/5 grid place-items-center hover:border-primary/70 transition text-center"
                        >
                          <div>
                            <div className="text-3xl leading-none">+</div>
                            <div className="text-[10px] mt-1 text-muted-foreground">
                              {nvMeta.maxVideos > 0 ? 'Gambar / video' : 'Gambar'}
                            </div>
                          </div>
                        </button>
                      )}
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                      {nvModeUi === 'i2v' && 'Wajib 1–20 gambar. Gambar pertama jadi frame awal; sebut di prompt sebagai @Image1, @Image2, dst.'}
                      {nvModeUi === 'r2v' && 'Wajib 1–5 video referensi, gambar opsional s.d. 20. Sebut di prompt sebagai @Video1, @Video2 dan @Image1, dst.'}
                      {nvModeUi === 'extend' && 'Wajib tepat 1 video sumber yang mau dilanjutkan, gambar opsional s.d. 20. Prompt cukup tulis yang terjadi selanjutnya.'}
                      {nvModeUi === 'img' && 'Gambar referensi opsional s.d. 20 — kosongkan untuk buat gambar dari prompt saja.'}
                      {' '}Gambar dikompresi otomatis (maks 1280px); video dikompresi maks ±{arkxvidsVideoTargetMb(Math.max(1, nvVideoFiles.length))} MB per file agar muat dikirim.
                    </p>
                  </>
                )}
              </Section>
            ) : isNb ? (
              /* ARKX Nxbot: input mengikuti 4 jenis video-generator */
              <Section title={(isNbT2V || nbApiModel === 'veo_t2v' || nbApiModel === 'nexavids_t2v' || nbApiModel === 'happywan_t2v' || isNbPremiumWebT2V || (isNbPremiumBeta && nbBetaMode === 't2v')) ? '3 · Tanpa Unggahan — Text to Video' : isNbPremiumBeta ? `3 · Unggah Media — ${nbBetaModeLabel}` : '3 · Unggah Foto/Video'} sub={
                isNbKlingMotion ? 'Kling Motion Control 3.0 — 1 gambar karakter + 1 video gerakan (3-30 dtk)'
                : isNbPremiumBeta ? `${currentModel?.label || 'Premium Beta'} — ${nbBetaModeLabel}${nbBetaMode === 't2v' ? ' · tanpa input media' : ` · ${nbBetaSlotLabel}`}`
                : isNbPremiumWeb ? (nbApiModel.endsWith('_i2v') ? 'Image to Video Premium — 1-2 gambar (frame awal + akhir)'
                  : nbApiModel.endsWith('_r2v') ? `Reference to Video Premium — gambar/video referensi (maks total ${nbApiModel === 'happywan45_r2v' ? 20 : 10} lampiran)`
                  : 'Text to Video Premium — tanpa input media')
                : isNbNexavids ? (nbApiModel === 'nexavids_i2v' ? 'NexaVids 2.0 Image to Video — 1-20 gambar'
                  : nbApiModel === 'nexavids_r2v' ? 'NexaVids 2.0 Reference Video — 1-5 video + gambar opsional'
                  : nbApiModel === 'nexavids_extend' ? 'NexaVids 2.0 Extend — 1 video sumber (wajib) + gambar opsional'
                  : 'NexaVids 2.0 Text to Video — tanpa input media')
                : isNbVeo ? (nbApiModel === 'veo_i2v' ? 'Veo 3.1 Image to Video — 1-3 gambar' : 'Veo 3.1 Text to Video — tanpa input media')
                : isNbT2V ? 'Text to Video — tanpa input media'
                : isNbSFV ? 'Start Frame to Video — 1 gambar wajib'
                : isNbI2V ? 'Ingredients to Video — 1-5 gambar'
                : 'Reference Video to Video — 1 video (wajib) + 1 gambar (opsional)'
              }>
                {!isNbT2V && nbApiModel !== 'veo_t2v' && nbApiModel !== 'nexavids_t2v' && nbApiModel !== 'happywan_t2v' && !isNbPremiumWebT2V && !(isNbPremiumBeta && nbBetaMode === 't2v') && (
                  <>
                    <input ref={inputRef} type="file" accept="image/*" multiple={isNbI2V || nbApiModel === 'happywan_i2v' || nbApiModel.endsWith('_r2v') || (isNbPremiumBeta && nbBetaMaksKind('image') > 1)} hidden onChange={(e) => { handleNbImagesChange(e.target.files); e.target.value = '' }} />
                    {nbImageUrls.length > 0 ? (
                      <div className="grid grid-cols-3 gap-2">
                        {nbImageUrls.map((u, i) => (
                          <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-border">
                            <img src={u} alt={`gambar ${i + 1}`} className="w-full h-full object-cover" />
                            <button onClick={() => removeNbImage(i)} aria-label="Hapus gambar" className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                          </div>
                        ))}
                        {(isNbI2V || nbApiModel === 'happywan_i2v' || nbApiModel.endsWith('_r2v') || isNbPremiumBeta) && nbImageUrls.length < nbMaxImages(nbApiModel) && (
                          <button onClick={() => inputRef.current?.click()} className="aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center">
                            <div>
                              <div className="text-2xl">➕</div>
                              <div className="text-[10px] mt-0.5">Tambah ({nbImageUrls.length}/{nbMaxImages(nbApiModel)})</div>
                            </div>
                          </button>
                        )}
                      </div>
                    ) : (
                      <button onClick={() => inputRef.current?.click()} className="w-full aspect-[9/16] rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div>
                          <div className="text-3xl">🖼️</div>
                          <div className="text-sm mt-1">{isNbPremiumBeta ? nbBetaSlots.filter((x) => x.kind === 'image').map((x) => `${x.label}${x.min > 0 ? ' (wajib)' : ` (opsional${x.max > 1 ? `, maks ${x.max}` : ''})`}`).join(' + ') : isNbKlingMotion ? 'Gambar karakter (wajib)' : isNbR2V ? 'Gambar pendamping (opsional)' : 'Tap atau tarik gambar (wajib)'}</div>
                          <div className="text-[11px] text-muted-foreground">{isNbKlingMotion ? '1 gambar karakter, badan atas terlihat jelas · JPG / PNG' : isNbPremiumWeb ? (nbApiModel.endsWith('_i2v') ? '1-2 gambar (frame awal + akhir) · JPG / PNG / WEBP' : 'Gambar referensi opsional · JPG / PNG / WEBP') : isNbI2V ? (nbApiModel === 'nexavids_i2v' ? '1-20 gambar · JPG / PNG / WEBP' : '1-5 gambar · JPG / PNG / WEBP') : nbApiModel === 'happywan_i2v' ? '1-2 gambar (frame awal + akhir) · JPG / PNG / WEBP' : 'JPG / PNG / WEBP'}</div>
                        </div>
                      </button>
                    )}
                  </>
                )}
                {(isNbR2V || isNbKlingMotion || (isNbPremiumBeta && nbBetaMaksKind('video') > 0)) && (
                  <div className="mt-3">
                    <input ref={videoRefInputRef} type="file" accept="video/*" multiple={isNbPremiumBeta && nbBetaMaksKind('video') > 1} hidden onChange={(e) => { handleVideoRefChange(e.target.files); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">{isNbPremiumBeta ? `🎬 ${nbBetaSlots.filter((x) => x.kind === 'video').map((x) => `${x.label} ${x.min > 0 ? '(wajib)' : `(opsional${x.max > 1 ? `, maks ${x.max}` : ''})`}`).join(' + ')}` : isNbKlingMotion ? '🎬 Video Gerakan (wajib, 3-30 dtk)' : isNbPremiumWeb ? '🎬 Video Referensi (opsional)' : '🎬 Video Referensi (wajib)'}</div>
                    {isNbPremiumBeta && nbBetaMaksKind('video') > 1 ? (
                      <div className="space-y-2">
                        {refFiles.map((f, i) => f.type.startsWith('video/') ? (
                          <div key={i} className="flex items-center gap-2 rounded-2xl border border-border px-4 py-3 text-sm">
                            <span>🎬</span><span className="truncate">{f.name}</span>
                            <button onClick={() => removeRef(i)} aria-label="Hapus video" className="ml-auto text-xs underline">Hapus</button>
                          </div>
                        ) : null)}
                        {refFiles.filter((f) => f.type.startsWith('video/')).length < nbBetaMaksKind('video') && (
                          <button onClick={() => videoRefInputRef.current?.click()} className="w-full rounded-2xl border border-dashed border-border/80 bg-card/30 px-4 py-5 text-center hover:border-primary/60 transition">
                            <div className="text-2xl">🎬</div>
                            <div className="text-sm mt-1">Tap untuk upload video ({refFiles.filter((f) => f.type.startsWith('video/')).length}/{nbBetaMaksKind('video')})</div>
                            <div className="text-[11px] text-muted-foreground">MP4 / MOV</div>
                          </button>
                        )}
                      </div>
                    ) : nbVideoUrl ? (
                      <div className="relative aspect-video rounded-2xl overflow-hidden border border-border">
                        <video src={nbVideoUrl} className="w-full h-full object-cover" controls />
                        <button onClick={() => removeRef(nbVideoIdx)} className="absolute top-2 right-2 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ) : (
                      <button onClick={() => videoRefInputRef.current?.click()} className="w-full aspect-video rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div>
                          <div className="text-3xl">🎬</div>
                          <div className="text-sm mt-1">{isNbPremiumBeta ? `Tap untuk upload ${nbBetaSlots.filter((x) => x.kind === 'video').map((x) => x.label.toLowerCase()).join(' / ')}${nbBetaSlots.some((x) => x.kind === 'video' && x.min > 0) ? ' (wajib)' : ' (opsional)'}` : isNbKlingMotion ? 'Tap untuk upload video gerakan (wajib)' : isNbPremiumWeb ? 'Tap untuk upload video referensi (opsional)' : 'Tap untuk upload video referensi (wajib)'}</div>
                          <div className="text-[11px] text-muted-foreground">MP4 / WEBM / MOV</div>
                        </div>
                      </button>
                    )}
                  </div>
                )}
                {isNbPremiumBeta && nbBetaButuhAudio && (
                  <div className="mt-3">
                    <input ref={seaviAudioInputRef} type="file" accept="audio/*" multiple={nbBetaMaksKind('audio') > 1} hidden onChange={(e) => { handleBetaAudioChange(e.target.files); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">🎙️ {nbBetaSlots.filter((x) => x.kind === 'audio').map((x) => `${x.label} ${x.min > 0 ? '(wajib)' : `(opsional${x.max > 1 ? `, maks ${x.max}` : ''})`}`).join(' + ')}</div>
                    <div className="space-y-2">
                      {refFiles.map((f, i) => f.type.startsWith('audio/') ? (
                        <div key={i} className="flex items-center gap-2 rounded-2xl border border-border px-4 py-3 text-sm">
                          <span>🎙️</span><span className="truncate">{f.name}</span>
                          <button onClick={() => removeRef(i)} aria-label="Hapus audio" className="ml-auto text-xs underline">Hapus</button>
                        </div>
                      ) : null)}
                      {nbAudioFiles.length < nbBetaMaksKind('audio') && (
                        <button onClick={() => seaviAudioInputRef.current?.click()} className="w-full rounded-2xl border border-dashed border-border/80 bg-card/30 px-4 py-6 text-center hover:border-primary/60 transition">
                          <div className="text-3xl">🎙️</div>
                          <div className="text-sm mt-1">Tap untuk upload audio{nbBetaMaksKind('audio') > 1 ? ` (${nbAudioFiles.length}/${nbBetaMaksKind('audio')})` : nbBetaSlots.some((x) => x.kind === 'audio' && x.min > 0) ? ' (wajib)' : ' (opsional)'}</div>
                          <div className="text-[11px] text-muted-foreground">MP3 / WAV</div>
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {(isNbT2V || nbApiModel === 'nexavids_t2v' || nbApiModel === 'happywan_t2v' || isNbPremiumWebT2V || (isNbPremiumBeta && nbBetaMode === 't2v')) && (
                  <div className="aspect-[9/16] rounded-2xl border border-dashed border-border/60 bg-card/20 grid place-items-center text-center px-4">
                    <div>
                      <div className="text-3xl">✍️</div>
                      <div className="text-sm mt-1 text-muted-foreground">Text to Video — cukup tulis prompt</div>
                      <div className="text-[11px] text-muted-foreground">Tidak ada input media</div>
                    </div>
                  </div>
                )}
              </Section>
            ) : isSeavi ? (
              /* ARKX SV labs: gambar multi + video referensi mengikuti model */
              <Section title="3 · Unggah Foto/Video — ARKX SV labs" sub={`Gambar: ${seaviImageMax === 0 ? 'tidak dipakai' : seaviImageMax === 1 ? '1 (wajib)' : `${seaviSpec?.imageMin ?? 0}-${seaviImageMax} (sesuai model)`}${seaviVideoMode !== 'none' ? ' · Video referensi didukung' : ''}`}>
                <input ref={inputRef} type="file" accept="image/*" multiple={(seaviImageMax ?? 0) > 1} hidden onChange={(e) => handleSeaviImagesChange(e.target.files)} />
                {nbImageUrls.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2">
                    {nbImageUrls.map((u, i) => (
                      <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-border">
                        <img src={u} alt={`gambar ${i + 1}`} className="w-full h-full object-cover" />
                        <button onClick={() => removeNbImage(i)} aria-label="Hapus gambar" className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ))}
                    {nbImageUrls.length < (seaviImageMax || 1) && (
                      <button onClick={() => inputRef.current?.click()} className="aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center">
                        <div>
                          <div className="text-2xl">➕</div>
                          <div className="text-[10px] mt-0.5">Tambah ({nbImageUrls.length}/{seaviImageMax})</div>
                        </div>
                      </button>
                    )}
                  </div>
                ) : (
                  seaviImageMax > 0 ? (
                    <button onClick={() => inputRef.current?.click()} className="w-full aspect-[9/16] rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                      <div>
                        <div className="text-3xl">🖼️</div>
                        <div className="text-sm mt-1">{seaviImageMax === 1 ? 'Tap untuk upload gambar (wajib)' : 'Tap untuk upload gambar'}</div>
                        <div className="text-[11px] text-muted-foreground">JPG / PNG / WEBP</div>
                      </div>
                    </button>
                  ) : (
                    <div className="aspect-[9/16] rounded-2xl border border-dashed border-border/60 bg-card/20 grid place-items-center text-center px-4">
                      <div>
                        <div className="text-3xl">✍️</div>
                        <div className="text-sm mt-1 text-muted-foreground">Model ini tanpa gambar — cukup tulis prompt</div>
                      </div>
                    </div>
                  )
                )}
                {seaviVideoMode !== 'none' && (
                  <div className="mt-3">
                    <input ref={videoRefInputRef} type="file" accept="video/*" hidden onChange={(e) => { handleVideoRefChange(e.target.files); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">🎬 Video Referensi (opsional, maks {seaviSpec?.videoMax ?? 1})</div>
                    {nbVideoUrl ? (
                      <div className="relative aspect-video rounded-2xl overflow-hidden border border-border">
                        <video src={nbVideoUrl} className="w-full h-full object-cover" controls />
                        <button onClick={() => removeRef(nbVideoIdx)} className="absolute top-2 right-2 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ) : (
                      <button onClick={() => videoRefInputRef.current?.click()} className="w-full aspect-video rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div>
                          <div className="text-3xl">🎬</div>
                          <div className="text-sm mt-1">Tap untuk upload video referensi</div>
                          <div className="text-[11px] text-muted-foreground">MP4 / WEBM / MOV</div>
                        </div>
                      </button>
                    )}
                  </div>
                )}
                {seaviSpec?.audio && (
                  <div className="mt-3">
                    <input ref={seaviAudioInputRef} type="file" accept="audio/*" hidden onChange={(e) => { handleAudioRefChange(e.target.files); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">🎵 Audio Referensi (opsional, maks 1)</div>
                    {seaviAudioUrl ? (
                      <div className="rounded-2xl border border-border bg-card/40 p-3 flex items-center gap-2">
                        <audio src={seaviAudioUrl} controls className="w-full h-9" />
                        <button
                          onClick={() => {
                            if (seaviAudioUrl.startsWith('blob:')) URL.revokeObjectURL(seaviAudioUrl)
                            setRefFiles((prev) => prev.filter((_, i) => i !== seaviAudioIdx))
                            setRefUrls((prev) => prev.filter((_, i) => i !== seaviAudioIdx))
                          }}
                          aria-label="Hapus audio"
                          className="shrink-0 rounded-full w-7 h-7 bg-black/60 text-white text-xs grid place-items-center hover:bg-red-600/80"
                        >×</button>
                      </div>
                    ) : (
                      <button onClick={() => seaviAudioInputRef.current?.click()} className="w-full rounded-2xl border border-dashed border-border/80 bg-card/30 px-4 py-3 flex items-center gap-3 hover:border-primary/60 transition text-left">
                        <span className="text-2xl">🎵</span>
                        <span>
                          <span className="text-sm block">Tap untuk upload audio referensi</span>
                          <span className="text-[11px] text-muted-foreground">MP3 / WAV / M4A — jadi panduan suara/musik video</span>
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </Section>
            ) : isRhSeedance26 ? (
              /* Seedance 2.6 Replica: 1-5 gambar referensi karakter + prompt storyboard */
              <Section title={`3 · Unggah Referensi Karakter (${sd26Urls.length}/${SD26_MAX_IMAGES})`} sub="1–5 gambar referensi (wajib minimal 1), lalu tulis prompt di langkah 4">
                <input ref={sd26InputRef} type="file" accept="image/*" multiple hidden onChange={(e) => { handleSd26Change(e.target.files); e.target.value = '' }} />
                {sd26Urls.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2">
                    {sd26Urls.map((u, i) => (
                      <div key={i} className="relative aspect-square rounded-xl overflow-hidden border border-border">
                        <img src={u} alt={`referensi ${i + 1}`} className="w-full h-full object-cover" />
                        <button onClick={() => removeSd26(i)} aria-label="Hapus gambar" className="absolute top-1 right-1 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ))}
                    {sd26Urls.length < SD26_MAX_IMAGES && (
                      <button onClick={() => sd26InputRef.current?.click()} className="aspect-square rounded-xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center">
                        <div>
                          <div className="text-2xl">➕</div>
                          <div className="text-[10px] mt-0.5">Tambah ({sd26Urls.length}/{SD26_MAX_IMAGES})</div>
                        </div>
                      </button>
                    )}
                  </div>
                ) : (
                  <button onClick={() => sd26InputRef.current?.click()} className="w-full aspect-[9/16] rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                    <div>
                      <div className="text-3xl">🖼️</div>
                      <div className="text-sm mt-1">Tap untuk upload gambar referensi (wajib)</div>
                      <div className="text-[11px] text-muted-foreground">1-{SD26_MAX_IMAGES} gambar · JPG / PNG / WEBP</div>
                    </div>
                  </button>
                )}
              </Section>
            ) : (
              /* Default UI for other providers */
              <Section title="3 · Unggah Foto/Video" sub="1 file (JPG / PNG / WEBP / MP4) — boleh kosong bila membuat video dari tulisan saja">
                <input ref={inputRef} type="file" accept="image/*" hidden onChange={(e) => handleFileChange(e.target.files)} />
                {imgUrl ? (
                  <div className="relative aspect-[9/16] rounded-2xl overflow-hidden border border-border">
                    <img src={imgUrl} alt="Input image-to-video" className="w-full h-full object-cover" />
                    <button onClick={() => inputRef.current?.click()} aria-label="Ganti gambar input" className="absolute top-2 right-2 rounded-full px-2 md:px-2.5 py-1 text-xs bg-black/60 text-white flex items-center gap-1">
                      <Upload className="h-3 w-3" />
                      <span className="hidden md:inline">Ganti</span>
                    </button>
                  </div>
                ) : (
                  <button onClick={() => inputRef.current?.click()} className="w-full aspect-[9/16] rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                    <div>
                      <div className="text-3xl">🖼️</div>
                      <div className="text-sm mt-1">Tap atau tarik <b>gambar</b> (opsional)</div>
                      <div className="text-[11px] text-muted-foreground">JPG / PNG / WEBP</div>
                    </div>
                  </button>
                )}
                {(isNbOmniFlash || nbApiModel === 'nexavids_extend') && (
                  <div className="mt-3">
                    <input ref={videoRefInputRef} type="file" accept="video/*" hidden onChange={(e) => { handleVideoRefChange(e.target.files); e.target.value = '' }} />
                    <div className="text-[11px] text-muted-foreground mb-1.5">🎬 Video Referensi (wajib)</div>
                    {nbVideoUrl ? (
                      <div className="relative aspect-video rounded-2xl overflow-hidden border border-border">
                        <video src={nbVideoUrl} className="w-full h-full object-cover" controls />
                        <button onClick={() => removeRef(nbVideoIdx)} className="absolute top-2 right-2 rounded-full h-10 w-10 bg-black/60 text-white text-base leading-none grid place-items-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
                      </div>
                    ) : (
                      <button onClick={() => videoRefInputRef.current?.click()} className="w-full aspect-video rounded-2xl border border-dashed border-border/80 bg-card/30 grid place-items-center hover:border-primary/60 transition text-center px-4">
                        <div>
                          <div className="text-3xl">🎬</div>
                          <div className="text-sm mt-1">Tap untuk upload <b>video referensi</b> (wajib)</div>
                          <div className="text-[11px] text-muted-foreground">MP4 / WEBM / MOV</div>
                        </div>
                      </button>
                    )}
                  </div>
                )}
              </Section>
            )}

            {/* Default Settings */}
            <div className="xl:col-span-2">
              <Section
                title={isPremiumJalur ? '◆ 5 · Tulis prompt' : '4 · Pilih Model, Tulis Prompt & Buat Video'}
                sub={isPremiumJalur
                  ? 'Satu kotak prompt saja untuk ARKXVids — inilah yang dikirim saat Generate. Sebut lampiran dengan @Image1 / @Video1 sesuai nomornya, lalu periksa ringkasan biaya di langkah 6 di bawah.'
                  : 'Pilih cara buat video, ketuk kartu model yang kamu mau (harga terlihat di kartunya), tulis prompt, lalu klik Buat Video. ARKXVids 2.0 Premium tidak ada di daftar ini — pakai kartu jalur Premium di langkah 1.'}
              >
                {!isPremiumJalur && (
                <ModelPicker
                  key={provider}
                  providerName={PROVIDER_CONFIGS[provider].name}
                  selectedValue={model}
                  onSelect={handleSelectModel}
                  models={(provider === 'nexabot'
                    // Jalur biasa: entri ARKXVids (nexavids_*) dikeluarkan
                    // seluruhnya — rumahnya hanya di jalur Premium.
                    ? models.filter((m) => !String(m.apiModel || '').startsWith('nexavids_'))
                    : models
                  ).map((m) => ({
                    value: m.value,
                    label: m.label,
                    cr: provider === 'nexabot' ? nexabotMemberCredit(m) : m.cr,
                    apiModel: m.apiModel,
                    familyLabel: (m as any).familyLabel,
                    priceLabel: provider === 'createpulse'
                      ? `Rp ${cpCost(m.apiModel).toLocaleString('id-ID')}`
                      : provider === 'muller'
                        ? `mulai ${(m as any).estimate ? '±' : ''}Rp ${m.cr.toLocaleString('id-ID')}`
                        : provider === 'universeai'
                          ? `mulai Rp ${m.cr.toLocaleString('id-ID')}`
                          : provider === 'posbot' || provider === 'dirghi'
                            ? `Rp ${m.cr.toLocaleString('id-ID')}`
                          : provider === 'runninghub'
                            ? `${formatRp(rhModelPrice(rhPricing, m.apiModel === 'seedance2' ? 'submit-seedance2' : m.apiModel === 'seedance26' ? 'submit-seedance2.6' : 'submit-h3-i2v'))}/video`
                            : provider === 'seavi'
                              ? `${m.cr} token`
                              : provider === 'nexabot'
                                ? `${String(nexabotMemberCredit(m)).replace('.', ',')} kredit`
                                : m.cr === 0 ? 'kuota' : '$' + (m.cr / 1000).toFixed(3),
                    detail: provider === 'universeai'
                      ? (() => {
                          const p = getUniverseAiParsed(m.value)
                          if (!p) return undefined
                          const img = p.mode.maxImages === 0
                            ? 'tanpa foto'
                            : p.mode.minImages === p.mode.maxImages
                              ? `${p.mode.minImages} foto`
                              : `${p.mode.minImages}-${p.mode.maxImages} foto`
                          return `${p.mode.label} · ${img} · ${p.spec.resolutions.join('/')}`
                        })()
                      : undefined,
                  }))}
                />
                )}
                {!isNbNexavids && (
                <button type="button" onClick={() => setShowAdvanced((v) => !v)} aria-expanded={showAdvanced} className="mb-3 mt-4 flex min-h-[48px] w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-background/40 px-3.5 py-2 text-left text-sm transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  <span className="font-bold text-foreground">Pengaturan tambahan</span>
                  <span className="text-muted-foreground">rasio {ratio} · durasi/resolusi · template prompt</span>
                  <span className="ml-auto font-semibold text-primary">{showAdvanced ? 'Sembunyikan' : 'Tampilkan'}</span>
                </button>
                )}
                <div className={`${showAdvanced && !isNbNexavids ? 'grid' : 'hidden'} grid-cols-1 lg:grid-cols-2 gap-4`}>
                  <div>
                    {isDirghi && dirghiSpec && dirghiModeSpec && (
                      <div className="text-[11px] text-muted-foreground mt-1.5">
                        Mode <span className="text-foreground font-medium">{dirghiModeSpec.label}</span>
                        {` · ${dirghiImageMin}-${dirghiImageMax} foto`}
                        {dirghiVideoMax > 0 ? ` · video referensi ${dirghiVideoRequired ? 'wajib' : 'opsional'}` : ''}
                        {` · prompt maks ${dirghiSpec.promptMax.toLocaleString('id-ID')} karakter`}
                      </div>
                    )}
                    {isUniverseAi && universeAiParsed && (
                      <div className="text-[11px] text-muted-foreground mt-1.5">
                        Mode <span className="text-foreground font-medium">{universeAiParsed.mode.label}</span>
                        {` · ${universeAiImageMax === 0 ? 'tanpa foto' : `${universeAiImageMin}-${universeAiImageMax} foto`}`}
                        {universeAiVideoMax > 0 ? ` · video referensi ${universeAiVideoRequired ? 'wajib' : 'opsional'}` : ''}
                        {universeAiIsEdit ? ` · harga edit 2× durasi video sumber${universeAiBilledSeconds != null ? ` (${universeAiBilledSeconds} dtk tertagih)` : ''}` : ''}
                        {` · prompt maks ${universeAiParsed.spec.promptMax.toLocaleString('id-ID')} karakter`}
                        {currentQuality?.cr ? ` · ${formatUniverseAiRupiah(currentQuality.cr)}/generate` : ''}
                      </div>
                    )}
                    {isPosbot && posbotSpec && (
                      <div className="text-[11px] text-muted-foreground mt-1.5">
                        Mode <span className="text-foreground font-medium">{posbotModeSummary(posbotSpec)}</span>
                        {posbotImageMax > 0
                          ? ` · ${posbotImageMax === 1 ? '1 gambar' : `${posbotImageMin}-${posbotImageMax} gambar`}`
                          : ' · tanpa gambar'}
                        {posbotVideoOk ? ' · video referensi' : ''}
                      </div>
                    )}
                  </div>
                  {!isMuller && (
                  <div>
                    <Label>Aspek Rasio {isVeoI2V && <span className="text-[10px] text-primary font-normal ml-1">(16:9 only)</span>}</Label>
                    <Select
                      value={ratio}
                      onChange={(e) => setRatio(e.target.value)}
                      options={availableRatios.map((r) => ({ value: r, label: r }))}
                      disabled={isVeoI2V}
                    />
                  </div>
                  )}
                  {!isMuller && (
                  <div>
                    <Label>{isNb ? 'Resolusi' : 'Durasi'}</Label>
                    <Select
                      value={quality}
                      onChange={(e) => setQuality(e.target.value)}
                      options={qualityOptions.map((q) => ({ value: q.value, label: q.label }))}
                    />
                  </div>
                  )}
                  <div>
                    <Label>Template Prompt</Label>
                    <div className="flex gap-2">
                      <Select
                        value={String(tplIdx)}
                        onChange={(e) => {
                          const idx = Number(e.target.value)
                      setTplIdx(idx)
                      setPrompt(TEMPLATES[idx]?.body || '')
                    }}
                    options={TEMPLATES.map((t, i) => ({ value: String(i), label: t.name }))}
                    className="flex-1"
                  />
                </div>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between gap-2">
                <Label>{isNbPremiumBeta ? `Deskripsi video ${currentModel?.label || 'Premium Beta'} (${nbBetaModeLabel})` : isNbNexavids ? (nvModeUi === 'img' ? 'Deskripsi gambar yang kamu mau' : 'Deskripsi video yang kamu mau') : 'Tulis prompt — deskripsi video yang kamu mau'}</Label>
                {isNbNexavids && (
                  <span className="text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                    {prompt.length.toLocaleString('id-ID')}/{ARKXVIDS_PROMPT_MAX.toLocaleString('id-ID')}
                  </span>
                )}
              </div>
              <Textarea
                rows={6}
                className="min-h-[160px] resize-y text-[15px] leading-relaxed"
                placeholder={isNbNexavids
                  ? ARKXVIDS_PROMPT_PLACEHOLDER
                  : 'Contoh: perempuan tersenyum sambil berjalan di pantai saat matahari terbenam, kamera bergerak pelan mendekat, suasana hangat...'}
                value={prompt}
                maxLength={isNbNexavids ? ARKXVIDS_PROMPT_MAX : undefined}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </div>

            {isNbNexavids && (
              <div className="mt-6">
                <b className="text-sm">◆ 6 · Periksa ringkasan &amp; buat</b>
                <p className="mt-0.5 text-[11px] text-muted-foreground">Cek sekali lagi, lalu Generate. Kalau generate gagal, potongannya kembali otomatis.</p>
              </div>
            )}
            {currentModel && (
              <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-sm" aria-live="polite">
                {isNbNexavids ? (
                  <span className="text-muted-foreground">
                    Kamu memakai: <b className="text-foreground">◆ ARKXVids 2.0 Premium</b> · {nvMeta.labelId} ({nvMeta.label})
                    {' '}· rasio {ratio}{nvModeUi !== 'img' ? ` · durasi ${nvModeUi === 'extend' ? '+' : ''}${nvDuration} detik` : ' · gambar'}
                    {' '}· Biaya <b className="text-foreground">0,5 Premium Credit (Rp500)</b>
                    {' '}· Saldo Premium kamu {nvSaldoPremium.toLocaleString('id-ID')} kredit, saldo Rupiah {formatRp(nvSaldoRupiah)}
                    {!nvSaldoCukup && (
                      <>
                        {' '}· <b className="text-warning">saldo belum cukup</b>{' '}
                        <a href="/topup/nexabot" className="font-semibold text-primary hover:underline">Top up Premium Credit / saldo →</a>
                      </>
                    )}
                  </span>
                ) : (
                  <>
                    <span className="text-muted-foreground">Siap dibuat dengan</span>
                    <b>{PROVIDER_CONFIGS[provider].icon} {PROVIDER_CONFIGS[provider].name}</b>
                    <span className="text-muted-foreground">· {currentModel.label.replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\s]+/u, '')} · rasio {ratio}</span>
                  </>
                )}
              </div>
            )}
            <div className="flex items-center gap-3 mt-4 flex-wrap">
              <Button
                onClick={() => setShowPreview(true)}
                disabled={(provider !== 'dirghi' && !nbBetaPromptOpsional && !prompt.trim()) || generating || posbotUnresolved || dirghiUnresolved || !!nvValidationError}
                className={isNbNexavids ? 'w-full sm:w-auto' : undefined}
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sedang membuat…
                  </>
                ) : isNbNexavids ? (
                  <>✦ Generate | 0,5 Premium Credit (Rp500)</>
                ) : (
                  <>
                    <Rocket className="h-4 w-4" />
                    Buat Video
                  </>
                )}
              </Button>
              <div className="text-xs text-muted-foreground">
                Perkiraan biaya: <b className="text-foreground font-mono">{provider === 'createpulse' ? `Rp ${cpCost(currentModel?.apiModel).toLocaleString('id-ID')}` : provider === 'nexabot' ? nbCostLabel : provider === 'posbot' || provider === 'dirghi' ? `Rp ${totalCredits.toLocaleString('id-ID')}` : provider === 'runninghub' ? formatRp(rhCost) : provider === 'seavi' ? `${totalCredits} token` : `${totalCredits} credits`}</b>
                {provider !== 'createpulse' && <BalanceBadge provider={provider} required={totalCredits} />}
              </div>
              {isNbNexavids && nvValidationError && !generating ? (
                <span className="text-xs text-warning" role="status">⚠️ Belum bisa Generate: {nvValidationError}</span>
              ) : isNbNexavids && !nvSaldoCukup && !generating ? (
                <span className="text-xs text-warning" role="status">
                  ⚠️ Saldo Premium Credit / Rupiah belum cukup untuk 0,5 Premium Credit (Rp500).{' '}
                  <a href="/topup/nexabot" className="font-semibold text-primary hover:underline">Top up dulu →</a>
                </span>
              ) : provider !== 'dirghi' && !nbBetaPromptOpsional && !prompt.trim() && !generating && (
                <span className="text-xs text-warning">✏️ Tulis prompt dulu di kotak atas, baru tombol Buat Video bisa diklik.</span>
              )}
              {!hasActiveKey && provider !== 'createpulse' && !pakaiKunciServer && (
                <a
                  href="/providers"
                  className="text-xs text-primary hover:underline flex items-center gap-1"
                >
                  <Key className="h-3 w-3" /> Tambah API key
                </a>
              )}
            </div>

            {status.show && (
               <div className="mt-4 rounded-xl border border-border/70 bg-card/40 p-3">
                 <div className="flex justify-between items-center text-xs mb-1">
                   <span>{status.text}</span>
                   <span className="font-mono text-muted-foreground">{status.time}</span>
                 </div>
                 <div role="progressbar" aria-label="Kemajuan pembuatan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.pct} className="h-1 rounded-full bg-border overflow-hidden">
                   <div
                     className="h-full transition-all bg-primary"
                     style={{ width: `${status.pct}%` }}
                   />
                 </div>
                 {posbotUnresolved && (
                   <Button size="sm" className="w-full mt-3" disabled={generating} onClick={resumePosbot}>
                     Lanjutkan pengecekan — tanpa generate ulang
                   </Button>
                 )}
                 {dirghiUnresolved && dirghiRecoveryRef.current && (
                   <Button size="sm" className="w-full mt-3" disabled={generating} onClick={resumeDirghi}>
                     Lanjutkan pengecekan ARKX Drghi — tanpa generate ulang
                   </Button>
                 )}
                 {dirghiAmbiguous && (
                   <div className="mt-3 text-xs text-warning">Submit ARKX Drghi belum jelas hasilnya. Generate ulang diblokir agar tidak dobel; hubungi admin untuk cek task/saldo.</div>
                 )}
                 {!posbotUnresolved && !dirghiUnresolved && !generating && status.pct === 100 && results.length > 0 && (
                   <Button
                     size="sm"
                     className="w-full mt-3"
                     onClick={handleGenerate}
                   >
                     <Rocket className="h-4 w-4" /> Generate Lagi
                   </Button>
                 )}
               </div>
             )}
 
              {compressDialog && (
                <div role="dialog" aria-modal="true" aria-live="polite" className="fixed inset-0 z-[80] flex items-center justify-center bg-background/70 px-4 backdrop-blur-sm">
                  <div className="w-[min(360px,90%)] rounded-2xl border border-primary/40 bg-card/95 p-5 shadow-2xl shadow-primary/20">
                    <div className="flex items-center gap-3">
                      <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
                      <div className="font-display text-sm text-foreground">Mengompres file.</div>
                    </div>
                    <div className="mt-3 text-xs text-muted-foreground break-words">{compressDialog.msg}</div>
                    <div role="progressbar" aria-label="Kemajuan mengompres file" aria-valuemin={0} aria-valuemax={100} aria-valuenow={typeof compressDialog.pct === 'number' ? Math.max(0, Math.min(100, compressDialog.pct)) : undefined} className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full bg-primary transition-all ${typeof compressDialog.pct === 'number' ? '' : 'animate-pulse'}`}
                        style={{ width: typeof compressDialog.pct === 'number' ? `${Math.max(0, Math.min(100, compressDialog.pct))}%` : '100%' }}
                      />
                    </div>
                    <div className="mt-3 text-[10px] uppercase tracking-widest text-muted-foreground text-center">Mohon tunggu sampai proses selesai</div>
                  </div>
                </div>
              )}
            </Section>
          </div>

      {/* Preview Dialog */}
      {showPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm" onClick={() => setShowPreview(false)}>
          <div className="w-[min(480px,92%)] rounded-2xl border border-border bg-card shadow-2xl p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-semibold">Konfirmasi Generate</h3>
              <button onClick={() => setShowPreview(false)} className="p-1 rounded-lg hover:bg-muted transition">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              {imgUrl && (
                <div className="flex items-center gap-3">
                  <img src={imgUrl} alt="Input" className="w-16 h-16 rounded-lg object-cover border border-border" />
                  <div className="text-xs text-muted-foreground">Input image</div>
                </div>
              )}

              <div className="rounded-xl border border-border bg-background/50 p-3 space-y-2">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Provider</span>
                  <span className="font-medium">{PROVIDER_CONFIGS[provider].icon} {PROVIDER_CONFIGS[provider].name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Model</span>
                  <span className="font-medium">{isNbNexavids ? `◆ ARKXVids 2.0 Premium · ${nvMeta.labelId} (${nvMeta.label})` : currentModel?.label || model}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Rasio</span>
                  <span className="font-medium">{ratio}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Durasi</span>
                  <span className="font-medium">{isNbNexavids ? (nvModeUi === 'img' ? 'Gambar (tanpa durasi)' : `${nvModeUi === 'extend' ? '+' : ''}${nvDuration}s`) : `${currentQuality?.duration || '?'}s`}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Est. Cost</span>
                  <span className="font-medium text-primary">{provider === 'createpulse' ? `Rp ${cpCost(currentModel?.apiModel).toLocaleString('id-ID')}` : provider === 'nexabot' ? nbCostLabel : provider === 'posbot' || provider === 'dirghi' ? `Rp ${totalCredits.toLocaleString('id-ID')}` : provider === 'seavi' ? `${totalCredits} token` : `${totalCredits} credits`}</span>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-background/50 p-3">
                <div className="text-xs text-muted-foreground mb-1">Prompt</div>
                <div className="text-sm break-words max-h-24 overflow-y-auto">{prompt.trim()}</div>
              </div>
            </div>

            <div className="flex gap-3 mt-5">
              <Button variant="outline" className="flex-1" onClick={() => setShowPreview(false)}>
                Batal
              </Button>
              <Button className="flex-1" onClick={() => { setShowPreview(false); handleGenerate() }}>
                <Rocket className="h-4 w-4" /> Generate Sekarang
              </Button>
            </div>
          </div>
        </div>
      )}
       </div>
      )}

      {/* Logs */}
      {logs.length > 0 && (
        <Section
          title={`📋 Log (${logs.length})`}
          right={
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  const text = logs.map((l) => `[${l.time}] ${l.msg}`).join('\n')
                  navigator.clipboard.writeText(text)
                  addToast('Log disalin ke clipboard', 'success')
                }}
                className="text-[11px] text-muted-foreground hover:text-foreground transition flex items-center gap-1"
              >
                <Copy className="h-3 w-3" />
                Copy
              </button>
              <button
                onClick={() => { clearLogs(); setLogs([]); }}
                className="text-[11px] text-destructive hover:text-destructive/80 transition"
              >
                Clear
              </button>
            </div>
          }
        >
          <div className="max-h-52 overflow-y-auto overflow-x-hidden text-[11px] font-mono space-y-0.5 rounded-xl bg-black/20 p-2">
            {logs.map((log, i) => (
              <div
                key={i}
                className={`break-all leading-relaxed ${
                  log.level === 'error'
                    ? 'text-destructive'
                    : log.level === 'success'
                    ? 'text-success'
                    : log.level === 'warn'
                    ? 'text-primary'
                    : log.level === 'debug'
                    ? 'text-slate-500'
                    : 'text-slate-400'
                }`}
              >
                <span className="text-slate-600">[{log.time}]</span>{' '}
                {log.level === 'error' && '❌ '}
                {log.level === 'success' && '✅ '}
                {log.level === 'warn' && '⚠️ '}
                {log.msg}
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Gallery / History */}
      <Section
        title={`🖼️ Galeri Hasil (${filteredGallery.length})`}
        sub="Riwayat semua video yang sudah di-generate"
        right={
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                if (window.confirm('Hapus semua log dan galeri? Tindakan ini tidak bisa dibatalkan.')) {
                  clearLogs()
                  clearResults()
                  setLogs([])
                  setGalleryItems([])
                  setResults([])
                  addToast('Semua log & galeri dihapus', 'success')
                }
              }}
              className="text-[11px] text-destructive hover:text-destructive/80 transition font-medium"
            >
              🗑️ Hapus Total
            </button>
            <input
              type="text"
              placeholder="Cari..."
              value={gallerySearch}
              onChange={(e) => setGallerySearch(e.target.value)}
              className="px-2 py-1 rounded-lg border border-border bg-card text-xs w-24 sm:w-48"
            />
            <select
              value={galleryFilter}
              onChange={(e) => setGalleryFilter(e.target.value)}
              className="px-2 py-1 rounded-lg border border-border bg-card text-xs max-w-[100px] sm:max-w-none"
            >
              <option value="all">Semua</option>
              {galleryProviders.map((p) => (
                <option key={p} value={p}>{PROVIDER_CONFIGS[p as ProviderId]?.icon} {PROVIDER_CONFIGS[p as ProviderId]?.name || p}</option>
              ))}
            </select>
          </div>
        }
      >
        {filteredGallery.length === 0 ? (
          <EmptyState
            icon={<Image className="h-8 w-8" />}
            title="Belum ada galeri"
            description="Hasil generate akan muncul di sini"
          />
        ) : (
          <>
            <div className="sm:hidden text-[10px] text-muted-foreground text-center mb-2">
              💡 Swipe kanan = Download, Swipe kiri = Hapus
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 [&>*]:min-w-[64px]">
            {filteredGallery.map((item) => {
              const isBlobUrl = item.url.startsWith('blob:')
              const alreadyProxied = item.url.includes('/api/public/video-proxy')
              const needsProxy = isBlobUrl || alreadyProxied ? false : /meitudata\.com|localhost/i.test(item.url)
              const directUrl = needsProxy ? `/api/public/video-proxy?url=${encodeURIComponent(item.url)}` : item.url
              const proxyFallback = isBlobUrl || alreadyProxied ? item.url : `/api/public/video-proxy?url=${encodeURIComponent(item.url)}`
              return (
                <Swipeable
                  key={item.id}
                  onSwipeLeft={() => removeGalleryItem(item.id)}
                  onSwipeRight={() => handleDownload(item.url, 0)}
                  leftAction={{ icon: <Trash2 className="h-4 w-4" />, label: 'Hapus', color: 'destructive' }}
                  rightAction={{ icon: <Download className="h-4 w-4" />, label: 'Download', color: 'emerald' }}
                >
                  <div className="relative rounded-xl border border-border bg-black/40">
                    {/nexavids_img|Generate Image/i.test(item.model || '') || /\.(jpe?g|png|webp)(\?|$)/i.test(item.url)
                      ? <img src={directUrl} alt={item.prompt?.slice(0, 80) || 'Hasil gambar ARKXVids 2.0'} className="w-full h-auto object-contain bg-black/40" loading="lazy" />
                      : <VideoPlayer directUrl={directUrl} proxyFallback={proxyFallback} rawUrl={item.url} ratio={item.ratio} />}
                    <div className="p-2 flex flex-col gap-1.5">
                      {item.inputImageUrl && !item.inputImageUrl.startsWith('blob:') && (
                        <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                          <img src={item.inputImageUrl} alt={item.prompt?.slice(0, 60) || 'Input riwayat video'} className="w-6 h-6 rounded object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }} />
                          <span className="truncate flex-1">Input: {item.prompt.slice(0, 40)}...</span>
                        </div>
                      )}
                      <div className="text-xs font-medium truncate">{item.prompt.slice(0, 60)}{item.prompt.length > 60 ? '...' : ''}</div>
                      <div className="flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                        {item.provider && <Badge variant="outline" className="text-[9px]">{PROVIDER_CONFIGS[item.provider as ProviderId]?.icon} {PROVIDER_CONFIGS[item.provider as ProviderId]?.name || item.provider}</Badge>}
                        {item.model && <Badge variant="outline" className="text-[9px]">{item.model}</Badge>}
                        {item.ratio && <Badge variant="outline" className="text-[9px]">{item.ratio}</Badge>}
                        {item.duration && <Badge variant="outline" className="text-[9px]">{item.duration}s</Badge>}
                      </div>
                      <div className="text-[10px] text-muted-foreground">{new Date(item.date).toLocaleString('id-ID')}</div>
                       <div className="flex items-center gap-1">
                        <a href={directUrl} target="_blank" rel="noreferrer" className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-primary/30 bg-primary/5 hover:bg-primary/10 px-3 py-2 text-xs font-medium text-primary transition">
                          <ExternalLink className="h-3.5 w-3.5" /> Buka
                        </a>
                        <button
                          onClick={() => handleDownload(item.url, 0, item.id)}
                          disabled={downloadingId === item.id}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-success/30 bg-success/5 hover:bg-success/10 px-3 py-2 text-xs font-medium text-success transition disabled:opacity-50"
                        >
                          {downloadingId === item.id ? (
                            <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading...</>
                          ) : (
                            <><Download className="h-3.5 w-3.5" /> Download</>
                          )}
                        </button>
                        {item.taskUrl && (
                          <a href={item.taskUrl} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-1 rounded-lg border border-violet-500/30 bg-violet-500/5 hover:bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-500 transition" title="Buka di provider untuk download tanpa watermark">
                            🌐 Open
                          </a>
                        )}
                        <button
                          onClick={() => removeGalleryItem(item.id)}
                          className="p-2 rounded-lg border border-destructive/30 bg-destructive/5 hover:bg-destructive/10 text-destructive transition"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-1.5">
                        {cdnUrls[item.id] ? (
                          <button
                            onClick={() => handleCopyCdnUrl(cdnUrls[item.id])}
                            className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-primary/30 bg-primary/5 hover:bg-primary/10 px-3 py-1.5 text-[11px] font-medium text-primary transition"
                          >
                            🔗 Copy CDN Link
                          </button>
                        ) : (
                          <button
                            onClick={() => handleCdnUpload(item.id, item.url)}
                            disabled={cdnUploading[item.id]}
                            className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-border hover:border-primary/30 hover:bg-primary/5 px-3 py-1.5 text-[11px] text-muted-foreground transition"
                          >
                            {cdnUploading[item.id] ? (
                              <><Loader2 className="h-3 w-3 animate-spin" /> Uploading...</>
                            ) : (
                              <>☁️ Upload to CDN</>
                            )}
                          </button>
                        )}
                      </div>
                      {!/nexavids_img|Generate Image/i.test(item.model || '') && !/\.(jpe?g|png|webp)(\?|$)/i.test(item.url) && (
                      <div className="mt-1.5">
                        <button
                          onClick={() => handleRemoveWatermark(item)}
                          disabled={!!wmBusy[item.id]}
                          title="Deteksi & bersihkan watermark otomatis, lalu unduh video bersih"
                          className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-warning/30 bg-warning/5 hover:bg-warning/10 px-3 py-1.5 text-[11px] font-medium text-warning transition disabled:opacity-70"
                        >
                          {wmBusy[item.id] ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              {wmBusy[item.id].stage} {wmBusy[item.id].pct}%
                            </>
                          ) : (
                            <><Eraser className="h-3 w-3" /> Hapus Watermark &amp; Download</>
                          )}
                        </button>
                      </div>
                      )}
                      {item.provider === 'nexabot' && /Omni Flash 1\.2|Omni Lama/.test(item.model || '') && !/\.(jpe?g|png|webp)(\?|$)/i.test(item.url) && (
                      <div className="mt-1.5">
                        <button
                          onClick={() => extendDariHasilOmni(item)}
                          disabled={omniExtendBusyId === item.id}
                          title="Jadikan video ini sumber mode Lanjutkan Video (Extend) Omni Flash"
                          className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-primary/30 bg-primary/5 hover:bg-primary/10 px-3 py-1.5 text-[11px] font-medium text-primary transition disabled:opacity-70"
                        >
                          {omniExtendBusyId === item.id ? (
                            <><Loader2 className="h-3 w-3 animate-spin" /> Mengambil video hasil…</>
                          ) : (
                            <>⏩ Lanjutkan Video (Extend)</>
                          )}
                        </button>
                      </div>
                      )}
                      {wmRefused[item.id] && (
                        <div className="mt-1.5">
                          <button
                            onClick={() => handleForceEngine(item)}
                            disabled={!!wmBusy[item.id]}
                            title="Paksa mesin AI meski deteksinya kurang yakin — hasilnya bisa lebih buruk dari video asal"
                            className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-violet/30 bg-violet/5 hover:bg-violet/10 px-3 py-1.5 text-[11px] font-medium text-violet transition disabled:opacity-70"
                          >
                            {wmBusy[item.id] ? (
                              <><Loader2 className="h-3 w-3 animate-spin" /> {wmBusy[item.id].stage} {wmBusy[item.id].pct}%</>
                            ) : (
                              <><BrainCircuit className="h-3 w-3" /> Paksa Mesin AI (deteksi longgar)</>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </Swipeable>
              )
            })}
          </div>
          </>
        )}
      </Section>



    </PageContent>
  )
}
