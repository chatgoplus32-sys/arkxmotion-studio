/**
 * Penjaga SSRF untuk relay publik — satu tempat untuk semua validasi URL/task.
 *
 * Dua relay publik pernah meneruskan URL apa pun dari pemanggil ke `fetch` /
 * `requests.get` tanpa auth (P0 audit animasi 7 Des 2026): siapa pun bisa
 * menyuruh VPS mengambil layanan internal di `127.0.0.1`. Pola blokir IP
 * privat di sini sama dengan yang sudah dipakai `publicVideoProxy.ts`.
 *
 * Aturan:
 *   • Firefly  → hanya host Adobe (`firefly.adobe.io`,
 *     `firefly-3p.ff.adobe.io`, dan subdomain `*.adobe.io` lain seperti
 *     `bks-epo*.adobe.io` untuk polling job). Dipakai `publicFirefly.ts`.
 *   • Watermark-clean → hanya CDN RunningHub (`*.xiaoyaoyou.com`).
 *     Dipakai `publicRunninghubWatermark.ts` dan auto-clean internal di
 *     `publicRunninghub.ts`. URL dari upstream tetap harus lolos allowlist
 *     yang sama — jangan percaya begitu saja pada hasil query task.
 *   • taskId → hanya `[A-Za-z0-9_-]{1,128}`. Dipakai di mana pun taskId
 *     masuk ke nama file (`clean_<taskId>.mp4`), supaya `../` tidak bisa
 *     menulis/membaca file di luar folder tujuan.
 */

const PRIVATE_HOST_RE = [
  /^localhost$/,
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^::1$/,
  /^fc00:/i,
  /^fe80:/i,
  /^ff00:/i,
]

export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return PRIVATE_HOST_RE.some((re) => re.test(host))
}

function parseHttpUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || !raw) return null
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  if (isPrivateHostname(parsed.hostname)) return null
  return parsed
}

/** URL yang boleh di-fetch proxy Firefly: hanya host Adobe, hanya HTTPS. */
export function isAllowedFireflyUrl(raw: unknown): boolean {
  const parsed = parseHttpUrl(raw)
  if (!parsed) return false
  const host = parsed.hostname.toLowerCase()
  return host === 'firefly.adobe.io' || host === 'firefly-3p.ff.adobe.io' || host.endsWith('.adobe.io')
}

/** URL video yang boleh diunduh watermark-cleaner: hanya CDN RunningHub. */
export function isAllowedCleanVideoUrl(raw: unknown): boolean {
  const parsed = parseHttpUrl(raw)
  if (!parsed) return false
  const host = parsed.hostname.toLowerCase()
  return host === 'xiaoyaoyou.com' || host.endsWith('.xiaoyaoyou.com')
}

/** taskId yang aman dipakai sebagai bagian nama file. */
export function isSafeTaskId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)
}

/**
 * Path relatif untuk mode GET Firefly (`/v1/<path>`). Host sudah dikunci ke
 * `firefly.adobe.io`, tapi path `../` tetap bisa keluar dari `/v1/` — tolak
 * segmen `..`, slash ganda, dan karakter di luar `[A-Za-z0-9._-/]`.
 */
export function isSafeFireflyPath(path: string): boolean {
  return /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(path) && !path.split('/').includes('..')
}

/** Batas unduhan watermark-cleaner: video RH normal jauh di bawah ini. */
export const MAX_CLEAN_DOWNLOAD_BYTES = 500 * 1024 * 1024

/** Batas clean bersamaan lewat HTTP (anti-DoS ffmpeg). */
export const MAX_CONCURRENT_CLEANS = 2
