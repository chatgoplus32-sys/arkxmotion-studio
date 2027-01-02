# Generate Movie Muse 2.0 — audit, rancangan, status lokal

Status: flag `GENERATE_MOVIE_MUSE2_ENABLED=true` (frontend + backend),
dibuka 2027-01-02 atas persetujuan user untuk admin + member Pro,
dengan tes live project kecil (1 part 30 detik) sesudah deploy.

## Audit Muse 2.0 (kode, 2027-01-02)

"Muse 2.0" yang bisa gambar + video di ARKXMOTION adalah **ARKXVids 2.0**
(model upstream `nexavids`, Premium Generator NexaBot). Bukan CreatePulse
Muse 2.0 (ditutup 2027-01-01, tidak dibuka lagi) dan bukan MuseAI
MusangAPI (`muse-image` Rp500 maks 4 referensi, `muse-video` Rp1.500
tanpa referensi gambar di body — kalah cocok untuk storyboard+sheet).

Bukti: `src/lib/arkxvids.ts`, `server/routes/nexabot.ts` (route
`/nexavids`), `shared/pricing.ts` (`nexavids_*`), `server/lib/nexabotPremium.ts`.

- Endpoint: relay `POST /api/public/nexabot/nexavids` →
  upstream `POST /api/v1/premium {model:"nexavids"}`; poll
  `GET /nexavids/job/:id`; simpan `POST /nexavids/save/:id` (R2).
- Mode: `t2v`, `i2v` (1–20 gambar), `r2v` (1–5 video + s/d 20 gambar),
  `extend` (1 video + s/d 20 gambar), `img` (0–10 gambar referensi).
- Durasi video 4–30 detik; prompt maks 12.000 karakter; rasio
  9:16/16:9/1:1/4:3/3:4/21:9/2:3/3:2. Tidak ada pilihan resolusi/seed/
  negative prompt upstream.
- Harga: **flat 0,5 Premium Credit per generate, gambar maupun video**,
  berapa pun durasinya. Paket Premium Credit Rp1.000/kredit
  (`nexavids_2` = 2 kredit Rp2.000) → **tarif member Rp500/generate**
  (`nexavids_img`, `nexavids_i2v`, dst). Angka lama "image 0,1 PC" bukan
  ARKXVids. Gagal = refund otomatis lewat tiket wallet yang sudah ada.
- Akun: API key (kunci server pool Premium / kunci member), sesi cookie
  tidak diterima; submit parallel premium, cadangan akun saat 402/429/503.

Hitungan tools: 1 part = storyboard Rp500 + video Rp500 = **Rp1.000/part**.
Contoh 3 karakter + 5 part + thumbnail = 14 generate = 7 PC = **Rp7.000**.
60 part + 3 sheet + thumbnail = 124 generate = 62 PC = **Rp62.000**
(belum regenerate). Bible AI memakai Gemini server + kuota harian AI
Studio yang sudah ada (biaya operator, tanpa potong saldo member);
merge full movie gratis/termasuk (biaya server sendiri).

## Rancangan

Route UI `/generate/movie-muse2` (Pro, admin+member sama), API
`/api/generate-movie`. Wizard: ide/genre/rasio/part/durasi → bible →
karakter + character sheet detail (turnaround, ekspresi, pose aksi,
detail kostum/senjata, palet) → part (storyboard 10 panel, master prompt
dialog Indonesia + camera angle + efek + @Image berurutan) → video i2v
referensi storyboard+sheet → lanjut part dengan continuity cliffhanger →
gabung full movie.

Data: `movie_project`, `movie_character`, `movie_part` (status
draft/storyboard/prompt/generating/done/failed). Logika murni bersama di
`shared/generateMovie.ts` (prompt builder, harga, continuity, caption,
rencana merge) supaya server/UI/tes satu sumber.

Bible AI (`POST /projects/:id/bible-ai`): Gemini server reuse
`studioAi` (kunci, kuota reserve/finalize/refund, fallback model
whitelist), output JSON tervalidasi ketat (judul, sinopsis, arc,
2–4 karakter detail sheet, rencana part + cliffhanger, continuity),
satu kali repair bila tidak valid, fallback draft terstruktur yang bisa
diedit bila LLM gagal. Karakter terisi otomatis bila belum ada; rencana
part di-upsert tanpa menyentuh status/URL hasil.

Gabung full movie (`POST /projects/:id/merge`, job async
`movie_merge_job`, antrean server concurrency 1, progress, cancel):
intro emboss ARKX MOTION STUDIO PRESENT + judul, xfade energy-flash
0,7 detik antar part tanpa kartu episode + audio crossfade, watermark
emboss kanan bawah, backsound prosedural per genre (auto/none/custom
URL) dengan sidechain ducking di bawah dialog, outro bersih
judul+studio, export 1080p CRF22 maxrate 6 Mbps AAC 192k faststart,
thumbnail + caption SEO disimpan lewat `storeMedia` (R2/disk). Batas:
maks 20 part, total part 660 detik, 250 MB/part, 1 GB total; hanya URL
tersimpan di project milik user, anti-SSRF `fetchSafePublic`, ffprobe
validasi media, cleanup temp. Bukti lokal 2027-01-02: 2 part contoh
6 detik → full movie 15,42 detik 1920×1080 4,3 MB, peak −14,42 dBTP,
frame intro/watermark/outro terverifikasi; runtime flag OFF 503,
flag ON lokal bible fallback + merge job done, lalu flag kembali OFF.

## Batas jujur

- Konsistensi wajah terbantu sheet+storyboard sebagai referensi, tidak
  dijamin 100% tiap part; regenerate berbayar lagi Rp500/generate.
- Durasi part maks 30 detik (batas upstream), dialog panjang harus padat.
- Bible AI belum dites live ke Gemini dari tools ini (lokal tanpa kunci
  membuktikan fallback draft); butuh persetujuan tes terpisah.
- Backsound auto prosedural, bukan rekaman asli; genre dakwah hanya pad
  lembut (bukan nasheed) — opsi tanpa backsound/URL sendiri disediakan.
- Merge di atas 20 part harus bertahap (batas server sekali jalan).
- Upload foto wajah sendiri: referensi img menerima s/d 10 gambar, UI
  upload khusus belum dibuat di MVP ini.
- Watermark cleaner terkunci tidak disentuh; hasil ARKXVids disimpan
  lewat jalur save yang sudah ada (`pembersih: 'tidak'`).
