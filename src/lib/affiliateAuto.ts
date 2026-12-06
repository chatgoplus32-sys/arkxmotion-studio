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

/** Varian yang masuk antrean bulk: semua yang belum selesai. */
export function varianAntrean<T extends { status: string }>(variants: T[]): T[] {
  return variants.filter((v) => v.status !== 'done' && v.status !== 'generating')
}
