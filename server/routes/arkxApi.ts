/**
 * ARKX API reseller — portal partner + API eksternal.
 *
 * Dua router:
 * - default export `arkxApiRoutes` di /api/arkx-api: katalog publik, pengajuan
 *   partner (member login), dashboard partner (saldo/topup QRIS/API key/
 *   riwayat), dan review admin.
 * - `arkxApiExternalRoutes` di /api/v1: API untuk bot/web reseller, auth
 *   Bearer/X-API-Key arkx-live-*, saldo Rupiah, generate async Motion
 *   Control, status, result, download.
 *
 * Generate didelegasikan server-side ke provider Motion Control yang sudah
 * dipakai ARKX dengan kredensial server-managed; reseller tidak pernah
 * melihat kredensial operator. Saldo dipotong tepat sekali sebelum submit
 * dan direfund tepat sekali pada penolakan eksplisit sebelum task dibuat
 * atau render gagal.
 */
import crypto from 'crypto'
import express, { type NextFunction, type Request, type Response as ExpressResponse } from 'express'
import db from '../db.js'
import { authenticateToken, requireAdmin } from '../middleware/auth.js'
import { nextUniqueCode } from '../lib/qrisPayment.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { masterKey } from '../lib/providerMasterKey.js'
import { fetchWithProviderRetry } from '../lib/fetchTimeout.js'
import { validateDirghiPayload } from './publicDirghi.js'
import {
  ARKX_API_ESTIMATED_RENDERS,
  ARKX_API_GENERATE_RATE_LIMIT_PER_MINUTE,
  ARKX_API_MIN_TOPUP,
  ARKX_API_PLATFORM_TYPES,
  ARKX_API_RATE_LIMIT_PER_MINUTE,
  ARKX_API_TOPUP_MAX,
  ARKX_API_TOPUP_PRESETS,
  findArkxApiModel,
} from '../../shared/arkxApi.js'
import {
  activeTaskCount,
  arkxApiCatalogue,
  arkxApiPrice,
  arkxTaskForPartner,
  authenticateArkxApiKey,
  chargeArkxApiTask,
  checkArkxRateLimit,
  ensureArkxApiBalance,
  generateArkxApiKey,
  partnerForUser,
  refundArkxApiTask,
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

function publicTask(t: ArkxTaskRow) {
  return {
    task_id: t.id,
    model: t.model,
    status: t.status,
    result_url: t.status === 'success' && t.result_url ? t.result_url : null,
    error: t.status === 'failed' ? t.error || 'Generate gagal.' : null,
    charge_amount: t.charge_amount,
    refunded: t.refunded === 1,
    created_at: t.created_at,
    updated_at: t.updated_at,
  }
}

// ── Router member/admin/publik ──────────────────────────────────────────────
const router = express.Router()

router.get('/catalogue', (_req, res) => {
  res.json({
    success: true,
    currency: 'IDR',
    minTopup: ARKX_API_MIN_TOPUP,
    topupPresets: [...ARKX_API_TOPUP_PRESETS],
    models: arkxApiCatalogue().map((m) => ({
      id: m.id,
      label: m.label,
      category: m.category,
      resolution: m.resolution,
      maxDurationSeconds: m.maxDurationSeconds,
      aspectRatios: m.aspectRatios,
      price: m.price,
      status: m.status,
    })),
  })
})

router.get('/me', authenticateToken, (req, res) => {
  const userId = (req as any).user.id as number
  const partner = partnerForUser(userId)
  const balance = partner ? ensureArkxApiBalance(userId) : 0
  const keys = partner
    ? db.prepare(
        `SELECT id, name, prefix, last4, revoked_at, last_used_at, created_at
           FROM arkx_api_key WHERE partner_id = ? ORDER BY created_at DESC, id DESC`,
      ).all(partner.id)
    : []
  const tasks = partner
    ? (db.prepare('SELECT * FROM arkx_api_task WHERE partner_id = ? ORDER BY created_at DESC LIMIT 50').all(partner.id) as ArkxTaskRow[]).map(publicTask)
    : []
  const topups = db.prepare(
    'SELECT * FROM arkx_api_topup WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
  ).all(userId)
  const ledger = db.prepare(
    'SELECT id, task_id, topup_id, delta, balance_after, reason, created_at FROM arkx_api_ledger WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50',
  ).all(userId)
  res.json({
    success: true,
    partner: partner ? publicPartner(partner) : null,
    balance,
    currency: 'IDR',
    keys,
    tasks,
    topups,
    ledger,
    minTopup: ARKX_API_MIN_TOPUP,
    topupPresets: [...ARKX_API_TOPUP_PRESETS],
  })
})

router.post('/apply', authenticateToken, (req, res) => {
  const userId = (req as any).user.id as number
  const platformType = String(req.body?.platformType || '').trim()
  const estimated = String(req.body?.estimatedRendersPerDay || '').trim()
  const platformName = String(req.body?.platformName || '').trim().slice(0, 120)
  const platformUrl = String(req.body?.platformUrl || '').trim().slice(0, 300)
  const picContact = String(req.body?.picContact || '').trim().slice(0, 120)
  const integrationPlan = String(req.body?.integrationPlan || '').trim().slice(0, 2000)

  if (!(ARKX_API_PLATFORM_TYPES as readonly string[]).includes(platformType)) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Jenis platform tidak valid.')
  }
  if (!(ARKX_API_ESTIMATED_RENDERS as readonly string[]).includes(estimated)) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Estimasi render per hari tidak valid.')
  }
  if (platformName.length < 2) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Nama bot/web wajib diisi.')
  }
  if (!platformUrl) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Link/handle bot atau web wajib diisi.')
  }
  if (picContact.length < 3) {
    return structuredError(res, 400, 'VALIDATION_ERROR', 'Kontak PIC (Telegram/WhatsApp) wajib diisi.')
  }

  const existing = partnerForUser(userId)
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
        WHERE user_id = ?`,
    ).run(platformType, estimated, platformName, platformUrl, picContact, integrationPlan, userId)
  } else {
    db.prepare(
      `INSERT INTO arkx_api_partner
         (user_id, platform_type, estimated_renders_per_day, platform_name, platform_url, pic_contact, integration_plan, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
    ).run(userId, platformType, estimated, platformName, platformUrl, picContact, integrationPlan)
    ensureArkxApiBalance(userId)
  }
  const partner = partnerForUser(userId)!
  res.status(existing ? 200 : 201).json({ success: true, partner: publicPartner(partner) })
})

function requireApprovedPartner(req: Request, res: ExpressResponse): ArkxPartnerRow | null {
  const userId = (req as any).user.id as number
  const partner = partnerForUser(userId)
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

router.post('/keys', authenticateToken, (req, res) => {
  const partner = requireApprovedPartner(req, res)
  if (!partner) return
  const name = String(req.body?.name || '').trim().slice(0, 80)
  const generated = generateArkxApiKey()
  const info = db.prepare(
    'INSERT INTO arkx_api_key (partner_id, user_id, name, key_hash, prefix, last4) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(partner.id, partner.user_id, name, generated.keyHash, generated.prefix, generated.last4)
  // Plaintext hanya ada di respons ini, sekali. Tidak disimpan/dilog.
  res.status(201).json({
    success: true,
    key: {
      id: Number(info.lastInsertRowid),
      name,
      prefix: generated.prefix,
      last4: generated.last4,
      apiKey: generated.plaintext,
    },
  })
})

router.post('/keys/:id/rotate', authenticateToken, (req, res) => {
  const partner = requireApprovedPartner(req, res)
  if (!partner) return
  const old = db.prepare('SELECT * FROM arkx_api_key WHERE id = ? AND partner_id = ?').get(
    Number(req.params.id),
    partner.id,
  ) as { id: number; name: string; revoked_at: string | null } | undefined
  if (!old) return structuredError(res, 404, 'KEY_NOT_FOUND', 'API key tidak ditemukan.')
  const generated = generateArkxApiKey()
  const rotate = db.transaction(() => {
    db.prepare('UPDATE arkx_api_key SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND revoked_at IS NULL').run(old.id)
    return db.prepare(
      'INSERT INTO arkx_api_key (partner_id, user_id, name, key_hash, prefix, last4) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(partner.id, partner.user_id, old.name, generated.keyHash, generated.prefix, generated.last4)
  })
  const info = rotate()
  res.status(201).json({
    success: true,
    key: {
      id: Number(info.lastInsertRowid),
      name: old.name,
      prefix: generated.prefix,
      last4: generated.last4,
      apiKey: generated.plaintext,
    },
  })
})

router.post('/keys/:id/revoke', authenticateToken, (req, res) => {
  const partner = partnerForUser((req as any).user.id as number)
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

router.post('/topup', authenticateToken, async (req, res) => {
  const partner = requireApprovedPartner(req, res)
  if (!partner) return
  const amount = Math.floor(Number(req.body?.amount))
  if (!Number.isFinite(amount) || amount < ARKX_API_MIN_TOPUP) {
    return structuredError(res, 400, 'VALIDATION_ERROR', `Top up minimum Rp${ARKX_API_MIN_TOPUP.toLocaleString('id-ID')}.`)
  }
  if (amount > ARKX_API_TOPUP_MAX) {
    return structuredError(res, 400, 'VALIDATION_ERROR', `Top up maksimum Rp${ARKX_API_TOPUP_MAX.toLocaleString('id-ID')}.`)
  }
  ensureArkxApiBalance(partner.user_id)
  const { unique_code, amount_total } = nextUniqueCode(amount)
  const info = db.prepare(
    'INSERT INTO arkx_api_topup (user_id, amount, unique_code, amount_total) VALUES (?, ?, ?, ?)',
  ).run(partner.user_id, amount, unique_code, amount_total)
  const topupId = Number(info.lastInsertRowid)
  const velianpay = await createVelianpayPayment({
    refTable: 'arkx_api_topup',
    refId: topupId,
    userId: partner.user_id,
    baseAmount: amount,
    description: 'Top up saldo ARKX API',
  })
  const topup = db.prepare('SELECT * FROM arkx_api_topup WHERE id = ?').get(topupId)
  res.status(201).json({
    success: true,
    topup,
    qris: velianpay
      ? {
          checkoutUrl: velianpay.checkout_url,
          payableAmount: velianpay.payable_amount,
          uniqueCode: velianpay.unique_code,
          qrisImage: velianpay.qris_image,
        }
      : null,
  })
})

router.get('/topups/mine', authenticateToken, (req, res) => {
  const userId = (req as any).user.id as number
  const topups = db.prepare(
    'SELECT * FROM arkx_api_topup WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
  ).all(userId)
  res.json({ success: true, topups, balance: ensureArkxApiBalance(userId) })
})

// ── Admin review ─────────────────────────────────────────────────────────────
router.get('/admin/partners', authenticateToken, requireAdmin, (req, res) => {
  const status = String(req.query.status || '').trim()
  const rows = status
    ? db.prepare(
        `SELECT p.*, u.email AS user_email, u.name AS user_name,
                COALESCE(b.balance, 0) AS balance
           FROM arkx_api_partner p
           JOIN users u ON u.id = p.user_id
           LEFT JOIN arkx_api_balance b ON b.user_id = p.user_id
          WHERE p.status = ? ORDER BY p.created_at DESC`,
      ).all(status)
    : db.prepare(
        `SELECT p.*, u.email AS user_email, u.name AS user_name,
                COALESCE(b.balance, 0) AS balance
           FROM arkx_api_partner p
           JOIN users u ON u.id = p.user_id
           LEFT JOIN arkx_api_balance b ON b.user_id = p.user_id
          ORDER BY p.created_at DESC`,
      ).all()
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
  const concurrentLimit =
    Number.isFinite(concurrentLimitRaw) && concurrentLimitRaw >= 1 && concurrentLimitRaw <= 20
      ? concurrentLimitRaw
      : partner.concurrent_limit
  db.prepare(
    `UPDATE arkx_api_partner
        SET status = ?, admin_note = ?, concurrent_limit = ?, reviewed_by = ?,
            reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
  ).run(nextStatus, adminNote, concurrentLimit, (req as any).user.id, partner.id)
  ensureArkxApiBalance(partner.user_id)
  try {
    db.prepare('INSERT INTO notifications (user_id, title, body, type) VALUES (?, ?, ?, ?)').run(
      partner.user_id,
      nextStatus === 'approved' ? 'Akun partner ARKX API disetujui' : 'Status akun partner ARKX API berubah',
      nextStatus === 'approved'
        ? 'Kamu bisa membuat API key dan top up saldo di Portal ARKX API.'
        : `Status partner: ${nextStatus}.${adminNote ? ` Catatan admin: ${adminNote}` : ''}`,
      'arkx_api',
    )
  } catch {
    // Notifikasi gagal tidak boleh menggagalkan review admin.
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
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  if (req.method === 'OPTIONS') return res.status(204).end()
  next()
})
arkxApiExternalRoutes.use(express.json({ limit: '1mb' }))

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
      resolution: m.resolution,
      max_duration_seconds: m.maxDurationSeconds,
      aspect_ratios: m.aspectRatios,
      price: m.price,
      status: m.status,
    })),
  })
})

arkxApiExternalRoutes.get('/user/balance', externalAuth, (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  res.json({
    success: true,
    balance: ensureArkxApiBalance(auth.userId),
    currency: 'IDR',
    concurrent_limit: auth.partner.concurrent_limit,
    active_tasks: activeTaskCount(auth.partner.id),
  })
})

function upstreamBase(): string {
  return (process.env.DIRGHI_BASE || 'https://dirghi-studio.web.id').replace(/\/+$/, '')
}

async function submitUpstream(payload: Record<string, unknown>): Promise<
  | { ok: true; upstreamTaskId: string }
  | { ok: false; status: number; code: string; error: string }
> {
  const key = masterKey('dirghi')
  if (!key) {
    return { ok: false, status: 503, code: 'MODEL_UNAVAILABLE', error: 'Model sedang tidak tersedia. Saldo tidak dipotong.' }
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
    return { ok: false, status: 502, code: 'UPSTREAM_UNAVAILABLE', error: 'Mesin render tidak terjangkau. Saldo direfund.' }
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
  // Penolakan eksplisit sebelum task dibuat (termasuk HTTP 200 success:false)
  // dan kegagalan lain tanpa task_id: refund, pesan aman tanpa detail operator.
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

arkxApiExternalRoutes.post('/video/generate', externalAuth, async (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
  const modelId = String(body.model || '').trim()
  const model = findArkxApiModel(modelId)
  if (!model) {
    return structuredError(res, 400, 'MODEL_NOT_AVAILABLE', 'Model tidak tersedia di ARKX API. Lihat GET /api/v1/models.')
  }
  const validation = validateDirghiPayload({ ...body, model: modelId })
  if (validation.ok === false) {
    return structuredError(res, 400, 'VALIDATION_ERROR', validation.error)
  }
  const payload = validation.payload

  const idempotencyKey = String(req.headers['idempotency-key'] || '').trim().slice(0, 120) || null
  if (idempotencyKey) {
    const existing = db.prepare(
      'SELECT * FROM arkx_api_task WHERE partner_id = ? AND idempotency_key = ?',
    ).get(auth.partner.id, idempotencyKey) as ArkxTaskRow | undefined
    if (existing) return res.json({ success: true, ...publicTask(existing), idempotent_replay: true })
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

  const price = arkxApiPrice(modelId)!
  const taskId = `arkx_${crypto.randomUUID()}`
  const task = chargeArkxApiTask({
    taskId,
    partner: auth.partner,
    apiKeyId: auth.apiKeyId,
    model: modelId,
    price,
    idempotencyKey,
  })
  if (!task) {
    return structuredError(res, 402, 'INSUFFICIENT_BALANCE', 'Saldo ARKX API tidak cukup. Top up lewat dashboard portal.')
  }

  const submitted = await submitUpstream(payload)
  if (submitted.ok === false) {
    refundArkxApiTask(taskId, submitted.error)
    return structuredError(res, submitted.status, submitted.code, submitted.error, { task_id: taskId, refunded: true })
  }
  db.prepare(
    'UPDATE arkx_api_task SET upstream_task_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
  ).run(submitted.upstreamTaskId, taskId)
  const updated = arkxTaskForPartner(taskId, auth.partner.id)!
  res.status(202).json({ success: true, ...publicTask(updated) })
})

async function refreshTaskFromUpstream(task: ArkxTaskRow): Promise<ArkxTaskRow> {
  if (task.status !== 'processing' || !task.upstream_task_id) return task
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
    if (!upstreamRes.ok || !data) return task
  } catch {
    return task
  }
  const statusText = String(data?.status || data?.data?.status || '').toLowerCase()
  const resultUrl = String(
    data?.video_url || data?.download_url || data?.result_url ||
    data?.data?.video_url || data?.data?.download_url || data?.data?.result_url || '',
  ).trim()
  if ((statusText === 'success' || data?.success === true) && resultUrl) {
    db.prepare(
      `UPDATE arkx_api_task SET status = 'success', result_url = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'processing'`,
    ).run(resultUrl, task.id)
  } else if (['failed', 'error', 'failure'].includes(statusText)) {
    const message = String(data?.error || data?.message || data?.data?.error || 'Render gagal. Saldo direfund.')
    refundArkxApiTask(task.id, /saldo|balance|api key/i.test(message) ? 'Render gagal. Saldo direfund.' : message)
  }
  return db.prepare('SELECT * FROM arkx_api_task WHERE id = ?').get(task.id) as ArkxTaskRow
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
  res.json({ success: true, task_id: refreshed.id, status: 'success', result_url: refreshed.result_url })
})

arkxApiExternalRoutes.get('/video/download/:taskId', externalAuth, async (req: ArkxExternalRequest, res) => {
  const auth = req.arkxAuth!
  const task = arkxTaskForPartner(String(req.params.taskId), auth.partner.id)
  if (!task) return structuredError(res, 404, 'TASK_NOT_FOUND', 'Task tidak ditemukan.')
  const refreshed = await refreshTaskFromUpstream(task)
  if (refreshed.status !== 'success' || !refreshed.result_url) {
    return structuredError(res, 409, 'RESULT_NOT_READY', 'Hasil belum siap diunduh.', { task_id: refreshed.id, status: refreshed.status })
  }
  res.redirect(302, refreshed.result_url)
})
