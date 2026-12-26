import { fetchWithTimeout } from '../lib/fetchTimeout'
import { Router, Request, Response } from 'express'

const router = Router()
const LEONARDO_API = 'https://api.leonardo.ai'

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

      const baseUrl = base === 'cloud' ? 'https://cloud.leonardo.ai' : LEONARDO_API
      // Path dari klien tidak boleh mengubah host (@host = userinfo trick).
      if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
        return res.status(400).json({ ok: false, error: 'Path tidak valid' })
      }
      const target = new URL(path, baseUrl)
      if (target.origin !== baseUrl) return res.status(400).json({ ok: false, error: 'Path tidak valid' })
      const url = target.toString()
      const methodAman = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method || 'GET').toUpperCase())
        ? String(method || 'GET').toUpperCase() : null
      if (!methodAman) return res.status(400).json({ ok: false, error: 'Method tidak valid' })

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
