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

