import { Router, Response } from 'express'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { MAX_UPLOAD_BYTES, resolveMediaTypeFromBytes, takeUploadSlot, UploadError } from '../lib/uploadGuards.js'

// Keamanan (P0-7 audit penuh 7 Des 2026): route ini dulu tanpa auth, tanpa
// batas ukuran/tipe, dan membaca seluruh body ke RAM — siapa pun bisa
// memakai VPS sebagai proksi hosting file anonim (termasuk executable) dan
// membanjirinya sampai OOM. Sekarang:
//   • Wajib login member (`authenticateToken`) + rate limit per user
//     (`takeUploadSlot`: 60 upload / 10 menit).
//   • Batas ukuran 200 MB (`MAX_UPLOAD_BYTES`): ditolak cepat lewat header
//     Content-Length, dan body dibaca streaming dengan abort begitu total
//     melewati batas — tanpa pernah mem-buffer lebih dari batas.
//   • Allowlist MIME (`resolveMediaType`): hanya video/audio/gambar.
// Route ini tetap di-mount SEBELUM express.json() di server/index.ts supaya
// body multipart mentah tidak dipotong parser — batas di atas
// diimplementasikan di dalam route, bukan dengan memindah mount.
const router = Router()

function parseMultipartField(raw: Buffer, contentType: string): { fileBuffer: Buffer; fileName: string; mimeType: string } | null {
  const boundaryMatch = contentType.match(/boundary=(.+)/)
  if (!boundaryMatch) return null
  const boundary = boundaryMatch[1].trim()
  const boundaryBuf = Buffer.from(`--${boundary}`)
  const parts: Buffer[] = []

  let start = 0
  while (true) {
    const idx = raw.indexOf(boundaryBuf, start)
    if (idx === -1) break
    if (start > 0) parts.push(raw.subarray(start, idx))
    start = idx + boundaryBuf.length + 2
  }

  for (const part of parts) {
    const headerEnd = part.indexOf('\r\n\r\n')
    if (headerEnd === -1) continue
    const headers = part.subarray(0, headerEnd).toString()
    const body = part.subarray(headerEnd + 4)
    const trailing = body.lastIndexOf('\r\n')
    const fileData = trailing > 0 ? body.subarray(0, trailing) : body

    if (headers.includes('filename=')) {
      const fileMatch = headers.match(/filename="([^"]+)"/)
      const typeMatch = headers.match(/Content-Type:\s*(.+)/i)
      return {
        fileBuffer: fileData,
        fileName: fileMatch?.[1] || 'upload.bin',
        mimeType: typeMatch?.[1]?.trim() || 'application/octet-stream',
      }
    }
  }
  return null
}

async function uploadToUguu(fileBuffer: Buffer, fileName: string, mimeType: string): Promise<string | null> {
  try {
    const fd = new FormData()
    fd.append('files[]', new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), fileName)
    const res = await fetch('https://uguu.se/upload.php', { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) })
    const data = await res.json().catch(() => null) as any
    const url = data?.files?.[0]?.url
    if (res.ok && url && /^https?:\/\//i.test(url)) return String(url).replace(/\\\//g, '/')
    console.log('[upload] uguu failed:', res.status, JSON.stringify(data).slice(0, 200))
  } catch (e: any) { console.log('[upload] uguu error:', e.message) }
  return null
}

async function uploadToCatbox(fileBuffer: Buffer, fileName: string, mimeType: string): Promise<string | null> {
  try {
    const fd = new FormData()
    fd.append('reqtype', 'fileupload')
    fd.append('fileToUpload', new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), fileName)
    const res = await fetch('https://catbox.moe/user/api.php', { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) })
    const text = (await res.text()).trim()
    if (res.ok && text.startsWith('http')) return text
    console.log('[upload] catbox failed:', res.status, text.slice(0, 200))
  } catch (e: any) { console.log('[upload] catbox error:', e.message) }
  return null
}

async function uploadToLitterbox(fileBuffer: Buffer, fileName: string, mimeType: string): Promise<string | null> {
  try {
    const fd = new FormData()
    fd.append('reqtype', 'fileupload')
    fd.append('time', '72h')
    fd.append('fileToUpload', new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), fileName)
    const res = await fetch('https://litterbox.catbox.moe/resources/internals/api.php', { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) })
    const text = (await res.text()).trim()
    if (res.ok && text.startsWith('http')) return text
    console.log('[upload] litterbox failed:', res.status, text.slice(0, 200))
  } catch (e: any) { console.log('[upload] litterbox error:', e.message) }
  return null
}

async function uploadToPixeldrain(fileBuffer: Buffer, fileName: string, mimeType: string): Promise<string | null> {
  try {
    const fd = new FormData()
    fd.append('file', new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), fileName)
    const res = await fetch('https://pixeldrain.com/api/file', { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) })
    const data = await res.json().catch(() => null) as any
    if (res.ok && data?.id) return `https://pixeldrain.com/api/file/${data.id}`
    console.log('[upload] pixeldrain failed:', res.status, JSON.stringify(data).slice(0, 200))
  } catch (e: any) { console.log('[upload] pixeldrain error:', e.message) }
  return null
}

async function uploadTo0x0(fileBuffer: Buffer, fileName: string, mimeType: string): Promise<string | null> {
  try {
    const fd = new FormData()
    fd.append('file', new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), fileName)
    const res = await fetch('https://0x0.st', { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) })
    const text = (await res.text()).trim()
    if (res.ok && text.startsWith('http')) return text
    console.log('[upload] 0x0 failed:', res.status, text.slice(0, 200))
  } catch (e: any) { console.log('[upload] 0x0 error:', e.message) }
  return null
}

/** x0.at — kembaran 0x0.st yang reachable dari VPS ini (0x0.st connect-timeout). */
async function uploadToX0At(fileBuffer: Buffer, fileName: string, mimeType: string): Promise<string | null> {
  try {
    const fd = new FormData()
    fd.append('file', new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), fileName)
    const res = await fetch('https://x0.at', { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) })
    const text = (await res.text()).trim()
    if (res.ok && text.startsWith('http')) return text
    console.log('[upload] x0.at failed:', res.status, text.slice(0, 200))
  } catch (e: any) { console.log('[upload] x0.at error:', e.message) }
  return null
}

router.post('/', authenticateToken, (req: AuthRequest, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  ;(async () => {
    try {
      const userId = req.user?.id
      if (!userId) return res.status(401).json({ ok: false, error: 'Access token required' })
      if (!takeUploadSlot(userId)) {
        return res.status(429).json({ ok: false, error: 'Terlalu banyak upload — coba lagi sebentar lagi' })
      }

      // Tolak cepat sebelum membaca body: deklarasi jujur di atas batas.
      const declared = Number(req.headers['content-length'] || '0')
      if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
        return res.status(413).json({ ok: false, error: 'File terlalu besar (maks 200 MB)' })
      }

      // Baca body streaming; abort begitu total melewati batas (klien yang
      // berbohong soal Content-Length atau pakai chunked tetap tertangkap).
      // Saat melewati batas: kirim 413 DULU, lalu `req.pause()` + return
      // tanpa merobek socket. `break`/`req.destroy()` di sini mengirim RST
      // sehingga klien malah menerima ECONNRESET, bukan 413 — klien yang
      // patuh membaca 413, menghentikan upload, dan menutup koneksi
      // sendiri; buffer server tidak pernah melewati batas.
      const chunks: Buffer[] = []
      let total = 0
      try {
        for await (const chunk of req) {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)
          total += buf.byteLength
          if (total > MAX_UPLOAD_BYTES) {
            res.status(413).json({ ok: false, error: 'File terlalu besar (maks 200 MB)' })
            req.pause()
            return
          }
          chunks.push(buf)
        }
      } catch {
        // Stream diputus klien sebelum selesai — parse di bawah yang gagal.
      }
      const rawBody = Buffer.concat(chunks)
      const contentType = req.headers['content-type'] || ''

      const parsed = parseMultipartField(rawBody, contentType)
      if (!parsed) return res.status(400).json({ ok: false, error: 'Could not parse file from multipart body' })

      const { fileBuffer } = parsed
      // Magic bytes menentukan tipe + ekstensi yang diteruskan ke host
      // eksternal; klaim Content-Type/nama file klien tidak dipercaya
      // (HTML bernama .mp4 ditolak, JPEG bernama .png diteruskan .jpg).
      let mimeType: string
      let fileName: string
      try {
        const resolved = resolveMediaTypeFromBytes(fileBuffer, parsed.mimeType, parsed.fileName)
        mimeType = resolved.mimeType
        fileName = `${parsed.fileName.replace(/\.[a-z0-9]{1,8}$/i, '') || 'upload'}.${resolved.ext}`
      } catch (err) {
        if (err instanceof UploadError) return res.status(err.status).json({ ok: false, error: err.message })
        throw err
      }
      const target = (req.query.target as string) || ''
      console.log(`[upload] file: ${fileName} (${(fileBuffer.length / 1024).toFixed(1)}KB, ${mimeType}) target=${target || 'auto'}`)

      const tryUpload = async (steps: Array<() => Promise<string | null>>): Promise<string | null> => {
        for (const step of steps) {
          try {
            const url = await step()
            if (url) return url
          } catch (e: any) { console.log('[upload] fallback error:', e.message) }
        }
        return null
      }

      if (target === 'uguu') {
        const url = await uploadToUguu(fileBuffer, fileName, mimeType)
        if (url) return res.status(200).json({ ok: true, url })
      } else if (target === 'catbox') {
        const url = await uploadToCatbox(fileBuffer, fileName, mimeType)
        if (url) return res.status(200).json({ ok: true, url })
      } else if (target === 'litterbox') {
        const url = await uploadToLitterbox(fileBuffer, fileName, mimeType)
        if (url) return res.status(200).json({ ok: true, url })
      } else if (target === 'pixeldrain') {
        const url = await uploadToPixeldrain(fileBuffer, fileName, mimeType)
        if (url) return res.status(200).json({ ok: true, url })
      } else if (target === '0x0') {
        const url = await uploadTo0x0(fileBuffer, fileName, mimeType)
        if (url) return res.status(200).json({ ok: true, url })
      } else if (target === 'x0at') {
        const url = await uploadToX0At(fileBuffer, fileName, mimeType)
        if (url) return res.status(200).json({ ok: true, url })
      } else {
        // Auto: coba berurutan, berhenti di keberhasilan pertama. Uguu & x0.at
        // terbukti reachable dari VPS ini; catbox/pixeldrain/0x0 timeout,
        // litterbox 412 — tetap ada di urutan terakhir sebagai cadangan.
        const url = await tryUpload([
          () => uploadToUguu(fileBuffer, fileName, mimeType),
          () => uploadToX0At(fileBuffer, fileName, mimeType),
          () => uploadToLitterbox(fileBuffer, fileName, mimeType),
          () => uploadToCatbox(fileBuffer, fileName, mimeType),
          () => uploadToPixeldrain(fileBuffer, fileName, mimeType),
          () => uploadTo0x0(fileBuffer, fileName, mimeType),
        ])
        if (url) return res.status(200).json({ ok: true, url })
      }

      return res.status(502).json({ ok: false, error: 'All upload providers failed' })
    } catch (err: any) {
      console.error('[upload] error:', err.message)
      return res.status(502).json({ ok: false, error: 'Upload gagal' })
    }
  })()
})

export default router
