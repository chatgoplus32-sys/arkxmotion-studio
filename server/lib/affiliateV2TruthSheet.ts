// ─── Layanan Product Truth Sheet V2 (Fase 1 Paket 2) ─────────────────────
// Penyimpanan, status draft/confirmed/locked, versi, konfirmasi ringkasan,
// kedaluwarsa harga, dan impor produk lama sebagai draf belum terkonfirmasi.
// Semua query scoped user_id. Tabel lama hanya dibaca untuk impor, tidak
// pernah ditulis. Seluruh endpoint pemanggilnya ada di belakang gerbang flag
// Paket 1, jadi layanan ini tidak terjangkau selama flag mati.
import type Database from 'better-sqlite3'
import db from '../db.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'
import {
  detectAffiliateV2Category,
  detectAffiliateV2Platform,
  sanitizeAffiliateV2List,
  sanitizeAffiliateV2Text,
  validateAffiliateV2TruthSheet,
  type AffiliateV2Category,
  type AffiliateV2FieldSource,
  type AffiliateV2Platform,
  type AffiliateV2TruthSheet,
  type AffiliateV2TruthSheetInput,
  type AffiliateV2ValidationError,
} from '../../shared/affiliateV2TruthSheet.js'

export const AFFILIATE_V2_CONSENT_VERSION = 'truth-sheet-v1'

export class AffiliateV2TruthSheetError extends Error {
  status: number
  code: string
  fields: AffiliateV2ValidationError[]
  constructor(status: number, code: string, message: string, fields: AffiliateV2ValidationError[] = []) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
  }
}

interface TruthRow {
  id: number
  user_id: number
  campaign_id: number
  status: string
  version: number
  product_name: string
  short_name: string
  category: string
  category_source: string
  platform: string
  campaign_url: string
  variants_json: string
  selected_variant: string
  visible_features_json: string
  user_claims_json: string
  forbidden_claims_json: string
  price_text: string
  promo_text: string
  price_confirmed_at: string | null
  target_audience: string
  pain_points_json: string
  user_used_product: number
  photo_rights_confirmed: number
  photo_urls_json: string
  field_sources_json: string
  consent_version: string
  confirmed_at: string | null
  locked_at: string | null
  created_at: string
  updated_at: string
}

function parseList(json: string): string[] {
  try {
    const nilai = JSON.parse(json || '[]')
    return Array.isArray(nilai) ? nilai.map((v) => String(v)) : []
  } catch {
    return []
  }
}

function parseSources(json: string): Record<string, AffiliateV2FieldSource> {
  try {
    const nilai = JSON.parse(json || '{}')
    return nilai && typeof nilai === 'object' ? nilai : {}
  } catch {
    return {}
  }
}

function rowToSheet(row: TruthRow): AffiliateV2TruthSheet {
  return {
    id: row.id,
    user_id: row.user_id,
    campaign_id: row.campaign_id,
    status: row.status as AffiliateV2TruthSheet['status'],
    version: row.version,
    product_name: row.product_name,
    short_name: row.short_name,
    category: row.category as AffiliateV2Category,
    category_source: row.category_source as 'detected' | 'user',
    platform: row.platform as AffiliateV2Platform,
    campaign_url: row.campaign_url,
    variants: parseList(row.variants_json),
    selected_variant: row.selected_variant,
    visible_features: parseList(row.visible_features_json),
    user_claims: parseList(row.user_claims_json),
    forbidden_claims: parseList(row.forbidden_claims_json),
    price_text: row.price_text,
    promo_text: row.promo_text,
    price_confirmed_at: row.price_confirmed_at,
    target_audience: row.target_audience,
    pain_points: parseList(row.pain_points_json),
    user_used_product: row.user_used_product === 1,
    photo_rights_confirmed: row.photo_rights_confirmed === 1,
    photo_urls: parseList(row.photo_urls_json),
    field_sources: parseSources(row.field_sources_json),
    consent_version: row.consent_version,
    confirmed_at: row.confirmed_at,
    locked_at: row.locked_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

/**
 * Bentuk respons API: field usulan selalu ditandai source dan confirmed false
 * sampai ringkasan dikonfirmasi, tidak pernah disajikan sebagai fakta.
 */
export function serializeAffiliateV2TruthSheet(sheet: AffiliateV2TruthSheet) {
  const confirmed = sheet.status !== 'draft'
  const fields = Object.entries(sheet.field_sources).map(([field, source]) => ({
    field,
    source,
    confirmed,
  }))
  return { ...sheet, fields }
}

interface NormalizedInput {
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
  target_audience: string
  pain_points: string[]
  user_used_product: boolean
  photo_rights_confirmed: boolean
  photo_urls: string[]
  field_sources: Record<string, AffiliateV2FieldSource>
}

function normalizeInput(
  input: AffiliateV2TruthSheetInput,
  source: AffiliateV2FieldSource,
  existing?: AffiliateV2TruthSheet,
): NormalizedInput {
  const productName = sanitizeAffiliateV2Text(input.product_name ?? existing?.product_name ?? '')
  const campaignUrl = String(input.campaign_url ?? existing?.campaign_url ?? '').trim()
  const categoryDariUser = input.category !== undefined && input.category !== ''
  const category = (categoryDariUser
    ? input.category
    : existing && input.product_name === undefined
      ? existing.category
      : detectAffiliateV2Category(productName)) as AffiliateV2Category
  const platform = (input.platform ||
    detectAffiliateV2Platform(campaignUrl) ||
    existing?.platform ||
    '') as AffiliateV2Platform
  const fieldSources: Record<string, AffiliateV2FieldSource> = { ...(existing?.field_sources ?? {}) }
  const tandai = (field: string, ada: boolean, sumber: AffiliateV2FieldSource = source) => {
    if (ada) fieldSources[field] = sumber
  }
  tandai('product_name', input.product_name !== undefined || !existing)
  tandai('short_name', input.short_name !== undefined)
  tandai('category', true, categoryDariUser ? 'user' : existing && input.product_name === undefined ? fieldSources.category || 'detected' : 'detected')
  tandai('platform', input.platform !== undefined || !existing, input.platform ? source : 'detected')
  tandai('campaign_url', input.campaign_url !== undefined)
  tandai('variants', input.variants !== undefined)
  tandai('selected_variant', input.selected_variant !== undefined)
  tandai('visible_features', input.visible_features !== undefined)
  tandai('user_claims', input.user_claims !== undefined)
  tandai('forbidden_claims', input.forbidden_claims !== undefined)
  tandai('price_text', input.price_text !== undefined)
  tandai('promo_text', input.promo_text !== undefined)
  tandai('target_audience', input.target_audience !== undefined)
  tandai('pain_points', input.pain_points !== undefined)
  tandai('photo_urls', input.photo_urls !== undefined)
  return {
    product_name: productName,
    short_name: sanitizeAffiliateV2Text(input.short_name ?? existing?.short_name ?? ''),
    category,
    category_source: categoryDariUser ? 'user' : existing && input.product_name === undefined ? existing.category_source : 'detected',
    platform,
    campaign_url: campaignUrl,
    variants: sanitizeAffiliateV2List(input.variants ?? existing?.variants ?? [], 30, 100),
    selected_variant: sanitizeAffiliateV2Text(input.selected_variant ?? existing?.selected_variant ?? ''),
    visible_features: sanitizeAffiliateV2List(input.visible_features ?? existing?.visible_features ?? []),
    user_claims: sanitizeAffiliateV2List(input.user_claims ?? existing?.user_claims ?? []),
    forbidden_claims: sanitizeAffiliateV2List(input.forbidden_claims ?? existing?.forbidden_claims ?? []),
    price_text: sanitizeAffiliateV2Text(input.price_text ?? existing?.price_text ?? ''),
    promo_text: sanitizeAffiliateV2Text(input.promo_text ?? existing?.promo_text ?? ''),
    target_audience: sanitizeAffiliateV2Text(input.target_audience ?? existing?.target_audience ?? ''),
    pain_points: sanitizeAffiliateV2List(input.pain_points ?? existing?.pain_points ?? []),
    user_used_product: input.user_used_product ?? existing?.user_used_product ?? false,
    photo_rights_confirmed: input.photo_rights_confirmed ?? existing?.photo_rights_confirmed ?? false,
    photo_urls: (input.photo_urls ?? existing?.photo_urls ?? []).map((u) => String(u || '').trim()).filter(Boolean).slice(0, 3),
    field_sources: fieldSources,
  }
}

function toValidationInput(n: NormalizedInput): AffiliateV2TruthSheetInput {
  return {
    product_name: n.product_name,
    short_name: n.short_name,
    category: n.category,
    platform: n.platform,
    campaign_url: n.campaign_url,
    variants: n.variants,
    selected_variant: n.selected_variant,
    photo_urls: n.photo_urls,
    photo_rights_confirmed: n.photo_rights_confirmed,
  }
}

function assertValid(errors: AffiliateV2ValidationError[]): void {
  if (errors.length) {
    throw new AffiliateV2TruthSheetError(400, 'TRUTH_SHEET_INVALID', 'Isian truth sheet belum valid.', errors)
  }
}

function insertSheet(
  database: Database.Database,
  userId: number,
  campaignId: number,
  version: number,
  n: NormalizedInput,
): AffiliateV2TruthSheet {
  const info = database
    .prepare(
      `INSERT INTO affiliate_v2_product_truth
        (user_id, campaign_id, status, version, product_name, short_name, category,
         category_source, platform, campaign_url, variants_json, selected_variant,
         visible_features_json, user_claims_json, forbidden_claims_json, price_text,
         promo_text, target_audience, pain_points_json, user_used_product,
         photo_rights_confirmed, photo_urls_json, field_sources_json)
       VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      campaignId,
      version,
      n.product_name,
      n.short_name,
      n.category,
      n.category_source,
      n.platform,
      n.campaign_url,
      JSON.stringify(n.variants),
      n.selected_variant,
      JSON.stringify(n.visible_features),
      JSON.stringify(n.user_claims),
      JSON.stringify(n.forbidden_claims),
      n.price_text,
      n.promo_text,
      n.target_audience,
      JSON.stringify(n.pain_points),
      n.user_used_product ? 1 : 0,
      n.photo_rights_confirmed ? 1 : 0,
      JSON.stringify(n.photo_urls),
      JSON.stringify(n.field_sources),
    )
  const row = database
    .prepare('SELECT * FROM affiliate_v2_product_truth WHERE id = ?')
    .get(info.lastInsertRowid) as TruthRow
  return rowToSheet(row)
}

function latestRow(database: Database.Database, userId: number, campaignId: number): TruthRow | undefined {
  return database
    .prepare(
      `SELECT * FROM affiliate_v2_product_truth
       WHERE user_id = ? AND campaign_id = ? ORDER BY version DESC LIMIT 1`,
    )
    .get(userId, campaignId) as TruthRow | undefined
}

function assertCampaignId(campaignId: unknown): number {
  const id = Number(campaignId)
  if (!Number.isInteger(id) || id <= 0) {
    throw new AffiliateV2TruthSheetError(400, 'CAMPAIGN_ID_INVALID', 'campaign_id wajib bilangan bulat positif.', [
      { field: 'campaign_id', code: 'required', message: 'campaign_id wajib diisi.' },
    ])
  }
  return id
}

export function createAffiliateV2TruthSheet(
  userId: number,
  input: AffiliateV2TruthSheetInput,
  database: Database.Database = db,
): AffiliateV2TruthSheet {
  ensureAffiliateV2Schema(database)
  const campaignId = assertCampaignId(input.campaign_id)
  if (latestRow(database, userId, campaignId)) {
    throw new AffiliateV2TruthSheetError(409, 'TRUTH_SHEET_EXISTS', 'Truth sheet campaign ini sudah ada.')
  }
  const normalized = normalizeInput(input, 'user')
  assertValid(validateAffiliateV2TruthSheet(toValidationInput(normalized)))
  return insertSheet(database, userId, campaignId, 1, normalized)
}

/** Impor produk lama sebagai draf belum terkonfirmasi; tabel lama hanya dibaca. */
export function importAffiliateV2TruthSheet(
  userId: number,
  campaignIdInput: unknown,
  importProductId: unknown,
  platformInput?: string,
  database: Database.Database = db,
): AffiliateV2TruthSheet {
  ensureAffiliateV2Schema(database)
  const campaignId = assertCampaignId(campaignIdInput)
  if (latestRow(database, userId, campaignId)) {
    throw new AffiliateV2TruthSheetError(409, 'TRUTH_SHEET_EXISTS', 'Truth sheet campaign ini sudah ada.')
  }
  const produk = database
    .prepare('SELECT * FROM affiliate_auto_product WHERE id = ? AND user_id = ?')
    .get(Number(importProductId), userId) as Record<string, string> | undefined
  if (!produk) {
    throw new AffiliateV2TruthSheetError(404, 'IMPORT_PRODUCT_NOT_FOUND', 'Produk lama tidak ditemukan.')
  }
  let photoUrls: string[] = []
  try {
    const parsed = JSON.parse(produk.image_urls || '[]')
    if (Array.isArray(parsed)) photoUrls = parsed.map((u) => String(u)).filter(Boolean)
  } catch {
    photoUrls = []
  }
  if (!photoUrls.length && produk.image_url) photoUrls = [produk.image_url]
  const campaignUrl = produk.affiliate_url || produk.url || ''
  const platform =
    platformInput ||
    (produk.marketplace === 'tiktok' || produk.marketplace === 'shopee' ? produk.marketplace : '') ||
    detectAffiliateV2Platform(campaignUrl) ||
    ''
  const normalized = normalizeInput(
    {
      product_name: produk.name || '',
      platform,
      campaign_url: campaignUrl,
      // Deskripsi lama masuk sebagai usulan fitur terlihat berstatus impor,
      // bukan klaim user: sertifikasi di dalamnya tidak menjadi fakta.
      visible_features: produk.description ? [produk.description] : [],
      price_text: produk.price || '',
      photo_urls: photoUrls.slice(0, 3),
    },
    'imported',
  )
  // Kategori lama teks bebas tidak dipercaya sebagai enum; deteksi dari nama
  // dan kategori lama, tetap usulan yang wajib dikoreksi/dikonfirmasi.
  normalized.category = detectAffiliateV2Category(`${produk.name || ''} ${produk.category || ''}`)
  normalized.category_source = 'detected'
  normalized.field_sources.category = 'imported'
  assertValid(validateAffiliateV2TruthSheet(toValidationInput(normalized)))
  return insertSheet(database, userId, campaignId, 1, normalized)
}

export function getAffiliateV2TruthSheet(
  userId: number,
  campaignIdInput: unknown,
  database: Database.Database = db,
): AffiliateV2TruthSheet {
  ensureAffiliateV2Schema(database)
  const campaignId = assertCampaignId(campaignIdInput)
  const row = latestRow(database, userId, campaignId)
  if (!row) throw new AffiliateV2TruthSheetError(404, 'TRUTH_SHEET_NOT_FOUND', 'Truth sheet tidak ditemukan.')
  return rowToSheet(row)
}

/** Versi tertentu tetap terbaca, misalnya versi terkunci batch yang berjalan. */
export function getAffiliateV2TruthSheetVersion(
  userId: number,
  campaignIdInput: unknown,
  version: number,
  database: Database.Database = db,
): AffiliateV2TruthSheet {
  ensureAffiliateV2Schema(database)
  const campaignId = assertCampaignId(campaignIdInput)
  const row = database
    .prepare('SELECT * FROM affiliate_v2_product_truth WHERE user_id = ? AND campaign_id = ? AND version = ?')
    .get(userId, campaignId, version) as TruthRow | undefined
  if (!row) throw new AffiliateV2TruthSheetError(404, 'TRUTH_SHEET_NOT_FOUND', 'Truth sheet tidak ditemukan.')
  return rowToSheet(row)
}

export function updateAffiliateV2TruthSheet(
  userId: number,
  campaignIdInput: unknown,
  input: AffiliateV2TruthSheetInput & { status?: string },
  database: Database.Database = db,
): AffiliateV2TruthSheet {
  ensureAffiliateV2Schema(database)
  if (input.status !== undefined) {
    throw new AffiliateV2TruthSheetError(400, 'STATUS_NOT_EDITABLE', 'Status tidak bisa diubah langsung dari klien.', [
      { field: 'status', code: 'not_editable', message: 'Status berubah lewat konfirmasi, bukan suntingan.' },
    ])
  }
  const existing = getAffiliateV2TruthSheet(userId, campaignIdInput, database)
  const normalized = normalizeInput(input, 'user', existing)
  assertValid(validateAffiliateV2TruthSheet(toValidationInput(normalized)))
  if (existing.status === 'draft') {
    database
      .prepare(
        `UPDATE affiliate_v2_product_truth SET
           product_name = ?, short_name = ?, category = ?, category_source = ?,
           platform = ?, campaign_url = ?, variants_json = ?, selected_variant = ?,
           visible_features_json = ?, user_claims_json = ?, forbidden_claims_json = ?,
           price_text = ?, promo_text = ?, target_audience = ?, pain_points_json = ?,
           user_used_product = ?, photo_rights_confirmed = ?, photo_urls_json = ?,
           field_sources_json = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ?`,
      )
      .run(
        normalized.product_name,
        normalized.short_name,
        normalized.category,
        normalized.category_source,
        normalized.platform,
        normalized.campaign_url,
        JSON.stringify(normalized.variants),
        normalized.selected_variant,
        JSON.stringify(normalized.visible_features),
        JSON.stringify(normalized.user_claims),
        JSON.stringify(normalized.forbidden_claims),
        normalized.price_text,
        normalized.promo_text,
        normalized.target_audience,
        JSON.stringify(normalized.pain_points),
        normalized.user_used_product ? 1 : 0,
        normalized.photo_rights_confirmed ? 1 : 0,
        JSON.stringify(normalized.photo_urls),
        JSON.stringify(normalized.field_sources),
        existing.id,
        userId,
      )
    return getAffiliateV2TruthSheet(userId, existing.campaign_id, database)
  }
  // Lembar terkonfirmasi/terkunci yang diubah menjadi versi baru berstatus
  // draf; versi lama tetap utuh untuk batch yang sudah berjalan.
  return insertSheet(database, userId, existing.campaign_id, existing.version + 1, normalized)
}

export interface AffiliateV2ConfirmStatements {
  photo_rights_confirmed?: boolean
  price_promo_confirmed?: boolean
  user_used_product?: boolean
}

export function confirmAffiliateV2TruthSheet(
  userId: number,
  campaignIdInput: unknown,
  statements: AffiliateV2ConfirmStatements,
  database: Database.Database = db,
): AffiliateV2TruthSheet {
  ensureAffiliateV2Schema(database)
  const existing = getAffiliateV2TruthSheet(userId, campaignIdInput, database)
  if (existing.status !== 'draft') {
    throw new AffiliateV2TruthSheetError(409, 'TRUTH_SHEET_NOT_DRAFT', 'Truth sheet sudah terkonfirmasi.')
  }
  const kandidat: AffiliateV2TruthSheetInput = {
    product_name: existing.product_name,
    short_name: existing.short_name,
    category: existing.category,
    platform: existing.platform,
    campaign_url: existing.campaign_url,
    variants: existing.variants,
    selected_variant: existing.selected_variant,
    photo_urls: existing.photo_urls,
    photo_rights_confirmed: statements.photo_rights_confirmed ?? existing.photo_rights_confirmed,
  }
  const errors = validateAffiliateV2TruthSheet(kandidat, { forConfirm: true })
  if ((existing.price_text || existing.promo_text) && statements.price_promo_confirmed !== true) {
    errors.push({
      field: 'price_promo_confirmed',
      code: 'required',
      message: 'Harga/promo ini benar dan masih berlaku wajib dicentang.',
    })
  }
  assertValid(errors)
  const adaHarga = Boolean(existing.price_text || existing.promo_text)
  database
    .prepare(
      `UPDATE affiliate_v2_product_truth SET
         status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP,
         consent_version = ?, photo_rights_confirmed = 1,
         user_used_product = ?,
         price_confirmed_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE price_confirmed_at END,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      AFFILIATE_V2_CONSENT_VERSION,
      (statements.user_used_product ?? existing.user_used_product) ? 1 : 0,
      adaHarga ? 1 : 0,
      existing.id,
      userId,
    )
  return getAffiliateV2TruthSheet(userId, existing.campaign_id, database)
}

/** Konfirmasi ulang harga/promo kedaluwarsa tanpa membuka fakta lain. */
export function confirmAffiliateV2Price(
  userId: number,
  campaignIdInput: unknown,
  input: { price_text?: string; promo_text?: string; price_promo_confirmed?: boolean },
  database: Database.Database = db,
): AffiliateV2TruthSheet {
  ensureAffiliateV2Schema(database)
  const existing = getAffiliateV2TruthSheet(userId, campaignIdInput, database)
  if (existing.status === 'draft') {
    throw new AffiliateV2TruthSheetError(409, 'TRUTH_SHEET_NOT_CONFIRMED', 'Konfirmasi ringkasan dulu sebelum harga.')
  }
  if (input.price_promo_confirmed !== true) {
    throw new AffiliateV2TruthSheetError(400, 'PRICE_CONFIRMATION_REQUIRED', 'Pernyataan harga/promo wajib dicentang.', [
      { field: 'price_promo_confirmed', code: 'required', message: 'Harga/promo ini benar dan masih berlaku wajib dicentang.' },
    ])
  }
  database
    .prepare(
      `UPDATE affiliate_v2_product_truth SET
         price_text = ?, promo_text = ?, price_confirmed_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      sanitizeAffiliateV2Text(input.price_text ?? existing.price_text),
      sanitizeAffiliateV2Text(input.promo_text ?? existing.promo_text),
      existing.id,
      userId,
    )
  return getAffiliateV2TruthSheet(userId, existing.campaign_id, database)
}

/** Kunci lembar saat batch pertama disubmit (dipakai Paket 7 nanti). */
export function lockAffiliateV2TruthSheet(
  userId: number,
  campaignIdInput: unknown,
  database: Database.Database = db,
): AffiliateV2TruthSheet {
  ensureAffiliateV2Schema(database)
  const existing = getAffiliateV2TruthSheet(userId, campaignIdInput, database)
  if (existing.status === 'draft') {
    throw new AffiliateV2TruthSheetError(409, 'TRUTH_SHEET_NOT_CONFIRMED', 'Truth sheet belum terkonfirmasi.')
  }
  if (existing.status === 'locked') return existing
  database
    .prepare(
      `UPDATE affiliate_v2_product_truth SET status = 'locked',
         locked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    )
    .run(existing.id, userId)
  return getAffiliateV2TruthSheet(userId, existing.campaign_id, database)
}
