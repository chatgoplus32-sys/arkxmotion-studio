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
 * Provider CreatePulse ditutup sementara (1 Jan 2027, keputusan operator:
 * baru diluncurkan malah lemot/tidak jelas). Kartu provider hilang dari
 * Image to Video untuk admin+member dan API relay/deduct menolak generate
 * baru (cermin flag ini di server/lib/featureFlags.ts + api/). Kode, saldo,
 * top-up, riwayat, dan kunci server TIDAK dihapus — set true di semua flag
 * untuk membuka lagi (Muse 2.0 khusus admin seperti sebelumnya).
 */
export const CREATEPULSE_ENABLED = false

/**
 * Generate Movie Muse 2.0 (tools series storyboard → character sheet →
 * storyboard → master prompt → video part → full movie, mesin ARKXVids 2.0).
 * Dibangun lokal 2027-01-02, dibuka 2027-01-02 atas persetujuan user
 * untuk tes live project kecil, lalu DISEMBUNYIKAN lagi 2027-01-02 atas
 * keputusan user ("sepertinya fiturnya berat ini di hide aja lah"):
 * menu hilang, rute menampilkan halaman "belum dibuka", API
 * /api/generate-movie menjawab 503 sebelum auth/potong saldo (cermin flag
 * di server/lib/featureFlags.ts). Kode, project tes, dan data movie TIDAK
 * dihapus. Admin dan member Pro sama (fitur Pro seperti Drama Cina, bukan
 * admin-only). Harga Rp500/generate ARKXVids, Rp1.000/part
 * (storyboard+video), bible tanpa potong saldo, merge gratis.
 * Hidupkan lagi: set true di sini DAN server/lib/featureFlags.ts, lalu
 * deploy (perbaikan job yatim PR #325 sebaiknya di-merge dulu).
 */
export const GENERATE_MOVIE_MUSE2_ENABLED = false
