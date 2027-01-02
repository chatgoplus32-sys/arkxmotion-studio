/**
 * Product Showcase 360 — menu/halaman sendiri untuk kreator & affiliate.
 *
 * Foto produk apa pun (bukan khusus sepatu) jadi video showcase ala
 * iklan: orbit 360 slow motion, zoom detail, hero shot, voice-over
 * natural gaya kreator, subtitle karaoke berisi keunggulan/harga/CTA,
 * musik di bawah suara. Dipetakan ke pipeline batch Animasi yang sudah
 * ada (scene Omni 15 detik, foto produk sebagai karakterUrl referensi,
 * watermark cleaner, TTS tetap, subtitle ASS, gabung otomatis, potong
 * saldo per scene + refund gagal) — modul ini murni pemetaan
 * deterministik, tanpa provider baru dan tanpa panggilan Gemini:
 * prompt dan naskah disusun dari isian form supaya konsisten dan bisa
 * dites.
 *
 * Overlay harga coret/badge diskon/CTA digambar halaman di pratinjau
 * dan dibakar ke file unduhan di browser (ffmpeg.wasm); field
 * overlayPromo juga dikirim ke server supaya worker bisa membakarnya
 * permanen. Musik latar dari upload member (tanpa file = audio
 * ambient bawaan model).
 */

export const DURASI_SHOWCASE = [15, 30] as const
export type DurasiShowcase = (typeof DURASI_SHOWCASE)[number]
export const DURASI_SHOWCASE_DEFAULT: DurasiShowcase = 15
/** Satu scene Omni = 15 detik. */
export const DURASI_SCENE_SHOWCASE = 15

export interface GayaShowcase {
  id: string
  label: string
  desc: string
  /** Preset visual deterministik yang ditempel ke prompt tiap scene. */
  preset: string
}

export const GAYA_SHOWCASE: GayaShowcase[] = [
  {
    id: 'premium-iklan',
    label: 'Premium Iklan',
    desc: 'Ala iklan TV, dramatis',
    preset:
      'Premium TV-commercial product film: dark elegant studio, reflective podium, ' +
      'dramatic spotlight, golden light particles and fine water droplets in slow motion, ' +
      'cinematic orbit camera, macro detail close-ups, luxurious color grading.',
  },
  {
    id: 'studio-bersih',
    label: 'Studio Bersih',
    desc: 'Terang, rapi, katalog',
    preset:
      'Clean bright studio product film: seamless light background, soft even lighting, ' +
      'tidy catalog look, smooth turntable rotation, crisp macro detail close-ups, ' +
      'fresh minimal color grading.',
  },
  {
    id: 'lifestyle',
    label: 'Lifestyle',
    desc: 'Suasana pemakaian nyata',
    preset:
      'Lifestyle product film: warm natural setting that fits everyday use of the product, ' +
      'soft window light, gentle handheld-feel camera moves, shallow depth of field, ' +
      'inviting warm color grading.',
  },
]
export const GAYA_SHOWCASE_DEFAULT = 'premium-iklan'

export function gayaShowcase(id: unknown): GayaShowcase {
  return GAYA_SHOWCASE.find((g) => g.id === id) || GAYA_SHOWCASE[0]
}

export const RASIO_SHOWCASE = [
  { id: '9:16', label: '9:16', desc: 'Portrait · TikTok/Reels' },
  { id: '16:9', label: '16:9', desc: 'Landscape' },
] as const
export type RasioShowcase = (typeof RASIO_SHOWCASE)[number]['id']
export const RASIO_SHOWCASE_DEFAULT: RasioShowcase = '9:16'

export function rasioShowcase(id: unknown): RasioShowcase {
  return id === '16:9' ? '16:9' : '9:16'
}

export function durasiShowcaseValid(nilai: unknown): DurasiShowcase {
  return Number(nilai) === 30 ? 30 : 15
}

/** 15→1 scene, 30→2 scene. */
export function jumlahSceneShowcase(durasi: unknown): number {
  return durasiShowcaseValid(durasi) / DURASI_SCENE_SHOWCASE
}

/** Estimasi = jumlah scene × harga per scene yang ada (Rp150). */
export function estimasiBiayaShowcase(durasi: unknown, hargaPerScene: number): { scene: number; total: number } {
  const scene = jumlahSceneShowcase(durasi)
  const harga = Math.max(0, Math.floor(Number(hargaPerScene) || 0))
  return { scene, total: scene * harga }
}

export interface FormShowcase {
  nama: string
  hargaCoret: string
  hargaPromo: string
  keunggulan: string[]
  cta: string
}

export const HOOK_SHOWCASE = [
  { id: 'viral', label: 'Viral', desc: 'Stop scroll, lagi viral' },
  { id: 'problem', label: 'Problem', desc: 'Masalah yang dirasakan' },
  { id: 'penasaran', label: 'Penasaran', desc: 'Rahasia / kok bisa' },
] as const
export type HookShowcase = (typeof HOOK_SHOWCASE)[number]['id']
export const HOOK_SHOWCASE_DEFAULT: HookShowcase = 'viral'
export function hookShowcase(id: unknown): HookShowcase {
  return HOOK_SHOWCASE.some((h) => h.id === id) ? (id as HookShowcase) : HOOK_SHOWCASE_DEFAULT
}

export const CTA_SHOWCASE_DEFAULT = 'Klik keranjang kuningnya sekarang!'
export const MAKS_KEUNGGULAN = 3

/** Angka harga dari isian bebas ("149rb", "Rp149.000", "149000"). */
export function angkaHarga(teks: unknown): number {
  const s = String(teks || '').toLowerCase().replace(/\s/g, '')
  const m = s.match(/([\d.,]+)\s*(rb|ribu|k|jt|juta)?/)
  if (!m) return 0
  let n = Number(m[1].replace(/\./g, '').replace(',', '.'))
  if (!Number.isFinite(n)) return 0
  if (m[2] === 'rb' || m[2] === 'ribu' || m[2] === 'k') n *= 1000
  if (m[2] === 'jt' || m[2] === 'juta') n *= 1000000
  return Math.round(n)
}

/** "Rp149rb" / "Rp1,5jt" ringkas untuk teks promo. */
export function formatHargaRingkas(nilai: number): string {
  if (!nilai) return ''
  if (nilai >= 1000000) {
    const jt = nilai / 1000000
    return `Rp${Number.isInteger(jt) ? jt : jt.toFixed(1).replace('.', ',')}jt`
  }
  if (nilai >= 1000 && nilai % 1000 === 0) return `Rp${nilai / 1000}rb`
  return `Rp${nilai.toLocaleString('id-ID')}`
}

/** Harga dibaca suara: 149000 → "seratus empat puluh sembilan ribu". */
export function hargaDibaca(nilai: number): string {
  if (!nilai) return ''
  if (nilai % 1000 === 0 && nilai < 1000000) return `${bilangan(nilai / 1000)} ribu`
  if (nilai % 100000 === 0 && nilai >= 1000000) {
    const jt = nilai / 1000000
    return `${Number.isInteger(jt) ? bilangan(jt) : jt.toFixed(1).replace('.', ' koma ')} juta`
  }
  return bilangan(nilai)
}

function bilangan(n: number): string {
  const satuan = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas']
  if (n < 12) return satuan[n]
  if (n < 20) return `${satuan[n - 10]} belas`
  if (n < 100) return `${satuan[Math.floor(n / 10)]} puluh${n % 10 ? ` ${satuan[n % 10]}` : ''}`
  if (n < 200) return `seratus${n % 100 ? ` ${bilangan(n % 100)}` : ''}`
  if (n < 1000) return `${satuan[Math.floor(n / 100)]} ratus${n % 100 ? ` ${bilangan(n % 100)}` : ''}`
  if (n < 2000) return `seribu${n % 1000 ? ` ${bilangan(n % 1000)}` : ''}`
  if (n < 1000000) return `${bilangan(Math.floor(n / 1000))} ribu${n % 1000 ? ` ${bilangan(n % 1000)}` : ''}`
  return n.toLocaleString('id-ID')
}

export function bersihkanFormShowcase(form: Partial<FormShowcase>): FormShowcase {
  return {
    nama: String(form.nama || '').trim().slice(0, 80),
    hargaCoret: String(form.hargaCoret || '').trim().slice(0, 30),
    hargaPromo: String(form.hargaPromo || '').trim().slice(0, 30),
    keunggulan: (Array.isArray(form.keunggulan) ? form.keunggulan : [])
      .slice(0, MAKS_KEUNGGULAN)
      .map((k) => String(k || '').trim().slice(0, 60))
      .filter(Boolean),
    cta: String(form.cta || '').trim().slice(0, 80) || CTA_SHOWCASE_DEFAULT,
  }
}

export function validasiFormShowcase(form: Partial<FormShowcase>, adaFoto: boolean): { ok: true; form: FormShowcase } | { ok: false; error: string } {
  const bersih = bersihkanFormShowcase(form)
  if (!adaFoto) return { ok: false, error: 'Upload foto produk dulu — produk apa pun bisa, bukan khusus sepatu.' }
  if (!bersih.nama) return { ok: false, error: 'Isi nama produk dulu.' }
  const coret = angkaHarga(bersih.hargaCoret)
  const promo = angkaHarga(bersih.hargaPromo)
  if (bersih.hargaCoret && !coret) return { ok: false, error: 'Harga coret tidak terbaca — contoh: 299rb atau 299000.' }
  if (bersih.hargaPromo && !promo) return { ok: false, error: 'Harga promo tidak terbaca — contoh: 149rb atau 149000.' }
  if (coret && promo && promo >= coret) return { ok: false, error: 'Harga promo harus lebih murah dari harga coret.' }
  return { ok: true, form: bersih }
}

/** Persen diskon bila kedua harga ada dan masuk akal. */
export function persenDiskon(form: FormShowcase): number {
  const coret = angkaHarga(form.hargaCoret)
  const promo = angkaHarga(form.hargaPromo)
  if (!coret || !promo || promo >= coret) return 0
  return Math.round((1 - promo / coret) * 100)
}

/** Batas kata voice-over per scene 15 detik (pipeline memotong di 33). */
export const MAKS_KATA_NASKAH_SHOWCASE = 33

const hitungKata = (teks: string) => teks.trim().split(/\s+/).filter(Boolean).length
const potongKata = (teks: string, maks: number) =>
  teks.trim().split(/\s+/).filter(Boolean).slice(0, Math.max(0, maks)).join(' ')

/**
 * Naskah voice-over hook-first gaya kreator affiliate: 2 detik pertama
 * masalah/penasaran (bukan "Kenalin"), lalu keunggulan, harga, CTA.
 * Anggaran kata per bagian: hook ≤9, harga+CTA dicadangkan utuh di
 * akhir, keunggulan yang dipotong bila total melewati 33 kata/scene —
 * harga dan CTA tidak pernah terpotong batas pipeline.
 */
export function naskahShowcase(form: FormShowcase, durasi: unknown, hookId: unknown = HOOK_SHOWCASE_DEFAULT): string[] {
  const coret = angkaHarga(form.hargaCoret)
  const promo = angkaHarga(form.hargaPromo)
  const diskon = persenDiskon(form)
  const unggul = form.keunggulan.length ? form.keunggulan.join(', ') : 'kualitasnya premium'
  const hargaKalimat = promo
    ? diskon
      ? `Diskon ${bilangan(diskon)} persen, dari ${hargaDibaca(coret)} jadi cuma ${hargaDibaca(promo)}.`
      : `Harganya cuma ${hargaDibaca(promo)} aja.`
    : ''
  const cta = form.cta
  const hookTeks = hookShowcase(hookId) === 'problem'
    ? `Masih bingung cari yang beneran ngefek? Coba ${form.nama}!`
    : hookShowcase(hookId) === 'penasaran'
      ? `Kok bisa ${form.nama} ini hasilnya beda?`
      : `Stop scroll, ${form.nama} ini lagi viral!`
  const hook = potongKata(hookTeks, 9)
  const susun = (pembuka: string, tengah: string, penutup: string[]) => {
    const cadangan = penutup.reduce((n, t) => n + hitungKata(t), 0)
    const sisa = MAKS_KATA_NASKAH_SHOWCASE - hitungKata(pembuka) - cadangan
    const tengahPas = sisa > 0 ? potongKata(tengah, sisa).replace(/[,;]+$/, '') + '.' : ''
    return [pembuka, tengahPas, ...penutup].filter(Boolean).join(' ')
  }
  if (durasiShowcaseValid(durasi) === 15) {
    return [susun(hook, `Soalnya ${unggul}`, [hargaKalimat, cta].filter(Boolean))]
  }
  return [
    susun(hook, `Lihat detailnya, ${unggul}`, []),
    susun('Mumpung lagi promo, jangan sampai kehabisan.', unggul, [hargaKalimat, cta].filter(Boolean)),
  ]
}

/** Teks promo bertahap (subtitle karaoke mengikuti naskah ini). */
export function teksPromoShowcase(form: FormShowcase): string[] {
  const coret = angkaHarga(form.hargaCoret)
  const promo = angkaHarga(form.hargaPromo)
  const diskon = persenDiskon(form)
  return [
    ...form.keunggulan,
    coret && promo ? `${formatHargaRingkas(coret)} jadi ${formatHargaRingkas(promo)}` : promo ? formatHargaRingkas(promo) : '',
    diskon ? `Diskon ${diskon}% Hari Ini` : '',
    form.cta,
  ].filter(Boolean)
}

export interface OverlayPromoShowcase {
  hargaCoret: string
  hargaPromo: string
  diskonPersen: number
  badgeDiskon: string
  cta: string
  /** Baris teks overlay siap bakar (server/klien), urut tampil. */
  teks: string[]
}

/**
 * Data overlay harga coret + badge diskon + CTA dari form. Dikirim ke
 * server sebagai field `overlayPromo` pada payload batch dan dipakai
 * halaman untuk pratinjau + bakar overlay saat unduh.
 */
export function overlayPromoShowcase(form: FormShowcase): OverlayPromoShowcase {
  const coret = angkaHarga(form.hargaCoret)
  const promo = angkaHarga(form.hargaPromo)
  const diskon = persenDiskon(form)
  const overlay: OverlayPromoShowcase = {
    hargaCoret: coret ? formatHargaRingkas(coret) : '',
    hargaPromo: promo ? formatHargaRingkas(promo) : '',
    diskonPersen: diskon,
    badgeDiskon: diskon ? `-${diskon}%` : '',
    cta: form.cta,
    teks: [],
  }
  overlay.teks = [
    overlay.badgeDiskon ? `DISKON ${diskon}%` : '',
    coret && promo ? `${overlay.hargaCoret} → ${overlay.hargaPromo}` : overlay.hargaPromo,
    form.cta,
  ].filter(Boolean)
  return overlay
}

/** Caption + hashtag + CTA siap salin untuk TikTok/Shopee/Reels. */
export function captionShowcase(form: FormShowcase): string {
  const overlay = overlayPromoShowcase(form)
  const tagDariNama = form.nama.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter((k) => k.length > 2).slice(0, 3)
  const baris = [
    `${form.nama} lagi viral, jangan sampai kehabisan! 🔥`,
    form.keunggulan.length ? `✅ ${form.keunggulan.join(' · ')}` : '',
    overlay.hargaPromo
      ? `💰 ${overlay.hargaCoret ? `${overlay.hargaCoret} → ` : ''}${overlay.hargaPromo}${overlay.diskonPersen ? ` (diskon ${overlay.diskonPersen}%)` : ''}`
      : '',
    `👉 ${form.cta}`,
    '',
    ['#racunshopee', '#tiktokshop', '#affiliate', '#promohariini', ...tagDariNama.map((k) => `#${k}`)].join(' '),
  ]
  return baris.filter((b, i) => b || i === baris.length - 2).join('\n')
}

/** Nama file unduhan dari nama produk: "sepatu-running-ringan-showcase-15detik.mp4". */
export function namaFileShowcase(nama: string, durasiDetik: number): string {
  const slug = String(nama || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'produk'
  return `${slug}-showcase-${durasiDetik}detik.mp4`
}

export interface TemplateShowcase {
  form: FormShowcase
  gaya: string
  rasio: RasioShowcase
  durasi: DurasiShowcase
  hook?: HookShowcase
  voice?: string
}

/** Template produk tersimpan supaya Generate Lagi tidak mulai dari kosong. */
export function serialisasiTemplateShowcase(t: TemplateShowcase): string {
  return JSON.stringify({ form: bersihkanFormShowcase(t.form), gaya: gayaShowcase(t.gaya).id, rasio: rasioShowcase(t.rasio), durasi: durasiShowcaseValid(t.durasi), hook: hookShowcase(t.hook), voice: String(t.voice || '') })
}

export function parseTemplateShowcase(mentah: unknown): TemplateShowcase | null {
  try {
    const data = typeof mentah === 'string' ? JSON.parse(mentah) : mentah
    if (!data || typeof data !== 'object') return null
    const form = bersihkanFormShowcase((data as any).form || {})
    if (!form.nama) return null
    return { form, gaya: gayaShowcase((data as any).gaya).id, rasio: rasioShowcase((data as any).rasio), durasi: durasiShowcaseValid((data as any).durasi), hook: hookShowcase((data as any).hook), voice: String((data as any).voice || '') }
  } catch { return null }
}

export interface SceneShowcase {
  scene: number
  role: string
  voiceover: string
  video_prompt: string
}

/**
 * Scene deterministik: produk konsisten persis dari foto referensi,
 * orbit 360 slow motion → zoom makro detail → hero shot. Tanpa teks
 * terbakar dari model (teks promo lewat subtitle), tanpa orang/wajah
 * tambahan yang mengubah produk.
 */
export function susunSceneShowcase(
  form: FormShowcase,
  opsi: { gaya: unknown; rasio: unknown; durasi: unknown; voiceOn: boolean; hook?: unknown },
): SceneShowcase[] {
  const gaya = gayaShowcase(opsi.gaya)
  const rasio = rasioShowcase(opsi.rasio)
  const naskah = naskahShowcase(form, opsi.durasi, opsi.hook)
  const dasar =
    `${gaya.preset} PRODUCT CONSISTENCY (strict): the exact same product as the reference photo in every frame — ` +
    `identical shape, proportions, colors, materials, finish and packaging, centered as the hero. ` +
    `Preserve all printed packaging text, brand name, logo and label EXACTLY as in the reference photo: ` +
    `same spelling, same position, sharp and readable, never redrawn, warped, mirrored or replaced. ` +
    `Do not add any new text, price tags, captions, subtitles, stickers or graphic overlays to the video. ` +
    `No people, no faces, no hands, no extra products, no watermark. ` +
    `Negative prompt: morphing product, changing logo, garbled label text, deformed packaging, ` +
    `extra items, duplicate product, blurry label, distorted proportions. ` +
    `Compose for a ${rasio} ${rasio === '9:16' ? 'portrait' : 'landscape'} frame, product fully inside the safe area, ` +
    `leaving the lower third calmer for price/CTA overlay.`
  const gerakan =
    durasiShowcaseValid(opsi.durasi) === 15
      ? [
          'Slow-motion cinematic 360-degree orbit around the floating product, then a smooth push-in macro zoom on its finest detail, ending on a dramatic hero shot with spotlight. Exactly 15 seconds.',
        ]
      : [
          'Slow-motion cinematic 360-degree orbit around the floating product, elegant light particles drifting past, ending with a gentle push-in. Exactly 15 seconds.',
          'Macro close-up gliding over the product details and materials, then pulling back to a dramatic hero shot with spotlight for the finale. Exactly 15 seconds.',
        ]
  return gerakan.map((g, i) => ({
    scene: i + 1,
    role: i === 0 ? 'Showcase' : 'Detail & Hero',
    voiceover: opsi.voiceOn ? naskah[i] || '' : '',
    video_prompt: `${dasar} ${g}`,
  }))
}

/**
 * Label biaya showcase yang jujur: harga per scene dari wallet server
 * (admin bisa mengubahnya dari default Rp150, jadi Rp300 di layar
 * berarti tarif server memang Rp300). Gratis (Unlimited/admin) tampil
 * "Gratis", bukan estimasi rupiah + saldo Rp0 yang membingungkan.
 */
export function labelBiayaShowcase(opts: {
  durasi: unknown
  hargaPerScene: number
  saldo: number | null
  gratis: boolean
  walletTermuat: boolean
}): { tombol: string; keterangan: string; estimasiPerDurasi: (d: unknown) => string } {
  const fmt = (n: number) => `Rp${n.toLocaleString('id-ID')}`
  const harga = Math.max(0, Math.floor(Number(opts.hargaPerScene) || 0))
  if (opts.gratis) {
    return {
      tombol: 'Gratis · paket aktif',
      keterangan: 'Paket Unlimited/admin aktif — showcase ini gratis, saldo tidak terpotong.',
      estimasiPerDurasi: () => 'Gratis',
    }
  }
  const total = estimasiBiayaShowcase(opts.durasi, harga).total
  return {
    tombol: `estimasi ${fmt(total)}`,
    keterangan: opts.walletTermuat && opts.saldo !== null
      ? `Saldo kamu ${fmt(opts.saldo)} · harga ${fmt(harga)}/bagian 15 detik. Bagian yang gagal direfund otomatis.`
      : `Harga ${fmt(harga)}/bagian 15 detik. Bagian yang gagal direfund otomatis.`,
    estimasiPerDurasi: (d) => `estimasi ${fmt(estimasiBiayaShowcase(d, harga).total)}`,
  }
}
