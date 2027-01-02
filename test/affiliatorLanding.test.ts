import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = readFileSync(path.join(ROOT, 'src/pages/AffiliatorLandingPage.tsx'), 'utf8')
const APP = readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8')
const ROUTE_META = readFileSync(path.join(ROOT, 'src/components/seo/RouteMeta.tsx'), 'utf8')
const LANDING = readFileSync(path.join(ROOT, 'src/pages/LandingPage.tsx'), 'utf8')
const SITEMAP = readFileSync(path.join(ROOT, 'public/sitemap.xml'), 'utf8')
const NGINX = readFileSync(path.join(ROOT, 'nginx/arkxmotion-studio.conf'), 'utf8')

/**
 * Landing khusus affiliator (/affiliator): guard source-level supaya
 * route, meta, dan kejujuran copy tidak hilang diam-diam.
 */

test('route /affiliator publik terdaftar dan file halamannya ada', () => {
  assert.ok(existsSync(path.join(ROOT, 'src/pages/AffiliatorLandingPage.tsx')))
  assert.ok(APP.includes('path="/affiliator"'), 'route /affiliator tidak terdaftar di App.tsx')
  assert.ok(APP.includes('AffiliatorLandingPage'), 'komponen landing affiliator tidak diimpor')
  // Publik: route harus di luar ProtectedRoute (sejajar landing utama).
  const routeAt = APP.indexOf('path="/affiliator"')
  const protectedAt = APP.indexOf('<ProtectedRoute>')
  assert.ok(routeAt > 0 && protectedAt > routeAt, 'route /affiliator harus publik, sebelum ProtectedRoute')
})

test('meta SEO /affiliator ada dan masuk sitemap', () => {
  assert.ok(ROUTE_META.includes("'/affiliator'"), 'meta /affiliator tidak ada di RouteMeta')
  assert.ok(SITEMAP.includes('https://arkxmotion-studio.win/affiliator'), '/affiliator tidak ada di sitemap')
})

test('landing utama menautkan ke halaman affiliator', () => {
  assert.ok(LANDING.includes('to="/affiliator"'), 'tautan /affiliator tidak ada di landing utama')
})

test('copy utama: janji hasil affiliator dan CTA daftar', () => {
  assert.ok(PAGE.includes('Foto Produk Jadi'), 'hero janji hasil tidak ada')
  assert.ok(PAGE.includes('Video Jualan 15 Detik'), 'hero 15 detik tidak ada')
  assert.ok(PAGE.includes('Tanpa syuting. Tanpa pegang produknya.'), 'pembeda utama tidak ada')
  assert.ok(PAGE.includes('Daftar & Bikin Video Pertamamu'), 'CTA utama tidak ada')
  assert.ok(PAGE.includes('keranjang kuning'), 'CTA keranjang kuning tidak disebut')
})

test('harga jujur: lisensi + token terpisah, tarif dari server', () => {
  assert.ok(PAGE.includes('DEFAULT_LICENSE_FEE'), 'harga lisensi harus dari konstanta bersama')
  assert.ok(PAGE.includes('/api/license/config'), 'harga lisensi harus diambil live dari server')
  assert.ok(PAGE.includes('/api/public/pricing'), 'tarif showcase harus diambil live dari server')
  assert.ok(PAGE.includes('Token Generate'), 'token terpisah harus dijelaskan')
  assert.ok(PAGE.includes('direfund otomatis'), 'refund bagian gagal harus disebut')
})

test('klaim bonus + referral sesuai sistem, tanpa demo gratis/bukti sosial karangan', () => {
  // Bonus member baru + referral 25% tunai sudah aktif; angkanya dari server.
  assert.ok(PAGE.includes('bonus saldo'), 'klaim bonus saldo member baru harus tampil')
  assert.ok(PAGE.includes('video pertamamu'), 'bonus harus dikaitkan ke video pertama')
  assert.ok(PAGE.includes('newMemberBonus'), 'angka bonus harus diambil dari config server')
  assert.ok(PAGE.includes('bonusAktif'), 'klaim bonus harus bisa disembunyikan kill switch')
  assert.ok(PAGE.includes('Komisi referral'), 'klaim komisi referral harus tampil')
  assert.ok(PAGE.includes('ditarik tunai'), 'referral tunai harus disebut')
  assert.ok(PAGE.includes('transaksi') && PAGE.includes('teman berikutnya'), 'komisi berulang harus disebut')
  assert.ok(PAGE.includes('DEFAULT_NEW_MEMBER_BONUS'), 'fallback bonus dari konstanta bersama')
  assert.ok(PAGE.includes('DEFAULT_REFERRAL_RATE'), 'fallback rate referral dari konstanta bersama')
  // Yang tetap tidak boleh: demo/trial gratis, referral 30%, testimoni karangan.
  assert.ok(!/demo gratis|gratis 1x|trial gratis/i.test(PAGE.replace(/Tidak ada\s*\n?\s*\*? demo gratis[^\n]*/, '')), 'klaim demo/trial gratis tidak boleh tampil')
  assert.ok(!/komisi 30%|referral 30%/i.test(PAGE), 'klaim referral 30% tidak boleh tampil')
  assert.ok(!/testimoni/i.test(PAGE.replace(/testimoni, jumlah member[^\n]*/, '')), 'testimoni karangan tidak boleh tampil')
  assert.ok(!PAGE.includes('Video Produk Massal'), 'tools yang sudah dihapus tidak boleh disebut')
})

test('konstanta klien bonus/referral sama dengan server', () => {
  const client = readFileSync(path.join(ROOT, 'src/lib/license.ts'), 'utf8')
  const serverLicense = readFileSync(path.join(ROOT, 'server/lib/license.ts'), 'utf8')
  const serverAffiliate = readFileSync(path.join(ROOT, 'server/lib/affiliate.ts'), 'utf8')
  assert.match(serverLicense, /NEW_MEMBER_BONUS_DEFAULT = 3000/)
  assert.match(client, /DEFAULT_NEW_MEMBER_BONUS = 3000/)
  assert.match(serverAffiliate, /AFFILIATE_RATE = 25/)
  assert.match(client, /DEFAULT_REFERRAL_RATE = 25/)
  assert.match(serverAffiliate, /MIN_WITHDRAWAL = 50000/)
  assert.match(client, /DEFAULT_REFERRAL_MIN_WITHDRAWAL = 50000/)
})

test('atribusi promosi diteruskan ke halaman daftar', () => {
  assert.ok(PAGE.includes("'ref'"), 'kode referral harus diteruskan ke /register')
  assert.ok(PAGE.includes('utm_source'), 'UTM harus diteruskan ke /register')
})

test('nginx: /affiliator dilayani 200, bukan 404 shell SPA', () => {
  // Whitelist rute aplikasi memuat affiliator.
  assert.ok(NGINX.includes('|affiliator|'), 'affiliator tidak ada di whitelist rute nginx')
  // Dan ada location exact di dalam blok terkelola deploy (satu-satunya
  // bagian conf yang disinkronkan ke vhost live tiap deploy).
  const blokMulai = NGINX.indexOf('# >>> ARKX STUDIO')
  const blokAkhir = NGINX.indexOf('# <<< ARKX STUDIO')
  const lokasi = NGINX.indexOf('location = /affiliator')
  assert.ok(blokMulai > 0 && blokAkhir > blokMulai, 'penanda blok nginx tidak ditemukan')
  assert.ok(lokasi > blokMulai && lokasi < blokAkhir, 'location /affiliator harus di dalam blok terkelola deploy')
})
