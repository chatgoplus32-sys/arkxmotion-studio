// ─── Anti-overclaim Affiliate Automation (sumber bersama klien & server) ───
// Satu daftar pola untuk UI (badge) dan worker server (peringatan log run),
// supaya deteksi tidak meleset antar-jalur. Diimpor ulang oleh
// src/lib/affiliateAuto.ts (re-export) agar pemanggil lama tidak berubah.

/** Aturan anti-overclaim yang ditempel ke prompt saat fitur diaktifkan. */
export function aturanAntiOverclaim(): string {
  return [
    'ATURAN ANTI OVERCLAIM (wajib dipatuhi):',
    '1. DILARANG klaim medis/garansi yang tidak tertulis di data produk: menyembuhkan, mengobati, sembuh, pasti ampuh, tanpa efek samping.',
    '2. DILARANG superlatif absolut: 100%, dijamin, terbaik, nomor 1, termurah, tercepat, satu-satunya.',
    '3. DILARANG mengarang testimoni, rating, jumlah pembeli, sertifikasi (BPOM/FDA), diskon, atau garansi.',
    '4. Gunakan bahasa berhati-hati: "membantu", "dirancang untuk", "cocok untuk", "bisa jadi pilihan".',
    '5. Hasil harus realistis: tanpa janji instan (langsung kurus/putih/sembuh) dan tanpa menakut-nakuti berlebihan.',
    '6. DILARANG janji hasil berjangka waktu atau angka spesifik ("turun 5 kg", "hilang dalam 3 hari") kecuali tertulis di data produk.',
    '7. DILARANG dukungan palsu: "rekomendasi dokter/ahli", "terbukti ampuh", "terlaris/best seller", atau klaim aman untuk ibu hamil/bayi/semua usia — kecuali tertulis di data produk.',
  ].join(' ')
}

/** Pola klaim berlebihan (label tampilan + regex) untuk menandai varian. */
const POLA_OVERCLAIM: { label: string; re: RegExp }[] = [
  { label: '100%', re: /\b100(?:\s?%|\s?persen)/gi },
  { label: 'dijamin/garansi', re: /\b(dijamin|terjamin|garansi|jaminan)\b/gi },
  { label: 'janji pasti', re: /\bpasti\s+(sembuh|kurus|putih|berhasil|cocok|aman|harga)\b/gi },
  { label: 'klaim medis', re: /\b(menyembuhkan|mengobati|sembuh|obat|penawar)\b/gi },
  { label: 'tanpa risiko', re: /\b(tanpa\s+efek\s+samping|tanpa\s+risiko|0\s+risiko|tanpa\s+(perlu|harus)\s+(diet|olahraga|obat|usaha|bergerak))\b/gi },
  { label: 'superlatif', re: /\b(terbaik|terunggul|terhebat|terpopuler|nomor\s?1|no\.?\s?1|tercepat|termurah|terbesar|satu-satunya|paling\s+\w+)\b/gi },
  { label: 'klaim instan', re: /\b(instan|seketika|langsung\s+(sembuh|kurus|putih|cerah))\b/gi },
  { label: 'izin/sertifikat', re: /\b(bpom|fda|tersertifikasi|bersertifikat)\b/gi },
  { label: 'diskon karangan', re: /\b(diskon\s+(\d+\s?%|besar|hingga|santai)|potongan\s+(harga\s+)?(besar|hingga)|gratis\s+ongkir|harga\s+termurah)\b/gi },
  { label: 'klaim angka hasil', re: /\b(turun|turunkan|hilang|naik|menaikkan|mengecilkan)\s+\d+\s*(kg|cm)\b/gi },
  { label: 'janji berjangka waktu', re: /\b(hasil|terlihat|hilang|sembuh|putih|kurus|bersih|cerah)\b[^.\n]{0,30}\b(dalam|kurang dari)\s+\d+\s*(hari|minggu|jam)\b|\b(dalam|kurang dari)\s+\d+\s*(hari|minggu)\b[^.\n]{0,30}\b(hasil|terlihat|hilang|sembuh|putih|kurus|bersih|cerah)\b/gi },
  { label: 'dukungan dokter/ahli', re: /\b(rekomendasi|disarankan|anjuran|saran)\s+(oleh\s+)?(dokter|ahli|klinik|dermatolog|bidan|perawat)\b|\bdokter\s+(kulit|spesialis|gigi|umum)\b|\bdermatolog\b/gi },
  { label: 'klaim aman', re: /\baman\s+(untuk|bagi)\s+(ibu hamil|bumil|busui|bayi|anak|semua|remaja)\b/gi },
  { label: 'terbukti ampuh', re: /\bterbukti\s+(ampuh|manjur|efektif|cepat|berhasil)\b/gi },
  { label: 'hasil permanen', re: /\b(hasil|efek|hilang|bebas|perubahan)\s+(secara\s+)?permanen\b/gi },
  { label: 'terlaris/best seller', re: /\b(terlaris|best\s*seller)\b/gi },
  { label: 'klaim ajaib', re: /\b(ajaib|keajaiban|manjur)\b/gi },
  { label: 'klaim menghilangkan', re: /\bmenghilangkan\s+(jerawat|flek|kerutan|komedo|bau|ketombe|gatal|nyeri|bengkak|selulit|bekas\s+(jerawat|luka))\b/gi },
  { label: 'klaim Inggris', re: /\b(guaranteed|clinically\s+proven|doctor\s+recommended|number\s+one|#1\s+(best|selling|rated))\b/gi },
  { label: 'superlatif', re: /\b(nomor\s+satu|no\.?\s*satu|number\s+one|#\s*1)\b/gi },
  { label: 'hasil nyata', re: /\b(hasil\s+nyata|terbukti\s+hasilnya|hasilnya\s+terbukti|bukti\s+nyata)\b/gi },
  { label: 'dukungan dokter/ahli', re: /\b(kata|menurut|anjuran|saran|rekomendasi)\s+(para\s+)?(dokter|ahli|dermatolog|klinik)\b|\b(dokter|ahli)\s+(bilang|mengatakan|menyarankan|merekomendasikan)\b/gi },
]

/**
 * Deteksi klaim berlebihan di teks-teks varian (hook/script/cta/caption/
 * hashtags — semua yang tampil/terucap). Mengembalikan label unik.
 * Murni peringatan di UI/log: yang memblokir generate hanya script+CTA
 * saat toggle Anti Overclaim aktif (di halaman, bukan di sini).
 */
export function deteksiOverclaim(...teks: (string | null | undefined)[]): string[] {
  // Negasi superlatif bukan klaim: "bukan Kemeja Navy yang paling
  // dicari" / "tidak paling mahal" tidak mengklaim apa pun, dan
  // "paling beda/pas" adalah perbandingan subjektif hook, bukan
  // superlatif absolut — jangan blokir (bukti live Rivilla 25 Des).
  const isi = teks.filter(Boolean).join(' \n ')
    .replace(/\b(bukan|tidak|nggak|enggak|tak)\b[^.!?\n]{0,40}?\bpaling\s+\w+/gi, ' ')
    .replace(/\bpaling\s+(beda|pas|cocok)\b/gi, ' ')
  if (!isi) return []
  const hasil: string[] = []
  for (const { label, re } of POLA_OVERCLAIM) {
    re.lastIndex = 0
    if (re.test(isi)) hasil.push(label)
  }
  return hasil
}

const TOKEN_SERTIFIKAT = ['bpom', 'fda', 'halal'] as const

/**
 * Apakah klaim sertifikat di script/CTA didukung data produk? Sertifikat
 * yang memang tertulis di deskripsi produk (mis. "Sertifikasi: Halal",
 * "Terdaftar di BPOM") adalah klaim berdasar data — memblokirnya adalah
 * false positive (kasus nyata 22 Des 2026: script "bersertifikat halal"
 * untuk produk yang deskripsinya mencantumkan sertifikasi Halal).
 * Token jenis sertifikat yang disebut script harus muncul di teks produk;
 * bila script hanya bilang "bersertifikat" tanpa jenis, cukup produk
 * menyebut sertifikasi apa pun.
 */
export function sertifikatTerdukungOlehProduk(teksScriptCta: string, teksProduk: string): boolean {
  const script = teksScriptCta || ''
  const produk = teksProduk || ''
  const disebut = TOKEN_SERTIFIKAT.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(script))
  if (disebut.length) return disebut.every((t) => new RegExp(`\\b${t}\\b`, 'i').test(produk))
  if (/\b(bersertifikat|tersertifikasi)\b/i.test(script)) return /\b(sertifikasi|halal|bpom|fda)\b/i.test(produk)
  return false
}

/** deteksiOverclaim dengan pengecualian sertifikat terdukung data produk. */
export function deteksiOverclaimDenganProduk(
  teks: (string | null | undefined)[],
  konteksProduk: string,
): string[] {
  const hasil = deteksiOverclaim(...teks)
  if (hasil.includes('izin/sertifikat') && konteksProduk
    && sertifikatTerdukungOlehProduk(teks.filter(Boolean).join(' '), konteksProduk)) {
    return hasil.filter((l) => l !== 'izin/sertifikat')
  }
  return hasil
}
