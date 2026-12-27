// Router multi-session Nexabot: memilih session sehat dengan slot terbesar,
// round-robin saat kapasitas sama, lalu men-submit lewat adapter yang cocok.
// Job yang sudah disubmit tidak pernah dipindah session di sini.
import crypto from 'node:crypto'
import db from '../db.js'
import { getSession, listSessions, setHealth, type SessionView } from './nexabotSessionManager.js'
import { recordSessionUsage } from './nexabotUpstreamUsage.js'
import { DISK_FILE_BASE, storeMedia } from './mediaStorage.js'
import { sniffMediaType } from './uploadGuards.js'
import { claimNext, getJob, markState, type GlobalJob } from './nexabotGlobalQueue.js'
import { walletUserIdFor } from './effectiveWallet.js'
import { acquireSessionLock, activeLockCount, releaseSessionLock } from './nexabotSessionLock.js'
import { browserAdapter } from './nexabotBrowserAdapter.js'
import { apiAdapter } from './nexabotApiAdapter.js'
import {
  NEXABOT_ADAPTER_TIMEOUTS,
  NexabotAdapterError,
  authKindForEndpoint,
  credentialMayServe,
} from '../../shared/nexabotEndpointAuth.js'
import {
  acquireNexabotSubmitSlot,
  markNexabotJobRunning,
  markNexabotLaneCooldown,
  nexabotLaneBusy,
  nexabotSubmitLaneKey,
} from '../../shared/nexabotProxy.js'
import { consumeChargeTicket, nexabotExpectedModels, releaseChargeTicket, reserveChargeForJob } from './nexabotChargeTicket.js'
import { recordProviderJobOwner } from './providerChargeTicket.js'
import { isAdminUser } from './nexabotChargeTicket.js'
import { potongSaldoNexabotServer, refundChargeForJob } from '../routes/nexabotWallet.js'
import { isOmniR2vPayload, normalizeOmniR2vPayload } from '../../shared/nexabotOmniR2v.js'

/** Pointer Round Robin: nomor pool (1..4) yang terakhir mendapat job. */
const POOL_SETTING = 'last_assigned_pool'

/**
 * Endpoint upstream untuk sebuah model, sesuai jenis auth session.
 * Gambar: jalur web `/api/v1/generate` (cookie) atau API resmi
 * `/api/v1/image` (API key). Veo hanya jalur web. Video Omni lewat
 * `/api/v1/generate` (cookie) atau `/api/v1/api` (API key).
 */
export function endpointForModel(model: string, authType: string, payload?: unknown): string {
  const m = String(model || '')
  const isApiKey = authType === 'api_key'
  if (/^(nano_banana|gpt_image|mai_image)/i.test(m)) {
    if (isApiKey) return '/api/v1/image'
    const p = payload as any
    const hasRefs = !!(p && ((Array.isArray(p.refs) && p.refs.length) || (Array.isArray(p.images) && p.images.length) || p.media))
    // Generator web selalu Nano Banana Pro 2.1. Hanya edit Nano yang boleh
    // ke sana; GPT Image/MAI (termasuk GPT Image 2.5) harus tetap modelnya
    // sendiri lewat job mode=img + referensi.
    if (hasRefs && /^nano_banana/i.test(m)) return '/api/generators/image'
    return '/api/v1/generate'
  }
  if (/^veo/i.test(m)) return '/api/v1/veo'
  return isApiKey ? '/api/v1/api' : '/api/v1/generate'
}

const IMAGE_SIZES = new Set(['landscape_4_3', 'landscape_16_9', 'square_hd', 'square', 'portrait_4_3', 'portrait_16_9', 'auto'])

/**
 * Normalisasi payload gambar orchestrator ke kontrak endpoint tujuan.
 *
 * Payload dari halaman member memakai nama internal (`refs`, `aspect`,
 * `image_size`, `use_unlimited`) untuk semua jalur. Tanpa normalisasi ini:
 * - session API key mengirim `refs` ke /api/v1/image (upstream membaca
 *   `images`) sehingga gambar upload diabaikan dan hasilnya text-to-image;
 * - session cookie GPT Image 2.5 jatuh ke generator web Nano.
 * Fungsi ini memastikan referensi benar-benar ikut sebagai input edit dan
 * model GPT/MAI tidak diganti diam-diam.
 */
export function payloadForNexabotEndpoint(model: string, payload: unknown, endpoint: string): Record<string, unknown> {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, any>
  if (isOmniR2vPayload(p)) {
    const normal = normalizeOmniR2vPayload(p)
    if ('error' in normal) throw new Error(normal.error)
    return normal.payload
  }
  if (!/^(nano_banana|gpt_image|mai_image)/i.test(model)) return { ...p }
  const rawRefs = Array.isArray(p.refs) ? p.refs
    : Array.isArray(p.images) ? p.images
      : Array.isArray(p.reference_images) ? p.reference_images
        : Array.isArray(p.media) ? p.media : []
  const refs = rawRefs.filter((r: unknown) => typeof r === 'string' && r).slice(0, 10)
  const prompt = typeof p.prompt === 'string' ? p.prompt : ''
  const isNano = /^nano_banana/i.test(model)

  if (endpoint === '/api/v1/image') {
    // Edit Nano dipetakan ke Pro 2.1; GPT/MAI dipertahankan apa adanya.
    const modelEfektif = isNano && refs.length ? 'nano_banana_pro_2_1' : model
    const body: Record<string, unknown> = { prompt, model: modelEfektif }
    if (isNano) {
      body.aspect = typeof p.aspect === 'string' && p.aspect ? p.aspect : 'auto'
      if (!refs.length && ['nano_banana_2', 'nano_banana_pro'].includes(model) && typeof p.resolution === 'string' && p.resolution) {
        body.resolution = p.resolution
      }
    } else {
      body.image_size = typeof p.image_size === 'string' && IMAGE_SIZES.has(p.image_size) ? p.image_size : 'landscape_4_3'
    }
    if (refs.length) {
      body.images = refs
      body.refs = refs
      body.reference_images = refs
      body.references = refs
    }
    return body
  }

  if (endpoint === '/api/generators/image') {
    return {
      engine: 'flow',
      prompt,
      refs,
      references: refs,
      images: refs,
      reference_images: refs,
      aspect: typeof p.aspect === 'string' && p.aspect ? p.aspect : 'auto',
      use_unlimited: true,
    }
  }

  if (endpoint === '/api/v1/generate') {
    const aspectText = typeof p.aspect === 'string' ? p.aspect : ''
    const sizeText = typeof p.image_size === 'string' ? p.image_size : ''
    const aspect = typeof p.aspect === 'number' ? p.aspect
      : /^(1:1|4:5|5:4|square|square_hd)$/.test(aspectText || sizeText) ? 1
        : /^(9:16|3:4|2:3|1:4|1:8|portrait_4_3|portrait_16_9)$/.test(aspectText || sizeText) ? 5 : 2
    const body: Record<string, unknown> = { mode: 'img', prompt, model, aspect }
    if (refs.length) {
      body.media = refs
      body.images = refs
      body.refs = refs
      body.reference_images = refs
      body.references = refs
    }
    return body
  }

  return { ...p }
}

function readPoolPointer(): number {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(POOL_SETTING) as { value: string } | undefined
  const n = Number(row?.value)
  return Number.isInteger(n) && n >= 1 && n <= 4 ? n : 0
}

function advancePoolPointer(poolNumber: number): void {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(POOL_SETTING, String(poolNumber))
}

function availableSlots(session: SessionView, now = Date.now()): number {
  return Math.max(0, session.verifiedConcurrencyLimit - activeLockCount(session.id, now))
}

/**
 * Kunci lane yang SAMA dengan relay lama (shared/nexabotProxy). Dengan ini
 * orchestrator dan relay tidak pernah memakai satu akun upstream bersamaan.
 */
export function laneKeyForCredential(authType: string, secret: string, apiKey?: string): string | null {
  const kind = authType === 'api_key' ? 'api-key' : 'cookie'
  const value = kind === 'api-key' ? (apiKey || secret) : secret
  if (!value) return null
  return nexabotSubmitLaneKey({ kind, source: 'master', secret: value })
}

function laneKeyForSession(session: SessionView): string | null {
  const stored = getSession(session.id)
  if (!stored) return null
  return laneKeyForCredential(session.authenticationType, stored.secret, stored.apiKey)
}

/**
 * Session IDLE dalam urutan rotasi ketat 1→2→3→4→1, dimulai dari pool
 * setelah `last_assigned_pool`. Pool yang penuh, dijeda, atau tidak sehat
 * dilewati; pool lain tetap jalan.
 */
export function candidateSessions(model: string, now = Date.now(), payload?: unknown): SessionView[] {
  const semua = listSessions()
  const byId = new Map(semua.map((s) => [s.id, s]))
  const order = semua.map((s) => s.id)
  const pointer = readPoolPointer()
  const hasil: SessionView[] = []
  for (let step = 0; step < order.length; step++) {
    // pointer 0 = belum pernah assign → mulai pool 1.
    const idx = (pointer % order.length + step) % order.length
    const session = byId.get(order[idx])
    if (!session) continue
    if (!session.enabled || session.paused) continue
    if (!['VALID', 'DEGRADED'].includes(session.healthStatus)) continue
    // Endpoint yang menolak cookie tidak boleh dilayani session cookie, dst.
    const kind = session.authenticationType === 'api_key' ? 'api_key' : 'cookie'
    // Edit GPT/MAI ber-referensi hanya boleh session API key (/api/v1/image).
    // Session cookie jatuh ke job mode=img yang mengabaikan referensi.
    const p = payload as any
    const hasRefs = !!(p && ((Array.isArray(p.refs) && p.refs.length) || (Array.isArray(p.images) && p.images.length) || p.media))
    if (hasRefs && /^(gpt_image|mai_image)/i.test(model) && kind !== 'api_key') continue
    if (!credentialMayServe(kind, endpointForModel(model, session.authenticationType, payload))) continue
    if (availableSlots(session, now) <= 0) continue
    // Relay lama mungkin sedang memakai akun ini (lock in-process yang sama).
    const laneKey = laneKeyForSession(session)
    if (laneKey && nexabotLaneBusy(laneKey, now).busy) continue
    hasil.push(session)
  }
  return hasil
}

/**
 * Endpoint gambar (mis. /api/generators/image) menjawab URL hasil langsung,
 * bukan job id. Unduh lalu simpan permanen supaya URL sementara upstream tidak
 * hilang; tidak ada polling untuk kasus ini.
 */
async function persistSynchronousResult(resultUrl: string): Promise<string> {
  const response = await fetch(resultUrl, { signal: AbortSignal.timeout(NEXABOT_ADAPTER_TIMEOUTS.download) })
  if (!response.ok) {
    throw new NexabotAdapterError(`Unduh hasil HTTP ${response.status}`, { status: response.status })
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  if (!buffer.length) throw new NexabotAdapterError('Hasil sinkron kosong', { status: 502 })
  // Magic bytes menentukan tipe simpan; Content-Type upstream tidak dipercaya.
  const sniffed = sniffMediaType(buffer)
  if (!sniffed) throw new NexabotAdapterError('Hasil sinkron bukan media yang dikenal', { status: 502 })
  const stored = await storeMedia(buffer, { ext: sniffed.ext, mimeType: sniffed.mimeType })
  const base = (process.env.APP_URL || 'http://localhost:6000').replace(/\/+$/, '')
  return stored.cdnUrl || `${base}${DISK_FILE_BASE}/${stored.key}`
}

function safeErrorMessage(error: unknown): string {
  const err = error as NexabotAdapterError
  if (err?.name === 'NexabotAdapterError') {
    return `session error: HTTP ${err.status || 'koneksi'}${err.retryAfterSeconds ? ` (retry ${err.retryAfterSeconds}s)` : ''}`
  }
  // Error lokal (DB/bug): sertakan nama + pesan singkat yang sudah disaring
  // supaya bisa ditelusuri dari DB, tanpa membocorkan kredensial/prompt.
  const e = error as { name?: string; code?: string; message?: string }
  const message = String(e?.message || '').replace(/[A-Za-z0-9+/=_-]{30,}/g, '[redacted]').slice(0, 120)
  const label = e?.code ? `${e.name || 'Error'} ${e.code}` : (e?.name || 'Error')
  return `session error: ${label}${message ? `: ${message}` : ''}`
}

/**
 * Ambil satu job QUEUED dan coba kirim ke session yang tersedia.
 * true = job berhasil disubmit dan kini PROCESSING.
 */
export async function routeNextJob(): Promise<boolean> {
  const job: GlobalJob | null = claimNext()
  if (!job) return false

  const candidates = candidateSessions(job.model, Date.now(), job.payload)
  if (!candidates.length) {
    markState(job.id, 'QUEUED', { startedAt: null, errorMessage: 'semua session sibuk/tidak tersedia' })
    return false
  }

  for (const session of candidates) {
    const token = crypto.randomUUID()
    // Lease harus menutupi seluruh submit (timeout 180s) supaya session tidak
    // dicuri job lain saat request masih berjalan.
    if (!acquireSessionLock(session.id, token, job.id, NEXABOT_ADAPTER_TIMEOUTS.submit + 60_000)) continue

    // Serialisasi request submit di lane yang sama dengan relay lama. Diambil
    // SEBELUM reservasi saldo supaya `continue` tidak meninggalkan tiket yatim.
    const laneKey = laneKeyForSession(session)
    const slot = laneKey ? await acquireNexabotSubmitSlot(laneKey) : null
    if (laneKey && !slot) {
      releaseSessionLock(session.id, token)
      continue
    }

    // Saldo direservasi SAAT DISPATCH, bukan saat enqueue: job yang menunggu
    // di antrean tidak menahan uang member.
    let usageId = 0
    let charged = 0
    let providerJobId = ''
    const adapter = session.authenticationType === 'cookie' ? browserAdapter : apiAdapter
    try {
      // Bisa berubah selama menunggu slot: relay sempat mengambil akun ini.
      if (laneKey && nexabotLaneBusy(laneKey).busy) {
        releaseSessionLock(session.id, token)
        continue
      }

      markState(job.id, 'ASSIGNED', { sessionId: session.id })
      if (!isAdminUser(job.userId)) {
        if (job.chargeUsageId) {
          // Halaman member sudah memotong saldo; jangan potong lagi. Cukup
          // reservasi tiket itu (TTL 2 menit diperpanjang saat dipakai).
          // usageId diisi dulu supaya kegagalan reservasi tetap me-refund.
          usageId = job.chargeUsageId
          const reserved = reserveChargeForJob(walletUserIdFor(job.userId), job.chargeUsageId, job.id, nexabotExpectedModels(job.model, job.payload))
          if (!reserved.ok) throw new Error(reserved.error || 'reservasi saldo gagal')
          charged = getJob(job.id)?.creditsReserved ?? 0
        } else {
          const potong = potongSaldoNexabotServer(job.userId, job.model, `orchestrator-${job.id}`)
          if (potong.ok === false) {
            releaseSessionLock(session.id, token)
            markState(job.id, 'FAILED', { errorMessage: potong.error })
            return false
          }
          usageId = potong.hasil.usageId
          charged = potong.hasil.deducted
          const reserved = reserveChargeForJob(walletUserIdFor(job.userId), usageId, job.id, nexabotExpectedModels(job.model, job.payload))
          if (!reserved.ok) throw new Error(reserved.error || 'reservasi saldo gagal')
          markState(job.id, 'ASSIGNED', { chargeUsageId: usageId })
        }
      }

      markState(job.id, 'SUBMITTING')
      const endpoint = endpointForModel(job.model, session.authenticationType, job.payload)
      const payloadUpstream = payloadForNexabotEndpoint(job.model, job.payload ?? {}, endpoint)
      const result = await adapter.submit({
        sessionId: session.id,
        model: typeof payloadUpstream.model === 'string' && payloadUpstream.model ? payloadUpstream.model : job.model,
        payload: payloadUpstream,
        chargeToken: usageId ? `usage-${usageId}` : `job-${job.id}`,
        endpoint,
      })
      if (result.resultUrl) {
        // Hasil sinkron (gambar): simpan sekarang, tidak ada job untuk dipoll.
        const storedUrl = await persistSynchronousResult(result.resultUrl)
        if (usageId) consumeChargeTicket(usageId, `sync-${job.id}`)
        markState(job.id, 'COMPLETED', { resultUrl: storedUrl, creditsCharged: charged })
        releaseSessionLock(session.id, token)
        return true
      }
      providerJobId = result.providerJobId || ''
      if (!providerJobId) throw new NexabotAdapterError('Upstream tidak mengembalikan job id', { status: 502 })
      // Lane kini resmi dipegang job ini sampai terminal — relay lama ikut
      // melihatnya dan tidak akan memakai akun yang sama.
      if (laneKey) markNexabotJobRunning(laneKey, providerJobId)
      if (usageId) consumeChargeTicket(usageId, providerJobId)
      recordProviderJobOwner('nexabot', providerJobId, job.userId, usageId || null)
      // Laporan biaya upstream: session_id + sidik jari, bukan kredensial.
      const stored = getSession(session.id)
      if (stored) {
        const kind = authKindForEndpoint(endpoint) === 'api_key' ? 'api-key' : 'cookie'
        recordSessionUsage({
          userId: job.userId,
          sessionId: session.id,
          credentialKind: kind,
          secret: kind === 'api-key' ? (stored.apiKey || stored.secret) : stored.secret,
          statusCode: 200,
        })
      }
      markState(job.id, 'PROCESSING', { providerJobId, creditsCharged: charged })
      const poolNumber = listSessions().map((s) => s.id).indexOf(session.id) + 1
      if (poolNumber > 0) advancePoolPointer(poolNumber)
      return true
    } catch (error) {
      const err = error as NexabotAdapterError
      releaseSessionLock(session.id, token)
      if (providerJobId) {
        // Submit sebenarnya berhasil; jangan pernah submit ulang.
        markState(job.id, 'PROCESSING', { providerJobId })
        return false
      }
      if (err?.status === 401 || err?.status === 403) {
        // Kredensial session ini tidak sah: hentikan session, coba yang lain.
        // Upstream menolak → saldo aman untuk dikembalikan.
        setHealth(session.id, 'UNHEALTHY', 'AUTH_FAILURE')
        if (usageId) releaseChargeTicket(usageId)
        continue
      }
      if (err?.status === 429) {
        // Rate limit akun ini: pasang cooldown lane bersama (candidateSessions
        // dan relay lama sama-sama melewatinya) dan majukan pointer rotasi,
        // supaya job berikutnya mulai dari akun sehat berikutnya, bukan
        // menembak akun yang baru kena 429 lagi. Tiket hanya dilepas
        // reservasinya — tidak direfund selama job bisa dicoba session lain.
        if (laneKey) markNexabotLaneCooldown(laneKey, (err.retryAfterSeconds || 20) * 1000)
        const poolNumber = listSessions().map((s) => s.id).indexOf(session.id) + 1
        if (poolNumber > 0) advancePoolPointer(poolNumber)
        if (usageId) releaseChargeTicket(usageId)
        continue
      }
      if (err?.status === 402) {
        // Akun ini kehabisan kredit: hentikan session sampai admin top up /
        // reauth, refund member, dan biarkan pool lain mencoba. Job tetap di
        // antrean bila semua pool bermasalah.
        setHealth(session.id, 'UNHEALTHY', 'NO_CREDIT')
        if (usageId) releaseChargeTicket(usageId)
        continue
      }
      if (err && [400, 404, 422].includes(err.status)) {
        // Penolakan jelas sebelum job dibuat.
        if (usageId) refundChargeForJob(usageId)
        markState(job.id, 'FAILED', { errorMessage: safeErrorMessage(error) })
        return false
      }
      if (!err || err.name !== 'NexabotAdapterError') {
        // Error lokal (bug/DB): submit tidak pernah berjalan → refund aman.
        if (usageId) refundChargeForJob(usageId)
        markState(job.id, 'FAILED', { errorMessage: safeErrorMessage(error) })
        return false
      }
      if (err.status === 0) {
        // Koneksi putus/timeout saat submit: request bisa saja sudah diterima
        // upstream. Jangan refund diam-diam; biarkan tiket untuk rekonsiliasi.
        markState(job.id, 'FAILED', { errorMessage: 'Koneksi ke upstream hilang saat submit — status belum pasti, periksa sebelum refund' })
        return false
      }
      // Timeout/5xx ambigu: request bisa saja sudah diterima upstream. Jangan
      // pernah submit ulang otomatis tanpa provider_job_id; tiket dibiarkan
      // untuk rekonsiliasi admin, bukan direfund diam-diam.
      markState(job.id, 'FAILED', { errorMessage: safeErrorMessage(error) })
      return false
    } finally {
      slot?.release()
    }
  }

  markState(job.id, 'QUEUED', {
    startedAt: null,
    sessionId: null,
    errorMessage: 'semua session sibuk/tidak tersedia',
  })
  return false
}
