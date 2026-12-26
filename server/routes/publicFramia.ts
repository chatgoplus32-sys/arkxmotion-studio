import { fetchWithTimeout } from '../lib/fetchTimeout'
import { Router, Request, Response } from 'express'
import { matchRelayPath, relayUrlFromBase, RELAY_ID } from '../lib/providerRelay.js'

const router = Router()
const FRAMIA_UPSTREAM = 'https://api.framia.pro/video/api'

// Whitelist relay kunci-client: hanya method+path yang dipakai klien.
const ALLOWED = [
  { method: 'GET', pattern: /^workflows\/skills$/ },
  { method: 'GET', pattern: /^v1\/user\/me$/ },
  { method: 'POST', pattern: /^workflows\/runs$/ },
  { method: 'GET', pattern: new RegExp(`^workflows/runs/${RELAY_ID}/nodes$`) },
]

router.all('/', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()

  const auth = req.headers.authorization || ''
  const subpath = matchRelayPath(req.method, req.query.path, ALLOWED)
  if (!subpath) return res.status(400).json({ ok: false, error: 'Path Framia tidak diizinkan' })
  const upstreamUrl = relayUrlFromBase(FRAMIA_UPSTREAM, subpath)
  if (!upstreamUrl) return res.status(400).json({ ok: false, error: 'Path Framia tidak diizinkan' })

  try {
    const headers: Record<string, string> = { Authorization: auth }
    if (req.method === 'POST') headers['Content-Type'] = 'application/json'
    const fetchOpts: RequestInit = { method: req.method, headers }
    if (req.method === 'POST' && req.body) fetchOpts.body = JSON.stringify(req.body)

    const r = await fetchWithTimeout(upstreamUrl, fetchOpts)
    const text = await r.text()
    let data: any
    try { data = JSON.parse(text) } catch { data = text }
    return res.status(r.status).json(data)
  } catch (err: any) {
    console.error(`[framia-proxy] error:`, err.message)
    return res.status(502).json({ ok: false, error: err.message })
  }
})

export default router
