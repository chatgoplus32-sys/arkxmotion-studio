// Weavy API client — SATU jalur: relay server same-origin `/api/public/weavy`.
//
// api.weavy.ai dilindungi Cloudflare WAF (semua IP datacenter diblok) dan
// CORS-nya hanya mengizinkan https://app.weavy.ai, jadi browser tidak pernah
// memanggil Weavy langsung. Alur:
//
//   browser (file ini) --fetch same-origin--> /api/public/weavy?path=...
//     --> server (relay) --egress proxy residential--> api.weavy.ai --> balik
//
// Server yang menambahkan header asal app.weavy.ai, menukar Firebase refresh
// token jadi id_token bila perlu, dan meneruskan token akun. Browser tidak
// butuh ekstensi Chrome, tidak butuh tab app.weavy.ai, dan tidak kena CORS.
//
// Header `Authorization: Bearer <token>` di sini berisi token AKUN Weavy milik
// user (JWT access_token `eyJ...` atau Firebase refresh_token `AMf-vB...`),
// sama seperti sebelumnya; relay server memakainya untuk memanggil Weavy.
//
// Kontrak balasan relay:
//   sukses: { ok: true, status, data }
//   gagal : { ok: false, status, error, data }
//   { ok: false, code: 'weavy_proxy_unconfigured' }             → 503, proxy belum diset
//   { ok: false, code: 'weavy_token_missing' }                 → 401, token kosong
//   { ok: false, code: 'weavy_token_expired' }                 → 401, token mati

const RELAY_ENDPOINT = '/api/public/weavy'
const RELAY_TIMEOUT_MS = 180000 // generate bisa lama (execute + upload)
/**
 * Cek saldo lewat relay butuh lebih lama dari dugaan awal: token AMf-...
 * ditukar dulu ke JWT di securetoken.googleapis.com, lalu relay memanggil
 * /v1/workspaces (dan /v1/credits sebagai cadangan) lewat proxy residential.
 * Timeout 8 detik (3 Des 2026) memutus fetch di browser dengan
 * UND_ERR_ABORTED untuk SEMUA token, walaupun relaynya sehat. Relay sendiri
 * membatasi tiap request upstream 30 detik, jadi 45 detik di browser aman.
 */
const BALANCE_TIMEOUT_MS = 45000

const MSG_PROXY_UNCONFIGURED = 'Relay Weavy belum aktif di server (proxy belum diset)'
const MSG_TOKEN_MISSING = 'Token Weavy belum diisi'
const MSG_TOKEN_EXPIRED = 'Token Weavy expired'

interface RelayOptions {
  path: string
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  authToken: string
  body?: any
  headers?: Record<string, string>
  timeoutMs?: number
}

interface RelayResponse {
  ok: boolean
  status?: number
  data?: any
  error?: string
  code?: string
}

/** Ubah error jaringan/timeout jadi pesan yang bisa dibaca user. */
function describeNetworkError(err: any, timeout: number): string {
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return `Relay Weavy tidak merespons (timeout ${Math.round(timeout / 1000)} detik)`
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Tidak ada koneksi internet — coba lagi setelah tersambung'
  }
  return 'Gagal menghubungi relay Weavy di server — periksa koneksi lalu coba lagi'
}

/** Petakan body balasan relay ke RelayResponse (kode error → pesan jelas). */
function mapPayload(payload: any, httpStatus: number): RelayResponse {
  const code = typeof payload?.code === 'string' ? payload.code : undefined
  if (payload?.ok === true) {
    return { ok: true, status: payload.status ?? httpStatus, data: payload.data }
  }
  if (code === 'weavy_proxy_unconfigured') {
    return { ok: false, status: payload.status ?? 503, code, error: MSG_PROXY_UNCONFIGURED }
  }
  if (code === 'weavy_token_missing') {
    return { ok: false, status: payload.status ?? 401, code, error: MSG_TOKEN_MISSING }
  }
  if (code === 'weavy_token_expired') {
    return { ok: false, status: payload.status ?? 401, code, error: MSG_TOKEN_EXPIRED }
  }
  const upstream = typeof payload?.error === 'string' && payload.error ? payload.error : null
  return {
    ok: false,
    status: payload?.status ?? httpStatus,
    code,
    data: payload?.data,
    error: upstream || `Relay Weavy gagal (HTTP ${payload?.status ?? httpStatus})`,
  }
}

/**
 * Kirim satu request ke relay server same-origin.
 * `authToken` = token akun Weavy milik user; diteruskan ke server lewat
 * header Authorization (server memakainya untuk memanggil api.weavy.ai).
 */
async function weavyRelay(opts: RelayOptions): Promise<RelayResponse> {
  const method = opts.method || 'GET'
  const timeout = opts.timeoutMs || RELAY_TIMEOUT_MS
  const url = `${RELAY_ENDPOINT}?path=${encodeURIComponent(opts.path)}`
  const headers: Record<string, string> = {
    ...(opts.headers || {}),
    Authorization: `Bearer ${opts.authToken}`,
  }
  if (method === 'POST') headers['Content-Type'] = 'application/json'

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(url, {
      method,
      headers,
      ...(method === 'POST' ? { body: JSON.stringify(opts.body ?? {}) } : {}),
      signal: controller.signal,
    })
    if (res.status === 404) {
      return { ok: false, status: 404, error: MSG_PROXY_UNCONFIGURED }
    }
    const payload: any = await res.json().catch(() => null)
    if (!payload || typeof payload !== 'object') {
      return { ok: false, status: res.status, error: `Relay Weavy gagal (HTTP ${res.status})` }
    }
    return mapPayload(payload, res.status)
  } catch (err: any) {
    return { ok: false, error: describeNetworkError(err, timeout) }
  } finally {
    clearTimeout(timer)
  }
}

function extractEmailFromJwt(token: string): string | null {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
    return payload.email || payload.user_id || null
  } catch {
    return null
  }
}

/** Cek saldo kredit Weavy lewat relay server (cepat: maks 2 request). */
export async function checkWeavyBalance(token: string): Promise<{
  ok: boolean
  balance: number | null
  email?: string
  error?: string
}> {
  const trimmed = String(token || '').trim()
  if (!trimmed) return { ok: false, balance: null, error: MSG_TOKEN_MISSING }
  const email = extractEmailFromJwt(trimmed) || undefined
  // /v1/workspaces adalah sumber kredit utama Weavy; /v1/credits cadangan.
  // Dua endpoint saja + timeout pendek supaya "Cek Limit & Status" tidak lama.
  for (const path of ['/v1/workspaces', '/v1/credits']) {
    const res = await weavyRelay({ path, authToken: trimmed, timeoutMs: BALANCE_TIMEOUT_MS })
    if (!res.ok) {
      if (res.code === 'weavy_token_expired' || /expired|refresh/i.test(res.error || '')) {
        return { ok: false, balance: null, error: MSG_TOKEN_EXPIRED }
      }
      // Error relay bersifat global — langsung laporkan, jangan coba endpoint
      // lain (semuanya pasti gagal lewat jalur yang sama).
      return { ok: false, balance: null, error: res.error || 'Relay Weavy tidak merespons' }
    }
    const d = res.data
    const list = Array.isArray(d) ? d : (d?.workspaces || d)
    const ws = Array.isArray(list) ? list[0] : list
    const v = ws?.credits ?? d?.credits ?? d?.balance ?? d?.totalCredits
      ?? d?.creditsRemaining ?? d?.quota ?? d?.usage?.credits ?? d?.plan?.credits
      ?? d?.data?.credits ?? d?.user?.credits ?? null
    if (typeof v === 'number') return { ok: true, balance: v, email }
  }
  return { ok: true, balance: null, email }
}

// ── Generation ─────────────────────────────────────────────────────────────

export interface WeavyMotionParams {
  token: string
  model: string          // 'fal-ai/kling-video/v2.6/standard/motion-control' | pro
  imageUrl: string
  videoUrl: string
  prompt?: string
  negativePrompt?: string
  duration?: number
  aspectRatio?: string
  onLog?: (msg: string) => void
}

export interface WeavyMotionResult {
  ok: boolean
  batchId?: string
  error?: string
}

/**
 * Submit motion control via Weavy recipe batch execute (lewat relay server).
 * Node `element` adalah gabungan image + video referensi (Kling motion control).
 */
export async function submitWeavyMotion(params: WeavyMotionParams): Promise<WeavyMotionResult> {
  const {
    token, model, imageUrl, videoUrl, prompt = '', negativePrompt = '',
    duration = 5, aspectRatio = '9:16', onLog,
  } = params
  // Weavy menerima input lewat node dengan `kind.type` = model id dan input
  // `element` = video referensi; gambar sebagai `image`.
  const nodes = [
    {
      id: 'input_image',
      type: 'input',
      data: { type: 'image', url: imageUrl },
    },
    {
      id: 'input_video',
      type: 'input',
      data: { type: 'video', url: videoUrl },
    },
    {
      id: 'motion_model',
      type: 'node',
      data: {
        kind: { type: model, name: model },
        inputs: { image: 'input_image', element: 'input_video' },
        parameters: {
          prompt: { value: prompt },
          negative_prompt: { value: negativePrompt },
          duration: { value: duration },
          aspect_ratio: { value: aspectRatio },
        },
      },
    },
  ]
  onLog?.(`Mengirim ke Weavy (${model}) via relay server...`)
  const res = await weavyRelay({
    path: '/v1/batches/recipes/execute',
    method: 'POST',
    authToken: token,
    body: { nodes, edges: [], numberOfRuns: 1 },
    timeoutMs: 60000,
  })
  if (!res.ok) {
    return { ok: false, error: res.error || `Weavy submit gagal (HTTP ${res.status})` }
  }
  const batchId = res.data?.batchId || res.data?.id || res.data?.batch?.id
  if (!batchId) return { ok: false, error: 'Weavy tidak mengembalikan batchId' }
  onLog?.(`Batch diterima: ${String(batchId).slice(0, 20)}...`)
  return { ok: true, batchId: String(batchId) }
}

/** Poll status batch Weavy sampai selesai / gagal. */
export async function pollWeavyMotion(
  token: string,
  batchId: string,
  onProgress?: (msg: string, pct: number) => void,
  timeoutMs = 3600000,
): Promise<string> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 5000))
    const res = await weavyRelay({ path: `/v1/batches/${encodeURIComponent(batchId)}/status`, authToken: token, timeoutMs: 30000 })
    if (!res.ok) continue
    const d = res.data
    const status = String(d?.status || d?.state || d?.batch?.status || '').toLowerCase()
    const elapsedMin = (Date.now() - start) / 60000
    const pct = Math.min(0.94, 1 - 1 / (1 + elapsedMin * 1.6))
    onProgress?.(status || 'processing', Math.round(5 + pct * 89))
    if (['completed', 'success', 'done', 'finished', 'succeeded'].includes(status)) {
      const url = d?.output?.video_url || d?.output?.url || d?.video_url || d?.url
        || d?.recipeRuns?.[0]?.nodeRuns?.[0]?.result?.[0]?.url
        || d?.recipeRuns?.[0]?.nodeRuns?.[0]?.result?.[0]?.video_url
      if (url) return url
      throw new Error('Weavy selesai tapi tidak ada URL video')
    }
    if (['failed', 'error', 'cancelled', 'canceled'].includes(status)) {
      throw new Error(`Weavy gagal: ${d?.error || d?.message || status}`)
    }
  }
  throw new Error('Weavy timeout')
}

export function isWeavyTokenError(msg: string): boolean {
  return /expired|token|auth|login|unauth|401|403|invalid/i.test(msg || '')
}
