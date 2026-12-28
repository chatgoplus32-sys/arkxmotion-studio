// ─── Bank CTA per platform Affiliate Automation V2 (Fase 1 Paket 4) ─────
// Sepuluh kalimat per platform disetujui user 28 Des 2026. CTA hanya boleh
// berasal dari bank platform campaign, tepat sekali sebagai kalimat terakhir
// dialog. Tanpa sapaan, tanpa frasa kelangkaan, 5-6 kata per kalimat agar
// anggaran kata dialog stabil. CTA lama dan validator lamanya tidak diubah;
// modul ini sumber tunggal CTA V2 untuk perencana angle (Paket 5), mesin
// naskah dan validator (Paket 6), serta gerbang QA nanti.
import type { AffiliateV2Platform } from './affiliateV2TruthSheet.js'

/** Versi bank; mengubah redaksi menaikkan versi. Batch berjalan memakai
 * versi saat submit. */
export const AFFILIATE_V2_CTA_BANK_VERSION = 1

export type AffiliateV2CtaForm =
  | 'perintah'
  | 'ajakan_santai'
  | 'penunjuk_lokasi'
  | 'penyebut_produk'
  | 'pertanyaan'

export interface AffiliateV2CtaEntry {
  text: string
  form: AffiliateV2CtaForm
  /** Bentuk pertanyaan adalah CTA lengkap yang sah: gerbang QA harus
   * menerimanya sebagai CTA utuh meski intonasi bertanya dan tanda baca
   * transkrip berbeda (desain Paket 4). */
  question_form_is_complete_cta?: true
}

const TIKTOK_ENTRIES: readonly AffiliateV2CtaEntry[] = [
  { text: 'Klik keranjang kuningnya sekarang ya.', form: 'perintah' },
  { text: 'Cek keranjang kuning di bawah ya.', form: 'perintah' },
  { text: 'Keranjang kuningnya ada di bawah ya.', form: 'penunjuk_lokasi' },
  { text: 'Langsung klik keranjang kuningnya ya.', form: 'perintah' },
  { text: 'Klik keranjang kuning di bawah ya.', form: 'perintah' },
  { text: 'Produknya ada di keranjang kuning ya.', form: 'penyebut_produk' },
  { text: 'Intip keranjang kuningnya dulu yuk.', form: 'ajakan_santai' },
  {
    text: 'Sudah cek keranjang kuningnya belum?',
    form: 'pertanyaan',
    question_form_is_complete_cta: true,
  },
  { text: 'Keranjang kuning di bawah, klik ya.', form: 'penunjuk_lokasi' },
  { text: 'Yuk cek keranjang kuningnya sekarang.', form: 'ajakan_santai' },
]

const SHOPEE_ENTRIES: readonly AffiliateV2CtaEntry[] = [
  { text: 'Klik keranjang oranyenya sekarang ya.', form: 'perintah' },
  { text: 'Cek keranjang oranye di bawah ya.', form: 'perintah' },
  { text: 'Keranjang oranyenya ada di bawah ya.', form: 'penunjuk_lokasi' },
  { text: 'Langsung klik keranjang oranyenya ya.', form: 'perintah' },
  { text: 'Klik keranjang oranye di bawah ya.', form: 'perintah' },
  { text: 'Produknya ada di keranjang oranye ya.', form: 'penyebut_produk' },
  { text: 'Intip keranjang oranyenya dulu yuk.', form: 'ajakan_santai' },
  {
    text: 'Sudah cek keranjang oranyenya belum?',
    form: 'pertanyaan',
    question_form_is_complete_cta: true,
  },
  { text: 'Keranjang oranye di bawah, klik ya.', form: 'penunjuk_lokasi' },
  { text: 'Yuk cek keranjang oranyenya sekarang.', form: 'ajakan_santai' },
]

export const AFFILIATE_V2_CTA_BANK_ENTRIES: Record<
  AffiliateV2Platform,
  readonly AffiliateV2CtaEntry[]
> = {
  tiktok: TIKTOK_ENTRIES,
  shopee: SHOPEE_ENTRIES,
}

export const AFFILIATE_V2_CTA_BANKS: Record<AffiliateV2Platform, readonly string[]> = {
  tiktok: TIKTOK_ENTRIES.map((entry) => entry.text),
  shopee: SHOPEE_ENTRIES.map((entry) => entry.text),
}

/** Frasa keranjang khas tiap platform; frasa platform lain di naskah adalah
 * kegagalan validator. */
export const AFFILIATE_V2_CTA_CART_PHRASES: Record<AffiliateV2Platform, string> = {
  tiktok: 'keranjang kuning',
  shopee: 'keranjang oranye',
}

/** Frasa kelangkaan/urgensi palsu yang tidak boleh muncul di CTA, dialog,
 * maupun caption. Urgensi hanya dari promo terkonfirmasi di truth sheet dan
 * disebut di isi naskah, bukan diselundupkan ke CTA. Kata "sekarang" pada
 * kalimat bank adalah ajakan waktu netral yang disetujui user, bukan
 * kelangkaan, jadi tidak termasuk daftar ini. */
export const AFFILIATE_V2_CTA_FORBIDDEN_PHRASES: readonly string[] = [
  'jangan sampai habis',
  'jangan sampai kehabisan',
  'stok terbatas',
  'stok menipis',
  'buruan',
  'harga naik',
  'promo berakhir',
  'promo habis',
  'sebelum habis',
  'kehabisan',
]

/** Kalimat bank pada indeks tertentu; indeks berputar modulo ukuran bank. */
export function affiliateV2CtaAt(platform: AffiliateV2Platform, index: number): string {
  const bank = AFFILIATE_V2_CTA_BANKS[platform]
  const wrapped = ((index % bank.length) + bank.length) % bank.length
  return bank[wrapped]
}

function hashSeed(seed: string | number): number {
  const text = String(seed)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** PRNG deterministik kecil (mulberry32) agar putaran bisa direproduksi dari
 * seed batch saat audit, tanpa ketergantungan luar. */
function mulberry32(state: number): () => number {
  let a = state >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Indeks CTA per video dalam satu batch, deterministik dari seed.
 * Sifat yang dijamin untuk batch berapa pun (5/10/15 di MVP):
 * - tidak ada dua video berurutan dengan CTA sama, termasuk di batas putaran;
 * - sebaran merata: selisih pemakaian antar kalimat paling banyak satu,
 *   jadi batch 15 memakai tiap kalimat paling banyak dua kali.
 * CTA bukan dimensi keunikan angle; pengulangan dalam batch 15 sah.
 */
export function affiliateV2CtaRotationIndices(
  batchSize: number,
  seed: string | number,
): number[] {
  if (!Number.isInteger(batchSize) || batchSize <= 0) return []
  const bankSize = AFFILIATE_V2_CTA_BANKS.tiktok.length
  const random = mulberry32(hashSeed(seed))
  const indices: number[] = []
  while (indices.length < batchSize) {
    const round = Array.from({ length: bankSize }, (_, i) => i)
    for (let i = round.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[round[i], round[j]] = [round[j], round[i]]
    }
    // Jaga batas putaran: kalimat pertama putaran baru tidak boleh sama
    // dengan kalimat terakhir putaran sebelumnya.
    if (indices.length > 0 && round[0] === indices[indices.length - 1]) {
      ;[round[0], round[1]] = [round[1], round[0]]
    }
    indices.push(...round)
  }
  return indices.slice(0, batchSize)
}

/** Kalimat CTA per video dalam satu batch, deterministik dari seed. */
export function affiliateV2CtaRotation(
  platform: AffiliateV2Platform,
  batchSize: number,
  seed: string | number,
): string[] {
  return affiliateV2CtaRotationIndices(batchSize, seed).map((index) =>
    affiliateV2CtaAt(platform, index),
  )
}

/**
 * Pemeriksaan keanggotaan persis untuk validator Paket 6: kalimat harus
 * anggota bank platform campaign, kata demi kata. Kalimat bebas dan CTA
 * platform lain ditolak.
 */
export function affiliateV2IsBankCta(
  platform: AffiliateV2Platform,
  sentence: string,
): boolean {
  return AFFILIATE_V2_CTA_BANKS[platform].includes(sentence.trim())
}

/**
 * Frasa keranjang platform lain yang muncul di teks, atau null bila bersih.
 * Menangkap bentuk dasar maupun berimbuhan -nya ("keranjang kuningnya").
 */
export function affiliateV2OtherPlatformCartPhrase(
  platform: AffiliateV2Platform,
  text: string,
): string | null {
  const other: AffiliateV2Platform = platform === 'tiktok' ? 'shopee' : 'tiktok'
  const phrase = AFFILIATE_V2_CTA_CART_PHRASES[other]
  const pattern = new RegExp(`\\b${phrase.replace(' ', '\\s+')}(nya)?\\b`, 'i')
  return pattern.test(text) ? phrase : null
}

/** Frasa kelangkaan terlarang pertama yang muncul di teks, atau null. */
export function affiliateV2CtaForbiddenPhraseIn(text: string): string | null {
  const lowered = text.toLowerCase()
  for (const phrase of AFFILIATE_V2_CTA_FORBIDDEN_PHRASES) {
    if (lowered.includes(phrase)) return phrase
  }
  return null
}
