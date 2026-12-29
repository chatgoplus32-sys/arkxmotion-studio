// ─── Layanan naskah batch Affiliate Automation V2 (Fase 1 Paket 6) ───────
// Titik masuk server: menjalankan mesin naskah dan validator satu gerbang
// untuk satu batch kartu angle. Setiap video mencoba varian pola berikutnya
// maksimal 50 kali bila keunikan batch gagal; kegagalan total menolak batch
// dengan alasan terstruktur sebelum saldo disentuh. Penyimpanan naskah
// bersama job adalah Paket 7; selama flag V2 mati tidak ada route yang
// memanggil layanan ini.
import type { AffiliateV2AngleCard } from '../../shared/affiliateV2AnglePlanner.js'
import {
  AFFILIATE_V2_SCRIPT_MAX_ATTEMPTS_PER_VIDEO,
  generateAffiliateV2Script,
  type AffiliateV2GeneratedScript,
} from '../../shared/affiliateV2ScriptEngine.js'
import type { AffiliateV2Style } from '../../shared/affiliateV2Styles.js'
import type { AffiliateV2VisibleMode } from '../../shared/affiliateV2StyleCards.js'
import {
  validateAffiliateV2Script,
  validateAffiliateV2ScriptBatchUniqueness,
  type AffiliateV2ScriptCandidate,
  type AffiliateV2ValidatorFailure,
  type AffiliateV2ValidatorReport,
  type AffiliateV2ValidatorTruthSheet,
} from '../../shared/affiliateV2Validator.js'

export interface AffiliateV2ScriptBatchInput {
  truth_sheet: AffiliateV2ValidatorTruthSheet
  style: AffiliateV2Style
  mode?: AffiliateV2VisibleMode
  angle_cards: AffiliateV2AngleCard[]
  now?: Date
}

export type AffiliateV2ScriptBatchResult =
  | { ok: true; scripts: AffiliateV2GeneratedScript[] }
  | {
      ok: false
      code: 'TRUTH_SHEET_BELUM_TERKONFIRMASI' | 'NASKAH_TIDAK_LOLOS_VALIDATOR'
      message: string
      suggestion: string
      /** Kegagalan per indeks video untuk ditampilkan ke user. */
      failures: { index: number; failures: AffiliateV2ValidatorFailure[] }[]
    }

/**
 * Hasilkan naskah satu batch. Keunggulan utama bergilir antarvideo; bila
 * kandidat melanggar keunikan batch (hook mirip atau narasi terlalu mirip
 * dengan video yang sudah diterima), varian pola berikutnya dicoba.
 */
export function generateAffiliateV2ScriptBatch(
  input: AffiliateV2ScriptBatchInput,
): AffiliateV2ScriptBatchResult {
  if (input.truth_sheet.status === 'draft') {
    return {
      ok: false,
      code: 'TRUTH_SHEET_BELUM_TERKONFIRMASI',
      message: 'Ringkasan fakta produk belum dikonfirmasi.',
      suggestion: 'Konfirmasi ringkasan produk dulu sebelum membuat naskah.',
      failures: [],
    }
  }

  const accepted: AffiliateV2GeneratedScript[] = []
  const failures: { index: number; failures: AffiliateV2ValidatorFailure[] }[] = []

  for (const angleCard of input.angle_cards) {
    let chosen: AffiliateV2GeneratedScript | null = null
    let lastFailures: AffiliateV2ValidatorFailure[] = []
    for (let attempt = 0; attempt < AFFILIATE_V2_SCRIPT_MAX_ATTEMPTS_PER_VIDEO; attempt++) {
      const result = generateAffiliateV2Script({
        truth_sheet: input.truth_sheet,
        style: input.style,
        mode: input.mode,
        angle_card: angleCard,
        attempt,
        // Keunggulan bergilir antarvideo; sesudah separuh percobaan habis,
        // geser keunggulan agar ruang kombinasi tidak buntu di satu fakta.
        advantage_offset: angleCard.index + Math.floor(attempt / 25),
        avoid_patterns: accepted.map((script, index) => ({
          hook_type: input.angle_cards[index].hook_type,
          hook: script.pattern_indices.hook,
          body: script.pattern_indices.body,
          closing: script.pattern_indices.closing,
        })),
        now: input.now,
      })
      if (result.ok === false) {
        lastFailures = [
          {
            code: 'KATA_DI_LUAR_RENTANG',
            message: result.message,
            field: 'dialog',
            detail: result.code,
          },
        ]
        break
      }
      const uniqueness = validateAffiliateV2ScriptBatchUniqueness(
        [...accepted, result.script],
        {
          truth_sheet: input.truth_sheet,
          angle_cards: input.angle_cards.slice(0, accepted.length + 1),
          now: input.now,
        },
      )
      if (uniqueness.length === 0) {
        chosen = result.script
        break
      }
      lastFailures = uniqueness
    }
    if (!chosen) {
      failures.push({ index: angleCard.index, failures: lastFailures })
      continue
    }
    accepted.push(chosen)
  }

  if (failures.length) {
    return {
      ok: false,
      code: 'NASKAH_TIDAK_LOLOS_VALIDATOR',
      message: 'Sebagian naskah tidak lolos validator satu gerbang.',
      suggestion:
        'Periksa ringkasan produk (nama, fitur, klaim) atau kurangi jumlah video, lalu coba lagi. Saldo tidak terpakai.',
      failures,
    }
  }

  // Pagar terakhir: keunikan batch penuh termasuk aturan kartu angle.
  const batchFailures = validateAffiliateV2ScriptBatchUniqueness(accepted, {
    truth_sheet: input.truth_sheet,
    angle_cards: input.angle_cards,
    now: input.now,
  })
  if (batchFailures.length) {
    return {
      ok: false,
      code: 'NASKAH_TIDAK_LOLOS_VALIDATOR',
      message: 'Keunikan batch naskah tidak lolos validator satu gerbang.',
      suggestion: 'Buat rencana angle baru atau kurangi jumlah video. Saldo tidak terpakai.',
      failures: [{ index: -1, failures: batchFailures }],
    }
  }

  return { ok: true, scripts: accepted }
}

/**
 * Validasi suntingan user saat cek naskah menyala: gerbang yang sama persis
 * dengan hasil mesin, termasuk CTA bank yang tidak bisa menjadi kalimat
 * bebas. Suntingan yang gagal tidak boleh disubmit.
 */
export function validateAffiliateV2EditedScript(
  candidate: AffiliateV2ScriptCandidate,
  truthSheet: AffiliateV2ValidatorTruthSheet,
  angleCard?: AffiliateV2AngleCard,
  now?: Date,
): AffiliateV2ValidatorReport {
  return validateAffiliateV2Script(candidate, {
    truth_sheet: truthSheet,
    angle_card: angleCard,
    now,
  })
}
