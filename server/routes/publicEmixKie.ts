import { Router, type Request, type Response } from 'express'

const router = Router()
router.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (_req.method === 'OPTIONS') return res.status(200).end()
  next()
})

const PROVIDERS = {
  emix: {
    create: 'https://api.emix.ai/api/v1/client/tasks',
    status: (id: string) => `https://api.emix.ai/api/v1/client/tasks/${encodeURIComponent(id)}`,
    credit: 'https://api.emix.ai/api/v1/client/tasks/ping-check',
  },
  kie: {
    create: 'https://api.kie.ai/api/v1/jobs/createTask',
    status: (id: string) => `https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(id)}`,
    credit: 'https://api.kie.ai/api/v1/chat/credit',
  },
} as const

type ProviderId = keyof typeof PROVIDERS

function errorOf(data: any, httpStatus: number): string {
  if (data?.code && data.code !== 200 && data.msg) return String(data.msg)
  if (data?.error) return String(data.error)
  return `Penyedia API mengembalikan HTTP ${httpStatus}`
}

router.post('/', async (req: Request, res: Response) => {
  const { action, provider, apiKey, payload, taskId } = req.body || {}
  if (!apiKey || typeof apiKey !== 'string') {
    return res.status(400).json({ ok: false, error: 'API key wajib diisi' })
  }
  if (provider !== 'emix' && provider !== 'kie') {
    return res.status(400).json({ ok: false, error: 'Provider tidak dikenal' })
  }
  const p = PROVIDERS[provider as ProviderId]
  const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }

  try {
    if (action === 'submit') {
      const isMotion = Array.isArray(payload?.input?.input_urls) && Array.isArray(payload?.input?.video_urls)
      const isMusic = String(payload?.model || '').startsWith('ai-music-api/') && !!payload?.input && typeof payload.input === 'object'
      if (!payload?.model || (!isMotion && !isMusic)) {
        return res.status(400).json({ ok: false, error: 'Payload generate tidak lengkap' })
      }
      const upstream = await fetch(p.create, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120_000),
      })
      const data: any = await upstream.json().catch(() => null)
      if (!upstream.ok || (data?.code && data.code !== 200)) {
        return res.status(200).json({ ok: false, error: errorOf(data, upstream.status), data })
      }
      return res.json({ ok: true, data: data?.data || data })
    }

    if (action === 'credit') {
      const upstream = await fetch(p.credit, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(30_000),
      })
      const data: any = await upstream.json().catch(() => null)
      if (!upstream.ok || (data?.code && data.code !== 200)) {
        return res.status(200).json({ ok: false, error: errorOf(data, upstream.status), data })
      }
      return res.json({ ok: true, data: data?.data ?? data, code: data?.code ?? 200 })
    }

    if (action === 'status') {
      if (!taskId || typeof taskId !== 'string') {
        return res.status(400).json({ ok: false, error: 'Task ID wajib diisi' })
      }
      const upstream = await fetch(p.status(taskId), {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(30_000),
      })
      const data: any = await upstream.json().catch(() => null)
      if (!upstream.ok || (data?.code && data.code !== 200)) {
        return res.status(200).json({ ok: false, error: errorOf(data, upstream.status), data })
      }
      return res.json({ ok: true, data: data?.data || data })
    }

    return res.status(400).json({ ok: false, error: `Action tidak dikenal: ${action}` })
  } catch (err: any) {
    console.error(`[emixkie] ${provider}/${action} gagal:`, err?.message || err)
    return res.status(502).json({ ok: false, error: err?.message || 'Gagal menghubungi penyedia' })
  }
})

export default router
