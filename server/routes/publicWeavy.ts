import { Router, Request, Response } from 'express'
import { ProxyAgent, type Dispatcher } from 'undici'
import { describeFetchError, fetchWithTimeout } from '../lib/fetchTimeout.js'

/**
 * Relay server-side untuk Weavy (api.weavy.ai).
 *
 * Kenapa ada: api.weavy.ai dilindungi Cloudflare dan memblok semua IP
 * datacenter, dan CORS-nya hanya mengizinkan https://app.weavy.ai. Jadi
 * browser memanggil rute same-origin ini, lalu server meneruskan lewat proxy
 * residential (WEAVY_PROXY_URL) dengan header asal ala app.weavy.ai.
 *
 * Rute ini TIDAK memakai kredensial server: token datang dari klien dan
 * diteruskan apa adanya (di-refresh dulu bila ternyata refresh token). Token
 * dan URL proxy tidak pernah dicetak ke log.
 */
const router = Router()

const WEAVY_ORIGIN = 'https://app.weavy.ai'
const WEAVY_API_BASE = 'https://api.weavy.ai/api'
// Kunci publik Firebase (bukan rahasia) yang dipakai app.weavy.ai untuk
// menukar refresh token jadi id_token.
const GOOGLE_REFRESH_URL =
  'https://securetoken.googleapis.com/v1/token?key=AIzaSyC-qLy3TFyXMogJPfMkZJ9H_q46hEu1sxI'
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// Dispatcher proxy di-cache per URL supaya koneksi dipakai ulang. URL-nya
// sering memuat kredensial, jadi JANGAN pernah dicetak.
let cachedProxyUrl = ''
let cachedDispatcher: Dispatcher | undefined
function proxyDispatcher(): Dispatcher | undefined {
  const url = (process.env.WEAVY_PROXY_URL || '').trim()
  if (!url) return undefined
  if (url !== cachedProxyUrl) {
    cachedProxyUrl = url
    cachedDispatcher = new ProxyAgent(url)
  }
  return cachedDispatcher
}

/** Token dari `Authorization: Bearer` atau `X-Weavy-Token`. */
function tokenFrom(req: Request): string {
  const auth = String(req.headers.authorization || '')
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim()
  return String(req.headers['x-weavy-token'] || '').trim()
}

/**
 * JWT Firebase selalu berawalan `eyJ` (base64url dari `{"`). Selain itu kita
 * anggap Firebase refresh token dan tukar dulu jadi id_token.
 */
function looksLikeJwt(token: string): boolean {
  return /^eyJ[A-Za-z0-9_-]*\./.test(token)
}

/**
 * Tukar refresh token jadi id_token. Panggilan ke Google TIDAK lewat proxy
 * residential — host ini tidak diblok Cloudflare.
 */
async function refreshFirebaseToken(refreshToken: string): Promise<string | null> {
  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }).toString()
    const r = await fetchWithTimeout(GOOGLE_REFRESH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    const json: any = await r.json().catch(() => null)
    const idToken = String(json?.id_token || '')
    return r.ok && idToken ? idToken : null
  } catch {
    return null
  }
}

router.all('/', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Weavy-Token')
  if (req.method === 'OPTIONS') return res.status(200).end()

  const subpath = String(req.query.path || '').replace(/^\/+/, '')
  if (!subpath) {
    return res.status(400).json({ ok: false, code: 'weavy_path_missing', error: 'Parameter path wajib diisi' })
  }

  // Tanpa proxy, request langsung pasti ditolak Cloudflare (403). Jangan coba
  // langsung — beri tahu admin supaya env-nya diisi.
  const dispatcher = proxyDispatcher()
  if (!dispatcher) {
    return res.status(503).json({
      ok: false,
      code: 'weavy_proxy_unconfigured',
      error:
        'WEAVY_PROXY_URL belum diset — relay Weavy butuh proxy residential (IP datacenter diblok Cloudflare).',
    })
  }

  let token = tokenFrom(req)
  if (!token) return res.status(401).json({ ok: false, code: 'weavy_token_missing' })
  if (!looksLikeJwt(token)) {
    const refreshed = await refreshFirebaseToken(token)
    if (!refreshed) return res.status(401).json({ ok: false, code: 'weavy_token_expired' })
    token = refreshed
  }

  // Host tidak boleh diganti lewat `path`: bangun di bawah base tetap, lalu
  // pastikan originnya tetap api.weavy.ai (bukan host lain).
  let target: URL
  try {
    target = new URL(`${WEAVY_API_BASE}/${subpath}`)
  } catch {
    return res.status(400).json({ ok: false, code: 'weavy_path_invalid', error: 'Path tidak valid' })
  }
  if (target.origin !== 'https://api.weavy.ai') {
    return res.status(400).json({ ok: false, code: 'weavy_path_invalid', error: 'Path harus di bawah api.weavy.ai' })
  }

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Origin: WEAVY_ORIGIN,
      Referer: `${WEAVY_ORIGIN}/`,
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
    }
    // `dispatcher` adalah ekstensi undici pada fetch; tipe RequestInit milik
    // @types/node memakai salinan undici-types sendiri, jadi pakai `any`.
    const init: any = { method: req.method, headers, dispatcher }
    if (req.method === 'POST') {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(req.body ?? {})
    }

    const r = await fetchWithTimeout(target.toString(), init)
    const text = await r.text()
    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }

    if (r.ok) {
      return res.status(r.status).json({ ok: true, status: r.status, data })
    }
    const pesan =
      (data && typeof data === 'object' && (data.error || data.message)) || `Upstream HTTP ${r.status}`
    return res.status(r.status).json({ ok: false, status: r.status, error: pesan, data })
  } catch (err: any) {
    // describeFetchError bisa memuat host proxy; redaksi kredensial di dalam
    // URL (user:pass@) supaya WEAVY_PROXY_URL tidak pernah bocor ke log.
    const pesanError = describeFetchError(err).replace(/\/\/[^/@\s]+@/g, '//***@')
    console.error('[weavy-relay] error:', pesanError)
    return res.status(502).json({ ok: false, code: 'weavy_upstream_error', error: pesanError })
  }
})

export default router
