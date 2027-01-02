import { describeFetchError, fetchWithProviderRetry } from '../lib/fetchTimeout.js'
import { Router, Request, Response } from 'express'
import { decideCredential, isConsumingRequest, jobIdFromRelayBody, relayUpstreamUrl, settleTicket, statusJobIdFromSubpath } from '../lib/providerRelay.js'
import { canAccessProviderJob, pesanJobTidakDitemukan, recordProviderJobOwner, refundChargeTicketForJob } from '../lib/providerChargeTicket.js'
import { validateSeaviSubmitParams } from '../../shared/relayParamBinding.js'
import { normalizeSeaviUpstreamResponse } from '../../shared/seaviUpstreamError.js'
import { userIdFromToken } from '../lib/appToken.js'
import { isAdminUser, providerLabel } from '../lib/providerMasterKey.js'

const router = Router()
// Override base hanya dari env operator (tes/staging). Tanpa env, host/path
// upstream terkunci whitelist providerRelay (api.seavilabs.site/v1).
const SEAVI_BASE_OVERRIDE = process.env.SEAVI_BASE

router.all('/', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Token, X-Provider-Charge')
  if (req.method === 'OPTIONS') return res.status(200).end()

  const auth = req.headers.authorization || ''
  const clientKeyMentah = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : auth.trim()
  const clientKey = clientKeyMentah === '__arkxmotion_server_key__' ? '' : clientKeyMentah

  if (!req.query.path) return res.status(400).json({ ok: false, error: 'Missing path parameter' })

  // Whitelist method+path SEBELUM kredensial/tiket: path lain (termasuk
  // traversal, URL absolut, endpoint consuming tak terklasifikasi) ditolak
  // tanpa mengklaim charge dan tanpa menyentuh upstream/kunci server.
  const upstreamUrl = relayUpstreamUrl('seavi', req.method, req.query.path, SEAVI_BASE_OVERRIDE)
  if (!upstreamUrl) {
    return res.status(400).json({ ok: false, error: 'Path relay ARKX SV labs tidak diizinkan' })
  }
  const subpath = String(req.query.path).replace(/\/$/, '')

  const consuming = isConsumingRequest('seavi', req.method, subpath)
  // Binding durasi/aspek tarif rata per model (lihat publicPosbot):
  // validasi spek katalog sebelum klaim tiket, jalur kunci server saja.
  const appHeaderAwal = req.headers['x-app-token']
  const appUserIdAwal = userIdFromToken(Array.isArray(appHeaderAwal) ? appHeaderAwal[0] : appHeaderAwal)
  if (consuming && !clientKey && !(appUserIdAwal && isAdminUser(appUserIdAwal))) {
    const salahParam = validateSeaviSubmitParams(req.body)
    if (salahParam) return res.status(400).json({ ok: false, error: salahParam })
  }
  const keputusan = decideCredential('seavi', req, !!clientKey, consuming)
  // Anti-IDOR: status job berkredensial server hanya untuk pemiliknya.
  // Kunci member sendiri tidak diikat (upstream menegakkan kepemilikan akun).
  const appHeader = req.headers['x-app-token']
  const appUserId = userIdFromToken(Array.isArray(appHeader) ? appHeader[0] : appHeader)
  const statusJobId = statusJobIdFromSubpath('seavi', subpath)
  if (keputusan.kind === 'server') {
    const jobId = statusJobId
    if (jobId && !canAccessProviderJob('seavi', jobId, appUserId, !!appUserId && isAdminUser(appUserId))) {
      return res.status(404).json({ ok: false, error: pesanJobTidakDitemukan('Job ARKX SV labs') })
    }
  }
  if (keputusan.kind === 'reject') {
    return res.status(keputusan.status).json({ ok: false, error: keputusan.error })
  }

  const kredensial = keputusan.kind === 'client' ? auth : `Bearer ${keputusan.secret}`
  const kunciServer = keputusan.kind === 'server'

  try {
    const headers: Record<string, string> = { Authorization: kredensial, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Accept: 'application/json' }
    if (req.method === 'POST') headers['Content-Type'] = 'application/json'
    const fetchOpts: RequestInit = { method: req.method, headers }
    if (req.method === 'POST' && req.body) fetchOpts.body = JSON.stringify(req.body)

    const r = await fetchWithProviderRetry(upstreamUrl, fetchOpts, {
      consuming,
      label: 'seavi-proxy',
    })
    const text = await r.text()
    if (keputusan.kind === 'server') settleTicket('seavi', keputusan.usageId, r.status, text)
    if (keputusan.kind === 'server' && consuming && r.status >= 200 && r.status < 300) {
      recordProviderJobOwner('seavi', jobIdFromRelayBody(text), appUserId, keputusan.usageId)
    }
    // Job kunci server yang dipoll dan ternyata GAGAL final di upstream
    // (mis. GENERATION_FAILED): kembalikan token member SEKARANG, jangan
    // menunggu watcher/sweeper server dan jangan mengandalkan /refund klien (gate
    // P0-10 memang menolak refund klien untuk job yang sudah dibuat).
    // Idempoten — poll berikutnya / sweeper / /refund klien jadi no-op.
    // Admin tidak punya usage (tidak dipotong), jadi ini no-op untuknya;
    // jalur yang sama berlaku untuk semua role. Pola sama dengan relay Kie.
    if (kunciServer && statusJobId && r.status >= 200 && r.status < 300) {
      try {
        const statusUpstream = String(JSON.parse(text)?.status || '').toLowerCase()
        if (statusUpstream === 'failed' || statusUpstream === 'cancelled') {
          const hasil = refundChargeTicketForJob('seavi', statusJobId)
          if (hasil.refunded) {
            console.warn(`[seavi-proxy] job ${statusJobId} gagal di upstream — token dikembalikan otomatis: ${hasil.amount}`)
          }
        }
      } catch { /* body bukan JSON: bukan bukti gagal final, jangan refund */ }
    }

    if (kunciServer && (r.status === 401 || r.status === 403)) {
      console.error(`[seavi-proxy] kunci server ${providerLabel('seavi')} ditolak upstream (HTTP ${r.status}) — periksa panel admin`)
      return res.status(r.status).json({
        ok: false,
        error:
          'Akses ARKX SV labs milik server ditolak penyedia (bukan kredensial Anda). ' +
          (consuming
            ? 'Token yang terpotong dikembalikan otomatis — hubungi admin.'
            : 'Coba lagi nanti; bila berulang, hubungi admin.'),
      })
    }

    // Body non-JSON/HTML dari gateway upstream (insiden 502 HTML 29 Des 2026)
    // tidak diteruskan mentah ke member: diganti JSON terstruktur bersih.
    // settleTicket di atas tetap memakai status+body asli, jadi kebijakan
    // refund tidak berubah — 502 ambigu tidak diklaim pasti refund seketika,
    // dan POST generate tidak di-retry (job bisa sudah terbentuk upstream).
    const normalized = normalizeSeaviUpstreamResponse(r.status, text, { consuming })
    if (normalized.sanitized) {
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 200)
      console.error(
        `[seavi-proxy] upstream non-JSON ${req.method} ${subpath} → HTTP ${r.status} ` +
        `(diteruskan sebagai ${normalized.status}): ${snippet}`,
      )
    }
    return res.status(normalized.status).json(normalized.body)
  } catch (err: any) {
    // `cause` dari undici sering satu-satunya petunjuk (ENOTFOUND vs ECONNRESET
    // berarti dua hal berbeda untuk saldo member), jadi jangan dibuang.
    console.error(`[seavi-proxy] error:`, describeFetchError(err))
    return res.status(502).json({ ok: false, error: describeFetchError(err) })
  }
})

export default router
