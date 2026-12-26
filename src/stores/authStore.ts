import { create } from 'zustand'
import { isTokenExpiring } from '../lib/sessionExpiry'

interface User {
  id: number
  email: string
  name: string
  role: string
  approved: boolean
  plan?: 'free' | 'pro'
  proSince?: string | null
  license?: {
    kind: 'EXISTING' | 'MONTHLY_LICENSE'
    status: string
    isActive: boolean
    periodEnd: string | null
  }
}

interface AuthState {
  user: User | null
  token: string | null
  refreshToken: string | null
  isAuthenticated: boolean
  isLoading: boolean
  login: (email: string, password: string) => Promise<{ error?: string }>
  /** Masuk lewat Mini App Telegram (hanya akun yang chat id-nya sudah tertaut). */
  loginWithTelegram: (initData: string) => Promise<{ error?: string }>
  register: (email: string, password: string, name: string, referralCode?: string) => Promise<{ error?: string; needsApproval?: boolean; paymentToken?: string | null; addonLinked?: boolean }>
  logout: () => void
  checkAuth: () => Promise<void>
  refresh: () => Promise<boolean>
  /**
   * Perbarui access token kalau sisa umurnya sudah mepet — dipanggil berkala
   * dari App (tiap menit + saat tab kembali aktif). Tanpa ini sesi mati di
   * tengah jalan setiap 15 menit: token kedaluwarsa, dan semua permintaan
   * sesudahnya dijawab 401/403 sampai pengguna login ulang.
   */
  refreshIfExpiring: () => Promise<void>
}

const TOKEN_KEY = 'arkxmotion_token'
const REFRESH_KEY = 'arkxmotion_refresh'
const REQUEST_TIMEOUT_MS = 12000

/** Satu permintaan /refresh pada satu waktu (lihat refresh() di bawah). */
let refreshInFlight: Promise<boolean> | null = null

/** Pesan server harus sampai ke form; jangan ditelan jadi "Network error". */
async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  let body: any = null
  try { body = await response.json() } catch { /* gateway HTML / respons kosong */ }
  if (body?.error) return String(body.error)
  if (response.status === 429) return 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.'
  if (response.status >= 500) return `Server sedang bermasalah (HTTP ${response.status}). Coba lagi nanti.`
  return fallback
}

function isNetworkError(e: unknown): boolean {
  if (e instanceof TypeError) return true
  return typeof DOMException !== 'undefined' && e instanceof DOMException &&
    (e.name === 'TimeoutError' || e.name === 'AbortError')
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  // Dibaca saat inisialisasi store. Di luar browser (tes Node / SSR) localStorage
  // tidak ada; tanpa penjagaan ini, mengimpor modul yang menarik authStore
  // (mis. src/lib/runninghubWallet.ts) langsung ReferenceError dan tes meledak.
  token: typeof localStorage === 'undefined' ? null : localStorage.getItem(TOKEN_KEY),
  refreshToken: typeof localStorage === 'undefined' ? null : localStorage.getItem(REFRESH_KEY),
  isAuthenticated: false,
  isLoading: true,

  login: async (email: string, password: string) => {
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
      if (!response.ok) return { error: await readErrorMessage(response, 'Login failed') }
      const data = await response.json()
      if (!data?.token) return { error: 'Respons login tidak valid. Coba lagi.' }
      localStorage.setItem(TOKEN_KEY, data.token)
      if (data.refreshToken) localStorage.setItem(REFRESH_KEY, data.refreshToken)
      set({ user: data.user, token: data.token, refreshToken: data.refreshToken ?? null, isAuthenticated: true })
      return {}
    } catch (e) {
      const timeout = typeof DOMException !== 'undefined' && e instanceof DOMException && e.name === 'TimeoutError'
      return { error: timeout
        ? 'Koneksi ke server timeout. Coba lagi beberapa saat.'
        : isNetworkError(e)
          ? 'Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.'
          : 'Network error. Please try again.' }
    }
  },

  loginWithTelegram: async (initData: string) => {
    try {
      const response = await fetch('/api/auth/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) return { error: await readErrorMessage(response, 'Login Telegram gagal') }
      const data = await response.json()
      if (!data?.token) return { error: 'Respons login Telegram tidak valid. Coba lagi.' }
      localStorage.setItem(TOKEN_KEY, data.token)
      if (data.refreshToken) localStorage.setItem(REFRESH_KEY, data.refreshToken)
      set({ user: data.user, token: data.token, refreshToken: data.refreshToken ?? null, isAuthenticated: true })
      return {}
    } catch {
      return { error: 'Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.' }
    }
  },

  register: async (email: string, password: string, name: string, referralCode?: string) => {
    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password, name, referral_code: referralCode?.trim() || undefined }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
      if (!response.ok) return { error: await readErrorMessage(response, 'Registration failed') }
      const data = await response.json()
      return { needsApproval: data.needsApproval !== false, paymentToken: data.paymentToken ?? null, addonLinked: data.addonLinked === true }
    } catch {
      return { error: 'Network error. Please try again.' }
    }
  },

  logout: () => {
    const rt = get().refreshToken || localStorage.getItem(REFRESH_KEY)
    const tk = get().token || localStorage.getItem(TOKEN_KEY)
    fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ refreshToken: rt }), signal: AbortSignal.timeout(8000) }).then((res) => {
      if (!res.ok && import.meta.env.DEV) console.warn('[auth] logout HTTP', res.status)
    }).catch((e) => { if (import.meta.env.DEV) console.warn('[auth] logout failed:', e) })
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(REFRESH_KEY)
    set({ user: null, token: null, refreshToken: null, isAuthenticated: false })
  },

  refresh: async () => {
    // Refresh token dirotasi server tiap /refresh: token lama hanya hidup
    // sebentar (masa grace). localStorage dipakai bersama antar-tab, jadi
    // baca dari sana lebih dulu — state in-memory tab ini bisa basi kalau
    // tab lain baru saja merotasi. Permintaan yang sedang jalan dipakai
    // bersama supaya pemanggil serentak tidak saling merotasi.
    if (refreshInFlight) return refreshInFlight
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(REFRESH_KEY)
    const rt = stored || get().refreshToken
    if (!rt) return false
    refreshInFlight = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
        if (!res.ok) return false
        const data = await res.json()
        if (!data?.token) return false
        localStorage.setItem(TOKEN_KEY, data.token)
        // Simpan token hasil rotasi. Respons grace (tab yang kalah balapan
        // rotasi) sengaja tidak membawa refreshToken — token current yang
        // sudah tersimpan tidak boleh ditimpa token lama.
        if (data.refreshToken) localStorage.setItem(REFRESH_KEY, data.refreshToken)
        set({
          token: data.token,
          refreshToken: data.refreshToken || (typeof localStorage === 'undefined' ? null : localStorage.getItem(REFRESH_KEY)) || rt,
          isAuthenticated: true,
        })
        return true
      } catch { return false } finally { refreshInFlight = null }
    })()
    return refreshInFlight
  },

  refreshIfExpiring: async () => {
    const rt = get().refreshToken || localStorage.getItem(REFRESH_KEY)
    if (!rt) return
    // Token yang tidak ada / tidak terbaca juga dianggap mepet: lebih baik
    // dicoba dulu daripada sesi yang masih bisa diselamatkan dibiarkan mati.
    if (!isTokenExpiring(get().token)) return
    await get().refresh()
  },

  checkAuth: async () => {
    const token = localStorage.getItem(TOKEN_KEY)
    if (!token) { set({ isLoading: false, isAuthenticated: false }); return }
    try {
      const response = await fetch('/api/auth/me', { headers: { 'Authorization': `Bearer ${token}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      if (response.ok) {
        const data = await response.json()
        set({ user: data.user, isAuthenticated: true, isLoading: false })
        return
      }
      // 401 DAN 403 sama-sama berarti "token tidak sah/kedaluwarsa": Express
      // dulu menjawab 403, versi Vercel menjawab 401. Keduanya hanya beda
      // kode, bukan beda arti bagi sesi yang masih punya refresh token.
      if (response.status === 401 || response.status === 403) {
        const ok = await get().refresh()
        if (ok) {
          const tok2 = localStorage.getItem(TOKEN_KEY)!
          const r2 = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${tok2}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
          if (r2.ok) {
            const d2 = await r2.json()
            set({ user: d2.user, token: tok2, isAuthenticated: true, isLoading: false })
            return
          }
        }
      }
      localStorage.removeItem(TOKEN_KEY)
      localStorage.removeItem(REFRESH_KEY)
      set({ user: null, token: null, refreshToken: null, isAuthenticated: false, isLoading: false })
    } catch (e) {
      // Gangguan jaringan/timeout bukan bukti sesi tidak sah — jangan
      // melempar user keluar kalau server sedang lambat atau-down sejenak.
      if (isNetworkError(e)) { set({ isLoading: false, isAuthenticated: !!token }); return }
      localStorage.removeItem(TOKEN_KEY)
      localStorage.removeItem(REFRESH_KEY)
      set({ user: null, token: null, refreshToken: null, isAuthenticated: false, isLoading: false })
    }
  }
}))
