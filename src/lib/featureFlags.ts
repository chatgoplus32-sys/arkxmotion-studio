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
