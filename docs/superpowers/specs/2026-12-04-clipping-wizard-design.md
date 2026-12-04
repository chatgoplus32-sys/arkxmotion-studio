# Design: Selaraskan Clipper dengan Cuplik Clipping Tool

Tanggal: 2026-12-04  
Status: menunggu persetujuan

## Intent

User meminta menu dan fitur Clipper disesuaikan dengan halaman resmi
`https://cuplik.online/dashboard/clipping` dan dokumentasi API
`https://cuplik.online/docs/api`. Setelah diskusi, lingkup yang dipilih:
**implementasi lengkap dengan wizard 3 langkah** (Link → Pilih momen → Export),
bukan sekadar perbaikan field.

Tujuannya: member ARKX mendapat alur yang sama seperti Clipping Tool Cuplik —
tempel link, analisis gratis, pilih kandidat, atur tampilan, export klip 9:16 —
tanpa pernah melihat API key provider karena kunci Cuplik dikelola server.

## Goals

1. Menu navigasi memakai istilah resmi **Clipping** (sidebar, command palette,
   route metadata), sementara rute lama `/tools/clipper` tetap bekerja.
2. Halaman `/tools/clipper` menjadi wizard 3 langkah yang jelas:
   - **Langkah 1 — Link Video**: input link + preferensi analisis.
   - **Langkah 2 — Pilih Momen**: kandidat dengan skor/cuplikan + panel
     **Tampilan** (render options). Tidak ada tombol render di langkah ini.
   - **Langkah 3 — Export & Hasil**: tombol **Export** yang menjalankan render
     satu/batch, lalu video, download, cover AI, dan masa berlaku.
3. Semua field yang dikirim ke `POST /plans`, `POST /renders`, dan
   `POST /renders/batch` mengikuti dokumentasi resmi (nama, tipe, batas).
4. Tetap mempertahankan kebijakan harga yang sudah diputuskan user:
   **member Rp700/klip** dari saldo Clipper (atau gratis Unlimited Harian) dan
   **admin Rp200/klip** dari saldo akun Cuplik server.
5. Tetap mempertahankan arsitektur server-managed key, auth sesi member, dan
   mekanisme refund yang sudah ada.

## Non-goals

- Tidak menambah API key per member, tidak membocorkan kunci server.
- Tidak mengubah billing/provider lain, wallet umum, atau tarif selain Clipper.
- Tidak membuat halaman baru untuk tiap langkah wizard (state mudah hilang).
- Tidak mengimplementasikan webhook penerima atau upload aset ke Cuplik (upload
  via API v1 memang belum tersedia).
- Tidak mengubah kontrak relay server secara besar — server sudah memiliki
  whitelist field yang dibutuhkan.

## Constraints

- `server/routes/publicClipper.ts` sudah meneruskan
  `topic`, `keywords` (`PLAN_FIELDS`) dan seluruh opsi render
  (`RENDER_FIELDS`) ke upstream. Perubahan utama ada di klien/UI.
- Endpoint proxy thumbnail sudah ada:
  `GET /api/public/clipper/renders/:id/thumbnail?style=…&aspect=…&seed=…&text=…`.
- File hasil Cuplik hanya tersimpan **10 menit** setelah render `done`.
- Repo memakai React + TypeScript + Vite, komponen UI di `@/components/ui`,
  kebutuhan aksesibilitas dasar (label, `aria-live`, focus yang jelas).
- Gate lokal: `npm run typecheck`, `npm run lint` (0 warning),
  `NODE_OPTIONS=--max-old-space-size=6144 npm test`, `npm run build`.

## Approaches yang dipertimbangkan

1. **Halaman terpisah per langkah** (`/tools/clipper/link`, `/moments`,
   `/export`): rapi nhưng state plan/kandidat/opsi harus disimpan di store atau
   query string; lebih banyak rute dan lebih mudah kehilangan konteks.
2. **Wizard dalam satu halaman** (dipilih): tiga langkah dalam satu komponen,
   state React bertahan, navigasi Back/Next, tidak ada rute baru. Cocok untuk
   alur linear dan meminimalkan perubahan.
3. **Link/iframe ke dashboard Cuplik**: tidak bisa dipakai karena butuh akun &
   sesi Cuplik member; juga keluar dari produk ARKX.

Pilihan: **approach 2**. Trade-off: komponen halaman membesar, jadi perlu
dipecah menjadi komponen lokal (Stepper, panel opsi, kartu hasil).

## Design detail

### Menu & rute

- Sidebar: label `Clipper` → `Clipping` pada grup **Buat**, ikon `Scissors`.
- Command palette: id `clipper`, label `Clipping`, keywords
  `clipper, cuplik, clipping, klip, shorts, reels, youtube, tiktok`.
  Perintah top up tetap `Top Up Clipper`.
- `src/lib/routeMeta.ts`: `/tools/clipper` → `['Clipping', 'Buat']`.
- Rute lama `/tools/clipper` tetap menjadi rute utama. Boleh ditambah alias
  `/tools/clipping` yang me-render komponen yang sama (keputusan builder;
  jangan menghapus rute lama).

### Langkah 1 — Link Video

- Input URL dengan validasi lokal: harus link YouTube/TikTok/Instagram/
  Facebook/Threads; pesan jelas untuk link kosong/salah.
- Preferensi analisis:
  - `targetClips` 1–15 (default 5).
  - `minSeconds` 5–180 (default 15–20).
  - `maxSeconds` 5–180 (default 60), **max ≥ min + 5**.
  - `categories` maks 10, dipisah koma.
  - `contentType` **hanya** `auto | podcast | standup | gaming | vlog |
    tutorial | news | music` dengan label bahasa Indonesia.
  - `topic` opsional, maks 400 karakter.
  - `keywords` opsional, maks 10, dipisah koma.
- Tombol `Analisis Video (Gratis)`; progress plan tetap ditampilkan.
- Setelah plan `done`, otomatis lanjut ke Langkah 2 (atau tombol lanjut).

### Langkah 2 — Pilih Momen + Tampilan

- Kartu kandidat tetap menampilkan thumbnail, judul, alasan, skor durasi,
  dan potongan transkrip; checkbox pilih semua / per kandidat.
- Panel **Tampilan** (collapse/default ringkas) berisi:
  - `layout`: auto | face | split | screencast.
  - `aspect`: 9:16 | 1:1 | 16:9 (default 9:16).
  - `captions`: boolean (default true).
  - `captionStyle.preset`: 19 preset resmi (default, hormozi, pill, …).
  - `captionStyle.effect`: 20 efek resmi (karaoke, pop, …).
  - Tipografi opsional: `letterSpacing`, `wordSpacing`, `lineHeight`,
    `fontWeight` — dinormalisasi ke rentang docs.
  - `hook`: enabled, style (auto/boom/stamp/bw/zoom/glitch/rewind),
    seconds 2–5.
  - `effects`: mode (off/emoji/ai_image/mix), intensity, animation.
  - `background`: mode (original/blur/color/ai), `color`, `aiPrompt`.
  - Opsi lanjutan opsional `backgroundAssetId`, `logoAssetId`, dan `logo`
    (position/size/opacity) hanya bila user memiliki ID aset dari dashboard
    Cuplik; beri catatan bahwa upload via API belum tersedia.
- Langkah 2 hanya menyiapkan `selectedIds` dan konfigurasi Tampilan; tombol
  render/Export tidak ada di langkah ini.
- Konfigurasi Tampilan dan kandidat terpilih dibawa ke Langkah 3 melalui
  state komponen (bukan dihitung ulang).
- Helper murni (misalnya `buildClipperRenderBody`) dipakai supaya bisa ditest
  tanpa UI.
- Admin tetap memakai tarif server Rp200; panel Unlimited disembunyikan.

### Langkah 3 — Export & Hasil

- Daftar render dengan video player, tombol download, dan status.
- Cover AI: tombol untuk memanggil endpoint thumbnail dengan pilihan
  `style` (auto/funny/bold/dramatic/clean), `aspect`, `seed`, dan teks opsional
  (≤60 karakter). Tampilkan preview + tautan unduh JPG. Object URL dibersihkan
  saat komponen unmount / cover diganti.
- Tampilkan `expiresAt` dengan hitung mundur dan peringatan bila < 2 menit:
  "Unduh sekarang — file akan dihapus dari Cuplik."
- Render gagal tetap menampilkan pesan refund; tombol coba lagi memakai opsi
  tampilan terakhir.

### Implementasi klien

- `src/lib/clipper.ts`:
  - Perluas `ClipperAnalyzeInput` dengan `topic`, `keywords`, dan masukan
    `categories` sebagai array/string.
  - Tambah `ClipperRenderOptions` dan parameter opsional pada
    `renderClipperClip` / `renderClipperBatch`.
  - Tambah `expired?: boolean` pada `ClipperRender`.
  - Tambah helper `getClipperThumbnail(token, renderId, opts)` yang mengambil
    binary dari proxy dan mengembalikan `ObjectURL` + cara membersihkannya.
- File helper baru untuk konstanta & normalisasi opsi render, misalnya
  `src/lib/clipperRenderOptions.ts`.
- `src/pages/ClipperTool.tsx`: restrukturisasi menjadi wizard + komponen lokal;
  pertahankan logika polling, refund notice, server-billed, dan toast yang ada.

### Test

- Test helper murni: tipe konten, clamp durasi, max ≥ min+5, parsing
  kategori/keyword, body render (caption object, hook, efek, background, logo).
- Test klien dengan fetch palsu: render mengirim opsi ke proxy; thumbnail
  memanggil path yang benar dengan query ter-whitelist.
- Test menu metadata: label `Clipping` dan keywords palette.
- Jalankan ulang test Clipper yang sudah ada untuk memastikan charge/refund
  member/admin tidak berubah.

## What's left to the builder

- Susunan visual akhir dan copy mikro dari wizard selama masih memakai sistem
  desain yang ada.
- Keputusan kecil: apakah menambah alias rute `/tools/clipping` (disarankan
  ya, sebagai redirect/alias, tanpa menghapus `/tools/clipper`).
- Detail penempatan panel Tampilan (collapse vs selalu terlihat) dan gaya
  stepper mengikuti pola komponen UI repo.
