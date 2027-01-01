import { fetchWithTimeout } from '../lib/fetchTimeout'
import { Router, Request, Response, NextFunction } from 'express'
import { callCreatepulseUpstream } from '../../shared/createpulseUpstream.js'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { isAdminUser, masterKey } from '../lib/providerMasterKey.js'
import { isPrivateHostname } from '../lib/ssrfGuard.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { autoRefundUsage } from '../lib/autoRefund.js'
import { canAccessProviderJob, pesanJobTidakDitemukan, recordProviderJobOwner } from '../lib/providerChargeTicket.js'
import { validateCreatepulseSubmitParams } from '../../shared/relayParamBinding.js'
import { CREATEPULSE_ENABLED } from '../lib/featureFlags.js'

// ─── Proxy CreatePulse (jalur Express) ──────────────────────────────────────
// Semua kebijakan dan pencatatan ada di shared/createpulseUpstream.ts, dipakai
// bersama versi Vercel (api/public/createpulse.ts). Di sini hanya pemetaan
// aksi → endpoint upstream.
//
// Keamanan (P0-3 audit 7 Des 2026 — dulu route ini tanpa auth sama sekali):
//   • Semua aksi wajib login (authenticateToken).
//   • `generate` memakai kunci operator HANYA untuk member yang membawa tiket
//     pembayaran (usage_id hasil /api/createpulse/deduct, header
//     X-Provider-Charge) atau admin. Tanpa tiket → 402. Kunci member sendiri
//     (header X-API-Key) tetap boleh dipakai tanpa tiket — tidak ada uang
//     operator yang dipakai di jalur itu.
//   • Aksi `download` hanya boleh fetch host createpulse.online (allowlist,
//     tiap hop redirect divalidasi ulang) — sebelumnya URL apa pun dari
//     pemanggil di-fetch lalu di-stream mentah (SSRF).
const router = Router()
const CP_API = (process.env.CREATEPULSE_BASE || 'https://createpulse.online/api').replace(/\/+$/, '')

/**
 * Kunci operator CreatePulse: dari System Settings (app_settings) dulu,
 * lalu env CREATEPULSE_API_KEY. Dibaca per request supaya kunci yang
 * disimpan admin di dashboard langsung berlaku tanpa restart.
 */
function createpulseServerKey(): string {
  return masterKey('createpulse') || ''
}

/** Penanda "pakai kunci server" dari klien (src/lib/providerServerKey.ts). */
const SERVER_KEY_SENTINEL = '__arkxmotion_server_key__'

/** Umur maksimum usage yang masih boleh dipakai sebagai tiket (sama dengan providerChargeTicket). */
const CHARGE_TICKET_TTL_MS = 2 * 60 * 60 * 1000

/** Batas unduhan aksi download (video hasil generate jauh di bawah ini). */
const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024
const MAX_DOWNLOAD_REDIRECTS = 3

interface TicketCheck {
  ok: boolean
  usageId?: number
  reason?: string
}

/**
 * Klaim satu jatah generate dari usage CreatePulse.
 *
 * Cerminan claimChargeTicket (server/lib/providerChargeTicket.ts) untuk tabel
 * createpulse_usage — tabel itu tidak punya kolom `units`, jadi satu usage =
 * satu generate (max_jobs selalu 1). Dipakai juga sebagai pengaman anti-arbitrase:
 * model yang dideduct harus sama dengan model yang di-generate.
 */
function claimCreatepulseTicket(walletUserId: number, rawUsageId: unknown, expectedModel?: string): TicketCheck {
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
    FROM createpulse_usage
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
  if (expectedModel && usage.model !== expectedModel) {
    return { ok: false, reason: 'Tiket pembayaran ini untuk model lain — potong saldo untuk model yang dipilih.' }
  }

  const now = Date.now()
  db.prepare(`
    INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, created_at, updated_at)
    VALUES ('createpulse', ?, ?, 1, 0, ?, ?)
    ON CONFLICT(provider, usage_id) DO NOTHING
  `).run(usageId, walletUserId, now, now)

  const klaim = db.prepare(`
    UPDATE provider_charge_ticket SET used_jobs = used_jobs + 1, updated_at = ?
    WHERE provider = 'createpulse' AND usage_id = ? AND used_jobs < max_jobs
  `).run(now, usageId)

  if (klaim.changes === 0) {
    return { ok: false, reason: 'Tiket pembayaran ini sudah dipakai untuk generate yang dibayar.' }
  }
  return { ok: true, usageId }
}

/** Upstream jelas menolak sebelum job dibuat / rate-limit: kembalikan jatah yang diklaim. */
function releaseCreatepulseTicket(usageId: number): void {
  try {
    db.prepare(`
      UPDATE provider_charge_ticket
      SET used_jobs = MAX(0, used_jobs - 1), updated_at = ?
      WHERE provider = 'createpulse' AND usage_id = ?
    `).run(Date.now(), usageId)
  } catch (error) {
    console.error('[createpulse-ticket] gagal melepas tiket:', error)
  }
}

/** Upstream menerima job: simpan id-nya untuk jejak (jatah tetap terpakai). */
function noteCreatepulseTicketJob(usageId: number, jobId: string | null): void {
  try {
    db.prepare(`
      UPDATE provider_charge_ticket SET last_job_id = ?, updated_at = ?
      WHERE provider = 'createpulse' AND usage_id = ?
    `).run(jobId, Date.now(), usageId)
  } catch (error) {
    console.error('[createpulse-ticket] gagal mencatat job:', error)
  }
}

/**
 * Status yang PASTI ditolak sebelum job dibuat → jatah tiket dikembalikan
 * (cerminan menolakSebelumJob di providerRelay.ts). 5xx/timeout sengaja TIDAK
 * di sini: job bisa saja sudah terbentuk.
 */
function ditolakSebelumJob(status: number, body: any): boolean {
  if (status === 429) return false
  if ([400, 401, 402, 403, 404, 409, 422].includes(status)) return true
  if (status >= 200 && status < 300) {
    const b = body && typeof body === 'object' ? body : {}
    return !b.batchId && b.ok === false
  }
  return status === 503 && /coba lagi dalam|try again/i.test(String(body?.error || ''))
}

/** Setelah respons upstream generate: catat job kalau dibuat, lepas klaim kalau ditolak. */
function settleCreatepulseTicket(usageId: number | null | undefined, status: number, body: any, userId?: number): void {
  const batchId = body && typeof body === 'object' && body.batchId != null ? String(body.batchId).slice(0, 200) : null
  if (status >= 200 && status < 300 && batchId && userId) {
    recordProviderJobOwner('createpulse', batchId, userId, usageId ?? null)
  }
  if (!usageId) return
  if (status >= 200 && status < 300 && batchId) {
    noteCreatepulseTicketJob(usageId, batchId)
  } else if (status === 429) {
    // Rate-limit: klien mengulang dengan usage_id yang sama → lepas reservasi
    // saja, jangan refund (kalau refund, klaim ulang ditolak).
    releaseCreatepulseTicket(usageId)
  } else if (ditolakSebelumJob(status, body)) {
    releaseCreatepulseTicket(usageId)
    // Generate ini jelas tidak pernah membuat job — kembalikan saldonya langsung.
    const hasil = autoRefundUsage('createpulse_usage', 'createpulse_balance', usageId)
    if (hasil.refunded) {
      console.warn(`[createpulse-relay] pre-job gagal (HTTP ${status}) — saldo dikembalikan otomatis: ${hasil.amount} unit`)
    }
  }
}

/** URL yang boleh diunduh aksi download: hanya host CreatePulse, hanya HTTPS. */
export function isAllowedCreatepulseDownloadUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw) return false
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false
  if (isPrivateHostname(parsed.hostname)) return false
  const host = parsed.hostname.toLowerCase()
  return host === 'createpulse.online' || host.endsWith('.createpulse.online')
}

/** Kunci API milik pemanggil, kalau ada (sentinel "pakai kunci server" bukan kunci). */
function clientApiKey(req: Request): string {
  const raw = req.headers['x-api-key']
  const value = Array.isArray(raw) ? raw[0] : raw
  if (!value || typeof value !== 'string') return ''
  const key = value.trim()
  return key && key !== SERVER_KEY_SENTINEL ? key : ''
}

router.all('/{*path}', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization, X-Provider-Charge')

  if (req.method === 'OPTIONS') return res.status(200).end()

  authenticateToken(req as AuthRequest, res, next)
}, (req: AuthRequest, res: Response) => {
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Access token required' })
  const action = (req.query.action as string) || req.body?.action || 'generate'
  // CreatePulse ditutup sementara (1 Jan 2027): generate baru ditolak 503
  // untuk admin+member sebelum potong saldo/panggil upstream. Status dan
  // download job lama tetap jalan (khusus admin seperti sebelumnya).
  if (!CREATEPULSE_ENABLED && action === 'generate') {
    return res.status(503).json({ error: 'Provider CreatePulse sedang ditutup sementara.', code: 'CREATEPULSE_DISABLED' })
  }
  // Sementara CreatePulse Muse 2.0 khusus admin — member ditolak semua aksi.
  if (!isAdminUser(userId)) return res.status(403).json({ error: 'CreatePulse Muse 2.0 sementara khusus admin.' })

  ;(async () => {
    try {
      if (action === 'generate' && req.method === 'POST') {
        const { action: _, ...body } = req.body || {}
        const model = typeof body?.model === 'string' ? body.model : ''
        const keyMilikKlien = clientApiKey(req)

        const salahParamAwal = validateCreatepulseSubmitParams(body)
        if (salahParamAwal) return res.status(400).json({ error: salahParamAwal })
        let usageId: number | null = null
        let apiKey: string
        if (keyMilikKlien) {
          // Jalur BYO: kunci milik member — tidak ada uang operator yang dipakai.
          apiKey = keyMilikKlien
        } else {
          apiKey = createpulseServerKey()
          if (!apiKey) {
            return res.status(400).json({ error: 'Kunci CreatePulse milik server belum diatur admin. Tempel API key CreatePulse Anda sendiri, atau hubungi admin.' })
          }
          if (!model) {
            return res.status(400).json({ error: 'model wajib diisi untuk generate kunci server' })
          }
          // Hanya Muse 2.0, durasi 10/20/30 detik, rasio 16:9/9:16 —
          // berlaku juga untuk admin.
          const salahParam = validateCreatepulseSubmitParams(body)
          if (salahParam) return res.status(400).json({ error: salahParam })
          if (!isAdminUser(userId)) {
            const header = req.headers['x-provider-charge']
            const mentah = Array.isArray(header) ? header[0] : header
            const cek = claimCreatepulseTicket(walletUserIdFor(userId), mentah, model || undefined)
            if (!cek.ok) {
              return res.status(402).json({ error: cek.reason || 'Pembayaran generate ini belum terverifikasi.' })
            }
            usageId = cek.usageId ?? null
          }
        }

        const r = await callCreatepulseUpstream({
          action: 'generate',
          url: `${CP_API}/generate`,
          init: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-API-Key': String(apiKey) },
            body: JSON.stringify(body),
          },
          fetchWithTimeout,
        })
        settleCreatepulseTicket(usageId, r.status, r.body, keyMilikKlien ? undefined : userId)
        return res.status(r.status).json(r.body)
      }

      if (action === 'status') {
        const batchId = String(req.query.batchId || req.body?.batchId || '')
        if (!/^[A-Za-z0-9_.-]{1,200}$/.test(batchId)) {
          return res.status(400).json({ error: 'batchId tidak valid' })
        }
        const kunciKlien = clientApiKey(req)
        // Anti-IDOR: status batch kunci server hanya untuk pemiliknya.
        if (!kunciKlien && !canAccessProviderJob('createpulse', batchId, userId, isAdminUser(userId))) {
          return res.status(404).json({ error: pesanJobTidakDitemukan('Batch CreatePulse') })
        }
        const apiKey = kunciKlien || createpulseServerKey()
        if (!apiKey) {
          return res.status(400).json({ error: 'Kunci CreatePulse milik server belum diatur admin. Tempel API key CreatePulse Anda sendiri, atau hubungi admin.' })
        }
        const r = await callCreatepulseUpstream({
          action: 'status',
          url: `${CP_API}/status?batchId=${encodeURIComponent(batchId)}`,
          init: { headers: { 'X-API-Key': String(apiKey) } },
          fetchWithTimeout,
        })
        return res.status(r.status).json(r.body)
      }

      if (action === 'download') {
        const videoUrl = req.query.url || req.body?.url
        if (!videoUrl || typeof videoUrl !== 'string') {
          return res.status(400).json({ error: 'Missing url parameter' })
        }
        const awal = videoUrl.startsWith('http') ? videoUrl : `https://createpulse.online${videoUrl}`
        if (!isAllowedCreatepulseDownloadUrl(awal)) {
          return res.status(400).json({ error: 'URL unduhan tidak diizinkan (hanya createpulse.online)' })
        }

        // Redirect diikuti manual supaya tiap hop divalidasi ulang terhadap
        // allowlist — redirect 302 ke host lain/IP privat harus ditolak.
        let current = awal
        let r: globalThis.Response | null = null
        for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop++) {
          if (!isAllowedCreatepulseDownloadUrl(current)) {
            return res.status(400).json({ error: 'URL unduhan tidak diizinkan (hanya createpulse.online)' })
          }
          const resp = await fetchWithTimeout(current, { redirect: 'manual' })
          if ([301, 302, 303, 307, 308].includes(resp.status)) {
            const location = resp.headers.get('location')
            if (!location) return res.status(502).json({ error: 'Upstream redirect tanpa tujuan' })
            if (hop === MAX_DOWNLOAD_REDIRECTS) return res.status(400).json({ error: 'Terlalu banyak redirect' })
            current = new URL(location, current).toString()
            continue
          }
          r = resp
          break
        }
        if (!r) return res.status(502).json({ error: 'Gagal mengunduh dari upstream' })
        if (!r.ok) return res.status(r.status).json({ error: `Upstream returned ${r.status}` })
        const declared = Number(r.headers.get('content-length') || '0')
        if (Number.isFinite(declared) && declared > MAX_DOWNLOAD_BYTES) {
          return res.status(413).json({ error: 'File terlalu besar' })
        }
        const contentType = r.headers.get('content-type') || 'video/mp4'
        const contentLength = r.headers.get('content-length')
        const headers: Record<string, string> = { 'Content-Type': contentType, 'Access-Control-Allow-Origin': '*', 'Content-Disposition': 'attachment' }
        if (contentLength) headers['Content-Length'] = contentLength
        res.writeHead(200, headers)
        if (r.body) {
          const reader = r.body.getReader()
          let terkirim = 0
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            terkirim += value.byteLength
            if (terkirim > MAX_DOWNLOAD_BYTES) {
              await reader.cancel().catch(() => {})
              return res.destroy()
            }
            res.write(value)
          }
        }
        return res.end()
      }

      return res.status(400).json({ error: 'Unknown action' })
    } catch (err: any) {
      console.error('[createpulse] gagal memproses:', err?.message || err)
      return res.status(502).json({ error: 'Gagal menghubungi CreatePulse' })
    }
  })()
})

export default router
