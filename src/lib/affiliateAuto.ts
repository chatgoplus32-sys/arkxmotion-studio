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
 * Batas kata script voiceover untuk satu durasi video.
 * ~150 kata/menit → 15 detik ≈ 37 kata; 33 kata memberi ruang jeda & napas
 * (aturan yang sama dengan MAKS_KATA_VOICEOVER di omniScript.ts).
 * Diskalakan proporsional: 5 detik → 11 kata, 10 detik → 22 kata,
 * 15 detik → 33 kata. Input di luar daftar (mis. 20/30 lama) dinormalisasi
 * dulu ke 15, jadi skrip tidak pernah dibuat lebih panjang dari video
 * yang benar-benar bisa digenerate.
 */
export function maksKataScriptAffiliate(durasiDetik: number): number {
  return Math.round((33 * durasiVideoAffiliate(durasiDetik)) / 15)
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
