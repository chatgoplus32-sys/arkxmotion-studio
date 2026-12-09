// ─── Klien relay Clipper (cuplik.online) ────────────────────────────────────
// Frontend TIDAK pernah melihat kunci cuplik: semua panggilan lewat relay
// same-origin `/api/public/clipper` (auth sesi user, dipasangkan kunci master
// di server). Analisis `POST /plans` gratis; render memotong saldo Clipper /
// jatah Unlimited Harian di server. Bentuk respons mengikuti relay apa adanya:
// - plan   → { id, object, status, statusUrl } lalu polling GET /plans/:id
// - render → { id, object, status, candidateId, charged, statusUrl }
// - batch  → { object:'list', data:[render], errors:[{candidateId,error}] }
// Dipakai halaman /tools/clipper dan alias /dashboard/clipping.

const API = '/api/public/clipper'

export type ClipperPlanStatus = 'queued' | 'running' | 'done' | 'error'
export type ClipperRenderStatus = 'queued' | 'running' | 'done' | 'failed'

export interface ClipperVideoInfo {
  title?: string
  author?: string
  durationSeconds?: number
  thumbnailUrl?: string
}

export interface ClipperCandidate {
  id: string
  title: string
  hook?: string
  reason?: string
  startSeconds?: number
  endSeconds?: number
  durationSeconds?: number
  score?: number
  thumbnailUrl?: string
  transcriptExcerpt?: string
}

export interface ClipperPlan {
  id: string
  object?: string
  status: ClipperPlanStatus
  progress?: number
  step?: string
  message?: string
  error?: string | null
  errorCode?: string | null
  video?: ClipperVideoInfo
  candidates?: ClipperCandidate[]
  createdAt?: string
}

export interface ClipperRender {
  id: string
  object?: string
  planId?: string
  candidateId?: string
  title?: string
  status: ClipperRenderStatus
  progress?: number
  error?: string | null
  durationSeconds?: number
  width?: number
  height?: number
  videoUrl?: string
  downloadUrl?: string
  thumbnailUrl?: string
  expiresAt?: string
  /** Biaya yang dipotong dari saldo Clipper (0 bila gratis/Unlimited/refund). */
  charged?: number
  refunded?: boolean
  createdAt?: string
}

export interface ClipperBatchError {
  candidateId: string
  error?: { code?: string; message?: string }
}

export interface ClipperBatchResult {
  object?: string
  data?: ClipperRender[]
  errors?: ClipperBatchError[]
}

export interface ClipperAnalyzeInput {
  url: string
  targetClips?: number
  minSeconds?: number
  maxSeconds?: number
  /** Selalu array string (maks 10) saat dikirim — lihat normalizeStringList. */
  categories?: string[]
  contentType?: string
  /** Instruksi/topik untuk AI, mis. "fokus ke momen X", "lewati sponsor". */
  topic?: string
  /** Kata kunci tambahan untuk AI (selalu array string, maks 10). */
  keywords?: string[]
}

/**
 * Normalisasi daftar string untuk upstream: string dipisah koma, array
 * dipakai apa adanya, tiap item di-trim, yang kosong dibuang, duplikat
 * dihapus, dan hasilnya dibatasi maks 10. Mengembalikan undefined bila
 * tidak ada item yang tersisa, supaya field itu tidak dikirim sama sekali
 * (upstream menolak categories sebagai string dan sebagai array kosong).
 */
export function normalizeStringList(value: unknown, max = 10): string[] | undefined {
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

/** Opsi render yang diteruskan ke upstream lewat relay server. Nilai yang
 *  tidak diisi tidak dikirim, supaya perilaku lama tetap berlaku. */
export interface ClipperHookOptions {
  enabled: boolean
  style?: string
  seconds?: number
}

export interface ClipperEffectsOptions {
  mode?: string
  intensity?: string
  animation?: string
}

export interface ClipperBackgroundOptions {
  mode?: string
  color?: string
  aiPrompt?: string | null
}

export interface ClipperLogoOptions {
  position?: string
  size?: number
  opacity?: number
}

export interface ClipperCaptionStyleOptions {
  preset?: string
  effect?: string
  [key: string]: unknown
}

export interface ClipperRenderOptions {
  layout?: string
  aspect?: string
  captions?: boolean
  captionStyle?: string | ClipperCaptionStyleOptions
  hook?: ClipperHookOptions
  effects?: ClipperEffectsOptions
  background?: ClipperBackgroundOptions
  backgroundAssetId?: string
  logoAssetId?: string
  logo?: ClipperLogoOptions
  contentType?: string
  /** Trim sederhana per kandidat (detik, dalam rentang kandidat). */
  startSeconds?: number
  endSeconds?: number
}

const PLAN_FIELDS = ['url', 'targetClips', 'minSeconds', 'maxSeconds', 'categories', 'contentType', 'topic', 'keywords'] as const

const RENDER_FIELDS = [
  'layout', 'aspect', 'captions', 'captionStyle', 'hook', 'effects',
  'background', 'backgroundAssetId', 'logoAssetId', 'logo', 'contentType',
  'startSeconds', 'endSeconds',
] as const

export function pickRenderOptions(options?: ClipperRenderOptions): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!options) return out
  const src = options as unknown as Record<string, unknown>
  for (const key of RENDER_FIELDS) {
    const value = src[key]
    if (value !== undefined && value !== null && value !== '') out[key] = value
  }
  return out
}

function pick(obj: ClipperAnalyzeInput): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const src = obj as unknown as Record<string, unknown>
  for (const key of PLAN_FIELDS) {
    const value = src[key]
    if (value === undefined || value === null || value === '') continue
    // categories/keywords harus array string (maks 10) — normalisasi di
    // sini supaya string "a, b" dari UI lama tidak lolos ke relay/server.
    if (key === 'categories' || key === 'keywords') {
      const normalized = normalizeStringList(value)
      if (normalized) out[key] = normalized
      continue
    }
    out[key] = value
  }
  return out
}

/** Error relay Clipper dengan kode stabil dari server/upstream. */
export class ClipperApiError extends Error {
  status: number
  code?: string
  retryAfter?: number
  balance?: number
  required?: number
  clipPrice?: number

  constructor(message: string, opts: { status: number; code?: string; retryAfter?: number; balance?: number; required?: number; clipPrice?: number }) {
    super(message)
    this.name = 'ClipperApiError'
    this.status = opts.status
    this.code = opts.code
    this.retryAfter = opts.retryAfter
    this.balance = opts.balance
    this.required = opts.required
    this.clipPrice = opts.clipPrice
  }
}

function authHeaders(token: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

async function relay<T>(token: string, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API}${path}`, {
      method: init?.method || 'GET',
      headers: authHeaders(token),
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    })
  } catch {
    throw new ClipperApiError('Tidak bisa menghubungi server Clipper. Periksa koneksimu lalu coba lagi.', { status: 0, code: 'network_error' })
  }

  const retryAfter = Number(res.headers.get('Retry-After')) || undefined
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { /* biarkan null */ }

  if (!res.ok) {
    const code: string | undefined = data?.code || data?.error?.code
    const message: string =
      (typeof data?.error === 'string' ? data.error : undefined) ||
      data?.error?.message ||
      data?.message ||
      'Terjadi kesalahan pada layanan Clipper'
    throw new ClipperApiError(message, {
      status: res.status,
      code,
      retryAfter,
      balance: typeof data?.balance === 'number' ? data.balance : undefined,
      required: typeof data?.required === 'number' ? data.required : undefined,
      clipPrice: typeof data?.clip_price === 'number' ? data.clip_price : undefined,
    })
  }
  return data as T
}

/** Pesan Indonesia siap tampil untuk error relay Clipper. */
export function clipperErrorMessage(err: unknown): string {
  if (err instanceof ClipperApiError) {
    if (err.status === 0) return err.message
    switch (err.code) {
      case 'clipper_key_missing':
        return 'Layanan Clipper sedang belum siap (kunci server belum diatur admin).'
      case 'clipper_insufficient_balance':
        return 'Saldo Clipper tidak cukup untuk render klip ini.'
      case 'clipper_account_balance':
        return 'Layanan Clipper sedang sibuk (saldo akun server kosong). Coba lagi nanti atau hubungi admin.'
      case 'clipper_unreachable':
        return 'Gagal menghubungi Clipper. Coba lagi sebentar lagi.'
      case 'rate_limited':
      case 'too_many_active':
        return err.retryAfter
          ? `Terlalu banyak permintaan, tunggu ${err.retryAfter} detik lalu coba lagi.`
          : 'Terlalu banyak permintaan, tunggu beberapa detik lalu coba lagi.'
      case 'source_unsupported':
        return 'Link ini bukan video dari platform yang didukung. Pakai link YouTube, TikTok, Instagram, Facebook, atau Threads.'
      case 'source_blocked':
        return 'Video tidak bisa diakses (privat, dihapus, atau minta login). Coba video publik lain.'
      case 'render_failed':
        return 'Render gagal — saldo otomatis dikembalikan.'
      case 'invalid_request':
        return err.message || 'Permintaan tidak valid.'
      default:
        return err.message
    }
  }
  if (err instanceof DOMException && err.name === 'AbortError') return 'Dibatalkan.'
  return err instanceof Error ? err.message : 'Terjadi kesalahan pada layanan Clipper'
}

/** Analisis link video (GRATIS) — hasil awal masih `queued`; poll dengan getClipperPlan. */
export function analyzeClipperVideo(token: string, input: ClipperAnalyzeInput): Promise<ClipperPlan> {
  return relay<ClipperPlan>(token, '/plans', { method: 'POST', body: pick(input) })
}

export function getClipperPlan(token: string, id: string): Promise<ClipperPlan> {
  return relay<ClipperPlan>(token, `/plans/${encodeURIComponent(id)}`)
}

export function renderClipperClip(token: string, planId: string, candidateId: string, options?: ClipperRenderOptions): Promise<ClipperRender> {
  return relay<ClipperRender>(token, '/renders', { method: 'POST', body: { planId, candidateId, ...pickRenderOptions(options) } })
}

export function renderClipperBatch(token: string, planId: string, candidateIds: string[], options?: ClipperRenderOptions): Promise<ClipperBatchResult> {
  return relay<ClipperBatchResult>(token, '/renders/batch', { method: 'POST', body: { planId, candidateIds, ...pickRenderOptions(options) } })
}

export function getClipperRender(token: string, id: string): Promise<ClipperRender> {
  return relay<ClipperRender>(token, `/renders/${encodeURIComponent(id)}`)
}

/** Bentuk daftar upstream: `{ object: 'list', data: [...] }` atau array polos. */
function normalizeList<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[]
  if (res && typeof res === 'object' && Array.isArray((res as { data?: unknown }).data)) {
    return (res as { data: T[] }).data
  }
  return []
}

/** Riwayat plan analisis (GET /plans) — dipakai seksi Riwayat agar hasil
 *  tetap tampil setelah refresh. */
export async function listClipperPlans(token: string, limit = 10): Promise<ClipperPlan[]> {
  const res = await relay<unknown>(token, `/plans?limit=${limit}`)
  return normalizeList<ClipperPlan>(res)
}

/** Riwayat render (GET /renders), opsional difilter satu plan. */
export async function listClipperRenders(token: string, planId?: string, limit = 10): Promise<ClipperRender[]> {
  const params = new URLSearchParams({ limit: String(limit) })
  if (planId) params.set('planId', planId)
  const res = await relay<unknown>(token, `/renders?${params.toString()}`)
  return normalizeList<ClipperRender>(res)
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'))
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new DOMException('aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface PollOptions {
  signal?: AbortSignal
  intervalMs?: number
  /** Dipanggil tiap hasil poll (untuk progress bar). */
  onUpdate?: (value: any) => void
}

/** Poll plan sampai `done`/`error`. Menghormati Retry-After saat 429. */
export async function pollClipperPlan(token: string, id: string, opts: PollOptions = {}): Promise<ClipperPlan> {
  const interval = opts.intervalMs ?? 3000
  for (;;) {
    if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    try {
      const plan = await getClipperPlan(token, id)
      opts.onUpdate?.(plan)
      if (plan.status === 'done' || plan.status === 'error') return plan
      await sleep(interval, opts.signal)
    } catch (err) {
      if (err instanceof ClipperApiError && (err.status === 429 || err.status >= 500)) {
        await sleep(Math.max(interval, (err.retryAfter ?? 3) * 1000), opts.signal)
        continue
      }
      throw err
    }
  }
}

/** Poll render sampai `done`/`failed`. Menghormati Retry-After saat 429. */
export async function pollClipperRender(token: string, id: string, opts: PollOptions = {}): Promise<ClipperRender> {
  const interval = opts.intervalMs ?? 3000
  for (;;) {
    if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    try {
      const render = await getClipperRender(token, id)
      opts.onUpdate?.(render)
      if (render.status === 'done' || render.status === 'failed') return render
      await sleep(interval, opts.signal)
    } catch (err) {
      if (err instanceof ClipperApiError && (err.status === 429 || err.status >= 500)) {
        await sleep(Math.max(interval, (err.retryAfter ?? 3) * 1000), opts.signal)
        continue
      }
      throw err
    }
  }
}

// ─── Unduhan video ─────────────────────────────────────────────────────────
// Link cuplik bertanda tangan + kedaluwarsa; `downloadUrl` sudah memaksa
// Content-Disposition: attachment. Kalau hanya ada `videoUrl`, tempel `download=1`.
export interface ClipperThumbnailOptions {
  style?: string
  aspect?: string
  seed?: number
  text?: string
}

/**
 * Buat/diambil AI cover thumbnail render yang sudah done (gratis, di-cache
 * upstream per style/aspect/seed/text). Mengembalikan object URL blob JPEG
 * untuk ditampilkan/diunduh — token relay tidak diteruskan ke <img src>.
 */
export async function fetchClipperThumbnail(token: string, renderId: string, opts: ClipperThumbnailOptions = {}): Promise<string> {
  const params = new URLSearchParams()
  if (opts.style) params.set('style', opts.style)
  if (opts.aspect) params.set('aspect', opts.aspect)
  if (opts.seed != null) params.set('seed', String(opts.seed))
  if (opts.text) params.set('text', opts.text.slice(0, 60))
  const qs = params.toString() ? `?${params.toString()}` : ''
  let res: Response
  try {
    res = await fetch(`${API}/renders/${encodeURIComponent(renderId)}/thumbnail${qs}`, { headers: authHeaders(token) })
  } catch {
    throw new ClipperApiError('Tidak bisa menghubungi server Clipper. Periksa koneksimu lalu coba lagi.', { status: 0, code: 'network_error' })
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new ClipperApiError(
      (typeof data?.error === 'string' ? data.error : undefined) || data?.error?.message || 'Gagal membuat cover AI',
      { status: res.status, code: data?.code || data?.error?.code },
    )
  }
  const blob = await res.blob()
  return URL.createObjectURL(blob)
}

export function clipperDownloadUrl(render: Pick<ClipperRender, 'videoUrl' | 'downloadUrl'>): string | undefined {
  if (render.downloadUrl) return render.downloadUrl
  if (!render.videoUrl) return undefined
  return render.videoUrl.includes('?') ? `${render.videoUrl}&download=1` : `${render.videoUrl}?download=1`
}
