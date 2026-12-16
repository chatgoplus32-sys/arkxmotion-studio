// Kontrak bersama adapter Nexabot: matriks endpoint × jenis auth, timeout,
// dan tipe hasil. Murni (tanpa import server) supaya bisa dipakai test & klien.

export type NexabotEndpointAuth = 'cookie' | 'api_key' | 'both'

export type NexabotCredentialKind = 'cookie' | 'api_key'

export interface NexabotCredential {
  kind: NexabotCredentialKind
  secret: string
}

export interface JobStatus {
  state: 'pending' | 'processing' | 'completed' | 'failed'
  resultUrl?: string
  error?: string
}

/** Submit bisa menghasilkan job async atau hasil sinkron (endpoint gambar). */
export interface NexabotSubmitResult {
  providerJobId?: string
  resultUrl?: string
}

export interface NexabotAdapter {
  authenticate(sessionId: string): Promise<void>
  submit(input: {
    sessionId: string
    model: string
    payload: unknown
    chargeToken: string
    /** Path upstream; default ditentukan adapter. */
    endpoint?: string
  }): Promise<NexabotSubmitResult>
  pollStatus(providerJobId: string, sessionId: string): Promise<JobStatus>
  downloadResult(providerJobId: string, sessionId: string): Promise<string>
}

/**
 * Timeout adapter mengikuti NEXABOT_PROXY_POLICY existing
 * (shared/nexabotProxy.ts): submit satu percobaan 180s, poll 25s, unduh 180s.
 */
export const NEXABOT_ADAPTER_TIMEOUTS = {
  submit: 180_000,
  poll: 25_000,
  download: 180_000,
} as const

export const NEXABOT_JOB_ENDPOINT = '/api/v1/jobs'

function normalizeEndpoint(endpoint: string): string {
  let path = String(endpoint || '').trim()
  try {
    if (/^https?:\/\//i.test(path)) path = new URL(path).pathname
  } catch { /* bukan URL valid — pakai apa adanya */ }
  path = path.split(/[?#]/)[0]
  if (!path.startsWith('/')) path = `/${path}`
  return path.replace(/\/+$/, '').toLowerCase()
}

/**
 * Jenis auth yang sah untuk sebuah endpoint upstream.
 *
 * `api_key`  : endpoint API resmi yang menolak cookie.
 * `cookie`   : endpoint web/internal yang membutuhkan sesi login web.
 * `both`     : endpoint job (poll/unduh) dipakai bersama; credential yang
 *              dipakai adalah milik session yang MENYIMPAN job, bukan pilihan
 *              ulang. Path tak dikenal juga `both` dan tetap memakai session
 *              job itu sendiri.
 */
export function authKindForEndpoint(endpoint: string): NexabotEndpointAuth {
  const path = normalizeEndpoint(endpoint)

  // Endpoint API resmi yang menolak cookie.
  if (path === '/api/v1/api' || path.startsWith('/api/v1/api/')) return 'api_key'
  if (path === '/api/v1/image' || path.startsWith('/api/v1/image/')) return 'api_key'
  if (path.startsWith('/api/v1/voices') || path.startsWith('/api/v1/voice/') || path === '/api/v1/voice') return 'api_key'
  if (path.startsWith('/api/generators/voices')) return 'api_key'

  // Endpoint web yang membutuhkan sesi cookie.
  if (path === '/api/v1/generate' || path.startsWith('/api/v1/generate/')) return 'cookie'
  if (path === '/api/v1/credits') return 'cookie'
  if (path.startsWith('/api/generators/image')) return 'cookie'

  // Endpoint job/status: boleh dilayani credential mana pun milik session job.
  if (path.startsWith('/api/v1/jobs') || path.startsWith('/api/v1/veo')) return 'both'
  if (path === '/api/v1/modes') return 'both'

  return 'both'
}

/** Apakah session dengan jenis auth tertentu boleh melayani endpoint ini. */
export function credentialMayServe(kind: NexabotCredentialKind, endpoint: string): boolean {
  const required = authKindForEndpoint(endpoint)
  return required === 'both' || required === kind
}

export class NexabotAdapterError extends Error {
  status: number
  retryAfterSeconds: number | null
  transient: boolean

  constructor(
    message: string,
    opts: { status: number; retryAfterSeconds?: number | null; transient?: boolean },
  ) {
    super(message)
    this.name = 'NexabotAdapterError'
    this.status = opts.status
    this.retryAfterSeconds = opts.retryAfterSeconds ?? null
    this.transient = opts.transient ?? false
  }
}

/** Retry-After dalam detik (angka) atau tanggal HTTP. Null bila tidak ada/valid. */
export function parseRetryAfter(value: string | null | undefined): number | null {
  if (!value) return null
  const raw = String(value).trim()
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.floor(seconds)
  const date = Date.parse(raw)
  if (!Number.isNaN(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000))
  return null
}

/** Status HTTP yang layak dicoba ulang nanti tanpa menyalahkan kredensial. */
export function isTransientStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500
}

/** Header auth untuk satu kredensial. Cookie meniru browser seperti relay lama. */
export function nexabotAuthHeaders(credential: NexabotCredential, baseUrl: string): Record<string, string> {
  if (credential.kind === 'cookie') {
    return {
      Cookie: credential.secret,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      Origin: baseUrl,
      Referer: `${baseUrl}/`,
    }
  }
  return { 'x-api-key': credential.secret }
}
