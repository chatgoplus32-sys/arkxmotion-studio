// ─── Transport Kie AI: API key (Bearer) vs web-auth (cookie login) ────────
// Pool Kie punya dua jenis kredensial operator:
//   kind 'key' — API key resmi: `Authorization: Bearer <key>` ke endpoint
//     publik api.kie.ai (perilaku lama, tidak berubah).
//   kind 'web' — nilai cookie `authorization` dari login web kie.ai (UUID).
//     Jalur web yang terbukti read-only dari server produksi:
//       kredit : GET  https://api.kie.ai/client/v1/user/credit
//                (cookie → code 200, data.credit; tanpa cookie → 401)
//       submit : POST https://api.kie.ai/api/v1/playground/forwardByLogin
//                + header X-Kie-Forward-Path: /api/v1/jobs/createTask,
//                body sama seperti createTask API {model, input}
//       status : GET  .../forwardByLogin?taskId=<id>
//                + X-Kie-Forward-Path: /api/v1/jobs/recordInfo
//     Semua panggilan web membawa Cookie + Origin/Referer kie.ai. Tidak ada
//     endpoint refresh: cookie kedaluwarsa = admin login ulang lalu
//     menambahkan ulang tokennya sebagai kind web.
// Rate limit jalur web cepat (panggilan beruntun kena code 429), jadi semua
// request web di-pacing global: jeda minimum antar-start request, diatur
// env KIE_WEB_MIN_INTERVAL_MS (default 300ms, 0 = mati untuk tes).
// Nilai token TIDAK PERNAH dicatat ke log dari modul ini.

export type KieTokenKind = 'key' | 'web'

export const KIE_WEB_CREDIT_URL = 'https://api.kie.ai/client/v1/user/credit'
export const KIE_WEB_FORWARD_URL = 'https://api.kie.ai/api/v1/playground/forwardByLogin'
export const KIE_API_CREDIT_URL = 'https://api.kie.ai/api/v1/chat/credit'
export const KIE_API_SUBMIT_URL = 'https://api.kie.ai/api/v1/jobs/createTask'
export const KIE_API_STATUS_URL = 'https://api.kie.ai/api/v1/jobs/recordInfo'

/** Jeda minimum antar-request web (ms) dari env, dibaca tiap panggilan. */
export function kieWebMinIntervalMs(): number {
  const raw = (process.env.KIE_WEB_MIN_INTERVAL_MS ?? '').trim()
  if (!raw) return 300
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.min(5000, Math.floor(n)) : 300
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)))

// Slot start request web berikutnya. Reservasi slot dilakukan sinkron
// (sebelum await pertama) supaya pemanggil bersamaan tidak mengambil slot
// yang sama; yang di-pacing hanya START request, bukan durasinya.
let nextWebStartAt = 0

export async function paceKieWebRequest(): Promise<void> {
  const interval = kieWebMinIntervalMs()
  if (interval <= 0) return
  const now = Date.now()
  const slot = Math.max(now, nextWebStartAt)
  nextWebStartAt = slot + interval
  if (slot > now) await sleep(slot - now)
}

/** Header jalur web: cookie login + Origin/Referer kie.ai. */
export function kieWebHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Cookie: `authorization=${token}`,
    Origin: 'https://kie.ai',
    Referer: 'https://kie.ai/',
    Accept: 'application/json',
    ...(extra || {}),
  }
}

/** Fetch jalur web dengan pacing anti-429. */
export async function kieWebFetch(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  await paceKieWebRequest()
  return fetchImpl(url, init)
}

export type KieUpstreamAction = 'submit' | 'status' | 'credit'

export interface KieUpstreamRequest {
  url: string
  method: 'GET' | 'POST'
  headers: Record<string, string>
}

/**
 * Bentuk request upstream per kind+action. Host/path selalu tetap dari
 * sini (whitelist) — klien tidak pernah bisa mengarahkan relay ke
 * endpoint lain, baik jalur key maupun web.
 */
export function kieUpstreamRequest(
  kind: KieTokenKind,
  token: string,
  action: KieUpstreamAction,
  taskId?: string,
): KieUpstreamRequest {
  if (kind === 'web') {
    if (action === 'credit') {
      return { url: KIE_WEB_CREDIT_URL, method: 'GET', headers: kieWebHeaders(token) }
    }
    if (action === 'submit') {
      return {
        url: KIE_WEB_FORWARD_URL,
        method: 'POST',
        headers: kieWebHeaders(token, {
          'Content-Type': 'application/json',
          'X-Kie-Forward-Path': '/api/v1/jobs/createTask',
        }),
      }
    }
    return {
      url: `${KIE_WEB_FORWARD_URL}?taskId=${encodeURIComponent(String(taskId || ''))}`,
      method: 'GET',
      headers: kieWebHeaders(token, { 'X-Kie-Forward-Path': '/api/v1/jobs/recordInfo' }),
    }
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  }
  if (action === 'credit') return { url: KIE_API_CREDIT_URL, method: 'GET', headers }
  if (action === 'submit') {
    return { url: KIE_API_SUBMIT_URL, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' } }
  }
  return {
    url: `${KIE_API_STATUS_URL}?taskId=${encodeURIComponent(String(taskId || ''))}`,
    method: 'GET',
    headers,
  }
}

/** Jalankan request upstream Kie sesuai kind (web di-pacing, key langsung). */
export async function kieUpstreamFetch(
  kind: KieTokenKind,
  token: string,
  action: KieUpstreamAction,
  opts?: { taskId?: string; body?: string; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<Response> {
  const req = kieUpstreamRequest(kind, token, action, opts?.taskId)
  const init: RequestInit = {
    method: req.method,
    headers: req.headers,
    ...(opts?.body !== undefined ? { body: opts.body } : {}),
    ...(opts?.signal ? { signal: opts.signal } : {}),
  }
  const fetchImpl = opts?.fetchImpl ?? fetch
  if (kind === 'web') return kieWebFetch(req.url, init, fetchImpl)
  return fetchImpl(req.url, init)
}
