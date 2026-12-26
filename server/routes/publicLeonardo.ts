import { fetchWithTimeout } from '../lib/fetchTimeout'
import { Router, Request, Response } from 'express'
import { matchRelayPath, relayUrlFromBase, RELAY_ID } from '../lib/providerRelay.js'

const router = Router()
const LEONARDO_API = 'https://api.leonardo.ai'
// Whitelist relay kunci-client per base: hanya method+path yang dipakai klien.
const ALLOWED_API = [
  { method: 'POST', pattern: /^v1\/graphql$/ },
  { method: 'GET', pattern: /^v1\/users\/me$/ },
  { method: 'POST', pattern: /^api\/rest\/v1\/generations$/ },
  { method: 'GET', pattern: new RegExp(`^api/rest/v1/generations/${RELAY_ID}$`) },
]
const ALLOWED_CLOUD = [
  { method: 'POST', pattern: /^v1\/graphql$/ },
  { method: 'POST', pattern: /^api\/rest\/v2\/generations$/ },
  { method: 'GET', pattern: new RegExp(`^api/rest/v1/generations/${RELAY_ID}$`) },
]

router.all('/{*path}', (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Leonardo-Token')

  if (req.method === 'OPTIONS') return res.status(200).end()

  ;(async () => {
    try {
      const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || (req.headers['x-leonardo-token'] as string) || ''
      if (!token) return res.status(400).json({ ok: false, error: 'Missing token' })

      const { base, path, method, body } = req.body || {}
      if (!path) return res.status(400).json({ ok: false, error: 'Missing path' })

      if (base !== undefined && base !== 'api' && base !== 'cloud') {
        return res.status(400).json({ ok: false, error: 'Base tidak valid' })
      }
      const baseUrl = base === 'cloud' ? 'https://cloud.leonardo.ai' : LEONARDO_API
      const methodAman = String(method || 'GET').toUpperCase()
      const subpath = matchRelayPath(methodAman, path, base === 'cloud' ? ALLOWED_CLOUD : ALLOWED_API)
      if (!subpath) return res.status(400).json({ ok: false, error: 'Path Leonardo tidak diizinkan' })
      const url = relayUrlFromBase(baseUrl, subpath)
      if (!url) return res.status(400).json({ ok: false, error: 'Path Leonardo tidak diizinkan' })

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      }

      const fetchOpts: RequestInit = { method: methodAman, headers }
      if (body && methodAman !== 'GET') fetchOpts.body = JSON.stringify(body)

      const apiRes = await fetchWithTimeout(url, fetchOpts)
      const data: any = await apiRes.json().catch(() => null)

      console.log(`[leonardo-proxy] ${methodAman} ${path} → ${apiRes.status}`)

      if (!apiRes.ok) {
        return res.status(200).json({
          ok: false, status: apiRes.status,
          error: data?.error || data?.message || data?.detail || JSON.stringify(data).slice(0, 300),
          data,
        })
      }

      return res.json({ ok: true, data })
    } catch (err: any) {
      console.error(`[leonardo-proxy] error:`, err.message)
      return res.status(502).json({ ok: false, error: err.message })
    }
  })()
})

export default router
