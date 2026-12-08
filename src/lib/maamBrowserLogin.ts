/**
 * Protokol pesan "Login via Browser" antara halaman Multi-Agent dan ekstensi
 * "Muse.ai Session Cookies".
 *
 * Alur: halaman mengirim ARKX_MUSE_LOGIN_START (beserta requestId) lewat
 * window.postMessage; content script ekstensi meneruskannya ke background
 * service worker; background menghapus cookie muse.ai, membuka tab login
 * yang bersih, dan setelah login berhasil mengirim kembali
 * ARKX_MUSE_LOGIN_DONE (header cookie) atau ARKX_MUSE_LOGIN_FAILED.
 * Halaman lalu memanggil POST /api/maam/browser-capture sendiri dengan
 * token login ARKX-nya — ekstensi TIDAK PERNAH memegang token ARKX.
 *
 * Modul ini murni (tanpa DOM / chrome.*) supaya bisa di-unit-test.
 */

export const ARKX_MUSE_PING = 'ARKX_MUSE_PING'
export const ARKX_MUSE_PONG = 'ARKX_MUSE_PONG'
export const ARKX_MUSE_LOGIN_START = 'ARKX_MUSE_LOGIN_START'
export const ARKX_MUSE_LOGIN_DONE = 'ARKX_MUSE_LOGIN_DONE'
export const ARKX_MUSE_LOGIN_FAILED = 'ARKX_MUSE_LOGIN_FAILED'

/** Batas tunggu satu login via browser: 10 menit, lalu halaman membatalkan. */
export const BROWSER_LOGIN_TIMEOUT_MS = 10 * 60 * 1000

export interface BrowserLoginStartMessage {
  type: typeof ARKX_MUSE_LOGIN_START
  requestId: string
  provider: 'muse'
  aliasHint?: string
}

export type BrowserLoginFailureReason =
  | 'cancelled'
  | 'timeout'
  | 'already_running'
  | 'no_cookies'
  | 'tab_error'
  | 'unknown'

export type BrowserLoginResult =
  | { kind: 'done'; requestId: string; cookies: string; count: number }
  | { kind: 'failed'; requestId: string; reason: BrowserLoginFailureReason }

const FAILURE_REASONS: BrowserLoginFailureReason[] = [
  'cancelled',
  'timeout',
  'already_running',
  'no_cookies',
  'tab_error',
  'unknown',
]

export function createBrowserLoginRequestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function buildBrowserLoginStartMessage(
  requestId: string,
  aliasHint?: string,
): BrowserLoginStartMessage {
  return {
    type: ARKX_MUSE_LOGIN_START,
    requestId,
    provider: 'muse',
    ...(aliasHint ? { aliasHint } : {}),
  }
}

/**
 * Validasi pesan hasil login dari ekstensi. Pesan yang bentuknya tidak
 * dikenal (atau dari login lain) dikembalikan null supaya diabaikan — isi
 * cookie tidak pernah ditulis ke log di sini.
 */
export function parseBrowserLoginMessage(data: unknown): BrowserLoginResult | null {
  if (!data || typeof data !== 'object') return null
  const msg = data as Record<string, unknown>
  if (msg.type === ARKX_MUSE_LOGIN_DONE) {
    if (typeof msg.requestId !== 'string' || !msg.requestId) return null
    if (typeof msg.cookies !== 'string' || msg.cookies.trim().length < 10) return null
    if (typeof msg.count !== 'number' || msg.count <= 0) return null
    return { kind: 'done', requestId: msg.requestId, cookies: msg.cookies, count: msg.count }
  }
  if (msg.type === ARKX_MUSE_LOGIN_FAILED) {
    if (typeof msg.requestId !== 'string' || !msg.requestId) return null
    const reason =
      typeof msg.reason === 'string' && (FAILURE_REASONS as string[]).includes(msg.reason)
        ? (msg.reason as BrowserLoginFailureReason)
        : 'unknown'
    return { kind: 'failed', requestId: msg.requestId, reason }
  }
  return null
}

/** Penjelasan kegagalan login via browser, dalam Bahasa Indonesia. */
export function browserLoginFailureText(reason: BrowserLoginFailureReason): string {
  switch (reason) {
    case 'cancelled':
      return 'Login dibatalkan — tab login ditutup sebelum selesai. Klik “Login via Browser” lagi untuk mencoba ulang.'
    case 'timeout':
      return 'Waktu login habis (10 menit) — klik “Login via Browser” lagi untuk mencoba ulang.'
    case 'already_running':
      return 'Satu login via browser sedang berjalan — selesaikan dulu, baru mulai yang berikutnya.'
    case 'no_cookies':
      return 'Tidak ada cookie Muse yang tertangkap — pastikan login berhasil di tab Muse, lalu coba lagi.'
    case 'tab_error':
      return 'Tab login tidak bisa dibuka — periksa izin ekstensi, lalu coba lagi.'
    default:
      return 'Login via browser gagal tanpa keterangan — coba lagi, atau tempel cookie manual di kolom bawah.'
  }
}
