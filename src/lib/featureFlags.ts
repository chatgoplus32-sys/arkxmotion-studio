// ─── Saklar fitur sementara ────────────────────────────────────────────────
// Satu tempat untuk menyembunyikan fitur dari member tanpa menghapus kodenya.
// Balikkan nilainya untuk menghidupkan lagi; backend tidak diubah.

/**
 * Clone Voice disembunyikan sementara (18 Des 2026): engine clone Nexabot
 * belum aktif di semua jalur (API 503 "Voice engine belum tersedia", cookie
 * 503 "Clone voice belum dikonfigurasi") dan operator tidak memakai API
 * ElevenLabs terpisah. Menu + command palette menyembunyikannya dan rute
 * /generate/clone-voice menampilkan halaman "dinonaktifkan sementara".
 * Kode CloneVoice/ElevenLabs dan backend tetap utuh — set true untuk
 * menghidupkan lagi begitu engine Nexabot aktif.
 */
export const CLONE_VOICE_ENABLED = false

/**
 * Animation Generator disembunyikan sementara (31 Des 2026, keputusan
 * operator): menu, pencarian, command palette menyembunyikannya dan rute
 * /generate/animation-generator menampilkan halaman dinonaktifkan untuk
 * admin+member. Kode halaman/lib dan pipeline Animasi tetap utuh — set
 * true untuk memunculkan lagi.
 */
export const ANIMATION_GENERATOR_ENABLED = false

/**
 * Affiliate Automation dinonaktifkan sementara (28 Des 2026, keputusan
 * operator): fitur dikembangkan terpisah dulu. Menu, command palette, dan
 * tautan antarhalaman menyembunyikannya; rute menampilkan halaman
 * dinonaktifkan; API /api/affiliate-auto ditutup di backend (cermin flag ini
 * di server/lib/featureFlags.ts) supaya tidak ada generate/potong saldo baru.
 * Kode, campaign, hasil, riwayat, dan saldo lama TIDAK dihapus — set true di
 * kedua flag untuk menghidupkan lagi.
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
