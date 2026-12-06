import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'

// ARKX Affiliate Automation (MVP): produk -> campaign -> varian script/video.
// Terpisah dari affiliate referral/komisi (/api/affiliate). Tanpa scraping
// marketplace: data produk diisi manual oleh user, URL hanya divalidasi dan
// marketplace dideteksi dari domain. Script dibuat di frontend lewat relay
// Gemini yang sudah ada (/api/public/studio-ai, pola HealthAnimPage), lalu
// variannya disimpan lewat endpoint ini. Semua query scoped user_id.

const router = Router()

export const MARKETPLACES = ['shopee', 'tokopedia', 'tiktok', 'lazada', 'lainnya'] as const

export function deteksiMarketplace(url: string): string {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return 'lainnya'
  }
  // Termasuk shortlink resmi: s.shopee.co.id, shp.ee, tokopedia.link.
  if (host.includes('shopee') || host === 'shp.ee' || host.endsWith('.shp.ee')) return 'shopee'
  if (host.includes('tokopedia') || host === 'tokopedia.link') return 'tokopedia'
  if (host.includes('tiktok')) return 'tiktok'
  if (host.includes('lazada')) return 'lazada'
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

export function characterImageValid(url: string): boolean {
  return url === '' || urlValid(url)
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

function produkMilik(userId: number, id: number) {
  return db.prepare('SELECT * FROM affiliate_auto_product WHERE id = ? AND user_id = ?').get(id, userId) as any
}
function campaignMilik(userId: number, id: number) {
  return db.prepare('SELECT * FROM affiliate_auto_campaign WHERE id = ? AND user_id = ?').get(id, userId) as any
}

// ── Ringkasan dashboard ──────────────────────────────────────────────────
router.get('/summary', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user!.id
  const hitung = (sql: string) => (db.prepare(sql).get(userId) as { n: number }).n
  res.json({
    products: hitung('SELECT COUNT(*) n FROM affiliate_auto_product WHERE user_id = ?'),
    campaigns: hitung('SELECT COUNT(*) n FROM affiliate_auto_campaign WHERE user_id = ?'),
    variants: hitung('SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ?'),
    done: hitung("SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ? AND status = 'done'"),
    failed: hitung("SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ? AND status = 'failed'"),
    generating: hitung("SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ? AND status IN ('queued','generating')"),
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
  if (imageUrl && !urlValid(imageUrl)) return res.status(400).json({ error: 'URL gambar harus http/https yang valid' })
  const marketplace = MARKETPLACES.includes(req.body?.marketplace) ? req.body.marketplace : deteksiMarketplace(url)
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
  if (imageUrl && !urlValid(imageUrl)) return res.status(400).json({ error: 'URL gambar harus http/https yang valid' })
  if (affiliateUrl && !urlValid(affiliateUrl)) return res.status(400).json({ error: 'URL affiliate harus http/https yang valid' })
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
            (SELECT COUNT(*) FROM affiliate_auto_variant v WHERE v.campaign_id = c.id) AS variant_count
     FROM affiliate_auto_campaign c JOIN affiliate_auto_product p ON p.id = c.product_id
     WHERE c.user_id = ? ORDER BY c.id DESC LIMIT 200`,
  ).all(req.user!.id)
  res.json({ campaigns: rows })
})

router.post('/campaigns', authenticateToken, (req: AuthRequest, res: Response) => {
  const productId = idValid(req.body?.product_id)
  const name = teks(req.body?.name, 300)
  if (!productId || !produkMilik(req.user!.id, productId)) return res.status(400).json({ error: 'Produk tidak ditemukan' })
  if (!name) return res.status(400).json({ error: 'Nama campaign wajib diisi' })
  const characterImageUrl = teks(req.body?.character_image_url, 2000)
  if (!characterImageValid(characterImageUrl)) return res.status(400).json({ error: 'URL foto karakter harus http/https yang valid' })
  const info = db.prepare(
    `INSERT INTO affiliate_auto_campaign (user_id, product_id, name, audience, language, style, character_note, character_image_url, voice)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(req.user!.id, productId, name, teks(req.body?.audience, 500), teks(req.body?.language, 50) || 'Indonesia',
    teks(req.body?.style, 100) || 'UGC Product', teks(req.body?.character_note, 500), characterImageUrl, teks(req.body?.voice, 100))
  res.status(201).json({ campaign: campaignMilik(req.user!.id, Number(info.lastInsertRowid)) })
})

router.patch('/campaigns/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id ? campaignMilik(req.user!.id, id) : null
  if (!milik) return res.status(404).json({ error: 'Campaign tidak ditemukan' })
  const characterImageUrl = req.body?.character_image_url === undefined
    ? milik.character_image_url : teks(req.body.character_image_url, 2000)
  if (!characterImageValid(characterImageUrl)) return res.status(400).json({ error: 'URL foto karakter harus http/https yang valid' })
  db.prepare(
    `UPDATE affiliate_auto_campaign SET character_note = ?, character_image_url = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(req.body?.character_note === undefined ? milik.character_note : teks(req.body.character_note, 500),
    characterImageUrl, id, req.user!.id)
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
  const insert = db.prepare(
    `INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, script, cta, caption, hashtags, video_prompt, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
  )
  const ids: number[] = []
  const tx = db.transaction(() => {
    for (const v of variants) {
      const info = insert.run(req.user!.id, id, teks(v?.hook, 500), teks(v?.script, 3000), teks(v?.cta, 500),
        teks(v?.caption, 3000), teks(v?.hashtags, 1000), teks(v?.video_prompt, 3000))
      ids.push(Number(info.lastInsertRowid))
    }
  })
  tx()
  const rows = db.prepare(
    `SELECT * FROM affiliate_auto_variant WHERE id IN (${ids.map(() => '?').join(',')}) AND user_id = ? ORDER BY id ASC`,
  ).all(...ids, req.user!.id)
  res.status(201).json({ variants: rows })
})

const STATUS_VARIAN = ['draft', 'queued', 'generating', 'done', 'failed']
router.patch('/variants/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  const milik = id && db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!milik) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  const status = req.body?.status === undefined ? milik.status : String(req.body.status)
  if (!STATUS_VARIAN.includes(status)) return res.status(400).json({ error: 'Status varian tidak valid' })
  db.prepare(
    `UPDATE affiliate_auto_variant SET hook = ?, script = ?, cta = ?, caption = ?, hashtags = ?,
       video_prompt = ?, status = ?, result_url = ?, error = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(
    req.body?.hook === undefined ? milik.hook : teks(req.body.hook, 500),
    req.body?.script === undefined ? milik.script : teks(req.body.script, 3000),
    req.body?.cta === undefined ? milik.cta : teks(req.body.cta, 500),
    req.body?.caption === undefined ? milik.caption : teks(req.body.caption, 3000),
    req.body?.hashtags === undefined ? milik.hashtags : teks(req.body.hashtags, 1000),
    req.body?.video_prompt === undefined ? milik.video_prompt : teks(req.body.video_prompt, 3000),
    status,
    req.body?.result_url === undefined ? milik.result_url : teks(req.body.result_url, 2000),
    req.body?.error === undefined ? milik.error : teks(req.body.error, 1000),
    id, req.user!.id,
  )
  const row = db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').get(id, req.user!.id)
  res.json({ variant: row })
})

router.delete('/variants/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = idValid(req.params.id)
  if (!id) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  const info = db.prepare('DELETE FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').run(id, req.user!.id)
  if (!info.changes) return res.status(404).json({ error: 'Varian tidak ditemukan' })
  res.json({ ok: true })
})

export default router
