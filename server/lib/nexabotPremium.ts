// ─── Premium Credit NexaVids 2.0 ────────────────────────────────────────────
// Saldo kredit terpisah khusus NexaVids 2.0 (video & gambar), dibeli lewat
// topup gateway yang sama dengan saldo ARKX Nxbot. 1 kredit = Rp1.000,
// satu generate = 0,5 kredit, kedaluwarsa 48 jam setelah topup dikredit.
// Satuan internal adalah SETENGAH kredit ("unit"): 1 generate = 1 unit,
// 1 kredit = 2 unit — semua hitungan bulat, tanpa float.
//
// Kredit tersimpan per lot (nexabot_premium_lot): tiap topup yang lunas
// membuat satu lot dengan expiry sendiri; pemakaian menghabiskan lot yang
// paling cepat kedaluwarsa (FIFO). Refund generate mengembalikan unit ke
// lot asal selama lot itu masih aktif; lot yang sudah kedaluwarsa tidak
// dihidupkan kembali.
import db from '../db.js'
import { NEXAVIDS_PREMIUM_EXPIRY_HOURS } from '../../shared/pricing.js'
import { creditRecurringCommission } from './affiliate.js'

// Skala unit = SEPEREMPAT kredit (4 unit/credit): HappyWAN 15 dtk menagih
// 0,75 kredit = 3 unit, tidak bisa direpresentasikan dengan setengah kredit.
// Lot lama (skala setengah) dimigrasikan ×2 sekali di db.ts.
export const NEXAVIDS_UNITS_PER_CREDIT = 4
/** Unit yang dipotong untuk satu generate NexaVids (0,5 kredit). */
export const NEXAVIDS_UNIT_PER_GENERATE = 2

interface LotRow {
  id: number
  units_remaining: number
  expires_at: string
}

/** Total unit kredit aktif (belum kedaluwarsa) milik satu wallet. */
export function premiumUnits(walletUserId: number): number {
  const row = db.prepare(
    `SELECT COALESCE(SUM(units_remaining), 0) AS units FROM nexabot_premium_lot
     WHERE user_id = ? AND units_remaining > 0 AND datetime(expires_at) > datetime('now')`,
  ).get(walletUserId) as { units: number } | undefined
  return Number(row?.units || 0)
}

/** Saldo Premium Credit dalam satuan kredit (boleh pecahan 0,5). */
export function premiumCredits(walletUserId: number): number {
  return premiumUnits(walletUserId) / NEXAVIDS_UNITS_PER_CREDIT
}

/**
 * Masa berlaku Premium Credit aktif: expiry lot terdekat (yang dipakai
 * duluan, FIFO) supaya member tahu kapan kreditnya hangus. Tiap topup
 * berlaku 48 jam sejak lunas; lot berbeda bisa beda expiry.
 */
export function premiumCreditExpiry(walletUserId: number): { expires_at: string | null; hours_left: number } {
  const row = db.prepare(
    `SELECT MIN(expires_at) AS expires_at FROM nexabot_premium_lot
     WHERE user_id = ? AND units_remaining > 0 AND datetime(expires_at) > datetime('now')`,
  ).get(walletUserId) as { expires_at: string | null } | undefined
  const expiresAt = row?.expires_at || null
  if (!expiresAt) return { expires_at: null, hours_left: 0 }
  const end = new Date(expiresAt.replace(' ', 'T') + 'Z').getTime()
  const hours = Number.isFinite(end) ? Math.max(0, Math.ceil((end - Date.now()) / 3600000)) : 0
  return { expires_at: expiresAt, hours_left: hours }
}

export interface PremiumLotAllocation {
  lotId: number
  units: number
}

export interface ConsumePremiumHasil {
  /** Lot pertama yang terpakai (kompatibilitas kolom premium_lot_id). */
  lotId: number
  /** Rincian unit per lot — refund mengembalikan persis ke lot asalnya. */
  allocations: PremiumLotAllocation[]
}

/**
 * Pakai `jumlah` unit FIFO lintas lot: lot yang paling cepat kedaluwarsa
 * dihabiskan dulu, kekurangannya diambil dari lot berikutnya. Dulu hanya
 * lot pertama yang dicek, jadi saldo total cukup tapi lot pertama kecil
 * membuat generate ditolak/dialihkan ke Rupiah. Mengembalikan null (tanpa
 * memotong apa pun) bila total kredit aktif tidak cukup. Update per lot
 * bersyarat `units_remaining >= ambil` supaya saldo lot tidak pernah
 * negatif walau ada penulis lain di luar transaksi ini.
 */
export function consumePremiumUnitsDetailed(
  walletUserId: number,
  jumlah = NEXAVIDS_UNIT_PER_GENERATE,
): ConsumePremiumHasil | null {
  const butuh = Math.max(1, Math.floor(jumlah))
  return db.transaction((): ConsumePremiumHasil | null => {
    const lots = db.prepare(
      `SELECT id, units_remaining FROM nexabot_premium_lot
       WHERE user_id = ? AND units_remaining > 0 AND datetime(expires_at) > datetime('now')
       ORDER BY datetime(expires_at) ASC, id ASC`,
    ).all(walletUserId) as LotRow[]
    const total = lots.reduce((sum, lot) => sum + Number(lot.units_remaining || 0), 0)
    if (total < butuh) return null
    const allocations: PremiumLotAllocation[] = []
    let sisa = butuh
    for (const lot of lots) {
      if (sisa <= 0) break
      const ambil = Math.min(Number(lot.units_remaining), sisa)
      if (ambil <= 0) continue
      const changed = db.prepare(
        `UPDATE nexabot_premium_lot
            SET units_remaining = units_remaining - ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND units_remaining >= ? AND datetime(expires_at) > datetime('now')`,
      ).run(ambil, lot.id, ambil)
      if ((changed.changes ?? 0) === 0) {
        // Lot berubah di tengah jalan: batalkan seluruh potongan (rollback
        // transaksi) daripada memotong sebagian.
        throw new Error('Premium Credit berubah saat dipotong — coba lagi.')
      }
      allocations.push({ lotId: lot.id, units: ambil })
      sisa -= ambil
    }
    if (sisa > 0 || allocations.length === 0) {
      throw new Error('Premium Credit berubah saat dipotong — coba lagi.')
    }
    return { lotId: allocations[0].lotId, allocations }
  })()
}

/**
 * Pakai `jumlah` unit dari lot yang paling cepat kedaluwarsa (lintas lot
 * bila perlu). Mengembalikan id lot pertama atau null bila tidak cukup.
 */
export function consumePremiumUnits(walletUserId: number, jumlah = NEXAVIDS_UNIT_PER_GENERATE): number | null {
  return consumePremiumUnitsDetailed(walletUserId, jumlah)?.lotId ?? null
}

/** Pakai 1 unit (NexaVids) dari lot yang paling cepat kedaluwarsa. */
export function consumePremiumUnit(walletUserId: number): number | null {
  return consumePremiumUnits(walletUserId, NEXAVIDS_UNIT_PER_GENERATE)
}

/** Kembalikan `jumlah` unit ke lot asalnya bila lot itu masih aktif. */
export function restorePremiumUnits(lotId: number, jumlah = NEXAVIDS_UNIT_PER_GENERATE): boolean {
  if (!lotId) return false
  const kembali = Math.max(1, Math.floor(jumlah))
  const changed = db.prepare(
    `UPDATE nexabot_premium_lot SET units_remaining = units_remaining + ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND datetime(expires_at) > datetime('now')`,
  ).run(kembali, lotId)
  return (changed.changes ?? 0) > 0
}

/** Kembalikan 1 unit ke lot asalnya bila lot itu masih aktif. */
export function restorePremiumUnit(lotId: number): boolean {
  return restorePremiumUnits(lotId, NEXAVIDS_UNIT_PER_GENERATE)
}

/**
 * Kembalikan unit hasil potongan lintas lot ke lot asalnya masing-masing.
 * Bagian yang lotnya sudah kedaluwarsa tidak dihidupkan kembali (kebijakan
 * lama). Mengembalikan total unit yang benar-benar kembali.
 */
export function restorePremiumAllocations(allocations: PremiumLotAllocation[]): number {
  let kembali = 0
  for (const alokasi of allocations) {
    const units = Math.floor(Number(alokasi?.units) || 0)
    const lotId = Math.floor(Number(alokasi?.lotId) || 0)
    if (units > 0 && lotId > 0 && restorePremiumUnits(lotId, units)) kembali += units
  }
  return kembali
}

/**
 * Refund Premium Credit satu baris usage: pakai rincian alokasi lintas lot
 * (`premium_lot_allocations`, JSON) bila ada, selain itu jalur lama satu
 * lot (`premium_lot_id`). Mengembalikan unit yang benar-benar kembali.
 */
export function restorePremiumUsage(usage: {
  premium_credit?: number | null
  premium_lot_id?: number | null
  premium_lot_allocations?: string | null
}): number {
  const total = Math.floor(Number(usage.premium_credit) || 0)
  if (total <= 0) return 0
  let allocations: PremiumLotAllocation[] = []
  try {
    const parsed = JSON.parse(String(usage.premium_lot_allocations || ''))
    if (Array.isArray(parsed)) {
      allocations = parsed
        .map((a: any) => ({ lotId: Math.floor(Number(a?.lotId) || 0), units: Math.floor(Number(a?.units) || 0) }))
        .filter((a) => a.lotId > 0 && a.units > 0)
    }
  } catch { /* JSON rusak → jatuh ke jalur satu lot di bawah */ }
  if (allocations.length > 0) {
    // Jangan pernah mengembalikan lebih dari yang dipotong usage ini.
    const jumlahAlokasi = allocations.reduce((sum, a) => sum + a.units, 0)
    if (jumlahAlokasi <= total) return restorePremiumAllocations(allocations)
  }
  return restorePremiumUnits(Number(usage.premium_lot_id), total) ? total : 0
}

/**
 * Kreditkan satu topup Premium Credit yang lunas: tandai approved + buat
 * lot baru yang kedaluwarsa 48 jam dari sekarang. Idempoten terhadap
 * panggilan ganda lewat status pending (transaksi + guard status).
 */
export function kreditPremiumTopup(
  topup: { id: number; user_id: number; amount: number; credits?: number | null },
  adminNote: string,
  opts?: { skipCommission?: boolean },
): { credits: number; units: number; balanceUnits: number } {
  const credits = Number(topup.credits) > 0 ? Number(topup.credits) : Math.round(Number(topup.amount || 0) / 1000)
  const units = credits * NEXAVIDS_UNITS_PER_CREDIT
  const walletUserId = Number(topup.user_id)
  db.transaction(() => {
    const changed = db.prepare(
      `UPDATE nexabot_topup
          SET status = 'approved', admin_note = ?, credits = ?,
              started_at = datetime('now'), updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'pending'`,
    ).run(adminNote || '', credits, topup.id)
    if ((changed.changes ?? 0) === 0) return
    db.prepare(
      `INSERT INTO nexabot_premium_lot (user_id, units_remaining, expires_at, source_topup_id)
       VALUES (?, ?, datetime('now', ?), ?)`,
    ).run(walletUserId, units, `+${NEXAVIDS_PREMIUM_EXPIRY_HOURS} hours`, topup.id)
    // Beli dari saldo komisi sendiri tidak menghasilkan komisi berulang.
    if (!opts?.skipCommission) creditRecurringCommission({
      txKey: `nexabot_topup:${topup.id}`, refTable: 'nexabot_topup', refId: topup.id,
      userId: walletUserId, grossAmount: Number(topup.amount) || 0,
      transactionType: 'Premium Credit', source: 'manual',
    })
  })()
  return { credits, units, balanceUnits: premiumUnits(walletUserId) }
}

export interface RefundNexabotHasil {
  refunded: number
  /** Rupiah yang kembali ke saldo wallet (0 bila dibayar Premium Credit). */
  amount: number
  /** Unit Premium Credit yang berhasil kembali (0 bila lot sudah kedaluwarsa). */
  premiumUnitsRestored: number
}

/**
 * Refund satu usage ARKX Nxbot secara sadar-sumber: usage yang dibayar
 * Premium Credit kembali sebagai kredit (ke lot asal), sisanya ke saldo
 * Rupiah seperti autoRefundUsage. Idempoten (status 'used' hanya sekali).
 */
export function refundNexabotUsageId(usageId: number | null | undefined): RefundNexabotHasil {
  if (!usageId || !Number.isFinite(usageId)) return { refunded: 0, amount: 0, premiumUnitsRestored: 0 }
  const usage = db.prepare(
    'SELECT id, user_id, cost, premium_credit, premium_lot_id, premium_lot_allocations FROM nexabot_usage WHERE id = ? AND status = \'used\'',
  ).get(usageId) as { id: number; user_id: number; cost: number; premium_credit: number; premium_lot_id: number; premium_lot_allocations: string } | undefined
  if (!usage) return { refunded: 0, amount: 0, premiumUnitsRestored: 0 }

  let restored = 0
  const ok = db.transaction(() => {
    const changed = db.prepare(
      "UPDATE nexabot_usage SET status = 'refunded', refund_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'used'",
    ).run(usage.id)
    if ((changed.changes ?? 0) === 0) return false
    if (Number(usage.premium_credit) > 0) {
      restored = restorePremiumUsage(usage)
    } else if (usage.cost > 0) {
      db.prepare(
        'UPDATE nexabot_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?',
      ).run(usage.cost, usage.user_id)
    }
    return true
  })()
  if (!ok) return { refunded: 0, amount: 0, premiumUnitsRestored: 0 }
  return {
    refunded: 1,
    amount: Number(usage.premium_credit) > 0 ? 0 : usage.cost,
    premiumUnitsRestored: restored,
  }
}
