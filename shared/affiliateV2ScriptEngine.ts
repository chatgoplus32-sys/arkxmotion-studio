// ─── Mesin naskah deterministik Affiliate Automation V2 (Fase 1 Paket 6) ─
// Template slot deterministik dari seed kartu angle, tanpa model bahasa:
// dialog yang harus persis kata demi kata tidak boleh bergantung improvisasi
// model. Pola tidak pernah memuat angka, harga, sertifikasi, atau superlatif;
// slot fakta adalah satu-satunya jalan hal itu masuk, dan slot hanya membaca
// truth sheet terkonfirmasi. Setiap kandidat kombinasi melewati validator
// satu gerbang sebelum dipilih; percobaan berikutnya memilih kombinasi lolos
// berikutnya, semuanya sebelum saldo disentuh.
import {
  AFFILIATE_V2_CAMERA_LABELS,
  type AffiliateV2AngleCard,
} from './affiliateV2AnglePlanner.js'
import { affiliateV2CtaAt } from './affiliateV2CtaBank.js'
import type { AffiliateV2Style } from './affiliateV2Styles.js'
import {
  affiliateV2ModeVoice,
  affiliateV2StyleCard,
  type AffiliateV2HookType,
  type AffiliateV2VisibleMode,
} from './affiliateV2StyleCards.js'
import {
  affiliateV2PriceMentionAllowed,
  affiliateV2TestimonialAllowed,
  type AffiliateV2Category,
} from './affiliateV2TruthSheet.js'
import {
  affiliateV2CountWords,
  validateAffiliateV2CaptionAndHashtags,
  validateAffiliateV2Script,
  type AffiliateV2ValidatorReport,
  type AffiliateV2ValidatorTruthSheet,
} from './affiliateV2Validator.js'

export const AFFILIATE_V2_SCRIPT_ENGINE_VERSION = 1
export const AFFILIATE_V2_PROMPT_SCHEMA_VERSION = 1
export const AFFILIATE_V2_HASHTAG_BANK_VERSION = 1
/** Batas percobaan varian pola per video sebelum batch ditolak. */
export const AFFILIATE_V2_SCRIPT_MAX_ATTEMPTS_PER_VIDEO = 50

// ─── Pola hook per jenis hook ────────────────────────────────────────────
// Pola dasar dipakai bersama enam gaya; kartu gaya menyaring jenis yang
// cocok. Slot {momen} dari kartu angle, {produk} sebutan produk truth sheet.
const HOOK_PATTERNS: Record<AffiliateV2HookType, string[]> = {
  pertanyaan_penasaran: [
    'Kenapa detail kecil ini sering kelewat pas memilih?',
    'Sudah perhatikan bagian ini dari dekat belum?',
    'Kenapa urutannya ternyata nggak bisa asal dibalik?',
    '{produk}, bagian mana yang baru kelihatan belakangan?',
    'Buat {momen}, sudah cek detailnya belum?',
    '{produk}, detailnya sudah pernah dilihat sedekat ini?',
    'Detail ini sudah kelihatan belum?',
    'Kenapa bagian ini sering kelewat?',
  ],
  pernyataan_greget: [
    'Detail sekecil ini ternyata ngaruh ke rasa pakainya.',
    'Lihat dari dekat, bedanya langsung kelihatan jelas.',
    'Bagian ini yang sering bikin orang berhenti scroll.',
    '{produk} ini kecil-kecil fungsinya terasa pas dipakai.',
    'Buat {momen}, detail ini terasa membantu.',
    '{produk} ini detailnya nggak sekadar pajangan.',
    'Detailnya kecil, efeknya terasa.',
    'Bagian ini yang bikin beda.',
  ],
  pengakuan_nyesel: [
    'Sering nyesel karena baru tahu cara ini belakangan.',
    'Dulu ribet sendiri, ternyata caranya sesederhana ini.',
    'Baru sadar, selama ini urutannya kebalik terus.',
    'Buat {momen}, dulu sering asal pilih saja.',
    'Nyeselnya, detail ini baru kelihatan sekarang.',
    '{produk}, ternyata yang kelewat justru bagian ini.',
    'Nyesel baru tahu sekarang.',
    'Dulu asal pilih, sekarang beda.',
  ],
  larangan: [
    'Jangan asal pilih sebelum lihat detail yang ini.',
    'Jangan cuma lihat dari jauh, cek dekatnya dulu.',
    'Jangan buru-buru checkout sebelum perhatikan bagian ini.',
    'Buat {momen}, jangan sampai salah urutan pakai.',
    'Jangan abaikan detail kecil {produk} yang ini.',
    '{produk}, jangan dinilai dari fotonya saja.',
    'Jangan asal pilih dulu.',
    'Jangan lewatkan detail ini.',
  ],
  tantangan: [
    'Coba perhatikan detailnya, ketemu bedanya nggak?',
    'Bisa tebak bagian mana yang sering kelewat?',
    'Coba pakai urutan ini, terasa beda nggak?',
    'Buat {momen}, berani coba cara ini?',
    'Tantangannya sederhana, cek detail {produk} dari dekat.',
    '{produk}, coba lihat sisi ini dulu.',
    'Coba cek detailnya sendiri.',
    'Berani coba urutan ini?',
  ],
  perbandingan: [
    'Dibanding asal pilih, cara ini lebih terarah.',
    'Beda cara pilih, beda juga rasa pakainya.',
    'Kelihatannya mirip, detailnya ternyata nggak sama.',
    'Buat {momen}, pilihan detailnya terasa beda.',
    '{produk} ini beda, bagian ini sering kelewat.',
    '{produk}, bandingkan detailnya dari dekat dulu.',
    'Detailnya beda dari biasanya.',
    'Cara pilihnya terasa beda.',
  ],
  angka_alasan: [
    'Alasan memilihnya kelihatan dari detail kecil ini.',
    'Beberapa detailnya bisa dicek langsung dari dekat.',
    'Detailnya bukan cuma satu, cek semuanya pelan-pelan.',
    'Buat {momen}, alasannya ada di bagian ini.',
    '{produk}, yang bikin kepikiran detail-detail kecilnya.',
    '{produk}, detail pendukungnya kelihatan rapi.',
    'Alasannya ada di detailnya.',
    'Detail pendukungnya kelihatan jelas.',
  ],
  situasi_relatable: [
    'Lagi {momen}, hal kecil begini sering ngerepotin.',
    'Pernah nggak, lagi siap-siap malah ada aja kendalanya?',
    'Rutinitas yang berantakan sering mulai dari hal kecil.',
    'Buat {momen}, yang dicari biasanya yang praktis.',
    'Momen kayak gini, {produk} terasa nggak ribet.',
    '{produk} ini kepakai banget buat momen harian.',
    'Momen harian sering begini.',
    'Ribetnya mulai dari sini.',
  ],
  mitos: [
    'Katanya detail kecil nggak ngaruh, ternyata beda.',
    'Mitosnya harus ribet, padahal caranya sederhana.',
    'Sering dikira sama saja, detailnya ternyata beda.',
    'Buat {momen}, anggapan lamanya perlu dicek lagi.',
    '{produk} ini kelihatan sederhana, ternyata nggak asal.',
    '{produk}, anggapan soal detailnya ternyata keliru.',
    'Katanya sama, ternyata beda.',
    'Anggapan lamanya ternyata keliru.',
  ],
  rahasia_kecil: [
    'Ada detail kecil yang jarang ditunjukin dari dekat.',
    'Bagian ini diam-diam yang bikin terasa beda.',
    'Rahasia kecilnya ada di cara pakainya.',
    'Buat {momen}, trik kecilnya ada di urutan ini.',
    '{produk}, yang jarang kelihatan justru bagian pentingnya.',
    '{produk}, ada sisi yang jarang kelihatan di foto.',
    'Ada trik kecilnya di sini.',
    'Detail kecilnya jarang kelihatan.',
  ],
}

// ─── Pola isi per gaya ───────────────────────────────────────────────────
// Satu keunggulan utama per video dari slot {unggul}: fitur terlihat atau
// klaim user terkonfirmasi, bergilir antarvideo dalam batch.
const BODY_PATTERNS: Record<AffiliateV2Style, string[]> = {
  review_kamera: [
    '{produk} ini {unggul}, kelihatan jelas dari dekat.',
    'Dari dekat, {produk} ini {unggul}, terasa bedanya.',
    'Detailnya, {unggul}, jadi enak ditunjukin langsung.',
    'Yang terasa pas dipegang, {unggul}.',
    'Buat {momen}, {unggul} itu membantu banget.',
    '{unggul}, makanya detail ini layak dicek.',
    'Kesan pertamanya sederhana, {unggul}.',
    '{produk} ini pas dilihat dekat-dekat, {unggul}.',
    '{produk} ini {unggul}.',
    '{unggul}, terasa pas dipegang.',
    'Detail {produk} ini, {unggul}.',
  ],
  pov_pakai: [
    'Pas dipakai, {unggul}, terasa dari gerakan pertama.',
    'Dari sudut pandang pemakai, {produk} ini {unggul}.',
    '{produk} ini {unggul} pas mulai dipakai.',
    'Buat {momen}, {unggul} bikin urutannya enak.',
    'Tangannya tinggal mengikuti alur, {unggul}.',
    'Sekali pegang langsung terasa, {unggul}.',
    '{unggul}, jadi nggak perlu ribet menyesuaikan.',
    'Alur pakai {produk} ini pelan saja, {unggul}.',
    '{produk} ini {unggul}.',
    '{unggul}, alurnya terasa enak.',
    'Dipakai pelan-pelan, {unggul}.',
  ],
  storytelling: [
    'Awalnya ribet, lalu {produk} ini {unggul}.',
    'Pelan-pelan ketemu caranya pakai {produk}, {unggul}.',
    'Buat {momen}, {unggul} bikin suasana lebih tenang.',
    'Ceritanya sederhana, {unggul} dan detailnya membantu.',
    'Dulu asal jalan, sekarang urutannya lebih jelas, {unggul}.',
    'Yang berubah bukan rutinitasnya, tapi {unggul}.',
    '{unggul}, jadi momennya terasa lebih ringan.',
    'Pakai {produk} ini, dari ribet jadi teratur, {unggul}.',
    '{produk} ini {unggul}.',
    '{unggul}, ceritanya jadi ringan.',
    'Rutinitasnya berubah pelan, {unggul}.',
  ],
  unboxing: [
    'Pas kotaknya dibuka, {unggul} langsung kelihatan.',
    'Isi {produk} ini dikeluarkan pelan-pelan, {unggul}.',
    '{produk} ini {unggul} sejak pertama dikeluarkan.',
    'Kesan pertamanya sederhana, {unggul}.',
    'Buat {momen}, {unggul} itu yang dicari.',
    'Detailnya dicek satu-satu, {unggul}.',
    '{unggul}, kelihatan sebelum mulai dipakai.',
    '{produk} ini dari luar sampai isinya, {unggul}.',
    '{produk} ini {unggul}.',
    '{unggul}, isinya terasa rapi.',
    'Baru dibuka saja, {unggul}.',
  ],
  demo_cara_pakai: [
    'Langkah pakai {produk} ini pelan saja, {unggul}.',
    'Mulai dari bagian ini, {unggul}.',
    '{produk} ini {unggul}, urutannya gampang diikuti.',
    'Buat {momen}, {unggul} bikin langkahnya jelas.',
    'Perhatikan gerakannya, {unggul}.',
    'Gerakannya diulang pelan, {unggul}.',
    '{unggul}, jadi cara pakainya gampang dipahami.',
    'Urutan pakai {produk} ditunjukin jelas, {unggul}.',
    '{produk} ini {unggul}.',
    '{unggul}, langkahnya terasa jelas.',
    'Diikuti pelan-pelan, {unggul}.',
  ],
  racun_live: [
    'Lihat ini, {unggul}, detailnya nggak main-main.',
    '{produk} ini {unggul}, wajib dicek dari dekat.',
    'Buat {momen}, {unggul} itu nilai plusnya.',
    'Fokus ke detail {produk} ini, {unggul}.',
    'Yang bikin greget, {unggul} kelihatan jelas.',
    '{unggul}, makanya detail ini ditunjukin terus.',
    'Cek sisi ini, {unggul}, bedanya terasa.',
    'Detail {produk} ini ditunjukin dekat, {unggul}.',
    '{produk} ini {unggul}.',
    '{unggul}, gregetnya di situ.',
    'Lihat dekat-dekat, {unggul}.',
  ],
}

/** Pola testimoni: hanya storytelling dan hanya bila user sudah memakai. */
const TESTIMONIAL_BODY_PATTERNS = [
  'Aku sudah pakai sendiri, {unggul} terasa membantu.',
  'Pengalaman aku, {produk} ini {unggul}.',
]

const CLOSING_PATTERNS = [
  '',
  'Cek detailnya pelan-pelan.',
  'Buat harian terasa pas.',
  'Detailnya dicek sendiri saja.',
  'Rutinitasnya tetap terasa ringan.',
  '{produk} ini cek detailnya dulu.',
  'Buat {momen}, ini terasa pas.',
  'Detailnya silakan dicek sendiri pelan-pelan.',
  'Momennya sederhana, caranya juga nggak ribet.',
  'Buat rutinitas harian, ini gampang diingat.',
  'Lihat detailnya sekali lagi dari dekat.',
  '{produk} ini silakan dicek detailnya pelan-pelan.',
]

// ─── Caption dan hashtag ─────────────────────────────────────────────────
const CAPTION_PATTERNS = [
  'Buat {momen}, {produk} ini {unggul}. {cta} Konten afiliasi #ad',
  '{produk} buat {momen}: {unggul}. {cta} Disclosure afiliasi #ad',
  'Lagi {momen}? Lihat {produk} ini, {unggul}. {cta} Konten afiliasi #ad',
  'Detail {produk} yang kelihatan dari dekat: {unggul}. {cta} Disclosure afiliasi #ad',
]

export const AFFILIATE_V2_HASHTAG_BANKS: Record<AffiliateV2Category, readonly string[]> = {
  fashion: ['#OOTD', '#FashionIndonesia', '#StyleHarian', '#OutfitHarian', '#GayaSantai'],
  skincare_beauty: ['#SkincareRoutine', '#PerawatanKulit', '#RutinitasPagi', '#BeautyHarian', '#KulitSehat'],
  makanan_minuman: ['#KulinerIndonesia', '#CamilanHarian', '#BekalPraktis', '#MenuRumahan', '#JajanEnak'],
  home_living: ['#HomeLiving', '#PerlengkapanRumah', '#RumahRapi', '#DapurPraktis', '#KosNyaman'],
  gadget_elektronik: ['#GadgetIndonesia', '#AksesorisHP', '#MejaKerja', '#GadgetHarian', '#SetupKerja'],
  ibu_bayi: ['#PerlengkapanBayi', '#IbuDanAnak', '#ParentingHarian', '#KebutuhanBayi', '#KeluargaIndonesia'],
  kesehatan: ['#HidupSehat', '#RutinitasSehat', '#AktivitasHarian', '#GayaHidupSehat', '#SehatSetiapHari'],
  lainnya: ['#RekomendasiProduk', '#BelanjaOnline', '#ProdukHarian', '#CekDetailnya', '#PilihanHarian'],
}

const PLATFORM_HASHTAGS = { tiktok: '#TikTokShop', shopee: '#ShopeeIndonesia' } as const

// ─── Prompt terstruktur berversi ─────────────────────────────────────────
export interface AffiliateV2PromptJson {
  schema_version: number
  style: AffiliateV2Style
  visible_mode: AffiliateV2VisibleMode
  staging: string
  background: string
  action: string
  camera: string
  composition: string
  voice: string
  emotion: string
  outfit_light: string
  selected_variant: string
  duration_sec: number
  aspect_ratio: string
  dialog_locked: string
  anti: string[]
}

export interface AffiliateV2GeneratedScript {
  dialog: string
  hook: string
  body: string
  cta: string
  caption: string
  hashtags: string[]
  prompt_json: AffiliateV2PromptJson
  validator_report: AffiliateV2ValidatorReport
  /** Keunggulan utama yang dipakai video ini, dari truth sheet. */
  advantage_used: string
  /** Indeks pola terpilih, agar batch berikutnya menghindari pengulangan. */
  pattern_indices: { hook: number; body: number; closing: number }
  versions: {
    script_engine: number
    prompt_schema: number
    hashtag_bank: number
  }
}

export type AffiliateV2ScriptEngineResult =
  | { ok: true; script: AffiliateV2GeneratedScript }
  | { ok: false; code: 'KOMBINASI_NASKAH_HABIS'; message: string; suggestion: string }

export interface AffiliateV2ScriptEngineInput {
  truth_sheet: AffiliateV2ValidatorTruthSheet
  style: AffiliateV2Style
  mode?: AffiliateV2VisibleMode
  angle_card: AffiliateV2AngleCard
  /** Percobaan varian ke-n; kombinasi lolos dipilih berurutan deterministik. */
  attempt?: number
  /** Geseran rotasi keunggulan utama dalam batch. */
  advantage_offset?: number
  /** Pola yang sudah dipakai video sebelumnya dalam batch yang sama. */
  avoid_patterns?: {
    hook_type: AffiliateV2HookType
    hook: number
    body: number
    closing: number
  }[]
  now?: Date
}

function hashSeed(seed: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

function fill(pattern: string, slots: Record<string, string>): string {
  const rendered = pattern.replace(/\{(momen|produk|unggul|harga|cta)\}/g, (_, key: string) =>
    slots[key] ?? '',
  )
  return capitalize(rendered.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim())
}

/** Sebutan produk untuk dialog: nama pendek untuk nama yang panjang. */
export function affiliateV2DisplayName(sheet: AffiliateV2ValidatorTruthSheet): string {
  const full = sheet.product_name.trim()
  const short = sheet.short_name.trim()
  if (short && (affiliateV2CountWords(full) > 3 || short.length < full.length)) return short
  return full
}

/**
 * Daftar keunggulan yang bisa masuk slot isi: fitur terlihat lalu klaim user
 * terkonfirmasi, dibatasi panjangnya agar anggaran kata tidak jebol.
 */
export function affiliateV2AdvantagePool(sheet: AffiliateV2ValidatorTruthSheet): string[] {
  const pool = [...sheet.visible_features, ...sheet.user_claims]
    .map((entry) => entry.trim().replace(/[.!?]+$/, ''))
    .filter((entry) => entry && affiliateV2CountWords(entry) <= 8)
  return [...new Set(pool)]
}

function buildCaptionAndHashtags(
  input: AffiliateV2ScriptEngineInput,
  slots: Record<string, string>,
  cta: string,
): { caption: string; hashtags: string[] } {
  const sheet = input.truth_sheet
  const card = input.angle_card
  const pattern =
    CAPTION_PATTERNS[hashSeed(`${card.seed}:caption`) % CAPTION_PATTERNS.length]
  // CTA caption dari bank platform yang sama, digeser dari CTA dialog.
  const captionCta = affiliateV2CtaAt(sheet.platform, card.cta_index + 3)
  const caption = fill(pattern, { ...slots, cta: captionCta })
  void cta
  const bank = AFFILIATE_V2_HASHTAG_BANKS[sheet.category]
  const hashtags: string[] = []
  for (let i = 0; i < 4; i++) hashtags.push(bank[(card.index + i) % bank.length])
  hashtags.push(PLATFORM_HASHTAGS[sheet.platform])
  return { caption, hashtags }
}

function buildPromptJson(
  input: AffiliateV2ScriptEngineInput,
  mode: AffiliateV2VisibleMode,
  dialog: string,
): AffiliateV2PromptJson {
  const card = affiliateV2StyleCard(input.style)
  const angle = input.angle_card
  return {
    schema_version: AFFILIATE_V2_PROMPT_SCHEMA_VERSION,
    style: input.style,
    visible_mode: mode,
    staging: card.staging_by_mode[mode] ?? '',
    background: angle.background,
    action: angle.action,
    camera: AFFILIATE_V2_CAMERA_LABELS[angle.camera],
    composition:
      'Produk dan subjek di zona aman tengah frame vertikal, jauh dari tepi atas dan bawah tempat teks platform, produk terlihat sejak frame pertama.',
    voice: card.voice_by_mode[mode] ?? affiliateV2ModeVoice(mode),
    emotion: angle.emotion,
    outfit_light: angle.outfit_light,
    selected_variant: input.truth_sheet.selected_variant,
    duration_sec: 15,
    aspect_ratio: '9:16',
    dialog_locked: dialog,
    anti: [
      ...card.forbidden_actions,
      'jangan mengubah dialog terkunci',
      'tanpa sapaan pembuka',
      'tanpa merek lain',
      'tanpa teks terbaca di latar',
      'tanpa kalimat sesudah CTA',
    ],
  }
}

/**
 * Hasilkan satu naskah dari kartu angle dan truth sheet terkonfirmasi.
 * Kombinasi pola diurutkan deterministik dari seed video dengan target
 * 23-24 kata lebih dulu; percobaan ke-n mengambil kombinasi lolos validator
 * ke-n, jadi layanan batch bisa mencoba varian berikutnya bila keunikan
 * batch gagal, maksimal 50 percobaan sebelum saldo disentuh.
 */
export function generateAffiliateV2Script(
  input: AffiliateV2ScriptEngineInput,
): AffiliateV2ScriptEngineResult {
  const sheet = input.truth_sheet
  const angle = input.angle_card
  const card = affiliateV2StyleCard(input.style)
  const mode = input.mode ?? card.default_mode
  const attempt = input.attempt ?? 0
  const now = input.now ?? new Date()

  const advantages = affiliateV2AdvantagePool(sheet)
  const advantage = advantages.length
    ? advantages[((input.advantage_offset ?? angle.index) % advantages.length + advantages.length) % advantages.length]
    : 'detailnya bisa dicek dari dekat'
  const slots: Record<string, string> = {
    momen: angle.pain_point.trim(),
    produk: affiliateV2DisplayName(sheet),
    unggul: advantage,
  }
  const cta = affiliateV2CtaAt(sheet.platform, angle.cta_index)
  const { caption, hashtags } = buildCaptionAndHashtags(input, slots, cta)
  // Caption dan hashtag sama untuk semua kombinasi video ini; periksa sekali
  // di depan agar kombinasi dialog tidak memvalidasi ulang hal yang sama.
  const captionFailures = validateAffiliateV2CaptionAndHashtags(caption, hashtags, {
    truth_sheet: sheet,
    angle_card: angle,
    now,
  })
  if (captionFailures.length) {
    return {
      ok: false,
      code: 'KOMBINASI_NASKAH_HABIS',
      message: 'Caption hasil mesin tidak lolos validator klaim.',
      suggestion:
        'Periksa ringkasan produk (fitur dan klaim) lalu coba lagi. Saldo tidak terpakai.',
    }
  }

  const bodyPatterns = [...BODY_PATTERNS[input.style]]
  if (input.style === 'storytelling' && affiliateV2TestimonialAllowed(sheet)) {
    bodyPatterns.push(...TESTIMONIAL_BODY_PATTERNS)
  }
  const closingPatterns = [...CLOSING_PATTERNS]
  if (affiliateV2PriceMentionAllowed(sheet, now)) {
    if (sheet.promo_text.trim()) {
      closingPatterns.push('Sedang ada {harga} untuk varian ini.')
    }
    if (sheet.price_text.trim()) {
      closingPatterns.push('Harganya {harga} untuk varian ini.')
    }
  }

  interface Combination {
    hook: string
    body: string
    closing: string
    tier: number
    order: number
    hookIndex: number
    bodyIndex: number
    closingIndex: number
  }
  const displayName = slots.produk.toLowerCase()
  const combinations: Combination[] = []
  HOOK_PATTERNS[angle.hook_type].forEach((hookPattern, hookIndex) => {
    const hook = fill(hookPattern, slots)
    bodyPatterns.forEach((bodyPattern, bodyIndex) => {
      const body = fill(bodyPattern, slots)
      closingPatterns.forEach((closingPattern, closingIndex) => {
        const closingSlots = { ...slots }
        if (closingPattern.includes('{harga}')) {
          closingSlots.harga = closingPattern.startsWith('Sedang ada')
            ? sheet.promo_text.trim()
            : sheet.price_text.trim()
        }
        const closing = fill(closingPattern, closingSlots)
        const total =
          affiliateV2CountWords(hook) +
          affiliateV2CountWords(body) +
          affiliateV2CountWords(closing) +
          affiliateV2CountWords(cta)
        const tier =
          total >= 23 && total <= 24
            ? 0
            : total === 22 || total === 25
              ? 1
              : total === 21
                ? 2
                : total === 20 || total === 26
                  ? 3
                  : 4
        if (tier > 3) return
        // Nama produk disebut tepat sekali dalam dialog: maksimal sekali
        // menurut validator, dan minimal sekali agar produknya dikenal.
        const nameOccurrences = `${hook} ${body} ${closing}`
          .toLowerCase()
          .split(displayName).length - 1
        if (nameOccurrences !== 1) return
        combinations.push({
          hook,
          body,
          closing,
          tier,
          hookIndex,
          bodyIndex,
          closingIndex,
          order: hashSeed(
            `${angle.seed}:${input.style}:${hookIndex}:${bodyIndex}:${closingIndex}:${advantage}`,
          ),
        })
      })
    })
  })
  // Urutan percobaan dibuat beragam secara rakus: kombinasi berikutnya
  // dipilih yang paling sedikit berbagi pola hook/isi/penutup dengan yang
  // sudah terurut, agar percobaan ulang karena keunikan batch benar-benar
  // mengganti redaksi, bukan hanya mengganti penutup.
  const ordered: Combination[] = []
  const remaining = [...combinations].sort((a, b) => a.tier - b.tier || a.order - b.order)
  const tierPenalty = [0, 6, 14, 24]
  const sharedScores = remaining.map((combination) => {
    let penalty = tierPenalty[combination.tier]
    for (const used of input.avoid_patterns ?? []) {
      if (used.hook_type === angle.hook_type && used.hook === combination.hookIndex) penalty += 5
      if (used.body === combination.bodyIndex) penalty += 4
      if (used.closing === combination.closingIndex) penalty += 3
    }
    return penalty
  })
  while (remaining.length) {
    let bestIndex = 0
    let bestScore = Number.POSITIVE_INFINITY
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i]
      const score = sharedScores[i] * 1000 + (candidate.order % 997)
      if (score < bestScore) {
        bestScore = score
        bestIndex = i
      }
    }
    const [picked] = remaining.splice(bestIndex, 1)
    sharedScores.splice(bestIndex, 1)
    ordered.push(picked)
    for (let i = 0; i < remaining.length; i++) {
      if (remaining[i].hookIndex === picked.hookIndex) sharedScores[i] += 3
      if (remaining[i].bodyIndex === picked.bodyIndex) sharedScores[i] += 2
      if (remaining[i].closingIndex === picked.closingIndex) sharedScores[i] += 1
    }
  }
  combinations.length = 0
  combinations.push(...ordered)

  let passing = -1
  for (const combination of combinations) {
    const body = combination.closing
      ? `${combination.body} ${combination.closing}`
      : combination.body
    const dialog = `${combination.hook} ${body} ${cta}`
    const candidate = {
      dialog,
      hook: combination.hook,
      body,
      cta,
    }
    const report = validateAffiliateV2Script(candidate, {
      truth_sheet: sheet,
      angle_card: angle,
      now,
    })
    if (!report.ok) continue
    passing++
    if (passing < attempt) continue
    return {
      ok: true,
      script: {
        dialog,
        hook: combination.hook,
        body,
        cta,
        caption,
        hashtags,
        prompt_json: buildPromptJson(input, mode, dialog),
        validator_report: report,
        advantage_used: advantage,
        pattern_indices: {
          hook: combination.hookIndex,
          body: combination.bodyIndex,
          closing: combination.closingIndex,
        },
        versions: {
          script_engine: AFFILIATE_V2_SCRIPT_ENGINE_VERSION,
          prompt_schema: AFFILIATE_V2_PROMPT_SCHEMA_VERSION,
          hashtag_bank: AFFILIATE_V2_HASHTAG_BANK_VERSION,
        },
      },
    }
  }

  return {
    ok: false,
    code: 'KOMBINASI_NASKAH_HABIS',
    message: 'Kombinasi pola naskah yang lolos validator sudah habis untuk video ini.',
    suggestion:
      'Periksa ringkasan produk (nama, fitur, klaim) atau kurangi jumlah video, lalu coba lagi. Saldo tidak terpakai.',
  }
}
