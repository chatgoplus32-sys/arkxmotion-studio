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
 * Provider CreatePulse ditutup sementara (1 Jan 2027, keputusan operator).
 * Saat false, relay generate + deduct menjawab 503 sebelum potong saldo /
 * panggil upstream, untuk admin dan member. Status/download job lama,
 * saldo, top-up, refund, dan kunci server tetap utuh. Hidupkan lagi: set
 * true di sini, CREATEPULSE_ENABLED di src/lib/featureFlags.ts, dan cermin
 * api/public/createpulse.ts + api/createpulse.ts, lalu deploy.
 */
export const CREATEPULSE_ENABLED = false

/**
 * Generate Movie Muse 2.0 — cermin GENERATE_MOVIE_MUSE2_ENABLED di
 * src/lib/featureFlags.ts. Dibuka 2027-01-02 untuk tes live, disembunyikan
 * lagi 2027-01-02 atas keputusan user (fitur terasa berat). Saat false,
 * seluruh /api/generate-movie menjawab 503 sebelum auth/potong saldo.
 * Kode dan data movie tidak dihapus; hidupkan lagi set true di kedua flag
 * lalu deploy.
 */
export const GENERATE_MOVIE_MUSE2_ENABLED = false
