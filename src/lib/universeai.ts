// ARKX Studio — server-managed only. Browser never sees the operator API
// key; relay /api/public/universeai injects it after wallet charge ticket
// checks (pola yang sama dengan ARKX Drghi di src/lib/dirghi.ts).
import { relayAuthHeaders, SERVER_KEY } from './providerServerKey.js'
import { isUniverseAiComboDisabledClient, universeAiEffectivePrice } from './effectivePricing.js'
import { pickUniverseAiTaskIds } from '../../shared/universeaiTaskId.js'
import {
  UNIVERSEAI_MODELS,
  getUniverseAiPrice,
  universeAiCatalogEntriesByKind as specCatalogEntriesByKind,
  type UniverseAiCatalogEntry,
  parseUniverseAiModelValue,
  universeAiComboKey,
  universeAiModeDurations,
  type UniverseAiModeSpec,
  type UniverseAiModelSpec,
} from '../../shared/universeaiSpec.js'

const UNIVERSEAI_PROXY = '/api/public/universeai'
export const UNIVERSEAI_POLL_INTERVAL_MS = 8000

export interface UniverseAiParsed {
  spec: UniverseAiModelSpec
  mode: UniverseAiModeSpec
  apiModel: string
  modeValue: string
}

/** Parse nilai model UI `ua:<apiModel>:<mode>` dari constants.ts. */
export function getUniverseAiParsed(value: string | undefined): UniverseAiParsed | null {
  if (!value) return null
  const parsed = parseUniverseAiModelValue(value)
  if (!parsed) return null
  return { spec: parsed.spec, mode: parsed.mode, apiModel: parsed.spec.id, modeValue: parsed.mode.value }
}

export interface UniverseAiPayloadInput {
  prompt?: string
  imageUrls?: string[]
  /** Link video referensi (mode video-to-video/motion/r2v/extend/upscale). */
  videoUrl?: string
  /** Link audio referensi (mode cover). */
  audioUrl?: string
  lyrics?: string
  instrumental?: boolean
  title?: string
  style?: string
  aspectRatio?: string
  /** Durasi numerik pilihan UI (detik) — dicocokkan ke combo katalog. */
  duration?: number
  resolution?: string
}

export interface UniverseAiBuiltPayload {
  payload: Record<string, unknown>
  comboKey: string
  price: number
}

/**
 * Susun body POST /generate relay + validasi per katalog.
 * Dipanggil SEBELUM wallet dipotong supaya kesalahan input tidak memotong saldo.
 */
export function buildUniverseAiPayload(parsed: UniverseAiParsed, input: UniverseAiPayloadInput): UniverseAiBuiltPayload {
  const { spec, mode } = parsed
  const prompt = (input.prompt || '').trim()
  const images = (input.imageUrls || []).filter(Boolean)
  if (mode.promptRequired && !prompt) throw new Error('Prompt wajib diisi')
  if (prompt.length > spec.promptMax) {
    throw new Error(`Prompt maksimal ${spec.promptMax} karakter (saat ini ${prompt.length})`)
  }
  if (images.length < mode.minImages || images.length > mode.maxImages) {
    throw new Error(`${spec.name} mode ${mode.label} membutuhkan ${mode.minImages}-${mode.maxImages} foto (diterima ${images.length})`)
  }
  const video = (input.videoUrl || '').trim()
  if (mode.video === 'required' && !video) {
    throw new Error(`${spec.name} mode ${mode.label} membutuhkan 1 video referensi`)
  }
  if (mode.video == null && video) {
    throw new Error(`${spec.name} mode ${mode.label} tidak menerima video referensi`)
  }
  const audio = (input.audioUrl || '').trim()
  if (mode.audio === 'required' && !audio) {
    throw new Error(`${spec.name} mode ${mode.label} membutuhkan 1 file audio referensi`)
  }
  if (mode.audio == null && audio) {
    throw new Error(`${spec.name} mode ${mode.label} tidak menerima audio referensi`)
  }
  const lyrics = (input.lyrics || '').trim()
  if (lyrics && !spec.music?.lyrics) throw new Error(`${spec.name} tidak menerima lirik`)
  if (lyrics.length > (spec.music?.lyricsMax ?? 5000)) {
    throw new Error(`Lirik maksimal ${spec.music?.lyricsMax ?? 5000} karakter`)
  }
  const title = (input.title || '').trim()
  if (title && !spec.music?.title) throw new Error(`${spec.name} tidak menerima judul`)
  const style = (input.style || '').trim()
  if (style && !spec.music?.styleMax) throw new Error(`${spec.name} tidak menerima style`)
  if (style.length > (spec.music?.styleMax ?? 200)) {
    throw new Error(`Style maksimal ${spec.music?.styleMax ?? 200} karakter`)
  }
  const aspectAutoOnlyPre = (spec.aspects.length === 1 && spec.aspects[0] === 'auto') || mode.aspectUsed === false
  const aspect = aspectAutoOnlyPre ? 'auto' : (input.aspectRatio || spec.defaults.aspect)
  if (!aspectAutoOnlyPre && spec.aspects.length > 0 && !spec.aspects.includes(aspect)) {
    throw new Error(`Aspek ${aspect} tidak didukung ${spec.name} (pilihan: ${spec.aspects.join(', ')})`)
  }

  const combos = spec.prices.filter((p) => p.mode === mode.value)
  const wantedDuration = input.duration != null
    ? combos.find((c) => Number.parseInt(c.duration, 10) === input.duration && (!input.resolution || c.resolution === input.resolution))
    : undefined
  const wantedResolution = input.resolution
    ? combos.find((c) => c.resolution === input.resolution && (wantedDuration ? c.duration === wantedDuration.duration : true))
    : undefined
  const combo = wantedDuration || wantedResolution
    || combos.find((c) => c.duration === spec.defaults.duration && c.resolution === spec.defaults.resolution)
    || combos[0]
  if (!combo) throw new Error(`Kombinasi ${spec.name} mode ${mode.label} tidak tersedia`)
  if (input.duration != null && Number.parseInt(combo.duration, 10) !== input.duration) {
    throw new Error(`Durasi ${spec.name} mode ${mode.label} harus ${universeAiModeDurations(spec, mode).join('/')} detik`)
  }

  const payload: Record<string, unknown> = {
    model: spec.id,
    mode: mode.value,
  }
  if (combo.resolution) payload.resolution = combo.resolution
  if (prompt) payload.prompt = prompt
  if (!aspectAutoOnlyPre && spec.aspects.length > 0) payload.aspect = aspect
  if (images.length) payload.images = images
  if (video) payload.video = video
  if (audio) payload.audio = audio
  if (lyrics) payload.lyrics = lyrics
  if (typeof input.instrumental === 'boolean' && spec.music?.lyrics) payload.instrumental = input.instrumental
  if (title) payload.title = title
  if (style) payload.style = style
  if (spec.sendDuration && combo.duration) payload.duration = combo.duration

  const comboKey = universeAiComboKey(spec.id, mode.value, combo.duration, combo.resolution)
  return {
    payload,
    comboKey,
    price: universeAiEffectivePrice(comboKey, combo.price),
  }
}

export function formatUniverseAiRupiah(value: number): string {
  return `Rp ${Math.round(value).toLocaleString('id-ID')}`
}

/** Harga combo persis (untuk tampilan sebelum generate). */
export function universeAiComboPrice(apiModel: string, mode: string, duration: string, resolution: string): number | null {
  const base = getUniverseAiPrice(apiModel, mode, duration, resolution)
  if (base == null) return null
  return universeAiEffectivePrice(universeAiComboKey(apiModel, mode, duration, resolution), base)
}

export { UNIVERSEAI_MODELS }

/**
 * Entri katalog dengan harga efektif sinkron API + combo disabled dibuang.
 * Entri yang semua combo-nya disabled tidak tampil sama sekali.
 */
export function universeAiCatalogEntriesByKind(kind: 'video' | 'image' | 'audio'): UniverseAiCatalogEntry[] {
  return specCatalogEntriesByKind(kind)
    .map((e) => {
      const combos = e.combos
        .filter((c) => !isUniverseAiComboDisabledClient(universeAiComboKey(e.apiModel, c.mode, c.duration, c.resolution)))
        .map((c) => ({ ...c, price: universeAiEffectivePrice(universeAiComboKey(e.apiModel, c.mode, c.duration, c.resolution), c.price) }))
      return { ...e, combos, minPrice: combos.length ? Math.min(...combos.map((c) => c.price)) : e.minPrice }
    })
    .filter((e) => e.combos.length > 0)
}

export interface UniverseAiBalance {
  ok: boolean
  creditsAvailable?: boolean
  maxConcurrent?: number
  error?: string
}

export async function fetchUniverseAiBalance(): Promise<UniverseAiBalance> {
  try {
    const res = await fetch(`${UNIVERSEAI_PROXY}/balance`, { headers: relayAuthHeaders(SERVER_KEY) })
    const data = await res.json().catch(() => null)
    if (!res.ok || data?.success === false) {
      return { ok: false, error: data?.error || `HTTP ${res.status}` }
    }
    return {
      ok: true,
      creditsAvailable: typeof data.credits_available === 'boolean' ? data.credits_available : undefined,
      maxConcurrent: Number(data.max_concurrent) || undefined,
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Gagal cek saldo ARKX Studio' }
  }
}

export class UniverseAiSubmitError extends Error {
  readonly status: number
  readonly code?: string
  /** True only when upstream definitely rejected before creating a task. */
  readonly beforeTask: boolean
  constructor(status: number, message: string, code?: string, beforeTask = false) {
    super(message)
    this.name = 'UniverseAiSubmitError'
    this.status = status
    this.code = code
    this.beforeTask = beforeTask
  }
}

export class UniverseAiJobFailed extends Error {
  readonly taskId: string
  readonly code?: string
  constructor(taskId: string, message: string, code?: string) {
    super(message)
    this.name = 'UniverseAiJobFailed'
    this.taskId = taskId
    this.code = code
  }
}

export class UniverseAiMonitoringInterrupted extends Error {
  readonly taskId: string
  constructor(taskId: string, message: string) {
    super(message)
    this.name = 'UniverseAiMonitoringInterrupted'
    this.taskId = taskId
  }
}

export function universeAiErrorMessage(status: number, data: any): string {
  const code = String(data?.code || '')
  const upstream = typeof data?.error === 'string' ? data.error : data?.error?.message || data?.message
  if (status === 401 || status === 403 || code === 'INVALID_KEY' || code === 'ACCESS_SUSPENDED') {
    return upstream || 'Akses ARKX Studio milik server ditolak — hubungi admin.'
  }
  if (status === 402 || code === 'INSUFFICIENT_BALANCE') return upstream || 'Saldo ARKX Studio milik server tidak cukup — hubungi admin.'
  if (status === 404 || code === 'MODEL_NOT_FOUND') return upstream || 'Model ARKX Studio tidak ditemukan / sedang maintenance.'
  if (status === 429) return upstream || 'Antrean ARKX Studio penuh — coba lagi sebentar.'
  return upstream || `ARKX Studio HTTP ${status}`
}

export interface UniverseAiSubmitResult {
  taskId: string
  /** Id lain dari respons yang sama (dicoba bila polling menolak id utama). */
  altTaskIds?: string[]
  costRupiah?: number
}

export function parseUniverseAiSubmit(status: number, data: any): UniverseAiSubmitResult {
  // Sama dengan server: id tugas berprioritas, id alternatif disimpan.
  const ids = pickUniverseAiTaskIds(data)
  const taskId = ids[0]
  if (status >= 200 && status < 300 && data?.success === true && taskId) {
    const altFromServer = Array.isArray(data?.alt_task_ids)
      ? data.alt_task_ids.map((x: unknown) => String(x)).filter((x: string) => x && x !== taskId)
      : []
    const altTaskIds = [...new Set([...altFromServer, ...ids.slice(1)])].slice(0, 4)
    return {
      taskId: String(taskId),
      ...(altTaskIds.length ? { altTaskIds } : {}),
      costRupiah: typeof data?.cost_rupiah === 'number' ? data.cost_rupiah : undefined,
    }
  }
  const code = data?.code ? String(data.code) : undefined
  const beforeTask = [400, 401, 402, 403, 404, 409, 422, 429].includes(status) || data?.success === false
  throw new UniverseAiSubmitError(status, universeAiErrorMessage(status, data), code, beforeTask)
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function buatIdempotencyKey(): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '')
    : Math.random().toString(36).slice(2, 18)
  return `arkx-${Date.now()}-${rand}`.slice(0, 64)
}

export async function submitUniverseAiGeneration(
  payload: Record<string, unknown>,
  chargeId?: number | null,
  opts: { concurrencyRetries?: number; retryDelayMs?: number; idempotencyKey?: string } = {},
): Promise<UniverseAiSubmitResult> {
  const retries = Math.max(0, Math.min(5, opts.concurrencyRetries ?? 2))
  // Satu kunci per submit: retry 429 sesudahnya memakai kunci yang sama,
  // jadi tidak pernah dobel potong saldo upstream.
  const idempotencyKey = opts.idempotencyKey || buatIdempotencyKey()
  for (let attempt = 0; ; attempt++) {
    let res: Response
    let data: any
    try {
      res = await fetch(`${UNIVERSEAI_PROXY}/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
          ...relayAuthHeaders(SERVER_KEY, chargeId),
        },
        body: JSON.stringify(payload),
      })
      data = await res.json().catch(() => null)
    } catch (err: any) {
      throw new UniverseAiSubmitError(0, `Koneksi ARKX Studio terputus saat submit: ${err?.message || err}`, undefined, false)
    }
    try {
      return parseUniverseAiSubmit(res.status, data)
    } catch (err) {
      if (err instanceof UniverseAiSubmitError && res.status === 429 && attempt < retries) {
        await sleep(Math.max(2000, opts.retryDelayMs ?? 15000))
        continue
      }
      throw err
    }
  }
}

export interface UniverseAiPollOptions {
  onLog?: (msg: string, level?: string) => void
  onStatus?: (text: string, pct: number) => void
  intervalMs?: number
  maxTotalMs?: number
  signal?: AbortSignal
  /** Id pengganti yang dicoba bila id utama ditolak upstream (400/404). */
  altTaskIds?: string[]
  /** Hanya untuk test: mengganti timer asli agar fase indeks awal bisa
   *  disimulasikan tanpa menunggu menit sungguhan. */
  sleep?: (ms: number) => Promise<void>
}

export type UniverseAiTaskVerdict =
  | { kind: 'processing' }
  | { kind: 'success'; url: string }
  | { kind: 'failed'; code?: string; message: string }
  | { kind: 'unknown' }

export function parseUniverseAiTask(data: any): UniverseAiTaskVerdict {
  const t = data?.data && typeof data.data === 'object' && ('status' in data.data || 'output_url' in data.data)
    ? data.data
    : data
  const status = String(t?.status || '').toLowerCase()
  // Relay meneruskan status upstream apa adanya. Selain 'succeeded', upstream
  // juga bisa menjawab 'completed'/'done'/'success' — semua harus dianggap
  // selesai bila output_url ada. output_url yang sudah ada tanpa status
  // final ikut diterima supaya generate tidak nyangkut "memproses" selamanya.
  const STATUS_SELESAI = ['succeeded', 'completed', 'complete', 'done', 'success', 'finished', 'ready']
  // Kedaluwarsa tanpa URL hasil = gagal terminal, dicek sebelum cabang
  // sukses agar status 'succeeded' + output_expired tidak jadi 'unknown'
  // yang berputar sampai batas polling.
  if (t.output_expired === true && !t.output_url
    && !['failed', 'error', 'cancelled', 'canceled', 'processing', 'queued', 'pending'].includes(status)) {
    return { kind: 'failed', code: 'OUTPUT_EXPIRED', message: 'Hasil ARKX Studio sudah kedaluwarsa sebelum sempat diunduh — saldo kembali.' }
  }
  if (STATUS_SELESAI.includes(status) || (t.output_url && status !== 'failed' && status !== 'processing' && status !== 'queued' && status !== 'pending')) {
    return t.output_url ? { kind: 'success', url: String(t.output_url) } : { kind: 'unknown' }
  }
  if (status === 'processing' || status === 'queued' || status === 'pending') return { kind: 'processing' }
  if (status === 'failed' || status === 'error' || status === 'cancelled' || status === 'canceled') {
    const code = t.error_code ? String(t.error_code) : undefined
    const messages: Record<string, string> = {
      CONTENT_POLICY: 'Konten ditolak moderasi ARKX Studio — revisi prompt/foto, saldo kembali.',
      GENERATION_FAILED: 'Generate ARKX Studio gagal di server model — saldo kembali.',
    }
    return { kind: 'failed', code, message: (code && messages[code]) || (typeof t.error === 'string' && t.error) || 'Job ARKX Studio gagal.' }
  }
  return { kind: 'unknown' }
}

/** output_url yang menunjuk endpoint API (perlu Authorization) → unduh via relay jadi blob URL. */
async function materializeOutputUrl(taskId: string, url: string): Promise<string> {
  if (!url.includes('api.universeai.id')) return url
  const res = await fetch(`${UNIVERSEAI_PROXY}/output/${encodeURIComponent(taskId)}`, {
    headers: relayAuthHeaders(SERVER_KEY),
  })
  if (!res.ok) throw new UniverseAiMonitoringInterrupted(taskId, `Gagal mengunduh hasil ARKX Studio (HTTP ${res.status})`)
  const blob = await res.blob()
  return URL.createObjectURL(blob)
}

export async function pollUniverseAiStatus(taskId: string, opts: UniverseAiPollOptions = {}): Promise<{ url: string }> {
  const tunggu = opts.sleep ?? sleep
  const intervalMs = Math.max(3000, opts.intervalMs ?? UNIVERSEAI_POLL_INTERVAL_MS)
  // Batas tunggu indeks upstream: lookup task di provider bisa blackout
  // 4–22 menit pada task nyata (a8a73cf8: ±4 mnt; f71464e2: ±22 mnt;
  // 82b20b92: ±19 mnt — anggaran lama 90×±10 dtk ≈17 mnt habis duluan
  // sebelum task-nya sendiri selesai). 180×±10 dtk ≈31 mnt menutup
  // blackout terburuk yang teramati dengan margin; default maxTotalMs
  // dinaikkan ke 45 mnt agar jam dinding tidak memotong anggaran ini.
  const TIDAK_TERINDEKS_MAKS = 180
  const maxTotalMs = opts.maxTotalMs ?? 45 * 60 * 1000
  const maxAttempts = Math.ceil(maxTotalMs / intervalMs) + 1
  const started = Date.now()
  if (typeof window !== 'undefined') {
    void import('./jobTracking').then(({ trackGenerationJob }) =>
      trackGenerationJob({ provider: 'universeai', jobId: taskId, credentialSource: 'server' })).catch(() => {})
  }
  let transient = 0
  let keyMiss = 0
  let notIndexedMiss = 0
  let sudahPollingLancar = false
  // Id tugas bisa lebih dari satu di respons submit. Bila upstream menolak id
  // utama (400/401/403/404), coba id alternatif sebelum menyerah.
  let activeId = taskId
  const alternates = [...new Set(opts.altTaskIds || [])].filter((id) => id && id !== activeId)
  const batasPercobaan = () => {
    const hitunganPercobaan = attempt
    return hitunganPercobaan > maxAttempts
  }
  let attempt = 0
  while (!batasPercobaan()) {
    attempt += 1
    if (opts.signal?.aborted) throw new Error('Dihentikan paksa lewat Settings (End Task)')
    if (attempt > 1) await tunggu(intervalMs)
    if (opts.signal?.aborted) throw new Error('Dihentikan paksa lewat Settings (End Task)')
    if (Date.now() - started > maxTotalMs) break
    let res: Response
    let data: any
    try {
      res = await fetch(`${UNIVERSEAI_PROXY}/status/${encodeURIComponent(activeId)}`, {
        headers: relayAuthHeaders(SERVER_KEY),
        signal: opts.signal,
      })
      data = await res.json().catch(() => null)
    } catch (err: any) {
      if (opts.signal?.aborted) throw new Error('Dihentikan paksa lewat Settings (End Task)')
      transient++
      opts.onLog?.(`Poll ARKX Studio #${attempt}: ${err?.message || 'koneksi terputus'}`, 'warn')
      if (transient >= 8) break
      continue
    }
    const detail = universeAiErrorMessage(res.status, data)
    // Token app berumur 15 menit: job panjang sering melewatinya di tengah
    // polling. Relay menolak tanpa identitas — refresh lalu LANJUTKAN, jangan
    // putuskan pemantauan (job upstream tetap berjalan).
    if (res.status === 401 && /hanya untuk member yang login|member login|login dulu/i.test(detail)) {
      keyMiss++
      opts.onLog?.(`Poll ARKX Studio #${attempt}: sesi app berakhir di tengah jalan — menyegarkan token lalu lanjut`, 'warn')
      if (keyMiss >= 4) break
      try {
        const { useAuthStore } = await import('../stores/authStore.js')
        await useAuthStore.getState().refresh()
      } catch { /* percobaan pollen berikutnya tetap mencoba */ }
      continue
    }
    if (!res.ok && [400, 401, 403, 404].includes(res.status) && alternates.length > 0) {
      const next = alternates.shift()!
      opts.onLog?.(
        `Poll ARKX Studio #${attempt}: id ${activeId.slice(0, 12)}… ditolak (HTTP ${res.status}${detail ? ` — ${detail}` : ''}); coba id alternatif ${next.slice(0, 12)}…`,
        'warn',
      )
      activeId = next
      continue
    }
    if (res.status === 404 || res.status === 401 || res.status === 403) {
      throw new UniverseAiMonitoringInterrupted(taskId, detail)
    }
    if (!res.ok) {
      // "API Key not found" (400) sesaat setelah submit adalah gejala task
      // yang belum terindeks di bawah key yang sama / lookup task upstream
      // yang belum konsisten. Dokumen upstream: error sementara harus
      // diulang 10–20 detik kemudian, task tetap berjalan. Jadi 400 bernada
      // key/task ini diperlakukan sementara dengan anggaran sendiri (bukan
      // transient jaringan) dan jeda lebih panjang sebelum percobaan lagi.
      const notIndexedYet = res.status === 400 && /api key not found|task not found|not_found/i.test(detail)
      if (notIndexedYet) {
        // Task yang baru dibuat kadang belum bisa dilookup upstream selama
        // puluhan detik. Ini bukan kegagalan generate: jangan habiskan
        // anggaran percobaan normal, jangan spam log, dan izinkan jendela
        // indeks awal yang lebih panjang selama total polling masih wajar.
        notIndexedMiss += 1
        // Status UI selalu diperbarui (max ~18 dtk sekali, bukan spam);
        // baris lognya saja yang jarang. Berlaku juga sesudah polling sempat
        // lancar, supaya rentetan 400 tidak terlihat beku di layar.
        opts.onStatus?.('Menunggu task terindeks di ARKX Studio...', Math.min(25, 5 + notIndexedMiss))
        const bolehLog = notIndexedMiss === 1 || notIndexedMiss % 6 === 0
        if (bolehLog) {
          opts.onLog?.(
            `Poll ARKX Studio: task belum terindeks upstream — menunggu indeksnya muncul (${notIndexedMiss}/${TIDAK_TERINDEKS_MAKS})`,
            'warn',
          )
        }
        if (notIndexedMiss >= TIDAK_TERINDEKS_MAKS) break
        // Jangan konsumsi attempt normal untuk penundaan indeks awal. Jeda
        // 10 detik cukup untuk lookup upstream yang belum konsisten, tanpa
        // membanjiri relay/UI.
        attempt -= 1
        await tunggu(Math.max(intervalMs, 10000))
        continue
      }
      transient++
      // Sertakan pesan upstream bila ada supaya tidak buta seperti dulu.
      opts.onLog?.(`Poll ARKX Studio #${attempt}: HTTP ${res.status}${detail && detail !== `ARKX Studio HTTP ${res.status}` ? ` — ${detail}` : ''}`, 'warn')
      if (transient >= 8) break
      continue
    }
    // Respons HTTP sukses menandai polling sudah melewati fase indeks awal.
    // notIndexedMiss TIDAK direset hanya karena satu respons sukses: 400
    // sesekali sesudahnya tetap memakai anggaran yang sama dan berhenti
    // pada TIDAK_TERINDEKS_MAKS, bukan berputar sampai maxTotalMs habis.
    sudahPollingLancar = true
    keyMiss = 0
    transient = 0
    const verdict = parseUniverseAiTask(data)
    // Baris generation_job tercatat dengan ID utama (taskId). Bila polling
    // akhirnya memakai ID alternatif, baris utama WAJIB ikut ditandai
    // terminal — kalau hanya ID aktif yang ditandai, PATCH-nya 404 dan
    // baris utama nyangkut pending sampai worker mem-failed-kannya.
    const tandaiTerminal = (status: 'done' | 'failed', resultUrl?: string, error?: string) => {
      if (typeof window === 'undefined') return
      void import('./jobTracking').then(({ finishGenerationJob }) => {
        const ids = [...new Set([taskId, activeId])]
        for (const id of ids) {
          void finishGenerationJob({ provider: 'universeai', jobId: id, status, resultUrl, error }).catch(() => {})
        }
      }).catch(() => {})
    }
    if (verdict.kind === 'success') {
      const url = await materializeOutputUrl(activeId, verdict.url)
      tandaiTerminal('done', url)
      opts.onStatus?.('Done!', 100)
      return { url }
    }
    if (verdict.kind === 'failed') {
      tandaiTerminal('failed', undefined, verdict.message)
      throw new UniverseAiJobFailed(activeId, verdict.message, verdict.code)
    }
    opts.onStatus?.('Memproses di ARKX Studio...', Math.min(95, 10 + attempt * 2))
    if (sudahPollingLancar && attempt % 12 === 0) opts.onLog?.('⏳ ARKX Studio masih memproses...', 'debug')
  }
  throw new UniverseAiMonitoringInterrupted(taskId, `Pemantauan ARKX Studio terputus; job ${taskId} dapat dilanjutkan.`)
}

export interface UniverseAiGenerateOptions extends UniverseAiPayloadInput, UniverseAiPollOptions {
  parsed: UniverseAiParsed
  chargeId?: number | null
  onTaskId?: (taskId: string) => void
}

export async function generateWithUniverseAi(opts: UniverseAiGenerateOptions): Promise<string> {
  const built = buildUniverseAiPayload(opts.parsed, opts)
  opts.onLog?.(`🚀 Submit ${opts.parsed.spec.name} (${formatUniverseAiRupiah(built.price)})...`, 'info')
  opts.onStatus?.(`Submit ${opts.parsed.spec.name}...`, 5)
  const submitted = await submitUniverseAiGeneration(built.payload, opts.chargeId)
  opts.onTaskId?.(submitted.taskId)
  opts.onLog?.(`✅ Job ARKX Studio dibuat ✓ ${submitted.taskId}`, 'success')
  const result = await pollUniverseAiStatus(submitted.taskId, { ...opts, altTaskIds: submitted.altTaskIds })
  opts.onLog?.('✅ Video ARKX Studio selesai ✓', 'success')
  return result.url
}
