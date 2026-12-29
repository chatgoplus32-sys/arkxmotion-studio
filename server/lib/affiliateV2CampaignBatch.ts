// ─── Endpoint campaign dan batch Affiliate Automation V2 (Fase 2 Paket 1) ─
// Submit batch menjalankan perencana angle, mesin naskah, dan validator
// Fase 1 di server, lalu menyimpan batch + job berstatus script_validated
// dengan snapshot versi dan kunci idempotensi submit. Paket ini TANPA
// generate, tanpa charge saldo, dan tanpa worker: job berhenti tervalidasi
// dan penolakan perencana/validator terjadi sebelum saldo disentuh dengan
// alasan terstruktur. Harga belum ditetapkan ditampilkan jujur; tidak ada
// angka karangan dan tidak ada potongan saldo. Semua kueri berlingkup
// user_id; campaign/batch/job user lain menjawab 404. Layanan hanya
// terjangkau di belakang gerbang flag Paket 1 Fase 1.
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import db from '../db.js'
import { AFFILIATE_V2_STYLE_FLAGS } from './featureFlags.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'
import {
  AffiliateV2JobsError,
  createAffiliateV2Batch,
  createAffiliateV2Campaign,
  getAffiliateV2AngleHistory,
  getAffiliateV2Batch,
  getAffiliateV2Campaign,
  getAffiliateV2Job,
  listAffiliateV2Jobs,
  transitionAffiliateV2Job,
  type AffiliateV2Batch,
  type AffiliateV2Campaign,
  type AffiliateV2Job,
} from './affiliateV2Jobs.js'
import {
  AffiliateV2TruthSheetError,
  getAffiliateV2TruthSheet,
  lockAffiliateV2TruthSheet,
} from './affiliateV2TruthSheet.js'
import { planAffiliateV2AnglesOnServer } from './affiliateV2AnglePlanner.js'
import {
  generateAffiliateV2ScriptBatch,
  validateAffiliateV2EditedScript,
} from './affiliateV2ScriptService.js'
import { AFFILIATE_V2_STYLES, type AffiliateV2Style } from '../../shared/affiliateV2Styles.js'
import {
  AFFILIATE_V2_VISIBLE_MODES,
  affiliateV2ModeNeedsFacePhoto,
  affiliateV2StyleCard,
  affiliateV2StyleOffered,
  type AffiliateV2VisibleMode,
} from '../../shared/affiliateV2StyleCards.js'
import {
  AFFILIATE_V2_PLATFORMS,
  sanitizeAffiliateV2Text,
  type AffiliateV2Platform,
  type AffiliateV2ValidationError,
} from '../../shared/affiliateV2TruthSheet.js'
import { AFFILIATE_V2_CLAIM_RULES_VERSION } from '../../shared/affiliateV2ClaimRules.js'
import { affiliateV2JobStatusLabel } from '../../shared/affiliateV2JobStatus.js'
import type { AffiliateV2ValidatorFailure } from '../../shared/affiliateV2Validator.js'
import {
  AFFILIATE_V2_PRICE_SNAPSHOT_BELUM_DITETAPKAN,
  AffiliateV2BillingError,
  chargeAffiliateV2Batch,
  isAffiliateV2Admin,
  parseAffiliateV2PriceSnapshot,
  refundAffiliateV2Job,
  rekonsiliasiAffiliateV2Batch,
  type AffiliateV2BillingReconciliation,
  type AffiliateV2PriceSnapshot,
  type AffiliateV2WalletAdapter,
} from './affiliateV2Billing.js'

export class AffiliateV2CampaignBatchError extends Error {
  status: number
  code: string
  suggestion: string
  fields: AffiliateV2ValidationError[]
  failures: { index: number; failures: AffiliateV2ValidatorFailure[] }[]
  constructor(
    status: number,
    code: string,
    message: string,
    options: {
      suggestion?: string
      fields?: AffiliateV2ValidationError[]
      failures?: { index: number; failures: AffiliateV2ValidatorFailure[] }[]
    } = {},
  ) {
    super(message)
    this.status = status
    this.code = code
    this.suggestion = options.suggestion ?? ''
    this.fields = options.fields ?? []
    this.failures = options.failures ?? []
  }
}

function galatField(field: string, code: string, message: string): AffiliateV2ValidationError {
  return { field, code, message }
}

function idPositif(nilai: unknown): number | null {
  const id = Number(nilai)
  return Number.isInteger(id) && id > 0 ? id : null
}

// ─── Campaign ──────────────────────────────────────────────────────────────
export interface AffiliateV2CampaignBody {
  name?: unknown
  platform?: unknown
  style_key?: unknown
  visible_mode?: unknown
  character_source?: unknown
  character_image_url?: unknown
}

interface CampaignTervalidasi {
  name: string
  platform: AffiliateV2Platform
  style_key: AffiliateV2Style
  visible_mode: AffiliateV2VisibleMode
  character_source: 'ai_default' | 'face_photo'
  character_image_url: string
}

function validasiCampaign(
  body: AffiliateV2CampaignBody,
  dasar?: AffiliateV2Campaign,
): CampaignTervalidasi {
  const fields: AffiliateV2ValidationError[] = []
  const platform = (body.platform ?? dasar?.platform) as AffiliateV2Platform
  if (!AFFILIATE_V2_PLATFORMS.includes(platform)) {
    fields.push(galatField('platform', 'invalid', 'Platform harus TikTok atau Shopee.'))
  }
  const style = (body.style_key ?? dasar?.style_key) as AffiliateV2Style
  if (!AFFILIATE_V2_STYLES.includes(style)) {
    fields.push(galatField('style_key', 'invalid', 'Gaya video tidak dikenal.'))
  }
  const mode = (body.visible_mode ?? dasar?.visible_mode) as AffiliateV2VisibleMode
  if (!AFFILIATE_V2_VISIBLE_MODES.includes(mode)) {
    fields.push(galatField('visible_mode', 'invalid', 'Mode terlihat tidak dikenal.'))
  } else if (
    AFFILIATE_V2_STYLES.includes(style) &&
    !affiliateV2StyleCard(style).visible_modes.includes(mode)
  ) {
    fields.push(
      galatField('visible_mode', 'invalid', 'Mode ini tidak tersedia untuk gaya yang dipilih.'),
    )
  }
  const characterSource = (body.character_source ??
    dasar?.character_source ??
    'ai_default') as 'ai_default' | 'face_photo'
  if (characterSource !== 'ai_default' && characterSource !== 'face_photo') {
    fields.push(galatField('character_source', 'invalid', 'Sumber karakter tidak dikenal.'))
  }
  const characterImageUrl = sanitizeAffiliateV2Text(
    String(body.character_image_url ?? dasar?.character_image_url ?? ''),
  )
  if (characterSource === 'face_photo') {
    if (AFFILIATE_V2_VISIBLE_MODES.includes(mode) && !affiliateV2ModeNeedsFacePhoto(mode)) {
      fields.push(
        galatField(
          'character_source',
          'invalid',
          'Foto wajah hanya untuk mode yang menampilkan wajah.',
        ),
      )
    }
    if (!characterImageUrl) {
      fields.push(
        galatField('character_image_url', 'required', 'Link foto wajah wajib diisi bila memakai foto wajah.'),
      )
    }
  }
  if (fields.length) {
    throw new AffiliateV2CampaignBatchError(400, 'CAMPAIGN_TIDAK_SAH', 'Isian campaign belum sah.', {
      fields,
    })
  }
  return {
    name: sanitizeAffiliateV2Text(String(body.name ?? dasar?.name ?? '')).slice(0, 200),
    platform,
    style_key: style,
    visible_mode: mode,
    character_source: characterSource,
    character_image_url: characterSource === 'face_photo' ? characterImageUrl : '',
  }
}

export function buatCampaignV2(
  userId: number,
  body: AffiliateV2CampaignBody,
  database: Database.Database = db,
): AffiliateV2Campaign {
  const tervalidasi = validasiCampaign(body ?? {})
  return createAffiliateV2Campaign(userId, { ...tervalidasi, status: 'draft' }, database)
}

export function daftarCampaignV2(
  userId: number,
  database: Database.Database = db,
): AffiliateV2Campaign[] {
  ensureAffiliateV2Schema(database)
  const rows = database
    .prepare(
      'SELECT * FROM affiliate_v2_campaign WHERE user_id = ? ORDER BY updated_at DESC, id DESC',
    )
    .all(userId) as (AffiliateV2Campaign & {
    character_preview_json?: string
    character_sheet_json?: string
  })[]
  return rows.map((row) => {
    const { character_preview_json, character_sheet_json, ...rest } = row
    const parse = (raw?: string) => {
      try {
        return JSON.parse(raw ?? '{}') as Record<string, unknown>
      } catch {
        return {}
      }
    }
    return {
      ...rest,
      character_preview: parse(character_preview_json),
      character_sheet: parse(character_sheet_json),
    }
  })
}

export function ambilCampaignV2(
  userId: number,
  campaignIdInput: unknown,
  database: Database.Database = db,
): AffiliateV2Campaign {
  const campaignId = idPositif(campaignIdInput)
  const campaign = campaignId ? getAffiliateV2Campaign(userId, campaignId, database) : null
  if (!campaign) {
    throw new AffiliateV2CampaignBatchError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign tidak ditemukan.')
  }
  return campaign
}

/**
 * Ubah pilihan langkah 2 (gaya, mode, karakter) sebelum batch berjalan.
 * Platform terkunci sejak campaign dibuat karena truth sheet dan bank CTA
 * mengikutinya; satu campaign satu platform.
 */
export function ubahCampaignV2(
  userId: number,
  campaignIdInput: unknown,
  body: AffiliateV2CampaignBody,
  database: Database.Database = db,
): AffiliateV2Campaign {
  const campaign = ambilCampaignV2(userId, campaignIdInput, database)
  if (body.platform !== undefined && body.platform !== campaign.platform) {
    throw new AffiliateV2CampaignBatchError(
      400,
      'PLATFORM_TERKUNCI',
      'Platform campaign tidak bisa diubah; buat campaign terpisah untuk platform lain.',
      { fields: [galatField('platform', 'locked', 'Satu campaign untuk satu platform.')] },
    )
  }
  const batchAktif = database
    .prepare(
      `SELECT id FROM affiliate_v2_batch
        WHERE campaign_id = ? AND user_id = ? AND status = 'active' AND is_pilot = 0`,
    )
    .get(campaign.id, userId)
  if (batchAktif) {
    throw new AffiliateV2CampaignBatchError(
      409,
      'BATCH_AKTIF_SUDAH_ADA',
      'Campaign ini masih punya batch aktif; pilihan gaya dan mode terkunci sampai batch selesai atau dibatalkan.',
    )
  }
  const tervalidasi = validasiCampaign(body ?? {}, campaign)
  // Ganti gaya/mode/sumber karakter membatalkan pratinjau lama: karakter
  // yang disetujui harus karakter yang benar-benar dipakai batch.
  const karakterBerubah =
    tervalidasi.style_key !== campaign.style_key ||
    tervalidasi.visible_mode !== campaign.visible_mode ||
    tervalidasi.character_source !== campaign.character_source ||
    tervalidasi.character_image_url !== campaign.character_image_url
  database
    .prepare(
      `UPDATE affiliate_v2_campaign
         SET name = ?, style_key = ?, visible_mode = ?, character_source = ?,
             character_image_url = ?,
             character_preview_url = CASE WHEN ? THEN '' ELSE character_preview_url END,
             character_preview_status = CASE WHEN ? THEN 'belum' ELSE character_preview_status END,
             character_preview_json = CASE WHEN ? THEN '{}' ELSE character_preview_json END,
             character_sheet_json = CASE WHEN ? THEN '{}' ELSE character_sheet_json END,
             character_approved_at = CASE WHEN ? THEN NULL ELSE character_approved_at END,
             updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      tervalidasi.name,
      tervalidasi.style_key,
      tervalidasi.visible_mode,
      tervalidasi.character_source,
      tervalidasi.character_image_url,
      karakterBerubah ? 1 : 0,
      karakterBerubah ? 1 : 0,
      karakterBerubah ? 1 : 0,
      karakterBerubah ? 1 : 0,
      karakterBerubah ? 1 : 0,
      campaign.id,
      userId,
    )
  return ambilCampaignV2(userId, campaign.id, database)
}

// ─── Submit batch ──────────────────────────────────────────────────────────
export interface AffiliateV2SubmitBatchBody {
  size?: unknown
  submit_idempotency_key?: unknown
  seed?: unknown
  is_pilot?: unknown
  parent_batch_id?: unknown
  /** Dialog suntingan user saat cek naskah menyala; gerbang validator sama. */
  edited_dialogs?: unknown
}

export interface AffiliateV2SubmitBatchOptions {
  /** Flag rilis per gaya; bawaan flag server yang semuanya mati. */
  styleFlags?: Record<AffiliateV2Style, boolean>
  now?: Date
  /**
   * Snapshot harga ditetapkan. Route produksi TIDAK menyerahkannya
   * selama harga final belum diputuskan user, jadi submit produksi
   * tetap tanpa charge dan job berhenti tervalidasi.
   */
  priceSnapshot?: unknown
  /** Wallet uji lokal di test; bawaan adaptor wallet produksi. */
  wallet?: AffiliateV2WalletAdapter
  admin?: boolean
}

export interface AffiliateV2BatchDetail {
  batch: AffiliateV2Batch
  jobs: (AffiliateV2Job & { status_label: string })[]
  created: boolean
  price: AffiliateV2PriceSnapshot & { charged: boolean }
  billing: AffiliateV2BillingReconciliation
  generate_open: false
}

function detailBatch(
  userId: number,
  batch: AffiliateV2Batch,
  jobs: AffiliateV2Job[],
  created: boolean,
  database: Database.Database,
): AffiliateV2BatchDetail {
  const billing = rekonsiliasiAffiliateV2Batch(userId, batch.id, database)
  return {
    batch,
    jobs: jobs.map((job) => ({ ...job, status_label: affiliateV2JobStatusLabel(job.status) })),
    created,
    price: {
      ...billing.price,
      charged: jobs.length > 0 && jobs.every((job) => job.charge_idempotency_key),
    },
    billing,
    generate_open: false,
  }
}

function sebagaiGalatCampaign(err: unknown): unknown {
  if (err instanceof AffiliateV2BillingError) {
    return new AffiliateV2CampaignBatchError(err.status, err.code, err.message, {
      suggestion: err.suggestion,
    })
  }
  return err
}

export function submitBatchV2(
  userId: number,
  campaignIdInput: unknown,
  body: AffiliateV2SubmitBatchBody,
  options: AffiliateV2SubmitBatchOptions = {},
  database: Database.Database = db,
): AffiliateV2BatchDetail {
  ensureAffiliateV2Schema(database)
  const campaign = ambilCampaignV2(userId, campaignIdInput, database)
  const submitKey = sanitizeAffiliateV2Text(String(body.submit_idempotency_key ?? '')).slice(0, 200)
  if (!submitKey) {
    throw new AffiliateV2CampaignBatchError(
      400,
      'SUBMIT_KEY_REQUIRED',
      'Kunci idempotensi submit wajib diisi.',
      { fields: [galatField('submit_idempotency_key', 'required', 'Kunci submit wajib diisi.')] },
    )
  }

  // Klik ganda / refresh / restart dengan kunci yang sama menghasilkan
  // batch yang sama, tanpa merencanakan ulang dan tanpa job ganda.
  const sudahAda = database
    .prepare('SELECT id, campaign_id FROM affiliate_v2_batch WHERE user_id = ? AND submit_idempotency_key = ?')
    .get(userId, submitKey) as { id: number; campaign_id: number } | undefined
  if (sudahAda) {
    if (sudahAda.campaign_id !== campaign.id) {
      throw new AffiliateV2CampaignBatchError(
        409,
        'SUBMIT_KEY_DIPAKAI',
        'Kunci submit ini sudah dipakai campaign lain.',
      )
    }
    return detailBatch(
      userId,
      getAffiliateV2Batch(userId, sudahAda.id, database)!,
      listAffiliateV2Jobs(userId, sudahAda.id, database),
      false,
      database,
    )
  }

  const isPilot = body.is_pilot === true
  const size = Number(body.size)
  if (isPilot ? size !== 1 : ![5, 10, 15].includes(size)) {
    throw new AffiliateV2CampaignBatchError(
      400,
      'BATCH_SIZE_INVALID',
      isPilot ? 'Batch pilot berisi tepat satu video.' : 'Ukuran batch harus 5, 10, atau 15.',
      { fields: [galatField('size', 'invalid', 'Pilih jumlah video 5, 10, atau 15.')] },
    )
  }
  let parentBatchId: number | null = null
  if (isPilot) {
    parentBatchId = idPositif(body.parent_batch_id)
    const induk = parentBatchId ? getAffiliateV2Batch(userId, parentBatchId, database) : null
    if (!induk || induk.campaign_id !== campaign.id || induk.is_pilot) {
      throw new AffiliateV2CampaignBatchError(
        400,
        'PARENT_BATCH_INVALID',
        'Batch pilot harus menunjuk batch induk campaign yang sama.',
        { fields: [galatField('parent_batch_id', 'invalid', 'Batch induk tidak ditemukan.')] },
      )
    }
  }

  // Truth sheet wajib terkonfirmasi sebelum rencana dibuat; penolakan di
  // sini dan di bawah tidak menyentuh saldo sama sekali.
  let sheet
  try {
    sheet = getAffiliateV2TruthSheet(userId, campaign.id, database)
  } catch (err) {
    if (err instanceof AffiliateV2TruthSheetError && err.code === 'TRUTH_SHEET_NOT_FOUND') {
      throw new AffiliateV2CampaignBatchError(
        422,
        'TRUTH_SHEET_BELUM_ADA',
        'Ringkasan fakta produk belum dibuat.',
        { suggestion: 'Isi dan konfirmasi ringkasan produk dulu sebelum membuat batch.' },
      )
    }
    throw err
  }
  if (sheet.status === 'draft') {
    throw new AffiliateV2CampaignBatchError(
      422,
      'TRUTH_SHEET_BELUM_TERKONFIRMASI',
      'Ringkasan fakta produk belum dikonfirmasi.',
      { suggestion: 'Konfirmasi ringkasan produk dulu sebelum membuat batch. Saldo tidak terpakai.' },
    )
  }
  if (sheet.platform !== campaign.platform) {
    throw new AffiliateV2CampaignBatchError(
      422,
      'PLATFORM_TIDAK_COCOK',
      'Platform campaign dan ringkasan produk tidak sama.',
      { suggestion: 'Samakan platformnya, atau buat campaign terpisah untuk platform lain.' },
    )
  }

  const styleFlags = options.styleFlags ?? AFFILIATE_V2_STYLE_FLAGS
  if (!styleFlags[campaign.style_key]) {
    throw new AffiliateV2CampaignBatchError(
      422,
      'GAYA_BELUM_DIBUKA',
      'Gaya ini belum dibuka untuk generate.',
      { suggestion: 'Gaya dibuka satu per satu sesudah bukti live-nya terpenuhi. Saldo tidak terpakai.' },
    )
  }
  // Pratinjau karakter Paket 6: mode wajah wajib pratinjau disetujui
  // sebelum submit batch pertama (dan pilotnya), sebelum saldo disentuh.
  if (
    affiliateV2ModeNeedsFacePhoto(campaign.visible_mode) &&
    campaign.character_preview_status !== 'disetujui'
  ) {
    throw new AffiliateV2CampaignBatchError(
      422,
      'PRATINJAU_KARAKTER_BELUM_DISETUJUI',
      'Pratinjau karakter belum disetujui.',
      {
        suggestion:
          'Buat dan setujui pratinjau karakter dulu, lalu submit batch. Saldo tidak terpakai.',
      },
    )
  }
  if (!affiliateV2StyleOffered(campaign.style_key, sheet.category, campaign.visible_mode)) {
    throw new AffiliateV2CampaignBatchError(
      422,
      'GAYA_TIDAK_DITAWARKAN',
      'Gaya ini tidak ditawarkan untuk kategori dan mode yang dipilih.',
      { suggestion: 'Pilih gaya atau mode lain untuk kategori produk ini. Saldo tidak terpakai.' },
    )
  }

  // Snapshot harga: bawaan belum ditetapkan (tanpa charge, job berhenti
  // tervalidasi). Snapshot ditetapkan menuntut saldo cukup untuk SELURUH
  // batch sebelum batch dibuat; admin tidak ditagih.
  let priceSnapshot: AffiliateV2PriceSnapshot
  try {
    priceSnapshot = parseAffiliateV2PriceSnapshot(
      options.priceSnapshot ?? AFFILIATE_V2_PRICE_SNAPSHOT_BELUM_DITETAPKAN,
    )
  } catch (err) {
    throw sebagaiGalatCampaign(err)
  }
  const admin = isAffiliateV2Admin(userId, database, options.admin)
  if (priceSnapshot.status === 'ditetapkan' && !admin && options.wallet?.balance) {
    const total = priceSnapshot.price_per_video! * size
    const saldo = options.wallet.balance(userId)
    if (saldo < total) {
      throw new AffiliateV2CampaignBatchError(
        402,
        'SALDO_TIDAK_CUKUP',
        `Saldo tidak cukup untuk batch ini. Butuh Rp${total.toLocaleString('id-ID')} (${size} × Rp${priceSnapshot.price_per_video!.toLocaleString('id-ID')}), saldo Rp${saldo.toLocaleString('id-ID')}.`,
        { suggestion: 'Top up saldo dulu, lalu submit ulang. Tidak ada batch yang dibuat dan tidak ada potongan.' },
      )
    }
  }

  if (!isPilot) {
    const batchAktif = database
      .prepare(
        `SELECT id FROM affiliate_v2_batch
          WHERE campaign_id = ? AND user_id = ? AND status = 'active' AND is_pilot = 0`,
      )
      .get(campaign.id, userId)
    if (batchAktif) {
      throw new AffiliateV2CampaignBatchError(
        409,
        'BATCH_AKTIF_SUDAH_ADA',
        'Campaign ini masih punya batch aktif. Tunggu selesai atau batalkan dulu.',
      )
    }
  }

  const seed =
    sanitizeAffiliateV2Text(String(body.seed ?? '')).slice(0, 100) ||
    `batch-${campaign.id}-${randomUUID()}`
  const history = getAffiliateV2AngleHistory(
    userId,
    { campaign_id: campaign.id, product_name: sheet.product_name },
    database,
  )
  const rencana = planAffiliateV2AnglesOnServer({
    style: campaign.style_key,
    category: sheet.category,
    platform: campaign.platform,
    mode: campaign.visible_mode,
    batch_size: size,
    seed,
    truth_status: sheet.status,
    pain_points: sheet.pain_points,
    history,
  })
  if (rencana.ok === false) {
    throw new AffiliateV2CampaignBatchError(422, rencana.code, rencana.message, {
      suggestion: rencana.suggestion,
    })
  }

  const naskah = generateAffiliateV2ScriptBatch({
    truth_sheet: sheet,
    style: campaign.style_key,
    mode: campaign.visible_mode,
    angle_cards: rencana.cards,
    now: options.now,
  })
  if (naskah.ok === false) {
    throw new AffiliateV2CampaignBatchError(422, naskah.code, naskah.message, {
      suggestion: naskah.suggestion,
      failures: naskah.failures,
    })
  }
  const scripts = naskah.scripts.map((script) => ({ ...script }))

  // Suntingan user melewati gerbang validator yang sama persis; satu saja
  // gagal menolak seluruh submit sebelum batch tersimpan.
  if (body.edited_dialogs !== undefined) {
    if (!Array.isArray(body.edited_dialogs) || body.edited_dialogs.length !== size) {
      throw new AffiliateV2CampaignBatchError(
        400,
        'EDITED_DIALOGS_INVALID',
        'Dialog suntingan harus sebanyak jumlah video.',
        { fields: [galatField('edited_dialogs', 'invalid', 'Jumlah dialog suntingan tidak sama dengan ukuran batch.')] },
      )
    }
    const failures: { index: number; failures: AffiliateV2ValidatorFailure[] }[] = []
    body.edited_dialogs.forEach((dialog, index) => {
      const teks = String(dialog ?? '')
      if (teks === scripts[index].dialog) return
      const laporan = validateAffiliateV2EditedScript(
        { dialog: teks, caption: scripts[index].caption, hashtags: scripts[index].hashtags },
        sheet,
        rencana.cards[index],
        options.now,
      )
      if (!laporan.ok) {
        failures.push({ index, failures: laporan.failures })
        return
      }
      scripts[index] = {
        ...scripts[index],
        dialog: teks,
        hook: teks.split(/(?<=[.!?])\s+/)[0] ?? teks,
        prompt_json: { ...scripts[index].prompt_json, dialog_locked: teks },
        validator_report: laporan,
      }
    })
    if (failures.length) {
      throw new AffiliateV2CampaignBatchError(
        422,
        'NASKAH_TIDAK_LOLOS_VALIDATOR',
        'Sebagian suntingan naskah tidak lolos validator satu gerbang.',
        {
          suggestion: 'Perbaiki suntingan yang ditandai, lalu coba lagi. Saldo tidak terpakai.',
          failures,
        },
      )
    }
  }

  const versions = {
    truth_sheet: sheet.version,
    truth_sheet_id: sheet.id,
    consent: sheet.consent_version,
    style_card: affiliateV2StyleCard(campaign.style_key).version,
    background_bank: rencana.versions.background_bank,
    moment_bank: rencana.versions.moment_bank,
    cta_bank: rencana.versions.cta_bank,
    claim_rules: AFFILIATE_V2_CLAIM_RULES_VERSION,
    script_engine: scripts[0]?.versions.script_engine ?? null,
    prompt_schema: scripts[0]?.versions.prompt_schema ?? null,
    hashtag_bank: scripts[0]?.versions.hashtag_bank ?? null,
    relaxations: rencana.relaxations,
  }

  // Buat batch + charge + kunci truth sheet dalam satu transaksi: charge
  // gagal (saldo berubah di tengah, wallet menolak) membatalkan batch
  // juga, dan kompensasi di layanan billing mengembalikan potongan yang
  // sudah terjadi. Tidak ada batch antre tanpa bayar.
  let hasil
  try {
    hasil = database.transaction(() => {
      const dibuat = createAffiliateV2Batch(
        userId,
        {
          campaign_id: campaign.id,
          size,
          seed,
          submit_idempotency_key: submitKey,
          versions,
          price_snapshot: { ...priceSnapshot },
          is_pilot: isPilot,
          parent_batch_id: parentBatchId,
          jobs: rencana.cards.map((card, index) => ({
            angle: card,
            dialog: scripts[index].dialog,
            hook: scripts[index].hook,
            cta: scripts[index].cta,
            caption: scripts[index].caption,
            hashtags: scripts[index].hashtags,
            prompt_json: scripts[index].prompt_json,
            validator_report: scripts[index].validator_report,
            initial_status: 'script_validated' as const,
          })),
        },
        database,
      )
      if (dibuat.created && priceSnapshot.status === 'ditetapkan') {
        const tercharge = chargeAffiliateV2Batch(userId, dibuat.batch.id, {
          wallet: options.wallet,
          database,
          admin,
        })
        dibuat.batch = tercharge.batch
        dibuat.jobs = tercharge.jobs
      }
      if (dibuat.created && !isPilot) {
        // Batch induk menahan sisa job sampai pilot delivered atau
        // keputusan user sesudah pilot gagal (Paket 6).
        database
          .prepare(
            `UPDATE affiliate_v2_batch SET pilot_state = 'menunggu_pilot',
                    updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          )
          .run(dibuat.batch.id)
        dibuat.batch = getAffiliateV2Batch(userId, dibuat.batch.id, database)!
      }
      if (dibuat.created && isPilot && parentBatchId) {
        database
          .prepare(
            `UPDATE affiliate_v2_batch
                SET pilot_batch_id = ?, pilot_state = 'menunggu_pilot',
                    pilot_decision_at = NULL, updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND user_id = ?`,
          )
          .run(dibuat.batch.id, parentBatchId, userId)
      }
      if (dibuat.created) {
        // Truth sheet terkunci pada submit pertama; batch yang sudah
        // berjalan tetap memakai versi ini walau lembar diubah sesudahnya.
        lockAffiliateV2TruthSheet(userId, campaign.id, database)
        database
          .prepare(
            `UPDATE affiliate_v2_campaign SET status = 'active', updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND user_id = ?`,
          )
          .run(campaign.id, userId)
      }
      return dibuat
    }).immediate()
  } catch (err) {
    if (err instanceof AffiliateV2JobsError) {
      throw new AffiliateV2CampaignBatchError(err.status, err.code, err.message)
    }
    throw sebagaiGalatCampaign(err)
  }
  return detailBatch(userId, hasil.batch, hasil.jobs, hasil.created, database)
}

export function daftarBatchV2(
  userId: number,
  campaignIdInput: unknown,
  database: Database.Database = db,
): AffiliateV2BatchDetail[] {
  const campaign = ambilCampaignV2(userId, campaignIdInput, database)
  const rows = database
    .prepare(
      'SELECT id FROM affiliate_v2_batch WHERE campaign_id = ? AND user_id = ? ORDER BY id DESC',
    )
    .all(campaign.id, userId) as { id: number }[]
  return rows.map((row) => ambilBatchV2(userId, row.id, database))
}

export function ambilBatchV2(
  userId: number,
  batchIdInput: unknown,
  database: Database.Database = db,
): AffiliateV2BatchDetail {
  const batchId = idPositif(batchIdInput)
  const batch = batchId ? getAffiliateV2Batch(userId, batchId, database) : null
  if (!batch) {
    throw new AffiliateV2CampaignBatchError(404, 'BATCH_NOT_FOUND', 'Batch tidak ditemukan.')
  }
  return detailBatch(userId, batch, listAffiliateV2Jobs(userId, batch.id, database), false, database)
}

/** Batalkan satu job yang belum mulai generate; saldo tidak pernah terpakai. */
export function batalkanJobV2(
  userId: number,
  jobIdInput: unknown,
  database: Database.Database = db,
  options: { wallet?: AffiliateV2WalletAdapter } = {},
): AffiliateV2Job & { status_label: string; refund_status: string } {
  const jobId = idPositif(jobIdInput)
  const job = jobId ? getAffiliateV2Job(userId, jobId, database) : null
  if (!job) {
    throw new AffiliateV2CampaignBatchError(404, 'JOB_NOT_FOUND', 'Job tidak ditemukan.')
  }
  try {
    const batal = transitionAffiliateV2Job(userId, job.id, 'cancelled', {}, database)
    // Job ter-charge yang batal sebelum generate: saldo kembali tepat
    // sekali. Refund wallet gagal tidak membatalkan pembatalannya; ia
    // tercatat tertunda di rekonsiliasi dan disapu ulang.
    let refundStatus = 'tidak_ada'
    if (batal.charge_usage_id) {
      try {
        refundAffiliateV2Job(userId, batal.id, { wallet: options.wallet, database })
        refundStatus = 'tercatat'
      } catch {
        refundStatus = 'tertunda'
      }
    }
    const segar = getAffiliateV2Job(userId, batal.id, database)!
    return { ...segar, status_label: affiliateV2JobStatusLabel(segar.status), refund_status: refundStatus }
  } catch (err) {
    if (err instanceof AffiliateV2JobsError) {
      throw new AffiliateV2CampaignBatchError(err.status, err.code, err.message, {
        suggestion: 'Hanya job yang belum mulai generate yang bisa dibatalkan.',
      })
    }
    throw err
  }
}

/** Batalkan semua job batch yang belum mulai generate. */
export function batalkanBatchV2(
  userId: number,
  batchIdInput: unknown,
  database: Database.Database = db,
  options: { wallet?: AffiliateV2WalletAdapter } = {},
): AffiliateV2BatchDetail {
  const detail = ambilBatchV2(userId, batchIdInput, database)
  for (const job of detail.jobs) {
    if (['planned', 'script_validated', 'queued'].includes(job.status)) {
      batalkanJobV2(userId, job.id, database, options)
    }
  }
  return ambilBatchV2(userId, detail.batch.id, database)
}

/** Rekonsiliasi charge/refund satu batch milik user. */
export function rekonsiliasiBatchV2(
  userId: number,
  batchIdInput: unknown,
  database: Database.Database = db,
): AffiliateV2BillingReconciliation {
  const batchId = idPositif(batchIdInput)
  if (!batchId) {
    throw new AffiliateV2CampaignBatchError(404, 'BATCH_NOT_FOUND', 'Batch tidak ditemukan.')
  }
  try {
    return rekonsiliasiAffiliateV2Batch(userId, batchId, database)
  } catch (err) {
    throw sebagaiGalatCampaign(err)
  }
}
