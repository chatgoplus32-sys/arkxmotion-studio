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
  /** Ganti outfit & nuansa per varian (kosong = pakai outfit foto referensi). */
  outfit?: string
  adaKarakter: boolean
  adaProduk: boolean
}): string {
  const outfit = (opts.outfit || '').trim()
  const baris: string[] = [opts.videoPrompt.trim()]
  if (opts.adaKarakter && opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the FIRST reference photo — same face, hairstyle, skin tone' + (outfit ? '.' : ', and outfit.') + ' ' +
      'The product must be exactly the same product as in the SECOND reference photo — same bottle/packaging shape, label, logo, and colors. ' +
      'Do not redesign, replace, or morph the product; keep it clearly visible and unchanged in every frame.',
    )
  } else if (opts.adaKarakter) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the reference photo — same face, hairstyle, skin tone' + (outfit ? '.' : ', and outfit in every frame.'),
    )
  } else if (opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The product must be exactly the same product as in the reference photo — same bottle/packaging shape, label, logo, and colors. ' +
      'Do not redesign, replace, or morph the product; keep it clearly visible and unchanged in every frame.',
    )
  }
  if (outfit) {
    baris.push(`OUTFIT & NUANCE: ${outfit} — the character's clothing MUST be changed to this outfit (ignore the outfit in the reference photo; keep her face and identity exactly the same), and the scene, lighting and mood must follow this description. The product stays exactly the same.`)
  }
  baris.push(`Product: ${opts.namaProduk}${opts.deskripsiProduk ? `. ${opts.deskripsiProduk}` : ''}`)
  if (opts.catatanKarakter) baris.push(`Character note: ${opts.catatanKarakter}`)
  baris.push(`Voiceover script (spoken naturally): "${opts.script}"`)
  if (opts.adaKarakter) {
    baris.push(
      'SPEAKING: The character is on screen facing the camera for the whole video, holding/showing the product, and speaks the voiceover script above herself in Indonesian, word for word. Her mouth visibly articulates every word in natural lip-sync with the spoken lines. She does not turn her back to the camera; keep her face clearly visible while speaking. Finish speaking completely BEFORE the final second — the last word must end before the video ends, never cut off mid-word or mid-sentence. No other dialogue.',
    )
  } else {
    baris.push(
      'SPEAKING: A clear Indonesian voiceover narrates the script above word for word, naturally paced to the video duration and FINISHED completely before the final second — the last word must end before the video ends, never cut off mid-word or mid-sentence. The voice is the only speech track.',
    )
  }
  return baris.filter(Boolean).join('\n')
}

/**
 * Preset outfit & nuansa untuk variasi bulk: satu karakter + produk yang
 * sama, tetapi kostum dan suasana/tempat berbeda di tiap video. Dipakai
 * tombol "Variasikan outfit" — user tetap bisa mengedit per varian.
 */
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
  'Listicle': 'Sebut 2-3 alasan/poin cepat yang jelas berbeda, masing-masing satu kalimat pendek, diakhiri CTA.',
  'Comparison': 'Bandingkan "cara lama" vs produk ini secara adil: masalah umum, lalu kenapa produk ini masuk akal. Tanpa menjelekkan merek lain.',
  'Problem Solution': 'Mulai dari masalah sehari-hari yang relatable, tunjukkan produk sebagai solusinya, tutup dengan hasil yang wajar.',
  'Storytelling': 'Cerita mini: situasi → konflik kecil → produk muncul sebagai bagian cerita → akhir menyenangkan → CTA.',
}

/**
 * Panduan prompt untuk menulis script/narasi affiliate yang MENGALIR dan pas
 * dengan durasi video (per generate 15 detik secara bawaan). Dipakai halaman
 * Affiliate Automation sebelum memanggil AI penulis script.
 */
export function panduanNarasiAffiliate(style: string, durasiDetik: number): string {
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
    `VIDEO_PROMPT: bahasa Inggris, video vertikal 9:16 tepat ${d} detik, sebutkan 3 beat adegan yang mengikuti narasi (hook → inti → CTA), tampilkan produk konsisten, tanpa teks di dalam video.`,
    'Narasi boleh menyebut nama produk dan harga HANYA dari data produk; sisanya gunakan kata kerja yang wajar ("bisa dipakai untuk", "dirancang untuk", "cocok kalau").',
  ].join('\n')
}

/** Aturan anti-overclaim yang ditempel ke prompt saat fitur diaktifkan. */
export function aturanAntiOverclaim(): string {
  return [
    'ATURAN ANTI OVERCLAIM (wajib dipatuhi):',
    '1. DILARANG klaim medis/garansi yang tidak tertulis di data produk: menyembuhkan, mengobati, sembuh, pasti ampuh, tanpa efek samping.',
    '2. DILARANG superlatif absolut: 100%, dijamin, terbaik, nomor 1, termurah, tercepat, satu-satunya.',
    '3. DILARANG mengarang testimoni, rating, jumlah pembeli, sertifikasi (BPOM/FDA), diskon, atau garansi.',
    '4. Gunakan bahasa berhati-hati: "membantu", "dirancang untuk", "cocok untuk", "bisa jadi pilihan".',
    '5. Hasil harus realistis: tanpa janji instan (langsung kurus/putih/sembuh) dan tanpa menakut-nakuti berlebihan.',
  ].join(' ')
}

/** Pola klaim berlebihan (label tampilan + regex) untuk menandai varian. */
const POLA_OVERCLAIM: { label: string; re: RegExp }[] = [
  { label: '100%', re: /\b100(?:\s?%|\s?persen)/gi },
  { label: 'dijamin/garansi', re: /\b(dijamin|terjamin|garansi|jaminan)\b/gi },
  { label: 'janji pasti', re: /\bpasti\s+(sembuh|kurus|putih|berhasil|cocok|aman|harga)\b/gi },
  { label: 'klaim medis', re: /\b(menyembuhkan|mengobati|sembuh|obat|penawar)\b/gi },
  { label: 'tanpa risiko', re: /\b(tanpa\s+efek\s+samping|tanpa\s+risiko|0\s+risiko)\b/gi },
  { label: 'superlatif', re: /\b(terbaik|nomor\s?1|no\.?\s?1|tercepat|termurah|terbesar|satu-satunya|paling\s+\w+)\b/gi },
  { label: 'klaim instan', re: /\b(instan|seketika|langsung\s+(sembuh|kurus|putih|cerah))\b/gi },
  { label: 'izin/sertifikat', re: /\b(bpom|fda|tersertifikasi|bersertifikat)\b/gi },
  { label: 'diskon karangan', re: /\b(diskon\s+\d+\s?%|gratis\s+ongkir|harga\s+termurah)\b/gi },
]

/**
 * Deteksi klaim berlebihan di hook/script/caption. Mengembalikan label
 * unik (mis. ['100%', 'klaim medis']) untuk ditampilkan sebagai peringatan.
 * Tidak memblokir apa pun: member tetap bisa mengedit sendiri.
 */
export function deteksiOverclaim(...teks: (string | null | undefined)[]): string[] {
  const isi = teks.filter(Boolean).join(' \n ')
  if (!isi) return []
  const hasil: string[] = []
  for (const { label, re } of POLA_OVERCLAIM) {
    re.lastIndex = 0
    if (re.test(isi)) hasil.push(label)
  }
  return hasil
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
