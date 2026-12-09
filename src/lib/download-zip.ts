import JSZip from 'jszip'

interface DownloadItem {
  url: string
  filename: string
}

export interface DownloadZipResult {
  success: number
  failed: string[]
}

export interface DownloadZipOptions {
  /** Dipanggil setelah tiap file selesai/gagal diunduh (untuk progres UI). */
  onProgress?: (selesai: number, total: number, nama: string) => void
  /** Dipanggil tepat sebelum ZIP dibuat dari blob yang sudah terkumpul. */
  onZipStart?: () => void
  /** Unduh satu-satu berurutan (video besar: hindari RAM & jaringan meledak). */
  sequential?: boolean
  /** Isi info.txt di dalam ZIP (mis. daftar varian + caption). */
  infoText?: string
}

async function fetchFileAsBlob(url: string): Promise<Blob> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Fetch failed: ${res.status}`)
  return res.blob()
}

/** Nama file unik di dalam satu ZIP: tabrakan diberi akhiran -2, -3, ... */
export function namaFileUnikDiZip(filename: string, used: Set<string>): string {
  if (!used.has(filename)) {
    used.add(filename)
    return filename
  }
  const titik = filename.lastIndexOf('.')
  const dasar = titik > 0 ? filename.slice(0, titik) : filename
  const ekstensi = titik > 0 ? filename.slice(titik) : ''
  for (let i = 2; ; i++) {
    const kandidat = `${dasar}-${i}${ekstensi}`
    if (!used.has(kandidat)) {
      used.add(kandidat)
      return kandidat
    }
  }
}

export async function downloadFilesAsZip(
  items: DownloadItem[],
  zipName: string = `bulk-fashion-${Date.now()}.zip`,
  folderName = 'bulk-fashion',
  opts: DownloadZipOptions = {},
): Promise<DownloadZipResult> {
  const zip = new JSZip()
  const folder = zip.folder(folderName)!
  const used = new Set<string>()
  const failed: string[] = []
  let success = 0
  let selesai = 0

  const catat = (item: DownloadItem, ok: boolean) => {
    selesai += 1
    if (ok) success += 1
    else failed.push(item.filename)
    opts.onProgress?.(selesai, items.length, item.filename)
  }

  if (opts.sequential) {
    for (const item of items) {
      try {
        const blob = await fetchFileAsBlob(item.url)
        // ArrayBuffer (bukan Blob): tipe yang dibaca JSZip di semua runtime.
        folder.file(namaFileUnikDiZip(item.filename, used), await blob.arrayBuffer())
        catat(item, true)
      } catch {
        catat(item, false)
      }
    }
  } else {
    const results = await Promise.allSettled(
      items.map(async (item) => {
        const blob = await fetchFileAsBlob(item.url)
        folder.file(namaFileUnikDiZip(item.filename, used), await blob.arrayBuffer())
        return item.filename
      }),
    )
    results.forEach((r, i) => catat(items[i], r.status === 'fulfilled'))
  }

  if (success === 0) throw new Error('Tidak ada file yang berhasil diunduh')

  if (opts.infoText) folder.file('info.txt', opts.infoText)

  opts.onZipStart?.()
  const content = await zip.generateAsync({ type: 'blob' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(content)
  link.download = zipName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  // Jangan revoke langsung: browser (terutama unduhan besar) masih membaca
  // blob ini setelah klik; cabut belakangan supaya unduhan tidak terpotong.
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)

  return { success, failed }
}

export function getExtensionFromUrl(url: string): string {
  return (url.match(/\.(png|jpe?g|webp)(\?|$)/i)?.[1] || 'jpg').toLowerCase()
}
