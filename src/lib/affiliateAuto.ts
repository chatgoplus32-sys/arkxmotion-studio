// Helper murni ARKX Affiliate Automation: urutan foto referensi i2v dan
// prompt konsistensi karakter + produk. Dipisah dari halaman supaya bisa
// dites tanpa browser.

// Deteksi + aturan anti-overclaim tinggal bersama server di modul shared
// supaya pola klien dan worker tidak pernah meleset satu sama lain.
export { sertifikatTerdukungOlehProduk } from '../../shared/affiliateOverclaim.js'
import { aturanAntiOverclaim as aturanAntiOverclaimDasar, deteksiOverclaim as deteksiOverclaimDasar, sertifikatTerdukungOlehProduk } from '../../shared/affiliateOverclaim.js'

/**
 * Aturan anti-overclaim: aturan bersama + kategori yang dulu meleset
 * (superlatif ejaan kata "nomor satu", janji "hasil nyata", dukungan
 * "kata dokter"). Hanya masuk prompt bila toggle Anti Overclaim ON —
 * panduanNarasiAffiliate tidak lagi menyelipkannya diam-diam saat OFF.
 */
export function aturanAntiOverclaim(): string {
  return aturanAntiOverclaimDasar()
    + ' 8. DILARANG juga superlatif ejaan kata ("nomor satu", "paling ampuh"), janji "hasil nyata/terbukti hasilnya", dan dukungan palsu berbentuk "kata dokter", "menurut dokter/ahli", atau "dokter bilang" — kecuali tertulis persis di data produk.'
}

const POLA_OVERCLAIM_TAMBAHAN: { label: string; re: RegExp }[] = [
  { label: 'superlatif', re: /\b(nomor\s+satu|no\.?\s*satu|number\s+one|#\s*1)\b/i },
  { label: 'hasil nyata', re: /\b(hasil\s+nyata|terbukti\s+hasilnya|hasilnya\s+terbukti|bukti\s+nyata)\b/i },
  { label: 'dukungan dokter/ahli', re: /\b(kata|menurut|anjuran|saran|rekomendasi)\s+(para\s+)?(dokter|ahli|dermatolog|klinik)\b|\b(dokter|ahli)\s+(bilang|mengatakan|menyarankan|merekomendasikan)\b/i },
]

/** Deteksi overclaim bersama + pola tambahan di atas (label unik). */
export function deteksiOverclaim(...teks: (string | null | undefined)[]): string[] {
  const hasil = deteksiOverclaimDasar(...teks)
  const isi = teks.filter(Boolean).join(' \n ')
  for (const { label, re } of POLA_OVERCLAIM_TAMBAHAN) {
    if (re.test(isi) && !hasil.includes(label)) hasil.push(label)
  }
  return hasil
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
export { DAFTAR_OUTFIT_PRESET_AFFILIATE, outfitUntukUrutan } from '../../shared/affiliateOutfit.js'
import { gayaPovAffiliate, stagingPovAffiliate, gayaBerjalanAffiliate, gayaHangerAffiliate, stagingBerjalanAffiliate, stagingLipSyncAffiliate, blokUcapanAffiliate, parseVarianProdukAffiliate, stagingVarianProdukAffiliate, promptIntiVarianBerorangAffiliate, panduanVarianProdukAffiliate, susunPromptBerorangAffiliate, susunPromptPovAffiliate, targetKataNarasiAffiliate, varianEfektifAffiliate, hookPenasaranAffiliate, hookGenerikAffiliate, hookMiripAffiliate, buangSapaanAffiliate, POLA_HOOK_AFFILIATE, dialogVarianAffiliate, naturalisasiDialogAffiliate, templateDialogAffiliate, validasiTemplateDialogAffiliate, normalisasiTemplateDialogAffiliate, dialogSederhanaAffiliate, kataMinimumWajibAffiliate, ejaHargaAffiliate, CTA_TEMPLATE_AFFILIATE, CTA_WAJIB_AFFILIATE, ctaAffiliate, detailProdukAffiliate, labelProdukAffiliate, jatahKataHookAffiliate, jatahKataCtaAffiliate, deadlineUcapanAffiliate, KATA_PER_DETIK_NARASI_AFFILIATE, hitungKataAffiliate, desainVisualAffiliate, DESAIN_VISUAL_AFFILIATE, promptProdukTanpaTanganAffiliate, backgroundDariOutfitAffiliate, backgroundDariVideoPromptAffiliate } from '../../shared/affiliatePov.js'
export { gayaPovAffiliate, gayaBerjalanAffiliate, gayaHangerAffiliate, GAYA_UNBOXING_POV, GAYA_REVIEW_POV, GAYA_PAMER_VARIAN_BERJALAN, GAYA_PAMER_VARIAN_HANGER, parseVarianProdukAffiliate, MAKS_VARIAN_PRODUK_AFFILIATE, parseFotoProdukAffiliate, MAKS_FOTO_PRODUK_AFFILIATE, karakterPriaAffiliate, karakterWanitaAffiliate, catatanKarakterAmanAffiliate, targetKataNarasiAffiliate, varianEfektifAffiliate, hookPenasaranAffiliate, hookGenerikAffiliate, hookMiripAffiliate, POLA_HOOK_AFFILIATE, dialogVarianAffiliate, naturalisasiDialogAffiliate, templateDialogAffiliate, validasiTemplateDialogAffiliate, normalisasiTemplateDialogAffiliate, dialogSederhanaAffiliate, kataMinimumWajibAffiliate, ejaHargaAffiliate, CTA_TEMPLATE_AFFILIATE, CTA_WAJIB_AFFILIATE, ctaAffiliate, detailProdukAffiliate, labelProdukAffiliate, jatahKataHookAffiliate, jatahKataCtaAffiliate, deadlineUcapanAffiliate, desainVisualAffiliate, DESAIN_VISUAL_AFFILIATE } from '../../shared/affiliatePov.js'
export type { TargetKataNarasiAffiliate, VarianEfektifAffiliate } from '../../shared/affiliatePov.js'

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
  audioMode?: string | null
  /** Gaya campaign; gaya POV = tangan saja tanpa orang (foto karakter diabaikan). */
  style?: string
  /** Daftar varian produk (warna/tipe) untuk pamer varian; <2 = perilaku lama. */
  productVariants?: string | string[]
  tingkatSederhana?: number
}): string {
  if (String(opts.style || '').trim() === 'Produk Saja Tanpa Tangan') {
    // Master prompt tersimpan dipakai apa adanya; bila kosong (script
    // lama/manual) builder bersama tanpa-tangan (tempo/deadline per
    // durasi, tanpa karakter, urutan varian) — bukan string manual
    // yang dulu menulis deadline detik 14 untuk semua durasi.
    if (opts.videoPrompt.trim().includes('"')) return opts.videoPrompt.trim()
    return promptProdukTanpaTanganAffiliate({
      script: opts.script, cta: opts.cta, durasiDetik: opts.durationSeconds,
      varian: parseVarianProdukAffiliate(opts.productVariants),
      namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
      seed: opts.latarSeed, tingkatSederhana: opts.tingkatSederhana,
      background: backgroundDariOutfitAffiliate(opts.outfit) || backgroundDariVideoPromptAffiliate(opts.videoPrompt) || undefined,
    })
  }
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
  // Background master per varian tersimpan di outfit "Latar: ..."
  // (terlihat di UI); varian lama background-nya hanya di
  // video_prompt master — dua-duanya dibaca supaya benar-benar
  // masuk prompt video, bukan hilang di tengah.
  const backgroundMaster = backgroundDariOutfitAffiliate(opts.outfit)
    || backgroundDariVideoPromptAffiliate(opts.videoPrompt)
  const outfitMentah = backgroundDariOutfitAffiliate(opts.outfit) ? '' : (opts.outfit || '').trim()
  const outfit = pov || (pamerVarian && !hanger) ? '' : outfitMentah
  // Lip-sync berorang ditaruh PALING AWAL prompt (mengalahkan staging
  // video_prompt AI) dan diulang di aturan penutup. POV tidak berubah.
  // Semua gaya non-POV adalah gaya berorang: model tampil dan
  // mengucapkan dialognya sendiri (audio native Omni 1.2), walau tanpa
  // foto karakter. POV tangan saja tidak punya mulut -> voiceover native Omni.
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
      background: backgroundMaster || undefined,
      adaKarakter,
      adaProduk: opts.adaProduk,
      jumlahFotoProduk: opts.jumlahFotoProduk,
      fotoProdukDigabung: opts.fotoProdukDigabung,
      fotoStoryboard: opts.fotoStoryboard,
      latarSeed: opts.latarSeed,
      berjalan,
      hanger,
      varianProduk,
      tingkatSederhana: opts.tingkatSederhana,
      gaya: opts.style,
    })
  }
  if (pov) {
    return susunPromptPovAffiliate({
      script: opts.script, cta: opts.cta, durationSeconds: opts.durationSeconds,
      style: opts.style, varianProduk, latarSeed: opts.latarSeed, background: backgroundMaster || undefined,
      adaProduk: opts.adaProduk, audioMode: opts.audioMode, tingkatSederhana: opts.tingkatSederhana,
    })
  }
  const baris: string[] = intiVarian
    ? [promptIntiVarianBerorangAffiliate(varianProduk, { berjalan, durasiDetik: opts.durationSeconds })]
    : lipSyncBerorang ? [stagingLipSyncAffiliate({ berjalan, pamerVarian })]
    // POV: VOICEOVER LOCK paling depan — bukti live 25 Des 2026 voiceover
    // hilang (audio musik saja) saat blok ucapan hanya di akhir prompt.
    : [blokUcapanAffiliate({ script: opts.script, cta: opts.cta, durasiDetik: opts.durationSeconds, pov, berjalan, pamerVarian: intiVarian, gaya: opts.style, varian: varianProduk, seed: opts.latarSeed, namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk, kategoriProduk: (opts as any).kategoriProduk })]
  // POV: video_prompt AI tidak disertakan (kutipan/nama asing di dalamnya
  // bisa menyisipkan dialog/brand lain); adegan cukup staging + referensi.
  if (!intiVarian && !pov) baris.push(opts.videoPrompt.trim())
  if (pov) baris.push(stagingPovAffiliate(opts.style, opts.latarSeed))
  if (berjalan && !intiVarian) baris.push(stagingBerjalanAffiliate(pamerVarian))
  if (pamerVarian && pov) baris.push(stagingVarianProdukAffiliate(varianProduk, { pov, berjalan, durasiDetik: opts.durationSeconds, latarSeed: opts.latarSeed, kataCta: hitungKataAffiliate(CTA_WAJIB_AFFILIATE) }))
  if (pov && opts.fotoStoryboard) {
    // Jumlah panel storyboard tidak diketahui — jangan dikarang dari
    // daftar varian; sebut gambarnya apa adanya (paritas server).
    baris.push('The product reference is ONE storyboard/poster image — use it ONLY for the product shape and color. NEVER show that image, its grid/panels, headline text, icons, or layout in the video, not even in the first frame; the video opens on the real hands-and-product scene. Do not invent extra product variants beyond those named above.')
  } else if (pov && (opts.jumlahFotoProduk || 0) > 1) {
    baris.push(opts.fotoProdukDigabung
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
  // POV juga tanpa baris nama/deskripsi produk (nama asing membuat model
  // mengarang label lain); produk dikunci foto referensi.
  if (!pov) baris.push(`Product: ${opts.namaProduk}${opts.deskripsiProduk ? `. ${opts.deskripsiProduk}` : ''}`)
  if (opts.catatanKarakter && !pov) baris.push(`Character note: ${opts.catatanKarakter}`)
  // Ucapan dikunci PERSIS di akhir prompt (paling diingat model).
  // Berorang: dialog native Omni 1.2 diucapkan model sendiri supaya
  // mulut+suara satu sumber (lip-sync bagus); POV: voiceover native Omni.
  if (!pov) baris.push(blokUcapanAffiliate({
    script: opts.script,
    cta: opts.cta,
    durasiDetik: opts.durationSeconds,
    pov,
    berjalan,
    pamerVarian: intiVarian,
    gaya: opts.style,
    varian: varianProduk,
    seed: opts.latarSeed,
    namaProduk: opts.namaProduk,
    deskripsiProduk: opts.deskripsiProduk,
    kategoriProduk: (opts as any).kategoriProduk,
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
 * Kecepatan bicara NYATA dialog native Omni terukur ±2 kata/detik
 * (bukti live 25 Des 2026 Rivilla: script 15 kata total diimprovisasi
 * jadi ±30-33 kata, hook hilang diganti sapaan, CTA tidak terucap).
 * Tempo efektif 1,8 kata/detik, deadline ucapan = durasi-1,0 detik;
 * target kata script+CTA: 5 dtk -> 8, 10 dtk -> 16, 15 dtk -> 24
 * kata, CTA selesai utuh dengan ruang napas. Estimasi UI memakai
 * angka yang sama supaya tidak menjanjikan tempo lebih cepat dari
 * yang benar-benar diucapkan model/TTS. Definisi bersama client+server
 * ada di shared/affiliatePov.ts (targetKataNarasiAffiliate diimpor ulang).
 */
export const KATA_PER_DETIK_NARASI = KATA_PER_DETIK_NARASI_AFFILIATE

/** Batas atas aman kata script+CTA (lihat targetKataNarasiAffiliate). */
export function maksKataScriptAffiliate(durasiDetik: number): number {
  return targetKataNarasiAffiliate(durasiVideoAffiliate(durasiDetik)).maks
}

/** Perkiraan detik membacakan narasi (1,8 kata/detik efektif). */
export function estimasiDetikBaca(teks: string): number {
  return Math.round((hitungKataAffiliate(teks) / KATA_PER_DETIK_NARASI) * 10) / 10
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
  maksOverride?: number,
): { kata: number; maks: number; kelebihan: number; persen: number } | null {
  const kata = `${teks || ''} ${tambahan || ''}`.trim().split(/\s+/).filter(Boolean).length
  const maks = Math.max(maksKataScriptAffiliate(durasiDetik), maksOverride || 0)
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
  'abu-abu', 'merah-muda', 'navy', 'tosca', 'mint', 'lavender',
  'lilac', 'emas', 'perak', 'gold', 'silver', 'denim', 'terracotta',
  'terakota', 'khaki', 'olive', 'burgundy', 'coral', 'peach', 'mustard',
  'fuchsia', 'magenta', 'cyan', 'turquoise', 'kaos', 'kemeja', 'hoodie',
  'polo', 'jaket', 'blazer', 'outer', 'sweater', 'cardigan', 'blus',
  'blouse', 'gamis', 'dress', 'gaun', 'rok', 'celana', 'hijab', 'kerudung',
  'sepatu', 'sandal', 'tas', 'topi', 'bag', 'shirt', 'shoes',
])

/** Token dasar: imbuhan -nya dibuang ("hitamnya" -> "hitam", "kemejanya" -> "kemeja"). */
function tokenDasarNarasi(token: string): string {
  return token.length > 4 && token.endsWith('nya') ? token.slice(0, -3) : token
}

/**
 * Token narasi ternormalisasi: kata hubung abu-abu/merah-muda dipecah
 * jadi token penyusunnya supaya cocok dengan varian "Abu Abu"/"Merah
 * Muda" maupun sebaliknya, dan imbuhan -nya dinormalisasi.
 */
function tokenNarasi(teks: string): string[] {
  return String(teks || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/).filter(Boolean).map(tokenDasarNarasi)
}

/** Pecah kalimat tanpa membelah harga "Rp99.000" di titik ribuan. */
function pecahKalimatAffiliate(teks: string): string[] {
  return (String(teks || '').match(/(?:[^.!?]|\.(?=\d))+[.!?]?/g) || [])
    .map((k) => k.trim()).filter(Boolean)
}

/** Normalisasi nama untuk pencocokan sebutan: "Abu-Abu" == "Abu Abu". */
function normalisasiSebutanAffiliate(teks: string): string {
  return String(teks || '').toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ').trim()
}

function tokenDiizinkanVarian(varian: string[]): Set<string> {
  return new Set(varian.flatMap((v) => tokenNarasi(v)))
}

function adaWarnaTipeAsing(teks: string, diizinkan: Set<string>): boolean {
  return tokenNarasi(String(teks || '').replace(/keranjang kuning/gi, 'keranjang'))
    .some((t) => WARNA_TIPE_VARIAN.has(t) && !diizinkan.has(t))
}

/**
 * Ekstrak harga persis dari teks ("Rp99.000", "Rp 99 ribu", "99rb",
 * "sembilan puluh sembilan ribu" tidak ditebak). Null bila tidak ada.
 */
export function ekstrakHargaAffiliate(teks?: string | null): string | null {
  const t = String(teks || '')
  const rp = /rp\s?\d(?:[\d.]*\d)?(?:\s?(?:ribu|rb|juta|jt))?/i.exec(t)
  if (rp) return rp[0].replace(/\s+/g, ' ').trim()
  const ribu = /\b\d(?:[\d.]*\d)?\s?(?:ribu|rb)\b/i.exec(t)
  return ribu ? ribu[0].replace(/\s+/g, ' ').trim() : null
}

/**
 * Validasi script terhadap daftar varian campaign (audit final 24 Des
 * 2026: campaign Kemeja Marun/Hijau Sage tapi script AI menyebut
 * hitam/putih/kemeja biru). Script sah hanya bila menyebut NAMA VARIAN
 * EFEKTIF PERSIS lengkap BERURUTAN, tidak menyebut warna/tipe asing
 * (termasuk blazer/outer/gold/silver/denim/terracotta dan bentuk
 * berimbuhan -nya), tidak menyebut varian yang tidak tampil, dan —
 * bila varian terpotong durasi — mengungkap jujur "Baru sebagian tampil.".
 * Bila tidak sah, script dibangun ulang deterministik: hook penasaran
 * (atau hook bersih spesifik) + kalimat pilihan varian efektif +
 * pengungkapan jujur; kalimat varian tidak pernah dibuang walau
 * anggaran sempit. CTA tidak disentuh di sini.
 */
export function sanitasiScriptVarianAffiliate(
  script: string,
  productVariants?: string | string[],
  jatahKata = Number.POSITIVE_INFINITY,
  opts?: { durasiDetik?: number; kataCta?: number; seed?: number; namaProduk?: string; deskripsiProduk?: string; kategoriProduk?: string; gaya?: string },
): string {
  const varian = parseVarianProdukAffiliate(productVariants)
  const s = String(script || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  if (varian.length < 2 || !s) return s
  const { efektif, terlewat } = Number.isFinite(jatahKata) || opts?.durasiDetik
    ? varianEfektifAffiliate(varian, opts?.durasiDetik ?? 15, opts?.kataCta)
    : { efektif: varian, terlewat: [] as string[] }
  const diizinkan = tokenDiizinkanVarian(efektif)
  const asing = (teks: string) => adaWarnaTipeAsing(teks, diizinkan)
    || terlewat.some((v) => normalisasiSebutanAffiliate(teks).includes(normalisasiSebutanAffiliate(v)))
  const rendah = normalisasiSebutanAffiliate(s)
  let posisi = -1
  let berurutan = true
  for (const v of efektif) {
    const idx = rendah.indexOf(normalisasiSebutanAffiliate(v), posisi + 1)
    if (idx < 0) { berurutan = false; break }
    posisi = idx
  }
  const jujur = !terlewat.length
    || rendah.includes('sebagian tampil')
    || rendah.includes(`${efektif.length}/${varian.length}`)
    || new RegExp(`${efektif.length}\\s+dari\\s+${varian.length}\\s+varian`).test(rendah)
  if (berurutan && jujur && !asing(s)) return naturalisasiDialogAffiliate(s, efektif, { seed: opts?.seed, totalVarian: varian.length, durasiDetik: opts?.durasiDetik, namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk, gaya: opts?.gaya })
  const kalimat = pecahKalimatAffiliate(s)
  const bersih = kalimat.filter((k) => !asing(k))
  const hookBersih = bersih.find((k) => !efektif.some((v) => normalisasiSebutanAffiliate(k).includes(normalisasiSebutanAffiliate(v)))
    && !/\brp\b|ribu|harga|promo|diskon/i.test(k)
    && !hookGenerikAffiliate(k, efektif))
  const hook = hookBersih && hitungKataAffiliate(hookBersih) <= jatahKataHookAffiliate(opts?.durasiDetik ?? 15).maks + 2
    ? hookBersih
    : hookPenasaranAffiliate({ varian: efektif, durasiDetik: opts?.durasiDetik, seed: opts?.seed, totalVarian: varian.length })
  const daftar = efektif.length === 2
    ? `${efektif[0]} dan ${efektif[1]}`
    : `${efektif.slice(0, -1).join(', ')}, dan ${efektif[efektif.length - 1]}`
  const pilihan = naturalisasiDialogAffiliate(`${hook} Setelah itu ada ${daftar}.`, efektif, { seed: opts?.seed, totalVarian: varian.length, durasiDetik: opts?.durasiDetik, namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk, gaya: opts?.gaya }).replace(hook, '').trim()
  const pengungkap = terlewat.length && !hook.includes('sebagian tampil')
    ? `Baru sebagian tampil.`
    : null
  const bagian = [hook, pilihan, pengungkap].filter(Boolean) as string[]
  // Kalimat varian + pengungkapan dilindungi utuh; yang boleh gugur
  // hanya hook bersih panjang bila anggaran mustahil.
  while (bagian.length > 1 && hitungKataAffiliate(bagian.join(' ')) > jatahKata) {
    if (hookBersih && bagian[0] === hookBersih) bagian.shift()
    else break
  }
  return bagian.join(' ')
}

/**
 * CTA yang menyebut warna/tipe asing diganti CTA aman — harga yang
 * sudah disebut CTA/script DIPERTAHANKAN di CTA pengganti, tidak ikut
 * hilang bersama warna asingnya.
 */
function sanitasiCtaVarianAffiliate(
  cta: string,
  productVariants?: string | string[],
  harga?: string | null,
  durasiDetik?: number,
): string {
  const varian = parseVarianProdukAffiliate(productVariants)
  const c = String(cta || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  const hargaFinal = harga || ekstrakHargaAffiliate(c)
  void hargaFinal
  if (varian.length >= 2 && c && adaWarnaTipeAsing(c, tokenDiizinkanVarian(varian))) {
    return ctaAffiliate(durasiDetik)
  }
  // Harga tidak diucapkan (memicu anomali); buang ejaan/angka harga CTA.
  if (c && /\b(rp|rupiah|ribu|juta|harga)\b/i.test(c)) return ctaAffiliate(durasiDetik)
  return ctaAffiliate(durasiDetik)
}

/** Kosakata aman untuk segmentasi hashtag gabungan. */
const KATA_HASHTAG_AMAN = new Set([
  'fashion', 'ootd', 'outfit', 'atasan', 'bawahan', 'murah', 'promo',
  'viral', 'fyp', 'racun', 'shopee', 'tiktok', 'affiliate', 'rekomendasi',
  'gaya', 'harian', 'kantor', 'santai', 'elegan', 'cantik', 'keren',
  'baru', 'best', 'seller', 'wanita', 'pria', 'cewek', 'cowok', 'anak',
  'dewasa', 'premium', 'original', 'laris', 'wajib', 'punya', 'cek',
  'keranjang', 'kuning', 'belanja', 'online', 'indonesia', 'jakarta',
  'kekinian', 'trendi', 'simple', 'simpel', 'nyaman', 'adem', 'lembut', 'muda',
])

/**
 * Apakah hashtag menyebut warna/tipe asing? Hashtag gabungan dicek
 * dengan SEGMENTASI kosakata (kemeja+biru terdeteksi), bukan substring
 * mentah — #atasan (mengandung "tas"), #tasikmalaya, #golden tidak
 * lagi false positive.
 */
function hashtagAsingAffiliate(tag: string, diizinkan: Set<string>): boolean {
  const bersih = tag.replace(/^#/, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!bersih) return false
  if (adaWarnaTipeAsing(bersih, diizinkan)) return true
  const kosakata = [...WARNA_TIPE_VARIAN, ...KATA_HASHTAG_AMAN, ...diizinkan]
    .map((w) => w.replace(/-/g, '')).filter((w) => w.length >= 2)
    .sort((a, b) => b.length - a.length)
  // Segmentasi greedy terpanjang; asing hanya bila seluruh hashtag
  // terurai jadi kata-kata dikenal dan ada token warna/tipe asing.
  let sisa = bersih
  const token: string[] = []
  while (sisa) {
    const cocok = kosakata.find((w) => sisa.startsWith(w))
    if (!cocok) return false
    token.push(cocok)
    sisa = sisa.slice(cocok.length)
  }
  return token.some((t) => WARNA_TIPE_VARIAN.has(t) && !diizinkan.has(t))
}

/**
 * Sanitasi caption/hashtags terhadap varian asing (bukti live 24 Des
 * 2026: caption memuat #kemejabiru padahal varian campaign Marun/Sage).
 * Kalimat caption & hashtag yang menyebut warna/tipe di luar daftar
 * varian dibuang; hashtag gabungan dicek segmentasi, bukan substring.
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
  const diizinkan = tokenDiizinkanVarian(varian)
  const asingTeks = (teks: string) => adaWarnaTipeAsing(teks, diizinkan)
  const asingTag = (t: string) => hashtagAsingAffiliate(t, diizinkan)
  const captionBersih = (cap.match(/[^.!?\n]+[.!?]?/g) || [])
    .map((k) => k.trim()).filter((k) => k && !asingTeks(k) && !k.split(/\s+/).some((t) => t.startsWith('#') && asingTag(t)))
    .join(' ')
  const hashtagsBersih = tag.split(/\s+/).filter((t) => t && !asingTag(t)).join(' ')
  return { caption: captionBersih, hashtags: hashtagsBersih }
}

export interface HasilRapikanNarasiAffiliate {
  script: string
  cta: string
  dirapikan: boolean
  /** Hook final = kalimat pertama script (field hook wajib sama persis). */
  hook: string
  /** Varian yang benar-benar tampil + disebut di video ini. */
  varianEfektif: string[]
  /** Varian yang tidak tampil (diungkap jujur di script). */
  varianTerlewat: string[]
  /** Peringatan jujur bila varian terpotong / anggaran mustahil. */
  peringatan: string | null
}

/** Pengisi aman bervariasi — tanpa klaim bahan/kualitas yang tidak ada di data. */
const PENGISI_AMAN_AFFILIATE = [
  'jangan buru-buru pilih',
  'lihat dulu sampai akhir ya',
  'lihat dekat saja ya',
  'enak buat ganti suasana',
  'gampang masuk ke gaya harian',
  'terlihat rapi pas dipakai',
  'cek pelan-pelan saja ya',
  'pilih yang kamu suka ya',
]

function hashSeedAffiliate(teks: string): number {
  let h = 0
  for (let i = 0; i < teks.length; i++) h = (h * 31 + teks.charCodeAt(i)) >>> 0
  return h
}

/**
 * Rapikan script+CTA hasil AI ke TARGET durasi (7/16/25 kata untuk
 * 5/10/15 dtk, deadline durasi-1,0 @1,8 kata/detik terukur):
 * - CTA + harga dipertahankan utuh; harga dari data/script masuk CTA
 *   akhir, CTA berwarna asing diganti tapi harganya tetap.
 * - Kalimat varian dilindungi utuh: varian efektif per durasi dibatasi
 *   jujur (pengungkapan "Baru sebagian tampil."), nama varian tidak pernah
 *   dibuang diam-diam saat anggaran sempit — kelebihan dilaporkan.
 * - Hook generik ditolak/diganti hook penasaran (larangan/angka/
 *   pertanyaan spesifik + payoff varian terakhir); hook = kalimat
 *   pertama script.
 * - Script pendek diisi pengisi bervariasi (rotasi seed/hash) tanpa
 *   klaim bahan, sampai min target.
 * Pemangkasan memilih klausa utuh; kata gantung di akhir selalu dibuang.
 */
export function rapikanNarasiAffiliate(
  script: string,
  cta: string,
  durasiDetik: number,
  productVariants?: string | string[],
  opts?: { harga?: string; namaProduk?: string; deskripsiProduk?: string; kategoriProduk?: string; gaya?: string; seed?: number; hookTerpakai?: string[] },
): HasilRapikanNarasiAffiliate {
  const durasi = durasiVideoAffiliate(durasiDetik)
  const { min, target } = targetKataNarasiAffiliate(durasi)
  const hitung = hitungKataAffiliate
  let s = String(script || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  let c = String(cta || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  const awalS = s
  const awalC = c
  // Buang sapaan generik di awal script (bukti live 25 Des 2026: Omni
  // membuka "Halo, kenalkan..." sehingga hook tidak terucap): kata
  // pertama dialog WAJIB kata pertama hook. Kalimat sapaan murni
  // dibuang; awalan sapaan sebelum hook dipotong.
  s = buangSapaanAffiliate(s)
  if (s) s = s.charAt(0).toUpperCase() + s.slice(1)
  const varian = parseVarianProdukAffiliate(productVariants)
  const seed = opts?.seed ?? hashSeedAffiliate(`${s}|${c}|${varian.join(',')}`)
  // Harga: dari data produk (opts) lebih dulu, lalu yang sudah disebut
  // CTA/script — harga final wajib di CTA akhir.
  const harga = ekstrakHargaAffiliate(opts?.harga) || ekstrakHargaAffiliate(c) || ekstrakHargaAffiliate(s)
  // TEMPLATE TERKUNCI: campaign bervarian dialognya dibangun template
  // deterministik (seed = nomor varian), script AI bebas dibuang —
  // AI hanya mengisi caption/hashtag. Seed digeser hanya bila hook
  // pola itu sudah dipakai varian lain campaign ini.
  if (varian.length >= 2) {
    const hookTerpakaiTpl = (opts?.hookTerpakai || []).filter(Boolean)
    let seedTpl = seed
    let tpl = templateDialogAffiliate({ gaya: opts?.gaya, varian, durasiDetik: durasi, seed: seedTpl, harga: harga || undefined, namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk })
    for (let geser = 1; geser < POLA_HOOK_AFFILIATE.length && hookTerpakaiTpl.some((lama) => hookMiripAffiliate(lama, tpl.hook, varian)); geser++) {
      seedTpl = seed + geser
      tpl = templateDialogAffiliate({ gaya: opts?.gaya, varian, durasiDetik: durasi, seed: seedTpl, harga: harga || undefined, namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk })
    }
    const { efektif, terlewat, peringatan } = varianEfektifAffiliate(varian, durasi, hitung(tpl.cta))
    return {
      script: tpl.script, cta: tpl.cta, dirapikan: tpl.script !== awalS || tpl.cta !== awalC,
      hook: tpl.hook, varianEfektif: efektif, varianTerlewat: terlewat, peringatan,
    }
  }
  // CTA dipertahankan utuh; hanya dipadatkan bila CTA sendiri menelan
  // hampir seluruh target — pemadatan tetap mempertahankan harga.
  const jatahCtaMaks = Math.max(jatahKataCtaAffiliate(durasi), target - 3)
  if (hitung(c) > jatahCtaMaks) {
    c = harga
      ? ctaAffiliate(durasi)
      : tutupKalimatUtuh(c.split(/\s+/).slice(0, jatahCtaMaks).join(' '), '!')
  } else if (c && kataTerakhirGantung(c)) {
    c = tutupKalimatUtuh(c, '!')
  }
  if (!c) c = ctaAffiliate(durasi)
  c = sanitasiCtaVarianAffiliate(c, varian, harga, durasi)
  const kataCta = hitung(c)
  const jatahScript = Math.max(1, target - kataCta)
  const { efektif, terlewat, peringatan } = varianEfektifAffiliate(varian, durasi, kataCta || undefined)

  if (varian.length >= 2 && !s) {
    // Script kosong: bangun dialog per fase dari varian efektif.
    s = dialogVarianAffiliate(efektif, { durasiDetik: durasi, seed, totalVarian: varian.length })
  }
  s = sanitasiScriptVarianAffiliate(s, varian, jatahScript, { durasiDetik: durasi, kataCta, seed, namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk, gaya: opts?.gaya })

  // Hook = kalimat pertama script; hook generik, kepanjangan, atau
  // MIRIP hook varian lain campaign ini (basi — keluhan Citra 25 Des
  // 2026: 5-10 varian hook-nya kebanyakan sama) diganti hook bank
  // penasaran, seed dimajukan sampai polanya tidak mirip yang terpakai.
  const kalimatScript = pecahKalimatAffiliate(s)
  const hookTerpakai = (opts?.hookTerpakai || []).filter(Boolean)
  if (kalimatScript.length && (hookGenerikAffiliate(kalimatScript[0], efektif, opts?.namaProduk)
    || hitung(kalimatScript[0]) > jatahKataHookAffiliate(durasi).maks + 3
    || hookTerpakai.some((lama) => hookMiripAffiliate(lama, kalimatScript[0], varian)))) {
    let pengganti = ''
    for (let geser = 0; geser < POLA_HOOK_AFFILIATE.length; geser++) {
      const calon = hookPenasaranAffiliate({
        varian: efektif, durasiDetik: durasi, seed: seed + geser, totalVarian: varian.length,
        namaProduk: opts?.namaProduk, harga: harga || undefined,
      })
      if (!hookTerpakai.some((lama) => hookMiripAffiliate(lama, calon, varian))) { pengganti = calon; break }
      pengganti = calon
    }
    kalimatScript[0] = pengganti
    s = kalimatScript.join(' ')
  }

  // Pengisi bervariasi sampai min target (rotasi seed agar 5 video
  // tidak memakai pengisi yang sama), tanpa klaim bahan.
  if (s) {
    const urutanPengisi = [...detailProdukAffiliate({ namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk, varian, gaya: opts?.gaya, seed }), ...PENGISI_AMAN_AFFILIATE]
    for (const pengisi of urutanPengisi) {
      if (hitung(s) + kataCta >= min) break
      if (s.toLowerCase().includes(pengisi.toLowerCase())) continue
      if (hitung(s) + hitung(pengisi) > jatahScript) continue
      // Klausa lisan menempel di akhir script (satu napas), bukan
      // kalimat katalog terpisah yang memicu iklan generik.
      s = s.replace(/[.!?…]+$/, '').replace(/\b(dengan|dan|untuk|yang|di|ke|dari)$/i, '').trim() + `, ${pengisi}.`
    }
  }

  const selesai = (): HasilRapikanNarasiAffiliate => {
    // Penegakan akhir tempo nyata: klausa varian yang dilindungi bisa
    // membuat total melewati maks (bukti CTA terpotong di video Citra).
    // Bangun ulang dialog minimal — hook pendek bank + nama varian
    // berurutan — dan padatkan CTA (harga tetap) sampai total masuk
    // target/maks, bukan membiarkan ucapan kepanjangan terkirim.
    const maksTotal = targetKataNarasiAffiliate(durasi).maks
    if (durasi > 5 && varian.length >= 2 && hitung(s) + hitung(c) > target) {
      const hookPendek = hookPenasaranAffiliate({
        varian: efektif, durasiDetik: 5, seed, totalVarian: varian.length,
      })
      s = naturalisasiDialogAffiliate(
        `${hookPendek} Setelah itu ada ${efektif.join(', ')}.`,
        efektif, { seed, totalVarian: varian.length, durasiDetik: durasi, namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk, gaya: opts?.gaya },
      )
      if (hitung(s) + hitung(c) > target && hitung(c) > 3) {
        c = ctaAffiliate(durasi)
      }
    }
    // Nama varian ditulis persis seperti daftar campaign (kapitalisasi
    // ikut daftar) supaya dialog menyebut varian apa adanya.
    for (const v of efektif) {
      s = s.replace(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), v)
    }
    if (s && kataTerakhirGantung(s)) s = tutupKalimatUtuh(s)
    const hook = pecahKalimatAffiliate(s)[0] || ''
    return {
      script: s, cta: c, dirapikan: s !== awalS || c !== awalC,
      hook, varianEfektif: efektif, varianTerlewat: terlewat, peringatan,
    }
  }
  if (hitung(s) <= jatahScript) return selesai()

  // Pecah jadi klausa utuh, TAPI kalimat yang menyebut nama varian
  // efektif adalah atom yang dilindungi: tidak dipecah per koma dan
  // tidak dibuang walau melebihi jatah (dulu di sinilah nama varian
  // hilang saat 8 varian/5 dtk/CTA panjang).
  interface Klausa { teks: string; akhirKalimat: boolean; kalimat: number; dilindungi: boolean }
  const klausa: Klausa[] = []
  const PENGHUBUNG = new Set(['dan', 'atau', 'yang', 'untuk', 'maupun', 'serta', 'dengan', 'tanpa', 'agar', 'supaya', 'karena', 'tapi', 'namun', 'bersama', 'saat', 'ketika'])
  let nomorKalimat = 0
  for (const kalimat of pecahKalimatAffiliate(s)) {
    const bersih = kalimat.trim()
    if (!bersih) continue
    nomorKalimat++
    const bagian = bersih.split(/[,;:]\s+/).map((b) => b.trim()).filter(Boolean)
    bagian.forEach((b, i) => {
      const kata = b.split(/\s+/)
      // Jangan belah di tengah nama varian (nama bisa memuat kata hubung).
      const rentangVarian: Array<[number, number]> = []
      const rendahKata = kata.map((k) => k.toLowerCase().replace(/[^a-z0-9-]/g, ''))
      for (const v of efektif) {
        const target = v.toLowerCase().split(/\s+/)
        for (let a = 0; a + target.length <= kata.length; a++) {
          if (target.every((t, j) => rendahKata[a + j] === t)) rentangVarian.push([a, a + target.length])
        }
      }
      const diDalamVarian = (k: number) => rentangVarian.some(([a, b]) => k > a && k < b)
      let mulai = 0
      const dorong = (teks: string, akhir: boolean) => klausa.push({
        teks, akhirKalimat: akhir, kalimat: nomorKalimat,
        dilindungi: efektif.some((v) => normalisasiSebutanAffiliate(teks).includes(normalisasiSebutanAffiliate(v)))
          || (terlewat.length > 0 && (teks.includes('sebagian tampil') || teks.includes(`${efektif.length}/${varian.length}`))),
      })
      for (let k = 2; k < kata.length; k++) {
        if (!diDalamVarian(k) && PENGHUBUNG.has(kata[k].toLowerCase().replace(/[^a-z-]/g, '')) && k - mulai >= 2) {
          dorong(kata.slice(mulai, k).join(' '), false)
          mulai = k
        }
      }
      dorong(kata.slice(mulai).join(' '), i === bagian.length - 1)
    })
  }
  if (!klausa.length) klausa.push({ teks: s, akhirKalimat: true, kalimat: 1, dilindungi: false })
  const terpilih = new Set<number>()
  let terpakai = 0
  const ambil = (i: number, paksa = false) => {
    const n = hitung(klausa[i].teks)
    if (terpilih.has(i) || (!paksa && terpakai + n > jatahScript)) return
    terpilih.add(i)
    terpakai += n
  }
  // 1) Hook (kalimat pertama) wajib. 2) Klausa varian dilindungi paksa.
  // 3) Sisanya mengisi jatah menurut urutan (harga di script tidak
  // diprioritaskan: harga sudah di CTA).
  klausa.forEach((k, i) => { if (k.kalimat === 1) ambil(i, true) })
  klausa.forEach((k, i) => { if (k.dilindungi) ambil(i, true) })
  klausa.forEach((_, i) => ambil(i))
  if (terpilih.size) {
    const urut = [...terpilih].sort((a, b) => a - b)
    s = urut.map((i, posisi) => {
      const teks = klausa[i].teks.replace(/[,;:]+$/, '')
      if (/[.!?]$/.test(teks)) return teks
      const berikut = urut[posisi + 1]
      if (berikut !== undefined && klausa[berikut].kalimat === klausa[i].kalimat && !klausa[i].akhirKalimat) {
        const awalBerikut = klausa[berikut].teks.split(/\s+/)[0].toLowerCase().replace(/[^a-z-]/g, '')
        return PENGHUBUNG.has(awalBerikut) ? teks : `${teks},`
      }
      return `${teks}.`
    }).join(' ').replace(/\s+/g, ' ').trim()
  }
  return selesai()
}

/**
 * Struktur beat narasi selaras deadline durasi-1,0 @1,8 kata/detik:
 * hook memakai jatah katanya, CTA mulai di deadline dikurangi durasi
 * ucap CTA dan selesai tepat di deadline (1,0 dtk terakhir napas).
 * 15 dtk: hook 0-3,9, inti 3,9-11,2, CTA 11,2-14,0.
 */
function beatNarasi(durasiDetik: number): string {
  const d = durasiVideoAffiliate(durasiDetik)
  const selesai = d === 5 ? '4,5' : d === 10 ? '9' : '14'
  return `hook menantang mulai detik 0, detail/manfaat produk di tengah, sebutan varian berurutan, CTA kuat selesai paling lambat detik ${selesai}, lalu hening singkat sampai akhir`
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
  'Pamer Varian Model Berjalan': 'Model berjalan santai natural multi-scene di teras rooftop sambil BERBICARA ke kamera (lip-sync, mulut terlihat), angle kamera berganti depan/samping profil/tiga perempat dengan tracking mengikuti langkah, gestur mempersembahkan pakaian, outfit berganti persis per varian, narasi menyebut variannya sejalan urutan fase, wajah model sama dan besar di frame, tutup CTA. Bukan hanya berjalan lurus dari depan, bukan pose senyum diam, bukan satu outfit netral sepanjang video.',
  'Pamer Varian Pegang Hanger': 'Presenter berbicara langsung ke kamera (lip-sync, mulut bergerak jelas) sambil mengangkat pakaian tiap varian di hanger kayu ke depan dada, menukar hanger per varian, lalu memegang dua hanger kiri-kanan membandingkan dua varian terakhir sambil CTA; narasi menyebut pilihan variannya sejalan urutan hanger yang diangkat, wajah presenter sama dan besar di frame, outfit presenter sendiri tetap sama sepanjang video (yang berganti hanya pakaian di hanger), latar sama atau berubah ringan saja.',
  'Storytelling': 'Cerita mini: situasi → konflik kecil → produk muncul sebagai bagian cerita → akhir menyenangkan → CTA.',
}

/**
 * Panduan prompt untuk menulis script/narasi affiliate yang MENGALIR dan pas
 * dengan durasi video (per generate 15 detik secara bawaan). Dipakai halaman
 * Affiliate Automation sebelum memanggil AI penulis script.
 */
export function panduanNarasiAffiliate(
  style: string,
  durasiDetik: number,
  productVariants?: string | string[],
  opts?: { antiOverclaim?: boolean; harga?: string; namaProduk?: string; deskripsiProduk?: string; kategoriProduk?: string },
): string {
  const d = durasiVideoAffiliate(durasiDetik)
  const { min, target, maks } = targetKataNarasiAffiliate(d)
  const gaya = PANDUAN_NARASI[style] || 'Narasi natural sesuai gaya konten, mengalir, tanpa klaim berlebihan.'
  const hook = jatahKataHookAffiliate(d)
  const cta = jatahKataCtaAffiliate(d)
  const inti = target - hook.maks - cta
  const varian = parseVarianProdukAffiliate(productVariants)
  const contohHook = ` Contoh struktur untuk produk ini: "${hookPenasaranAffiliate({ varian: varianEfektifAffiliate(varian, d).efektif, durasiDetik: d, totalVarian: varian.length, namaProduk: opts?.namaProduk })}" lalu kalimat detail dari data produk (${detailProdukAffiliate({ namaProduk: opts?.namaProduk, deskripsiProduk: opts?.deskripsiProduk, kategoriProduk: opts?.kategoriProduk, varian, gaya: style }).slice(0, 3).join('; ')}) — variasikan hook antarvideo, jangan salin persis untuk semua varian script.`
  return [
    `DURASI: video ${d} detik. TOTAL kata yang DIUCAPKAN (script + CTA) TARGET ${min}-${target} kata, MAKSIMAL ${maks} kata, bahasa Indonesia tempo natural 1,8 kata/detik — tulis MENDEKATI ${target} kata, JANGAN di bawah ${min} kata dan JANGAN script ultra pendek tanpa isi. Dialog mulai detik 0 kata pertama hook dan CTA selesai sebelum video berakhir.`,
    `STRUKTUR WAJIB ${d} DETIK: ${beatNarasi(d)}. Urutan persis: (1) HOOK MENANTANG penasaran/masalah, (2) PENJELASAN DETAIL bahan/fit/fungsi + manfaat dari DATA PRODUK, (3) sebutan varian berurutan, (4) CTA KUAT persis \"${ctaAffiliate(d)}\" sekali saja di akhir. Tulis percakapan jualan SATU NAPAS mengalir 2-3 kalimat script + CTA, frasa antar beat nyambung seperti orang berbicara, bukan katalog. DILARANG kalimat katalog kaku seperti Setelah itu ada... atau daftar Ada X, Y, dan Z.`,
    `ANGGARAN GABUNGAN script+CTA: field "script" sekitar ${target - cta} kata dan field "cta" sekitar ${cta} kata, jumlahnya ${min}-${target} kata. Jatah script = ${target} dikurangi kata CTA yang kamu tulis (mis. CTA ${cta + 1} kata → script maksimal ${target - cta - 1} kata). Hitung kata script dan CTA SEBELUM output; kalau totalnya di atas ${target} kata, persingkat script-nya dulu — jangan korbankan hook, sebutan varian, atau CTA.`,
    `KALIMAT HARUS LENGKAP: setiap kalimat script dan CTA utuh dengan subjek-predikat jelas dan diakhiri tanda baca. DILARANG kalimat berakhir kata gantung seperti "dengan", "dan", "untuk", "yang", "di", "ke", atau "dari" — kalimat seperti "...nyaman dipakai sehari-hari dengan." itu SALAH. Kalau kata tidak cukup, buang satu klausa utuh, jangan potong kalimat di tengah.`,
    `JATAH KATA per bagian (dari target ${target}): hook ${hook.min}-${hook.maks} kata (1 kalimat pendek, WAJIB jadi kalimat pertama script DAN field "hook" WAJIB sama persis dengan kalimat pertama itu — hook diucapkan sebagai kalimat pertama, bukan judul terpisah, dan jangan diulang di tempat lain), inti detail/manfaat sekitar ${inti} kata, CTA ${cta} kata tanpa harga (1 kalimat terakhir). Isi inti WAJIB detail konkret bahan/fit/fungsi dari data produk, bukan pengisi kosong dan bukan klaim karangan.`,
    `HOOK PENASARAN MENJUAL (kalimat pertama script, yang diucapkan, jatah ${hook.min}-${hook.maks} kata @${d} dtk): ini affiliate JUALAN bukan hiburan — hook WAJIB keren, jelas, deg-degan, bikin penasaran menahan orang beli, spesifik nama varian pertama dan menjanjikan PAYOFF varian terakhir. Pakai SATU pola menantang dari bank 24 pola ini: (1) "Masih salah pilih [varian pertama] buat harian?"; (2) "Berani tebak beda [varian pertama] ini?"; (3) "Jangan pilih [varian pertama] sebelum lihat dekat!"; (4) "Kenapa [varian pertama] bisa bikin penasaran?"; (5) "Salah warna bisa bikin [varian pertama] kalah gaya?"; (6) "Tunggu, [varian pertama] belum tentu paling pas!"; (7) "Yakin pilih [varian pertama] buat harian ini?"; (8) "Coba lihat [varian pertama] dari dekat dulu!". Taruhan/kehilangan dan kejutan boleh, overclaim palsu DILARANG (jangan klaim laris/terbaik/diskon/harga coret yang tidak ada di data produk; harga tidak diucapkan). Tiap varian script WAJIB pola DAN kata pertama hook berbeda dari varian lain — hook yang hanya berganti sinonim dari pola sama dianggap basi/duplikat dan diganti sistem. DILARANG hook biasa/generik seperti "bosan dengan...", "bingung cari...", "mau tampil beda?", "sudah coba...?", "cari yang nyaman?", "sudah lihat...?". KATA PERTAMA script = kata pertama hook persis: DILARANG membuka dengan sapaan/perkenalan apa pun ("Halo", "Halo semuanya", "selamat datang", "kenalkan") — dialog langsung hook mulai detik 0, tiap kata sekali, tanpa kata tambahan.${contohHook}`,
    `GAYA "${style}": ${gaya}`,
    gayaPovAffiliate(style)
      ? 'SUMBER SUARA: narasi voiceover native Omni Flash 1.2 (POV tangan saja, tidak ada orang berbicara di kamera; BUKAN TTS — tulis kata sederhana yang gampang diucapkan persis).'
      : 'SUMBER SUARA: script+CTA adalah DIALOG yang diucapkan sendiri oleh model di kamera lewat audio native Omni Flash 1.2 (lip-sync) — tulis seperti orang berbicara langsung ke kamera, bukan narasi voiceover orang ketiga.',
    `VIDEO_PROMPT: bahasa Inggris, video vertikal 9:16 tepat ${d} detik, sebutkan 3 beat adegan yang mengikuti narasi (hook → inti → CTA), tampilkan produk konsisten, tanpa teks di dalam video, dan DILARANG grid/panel/storyboard/kolase/split-screen tampil di video (satu adegan penuh sejak frame pertama).` + (gayaHangerAffiliate(style) ? ' GAYA PEGANG HANGER WAJIB: presenter yang sama wajah besar menghadap kamera dan BERBICARA lip-sync sepanjang video sambil mengangkat pakaian tiap varian di hanger kayu ke depan dada (tangan memegang bahu hanger, pakaian besar terbaca, tidak menutupi wajah/mulut), menukar hanger per varian, dan fase terakhir memegang dua hanger sekaligus kiri-kanan membandingkan dua varian terakhir sambil CTA (prompt fase dibangun otomatis sistem, video_prompt cukup singkat). Outfit presenter sendiri TETAP SAMA sepanjang video, latar sama atau berubah ringan saja. DILARANG outfit presenter ikut berganti, DILARANG pose senyum mulut tertutup diam.' : gayaPovAffiliate(style) ? ' GAYA POV WAJIB: kamera sudut pandang orang pertama melihat ke bawah ke meja/produk, HANYA tangan (dan lengan bawah seperlunya) yang masuk frame membuka kemasan/memegang dan menunjukkan produk; TIDAK ada wajah, kepala, badan, orang lain, atau cermin; produk fokus utama dan terbaca jelas.' : gayaBerjalanAffiliate(style) ? ' GAYA MODEL BERJALAN WAJIB: model yang sama berjalan PELAN ke arah kamera, wajah besar menghadap kamera dan BERBICARA lip-sync sepanjang video; outfit berganti persis tiap varian, latar berganti tiap segmen (prompt segmen dibangun otomatis sistem, video_prompt cukup singkat). DILARANG outfit netral/rajut sama sepanjang video, DILARANG full-body jauh, DILARANG pose senyum mulut tertutup diam.' : ' GAYA BERORANG WAJIB: presenter wajah besar menghadap kamera dan BERBICARA lip-sync sepanjang video, produk ditunjukkan tanpa menutupi mulut. DILARANG full-body jauh wajah kecil, DILARANG pose senyum mulut tertutup diam, DILARANG b-roll bisu.'),
    `Harga TIDAK diucapkan di script/CTA karena ejaan harga terbukti memicu kata anomali; harga cukup di caption/deskripsi. CTA wajib persis \"${ctaAffiliate(d)}\" sekali saja; dilarang kuning/ya dan dilarang mengulang frasa klik keranjang.`,
    'ANTI ANOMALI KETAT — KATA MUDAH SAJA: ucapan hanya kata Indonesia lisan sederhana yang gampang diucapkan persis satu napas. Di luar nama varian/produk persis dari data, tiap kata MAKSIMAL 10 huruf, tanpa akhiran -nya/-mu/-ku panjang, tanpa kata berimbuhan sulit. DILARANG angka/simbol mentah (pecahan, Rp75.000, persen, hashtag, URL; harga tidak diucapkan sama sekali), kata asing/Inggris (checkout, outfit, styling, oversize, premium, review, live, link, bio, favorit, fashion), kata sulit/formal/berbelit (perhatikan, diremehkan, dilewatkan, mengejutkan, menentukan, sentuhannya, potongannya, resletingnya, jawabannya, pilihanmu, sanggup, tenggelam, ternyata, akhirnya, pembuka, bedanya, detailnya, bahannya, terlihat, merupakan, terdapat, menggunakan, berdasarkan, selanjutnya, bandingkan, kaget, simpan, kejutan, pasangan, kelihatan, pembukanya, penutupnya, terakhirnya, pemanasan), filler (ehm, anu), pengulangan kata/frasa, dan kata terakhir lebih dari sekali. Ganti kata sulit jadi kata mudah: lihat (bukan perhatikan), anggap enteng (bukan diremehkan), lewati (bukan dilewatkan), menang (bukan mengejutkan/menentukan), lembut di kulit (bukan sentuhannya), potongan (bukan potongannya), resleting di depan (bukan resletingnya), pilihan kamu (bukan pilihanmu), bahan (bukan bahannya), tampak (bukan terlihat). Pakai kata pendek sehari-hari: mulai, selesai, terakhir, saingan, beda, pilih, lihat, cek, menang, enteng. Script yang melanggar dibangun ulang sistem jadi template kata mudah. Hasil audio diverifikasi transkrip ketat server; anomali = generate ulang otomatis sampai 3x dengan dialog/prompt makin sederhana tapi tetap terstruktur hook-detail-varian-CTA.',
    'ANTI KEMBAR: tiap varian script wajib beda sudut, pola hook dari bank 24 pola (kata pertama hook wajib berbeda antarvarian), kalimat pertama, dan sudut script — parafrase sinonim dari script lain dianggap duplikat dan dibuang. Pengisi kalimat tidak boleh mengklaim bahan/kualitas yang tidak tertulis di data produk.',
    // Toggle jujur: aturan anti-overclaim HANYA masuk panduan bila
    // toggle ON (halaman menambahkannya sendiri saat ON, atau pemanggil
    // meneruskan opts.antiOverclaim) — saat OFF panduan tidak
    // menyelipkannya diam-diam.
    opts?.antiOverclaim ? aturanAntiOverclaim() : '',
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
 * Kanonisasi kata isi script untuk anti-narasi-kembar: stopword dibuang,
 * sinonim umum disamakan (adem=sejuk, lembut=halus, dipakai=pakai,
 * bahan=material), kata pujian generik (nyaman/enak/bagus/keren) dibuang, imbuhan
 * -nya/-kan/-i dilucuti ringan. Parafrase yang hanya berganti sinonim
 * dan urutan kata menghasilkan tanda yang sama.
 */
const STOPWORD_SCRIPT = new Set([
  'yang', 'dan', 'atau', 'di', 'ke', 'dari', 'ini', 'itu', 'buat', 'untuk',
  'dengan', 'banget', 'ya', 'kak', 'sih', 'dong', 'aja', 'saja', 'juga',
  'ada', 'bisa', 'jadi', 'kalau', 'kalo', 'saat', 'lagi', 'sudah', 'udah',
  'akan', 'lebih', 'sangat', 'sekali', 'para', 'kamu', 'aku', 'saya',
  'nyaman', 'enak', 'bagus', 'baik', 'keren', 'mantap', 'cantik', 'indah', 'elegan', 'mewah',
])
const SINONIM_SCRIPT: Record<string, string> = {
  adem: 'sejuk', sejuk: 'sejuk', lembut: 'halus', halus: 'halus',
  bahan: 'material', material: 'material',
  dipakai: 'pakai', digunakan: 'pakai', memakai: 'pakai', pakai: 'pakai',
  lengkap: 'komplit', komplit: 'komplit', pilihan: 'opsi', opsi: 'opsi',
  warna: 'warna', warnanya: 'warna', model: 'model', modelnya: 'model',
  cocok: 'pas', pas: 'pas', simpel: 'sederhana', sederhana: 'sederhana',
}

function kataIsiKanonikAffiliate(teks: string): string[] {
  return String(teks || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/).filter(Boolean)
    .map((k) => SINONIM_SCRIPT[k] || tokenDasarNarasi(k))
    .map((k) => SINONIM_SCRIPT[k] || k)
    .filter((k) => !STOPWORD_SCRIPT.has(k))
}

/**
 * Tanda duplikat script (keluhan pengguna: 5 video narasinya sama).
 * Tandanya 6 kata isi kanonik pertama script, diurutkan — template yang
 * hanya berganti sinonim/urutan/tanda baca tetap tertangkap dari
 * pembukanya, bagian yang didengar penonton pertama kali.
 */
export function tandaDuplikatScriptAffiliate(script: string, _hook?: string): string {
  return kataIsiKanonikAffiliate(script).slice(0, 6).sort().join(' ')
}

/**
 * Apakah dua script parafrase satu sama lain (anti 5 video kembar)?
 * Dedupe CERDAS (perbaikan 26 Des 2026: generate 5 script kaos 2 warna
 * gagal total "AI tidak mengembalikan varian lengkap" — ambang lama
 * Jaccard >= 0,55 membuang SEMUA script template 2 varian karena badan
 * kalimat + nama varian yang sama mendominasi, walau hook-nya beda pola):
 * - teks kanonik persis sama = duplikat;
 * - hook (kalimat pertama) mirip pola DAN badan mirip = parafrase;
 * - kemiripan nyaris total (>= 0,85) = duplikat walau hook beda tipis.
 * Hook beda pola + badan template bersama BUKAN duplikat: penonton
 * mendengar pembuka berbeda, itu memang desain 10-20 varian script.
 * Token nama varian produk dibuang sebelum dinilai bila diberikan.
 */
export function scriptMiripAffiliate(a: string, b: string, varianInput?: string | string[] | null): boolean {
  const buang = new Set(parseVarianProdukAffiliate(varianInput)
    .flatMap((v) => kataIsiKanonikAffiliate(v)))
  const kataA = kataIsiKanonikAffiliate(a).filter((k) => !buang.has(k))
  const kataB = kataIsiKanonikAffiliate(b).filter((k) => !buang.has(k))
  if (!kataA.length || !kataB.length) return false
  if (kataA.join(' ') === kataB.join(' ')) return true
  const setA = new Set(kataA)
  const setB = new Set(kataB)
  const irisan = [...setA].filter((k) => setB.has(k)).length
  const jaccard = irisan / new Set([...setA, ...setB]).size
  if (jaccard >= 0.85) return true
  const hookA = String(a || '').match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/)?.[0] || a
  const hookB = String(b || '').match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/)?.[0] || b
  if (hookMiripAffiliate(hookA, hookB, varianInput) && jaccard >= 0.4) return true
  // Tanpa kalimat hook terpisah (script satu kalimat parafrase):
  // kemiripan tinggi tetap duplikat.
  const satuKalimat = !/[.!?…]\s+\S/.test(String(a || '').trim()) && !/[.!?…]\s+\S/.test(String(b || '').trim())
  return satuKalimat && jaccard >= 0.55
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
  /** Baris kuota affiliate: selalu bebas tanpa batas harian. */
  barisKuota: string
  /** Baris batas AI server, dibedakan labelnya dari affiliate bebas. */
  barisAi: string | null
  /** Peringatan jujur bila batas AI tercapai, null bila aman. */
  peringatan: string | null
  /** Script AI masih bisa jalan (AI server/pribadi bisa). */
  scriptBisa: boolean
}

/**
 * Affiliate Automation BEBAS kuota harian script/video (keputusan
 * Alexander 26 Des 2026) — tidak ada lagi "script 82 tersisa" yang
 * membatasi jumlah varian. Yang masih bisa menahan script AI hanyalah
 * batas AI Studio server (panggilan Gemini server), dan itu dilabeli
 * terpisah supaya tidak dikira kuota affiliate. Video dari script yang
 * sudah ada tidak pernah ditahan batas AI itu.
 */
export function tampilanKuotaAffiliate(opts: {
  aiStudio?: KuotaAiStudioAffiliate | null
  adaKunciPribadi?: boolean
}): TampilanKuotaAffiliate {
  const { aiStudio } = opts
  const aiTercapai = !!aiStudio?.tercapai
  const scriptBisa = !aiTercapai || !!opts.adaKunciPribadi
  const barisKuota = 'Kuota affiliate: bebas tanpa batas harian (script & video)'
  const barisAi = aiStudio
    ? aiTercapai
      ? `Batas AI server hari ini: habis (${aiStudio.terpakai}/${aiStudio.batas})`
      : `Batas AI server hari ini: ${aiStudio.sisa} tersisa (untuk script AI)`
    : null
  const peringatan = aiTercapai
    ? opts.adaKunciPribadi
      ? 'Batas AI server hari ini tercapai. Script AI masih bisa jalan memakai API Gemini pribadi kamu, voiceover POV dan dialog gaya berorang tetap dari model Omni. Video dari script yang sudah ada tetap bisa digenerate. Coba lagi besok.'
      : 'Batas AI server hari ini tercapai, jadi script AI baru belum bisa dibuat — ini batas AI server, bukan kuota affiliate (affiliate bebas). Voiceover POV dan dialog gaya berorang tetap dari model Omni, dan video dari script yang sudah ada tetap bisa digenerate. Coba lagi besok.'
    : null
  return { barisKuota, barisAi, peringatan, scriptBisa }
}
