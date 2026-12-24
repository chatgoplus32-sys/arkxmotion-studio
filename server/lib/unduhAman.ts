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
//     (satu alamat privat saja = tolak, pola DNS rebinding campuran);
//   - redirect diikuti manual maks 3 hop dan tiap hop divalidasi ulang;
//   - body dibaca streaming dan berhenti begitu melewati batas byte,
//     supaya respons raksasa tidak memenuhi memori sebelum dicek ukurannya.
import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { isBlockedResolvedAddress } from './ssrfGuard.js'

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
  let url: URL
  try {
    url = new URL(String(urlMentah || ''))
  } catch {
    throw new UnduhAmanError('URL media tidak valid')
  }
  // Same-origin aplikasi sendiri (final_url disk/R2 proxy) selalu boleh:
  // itu file yang server sendiri simpan, bukan alamat pilihan member.
  if (opsi.appUrl) {
    try {
      if (url.origin === new URL(opsi.appUrl).origin) return url
    } catch { /* appUrl rusak: lanjut validasi biasa */ }
  }
  if (url.protocol !== 'https:') {
    throw new UnduhAmanError('URL media harus https')
  }
  if (url.username || url.password) {
    throw new UnduhAmanError('URL media tidak boleh memuat kredensial')
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (!hostname || hostnameTerlarang(hostname)) {
    throw new UnduhAmanError('URL media menunjuk alamat internal yang tidak boleh diakses server')
  }
  if (isIP(hostname)) {
    if (isBlockedResolvedAddress(hostname)) {
      throw new UnduhAmanError('URL media menunjuk alamat internal yang tidak boleh diakses server')
    }
    return url
  }
  let alamat: Array<{ address: string }>
  try {
    alamat = opsi.lookup
      ? await opsi.lookup(hostname)
      : await dnsLookup(hostname, { all: true, verbatim: true })
  } catch {
    throw new UnduhAmanError(`Host media ${hostname} tidak bisa di-resolve`)
  }
  if (!alamat.length || alamat.some((x) => isBlockedResolvedAddress(x.address))) {
    throw new UnduhAmanError('URL media menunjuk alamat internal yang tidak boleh diakses server')
  }
  return url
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
  const fetchImpl = opsi.fetchImpl || fetch
  const maksRedirect = opsi.maksRedirect ?? 3
  let url = await validasiUrlEksternal(urlMentah, opsi)

  for (let hop = 0; ; hop++) {
    const res = await fetchImpl(url.toString(), {
      redirect: 'manual',
      headers: opsi.headers,
      signal: AbortSignal.timeout(opsi.timeoutMs ?? 30_000),
    })

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const lokasi = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!lokasi) throw new UnduhAmanError(`Unduhan media gagal (HTTP ${res.status} tanpa tujuan redirect)`, res.status)
      if (hop >= maksRedirect) throw new UnduhAmanError(`Unduhan media melewati ${maksRedirect} redirect`, res.status)
      url = await validasiUrlEksternal(new URL(lokasi, url).toString(), opsi)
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
