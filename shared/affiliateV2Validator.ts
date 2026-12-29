// ─── Validator satu gerbang Affiliate Automation V2 (Fase 1 Paket 6) ─────
// Satu-satunya gerbang naskah sebelum generate: hasil mesin naskah, suntingan
// user saat cek naskah menyala, dan caption/hashtag semuanya melewati fungsi
// yang sama. Kegagalan berupa daftar alasan terstruktur berkode, bukan satu
// pesan umum, agar UI bisa menunjukkan sebabnya per kode.
//
// Pemeriksaan klaim tiga lapis (desain Paket 6):
// 1. validator anti-overclaim lama sebagai pemblokir (bukan peringatan),
//    dengan pengecualian sertifikasi yang didukung klaim user terkonfirmasi;
// 2. aturan klaim per kategori Paket 2 sebagai data;
// 3. pencocokan fakta terhadap truth sheet terkonfirmasi: angka, harga,
//    promo, sertifikasi, dan testimoni hanya lolos bila ada di fakta.
// Frasa kelangkaan selalu gagal. Modul lama tidak diubah, hanya diimpor.
import { deteksiOverclaimDenganProduk } from './affiliateOverclaim.js'
import {
  AFFILIATE_V2_HOOK_MIN_SPACING,
  type AffiliateV2AngleCard,
} from './affiliateV2AnglePlanner.js'
import {
  AFFILIATE_V2_CLAIM_RULES_VERSION,
  AFFILIATE_V2_GLOBAL_FORBIDDEN_CLAIMS,
  affiliateV2ClaimRulesFor,
} from './affiliateV2ClaimRules.js'
import {
  AFFILIATE_V2_CTA_BANK_VERSION,
  AFFILIATE_V2_CTA_BANKS,
  affiliateV2CtaForbiddenPhraseIn,
  affiliateV2IsBankCta,
  affiliateV2OtherPlatformCartPhrase,
} from './affiliateV2CtaBank.js'
import {
  affiliateV2CertificationClaimAllowed,
  affiliateV2PriceMentionAllowed,
  affiliateV2TestimonialAllowed,
  type AffiliateV2TruthSheet,
} from './affiliateV2TruthSheet.js'

export const AFFILIATE_V2_VALIDATOR_VERSION = 1
/** Rentang kata dialog yang ditegakkan validator (blueprint v1.2). */
export const AFFILIATE_V2_DIALOG_MIN_WORDS = 20
export const AFFILIATE_V2_DIALOG_MAX_WORDS = 26
/** Target mesin naskah mengikuti tempo terukur kode lama. */
export const AFFILIATE_V2_DIALOG_TARGET_WORDS = [23, 24] as const
/** Kemiripan narasi antarvideo harus di bawah ambang ini. */
export const AFFILIATE_V2_NARRATION_SIMILARITY_LIMIT = 0.55
export const AFFILIATE_V2_STOPWORDS_VERSION = 1

/** Bagian truth sheet yang dibaca validator; fakta hanya dari sini. */
export type AffiliateV2ValidatorTruthSheet = Pick<
  AffiliateV2TruthSheet,
  | 'status'
  | 'product_name'
  | 'short_name'
  | 'category'
  | 'platform'
  | 'visible_features'
  | 'user_claims'
  | 'forbidden_claims'
  | 'price_text'
  | 'promo_text'
  | 'price_confirmed_at'
  | 'user_used_product'
  | 'selected_variant'
>

/** Naskah yang diperiksa; hook/body/cta opsional untuk suntingan user. */
export interface AffiliateV2ScriptCandidate {
  dialog: string
  hook?: string
  body?: string
  cta?: string
  caption?: string
  hashtags?: string[]
}

export interface AffiliateV2ValidatorContext {
  truth_sheet: AffiliateV2ValidatorTruthSheet
  /** Kartu angle video ini; pain point-nya situasi, bukan klaim. */
  angle_card?: AffiliateV2AngleCard
  /** Waktu pemeriksaan untuk kedaluwarsa harga; kosong berarti sekarang. */
  now?: Date
}

export type AffiliateV2ValidatorFailureCode =
  | 'TRUTH_SHEET_BELUM_TERKONFIRMASI'
  | 'DIALOG_KOSONG'
  | 'KATA_DI_LUAR_RENTANG'
  | 'HOOK_TIDAK_PERTAMA'
  | 'SAPAAN_TERDETEKSI'
  | 'CTA_TIDAK_ADA'
  | 'CTA_BUKAN_BANK'
  | 'CTA_DOBEL'
  | 'CTA_TIDAK_TERAKHIR'
  | 'KERANJANG_PLATFORM_LAIN'
  | 'NAMA_PRODUK_LEBIH_SEKALI'
  | 'OVERCLAIM'
  | 'KLAIM_GLOBAL_TERLARANG'
  | 'KLAIM_KATEGORI_TERLARANG'
  | 'KLAIM_DILARANG_TRUTH_SHEET'
  | 'ANGKA_TIDAK_DIDUKUNG_FAKTA'
  | 'HARGA_TIDAK_TERKONFIRMASI'
  | 'HARGA_KEDALUWARSA'
  | 'SERTIFIKASI_TIDAK_TERKONFIRMASI'
  | 'TESTIMONI_TANPA_PERNYATAAN'
  | 'KELANGKAAN_TERDETEKSI'
  | 'HASHTAG_KLAIM'
  | 'HOOK_MIRIP'
  | 'NARASI_TERLALU_MIRIP'
  | 'ANGLE_TIDAK_UNIK'

export interface AffiliateV2ValidatorFailure {
  code: AffiliateV2ValidatorFailureCode
  message: string
  /** Bagian naskah yang gagal: dialog, caption, hashtags, atau batch. */
  field: 'dialog' | 'caption' | 'hashtags' | 'batch'
  /** Rincian terbaca mesin, misalnya label overclaim atau indeks video. */
  detail?: string
}

export interface AffiliateV2ValidatorReport {
  ok: boolean
  failures: AffiliateV2ValidatorFailure[]
  word_count: number
  versions: {
    validator: number
    claim_rules: number
    cta_bank: number
    stopwords: number
  }
}

function report(
  failures: AffiliateV2ValidatorFailure[],
  wordCount: number,
): AffiliateV2ValidatorReport {
  return {
    ok: failures.length === 0,
    failures,
    word_count: wordCount,
    versions: {
      validator: AFFILIATE_V2_VALIDATOR_VERSION,
      claim_rules: AFFILIATE_V2_CLAIM_RULES_VERSION,
      cta_bank: AFFILIATE_V2_CTA_BANK_VERSION,
      stopwords: AFFILIATE_V2_STOPWORDS_VERSION,
    },
  }
}

/** Hitung kata dialog: token yang mengandung huruf atau angka. */
export function affiliateV2CountWords(text: string): number {
  return String(text || '')
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token)).length
}

/** Pecah teks menjadi kalimat utuh beserta tanda bacanya. */
export function affiliateV2SplitSentences(text: string): string[] {
  const matches = String(text || '').match(/[^.!?]+[.!?]+|[^.!?]+$/g)
  return (matches ?? []).map((sentence) => sentence.trim()).filter(Boolean)
}

function normalize(text: string): string {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0
  let count = 0
  let from = 0
  for (;;) {
    const at = haystack.indexOf(needle, from)
    if (at < 0) return count
    count++
    from = at + needle.length
  }
}

/**
 * Pain point kartu angle adalah situasi pemakaian, bukan klaim produk, jadi
 * frasanya dikeluarkan dari teks sebelum pemeriksaan klaim. Tanpa ini momen
 * seperti "baterai ponsel menipis" atau "kamar kos ruang terbatas" akan
 * terbaca sebagai klaim spesifikasi/kelangkaan.
 */
function stripSituation(text: string, context: AffiliateV2ValidatorContext): string {
  const pain = context.angle_card?.pain_point?.trim()
  if (!pain) return text
  return text.split(pain).join(' ').replace(/\s+/g, ' ')
}

const GREETING_PATTERN =
  /\b(halo|hai|hello|hey|assalamualaikum|perkenalkan|selamat\s+(pagi|siang|sore|malam|datang))\b/i

const SCARCITY_EXTRA = [
  'hari ini saja',
  'segera habis',
  'sisa sedikit',
  'tinggal sedikit',
  'stoknya terbatas',
  'waktu terbatas',
  'promo terbatas',
]

const TESTIMONIAL_PATTERN =
  /\b(aku|saya|gue|gw)\s+(sudah|udah|pernah|telah)?\s*(pakai|memakai|coba|mencoba|gunakan|menggunakan|rasakan|merasakan)\b|\bpengalaman\s+(aku|saya|pribadi)\b|\bmenurutku\b|\bsetelah\s+(aku|saya)\s+(pakai|coba)\b|\bsudah\s+kupakai\b/i

const CERTIFICATION_PATTERN = /\b(bpom|fda|halal|bersertifikat|tersertifikasi|sertifikasi)\b/i

const PRICE_PATTERN =
  /\b(rp|rupiah|ribu|juta|diskon|promo|cashback|gratis\s+ongkir|potongan\s+harga|harga\s+(spesial|promo|cuma|hanya))\b/i

/** Angka digit dalam teks, dinormalisasi tanpa pemisah ribuan/desimal. */
function extractNumbers(text: string): string[] {
  const found = String(text || '').match(/\d[\d.,]*/g) ?? []
  return found.map((value) => value.replace(/[.,]/g, '').replace(/^0+(?=\d)/, ''))
}

const NUMBER_WORD_UNITS =
  /\b(satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas)\s+(hari|minggu|bulan|jam|menit|kg|gram|cm|ml|liter|kali|persen|ribu|juta)\b/gi

function confirmedFactsText(sheet: AffiliateV2ValidatorTruthSheet, now: Date): string {
  const parts = [
    sheet.product_name,
    sheet.short_name,
    sheet.selected_variant,
    ...sheet.visible_features,
    ...sheet.user_claims,
  ]
  if (affiliateV2PriceMentionAllowed(sheet, now)) {
    parts.push(sheet.price_text, sheet.promo_text)
  }
  return normalize(parts.filter(Boolean).join(' '))
}

function checkClaims(
  rawText: string,
  field: 'dialog' | 'caption',
  context: AffiliateV2ValidatorContext,
  failures: AffiliateV2ValidatorFailure[],
): void {
  const sheet = context.truth_sheet
  const now = context.now ?? new Date()
  const text = stripSituation(rawText, context)
  const lowered = normalize(text)
  const add = (code: AffiliateV2ValidatorFailureCode, message: string, detail?: string) =>
    failures.push({ code, message, field, detail })

  // Kelangkaan selalu gagal, di dialog maupun caption.
  const scarcity =
    affiliateV2CtaForbiddenPhraseIn(text) ??
    SCARCITY_EXTRA.find((phrase) => lowered.includes(phrase)) ??
    null
  if (scarcity) {
    add('KELANGKAAN_TERDETEKSI', `Frasa kelangkaan "${scarcity}" tidak boleh disebut.`, scarcity)
  }

  // Lapis 1: anti-overclaim lama sebagai pemblokir. Sertifikasi yang ada di
  // klaim user terkonfirmasi adalah pengecualian resmi Paket 2; diskon dan
  // garansi yang memang terkonfirmasi di truth sheet juga bukan karangan.
  const overclaimLabels = deteksiOverclaimDenganProduk([text], sheet.user_claims.join(' '))
  for (const label of overclaimLabels) {
    if (label === 'diskon karangan' && affiliateV2PriceMentionAllowed(sheet, now)) continue
    if (
      label === 'dijamin/garansi' &&
      /\b(garansi|jaminan)\b/i.test(sheet.user_claims.join(' '))
    ) {
      continue
    }
    add('OVERCLAIM', `Klaim berlebihan terdeteksi: ${label}.`, label)
  }

  // Lapis 2a: kata terlarang global Paket 2. Negasi superlatif bukan klaim,
  // mengikuti pengecualian validator lama.
  const withoutNegatedSuperlative = lowered.replace(
    /\b(bukan|tidak|nggak|enggak|tak)\b[^.!?\n]{0,40}?\bpaling\s+\w+/gi,
    ' ',
  )
  for (const phrase of AFFILIATE_V2_GLOBAL_FORBIDDEN_CLAIMS) {
    if (phrase === 'stok terbatas' || phrase === 'promo hari ini saja') continue
    const pattern = new RegExp(
      `\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`,
      'i',
    )
    if (pattern.test(withoutNegatedSuperlative)) {
      add('KLAIM_GLOBAL_TERLARANG', `Kata klaim terlarang "${phrase}" tidak boleh disebut.`, phrase)
    }
  }

  // Lapis 2b: aturan kategori. Frasa yang dilarang tanpa bukti user hanya
  // lolos bila memang tertulis di fitur terlihat atau klaim terkonfirmasi.
  const evidence = normalize([...sheet.visible_features, ...sheet.user_claims].join(' '))
  const rules = affiliateV2ClaimRulesFor(sheet.category)
  for (const phrase of rules.forbiddenWithoutUserEvidence) {
    const needle = normalize(phrase)
    if (!needle || needle.includes('/')) continue
    if (lowered.includes(needle) && !evidence.includes(needle)) {
      add(
        'KLAIM_KATEGORI_TERLARANG',
        `Klaim "${phrase}" dilarang untuk kategori ini tanpa bukti di truth sheet.`,
        phrase,
      )
    }
  }

  // Klaim yang user sendiri larang di truth sheet tidak pernah lolos.
  for (const phrase of sheet.forbidden_claims) {
    const needle = normalize(phrase)
    if (needle && lowered.includes(needle)) {
      add('KLAIM_DILARANG_TRUTH_SHEET', `Klaim "${phrase}" dilarang di truth sheet.`, phrase)
    }
  }

  // Lapis 3: pencocokan fakta semantik.
  if (CERTIFICATION_PATTERN.test(text) && !affiliateV2CertificationClaimAllowed(sheet, text)) {
    add(
      'SERTIFIKASI_TIDAK_TERKONFIRMASI',
      'Sertifikasi hanya boleh disebut bila ada di klaim user terkonfirmasi.',
    )
  }
  if (TESTIMONIAL_PATTERN.test(text) && !affiliateV2TestimonialAllowed(sheet)) {
    add(
      'TESTIMONI_TANPA_PERNYATAAN',
      'Bahasa testimoni hanya boleh dipakai bila user menyatakan sudah memakai produk.',
    )
  }
  if (PRICE_PATTERN.test(text) && !affiliateV2PriceMentionAllowed(sheet, now)) {
    const hasPriceText = Boolean(sheet.price_text || sheet.promo_text)
    if (hasPriceText && sheet.status !== 'draft') {
      add(
        'HARGA_KEDALUWARSA',
        'Konfirmasi harga/promo sudah kedaluwarsa; konfirmasi ulang sebelum menyebutnya.',
      )
    } else {
      add('HARGA_TIDAK_TERKONFIRMASI', 'Harga/promo tidak terkonfirmasi di truth sheet.')
    }
  }
  const facts = confirmedFactsText(sheet, now)
  const factNumbers = new Set(extractNumbers(facts))
  for (const number of extractNumbers(text)) {
    if (!factNumbers.has(number)) {
      add(
        'ANGKA_TIDAK_DIDUKUNG_FAKTA',
        `Angka ${number} tidak ada di fakta terkonfirmasi truth sheet.`,
        number,
      )
    }
  }
  for (const match of text.matchAll(NUMBER_WORD_UNITS)) {
    const phrase = normalize(match[0])
    if (!facts.includes(phrase)) {
      add(
        'ANGKA_TIDAK_DIDUKUNG_FAKTA',
        `Angka "${phrase}" tidak ada di fakta terkonfirmasi truth sheet.`,
        phrase,
      )
    }
  }
}

/**
 * Periksa caption dan hashtag dengan validator klaim yang sama seperti
 * dialog, termasuk sertifikasi, testimoni, kelangkaan, dan keranjang
 * platform lain. Dipakai gerbang utama dan mesin naskah.
 */
export function validateAffiliateV2CaptionAndHashtags(
  caption: string | undefined,
  hashtags: string[] | undefined,
  context: AffiliateV2ValidatorContext,
): AffiliateV2ValidatorFailure[] {
  const sheet = context.truth_sheet
  const failures: AffiliateV2ValidatorFailure[] = []
  const add = (
    code: AffiliateV2ValidatorFailureCode,
    message: string,
    field: AffiliateV2ValidatorFailure['field'] = 'dialog',
    detail?: string,
  ) => failures.push({ code, message, field, detail })
  if (caption) {
    const otherCartCaption = affiliateV2OtherPlatformCartPhrase(sheet.platform, caption)
    if (otherCartCaption) {
      add(
        'KERANJANG_PLATFORM_LAIN',
        `Frasa "${otherCartCaption}" milik platform lain tidak boleh muncul di caption.`,
        'caption',
        otherCartCaption,
      )
    }
    if (GREETING_PATTERN.test(caption)) {
      add('SAPAAN_TERDETEKSI', 'Caption tidak boleh membuka dengan sapaan.', 'caption')
    }
    checkClaims(caption, 'caption', context, failures)
  }

  if (hashtags?.length) {
    const joined = hashtags.join(' ')
    const claimLabels = deteksiOverclaimDenganProduk([joined], sheet.user_claims.join(' '))
    const globalHit = AFFILIATE_V2_GLOBAL_FORBIDDEN_CLAIMS.find((phrase) =>
      normalize(joined).includes(normalize(phrase).replace(/\s+/g, '')),
    )
    if (claimLabels.length || globalHit) {
      add(
        'HASHTAG_KLAIM',
        'Hashtag tidak boleh memuat klaim seperti terlaris atau terbaik.',
        'hashtags',
        claimLabels[0] ?? globalHit,
      )
    }
    const scarcity = affiliateV2CtaForbiddenPhraseIn(joined)
    if (scarcity) {
      add('KELANGKAAN_TERDETEKSI', 'Hashtag tidak boleh memuat frasa kelangkaan.', 'hashtags', scarcity)
    }
  }

  return failures
}

/**
 * Periksa satu naskah (dialog, caption, hashtag) terhadap truth sheet.
 * Inilah gerbang yang sama untuk hasil mesin dan suntingan user: CTA tidak
 * bisa disunting menjadi kalimat bebas karena keanggotaan bank diperiksa
 * persis kata demi kata.
 */
export function validateAffiliateV2Script(
  candidate: AffiliateV2ScriptCandidate,
  context: AffiliateV2ValidatorContext,
): AffiliateV2ValidatorReport {
  const sheet = context.truth_sheet
  const failures: AffiliateV2ValidatorFailure[] = []
  const dialog = String(candidate.dialog || '').trim()
  const wordCount = affiliateV2CountWords(dialog)
  const add = (
    code: AffiliateV2ValidatorFailureCode,
    message: string,
    field: AffiliateV2ValidatorFailure['field'] = 'dialog',
    detail?: string,
  ) => failures.push({ code, message, field, detail })

  if (sheet.status === 'draft') {
    add(
      'TRUTH_SHEET_BELUM_TERKONFIRMASI',
      'Ringkasan fakta produk belum dikonfirmasi user.',
    )
  }
  if (!dialog) {
    add('DIALOG_KOSONG', 'Dialog kosong.')
    return report(failures, wordCount)
  }
  if (wordCount < AFFILIATE_V2_DIALOG_MIN_WORDS || wordCount > AFFILIATE_V2_DIALOG_MAX_WORDS) {
    add(
      'KATA_DI_LUAR_RENTANG',
      `Dialog ${wordCount} kata, harus ${AFFILIATE_V2_DIALOG_MIN_WORDS}-${AFFILIATE_V2_DIALOG_MAX_WORDS} kata.`,
      'dialog',
      String(wordCount),
    )
  }
  if (candidate.hook && !dialog.startsWith(candidate.hook.trim())) {
    add('HOOK_TIDAK_PERTAMA', 'Hook harus menjadi kalimat pertama dialog.')
  }
  if (GREETING_PATTERN.test(dialog)) {
    add('SAPAAN_TERDETEKSI', 'Dialog tidak boleh membuka dengan sapaan.')
  }

  // CTA: tepat sekali, kalimat terakhir, anggota persis bank platform.
  const sentences = affiliateV2SplitSentences(dialog)
  const lastSentence = sentences[sentences.length - 1] ?? ''
  const bankOccurrences = AFFILIATE_V2_CTA_BANKS[sheet.platform].reduce(
    (total, sentence) => total + countOccurrences(dialog, sentence),
    0,
  )
  if (bankOccurrences > 1) {
    add('CTA_DOBEL', 'CTA bank muncul lebih dari sekali dalam dialog.')
  } else if (bankOccurrences === 1 && !affiliateV2IsBankCta(sheet.platform, lastSentence)) {
    add('CTA_TIDAK_TERAKHIR', 'CTA harus kalimat terakhir, tanpa kalimat sesudahnya.')
  } else if (bankOccurrences === 0) {
    if (/\bkeranjang\b/i.test(lastSentence)) {
      add('CTA_BUKAN_BANK', 'CTA harus persis kalimat bank platform campaign.')
    } else {
      add('CTA_TIDAK_ADA', 'Dialog tidak memuat CTA bank platform campaign.')
    }
  }
  if (candidate.cta && !affiliateV2IsBankCta(sheet.platform, candidate.cta)) {
    add('CTA_BUKAN_BANK', 'CTA harus persis kalimat bank platform campaign.')
  }

  const otherCartDialog = affiliateV2OtherPlatformCartPhrase(sheet.platform, dialog)
  if (otherCartDialog) {
    add(
      'KERANJANG_PLATFORM_LAIN',
      `Frasa "${otherCartDialog}" milik platform lain tidak boleh muncul.`,
      'dialog',
      otherCartDialog,
    )
  }

  // Nama produk maksimal sekali; sebutan pendek dihitung sesudah nama penuh
  // dikeluarkan agar tidak terhitung dobel.
  const loweredDialog = normalize(dialog)
  const fullName = normalize(sheet.product_name)
  const shortName = normalize(sheet.short_name)
  let nameCount = countOccurrences(loweredDialog, fullName)
  if (shortName && shortName !== fullName) {
    const withoutFull = fullName ? loweredDialog.split(fullName).join(' ') : loweredDialog
    nameCount += countOccurrences(withoutFull, shortName)
  }
  if (nameCount > 1) {
    add('NAMA_PRODUK_LEBIH_SEKALI', 'Nama produk disebut lebih dari sekali dalam dialog.')
  }

  checkClaims(dialog, 'dialog', context, failures)

  failures.push(...validateAffiliateV2CaptionAndHashtags(candidate.caption, candidate.hashtags, context))

  return report(failures, wordCount)
}

// ─── Tokenisasi dan kemiripan narasi ─────────────────────────────────────
// Daftar kata henti tetap berversi (desain Paket 6): mengubah daftar berarti
// menaikkan AFFILIATE_V2_STOPWORDS_VERSION.
const STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'untuk', 'dengan', 'pada',
  'adalah', 'jadi', 'juga', 'sudah', 'akan', 'bisa', 'ada', 'tidak', 'nggak',
  'ya', 'yuk', 'aja', 'saja', 'dulu', 'lagi', 'pas', 'saat', 'kalau', 'karena',
  'tapi', 'atau', 'dalam', 'buat', 'biar', 'lebih', 'sangat', 'sekali',
  'banget', 'dong', 'sih', 'kok', 'nih', 'tuh', 'kan', 'loh', 'deh', 'pun',
  'per', 'para', 'tiap', 'setiap', 'aku', 'saya', 'kamu', 'dia', 'kami',
  'kita', 'mereka', 'nya', 'kok', 'sama', 'kayak', 'seperti', 'kalau',
  'habis', 'terus', 'lalu', 'kemudian', 'sambil', 'tanpa', 'antara', 'oleh',
])

/** Stemming ringan tetap: buang imbuhan umum bila sisa kata cukup panjang. */
function stemLight(token: string): string {
  let word = token
  for (const suffix of ['nya', 'lah', 'kah', 'kan', 'an', 'i']) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      word = word.slice(0, -suffix.length)
      break
    }
  }
  for (const prefix of ['meng', 'meny', 'men', 'mem', 'me', 'ber', 'ter', 'per', 'pe', 'di', 'ke', 'se']) {
    if (word.startsWith(prefix) && word.length - prefix.length >= 3) {
      word = word.slice(prefix.length)
      break
    }
  }
  return word
}

/**
 * Token narasi untuk kemiripan: huruf kecil, tanda baca dibuang, kata henti
 * dibuang, imbuhan umum distem ringan. Nama produk dan CTA dikeluarkan
 * pemanggil sebelum tokenisasi.
 */
export function affiliateV2NarrationTokens(text: string): Set<string> {
  const tokens = normalize(text)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token && !STOPWORDS.has(token))
    .map(stemLight)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token))
  return new Set(tokens)
}

function narrationText(
  candidate: AffiliateV2ScriptCandidate,
  sheet: AffiliateV2ValidatorTruthSheet,
): string {
  let text = candidate.dialog
  // CTA dikeluarkan: kalimat bank yang sama bukan kemiripan narasi.
  for (const sentence of AFFILIATE_V2_CTA_BANKS[sheet.platform]) {
    text = text.split(sentence).join(' ')
  }
  // Nama produk dikeluarkan dengan alasan yang sama.
  for (const name of [sheet.product_name, sheet.short_name]) {
    if (name?.trim()) text = text.split(name.trim()).join(' ')
  }
  return text
}

/** Kemiripan narasi dua dialog: irisan token unik dibagi gabungan token unik. */
export function affiliateV2NarrationSimilarity(
  a: AffiliateV2ScriptCandidate,
  b: AffiliateV2ScriptCandidate,
  sheet: AffiliateV2ValidatorTruthSheet,
): number {
  const tokensA = affiliateV2NarrationTokens(narrationText(a, sheet))
  const tokensB = affiliateV2NarrationTokens(narrationText(b, sheet))
  if (tokensA.size === 0 || tokensB.size === 0) return 0
  let intersection = 0
  for (const token of tokensA) if (tokensB.has(token)) intersection++
  return intersection / (tokensA.size + tokensB.size - intersection)
}

function hookTokens(hook: string): string[] {
  return normalize(hook)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/** Jarak sunting token; hook identik atau beda satu kata berjarak <= 1. */
function tokenEditDistance(a: string[], b: string[]): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 0; j <= b.length; j++) rows[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
  }
  return rows[a.length][b.length]
}

export interface AffiliateV2BatchValidatorContext extends AffiliateV2ValidatorContext {
  angle_cards?: AffiliateV2AngleCard[]
}

/**
 * Periksa keunikan satu batch: hook tidak identik/beda satu kata, kemiripan
 * narasi di bawah 55 persen, dan aturan kartu angle Paket 5 diperiksa ulang
 * sebagai pagar terakhir sebelum saldo.
 */
export function validateAffiliateV2ScriptBatchUniqueness(
  candidates: AffiliateV2ScriptCandidate[],
  context: AffiliateV2BatchValidatorContext,
): AffiliateV2ValidatorFailure[] {
  const failures: AffiliateV2ValidatorFailure[] = []
  const hooks = candidates.map(
    (candidate) => candidate.hook ?? affiliateV2SplitSentences(candidate.dialog)[0] ?? '',
  )
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      if (tokenEditDistance(hookTokens(hooks[i]), hookTokens(hooks[j])) <= 1) {
        failures.push({
          code: 'HOOK_MIRIP',
          message: `Hook video ${i + 1} dan ${j + 1} sama atau hanya beda satu kata.`,
          field: 'batch',
          detail: `${i},${j}`,
        })
      }
      const similarity = affiliateV2NarrationSimilarity(
        candidates[i],
        candidates[j],
        context.truth_sheet,
      )
      if (similarity >= AFFILIATE_V2_NARRATION_SIMILARITY_LIMIT) {
        failures.push({
          code: 'NARASI_TERLALU_MIRIP',
          message: `Narasi video ${i + 1} dan ${j + 1} mirip ${Math.round(similarity * 100)} persen, harus di bawah 55 persen.`,
          field: 'batch',
          detail: `${i},${j}`,
        })
      }
    }
  }

  const cards = context.angle_cards ?? []
  if (cards.length) {
    const backgrounds = cards.map((card) => card.background)
    if (new Set(backgrounds).size !== backgrounds.length) {
      failures.push({
        code: 'ANGLE_TIDAK_UNIK',
        message: 'Background antarvideo dalam batch harus berbeda semua.',
        field: 'batch',
        detail: 'background',
      })
    }
    const pairs = cards.map((card) => `${card.hook_type}|${card.pain_point}`)
    if (new Set(pairs).size !== pairs.length) {
      failures.push({
        code: 'ANGLE_TIDAK_UNIK',
        message: 'Pasangan jenis hook dan pain point tidak boleh berulang.',
        field: 'batch',
        detail: 'hook_pain',
      })
    }
    const actionBackground = cards.map((card) => `${card.action}|${card.background}`)
    if (new Set(actionBackground).size !== actionBackground.length) {
      failures.push({
        code: 'ANGLE_TIDAK_UNIK',
        message: 'Pasangan aksi dan background tidak boleh berulang.',
        field: 'batch',
        detail: 'action_background',
      })
    }
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        if (cards[i].hook_type === cards[j].hook_type && j - i < AFFILIATE_V2_HOOK_MIN_SPACING) {
          failures.push({
            code: 'ANGLE_TIDAK_UNIK',
            message: `Jenis hook yang sama pada video ${i + 1} dan ${j + 1} berjarak kurang dari ${AFFILIATE_V2_HOOK_MIN_SPACING} video.`,
            field: 'batch',
            detail: `${i},${j}`,
          })
        }
      }
    }
  }
  return failures
}
