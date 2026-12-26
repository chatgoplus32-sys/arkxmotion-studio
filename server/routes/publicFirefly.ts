import { Router, Request, Response } from 'express'
import { authenticateToken } from '../middleware/auth.js'
import { fetchAllowlistedPinned, isSafeFireflyPath, validateAllowedFireflyUrlPin } from '../lib/ssrfGuard.js'

// Proxy Firefly (Adobe).
//
//   GET  ?path=<endpoint>  → teruskan ke /v1/<endpoint> dengan header auth klien
//   POST { url, method, body, headers, pollMode } → teruskan request apa adanya
//
// Keamanan (P0 audit animasi 7 Des 2026): mode POST dulu meneruskan URL apa
// pun dari pemanggil ke `fetch(url)` tanpa auth — SSRF penuh, termasuk ke
// layanan internal di 127.0.0.1. Sekarang POST wajib login member
// (`authenticateToken`) dan URL dikunci ke host Adobe saja. Mode GET tidak
// butuh auth member karena header `Authorization`-nya membawa token Adobe
// milik pemanggil sendiri — tapi host-nya sudah dikunci ke firefly.adobe.io
// dan `path` divalidasi supaya tidak bisa keluar dari `/v1/`.
const router = Router()

const FIREFLY_API = 'https://firefly.adobe.io'

function header(req: Request, name: string): string {
  const value = req.headers[name]
  return typeof value === 'string' ? value : ''
}

// Mode 1: balance / endpoint GET sederhana.
router.get('/', async (req: Request, res: Response) => {
  const path = typeof req.query.path === 'string' ? req.query.path : ''
  // Whitelist GET kunci-client: hanya cek saldo yang dipakai klien.
  if (path !== 'credits/balance' || !isSafeFireflyPath(path)) {
    return res.status(400).json({ ok: false, error: 'Path Firefly tidak diizinkan' })
  }

  const authHeader = header(req, 'authorization')
  const apiKey = header(req, 'x-api-key')
  const accountId = header(req, 'x-account-id')

  const fetchHeaders: Record<string, string> = {
    accept: '*/*',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    origin: 'https://firefly.adobe.com',
    referer: 'https://firefly.adobe.com/',
  }
  if (authHeader) fetchHeaders['authorization'] = authHeader
  if (apiKey) fetchHeaders['x-api-key'] = apiKey
  if (accountId) fetchHeaders['x-account-id'] = accountId

  try {
    // Koneksi di-pin ke IP hasil validasi + redirect divalidasi ulang ke
    // allowlist Adobe (anti TOCTOU DNS-rebinding; fetch biasa me-resolve
    // ulang sesudah validasi dan mengikuti redirect ke mana pun).
    const r = await fetchAllowlistedPinned(
      `${FIREFLY_API}/v1/${path}`,
      { method: 'GET', headers: fetchHeaders },
      validateAllowedFireflyUrlPin,
    )
    const text = await r.text()
    let data: any
    try { data = JSON.parse(text) } catch { data = { raw: text } }
    console.log(`[firefly-proxy] GET /v1/${path} → ${r.status}`)
    if (!r.ok) return res.status(r.status).json({ ok: false, error: text.slice(0, 300) })
    return res.json(data)
  } catch (err: any) {
    return res.status(502).json({ ok: false, error: err.message })
  }
})

// Mode 2: generate/poll — request diteruskan ke URL Adobe yang diizinkan.
// Wajib login member (SSRF): tanpa auth, siapa pun bisa menyuruh VPS fetch
// URL internal. `url` dikunci ke host Adobe; method hanya GET/POST; header
// kustom dari body TIDAK lagi digabung (tidak dipakai frontend, dan bisa
// menimpa header Authorization/Origin yang diset server).
router.post('/', authenticateToken, async (req: Request, res: Response) => {
  const token = header(req, 'x-firefly-token')
  const apiKey = header(req, 'x-firefly-api-key')
  const account = header(req, 'x-firefly-account')
  const session = header(req, 'x-firefly-session')
  const nonce = header(req, 'x-firefly-nonce')
  const arpSession = header(req, 'x-firefly-arp')

  const { url, method, body, pollMode } = req.body || {}

  if (!url) {
    return res.status(400).json({ ok: false, error: 'Missing url or path' })
  }

  const upstreamMethod = (method || 'POST').toUpperCase()
  if (upstreamMethod !== 'GET' && upstreamMethod !== 'POST') {
    return res.status(400).json({ ok: false, error: 'Method not allowed' })
  }

  // Allowlist host Adobe + DNS resolve harus publik (P0-6 audit penuh 7 Des
  // 2026): cek hostname saja rentan DNS rebinding. Alamat tervalidasi ini
  // di-pin ke koneksi di bawah — validasi saja lalu fetch biasa masih
  // TOCTOU (resolve kedua bisa menunjuk IP internal).
  let initialPin
  try {
    initialPin = await validateAllowedFireflyUrlPin(url)
  } catch {
    return res.status(403).json({ ok: false, error: 'URL target tidak diizinkan (hanya host Adobe)' })
  }

  try {
    const isPoll = pollMode === true

    const fetchHeaders: Record<string, string> = {
      'Authorization': `Bearer ${token}`,
      'accept': '*/*',
      'cache-control': 'no-cache',
      'pragma': 'no-cache',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
      'origin': 'https://firefly.adobe.com',
      'referer': 'https://firefly.adobe.com/',
    }

    if (!isPoll) {
      if (apiKey) fetchHeaders['x-api-key'] = apiKey
      if (nonce) fetchHeaders['x-nonce'] = nonce
      if (arpSession) fetchHeaders['x-arp-session-id'] = arpSession
      if (account) fetchHeaders['x-gw-ims-user-id'] = account
      if (session && !arpSession) fetchHeaders['x-arp-session-id'] = session
      fetchHeaders['sec-fetch-site'] = 'cross-site'
      fetchHeaders['sec-fetch-mode'] = 'cors'
      fetchHeaders['sec-fetch-dest'] = 'empty'
    }
    // Header kustom dari body sengaja TIDAK digabung: tidak dipakai frontend,
    // dan bisa menimpa Authorization/Origin yang diset server.

    const fetchOpts: RequestInit = {
      method: upstreamMethod,
      headers: fetchHeaders,
    }
    if (body && upstreamMethod !== 'GET') {
      if (body.base64Body && body.binaryContentType) {
        fetchOpts.body = Buffer.from(body.base64Body, 'base64')
        fetchHeaders['content-type'] = body.binaryContentType
      } else {
        fetchHeaders['content-type'] = 'application/json'
        fetchOpts.body = JSON.stringify(body)
      }
    }

    const r = await fetchAllowlistedPinned(url, fetchOpts, validateAllowedFireflyUrlPin, {
      initial: initialPin,
    })
    const text = await r.text()
    console.log(`[firefly-proxy] ${isPoll ? 'POLL' : 'SUBMIT'} ${upstreamMethod} ${url} → ${r.status}`)

    let data: any
    try { data = JSON.parse(text) } catch { data = { raw: text } }

    if (isPoll) {
      const taskStatus = r.headers.get('x-task-status') || ''
      if (taskStatus) res.setHeader('X-Task-Status', taskStatus)
      const accessError = r.headers.get('x-access-error') || ''
      if (accessError) res.setHeader('X-Access-Error', accessError)
    }

    if (!r.ok) {
      return res.status(r.status).json({ ok: false, status: r.status, data, error: text.slice(0, 300) })
    }

    return res.json({ ok: true, data })
  } catch (err: any) {
    console.error('[firefly-proxy] error:', err.message)
    return res.status(502).json({ ok: false, error: err.message })
  }
})

export default router
