// Seal P2 UI Affiliate Automation (audit ketat 25 Des 2026): peringatan
// varian, harga dinamis wallet, POV tanpa foto karakter, label gaya
// Indonesia, validasi klien, pemetaan foto gagal/grid/storyboard, dan
// sudut hook penasaran + anti-duplikat lawan varian lama.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = readFileSync(path.join(ROOT, 'src/pages/AffiliateAutomation.tsx'), 'utf8')

test('p2-1: peringatan varian <2/padat di panel terpilih, ganti durasi, dan sebelum generate satuan/bulk', () => {
  assert.match(PAGE, /function peringatanVarianProduk\(/)
  assert.match(PAGE, /pamer varian belum aktif/)
  assert.match(PAGE, /itu padat \(tiap varian kurang dari 2,5 detik\)/)
  // Panel campaign terpilih (bagian 3)
  assert.match(PAGE, /const peringatanTerpilih = peringatanVarianProduk\(camp\.style/)
  assert.match(PAGE, /peringatanTerpilih\.map/)
  // Saat ganti durasi campaign terpilih
  const gantiDurasi = PAGE.slice(PAGE.indexOf('const gantiDurasiTerpilih'), PAGE.indexOf('const gantiVarianProdukTerpilih'))
  assert.match(gantiDurasi, /peringatanVarianProduk\(camp\.style, camp\.product_variants, durasiVideoAffiliate\(durasi\)\)/)
  // Sebelum generate satuan dan bulk (di dalam konfirmasi)
  assert.match(PAGE, /const peringatan = peringatanVarianProduk\(camp\?\.style/)
  assert.match(PAGE, /const peringatanBulk = peringatanVarianProduk\(/)
})

test('p2-2: harga generate satuan dinamis dari wallet.price, bukan hardcode Rp150', () => {
  assert.doesNotMatch(PAGE, /Rp ?150/)
  assert.match(PAGE, /const hargaVideo = wallet\?\.price/)
  assert.match(PAGE, /labelHargaVideo/)
  assert.match(PAGE, /Generate video · \{labelHargaVideo\}/)
  assert.match(PAGE, /Biaya generate \{labelHargaVideo\}/)
  // Konfirmasi satuan membaca wallet segar dan menyebut harga + saldo
  assert.match(PAGE, /walletSegar\.price/)
  // Bulk: member tanpa Unlimited diperingatkan eksplisit sebelum konfirmasi
  assert.match(PAGE, /Paket Unlimited TIDAK aktif — antrean bulk wajib paket Unlimited aktif/)
  assert.match(PAGE, /SALDO TIDAK CUKUP/)
})

test('p2-3: POV foto karakter dinonaktifkan + bisa dihapus; label preview foto produk terlihat', () => {
  assert.match(PAGE, /Tidak dipakai untuk gaya POV/)
  assert.match(PAGE, /Tidak dipakai untuk gaya \{labelGaya\(camp\.style\)\}/)
  // Hapus foto karakter di form dan panel campaign terpilih
  assert.ok((PAGE.match(/Hapus foto karakter/g) || []).length >= 3)
  assert.match(PAGE, /gantiFotoTerpilih\('karakter', ''\)/)
  // Label nomor/varian pada preview foto produk (form + panel)
  assert.ok((PAGE.match(/Foto \{i \+ 1\}/g) || []).length >= 2)
})

test('p2-4: label gaya Inggris diterjemahkan + penjelasan; daftar campaign label ramah', () => {
  for (const label of ['Review Santai ala Pengguna', 'Demo Cara Pakai Produk', 'Ulasan Produk', 'Buka Paket / Unboxing', 'Daftar Keunggulan', 'Perbandingan', 'Masalah & Solusi', 'Bercerita']) {
    assert.ok(PAGE.includes(label), `label gaya hilang: ${label}`)
  }
  assert.match(PAGE, /const PENJELASAN_GAYA/)
  assert.match(PAGE, /PENJELASAN_GAYA\[campaign\.style\]/)
  assert.match(PAGE, /\{labelGaya\(c\.style\)\}/)
  // Nilai gaya ke server tidak berubah
  assert.match(PAGE, /const STYLES = \['UGC Product', 'Product Demo'/)
})

test('p2-5: validasi klien field wajib produk/campaign sebelum POST', () => {
  const simpanProduk = PAGE.slice(PAGE.indexOf('const simpanProduk'), PAGE.indexOf('const simpanCampaign'))
  assert.match(simpanProduk, /URL produk wajib diisi/)
  assert.match(simpanProduk, /Nama produk wajib diisi/)
  assert.ok(simpanProduk.indexOf('URL produk wajib diisi') < simpanProduk.indexOf("api('/products'"))
  const simpanCampaign = PAGE.slice(PAGE.indexOf('const simpanCampaign'), PAGE.indexOf('const hapusProduk'))
  assert.match(simpanCampaign, /Pilih produk dulu untuk campaign ini/)
  assert.match(simpanCampaign, /Nama campaign wajib diisi/)
  assert.ok(simpanCampaign.indexOf('Nama campaign wajib diisi') < simpanCampaign.indexOf("api('/campaigns'"))
})

test('p2-6: foto gagal/grid gagal jelas tanpa menggeser label; panel storyboard tidak dikarang', () => {
  assert.match(PAGE, /Generate dibatalkan sebelum saldo dipotong/)
  assert.match(PAGE, /label varian tidak bergeser/)
  assert.match(PAGE, /gagal digabung jadi satu grid referensi/)
  assert.doesNotMatch(PAGE, /media = media\.slice\(0, 2\)/)
  // Jumlah panel storyboard tidak diturunkan dari foto satuan/daftar varian
  assert.doesNotMatch(PAGE, /jumlahFotoProduk: Math\.max\(daftarFoto\.length/)
  assert.doesNotMatch(PAGE, /berisi 3 foto|panel 3 foto|1 gambar = 3 foto/)
})

test('p2-7: sudut pertama hook penasaran; anti-duplikat lawan varian lama campaign', () => {
  const sudut = PAGE.slice(PAGE.indexOf('const SUDUT_VARIAN_SCRIPT'), PAGE.indexOf('const geserSudut'))
  const daftar = [...sudut.matchAll(/^\s+'([^']+)'/gm)].map((m) => m[1])
  assert.ok(daftar.length >= 5)
  assert.match(daftar[0], /hook menantang penasaran/)
  assert.match(PAGE, /Hook tiap varian wajib menantang dan memancing penasaran/)
  // Tanda duplikat ditanam dari varian lama + hook lama disebut di prompt
  assert.match(PAGE, /const varianLama = variants\.filter\(\(v\) => v\.campaign_id === camp\.id\)/)
  assert.match(PAGE, /new Set<string>\(varianLama\.map/)
  assert.match(PAGE, /DILARANG mengulang atau meniru hook\/script varian LAMA/)
})

test('konfirmasi generate modal dalam halaman, bukan dialog bawaan browser', () => {
  // Dialog confirm bawaan bisa dibatalkan otomatis browser embedded,
  // generate tidak pernah mulai — semua jalur wajib modal halaman.
  assert.doesNotMatch(PAGE, /window\.confirm/)
  assert.match(PAGE, /const mintaKonfirmasi = useCallback/)
  assert.match(PAGE, /role="dialog" aria-modal="true"/)
  // Satuan: judul + durasi/gaya/biaya + tombol Ya Generate
  assert.match(PAGE, /judul: 'Generate video varian ini\?'/)
  assert.match(PAGE, /Durasi: \$\{durCamp\} detik/)
  assert.match(PAGE, /tombolYa: 'Ya, Generate'/)
  // Bulk/antrean: jumlah varian + durasi/gaya + tombol Ya Generate Semua
  assert.match(PAGE, /judul: `Generate \$\{antre\.length\} varian \(antrean server\)\?`/)
  assert.match(PAGE, /tombolYa: 'Ya, Generate Semua'/)
  // Biaya/admin tetap disebut di ringkasan modal
  assert.match(PAGE, /Mode admin: tanpa potong saldo\./)
  assert.match(PAGE, />\s*Batal\s*</)
})

// retrigger deploy modal konfirmasi affiliate
