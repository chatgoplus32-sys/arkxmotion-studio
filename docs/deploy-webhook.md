# Deploy lewat webhook (VPS baru)

Sejak migrasi 7 Des 2026, deploy TIDAK lagi lewat GitHub Actions
(`.github/workflows/deploy-vps.yml` sudah dihapus). Push ke `main`
memicu webhook GitHub → endpoint deploy di VPS baru → endpoint menarik
kode, lalu deploy. Endpoint itu dipasang dan dikelola di luar repo ini
(oleh OpenCode saat migrasi).

## Skrip webhook draf di repo sudah dihapus (7 Des 2026)

`scripts/deploy-webhook.sh` dihapus dari repo (perbaikan P0-2 audit
7 Des 2026). File itu draf yang tidak pernah dipakai: tidak ada yang
mereferensikannya di repo — tidak ada di nginx, `ecosystem.config.cjs`,
`package.json`, maupun workflow — dan sebagai server HTTP ia tidak bisa
jalan (membaca request dari stdin tanpa `nc`/`socat`). Selain itu
verifikasinya salah (mencari field `secret` di body, padahal GitHub
mengirim HMAC `X-Hub-Signature-256`), ia tidak menjalankan satu pun
gerbang di bawah, memakai `pm2 restart` yang dilarang di kontrak ini,
dan lock file-nya bisa nyangkut sehingga deploy berikutnya 409
selamanya. Endpoint yang live di VPS dipasang di luar repo dan tidak
terpengaruh penghapusan ini.

Jangan menghidupkan lagi skrip webhook dari repo ini. Kalau endpoint
live suatu saat perlu diganti, tulis endpoint baru (di luar repo) yang
memenuhi kontrak di bawah — auth HMAC `X-Hub-Signature-256` dengan
secret dari environment (bukan hardcode), semua gerbang sebelum restart,
`pm2 delete + pm2 start ecosystem.config.cjs`, `set -e`, dan lock
dengan timeout.

## Pembaruan 25 Des 2026: skrip deploy repo dikembalikan dengan kontrak baru

`scripts/deploy-webhook.sh` kini ada lagi di repo sebagai skrip deploy
yang disengaja (pengganti draf P0-2 di atas, bukan draf itu): `flock`
agar tidak ada dua deploy bersamaan, antrean pending untuk push yang
datang di tengah deploy, `git reset --hard origin/main`, gerbang
`npm test` sebelum build, start lewat `pm2 delete arkxmotion` +
`pm2 start ecosystem.config.cjs` (bukan `pm2 restart <nama>`), lalu
health check. Endpoint live di VPS tetap yang memanggilnya dari luar
repo; test `test/noHardcodedDeploySecrets.test.ts` menjaga kontrak ini
dan tetap melarang `scripts/deploy-vps.sh` serta secret literal.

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
   Ecosystem kini berisi **dua proses**: `arkxmotion`
   (`ARKX_PROCESS_ROLE=api`, HTTP :6000) dan `arkxmotion-worker`
   (`ARKX_PROCESS_ROLE=worker`, `server/worker.ts`, worker latar berat
   tanpa HTTP) — dipisah 27 Des 2026 sesudah worker di proses API
   memblokir event loop `/api/health/live` + login. Start dari ecosystem
   menyalakan keduanya; `scripts/deploy-webhook.sh` me-restart keduanya
   dengan env peran eksplisit, men-start worker dari ecosystem bila belum
   ada, dan membuktikan pid worker hidup. `/api/health/live` melaporkan
   `role` proses yang menjawab (`api` di produksi).
5. **Jalur darurat** — kalau server tidak menjawab setelah start,
   nyalakan langsung dengan environment eksplisit
   (`NODE_ENV=production PORT=6000 pm2 start …/node_modules/.bin/tsx --
   server/index.ts`).
6. **Gerbang 3a sebelum gerbang 3** — `scripts/check-prod-env.sh`
   (proses melayani benar-benar `NODE_ENV=production`) dulu, baru
   `scripts/check-boot-backup.sh` (boot meninggalkan snapshot backup).
   Skripnya tetap ada di repo ini; endpoint memanggilnya dari checkout
   di VPS.

## Status verifikasi (17 Des 2026)

Endpoint live sudah diverifikasi dari VPS: service
`arkx-deploy-webhook` (`/usr/local/bin/arkx-deploy-webhook.py`) memvalidasi
HMAC `X-Hub-Signature-256` terhadap secret di `/etc/arkx-deploy/secret`,
mengunci deploy dengan lock file, lalu menjalankan
`/usr/local/bin/arkx-deploy.sh`.

Skrip deploy itu kini menjalankan gerbang sesuai kontrak di atas:
`npm test` penuh → `npm run build` + verifikasi bundle → smoke test di
port alternatif dengan DB sementara → restart lewat ecosystem → tunggu
health → `check-prod-env.sh` → `check-boot-backup.sh`. Backup skrip lama
tersimpan di `/usr/local/bin/arkx-deploy.sh.bak.<epoch>` sebelum patch.

Catatan: kegagalan test yang tidak terkait perubahan (mis. test MAAM yang
timeout di bawah beban) akan membatalkan deploy sebelum restart — proses
lama tetap melayani, jadi aman, tetapi deploy berikutnya menunggu perbaikan
test tersebut.

## Jangan deploy ganda

Jangan menghidupkan lagi workflow deploy GitHub Actions selama webhook
aktif — satu push akan deploy dua kali (webhook + workflow) dan keduanya
berebut me-restart `pm2`. Kalau suatu saat deploy kembali ke GitHub
Actions, matikan dulu webhook di GitHub → Settings → Webhooks.

## Verifikasi backend benar-benar berganti (17 Des 2026)

Landing yang tampil baru TIDAK membuktikan backend ikut berganti: file
frontend bisa berubah sementara proses lama tetap melayani API. Setelah
merge ke `main`, selalu cek:

```bash
curl -s https://arkxmotion-studio.win/api/health/deploy
```

`commit` harus sama dengan HEAD `main` dan `startedAt` harus lebih baru
dari waktu merge. Kejadian 17 Des 2026 malam: backend tetap commit
146e13d (start 21:28 WIB) walau PR #225/#226/#228/#229 sudah merge —
deploy berhenti di gerbang, dan Clone Voice tetap dilayani kode lama.
Kalau commit tidak bergerak >15 menit setelah merge, cek
`journalctl -u arkx-deploy-webhook` di VPS untuk gerbang yang gagal;
jangan menyimpulkan deploy berhasil dari landing page saja.

Catatan 17 Des 2026 22.45 WIB: owner meminta webhook deploy dipicu ulang setelah PR #231 (alur cerita Drama Cina) merge sebagai d27e986 sementara backend live masih 146e13d. Commit catatan ini adalah pemicu ulangnya; verifikasi tetap lewat `/api/health/deploy` (commit harus bergerak ke HEAD main terbaru) dan bundle Drama Cina live, bukan dari landing saja.

## Dua merge berbarengan: deploy kedua bisa hilang (18 Des 2026)

PR #239 (Muller) merge 06:15:37 WIB sebagai acd03cd dan PR #240 (Kie AI
Seedream 5.0 Pro untuk Try-On/Travel Photo/Upscaler) merge 9 detik
sesudahnya, 06:15:46 WIB, sebagai 0f519ae. Deploy pertama mendarat
06:20 WIB dengan backend acd03cd — commit itu TIDAK mengandung PR #240
karena merge-nya mendahului. Bundle live sesudahnya terbukti masih versi
lama (chunk VirtualTryOn/Upscaler/TravelPhoto berisi "Nano Banana Pro
2.1", nol "Seedream 5.0 Pro"), dan backend tidak bergerak lagi >15
menit: webhook deploy kedua tampaknya terbuang selagi deploy pertama
memegang lock, bukan antre.

Pelajaran: jangan merge dua PR dalam hitungan detik. Setelah merge,
tunggu `/api/health/deploy` menunjukkan commit merge itu live sebelum
merge berikutnya. Bila backend tertinggal dari HEAD main >15 menit,
picu ulang dengan merge kecil (seperti catatan ini) dan verifikasi
commit + isi bundle fitur yang berubah, bukan landing saja.

## Kejadian 18 Des 2026 pagi: deploy terbuang lock dua kali

Merge yang masuk saat deploy commit sebelumnya masih berjalan bisa
terbuang oleh lock deploy (tidak antre), sehingga backend live tertinggal
di commit lama walau PR sudah ter-merge di main:

- PR #239/#240 merge berjarak 9 detik; deploy Kie Seedream (0f519ae)
  terbuang, live diam di acd03cd sampai PR pemicu #241.
- PR #243 (Faceless + Motion Grafis Muller, merge 3806d91 pukul
  07.18 WIB) masuk saat deploy b0aeca6 berjalan; yang mendarat
  b0aeca6 pukul 07.20 WIB dan live diam di situ.

Pelajaran: merge satu per satu, tunggu /api/health/deploy berganti ke
merge commit tersebut dan bundle live memuat perubahannya sebelum merge
berikutnya. Bila deploy terbuang, picu ulang dengan PR docs kecil seperti
ini — jangan mengira merge = live.

## Kejadian 18 Des 2026 09.02 WIB: deploy PR #245 tidak mendarat

PR #245 (perbaikan error.code Faceless/Motion Grafis) merge sebagai
082df9f pukul 09.02 WIB, tetapi backend live tetap 968d531 sampai
09.19 WIB — deploy tidak mendarat walau tidak ada merge lain yang
berbarengan dan test sandbox PR tersebut hijau (2081/2081). Catatan
ini adalah PR pemicu ulangnya; verifikasi lewat /api/health/deploy
(commit harus berganti ke merge commit pemicu atau lebih baru) dan
bundle live memuat perbaikan PR #245, bukan dari landing saja.

## Pembaruan 28 Des 2026: blok Studio nginx di-merge ke vhost live saat deploy

`scripts/deploy-webhook.sh` me-merge blok bertanda `>>> ARKX STUDIO` …
`<<< ARKX STUDIO` dari `nginx/arkxmotion-studio.conf` ke vhost live
(`/etc/nginx/sites-available/arkxmotion-studio`, atau berkas vhost yang
ditemukan memuat `server_name arkxmotion-studio.win`) setiap deploy:
blok Studio lama (bertanda maupun sisipan manual) diganti blok repo
sebelum `location /` di server 443; TLS letsencrypt, quic/http2,
snippet, dan location lain di vhost live tidak disentuh. Idempoten —
sudah sama berarti tanpa backup/reload. Beda: vhost lama di-backup
(`*.bak-<timestamp>-<pid>`), kandidat dipasang, `nginx -t`, lalu reload;
gagal di tahap mana pun, conf lama dipulihkan + reload ulang dan deploy
aplikasi tetap jalan (gagal-lembut + alert di log).

Kenapa bukan salin conf repo utuh: conf repo menunjuk berkas yang tidak
ada di VPS (`/etc/letsencrypt/options-ssl-nginx.conf`,
`/etc/arkxmotion-studio/tls/*`) sehingga `nginx -t` gagal dan deploy
594bc08 macet di tahap nginx; vhost live juga punya location tambahan
(nexabot/v1/absensi-staging/staging/webhook) yang tidak ada di repo.
Latar awalnya: conf live yang basi pernah melayani `/studio/` (ARKX
AUTO Studio) statis dari disk dengan CSP utama sehingga tampilannya
rusak (putih, panel diagnostik kosong) dan gerbang Pro Node terlewati;
blok Studio dipasang manual di konsol VPS 28 Des 2026, merge otomatis
ini yang menjaganya sesudah itu. Verifikasi sesudah deploy:
`bash scripts/verify-nginx-csp.sh --live` (pemeriksaan Studio harus
lolos, `/studio/` tanpa login ditolak gerbang Pro) dan
`/api/health/deploy` menunjukkan commit terbaru live.

Deploy pemicu sesudah merge-blok masuk: deploy berikutnya adalah yang pertama menjalankan sinkronisasi merge dari disk VPS (script menyalin dirinya sebelum reset), jadi verifikasi blok bertanda di vhost live sesudah deploy pemicu itu, bukan sesudah commit merge-nya sendiri.
