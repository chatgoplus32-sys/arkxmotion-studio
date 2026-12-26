import { Router, Request, Response } from 'express'
import { isPrivateHostname } from '../lib/ssrfGuard.js'
import { sniffMediaType } from '../lib/uploadGuards.js'

const router = Router()
const LEONARDO_API = 'https://api.leonardo.ai'

router.all('/', (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Leonardo-Token')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const token = req.headers['x-leonardo-token'] as string
  if (!token) return res.status(400).json({ ok: false, error: 'Missing X-Leonardo-Token' })

  ;(async () => {
    try {
      const { b64, ext, mime } = req.body || {}
      if (!b64) return res.status(400).json({ ok: false, error: 'Missing b64 data' })

      const binaryStr = atob(b64)
      const bytes = new Uint8Array(binaryStr.length)
      for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i)
      // Magic bytes: ext/mime klaim klien tidak diteruskan ke Leonardo —
      // hanya gambar sungguhan (png/jpg/webp/gif) yang boleh lewat relay ini.
      const sniffed = sniffMediaType(Buffer.from(bytes))
      if (!sniffed || !sniffed.mimeType.startsWith('image/')) {
        return res.status(400).json({ ok: false, error: 'File bukan gambar yang dikenal (png/jpg/webp/gif)' })
      }
      const extension = sniffed.ext
      const mimeType = sniffed.mimeType
      void ext; void mime
      const blob = new Blob([bytes], { type: mimeType })

      const initRes = await fetch(`${LEONARDO_API}/api/rest/v1/init-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ extension }),
        signal: AbortSignal.timeout(30000),
      })
      const initData: any = await initRes.json()
      const initImage = initData?.uploadInitImage || initData?.upload_init_image || initData

      if (!initImage?.url || !initImage?.id) {
        return res.status(200).json({ ok: false, error: 'No presigned URL from Leonardo', data: initData })
      }

      const presignedUrl: string = initImage.url
      // URL presigned dari upstream: hanya HTTPS host publik.
      try {
        const u = new URL(presignedUrl)
        if (u.protocol !== 'https:' || u.username || u.password || isPrivateHostname(u.hostname)) {
          return res.status(502).json({ ok: false, error: 'Presigned URL tidak valid' })
        }
      } catch {
        return res.status(502).json({ ok: false, error: 'Presigned URL tidak valid' })
      }
      const fields = initImage.fields
      let uploadOk = false

      let parsedFields: Record<string, string> | null = null
      if (fields) {
        if (typeof fields === 'string') { try { parsedFields = JSON.parse(fields) } catch {} }
        else if (typeof fields === 'object') parsedFields = fields as Record<string, string>
      }

      if (parsedFields) {
        const fd = new FormData()
        for (const [k, v] of Object.entries(parsedFields)) fd.append(k, String(v))
        fd.append('file', blob, `image.${extension}`)
        try {
          const postRes = await fetch(presignedUrl, { method: 'POST', body: fd, signal: AbortSignal.timeout(60000) })
          uploadOk = postRes.ok
        } catch {}
      }

      if (!uploadOk) {
        const putRes = await fetch(presignedUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: blob, signal: AbortSignal.timeout(60000) })
        uploadOk = putRes.ok
      }

      if (!uploadOk) return res.status(200).json({ ok: false, error: 'S3 upload failed both methods' })
      return res.json({ ok: true, id: initImage.id })
    } catch (err: any) {
      console.error('[leonardo-upload] error:', err.message)
      return res.status(500).json({ ok: false, error: err.message })
    }
  })()
})

export default router
