import { Router, Request, Response } from 'express'

const router = Router()
const MAGNIFIC_API = 'https://api.magnific.com'

router.post('/', (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') return res.status(200).end()

  ;(async () => {
    try {
      const { action, apiKey, modelKey, payload, taskId } = req.body || {}

      if (!apiKey) return res.status(400).json({ ok: false, error: 'Missing apiKey' })

      const MODEL_KEYS = new Set(['mag:image-upscaler-precision-v2', 'mag:image-upscaler', 'mag:image-upscaler-creative'])
      if (action === 'submit') {
        if (!modelKey || !MODEL_KEYS.has(String(modelKey)) || !payload) return res.status(400).json({ ok: false, error: 'modelKey/payload tidak valid' })
        const endpoint = modelKey === 'mag:image-upscaler-precision-v2' ? '/v1/ai/image-upscaler-precision-v2' : '/v1/ai/image-upscaler'
        console.log(`[magnific-proxy] submit → ${endpoint}`)
        const apiRes = await fetch(`${MAGNIFIC_API}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-magnific-api-key': apiKey },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(60000),
        })
        const data: any = await apiRes.json().catch(() => null)
        if (!apiRes.ok) return res.status(200).json({ ok: false, error: data?.message || data?.error || `HTTP ${apiRes.status}`, data })
        return res.json({ ok: true, data: data?.data || data })
      }

      if (action === 'status') {
        if (!modelKey || !MODEL_KEYS.has(String(modelKey)) || !taskId || !/^[A-Za-z0-9][A-Za-z0-9._~-]{0,199}$/.test(String(taskId))) {
          return res.status(400).json({ ok: false, error: 'modelKey/taskId tidak valid' })
        }
        const endpoint = modelKey === 'mag:image-upscaler-precision-v2' ? `/v1/ai/image-upscaler-precision-v2/${encodeURIComponent(String(taskId))}` : `/v1/ai/image-upscaler/${encodeURIComponent(String(taskId))}`
        const apiRes = await fetch(`${MAGNIFIC_API}${endpoint}`, {
          method: 'GET',
          headers: { 'x-magnific-api-key': apiKey },
          signal: AbortSignal.timeout(15000),
        })
        const data: any = await apiRes.json().catch(() => null)
        if (!apiRes.ok) return res.status(200).json({ ok: false, error: data?.message || `HTTP ${apiRes.status}`, data })
        return res.json({ ok: true, data: data?.data || data })
      }

      return res.status(400).json({ ok: false, error: `Unknown action: ${action}` })
    } catch (err: any) {
      console.error(`[magnific-proxy] error:`, err.message)
      return res.status(502).json({ ok: false, error: err.message })
    }
  })()
})

export default router
