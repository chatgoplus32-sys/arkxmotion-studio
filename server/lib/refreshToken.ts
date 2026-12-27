/**
 * Refresh token member: hash di DB + rotasi + grace (dual-read legacy).
 *
 * Dulu `users.refresh_token` menyimpan JWT refresh apa adanya (plaintext):
 * bocornya file DB = bocornya sesi semua member yang sedang login, persis
 * seperti password plaintext. Sekarang yang disimpan hanya hash SHA-256-nya
 * di `refresh_token_hash` (pola yang sama dengan akun portal arkxApi.ts —
 * tokennya sendiri JWT acak berumur pendek, jadi hash cepat cukup; yang
 * dicari bukan ketahanan brute-force password).
 *
 * Migrasi tanpa logout massal, tiga lapis:
 * 1. Boot migration (server/db.ts) meng-hash semua plaintext lama lalu
 *    mengosongkan kolom plaintext-nya. Token yang dipegang member tidak
 *    berubah, jadi sesi yang sedang jalan tetap sah.
 * 2. Dual-read: baris yang plaintext-nya masih ada (ditulis kode lama saat
 *    rolling deploy / rollback lalu deploy lagi) tetap diterima sebagai
 *    token "current", dan dibersihkan pada penulisan berikutnya.
 * 3. Grace rotasi: tiap /refresh menerbitkan refresh token BARU (rotasi).
 *    Token sebelumnya disimpan sebagai `refresh_prev_hash` dan masih
 *    diterima sampai `refresh_prev_expires`, supaya tab lain yang masih
 *    memegang token lama (cookie/localStorage belum sempat berganti) atau
 *    retry setelah respons hilang tidak langsung terlempar ke /login.
 *
 * Umur grace dibedakan dari format token yang dirotasi:
 * - Token legacy (tanpa `jti`, diterbitkan sebelum rotasi ada): klien lama
 *   yang masih terbuka tidak menyimpan refresh token baru dari respons
 *   /refresh, jadi token legacy-nya harus tetap bisa dipakai lebih lama —
 *   24 jam sejak rotasi pertama, tidak diperpanjang pada pemakaian grace,
 *   dan tidak pernah melewati `exp` JWT itu sendiri. Token legacy hilang
 *   sendiri paling lambat 7 hari setelah deploy (umur refresh token).
 * - Token baru (punya `jti`): klien baru menyimpan hasil rotasi, jadi grace
 *   cukup 120 detik untuk menutup balapan antar-tab/retry.
 */
import crypto from 'crypto'

export const REFRESH_GRACE_MS = 24 * 60 * 60 * 1000
export const REFRESH_LEGACY_GRACE_MS = 24 * 60 * 60 * 1000

/** Kolom refresh pada baris `users` yang relevan untuk pencocokan. */
export interface RefreshTokenRow {
  refresh_token?: string | null
  refresh_token_hash?: string | null
  refresh_prev_hash?: string | null
  refresh_prev_expires?: string | null
}

export type RefreshTokenMatch = 'current' | 'prev' | 'none'

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Bandingkan dua string rahasia tanpa bocor lewat timing. */
function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb)
}

/**
 * Cocokkan token yang disajikan klien dengan baris DB.
 * - 'current': hash-nya sama dengan `refresh_token_hash`, atau (dual-read
 *   legacy) sama persis dengan plaintext `refresh_token` yang belum termigrasi.
 * - 'prev': hash-nya sama dengan `refresh_prev_hash` DAN masa grace belum habis.
 * - 'none': selain itu (sudah logout/rotasi lewat grace/dicabut).
 */
export function matchRefreshToken(
  row: RefreshTokenRow | null | undefined,
  presented: string,
  now: number = Date.now(),
): RefreshTokenMatch {
  if (!row || !presented) return 'none'
  const presentedHash = hashRefreshToken(presented)
  if (row.refresh_token_hash && safeEqual(row.refresh_token_hash, presentedHash)) return 'current'
  if (row.refresh_token && safeEqual(row.refresh_token, presented)) return 'current'
  if (row.refresh_prev_hash && safeEqual(row.refresh_prev_hash, presentedHash)) {
    const graceUntil = row.refresh_prev_expires ? new Date(row.refresh_prev_expires).getTime() : 0
    if (Number.isFinite(graceUntil) && graceUntil > now) return 'prev'
  }
  return 'none'
}

/** Token legacy = diterbitkan sebelum rotasi ada, belum punya `jti` acak. */
export function isLegacyRefreshPayload(payload: { jti?: unknown } | null | undefined): boolean {
  return !payload || typeof payload.jti !== 'string' || payload.jti.length === 0
}

/**
 * Batas grace (epoch ms) untuk token yang baru saja dirotasi keluar.
 * Tidak pernah melewati `exp` JWT token lama itu sendiri.
 */
export function refreshGraceUntil(
  payload: { jti?: unknown; exp?: unknown } | null | undefined,
  now: number = Date.now(),
): number {
  const windowMs = isLegacyRefreshPayload(payload) ? REFRESH_LEGACY_GRACE_MS : REFRESH_GRACE_MS
  const expMs = typeof payload?.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : Infinity
  return Math.min(now + windowMs, expMs)
}
