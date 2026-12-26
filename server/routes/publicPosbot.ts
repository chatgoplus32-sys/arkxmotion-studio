import { Router, Request, Response } from 'express'
import { describeFetchError, fetchWithProviderRetry } from '../lib/fetchTimeout.js'
import { decideCredential, isConsumingRequest, jobIdFromRelayBody, relayUpstreamUrl, settleTicket, statusJobIdFromSubpath } from '../lib/providerRelay.js'
import { canAccessProviderJob, pesanJobTidakDitemukan, recordProviderJobOwner } from '../lib/providerChargeTicket.js'
import { validatePosbotSubmitParams } from '../../shared/relayParamBinding.js'
import { userIdFromToken } from '../lib/appToken.js'
import { isAdminUser, providerLabel } from '../lib/providerMasterKey.js'

const router = Router()
// Override base hanya dari env operator (tes/staging). Tanpa env, host/path
// upstream terkunci whitelist providerRelay (api.posbot.web.id/api/v1).
const POSBOT_BASE_OVERRIDE = process.env.POSBOT_BASE

router.all('/', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key, X-App-Token, X-Provider-Charge')
  if (req.method === 'OPTIONS') return res.status(200).end()

  // ARKX PSbot menerima dua bentuk kredensial member; relay menyeragamkannya.
  // Kalau member tidak menempel kunci sendiri, relay mencoba jalur kunci server
  // (login + tiket bayar) — persis seperti relay ARKX SV labs.
  const auth = req.headers.authorization || ''
  const headerKey = String(req.headers['x-api-key'] || '').trim()
  const clientKeyMentah = auth.toLowerCase().startsWith('bearer ')
    ? auth.slice(7).trim()
    : (headerKey || auth.trim())
  const clientKey = clientKeyMentah === '__arkxmotion_server_key__' ? '' : clientKeyMentah

  if (!req.query.path) return res.status(400).json({ success: false, error: 'Missing path parameter' })

  // Whitelist method+path SEBELUM kredensial/tiket: path lain (termasuk
  // traversal, URL absolut, endpoint consuming tak terklasifikasi) ditolak
  // tanpa mengklaim charge dan tanpa menyentuh upstream/kunci server.
  const upstreamUrl = relayUpstreamUrl('posbot', req.method, req.query.path, POSBOT_BASE_OVERRIDE)
  if (!upstreamUrl) {
    return res.status(400).json({ success: false, error: 'Path relay ARKX PSbot tidak diizinkan' })
  }
  const subpath = String(req.query.path).replace(/\/$/, '')

  const consuming = isConsumingRequest('posbot', req.method, subpath)
  // Binding durasi/resolusi/mode tarif rata: submit berkunci server harus
  // persis spek katalog model yang dibayar, divalidasi SEBELUM tiket
  // diklaim supaya penolakan tidak mengonsumsi jatah. Kunci member sendiri
  // dan admin tidak dibatasi (bukan uang operator / pemilik kunci).
  const appHeaderAwal = req.headers['x-app-token']
  const appUserIdAwal = userIdFromToken(Array.isArray(appHeaderAwal) ? appHeaderAwal[0] : appHeaderAwal)
  if (consuming && !clientKey && !(appUserIdAwal && isAdminUser(appUserIdAwal))) {
    const salahParam = validatePosbotSubmitParams(req.body)
    if (salahParam) return res.status(400).json({ success: false, error: salahParam })
  }
  const keputusan = decideCredential('posbot', req, !!clientKey, consuming)
  // Anti-IDOR: status job berkredensial server hanya untuk pemiliknya.
  // Kunci member sendiri tidak diikat (upstream menegakkan kepemilikan akun).
  const appHeader = req.headers['x-app-token']
  const appUserId = userIdFromToken(Array.isArray(appHeader) ? appHeader[0] : appHeader)
  if (keputusan.kind === 'server') {
    const jobId = statusJobIdFromSubpath('posbot', subpath)
    if (jobId && !canAccessProviderJob('posbot', jobId, appUserId, !!appUserId && isAdminUser(appUserId))) {
      return res.status(404).json({ success: false, error: pesanJobTidakDitemukan('Job ARKX PSbot') })
    }
  }
  if (keputusan.kind === 'reject') {
    return res.status(keputusan.status).json({ success: false, error: keputusan.error })
  }

  const kredensial = keputusan.kind === 'client'
    ? (headerKey && !auth.toLowerCase().startsWith('bearer ') ? headerKey : (clientKey || headerKey))
    : keputusan.secret
  const kunciServer = keputusan.kind === 'server'

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${kredensial}`,
      Accept: 'application/json',
    }
    if (req.method === 'POST') headers['Content-Type'] = 'application/json'
    const fetchOpts: RequestInit = { method: req.method, headers }
    if (req.method === 'POST' && req.body) fetchOpts.body = JSON.stringify(req.body)

    const r = await fetchWithProviderRetry(upstreamUrl, fetchOpts, {
      consuming,
      label: 'posbot-proxy',
    })
    const text = await r.text()
    if (keputusan.kind === 'server') settleTicket('posbot', keputusan.usageId, r.status, text)
    if (keputusan.kind === 'server' && consuming && r.status >= 200 && r.status < 300) {
      recordProviderJobOwner('posbot', jobIdFromRelayBody(text), appUserId, keputusan.usageId)
    }

    if (r.status === 401 || r.status === 403) {
      if (kunciServer) {
        console.error(`[posbot-proxy] kunci server ${providerLabel('posbot')} ditolak upstream (HTTP ${r.status}) — periksa panel admin`)
        return res.status(r.status).json({
          success: false,
          error:
            'Akses ARKX PSbot milik server ditolak penyedia (bukan kredensial Anda). ' +
            (consuming
              ? 'Saldo yang terpotong dikembalikan otomatis — hubungi admin.'
              : 'Coba lagi nanti; bila berulang, hubungi admin.'),
        })
      }
      return res.status(r.status).json({
        success: false,
        error: 'API key ARKX PSbot ditolak (401/403) — buat kunci baru di bot Telegram → Developer API.',
      })
    }

    let data: any
    try { data = JSON.parse(text) } catch { data = text }
    return res.status(r.status).json(data)
  } catch (err: any) {
    console.error(`[posbot-proxy] error:`, describeFetchError(err))
    return res.status(502).json({ success: false, error: describeFetchError(err) })
  }
})

export default router
