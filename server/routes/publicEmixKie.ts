import { Router, type Request, type Response } from 'express'

const router = Router()
router.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (_req.method === 'OPTIONS') return res.status(200).end()
  next()
})

/**
 * Host upload file Kie. Dipakai lewat server karena banyak jaringan browser
 * tidak menjangkau host ini langsung ("Failed to fetch" pada fetch browser),
 * sementara jalur proxy untuk credit/submit/status selalu stabil.
 */
const KIE_UPLOAD_URL = 'https://kieai.redpandaai.co/api/file-stream-upload'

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
  const { action, provider, apiKey, payload, taskId, folder, fileName, mimeType, dataBase64 } = req.body || {}
  if (!apiKey || typeof apiKey !== 'string') {
    return res.status(400).json({ ok: false, error: 'API key wajib diisi' })
  }
  if (provider !== 'emix' && provider !== 'kie') {
    return res.status(400).json({ ok: false, error: 'Provider tidak dikenal' })
  }
  const p = PROVIDERS[provider as ProviderId]
  const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }

  try {
    if (action === 'upload') {
      // Upload file dijalankan server-side: browser user tidak menjangkau
      // host upload Kie langsung sehingga fetch browser melempar
      // "Failed to fetch" dan memicu rotasi key yang sia-sia.
      if (provider !== 'kie') {
        return res.status(400).json({ ok: false, error: 'Upload file hanya tersedia untuk provider kie' })
      }
      if (typeof dataBase64 !== 'string' || !dataBase64) {
        return res.status(400).json({ ok: false, error: 'File (dataBase64) wajib diisi' })
      }
      const buf = Buffer.from(dataBase64, 'base64')
      if (!buf.length) {
        return res.status(400).json({ ok: false, error: 'File kosong atau base64 tidak valid' })
      }
      const fd = new FormData()
      fd.append(
        'file',
        new Blob([new Uint8Array(buf)], { type: String(mimeType || 'application/octet-stream') }),
        String(fileName || 'file.bin'),
      )
      fd.append('uploadPath', String(folder || 'arkxmotion'))
      // Jangan pakai `headers` di sini: Content-Type multipart harus dibuat
      // oleh FormData agar boundary-nya benar.
      const upstream = await fetch(KIE_UPLOAD_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: fd,
        signal: AbortSignal.timeout(180_000),
      })
      const data: any = await upstream.json().catch(() => null)
      const url = String(data?.data?.downloadUrl || '')
      if (!upstream.ok || (data?.code && data.code !== 200) || !url) {
        return res.status(200).json({ ok: false, error: errorOf(data, upstream.status), data })
      }
      return res.json({ ok: true, data: { downloadUrl: url } })
    }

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
