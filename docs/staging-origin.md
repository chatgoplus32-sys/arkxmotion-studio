# Origin staging terpisah (`staging.arkxmotion-studio.win`)

Staging web proyek tim MAAM menyajikan artefak tak tepercaya (hasil AI).
Hari ini artefak itu hidup di `https://arkxmotion-studio.win/staging/...`
dan dilindungi CSP `sandbox` origin buram dari router
(`scripts/maam-staging-router.mjs`, port 8890): skrip artefak tidak bisa
membaca `localStorage`/cookie origin utama walau URL-nya satu domain.

Origin terpisah adalah lapis isolasi terkuat di atas itu: artefak pindah ke
`https://staging.arkxmotion-studio.win/staging/...`, sehingga bahkan tanpa
CSP sandbox pun ia beda origin dari aplikasi utama. Kode sudah siap
(`MAAM_STAGING_ORIGIN` di `server/lib/maamStaging.ts`, `frame-src` CSP utama
sudah mengizinkan host ini, `frame-ancestors` router sudah mengizinkan
aplikasi utama meng-iframe-nya). Yang belum ada hanya DNS + sertifikat +
vhost terpasang di VPS — itu pekerjaan operator, bukan deploy aplikasi.

## DNS yang dibutuhkan

Satu record saja, di panel DNS domain `arkxmotion-studio.win`:

| Tipe | Nama/host | Nilai | TTL |
|---|---|---|---|
| `A` | `staging` | IP VPS yang sama dengan record apex `arkxmotion-studio.win` | 300 saat pemasangan, boleh dinaikkan sesudahnya |

Alternatif yang setara: `CNAME staging → arkxmotion-studio.win`.
Pilih salah satu, jangan keduanya. Catatan:

- **Tidak** perlu wildcard (`*.arkxmotion-studio.win`), record `www`
  tambahan, atau MX/TXT apa pun untuk fitur ini.
- Record `AAAA` hanya bila VPS memang punya IPv6 publik yang melayani
  nginx; AAAA yang menunjuk alamat mati membuat sebagian pengunjung gagal
  membuka staging. Tanpa IPv6, jangan buat AAAA.
- Bila DNS lewat Cloudflare: buat record **DNS only** (awan abu-abu),
  setidaknya sampai sertifikat terbit dan verifikasi lolos. Proxy oranye
  mengubah IP yang terlihat certbot dan bisa menggagalkan tantangan
  HTTP-01/redirect; menyalakannya lagi sesudahnya keputusan terpisah
  (perhatikan mode SSL harus Full/Strict, bukan Flexible).
- Bila domain punya record `CAA`, pastikan `letsencrypt.org` diizinkan,
  kalau tidak penerbitan sertifikat ditolak.

Cek propagasi sebelum lanjut (dari mana saja):

```bash
dig +short staging.arkxmotion-studio.win A
dig +short arkxmotion-studio.win A   # kedua IP harus sama
```

## Urutan pemasangan di VPS

Urutan penting: vhost mereferensikan file sertifikat, jadi memasang vhost
sebelum sertifikat ada membuat `nginx -t` gagal.

```bash
# 1) Sertifikat (DNS harus sudah menunjuk VPS ini).
#    certonly = certbot tidak menulis vhost; vhost-nya dari repo.
sudo certbot certonly --nginx -d staging.arkxmotion-studio.win

# 2) Pasang vhost dari repo (nginx/staging.arkxmotion-studio.win.conf).
sudo cp /opt/arkxmotion-studio/nginx/staging.arkxmotion-studio.win.conf \
  /etc/nginx/sites-available/staging.arkxmotion-studio
sudo ln -s /etc/nginx/sites-available/staging.arkxmotion-studio \
  /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# 3) Arahkan URL staging yang dibagikan aplikasi ke origin baru.
#    Tambahkan/ubah di /opt/arkxmotion-studio/.env:
#      MAAM_STAGING_ORIGIN=https://staging.arkxmotion-studio.win
pm2 restart arkxmotion
```

Router staging (:8890) tidak perlu diubah/di-restart untuk ini: ia melayani
path `/staging/...` yang sama di kedua origin, dan CSP sandbox-nya tetap
berlaku sebagai lapis kedua. Perbaruan sertifikat ikut cron certbot yang
sudah ada (`certbot renew` + reload nginx).

## Verifikasi

```bash
bash scripts/verify-nginx-csp.sh --live \
  --staging https://staging.arkxmotion-studio.win
```

Yang harus terbukti: root staging `404` (tidak ada aplikasi utama di origin
ini), `/staging/` menjawab dari router dengan CSP sandbox (bukan CSP
utama), `http://` redirect ke `https://`, dan cek origin utama tetap lolos
(CSP persis sama dengan repo, `/studio/` tanpa login ditolak gerbang Pro,
URL tak dikenal `404`). Sesudah itu buka satu pratinjau web proyek dari
panel MAAM: iframe harus memuat dari host staging.

## Rollback

Kosongkan `MAAM_STAGING_ORIGIN` di `.env`, `pm2 restart arkxmotion`, hapus
symlink `sites-enabled/staging.arkxmotion-studio`, `nginx -t`, reload.
Staging kembali ke `/staging/` origin utama dengan perlindungan CSP sandbox
yang sama seperti sebelum migrasi. Record DNS dan sertifikat boleh dibiarkan.

## Hubungannya dengan CSP aplikasi utama

- `frame-src 'self' https://staging.arkxmotion-studio.win` di
  `server/lib/securityHeaders.ts` (dan cerminnya di
  `nginx/arkxmotion-studio.conf`) sudah mengizinkan iframe pratinjau dari
  origin ini; tidak ada perubahan CSP yang dibutuhkan saat aktivasi.
- Sisa kelonggaran CSP yang disadari (bukan kelalaian): `style-src-attr
  'unsafe-inline'` karena React `style={{...}}` di mana-mana, dan
  `connect-src https:` karena frontend mengunduh/mengunggah media hasil
  dari host CDN provider yang dinamis per job. Syarat mencabut keduanya
  dicatat di komentar `server/lib/securityHeaders.ts`.
