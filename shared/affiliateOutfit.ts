// ─── Preset outfit & nuansa Affiliate Automation (sumber bersama) ───────────
// Satu karakter + produk yang sama di semua video bulk, tetapi kostum dan
// suasana/tempat berbeda tiap varian. Dipakai tombol "Variasikan outfit" di
// UI dan pengisian otomatis worker server untuk varian yang outfit-nya kosong.

export const DAFTAR_OUTFIT_PRESET_AFFILIATE: string[] = [
  'Kemeja putih kasual rapi, di kamar terang nuansa pagi yang hangat',
  'Kaos santai dan celana jeans, di kafe modern siang hari',
  'Blazer krem elegan, di jalan kota sore hari dengan lampu hangat',
  'Dress midi bunga lembut, di taman bunga cerah pagi hari',
  'Sweater rajut pastel hangat, di ruang tamu cozy sore hari',
  'Kemeja denim santai, di pantai terang siang hari',
  'Blouse satin elegan dan rok plisket, di pusat perbelanjaan modern',
  'Hoodie oversize nyaman, di kamar kos nuansa malam yang hangat',
  'Atasan batik modern, di teras rumah sore hari',
  'Gaun simple warna pastel, di pesta taman sore hari',
  'Kemeja lengan pendek tropis, di pasar tradisional cerah siang hari',
  'Jaket kulit dan kaos hitam, di jalanan kota malam hari dengan lampu neon',
]

/** Preset outfit untuk urutan varian ke-`index` (0-based, berputar). */
export function outfitUntukUrutan(index: number): string {
  const n = DAFTAR_OUTFIT_PRESET_AFFILIATE.length
  const i = ((Math.floor(index) % n) + n) % n
  return DAFTAR_OUTFIT_PRESET_AFFILIATE[i]!
}
