// ─── Rekonsiliasi biaya akhir ARKX Muller ───────────────────────────────────
// Sebagian harga Muller adalah perkiraan (price_type=estimate, label ±):
// saat order saldo DITAHAN sebesar harga katalog, setelah task selesai biaya
// akhir dihitung upstream dari pemakaian nyata — kelebihan dikembalikan ke
// akun server, kekurangan dipotong dari akun server (billing{held,
// extra_charged, settled}, refunded). Tarif video acuan r2v juga bisa membuat
// biaya akhir lebih tinggi dari harga varian dasar yang dipotong wallet.
//
// Tanpa rekonsiliasi ini member membayar angka tahanan apa adanya: selisih
// refund estimate mengendap di operator, dan kekurangan/r2v ditanggung
// operator — dua-duanya melanggar aturan 1 Kredit = Rp1 tanpa markup.
//
// Settle dipanggil relay saat polling melihat task selesai, dan sweeper
// tiket macet untuk task yang tab-nya sudah ditutup. Idempoten: usage.cost
// digeser ke biaya akhir dengan UPDATE bersyarat (cost lama harus sama),
// jadi polling berulang / race dua jalur hanya menyesuaikan saldo sekali.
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
  /** true bila saldo benar-benar disesuaikan pada panggilan ini. */
  settled: boolean
  /** Positif = dikembalikan ke member, negatif = ditagih tambahan. */
  diff: number
}

/**
 * Sesuaikan wallet member dari jumlah yang ditahan (muller_usage.cost)
 * ke biaya akhir upstream. Kekurangan ditagih walau saldo jadi negatif
 * (member menyetujui harga ± saat order; saldo negatif memblokir order
 * berikutnya sampai top up) — sama seperti upstream memotong akun server.
 */
export function settleMullerUsage(
  usageId: number | null | undefined,
  biayaAkhir: number | null | undefined,
): MullerSettleHasil {
  if (!usageId || !Number.isFinite(usageId)) return { settled: false, diff: 0 }
  const final = Math.round(Number(biayaAkhir) || 0)
  if (!Number.isFinite(final) || final <= 0) return { settled: false, diff: 0 }
  const usage = db
    .prepare("SELECT id, user_id, cost FROM muller_usage WHERE id = ? AND status = 'used'")
    .get(usageId) as { id: number; user_id: number; cost: number } | undefined
  if (!usage || usage.cost === final) return { settled: false, diff: 0 }
  // Admin memakai akun server tanpa potongan (cost 0) — tidak ada yang
  // direkonsiliasi, dan jangan menagih admin dari jalur ini.
  if (usage.cost <= 0) return { settled: false, diff: 0 }
  const digeser = db
    .prepare("UPDATE muller_usage SET cost = ? WHERE id = ? AND status = 'used' AND cost = ?")
    .run(final, usage.id, usage.cost)
  if ((digeser.changes ?? 0) === 0) return { settled: false, diff: 0 } // race: jalur lain sudah settle
  const diff = usage.cost - final
  db.prepare('INSERT OR IGNORE INTO muller_balance (user_id, balance) VALUES (?, 0)').run(usage.user_id)
  db.prepare(
    'UPDATE muller_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?',
  ).run(diff, usage.user_id)
  return { settled: true, diff }
}
