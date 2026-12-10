// ─── Relay ARKX SML (api.smlgen1.biz.id) ──────────────────────────────────
// Dua jalur kredensial (sama seperti provider server-managed lain):
//   1. Kunci milik member di header Authorization/X-SML-Key → diteruskan apa
//      adanya, tidak ada uang operator yang dipakai.
//   2. X-App-Token (JWT app) + X-Provider-Charge (usage_id dari /api/sml/deduct)
//      → relay menyuntikkan kunci master dari System Settings (sml_master_api_key).
// Kunci tidak pernah disimpan di browser untuk jalur server, tidak pernah
// ditulis ke log, dan host upstream tetap (tidak ada SSRF).
import { Router, Request, Response } from 'express'
import { decideCredential } from '../lib/providerRelay.js'
import { noteChargeTicketJob, releaseChargeTicket } from '../lib/providerChargeTicket.js'
import { autoRefundUsage } from '../lib/autoRefund.js'

const router = Router()
const SML_BASE = (process.env.SML_BASE || 'https://api.smlgen1.biz.id/sml-api/v1').replace(/\/+$/, '')

/** Kunci SML dari header member; format apa pun tanpa spasi (divalidasi upstream). */
function kunciKlien(req: Request): string {
  const langsung = req.headers['x-sml-key']
  const v = Array.isArray(langsung) ? langsung[0] : langsung
  if (v && String(v).trim()) return String(v).trim()
  const auth = String(req.headers.authorization || '')
  const m = /^Bearer\s+(.+)$/i.exec(auth)
  return m ? m[1].trim() : ''
}

function chargeIdOf(req: Request): unknown {
  const h = req.headers['x-provider-charge']
  return Array.isArray(h) ? h[0] : h
}

/**
 * Teruskan satu request ke SML. `consuming` = request yang membuat job
 * berbayar (render) sehingga jalur kunci server wajib membawa tiket.
 */
async function teruskan(
  req: Request,
  res: Response,
  jalur: string,
  init: { method: string; body?: unknown },
  consuming: boolean,
): Promise<void> {
  const kunciMember = kunciKlien(req)
  const keputusan = decideCredential('sml', req, !!kunciMember, consuming)
  if (keputusan.kind === 'reject') {
    res.status(keputusan.status).json({ ok: false, error: keputusan.error })
    return
  }
  const kunci = keputusan.kind === 'server' ? keputusan.secret : kunciMember
  const usageId = keputusan.kind === 'server' ? keputusan.usageId : null

  /** Upstream menolak sebelum job dibuat → tiket dilepas & saldo dikembalikan. */
  const refundTiket = () => {
    if (usageId == null) return
    releaseChargeTicket('sml', usageId)
    autoRefundUsage('sml_usage', 'sml_balance', usageId)
  }

  try {
    const upstream = await fetch(`${SML_BASE}${jalur}`, {
      method: init.method,
      headers: {
        'X-SML-Key': kunci, 'Content-Type': 'application/json', Accept: 'application/json',
        // Cloudflare SML memblokir user-agent non-browser (error 1010).
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.method === 'POST' ? 120_000 : 30_000),
    })
    const teks = await upstream.text()
    let data: any = null
    try { data = teks ? JSON.parse(teks) : null } catch { /* biarkan teks mentah */ }
    const jobId = String(data?.job_id || '')
    if (upstream.ok && data?.ok !== false && jobId) {
      if (usageId != null) noteChargeTicketJob('sml', usageId, jobId)
    } else if (!upstream.ok || data?.ok === false) {
      // Penolakan pasti sebelum job dibuat (4xx/5xx dengan ok:false) → refund.
      // 5xx ambigu jangan direfund buta: job mungkin sudah terbentuk.
      if (!(upstream.status >= 500)) refundTiket()
    }
    res.status(upstream.status)
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    res.send(teks)
  } catch (err: any) {
    const timeout = err?.name === 'TimeoutError' || /abort/i.test(String(err?.message || ''))
    if (timeout) {
      // Timeout = ambigu (job mungkin terbentuk): tiket jangan direfund otomatis.
      res.status(504).json({ ok: false, error: 'ARKX SML tidak merespons dalam batas waktu. Cek status dulu sebelum generate ulang.' })
    } else {
      refundTiket()
      res.status(502).json({ ok: false, error: 'Gagal menghubungi ARKX SML' })
    }
  }
}

/** Kirim render (membuat job berbayar). */
router.post('/render', (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {}
  if (!body.type || !body.prompt) {
    res.status(400).json({ ok: false, error: 'type dan prompt wajib diisi' })
    return
  }
  void teruskan(req, res, '/render', { method: 'POST', body }, true)
})

router.get('/status/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '')
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(id)) {
    res.status(400).json({ ok: false, error: 'ID job tidak valid' })
    return
  }
  void teruskan(req, res, `/status/${encodeURIComponent(id)}`, { method: 'GET' }, false)
})

for (const jalur of ['prices', 'balance', 'types'] as const) {
  router.get(`/${jalur}`, (req: Request, res: Response) => {
    void teruskan(req, res, `/${jalur}`, { method: 'GET' }, false)
  })
}

export { chargeIdOf }
export default router
