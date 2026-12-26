// Harus impor PALING AWAL: memuat .env sebelum modul lain mana pun dievaluasi.
// Modul-modul di bawah membaca process.env di top level, jadi urutan inilah yang
// membuat nilainya terbaca. Penjelasan lengkap ada di server/env.ts.
import './env.js'

import { execFileSync } from 'child_process'
import { fileURLToPath } from 'url'
import path from 'path'
import express from 'express'
import cors from 'cors'
import fs from 'fs'
const __dirname = path.dirname(fileURLToPath(import.meta.url))
import db from './db.js'
import authRoutes from './routes/auth.js'
import adminRoutes from './routes/admin.js'
import adminTokenRoutes from './routes/adminTokens.js'
import tokenRoutes from './routes/tokens.js'
import providerTopupRoutes from './routes/providerTopup.js'
import createpulseRoutes from './routes/createpulse.js'
import museWalletRoutes from './routes/museWallet.js'
import publicMuseRoutes from './routes/publicMuse.js'
import adminTopupRoutes from './routes/adminTopup.js'
import saldoPenyediaRoutes from './routes/saldoPenyedia.js'
import { monitorMiddleware, getMetrics } from './lib/monitor.js'
import { checkArkxRateLimit, resolveArkxClientIp } from './lib/arkxApi.js'
import { alertError, checkHealth } from './lib/alerts.js'
import { isMaamEncryptionConfigured } from './lib/maamCrypto.js'
import generationLogRoutes from './routes/generationLogs.js'
import membershipRoutes from './routes/membership.js'
import licenseRoutes from './routes/license.js'
import { licenseGuard } from './middleware/licenseGuard.js'
import cronRoutes from './routes/cron.js'
import syncTokensRoutes from './routes/syncTokens.js'
import nexabotRoutes from './routes/nexabot.js'
import elevenlabsRoutes from './routes/elevenlabs.js'
import nexabotActivityRoutes from './routes/nexabotActivity.js'
import telegramWebhookRoutes from './routes/telegramWebhook.js'
import nexabotSessionsAdminRoutes from './routes/nexabotSessionsAdmin.js'
import shortsRoutes from './routes/shorts.js'
import animasiRoutes from './routes/animasi.js'
import dracinRoutes from './routes/dracin.js'
import publicSmlRoutes from './routes/publicSml.js'
import publicMullerRoutes from './routes/publicMuller.js'
import smlWalletRoutes from './routes/smlWallet.js'
import mullerWalletRoutes from './routes/mullerWallet.js'
import studioAiRoutes from './routes/studioAi.js'
import { requireProPage } from './middleware/requireProPage.js'
import nexabotWalletRoutes from './routes/nexabotWallet.js'
import seaviWalletRoutes from './routes/seaviWallet.js'
import posbotWalletRoutes from './routes/posbotWallet.js'
import generationJobsRoutes from './routes/generationJobs.js'
import notificationsRoutes from './routes/notifications.js'
import { startQueueWorker } from './lib/queueWorker.js'
import { startNexabotOrchestrator } from './lib/nexabotOrchestratorWorker.js'
import { pulihkanShortsJobs } from './lib/shortsWorker.js'
import { startAffiliateBulkWorker } from './lib/affiliateBulkWorker.js'
import { startAnimasiWorker } from './lib/animasiWorker.js'
import { startSocialPostingWorker } from './lib/socialPosting.js'
import runninghubWalletRoutes from './routes/runninghubWallet.js'
import kieWalletRoutes from './routes/kieWallet.js'
import dirghiWalletRoutes from './routes/dirghiWallet.js'
import universeaiWalletRoutes from './routes/universeaiWallet.js'
import arkxApiRoutes, { arkxApiExternalRoutes } from './routes/arkxApi.js'
import clipperWalletRoutes from './routes/clipperWallet.js'
import maamRoutes from './routes/maam.js'
import maamApiRoutes from './routes/maamApi.js'
import publicPricingRoutes from './routes/publicPricing.js'
import publicStatsRoutes from './routes/publicStats.js'
import publicCreatepulseRoutes from './routes/publicCreatepulse.js'
import publicMaintenanceRoutes from './routes/publicMaintenance.js'
import publicStatusRoutes from './routes/publicStatus.js'
import publicUploadCatboxRoutes from './routes/publicUploadCatbox.js'
import publicLeonardoRoutes from './routes/publicLeonardo.js'
import publicMagnificRoutes from './routes/publicMagnific.js'
import publicEmixKieRoutes from './routes/publicEmixKie.js'
import publicGalleri5Routes from './routes/publicGalleri5.js'
import publicValidateMediaRoutes from './routes/publicValidateMedia.js'
import publicRoboneoRoutes from './routes/publicRoboneo.js'
import publicRoboneoMembershipRoutes from './routes/publicRoboneoMembership.js'
import publicLeonardoUploadRoutes from './routes/publicLeonardoUpload.js'
import publicVideoProxyRoutes from './routes/publicVideoProxy.js'
import publicImageProxyRoutes from './routes/publicImageProxy.js'
import publicFramiaRoutes from './routes/publicFramia.js'
import publicSeaviRoutes from './routes/publicSeavi.js'
import publicPosbotRoutes from './routes/publicPosbot.js'
import publicDirghiRoutes from './routes/publicDirghi.js'
import publicUniverseAiRoutes from './routes/publicUniverseAi.js'
import publicClipperRoutes from './routes/publicClipper.js'
import publicWeavyRoutes from './routes/publicWeavy.js'
import publicWeavyBridgeRoutes from './routes/publicWeavyBridge.js'
import publicShotstackRoutes from './routes/publicShotstack.js'
import publicCreatomateRoutes from './routes/publicCreatomate.js'
import publicOneoverRoutes from './routes/publicOneover.js'
import publicGensparkRoutes from './routes/publicGenspark.js'
import publicFreebeatRoutes from './routes/publicFreebeat.js'
import publicGensparkUploadRoutes from './routes/publicGensparkUpload.js'
import publicRunninghubRoutes from './routes/publicRunninghub.js'
import publicRunninghubWatermarkRoutes from './routes/publicRunninghubWatermark.js'
import publicR2UploadRoutes from './routes/publicR2Upload.js'
import publicR2ObjectRoutes from './routes/publicR2Object.js'
import watermarkEngineRoutes from './routes/watermarkEngine.js'
import { UPLOAD_DIR, DISK_FILE_BASE, R2_OBJECT_BASE, UPLOAD_RETENTION_DAYS, WATERMARK_CLEANED_DIR, pruneOldUploads, freeDiskBytes, diskSpace, mediaStorageMode } from './lib/mediaStorage.js'
import publicAutoClipRoutes from './routes/publicAutoClip.js'
import publicFireflyRoutes from './routes/publicFirefly.js'
import ttsRoutes from './routes/tts.js'
import publicTiktokRoutes from './routes/publicTiktok.js'
import { backupOnStartup, noteStartupBackupDisabled } from './backup.js'
import { startBackupScheduler, getBackupStatus, runBackup } from './lib/backupR2.js'
import { authenticateToken, requireAdmin } from './middleware/auth.js'
import chatgptRoutes from './routes/chatgpt.js'
import markastoolsRoutes from './routes/markastools.js'
import featureRequestRoutes from './routes/featureRequests.js'
import runninghubDailyClaimRoutes from './routes/runninghubDailyClaim.js'
import { startRunningHubDailyClaimScheduler } from './lib/runninghubDailyClaim.js'
import { startStuckChargeSweeper } from './lib/stuckChargeSweeper.js'
import { startMaamScheduler } from './lib/maamScheduler.js'
import { refreshStaleKieTokens, kiePoolRetireLowCredit } from './lib/kiePool.js'
import paymentsRoutes from './routes/payments.js'
import { startPaymentEmailWatcher } from './lib/paymentEmailWatcher.js'
import paymentIngestRoutes from './routes/paymentIngest.js'
import velianpayWebhookRoutes from './routes/velianpayWebhook.js'
import qrisgateWebhookRoutes from './routes/qrisgateWebhook.js'
import deployWebhookRoutes from './routes/deployWebhook.js'
import { startVelianpayPoller } from './lib/velianpay.js'
import { startPaygatemeLicensePoller } from './lib/paygateme.js'
import affiliateRoutes from './routes/affiliate.js'
import affiliateAutoRoutes from './routes/affiliateAuto.js'
import { MAIN_CSP, STUDIO_CSP } from './lib/securityHeaders.js'

// .env sudah dimuat server/env.ts (impor pertama), yaitu sebelum modul-modul di
// atas dievaluasi. Tidak ada pemuatan kedua di sini supaya hanya ada satu sumber
// kebenaran: kalau impornya berpindah, test/envLoadOrder.test.ts yang gagal.

const app = express()
app.disable('x-powered-by')
// Header keamanan lapis Express (nginx juga memasang; ini menutup akses
// langsung :6000 dan lokasi nginx yang add_header-nya menimpa).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()')
  if (isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  // CSP hanya untuk dokumen/aset yang disajikan Node. Respons /api/* tidak
  // membutuhkannya, dan beberapa route API memasang CSP-nya sendiri
  // (media-proxy sandbox, objek R2, mesin watermark) yang tidak boleh
  // diiris CSP utama. Di belakang nginx, header ini dan add_header nginx
  // bernilai sama persis (test/cspHeaders.test.ts menjaga).
  if (!req.path.startsWith('/api/')) {
    res.setHeader('Content-Security-Policy',
      req.path === '/studio' || req.path.startsWith('/studio/') ? STUDIO_CSP : MAIN_CSP)
  }
  next()
})
const PORT = Number(process.env.PORT) || 6000
const isProd = process.env.NODE_ENV === 'production'
const FRONTEND_DIR = path.resolve(__dirname, '..', 'dist')

const extraOrigins = (process.env.CORS_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const allowedOrigins = [
  ...(isProd ? [] : ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:3000', 'http://localhost:6000']),
  'https://arkxmotion-studio.win',
  'https://www.arkxmotion-studio.win',
  ...extraOrigins,
]

// Rate-limit relay publik (/api/public/*): relay meneruskan kredensial klien
// ke upstream, jadi tanpa batas siapa pun bisa membebani IP/bandwidth VPS.
// Kunci IP memakai resolveArkxClientIp (entri XFF terakhir dari nginx lokal,
// bukan entri pertama yang bisa dipalsukan). GET polling longgar, POST ketat.
// Dikecualikan: webhook PayGateMe (HMAC, pembayaran; path legacy velianpay) dan aset watermark-engine.
// Saklar darurat: PUBLIC_RATE_LIMIT=off.
app.use('/api/public', (req, res, next) => {
  if (process.env.PUBLIC_RATE_LIMIT === 'off') return next()
  if (req.path.startsWith('/velianpay/webhook') || req.path.startsWith('/watermark-engine')) return next()
  const ip = resolveArkxClientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'])
  const isRead = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS'
  const { ok, retryAfterSeconds } = checkArkxRateLimit(
    `public:${isRead ? 'read' : 'write'}:${ip}`,
    isRead ? 600 : 120,
  )
  if (!ok) {
    res.setHeader('Retry-After', String(retryAfterSeconds))
    return res.status(429).json({ ok: false, error: 'Terlalu banyak permintaan, coba lagi sebentar lagi.' })
  }
  return next()
})

// Laporan error klien (window.onerror/unhandledrejection): dicatat ke log
// server supaya bug di HP member terlihat tanpa menunggu laporan manual.
// Tanpa data pribadi; pesan dipotong, rate-limit publik di atas berlaku.
app.post('/api/public/client-error', express.json({ limit: '16kb' }), (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const pesan = String(b.message || '').slice(0, 500)
  if (pesan) {
    console.warn('[client-error]', JSON.stringify({
      message: pesan,
      url: String(b.url || '').slice(0, 300),
      stack: String(b.stack || '').slice(0, 1000),
      ua: String(req.headers['user-agent'] || '').slice(0, 200),
    }))
  }
  res.json({ ok: true })
})

// Aset mesin watermark video (@pilio/gemini-watermark-remover) disajikan dari
// node_modules: iframe engine jadi same-origin tanpa menambah ±44 MB aset ke
// repo. Harus sebelum cors(): browser mengirim Origin untuk setiap import ES
// module, dan gerbang CORS API akan menjatuhkannya jadi 500 di mesin ONNX.
app.use('/api/public/watermark-engine', watermarkEngineRoutes)

// API eksternal reseller (/api/v1): dipanggil server/browser partner dari
// origin mereka sendiri, jadi harus sebelum gerbang CORS global. Router ini
// memasang CORS + JSON parser sendiri; auth tetap API key arkx-live-*.
app.use('/api/v1', arkxApiExternalRoutes)

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true)
    } else {
      // Tolak bersih tanpa 500/log noise: tanpa header CORS browser memblokir.
      callback(null, false)
    }
  },
  credentials: true
}))

// Upload route MUST be before express.json() to get raw multipart body
app.use('/api/public/upload-catbox', publicUploadCatboxRoutes)
// Relay MarkasTools (pass-through mentah, JSON maupun multipart) — juga
// harus sebelum express.json() supaya body tidak dipotong parser.
app.use('/api/public/markastools', markastoolsRoutes)

// Webhook PayGateMe (https://arkxmotion-studio.win/api/public/velianpay/webhook — path legacy, isinya PayGateMe)
// WAJIB sebelum express.json(): verifikasi HMAC butuh BODY MENTAH, jadi
// express.raw menangkap Buffer utuh, bukan objek JSON yang sudah diparse.
app.use('/api/public/velianpay/webhook', express.raw({ type: '*/*', limit: '256kb' }), velianpayWebhookRoutes)

// Webhook QRISGate — sama seperti di atas: WAJIB sebelum express.json()
// karena verifikasi HMAC memakai body mentah.
app.use('/api/public/qrisgate/webhook', express.raw({ type: '*/*', limit: '256kb' }), qrisgateWebhookRoutes)

// Webhook deploy GitHub (push main -> pull/build/restart), HMAC secret env.
app.use('/api/public/deploy-webhook', express.raw({ type: '*/*', limit: '256kb' }), deployWebhookRoutes)

app.use(monitorMiddleware)
// Parser JSON besar hanya untuk mount yang terbukti mengirim base64 besar
// (lampiran MAAM maks 25 MB -> ±34 MB JSON; referensi media Nexabot beberapa
// ref belasan juta char; relay base64 publik). Sisanya cukup limit global
// yang jauh lebih kecil supaya permukaan DoS memori menyusut.
app.use('/api/maam', express.json({ limit: '36mb' }))
app.use('/api/public/nexabot', express.json({ limit: '32mb' }))
for (const relayPath of [
  '/api/public/emixkie', '/api/public/firefly', '/api/public/runninghub',
  '/api/public/magnific', '/api/public/oneover', '/api/public/genspark-upload',
  '/api/public/leonardo-upload', '/api/public/r2-upload',
]) {
  app.use(relayPath, express.json({ limit: '16mb' }))
}
app.use(express.json({ limit: '10mb' }))

// License Guard (License System V1, khusus member MONTHLY_LICENSE): memeriksa
// akses generate SEBELUM route mana pun di bawah berjalan. Member existing &
// admin selalu lolos; request tanpa token diteruskan persis seperti semula.
// Harus sesudah express.json (butuh header saja, bukan body) dan sebelum semua
// mount /api di bawah. Saklar darurat: app_settings license_guard_enabled=0.
app.use('/api', licenseGuard)

// --- API Routes ---
app.use('/api/auth', authRoutes)
app.use('/api/affiliate', affiliateRoutes)
app.use('/api/affiliate-auto', affiliateAutoRoutes)
app.use('/api/maam', maamApiRoutes)
app.use('/api/maam', maamRoutes)
app.use('/api/feature-request', featureRequestRoutes)
app.use('/api/provider-balance', saldoPenyediaRoutes)
app.use('/api/admin/nexabot/sessions', nexabotSessionsAdminRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/admin/tokens', adminTokenRoutes)
app.use('/api/admin/topup', adminTopupRoutes)
app.use('/api/payments', paymentsRoutes)
// Companion Android (notifikasi bank/e-wallet → verifikasi otomatis QRIS).
app.use('/api/payments/ingest', paymentIngestRoutes)
// Webhook PayGateMe di-mount di atas (sebelum express.json) supaya body mentah utuh.
app.use('/api/tokens', tokenRoutes)
app.use('/api/provider-topup', providerTopupRoutes)
app.use('/api/createpulse', createpulseRoutes)
app.use('/api/muse', museWalletRoutes)
app.use('/api/logs/generation', generationLogRoutes)
app.use('/api/membership', membershipRoutes)
app.use('/api/license', licenseRoutes)
app.use('/api/cron', cronRoutes)
app.use('/api/sync-tokens', syncTokensRoutes)
app.use('/api/telegram/webhook', telegramWebhookRoutes)
app.use('/api/public/nexabot', nexabotRoutes)
app.use('/api/public/elevenlabs', elevenlabsRoutes)
app.use('/api/shorts', shortsRoutes)
app.use('/api/animasi', animasiRoutes)
app.use('/api/dracin', dracinRoutes)
app.use('/api/public/sml', publicSmlRoutes)
app.use('/api/public/muller', publicMullerRoutes)
app.use('/api/sml', smlWalletRoutes)
app.use('/api/muller', mullerWalletRoutes)
app.use('/api/public/studio-ai', studioAiRoutes)
app.use('/api/public/pricing', publicPricingRoutes)
app.use('/api/public/stats', publicStatsRoutes)
app.use('/api/public/createpulse', publicCreatepulseRoutes)
app.use('/api/public/muse', publicMuseRoutes)
app.use('/api/public/maintenance', publicMaintenanceRoutes)
app.use('/api/public/status', publicStatusRoutes)
app.use('/api/public/leonardo', publicLeonardoRoutes)
app.use('/api/public/magnific', publicMagnificRoutes)
app.use('/api/public/emixkie', publicEmixKieRoutes)
app.use('/api/public/galleri5', publicGalleri5Routes)
app.use('/api/public/validate-media', publicValidateMediaRoutes)
app.use('/api/public/roboneo', publicRoboneoRoutes)
app.use('/api/public/roboneo-membership', publicRoboneoMembershipRoutes)
app.use('/api/public/leonardo-upload', publicLeonardoUploadRoutes)
app.use('/api/public/video-proxy', publicVideoProxyRoutes)
app.use('/api/public/proxy-image', publicImageProxyRoutes)
app.use('/api/public/framia', publicFramiaRoutes)
app.use('/api/public/seavi', publicSeaviRoutes)
app.use('/api/public/posbot', publicPosbotRoutes)
app.use('/api/public/dirghi', publicDirghiRoutes)
app.use('/api/public/universeai', publicUniverseAiRoutes)
app.use('/api/public/weavy', publicWeavyRoutes)
app.use('/api/public/weavy-bridge', publicWeavyBridgeRoutes)
app.use('/api/public/shotstack', publicShotstackRoutes)
app.use('/api/public/creatomate', publicCreatomateRoutes)
app.use('/api/public/oneover', publicOneoverRoutes)
app.use('/api/public/genspark', publicGensparkRoutes)
app.use('/api/public/freebeat', publicFreebeatRoutes)
app.use('/api/public/genspark-upload', publicGensparkUploadRoutes)
app.use('/api/public/runninghub/watermark-clean', publicRunninghubWatermarkRoutes)
app.use('/api/public/runninghub', publicRunninghubRoutes)
app.use('/api/public/clipper', publicClipperRoutes)
app.use('/api/public/r2-upload', publicR2UploadRoutes)
// Storage fallback disk (dipakai bila kredensial R2 belum di-set di VPS):
// file hasil generator dilayani dari folder upload di disk via /api path
// (nginx hanya me-proxy /api/* ke express; path lain menjawab file frontend).
app.use(DISK_FILE_BASE, express.static(UPLOAD_DIR, { maxAge: '30d', immutable: true, setHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
} }))
// Penyaji objek R2 lewat server sendiri (dipakai bila bucket tanpa URL publik):
// hasil generate tetap di cloud, dibaca dengan kredensial S3 di server.
app.use(R2_OBJECT_BASE, publicR2ObjectRoutes)
// Firefly + TikTok-download hidup di VPS (dulu hanya ada di stack Vercel).
app.use('/api/public/firefly', publicFireflyRoutes)
app.use('/api/public/tiktok-download', publicTiktokRoutes)
// Sebelum wallet: router wallet tidak punya /activity, tapi memasangnya lebih
// dulu membuat path ini tidak bergantung pada urutan rute wallet.
app.use('/api/nexabot/activity', nexabotActivityRoutes)
app.use('/api/nexabot', nexabotWalletRoutes)
app.use('/api/seavi', seaviWalletRoutes)
app.use('/api/posbot', posbotWalletRoutes)
app.use('/api/generation-jobs', generationJobsRoutes)
app.use('/api/notifications', notificationsRoutes)
app.use('/api/runninghub-wallet', runninghubWalletRoutes)
app.use('/api/kie-wallet', kieWalletRoutes)
app.use('/api/dirghi-wallet', dirghiWalletRoutes)
app.use('/api/universeai-wallet', universeaiWalletRoutes)
app.use('/api/arkx-api', arkxApiRoutes)
app.use('/api/clipper-wallet', clipperWalletRoutes)
app.use('/api/runninghub', runninghubDailyClaimRoutes)
app.use('/api/chatgpt', chatgptRoutes)
app.use('/api/public/autoclip', publicAutoClipRoutes)
// Gemini TTS same-origin /api/tts & /api/tts/status (dipakai ARKX Animasi);
// gerbang Pro via cookie arkx_session.
app.use('/api', ttsRoutes)

// Liveness probe must stay fast and independent of dependency/upstream checks.
app.get("/api/health/live", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString(), uptime: process.uptime() })
})

// Versi yang sedang dilayani — dipakai untuk membedakan "frontend baru,
// backend lama" tanpa harus masuk VPS dan membaca log deploy.
const DEPLOY_SHA = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return process.env.DEPLOY_SHA || 'unknown'
  }
})()

app.get("/api/health/deploy", authenticateToken, requireAdmin, (_req, res) => {
  const uptime = process.uptime()
  res.json({
    status: "ok",
    commit: DEPLOY_SHA,
    startedAt: new Date(Date.now() - uptime * 1000).toISOString(),
    uptime,
    pid: process.pid,
    nodeEnv: process.env.NODE_ENV || 'development',
  })
})

// Pemeriksaan mendalam menyentuh banyak upstream dan bisa memakan detik.
// Cache hasilnya sebentar supaya monitoring/polling tidak membanjiri mereka.
const HEALTH_CACHE_MS = 15_000
let healthCache: { at: number; value: any } | null = null
let healthInFlight: Promise<any> | null = null

app.get("/api/health", async (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=15')
  const fresh = healthCache && Date.now() - healthCache.at < HEALTH_CACHE_MS
  if (fresh) {
    res.json(healthCache!.value)
    return
  }
  try {
    if (!healthInFlight) {
      healthInFlight = checkHealth()
        .then((value) => { healthCache = { at: Date.now(), value }; return value })
        .finally(() => { healthInFlight = null })
    }
    res.json(await healthInFlight)
  } catch {
    res.json({ status: "ok", timestamp: new Date().toISOString(), uptime: process.uptime() })
  }
})

app.get("/api/metrics", authenticateToken, requireAdmin, (_req, res) => {
  res.json(getMetrics())
})

interface MaintenanceRow {
  provider: string
  is_maintenance: number
  message: string
}

app.get('/api/admin/public/maintenance', (_req, res) => {
  try {
    const rows = db.prepare('SELECT provider, is_maintenance, message FROM provider_maintenance WHERE is_maintenance = 1').all() as MaintenanceRow[]
    const result: Record<string, { isMaintenance: boolean; message: string }> = {}
    for (const row of rows) {
      result[row.provider] = {
        isMaintenance: true,
        message: row.message,
      }
    }
    res.json({ maintenance: result })
  } catch (error) {
    console.error('Public maintenance error:', error)
    res.json({ maintenance: {} })
  }
})

// Status backup + pemicu manual.
//
// Didaftarkan SEBELUM blok frontend di bawah: di production blok itu memasang
// catch-all '/{*splat}' yang menjawab setiap jalur /api/ dengan 404, dan Express
// mencocokkan rute menurut urutan pendaftaran. Kalau urutannya terbalik, kedua
// rute ini mati justru di lingkungan yang paling membutuhkannya — dan hanya di
// production, karena di dev catch-all itu tidak dipasang.
app.get("/api/backup/status", authenticateToken, requireAdmin, (_req, res) => {
  res.json(getBackupStatus())
})

// Diagnostik lokal untuk gerbang deploy: endpoint admin di atas butuh token,
// sehingga skrip di VPS selalu mendapat 401. Varian ini HANYA bisa dipanggil
// dari loopback dan tanpa header proxy (script curl langsung di VPS).
app.get("/api/backup/status/local", (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || ''
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
  if (!loopback || req.headers['x-forwarded-for']) {
    res.status(403).json({ error: 'Local only' })
    return
  }
  res.json(getBackupStatus())
})

app.post("/api/backup/run", authenticateToken, requireAdmin, async (_req, res) => {
  const result = await runBackup()
  res.json(result)
})

// --- Production: serve built frontend ---
if (isProd && fs.existsSync(FRONTEND_DIR)) {
  // Gerbang Pro: aplikasi studio (konten premium) hanya untuk member Pro.
  // sw.js & manifest.json khusus PWA dilayani DI DALAM gerbang (bukan publik).
  // Tanpa ini berkas statis bisa di-Save Page As tanpa akun.
  for (const dir of ['studio']) {
    app.use(
      `/${dir}`,
      requireProPage,
      express.static(path.join(FRONTEND_DIR, dir), {
        etag: true,
        setHeaders(res, filePath) {
          res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
          res.setHeader('Cache-Control', 'no-store')
          if (filePath.endsWith('sw.js')) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
            res.setHeader('Cache-Control', 'no-cache, must-revalidate')
          }
          if (filePath.endsWith('manifest.json')) {
            res.setHeader('Content-Type', 'application/manifest+json')
            res.setHeader('Cache-Control', 'no-cache, must-revalidate')
          }
        },
      }),
    )
  }

  // Static assets dengan header cache yang benar per jenis file:
  // - index.html & sw.js: jangan pernah di-cache lama. Kalau browser memegang
  //   HTML lama, dia tetap memuat bundle JS lama setelah deploy (bug hasil
  //   MC senyap: halaman terbangun dengan JS sebelum fix ditempel audio).
  // - Aset Vite di /assets/ sudah ber-hash (nama berubah tiap build) jadi
  //   aman di-cache 1 tahun immutable.
  app.use(express.static(FRONTEND_DIR, {
    maxAge: '30d',
    etag: true,
    lastModified: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
        return
      }
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      }
    },
  }))

  // SPA fallback — non-API routes serve index.html
  app.get('/{*splat}', (req, res) => {
    // Skip API routes (shouldn't hit here, but safety)
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API route not found' })
    }
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
    res.sendFile(path.join(FRONTEND_DIR, 'index.html'))
  })
} else {
  // Dev mode — serve public/ only, rely on Vite dev server proxy
  app.use(express.static(path.resolve('public')))
  app.use('/downloads', express.static(path.resolve('public/downloads')))
}

// --- Global error handler ---
app.use((err: any, _req: any, res: any, _next: any) => {
  console.error("[server] Unhandled error:", err.stack || err)
  if (!res.headersSent) {
    // 413 payload-too-large: pesan jelas (mis. foto base64 > limit) bukan "Internal server error"
    if (err.status === 413 || /too large|too big|limit/i.test(String(err.message || ''))) {
      res.status(413).json({ error: "File terlalu besar — maksimal 50MB per request. Kecilkan/kompres file lalu coba lagi." })
      return
    }
    res.status(err.status || 500).json({ error: "Internal server error" })
  }
})

// --- Unhandled rejections ---
process.on("unhandledRejection", (reason) => {
  console.error("[server] Unhandled rejection:", reason)
})

process.on("uncaughtException", (err) => {
  console.error("[server] Uncaught exception:", err)
})

// Backup otomatis — snapshot saat start dan scheduler R2 — hanya kalau memang
// diminta. Default: aktif hanya di production, sehingga sesi dev tidak menulis
// (dan memangkas) isi data/backups/. Override: AUTO_BACKUP=1 paksa aktif,
// AUTO_BACKUP=0 paksa mati.
const autoBackupSetting = (process.env.AUTO_BACKUP ?? '').trim().toLowerCase()
const autoBackupEnabled = autoBackupSetting
  ? !['0', 'false', 'off', 'no'].includes(autoBackupSetting)
  : isProd

if (autoBackupEnabled) {
  void backupOnStartup()
  if (process.env.R2_ACCOUNT_ID) {
    startBackupScheduler()
  }
} else {
  // Dicatat supaya /api/backup/status bisa membedakan "dimatikan" dari
  // "gagal" — tanpa ini, tidak ada snapshot selalu terlihat sama saja.
  noteStartupBackupDisabled(
    'gerbang AUTO_BACKUP tertutup: AUTO_BACKUP=' +
      (process.env.AUTO_BACKUP ?? '(kosong)') +
      ', NODE_ENV=' +
      (process.env.NODE_ENV ?? '(tidak diset)') +
      '. Set AUTO_BACKUP=1 untuk memaksa aktif.',
  )
  console.log(
    `[${isProd ? 'PROD' : 'DEV'}] Backup otomatis dilewati. Set AUTO_BACKUP=1 kalau ingin snapshot database saat start.`,
  )
}

{
  const mode = mediaStorageMode()
  console.log(`[media-storage] hasil generate → ${mode.backend} · ${mode.detail}`)
}

// Retention hasil generate di disk. Tanpa R2, uploads/ tumbuh ~1,5 GB/hari;
// kalau disk penuh, nginx gagal men-buffer body besar dan membalas halaman HTML
// sehingga frontend hanya melihat "Unexpected token '<'". Jalankan sekali saat
// start (langsung membebaskan ruang) lalu tiap 6 jam.
if (UPLOAD_RETENTION_DAYS > 0) {
  const jalankanRetention = () => {
    const hasil = pruneOldUploads(UPLOAD_RETENTION_DAYS, [WATERMARK_CLEANED_DIR])
    // Peringatan dini disk hampir penuh (R2 belum terpasang = uploads lokal).
    // Di bawah 15% bebas, hasil generate mulai gagal disimpan.
    const ruang = diskSpace(UPLOAD_DIR)
    if (ruang && ruang.ratio < 0.15) {
      alertError('Disk VPS hampir penuh', {
        bebas: `${Math.round(ruang.freeBytes / 1048576)}MB (${(ruang.ratio * 100).toFixed(1)}%)`,
        total: `${Math.round(ruang.totalBytes / 1073741824)}GB`,
        mode: mediaStorageMode().backend,
      })
    }
    if (hasil.deleted || hasil.failed) {
      console.log(
        `[retention] hapus ${hasil.deleted} file > ${UPLOAD_RETENTION_DAYS} hari ` +
        `(${(hasil.bytes / 1073741824).toFixed(2)} GB)${hasil.failed ? `, ${hasil.failed} gagal` : ''} ` +
        `dari uploads/ + data/watermark_cleaned; ` +
        `sisa disk ${Math.round((freeDiskBytes() ?? 0) / 1048576)}MB`,
      )
    }
  }
  jalankanRetention()
  setInterval(jalankanRetention, 6 * 60 * 60 * 1000).unref()
}

// Token pool Kie yang kehabisan kredit diprobe berkala (maks 2 tiap 10 menit):
// begitu operator top up, token otomatis aktif lagi tanpa menekan "Cek".
setInterval(() => { void refreshStaleKieTokens(2).then(() => kiePoolRetireLowCredit()) }, 10 * 60 * 1000).unref()

// Sweeper tiket charge ARKX SV labs/RunningHub yang macet (P1-1): refund saldo yang
// hangus karena tab ditutup di tengah generate. Jalan seiring retention.
startStuckChargeSweeper()

// Klaim hadiah harian RunningHub untuk token yang didaftarkan pengguna.
// Default aktif di production; status per hari disimpan di DB sehingga restart
// tidak membuat klaim dobel maupun terlewat.
startRunningHubDailyClaimScheduler()

// Worker antrean generasi (ARKX Nxbot/ARKX PSbot): mem-poll job berkunci server dan
// membuat notifikasi saat job selesai/gagal. Default aktif di production;
// dimatikan dengan QUEUE_WORKER=0. Job berkunci pribadi TIDAK dipoll worker
// (kuncinya hanya ada di browser) — statusnya dilanjutkan alur resume klien.
startQueueWorker()
// Orchestrator empat session Nexabot. Default mati (NEXABOT_ORCHESTRATOR_ENABLED);
// job yang sudah berjalan tetap dituntaskan saat flag dimatikan.
startNexabotOrchestrator()
startMaamScheduler()

// Worker antrean bulk Affiliate Automation: memproses run `running`/
// `stopping` di server (bukan browser) dan melanjutkan run yang tertinggal
// setelah server restart. Tanpa gerbang env — run yang tertinggal harus
// dilanjutkan di semua environment.
startAffiliateBulkWorker()
startAnimasiWorker()
startSocialPostingWorker()
pulihkanShortsJobs()

// Verifikasi otomatis pembayaran QRIS manual lewat email notifikasi bank.
// Nonaktif (hanya mencetak catatan) kalau PAYMENT_IMAP_* belum diisi.
startPaymentEmailWatcher()

// Poller gateway utama PayGateMe (velianpay.ts): cek status payment pending
// tiap 5 detik — jalur utama auto-approve. Nonaktif bila PAYGATEME_API_KEY
// belum terpasang (VelianPay mati, tidak ada fallback gateway lain).
startVelianpayPoller()

// Rekonsiliasi lisensi channel PayGateMe sidecar: callback yang terlewat
// tidak lagi menunggu user membuka halaman status lisensi.
startPaygatemeLicensePoller()

app.listen(PORT, process.env.HOST || (isProd ? '127.0.0.1' : '0.0.0.0'), () => {
  console.log(`[${isProd ? 'PROD' : 'DEV'}] Server running on port ${PORT}`)
  // Kesiapan kunci enkripsi MAAM — tanpa kunci ini simpan cookie MAAM gagal
  // (fail-closed). Dicatat sekali saat boot supaya terlihat di log deploy.
  console.log(`[maam] MAAM_ENCRYPTION_KEY ${isMaamEncryptionConfigured() ? 'terkonfigurasi' : 'BELUM dikonfigurasi — simpan cookie MAAM akan gagal'}`)
  if (isProd) {
    console.log(`[${isProd ? 'PROD' : 'DEV'}] Serving frontend from ${FRONTEND_DIR}`)
  }
})
