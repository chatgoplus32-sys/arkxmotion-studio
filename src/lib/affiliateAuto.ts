// Helper murni ARKX Affiliate Automation: urutan foto referensi i2v dan
// prompt konsistensi karakter + produk. Dipisah dari halaman supaya bisa
// dites tanpa browser.

// Deteksi + aturan anti-overclaim tinggal bersama server di modul shared
// supaya pola klien dan worker tidak pernah meleset satu sama lain.
export { aturanAntiOverclaim, deteksiOverclaim, deteksiOverclaimDenganProduk, sertifikatTerdukungOlehProduk } from '../../shared/affiliateOverclaim.js'
export { DAFTAR_OUTFIT_PRESET_AFFILIATE, outfitUntukUrutan } from '../../shared/affiliateOutfit.js'
import { gayaPovAffiliate, stagingPovAffiliate, gayaBerjalanAffiliate, stagingBerjalanAffiliate, parseVarianProdukAffiliate, stagingVarianProdukAffiliate, panduanVarianProdukAffiliate } from '../../shared/affiliatePov.js'
import { aturanAntiOverclaim } from '../../shared/affiliateOverclaim.js'
export { gayaPovAffiliate, gayaBerjalanAffiliate, GAYA_UNBOXING_POV, GAYA_REVIEW_POV, GAYA_PAMER_VARIAN_BERJALAN, parseVarianProdukAffiliate, MAKS_VARIAN_PRODUK_AFFILIATE } from '../../shared/affiliatePov.js'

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
  /** Gaya campaign; gaya POV = tangan saja tanpa orang (foto karakter diabaikan). */
  style?: string
  /** Daftar varian produk (warna/tipe) untuk pamer varian; <2 = perilaku lama. */
  productVariants?: string | string[]
}): string {
  const pov = gayaPovAffiliate(opts.style)
  const berjalan = gayaBerjalanAffiliate(opts.style)
  const varianProduk = parseVarianProdukAffiliate(opts.productVariants)
  const pamerVarian = varianProduk.length >= 2
  const adaKarakter = pov ? false : opts.adaKarakter
  // Pamer varian: outfit ditentukan daftar varian — preset outfit satuan
  // akan bertabrakan ("MUST be changed to this outfit" vs ganti tiap varian).
  const outfit = pov || pamerVarian ? '' : (opts.outfit || '').trim()
  const baris: string[] = [opts.videoPrompt.trim()]
  if (pov) baris.push(stagingPovAffiliate(opts.style))
  if (berjalan) baris.push(stagingBerjalanAffiliate(pamerVarian))
  if (pamerVarian) baris.push(stagingVarianProdukAffiliate(varianProduk, { pov, berjalan }))
  if (adaKarakter && opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the FIRST reference photo — same face, hairstyle, skin tone' + (outfit ? '.' : ', and outfit.') + ' ' +
      'The product must be exactly the same product as in the SECOND reference photo — same label, logo, and material quality' + (pamerVarian ? ' (the reference photo shows the base design; each variant changes color AND garment shape/type exactly as listed above — a shirt variant must look like a shirt, not the reference garment recolored). ' : ', same shape/design, and colors. ') +
      'Do not redesign or replace the product; keep it clearly visible' + (pamerVarian ? ' and recognizable in every variant.' : ' and unchanged in every frame.'),
    )
  } else if (adaKarakter) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the reference photo — same face, hairstyle, skin tone' + (outfit ? '.' : ', and outfit in every frame.'),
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
  // Ucapan dikunci PERSIS di akhir prompt (paling diingat model): percobaan
  // nyata 23 Des 2026 menunjukkan instruksi "speaks the script" yang halus
  // diabaikan Omni Flash 1.2 — ia mengarang narasi sendiri dan bicara sampai
  // detik terakhir. Dengan bentuk tegas ini (dan tanpa blok parafrase), model
  // mengucapkan script+CTA kata per kata (diverifikasi lewat transkripsi).
  const narasiUcapan = [opts.script.trim(), (opts.cta || '').trim()].filter(Boolean).join(' ')
  baris.push(`SAY EXACTLY THIS, word for word, and NOTHING else: "${narasiUcapan}"`)
  const durasi = Number(opts.durationSeconds)
  const infoDurasi = Number.isFinite(durasi) && durasi > 0
    ? `The video is exactly ${durasi} seconds long. Pace the speech so ALL lines fit naturally within ${durasi} seconds. `
    : ''
  baris.push(
    'Rules: do not improvise, do not paraphrase, do not add or remove words, no other dialogue, no extra sentences. '
    + infoDurasi
    + (adaKarakter
      ? (berjalan
        ? 'LIP-SYNC IS MANDATORY: the model walks toward the camera and keeps her face visible to the camera while walking and turning, and her mouth opens and closes clearly articulating every syllable of these lines in natural lip-sync for the WHOLE video — never a closed-mouth smile, never a still mouth while the narration plays. '
        : 'LIP-SYNC IS MANDATORY: the character faces the camera the whole time, holding/showing the product, and her mouth opens and closes clearly articulating every syllable of these lines in natural lip-sync for the WHOLE video — never a closed-mouth smile, never a still mouth while the narration plays. ')
      : 'A clear Indonesian voiceover speaks these lines; the voice is the only speech track. ')
    + 'The voice must be LOUD, clear, and in the foreground — narration is the main audio track, never quiet or buried under music or ambience. '
    + 'Finish speaking completely BEFORE the final second — the last word must end before the video ends, never cut off mid-word or mid-sentence. Background music optional but must stay quiet under the voice.',
  )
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
 * Kecepatan baca narasi Indonesia yang aman (kata/detik).
 * 2,2 kata/detik (33 kata / 15 dtk) ternyata terlalu padat: hasil video
 * 15 detik memotong kata terakhir. 1,8 kata/detik masih mepet karena
 * pacing bicara model video sendiri tidak bisa dikontrol (jeda antar
 * beat + artikulasi lipsync). 1,5 kata/detik menyisakan ruang napas
 * nyata supaya script+CTA selesai SEBELUM detik terakhir — tidak ada
 * narasi terpotong (keputusan operator 22 Des 2026).
 */
export const KATA_PER_DETIK_NARASI = 1.5

/**
 * Batas kata script voiceover untuk satu durasi video (konservatif supaya
 * TIDAK ADA kata terpotong): 5 detik → 7 kata, 10 detik → 15 kata,
 * 15 detik → 22 kata (lantai, tidak dibulatkan ke atas). Input di luar
 * daftar (mis. 20/30 lama) dinormalisasi dulu ke 15, jadi skrip tidak
 * pernah dibuat lebih panjang dari video yang benar-benar bisa
 * digenerate.
 */
export function maksKataScriptAffiliate(durasiDetik: number): number {
  return Math.max(1, Math.floor(KATA_PER_DETIK_NARASI * durasiVideoAffiliate(durasiDetik)))
}

/** Perkiraan detik yang dibutuhkan untuk membacakan narasi (1,5 kata/detik). */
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

/**
 * Rapikan script+CTA hasil AI supaya total kata yang diucapkan tidak pernah
 * melebihi anggaran durasi (bukti live 24 Des 2026: AI mengembalikan 24 kata
 * untuk batas 22 walau panduan sudah tegas — varian tersimpan tapi generate
 * ditolak). CTA dipertahankan utuh sebisa mungkin; script dipangkas dari
 * kalimat terakhir, dan bila masih lebih, kata ekor kalimat terakhir dibuang
 * lalu ditutup tanda baca. Tidak mengubah apa pun bila sudah pas.
 */
export function rapikanNarasiAffiliate(
  script: string,
  cta: string,
  durasiDetik: number,
): { script: string; cta: string; dirapikan: boolean } {
  const maks = maksKataScriptAffiliate(durasiDetik)
  const hitung = (t: string) => t.trim().split(/\s+/).filter(Boolean).length
  let s = String(script || '').replace(/\s+/g, ' ').trim()
  let c = String(cta || '').replace(/\s+/g, ' ').trim()
  if (hitung(s) + hitung(c) <= maks) return { script: s, cta: c, dirapikan: false }
  // CTA sendiri kepanjangan: pangkas CTA ke jatah wajar (maks 1/3 anggaran).
  const jatahCta = Math.max(3, Math.floor(maks / 3))
  if (hitung(c) > jatahCta) {
    c = c.split(/\s+/).slice(0, jatahCta).join(' ').replace(/[,;:]+$/, '') + '!'
  }
  const jatahScript = Math.max(1, maks - hitung(c))
  if (hitung(s) > jatahScript) {
    // Pangkas kata ekor saja — membuang kalimat terakhir utuh bisa
    // menghilangkan sebutan varian/harga yang justru inti narasinya.
    s = s.split(/\s+/).slice(0, jatahScript).join(' ').replace(/[,;:]+$/, '')
    if (!/[.!?]$/.test(s)) s += '.'
  }
  return { script: s, cta: c, dirapikan: true }
}

/** Struktur beat narasi untuk satu durasi video (detik): hook → inti → CTA. */
function beatNarasi(durasiDetik: number): string {
  const d = durasiVideoAffiliate(durasiDetik)
  if (d === 5) return '0-1,5 dtk hook, 1,5-4 dtk inti pesan, 4-5 dtk CTA singkat'
  if (d === 10) return '0-2 dtk hook, 2-7 dtk inti/cerita, 7-10 dtk CTA'
  return '0-3 dtk hook, 3-11 dtk inti/cerita, 11-15 dtk CTA'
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
  'Pamer Varian Model Berjalan': 'Model berjalan catwalk santai ke arah kamera sambil outfit berganti tiap varian warna/tipe; narasi menyebut pilihan variannya sejalan urutan tampil, wajah model sama, suasana berganti mengikuti varian, tutup CTA.',
  'Storytelling': 'Cerita mini: situasi → konflik kecil → produk muncul sebagai bagian cerita → akhir menyenangkan → CTA.',
}

/**
 * Panduan prompt untuk menulis script/narasi affiliate yang MENGALIR dan pas
 * dengan durasi video (per generate 15 detik secara bawaan). Dipakai halaman
 * Affiliate Automation sebelum memanggil AI penulis script.
 */
export function panduanNarasiAffiliate(style: string, durasiDetik: number, productVariants?: string | string[]): string {
  const d = durasiVideoAffiliate(durasiDetik)
  const kata = maksKataScriptAffiliate(d)
  const gaya = PANDUAN_NARASI[style] || 'Narasi natural sesuai gaya konten, mengalir, tanpa klaim berlebihan.'
  const hook = Math.max(4, Math.round(kata * 0.2))
  const cta = Math.max(3, Math.round(kata * 0.18))
  const inti = kata - hook - cta
  return [
    `DURASI: video ${d} detik. Script voiceover MAKSIMAL ${kata} kata (1,5 kata/detik, bahasa Indonesia) — WAJIB selesai sebelum detik terakhir supaya TIDAK ADA kata yang terpotong. Kalimat terakhir harus utuh, bukan menggantung.`,
    `STRUKTUR ${d} DETIK: ${beatNarasi(d)}. Frasa antar beat harus nyambung (ada jembatan kalimat), tidak melompat topik.`,
    `TOTAL kata yang DIUCAPKAN = script + CTA ≤ ${kata}. Ini anggaran gabungan: kalau script memakai ${kata - cta} kata, CTA maks ${cta} kata. Jangan melebihi.`,
    `JATAH KATA per bagian: hook ≤ ${hook} kata (1 kalimat pendek, WAJIB jadi kalimat pertama script — jangan diulang di tempat lain), inti ≤ ${inti} kata, CTA ≤ ${cta} kata (1 kalimat). Setiap kalimat maks 12 kata dan satu klausa — hindari kalimat majemuk panjang yang bikin cepat.`,
    `GAYA "${style}": ${gaya}`,
    `VIDEO_PROMPT: bahasa Inggris, video vertikal 9:16 tepat ${d} detik, sebutkan 3 beat adegan yang mengikuti narasi (hook → inti → CTA), tampilkan produk konsisten, tanpa teks di dalam video.` + (gayaPovAffiliate(style) ? ' GAYA POV WAJIB: kamera sudut pandang orang pertama melihat ke bawah ke meja/produk, HANYA tangan (dan lengan bawah seperlunya) yang masuk frame membuka kemasan/memegang dan menunjukkan produk; TIDAK ada wajah, kepala, badan, orang lain, atau cermin; produk fokus utama dan terbaca jelas.' : gayaBerjalanAffiliate(style) ? ' GAYA MODEL BERJALAN WAJIB: model yang sama berjalan catwalk santai ke arah kamera (seluruh badan terlihat), berputar menunjukkan outfit, outfit berganti tiap varian warna/tipe dengan bentuk mengikuti tipenya, suasana/latar berganti jelas tiap varian, wajah model tetap sama.' : ''),
    'Narasi boleh menyebut nama produk dan harga HANYA dari data produk; sisanya gunakan kata kerja yang wajar ("bisa dipakai untuk", "dirancang untuk", "cocok kalau").',
    // Anti-overclaim SELALU aktif di panduan semua gaya (termasuk POV,
    // pamer varian, model berjalan) — fitur baru hanya menambah cara
    // tampil, bukan melonggarkan aturan klaim.
    aturanAntiOverclaim(),
    panduanVarianProdukAffiliate(productVariants),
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
