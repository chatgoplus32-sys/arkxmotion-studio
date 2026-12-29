// ─── Pilot per batch dan pratinjau karakter Affiliate Automation V2 ──────
// Fase 2 Paket 6 (29 Des 2026):
//
// Pilot: satu video pilot (batch 1 video menunjuk batch induk, Paket 1)
// berjalan lebih dulu. Sisa batch induk TIDAK diambil worker selama
// pilot_state induk 'menunggu_pilot'. Pilot delivered membuka sisa batch
// ('pilot_lolos'). Pilot gagal terminal TIDAK membakar sisa batch:
// keadaan menjadi 'pilot_gagal_menunggu_keputusan' dan user memilih
// melanjutkan sisa batch ('dilanjutkan_user') atau membatalkan sisa yang
// belum generate dengan refund penuh tepat sekali ('dibatalkan_user').
// Pilot baru yang disubmit sesudah gagal mengembalikan keadaan ke
// 'menunggu_pilot' dengan angle pilot baru.
//
// Pratinjau karakter: karakter AI dibuat sekali per campaign lewat
// adaptor mockable, pratinjaunya disetujui user sebelum submit batch
// pertama campaign itu (mode wajah). Foto wajah user menjadi referensi
// dengan character sheet terkunci pada persetujuan yang sama. Mengganti
// gaya/mode/sumber karakter mereset persetujuan. Adaptor nyata belum
// disambungkan dan flag tetap mati; tanpa adaptor pembuatan pratinjau
// menolak jujur, tidak mengarang gambar.
import type Database from 'better-sqlite3'
import db from '../db.js'
import { ensureAffiliateV2Schema } from './affiliateV2Schema.js'
import {
  getAffiliateV2Batch,
  getAffiliateV2Campaign,
  listAffiliateV2Jobs,
  transitionAffiliateV2Job,
  type AffiliateV2Batch,
  type AffiliateV2Campaign,
} from './affiliateV2Jobs.js'
import {
  refundAffiliateV2Job,
  type AffiliateV2WalletAdapter,
} from './affiliateV2Billing.js'

export class AffiliateV2PilotError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

// ─── Pratinjau karakter ────────────────────────────────────────────────────
export interface AffiliateV2CharacterPreviewContext {
  campaign: AffiliateV2Campaign
  idempotencyKey: string
}

export interface AffiliateV2CharacterPreviewResult {
  previewUrl: string
  /** Character sheet terkunci: deskripsi karakter untuk tiap generate. */
  characterSheet: Record<string, unknown>
  biaya?: number | null
}

/**
 * Adaptor pratinjau karakter: satu-satunya pintu pembuatan karakter AI
 * per campaign. Test memakai mock; adaptor nyata disambungkan sesudah
 * gerbang kepatuhan, bukan di paket ini.
 */
export interface AffiliateV2CharacterPreviewAdapter {
  buatPratinjau(
    ctx: AffiliateV2CharacterPreviewContext,
  ): Promise<AffiliateV2CharacterPreviewResult>
}

function campaignAtau404(
  userId: number,
  campaignId: number,
  database: Database.Database,
): AffiliateV2Campaign {
  const campaign = getAffiliateV2Campaign(userId, campaignId, database)
  if (!campaign) {
    throw new AffiliateV2PilotError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign tidak ditemukan.')
  }
  return campaign
}

/**
 * Buat pratinjau karakter campaign (sekali per pilihan karakter).
 * Pratinjau yang sudah disetujui tidak dibuat ulang; yang ditolak boleh
 * dibuat ulang. Mode tanpa wajah tidak membutuhkan pratinjau.
 */
export async function buatPratinjauKarakterAffiliateV2(
  userId: number,
  campaignId: number,
  options: {
    database?: Database.Database
    adapter?: AffiliateV2CharacterPreviewAdapter
    now?: () => Date
  } = {},
): Promise<AffiliateV2Campaign> {
  const database = options.database ?? db
  const now = options.now ?? (() => new Date())
  ensureAffiliateV2Schema(database)
  const campaign = campaignAtau404(userId, campaignId, database)
  if (campaign.character_preview_status === 'disetujui') return campaign

  let previewUrl: string
  let characterSheet: Record<string, unknown>
  let sumber: string
  if (campaign.character_source === 'face_photo') {
    // Foto wajah user adalah referensinya; pratinjau menampilkan foto itu
    // dan character sheet mengunci referensi yang sama tiap generate.
    if (!campaign.character_image_url) {
      throw new AffiliateV2PilotError(
        422,
        'FOTO_WAJAH_BELUM_ADA',
        'Link foto wajah wajib ada sebelum pratinjau karakter.',
      )
    }
    previewUrl = campaign.character_image_url
    characterSheet = {
      sumber: 'face_photo',
      referensi_url: campaign.character_image_url,
      terkunci: true,
    }
    sumber = 'face_photo'
  } else {
    if (!options.adapter) {
      throw new AffiliateV2PilotError(
        503,
        'PRATINJAU_KARAKTER_BELUM_TERSEDIA',
        'Pembuatan pratinjau karakter AI belum disambungkan; tidak ada gambar karangan.',
      )
    }
    const hasil = await options.adapter.buatPratinjau({
      campaign,
      idempotencyKey: `affiliate-v2-pratinjau-karakter:${campaign.id}:${campaign.style_key}:${campaign.visible_mode}`,
    })
    if (!hasil?.previewUrl) {
      throw new AffiliateV2PilotError(
        502,
        'PRATINJAU_KARAKTER_GAGAL',
        'Adaptor pratinjau karakter tidak mengembalikan gambar pratinjau.',
      )
    }
    previewUrl = hasil.previewUrl
    characterSheet = { ...hasil.characterSheet, sumber: 'ai_default', terkunci: true }
    sumber = 'ai_default'
  }
  database
    .prepare(
      `UPDATE affiliate_v2_campaign
         SET character_preview_url = ?,
             character_preview_status = 'menunggu_persetujuan',
             character_preview_json = ?,
             character_sheet_json = ?,
             character_approved_at = NULL,
             updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      previewUrl,
      JSON.stringify({ sumber, dibuat_at: now().toISOString() }),
      JSON.stringify(characterSheet),
      campaignId,
      userId,
    )
  return campaignAtau404(userId, campaignId, database)
}

/** Setujui pratinjau karakter; persetujuan tercatat sebelum batch. */
export function setujuiPratinjauKarakterAffiliateV2(
  userId: number,
  campaignId: number,
  database: Database.Database = db,
): AffiliateV2Campaign {
  ensureAffiliateV2Schema(database)
  const campaign = campaignAtau404(userId, campaignId, database)
  if (campaign.character_preview_status === 'disetujui') return campaign
  if (campaign.character_preview_status !== 'menunggu_persetujuan' || !campaign.character_preview_url) {
    throw new AffiliateV2PilotError(
      409,
      'PRATINJAU_BELUM_ADA',
      'Pratinjau karakter belum dibuat; buat dulu sebelum menyetujui.',
    )
  }
  database
    .prepare(
      `UPDATE affiliate_v2_campaign
         SET character_preview_status = 'disetujui',
             character_approved_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    )
    .run(campaignId, userId)
  return campaignAtau404(userId, campaignId, database)
}

/** Tolak pratinjau; batch tetap tertahan sampai pratinjau baru disetujui. */
export function tolakPratinjauKarakterAffiliateV2(
  userId: number,
  campaignId: number,
  database: Database.Database = db,
): AffiliateV2Campaign {
  ensureAffiliateV2Schema(database)
  const campaign = campaignAtau404(userId, campaignId, database)
  if (campaign.character_preview_status !== 'menunggu_persetujuan') {
    throw new AffiliateV2PilotError(
      409,
      'PRATINJAU_TIDAK_MENUNGGU',
      'Tidak ada pratinjau karakter yang menunggu persetujuan.',
    )
  }
  database
    .prepare(
      `UPDATE affiliate_v2_campaign
         SET character_preview_status = 'ditolak', character_approved_at = NULL,
             updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    )
    .run(campaignId, userId)
  return campaignAtau404(userId, campaignId, database)
}

// ─── Pilot per batch ───────────────────────────────────────────────────────
/**
 * Perbarui pilot_state batch induk dari keadaan job pilotnya. Dipanggil
 * worker tiap tick dan sesudah job pilot berakhir; idempoten dan tidak
 * menimpa keputusan user yang sudah tercatat.
 */
export function sapuKeadaanPilotAffiliateV2(
  database: Database.Database = db,
): { lolos: number; gagalMenungguKeputusan: number } {
  ensureAffiliateV2Schema(database)
  const induk = database
    .prepare(
      `SELECT id, user_id, pilot_batch_id FROM affiliate_v2_batch
        WHERE is_pilot = 0 AND pilot_state = 'menunggu_pilot'
          AND pilot_batch_id IS NOT NULL`,
    )
    .all() as { id: number; user_id: number; pilot_batch_id: number }[]
  let lolos = 0
  let gagalMenungguKeputusan = 0
  for (const batch of induk) {
    const pilotJobs = listAffiliateV2Jobs(batch.user_id, batch.pilot_batch_id, database)
    if (pilotJobs.length === 0) continue
    if (pilotJobs.every((job) => job.status === 'delivered')) {
      database
        .prepare(
          `UPDATE affiliate_v2_batch SET pilot_state = 'pilot_lolos',
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND pilot_state = 'menunggu_pilot'`,
        )
        .run(batch.id)
      lolos += 1
    } else if (
      pilotJobs.every((job) =>
        ['failed_terminal', 'refunded', 'cancelled'].includes(job.status),
      )
    ) {
      database
        .prepare(
          `UPDATE affiliate_v2_batch
              SET pilot_state = 'pilot_gagal_menunggu_keputusan',
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND pilot_state = 'menunggu_pilot'`,
        )
        .run(batch.id)
      gagalMenungguKeputusan += 1
    }
  }
  return { lolos, gagalMenungguKeputusan }
}

function batchIndukAtau404(
  userId: number,
  batchId: number,
  database: Database.Database,
): AffiliateV2Batch {
  const batch = getAffiliateV2Batch(userId, batchId, database)
  if (!batch || batch.is_pilot) {
    throw new AffiliateV2PilotError(404, 'BATCH_NOT_FOUND', 'Batch induk tidak ditemukan.')
  }
  return batch
}

/**
 * Keputusan user sesudah pilot gagal terminal: lanjutkan sisa batch.
 * Sisa job yang antre dibuka untuk worker; tidak ada charge baru.
 */
export function lanjutkanBatchSesudahPilotGagalAffiliateV2(
  userId: number,
  batchId: number,
  database: Database.Database = db,
): AffiliateV2Batch {
  ensureAffiliateV2Schema(database)
  sapuKeadaanPilotAffiliateV2(database)
  const batch = batchIndukAtau404(userId, batchId, database)
  if (batch.pilot_state === 'dilanjutkan_user') return batch
  if (batch.pilot_state !== 'pilot_gagal_menunggu_keputusan') {
    throw new AffiliateV2PilotError(
      409,
      'PILOT_TIDAK_MENUNGGU_KEPUTUSAN',
      'Batch ini tidak sedang menunggu keputusan sesudah pilot gagal.',
    )
  }
  database
    .prepare(
      `UPDATE affiliate_v2_batch
          SET pilot_state = 'dilanjutkan_user',
              pilot_decision_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?`,
    )
    .run(batchId, userId)
  return batchIndukAtau404(userId, batchId, database)
}

/**
 * Keputusan user sesudah pilot gagal terminal: batalkan sisa batch yang
 * belum generate dengan refund penuh tepat sekali per job. Job yang
 * sudah berjalan/terkirim tidak disentuh.
 */
export function batalkanSisaBatchSesudahPilotGagalAffiliateV2(
  userId: number,
  batchId: number,
  options: { database?: Database.Database; wallet?: AffiliateV2WalletAdapter } = {},
): AffiliateV2Batch {
  const database = options.database ?? db
  ensureAffiliateV2Schema(database)
  sapuKeadaanPilotAffiliateV2(database)
  const batch = batchIndukAtau404(userId, batchId, database)
  if (batch.pilot_state === 'dibatalkan_user') return batch
  if (batch.pilot_state !== 'pilot_gagal_menunggu_keputusan') {
    throw new AffiliateV2PilotError(
      409,
      'PILOT_TIDAK_MENUNGGU_KEPUTUSAN',
      'Batch ini tidak sedang menunggu keputusan sesudah pilot gagal.',
    )
  }
  for (const job of listAffiliateV2Jobs(userId, batchId, database)) {
    if (!['planned', 'script_validated', 'queued'].includes(job.status)) continue
    transitionAffiliateV2Job(userId, job.id, 'cancelled', {}, database)
    if (job.charge_usage_id) {
      try {
        refundAffiliateV2Job(userId, job.id, { wallet: options.wallet, database })
      } catch {
        // Refund tertunda tercatat di rekonsiliasi dan disapu worker;
        // pembatalannya tidak dibatalkan dan saldo tidak diklaim kembali.
      }
    }
  }
  database
    .prepare(
      `UPDATE affiliate_v2_batch
          SET pilot_state = 'dibatalkan_user',
              pilot_decision_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?`,
    )
    .run(batchId, userId)
  return batchIndukAtau404(userId, batchId, database)
}
