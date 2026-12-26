/**
 * Content-Security-Policy aplikasi utama — satu sumber kebenaran untuk
 * Express (akses langsung :6000 / dokumen yang disajikan Node) dan nginx
 * (nginx/arkxmotion-studio.conf menyalin string yang sama; test
 * cspHeaders.test.ts menjaga keduanya tidak drift).
 *
 * Pengetatan dari versi lama:
 * - script-src TANPA 'unsafe-inline': skrip inline aplikasi utama tidak ada
 *   (JSON-LD di index.html diizinkan lewat hash-nya). Injeksi <script>
 *   inline hasil XSS tidak lagi jalan.
 * - script-src-attr 'none': handler inline (onclick= dsb.) tidak dipakai.
 * - style-src TANPA 'unsafe-inline': tiga <style> statis yang memang ada
 *   (index.html, LandingPage, HealthAnimPage) diizinkan lewat hash.
 *   style-src-attr tetap 'unsafe-inline' karena React style={{...}}
 *   dipakai di mana-mana — itu sisa yang disadari.
 * - connect-src tanpa wss: blanket (tidak ada WebSocket di frontend utama)
 *   tapi tetap https: — frontend memanggil banyak API provider langsung
 *   dan mengunduh media hasil dari CDN provider yang host-nya beragam;
 *   allowlist host akan mematahkan generate. blob:/data: untuk fetch
 *   object-URL lokal.
 * - frame-src hanya 'self' + origin staging terpisah yang direncanakan:
 *   iframe yang ada hanya pratinjau staging & mesin watermark same-origin.
 *
 * Hash wajib diperbarui bila isi <style>/JSON-LD terkait berubah —
 * test/cspHeaders.test.ts menghitung ulang dan gagal bila tidak cocok.
 * <style> index.html punya dua hash: isi sumber dan hasil minifikasi
 * Vite di dist/index.html (yang benar-benar disajikan produksi).
 */
export const MAIN_CSP =
  "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; " +
  "script-src 'self' blob: https://telegram.org 'sha256-yL8Q2IMfh9FnwsPL+uI+M5J5dKcH8tXix68TxnfunsY='; " +
  "script-src-attr 'none'; " +
  "style-src 'self' https://fonts.googleapis.com " +
  "'sha256-3WVvoUr7/Sj+Q9581ZGgEUnU5/sJgIZgunsTgPLOkAI=' 'sha256-aYaVPxVhL2ezGxir7jOgiWgpbMj5ASRGiK0QT/XjnV8=' " +
  "'sha256-8sYHDDJdEOzNKGJRxNCmS9Z4Zgw8Ezqf5YWIl+xnE9g=' " +
  "'sha256-D44mgKe1Cua7OO4/lnT6Q0d0GY/H1eSfB/87VWWC3WE='; " +
  "style-src-attr 'unsafe-inline'; " +
  "img-src 'self' data: blob: https:; font-src 'self' data: https://fonts.gstatic.com; " +
  "connect-src 'self' https: blob: data:; worker-src 'self' blob:; " +
  "media-src 'self' blob: data: https:; " +
  "frame-src 'self' https://staging.arkxmotion-studio.win; manifest-src 'self'"

/**
 * CSP ARKX AUTO Studio (/studio/): aplikasi statis terpisah dengan banyak
 * skrip/style inline bawaan bundelnya dan gerbang Pro di server. Selama
 * bundel itu belum dipecah jadi file eksternal, 'unsafe-inline' di sini
 * belum bisa dicabut tanpa mematahkan studio — dicatat sebagai sisa.
 */
export const STUDIO_CSP =
  "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; " +
  "script-src 'self' 'unsafe-inline' blob: https://telegram.org; " +
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "img-src 'self' data: blob: https:; font-src 'self' data: https://fonts.gstatic.com; " +
  "connect-src 'self' wss: https:; worker-src 'self' blob:; " +
  "media-src 'self' blob: data: https:; frame-src 'self' https:;"
