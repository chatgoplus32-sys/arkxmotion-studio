// ─── Relay ARKX SML (api.smlgen1.biz.id) ──────────────────────────────────
// Provider berkunci milik member: kunci SML dikirim dari browser (header
// Authorization: Bearer <key> atau X-SML-Key) dan TIDAK PERNAH disimpan di
// server. Relay hanya meneruskan ke host tetap di bawah (tidak ada SSRF),
// dan kunci tidak pernah ditulis ke log.
import { Router, Request, Response } from 'express'

const router = Router()
const SML_BASE = (process.env.SML_BASE || 'https://api.smlgen1.biz.id/sml-api/v1').replace(/\/+$/, '')

/** Kunci SML dari header; format apa pun tanpa spasi (divalidasi upstream). */
function kunciKlien(req: Request): string {
  const langsung = req.headers['x-sml-key']
  const v = Array.isArray(langsung) ? langsung[0] : langsung
  if (v && String(v).trim()) return String(v).trim()
  const auth = String(req.headers.authorization || '')
  const m = /^Bearer\s+(.+)$/i.exec(auth)
  return m ? m[1].trim() : ''
}

async function teruskan(
  req: Request,
  res: Response,
  jalur: string,
  init: { method: string; body?: unknown },
): Promise<void> {
  const kunci = kunciKlien(req)
  if (!kunci || /\s/.test(kunci)) {
    res.status(401).json({ ok: false, error: 'API key ARKX SML belum diisi — tambahkan di halaman Providers.' })
    return
  }
  try {
    const upstream = await fetch(`${SML_BASE}${jalur}`, {
      method: init.method,
      headers: { 'X-SML-Key': kunci, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.method === 'POST' ? 120_000 : 30_000),
    })
    const teks = await upstream.text()
    res.status(upstream.status)
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    res.send(teks)
  } catch (err: any) {
    const timeout = err?.name === 'TimeoutError' || /abort/i.test(String(err?.message || ''))
    res.status(timeout ? 504 : 502).json({
      ok: false,
      error: timeout ? 'ARKX SML tidak merespons dalam batas waktu' : 'Gagal menghubungi ARKX SML',
    })
  }
}

/** Kirim render (membuat job berbayar di akun SML member). */
router.post('/render', (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {}
  if (!body.type || !body.prompt) {
    res.status(400).json({ ok: false, error: 'type dan prompt wajib diisi' })
    return
  }
  void teruskan(req, res, '/render', { method: 'POST', body })
})

router.get('/status/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '')
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(id)) {
    res.status(400).json({ ok: false, error: 'ID job tidak valid' })
    return
  }
  void teruskan(req, res, `/status/${encodeURIComponent(id)}`, { method: 'GET' })
})

for (const jalur of ['prices', 'balance', 'types'] as const) {
  router.get(`/${jalur}`, (req: Request, res: Response) => {
    void teruskan(req, res, `/${jalur}`, { method: 'GET' })
  })
}

export default router
