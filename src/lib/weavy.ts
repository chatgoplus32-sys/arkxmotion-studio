// Weavy API client via Chrome extension relay.
//
// Weavy (api.weavy.ai) mem-blok SEMUA IP datacenter (VPS, Cloudflare Worker,
// proxy publik) lewat Cloudflare WAF, dan fetch langsung dari origin
// arkxmotion-studio.win kena CORS. Satu-satunya jalur yang bisa tembus adalah
// tab app.weavy.ai di browser member (IP residential + sudah lolos CF challenge
// + punya cookie cf_clearance). Ekstensi "ARKXMotion — Weavy" menjembatani:
//
//   page (weavy.ts) --postMessage--> bridge.js (di arkxmotion-studio.win)
//     --chrome.runtime--> background.js --tabs.sendMessage--> content.js
//     (di app.weavy.ai) --fetch same-origin--> api.weavy.ai --> balik lagi
//
// Token bisa JWT access_token (eyJ...) atau Firebase refresh_token (AMf-vB...).

const RELAY_TIMEOUT_MS = 180000 // generate bisa lama (execute + upload)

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
}

/** Cek apakah ekstensi Weavy terpasang & bridge aktif (jawab <2 detik). */
function weavyExtensionPing(): Promise<{ installed: boolean; version?: string }> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') { resolve({ installed: false }); return }
    let done = false
    const finish = (r: { installed: boolean; version?: string }) => {
      if (done) return
      done = true
      window.removeEventListener('message', onMessage)
      clearTimeout(timer)
      resolve(r)
    }
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window) return
      if (e.data?.type === 'ARKX_WEAVY_PONG') finish({ installed: true, version: e.data.version })
    }
    window.addEventListener('message', onMessage)
    const timer = setTimeout(() => finish({ installed: false }), 2000)
    window.postMessage({ type: 'ARKX_WEAVY_PING' }, '*')
  })
}

let pingCache: { at: number; result: { installed: boolean; version?: string } } | null = null
async function ensureWeavyExtension(): Promise<{ installed: boolean; version?: string; error?: string }> {
  if (pingCache && Date.now() - pingCache.at < 10000) return pingCache.result
  const result = await weavyExtensionPing()
  pingCache = { at: Date.now(), result }
  if (!result.installed) {
    return {
      installed: false,
      error: 'Ekstensi "ARKXMotion — Weavy" belum terpasang / tidak aktif. Install v1.4.0 dari halaman Plugins, aktifkan, lalu reload halaman ini.',
    }
  }
  return result
}

/** Kirim request ke content script ekstensi di tab app.weavy.ai via bridge. */
async function weavyRelay(opts: RelayOptions): Promise<RelayResponse> {
  const ext = await ensureWeavyExtension()
  if (!ext.installed) return { ok: false, error: ext.error }
  return new Promise((resolve) => {
    const id = `wvrelay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const timeout = opts.timeoutMs || RELAY_TIMEOUT_MS
    let done = false
    const finish = (res: RelayResponse) => {
      if (done) return
      done = true
      window.removeEventListener('message', onMessage)
      clearTimeout(timer)
      resolve(res)
    }
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window) return
      const d = e.data
      if (d && d.type === 'ARKX_WEAVY_RELAY_RESULT' && d.id === id) finish(d.result || { ok: false, error: 'Relay kosong' })
    }
    window.addEventListener('message', onMessage)
    const timer = setTimeout(() => finish({
      ok: false,
      error: 'Weavy tidak merespons — tong aktifkan ekstensi & coba lagi. (timeout ' + Math.round(timeout / 1000) + 's)',
    }), timeout)
    window.postMessage({
      type: 'ARKX_WEAVY_RELAY',
      id,
      payload: {
        id,
        path: opts.path,
        method: opts.method || 'GET',
        authToken: opts.authToken,
        body: opts.body,
        headers: opts.headers,
        timeoutMs: timeout,
      },
    }, '*')
  })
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

function isRefreshToken(token: string): boolean {
  const isJwt = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token.trim())
  return !isJwt && token.trim().length > 40
}

/** Cek saldo kredit Weavy lewat relay ekstensi (cepat: maks 2 request). */
export async function checkWeavyBalance(token: string): Promise<{
  ok: boolean
  balance: number | null
  email?: string
  error?: string
}> {
  const trimmed = String(token || '').trim()
  if (!trimmed) return { ok: false, balance: null, error: 'Token kosong' }
  const email = extractEmailFromJwt(trimmed) || undefined
  // /v1/workspaces adalah sumber kredit utama Weavy; /v1/credits cadangan.
  // Dua endpoint saja + timeout pendek supaya "Cek Limit & Status" tidak lama.
  for (const path of ['/v1/workspaces', '/v1/credits']) {
    const res = await weavyRelay({ path, authToken: trimmed, timeoutMs: 8000 })
    if (!res.ok) {
      if (/expired|refresh/i.test(res.error || '')) {
        return { ok: false, balance: null, error: 'Token Weavy expired — buka app.weavy.ai lalu grab token baru via ekstensi Weavy' }
      }
      // Error relay/ekstensi bersifat global — langsung laporkan, jangan coba
      // endpoint lain (semuanya pasti gagal lewat jalur yang sama).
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
 * Submit motion control via Weavy recipe batch execute.
 * Node `element` adalah gabungan image + video referensi (Kling motion control).
 */
export async function submitWeavyMotion(params: WeavyMotionParams): Promise<WeavyMotionResult> {
  const {
    token, model, imageUrl, videoUrl, prompt = '', negativePrompt = '',
    duration = 5, aspectRatio = '9:16', onLog,
  } = params
  const nodeData: Record<string, any> = {
    image_url: imageUrl,
    video_url: videoUrl,
    prompt,
    negative_prompt: negativePrompt || null,
    aspect_ratio: aspectRatio,
    duration,
  }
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
  onLog?.(`Mengirim ke Weavy (${model}) via relay ekstensi...`)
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
