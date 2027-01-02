// ─── Unduhan URL eksternal yang aman dari SSRF (worker batch) ───────────────
//
// URL dari member (sheet tokoh, foto karakter, musik) dan URL hasil
// upstream diunduh server di animasiWorker. Tanpa penjaga, member bisa
// mengarahkan server ke alamat internal (localhost, jaringan privat VPS,
// metadata cloud 169.254.169.254) lewat URL langsung maupun redirect.
//
// Aturan:
//   - hanya https (pengecualian: same-origin APP_URL, mis. final_url disk
//     internal /api/public/r2-file/... yang memang file aplikasi sendiri);
//   - hostname localhost/*.localhost/*.local/*.internal ditolak, kredensial
//     di URL ditolak;
//   - IP literal privat/link-local/metadata/reserved ditolak
//     (isBlockedResolvedAddress dari ssrfGuard, daftar yang sama dengan
//     relay publik yang sudah diaudit);
//   - hostname di-resolve DNS dan SEMUA alamat hasil resolve harus publik
//     (satu alamat privat saja = tolak, pola DNS rebinding campuran), lalu
//     koneksi DI-PIN ke alamat tervalidasi itu (fetchPinned) — tanpa pin,
//     fetch me-resolve ulang dan jawaban DNS kedua (TTL 0) bisa menunjuk
//     IP internal: TOCTOU DNS-rebinding klasik;
//   - hanya port 443 (URL media sah selalu di sana; port lain = pemindaian
//     layanan publik dari IP VPS);
//   - redirect diikuti manual maks 3 hop dan tiap hop divalidasi ulang;
//   - body dibaca streaming dan berhenti begitu melewati batas byte,
//     supaya respons raksasa tidak memenuhi memori sebelum dicek ukurannya.
import { isIP } from 'node:net'
import {
  fetchPinned,
  isBlockedResolvedAddress,
  resolvePublicAddresses,
  type ResolvedAddress,
} from './ssrfGuard.js'

export interface UnduhAmanOptions {
  /** Origin aplikasi sendiri yang boleh diunduh apa adanya (final_url disk). */
  appUrl?: string
  /** Resolver DNS (diinjeksi di test). */
  lookup?: (hostname: string) => Promise<Array<{ address: string }>>
}

export class UnduhAmanError extends Error {
  /** Jangan di-retry: URL yang sama akan selalu ditolak. */
  nonRetryable = true
  status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'UnduhAmanError'
    this.status = status
  }
}

function hostnameTerlarang(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '')
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')
}

/**
 * Validasi satu URL eksternal sebelum dihubungi. Mengembalikan URL terparse.
 * Melempar UnduhAmanError (nonRetryable) bila tidak aman.
 */
export async function validasiUrlEksternal(urlMentah: string, opsi: UnduhAmanOptions = {}): Promise<URL> {
  return (await validasiUrlEksternalPin(urlMentah, opsi)).url
}

/**
 * Sama seperti validasiUrlEksternal, tapi ikut mengembalikan alamat hasil
 * resolve tervalidasi untuk di-pin ke koneksi. Alamat kosong berarti tidak
 * perlu pin: IP literal publik (sudah tertulis di URL) atau same-origin
 * aplikasi sendiri (memang menunjuk server ini).
 */
export async function validasiUrlEksternalPin(
  urlMentah: string,
  opsi: UnduhAmanOptions = {},
): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  let url: URL
  try {
    url = new URL(String(urlMentah || ''))
  } catch {
    throw new UnduhAmanError('URL media tidak valid')
  }
  // Same-origin aplikasi sendiri hanya untuk prefix file media yang
  // server sendiri simpan (final_url disk/R2 proxy). Path lain di
  // origin sendiri (mis. /api/...) TIDAK dikecualikan: URL sheet
  // pilihan member tidak boleh membuat worker menembak endpoint
  // internal tanpa auth.
  if (opsi.appUrl) {
    try {
      const prefixMedia = ['/api/public/r2-file/', '/api/public/r2-object/']
      if (url.origin === new URL(opsi.appUrl).origin
        && prefixMedia.some((prefix) => url.pathname.startsWith(prefix))
        && !url.username && !url.password) return { url, addresses: [] }
    } catch { /* appUrl rusak: lanjut validasi biasa */ }
  }
  if (url.protocol !== 'https:') {
    throw new UnduhAmanError('URL media harus https')
  }
  if (url.username || url.password) {
    throw new UnduhAmanError('URL media tidak boleh memuat kredensial')
  }
  if (url.port && Number(url.port) !== 443) {
    throw new UnduhAmanError('URL media harus memakai port 443')
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (!hostname || hostnameTerlarang(hostname)) {
    throw new UnduhAmanError('URL media menunjuk alamat internal yang tidak boleh diakses server')
  }
  if (isIP(hostname)) {
    if (isBlockedResolvedAddress(hostname)) {
      throw new UnduhAmanError('URL media menunjuk alamat internal yang tidak boleh diakses server')
    }
    return { url, addresses: [] }
  }
  let addresses: ResolvedAddress[]
  try {
    addresses = await resolvePublicAddresses(hostname, opsi.lookup)
  } catch (err) {
    if (err instanceof Error && /tidak diizinkan/.test(err.message)) {
      throw new UnduhAmanError('URL media menunjuk alamat internal yang tidak boleh diakses server')
    }
    throw new UnduhAmanError(`Host media ${hostname} tidak bisa di-resolve`)
  }
  return { url, addresses }
}

export interface FetchAmanHasil {
  buffer: Buffer
  contentType: string
  status: number
  finalUrl: string
}

export interface FetchAmanOptions extends UnduhAmanOptions {
  /** Batas byte body; pembacaan streaming berhenti begitu melewati ini. */
  maksBytes: number
  timeoutMs?: number
  maksRedirect?: number
  headers?: Record<string, string>
  /** fetch diinjeksi di test. */
  fetchImpl?: typeof fetch
}

/**
 * Unduh URL eksternal dengan penjaga SSRF di tiap hop redirect dan batas
 * ukuran streaming. Melempar UnduhAmanError untuk URL terlarang / HTTP
 * non-2xx / body melewati batas.
 */
export async function fetchAman(urlMentah: string, opsi: FetchAmanOptions): Promise<FetchAmanHasil> {
  const maksRedirect = opsi.maksRedirect ?? 3
  let { url, addresses } = await validasiUrlEksternalPin(urlMentah, opsi)

  for (let hop = 0; ; hop++) {
    const init: RequestInit = {
      redirect: 'manual',
      headers: opsi.headers,
      signal: AbortSignal.timeout(opsi.timeoutMs ?? 30_000),
    }
    // fetchImpl hanya diinjeksi test (tidak ada koneksi sungguhan, jadi
    // tidak ada yang perlu di-pin). Jalur produksi selalu fetchPinned:
    // koneksi pergi ke IP hasil validasi hop ini, bukan hasil resolve
    // kedua yang bisa di-rebind penyerang.
    const res = opsi.fetchImpl
      ? await opsi.fetchImpl(url.toString(), init)
      : await fetchPinned(url, init, addresses)

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const lokasi = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!lokasi) throw new UnduhAmanError(`Unduhan media gagal (HTTP ${res.status} tanpa tujuan redirect)`, res.status)
      if (hop >= maksRedirect) throw new UnduhAmanError(`Unduhan media melewati ${maksRedirect} redirect`, res.status)
      ;({ url, addresses } = await validasiUrlEksternalPin(new URL(lokasi, url).toString(), opsi))
      continue
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw new UnduhAmanError(`Gagal mengunduh media (HTTP ${res.status})`, res.status)
    }

    const maksMb = (opsi.maksBytes / 1024 / 1024).toFixed(0)
    const panjangHeader = Number(res.headers.get('content-length'))
    if (Number.isFinite(panjangHeader) && panjangHeader > opsi.maksBytes) {
      await res.body?.cancel().catch(() => {})
      throw new UnduhAmanError(`Media terlalu besar (${(panjangHeader / 1024 / 1024).toFixed(1)}MB, maks ${maksMb}MB)`)
    }

    const potongan: Buffer[] = []
    let total = 0
    if (res.body) {
      const reader = res.body.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > opsi.maksBytes) {
            await reader.cancel().catch(() => {})
            throw new UnduhAmanError(`Media terlalu besar (melewati ${maksMb}MB)`)
          }
          potongan.push(Buffer.from(value))
        }
      } finally {
        reader.releaseLock()
      }
    }
    return {
      buffer: Buffer.concat(potongan),
      contentType: (res.headers.get('content-type') || '').split(';')[0].trim(),
      status: res.status,
      finalUrl: url.toString(),
    }
  }
}
