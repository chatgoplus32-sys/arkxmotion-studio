// ─── Klien wallet ARKX Nxbot ───────────────────────────────────────────────────
// Saldo Rp per user (potong Rp 150/generate) + Paket Unlimited dengan beberapa
// varian (Mingguan/Bulanan/Tahunan). Semua angka otoritatif datang dari server
// lewat /api/nexabot/*, jadi kalau admin mengubah harga, UI ikut sendiri.
//
// Varian ber-scope (Premium Booster) hanya membebaskan keluarga model yang
// server kenal; klien cuma menampilkan. See isBoosterModelName (shared/pricing.ts).
//
// Dipakai halaman /topup/nexabot dan alur generate (Image to Video,
// AI Video Edit, Edit Gambar).
import { rememberPendingCharge } from './pendingCharges'
const API = '/api/nexabot'

export interface NexabotUnlimited {
  active: boolean
  expires_at: string | null
  days_left: number
  /** Sisa jam — dipakai paket seharian supaya tidak selalu tampil "1 hari". */
  hours_left?: number
  package_id?: number | null
  /** Slug paket aktif — penentu scope (lihat NEXABOT_BOOSTER_SLUGS). */
  package_slug?: string | null
  days?: number
}

/** Satu varian Paket Unlimited (harga & durasi efektif versi server). */
export interface NexabotPackage {
  slug: string
  label: string
  price: number
  days: number
}

/**
 * Cermin katalog shared/pricing.ts untuk keadaan darurat: dipakai kalau
 * /balance belum sempat dijawab server. Angka di sini hanya tampilan —
 * yang benar-benar ditagih selalu harga dari server.
 *
 * Entri baru SELALU di AKHIR, sama seperti katalog server: `packages[0]`
 * diperlakukan sebagai varian utama oleh klien dan endpoint lama.
 */
export const NEXABOT_PACKAGE_FALLBACKS: NexabotPackage[] = [
  { slug: 'unlimited_weekly', label: 'Mingguan', price: 35000, days: 7 },
  { slug: 'unlimited_monthly', label: 'Bulanan', price: 119000, days: 30 },
  { slug: 'unlimited_yearly', label: 'Tahunan', price: 899000, days: 365 },
  { slug: 'unlimited_seedance_daily', label: 'Booster', price: 15000, days: 1 },
  { slug: 'unlimited_daily', label: 'Harian', price: 7000, days: 1 },
  { slug: 'unlimited_nexavids_daily', label: 'Premium NexaVids 2.0', price: 15000, days: 1 },
]

/**
 * Slug paket Booster — membebaskan Omni Flash 1.2 + Omni Lama 10s + GPT Image,
 * bukan music/tts. Server punya daftar yang sama (derived dari scope katalog)
 * dan itulah yang menentukan tagihan; klien hanya perlu ini untuk menulis label
 * yang jujur.
 */
export const NEXABOT_BOOSTER_SLUGS = ['unlimited_seedance_daily']

/** Varian Booster yang dijual di halaman Premium Booster. */
export const NEXABOT_BOOSTER_SLUG = NEXABOT_BOOSTER_SLUGS[0]

/** Apakah paket ini Premium Booster (bukan Unlimited semua mode)? */
export function isBoosterPackage(slug: string | null | undefined): boolean {
  return NEXABOT_BOOSTER_SLUGS.includes(String(slug || ''))
}

/** Slug paket Unlimited Premium NexaVids 2.0 — ARKXVIDS 2.0 saja, Rp15.000/hari. */
export const NEXABOT_NEXAVIDS_SLUGS = ['unlimited_nexavids_daily']

export function isNexavidsPackage(slug: string | null | undefined): boolean {
  return NEXABOT_NEXAVIDS_SLUGS.includes(String(slug || ''))
}

/** Label durasi paket untuk pesan sukses (7 hari → "1 Minggu", dst). */
export function nexabotUnlimitedDurationLabel(days: number): string {
  switch (days) {
    case 1: return '1 Hari'
    case 7: return '1 Minggu'
    case 30: return '1 Bulan'
    case 365: return '1 Tahun'
    default: return `${days} Hari`
  }
}

/**
 * Remark sukses pembayaran paket Unlimited ARKX Nxbot — ditampilkan di
 * langkah konfirmasi begitu pembayaran terverifikasi berhasil. Teksnya
 * format pesan chat (garis pembatas ━), dirender per baris di UI.
 */
export function nexabotUnlimitedSuccessRemark(days: number, booster = false, nexavids = false): string[] {
  return [
    '━━━━━━━━━━━━━━━━━━━━',
    '✅ PEMBAYARAN BERHASIL',
    '━━━━━━━━━━━━━━━━━━━━',
    '',
    `♾️ ${nexavids ? 'Unlimited Premium NexaVids 2.0' : booster ? 'Premium Booster' : 'Unlimited'} ${nexabotUnlimitedDurationLabel(days)} aktif`,
    '',
    '⚠️ NO GARANSI — layanan/trik bisa mati kapan saja. Kami tidak bertanggung jawab. Harga murah ini hasil oprekan di belakang.',
    '',
    'Terima kasih! 🎉',
  ]
}

/**
 * Cermin daftar server (shared/pricing.ts): mode yang dibebaskan Premium
 * Booster. `model` di sini adalah string yang sama dengan yang dikirim ke
 * /deduct — lima mode Omni atau 'gpt-image'/'img'. UI memakainya
 * untuk menampilkan badge di mode yang tepat; yang menagih tetap server.
 */
export const NEXABOT_BOOSTER_OMNI_MODELS = ['t2v', 'sfv', 'i2v', 'r2v', 'extend']
export const NEXABOT_BOOSTER_IMAGE_MODELS = ['gpt-image', 'img']

export function isBoosterModelName(model: string | null | undefined): boolean {
  const mentah = String(model || '').toLowerCase()
  const inti = mentah.includes(':') ? (mentah.split(':').pop() || '') : mentah
  return NEXABOT_BOOSTER_OMNI_MODELS.includes(inti) || NEXABOT_BOOSTER_IMAGE_MODELS.includes(inti)
}

/** Cermin shared/pricing.ts: NexaVids 2.0 ditagih Premium Credit, kecuali paket Premium NexaVids aktif. */
export function isNexavidsModelName(model: string | null | undefined): boolean {
  return String(model || '').toLowerCase().startsWith('nexavids')
}

/**
 * Cermin shared/pricing.ts: model premium jalur web Premium Generator
 * (HappyWan 45s / Seedance 2.5 Flash / Kling Motion Control 3.0) —
 * 1,5 Premium Credit per generate, sesi cookie, bukan API key.
 */
export function isPremiumWebModelName(model: string | null | undefined): boolean {
  const nama = String(model || '').toLowerCase()
  // Seedance 2.5 Flash TIDAK lagi di sini: sejak 23 Des 2026 ia memakai API
  // Premium Generator resmi (relay /seedance25flash, API key) seperti HappyWAN.
  return nama.startsWith('happywan45_') || nama.startsWith('seedance26flash_') || nama.startsWith('klingmotion3_') || nama.startsWith('minimax-h3_')
}

/** Cermin shared/pricing.ts: model Seedance 2.5 Flash (API Premium resmi). */
export function isSeedance25FlashModelName(model: string | null | undefined): boolean {
  return String(model || '').toLowerCase().startsWith('seedance25flash_')
}

/** Cermin shared/pricing.ts: semua model berbayar Premium Credit. */
export function isPremiumCreditModelName(model: string | null | undefined): boolean {
  const nama = String(model || '').toLowerCase()
  return nama.startsWith('nexavids') || nama.startsWith('happywan') || isSeedance25FlashModelName(nama) || isPremiumWebModelName(nama) || nama.startsWith('premiumbeta_')
}

/** Cermin shared/pricing.ts: unit Premium Credit per generate (4 unit = 1 kredit). */
export function premiumUnitsForModel(model: string | null | undefined): number {
  // Cermin shared/pricing.ts: potongan kredit mengikuti tarif Rupiah
  // (Rp1.500 = 1,5 cr = 6 unit, Rp2.000 = 2 cr = 8 unit, Rp2.500 = 2,5 cr = 10 unit).
  const nama = String(model || '').toLowerCase()
  if (nama.startsWith('premiumbeta_')) return 4
  if (nama === 'happywan_15s') return 6
  if (nama.startsWith('happywan45_')) return 10
  if (nama.startsWith('seedance25flash_') || nama.startsWith('seedance26flash_')) return 8
  if (nama.startsWith('klingmotion3_')) return 6
  if (nama.startsWith('minimax-h3_')) return 0 // Rp300 saldo Nxbot, bukan unit lot
  return 2
}

/** Keluarga yang dibebaskan Booster — satu sumber untuk semua copy UI. */
export const NEXABOT_BOOSTER_COVERAGE = ['Omni Flash 1.2', 'Omni Lama 10s', 'GPT Image 2.5']

/**
 * Cermin `shared/pricing.ts` (NEXABOT_BOOSTER_COMING_SOON): penjualan Booster
 * ditutup. UI memakai ini untuk menampilkan label "Coming soon" dan mematikan
 * tombol beli; server tetap menolak pengajuannya sendiri, jadi flag di klien
 * hanya untuk tampilan. Buka/tutup = ubah keduanya bersamaan.
 */
export const NEXABOT_BOOSTER_COMING_SOON = true

export const NEXABOT_BOOSTER_COMING_SOON_NOTE =
  'Premium Booster sedang tidak dijual. ' +
  'Paket Unlimited semua mode tetap bisa dibeli.'

/**
 * Apakah satu generate untuk model ini tidak memotong saldo? Server yang
 * memutuskan lewat /deduct; ini hanya untuk tampilan (badge & copy).
 */
export function nexabotFreeForModel(wallet: NexabotWallet | null | undefined, model: string): boolean {
  // ARKXVIDS 2.0 gratis hanya oleh paket Unlimited Premium NexaVids 2.0.
  if (isNexavidsModelName(model)) return !!wallet?.nexavids_unlimited?.active
  // Model Premium Credit lain tidak pernah gratis oleh paket.
  if (isPremiumCreditModelName(model)) return false
  return !!wallet?.unlimited?.active || (isBoosterModelName(model) && !!wallet?.booster_unlimited?.active)
}

/**
 * Jalur kredensial untuk satu job ARKX Nxbot — SELALU server bila relay siap.
 *
 * Keputusan operator: semua generate ARKX Nxbot (Animasi satuan & antrean)
 * berjalan lewat server dengan session pool milik operator (cookie sesi
 * Unlimited), sama seperti bulk Affiliate Automation — bukan kunci pribadi
 * member. Biaya upstream sesi Unlimited tidak dipotong kredit, jadi jalur
 * ini aman untuk semua member.
 *
 * Billing TETAP ditentukan potongan wallet di server (`/deduct`), bukan
 * jalur kredensial ini: member berpaket Unlimited yang menanggung model ini
 * membayar Rp0, member bersaldo saja tetap terpotong per generate. Jalur
 * pribadi hanya jadi cadangan bila relay server belum siap (kredensial
 * server belum diatur / mode master off).
 */
export function nexabotPreferServerKey(opts: {
  hasOwnKey: boolean
  serverReady: boolean
  coveredByPackage: boolean
  isAdmin?: boolean
}): boolean {
  void opts.hasOwnKey
  void opts.coveredByPackage
  void opts.isAdmin
  return opts.serverReady
}

/**
 * Sisa masa berlaku dalam bahasa UI. Paket seharian disebut dalam jam — dengan
 * days_left, paket Rp 15.000/malam akan selalu terbaca "1 hari lagi" bahkan
 * ketika tinggal satu jam.
 */
export function nexabotRemainingLabel(u: NexabotUnlimited | null | undefined): string {
  if (!u?.active) return ''
  if (isBoosterPackage(u.package_slug) || (u.days ?? 0) <= 1) {
    const jam = u.hours_left ?? 0
    if (jam <= 0) return ''
    return jam <= 24 ? `${jam} jam lagi` : `${u.days_left} hari lagi`
  }
  return u.days_left > 0 ? `${u.days_left} hari lagi` : ''
}

/** Tanggal-jam WIB dari timestamp server (UTC tanpa penanda zona). */
export function formatWaktuWib(value: string | null | undefined): string {
  if (!value) return '-'
  const iso = value.includes('T') ? value : value.replace(' ', 'T') + 'Z'
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return value
  return d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * Label masa berlaku Premium Credit untuk member: saldo + kapan hangus.
 * Kredit baru berlaku 48 jam (2 hari) sejak lunas; yang ditampilkan expiry
 * lot terdekat dari server.
 */
export function premiumCreditStatusLabel(wallet: NexabotWallet | null | undefined): string {
  const kredit = wallet?.premium_credits ?? 0
  if (kredit <= 0) return '0 kredit'
  const jam = wallet?.premium_credit_hours_left ?? 0
  const sisa = jam > 0 ? ` · sisa ${jam} jam` : ''
  return `${kredit.toLocaleString('id-ID')} kredit · berlaku s/d ${formatWaktuWib(wallet?.premium_credit_expires_at)}${sisa}`
}

/** Label paket Unlimited Premium NexaVids aktif (1 hari) untuk member. */
export function nexavidsPackageStatusLabel(wallet: NexabotWallet | null | undefined): string {
  const u = wallet?.nexavids_unlimited
  if (!u?.active) return ''
  const sisa = nexabotRemainingLabel(u)
  return `Unlimited Premium NexaVids 2.0 aktif s/d ${formatWaktuWib(u.expires_at)}${sisa ? ` (${sisa})` : ''}`
}

/** Harga per generate versi cermin — hanya untuk tampilan sebelum server menjawab. */
export const NEXABOT_PRICE_FALLBACK = 150

export interface NexabotWallet {
  balance: number
  /** Harga per generate (Rp) versi server. */
  price: number
  /**
   * true hanya bila `price` benar-benar datang dari server (/balance).
   * Halaman yang menjanjikan total sebelum bayar (Animasi) wajib memeriksa
   * ini: tanpa flag ini `price` bisa jadi cermin fallback yang salah bila
   * admin mengubah tarif, dan UI tidak boleh menampilkannya sebagai janji.
   */
  price_from_server?: boolean
  min_topup: number
  unlimited: NexabotUnlimited
  /**
   * Status Premium Booster — termasuk kalau yang aktif adalah Unlimited semua
   * mode (ia membebaskan lebih banyak). `unlimited` sengaja TIDAK menghitung
   * Booster karena Booster tidak menggratiskan music/tts.
   */
  booster_unlimited?: NexabotUnlimited
  /** Status Unlimited Premium NexaVids 2.0 (ARKXVIDS 2.0 saja). */
  nexavids_unlimited?: NexabotUnlimited
  /** Saldo Premium Credit model premium (satuan kredit; 0,5–1,5 per generate). */
  premium_credits?: number
  /** Expiry lot Premium Credit terdekat (48 jam per topup); null bila kosong. */
  premium_credit_expires_at?: string | null
  premium_credit_hours_left?: number
  /** Katalog paket Premium Credit versi server. */
  premium_packs?: NexavidsPremiumPack[]
  /** Admin saja: saldo Premium Credit akun NexaBot server di upstream. */
  server_premium_credits?: { balance: number; active: boolean; until: number | null } | null
  /**
   * Kunci ARKX Nxbot milik server: member yang sudah top up (Unlimited aktif atau
   * saldo > 0) bisa generate tanpa menempel API key sendiri. `reason` adalah
   * alasan yang sama dengan yang dipakai relay saat menolak.
   */
  server_key: NexabotServerKey
  /** Varian utama — dipertahankan supaya pemanggil lama tetap jalan. */
  package: NexabotPackage
  /** Semua varian paket yang bisa dipilih user. */
  packages: NexabotPackage[]
}

export interface NexabotServerKey {
  available: boolean
  reason: string
  /** Kredensial server yang akan dipakai relay: sesi Unlimited (cookie) atau kunci API. */
  kind?: 'cookie' | 'key' | null
}

/** Nama varian dari slug (aman walau slug kosong / dari data lama). */
export function nexabotPackageName(slug: string | null | undefined, days: number): string {
  const plan = NEXABOT_PACKAGE_FALLBACKS.find((p) => p.slug === slug)
  return plan ? `${plan.label} ${days} hari` : `Unlimited ${days} hari`
}

export interface NexavidsPremiumPack {
  slug: string
  credits: number
  price: number
}

/** Cermin shared/pricing.ts NEXAVIDS_PREMIUM_PACKS (fallback UI sebelum server menjawab). */
export const NEXAVIDS_PREMIUM_PACK_FALLBACKS: NexavidsPremiumPack[] = [
  { slug: 'nexavids_2', credits: 2, price: 2000 },
  { slug: 'nexavids_10', credits: 10, price: 10000 },
  { slug: 'nexavids_24', credits: 24, price: 24000 },
  { slug: 'nexavids_50', credits: 50, price: 50000 },
  { slug: 'nexavids_100', credits: 100, price: 100000 },
]

export interface NexabotCharge {
  balance: number
  /** 0 kalau paket Unlimited aktif atau dibayar Premium Credit. */
  deducted: number
  usageId: number | null
  unlimited: boolean
  expiresAt: string | null
  /** Setengah kredit yang terpotong (0,5 = 1 unit) bila dibayar Premium Credit. */
  premiumDeducted: number
  /** Sisa Premium Credit sesudah potongan (satuan kredit). */
  premiumCredits: number
}

const EMPTY_UNLIMITED: NexabotUnlimited = {
  active: false,
  expires_at: null,
  days_left: 0,
  hours_left: 0,
  package_id: null,
  package_slug: null,
  days: 0,
}

function authHeaders(token: string) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
}

/**
 * Token app segar untuk satu percobaan ulang sesudah 401: access token cuma
 * hidup 15 menit dan halaman generate yang lama terbuka sering memegang
 * token basi — pola yang sama dengan jalur submit Nexabot (segarkanSesiApp).
 * Mengembalikan null bila sesi benar-benar mati (refresh ditolak juga),
 * supaya pemanggil bisa memberi pesan login ulang yang benar.
 */
async function tokenSegarApp(tokenLama?: string): Promise<string | null> {
  try {
    const { getAppAuthToken } = await import('./cdn')
    const segar = await getAppAuthToken()
    return segar && segar !== tokenLama ? segar : segar || null
  } catch {
    return null
  }
}

/** Ambil saldo + status paket. Null kalau request gagal (UI cukup pakai fallback). */
export async function fetchNexabotWallet(token: string): Promise<NexabotWallet | null> {
  try {
    let res = await fetch(`${API}/balance`, { headers: authHeaders(token) })
    if (res.status === 401) {
      const segar = await tokenSegarApp(token)
      if (segar) res = await fetch(`${API}/balance`, { headers: authHeaders(segar) })
    }
    if (!res.ok) return null
    const data = await res.json()
    // Server baru mengirim `packages`; kalau tidak ada (build lama), pakai
    // `package` tunggal atau katalog fallback supaya halaman tetap utuh.
    const packages: NexabotPackage[] = Array.isArray(data.packages) && data.packages.length > 0
      ? data.packages
      : data.package
        ? [{ slug: data.package.slug, label: data.package.label || 'Unlimited', price: data.package.price, days: data.package.days }]
        : NEXABOT_PACKAGE_FALLBACKS

    return {
      balance: data.balance || 0,
      price: data.price ?? NEXABOT_PRICE_FALLBACK,
      price_from_server: typeof data.price === 'number' && Number.isFinite(data.price) && data.price > 0,
      min_topup: data.min_topup ?? 10000,
      unlimited: data.unlimited || EMPTY_UNLIMITED,
      // Build server lama belum mengirim status Booster; tanpa field ini UI
      // tetap memakai status unlimited biasa.
      booster_unlimited: data.booster_unlimited || undefined,
      nexavids_unlimited: data.nexavids_unlimited || undefined,
      premium_credits: typeof data.premium_credits === 'number' ? data.premium_credits : 0,
      premium_credit_expires_at: data.premium_credit_expires_at ?? null,
      premium_credit_hours_left: typeof data.premium_credit_hours_left === 'number' ? data.premium_credit_hours_left : 0,
      premium_packs: Array.isArray(data.premium_packs) && data.premium_packs.length > 0
        ? data.premium_packs
        : NEXAVIDS_PREMIUM_PACK_FALLBACKS,
      server_premium_credits: 'server_premium_credits' in data ? data.server_premium_credits : undefined,
      // Build server lama belum mengirim `server_key`; anggap tidak tersedia
      // supaya UI tidak menawarkan jalur tanpa API key yang relay tolak.
      server_key: data.server_key ?? {
        available: false,
        reason: 'Server belum mengaktifkan kunci ARKX Nxbot bersama',
      },
      package: packages[0],
      packages,
    }
  } catch {
    return null
  }
}

/**
 * Potong saldo untuk satu generate. Server membebaskan biaya kalau paket
 * Unlimited aktif (returned `deducted: 0`), jadi alur generate tidak perlu
 * tahu detail paketnya. Throw kalau saldo tidak cukup.
 */
export async function chargeNexabotWallet(token: string, model?: string, batchId?: string): Promise<NexabotCharge> {
  let res = await fetch(`${API}/deduct`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ model: model || '', batch_id: batchId || '' }),
  })
  const dataAwal = await res.clone().json().catch(() => ({} as any))
  if (res.status === 401 && !/saldo|premium credit/i.test(String(dataAwal?.error || ''))) {
    // 401 dari middleware sesi (access token kedaluwarsa) — segarkan lalu
    // ulangi deduct yang sama. Aman: deduct yang ditolak 401 tidak memotong
    // apa pun, dan batch_id yang sama menjaga idempotensi percobaan ulang.
    const segar = await tokenSegarApp(token)
    if (segar) {
      res = await fetch(`${API}/deduct`, {
        method: 'POST',
        headers: authHeaders(segar),
        body: JSON.stringify({ model: model || '', batch_id: batchId || '' }),
      })
    }
  }
  const data = res.status === 401 ? dataAwal : await res.json().catch(() => ({}))
  if (!res.ok) {
    // Sesi yang benar-benar mati (refresh ikut ditolak) harus bilang begitu,
    // bukan melempar "Invalid or expired token" mentah ke log generate.
    if (res.status === 401) {
      throw new Error('Sesi login sudah berakhir — silakan login ulang, lalu generate lagi. Saldo Anda aman, tidak ada potongan untuk percobaan ini.')
    }
    throw new Error(data.error || 'Gagal memotong saldo ARKX Nxbot')
  }
  // Simpan pasangan potongan → jobId untuk jalur resume (refund otomatis bila job
  // gagal terminal saat aplikasi dibuka lagi). Best-effort.
  rememberPendingCharge('nexabot', {
    usageId: typeof data.usage_id === 'number' && data.usage_id > 0 ? data.usage_id : undefined,
    batchId: batchId || undefined,
    model,
  })
  return {
    balance: data.balance ?? 0,
    deducted: data.deducted ?? 0,
    usageId: data.usage_id ?? null,
    unlimited: !!data.unlimited,
    expiresAt: data.expires_at ?? null,
    // Server mengirim unit seperempat kredit (4 unit = 1 kredit).
    premiumDeducted: (data.premium_deducted ?? 0) / 4,
    premiumCredits: data.premium_credits ?? 0,
  }
}

/** Kembalikan saldo saat generate gagal. Return saldo baru, atau null kalau gagal. */
export async function refundNexabotWallet(token: string, usageId: number): Promise<number | null> {
  try {
    const res = await fetch(`${API}/refund`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ usage_id: usageId }),
    })
    if (!res.ok) return null
    const data = await res.json()
    return data.balance ?? null
  } catch {
    return null
  }
}
