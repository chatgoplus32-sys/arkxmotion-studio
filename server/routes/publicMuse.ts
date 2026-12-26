import { Router, Response } from 'express'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { museRequest, MuseApiError } from '../lib/museAi.js'
import db from '../db.js'
import { isAdminUser } from '../lib/providerMasterKey.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { autoRefundUsage } from '../lib/autoRefund.js'
import { canAccessProviderJob, pesanJobTidakDitemukan, recordProviderJobOwner } from '../lib/providerChargeTicket.js'

const router = Router()

/**
 * Proxy MuseAI (MusangAPI). Kredensial MUSE2API_KEY dibaca server dari
 * app_settings/env — klien tidak pernah mengirim kunci. Semua endpoint butuh
 * login. Member membayar lewat wallet muse_balance (deduct/refund di
 * /api/muse/deduct|refund) dan relay MEMVERIFIKASI tiket itu server-side
 * sebelum memakai kunci operator (P0-4 audit 7 Des 2026 — dulu route ini
 * cuma authenticateToken, tanpa cek tiket/saldo/Pro, dan model/max_tokens/n
 * diteruskan dari klien tanpa batas).
 *
 * Pola tiket mengikuti providerRelay.ts / claimChargeTicket, tapi untuk tabel
 * muse_usage (tidak punya kolom `units` — satu usage = satu generate).
 */

// ─── Batas input (anti-arbitrase model termahal & banjir) ────────────────────
export const MUSE_ALLOWED_MODELS = ['muse-spark', 'muse-image', 'muse-video'] as const
const CHAT_MODEL = 'muse-spark'
const IMAGE_MODEL = 'muse-image'
const VIDEO_MODEL = 'muse-video'
const IMAGE_SIZES = ['1:1', '16:9', '9:16', '4:3', '3:4', '2:3', '3:2']
const MAX_TOKENS = 8192
const MAX_MESSAGES = 50
const MAX_MESSAGE_CHARS = 20000
const MAX_PROMPT_CHARS = 4000
const MAX_IMAGES = 4
const MAX_N = 1 // tarif rata per generate = 1 gambar; n>1 tidak dijual UI
const VIDEO_DURATIONS = [5, 10, 15, 30] // pilihan UI; tarif rata s/d 30 detik

/** Umur maksimum usage yang masih boleh dipakai sebagai tiket (sama dengan providerChargeTicket). */
const CHARGE_TICKET_TTL_MS = 2 * 60 * 60 * 1000

// ─── Rate limit per user (in-memory; satu proses PM2) ───────────────────────
const RATE_WINDOW_MS = 60_000
const RATE_MAX = 30
const museRateBuckets = new Map<number, number[]>()

function museRateLimited(userId: number): boolean {
  const now = Date.now()
  const recent = (museRateBuckets.get(userId) || []).filter((t) => now - t < RATE_WINDOW_MS)
  if (recent.length >= RATE_MAX) {
    museRateBuckets.set(userId, recent)
    return true
  }
  recent.push(now)
  museRateBuckets.set(userId, recent)
  return false
}

interface TicketCheck {
  ok: boolean
  usageId?: number
  reason?: string
}

/**
 * Klaim satu jatah generate dari usage MuseAI — cerminan claimChargeTicket
 * untuk tabel muse_usage (satu usage = satu generate, max_jobs selalu 1).
 * Model yang dideduct harus sama dengan model aksi ini, supaya tiket chat
 * murah tidak bisa dipakai untuk video mahal.
 */
function claimMuseTicket(walletUserId: number, rawUsageId: unknown, expectedModel: string): TicketCheck {
  const usageId = typeof rawUsageId === 'string' ? Number(rawUsageId.trim()) : Number(rawUsageId)
  if (!Number.isInteger(usageId) || usageId <= 0) {
    return {
      ok: false,
      reason:
        'Pembayaran generate ini belum terverifikasi server (tiket X-Provider-Charge tidak ada). ' +
        'Muat ulang aplikasi lalu coba lagi.',
    }
  }

  const usage = db.prepare(`
    SELECT id, model, status,
           CAST((julianday('now') - julianday(created_at)) * 86400000 AS INTEGER) AS age_ms
    FROM muse_usage
    WHERE id = ? AND user_id = ?
  `).get(usageId, walletUserId) as { id: number; model: string; status: string; age_ms: number } | undefined

  if (!usage) {
    return { ok: false, reason: 'Tiket pembayaran tidak ditemukan untuk akun ini.' }
  }
  if (usage.status !== 'used') {
    return { ok: false, reason: 'Tiket pembayaran sudah tidak berlaku (generate dibatalkan/direfund).' }
  }
  if (usage.age_ms > CHARGE_TICKET_TTL_MS) {
    return { ok: false, reason: 'Tiket pembayaran kedaluwarsa — muat ulang aplikasi lalu coba lagi.' }
  }
  if (usage.model !== expectedModel) {
    return { ok: false, reason: 'Tiket pembayaran ini untuk model lain — potong saldo untuk model yang dipilih.' }
  }

  const now = Date.now()
  db.prepare(`
    INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, created_at, updated_at)
    VALUES ('muse', ?, ?, 1, 0, ?, ?)
    ON CONFLICT(provider, usage_id) DO NOTHING
  `).run(usageId, walletUserId, now, now)

  const klaim = db.prepare(`
    UPDATE provider_charge_ticket
    SET used_jobs = used_jobs + 1, updated_at = ?
    WHERE provider = 'muse' AND usage_id = ? AND used_jobs < max_jobs
  `).run(now, usageId)

  if (klaim.changes === 0) {
    return { ok: false, reason: 'Tiket pembayaran ini sudah dipakai untuk generate yang dibayar.' }
  }
  return { ok: true, usageId }
}

/** Upstream jelas menolak sebelum job dibuat / rate-limit: kembalikan jatah yang diklaim. */
function releaseMuseTicket(usageId: number): void {
  try {
    db.prepare(`
      UPDATE provider_charge_ticket
      SET used_jobs = MAX(0, used_jobs - 1), updated_at = ?
      WHERE provider = 'muse' AND usage_id = ?
    `).run(Date.now(), usageId)
  } catch (error) {
    console.error('[muse-ticket] gagal melepas tiket:', error)
  }
}

/** Upstream menerima job video: simpan id-nya untuk jejak (jatah tetap terpakai). */
function noteMuseTicketJob(usageId: number, jobId: string | null): void {
  try {
    db.prepare(`
      UPDATE provider_charge_ticket SET last_job_id = ?, updated_at = ?
      WHERE provider = 'muse' AND usage_id = ?
    `).run(jobId, Date.now(), usageId)
  } catch (error) {
    console.error('[muse-ticket] gagal mencatat job:', error)
  }
}

/**
 * Wajibkan tiket untuk aksi yang memakai kredit upstream. Admin tidak dipotong
 * klien, jadi tidak membawa tiket. Mengembalikan usage_id yang diklaim, atau
 * mengirim 402 dan mengembalikan null.
 */
function requireMuseTicket(req: AuthRequest, res: Response, expectedModel: string): number | null {
  const userId = req.user!.id
  if (isAdminUser(userId)) return null
  const header = req.headers['x-provider-charge']
  const mentah = Array.isArray(header) ? header[0] : header
  const cek = claimMuseTicket(walletUserIdFor(userId), mentah, expectedModel)
  if (!cek.ok) {
    res.status(402).json({ ok: false, error: cek.reason || 'Pembayaran generate ini belum terverifikasi.' })
    return null
  }
  return cek.usageId ?? null
}

/** Upstream menolak dengan 4xx (atau 429): lepas klaim, refund kalau job pasti tidak dibuat. */
function settleMuseError(usageId: number | null | undefined, error: unknown): void {
  if (!usageId || !(error instanceof MuseApiError)) return
  const status = error.status
  if (!status || status < 400 || status >= 500) return
  releaseMuseTicket(usageId)
  if (status !== 429) {
    const hasil = autoRefundUsage('muse_usage', 'muse_balance', usageId)
    if (hasil.refunded) {
      console.warn(`[muse-relay] upstream menolak (HTTP ${status}) — saldo dikembalikan otomatis: ${hasil.amount} unit`)
    }
  }
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
}

router.all('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ ok: false, error: 'Access token required' })
  if (museRateLimited(userId)) {
    return res.status(429).json({ ok: false, error: 'Terlalu banyak permintaan — coba lagi sebentar lagi' })
  }
  const action = String(req.query.action || req.body?.action || 'chat')
  try {
    if (action === 'chat') {
      const { messages, model, max_tokens } = req.body || {}
      if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
        return res.status(400).json({ ok: false, error: `messages wajib diisi (maks ${MAX_MESSAGES} pesan)` })
      }
      for (const m of messages) {
        if (!m || typeof m !== 'object' || !['system', 'user', 'assistant'].includes(m.role) ||
            typeof m.content !== 'string' || !m.content.trim() || m.content.length > MAX_MESSAGE_CHARS) {
          return res.status(400).json({ ok: false, error: 'Setiap pesan wajib punya role (system/user/assistant) dan content teks' })
        }
      }
      if (model !== undefined && model !== CHAT_MODEL) {
        return res.status(400).json({ ok: false, error: `Model chat hanya ${CHAT_MODEL}` })
      }
      if (max_tokens !== undefined && !isIntInRange(max_tokens, 1, MAX_TOKENS)) {
        return res.status(400).json({ ok: false, error: `max_tokens harus 1–${MAX_TOKENS}` })
      }
      const usageId = requireMuseTicket(req, res, CHAT_MODEL)
      if (usageId === null && !isAdminUser(userId)) return
      const body: Record<string, any> = {
        model: CHAT_MODEL,
        messages,
        stream: false,
      }
      if (max_tokens) body.max_tokens = max_tokens
      // MusangAPI mendukung stream SSE, tapi untuk Relay kita pakai non-stream
      // supaya response konsisten & mudah dicatat.
      let data: any
      try {
        data = await museRequest('/chat/completions', body, { timeoutMs: 300000 })
      } catch (error) {
        settleMuseError(usageId, error)
        throw error
      }
      return res.json({ ok: true, data })
    }
    if (action === 'image') {
      const { prompt, size, n, images, model } = req.body || {}
      if (!prompt || !String(prompt).trim() || String(prompt).length > MAX_PROMPT_CHARS) {
        return res.status(400).json({ ok: false, error: 'prompt wajib diisi' })
      }
      if (model !== undefined && model !== IMAGE_MODEL) {
        return res.status(400).json({ ok: false, error: `Model gambar hanya ${IMAGE_MODEL}` })
      }
      if (size !== undefined && !IMAGE_SIZES.includes(String(size))) {
        return res.status(400).json({ ok: false, error: `size tidak dikenal (pilih: ${IMAGE_SIZES.join(', ')})` })
      }
      if (n !== undefined && !isIntInRange(n, 1, MAX_N)) {
        return res.status(400).json({ ok: false, error: `n harus 1–${MAX_N}` })
      }
      if (images !== undefined && (!Array.isArray(images) || images.length > MAX_IMAGES || images.some((x) => typeof x !== 'string'))) {
        return res.status(400).json({ ok: false, error: `images maks ${MAX_IMAGES} URL` })
      }
      const usageId = requireMuseTicket(req, res, IMAGE_MODEL)
      if (usageId === null && !isAdminUser(userId)) return
      const body: Record<string, any> = {
        model: IMAGE_MODEL,
        prompt: String(prompt).trim(),
        size: size || '16:9',
        response_format: 'url',
      }
      if (n) body.n = n
      if (Array.isArray(images) && images.length) body.images = images
      let data: any
      try {
        data = await museRequest('/images/generations', body, { timeoutMs: 300000 })
      } catch (error) {
        settleMuseError(usageId, error)
        throw error
      }
      return res.json({ ok: true, data })
    }
    if (action === 'video-create') {
      const { prompt, duration, size, idempotency_key, model } = req.body || {}
      if (!prompt || !String(prompt).trim() || String(prompt).length > MAX_PROMPT_CHARS) {
        return res.status(400).json({ ok: false, error: 'prompt wajib diisi' })
      }
      if (model !== undefined && model !== VIDEO_MODEL) {
        return res.status(400).json({ ok: false, error: `Model video hanya ${VIDEO_MODEL}` })
      }
      if (size !== undefined && !IMAGE_SIZES.includes(String(size))) {
        return res.status(400).json({ ok: false, error: `size tidak dikenal (pilih: ${IMAGE_SIZES.join(', ')})` })
      }
      if (duration !== undefined && !VIDEO_DURATIONS.includes(Number(duration))) {
        return res.status(400).json({ ok: false, error: `duration harus salah satu dari ${VIDEO_DURATIONS.join('/')} detik` })
      }
      const usageId = requireMuseTicket(req, res, VIDEO_MODEL)
      if (usageId === null && !isAdminUser(userId)) return
      const body: Record<string, any> = {
        model: VIDEO_MODEL,
        prompt: String(prompt).trim(),
        duration: Number(duration) || 10,
        size: size || '16:9',
      }
      const headers: Record<string, string> = {}
      if (idempotency_key) headers['Idempotency-Key'] = String(idempotency_key).slice(0, 200)
      let data: any
      try {
        data = await museRequest('/videos', body, { timeoutMs: 60000, headers: Object.keys(headers).length ? headers : undefined })
      } catch (error) {
        settleMuseError(usageId, error)
        throw error
      }
      {
        const jobId = data?.id ?? data?.task_id ?? data?.data?.id ?? null
        if (usageId) noteMuseTicketJob(usageId, jobId == null ? null : String(jobId).slice(0, 200))
        if (jobId != null) recordProviderJobOwner('muse', String(jobId), userId, usageId)
      }
      return res.json({ ok: true, data })
    }
    if (action === 'video-status') {
      // Rute baca: job yang sudah berjalan harus tetap bisa dipoll walau tiket
      // sudah terpakai — cukup login, tanpa tiket baru (pola providerRelay).
      const taskId = String(req.query.taskId || req.body?.taskId || '')
      if (!taskId || taskId.length > 200) return res.status(400).json({ ok: false, error: 'taskId wajib diisi' })
      // Anti-IDOR: status video kunci server hanya untuk pemiliknya.
      if (!canAccessProviderJob('muse', taskId, userId, isAdminUser(userId))) {
        return res.status(404).json({ ok: false, error: pesanJobTidakDitemukan('Task video') })
      }
      const data = await museRequest(`/videos/${encodeURIComponent(taskId)}`, {}, { method: 'GET', timeoutMs: 60000 })
      // Video yang sudah dipoll dan ternyata GAGAL final: kembalikan saldo
      // sekarang, bukan menunggu sweeper. Idempoten dengan /refund.
      const keadaan = String((data as any)?.status || '').toUpperCase()
      if (['FAILED', 'ERROR', 'CANCELLED', 'CANCELED', 'EXPIRED'].includes(keadaan)) {
        const row = db.prepare(
          "SELECT usage_id FROM provider_charge_ticket WHERE provider = 'muse' AND last_job_id = ? ORDER BY updated_at DESC LIMIT 1",
        ).get(taskId) as { usage_id: number } | undefined
        const hasil = autoRefundUsage('muse_usage', 'muse_balance', row?.usage_id)
        if (hasil.refunded) console.warn(`[muse-relay] video ${taskId} gagal di upstream (${keadaan}) — saldo dikembalikan otomatis: ${hasil.amount} unit`)
      }
      return res.json({ ok: true, data })
    }
    return res.status(400).json({ ok: false, error: 'Aksi tidak dikenal' })
  } catch (error: any) {
    if (error instanceof MuseApiError) {
      console.warn('[muse] error:', error.status, error.message)
      return res.status(502).json({ ok: false, error: error.message, status: error.status })
    }
    console.error('[muse] proxy error:', error)
    res.status(502).json({ ok: false, error: 'Gagal menghubungi MuseAI' })
  }
})

export default router
