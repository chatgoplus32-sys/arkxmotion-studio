import { Router, Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { contentDispositionFilename } from '../../shared/downloadName.js'
import { assertSafeSourceUrlPin, UploadError } from '../lib/uploadGuards.js'
import { fetchPinned, type ResolvedAddress } from '../lib/ssrfGuard.js'
import db from '../db.js'
import { matchRefreshToken } from '../lib/refreshToken.js'

const router = Router()

// Keamanan (P0-6 audit penuh 7 Des 2026): proxy ini dulu tanpa auth, cek
// hostname cuma regex string, dan `redirect: 'follow'` tanpa validasi ulang
// — domain penyerang yang resolve ke 127.0.0.1/169.254.169.254 lolos, begitu
// juga redirect 302 ke IP privat. Sekarang:
//   • Wajib login member: Bearer access token ATAU cookie httpOnly
//     `arkx_session` (refresh JWT, pola yang sama dengan tts.ts). Jalur
//     cookie sengaja dipertahankan supaya pemakaian sebagai `<video src>`
//     dan unduhan lewat anchor (`downloadExternalViaProxy`) tetap jalan —
//     keduanya tidak bisa mengirim header Authorization, tapi browser
//     otomatis mengirim cookie same-origin.
//   • URL awal + SETIAP hop redirect divalidasi `assertSafeSourceUrlPin`
//     (resolve DNS + tolak IP privat, maks 3 redirect) dan koneksinya
//     di-pin ke IP hasil validasi hop itu (anti TOCTOU DNS-rebinding:
//     fetch biasa sesudah validasi me-resolve ulang).
//   • Rate limit per user + batas byte stream supaya satu URL tidak
//     dipakai membanjiri VPS.
const REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || (process.env.JWT_SECRET || '') + '-refresh'

const PROXY_TIMEOUT_MS = 55_000
const MAX_REDIRECTS = 3
const MAX_PROXY_BYTES = 500 * 1024 * 1024
const RATE_WINDOW_MS = 10 * 60 * 1000
const RATE_LIMIT = 1200
const rateBuckets = new Map<number, { start: number; count: number }>()

interface ProxyAuthRequest extends Request {
  user?: { id: number; email: string; role: string }
}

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

/** Login member lewat Bearer access token atau cookie refresh `arkx_session`. */
function authenticateVideoProxy(req: ProxyAuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers['authorization']
  const bearer = authHeader && authHeader.split(' ')[1]
  if (bearer) {
    try {
      const secret = process.env.JWT_SECRET
      if (!secret) throw new Error('JWT_SECRET env var is required')
      req.user = jwt.verify(bearer, secret) as { id: number; email: string; role: string }
      return next()
    } catch {
      return res.status(401).json({ ok: false, error: 'Access token required' })
    }
  }

  const raw = parseCookies(req)['arkx_session']
  if (!raw) return res.status(401).json({ ok: false, error: 'Access token required' })
  try {
    const payload = jwt.verify(raw, REFRESH_SECRET, { algorithms: ['HS256'] }) as { kind?: string; id?: number; email?: string }
    if (payload.kind !== 'refresh' || !payload.id) {
      return res.status(401).json({ ok: false, error: 'Access token required' })
    }
    const row = db
      .prepare('SELECT email, role, refresh_token, refresh_token_hash, refresh_prev_hash, refresh_prev_expires FROM users WHERE id = ?')
      .get(payload.id) as
      | {
          email?: string
          role?: string
          refresh_token?: string | null
          refresh_token_hash?: string | null
          refresh_prev_hash?: string | null
          refresh_prev_expires?: string | null
        }
      | undefined
    // Dual-read + grace rotasi, sama seperti requireProPage.
    if (!row || matchRefreshToken(row, raw) === 'none') {
      return res.status(401).json({ ok: false, error: 'Access token required' })
    }
    req.user = { id: payload.id, email: row.email || payload.email || '', role: row.role || 'member' }
    return next()
  } catch {
    return res.status(401).json({ ok: false, error: 'Access token required' })
  }
}

function rateLimitVideoProxy(req: ProxyAuthRequest, res: Response, next: NextFunction) {
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ ok: false, error: 'Access token required' })
  const now = Date.now()
  const prior = rateBuckets.get(userId)
  if (!prior || now - prior.start >= RATE_WINDOW_MS) {
    rateBuckets.set(userId, { start: now, count: 1 })
    return next()
  }
  if (prior.count >= RATE_LIMIT) {
    return res.status(429).json({ ok: false, error: 'Terlalu banyak permintaan video-proxy — coba lagi sebentar lagi' })
  }
  prior.count += 1
  if (rateBuckets.size > 3000) {
    for (const [k, v] of rateBuckets) {
      if (now - v.start >= RATE_WINDOW_MS) rateBuckets.delete(k)
      if (rateBuckets.size <= 2500) break
    }
  }
  return next()
}

/** Petakan error validasi URL ke status: tujuan terlarang → 403, lainnya ikut UploadError. */
function ssrfStatus(err: unknown): number {
  if (err instanceof UploadError) {
    if (err.status === 400 && /tidak diizinkan/i.test(err.message)) return 403
    return err.status
  }
  return 502
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * Fetch dengan validasi SSRF + pin IP di tiap hop: URL awal dan setiap
 * target redirect harus lolos `assertSafeSourceUrlPin` (DNS resolve +
 * tolak IP privat) dan koneksi pergi ke alamat tervalidasi itu, bukan
 * hasil resolve kedua. Mengembalikan respons final.
 */
async function fetchValidated(
  initial: { url: URL; addresses: ResolvedAddress[] },
  upstreamHeaders: Record<string, string>,
): Promise<globalThis.Response> {
  let { url: current, addresses } = initial
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), PROXY_TIMEOUT_MS)
    let res: globalThis.Response
    try {
      res = await fetchPinned(current, {
        headers: upstreamHeaders,
        redirect: 'manual',
        signal: ctrl.signal,
      }, addresses)
    } finally {
      clearTimeout(timer)
    }
    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get('location')
      try { await res.body?.cancel() } catch { /* abaikan */ }
      if (!location) throw new UploadError(502, 'Upstream mengembalikan redirect tanpa tujuan')
      if (hop === MAX_REDIRECTS) throw new UploadError(400, 'Terlalu banyak redirect')
      ;({ url: current, addresses } = await assertSafeSourceUrlPin(new URL(location, current).toString()))
      continue
    }
    return res
  }
  throw new UploadError(400, 'Terlalu banyak redirect')
}

router.get('/', authenticateVideoProxy, rateLimitVideoProxy, async (req: ProxyAuthRequest, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', '*')
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Type')
  if (req.method === 'OPTIONS') return res.status(200).end()

  const url = req.query.url as string
  if (!url || !url.startsWith('http')) return res.status(400).json({ ok: false, error: 'Missing or invalid url param' })
  // Mode unduh: header attachment → browser streaming ke disk (tanpa buffer
  // seluruh file di memori), dengan nama file yang diminta klien.
  const download = String(req.query.download || '') === '1'
  const downloadName = typeof req.query.name === 'string' ? req.query.name : ''

  try {
    // Validasi awal (hostname/IP + DNS resolve) sebelum fetch apa pun.
    // Rewrite `localhost` → createpulse.online yang lama dihapus: URL
    // localhost adalah SSRF, bukan alamat CDN yang sah.
    const initialPin = await assertSafeSourceUrlPin(url)
    const initial = initialPin.url

    const isMeitu = /meitudata\.com/i.test(initial.hostname)
    const isCatbox = /catbox\.moe|litter\.box|files\.catbox/i.test(initial.hostname)
    const isLeonardo = /cdn\.leonardo\.ai|cloud\.leonardo\.ai/i.test(initial.hostname)

    const upstreamHeaders: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': '*/*',
    }
    if (isMeitu) { upstreamHeaders['Referer'] = 'https://www.roboneo.com/'; upstreamHeaders['Origin'] = 'https://www.roboneo.com' }
    if (isCatbox) { upstreamHeaders['Accept'] = '*/*' }
    if (isLeonardo) { upstreamHeaders['Referer'] = 'https://app.leonardo.ai/'; upstreamHeaders['Origin'] = 'https://app.leonardo.ai' }
    if (req.headers.range) upstreamHeaders['Range'] = req.headers.range

    const upstream = await fetchValidated(initialPin, upstreamHeaders)

    if (!upstream.ok && upstream.status !== 206) {
      const errText = await upstream.text().catch(() => `Upstream: ${upstream.status}`)
      return res.status(upstream.status).json({ ok: false, error: errText.slice(0, 500) })
    }

    const contentType = upstream.headers.get('content-type') || ''
    const contentLength = upstream.headers.get('content-length')
    const contentRange = upstream.headers.get('content-range')
    const resolvedType = /^video\//i.test(contentType) || /^image\/(png|jpe?g|webp|gif|avif)/i.test(contentType)
      ? contentType.split(';')[0]
      : 'video/mp4'

    res.setHeader('Content-Type', resolvedType)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    if (contentLength) res.setHeader('Content-Length', contentLength)
    if (contentRange) res.setHeader('Content-Range', contentRange)
    if (upstream.status === 206) res.setHeader('Content-Range', contentRange || `bytes 0-/${contentLength || '?'}`)
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', 'public, max-age=300, no-transform')
    res.setHeader('X-Accel-Buffering', 'no')
    if (download) res.setHeader('Content-Disposition', contentDispositionFilename(downloadName))

    if (req.method === 'HEAD') {
      try { await upstream.body?.cancel() } catch { /* abaikan */ }
      return res.status(200).end()
    }

    const body = upstream.body
    if (!body) return res.status(502).json({ ok: false, error: 'No body from upstream' })

    const sendStatus = upstream.status === 206 ? 206 : 200
    const reader = body.getReader()
    let streamed = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        streamed += value.byteLength
        if (streamed > MAX_PROXY_BYTES) {
          // Upstream mengirim lebih dari batas: hentikan stream (respons
          // terpotong, bukan error — header sudah terkirim).
          await reader.cancel().catch(() => {})
          break
        }
        if (!res.headersSent) res.statusCode = sendStatus
        const ok = res.write(value)
        if (!ok) await new Promise<void>((resolve) => res.once('drain', () => resolve()))
      }
    } catch (streamErr: any) {
      if (streamErr?.name === 'AbortError' || streamErr?.message?.includes('abort')) return
      console.error('[video-proxy] stream error:', streamErr.message)
    }
    res.end()
  } catch (err: any) {
    if (err?.name === 'AbortError' || err?.message?.includes('abort')) {
      if (!res.headersSent) return res.status(504).json({ ok: false, error: 'Upstream timeout' })
      return
    }
    console.error('[video-proxy] error:', err.message)
    if (!res.headersSent) {
      return res.status(ssrfStatus(err)).json({ ok: false, error: 'Proxy error' })
    }
  }
})

export default router
