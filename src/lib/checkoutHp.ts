/**
 * Helper checkout HP: salin nominal persis, unduh gambar QR, dan countdown
 * dari waktu kedaluwarsa server. Dipisah dari komponen supaya perilakunya
 * bisa dites tanpa DOM sungguhan (dependensi browser bisa disuntik).
 */

/**
 * Nominal yang disalin: angka persis termasuk kode unik, TANPA "Rp" dan
 * tanpa pemisah ribuan — siap ditempel ke kolom nominal aplikasi pembayaran
 * (pemisah justru membuat sebagian aplikasi menolak/mengubah nominal).
 */
export function nominalUntukDisalin(payable: number | null | undefined): string | null {
  const n = Math.round(Number(payable) || 0)
  return n > 0 ? String(n) : null
}

interface ClipboardLike {
  writeText: (teks: string) => Promise<void>
}
interface DokumenSalinLike {
  createElement: (tag: string) => any
  body: { appendChild: (el: any) => void; removeChild: (el: any) => void }
  execCommand?: (perintah: string) => boolean
}

/**
 * Salin teks: Clipboard API dulu (browser HP modern, konteks aman), fallback
 * textarea + execCommand untuk HP/browser lama yang tidak punya Clipboard
 * API. Mengembalikan true hanya bila salah satu jalur benar-benar berhasil.
 */
export async function salinTeks(
  teks: string,
  deps: { clipboard?: ClipboardLike | null; dokumen?: DokumenSalinLike | null } = {},
): Promise<boolean> {
  const clipboard = deps.clipboard !== undefined
    ? deps.clipboard
    : (typeof navigator !== 'undefined' ? navigator.clipboard : null)
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(teks)
      return true
    } catch {
      // Izin ditolak / bukan konteks aman: lanjut ke fallback lama.
    }
  }
  const dokumen = deps.dokumen !== undefined
    ? deps.dokumen
    : (typeof document !== 'undefined' ? (document as unknown as DokumenSalinLike) : null)
  if (!dokumen?.execCommand) return false
  const area = dokumen.createElement('textarea')
  area.value = teks
  area.setAttribute?.('readonly', '')
  // Di luar layar tetapi tetap bisa diseleksi; display:none membuat
  // execCommand gagal di sebagian browser HP lama.
  area.style.position = 'fixed'
  area.style.opacity = '0'
  dokumen.body.appendChild(area)
  try {
    area.focus?.()
    area.select?.()
    area.setSelectionRange?.(0, teks.length)
    return dokumen.execCommand('copy')
  } catch {
    return false
  } finally {
    dokumen.body.removeChild(area)
  }
}

/** Sisa waktu countdown (ms) dari expiry server; null bila expiry tidak sah. */
export function sisaCountdownMs(
  expiresAt: string | null | undefined,
  sekarangMs: number = Date.now(),
): number | null {
  if (!expiresAt) return null
  const ms = Date.parse(expiresAt)
  if (!Number.isFinite(ms)) return null
  return ms - sekarangMs
}

/** "14:59" / "1:02:03"; sisa <= 0 → "00:00". */
export function formatCountdown(sisaMs: number): string {
  const totalDetik = Math.max(0, Math.ceil(sisaMs / 1000))
  const jam = Math.floor(totalDetik / 3600)
  const menit = Math.floor((totalDetik % 3600) / 60)
  const detik = totalDetik % 60
  const mm = String(menit).padStart(2, '0')
  const ss = String(detik).padStart(2, '0')
  return jam > 0 ? `${jam}:${mm}:${ss}` : `${mm}:${ss}`
}

export function namaFileQr(payable: number | null | undefined): string {
  const nominal = nominalUntukDisalin(payable)
  return nominal ? `qris-arkxmotion-${nominal}.png` : 'qris-arkxmotion.png'
}

interface DokumenUnduhLike {
  createElement: (tag: string) => any
  body: { appendChild: (el: any) => void; removeChild: (el: any) => void }
}

/**
 * Unduh gambar QR yang sudah tampil (data URL QRISGate / URL https
 * PayGateMe / QR statis fallback). Jalur utama blob + object URL supaya
 * atribut download dihormati browser HP; bila fetch gambar gagal (mis.
 * CORS URL lintas origin), fallback membuka gambarnya — member tetap bisa
 * tekan-lama untuk menyimpan. Mengembalikan cara yang berhasil.
 */
export async function unduhGambarQr(
  image: string,
  payable: number | null | undefined,
  deps: {
    fetchFn?: typeof fetch
    dokumen?: DokumenUnduhLike
    buatObjectUrl?: (blob: Blob) => string
    cabutObjectUrl?: (url: string) => void
  } = {},
): Promise<'blob' | 'langsung'> {
  const dokumen = deps.dokumen ?? (document as unknown as DokumenUnduhLike)
  const nama = namaFileQr(payable)
  const klikUnduh = (href: string, targetBlank: boolean) => {
    const a = dokumen.createElement('a')
    a.href = href
    a.download = nama
    if (targetBlank) {
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
    }
    dokumen.body.appendChild(a)
    try {
      a.click()
    } finally {
      dokumen.body.removeChild(a)
    }
  }
  try {
    const fetchFn = deps.fetchFn ?? fetch
    const res = await fetchFn(image)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    if (!blob.size) throw new Error('gambar QR kosong')
    const buat = deps.buatObjectUrl ?? ((b: Blob) => URL.createObjectURL(b))
    const cabut = deps.cabutObjectUrl ?? ((u: string) => URL.revokeObjectURL(u))
    const objectUrl = buat(blob)
    try {
      klikUnduh(objectUrl, false)
    } finally {
      // Jeda kecil: mencabut seketika bisa membatalkan unduhan di HP lama.
      setTimeout(() => cabut(objectUrl), 4000)
    }
    return 'blob'
  } catch {
    klikUnduh(image, true)
    return 'langsung'
  }
}

export type StatusCekManual = 'pending' | 'paid' | 'expired' | 'unknown'

export interface HasilCekManual {
  status: StatusCekManual
  detail: string
  payable_amount?: number | null
  expires_at?: string | null
  retry_after_seconds?: number
}

/** Panggil endpoint cek manual pemilik checkout; error jaringan = unknown. */
export async function cekStatusPembayaranManual(
  token: string,
  refTable: string,
  refId: number,
  fetchFn: typeof fetch = fetch,
): Promise<HasilCekManual> {
  try {
    const res = await fetchFn('/api/payments/qris/check-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ refTable, refId }),
      signal: AbortSignal.timeout(20000),
    })
    const data: any = await res.json().catch(() => null)
    if (data && typeof data.status === 'string' && typeof data.detail === 'string') {
      return data as HasilCekManual
    }
    return {
      status: 'unknown',
      detail: typeof data?.error === 'string'
        ? data.error
        : 'Cek status gagal — coba lagi nanti. Pembayaran tetap terdeteksi otomatis.',
    }
  } catch {
    return {
      status: 'unknown',
      detail: 'Koneksi bermasalah saat mengecek — coba lagi nanti. Pembayaran tetap terdeteksi otomatis.',
    }
  }
}
