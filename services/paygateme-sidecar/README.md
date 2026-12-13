# PayGateMe Sidecar — pembayaran lisensi member baru

Sidecar Go kecil yang memakai library
[paygateme](https://github.com/hirotomasato/paygateme) (MIT, unofficial
reverse-engineered ShopeePay/GoPay merchant) untuk **channel lisensi saja**.
Gateway existing (VelianPay untuk top-up, pencocok nominal email/Android)
tidak disentuh sama sekali.

Alur: Node membuat baris `license_payments` dengan reference
`license_payments:<id>` → sidecar membuat pembayaran (QRIS dinamis + nominal
unik ala PayGateMe allocator) → feed merchant ShopeePay dipoll realtime →
lunas = sidecar memanggil `POST /api/license/paygateme/callback` → lisensi
aktif otomatis 30 hari. Bila callback terlewat, `GET /api/license/status`
mere konsiliasi dari sidecar; bila sidecar mati, pembayaran tetap bisa
terdeteksi pencocok nominal existing (email mutasi / Android ingest) karena
nominal uniknya tercatat di `amount_total`.

Mode fallback tanpa sidecar: server Node membuat QR dinamis sendiri dari
QRIS statis merchant (port TS paket `qris` upstream di
`server/lib/paygatemeQris.ts`). Aktif bila `PAYGATEME_SIDECAR_URL` kosong
tetapi QRIS statis terisi + PayGateMe diaktifkan di Admin → Lisensi.

Catatan upstream: provider **Shopee production-ready**; provider GoPay
masih in-development dan belum teruji live di upstream. Sidecar ini karena
itu memakai provider Shopee.

## Menyiapkan di VPS

Syarat: Go **1.26.2+** (sesuai `go.mod` upstream).

```bash
cd services/paygateme-sidecar
git clone https://github.com/hirotomasato/paygateme paygateme
go mod tidy
go build -o paygateme-sidecar .
```

Login merchant **sekali** secara interaktif oleh owner (OTP masuk ke HP
owner; sesi disimpan lokal, jangan pernah commit):

```bash
# dari folder services/paygateme-sidecar — memakai tool login upstream:
go run ./paygateme/cmd/login -save "$HOME/.paygateme/session.json"
# - restore flag: go run ./paygateme/cmd/login -restore <file> -save <file>
# - pastikan store terpilih (StoreID tersimpan) saat login pertama.
```

Jalankan sidecar (bind loopback saja):

```bash
PAYGATEME_SESSION_FILE="$HOME/.paygateme/session.json" \
PAYGATEME_STATIC_QRIS='<payload QRIS statis merchant ShopeePay>' \
PAYGATEME_CALLBACK_URL='https://arkxmotion-studio.win/api/license/paygateme/callback' \
PAYGATEME_SECRET='<secret acak panjang>' \
./paygateme-sidecar
# cek: curl -s http://127.0.0.1:8091/health
```

Contoh unit systemd (ringkas, sesuaikan path/user):

```ini
[Unit]
Description=ARKX PayGateMe sidecar (lisensi)
After=network.target

[Service]
WorkingDirectory=/opt/arkxmotion-studio/services/paygateme-sidecar
Environment=PAYGATEME_SESSION_FILE=/home/ubuntu/.paygateme/session.json
Environment=PAYGATEME_STATIC_QRIS=
Environment=PAYGATEME_CALLBACK_URL=https://arkxmotion-studio.win/api/license/paygateme/callback
Environment=PAYGATEME_SECRET=
ExecStart=/opt/arkxmotion-studio/services/paygateme-sidecar/paygateme-sidecar
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

## Konfigurasi server Node (`.env` VPS)

```bash
PAYGATEME_SIDECAR_URL=http://127.0.0.1:8091
PAYGATEME_SECRET=<sama dengan sidecar>          # atau pisahkan:
# PAYGATEME_API_SECRET=<Node -> sidecar>
# PAYGATEME_CALLBACK_SECRET=<sidecar -> Node>
```

Lalu di aplikasi: **Admin → Lisensi Member Baru** → aktifkan PayGateMe →
Simpan. (QRIS statis untuk mode native diisi di panel yang sama dan
divalidasi checksum-nya oleh server sebelum disimpan.)

## Operasional

- `GET /health` sidecar melaporkan `authenticated` — `false` berarti sesi
  merchant expired: ulangi login OTP sekali di VPS (`cmd/login -save`).
- Pembayaran yang dibuat sidecar berakhir mengikuti default library;
  baris lisensi yang pending tetap bisa disetujui manual admin
  (Admin → Lisensi) atau terdeteksi pencocok nominal existing.
- File sesi adalah rahasia setara kredensial merchant: permission 0600,
  di luar repo, jangan dicetak ke log. Sidecar ini tidak pernah me-log
  payload QRIS/cookie/token.
- Library bersifat unofficial/reverse-engineered — perubahan API
  ShopeePay sewaktu-waktu bisa membuat feed gagal; channel VelianPay
  tetap tersedia sebagai cadangan (member bisa memilihnya di halaman
  Lisensi, atau admin mematikan PayGateMe).
