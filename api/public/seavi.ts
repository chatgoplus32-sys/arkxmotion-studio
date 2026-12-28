import type { VercelRequest, VercelResponse } from '../vercel-types.ts'
import { normalizeSeaviUpstreamResponse } from '../../shared/seaviUpstreamError.js'

const SEAVI_UPSTREAM = 'https://api.seavilabs.site/v1'

// Whitelist method+path yang sama dengan relay server
// (server/lib/providerRelay.ts): relay ini bukan proxy umum ke Seavi.
const SEAVI_ID = '[A-Za-z0-9][A-Za-z0-9._~-]{0,199}'
const ALLOWED_SEAVI_PATHS: ReadonlyArray<{ method: string; pattern: RegExp }> = [
  { method: 'GET', pattern: /^balance$/ },
  { method: 'POST', pattern: /^generate$/ },
  { method: 'GET', pattern: new RegExp(`^generate/${SEAVI_ID}/status$`) },
  { method: 'GET', pattern: new RegExp(`^status/${SEAVI_ID}$`) },
]

const FETCH_TIMEOUT_MS = 30000
async function fetchWithTimeout(url: string | URL, init?: RequestInit & { timeoutMs?: number }): Promise<Response> {
  const timeoutMs = init?.timeoutMs ?? FETCH_TIMEOUT_MS
  const ac = new AbortController()
  const tid = setTimeout(() => ac.abort(), timeoutMs)
  try { return await fetch(url, { ...init, signal: ac.signal }) } finally { clearTimeout(tid) }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')

  if (req.method === 'OPTIONS') return res.status(200).end()

  const auth = req.headers.authorization || ''
  if (!auth) return res.status(401).json({ ok: false, error: 'Missing Authorization' })

  const rawPath = req.query.path
  if (!rawPath) return res.status(400).json({ ok: false, error: 'Missing path parameter' })
  const subpath = typeof rawPath === 'string' && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath
  const allowed =
    typeof subpath === 'string' &&
    ALLOWED_SEAVI_PATHS.some((e) => e.method === String(req.method || '').toUpperCase() && e.pattern.test(subpath))
  if (!allowed) return res.status(400).json({ ok: false, error: 'Path relay ARKX SV labs tidak diizinkan' })

  try {
    const headers: Record<string, string> = { Authorization: auth, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Accept: 'application/json' }
    if (req.method === 'POST') headers['Content-Type'] = 'application/json'

    const fetchOpts: RequestInit = { method: req.method, headers }
    if (req.method === 'POST' && req.body) fetchOpts.body = JSON.stringify(req.body)

    const r = await fetchWithTimeout(`${SEAVI_UPSTREAM}/${subpath}`, fetchOpts)
    const text = await r.text()
    console.log(`[seavi-proxy] ${req.method} ${subpath} → ${r.status}`)

    // Sanitasi yang sama dengan relay server: body non-JSON/HTML dari
    // gateway upstream tidak diteruskan mentah ke member. POST generate
    // tidak di-retry — 502 ambigu bisa berarti job sudah terbentuk.
    const consuming = String(req.method || '').toUpperCase() === 'POST' && subpath === 'generate'
    const normalized = normalizeSeaviUpstreamResponse(r.status, text, { consuming })
    if (normalized.sanitized) {
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 200)
      console.error(
        `[seavi-proxy] upstream non-JSON ${req.method} ${subpath} → HTTP ${r.status} ` +
        `(diteruskan sebagai ${normalized.status}): ${snippet}`,
      )
    }
    return res.status(normalized.status).json(normalized.body)
  } catch (err: any) {
    console.error(`[seavi-proxy] error:`, err.message)
    return res.status(502).json({ ok: false, error: err.message })
  }
}
