// ARKX Drghi — server-managed only. Browser never sees the operator API
// key; relay /api/public/dirghi injects it after wallet charge ticket checks.
import { relayAuthHeaders, SERVER_KEY } from './providerServerKey.js'
import { overrideFor } from './effectivePricing.js'

const DIRGHI_PROXY = '/api/public/dirghi'
export const DIRGHI_POLL_INTERVAL_MS = 4000

export type DirghiCategory = 'motion' | 'video'
export type DirghiMinimaxMode = 'free_creation' | 'subject' | 'first_last' | 'video_edit' | 'multi_ref'

export interface DirghiModeSpec {
  id: string
  label: string
  imageMin: number
  imageMax: number
  video: 'none' | 'optional' | 'required'
  videoMax?: number
  promptRequired?: boolean
}

export interface DirghiModelSpec {
  id: string
  label: string
  category: DirghiCategory
  credits: number
  price: number
  resolution: string
  durationLabel: string
  durations?: number[]
  aspects: string[]
  promptMax: number
  modes: DirghiModeSpec[]
  sendMode?: boolean
}

const motionMode: DirghiModeSpec = { id: 'motion', label: 'Motion Control', imageMin: 1, imageMax: 1, video: 'required' }
const i2vMode: DirghiModeSpec = { id: 'i2v', label: 'Image to Video', imageMin: 1, imageMax: 1, video: 'none' }
const grokMode: DirghiModeSpec = { id: 'i2v', label: 'Text / Image to Video', imageMin: 0, imageMax: 1, video: 'none' }
const refMode: DirghiModeSpec = { id: 'r2v', label: 'Reference to Video', imageMin: 1, imageMax: 6, video: 'required' }
const minimaxModes: DirghiModeSpec[] = [
  { id: 'free_creation', label: 'Kreasi Bebas', imageMin: 0, imageMax: 1, video: 'none' },
  { id: 'subject', label: 'Subjek', imageMin: 1, imageMax: 1, video: 'none' },
  { id: 'first_last', label: 'First & Last Frame', imageMin: 2, imageMax: 2, video: 'none' },
  { id: 'video_edit', label: 'Edit Video', imageMin: 0, imageMax: 1, video: 'required' },
  { id: 'multi_ref', label: 'Multi-Reference', imageMin: 0, imageMax: 9, video: 'optional', videoMax: 3 },
]

const spec = (input: Omit<DirghiModelSpec, 'aspects'> & { aspects?: string[] }): DirghiModelSpec => ({
  aspects: ['9:16', '16:9'],
  ...input,
})

export const DIRGHI_MODELS: Record<string, DirghiModelSpec> = {
  'kling_2.6_std': spec({ id: 'kling_2.6_std', label: 'Kling MC 2.6 Standard · 720p · 30 dtk', category: 'motion', credits: 1.2, price: 1500, resolution: '720p', durationLabel: '30 dtk', promptMax: 2500, modes: [motionMode] }),
  'kling_2.6_pro': spec({ id: 'kling_2.6_pro', label: 'Kling MC 2.6 Pro · 1080p · 30 dtk', category: 'motion', credits: 2, price: 1500, resolution: '1080p', durationLabel: '30 dtk', promptMax: 2500, modes: [motionMode] }),
  'kling_3.0_mc_std': spec({ id: 'kling_3.0_mc_std', label: 'Kling MC 3.0 Standard · 720p · 30 dtk', category: 'motion', credits: 2, price: 1500, resolution: '720p', durationLabel: '30 dtk', promptMax: 2500, modes: [motionMode] }),
  'kling_3.0_mc_pro': spec({ id: 'kling_3.0_mc_pro', label: 'Kling MC 3.0 Pro · 1080p · 30 dtk', category: 'motion', credits: 2, price: 1500, resolution: '1080p', durationLabel: '30 dtk', promptMax: 2500, modes: [motionMode] }),
  grok_imagine: spec({ id: 'grok_imagine', label: 'Grok Imagine Video · 720p · 15 dtk', category: 'video', credits: 2, price: 2000, resolution: '720p', durationLabel: '15 dtk', promptMax: 2500, modes: [grokMode] }),
  'wan_3.0_480p_30s': spec({ id: 'wan_3.0_480p_30s', label: 'Wan 3.0 Standard · 480p · 30 dtk', category: 'video', credits: 3.5, price: 3500, resolution: '480p', durationLabel: '30 dtk', promptMax: 10000, modes: [i2vMode] }),
  'wan_3.0_720p_20s': spec({ id: 'wan_3.0_720p_20s', label: 'Wan 3.0 HD · 720p · 20 dtk', category: 'video', credits: 3.5, price: 3500, resolution: '720p', durationLabel: '20 dtk', promptMax: 10000, modes: [i2vMode] }),
  'wan_3.0_prime_720p_14s': spec({ id: 'wan_3.0_prime_720p_14s', label: 'Wan 3.0 Prime · 720p · 14 dtk', category: 'video', credits: 3.5, price: 3500, resolution: '720p', durationLabel: '14 dtk', promptMax: 10000, modes: [i2vMode] }),
  'wan_3.0_prime_480p_29s': spec({ id: 'wan_3.0_prime_480p_29s', label: 'Wan 3.0 Prime · 480p · 29 dtk', category: 'video', credits: 3.5, price: 3500, resolution: '480p', durationLabel: '29 dtk', promptMax: 10000, modes: [i2vMode] }),
  'wan_3.0': spec({ id: 'wan_3.0', label: 'Wan 3.0 · 480/720p · 14–30 dtk', category: 'video', credits: 3, price: 3000, resolution: '480/720p', durationLabel: '14–30 dtk', promptMax: 10000, modes: [i2vMode] }),
  minimax_h3_480p: spec({ id: 'minimax_h3_480p', label: 'MiniMax H3 · 480p · 5–15 dtk', category: 'video', credits: 1, price: 1000, resolution: '480p', durationLabel: '5–15 dtk', durations: [5, 10, 15], promptMax: 5000, modes: minimaxModes, sendMode: true }),
  minimax_h3_768p: spec({ id: 'minimax_h3_768p', label: 'MiniMax H3 · 768p · 5–15 dtk', category: 'video', credits: 1.5, price: 1500, resolution: '768p', durationLabel: '5–15 dtk', durations: [5, 10, 15], promptMax: 5000, modes: minimaxModes, sendMode: true }),
  minimax_h3_1080p: spec({ id: 'minimax_h3_1080p', label: 'MiniMax H3 · 1080p · 5–15 dtk', category: 'video', credits: 2, price: 2000, resolution: '1080p', durationLabel: '5–15 dtk', durations: [5, 10, 15], promptMax: 5000, modes: minimaxModes, sendMode: true }),
  'wan_3.0_ref': spec({ id: 'wan_3.0_ref', label: 'Wan 3.0 Ref · 720p · 15 dtk', category: 'video', credits: 3.5, price: 3500, resolution: '720p', durationLabel: '15 dtk', promptMax: 10000, modes: [refMode] }),
}

export function getDirghiSpec(id: string): DirghiModelSpec | undefined {
  const clean = id.replace(/^dg:/, '')
  const base = DIRGHI_MODELS[clean]
  if (!base) return undefined
  const ov = overrideFor('dirghi', clean)
  return ov == null ? base : { ...base, price: ov }
}

export function dirghiModelsByCategory(category: DirghiCategory): DirghiModelSpec[] {
  return Object.values(DIRGHI_MODELS).filter((m) => m.category === category)
}

export interface DirghiPayloadInput {
  mode?: string
  imageUrls?: string[]
  videoUrl?: string
  videoUrls?: string[]
  prompt?: string
  aspectRatio?: string
  duration?: number
}

export function buildDirghiPayload(modelSpec: DirghiModelSpec, input: DirghiPayloadInput): Record<string, unknown> {
  const mode = modelSpec.modes.find((m) => m.id === input.mode) || modelSpec.modes[0]
  if (input.mode && !modelSpec.modes.some((m) => m.id === input.mode)) {
    throw new Error(`Mode ${input.mode} tidak tersedia untuk ${modelSpec.label}`)
  }
  const images = (input.imageUrls || []).filter(Boolean)
  const videos = [...(input.videoUrls || []), ...(input.videoUrl ? [input.videoUrl] : [])].filter(Boolean)
  const prompt = (input.prompt || '').trim()
  if (images.length < mode.imageMin || images.length > mode.imageMax) {
    throw new Error(`${modelSpec.label} mode ${mode.label} membutuhkan ${mode.imageMin}-${mode.imageMax} foto (diterima ${images.length})`)
  }
  const videoMax = mode.video === 'none' ? 0 : mode.videoMax ?? 1
  if (mode.video === 'required' && videos.length !== 1) {
    throw new Error(`${modelSpec.label} mode ${mode.label} membutuhkan tepat 1 video referensi`)
  }
  if (videos.length > videoMax) {
    throw new Error(`${modelSpec.label} mode ${mode.label} maksimal ${videoMax} video referensi`)
  }
  if (modelSpec.id === 'grok_imagine' && !images.length && !prompt) {
    throw new Error('Grok Imagine membutuhkan foto atau prompt')
  }
  if (mode.id === 'multi_ref' && !images.length && !videos.length && !prompt) {
    throw new Error('MiniMax multi_ref membutuhkan prompt atau media referensi')
  }
  if (prompt.length > modelSpec.promptMax) {
    throw new Error(`Prompt maksimal ${modelSpec.promptMax} karakter (saat ini ${prompt.length})`)
  }
  const aspect = input.aspectRatio || '9:16'
  if (!modelSpec.aspects.includes(aspect)) throw new Error(`Rasio ${aspect} tidak didukung ${modelSpec.label}`)
  if (modelSpec.durations?.length && input.duration != null && !modelSpec.durations.includes(input.duration)) {
    throw new Error(`Durasi ${modelSpec.label} harus ${modelSpec.durations.join('/') } detik`)
  }

  const payload: Record<string, unknown> = { model: modelSpec.id, aspect_ratio: aspect }
  if (prompt) payload.prompt = prompt
  if (modelSpec.sendMode) {
    payload.mode = mode.id
    payload.resolution = modelSpec.resolution
    // Default = durasi pertama yang memang didukung model, bukan angka 15
    // yang kebetulan cocok untuk MiniMax.
    payload.duration = String(input.duration ?? modelSpec.durations?.[0] ?? 15)
  }
  if (modelSpec.category === 'motion') {
    payload.image_url = images[0]
    payload.video_url = videos[0]
  } else if (modelSpec.id === 'wan_3.0_ref') {
    payload.image_urls = images
    payload.video_url = videos[0]
  } else if (modelSpec.sendMode) {
    if (mode.id === 'first_last') {
      payload.image_url = images[0]
      payload.end_image_url = images[1]
    } else if (mode.id === 'multi_ref') {
      if (images.length) payload.multi_image_urls = images
      if (videos.length) payload.multi_video_urls = videos
    } else {
      if (images[0]) payload.image_url = images[0]
      if (videos[0]) payload.video_url = videos[0]
    }
  } else if (images[0]) {
    payload.image_url = images[0]
  }
  return payload
}

export interface DirghiBalance {
  ok: boolean
  creditsAvailable?: boolean
  maxConcurrent?: number
  activeJobs?: number
  accountStatus?: string
  error?: string
  code?: string
}

export function parseDirghiBalance(data: any): DirghiBalance {
  if (!data || data.success === false || data.status === 'error') {
    return { ok: false, error: data?.error || 'Gagal cek saldo ARKX Drghi', code: data?.code }
  }
  return {
    ok: data.success === true,
    creditsAvailable: typeof data.credits_available === 'boolean' ? data.credits_available : undefined,
    maxConcurrent: Number(data.max_concurrent) || undefined,
    activeJobs: Number(data.active_jobs) || 0,
    accountStatus: data.account_status,
    error: data.success === true ? undefined : 'Respons status ARKX Drghi tidak valid',
  }
}

export async function fetchDirghiBalance(): Promise<DirghiBalance> {
  try {
    const res = await fetch(`${DIRGHI_PROXY}/balance`, { headers: relayAuthHeaders(SERVER_KEY) })
    const data = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, error: data?.error || `HTTP ${res.status}`, code: data?.code }
    return parseDirghiBalance(data)
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Gagal cek saldo ARKX Drghi' }
  }
}

export class DirghiSubmitError extends Error {
  readonly status: number
  readonly code?: string
  /** True only when upstream definitely rejected before creating a task. */
  readonly beforeTask: boolean
  constructor(status: number, message: string, code?: string, beforeTask = false) {
    super(message)
    this.name = 'DirghiSubmitError'
    this.status = status
    this.code = code
    this.beforeTask = beforeTask
  }
}

export class DirghiJobFailed extends Error {
  readonly taskId: string
  readonly code?: string
  constructor(taskId: string, message: string, code?: string) {
    super(message)
    this.name = 'DirghiJobFailed'
    this.taskId = taskId
    this.code = code
  }
}

export class DirghiMonitoringInterrupted extends Error {
  readonly taskId: string
  constructor(taskId: string, message: string) {
    super(message)
    this.name = 'DirghiMonitoringInterrupted'
    this.taskId = taskId
  }
}

export function dirghiErrorMessage(status: number, data: any): string {
  const code = String(data?.code || '')
  const upstream = typeof data?.error === 'string' ? data.error
    : data?.error?.message || data?.message || data?.hint || data?.data?.error || data?.data?.message
  if (code === 'INVALID_API_KEY' || status === 401) return upstream || 'Akses ARKX Drghi milik server ditolak — hubungi admin.'
  if (code === 'ACCOUNT_SUSPENDED' || status === 403) return upstream || 'Akun ARKX Drghi milik server ditangguhkan — hubungi admin.'
  if (code === 'INSUFFICIENT_CREDITS' || status === 402) return upstream || 'Kredit ARKX Drghi milik server tidak cukup — hubungi admin.'
  if (code === 'CONCURRENCY_LIMIT_REACHED' || status === 429) return 'Antrean ARKX Drghi penuh — coba lagi sebentar.'
  if (code === 'TASK_NOT_FOUND' || status === 404) return 'Task ARKX Drghi tidak ditemukan.'
  return upstream || `ARKX Drghi HTTP ${status}`
}

export interface DirghiSubmitResult {
  taskId: string
}

export function parseDirghiSubmit(status: number, data: any): DirghiSubmitResult {
  const taskId = data?.task_id ?? data?.taskId ?? data?.job_id ?? data?.id ??
    data?.data?.task_id ?? data?.data?.taskId ?? data?.data?.job_id ?? data?.data?.id
  const statusText = String(data?.status || data?.data?.status || '').toLowerCase()
  const diterima = data?.success === true || data?.data?.success === true ||
    ['success', 'processing', 'queued', 'pending'].includes(statusText)
  if (status >= 200 && status < 300 && diterima && taskId) {
    return { taskId: String(taskId) }
  }
  const code = data?.code || data?.data?.code ? String(data?.code || data?.data?.code) : undefined
  // ARKX Drghi bisa menolak dengan HTTP 200 + status error/success false. Itu
  // penolakan eksplisit sebelum task dibuat, jadi saldo aman di-refund dan
  // pesan upstream (message/hint) harus tampil, bukan "ARKX Drghi HTTP 200".
  const ditolakEksplisit = data?.success === false || data?.data?.success === false ||
    ['error', 'failed', 'failure'].includes(statusText) || !!code
  const beforeTask = ditolakEksplisit ||
    [400, 401, 402, 403, 404, 409, 422, 429].includes(status)
  throw new DirghiSubmitError(status, dirghiErrorMessage(status, data), code, beforeTask)
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function submitDirghiGeneration(
  payload: Record<string, unknown>,
  chargeId?: number | null,
  opts: { concurrencyRetries?: number; retryDelayMs?: number } = {},
): Promise<DirghiSubmitResult> {
  const retries = Math.max(0, Math.min(5, opts.concurrencyRetries ?? 2))
  for (let attempt = 0; ; attempt++) {
    let res: Response
    let data: any
    try {
      res = await fetch(`${DIRGHI_PROXY}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...relayAuthHeaders(SERVER_KEY, chargeId) },
        body: JSON.stringify(payload),
      })
      data = await res.json().catch(() => null)
    } catch (err: any) {
      // Ambiguous: task may exist. Caller must not blindly refund/retry.
      throw new DirghiSubmitError(0, `Koneksi ARKX Drghi terputus saat submit: ${err?.message || err}`, undefined, false)
    }
    try {
      return parseDirghiSubmit(res.status, data)
    } catch (err) {
      if (err instanceof DirghiSubmitError && err.status === 429 && attempt < retries) {
        await sleep(Math.max(2000, opts.retryDelayMs ?? 4000))
        continue
      }
      throw err
    }
  }
}

export interface DirghiPollOptions {
  onLog?: (msg: string, level?: string) => void
  onStatus?: (text: string, pct: number) => void
  intervalMs?: number
  maxTotalMs?: number
  maxAttempts?: number
  /** Abort hanya dari Settings → End Task; pindah tab/menu tidak meng-abort. */
  signal?: AbortSignal
}

export type DirghiStatusVerdict =
  | { kind: 'processing' }
  | { kind: 'success'; url: string; downloadUrl?: string }
  | { kind: 'failed'; code?: string; message: string }
  | { kind: 'unknown' }

export function parseDirghiStatus(data: any): DirghiStatusVerdict {
  // ARKX Drghi membungkus hasil di `job` (job.status/...), bukan di level atas.
  const job = data?.job && typeof data.job === 'object' ? data.job : data
  const status = String(job?.status ?? data?.status ?? '').toLowerCase()
  if (status === 'processing' || status === 'pending' || status === 'queued' || status === 'running') {
    return { kind: 'processing' }
  }
  if (['success', 'succeeded', 'completed', 'done'].includes(status)) {
    const url = job?.video_url || job?.result_video_url || job?.download_url ||
      data?.video_url || data?.result_video_url || data?.download_url
    if (url) {
      const download = job?.download_url || data?.download_url
      return { kind: 'success', url: String(url), downloadUrl: download ? String(download) : undefined }
    }
    return { kind: 'unknown' }
  }
  if (['failed', 'error', 'cancelled', 'canceled'].includes(status)) {
    const code = job?.code || data?.code ? String(job?.code || data?.code) : undefined
    const messages: Record<string, string> = {
      CONTENT_MODERATION_BLOCKED: 'Ditolak moderasi konten ARKX Drghi — revisi prompt/media.',
      FACE_NOT_DETECTED: 'Wajah tidak terdeteksi ARKX Drghi — ganti foto yang lebih jelas.',
      RENDER_TIMEOUT: 'Render ARKX Drghi timeout.',
      UPSTREAM_ENGINE_ERROR: 'Mesin render ARKX Drghi gagal.',
    }
    return { kind: 'failed', code, message: (code && messages[code]) || job?.error || data?.error || 'Job ARKX Drghi gagal.' }
  }
  return { kind: 'unknown' }
}

export async function pollDirghiStatus(taskId: string, opts: DirghiPollOptions = {}): Promise<{ url: string; downloadUrl?: string }> {
  const intervalMs = Math.max(2000, opts.intervalMs ?? DIRGHI_POLL_INTERVAL_MS)
  const maxTotalMs = opts.maxTotalMs ?? 20 * 60 * 1000
  const maxAttempts = opts.maxAttempts ?? Math.ceil(maxTotalMs / intervalMs) + 1
  const started = Date.now()
  if (typeof window !== 'undefined') {
    void import('./jobTracking').then(({ trackGenerationJob }) =>
      trackGenerationJob({ provider: 'dirghi', jobId: taskId, credentialSource: 'server' })).catch(() => {})
  }
  let transient = 0
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (opts.signal?.aborted) throw new Error('Dihentikan paksa lewat Settings (End Task)')
    if (attempt > 1) await sleep(intervalMs)
    if (opts.signal?.aborted) throw new Error('Dihentikan paksa lewat Settings (End Task)')
    if (Date.now() - started > maxTotalMs) break
    let res: Response
    let data: any
    try {
      res = await fetch(`${DIRGHI_PROXY}/status/${encodeURIComponent(taskId)}`, {
        headers: relayAuthHeaders(SERVER_KEY),
        signal: opts.signal,
      })
      data = await res.json().catch(() => null)
    } catch (err: any) {
      if (opts.signal?.aborted) throw new Error('Dihentikan paksa lewat Settings (End Task)')
      transient++
      opts.onLog?.(`Poll ARKX Drghi #${attempt}: ${err?.message || 'koneksi terputus'}`, 'warn')
      if (transient >= 8) break
      continue
    }
    if (res.status === 404 || res.status === 401 || res.status === 403) {
      throw new DirghiMonitoringInterrupted(taskId, dirghiErrorMessage(res.status, data))
    }
    if (!res.ok) {
      transient++
      opts.onLog?.(`Poll ARKX Drghi #${attempt}: HTTP ${res.status}`, 'warn')
      if (transient >= 8) break
      continue
    }
    transient = 0
    const verdict = parseDirghiStatus(data)
    if (verdict.kind === 'success') {
      if (typeof window !== 'undefined') {
        void import('./jobTracking').then(({ finishGenerationJob }) =>
          finishGenerationJob({ provider: 'dirghi', jobId: taskId, status: 'done', resultUrl: verdict.url })).catch(() => {})
      }
      opts.onStatus?.('Done!', 100)
      return { url: verdict.url, downloadUrl: verdict.downloadUrl }
    }
    if (verdict.kind === 'failed') {
      if (typeof window !== 'undefined') {
        void import('./jobTracking').then(({ finishGenerationJob }) =>
          finishGenerationJob({ provider: 'dirghi', jobId: taskId, status: 'failed', error: verdict.message })).catch(() => {})
      }
      throw new DirghiJobFailed(taskId, verdict.message, verdict.code)
    }
    opts.onStatus?.('Memproses di ARKX Drghi...', Math.min(95, 10 + attempt * 3))
    if (attempt % 6 === 0) opts.onLog?.('⏳ ARKX Drghi masih memproses...', 'debug')
  }
  throw new DirghiMonitoringInterrupted(taskId, `Pemantauan ARKX Drghi terputus; job ${taskId} dapat dilanjutkan.`)
}

export interface DirghiGenerateOptions extends DirghiPayloadInput, DirghiPollOptions {
  spec: DirghiModelSpec
  chargeId?: number | null
  onTaskId?: (taskId: string) => void
}

export async function generateWithDirghi(opts: DirghiGenerateOptions): Promise<string> {
  const payload = buildDirghiPayload(opts.spec, opts)
  opts.onLog?.(`🚀 Submit ${opts.spec.label}...`, 'info')
  opts.onStatus?.(`Submit ${opts.spec.label}...`, 5)
  const submitted = await submitDirghiGeneration(payload, opts.chargeId)
  opts.onTaskId?.(submitted.taskId)
  opts.onLog?.(`✅ Job ARKX Drghi dibuat ✓ ${submitted.taskId}`, 'success')
  const result = await pollDirghiStatus(submitted.taskId, opts)
  opts.onLog?.('✅ Video ARKX Drghi selesai ✓', 'success')
  return result.url
}

export function formatDirghiRupiah(value: number): string {
  return `Rp ${Math.round(value).toLocaleString('id-ID')}`
}
