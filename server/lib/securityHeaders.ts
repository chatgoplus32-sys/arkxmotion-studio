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
 * - style-src TANPA 'unsafe-inline': dua <style> statis yang memang ada
 *   (index.html, LandingPage) diizinkan lewat hash. HealthAnimPage
 *   memakai file CSS bundled (src/pages/health-anim.css) dari 'self',
 *   bukan <style> inline — hash inline terbukti rapuh (drift nginx
 *   membuat halaman tampil putih di produksi).
 *   style-src-elem dinyatakan eksplisit dengan nilai yang sama persis,
 *   supaya elemen <style>/<link> tidak pernah ikut longgar bila style-src
 *   suatu hari diubah untuk kebutuhan lain (browser modern memakai
 *   style-src-elem untuk elemen, style-src tinggal fallback lama).
 *   style-src-attr tetap 'unsafe-inline' karena React style={{...}}
 *   dipakai di mana-mana — itu sisa yang disadari; mencabutnya butuh
 *   migrasi semua inline style ke class/CSS variable, bukan sekadar CSP.
 * - connect-src tanpa ws:/wss: blanket (tidak ada WebSocket/EventSource
 *   di frontend utama — terverifikasi grep src/) tapi tetap https: —
 *   frontend memanggil API provider langsung (generativelanguage,
 *   securetoken, riverside.com, supabase oneover, kieai.redpandaai,
 *   backend galleri5, unpkg/jsdelivr untuk core ffmpeg/onnx,
 *   huggingface untuk model) DAN mengunduh media hasil dari CDN provider
 *   yang host-nya dinamis per job (download-zip, backgroundTasks,
 *   ffmpeg-compress fetchAsVideoFile, presigned upload markastools/
 *   riverside). Allowlist host hari ini akan mematahkan unduhan hasil
 *   itu. Syarat mencabut https:: semua unduhan/upload dinamis itu lewat
 *   proxy same-origin dulu, baru connect-src bisa jadi allowlist host
 *   tetap di atas. blob:/data: untuk fetch object-URL/data-URL lokal.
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
  "'sha256-8sYHDDJdEOzNKGJRxNCmS9Z4Zgw8Ezqf5YWIl+xnE9g='; " +
  "style-src-elem 'self' https://fonts.googleapis.com " +
  "'sha256-3WVvoUr7/Sj+Q9581ZGgEUnU5/sJgIZgunsTgPLOkAI=' 'sha256-aYaVPxVhL2ezGxir7jOgiWgpbMj5ASRGiK0QT/XjnV8=' " +
  "'sha256-8sYHDDJdEOzNKGJRxNCmS9Z4Zgw8Ezqf5YWIl+xnE9g='; " +
  "style-src-attr 'unsafe-inline'; " +
  "img-src 'self' data: blob: https:; font-src 'self' data: https://fonts.gstatic.com; " +
  "connect-src 'self' https: blob: data:; worker-src 'self' blob:; " +
  "media-src 'self' blob: data: https:; " +
  "frame-src 'self' https://staging.arkxmotion-studio.win; manifest-src 'self'"

/**
 * CSP ARKX AUTO Studio (/studio/): aplikasi statis terpisah dengan banyak
 * skrip/style inline bawaan bundelnya dan gerbang Pro di server. Selama
 * bundel itu belum dipecah jadi file eksternal, 'unsafe-inline' untuk
 * script/style element di sini belum bisa dicabut tanpa mematahkan studio
 * (bundel membuat <style> dinamis) — dicatat sebagai sisa. Yang sudah
 * diketatkan: connect-src tanpa wss: (bundel studio tidak memakai
 * WebSocket) dan frame-src hanya 'self' (tidak ada iframe eksternal di
 * bundel studio); style-src-elem/-attr dinyatakan eksplisit.
 */
export const STUDIO_CSP =
  "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; " +
  "script-src 'self' 'unsafe-inline' blob: https://telegram.org; " +
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "style-src-elem 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "style-src-attr 'unsafe-inline'; " +
  "img-src 'self' data: blob: https:; font-src 'self' data: https://fonts.gstatic.com; " +
  "connect-src 'self' https:; worker-src 'self' blob:; " +
  "media-src 'self' blob: data: https:; frame-src 'self'; manifest-src 'self'"
