// ─── Relay ARKX Muller (mullerai.id/api/open/v1) ──────────────────────────
// Server-managed: member tanpa kunci sendiri memakai kunci server (System
// Settings) setelah tiket wallet terverifikasi; kunci member (mlr_live_… via
// Authorization/X-Muller-Key) tetap diterima apa adanya. Relay hanya
// meneruskan ke host tetap di bawah (tanpa SSRF), tidak pernah mencatat
// kunci, dan meneruskan status + body upstream apa adanya.
import { Router, Request, Response } from 'express'
import crypto from 'node:crypto'
import { mullerJobId } from '../lib/mullerJobId.js'
import db from '../db.js'
import { decideCredential } from '../lib/providerRelay.js'
import { noteChargeTicketJob, releaseChargeTicket } from '../lib/providerChargeTicket.js'
import { autoRefundUsage } from '../lib/autoRefund.js'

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

async function teruskan(
  req: Request,
  res: Response,
  jalur: string,
  init: { method: string; body?: unknown; idempotencyKey?: string },
  consuming = false,
): Promise<void> {
  const kunciMember = kunciKlien(req)
  const keputusan = decideCredential('muller', req, !!kunciMember, consuming)
  if (keputusan.kind === 'reject') {
    res.status(keputusan.status).json({ ok: false, error: keputusan.error })
    return
  }
  const kunci = keputusan.kind === 'server' ? keputusan.secret : kunciMember
  const usageId = keputusan.kind === 'server' ? keputusan.usageId : null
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
    let data: any = null
    try { data = teks ? JSON.parse(teks) : null } catch { /* teks mentah */ }
    const jobId = mullerJobId(data)
    if (jalur.startsWith('/research/') && usageId != null) {
      // Riset tidak punya ID job. Bukti server bahwa data benar-benar diambil
      // adalah `cost > 0` pada jawaban — setelah itu refund klien DITOLAK oleh
      // refundGuard. Bila gratis/kosong/ditolak pasti, saldo langsung kembali
      // dari server (tanpa mengandalkan browser yang masih terbuka).
      const cost = Number(data?.cost)
      if (upstream.ok && data?.ok !== false && cost > 0) {
        noteChargeTicketJob('muller', usageId, `riset:${usageId}`)
      } else if ((!upstream.ok || data?.ok === false || cost === 0) && upstream.status < 500) {
        releaseChargeTicket('muller', usageId)
        autoRefundUsage('muller_usage', 'muller_balance', usageId)
      }
    } else {
      if (upstream.ok && data?.ok !== false && jobId) {
        if (usageId != null) noteChargeTicketJob('muller', usageId, jobId)
      } else if ((!upstream.ok || data?.ok === false) && upstream.status < 500) {
        // Ditolak pasti sebelum job dibuat → lepas tiket & kembalikan saldo.
        if (usageId != null) {
          releaseChargeTicket('muller', usageId)
          autoRefundUsage('muller_usage', 'muller_balance', usageId)
        }
      }
    }
    // Task gagal terminal di upstream: kredit Muller direfund ke akun server,
    // jadi tiket wallet member ikut dikembalikan (idempoten via status usage).
    if (init.method === 'GET' && jalur.startsWith('/tasks/')) {
      const stTask = String(data?.status ?? data?.data?.status ?? '').toLowerCase()
      if (['failed', 'error', 'cancelled', 'canceled', 'timeout'].includes(stTask)) {
        try {
          const jid = decodeURIComponent(jalur.slice('/tasks/'.length))
          const rowTiket = db.prepare("SELECT usage_id FROM provider_charge_ticket WHERE provider = 'muller' AND last_job_id = ?").get(jid) as { usage_id: number } | undefined
          if (rowTiket) {
            releaseChargeTicket('muller', rowTiket.usage_id)
            autoRefundUsage('muller_usage', 'muller_balance', rowTiket.usage_id)
          }
        } catch { /* refund jalur lain tetap menangani */ }
      }
    }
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
  void teruskan(req, res, '/tasks', { method: 'POST', body, idempotencyKey: idem }, true)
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

// ─── Riset TikTok Shop (/research/*) ────────────────────────────────────────
// Semua segmen di-whitelist; query string diteruskan apa adanya. Segmen
// berbayar memakai jalur consuming: saldo sudah dipotong di wallet dan tiket
// dikirim sebagai X-Provider-Charge. Relay yang mencatat bukti hasilnya —
// bukan browser — yang menentukan apakah refund boleh done.
const RISET_SEGMEN = ['products', 'creators', 'videos', 'lives', 'shops', 'detail', 'related', 'categories', 'resolve', 'prices', 'product-analysis', 'category-rank']
const RISET_BERBAYAR = new Set(['products', 'creators', 'videos', 'lives', 'shops', 'detail', 'related', 'product-analysis'])
for (const segmen of RISET_SEGMEN) {
  const berbayar = RISET_BERBAYAR.has(segmen)
  router.get(`/research/${segmen}`, (req: Request, res: Response) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
    void teruskan(req, res, `/research/${segmen}${qs}`, { method: 'GET' }, berbayar)
  })
  router.post(`/research/${segmen}`, (req: Request, res: Response) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    void teruskan(req, res, `/research/${segmen}${qs}`, { method: 'POST', body }, berbayar)
  })
}

/** Riwayat potongan kredit akun Muller member. */
router.get('/ledger', (req: Request, res: Response) => {
  void teruskan(req, res, '/ledger', { method: 'GET' })
})

export default router
