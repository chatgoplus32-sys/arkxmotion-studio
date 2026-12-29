// ─── Klien UI Affiliate Automation V2 (Fase 1 Paket 8, Fase 2 Paket 1) ──
// Satu tempat untuk klien API V2 yang BENAR-BENAR ada (status, Product
// Truth Sheet, dan endpoint campaign/batch Fase 2 Paket 1), pemetaan status
// job ke label jujur untuk user, gerbang langkah UI, dan aturan tampil
// gaya/harga. Generate belum dibuka dan harga per video belum ditetapkan
// (formula harga terkunci di blueprint, angka margin belum diputuskan
// user): modul ini tidak memanggil generate dan tidak menampilkan angka
// karangan. UI bukan gerbang keamanan; server menegakkan seluruh aturan.
import { AFFILIATE_V2_STYLE_FLAGS } from './featureFlags'
import type { AffiliateV2Style } from '../../shared/affiliateV2Styles.js'
import {
  AFFILIATE_V2_STYLE_CARD_LIST,
  affiliateV2BackgroundsFor,
  affiliateV2ModeNeedsFacePhoto,
  affiliateV2StyleOffered,
  type AffiliateV2StyleCard,
  type AffiliateV2VisibleMode,
} from '../../shared/affiliateV2StyleCards.js'
import {
  detectAffiliateV2Category,
  detectAffiliateV2Platform,
  isAffiliateV2PriceConfirmationFresh,
  validateAffiliateV2TruthSheet,
  type AffiliateV2Category,
  type AffiliateV2FieldSource,
  type AffiliateV2Platform,
  type AffiliateV2TruthSheet,
  type AffiliateV2TruthSheetInput,
  type AffiliateV2ValidationError,
} from '../../shared/affiliateV2TruthSheet.js'
import {
  planAffiliateV2Angles,
  type AffiliateV2AngleCard,
} from '../../shared/affiliateV2AnglePlanner.js'
import { generateAffiliateV2Script } from '../../shared/affiliateV2ScriptEngine.js'
import {
  validateAffiliateV2Script,
  type AffiliateV2ValidatorFailure,
  type AffiliateV2ValidatorTruthSheet,
} from '../../shared/affiliateV2Validator.js'
import {
  AFFILIATE_V2_JOB_STATUSES,
  AFFILIATE_V2_JOB_STATUS_LABELS,
  affiliateV2JobStatusLabel,
  type AffiliateV2JobStatus,
} from '../../shared/affiliateV2JobStatus.js'

export type {
  AffiliateV2Category,
  AffiliateV2Platform,
  AffiliateV2Style,
  AffiliateV2TruthSheet,
  AffiliateV2TruthSheetInput,
  AffiliateV2ValidationError,
  AffiliateV2VisibleMode,
}
export { detectAffiliateV2Category, detectAffiliateV2Platform }

/** Rute halaman V2; hanya terdaftar tampil di balik AFFILIATE_V2_ENABLED. */
export const AFFILIATE_V2_ROUTE = '/generate/affiliate-v2'

/**
 * Generate V2 belum dibuka: endpoint campaign/batch sudah ada (Fase 2
 * Paket 1) tetapi worker eksekusi belum. UI menampilkan keadaan ini apa
 * adanya dan tidak menyediakan tombol yang berpura-pura bekerja.
 */
export const AFFILIATE_V2_GENERATE_OPEN = false

/**
 * Harga per video V2 belum ditetapkan. Blueprint mengunci formula biaya
 * terkirim, tetapi margin target dan perlakuan Unlimited/Premium Credit
 * belum diputuskan user, jadi UI tidak menampilkan angka karangan.
 */
export const AFFILIATE_V2_PRICE_PER_VIDEO: number | null = null

export const AFFILIATE_V2_BATCH_SIZES = [5, 10, 15] as const
export type AffiliateV2BatchSize = (typeof AFFILIATE_V2_BATCH_SIZES)[number]

export function labelHargaV2(jumlahVideo: number): string {
  if (AFFILIATE_V2_PRICE_PER_VIDEO === null) return 'Harga belum ditetapkan'
  const total = AFFILIATE_V2_PRICE_PER_VIDEO * jumlahVideo
  return `Rp${total.toLocaleString('id-ID')}`
}

export function labelHargaPerVideoV2(): string {
  if (AFFILIATE_V2_PRICE_PER_VIDEO === null) return 'Harga per video belum ditetapkan'
  return `Rp${AFFILIATE_V2_PRICE_PER_VIDEO.toLocaleString('id-ID')} per video`
}

// ─── Label ramah pemula ────────────────────────────────────────────────────
export const LABEL_KATEGORI_V2: Record<AffiliateV2Category, string> = {
  fashion: 'Fashion',
  skincare_beauty: 'Skincare & kecantikan',
  makanan_minuman: 'Makanan & minuman',
  home_living: 'Perlengkapan rumah',
  gadget_elektronik: 'Gadget & elektronik',
  ibu_bayi: 'Ibu & bayi',
  kesehatan: 'Kesehatan',
  lainnya: 'Lainnya',
}

export const LABEL_PLATFORM_V2: Record<AffiliateV2Platform, string> = {
  tiktok: 'TikTok (keranjang kuning)',
  shopee: 'Shopee (keranjang oranye)',
}

export interface KartuModeV2 {
  mode: AffiliateV2VisibleMode
  label: string
  description: string
  /** Ilustrasi sederhana berupa ikon, bukan menyerupai orang asli. */
  icon: 'user' | 'hand' | 'package'
}

/** Tiga mode terlihat MVP; dipilih lebih dulu sebelum gaya (desain Paket 8). */
export const KARTU_MODE_V2: KartuModeV2[] = [
  {
    mode: 'face_product',
    label: 'Wajah + produk',
    description: 'Presenter bicara ke kamera sambil memegang produk di samping wajah.',
    icon: 'user',
  },
  {
    mode: 'pov_hands',
    label: 'POV tangan',
    description: 'Hanya tangan yang terlihat memakai produk, tanpa wajah.',
    icon: 'hand',
  },
  {
    mode: 'product_only',
    label: 'Produk saja',
    description: 'Hanya produk yang tampil dari dekat, tanpa tangan dan tanpa orang.',
    icon: 'package',
  },
]

/** Foto wajah hanya diminta untuk mode berwajah, dan sifatnya opsional. */
export function modeMintaFotoWajahV2(mode: AffiliateV2VisibleMode): boolean {
  return affiliateV2ModeNeedsFacePhoto(mode)
}

/**
 * Gaya yang boleh tampil untuk kategori + mode terpilih: flag rilis gaya
 * harus menyala dan bank background tersaring harus cukup (aturan Paket 3).
 * Selama semua flag per gaya mati, hasilnya kosong dan UI mengatakannya.
 */
export function gayaDitawarkanV2(
  category: AffiliateV2Category,
  mode: AffiliateV2VisibleMode,
  styleFlags: Record<AffiliateV2Style, boolean> = AFFILIATE_V2_STYLE_FLAGS,
): AffiliateV2StyleCard[] {
  return AFFILIATE_V2_STYLE_CARD_LIST.filter(
    (card) => styleFlags[card.key] && affiliateV2StyleOffered(card.key, category, mode),
  ).sort((a, b) => a.release_order - b.release_order)
}

/** Contoh hook pertama kartu gaya untuk ditampilkan di kartu UI. */
export function contohHookV2(card: AffiliateV2StyleCard): string {
  for (const hookType of card.hook_types) {
    const contoh = card.hook_examples[hookType]?.[0]
    if (contoh) return contoh
  }
  return ''
}

// ─── Status job Paket 7 → label jujur ──────────────────────────────────────
// Status dan labelnya satu sumber dengan server di shared/affiliateV2JobStatus.
export { AFFILIATE_V2_JOB_STATUSES }
export type { AffiliateV2JobStatus }
export const LABEL_STATUS_JOB_V2 = AFFILIATE_V2_JOB_STATUS_LABELS

export function labelStatusJobV2(status: string): string {
  return affiliateV2JobStatusLabel(status)
}

/**
 * Ringkasan hasil batch apa adanya, termasuk kegagalan sebagian.
 * Contoh: "9 dari 10 selesai, 1 gagal dan saldo kembali".
 */
export function ringkasanHasilV2(statuses: string[]): string {
  if (statuses.length === 0) return 'Belum ada video di batch ini.'
  const selesai = statuses.filter((s) => s === 'delivered').length
  const gagal = statuses.filter((s) => s === 'refunded' || s === 'failed_terminal').length
  const batal = statuses.filter((s) => s === 'cancelled').length
  const berjalan = statuses.length - selesai - gagal - batal
  const bagian = [`${selesai} dari ${statuses.length} selesai`]
  if (gagal > 0) bagian.push(`${gagal} gagal dan saldo kembali`)
  if (batal > 0) bagian.push(`${batal} dibatalkan`)
  if (berjalan > 0) bagian.push(`${berjalan} masih berjalan`)
  return bagian.join(', ')
}

// ─── Gerbang langkah ───────────────────────────────────────────────────────
export interface KeadaanLangkahV2 {
  /** Ringkasan truth sheet sudah dikonfirmasi user. */
  ringkasanDikonfirmasi: boolean
  /** Gaya dan jumlah video sudah dipilih di langkah 2. */
  gayaDipilih: boolean
  jumlahDipilih: boolean
}

export function langkahTerbukaV2(keadaan: KeadaanLangkahV2): { langkah2: boolean; langkah3: boolean } {
  const langkah2 = keadaan.ringkasanDikonfirmasi
  return {
    langkah2,
    langkah3: langkah2 && keadaan.gayaDipilih && keadaan.jumlahDipilih,
  }
}

// ─── Ringkasan truth sheet satu layar ──────────────────────────────────────
export interface BarisRingkasanV2 {
  label: string
  nilai: string
  /** true bila nilai usulan sistem yang belum dikonfirmasi user. */
  usulanSistem: boolean
}

const LABEL_SUMBER_V2: Record<AffiliateV2FieldSource, string> = {
  user: 'dari kamu',
  detected: 'usulan sistem',
  extracted: 'usulan sistem',
  imported: 'impor produk lama, belum terkonfirmasi',
}

export function labelSumberV2(source: AffiliateV2FieldSource | undefined): string {
  return source ? LABEL_SUMBER_V2[source] : 'dari kamu'
}

/**
 * Baris fakta yang boleh diklaim naskah/caption, untuk ringkasan satu layar
 * sebelum user mengonfirmasi. Usulan sistem ditandai jelas.
 */
export function barisRingkasanTruthSheetV2(
  input: AffiliateV2TruthSheetInput,
  fieldSources: Record<string, AffiliateV2FieldSource> = {},
): BarisRingkasanV2[] {
  const usulan = (field: string) => {
    const source = fieldSources[field]
    return source !== undefined && source !== 'user'
  }
  const baris: BarisRingkasanV2[] = []
  const tambah = (field: string, label: string, nilai: string | undefined) => {
    const bersih = (nilai ?? '').trim()
    if (bersih) baris.push({ label, nilai: bersih, usulanSistem: usulan(field) })
  }
  tambah('product_name', 'Nama produk', input.product_name)
  tambah('short_name', 'Sebutan pendek', input.short_name)
  if (input.category) {
    baris.push({
      label: 'Kategori',
      nilai: LABEL_KATEGORI_V2[input.category as AffiliateV2Category] ?? input.category,
      usulanSistem: usulan('category'),
    })
  }
  if (input.platform) {
    baris.push({
      label: 'Platform',
      nilai: LABEL_PLATFORM_V2[input.platform as AffiliateV2Platform] ?? input.platform,
      usulanSistem: usulan('platform'),
    })
  }
  tambah('campaign_url', 'Link campaign', input.campaign_url)
  tambah('selected_variant', 'Varian yang tampil', input.selected_variant)
  for (const fitur of input.visible_features ?? []) tambah('visible_features', 'Keunggulan terlihat', fitur)
  for (const klaim of input.user_claims ?? []) tambah('user_claims', 'Klaim dari kamu', klaim)
  tambah('price_text', 'Harga', input.price_text)
  tambah('promo_text', 'Promo', input.promo_text)
  tambah('target_audience', 'Target pembeli', input.target_audience)
  return baris
}

/** Validasi formulir langkah 1 memakai validator murni Paket 2 yang sama. */
export function validasiProdukV2(
  input: AffiliateV2TruthSheetInput,
  untukKonfirmasi: boolean,
): AffiliateV2ValidationError[] {
  return validateAffiliateV2TruthSheet(input, { forConfirm: untukKonfirmasi })
}

/** Harga/promo perlu konfirmasi ulang bila sudah kedaluwarsa (Paket 2). */
export function hargaPerluKonfirmasiUlangV2(
  sheet: Pick<AffiliateV2TruthSheet, 'price_text' | 'promo_text' | 'price_confirmed_at'>,
  now: Date = new Date(),
): boolean {
  if (!sheet.price_text && !sheet.promo_text) return false
  return !isAffiliateV2PriceConfirmationFresh(sheet.price_confirmed_at, now)
}

// ─── Pratinjau rencana angle + naskah (logika murni Paket 5–6) ─────────────
export interface PratinjauRencanaV2 {
  ok: boolean
  /** Ringkasan satu baris tanpa istilah teknis. */
  ringkasan: string
  cards: AffiliateV2AngleCard[]
  /** Alasan penolakan yang bisa ditindaklanjuti, bila rencana ditolak. */
  alasan?: string
}

/**
 * Pratinjau rencana angle memakai perencana deterministik Paket 5 yang sama
 * dengan server. Ini pratinjau: rencana final dibuat server saat submit di
 * fase eksekusi dengan seed batch tersimpan, dan penolakan di sini berarti
 * saldo tidak terpakai karena belum ada charge apa pun.
 */
export function pratinjauRencanaV2(input: {
  style: AffiliateV2Style
  category: AffiliateV2Category
  platform: AffiliateV2Platform
  mode: AffiliateV2VisibleMode
  batchSize: number
  painPoints?: string[]
}): PratinjauRencanaV2 {
  const hasil = planAffiliateV2Angles({
    style: input.style,
    category: input.category,
    platform: input.platform,
    mode: input.mode,
    batch_size: input.batchSize,
    seed: `pratinjau-${input.style}-${input.category}-${input.batchSize}`,
    truth_status: 'confirmed',
    pain_points: input.painPoints,
  })
  if (!hasil.ok) {
    const penolakan = hasil as { message: string; suggestion: string }
    return {
      ok: false,
      ringkasan: 'Rencana belum bisa dibuat untuk pilihan ini.',
      cards: [],
      alasan: `${penolakan.message} ${penolakan.suggestion} Saldo kamu tidak terpakai.`,
    }
  }
  const latar = new Set(hasil.cards.map((c) => c.background)).size
  const jenisHook = new Set(hasil.cards.map((c) => c.hook_type)).size
  return {
    ok: true,
    ringkasan: `${hasil.cards.length} angle unik, ${latar} latar berbeda, ${jenisHook} jenis hook pembuka.`,
    cards: hasil.cards,
  }
}

export interface PratinjauNaskahV2 {
  dialog: string
  caption: string
  hashtags: string[]
}

/** Naskah pratinjau per kartu angle dari mesin naskah Paket 6 yang sama. */
export function pratinjauNaskahV2(input: {
  truthSheet: AffiliateV2ValidatorTruthSheet
  style: AffiliateV2Style
  mode: AffiliateV2VisibleMode
  cards: AffiliateV2AngleCard[]
}): PratinjauNaskahV2[] {
  const polaTerpakai: { hook_type: AffiliateV2AngleCard['hook_type']; hook: number; body: number; closing: number }[] = []
  return input.cards.map((card, index) => {
    const hasil = generateAffiliateV2Script({
      truth_sheet: input.truthSheet,
      style: input.style,
      mode: input.mode,
      angle_card: card,
      advantage_offset: index,
      avoid_patterns: polaTerpakai,
    })
    if (!hasil.ok) return { dialog: '', caption: '', hashtags: [] }
    polaTerpakai.push({ hook_type: card.hook_type, ...hasil.script.pattern_indices })
    return {
      dialog: hasil.script.dialog,
      caption: hasil.script.caption,
      hashtags: hasil.script.hashtags,
    }
  })
}

/**
 * Suntingan naskah user melewati gerbang validator Paket 6 yang sama;
 * CTA tidak bisa menjadi kalimat bebas. Gagal berarti tidak bisa disubmit.
 */
export function validasiSuntinganNaskahV2(
  dialog: string,
  truthSheet: AffiliateV2ValidatorTruthSheet,
): { bisaSubmit: boolean; kegagalan: AffiliateV2ValidatorFailure[] } {
  const laporan = validateAffiliateV2Script({ dialog }, { truth_sheet: truthSheet })
  return { bisaSubmit: laporan.ok, kegagalan: laporan.failures }
}

// ─── Klien API: hanya endpoint yang sudah ada ──────────────────────────────
export class AffiliateV2ApiError extends Error {
  status: number
  code: string
  fields: AffiliateV2ValidationError[]

  constructor(status: number, code: string, message: string, fields: AffiliateV2ValidationError[] = []) {
    super(message)
    this.name = 'AffiliateV2ApiError'
    this.status = status
    this.code = code
    this.fields = fields
  }
}

async function panggilV2<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/affiliate-v2${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || data.ok === false) {
    throw new AffiliateV2ApiError(
      res.status,
      typeof data.code === 'string' ? data.code : 'AFFILIATE_V2_ERROR',
      typeof data.error === 'string' ? data.error : 'Permintaan ke server gagal.',
      Array.isArray(data.fields) ? (data.fields as AffiliateV2ValidationError[]) : [],
    )
  }
  return data as T
}

export interface StatusAffiliateV2 {
  ok: true
  enabled: true
  styles: Record<AffiliateV2Style, boolean>
}

export function ambilStatusV2(token: string): Promise<StatusAffiliateV2> {
  return panggilV2(token, '/status')
}

type ResponsTruthSheet = { ok: true; truth_sheet: AffiliateV2TruthSheet }

export async function buatTruthSheetV2(
  token: string,
  input: AffiliateV2TruthSheetInput,
): Promise<AffiliateV2TruthSheet> {
  return (await panggilV2<ResponsTruthSheet>(token, '/truth-sheet', {
    method: 'POST',
    body: JSON.stringify(input),
  })).truth_sheet
}

/** Impor produk lama masuk sebagai draf belum terkonfirmasi (Paket 2). */
export async function imporTruthSheetV2(
  token: string,
  campaignId: number,
  importProductId: number,
  platform: AffiliateV2Platform,
): Promise<AffiliateV2TruthSheet> {
  return (await panggilV2<ResponsTruthSheet>(token, '/truth-sheet', {
    method: 'POST',
    body: JSON.stringify({ campaign_id: campaignId, import_product_id: importProductId, platform }),
  })).truth_sheet
}

export async function ambilTruthSheetV2(token: string, campaignId: number): Promise<AffiliateV2TruthSheet> {
  return (await panggilV2<ResponsTruthSheet>(token, `/truth-sheet/${campaignId}`)).truth_sheet
}

export async function ubahTruthSheetV2(
  token: string,
  campaignId: number,
  input: AffiliateV2TruthSheetInput,
): Promise<AffiliateV2TruthSheet> {
  return (await panggilV2<ResponsTruthSheet>(token, `/truth-sheet/${campaignId}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })).truth_sheet
}

export interface PernyataanKonfirmasiV2 {
  photo_rights_confirmed?: boolean
  price_promo_confirmed?: boolean
  user_used_product?: boolean
}

export async function konfirmasiTruthSheetV2(
  token: string,
  campaignId: number,
  pernyataan: PernyataanKonfirmasiV2,
): Promise<AffiliateV2TruthSheet> {
  return (await panggilV2<ResponsTruthSheet>(token, `/truth-sheet/${campaignId}/confirm`, {
    method: 'POST',
    body: JSON.stringify(pernyataan),
  })).truth_sheet
}

export async function konfirmasiHargaV2(
  token: string,
  campaignId: number,
  pernyataan: { price_promo_confirmed: boolean },
): Promise<AffiliateV2TruthSheet> {
  return (await panggilV2<ResponsTruthSheet>(token, `/truth-sheet/${campaignId}/confirm-price`, {
    method: 'POST',
    body: JSON.stringify(pernyataan),
  })).truth_sheet
}

/** Jumlah latar tersaring untuk kombinasi gaya/kategori/mode (aturan Paket 3). */
export function jumlahLatarV2(
  style: AffiliateV2Style,
  category: AffiliateV2Category,
  mode: AffiliateV2VisibleMode,
): number {
  return affiliateV2BackgroundsFor(style, category, mode).length
}

// ─── Klien campaign dan batch (Fase 2 Paket 1, tanpa generate) ────────────
export interface CampaignV2 {
  id: number
  user_id: number
  name: string
  platform: AffiliateV2Platform
  style_key: AffiliateV2Style
  visible_mode: AffiliateV2VisibleMode
  character_source: 'ai_default' | 'face_photo'
  character_image_url: string
  status: 'draft' | 'active' | 'archived'
  created_at: string
  updated_at: string
}

export interface IsianCampaignV2 {
  name?: string
  platform: AffiliateV2Platform
  style_key: AffiliateV2Style
  visible_mode: AffiliateV2VisibleMode
  character_source?: 'ai_default' | 'face_photo'
  character_image_url?: string
}

export interface JobBatchV2 {
  id: number
  batch_id: number
  video_index: number
  status: AffiliateV2JobStatus
  status_label: string
  dialog: string
  hook: string
  cta: string
  caption: string
  hashtags: string[]
  attempt_count: number
  result_url: string
  error_code: string
  error_message: string
}

export interface DetailBatchV2 {
  batch: {
    id: number
    campaign_id: number
    size: number
    status: string
    is_pilot: boolean
    parent_batch_id: number | null
    delivered_count: number
    failed_count: number
    completed_count: number
    versions: Record<string, unknown>
    created_at: string
  }
  jobs: JobBatchV2[]
  created: boolean
  /** Snapshot harga batch; belum ditetapkan berarti tanpa charge. */
  price: {
    version: number | null
    price_per_video: number | null
    currency: 'IDR'
    status: 'belum_ditetapkan' | 'ditetapkan'
    charged: boolean
  }
  billing: {
    totals: { charged: number; refunded: number; net: number; pending_refund_count: number }
    balanced: boolean
  }
  generate_open: false
}

type ResponsCampaign = { ok: true; campaign: CampaignV2 }

export async function buatCampaignV2(token: string, isian: IsianCampaignV2): Promise<CampaignV2> {
  return (await panggilV2<ResponsCampaign>(token, '/campaign', {
    method: 'POST',
    body: JSON.stringify(isian),
  })).campaign
}

export async function daftarCampaignV2(token: string): Promise<CampaignV2[]> {
  return (await panggilV2<{ ok: true; campaigns: CampaignV2[] }>(token, '/campaign')).campaigns
}

export async function ambilCampaignV2(token: string, campaignId: number): Promise<CampaignV2> {
  return (await panggilV2<ResponsCampaign>(token, `/campaign/${campaignId}`)).campaign
}

/** Simpan pilihan gaya, mode, dan karakter langkah 2 ke campaign nyata. */
export async function ubahCampaignV2(
  token: string,
  campaignId: number,
  isian: Partial<IsianCampaignV2>,
): Promise<CampaignV2> {
  return (await panggilV2<ResponsCampaign>(token, `/campaign/${campaignId}`, {
    method: 'PATCH',
    body: JSON.stringify(isian),
  })).campaign
}

export interface IsianSubmitBatchV2 {
  size: number
  submit_idempotency_key: string
  seed?: string
  is_pilot?: boolean
  parent_batch_id?: number
  edited_dialogs?: string[]
}

/**
 * Submit batch merencanakan dan memvalidasi naskah di server. Generate
 * belum dibuka dan saldo tidak dipotong; job berhenti tervalidasi.
 */
export async function submitBatchV2(
  token: string,
  campaignId: number,
  isian: IsianSubmitBatchV2,
): Promise<DetailBatchV2> {
  return panggilV2(token, `/campaign/${campaignId}/batch`, {
    method: 'POST',
    body: JSON.stringify(isian),
  })
}

export async function ambilBatchV2(token: string, batchId: number): Promise<DetailBatchV2> {
  return panggilV2(token, `/batch/${batchId}`)
}

export async function batalkanBatchV2(token: string, batchId: number): Promise<DetailBatchV2> {
  return panggilV2(token, `/batch/${batchId}/cancel`, { method: 'POST', body: '{}' })
}

export async function batalkanJobV2(token: string, jobId: number): Promise<JobBatchV2> {
  return (await panggilV2<{ ok: true; job: JobBatchV2 }>(token, `/job/${jobId}/cancel`, {
    method: 'POST',
    body: '{}',
  })).job
}
