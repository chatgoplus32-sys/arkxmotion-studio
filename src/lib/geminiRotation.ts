// ─── Rotasi API key Gemini milik member ────────────────────────────────────
// Member boleh memasang beberapa API key Gemini sendiri (menu "Gemini API
// Keys"). Saat satu key kena limit kuota/rate (429 / RESOURCE_EXHAUSTED) atau
// ditolak, generate script Affiliate otomatis pindah ke key berikutnya sampai
// berhasil. Kalau semua gagal, pemanggil bisa fallback ke relay AI ARKX.
//
// Kunci TIDAK pernah dikirim ke server kita: panggilan Gemini dilakukan
// langsung dari browser dengan header x-goog-api-key (pola yang sama dengan
// provider milik member lain di providerManager/localStorage).
import { useProviderManager, type ProviderKey } from '@/stores/providerManager'

const GEMINI_BASE = 'https://generativelanguage.googleapis.com'

/** Model default; member tetap bisa memilih model di menu Gemini Keys. */
export const GEMINI_MODEL_DEFAULT = 'gemini-3.1-flash-lite'
export const GEMINI_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
] as const
const GEMINI_MODEL_STORAGE = 'arkxmotion.gemini.model'

export function geminiModel(): string {
  try {
    const v = localStorage.getItem(GEMINI_MODEL_STORAGE)
    return v && (GEMINI_MODELS as readonly string[]).includes(v) ? v : GEMINI_MODEL_DEFAULT
  } catch {
    return GEMINI_MODEL_DEFAULT
  }
}

export function setGeminiModel(model: string): void {
  try { localStorage.setItem(GEMINI_MODEL_STORAGE, model) } catch { /* abaikan */ }
}

export interface GeminiKeyLike {
  id: string
  key: string
  name?: string
  status: string
}

/** Kunci yang layak dicoba: ada isinya dan belum ditolak permanen. */
export function kunciGeminiSiap(keys: GeminiKeyLike[]): GeminiKeyLike[] {
  return (keys || []).filter((k) => !!String(k.key || '').trim() && k.status !== 'invalid' && k.status !== 'expired')
}

/** Kunci Gemini milik member saat ini (urutan = prioritas rotasi). */
export function kunciGeminiPribadi(): GeminiKeyLike[] {
  const keys = (useProviderManager.getState().keys.gemini || []) as ProviderKey[]
  return kunciGeminiSiap(keys)
}

/** Error kuota/limit = pindah key. Bukan kesalahan payload. */
export function isGeminiQuotaError(httpStatus: number, data: any): boolean {
  const msg = String(data?.error?.message || data?.error || '')
  const status = String(data?.error?.status || '')
  if (httpStatus === 429) return true
  if (status === 'RESOURCE_EXHAUSTED') return true
  return /quota|rate limit|resource.?exhausted|exceeded|limit/i.test(msg) && [400, 403, 429].includes(httpStatus)
}

/** Model sedang sibuk/overload (bukan salah key): layak dicoba key lain. */
export function isGeminiTransientError(httpStatus: number, data: any): boolean {
  const msg = String(data?.error?.message || data?.error || '')
  const status = String(data?.error?.status || '')
  if ([500, 502, 503, 504].includes(httpStatus)) return true
  if (status === 'UNAVAILABLE' || status === 'INTERNAL') return true
  return /high demand|overload|try again later|temporar|unavailable/i.test(msg)
}

/** Key ditolak (salah/tercabut) = tandai invalid lalu pindah key. */
export function isGeminiKeyError(httpStatus: number, data: any): boolean {
  const msg = String(data?.error?.message || data?.error || '')
  return httpStatus === 401 ||
    (httpStatus === 403 && /api.?key|permission|unauth|invalid|credential/i.test(msg) && !isGeminiQuotaError(httpStatus, data))
}

export interface GeminiRotationResult {
  ok: boolean
  data?: any
  error?: string
  /** Key yang akhirnya dipakai (kalau berhasil). */
  key?: GeminiKeyLike
  /** Berapa key dicoba sebelum berhasil/gagal. */
  tried: number
  /** Key yang kena limit/ditolak beserta alasannya. */
  gagal: { id: string; status: 'empty' | 'invalid'; alasan: string }[]
}

/**
 * Panggil Gemini dengan rotasi key. `keys`/`fetchFn`/`onStatus` bisa diisi
 * untuk test; default-nya key member di store + fetch browser.
 */
export async function putarGemini(opts: {
  body: unknown
  model?: string
  keys?: GeminiKeyLike[]
  fetchFn?: typeof fetch
  onStatus?: (id: string, status: 'active' | 'invalid' | 'empty', alasan?: string) => void
  onSwitch?: (from: GeminiKeyLike, to: GeminiKeyLike, alasan: string) => void
  signal?: AbortSignal
  maxKeys?: number
}): Promise<GeminiRotationResult> {
  const model = opts.model || geminiModel()
  const keys = (opts.keys ?? kunciGeminiPribadi()).slice(0, Math.max(1, opts.maxKeys ?? 10))
  const fetchFn = opts.fetchFn ?? fetch
  const onStatus = opts.onStatus ?? ((id, status) => {
    useProviderManager.getState().updateKeyStatus('gemini', id, status)
  })
  const gagal: GeminiRotationResult['gagal'] = []
  if (keys.length === 0) return { ok: false, error: 'Belum ada API key Gemini pribadi', tried: 0, gagal }

  let terakhir = 'Tidak ada key yang berhasil'
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    let res: Response
    try {
      res = await fetchFn(`${GEMINI_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k.key },
        body: JSON.stringify(opts.body),
        signal: opts.signal,
      })
    } catch (e: any) {
      // Jaringan sesaat: coba key berikutnya, jangan tandai key rusak.
      terakhir = e?.message || 'Gagal menghubungi Gemini'
      if (i + 1 < keys.length) opts.onSwitch?.(k, keys[i + 1], 'jaringan')
      continue
    }
    const data = await res.json().catch(() => null)
    if (res.ok && !data?.error) {
      onStatus(k.id, 'active')
      return { ok: true, data, key: k, tried: i + 1, gagal }
    }
    const alasan = String(data?.error?.message || data?.error || `HTTP ${res.status}`).slice(0, 200)
    terakhir = alasan
    if (isGeminiTransientError(res.status, data)) {
      // Sibuk/overload: jangan tandai key rusak, cukup pindah key berikutnya.
      if (i + 1 < keys.length) opts.onSwitch?.(k, keys[i + 1], 'model sibuk')
      continue
    }
    if (isGeminiQuotaError(res.status, data)) {
      onStatus(k.id, 'empty', alasan)
      gagal.push({ id: k.id, status: 'empty', alasan })
    } else if (isGeminiKeyError(res.status, data)) {
      onStatus(k.id, 'invalid', alasan)
      gagal.push({ id: k.id, status: 'invalid', alasan })
    } else {
      // Kesalahan payload/model: key tidak salah, tetapi rotasi tidak menolong.
      return { ok: false, error: alasan, tried: i + 1, gagal }
    }
    if (i + 1 < keys.length) opts.onSwitch?.(k, keys[i + 1], alasan)
  }
  return { ok: false, error: terakhir, tried: keys.length, gagal }
}
