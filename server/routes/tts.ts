// ─── Gemini TTS same-origin (/api/tts) ──────────────────────────────────────
// Dipakai ARKX Animasi untuk voice-over Gemini (naskah dikirim ke server
// hanya saat pengguna menekan tombol buat suara). Kunci memakai gerbang yang
// sama dengan AI Studio: app_settings 'studio_gemini_key' dengan cadangan
// env GEMINI_API_KEY, dan pencatatan pemakaian di studio_ai_usage (ikut
// batas harian AI Studio).
//
// Gerbang akses memakai cookie httpOnly `arkx_session` (refresh JWT) +
// plan Pro/admin — sama seperti requireProPage, tapi jawaban JSON.
import { Router, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import db from '../db.js'
import { recordStudioUsage, studioDailyCap, studioGeminiKey, studioUsageToday } from '../lib/studioAi.js'
import { getLicenseState } from '../lib/license.js'
import { matchRefreshToken } from '../lib/refreshToken.js'
import { ALLOWED_VOICES, DELIVERY, MAX_TEXT_CHARS, TTS_MODEL, isWav, mintaGeminiTts, wavDariJawabanTts, wrapPcmAsWav } from '../lib/geminiTts.js'

const router = Router()

const REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || (process.env.JWT_SECRET || '') + '-refresh'

const RATE_WINDOW_MS = 10 * 60 * 1000
const RATE_LIMIT = 6
const rateBuckets = new Map<string, { start: number; count: number }>()

type ProContext = { id: number; ok: boolean }

function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {}
  const raw = req.headers.cookie
  if (typeof raw !== 'string') return out
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) {
      try { out[k] = decodeURIComponent(v) } catch { out[k] = v }
    }
  }
  return out
}

/**
 * Gerbang Pro via cookie httpOnly `arkx_session` (refresh JWT). Jawaban JSON
 * karena endpoint ini dikonsumsi fetch() dari halaman statis, bukan navigasi.
 * Mengembalikan konteks user bila lolos, atau null (respons sudah dikirim).
 */
function requireProApi(req: Request, res: Response): ProContext | null {
  const raw = parseCookies(req)['arkx_session']
  if (!raw) {
    res.status(401).json({ error: 'unauthenticated' })
    return null
  }
  try {
    const payload = jwt.verify(raw, REFRESH_SECRET, { algorithms: ['HS256'] }) as { kind?: string; id?: number }
    if (payload.kind !== 'refresh' || !payload.id) {
      res.status(401).json({ error: 'unauthenticated' })
      return null
    }
    const row = db
      .prepare('SELECT role, plan, approved, refresh_token, refresh_token_hash, refresh_prev_hash, refresh_prev_expires FROM users WHERE id = ?')
      .get(payload.id) as
      | {
          role?: string
          plan?: string
          approved?: number
          refresh_token?: string | null
          refresh_token_hash?: string | null
          refresh_prev_hash?: string | null
          refresh_prev_expires?: string | null
        }
      | undefined
    // Dual-read + grace rotasi, sama seperti requireProPage.
    if (!row || matchRefreshToken(row, raw) === 'none') {
      res.status(401).json({ error: 'unauthenticated' })
      return null
    }
    const isPro = row.role === 'admin' || row.plan === 'pro'
    if (!isPro) {
      res.status(403).json({ error: 'pro_required' })
      return null
    }
    const lic = getLicenseState(payload.id)
    if (lic.kind === 'MONTHLY_LICENSE' && !lic.isActive) {
      res.status(403).json({ error: 'license_expired', licensePath: '/license' })
      return null
    }
    return { id: payload.id, ok: true }
  } catch {
    res.status(401).json({ error: 'unauthenticated' })
    return null
  }
}

function rateLimit(key: string): number {
  const now = Date.now()
  const prior = rateBuckets.get(key)
  if (!prior || now - prior.start >= RATE_WINDOW_MS) {
    rateBuckets.set(key, { start: now, count: 1 })
    return 0
  }
  if (prior.count >= RATE_LIMIT) {
    return Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - prior.start)) / 1000))
  }
  prior.count += 1
  if (rateBuckets.size > 3000) {
    for (const [k, v] of rateBuckets) {
      if (now - v.start >= RATE_WINDOW_MS) rateBuckets.delete(k)
      if (rateBuckets.size <= 2500) break
    }
  }
  return 0
}

function jsonError(res: Response, status: number, code: string, extra?: Record<string, unknown>) {
  res.status(status).setHeader('Cache-Control', 'no-store, private').json({ error: code, ...extra })
}

// Status TTS — aman dipanggil tanpa auth (hanya boolean "configured").
router.get('/tts/status', (_req, res: Response) => {
  res.setHeader('Cache-Control', 'no-store')
  res.json({ configured: !!studioGeminiKey(), maxChars: MAX_TEXT_CHARS })
})

router.post('/tts', async (req, res: Response) => {
  const ctx = requireProApi(req, res)
  if (!ctx) return

  const apiKey = studioGeminiKey()
  if (!apiKey) return jsonError(res, 503, 'tts_not_configured')

  const cap = studioDailyCap()
  const used = studioUsageToday(ctx.id)
  if (used >= cap) return jsonError(res, 429, 'rate_limited', { retryAfter: 3600 })

  const retryAfter = rateLimit(String(ctx.id))
  if (retryAfter) {
    res.setHeader('Retry-After', String(retryAfter))
    return jsonError(res, 429, 'rate_limited', { retryAfter })
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return jsonError(res, 400, 'invalid_json')
  }
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  const voice = typeof body.voice === 'string' ? body.voice : ''
  const delivery = typeof body.delivery === 'string' ? body.delivery : 'natural'
  if (!text) return jsonError(res, 400, 'text_required')
  if (text.length > MAX_TEXT_CHARS) return jsonError(res, 413, 'text_too_long', { maxChars: MAX_TEXT_CHARS })
  if (!ALLOWED_VOICES.has(voice)) return jsonError(res, 400, 'voice_invalid')
  if (!Object.prototype.hasOwnProperty.call(DELIVERY, delivery)) {
    return jsonError(res, 400, 'delivery_invalid')
  }

  const startedAt = Date.now()
  let upstream: globalThis.Response
  try {
    upstream = await mintaGeminiTts(apiKey, { text, voice, delivery })
  } catch (error) {
    recordStudioUsage(ctx.id, TTS_MODEL, 'tts', 0, Date.now() - startedAt)
    const name = (error as Error)?.name
    return jsonError(res, 502, name === 'TimeoutError' || name === 'AbortError' ? 'tts_timeout' : 'tts_unavailable')
  }

  const ms = Date.now() - startedAt
  recordStudioUsage(ctx.id, TTS_MODEL, 'tts', upstream.status, ms)

  if (!upstream.ok) {
    // Jangan pernah meneruskan body upstream (bisa memuat detail sensitif).
    if (upstream.status === 429) {
      res.setHeader('Retry-After', '30')
      return jsonError(res, 429, 'tts_quota')
    }
    if (upstream.status === 401 || upstream.status === 403) return jsonError(res, 502, 'tts_permission_denied')
    if (upstream.status === 404) return jsonError(res, 502, 'tts_model_unavailable')
    if (upstream.status === 400) return jsonError(res, 422, 'tts_request_rejected')
    return jsonError(res, 502, 'tts_unavailable')
  }

  let response: any
  try {
    response = await upstream.json()
  } catch {
    return jsonError(res, 502, 'tts_empty')
  }
  const wav = wavDariJawabanTts(response)
  if (!wav) return jsonError(res, 502, 'tts_empty')
  res.setHeader('Content-Type', 'audio/wav')
  res.setHeader('Content-Length', String(wav.byteLength))
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Disposition', 'inline; filename="arkx-voice-over.wav"')
  res.send(wav)
})

export default router
