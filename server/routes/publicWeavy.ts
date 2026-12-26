import { Router } from 'express'
import type { Request, Response } from 'express'
import { ProxyAgent, type Dispatcher } from 'undici'
import { describeFetchError, fetchWithTimeout } from '../lib/fetchTimeout.js'
import { userIdFromToken } from '../lib/appToken.js'
import { enqueueBridge } from '../lib/weavyBridge.js'
import { matchRelayPath, RELAY_ID } from '../lib/providerRelay.js'

/**
 * Relay server-side Weavy — pengganti jalur ekstensi Chrome.
 *
 * Kenapa ada: `api.weavy.ai` memblok semua IP datacenter lewat Cloudflare WAF
 * (403 HTML) dan CORS-nya hanya mengallowlist `https://app.weavy.ai`, jadi
 * browser di arkxmotion-studio.win tidak bisa memanggilnya langsung. Frontend
 * memanggil rute same-origin ini, server yang meneruskan.
 *
 * Kontrak kredensial mengikuti konvensi relay provider lain di repo (lihat
 * `server/lib/providerRelay.ts`): `Authorization: Bearer <token>` berisi
 * KREDENSIAL PROVIDER (token akun Weavy milik member) dan diteruskan apa
 * adanya, sedangkan `X-App-Token: <JWT ARKX>` berisi identitas app untuk log.
 * Ini juga persis yang dikirim frontend (`src/lib/weavy.ts`). Header
 * `X-Weavy-Token` tetap diterima sebagai alias bila ada pemanggil lama.
 *
 * Relay tetap passthrough (tidak memakai kredensial server), jadi identitas
 * member bersifat opsional untuk log — sama seperti jalur `kind: 'client'` di
 * `decideCredential`.
 *
 * Cakupan endpoint sengaja path-agnostik: spesifikasi api.txt belum ada, jadi
 * rute ini meneruskan path apa pun di bawah `https://api.weavy.ai` TANPA
 * memvalidasi bentuk respons per endpoint (lihat catatan di laporan).
 *
 * Yang tidak boleh terjadi, dan karena itu dijaga di sini:
 *  - request keluar tanpa proxy (pasti 403 CF) → 503 sebelum fetch;
 *  - host diganti lewat `?path` (SSRF) → 400;
 *  - token / Authorization / kredensial proxy tercetak ke log → diredaksi.
 */
const router = Router()

const WEAVY_HOST = 'api.weavy.ai'
const WEAVY_ORIGIN = 'https://app.weavy.ai'
// Upstream Weavy sebenarnya ada di bawah `/api` (ekstensi lama & src/lib/weavy.ts:
// `WEAVY_API = 'https://api.weavy.ai/api'` + path `/v1/...`). Frontend karena itu
// cukup mengirim `?path=/v1/...`. Kalau api.txt nanti menyatakan lain, satu
// konstanta ini yang berubah.
const WEAVY_UPSTREAM = `https://${WEAVY_HOST}`
const WEAVY_API_BASE = `${WEAVY_UPSTREAM}/api`
const FIREBASE_TOKEN_URL = 'https://securetoken.googleapis.com/v1/token'
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
// Token hidup 15 menit; jangan biarkan upstream menggantung koneksi.
const UPSTREAM_TIMEOUT_MS = 30_000

// ── Proxy ────────────────────────────────────────────────────────────────
// Dispatcher di-cache per URL supaya koneksi dipakai ulang. URL proxy memuat
// kredensial, jadi tidak pernah dicetak.
const dispatcherCache = new Map<string, Dispatcher>()

function proxyList(): string[] {
  const satu = (process.env.WEAVY_PROXY_URL || '').trim()
  const banyak = (process.env.WEAVY_PROXY_URLS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  // WEAVY_PROXY_URL tetap didahulukan sehingga perilakunya tidak berubah bila
  // admin hanya mengisi satu variabel.
  return [...new Set([satu, ...banyak].filter(Boolean))]
}

let rotasi = 0
function nextDispatcher(): Dispatcher | null {
  const list = proxyList()
  if (!list.length) return null
  const url = list[rotasi++ % list.length]
  let d = dispatcherCache.get(url)
  if (!d) {
    try {
      d = new ProxyAgent(url)
    } catch {
      // URL proxy cacat (mis. skema tidak didukung) → anggap tidak terpasang.
      return null
    }
    dispatcherCache.set(url, d)
  }
  return d
}

// ── Path ─────────────────────────────────────────────────────────────────
let lastPathError = ''

/**
 * Ubah `?path` jadi URL upstream yang host-nya DIJAMIN api.weavy.ai.
 *
 * Semua bentuk penyimpangan ditolak SEBELUM URL dibuat: skema absolut
 * (`https://evil`), protocol-relative (`//evil`), backslash (`\\evil` — beberapa
 * parser memperlakukannya seperti `/`), segmen `..`, dan encoding ganda
 * (`%2F%2Fevil`, `%252F`). Setelah itu masih ada pengecekan terakhir pada
 * `origin` hasil `new URL`, sebagai jaring pengaman bila ada trik parser yang
 * belum terpikirkan.
 */
function buildUpstreamUrl(rawPath: unknown): string | null {
  lastPathError = ''
  const path = String(rawPath ?? '').trim()
  if (!path) {
    lastPathError = 'weavy_path_missing'
    return null
  }

  // Kontrak: `?path` wajib relatif DENGAN slash awal (`/v1/...`). Tanpa ini
  // `v1/credits` dan `/v1/credits` jadi dua bentuk untuk arti yang sama.
  if (!path.startsWith('/')) {
    lastPathError = 'weavy_path_invalid'
    return null
  }

  // Slash/backslash/persen ter-encode selalu ditolak. Path Weavy yang sah
  // (`/v1/workspaces`, `/v1/batches/<id>/status`) tak pernah butuh `%2F`;
  // mengizinkannya cuma membuka jalan SSRF lewat dekode berlapis (`%252F`).
  if (/%2f|%5c|%25/i.test(path)) {
    lastPathError = 'weavy_path_invalid'
    return null
  }

  let decoded = path
  // Dekode berulang (maks 3) supaya `%252F%252F` juga terbuka jadi `//`.
  for (let i = 0; i < 3; i++) {
    let next: string
    try {
      next = decodeURIComponent(decoded)
    } catch {
      lastPathError = 'weavy_path_invalid'
      return null
    }
    if (next === decoded) break
    decoded = next
  }

  const kandidat = [path, decoded]
  for (const s of kandidat) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
      lastPathError = 'weavy_path_invalid' // skema absolut, mis. https:evil
      return null
    }
    if (s.includes('\\')) {
      lastPathError = 'weavy_path_invalid' // backslash bisa jadi pemisah di parser lain
      return null
    }
    if (s.startsWith('//')) {
      lastPathError = 'weavy_path_invalid' // `//host` = protocol-relative
      return null
    }
    if (s.split(/[/\\]/).some((seg) => seg === '..')) {
      lastPathError = 'weavy_path_invalid' // traversal
      return null
    }
  }

  const subpath = decoded.replace(/^\/+/, '')
  let target: URL
  try {
    // URL relatif ("https://api" tanpa slash + "v1") bukan yang kita mau,
    // jadi base selalu tanpa trailing slash dan kita tempel "/".
    target = new URL(`${WEAVY_API_BASE}/${subpath}`)
  } catch {
    lastPathError = 'weavy_path_invalid'
    return null
  }
  if (target.origin !== WEAVY_UPSTREAM || target.hostname !== WEAVY_HOST) {
    lastPathError = 'weavy_path_invalid'
    return null
  }
  return target.toString()
}

// ── Token ────────────────────────────────────────────────────────────────
/**
 * Token Weavy dari KREDENSIAL PROVIDER di `Authorization: Bearer`, sesuai
 * konvensi relay lain (`Authorization` = kunci provider). `X-Weavy-Token`
 * diterima sebagai alias. `Authorization` non-Bearer dianggap token mentah.
 */
function tokenFrom(req: Request): string {
  const alias = String(req.headers['x-weavy-token'] || '').trim()
  if (alias) return alias
  const auth = String(req.headers.authorization || '')
  return auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : auth.trim()
}

/** Identitas member ARKX dari `X-App-Token`; hanya untuk log, boleh kosong. */
function memberIdFrom(req: Request): number | null {
  const h = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(h) ? h[0] : h)
}

/** JWT Firebase selalu diawali `eyJ` (base64url dari `{"`). */
export function looksLikeJwt(token: string): boolean {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\./.test(token)
}

/** Refresh token Firebase versi baru berawalan `AMf-vB` (varian lama: `AMf-`). */
export function looksLikeRefreshToken(token: string): boolean {
  return /^AMf-/.test(token)
}

function firebaseKeyFrom(body: unknown): string {
  const dariEnv = (process.env.WEAVY_FIREBASE_API_KEY || '').trim()
  if (dariEnv) return dariEnv
  const b = body as { firebaseApiKey?: unknown } | undefined
  const dariBody = typeof b?.firebaseApiKey === 'string' ? b.firebaseApiKey.trim() : ''
  return dariBody
}

/**
 * Tukar refresh token jadi `id_token`. Panggilan ke Google TIDAK lewat proxy
 * residential — securetoken.googleapis.com tidak diblok Cloudflare, dan proxy
 * tetap hanya untuk lalu lintas Weavy.
 */
async function refreshFirebaseToken(refreshToken: string, apiKey: string): Promise<string | null> {
  if (!apiKey) return null
  try {
    const r = await fetchWithTimeout(`${FIREBASE_TOKEN_URL}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
      timeoutMs: 15_000,
    })
    const json: any = await r.json().catch(() => null)
    const idToken = String(json?.id_token || '')
    return r.ok && idToken ? idToken : null
  } catch {
    return null
  }
}

// ── Util ─────────────────────────────────────────────────────────────────
/**
 * Buang kredensial dari pesan error sebelum ditulis ke log: userinfo URL
 * (`http://user:pass@host` → `http://***@host`), token `Bearer <...>`, dan
 * sisa JWT (`eyJ...`). Berlapis supaya pesan fetch dari sumber tak terduga
 * tidak bisa membocorkan token.
 */
export function redact(text: string): string {
  return String(text)
    .replace(/Bearer\s+\S+/gi, 'Bearer ***')
    .replace(/eyJ[^\s]*/g, '***')
    .replace(/\/\/[^/@\s]+@/g, '//***@')
}

function bodyOf(req: Request): { body: unknown; source: Record<string, unknown> } {
  const body = req.body ?? {}
  // `firebaseApiKey` adalah parameter relay, bukan isi permintaan Weavy.
  const source =
    body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  return { body, source }
}

// ── Route ────────────────────────────────────────────────────────────────
router.all('/', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Weavy-Token, X-App-Token',
  )
  if (req.method === 'OPTIONS') return res.status(200).end()

  const { source } = bodyOf(req)

  // Identitas member bersifat opsional (client-key passthrough). Tidak dipakai
  // untuk menolak; hanya memperkaya log.
  const userId = memberIdFrom(req)

  // 1. Path wajib & harus di bawah api.weavy.ai.
  const upstream = buildUpstreamUrl(req.query.path)
  if (!upstream) {
    if (lastPathError === 'weavy_path_missing') {
      return res.status(400).json({
        ok: false,
        code: 'weavy_path_missing',
        error: 'Parameter path wajib diisi, mis. ?path=/v1/credits',
      })
    }
    return res.status(400).json({
      ok: false,
      code: 'weavy_path_invalid',
      error: 'Path harus relatif dan berada di bawah api.weavy.ai.',
    })
  }

  // 1b. Whitelist method+path yang dipakai klien — sebelum proxy/token/
  // jembatan disentuh. Relay bukan proxy umum ke api.weavy.ai.
  const WEAVY_ALLOWED = [
    { method: 'GET', pattern: /^v1\/workspaces$/ },
    { method: 'GET', pattern: /^v1\/credits$/ },
    { method: 'POST', pattern: /^v1\/batches\/recipes\/execute$/ },
    { method: 'GET', pattern: new RegExp(`^v1/batches/${RELAY_ID}/status$`) },
  ]
  if (!matchRelayPath(req.method, req.query.path, WEAVY_ALLOWED)) {
    return res.status(400).json({
      ok: false,
      code: 'weavy_path_not_allowed',
      error: 'Path Weavy tidak diizinkan.',
    })
  }

  // 2. Egress: tanpa proxy jangan coba langsung — hasilnya cuma 403 CF dan
  //    antrean request sia-sia.
  const dispatcher = nextDispatcher()
  if (!dispatcher) {
    return res.status(503).json({
      ok: false,
      code: 'weavy_proxy_unconfigured',
      error:
        'Relay Weavy belum dikonfigurasi admin: WEAVY_PROXY_URL belum diset (IP server diblok Cloudflare).',
    })
  }

  // 3. Token Weavy: JWT langsung dipakai, refresh token ditukar dulu.
  let token = tokenFrom(req)
  if (!token) {
    return res.status(401).json({
      ok: false,
      code: 'weavy_token_missing',
      error: 'Token Weavy belum diisi (Authorization: Bearer <token Weavy>).',
    })
  }
  if (!looksLikeJwt(token)) {
    if (!looksLikeRefreshToken(token)) {
      return res.status(401).json({
        ok: false,
        code: 'weavy_token_expired',
        error: 'Token Weavy tidak dikenali. Ambil access token baru dari sesi app.weavy.ai.',
      })
    }
    const refreshed = await refreshFirebaseToken(token, firebaseKeyFrom(source))
    if (!refreshed) {
      return res.status(401).json({
        ok: false,
        code: 'weavy_token_expired',
        error: 'Refresh token Weavy sudah tidak berlaku. Login ulang ke app.weavy.ai lalu salin token baru.',
      })
    }
    token = refreshed
  }

  // 4a. MODE JEMBATAN BROWSER — dipakai karena semua egress server (VPS, proxy
  // residential, Cloudflare) diblok WAF api.weavy.ai (403 HTML). Request
  // diantre, bookmarklet di tab app.weavy.ai milik member yang mengambil &
  // menjalankan fetch same-origin, lalu mengirim hasilnya ke /result.
  if (process.env.WEAVY_BRIDGE_MODE === '1') {
    const path = String(req.query.path || '')
    const { firebaseApiKey: _kunci, ...payload } = source
    const hasil = await enqueueBridge({
      userId,
      path,
      method: req.method,
      body: req.method === 'GET' || req.method === 'HEAD' ? null : payload,
      token,
      timeoutMs: 120_000,
    })
    console.log(`[weavy-bridge] ${userId ?? 'anon'} ${req.method} ${path} → ${hasil.status}`)
    if (!hasil.ok) {
      return res.status(hasil.status).json({
        ok: false,
        status: hasil.status,
        code: 'weavy_bridge_error',
        error: hasil.error || 'Jembatan Weavy gagal',
        data: hasil.data,
      })
    }
    return res.status(hasil.status).json({ ok: true, status: hasil.status, data: hasil.data })
  }

  const target = new URL(upstream)
  // 4b. Teruskan ke Weavy lewat proxy residential.
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Origin: WEAVY_ORIGIN,
      Referer: `${WEAVY_ORIGIN}/`,
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
    }
    const init: any = { method: req.method, headers, dispatcher, timeoutMs: UPSTREAM_TIMEOUT_MS }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      headers['Content-Type'] = 'application/json'
      const { firebaseApiKey: _kunci, ...payload } = source
      init.body = JSON.stringify(payload)
    }

    const r = await fetchWithTimeout(target.toString(), init)
    const text = await r.text()
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      // Weavy bisa membalas HTML (halaman challenge CF). Diteruskan apa adanya
      // sebagai string — tidak pernah dieksekusi.
      data = text
    }

    if (r.ok) return res.status(r.status).json({ ok: true, status: r.status, data })

    const pesan =
      (data && typeof data === 'object' && ((data as any).error || (data as any).message)) ||
      `Upstream Weavy membalas HTTP ${r.status}`
    console.warn(`[weavy-relay] user=${userId ?? 'anon'} ${req.method} ${target.pathname} → HTTP ${r.status}`)
    return res.status(r.status).json({ ok: false, status: r.status, error: pesan, data })
  } catch (err: any) {
    const pesan = redact(describeFetchError(err))
    // Diagnosa boundary relay→proxy. Token/proxy credentials tidak pernah
    // ikut: redact() membuang Bearer, JWT, dan userinfo URL.
    const diagnosa = {
      name: String(err?.name || ''),
      code: String(err?.code || err?.cause?.code || ''),
      cause: err?.cause ? redact(String(err.cause?.message || '')) : '',
    }
    console.error(`[weavy-relay] user=${userId ?? 'anon'} ${req.method} ${target.pathname} gagal: ${pesan}`, diagnosa)
    return res.status(502).json({
      ok: false,
      status: 502,
      code: 'weavy_upstream_error',
      error: pesan,
      diagnostic: diagnosa,
      data: null,
    })
  }
})

export default router
