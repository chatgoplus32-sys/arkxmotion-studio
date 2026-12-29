// ─── UI tiga langkah Affiliate Automation V2 (Fase 1 Paket 8) ────────────
// Menguji logika murni src/lib/affiliateV2.ts (gerbang langkah, pemetaan
// status Paket 7, gaya ditawarkan, harga belum ditetapkan, ringkasan truth
// sheet, pratinjau rencana/naskah, suntingan validator) dan keadaan flag
// mati pada registrasi menu/rute. Tanpa server, tanpa generate berbayar.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AFFILIATE_V2_GENERATE_OPEN,
  AFFILIATE_V2_JOB_STATUSES,
  AFFILIATE_V2_PRICE_PER_VIDEO,
  LABEL_STATUS_JOB_V2,
  barisRingkasanTruthSheetV2,
  gayaDitawarkanV2,
  hargaPerluKonfirmasiUlangV2,
  labelHargaPerVideoV2,
  labelHargaV2,
  labelStatusJobV2,
  langkahTerbukaV2,
  modeMintaFotoWajahV2,
  pratinjauNaskahV2,
  pratinjauRencanaV2,
  ringkasanHasilV2,
  validasiProdukV2,
  validasiSuntinganNaskahV2,
} from '../src/lib/affiliateV2.ts'
import { AFFILIATE_V2_ENABLED, AFFILIATE_V2_STYLE_FLAGS } from '../src/lib/featureFlags.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

const SEMUA_GAYA_MENYALA = {
  review_kamera: true,
  pov_pakai: true,
  storytelling: true,
  unboxing: true,
  demo_cara_pakai: true,
  racun_live: true,
} as const

const TRUTH_TERKONFIRMASI = {
  status: 'confirmed' as const,
  product_name: 'Kemeja Linen',
  short_name: '',
  category: 'fashion' as const,
  platform: 'tiktok' as const,
  visible_features: ['warnanya netral'],
  user_claims: [],
  forbidden_claims: [],
  price_text: '',
  promo_text: '',
  price_confirmed_at: null,
  user_used_product: false,
  selected_variant: '',
}

test('flag V2 dan per gaya mati; generate dan harga belum dibuka/ditetapkan', () => {
  assert.equal(AFFILIATE_V2_ENABLED, false)
  assert.ok(Object.values(AFFILIATE_V2_STYLE_FLAGS).every((v) => v === false))
  assert.equal(AFFILIATE_V2_GENERATE_OPEN, false)
  assert.equal(AFFILIATE_V2_PRICE_PER_VIDEO, null)
  assert.equal(labelHargaV2(15), 'Harga belum ditetapkan')
  assert.equal(labelHargaPerVideoV2(), 'Harga per video belum ditetapkan')
})

test('langkah 2 terkunci sebelum ringkasan dikonfirmasi, langkah 3 sesudah gaya+jumlah', () => {
  assert.deepEqual(
    langkahTerbukaV2({ ringkasanDikonfirmasi: false, gayaDipilih: true, jumlahDipilih: true }),
    { langkah2: false, langkah3: false },
  )
  assert.deepEqual(
    langkahTerbukaV2({ ringkasanDikonfirmasi: true, gayaDipilih: false, jumlahDipilih: true }),
    { langkah2: true, langkah3: false },
  )
  assert.deepEqual(
    langkahTerbukaV2({ ringkasanDikonfirmasi: true, gayaDipilih: true, jumlahDipilih: true }),
    { langkah2: true, langkah3: true },
  )
})

test('mode POV dan produk saja tidak meminta foto wajah; wajah+produk opsional', () => {
  assert.equal(modeMintaFotoWajahV2('pov_hands'), false)
  assert.equal(modeMintaFotoWajahV2('product_only'), false)
  assert.equal(modeMintaFotoWajahV2('face_product'), true)
  const page = read('src/pages/AffiliateV2.tsx')
  assert.ok(page.includes('Kosong berarti karakter AI'), 'foto wajah kosong berarti karakter AI terkunci')
  assert.ok(page.includes('tidak menampilkan wajah, jadi foto wajah tidak diminta'))
})

test('gaya flag mati tidak tampil; flag menyala tampil hanya mode/kategori sah', () => {
  assert.deepEqual(gayaDitawarkanV2('fashion', 'face_product'), [], 'semua flag mati berarti kosong')
  const wajah = gayaDitawarkanV2('fashion', 'face_product', SEMUA_GAYA_MENYALA).map((c) => c.key)
  assert.deepEqual(wajah, ['review_kamera', 'unboxing', 'storytelling', 'racun_live'], 'urut release_order, racun_live terakhir')
  const pov = gayaDitawarkanV2('skincare_beauty', 'pov_hands', SEMUA_GAYA_MENYALA).map((c) => c.key)
  assert.deepEqual(pov, ['pov_pakai', 'unboxing', 'demo_cara_pakai'])
  const produkSaja = gayaDitawarkanV2('gadget_elektronik', 'product_only', SEMUA_GAYA_MENYALA).map((c) => c.key)
  assert.deepEqual(produkSaja, ['demo_cara_pakai'])
})

test('seluruh status job Paket 7 terpetakan ke label jujur', () => {
  assert.equal(AFFILIATE_V2_JOB_STATUSES.length, 11)
  for (const status of AFFILIATE_V2_JOB_STATUSES) {
    assert.ok(LABEL_STATUS_JOB_V2[status].length > 0, `label ${status} ada`)
    assert.equal(labelStatusJobV2(status), LABEL_STATUS_JOB_V2[status])
  }
  assert.equal(labelStatusJobV2('queued'), 'Antre')
  assert.equal(labelStatusJobV2('generating'), 'Generate')
  assert.equal(labelStatusJobV2('qa'), 'Pemeriksaan kualitas')
  assert.equal(labelStatusJobV2('retrying'), 'Perbaikan otomatis')
  assert.equal(labelStatusJobV2('delivered'), 'Selesai')
  assert.equal(labelStatusJobV2('refunded'), 'Gagal, saldo kembali')
  assert.equal(labelStatusJobV2('status_aneh'), 'Status tidak dikenal')
})

test('kegagalan sebagian ditampilkan apa adanya, bukan sukses menyeluruh', () => {
  const sembilan = [...Array(9).fill('delivered'), 'refunded']
  assert.equal(ringkasanHasilV2(sembilan), '9 dari 10 selesai, 1 gagal dan saldo kembali')
  assert.equal(ringkasanHasilV2([]), 'Belum ada video di batch ini.')
  assert.equal(
    ringkasanHasilV2(['delivered', 'qa', 'retrying', 'cancelled']),
    '1 dari 4 selesai, 1 dibatalkan, 2 masih berjalan',
  )
})

test('ringkasan truth sheet menandai usulan sistem dan fakta terkonfirmasi', () => {
  const baris = barisRingkasanTruthSheetV2(
    {
      product_name: 'Kemeja Linen',
      category: 'fashion',
      platform: 'tiktok',
      selected_variant: 'Putih',
      visible_features: ['warnanya netral'],
      price_text: 'Rp49 ribu',
    },
    { category: 'detected', product_name: 'user', visible_features: 'imported' },
  )
  const perLabel = new Map(baris.map((b) => [b.label, b]))
  assert.equal(perLabel.get('Nama produk')?.usulanSistem, false)
  assert.equal(perLabel.get('Kategori')?.usulanSistem, true)
  assert.equal(perLabel.get('Kategori')?.nilai, 'Fashion')
  assert.equal(perLabel.get('Platform')?.nilai, 'TikTok (keranjang kuning)')
  assert.equal(perLabel.get('Keunggulan terlihat')?.usulanSistem, true)
  assert.equal(perLabel.get('Harga')?.nilai, 'Rp49 ribu')
})

test('validasi produk memakai gerbang Paket 2: nama, platform, foto, hak foto', () => {
  const galat = validasiProdukV2({ product_name: '', photo_urls: [] }, true)
  const fields = new Set(galat.map((g) => g.field))
  assert.ok(fields.has('product_name'))
  assert.ok(fields.has('platform'))
  assert.ok(fields.has('photo_urls'))
  assert.ok(fields.has('photo_rights_confirmed'))
  const sah = validasiProdukV2(
    {
      product_name: 'Kemeja Linen',
      platform: 'shopee',
      category: 'fashion',
      photo_urls: ['https://contoh.id/foto.jpg'],
      photo_rights_confirmed: true,
    },
    true,
  )
  assert.deepEqual(sah, [])
})

test('harga kedaluwarsa meminta konfirmasi ulang, harga segar tidak', () => {
  const sekarang = new Date('2026-12-29T00:00:00Z')
  assert.equal(
    hargaPerluKonfirmasiUlangV2({ price_text: 'Rp49 ribu', promo_text: '', price_confirmed_at: '2026-12-01T00:00:00Z' }, sekarang),
    true,
  )
  assert.equal(
    hargaPerluKonfirmasiUlangV2({ price_text: 'Rp49 ribu', promo_text: '', price_confirmed_at: '2026-12-28T00:00:00Z' }, sekarang),
    false,
  )
  assert.equal(
    hargaPerluKonfirmasiUlangV2({ price_text: '', promo_text: '', price_confirmed_at: null }, sekarang),
    false,
  )
})

test('pratinjau rencana angle ringkas dan naskah pratinjau lolos validator', () => {
  const rencana = pratinjauRencanaV2({
    style: 'review_kamera',
    category: 'fashion',
    platform: 'tiktok',
    mode: 'face_product',
    batchSize: 15,
  })
  assert.equal(rencana.ok, true)
  assert.equal(rencana.cards.length, 15)
  assert.match(rencana.ringkasan, /15 angle unik, 15 latar berbeda/)
  const naskah = pratinjauNaskahV2({
    truthSheet: TRUTH_TERKONFIRMASI,
    style: 'review_kamera',
    mode: 'face_product',
    cards: rencana.cards.slice(0, 5),
  })
  assert.equal(naskah.length, 5)
  for (const item of naskah) {
    assert.ok(item.dialog.length > 0)
    assert.ok(item.caption.includes('#ad'), 'caption memuat disclosure afiliasi')
    assert.equal(validasiSuntinganNaskahV2(item.dialog, TRUTH_TERKONFIRMASI).bisaSubmit, true)
  }
})

test('suntingan naskah melanggar menampilkan alasan dan tidak bisa disubmit', () => {
  const sapaan = validasiSuntinganNaskahV2(
    'Halo semuanya, kemeja ini paling bagus dan stok terbatas, buruan beli sekarang juga ya teman-teman.',
    TRUTH_TERKONFIRMASI,
  )
  assert.equal(sapaan.bisaSubmit, false)
  assert.ok(sapaan.kegagalan.length > 0)
  const ctaBebas = validasiSuntinganNaskahV2(
    'Detail pendukungnya kelihatan jelas. Kemeja Linen ini warnanya netral dan potongannya longgar untuk acara keluarga. Beli sekarang juga.',
    TRUTH_TERKONFIRMASI,
  )
  assert.equal(ctaBebas.bisaSubmit, false, 'CTA kalimat bebas ditolak gerbang yang sama')
})

test('halaman tiga langkah jujur: generate belum dibuka, tanpa endpoint karangan', () => {
  const page = read('src/pages/AffiliateV2.tsx')
  for (const teks of ['1. Produk', '2. Karakter dan gaya', '3. Generate dan hasil', 'Generate belum dibuka', 'Video pertama menjadi pilot', 'gagal dengan saldo kembali']) {
    assert.ok(page.includes(teks), `halaman memuat "${teks}"`)
  }
  const lib = read('src/lib/affiliateV2.ts')
  for (const endpoint of ['/status', '/truth-sheet']) {
    assert.ok(lib.includes(endpoint), `klien memakai endpoint yang ada ${endpoint}`)
  }
  for (const karangan of ['/generate', '/batch', '/campaign', '/submit']) {
    assert.ok(!lib.includes(`affiliate-v2${karangan}`), `tidak mengarang endpoint ${karangan}`)
    assert.ok(!page.includes(`/api/affiliate-v2${karangan}`), `halaman tidak memanggil ${karangan}`)
  }
  assert.ok(!page.includes("from '@/pages/AffiliateAutomation'"), 'halaman V2 tidak mengimpor halaman lama')
})

test('cek naskah bawaan mati dan jumlah video hanya 5/10/15', () => {
  const page = read('src/pages/AffiliateV2.tsx')
  assert.ok(page.includes('useState(false)') && page.includes('cekNaskah'), 'toggle cek naskah ada')
  assert.match(page, /const \[cekNaskah, setCekNaskah\] = useState\(false\)/)
  const lib = read('src/lib/affiliateV2.ts')
  assert.ok(lib.includes('[5, 10, 15]'), 'jumlah batch terkunci 5/10/15')
})
