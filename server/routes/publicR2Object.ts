// ─── Penyaji objek R2 lewat server sendiri ─────────────────────────────────
// Dipakai saat bucket R2 tidak punya URL publik (Public Access r2.dev mati
// atau tanpa custom domain). File tetap tersimpan di cloud; browser membaca
// dari domain aplikasi ini, dan server mengambil objeknya dari R2 memakai
// kredensial S3 yang tidak pernah keluar dari server.
//
// Mendukung header Range supaya pemutaran video bisa di-seek dan di-stream
// per bagian tanpa mengunduh seluruh file.
import { Router, Request, Response } from 'express'
import { pipeline } from 'node:stream/promises'
import { getR2Client, r2BucketName, R2_OBJECT_BASE } from '../lib/mediaStorage.js'

const router = Router()

/** Key objek yang sah: path relatif aman (tanpa `..`, tanpa backslash). */
export function validR2ObjectKey(raw: unknown): string | null {
  const key = String(raw || '').replace(/^\/+/, '')
  if (!key || key.length > 512) return null
  if (key.includes('..') || key.includes('\\') || key.startsWith('_verify/')) return null
  // Bucket yang sama menampung backup DB + lampiran privat: jangan pernah
  // sajikan lewat route publik, walau namanya bisa ditebak (timestamp).
  const lower = key.toLowerCase()
  if (/^(backups?|maam-attachments|affiliate-proof|private|_private)\//.test(lower)) return null
  if (/\.(db|sqlite|sqlite3|env|pem|key|sql|bak|zip|tar|gz)$/.test(lower)) return null
  return /^[A-Za-z0-9][A-Za-z0-9/_.-]*$/.test(key) ? key : null
}

function extMime(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() || ''
  return ({
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    json: 'application/json', txt: 'text/plain; charset=utf-8',
  } as Record<string, string>)[ext] || 'application/octet-stream'
}

router.get('/{*key}', async (req: Request, res: Response) => {
  // Express 5 memberi wildcard sebagai array segmen ('a/b.mp4' → ['a','b.mp4']).
  const raw = (req.params as any).key ?? (req.params as any)[0]
  const key = validR2ObjectKey(Array.isArray(raw) ? raw.join('/') : raw)
  if (!key) return res.status(400).json({ ok: false, error: 'Key objek tidak valid' })
  const r2 = await getR2Client()
  if (!r2) return res.status(404).json({ ok: false, error: 'Penyimpanan objek belum dikonfigurasi' })

  const range = req.headers.range
  try {
    const obj = await r2.client.send(new r2.GetObjectCommand({
      Bucket: r2BucketName(),
      Key: key,
      ...(range ? { Range: range } : {}),
    }))
    // Content-Type dari metadata upload tidak dipercaya (SVG/HTML samaran):
    // turunkan dari ekstensi allowlist saja + sandbox/nosniff.
    res.setHeader('Content-Type', extMime(key))
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Access-Control-Allow-Origin', '*')
    if (obj.ETag) res.setHeader('ETag', obj.ETag)
    if (obj.ContentRange) {
      res.status(206)
      res.setHeader('Content-Range', obj.ContentRange)
    }
    if (typeof obj.ContentLength === 'number') res.setHeader('Content-Length', String(obj.ContentLength))
    await pipeline(obj.Body as any, res)
  } catch (e: any) {
    const status = Number(e?.$metadata?.httpStatusCode) || 0
    if (status === 404 || e?.name === 'NoSuchKey') {
      return res.status(404).json({ ok: false, error: 'File tidak ditemukan' })
    }
    console.warn(`[r2-object] gagal ${key.slice(0, 80)}:`, e?.name || e?.message || e)
    if (!res.headersSent) res.status(502).json({ ok: false, error: 'Gagal membaca file dari penyimpanan' })
    else res.destroy()
  }
})

export { R2_OBJECT_BASE }
export default router
