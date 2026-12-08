// Helper murni ARKX Affiliate Automation: urutan foto referensi i2v dan
// prompt konsistensi karakter + produk. Dipisah dari halaman supaya bisa
// dites tanpa browser.

export interface ReferensiAffiliate {
  /** Data URI foto karakter/model (subjek utama) bila berhasil diambil. */
  karakter?: string
  /** Data URI foto produk bila berhasil diambil. */
  produk?: string
}

/**
 * Urutan media i2v: karakter dulu (subjek utama), produk kedua.
 * Salah satu kosong -> hanya yang ada; keduanya kosong -> t2v (array kosong).
 */
export function urutanMediaAffiliate(ref: ReferensiAffiliate): string[] {
  return [ref.karakter, ref.produk].filter((m): m is string => !!m)
}

/**
 * Prompt video yang mengunci konsistensi terhadap foto referensi.
 * Redaksi menyesuaikan foto mana yang benar-benar terkirim, supaya model
 * tidak disuruh meniru referensi yang tidak ada.
 */
export function promptKonsistensiAffiliate(opts: {
  videoPrompt: string
  script: string
  namaProduk: string
  deskripsiProduk?: string
  catatanKarakter?: string
  adaKarakter: boolean
  adaProduk: boolean
}): string {
  const baris: string[] = [opts.videoPrompt.trim()]
  if (opts.adaKarakter && opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the FIRST reference photo — same face, hairstyle, skin tone, and outfit. ' +
      'The product must be exactly the same product as in the SECOND reference photo — same bottle/packaging shape, label, logo, and colors. ' +
      'Do not redesign, replace, or morph the product; keep it clearly visible and unchanged in every frame.',
    )
  } else if (opts.adaKarakter) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the reference photo — same face, hairstyle, skin tone, and outfit in every frame.',
    )
  } else if (opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The product must be exactly the same product as in the reference photo — same bottle/packaging shape, label, logo, and colors. ' +
      'Do not redesign, replace, or morph the product; keep it clearly visible and unchanged in every frame.',
    )
  }
  baris.push(`Product: ${opts.namaProduk}${opts.deskripsiProduk ? `. ${opts.deskripsiProduk}` : ''}`)
  if (opts.catatanKarakter) baris.push(`Character note: ${opts.catatanKarakter}`)
  baris.push(`Voiceover script (spoken naturally): "${opts.script}"`)
  return baris.filter(Boolean).join('\n')
}

/** Varian `generating` dianggap macet kalau lebih tua dari ini (menit). */
export const STALE_GENERATING_MINUTES = 30

/** Parse datetime SQLite (YYYY-MM-DD HH:MM:SS, UTC) jadi epoch ms. */
function parseWaktuDb(waktu?: string): number | null {
  if (!waktu) return null
  const ms = Date.parse(waktu.replace(' ', 'T') + 'Z')
  return Number.isFinite(ms) ? ms : null
}

/**
 * Varian yang masuk antrean bulk: semua yang belum selesai. Varian
 * `generating` yang sudah kedaluwarsa ikut antre (dianggap macet dan akan
 * di-retry); `generating` yang masih segar tidak disentuh supaya tidak
 * jalan ganda dengan generate yang sedang berlangsung.
 */
export function varianAntrean<T extends { status: string; updated_at?: string }>(
  variants: T[],
  sekarang: Date = new Date(),
): T[] {
  return variants.filter((v) => {
    if (v.status === 'done') return false
    if (v.status !== 'generating') return true
    const mulai = parseWaktuDb(v.updated_at)
    if (mulai === null) return false
    return sekarang.getTime() - mulai > STALE_GENERATING_MINUTES * 60 * 1000
  })
}

/** Sanitasi nama file upload: buang karakter yang tidak aman untuk nama file. */
export function sanitasiNamaFile(nama: string): string {
  const bersih = nama.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_')
  return bersih || 'foto.jpg'
}

export interface VarianScriptInput {
  hook?: unknown
  script?: unknown
  video_prompt?: unknown
}

/**
 * Validasi satu varian script (hasil AI atau edit manual). Kembalikan nama
 * field pertama yang kosong, atau null kalau lengkap.
 */
export function varianScriptTidakLengkap(v: VarianScriptInput): 'hook' | 'script' | 'video_prompt' | null {
  if (!String(v.hook ?? '').trim()) return 'hook'
  if (!String(v.script ?? '').trim()) return 'script'
  if (!String(v.video_prompt ?? '').trim()) return 'video_prompt'
  return null
}

/** Validasi daftar varian; kembalikan pesan error yang menyebut varian ke berapa. */
export function validasiDaftarVarian(variants: VarianScriptInput[]): string | null {
  for (let i = 0; i < variants.length; i++) {
    const kurang = varianScriptTidakLengkap(variants[i] || {})
    if (kurang) return `Varian ke-${i + 1}: ${kurang} wajib diisi`
  }
  return null
}
