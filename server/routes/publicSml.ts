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
import { canAccessProviderJob, noteChargeTicketJob, pesanJobTidakDitemukan, recordProviderJobOwner, releaseChargeTicket } from '../lib/providerChargeTicket.js'
import { SML_MODEL_PRICES, isSmlModel } from '../../shared/pricing.js'
import { userIdFromToken } from '../lib/appToken.js'
import { isAdminUser } from '../lib/providerMasterKey.js'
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

// Spesifikasi sah per model (cermin halaman SmlStudio): durasi/resolusi di
// luar daftar ditolak sebelum tiket diklaim — tarif member rata per
// model/resolusi, jadi durasi liar tidak boleh ditanggung operator.
const SML_SPECS: Record<string, { durations: number[]; resolutions: string[] }> = {
  'wan-3.0': { durations: [5, 15, 25, 30], resolutions: ['720p', '1080p'] },
  'seedance-2.5-vip': { durations: [30], resolutions: ['720p', '1080p'] },
  'happy-wan': { durations: [5, 15, 25, 30, 35, 45], resolutions: ['480p', '720p', '1080p'] },
  'happy-wan-prime': { durations: [5, 15, 25, 30, 35, 45], resolutions: ['480p', '720p', '1080p'] },
}

function appUserId(req: Request): number | null {
  const h = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(h) ? h[0] : h)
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
  expectedModel?: string | null,
  statusJobId?: string,
): Promise<void> {
  const kunciMemberMentah = kunciKlien(req)
  const kunciMember = kunciMemberMentah === '__arkxmotion_server_key__' ? '' : kunciMemberMentah
  const keputusan = decideCredential('sml', req, !!kunciMember, consuming, expectedModel)
  // Anti-IDOR: status job kunci server hanya untuk pemiliknya.
  if (keputusan.kind === 'server' && statusJobId) {
    const uid = appUserId(req)
    if (!canAccessProviderJob('sml', statusJobId, uid, !!uid && isAdminUser(uid))) {
      res.status(404).json({ ok: false, error: pesanJobTidakDitemukan('Job ARKX SML') })
      return
    }
  }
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
      if (keputusan.kind === 'server') recordProviderJobOwner('sml', jobId, appUserId(req), usageId)
    } else if (!upstream.ok || data?.ok === false) {
      // Penolakan pasti sebelum job dibuat (4xx/5xx dengan ok:false) → refund.
      // 5xx ambigu jangan direfund buta: job mungkin sudah terbentuk.
      if (!(upstream.status >= 500)) refundTiket()
    }
    // Saldo pool operator tidak dibocorkan ke member non-admin.
    if (jalur === '/balance' && keputusan.kind === 'server') {
      const uid = appUserId(req)
      if (!uid || !isAdminUser(uid)) {
        const saldo = [data?.balance, data?.data?.balance, data?.credit, data?.credits].find((v) => typeof v === 'number')
        res.status(upstream.status).json({
          ok: upstream.ok && data?.ok !== false,
          credits_available: typeof saldo === 'number' ? saldo > 0 : undefined,
        })
        return
      }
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
  if (!isSmlModel(String(body.type))) {
    res.status(400).json({ ok: false, error: 'Model ARKX SML tidak valid' })
    return
  }
  const spec = SML_SPECS[String(body.type)]
  if (body.duration !== undefined && !spec.durations.includes(Number(body.duration))) {
    res.status(400).json({ ok: false, error: 'Durasi tidak valid untuk model ini' })
    return
  }
  if (body.resolution !== undefined && !spec.resolutions.includes(String(body.resolution))) {
    res.status(400).json({ ok: false, error: 'Resolusi tidak valid untuk model ini' })
    return
  }
  // Binding resolusi bertarif beda: combo model|resolusi bila bertarif
  // khusus (wan-3.0|1080p), selain itu model dasar.
  const combo = `${body.type}|${body.resolution}`
  const expected = SML_MODEL_PRICES[combo] != null ? combo : String(body.type)
  void teruskan(req, res, '/render', { method: 'POST', body }, true, expected)
})

router.get('/status/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '')
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(id)) {
    res.status(400).json({ ok: false, error: 'ID job tidak valid' })
    return
  }
  void teruskan(req, res, `/status/${encodeURIComponent(id)}`, { method: 'GET' }, false, null, id)
})

for (const jalur of ['prices', 'balance', 'types'] as const) {
  router.get(`/${jalur}`, (req: Request, res: Response) => {
    void teruskan(req, res, `/${jalur}`, { method: 'GET' }, false)
  })
}

export { chargeIdOf }
export default router
