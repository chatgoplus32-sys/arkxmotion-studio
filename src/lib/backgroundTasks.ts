// Modul ini sengaja RINGAN: hanya state localStorage/IndexedDB + hasil/log.
// Polling provider (Roboneo/RunningHub) tinggal di lib/backgroundPolling.ts
// supaya shell tidak menarik klien provider ke bundle awal.
import { saveVideoBlob, loadVideoBlob, deleteVideoBlob } from '@/lib/videoStorage'
import { notifyResultReady } from '@/lib/notify'

const ACTIVE_KEY = 'arkxmotion_active_tasks'
const RESULTS_KEY = 'arkxmotion_results'
const LOGS_KEY = 'arkxmotion_bg_logs'
const COUNTERS_KEY = 'arkxmotion_stats_counters'

/**
 * Angka seumur hidup tidak boleh dihitung dari `arkxmotion_results`, karena
 * array itu sengaja dibatasi 50 entri. Tanpa counter ini, kredit dan success
 * rate berhenti bertambah setelah generate ke-50.
 */
export interface LifetimeCounters {
  success: number
  failure: number
  credits: number
}

function readCounters(): LifetimeCounters {
  const raw = localStorage.getItem(COUNTERS_KEY)
  if (raw) {
    try {
      const c = JSON.parse(raw)
      if (c && Number.isFinite(c.success) && Number.isFinite(c.failure) && Number.isFinite(c.credits)) return c
    } catch { /* fallback di bawah */ }
  }
  // Data lama belum punya counter — seed sekali dari sumber yang tersedia.
  const seeded: LifetimeCounters = {
    success: getResults().length,
    failure: getLogs().filter((l) => l.level === 'error' && l.msg.includes('Error:')).length,
    credits: getResults().reduce((sum, r) => sum + (r.credits || 0), 0),
  }
  writeJson(COUNTERS_KEY, seeded)
  return seeded
}

export function getLifetimeCounters(): LifetimeCounters { return readCounters() }

function bumpCounter(kind: 'success' | 'failure', credits = 0) {
  const c = readCounters()
  c[kind] += 1
  if (kind === 'success') c.credits += credits || 0
  writeJson(COUNTERS_KEY, c)
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'success'

export type GenerationKind = 'image' | 'video' | 'audio'

export type GenerationPage =
  | 'motion'
  | 'image-to-video'
  | 'upscaler'
  | 'edit-image'
  | 'song-cover'
  | 'video-upscaler'
  | 'virtual-tryon'
  | 'travel-photo'
  | 'h3-music-avatar'
  | 'ugc-storyboard'
  | 'voice-over'
  | 'clone-voice'
  | 'music-generator'
  | 'arkx-music'
  | 'music-studio'
  | 'suno-music'
  | 'auto-content'
  | 'image-studio'
  | 'text-to-image'
  | 'clip-genius'
  | 'video-edit'
  | 'upscale-video'
  | 'lip-sync'
  | 'arkx-health'
  | 'dracin'
  | 'affiliate-automation'
  | 'clipper'
  | 'watermark-remover'
  | 'metadata-cleaner'
  | 'faceless'
  | 'motion-grafis'

export const GENERATION_PAGE_KIND: Record<GenerationPage, GenerationKind> = {
  motion: 'video',
  'image-to-video': 'video',
  upscaler: 'image',
  'edit-image': 'image',
  'song-cover': 'audio',
  'video-upscaler': 'video',
  'virtual-tryon': 'image',
  'travel-photo': 'image',
  'h3-music-avatar': 'video',
  'ugc-storyboard': 'video',
  'voice-over': 'audio',
  'clone-voice': 'audio',
  'music-generator': 'audio',
  'arkx-music': 'audio',
  'music-studio': 'audio',
  'suno-music': 'audio',
  'auto-content': 'video',
  'image-studio': 'image',
  'text-to-image': 'image',
  'video-edit': 'video',
  'clip-genius': 'video',
  'upscale-video': 'video',
  'lip-sync': 'video',
  'arkx-health': 'video',
  dracin: 'video',
  'affiliate-automation': 'video',
  clipper: 'video',
  'watermark-remover': 'video',
  'metadata-cleaner': 'video',
  faceless: 'video',
  'motion-grafis': 'video',
}

// Rute halaman untuk tiap jenis generasi. Dipakai header (tautan panel
// Generasi) dan keep-alive supaya halaman yang sedang generate tidak
// di-unmount saat user pindah menu.
export const GENERATION_PAGE_PATH: Record<GenerationPage, string> = {
  motion: '/generate/motion',
  'image-to-video': '/generate/image-to-video',
  upscaler: '/generate/upscaler',
  'edit-image': '/generate/edit-image',
  'song-cover': '/generate/song-cover',
  'video-upscaler': '/generate/video-upscaler',
  'virtual-tryon': '/generate/virtual-tryon',
  'travel-photo': '/generate/travel-photo',
  'h3-music-avatar': '/generate/h3-music-avatar',
  'ugc-storyboard': '/generate/ugc-storyboard',
  'voice-over': '/generate/voice-over',
  'clone-voice': '/generate/clone-voice',
  'music-generator': '/generate/music-generator',
  'arkx-music': '/generate/arkx-music',
  'music-studio': '/generate/music-studio',
  'suno-music': '/generate/suno-music',
  'auto-content': '/generate/auto-content',
  'image-studio': '/generate/image-studio',
  'text-to-image': '/generate/image',
  'clip-genius': '/tools/clip-genius',
  'video-edit': '/generate/video-edit',
  'upscale-video': '/generate/upscale-video',
  'lip-sync': '/generate/lip-sync',
  'arkx-health': '/generate/arkx-health',
  dracin: '/generate/dracin',
  'affiliate-automation': '/generate/affiliate-automation',
  clipper: '/tools/clipper',
  'watermark-remover': '/generate/watermark-remover',
  'metadata-cleaner': '/tools/metadata-cleaner',
  faceless: '/generate/faceless',
  'motion-grafis': '/generate/motion-grafis',
}

export interface ActiveTask {
  id: string
  taskId: string
  roomId: string
  nodeId?: string
  token: string
  model: string
  prompt: string
  startedAt: number
  page: GenerationPage
  provider?: string
  /** Hanya indikator sesi berjalan; tidak bisa di-resume setelah reload. */
  ephemeral?: boolean
}

export interface CompletedResult {
  id: string
  url: string
  prompt: string
  date: string
  page: GenerationPage
  kind?: GenerationKind
  provider?: string
  model?: string
  ratio?: string
  duration?: number
  credits?: number
  inputImageUrl?: string
  taskUrl?: string  // Open on provider website (e.g. Roboneo task page for watermark-free download)
}

export interface LogEntry {
  /** Dipakai UI log sebagai "HH:MM:SS" (kompatibel dengan data lama). */
  time: string
  /** Timestamp epoch untuk sorting & "x menit lalu" — `time` bukan tanggal valid. */
  at?: number
  msg: string
  level: LogLevel
  provider?: string
  step?: string
}

function readJson<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback }
  catch { return fallback }
}

function writeJson(key: string, value: any) {
  localStorage.setItem(key, JSON.stringify(value))
}

export function getActiveTasks(): ActiveTask[] { return readJson(ACTIVE_KEY, []) }
function saveActiveTasks(t: ActiveTask[]) { writeJson(ACTIVE_KEY, t) }

export function addActiveTask(task: ActiveTask) {
  const t = getActiveTasks(); t.push(task); saveActiveTasks(t)
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
}

// ── Registry abort proses generate di halaman ─────────────────────────────
// Satu-satunya jalur stop paksa adalah Settings → End Task. Pindah menu/tab
// TIDAK meng-abort apa pun: halaman tetap mount (keep-alive) dan controller
// di sini hanya di-abort oleh forceStopGenerationTask(All).
const _generationControllers = new Map<string, AbortController>()
const _stoppedGenerations = new Set<string>()

export class GenerationStoppedError extends Error {
  constructor() {
    super('Dihentikan paksa lewat Settings (End Task)')
    this.name = 'GenerationStoppedError'
  }
}

export function registerGenerationController(taskId: string): AbortSignal {
  let ctrl = _generationControllers.get(taskId)
  if (!ctrl) {
    ctrl = new AbortController()
    _generationControllers.set(taskId, ctrl)
    if (_stoppedGenerations.has(taskId)) ctrl.abort()
  }
  return ctrl.signal
}

export function getGenerationSignal(taskId: string | null | undefined): AbortSignal | undefined {
  if (!taskId) return undefined
  return registerGenerationController(taskId)
}

export function isGenerationStopped(taskId: string | null | undefined): boolean {
  return !!taskId && (_stoppedGenerations.has(taskId) || !!_generationControllers.get(taskId)?.signal.aborted)
}

export function throwIfGenerationStopped(taskId: string | null | undefined): void {
  if (isGenerationStopped(taskId)) throw new GenerationStoppedError()
}

/** End Task: abort proses terdaftar + hapus dari daftar aktif. */
export function forceStopGenerationTask(taskId: string): boolean {
  const ctrl = _generationControllers.get(taskId)
  const tasks = getActiveTasks()
  const listed = tasks.some((t) => t.taskId === taskId)
  _stoppedGenerations.add(taskId)
  if (ctrl && !ctrl.signal.aborted) ctrl.abort()
  // Entri task upstream (resume) dan entri sesi halaman adalah proses yang
  // sama; End Task pada salah satunya harus menghentikan loop halaman itu.
  const page = tasks.find((t) => t.taskId === taskId)?.page
  if (page) {
    for (const t of tasks) {
      if (t.page !== page || t.taskId === taskId) continue
      _stoppedGenerations.add(t.taskId)
      const c = _generationControllers.get(t.taskId)
      if (c && !c.signal.aborted) c.abort()
    }
  }
  saveActiveTasks(getActiveTasks().filter((t) => t.taskId !== taskId))
  addBgLog(`⛔ End Task: proses ${taskId.slice(0, 24)} dihentikan paksa`, 'error')
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
  return !!ctrl || listed
}

export function forceStopAllGenerationTasks(): number {
  const ids = new Set<string>([
    ..._generationControllers.keys(),
    ...getActiveTasks().map((t) => t.taskId),
  ])
  for (const id of ids) {
    _stoppedGenerations.add(id)
    const ctrl = _generationControllers.get(id)
    if (ctrl && !ctrl.signal.aborted) ctrl.abort()
  }
  saveActiveTasks([])
  if (ids.size) addBgLog(`⛔ End Task: ${ids.size} proses dihentikan paksa`, 'error')
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
  return ids.size
}

/**
 * Daftarkan proses generasi halaman mana pun ke panel header. Task ini
 * "ephemeral": hanya penanda sesi berjalan, tidak di-resume setelah reload.
 * Selalu pasangkan dengan removeActiveTask() di finally.
 */
export function startGenerationTask(input: {
  page: GenerationPage
  model: string
  prompt?: string
  provider?: string
}): string {
  const taskId = `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  addActiveTask({
    id: taskId,
    taskId,
    roomId: '',
    token: '',
    model: input.model,
    prompt: input.prompt || '',
    startedAt: Date.now(),
    page: input.page,
    provider: input.provider,
    ephemeral: true,
  })
  registerGenerationController(taskId)
  return taskId
}

export function removeActiveTask(taskId: string) {
  saveActiveTasks(getActiveTasks().filter((t) => t.taskId !== taskId))
  _generationControllers.delete(taskId)
  _stoppedGenerations.delete(taskId)
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
}

function isBlobUrl(url?: string | null): boolean {
  return !!url && url.startsWith('blob:')
}

function isPersistableUrl(url?: string | null): boolean {
  return !!url && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('/'))
}

export function getResults(): CompletedResult[] {
  const raw = readJson(RESULTS_KEY, [] as CompletedResult[])
  if (!Array.isArray(raw)) return []
  // Keep all results — blob URLs are restored from IndexedDB by restoreIdbVideos()
  return raw.filter((r) => r && r.url)
}

/**
 * Restore dead blob URLs from IndexedDB.
 * MUST be called BEFORE React renders (in main.tsx, before createRoot).
 * After a page reload, blob: URLs are dead. This replaces them with
 * fresh blob URLs by loading the actual video data from IndexedDB.
 */
export async function restoreIdbVideos(): Promise<void> {
  // Task ephemeral tidak punya data untuk resume — buang setelah reload
  // supaya panel Generasi tidak menampilkan proses yang sudah mati.
  const live = readJson(ACTIVE_KEY, [] as ActiveTask[])
  const resumable = live.filter((t) => !t.ephemeral)
  if (resumable.length !== live.length) writeJson(ACTIVE_KEY, resumable)

  const raw = readJson(RESULTS_KEY, [] as CompletedResult[])
  if (!raw.length) return
  const restored: CompletedResult[] = []
  let mutated = false
  for (const r of raw) {
    if (!r || !r.url) { mutated = true; continue }
    // Only restore blob: URLs that are dead (after reload they always are)
    if (r.url.startsWith('blob:')) {
      try {
        const blob = await loadVideoBlob(r.id)
        if (blob) {
          restored.push({ ...r, url: URL.createObjectURL(blob) })
          continue
        }
      } catch {}
      // No IndexedDB backup — this result is dead, remove it
      mutated = true
      continue
    }
    restored.push(r)
  }
  if (mutated) {
    try { saveResults(restored) } catch {}
  }
}
function saveResults(r: CompletedResult[]) { writeJson(RESULTS_KEY, r.slice(0, 50)) }

export function addResult(result: CompletedResult, options?: { notify?: boolean }) {
  const clean: CompletedResult = { ...result }
  if (!clean.kind) clean.kind = GENERATION_PAGE_KIND[clean.page]
  if (clean.inputImageUrl && !isPersistableUrl(clean.inputImageUrl)) {
    delete (clean as any).inputImageUrl
  }

  const r = readJson(RESULTS_KEY, [] as CompletedResult[])
  // Satu video bisa dilaporkan dua kali (poll halaman + poll background).
  // Simpan sekali saja supaya galeri tidak menampilkan hasil dobel.
  if (r.some((x) => x.id === clean.id && x.url === clean.url)) return

  if (isBlobUrl(clean.url)) {
    // Blob URL — save to IndexedDB for persistence across reloads
    fetch(clean.url)
      .then((res) => res.blob())
      .then((blob) => saveVideoBlob(clean.id, blob))
      .then(() => console.log('[backgroundTasks] Video saved to IndexedDB:', clean.id))
      .catch((e) => console.warn('[backgroundTasks] IndexedDB save failed:', e))
  }

  r.unshift(clean); saveResults(r)
  bumpCounter('success', clean.credits || 0)

  // Hasil baru harus langsung terlihat di panel Generasi header — listener
  // hanya mendengarkan event ini, bukan perubahan localStorage.
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
  if (options?.notify !== false) notifyResultReady(clean)
}

export function clearResults() {
  localStorage.removeItem(RESULTS_KEY)
  localStorage.removeItem(COUNTERS_KEY)
}

// ── Resume yang gagal ──────────────────────────────────────────────────────
// Job yang dilanjutkan setelah tab ditutup bisa gagal (kunci server ditolak,
// job kedaluwarsa, dsb). Kegagalan itu harus TERLIHAT: tanpa ini job hanya
// hilang dari daftar resume dan user mengira hasilnya masih diproses.
const RESUME_FAILURES_KEY = 'arkxmotion_resume_failures'

export interface ResumeFailure {
  /** jobId provider — dipakai untuk menghapus entri saat job diulang. */
  id: string
  provider: string
  page: GenerationPage
  model?: string
  prompt?: string
  error: string
  at: number
}

export function getResumeFailures(): ResumeFailure[] {
  const raw = readJson(RESUME_FAILURES_KEY, [] as ResumeFailure[])
  return Array.isArray(raw) ? raw.filter((f) => f && f.id && f.error) : []
}

export function addResumeFailure(failure: ResumeFailure) {
  const list = getResumeFailures().filter((f) => f.id !== failure.id)
  list.unshift(failure)
  writeJson(RESUME_FAILURES_KEY, list.slice(0, 10))
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
}

export function dismissResumeFailure(id: string) {
  writeJson(RESUME_FAILURES_KEY, getResumeFailures().filter((f) => f.id !== id))
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
}

export function clearResumeFailures() {
  localStorage.removeItem(RESUME_FAILURES_KEY)
  window.dispatchEvent(new Event('arkxmotion-tasks-changed'))
}

export function removeResult(id: string) {
  const results = getResults().filter(r => r.id !== id)
  saveResults(results)
  deleteVideoBlob(id).catch(() => {})
}

export function updateResult(id: string, updates: Partial<CompletedResult>) {
  const results = getResults()
  const idx = results.findIndex(r => r.id === id)
  if (idx !== -1) {
    results[idx] = { ...results[idx], ...updates }
    saveResults(results)
  }
}

export function persistResultToR2(id: string, url: string) {
  if (!url || url.includes('r2.dev') || url.includes('catbox.moe') || url.startsWith('blob:') ) return
  import('@/lib/cdn').then(({ uploadToCdn }) => {
    uploadToCdn(url, `persist-${id}.mp4`).then((res) => {
      if (res.ok && res.url) {
        updateResult(id, { url: res.url })
      }
    }).catch(() => {
      // R2 failed — fallback: save video blob to IndexedDB
      fetch(url).then(r => r.blob()).then(blob => saveVideoBlob(id, blob)).then(() => {
        console.log("[backgroundTasks] R2 fallback: saved to IndexedDB:", id)
      }).catch(() => {})
    })
  }).catch(() => {
    fetch(url).then(r => r.blob()).then(blob => saveVideoBlob(id, blob)).then(() => {
      console.log("[backgroundTasks] R2 fallback: saved to IndexedDB:", id)
    }).catch(() => {})
  })
}

export function getLogs(): LogEntry[] { return readJson(LOGS_KEY, []) }

export function addBgLog(msg: string, level: LogLevel = 'info', provider?: string, step?: string) {
  const logs = getLogs()
  const now = new Date()
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
  logs.push({ time, at: now.getTime(), msg, level, provider, step })
  writeJson(LOGS_KEY, logs.slice(-300))
  if (level === 'error' && msg.includes('Error:')) bumpCounter('failure')
}

export function clearLogs() { localStorage.removeItem(LOGS_KEY) }

export function clearAllTasks() {
  localStorage.removeItem(ACTIVE_KEY)
  localStorage.removeItem(RESULTS_KEY)
  localStorage.removeItem(LOGS_KEY)
  localStorage.removeItem(COUNTERS_KEY)
}
