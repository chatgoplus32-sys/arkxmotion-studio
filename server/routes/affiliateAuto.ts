import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { potongSaldoNexabotServer } from '../routes/nexabotWallet.js'
import { isAdminUser, izinkanJobSegmen } from '../lib/nexabotChargeTicket.js'
import {
  bacaBulkRunUntukKlien,
  buatBulkRun,
  ambilBulkRunAktifCampaign,
  ambilBulkRunTerakhirCampaign,
  mintaBerhentiBulkRun,
  jalankanBulkRun,
  pilihVarianBulkRun,
  tambahLogBulkRun,
  durasiVideoAffiliate,
  BulkRunAktifError,
} from '../lib/affiliateBulkWorker.js'
import { bulkCookieEligible } from '../lib/nexabotAccounts.js'
import { studioQuotaStatus } from '../lib/studioAi.js'
import { parseVarianProdukAffiliate, rencanaKlipSegmenAffiliate, MAKS_RETRY_SEGMEN_AFFILIATE } from '../../shared/affiliatePov.js'
import { gabungKlipSegmenAffiliate } from '../lib/affiliateSegmen.js'
import { jaminNarasiAffiliate } from '../lib/affiliateNarasi.js'
import { storeMedia, DISK_FILE_BASE } from '../lib/mediaStorage.js'
import {
  addSocialConnection, listSocialConnections, deleteSocialConnection,
  addScheduledPost, listScheduledPosts, deleteScheduledPost, getSocialConnectionFull, listPippitAccounts,
  socialCryptoReady, type SocialPlatform,
} from '../lib/socialPosting.js'

// ARKX Affiliate Automation (MVP): produk -> campaign -> varian script/video.
// Terpisah dari affiliate referral/komisi (/api/affiliate). Tanpa scraping
// marketplace: data produk diisi manual oleh user, URL hanya divalidasi dan
// marketplace dideteksi dari domain. Script dibuat di frontend lewat relay
// Gemini yang sudah ada (/api/public/studio-ai, pola HealthAnimPage), lalu
// variannya disimpan lewat endpoint ini. Semua query scoped user_id.

const router = Router()

export const MARKETPLACES = ['shopee', 'tokopedia', 'tiktok', 'lazada', 'lainnya'] as const

/** Gaya konten yang diizinkan — cermin STYLES di src/pages/AffiliateAutomation.tsx. */
export const AFFILIATE_STYLES = [
  'UGC Product', 'Product Demo', 'Product Review', 'Unboxing', 'Unboxing POV', 'Review POV',
  'Pamer Varian Model Berjalan', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling',
] as const

/** Cek domain dengan endsWith (bukan includes) supaya shopee.evil.com atau
 *  myshopee-x.com tidak ikut terdeteksi sebagai Shopee. */
function hostMilik(host: string, ...domain: string[]): boolean {
  return domain.some((d) => host === d || host.endsWith(`.${d}`))
}

export function deteksiMarketplace(url: string): string {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return 'lainnya'
  }
  // Termasuk shortlink resmi: s.shopee.co.id, shp.ee, tokopedia.link.
  if (hostMilik(host, 'shopee.co.id', 'shp.ee')) return 'shopee'
  if (hostMilik(host, 'tokopedia.com', 'tokopedia.link')) return 'tokopedia'
  if (hostMilik(host, 'tiktok.com')) return 'tiktok'
  if (hostMilik(host, 'lazada.co.id', 'lazada.com')) return 'lazada'
  return 'lainnya'
}

export function urlValid(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** URL gambar harus https (bukan http) supaya tidak mixed-content dan tidak
 *  merender URL arbitrer sebagai <img>/<video>. */
export function httpsUrlValid(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

export function characterImageValid(url: string): boolean {
  return url === '' || httpsUrlValid(url)
}

/** Varian `generating` dianggap macet kalau tidak ada kabar lebih dari ini —
 *  polling ARKX Nxbot maksimal ~20 menit, jadi 30 menit sudah aman. */
export const STALE_GENERATING_MINUTES = 30

/** Kembalikan varian `generating` milik user yang sudah kedaluwarsa ke
 *  `failed` supaya campaign tidak macet selamanya dan bisa di-retry bulk.
 *  Dipakai di endpoint baca (summary/varian) — jam server yang dipakai,
 *  bukan jam browser, supaya konsisten. */
export function pulihkanVarianMacet(userId: number): number {
  const info = db.prepare(
    `UPDATE affiliate_auto_variant
     SET status = 'failed',
         error = 'Generate terhenti (tab ditutup / koneksi putus) — silakan Retry.',
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = ? AND status = 'generating'
       AND updated_at < datetime('now', '-' || ? || ' minutes')`,
  ).run(userId, STALE_GENERATING_MINUTES)
  return info.changes
}

export function countValid(count: unknown): number | null {
  const n = Number(count)
  if (!Number.isInteger(n) || n < 1 || n > 30) return null
  return n
}

const teks = (v: unknown, maks: number) => String(v ?? '').trim().slice(0, maks)
const idValid = (v: unknown) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Validasi isi varian script; kembalikan pesan error yang menyebut varian
 *  ke berapa, atau null kalau semua lengkap. */
export function varianScriptError(variants: any[]): string | null {
  for (let i = 0; i < variants.length; i++) {
    const v = variants[i] || {}
    if (!teks(v.hook, 500)) return `Varian ke-${i + 1}: hook wajib diisi`
    if (!teks(v.script, 3000)) return `Varian ke-${i + 1}: script wajib diisi`
    if (!teks(v.video_prompt, 3000)) return `Varian ke-${i + 1}: video_prompt wajib diisi`
  }
  return null
}

function produkMilik(userId: number, id: number) {
  return db.prepare('SELECT * FROM affiliate_auto_product WHERE id = ? AND user_id = ?').get(id, userId) as any
}
function campaignMilik(userId: number, id: number) {
  return db.prepare('SELECT * FROM affiliate_auto_campaign WHERE id = ? AND user_id = ?').get(id, userId) as any
}

// ── Batas P1-6 (disetujui user 2026-12-07) ──────────────────────────────
// Ditegakkan di server; frontend hanya menampilkan pesan error lewat toast.
export const MAKS_PRODUK_PER_USER = 50
export const MAKS_CAMPAIGN_PER_PRODUK = 10
// Generate massal: batas harian dinaikkan dari 20 script / 30 video agar
// satu campaign bisa digenerate banyak sekaligus. Script tetap dibatasi
// pemakaian relay studio-ai per panggilan di sisi lain; video non-admin
// tetap terpotong saldo per video.
export const MAKS_SCRIPT_PER_HARI = 100
export const MAKS_VIDEO_PER_HARI = 100

/** Parameter query yang tidak mengubah produknya — dibuang saat membandingkan
 *  URL produk supaya link yang sama dengan embel-embel tracking berbeda
 *  tetap ketahuan duplikat. */
const PARAM_TRACKING = new Set([
  'fbclid', 'gclid', 'gbraid', 'wbraid', 'dclid', 'msclkid', 'yclid',
  'mc_cid', 'mc_eid', 'igshid', 'spm', 'affiliate_id', 'aff_id', 'aff_sub',
  'vero_id', 'vero_conv', 'srsltid',
])

/** Normalisasi URL produk untuk dedup: host lowercase tanpa `www.`,
 *  protokol disamakan ke https:, fragment dan trailing slash dibuang,
 *  parameter tracking dibuang, sisa parameter diurutkan. */
export function normalisasiUrlProduk(url: string): string {
  try {
    const u = new URL(url)
    let host = u.hostname.toLowerCase()
    if (host.startsWith('www.')) host = host.slice(4)
    const simpan = [...new Set(u.searchParams.keys())]
      .filter((k) => !k.toLowerCase().startsWith('utm_') && !PARAM_TRACKING.has(k.toLowerCase()))
      .sort()
    const query = new URLSearchParams()
    for (const k of simpan) for (const v of u.searchParams.getAll(k)) query.append(k, v)
    const path = u.pathname.replace(/\/+$/, '')
    const q = query.toString()
    return `https://${host}${path}${q ? `?${q}` : ''}`
  } catch {
    return url.trim().toLowerCase()
  }
}

function hitungProduk(userId: number): number {
  return (db.prepare('SELECT COUNT(*) n FROM affiliate_auto_product WHERE user_id = ?').get(userId) as { n: number }).n
}

/** Produk milik user dengan URL yang sama setelah normalisasi, atau null.
 *  Maks 50 produk/user jadi pemindaian ini murah; produk lama (sebelum
 *  normalisasi ada) ikut tercakup karena URL tersimpannya dinormalisasi
 *  juga saat dibandingkan. */
export function produkDuplikat(userId: number, url: string, kecualiId?: number): any | null {
  const norm = normalisasiUrlProduk(url)
  const rows = db.prepare('SELECT * FROM affiliate_auto_product WHERE user_id = ?').all(userId) as any[]
  return rows.find((r) => r.id !== kecualiId && normalisasiUrlProduk(r.url) === norm) ?? null
}

export type BatasError = { status: number; error: string }

/** Cek batas produk sebelum tambah: jumlah (429) dan duplikat (400). */
export function batasProdukError(userId: number, url: string): BatasError | null {
  if (hitungProduk(userId) >= MAKS_PRODUK_PER_USER) {
    return { status: 429, error: `Batas produk tercapai (maks ${MAKS_PRODUK_PER_USER} produk per akun). Hapus produk yang tidak dipakai dulu.` }
  }
  if (produkDuplikat(userId, url)) {
    return { status: 400, error: 'Produk ini sudah ada (URL yang sama sudah terdaftar).' }
  }
  return null
}

/** Cek batas campaign per produk (429 kalau penuh). */
export function batasCampaignError(userId: number, productId: number): BatasError | null {
  const n = (db.prepare('SELECT COUNT(*) n FROM affiliate_auto_campaign WHERE user_id = ? AND product_id = ?').get(userId, productId) as { n: number }).n
  if (n >= MAKS_CAMPAIGN_PER_PRODUK) {
    return { status: 429, error: `Batas campaign tercapai (maks ${MAKS_CAMPAIGN_PER_PRODUK} campaign per produk).` }
  }
  return null
}

/** Jumlah varian script yang dibuat user hari ini (jam server).
 *  Dihitung dari tabel pemakaian harian, BUKAN dari varian yang masih ada:
 *  menghapus varian tidak mengembalikan kuota (P1-1, audit 7 Des 2026 —
 *  dulu dihitung dari affiliate_auto_variant.created_at, jadi buat 20 →
 *  hapus semua → buat 20 lagi lolos terus). */
export function hitungScriptHariIni(userId: number): number {
  const row = db.prepare("SELECT jumlah FROM affiliate_auto_daily_usage WHERE user_id = ? AND hari = date('now', '+7 hours') AND jenis = 'script'").get(userId) as any
  return row?.jumlah ?? 0
}

export function catatScriptHariIni(userId: number, jumlah: number): void {
  db.prepare(
    `INSERT INTO affiliate_auto_daily_usage (user_id, hari, jenis, jumlah)
     VALUES (?, date('now', '+7 hours'), 'script', ?)
     ON CONFLICT(user_id, hari, jenis) DO UPDATE SET jumlah = jumlah + excluded.jumlah`,
  ).run(userId, jumlah)
}

/** Cek batas generate script harian (429 kalau jumlah baru melewati batas). */
export function batasScriptError(userId: number, jumlahBaru: number): BatasError | null {
  if (hitungScriptHariIni(userId) + jumlahBaru > MAKS_SCRIPT_PER_HARI) {
    return { status: 429, error: `Batas generate script harian tercapai (maks ${MAKS_SCRIPT_PER_HARI} varian per hari). Coba lagi besok.` }
  }
  return null
}

/** Jumlah video yang mulai digenerate user hari ini (jam server). */
export function hitungVideoHariIni(userId: number): number {
  const row = db.prepare("SELECT jumlah FROM affiliate_auto_daily_usage WHERE user_id = ? AND hari = date('now', '+7 hours') AND jenis = 'video'").get(userId) as any
  return row?.jumlah ?? 0
}

export function catatVideoHariIni(userId: number): void {
  db.prepare(
    `INSERT INTO affiliate_auto_daily_usage (user_id, hari, jenis, jumlah)
     VALUES (?, date('now', '+7 hours'), 'video', 1)
     ON CONFLICT(user_id, hari, jenis) DO UPDATE SET jumlah = jumlah + 1`,
  ).run(userId)
}

/** Cek batas generate video harian (429 kalau sudah penuh). */
export function batasVideoError(userId: number): BatasError | null {
  if (hitungVideoHariIni(userId) >= MAKS_VIDEO_PER_HARI) {
    return { status: 429, error: `Batas generate video harian tercapai (maks ${MAKS_VIDEO_PER_HARI} video per hari). Coba lagi besok.` }
  }
  return null
}

// ── Ringkasan dashboard ──────────────────────────────────────────────────
router.get('/summary', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user!.id
  pulihkanVarianMacet(userId)
  const hitung = (sql: string) => (db.prepare(sql).get(userId) as { n: number }).n
  res.json({
    products: hitung('SELECT COUNT(*) n FROM affiliate_auto_product WHERE user_id = ?'),
    campaigns: hitung('SELECT COUNT(*) n FROM affiliate_auto_campaign WHERE user_id = ?'),
    variants: hitung('SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ?'),
    done: hitung("SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ? AND status = 'done'"),
    failed: hitung("SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ? AND status = 'failed'"),
    generating: hitung("SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ? AND status IN ('queued','generating')"),
    scriptHariIni: hitungScriptHariIni(userId),
    scriptCap: MAKS_SCRIPT_PER_HARI,
    videoHariIni: hitungVideoHariIni(userId),
    videoCap: MAKS_VIDEO_PER_HARI,
    // Batas harian AI Studio member ini (script Gemini server + TTS narasi)
    // — terpisah dari kuota affiliate di atas; UI wajib membedakannya.
    aiStudio: studioQuotaStatus(userId),
  })
})

// ── Produk ───────────────────────────────────────────────────────────────
router.get('/products', authenticateToken, (req: AuthRequest, res: Response) => {
  const rows = db.prepare(
    'SELECT * FROM affiliate_auto_product WHERE user_id = ? ORDER BY id DESC LIMIT 200',
  ).all(req.user!.id)
  res.json({ products: rows })
})

router.post('/products', authenticateToken, (req: AuthRequest, res: Response) => {
  const url = teks(req.body?.url, 2000)
  const name = teks(req.body?.name, 300)
  if (!urlValid(url)) return res.status(400).json({ error: 'URL produk harus http/https yang valid' })
  if (!name) return res.status(400).json({ error: 'Nama produk wajib diisi' })
  const affiliateUrl = teks(req.body?.affiliate_url, 2000)
  if (affiliateUrl && !urlValid(affiliateUrl)) return res.status(400).json({ error: 'URL affiliate harus http/https yang valid' })
  const imageUrl = teks(req.body?.image_url, 2000)
  if (imageUrl && !httpsUrlValid(imageUrl)) return res.status(400).json({ error: 'URL gambar produk harus https yang valid' })
  // P1-6: batas jumlah produk dan dedup URL (setelah normalisasi).
  const batas = batasProdukError(req.user!.id, url)
  if (batas) return res.status(batas.status).json({ error: batas.error })
  // Marketplace selalu dihitung server dari URL — klien tidak boleh meng-override.
  const marketplace = deteksiMarketplace(url)
  const info = db.prepare(
    `INSERT INTO affiliate_auto_product (user_id, url, marketplace, name, description, price, image_url, category, affiliate_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(req.user!.id, url, marketplace, name, teks(req.body?.description, 3000), teks(req.body?.price, 100),
    imageUrl, teks(req.body?.category, 100), affiliateUrl)
  res.status(201).json({ product: produkMilik(req.user!.id, Number(info.lastInsertRowid)) })
})

router.patch('/products/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id ? produkMilik(req.user!.id, id) : null
  if (!id || !milik) return res.status(404).json({ error: 'Produk tidak ditemukan' })
  const url = req.body?.url === undefined ? milik.url : teks(req.body.url, 2000)
  const name = req.body?.name === undefined ? milik.name : teks(req.body.name, 300)
  const imageUrl = req.body?.image_url === undefined ? milik.image_url : teks(req.body.image_url, 2000)
  const affiliateUrl = req.body?.affiliate_url === undefined ? milik.affiliate_url : teks(req.body.affiliate_url, 2000)
  if (!urlValid(url)) return res.status(400).json({ error: 'URL produk harus http/https yang valid' })
  if (!name) return res.status(400).json({ error: 'Nama produk wajib diisi' })
  if (imageUrl && !httpsUrlValid(imageUrl)) return res.status(400).json({ error: 'URL gambar produk harus https yang valid' })
  if (affiliateUrl && !urlValid(affiliateUrl)) return res.status(400).json({ error: 'URL affiliate harus http/https yang valid' })
  // P1-6: dedup juga berlaku saat URL produk diubah (kecuali terhadap dirinya sendiri).
  if (normalisasiUrlProduk(url) !== normalisasiUrlProduk(milik.url) && produkDuplikat(req.user!.id, url, id)) {
    return res.status(400).json({ error: 'Produk ini sudah ada (URL yang sama sudah terdaftar).' })
  }
  db.prepare(
    `UPDATE affiliate_auto_product SET
       url = ?, name = ?, description = ?, price = ?, image_url = ?, category = ?,
       affiliate_url = ?, marketplace = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(url, name,
    req.body?.description === undefined ? milik.description : teks(req.body.description, 3000),
    req.body?.price === undefined ? milik.price : teks(req.body.price, 100),
    imageUrl,
    req.body?.category === undefined ? milik.category : teks(req.body.category, 100),
    affiliateUrl, deteksiMarketplace(url), id, req.user!.id)
  res.json({ product: produkMilik(req.user!.id, id) })
})

router.delete('/products/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id) return res.status(404).json({ error: 'Produk tidak ditemukan' })
  const info = db.prepare('DELETE FROM affiliate_auto_product WHERE id = ? AND user_id = ?').run(id, req.user!.id)
  if (!info.changes) return res.status(404).json({ error: 'Produk tidak ditemukan' })
  res.json({ ok: true })
})

// ── Campaign ─────────────────────────────────────────────────────────────
router.get('/campaigns', authenticateToken, (req: AuthRequest, res: Response) => {
  const rows = db.prepare(
    `SELECT c.*, p.name AS product_name, p.image_url AS product_image_url,
            (SELECT COUNT(*) FROM affiliate_auto_variant v WHERE v.campaign_id = c.id AND v.user_id = ?) AS variant_count
     FROM affiliate_auto_campaign c JOIN affiliate_auto_product p ON p.id = c.product_id
     WHERE c.user_id = ? ORDER BY c.id DESC LIMIT 200`,
  ).all(req.user!.id, req.user!.id) as Array<Record<string, unknown>>
  // Campaign lama bisa tersimpan 20/30 detik (ditolak Omni Flash) — tampilkan
  // selalu durasi valid 5/10/15 supaya UI & jalur submit tidak pernah
  // memakai nilai yang akan ditolak upstream.
  res.json({ campaigns: rows.map((r) => ({ ...r, video_duration: durasiVideoAffiliate(r.video_duration) })) })
})

router.post('/campaigns', authenticateToken, (req: AuthRequest, res: Response) => {
  const productId = idValid(req.body?.product_id)
  const name = teks(req.body?.name, 300)
  if (!productId || !produkMilik(req.user!.id, productId)) return res.status(400).json({ error: 'Produk tidak ditemukan' })
  if (!name) return res.status(400).json({ error: 'Nama campaign wajib diisi' })
  // P1-6: batas campaign per produk.
  const batasCampaign = batasCampaignError(req.user!.id, productId)
  if (batasCampaign) return res.status(batasCampaign.status).json({ error: batasCampaign.error })
  const characterImageUrl = teks(req.body?.character_image_url, 2000)
  if (!characterImageValid(characterImageUrl)) return res.status(400).json({ error: 'URL foto karakter harus https yang valid' })
  const style = teks(req.body?.style, 100) || 'UGC Product'
  if (!(AFFILIATE_STYLES as readonly string[]).includes(style)) {
    return res.status(400).json({ error: `Gaya konten tidak valid (pilih: ${AFFILIATE_STYLES.join(', ')})` })
  }
  // Field `voice` dihapus dari alur ini: tidak pernah ada input-nya di UI
  // dan tidak pernah bisa diubah lewat PATCH. Kolom DB dibiarkan (default '')
  // supaya migrasi tidak diperlukan.
  const videoDuration = durasiVideoAffiliate(req.body?.video_duration)
  // Menu pamer varian: daftar warna/tipe (array baris UI atau teks per
  // baris), dirapikan + dibatasi server; kosong = perilaku lama.
  const productVariants = parseVarianProdukAffiliate(
    Array.isArray(req.body?.product_variants) ? req.body.product_variants : teks(req.body?.product_variants, 2000),
  ).join('\n')
  const info = db.prepare(
    `INSERT INTO affiliate_auto_campaign (user_id, product_id, name, audience, language, style, character_note, character_image_url, product_variants, video_duration)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(req.user!.id, productId, name, teks(req.body?.audience, 500), teks(req.body?.language, 50) || 'Indonesia',
    style, teks(req.body?.character_note, 500), characterImageUrl, productVariants, videoDuration)
  res.status(201).json({ campaign: campaignMilik(req.user!.id, Number(info.lastInsertRowid)) })
})

router.patch('/campaigns/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id ? campaignMilik(req.user!.id, id) : null
  if (!milik) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  const characterImageUrl = req.body?.character_image_url === undefined
    ? milik.character_image_url : teks(req.body.character_image_url, 2000)
  if (!characterImageValid(characterImageUrl)) return res.status(400).json({ error: 'URL foto karakter harus https yang valid' })
  // Durasi bisa diubah kapan saja (campaign lama default 15 detik); varian
  // yang sudah digenerate tidak berubah, yang berikutnya memakai durasi baru.
  const videoDuration = req.body?.video_duration === undefined
    ? durasiVideoAffiliate(milik.video_duration) : durasiVideoAffiliate(req.body.video_duration)
  const productVariants = req.body?.product_variants === undefined
    ? (milik.product_variants || '')
    : parseVarianProdukAffiliate(
      Array.isArray(req.body.product_variants) ? req.body.product_variants : teks(req.body.product_variants, 2000),
    ).join('\n')
  db.prepare(
    `UPDATE affiliate_auto_campaign SET character_note = ?, character_image_url = ?, product_variants = ?, video_duration = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(req.body?.character_note === undefined ? milik.character_note : teks(req.body.character_note, 500),
    characterImageUrl, productVariants, videoDuration, id, req.user!.id)
  res.json({ campaign: campaignMilik(req.user!.id, id) })
})

router.delete('/campaigns/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  const info = db.prepare('DELETE FROM affiliate_auto_campaign WHERE id = ? AND user_id = ?').run(id, req.user!.id)
  if (!info.changes) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  res.json({ ok: true })
})

// ── Varian ───────────────────────────────────────────────────────────────
router.get('/campaigns/:id/variants', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id || !campaignMilik(req.user!.id, id)) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  pulihkanVarianMacet(req.user!.id)
  const rows = db.prepare(
    'SELECT * FROM affiliate_auto_variant WHERE campaign_id = ? AND user_id = ? ORDER BY id ASC LIMIT 500',
  ).all(id, req.user!.id)
  res.json({ variants: rows })
})

// Simpan varian hasil generate script (Gemini di frontend). count 1-30 dan
// jumlah varian yang dikirim tidak boleh melebihi count.
router.post('/campaigns/:id/scripts', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id || !campaignMilik(req.user!.id, id)) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  const count = countValid(req.body?.count)
  if (count === null) return res.status(400).json({ error: 'Jumlah varian harus 1-30' })
  const variants = Array.isArray(req.body?.variants) ? req.body.variants : null
  if (!variants || variants.length === 0) return res.status(400).json({ error: 'Varian script kosong' })
  if (variants.length > count) return res.status(400).json({ error: 'Jumlah varian melebihi count' })
  // Varian kosong (hasil AI yang tidak lengkap) ditolak di sini, bukan
  // disimpan sebagai draft lalu menghabiskan generate di antrean.
  const tidakLengkap = varianScriptError(variants)
  if (tidakLengkap) return res.status(400).json({ error: tidakLengkap })
  // P1-6: batas generate script harian (dihitung dari tabel pemakaian harian).
  const batasScript = batasScriptError(req.user!.id, variants.length)
  if (batasScript) return res.status(batasScript.status).json({ error: batasScript.error })
  const insert = db.prepare(
    `INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, script, cta, outfit, caption, hashtags, video_prompt, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
  )
  const ids: number[] = []
  const tx = db.transaction(() => {
    for (const v of variants) {
      const info = insert.run(req.user!.id, id, teks(v?.hook, 500), teks(v?.script, 3000), teks(v?.cta, 500), teks(v?.outfit, 300),
        teks(v?.caption, 3000), teks(v?.hashtags, 1000), teks(v?.video_prompt, 3000))
      ids.push(Number(info.lastInsertRowid))
    }
    // P1-1: catat pemakaian di transaksi yang sama dengan INSERT varian —
    // kalau insert gagal, kuota tidak tercatat; dan menghapus varian nanti
    // tidak mengembalikan kuota.
    catatScriptHariIni(req.user!.id, variants.length)
  })
  tx()
  const rows = db.prepare(
    `SELECT * FROM affiliate_auto_variant WHERE id IN (${ids.map(() => '?').join(',')}) AND user_id = ? ORDER BY id ASC`,
  ).all(...ids, req.user!.id)
  res.status(201).json({ variants: rows })
})

/** Status yang boleh ditulis klien lewat PATCH. `generating`/`done` hanya
 *  ditulis server lewat endpoint /start dan /complete di bawah, supaya
 *  status "Selesai" tidak bisa dipalsukan dari klien dan `result_url` tidak
 *  bisa diisi URL sembarangan. */
const STATUS_VARIAN_KLIEN = ['draft', 'queued', 'failed']
router.patch('/variants/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id && db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!milik) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  if (req.body?.result_url !== undefined) {
    return res.status(400).json({ error: 'result_url hanya ditulis lewat jalur generate (endpoint /complete)' })
  }
  const status = req.body?.status === undefined ? milik.status : String(req.body.status)
  if (!STATUS_VARIAN_KLIEN.includes(status)) {
    return res.status(400).json({ error: "Status varian tidak valid (klien hanya boleh draft/queued/failed; 'done' dan 'generating' ditulis server)" })
  }
  db.prepare(
    `UPDATE affiliate_auto_variant SET hook = ?, script = ?, cta = ?, outfit = ?, caption = ?, hashtags = ?,
       video_prompt = ?, status = ?, error = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(
    req.body?.hook === undefined ? milik.hook : teks(req.body.hook, 500),
    req.body?.script === undefined ? milik.script : teks(req.body.script, 3000),
    req.body?.cta === undefined ? milik.cta : teks(req.body.cta, 500),
    req.body?.outfit === undefined ? (milik.outfit ?? '') : teks(req.body.outfit, 300),
    req.body?.caption === undefined ? milik.caption : teks(req.body.caption, 3000),
    req.body?.hashtags === undefined ? milik.hashtags : teks(req.body.hashtags, 1000),
    req.body?.video_prompt === undefined ? milik.video_prompt : teks(req.body.video_prompt, 3000),
    status,
    req.body?.error === undefined ? milik.error : teks(req.body.error, 1000),
    id, req.user!.id,
  )
  const row = db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').get(id, req.user!.id)
  res.json({ variant: row })
})

function varianMilik(userId: number, id: number) {
  return db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').get(id, userId) as any
}

/** Hasil POST /start: gagal (dengan status HTTP + pesan) atau berhasil
 *  dengan tiket pembayaran untuk submit ke relay. */
type HasilStart =
  | { ok: false; status: number; error: string; balance?: number; required?: number; packages?: unknown }
  | { ok: true; usageId: number | null; balance: number | null; deducted: number | null }

/** Tandai varian mulai digenerate (-> generating) sekaligus potong saldo
 *  ARKX Nxbot di server, lalu kembalikan `usage_id` sebagai tiket submit ke
 *  relay. Dulu /start hanya mencatat kuota, wallet dipotong browser
 *  sesudahnya — charge gagal (saldo kurang, jaringan putus) berarti kuota
 *  hangus 1 (P1-2, audit 7 Des 2026). Sekarang urutannya dibalik: potong
 *  dulu, baru catat kuota + ubah status, semua dalam satu transaksi.
 *  Charge gagal dijawab 400 TANPA menyentuh kuota maupun status; cap
 *  harian penuh dijawab 429 TANPA memotong saldo. Admin tidak dipotong
 *  (sama seperti antrean bulk); `usage_id` null. Relay tetap menolak
 *  submit tanpa tiket (402) — tidak ada jalur video gratis.
 *  `done` boleh di-start lagi (generate ulang); hanya `generating` yang
 *  ditolak supaya tidak ada dua generate untuk varian yang sama. */
router.post('/variants/:id/start', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id ? varianMilik(req.user!.id, id) : null
  if (!milik) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  if (milik.status === 'generating') {
    return res.status(400).json({ error: 'Varian sedang digenerate' })
  }
  // Model hanya menentukan tarif (i2v/t2v sama-sama tarif standar) dan
  // dicatat di baris usage; nilai selain itu dianggap t2v.
  const model = req.body?.model === 'i2v' ? 'i2v' : 't2v'
  // P1-6 + P1-2 (+ P2-12): cek cap, potong wallet, catat pemakaian, ubah
  // status — satu transaksi sinkron tanpa await di antaranya, jadi tidak
  // ada celah race dan tidak ada keadaan setengah jalan kalau proses mati.
  const hasil: HasilStart = db.transaction(() => {
    const batasVideo = batasVideoError(req.user!.id)
    if (batasVideo) return { ok: false as const, status: batasVideo.status, error: batasVideo.error }
    let usageId: number | null = null
    let balance: number | null = null
    let deducted: number | null = null
    if (!isAdminUser(req.user!.id)) {
      const potong = potongSaldoNexabotServer(req.user!.id, model)
      if (potong.ok === false) {
        return {
          ok: false as const,
          status: 400,
          error: potong.error,
          balance: potong.balance,
          ...(potong.required !== undefined ? { required: potong.required } : {}),
          packages: potong.packages,
        }
      }
      usageId = potong.hasil.usageId
      balance = potong.hasil.balance
      deducted = potong.hasil.deducted
    }
    // Klip segmen pamer varian: satu potongan ini sah untuk segmen x
    // percobaan job terbatas (tarif member tidak berubah). Tanpa ini
    // tiket relay hangus di klip pertama dan klip berikutnya ditolak.
    if (usageId) {
      const campaign = campaignMilik(req.user!.id, milik.campaign_id)
      const rencana = campaign ? rencanaKlipSegmenAffiliate({
        style: campaign.style,
        varianProduk: campaign.product_variants,
        script: milik.script,
        cta: milik.cta,
        durasiDetik: durasiVideoAffiliate(campaign.video_duration),
      }) : []
      if (rencana.length) izinkanJobSegmen(usageId, rencana.length * (1 + MAKS_RETRY_SEGMEN_AFFILIATE))
    }
    catatVideoHariIni(req.user!.id)
    db.prepare(
      "UPDATE affiliate_auto_variant SET status = 'generating', error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
    ).run(id, req.user!.id)
    return { ok: true as const, usageId, balance, deducted }
  })()
  if (hasil.ok === false) {
    return res.status(hasil.status).json({
      error: hasil.error,
      ...(hasil.balance !== undefined ? { balance: hasil.balance } : {}),
      ...(hasil.required !== undefined ? { required: hasil.required } : {}),
      ...(hasil.packages !== undefined ? { packages: hasil.packages } : {}),
    })
  }
  res.json({
    variant: varianMilik(req.user!.id, id),
    usage_id: hasil.usageId,
    ...(hasil.balance !== null ? { balance: hasil.balance, deducted: hasil.deducted } : {}),
  })
})

/** URL hasil yang diizinkan untuk menandai varian selesai: file hasil yang
 *  disimpan server (R2 publik / file disk lewat /api/public/r2-file).
 *  URL `blob:` DITOLAK — itu hanya hidup di tab browser yang mengunduhnya;
 *  kalau disimpan sebagai `result_url`, videonya hilang begitu tab
 *  ditutup/di-refresh padahal varian sudah berstatus `done`.
 *  http:, javascript:, data:, dan host lain juga ditolak. */
const R2_PUBLIC_HOST = (() => {
  try { return new URL(process.env.R2_PUBLIC_URL || '').hostname.toLowerCase() } catch { return '' }
})()
const APP_HOSTS = new Set(
  ['https://arkxmotion-studio.win', process.env.APP_URL || '']
    .map((b) => { try { return new URL(b).hostname.toLowerCase() } catch { return '' } })
    .filter(Boolean),
)
export function resultUrlValid(url: string): boolean {
  if (!url) return false
  if (url.startsWith('/api/public/r2-file/') || url.startsWith('/api/public/r2-object/')) return true
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    // URL absolut milik aplikasi sendiri (bentuk yang dikembalikan endpoint
    // simpan relay: https://<host-aplikasi>/api/public/r2-file/<key>) — dulu
    // ditolak padahal file-nya sudah tersimpan permanen di server.
    // Jalur /api/public/r2-object/ adalah wajah yang sama untuk objek R2
    // tanpa URL publik (mediaStorage.r2ObjectUrl) — worker bulk menulis
    // bentuk ini, jadi validator WAJIB mengakuinya (bug 21 Des 2026: semua
    // varian run terakhir gagal "URL hasil tidak valid" padahal video
    // sudah tersimpan di R2).
    if ((u.pathname.startsWith('/api/public/r2-file/') || u.pathname.startsWith('/api/public/r2-object/')) && (APP_HOSTS.has(host) || host.endsWith('.arkxmotion-studio.win'))) return true
    if (host.endsWith('.r2.dev')) return true
    if (R2_PUBLIC_HOST && host === R2_PUBLIC_HOST) return true
    return false
  } catch {
    return false
  }
}

/** Tandai varian selesai (generating -> done) beserta URL hasil videonya. */
router.post('/variants/:id/complete', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id ? varianMilik(req.user!.id, id) : null
  if (!milik) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  if (milik.status !== 'generating') {
    return res.status(400).json({ error: 'Hanya varian yang sedang digenerate yang bisa ditandai selesai' })
  }
  const resultUrl = teks(req.body?.result_url, 2000)
  if (!resultUrlValid(resultUrl)) {
    return res.status(400).json({ error: 'URL hasil video tidak valid (harus URL R2/CDN server; URL blob: sementara tidak bisa disimpan sebagai hasil)' })
  }
  db.prepare(
    "UPDATE affiliate_auto_variant SET status = 'done', result_url = ?, error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
  ).run(resultUrl, id, req.user!.id)
  res.json({ variant: varianMilik(req.user!.id, id) })
})

/** Gabung klip segmen pamer varian (jalur satuan) jadi video final.
 *  Klien menggenerate satu klip per varian lewat relay biasa lalu
 *  mengirim URL klip tersimpan di sini; server memvalidasi jumlah +
 *  URL hasil server, menggabung hard cut (tiap klip dipotong ke durasi
 *  tampil segmennya, loudnorm), menangani narasi final (dialog asli
 *  Omni dipertahankan; fallback TTS hanya bila nyaris bisu), menyimpan
 *  hasil, dan mengembalikan URL untuk /complete. Rencana segmen dihitung
 *  server dari campaign+varian — klien tidak menentukan durasi. */
router.post('/variants/:id/merge-segments', authenticateToken, async (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id ? varianMilik(req.user!.id, id) : null
  if (!milik) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  if (milik.status !== 'generating') {
    return res.status(400).json({ error: 'Hanya varian yang sedang digenerate yang bisa digabung segmennya' })
  }
  const campaign = campaignMilik(req.user!.id, milik.campaign_id)
  if (!campaign) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  const rencana = rencanaKlipSegmenAffiliate({
    style: campaign.style,
    varianProduk: campaign.product_variants,
    script: milik.script,
    cta: milik.cta,
    durasiDetik: durasiVideoAffiliate(campaign.video_duration),
  })
  if (!rencana.length) return res.status(400).json({ error: 'Campaign ini tidak memakai klip segmen' })
  const urls = Array.isArray(req.body?.urls) ? req.body.urls.map((u: unknown) => teks(u, 2000)) : []
  if (urls.length !== rencana.length || urls.some((u: string) => !resultUrlValid(u))) {
    return res.status(400).json({ error: `URL klip segmen harus ${rencana.length} URL hasil server yang valid` })
  }
  try {
    const buffers: Buffer[] = []
    for (const url of urls) {
      // URL milik aplikasi dibaca lewat localhost (tanpa putaran
      // Cloudflare); URL R2 publik dibaca apa adanya. Redirect ditolak
      // supaya validasi host tidak bisa dialihkan ke host lain.
      let target = url
      try {
        const u = new URL(url)
        if (u.pathname.startsWith('/api/public/r2-file/') || u.pathname.startsWith('/api/public/r2-object/')) {
          target = `http://127.0.0.1:${Number(process.env.PORT) || 6000}${u.pathname}${u.search}`
        }
      } catch {
        target = `http://127.0.0.1:${Number(process.env.PORT) || 6000}${url}`
      }
      const r = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(60_000) })
      if (!r.ok || !r.body) throw new Error(`Klip segmen tidak bisa dibaca (HTTP ${r.status})`)
      const reader = r.body.getReader()
      const chunks: Buffer[] = []
      let total = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > 100 * 1024 * 1024) {
          await reader.cancel().catch(() => {})
          throw new Error('Klip segmen terlalu besar (maks 100 MB per klip)')
        }
        chunks.push(Buffer.from(value))
      }
      if (!total) throw new Error('Klip segmen kosong')
      buffers.push(Buffer.concat(chunks))
    }
    let buf = await gabungKlipSegmenAffiliate(buffers, rencana)
    const hasilNarasi = await jaminNarasiAffiliate(buf, {
      userId: req.user!.id, script: milik.script, cta: milik.cta, style: campaign.style,
    })
    if (hasilNarasi.applied && hasilNarasi.sumber !== 'omni') buf = hasilNarasi.buffer
    const stored = await storeMedia(buf, { ext: 'mp4', mimeType: 'video/mp4', prefix: 'affiliate-auto' })
    const url = stored.cdnUrl ?? `${DISK_FILE_BASE}/${stored.key}`
    res.json({
      ok: true,
      url,
      segmen: rencana.length,
      narasi: {
        applied: hasilNarasi.applied,
        sumber: hasilNarasi.sumber,
        ...(hasilNarasi.reason ? { reason: hasilNarasi.reason } : {}),
      },
    })
  } catch (e: any) {
    console.error('[affiliate-auto] merge segmen gagal:', e?.message || e)
    res.status(502).json({ error: `Penggabungan klip segmen gagal: ${String(e?.message || e).slice(0, 300)}` })
  }
})

router.delete('/variants/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  const info = db.prepare('DELETE FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').run(id, req.user!.id)
  if (!info.changes) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  res.json({ ok: true })
})

// ── Antrean bulk server-side ───────────────────────────────────────────────
// Dulu antrean bulk jalan di browser (loop di AffiliateAutomation.tsx) dan
// mati begitu tab ditutup. Sekarang antrean jalan di worker server
// (affiliateBulkWorker): mulai di sini, progres dipoll lewat GET /bulk,
// berhenti lewat POST /bulk-stop. Satu antrean aktif per campaign.
// Generate berjalan di server TAPI tetap lewat session cookie akun ARKX
// Nxbot milik server (jalur Unlimited): worker tidak pernah memakai API key
// sebagai fallback, dan nilai cookie tidak pernah dikirim ke browser.
router.post('/campaigns/:id/bulk-start', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id || !campaignMilik(req.user!.id, id)) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  try {
    // Preflight sesi cookie SEBELUM run dibuat: kalau belum diatur admin /
    // user tidak berhak, tolak sekarang dengan alasan jelas — bukan gagal
    // per varian setelah saldo terpotong (lalu direfund satu-satu).
    const layak = bulkCookieEligible(req.user!.id)
    if (!layak.ok) {
      return res.status(403).json({
        error: `${layak.reason} — bulk Affiliate Automation memakai session cookie ARKX Nxbot server (tanpa fallback API key).`,
      })
    }
    const semua = db.prepare(
      'SELECT * FROM affiliate_auto_variant WHERE campaign_id = ? AND user_id = ? ORDER BY id ASC',
    ).all(id, req.user!.id) as any[]
    const antrean = pilihVarianBulkRun(semua)
    if (!antrean.length) return res.status(400).json({ error: 'Tidak ada varian yang perlu digenerate' })
    const run = buatBulkRun(req.user!.id, id, antrean.length)
    tambahLogBulkRun(run.id, 'Sumber generate: session cookie ARKX Nxbot server (Unlimited) — tanpa fallback API key; hasil otomatis dibersihkan dari watermark')
    // Loop jalan lepas dari request ini — respons tidak menunggu antrean selesai.
    jalankanBulkRun(run.id)
    res.status(201).json({ run: bacaBulkRunUntukKlien(run) })
  } catch (e: any) {
    if (e instanceof BulkRunAktifError) return res.status(409).json({ error: e.message })
    console.error('[affiliate-auto] bulk-start gagal:', e)
    res.status(500).json({ error: 'Gagal memulai antrean bulk' })
  }
})

/** Status antrean: yang aktif kalau ada, kalau tidak run terakhir campaign ini. */
router.get('/campaigns/:id/bulk', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id || !campaignMilik(req.user!.id, id)) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  const run = ambilBulkRunAktifCampaign(id, req.user!.id) ?? ambilBulkRunTerakhirCampaign(id, req.user!.id)
  res.json({ run: run ? bacaBulkRunUntukKlien(run) : null })
})

router.post('/campaigns/:id/bulk-stop', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id || !campaignMilik(req.user!.id, id)) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  const aktif = ambilBulkRunAktifCampaign(id, req.user!.id)
  if (!aktif) return res.status(400).json({ error: 'Tidak ada antrean yang sedang berjalan' })
  const run = mintaBerhentiBulkRun(aktif.id, req.user!.id)
  if (!run) return res.status(400).json({ error: 'Tidak ada antrean yang sedang berjalan' })
  res.json({ run: bacaBulkRunUntukKlien(run) })
})


// ── Posting terjadwal (eksperimen): koneksi platform + jadwal per varian ──
const SOCIAL_PLATFORMS: SocialPlatform[] = ['youtube', 'facebook', 'tiktok', 'pippit']

router.get('/social/connections', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  res.json({
    connections: listSocialConnections(userId),
    cryptoReady: socialCryptoReady(),
  })
})

router.post('/social/connections', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  if (!socialCryptoReady()) {
    return res.status(503).json({ error: 'Enkripsi token belum dikonfigurasi di server (MAAM_ENCRYPTION_KEY) — hubungi admin' })
  }
  const platform = String(req.body?.platform || '') as SocialPlatform
  const label = String(req.body?.label || '').trim()
  const accessToken = String(req.body?.accessToken || '').trim()
  const externalId = String(req.body?.externalId || '').trim()
  if (!SOCIAL_PLATFORMS.includes(platform)) return res.status(400).json({ error: 'Platform tidak dikenal' })
  if (!label) return res.status(400).json({ error: 'Label koneksi wajib diisi (mis. nama channel/halAkun)' })
  if (accessToken.length < 10) return res.status(400).json({ error: 'Token akses terlalu pendek — tempel token lengkap dari aplikasi platform kamu' })
  if (platform === 'facebook' && !externalId) return res.status(400).json({ error: 'ID Halaman Facebook wajib diisi untuk posting ke Page' })
  if (platform === 'pippit') {
    const [target, uid] = externalId.split(':')
    if (!['tiktok', 'facebook', 'instagram'].includes(target) || !uid) {
      return res.status(400).json({ error: 'Untuk Pippit, isi juga akun platform dari daftar akun Pippit (pilih dari tombol "Ambil akun Pippit")' })
    }
  }
  try {
    const id = addSocialConnection({ userId, platform, label, externalId, accessToken })
    res.json({ success: true, id })
  } catch (e: any) {
    console.error('[social] simpan koneksi gagal:', e?.message || e)
    res.status(500).json({ error: 'Gagal menyimpan koneksi' })
  }
})

router.post('/social/pippit-accounts', authenticateToken, async (req: AuthRequest, res: Response) => {
  const accessKey = String(req.body?.accessKey || '').trim()
  if (accessKey.length < 10) return res.status(400).json({ error: 'Access key Pippit terlalu pendek' })
  try {
    const accounts = await listPippitAccounts(accessKey)
    res.json({ accounts })
  } catch (e: any) {
    res.status(502).json({ error: String(e?.message || e).slice(0, 300) })
  }
})

router.delete('/social/connections/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  const ok = deleteSocialConnection(Number(req.params.id), userId)
  if (!ok) return res.status(404).json({ error: 'Koneksi tidak ditemukan' })
  res.json({ success: true })
})

router.post('/social/schedule', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  const connectionId = Number(req.body?.connectionId)
  const variantIds = Array.isArray(req.body?.variantIds) ? req.body.variantIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : []
  const scheduledAt = String(req.body?.scheduledAt || '')
  const captionOverride = String(req.body?.caption || '').trim()
  const conn = connectionId > 0 ? getSocialConnectionFull(connectionId, userId) : null
  if (!conn) return res.status(404).json({ error: 'Koneksi platform tidak ditemukan' })
  if (!variantIds.length) return res.status(400).json({ error: 'Belum ada video dipilih' })
  const waktu = new Date(scheduledAt)
  if (!scheduledAt || Number.isNaN(waktu.getTime())) return res.status(400).json({ error: 'Waktu jadwal tidak valid' })
  if (waktu.getTime() < Date.now() - 60_000) return res.status(400).json({ error: 'Waktu jadwal sudah lewat — pilih waktu di masa depan' })

  const created: number[] = []
  const skipped: number[] = []
  for (const vid of variantIds) {
    const v = db.prepare('SELECT id, status, result_url, caption, hashtags FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').get(vid, userId) as
      | { id: number; status: string; result_url: string; caption: string; hashtags: string } | undefined
    if (!v || v.status !== 'done' || !v.result_url) { skipped.push(vid); continue }
    const caption = captionOverride || [v.caption || '', v.hashtags || ''].filter(Boolean).join('\n\n')
    const targetPlatform = conn.platform === 'pippit'
      ? (conn.external_id.split(':')[0] as 'tiktok' | 'facebook' | 'instagram')
      : conn.platform
    const id = addScheduledPost({
      userId, variantId: vid, connectionId, platform: targetPlatform,
      caption, scheduledAtIso: waktu.toISOString(),
    })
    created.push(id)
  }
  res.json({ success: true, created: created.length, skipped: skipped.length, ids: created })
})

router.get('/social/posts', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  res.json({ posts: listScheduledPosts(userId, 50) })
})

router.delete('/social/posts/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user?.id
  if (!userId) return res.status(401).json({ error: 'Unauthorized' })
  if (!deleteScheduledPost(Number(req.params.id), userId)) {
    return res.status(404).json({ error: 'Jadwal tidak ditemukan atau sudah berjalan' })
  }
  res.json({ success: true })
})

export default router
