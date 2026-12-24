// Helper murni ARKX Affiliate Automation: urutan foto referensi i2v dan
// prompt konsistensi karakter + produk. Dipisah dari halaman supaya bisa
// dites tanpa browser.

// Deteksi + aturan anti-overclaim tinggal bersama server di modul shared
// supaya pola klien dan worker tidak pernah meleset satu sama lain.
export { aturanAntiOverclaim, deteksiOverclaim, deteksiOverclaimDenganProduk, sertifikatTerdukungOlehProduk } from '../../shared/affiliateOverclaim.js'
export { DAFTAR_OUTFIT_PRESET_AFFILIATE, outfitUntukUrutan } from '../../shared/affiliateOutfit.js'
import { gayaPovAffiliate, stagingPovAffiliate, gayaBerjalanAffiliate, gayaHangerAffiliate, stagingBerjalanAffiliate, stagingLipSyncAffiliate, blokUcapanAffiliate, parseVarianProdukAffiliate, stagingVarianProdukAffiliate, promptIntiVarianBerorangAffiliate, panduanVarianProdukAffiliate, susunPromptBerorangAffiliate } from '../../shared/affiliatePov.js'
import { aturanAntiOverclaim } from '../../shared/affiliateOverclaim.js'
export { gayaPovAffiliate, gayaBerjalanAffiliate, gayaHangerAffiliate, GAYA_UNBOXING_POV, GAYA_REVIEW_POV, GAYA_PAMER_VARIAN_BERJALAN, GAYA_PAMER_VARIAN_HANGER, parseVarianProdukAffiliate, MAKS_VARIAN_PRODUK_AFFILIATE, parseFotoProdukAffiliate, MAKS_FOTO_PRODUK_AFFILIATE, karakterPriaAffiliate } from '../../shared/affiliatePov.js'

export interface ReferensiAffiliate {
  /** Data URI foto karakter/model (subjek utama) bila berhasil diambil. */
  karakter?: string
  /** Data URI foto produk bila berhasil diambil — satu foto, atau daftar
   *  sampai MAKS_FOTO_PRODUK_AFFILIATE foto mengikuti urutan varian warna. */
  produk?: string | string[]
}

/**
 * Urutan media i2v: karakter dulu (subjek utama), lalu foto-foto produk
 * urut varian. Salah satu kosong -> hanya yang ada; keduanya kosong ->
 * t2v (array kosong).
 */
export function urutanMediaAffiliate(ref: ReferensiAffiliate): string[] {
  const produk = Array.isArray(ref.produk) ? ref.produk : [ref.produk]
  return [ref.karakter, ...produk].filter((m): m is string => !!m)
}

/**
 * Prompt video yang mengunci konsistensi terhadap foto referensi.
 * Redaksi menyesuaikan foto mana yang benar-benar terkirim, supaya model
 * tidak disuruh meniru referensi yang tidak ada.
 */
export function promptKonsistensiAffiliate(opts: {
  videoPrompt: string
  script: string
  /** CTA ikut DIUCAPKAN: anggaran narasi menghitung script+CTA, jadi lip-sync
   *  juga harus mencakup keduanya agar narasi tidak berhenti sebelum CTA. */
  cta?: string
  /** Panjang video (detik): diberitahukan ke model agar temponya pas. */
  durationSeconds?: number
  namaProduk: string
  deskripsiProduk?: string
  catatanKarakter?: string
  /** Ganti outfit & nuansa per varian (kosong = pakai outfit foto referensi). */
  outfit?: string
  adaKarakter: boolean
  adaProduk: boolean
  /** Jumlah foto produk referensi yang dikirim (>1 = urut varian warna). */
  jumlahFotoProduk?: number
  /** Foto produk digabung satu gambar grid (batas upstream 2 media/job). */
  fotoProdukDigabung?: boolean
  /** Media produk berupa satu gambar storyboard panel varian (upload). */
  fotoStoryboard?: boolean
  /** Geser rotasi latar per varian (ID varian) agar 5 video tidak berlatar sama. */
  latarSeed?: number
  /** Gaya campaign; gaya POV = tangan saja tanpa orang (foto karakter diabaikan). */
  style?: string
  /** Daftar varian produk (warna/tipe) untuk pamer varian; <2 = perilaku lama. */
  productVariants?: string | string[]
}): string {
  const pov = gayaPovAffiliate(opts.style)
  const berjalan = gayaBerjalanAffiliate(opts.style)
  const hanger = gayaHangerAffiliate(opts.style)
  const varianProduk = parseVarianProdukAffiliate(opts.productVariants)
  const pamerVarian = varianProduk.length >= 2
  const adaKarakter = pov ? false : opts.adaKarakter
  // Pamer varian: outfit ditentukan daftar varian — preset outfit satuan
  // akan bertabrakan ("MUST be changed to this outfit" vs ganti tiap varian).
  // Pegang hanger beda: preset outfit adalah pakaian presenter SENDIRI
  // yang tetap sama sepanjang video, jadi tetap dipakai.
  const outfit = pov || (pamerVarian && !hanger) ? '' : (opts.outfit || '').trim()
  // Lip-sync berorang ditaruh PALING AWAL prompt (mengalahkan staging
  // video_prompt AI) dan diulang di aturan penutup. POV tidak berubah.
  // Semua gaya non-POV adalah gaya berorang: model tampil dan
  // mengucapkan dialognya sendiri (audio native Omni 1.2), walau tanpa
  // foto karakter. POV tangan saja tidak punya mulut -> voiceover.
  const lipSyncBerorang = !pov
  // Pamer varian berorang/berjalan: prompt INTI PENDEK satu blok tegas.
  // Bukti live 24 Des 2026 15:38 WIB prompt berlapis 8.618 karakter
  // membuat outfit segmen diabaikan model; video_prompt AI yang panjang
  // TIDAK disertakan untuk gaya ini (menenggelamkan segmen outfit).
  const intiVarian = pamerVarian && !pov
  // Berorang: prompt NATURAL ringkas seperti prompt manusia di UI Omni
  // (satu adegan mengalir, transisi outfit di detiknya, dialog Indonesia
  // persis dalam tanda kutip). Bukti live 24 Des 2026 16:57 WIB prompt
  // meta terstruktur panjang membuat transisi outfit tidak terjadi dan
  // narasi jadi karangan generik. Satu builder shared = paritas
  // client/server. POV tidak berubah.
  if (!pov) {
    return susunPromptBerorangAffiliate({
      videoPrompt: opts.videoPrompt,
      script: opts.script,
      cta: opts.cta,
      durationSeconds: opts.durationSeconds,
      namaProduk: opts.namaProduk,
      deskripsiProduk: opts.deskripsiProduk,
      catatanKarakter: opts.catatanKarakter,
      outfit,
      adaKarakter,
      adaProduk: opts.adaProduk,
      jumlahFotoProduk: opts.jumlahFotoProduk,
      fotoProdukDigabung: opts.fotoProdukDigabung,
      fotoStoryboard: opts.fotoStoryboard,
      latarSeed: opts.latarSeed,
      berjalan,
      hanger,
      varianProduk,
    })
  }
  const baris: string[] = intiVarian
    ? [promptIntiVarianBerorangAffiliate(varianProduk, { berjalan, durasiDetik: opts.durationSeconds })]
    : lipSyncBerorang ? [stagingLipSyncAffiliate({ berjalan, pamerVarian })] : []
  if (!intiVarian) baris.push(opts.videoPrompt.trim())
  if (pov) baris.push(stagingPovAffiliate(opts.style))
  if (berjalan && !intiVarian) baris.push(stagingBerjalanAffiliate(pamerVarian))
  if (pamerVarian && pov) baris.push(stagingVarianProdukAffiliate(varianProduk, { pov, berjalan, durasiDetik: opts.durationSeconds }))
  if (pov && (opts.jumlahFotoProduk || 0) > 1) {
    baris.push(opts.fotoStoryboard
      ? (pamerVarian
        ? `The product storyboard is ONE image containing side-by-side panels in variant order (left to right: ${varianProduk.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['1st', '2nd', '3rd'][i] || `${i + 1}th`} = ${v}`).join(', ')}) — show each variant exactly as its panel.`
        : 'The product storyboard is ONE image containing side-by-side panels of the product colors/types (left to right) — show every variant exactly as its panel.')
      : opts.fotoProdukDigabung
      ? (pamerVarian
        ? `The product reference photos are combined side by side into ONE grid image (left to right in variant order: ${varianProduk.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['1st', '2nd', '3rd'][i] || `${i + 1}th`} = ${v}`).join(', ')}) — show each variant exactly as its section of the grid.`
        : 'The product reference photos are combined side by side into ONE grid image (left to right) — show every color/type exactly as its section of the grid.')
      : pamerVarian
        ? `Product reference photos are sent in variant order: ${varianProduk.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['1st', '2nd', '3rd'][i] || `${i + 1}th`} photo = ${v}`).join(', ')} — show each variant exactly as its own photo.`
        : 'The following product reference photos show the other colors/types of the same product — show each variant exactly as its own photo.')
  }
  if (intiVarian && (adaKarakter || opts.adaProduk)) {
    baris.push(
      'CONSISTENCY: ' + (adaKarakter ? 'same face, hairstyle, and skin tone as the reference photo of the person; her outfit is ONLY each segment variant listed above. ' : '')
      + (opts.adaProduk ? 'Same product design/label as the reference photo; each segment changes color AND garment shape exactly as listed.' : ''),
    )
  } else if (adaKarakter && opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the FIRST reference photo — same face, hairstyle, skin tone' + (pamerVarian ? ' (her outfit changes per segment exactly as listed above). ' : outfit ? '. ' : ', and outfit. ') +
      'The product must be exactly the same product as in the SECOND reference photo — same label, logo, and material quality' + (pamerVarian ? ' (the reference photo shows the base design; each variant changes color AND garment shape/type exactly as listed above — a shirt variant must look like a shirt, not the reference garment recolored). ' : ', same shape/design, and colors. ') +
      'Do not redesign or replace the product; keep it clearly visible' + (pamerVarian ? ' and recognizable in every variant.' : ' and unchanged in every frame.'),
    )
  } else if (adaKarakter) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the reference photo — same face, hairstyle, skin tone' + (pamerVarian ? ' (her outfit changes per segment exactly as listed above).' : outfit ? '.' : ', and outfit in every frame.'),
    )
  } else if (opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The product must be exactly the same product as in the reference photo — same label, logo, and material quality' + (pamerVarian ? ' (the reference photo shows the base design; each variant changes color AND garment shape/type exactly as listed above — a shirt variant must look like a shirt, not the reference garment recolored). ' : ', same shape/design, and colors. ') +
      'Do not redesign or replace the product; keep it clearly visible' + (pamerVarian ? ' and recognizable in every variant.' : ' and unchanged in every frame.'),
    )
  }
  if (outfit) {
    baris.push(`OUTFIT & NUANCE: ${outfit} — the character's clothing MUST be changed to this outfit (ignore the outfit in the reference photo; keep her face and identity exactly the same), and the scene, lighting and mood must follow this description. The product stays exactly the same.`)
  }
  baris.push(`Product: ${opts.namaProduk}${opts.deskripsiProduk ? `. ${opts.deskripsiProduk}` : ''}`)
  if (opts.catatanKarakter && !pov) baris.push(`Character note: ${opts.catatanKarakter}`)
  // Ucapan dikunci PERSIS di akhir prompt (paling diingat model).
  // Berorang: dialog native Omni 1.2 diucapkan model sendiri supaya
  // mulut+suara satu sumber (lip-sync bagus); POV: voiceover saja.
  baris.push(blokUcapanAffiliate({
    script: opts.script,
    cta: opts.cta,
    durasiDetik: opts.durationSeconds,
    pov,
    berjalan,
    pamerVarian: intiVarian,
  }))
  return baris.filter(Boolean).join('\n')
}

/** Varian `generating` dianggap macet kalau lebih tua dari ini (menit). */
export const STALE_GENERATING_MINUTES = 30

/**
 * Durasi video affiliate yang diizinkan (detik) — cermin
 * DURASI_VIDEO_AFFILIATE di server/lib/affiliateBulkWorker.ts.
 * ARKX Nxbot Omni Flash (1.2) di upstream hanya menerima 5/10/15 detik —
 * sama seperti QUALITY_OPTIONS `nb:t2v`/`nb:sfv`/`nb:i2v` di halaman
 * Image to Video. Nilai 20/30 detik DITOLAK upstream, jadi tidak lagi
 * ditawarkan di sini. Default 15 — perilaku lama; tarif wallet flat
 * Rp 150/video, tidak tergantung durasi. Campaign lama yang terlanjur
 * tersimpan 20/30 detik dinormalisasi ke 15 oleh durasiVideoAffiliate()
 * di semua jalur submit (satuan & bulk).
 */
export const DURASI_VIDEO_AFFILIATE = [5, 10, 15] as const
export type DurasiVideoAffiliate = (typeof DURASI_VIDEO_AFFILIATE)[number]

/**
 * Normalisasi durasi dari input apa pun (state form, respons API, dsb.)
 * → 5/10/15. Nilai lain / kosong / bukan angka → 15 (default lama);
 * termasuk nilai lama 20/30 yang ditolak Omni Flash.
 */
export function durasiVideoAffiliate(value: unknown): DurasiVideoAffiliate {
  const n = typeof value === 'string' ? Number(value.trim()) : Number(value)
  return (DURASI_VIDEO_AFFILIATE as readonly number[]).includes(n) ? (n as DurasiVideoAffiliate) : 15
}

/**
 * Kecepatan bicara natural narasi affiliate Indonesia (kata/detik).
 * Berorang: dialog diucapkan model Omni 1.2 sendiri (lip-sync satu
 * sumber); POV: TTS overlay dengan pacing finishing. Keduanya memakai
 * anggaran kata yang sama supaya ucapan mengisi durasi.
 * Anggaran lama 1,5 kata/detik membuat narasi selesai di tengah video
 * (bukti live 24 Des 2026: 17 kata di video 15 detik sudah CTA di ~detik
 * 7, separuh video tanpa narasi — keluhan Citra). Anggaran 2,4 kata/detik
 * berikutnya membuat narasi TERPOTONG di akhir (keluhan yang sama di
 * sore hari): tempo bicara native Omni efektif hanya ~1,6-1,9 kata/detik
 * setelah jeda napas antar kalimat + transisi outfit/latar antar segmen.
 * Sekarang target DIKURANGI lagi (15 dtk: 20 kata) supaya seluruh ucapan
 * selesai ~2 detik sebelum video berakhir, bukan di detik terakhir.
 */
export const KATA_PER_DETIK_NARASI = 1.9

export interface TargetKataNarasiAffiliate {
  /** Di bawah ini narasi terasa kosong/terlalu cepat selesai. */
  min: number
  /** Target penulisan script+CTA. */
  target: number
  /** Batas atas aman; di atas ini generate dikunci (rawan terpotong). */
  maks: number
}

/**
 * Target kata script+CTA per durasi (revisi kedua 24 Des 2026):
 * 5 dtk → min 6, target 7, maks 9; 10 dtk → 11/13/17;
 * 15 dtk → 17/20/26. Penurunan dari 21/24/36 di pagi hari karena narasi
 * tetap terpotong di akhir video: tempo efektif Omni native (termasuk
 * jeda transisi outfit/latar antar segmen) hanya ~1,6-1,9 kata/detik,
 * jadi 24 kata @15 dtk baru selesai di detik ~14-16. Dengan target 20
 * kata ucapan selesai sekitar detik ke-13 dan CTA utuh, sisanya ruang
 * napas penutup. Maks aman ikut diturunkan (kunci generate edit manual).
 * Input di luar daftar dinormalisasi ke 15.
 */
export function targetKataNarasiAffiliate(durasiDetik: number): TargetKataNarasiAffiliate {
  const d = durasiVideoAffiliate(durasiDetik)
  const peta: Record<number, TargetKataNarasiAffiliate> = {
    5: { min: 6, target: 7, maks: 9 },
    10: { min: 11, target: 13, maks: 17 },
    15: { min: 17, target: 20, maks: 26 },
  }
  return peta[d] || peta[15]
}

/** Batas atas aman kata script+CTA (lihat targetKataNarasiAffiliate). */
export function maksKataScriptAffiliate(durasiDetik: number): number {
  return targetKataNarasiAffiliate(durasiDetik).maks
}

/** Perkiraan detik membacakan narasi kecepatan natural (1,9 kata/detik efektif termasuk jeda antar kalimat). */
export function estimasiDetikBaca(teks: string): number {
  const kata = String(teks || '').trim().split(/\s+/).filter(Boolean).length
  return Math.round((kata / KATA_PER_DETIK_NARASI) * 10) / 10
}

/**
 * Apakah narasi melebihi durasi video (berisiko kata terpotong)?
 * `tambahan` untuk bagian yang ikut diucapkan tapi bukan field script,
 * mis. CTA: semuanya dijumlahkan karena semuanya masuk audio.
 * Mengembalikan null bila aman, atau detail kelebihan untuk ditampilkan.
 */
export function narasiKepanjangan(
  teks: string,
  durasiDetik: number,
  tambahan = '',
): { kata: number; maks: number; kelebihan: number; persen: number } | null {
  const kata = `${teks || ''} ${tambahan || ''}`.trim().split(/\s+/).filter(Boolean).length
  const maks = maksKataScriptAffiliate(durasiDetik)
  if (kata <= maks) return null
  return { kata, maks, kelebihan: kata - maks, persen: Math.round((kata / maks) * 100) }
}

/** Kata fungsi yang tidak boleh menggantung di akhir kalimat narasi. */
const KATA_GANTUNG_AKHIR = new Set([
  'dengan', 'dan', 'atau', 'untuk', 'yang', 'di', 'ke', 'dari', 'pada',
  'dalam', 'buat', 'agar', 'supaya', 'karena', 'tapi', 'tetapi', 'namun',
  'lebih', 'sangat', 'bisa', 'akan', 'saat', 'ketika', 'kalau',
  'jika', 'seperti', 'sebagai', 'oleh', 'tanpa', 'hingga', 'sampai',
])

function kataTerakhirGantung(teks: string): boolean {
  const kata = teks.replace(/[.!?,;:]+$/, '').trim().split(/\s+/).filter(Boolean)
  const terakhir = (kata[kata.length - 1] || '').toLowerCase().replace(/[^a-z-]/g, '')
  return KATA_GANTUNG_AKHIR.has(terakhir)
}

/** Buang kata gantung di ekor lalu tutup kalimat dengan tanda baca. */
function tutupKalimatUtuh(teks: string, tandaAkhir = '.'): string {
  let kata = teks.replace(/\s+/g, ' ').trim().replace(/[,;:]+$/, '').split(/\s+/).filter(Boolean)
  while (kata.length > 1 && kataTerakhirGantung(kata.join(' '))) kata = kata.slice(0, -1)
  let hasil = kata.join(' ').replace(/[,;:]+$/, '')
  if (hasil && !/[.!?]$/.test(hasil)) hasil += tandaAkhir
  return hasil
}


/** Warna/tipe yang tidak boleh muncul bila tidak ada di daftar varian. */
const WARNA_TIPE_VARIAN = new Set([
  'hitam', 'putih', 'biru', 'merah', 'marun', 'hijau', 'sage', 'kuning',
  'oranye', 'ungu', 'pink', 'cokelat', 'coklat', 'krem', 'beige', 'abu',
  'navy', 'tosca', 'mint', 'lavender', 'lilac', 'emas', 'perak', 'khaki',
  'olive', 'burgundy', 'coral', 'peach', 'mustard', 'fuchsia', 'magenta',
  'cyan', 'turquoise', 'kaos', 'kemeja', 'hoodie', 'polo', 'jaket',
  'sweater', 'cardigan', 'blus', 'blouse', 'gamis', 'dress', 'gaun', 'rok',
  'celana', 'hijab', 'kerudung', 'sepatu', 'sandal', 'tas', 'topi',
])

function tokenNarasi(teks: string): string[] {
  return String(teks || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean)
}

/**
 * Validasi script terhadap daftar varian campaign (audit final 24 Des
 * 2026: campaign Kemeja Marun/Hijau Sage tapi script AI menyebut
 * hitam/putih/kemeja biru). Script sah hanya bila menyebut NAMA VARIAN
 * PERSIS lengkap BERURUTAN dan tidak menyebut warna/tipe asing.
 * Bila tidak sah, script dibangun ulang deterministik: hook bersih
 * (tanpa varian asing) + kalimat pilihan berisi nama varian persis
 * berurutan + kalimat harga bersih bila ada — CTA tidak disentuh di
 * sini. Mengembalikan script apa adanya bila sudah sah / varian <2.
 */
export function sanitasiScriptVarianAffiliate(
  script: string,
  productVariants?: string | string[],
  jatahKata = Number.POSITIVE_INFINITY,
): string {
  const varian = parseVarianProdukAffiliate(productVariants)
  const s = String(script || '').replace(/\s+/g, ' ').trim()
  if (varian.length < 2 || !s) return s
  const diizinkan = new Set(varian.flatMap((v) => tokenNarasi(v)))
  const asing = (teks: string) => tokenNarasi(teks.replace(/keranjang kuning/gi, 'keranjang')).some((t) => WARNA_TIPE_VARIAN.has(t) && !diizinkan.has(t))
  const rendah = s.toLowerCase()
  let posisi = -1
  let berurutan = true
  for (const v of varian) {
    const idx = rendah.indexOf(v.toLowerCase(), posisi + 1)
    if (idx < 0) { berurutan = false; break }
    posisi = idx
  }
  if (berurutan && !asing(s)) return s
  const kalimat = (s.match(/[^.!?]+[.!?]?/g) || []).map((k) => k.trim()).filter(Boolean)
  const bersih = kalimat.filter((k) => !asing(k))
  const hook = bersih.find((k) => !varian.some((v) => k.toLowerCase().includes(v.toLowerCase()))
    && !/\brp\b|ribu|harga|promo|diskon/i.test(k))
  const harga = bersih.find((k) => /\brp\b|ribu|harga|promo|diskon/i.test(k))
  const daftar = varian.length === 2
    ? `${varian[0]} dan ${varian[1]}`
    : `${varian.slice(0, -1).join(', ')}, dan ${varian[varian.length - 1]}`
  const pilihan = `Pilihannya ada ${daftar}.`
  const hitung = (t: string) => t.split(/\s+/).filter(Boolean).length
  const bagian = [hook, pilihan, harga].filter(Boolean) as string[]
  while (bagian.length > 1 && hitung(bagian.join(' ')) > jatahKata) {
    // Buang harga dulu, lalu hook; kalimat varian persis tidak dibuang.
    const idxHarga = harga ? bagian.indexOf(harga) : -1
    if (idxHarga >= 0) bagian.splice(idxHarga, 1)
    else if (hook && bagian[0] === hook) bagian.shift()
    else break
  }
  return bagian.join(' ')
}

/** CTA yang menyebut warna/tipe asing diganti CTA generik aman. */
function sanitasiCtaVarianAffiliate(cta: string, productVariants?: string | string[]): string {
  const varian = parseVarianProdukAffiliate(productVariants)
  const c = String(cta || '').replace(/\s+/g, ' ').trim()
  if (varian.length < 2 || !c) return c
  const diizinkan = new Set(varian.flatMap((v) => tokenNarasi(v)))
  const asing = tokenNarasi(c.replace(/keranjang kuning/gi, 'keranjang')).some((t) => WARNA_TIPE_VARIAN.has(t) && !diizinkan.has(t))
  return asing ? 'Klik keranjang untuk pesan sekarang.' : c
}

/**
 * Sanitasi caption/hashtags terhadap varian asing (bukti live 24 Des
 * 2026: caption memuat #kemejabiru padahal varian campaign Marun/Sage).
 * Kalimat caption & hashtag yang menyebut warna/tipe di luar daftar
 * varian dibuang; hashtag gabungan (#kemejabiru) dicek substring.
 */
export function sanitasiCaptionVarianAffiliate(
  caption: string,
  hashtags: string,
  productVariants?: string | string[],
): { caption: string; hashtags: string } {
  const varian = parseVarianProdukAffiliate(productVariants)
  const cap = String(caption || '').trim()
  const tag = String(hashtags || '').trim()
  if (varian.length < 2) return { caption: cap, hashtags: tag }
  const diizinkan = new Set(varian.flatMap((v) => tokenNarasi(v)))
  const asingTeks = (teks: string) => tokenNarasi(teks.replace(/keranjang kuning/gi, 'keranjang'))
    .some((t) => WARNA_TIPE_VARIAN.has(t) && !diizinkan.has(t))
  const asingTag = (t: string) => {
    const bersih = t.replace(/^#/, '').toLowerCase()
    if (asingTeks(bersih)) return true
    return [...WARNA_TIPE_VARIAN].some((w) => !diizinkan.has(w) && bersih.includes(w))
  }
  const captionBersih = (cap.match(/[^.!?\n]+[.!?]?/g) || [])
    .map((k) => k.trim()).filter((k) => k && !asingTeks(k) && !k.split(/\s+/).some((t) => t.startsWith('#') && asingTag(t)))
    .join(' ')
  const hashtagsBersih = tag.split(/\s+/).filter((t) => t && !asingTag(t)).join(' ')
  return { caption: captionBersih, hashtags: hashtagsBersih }
}

/**
 * Rapikan script+CTA hasil AI ke TARGET atas durasi (bukan maks aman):
 * bukti live 24 Des 2026 script AI 31 kata + CTA 5 = 36 kata — tepat di
 * maks aman tapi di atas target @15 dtk, dan kalimatnya berakhir
 * terpotong "...sehari-hari dengan.". Anggaran gabungan: jatah script =
 * target dikurangi kata CTA, CTA dipertahankan utuh. Pemangkasan memilih
 * kalimat/klausa utuh (hook kalimat pertama + klausa sebutan varian/harga
 * diprioritaskan), bukan memotong kata ekor mentah; kata gantung di akhir
 * (dengan/dan/untuk/yang/di/ke/dari...) selalu dibuang. Maks aman tetap
 * jadi kunci generate untuk edit manual member (narasiKepanjangan).
 * Dipakai sebelum varian tersimpan, jadi jalur satuan dan bulk sama-sama
 * menerima script yang sudah masuk target.
 */
export function rapikanNarasiAffiliate(
  script: string,
  cta: string,
  durasiDetik: number,
  productVariants?: string | string[],
): { script: string; cta: string; dirapikan: boolean } {
  const { min, target } = targetKataNarasiAffiliate(durasiDetik)
  const hitung = (t: string) => t.trim().split(/\s+/).filter(Boolean).length
  let s = String(script || '').replace(/\s+/g, ' ').trim()
  let c = String(cta || '').replace(/\s+/g, ' ').trim()
  const awalS = s
  const awalC = c
  // CTA dipertahankan utuh; hanya dipangkas bila CTA sendiri sudah
  // menelan hampir seluruh target (sisakan minimal 3 kata untuk hook).
  const jatahCtaMaks = Math.max(3, target - 3)
  if (hitung(c) > jatahCtaMaks) {
    c = tutupKalimatUtuh(c.split(/\s+/).slice(0, jatahCtaMaks).join(' '), '!')
  } else if (c && kataTerakhirGantung(c)) {
    c = tutupKalimatUtuh(c, '!')
  }
  c = sanitasiCtaVarianAffiliate(c, productVariants)
  const jatahScript = Math.max(1, target - hitung(c))
  s = sanitasiScriptVarianAffiliate(s, productVariants, jatahScript)
  // Script hasil sanitasi/AI bisa jauh di bawah target (bukti live:
  // 8 kata + CTA 4 = 12 dari target 21-24) sehingga Omni mengisi sisa
  // durasi dengan improvisasi. Tambah kalimat pengisi aman (tanpa
  // warna/tipe/klaim) sampai total script+CTA mencapai min target.
  const PENGISI_AMAN = [
    'Bahannya nyaman dipakai untuk aktivitas harian kamu.',
    'Modelnya simpel dan mudah dipadukan setiap hari.',
    'Cocok dipakai santai maupun untuk acara rapi.',
    'Modelnya simpel mudah dipadukan harian.',
    'Pilih yang paling pas dengan gaya kamu.',
    'Nyaman dipakai seharian penuh.',
  ]
  for (const kalimat of parseVarianProdukAffiliate(productVariants).length >= 2 ? PENGISI_AMAN : []) {
    if (hitung(s) + hitung(c) >= min) break
    if (hitung(s) + hitung(kalimat) > jatahScript) continue
    s = `${s.replace(/\s+$/, '')}${s && !/[.!?]$/.test(s.trim()) ? '.' : ''} ${kalimat}`.trim()
  }
  if (hitung(s) <= jatahScript) {
    if (s && kataTerakhirGantung(s)) s = tutupKalimatUtuh(s)
    return { script: s, cta: c, dirapikan: s !== awalS || c !== awalC }
  }
  // Pecah jadi klausa utuh: kalimat (.!?), anak kalimat (,;:), lalu
  // segmen kata penghubung (dan/yang/untuk/maupun...) supaya klausa
  // panjang berisi sebutan varian tetap bisa diambil sebagian secara
  // utuh, bukan terbuang seluruhnya karena tidak muat.
  const klausa: { teks: string; akhirKalimat: boolean; kalimat: number }[] = []
  const PENGHUBUNG = new Set(['dan', 'atau', 'yang', 'untuk', 'maupun', 'serta', 'dengan', 'tanpa', 'agar', 'supaya', 'karena', 'tapi', 'namun', 'bersama', 'saat', 'ketika'])
  let nomorKalimat = 0
  for (const kalimat of s.match(/[^.!?]+[.!?]?/g) || []) {
    const bersih = kalimat.trim()
    if (!bersih) continue
    nomorKalimat++
    const bagian = bersih.split(/[,;:]\s+/).map((b) => b.trim()).filter(Boolean)
    bagian.forEach((b, i) => {
      const kata = b.split(/\s+/)
      let mulai = 0
      for (let k = 2; k < kata.length; k++) {
        if (PENGHUBUNG.has(kata[k].toLowerCase().replace(/[^a-z-]/g, '')) && k - mulai >= 2) {
          klausa.push({ teks: kata.slice(mulai, k).join(' '), akhirKalimat: false, kalimat: nomorKalimat })
          mulai = k
        }
      }
      klausa.push({ teks: kata.slice(mulai).join(' '), akhirKalimat: i === bagian.length - 1, kalimat: nomorKalimat })
    })
  }
  if (!klausa.length) klausa.push({ teks: s, akhirKalimat: true, kalimat: 1 })
  // Prioritas: hook (klausa kalimat pertama) wajib; lalu klausa yang
  // menyebut varian produk/harga; sisanya mengisi jatah menurut urutan.
  const varian = parseVarianProdukAffiliate(productVariants)
  const kataVarian = new Set(varian.flatMap((v) => v.toLowerCase().split(/\s+/)).filter((k) => k.length > 2))
  const penting = (teks: string) => {
    const rendah = teks.toLowerCase()
    return varian.some((v) => rendah.includes(v.toLowerCase()))
      || [...kataVarian].some((k) => rendah.includes(k))
      || /\brp\b|ribu|harga|promo|diskon/.test(rendah)
  }
  const terpilih = new Set<number>()
  let terpakai = 0
  const ambil = (i: number) => {
    const n = hitung(klausa[i].teks)
    if (terpilih.has(i) || terpakai + n > jatahScript) return
    terpilih.add(i)
    terpakai += n
  }
  // Hook: seluruh kalimat pertama bila muat, kalau tidak klausa pertamanya.
  let hookAkhir = klausa.findIndex((k) => k.akhirKalimat)
  if (hookAkhir < 0) hookAkhir = 0
  const kataHook = klausa.slice(0, hookAkhir + 1).reduce((a, k) => a + hitung(k.teks), 0)
  if (kataHook <= jatahScript) for (let i = 0; i <= hookAkhir; i++) ambil(i)
  else ambil(0)
  klausa.forEach((k, i) => { if (penting(k.teks)) ambil(i) })
  klausa.forEach((_, i) => ambil(i))
  if (terpilih.size) {
    // Susun ulang menurut urutan asli: klausa berurutan dari kalimat yang
    // sama disambung koma, klausa yang melompat ditutup jadi kalimat utuh.
    const urut = [...terpilih].sort((a, b) => a - b)
    s = urut.map((i, posisi) => {
      const teks = klausa[i].teks.replace(/[,;:]+$/, '')
      if (/[.!?]$/.test(teks)) return teks
      const berikut = urut[posisi + 1]
      if (berikut !== undefined && klausa[berikut].kalimat === klausa[i].kalimat && !klausa[i].akhirKalimat) {
        // Segmen penghubung (dan/yang/untuk...) menyambung tanpa koma;
        // anak kalimat sejajar disambung koma.
        const awalBerikut = klausa[berikut].teks.split(/\s+/)[0].toLowerCase().replace(/[^a-z-]/g, '')
        return ['dan', 'atau', 'yang', 'untuk', 'maupun', 'serta', 'dengan', 'tanpa', 'agar', 'supaya', 'karena', 'tapi', 'namun', 'bersama', 'saat', 'ketika'].includes(awalBerikut) ? teks : `${teks},`
      }
      return `${teks}.`
    }).join(' ').replace(/\s+/g, ' ').trim()
    if (kataTerakhirGantung(s)) s = tutupKalimatUtuh(s)
  }
  if (hitung(s) > jatahScript || !s) {
    // Cadangan terakhir (satu klausa raksasa tanpa tanda baca): potong
    // kata lalu buang kata gantung di ekor supaya tidak terpotong janggal.
    s = tutupKalimatUtuh(s.split(/\s+/).slice(0, jatahScript).join(' '))
  }
  return { script: s, cta: c, dirapikan: s !== awalS || c !== awalC }
}

/** Struktur beat narasi untuk satu durasi video (detik): hook → inti → CTA. */
function beatNarasi(durasiDetik: number): string {
  const d = durasiVideoAffiliate(durasiDetik)
  if (d === 5) return '0-1,5 dtk hook, 1,5-3,5 dtk inti pesan, 3,5-5 dtk CTA singkat di akhir'
  if (d === 10) return '0-2 dtk hook, 2-7,5 dtk inti/cerita, 7,5-10 dtk CTA di akhir'
  return '0-3 dtk hook, 3-12 dtk inti/cerita, 12-15 dtk CTA di akhir'
}

/** Panduan gaya narasi per "model" konten (UGC, Demo, Review, …). */
const PANDUAN_NARASI: Record<string, string> = {
  'UGC Product': 'Narasi orang pertama seperti pengguna asli yang merekam sendiri: bahasa sehari-hari, jujur, menyebut pengalaman memakai produk di tangan. Bukan iklan formal.',
  'Product Demo': 'Peragakan produk langkah demi langkah (pegang → pakai → hasil terlihat), sebut fitur konkret dari data produk, tanpa klaim berlebihan.',
  'Product Review': 'Review jujur ala kreator: kesan pertama, plus-minus yang masuk akal dari data produk, lalu rekomendasi untuk siapa produk ini cocok.',
  'Unboxing': 'Mulai dari paket dibuka, reaksi pertama melihat produk, sentuhan detail kemasan, lalu kesan pemakaian pertama.',
  'Unboxing POV': 'Unboxing sudut pandang orang pertama (POV): narasi voiceover seolah penonton sendiri yang membuka paket — sebut yang tangan lakukan dan yang terlihat dari dekat, tanpa menyebut wajah/ekspresi orang.',
  'Review POV': 'Review sudut pandang orang pertama (POV): narasi voiceover sambil tangan memegang, memutar, dan menunjukkan detail produk dari dekat; kesan jujur dan rekomendasi, tanpa menyebut wajah/ekspresi orang.',
  'Listicle': 'Sebut 2-3 alasan/poin cepat yang jelas berbeda, masing-masing satu kalimat pendek, diakhiri CTA.',
  'Comparison': 'Bandingkan "cara lama" vs produk ini secara adil: masalah umum, lalu kenapa produk ini masuk akal. Tanpa menjelekkan merek lain.',
  'Problem Solution': 'Mulai dari masalah sehari-hari yang relatable, tunjukkan produk sebagai solusinya, tutup dengan hasil yang wajar.',
  'Pamer Varian Model Berjalan': 'Model berjalan pelan ke arah kamera sambil BERBICARA langsung ke kamera (lip-sync, mulut bergerak jelas), outfit berganti persis per varian dan latar berbeda tiap segmen; narasi menyebut pilihan variannya sejalan urutan segmen, wajah model sama dan besar di frame, tutup CTA. Bukan catwalk full-body pose senyum diam, bukan satu outfit netral sepanjang video.',
  'Pamer Varian Pegang Hanger': 'Presenter berbicara langsung ke kamera (lip-sync, mulut bergerak jelas) sambil mengangkat pakaian tiap varian di hanger kayu ke depan dada, menukar hanger per varian, lalu memegang dua hanger kiri-kanan membandingkan dua varian terakhir sambil CTA; narasi menyebut pilihan variannya sejalan urutan hanger yang diangkat, wajah presenter sama dan besar di frame, outfit presenter sendiri tetap sama sepanjang video (yang berganti hanya pakaian di hanger), latar sama atau berubah ringan saja.',
  'Storytelling': 'Cerita mini: situasi → konflik kecil → produk muncul sebagai bagian cerita → akhir menyenangkan → CTA.',
}

/**
 * Panduan prompt untuk menulis script/narasi affiliate yang MENGALIR dan pas
 * dengan durasi video (per generate 15 detik secara bawaan). Dipakai halaman
 * Affiliate Automation sebelum memanggil AI penulis script.
 */
export function panduanNarasiAffiliate(style: string, durasiDetik: number, productVariants?: string | string[]): string {
  const d = durasiVideoAffiliate(durasiDetik)
  const { min, target, maks } = targetKataNarasiAffiliate(d)
  const gaya = PANDUAN_NARASI[style] || 'Narasi natural sesuai gaya konten, mengalir, tanpa klaim berlebihan.'
  const hook = Math.max(4, Math.round(target * 0.2))
  const cta = Math.max(3, Math.round(target * 0.15))
  const inti = target - hook - cta
  return [
    `DURASI: video ${d} detik. TOTAL kata yang DIUCAPKAN (script + CTA) TARGET ${min}-${target} kata, bahasa Indonesia — tulis MENDEKATI ${target} kata, JANGAN jauh di bawah ${min} kata: narasi harus mengisi hampir seluruh durasi video dengan kecepatan bicara natural, bukan selesai di tengah lalu video jalan tanpa suara. Batas aman mutlak ${maks} kata (MAKSIMAL ${maks} kata) hanya untuk edit manual, BUKAN target penulisanmu — jangan menulis sampai ${maks} kata. WAJIB selesai sebelum detik terakhir supaya TIDAK ADA kata yang terpotong.`,
    `STRUKTUR ${d} DETIK: ${beatNarasi(d)}. Hook di awal, isi di tengah, CTA kalimat TERAKHIR di dekat akhir video — jangan taruh CTA di tengah. Frasa antar beat harus nyambung (ada jembatan kalimat), tidak melompat topik. Tulis 3-5 kalimat pendek terpisah (hook, 1-3 kalimat inti, CTA) supaya ada jeda napas natural antar kalimat.`,
    `ANGGARAN GABUNGAN script+CTA: field "script" sekitar ${target - cta} kata dan field "cta" sekitar ${cta} kata, jumlahnya ${min}-${target} kata. Jatah script = ${target} dikurangi kata CTA yang kamu tulis (mis. CTA ${cta + 1} kata → script maksimal ${target - cta - 1} kata). Hitung kata script dan CTA SEBELUM output; kalau totalnya di atas ${target} kata, persingkat script-nya dulu — jangan korbankan hook, sebutan varian, atau CTA.`,
    `KALIMAT HARUS LENGKAP: setiap kalimat script dan CTA utuh dengan subjek-predikat jelas dan diakhiri tanda baca. DILARANG kalimat berakhir kata gantung seperti "dengan", "dan", "untuk", "yang", "di", "ke", atau "dari" — kalimat seperti "...nyaman dipakai sehari-hari dengan." itu SALAH. Kalau kata tidak cukup, buang satu klausa utuh, jangan potong kalimat di tengah.`,
    `JATAH KATA per bagian (dari target ${target}): hook sekitar ${hook} kata (1 kalimat pendek, WAJIB jadi kalimat pertama script — field hook hanya judul, TIDAK diucapkan terpisah dan jangan diulang di tempat lain), inti sekitar ${inti} kata, CTA sekitar ${cta} kata (1 kalimat terakhir). Setiap kalimat maks 12 kata dan satu klausa — hindari kalimat majemuk panjang yang bikin cepat. Isi inti dengan detail konkret dari data produk (warna/tipe/harga/cara pakai) supaya kata cukup tanpa mengarang klaim.`,
    'HOOK MENJUAL (kalimat pertama script, yang diucapkan): spesifik dan menjual — sebut detail konkret dari data produk (warna/varian, bahan, harga, atau masalah nyata audiens) dengan gaya creator yang langsung personal ke penonton. DILARANG hook generik tanpa detail seperti "bosan dengan...", "bingung cari...", "mau tampil beda?", "sudah coba...?", atau pertanyaan umum apa pun yang bisa ditempel ke produk apa saja — hook seperti itu terasa basi dan tidak menjual. Hook yang baik memicu penasaran lewat detail nyata (mis. pola "[detail produk] ini yang bikin [situasi konkret] jadi [hasil]" atau "[manfaat/harga konkret] untuk [situasi]"); variasikan bentuknya antarvarian, jangan pakai pola kalimat yang sama berulang.',
    `GAYA "${style}": ${gaya}`,
    gayaPovAffiliate(style)
      ? 'SUMBER SUARA: narasi voiceover (POV tangan saja, tidak ada orang berbicara di kamera).'
      : 'SUMBER SUARA: script+CTA adalah DIALOG yang diucapkan sendiri oleh model di kamera lewat audio native Omni Flash 1.2 (lip-sync) — tulis seperti orang berbicara langsung ke kamera, bukan narasi voiceover orang ketiga.',
    `VIDEO_PROMPT: bahasa Inggris, video vertikal 9:16 tepat ${d} detik, sebutkan 3 beat adegan yang mengikuti narasi (hook → inti → CTA), tampilkan produk konsisten, tanpa teks di dalam video.` + (gayaHangerAffiliate(style) ? ' GAYA PEGANG HANGER WAJIB: presenter yang sama wajah besar menghadap kamera dan BERBICARA lip-sync sepanjang video sambil mengangkat pakaian tiap varian di hanger kayu ke depan dada (tangan memegang bahu hanger, pakaian besar terbaca, tidak menutupi wajah/mulut), menukar hanger per varian, dan fase terakhir memegang dua hanger sekaligus kiri-kanan membandingkan dua varian terakhir sambil CTA (prompt fase dibangun otomatis sistem, video_prompt cukup singkat). Outfit presenter sendiri TETAP SAMA sepanjang video, latar sama atau berubah ringan saja. DILARANG outfit presenter ikut berganti, DILARANG pose senyum mulut tertutup diam.' : gayaPovAffiliate(style) ? ' GAYA POV WAJIB: kamera sudut pandang orang pertama melihat ke bawah ke meja/produk, HANYA tangan (dan lengan bawah seperlunya) yang masuk frame membuka kemasan/memegang dan menunjukkan produk; TIDAK ada wajah, kepala, badan, orang lain, atau cermin; produk fokus utama dan terbaca jelas.' : gayaBerjalanAffiliate(style) ? ' GAYA MODEL BERJALAN WAJIB: model yang sama berjalan PELAN ke arah kamera, wajah besar menghadap kamera dan BERBICARA lip-sync sepanjang video; outfit berganti persis tiap varian, latar berganti tiap segmen (prompt segmen dibangun otomatis sistem, video_prompt cukup singkat). DILARANG outfit netral/rajut sama sepanjang video, DILARANG full-body jauh, DILARANG pose senyum mulut tertutup diam.' : ' GAYA BERORANG WAJIB: presenter wajah besar menghadap kamera dan BERBICARA lip-sync sepanjang video, produk ditunjukkan tanpa menutupi mulut. DILARANG full-body jauh wajah kecil, DILARANG pose senyum mulut tertutup diam, DILARANG b-roll bisu.'),
    'Narasi boleh menyebut nama produk dan harga HANYA dari data produk; sisanya gunakan kata kerja yang wajar ("bisa dipakai untuk", "dirancang untuk", "cocok kalau"). Bila data produk punya harga, harga itu WAJIB masuk field CTA (kalimat terakhir), bukan hanya di script — CTA tanpa harga/ajakan itu SALAH; tulis harga persis dari data produk di CTA.',
    // Anti-overclaim SELALU aktif di panduan semua gaya (termasuk POV,
    // pamer varian, model berjalan) — fitur baru hanya menambah cara
    // tampil, bukan melonggarkan aturan klaim.
    aturanAntiOverclaim(),
    panduanVarianProdukAffiliate(productVariants, { pov: gayaPovAffiliate(style), berjalan: gayaBerjalanAffiliate(style), hanger: gayaHangerAffiliate(style), durasiDetik: d }),
  ].filter(Boolean).join('\n')
}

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

/**
 * Nama file satu video di dalam ZIP "Download semua video":
 * `varian-01-<slug hook>.mp4`. Nomor urut (mulai 1, dua digit) menjaga
 * nama tetap unik & berurutan walau hook sama. Ekstensi mengikuti URL
 * bila ada (.mp4/.mov/.webm/.m4v); hasil generate Omni Flash selalu mp4,
 * jadi URL tanpa ekstensi (mis. file R2 polos) jatuh ke mp4.
 */
export function namaFileVideoAffiliate(nomorUrut: number, hook: string, url: string): string {
  const ekstensi = /\.(mp4|mov|webm|m4v)([?#]|$)/i.exec(url || '')?.[1]?.toLowerCase() ?? 'mp4'
  const slugMentah = sanitasiNamaFile(hook || '')
  const slug = (slugMentah === 'foto.jpg' ? '' : slugMentah)
    .replace(/[._-]+$/, '')
    .slice(0, 60)
    .replace(/[._-]+$/, '')
  const dasar = slug || 'produk'
  const nomor = String(Math.max(1, Math.floor(nomorUrut) || 1)).padStart(2, '0')
  return `varian-${nomor}-${dasar}.${ekstensi}`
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
/**
 * Tanda duplikat script untuk anti-narasi-kembar (keluhan pengguna:
 * generate 5 video gaya berjalan, narasinya sama semua). Tandanya 8 kata
 * pertama script ternormalisasi — template Gemini yang hanya berganti
 * sinonim/hook di ekor kalimat tetap tertangkap dari pembuka narasinya,
 * yang merupakan bagian yang didengar penonton pertama kali.
 */
export function tandaDuplikatScriptAffiliate(script: string, _hook?: string): string {
  const norm = (t: string) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  return norm(script).split(' ').filter(Boolean).slice(0, 8).join(' ')
}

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

/** Status batas harian AI Studio dari server (member ini saja). */
export interface KuotaAiStudioAffiliate {
  terpakai: number
  batas: number
  sisa: number
  tercapai: boolean
}

export interface TampilanKuotaAffiliate {
  /** Baris kuota affiliate (script/video), null bila data belum ada. */
  barisKuota: string | null
  /** Baris batas AI server, dibedakan labelnya dari kuota affiliate. */
  barisAi: string | null
  /** Peringatan jujur bila batas AI tercapai, null bila aman. */
  peringatan: string | null
  /** Script AI masih bisa jalan (kuota affiliate ada + AI server/pribadi bisa). */
  scriptBisa: boolean
}

/**
 * Dua kuota berbeda jangan dicampur tampilannya: kuota affiliate membatasi
 * jumlah script/video per hari, sedangkan batas AI Studio membatasi
 * panggilan Gemini server (script AI + voiceover POV/fallback). Bukti live
 * 2026-12-24: halaman bilang "script 95 tersisa" padahal script ditolak
 * batas AI Studio 100/100. Di sini keduanya dilabeli terpisah, dan saat
 * batas AI tercapai halaman tidak lagi mengklaim sisa script bisa dipakai
 * (kecuali member punya API Gemini pribadi untuk script-nya; voiceover
 * POV/fallback tetap memakai AI server, dialog berorang dari Omni).
 */
export function tampilanKuotaAffiliate(opts: {
  sisaScript: number | null
  sisaVideo: number | null
  aiStudio?: KuotaAiStudioAffiliate | null
  adaKunciPribadi?: boolean
}): TampilanKuotaAffiliate {
  const { sisaScript, sisaVideo, aiStudio } = opts
  const aiTercapai = !!aiStudio?.tercapai
  const scriptBisa = (sisaScript ?? 1) > 0 && (!aiTercapai || !!opts.adaKunciPribadi)
  const barisKuota = sisaScript != null || sisaVideo != null
    ? `Kuota affiliate hari ini:${sisaScript != null ? ` script ${sisaScript} tersisa` : ''}${sisaVideo != null ? ` · video ${sisaVideo} tersisa` : ''}`
    : null
  const barisAi = aiStudio
    ? aiTercapai
      ? `Batas AI server hari ini: habis (${aiStudio.terpakai}/${aiStudio.batas})`
      : `Batas AI server hari ini: ${aiStudio.sisa} tersisa (untuk script AI + voiceover POV)`
    : null
  const peringatan = aiTercapai
    ? opts.adaKunciPribadi
      ? 'Batas AI server hari ini tercapai. Script AI masih bisa jalan memakai API Gemini pribadi kamu, tapi voiceover POV memakai AI server sehingga mungkin dilewati hari ini; dialog gaya berorang tetap dari model Omni. Video dari script yang sudah ada tetap bisa digenerate. Coba lagi besok.'
      : 'Batas AI server hari ini tercapai, jadi script AI baru belum bisa dibuat dan voiceover POV mungkin dilewati hari ini — sisa kuota affiliate di atas belum bisa dipakai untuk script AI. Dialog gaya berorang tetap dari model Omni, dan video dari script yang sudah ada tetap bisa digenerate. Coba lagi besok.'
    : null
  return { barisKuota, barisAi, peringatan, scriptBisa }
}
