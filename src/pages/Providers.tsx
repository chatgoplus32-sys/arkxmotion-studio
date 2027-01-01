import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader, PageContent } from '@/components/layout'
import { Button, Input, Textarea, Badge } from '@/components/ui'
import {
  Check,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  RefreshCw,
  Loader2,
  Upload,
  ShoppingCart,
  ChevronDown,
  Key,
  ExternalLink,
  Wrench,
  Wallet,
  Gift,
} from 'lucide-react'
import { useProviderManager, ProviderId, PROVIDER_CONFIGS, HIDDEN_PROVIDERS, RUNNINGHUB_SERVER_MANAGED_KEY } from '@/stores/providerManager'
import { fetchClipperWallet } from '@/lib/clipperWallet'
import { clipperLimitFromMasterCheck, clipperLimitFromWallet } from '@/lib/clipperLimit'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'
import { syncCreditsToDbAsAdmin } from '@/lib/tokenAutoSync'
import ProviderStatusBar from '@/components/providers/ProviderStatusBar'
import TokenSyncHistory from '@/components/providers/TokenSyncHistory'
import { checkRoboneoBalance } from '@/lib/roboneo'
import { fetchLeonardoBalance } from '@/lib/leonardo'
import {
  checkRunningHubBalance,
  claimRunningHubDailyGift,
  getRhUsage,
  clearRhUsage,
  parseRunningHubApiKeyInput,
  formatRhWalletDetail,
  formatRhWalletBadges,
  readRhCreditSnapshot,
  saveRhCreditSnapshot,
  RH_CREDIT_EVENT,
  type RHTokenWallet,
  type RhCreditSnapshot,
} from '@/lib/runninghub'
import {
  fetchRunningHubAutoClaim,
  saveRunningHubAutoClaim,
  runRunningHubAutoClaimNow,
  sleep as sleepRhAutoClaim,
  type RhAutoClaimStatus,
} from '@/lib/runninghubDailyClaim'
import { checkFireflyBalance } from '@/lib/firefly'
import { parseNexabotCookieInput, parseNexabotApiKeyInput } from '@/lib/nexabot'
import { NEXABOT_CHECK_TIMEOUT_MS } from '@/lib/nexabot-constants'
import { fetchSeaviBalance } from '@/lib/seavi'
import { fetchPosbotBalance } from '@/lib/posbot'
import { fetchDirghiBalance } from '@/lib/dirghi'
import { fetchUniverseAiBalance } from '@/lib/universeai'
import { fetchFreebeatCredits } from '@/lib/freebeat'
import { checkEmixKieKey } from '@/lib/emixKie'
import { refreshNexabotSessionMonitor } from '@/lib/nexabotSessionMonitor'
import { NEXABOT_PRICE_FALLBACK } from '@/lib/nexabotWallet'
import { checkGalleri5Balance, isGalleri5TokenError } from '@/lib/galleri5'

const PROVIDER_COLORS: Record<string, string> = {
  brain: '#f472b6',
  wavespeed: '#38bdf8',
  roboneo: '#34d399',
  runninghub: '#f97316',
  framia: '#fb923c',
  galleri5: '#e879f9',
  leonardo: '#facc15',
  render: '#94a3b8',
  createpulse: '#c084fc',
  oneover: '#a78bfa',
  firefly: '#FF6A00',
  riverside: '#FF6B6B',
  nexabot: '#00D4AA',
  seavi: '#7C6FE8',
  markastools: '#7fd3ff',
  freebeat: '#F5C542',
  posbot: '#14b8a6',
  dirghi: '#d946ef',
  universeai: '#06b6d4',
  clipper: '#f59e0b',
  omni: '#8B5CF6',
  weavy: '#0ea5e9',
}

/**
 * Tujuan tombol isi-saldo per provider (wallet sendiri vs top up manual).
 * Provider tanpa dompet (Roboneo/Framia, dll.) memakai kunci milik
 * member sendiri, jadi top up-nya diajukan ke admin lewat halaman manual.
 */
/** Access token RunningHub = JWT (header base64 "eyJ..."). */
function isRhJwtKey(key: string): boolean {
  return /^eyJ[A-Za-z0-9_-]+\./.test(String(key || '').trim())
}

/** Token akun Markasflow (MarkasKeyTool): MF- + karakter acak. */
const MF_TOKEN_RE = /^MF-[A-Za-z0-9]{10,}$/

/** Ambil semua token MF- dari teks bebas (satu per baris / dipisah spasi atau koma). */
function extractMfTokens(text: string): string[] {
  const out: string[] = []
  for (const raw of String(text || '').split(/[\s,;]+/)) {
    const t = raw.trim()
    if (t && MF_TOKEN_RE.test(t) && !out.includes(t)) out.push(t)
  }
  return out
}

function topupCta(provider: string): { route: string; label: string } {  if (provider === 'createpulse') return { route: '/topup/createpulse', label: 'Topup CreatePulse' }
  if (provider === 'seavi') return { route: '/topup/seavi', label: 'Topup ARKX SV labs' }
  if (provider === 'posbot') return { route: '/topup/posbot', label: 'Topup ARKX PSbot' }
  if (provider === 'dirghi') return { route: '/topup/dirghi', label: 'Topup ARKX Drghi' }
  if (provider === 'universeai') return { route: '/topup/universeai', label: 'Topup ARKX Studio' }
  if (provider === 'runninghub') return { route: '/topup/kie', label: 'Top Up Kie AI (pengganti RunningHub)' }
  if (provider === 'clipper') return { route: '/topup/clipper', label: 'Topup Clipper' }
  if (provider === 'nexabot') return { route: '/topup/nexabot', label: 'Topup ARKX Nxbot' }
  return { route: `/topup/manual?provider=${encodeURIComponent(provider)}`, label: 'Topup Manual' }
}

const PROVIDER_LIST = [
  { key: 'brain', label: 'Brain (Gemini)', desc: 'Dipakai Produk Storyboard & Naratif Video Maker. Multi-key auto-rotate saat kena limit/429.' },
  { key: 'wavespeed', label: 'Wavespeed', desc: 'Provider alternatif — cek balance via api.wavespeed.ai/api/v3/balance.' },
  { key: 'roboneo', label: 'Roboneo', desc: 'AI video generation via Roboneo (Meitu) — Seedance 2.0, Kling 3.0, Wan 2.6, Sora 2, VEO 3.0, Happy Horse, Google Omni.' },
  { key: 'runninghub', label: 'RunningHub', desc: 'RunningHub AI apps & workflows — MiniMax H3 VLOG, UGC Storyboard, Try-On, dll. Provider sudah tidak aktif (KOID): top up ditutup sementara, saldo lama dimigrasi ke Kie AI.' },
  { key: 'clipper', label: 'Clipper', desc: 'Clipper by cuplik.online — potong klip viral dari link YouTube, TikTok, IG, FB, atau Threads. Analisis gratis, render dipotong dari saldo Clipper / Unlimited Harian. Kunci server, tanpa API key sendiri.' },
  { key: 'framia', label: 'Framia', desc: 'Canvas workflow (Converge AI) — semua node & recipe: image, video, avatar, garment, storyboard.' },
  { key: 'leonardo', label: 'Leonardo.ai', desc: 'app.leonardo.ai via Cognito Bearer JWT — Text-to-Image (Phoenix, Diffusion XL, Kino, Anime, Vision).' },
  { key: 'createpulse', label: 'CreatePulse', desc: 'Video generation (Seedance 2.0 FAST) via createpulse.online — pakai API key sendiri.' },
  { key: 'galleri5', label: 'G5 AI Studio', desc: 'Motion Control (Kling V3 & V2.6 motion transfer) via aistudio.galleri5.com — Firebase refresh token (auto-refresh).' },
  { key: 'oneover', label: 'OneOver', desc: 'Video generation (Grok, Seedance 2.0/2.5, Kling, LTX) via oneover.com — Supabase session token.' },
  { key: 'firefly', label: 'Adobe Firefly', desc: 'Video generation (Veo 3.1, Firefly Video) via firefly.adobe.com — Adobe IMS Bearer token.' },
  { key: 'genspark', label: 'Genspark AI', desc: 'Kling V3 Motion Control + 14 video models (Veo, Sora, Hailuo, PixVerse) via genspark.ai Tool API — API key (gsk-...).' },
  { key: 'riverside', label: 'Riverside', desc: 'Riverside Business API — Professional video/audio recording, editing, and production platform.' },
  { key: 'seavi', label: 'ARKX SV labs', desc: 'Video & image generation (Seedance 2.5 Multi, Kling 3, Motion Control) via api.seavilabs.site — API key (sea-...), saldo token bersama.' },
  { key: 'nexabot', label: 'ARKX Nxbot', desc: 'ARKX Nxbot AI via nexabot.id – dua model video: Omni Flash 1.2, Omni Lama 10s. Member cukup top up saldo atau Paket Unlimited; generate memakai kunci server, tanpa API key.' },
  { key: 'markastools', label: 'MarkasTools', desc: 'MarkasTools via ai.markastools.id — Motion Control MarkasFlow. Token akun MF- (MarkasKeyTool) didaftarkan sebagai akun "Markasflow", lalu dipakai otomatis (rotasi oleh MarkasTools). Butuh langganan MarkasTools + cookie session.' },
  { key: 'freebeat', label: 'Freebeat AI', desc: '31 model gambar (Nano Banana 2, Z-Image Turbo, Kling Image V3, Qwen, Wan, Seedream, Flux, GPT-Image) via freebeat.ai — API key dari profil akun, kredit dipotong langsung di akun freebeat.' },
  { key: 'posbot', label: 'ARKX PSbot', desc: 'ARKX PSbot Developer API v1 — 120+ model AI: gambar, video T2V/I2V/R2V, motion control, lipsync, TTS & musik. Saldo Rupiah dipotong per generate, job gagal direfund 100% otomatis.' },
  { key: 'weavy', label: 'Weavy', desc: 'AI video generation platform (Kling, Sora, dan lainnya) — paste JWT token atau API key Weavy.' },
  { key: 'omni', label: 'Omni (Google Gemini)', desc: 'Omni (omni-1.2-flash) via freebeat.ai — generate video 15 detik dari teks. Kredit dipotong langsung di akun freebeat.' },
  { key: 'dirghi', label: 'ARKX Drghi', desc: 'Dirghi Motion Ultra HD, Motion Control HD+, dan Wan 3.0 Ref — hanya model Ready. API key diatur admin; member top up saldo Rupiah.' },
  { key: 'universeai', label: 'ARKX Studio', desc: 'Seedance 2.5, Wan 3.0, Kling 4, OmniFlash 1.2 & MuseAI via api.universeai.id — API key diatur admin; member top up saldo Rupiah per combo durasi/resolusi.' },
  { key: 'kie', label: 'Kie AI', desc: 'Kling 3.0 & 2.6 Motion Control via api.kie.ai — top up saldo Kie AI lalu generate pakai token master dari pool operator, atau pakai API key milik member (tagihan mengikuti akun Kie AI).' },
] as const

const MENU_HIDDEN_PROVIDERS = [
  'brain',
  'wavespeed',
  'roboneo',
  'framia',
  'leonardo',
  'oneover',
  'firefly',
  'genspark',
  'riverside',
  'galleri5',
  // MarkasTools disembunyikan sementara: butuh langganan Rp 60rb/bulan
  // (paket Bulanan) sebelum token MF- bisa dipakai. Kode & token yang sudah
  // disimpan TIDAK dihapus — cukup hapus baris ini untuk menghidupkan lagi.
  'markastools',
] as const

const HIDDEN_FROM_MENU = new Set<string>([...HIDDEN_PROVIDERS, ...MENU_HIDDEN_PROVIDERS])
// Member hanya melihat provider server-managed — kredensialnya ada di System Settings admin.
const VISIBLE_PROVIDER_LIST = PROVIDER_LIST.filter(
  p => !HIDDEN_FROM_MENU.has(p.key),
)
const DEFAULT_PROVIDER = VISIBLE_PROVIDER_LIST[0]?.key || 'brain'

const SERVER_KEY_PROVIDERS: Record<string, { label: string; route: string; cost: string; toolRoute?: string; toolLabel?: string }> = {
  nexabot: { label: 'ARKX Nxbot', route: '/topup/nexabot', cost: '' },
  seavi: { label: 'ARKX SV labs', route: '/topup/seavi', cost: 'Biaya tiap generate dipotong dari saldo ARKX SV labs sesuai model yang dipilih.' },
  posbot: { label: 'ARKX PSbot', route: '/topup/posbot', cost: 'Biaya tiap generate dipotong dari saldo ARKX PSbot sesuai model yang dipilih; job gagal direfund otomatis.' },
  runninghub: { label: 'RunningHub', route: '/topup/kie', cost: 'Top up RunningHub dihentikan sementara — provider sudah tidak aktif (KOID). Saldo lama dimigrasi ke Kie AI; top up & generate dilanjutkan di Kie AI (Rp 1.500/generate).' },
  dirghi: { label: 'ARKX Drghi', route: '/topup/dirghi', cost: 'Motion Control Rp3.000/generate (3 kredit); model lain mengikuti tarif kredit provider × Rp1.000. Job gagal direfund otomatis.' },
  universeai: { label: 'ARKX Studio', route: '/topup/universeai', cost: 'Harga per combo model/durasi/resolusi (mis. OmniFlash Rp540, Seedance mulai Rp6.750). Job gagal direfund otomatis.' },
  clipper: { label: 'Clipper', route: '/topup/clipper', cost: 'Analisis link gratis. Tiap render klip dipotong Rp 700/klip dari saldo Clipper member atau gratis selama Paket Unlimited Harian aktif. Admin memakai saldo server Rp 200/klip. Render gagal direfund otomatis.', toolRoute: '/tools/clipper', toolLabel: 'Buka Tool Clipper' },
}

const TOKEN_GUIDE: Record<string, {
  url: string
  urlLabel: string
  prefix?: string
  steps: Array<{ text: string; link?: { url: string; label: string }; code?: string }>
  tip?: string
}> = {
  posbot: {
    url: 'https://api.posbot.web.id',
    urlLabel: 'api.posbot.web.id',
    prefix: 'pb_live_…',
    steps: [
      { text: 'Buka bot Telegram resmi ARKX PSbot, lalu masuk ke menu "Developer API".' },
      { text: 'Buat API key baru — nilainya berawalan pb_live_…' },
      { text: 'Paste ke textarea di sebelah. Satu baris = satu kunci; tambah beberapa untuk rotasi otomatis saat saldo habis.' },
      { text: 'Generate memotong Saldo Generate (Rupiah) di akun ARKX PSbot Anda; job gagal direfund 100% otomatis.' },
    ],
    tip: 'Status operasional tiap model (active / maintenance / disabled) dibaca langsung dari ARKX PSbot dan tampil di halaman generate.',
  },
  brain: {
    url: 'https://aistudio.google.com/api-keys',
    urlLabel: 'aistudio.google.com/api-keys',
    prefix: 'AIza… / AQ…',
    steps: [
      { text: 'Buka Google AI Studio dan login pakai akun Google.' },
      { text: 'Klik tombol "Create API key" (pojok kanan atas).' },
      { text: 'Pilih project Google Cloud (atau "Create API key in new project").' },
      { text: 'Copy key yang muncul — bisa diawali AIza… (legacy) atau AQ… (auth key baru).' },
      { text: 'Paste ke textarea di sebelah. Boleh tambah banyak key sekaligus (1 per baris) untuk auto-rotate saat kena limit gratis.' },
    ],
    tip: 'Free tier Gemini: 15 request/menit, 1 juta token/hari untuk gemini-2.5-flash. Format AQ… adalah auth key baru Gemini dan tetap valid sebagai API key.',
  },
  wavespeed: {
    url: 'https://wavespeed.ai/accesskey',
    urlLabel: 'wavespeed.ai/accesskey',
    prefix: 'wsk_live_…',
    steps: [
      { text: 'Register/login di wavespeed.ai.' },
      { text: 'Buka menu Dashboard → API Keys.' },
      { text: 'Klik "Create API Key", beri nama (mis. "aatools"), copy key wsk_live_…' },
      { text: 'Top-up saldo minimal $5 di menu Billing (bayar per detik video, mulai $0.04/s).' },
      { text: 'Paste key ke input di sebelah, klik Cek Saldo untuk verifikasi balance USD.' },
    ],
    tip: '1 klip 5 detik Kling v2.1 Standard ≈ $0.25. Saldo $5 = ±20 klip.',
  },
  roboneo: {
    url: 'https://www.roboneo.com/cli/en',
    urlLabel: 'roboneo.com/cli',
    prefix: '_v2… (ROBONEO_ACCESS_KEY dari CLI — long-lived)',
    steps: [
      { text: 'REKOMENDASI: pakai access-key dari Roboneo CLI supaya token tetap hidup meski browser di-logout.' },
      { text: 'Install CLI di terminal: `npm install -g roboneo-cli` lalu jalankan `roboneo login` (browser akan terbuka untuk otorisasi).', code: 'npm install -g roboneo-cli\nroboneo login' },
      { text: 'Setelah login sukses, CLI menampilkan `export ROBONEO_ACCESS_KEY=_v2…` — copy string setelah `=` (tanpa tanda kutip).' },
      { text: 'Paste ke input di sebelah. Key ini long-lived (bulan+), tidak mati saat kamu logout dari roboneo.com di browser.' },
      { text: 'Simpan beberapa key sekaligus (multi-akun) → auto-rotate saat rate-limit / credit habis. Token tersimpan di akunmu, sinkron antar device, dan bisa di-transfer via Token Bank.' },
      { text: 'Alternatif (session token, cepat expired): DevTools → Application → Local Storage → https://www.roboneo.com → copy value `access-token`.' },
    ],
    tip: 'Model yang didukung: Seedance 2.0, Kling 3.0, Wan 2.6, Sora 2, VEO 3.0, Happy Horse, Google Omni, Gemini Nano Banana 2. Panduan resmi: roboneo.com/cli/en.',
  },

  framia: {
    url: 'https://framia.converge.ai/',
    urlLabel: 'framia.converge.ai',
    prefix: 'eyJhbGci... (Auth0 access_token, BUKAN id_token eyJjdHki...)',
    steps: [
      { text: 'Klik tombol "Grab Token dari framia.converge.ai" di bawah input → script copied ke clipboard.' },
      { text: 'Buka ', link: { url: 'https://framia.converge.ai', label: 'framia.converge.ai' }, },
      { text: 'Login dengan akun Google / email.' },
      { text: 'Buka DevTools Console (F12 → Console), paste script & Enter.' },
      { text: 'Access token (eyJhbGci...) otomatis copy ke clipboard.' },
      { text: 'Paste ke input di sebelah.' },
    ],
    tip: '⚠️ Penting: Framia pakai Auth0. Token harus eyJhbGci... (access_token), BUKAN eyJjdHki... (id_token/JWE). Kalau token kamu dimulai eyJjdHki, itu salah — pakai Grab Token button.',
  },
  leonardo: {
    url: 'https://app.leonardo.ai/',
    urlLabel: 'app.leonardo.ai',
    prefix: 'eyJ... (Cognito Bearer JWT, ~1 jam)',
    steps: [
      { text: 'Login di app.leonardo.ai (Google / email).' },
      { text: 'Buka DevTools (F12) → tab Network → filter \'api.leonardo.ai\'.' },
      { text: 'Klik salah satu request GraphQL → Headers → Request Headers.' },
      { text: 'Copy value header "authorization" — HANYA bagian setelah "Bearer " (dimulai dengan eyJ...).' },
      { text: 'Paste ke input di sebelah. Token Cognito berumur ~1 jam; setelah expired, ambil ulang dari Network tab (multi-token akan auto-rotate).' },
    ],
    tip: 'Model default: Phoenix, Leonardo Diffusion XL, Kino XL, Anime XL, Vision XL — semua otomatis muncul di halaman Generate → Leonardo.',
  },

  createpulse: {
    url: 'https://createpulse.online',
    urlLabel: 'createpulse.online',
    prefix: 'cp_… (API Key)',
    steps: [
      { text: 'Buka createpulse.online dan login (Google / email).' },
      { text: 'Buka menu Profile → API Keys (atau Dashboard).' },
      { text: 'Klik "Create API Key", beri nama.' },
      { text: 'Copy key cp_… — paste ke input di sebelah.' },
      { text: 'Top up saldo minimal Rp 10.000 di menu Top Up. Harga per generate mengikuti System Settings → Harga Token & Wallet.' },
      { text: 'Multi-key akan auto-rotate saat quota / balance habis.' },
    ],
    tip: 'Model: Seedance 2.0 (FAST) — tarif mengikuti System Settings → Harga Token & Wallet. Saldo tersimpan di akunmu, bisa dipakai dari mana saja.',
  },
  runninghub: {
    url: 'https://www.runninghub.ai/enterprise-api/consumerApi',
    urlLabel: 'runninghub.ai/enterprise-api/consumerApi',
    prefix: 'API key atau access token (JWT eyJ… )',
    steps: [
      { text: 'Buka runninghub.ai dan login.' },
      { text: 'API key: halaman API Key → "Create API Key" → copy key. Access token: salin JWT (eyJ…) dari sesi login browser.' },
      { text: 'Copy key/token → paste ke input di sebelah. Keduanya diterima.' },
    ],
    tip: 'Tempel key mentah, "Bearer <key>", header apiKey: …, cURL, atau access token JWT — semuanya dibaca. Access token membaca saldo akun (poin) + kredit gratis video/image + poin harian; RH Coin lama sudah tidak dipakai RunningHub. Pesan "tidak dikenali" = key dihapus/di-rotate di RunningHub, buat key baru. Token MF-… milik MarkasTools — atur di panel MarkasTools, bukan di sini.',
  },
  render: {
    url: 'https://shotstack.io/dashboard/',
    urlLabel: 'shotstack.io / creatomate.com',
    prefix: 'shotstack: … | creatomate: …',
    steps: [
      { text: 'Default render pakai FFmpeg WASM di browser (gratis, tanpa key). Cloud render hanya perlu bila video > 400 MB.' },
      { text: 'Shotstack: register di shotstack.io → Dashboard → API Keys. Free tier 20 menit/bulan.' },
      { text: 'Creatomate: register di creatomate.com → Project Settings → API. Free tier 50 render/bulan.' },
      { text: 'Paste key di panel Shotstack / Creatomate di sebelah. Bila kosong, dropdown Render engine akan disabled.' },
    ],
    tip: 'FFmpeg = default, gratis, di device kamu. Cloud = fallback untuk file besar / batch panjang.',
  },
  galleri5: {
    url: '/plugins',
    urlLabel: 'AA Plug-IN → AA Grabber Galery5',
    prefix: 'AMf-... (refresh token) atau eyJ... (ID token) atau JSON headers — AUTO-SYNC: extension auth-helper mengirim token terbaru otomatis',
    steps: [
      { text: 'Cara cepat: buka menu AA Plug-IN → install "AA Grabber — Galery5", login di tab Akun, buka aistudio.galleri5.com, klik Ambil Token → otomatis masuk Token Manager.' },
      { text: 'Cara manual: login di aistudio.galleri5.com (Google / email).' },
      { text: 'Buka DevTools (F12) → Application → IndexedDB → firebaseLocalStorageDb → firebaseLocalStorage.' },
      { text: 'Buka entry firebase:authUser:... → stsTokenManager.' },
      { text: 'Copy value refreshToken (diawali AMf-...) — atau copy idToken (diawali eyJ...) jika ingin pakai ID token langsung.' },
      { text: 'Paste ke input di sebelah. Bisa banyak token (1 per baris) untuk auto-rotate.' },
      { text: 'Refresh token tahan lama — app menukarnya otomatis ke ID token tiap ~1 jam, jadi sisa credit tetap terbaca tanpa ambil ulang.' },
    ],
    tip: 'Galery5 dipakai khusus Motion Control (Kling V3 Standard 100 cr, V2.6 Pro 120 cr, V2.6 Standard 60 cr). Format: refresh token (AMf-...) recommended, ID token (eyJ...) juga bisa.',
  },
  oneover: {
    url: 'https://oneover.com/create/animate',
    urlLabel: 'oneover.com',
    prefix: 'JSON: { access_token, refresh_token } atau refresh_token langsung — AUTO-SYNC: extension auth-helper mengirim token terbaru otomatis',
    steps: [
      { text: 'Buka ', link: { url: 'https://oneover.com', label: 'oneover.com' }, },
      { text: 'Login dengan akun yang sudah berlangganan.' },
      { text: 'Klik tombol "Grab Token dari oneover.com" di bawah input → script copied ke clipboard.' },
      { text: 'Buka DevTools Console (F12 → Console) di oneover.com, paste script & Enter.' },
      { text: 'Token JSON (access_token + refresh_token) otomatis copy ke clipboard.' },
      { text: 'Paste ke input di sebelah — app akan auto-parse JSON & simpan refresh_token.' },
    ],
    tip: 'OneOver pakai Supabase auth. Refresh token berumur ~30 hari & auto-refresh access token. Bila generate gagal, ambil ulang token dari oneover.com.',
  },
  firefly: {
    url: 'https://firefly.adobe.com/generate/video',
    urlLabel: 'firefly.adobe.com',
    prefix: 'JSON: { token, apiKey, account, session } atau token langsung — AUTO-SYNC: extension auth-helper mengirim token terbaru otomatis (IMS ~1 jam)',
    steps: [
      { text: 'Install ekstensi "ARKX Auth Helper" dari folder extensions/auth-helper (satu ekstensi untuk semua provider).' },
      { text: 'Buka ', link: { url: 'https://firefly.adobe.com', label: 'firefly.adobe.com' }, },
      { text: 'Login dengan akun Adobe yang berlangganan Firefly.' },
      { text: 'Klik "Generate" satu kali supaya request token-nya muncul — tidak perlu Start Capture lagi.' },
      { text: 'Buka popup ARKX Auth Helper → tab Adobe Firefly → klik Scan; Bearer token langsung tertangkap dari request halaman.' },
      { text: 'Klik "Copy token" — atau "Copy JSON" kalau ingin sekalian membawa apiKey/account/session — lalu paste ke input di sebelah.' },
    ],
    tip: 'Firefly pakai Adobe IMS Bearer token. Token expire dalam ~1 jam. Bila generate gagal, ambil ulang token dari firefly.adobe.com.',
  },
  genspark: {
    url: 'https://www.genspark.ai/settings/api-keys',
    urlLabel: 'genspark.ai/settings/api-keys',
    prefix: 'gsk-... atau gsk_...',
    steps: [
      { text: 'Buka genspark.ai dan login (bisa pakai Google/GitHub).' },
      { text: 'Klik profile icon → Settings → API Keys.' },
      { text: 'Klik "Create API Key", beri nama (mis. "arkxmotion").' },
      { text: 'Klik tombol mata/eye (Show/Reveal) di samping key untuk menampilkan key.' },
      { text: 'Copy API key yang muncul (format: gsk-... atau gsk_...) → paste ke input di sebelah.' },
    ],
    tip: 'Key tersembunyi (****) sampai kamu klik tombol mata/eye. Free tier: 100 credits/hari. Kling V3 Pro ≈ 80 cr.',
  },
  riverside: {
    url: 'https://riverside.com/dashboard',
    urlLabel: 'riverside.com/dashboard',
    prefix: 'eyJ… (session JWT) — ±10 menit, tapi AUTO-SYNC: extension mengirim token terbaru otomatis',
    steps: [
      { text: 'CARA PALING GAMPANG: install extension Riverside (halaman Plugins) — token terbaru ter-sync OTOMATIS ke app tiap ±4 menit, tanpa copy-paste. Buka tab riverside.com/dashboard biar keep-alive jalan.' },
      { text: 'Alternatif manual: klik tombol "Grab Token dari riverside.com" di bawah input → script copied ke clipboard.' },
      { text: 'Buka ', link: { url: 'https://riverside.com/dashboard', label: 'riverside.com/dashboard' }, },
      { text: 'Login dengan akun Riverside (Google / email).' },
      { text: 'Buka DevTools Console (F12 → Console), paste script & Enter → token copy ke clipboard.' },
      { text: 'PASTIKAN token masih segar: session JWT Riverside cuma bertahan ±10 menit. Grab ulang kalau sudah lewat.' },
      { text: 'Paste ke input di sebelah — app otomatis deteksi formatnya.' },
      { text: 'Alternatif manual lain: F12 → Network → klik request API apa pun → Headers → salin value header "Authorization: Bearer ..." (tanpa awalan "Bearer ").' },
    ],
    tip: 'PENTING: session JWT Riverside (eyJ…) cuma bertahan ±10 menit by design. Dashboard menahan login lewat refresh endpoint cookie (/auth/refresh/reactive) yang cuma bisa dipanggil dari dalam browser yang sudah login — app ini tidak bisa me-refresh token kamu (cross-origin, tanpa cookie). Solusi paling awet: install extension Riverside v1.3+ (halaman Plugins) — dia jalan di dalam halaman dashboard, auto-refresh tiap 4 menit, lalu OTOMATIS mengirim JWT terbaru ke app lewat /api/sync-tokens. App polling tiap 30 detik dan langsung mengganti key yang expired — token kamu praktis tidak pernah mati selama tab dashboard kebuka. Token AMf-… (Firebase) TIDAK dipakai Riverside — itu punya Galleri5/layanan lain, jangan ditempel untuk Riverside.',
  },
  seavi: {
    url: 'https://www.seavilabs.site',
    urlLabel: 'seavilabs.site',
    prefix: 'sea-...',
    steps: [
      { text: 'Buka seavilabs.site → daftar/login → buka Dashboard → API Keys.' },
      { text: 'Buat API key baru (format: sea-...) → copy.' },
      { text: 'Paste ke input di samping → klik Cek Token untuk melihat saldo token.' },
    ],
    tip: 'ARKX SV labs memakai saldo token bersama (shared pool): 1-2 token per generate, refund otomatis bila job gagal. Rate limit 5 request/menit (polling status tidak dihitung).',
  },
  nexabot: {
    url: 'https://nexabot.id',
    urlLabel: 'nexabot.id',
    prefix: 'nxb_...',
    steps: [
      { text: 'OPSI 1 — PAKET UNLIMITED (disarankan): login nexabot.id di browser, lalu isi panel “Session Login Unlimited (cookie)” di bawah (paste document.cookie). Generate otomatis lewat /api/v1/generate dan tidak dipotong kredit.' },
      { text: 'OPSI 2 — API key (pay-as-you-go): buka nexabot.id → Dashboard → API Keys → Create API Key.' },
      { text: 'Copy API key (format: nxb_...) → paste ke input di samping.' },
      { text: 'Top up saldo minimal 0.2 credits di menu Top Up (cukup untuk satu video termurah; hanya untuk mode API key).' },
    ],
    tip: 'ARKX Nxbot punya dua model video: omni_flash (Omni Flash 1.2, 0,3 cr/video) dan omni_lama (Omni Lama 10s — mode t2v/sfv, durasi tetap 10 detik, 0,2 cr/video). Tipe video ditentukan dari input (teks / gambar / video referensi) lewat parameter mode. ADA DUA JALUR: (a) SESSION COOKIE dari login web dikirim ke /api/v1/generate — kalau akun yang login punya paket Unlimited, generate TIDAK dipotong kredit; (b) API KEY (nxb_...) lewat /api/v1/api — selalu pay-as-you-go (0,15 cr/request non-video) walau Unlimited aktif. Kalau key punya cookie, app otomatis memakai jalur session. Cookie bisa kedaluwarsa: kalau muncul error session, login ulang di nexabot.id dan paste cookie baru. CATATAN BIAYA: GPT Image 2,5 selalu 0,1 cr/gambar walau plan apa pun aktif; lewat jalur API key, hanya plan "API Unlimited" yang membebaskan generate video.',
  },
  markastools: {
    url: 'https://ai.markastools.id',
    urlLabel: 'ai.markastools.id',
    prefix: 'MF-... (token akun MarkasKeyTool)',
    steps: [
      { text: 'Langganan MarkasTools dulu (paket Bulanan Rp 60rb) — tanpa langganan aktif, token MF- tidak bisa ditambahkan sebagai akun.' },
      { text: 'Di dashboard MarkasTools: menu Accounts → Tambah Akun → provider RunningHub (dilabeli "Markasflow") → paste token MF-… → Simpan. Atau biarkan app yang menambahkannya lewat tombol "Tambahkan token MF-…" di panel bawah (memakai session cookie kamu).' },
      { text: 'Lalu isi panel “Session Login MarkasTools (cookie)” di bawah: login ai.markastools.id di browser → DevTools (F12) → tab Network → klik request /api/me → Headers → salin value header "Cookie" → paste ke panel.' },
    ],
    tip: 'MarkasTools TIDAK punya API key publik — semua endpointnya memakai session cookie login (email/Google), jadi jalur generate di ARKXMotion diteruskan lewat relay dengan cookie kamu. Token MF-… bukan API key RunningHub: ia hanya dikenal server MarkasTools sebagai kunci akun pool mereka ("format MF-… hasil MarkasKeyTool dari seller resmi"). Model Motion Control: MarkasFlow Motion HD/V2.5, Markas H3 Studio, Kling 2.6/V3, Seedance 2.0. Cookie bisa kedaluwarsa: kalau muncul error session, login ulang di ai.markastools.id dan paste cookie baru.',
  },
  freebeat: {
    url: 'https://freebeat.ai/app',
    urlLabel: 'freebeat.ai',
    prefix: 'API key (tanpa prefix khusus)',
    steps: [
      { text: 'Login akun freebeat Anda di freebeat.ai/app (kredit dipotong langsung di akun ini).' },
      { text: 'Buka sidebar app → menu API (halaman MCP & CLI).', link: { url: 'https://freebeat.ai/mcp', label: 'freebeat.ai/mcp' } },
      { text: 'Buat API key baru → copy → paste ke input di samping.' },
      { text: 'Klik Cek Token untuk melihat sisa kredit (best-effort).' },
    ],
    tip: 'Freebeat dipakai di halaman Edit Image dengan 31 model gambar (Nano Banana 2/Pro, Z-Image Turbo, Kling Image V3, Qwen, Wan, Seedream 5.0, Flux, GPT-Image, dll). Setiap generate memotong kredit akun freebeat upstream — app ini tidak menagih saldo lokal (Z-Image Turbo termurah: 3 kredit; Nano Banana 2: 23; Nano Banana Pro: 46). 500 kredit gratis saat daftar; top up paket di freebeat.ai/pricing.',
  },
  omni: {
    url: 'https://aistudio.google.com/api-keys',
    urlLabel: 'Google AI Studio',
    prefix: 'API key (tanpa prefix khusus)',
    steps: [
      { text: 'Buka Google AI Studio dan login pakai akun Google.' },
      { text: 'Klik "Get API key" → buat key baru → copy.' },
      { text: 'Paste ke input di samping → klik Cek Token untuk memverifikasi.' },
    ],
    tip: 'Omni (Google Gemini omni-1.2-flash) generate video 15 detik dari teks. Setiap generate memotong kuota API key Google Anda — app ini tidak menagih saldo lokal.',
  },
  weavy: {
    url: 'https://weavy.ai',
    urlLabel: 'weavy.ai',
    prefix: 'JWT token (eyJ…) atau API key',
    steps: [
      { text: 'Login di weavy.ai dan buka Dashboard → API Keys (atau Access Token).' },
      { text: 'Buat API key baru atau copy JWT token (dimulai eyJ…) dari sesi login browser.' },
      { text: 'Paste ke input di sebelah → klik Cek Token untuk memverifikasi format.' },
    ],
    tip: 'Weavy menyediakan model video (Kling motion control). Generate lewat relay server same-origin (/api/public/weavy) — tidak perlu ekstensi: tempel refresh token Weavy (AMf-...) atau JWT (eyJ...) di sini, lalu generate langsung. Setiap generate memotong kredit akun Weavy upstream.',
  },
}
function maskKey(key: string): string {
  if (key.length <= 12) return key
  return `${key.slice(0, 6)}…${key.slice(-4)}`
}

/** "5 menit lalu" dari timestamp penyimpanan cookie sesi. */
function formatAgo(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return `${s} dtk lalu`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} menit lalu`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} jam lalu`
  return `${Math.floor(h / 24)} hari lalu`
}

/** ARKX Nxbot: input berupa blob cURL/JSON (satu key), bukan daftar 1-key-per-baris. */
function nexabotInputIsBlob(text: string): boolean {
  return /(^|\s)curl\b/i.test(text)
    || /x-api-key\s*[:=]/i.test(text)
    || /"headers"\s*:/i.test(text)
    || /\{\s*"cookie"/i.test(text)
}

/** "12 Sep 2026, 15.30 (6 jam 20 menit lagi)" untuk masa berlaku paket. */
function formatUntil(ms: number): string {
  const date = new Date(ms).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
  const diff = ms - Date.now()
  if (diff <= 0) return `${date} (sudah berakhir)`
  const mins = Math.floor(diff / 60000)
  const left = mins >= 1440
    ? `${Math.floor(mins / 1440)} hari ${Math.floor((mins % 1440) / 60)} jam`
    : mins >= 60
    ? `${Math.floor(mins / 60)} jam ${mins % 60} menit`
    : `${Math.max(1, mins)} menit`
  return `${date} (${left} lagi)`
}

function getStatusColor(status: string): string {
  switch (status) {
    case 'active': return 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
    case 'limited': return 'text-amber-300 bg-blue-500/10 border-blue-500/30'
    case 'invalid':
    case 'failed': return 'text-rose-300 bg-rose-500/10 border-rose-500/30'
    case 'checking': return 'text-sky-300 bg-sky-500/10 border-sky-500/30'
    default: return 'text-muted-foreground bg-muted/30 border-border'
  }
}

function getStatusLabel(status: string): string {
  return {
    active: 'Active',
    limited: 'Rate-limited',
    invalid: 'Invalid',
    failed: 'Failed',
    checking: 'Checking…',
    unknown: '—',
  }[status] || '—'
}

// Genspark Session Cookies Input Component
function GensparkCookiesInput({ providerKeys, setKeyCookies }: {
  providerKeys: { id: string; key: string; status?: string; cookies?: string }[]
  setKeyCookies: (provider: string, keyId: string, cookies: string) => void
}) {
  const [input, setInput] = useState('')
  const [saved, setSaved] = useState(false)

  const handleSave = () => {
    if (!input.trim() || providerKeys.length === 0) return
    // Save cookies to the first active key
    const key = providerKeys.find(k => k.status === 'active') || providerKeys[0]
    if (key) {
      setKeyCookies('genspark', key.id, input.trim())
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    }
  }

  return (
    <div className="mt-3 rounded-md bg-blue-500/10 border border-blue-500/30 p-3">
      <div className="text-[12px] font-semibold text-blue-400 mb-1.5">🍪 Session Cookies (untuk ask_proxy)</div>
      <div className="text-[11px] text-[#a0a0a0] mb-2 leading-relaxed">
        Buka <a href="https://www.genspark.ai" target="_blank" className="text-blue-400 underline">genspark.ai</a> (login), buka Console (F12), jalankan:
        <code className="block mt-1 bg-black/40 rounded p-1.5 text-[10px] font-mono text-blue-300">document.cookie</code>
        Copy hasilnya lalu paste di bawah ini.
      </div>
      <div className="flex gap-2">
        <input
          type="password"
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder="Paste session cookies dari browser..."
          className="flex-1 text-[11px] font-mono bg-black/30 border border-blue-500/30 text-white px-2 py-1 rounded focus:outline-none focus:border-blue-400"
        />
        <button
          onClick={handleSave}
          className={`text-[11px] px-3 py-1 rounded font-medium transition ${saved ? 'bg-green-500/20 text-green-400 border border-green-500/30' : 'bg-blue-500/20 text-blue-400 border border-blue-500/30 hover:bg-blue-500/30'}`}
        >
          {saved ? '✓ Saved' : 'Save'}
        </button>
      </div>
      {providerKeys[0]?.cookies && (
        <div className="mt-1.5 text-[10px] text-green-400/70">
          ✓ Cookies tersimpan ({providerKeys[0].cookies.length} chars)
        </div>
      )}
    </div>
  )
}

// ARKX Nxbot Session Cookies Input — mode login web (cookie) supaya generate lewat
// /api/v1/generate menghormati paket Unlimited (tidak dipotong kredit; jalur API
// memotong 0,3 cr/video Omni Flash 1.2 / 0,2 cr Omni Lama 10s).
function NexabotSessionInput({ providerKeys, addKey, setKeyCookies }: {
  providerKeys: { id: string; key: string; name?: string; status?: string; cookies?: string; cookiesAt?: number }[]
  addKey: (provider: string, key: string, name?: string) => void
  setKeyCookies: (provider: string, keyId: string, cookies: string) => void
}) {
  const sessionKey = providerKeys.find(k => k.cookies)
  const [input, setInput] = useState('')
  const [saved, setSaved] = useState(false)
  const [info, setInfo] = useState<import('@/lib/nexabot').NexabotSessionInfo | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => { setInput(sessionKey?.cookies || '') }, [sessionKey?.id, sessionKey?.cookies])

  const runCheck = useCallback(async (cookies: string) => {
    if (!cookies) { setInfo(null); return }
    setChecking(true)
    try {
      const { checkNexabotSession } = await import('@/lib/nexabot')
      setInfo(await checkNexabotSession(cookies, { timeoutMs: NEXABOT_CHECK_TIMEOUT_MS }))
    } catch (e: any) {
      setInfo({
        ok: false, active: false, unlimited: false, plan: null,
        until: null, untilMs: null, balance: null, telegramId: null, email: null,
        error: e?.message || 'Gagal cek sesi',
      })
    }
    setChecking(false)
  }, [])

  // Auto-cek saat cookie berubah supaya user tahu sesi masih aktif sebelum generate.
  useEffect(() => {
    const cookies = sessionKey?.cookies || ''
    if (!cookies) { setInfo(null); return }
    runCheck(cookies)
  }, [sessionKey?.id, sessionKey?.cookies, runCheck])

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text?.trim()) setInput(text.trim())
    } catch {
      alert('Tidak bisa baca clipboard otomatis (izin ditolak). Klik kolom input lalu tekan Ctrl+V, atau aktifkan izin clipboard di browser.')
    }
  }

  const handleSave = () => {
    // Terima cookie mentah, header `Cookie:`, hasil “Copy as cURL”, atau JSON.
    const cookies = parseNexabotCookieInput(input)
    if (!cookies) return
    let keyId = sessionKey?.id
    if (!keyId) {
      // Belum ada key → buat satu key khusus session (tanpa API key).
      addKey('nexabot', '', 'Session (cookie)')
      keyId = useProviderManager.getState().keys.nexabot.slice(-1)[0]?.id
    }
    if (!keyId) return
    setKeyCookies('nexabot', keyId, cookies)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
    // Cookie baru langsung dievaluasi pemantau: kalau sesi sehat, peringatan
    // "sesi mendekati kedaluwarsa" yang lama ikut direset tanpa menunggu tick.
    void refreshNexabotSessionMonitor()
  }

  return (
    <div className="mt-3 rounded-md border border-[#00D4AA]/30 bg-[#00D4AA]/10 p-3">
      <div className="text-[12px] font-semibold text-[#00D4AA] mb-1.5">🍪 Session Login Unlimited (cookie)</div>
      <div className="text-[11px] text-[#a0a0a0] mb-2 leading-relaxed">
        <b className="text-[#00D4AA]">Cara termudah:</b> install extension <b>ARKX Nxbot</b> di halaman <b>Plugins</b>, buka nexabot.id &amp; login — cookie sesi (termasuk <b>HttpOnly</b>) otomatis terkirim ke panel ini, tanpa copy-paste. Extension mengambil izin sync dari tab app yang sudah login, jadi di app yang dideploy cukup pastikan tab app ini tetap terbuka. Kasus manual: Login <a href="https://nexabot.id" target="_blank" className="text-[#00D4AA] underline">nexabot.id</a> (akun paket Unlimited) → DevTools (F12) → tab <b>Network</b> → klik request apa pun ke nexabot.id → klik kanan → <b>Copy → Copy as cURL (bash)</b>.
        <code className="block mt-1 bg-black/40 rounded p-1.5 text-[10px] font-mono text-[#00D4AA] break-all">curl 'https://nexabot.id/api/v1/credits' -H 'cookie: …'</code>
        Paste hasilnya di bawah — app mengambil header <span className="font-mono">Cookie</span> otomatis. Generate lalu lewat <span className="font-mono">/api/v1/generate</span> tanpa potong kredit.
        <div className="mt-1 text-[10px] text-amber-300/85">⚠ <span className="font-mono">document.cookie</span> sering tidak cukup: cookie sesi biasanya <b>HttpOnly</b> sehingga tidak muncul di Console. Extension ARKX Nxbot membaca cookie itu lewat API <span className="font-mono">chrome.cookies</span>; kalau belum pakai extension, gunakan <b>Copy as cURL</b>.</div>
      </div>
      <div className="flex gap-2">
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder="Paste cookie / header Cookie / Copy as cURL…"
          className="flex-1 text-[11px] font-mono bg-black/30 border border-[#00D4AA]/30 text-white px-2 py-1 rounded focus:outline-none focus:border-[#00D4AA]"
        />
        <button
          onClick={handlePaste}
          className="text-[11px] px-3 py-1 rounded font-medium border border-[#00D4AA]/30 bg-black/20 text-[#00D4AA] hover:bg-[#00D4AA]/20"
        >📋 Tempel</button>
        <button
          onClick={handleSave}
          className={`text-[11px] px-3 py-1 rounded font-medium transition ${saved ? 'bg-green-500/20 text-green-400 border border-green-500/30' : 'bg-[#00D4AA]/20 text-[#00D4AA] border border-[#00D4AA]/30 hover:bg-[#00D4AA]/30'}`}
        >
          {saved ? '✓ Saved' : 'Simpan Sesi'}
        </button>
      </div>
      {sessionKey?.cookies && (
        <div className="mt-2 rounded-md border border-[#2a2a2a] bg-black/20 p-2 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-[#a0a0a0]">
              Cookie tersimpan {sessionKey.cookies.length} chars{sessionKey.cookiesAt ? ` · ${formatAgo(sessionKey.cookiesAt)}` : ''}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => runCheck(sessionKey.cookies || '')}
                disabled={checking}
                className="text-[10px] text-[#00D4AA] hover:text-[#00D4AA]/80 disabled:opacity-50"
              >{checking ? 'Cek…' : 'Cek ulang'}</button>
              <button
                onClick={() => { setKeyCookies('nexabot', sessionKey.id, ''); setInput(''); setInfo(null) }}
                className="text-[10px] text-rose-300 hover:text-rose-200"
              >Hapus</button>
            </div>
          </div>
          {checking && !info && (
            <div className="text-[10.5px] text-[#a0a0a0]">⏳ Mengecek status sesi…</div>
          )}
          {info?.ok && info.active && (
            <div className="text-[10.5px] leading-relaxed">
              {info.unlimited
                ? <span className="text-emerald-400 font-semibold">✓ Paket UNLIMITED aktif — generate lewat /api/v1/generate tanpa potong kredit</span>
                : <span className="text-amber-300">Sesi aktif, tapi paket Unlimited tidak terdeteksi — generate bisa tetap dipotong kredit</span>}
              <div className="text-[10px] text-[#a0a0a0] mt-0.5">
                {info.plan && <>Paket: <span className="font-mono">{info.plan}</span> · </>}
                {info.untilMs && <>Berlaku sampai <span className="font-mono">{formatUntil(info.untilMs)}</span> · </>}
                {info.balance != null && <>Saldo API: {info.balance} cr · </>}
                {info.email || info.telegramId || 'akun sesi'}
              </div>
            </div>
          )}
          {info?.ok && !info.active && (
            <div className="text-[10.5px] text-rose-300">
              ⚠ Masa berlaku sesi/paket sudah berakhir — login ulang di nexabot.id lalu paste cookie baru.
            </div>
          )}
          {info && !info.ok && (
            <div className="text-[10.5px] text-rose-300">
              ⚠ {info.error || 'Status sesi belum bisa dipastikan'}
              <span className="text-[#a0a0a0]"> — coba “Cek ulang” atau generate langsung.</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// MarkasTools Session Cookies Input — MarkasTools (ai.markastools.id) hanya
// mengenal login session cookie; token MF-… dipakai sebagai kunci akun di
// dalam dashboard (menu Accounts → Tambah Akun), bukan sebagai kredensial
// HTTP. Setelah cookie tersimpan, tombol "Hubungkan" mendaftarkan token
// MF-… ke MarkasTools (POST /api/runninghub/accounts) lewat relay.
function MarkastoolsSessionInput({ providerKeys, addKey, setKeyCookies, bulkText, setBulkText }: {
  providerKeys: { id: string; key: string; name?: string; status?: string; cookies?: string; cookiesAt?: number }[]
  addKey: (provider: string, key: string, name?: string) => void
  setKeyCookies: (provider: string, keyId: string, cookies: string) => void
  bulkText: string
  setBulkText: (v: string) => void
}) {
  const sessionKey = providerKeys.find(k => k.cookies)
  const tokenKey = providerKeys.find(k => k.key?.trim()) || providerKeys[0]
  const [input, setInput] = useState('')
  const [saved, setSaved] = useState(false)
  const [info, setInfo] = useState<{ ok: boolean; user: any | null; error?: string } | null>(null)
  const [checking, setChecking] = useState(false)
  const [linking, setLinking] = useState(false)
  const [linkMsg, setLinkMsg] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkMsg, setBulkMsg] = useState<string | null>(null)
  const [accounts, setAccounts] = useState<any[] | null>(null)
  const [accBusy, setAccBusy] = useState(false)
  const [accMsg, setAccMsg] = useState<string | null>(null)

  useEffect(() => { setInput(sessionKey?.cookies || '') }, [sessionKey?.id, sessionKey?.cookies])

  const runCheck = useCallback(async (cookies: string) => {
    if (!cookies) { setInfo(null); return }
    setChecking(true)
    try {
      const { checkMarkastoolsSession } = await import('@/lib/markastools')
      setInfo(await checkMarkastoolsSession(cookies))
    } catch (e: any) {
      setInfo({ ok: false, user: null, error: e?.message || 'Gagal cek sesi' })
    }
    setChecking(false)
  }, [])

  useEffect(() => {
    const cookies = sessionKey?.cookies || ''
    if (!cookies) { setInfo(null); return }
    runCheck(cookies)
  }, [sessionKey?.id, sessionKey?.cookies, runCheck])

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text?.trim()) setInput(text.trim())
    } catch {
      alert('Tidak bisa baca clipboard otomatis (izin ditolak). Klik kolom input lalu tekan Ctrl+V.')
    }
  }

  const handleSave = async () => {
    // Parser khusus MarkasTools: nilai header Cookie boleh berispasi
    // ("a=1; b=2") — parser generik pernah memotongnya jadi tidak lengkap.
    const { parseMarkastoolsCookieInput } = await import('@/lib/markastools')
    const cookies = parseMarkastoolsCookieInput(input)
    if (!cookies) return
    let keyId = sessionKey?.id
    if (!keyId) {
      addKey('markastools', '', 'Session MarkasTools (cookie)')
      keyId = useProviderManager.getState().keys.markastools.slice(-1)[0]?.id
    }
    if (!keyId) return
    setKeyCookies('markastools', keyId, cookies)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  const handleLinkAccount = async () => {
    const token = tokenKey?.key?.trim() || ''
    const cookies = sessionKey?.cookies || ''
    if (!cookies) { setLinkMsg('Simpan cookie session dulu sebelum menghubungkan token.'); return }
    if (!token) { setLinkMsg('Paste token MF-… di kolom key di atas dulu.'); return }
    setLinking(true)
    setLinkMsg(null)
    try {
      const { addMarkastoolsAccount } = await import('@/lib/markastools')
      const res = await addMarkastoolsAccount('markasflow-v2', token, cookies)
      setLinkMsg(res.ok
        ? '✓ Akun Markasflow terdaftar di MarkasTools (semua model Motion Control di sana kini bisa dipesan lewat ARKXMotion).'
        : `✗ ${res.error || 'Gagal mendaftarkan akun'}`)
    } catch (e: any) {
      setLinkMsg(`✗ ${e?.message || 'Gagal menghubungi MarkasTools'}`)
    }
    setLinking(false)
  }

  const handleCopyAppToken = async () => {
    try {
      const { getAppAuthToken } = await import('@/lib/cdn')
      const token = await getAppAuthToken()
      if (!token) { setLinkMsg('Token app tidak tersedia — login dulu ke ArkxMotion (sesi bisa kedaluwarsa).'); return }
      await navigator.clipboard.writeText(token)
      setLinkMsg('✓ Token app disalin. Paste di popup extension “MarkasTools Cookie Manager” (field “Token App”), lalu klik “Kirim ke App”.')
    } catch (e: any) {
      setLinkMsg(`✗ ${e?.message || 'Gagal ambil token app'}`)
    }
  }

  const handleBulkAdd = async () => {
    const cookies = sessionKey?.cookies || ''
    // Token dari kolom bulk + token MF- yang tersimpan sebagai baris key.
    const stored = providerKeys.map(k => k.key?.trim() || '').filter(k => MF_TOKEN_RE.test(k))
    const typed = bulkText.split(/[\s,;]+/).map(s => s.trim()).filter(s => MF_TOKEN_RE.test(s))
    const tokens = [...new Set([...typed, ...stored])]
    if (!cookies) { setBulkMsg('Simpan cookie session dulu sebelum menambah token.'); return }
    if (tokens.length === 0) { setBulkMsg('Paste daftar token MF- dulu (satu token per baris).'); return }
    setBulkBusy(true)
    setBulkMsg(null)
    try {
      const { addMarkastoolsAccountsBulk } = await import('@/lib/markastools')
      const res = await addMarkastoolsAccountsBulk(tokens.join('\n'), cookies)
      if (!res.ok) {
        setBulkMsg(`✗ ${res.error || 'Gagal menambahkan akun'}`)
      } else {
        const errs = res.errors && res.errors.length ? ` · ${res.errors.length} gagal: ${res.errors.slice(0, 3).join('; ')}` : ''
        const pending = res.pending ? ` · ${res.pending} menunggu cek saldo provider` : ''
        setBulkMsg(`✓ ${res.added ?? 0} akun ditambahkan (total ${res.total ?? 0})${pending}${errs}`)
        setBulkText('')
        // Tandai baris token sebagai aktif + sudah terdaftar di MarkasTools.
        const store = useProviderManager.getState()
        for (const k of providerKeys) {
          if (!MF_TOKEN_RE.test(k.key?.trim() || '')) continue
          store.updateKeyStatus('markastools', k.id, 'active', undefined)
          store.setKeyCreditDetail('markastools', k.id, '✓ Terdaftar di MarkasTools (akun Markasflow)', null)
        }
        void loadAccounts()
      }
    } catch (e: any) {
      setBulkMsg(`✗ ${e?.message || 'Gagal menghubungi MarkasTools'}`)
    }
    setBulkBusy(false)
  }

  const loadAccounts = async () => {
    const cookies = sessionKey?.cookies || ''
    if (!cookies) { setAccMsg('Simpan cookie session dulu.'); return }
    setAccBusy(true)
    setAccMsg(null)
    try {
      const { listMarkastoolsAccounts } = await import('@/lib/markastools')
      const res = await listMarkastoolsAccounts(cookies)
      if (!res.ok) {
        setAccounts(null)
        setAccMsg(`✗ ${res.error || 'Gagal memuat daftar akun'}`)
      } else {
        setAccounts(res.accounts)
        const markas = res.accounts.filter((a: any) => String(a?.provider || '').toLowerCase() === 'runninghub')
        setAccMsg(`✓ ${res.accounts.length} akun terdaftar · ${markas.length} akun Markasflow (token MF-)`)
      }
    } catch (e: any) {
      setAccMsg(`✗ ${e?.message || 'Gagal memuat daftar akun'}`)
    }
    setAccBusy(false)
  }

  return (
    <div className="mt-3 rounded-md border border-[#7fd3ff]/30 bg-[#7fd3ff]/10 p-3">
      <div className="text-[12px] font-semibold text-[#7fd3ff] mb-1.5">🌀 Session Login MarkasTools (cookie)</div>
      <div className="text-[11px] text-[#a0a0a0] mb-2 leading-relaxed">
        MarkasTools (ai.markastools.id) hanya mengenal login session cookie — generate di ARKXMotion diteruskan lewat relay dengan cookie ini.
        Login di <a href="https://ai.markastools.id" target="_blank" className="text-[#7fd3ff] underline">ai.markastools.id</a> → DevTools (F12) → tab <b>Network</b> → klik request <span className="font-mono">/api/me</span> → Headers → baris <span className="font-mono">Cookie</span> → klik kanan → <b>Copy value</b>.
        <div className="mt-1 text-[10px] text-[#7fd3ff]/90">
          • Salin <b>value</b>-nya (bukan "view source", bukan satu pasangan cookie saja) — cookie boleh berispasi: <span className="font-mono">a=1; b=2</span>.
          • Kalau status <b>invalid</b>: biasanya cookie terpotong, sesi sudah logout, atau akun belum aktif (langganan).
        </div>
        Token <span className="font-mono">MF-…</span> paste di kolom key di atas (format MF-… hasil MarkasKeyTool), lalu klik <b>Hubungkan</b> di bawah.
        <div className="mt-1 text-[10px] text-[#7fd3ff]/90">
          Cara tercepat: pasang extension <b>“MarkasTools Cookie Manager”</b> (halaman <b>Plugins</b> → MarkasTools) — dia ambil cookie HttpOnly
          + kirim otomatis ke app, jadi tidak perlu paste manual dan tidak perlu login ulang tiap jam.
        </div>
        <div className="mt-1 text-[10px] text-amber-300/85">⚠ Akun MarkasTools butuh langganan aktif (Rp 60rb/bulan) untuk menambah akun/token. Cookie bisa kedaluwarsa: kalau cek sesi gagal, login ulang lalu paste cookie baru.</div>
      </div>
      <div className="flex gap-2">
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder="Paste cookie session MarkasTools…"
          className="flex-1 text-[11px] font-mono bg-black/30 border border-[#7fd3ff]/30 text-white px-2 py-1 rounded focus:outline-none focus:border-[#7fd3ff]"
        />
        <button
          onClick={handlePaste}
          className="text-[11px] px-3 py-1 rounded font-medium border border-[#7fd3ff]/30 bg-black/20 text-[#7fd3ff] hover:bg-[#7fd3ff]/20"
        >📋 Tempel</button>
        <button
          onClick={handleSave}
          className={`text-[11px] px-3 py-1 rounded font-medium transition ${saved ? 'bg-green-500/20 text-green-400 border border-green-500/30' : 'bg-[#7fd3ff]/20 text-[#7fd3ff] border border-[#7fd3ff]/30 hover:bg-[#7fd3ff]/30'}`}
        >
          {saved ? '✓ Saved' : 'Simpan Sesi'}
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button
          onClick={handleLinkAccount}
          disabled={linking || !sessionKey?.cookies || !tokenKey?.key?.trim()}
          className="text-[11px] px-3 py-1 rounded font-medium border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
        >{linking ? 'Menghubungkan…' : '🔗 Hubungkan token MF-… ke MarkasTools'}</button>
        <button
          onClick={handleCopyAppToken}
          title="Salin token login ArkxMotion — dipakai extension MarkasTools untuk kirim cookie otomatis"
          className="text-[11px] px-3 py-1 rounded font-medium border border-[#7fd3ff]/30 bg-[#7fd3ff]/10 text-[#7fd3ff] hover:bg-[#7fd3ff]/20"
        >🔑 Salin token app</button>
        {sessionKey?.cookies && (
          <>
            <button
              onClick={() => runCheck(sessionKey.cookies || '')}
              disabled={checking}
              className="text-[10px] text-[#7fd3ff] hover:text-[#7fd3ff]/80 disabled:opacity-50"
            >{checking ? 'Cek…' : 'Cek ulang'}</button>
            <button
              onClick={() => { setKeyCookies('markastools', sessionKey.id, ''); setInput(''); setInfo(null) }}
              className="text-[10px] text-rose-300 hover:text-rose-200"
            >Hapus</button>
          </>
        )}
      </div>
      {linkMsg && (
        <div className={`mt-2 text-[10.5px] leading-relaxed ${linkMsg.startsWith('✓') ? 'text-emerald-300' : 'text-rose-300'}`}>{linkMsg}</div>
      )}

      {/* Bulk import token MF- — satu klik untuk seluruh daftar token. */}
      <div className="mt-3 border-t border-[#7fd3ff]/20 pt-2">
        <div className="text-[11.5px] font-semibold text-[#7fd3ff] mb-1">＋ Bulk token MF- (daftar akun Markasflow)</div>
        <div className="text-[10.5px] text-[#a0a0a0] mb-1.5 leading-relaxed">
          Tempel semua token <span className="font-mono">MF-…</span> (satu per baris) lalu klik Tambah — sekalian didaftarkan
          di MarkasTools sebagai akun provider "Markasflow" yang dipakai untuk model Motion Control
          (MarkasFlow Motion V2.5). Setelah terdaftar, MarkasTools merotasi sendiri antar akun.
        </div>
        <textarea
          value={bulkText}
          onChange={e => setBulkText(e.target.value)}
          rows={4}
          placeholder={'MF-XXXXXXXXXXXXXXXXXXXXXXXX\nMF-YYYYYYYYYYYYYYYYYYYYYYYY'}
          className="w-full text-[11px] font-mono bg-black/30 border border-[#7fd3ff]/30 text-white px-2 py-1.5 rounded focus:outline-none focus:border-[#7fd3ff]"
        />
        <div className="mt-2 flex items-center gap-2 flex-wrap">
          <button
            onClick={handleBulkAdd}
            disabled={bulkBusy || !sessionKey?.cookies}
            className="text-[11px] px-3 py-1 rounded font-medium border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            {bulkBusy ? 'Menambahkan…' : '＋ Tambah semua token MF-'}
          </button>
          <button
            onClick={loadAccounts}
            disabled={accBusy || !sessionKey?.cookies}
            className="text-[11px] px-3 py-1 rounded font-medium border border-[#7fd3ff]/30 bg-[#7fd3ff]/10 text-[#7fd3ff] hover:bg-[#7fd3ff]/20 disabled:opacity-50"
          >
            {accBusy ? 'Memuat…' : '⟳ Daftar akun'}
          </button>
        </div>
        {bulkMsg && (
          <div className={`mt-2 text-[10.5px] leading-relaxed ${bulkMsg.startsWith('✓') ? 'text-emerald-300' : 'text-rose-300'}`}>{bulkMsg}</div>
        )}
        {accMsg && (
          <div className={`mt-1 text-[10.5px] leading-relaxed ${accMsg.startsWith('✓') ? 'text-emerald-300' : 'text-rose-300'}`}>{accMsg}</div>
        )}
        {accounts && accounts.length > 0 && (
          <div className="mt-2 max-h-[190px] overflow-y-auto rounded border border-[#2a2a2a] bg-black/25">
            <table className="w-full text-[10.5px]">
              <thead>
                <tr className="text-[#7fd3ff]/80 text-left">
                  <th className="px-2 py-1 font-medium">Akun</th>
                  <th className="px-2 py-1 font-medium">Provider</th>
                  <th className="px-2 py-1 font-medium text-right">Status</th>
                  <th className="px-2 py-1 font-medium text-right">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a: any, i: number) => (
                  <tr key={a?.id ?? i} className="border-t border-[#1f1f1f] text-[#d5d5d5]">
                    <td className="px-2 py-1 font-mono truncate max-w-[150px]" title={String(a?.name || a?.label || '')}>
                      {String(a?.name || a?.label || `akun ${i + 1}`)}
                    </td>
                    <td className="px-2 py-1">{String(a?.provider || '—')}</td>
                    <td className="px-2 py-1 text-right">{String(a?.status || (a?.active ? 'aktif' : '—'))}</td>
                    <td className="px-2 py-1 text-right font-mono">{a?.balance != null ? String(a.balance) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {info && (
        <div className={`mt-2 text-[10.5px] leading-relaxed ${info.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
          {info.ok
            ? `✓ Session aktif${info.user?.name ? ` — ${info.user.name}` : ''}${info.user?.email ? ` (${info.user.email})` : ''}`
            : `⚠ ${info.error || 'Status sesi belum bisa dipastikan'} — login ulang di ai.markastools.id lalu paste cookie baru.`}
        </div>
      )}
    </div>
  )
}

// ARKX Nxbot Telegram ID Input — ARKX Nxbot menagihkan biaya API (`credit_cost`, 0,3
// cr/video Omni Flash 1.2 dst.) ke `telegram_id` yang dikirim saat submit (docs:
// "user id for credit billing").
// Paket Unlimited (1 Hari/2 Hari/…) terikat ke akun Telegram, jadi kalau paket
// ada di akun Telegram lain, ID-nya diisi di sini.
function NexabotTelegramInput({ providerKeys, setKeyTelegramId }: {
  providerKeys: { id: string; key: string; status?: string; telegramId?: string; cookies?: string }[]
  setKeyTelegramId: (provider: string, keyId: string, telegramId: string) => void
}) {
  const key = providerKeys.find(k => k.status === 'active' || k.status === 'unknown') || providerKeys[0]
  const [input, setInput] = useState('')
  const [saved, setSaved] = useState(false)
  const [checking, setChecking] = useState(false)
  const [detected, setDetected] = useState<{ telegramId: string | null; registered: boolean; balance: number | null; error?: string } | null>(null)

  useEffect(() => { setInput(key?.telegramId || '') }, [key?.id, key?.telegramId])

  if (!key) return null

  const handleSave = () => {
    setKeyTelegramId('nexabot', key.id, input.trim())
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  const handleDetect = async () => {
    setChecking(true)
    setDetected(null)
    try {
      const { checkNexabotBalance } = await import('@/lib/nexabot')
      const res = await checkNexabotBalance(key.key, { timeoutMs: NEXABOT_CHECK_TIMEOUT_MS })
      setDetected({
        telegramId: res.telegramId ?? null,
        registered: res.registered === true,
        balance: res.balance,
        error: res.ok ? undefined : res.error,
      })
    } catch (e: any) {
      setDetected({ telegramId: null, registered: false, balance: null, error: e?.message || 'Gagal cek akun' })
    }
    setChecking(false)
  }

  return (
    <div className="mt-3 rounded-md border border-[#2a2a2a] bg-[#141414] p-3 space-y-2">
      <div className="text-[12px] font-mono uppercase tracking-widest text-[#a0a0a0]">Telegram ID pemilik paket (opsional)</div>
      <div className="flex items-center gap-2">
        <input
          value={input}
          onChange={e => setInput(e.target.value.replace(/[^0-9]/g, ''))}
          placeholder="cth. 81334531"
          className="flex-1 rounded-md border border-[#2a2a2a] bg-[#0a0a0a] px-2.5 py-1.5 text-[12px] font-mono text-[#f5f5f5] outline-none focus:border-[#00a8ff]/60"
        />
        <button
          onClick={handleSave}
          className="rounded-md border border-[#00a8ff]/40 bg-[#00a8ff]/10 px-3 py-1.5 text-[11px] font-semibold text-[#00d4ff] hover:bg-[#00a8ff]/20"
        >
          {saved ? 'Tersimpan ✓' : 'Simpan'}
        </button>
        <button
          onClick={handleDetect}
          disabled={checking || !!key.cookies}
          className="rounded-md border border-[#2a2a2a] px-3 py-1.5 text-[11px] text-[#a0a0a0] hover:text-[#f5f5f5] disabled:opacity-50"
        >
          {checking ? 'Cek…' : 'Cek akun key'}
        </button>
      </div>
      {!!key.cookies && (
        <div className="text-[10.5px] text-emerald-400/80">
          Mode session aktif — cek saldo tidak berlaku (paket Unlimited lewat /api/v1/generate).
        </div>
      )}
      {detected && (
        <div className="text-[10.5px] text-[#a0a0a0]">
          {detected.error
            ? <>Gagal cek: <span className="text-rose-300">{detected.error}</span></>
            : <>Key ini terikat ke Telegram ID <span className="font-mono text-[#00d4ff]">{detected.telegramId || '—'}</span>{detected.registered ? ' (terdaftar)' : ' (belum terdaftar)'} · saldo {detected.balance ?? '—'} cr</>}
        </div>
      )}
      <div className="text-[10.5px] text-[#a0a0a0] leading-relaxed">
        ARKX Nxbot memotong <span className="text-[#00d4ff]">0,3 cr/video (Omni Flash 1.2)</span> · 0,2 cr/video (Omni Lama 10s) · 0,15 cr/request (non-video) · 0,1 cr/gambar (GPT Image) dari saldo akun Telegram pemilik API key ini — biaya ini dipotong oleh ARKX Nxbot, bukan oleh ARKXMotion. Kalau paket Unlimited kamu ada di akun Telegram lain, isi ID-nya di sini agar request ditagihkan ke akun itu.
      </div>
    </div>
  )
}

export default function ProvidersPage() {
  const {
    keys,
    addKey,
    removeKey,
    updateKeyStatus,
    setKeyCreditDetail,
    replaceKey,
    setKeyCookies,
    setKeyTelegramId,
    fetchMaintenance,
    isProviderMaintenance,
    getMaintenanceMessage,
  } = useProviderManager()

  const [selectedProvider, setSelectedProvider] = useState(() => {
    const stored = localStorage.getItem('arkxmotion.providers.selected') || DEFAULT_PROVIDER
    return HIDDEN_FROM_MENU.has(stored) ? DEFAULT_PROVIDER : stored
  })
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [inputValue, setInputValue] = useState(() => localStorage.getItem(`arkxmotion.providers.draft.${selectedProvider}`) || '')
  const [bulkMode, setBulkMode] = useState(false)
  const [bulkText, setBulkText] = useState(() => localStorage.getItem(`arkxmotion.providers.bulk.${selectedProvider}`) || '')
  const [workflowId, setWorkflowId] = useState(() => localStorage.getItem('runninghub.workflowId') || '')
  const [statusMap, setStatusMap] = useState<Record<string, {
    state: string
    detail?: string
    balance?: number | null
    email?: string
    wallet?: RHTokenWallet | null
    walletSource?: 'user' | 'server'
  }>>({})
  const navigate = useNavigate()
  const [checking, setChecking] = useState(false)
  const [progress, setProgress] = useState({ show: false, pct: 0, text: '' })
  const [viewHidden, setViewHidden] = useState(false)
  const [summaryPayload, setSummaryPayload] = useState<{ title: string; rows: Array<{ label: string; value: string | number; tone?: string }>; footer?: string; link?: { href: string; label: string } } | null>(null)
  // Snapshot kredit RunningHub (dibaca juga oleh chip status) — disimpan agar
  // Pool Summary tetap menampilkan angka setelah reload tanpa cek ulang.
  const [rhCredit, setRhCredit] = useState<RhCreditSnapshot | null>(() => readRhCreditSnapshot())
  const [tokenBankOpen, setTokenBankOpen] = useState(false)
  const [claimingKey, setClaimingKey] = useState<string | null>(null)
  const [claimingAll, setClaimingAll] = useState(false)
  // Klaim harian otomatis di server: statusnya hidup di DB server, bukan
  // localStorage — jadi tetap jalan walau app ditutup.
  const [rhAutoClaim, setRhAutoClaim] = useState<RhAutoClaimStatus | null>(null)
  const [rhAutoClaimBusy, setRhAutoClaimBusy] = useState(false)
  const [rhAutoClaimError, setRhAutoClaimError] = useState<string | null>(null)
  // Token MF- yang akan didaftarkan sebagai akun "Markasflow" di MarkasTools.
  const [mtBulkText, setMtBulkText] = useState('')
  const addToast = useToastStore((s) => s.addToast)
  const [, setRhUsageTick] = useState(0)

  const currentConfig = PROVIDER_LIST.find(p => p.key === selectedProvider)
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  // Provider berkunci server (dikelola admin di System Settings): member cukup
  // top up saldo, jadi kolom upload key/token disembunyikan untuk mereka.
  const memberServerKey = isAdmin ? undefined : SERVER_KEY_PROVIDERS[selectedProvider]
  const memberNexabot = selectedProvider === 'nexabot' && !isAdmin
  // Ikon provider dari sumber tunggal di providerManager (mis. ✂️ untuk Clipper).
  const providerIcon = PROVIDER_CONFIGS[selectedProvider as ProviderId]?.icon || '🔑'
  // Kelayakan kunci server dibaca dari backend — jangan menebak dari ada/tidaknya
  // key member. `null` = belum diketahui (badge tetap optimistis "Server-Managed").
  const token = useAuthStore((s) => s.token)
  const [clipperServerKey, setClipperServerKey] = useState<boolean | null>(null)
  const clipperKeyMissing = selectedProvider === 'clipper' && clipperServerKey === false

  useEffect(() => {
    if (isAdmin || selectedProvider !== 'clipper' || !token) return
    let alive = true
    void (async () => {
      const wallet = await fetchClipperWallet(token)
      if (alive && wallet) setClipperServerKey(wallet.server_key.available)
    })()
    return () => { alive = false }
  }, [isAdmin, selectedProvider, token])

  const savedKeys = useMemo(
    () => keys[selectedProvider as ProviderId]?.map(k => k.key) || [],
    [selectedProvider, keys]
  )
  // Hanya JWT yang bisa memakai hadiah harian — API key 32-hex tidak.
  const localJwtKeys = useMemo(() => savedKeys.filter(isRhJwtKey), [savedKeys])

  // Status klaim otomatis dimuat saat tab RunningHub dibuka. Tanpa sesi login
  // tidak ada artinya memanggil endpoint (dan akan tampil sebagai error 401).
  useEffect(() => {
    if (selectedProvider !== 'runninghub') return
    if (!localStorage.getItem('arkxmotion_token')) return
    let alive = true
    fetchRunningHubAutoClaim()
      .then((status) => {
        if (!alive) return
        setRhAutoClaim(status)
        setRhAutoClaimError(null)
      })
      .catch((err: any) => {
        if (alive) setRhAutoClaimError(err?.message || 'Gagal memuat status klaim otomatis')
      })
    return () => { alive = false }
  }, [selectedProvider])

  // Check if current selected provider is in maintenance
  const isCurrentMaintenance = useMemo(() => {
    const providerMap: Record<string, ProviderId> = {
      brain: 'gemini',
      wavespeed: 'wavespeed',
      roboneo: 'roboneo',
      runninghub: 'runninghub',
      framia: 'framia',
      leonardo: 'leonardo',
      createpulse: 'createpulse',
      galleri5: 'galleri5',
      oneover: 'oneover',
      genspark: 'genspark',
      riverside: 'riverside',
      nexabot: 'nexabot',
      seavi: 'seavi',
      freebeat: 'freebeat',
      posbot: 'posbot',
      omni: 'omni',
      clipper: 'clipper',
      dirghi: 'dirghi',
      universeai: 'universeai',
    }
    const providerId = providerMap[selectedProvider]
    return providerId ? isProviderMaintenance(providerId) : false
  }, [selectedProvider, isProviderMaintenance])

  const currentMaintenanceMessage = useMemo(() => {
    const providerMap: Record<string, ProviderId> = {
      brain: 'gemini',
      wavespeed: 'wavespeed',
      roboneo: 'roboneo',
      runninghub: 'runninghub',
      framia: 'framia',
      leonardo: 'leonardo',
      createpulse: 'createpulse',
      galleri5: 'galleri5',
      oneover: 'oneover',
      genspark: 'genspark',
      riverside: 'riverside',
      nexabot: 'nexabot',
      seavi: 'seavi',
      freebeat: 'freebeat',
      posbot: 'posbot',
      omni: 'omni',
      clipper: 'clipper',
      dirghi: 'dirghi',
      universeai: 'universeai',
      weavy: 'weavy',
    }
    const providerId = providerMap[selectedProvider]
    return providerId ? getMaintenanceMessage(providerId) : ''
  }, [selectedProvider, getMaintenanceMessage])

  useEffect(() => {
    fetchMaintenance()
  }, [fetchMaintenance])

  useEffect(() => {
    localStorage.setItem('arkxmotion.providers.selected', selectedProvider)
    setInputValue(localStorage.getItem(`arkxmotion.providers.draft.${selectedProvider}`) || '')
    setBulkText(localStorage.getItem(`arkxmotion.providers.bulk.${selectedProvider}`) || '')
    setStatusMap({})
  }, [selectedProvider])

  useEffect(() => {
    localStorage.setItem(`arkxmotion.providers.draft.${selectedProvider}`, inputValue)
  }, [inputValue, selectedProvider])

  useEffect(() => {
    localStorage.setItem(`arkxmotion.providers.bulk.${selectedProvider}`, bulkText)
  }, [bulkText, selectedProvider])

  useEffect(() => {
    if (workflowId) {
      localStorage.setItem('runninghub.workflowId', workflowId)
    }
  }, [workflowId])

  useEffect(() => {
    const sync = () => setRhCredit(readRhCreditSnapshot())
    window.addEventListener(RH_CREDIT_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(RH_CREDIT_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const checkKeyRef = useRef<((key: string) => Promise<any>) | null>(null)

  const handleAddKey = useCallback(() => {
    // ARKX Nxbot: hasil “Copy as cURL” multi-baris harus dibaca sebagai SATU key —
    // jangan dipecah per baris (dulu pecah → header invalid & cek saldo hang).
    // Bulk (1 key per baris) tetap didukung.
    const nexabotBlob = selectedProvider === 'nexabot' && nexabotInputIsBlob(inputValue)
    // RunningHub: tempelan cURL/header dump juga harus dibaca sebagai satu key.
    const runninghubBlob = selectedProvider === 'runninghub'
      && (/(^|\s)curl\b/i.test(inputValue) || /api[-_]?key\s*[:=]/i.test(inputValue) || /authorization\s*[:=]/i.test(inputValue))
    const rawLines = (nexabotBlob || runninghubBlob)
      ? [inputValue]
      : inputValue.split(/[\n,]/).map(l => l.trim()).filter(Boolean)
    const lines = selectedProvider === 'nexabot'
      ? rawLines.map(l => parseNexabotApiKeyInput(l)).filter(Boolean)
      : selectedProvider === 'runninghub'
      ? rawLines.map(l => parseRunningHubApiKeyInput(l)).filter(Boolean)
      : rawLines
    if (lines.length === 0) {
      if (selectedProvider === 'nexabot') {
        setSummaryPayload({
          title: 'Key ARKX Nxbot tidak dikenali',
          rows: [{ label: 'Status', value: 'Ditolak', tone: 'bad' }],
          footer: 'Field ini untuk API key (nxb_…). Kalau yang kamu tempel adalah cURL berisi cookie, gunakan panel “Session Login Unlimited (cookie)” di bawah.',
        })
      }
      return
    }

    // Token MF- bukan key generate langsung: dipindah ke provider MarkasTools
    // (didaftarkan sebagai akun "Markasflow" di sana lewat panel bulk).
    if (selectedProvider === 'runninghub' || selectedProvider === 'markastools') {
      const tokens = extractMfTokens(inputValue)
      if (tokens.length > 0) {
        tokens.forEach((t, i) => addKey('markastools', t, `Markasflow #${i + 1}`))
        setMtBulkText(tokens.join('\n'))
        setInputValue('')
        setSummaryPayload({
          title: `${tokens.length} token MF- dipindahkan ke MarkasTools`,
          rows: [
            { label: 'Token MF-', value: tokens.length },
            { label: 'Tujuan', value: 'akun "Markasflow" di MarkasTools' },
          ],
          footer: 'Token MF- bukan access token RunningHub (itu sebabnya statusnya Invalid di tab RunningHub). Sekarang: buka tab MarkasTools → simpan cookie session → klik “＋ Tambah semua token MF-” untuk mendaftarkan semuanya sekaligus.',
        })
        return
      }
    }

    const existing = new Set(savedKeys)
    const addedKeys: string[] = []
    let added = 0
    let skipped = 0

    // Auto-parse OneOver JSON format: { access_token, refresh_token }
    const parseOneOverKey = (line: string): string => {
      if (selectedProvider !== 'oneover') return line
      try {
        const parsed = JSON.parse(line)
        // If it's a JSON with refresh_token, use that as the key
        if (parsed.refresh_token) return parsed.refresh_token
        if (parsed.access_token) return parsed.access_token
      } catch (e) { console.warn('[Providers] Failed to parse OneOver JSON:', e) }
      return line
    }

    // Auto-parse Firefly JSON format: { token, apiKey, account, session }
    const parseFireflyKey = (line: string): string => {
      if (selectedProvider !== 'firefly') return line
      if (line.startsWith('{')) {
        try {
          const parsed = JSON.parse(line)
          if (parsed.token) return parsed.token
        } catch (e) { console.warn('[Providers] Failed to parse Firefly JSON:', e) }
      }
      return line
    }

    // Auto-parse Riverside JSON format: { access_token, refresh_token }
    // Plain JWT (eyJ…) is the normal input — only attempt JSON.parse when the
    // line actually looks like JSON, so tokens don't spam warnings.
    const parseRiversideKey = (line: string): { token: string; refreshToken?: string } => {
      if (selectedProvider !== 'riverside') return { token: line }
      if (line.startsWith('{')) {
        try {
          const parsed = JSON.parse(line)
          // PREFER refresh token (AMf-…) — tahan lama; JWT (eyJ…) hanya fallback
          const refreshToken = parsed.refresh_token || parsed.refreshToken
          const token = refreshToken || parsed.access_token || parsed.accessToken || parsed.token
          if (token) return { token }
        } catch (e) { console.warn('[Providers] Failed to parse Riverside JSON:', e) }
      }
      return { token: line }
    }

    lines.forEach(line => {
      const { token: key, refreshToken } = parseRiversideKey(parseFireflyKey(parseOneOverKey(line)))
      if (existing.has(key)) {
        skipped++
        return
      }
      addKey(selectedProvider as ProviderId, key, undefined, refreshToken)
      existing.add(key)
      addedKeys.push(key)
      added++
    })

    if (added > 0) {
      setSummaryPayload({
        title: 'Ringkasan Tambah Key',
        rows: [
          { label: 'Total input', value: lines.length },
          { label: 'Duplikat', value: skipped, tone: skipped ? 'warn' : 'muted' },
          { label: 'Berhasil ditambahkan', value: added, tone: 'ok' },
        ],
        footer: `Total key tersimpan: ${existing.size}`,
      })
      // Auto-check: validasi langsung setelah simpan supaya key invalid
      // ketahuan di sini, bukan saat user mencoba generate.
      void (async () => {
        for (const k of addedKeys) {
          try {
            const result = await checkKeyRef.current?.(k)
            if (result) setStatusMap(prev => ({ ...prev, [k]: result }))
          } catch {
            setStatusMap(prev => ({ ...prev, [k]: { state: 'unknown', detail: 'Gagal cek otomatis — klik Cek Token' } }))
          }
        }
      })()
    }
  }, [inputValue, savedKeys, selectedProvider, addKey])

  const handleBulkUpload = useCallback(() => {
    const nexabotBlob = selectedProvider === 'nexabot' && nexabotInputIsBlob(bulkText)
    const runninghubBlob = selectedProvider === 'runninghub'
      && (/(^|\s)curl\b/i.test(bulkText) || /api[-_]?key\s*[:=]/i.test(bulkText) || /authorization\s*[:=]/i.test(bulkText))
    const lines = (nexabotBlob || runninghubBlob)
      ? [bulkText]
      : bulkText.split(/[\n\r]+/).map(l => l.trim()).filter(Boolean)
    if (lines.length === 0) return

    const existing = new Set(savedKeys)
    let added = 0
    let skipped = 0

    lines.forEach(line => {
      let cleanKey = line.replace(/^[•\-*\s]+|[•\-*\s]+$/g, '').trim()
      // ARKX Nxbot: ambil API key dari cURL/JSON & buang nilai kotor.
      if (selectedProvider === 'nexabot') {
        cleanKey = parseNexabotApiKeyInput(cleanKey)
      }
      // RunningHub: tempelan `Bearer …` / header / cURL / JSON juga diterima.
      if (selectedProvider === 'runninghub') {
        cleanKey = parseRunningHubApiKeyInput(cleanKey)
      }
      // Auto-parse Firefly JSON
      let refreshToken: string | undefined
      if (selectedProvider === 'firefly' && cleanKey.startsWith('{')) {
        try {
          const parsed = JSON.parse(cleanKey)
          if (parsed.token) cleanKey = parsed.token
        } catch (e) { console.warn('[Providers] Failed to parse Firefly JSON:', e) }
      }
      // Auto-parse OneOver JSON
      if (selectedProvider === 'oneover' && cleanKey.startsWith('{')) {
        try {
          const parsed = JSON.parse(cleanKey)
          if (parsed.refresh_token) cleanKey = parsed.refresh_token
          else if (parsed.access_token) cleanKey = parsed.access_token
        } catch (e) { console.warn('[Providers] Failed to parse OneOver JSON:', e) }
      }
      // Auto-parse Riverside JSON: { access_token, refresh_token }
      if (selectedProvider === 'riverside' && cleanKey.startsWith('{')) {
        try {
          const parsed = JSON.parse(cleanKey)
          // PREFER refresh token (AMf-…) — tahan lama; JWT (eyJ…) hanya fallback
          const tk = parsed.refresh_token || parsed.refreshToken || parsed.access_token || parsed.accessToken || parsed.token
          if (tk) {
            cleanKey = tk
            refreshToken = undefined
          }
        } catch (e) { console.warn('[Providers] Failed to parse Riverside JSON:', e) }
      }
      if (!cleanKey || existing.has(cleanKey)) {
        skipped++
        return
      }
      addKey(selectedProvider as ProviderId, cleanKey, undefined, refreshToken)
      existing.add(cleanKey)
      added++
    })

    setSummaryPayload({
      title: 'Ringkasan Import Bulk',
      rows: [
        { label: 'Total input', value: lines.length },
        { label: 'Duplikat / kosong', value: skipped, tone: skipped ? 'warn' : 'muted' },
        { label: 'Berhasil ditambahkan', value: added, tone: 'ok' },
      ],
      footer: `Total key tersimpan: ${existing.size}`,
    })
  }, [bulkText, savedKeys, selectedProvider, addKey])

  const handleDeleteAll = useCallback(() => {
    savedKeys.forEach((_, i) => {
      const keyObj = keys[selectedProvider as ProviderId]?.[i]
      if (keyObj) removeKey(selectedProvider as ProviderId, keyObj.id)
    })
    setStatusMap({})
  }, [savedKeys, keys, selectedProvider, removeKey])

  const handleCheckKey = useCallback(async (key: string) => {
    if (selectedProvider === 'clipper') {
      // Clipper = provider server-managed. Kunci Cuplik tidak dipakai per
      // member, jadi yang dicek adalah kunci server (admin) + saldo/unlimited
      // wallet — bukan key yang diketik di kolom Kelola Token.
      if (!token) return { state: 'failed', detail: 'Login dulu untuk cek saldo Clipper' }
      try {
        let masterCheck: ReturnType<typeof clipperLimitFromMasterCheck> | null = null
        if (isAdmin) {
          const res = await fetch('/api/admin/clipper/master-key/check', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok) return { state: 'failed', detail: data.error || 'Gagal cek kunci server Clipper' }
          masterCheck = clipperLimitFromMasterCheck(data.check)
          if (masterCheck.state === 'failed' || masterCheck.state === 'invalid') return masterCheck
        }
        const wallet = await fetchClipperWallet(token)
        const limit = clipperLimitFromWallet(wallet)
        if (!masterCheck) return limit
        return {
          ...limit,
          detail: `${masterCheck.detail} · ${limit.detail}`,
        }
      } catch (err: any) {
        return { state: 'failed', detail: err?.message || 'Gagal cek saldo Clipper' }
      }
    }
    if (selectedProvider === 'kie') {
      const result = await checkEmixKieKey(selectedProvider, key)
      if (!result.ok) {
        const detail = result.error || 'Gagal cek kunci'
        const invalid = /401|403|invalid|tidak valid|terlalu pendek/i.test(detail)
        return { state: invalid ? 'invalid' : 'unknown', detail }
      }
      const detail = result.balance == null
        ? 'Kunci valid'
        : `Sisa kredit: ${result.balance}`
      return {
        state: 'active',
        balance: typeof result.balance === 'number' ? result.balance : undefined,
        detail,
      }
    }
    if (selectedProvider === 'freebeat') {
      try {
        const result = await fetchFreebeatCredits(key)
        if (result.ok && result.credits != null) {
          return result.credits > 0
            ? { state: 'active', balance: result.credits, detail: `Kredit: ${result.credits}` }
            : { state: 'empty', balance: 0, detail: 'Kredit: 0 — habis' }
        }
        // Endpoint saldo tidak mendukung autentikasi via API key CLI —
        // kunci tetap valid, generate tidak bergantung pada endpoint ini.
        return result.ok
          ? { state: 'active', detail: 'Kunci valid — saldo akan ditampilkan setelah generate pertama' }
          : { state: 'invalid', detail: result.error || 'API key tidak valid' }
      } catch {
        return { state: 'failed', detail: 'Error checking token' }
      }
    }
    if (selectedProvider === 'seavi') {
      try {
        const result = await fetchSeaviBalance(key)
        if (result.ok) {
          if (typeof result.balance === 'number') {
            return result.balance > 0
              ? { state: 'active', balance: result.balance, detail: `Balance: ${result.balance} token` }
              : { state: 'empty', balance: 0, detail: 'Balance: 0 token — habis' }
          }
          return { state: 'active', detail: 'Kunci valid' }
        }
        const msg = String(result.error || '')
        if (/401|403|tidak valid/i.test(msg)) return { state: 'invalid', detail: msg }
        return { state: 'unknown', detail: msg || 'Gagal cek token' }
      } catch {
        return { state: 'failed', detail: 'Error checking token' }
      }
    }
    if (selectedProvider === 'roboneo') {
      try {
        const result = await checkRoboneoBalance(key)
        if (result.ok && result.isValidUser !== false) {
          return { state: 'active', balance: result.balance, detail: `Balance: ${result.balance}` }
        } else if (result.isValidUser === false) {
          return { state: 'invalid', detail: 'Token tidak valid' }
        } else {
          return { state: 'empty', balance: result.balance, detail: `Balance: ${result.balance}` }
        }
      } catch {
        return { state: 'failed', detail: 'Error checking token' }
      }
    }
    if (selectedProvider === 'createpulse') {
      if (/^cp_/.test(key)) {
        return { state: 'active', detail: 'Format API key valid' }
      }
      return { state: 'invalid', detail: 'Format key harus cp_...' }
    }
    if (selectedProvider === 'runninghub') {
      // Token MF-… adalah kunci akun MarkasTools, bukan kredensial RunningHub —
      // tolak di sini supaya tidak berakhir dengan 806/412 yang membingungkan.
      if (/^MF-[A-Z0-9]/i.test(key)) {
        return {
          state: 'invalid',
          detail: 'Token MF-… bukan access token RunningHub (itu kunci akun MarkasTools). Pakai tombol “→ Pindah ke MarkasTools” di bawah, lalu daftarkan lewat panel MarkasTools (butuh cookie sesi ai.markastools.id).',
        }
      }
      try {
        const result = await checkRunningHubBalance(key)
        if (result.ok && result.isValidUser) {
          const wallet = result.tokenWallet ?? null
          const type = result.keyType ? `${result.keyType} · ` : ''
          // Placeholder "server-managed" berarti kredit milik token server.
          const walletSource: 'user' | 'server' = key === RUNNINGHUB_SERVER_MANAGED_KEY ? 'server' : 'user'
          saveRhCreditSnapshot({ wallet, balance: result.balance ?? null, source: walletSource, at: Date.now() })
          if (result.balance === null) {
            const walletText = formatRhWalletDetail(wallet)
            if (walletText) {
              const hasCoins = typeof wallet?.coins === 'number' && wallet.coins > 0
              // Billing baru menagih poin, bukan koin lama — saldo poin juga
              // dihitung supaya akun bertoken "RH Coin 0 tapi poin ada" tidak
              // salah dilabeli habis.
              const hasPoints = typeof wallet?.pointsBalance === 'number' && wallet.pointsBalance > 0
              const hasFree =
                (wallet?.freeVideo?.remaining ?? 0) > 0 || (wallet?.freeImage?.remaining ?? 0) > 0
              const walletRead = wallet?.coins != null || wallet?.pointsBalance != null
                || wallet?.freeVideo != null || wallet?.freeImage != null
              const drained = walletRead && !hasCoins && !hasPoints && !hasFree
              // RunningHub memberi stempel "RunningHub" di hasil generate untuk
              // akun tier gratis — hak "作品免水印" hanya ada di paket berbayar.
              const wmNote = wallet?.watermarkFree === false
                ? ' · ⚠ hasil generate diberi watermark RunningHub (akun tier gratis) — paket/member RunningHub menghilangkannya'
                : ''
              return {
                state: drained ? 'empty' : 'active',
                balance: null,
                wallet,
                walletSource,
                detail: `${type}${walletText}${wmNote}`,
              }
            }
            return {
              state: 'active',
              balance: null,
              wallet: null,
              walletSource,
              detail: `${type}Key valid — saldo belum terbaca`,
            }
          }
          if (result.balance <= 0) {
            return { state: 'empty', balance: 0, detail: `${type}Saldo 0 koin — habis, top up dulu` }
          }
          return { state: 'active', balance: result.balance, detail: `${type}Saldo: ${result.balance} koin` }
        }
        // Key ditolak RunningHub, tapi generate tetap jalan lewat token server.
        // Tampilkan kredit token server agar status tidak kosong tanpa angka.
        if (result.invalidKey) {
          const baseDetail = result.error || 'API key ditolak RunningHub'
          try {
            const server = await checkRunningHubBalance('')
            if (server.ok && server.isValidUser) {
              const wallet = server.tokenWallet ?? null
              const walletText = formatRhWalletDetail(wallet)
              saveRhCreditSnapshot({ wallet, balance: server.balance ?? null, source: 'server', at: Date.now() })
              return {
                state: 'invalid',
                wallet,
                walletSource: 'server' as const,
                detail: `${baseDetail} · generate dialihkan ke token server${walletText ? ` — ${walletText}` : ''}`,
              }
            }
          } catch { /* token server tak terbaca — tampilkan pesan key saja */ }
          return { state: 'invalid', detail: baseDetail }
        }
        return {
          state: 'failed',
          detail: result.error || 'Gagal cek ke RunningHub — key belum tentu salah, coba lagi',
        }
      } catch (err: any) {
        return { state: 'failed', detail: err?.message || 'Error checking token' }
      }
    }
    if (selectedProvider === 'leonardo') {
      try {
        const result = await fetchLeonardoBalance(key) as any
        if (result.ok) {
          const bal = result.balance ?? 0
          const parts: string[] = []
          if (result.fastTokens !== null) parts.push(`Fast:${result.fastTokens}`)
          if (result.rolloverTokens !== null) parts.push(`Rollover:${result.rolloverTokens}`)
          if (result.apiCredit !== null) parts.push(`API:${result.apiCredit}`)
          if (result.streamTokens !== null) parts.push(`Stream:${result.streamTokens}`)
          const core = parts.length ? ` [${parts.join(' | ')}]` : ''
          const extra: string[] = []
          if (result.modelTokens !== null) extra.push(`Model:${result.modelTokens}`)
          if (result.gptTokens !== null) extra.push(`GPT:${result.gptTokens}`)
          if (result.paidTokens !== null) extra.push(`Paid:${result.paidTokens}`)
          if (result.apiSubTokens !== null) extra.push(`ApiSub:${result.apiSubTokens}`)
          if (result.apiPaidTokens !== null) extra.push(`ApiPaid:${result.apiPaidTokens}`)
          const extraStr = extra.length ? ` | ${extra.join(' | ')}` : ''
          const planStr = result.plan ? ` | Plan:${result.plan}` : ''
          const emailStr = result.email ? ` (${result.email})` : ''
          console.log('[leonardo] raw:', result._raw)
          if (bal > 0) {
            return { state: 'active', balance: bal, detail: `Balance: ${bal} cr${core}${extraStr}${planStr}${emailStr}` }
          } else if (bal === 0) {
            return { state: 'empty', balance: 0, detail: `Balance: 0 — habis${core}${extraStr}${emailStr}` }
          }
          return { state: 'active', detail: `Token valid${core}${extraStr}${emailStr}` }
        }
        if (result.message?.includes('expired') || result.message?.includes('401') || result.message?.includes('403')) {
          return { state: 'invalid', detail: 'Token expired — ambil baru dari browser (F12 → Network → api.leonardo.ai → Authorization)' }
        }
        return { state: 'failed', detail: result.message || 'Gagal cek token' }
      } catch {
        return { state: 'failed', detail: 'Error checking token' }
      }
    }
    if (selectedProvider === 'galleri5') {
      try {
        const trimmed = key.trim()

        // Detect token format
        const isJwt = /^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(trimmed)
        const isRefreshToken = !trimmed.includes('.') && /^[\w-]{60,}$/.test(trimmed)
        let isJsonHeaders = false
        let authHeaders: Record<string, string> | null = null
        try {
          const parsed = JSON.parse(trimmed)
          if (typeof parsed === 'object' && parsed !== null && Object.keys(parsed).length > 0) {
            authHeaders = parsed
            isJsonHeaders = true
          }
        } catch (e) { console.warn('[Providers] Failed to parse Galleri5 JSON headers:', e) }

        if (!isJwt && !isRefreshToken && !isJsonHeaders) {
          return { state: 'invalid', detail: 'Format tidak dikenal. Harus: (1) refresh token AMf-..., (2) ID token eyJ..., atau (3) JSON auth headers.' }
        }

        // Build auth headers from whatever format
        if (isRefreshToken) {
          // Refresh token — resolve to access token first
          try {
            const galleri5 = await import('@/lib/galleri5')
            const accessToken = await galleri5.resolveAccessTokenFromKey(trimmed)
            if (!accessToken) return { state: 'invalid', detail: 'Refresh token tidak bisa di-resolve. Pastikan token benar (AMf-... dari aistudio.galleri5.com).' }
            authHeaders = { Accept: '*/*', Authorization: `Bearer ${accessToken}` }
          } catch (err: any) {
            return { state: 'invalid', detail: err.message || 'Gagal resolve refresh token. Pastikan token dari aistudio.galleri5.com.' }
          }
        } else if (isJwt) {
          // JWT ID token — wrap as auth header
          authHeaders = { Accept: '*/*', Authorization: `Bearer ${trimmed}` }
        }
        // else: authHeaders already parsed from JSON

        if (!authHeaders) {
          return { state: 'invalid', detail: 'Gagal memproses token.' }
        }

        const result = await checkGalleri5Balance(authHeaders)
        if (result.ok) {
          const bal = result.balance
          const emailPart = result.email || ''
          const planPart = result.plan || ''
          const prefix = [emailPart, planPart].filter(Boolean).join(' · ')
          
          if (bal !== null && bal !== undefined) {
            if (bal >= 60) {
              return { state: 'active', balance: bal, email: result.email, detail: `${prefix}${prefix ? ' · ' : ''}Balance: ${bal} cr` }
            } else if (bal > 0) {
              return { state: 'active', balance: bal, email: result.email, detail: `${prefix}${prefix ? ' · ' : ''}Balance: ${bal} cr (rendah, min 60 cr)` }
            } else {
              return { state: 'empty', balance: 0, email: result.email, detail: `${prefix}${prefix ? ' · ' : ''}Balance: ${bal} cr — habis` }
            }
          }
          return { state: 'active', detail: `${result.email || 'Token valid'}${planPart ? ' · ' + planPart : ''}` }
        }
        if (isGalleri5TokenError(result.error || '')) {
          return { state: 'invalid', detail: result.error || 'Token expired / tidak valid' }
        }
        return { state: 'failed', detail: result.error || 'Gagal cek token' }
      } catch {
        return { state: 'failed', detail: 'Error checking token' }
      }
    }
    if (selectedProvider === 'firefly') {
      try {
        const result = await checkFireflyBalance(key)
        if (result.ok && result.balance != null) {
          const bal = result.balance
          if (bal > 0) {
            return { state: 'active', balance: bal, detail: `${result.plan || 'Firefly'} · Balance: ${bal} cr (used: ${result.used}/${result.total})` }
          } else {
            return { state: 'empty', balance: 0, detail: `${result.plan || 'Firefly'} · Balance: 0 — habis` }
          }
        }
        if (result.ok) {
          return { state: 'active', detail: 'Token valid' }
        }
        return { state: 'failed', detail: result.error || 'Gagal cek token' }
      } catch (err: any) {
        return { state: 'failed', detail: err.message || 'Error checking token' }
      }
    }
    if (selectedProvider === 'oneover') {
      try {
        const { resolveOneOverAccessToken, checkOneOverBalance, extractOneOverUserId } = await import('@/lib/oneover')
        const accessToken = await resolveOneOverAccessToken(key)
        const userId = extractOneOverUserId(accessToken)
        const result = await checkOneOverBalance(accessToken, userId || undefined)
        if (result.ok && result.balance != null) {
          const bal = result.balance
          if (bal > 0) {
            return { state: 'active', balance: bal, detail: `Balance: ${bal} credits` }
          } else {
            return { state: 'empty', balance: 0, detail: 'Balance: 0 — habis' }
          }
        }
        if (result.ok) {
          return { state: 'active', detail: 'Token valid' }
        }
        return { state: 'failed', detail: result.error || 'Gagal cek token' }
      } catch (err: any) {
        if (err.message?.includes('expired') || err.message?.includes('refresh')) {
          return { state: 'invalid', detail: 'Token expired — login ulang di oneover.com' }
        }
        return { state: 'failed', detail: err.message || 'Error checking token' }
      }
    }
    if (selectedProvider === 'framia') {
      try {
        const { fetchFramiaCredits } = await import('@/lib/framia')
        const credits = await fetchFramiaCredits(key)
        if (credits && typeof credits === 'object' && 'raw' in credits) {
          return { state: 'active', detail: credits.raw }
        }
        return { state: 'active', detail: 'Token valid' }
      } catch (err: any) {
        const msg = err?.message || ''
        if (/invalid|unauthorized|401|403/i.test(msg)) {
          return { state: 'invalid', detail: msg || 'Token tidak valid' }
        }
        return { state: 'failed', detail: msg || 'Error checking Framia token' }
      }
    }
    if (selectedProvider === 'genspark') {
      try {
        const { checkGensparkBalance } = await import('@/lib/genspark')
        const result = await checkGensparkBalance(key)
        if (result.ok) {
          const bal = result.balance
          const email = result.email
          const plan = result.plan
          const parts = [email, plan].filter(Boolean)
          if (bal !== null && bal !== undefined && bal > 0) {
            return { state: 'active', balance: bal, email: email || undefined, detail: `${parts.join(' · ')}${parts.length ? ' · ' : ''}Credits: ${bal}` }
          }
          // No explicit balance — show email + plan info
          const planLabel = plan || 'Free tier'
          const detail = parts.length > 0
            ? `${parts.join(' · ')} · ${planLabel} · 100 cr/day`
            : `API key valid · ${planLabel} · 100 cr/day`
          return { state: 'active', email: email || undefined, detail }
        }
        return { state: 'failed', detail: result.error || 'Gagal cek token' }
      } catch (err: any) {
        return { state: 'failed', detail: err.message || 'Error checking Genspark token' }
      }
    }
    if (selectedProvider === 'riverside') {
      try {
        const { checkRiversideBalance, isRiversideJwtNearExpiry, refreshRiversideJwt } = await import('@/lib/riverside')
        const result = await checkRiversideBalance(key)
        if (!result.ok) {
          return {
            state: result.state === 'invalid' ? 'invalid' : 'failed',
            detail: result.error || 'Gagal cek token',
          }
        }

        // JWT mendekati expired → coba auto-refresh pakai refresh token tersimpan
        if (isRiversideJwtNearExpiry(key)) {
          const keyObj = keys.riverside?.find((k) => k.key === key)
          if (keyObj?.refreshToken) {
            const refreshed = await refreshRiversideJwt(key, keyObj.refreshToken)
            if (refreshed.ok && refreshed.token) {
              replaceKey('riverside', keyObj.id, refreshed.token, keyObj.refreshToken)
              return {
                state: 'active',
                balance: null,
                email: refreshed.email,
                detail: `🔄 Token auto-refreshed ✓ (${refreshed.email || 'akun'})`,
              }
            }
            return {
              state: 'active',
              balance: null,
              email: result.email,
              detail: `${result.detail || 'Token valid'} — auto-refresh gagal (${refreshed.error || 'endpoint tidak merespons'}), grab ulang dari dashboard`,
            }
          }
          return {
            state: 'active',
            balance: null,
            email: result.email,
            detail: `${result.detail || 'Token valid'} — tidak ada refresh token tersimpan, grab ulang dari dashboard`,
          }
        }

        return {
          state: result.state,
          balance: result.balance,
          email: result.email,
          detail: result.detail || 'Token valid',
        }
      } catch (err: any) {
        return { state: 'failed', detail: err.message || 'Error checking Riverside token' }
      }
    }
    if (selectedProvider === 'markastools') {
      // Status MarkasTools = cookie session + jumlah akun Markasflow (MF-).
      const keyRow = keys.markastools?.find(k => k.key === key)
      const sessionCookies = keyRow?.cookies || keys.markastools?.find(k => k.cookies)?.cookies
      if (!sessionCookies) {
        return {
          state: 'unknown',
          detail: 'Belum ada cookie session MarkasTools — simpan cookie di panel “Session Login MarkasTools” di bawah',
        }
      }
      try {
        const { checkMarkastoolsSession, listMarkastoolsAccounts } = await import('@/lib/markastools')
        const s = await checkMarkastoolsSession(sessionCookies)
        if (!s.ok) {
          return { state: 'invalid', detail: s.error || 'Cookie sesi ditolak — login ulang di ai.markastools.id lalu paste cookie baru' }
        }
        const acc = await listMarkastoolsAccounts(sessionCookies)
        const markas = acc.ok
          ? acc.accounts.filter((a: any) => String(a?.provider || '').toLowerCase() === 'runninghub')
          : []
        return {
          state: 'active',
          detail: `✓ Sesi aktif${s.user?.name ? ` — ${s.user.name}` : ''} · ${markas.length} akun Markasflow (token MF-)${acc.ok ? '' : ' · daftar akun gagal dimuat'}`,
        }
      } catch (err: any) {
        return { state: 'failed', detail: err.message || 'Gagal cek sesi MarkasTools' }
      }
    }
    if (selectedProvider === 'nexabot') {
      // Cookie sesi SELALU menang atas API key (jalur Unlimited), termasuk kalau
      // baris key ini juga menyimpan API key. Jangan panggil cek saldo di sini —
      // endpoint /credit menggantung untuk key tak dikenal dan memicu timeout.
      const keyRow = keys.nexabot?.find(k => k.key === key)
      const sessionCookies = keyRow?.cookies
        || (keyRow?.key ? undefined : keys.nexabot?.find(k => k.cookies)?.cookies)
      if (sessionCookies) {
        try {
          const { checkNexabotSession } = await import('@/lib/nexabot')
          const s = await checkNexabotSession(sessionCookies, { timeoutMs: NEXABOT_CHECK_TIMEOUT_MS })
          if (!s.ok) {
            // 404 = endpoint belum ada di server (backend lama), bukan cookie invalid.
            const notFound = /404|tidak ditemukan/i.test(s.error || '')
            // 429/504/timeout dari gateway ARKX Nxbot BUKAN tanda cookie mati. Dulu
            // hiccup ini dicap 'invalid', jadi sesi Unlimited yang sehat ikut
            // dicabut, user diminta login ulang, dan key-nya dilewati precheck.
            if (s.transient) {
              return {
                state: 'limited',
                detail: s.error || 'Server ARKX Nxbot tidak merespons (timeout gateway) — coba cek lagi sebentar lagi',
              }
            }
            return {
              state: notFound ? 'failed' : 'invalid',
              detail: s.error || 'Cookie sesi ditolak — login ulang di nexabot.id lalu paste cookie baru',
            }
          }
          if (!s.active) {
            return { state: 'invalid', detail: 'Masa berlaku sesi/paket sudah berakhir — paste cookie baru' }
          }
          return {
            state: 'active',
            balance: s.balance ?? undefined,
            detail: s.unlimited
              ? `✓ Paket UNLIMITED aktif${s.plan ? ` · ${s.plan}` : ''} — tidak potong kredit`
              : `Sesi aktif${s.plan ? ` · ${s.plan}` : ''} — paket Unlimited tidak terdeteksi`,
          }
        } catch {
          return { state: 'active', detail: 'Session mode (cookie) — Unlimited via /api/v1/generate' }
        }
      }
      if (!key) {
        return { state: 'active', detail: 'Key session tanpa API key — siap generate' }
      }
      try {
        const { checkNexabotBalance } = await import('@/lib/nexabot')
        const result = await checkNexabotBalance(key, { timeoutMs: NEXABOT_CHECK_TIMEOUT_MS })
        if (!result.ok) {
          // Timeout/504 = ARKX Nxbot (atau jaringannya) yang lambat, bukan key-nya.
          // Tandai rate-limited supaya key tidak dicap mati dan tetap dipakai.
          if (result.transient) {
            return { state: 'limited', detail: result.error || 'Server ARKX Nxbot tidak merespons (timeout gateway) — coba cek lagi sebentar lagi' }
          }
          if (/tidak valid|invalid|unauthorized|forbidden|401|403/i.test(result.error || '')) {
            return { state: 'invalid', detail: result.error || 'API key ARKX Nxbot tidak valid' }
          }
          return { state: 'failed', detail: result.error || 'Gagal cek saldo ARKX Nxbot' }
        }
        const bal = result.balance
        const cost = result.creditCost
        const costPart = cost != null ? ` · ${cost} cr/request` : ''
        if (bal != null && bal > 0) {
          return { state: 'active', balance: bal, detail: `Credit: ${bal} cr${costPart}` }
        }
        return { state: 'empty', balance: 0, detail: `Credit: ${bal ?? 0} cr — habis` }
      } catch (err: any) {
        return { state: 'failed', detail: err.message || 'Error checking ARKX Nxbot API key' }
      }
    }
    if (selectedProvider === 'magnific') {
      try {
        const { checkMagnificBalance } = await import('@/lib/magnific')
        const result = await checkMagnificBalance(key)
        if (result.ok) {
          return { state: 'active', detail: 'API key valid' }
        }
        return { state: 'invalid', detail: result.error || 'API key tidak valid' }
      } catch (err: any) {
        return { state: 'failed', detail: err.message || 'Error checking Magnific API key' }
      }
    }
    if (selectedProvider === 'shotstack') {
      try {
        const { checkShotstackBalance } = await import('@/lib/shotstack')
        const result = await checkShotstackBalance(key)
        if (result.ok) {
          if (result.balance != null) {
            return { state: 'active', balance: result.balance, detail: `Remaining: ${result.balance} menit` }
          }
          return { state: 'active', detail: 'API key valid' }
        }
        return { state: 'failed', detail: result.error || 'Gagal cek token' }
      } catch (err: any) {
        return { state: 'failed', detail: err.message || 'Error checking Shotstack API key' }
      }
    }
    if (selectedProvider === 'creatomate') {
      try {
        const { checkCreatomateBalance } = await import('@/lib/creatomate')
        const result = await checkCreatomateBalance(key)
        if (result.ok) {
          if (result.balance != null) {
            return { state: 'active', balance: result.balance, detail: `Credits: ${result.balance}` }
          }
          return { state: 'active', detail: 'API key valid' }
        }
        return { state: 'failed', detail: result.error || 'Gagal cek token' }
      } catch (err: any) {
        return { state: 'failed', detail: err.message || 'Error checking Creatomate API key' }
      }
    }
    if (selectedProvider === 'posbot') {
      try {
        const result = await fetchPosbotBalance(key)
        if (result.ok) {
          const bal = result.balance
          if (typeof bal === 'number') {
            const label = `Rp ${bal.toLocaleString('id-ID')}`
            return bal > 0
              ? { state: 'active', balance: bal, detail: `Saldo: ${label}` }
              : { state: 'empty', balance: 0, detail: 'Saldo Rp 0 — isi ulang lewat bot ARKX PSbot' }
          }
          return { state: 'active', detail: 'Kunci valid' }
        }
        const msg = String(result.error || '')
        if (/401|403|unauthor|invalid|tidak valid/i.test(msg)) return { state: 'invalid', detail: msg }
        return { state: 'unknown', detail: msg || 'Gagal cek saldo ARKX PSbot' }
      } catch {
        return { state: 'failed', detail: 'Error checking token' }
      }
    }
    if (selectedProvider === 'dirghi') {
      try {
        const result = await fetchDirghiBalance()
        if (result.ok) {
          return result.creditsAvailable === false
            ? { state: 'empty', balance: 0, detail: 'Kredit server ARKX Drghi habis — hubungi admin' }
            : { state: 'active', detail: 'Server ARKX Drghi aktif' }
        }
        return { state: 'unknown', detail: result.error || 'Gagal cek saldo ARKX Drghi' }
      } catch {
        return { state: 'failed', detail: 'Error checking ARKX Drghi' }
      }
    }
    if (selectedProvider === 'universeai') {
      try {
        const result = await fetchUniverseAiBalance()
        if (result.ok) {
          return result.creditsAvailable === false
            ? { state: 'empty', balance: 0, detail: 'Saldo server ARKX Studio habis — hubungi admin' }
            : { state: 'active', detail: 'Server ARKX Studio aktif' }
        }
        return { state: 'unknown', detail: result.error || 'Gagal cek saldo ARKX Studio' }
      } catch {
        return { state: 'failed', detail: 'Error checking ARKX Studio' }
      }
    }
    if (selectedProvider === 'weavy') {
      // Weavy mem-blok IP datacenter (VPS) via Cloudflare WAF, jadi saldo dicek
      // dari browser member. Token JWT dipakai langsung; refresh token (AMf-…)
      // di-refresh ke id_token dulu.
      try {
        const { checkWeavyBalance } = await import('@/lib/weavy')
        const result = await checkWeavyBalance(key)
        if (!result.ok) {
          const err = result.error || 'Token Weavy tidak valid'
          // Error relay/ekstensi bersifat global — tandai 'failed' (bukan 'invalid')
          // supaya handleCheckAll bisa berhenti lebih awal untuk sisa token.
          if (/relay|ekstensi|extension|timeout|cloudflare|challenge|tidak merespons/i.test(err)) {
            return { state: 'failed', detail: err }
          }
          return { state: 'invalid', detail: err }
        }
        const bal = result.balance
        const who = result.email ? ` (${result.email})` : ''
        if (typeof bal === 'number') {
          return bal > 0
            ? { state: 'active', balance: bal, email: result.email, detail: `Credits: ${bal}${who}` }
            : { state: 'empty', balance: 0, email: result.email, detail: `Credits: 0 — habis${who}` }
        }
        // Token valid tapi endpoint saldo tidak terbaca (Cloudflare) — key tetap
        // aktif, saldo akan muncul setelah cek berikutnya.
        return { state: 'active', email: result.email, detail: `Token valid${who} — saldo belum terbaca, coba lagi` }
      } catch (err: any) {
        return { state: 'failed', detail: err?.message || 'Error checking Weavy token' }
      }
    }
    return { state: 'unknown', detail: 'Cek limit belum tersedia untuk provider ini' }
  }, [selectedProvider, keys.riverside, keys.nexabot, keys.markastools, replaceKey, isAdmin, token])
  checkKeyRef.current = handleCheckKey
  /**
   * Klaim hadiah harian RunningHub (30 poin) untuk satu access token, lalu
   * segarkan baris key itu supaya saldo & status watermark langsung terbaca.
   */
  const handleClaimGift = useCallback(async (key: string) => {
    if (claimingKey) return
    setClaimingKey(key)
    try {
      const res = await claimRunningHubDailyGift(key)
      if (res.ok) addToast(res.message || 'Hadiah harian diklaim.', 'success')
      else if (res.alreadyClaimed) addToast('Hadiah harian akun ini sudah diklaim hari ini.', 'info')
      else addToast(res.error || 'Gagal klaim hadiah harian.', 'warning')

      const result = await handleCheckKey(key)
      setStatusMap(prev => ({ ...prev, [key]: result }))
      const keyObj = (keys[selectedProvider as ProviderId] || []).find(k => k.key === key)
      if (keyObj && selectedProvider === 'runninghub') {
        const keep = (result.state === 'active' || result.state === 'empty') && !!result.detail
        setKeyCreditDetail(selectedProvider as ProviderId, keyObj.id, keep ? result.detail || null : null, result.wallet ?? null)
      }
    } catch (err: any) {
      addToast(err?.message || 'Gagal klaim hadiah harian.', 'error')
    } finally {
      setClaimingKey(null)
    }
  }, [claimingKey, addToast, handleCheckKey, keys, selectedProvider, setKeyCreditDetail])

  /**
   * Klaim hadiah harian untuk SEMUA access token RunningHub yang tersimpan.
   * Berjalan berurutan (bukan paralel) karena RunningHub/throttle request
   * bertubi-tubi — diberi jeda ~2 detik antar akun.
   */
  /**
   * Pindahkan token MF- yang tersimpan di provider lain (mis. RunningHub) ke
   * provider MarkasTools — di sana token itu didaftarkan sebagai akun
   * "Markasflow" lalu dipakai otomatis untuk Motion Control.
   */
  const moveMfToMarkastools = useCallback(() => {
    const mf = savedKeys.filter(k => MF_TOKEN_RE.test(k.trim()))
    if (mf.length === 0) return
    mf.forEach((t, i) => addKey('markastools', t, `Markasflow #${i + 1}`))
    const store = useProviderManager.getState()
    for (const t of mf) {
      const row = (store.keys.runninghub || []).find(k => k.key === t)
      if (row) store.removeKey('runninghub', row.id)
      setStatusMap(prev => {
        const next = { ...prev }
        delete next[t]
        return next
      })
    }
    setMtBulkText(mf.join('\n'))
    setSummaryPayload({
      title: `${mf.length} token MF- dipindahkan ke MarkasTools`,
      rows: [
        { label: 'Token dipindah', value: mf.length },
        { label: 'Tujuan', value: 'akun "Markasflow" di MarkasTools' },
      ],
      footer: 'Langkah berikutnya: buka tab MarkasTools → simpan cookie session (ai.markastools.id) → klik “＋ Tambah semua token MF-”.',
    })
  }, [savedKeys, addKey, setStatusMap])

  const handleClaimAllGifts = useCallback(async () => {    if (claimingAll) return
    const targets = savedKeys.filter(isRhJwtKey)
    if (targets.length === 0) {
      addToast('Tidak ada access token RunningHub (JWT) untuk diklaim.', 'warning')
      return
    }

    setClaimingAll(true)
    setProgress({ show: true, pct: 0, text: `Klaim hadiah 0/${targets.length}` })

    const before = new Map<string, number | null>()
    for (const key of targets) before.set(key, statusMap[key]?.wallet?.pointsBalance ?? null)

    let okCount = 0
    let alreadyCount = 0
    let failCount = 0
    let gained = 0
    const failures: string[] = []

    for (let i = 0; i < targets.length; i++) {
      const key = targets[i]
      try {
        const res = await claimRunningHubDailyGift(key)
        if (res.ok) {
          okCount++
          const now = res.tokenWallet?.pointsBalance
          const prev = before.get(key)
          if (typeof now === 'number' && typeof prev === 'number') gained += now - prev
        } else if (res.alreadyClaimed) {
          // Sudah diambil hari ini (mis. lewat cron server) bukan kegagalan.
          alreadyCount++
        } else {
          failCount++
          if (failures.length < 4) failures.push(`${maskKey(key)}: ${res.error || 'gagal diklaim'}`)
        }

        const result = await handleCheckKey(key)
        setStatusMap(prev => ({ ...prev, [key]: result }))
        const keyObj = (keys[selectedProvider as ProviderId] || []).find(k => k.key === key)
        if (keyObj) {
          const keep = (result.state === 'active' || result.state === 'empty') && !!result.detail
          setKeyCreditDetail(selectedProvider as ProviderId, keyObj.id, keep ? result.detail || null : null, result.wallet ?? null)
        }
      } catch (err: any) {
        failCount++
        if (failures.length < 4) failures.push(`${maskKey(key)}: ${err?.message || 'error'}`)
      }

      setProgress({
        show: true,
        pct: Math.round(((i + 1) / targets.length) * 100),
        text: `Klaim hadiah ${i + 1}/${targets.length}`,
      })
      // RunningHub memblokir request bertubi-tubi — beri jeda antar akun.
      if (i < targets.length - 1) await new Promise(r => setTimeout(r, 2000))
    }

    setClaimingAll(false)
    setProgress({ show: false, pct: 0, text: '' })

    const gainedText = gained > 0 ? ` (+${Math.round(gained * 100) / 100} poin)` : ''
    const alreadyText = alreadyCount > 0 ? `, ${alreadyCount} sudah diklaim` : ''
    addToast(
      `Klaim hadiah harian: ${okCount} berhasil${gainedText}${alreadyText}, ${failCount} gagal.`,
      okCount > 0 || alreadyCount > 0 ? 'success' : 'warning',
    )
    if (failures.length > 0) {
      console.warn('[runninghub] sebagian klaim hadiah gagal:', failures)
    }
  }, [claimingAll, savedKeys, statusMap, addToast, handleCheckKey, keys, selectedProvider, setKeyCreditDetail])

  /**
   * Simpan/matikan klaim harian otomatis. Token JWT lokal dikirim ke server
   * hanya saat pengguna menekan tombol ini; "Matikan" menghapus semuanya.
   */
  const syncRhAutoClaim = useCallback(async (enabled: boolean) => {
    if (rhAutoClaimBusy) return
    if (enabled && localJwtKeys.length === 0) {
      addToast('Tidak ada access token RunningHub (JWT) untuk didaftarkan.', 'warning')
      return
    }
    setRhAutoClaimBusy(true)
    try {
      const status = await saveRunningHubAutoClaim(localJwtKeys, enabled)
      setRhAutoClaim(status)
      setRhAutoClaimError(null)
      addToast(
        enabled
          ? `Klaim otomatis aktif untuk ${status.tokens.length} token — jalan tiap hari tanpa app terbuka.`
          : 'Klaim otomatis dimatikan — token di server dihapus.',
        enabled ? 'success' : 'info',
      )
    } catch (err: any) {
      const msg = err?.message || 'Gagal menyimpan pengaturan klaim otomatis'
      setRhAutoClaimError(msg)
      addToast(msg, 'error')
    } finally {
      setRhAutoClaimBusy(false)
    }
  }, [rhAutoClaimBusy, localJwtKeys, addToast])

  /** Klaim semua token di server sekarang, lalu pantau sampai selesai. */
  const runRhAutoClaim = useCallback(async () => {
    if (rhAutoClaimBusy) return
    setRhAutoClaimBusy(true)
    try {
      let status = await runRunningHubAutoClaimNow()
      setRhAutoClaim(status)
      // Scheduler memproses berurutan (±2 detik/token). Daftar 150–1000 token
      // bisa makan puluhan menit, jadi batas poll dihitung dari jumlah token,
      // bukan angka tetap yang membuat pantauan berhenti di tengah jalan.
      const maxPolls = Math.ceil(((status.summary?.total || 0) * 2.5 + 180) / 2)
      for (let i = 0; i < maxPolls && status.running; i++) {
        await sleepRhAutoClaim(2000)
        status = await fetchRunningHubAutoClaim()
        setRhAutoClaim(status)
      }
      const s = status.summary
      const rejectedText = s.rejected > 0 ? ` · ${s.rejected} token ditolak` : ''
      addToast(
        `Klaim otomatis: ${s.claimedToday}/${s.total} akun sudah diklaim hari ini${rejectedText}.`,
        s.rejected > 0 ? 'warning' : 'success',
      )
    } catch (err: any) {
      const msg = err?.message || 'Gagal menjalankan klaim otomatis'
      setRhAutoClaimError(msg)
      addToast(msg, 'error')
    } finally {
      setRhAutoClaimBusy(false)
    }
  }, [rhAutoClaimBusy, addToast])

  const handleCheckAll = useCallback(async () => {
    // Clipper server-managed: tidak ada key di Kelola Token, jadi cek langsung
    // kunci server + saldo/unlimited wallet tanpa bergantung pada savedKeys.
    if (selectedProvider === 'clipper') {
      if (!token) {
        addToast('Login dulu untuk cek saldo Clipper.', 'warning')
        return
      }
      setChecking(true)
      try {
        const hasil = await handleCheckKey('')
        setStatusMap({ clipper: hasil })
        setSummaryPayload({
          title: 'Ringkasan Cek Clipper',
          rows: [
            { label: 'Status', value: hasil.state, tone: hasil.state === 'active' ? 'ok' : hasil.state === 'empty' ? 'warn' : 'bad' },
            { label: 'Keterangan', value: hasil.detail },
          ],
          footer: 'Clipper memakai kunci server milik server — diatur di Settings → Kunci Server Clipper. Saldo & Unlimited Harian dibaca dari wallet Clipper Anda; analisis link gratis, render Rp1.500/klip atau gratis saat Unlimited aktif.',
          link: { href: '/topup/clipper', label: 'Top Up / Unlimited Clipper' },
        })
        addToast(hasil.detail, hasil.state === 'active' ? 'success' : hasil.state === 'empty' ? 'warning' : 'error')
      } catch (err: any) {
        addToast(err?.message || 'Gagal cek saldo Clipper', 'error')
      } finally {
        setChecking(false)
      }
      return
    }
    if (savedKeys.length === 0) return
    setChecking(true)
    const newStatusMap: typeof statusMap = {}
    const providerKeys = keys[selectedProvider as ProviderId] || []
    // ARKX Nxbot /credit & /credits menggantung kalau ditembak paralel (log
    // nexabot-local: 5 probe sekaligus semuanya timeout 3×30s). Fan-out-nya
    // dikecilkan supaya tiap probe sempat dapat jawaban dari upstream.
    const concurrency = selectedProvider === 'nexabot' ? 2 : 5

    // Mark all as checking first
    for (const key of savedKeys) {
      newStatusMap[key] = { state: 'checking' }
    }
    setStatusMap({ ...newStatusMap })

    // Run checks in parallel batches
    let completed = 0
    let weavyGlobalError: string | null = null
    for (let i = 0; i < savedKeys.length; i += concurrency) {
      // Weavy: kalau relay/ekstensi gagal, semua token pasti gagal lewat jalur
      // yang sama — hentikan sisa pengecekan supaya tidak menunggu berurutan.
      if (selectedProvider === 'weavy' && weavyGlobalError) {
        for (let j = i; j < savedKeys.length; j++) {
          newStatusMap[savedKeys[j]] = { state: 'failed', detail: weavyGlobalError }
        }
        completed = savedKeys.length
        setStatusMap({ ...newStatusMap })
        break
      }
      const batch = savedKeys.slice(i, i + concurrency)
      const results = await Promise.allSettled(
        batch.map(async (key) => {
          const result = await handleCheckKey(key)
          return { key, result }
        })
      )
      if (selectedProvider === 'weavy' && !weavyGlobalError) {
        const fatal = results.find(
          (r) => r.status === 'fulfilled' && r.value.result.state === 'failed'
            && /relay|ekstensi|extension|timeout|cloudflare|challenge|tidak merespons/i.test(r.value.result.detail || '')
        )
        if (fatal && fatal.status === 'fulfilled') weavyGlobalError = fatal.value.result.detail || 'Relay Weavy gagal'
      }
      for (const r of results) {
        if (r.status === 'fulfilled') {
          newStatusMap[r.value.key] = r.value.result
          // Persist balance/status to provider store
          const keyObj = providerKeys.find(k => k.key === r.value.key)
          if (keyObj) {
            const res = r.value.result
            const newStatus = res.state === 'active' ? 'active'
              : res.state === 'empty' ? 'empty'
              : res.state === 'invalid' ? 'invalid'
              : res.state === 'limited' ? 'rate-limited'
              : 'unknown'
            updateKeyStatus(selectedProvider as ProviderId, keyObj.id, newStatus as any, res.balance ?? undefined, res.email)
            // RunningHub: simpan ringkasan kredit/poin ke record key supaya
            // tetap terlihat setelah reload tanpa harus cek ulang. Hasil gagal
            // menghapus snapshot lama agar tidak menampilkan angka usang.
            if (selectedProvider === 'runninghub') {
              const keep = (res.state === 'active' || res.state === 'empty') && !!res.detail
              setKeyCreditDetail(selectedProvider as ProviderId, keyObj.id, keep ? (res.detail || null) : null, res.wallet ?? null)
            }
          }
        }
        completed++
      }
      setStatusMap({ ...newStatusMap })
      setProgress({
        show: true,
        pct: Math.round((completed / savedKeys.length) * 100),
        text: `Cek ${completed}/${savedKeys.length}`,
      })
    }

    const activeCount = Object.values(newStatusMap).filter(s => s.state === 'active').length
    const limitedCount = Object.values(newStatusMap).filter(s => s.state === 'limited').length
    const invalidCount = Object.values(newStatusMap).filter(s => s.state === 'invalid' || s.state === 'failed').length

    setProgress({ show: false, pct: 0, text: '' })
    setChecking(false)

    // Auto-sync credits to database for Credit Management page. Endpoint-nya
    // admin-only, jadi penyaringan ada di helper-nya: user biasa dulu
    // memanggilnya dan selalu dapat 403 (tampil sebagai [credits-sync] error).
    // Read balance from providerManager store (updated by updateKeyStatus).
    // credits null = saldo belum diketahui (cek timeout/504); endpoint sync
    // melewati entri non-number, jadi kredit lama di Credit Management tidak
    // ditimpa 0 hanya karena upstream menggantung.
    try {
      const freshKeys = useProviderManager.getState().keys[selectedProvider as ProviderId] || []
      syncCreditsToDbAsAdmin(
        selectedProvider as ProviderId,
        freshKeys.map((k) => ({ credits: k.balance ?? null })),
      )
    } catch (err) {
      console.error('[credits-sync] exception:', err)
    }

    // RunningHub tidak mengekspos koin RH sebagai angka `balance` lewat access
    // token, jadi ringkasan "Cek Limit & Status" harus membaca wallet
    // (kredit video/image + poin harian) agar tidak tampil kosong.
    const rows: Array<{ label: string; value: string | number; tone?: string }> = [
      { label: 'Total key dicek', value: savedKeys.length },
      { label: 'Aktif', value: activeCount, tone: 'ok' },
      { label: 'Rate-limited', value: limitedCount, tone: limitedCount ? 'warn' : 'muted' },
      { label: 'Invalid / ditolak', value: invalidCount, tone: invalidCount ? 'bad' : 'muted' },
    ]
    let footer: string | undefined
    let wmFree = 0, wmBlocked = 0, wmUnknown = 0
    if (selectedProvider === 'runninghub') {
      let videoRem = 0, videoTotal = 0, imageRem = 0, imageTotal = 0
      let points = 0, pointsKnown = false, coins = 0, coinsKnown = false
      let balancePoints = 0, balancePointsKnown = false
      let walletsRead = 0
      let serverWalletCounted = false
      let walletSource: 'user' | 'server' | null = null
      for (const res of Object.values(newStatusMap)) {
        if (typeof res.balance === 'number') { coins += res.balance; coinsKnown = true }
        const wallet = res.wallet
        if (!wallet) continue
        walletsRead += 1
        // Token server yang sama dipakai untuk semua key yang dialihkan —
        // jangan dijumlah berulang.
        if (res.walletSource === 'server') {
          if (serverWalletCounted) continue
          serverWalletCounted = true
        }
        walletSource = res.walletSource || walletSource
        if (wallet.freeVideo) { videoRem += wallet.freeVideo.remaining; videoTotal += wallet.freeVideo.total }
        if (wallet.freeImage) { imageRem += wallet.freeImage.remaining; imageTotal += wallet.freeImage.total }
        if (wallet.points !== null) { points += wallet.points; pointsKnown = true }
        if (typeof wallet.pointsBalance === 'number') { balancePoints += wallet.pointsBalance; balancePointsKnown = true }
        if (wallet.watermarkFree === true) wmFree += 1
        else if (wallet.watermarkFree === false) wmBlocked += 1
        else wmUnknown += 1
      }
      const fmtBalance = (n: number) => String(Math.round(n * 100) / 100)
      rows.push(
        { label: 'Kredit video', value: videoTotal ? `${videoRem}/${videoTotal}` : '—', tone: videoRem > 0 ? 'ok' : 'muted' },
        { label: 'Kredit image', value: imageTotal ? `${imageRem}/${imageTotal}` : '—', tone: imageRem > 0 ? 'ok' : 'muted' },
        // Saldo utama akun = poin (billing baru). Koin RH lama tidak dipakai lagi.
        { label: 'Saldo poin', value: balancePointsKnown ? fmtBalance(balancePoints) : '—', tone: balancePointsKnown && balancePoints > 0 ? 'ok' : 'muted' },
        { label: 'Poin harian', value: pointsKnown ? points : walletsRead > 0 ? 'belum diklaim' : '—', tone: pointsKnown ? undefined : 'muted' },
      )
      // Saldo koin hanya relevan untuk API key lawas (remainCoins), bukan token.
      if (coinsKnown) {
        rows.push({ label: 'Saldo API key (koin)', value: coins, tone: coins > 0 ? 'ok' : 'muted' })
      }
      // Watermark hasil: RunningHub hanya memberi hasil bersih ke akun berbayar.
      if (wmFree + wmBlocked > 0) {
        const wmValue = wmBlocked > 0
          ? `${wmBlocked} akun bertimestamp`
          : `${wmFree} akun tanpa watermark`
        rows.push({
          label: 'Watermark hasil',
          value: wmValue,
          tone: wmBlocked > 0 ? 'warn' : 'ok',
        })
      }
      footer = walletSource === 'server'
        ? 'Kredit dibaca dari token server yang dipakai generate. Generate memotong saldo poin akun — kredit gratis hanya untuk model playground RunningHub.'
        : 'Generate memotong saldo poin akun. Kredit gratis hanya untuk model playground RunningHub; workflow custom (Motion Control, Song Cover, dll.) tetap memotong saldo akun.'
      if (wmBlocked > 0) {
        footer += ' ⚠ Akun tier gratis diberi watermark "RunningHub" di hasil generate — hak hasil tanpa watermark hanya ada di paket/member RunningHub.'
      }
    }

    setSummaryPayload({
      title: `Ringkasan Cek ${currentConfig?.label || selectedProvider}`,
      rows,
      footer,
      link: wmBlocked > 0
        ? { href: 'https://www.runninghub.ai/vip-rights', label: 'Buka paket RunningHub — hasil tanpa watermark' }
        : undefined,
    })
  }, [savedKeys, selectedProvider, handleCheckKey, currentConfig, keys, updateKeyStatus, setKeyCreditDetail, token, addToast])

  const topup = topupCta(selectedProvider)

  return (
    <PageContent>
      <PageHeader
        eyebrow="Manage"
        title="Token / API"
        highlight="Manager"
        desc="Pusat kelola semua API key & token. Tersimpan terenkripsi di akun kamu — auto sync di semua perangkat."
      />

      <ProviderStatusBar selectedProvider={selectedProvider} onSelect={setSelectedProvider} />
      <TokenSyncHistory />

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="w-full lg:w-[calc(66.666%-0.5rem)] relative">
          <button
            type="button"
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className="group relative w-full overflow-hidden rounded-xl p-[2px] text-left"
            aria-haspopup="listbox"
            aria-expanded={dropdownOpen}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 h-[260%] w-[160%] -translate-x-1/2 -translate-y-1/2 animate-[spin_5s_linear_infinite] opacity-90"
              style={{
                background: `conic-gradient(from 0deg, transparent 0deg, transparent 200deg, #00a8ff 280deg, #00d4ff 315deg, #00a8ff 340deg, transparent 360deg)`,
              }}
            />
            <span
              className="relative flex min-h-[84px] items-center justify-between gap-3 rounded-[10px] bg-[#0a0a0a] px-5 py-4 border border-[#2a2a2a]"
              style={{ boxShadow: 'inset 0 0 40px rgba(0, 168, 255, 0.15)' }}
            >
              <span className="min-w-0">
                <span
                  className="block truncate font-display text-2xl md:text-3xl font-black tracking-wide brand-text"
                >
                  {currentConfig?.label || selectedProvider}
                </span>
              </span>
              <ChevronDown className={`h-5 w-5 shrink-0 text-[#a0a0a0] transition-transform ${dropdownOpen ? 'rotate-180' : ''}`} />
            </span>
          </button>

          {dropdownOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setDropdownOpen(false)} aria-hidden="true" />
              <ul
                role="listbox"
                className="absolute left-0 right-0 top-full mt-2 z-40 grid grid-cols-1 md:grid-cols-2 gap-2 rounded-2xl border border-[#2a2a2a] bg-[#0a0a0a] p-2 shadow-2xl max-h-[60vh] overflow-y-auto"
                style={{ boxShadow: '0 0 30px rgba(0, 168, 255, 0.1)' }}
              >
                {VISIBLE_PROVIDER_LIST.map(p => {
                  const isActive = p.key === selectedProvider
                  const color = PROVIDER_COLORS[p.key]
                  const providerMap: Record<string, ProviderId> = {
                    brain: 'gemini',
                                  wavespeed: 'wavespeed',
                    roboneo: 'roboneo',
                    runninghub: 'runninghub',
                    framia: 'framia',
                    leonardo: 'leonardo',
                    createpulse: 'createpulse',
                    galleri5: 'galleri5',
                    oneover: 'oneover',
                    genspark: 'genspark',
                    riverside: 'riverside',
                    nexabot: 'nexabot',
                    seavi: 'seavi',
                    freebeat: 'freebeat',
                    posbot: 'posbot',
                    omni: 'omni',
                    clipper: 'clipper',
                    dirghi: 'dirghi',
                    universeai: 'universeai',
                    weavy: 'weavy',
                  }
                  const providerId = providerMap[p.key]
                  const isMaint = providerId ? isProviderMaintenance(providerId) : false
                  return (
                    <li key={p.key}>
                      <button
                        type="button"
                        onClick={() => { setSelectedProvider(p.key); setDropdownOpen(false) }}
                        className="w-full text-left rounded-xl border px-4 py-3 transition hover:bg-[#1a1a1a]"
                        style={{
                          borderColor: isActive ? '#00a8ff' : isMaint ? '#f97316' : '#2a2a2a',
                          boxShadow: isActive ? '0 0 18px rgba(0, 168, 255, 0.3)' : isMaint ? '0 0 12px rgba(0, 168, 255, 0.2)' : 'inset 0 0 0 1px rgba(0, 168, 255, 0.05)',
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ 
                              background: isMaint ? '#f97316' : isActive ? '#00a8ff' : color,
                              boxShadow: isMaint ? '0 0 10px rgba(0, 168, 255, 0.5)' : isActive ? '0 0 10px rgba(0, 168, 255, 0.5)' : `0 0 6px ${color}66`
                            }}
                          />
                          <span className="text-sm font-semibold text-[#f5f5f5]">{p.label}</span>
                          {isMaint && (
                            <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">
                              <Wrench className="h-2.5 w-2.5" />
                              MAINTENANCE
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2 w-full md:w-auto justify-end">
          <button
            onClick={() => navigate(topup.route)}
            className="relative inline-flex items-center gap-1.5 rounded-full border border-[#00a8ff]/50 bg-gradient-to-r from-[#00a8ff]/20 via-[#00a8ff]/10 to-[#00a8ff]/20 px-3.5 py-2 text-xs md:text-sm font-semibold md:font-bold md:px-5 md:py-2.5 text-[#00d4ff] shadow-[0_0_14px_rgba(0,168,255,0.35)] md:shadow-[0_0_20px_rgba(0,168,255,0.55)] hover:shadow-[0_0_28px_rgba(0,168,255,0.75)] hover:scale-[1.02] transition-all"
            title={topup.label}
          >
            <Wallet className="h-3.5 w-3.5 md:h-4 md:w-4" />
            {topup.label}
          </button>
          <button
            onClick={() => setViewHidden(!viewHidden)}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/50 px-3 py-1.5 text-xs font-medium hover:bg-sidebar-accent/40"
            title={viewHidden ? 'Tampilkan daftar key' : 'Sembunyikan daftar key'}
          >
            {viewHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {viewHidden ? 'View' : 'Hide'}
          </button>
        </div>
      </div>

      {/* Maintenance Banner */}
      {isCurrentMaintenance && (
        <div className="mb-4 p-4 rounded-xl border border-orange-500/50 bg-orange-500/10">
          <div className="flex items-start gap-3">
            <div className="h-8 w-8 rounded-lg bg-orange-500/20 flex items-center justify-center shrink-0">
              <Wrench className="h-4 w-4 text-orange-400" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-orange-300">
                {currentConfig?.label || selectedProvider} sedang dalam Maintenance
              </div>
              {currentMaintenanceMessage ? (
                <div className="text-xs text-orange-200/70 mt-1 leading-relaxed">
                  {currentMaintenanceMessage}
                </div>
              ) : (
                <div className="text-xs text-orange-200/70 mt-1">
                  Provider ini sedang dalam pemeliharaan. Beberapa fitur mungkin tidak tersedia sementara.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 flex flex-col gap-4">
          {viewHidden ? (
            <div className="neumorph p-6 flex flex-col items-center text-center gap-3">
              <div className="text-[12px] font-mono uppercase tracking-widest text-[#a0a0a0]">
                {currentConfig?.label || selectedProvider}
              </div>
              <div className="font-display text-3xl brand-text">{savedKeys.length}</div>
              <div className="text-xs text-[#a0a0a0]">key tersimpan (tersembunyi). Klik View untuk kelola / tambah key.</div>
              <button
                onClick={() => setViewHidden(false)}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-[#0a0a0a] brand-gradient"
              >
                <Eye className="h-3.5 w-3.5" />
                View {savedKeys.length > 0 ? `(${savedKeys.length})` : ''}
              </button>
            </div>
          ) : (
            <div className="neumorph p-4 space-y-3">
              {memberServerKey ? (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2">
                  <div className="text-sm font-semibold text-emerald-300 flex items-center gap-2">
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-base leading-none text-amber-400"
                      aria-hidden="true"
                    >
                      {providerIcon}
                    </span>
                    <span className="min-w-0 truncate">Tidak perlu API key / token {memberServerKey.label}</span>
                    {selectedProvider === 'clipper' ? (
                      clipperKeyMissing ? (
                        <Badge variant="warning" className="ml-auto shrink-0">Belum Aktif</Badge>
                      ) : (
                        <Badge variant="success" className="ml-auto shrink-0">Server-Managed</Badge>
                      )
                    ) : (
                      <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-400">
                        Server-Managed
                      </span>
                    )}
                  </div>
                  {memberNexabot ? (
                    <p className="text-xs text-[#a0a0a0] leading-relaxed">
                      Generate memakai kunci ARKX Nxbot milik server. Setelah top up saldo atau membeli
                      Paket Unlimited, Anda langsung bisa generate — biaya{' '}
                      Rp {NEXABOT_PRICE_FALLBACK.toLocaleString('id-ID')}/generate dipotong dari
                      saldo ARKX Nxbot, dan gratis selama Paket Unlimited aktif.
                    </p>
                  ) : (
                    <p className="text-xs text-[#a0a0a0] leading-relaxed">
                      Generate memakai kunci {memberServerKey.label} milik server. Cukup top up saldo,
                      lalu langsung generate. {memberServerKey.cost}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => navigate(memberServerKey.route)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition"
                    >
                      <Wallet className="h-3.5 w-3.5" /> Top Up {memberServerKey.label}
                    </button>
                    {memberServerKey.toolRoute && (
                      <button
                        onClick={() => navigate(memberServerKey.toolRoute!)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#00a8ff]/40 bg-[#00a8ff]/10 px-3 py-1.5 text-xs font-semibold text-[#00d4ff] hover:bg-[#00a8ff]/20 transition"
                      >
                        {memberServerKey.toolLabel || 'Buka Tool'} <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
              <Textarea
                rows={6}
                value={bulkMode ? bulkText : inputValue}
                onChange={e => bulkMode ? setBulkText(e.target.value) : setInputValue(e.target.value)}
                placeholder={bulkMode
                  ? `token 1\ntoken 2\ntoken 3`
                  : `${TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE]?.prefix || 'API key...'}`
                }
                className="font-mono text-xs bg-[#0a0a0a] border-[#2a2a2a] text-[#f5f5f5] placeholder-[#666666] focus:border-[#00a8ff] focus:ring-[#00a8ff]/30"
              />
                </>
              )}
              <div className="flex flex-wrap gap-2">
                {!memberServerKey && (
                  <>
                <Button onClick={bulkMode ? handleBulkUpload : handleAddKey} disabled={bulkMode ? !bulkText.trim() : !inputValue.trim()} className="brand-gradient text-[#0a0a0a] hover:opacity-90">
                  <Plus className="h-3.5 w-3.5" /> Tambah
                </Button>
                <Button variant="outline" onClick={() => setBulkMode(!bulkMode)} className="border-[#2a2a2a] bg-[#1a1a1a] text-[#f5f5f5] hover:bg-[#2a2a2a] hover:border-[#00a8ff]/50">
                  <Upload className="h-3.5 w-3.5" /> {bulkMode ? 'Single' : 'Bulk'}
                </Button>
                  </>
                )}
                <Button variant="outline" onClick={handleCheckAll} disabled={checking || (savedKeys.length === 0 && selectedProvider !== 'clipper')} className="border-[#2a2a2a] bg-[#1a1a1a] text-[#f5f5f5] hover:bg-[#2a2a2a] hover:border-[#00a8ff]/50">
                  {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  Cek Limit & Status
                </Button>
                {selectedProvider === 'runninghub' && (
                  <Button
                    variant="outline"
                    onClick={handleClaimAllGifts}
                    disabled={claimingAll || savedKeys.filter(isRhJwtKey).length === 0}
                    title="Klaim hadiah harian (30 poin) untuk semua access token RunningHub"
                    className="border-[#ffd76a]/40 bg-[#ffd76a]/10 text-[#ffd76a] hover:bg-[#ffd76a]/20 hover:border-[#ffd76a]/70"
                  >
                    {claimingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Gift className="h-3.5 w-3.5" />}
                    Klaim Hadiah Harian (Semua)
                  </Button>
                )}
                <Button variant="destructive" onClick={handleDeleteAll} disabled={savedKeys.length === 0}>
                  <Trash2 className="h-3.5 w-3.5" /> Hapus Semua
                </Button>
                {selectedProvider === 'oneover' && (
                  <Button
                    variant="outline"
                    onClick={async () => {
                      const { getOneOverBookmarklet } = await import('@/lib/oneover')
                      const snippet = getOneOverBookmarklet()
                      await navigator.clipboard.writeText(snippet)
                      alert('📋 Script copied!\n\n1. Buka oneover.com (login dulu)\n2. Buka DevTools Console (F12 → Console)\n3. Paste script & Enter\n4. Token otomatis copy → paste di sini')
                    }}
                    className="border-violet-500/50 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20 hover:border-violet-500/70"
                  >
                    <Key className="h-3.5 w-3.5" /> Grab Token dari oneover.com
                  </Button>
                )}
                {selectedProvider === 'framia' && (
                  <Button
                    variant="outline"
                    onClick={async () => {
                      const { getFramiaBookmarklet } = await import('@/lib/framia')
                      const snippet = getFramiaBookmarklet()
                      await navigator.clipboard.writeText(snippet)
                      alert('📋 Script copied!\n\n1. Buka framia.converge.ai (login dulu)\n2. Buka DevTools Console (F12 → Console)\n3. Paste script & Enter\n4. Access token otomatis copy → paste di sini\n\n⚠️ Penting: Token harus dari Authorization header (eyJhbGci...), bukan id_token (eyJjdHki...)')
                    }}
                    className="border-orange-500/50 bg-orange-500/10 text-orange-300 hover:bg-orange-500/20 hover:border-orange-500/70"
                  >
                    <Key className="h-3.5 w-3.5" /> Grab Token dari framia.converge.ai
                  </Button>
                )}
                {selectedProvider === 'riverside' && (
                  <Button
                    variant="outline"
                    onClick={async () => {
                      const { getRiversideBookmarklet, detectRiversideTokenFormat } = await import('@/lib/riverside')
                      const snippet = getRiversideBookmarklet()
                      await navigator.clipboard.writeText(snippet)
                      const first = keys.riverside?.[0]?.key
                      const fmt = first ? detectRiversideTokenFormat(first) : null
                      const fmtNote = fmt === 'jwt' ? ' (JWT — akan expired, ambil ulang ~1 jam)' : fmt === 'firebase-refresh' ? ' (Firebase refresh — tahan lama)' : fmt === 'opaque' ? ' (token panjang)' : ''
                      alert(`📋 Script copied!\n\n1. Buka riverside.com/dashboard (login dulu)\n2. Buka DevTools Console (F12 → Console)\n3. Paste script & Enter\n4. Token session otomatis copy → paste di sini\n\nToken tersimpan kamu: ${keys.riverside?.length || 0}${fmt ? ' · format: ' + fmt + fmtNote : ''}`)
                    }}
                    className="border-red-500/50 bg-red-500/10 text-red-300 hover:bg-red-500/20 hover:border-red-500/70"
                  >
                    <Key className="h-3.5 w-3.5" /> Grab Token dari riverside.com
                  </Button>
                )}
              </div>

              {selectedProvider === 'runninghub' && (
                <div className="neumorph p-3 space-y-2">
                  <label className="text-[12px] font-mono uppercase tracking-widest text-[#a0a0a0]">
                    Workflow ID (Opsional — default: Markasflow-V2 bawaan)
                  </label>
                  <Input
                    value={workflowId}
                    onChange={e => setWorkflowId(e.target.value)}
                    placeholder="Default: 2084995158336192513"
                    className="font-mono text-xs bg-[#0a0a0a] border-[#2a2a2a] text-[#f5f5f5] placeholder-[#666666] focus:border-[#00a8ff] focus:ring-[#00a8ff]/30"
                  />
                  <p className="text-[12px] text-[#666666]">
                    Kosongkan untuk pakai workflow bawaan. Isi hanya jika ingin pakai workflow custom dari RunningHub.
                  </p>
                </div>
              )}

              {selectedProvider === 'runninghub' && (() => {
                const rhUsage = getRhUsage()
                const rows = Object.entries(rhUsage).sort((a, b) => b[1].lastAt - a[1].lastAt)
                const totalRuns = rows.reduce((s, [, u]) => s + u.runs, 0)
                const totalCoins = rows.reduce((s, [, u]) => s + u.coins, 0)
                const totalSec = rows.reduce((s, [, u]) => s + u.taskSec, 0)
                return (
                  <div className="neumorph p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[12px] font-mono uppercase tracking-widest text-[#a0a0a0]">
                        🪙 Detail Penggunaan Koin RH per Model ({rows.length} model)
                      </label>
                      {rows.length > 0 && (
                        <button
                          onClick={() => { clearRhUsage(); setRhUsageTick(t => t + 1) }}
                          className="text-[11px] text-red-300/70 hover:text-red-300 shrink-0"
                        >
                          Reset statistik
                        </button>
                      )}
                    </div>
                    {rows.length === 0 ? (
                      <p className="text-[12px] text-[#666666]">
                        Belum ada data. Statistik koin (jumlah RH Coins aktual per model) muncul otomatis setelah ada task yang selesai — diambil dari `usage.consumeCoins` API RunningHub saat polling.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11px] font-mono">
                          <thead>
                            <tr className="text-[#666666] border-b border-[#2a2a2a]">
                              <th className="text-left py-1 pr-2">Model</th>
                              <th className="text-right py-1 px-2">Run</th>
                              <th className="text-right py-1 px-2">Koin RH</th>
                              <th className="text-right py-1 px-2">Ø Koin/Run</th>
                              <th className="text-right py-1 px-2">Waktu GPU</th>
                              <th className="text-right py-1 pl-2">Terakhir</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map(([model, u]) => (
                              <tr key={model} className="border-b border-[#1c1c1c] text-[#f5f5f5]/85">
                                <td className="py-1.5 pr-2 truncate max-w-[220px]" title={model}>{model}</td>
                                <td className="text-right px-2">{u.runs}</td>
                                <td className="text-right px-2 text-[#ffd76a]">{u.coins}</td>
                                <td className="text-right px-2">{u.runs ? (u.coins / u.runs).toFixed(1) : '-'}</td>
                                <td className="text-right px-2">{u.taskSec > 0 ? `${Math.round(u.taskSec)}s` : '-'}</td>
                                <td className="text-right pl-2 text-[#666666]">{new Date(u.lastAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })} {new Date(u.lastAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="text-[#a0a0a0] font-bold">
                              <td className="py-1.5 pr-2">TOTAL</td>
                              <td className="text-right px-2">{totalRuns}</td>
                              <td className="text-right px-2 text-[#ffd76a]">{totalCoins}</td>
                              <td className="text-right px-2">{totalRuns ? (totalCoins / totalRuns).toFixed(1) : '-'}</td>
                              <td className="text-right px-2">{totalSec > 0 ? `${Math.round(totalSec)}s` : '-'}</td>
                              <td />
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    )}
                    <p className="text-[11px] text-[#666666]">
                      Koin per run dihitung dari saldo aktual akun RunningHub (laporan `usage.consumeCoins` per task). Kalau angka 0, app tersebut memakai `consumeMoney` (jatah membership) bukan koin.
                    </p>
                  </div>
                )
              })()}

              {progress.show && (
                <div className="rounded-md border border-[#2a2a2a] bg-[#141414] p-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1a1a1a]">
                    <div className="h-full brand-gradient transition-all" style={{ width: `${progress.pct}%` }} />
                  </div>
                  <div className="mt-1 text-[12px] text-[#a0a0a0]">{progress.text}</div>
                </div>
              )}

              {savedKeys.length > 0 && (
                <div className="mt-1 space-y-1.5">
                  {selectedProvider === 'runninghub' && savedKeys.some(k => MF_TOKEN_RE.test(k.trim())) && (
                    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5">
                      <span className="text-[11.5px] text-amber-200">
                        {savedKeys.filter(k => MF_TOKEN_RE.test(k.trim())).length} token MF- tersimpan di provider ini. Token MF- bukan key RunningHub — pindahkan ke MarkasTools, lalu daftarkan jadi akun “Markasflow”.
                      </span>
                      <button
                        onClick={moveMfToMarkastools}
                        className="text-[11px] px-2 py-0.5 rounded border border-amber-400/40 text-amber-200 hover:bg-amber-400/20 transition"
                      >
                        → Pindah ke MarkasTools
                      </button>
                    </div>
                  )}
                  <div className="text-[12px] font-mono uppercase tracking-widest text-[#a0a0a0]">
                    Key tersimpan ({savedKeys.length})
                  </div>
                  {savedKeys.map((key, i) => {
                    const keyObj = keys[selectedProvider as ProviderId]?.[i]
                    const status = statusMap[key]
                    const state = status?.state || keyObj?.status || 'unknown'
                    const email = status?.email ?? keyObj?.email
                    const detail = status?.detail || keyObj?.creditDetail
                      || (email ? `${email}${keyObj?.balance != null ? ` · ${keyObj.balance} cr` : ''}` : null)
                    const creditTitle = keyObj?.creditCheckedAt
                      ? `Cek terakhir: ${new Date(keyObj.creditCheckedAt).toLocaleString('id-ID')}`
                      : undefined
                    const isActive = state === 'active'
                    const isEmpty = state === 'empty'
                    const dotColor = isEmpty ? 'bg-red-500' : isActive ? 'bg-green-500' : state === 'checking' ? 'bg-yellow-500 animate-pulse' : 'bg-gray-500'
                    return (
                      <div key={i} className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 ${isActive ? 'border-green-500/30 bg-green-500/5' : isEmpty ? 'border-red-500/20 bg-red-500/5' : 'border-[#2a2a2a] bg-[#141414]'}`}>
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                          <code className="text-[11px] font-mono text-[#f5f5f5]/85 truncate">{maskKey(key)}</code>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {detail && (
                            <span title={creditTitle ? `${detail} · ${creditTitle}` : detail} className="text-[12px] text-[#a0a0a0] truncate max-w-[220px]">{detail}</span>
                          )}
                          {!detail && (
                            <span className="text-[12px] text-[#a0a0a0] truncate max-w-[220px]">—</span>
                          )}
                          {selectedProvider === 'runninghub' && (
                            <>
                              {formatRhWalletBadges(status?.wallet).map((badge, bi) => (
                                <span
                                  key={bi}
                                  title={badge.startsWith('⚠') ? 'Akun tier gratis → hasil generate diberi watermark RunningHub' : badge}
                                  className={`rounded-full border px-1.5 py-0.5 text-[10.5px] whitespace-nowrap ${badge.startsWith('⚠') ? 'border-amber-500/40 text-amber-300' : 'border-[#2a2a2a] bg-[#1a1a1a] text-[#a0a0a0]'}`}
                                >
                                  {badge}
                                </span>
                              ))}
                              {isRhJwtKey(key) && (
                                <button
                                  onClick={() => handleClaimGift(key)}
                                  disabled={claimingKey === key}
                                  title="Klaim hadiah harian RunningHub (30 poin)"
                                  className="inline-flex items-center gap-1 rounded-full border border-[#2a2a2a] bg-[#1a1a1a] px-1.5 py-0.5 text-[11px] text-[#a0a0a0] hover:text-[#ffd76a] hover:border-[#ffd76a]/50 transition disabled:opacity-50"
                                >
                                  {claimingKey === key
                                    ? <Loader2 className="h-3 w-3 animate-spin" />
                                    : <Gift className="h-3 w-3" />}
                                </button>
                              )}
                            </>
                          )}
                          <span className={`text-[12px] px-2 py-0.5 rounded-full border ${getStatusColor(state)}`}>
                            {getStatusLabel(state)}
                          </span>
                          <button
                            onClick={() => {
                              if (keyObj) removeKey(selectedProvider as ProviderId, keyObj.id)
                              setStatusMap(prev => {
                                const next = { ...prev }
                                delete next[key]
                                return next
                              })
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-[#2a2a2a] bg-[#1a1a1a] px-1.5 py-0.5 text-[12px] text-[#a0a0a0] hover:text-[#dc2626] hover:border-[#dc2626]/50 transition"
                            title="Hapus key ini"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="neumorph p-4 h-fit">
          <div className="text-[12px] font-mono uppercase tracking-widest text-[#a0a0a0]">Info</div>
          <div className="mt-1 font-display text-base text-[#f5f5f5] brand-text">{currentConfig?.label}</div>
          <p className="mt-2 text-xs text-[#a0a0a0] leading-relaxed">{currentConfig?.desc}</p>

          <div className="mt-4 rounded-lg border border-[#2a2a2a] bg-[#141414] p-3 text-[11px] leading-relaxed text-[#a0a0a0]">
            🔒 Key dienkripsi (AES-GCM) di database akunmu & cache browser dipisahkan per akun. Otomatis tersinkron ketika kamu login di perangkat lain.
          </div>

          {(() => {
            const providerKeys = keys[selectedProvider as ProviderId] || []
            const totalBalance = providerKeys.reduce((sum, k) => sum + (k.balance ?? 0), 0)
            const activeCount = providerKeys.filter(k => k.status === 'active').length
            const isRunningHub = selectedProvider === 'runninghub'
            if (providerKeys.length === 0) return null

            if (isRunningHub) {
              // Koin RH tidak diekspos access token — yang bisa dibaca hanya
              // kredit gratis (video/image) + poin harian. Pakai snapshot live
              // dari chip status, atau snapshot per-key dari cek manual.
              let wallet: RHTokenWallet | null = rhCredit?.wallet ?? null
              let source = rhCredit?.source ?? null
              let at = rhCredit?.at ?? null
              if (!wallet) {
                const keyWithWallet = providerKeys.find(k => !!k.creditWallet)
                if (keyWithWallet) {
                  wallet = keyWithWallet.creditWallet ?? null
                  source = 'user'
                  at = keyWithWallet.creditCheckedAt ?? null
                }
              }
              const video = wallet?.freeVideo ?? null
              const image = wallet?.freeImage ?? null
              const points = wallet?.points ?? null
              // Saldo poin adalah angka yang dipotong saat generate — baris ini
              // dulu tidak ada di Pool Summary, jadi akun dengan poin 0/145
              // terlihat "saldo kosong" walau angkanya sudah terbaca.
              const pointsBalance = typeof wallet?.pointsBalance === 'number' ? wallet.pointsBalance : null
              const walletCoins = typeof wallet?.coins === 'number' ? wallet.coins : null
              const freeLeft = (video?.remaining ?? 0) + (image?.remaining ?? 0)
              const coinsKnown = walletCoins !== null || providerKeys.some(k => typeof k.balance === 'number')
              const fmtPts = (n: number) => String(Math.round(n * 100) / 100)
              return (
                <div className="mt-3 rounded-lg border border-[#00a8ff]/30 bg-[#00a8ff]/5 p-3">
                  <div className="text-[12px] font-mono uppercase tracking-widest text-[#00a8ff]/80">Pool Summary</div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-display text-2xl font-black brand-text">
                      {wallet ? freeLeft.toLocaleString() : '—'}
                    </span>
                    <span className="text-[11px] text-[#a0a0a0]">kredit gratis tersisa</span>
                  </div>
                  <div className="mt-2 space-y-1 text-[11px] text-[#a0a0a0]">
                    <div className="flex items-center justify-between gap-2">
                      <span>Kredit video</span>
                      <span className="font-mono text-[#f5f5f5]/85">{video ? `${video.remaining}/${video.total}` : '—'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Kredit image</span>
                      <span className="font-mono text-[#f5f5f5]/85">{image ? `${image.remaining}/${image.total}` : '—'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Saldo poin</span>
                      <span className="font-mono text-[#f5f5f5]/85">{pointsBalance !== null ? fmtPts(pointsBalance) : '—'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Poin harian</span>
                      <span className="font-mono text-[#f5f5f5]/85">{points !== null ? points : wallet ? 'belum diklaim' : '—'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Koin RH</span>
                      <span className="font-mono text-[#f5f5f5]/85">{walletCoins !== null ? walletCoins.toLocaleString() : coinsKnown ? totalBalance.toLocaleString() : 'tidak diekspos token'}</span>
                    </div>
                  </div>
                  {wallet && points === null && (
                    <div className="mt-1 text-[10.5px] text-[#ffd76a]/80">
                      Poin harian belum diklaim — klik ikon hadiah di baris key untuk mengklaim poin harian RunningHub.
                    </div>
                  )}
                  <div className="mt-1.5 text-[10.5px] text-[#00a8ff]/80">
                    {wallet
                      ? `${source === 'server' ? 'Dibaca dari token server (dipakai generate)' : 'Dibaca dari access token kamu'}${at ? ` · ${new Date(at).toLocaleString('id-ID')}` : ''}`
                      : 'Klik “Cek Limit & Status” untuk membaca kredit access token.'}
                  </div>
                  <div className="mt-1 text-[11px] text-[#a0a0a0]">
                    {activeCount} active / {providerKeys.length} keys
                  </div>

                  <div className="mt-2 border-t border-[#00a8ff]/20 pt-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono uppercase tracking-widest text-[#00a8ff]/80">Klaim otomatis</span>
                      <span className={`text-[10.5px] font-mono ${rhAutoClaim?.enabled ? 'text-[#22c55e]' : 'text-[#a0a0a0]'}`}>
                        {rhAutoClaim?.enabled
                          ? rhAutoClaim.running ? 'berjalan…' : 'aktif · cron server'
                          : 'nonaktif'}
                      </span>
                    </div>
                    {rhAutoClaim?.enabled ? (
                      <div className="mt-1 space-y-0.5 text-[10.5px] text-[#a0a0a0]">
                        <div className="flex items-center justify-between gap-2">
                          <span>Diklaim hari ini ({rhAutoClaim.timezone})</span>
                          <span className="font-mono text-[#f5f5f5]/85">
                            {rhAutoClaim.summary.claimedToday}/{rhAutoClaim.summary.total}
                          </span>
                        </div>
                        {(() => {
                          const p = rhAutoClaim.progress
                          if (!p || (!p.running && p.processed === 0)) return null
                          const pct = p.total > 0 ? Math.min(100, Math.round((p.processed / p.total) * 100)) : 0
                          return (
                            <div className="mt-1.5 rounded-md border border-[#ffd76a]/30 bg-[#ffd76a]/5 p-2">
                              <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#f5f5f5]/85">
                                <span>{p.running ? 'Memproses klaim…' : 'Klaim terakhir selesai'}</span>
                                <span className="font-mono">{p.processed}/{p.total} token</span>
                              </div>
                              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#1a1a1a]">
                                <div className={`h-full transition-all ${p.running ? 'bg-[#ffd76a]' : 'bg-[#22c55e]'}`} style={{ width: `${pct}%` }} />
                              </div>
                              <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[10px] text-[#a0a0a0]">
                                <span className="text-[#22c55e]">klaim {p.claimed}</span>
                                <span>sudah {p.already}</span>
                                <span className={p.failed > 0 ? 'text-red-300' : ''}>gagal {p.failed}</span>
                                {p.skipped > 0 && <span>dilewati {p.skipped}</span>}
                                {p.running && (
                                  <span className="text-[#ffd76a]">
                                    sisa ± {p.etaMs >= 60000 ? `${Math.max(1, Math.ceil(p.etaMs / 60000))} mnt` : `${Math.max(1, Math.round(p.etaMs / 1000))} dtk`}
                                  </span>
                                )}
                              </div>
                            </div>
                          )
                        })()}
                        {rhAutoClaim.summary.rejected > 0 && (
                          <div className="text-[#ffd76a]/90">
                            {rhAutoClaim.summary.rejected} token ditolak — perbarui JWT di Providers lalu Sinkronkan.
                          </div>
                        )}
                        {rhAutoClaim.summary.lastAttemptAt && (
                          <div>Terakhir dicoba {new Date(rhAutoClaim.summary.lastAttemptAt).toLocaleString('id-ID')}</div>
                        )}
                        {localJwtKeys.length !== rhAutoClaim.tokens.length && (
                          <div className="text-[#ffd76a]/90">
                            Key JWT lokal {localJwtKeys.length} ≠ server {rhAutoClaim.tokens.length} — klik Sinkronkan.
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="mt-1 text-[10.5px] text-[#a0a0a0]">
                        Token JWT disalin ke server supaya hadiah harian diklaim tiap hari tanpa app terbuka.
                      </div>
                    )}
                    {rhAutoClaimError && (
                      <div className="mt-1 text-[10.5px] text-red-300/90">{rhAutoClaimError}</div>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => syncRhAutoClaim(true)}
                        disabled={rhAutoClaimBusy || localJwtKeys.length === 0}
                        className="rounded-full border border-[#00a8ff]/40 bg-[#00a8ff]/10 px-2 py-0.5 text-[10.5px] text-[#00a8ff] hover:bg-[#00a8ff]/20 transition disabled:opacity-50"
                      >
                        {rhAutoClaim?.enabled ? 'Sinkronkan' : `Aktifkan & sinkron (${localJwtKeys.length})`}
                      </button>
                      {rhAutoClaim?.enabled && (
                        <>
                          <button
                            type="button"
                            onClick={runRhAutoClaim}
                            disabled={rhAutoClaimBusy || rhAutoClaim.running}
                            className="rounded-full border border-[#ffd76a]/40 bg-[#ffd76a]/10 px-2 py-0.5 text-[10.5px] text-[#ffd76a] hover:bg-[#ffd76a]/20 transition disabled:opacity-50"
                          >
                            {rhAutoClaimBusy || rhAutoClaim.running ? 'Mengklaim…' : 'Klaim sekarang'}
                          </button>
                          <button
                            type="button"
                            onClick={() => syncRhAutoClaim(false)}
                            disabled={rhAutoClaimBusy}
                            className="rounded-full border border-[#2a2a2a] bg-[#1a1a1a] px-2 py-0.5 text-[10.5px] text-[#a0a0a0] hover:text-[#f5f5f5] transition disabled:opacity-50"
                          >
                            Matikan
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )
            }

            return (
              <div className="mt-3 rounded-lg border border-[#00a8ff]/30 bg-[#00a8ff]/5 p-3">
                <div className="text-[12px] font-mono uppercase tracking-widest text-[#00a8ff]/80">Pool Summary</div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-display text-2xl font-black brand-text">
                    {totalBalance.toLocaleString()}
                  </span>
                  <span className="text-[11px] text-[#a0a0a0]">credits total</span>
                </div>
                <div className="mt-1 text-[11px] text-[#a0a0a0]">
                  {activeCount} active / {providerKeys.length} keys
                </div>
              </div>
            )
          })()}

              {!memberServerKey && TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE] && (
            <div className="mt-4 rounded-lg border border-[#00a8ff]/30 bg-[#00a8ff]/5 p-3">
              <div className="text-[12px] font-mono uppercase tracking-widest text-[#00a8ff]/80">Cara Dapat Token</div>
              <a
                href={TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE].url}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-flex items-center gap-1.5 text-sm text-[#00d4ff] hover:underline font-medium break-all"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                {TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE].urlLabel}
              </a>
              {TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE].prefix && (
                <div className="mt-1 text-[12px] text-[#a0a0a0]">
                  Format key: <code className="text-[#f5f5f5]/85">{TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE].prefix}</code>
                </div>
              )}
              <ol className="mt-2.5 list-decimal pl-4 space-y-1.5 text-[11px] text-[#a0a0a0] leading-relaxed">
                {TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE].steps.map((step, i) => (
                  <li key={i}>
                    {step.text}
                    {step.link && (
                      <a href={step.link.url} target="_blank" rel="noreferrer" className="text-[#00d4ff] underline hover:text-[#00a8ff]/80">
                        {step.link.label}
                      </a>
                    )}
                    {step.code && (
                      <pre className="mt-1 rounded-md bg-[#050505] border border-[#2a2a2a] p-2 overflow-x-auto text-[11px] font-mono text-[#f5f5f5]/80 whitespace-pre-wrap break-all">
                        {step.code}
                      </pre>
                    )}
                  </li>
                ))}
              </ol>
              {TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE].tip && (
                <div className="mt-2.5 rounded-md bg-[#00a8ff]/10 border border-[#00a8ff]/30 p-2 text-[10.5px] text-[#00d4ff]/90 leading-relaxed">
                  💡 {TOKEN_GUIDE[selectedProvider as keyof typeof TOKEN_GUIDE].tip}
                </div>
              )}
              {/* Genspark Session Cookies Input */}
              {selectedProvider === 'genspark' && (
                <GensparkCookiesInput
                  providerKeys={keys['genspark'] || []}
                  setKeyCookies={setKeyCookies}
                />
              )}
              {/* ARKX Nxbot Session Cookies Input (mode Unlimited) */}
              {selectedProvider === 'nexabot' && !memberNexabot && (
                <NexabotSessionInput
                  providerKeys={keys['nexabot'] || []}
                  addKey={addKey}
                  setKeyCookies={setKeyCookies}
                />
              )}
              {/* MarkasTools Session Cookies Input (login session + akun MF-) */}
              {selectedProvider === 'markastools' && (
                <MarkastoolsSessionInput
                  providerKeys={keys['markastools'] || []}
                  addKey={addKey}
                  setKeyCookies={setKeyCookies}
                  bulkText={mtBulkText}
                  setBulkText={setMtBulkText}
                />
              )}
              {/* ARKX Nxbot Telegram ID Input */}
              {selectedProvider === 'nexabot' && !memberNexabot && (
                <NexabotTelegramInput
                  providerKeys={keys['nexabot'] || []}
                  setKeyTelegramId={setKeyTelegramId}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {summaryPayload && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-150" onClick={() => setSummaryPayload(null)}>
          <div onClick={e => e.stopPropagation()} className="neumorph w-full max-w-md p-6 relative animate-in zoom-in-95 duration-200" style={{ background: '#0a0a0a' }}>
            <div className="flex items-center gap-2.5 mb-4">
              <div className="h-9 w-9 rounded-full grid place-items-center shrink-0 brand-gradient">
                <Check className="h-5 w-5 text-[#0a0a0a]" />
              </div>
              <div className="font-display text-lg text-[#f5f5f5] brand-text">{summaryPayload.title}</div>
            </div>
            <div className="rounded-xl border border-[#2a2a2a] bg-[#141414] divide-y divide-[#2a2a2a]">
              {summaryPayload.rows.map((row, i) => (
                <div key={i} className="flex items-center justify-between gap-3 px-3.5 py-2 text-[12.5px]">
                  <span className="text-[#a0a0a0]">{row.label}</span>
                  <span className={`font-semibold font-mono tabular-nums ${row.tone === 'ok' ? 'text-emerald-400' : row.tone === 'warn' ? 'text-amber-300' : row.tone === 'bad' ? 'text-rose-400' : row.tone === 'muted' ? 'text-[#a0a0a0]' : 'text-[#f5f5f5]'}`}>
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
            {summaryPayload.footer && (
              <div className="mt-3 text-[11px] text-[#a0a0a0] text-center leading-relaxed">{summaryPayload.footer}</div>
            )}
            {summaryPayload.link && (
              <div className="mt-3 text-center">
                <a
                  href={summaryPayload.link.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-block rounded-lg border border-[#2a2a2a] bg-[#141414] px-3 py-1.5 text-[11px] font-semibold text-[#f5f5f5] hover:border-[#00a8ff]"
                >
                  {summaryPayload.link.label}
                </a>
              </div>
            )}
            <div className="mt-5 flex justify-center">
              <Button onClick={() => setSummaryPayload(null)} className="min-w-[120px] justify-center brand-gradient text-[#0a0a0a]">OK</Button>
            </div>
          </div>
        </div>
      )}

      {tokenBankOpen && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-150" onClick={() => setTokenBankOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="neumorph w-full max-w-md p-6 relative animate-in zoom-in-95 duration-200" style={{ background: '#0a0a0a' }}>
            <div className="flex items-center gap-2.5 mb-4">
              <div className="h-9 w-9 rounded-full grid place-items-center shrink-0 brand-gradient">
                <ShoppingCart className="h-5 w-5 text-[#0a0a0a]" />
              </div>
              <div className="font-display text-lg text-[#f5f5f5] brand-text">Token Bank</div>
            </div>
            <div className="rounded-xl border border-[#2a2a2a] bg-[#141414] p-4 text-center">
              <p className="text-sm text-[#a0a0a0] mb-4">Beli token provider langsung dari dashboard ini.</p>
              <Button onClick={() => setTokenBankOpen(false)} className="min-w-[120px] justify-center brand-gradient text-[#0a0a0a]">OK</Button>
            </div>
          </div>
        </div>
      )}
    </PageContent>
  )
}
