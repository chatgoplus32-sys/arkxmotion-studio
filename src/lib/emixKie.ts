/**
 * Emix AI & Kie AI — Motion Control.
 *
 * Endpoint terverifikasi dari dokumentasi resmi Kie AI dan implementasi rujukan:
 *   Emix: https://api.emix.ai/api/v1/client/tasks
 *   Kie : https://api.kie.ai/api/v1/jobs/createTask
 * Kunci API milik member disimpan lokal di browser dan dikirim ke proxy server
 * milik aplikasi sebelum diteruskan ke penyedia (tidak pernah ke komponen lain).
 */
import { isServerKey, relayAuthHeaders } from './providerServerKey.js'

export type EmixKieProvider = 'emix' | 'kie'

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
 * Upload file ke host Kie AI — URL hasil upload yang diterima API generate mereka.
 *
 * Jalur utama lewat proxy server (`/api/public/emixkie`, action `upload`):
 * banyak jaringan browser tidak menjangkau `kieai.redpandaai.co` langsung,
 * sehingga fetch browser melempar "Failed to fetch" dan memicu rotasi semua
 * key tanpa hasil. Kalau proxy sendiri tidak terjangkau (502/jaringan),
 * jalur langsung dari browser dipakai sebagai cadangan.
 */
export async function uploadFileToKie(file: File, apiKey: string, folder: string, chargeId?: number | null): Promise<string> {
  let directFallback = false
  let proxyError = ''
  try {
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(isServerKey(apiKey) ? relayAuthHeaders(apiKey, chargeId) : {}),
      },
      body: JSON.stringify({
        action: 'upload',
        provider: 'kie',
        apiKey,
        folder,
        fileName: file.name || 'file.bin',
        mimeType: file.type || 'application/octet-stream',
        dataBase64: await fileToBase64(file),
      }),
    })
    const json: any = await res.json().catch(() => null)
    const url = String(json?.data?.downloadUrl || '')
    if (res.ok && json?.ok && url) return url
    // 502 = server sendiri gagal menjangkau penyedia → coba jalur langsung.
    // Selain itu (400 validasi / penolakan penyedia) langsung lempar supaya
    // rotasi key tetap menangani kasus auth.
    if (res.status === 502) directFallback = true
    else proxyError = String(json?.error || `Gagal upload file ke Kie AI (HTTP ${res.status})`)
  } catch {
    // Proxy tidak terjangkau sama sekali → coba jalur langsung.
    directFallback = true
  }

  // Jalur kunci server tidak punya kunci nyata di browser — upload langsung
  // tidak mungkin, jadi jangan buang waktu mencoba sentinel sebagai Bearer.
  if (directFallback && isServerKey(apiKey)) {
    throw new Error(proxyError || 'Proxy Kie AI tidak terjangkau — coba lagi sebentar')
  }
  if (directFallback) return uploadFileToKieDirect(file, apiKey, folder)
  throw new Error(proxyError || 'Gagal upload file ke Kie AI')
}

/**
 * Tarif Kie per detik yang dideklarasikan (setelah metadata MVHP di-patch 3 detik):
 * - Kling 3.0: 22,7 kredit/dtk @720p, 30,2 @1080p → 3 dtk = 68,1 / 90,6
 * - Kling 2.6: 12,6 kredit/dtk @720p, 20,2 @1080p → 3 dtk = 37,8 / 60,6
 * Angka 68,1 untuk video 24 detik berasal dari 3 detik × 22,7, sesuai
 * pengukuran member dan implementasi rujukan.
 *
 * SATU sumber kebenaran: tarif ini dipakai untuk label dropdown (`cr`),
 * precheck saldo, dan pembatasan rotasi kunci. Jangan ada angka hardcode lain.
 */
export const EMIX_KIE_CREDITS_PER_SECOND = {
  'kling-3.0/motion-control': { '720p': 22.7, '1080p': 30.2 },
  'kling-2.6/motion-control': { '720p': 12.6, '1080p': 20.2 },
} as const

export const EMIX_KIE_DECLARED_SECONDS = 3
export type EmixKieQuality = '720p' | '1080p'

export function emixKieRequiredCredits(model: string, mode: EmixKieQuality): number {
  const rates = EMIX_KIE_CREDITS_PER_SECOND[model as keyof typeof EMIX_KIE_CREDITS_PER_SECOND]
    ?? EMIX_KIE_CREDITS_PER_SECOND['kling-2.6/motion-control']
  return Math.ceil(EMIX_KIE_DECLARED_SECONDS * rates[mode])
}

export interface EmixKieModel {
  key: string
  label: string
  provider: EmixKieProvider
  model: string
  cr: number
}

const MODELS_INTERNAL: Array<Omit<EmixKieModel, 'cr'>> = [
  { key: 'emix:kling-3.0-motion', label: 'Kling 3.0 Motion Control (Emix AI)', provider: 'emix', model: 'kling-3.0/motion-control' },
  { key: 'emix:kling-2.6-motion', label: 'Kling 2.6 Motion Control (Emix AI)', provider: 'emix', model: 'kling-2.6/motion-control' },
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
  if (typeof window === 'undefined') return { emix: '', kie: '' }
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return { emix: String(parsed.emix || ''), kie: String(parsed.kie || '') }
  } catch {
    return { emix: '', kie: '' }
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

/** Cek koneksi & sisa kredit. Kie punya endpoint credit; Emix memakai ping-check. */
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
  return /proxy 5\d\d|fetch failed|failed to fetch|network|timeout|econnreset|socket hang up/i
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
  const data = await proxyStatusWithRetry({ provider, apiKey, taskId }, 4, chargeId)
  const d = data?.data || data || {}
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
