import crypto from 'node:crypto'

import db from '../db.js'
import { parseNexabotCreditsStatus } from '../../shared/nexabotCreditsStatus.js'

export { parseNexabotCreditsStatus }
import {
  hasActiveUnlimited,
  masterDailyCap,
  masterKeyMode,
  memberMayUseMasterKey,
  underDailyCap,
  type Kelayakan,
} from './nexabotMasterKey.js'

/**
 * Sesi login nexabot.id milik operator (jalur Unlimited).
 *
 * Bedanya dengan kunci induk
 * --------------------------
 * API key selalu pay-as-you-go (0,3 cr/video Omni Flash 1.2, 0,2 cr Omni
 * Lama 10s) walau akunnya punya paket Unlimited. Hanya cookie login web yang
 * dihormati paket Unlimited — generate
 * lewat /api/v1/generate tidak memotong kredit. Karena itu operator bisa
 * menyimpan SATU cookie sesi di server, dan member dengan Paket Unlimited aktif
 * memakainya tanpa pernah melihat nilainya.
 *
 * Siapa yang boleh memakainya
 * ---------------------------
 * Mengikuti `NEXABOT_MASTER_KEY_MODE`:
 *   • `unlimited` — hanya member dengan Paket Unlimited aktif;
 *   • `unlimited-or-balance` (default) — Unlimited atau punya saldo, sama
 *     seperti kunci induk. Member bersaldo tetap memakai sesi ini kalau kunci
 *     API operator tidak tersedia/ditolak, sehingga top up saldo langsung bisa
 *     dipakai generate.
 *
 * Cookie disimpan di `app_settings` dan TIDAK pernah dikirim balik ke browser,
 * termasuk ke browser admin. Dashboard hanya menampilkan status + hasil cek.
 */

export const MASTER_COOKIE_SETTING = 'nexabot_master_cookie'

/** Sama seperti relay: bisa diarahkan ke upstream tiruan saat tes. */
const NEXABOT_BASE = (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')

/**
 * Normalisasi paste cookie dari berbagai bentuk:
 *  - cookie mentah:            `session=abc; x=1`
 *  - header dump:              `Cookie: session=abc; x=1`
 *  - "Copy as cURL (bash)":    `curl '…' -H 'cookie: session=abc' …`
 *  - "Copy as fetch" / JSON:   `{"cookie":"session=abc"}`
 *
 * Cermin `parseNexabotCookieInput` di klien. Nilai disimpan sebagai header
 * Cookie satu baris — newline dibuang supaya tidak bisa dipakai menyusupkan
 * header lain.
 */
export function parseCookieInput(raw: string): string {
  const bersih = (value: string) => value.replace(/[\r\n]+/g, ' ').trim()

  let s = bersih(raw || '')
  if (!s) return ''

  const headerMatch = s.match(/(?:^|[\s'"-])(?:cookie|Cookie):\s*([^'"\r\n\s][^'"\r\n]*)/)
  if (headerMatch?.[1]?.trim()) return bersih(headerMatch[1])

  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      const obj = JSON.parse(s)
      const c = obj?.cookie || obj?.Cookie || obj?.headers?.cookie || obj?.headers?.Cookie
      if (typeof c === 'string' && c.trim()) return bersih(c)
    } catch { /* bukan JSON valid — lanjut sebagai string biasa */ }
  }

  const looseMatch = s.match(/cookie\s*:\s*['"]?\s*([^'"\r\n;\s][^'"\r\n]*)/i)
  if (looseMatch?.[1]?.trim()) return bersih(looseMatch[1])

  s = s.replace(/^-+[Hh]?\s*/, '').replace(/^['"]+|['"]+$/g, '').trim()
  // Header Cookie WAJIB satu baris; karakter di luar ASCII juga ditolak klien.
  return s.replace(/[^\x20-\x7E]/g, '').trim()
}

/** Apakah hasil parse layak disimpan sebagai header Cookie. */
export function isValidCookie(value: string): boolean {
  return value.length >= 8 && value.length <= 4096 && value.includes('=') && !/\s{2,}/.test(value)
}

function storedMasterCookie(): string | null {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(MASTER_COOKIE_SETTING) as
      | { value: string }
      | undefined
    const nilai = (row?.value || '').trim()
    return nilai || null
  } catch {
    return null
  }
}

/**
 * Cookie efektif. Tidak ada fallback .env: cookie sesi kedaluwarsa lebih cepat
 * daripada kunci, dan menyimpannya di berkas .env membuat rotasinya menyakitkan.
 */
export function masterCookie(): string | null {
  if (masterKeyMode() === 'off') return null
  return storedMasterCookie()
}

export interface MasterCookieStatus {
  configured: boolean
  source: 'database' | 'none'
  mode: ReturnType<typeof masterKeyMode>
  daily_cap: number
}

/** Status untuk dashboard admin. Nilai cookie TIDAK pernah ikut dikembalikan. */
export function masterCookieStatus(): MasterCookieStatus {
  return {
    configured: !!masterCookie(),
    source: masterCookie() ? 'database' : 'none',
    mode: masterKeyMode(),
    daily_cap: masterDailyCap(),
  }
}

/**
 * Kebijakan relay untuk cookie server.
 *
 * Mode `unlimited`: hanya member dengan Paket Unlimited aktif.
 * Mode `unlimited-or-balance` (default): aturannya sama dengan kunci induk —
 * Unlimited ATAU punya saldo. Ini yang membuat member baru "cukup top up saldo
 * lalu bisa generate" walau kunci API operator belum tersedia atau ditolak
 * upstream: sesi cookie yang sah tetap bisa melayani mereka.
 */
export function memberMayUseMasterCookie(userId: number): Kelayakan {
  const mode = masterKeyMode()
  if (mode === 'off') return { ok: false, reason: 'Kunci induk ARKX Nxbot dimatikan di server' }
  if (mode === 'unlimited') {
    return hasActiveUnlimited(userId)
      ? { ok: true, reason: 'Paket Unlimited aktif' }
      : { ok: false, reason: 'Sesi Unlimited milik server hanya untuk member dengan Paket Unlimited aktif' }
  }
  return memberMayUseMasterKey(userId)
}

/** Kelayakan lengkap (konfigurasi + paket + batas harian), dipakai relay & wallet. */
export function masterCookieEligibility(userId: number): Kelayakan {
  if (!masterCookie()) {
    return { ok: false, reason: 'Sesi Unlimited ARKX Nxbot milik server belum diatur admin' }
  }
  const izin = memberMayUseMasterCookie(userId)
  if (!izin.ok) return izin
  const cap = underDailyCap(userId)
  if (!cap.ok) return cap
  return { ok: true, reason: masterDailyCap() > 0 ? `${izin.reason} · ${cap.reason}` : izin.reason }
}

export interface MasterCookieCheck {
  ok: boolean
  /** Sesi diterima upstream dan masa berlaku paket belum lewat. */
  active: boolean
  unlimited: boolean
  plan: string | null
  until: string | null
  /** Saldo kredit biasa (bukan Premium Credit, bukan tarif). */
  balance: number | null
  email: string | null
  telegram_id: string | null
  status: number | null
  /** Masa berlaku paket terbaca sudah lewat. */
  expired?: boolean
  /** Premium Credit dari respons credits bila upstream menyertakannya. */
  premium_balance?: number | null
  premium_active?: boolean | null
  premium_until?: string | null
  /**
   * Nama kunci respons upstream (tanpa nilai, kunci mirip rahasia disaring)
   * untuk diagnostik bentuk respons di panel admin.
   */
  response_keys?: string[]
  /** true = gangguan gateway (timeout/429/5xx), cookie belum tentu mati. */
  transient?: boolean
  error?: string
}

const KOSONG: MasterCookieCheck = {
  ok: false, active: false, unlimited: false, plan: null, until: null,
  balance: null, email: null, telegram_id: null, status: null,
  expired: false, premium_balance: null, premium_active: null,
  premium_until: null, response_keys: [],
}

/**
 * Probe status sesi tersimpan lewat dua endpoint upstream sekaligus:
 *   • GET /api/v1/credits — otoritas validitas sesi + saldo kredit biasa.
 *     Bentuk live-nya terbukti hanya {ok, telegram_id, registered, credit},
 *     tanpa field paket sama sekali.
 *   • GET /api/auth/me — profil sesi; sumber status paket Unlimited.
 *     Tanpa sesi endpoint ini menjawab {ok:false, authenticated:false}.
 *
 * Semantik gabung (sengaja konservatif):
 *   • `ok`/`active`/`status`/`error`/`transient` SELALU dari credits,
 *     persis seperti sebelum auth/me ditambahkan. Credits 401/403 tetap
 *     "cookie ditolak" walau auth/me bilang authenticated — probe ini tidak
 *     boleh menutupi cookie mati, dan fallback kunci API di saldo penyedia
 *     bergantung pada `ok:false` itu.
 *   • Field paket (unlimited/plan/until/expired) dari auth/me menang bila
 *     auth/me punya sinyal paket apa pun (flag/nama/masa berlaku); bila
 *     tidak, field paket credits dipakai seperti dulu.
 *   • Saldo kredit biasa dan Premium Credit tetap dari credits.
 *   • Kegagalan auth/me (network/401/JSON rusak/tidak authenticated) tidak
 *     pernah menggagalkan cek yang credits-nya berhasil.
 *   • `response_keys`: kunci credits apa adanya + kunci auth/me berprefix
 *     `auth.`, nama kunci saja, kunci mirip rahasia disaring parser.
 *
 * `cookieOverride` dipakai panel admin untuk memeriksa SATU akun dari pool
 * tanpa mengubah sesi akun utama.
 */
export interface CheckMasterCookieOpts {
  /**
   * Pakai cache singkat per cookie (45 dtk sukses, 10 dtk gagal) — untuk
   * status semua akun pool supaya membuka panel tidak membombardir upstream.
   * Tombol cek per akun tidak memakai cache: admin menekan Cek berarti segar.
   */
  cache?: boolean
  now?: number
}

const CACHE_CEK_MS = 45_000
const CACHE_CEK_GAGAL_MS = 10_000
const cacheCek = new Map<string, { at: number; hasil: MasterCookieCheck }>()

/** Kunci cache = hash cookie, bukan nilainya. */
function kunciCacheCek(cookies: string): string {
  return crypto.createHash('sha256').update(cookies).digest('hex')
}

export async function checkMasterCookie(
  timeoutMs = 20000,
  cookieOverride?: string | null,
  opts: CheckMasterCookieOpts = {},
): Promise<MasterCookieCheck> {
  const cookies = cookieOverride != null ? cookieOverride.trim() : masterCookie()
  if (!cookies) return { ...KOSONG, error: 'Sesi Unlimited server belum diatur' }

  const now = opts.now ?? Date.now()
  const kunciCache = opts.cache ? kunciCacheCek(cookies) : null
  if (kunciCache) {
    const simpan = cacheCek.get(kunciCache)
    if (simpan) {
      const ttl = simpan.hasil.ok ? CACHE_CEK_MS : CACHE_CEK_GAGAL_MS
      if (now - simpan.at < ttl) return simpan.hasil
    }
  }

  const simpanCache = (hasil: MasterCookieCheck): MasterCookieCheck => {
    if (kunciCache) cacheCek.set(kunciCache, { at: now, hasil })
    return hasil
  }

  const headers = { Cookie: cookies, Origin: NEXABOT_BASE, Referer: `${NEXABOT_BASE}/`, Accept: 'application/json' }
  const ambil = (jalur: string) => fetch(`${NEXABOT_BASE}${jalur}`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  })

  // auth/me jalan paralel dan kegagalannya selalu ditelan: ia hanya
  // memperkaya field paket + diagnostik, tidak menentukan ok/tidaknya cek.
  const authPromise = (async () => {
    try {
      const res = await ambil('/api/auth/me')
      if (!res.ok) return null
      const raw = await res.json().catch(() => null) as any
      if (!raw || typeof raw !== 'object') return null
      const parsed = parseNexabotCreditsStatus(raw, now)
      // authenticated:false eksplisit = tidak ada sesi; jangan pakai
      // field paket apa pun dari respons itu.
      if (parsed.authenticated === false) return null
      return parsed
    } catch {
      return null
    }
  })()

  const gabungKunci = (creditsKeys: string[], auth: ReturnType<typeof parseNexabotCreditsStatus> | null): string[] => {
    const hasil = [...creditsKeys]
    if (auth) {
      for (const k of auth.responseKeys) {
        if (hasil.length >= 60) break
        hasil.push(`auth.${k}`)
      }
    }
    return hasil.slice(0, 60)
  }

  try {
    const res = await ambil('/api/v1/credits')
    if (res.status === 401 || res.status === 403) {
      const auth = await authPromise
      return simpanCache({
        ...KOSONG,
        status: res.status,
        response_keys: gabungKunci([], auth),
        error: 'Cookie sesi ditolak / kedaluwarsa — login ulang di nexabot.id lalu paste cookie baru',
      })
    }
    if (!res.ok) {
      const auth = await authPromise
      return simpanCache({
        ...KOSONG,
        // Paket dari auth/me tetap dilaporkan untuk diagnostik, tapi ok
        // tetap false: credits adalah otoritas validitas sesi.
        unlimited: auth?.unlimited ?? false,
        plan: auth?.plan ?? null,
        until: auth?.until ?? null,
        expired: auth?.expired ?? false,
        status: res.status,
        transient: res.status === 408 || res.status === 429 || res.status >= 500,
        response_keys: gabungKunci([], auth),
        error: `Cek sesi gagal: HTTP ${res.status}`,
      })
    }

    const raw = await res.json().catch(() => null) as any
    if (!raw || raw.ok === false) {
      const auth = await authPromise
      return simpanCache({
        ...KOSONG,
        status: res.status,
        response_keys: gabungKunci([], auth),
        error: (raw as any)?.error || 'Respons sesi tidak dikenali',
      })
    }

    // Parser bersama server/klien: snake_case lama + camelCase live +
    // premium_credit{balance,active,until} dari docs publik. Lihat
    // shared/nexabotCreditsStatus.ts.
    const status = parseNexabotCreditsStatus(raw, now)
    const auth = await authPromise
    // auth/me menang untuk field paket bila ia punya sinyal paket apa pun;
    // tanpa sinyal, field paket credits dipakai seperti sebelum patch ini.
    const authPunyaPaket = !!auth
      && (auth.unlimitedFlag !== null || auth.plan !== null || auth.until !== null || auth.expired)
    const paket = authPunyaPaket ? auth : status
    return simpanCache({
      ok: true,
      active: !paket.expired,
      unlimited: paket.unlimited,
      plan: paket.plan,
      until: paket.until,
      balance: status.balance,
      email: status.email ?? auth?.email ?? null,
      telegram_id: status.telegramId ?? auth?.telegramId ?? null,
      status: res.status,
      expired: paket.expired,
      premium_balance: status.premiumBalance,
      premium_active: status.premiumActive,
      premium_until: status.premiumUntil,
      response_keys: gabungKunci(status.responseKeys, auth),
    })
  } catch (err: any) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    const auth = await authPromise
    return simpanCache({
      ...KOSONG,
      unlimited: auth?.unlimited ?? false,
      plan: auth?.plan ?? null,
      until: auth?.until ?? null,
      expired: auth?.expired ?? false,
      transient: true,
      response_keys: gabungKunci([], auth),
      error: timeout ? 'Cek sesi timeout — upstream tidak menjawab' : `Cek sesi gagal: ${err?.message || err}`,
    })
  }
}
