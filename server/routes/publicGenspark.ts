import { Router, Request, Response } from 'express'
import { matchRelayPath, relayUrlFromBase } from '../lib/providerRelay.js'

const router = Router()
const GENSPARK_BASE = 'https://www.genspark.ai'
// Whitelist relay kunci-client: hanya endpoint yang dipakai klien (POST).
const ALLOWED = [
  'api/tool_cli/image_generation', 'api/tool_cli/aidrive',
  'api/tool_cli/analyze_media', 'api/tool_cli/create_task',
  'api/tool_cli/task_status', 'api/tool_cli/get_model_info',
  'api/tool_cli/me', 'api/tool_cli/video_generation',
  'api/agent/ask_proxy', 'api/media_canvas/direct_generate',
  'api/vg_tasks_status',
].map((p) => ({ method: 'POST', pattern: new RegExp(`^${p.replace(/\//g, '\\/')}$`) }))

router.all('/{*path}', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key, Authorization, Cookie')
  if (req.method === 'OPTIONS') return res.status(200).end()

  try {
    const chunks: Uint8Array[] = []
    for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk as unknown as Uint8Array)
    const rawBody = Buffer.concat(chunks)
    const contentType = req.headers['content-type'] || ''
    const rawPath = (req.url || '/').split('?')[0]
    const subpath = matchRelayPath(req.method, rawPath, ALLOWED)
    if (!subpath) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'Path Genspark tidak diizinkan' }))
      return
    }
    const upstreamUrl = relayUrlFromBase(GENSPARK_BASE, subpath)
    if (!upstreamUrl) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'Path Genspark tidak diizinkan' }))
      return
    }

    console.log(`[genspark-proxy] ${req.method} ${req.url} → ${upstreamUrl}`)

    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Origin': 'https://www.genspark.ai',
      'Referer': 'https://www.genspark.ai/',
    }
    if (contentType) headers['Content-Type'] = contentType
    if (req.headers['x-api-key']) headers['X-Api-Key'] = req.headers['x-api-key'] as string
    if (req.headers['authorization']) headers['Authorization'] = req.headers['authorization'] as string
    if (req.headers['cookie']) headers['Cookie'] = req.headers['cookie'] as string
    if (subpath.startsWith('api/tool_cli/')) {
      headers['X-GSK-CLI-Caps'] = 'video_generation'
      headers['X-GSK-CLI-Version'] = '1.7.1'
    }

    const proxyRes = await fetch(upstreamUrl, {
      method: req.method,
      headers,
      body: req.method !== 'GET' && req.method !== 'HEAD' ? rawBody : undefined,
      signal: AbortSignal.timeout(120000),
    })

    const text = await proxyRes.text()
    console.log(`[genspark-proxy] ${proxyRes.status}: ${text.slice(0, 300)}`)

    res.writeHead(proxyRes.status, {
      'Content-Type': proxyRes.headers.get('content-type') || 'application/json',
      'Access-Control-Allow-Origin': '*',
    })
    res.end(text)
  } catch (err: any) {
    console.error(`[genspark-proxy] error:`, err.message)
    res.writeHead(502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: err.message }))
  }
})

export default router
