# Design: Migrasi saldo RunningHub ke dompet Kie AI

Tanggal: 2026-12-04  
Status: menunggu persetujuan

## Intent

Member yang sudah top up saldo RunningHub ingin memakai saldonya untuk
generate **Motion Control via Kie AI**. Saat ini Kie AI belum punya dompet
internal: Motion Control Kie memakai API key milik member, sedangkan saldo
RunningHub adalah dompet internal ARKX (Rupiah) yang dipotong server.

Keputusan user:
- Bentuk tujuan: **dompet Kie internal dengan API key master server**.
- Waktu: **one-time + opsi admin** — bukan migrasi otomatis untuk top up
  RunningHub berikutnya.

## Goals

1. Ada dompet Kie internal (`kie_balance`) dalam Rupiah, terpisah dari
   RunningHub/PosBot/Seavi/Clipper.
2. Motion Control Kie di `/generate/motion` bisa memakai saldo Kie internal
   tanpa API key member, memakai API key master yang dikelola admin.
3. Ada **menu top up saldo Kie AI** seperti RunningHub (preset, nominal
   custom, QRIS/VelianPay, riwayat, approval admin) dan kartu di Saldo Layanan.
4. Migrasi saldo RunningHub lama ke Kie dapat dijalankan sekali lewat script
   dan/atau tombol admin, dengan **dry-run**, ringkasan, dan log.
5. Migrasi **idempoten**: dijalankan dua kali tidak menggandakan saldo.
6. Saldo RunningHub yang sudah dimigrasi diset 0, tetapi riwayat top up/usage
   RunningHub tidak dihapus.

## Non-goals

- Tidak mengubah cara generate RunningHub lain (image/video non-Motion Control)
  atau mematikan dompet RunningHub secara langsung.
- Tidak menghapus dukungan API key member Kie/Emix — jalur itu tetap ada untuk
  member yang memilih key sendiri.
- Tidak menyentuh saldo provider lain.

## Constraints & temuan kode

- `runninghub_balance`, `runninghub_topup`, `runninghub_usage` sudah ada di
  `server/db.ts`; saldo dalam Rupiah.
- `providerMasterKey.ts` saat ini hanya mengenal `seavi | posbot | runninghub |
  clipper`. Perlu menambah `kie` dengan env `KIE_API_KEY`, setting
  `kie_master_api_key`, dan probe ke `https://api.kie.ai/api/v1/chat/credit`.
- Dompet Kie berupa **saldo Rupiah**, sama seperti RunningHub: member top up
  Rp, generate motion control memotong saldo Rupiah sesuai tarif credit × Rp100.
- `publicEmixKie.ts` menerima `apiKey` dari browser. Untuk jalur internal Kie,
  relay harus bisa memakai kunci server dan memotong `kie_balance` sebelum
  submit, lalu refund bila submit ditolak/gagal.
- `adminTopup.ts` memakai whitelist `WALLETS`; `kie` perlu masuk `WALLETS`
  karena sekarang ada tabel `kie_topup` untuk top up member.
- Pricing Motion Control Kie saat ini flat 68 credits (aa2gen) / tarif per
  detik untuk model generik. Dompet internal memakai Rupiah, jadi perlu
  konversi yang bisa diubah admin: tambah `kie` ke `providerPricing` dengan
  **default Rp100 per credit** (`KIE_CREDIT_IDR`). Biaya generate =
  `credit model × providerUnitCharge('kie')`, misalnya aa2gen 68 credit →
  Rp6.800. Admin bisa mengubah tarif ini lewat Harga Token & Wallet.
- `walletUserIdFor` dipakai untuk akun add-on; migrasi harus memakai
  `walletUserId` yang sama dengan saldo aslinya.

## Approaches

1. **Script SQL/CJS sekali jalan**: cepat, tetapi tidak bisa diulang admin dan
   sulit diaudit. Ditolak.
2. **Endpoint admin + script pemanggil** (dipilih): logika migrasi ada di
   `server/lib/kieMigration.ts` yang dipanggil baik dari script
   `scripts/migrate-runninghub-to-kie.mjs` maupun endpoint admin
   `POST /api/admin/kie/migrate-runninghub`. Satu sumber kebenaran, bisa
   dry-run, bisa dicatat.
3. **Trigger otomatis saat top up RunningHub**: bertentangan dengan keputusan
   user (one-time + opsi admin). Ditolak.

## Design detail

### Data & migrasi

- Tabel baru via helper (pola `clipperDb.ts`):
  - `kie_balance (user_id UNIQUE, balance INTEGER, created_at, updated_at)`
  - `kie_usage (id, user_id, kind, ref_id, amount, status, note, created_at)`
  - `kie_topup` — mirror `runninghub_topup`: `user_id, amount, unique_code,
    amount_total, proof_note, status, admin_note, pay_ref, paid_amount,
    paid_at, started_at, expires_at`, timestamps.
  - `kie_migration (id, user_id, amount, batch_id, created_at)` sebagai jejak
    idempotensi per user.
- Konstanta top up Rupiah di `shared/pricing.ts`:
  `KIE_MIN_TOPUP`, `KIE_TOPUP_MAX`, `KIE_TOPUP_PRESETS` (sama pola RunningHub).
- Fungsi `migrateRunningHubBalancesToKie({ dryRun, adminUserId })`:
  1. Ambil semua baris `runninghub_balance` dengan `balance > 0`, yang
     `user_id`-nya sudah di-resolve lewat `walletUserIdFor` (akun add-on
     memakai saldo induk).
  2. Simpan cutoff waktu migrasi pertama di `app_settings`
     (`kie_migration_cutoff_at`). Rerun admin HANYA memproses saldo yang
     `updated_at <= cutoff`, sehingga top up RunningHub baru tidak ikut
     termigrasi.
  3. Skip user yang sudah punya baris `kie_migration` (idempoten; satu marker
     per wallet induk).
  4. Dry-run: kembalikan daftar `{userId, email, amount}` tanpa menulis.
  5. Apply: dalam satu transaksi per user — tambah `kie_balance` sebesar
     `amount`, tulis `kie_usage` note `migration:<batch>`, tulis
     `kie_migration`, lalu set `runninghub_balance.balance = 0`.
  6. Kembalikan ringkasan `{totalUsers, totalAmount, skipped, batchId}`.
- Endpoint admin hanya `requireAdmin`; script memakai DB langsung dan boleh
  dijalankan di VPS lewat `npm run migrate:rh-to-kie`.
- `server/routes/adminTopup.ts`: `WALLETS.kie = { topup: 'kie_topup', balance:
  'kie_balance', credit: 'amount' }`, sehingga pending/all/approve/inject
  memakai tabel Kie. `qrisPayment.ts` perlu entri verifikasi otomatis untuk
  `kie_topup` → `kie_balance` agar QRIS lunas langsung menambah saldo.

### Klien top up

- `src/lib/kieWallet.ts` — mirror `runninghubWallet.ts`: `fetchKieWallet(token)`,
  nominal preset fallback, tipe `KieWallet` (`balance`, `presets`, `min_topup`,
  `max_topup`, `charge`, `server_key`).
- `src/pages/KieTopup.tsx` — mirror `RunningHubTopup.tsx`: saldo, preset +
  nominal custom, QRIS/VelianPay, polling pembayaran, riwayat `topups/mine`,
  tautan WhatsApp admin, dan pesan bila kunci server belum diatur.

### Dompet & relay Kie

- `providerMasterKey.ts`: tambah `kie` ke `ServerKeyProvider`, spec:
  setting `kie_master_api_key`, env `KIE_API_KEY`, balance `kie_balance`,
  usage `kie_usage`, `usageAmountColumn: 'amount'`, label "Kie AI".
- `keyEligibility('kie', userId)`: admin selalu boleh; member perlu
  `kie_balance > 0`.
- `server/routes/kieWallet.ts` (baru, mount `/api/kie-wallet`) — mirror
  `runninghubWallet.ts`, saldo Rupiah:
  - `GET /balance`: saldo Rupiah, preset, min/max top up, `charge` per credit,
    `server_key.available`.
  - `POST /topup`: pengajuan top up Rupiah (nominal + kode unik) via
    VelianPay/QRIS, status pending → approve admin; tabel `kie_topup`.
  - `GET /topups/mine`: riwayat top up member.
  - `POST /deduct` / `POST /refund`: internal, dipakai relay Motion Kie dengan
    X-App-Token/charge ticket.
  - `POST /inject`: admin only, kredit saldo + tulis `kie_usage` note
    `inject:<note>`.
- `publicEmixKie.ts`: untuk `provider === 'kie'`, jalur internal dibedakan
  oleh **auth sesi + X-App-Token + charge ticket** (bukan flag `internal: true`
  dari browser — itu akan menjadikan master key proxy gratis). Endpoint
  memakai `authenticateToken` dan `walletUserIdFor` untuk mengambil identitas
  wallet; charge ticket dibuat sebelum submit dan dipakai untuk refund.
  - `action === 'credit'`/`upload`: memakai kunci server bila tidak ada API key
    member.
  - `action === 'submit'`: sebelum submit, hitung
    `credit = aa2gen ? 68 : emixKieRequiredCredits(model, quality)`;
    `cost = credit × providerUnitCharge('kie')`; reserve `kie_balance` sekali
    per generate (bukan per slot) memakai charge ticket idempoten.
  - Submit ditolak / network error / 5xx sebelum task id dikonfirmasi → refund
    ticket sekali. Setelah task id ada, kegagalan saat polling TIDAK
    mengembalikan ulang (ticket sudah `used`) — mencegah double refund.
  - Jika member mengirim API key sendiri, jalur lama tidak berubah dan tidak
    memotong `kie_balance`.

### UI Motion & admin

- Motion Kie: bila tidak ada API key member tetapi `kie_balance > 0`, tampilkan
  badge "Saldo Kie internal Rp…" dan generate memakai jalur internal.
  Bila ada API key member, tetap pakai API key member (pilihan eksplisit).
- Menu top up: halaman baru `/topup/kie-ai` (komponen `KieTopup.tsx`),
  meniru `RunningHubTopup.tsx`: pilih nominal/preset, QRIS/VelianPay,
  riwayat top up, polling status, tampilkan saldo & tarif per credit.
  - RouteMeta: `['Top Up Kie AI', 'Top Up']`.
  - Sidebar/Command Palette: entri **Top Up Kie AI** di grup navigasi/top up.
  - `SaldoLayanan.tsx`: kartu **Kie AI** dengan saldo Rupiah dan tautan
    `/topup/kie-ai` (RunningHub tetap ada).
  - `Providers.tsx` → `topupCta('kie')` mengarah ke `/topup/kie-ai`.
- `adminTopup.ts`: Kie **masuk** `WALLETS` sekarang karena ada `kie_topup`
  (`pending`/`all`/`approve`/`inject` memakai tabel itu). Halaman Admin TopUp
  mendapat tab **Kie AI** seperti RunningHub/Clipper.
- Halaman Admin System Settings: tambah bagian "Kunci Server Kie AI" memakai
  komponen `ProviderServerKeySection` yang sudah ada.
- (Catatan koreksi dari review sebelumnya: Kie awalnya tidak masuk WALLETS
  karena top up bukan scope. Setelah user meminta menu top up, keputusannya
  berubah — lihat bagian ini sebagai sumber kebenaran.)
- Halaman Admin TopUp / menu migrasi: kartu "Migrasi Saldo RunningHub → Kie"
  dengan tombol **Preview (dry-run)** dan **Jalankan Migrasi**, menampilkan
  jumlah user & total Rupiah sebelum konfirmasi.
- Saldo Layanan: tambah Kie bila saldo internal tersedia; tidak menghapus
  RunningHub.

### Test

- Unit: migrasi idempoten, dry-run tidak menulis, add-on wallet resolution,
  transaksi gagal tidak menyisakan saldo setengah.
- Relay: submit Kie internal memotong saldo, refund saat upstream menolak,
  admin tidak dipotong, jalur API key member tidak tersentuh.
- Endpoint admin: hanya admin, preview vs apply.
- Gate lokal + build seperti biasa.

## What's left to the builder

- labelling akhir di Motion (badge vs tooltip) mengikuti pola UI yang ada.
- Nama batch id memakai timestamp + admin id; detail tidak perlu ditanyakan.
- Semua keputusan reviewer sudah dijawab di dokumen ini. Tidak ada keputusan
  bisnis yang tersisa — konversi Rp100/credit sudah dipilih user.
