# License System V1 — Member Baru Saja (Addendum Proteksi Existing)

Modul lisensi bulanan **Rp75.000 / 30 hari** untuk **member baru**. Sistem
existing (member lama, payment gateway, provider, harga, token) tidak diubah
perilakunya — modul ini aditif dan bisa dimatikan total lewat satu setting.

## Keputusan owner yang dikunci (13 Des 2026)

1. **Member baru join lewat lisensi saja** (keputusan owner 13 Des 2026,
   menggantikan keputusan "modul dulu" sebelumnya setelah owner melihat
   halaman register masih menampilkan Rp250.000). Alur pendaftar baru:
   daftar → bayar lisensi Rp75.000/30 hari (`/api/license/payment-by-token`,
   identitas payment_token/email) → lunas langsung `approved + plan=pro +
   lisensi aktif`. Fee join lama (`membership_payments`) **ditutup untuk
   akun berklasifikasi MONTHLY_LICENSE** (`LICENSE_REQUIRED`) dan tetap
   berjalan persis untuk pendaftar pra-aktivasi tanpa baris klasifikasi.
   Halaman register, cek status, dan pricing landing menampilkan lisensi
   Rp75.000 untuk publik; paket upgrade member lama tetap sekali bayar.
2. **Snapshot saat deploy.** Semua akun yang sudah ada saat modul dipasang =
   `EXISTING`. Hanya registrasi normal setelahnya yang =
   `MONTHLY_LICENSE`. Tidak ada tebakan tanggal, tidak ada klasifikasi ulang.
3. **Auto-approve.** Pembayaran lisensi lunas terdeteksi gateway → lisensi
   langsung aktif 30 hari. Approve/reject manual admin tetap tersedia sebagai
   rekonsiliasi di Admin → Lisensi Member Baru.
4. **Guard langsung aktif** untuk member baru. Rollback instan:
   `app_settings.license_guard_enabled = '0'` (atau Admin → Lisensi).

Konsekuensi lama (dua lapis) sudah ditutup oleh keputusan 1 di atas:
pendaftar baru hanya membayar lisensi. Komisi afiliasi join lama (25% dari
fee `membership_payments`) tidak berlaku untuk join via lisensi — skema
komisi lisensi adalah keputusan owner terpisah bila diinginkan.

Catatan gateway: VelianPay (existing, untuk top-up) **tidak diubah sama
sekali** — file gateway/webhook/poller existing nol baris berubah.

## Channel PayGateMe (lisensi member baru)

Sesuai instruksi owner, pembayaran lisensi 1 bulan member baru
terintegrasi **PayGateMe** (library Go
`github.com/hirotomasato/paygateme`, MIT — QRIS merchant ShopeePay/GoPay
milik owner: QRIS dinamis + nominal unik + deteksi settlement realtime
dari feed merchant). Channel-nya terpisah tegas di kolom
`license_payments.channel` (`VELIANPAY` | `PAYGATEME`):

- **Aktif hanya bila owner mengaktifkannya** (Admin → Lisensi Member Baru
  → PayGateMe), default mati. Bila aktif, channel itulah yang dipakai
  untuk lisensi baru; member tetap bisa memilih VelianPay secara eksplisit
  di halaman Lisensi. Mematikannya mengembalikan perilaku persis semula.
- **Mode sidecar (utama):** `services/paygateme-sidecar/` — program Go
  yang memakai library upstream persis seperti quick-start resminya
  (sesi merchant dari login OTP owner sekali saja, QRIS dinamis +
  allocator nominal unik library, feed dipoll realtime). Server Node
  mencatat reference `license_payments:<id>`; sidecar memanggil
  `POST /api/license/paygateme/callback` (shared secret
  `x-paygateme-secret`, nominal wajib cocok) saat lunas → lisensi aktif.
  `GET /api/license/status` juga merekonsiliasi dari sidecar bila
  callback terlewat. Konfigurasi: `PAYGATEME_SIDECAR_URL`,
  `PAYGATEME_SECRET`/`PAYGATEME_API_SECRET`/`PAYGATEME_CALLBACK_SECRET`
  di `.env` VPS; detail di `services/paygateme-sidecar/README.md`.
- **Mode native (fallback tanpa sidecar):** QR dinamis dibuat server Node
  dari QRIS statis merchant owner — port TypeScript persis paket `qris`
  upstream di `server/lib/paygatemeQris.ts` (injeksi tag 54, tag 01→12,
  CRC16/CCITT-FALSE; checksum asal rusak ditolak). Settlement dideteksi
  pencocok nominal existing (email mutasi / Android ingest / paste admin).
- Provider GoPay di library upstream masih in-development/belum teruji
  live; sidecar memakai provider Shopee yang production-ready.
- Yang dibutuhkan owner sebelum go-live PayGateMe: (1) jalankan sidecar
  di VPS + login OTP merchant sekali (`cmd/login` upstream, sesi 0600),
  (2) isi `PAYGATEME_STATIC_QRIS` sidecar dan/atau QRIS statis di panel
  Admin, (3) set env Node di atas, (4) aktifkan di Admin → Lisensi.
  Tanpa itu semua, channel lisensi tetap VelianPay seperti semula.

## Cara kerja

| Aspek | Mekanisme |
| --- | --- |
| Klasifikasi | Tabel baru `license_memberships`. Tanpa baris = `EXISTING` (fail-open). Registrasi normal pasca-aktif ditulis `MONTHLY_LICENSE/PENDING_PAYMENT` oleh `auth.ts` (try/catch terpisah; jalur akun add-on existing tidak diklasifikasikan). |
| `users.plan` | Tidak pernah disentuh modul ini. `pro` member lama tetap permanen. |
| Harga | `app_settings.license_fee` (default 75000), nominal dikunci server saat pengajuan. |
| Pembayaran | Tabel baru `license_payments` (`transaction_type='LICENSE_PAYMENT'`, kolom `channel`). VelianPay: checkout via `createVelianpayPayment` existing + kode unik `nextUniqueCode`, terdaftar di `QRIS_TABLES` sehingga poller/webhook existing memprosesnya. PayGateMe: lihat bagian di bawah. Keduanya berakhir di `approveLicensePaymentRow` yang sama. |
| Aktivasi | `approveLicensePaymentRow`: tandai `license_payments` approved + upsert `license_memberships` ACTIVE +30 hari dari `period_end` terakhir bila masih aktif. Email + notifikasi + `payment_verify_log`. |
| Pemisahan uang | Aktivasi lisensi **tidak** menyentuh `*_balance` mana pun. Top up wallet existing **tidak** memperpanjang lisensi. Dibuktikan test. |
| Guard | Middleware `licenseGuard` dipasang sekali setelah `express.json()` di `server/index.ts`. Hanya POST generate (`/api/public/*` selain webhook/maintenance/pricing/stats, `*/deduct`, `/api/tts`, `/api/chatgpt`, `/api/dola`, `POST /api/generation-jobs`) dengan Bearer valid milik `MONTHLY_LICENSE` non-aktif → `403 LICENSE_INACTIVE`. Tanpa token / token invalid / GET / existing / admin → diteruskan persis seperti semula. |
| Halaman | Member: `/license`. Admin: `/admin/license` (antrean, approve/reject manual, harga, saklar guard). Menu sidebar: *Lisensi Bulanan* + admin *Lisensi Member Baru*. |

## Yang SENGAJA tidak diubah

- `server/lib/velianpay.ts`, `server/routes/velianpayWebhook.ts` (signature,
  callback URL, metadata order) — nol baris.
- Semua route/lib provider, konfigurasi model, harga generate, sistem token,
  retry, dan logging provider — nol baris.
- Alur top up wallet, callback pencatatan pembayaran, penambahan saldo — nol baris.
- `membership_payments` / `pro_payments` / `account_addon_payments` dan
  aktivatornya — nol baris (hanya ditambah satu cabang `license_payments`
  di `handleRow` dan satu baris registry).
- Sesi member lama: tidak ada logout paksa, tidak ada perubahan `approved`.

## Verifikasi

- `test/licenseSystem.test.ts` — regresi 20 skenario addendum pada level
  API+DB (existing normal, pending terkunci, lunas auto-aktif, top up tidak
  memperpanjang, expired terkunci, perpanjang +30 dari expiry terakhir,
  registrasi terklasifikasi, akun add-on tidak terklasifikasi, rollback flag).
- `test/velianpayAutoApprove.test.ts` — segel existing diperbarui dengan seed
  `license_payments` (wajib oleh desain test dinamisnya): setiap tabel
  registry harus auto-approve + efek nyata + tidak dobel.

## Rollback

1. Cepat: Admin → Lisensi Member Baru → matikan *License Guard aktif* →
   Simpan. Semua member bisa generate lagi; data lisensi tetap tercatat.
2. Kode: revert commit modul ini. Tabel `license_*` boleh dibiarkan (tidak
   dibaca kode lama); jangan drop tabel berisi transaksi tanpa audit.

## Sebelum deploy produksi

1. Backup DB + source (pola `server/backup.ts` / snapshot manual).
2. Jalankan test di atas + `npm run typecheck:backend`.
3. Deploy; pastikan tidak ada baris `license_memberships` untuk akun lama
   (`SELECT COUNT(*) FROM license_memberships` harus 0 sesudah migrasi pertama
   sebelum ada registrasi baru).
4. Uji 1 akun baru end-to-end (daftar → fee join → bayar lisensi → generate).
