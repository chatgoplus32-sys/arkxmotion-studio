import dns from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { Agent } from 'undici'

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
 *
 * Cek hostname saja TIDAK cukup (P0-6 audit penuh 7 Des 2026): domain yang
 * lolos allowlist masih bisa resolve ke IP privat (DNS rebinding / DNS
 * penyerang), jadi `assertAllowedFireflyUrl` / `assertAllowedCleanVideoUrl`
 * juga me-resolve hostname dan menolak bila ADA SATU alamat hasil resolve
 * yang masuk jaringan privat. Varian sinkron `isAllowed*Url` hanya memeriksa
 * hostname — jangan dipakai sendirian sebelum fetch.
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
  // Hanya 443: host allowlist di port lain = pemindaian layanan lain di
  // host yang sama, bukan API/CDN sahnya (pola fetchSafePublic).
  if (parsed.port && Number(parsed.port) !== 443) return null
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

// ── Resolusi DNS + tolak IP privat hasil resolve (P0-6) ────────────────────
// Daftar ini sama dengan `uploadGuards.ts`, KECUALI `198.18.0.0/15`
// (benchmarking): rentang itu bukan jaringan internal — tidak ada layanan
// loopback/metadata di sana — jadi domain publik yang resolve ke sana tetap
// aman untuk di-fetch. Yang diblokir adalah alamat yang bisa menjangkau
// layanan internal VPS: loopback, RFC1918, link-local (termasuk metadata
// cloud 169.254.169.254), CGN, dan padanan IPv6-nya.
const blockedResolved = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedResolved.addSubnet(address, prefix, 'ipv4')
}
for (const [address, prefix] of [
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
  ['2001::', 32],
  ['2002::', 16],
] as const) {
  blockedResolved.addSubnet(address, prefix, 'ipv6')
}
blockedResolved.addAddress('::', 'ipv6')
blockedResolved.addAddress('::1', 'ipv6')

/** Benar bila alamat hasil resolve menunjuk ke jaringan privat/internal. */
/**
 * IPv4 yang tertanam di alamat NAT64 `64:ff9b::/96`, atau null.
 *
 * NAT64 menerjemahkan IPv6 → IPv4 apa pun, termasuk tujuan internal: menolak
 * seluruh prefix memang aman tapi juga memblokir host publik yang sah (DNS
 * operator seluler mengembalikan AAAA NAT64 untuk domain publik, menjadikan
 * generate RunningHub 403 tanpa sebab). Jadi alamatnya dibongkar lalu IPv4
 * di dalamnya diperiksa dengan daftar blokir yang sama.
 */
function ipv4DariNat64(address: string): string | null {
  const bersih = address.toLowerCase()
  if (!bersih.startsWith('64:ff9b::')) return null
  const ekor = bersih.slice('64:ff9b::'.length).split(':')
  if (ekor.length !== 2) return null
  const hi = parseInt(ekor[0], 16)
  const lo = parseInt(ekor[1], 16)
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.')
}

export function isBlockedResolvedAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return blockedResolved.check(address, 'ipv4')
  if (family === 6) {
    if (/^::ffff:/i.test(address)) return true
    // NAT64: yang menentukan aman/tidaknya adalah IPv4 tujuan aslinya.
    const nat64 = ipv4DariNat64(address)
    if (nat64) return blockedResolved.check(nat64, 'ipv4')
    return blockedResolved.check(address, 'ipv6')
  }
  return true
}

export interface ResolvedAddress {
  address: string
  family: number
}

/**
 * Resolve hostname dan tolak bila ada satu pun alamat yang privat/internal.
 * Gagal resolve juga ditolak (fail-closed): jangan fetch host yang tidak
 * bisa dipastikan alamatnya. Mengembalikan alamat tervalidasi supaya
 * pemanggil bisa mem-pin koneksi ke alamat itu (anti DNS-rebinding TOCTOU:
 * validasi lalu `fetch` biasa me-resolve ULANG, dan jawaban DNS kedua —
 * TTL 0, dikendalikan penyerang — bisa menunjuk IP internal).
 */
export async function resolvePublicAddresses(
  hostname: string,
  lookup?: (hostname: string) => Promise<Array<{ address: string; family?: number }>>,
  isBlocked: (address: string) => boolean = isBlockedResolvedAddress,
): Promise<ResolvedAddress[]> {
  let records: Array<{ address: string; family?: number }>
  try {
    records = lookup
      ? await lookup(hostname)
      : await dns.lookup(hostname, { all: true, verbatim: true })
  } catch {
    throw new Error('Domain tidak dapat di-resolve')
  }
  if (records.length === 0) throw new Error('Domain tidak dapat di-resolve')
  const out: ResolvedAddress[] = []
  for (const record of records) {
    if (isBlocked(record.address)) {
      throw new Error('Alamat hasil resolve tidak diizinkan')
    }
    out.push({ address: record.address, family: record.family || isIP(record.address) || 4 })
  }
  return out
}

/**
 * Lookup DNS yang HANYA mengembalikan alamat tervalidasi, apa pun hostname
 * yang ditanyakan stack jaringan. Inilah pin-nya: koneksi TCP/TLS pergi ke
 * IP hasil validasi, sedangkan Host header + SNI + verifikasi sertifikat
 * tetap memakai hostname asli dari URL (undici menurunkan ketiganya dari
 * URL, bukan dari hasil lookup).
 */
export function pinnedLookup(addresses: ResolvedAddress[]) {
  return (
    _hostname: string,
    options: { all?: boolean; family?: number } | ((err: Error | null, address?: unknown, family?: number) => void),
    callback?: (err: Error | null, address?: unknown, family?: number) => void,
  ): void => {
    const cb = (typeof options === 'function' ? options : callback) as (
      err: Error | null,
      address?: unknown,
      family?: number,
    ) => void
    const opts = typeof options === 'function' ? {} : options
    const cocok = opts.family ? addresses.filter((a) => a.family === opts.family) : addresses
    const pakai = cocok.length > 0 ? cocok : addresses
    if (opts.all) {
      cb(null, pakai.map((a) => ({ address: a.address, family: a.family })))
    } else {
      cb(null, pakai[0].address, pakai[0].family)
    }
  }
}

/**
 * Fetch ke URL dengan koneksi di-pin ke `addresses` (hasil
 * resolvePublicAddresses). Agent per-request ditutup begitu respons
 * diterima: undici menunggu body selesai dikonsumsi sebelum menutup
 * soket, jadi pemanggil tetap bisa men-stream body-nya.
 * Alamat kosong (IP literal yang sudah divalidasi / origin sendiri)
 * berarti fetch biasa tanpa pin.
 */
export async function fetchPinned(
  url: URL | string,
  init: RequestInit,
  addresses: ResolvedAddress[],
): Promise<Response> {
  if (addresses.length === 0) return fetch(url, init)
  const agent = new Agent({ connect: { lookup: pinnedLookup(addresses) as never } })
  try {
    // Global fetch Node adalah undici dan menerima `dispatcher` (pola yang
    // sama dengan dispatcher proxy MAAM): koneksi tetap pergi ke IP pin,
    // Host/SNI/verifikasi sertifikat tetap dari hostname URL.
    const res = await fetch(url.toString(), {
      ...init,
      dispatcher: agent,
    } as unknown as RequestInit)
    void agent.close().catch(() => {})
    return res
  } catch (err) {
    void agent.close().catch(() => {})
    throw err
  }
}

/**
 * URL Firefly yang boleh di-fetch: allowlist host Adobe + semua alamat hasil
 * resolve harus publik. Varian Pin ikut mengembalikan alamat tervalidasi
 * untuk di-pin ke koneksi (fetchPinned/fetchAllowlistedPinned) — validasi
 * saja lalu fetch biasa masih TOCTOU: fetch me-resolve ulang dan jawaban
 * DNS kedua bisa menunjuk IP internal. Throw bila tidak lolos (route → 403).
 */
export async function validateAllowedFireflyUrlPin(
  raw: unknown,
): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  const parsed = parseHttpUrl(raw)
  if (!parsed || !isAllowedFireflyUrl(raw)) {
    throw new Error('URL target tidak diizinkan (hanya host Adobe)')
  }
  const addresses = await resolvePublicAddresses(parsed.hostname)
  return { url: parsed, addresses }
}

export async function assertAllowedFireflyUrl(raw: unknown): Promise<URL> {
  return (await validateAllowedFireflyUrlPin(raw)).url
}

/**
 * URL video watermark-clean yang boleh diunduh: allowlist CDN RunningHub +
 * semua alamat hasil resolve harus publik. Varian Pin untuk koneksi ter-pin
 * (jangan serahkan URL mentah ke pengunduh lain yang me-resolve ulang,
 * mis. requests.get di Python). Throw bila tidak lolos.
 */
export async function validateAllowedCleanVideoUrlPin(
  raw: unknown,
): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  const parsed = parseHttpUrl(raw)
  if (!parsed || !isAllowedCleanVideoUrl(raw)) {
    throw new Error('videoUrl tidak diizinkan (hanya CDN RunningHub)')
  }
  const addresses = await resolvePublicAddresses(parsed.hostname)
  return { url: parsed, addresses }
}

export async function assertAllowedCleanVideoUrl(raw: unknown): Promise<URL> {
  return (await validateAllowedCleanVideoUrlPin(raw)).url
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

/** URL publik http/https port 80/443, tanpa kredensial, resolve harus publik. */
export async function assertSafePublicUrl(raw: unknown): Promise<URL> {
  return (await validateSafePublicUrl(raw)).url
}

/**
 * Sama seperti assertSafePublicUrl, tapi ikut mengembalikan alamat hasil
 * resolve tervalidasi untuk di-pin ke koneksi (fetchPinned). IP literal
 * publik tidak butuh pin — alamatnya sudah tertulis di URL.
 */
export async function validateSafePublicUrl(
  raw: unknown,
): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  if (typeof raw !== 'string' || !raw) throw new Error('URL tidak valid')
  let parsed: URL
  try { parsed = new URL(raw) } catch { throw new Error('URL tidak valid') }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Skema URL tidak diizinkan')
  if (parsed.username || parsed.password) throw new Error('URL berkredensial tidak diizinkan')
  const port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80)
  if (port !== 80 && port !== 443) throw new Error('Port URL tidak diizinkan')
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host)) {
    if (isBlockedResolvedAddress(host)) throw new Error('Alamat internal tidak diizinkan')
    return { url: parsed, addresses: [] }
  }
  if (isPrivateHostname(parsed.hostname) || parsed.hostname.endsWith('.local') || parsed.hostname.endsWith('.internal')) {
    throw new Error('Alamat internal tidak diizinkan')
  }
  const addresses = await resolvePublicAddresses(parsed.hostname)
  return { url: parsed, addresses }
}

/**
 * Fetch dengan redirect manual: tiap hop divalidasi ulang anti-SSRF dan
 * koneksinya di-pin ke alamat hasil validasi hop itu (anti TOCTOU
 * DNS-rebinding antara validasi dan connect).
 */
export async function fetchSafePublic(raw: string, init: RequestInit = {}, maxRedirects = 3): Promise<Response> {
  let current = raw
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url, addresses } = await validateSafePublicUrl(current)
    const res = await fetchPinned(url, { ...init, redirect: 'manual' }, addresses)
    if (![301, 302, 303, 307, 308].includes(res.status)) return res
    const loc = res.headers.get('location')
    if (!loc) return res
    try { await res.body?.cancel() } catch { /* abaikan */ }
    current = new URL(loc, url).toString()
  }
  throw new Error('Terlalu banyak redirect')
}

/** Validator allowlist yang mengembalikan alamat tervalidasi untuk di-pin. */
export type PinValidator = (
  raw: string,
) => Promise<{ url: URL; addresses: ResolvedAddress[] }>

export interface FetchAllowlistedOptions {
  maxRedirects?: number
  /** Hasil validasi hop pertama yang sudah dilakukan pemanggil (hindari resolve ganda). */
  initial?: { url: URL; addresses: ResolvedAddress[] }
  /**
   * Dispatcher proxy (MAAM): resolusi DNS target terjadi di sisi proxy,
   * jadi pin IP lokal tidak bisa diterapkan — koneksi CONNECT memakai
   * hostname. Allowlist + validasi resolve publik tetap jalan tiap hop;
   * sisa risiko rebinding ada di jaringan proxy, bukan VPS ini.
   */
  dispatcher?: unknown
  /** Buang Authorization/Cookie saat redirect lintas origin (default true, paritas fetch bawaan). */
  stripSensitiveOnCrossOrigin?: boolean
}

function headersToRecord(headers: RequestInit['headers']): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headers) return out
  new Headers(headers as ConstructorParameters<typeof Headers>[0]).forEach((v, k) => { out[k] = v })
  return out
}

/**
 * Fetch jalur allowlist dengan pin IP + redirect manual: tiap hop
 * divalidasi ulang oleh `validatePin` (allowlist host + resolve publik)
 * dan koneksinya di-pin ke alamat hasil validasi hop itu. Ini menutup
 * TOCTOU DNS-rebinding yang tersisa bila pemanggil hanya memvalidasi
 * lalu `fetch` biasa (resolve kedua dikendalikan penyerang) atau
 * membiarkan fetch mengikuti redirect ke host di luar allowlist.
 * Semantik redirect meniru fetch bawaan: 301/302/303 mengubah POST
 * menjadi GET tanpa body, 307/308 mempertahankan method+body.
 */
export async function fetchAllowlistedPinned(
  raw: string,
  init: RequestInit,
  validatePin: PinValidator,
  opts: FetchAllowlistedOptions = {},
): Promise<Response> {
  const maxRedirects = opts.maxRedirects ?? 3
  let pin = opts.initial ?? (await validatePin(raw))
  let method = (init.method || 'GET').toUpperCase()
  let body = init.body
  let headers = headersToRecord(init.headers)
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const hopInit: RequestInit = {
      ...init,
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      redirect: 'manual',
    }
    const res = opts.dispatcher
      ? await fetch(pin.url.toString(), { ...hopInit, dispatcher: opts.dispatcher } as RequestInit)
      : await fetchPinned(pin.url, hopInit, pin.addresses)
    if (![301, 302, 303, 307, 308].includes(res.status)) return res
    const loc = res.headers.get('location')
    if (!loc) return res
    try { await res.body?.cancel() } catch { /* abaikan */ }
    if (hop === maxRedirects) throw new Error('Terlalu banyak redirect')
    const next = new URL(loc, pin.url)
    // Hop berikutnya WAJIB lolos allowlist yang sama sebelum di-fetch.
    const nextPin = await validatePin(next.toString())
    if (opts.stripSensitiveOnCrossOrigin !== false && nextPin.url.origin !== pin.url.origin) {
      headers = { ...headers }
      delete headers.authorization
      delete headers.cookie
    }
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
      if (method !== 'HEAD') method = 'GET'
      body = undefined
      headers = { ...headers }
      delete headers['content-type']
      delete headers['content-length']
    }
    pin = nextPin
  }
  throw new Error('Terlalu banyak redirect')
}
