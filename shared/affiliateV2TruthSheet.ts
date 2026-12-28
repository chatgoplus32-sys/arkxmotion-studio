// ─── Product Truth Sheet Affiliate Automation V2 (Fase 1 Paket 2) ────────
// Satu sumber tipe, enum kategori, deteksi kategori/platform, pembersihan
// injeksi prompt, dan validasi murni truth sheet. Dipakai frontend, backend,
// dan test. Fakta hanya boleh dipakai naskah sesudah ringkasan dikonfirmasi
// user; modul ini tidak menyimpan apa pun.

export const AFFILIATE_V2_CATEGORIES = [
  'fashion',
  'skincare_beauty',
  'makanan_minuman',
  'home_living',
  'gadget_elektronik',
  'ibu_bayi',
  'kesehatan',
  'lainnya',
] as const
export type AffiliateV2Category = (typeof AFFILIATE_V2_CATEGORIES)[number]

export const AFFILIATE_V2_PLATFORMS = ['tiktok', 'shopee'] as const
export type AffiliateV2Platform = (typeof AFFILIATE_V2_PLATFORMS)[number]

export type AffiliateV2TruthStatus = 'draft' | 'confirmed' | 'locked'
export type AffiliateV2FieldSource = 'user' | 'detected' | 'extracted' | 'imported'

/** Harga/promo wajib dikonfirmasi ulang sesudah jangka ini (desain Paket 2). */
export const AFFILIATE_V2_PRICE_CONFIRMATION_TTL_DAYS = 7

export interface AffiliateV2TruthSheetInput {
  campaign_id?: number
  product_name?: string
  short_name?: string
  category?: string
  platform?: string
  campaign_url?: string
  variants?: string[]
  selected_variant?: string
  visible_features?: string[]
  user_claims?: string[]
  forbidden_claims?: string[]
  price_text?: string
  promo_text?: string
  target_audience?: string
  pain_points?: string[]
  user_used_product?: boolean
  photo_rights_confirmed?: boolean
  photo_urls?: string[]
}

export interface AffiliateV2TruthSheet {
  id: number
  user_id: number
  campaign_id: number
  status: AffiliateV2TruthStatus
  version: number
  product_name: string
  short_name: string
  category: AffiliateV2Category
  category_source: 'detected' | 'user'
  platform: AffiliateV2Platform
  campaign_url: string
  variants: string[]
  selected_variant: string
  visible_features: string[]
  user_claims: string[]
  forbidden_claims: string[]
  price_text: string
  promo_text: string
  price_confirmed_at: string | null
  target_audience: string
  pain_points: string[]
  user_used_product: boolean
  photo_rights_confirmed: boolean
  photo_urls: string[]
  field_sources: Record<string, AffiliateV2FieldSource>
  consent_version: string
  confirmed_at: string | null
  locked_at: string | null
  created_at: string
  updated_at: string
}

export interface AffiliateV2ValidationError {
  field: string
  code: string
  message: string
}

const KATA_KUNCI_KATEGORI: { category: AffiliateV2Category; pola: RegExp }[] = [
  {
    category: 'skincare_beauty',
    pola: /\b(serum|sunscreen|skincare|moisturizer|pelembab|toner|facial|cleanser|sabun muka|lipstik|lipstick|makeup|bedak|foundation|parfum|body lotion|handbody|shampo|conditioner|masker wajah|essence|ampoule)\b/i,
  },
  {
    category: 'ibu_bayi',
    pola: /\b(bayi|popok|diaper|botol susu|mpasi|stroller|gendongan|ibu hamil|busui|asi|mainan anak|baju bayi)\b/i,
  },
  {
    category: 'kesehatan',
    pola: /\b(vitamin|suplemen|obat|herbal|madu|propolis|kolagen|collagen|probiotik|minyak ikan|jamu|kesehatan)\b/i,
  },
  {
    category: 'makanan_minuman',
    pola: /\b(kopi|teh|coklat|cokelat|keripik|snack|camilan|mie|beras|sambal|bumbu|kue|roti|susu|jus|minuman|makanan|abon|rendang|granola|oatmeal)\b/i,
  },
  {
    category: 'gadget_elektronik',
    pola: /\b(headset|earphone|earbuds|charger|kabel data|powerbank|power bank|smartwatch|jam tangan pintar|speaker|mouse|keyboard|laptop|handphone|hp|kamera|tripod|ring light|kipas angin|blender|air fryer|rice cooker|setrika|vacuum|elektronik|gadget)\b/i,
  },
  {
    category: 'fashion',
    pola: /\b(kerudung|hijab|kemeja|kaos|baju|celana|dress|rok|jaket|hoodie|sepatu|sandal|tas|dompet|topi|gamis|blouse|outer|cardigan|jeans|legging|pakaian|fashion|sneakers)\b/i,
  },
  {
    category: 'home_living',
    pola: /\b(tumbler|botol minum|botol|gelas|piring|mangkok|sendok|garpu|wajan|panci|pisau|talenan|rak|lemari|meja|kursi|lampu|sprei|bantal|selimut|handuk|keset|sapu|pel|tempat sampah|kotak penyimpanan|storage|dapur|rumah)\b/i,
  },
]

/** Deteksi kategori awal dari nama produk; selalu usulan, user bisa koreksi. */
export function detectAffiliateV2Category(namaProduk: string): AffiliateV2Category {
  const teks = String(namaProduk || '')
  for (const { category, pola } of KATA_KUNCI_KATEGORI) {
    if (pola.test(teks)) return category
  }
  return 'lainnya'
}

function hostMilik(host: string, ...domain: string[]): boolean {
  return domain.some((d) => host === d || host.endsWith(`.${d}`))
}

/** Deteksi platform dari host link campaign; null bila bukan TikTok/Shopee. */
export function detectAffiliateV2Platform(url: string): AffiliateV2Platform | null {
  let host = ''
  try {
    host = new URL(String(url || '')).hostname.toLowerCase()
  } catch {
    return null
  }
  if (hostMilik(host, 'shopee.co.id', 'shopee.com', 'shp.ee')) return 'shopee'
  if (hostMilik(host, 'tiktok.com', 'tiktokshop.com')) return 'tiktok'
  return null
}

/**
 * Bersihkan pola injeksi prompt dari teks user. Teks user adalah data, bukan
 * instruksi: frasa yang mencoba mengambil alih instruksi sistem dibuang,
 * sedangkan nama produk yang sah tidak dirusak.
 */
export function sanitizeAffiliateV2Text(teks: string): string {
  let hasil = String(teks ?? '')
  const polaInjeksi: RegExp[] = [
    /\b(ignore|abaikan|lupakan|forget|disregard)\b[^.!?\n]{0,60}?\b(previous|sebelumnya|prior|above|di atas|instruction|instruksi|prompt|perintah)\b[^.!?\n]*/gi,
    /\b(system prompt|prompt sistem|developer message|pesan developer)\b[^.!?\n]*/gi,
    /\b(you are now|kamu sekarang adalah|act as|berperan sebagai|pretend to be)\b[^.!?\n]*/gi,
    /\b(new instruction|instruksi baru|perintah baru)\s*:[^.!?\n]*/gi,
    /<\/?(system|instruction|prompt|developer)>/gi,
    /```+/g,
  ]
  for (const pola of polaInjeksi) hasil = hasil.replace(pola, ' ')
  return hasil.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim()
}

export function sanitizeAffiliateV2List(daftar: unknown, maksButir = 20, maksKarakter = 300): string[] {
  if (!Array.isArray(daftar)) return []
  const hasil: string[] = []
  for (const butir of daftar) {
    const bersih = sanitizeAffiliateV2Text(String(butir ?? '')).slice(0, maksKarakter).trim()
    if (bersih && !hasil.includes(bersih)) hasil.push(bersih)
    if (hasil.length >= maksButir) break
  }
  return hasil
}

function urlHttpValid(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export interface AffiliateV2TruthValidationOptions {
  /** true saat konfirmasi ringkasan: syarat generate ditegakkan penuh. */
  forConfirm?: boolean
}

/** Validasi murni input truth sheet; mengembalikan daftar galat terstruktur. */
export function validateAffiliateV2TruthSheet(
  input: AffiliateV2TruthSheetInput,
  options: AffiliateV2TruthValidationOptions = {},
): AffiliateV2ValidationError[] {
  const errors: AffiliateV2ValidationError[] = []
  const tambah = (field: string, code: string, message: string) => errors.push({ field, code, message })

  const nama = sanitizeAffiliateV2Text(input.product_name || '')
  if (!nama) tambah('product_name', 'required', 'Nama produk wajib diisi.')
  if (nama.length > 200) tambah('product_name', 'too_long', 'Nama produk maksimal 200 karakter.')
  if (sanitizeAffiliateV2Text(input.short_name || '').length > 60) {
    tambah('short_name', 'too_long', 'Sebutan pendek maksimal 60 karakter.')
  }
  if (input.category && !(AFFILIATE_V2_CATEGORIES as readonly string[]).includes(input.category)) {
    tambah('category', 'invalid_category', 'Kategori tidak dikenal.')
  }
  const platform = input.platform || detectAffiliateV2Platform(input.campaign_url || '') || ''
  if (!platform) {
    tambah('platform', 'required', 'Platform TikTok atau Shopee wajib dipilih.')
  } else if (!(AFFILIATE_V2_PLATFORMS as readonly string[]).includes(platform)) {
    tambah('platform', 'invalid_platform', 'Platform harus TikTok atau Shopee.')
  }
  if (input.campaign_url && !urlHttpValid(input.campaign_url)) {
    tambah('campaign_url', 'invalid_url', 'Link campaign tidak valid.')
  }

  const variants = sanitizeAffiliateV2List(input.variants, 30, 100)
  const selected = sanitizeAffiliateV2Text(input.selected_variant || '')
  if (selected && !variants.includes(selected)) {
    tambah('selected_variant', 'variant_not_in_list', 'Varian terpilih harus ada di daftar varian.')
  }
  if (options.forConfirm && variants.length > 0 && !selected) {
    tambah('selected_variant', 'required', 'Pilih varian yang tampil di video.')
  }

  const photos = Array.isArray(input.photo_urls) ? input.photo_urls.map((u) => String(u || '').trim()).filter(Boolean) : []
  if (photos.length > 3) tambah('photo_urls', 'too_many', 'Foto produk maksimal 3.')
  if (photos.some((u) => !urlHttpValid(u))) tambah('photo_urls', 'invalid_url', 'URL foto produk tidak valid.')
  if (options.forConfirm && photos.length === 0) {
    tambah('photo_urls', 'required', 'Foto produk wajib ada sebelum konfirmasi.')
  }
  if (options.forConfirm && input.photo_rights_confirmed !== true) {
    tambah('photo_rights_confirmed', 'required', 'Pernyataan hak memakai foto produk wajib dicentang.')
  }
  return errors
}

/** Apakah konfirmasi harga/promo masih segar pada waktu `now`. */
export function isAffiliateV2PriceConfirmationFresh(
  priceConfirmedAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!priceConfirmedAt) return false
  const waktu = new Date(priceConfirmedAt).getTime()
  if (!Number.isFinite(waktu)) return false
  const batas = AFFILIATE_V2_PRICE_CONFIRMATION_TTL_DAYS * 24 * 60 * 60 * 1000
  return now.getTime() - waktu <= batas
}

/**
 * Harga/promo hanya boleh disebut bila lembar terkonfirmasi/terkunci, isinya
 * ada, dan konfirmasinya belum kedaluwarsa.
 */
export function affiliateV2PriceMentionAllowed(
  sheet: Pick<AffiliateV2TruthSheet, 'status' | 'price_text' | 'promo_text' | 'price_confirmed_at'>,
  now: Date = new Date(),
): boolean {
  if (sheet.status === 'draft') return false
  if (!sheet.price_text && !sheet.promo_text) return false
  return isAffiliateV2PriceConfirmationFresh(sheet.price_confirmed_at, now)
}

const TOKEN_SERTIFIKASI = ['bpom', 'fda', 'halal'] as const

/**
 * Klaim sertifikasi hanya sah bila ada di klaim user yang terkonfirmasi.
 * Kemunculan di deskripsi tempelan/impor tidak pernah cukup (desain Paket 2).
 */
export function affiliateV2CertificationClaimAllowed(
  sheet: Pick<AffiliateV2TruthSheet, 'status' | 'user_claims'>,
  teksKlaim: string,
): boolean {
  if (sheet.status === 'draft') return false
  const klaim = sheet.user_claims.join(' ').toLowerCase()
  const disebut = TOKEN_SERTIFIKASI.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(teksKlaim || ''))
  if (disebut.length) return disebut.every((t) => new RegExp(`\\b${t}\\b`, 'i').test(klaim))
  if (/\b(bersertifikat|tersertifikasi|sertifikasi)\b/i.test(teksKlaim || '')) {
    return /\b(sertifikasi|bersertifikat|tersertifikasi|bpom|fda|halal)\b/i.test(klaim)
  }
  return false
}

/** Bahasa testimoni/kesan pribadi hanya sah bila user menyatakan sudah memakai. */
export function affiliateV2TestimonialAllowed(
  sheet: Pick<AffiliateV2TruthSheet, 'status' | 'user_used_product'>,
): boolean {
  return sheet.status !== 'draft' && sheet.user_used_product === true
}
