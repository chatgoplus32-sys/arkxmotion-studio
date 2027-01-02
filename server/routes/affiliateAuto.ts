import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { potongSaldoNexabotServer } from '../routes/nexabotWallet.js'
import { isAdminUser } from '../lib/nexabotChargeTicket.js'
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
  narasiKepanjanganServer,
  BulkRunAktifError,
} from '../lib/affiliateBulkWorker.js'
import { bulkCookieEligible } from '../lib/nexabotAccounts.js'
import { runsWorkers } from '../lib/processRole.js'
import { restorePremiumUsage } from '../lib/nexabotPremium.js'
import { createNotificationOnce } from '../lib/notifications.js'
import { requirePro } from '../middleware/requirePro.js'
import { AFFILIATE_AUTOMATION_ENABLED } from '../lib/featureFlags.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { canClientRefund } from '../lib/refundGuard.js'
import { studioQuotaStatus } from '../lib/studioAi.js'
import { parseVarianProdukAffiliate, parseFotoProdukAffiliate, validasiTemplateDialogAffiliate, normalisasiTemplateDialogAffiliate, kataMinimumWajibAffiliate, CTA_WAJIB_AFFILIATE, ctaAffiliate } from '../../shared/affiliatePov.js'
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

// Affiliate Automation fitur Pro (halaman /generate/affiliate-automation
// ProRoute) — API-nya wajib sama: member Free tidak bisa memakai endpoint
// ini langsung. Semua rute di bawah tetap authenticateToken sendiri;
// router.use ini memastikan tidak ada rute yang terlewat gerbang Pro.
// Dinonaktifkan sementara (28 Des 2026): tutup seluruh API sebelum auth dan
// sebelum potong saldo apa pun. Data lama tidak dihapus; hidupkan lagi lewat
// AFFILIATE_AUTOMATION_ENABLED di server/lib/featureFlags.ts + frontend.
router.use((_req, res, next) => {
  if (AFFILIATE_AUTOMATION_ENABLED) return next()
  return res.status(503).json({
    ok: false,
    error: 'Affiliate Automation sedang dinonaktifkan sementara untuk dikembangkan terpisah. Campaign, hasil, riwayat, dan saldo kamu tetap tersimpan aman.',
    code: 'AFFILIATE_AUTOMATION_DISABLED',
  })
})
router.use(authenticateToken, requirePro('Affiliate Automation'))

export const MARKETPLACES = ['shopee', 'tokopedia', 'tiktok', 'lazada', 'lainnya'] as const

/** Gaya konten yang diizinkan — cermin STYLES di src/pages/AffiliateAutomation.tsx. */
export const AFFILIATE_STYLES = [
  'UGC Product', 'Product Demo', 'Product Review', 'Unboxing', 'Unboxing POV', 'Review POV',
  'Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling', 'Produk Saja Tanpa Tangan',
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
  const macet = db.prepare(
    `SELECT id FROM affiliate_auto_variant
     WHERE user_id = ? AND status = 'generating'
       AND updated_at < datetime('now', '-' || ? || ' minutes')`,
  ).all(userId, STALE_GENERATING_MINUTES) as { id: number }[]
  let berubah = 0
  for (const { id } of macet) {
    const info = db.prepare(
      `UPDATE affiliate_auto_variant
       SET status = 'failed',
           error = 'Generate terhenti (tab ditutup / koneksi putus) — silakan Retry.',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND status = 'generating'`,
    ).run(id, userId)
    if (info.changes === 0) continue
    berubah += 1
    // Beri tahu member varian ini ditandai gagal — tapi hasil upstream
    // bisa saja sebenarnya sudah jadi (job di Antrean), jadi arahkan cek
    // dulu sebelum Retry/generate ulang agar tidak terpotong dua kali.
    try {
      createNotificationOnce({
        userId,
        type: 'warning',
        title: 'Video Affiliate terhenti — cek Antrean sebelum Retry',
        message:
          `Affiliate Automation · varian #${id} — tidak ada kabar generate lebih dari ${STALE_GENERATING_MINUTES} menit ` +
          '(tab ditutup / koneksi putus), jadi varian ditandai gagal. Cek Antrean dulu: hasilnya mungkin sudah jadi di sana. ' +
          'Jangan generate ulang sebelum yakin hasilnya tidak ada, supaya saldo tidak terpotong dua kali.',
        link: '/generate/affiliate-automation',
      })
    } catch { /* notifikasi tidak boleh menggagalkan pemulihan */ }
  }
  return berubah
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

/** Script yang disimpan/diedit/dibaca selalu terstruktur: hook
 *  menantang + detail produk + varian + CTA kuat sesuai durasi.
 *  Script ultra pendek/tanpa detail dibangun ulang template, bukan
 *  disimpan apa adanya untuk diimprovisasi Omni. */
function normalisasiSimpanAffiliate(userId: number, campaign: any, v: { hook?: string; script?: string; cta?: string }, seed: number) {
  const produk = campaign ? produkMilik(userId, campaign.product_id) : null
  return normalisasiTemplateDialogAffiliate({
    script: String(v.script || ''), cta: String(v.cta || ''), hook: String(v.hook || ''),
    gaya: campaign?.style, varian: campaign?.product_variants,
    durasiDetik: durasiVideoAffiliate(campaign?.video_duration), seed,
    harga: produk?.price, namaProduk: produk?.name,
    deskripsiProduk: produk?.description, kategoriProduk: produk?.category,
  })
}

// ── Batas P1-6 (disetujui user 2026-12-07) ──────────────────────────────
// Ditegakkan di server; frontend hanya menampilkan pesan error lewat toast.
export const MAKS_PRODUK_PER_USER = 50
export const MAKS_CAMPAIGN_PER_PRODUK = 10
// Generate script/video affiliate BEBAS tanpa kuota harian (keputusan
// Alexander 26 Des 2026: "bebas aja tanpa kuota"). Yang tetap ada hanya
// anti-abuse teknis wajar: maks varian per panggilan simpan (countValid),
// chunk script AI kecil di UI, satu antrean bulk aktif per campaign,
// konkurensi worker terbatas, dan saldo per video untuk non-admin.
// Tabel pemakaian harian di bawah kini murni statistik, bukan penegak.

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

/** Statistik varian script yang dibuat user hari ini (WIB).
 *  Murni catatan pemakaian — affiliate bebas kuota harian, angka ini
 *  tidak pernah dipakai menolak generate. */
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

/** Statistik video yang mulai digenerate user hari ini (WIB), bukan kuota. */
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
    scriptCap: null,
    videoHariIni: hitungVideoHariIni(userId),
    videoCap: null,
    kuotaBebas: true,
    // Batas harian AI Studio member ini (script Gemini server + TTS narasi)
    // — terpisah dari affiliate yang bebas kuota; UI wajib membedakannya.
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
  // Foto produk jamak (maks 3, urut varian warna): image_urls (array) punya
  // prioritas; tanpa itu pakai image_url tunggal lama sebagai foto pertama.
  const daftarFoto = parseFotoProdukAffiliate(
    Array.isArray(req.body?.image_urls) ? req.body.image_urls : teks(req.body?.image_url, 2000),
  )
  if (daftarFoto.some((u) => !httpsUrlValid(u))) return res.status(400).json({ error: 'URL gambar produk harus https yang valid' })
  const storyboardUrl = teks(req.body?.storyboard_url, 2000)
  if (storyboardUrl && !httpsUrlValid(storyboardUrl)) return res.status(400).json({ error: 'URL storyboard produk harus https yang valid' })
  const imageUrl = daftarFoto[0] || ''
  // P1-6: batas jumlah produk dan dedup URL (setelah normalisasi).
  const batas = batasProdukError(req.user!.id, url)
  if (batas) return res.status(batas.status).json({ error: batas.error })
  // Marketplace selalu dihitung server dari URL — klien tidak boleh meng-override.
  const marketplace = deteksiMarketplace(url)
  const info = db.prepare(
    `INSERT INTO affiliate_auto_product (user_id, url, marketplace, name, description, price, image_url, image_urls, storyboard_url, category, affiliate_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(req.user!.id, url, marketplace, name, teks(req.body?.description, 3000), teks(req.body?.price, 100),
    imageUrl, JSON.stringify(daftarFoto), storyboardUrl, teks(req.body?.category, 100), affiliateUrl)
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
  // Daftar foto final (maks 3, urut varian): image_urls dari klien menang;
  // image_url tunggal (klien lama) menjadi satu-satunya foto; tanpa
  // keduanya daftar tersimpan lama dipertahankan. image_url selalu
  // disinkronkan ke foto pertama supaya pembaca lama tetap benar.
  const daftarFoto = parseFotoProdukAffiliate(
    req.body?.image_urls !== undefined ? req.body.image_urls
      : req.body?.image_url !== undefined ? imageUrl
        : (milik.image_urls || milik.image_url || ''),
  )
  if (daftarFoto.some((u) => !httpsUrlValid(u))) return res.status(400).json({ error: 'URL gambar produk harus https yang valid' })
  const storyboardUrl = req.body?.storyboard_url === undefined
    ? (milik.storyboard_url || '') : teks(req.body.storyboard_url, 2000)
  if (storyboardUrl && !httpsUrlValid(storyboardUrl)) return res.status(400).json({ error: 'URL storyboard produk harus https yang valid' })
  if (affiliateUrl && !urlValid(affiliateUrl)) return res.status(400).json({ error: 'URL affiliate harus http/https yang valid' })
  // P1-6: dedup juga berlaku saat URL produk diubah (kecuali terhadap dirinya sendiri).
  if (normalisasiUrlProduk(url) !== normalisasiUrlProduk(milik.url) && produkDuplikat(req.user!.id, url, id)) {
    return res.status(400).json({ error: 'Produk ini sudah ada (URL yang sama sudah terdaftar).' })
  }
  db.prepare(
    `UPDATE affiliate_auto_product SET
       url = ?, name = ?, description = ?, price = ?, image_url = ?, image_urls = ?, storyboard_url = ?, category = ?,
       affiliate_url = ?, marketplace = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(url, name,
    req.body?.description === undefined ? milik.description : teks(req.body.description, 3000),
    req.body?.price === undefined ? milik.price : teks(req.body.price, 100),
    daftarFoto[0] || '', JSON.stringify(daftarFoto), storyboardUrl,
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
  const audioMode = req.body?.audio_mode === 'sinematik' ? 'sinematik' : 'voiceover'
  // Menu pamer varian: daftar warna/tipe (array baris UI atau teks per
  // baris), dirapikan + dibatasi server; kosong = perilaku lama.
  const productVariants = parseVarianProdukAffiliate(
    Array.isArray(req.body?.product_variants) ? req.body.product_variants : teks(req.body?.product_variants, 2000),
  ).join('\n')
  const info = db.prepare(
    `INSERT INTO affiliate_auto_campaign (user_id, product_id, name, audience, language, style, character_note, character_image_url, product_variants, video_duration, audio_mode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(req.user!.id, productId, name, teks(req.body?.audience, 500), teks(req.body?.language, 50) || 'Indonesia',
    style, teks(req.body?.character_note, 500), characterImageUrl, productVariants, videoDuration, audioMode)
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
  const audioMode = req.body?.audio_mode === undefined ? (milik.audio_mode || 'voiceover') : (req.body.audio_mode === 'sinematik' ? 'sinematik' : 'voiceover')
  const productVariants = req.body?.product_variants === undefined
    ? (milik.product_variants || '')
    : parseVarianProdukAffiliate(
      Array.isArray(req.body.product_variants) ? req.body.product_variants : teks(req.body.product_variants, 2000),
    ).join('\n')
  db.prepare(
    `UPDATE affiliate_auto_campaign SET character_note = ?, character_image_url = ?, product_variants = ?, video_duration = ?, audio_mode = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(req.body?.character_note === undefined ? milik.character_note : teks(req.body.character_note, 500),
    characterImageUrl, productVariants, videoDuration, audioMode, id, req.user!.id)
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
  // CTA wajib semua gaya: varian lama yang CTA-nya kosong/salah
  // (bukti live Hanger: UI hanya placeholder "Klik keranjang sekarang jangan sampai habis.")
  // dilengkapi permanen saat dibaca, bukan hanya saat generate.
  const campaignBaca = campaignMilik(req.user!.id, id)
  const ctaBaca = ctaAffiliate(durasiVideoAffiliate(campaignBaca?.video_duration))
  db.prepare(
    `UPDATE affiliate_auto_variant SET cta = ?
     WHERE campaign_id = ? AND user_id = ? AND (cta IS NULL OR trim(cta) <> ?)`,
  ).run(ctaBaca, id, req.user!.id, ctaBaca)
  const rows = db.prepare(
    'SELECT * FROM affiliate_auto_variant WHERE campaign_id = ? AND user_id = ? ORDER BY id ASC LIMIT 500',
  ).all(id, req.user!.id) as any[]
  for (const row of rows) {
    if (row.status === 'generating') continue
    const normal = normalisasiSimpanAffiliate(req.user!.id, campaignBaca, row, row.id)
    if (normal.dinormalisasi && !normal.salahAkhir.length) {
      db.prepare('UPDATE affiliate_auto_variant SET hook = ?, script = ?, cta = ? WHERE id = ? AND user_id = ?')
        .run(normal.hook, normal.script, normal.cta, row.id, req.user!.id)
      row.hook = normal.hook; row.script = normal.script; row.cta = normal.cta
    }
  }
  res.json({ variants: rows })
})

// Simpan varian hasil generate script (Gemini di frontend). count 1-30
// per panggilan (anti-abuse teknis payload, BUKAN kuota harian — UI
// mengirim per chunk dan boleh mengulang tanpa batas harian).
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
  const insert = db.prepare(
    `INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, script, cta, outfit, caption, hashtags, video_prompt, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
  )
  const campaignSimpan = campaignMilik(req.user!.id, id)
  const jumlahAda = (db.prepare('SELECT COUNT(*) n FROM affiliate_auto_variant WHERE campaign_id = ? AND user_id = ?').get(id, req.user!.id) as { n: number }).n
  const ids: number[] = []
  const tx = db.transaction(() => {
    variants.forEach((v: any, i: number) => {
      const normal = normalisasiSimpanAffiliate(req.user!.id, campaignSimpan,
        { hook: teks(v?.hook, 500), script: teks(v?.script, 3000), cta: teks(v?.cta, 500) }, jumlahAda + i)
      const info = insert.run(req.user!.id, id, normal.hook, normal.script, normal.cta, teks(v?.outfit, 300),
        teks(v?.caption, 3000), teks(v?.hashtags, 1000), teks(v?.video_prompt, 3000))
      ids.push(Number(info.lastInsertRowid))
    })
    // Statistik pemakaian dicatat di transaksi yang sama dengan INSERT
    // varian — bukan kuota, tidak pernah menolak generate.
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

/** Field yang tidak boleh diubah selagi varian `generating`: mengubah
 *  status/script di tengah generate membuat hasil & refund tidak lagi
 *  cocok dengan yang dibayar. Caption/hashtag tetap boleh. */
export const FIELD_TERLARANG_SAAT_GENERATING = ['status', 'hook', 'script', 'cta', 'outfit', 'video_prompt', 'error'] as const
export function patchVarianGeneratingError(status: string, body: any): string | null {
  if (status !== 'generating') return null
  const field = FIELD_TERLARANG_SAAT_GENERATING.find((f) => body?.[f] !== undefined)
  return field
    ? `Varian sedang digenerate — ${field} tidak bisa diubah sampai generate selesai/gagal (pakai endpoint /fail untuk menandai gagal + refund).`
    : null
}

router.patch('/variants/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id && db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!milik) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  const terlarang = patchVarianGeneratingError(milik.status, req.body)
  if (terlarang) return res.status(409).json({ error: terlarang })
  if (req.body?.result_url !== undefined) {
    return res.status(400).json({ error: 'result_url hanya ditulis lewat jalur generate (endpoint /complete)' })
  }
  const status = req.body?.status === undefined ? milik.status : String(req.body.status)
  if (milik.status !== 'generating' && status !== milik.status && !STATUS_VARIAN_KLIEN.includes(status)) {
    return res.status(400).json({ error: "Status varian tidak valid (klien hanya boleh draft/queued/failed; 'done', 'generating', dan 'needs_retry' ditulis server)" })
  }
  const campaignPatch = campaignMilik(req.user!.id, milik.campaign_id)
  const normalPatch = normalisasiSimpanAffiliate(req.user!.id, campaignPatch, {
    hook: req.body?.hook === undefined ? milik.hook : teks(req.body.hook, 500),
    script: req.body?.script === undefined ? milik.script : teks(req.body.script, 3000),
    cta: req.body?.cta === undefined ? milik.cta : teks(req.body.cta, 500),
  }, id)
  db.prepare(
    `UPDATE affiliate_auto_variant SET hook = ?, script = ?, cta = ?, outfit = ?, caption = ?, hashtags = ?,
       video_prompt = ?, status = ?, error = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(
    normalPatch.hook,
    normalPatch.script,
    normalPatch.cta,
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
 *  relay. Dulu wallet dipotong browser sesudahnya — charge gagal (saldo
 *  kurang, jaringan putus) berarti status terlanjur berubah (P1-2, audit
 *  7 Des 2026). Sekarang: potong dulu, baru catat statistik + ubah
 *  status, semua dalam satu transaksi. Charge gagal dijawab 400 TANPA
 *  menyentuh status. Tanpa kuota harian. Admin tidak dipotong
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
  // Retry finishing watermark pending: /start jalur satuan browser akan
  // memotong saldo + submit baru untuk video yang sudah dibayar. Tolak
  // jelas — finishing job yang sama diulang lewat antrean server
  // (bulk-start variant_ids) tanpa potong baru.
  if (String(milik.finishing_job_id || '').trim()) {
    return res.status(409).json({
      error: 'Varian ini menunggu retry finishing watermark job yang sama tanpa potong saldo baru — jalankan Generate lewat antrean server, jangan generate ulang dari jalur satuan.',
    })
  }
  // Panjang narasi dicek server sebelum potong saldo (selaras
  // bulk & klien: maks 9/17/26 kata untuk 5/10/15 detik termasuk CTA).
  const campaignStart = campaignMilik(req.user!.id, milik.campaign_id)
  const durasiStart = durasiVideoAffiliate(campaignStart?.video_duration)
  const produkStart = campaignStart ? produkMilik(req.user!.id, campaignStart.product_id) : null
  // Script lama dinormalisasi otomatis + disimpan (bukan ditolak):
  // aturan tempo/hook yang diketatkan tidak boleh menolak script
  // hasil generator sendiri (bukti live 26 Des 2026, 10 varian).
  const normalStart = normalisasiTemplateDialogAffiliate({
    script: milik.script, cta: milik.cta, hook: milik.hook, gaya: campaignStart?.style,
    varian: campaignStart?.product_variants, durasiDetik: durasiStart, seed: milik.id,
    harga: produkStart?.price, namaProduk: produkStart?.name, deskripsiProduk: produkStart?.description, kategoriProduk: produkStart?.category,
  })
  if (normalStart.salahAkhir.length) {
    return res.status(400).json({
      error: `Template dialog terkunci menolak generate: ${normalStart.salahAkhir.join('; ')}. Buat ulang script AI. Saldo tidak dipotong.`,
    })
  }
  if (normalStart.dinormalisasi) {
    db.prepare(
      'UPDATE affiliate_auto_variant SET hook = ?, script = ?, cta = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
    ).run(normalStart.hook, normalStart.script, normalStart.cta, id, req.user!.id)
    milik.hook = normalStart.hook; milik.script = normalStart.script; milik.cta = normalStart.cta
  }
  const narasiLebih = narasiKepanjanganServer(milik.script, milik.cta, durasiStart, kataMinimumWajibAffiliate(campaignStart?.product_variants, durasiStart, milik.cta))
  if (narasiLebih) {
    return res.status(400).json({
      error: `Narasi kepanjangan: ${narasiLebih.kata} kata (maks ${narasiLebih.maks} untuk video ${durasiStart} detik) — persingkat script/CTA lalu coba lagi. Saldo tidak dipotong.`,
    })
  }
  // Model hanya menentukan tarif (i2v/t2v sama-sama tarif standar) dan
  // dicatat di baris usage; nilai selain itu dianggap t2v.
  const model = req.body?.model === 'i2v' ? 'i2v' : 't2v'
  // P1-2 (+ P2-12): potong wallet, catat statistik pemakaian, ubah
  // status — satu transaksi sinkron tanpa await di antaranya, jadi tidak
  // ada celah race dan tidak ada keadaan setengah jalan kalau proses mati.
  // Tanpa kuota harian video: tidak ada cek cap di sini.
  const hasil: HasilStart = db.transaction(() => {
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
  // Gerbang keras watermark: varian tidak boleh ditandai selesai dengan
  // peringatan watermark (video berwatermark/blur tersimpan) — jalur
  // lama klien yang masih mengirimnya ditolak jelas, bukan done.
  if (teks(req.body?.error, 500).startsWith('Peringatan: watermark')) {
    return res.status(400).json({
      error: 'Hasil dengan watermark belum terverifikasi bersih tidak boleh ditandai selesai — ulangi finishing job yang sama tanpa potong saldo baru.',
    })
  }
  const perluUlang = req.body?.status === 'needs_retry'
  const pesanUlang = perluUlang
    ? teks(req.body?.error, 500) || 'Audio masih anomali sesudah generate ulang — perlu generate ulang manual, hasil ini belum bersih.'
    : teks(req.body?.error, 500) // done + catatan non-watermark tetap ditandai
  const ubah = db.prepare(
    "UPDATE affiliate_auto_variant SET status = ?, result_url = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND status = 'generating'",
  ).run(perluUlang ? 'needs_retry' : 'done', resultUrl, pesanUlang, id, req.user!.id)
  if (ubah.changes > 0 && perluUlang) {
    try {
      createNotificationOnce({
        userId: req.user!.id,
        type: 'error',
        title: 'Video Affiliate perlu generate ulang',
        message: `Affiliate Automation · varian #${id} — ${pesanUlang}`,
        link: '/generate/affiliate-automation',
      })
    } catch { /* notifikasi tidak boleh menggagalkan complete */ }
  } else if (ubah.changes > 0) {
    // Catatan in-app bahwa varian ini SUDAH jadi + tersimpan di campaign:
    // member yang berpindah tab/perangkat tidak generate ulang (saldo
    // terpotong lagi). Idempoten per varian.
    try {
      createNotificationOnce({
        userId: req.user!.id,
        type: 'success',
        title: 'Video Affiliate tersimpan di campaign — jangan generate ulang',
        message:
          `Affiliate Automation · varian #${id} — videonya sudah jadi dan tersimpan di campaign kamu. ` +
          'Buka Affiliate Automation untuk melihat/mengunduhnya. Generate ulang varian ini akan memotong saldo lagi.',
        link: '/generate/affiliate-automation',
      })
    } catch { /* notifikasi tidak boleh menggagalkan complete */ }
  }
  res.json({ variant: varianMilik(req.user!.id, id) })
})

export type HasilGagalVarianSingle =
  | { ok: false; status: number; error: string }
  | { ok: true; variant: any; refunded: number; premiumRefunded: number; sudahGagal: boolean; refundDitolak: boolean }

/**
 * Tandai varian satuan gagal + refund tiketnya bila memang belum ada job.
 *
 * Refund DITOLAK bila tiket charge sudah `consumed` (job diterima
 * upstream — hasil bisa saja sudah diunduh klien) atau varian sudah
 * selesai (`done`/punya result_url): dulu /fail mengembalikan saldo
 * sesudah job terbentuk, jadi generate sukses bisa diuangkan kembali
 * cukup dengan tidak memanggil /complete lalu memanggil /fail. Varian
 * tetap ditandai `failed` supaya tidak macet `generating`, hanya uangnya
 * tidak kembali (`refundDitolak`); kegagalan sesudah job yang sah
 * (poll timeout dll) hubungi admin untuk refund manual.
 * Refund tetap jalan untuk tiket yang belum consumed (submit belum
 * diterima upstream). Idempoten: transisi varian + refund usage dalam
 * satu transaksi, usage hanya `used` sekali — panggilan kedua
 * refunded=0, tidak dobel.
 * Lookup usage + kredit refund memakai walletUserIdFor: usage dicatat
 * atas wallet efektif (akun utama untuk add-on tertaut), bukan user_id
 * pemanggil — dulu lookup gagal/refund nyasar untuk akun add-on.
 */
export function gagalkanVarianSingle(
  userId: number,
  variantId: number,
  usageId: number | null,
  error: string,
): HasilGagalVarianSingle {
  const walletUserId = walletUserIdFor(userId)
  return db.transaction((): HasilGagalVarianSingle => {
    const milik = varianMilik(userId, variantId)
    if (!milik) return { ok: false, status: 404, error: 'Varian tidak ditemukan' }
    if (milik.status === 'done' || String(milik.result_url || '').trim() !== '') {
      return { ok: false, status: 409, error: 'Varian sudah selesai — tidak bisa ditandai gagal/direfund.' }
    }
    if (milik.status !== 'generating' && milik.status !== 'failed') {
      return { ok: false, status: 409, error: 'Hanya varian yang sedang digenerate (atau gagal belum direfund) yang bisa ditandai gagal.' }
    }
    const sudahGagal = milik.status === 'failed'
    let refunded = 0
    let premiumRefunded = 0
    let refundDitolak = false
    if (usageId) {
      const usage = db.prepare(
        `SELECT id, cost, premium_credit, premium_lot_id, premium_lot_allocations, status,
                CAST((julianday(created_at) - julianday(?)) * 86400000 AS INTEGER) AS selisih_ms
         FROM nexabot_usage WHERE id = ? AND user_id = ? AND model IN ('i2v', 't2v')`,
      ).get(milik.updated_at, usageId, walletUserId) as
        | { id: number; cost: number; premium_credit: number; premium_lot_id: number; premium_lot_allocations: string; status: string; selisih_ms: number }
        | undefined
      if (!usage) return { ok: false, status: 400, error: 'usage_id tidak ditemukan untuk akun ini.' }
      // Tiket /start dibuat sesaat sebelum status generating ditulis;
      // varian failed (macet/timeout) updated_at-nya bisa jauh sesudah
      // tiket. Di luar jendela itu tiket bukan milik generate ini.
      const jendelaMs = sudahGagal ? 2 * 60 * 60 * 1000 : 10 * 60 * 1000
      if (Math.abs(usage.selisih_ms) > jendelaMs) {
        return { ok: false, status: 400, error: 'usage_id bukan tiket generate varian ini.' }
      }
      if (usage.status === 'used') {
        // Gate yang sama dengan refund klien wallet: tiket consumed /
        // reservasi segar = job sudah (mungkin) terbentuk → tanpa refund.
        const gate = canClientRefund('nexabot', usage.id)
        if (gate.ok === false) {
          refundDitolak = true
        } else {
          // Status + kredit + penanda refund_credited_at satu transaksi
          // (pola autoRefundUsage): crash tidak meninggalkan refunded
          // tanpa saldo, dan rekonsiliasi tidak mengkredit dua kali.
          db.transaction(() => {
            const changed = db.prepare(
              "UPDATE nexabot_usage SET status = 'refunded', refund_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'used'",
            ).run(usage.id)
            if (changed.changes > 0) {
              if (Number(usage.premium_credit) > 0) {
                premiumRefunded = restorePremiumUsage(usage)
              } else if (usage.cost > 0) {
                db.prepare(
                  'UPDATE nexabot_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?',
                ).run(usage.cost, walletUserId)
                refunded = usage.cost
              }
            }
          })()
        }
      }
    }
    db.prepare(
      "UPDATE affiliate_auto_variant SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND status IN ('generating', 'failed')",
    ).run(teks(error, 500) || 'Generate gagal — silakan Retry.', variantId, userId)
    if (!sudahGagal) {
      // Notifikasi gagal satuan — sebelumnya jalur ini diam sama sekali
      // (terutama gagal sebelum job upstream terbentuk: tidak ada
      // generation_job yang bisa diberitahu queueWorker). Hanya transisi
      // pertama; panggilan /fail ulang tidak membuat baris kedua.
      try {
        const infoRefund = refunded > 0
          ? ` Saldo Rp ${refunded.toLocaleString('id-ID')} sudah dikembalikan.`
          : premiumRefunded > 0
            ? ' Premium Credit sudah dikembalikan.'
            : refundDitolak
              ? ' Saldo tidak dikembalikan otomatis karena job sudah diterima upstream — hubungi admin bila hasil tidak kamu terima.'
              : ''
        createNotificationOnce({
          userId,
          type: 'error',
          title: 'Video Affiliate gagal',
          message:
            `Affiliate Automation · varian #${variantId} — ${teks(error, 300) || 'generate tidak selesai.'}` +
            `${infoRefund} Varian ini boleh di-Retry dari campaign; cek saldo dulu supaya tidak terpotong dua kali.`,
          link: '/generate/affiliate-automation',
        })
      } catch { /* notifikasi tidak boleh menggagalkan fail/refund */ }
    }
    return { ok: true, variant: varianMilik(userId, variantId), refunded, premiumRefunded, sudahGagal, refundDitolak }
  })()
}

router.post('/variants/:id/fail', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  const usageId = req.body?.usage_id === undefined || req.body?.usage_id === null
    ? null
    : idValid(req.body.usage_id)
  if (req.body?.usage_id !== undefined && req.body?.usage_id !== null && !usageId) {
    return res.status(400).json({ error: 'usage_id tidak valid' })
  }
  const hasil = gagalkanVarianSingle(req.user!.id, id, usageId, teks(req.body?.error, 500))
  if (hasil.ok === false) return res.status(hasil.status).json({ error: hasil.error })
  res.json({
    variant: hasil.variant,
    refunded: hasil.refunded,
    premium_refunded_units: hasil.premiumRefunded,
    sudah_gagal: hasil.sudahGagal,
    refund_ditolak: hasil.refundDitolak,
  })
})

router.delete('/variants/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id ? varianMilik(req.user!.id, id) : null
  if (!id || !milik) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  if (milik.status === 'generating') {
    return res.status(409).json({ error: 'Varian sedang digenerate — tidak bisa dihapus sampai generate selesai/gagal.' })
  }
  const info = db.prepare("DELETE FROM affiliate_auto_variant WHERE id = ? AND user_id = ? AND status != 'generating'").run(id, req.user!.id)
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
    // variant_ids opsional: generate SATU varian lewat antrean server yang
    // sama (log terlihat, aman tutup tab, finishing server) alih-alih jalur
    // satuan browser yang bisa menggantung tanpa progres. Tanpa field ini
    // perilaku bulk biasa: semua varian eligible.
    const diminta = Array.isArray(req.body?.variant_ids)
      ? [...new Set(req.body.variant_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))].slice(0, 80)
      : []
    const antrean = pilihVarianBulkRun(semua).filter((v: any) => !diminta.length || diminta.includes(v.id))
    if (!antrean.length) return res.status(400).json({ error: 'Tidak ada varian yang perlu digenerate' })
    const run = buatBulkRun(req.user!.id, id, antrean.length, diminta.length ? antrean.map((v: any) => v.id) : undefined)
    tambahLogBulkRun(run.id, 'Sumber generate: session cookie ARKX Nxbot server (Unlimited) — tanpa fallback API key; hasil otomatis dibersihkan dari watermark')
    // Loop jalan lepas dari request ini — respons tidak menunggu antrean
    // selesai. Di produksi (peran api) loop TIDAK ditendang di proses ini:
    // tick worker arkxmotion-worker mengambil run `running` dari DB
    // (maks 5 detik), supaya generate bulk tidak memblokir API/login.
    if (runsWorkers()) jalankanBulkRun(run.id)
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
