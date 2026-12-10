import crypto from 'node:crypto'
import db from '../db.js'
import { serverAccounts, type ServerAccount } from './nexabotAccounts.js'

/**
 * Mode "cookie saja" untuk generate lewat pool akun ARKX Nxbot milik server.
 *
 * Kenapa ada
 * ----------
 * Hanya sesi cookie (jalur web /api/v1/generate) yang dihormati paket Unlimited
 * upstream. API key selalu bayar per video. Dulu, begitu cookie sebuah akun
 * sibuk, kedaluwarsa, atau ditolak, generate diam-diam pindah ke API key — biaya
 * operator bocor padahal akun cookie lain masih menganggur.
 *
 * Dengan mode ini aktif, job generate yang memakai kredensial server HANYA lewat
 * cookie: bergiliran di semua akun bersesi cookie, akun yang sesinya ditolak
 * (401/403) dilewati sementara dan admin diberi notifikasi. Kalau tidak ada sesi
 * yang bisa dipakai, generate ditolak (saldo direfund oleh pemanggil) — tidak
 * pernah dialihkan ke API key.
 *
 * Setelan `app_settings.nexabot_cookie_only`:
 *   • 'auto' (default, kosong) — aktif bila minimal satu akun pool punya cookie.
 *     Instalasi yang memang hanya punya API key tetap berjalan seperti dulu.
 *   • 'on'  — selalu aktif (pool tanpa cookie = generate lewat server ditolak).
 *   • 'off' — perilaku lama: cookie didahulukan, API key sebagai cadangan.
 * Env `NEXABOT_COOKIE_ONLY` dipakai bila app_settings kosong.
 *
 * Rute BACA (poll/unduh/cek saldo) tidak terpengaruh: tidak memakai kredit.
 * Endpoint yang memang hanya menerima API key (`kunciSaja`) juga tidak.
 */
export const COOKIE_ONLY_SETTING = 'nexabot_cookie_only'

export type CookieOnlySetting = 'auto' | 'on' | 'off'

function normalisasi(raw: unknown): CookieOnlySetting | null {
  if (raw === true) return 'on'
  if (raw === false) return 'off'
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return null
  if (['on', '1', 'true', 'ya', 'aktif'].includes(s)) return 'on'
  if (['off', '0', 'false', 'tidak', 'mati'].includes(s)) return 'off'
  if (s === 'auto' || s === 'otomatis') return 'auto'
  return null
}

/** Setelan apa adanya (app_settings → env → 'auto'). */
export function cookieOnlySetting(env: NodeJS.ProcessEnv = process.env): CookieOnlySetting {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(COOKIE_ONLY_SETTING) as
      | { value: string }
      | undefined
    const dariDb = normalisasi(row?.value)
    if (dariDb) return dariDb
  } catch {
    /* tabel belum siap — pakai env/default */
  }
  return normalisasi(env.NEXABOT_COOKIE_ONLY) ?? 'auto'
}

/** Simpan setelan. Nilai tak dikenal dilempar sebagai Error berpesan jelas. */
export function setCookieOnlySetting(value: unknown): CookieOnlySetting {
  const nilai = normalisasi(value)
  if (!nilai) throw new Error("Mode cookie saja harus 'auto', 'on', atau 'off'")
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
  ).run(COOKIE_ONLY_SETTING, nilai)
  return nilai
}

/** Apakah generate lewat kredensial server saat ini wajib lewat cookie. */
export function cookieOnlyActive(daftar: ServerAccount[] = serverAccounts()): boolean {
  const setelan = cookieOnlySetting()
  if (setelan === 'on') return true
  if (setelan === 'off') return false
  return daftar.some((a) => !!a.cookie)
}

// ── Sesi cookie yang ditolak upstream ─────────────────────────────────────
//
// Disimpan di memori proses bersama sidik jari cookie-nya. Begitu admin
// menempel cookie baru (sidik jari berubah), tanda kedaluwarsa otomatis hilang
// tanpa menunggu jeda. Restart proses juga menghapusnya — akun dicoba lagi
// sekali, dan bila masih ditolak, ditandai lagi.

/** Jeda sebelum akun yang sesinya ditolak dicoba lagi. */
export const SESI_DITOLAK_JEDA_MS = 30 * 60 * 1000

interface TandaSesi {
  sidikJari: string
  sampai: number
}

const sesiDitolak = new Map<string, TandaSesi>()
/** Notifikasi admin dikirim sekali per (akun, cookie) — bukan per request. */
const sudahDiberitahu = new Set<string>()

function sidikJariCookie(cookie: string): string {
  return crypto.createHash('sha256').update(`cookie\u0000${cookie}`).digest('hex').slice(0, 16)
}

/** Cookie akun ini boleh dipakai (ada, dan tidak sedang ditandai ditolak). */
export function cookieUsable(akun: Pick<ServerAccount, 'id' | 'cookie'>, now = Date.now()): boolean {
  if (!akun.cookie) return false
  const tanda = sesiDitolak.get(akun.id)
  if (!tanda) return true
  if (tanda.sidikJari !== sidikJariCookie(akun.cookie) || tanda.sampai <= now) {
    sesiDitolak.delete(akun.id)
    return true
  }
  return false
}

function beritahuAdmin(label: string): void {
  try {
    db.prepare('INSERT INTO notifications (title, message, type, target, user_id) VALUES (?, ?, ?, ?, ?)').run(
      'Sesi ARKX Nxbot kedaluwarsa',
      `Sesi akun "${label}" kedaluwarsa atau ditolak ARKX Nxbot. Tempel cookie baru di Pengaturan Sistem (daftar akun ARKX Nxbot), lalu tekan Cek. ` +
        'Selama itu generate dilayani akun cookie lain — tidak dialihkan ke API key berbayar.',
      'warning',
      'admins',
      null,
    )
  } catch (e) {
    console.warn('[nexabot-cookie-pool] gagal menulis notifikasi admin:', e)
  }
}

/**
 * Tandai sesi cookie akun ini ditolak upstream (401/403 saat membuat job).
 * Akun dilewati selama `SESI_DITOLAK_JEDA_MS` atau sampai cookie-nya diganti.
 */
export function tandaiSesiDitolak(accountId: string | null | undefined, cookie: string, now = Date.now()): void {
  if (!accountId || !cookie) return
  const sidikJari = sidikJariCookie(cookie)
  sesiDitolak.set(accountId, { sidikJari, sampai: now + SESI_DITOLAK_JEDA_MS })
  const akun = serverAccounts().find((a) => a.id === accountId)
  const label = akun?.label || accountId
  console.warn(`[nexabot-cookie-pool] sesi akun "${label}" ditolak upstream — dilewati sementara`)
  const kunci = `${accountId}:${sidikJari}`
  if (!sudahDiberitahu.has(kunci)) {
    sudahDiberitahu.add(kunci)
    beritahuAdmin(label)
  }
}

/** Lepas tanda (mis. setelah admin menekan Cek dan sesi terbukti sah). */
export function lepasTandaSesi(accountId: string): void {
  sesiDitolak.delete(accountId)
}

/** Label akun yang sesinya sedang ditandai ditolak — untuk dashboard admin. */
export function akunSesiDitolak(daftar: ServerAccount[] = serverAccounts()): string[] {
  return daftar.filter((a) => a.cookie && !cookieUsable(a)).map((a) => a.label)
}

// ── Giliran (round-robin) ──────────────────────────────────────────────────

let giliran = 0

/**
 * Putar daftar supaya titik mulainya bergiliran tiap panggilan. Pemilihan akun
 * tetap "yang lane-nya kosong lebih dulu"; giliran hanya mencegah akun pertama
 * selalu kebagian semua job saat job-job selesai cepat.
 */
export function urutanBergilir<T>(daftar: T[]): T[] {
  if (daftar.length <= 1) return [...daftar]
  const mulai = giliran % daftar.length
  giliran = (giliran + 1) % 1_000_000
  return [...daftar.slice(mulai), ...daftar.slice(0, mulai)]
}

/** Khusus test: kosongkan tanda sesi, notifikasi, dan giliran. */
export function resetCookiePoolState(): void {
  sesiDitolak.clear()
  sudahDiberitahu.clear()
  giliran = 0
}
