import { Router, Request, Response } from 'express'
import { Readable } from 'node:stream'
import db from '../db.js'
import { describeFetchError, fetchWithProviderRetry } from '../lib/fetchTimeout.js'
import { decideCredential, settleTicket } from '../lib/providerRelay.js'
import { canAccessProviderJob, pesanJobTidakDitemukan, releaseChargeTicket } from '../lib/providerChargeTicket.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { isAdminUser } from '../lib/providerMasterKey.js'
import { userIdFromToken } from '../lib/appToken.js'
import { alertGenerateBerhasil } from '../lib/alerts.js'
import {
  UNIVERSEAI_MODELS,
  getUniverseAiModeSpec,
  getUniverseAiPrice,
  universeAiComboKey,
  universeAiModeDurations,
} from '../../shared/universeaiSpec.js'
import { pickUniverseAiTaskIds } from '../../shared/universeaiTaskId.js'
import { isUniverseAiComboDisabled } from '../lib/universeaiPriceSync.js'

const router = Router()
const UNIVERSEAI_UPSTREAM = (process.env.UNIVERSEAI_BASE || 'https://api.universeai.id/v1').replace(/\/+$/, '')

// Respons status/balance relay TIDAK BOLEH di-cache browser/proxy: tanpa
// header ini, polling menerima 304 (body kosong) berulang-ulang sesudah
// respons pertama, sehingga job yang sudah selesai tetap terlihat
// "masih memproses" selamanya (kasus nyata 15 Des 2026, task 5586969d).
router.use((_req: Request, res: Response, next: any) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
  res.setHeader('Pragma', 'no-cache')
  res.setHeader('Expires', '0')
  next()
})

// Penanda notifikasi Telegram sekali per task (pola yang sama dengan Muller).
db.exec(`
  CREATE TABLE IF NOT EXISTS generate_notified (
    provider TEXT NOT NULL,
    job_id TEXT NOT NULL,
    user_id INTEGER,
    model TEXT NOT NULL DEFAULT '',
    notified INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (provider, job_id)
  )
`)

const STATUS_SELESAI_UA = new Set(['succeeded', 'completed', 'complete', 'done', 'success', 'finished', 'ready'])

/** Kirim notif Telegram "GENERATE BERHASIL" sekali per task selesai. */
function notifUniverseAiSelesai(taskId: string): void {
  try {
    const owner = db.prepare('SELECT user_id, usage_id FROM universeai_task_owner WHERE task_id = ?').get(taskId) as
      | { user_id: number; usage_id: number | null }
      | undefined
    if (!owner?.user_id) return
    db.prepare("INSERT OR IGNORE INTO generate_notified (provider, job_id, user_id) VALUES ('universeai', ?, ?)").run(taskId, owner.user_id)
    const klaim = db.prepare(
      "UPDATE generate_notified SET notified = 1, user_id = COALESCE(user_id, ?) WHERE provider = 'universeai' AND job_id = ? AND notified = 0",
    ).run(owner.user_id, taskId)
    if (klaim.changes === 0) return
    const usage = owner.usage_id != null
      ? db.prepare('SELECT model, cost FROM universeai_usage WHERE id = ?').get(owner.usage_id) as { model: string; cost: number } | undefined
      : undefined
    const notifRow = db.prepare("SELECT model FROM generate_notified WHERE provider = 'universeai' AND job_id = ?").get(taskId) as { model: string } | undefined
    const harga = Number(usage?.cost) > 0 ? `Rp ${Number(usage!.cost).toLocaleString('id-ID')}` : 'Sesuai saldo/paket'
    alertGenerateBerhasil({
      userId: owner.user_id,
      trxId: owner.usage_id != null ? `AM-${owner.usage_id}` : `AM-${taskId.slice(0, 8).toUpperCase()}`,
      model: usage?.model || notifRow?.model || 'ARKX Studio',
      hargaLabel: harga,
    })
  } catch (e) {
    console.warn('[universeai] notif generate gagal:', (e as Error)?.message || e)
  }
}

const ALLOWED_FIELDS = new Set(['model', 'mode', 'prompt', 'images', 'video', 'audio', 'lyrics', 'instrumental', 'title', 'style', 'duration', 'resolution', 'aspect'])

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

export interface UniverseAiValidated {
  payload: Record<string, unknown>
  comboKey: string
  apiModel: string
}

/**
 * Validasi ketat payload generate terhadap katalog shared/universeaiSpec.ts.
 * Combo (model|mode|durasi|resolusi) harus ada di daftar harga — angka yang
 * sama dipakai wallet saat deduct, relay menolak tiket combo lain.
 */
export function validateUniverseAiPayload(
  raw: unknown,
): { ok: true; value: UniverseAiValidated } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Body generate tidak valid' }
  const body = raw as Record<string, unknown>
  for (const key of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(key)) return { ok: false, error: `Field ${key} tidak didukung` }
  }
  const apiModel = String(body.model || '').trim()
  const spec = UNIVERSEAI_MODELS[apiModel]
  if (!spec) return { ok: false, error: `Model ARKX Studio ${apiModel || '(kosong)'} tidak tersedia` }

  const modeValue = String(body.mode || spec.modes[0]?.value || '').trim()
  const modeSpec = getUniverseAiModeSpec(apiModel, modeValue)
  if (!modeSpec) return { ok: false, error: `Mode ${modeValue} tidak tersedia untuk ${spec.name}` }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (modeSpec.promptRequired && !prompt) return { ok: false, error: 'Prompt wajib diisi' }
  if (prompt.length > spec.promptMax) return { ok: false, error: `Prompt maksimal ${spec.promptMax} karakter` }

  const imagesRaw = body.images == null ? [] : body.images
  if (!Array.isArray(imagesRaw) || imagesRaw.some((v) => !isHttpUrl(v))) {
    return { ok: false, error: 'images harus berupa array link foto https' }
  }
  const images = imagesRaw as string[]
  if (images.length < modeSpec.minImages || images.length > modeSpec.maxImages) {
    return {
      ok: false,
      error: `${spec.name} mode ${modeSpec.label} membutuhkan ${modeSpec.minImages}-${modeSpec.maxImages} foto (diterima ${images.length})`,
    }
  }

  const videoRaw = body.video == null ? '' : String(body.video).trim()
  if (modeSpec.video === 'required' || modeSpec.video === 'optional') {
    if (modeSpec.video === 'required' && !isHttpUrl(videoRaw)) {
      return { ok: false, error: `${spec.name} mode ${modeSpec.label} membutuhkan 1 video referensi (link https)` }
    }
    if (videoRaw && !isHttpUrl(videoRaw)) {
      return { ok: false, error: 'video harus berupa link https' }
    }
  } else if (videoRaw) {
    return { ok: false, error: `${spec.name} mode ${modeSpec.label} tidak menerima video referensi` }
  }

  const audioRaw = body.audio == null ? '' : String(body.audio).trim()
  if (modeSpec.audio === 'required' || modeSpec.audio === 'optional') {
    if (modeSpec.audio === 'required' && !isHttpUrl(audioRaw)) {
      return { ok: false, error: `${spec.name} mode ${modeSpec.label} membutuhkan 1 file audio referensi (link https)` }
    }
    if (audioRaw && !isHttpUrl(audioRaw)) {
      return { ok: false, error: 'audio harus berupa link https' }
    }
  } else if (audioRaw) {
    return { ok: false, error: `${spec.name} mode ${modeSpec.label} tidak menerima audio referensi` }
  }
  const lyrics = body.lyrics == null ? '' : String(body.lyrics)
  if (lyrics) {
    if (!spec.music?.lyrics) return { ok: false, error: `${spec.name} tidak menerima lirik` }
    if (lyrics.length > (spec.music.lyricsMax ?? 5000)) {
      return { ok: false, error: `Lirik maksimal ${spec.music.lyricsMax ?? 5000} karakter` }
    }
  }
  if (body.instrumental != null && typeof body.instrumental !== 'boolean') {
    return { ok: false, error: 'instrumental harus boolean' }
  }
  if (body.instrumental === true && !spec.music?.lyrics) {
    return { ok: false, error: `${spec.name} tidak menerima pilihan instrumental` }
  }
  const title = body.title == null ? '' : String(body.title).trim()
  if (title && !spec.music?.title) return { ok: false, error: `${spec.name} tidak menerima judul` }
  const style = body.style == null ? '' : String(body.style).trim()
  if (style) {
    if (!spec.music?.styleMax) return { ok: false, error: `${spec.name} tidak menerima style` }
    if (style.length > spec.music.styleMax) return { ok: false, error: `Style maksimal ${spec.music.styleMax} karakter` }
  }

  const combos = spec.prices.filter((p) => p.mode === modeValue)
  const modeDurations = universeAiModeDurations(spec, modeSpec)
  const durationWanted = body.duration == null ? '' : String(body.duration).trim()
  if (durationWanted && !modeDurations.includes(durationWanted)) {
    return { ok: false, error: `Durasi ${spec.name} mode ${modeSpec.label} harus salah satu: ${modeDurations.join(', ')}` }
  }
  const duration = durationWanted
    || (combos.some((c) => c.duration === spec.defaults.duration) ? spec.defaults.duration : combos[0]?.duration || spec.defaults.duration)
  const resolutionWanted = body.resolution == null ? '' : String(body.resolution).trim()
  if (resolutionWanted && !spec.resolutions.includes(resolutionWanted)) {
    return { ok: false, error: `Resolusi ${spec.name} harus salah satu: ${spec.resolutions.join(', ')}` }
  }
  const resolution = resolutionWanted
    || (combos.some((c) => c.duration === duration && c.resolution === spec.defaults.resolution)
      ? spec.defaults.resolution
      : combos.find((c) => c.duration === duration)?.resolution || spec.defaults.resolution)
  if (getUniverseAiPrice(apiModel, modeValue, duration, resolution) == null) {
    return { ok: false, error: `Kombinasi ${spec.name} ${modeSpec.label} ${duration} · ${resolution} tidak tersedia` }
  }
  if (isUniverseAiComboDisabled(universeAiComboKey(apiModel, modeValue, duration, resolution))) {
    return { ok: false, error: `${spec.name} sedang maintenance di provider ARKX Studio` }
  }

  const aspectAutoOnly = (spec.aspects.length === 1 && spec.aspects[0] === 'auto') || modeSpec.aspectUsed === false
  const aspectWanted = body.aspect == null ? '' : String(body.aspect).trim()
  if (!aspectAutoOnly && aspectWanted && !spec.aspects.includes(aspectWanted)) {
    return { ok: false, error: `Aspek ${spec.name} harus salah satu: ${spec.aspects.join(', ')}` }
  }
  const aspect = aspectAutoOnly ? 'auto' : (aspectWanted || (spec.aspects.includes(spec.defaults.aspect) ? spec.defaults.aspect : spec.aspects[0]))

  const payload: Record<string, unknown> = { model: apiModel, mode: modeValue }
  if (resolution) payload.resolution = resolution
  if (prompt) payload.prompt = prompt
  if (!aspectAutoOnly && spec.aspects.length > 0) payload.aspect = aspect
  if (images.length) payload.images = images
  if (videoRaw) payload.video = videoRaw
  if (audioRaw) payload.audio = audioRaw
  if (lyrics) payload.lyrics = lyrics
  if (typeof body.instrumental === 'boolean') payload.instrumental = body.instrumental
  if (title) payload.title = title
  if (style) payload.style = style
  // Mode edit per-detik: durasi klien = detik tertagih untuk memilih combo
  // harga; upstream mengabaikannya (menagih 2× sumber) jadi jangan diteruskan.
  if (spec.sendDuration && duration && modeValue !== spec.editMode) payload.duration = duration

  return {
    ok: true,
    value: { payload, comboKey: universeAiComboKey(apiModel, modeValue, duration, resolution), apiModel },
  }
}

function appUserId(req: Request): number | null {
  const header = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(header) ? header[0] : header)
}

function cors(res: Response) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-App-Token, X-Provider-Charge, Idempotency-Key')
}

async function upstreamJson(path: string, secret: string, init: RequestInit, consuming: boolean) {
  const response = await fetchWithProviderRetry(`${UNIVERSEAI_UPSTREAM}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret}`,
      Accept: 'application/json',
      ...(init.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  }, { consuming, label: 'universeai-proxy' })
  const text = await response.text()
  let data: any
  try { data = JSON.parse(text) } catch { data = { error: { code: 'UPSTREAM_ERROR', message: text.slice(0, 300) } } }
  return { response, text, data }
}

function upstreamError(data: any): { code: string; message: string } {
  const err = data?.error && typeof data.error === 'object' ? data.error : null
  return {
    code: String(err?.code || data?.code || 'UPSTREAM_ERROR'),
    message: String(err?.message || (typeof data?.error === 'string' ? data.error : '') || data?.message || 'ARKX Studio menolak request'),
  }
}

function sanitizeServerError(status: number, data: any, consuming: boolean) {
  const { code, message } = upstreamError(data)
  if (status === 402 || code === 'INSUFFICIENT_BALANCE') {
    return {
      status: 'error', success: false, code: 'INSUFFICIENT_BALANCE',
      error: 'Saldo ARKX Studio milik server tidak cukup — hubungi admin.' +
        (consuming ? ' Saldo yang terpotong dikembalikan otomatis.' : ''),
    }
  }
  if (status !== 401 && status !== 403) return { status: 'error', success: false, code, error: message }
  return {
    status: 'error',
    success: false,
    code: code || (status === 401 ? 'INVALID_KEY' : 'ACCESS_SUSPENDED'),
    error: 'Akses ARKX Studio milik server ditolak penyedia (bukan kredensial Anda).' +
      (consuming ? ' Saldo yang terpotong dikembalikan otomatis — hubungi admin.' : ' Coba lagi nanti; bila berulang, hubungi admin.'),
  }
}

router.options('/{*path}', (_req, res) => { cors(res); return res.status(200).end() })

router.get('/balance', async (req: Request, res: Response) => {
  cors(res)
  const keputusan = decideCredential('universeai', req, false, false)
  if (keputusan.kind === 'reject') return res.status(keputusan.status).json({ status: 'error', success: false, code: keputusan.code, error: keputusan.error })
  if (keputusan.kind !== 'server') return res.status(500).json({ status: 'error', success: false, error: 'Kredensial ARKX Studio server tidak tersedia' })
  try {
    const { response, data } = await upstreamJson('/balance', keputusan.secret, { method: 'GET' }, false)
    if (!response.ok || data?.error) {
      return res.status(response.status).json(sanitizeServerError(response.status, data, false))
    }
    const saldo = Number(data?.data?.balance_rupiah)
    // Saldo persis operator tidak dikirim ke member; UI hanya perlu tahu
    // provider aktif dan masih ada saldo (pola ARKX Drghi).
    return res.json({
      success: true,
      credits_available: Number.isFinite(saldo) ? saldo > 0 : undefined,
      max_concurrent: Number(data?.data?.max_concurrent) || undefined,
      account_status: 'active',
    })
  } catch (err: any) {
    console.error('[universeai-proxy] balance error:', describeFetchError(err))
    return res.status(502).json({ status: 'error', success: false, error: describeFetchError(err) })
  }
})

router.post('/generate', async (req: Request, res: Response) => {
  cors(res)
  const valid = validateUniverseAiPayload(req.body)
  if (valid.ok === false) return res.status(400).json({ status: 'error', success: false, code: 'VALIDATION_ERROR', error: valid.error })
  const keputusan = decideCredential('universeai', req, false, true, valid.value.comboKey)
  if (keputusan.kind === 'reject') return res.status(keputusan.status).json({ status: 'error', success: false, code: keputusan.code, error: keputusan.error })
  if (keputusan.kind !== 'server') return res.status(500).json({ status: 'error', success: false, error: 'Kredensial ARKX Studio server tidak tersedia' })
  const userId = appUserId(req)
  // Tiket hanya sah untuk combo yang benar-benar dibayar saat deduct.
  if (keputusan.usageId != null && userId) {
    const usage = db.prepare('SELECT model FROM universeai_usage WHERE id = ? AND user_id = ?')
      .get(keputusan.usageId, walletUserIdFor(userId)) as { model: string } | undefined
    if (!usage || String(usage.model) !== valid.value.comboKey) {
      releaseChargeTicket('universeai', keputusan.usageId)
      return res.status(402).json({
        status: 'error', success: false, code: 'CHARGE_MODEL_MISMATCH',
        error: 'Tiket pembayaran tidak sesuai model yang dipilih — muat ulang aplikasi lalu coba lagi.',
      })
    }
  }
  try {
    const idempotencyRaw = String(req.headers['idempotency-key'] || '').trim()
    const idempotencyKey = /^[A-Za-z0-9_-]{1,64}$/.test(idempotencyRaw)
      ? idempotencyRaw
      : `arkx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    const { response, text, data } = await upstreamJson('/generate', keputusan.secret, {
      method: 'POST',
      body: JSON.stringify(valid.value.payload),
      headers: { 'Idempotency-Key': idempotencyKey },
    }, true)
    settleTicket('universeai', keputusan.usageId, response.status, text)
    // `task_id` (id tugas untuk polling) DIDAHULUKAN atas `id` generik di
    // level mana pun: upstream bisa mengirim keduanya, dan memakai `id`
    // pesanan membuat GET /tasks/<id> dijawab 400 selamanya. Semua kandidat
    // disimpan sebagai kepemilikan supaya klien boleh mencoba id alternatif.
    const taskIds = pickUniverseAiTaskIds(data)
    const taskId = taskIds[0]
    if (response.ok && taskId) {
      if (userId) {
        const ins = db.prepare('INSERT OR REPLACE INTO universeai_task_owner (task_id, user_id, usage_id) VALUES (?, ?, ?)')
        for (const id of taskIds) ins.run(id, userId, keputusan.usageId)
        try {
          const insNotif = db.prepare(
            `INSERT INTO generate_notified (provider, job_id, user_id, model) VALUES ('universeai', ?, ?, ?)
             ON CONFLICT(provider, job_id) DO UPDATE SET model = CASE WHEN generate_notified.model = '' THEN excluded.model ELSE generate_notified.model END`,
          )
          for (const id of taskIds) insNotif.run(id, userId, String(valid.value.apiModel || '').slice(0, 120))
        } catch { /* pencatatan notif opsional */ }
      }
      return res.status(response.status).json({
        success: true,
        task_id: String(taskId),
        alt_task_ids: taskIds.slice(1),
        model: valid.value.apiModel,
        cost_rupiah: typeof data?.data?.cost_rupiah === 'number' ? data.data.cost_rupiah : undefined,
      })
    }
    console.warn('[universeai-proxy] submit ditolak:', JSON.stringify({
      http: response.status,
      code: upstreamError(data).code,
      error: upstreamError(data).message.slice(0, 300),
    }))
    return res.status(response.status).json(sanitizeServerError(response.status, data, true))
  } catch (err: any) {
    console.error('[universeai-proxy] generate error:', describeFetchError(err))
    return res.status(502).json({ status: 'error', success: false, error: describeFetchError(err) })
  }
})

function cekKepemilikan(req: Request, res: Response, taskId: string): boolean {
  const userId = appUserId(req)
  // Kepemilikan dari semua bukti server (owner UniverseAI, tiket charge,
  // notif generate) + wallet induk akun add-on; job lama tanpa bukti
  // ditolak jelas dan hanya bisa diklaim manual oleh admin.
  if (!canAccessProviderJob('universeai', taskId, userId, !!userId && isAdminUser(userId))) {
    res.status(404).json({ status: 'error', success: false, code: 'TASK_NOT_FOUND', error: pesanJobTidakDitemukan('Task ARKX Studio') })
    return false
  }
  return true
}

router.get('/status/:taskId', async (req: Request, res: Response) => {
  cors(res)
  const taskId = String(req.params.taskId || '').trim()
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(taskId)) {
    return res.status(400).json({ status: 'error', success: false, code: 'VALIDATION_ERROR', error: 'task_id tidak valid' })
  }
  const keputusan = decideCredential('universeai', req, false, false)
  if (keputusan.kind === 'reject') return res.status(keputusan.status).json({ status: 'error', success: false, code: keputusan.code, error: keputusan.error })
  if (keputusan.kind !== 'server') return res.status(500).json({ status: 'error', success: false, error: 'Kredensial ARKX Studio server tidak tersedia' })
  if (!cekKepemilikan(req, res, taskId)) return
  try {
    const { response, data } = await upstreamJson(`/tasks/${encodeURIComponent(taskId)}`, keputusan.secret, { method: 'GET' }, false)
    if (!response.ok || data?.error) {
      return res.status(response.status).json(sanitizeServerError(response.status, data, false))
    }
    const t = data?.data || data || {}
    const statusMentah = String(t.status || 'processing')
    // Notif "berhasil" hanya bila URL hasil benar-benar ada — output yang
    // sudah kedaluwarsa tanpa URL bukan keberhasilan yang bisa dipakai
    // ulang. Paritas dengan parseUniverseAiTask di klien.
    const statusLower = statusMentah.toLowerCase()
    const adaOutput = typeof t.output_url === 'string' && !!t.output_url
    const terlihatSelesai = adaOutput && (
      STATUS_SELESAI_UA.has(statusLower)
      || !['failed', 'error', 'cancelled', 'canceled', 'processing', 'queued', 'pending', 'running'].includes(statusLower)
    )
    if (terlihatSelesai) {
      notifUniverseAiSelesai(taskId)
    }
    return res.json({
      success: true,
      status: statusMentah,
      output_url: t.output_url ?? null,
      error: t.error ?? null,
      error_code: t.error_code ?? null,
      model: t.model ?? undefined,
      cost_rupiah: typeof t.cost_rupiah === 'number' ? t.cost_rupiah : undefined,
      expires_at: t.expires_at ?? null,
      output_expired: t.output_expired === true,
    })
  } catch (err: any) {
    console.error('[universeai-proxy] status error:', describeFetchError(err))
    return res.status(502).json({ status: 'error', success: false, error: describeFetchError(err) })
  }
})

router.get('/output/:taskId', async (req: Request, res: Response) => {
  cors(res)
  const taskId = String(req.params.taskId || '').trim()
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(taskId)) {
    return res.status(400).json({ status: 'error', success: false, code: 'VALIDATION_ERROR', error: 'task_id tidak valid' })
  }
  const keputusan = decideCredential('universeai', req, false, false)
  if (keputusan.kind === 'reject') return res.status(keputusan.status).json({ status: 'error', success: false, code: keputusan.code, error: keputusan.error })
  if (keputusan.kind !== 'server') return res.status(500).json({ status: 'error', success: false, error: 'Kredensial ARKX Studio server tidak tersedia' })
  if (!cekKepemilikan(req, res, taskId)) return
  try {
    const response = await fetchWithProviderRetry(`${UNIVERSEAI_UPSTREAM}/tasks/${encodeURIComponent(taskId)}/output`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${keputusan.secret}` },
    }, { consuming: false, label: 'universeai-proxy' })
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '')
      let data: any = null
      try { data = JSON.parse(text) } catch { data = null }
      return res.status(response.status).json(sanitizeServerError(response.status, data, false))
    }
    res.setHeader('Content-Type', response.headers.get('content-type') || 'application/octet-stream')
    const len = response.headers.get('content-length')
    if (len) res.setHeader('Content-Length', len)
    Readable.fromWeb(response.body as any).pipe(res)
  } catch (err: any) {
    console.error('[universeai-proxy] output error:', describeFetchError(err))
    if (!res.headersSent) return res.status(502).json({ status: 'error', success: false, error: describeFetchError(err) })
  }
})

export default router
