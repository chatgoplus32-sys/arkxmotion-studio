import { create } from 'zustand'
import type { RHTokenWallet } from '@/lib/runninghub'

export type ProviderId = 'weavy' | 'wavespeed' | 'magnific' | 'roboneo' | 'runninghub' | 'createpulse' | 'muse' | 'framia' | 'firefly' | 'leonardo' | 'gemini' | 'openai' | 'shotstack' | 'creatomate' | 'galleri5' | 'oneover' | 'genspark' | 'riverside' | 'nexabot' | 'seavi' | 'markastools' | 'freebeat' | 'posbot' | 'omni' | 'kie' | 'clipper' | 'dirghi' | 'universeai' | 'sml' | 'muller'

// Provider yang disembunyikan sementara dari UI member (menu, landing & Providers).
// Kode backend/page & token tersimpan tetap ada supaya bisa diaktifkan lagi
// dengan menghapus id dari daftar ini.
// - muse    : disembunyikan sementara
// - weavy   : API di-blok Cloudflare WAF dari semua IP server & CORS dari browser,
//             generate tidak bisa tanpa ekstensi → disembunyikan sampai ada jalur
//             server-side yang bisa tembus (pola clarify.ai butuh egress khusus).
// - freebeat: disembunyikan sementara dari UI member.
// - weavy   : disembunyikan sementara (3 Des 2026). Semua egress server ke
//             api.weavy.ai diblok WAF; jembatan browser sudah dibangun tapi
//             belum distabilkan untuk member. Kode & token tersimpan tetap ada.
// createpulse: provider sedang maintenance (11 Des 2026) — tampilkan hanya yang aktif.
export const HIDDEN_PROVIDERS: ProviderId[] = ['muse', 'freebeat', 'weavy', 'createpulse', 'clipper']

/**
 * Member TIDAK mengelola kredensial — semuanya dipegang server dan diisi admin
 * lewat System Settings. Daftar ini dipakai UI untuk menyembunyikan provider
 * yang masih membutuhkan API key/token milik member.
 */
export const SERVER_MANAGED_PROVIDERS: ProviderId[] = [
  'nexabot', 'seavi', 'posbot', 'runninghub', 'clipper', 'dirghi', 'universeai', 'sml', 'muller',
]

export interface ProviderKey {
  id: string
  key: string
  name?: string
  status: 'active' | 'expired' | 'invalid' | 'empty' | 'unknown'
  balance?: number | null
  email?: string
  lastChecked?: number
  /** Ringkasan kredit/poin hasil cek terakhir (mis. access token RunningHub). */
  creditDetail?: string
  creditCheckedAt?: number
  /** Snapshot terstruktur kredit access token RunningHub (video/image/poin). */
  creditWallet?: RHTokenWallet | null
  cookies?: string  // Session cookies for Genspark ask_proxy / ARKX Nxbot session mode
  cookiesAt?: number  // kapan cookie session disimpan (indikator masa berlaku)
  refreshToken?: string  // Riverside: refresh token pendamping JWT session
  telegramId?: string  // ARKX Nxbot: ID Telegram pemilik paket Unlimited (dikirim sebagai telegram_id saat submit)
}

export interface ProviderConfig {
  id: ProviderId
  name: string
  icon: string
  description: string
  keyPlaceholder: string
  keyFormat: string
  minCredits: number
  supportsBalance: boolean
}

export interface MaintenanceInfo {
  isMaintenance: boolean
  message: string
}

export const PROVIDER_CONFIGS: Record<ProviderId, ProviderConfig> = {
  wavespeed: {
    id: 'wavespeed',
    name: 'Wavespeed',
    icon: '⚡',
    description: 'Fast AI image and video generation',
    keyPlaceholder: 'Paste your Wavespeed API key...',
    keyFormat: 'API key',
    minCredits: 0.01,
    supportsBalance: true,
  },
  magnific: {
    id: 'magnific',
    name: 'Magnific',
    icon: '✨',
    description: 'AI upscaling and enhancement',
    keyPlaceholder: 'Paste your Magnific API key...',
    keyFormat: 'API key',
    minCredits: 0,
    supportsBalance: false,
  },
  roboneo: {
    id: 'roboneo',
    name: 'Roboneo',
    icon: '🤖',
    description: 'AI video generation with Seedance, Kling, and more',
    keyPlaceholder: 'Paste your Roboneo access token...',
    keyFormat: 'Access token (_v2...)',
    minCredits: 1,
    supportsBalance: true,
  },
  runninghub: {
    id: 'runninghub',
    name: 'RunningHub',
    icon: '🚀',
    description: 'RunningHub AI apps & workflows — Seedance, MiniMax H3, dll.',
    keyPlaceholder: 'Paste your RunningHub API key...',
    keyFormat: 'API key (32 chars)',
    minCredits: 0,
    supportsBalance: true,
  },
  createpulse: {
    id: 'createpulse',
    name: 'CreatePulse',
    icon: '💜',
    description: 'AI-powered video creation and editing platform',
    keyPlaceholder: 'Paste your CreatePulse API key...',
    keyFormat: 'API key',
    minCredits: 10,
    supportsBalance: true,
  },
  clipper: {
    id: 'clipper',
    name: 'Clipper',
    icon: '✂️',
    description: 'Clipper by cuplik.online — potong klip dari link video',
    keyPlaceholder: 'Paste API key cuplik (cpk_live_…)',
    keyFormat: 'API key cuplik (cpk_live_…)',
    minCredits: 0,
    supportsBalance: true,
  },
  weavy: {
    id: 'weavy',
    name: 'Weavy',
    icon: '🌊',
    description: 'AI video generation platform with Kling, Sora, and more',
    keyPlaceholder: 'Paste your Weavy token...',
    keyFormat: 'JWT token or API key',
    minCredits: 5,
    supportsBalance: true,
  },
  muse: {
    id: 'muse',
    name: 'MuseAI',
    icon: '✨',
    description: 'Chat, image & video via muse.ai — kredensial diatur admin, tanpa API key member',
    keyPlaceholder: 'Kredensial diatur admin di System Settings',
    keyFormat: 'Server-managed',
    minCredits: 10,
    supportsBalance: true,
  },
  framia: {
    id: 'framia',
    name: 'Framia',
    icon: '🎬',
    description: 'AI video and image generation via Converge AI workflows',
    keyPlaceholder: 'Paste your Framia Bearer token...',
    keyFormat: 'Bearer token (JWT)',
    minCredits: 1,
    supportsBalance: true,
  },
  firefly: {
    id: 'firefly',
    name: 'Firefly',
    icon: '🔥',
    description: 'Adobe Firefly video generation (Veo 3.1, Firefly Video)',
    keyPlaceholder: 'Paste your Firefly Bearer token...',
    keyFormat: 'Bearer token',
    minCredits: 5,
    supportsBalance: true,
  },
  leonardo: {
    id: 'leonardo',
    name: 'Leonardo',
    icon: '🎨',
    description: 'Leonardo AI video generation (Seedance, Kling, Veo, Wan, Gemini)',
    keyPlaceholder: 'Paste your Leonardo Bearer JWT (eyJ...eyJ...)',
    keyFormat: 'Bearer JWT (Cognito)',
    minCredits: 10,
    supportsBalance: true,
  },
  muller: {
    id: 'muller',
    name: 'ARKX Muller',
    icon: '🀄',
    description: 'Muller AI Open API — video, gambar & alat foto (mullerai.id)',
    keyPlaceholder: 'Tempel API key Muller (mlr_live_…)',
    keyFormat: 'API key',
    minCredits: 0,
    supportsBalance: true,
  },
  sml: {
    id: 'sml',
    name: 'ARKX SML',
    icon: '🎞️',
    description: 'WAN 3.0, Seedance 2.5 VIP, Happy WAN & Happy WAN Prime (api.smlgen1.biz.id)',
    keyPlaceholder: 'Tempel API key ARKX SML (Sml-…)',
    keyFormat: 'API key',
    minCredits: 0,
    supportsBalance: true,
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    icon: '💎',
    description: 'Google AI for text generation and analysis',
    keyPlaceholder: 'Paste your Gemini API key...',
    keyFormat: 'API key',
    minCredits: 0,
    supportsBalance: false,
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    icon: '🤖',
    description: 'GPT models for text generation',
    keyPlaceholder: 'Paste your OpenAI API key...',
    keyFormat: 'API key',
    minCredits: 0,
    supportsBalance: false,
  },
  shotstack: {
    id: 'shotstack',
    name: 'Shotstack',
    icon: '🎬',
    description: 'Cloud video rendering API — fallback for large files (≥400MB)',
    keyPlaceholder: 'Paste your Shotstack API key...',
    keyFormat: 'API key',
    minCredits: 0,
    supportsBalance: true,
  },
  creatomate: {
    id: 'creatomate',
    name: 'Creatomate',
    icon: '🎥',
    description: 'Cloud video rendering — template-based, batch rendering support',
    keyPlaceholder: 'Paste your Creatomate API key...',
    keyFormat: 'API key',
    minCredits: 0,
    supportsBalance: true,
  },
  galleri5: {
    id: 'galleri5',
    name: 'G5 AI Studio',
    icon: '🎬',
    description: 'Galleri5 AI Studio — Kling V3 & V2.6 motion control via Firebase refresh token (auto-refresh).',
    keyPlaceholder: 'Paste Firebase refresh token (AMf-...) atau JSON auth headers...',
    keyFormat: 'Firebase refresh token / auth headers JSON',
    minCredits: 60,
    supportsBalance: true,
  },
  oneover: {
    id: 'oneover',
    name: 'OneOver',
    icon: '🔮',
    description: 'OneOver AI — Grok Video, Seedance 2.0 & 2.5 (Supabase session token from oneover.com)',
    keyPlaceholder: 'Paste your OneOver access token (Supabase JWT from oneover.com)',
    keyFormat: 'Supabase JWT access_token (eyJ...)',
    minCredits: 1,
    supportsBalance: true,
  },
  genspark: {
    id: 'genspark',
    name: 'Genspark AI',
    icon: '⚡',
    description: 'Genspark Tool API — Kling V3 Motion Control, 14+ video models (Veo, Sora, Hailuo, PixVerse, etc.)',
    keyPlaceholder: 'Paste your Genspark API key (gsk-...)',
    keyFormat: 'API key (gsk-... atau gsk_...)',
    minCredits: 0,
    supportsBalance: false,
  },
  riverside: {
    id: 'riverside',
    name: 'Riverside',
    icon: '🎙️',
    description: 'Riverside AI — video/image generation & editing via riverside.com dashboard',
    keyPlaceholder: 'Paste token session (eyJ… JWT) atau Firebase refresh (AMf-…)...',
    keyFormat: 'JWT session / Firebase refresh token dari riverside.com (grab via script)',
    minCredits: 0,
    supportsBalance: false,
  },
  seavi: {
    id: 'seavi',
    name: 'ARKX SV labs',
    icon: '🌌',
    description: 'Video & image generation (Seedance 2.5, Kling 4.0, Wan 3.0 Prime, Motion Control) via api.seavilabs.site',
    keyPlaceholder: 'Paste your ARKX SV labs API key...',
    keyFormat: 'API key (sea-...)',
    minCredits: 1,
    supportsBalance: true,
  },
  nexabot: {
    id: 'nexabot',
    name: 'ARKX Nxbot',
    icon: '🔮',
    description: 'ARKX Nxbot AI via nexabot.id — dua model video: Omni Flash 1.2 (omni_flash), Omni Lama 10s (omni_lama)',
    keyPlaceholder: 'Paste your ARKX Nxbot API key (nxb_...)',
    keyFormat: 'API key (nxb_...)',
    minCredits: 0.15,
    supportsBalance: true,
  },
  markastools: {
    id: 'markastools',
    name: 'MarkasTools',
    icon: '🌀',
    description: 'MarkasTools via ai.markastools.id — Motion Control Markasflow (butuh langganan Rp 60rb/bulan di MarkasTools)',
    keyPlaceholder: 'Paste token akun MF-… (MarkasKeyTool)',
    keyFormat: 'Token MF-… + cookie session MarkasTools',
    minCredits: 0,
    supportsBalance: false,
  },
  freebeat: {
    id: 'freebeat',
    name: 'Freebeat AI',
    icon: '🍌',
    description: 'Freebeat AI via freebeat.ai — 31 model gambar: Nano Banana 2, Z-Image Turbo, Kling Image V3, Qwen, Wan, Seedream, Flux, GPT-Image, dll. Kredit dipotong langsung di akun freebeat.',
    keyPlaceholder: 'Paste your Freebeat API key...',
    keyFormat: 'API key dari profil akun freebeat.ai (sidebar → API)',
    minCredits: 0,
    supportsBalance: false,
  },
  posbot: {
    id: 'posbot',
    name: 'ARKX PSbot',
    icon: '🤖',
    description: 'ARKX PSbot Developer API — 55+ model AI (gambar, video, motion, lipsync, musik) dengan saldo Rupiah',
    keyPlaceholder: 'pb_live_...',
    keyFormat: 'Developer API key dari bot Telegram ARKX PSbot → menu Developer API',
    minCredits: 0,
    supportsBalance: true,
  },
  omni: {
    id: 'omni',
    name: 'Omni (Google Gemini)',
    icon: '🧠',
    description: 'Google Gemini Omni (omni-1.2-flash) — generate video 15 detik dari teks via API key Gemini',
    keyPlaceholder: 'Paste your Gemini API key...',
    keyFormat: 'API key dari Google AI Studio (aistudio.google.com)',
    minCredits: 0,
    supportsBalance: false,
  },
  kie: {
    id: 'kie',
    name: 'Kie AI',
    icon: '🎬',
    description: 'AI video generation — Kling 2.6 Motion Control',
    keyPlaceholder: 'Paste your Kie AI API key...',
    keyFormat: 'API key',
    minCredits: 0,
    supportsBalance: false,
  },
  dirghi: {
    id: 'dirghi',
    name: 'ARKX Drghi',
    icon: '🎞️',
    description: 'Kling Motion Control, Grok, Wan 3.0, dan MiniMax H3 — API key diatur admin, member memakai saldo Rupiah',
    keyPlaceholder: 'Kredensial diatur admin di System Settings',
    keyFormat: 'Server-managed',
    minCredits: 0,
    supportsBalance: true,
  },
  universeai: {
    id: 'universeai',
    name: 'ARKX Studio',
    icon: '🌌',
    description: 'Seedance 2.5, Wan 3.0, Kling 4, OmniFlash — API key diatur admin, member memakai saldo Rupiah',
    keyPlaceholder: 'Kredensial diatur admin di System Settings',
    keyFormat: 'Server-managed',
    minCredits: 0,
    supportsBalance: true,
  },
}

function getDefaultMaintenance(): Record<ProviderId, MaintenanceInfo> {
  return {
    wavespeed: { isMaintenance: false, message: '' },
    magnific: { isMaintenance: false, message: '' },
    roboneo: { isMaintenance: false, message: '' },
    runninghub: { isMaintenance: false, message: '' },
    createpulse: { isMaintenance: false, message: '' },
  weavy: { isMaintenance: false, message: '' },
    muse: { isMaintenance: false, message: '' },
    framia: { isMaintenance: false, message: '' },
    firefly: { isMaintenance: false, message: '' },
    leonardo: { isMaintenance: false, message: '' },
    gemini: { isMaintenance: false, message: '' },
    openai: { isMaintenance: false, message: '' },
    shotstack: { isMaintenance: false, message: '' },
    creatomate: { isMaintenance: false, message: '' },
    galleri5: { isMaintenance: false, message: '' },
    oneover: { isMaintenance: false, message: '' },
    genspark: { isMaintenance: false, message: '' },
    riverside: { isMaintenance: false, message: '' },
    nexabot: { isMaintenance: false, message: '' },
    seavi: { isMaintenance: false, message: '' },
    markastools: { isMaintenance: false, message: '' },
    freebeat: { isMaintenance: false, message: '' },
    posbot: { isMaintenance: false, message: '' },
    omni: { isMaintenance: false, message: '' },
    kie: { isMaintenance: false, message: '' },
    clipper: { isMaintenance: false, message: '' },
    dirghi: { isMaintenance: false, message: '' },
    universeai: { isMaintenance: false, message: '' },
    sml: { isMaintenance: false, message: '' },
    muller: { isMaintenance: false, message: '' },
  }
}

function isValidLeonardoJwt(token: string): boolean {
  return /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token.trim()) &&
         !isTokenExpired(token)
}

function isTokenExpired(token: string): boolean {
  const payload = decodeJwt(token)
  if (!payload?.exp) return false
  return Date.now() > payload.exp * 1000
}

function decodeJwt(token: string): Record<string, any> | null {
  try {
    const parts = token.split('.')
    if (parts.length < 2) return null
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = payload + '='.repeat((4 - payload.length % 4) % 4)
    if (typeof atob === 'function') {
      return JSON.parse(atob(padded))
    }
    const bytes = Uint8Array.from(padded, (c) => c.charCodeAt(0))
    const decoded = new TextDecoder().decode(bytes)
    return JSON.parse(decoded)
  } catch {
    return null
  }
}

export type ProviderState = {
  keys: Record<ProviderId, ProviderKey[]>
  activeProvider: ProviderId
  routing: Record<string, ProviderId>
  maintenance: Record<ProviderId, MaintenanceInfo>

  setActiveProvider: (provider: ProviderId) => void
  addKey: (provider: ProviderId, key: string, name?: string, refreshToken?: string) => void
  importKeys: (provider: ProviderId, tokenValues: string[], namePrefix?: string) => number
  removeKey: (provider: ProviderId, keyId: string) => void
  updateKeyStatus: (provider: ProviderId, keyId: string, status: ProviderKey['status'], balance?: number, email?: string) => void
  setKeyCreditDetail: (provider: ProviderId, keyId: string, detail: string | null, wallet?: RHTokenWallet | null) => void
  replaceKey: (provider: ProviderId, keyId: string, newKey: string, refreshToken?: string) => void
  setKeyCookies: (provider: ProviderId, keyId: string, cookies: string) => void
  setKeyTelegramId: (provider: ProviderId, keyId: string, telegramId: string) => void
  getActiveKey: (provider: ProviderId) => ProviderKey | null
  getFirstValidKey: (provider: ProviderId) => ProviderKey | null
  findKeyById: (provider: ProviderId, keyId: string) => ProviderKey | undefined
  getNextKey: (provider: ProviderId, excludeKeyIds?: string[]) => ProviderKey | null
  setRouting: (workflow: string, provider: ProviderId) => void
  getRouting: (workflow: string) => ProviderId
  fetchMaintenance: () => Promise<void>
  isProviderMaintenance: (provider: ProviderId) => boolean
  getMaintenanceMessage: (provider: ProviderId) => string
  loadFromStorage: () => void
  saveToStorage: () => void
}

const STORAGE_KEY = 'arkxmotion.providers'

function generateId(): string {
  return Math.random().toString(36).slice(2, 10)
}

// ── Placeholder key RunningHub ──────────────────────────────────────────────
// Provider RunningHub kini memakai akses token global yang dipegang server —
// pengguna tidak lagi punya API key sendiri. Banyak halaman mengecek
// "ada tidaknya key RunningHub" sebelum mengizinkan generate (Motion, H3,
// TryOn, Upscaler, dll.), jadi sediakan placeholder kalau pengguna belum
// menyimpan key apa pun. Nilai placeholder bukan rahasia: request asli selalu
// diautentikasi ulang oleh server dengan RUNNINGHUB_ACCESS_TOKEN.
export const RUNNINGHUB_SERVER_MANAGED_KEY = 'server-managed'

function seedRunningHubKeyIfEmpty(keys: Record<ProviderId, ProviderKey[]>): Record<ProviderId, ProviderKey[]> {
  if (!Array.isArray(keys.runninghub) || keys.runninghub.length > 0) return keys
  const seeded: Record<ProviderId, ProviderKey[]> = {
    ...keys,
    runninghub: [{
      id: generateId(),
      key: RUNNINGHUB_SERVER_MANAGED_KEY,
      name: 'RunningHub — token server',
      status: 'active',
    }],
  }
  // Harus ikut ditulis ke localStorage: beberapa halaman membaca
  // `arkxmotion.providers` langsung (bukan lewat store ini).
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded)) } catch { /* storage penuh — abaikan */ }
  }
  return seeded
}

function loadKeysFromStorage(): Record<ProviderId, ProviderKey[]> {
  // Bucket 'emix' sengaja dipertahankan di storage (bukan di ProviderId):
  // kunci Emix member yang tersimpan di browser TIDAK dihapus paksa saat
  // provider dihapus dari UI (2026-12-08) — hanya disembunyikan dan tidak
  // dipakai generate. Tanpa ini, migrasi loadKeys akan menganggapnya
  // 'stale' dan menghapusnya dari localStorage.
  const defaults: Record<ProviderId, ProviderKey[]> & { emix: ProviderKey[] } = {
    wavespeed: [],
    magnific: [],
    roboneo: [],
    runninghub: [],
    createpulse: [],
  weavy: [],
    muse: [],
    framia: [],
    firefly: [],
    leonardo: [],
    gemini: [],
    openai: [],
    shotstack: [],
    creatomate: [],
    galleri5: [],
    oneover: [],
    genspark: [],
    riverside: [],
    nexabot: [],
    seavi: [],
    markastools: [],
    freebeat: [],
    posbot: [],
    omni: [],
    emix: [],
    kie: [],
    clipper: [],
    dirghi: [],
    universeai: [],
    sml: [],
    muller: [],
  }
  const validIds = Object.keys(defaults) as string[]

  const mergeKnown = (src: unknown, out: Record<ProviderId, ProviderKey[]>, stale: string[]) => {
    if (!src || typeof src !== 'object') return
    for (const k of Object.keys(src as Record<string, unknown>)) {
      if (validIds.includes(k)) {
        const val = (src as Record<string, unknown>)[k]
        if (Array.isArray(val)) out[k as ProviderId] = val as ProviderKey[]
      } else {
        stale.push(k)
      }
    }
  }

  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const parsed = JSON.parse(stored)
      const result: Record<ProviderId, ProviderKey[]> = { ...defaults }
      const stale: string[] = []
      mergeKnown(parsed, result, stale)
      // Legacy wrapper {state:{keys:...}} dari lib lama yang sudah dihapus
      if (parsed?.state && typeof parsed.state === 'object') {
        mergeKnown(parsed.state.keys, result, stale)
      }
      if (stale.length > 0) {
        // Migrasi: simpan versi bersih sekali, hapus provider yang sudah dihapus (mis. pixera)
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(result)) } catch (e) { console.warn('[providerManager] Failed to save migrated keys:', e) }
      }
      return result
    }
  } catch (e) { console.warn('[providerManager] Failed to load keys from storage:', e) }
  return defaults
}

function loadRoutingFromStorage(): Record<string, ProviderId> {
  const defaults: Record<string, ProviderId> = {
    motion: 'runninghub',
    'narrative-video': 'gemini',
    storyboard: 'gemini',
    'bulk-fashion': 'runninghub',
    'image-to-video': 'createpulse',
    upscaler: 'magnific',
    'ai-influencer': 'gemini',
  }
  const validIds = Object.keys(PROVIDER_CONFIGS) as string[]
  try {
    const stored = localStorage.getItem('arkxmotion.routing')
    if (stored) {
      const parsed = JSON.parse(stored)
      const result: Record<string, ProviderId> = { ...defaults }
      let changed = false
      for (const [wf, p] of Object.entries(parsed)) {
        if (typeof p === 'string' && validIds.includes(p)) {
          result[wf] = p as ProviderId
        } else {
          // Nilai stale (mis. 'pixera') → pakai default & tandai untuk di-migrasi
          changed = true
        }
      }
      if (changed) {
        try { localStorage.setItem('arkxmotion.routing', JSON.stringify(result)) } catch (e) { console.warn('[providerManager] Failed to save migrated routing:', e) }
      }
      return result
    }
  } catch (e) { console.warn('[providerManager] Failed to load routing from storage:', e) }
  return defaults
}

export const useProviderManager = create<ProviderState>((set, get) => ({
  keys: seedRunningHubKeyIfEmpty(loadKeysFromStorage()),
  activeProvider: 'runninghub',
  routing: loadRoutingFromStorage(),
  maintenance: getDefaultMaintenance(),

  setActiveProvider: (provider) => {
    set({ activeProvider: provider })
    localStorage.setItem('arkxmotion.activeProvider', provider)
  },

  addKey: (provider, key, name, refreshToken) => {
    const newKey: ProviderKey = {
      id: generateId(),
      key,
      name: name || `Key ${get().keys[provider].length + 1}`,
      status: 'unknown',
      refreshToken,
    }
    
    // ✨ VALIDASI SAAT PENAMBAHAN: Validasi dan sesuaikan status
    if (provider === 'leonardo') {
      const isValid = isValidLeonardoJwt(newKey.key)
      newKey.status = isValid ? 'active' : 'invalid'
      
      if (!isValid) {
        console.warn(`[providerManager] Kunci Leonardo baru invalid: ${newKey.name}`)
      } else {
        console.log(`[providerManager] Kunci Leonardo baru valid: ${newKey.name}`)
      }
    }
    
    set((state) => {
      const updated = {
        ...state.keys,
        [provider]: [...state.keys[provider], newKey],
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
      return { keys: updated }
    })
  },

  importKeys: (provider, tokenValues, namePrefix) => {
    const existingKeys = new Set(get().keys[provider].map((k) => k.key))
    const prefix = namePrefix || `${provider.charAt(0).toUpperCase() + provider.slice(1)}`
    let added = 0
    const newKeys: ProviderKey[] = []

    for (const tv of tokenValues) {
      if (!existingKeys.has(tv)) {
        newKeys.push({
          id: generateId(),
          key: tv,
          name: `${prefix} #${get().keys[provider].length + added + 1}`,
          status: 'unknown',
        })
        existingKeys.add(tv)
        added++
      }
    }

    if (added > 0) {
      set((state) => {
        const updated = {
          ...state.keys,
          [provider]: [...state.keys[provider], ...newKeys],
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
        return { keys: updated }
      })
    }

    return added
  },

  removeKey: (provider, keyId) => {
    set((state) => {
      const updated = {
        ...state.keys,
        [provider]: state.keys[provider].filter((k) => k.id !== keyId),
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
      return { keys: updated }
    })
  },

  updateKeyStatus: (provider, keyId, status, balance, email?) => {
    set((state) => {
      const updated = {
        ...state.keys,
        [provider]: state.keys[provider].map((k) =>
          k.id === keyId
            ? { ...k, status, balance: balance ?? k.balance, email: email ?? k.email, lastChecked: Date.now() }
            : k
        ),
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
      return { keys: updated }
    })
  },

  setKeyCreditDetail: (provider, keyId, detail, wallet) => {
    set((state) => {
      const updated = {
        ...state.keys,
        [provider]: state.keys[provider].map((k) => {
          if (k.id !== keyId) return k
          const { creditDetail: _dropDetail, creditCheckedAt: _dropAt, creditWallet: _dropWallet, ...rest } = k
          return detail
            ? { ...rest, creditDetail: detail, creditCheckedAt: Date.now(), ...(wallet ? { creditWallet: wallet } : {}) }
            : rest
        }),
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
      return { keys: updated }
    })
  },

  replaceKey: (provider, keyId, newKey, refreshToken) => {
    set((state) => {
      const updated = {
        ...state.keys,
        [provider]: state.keys[provider].map((k) =>
          k.id === keyId
            ? { ...k, key: newKey, refreshToken: refreshToken ?? k.refreshToken, status: 'active', lastChecked: Date.now() }
            : k
        ),
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
      return { keys: updated }
    })
  },

  setKeyCookies: (provider, keyId, cookies) => {
    set((state) => {
      const updated = {
        ...state.keys,
        [provider]: state.keys[provider].map((k) =>
          k.id === keyId
            ? { ...k, cookies, cookiesAt: cookies ? Date.now() : undefined }
            : k
        ),
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
      return { keys: updated }
    })
  },

  setKeyTelegramId: (provider, keyId, telegramId) => {
    set((state) => {
      const updated = {
        ...state.keys,
        [provider]: state.keys[provider].map((k) =>
          k.id === keyId ? { ...k, telegramId } : k
        ),
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
      return { keys: updated }
    })
  },

  getActiveKey: (provider) => {
    const keys = get().keys[provider]
    const config = PROVIDER_CONFIGS[provider]
    const minCredits = config?.minCredits || 0
    
    if (config?.supportsBalance && minCredits > 0) {
      const validKey = keys.find((k) => k.status === 'active' && k.balance !== null && k.balance !== undefined && k.balance >= minCredits)
      if (validKey) return validKey
    }
    
    return keys.find((k) => k.status === 'active') || keys[0] || null
  },
  getFirstValidKey: (provider) => {
    const keys = get().keys[provider] || []
    const config = PROVIDER_CONFIGS[provider]
    const minCredits = config?.minCredits || 0
    
    if (config?.supportsBalance && minCredits > 0) {
      const validKey = keys.find((k) => 
        (k.status === 'active' || k.status === 'unknown') &&
        k.balance !== null && k.balance !== undefined &&
        k.balance >= minCredits
      )
      if (validKey) return validKey
    }
    
    return keys.find((k) => k.status === 'active' || k.status === 'unknown') || null
  },

  findKeyById: (provider, keyId) => {
    return get().keys[provider]?.find((k) => k.id === keyId)
  },

  getNextKey: (provider, excludeKeyIds = []) => {
    const keys = get().keys[provider] || []
    const exclude = new Set(excludeKeyIds)
    const config = PROVIDER_CONFIGS[provider]
    const minCredits = config?.minCredits || 0
    
    if (config?.supportsBalance && minCredits > 0) {
      const validKey = keys.find((k) => 
        !exclude.has(k.id) && 
        (k.status === 'active' || k.status === 'unknown') &&
        k.balance !== null && k.balance !== undefined && 
        k.balance >= minCredits
      )
      if (validKey) return validKey
    }
    
    return (
      keys.find((k) => !exclude.has(k.id) && (k.status === 'active' || k.status === 'unknown')) ||
      keys.find((k) => !exclude.has(k.id)) ||
      null
    )
  },

  setRouting: (workflow, provider) => {
    set((state) => {
      const updated = { ...state.routing, [workflow]: provider }
      localStorage.setItem('arkxmotion.routing', JSON.stringify(updated))
      return { routing: updated }
    })
  },

  getRouting: (workflow) => {
    return get().routing[workflow] || 'runninghub'
  },

  fetchMaintenance: async () => {
    try {
      const response = await fetch('/api/public/maintenance')
      if (response.ok) {
        const data = await response.json()
        const maintenance = getDefaultMaintenance()
        for (const [provider, info] of Object.entries(data.maintenance)) {
          if (provider in maintenance) {
            maintenance[provider as ProviderId] = info as MaintenanceInfo
          }
        }
        set({ maintenance })
      }
    } catch (e) { console.warn('[providerManager] Failed to load maintenance:', e) }
  },

  isProviderMaintenance: (provider) => {
    return get().maintenance[provider]?.isMaintenance || false
  },

  getMaintenanceMessage: (provider) => {
    return get().maintenance[provider]?.message || ''
  },

  loadFromStorage: () => {
    set({
      keys: loadKeysFromStorage(),
      routing: loadRoutingFromStorage(),
    })
  },

  saveToStorage: () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(get().keys))
    localStorage.setItem('arkxmotion.routing', JSON.stringify(get().routing))
  },
}))