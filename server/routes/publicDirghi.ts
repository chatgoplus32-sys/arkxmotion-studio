import { Router, Request, Response } from 'express'
import db from '../db.js'
import { describeFetchError, fetchWithProviderRetry } from '../lib/fetchTimeout.js'
import { decideCredential, settleTicket } from '../lib/providerRelay.js'
import { canAccessProviderJob, pesanJobTidakDitemukan, releaseChargeTicket } from '../lib/providerChargeTicket.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { isAdminUser } from '../lib/providerMasterKey.js'
import { userIdFromToken } from '../lib/appToken.js'
import { DIRGHI_MODEL_CREDITS, isDirghiReadyModel, normalizeDirghiModel } from '../../shared/pricing.js'

const router = Router()
const DIRGHI_UPSTREAM = (process.env.DIRGHI_BASE || 'https://dirghi-studio.web.id').replace(/\/+$/, '')

const MOTION_MODELS = new Set(['dirghi_motion', 'dirghi_motion_v2', 'kling_mc_hd_1080p'])
const ALLOWED_FIELDS = new Set([
  'model', 'mode', 'image_url', 'image_urls', 'video_url', 'audio_url', 'prompt', 'end_image_url',
  'aspect_ratio', 'resolution', 'video_quality', 'duration', 'multi_image_urls', 'multi_video_urls',
])

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

function stringArray(value: unknown): string[] | null {
  if (value == null) return []
  if (!Array.isArray(value) || value.some((v) => !isHttpUrl(v))) return null
  return value as string[]
}

export function validateDirghiPayload(raw: unknown): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Body generate tidak valid' }
  const body = raw as Record<string, unknown>
  for (const key of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(key)) return { ok: false, error: `Field ${key} tidak didukung` }
  }
  const model = normalizeDirghiModel(String(body.model || ''))
  if (!isDirghiReadyModel(model)) {
    return { ok: false, error: 'Model ARKX Drghi tidak tersedia (hanya model Ready yang didukung)' }
  }
  const payload: Record<string, unknown> = { model }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  const promptMax = model.startsWith('wan_') ? 10000 : 2500
  if (prompt.length > promptMax) return { ok: false, error: `Prompt maksimal ${promptMax} karakter` }
  if (prompt) payload.prompt = prompt

  const aspect = body.aspect_ratio == null ? '9:16' : String(body.aspect_ratio)
  if (!['9:16', '16:9'].includes(aspect)) return { ok: false, error: 'aspect_ratio harus 9:16 atau 16:9' }
  payload.aspect_ratio = aspect

  const imageUrl = body.image_url
  const videoUrl = body.video_url
  const audioUrl = body.audio_url
  const endImageUrl = body.end_image_url
  const imageUrls = stringArray(body.image_urls)
  const multiImages = stringArray(body.multi_image_urls)
  const multiVideos = stringArray(body.multi_video_urls)
  if (imageUrls == null || multiImages == null || multiVideos == null) {
    return { ok: false, error: 'URL media referensi tidak valid' }
  }
  if (imageUrl != null && imageUrl !== '' && !isHttpUrl(imageUrl)) return { ok: false, error: 'image_url tidak valid' }
  if (videoUrl != null && videoUrl !== '' && !isHttpUrl(videoUrl)) return { ok: false, error: 'video_url tidak valid' }
  if (audioUrl != null && audioUrl !== '' && !isHttpUrl(audioUrl)) return { ok: false, error: 'audio_url tidak valid' }
  if (audioUrl) return { ok: false, error: 'audio_url tidak didukung model ARKX Drghi yang tersedia' }
  if (endImageUrl != null && endImageUrl !== '' && !isHttpUrl(endImageUrl)) return { ok: false, error: 'end_image_url tidak valid' }

  // MiniMax H3/LipSync v2/Kling 4.0 R2V disembunyikan 1 Jan 2027
  // (offline/hilang di portal); field khasnya ditolak di sini, modelnya
  // sendiri sudah ditolak gerbang Ready di atas sebelum saldo terpotong.
  if (body.mode != null || body.resolution != null || body.video_quality != null || body.duration != null) {
    return { ok: false, error: 'mode/resolution/duration tidak didukung model ARKX Drghi yang tersedia' }
  }
  if (multiImages.length || multiVideos.length) {
    return { ok: false, error: 'multi_image_urls/multi_video_urls tidak didukung model ARKX Drghi yang tersedia' }
  }

  if (MOTION_MODELS.has(model)) {
    if (!isHttpUrl(imageUrl) || !isHttpUrl(videoUrl)) return { ok: false, error: 'Motion Control membutuhkan foto karakter dan video referensi' }
    if (imageUrls.length || endImageUrl) return { ok: false, error: 'Motion Control hanya menerima satu foto dan satu video' }
    payload.image_url = imageUrl
    payload.video_url = videoUrl
    return { ok: true, payload }
  }

  if (model === 'wan_3.0_ref') {
    const images = imageUrls.length ? imageUrls : isHttpUrl(imageUrl) ? [imageUrl] : []
    if (images.length < 1 || images.length > 6) return { ok: false, error: 'Wan 3.0 Ref membutuhkan 1-6 foto referensi' }
    if (!isHttpUrl(videoUrl)) return { ok: false, error: 'Wan 3.0 Ref membutuhkan video referensi' }
    if (endImageUrl) return { ok: false, error: 'Wan 3.0 Ref tidak menerima end_image_url' }
    payload.image_urls = images
    payload.video_url = videoUrl
    return { ok: true, payload }
  }

  return { ok: false, error: 'Model ARKX Drghi tidak tersedia (hanya model Ready yang didukung)' }
}

function appUserId(req: Request): number | null {
  const header = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(header) ? header[0] : header)
}

function cors(res: Response) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-App-Token, X-Provider-Charge')
}

async function upstreamJson(path: string, secret: string, init: RequestInit, consuming: boolean) {
  const response = await fetchWithProviderRetry(`${DIRGHI_UPSTREAM}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret}`,
      Accept: 'application/json',
      ...(init.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  }, { consuming, label: 'dirghi-proxy' })
  const text = await response.text()
  let data: any
  try { data = JSON.parse(text) } catch { data = { status: 'error', success: false, error: text.slice(0, 300) } }
  return { response, text, data }
}

function sanitizeServerError(status: number, data: any, consuming: boolean) {
  if (status === 402 || data?.code === 'INSUFFICIENT_CREDITS') {
    return {
      status: 'error',
      success: false,
      code: 'INSUFFICIENT_CREDITS',
      error: 'Kredit ARKX Drghi milik server tidak cukup — hubungi admin.' +
        (consuming ? ' Saldo yang terpotong dikembalikan otomatis.' : ''),
    }
  }
  if (status !== 401 && status !== 403) return data
  return {
    status: 'error',
    success: false,
    code: data?.code || (status === 401 ? 'INVALID_API_KEY' : 'ACCOUNT_SUSPENDED'),
    error: 'Akses ARKX Drghi milik server ditolak penyedia (bukan kredensial Anda).' +
      (consuming ? ' Saldo yang terpotong dikembalikan otomatis — hubungi admin.' : ' Coba lagi nanti; bila berulang, hubungi admin.'),
  }
}

router.options('/{*path}', (_req, res) => { cors(res); return res.status(200).end() })

router.get('/balance', async (req: Request, res: Response) => {
  cors(res)
  const keputusan = decideCredential('dirghi', req, false, false)
  if (keputusan.kind === 'reject') return res.status(keputusan.status).json({ status: 'error', success: false, code: keputusan.code, error: keputusan.error })
  if (keputusan.kind !== 'server') return res.status(500).json({ status: 'error', success: false, error: 'Kredensial ARKX Drghi server tidak tersedia' })
  try {
    const { response, data } = await upstreamJson('/api/v1/user/balance', keputusan.secret, { method: 'GET' }, false)
    if (!response.ok || data?.success === false) {
      return res.status(response.status).json(sanitizeServerError(response.status, data, false))
    }
    const credits = Number(data.credits ?? data.credits_balance)
    // Saldo kredit operator tidak dikirim ke member; UI hanya perlu tahu
    // provider aktif, masih ada kredit, dan kapasitas antrean.
    return res.json({
      status: 'success',
      success: true,
      credits_available: Number.isFinite(credits) ? credits > 0 : undefined,
      max_concurrent: Number(data.max_concurrent) || undefined,
      active_jobs: Number(data.active_jobs) || 0,
      account_status: data.account_status,
    })
  } catch (err: any) {
    console.error('[dirghi-proxy] balance error:', describeFetchError(err))
    return res.status(502).json({ status: 'error', success: false, error: describeFetchError(err) })
  }
})

router.post('/generate', async (req: Request, res: Response) => {
  cors(res)
  const valid = validateDirghiPayload(req.body)
  if (valid.ok === false) return res.status(400).json({ status: 'error', success: false, code: 'VALIDATION_ERROR', error: valid.error })
  const keputusan = decideCredential('dirghi', req, false, true, String(valid.payload.model))
  if (keputusan.kind === 'reject') return res.status(keputusan.status).json({ status: 'error', success: false, code: keputusan.code, error: keputusan.error })
  if (keputusan.kind !== 'server') return res.status(500).json({ status: 'error', success: false, error: 'Kredensial ARKX Drghi server tidak tersedia' })
  const userId = appUserId(req)
  // Tiket hanya sah untuk model yang benar-benar dibayar saat deduct.
  // Tanpa cek ini member bisa deduct model termurah lalu submit model mahal
  // dengan usage_id yang sama. Mismatch melepas klaim tanpa refund/upstream.
  if (keputusan.usageId != null && userId) {
    const usage = db.prepare('SELECT model FROM dirghi_usage WHERE id = ? AND user_id = ?')
      .get(keputusan.usageId, walletUserIdFor(userId)) as { model: string } | undefined
    if (!usage || normalizeDirghiModel(usage.model) !== String(valid.payload.model)) {
      releaseChargeTicket('dirghi', keputusan.usageId)
      return res.status(402).json({
        status: 'error', success: false, code: 'CHARGE_MODEL_MISMATCH',
        error: 'Tiket pembayaran tidak sesuai model yang dipilih — muat ulang aplikasi lalu coba lagi.',
      })
    }
  }
  try {
    // Respect operator concurrency/credits when balance is readable. A failed
    // read does not block submit; upstream 402/429 remains authoritative.
    try {
      const bal = await upstreamJson('/api/v1/user/balance', keputusan.secret, { method: 'GET' }, false)
      if (bal.response.ok && bal.data?.success !== false) {
        const max = Number(bal.data.max_concurrent)
        const active = Number(bal.data.active_jobs)
        const credits = Number(bal.data.credits ?? bal.data.credits_balance)
        const needed = DIRGHI_MODEL_CREDITS[valid.payload.model as keyof typeof DIRGHI_MODEL_CREDITS]
        if (Number.isFinite(max) && max > 0 && Number.isFinite(active) && active >= max) {
          const body = { status: 'error', success: false, code: 'CONCURRENCY_LIMIT_REACHED', error: 'Antrean ARKX Drghi penuh — coba lagi sebentar.' }
          settleTicket('dirghi', keputusan.usageId, 429, JSON.stringify(body))
          return res.status(429).json(body)
        }
        if (Number.isFinite(credits) && credits < needed) {
          const body = { status: 'error', success: false, code: 'INSUFFICIENT_CREDITS', error: 'Kredit ARKX Drghi milik server tidak cukup — hubungi admin.' }
          settleTicket('dirghi', keputusan.usageId, 402, JSON.stringify(body))
          return res.status(402).json(body)
        }
      }
    } catch {
      // Balance probe is advisory only.
    }

    const { response, text, data } = await upstreamJson('/api/v1/video/generate', keputusan.secret, {
      method: 'POST',
      body: JSON.stringify(valid.payload),
    }, true)
    settleTicket('dirghi', keputusan.usageId, response.status, text)
    const taskIdUpstream = data?.task_id ?? data?.taskId ?? data?.job_id ?? data?.id ??
      data?.data?.task_id ?? data?.data?.taskId ?? data?.data?.job_id ?? data?.data?.id
    const statusUpstream = String(data?.status || data?.data?.status || '').toLowerCase()
    const diterimaUpstream = data?.success === true || data?.data?.success === true ||
      ['success', 'processing', 'queued', 'pending'].includes(statusUpstream)
    if (!(response.ok && diterimaUpstream && taskIdUpstream)) {
      // Catat bentuk penolakan upstream tanpa kredensial/saldo operator agar
      // kegagalan seperti HTTP 200 tanpa task_id bisa didiagnosis dari log.
      console.warn('[dirghi-proxy] submit ditolak:', JSON.stringify({
        http: response.status,
        status: data?.status ?? data?.data?.status,
        success: data?.success ?? data?.data?.success,
        code: data?.code ?? data?.data?.code,
        error: typeof data?.error === 'string' ? data.error.slice(0, 300) : data?.error?.message,
        message: typeof data?.message === 'string' ? data.message.slice(0, 300) : undefined,
        hint: typeof data?.hint === 'string' ? data.hint.slice(0, 300) : undefined,
      }))
    }
    if (response.ok && diterimaUpstream && taskIdUpstream && userId) {
      db.prepare('INSERT OR REPLACE INTO dirghi_task_owner (task_id, user_id, usage_id) VALUES (?, ?, ?)')
        .run(String(taskIdUpstream), userId, keputusan.usageId)
    }
    if (response.ok && diterimaUpstream && taskIdUpstream) {
      return res.status(response.status).json({
        status: 'success',
        success: true,
        task_id: String(taskIdUpstream),
        model: valid.payload.model,
        message: 'Permintaan render video diterima dan sedang diproses.',
      })
    }
    return res.status(response.status).json(sanitizeServerError(response.status, data, true))
  } catch (err: any) {
    console.error('[dirghi-proxy] generate error:', describeFetchError(err))
    return res.status(502).json({ status: 'error', success: false, error: describeFetchError(err) })
  }
})

router.get('/status/:taskId', async (req: Request, res: Response) => {
  cors(res)
  const taskId = String(req.params.taskId || '').trim()
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(taskId)) {
    return res.status(400).json({ status: 'error', success: false, code: 'VALIDATION_ERROR', error: 'task_id tidak valid' })
  }
  const keputusan = decideCredential('dirghi', req, false, false)
  if (keputusan.kind === 'reject') return res.status(keputusan.status).json({ status: 'error', success: false, code: keputusan.code, error: keputusan.error })
  if (keputusan.kind !== 'server') return res.status(500).json({ status: 'error', success: false, error: 'Kredensial ARKX Drghi server tidak tersedia' })
  const userId = appUserId(req)
  // Kepemilikan dari semua bukti server (owner Dirghi, tiket charge, notif)
  // + wallet induk akun add-on; job lama tanpa bukti ditolak jelas dan
  // hanya bisa diklaim manual oleh admin, bukan diklaim sendiri.
  if (!canAccessProviderJob('dirghi', taskId, userId, !!userId && isAdminUser(userId))) {
    return res.status(404).json({ status: 'error', success: false, code: 'TASK_NOT_FOUND', error: pesanJobTidakDitemukan('Task ARKX Drghi') })
  }
  try {
    const { response, data } = await upstreamJson(`/api/v1/video/status/${encodeURIComponent(taskId)}`, keputusan.secret, { method: 'GET' }, false)
    return res.status(response.status).json(sanitizeServerError(response.status, data, false))
  } catch (err: any) {
    console.error('[dirghi-proxy] status error:', describeFetchError(err))
    return res.status(502).json({ status: 'error', success: false, error: describeFetchError(err) })
  }
})

export default router
