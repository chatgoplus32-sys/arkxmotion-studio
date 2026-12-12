// ─── Relay ARKX Muller (mullerai.id/api/open/v1) ──────────────────────────
// Provider berkunci milik member: API key Muller dikirim dari browser
// (Authorization: Bearer mlr_live_… atau X-Muller-Key) dan TIDAK disimpan di
// server. Relay hanya meneruskan ke host tetap di bawah (tanpa SSRF), tidak
// pernah mencatat kunci, dan meneruskan status + body upstream apa adanya.
import { Router, Request, Response } from 'express'
import crypto from 'node:crypto'
import db from '../db.js'
import { userIdFromToken } from '../lib/appToken.js'
import { isAdminUser } from '../lib/nexabotChargeTicket.js'

const router = Router()
const MULLER_BASE = (process.env.MULLER_BASE || 'https://mullerai.id/api/open/v1').replace(/\/+$/, '')

function kunciKlien(req: Request): string {
  const langsung = req.headers['x-muller-key']
  const v = Array.isArray(langsung) ? langsung[0] : langsung
  if (v && String(v).trim()) return String(v).trim()
  const auth = String(req.headers.authorization || '')
  const m = /^Bearer\s+(.+)$/i.exec(auth)
  return m ? m[1].trim() : ''
}

/** Kunci master Muller (System Settings) — hanya dipakai untuk admin. */
function kunciServer(): string {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'muller_master_api_key'").get() as { value: string } | undefined
  return (row?.value || process.env.MULLER_API_KEY || '').trim()
}

function appUserId(req: Request): number | null {
  const h = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(h) ? h[0] : h)
}

async function teruskan(
  req: Request,
  res: Response,
  jalur: string,
  init: { method: string; body?: unknown; idempotencyKey?: string },
): Promise<void> {
  let kunci = kunciKlien(req)
  if (!kunci) {
    // Member login tanpa key sendiri: admin memakai kunci server (System Settings).
    const uid = appUserId(req)
    if (uid && isAdminUser(uid)) kunci = kunciServer()
  }
  if (!kunci || /\s/.test(kunci)) {
    res.status(401).json({ ok: false, error: 'API key ARKX Muller belum diisi — tambahkan di halaman Providers.' })
    return
  }
  try {
    const upstream = await fetch(`${MULLER_BASE}${jalur}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${kunci}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.method === 'POST' ? 60_000 : 30_000),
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
      error: timeout ? 'ARKX Muller tidak merespons dalam batas waktu' : 'Gagal menghubungi ARKX Muller',
    })
  }
}

/** Katalog model + harga live. */
router.get('/models', (req: Request, res: Response) => {
  void teruskan(req, res, '/models', { method: 'GET' })
})

/** Buat task (berbayar di akun Muller member). Body diteruskan apa adanya. */
router.post('/tasks', (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {}
  if (!body.model) {
    res.status(400).json({ ok: false, error: 'model wajib diisi' })
    return
  }
  // Idempotency-Key wajib di API Muller: pakai dari klien bila ada, kalau tidak
  // buat unik per request supaya kirim ulang tidak menagih dua kali.
  const idem = String((req.headers['idempotency-key'] as string | undefined) || req.headers['x-idempotency-key'] || crypto.randomUUID()).slice(0, 80)
  void teruskan(req, res, '/tasks', { method: 'POST', body, idempotencyKey: idem })
})

router.get('/tasks/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '')
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(id)) {
    res.status(400).json({ ok: false, error: 'ID task tidak valid' })
    return
  }
  void teruskan(req, res, `/tasks/${encodeURIComponent(id)}`, { method: 'GET' })
})

/** Saldo Kredit akun Muller. */
router.get('/balance', (req: Request, res: Response) => {
  void teruskan(req, res, '/balance', { method: 'GET' })
})

/** Riwayat potongan kredit akun Muller member. */
router.get('/ledger', (req: Request, res: Response) => {
  void teruskan(req, res, '/ledger', { method: 'GET' })
})

export default router
