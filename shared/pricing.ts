// ─── Katalog harga provider (satu sumber untuk server & fungsi Vercel) ──────
// File ini SENGAJA tidak mengimpor apa pun (tanpa db, tanpa driver Neon) supaya
// bisa dipakai dari dua dunia: `server/` (Express + SQLite) dan `api/` (Vercel
// + Neon). Yang berbeda hanya CARA membacanya — harga ARKX Nxbot hidup di tabel
// `app_settings` (diatur admin), sedangkan CreatePulse masih konstanta kode.
//
// Dipakai oleh: server/routes/nexabotWallet.ts, server/routes/createpulse.ts,
// server/routes/seaviWallet.ts, api/nexabot-wallet.ts, api/admin.ts,
// api/createpulse.ts, api/seavi-wallet.ts, dan endpoint publik
// /api/public/pricing.

// ── MuseAI (MusangAPI — chat, image, video) ───────────────────────────────
// Tagihan upstream ditanggung akun muse.ai operator, member membayar kita
// lewat wallet muse_balance. Harga default per generate bisa dioverride admin.
export const MUSE_MIN_TOPUP = 10000
export const MUSE_DEFAULT_PRICE = 500
/** Harga per model MusangAPI: muse-spark (chat), muse-image, muse-video. */
export const MUSE_MODEL_PRICES: Record<string, number> = {
  'muse-spark': 200,
  'muse-image': 500,
  'muse-video': 1500,
}
export function getMuseCharge(model?: string): number {
  if (!model) return MUSE_DEFAULT_PRICE
  return MUSE_MODEL_PRICES[model] ?? MUSE_DEFAULT_PRICE
}
export function getMusePriceRange(): { min: number; max: number } {
  const values = [MUSE_DEFAULT_PRICE, ...Object.values(MUSE_MODEL_PRICES)]
  return { min: Math.min(...values), max: Math.max(...values) }
}

// ── ARKX Nxbot ────────────────────────────────────────────────────────────────

/** Minimal top up saldo, mengikuti CreatePulse supaya seragam. */
export const NEXABOT_MIN_TOPUP = 10000

// ── Top-up manual (provider tanpa dompet) ──────────────────────────────────
// Roboneo/Framia memakai kunci milik member sendiri, jadi tidak punya
// saldo yang bisa dikreditkan otomatis. Permintaan top-up mereka diverifikasi
// admin satu per satu (transfer DANA/QRIS) — bukan pembelian token otomatis.
export const MANUAL_TOPUP_MIN = 10000
export const MANUAL_TOPUP_MAX = 5000000
/** Nominal cepat yang ditawarkan di halaman Top Up Manual. */
export const MANUAL_TOPUP_NOMINALS = [25000, 50000, 100000, 250000] as const

export interface NexabotPackagePlan {
  slug: string
  label: string
  /** Durasi default, dipakai selama admin belum menyimpan nilai sendiri. */
  days: number
  defaultPrice: number
  /** Kunci app_settings untuk harga varian ini. */
  priceKey: string
  /** Kunci app_settings untuk durasi (hari) varian ini. */
  daysKey: string
  /**
   * Bagian mana dari tagihan yang dibebaskan paket ini.
   *  - 'all'     : semua mode ARKX Nxbot (Mingguan/Bulanan/Tahunan);
   *  - 'booster' : Omni Flash 1.2 + Omni Lama 10s + GPT Image — lihat
   *                `isBoosterModelName()`. Mode lain (music, tts) tetap
   *                Rp/generate;
   *  - 'nexavids': ARKXVIDS 2.0 semua mode (t2v/i2v/r2v/extend/img)
   *                tanpa potongan Premium Credit/saldo per generate.
   *
   * Sengaja tidak ikut dikirim di objek `packages` respons: bentuk payload
   * itu diuji kontraknya (slug/label/price/days) dan dipakai klien lama.
   * Kelas paket dibaca lewat slug dengan `isBoosterPackage()`.
   */
  scope?: 'all' | 'booster' | 'nexavids'
}

/**
 * Varian Paket Unlimited yang berdampingan: user memilih salah satu saat top up
 * dan admin bisa mengatur harga + durasi tiap varian.
 *
 * Varian pertama sengaja memakai kunci app_settings LAMA
 * (`nexabot_unlimited_price` / `nexabot_unlimited_days`) supaya nilai yang
 * sudah disimpan admin sebelum varian ini ada tetap terpakai apa adanya.
 *
 * Entri baru SELALU ditambahkan di AKHIR: `packages[0]` adalah varian utama
 * yang dipakai klien lama (`NEXABOT_UNLIMITED_SLUG`, `unlimitedPrice`,
 * `unlimitedDays`), jadi menyisipkan varian di depan diam-diam mengubah
 * harga paket yang dianggap "utama" di seluruh sistem.
 */
export const NEXABOT_PACKAGES: NexabotPackagePlan[] = [
  {
    slug: 'unlimited_weekly',
    label: 'Mingguan',
    days: 7,
    defaultPrice: 35000,
    priceKey: 'nexabot_unlimited_price',
    daysKey: 'nexabot_unlimited_days',
  },
  {
    slug: 'unlimited_monthly',
    label: 'Bulanan',
    days: 30,
    defaultPrice: 119000,
    priceKey: 'nexabot_unlimited_monthly_price',
    daysKey: 'nexabot_unlimited_monthly_days',
  },
  {
    slug: 'unlimited_yearly',
    label: 'Tahunan',
    days: 365,
    defaultPrice: 899000,
    priceKey: 'nexabot_unlimited_yearly_price',
    daysKey: 'nexabot_unlimited_yearly_days',
  },
  {
    // Premium Booster: satu hari tanpa potongan untuk keluarga generate
    // visual — Omni Flash 1.2 (0,3 kredit/video), Omni Lama 10s, dan
    // GPT Image (0,1 kredit/gambar).
    // Dinamai dari halaman tempat paket ini dijual, bukan dari satu model saja.
    //
    // slug sengaja TETAP `unlimited_seedance_daily` walaupun cakupanisnya sudah
    // melebar: baris `nexabot_topup` produksi sudah menyimpan slug ini, dan
    // kelas paket ditentukan dari daftar hitam slug. Ganti slug = baris lama
    // tidak lagi dikenali sebagai ber-scope, dan pemiliknya diam-diam dapat
    // Unlimited semua mode.
    slug: 'unlimited_seedance_daily',
    label: 'Booster',
    days: 1,
    defaultPrice: 15000,
    priceKey: 'nexabot_unlimited_seedance_daily_price',
    daysKey: 'nexabot_unlimited_seedance_daily_days',
    scope: 'booster',
  },
  {
    // Unlimited harian ARKX Nxbot — satu hari penuh, SEMUA mode (scope 'all',
    // bukan Booster). Harga Rp 7.000 berlaku sebagai default sampai admin
    // mengubahnya lewat kunci nexabot_unlimited_daily_* di app_settings.
    slug: 'unlimited_daily',
    label: 'Harian',
    days: 1,
    defaultPrice: 7000,
    priceKey: 'nexabot_unlimited_daily_price',
    daysKey: 'nexabot_unlimited_daily_days',
  },
  {
    // Unlimited Premium NexaVids 2.0 (keputusan operator 25 Des 2026):
    // Rp15.000/hari, ARKXVIDS 2.0 semua mode tanpa potongan Premium
    // Credit/saldo per generate selama paket aktif. Model premium lain
    // (HappyWAN/Seedance/Kling) dan model reguler tetap berbayar biasa.
    slug: 'unlimited_nexavids_daily',
    label: 'Premium NexaVids 2.0',
    days: 1,
    defaultPrice: 15000,
    priceKey: 'nexabot_unlimited_nexavids_daily_price',
    daysKey: 'nexabot_unlimited_nexavids_daily_days',
    scope: 'nexavids',
  },
]

/** Slug paket Booster (Omni + GPT Image), bukan Unlimited semua mode. */
export const NEXABOT_BOOSTER_SLUGS: string[] = NEXABOT_PACKAGES
  .filter((plan) => plan.scope === 'booster')
  .map((plan) => plan.slug)

/** Slug paket Unlimited Premium NexaVids 2.0 (ARKXVIDS 2.0 saja). */
export const NEXABOT_NEXAVIDS_SLUGS: string[] = NEXABOT_PACKAGES
  .filter((plan) => plan.scope === 'nexavids')
  .map((plan) => plan.slug)

/**
 * Penjualan Premium Booster ditutup ("coming soon") lewat flag ini. Dipakai saat
 * paket ini tidak dijual — pengajuan pembelian ditolak server, bukan sekadar
 * tombol yang dimatikan di UI.
 *
 * Pemegang Booster yang masih aktif tidak terpengaruh. Untuk membuka penjualan:
 * ubah ke `false` di sini + cerminnya di src/lib/nexabotWallet.ts. Halaman
 * Booster/topup/landing ikut sendiri karena membaca flag ini.
 */
export const NEXABOT_BOOSTER_COMING_SOON = true

/** Pesan yang dipakai UI dan penolakan server — satu teks, jangan bercabang. */
export const NEXABOT_BOOSTER_COMING_SOON_NOTE =
  'Premium Booster sedang tidak dijual. ' +
  'Paket Unlimited semua mode tetap bisa dibeli.'

/**
 * Semua slug paket yang TIDAK membebaskan semua mode. Dipakai untuk mengecualikan
 * paket ber-scope dari status "Unlimited" global.
 *
 * Sengaja daftar hitam dari katalog, bukan daftar putih slug 'all': baris paket
 * lama (sebelum kolom `package_slug` ada) berisi `''` dan harus tetap dihitung
 * sebagai Unlimited semua mode — itulah janji yang sudah dibayar member.
 */
export const NEXABOT_SCOPED_SLUGS: string[] = NEXABOT_PACKAGES
  .filter((plan) => (plan.scope || 'all') !== 'all')
  .map((plan) => plan.slug)

/** Apakah slug ini paket Booster? Slug lama/kosong → tidak. */
export function isBoosterPackage(slug: string | null | undefined): boolean {
  return NEXABOT_BOOSTER_SLUGS.includes(String(slug || ''))
}

/** Apakah slug ini paket Unlimited Premium NexaVids 2.0? */
export function isNexavidsPackage(slug: string | null | undefined): boolean {
  return NEXABOT_NEXAVIDS_SLUGS.includes(String(slug || ''))
}

/**
 * Apakah slug ini paket ber-scope — yaitu TIDAK membebaskan semua mode? Ini
 * pertanyaan yang dipakai untuk memisahkan KELAS paket (antrian pengajuan,
 * penumpukan expiry); daftar hitamnya bisa bertambah tanpa mengubah aturan.
 */
export function isScopedPackage(slug: string | null | undefined): boolean {
  return NEXABOT_SCOPED_SLUGS.includes(String(slug || ''))
}

/**
 * Apakah nama model ini model video ARKX Nxbot lama yang sudah dihapus?
 * Dipakai /deduct untuk menolak klien lama sebelum saldo/paket disentuh.
 * Riwayat usage lama tidak diubah.
 */
export function isRemovedNexabotModelName(model: string | null | undefined): boolean {
  const mentah = String(model || '').toLowerCase()
  const inti = mentah.includes(':') ? (mentah.split(':').pop() || '') : mentah
  // Seedance 2.5 Flash Premium DIHAPUS 28 Des 2026 (ada di Premium Beta):
  // seedance25flash_* ditolak /deduct sebelum saldo disentuh. Seedance 2.6
  // tetap pengecualian sempit model aktif tersembunyi.
  if (/^seedance26flash(_|$)/.test(inti)) return false
  return /nexadance|seedance/i.test(mentah)
}

/**
 * Mode Omni Flash 1.2 yang dikirim ke /deduct. Tidak ada string "omni" di jalur
 * biaya: satu model Omni dijual sebagai lima mode video (katalog Image to Video),
 * dan AI Video Edit mengirim 'r2v' untuk klip hasil potong.
 */
export const NEXABOT_OMNI_MODELS = ['t2v', 'sfv', 'i2v', 'r2v', 'extend']

/** Varian GPT Image ARKX Nxbot: 2.5 ('gpt-image') dan generasi sebelumnya ('img'). */
export const NEXABOT_IMAGE_MODELS = ['gpt-image', 'img']

/**
 * Apakah model ini dibebaskan Premium Booster? Keluarga visual: Omni
 * Flash 1.2, Omni Lama 10s (mode t2v/sfv), dan GPT Image.
 *
 * Audio (`music`, `tts`) sengaja TIDAK ikut — Booster dijual sebagai paket
 * visual dan halaman Top Up menyebut batas itu apa adanya. Daftarnya juga harus
 * tetap eksplisit: mode baru yang muncul di /deduct tidak boleh otomatis gratis
 * hanya karena namanya belum sempat diperbarui.
 */
export function isBoosterModelName(model: string | null | undefined): boolean {
  const mentah = String(model || '').toLowerCase()
  // Klien lama ada yang mengirim 'nb:r2v'; pakai nama telanjangnya.
  const inti = mentah.includes(':') ? (mentah.split(':').pop() || '') : mentah
  return NEXABOT_OMNI_MODELS.includes(inti) || NEXABOT_IMAGE_MODELS.includes(inti)
}

/** Paket utama — dipakai kalau klien lama tidak menyebut varian (slug). */
export const NEXABOT_UNLIMITED_SLUG = NEXABOT_PACKAGES[0].slug

/** Dipakai kalau admin belum pernah menyimpan pengaturan harga. */
export const NEXABOT_PRICING_DEFAULTS = {
  /** Rp per generate (semua mode) — dipotong dari saldo user. */
  price: 150,
  /** Varian pertama (kompatibilitas): sekali bayar → gratis `unlimitedDays` hari. */
  unlimitedPrice: NEXABOT_PACKAGES[0].defaultPrice,
  unlimitedDays: NEXABOT_PACKAGES[0].days,
}

/** Kunci app_settings untuk field lama (varian pertama). */
/**
 * Harga khusus per model (Rupiah) untuk model yang kreditnya lebih murah dari
 * tarif standar Rp 150. ElevenLabs TTS ditagih 0,02 kredit = Rp 30
 * (kurs 1 kredit = Rp 1.500, sama dengan tarif standar 0,1 = Rp 150).
 */
export const NEXABOT_MODEL_PRICES: Record<string, number> = {
  elevenlabs: 30,
  // ARKX Shorts Studio: Rp500/short (keputusan operator 10 Des 2026). Gratis
  // bila member punya Paket Unlimited ARKX Nxbot yang aktif.
  yt_short: 500,
  // Veo 3.1 (endpoint /api/v1/veo, 0,05 kredit upstream): Rp100/generate
  // keputusan operator 6 Des 2026.
  veo_t2v: 100,
  veo_i2v: 100,
  // ARKXVids 2.0 (POST /api/v1/premium, model nexavids): 0,5 Premium Credit per
  // generate (video maupun gambar) = Rp500 (1 Premium Credit = Rp1.000).
  // Pass-through tanpa markup; hanya gratis oleh paket Unlimited Premium
  // NexaVids 2.0 (scope 'nexavids'), bukan Unlimited/Booster biasa.
  nexavids_t2v: 500,
  nexavids_i2v: 500,
  nexavids_r2v: 500,
  nexavids_extend: 500,
  nexavids_img: 500,
  // HappyWAN (endpoint /api/v1/happywan): billing upstream Premium Credit
  // 0,5 (10 dtk) / 0,75 (15 dtk). Tarif member: Rp500 / Rp1.500 (keputusan
  // operator 20 Des 2026). Tidak termasuk paket Unlimited/Booster.
  happywan: 500,
  happywan_15s: 1500,
  // Model premium jalur web Premium Generator (POST /api/premium/generate,
  // sesi cookie): HappyWan 45s 480p dan Kling Motion Control 3.0 = 1,5
  // Premium Credit upstream; Seedance 2.5 Flash 30s 480p juga 1,5 upstream.
  // Tarif member (keputusan operator 20 Des 2026): HappyWAN 45s Rp2.500,
  // Seedance 2.5 Flash Rp2.000, Kling tetap Rp1.500. Nama tagih = apiModel
  // katalog (<model>_<mode>) supaya /deduct, UI, dan relay sepakat. Tidak
  // termasuk paket Unlimited/Booster (billing premium khusus).
  happywan45_t2v: 2500,
  happywan45_i2v: 2500,
  happywan45_r2v: 2500,
  seedance25flash_t2v: 2000,
  seedance25flash_i2v: 2000,
  seedance25flash_r2v: 2000,
  // Seedance 2.6 (docs + /options live nexabot.id, 21 Des 2026): 25s 720p,
  // 1,5 Premium Credit upstream — tarif member mengikuti 2.5 Flash (Rp2.000).
  seedance26flash_t2v: 2000,
  seedance26flash_i2v: 2000,
  seedance26flash_r2v: 2000,
  klingmotion3_motion: 1500,
  // MiniMax H3 (Premium Generator web, model minimax-h3): 0,3 Premium
  // Credit upstream flat 5-15 dtk 480p/720p = Rp300 saldo Nxbot.
  'minimax-h3_t2v': 300,
  'minimax-h3_i2v': 300,
}

/**
 * Jumlah unit Premium Credit yang dipotong untuk satu generate model premium
 * (1 unit = setengah kredit). HappyWAN 15 detik = 0,75 kredit upstream →
 * ditagih 2 unit (1 kredit) karena lot hanya bilangan bulat setengah kredit.
 */
export function premiumUnitsForModel(model: string | null | undefined): number {
  // Premium Beta: Rp1.000 flat = 1 kredit = 4 unit (upstream 0,75 PC).
  if (String(model || '').toLowerCase().startsWith('premiumbeta_')) return 4
  // 4 unit = 1 kredit. Potongan kredit member mengikuti tarif Rupiahnya
  // (1 kredit = Rp1.000): HappyWAN 15 dtk Rp1.500 = 1,5 kredit (6 unit),
  // HappyWAN 45s Rp2.500 = 2,5 kredit (10 unit), Seedance 2.5 Flash
  // Rp2.000 = 2 kredit (8 unit), Kling Motion Control 3.0 Rp1.500 = 1,5
  // kredit (6 unit). NexaVids & HappyWAN 10 dtk = 0,5 kredit (2 unit).
  const nama = String(model || '').toLowerCase()
  if (nama === 'happywan_15s') return 6
  if (nama.startsWith('happywan45_')) return 10
  if (nama.startsWith('seedance25flash_') || nama.startsWith('seedance26flash_')) return 8
  if (nama.startsWith('klingmotion3_')) return 6
  // MiniMax H3 0,3 kredit tidak terwakili unit seperempat: 0 = selalu
  // ditagih Rp300 saldo Nxbot, Premium Credit lot member tidak disentuh.
  if (nama.startsWith('minimax-h3_')) return 0
  return 2
}

/** Harga Rupiah satu generate NexaVids 2.0 (= 0,5 Premium Credit). */
export const NEXAVIDS_PREMIUM_CREDIT_PRICE = 500
/** Masa berlaku Premium Credit member per topup (jam). */
export const NEXAVIDS_PREMIUM_EXPIRY_HOURS = 48

/** Paket Premium Credit NexaVids 2.0 — 1 kredit = Rp1.000, topup kelipatan Rp2.000. */
export const NEXAVIDS_PREMIUM_PACKS = [
  { slug: 'nexavids_2', credits: 2, price: 2000 },
  { slug: 'nexavids_10', credits: 10, price: 10000 },
  { slug: 'nexavids_24', credits: 24, price: 24000 },
  { slug: 'nexavids_50', credits: 50, price: 50000 },
  { slug: 'nexavids_100', credits: 100, price: 100000 },
] as const

export function findNexavidsPremiumPack(slug: string | null | undefined) {
  const s = String(slug || '').trim()
  return NEXAVIDS_PREMIUM_PACKS.find((p) => p.slug === s) || null
}

/** Model NexaVids 2.0 (billing Premium Credit upstream, bukan kredit biasa). */
export function isNexavidsModelName(model: string | null | undefined): boolean {
  return String(model || '').toLowerCase().startsWith('nexavids')
}

/** Model HappyWAN (billing Premium Credit upstream, bukan kredit biasa). */
export function isHappywanModelName(model: string | null | undefined): boolean {
  return String(model || '').toLowerCase().startsWith('happywan')
}

/**
 * Model premium jalur web Premium Generator (belum ada endpoint API resmi):
 * HappyWan 45s, Seedance 2.5 Flash 30s, Kling Motion Control 3.0.
 * Nama tagihnya <model>_<mode> (happywan45_t2v, seedance25flash_r2v,
 * klingmotion3_motion); relay meneruskannya ke POST /api/premium/generate
 * dengan sesi cookie.
 */
export function isPremiumWebModelName(model: string | null | undefined): boolean {
  const nama = String(model || '').toLowerCase()
  // Seedance 2.5 Flash TIDAK lagi di sini: sejak 23 Des 2026 ia memakai API
  // Premium Generator resmi (relay /seedance25flash, API key) seperti HappyWAN.
  return nama.startsWith('happywan45_') || nama.startsWith('seedance26flash_') || nama.startsWith('klingmotion3_') || nama.startsWith('minimax-h3_')
}

/** Model Seedance 2.5 Flash (API Premium resmi, relay /seedance25flash). */
export function isSeedance25FlashModelName(model: string | null | undefined): boolean {
  return String(model || '').toLowerCase().startsWith('seedance25flash_')
}

/** Model yang dibayar dengan Premium Credit (bukan kredit reguler/paket). */
export function isPremiumCreditModelName(model: string | null | undefined): boolean {
  return isNexavidsModelName(model) || isHappywanModelName(model) || isSeedance25FlashModelName(model) || isPremiumWebModelName(model) || isPremiumBetaModelName(model)
}

/** Model Premium Beta (54 model, 0,75 PC upstream, member Rp1.000 flat). */
export function isPremiumBetaModelName(model: string | null | undefined): boolean {
  return String(model || '').toLowerCase().startsWith('premiumbeta_')
}

/** Harga satu generate untuk model tertentu; fallback = tarif standar. */
export function nexabotPriceForModel(model: string | null | undefined, fallback: number): number {
  const key = String(model || '').toLowerCase()
  if (key.startsWith('premiumbeta_')) return 1000
  return NEXABOT_MODEL_PRICES[key] ?? fallback
}

export const NEXABOT_PRICING_KEYS = {
  price: 'nexabot_price',
  unlimitedPrice: NEXABOT_PACKAGES[0].priceKey,
  unlimitedDays: NEXABOT_PACKAGES[0].daysKey,
} as const

/** Semua kunci app_settings yang perlu dibaca untuk menghitung harga ARKX Nxbot. */
export const NEXABOT_PRICING_SETTING_KEYS: string[] = [
  NEXABOT_PRICING_KEYS.price,
  ...NEXABOT_PACKAGES.flatMap((plan) => [plan.priceKey, plan.daysKey]),
]

/** Satu varian paket dengan harga efektif (DB + default yang sudah digabung). */
export interface NexabotPackage {
  slug: string
  label: string
  price: number
  days: number
}

export interface NexabotPricing {
  price: number
  /** Varian pertama — dipertahankan supaya pemanggil lama tetap jalan. */
  unlimitedPrice: number
  unlimitedDays: number
  packages: NexabotPackage[]
}

export type NexabotPricingField = 'price' | 'unlimitedPrice' | 'unlimitedDays'

/** Batas wajar supaya salah ketik admin tidak merusak billing. */
export const NEXABOT_PRICING_LIMITS: Record<NexabotPricingField, { min: number; max: number }> = {
  price: { min: 1, max: 10_000_000 },
  unlimitedPrice: { min: 1, max: 100_000_000 },
  unlimitedDays: { min: 1, max: 365 },
}

/** Batas harga & durasi yang berlaku untuk SEMUA varian paket. */
export const NEXABOT_PACKAGE_LIMITS: Record<'price' | 'days', { min: number; max: number }> = {
  price: NEXABOT_PRICING_LIMITS.unlimitedPrice,
  days: NEXABOT_PRICING_LIMITS.unlimitedDays,
}

/** Nilai tersimpan yang kosong / tidak masuk akal jatuh ke default. */
function readBounded(
  raw: string | number | null | undefined,
  fallback: number,
  limits: { min: number; max: number },
): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= limits.min && n <= limits.max ? Math.round(n) : fallback
}

/**
 * Ubah isi app_settings jadi harga efektif. Nilai yang kosong / tidak masuk akal
 * otomatis jatuh ke default, jadi DB yang setengah terisi tidak pernah membuat
 * server salah menagih.
 */
export function parseNexabotPricing(saved: Record<string, string | number | null | undefined>): NexabotPricing {
  const packages: NexabotPackage[] = NEXABOT_PACKAGES.map((plan) => ({
    slug: plan.slug,
    label: plan.label,
    price: readBounded(saved?.[plan.priceKey], plan.defaultPrice, NEXABOT_PACKAGE_LIMITS.price),
    days: readBounded(saved?.[plan.daysKey], plan.days, NEXABOT_PACKAGE_LIMITS.days),
  }))

  return {
    price: readBounded(
      saved?.[NEXABOT_PRICING_KEYS.price],
      NEXABOT_PRICING_DEFAULTS.price,
      NEXABOT_PRICING_LIMITS.price,
    ),
    // Varian pertama memakai kunci lama, jadi nilai admin yang sudah tersimpan
    // otomatis terbaca sebagai paket Mingguan.
    unlimitedPrice: packages[0].price,
    unlimitedDays: packages[0].days,
    packages,
  }
}

/** Pesan validasi untuk harga yang dikirim admin; null kalau nilainya wajar. */
export function validateNexabotPricing(key: NexabotPricingField, value: number): string | null {
  const { min, max } = NEXABOT_PRICING_LIMITS[key]
  if (!Number.isFinite(value) || value < min || value > max) {
    return `${key} harus angka antara ${min} dan ${max}`
  }
  return null
}

/** Validasi satu angka varian paket (harga atau durasi hari). */
export function validateNexabotPackageValue(field: 'price' | 'days', value: number): string | null {
  const { min, max } = NEXABOT_PACKAGE_LIMITS[field]
  if (!Number.isFinite(value) || value < min || value > max) {
    return `${field === 'days' ? 'durasi paket' : 'harga paket'} harus angka antara ${min} dan ${max}`
  }
  return null
}

/** Varian paket menurut slug; tanpa slug (klien lama) → varian pertama. */
export function findNexabotPackage(slug?: string | null): NexabotPackagePlan | undefined {
  if (!slug) return NEXABOT_PACKAGES[0]
  return NEXABOT_PACKAGES.find((plan) => plan.slug === slug)
}

/** Perubahan harga/durasi per varian yang boleh dikirim admin (slug → patch). */
export type NexabotPackagesPatch = Record<string, { price?: number; days?: number }>

/** Nama varian untuk riwayat user & antrian admin (aman walau slug lama/kosong). */
export function nexabotPackageName(slug: string | null | undefined, days: number): string {
  const plan = NEXABOT_PACKAGES.find((p) => p.slug === slug)
  return plan ? `${plan.label} ${days} hari` : `Unlimited ${days} hari`
}

/** Ringkasan harga untuk pesan konfirmasi admin setelah menyimpan. */
export function describeNexabotPricing(pricing: NexabotPricing): string {
  const tiers = pricing.packages
    .map((p) => `${p.label} Rp ${p.price.toLocaleString('id-ID')}/${p.days} hari`)
    .join(' · ')
  return `Harga ARKX Nxbot: Rp ${pricing.price.toLocaleString('id-ID')}/generate · ${tiers}`
}

// ── CreatePulse ────────────────────────────────────────────────────────────
// Catatan: harga per model di sisi server masih konstanta (belum bisa diatur
// admin seperti ARKX Nxbot). Tarif di bawah adalah yang BENAR-BENAR dipotong oleh
// /api/createpulse/deduct dan server/routes/createpulse.ts.

export const CREATEPULSE_MIN_TOPUP = 10000
/** Harga untuk model yang tidak punya tarif khusus. */
export const CREATEPULSE_DEFAULT_PRICE = 198
/** Tarif khusus per apiModel. Cermin `CP_PRICES` di src/pages/image-to-video/constants.ts. */
// Muse 2.0 saja, khusus admin di Image to Video. Harga sesuai API saja,
// tanpa markup: harga upstream resmi CreatePulse (docs + dashboard,
// terverifikasi 1 Jan 2027): 10s $0,011 · 20s $0,022 · 30s $0,032,
// dikonversi kurs yang sama dengan harga API provider dollar lain di situs
// ini (ARKX Studio/UniverseAI: harga API Rupiah = USD × Rp18.000, mis.
// $0,05 = Rp900, $0,15 = Rp2.700). Hasil: 10s Rp198 · 20s Rp396 ·
// 30s Rp576. Harga tampil = harga potong saldo; refund mengembalikan
// persis nominal usage yang terpotong.
export const CREATEPULSE_USD_IDR_RATE = 18000
export const CREATEPULSE_MUSE_DURATIONS = [10, 20, 30] as const
export const CREATEPULSE_MUSE_USD: Record<number, number> = { 10: 0.011, 20: 0.022, 30: 0.032 }
export const CREATEPULSE_MODEL_PRICES: Record<string, number> = Object.fromEntries(
  CREATEPULSE_MUSE_DURATIONS.map((d) => [`muse-2.0-${d}s`, Math.round(CREATEPULSE_MUSE_USD[d] * CREATEPULSE_USD_IDR_RATE)]),
)

/** Kunci harga Muse 2.0 per durasi (durasi tak dikenal jatuh ke 10s). */
export function createpulseMusePriceKey(duration?: number | null): string {
  const d = Number(duration)
  return `muse-2.0-${(CREATEPULSE_MUSE_DURATIONS as readonly number[]).includes(d) ? d : 10}s`
}

/** Harga satu generate CreatePulse sesuai model + durasi. */
export function getCreatepulseCharge(model?: string, duration?: number | null): number {
  if (!model) return CREATEPULSE_DEFAULT_PRICE
  if (model === 'muse-2.0') return CREATEPULSE_MODEL_PRICES[createpulseMusePriceKey(duration)]
  return CREATEPULSE_MODEL_PRICES[model] ?? CREATEPULSE_DEFAULT_PRICE
}

/** Rentang harga efektif provider ini — dipakai endpoint publik & halaman landing. */
export function getCreatepulsePriceRange(): { min: number; max: number } {
  const values = [CREATEPULSE_DEFAULT_PRICE, ...Object.values(CREATEPULSE_MODEL_PRICES)]
  return { min: Math.min(...values), max: Math.max(...values) }
}

// ── ARKX SV labs ────────────────────────────────────────────────────────────────
// Wallet TOKEN (bukan Rp): 1 token = Rp 1.700. User membeli paket token,
// generate memotong N token sesuai bobot model (lihat `tokens` di
// src/lib/seavi.ts — angka di bawah harus selalu sama dengan spec itu).
// Paket: Rp 3.400 = 2 token, Rp 8.500 = 5 token.

/** Harga 1 token ARKX SV labs dalam Rupiah. */
export const SEAVI_TOKEN_PRICE = 1700

/** Minimal top up ARKX SV labs (sama dengan paket terkecil: 2 token × Rp 1.700). */
export const SEAVI_MIN_TOPUP = 3400

export interface SeaviPackagePlan {
  slug: string
  label: string
  /** Harga bayar (Rp). */
  price: number
  /** Token yang didapat setelah admin approve. */
  tokens: number
}

export const SEAVI_PACKAGES: SeaviPackagePlan[] = [
  { slug: 'seavi_2', label: '2 Token', price: 3400, tokens: 2 },
  { slug: 'seavi_3', label: '3 Token', price: 5100, tokens: 3 },
  { slug: 'seavi_4', label: '4 Token', price: 6800, tokens: 4 },
  { slug: 'seavi_5', label: '5 Token', price: 8500, tokens: 5 },
  { slug: 'seavi_10', label: '10 Token', price: 17000, tokens: 10 },
  { slug: 'seavi_25', label: '25 Token', price: 42500, tokens: 25 },
  { slug: 'seavi_50', label: '50 Token', price: 85000, tokens: 50 },
]

/** Biaya default 1 generate (token) untuk model yang tidak dikenal. */
export const SEAVI_DEFAULT_CHARGE = 1

/**
 * Bobot token per model id ARKX SV labs (tanpa prefix `sv:`), sesuai katalog
 * dashboard resmi 20 Des 2026 (27 model Aktif): 9 model 2 token di bawah,
 * sisanya 1 token. Hanya bobot yang BEDA dari SEAVI_DEFAULT_CHARGE yang
 * didaftar (kontrak /api/public/pricing); model 1 token jatuh ke default.
 * Cermin `spec.tokens` di src/lib/seavi.ts — tes kontrak silang menjaga
 * keduanya tetap sama.
 */
export const SEAVI_MODEL_TOKENS: Record<string, number> = {
  gemini_omni_12_server10: 2,
  gemini_omni_server19: 2,
  happywan_server19: 2,
  motion_control_v3_server10_30dtk: 2,
  seedance2_omni_server10: 2,
  // Kembali di /v1/models 11 Des 2026 — samakan dengan spec.tokens & picker UI.
  seedance25_server10: 2,
  wan30_prime_server19: 2,
  wan30_server19: 2,
  wan3_server23: 2,
}

/** Biaya satu generate ARKX SV labs dalam token (dikalikan `quantity` di server). */
export function getSeaviCharge(model?: string): number {
  if (!model) return SEAVI_DEFAULT_CHARGE
  // Client mengirim 'sv:xxx' atau id mentah 'xxx' — samakan dulu.
  const id = model.includes(':') ? (model.split(':').pop() || model) : model
  return SEAVI_MODEL_TOKENS[id] ?? SEAVI_DEFAULT_CHARGE
}

/** Paket token menurut slug; undefined kalau slug tidak dikenal. */
export function findSeaviPackage(slug?: string | null): SeaviPackagePlan | undefined {
  if (!slug) return undefined
  return SEAVI_PACKAGES.find((plan) => plan.slug === slug)
}

// ── ARKX PSbot ───────────────────────────────────────────────────────────────
// Wallet Rupiah per member (sama sistemnya dengan ARKX SV labs: saldo di server,
// dipotong per generate, relay menyuntik kunci server lewat tiket pembayaran).
// Bedanya hanya SATUAN: ARKX PSbot menagih dalam Rupiah (tarif developer upstream
// = `saldo_generate` IDR), jadi saldo & tagihan dihitung Rp, bukan token.
// Tarif di bawah WAJIB sama dengan `spec.price` di src/lib/posbot.ts — dijaga
// tes kontrak silang (test/posbot.test.ts) supaya angka UI = angka potong server.

/** Minimal top up saldo ARKX PSbot (Rp), sama dengan CreatePulse/ARKX Nxbot. */
export const POSBOT_MIN_TOPUP = 10000

/** Batas atas satu pengajuan top up ARKX PSbot (Rp) — salah ketik tidak merusak billing. */
export const POSBOT_TOPUP_MAX = 5000000

/** Nominal cepat yang ditawarkan di halaman Top Up ARKX PSbot. */
export const POSBOT_TOPUP_PRESETS = [25000, 50000, 100000, 250000, 500000, 1000000] as const

/** Tarif default untuk model yang tidak punya harga terdaftar. */
export const POSBOT_DEFAULT_CHARGE = 1000

/**
 * Tarif Rupiah per generate tiap model ARKX PSbot. Cermin `spec.price` di
 * src/lib/posbot.ts (POSBOT_MODELS) — disinkron dengan katalog LIVE
 * /models + /models/status per 14 Nov 2026. Daftar LENGKAP di sini —
 * berbeda dari ARKX SV labs yang hanya mendaftarkan bobot > default — karena harga
 * ARKX PSbot bervariasi 350–6000 dan tidak ada satu angka yang bisa jadi default aman.
 * Entri "alias lama" dipertahankan supaya charge job lama tidak jatuh ke default.
 */
export const POSBOT_MODEL_PRICES: Record<string, number> = {
  // Image generation
  krea2_2k: 500, // maintenance upstream
  nano_banana_2_4k: 350,
  nano_banana_pro_4k: 350,
  gpt_image_2_high: 350, // DISABLED upstream — digantikan GPT Image 2.5/2.6 (charge legacy)
  gpt_image_25: 350,
  gpt_image_25_sunburst: 350,
  gpt_image_26_sunburst: 350,
  gpt_image_26_flare: 350,
  flux_2_pro: 350,
  seedream_50_lite: 350,
  seedream_50_pro: 350,
  seedream_45: 350,
  seedream_5_fast_2k: 350,
  seedream_5_pro_2k: 350,
  nano_banana_21_4k: 350,
  nano_banana_2_2k: 350,
  nano_banana_pro_2k: 350,
  gpt_image_2_2k: 350,
  flux_2_pro_2k: 350,
  seedream_5_flash_2k: 350,
  qwen_image_3_pro_2k: 350,
  qwen_z_image_1k: 350,
  imagen4_ultra_2k: 350,
  grok_image_2_1k: 350,
  // Image edit
  face_swap: 350, // maintenance upstream
  upscale_4k: 500, // maintenance upstream
  // Video generation
  grok_imagine_2_15s: 2500,
  grok_imagine_2_30s: 4000,
  grok_imagine_15_video_720p: 1500,
  betagrok_15s: 2000, // maintenance upstream
  s2_seedance_25_30s: 6000,
  seedance_25_30s_strict: 6000,
  seedance_20_15s: 5000, // maintenance upstream
  seedance_20_mini: 2500, // maintenance upstream
  wan_30_hd: 3000, // maintenance upstream (alias wan_30_720p)
  wan_remix_720p: 2500,
  wan3_hd_15s: 3000,
  wan3_hd_30s: 4500,
  minimax_h3: 2500,
  minimax_h3_720p: 1500, // maintenance upstream
  kling_25_turbo: 2500, // maintenance upstream
  kling_26_pro_1080p: 3000, // maintenance upstream
  kling_30_turbo: 3000, // maintenance upstream
  omni_flash_t2v: 1000,
  omni_flash_sfv: 1000,
  omni_flash_i2v: 1000,
  omni_flash_r2v: 1000,
  omni_flash_11_720p: 1000,
  omni_flash_12_1080p: 1000,
  watermark_remover: 1500, // maintenance upstream
  // LipSync
  minimax_lipsync: 2000, // maintenance upstream
  ltx_lipsync: 2500, // maintenance upstream
  // Motion control
  betamotion_hd: 2000, // maintenance upstream
  betamotion_1080p: 2500, // maintenance upstream
  betamotion_1080p_pro: 3000,
  betamotion_1080p_max: 3500, // maintenance upstream
  motion_control_std: 1500,
  motion_control_pro: 2500,
  kling_30_std: 2500,
  kling_30_pro: 3500,
  // Video upscale
  upscale_2k_60fps: 2000, // alias lama → upscale_video
  upscale_video: 2000,
  // Reference-to-video
  seedance_25_30s_r2v: 6000,
  seedance_25_30s_strict_r2v: 6000,
  seedance_20_mini_r2v: 3000, // maintenance upstream
  kling_30_omni_r2v: 3500, // maintenance upstream
  wan_30_r2v: 3000, // maintenance upstream
  minimax_h3_r2v: 2500, // maintenance upstream
  // Audio, TTS & music
  google_tts: 500,
  suno_cover_v6: 500,
  suno_v6: 500,
  suno_v6_wild: 500,
  suno_v6_mini: 500,
  lyria_35: 500,
  minimax_music_3: 500,
  mureka_95: 500,
  sonauto_3: 400, // maintenance upstream
  acestep_15: 400,
  // Dokumen PosBot 28 Des 2026 (harga member = tarif developer dokumen)
  gpt_image_26_economy: 500,
  nano_banana_3: 500,
  flux_3_klein: 500,
  kling_image_4: 500,
  image_upscale: 500,
  magi_2_720p: 4500,
  seedance_2_5_15s: 4500,
  seedance_2_15s: 3000,
  kling_21_pro_10s: 3000,
  kling_25_turbo_10s: 3000,
  kling_3_10s: 3000,
  sora_2_10s: 3000,
  wan_3_15s: 4500,
  wan_3_omni_10s: 3000,
  wan_3_prime_15s: 4500,
  wan_3_prime_30s: 7500,
  happywan_15s: 4500,
  grok_imagine_1_5_720p_15s: 2500,
  grok_imagine_1_5_480p_15s: 1500,
  veo_3_1_lite_720p_8s: 1500,
  veo_3_1_fast_720p_8s: 2000,
  veo_3_1_lite_1080p_8s: 1500,
  veo_3_1_fast_1080p_8s: 2000,
  wan_2_6_flash_720p_10s: 2500,
  muse_video_2_0_720p_13s: 2000,
  pixverse_v7_480p_10s: 2000,
  seedance_2_mini_480p_15s: 2000,
  seedance_2_mini_720p_12s: 2500,
  minimax_hailuo_2_3_768p_10s: 2000,
  wan3_480p_30s: 4500,
  wan3_720p_30s: 5500,
  wan30prime_480p_30s: 4500,
  wan30prime_720p_30s: 5500,
  kling4_720p_20s: 4500,
  happywan_480p_25s: 2500,
  happywan_480p_30s: 7000,
  happywan_720p_30s: 9500,
  happywan_480p_45s: 8000,
  happywan_720p_45s: 10000,
  kling4_flash_720p_15s: 4000,
  kling4_720p_10s: 3500,
  posbot_motion_1080p_20s: 3000,
  seedance_2_5_r2v_15s: 4500,
  kling4_r2v_720p_10s: 4000,
  wan3_ref_720p_30s: 5500,
  kling4_ref_720p_15s: 4500,
  h3ref_720p_15s: 4500,
  sd26_720p_30s: 10000,
  sd26_flash_720p_30s: 9000,
  sd26_std_720p_30s: 4500,
  happywan_ref_480p_30s: 7000,
  happywan_ref_720p_30s: 9500,
  happywan_ref_480p_45s: 8000,
  happywan_ref_720p_45s: 10000,
  suno_v6_1: 600,
  suno_v6_1_wild: 600,
  voice_v4_tts: 600,
}

/** Biaya satu generate ARKX PSbot dalam Rupiah (dikalikan `quantity` di server). */
export function getPosbotCharge(model?: string): number {
  if (!model) return POSBOT_DEFAULT_CHARGE
  // Klien ada yang mengirim 'pb:xxx' atau id mentah 'xxx' — samakan dulu.
  const id = model.includes(':') ? (model.split(':').pop() || model) : model
  return POSBOT_MODEL_PRICES[id] ?? POSBOT_DEFAULT_CHARGE
}

/** Rentang harga efektif ARKX PSbot — dipakai endpoint publik & landing. */
export function getPosbotPriceRange(): { min: number; max: number } {
  const values = Object.values(POSBOT_MODEL_PRICES)
  return { min: Math.min(...values), max: Math.max(...values) }
}

// ── RunningHub ─────────────────────────────────────────────────────────────
// Wallet Rupiah per member, mesinnya sama dengan ARKX PSbot: saldo di server,
// dipotong per generate, relay memasang token master milik operator dari pool
// (auto-rotate) lewat tiket pembayaran. Upstream menagih poin akun (±58 poin
// per task video, bisa minus). Sejak 2026-11-16, member membayar Rp per
// generate per MODEL (action), semua default Rp 2.500 — harga tiap model bisa
// diedit admin lewat Harga Token & Wallet, berlaku langsung tanpa deploy.

/** Minimal top up saldo RunningHub (Rp), sama dengan provider lain. */
export const RUNNINGHUB_MIN_TOPUP = 10000

/** Batas atas satu pengajuan top up RunningHub (Rp). */
export const RUNNINGHUB_TOPUP_MAX = 5000000

/** Nominal cepat yang ditawarkan di halaman Top Up RunningHub. */
export const RUNNINGHUB_TOPUP_PRESETS = [25000, 50000, 100000, 250000, 500000, 1000000] as const

/**
 * Katalog harga per model RunningHub (action konsumen) — diedit admin lewat
 * menu Harga Token & Wallet. Kunci = action yang dikirim klien ke /deduct.
 * Default: Rp 2.500/generate untuk semua model.
 */
export const RUNNINGHUB_MODEL_PRICES: Record<string, number> = {
  // Motion Control (workflow & app)
  'motion-control': 2500,
  'motion-control-v2.6-std': 2500,
  'motion-control-v2.6-pro': 2500,
  'motion-control-v3': 2500,
  'motion-control-ultra-hd': 2500,
  'motion-control-kling-2.6': 2500,
  'motion-control-ultra-hd-pro': 2500,
  'motion-control-pro': 2500,
  'motion-control-eposcents': 2500,
  'motion-control-kontrol-gerakan': 2500,
  'motion-control-72fps': 2500,
  // Virtual try-on
  'submit-tryon': 2500,
  'submit-tryon-flux2': 2500,
  // Music / avatar / video
  'submit-h3-music-avatar': 2500,
  'submit-h3-i2v': 2500,
  'submit-seedance2': 2500,
  'submit-seedance2.6': 2500,
  // Gambar & foto
  'submit-image-edit': 2500,
  'submit-photo-enhance': 2500,
  'submit-travel-photo': 2500,
  // Utilitas media
  'submit-video-upscale': 2500,
  // Audio
  'submit-song-cover': 2500,
  'submit-yue2-reimaginer': 2500,
  // Lainnya
  'submit-ugc-storyboard': 2500,
}

/** Tarif default Rp per generate RunningHub (dipakai untuk model yang tidak tercantum). */
export const RUNNINGHUB_CHARGE = 2500

/** Biaya satu generate RunningHub dalam Rupiah (model tidak dikenali → tarif default). */
export function getRunninghubCharge(_model?: string): number {
  return RUNNINGHUB_CHARGE
}

// ── Kie AI ─────────────────────────────────────────────────────────────────
// Wallet Rupiah per member, mesinnya sama dengan RunningHub: saldo di server,
// dipotong per generate, relay memasang token master milik operator dari pool
// (auto-rotate) lewat tiket pembayaran. RunningHub KOID, jadi saldo member
// RunningHub dimigrasi ke sini 1:1 Rupiah (lihat server/lib/kieMigration.ts).
//
// HARGA — DIKONFIRMASI JAMES 2026-12-04: flat Rp 1.500/generate untuk
// semua model Motion Control Kie. Harga ini bisa diubah admin lewat Harga Token & Wallet
// (app_settings `provider_pricing`) tanpa deploy. TIDAK ADA kurs Rp↔kredit
// Kie di sini: tarif upstream Kie (kredit/detik, lihat src/lib/emixKie.ts)
// sengaja tidak dipetakan ke Rupiah — member membayar tarif flat Rupiah di
// atas, operator menanggung selisih biaya kredit upstream.

/** Minimal top up saldo Kie AI (Rp), sama dengan provider lain. */
export const KIE_MIN_TOPUP = 10000

/** Batas atas satu pengajuan top up Kie AI (Rp). */
export const KIE_TOPUP_MAX = 5000000

/** Nominal cepat yang ditawarkan di halaman Top Up Kie AI. */
export const KIE_TOPUP_PRESETS = [25000, 50000, 100000, 250000, 500000, 1000000] as const

/**
 * Katalog harga per model Kie AI (Motion Control + Edit Gambar) — diedit
 * admin lewat menu Harga Token & Wallet. Kunci = id model setelah prefix
 * `kie:` dibuang (providerUnitCharge memakai idModel yang sama). Default:
 * Rp 1.500/generate untuk semua model Kie.
 */
export const KIE_MODEL_PRICES: Record<string, number> = {
  // Kling Motion Control via api.kie.ai
  'kling-3.0-motion': 1500,
  'kling-2.6-motion': 1500,
  // Aa2gen (KLING V3.0 KIE) — tarif flat 68 kredit di upstream, di sini
  // tetap dipotong tarif flat Rupiah yang sama supaya saldo hasil migrasi
  // 1:1 tidak berubah.
  'aa2-motion': 1500,
  // Seedream 5.0 image-to-image (Edit Image) — harga per model, bisa diubah
  // admin lewat Harga Token & Wallet seperti model Motion Control.
  'seedream/5-pro-image-to-image': 1500,
  'seedream/5-flash-image-to-image': 1500,
  'seedream/5-lite-image-to-image': 1500,
  // Suno Music via api.kie.ai — baru ditagih saat memakai token pool server
  // (fallback rotasi, Des 2026); kunci member sendiri tetap gratis di ARKX
  // karena ditagih langsung oleh akun Kie member. Tarif default Rp 1.500,
  // bisa diubah admin seperti model Kie lainnya.
  'ai-music-api/generate': 1500,
  'ai-music-api/upload-and-cover-audio': 1500,
}

/** Tarif default Rp per generate Kie AI (dipakai untuk model yang tidak tercantum). */
export const KIE_CHARGE = 1500

/**
 * Id model Kie upstream → kunci katalog harga (prefix `kie:` dibuang).
 * Upstream memakai id ber-garis miring (`kling-2.6/motion-control`) sedangkan
 * katalog/override admin memakai garis strip (`kling-2.6-motion`). Tanpa
 * penyamaan ini override admin tidak pernah cocok saat menagih (kasus nyata
 * 23 Des 2026: admin set Rp1.000, tagihan tetap Rp1.500).
 */
const KIE_MODEL_ALIASES: Record<string, string> = {
  'kling-2.6/motion-control': 'kling-2.6-motion',
  'kling-3.0/motion-control': 'kling-3.0-motion',
}

export function kieModelKey(model?: string | null): string {
  const raw = String(model || '').trim()
  const id = raw.includes(':') ? (raw.split(':').pop() || raw) : raw
  return KIE_MODEL_ALIASES[id] ?? id
}

/** Biaya satu generate Kie AI dalam Rupiah (model tidak dikenali → tarif default). */
export function getKieCharge(model?: string): number {
  return KIE_MODEL_PRICES[kieModelKey(model)] ?? KIE_CHARGE
}

// ── Clipper (cuplik.online) ────────────────────────────────────────────────
// Tool potong klip dari link video. Analisis (`/plans`) selalu GRATIS; yang
// dibayar hanya render (`/renders`, Rp200/klip di sisi akun cuplik milik
// operator). Member membayar dari saldo Clipper sendiri (Rp per klip) atau
// memakai Paket Unlimited Harian. Saldo ini TERPISAH dari wallet provider lain.
export const CLIPPER_MIN_TOPUP = 10000
export const CLIPPER_TOPUP_MAX = 5000000
export const CLIPPER_TOPUP_PRESETS = [25000, 50000, 100000, 250000, 500000, 1000000] as const

/**
 * Tarif default per klip untuk MEMBER (Rp) — admin bisa mengubahnya lewat
 * providerPricing. Admin tidak memakai tarif ini: generate admin langsung
 * memakai saldo akun Cuplik server sebesar CLIPPER_SERVER_CLIP_PRICE.
 */
export const CLIPPER_CLIP_PRICE = 700
/** Biaya upstream per klip yang ditanggung akun Cuplik server (Rp). */
export const CLIPPER_SERVER_CLIP_PRICE = 200

export interface ClipperUnlimitedPackage {
  slug: string
  label: string
  /** Harga bayar (Rp). */
  price: number
  /** Masa berlaku (hari). */
  days: number
  /** Jumlah klip gratis per hari selama paket aktif. */
  dailyQuota: number
}

/** Paket unlimited harian Clipper (v1 hanya satu varian). */
export const CLIPPER_UNLIMITED_DAILY: ClipperUnlimitedPackage = {
  slug: 'clipper_unlimited_daily',
  label: 'Unlimited Clipper 1 hari',
  price: 10000,
  days: 1,
  dailyQuota: 20,
}

export const CLIPPER_UNLIMITED_PACKAGES: ClipperUnlimitedPackage[] = [CLIPPER_UNLIMITED_DAILY]

/** Paket unlimited menurut slug; undefined kalau slug tidak dikenal. */
export function findClipperUnlimitedPackage(slug?: string | null): ClipperUnlimitedPackage | undefined {
  if (!slug) return undefined
  return CLIPPER_UNLIMITED_PACKAGES.find((plan) => plan.slug === slug)
}

// ── ARKX Drghi ──────────────────────────────────────────────────────────
// Wallet Rupiah server-managed. Katalog mengikuti docs Dirghi 28 Des 2026,
// dicek ulang ke portal/katalog API Dirghi 1 Jan 2027: hanya model Ready
// yang tampil/diteruskan relay; model Offline (Kling MC 2.6/3.0, Grok,
// Wan 3.0 varian foto, dll) sengaja tidak ada di katalog ini agar member
// tidak terpotong untuk submit yang pasti maintenance. Per 1 Jan 2027
// MiniMax H3 (480p/768p/1080p) offline di portal dan LipSync v2 +
// Kling 4.0 R2V hilang dari daftar portal, jadi kelimanya disembunyikan
// dari katalog ini (wallet + relay menolak sebelum saldo terpotong).
// Motion Control flat Rp3.000/generate (Dirghi Motion Ultra HD 1080p,
// Dirghi Motion V2 1080p, Motion Control HD+ 1080p — masing-masing
// 3 kredit/generate di portal, 1 kredit = Rp1.000, jadi 3 CR = Rp3.000;
// koreksi user 1 Jan 2027, sebelumnya keliru Rp1.500). Non-Motion
// mengikuti tarif kredit provider × Rp1.000/kredit.
export const DIRGHI_MIN_TOPUP = 10000
export const DIRGHI_TOPUP_MAX = 5000000
export const DIRGHI_TOPUP_PRESETS = [10000, 25000, 50000, 100000, 250000, 500000] as const
export const DIRGHI_CREDIT_PRICE = 1000
export const DIRGHI_MOTION_PRICE = 3000
export const DIRGHI_DEFAULT_CHARGE = 3000

export const DIRGHI_READY_MODELS = [
  'dirghi_motion',
  'dirghi_motion_v2',
  'kling_mc_hd_1080p',
  'wan_3.0_ref',
] as const

export type DirghiReadyModel = (typeof DIRGHI_READY_MODELS)[number]

export const DIRGHI_MODEL_CREDITS: Record<DirghiReadyModel, number> = {
  dirghi_motion: 3,
  dirghi_motion_v2: 3,
  kling_mc_hd_1080p: 3,
  'wan_3.0_ref': 2.5,
}

export const DIRGHI_MODEL_PRICES: Record<DirghiReadyModel, number> = {
  dirghi_motion: DIRGHI_MOTION_PRICE,
  dirghi_motion_v2: DIRGHI_MOTION_PRICE,
  kling_mc_hd_1080p: DIRGHI_MOTION_PRICE,
  'wan_3.0_ref': 2500,
}

export function normalizeDirghiModel(model: string | null | undefined): string {
  const raw = String(model || '').trim()
  return raw.includes(':') ? (raw.split(':').pop() || raw) : raw
}

export function isDirghiReadyModel(model: string | null | undefined): model is DirghiReadyModel {
  return (DIRGHI_READY_MODELS as readonly string[]).includes(normalizeDirghiModel(model))
}

export function getDirghiCharge(model?: string): number {
  const id = normalizeDirghiModel(model)
  return isDirghiReadyModel(id) ? DIRGHI_MODEL_PRICES[id] : DIRGHI_DEFAULT_CHARGE
}

export function getDirghiPriceRange(): { min: number; max: number } {
  const values = Object.values(DIRGHI_MODEL_PRICES)
  return { min: Math.min(...values), max: Math.max(...values) }
}

// ── ARKX SML (api.smlgen1.biz.id) ────────────────────────────────────────────
// Wallet Rupiah server-managed; kunci master di System Settings. Harga default
// = harga upstream per video (tanpa markup, keputusan operator 10 Des 2026),
// bisa diubah admin lewat Harga Token & Wallet.
export const SML_MIN_TOPUP = 10000
export const SML_TOPUP_MAX = 5000000
export const SML_TOPUP_PRESETS = [10000, 25000, 50000, 100000, 250000, 500000] as const
export const SML_DEFAULT_CHARGE = 7000

export const SML_MODELS = ['wan-3.0', 'seedance-2.5-vip', 'happy-wan', 'happy-wan-prime'] as const
export type SmlModel = (typeof SML_MODELS)[number]

// Kunci `model|resolusi` menimpa tarif dasar untuk resolusi tertentu
// (harga upstream per key: WAN 3.0 720p Rp7.000, 1080p Rp8.700).
export const SML_MODEL_PRICES: Record<string, number> = {
  'wan-3.0': 7000,
  'wan-3.0|1080p': 8700,
  'seedance-2.5-vip': 14000,
  'happy-wan': 10000,
  'happy-wan-prime': 10000,
}

export function isSmlModel(model: string | null | undefined): model is SmlModel {
  return (SML_MODELS as readonly string[]).includes(String(model || ''))
}

export function getSmlCharge(model?: string, resolution?: string): number {
  const combo = resolution ? `${model}|${resolution}` : ''
  if (combo && SML_MODEL_PRICES[combo] != null) return SML_MODEL_PRICES[combo]
  return isSmlModel(model) ? SML_MODEL_PRICES[model] : SML_DEFAULT_CHARGE
}

// ── ARKX Muller ─────────────────────────────────────────────────────────────
// Wallet Rupiah server-managed. Harga generate = harga live Muller (1 Kredit =
// Rp1, tanpa markup), dibaca dari GET /pricing saat potong saldo.
export const MULLER_MIN_TOPUP = 10000
export const MULLER_TOPUP_MAX = 5000000
export const MULLER_TOPUP_PRESETS = [10000, 25000, 50000, 100000, 250000, 500000] as const


// ── ARKX Studio ──────────────────────────────────────────────────────────────
// Wallet Rupiah server-managed (saldo dipotong per combo model|mode|durasi|
// resolusi). Spesifikasi + harga combo ada di shared/universeaiSpec.ts —
// file ini sengaja tanpa import (dipakai server & fungsi Vercel), jadi preset
// topup saja yang tinggal di sini; harga combo dibaca dari universeaiSpec.
export const UNIVERSEAI_MIN_TOPUP = 10000
export const UNIVERSEAI_TOPUP_MAX = 5000000
export const UNIVERSEAI_TOPUP_PRESETS = [10000, 25000, 50000, 100000, 250000, 500000] as const
export const UNIVERSEAI_DEFAULT_CHARGE = 1000
