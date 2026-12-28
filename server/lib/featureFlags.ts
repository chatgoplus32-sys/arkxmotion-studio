// ─── Saklar fitur backend ──────────────────────────────────────────────────
// Cermin flag frontend di src/lib/featureFlags.ts. Test menjaga keduanya
// sama supaya UI dan API tidak drift.

/**
 * Affiliate Automation dinonaktifkan sementara (28 Des 2026, keputusan
 * operator): dikembangkan terpisah dulu. Saat false, seluruh
 * /api/affiliate-auto menjawab 503 sebelum auth/potong saldo, jadi tidak ada
 * generate baru. Data campaign/hasil/riwayat/saldo lama tidak dihapus dan
 * worker bulk tetap menuntaskan run yang sudah terlanjur berjalan supaya
 * saldo yang sudah terpotong beres (selesai atau refund terminal).
 * Hidupkan lagi: set true di sini DAN AFFILIATE_AUTOMATION_ENABLED di
 * src/lib/featureFlags.ts, lalu deploy.
 */
export const AFFILIATE_AUTOMATION_ENABLED = false

/**
 * Affiliate Automation V2 (Fase 1 Paket 1, 28 Des 2026): dibangun terisolasi
 * di balik flag ini dan flag per gaya, default mati. Route /api/affiliate-v2
 * menjawab 503 sebelum auth/potong saldo selama mati. Flag affiliate lama
 * terpisah dan tetap mati. Hidupkan hanya lewat tahapan blueprint:
 * staging, admin, beta, dengan gerbang regresi tools lain hijau.
 */
export const AFFILIATE_V2_ENABLED = false

export const AFFILIATE_V2_STYLE_FLAGS = {
  review_kamera: false,
  pov_pakai: false,
  storytelling: false,
  unboxing: false,
  demo_cara_pakai: false,
  racun_live: false,
} as const
