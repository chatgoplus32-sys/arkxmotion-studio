import { BlockList, isIP } from 'node:net'
import { fetchPinned, resolvePublicAddresses, type ResolvedAddress } from './ssrfGuard.js'

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024
const FETCH_TIMEOUT_MS = 120_000
const MAX_REDIRECTS = 3
const RATE_WINDOW_MS = 10 * 60 * 1000
const RATE_LIMIT = 60

export class UploadError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

const blockedAddresses = new BlockList()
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
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedAddresses.addSubnet(address, prefix, 'ipv4')
}
for (const [address, prefix] of [
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
  ['2001::', 32],
  ['2002::', 16],
] as const) {
  blockedAddresses.addSubnet(address, prefix, 'ipv6')
}
blockedAddresses.addAddress('::', 'ipv6')
blockedAddresses.addAddress('::1', 'ipv6')

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata', 'metadata.google.internal', 'instance-data'])

const MIME_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/x-m4v': 'm4v',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}
const EXT_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  m4v: 'video/x-m4v',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return blockedAddresses.check(address, 'ipv4')
  if (family === 6) {
    if (/^::ffff:/i.test(address)) return true
    return blockedAddresses.check(address, 'ipv6')
  }
  return true
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  )
}

/** Tolak URL yang bisa dipakai menjangkau jaringan internal (SSRF). */
export async function assertSafeSourceUrl(raw: string): Promise<URL> {
  return (await assertSafeSourceUrlPin(raw)).url
}

/**
 * Sama seperti assertSafeSourceUrl, tapi ikut mengembalikan alamat hasil
 * resolve tervalidasi untuk di-pin ke koneksi (fetchPinned, anti TOCTOU
 * DNS-rebinding). Pemanggil yang fetch sendiri SETELAH validasi ini tanpa
 * pin masih punya celah resolve-kedua — pakai varian ini + fetchPinned.
 */
export async function assertSafeSourceUrlPin(
  raw: string,
): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new UploadError(400, 'URL tidak valid')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UploadError(400, 'Hanya URL http/https yang diizinkan')
  }
  if (url.username || url.password) {
    throw new UploadError(400, 'URL tidak boleh memuat kredensial')
  }
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80)
  if (port !== 80 && port !== 443) throw new UploadError(400, 'Port URL tidak diizinkan')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!host) throw new UploadError(400, 'URL tanpa host tidak diizinkan')
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new UploadError(400, 'Alamat tujuan tidak diizinkan')
    return { url, addresses: [] }
  }
  if (isBlockedHostname(host)) throw new UploadError(400, 'Alamat tujuan tidak diizinkan')

  let addresses: ResolvedAddress[]
  try {
    addresses = await resolvePublicAddresses(host, undefined, isBlockedAddress)
  } catch (err) {
    if (err instanceof Error && /tidak diizinkan/.test(err.message)) {
      throw new UploadError(400, 'Alamat tujuan tidak diizinkan')
    }
    throw new UploadError(400, 'Domain sumber tidak dapat di-resolve')
  }
  return { url, addresses }
}

/** Tentukan MIME + ekstensi yang aman; hanya media yang dikenal. */
export function resolveMediaType(contentType: string, fileName = ''): { mimeType: string; ext: string } {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase()
  if (MIME_EXT[mime]) return { mimeType: mime, ext: MIME_EXT[mime] }

  if (!mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream') {
    const base = String(fileName || '').split(/[\\/]/).pop() || ''
    const match = base.match(/\.([a-z0-9]{1,8})$/i)
    const guessed = match ? EXT_MIME[match[1].toLowerCase()] : undefined
    if (guessed && match) return { mimeType: guessed, ext: match[1].toLowerCase() }
  }
  throw new UploadError(400, 'Tipe file tidak didukung (hanya video/audio/gambar)')
}

// ── Magic bytes: tipe file ditentukan isi, bukan klaim klien ───────────────
// resolveMediaType percaya Content-Type/nama file dari pengirim: HTML/JS/
// executable yang dinamai "video.mp4" + Content-Type video/mp4 lolos, lalu
// disimpan dan disajikan dari origin aplikasi (stored XSS / hosting file
// jahat). Sniff di bawah membaca tanda tangan format sungguhan; yang tidak
// dikenali ditolak, yang dikenali memakai MIME/ekstensi kanonis hasil sniff
// (klaim "png" berisi JPEG disimpan sebagai .jpg, bukan .png berisi JPEG).

function ascii(buf: Buffer, start: number, len: number): string {
  return buf.subarray(start, start + len).toString('latin1')
}

function startsWithBytes(buf: Buffer, bytes: number[]): boolean {
  return buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b)
}

/** Tipe media dari magic bytes, atau null bila tidak dikenali/bukan media. */
export function sniffMediaType(buf: Buffer): { mimeType: string; ext: string } | null {
  if (!buf || buf.length < 4) return null
  // Gambar
  if (startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mimeType: 'image/png', ext: 'png' }
  }
  if (startsWithBytes(buf, [0xff, 0xd8, 0xff])) return { mimeType: 'image/jpeg', ext: 'jpg' }
  if (ascii(buf, 0, 6) === 'GIF87a' || ascii(buf, 0, 6) === 'GIF89a') {
    return { mimeType: 'image/gif', ext: 'gif' }
  }
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WEBP') {
    return { mimeType: 'image/webp', ext: 'webp' }
  }
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WAVE') {
    return { mimeType: 'audio/wav', ext: 'wav' }
  }
  // Kontainer ISO-BMFF (mp4/mov/m4v/m4a): box ftyp di offset 4, brand di 8.
  if (ascii(buf, 4, 4) === 'ftyp') {
    const brand = ascii(buf, 8, 4)
    if (brand === 'qt  ') return { mimeType: 'video/quicktime', ext: 'mov' }
    if (brand.startsWith('M4V')) return { mimeType: 'video/x-m4v', ext: 'm4v' }
    if (brand.startsWith('M4A') || brand.startsWith('M4B')) return { mimeType: 'audio/mp4', ext: 'm4a' }
    if (/^(isom|iso2|iso3|iso4|iso5|iso6|avc1|mp41|mp42|mp4v|dash|iso8|iso9|av01|hev1|hvc1)/.test(brand)) {
      return { mimeType: 'video/mp4', ext: 'mp4' }
    }
    return null
  }
  // EBML (webm/mkv): DocType membedakan keduanya.
  if (startsWithBytes(buf, [0x1a, 0x45, 0xdf, 0xa3])) {
    const kepala = ascii(buf, 0, Math.min(buf.length, 4096))
    if (kepala.includes('matroska')) return { mimeType: 'video/x-matroska', ext: 'mkv' }
    if (kepala.includes('webm')) return { mimeType: 'video/webm', ext: 'webm' }
    return null
  }
  // Audio
  if (ascii(buf, 0, 3) === 'ID3') return { mimeType: 'audio/mpeg', ext: 'mp3' }
  if (ascii(buf, 0, 4) === 'OggS') return { mimeType: 'audio/ogg', ext: 'ogg' }
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) {
    const layer = (buf[1] >> 1) & 0x03
    if (layer === 0) return { mimeType: 'audio/aac', ext: 'aac' } // ADTS
    return { mimeType: 'audio/mpeg', ext: 'mp3' } // frame sync MPEG audio
  }
  return null
}

/**
 * Tipe media final dari isi file. Klaim klien (Content-Type/nama) hanya
 * dipakai sebagai gerbang awal allowlist; hasil sniff yang menentukan
 * MIME/ekstensi penyimpanan. Isi yang bukan media dikenal → 400.
 */
export function resolveMediaTypeFromBytes(
  buf: Buffer,
  _contentType = '',
  _fileName = '',
): { mimeType: string; ext: string } {
  // Klaim klien sengaja diabaikan sepenuhnya: label generik/salah pada media
  // sah (octet-stream, .bin) tetap diterima sebagai tipe hasil sniff, dan
  // label media pada isi bukan-media tetap ditolak.
  const sniffed = sniffMediaType(buf)
  if (!sniffed) {
    throw new UploadError(400, 'Isi file bukan media yang dikenal (video/audio/gambar)')
  }
  return sniffed
}

async function fetchOnce(url: URL, addresses: ResolvedAddress[]): Promise<Response> {
  try {
    return await fetchPinned(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        Accept: 'video/*,audio/*,image/*',
        'User-Agent': 'ARKXMotion-Studio/1.0',
      },
    }, addresses)
  } catch {
    throw new UploadError(502, 'Gagal mengambil file dari sumber')
  }
}

/**
 * Ambil media dari URL publik dengan validasi tiap hop redirect + batas
 * ukuran. Koneksi tiap hop di-pin ke alamat tervalidasi hop itu (anti
 * TOCTOU DNS-rebinding) dan tipe final ditentukan magic bytes isi —
 * Content-Type upstream tidak dipercaya.
 */
export async function fetchExternalMedia(rawUrl: string): Promise<{ buffer: Buffer; mimeType: string; ext: string }> {
  let { url: current, addresses } = await assertSafeSourceUrlPin(rawUrl)

  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
    const res = await fetchOnce(current, addresses)

    if (res.status === 301 || res.status === 302 || res.status === 303 || res.status === 307 || res.status === 308) {
      const location = res.headers.get('location')
      try { await res.body?.cancel() } catch { /* abaikan */ }
      if (!location) throw new UploadError(502, 'Sumber mengembalikan redirect tanpa tujuan')
      if (redirect === MAX_REDIRECTS) throw new UploadError(400, 'Terlalu banyak redirect')
      ;({ url: current, addresses } = await assertSafeSourceUrlPin(new URL(location, current).toString()))
      continue
    }
    if (!res.ok) throw new UploadError(502, `Sumber menolak permintaan (${res.status})`)

    const claimedContentType = res.headers.get('content-type') || ''
    // Gerbang klaim awal: tolak cepat sebelum mengunduh body raksasa.
    resolveMediaType(claimedContentType)
    const declared = Number(res.headers.get('content-length') || '0')
    if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
      throw new UploadError(413, 'File sumber terlalu besar (maks 200 MB)')
    }
    if (!res.body) throw new UploadError(502, 'Sumber tidak mengirim data')

    const reader = res.body.getReader()
    const chunks: Buffer[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_UPLOAD_BYTES) {
        await reader.cancel().catch(() => {})
        throw new UploadError(413, 'File sumber terlalu besar (maks 200 MB)')
      }
      chunks.push(Buffer.from(value))
    }
    if (total === 0) throw new UploadError(400, 'File sumber kosong')
    const buffer = Buffer.concat(chunks)
    const { mimeType, ext } = resolveMediaTypeFromBytes(buffer, claimedContentType)
    return { buffer, mimeType, ext }
  }
  throw new UploadError(400, 'Terlalu banyak redirect')
}

const uploadCounters = new Map<number, number[]>()

/** Batasi jumlah upload per user agar tidak jadi tempat penimbunan file. */
export function takeUploadSlot(userId: number): boolean {
  const now = Date.now()
  const recent = (uploadCounters.get(userId) || []).filter((time) => now - time < RATE_WINDOW_MS)
  if (recent.length >= RATE_LIMIT) {
    uploadCounters.set(userId, recent)
    return false
  }
  recent.push(now)
  uploadCounters.set(userId, recent)
  return true
}
