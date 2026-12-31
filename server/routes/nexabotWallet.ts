// ─── Wallet ARKX Nxbot (prepaid Rp) ────────────────────────────────────────────
// Pola sama seperti CreatePulse: user top up saldo Rupiah (approval admin),
// lalu tiap generate memotong saldo itu. Bedanya:
//  - saldo terpisah (tabel nexabot_*), jadi ledger CreatePulse tidak tersentuh;
//  - harga FLAT Rp 150/generate apa pun mode/model/panjang videonya;
//  - ada PAKET UNLIMITED dengan beberapa varian (Mingguan/Bulanan/Tahunan,
//    harga & durasi diatur admin di shared/pricing.ts + app_settings): selama
//    paket aktif, /deduct tidak memotong saldo sama sekali (tetap dicatat
//    sebagai usage Rp 0);
//  - varian `unlimited_seedance_daily` ber-scope 'booster' (Premium Booster):
//    membebaskan Omni Flash 1.2 + Omni Lama 10s + GPT Image. Audio (`music`,
//    `tts`) dan mode lain tetap dipotong per generate, dan status `unlimited`
//    di /balance sengaja TIDAK ikut menyala supaya UI tidak menjanjikan gratis
//    yang tidak ada; status Booster sendiri ada di `booster_unlimited`.
//  - varian `unlimited_nexavids_daily` ber-scope 'nexavids' (Unlimited
//    Premium NexaVids 2.0, Rp15.000/hari): membebaskan ARKXVIDS 2.0 semua
//    mode dari potongan Premium Credit/saldo; statusnya di
//    `nexavids_unlimited`, tidak menyalakan `unlimited` global.
//  - /deduct mengembalikan `usage_id` sehingga refund saat generate gagal
//    menunjuk catatan pemotongan yang tepat (CreatePulse hanya bisa "model
//    terakhir" yang bisa salah kalau ada dua job jalan bersamaan).
//
// Pengajuan paket disimpan di tabel `nexabot_topup` yang sama (kind='unlimited')
// supaya antrian approval admin cuma satu tempat: approve → paket diaktifkan,
// approve → top up saldo biasa ditambahkan ke balance.
//
// Generate lewat jalur session Unlimited maupun fallback API key sama-sama
// dihitung satu generate.
import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import {
  NEXABOT_MIN_TOPUP,
  NEXABOT_UNLIMITED_SLUG,
  NEXABOT_BOOSTER_COMING_SOON,
  NEXABOT_BOOSTER_COMING_SOON_NOTE,
  NEXABOT_PACKAGES,
  NEXABOT_SCOPED_SLUGS,
  NEXABOT_BOOSTER_SLUGS,
  NEXABOT_NEXAVIDS_SLUGS,
  NEXABOT_PRICING_DEFAULTS,
  nexabotPriceForModel,
  NEXABOT_PRICING_KEYS,
  NEXABOT_PRICING_SETTING_KEYS,
  findNexabotPackage,
  isBoosterModelName,
  isNexavidsModelName,
  isPremiumCreditModelName,
  premiumUnitsForModel,
  findNexavidsPremiumPack,
  NEXAVIDS_PREMIUM_PACKS,
  isRemovedNexabotModelName,
  parseNexabotPricing,
  validateNexabotPackageValue,
  validateNexabotPricing,
  type NexabotPackagesPatch,
  type NexabotPricing,
  type NexabotPricingField,
} from '../../shared/pricing.js'
import { serverAccounts, serverCookieEligible, serverKeyEligible } from '../lib/nexabotAccounts.js'
import { isAdminUser } from '../lib/providerMasterKey.js'
import {
  premiumCredits,
  premiumCreditExpiry,
  premiumUnits,
  consumePremiumUnitsDetailed,
  restorePremiumUsage,
  refundNexabotUsageId,
  NEXAVIDS_UNIT_PER_GENERATE,
} from '../lib/nexabotPremium.js'
import { logPaymentVerify, nextUniqueCode } from '../lib/qrisPayment.js'
import { canClientRefund } from '../lib/refundGuard.js'
import { createVelianpayPayment } from '../lib/velianpay.js'
import { catatReservasiPromo, promoResponse, siapkanPromoTopup } from '../lib/promoTopup.js'
import { clearNexabotLanes } from '../../shared/nexabotProxy.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'

// Definisi harga tinggal di shared/pricing.ts supaya server, fungsi Vercel, dan
// endpoint publik /api/public/pricing tidak pernah beda angka.
// Di bawah ini yang tersisa hanya pembacaan/penyimpanan (butuh `db`).
//
// Harga ARKX Nxbot TIDAK hardcode: admin mengaturnya dari halaman System Settings
// dan nilainya hidup di tabel `app_settings`, jadi ubah tarif tidak perlu deploy
// ulang. Server selalu membaca nilai efektif saat request (bukan saat boot).
export { NEXABOT_MIN_TOPUP, NEXABOT_UNLIMITED_SLUG, NEXABOT_PRICING_DEFAULTS }
export type { NexabotPricing }

const router = Router()

// Refund hanya jendela yang masuk akal: klien otomatis me-refund ketika
// generate gagal, dan itu paling lambat ~35 menit setelah potong (tunggu
// throttle 15 menit + polling 20 menit). Di luar jendela ini, refund yang
// masih diterima berarti saldo lama bisa diuangkan kembali tanpa batas waktu —
// cukup dengan menyimpan usage_id dari generate yang sudah sukses.
const NEXABOT_REFUND_WINDOW_MS = 60 * 60 * 1000

function readPricingSettings(): Record<string, string> {
  const keys = NEXABOT_PRICING_SETTING_KEYS
  const rows = db.prepare(
    `SELECT key, value FROM app_settings WHERE key IN (${keys.map(() => '?').join(', ')})`
  ).all(...keys) as { key: string; value: string }[]
  const out: Record<string, string> = {}
  for (const row of rows) out[row.key] = row.value
  return out
}

/** Harga efektif: nilai app_settings kalau valid, kalau tidak pakai default. */
export function getNexabotPricing(): NexabotPricing {
  return parseNexabotPricing(readPricingSettings())
}

const upsertSetting = db.prepare(
  `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
   ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
)

/**
 * Simpan harga baru. Field yang tidak dikirim dibiarkan seperti sekarang, dan
 * nilai di luar batas wajar ditolak dengan pesan yang menyebut batasnya.
 *
 * Dua bentuk diterima supaya klien lama tetap jalan:
 *  - field lama: `price`, `unlimitedPrice`, `unlimitedDays` (varian pertama);
 *  - `packages`: harga & durasi per varian, contoh
 *    `{ unlimited_monthly: { price: 99000, days: 30 } }`.
 */
export function setNexabotPricing(
  patch: Partial<Record<NexabotPricingField, number>> & { packages?: NexabotPackagesPatch },
): NexabotPricing {
  for (const key of Object.keys(NEXABOT_PRICING_DEFAULTS) as NexabotPricingField[]) {
    const value = patch[key]
    if (value === undefined) continue
    const error = validateNexabotPricing(key, value)
    if (error) throw new Error(error)
    upsertSetting.run(NEXABOT_PRICING_KEYS[key], String(Math.round(value)))
  }

  for (const [slug, changes] of Object.entries(patch.packages || {})) {
    // Sengaja pencarian ketat: slug tak dikenal = salah kirim, bukan paket utama.
    const plan = NEXABOT_PACKAGES.find((p) => p.slug === slug)
    if (!plan) throw new Error(`Paket tidak dikenal: ${slug}`)
    for (const field of ['price', 'days'] as const) {
      const value = (changes || {})[field]
      if (value === undefined) continue
      const error = validateNexabotPackageValue(field, value)
      if (error) throw new Error(`${plan.label}: ${error}`)
      upsertSetting.run(field === 'price' ? plan.priceKey : plan.daysKey, String(Math.round(value)))
    }
  }

  return getNexabotPricing()
}

function ensureBalanceRow(userId: number): number {
  const row = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as { balance: number } | undefined
  if (row) return row.balance
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 0)').run(userId)
  return 0
}

interface PackageRow {
  id: number
  amount: number
  days: number
  started_at: string | null
  expires_at: string | null
  package_slug?: string | null
}

/**
 * Paket Unlimited yang masih berlaku. SQLite menyimpan CURRENT_TIMESTAMP dalam
 * UTC, jadi perbandingannya juga pakai datetime('now') supaya tidak tergantung
 * timezone mesin.
 *
 * `hanyaSemuaMode` (default) = paket yang membebaskan SEMUA mode: baris Booster
 * dikecualikan supaya status `unlimited` di UI tidak berbohong soal music/tts.
 * `false` = paket mana pun yang berlaku untuk job ini (global ATAU Booster),
 * dipakai tagihan model yang dibebaskan Booster.
 */
function getActivePackage(userId: number, hanyaSemuaMode = true): PackageRow | undefined {
  // Daftar hitam dari katalog, bukan daftar putih: baris lama punya
  // package_slug '' (default migrasi) dan tetap berarti Unlimited semua mode.
  const pengecualian =
    hanyaSemuaMode && NEXABOT_SCOPED_SLUGS.length > 0
      ? `AND (package_slug IS NULL OR package_slug NOT IN (${NEXABOT_SCOPED_SLUGS.map(() => '?').join(', ')}))`
      : ''
  const params = hanyaSemuaMode && NEXABOT_SCOPED_SLUGS.length > 0
    ? [userId, ...NEXABOT_SCOPED_SLUGS]
    : [userId]
  return db.prepare(`
    SELECT id, amount, days, started_at, expires_at, package_slug
    FROM nexabot_topup
    WHERE user_id = ? AND kind = 'unlimited' AND status = 'approved'
      AND expires_at IS NOT NULL AND datetime(expires_at) > datetime('now')
      ${pengecualian}
    ORDER BY datetime(expires_at) DESC
    LIMIT 1
  `).get(...params) as PackageRow | undefined
}

/**
 * Paket yang membebaskan satu generate untuk model ini.
 * Premium Booster (scope 'booster') hanya membebaskan Omni Flash 1.2,
 * Omni Lama 10s, dan GPT Image; mode lain (music, tts) tetap butuh paket semua-mode.
 */
function getActivePackageForModel(userId: number, model?: string): PackageRow | undefined {
  if (isNexavidsModelName(model)) return getActiveNexavidsPackage(userId)
  if (isBoosterModelName(model)) return getActiveBoosterPackage(userId)
  return getActivePackage(userId, true)
}

/** Paket aktif dengan slug tertentu saja (kelas ber-scope). */
function getActivePackageBySlugs(userId: number, slugs: string[]): PackageRow | undefined {
  if (!slugs.length) return undefined
  return db.prepare(`
    SELECT id, amount, days, started_at, expires_at, package_slug
    FROM nexabot_topup
    WHERE user_id = ? AND kind = 'unlimited' AND status = 'approved'
      AND expires_at IS NOT NULL AND datetime(expires_at) > datetime('now')
      AND package_slug IN (${slugs.map(() => '?').join(', ')})
    ORDER BY datetime(expires_at) DESC
    LIMIT 1
  `).get(userId, ...slugs) as PackageRow | undefined
}

/** Premium Booster aktif, atau Unlimited semua mode (membebaskan lebih banyak). */
function getActiveBoosterPackage(userId: number): PackageRow | undefined {
  return getActivePackageBySlugs(userId, NEXABOT_BOOSTER_SLUGS) || getActivePackage(userId, true)
}

/** Unlimited Premium NexaVids 2.0 aktif (hanya paket itu yang membebaskan ARKXVIDS). */
function getActiveNexavidsPackage(userId: number): PackageRow | undefined {
  return getActivePackageBySlugs(userId, NEXABOT_NEXAVIDS_SLUGS)
}

function daysLeft(expiresAt: string | null): number {
  if (!expiresAt) return 0
  const end = new Date(expiresAt.replace(' ', 'T') + 'Z').getTime()
  if (!Number.isFinite(end)) return 0
  return Math.max(0, Math.ceil((end - Date.now()) / 86400000))
}

/** Sisa jam (pembulatan ke atas) — untuk paket seharian seperti Premium Booster. */
function hoursLeft(expiresAt: string | null): number {
  if (!expiresAt) return 0
  const end = new Date(expiresAt.replace(' ', 'T') + 'Z').getTime()
  if (!Number.isFinite(end)) return 0
  return Math.max(0, Math.ceil((end - Date.now()) / 3600000))
}

function unlimitedPayload(pkg: PackageRow | undefined) {
  if (!pkg?.expires_at) return { active: false, expires_at: null, days_left: 0, hours_left: 0, package_id: null, package_slug: null, days: 0 }
  return {
    active: true,
    expires_at: pkg.expires_at,
    days_left: daysLeft(pkg.expires_at),
    // Paket seharian akan selalu tampak "1 hari lagi" kalau UI cuma punya
    // days_left, padahal tinggal 3 jam.
    hours_left: hoursLeft(pkg.expires_at),
    package_id: pkg.id,
    // Slug + days dipakai UI untuk menyebut paketnya ("Booster aktif s/d
    // jam 21:00"), bukan cuma "Unlimited".
    package_slug: pkg.package_slug || null,
    days: pkg.days || 0,
  }
}

/**
 * Saldo Premium Credit akun NexaBot server di upstream.
 * Nilai sukses terakhir dipertahankan dan tetap ditampilkan saat upstream
 * sedang lambat/gagal (endpoint kredit sering 504) — kegagalan TIDAK
 * menimpa cache menjadi null. Sukses di-cache 60 dtk; kegagalan dicoba
 * lagi paling cepat 15 dtk kemudian.
 */
let cacheServerPremium: {
  at: number
  lastTry: number
  loaded: boolean
  data: { balance: number; active: boolean; until: number | null } | null
} = { at: 0, lastTry: 0, loaded: false, data: null }

const SERVER_PREMIUM_CACHE_KEY = 'nexabot_server_premium_cache'

/** Nilai sukses terakhir juga disimpan di app_settings supaya tetap tampil setelah restart/deploy. */
function muatCachePremiumServer(): void {
  if (cacheServerPremium.loaded) return
  cacheServerPremium.loaded = true
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SERVER_PREMIUM_CACHE_KEY) as { value: string } | undefined
    const j = row?.value ? JSON.parse(row.value) : null
    if (j && typeof j.balance === 'number') {
      cacheServerPremium.data = { balance: j.balance, active: j.active !== false, until: typeof j.until === 'number' ? j.until : null }
      cacheServerPremium.at = Number(j.fetched_at) || 0
    }
  } catch { /* cache persisten opsional */ }
}

function simpanCachePremiumServer(data: { balance: number; active: boolean; until: number | null }): void {
  try {
    db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
    ).run(SERVER_PREMIUM_CACHE_KEY, JSON.stringify({ ...data, fetched_at: Date.now() }))
  } catch { /* cache persisten opsional */ }
}

let refreshPremiumBerjalan: Promise<void> | null = null

export async function serverPremiumUpstream(): Promise<{ balance: number; active: boolean; until: number | null } | null> {
  muatCachePremiumServer()
  const now = Date.now()
  if (cacheServerPremium.data && now - cacheServerPremium.at < 60_000) return cacheServerPremium.data
  if (now - cacheServerPremium.lastTry < 15_000) return cacheServerPremium.data
  // Stale-while-revalidate: nilai terakhir langsung dikembalikan, refresh
  // jalan di latar. Insiden 28 Des: endpoint kredit upstream timeout
  // 2x10dtk+1dtk = jeda 21 detik sebelum submit admin (wallet segar
  // ditunggu halaman generate) — saldo tampilan tidak boleh menahan generate.
  if (cacheServerPremium.data) {
    if (!refreshPremiumBerjalan) {
      refreshPremiumBerjalan = refreshServerPremium().finally(() => { refreshPremiumBerjalan = null })
    }
    return cacheServerPremium.data
  }
  await refreshServerPremium()
  return cacheServerPremium.data
}

async function refreshServerPremium(): Promise<void> {
  cacheServerPremium.lastTry = Date.now()
  const key = serverAccounts().find((a) => !!a.apiKey)?.apiKey || null
  if (!key) return
  const base = (process.env.NEXABOT_BASE || 'https://nexabot.id').replace(/\/+$/, '')
  for (let percobaan = 0; percobaan < 2; percobaan++) {
    try {
      const res = await fetch(`${base}/api/v1/api/credit`, {
        headers: { 'x-api-key': key, Accept: 'application/json' },
        signal: AbortSignal.timeout(3_000),
      })
      if (res.ok) {
        const j = await res.json().catch(() => null) as any
        const p = j?.premium_credit
        if (p && typeof p.balance === 'number') {
          const data = { balance: p.balance, active: p.active !== false, until: typeof p.until === 'number' ? p.until : null }
          cacheServerPremium = { at: Date.now(), lastTry: cacheServerPremium.lastTry, loaded: true, data }
          simpanCachePremiumServer(data)
          return
        }
      }
    } catch { /* coba sekali lagi, lalu jatuh ke nilai terakhir */ }
    if (percobaan === 0) await new Promise((r) => setTimeout(r, 1000))
  }
}

/** Test helper: kosongkan cache memori saldo premium server (cache persisten tetap, untuk uji muat ulang). */
export function _resetServerPremiumCacheForTest(): void {
  cacheServerPremium = { at: 0, lastTry: 0, loaded: false, data: null }
}

router.get('/balance', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    // Akun add-on dengan mode 'parent' membaca saldo/paket akun utama.
    const walletUserId = walletUserIdFor(userId)

    const balance = ensureBalanceRow(walletUserId)
    const pricing = getNexabotPricing()
    // Kelayakan memakai kredensial ARKX Nxbot milik server. Dihitung dengan
    // kebijakan yang sama seperti relay, supaya UI hanya menawarkan jalur tanpa
    // API key ketika relay benar-benar akan menerimanya.
    const serverKey = serverKeyEligible(walletUserId)
    // Sesi (cookie) server didahulukan — sama seperti relay: paket Unlimited
    // hanya dihormati di jalur web, jadi kredensial server tidak memotong kredit
    // upstream. Kunci server jadi cadangan bila sesi tidak tersedia/ditolak.
    const serverCookie = serverCookieEligible(walletUserId)
    // `kind` harus mengikuti urutan yang benar-benar dipakai relay — kalau tidak,
    // UI menyebut jalur yang berbeda dari yang menagih akun ARKX Nxbot.
    const kind = serverCookie.ok ? 'cookie' : serverKey.ok ? 'key' : null
    // Alasan yang menjelaskan keadaan sebenarnya: alasan cookie hanya dipakai
    // kalau ada akun yang memang punya sesi (sama seperti relay).
    const alasan =
      kind === 'cookie'
        ? serverCookie.reason
        : kind === 'key'
          ? serverKey.reason
          : serverAccounts().some((a) => a.cookie)
            ? serverCookie.reason
            : serverKey.reason
    // `price`, `min_topup`, dan detail paket ikut dikirim supaya UI memakai
    // angka otoritatif server (termasuk tarif yang baru diubah admin), bukan
    // konstanta yang bisa langsung usang di klien.
    res.json({
      balance,
      price: pricing.price,
      min_topup: NEXABOT_MIN_TOPUP,
      unlimited: unlimitedPayload(getActivePackage(walletUserId)),
      // Status Premium Booster. Paket ini TIDAK menggratiskan music/tts, jadi ia
      // sengaja tidak digabung ke `unlimited` — UI menampilkannya sebagai
      // "Booster" terpisah dengan daftar yang dibebaskannya.
      booster_unlimited: unlimitedPayload(getActiveBoosterPackage(walletUserId)),
      nexavids_unlimited: unlimitedPayload(getActiveNexavidsPackage(walletUserId)),
      // Saldo Premium Credit khusus NexaVids 2.0 (dalam satuan kredit;
      // 1 generate = 0,5 kredit) + katalog paket topup-nya.
      premium_credits: premiumCredits(walletUserId),
      // Masa berlaku kredit aktif (lot terdekat, 48 jam per topup) supaya
      // member tahu kapan hangus tanpa menebak.
      premium_credit_expires_at: premiumCreditExpiry(walletUserId).expires_at,
      premium_credit_hours_left: premiumCreditExpiry(walletUserId).hours_left,
      premium_packs: NEXAVIDS_PREMIUM_PACKS,
      // Khusus admin: saldo Premium Credit akun NexaBot server di upstream,
      // supaya operator tahu kapan harus top up lagi di nexabot.id.
      ...(isAdminUser(userId) ? { server_premium_credits: await serverPremiumUpstream() } : {}),
      server_key: {
        available: kind !== null,
        reason: alasan,
        kind,
      },
      // `package` = varian utama (kompatibilitas), `packages` = semua varian
      // yang bisa dipilih user di halaman top up.
      package: {
        slug: NEXABOT_UNLIMITED_SLUG,
        label: pricing.packages[0]?.label || 'Unlimited',
        price: pricing.unlimitedPrice,
        days: pricing.unlimitedDays,
      },
      packages: pricing.packages,
    })
  } catch (error) {
    console.error('ARKX Nxbot balance error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/topup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const { amount, proof_note } = req.body
    if (!amount || amount < NEXABOT_MIN_TOPUP) {
      return res.status(400).json({ error: `Minimal topup Rp ${NEXABOT_MIN_TOPUP.toLocaleString('id-ID')}` })
    }

    // Kode unik 3 digit → nominal bayar tepat (amount_total) untuk pencocokan
    // otomatis email notifikasi. Lihat server/lib/qrisPayment.ts.
    const promo = siapkanPromoTopup(req.body?.promo_code, userId, 'nexabot', amount)
    if ('error' in promo) return res.status(promo.status).json({ error: promo.error })
    const { unique_code, amount_total } = nextUniqueCode(promo.payBase)

    const refId = db.transaction(() => {
      const result = db.prepare(
      "INSERT INTO nexabot_topup (user_id, amount, kind, unique_code, amount_total, proof_note, status) VALUES (?, ?, 'balance', ?, ?, ?, 'pending')"
    ).run(userId, amount, unique_code, amount_total, proof_note || '')
    const id = Number(result.lastInsertRowid)
      if (promo.hitung) catatReservasiPromo(promo.hitung, userId, id)
      return id
    })()

    const velianpay = await createVelianpayPayment({
      refTable: 'nexabot_topup',
      refId,
      userId,
      baseAmount: promo.payBase,
      description: `Top up ARKX Nxbot — user #${userId}`,
    })

    const topup = db.prepare('SELECT * FROM nexabot_topup WHERE id = ?').get(refId)
    res.status(201).json({ topup, velianpay, promo: promoResponse(promo.hitung), message: 'Topup diajukan — bayar QRIS PayGateMe, saldo masuk otomatis saat lunas' })
  } catch (error) {
    console.error('ARKX Nxbot topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * Ajukan pembelian Paket Unlimited (varian dipilih lewat `slug`). Harga & durasi
 * ditentukan server dari varian yang dipilih (klien tidak mengirim amount), jadi
 * user tidak bisa "menawar" sendiri. Paket aktif saat admin approve, bukan saat
 * diajukan. Tanpa `slug` (klien lama) → varian utama.
 */
router.post('/package', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const { proof_note, slug } = req.body || {}
    const plan = findNexabotPackage(slug)
    if (!plan) {
      return res.status(400).json({
        error: `Paket tidak dikenal. Pilihan: ${NEXABOT_PACKAGES.map((p) => p.slug).join(', ')}`,
      })
    }

    // Booster bisa ditutup sementara lewat flag bersama. Ditolak di sini,
    // bukan hanya di UI: pengajuan
    // lewat API langsung pun tidak boleh membuat member membayar janji yang
    // belum bisa dipenuhi.
    if (plan.scope === 'booster' && NEXABOT_BOOSTER_COMING_SOON) {
      return res.status(503).json({ error: NEXABOT_BOOSTER_COMING_SOON_NOTE })
    }

    // Antrian pending dicek PER KELAS paket, bukan seluruh kind='unlimited'.
    // Pembelian Premium Booster (Rp 15.000, sehari) tidak boleh terblok oleh
    // pengajuan Bulanan yang belum di-approve, dan sebaliknya — tapi dua
    // pengajuan di kelas yang sama tetap ditolak supaya admin tidak menumpuk
    // pembayaran yang sama dua kali. Kelasnya = daftar hitam slug ber-scope,
    // sama seperti yang dipakai getActivePackage.
    const kelasBerScope = (plan.scope || 'all') !== 'all'
    const tandaSlug = NEXABOT_SCOPED_SLUGS.map(() => '?').join(', ')
    // Per kelas scope persis: pending Booster tidak memblokir Premium
    // NexaVids dan sebaliknya; pending paket semua-mode tetap satu kelas.
    const kondisiSlug = kelasBerScope
      ? 'AND package_slug = ?'
      : NEXABOT_SCOPED_SLUGS.length
        ? 'AND (package_slug IS NULL OR package_slug NOT IN (' + tandaSlug + '))'
        : ''
    const pending = db.prepare(
      `SELECT id FROM nexabot_topup WHERE user_id = ? AND kind = 'unlimited' AND status = 'pending' ${kondisiSlug}`
    ).get(userId, ...(kelasBerScope ? [plan.slug] : NEXABOT_SCOPED_SLUGS)) as { id: number } | undefined
    if (pending) {
      return res.status(400).json({
        error: `Masih ada pembelian paket ${plan.label} yang menunggu approval admin`,
      })
    }

    // Tarif dikunci saat pengajuan (disimpan di baris paket), jadi kalau admin
    // mengubah harga setelahnya, pengajuan lama tetap dihargai seperti saat itu.
    const pricing = getNexabotPricing()
    const tier = pricing.packages.find((p) => p.slug === plan.slug)
    const price = tier?.price ?? plan.defaultPrice
    const days = tier?.days ?? plan.days

    const { unique_code, amount_total } = nextUniqueCode(price)

    const result = db.prepare(
      "INSERT INTO nexabot_topup (user_id, amount, kind, days, package_slug, unique_code, amount_total, proof_note, status) VALUES (?, ?, 'unlimited', ?, ?, ?, ?, ?, 'pending')"
    ).run(userId, price, days, plan.slug, unique_code, amount_total, String(proof_note || '').slice(0, 500))
    const refId = Number(result.lastInsertRowid)

    const velianpay = await createVelianpayPayment({
      refTable: 'nexabot_topup',
      refId,
      userId,
      baseAmount: price,
      description: `Paket ${plan.label} ${days} hari — user #${userId}`,
    })

    const pkg = db.prepare('SELECT * FROM nexabot_topup WHERE id = ?').get(refId)
    res.status(201).json({ package: pkg, velianpay, message: `Pembelian paket ${plan.label} dikirim — bayar QRIS PayGateMe, paket aktif otomatis saat lunas` })
  } catch (error) {
    console.error('ARKX Nxbot package error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * Ajukan pembelian Premium Credit NexaVids 2.0 (video & gambar). Harga dan
 * jumlah kredit ditentukan server dari slug paket; kredit masuk sebagai lot
 * baru yang kedaluwarsa 48 jam setelah pembayaran lunas (kreditPremiumTopup).
 * Pembelian tidak dapat direfund — kredit generate yang gagal tetap kembali
 * otomatis lewat jalur refund usage biasa.
 */
router.post('/premium-topup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const { proof_note, slug } = req.body || {}
    const pack = findNexavidsPremiumPack(slug)
    if (!pack) {
      return res.status(400).json({
        error: `Paket Premium Credit tidak dikenal. Pilihan: ${NEXAVIDS_PREMIUM_PACKS.map((p) => p.slug).join(', ')}`,
      })
    }
    const pending = db.prepare(
      `SELECT id FROM nexabot_topup
       WHERE user_id = ? AND status = 'pending' AND package_slug IN (${NEXAVIDS_PREMIUM_PACKS.map(() => '?').join(', ')})`,
    ).get(userId, ...NEXAVIDS_PREMIUM_PACKS.map((p) => p.slug)) as { id: number } | undefined
    if (pending) {
      return res.status(400).json({ error: 'Masih ada pembelian Premium Credit NexaVids yang menunggu pembayaran' })
    }

    const { unique_code, amount_total } = nextUniqueCode(pack.price)
    const result = db.prepare(
      "INSERT INTO nexabot_topup (user_id, amount, kind, credits, package_slug, unique_code, amount_total, proof_note, status) VALUES (?, ?, 'balance', ?, ?, ?, ?, ?, 'pending')"
    ).run(userId, pack.price, pack.credits, pack.slug, unique_code, amount_total, String(proof_note || '').slice(0, 500))
    const refId = Number(result.lastInsertRowid)

    const velianpay = await createVelianpayPayment({
      refTable: 'nexabot_topup',
      refId,
      userId,
      baseAmount: pack.price,
      description: `Premium Credit NexaVids ${pack.credits} kredit — user #${userId}`,
    })

    const topup = db.prepare('SELECT * FROM nexabot_topup WHERE id = ?').get(refId)
    res.status(201).json({ topup, velianpay, message: `Pembelian ${pack.credits} Premium Credit diajukan — bayar QRIS PayGateMe, kredit masuk otomatis saat lunas` })
  } catch (error) {
    console.error('ARKX Nxbot premium topup error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Riwayat gabungan: top up saldo (kind='balance') & paket (kind='unlimited').
router.get('/topups/mine', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const topups = db.prepare('SELECT * FROM nexabot_topup WHERE user_id = ? ORDER BY created_at DESC').all(userId)
    const walletUserId = walletUserIdFor(userId)
    res.json({
      topups,
      unlimited: unlimitedPayload(getActivePackage(walletUserId)),
      booster_unlimited: unlimitedPayload(getActiveBoosterPackage(walletUserId)),
      nexavids_unlimited: unlimitedPayload(getActiveNexavidsPackage(walletUserId)),
    })
  } catch (error) {
    console.error('ARKX Nxbot list topups error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export interface PotongSaldoHasil {
  balance: number
  deducted: number
  usageId: number
  unlimited: boolean
  expiresAt: string | null
  /** Unit Premium Credit yang terpotong (0 bila dibayar dari saldo Rupiah). */
  premiumDeducted: number
  /** Saldo Premium Credit tersisa sesudah potongan (satuan kredit). */
  premiumCredits: number
  /** True bila ini usage lama dari batch_id yang sama (tidak memotong lagi). */
  idempoten?: boolean
}

export type PotongSaldo =
  | { ok: true; hasil: PotongSaldoHasil }
  | { ok: false; error: string; balance: number; required?: number; packages: NexabotPricing['packages'] }

/**
 * Potong saldo ARKX Nxbot untuk satu generate — versi server-side dari
 * POST /deduct, dipakai worker antrean bulk (tidak ada request HTTP di sana).
 * Logika HARUS sama dengan route: paket Unlimited → gratis tapi tetap dicatat
 * usage Rp 0; saldo kurang / model dihapus → gagal TANPA menyentuh saldo.
 * Kembalikan union, bukan throw, supaya route bisa membalas 400 dengan
 * `balance` + `packages` persis seperti sebelumnya.
 */
export function potongSaldoNexabotServer(
  userId: number,
  model?: string,
  batchId?: string,
): PotongSaldo {
  const walletUserId = walletUserIdFor(userId)
  const balance = ensureBalanceRow(walletUserId)
  const batch = String(batchId ?? '').trim().slice(0, 200)
  // Label kategori lama worker ('shorts'/'animasi'/'dracin') dipakai ulang
  // tiap job — bukan kunci idempotensi. Batch lain yang terisi adalah
  // kunci idempotensi klien/orchestrator: retry mengembalikan usage lama.
  const batchIdempoten = batch !== '' && !['shorts', 'animasi', 'dracin'].includes(batch)

  const usageLama = () => batchIdempoten
    ? db.prepare(
        "SELECT id, cost, premium_credit FROM nexabot_usage WHERE user_id = ? AND batch_id = ? AND status = 'used' ORDER BY id ASC LIMIT 1",
      ).get(walletUserId, batch) as { id: number; cost: number; premium_credit: number } | undefined
    : undefined
  const hasilIdempoten = (lama: { id: number; cost: number; premium_credit: number }): PotongSaldo => ({
    ok: true,
    hasil: {
      balance: ensureBalanceRow(walletUserId),
      deducted: Number(lama.premium_credit) > 0 ? 0 : Number(lama.cost) || 0,
      usageId: lama.id,
      unlimited: !(Number(lama.cost) > 0) && !(Number(lama.premium_credit) > 0),
      expiresAt: null,
      premiumDeducted: Number(lama.premium_credit) || 0,
      premiumCredits: premiumCredits(walletUserId),
      idempoten: true,
    },
  })
  const lamaAwal = usageLama()
  if (lamaAwal) return hasilIdempoten(lamaAwal)

  // Model lama yang sudah dihapus: tolak sebelum paket/saldo disentuh supaya
  // klien lama tidak membayar untuk generate yang tidak akan pernah jalan.
  if (isRemovedNexabotModelName(model)) {
    return {
      ok: false,
      error: 'Model video ARKX Nxbot tersebut sudah dihapus. Pilih Omni Flash 1.2 atau Omni Lama 10s.',
      balance,
      packages: getNexabotPricing().packages,
    }
  }

  // Paket Unlimited aktif → generate gratis. Usage tetap dicatat (cost 0)
  // supaya jumlah generate per user tetap terlihat di riwayat/statistik.
  // Untuk Omni/GPT Image, Premium Booster juga dihitung; untuk music/tts
  // paket itu sengaja diabaikan server, bukan klien.
  // Model premium dibayar dari saldo Premium Credit bila ada, selain itu
  // saldo Rupiah — kecuali ARKXVIDS 2.0 bila paket Unlimited Premium
  // NexaVids 2.0 aktif: generate gratis tanpa menyentuh Premium Credit.
  // Paket Unlimited/Booster biasa tetap tidak menggratiskan model premium.
  const premiumModel = isPremiumCreditModelName(model)
  const unitButuh = premiumUnitsForModel(model)
  const pkg = isNexavidsModelName(model)
    ? getActiveNexavidsPackage(walletUserId)
    : premiumModel
      ? undefined
      : getActivePackageForModel(walletUserId, model)

  const gratisBooster = isBoosterModelName(model)
  const pricing = getNexabotPricing()
  // Model berharga khusus (mis. ElevenLabs 0,02 kredit) memakai tarifnya sendiri.
  const cost = pkg ? 0 : nexabotPriceForModel(model, pricing.price)

  const saldoKurang = (saldoKini: number): PotongSaldo => {
    // Varian termurah yang MEMBEBASKAN MODE INI disebut supaya user punya
    // jalan keluar paling ringan. Booster tidak ditawarkan untuk music/tts —
    // ia tidak akan menggratiskan mode itu.
    const kandidat = pricing.packages.filter((p) => gratisBooster || !NEXABOT_SCOPED_SLUGS.includes(p.slug))
    const daftar = kandidat.length ? kandidat : pricing.packages
    const entry = daftar.reduce((a, b) => (b.price < a.price ? b : a), daftar[0])
    return {
      ok: false,
      error: premiumModel
        ? `Saldo ARKX Nxbot tidak cukup (Rp ${saldoKini.toLocaleString('id-ID')}) dan tidak ada Premium Credit aktif. Butuh Rp ${cost.toLocaleString('id-ID')} atau ${(unitButuh / 4).toLocaleString('id-ID')} Premium Credit${isNexavidsModelName(model) ? ', atau ambil Paket Unlimited Premium NexaVids 2.0 Rp15.000/hari' : ''} — top up di halaman Top Up ARKX Nxbot.`
        : `Saldo ARKX Nxbot tidak cukup (Rp ${saldoKini.toLocaleString('id-ID')}). Butuh Rp ${cost.toLocaleString('id-ID')} — top up dulu atau ambil Paket ${entry.label} Rp ${entry.price.toLocaleString('id-ID')} / ${entry.days} hari.`,
      balance: saldoKini,
      required: cost,
      packages: pricing.packages,
    }
  }

  // Cek saldo, potong, dan catat usage dalam SATU transaksi dengan saldo
  // dibaca ulang di dalamnya: keputusan tidak memakai angka basi, update
  // saldo bersyarat `balance >= cost` sehingga saldo tidak pernah negatif,
  // dan kalau insert gagal potongan ikut rollback (tidak ada potongan
  // tanpa baris usage yang bisa direfund).
  const potong = db.transaction((): PotongSaldo => {
    const lama = usageLama()
    if (lama) return hasilIdempoten(lama)
    const saldoKini = ensureBalanceRow(walletUserId)
    const punyaPremium = !pkg && premiumModel && premiumUnits(walletUserId) >= unitButuh
    if (!punyaPremium && saldoKini < cost) return saldoKurang(saldoKini)

    let premiumLotId = 0
    let premiumAllocations = ''
    if (punyaPremium) {
      const hasilPremium = consumePremiumUnitsDetailed(walletUserId, unitButuh)
      if (hasilPremium) {
        premiumLotId = hasilPremium.lotId
        premiumAllocations = JSON.stringify(hasilPremium.allocations)
      }
      // Premium gagal dipotong (mis. lot kedaluwarsa di tengah): JANGAN
      // jatuh ke potongan Rupiah tanpa cek — jalur Rupiah di bawah tetap
      // bersyarat saldo cukup, selain itu ditolak saldoKurang.
    }
    if (cost > 0 && !premiumLotId) {
      const changed = db.prepare(
        'UPDATE nexabot_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance >= ?',
      ).run(cost, walletUserId, cost)
      if ((changed.changes ?? 0) === 0) return saldoKurang(ensureBalanceRow(walletUserId))
    }
    const insert = db.prepare('INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status, premium_credit, premium_lot_id, premium_lot_allocations) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(walletUserId, model || '', cost, batch, 'used', premiumLotId ? unitButuh : 0, premiumLotId, premiumAllocations)
    const updated = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    return {
      ok: true,
      hasil: {
        balance: updated.balance,
        deducted: premiumLotId ? 0 : cost,
        usageId: Number(insert.lastInsertRowid),
        unlimited: !!pkg,
        expiresAt: pkg?.expires_at || null,
        premiumDeducted: premiumLotId ? unitButuh : 0,
        premiumCredits: premiumCredits(walletUserId),
      },
    }
  })

  try {
    return potong()
  } catch (error: any) {
    // Balapan antar-proses: unique index parsial batch_id menolak insert
    // kedua dan transaksi (termasuk potongannya) sudah rollback — kembalikan
    // usage pemenang balapan sebagai hasil idempoten.
    if (batchIdempoten && /UNIQUE constraint failed/i.test(String(error?.message || error))) {
      const lama = usageLama()
      if (lama) return hasilIdempoten(lama)
    }
    throw error
  }
}

export interface CekSaldoGenerate {
  ok: boolean
  /** Saldo Rupiah wallet efektif saat ini. */
  balance: number
  /** Tarif otoritatif satu generate model ini (0 bila gratis paket/admin). */
  perGenerate: number
  /** Total yang harus tersedia untuk `jumlahGenerate` generate. */
  required: number
  /** Gratis karena admin atau paket Unlimited/Booster yang membebaskan model ini. */
  gratis: boolean
  error?: string
}

/**
 * Cek saldo di muka untuk beberapa generate sekaligus (mis. batch Drama
 * Cina 6 scene) TANPA memotong apa pun. Aturan gratis/harga PERSIS sama
 * dengan potongSaldoNexabotServer: paket yang membebaskan model ini
 * (Unlimited semua-mode, atau Premium Booster untuk model visual) →
 * gratis; selain itu tarif nexabotPriceForModel dari pricing otoritatif.
 * Admin tidak pernah dipotong worker, jadi ikut gratis di sini.
 * Pemotongan sesungguhnya tetap per scene oleh worker seperti sebelumnya.
 */
export function cekSaldoUntukGenerate(
  userId: number,
  model: string,
  jumlahGenerate: number,
  opsi: { admin?: boolean; label?: string } = {},
): CekSaldoGenerate {
  const walletUserId = walletUserIdFor(userId)
  const balance = ensureBalanceRow(walletUserId)
  const jumlah = Math.max(1, Math.floor(jumlahGenerate) || 1)
  if (opsi.admin) return { ok: true, balance, perGenerate: 0, required: 0, gratis: true }
  const pkg = getActivePackageForModel(walletUserId, model)
  if (pkg) return { ok: true, balance, perGenerate: 0, required: 0, gratis: true }
  const perGenerate = nexabotPriceForModel(model, getNexabotPricing().price)
  const required = perGenerate * jumlah
  if (balance >= required) return { ok: true, balance, perGenerate, required, gratis: false }
  const label = opsi.label || `${jumlah} generate`
  return {
    ok: false,
    balance,
    perGenerate,
    required,
    gratis: false,
    error: `Saldo ARKX Nxbot tidak cukup untuk ${label}. Butuh Rp${required.toLocaleString('id-ID')} (${jumlah} × Rp${perGenerate.toLocaleString('id-ID')}), saldo kamu Rp${balance.toLocaleString('id-ID')} — top up dulu atau ambil Paket Unlimited/Booster di halaman Top Up ARKX Nxbot.`,
  }
}

/**
 * Kembalikan saldo untuk satu usage milik orchestrator.
 *
 * Dipanggil HANYA saat submit pasti tidak membuat job (429/4xx/auth gagal).
 * Tiket `consumed` berarti upstream sudah menerima job → tidak pernah direfund.
 * Idempoten: baris usage hanya `used` sekali, jadi refund kedua no-op.
 */
export function refundChargeForJob(usageId: number): { ok: boolean } {
  const refund = db.transaction(() => {
    const usage = db.prepare("SELECT id, user_id, cost, premium_credit, premium_lot_id, premium_lot_allocations FROM nexabot_usage WHERE id = ? AND status = 'used'").get(usageId) as
      | { id: number; user_id: number; cost: number; premium_credit: number; premium_lot_id: number; premium_lot_allocations: string }
      | undefined
    if (!usage) return { ok: false }
    const ticket = db.prepare('SELECT state FROM nexabot_charge_ticket WHERE usage_id = ?').get(usageId) as { state: string } | undefined
    if (ticket?.state === 'consumed') return { ok: false }
    db.prepare("DELETE FROM nexabot_charge_ticket WHERE usage_id = ? AND state = 'reserved'").run(usageId)
    const changed = db.prepare("UPDATE nexabot_usage SET status = 'refunded' WHERE id = ? AND status = 'used'").run(usageId)
    if (changed.changes === 0) return { ok: false }
    if (Number(usage.premium_credit) > 0) {
      restorePremiumUsage(usage)
    } else if (usage.cost > 0) {
      db.prepare('UPDATE nexabot_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(usage.cost, usage.user_id)
    }
    return { ok: true }
  })
  return refund()
}


/** Saldo Rupiah wallet efektif user (untuk cek pra-charge batch). */
export function saldoNexabotServer(userId: number): number {
  return ensureBalanceRow(walletUserIdFor(userId))
}

/**
 * Potong saldo Rupiah sebesar nominal persis yang diminta pemanggil,
 * idempoten per kunci batch_id. Berbeda dari potongSaldoNexabotServer:
 * TIDAK memakai tarif model, paket Unlimited, atau Premium Credit —
 * nominalnya adalah snapshot harga pemanggil (Affiliate V2 Fase 2
 * Paket 3, yang harga final dan perlakuan Unlimited/Premium-nya belum
 * diputuskan user, jadi jalur ini hanya boleh dipakai dengan snapshot
 * yang sudah ditetapkan eksplisit). Saldo kurang gagal tanpa menyentuh
 * saldo; kunci yang sama mengembalikan usage lama tanpa potong lagi,
 * dan kunci yang sama dengan nominal berbeda ditolak.
 */
export function potongSaldoNexabotNominal(
  userId: number,
  amount: number,
  batchId: string,
  model = 'affiliate_v2',
): PotongSaldo {
  const walletUserId = walletUserIdFor(userId)
  const balance = ensureBalanceRow(walletUserId)
  const batch = String(batchId ?? '').trim().slice(0, 200)
  const nominal = Math.floor(amount)
  if (!batch || !Number.isFinite(amount) || nominal <= 0 || nominal !== amount) {
    return {
      ok: false,
      error: 'Nominal potongan dan kunci idempotensi wajib sah.',
      balance,
      packages: getNexabotPricing().packages,
    }
  }
  const usageLama = () =>
    db.prepare(
      "SELECT id, cost, premium_credit FROM nexabot_usage WHERE user_id = ? AND batch_id = ? AND status = 'used' ORDER BY id ASC LIMIT 1",
    ).get(walletUserId, batch) as { id: number; cost: number; premium_credit: number } | undefined
  const hasilLama = (lama: { id: number; cost: number; premium_credit: number }): PotongSaldo =>
    Number(lama.cost) === nominal && !(Number(lama.premium_credit) > 0)
      ? {
          ok: true,
          hasil: {
            balance: ensureBalanceRow(walletUserId),
            deducted: nominal,
            usageId: lama.id,
            unlimited: false,
            expiresAt: null,
            premiumDeducted: 0,
            premiumCredits: premiumCredits(walletUserId),
            idempoten: true,
          },
        }
      : {
          ok: false,
          error: 'Kunci idempotensi ini sudah dipakai potongan dengan nominal berbeda.',
          balance: ensureBalanceRow(walletUserId),
          required: nominal,
          packages: getNexabotPricing().packages,
        }
  const lamaAwal = usageLama()
  if (lamaAwal) return hasilLama(lamaAwal)

  const potong = db.transaction((): PotongSaldo => {
    const lama = usageLama()
    if (lama) return hasilLama(lama)
    const saldoKini = ensureBalanceRow(walletUserId)
    if (saldoKini < nominal) {
      return {
        ok: false,
        error: `Saldo ARKX Nxbot tidak cukup (Rp ${saldoKini.toLocaleString('id-ID')}). Butuh Rp ${nominal.toLocaleString('id-ID')} — top up dulu di halaman Top Up ARKX Nxbot.`,
        balance: saldoKini,
        required: nominal,
        packages: getNexabotPricing().packages,
      }
    }
    const changed = db.prepare(
      'UPDATE nexabot_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance >= ?',
    ).run(nominal, walletUserId, nominal)
    if ((changed.changes ?? 0) === 0) {
      return {
        ok: false,
        error: 'Saldo ARKX Nxbot tidak cukup — top up dulu di halaman Top Up ARKX Nxbot.',
        balance: ensureBalanceRow(walletUserId),
        required: nominal,
        packages: getNexabotPricing().packages,
      }
    }
    const insert = db.prepare(
      'INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status, premium_credit, premium_lot_id, premium_lot_allocations) VALUES (?, ?, ?, ?, ?, 0, 0, ?)',
    ).run(walletUserId, model || 'affiliate_v2', nominal, batch, 'used', '')
    return {
      ok: true,
      hasil: {
        balance: ensureBalanceRow(walletUserId),
        deducted: nominal,
        usageId: Number(insert.lastInsertRowid),
        unlimited: false,
        expiresAt: null,
        premiumDeducted: 0,
        premiumCredits: premiumCredits(walletUserId),
      },
    }
  })
  try {
    return potong()
  } catch (error: any) {
    if (/UNIQUE constraint failed/i.test(String(error?.message || error))) {
      const lama = usageLama()
      if (lama) return hasilLama(lama)
    }
    throw error
  }
}

export interface RefundNominalHasil {
  ok: boolean
  /** true bila panggilan ini yang mengembalikan; false bila sudah refund. */
  refunded: boolean
  amount: number
}

/**
 * Refund idempoten satu usage nominal: usage yang sudah refunded
 * menjawab ok dengan refunded:false dan nominal aslinya, jadi pemanggil
 * yang mengulang sesudah crash bisa mencatat refund-nya tanpa dobel.
 * Usage tidak ditemukan menjawab ok:false.
 */
export function refundSaldoNexabotNominal(usageId: number): RefundNominalHasil {
  const refund = db.transaction((): RefundNominalHasil => {
    const usage = db.prepare(
      'SELECT id, user_id, cost, premium_credit, premium_lot_id, premium_lot_allocations, status FROM nexabot_usage WHERE id = ?',
    ).get(usageId) as
      | { id: number; user_id: number; cost: number; premium_credit: number; premium_lot_id: number; premium_lot_allocations: string; status: string }
      | undefined
    if (!usage) return { ok: false, refunded: false, amount: 0 }
    if (usage.status === 'refunded') {
      return { ok: true, refunded: false, amount: Number(usage.premium_credit) > 0 ? 0 : Number(usage.cost) || 0 }
    }
    const changed = db.prepare(
      "UPDATE nexabot_usage SET status = 'refunded' WHERE id = ? AND status = 'used'",
    ).run(usageId)
    if ((changed.changes ?? 0) === 0) return { ok: false, refunded: false, amount: 0 }
    if (Number(usage.premium_credit) > 0) {
      restorePremiumUsage(usage)
      return { ok: true, refunded: true, amount: 0 }
    }
    if (usage.cost > 0) {
      db.prepare(
        'UPDATE nexabot_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?',
      ).run(usage.cost, usage.user_id)
    }
    return { ok: true, refunded: true, amount: Number(usage.cost) || 0 }
  })
  return refund()
}

router.post('/deduct', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })

    const { model, batch_id } = req.body ?? {}
    const potong = potongSaldoNexabotServer(userId, model, batch_id)
    // (lihat catatan di affiliateBulkWorker: `=== false`, bukan `!x.ok`.)
    if (potong.ok === false) {
      return res.status(400).json({
        error: potong.error,
        balance: potong.balance,
        ...(potong.required !== undefined ? { required: potong.required } : {}),
        packages: potong.packages,
      })
    }
    res.json({
      balance: potong.hasil.balance,
      deducted: potong.hasil.deducted,
      usage_id: potong.hasil.usageId,
      unlimited: potong.hasil.unlimited,
      expires_at: potong.hasil.expiresAt,
      premium_deducted: potong.hasil.premiumDeducted,
      premium_credits: potong.hasil.premiumCredits,
      ...(potong.hasil.idempoten ? { idempotent: true } : {}),
    })
  } catch (error) {
    console.error('ARKX Nxbot deduct error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/refund', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: 'Unauthorized' })
    const walletUserId = walletUserIdFor(userId)

    // `usage_id` adalah cara presisi (dikembalikan /deduct). batch_id disimpan
    // sebagai cadangan untuk pemanggil lama.
    const { usage_id, batch_id } = req.body

    // Umur dihitung di SQL (UTC) supaya tidak bergantung pada zona waktu server
    // maupun format teks created_at.
    const kolom = `id, cost, premium_credit, premium_lot_id, premium_lot_allocations, CAST((julianday('now') - julianday(created_at)) * 86400000 AS INTEGER) AS age_ms`
    type UsageRefund = { id: number; cost: number; premium_credit: number; premium_lot_id: number; premium_lot_allocations: string; age_ms: number }
    let usage: UsageRefund | undefined
    if (usage_id) {
      usage = db.prepare(`SELECT ${kolom} FROM nexabot_usage WHERE user_id = ? AND id = ? AND status = 'used'`).get(walletUserId, usage_id) as UsageRefund | undefined
    } else if (batch_id) {
      usage = db.prepare(`SELECT ${kolom} FROM nexabot_usage WHERE user_id = ? AND batch_id = ? AND status = 'used'`).get(walletUserId, batch_id) as UsageRefund | undefined
    }

    if (!usage) return res.status(404).json({ error: 'Usage not found' })

    // P0-10: tolak refund klien bila job sudah dibuat upstream (bukti tiket
    // relay). Refund tetap boleh untuk job yang tidak pernah dibuat / gagal
    // sebelum submit — jalur resume & catch error frontend mengandalkan ini.
    const gate = canClientRefund('nexabot', usage.id)
    if (gate.ok === false) {
      logPaymentVerify({ source: 'nexabot-wallet', refTable: 'nexabot_usage', refId: usage.id, amount: usage.cost, action: 'client_refund_denied', detail: gate.error })
      return res.status(409).json({ error: gate.error })
    }

    // Usage ber-cost 0 (paket Unlimited) tidak mengembalikan uang apa pun, jadi
    // jendela ini tidak berlaku — menandainya refunded hanya merapikan riwayat.
    if (usage.cost > 0 && usage.age_ms > NEXABOT_REFUND_WINDOW_MS) {
      return res.status(400).json({
        error: 'Refund hanya berlaku untuk generate dalam 60 menit terakhir. Hubungi admin kalau generate-nya gagal padahal saldo sudah terpotong.',
        refunded: 0,
      })
    }

    // Conditional update + kredit dalam satu transaksi: dua panggilan
    // bersamaan hanya satu yang mengkredit (pola ARKX Drghi), dan status
    // tidak pernah berubah tanpa saldo yang benar-benar kembali.
    let premiumRestored = 0
    const refunded = db.transaction(() => {
      const changed = db.prepare("UPDATE nexabot_usage SET status = 'refunded' WHERE id = ? AND status = 'used'").run(usage.id)
      if (changed.changes === 0) return false
      // Usage dari paket Unlimited ber-cost 0 → tidak ada yang perlu dikembalikan,
      // tapi tetap ditandai refunded supaya tidak dihitung sebagai generate sukses.
      // Usage Premium Credit kembali sebagai kredit ke lot asalnya (bila lot
      // masih aktif), bukan Rupiah.
      if (Number(usage.premium_credit) > 0) {
        premiumRestored = restorePremiumUsage(usage)
      } else if (usage.cost > 0) {
        db.prepare('UPDATE nexabot_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(usage.cost, walletUserId)
      }
      return true
    })()
    if (!refunded) return res.status(404).json({ error: 'Usage not found' })
    logPaymentVerify({ source: 'nexabot-wallet', refTable: 'nexabot_usage', refId: usage.id, amount: usage.cost, action: 'client_refund' })

    const updated = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(walletUserId) as { balance: number }
    res.json({
      balance: updated.balance,
      refunded: Number(usage.premium_credit) > 0 ? 0 : usage.cost,
      premium_refunded_units: premiumRestored,
      premium_credits: premiumCredits(walletUserId),
    })
  } catch (error) {
    console.error('ARKX Nxbot refund error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Laporan biaya upstream: apakah paket Unlimited mensubsidi? ─────────────
// GET /api/nexabot/admin/upstream-usage?days=30
//
// Menjawab pertanyaan yang tidak bisa dijawab pembukuan lokal: untuk setiap
// member, berapa job yang memakai kuota upstream, dengan kredensial JENIS apa,
// dan berapa yang benar-benar dilaporkan upstream sebagai biaya.
//
// Yang sengaja TIDAK dilakukan: menebak biaya. Kalau upstream tidak melaporkan
// angka untuk sebuah job, nilainya NULL dan job itu masuk hitungan
// `jobs_cost_unknown` — tidak diisi dengan harga lokal supaya angkanya terlihat
// rapi. Justru harga lokal untuk member Unlimited adalah 0, dan itu sumber
// subsidinya: `jobs_api_key` besar + `local_revenue` 0 berarti job member itu
// dibayar oleh pemilik API key, bukan oleh member yang sudah bayar flat.
router.get('/admin/upstream-usage', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const hari = Math.min(365, Math.max(1, Number(req.query.days) || 30))
    const sejakMs = Date.now() - hari * 24 * 60 * 60 * 1000

    const perUser = db.prepare(`
      SELECT user_id,
             COUNT(*) AS jobs,
             SUM(CASE WHEN credential_kind = 'cookie'  THEN 1 ELSE 0 END) AS jobs_cookie,
             SUM(CASE WHEN credential_kind = 'api-key' THEN 1 ELSE 0 END) AS jobs_api_key,
             SUM(CASE WHEN cost_value IS NOT NULL THEN 1 ELSE 0 END) AS jobs_cost_known,
             SUM(CASE WHEN cost_value IS NULL     THEN 1 ELSE 0 END) AS jobs_cost_unknown,
             SUM(COALESCE(cost_value, 0)) AS cost_known_sum,
             SUM(CASE WHEN credential_source = 'master' THEN 1 ELSE 0 END) AS jobs_master,
             SUM(CASE WHEN credential_source = 'client-master' THEN 1 ELSE 0 END) AS jobs_client_master,
             SUM(CASE WHEN credential_source IN ('own-key', 'own-cookie') THEN 1 ELSE 0 END) AS jobs_own,
             MAX(created_at) AS last_job_at
      FROM nexabot_upstream_usage
      WHERE created_at >= ?
      GROUP BY user_id
      ORDER BY jobs DESC
    `).all(sejakMs) as Array<{
      user_id: number | null
      jobs: number
      jobs_cookie: number
      jobs_api_key: number
      jobs_cost_known: number
      jobs_cost_unknown: number
      cost_known_sum: number
      jobs_master: number
      jobs_client_master: number
      jobs_own: number
      last_job_at: number
    }>

    // Kredensial per member: dua sidik jari berbeda = member memakai kredensial
    // miliknya sendiri DAN kredensial lain (biasanya induk) di jendela yang sama.
    const kredensial = db.prepare(`
      SELECT user_id, credential_kind, credential_source, credential_fingerprint,
             COUNT(*) AS jobs, MAX(created_at) AS last_job_at
      FROM nexabot_upstream_usage
      WHERE created_at >= ?
      GROUP BY user_id, credential_kind, credential_source, credential_fingerprint
      ORDER BY jobs DESC
    `).all(sejakMs) as Array<{
      user_id: number | null
      credential_kind: string
      credential_source: string
      credential_fingerprint: string
      jobs: number
      last_job_at: number
    }>

    const aktif = db.prepare(`
      SELECT user_id, MAX(expires_at) AS expires_at
      FROM nexabot_topup
      WHERE kind = 'unlimited' AND status = 'approved'
        AND expires_at IS NOT NULL AND datetime(expires_at) > datetime('now')
      GROUP BY user_id
    `).all() as Array<{ user_id: number; expires_at: string }>

    // Pemasukan lokal (harga yang benar-benar dipotong ke member) di jendela yang
    // sama. Untuk member Unlimited angkanya 0 — memang itu yang dijanjikan.
    const lokal = db.prepare(`
      SELECT user_id, COUNT(*) AS generates, SUM(cost) AS revenue
      FROM nexabot_usage
      WHERE created_at >= datetime('now', ?)
      GROUP BY user_id
    `).all(`-${hari} days`) as Array<{ user_id: number; generates: number; revenue: number }>

    const idTerpakai = perUser.map((r) => r.user_id).filter((v): v is number => typeof v === 'number')
    const email = new Map<number, string>()
    if (idTerpakai.length > 0) {
      const tanda = idTerpakai.map(() => '?').join(',')
      for (const u of db.prepare(`SELECT id, email FROM users WHERE id IN (${tanda})`).all(...idTerpakai) as Array<{ id: number; email: string }>) {
        email.set(u.id, u.email)
      }
    }

    const unlimitedByUser = new Map(aktif.map((r) => [r.user_id, r.expires_at]))
    const lokalByUser = new Map(lokal.map((r) => [r.user_id, r]))

    // Gabungan TIGA sumber: yang punya pemakaian upstream, yang punya pemakaian
    // lokal, dan yang paketnya sedang aktif. Tanpa penggabungan ini, member yang
    // membayar lokal tetapi job-nya tidak teratribusi (relay ini boleh dipanggil
    // tanpa JWT app) hilang dari total — padahal justru itu sisi pemasukannya,
    // dan menghilangkannya membuat subsidinya terlihat lebih besar dari fakta.
    const semuaId = new Set<number | null>()
    for (const r of perUser) semuaId.add(r.user_id)
    for (const r of lokal) semuaId.add(r.user_id)
    for (const r of aktif) semuaId.add(r.user_id)

    const baris = [...semuaId]
      .map((uid) => {
        const up = perUser.find((r) => r.user_id === uid)
        const kred = kredensial.filter((k) => k.user_id === uid)
        const rev = uid === null ? undefined : lokalByUser.get(uid)
        const cost = up?.cost_known_sum ?? 0
        const pemasukan = rev?.revenue ?? 0
        return {
          user_id: uid,
          email: uid === null ? null : email.get(uid) || null,
          unlimited_active: uid === null ? false : unlimitedByUser.has(uid),
          unlimited_expires_at: uid === null ? null : unlimitedByUser.get(uid) || null,
          jobs: up?.jobs ?? 0,
          jobs_cookie: up?.jobs_cookie ?? 0,
          jobs_api_key: up?.jobs_api_key ?? 0,
          jobs_cost_known: up?.jobs_cost_known ?? 0,
          jobs_cost_unknown: up?.jobs_cost_unknown ?? 0,
          cost_known_sum: Number(cost.toFixed(4)),
          // Sumber kredensial dipisah supaya pertanyaan "siapa jalan di kunci saya"
          // bisa dijawab langsung: 'master' = relay menyuntikkan kunci server,
          // 'client-master' = kunci induk MASIH dikirim klien (artinya ia beredar
          // di browser dan perlu ditarik), 'own' = kunci/cookie member sendiri.
          jobs_master: up?.jobs_master ?? 0,
          jobs_client_master: up?.jobs_client_master ?? 0,
          jobs_own: up?.jobs_own ?? 0,
          last_job_at: up?.last_job_at ?? null,
          local_generates: rev?.generates ?? 0,
          local_revenue: pemasukan,
          // Hanya berarti saat ada job yang biayanya dilaporkan upstream.
          subsidy_known: Number((cost - pemasukan).toFixed(4)),
          credentials: kred.map((k) => ({
            kind: k.credential_kind,
            source: k.credential_source,
            fingerprint: k.credential_fingerprint,
            jobs: k.jobs,
            last_job_at: k.last_job_at,
          })),
        }
      })
      .sort((a, b) => b.jobs - a.jobs || b.local_revenue - a.local_revenue)
    const jumlah = (f: (r: (typeof baris)[number]) => number) => baris.reduce((a, r) => a + f(r), 0)

    res.json({
      window_days: hari,
      since: sejakMs,
      note:
        'cost_known_sum hanya menjumlahkan job yang biayanya DILAPORKAN upstream; ' +
        'jobs_cost_unknown adalah sisanya dan sengaja tidak ditaksir. ' +
        'subsidy_known = biaya upstream yang diketahui − pemasukan lokal pada jendela ini. ' +
        'jobs_api_key besar pada member yang unlimited_active menandakan job-nya dibayar kredensial API key, bukan paketnya. ' +
        'jobs_master = job yang memakai kunci induk server (disuntikkan relay). ' +
        'jobs_client_master = kunci induk yang MASIH dikirim klien — artinya kunci itu masih ada di browser member dan sebaiknya ditarik dari peredaran.',
      totals: {
        jobs: jumlah((r) => r.jobs),
        jobs_cookie: jumlah((r) => r.jobs_cookie),
        jobs_api_key: jumlah((r) => r.jobs_api_key),
        jobs_cost_known: jumlah((r) => r.jobs_cost_known),
        jobs_cost_unknown: jumlah((r) => r.jobs_cost_unknown),
        cost_known_sum: Number(jumlah((r) => r.cost_known_sum).toFixed(4)),
        local_revenue: jumlah((r) => r.local_revenue),
        subsidy_known: Number(jumlah((r) => r.subsidy_known).toFixed(4)),
        jobs_master: jumlah((r) => r.jobs_master),
        jobs_client_master: jumlah((r) => r.jobs_client_master),
        jobs_own: jumlah((r) => r.jobs_own),
      },
      users: baris,
    })
  } catch (error) {
    console.error('ARKX Nxbot upstream usage report error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ── Operasi admin: Lepas lane macet ─────────────────────────────────────────
// Lane ARKX Nxbot adalah latch in-memory (shared/nexabotProxy.ts). Job yang sudah
// selesai di sisi ARKX Nxbot tapi tidak pernah dipoll sampai selesai oleh
// kliennya (mis. member menutup tab setelah job selesai, lalu tidak kembali)
// tinggal menghuni lane sampai idleMs (2 mnt) atau maxHoldMs (25 mnt).
// Endpoint ini membebaskannya tanpa menunggu waktu habis; catatan: kalau ada
// job yang benar-benar masih berjalan, submit berikutnya ditolak lagi sekali
// oleh upstream (cooldown dipasang ulang) — tidak pernah membuat job ganda.
router.post('/admin/lane/clear', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const { jobs, cooldowns } = clearNexabotLanes()
  console.warn(`[nexabot-wallet] admin ${req.user?.id} mengosongkan lane ARKX Nxbot (jobs=${jobs}, cooldowns=${cooldowns})`)
  res.json({ ok: true, cleared_jobs: jobs, cleared_cooldowns: cooldowns })
})

export default router
