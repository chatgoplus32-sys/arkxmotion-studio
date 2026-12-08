/**
 * Label jalur pembersih watermark — modul kecil tanpa dependensi berat.
 *
 * Dipisah dari `auto-watermark.ts` supaya halaman yang hanya butuh label
 * (galeri hasil, Image to Video) tidak ikut menarik chunk 1 MB mesin
 * watermark (mediabunny + @pilio + ONNX) saat halaman dimuat. Mesinnya
 * sendiri diimpor dinamis di dalam handler klik.
 */

/** Jalur yang benar-benar menghasilkan file keluaran. */
export type CleanupVia = 'engine' | 'gemini-exact' | 'seam-area'

/** Nama jalur untuk toast — dipakai semua tempat yang membersihkan video. */
export function cleanupPathLabel(via: CleanupVia): string {
  if (via === 'engine') return 'mesin AI resmi (deteksi + denoise FDnCNN)'
  if (via === 'gemini-exact') return 'pola Gemini/Veo exact per-frame'
  return 'area watermark kanan-bawah'
}
