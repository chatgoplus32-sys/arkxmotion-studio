# Deploy lewat webhook (VPS baru)

Sejak migrasi 7 Des 2026, deploy TIDAK lagi lewat GitHub Actions
(`.github/workflows/deploy-vps.yml` sudah dihapus). Push ke `main`
memicu webhook GitHub → endpoint deploy di VPS baru → endpoint menarik
kode, lalu deploy. Endpoint itu dipasang dan dikelola di luar repo ini
(oleh OpenCode saat migrasi).

## Kontrak yang wajib dipenuhi endpoint

Gerbang-gerbang ini dulu hidup di `deploy-vps.yml`. Pindah ke webhook
bukan berarti hilang — endpoint WAJIB menjalankannya dengan urutan yang
sama, sebelum proses produksi diganti:

1. **Seluruh suite test** (`npm test`) — gagal = deploy batal, versi lama
   tetap jalan.
2. **Build frontend** (`npm run build`) + verifikasi `dist/index.html`
   mereferensikan bundle hasil build.
3. **Smoke test** — server baru harus menjawab `/api/health/live`
   sebelum dianggap berhasil.
4. **Start lewat berkas ecosystem** — `pm2 delete arkxmotion`, lalu
   `pm2 start ecosystem.config.cjs`. BUKAN `pm2 restart <nama>`:
   restart dari nama menyegarkan environment dari shell sesi SSH (tanpa
   `NODE_ENV=production`), yang pernah mematikan backup otomatis tanpa
   terlihat (17 Sep 2026).
5. **Jalur darurat** — kalau server tidak menjawab setelah start,
   nyalakan langsung dengan environment eksplisit
   (`NODE_ENV=production PORT=6000 pm2 start …/node_modules/.bin/tsx --
   server/index.ts`).
6. **Gerbang 3a sebelum gerbang 3** — `scripts/check-prod-env.sh`
   (proses melayani benar-benar `NODE_ENV=production`) dulu, baru
   `scripts/check-boot-backup.sh` (boot meninggalkan snapshot backup).
   Skripnya tetap ada di repo ini; endpoint memanggilnya dari checkout
   di VPS.

## ⚠️ Belum terverifikasi

Apakah endpoint webhook benar-benar menjalankan gerbang di atas
**belum terverifikasi** — isi endpoint ada di VPS, bukan di repo ini.
Jangan menganggap deploy aman sampai dicek: baca kode endpoint di VPS,
atau uji dengan push yang sengaja menggagalkan test (di branch terpisah
yang di-merge hanya untuk pengujian, jangan di `main` langsung).

## Jangan deploy ganda

Jangan menghidupkan lagi workflow deploy GitHub Actions selama webhook
aktif — satu push akan deploy dua kali (webhook + workflow) dan keduanya
berebut me-restart `pm2`. Kalau suatu saat deploy kembali ke GitHub
Actions, matikan dulu webhook di GitHub → Settings → Webhooks.
