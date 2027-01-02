/**
 * ARKX API reseller — portal partner + API eksternal.
 *
 * Dua router:
 * - default export `arkxApiRoutes` di /api/arkx-api: katalog publik, akun
 *   portal mandiri (register/login terpisah dari member), dashboard partner
 *   (saldo/topup QRIS/API key/riwayat), dan review admin. Partner member lama
 *   tetap bisa memakai dashboard dengan sesi member.
 * - `arkxApiExternalRoutes` di /api/v1: API untuk bot/web reseller, auth
 *   Bearer/X-API-Key arkx-live-*, saldo Rupiah, generate Motion Control +
 *   semua fitur ARKX Nxbot, status, result, download, daftar/hapus voice.
 *
 * Generate didelegasikan server-side ke provider yang sudah dipakai ARKX
 * dengan kredensial server-managed; reseller tidak pernah melihat
 * kredensial operator. Saldo dipotong tepat sekali sebelum submit dan
 * direfund tepat sekali pada penolakan eksplisit sebelum task dibuat atau
 * render gagal. Omni Flash flat Rp500/generate khusus reseller; paket
 * unlimited ARKX Nxbot Rp25.000/7 hari membuat semua fitur ARKX Nxbot Rp0 selama
 * aktif, Motion Control tetap per generate.
 */
import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import express, { type NextFunction, type Request, type Response as ExpressResponse } from 'express'
import db from '../db.js'
import { authenticateToken, requireAdmin } from '../middleware/auth.js'
import { sendEmail, appUrl, allowDevMailLink } from '../mailer.js'
import { nextUniqueCode } from '../lib/qrisPayment.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { cleanVideoIfVideo } from '../lib/watermarkCleaner.js'
import { masterKey } from '../lib/providerMasterKey.js'
import { fetchWithProviderRetry } from '../lib/fetchTimeout.js'
import { validateDirghiPayload } from './publicDirghi.js'
import {
  deleteNexabotVoiceUpstream,
  fetchNexabotDownload,
  fetchNexabotStatus,
  listNexabotVoices,
  nexabotAvailability,
  submitNexabotFeature,
  validateNexabotPayload,
} from '../lib/arkxNexabot.js'
import {
  ARKX_API_ESTIMATED_RENDERS,
  ARKX_API_FIRST_TOPUP_DEDUCTION,
  ARKX_API_FIRST_TOPUP_MIN,
  ARKX_API_FIRST_TOPUP_PRESETS,
  ARKX_API_GENERATE_RATE_LIMIT_PER_MINUTE,
  ARKX_API_MAX_CONCURRENT_LIMIT,
  ARKX_API_MIN_CONCURRENT_LIMIT,
  ARKX_API_MIN_TOPUP,
  ARKX_API_NEXABOT_UNLIMITED_DAYS,
  ARKX_API_NEXABOT_UNLIMITED_PRICE,
  ARKX_API_PLATFORM_TYPES,
  ARKX_API_RATE_LIMIT_PER_MINUTE,
  ARKX_API_TOPUP_MAX,
  ARKX_API_TOPUP_PRESETS,
  findArkxApiModel,
} from '../../shared/arkxApi.js'
import {
  ARKX_SUCCESS_WITHOUT_URL_GRACE_MS,
  activeTaskCount,
  arkxApiIsFirstTopup,
  arkxApiCatalogue,
  arkxApiPrice,
  arkxNexabotPackageActive,
  arkxNexabotPackagePayload,
  buyArkxNexabotPackage,
  arkxTaskForPartner,
  authenticateArkxApiKey,
  chargeArkxApiTask,
  checkArkxRateLimit,
  executeArkxIdempotent,
  findArkxIdempotentReplay,
  ensureArkxApiBalanceForPartner,
  generateArkxApiKey,
  partnerForAccount,
  partnerForUser,
  reapStaleArkxApiTasks,
  refundArkxApiTask,
  resolveArkxClientIp,
  storeArkxIdempotentResponse,
  updateArkxIdempotentResponse,
  type ArkxKeyAuth,
  type ArkxPartnerRow,
  type ArkxTaskRow,
} from '../lib/arkxApi.js'

function structuredError(res: ExpressResponse, status: number, code: string, error: string, extra: Record<string, unknown> = {}) {
  return res.status(status).json({ success: false, code, error, ...extra })
}

function publicPartner(p: ArkxPartnerRow) {
  return {
    id: p.id,
    platformType: p.platform_type,
    estimatedRendersPerDay: p.estimated_renders_per_day,
    platformName: p.platform_name,
    platformUrl: p.platform_url,
    picContact: p.pic_contact,
    integrationPlan: p.integration_plan,
    status: p.status,
    adminNote: p.admin_note,
    concurrentLimit: p.concurrent_limit,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  }
}

/**
 * Task video ARKX Nxbot (Omni/Veo): URL hasil upstream TIDAK PERNAH
 * diserahkan ke partner — URL itu bisa diunduh langsung tanpa melewati
 * watermark remover. Partner selalu diarahkan ke `download_url` kami yang
 * mengunduh, MEMBERSIHKAN watermark, baru mengirim file sebagai attachment.
 * (Gambar/musik/sinkron bukan video — tidak ada watermark video di sana,
 * URL upstreamnya tetap boleh tampil seperti sebelumnya.)
 */
function nexabotVideoTask(t: ArkxTaskRow): boolean {
  return t.provider === 'nexabot' && ((t.upstream_kind || 'job') === 'job')
}

function publicTaskResult(t: ArkxTaskRow): Record<string, unknown> | null {
  if (!t.result_data) return null
  try {
    const parsed = JSON.parse(t.result_data) as Record<string, unknown>
    const sembunyikanUrl = nexabotVideoTask(t)
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (key.startsWith('_') || value === undefined) continue
      // URL upstream di dalam result untuk task video NexaBot disembunyikan
      // dengan alasan yang sama seperti result_url di publicTask.
      if (sembunyikanUrl && /url/i.test(key)) continue
      out[key] = value
    }
    return Object.keys(out).length ? out : null
  } catch {
    return null
  }
}

function taskHasDownload(t: ArkxTaskRow): boolean {
  if (t.status !== 'success') return false
  if (t.result_url || t.upstream_task_id) return true
  try {
    return !!JSON.parse(t.result_data || '{}')._internal_result_path
  } catch {
    return false
  }
}

function publicTask(t: ArkxTaskRow) {
  return {
    task_id: t.id,
    model: t.model,
    provider: t.provider || 'dirghi',
    status: t.status,
    result_url: t.status === 'success' && t.result_url && !nexabotVideoTask(t) ? t.result_url : null,
    result: t.status === 'success' ? publicTaskResult(t) : null,
    download_url: taskHasDownload(t) ? `/api/v1/video/download/${t.id}` : null,
    error: t.status === 'failed' ? t.error || 'Generate gagal.' : null,
    // Detail jujur saat processing (mis. submit ambiguous / sukses tanpa URL).
    status_detail: t.status === 'processing' && t.error ? t.error : null,
    charge_amount: t.charge_amount,
    package_covered: t.package_covered === 1,
    refunded: t.refunded === 1,
    created_at: t.created_at,
    updated_at: t.updated_at,
  }
}

// ── Ringkasan usage dashboard ───────────────────────────────────────────────
interface UsageWindow { tasks: number; spend: number; success: number; failed: number }
function usageWindow(partnerId: number | null, condition: string): UsageWindow {
  const row = db.prepare(
    `SELECT COUNT(*) AS tasks,
            COALESCE(SUM(CASE WHEN refunded = 0 THEN charge_amount ELSE 0 END), 0) AS spend,
            COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0) AS success,
            COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed
       FROM arkx_api_task
      WHERE ${partnerId == null ? '1 = 1' : 'partner_id = ?'} AND ${condition}`,
  ).get(...(partnerId == null ? [] : [partnerId])) as UsageWindow
  return {
    tasks: Number(row.tasks) || 0,
    spend: Number(row.spend) || 0,
    success: Number(row.success) || 0,
    failed: Number(row.failed) || 0,
  }
}
function usageSummary(partnerId: number | null) {
  return {
    today: usageWindow(partnerId, "date(created_at) = date('now')"),
    last7Days: usageWindow(partnerId, "created_at >= datetime('now', '-7 days')"),
    last30Days: usageWindow(partnerId, "created_at >= datetime('now', '-30 days')"),
  }
}
function usageByModel(partnerId: number) {
  return db.prepare(
    `SELECT model, COUNT(*) AS tasks,
            COALESCE(SUM(CASE WHEN refunded = 0 THEN charge_amount ELSE 0 END), 0) AS spend
       FROM arkx_api_task
      WHERE partner_id = ? AND created_at >= datetime('now', '-30 days')
      GROUP BY model ORDER BY tasks DESC, model ASC`,
  ).all(partnerId)
}

// ── Akun portal mandiri (terpisah dari member) ──────────────────────────────
// Token portal ditandatangani secret turunan BERBEDA dari JWT member dan
// membawa claim kind='arkx_portal', jadi token portal ditolak route member
// (authenticateToken) dan token member ditolak sebagai sesi portal.
// Password bcrypt cost 10, sama dengan auth member. Refresh token disimpan
// sebagai hash SHA-256 dan dirotasi tiap refresh.
function portalJwtSecret(): string {
  const base = process.env.ARKX_PORTAL_JWT_SECRET || process.env.JWT_SECRET
  if (!base) throw new Error('JWT_SECRET env var is required')
  return process.env.ARKX_PORTAL_JWT_SECRET ? base : `${base}-arkx-portal`
}
function portalRefreshSecret(): string {
  return `${portalJwtSecret()}-refresh`
}
const PORTAL_ACCESS_EXPIRES = '15m'
const PORTAL_REFRESH_EXPIRES = '7d'
// Hash dummy supaya login username tak dikenal tetap membayar biaya bcrypt.
const DUMMY_BCRYPT_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy'

interface PortalAccountRow {
  id: number
  username: string
  email: string
  password: string
  name: string
  refresh_token_hash: string | null
  refresh_expires: string | null
  reset_token_hash?: string | null
  reset_expires?: string | null
  created_at: string
}

function publicAccount(a: PortalAccountRow) {
  return { id: a.id, username: a.username, email: a.email, name: a.name }
}

function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}

function issuePortalTokens(account: PortalAccountRow) {
  const token = jwt.sign(
    { sub: account.id, kind: 'arkx_portal', username: account.username, email: account.email },
    portalJwtSecret(),
    { expiresIn: PORTAL_ACCESS_EXPIRES, jwtid: crypto.randomUUID() },
  )
  const refreshToken = jwt.sign(
    { sub: account.id, kind: 'arkx_portal_refresh' },
    portalRefreshSecret(),
    { expiresIn: PORTAL_REFRESH_EXPIRES, jwtid: crypto.randomUUID() },
  )
  const refreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  db.prepare('UPDATE arkx_api_account SET refresh_token_hash = ?, refresh_expires = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(hashRefreshToken(refreshToken), refreshExpires, account.id)
  return { token, refreshToken }
}

function clientIp(req: Request): string {
  // Tanpa trust proxy: alamat socket adalah satu-satunya sumber tepercaya.
  // XFF hanya dipakai (entri terakhir, yang ditambahkan nginx lokal) bila
  // socket loopback/private — lihat resolveArkxClientIp.
  const remote = (req as any).socket?.remoteAddress || (req as any).connection?.remoteAddress || ''
  return resolveArkxClientIp(remote, req.headers?.['x-forwarded-for'])
}

function idempotencyKeyOf(req: Request): string | null {
  const raw = req.headers?.['idempotency-key']
  const value = String(Array.isArray(raw) ? raw[0] : raw || '').trim().slice(0, 200)
  return value || null
}

// Identitas dashboard: sesi portal ATAU sesi member lama. Keduanya memetakan
// ke satu baris partner; tidak ada jalur portal -> member.
interface ArkxIdentity {
  type: 'portal' | 'member'
  account?: PortalAccountRow
  userId?: number
}
interface ArkxIdentityRequest extends Request {
  arkxIdentity?: ArkxIdentity
}

function authenticatePartner(req: ArkxIdentityRequest, res: ExpressResponse, next: NextFunction) {
  const authHeader = req.headers['authorization']
  const token = authHeader && authHeader.split(' ')[1]
  if (!token) return res.status(401).json({ success: false, code: 'TOKEN_REQUIRED', error: 'Access token required' })
  // 1) Sesi portal.
  try {
    const decoded = jwt.verify(token, portalJwtSecret()) as unknown as { sub: number; kind: string }
    if (decoded.kind === 'arkx_portal') {
      const account = db.prepare('SELECT * FROM arkx_api_account WHERE id = ?').get(decoded.sub) as
        | PortalAccountRow
        | undefined
      if (!account) return res.status(401).json({ success: false, code: 'INVALID_TOKEN', error: 'Invalid or expired token' })
      req.arkxIdentity = { type: 'portal', account }
      return next()
    }
  } catch {
    // Bukan token portal; coba sesi member di bawah.
  }
  // 2) Sesi member lama (partner yang terhubung ke users).
  try {
    const secret = process.env.JWT_SECRET
    if (!secret) throw new Error('JWT_SECRET env var is required')
    const decoded = jwt.verify(token, secret) as { id: number; kind?: string }
    if (decoded.kind === 'arkx_portal' || decoded.kind === 'arkx_portal_refresh' || !decoded.id) {
      return res.status(401).json({ success: false, code: 'INVALID_TOKEN', error: 'Invalid or expired token' })
    }
    ;(req as any).user = decoded
    req.arkxIdentity = { type: 'member', userId: decoded.id }
    return next()
  } catch {
    return res.status(401).json({ success: false, code: 'INVALID_TOKEN', error: 'Invalid or expired token' })
  }
}

function identityPartner(req: ArkxIdentityRequest): ArkxPartnerRow | undefined {
  const identity = req.arkxIdentity!
  return identity.type === 'portal'
    ? partnerForAccount(identity.account!.id)
    : partnerForUser(identity.userId!)
}

function validateApplication(body: any): { error: string } | { fields: {
  platformType: string; estimated: string; platformName: string; platformUrl: string; picContact: string; integrationPlan: string
} } {
  const platformType = String(body?.platformType || '').trim()
  const estimated = String(body?.estimatedRendersPerDay || '').trim()
  const platformName = String(body?.platformName || '').trim().slice(0, 120)
  const platformUrl = String(body?.platformUrl || '').trim().slice(0, 300)
  const picContact = String(body?.picContact || '').trim().slice(0, 120)
  const integrationPlan = String(body?.integrationPlan || '').trim().slice(0, 2000)
  if (!(ARKX_API_PLATFORM_TYPES as readonly string[]).includes(platformType)) return { error: 'Jenis platform tidak valid.' }
  if (!(ARKX_API_ESTIMATED_RENDERS as readonly string[]).includes(estimated)) return { error: 'Estimasi render per hari tidak valid.' }
  if (platformName.length < 2) return { error: 'Nama bot/web wajib diisi.' }
  if (!platformUrl) return { error: 'Link/handle bot atau web wajib diisi.' }
  if (picContact.length < 3) return { error: 'Kontak PIC (Telegram/WhatsApp) wajib diisi.' }
  return { fields: { platformType, estimated, platformName, platformUrl, picContact, integrationPlan } }
}

// ── Router portal/admin/publik ──────────────────────────────────────────────
const router = express.Router()

router.get('/catalogue', (_req, res) => {
  res.json({
    success: true,
    currency: 'IDR',
    minTopup: ARKX_API_MIN_TOPUP,
    firstTopupMin: ARKX_API_FIRST_TOPUP_MIN,
    firstTopupDeduction: ARKX_API_FIRST_TOPUP_DEDUCTION,
    topupPresets: [...ARKX_API_TOPUP_PRESETS],
    nexabotUnlimitedPackage: {
      price: ARKX_API_NEXABOT_UNLIMITED_PRICE,
      days: ARKX_API_NEXABOT_UNLIMITED_DAYS,
      scope: 'nexabot',
    },
    models: arkxApiCatalogue().map((m) => ({
      id: m.id,
      label: m.label,
      category: m.category,
      provider: m.provider,
      kind: m.kind,
      resolution: m.resolution,
      maxDurationSeconds: m.maxDurationSeconds,
      aspectRatios: m.aspectRatios,
      modes: m.modes ? [...m.modes] : undefined,
      options: m.options ? [...m.options] : undefined,
      price: m.price,
      status: m.status,
    })),
  })
})

// Register akun portal + pengajuan partner sekaligus. Akun langsung bisa
// login untuk melihat status, tapi key/topup/generate menunggu approval admin.
router.post('/portal/register', async (req, res) => {
  const username = String(req.body?.username || '').trim()
  const email = String(req.body?.email || '').trim().toLowerCase()
  const password = String(req.body?.password || '')
  const name = String(req.body?.name || '').trim().slice(0, 80)
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Username 3-32 karakter: huruf, angka, titik, strip, atau underscore.')
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Email tidak valid.')
  }
  if (password.length < 8 || password.length > 128) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Password minimal 8 karakter.')
  }
  const application = validateApplication(req.body)
  if ('error' in application) return structuredError(res, 400, 'VALIDATION_ERROR', application.error)

  const ip = clientIp(req)
  db.prepare("DELETE FROM register_attempts WHERE created_at < datetime('now', '-1 hour')").run()
  const attempts = db.prepare(
    "SELECT COUNT(*) AS c FROM register_attempts WHERE ip = ? AND created_at >= datetime('now', '-1 hour')",
  ).get(ip) as { c: number }
  if (attempts.c >= 5) {
    return structuredError(res, 429, 'RATE_LIMITED', 'Terlalu banyak percobaan daftar dari IP ini (maks 5/jam). Coba lagi nanti.')
  }
  db.prepare('INSERT INTO register_attempts (ip) VALUES (?)').run(ip)

  const duplicate = db.prepare(
    'SELECT id FROM arkx_api_account WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE',
  ).get(username, email)
  if (duplicate) {
    return structuredError(res, 409, 'ACCOUNT_EXISTS', 'Username atau email sudah terdaftar di portal API. Silakan masuk.')
  }

  const hashedPassword = await bcrypt.hash(password, 10)
  const f = application.fields
  const created = db.transaction(() => {
    const accountInfo = db.prepare(
      'INSERT INTO arkx_api_account (username, email, password, name) VALUES (?, ?, ?, ?)',
    ).run(username, email, hashedPassword, name)
    const accountId = Number(accountInfo.lastInsertRowid)
    const partnerInfo = db.prepare(
      `INSERT INTO arkx_api_partner
         (account_id, platform_type, estimated_renders_per_day, platform_name, platform_url, pic_contact, integration_plan, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
    ).run(accountId, f.platformType, f.estimated, f.platformName, f.platformUrl, f.picContact, f.integrationPlan)
    const partnerId = Number(partnerInfo.lastInsertRowid)
    db.prepare('INSERT OR IGNORE INTO arkx_api_balance (partner_id, balance) VALUES (?, 0)').run(partnerId)
    return { accountId, partnerId }
  })()
  try {
    db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'info', 'admins')").run(
      'Pengajuan Partner ARKX API Baru',
      `${f.platformName} (${username}) mengajukan akun portal API reseller. Tinjau di Admin > Partner ARKX API.`,
    )
  } catch {
    // Notifikasi gagal tidak boleh menggagalkan pendaftaran.
  }
  const account = db.prepare('SELECT * FROM arkx_api_account WHERE id = ?').get(created.accountId) as PortalAccountRow
  const partner = partnerForAccount(created.accountId)!
  res.status(201).json({
    success: true,
    account: publicAccount(account),
    partner: publicPartner(partner),
    ...issuePortalTokens(account),
  })
})

router.post('/portal/login', async (req, res) => {
  const identifier = String(req.body?.identifier || req.body?.username || req.body?.email || '').trim().toLowerCase()
  const password = String(req.body?.password || '')
  if (!identifier || !password) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Username/email dan password wajib diisi.')
  }
  const ip = clientIp(req)
  const attemptKey = `portal:${identifier}`
  db.prepare("DELETE FROM login_attempts WHERE created_at < datetime('now', '-15 minutes')").run()
  const failures = db.prepare(
    "SELECT COUNT(*) AS c FROM login_attempts WHERE ip = ? AND email = ? AND created_at >= datetime('now', '-15 minutes')",
  ).get(ip, attemptKey) as { c: number }
  if (failures.c >= 5) {
    return structuredError(res, 429, 'RATE_LIMITED', 'Terlalu banyak percobaan login (5/15 menit). Coba lagi nanti.')
  }
  const account = db.prepare(
    'SELECT * FROM arkx_api_account WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE',
  ).get(identifier, identifier) as PortalAccountRow | undefined
  const valid = await bcrypt.compare(password, account?.password || DUMMY_BCRYPT_HASH)
  if (!account || !valid) {
    db.prepare('INSERT INTO login_attempts (ip, email) VALUES (?, ?)').run(ip, attemptKey)
    return structuredError(res, 401, 'INVALID_CREDENTIALS', 'Username/email atau password salah.')
  }
  const partner = partnerForAccount(account.id)
  res.json({
    success: true,
    account: publicAccount(account),
    partner: partner ? publicPartner(partner) : null,
    ...issuePortalTokens(account),
  })
})

// Lupa password portal: respons selalu sama agar email tidak bisa ditebak
// ada/tidak. Token reset disimpan sebagai hash SHA-256, berlaku 15 menit.
router.post('/portal/forgot-password', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  if (!email) return structuredError(res, 400, 'VALIDATION_ERROR', 'Email wajib diisi.')
  const ip = clientIp(req)
  const attemptKey = `portal-reset:${email}`
  db.prepare("DELETE FROM login_attempts WHERE created_at < datetime('now', '-15 minutes')").run()
  const attempts = db.prepare(
    "SELECT COUNT(*) AS c FROM login_attempts WHERE ip = ? AND email = ? AND created_at >= datetime('now', '-15 minutes')",
  ).get(ip, attemptKey) as { c: number }
  if (attempts.c >= 5) {
    return structuredError(res, 429, 'RATE_LIMITED', 'Terlalu banyak permintaan reset (5/15 menit). Coba lagi nanti.')
  }
  db.prepare('INSERT INTO login_attempts (ip, email) VALUES (?, ?)').run(ip, attemptKey)
  const account = db.prepare('SELECT * FROM arkx_api_account WHERE email = ? COLLATE NOCASE')
    .get(email) as PortalAccountRow | undefined
  if (!account) return res.json({ success: true })
  const token = crypto.randomBytes(32).toString('hex')
  const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString()
  db.prepare('UPDATE arkx_api_account SET reset_token_hash = ?, reset_expires = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(hashRefreshToken(token), expires, account.id)
  const link = `${appUrl()}/portal/reset-password?token=${token}`
  let sent = false
  try {
    const result = await sendEmail({
      to: account.email,
      subject: 'Reset Password Portal API — ARKXMotion Studio',
      text: `Halo ${account.name || account.username},\n\nKlik link berikut untuk mereset password akun portal API kamu:\n${link}\n\nLink berlaku 15 menit.\n— ARKXMotion Studio`,
      html: `<p>Halo <b>${account.name || account.username}</b>,</p><p>Klik tombol di bawah untuk mereset password akun portal API kamu:</p><p><a href="${link}" style="background:#E5A93B;color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Reset Password Portal</a></p><p>Atau buka link ini: <a href="${link}">${link}</a></p><p>Link berlaku 15 menit.</p>`,
    })
    sent = result.sent
  } catch (err: any) {
    console.error('Portal reset email error:', err.message)
  }
  const devResetLink = !sent && allowDevMailLink() ? link : null
  const supportLink = sent
    ? null
    : `https://wa.me/6285156207924?text=${encodeURIComponent(`Halo admin, saya belum menerima email reset password portal API untuk ${email}. Mohon bantu reset akun saya.`)}`
  res.json({ success: true, sent, ...(devResetLink ? { devResetLink } : {}), ...(supportLink ? { supportLink } : {}) })
})

router.post('/portal/reset-password', async (req, res) => {
  const token = String(req.body?.token || '')
  const password = String(req.body?.password || '')
  if (!token || !password) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Token dan password wajib diisi.')
  }
  if (password.length < 8) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Password minimal 8 karakter.')
  }
  const account = db.prepare('SELECT * FROM arkx_api_account WHERE reset_token_hash = ?')
    .get(hashRefreshToken(token)) as PortalAccountRow | undefined
  if (!account) return structuredError(res, 400, 'INVALID_TOKEN', 'Token reset tidak valid.')
  const expires = account.reset_expires ? new Date(account.reset_expires).getTime() : 0
  if (Date.now() > expires) {
    return structuredError(res, 400, 'INVALID_TOKEN', 'Token reset sudah kedaluwarsa. Minta ulang link baru.')
  }
  const hashed = await bcrypt.hash(password, 10)
  // Reset juga mencabut refresh token: semua sesi portal lama keluar.
  db.prepare(
    'UPDATE arkx_api_account SET password = ?, reset_token_hash = NULL, reset_expires = NULL, refresh_token_hash = NULL, refresh_expires = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
  ).run(hashed, account.id)
  res.json({ success: true, message: 'Password berhasil direset. Silakan masuk.' })
})

router.post('/portal/refresh', (req, res) => {
  const refreshToken = String(req.body?.refreshToken || '')
  if (!refreshToken) return structuredError(res, 400, 'VALIDATION_ERROR', 'Refresh token wajib diisi.')
  let payload: { sub: number; kind: string }
  try {
    payload = jwt.verify(refreshToken, portalRefreshSecret()) as unknown as { sub: number; kind: string }
  } catch {
    return structuredError(res, 401, 'INVALID_TOKEN', 'Refresh token tidak valid atau kedaluwarsa.')
  }
  if (payload.kind !== 'arkx_portal_refresh') {
    return structuredError(res, 401, 'INVALID_TOKEN', 'Refresh token tidak valid.')
  }
  const account = db.prepare('SELECT * FROM arkx_api_account WHERE id = ?').get(payload.sub) as
    | PortalAccountRow
    | undefined
  if (
    !account ||
    !account.refresh_token_hash ||
    account.refresh_token_hash !== hashRefreshToken(refreshToken) ||
    (account.refresh_expires && new Date(account.refresh_expires).getTime() < Date.now())
  ) {
    return structuredError(res, 401, 'INVALID_TOKEN', 'Refresh token tidak valid atau kedaluwarsa.')
  }
  res.json({ success: true, account: publicAccount(account), ...issuePortalTokens(account) })
})

router.post('/portal/logout', (req, res) => {
  const refreshToken = String(req.body?.refreshToken || '')
  if (refreshToken) {
    try {
      const payload = jwt.verify(refreshToken, portalRefreshSecret()) as unknown as { sub: number; kind: string }
      if (payload.kind === 'arkx_portal_refresh') {
        db.prepare('UPDATE arkx_api_account SET refresh_token_hash = NULL, refresh_expires = NULL WHERE id = ? AND refresh_token_hash = ?')
          .run(payload.sub, hashRefreshToken(refreshToken))
      }
    } catch {
      // Logout tetap berhasil walau token sudah tidak valid.
    }
  }
  res.json({ success: true })
})

router.get('/me', authenticatePartner, (req: ArkxIdentityRequest, res) => {
  const identity = req.arkxIdentity!
  const partner = identityPartner(req)
  const balance = partner ? ensureArkxApiBalanceForPartner(partner) : 0
  const keys = partner
    ? db.prepare(
        `SELECT id, name, prefix, last4, revoked_at, last_used_at, created_at
           FROM arkx_api_key WHERE partner_id = ? ORDER BY created_at DESC, id DESC`,
      ).all(partner.id)
    : []
  const tasks = partner
    ? (db.prepare('SELECT * FROM arkx_api_task WHERE partner_id = ? ORDER BY created_at DESC LIMIT 50').all(partner.id) as ArkxTaskRow[]).map(publicTask)
    : []
  const topups = partner
    ? db.prepare('SELECT * FROM arkx_api_topup WHERE partner_id = ? ORDER BY created_at DESC LIMIT 20').all(partner.id)
    : []
  const ledger = partner
    ? db.prepare(
        'SELECT id, task_id, topup_id, delta, balance_after, reason, note, created_at FROM arkx_api_ledger WHERE partner_id = ? ORDER BY created_at DESC, id DESC LIMIT 50',
      ).all(partner.id)
    : []
  const isFirstTopup = partner ? arkxApiIsFirstTopup(partner.id, partner.user_id) : true
  res.json({
    success: true,
    identity: identity.type,
    account: identity.type === 'portal' ? publicAccount(identity.account!) : null,
    partner: partner ? publicPartner(partner) : null,
    balance,
    currency: 'IDR',
    nexabotPackage: partner ? arkxNexabotPackagePayload(partner.id) : null,
    activeTasks: partner ? activeTaskCount(partner.id) : 0,
    usageSummary: partner ? usageSummary(partner.id) : null,
    usageByModel: partner ? usageByModel(partner.id) : [],
    keys,
    tasks,
    topups,
    ledger,
    isFirstTopup,
    firstTopupMin: ARKX_API_FIRST_TOPUP_MIN,
    firstTopupDeduction: ARKX_API_FIRST_TOPUP_DEDUCTION,
    minTopup: isFirstTopup ? ARKX_API_FIRST_TOPUP_MIN : ARKX_API_MIN_TOPUP,
    topupPresets: isFirstTopup ? [...ARKX_API_FIRST_TOPUP_PRESETS] : [...ARKX_API_TOPUP_PRESETS],
  })
})

router.post('/apply', authenticatePartner, (req: ArkxIdentityRequest, res) => {
  const identity = req.arkxIdentity!
  const application = validateApplication(req.body)
  if ('error' in application) return structuredError(res, 400, 'VALIDATION_ERROR', application.error)
  const f = application.fields
  const existing = identityPartner(req)
  if (existing && existing.status === 'approved') {
    return structuredError(res, 409, 'ALREADY_APPROVED', 'Akun partner kamu sudah disetujui.')
  }
  if (existing && existing.status === 'suspended') {
    return structuredError(res, 403, 'PARTNER_SUSPENDED', 'Akun partner sedang ditangguhkan. Hubungi admin ARKX.')
  }
  if (existing) {
    db.prepare(
      `UPDATE arkx_api_partner
          SET platform_type = ?, estimated_renders_per_day = ?, platform_name = ?,
              platform_url = ?, pic_contact = ?, integration_plan = ?,
              status = 'pending', admin_note = '', updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
    ).run(f.platformType, f.estimated, f.platformName, f.platformUrl, f.picContact, f.integrationPlan, existing.id)
  } else if (identity.type === 'portal') {
    db.prepare(
      `INSERT INTO arkx_api_partner
         (account_id, platform_type, estimated_renders_per_day, platform_name, platform_url, pic_contact, integration_plan, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
    ).run(identity.account!.id, f.platformType, f.estimated, f.platformName, f.platformUrl, f.picContact, f.integrationPlan)
  } else {
    db.prepare(
      `INSERT INTO arkx_api_partner
         (user_id, platform_type, estimated_renders_per_day, platform_name, platform_url, pic_contact, integration_plan, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
    ).run(identity.userId!, f.platformType, f.estimated, f.platformName, f.platformUrl, f.picContact, f.integrationPlan)
  }
  const partner = identityPartner(req)!
  ensureArkxApiBalanceForPartner(partner)
  res.status(existing ? 200 : 201).json({ success: true, partner: publicPartner(partner) })
})

function requireApprovedPartner(req: ArkxIdentityRequest, res: ExpressResponse): ArkxPartnerRow | null {
  const partner = identityPartner(req)
  if (!partner) {
    structuredError(res, 403, 'PARTNER_NOT_APPLIED', 'Ajukan akun partner dulu lewat portal.')
    return null
  }
  if (partner.status === 'pending') {
    structuredError(res, 403, 'PARTNER_PENDING', 'Pengajuan partner masih menunggu persetujuan admin.')
    return null
  }
  if (partner.status === 'rejected') {
    structuredError(res, 403, 'PARTNER_REJECTED', 'Pengajuan partner ditolak. Perbarui pengajuan atau hubungi admin.')
    return null
  }
  if (partner.status === 'suspended') {
    structuredError(res, 403, 'PARTNER_SUSPENDED', 'Akun partner sedang ditangguhkan. Hubungi admin ARKX.')
    return null
  }
  return partner
}

router.post('/keys', authenticatePartner, (req: ArkxIdentityRequest, res) => {
  const partner = requireApprovedPartner(req, res)
  if (!partner) return
  const name = String(req.body?.name || '').trim().slice(0, 80)
  // Idempotency: retry tidak membuat key kedua. Replay hanya info masked —
  // plaintext tidak pernah disimpan, jadi tidak bisa ditampilkan ulang.
  const { outcome } = executeArkxIdempotent(
    `partner:${partner.id}`,
    'POST /keys',
    idempotencyKeyOf(req),
    () => {
      const generated = generateArkxApiKey()
      const info = db.prepare(
        'INSERT INTO arkx_api_key (partner_id, user_id, name, key_hash, prefix, last4) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(partner.id, partner.user_id, name, generated.keyHash, generated.prefix, generated.last4)
      const keyInfo = {
        id: Number(info.lastInsertRowid),
        name,
        prefix: generated.prefix,
        last4: generated.last4,
      }
      return {
        status: 201,
        // Plaintext hanya ada di respons pertama ini, sekali.
        body: { success: true, key: { ...keyInfo, apiKey: generated.plaintext } },
        storedBody: { success: true, key: { ...keyInfo, apiKey: null } },
      }
    },
  )
  res.status(outcome!.status).json(outcome!.body)
})

router.post('/keys/:id/rotate', authenticatePartner, (req: ArkxIdentityRequest, res) => {
  const partner = requireApprovedPartner(req, res)
  if (!partner) return
  const old = db.prepare('SELECT * FROM arkx_api_key WHERE id = ? AND partner_id = ?').get(
    Number(req.params.id),
    partner.id,
  ) as { id: number; name: string; revoked_at: string | null } | undefined
  if (!old) return structuredError(res, 404, 'KEY_NOT_FOUND', 'API key tidak ditemukan.')
  // Endpoint idempotency memuat id key lama: retry rotate yang sama tidak
  // mencabut/membuat key lagi; replay masked tanpa plaintext.
  const { outcome } = executeArkxIdempotent(
    `partner:${partner.id}`,
    `POST /keys/${old.id}/rotate`,
    idempotencyKeyOf(req),
    () => {
      const generated = generateArkxApiKey()
      db.prepare('UPDATE arkx_api_key SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND revoked_at IS NULL').run(old.id)
      const info = db.prepare(
        'INSERT INTO arkx_api_key (partner_id, user_id, name, key_hash, prefix, last4) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(partner.id, partner.user_id, old.name, generated.keyHash, generated.prefix, generated.last4)
      const keyInfo = {
        id: Number(info.lastInsertRowid),
        name: old.name,
        prefix: generated.prefix,
        last4: generated.last4,
      }
      return {
        status: 201,
        body: { success: true, key: { ...keyInfo, apiKey: generated.plaintext } },
        storedBody: { success: true, key: { ...keyInfo, apiKey: null } },
      }
    },
  )
  res.status(outcome!.status).json(outcome!.body)
})

router.post('/keys/:id/revoke', authenticatePartner, (req: ArkxIdentityRequest, res) => {
  const partner = identityPartner(req)
  if (!partner) return structuredError(res, 404, 'KEY_NOT_FOUND', 'API key tidak ditemukan.')
  const info = db.prepare(
    'UPDATE arkx_api_key SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND partner_id = ? AND revoked_at IS NULL',
  ).run(Number(req.params.id), partner.id)
  if (info.changes === 0) {
    const exists = db.prepare('SELECT id FROM arkx_api_key WHERE id = ? AND partner_id = ?').get(Number(req.params.id), partner.id)
    if (!exists) return structuredError(res, 404, 'KEY_NOT_FOUND', 'API key tidak ditemukan.')
  }
  res.json({ success: true })
})

export const ARKX_MAX_PENDING_TOPUPS = 3

router.post('/topup', authenticatePartner, async (req: ArkxIdentityRequest, res) => {
  const partner = requireApprovedPartner(req, res)
  if (!partner) return
  const idemKey = idempotencyKeyOf(req)
  const replay = findArkxIdempotentReplay(`partner:${partner.id}`, 'POST /topup', idemKey)
  if (replay) return res.status(replay.status).json(replay.body)
  const amount = Math.floor(Number(req.body?.amount))
  // Selama belum ada top up approved, semua pengajuan adalah calon top up
  // pertama dan wajib >= Rp150rb — pending ganda tidak bisa menghindari
  // aturan ini, dan potongan Rp50rb hanya kena approval pertama.
  const isFirstTopup = arkxApiIsFirstTopup(partner.id, partner.user_id)
  const minTopup = isFirstTopup ? ARKX_API_FIRST_TOPUP_MIN : ARKX_API_MIN_TOPUP
  if (!Number.isFinite(amount) || amount < minTopup) {
    return structuredError(
      res,
      400,
      'VALIDATION_ERROR',
      isFirstTopup
        ? `Top up pertama minimum Rp${ARKX_API_FIRST_TOPUP_MIN.toLocaleString('id-ID')}, saldo masuk Rp${(ARKX_API_FIRST_TOPUP_MIN - ARKX_API_FIRST_TOPUP_DEDUCTION).toLocaleString('id-ID')} (nominal dikurangi Rp${ARKX_API_FIRST_TOPUP_DEDUCTION.toLocaleString('id-ID')}). Top up berikutnya minimum Rp${ARKX_API_MIN_TOPUP.toLocaleString('id-ID')} dan saldo masuk penuh.`
        : `Top up minimum Rp${ARKX_API_MIN_TOPUP.toLocaleString('id-ID')}.`,
    )
  }
  if (amount > ARKX_API_TOPUP_MAX) {
    return structuredError(res, 400, 'VALIDATION_ERROR', `Top up maksimum Rp${ARKX_API_TOPUP_MAX.toLocaleString('id-ID')}.`)
  }
  // Cap pending + insert baris + catatan idempotency (provisional) dalam satu
  // transaksi: retry bersamaan tidak bisa lolos cap atau membuat baris ganda.
  const created = db.transaction((): { topupId: number; creditAmount: number } | { capExceeded: true } | { replayStatus: number; replayBody: Record<string, unknown> } => {
    const again = findArkxIdempotentReplay(`partner:${partner.id}`, 'POST /topup', idemKey)
    if (again) return { replayStatus: again.status, replayBody: again.body }
    const pending = db.prepare(
      "SELECT COUNT(*) AS n FROM arkx_api_topup WHERE partner_id = ? AND status = 'pending'",
    ).get(partner.id) as { n: number }
    if (pending.n >= ARKX_MAX_PENDING_TOPUPS) return { capExceeded: true }
    ensureArkxApiBalanceForPartner(partner)
    const { unique_code, amount_total } = nextUniqueCode(amount)
    const creditAmount = isFirstTopup ? amount - ARKX_API_FIRST_TOPUP_DEDUCTION : amount_total
    const info = db.prepare(
      'INSERT INTO arkx_api_topup (partner_id, user_id, amount, credit_amount, is_first_topup, unique_code, amount_total) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(partner.id, partner.user_id, amount, creditAmount, isFirstTopup ? 1 : 0, unique_code, amount_total)
    const topupId = Number(info.lastInsertRowid)
    const topup = db.prepare('SELECT * FROM arkx_api_topup WHERE id = ?').get(topupId)
    storeArkxIdempotentResponse(`partner:${partner.id}`, 'POST /topup', idemKey, {
      status: 201,
      body: { success: true, isFirstTopup, creditAmount, topup, qris: null },
    })
    return { topupId, creditAmount }
  })()
  if ('replayStatus' in created) return res.status(created.replayStatus).json(created.replayBody)
  if ('capExceeded' in created) {
    return structuredError(
      res,
      429,
      'TOO_MANY_PENDING_TOPUPS',
      `Maksimal ${ARKX_MAX_PENDING_TOPUPS} top up pending. Selesaikan atau tunggu salah satu diproses dulu.`,
    )
  }
  const velianpay = await createVelianpayPayment({
    refTable: 'arkx_api_topup',
    refId: created.topupId,
    // velianpay_payment.user_id NOT NULL tanpa FK; 0 = akun portal non-member.
    userId: partner.user_id ?? 0,
    baseAmount: amount,
    description: 'Top up saldo ARKX API',
  })
  const topup = db.prepare('SELECT * FROM arkx_api_topup WHERE id = ?').get(created.topupId)
  const body = {
    success: true,
    isFirstTopup,
    creditAmount: created.creditAmount,
    topup,
    qris: velianpay
      ? {
          checkoutUrl: velianpay.checkout_url,
          payableAmount: velianpay.payable_amount,
          uniqueCode: velianpay.unique_code,
          qrisImage: velianpay.qris_image,
          checkoutExpiresAt: velianpay.expires_at,
        }
      : null,
  }
  // Perbarui catatan replay dengan respons final (termasuk QRIS).
  updateArkxIdempotentResponse(`partner:${partner.id}`, 'POST /topup', idemKey, { status: 201, body })
  res.status(201).json(body)
})

router.get('/topups/mine', authenticatePartner, (req: ArkxIdentityRequest, res) => {
  const partner = identityPartner(req)
  const topups = partner
    ? db.prepare('SELECT * FROM arkx_api_topup WHERE partner_id = ? ORDER BY created_at DESC LIMIT 20').all(partner.id)
    : []
  res.json({ success: true, topups, balance: partner ? ensureArkxApiBalanceForPartner(partner) : 0 })
})

/**
 * Unduh hasil task milik partner sendiri dari dashboard portal (auth sesi
 * portal/member, bukan API key). Hasil ARKX Nxbot dikirim bersih watermark
 * lewat helper yang sama dengan endpoint eksternal; provider lain di-redirect.
 */
router.get('/tasks/:id/download', authenticatePartner, async (req: ArkxIdentityRequest, res) => {
  const partner = identityPartner(req)
  if (!partner) return structuredError(res, 401, 'UNAUTHORIZED', 'Sesi tidak valid.')
  const task = arkxTaskForPartner(String(req.params.id), partner.id)
  if (!task) return structuredError(res, 404, 'TASK_NOT_FOUND', 'Task tidak ditemukan.')
  const refreshed = await refreshTaskFromUpstream(task)
  if (refreshed.status !== 'success') {
    return structuredError(res, 409, 'RESULT_NOT_READY', 'Hasil belum siap diunduh.', { task_id: refreshed.id, status: refreshed.status })
  }
  if (refreshed.provider === 'nexabot') {
    try {
      const terkirim = await kirimHasilNexabotBersih(res, refreshed)
      if (terkirim) return
    } catch (e: any) {
      if (!res.headersSent) {
        return structuredError(res, 502, 'UPSTREAM_UNAVAILABLE', 'Gagal mengambil hasil dari mesin render. Coba lagi sebentar lagi.')
      }
      return res.destroy()
    }
    return structuredError(res, 409, 'RESULT_NOT_READY', 'Hasil belum siap diunduh.', { task_id: refreshed.id, status: refreshed.status })
  }
  if (refreshed.result_url) return res.redirect(302, refreshed.result_url)
  return structuredError(res, 409, 'RESULT_NOT_READY', 'Hasil belum siap diunduh.', { task_id: refreshed.id, status: refreshed.status })
})

router.post('/package/nexabot-unlimited', authenticatePartner, (req: ArkxIdentityRequest, res) => {
  const partner = requireApprovedPartner(req, res)
  if (!partner) return
  const { outcome } = executeArkxIdempotent(
    `partner:${partner.id}`,
    'POST /package/nexabot-unlimited',
    idempotencyKeyOf(req),
    () => {
      const bought = buyArkxNexabotPackage(partner)
      if (!bought) return null
      return {
        status: 201,
        body: {
          success: true,
          balance: bought.balance,
          extended: bought.extended,
          nexabotPackage: arkxNexabotPackagePayload(partner.id),
        },
      }
    },
  )
  if (!outcome) {
    return structuredError(
      res,
      402,
      'INSUFFICIENT_BALANCE',
      `Saldo tidak cukup untuk paket unlimited ARKX Nxbot (${ARKX_API_NEXABOT_UNLIMITED_PRICE.toLocaleString('id-ID')} rupiah / ${ARKX_API_NEXABOT_UNLIMITED_DAYS} hari). Top up saldo dulu lewat dashboard.`,
    )
  }
  res.status(outcome.status).json(outcome.body)
})

// ── Admin review ─────────────────────────────────────────────────────────────

router.get('/admin/summary', authenticateToken, requireAdmin, (_req, res) => {
  const byStatus = db.prepare(
    'SELECT status, COUNT(*) AS n FROM arkx_api_partner GROUP BY status',
  ).all() as { status: string; n: number }[]
  const partnersByStatus: Record<string, number> = { pending: 0, approved: 0, rejected: 0, suspended: 0 }
  for (const row of byStatus) partnersByStatus[row.status] = Number(row.n) || 0
  const activePackages = db.prepare(
    `SELECT COUNT(DISTINCT partner_id) AS n FROM arkx_api_package
      WHERE datetime(expires_at) > datetime('now')`,
  ).get() as { n: number }
  const topup = db.prepare(
    `SELECT COALESCE(SUM(amount_total), 0) AS revenue,
            COALESCE(SUM(credit_amount), 0) AS credited,
            COUNT(*) AS n
       FROM arkx_api_topup WHERE status = 'approved'`,
  ).get() as { revenue: number; credited: number; n: number }
  const wallet = db.prepare(
    'SELECT COALESCE(SUM(balance), 0) AS outstanding FROM arkx_api_balance',
  ).get() as { outstanding: number }
  const pkg = db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS revenue, COALESCE(SUM(CASE WHEN amount > 0 THEN 1 ELSE 0 END), 0) AS n FROM arkx_api_package',
  ).get() as { revenue: number; n: number }
  const totals = db.prepare(
    `SELECT COUNT(*) AS tasks,
            COALESCE(SUM(CASE WHEN refunded = 0 THEN charge_amount ELSE 0 END), 0) AS spend,
            COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failures,
            COALESCE(SUM(refunded), 0) AS refunds,
            COALESCE(SUM(CASE WHEN refunded = 1 THEN charge_amount ELSE 0 END), 0) AS refund_amount
       FROM arkx_api_task`,
  ).get() as { tasks: number; spend: number; failures: number; refunds: number; refund_amount: number }
  res.json({
    success: true,
    partnersByStatus,
    partnersTotal: Object.values(partnersByStatus).reduce((a, b) => a + b, 0),
    activePackages: Number(activePackages.n) || 0,
    topupRevenue: Number(topup.revenue) || 0,
    topupCredited: Number(topup.credited) || 0,
    topupsApproved: Number(topup.n) || 0,
    packageRevenue: Number(pkg.revenue) || 0,
    packagePurchases: Number(pkg.n) || 0,
    walletOutstanding: Number(wallet.outstanding) || 0,
    usageSummary: usageSummary(null),
    tasksTotal: Number(totals.tasks) || 0,
    spendTotal: Number(totals.spend) || 0,
    failuresTotal: Number(totals.failures) || 0,
    refundsTotal: Number(totals.refunds) || 0,
    refundAmountTotal: Number(totals.refund_amount) || 0,
  })
})

function adminPartnerRow(partnerId: number) {
  return db.prepare(
    `SELECT p.*,
            u.email AS user_email, u.name AS user_name,
            a.username AS account_username, a.email AS account_email, a.name AS account_name,
            CASE WHEN p.account_id IS NOT NULL THEN 'portal' ELSE 'member' END AS source,
            COALESCE(b.balance, 0) AS balance,
            (SELECT MAX(expires_at) FROM arkx_api_package WHERE partner_id = p.id) AS nexabot_package_expires_at
       FROM arkx_api_partner p
       LEFT JOIN users u ON u.id = p.user_id
       LEFT JOIN arkx_api_account a ON a.id = p.account_id
       LEFT JOIN arkx_api_balance b ON b.partner_id = p.id
      WHERE p.id = ?`,
  ).get(partnerId) as (ArkxPartnerRow & Record<string, unknown>) | undefined
}

router.get('/admin/partners/:id', authenticateToken, requireAdmin, (req, res) => {
  const partner = adminPartnerRow(Number(req.params.id))
  if (!partner) return structuredError(res, 404, 'PARTNER_NOT_FOUND', 'Partner tidak ditemukan.')
  const keys = db.prepare(
    `SELECT id, name, prefix, last4, revoked_at, last_used_at, created_at
       FROM arkx_api_key WHERE partner_id = ? ORDER BY created_at DESC, id DESC`,
  ).all(partner.id)
  const tasks = (db.prepare(
    'SELECT * FROM arkx_api_task WHERE partner_id = ? ORDER BY created_at DESC LIMIT 50',
  ).all(partner.id) as ArkxTaskRow[]).map(publicTask)
  const topups = db.prepare(
    'SELECT * FROM arkx_api_topup WHERE partner_id = ? ORDER BY created_at DESC LIMIT 20',
  ).all(partner.id)
  const ledger = db.prepare(
    `SELECT id, task_id, topup_id, delta, balance_after, reason, note, created_at
       FROM arkx_api_ledger WHERE partner_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`,
  ).all(partner.id)
  res.json({
    success: true,
    partner,
    nexabotPackage: arkxNexabotPackagePayload(partner.id),
    activeTasks: activeTaskCount(partner.id),
    usageSummary: usageSummary(partner.id),
    usageByModel: usageByModel(partner.id),
    keys,
    tasks,
    topups,
    ledger,
  })
})

router.post('/admin/partners/:id/balance-adjust', authenticateToken, requireAdmin, (req, res) => {
  const partner = db.prepare('SELECT * FROM arkx_api_partner WHERE id = ?').get(Number(req.params.id)) as
    | ArkxPartnerRow
    | undefined
  if (!partner) return structuredError(res, 404, 'PARTNER_NOT_FOUND', 'Partner tidak ditemukan.')
  const actor = `admin:${(req as any).user.id}`
  const endpoint = `POST /admin/partners/${partner.id}/balance-adjust`
  const replay = findArkxIdempotentReplay(actor, endpoint, idempotencyKeyOf(req))
  if (replay) return res.status(replay.status).json(replay.body)
  const amount = Math.floor(Number(req.body?.amount))
  const reason = String(req.body?.reason || '').trim().slice(0, 500)
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 5000000) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Nominal penyesuaian harus bilangan bukan nol, maks Rp5.000.000.')
  }
  if (reason.length < 3) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Alasan penyesuaian wajib diisi untuk audit.')
  }
  const { outcome } = executeArkxIdempotent(actor, endpoint, idempotencyKeyOf(req), () => {
    ensureArkxApiBalanceForPartner(partner)
    const updated = db.prepare(
      `UPDATE arkx_api_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP
        WHERE partner_id = ? AND balance + ? >= 0`,
    ).run(amount, partner.id, amount)
    if (updated.changes === 0) return null
    const balance = ensureArkxApiBalanceForPartner(partner)
    db.prepare(
      `INSERT INTO arkx_api_ledger (user_id, partner_id, delta, balance_after, reason, note)
       VALUES (?, ?, ?, ?, 'admin_adjustment', ?)`,
    ).run(partner.user_id, partner.id, amount, balance, reason)
    return { status: 200, body: { success: true, balance } }
  })
  if (!outcome) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Penyesuaian membuat saldo negatif. Kurangi nominalnya.')
  }
  res.status(outcome.status).json(outcome.body)
})

router.post('/admin/partners/:id/package', authenticateToken, requireAdmin, (req, res) => {
  const partner = db.prepare('SELECT * FROM arkx_api_partner WHERE id = ?').get(Number(req.params.id)) as
    | ArkxPartnerRow
    | undefined
  if (!partner) return structuredError(res, 404, 'PARTNER_NOT_FOUND', 'Partner tidak ditemukan.')
  const actor = `admin:${(req as any).user.id}`
  const endpoint = `POST /admin/partners/${partner.id}/package`
  const replay = findArkxIdempotentReplay(actor, endpoint, idempotencyKeyOf(req))
  if (replay) return res.status(replay.status).json(replay.body)
  const action = String(req.body?.action || '')
  if (!['grant', 'extend', 'revoke'].includes(action)) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Aksi paket harus grant, extend, atau revoke.')
  }
  if (action !== 'revoke') {
    const daysCheck = Math.floor(Number(req.body?.days ?? ARKX_API_NEXABOT_UNLIMITED_DAYS))
    if (!Number.isFinite(daysCheck) || daysCheck < 1 || daysCheck > 365) {
      return structuredError(res, 400, 'VALIDATION_ERROR', 'Durasi paket grant harus 1-365 hari.')
    }
  }
  const { outcome } = executeArkxIdempotent(actor, endpoint, idempotencyKeyOf(req), () => {
    if (action === 'revoke') {
      const nowIso = new Date().toISOString()
      db.prepare(
        "UPDATE arkx_api_package SET expires_at = ? WHERE partner_id = ? AND datetime(expires_at) > datetime('now')",
      ).run(nowIso, partner.id)
      const balance = ensureArkxApiBalanceForPartner(partner)
      db.prepare(
        `INSERT INTO arkx_api_ledger (user_id, partner_id, delta, balance_after, reason, note)
         VALUES (?, ?, 0, ?, 'package_grant', 'Paket unlimited ARKX Nxbot dicabut admin')`,
      ).run(partner.user_id, partner.id, balance)
    } else {
      const days = Math.floor(Number(req.body?.days ?? ARKX_API_NEXABOT_UNLIMITED_DAYS))
      const now = new Date()
      const current = arkxNexabotPackageActive(partner.id, now)
      const base = current ? new Date(current.expires_at).getTime() : now.getTime()
      const expiresAt = new Date(base + days * 24 * 60 * 60 * 1000).toISOString()
      db.prepare(
        `INSERT INTO arkx_api_package (partner_id, user_id, amount, days, started_at, expires_at)
         VALUES (?, ?, 0, ?, ?, ?)`,
      ).run(partner.id, partner.user_id, days, now.toISOString(), expiresAt)
      const balance = ensureArkxApiBalanceForPartner(partner)
      db.prepare(
        `INSERT INTO arkx_api_ledger (user_id, partner_id, delta, balance_after, reason, note)
         VALUES (?, ?, 0, ?, 'package_grant', ?)`,
      ).run(partner.user_id, partner.id, balance, `Paket unlimited ARKX Nxbot diberikan admin ${days} hari`)
    }
    return { status: 200, body: { success: true, nexabotPackage: arkxNexabotPackagePayload(partner.id) } }
  })
  res.status(outcome!.status).json(outcome!.body)
})

router.post('/admin/partners/:id/keys/:keyId/revoke', authenticateToken, requireAdmin, (req, res) => {
  const info = db.prepare(
    'UPDATE arkx_api_key SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND partner_id = ? AND revoked_at IS NULL',
  ).run(Number(req.params.keyId), Number(req.params.id))
  if (info.changes === 0) {
    const exists = db.prepare('SELECT id FROM arkx_api_key WHERE id = ? AND partner_id = ?')
      .get(Number(req.params.keyId), Number(req.params.id))
    if (!exists) return structuredError(res, 404, 'KEY_NOT_FOUND', 'API key tidak ditemukan.')
  }
  res.json({ success: true })
})

router.get('/admin/partners', authenticateToken, requireAdmin, (req, res) => {
  const status = String(req.query.status || '').trim()
  const q = String(req.query.q || '').trim().toLowerCase()
  const baseSql = `SELECT p.*,
                u.email AS user_email, u.name AS user_name,
                a.username AS account_username, a.email AS account_email, a.name AS account_name,
                CASE WHEN p.account_id IS NOT NULL THEN 'portal' ELSE 'member' END AS source,
                COALESCE(b.balance, 0) AS balance,
                (SELECT MAX(expires_at) FROM arkx_api_package WHERE partner_id = p.id) AS nexabot_package_expires_at
           FROM arkx_api_partner p
           LEFT JOIN users u ON u.id = p.user_id
           LEFT JOIN arkx_api_account a ON a.id = p.account_id
           LEFT JOIN arkx_api_balance b ON b.partner_id = p.id`
  const conditions: string[] = []
  const params: unknown[] = []
  if (status) {
    conditions.push('p.status = ?')
    params.push(status)
  }
  if (q) {
    conditions.push(`(LOWER(p.platform_name) LIKE ? OR LOWER(p.platform_url) LIKE ?
      OR LOWER(p.pic_contact) LIKE ? OR LOWER(COALESCE(a.username, '')) LIKE ?
      OR LOWER(COALESCE(a.email, '')) LIKE ? OR LOWER(COALESCE(u.email, '')) LIKE ?
      OR LOWER(COALESCE(u.name, '')) LIKE ?)`)
    const like = `%${q}%`
    params.push(like, like, like, like, like, like, like)
  }
  const rows = db.prepare(
    `${baseSql}${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''} ORDER BY p.created_at DESC`,
  ).all(...params)
  res.json({ success: true, partners: rows })
})

router.post('/admin/partners/:id/:action', authenticateToken, requireAdmin, (req, res) => {
  const action = String(req.params.action)
  const nextStatus = { approve: 'approved', reject: 'rejected', suspend: 'suspended' }[action]
  if (!nextStatus) return structuredError(res, 400, 'VALIDATION_ERROR', 'Aksi tidak valid.')
  const partner = db.prepare('SELECT * FROM arkx_api_partner WHERE id = ?').get(Number(req.params.id)) as
    | ArkxPartnerRow
    | undefined
  if (!partner) return structuredError(res, 404, 'PARTNER_NOT_FOUND', 'Partner tidak ditemukan.')
  const adminNote = String(req.body?.adminNote || '').trim().slice(0, 500)
  const concurrentLimitRaw = Math.floor(Number(req.body?.concurrentLimit))
  // Slot Motion Control minimal 12; admin boleh menaikkan sampai 20.
  const concurrentLimit =
    Number.isFinite(concurrentLimitRaw) && concurrentLimitRaw >= 1
      ? Math.min(ARKX_API_MAX_CONCURRENT_LIMIT, Math.max(ARKX_API_MIN_CONCURRENT_LIMIT, concurrentLimitRaw))
      : Math.max(ARKX_API_MIN_CONCURRENT_LIMIT, partner.concurrent_limit)
  db.prepare(
    `UPDATE arkx_api_partner
        SET status = ?, admin_note = ?, concurrent_limit = ?, reviewed_by = ?,
            reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
  ).run(nextStatus, adminNote, concurrentLimit, (req as any).user.id, partner.id)
  ensureArkxApiBalanceForPartner(partner)
  if (partner.user_id) {
    try {
      db.prepare("INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, 'info', 'users', ?)").run(
        nextStatus === 'approved' ? 'Akun partner ARKX API disetujui' : 'Status akun partner ARKX API berubah',
        nextStatus === 'approved'
          ? 'Kamu bisa membuat API key dan top up saldo di Portal ARKX API.'
          : `Status partner: ${nextStatus}.${adminNote ? ` Catatan admin: ${adminNote}` : ''}`,
        partner.user_id,
      )
    } catch {
      // Notifikasi gagal tidak boleh menggagalkan review admin.
    }
  }
  const updated = db.prepare('SELECT * FROM arkx_api_partner WHERE id = ?').get(partner.id) as ArkxPartnerRow
  res.json({ success: true, partner: publicPartner(updated) })
})

export default router

// ── API eksternal /api/v1 ────────────────────────────────────────────────────
export const arkxApiExternalRoutes = express.Router()

// Reseller memanggil dari server/browser mereka sendiri: CORS terbuka untuk
// router ini saja, auth tetap API key. Mount sebelum CORS global di index.
arkxApiExternalRoutes.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key, Idempotency-Key')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
  if (req.method === 'OPTIONS') return res.status(204).end()
  next()
})
// Media ARKX Nxbot dikirim sebagai base64 data URI (termasuk sample clone
// voice maks 10 MB), jadi batas body lebih besar dari payload URL
// Motion Control.
arkxApiExternalRoutes.use(express.json({ limit: '16mb' }))

interface ArkxExternalRequest extends Request {
  arkxAuth?: ArkxKeyAuth
}

function externalAuth(req: ArkxExternalRequest, res: ExpressResponse, next: NextFunction) {
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()
  const headerKey = String(req.headers['x-api-key'] || '').trim()
  const result = authenticateArkxApiKey(bearer || headerKey)
  if (result.ok === false) return structuredError(res, result.status, result.code, result.error)
  req.arkxAuth = result.auth
  const limit = checkArkxRateLimit(`partner:${result.auth.partner.id}`, ARKX_API_RATE_LIMIT_PER_MINUTE)
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds))
    return structuredError(res, 429, 'RATE_LIMITED', 'Terlalu banyak permintaan. Coba lagi sebentar lagi.')
  }
  next()
}

arkxApiExternalRoutes.get('/models', externalAuth, (_req, res) => {
  res.json({
    success: true,
    currency: 'IDR',
    data: arkxApiCatalogue().map((m) => ({
      id: m.id,
      label: m.label,
      category: m.category,
      provider: m.provider,
      kind: m.kind,
      resolution: m.resolution,
      max_duration_seconds: m.maxDurationSeconds,
      aspect_ratios: m.aspectRatios,
      modes: m.modes ? [...m.modes] : undefined,
      options: m.options ? [...m.options] : undefined,
      price: m.price,
      status: m.status,
    })),
  })
})

arkxApiExternalRoutes.get('/user/balance', externalAuth, (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  reapStaleArkxApiTasks({ partnerId: auth.partner.id })
  res.json({
    success: true,
    balance: ensureArkxApiBalanceForPartner(auth.partner),
    currency: 'IDR',
    concurrent_limit: auth.partner.concurrent_limit,
    active_tasks: activeTaskCount(auth.partner.id),
    nexabot_unlimited_package: arkxNexabotPackagePayload(auth.partner.id),
  })
})

function upstreamBase(): string {
  return (process.env.DIRGHI_BASE || 'https://dirghi-studio.web.id').replace(/\/+$/, '')
}

async function submitUpstream(payload: Record<string, unknown>): Promise<
  | { ok: true; upstreamTaskId: string }
  | { ok: false; status: number; code: string; error: string; ambiguous?: boolean }
> {
  const key = masterKey('dirghi')
  if (!key) {
    // Belum ada request terkirim: penolakan pasti, refund aman.
    return { ok: false, status: 503, code: 'MODEL_UNAVAILABLE', error: 'Model sedang tidak tersedia. Saldo direfund.' }
  }
  let upstreamRes: Response
  let data: any
  try {
    upstreamRes = await fetchWithProviderRetry(
      `${upstreamBase()}/api/v1/video/generate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(payload),
      },
      { consuming: true, label: 'arkx-api-generate' },
    )
    data = await upstreamRes.json().catch(() => null)
  } catch {
    // Timeout/koneksi putus: task mungkin sudah dibuat upstream.
    return {
      ok: false, status: 502, code: 'SUBMIT_AMBIGUOUS', ambiguous: true,
      error: 'Submit ke mesin render belum terkonfirmasi (koneksi terputus). Task tetap diproses; saldo belum direfund dan akan direfund otomatis bila task tidak selesai.',
    }
  }
  const upstreamTaskId =
    data?.task_id ?? data?.taskId ?? data?.job_id ?? data?.id ??
    data?.data?.task_id ?? data?.data?.taskId ?? data?.data?.job_id ?? data?.data?.id
  const statusText = String(data?.status || data?.data?.status || '').toLowerCase()
  const accepted =
    data?.success === true || data?.data?.success === true ||
    ['success', 'processing', 'queued', 'pending'].includes(statusText)
  if (upstreamRes.status >= 200 && upstreamRes.status < 300 && accepted && upstreamTaskId) {
    return { ok: true, upstreamTaskId: String(upstreamTaskId) }
  }
  const explicitReject =
    data?.success === false || data?.data?.success === false ||
    ['failed', 'error', 'failure', 'rejected', 'cancelled', 'canceled', 'completed_with_error'].includes(statusText)
  const definiteHttpReject =
    upstreamRes.status >= 400 && upstreamRes.status < 500 && upstreamRes.status !== 408
  if (!explicitReject && !definiteHttpReject) {
    // 5xx/408 atau 2xx tak dikenal/tanpa task_id: mungkin diterima upstream.
    return {
      ok: false, status: 502, code: 'SUBMIT_AMBIGUOUS', ambiguous: true,
      error: 'Respons mesin render tidak lengkap sehingga penerimaan submit belum terkonfirmasi. Task tetap diproses; saldo belum direfund dan akan direfund otomatis bila task tidak selesai.',
    }
  }
  // Penolakan eksplisit sebelum task dibuat (termasuk HTTP 200 success:false):
  // refund, pesan aman tanpa detail operator.
  const hint = String(data?.hint || data?.data?.hint || '').trim()
  const message = String(data?.message || data?.error || data?.data?.message || data?.data?.error || '').trim()
  const safeMessage = /saldo|balance|api key|unauthorized|kredit/i.test(message)
    ? 'Model sedang tidak tersedia. Saldo direfund.'
    : message || 'Generate ditolak mesin render. Saldo direfund.'
  return {
    ok: false,
    status: upstreamRes.status === 429 ? 429 : 502,
    code: upstreamRes.status === 429 ? 'MODEL_BUSY' : 'GENERATE_REJECTED',
    error: hint && !/saldo|balance|api key/i.test(hint) ? `${safeMessage} ${hint}` : safeMessage,
  }
}

// Kepemilikan voice clone tercatat di task clone sukses partner ini
// (result_data.voice_id, penanda deleted sesudah hapus). Preset = voice
// upstream dengan isCloned === false, sama seperti filter daftar voice.
function ownVoiceIds(partnerId: number): Set<string> {
  const rows = db.prepare(
    "SELECT result_data FROM arkx_api_task WHERE partner_id = ? AND model = 'nexabot_voice_clone' AND status = 'success'",
  ).all(partnerId) as { result_data: string }[]
  const ids = new Set<string>()
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.result_data || '{}')
      if (parsed.voice_id && !parsed.deleted) ids.add(String(parsed.voice_id))
    } catch { /* abaikan baris rusak */ }
  }
  return ids
}

arkxApiExternalRoutes.post('/video/generate', externalAuth, async (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  reapStaleArkxApiTasks({ partnerId: auth.partner.id })
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
  const modelId = String(body.model || '').trim()
  const model = findArkxApiModel(modelId)
  if (!model) {
    return structuredError(res, 400, 'MODEL_NOT_AVAILABLE', 'Model tidak tersedia di ARKX API. Lihat GET /api/v1/models.')
  }
  const nexabotValidation = model.provider === 'nexabot'
    ? validateNexabotPayload(modelId, { ...body, model: modelId })
    : null
  const dirghiValidation = model.provider === 'nexabot'
    ? null
    : validateDirghiPayload({ ...body, model: modelId })
  if (nexabotValidation?.ok === false) {
    return structuredError(res, 400, 'VALIDATION_ERROR', nexabotValidation.error)
  }
  if (dirghiValidation?.ok === false) {
    return structuredError(res, 400, 'VALIDATION_ERROR', dirghiValidation.error)
  }
  const payload = dirghiValidation?.payload || {}
  const nexabot = nexabotValidation?.ok ? nexabotValidation.value : null

  const idempotencyKey = String(req.headers['idempotency-key'] || '').trim().slice(0, 120) || null
  if (idempotencyKey) {
    const existing = db.prepare(
      'SELECT * FROM arkx_api_task WHERE partner_id = ? AND idempotency_key = ?',
    ).get(auth.partner.id, idempotencyKey) as ArkxTaskRow | undefined
    if (existing) return res.json({ success: true, ...publicTask(existing), idempotent_replay: true })
  }

  // Isolasi voice clone: speaker_id ElevenLabs harus clone milik partner ini
  // atau preset upstream. Dicek SEBELUM charge; gagal tertutup bila daftar
  // preset tidak bisa diverifikasi.
  if (model.id === 'nexabot_elevenlabs' && nexabot) {
    const speakerId = String(nexabot.payload.speaker_id || '')
    if (!ownVoiceIds(auth.partner.id).has(speakerId)) {
      const voices = await listNexabotVoices()
      if (!voices) {
        return structuredError(res, 503, 'MODEL_UNAVAILABLE', 'Daftar voice sedang tidak tersedia. Saldo tidak dipotong.')
      }
      const preset = voices.find((v) => v.id === speakerId && v.isCloned === false)
      if (!preset) {
        return structuredError(
          res,
          403,
          'VOICE_NOT_ALLOWED',
          'speaker_id harus voice preset atau voice clone milik partner ini. Lihat GET /api/v1/nexabot/voices. Saldo tidak dipotong.',
        )
      }
    }
  }

  const generateLimit = checkArkxRateLimit(
    `partner:${auth.partner.id}:generate`,
    ARKX_API_GENERATE_RATE_LIMIT_PER_MINUTE,
  )
  if (!generateLimit.ok) {
    res.setHeader('Retry-After', String(generateLimit.retryAfterSeconds))
    return structuredError(res, 429, 'RATE_LIMITED', 'Terlalu banyak permintaan generate. Coba lagi sebentar lagi.')
  }
  if (activeTaskCount(auth.partner.id) >= auth.partner.concurrent_limit) {
    return structuredError(
      res,
      429,
      'CONCURRENCY_LIMIT',
      `Slot bersamaan penuh (${auth.partner.concurrent_limit}). Tunggu task aktif selesai.`,
    )
  }

  if (model.provider === 'nexabot' && nexabot) {
    const availability = nexabotAvailability(nexabot.kind)
    if (availability.ok === false) {
      if (availability.retryAfterSeconds) res.setHeader('Retry-After', String(availability.retryAfterSeconds))
      return structuredError(res, availability.status, availability.code, availability.error)
    }
  }

  const listPrice = arkxApiPrice(modelId)!
  // Paket unlimited hanya mencakup fitur ARKX Nxbot; Motion Control tetap
  // dipotong per generate walau paket aktif.
  const packageCovered = model.provider === 'nexabot' && !!arkxNexabotPackageActive(auth.partner.id)
  const price = packageCovered ? 0 : listPrice
  const taskId = `arkx_${crypto.randomUUID()}`
  const task = chargeArkxApiTask({
    taskId,
    partner: auth.partner,
    apiKeyId: auth.apiKeyId,
    model: modelId,
    provider: model.provider,
    upstreamKind: nexabot?.kind || '',
    packageCovered,
    price,
    idempotencyKey,
  })
  if (!task) {
    return structuredError(res, 402, 'INSUFFICIENT_BALANCE', 'Saldo ARKX API tidak cukup. Top up lewat dashboard portal.')
  }

  const submitted = model.provider === 'nexabot' && nexabot
    ? await submitNexabotFeature(nexabot)
    : await submitUpstream(payload)
  if (submitted.ok === false && submitted.ambiguous) {
    // Submit mungkin diterima upstream: JANGAN refund dan jangan anggap
    // gagal. Task tetap processing (slot terpakai) dengan detail jujur;
    // poll/reaper yang memutuskan hasil akhir + refund bila basi.
    db.prepare(
      "UPDATE arkx_api_task SET error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'processing'",
    ).run(submitted.error.slice(0, 500), taskId)
    const pending = arkxTaskForPartner(taskId, auth.partner.id)!
    return res.status(202).json({ success: true, ...publicTask(pending), code: 'SUBMIT_AMBIGUOUS' })
  }
  if (submitted.ok === false) {
    refundArkxApiTask(taskId, submitted.error)
    if ('retryAfterSeconds' in submitted && submitted.retryAfterSeconds) {
      res.setHeader('Retry-After', String(submitted.retryAfterSeconds))
    }
    return structuredError(res, submitted.status, submitted.code, submitted.error, { task_id: taskId, refunded: true })
  }
  const completed = 'completed' in submitted && submitted.completed
  db.prepare(
    `UPDATE arkx_api_task
        SET upstream_task_id = ?, upstream_account_id = ?, upstream_kind = ?,
            status = ?, result_url = ?, result_data = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
  ).run(
    submitted.upstreamTaskId,
    'accountId' in submitted ? submitted.accountId : '',
    'upstreamKind' in submitted ? submitted.upstreamKind : '',
    completed ? 'success' : 'processing',
    completed && 'resultUrl' in submitted ? submitted.resultUrl || '' : '',
    completed && 'resultData' in submitted && submitted.resultData
      ? JSON.stringify(submitted.resultData)
      : '',
    taskId,
  )
  const updated = arkxTaskForPartner(taskId, auth.partner.id)!
  res.status(202).json({ success: true, ...publicTask(updated) })
})

function taskAgeMs(task: ArkxTaskRow): number {
  const raw = String(task.created_at || '')
  const parsed = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`)
  return Number.isFinite(parsed) ? Date.now() - parsed : 0
}

function setTaskStatusDetail(task: ArkxTaskRow, detail: string): void {
  if (task.error === detail) return
  db.prepare(
    "UPDATE arkx_api_task SET error = ? WHERE id = ? AND status = 'processing'",
  ).run(detail.slice(0, 500), task.id)
}

async function refreshTaskFromUpstreamInner(task: ArkxTaskRow): Promise<ArkxTaskRow> {
  if (task.status !== 'processing' || !task.upstream_task_id) return task
  if (task.provider === 'nexabot') {
    const status = await fetchNexabotStatus(task.upstream_kind || 'job', task.upstream_task_id, task.upstream_account_id || '')
    if (status.state === 'success') {
      // Sukses ARKX Nxbot tanpa result_url tetap bisa diunduh lewat job id.
      db.prepare(
        `UPDATE arkx_api_task SET status = 'success', result_url = ?, error = '', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'processing'`,
      ).run(status.resultUrl, task.id)
    } else if (status.state === 'failed') {
      // Termasuk completed_with_error (dipetakan failed di arkxNexabot).
      refundArkxApiTask(task.id, status.error)
    } else if (status.state === 'unknown') {
      setTaskStatusDetail(task, `Status job upstream belum terbaca (${status.error}). Task tetap diproses; saldo akan direfund otomatis bila melewati batas waktu.`)
    }
    // Status tak dikenal: tetap processing sampai reaper.
    return db.prepare('SELECT * FROM arkx_api_task WHERE id = ?').get(task.id) as ArkxTaskRow
  }
  const key = masterKey('dirghi')
  if (!key) return task
  let data: any
  try {
    const upstreamRes = await fetchWithProviderRetry(
      `${upstreamBase()}/api/v1/video/status/${encodeURIComponent(task.upstream_task_id)}`,
      { headers: { Authorization: `Bearer ${key}` } },
      { consuming: false, label: 'arkx-api-status' },
    )
    data = await upstreamRes.json().catch(() => null)
    if (!upstreamRes.ok || !data) {
      if (upstreamRes.status === 404 && !task.error) {
        setTaskStatusDetail(task, 'Job upstream belum ditemukan. Task tetap diproses; saldo akan direfund otomatis bila melewati batas waktu.')
      }
      return db.prepare('SELECT * FROM arkx_api_task WHERE id = ?').get(task.id) as ArkxTaskRow
    }
  } catch {
    return task
  }
  const statusText = String(data?.status || data?.data?.status || '').toLowerCase()
  const resultUrl = String(
    data?.video_url || data?.download_url || data?.result_url ||
    data?.data?.video_url || data?.data?.download_url || data?.data?.result_url || '',
  ).trim()
  const upstreamSuccess =
    ['success', 'done', 'completed', 'succeeded'].includes(statusText) || data?.success === true
  if (upstreamSuccess && resultUrl) {
    db.prepare(
      `UPDATE arkx_api_task SET status = 'success', result_url = ?, error = '', updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'processing'`,
    ).run(resultUrl, task.id)
  } else if (['failed', 'error', 'failure', 'cancelled', 'canceled', 'completed_with_error'].includes(statusText)) {
    const message = String(data?.error || data?.message || data?.data?.error || 'Render gagal. Saldo direfund.')
    refundArkxApiTask(task.id, /saldo|balance|api key/i.test(message) ? 'Render gagal. Saldo direfund.' : message)
  } else if (upstreamSuccess && !resultUrl) {
    // Sukses tanpa URL: beri grace untuk URL muncul, lalu gagal+refund.
    if (taskAgeMs(task) > ARKX_SUCCESS_WITHOUT_URL_GRACE_MS) {
      refundArkxApiTask(task.id, 'Mesin render melaporkan sukses tanpa URL hasil. Saldo direfund.')
    } else {
      setTaskStatusDetail(task, 'Mesin render melaporkan selesai tetapi URL hasil belum tersedia. Task tetap diproses.')
    }
  }
  // Status lain/tak dikenal: tetap processing sampai reaper.
  return db.prepare('SELECT * FROM arkx_api_task WHERE id = ?').get(task.id) as ArkxTaskRow
}

async function refreshTaskFromUpstream(task: ArkxTaskRow): Promise<ArkxTaskRow> {
  const refreshed = await refreshTaskFromUpstreamInner(task)
  if (refreshed.status === 'processing') {
    // Kesempatan terakhir upstream sudah diberikan di atas; yang masih basi
    // sesudah itu gagal+refund tepat sekali dan slot bebas.
    reapStaleArkxApiTasks({ partnerId: refreshed.partner_id })
    return db.prepare('SELECT * FROM arkx_api_task WHERE id = ?').get(refreshed.id) as ArkxTaskRow
  }
  return refreshed
}

arkxApiExternalRoutes.get('/video/status/:taskId', externalAuth, async (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  const task = arkxTaskForPartner(String(req.params.taskId), auth.partner.id)
  if (!task) return structuredError(res, 404, 'TASK_NOT_FOUND', 'Task tidak ditemukan.')
  const refreshed = await refreshTaskFromUpstream(task)
  res.json({ success: true, ...publicTask(refreshed) })
})

arkxApiExternalRoutes.get('/video/result/:taskId', externalAuth, async (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  const task = arkxTaskForPartner(String(req.params.taskId), auth.partner.id)
  if (!task) return structuredError(res, 404, 'TASK_NOT_FOUND', 'Task tidak ditemukan.')
  const refreshed = await refreshTaskFromUpstream(task)
  if (refreshed.status === 'processing') {
    return structuredError(res, 409, 'TASK_PROCESSING', 'Task masih diproses.', { task_id: refreshed.id, status: 'processing' })
  }
  if (refreshed.status === 'failed') {
    return structuredError(res, 422, 'TASK_FAILED', refreshed.error || 'Generate gagal.', { task_id: refreshed.id, refunded: refreshed.refunded === 1 })
  }
  res.json({
    success: true,
    task_id: refreshed.id,
    status: 'success',
    result_url: nexabotVideoTask(refreshed) ? null : refreshed.result_url || null,
    result: publicTaskResult(refreshed),
    download_url: taskHasDownload(refreshed) ? `/api/v1/video/download/${refreshed.id}` : null,
    charge_amount: refreshed.charge_amount,
    package_covered: refreshed.package_covered === 1,
  })
})

/** Baca body respons sampai habis dengan batas 200 MB (hasil download). */
async function bacaBodyTerbatasArk(res: Response): Promise<Buffer> {
  if (!res.body) throw new Error('Upstream tidak mengirim data')
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > 200 * 1024 * 1024) {
      await reader.cancel().catch(() => {})
      throw new Error('Hasil terlalu besar untuk diunduh (maks 200 MB)')
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

function extDariContentType(ct: string): string {
  return ct.includes('image/png') ? 'png'
    : ct.includes('image/') ? 'jpg'
    : ct.includes('audio/mpeg') ? 'mp3'
    : ct.includes('audio/') ? 'wav'
    : ct.includes('webm') ? 'webm'
    : 'mp4'
}

/**
 * Unduh hasil task ARKX Nxbot, bersihkan watermark-nya, lalu kirim sebagai
 * attachment. Dipakai endpoint download eksternal (/api/v1) dan portal
 * (auth sesi partner) supaya keduanya sama-sama bersih. Return false bila
 * file tidak tersedia sama sekali (pemanggil membalas 409).
 */
async function kirimHasilNexabotBersih(res: ExpressResponse, refreshed: ArkxTaskRow): Promise<boolean> {
  let buf: Buffer | null = null
  let contentType = 'video/mp4'
  if (refreshed.result_url) {
    const direct = await fetch(refreshed.result_url, { signal: AbortSignal.timeout(180_000), redirect: 'follow' }).catch(() => null)
    if (direct?.ok) {
      contentType = direct.headers.get('content-type') || contentType
      buf = await bacaBodyTerbatasArk(direct)
    }
  }
  if (!buf) {
    let internalPath = ''
    try {
      internalPath = String(JSON.parse(refreshed.result_data || '{}')._internal_result_path || '')
    } catch { /* result_data rusak: abaikan */ }
    const upstream = refreshed.upstream_task_id || internalPath
      ? await fetchNexabotDownload(
          refreshed.upstream_kind || 'job',
          refreshed.upstream_task_id,
          refreshed.upstream_account_id || '',
          internalPath,
        )
      : null
    if (upstream?.body) {
      contentType = upstream.headers.get('content-type') || contentType
      buf = await bacaBodyTerbatasArk(upstream)
    }
  }
  if (!buf) return false
  let ext = extDariContentType(contentType)
  let mime = contentType.split(';')[0].trim() || 'video/mp4'
  try {
    // Hanya Omni Flash 1.2 yang ber-watermark (remover khusus Gemini);
    // model lain bersih dari upstream, kirim langsung tanpa pembersihan.
    const bersih = /omni/i.test(String(refreshed.model || ''))
      ? await cleanVideoIfVideo(buf, mime, ext, { bergerak: true, geminiKhusus: true })
      : { applied: false, buffer: buf }
    if (bersih.applied) {
      buf = bersih.buffer
      ext = 'mp4'
      mime = 'video/mp4'
    }
  } catch (e: any) {
    console.warn(`[arkx-api] download ${refreshed.id} pembersih watermark gagal — file asli dikirim:`, e?.message || e)
  }
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Disposition': `attachment; filename="arkx-${refreshed.id}.${ext}"`,
    'Content-Length': String(buf.length),
  })
  res.end(buf)
  return true
}

arkxApiExternalRoutes.get('/video/download/:taskId', externalAuth, async (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  const task = arkxTaskForPartner(String(req.params.taskId), auth.partner.id)
  if (!task) return structuredError(res, 404, 'TASK_NOT_FOUND', 'Task tidak ditemukan.')
  const refreshed = await refreshTaskFromUpstream(task)
  if (refreshed.status !== 'success') {
    return structuredError(res, 409, 'RESULT_NOT_READY', 'Hasil belum siap diunduh.', { task_id: refreshed.id, status: refreshed.status })
  }
  // Hasil ARKX Nxbot TIDAK pernah di-redirect mentah: file diunduh server,
  // dibersihkan dari watermark (exact Gemini/blur — sama seperti jalur
  // member arkxmotion-studio.win), baru dikirim sebagai attachment. Provider
  // lain tetap redirect/streaming seperti sebelumnya.
  if (refreshed.provider === 'nexabot') {
    const terkirim = await kirimHasilNexabotBersih(res, refreshed)
    if (terkirim) return
    return structuredError(res, 409, 'RESULT_NOT_READY', 'Hasil belum siap diunduh.', { task_id: refreshed.id, status: refreshed.status })
  }
  if (refreshed.result_url) return res.redirect(302, refreshed.result_url)
  return structuredError(res, 409, 'RESULT_NOT_READY', 'Hasil belum siap diunduh.', { task_id: refreshed.id, status: refreshed.status })
})


// Daftar voice ElevenLabs: voice preset upstream + voice clone milik partner
// ini. Voice clone partner lain tidak ditampilkan (akun operator bersama).
arkxApiExternalRoutes.get('/nexabot/voices', externalAuth, async (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  const voices = await listNexabotVoices()
  if (!voices) {
    return structuredError(res, 503, 'MODEL_UNAVAILABLE', 'Daftar voice sedang tidak tersedia.')
  }
  const ownIds = ownVoiceIds(auth.partner.id)
  const visible = voices
    .filter((v) => v.isCloned === false || ownIds.has(v.id))
    .map((v) => ({ ...v, is_cloned: ownIds.has(v.id) ? true : v.isCloned === true }))
  res.json({ success: true, data: visible })
})

// Hapus voice clone: hanya voice yang dibuat partner ini lewat API.
arkxApiExternalRoutes.delete('/nexabot/voices/:voiceId', externalAuth, async (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  const voiceId = String(req.params.voiceId || '').trim()
  const rows = db.prepare(
    "SELECT id, result_data FROM arkx_api_task WHERE partner_id = ? AND model = 'nexabot_voice_clone' AND status = 'success'",
  ).all(auth.partner.id) as { id: string; result_data: string }[]
  const own = rows.find((row) => {
    try {
      const parsed = JSON.parse(row.result_data || '{}')
      return String(parsed.voice_id || '') === voiceId && !parsed.deleted
    } catch {
      return false
    }
  })
  if (!own) return structuredError(res, 404, 'VOICE_NOT_FOUND', 'Voice clone tidak ditemukan di akun partner ini.')
  const deleted = await deleteNexabotVoiceUpstream(voiceId)
  if (!deleted) {
    return structuredError(res, 502, 'UPSTREAM_UNAVAILABLE', 'Hapus voice gagal di mesin ARKX Nxbot. Coba lagi.')
  }
  try {
    const parsed = JSON.parse(own.result_data || '{}')
    parsed.deleted = true
    db.prepare('UPDATE arkx_api_task SET result_data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(JSON.stringify(parsed), own.id)
  } catch { /* penanda lokal gagal tidak membatalkan hapus upstream */ }
  res.json({ success: true, deleted: true, voice_id: voiceId })
})

// Reaper berkala (selain oportunistik di saldo/generate/status): task basi
// gagal+refund tepat sekali walau partner tidak pernah polling lagi.
const reaperGlobal = globalThis as { __arkxApiReaper?: ReturnType<typeof setInterval> }
if (!reaperGlobal.__arkxApiReaper) {
  reaperGlobal.__arkxApiReaper = setInterval(() => {
    try {
      reapStaleArkxApiTasks()
    } catch {
      // Reaper gagal tidak boleh menjatuhkan proses; siklus berikut mencoba lagi.
    }
  }, 10 * 60 * 1000)
  reaperGlobal.__arkxApiReaper.unref?.()
}
