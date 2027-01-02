// Router multi-session Nexabot: memilih session sehat yang layak
// (kredit tidak habis), akun paling dekat kedaluwarsa dulu, round-robin
// sebagai penentu seri, lalu men-submit lewat adapter yang cocok.
// Job yang sudah disubmit tidak pernah dipindah session di sini.
import crypto from 'node:crypto'
import db from '../db.js'
import { getSession, listSessions, markSessionSuccess, setHealth, type SessionView } from './nexabotSessionManager.js'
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
  isNexabotUpstreamBusyText,
  markNexabotJobRunning,
  markNexabotLaneCooldown,
  nexabotSubmitLaneKey,
} from '../../shared/nexabotProxy.js'
import {
  cooldownLane,
  holdLaneUnknown,
  laneBusyDb,
  laneLeaseMsForAction,
  markLaneRunning,
  releaseLane,
  startLaneHeartbeat,
  tryClaimLane,
  type LaneClaim,
} from './nexabotLaneClaim.js'
import { consumeChargeTicket, nexabotExpectedModels, releaseChargeTicket, reserveChargeForJob } from './nexabotChargeTicket.js'
import { recordProviderJobOwner } from './providerChargeTicket.js'
import { isAdminUser } from './nexabotChargeTicket.js'
import { potongSaldoNexabotServer, refundChargeForJob } from '../routes/nexabotWallet.js'
import { isOmniR2vPayload, normalizeOmniR2vPayload } from '../../shared/nexabotOmniR2v.js'
import { isNexabotStockEmptyText } from './nexabotStock.js'

/** Pointer Round Robin: nomor pool (1..4) yang terakhir mendapat job. */
const POOL_SETTING = 'last_assigned_pool'

/**
 * Payload estafet Omni Flash 1.2 (`model: 'omni_flash'`): khusus antrean
 * server. Payload ini hanya boleh dilayani sesi cookie ke /api/v1/generate;
 * sesi API key tidak pernah mencobanya (marker dibuang sebelum submit).
 */
export function isOmniFlashEstafetPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const model = (payload as Record<string, unknown>).model
  return typeof model === 'string' && model.trim().toLowerCase() === 'omni_flash'
}

/**
 * Endpoint upstream untuk sebuah model, sesuai jenis auth session.
 * Gambar: jalur web `/api/v1/generate` (cookie) atau API resmi
 * `/api/v1/image` (API key). Veo hanya jalur web. Video Omni lewat
 * `/api/v1/generate` (cookie) atau `/api/v1/api` (API key).
 */
export function endpointForModel(model: string, authType: string, payload?: unknown): string {
  const m = String(model || '')
  const isApiKey = authType === 'api_key'
  // Estafet Omni Flash 1.2 selalu jalur web cookie, apa pun sesi yang
  // kebetulan diperiksa — sesi API key disaring di sessionSkipReasons.
  if (isOmniFlashEstafetPayload(payload)) return '/api/v1/generate'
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
  if (isOmniFlashEstafetPayload(p)) {
    // Whitelist upstream Omni Flash 1.2: tanpa field `model` (default
    // upstream), tanpa field internal UI. Rasio diterima sebagai angka
    // (payload tersimpan) atau aspect_ratio string (payload mentah).
    const body: Record<string, unknown> = {}
    if (typeof p.mode === 'string' && p.mode) body.mode = p.mode
    if (typeof p.prompt === 'string') body.prompt = p.prompt
    if (Array.isArray(p.media) && p.media.length) body.media = p.media
    if (p.ratio != null) body.ratio = p.ratio
    else if (p.aspect_ratio === '16:9') body.ratio = 1
    else if (p.aspect_ratio === '9:16') body.ratio = 2
    if (p.resolution != null) {
      const resolution = Number(String(p.resolution).replace(/p$/i, ''))
      if (Number.isFinite(resolution)) body.resolution = resolution
    }
    if (p.duration != null && p.mode !== 'r2v') {
      const duration = Number(p.duration)
      if (Number.isFinite(duration)) body.duration = duration
    }
    return body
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
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 0 // 20 = maks pool, bukan jumlah lane
}

function advancePoolPointer(poolNumber: number): void {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(POOL_SETTING, String(poolNumber))
}

/**
 * Unlimited terbaca aktif DAN masa berlakunya belum lewat. Flag lama
 * dari probe sebelum paket kedaluwarsa tidak boleh membebaskan akun
 * kredit 0 selamanya.
 */
export function unlimitedMasihAktif(session: SessionView, now = Date.now()): boolean {
  return session.unlimitedActive === true
    && (session.packageExpiresAt === null || session.packageExpiresAt > now)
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
 * Alasan tiap session dilewati kandidat, untuk log/diagnostik. Tanpa ini
 * lane yang kosong di kartu admin tapi dilewati router (latch/cooldown
 * in-memory) tidak bisa dibedakan dari bug rotasi — insiden lane #3
 * kosong 27 Des 2026. Nilai hanya label session + alasan, tanpa kredensial.
 */
export function sessionSkipReasons(model: string, now = Date.now(), payload?: unknown): Record<string, string> {
  const alasan: Record<string, string> = {}
  for (const session of listSessions()) {
    if (!session.enabled) { alasan[session.id] = 'nonaktif'; continue }
    if (session.paused) { alasan[session.id] = 'dijeda'; continue }
    if (!['VALID', 'DEGRADED'].includes(session.healthStatus)) {
      alasan[session.id] = `health ${session.healthStatus}`
      continue
    }
    // Kredit terbaca habis pada probe terakhir tanpa Unlimited aktif:
    // tidak layak menerima job walau health-nya sempat VALID lagi
    // (mis. sukses job lama). Probe berikutnya yang membaca kredit
    // kembali ada akan membuka lagi akun ini.
    if (session.creditBalance !== null && session.creditBalance <= 0 && !unlimitedMasihAktif(session, now)) {
      alasan[session.id] = 'kredit habis (probe terakhir)'
      continue
    }
    const kind = session.authenticationType === 'api_key' ? 'api_key' : 'cookie'
    if (isOmniFlashEstafetPayload(payload) && kind !== 'cookie') {
      alasan[session.id] = 'Omni Flash 1.2 estafet hanya sesi cookie'
      continue
    }
    const p = payload as any
    const hasRefs = !!(p && ((Array.isArray(p.refs) && p.refs.length) || (Array.isArray(p.images) && p.images.length) || p.media))
    if (hasRefs && /^(gpt_image|mai_image)/i.test(model) && kind !== 'api_key') {
      alasan[session.id] = 'edit GPT/MAI butuh API key'
      continue
    }
    if (!credentialMayServe(kind, endpointForModel(model, session.authenticationType, payload))) {
      alasan[session.id] = 'kredensial tidak cocok endpoint'
      continue
    }
    if (availableSlots(session, now) <= 0) { alasan[session.id] = 'slot lock penuh'; continue }
    const laneKey = laneKeyForSession(session)
    if (laneKey) {
      const sibuk = laneBusyDb(laneKey, now)
      if (sibuk.busy) {
        alasan[session.id] = sibuk.reason === 'cooldown'
          ? `cooldown lane ${sibuk.retryAfterSeconds}s`
          : 'lane dipegang job lain'
      }
    }
  }
  return alasan
}

/**
 * Session IDLE yang layak, akun paling dekat kedaluwarsa dipakai dulu:
 * masa berlaku paket yang sudah terbaca probe diurutkan menaik supaya
 * kredit/paket yang akan hangus terpakai sebelum hilang, bukan akun
 * yang masih panjang umurnya yang terus dikuras. Akun tanpa data masa
 * berlaku (belum terbaca probe) antre sesudah yang diketahui, dan
 * urutan rotasi 1→2→3→4→1 (mulai dari pool setelah
 * `last_assigned_pool`) menjadi penentu seri — termasuk saat belum ada
 * data expiry sama sekali, perilakunya persis rotasi lama. Pool yang
 * penuh, dijeda, tidak sehat, atau kreditnya habis dilewati; pool lain
 * tetap jalan. Lane yang sedang sibuk tetap dilewati lewat
 * sessionSkipReasons, jadi job paralel berikutnya jatuh ke akun
 * kedaluwarsa-terdekat berikutnya yang bebas.
 */
export function candidateSessions(model: string, now = Date.now(), payload?: unknown): SessionView[] {
  const semua = listSessions()
  const byId = new Map(semua.map((s) => [s.id, s]))
  const order = semua.map((s) => s.id)
  const pointer = readPoolPointer()
  const dilewati = sessionSkipReasons(model, now, payload)
  const hasil: SessionView[] = []
  for (let step = 0; step < order.length; step++) {
    // pointer 0 = belum pernah assign → mulai pool 1.
    const idx = (pointer % order.length + step) % order.length
    const session = byId.get(order[idx])
    if (!session || dilewati[session.id]) continue
    hasil.push(session)
  }
  // Sort stabil: seri (termasuk sama-sama tanpa data expiry) menjaga
  // urutan rotasi di atas.
  return hasil.sort((a, b) => {
    const ea = a.packageExpiresAt
    const eb = b.packageExpiresAt
    if (ea === null && eb === null) return 0
    if (ea === null) return 1
    if (eb === null) return -1
    return ea - eb
  })
}

/**
 * Ada session yang secara umum bisa menerima job (sehat, slot kosong, lane
 * bebas) tanpa memandang model? Dipakai sebelum claim supaya dispatch
 * tidak churn claim→requeue saat keempat lane benar-benar sibuk, dan
 * untuk memutuskan lanjut melewati job terblokir model (anti
 * head-of-line) atau berhenti.
 */
export function anySessionAvailable(now = Date.now(), model?: string, payload?: unknown): boolean {
  // Dengan model/payload: hanya sesi yang memang bisa melayani job itu
  // (mis. estafet Omni Flash cookie-only tidak dihitung dari sesi API key).
  if (model !== undefined || payload !== undefined) {
    return candidateSessions(model || '', now, payload).length > 0
  }
  return listSessions().some((session) => {
    if (!session.enabled || session.paused) return false
    if (!['VALID', 'DEGRADED'].includes(session.healthStatus)) return false
    if (session.creditBalance !== null && session.creditBalance <= 0 && !unlimitedMasihAktif(session, now)) return false
    if (availableSlots(session, now) <= 0) return false
    const laneKey = laneKeyForSession(session)
    return !laneKey || !laneBusyDb(laneKey, now).busy
  })
}

let logSkipTerakhir = { tanda: '', pada: 0 }

/** Log alasan skip ter-throttle: bukti lane kosong kenapa dilewati. */
function logSessionSkip(model: string, payload?: unknown): void {
  const alasan = sessionSkipReasons(model, Date.now(), payload)
  const tanda = Object.entries(alasan).map(([id, r]) => `${id}=${r}`).join(' ')
  const sekarang = Date.now()
  if (tanda === logSkipTerakhir.tanda && sekarang - logSkipTerakhir.pada < 60_000) return
  logSkipTerakhir = { tanda, pada: sekarang }
  console.warn(`[nexabot-router] job model ${model} belum bisa dilayani: ${tanda || 'tidak ada session terdaftar'}`)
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
 *
 * Anti head-of-line blocking: job tertua yang modelnya sedang tidak bisa
 * dilayani session mana pun (mis. edit GPT butuh API key yang lagi
 * dijeda) dilewati sementara dan job berikutnya dicoba, selama masih ada
 * lane kosong. Job terblokir tetap QUEUED di posisinya, tidak hilang.
 */
export async function routeNextJob(): Promise<boolean> {
  if (!anySessionAvailable()) return false
  const dilewati: number[] = []
  for (let percobaan = 0; percobaan < 20; percobaan++) {
    const hasil = await routeOneJob(dilewati)
    if (hasil !== 'skip') return hasil
  }
  return false
}

async function routeOneJob(dilewati: number[]): Promise<boolean | 'skip'> {
  const job: GlobalJob | null = claimNext(dilewati)
  if (!job) return false

  const candidates = candidateSessions(job.model, Date.now(), job.payload)
  if (!candidates.length) {
    markState(job.id, 'QUEUED', { startedAt: null, errorMessage: 'semua session sibuk/tidak tersedia' })
    logSessionSkip(job.model, job.payload)
    dilewati.push(job.id)
    return anySessionAvailable() ? 'skip' : false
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

    // Klaim lane DB atomik: arbiter antar-proses melawan relay api /
    // Animasi / bulk yang memakai kredensial sama. Diambil SEBELUM
    // reservasi saldo supaya kalah klaim tidak meninggalkan tiket yatim;
    // kalah = coba session berikutnya. Lease > timeout submit adapter
    // (image sinkron 300s, submit 180s) + buffer, di-heartbeat selama jalan.
    const endpointAwal = endpointForModel(job.model, session.authenticationType, job.payload)
    const leaseMs = laneLeaseMsForAction(
      endpointAwal === '/api/v1/image' || endpointAwal === '/api/generators/image' ? 'image' : 'submit',
    )
    let klaim: LaneClaim | null = null
    let klaimBeres = false
    let stopHeartbeat: (() => void) | null = null
    if (laneKey) {
      let hasilKlaim
      try {
        hasilKlaim = tryClaimLane(laneKey, { ownerKind: 'orchestrator', leaseMs })
      } catch {
        hasilKlaim = { ok: false as const }
      }
      if (!hasilKlaim.ok) {
        slot?.release()
        releaseSessionLock(session.id, token)
        continue
      }
      klaim = hasilKlaim.claim
      stopHeartbeat = startLaneHeartbeat(klaim, leaseMs)
    }

    // Saldo direservasi SAAT DISPATCH, bukan saat enqueue: job yang menunggu
    // di antrean tidak menahan uang member.
    let usageId = 0
    let charged = 0
    let providerJobId = ''
    const adapter = session.authenticationType === 'cookie' ? browserAdapter : apiAdapter
    try {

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
        // Estafet Omni Flash: tanpa field model ke upstream (adapter
        // menghilangkan model kosong) — jangan kirim tag mode job sebagai model.
        model: isOmniFlashEstafetPayload(job.payload)
          ? ''
          : typeof payloadUpstream.model === 'string' && payloadUpstream.model ? payloadUpstream.model : job.model,
        payload: payloadUpstream,
        chargeToken: usageId ? `usage-${usageId}` : `job-${job.id}`,
        endpoint,
      })
      if (result.resultUrl) {
        // Hasil sinkron (gambar): simpan sekarang, tidak ada job untuk dipoll.
        const storedUrl = await persistSynchronousResult(result.resultUrl)
        if (usageId) consumeChargeTicket(usageId, `sync-${job.id}`)
        markState(job.id, 'COMPLETED', { resultUrl: storedUrl, creditsCharged: charged })
        try { markSessionSuccess(session.id) } catch { /* observability tidak boleh menggagalkan hasil */ }
        if (klaim) releaseLane(klaim)
        klaimBeres = true
        releaseSessionLock(session.id, token)
        return true
      }
      providerJobId = result.providerJobId || ''
      if (!providerJobId) throw new NexabotAdapterError('Upstream tidak mengembalikan job id', { status: 502 })
      // Lane kini resmi dipegang job ini sampai terminal — relay di proses
      // api ikut melihatnya lewat DB dan tidak memakai akun yang sama.
      if (klaim && !markLaneRunning(klaim, providerJobId)) {
        console.warn(`[nexabot-router] klaim lane job ${providerJobId.slice(0, 16)} gagal CAS running — lease reservasi kedaluwarsa di tengah submit`)
      }
      klaimBeres = true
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
      if (err?.status === 429 && !isNexabotStockEmptyText(String(err?.message || ''))) {
        // Rate limit akun ini: pasang cooldown lane bersama (candidateSessions
        // dan relay lama sama-sama melewatinya) dan majukan pointer rotasi,
        // supaya job berikutnya mulai dari akun sehat berikutnya, bukan
        // menembak akun yang baru kena 429 lagi. Tiket hanya dilepas
        // reservasinya — tidak direfund selama job bisa dicoba session lain.
        // Durasi DIBATASI: Retry-After upstream tanpa batas bisa menyideline
        // satu lane berjam-jam tanpa terlihat di kartu admin (lane tampak
        // kosong tapi dilewati terus). 429 "job sedang berjalan" cukup
        // cooldown singkat lalu probe lagi; rate limit sah dihormati
        // sampai 90 detik, sesudah itu satu probe membuktikan pulih/belum
        // dan 429 berikutnya memasang cooldown baru.
        const sibukUpstream = isNexabotUpstreamBusyText(String(err.message || ''))
        const cooldownDetik = sibukUpstream
          ? Math.min(err.retryAfterSeconds || 20, 20)
          : Math.min(Math.max(err.retryAfterSeconds || 20, 1), 90)
        if (laneKey && klaim) cooldownLane(laneKey, cooldownDetik * 1000, { token: klaim.token, ownerKind: 'orchestrator' })
        klaimBeres = true
        if (laneKey) markNexabotLaneCooldown(laneKey, cooldownDetik * 1000)
        console.warn(`[nexabot-router] ${session.id} 429 ${sibukUpstream ? 'sibuk' : 'rate-limit'}: cooldown lane ${cooldownDetik}s, job #${job.id} pindah session`)
        const poolNumber = listSessions().map((s) => s.id).indexOf(session.id) + 1
        if (poolNumber > 0) advancePoolPointer(poolNumber)
        if (usageId) releaseChargeTicket(usageId)
        continue
      }
      if (err?.status === 402 || isNexabotStockEmptyText(String(err?.message || ''))) {
        // Kuota/kredit session ini habis (termasuk "Server quota is
        // currently exhausted" yang bisa datang sebagai 429/503, insiden
        // #2187): tandai session, lepas reservasi, pindah lane sehat
        // berikutnya sekarang — bukan cooldown lalu menembak lane sama.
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
        // Lane ditahan running-unknown lease idle pendek, bukan dibebaskan.
        if (klaim) holdLaneUnknown(klaim)
        klaimBeres = true
        markState(job.id, 'FAILED', { errorMessage: 'Koneksi ke upstream hilang saat submit — status belum pasti, periksa sebelum refund' })
        return false
      }
      // Timeout/5xx ambigu: request bisa saja sudah diterima upstream. Jangan
      // pernah submit ulang otomatis tanpa provider_job_id; tiket dibiarkan
      // untuk rekonsiliasi admin, bukan direfund diam-diam. Lane ditahan
      // running-unknown lease idle pendek.
      if (klaim) holdLaneUnknown(klaim)
      klaimBeres = true
      markState(job.id, 'FAILED', { errorMessage: safeErrorMessage(error) })
      return false
    } finally {
      stopHeartbeat?.()
      // Belum settle = penolakan pasti / error lokal sebelum job lahir
      // (401/403, 402/stok, 400/404/422, saldo gagal): bebaskan klaim.
      // Job yang sudah lahir (providerJobId) klaimnya sudah running.
      if (klaim && !klaimBeres && !providerJobId) releaseLane(klaim)
      slot?.release()
    }
  }

  // sessionId SENGAJA dipertahankan: itu session terakhir yang dicoba,
  // bukti penelusuran kenapa job berputar claim→429→requeue. Job QUEUED
  // tidak dihitung activeJobs, dan dispatch berikutnya menimpanya.
  markState(job.id, 'QUEUED', {
    startedAt: null,
    errorMessage: 'semua session sibuk/tidak tersedia',
  })
  logSessionSkip(job.model, job.payload)
  dilewati.push(job.id)
  return anySessionAvailable() ? 'skip' : false
}
