/**
 * Kie AI — Motion Control.
 *
 * Endpoint terverifikasi dari dokumentasi resmi Kie AI dan implementasi rujukan:
 *   Kie : https://api.kie.ai/api/v1/jobs/createTask
 * Provider Emix AI dihapus 2026-12-08 (tinggal Kie AI) — model, endpoint, dan
 * cabang Emix sudah tidak ada di modul ini. Nama file/fungsi lama
 * (emixKie, proxyEmixKie, ...) sengaja dipertahankan supaya tidak mengubah
 * belasan import & path relay `/api/public/emixkie` sekaligus.
 * Kunci API milik member disimpan lokal di browser dan dikirim ke proxy server
 * milik aplikasi sebelum diteruskan ke penyedia (tidak pernah ke komponen lain).
 */
import { isServerKey, relayAuthHeaders } from './providerServerKey.js'
import { isKieRecordNotFoundError } from './providerErrorPatterns.js'
import { emixKieRequiredCredits } from './emixKiePricing'

/** Provider motion yang tersisa: hanya Kie AI (Emix dihapus 2026-12-08). */
export type EmixKieProvider = 'kie'

const STORAGE_KEY = 'arkxmotion.emixkie.keys'
const PROXY = '/api/public/emixkie'
const KIE_UPLOAD_URL = 'https://kieai.redpandaai.co/api/file-stream-upload'

/** Baca file jadi base64 tanpa prefix `data:`. */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]*;base64,/, ''))
    reader.onerror = () => reject(reader.error || new Error('Gagal membaca file'))
    reader.readAsDataURL(file)
  })
}

/** Cadangan: upload langsung dari browser ke host Kie (jalur lama). */
async function uploadFileToKieDirect(file: File, apiKey: string, folder: string): Promise<string> {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('uploadPath', folder)
  const res = await fetch(KIE_UPLOAD_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: fd,
  })
  const json: any = await res.json().catch(() => null)
  const url = String(json?.data?.downloadUrl || '')
  if (!res.ok || json?.code !== 200 || !url) {
    throw new Error(json?.msg || `Gagal upload file ke Kie AI (HTTP ${res.status})`)
  }
  return url
}

/**
 * Status transien upload proxy yang aman diulang: upload idempoten (tiap
 * percobaan membuat kunci storage baru di server), jadi mengulang tidak
 * menggandakan job/tagihan — beda dengan submit generate yang TIDAK
 * pernah di-retry di sini. 408 = body upload diputus timeout nginx,
 * 520-524 = Cloudflare gagal menjangkau origin (insiden upload video
 * Motion Control 30 Des 2026: 408 di log nginx tampil sebagai 520).
 */
const UPLOAD_TRANSIENT_STATUSES = new Set([408, 502, 503, 504, 520, 521, 522, 524])
const UPLOAD_MAX_ATTEMPTS = 3

/**
 * Upload file ke host Kie AI — URL hasil upload yang diterima API generate mereka.
 *
 * Jalur utama lewat proxy server (`/api/public/emixkie`, action `upload`):
 * banyak jaringan browser tidak menjangkau `kieai.redpandaai.co` langsung,
 * sehingga fetch browser melempar "Failed to fetch" dan memicu rotasi semua
 * key tanpa hasil. Kegagalan transien proxy (408/52x/502-504/jaringan)
 * diulang sampai 3× dengan backoff; kalau tetap gagal, jalur langsung
 * dari browser dipakai sebagai cadangan untuk kunci member.
 */
export async function uploadFileToKie(
  file: File,
  apiKey: string,
  folder: string,
  chargeId?: number | null,
  retryDelayMs = 1000,
): Promise<string> {
  let directFallback = false
  let proxyError = ''
  const body = JSON.stringify({
    action: 'upload',
    provider: 'kie',
    apiKey,
    folder,
    fileName: file.name || 'file.bin',
    mimeType: file.type || 'application/octet-stream',
    dataBase64: await fileToBase64(file),
  })
  for (let attempt = 1; attempt <= UPLOAD_MAX_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(PROXY, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(isServerKey(apiKey) ? relayAuthHeaders(apiKey, chargeId) : {}),
        },
        body,
      })
      const json: any = await res.json().catch(() => null)
      const url = String(json?.data?.downloadUrl || '')
      if (res.ok && json?.ok && url) return url
      if (UPLOAD_TRANSIENT_STATUSES.has(res.status)) {
        // Gangguan sesaat (timeout body / edge / origin): ulangi upload-nya.
        proxyError = String(json?.error || `Gagal upload file ke Kie AI (HTTP ${res.status})`)
        if (attempt < UPLOAD_MAX_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt))
          continue
        }
        directFallback = true
      } else {
        // 400 validasi / penolakan penyedia: langsung lempar supaya
        // rotasi key tetap menangani kasus auth, tanpa retry.
        proxyError = String(json?.error || `Gagal upload file ke Kie AI (HTTP ${res.status})`)
      }
    } catch {
      // Proxy tidak terjangkau sama sekali (jaringan): ulangi dulu,
      // sesudah habis baru coba jalur langsung.
      proxyError = ''
      if (attempt < UPLOAD_MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt))
        continue
      }
      directFallback = true
    }
    break
  }

  // Jalur kunci server tidak punya kunci nyata di browser — upload langsung
  // tidak mungkin, jadi jangan buang waktu mencoba sentinel sebagai Bearer.
  if (directFallback && isServerKey(apiKey)) {
    throw new Error(proxyError || 'Proxy Kie AI tidak terjangkau — coba lagi sebentar')
  }
  if (directFallback) return uploadFileToKieDirect(file, apiKey, folder)
  throw new Error(proxyError || 'Gagal upload file ke Kie AI')
}

// Tarif kredit murni tinggal di lib/emixKiePricing.ts supaya modul yang hanya
// butuh angka tarif tidak menarik seluruh klien Emix/Kie ke bundle awal.
// Re-export di sini supaya import lama tetap jalan.
export {
  EMIX_KIE_CREDITS_PER_SECOND,
  EMIX_KIE_DECLARED_SECONDS,
  type EmixKieQuality,
  emixKieRequiredCredits,
} from './emixKiePricing'

export interface EmixKieModel {
  key: string
  label: string
  provider: EmixKieProvider
  model: string
  cr: number
}

const MODELS_INTERNAL: Array<Omit<EmixKieModel, 'cr'>> = [
  { key: 'kie:kling-3.0-motion', label: 'Kling 3.0 Motion Control (Kie AI)', provider: 'kie', model: 'kling-3.0/motion-control' },
  { key: 'kie:kling-2.6-motion', label: 'Kling 2.6 Motion Control (Kie AI)', provider: 'kie', model: 'kling-2.6/motion-control' },
]

/**
 * Biaya tampilan (label dropdown) memakai tarif 720p — kualitas default.
 * Kalau user memilih 1080p, biaya aslinya dipakai di precheck/rotasi lewat
 * `emixKieRequiredCredits(model, '1080p')`, bukan angka di sini.
 */
export const EMIX_KIE_MODELS: EmixKieModel[] = MODELS_INTERNAL.map((m) => ({
  ...m,
  cr: emixKieRequiredCredits(m.model, '720p'),
}))

function readKeys(): Record<EmixKieProvider, string> {
  if (typeof window === 'undefined') return { kie: '' }
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return { kie: String(parsed.kie || '') }
  } catch {
    return { kie: '' }
  }
}

function getProviderManagerKey(provider: EmixKieProvider): string {
  if (typeof window === 'undefined') return ''
  try {
    const parsed = JSON.parse(localStorage.getItem('arkxmotion.providers') || '{}')
    const list = parsed[provider] || []
    const active = list.find((k: any) => k.status === 'active' || k.status === 'unknown')
    return String(active?.key || list[0]?.key || '').trim()
  } catch {
    return ''
  }
}

export function getEmixKieKey(provider: EmixKieProvider): string {
  return readKeys()[provider].trim() || getProviderManagerKey(provider)
}

export function saveEmixKieKey(provider: EmixKieProvider, key: string): void {
  const value = key.trim()
  const keys = readKeys()
  keys[provider] = value
  localStorage.setItem(STORAGE_KEY, JSON.stringify(keys))

  // Juga daftarkan ke Kelola Token supaya key terlihat & bisa dihapus dari sana.
  if (value) {
    void import('@/stores/providerManager').then(({ useProviderManager }) => {
      const store = useProviderManager.getState()
      const existing = store.keys[provider] || []
      if (!existing.some((k) => k.key === value)) store.addKey(provider, value, 'Motion Control')
    }).catch(() => { /* abaikan: storage utama sudah tersimpan */ })
  }
}

export async function proxyEmixKie(action: string, params: Record<string, unknown>, opts?: { chargeId?: number | null }): Promise<any> {
  const apiKey = typeof params.apiKey === 'string' ? params.apiKey : ''
  const res = await fetch(PROXY, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Jalur kunci server: X-App-Token + X-Provider-Charge (tiket /deduct).
      // Jalur kunci member: apiKey tetap di body seperti sebelumnya.
      ...(isServerKey(apiKey) ? relayAuthHeaders(apiKey, opts?.chargeId) : {}),
    },
    body: JSON.stringify({ action, ...params }),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `Proxy ${res.status}`)
  return data.data
}

export const EMIX_KIE_CONSISTENCY_PROMPT =
  "Maintain the character's facial identity, clothing, and proportions from the reference image. Follow the reference video motion naturally. Keep lighting consistent and movements smooth, without distortion."

export interface EmixKieCreditResult {
  ok: boolean
  balance?: number | string | null
  error?: string
}

/** Cek koneksi & sisa kredit lewat endpoint credit Kie. */
export async function checkEmixKieKey(provider: EmixKieProvider, apiKey: string): Promise<EmixKieCreditResult> {
  try {
    const data = await proxyEmixKie('credit', { provider, apiKey })
    const balance = typeof data === 'number' || typeof data === 'string'
      ? data
      : data?.balance ?? data?.credit ?? data?.credits ?? data?.remaining ?? null
    return { ok: true, balance }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal cek kunci' }
  }
}

export interface EmixKieSubmitInput {
  provider: EmixKieProvider
  apiKey: string
  model: string
  imageUrl: string
  videoUrl: string
  prompt?: string
  mode?: '720p' | '1080p'
  orientation?: 'video' | 'image'
  backgroundSource?: 'input_image' | 'input_video'
}

export async function submitEmixKieTask(input: EmixKieSubmitInput, chargeId?: number | null): Promise<string> {
  const payload: Record<string, any> = {
    model: input.model,
    input: {
      prompt: (input.prompt || '').slice(0, 2500),
      input_urls: [input.imageUrl],
      video_urls: [input.videoUrl],
      mode: input.mode || '720p',
      character_orientation: input.orientation || 'video',
    },
  }
  if (input.model.includes('3.0')) {
    payload.input.background_source = input.backgroundSource || 'input_image'
  }
  const data = await proxyEmixKie('submit', {
    provider: input.provider,
    apiKey: input.apiKey,
    payload,
  }, { chargeId })
  const taskId = data?.taskId || data?.task_id || data?.id
  if (!taskId) throw new Error('Penyedia tidak mengembalikan Task ID')
  return String(taskId)
}

export interface EmixKieStatus {
  state: 'waiting' | 'generating' | 'success' | 'fail'
  videoUrl?: string
  /** Pesan gangguan sesaat saat polling (job tetap diproses upstream). */
  error?: string
}

/**
 * Kegagalan infrastruktur sesaat, BUKAN kesalahan key/akun. Contoh nyata
 * (3 Des 2026): /api/public/emixkie menjawab 502 saat server VPS di-restart
 * oleh deploy, sementara task Kie masih berjalan normal di upstream.
 * Error seperti ini tidak bisa disembuhkan dengan rotasi key — harus diulang
 * di tempat yang sama. Error auth/validasi sengaja TIDAK masuk supaya rotasi
 * key tetap bekerja seperti sebelum-sebelumnya.
 */
function isTransientProxyError(err: unknown): boolean {
  // "internal error, please try again later." adalah jawaban Kie saat status
  // endpoint sedang bermasalah (audit 10 Des 2026) — sama-sama tidak bisa
  // disembuhkan dengan rotasi token, jadi diulang di tempat yang sama.
  return /proxy 5\d\d|fetch failed|failed to fetch|network|timeout|econnreset|socket hang up|internal error|try again later|temporarily|unavailable|bad gateway|gateway timeout|rate limit|\b(429|500|502|503|504)\b/i
    .test(String((err as any)?.message ?? err))
}

async function proxyStatusWithRetry(params: Record<string, unknown>, attempts = 4, chargeId?: number | null): Promise<any> {
  let last: unknown
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await proxyEmixKie('status', params, { chargeId })
    } catch (err) {
      last = err
      // Jendela total ±6 detik — cukup untuk gap restart PM2 saat deploy.
      if (i + 1 >= attempts || !isTransientProxyError(err)) throw err
      await new Promise((resolve) => setTimeout(resolve, 1000 * (i + 1)))
    }
  }
  throw last
}

export async function pollEmixKieTask(
  provider: EmixKieProvider,
  apiKey: string,
  taskId: string,
  chargeId?: number | null,
): Promise<EmixKieStatus> {
  let data: any
  try {
    data = await proxyStatusWithRetry({ provider, apiKey, taskId }, 4, chargeId)
  } catch (err) {
    // Record belum ditemukan ("recordInfo is null") = record belum
    // tertulis sesaat setelah createTask, bukan job gagal. Kembalikan
    // waiting supaya loop polling halaman yang memutuskan.
    if (isKieRecordNotFoundError(err)) return { state: 'waiting' }
    // Gangguan sesaat (5xx/429/jaringan/"internal error"): job sudah
    // terbuat di upstream. Melempar di sini membuat withTokenRotation
    // mengulang SELURUH submit dari awal dengan kunci lain (job + tagihan
    // baru). Kembalikan waiting; loop halaman akan poll lagi.
    if (isTransientProxyError(err)) return { state: 'waiting', error: String((err as any)?.message ?? err) }
    throw err
  }
  const payload = data?.data || data || {}
  const d = payload.recordInfo || payload
  // Kie mengembalikan error sebagai HTTP 200 + kode/pesan di body. Tanpa
  // recordInfo dan dengan kode >= 400, ini gangguan sesaat: bawa pesannya
  // tapi tetap waiting supaya job tidak dianggap gagal.
  const kodeBody = Number(payload?.code)
  const pesanBody = String(payload?.msg || payload?.error || '')
  if (!payload?.recordInfo && ((Number.isFinite(kodeBody) && kodeBody >= 400) || (!d.state && !d.status && pesanBody))) {
    return { state: 'waiting', error: pesanBody || `Kie code ${kodeBody}` }
  }
  const raw = String(d.state || d.status || '').toLowerCase()
  let state: EmixKieStatus['state'] = 'waiting'
  if (['success', 'succeeded', 'completed', 'done', 'first_success'].includes(raw)) state = 'success'
  else if (['fail', 'failed', 'error', 'cancelled', 'canceled', 'create_task_failed'].includes(raw)) state = 'fail'
  else if (['generating', 'processing', 'running', 'in_progress', 'text_success'].includes(raw)) state = 'generating'

  let videoUrl = ''
  if (d.resultJson) {
    try {
      const parsed = typeof d.resultJson === 'string' ? JSON.parse(d.resultJson) : d.resultJson
      videoUrl = parsed?.resultUrls?.[0] || parsed?.video_url || parsed?.url || ''
    } catch { /* abaikan */ }
  }
  if (!videoUrl) videoUrl = d.resultUrls?.[0] || d.videoUrl || d.video_url || d.output?.video_url || ''

  return {
    state,
    videoUrl: videoUrl || undefined,
    error: state === 'fail' ? String(d.failMsg || d.error || d.msg || 'Tugas gagal') : undefined,
  }
}
