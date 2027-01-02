import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  MAKS_KATA_NASKAH_SHOWCASE,
  angkaHarga,
  captionShowcase,
  estimasiBiayaShowcase,
  namaFileShowcase,
  overlayPromoShowcase,
  parseTemplateShowcase,
  serialisasiTemplateShowcase,
  formatHargaRingkas,
  hargaDibaca,
  jumlahSceneShowcase,
  naskahShowcase,
  persenDiskon,
  susunSceneShowcase,
  teksPromoShowcase,
  validasiFormShowcase,
  labelBiayaShowcase,
  hookShowcase,
} from '../src/lib/productShowcase.ts'
import { NAV_ITEMS, searchNav } from '../src/lib/navMenu.ts'

const baca = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const PAGE = baca('src/pages/ProductShowcasePage.tsx')
const APP = baca('src/App.tsx')
const PALETTE = baca('src/components/layout/CommandPalette.tsx')
const META = baca('src/lib/routeMeta.ts')

const FORM = {
  nama: 'Sepatu Running Ringan',
  hargaCoret: '299rb',
  hargaPromo: '149rb',
  keunggulan: ['Ringan & anti slip', 'Bahan premium', '', 'keempat dibuang'],
  cta: 'Klik keranjang kuningnya sekarang!',
}

test('harga bebas terbaca dan terformat ringkas + dibaca suara', () => {
  assert.equal(angkaHarga('299rb'), 299000)
  assert.equal(angkaHarga('Rp149.000'), 149000)
  assert.equal(angkaHarga('1,5jt'), 1500000)
  assert.equal(angkaHarga(''), 0)
  assert.equal(formatHargaRingkas(149000), 'Rp149rb')
  assert.equal(hargaDibaca(149000), 'seratus empat puluh sembilan ribu')
  assert.equal(hargaDibaca(299000), 'dua ratus sembilan puluh sembilan ribu')
})

test('validasi: foto + nama wajib, promo harus lebih murah, keunggulan maks 3', () => {
  assert.equal(validasiFormShowcase(FORM, false).ok, false)
  assert.equal(validasiFormShowcase({ ...FORM, nama: ' ' }, true).ok, false)
  assert.equal(validasiFormShowcase({ ...FORM, hargaPromo: '399rb' }, true).ok, false)
  const ok = validasiFormShowcase(FORM, true)
  assert.ok(ok.ok)
  if (ok.ok) assert.deepEqual(ok.form.keunggulan, ['Ringan & anti slip', 'Bahan premium'])
})

test('naskah natural + teks promo bertahap dari form', () => {
  const ok = validasiFormShowcase(FORM, true)
  assert.ok(ok.ok)
  if (!ok.ok) return
  assert.equal(persenDiskon(ok.form), 50)
  const naskah15 = naskahShowcase(ok.form, 15)
  assert.equal(naskah15.length, 1)
  assert.match(naskah15[0], /Diskon lima puluh persen/)
  assert.match(naskah15[0], /seratus empat puluh sembilan ribu/)
  assert.match(naskah15[0], /keranjang kuning/)
  assert.equal(naskahShowcase(ok.form, 30).length, 2)
  assert.deepEqual(teksPromoShowcase(ok.form), [
    'Ringan & anti slip', 'Bahan premium', 'Rp299rb jadi Rp149rb', 'Diskon 50% Hari Ini', 'Klik keranjang kuningnya sekarang!',
  ])
})

test('scene deterministik: orbit 360, zoom detail, hero, produk konsisten, tanpa teks model', () => {
  const ok = validasiFormShowcase(FORM, true)
  assert.ok(ok.ok)
  if (!ok.ok) return
  const s15 = susunSceneShowcase(ok.form, { gaya: 'premium-iklan', rasio: '9:16', durasi: 15, voiceOn: true })
  assert.equal(s15.length, 1)
  assert.match(s15[0].video_prompt, /360-degree orbit/)
  assert.match(s15[0].video_prompt, /macro zoom/)
  assert.match(s15[0].video_prompt, /hero shot/)
  assert.match(s15[0].video_prompt, /exact same product as the reference photo/)
  assert.match(s15[0].video_prompt, /Do not add any new text/)
  assert.match(s15[0].video_prompt, /Preserve all printed packaging text/)
  assert.match(s15[0].video_prompt, /never redrawn, warped, mirrored/)
  assert.match(s15[0].video_prompt, /Negative prompt: morphing product, changing logo, garbled label text/)
  assert.doesNotMatch(s15[0].video_prompt, /same face|hairstyle|outfit/i)
  assert.match(s15[0].video_prompt, /9:16 portrait/)
  const s30 = susunSceneShowcase(ok.form, { gaya: 'studio-bersih', rasio: '16:9', durasi: 30, voiceOn: false })
  assert.equal(s30.length, 2)
  assert.equal(s30[0].voiceover, '')
  assert.match(s30[1].video_prompt, /Macro close-up/)
})

test('harga ikut pola scene: 15s Rp150, 30s Rp300 pada Rp150/scene', () => {
  assert.equal(jumlahSceneShowcase(15), 1)
  assert.equal(jumlahSceneShowcase(30), 2)
  assert.deepEqual(estimasiBiayaShowcase(15, 150), { scene: 1, total: 150 })
  assert.deepEqual(estimasiBiayaShowcase(30, 150), { scene: 2, total: 300 })
})

test('menu baru sendiri grup Buat Video, bisa dicari, route Pro, palette, routeMeta', () => {
  const item = NAV_ITEMS.find((i) => i.href === '/generate/product-showcase')
  assert.ok(item && item.label === 'Product Showcase 360' && item.group === 'video' && item.pro)
  assert.ok(searchNav('showcase 360').some((i) => i.href === '/generate/product-showcase'))
  assert.ok(searchNav('video produk').some((i) => i.href === '/generate/product-showcase'))
  assert.ok(APP.includes('<Route path="/generate/product-showcase" element={<ProRoute><ProductShowcasePage /></ProRoute>} />'))
  assert.ok(PALETTE.includes("id: 'product-showcase'") && PALETTE.includes("route: '/generate/product-showcase'"))
  assert.ok(META.includes("'/generate/product-showcase': ['Product Showcase 360', 'Buat Video']"))
})

test('halaman: form lengkap, pipeline batch existing, hasil Play/DOWNLOAD/Delete, resume', () => {
  for (const teks of ['Foto Produk', 'Nama Produk', 'Harga Coret', 'Harga Promo', 'Keunggulan (maks 3)', 'CTA Penutup', 'Gaya Showcase', 'Voice-over natural', 'Background music', 'Generate Showcase', 'DOWNLOAD', 'DELETE ALL', 'CANCEL'])
    assert.ok(PAGE.includes(teks), teks)
  assert.ok(PAGE.includes("fetch('/api/animasi/batches'"), 'pipeline batch Animasi existing')
  assert.ok(PAGE.includes('karakterUrl: upFoto.url'), 'foto produk sebagai referensi')
  assert.ok(PAGE.includes("subStyle: 'karaoke'") && PAGE.includes("delivery: 'natural'"))
  assert.ok(PAGE.includes('total === 1') && PAGE.includes('final_url'), '15 detik hasil langsung tanpa merge')
  assert.ok(PAGE.includes('/merge'), '30 detik gabung otomatis')
  assert.ok(PAGE.includes('retry-scene'), 'coba lagi tanpa potong ulang')
  assert.ok(PAGE.includes('audio ambient bawaan model'), 'musik dijelaskan jujur')
  assert.equal(PAGE.split('removeItem(KUNCI_BATCH)').length - 1, 2, 'kunci hanya dilepas hapus/batch hilang, hasil bertahan reload')
})


test('naskah hook-first: tanpa Kenalin, harga+CTA utuh walau keunggulan panjang', () => {
  const ok = validasiFormShowcase({
    nama: 'Serum Wajah Glowing Premium Edisi Terbatas',
    hargaCoret: '299rb', hargaPromo: '149rb',
    keunggulan: ['Mencerahkan dalam tujuh hari pemakaian rutin setiap pagi dan malam hari', 'Kandungan niacinamide dan vitamin c dosis tinggi untuk semua jenis kulit', 'Sudah BPOM dan halal aman untuk ibu hamil dan menyusui sekalipun'],
    cta: 'Klik keranjang kuningnya sekarang!',
  }, true)
  assert.ok(ok.ok)
  if (!ok.ok) return
  for (const durasi of [15, 30]) {
    const scenes = naskahShowcase(ok.form, durasi)
    for (const scene of scenes) {
      assert.doesNotMatch(scene, /Kenalin/)
      assert.ok(scene.trim().split(/\s+/).length <= MAKS_KATA_NASKAH_SHOWCASE, scene)
    }
    assert.match(scenes[scenes.length - 1], /keranjang kuningnya sekarang!$/, 'CTA utuh di akhir scene terakhir')
  }
  assert.match(naskahShowcase(ok.form, 15)[0], /^Stop scroll/)
  assert.match(naskahShowcase(ok.form, 15)[0], /seratus empat puluh sembilan ribu/)
})

test('overlay promo, caption, nama file, template dari form', () => {
  const ok = validasiFormShowcase(FORM, true)
  assert.ok(ok.ok)
  if (!ok.ok) return
  const overlay = overlayPromoShowcase(ok.form)
  assert.equal(overlay.hargaCoret, 'Rp299rb')
  assert.equal(overlay.hargaPromo, 'Rp149rb')
  assert.equal(overlay.badgeDiskon, '-50%')
  assert.deepEqual(overlay.teks, ['DISKON 50%', 'Rp299rb → Rp149rb', 'Klik keranjang kuningnya sekarang!'])
  const caption = captionShowcase(ok.form)
  assert.match(caption, /Sepatu Running Ringan/)
  assert.match(caption, /Rp299rb → Rp149rb \(diskon 50%\)/)
  assert.match(caption, /#racunshopee/)
  assert.match(caption, /Klik keranjang kuning/)
  assert.equal(namaFileShowcase('Sepatu Running Ringan!', 15), 'sepatu-running-ringan-showcase-15detik.mp4')
  const t = parseTemplateShowcase(serialisasiTemplateShowcase({ form: ok.form, gaya: 'lifestyle', rasio: '16:9', durasi: 30 }))
  assert.ok(t && t.form.nama === ok.form.nama && t.gaya === 'lifestyle' && t.durasi === 30)
  assert.equal(parseTemplateShowcase('bukan json'), null)
})

test('halaman: overlay tampil+terbakar unduhan, caption salin, template, wallet asli, panduan foto', () => {
  assert.ok(PAGE.includes('overlayPromo: overlayPromoShowcase(validasi.form)'), 'payload overlay ke server')
  assert.ok(PAGE.includes('DOWNLOAD + OVERLAY') && PAGE.includes('unduhDenganOverlay'), 'overlay dibakar saat unduh')
  assert.ok(PAGE.includes('badgeDiskon') && PAGE.includes('line-through'), 'pratinjau badge + harga coret')
  assert.ok(PAGE.includes('Salin Caption') && PAGE.includes('captionShowcase'))
  assert.ok(PAGE.includes('KUNCI_TEMPLATE') && PAGE.includes('parseTemplateShowcase'))
  assert.ok(PAGE.includes('fetchNexabotWallet'), 'harga/saldo asli')
  assert.ok(PAGE.includes('label/logo menghadap kamera'), 'panduan foto')
  assert.ok(!PAGE.includes('pastikanKarakterKonsisten'), 'tanpa instruksi wajah orang')
})


test('label biaya jujur: gratis tanpa saldo Rp0, berbayar sesuai tarif wallet', () => {
  const gratis = labelBiayaShowcase({ durasi: 15, hargaPerScene: 300, saldo: 0, gratis: true, walletTermuat: true })
  assert.equal(gratis.tombol, 'Gratis · paket aktif')
  assert.ok(!gratis.keterangan.includes('Rp0'))
  assert.equal(gratis.estimasiPerDurasi(30), 'Gratis')
  const bayar = labelBiayaShowcase({ durasi: 15, hargaPerScene: 300, saldo: 37609, gratis: false, walletTermuat: true })
  assert.equal(bayar.tombol, 'estimasi Rp300')
  assert.match(bayar.keterangan, /Saldo kamu Rp37\.609/)
  assert.equal(bayar.estimasiPerDurasi(30), 'estimasi Rp600')
})

test('varian hook viral/problem/penasaran + template hook/voice', () => {
  const ok = validasiFormShowcase(FORM, true)
  assert.ok(ok.ok); if (!ok.ok) return
  assert.match(naskahShowcase(ok.form, 15, 'viral')[0], /Stop scroll/)
  assert.match(naskahShowcase(ok.form, 15, 'problem')[0], /Masih bingung/)
  assert.match(naskahShowcase(ok.form, 15, 'penasaran')[0], /Kok bisa/)
  for (const h of ['viral', 'problem', 'penasaran'] as const) {
    const n = naskahShowcase(ok.form, 15, h)[0]
    assert.ok(n.split(/\s+/).length <= MAKS_KATA_NASKAH_SHOWCASE)
    assert.match(n, /keranjang kuning/)
  }
  assert.equal(hookShowcase('ngawur'), 'viral')
  const t = parseTemplateShowcase(serialisasiTemplateShowcase({ form: ok.form, gaya: 'lifestyle', rasio: '9:16', durasi: 15, hook: 'problem', voice: 'Kore' }))
  assert.ok(t && t.hook === 'problem' && t.voice === 'Kore')
})

test('halaman: download server overlay, cover PNG, voice preview, hook', () => {
  assert.ok(PAGE.includes('unduhHasilUtama') && PAGE.includes('hasilServerOverlay'), 'download utama hasil server')
  assert.ok(PAGE.includes('COVER PNG') && PAGE.includes('unduhCover'))
  assert.ok(PAGE.includes('NARASI_VOICE_OPTIONS') && PAGE.includes('/api/animasi/voice-preview'))
  assert.ok(PAGE.includes('HOOK_SHOWCASE'))
  assert.ok(PAGE.includes('labelBiayaShowcase'))
  assert.ok(!PAGE.includes("Saldo kamu Rp0"), 'tanpa teks saldo membingungkan')
})
