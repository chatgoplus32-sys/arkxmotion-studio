// ─── Rekonsiliasi biaya akhir ARKX Muller ───────────────────────────────────
// Sebagian harga Muller adalah perkiraan (price_type=estimate, label ±):
// saat order saldo DITAHAN sebesar harga katalog, setelah task selesai biaya
// akhir dihitung upstream dari pemakaian nyata — kelebihan dikembalikan ke
// akun server, kekurangan dipotong dari akun server (billing{held,
// extra_charged, settled}, refunded). Tarif video acuan r2v juga bisa membuat
// biaya akhir lebih tinggi dari harga varian dasar yang dipotong wallet.
//
// Kebijakan owner (2026-12-18): kelebihan estimate DIKEMBALIKAN ke member,
// kekurangan estimate/r2v DITANGGUNG OPERATOR — member tidak pernah ditagih
// di atas jumlah yang ditahan saat order, dan settle tidak pernah membuat
// saldo member negatif. Member membayar min(tahanan, biaya akhir);
// kekurangan dicatat di muller_usage.operator_shortfall + payment_verify_log
// supaya beban operator terlihat. usage.cost tetap jumlah yang benar-benar
// dibayar member (refund task gagal mengembalikan cost penuh).
//
// Settle dipanggil relay saat order dibuat (cost jawaban order), saat polling
// melihat task selesai, dan sweeper tiket macet untuk task yang tab-nya
// sudah ditutup. Idempoten: perubahan cost/operator_shortfall memakai UPDATE
// bersyarat (nilai lama harus sama), jadi polling berulang / race dua jalur
// hanya menyesuaikan saldo dan mencatat kekurangan sekali.
import db from '../db.js'

/**
 * Biaya akhir dari respons GET /tasks/{id}, atau null bila respons tidak
 * membuktikan angka final. Sengaja konservatif — hanya percaya:
 * - billing.total (total final per docs), atau
 * - cost bila ada penanda settle estimate (billing.settled /
 *   billing.price_type=estimate / refunded>0 / extra_charged>0).
 * cost polos tanpa billing tidak dipakai: semantiknya tidak dijamin final
 * untuk semua unit, dan menebak di sini berarti mengembalikan saldo member
 * yang sebenarnya sudah terpakai.
 */
export function biayaAkhirTaskMuller(data: any): number | null {
  const d = data?.data ?? data
  if (!d || typeof d !== 'object') return null
  const billing = d.billing && typeof d.billing === 'object' ? d.billing : null
  const total = Number(billing?.total)
  if (Number.isFinite(total) && total > 0) return Math.round(total)
  const cost = Number(d.cost)
  if (!Number.isFinite(cost) || cost <= 0) return null
  const adaPenandaSettle =
    billing?.settled === true ||
    String(billing?.price_type || '') === 'estimate' ||
    Number(d.refunded) > 0 ||
    Number(billing?.extra_charged) > 0
  return adaPenandaSettle ? Math.round(cost) : null
}

export interface MullerSettleHasil {
  /** true bila refund/kekurangan benar-benar dicatat pada panggilan ini. */
  settled: boolean
  /** Jumlah yang dikembalikan ke member (>= 0; settle tidak pernah menagih). */
  diff: number
  /** Kekurangan biaya akhir di atas pembayaran member, ditanggung operator. */
  operatorShortfall: number
}

const TANPA_SETTLE: MullerSettleHasil = { settled: false, diff: 0, operatorShortfall: 0 }

/**
 * Sesuaikan wallet member dari jumlah yang ditahan (muller_usage.cost)
 * terhadap biaya akhir upstream:
 * - biaya akhir lebih murah → kelebihan dikembalikan ke member, cost turun
 *   ke biaya akhir;
 * - biaya akhir lebih mahal → member TIDAK ditagih tambahan (kebijakan
 *   operator), saldo tidak berubah, kekurangan dicatat di
 *   operator_shortfall + payment_verify_log.
 * Panggilan berulang dengan biaya akhir yang sama tidak mengubah apa pun.
 */
export function settleMullerUsage(
  usageId: number | null | undefined,
  biayaAkhir: number | null | undefined,
): MullerSettleHasil {
  if (!usageId || !Number.isFinite(usageId)) return TANPA_SETTLE
  const final = Math.round(Number(biayaAkhir) || 0)
  if (!Number.isFinite(final) || final <= 0) return TANPA_SETTLE
  const usage = db
    .prepare("SELECT id, user_id, cost, operator_shortfall FROM muller_usage WHERE id = ? AND status = 'used'")
    .get(usageId) as { id: number; user_id: number; cost: number; operator_shortfall: number } | undefined
  if (!usage) return TANPA_SETTLE
  // Admin memakai akun server tanpa potongan (cost 0) — tidak ada yang
  // direkonsiliasi, dan jangan menagih/mencatat dari jalur ini.
  if (usage.cost <= 0) return TANPA_SETTLE

  if (final < usage.cost) {
    // Kelebihan kembali ke member; kekurangan interim yang sempat tercatat
    // (mis. cost order lebih tinggi) gugur karena biaya akhir ternyata
    // di bawah pembayaran member.
    const digeser = db
      .prepare("UPDATE muller_usage SET cost = ?, operator_shortfall = 0 WHERE id = ? AND status = 'used' AND cost = ?")
      .run(final, usage.id, usage.cost)
    if ((digeser.changes ?? 0) === 0) return TANPA_SETTLE // race: jalur lain sudah settle
    const diff = usage.cost - final
    db.prepare('INSERT OR IGNORE INTO muller_balance (user_id, balance) VALUES (?, 0)').run(usage.user_id)
    db.prepare(
      'UPDATE muller_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?',
    ).run(diff, usage.user_id)
    return { settled: true, diff, operatorShortfall: 0 }
  }

  const shortfall = final - usage.cost
  if (shortfall === (usage.operator_shortfall || 0)) return TANPA_SETTLE // sudah tercatat / pas
  const dicatat = db
    .prepare("UPDATE muller_usage SET operator_shortfall = ? WHERE id = ? AND status = 'used' AND cost = ? AND operator_shortfall = ?")
    .run(shortfall, usage.id, usage.cost, usage.operator_shortfall || 0)
  if ((dicatat.changes ?? 0) === 0) return TANPA_SETTLE // race: jalur lain sudah mencatat
  if (shortfall > 0) {
    try {
      db.prepare(
        `INSERT INTO payment_verify_log (source, ref_table, ref_id, amount, action, detail)
         VALUES ('muller-settle', 'muller_usage', ?, ?, 'operator_shortfall', ?)`,
      ).run(usage.id, shortfall, `ditahan ${usage.cost}, biaya akhir ${final}, kekurangan ditanggung operator`)
    } catch (e) {
      console.warn('[muller-settle] Gagal menulis payment_verify_log:', e)
    }
    console.log(`[muller-settle] kekurangan ditanggung operator usage=${usage.id} ditahan=${usage.cost} final=${final} shortfall=${shortfall}`)
  }
  return { settled: true, diff: 0, operatorShortfall: shortfall }
}
