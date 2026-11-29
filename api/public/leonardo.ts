import type { VercelRequest, VercelResponse } from '../vercel-types.ts'

const LEONARDO_API = 'https://api.leonardo.ai'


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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Leonardo-Token')

  if (req.method === 'OPTIONS') return res.status(200).end()

  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || (req.headers['x-leonardo-token'] as string) || ''
    if (!token) return res.status(400).json({ ok: false, error: 'Missing token' })

    const { base, path, method, body } = req.body || {}
    if (!path) return res.status(400).json({ ok: false, error: 'Missing path' })

    const baseUrl = base === 'cloud' ? 'https://cloud.leonardo.ai' : LEONARDO_API
    const url = `${baseUrl}${path}`

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    }

    const fetchOpts: RequestInit = {
      method: method || 'GET',
      headers,
    }

    if (body && method !== 'GET') {
      fetchOpts.body = JSON.stringify(body)
    }

    const apiRes = await fetchWithTimeout(url, fetchOpts)
    const data: any = await apiRes.json().catch(() => null)

    console.log(`[leonardo-proxy] ${method || 'GET'} ${path} → ${apiRes.status}`)

    if (!apiRes.ok) {
      return res.status(200).json({
        ok: false,
        status: apiRes.status,
        error: data?.error || data?.message || data?.detail || JSON.stringify(data).slice(0, 300),
        data,
      })
    }

    if (data && typeof data === 'object' && Array.isArray((data as any).errors)) {
      console.error(`[leonardo-proxy] GraphQL errors:`, JSON.stringify((data as any).errors).slice(0, 500))
    }

    return res.json({ ok: true, data })
  } catch (err: any) {
    console.error(`[leonardo-proxy] error:`, err.message)
    return res.status(502).json({ ok: false, error: err.message })
  }
}
