/**
 * Relay Clipper → cuplik.online (`/api/public/clipper`).
 *
 * Kunci master cuplik milik ARKX hanya ada di server; frontend tidak pernah
 * melihatnya. Yang berubah dari relay biasa: di sini SERVER yang memotong saldo
 * member (kecuali Paket Unlimited harian masih punya kuota), lalu:
 *   - render diterima upstream  → catat id render untuk polling/refund;
 *   - upstream menolak/gagal    → refund otomatis (saldo atau jatah kuota).
 *
 * Analisis `/plans` selalu gratis. Upstream selalu menagih akun ARKX Rp200/klip
 * (Unlimited Harian hanya berlaku di web cuplik), jadi biaya itu bukan urusan
 * member — yang dibayar member adalah tarif Clipper dari `shared/pricing.ts`.
 */
import { Router, Response } from 'express'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { describeFetchError, fetchWithProviderRetry } from '../lib/fetchTimeout.js'
import { masterKey, isAdminUser } from '../lib/providerMasterKey.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { ensureClipperTables } from '../lib/clipperDb.js'
import { canAccessProviderJob, pesanJobTidakDitemukan, recordProviderJobOwner } from '../lib/providerChargeTicket.js'
import {
  ClipperInsufficientFunds,
  reserveClipperRenders,
  refundClipperUsage,
  attachClipperRenderId,
  findUsageByRenderId,
  clipperClipPrice,
} from '../lib/clipperCharge.js'

ensureClipperTables()

const router = Router()

const UPSTREAM = () => (process.env.CUPLIK_BASE || 'https://cuplik.online/api/v1').replace(/\/+$/, '')

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const PLAN_FIELDS = ['url', 'targetClips', 'minSeconds', 'maxSeconds', 'categories', 'contentType', 'topic', 'keywords'] as const
const RENDER_FIELDS = ['layout', 'aspect', 'captions', 'captionStyle', 'hook', 'effects', 'background', 'backgroundAssetId', 'logoAssetId', 'logo', 'contentType', 'startSeconds', 'endSeconds'] as const

/**
 * Normalisasi daftar string untuk upstream: string dipisah koma, array
 * dipakai apa adanya, tiap item di-trim, yang kosong dibuang, duplikat
 * dihapus, dan hasilnya dibatasi maks 10. Mengembalikan undefined bila
 * tidak ada item yang tersisa, supaya field itu tidak dikirim sama sekali.
 * Upstream menolak categories sebagai string ("categories harus array
 * string (maks 10)"), jadi normalisasi ini adalah pertahanan terakhir
 * untuk klien lama / panggilan langsung yang masih mengirim string.
 */
function normalizeStringList(value: unknown, max = 10): string[] | undefined {
  const rawItems: unknown[] = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of rawItems) {
    const item = String(raw ?? '').trim()
    if (!item || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= max) break
  }
  return out.length ? out : undefined
}

function pick(obj: any, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!obj || typeof obj !== 'object') return out
  for (const k of keys) {
    if (obj[k] === undefined) continue
    if (k === 'categories' || k === 'keywords') {
      const normalized = normalizeStringList(obj[k])
      if (normalized) out[k] = normalized
      continue
    }
    out[k] = obj[k]
  }
  return out
}

function idParam(value: unknown): string | null {
  const id = String(value || '')
  return ID_RE.test(id) ? id : null
}

/** Wallet pemilik untuk kepemilikan plan/render (add-on → induk). */
function walletPemilik(userId: number): number {
  return isAdminUser(userId) ? userId : walletUserIdFor(userId)
}

function bolehAksesClipper(kind: 'clipper-plan' | 'clipper', id: string, userId: number): boolean {
  return canAccessProviderJob(kind, id, userId, isAdminUser(userId))
}

function tidakDitemukan(res: Response, label: string): Response {
  return res.status(404).json({ error: pesanJobTidakDitemukan(label), code: 'not_found' })
}

/** Saring daftar upstream ke item milik pemanggil saja (anti-IDOR riwayat). */
function saringDaftarMilik(data: any, kind: 'clipper-plan' | 'clipper', userId: number): any {
  if (isAdminUser(userId)) return data
  const milik = (item: any) => item && typeof item === 'object' && item.id != null
    && bolehAksesClipper(kind, String(item.id), userId)
  if (Array.isArray(data)) return data.filter(milik)
  if (data && typeof data === 'object') {
    const salinan = { ...data }
    for (const k of ['data', 'items', 'plans', 'renders', 'results']) {
      if (Array.isArray(salinan[k])) salinan[k] = salinan[k].filter(milik)
    }
    return salinan
  }
  return data
}

/** Salinan header rate-limit upstream supaya klien bisa mengatur laju. */
function copyRateHeaders(from: Headers, to: Response): void {
  for (const h of ['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
    const v = from.get(h)
    if (v) to.setHeader(h, v)
  }
}

interface UpstreamResult {
  status: number
  ok: boolean
  data: any
  headers: Headers
}

async function callCuplik(
  kunci: string,
  path: string,
  opts: { method: string; body?: unknown; consuming: boolean },
): Promise<UpstreamResult> {
  const headers: Record<string, string> = { Authorization: `Bearer ${kunci}`, Accept: 'application/json' }
  const init: RequestInit = { method: opts.method, headers }
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(opts.body)
  }
  const r = await fetchWithProviderRetry(`${UPSTREAM()}${path}`, init, { consuming: opts.consuming, label: 'clipper-proxy' })
  const text = await r.text()
  let data: any = text
  try { data = text ? JSON.parse(text) : null } catch { /* biarkan teks mentah */ }
  return { status: r.status, ok: r.ok, data, headers: r.headers }
}

/**
 * Pesan generik untuk gangguan upstream. Detail asli (stack/pesan internal
 * cuplik) hanya boleh masuk log server — kalau diteruskan apa adanya, member
 * melihat isi internal penyedia (temuan QA: upstream 500 bocor mentah).
 */
const UPSTREAM_ERROR = 'Layanan Clipper sedang bermasalah, coba lagi.'

/**
 * Kode error 4xx terstruktur (`error.code` / `code`) berasal dari cuplik dan
 * aman diteruskan: itu error validasi/domain yang memang perlu dibaca member.
 * Bentuk tak dikenal (string mentah, HTML, tanpa kode) tidak diteruskan.
 */
function structuredErrorCode(data: any): string | null {
  const code = data?.error?.code ?? data?.code
  return typeof code === 'string' && code ? code : null
}

/**
 * Kirim respons upstream. Yang diteruskan apa adanya hanya sukses dan error
 * 4xx terstruktur dari cuplik; 402 akun ARKX dipetakan ke pesan ramah, dan
 * 5xx/error tak dikenal disaring jadi pesan Indonesia generik (detail di log).
 */
function sendUpstream(res: Response, r: UpstreamResult, override?: Record<string, unknown>): Response {
  const ra = r.headers.get('retry-after')
  if (ra) res.setHeader('Retry-After', ra)

  if (r.status === 402 && r.data?.error?.code === 'insufficient_balance') {
    console.error('[clipper-proxy] akun cuplik ARKX kehabisan saldo:', r.data.error?.message || 'insufficient_balance')
    return res.status(502).json({
      error: 'Saldo akun Clipper (ARKX) sedang kosong — hubungi admin.',
      code: 'clipper_account_balance',
    })
  }

  // Gangguan server upstream atau error yang bentuknya tidak dikenali: jangan
  // bocorkan isinya ke klien. Detail asli cukup di log (tanpa kunci rahasia).
  if (!r.ok && (r.status >= 500 || !structuredErrorCode(r.data))) {
    console.error(`[clipper-proxy] upstream HTTP ${r.status} ditutup ke pesan generik:`, JSON.stringify(r.data).slice(0, 400))
    return res
      .status(r.status >= 500 ? 502 : r.status)
      .json({ error: UPSTREAM_ERROR, code: 'clipper_upstream_error' })
  }

  const body = override && r.data && typeof r.data === 'object' ? { ...r.data, ...override } : override ?? r.data
  return res.status(r.status).json(body)
}

function noKey(res: Response): Response {
  return res.status(503).json({ error: 'Kunci server Clipper belum diatur admin', code: 'clipper_key_missing' })
}

function insufficient(res: Response, err: ClipperInsufficientFunds): Response {
  return res.status(400).json({
    error: 'Saldo Clipper tidak cukup',
    code: 'clipper_insufficient_balance',
    balance: err.balance,
    required: err.required,
    clip_price: clipperClipPrice(),
  })
}

// ── Analisis (gratis) ─────────────────────────────────────────────────────
router.post('/plans', authenticateToken, async (req: AuthRequest, res: Response) => {
  const kunci = masterKey('clipper')
  if (!kunci) return noKey(res)
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  try {
    const body = pick(req.body, PLAN_FIELDS)
    // Analisis gratis berkunci server: jumlah klip dibatasi katalog UI
    // (maks 15, sama dengan batch render) supaya satu plan tidak meminta
    // analisis tanpa batas atas biaya operator.
    if (body.targetClips !== undefined
      && (!Number.isInteger(Number(body.targetClips)) || Number(body.targetClips) < 1 || Number(body.targetClips) > 15)) {
      return res.status(400).json({ error: 'targetClips harus 1–15', code: 'invalid_request' })
    }
    for (const key of ['minSeconds', 'maxSeconds'] as const) {
      if (body[key] !== undefined && !(Number(body[key]) > 0)) {
        return res.status(400).json({ error: `${key} harus lebih dari 0`, code: 'invalid_request' })
      }
    }
    if (body.minSeconds !== undefined && body.maxSeconds !== undefined
      && Number(body.minSeconds) > Number(body.maxSeconds)) {
      return res.status(400).json({ error: 'minSeconds tidak boleh lebih besar dari maxSeconds', code: 'invalid_request' })
    }
    if (typeof body.url !== 'string' || !body.url.trim()) {
      return res.status(400).json({ error: 'url video wajib diisi', code: 'invalid_request' })
    }
    const r = await callCuplik(kunci, '/plans', { method: 'POST', body, consuming: false })
    if (r.ok && r.data?.id) recordProviderJobOwner('clipper-plan', String(r.data.id), walletPemilik(userId))
    copyRateHeaders(r.headers, res)
    return sendUpstream(res, r)
  } catch (err: any) {
    console.error('[clipper-proxy] POST /plans error:', describeFetchError(err))
    return res.status(502).json({ error: 'Gagal menghubungi Clipper', code: 'clipper_unreachable' })
  }
})

router.get('/plans', authenticateToken, async (req: AuthRequest, res: Response) => {
  const kunci = masterKey('clipper')
  if (!kunci) return noKey(res)
  try {
    const limit = Number(req.query.limit)
    const qs = Number.isInteger(limit) && limit > 0 ? `?limit=${Math.min(100, limit)}` : ''
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const r = await callCuplik(kunci, `/plans${qs}`, { method: 'GET', consuming: false })
    if (r.ok) r.data = saringDaftarMilik(r.data, 'clipper-plan', userId)
    copyRateHeaders(r.headers, res)
    return sendUpstream(res, r)
  } catch (err: any) {
    console.error('[clipper-proxy] GET /plans error:', describeFetchError(err))
    return res.status(502).json({ error: 'Gagal menghubungi Clipper', code: 'clipper_unreachable' })
  }
})

router.get('/plans/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const kunci = masterKey('clipper')
  if (!kunci) return noKey(res)
  const id = idParam(req.params.id)
  if (!id) return res.status(400).json({ error: 'id plan tidak valid', code: 'invalid_request' })
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  if (!bolehAksesClipper('clipper-plan', id, userId)) return tidakDitemukan(res, 'Plan Clipper')
  try {
    const r = await callCuplik(kunci, `/plans/${id}`, { method: 'GET', consuming: false })
    copyRateHeaders(r.headers, res)
    return sendUpstream(res, r)
  } catch (err: any) {
    console.error('[clipper-proxy] GET /plans/:id error:', describeFetchError(err))
    return res.status(502).json({ error: 'Gagal menghubungi Clipper', code: 'clipper_unreachable' })
  }
})

// ── Render (berbayar dari saldo/unlimited Clipper) ────────────────────────
router.post('/renders', authenticateToken, async (req: AuthRequest, res: Response) => {
  const kunci = masterKey('clipper')
  if (!kunci) return noKey(res)
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })

  const planId = String(req.body?.planId || '')
  const candidateId = String(req.body?.candidateId || '')
  if (!ID_RE.test(planId) || !ID_RE.test(candidateId)) {
    return res.status(400).json({ error: 'planId dan candidateId wajib diisi', code: 'invalid_request' })
  }

  if (!bolehAksesClipper('clipper-plan', planId, userId)) return tidakDitemukan(res, 'Plan Clipper')
  const adminBilled = isAdminUser(userId)
  const walletUserId = adminBilled ? userId : walletUserIdFor(userId)
  let reserved
  try {
    reserved = reserveClipperRenders(walletUserId, [candidateId], { serverBilled: adminBilled })
  } catch (err) {
    if (err instanceof ClipperInsufficientFunds) return insufficient(res, err)
    throw err
  }
  const usage = reserved[0]

  let r: UpstreamResult
  try {
    const body = { planId, candidateId, ...pick(req.body, RENDER_FIELDS) }
    r = await callCuplik(kunci, '/renders', { method: 'POST', body, consuming: true })
  } catch (err: any) {
    refundClipperUsage(walletUserId, usage.usageId)
    console.error('[clipper-proxy] POST /renders error:', describeFetchError(err))
    return res.status(502).json({ error: 'Gagal menghubungi Clipper — saldo dikembalikan', code: 'clipper_unreachable' })
  }

  if (!r.ok || !r.data?.id) {
    refundClipperUsage(walletUserId, usage.usageId)
    return sendUpstream(res, r)
  }

  attachClipperRenderId(walletUserId, usage.usageId, String(r.data.id))
  recordProviderJobOwner('clipper', String(r.data.id), walletUserId, usage.usageId)
  return sendUpstream(res, r, { charged: usage.cost })
})

router.post('/renders/batch', authenticateToken, async (req: AuthRequest, res: Response) => {
  const kunci = masterKey('clipper')
  if (!kunci) return noKey(res)
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })

  const planId = String(req.body?.planId || '')
  const rawIds = Array.isArray(req.body?.candidateIds) ? req.body.candidateIds : []
  const candidateIds = rawIds.map((v: unknown) => String(v)).filter((v: string) => ID_RE.test(v))
  if (!ID_RE.test(planId) || candidateIds.length === 0) {
    return res.status(400).json({ error: 'planId dan candidateIds wajib diisi', code: 'invalid_request' })
  }
  if (candidateIds.length > 15) {
    return res.status(400).json({ error: 'Maksimal 15 klip per batch', code: 'invalid_request' })
  }

  if (!bolehAksesClipper('clipper-plan', planId, userId)) return tidakDitemukan(res, 'Plan Clipper')
  const adminBilled = isAdminUser(userId)
  const walletUserId = adminBilled ? userId : walletUserIdFor(userId)
  let reserved
  try {
    reserved = reserveClipperRenders(walletUserId, candidateIds, { serverBilled: adminBilled })
  } catch (err) {
    if (err instanceof ClipperInsufficientFunds) return insufficient(res, err)
    throw err
  }
  const usageByCandidate = new Map<string, { usageId: number; cost: number }>()
  candidateIds.forEach((cid: string, i: number) => usageByCandidate.set(cid, reserved[i]))

  let r: UpstreamResult
  try {
    const body = { planId, candidateIds, ...pick(req.body, RENDER_FIELDS) }
    r = await callCuplik(kunci, '/renders/batch', { method: 'POST', body, consuming: true })
  } catch (err: any) {
    for (const u of reserved) refundClipperUsage(walletUserId, u.usageId)
    console.error('[clipper-proxy] POST /renders/batch error:', describeFetchError(err))
    return res.status(502).json({ error: 'Gagal menghubungi Clipper — saldo dikembalikan', code: 'clipper_unreachable' })
  }

  const data: any[] = Array.isArray(r.data?.data) ? r.data.data : []
  if (!r.ok) {
    for (const u of reserved) refundClipperUsage(walletUserId, u.usageId)
    return sendUpstream(res, r)
  }

  // Setiap kandidat yang TIDAK berhasil dimulai (errors[] atau hilang dari data)
  // direfund. Yang berhasil dicatat id render-nya untuk polling/refund lanjutan.
  const sukses = new Set<string>()
  for (const item of data) {
    const cid = String(item?.candidateId || '')
    const u = usageByCandidate.get(cid)
    if (u && item?.id) {
      attachClipperRenderId(walletUserId, u.usageId, String(item.id))
      recordProviderJobOwner('clipper', String(item.id), walletUserId, u.usageId)
      sukses.add(cid)
      item.charged = u.cost
    }
  }
  for (const cid of candidateIds) {
    if (sukses.has(cid)) continue
    const u = usageByCandidate.get(cid)
    if (u) refundClipperUsage(walletUserId, u.usageId)
  }

  return sendUpstream(res, r)
})

router.get('/renders', authenticateToken, async (req: AuthRequest, res: Response) => {
  const kunci = masterKey('clipper')
  if (!kunci) return noKey(res)
  try {
    const params = new URLSearchParams()
    const planId = idParam(req.query.planId)
    if (planId) params.set('planId', planId)
    const limit = Number(req.query.limit)
    if (Number.isInteger(limit) && limit > 0) params.set('limit', String(Math.min(100, limit)))
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    if (planId && !bolehAksesClipper('clipper-plan', planId, userId)) return tidakDitemukan(res, 'Plan Clipper')
    const qs = params.toString() ? `?${params}` : ''
    const r = await callCuplik(kunci, `/renders${qs}`, { method: 'GET', consuming: false })
    if (r.ok) r.data = saringDaftarMilik(r.data, 'clipper', userId)
    copyRateHeaders(r.headers, res)
    return sendUpstream(res, r)
  } catch (err: any) {
    console.error('[clipper-proxy] GET /renders error:', describeFetchError(err))
    return res.status(502).json({ error: 'Gagal menghubungi Clipper', code: 'clipper_unreachable' })
  }
})

router.get('/renders/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  const kunci = masterKey('clipper')
  if (!kunci) return noKey(res)
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  const id = idParam(req.params.id)
  if (!id) return res.status(400).json({ error: 'id render tidak valid', code: 'invalid_request' })

  if (!bolehAksesClipper('clipper', id, userId)) return tidakDitemukan(res, 'Render Clipper')
  // Admin memakai user_id sendiri (saldo server), member mengikuti wallet add-on.
  const walletUserId = isAdminUser(userId) ? userId : walletUserIdFor(userId)
  let r: UpstreamResult
  try {
    r = await callCuplik(kunci, `/renders/${id}`, { method: 'GET', consuming: false })
  } catch (err: any) {
    console.error('[clipper-proxy] GET /renders/:id error:', describeFetchError(err))
    return res.status(502).json({ error: 'Gagal menghubungi Clipper', code: 'clipper_unreachable' })
  }

  if (r.ok && r.data && typeof r.data === 'object') {
    // Render gagal di upstream (yang sudah me-refund akun ARKX) → kembalikan
    // biaya member juga, supaya mereka tidak membayar klip yang tidak jadi.
    if (r.data.status === 'failed') {
      const usage = findUsageByRenderId(walletUserId, id)
      if (usage && usage.status === 'used') refundClipperUsage(walletUserId, usage.id)
    }
    const usageAkhir = findUsageByRenderId(walletUserId, id)
    if (usageAkhir) {
      r.data.charged = usageAkhir.status === 'refunded' ? 0 : usageAkhir.amount
      r.data.refunded = usageAkhir.status === 'refunded'
    }
  }

  copyRateHeaders(r.headers, res)
  return sendUpstream(res, r)
})

/**
 * Thumbnail AI (gratis di upstream). Link dari `thumbnailUrl` sudah bertoken,
 * jadi klien boleh memakainya langsung; endpoint ini disediakan untuk jalur
 * dengan API key server. Query token/opsi diteruskan apa adanya (whitelist).
 */
router.get('/renders/:id/thumbnail', authenticateToken, async (req: AuthRequest, res: Response) => {
  const kunci = masterKey('clipper')
  if (!kunci) return noKey(res)
  const id = idParam(req.params.id)
  if (!id) return res.status(400).json({ error: 'id render tidak valid', code: 'invalid_request' })
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  if (!bolehAksesClipper('clipper', id, userId)) return tidakDitemukan(res, 'Render Clipper')

  const params = new URLSearchParams()
  for (const key of ['style', 'aspect', 'seed', 'text', 'download', 'token']) {
    const v = req.query[key]
    if (typeof v === 'string' && v) params.set(key, v.slice(0, 300))
  }
  const qs = params.toString() ? `?${params}` : ''

  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${kunci}` }
    const r = await fetchWithProviderRetry(`${UPSTREAM()}/renders/${id}/thumbnail${qs}`, { method: 'GET', headers }, { consuming: false, label: 'clipper-proxy' })
    if (!r.ok) {
      const text = await r.text()
      let data: any = text
      try { data = text ? JSON.parse(text) : null } catch { /* teks mentah */ }
      return sendUpstream(res, { status: r.status, ok: false, data, headers: r.headers })
    }
    const buf = Buffer.from(await r.arrayBuffer())
    res.setHeader('Content-Type', r.headers.get('content-type') || 'image/jpeg')
    res.setHeader('Cache-Control', r.headers.get('cache-control') || 'private, max-age=3600')
    const dispo = r.headers.get('content-disposition')
    if (dispo) res.setHeader('Content-Disposition', dispo)
    return res.status(r.status).send(buf)
  } catch (err: any) {
    console.error('[clipper-proxy] GET thumbnail error:', describeFetchError(err))
    return res.status(502).json({ error: 'Gagal menghubungi Clipper', code: 'clipper_unreachable' })
  }
})

export default router
