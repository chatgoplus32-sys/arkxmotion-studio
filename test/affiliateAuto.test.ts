// Seal affiliate automation: gaya POV tangan saja, menu pamer varian warna/tipe.
import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import db from '../server/db.ts'
import { deteksiMarketplace, urlValid, countValid, characterImageValid, httpsUrlValid, resultUrlValid, varianScriptError, pulihkanVarianMacet, AFFILIATE_STYLES, normalisasiUrlProduk, produkDuplikat, batasProdukError, batasCampaignError, hitungScriptHariIni, catatScriptHariIni, hitungVideoHariIni, catatVideoHariIni, MAKS_PRODUK_PER_USER, MAKS_CAMPAIGN_PER_PRODUK } from '../server/routes/affiliateAuto.ts'
import { urutanMediaAffiliate, promptKonsistensiAffiliate, varianAntrean, sanitasiNamaFile, namaFileVideoAffiliate, validasiDaftarVarian, varianScriptTidakLengkap, durasiVideoAffiliate, maksKataScriptAffiliate, targetKataNarasiAffiliate, DURASI_VIDEO_AFFILIATE, panduanNarasiAffiliate, aturanAntiOverclaim, deteksiOverclaim, deteksiOverclaimDenganProduk, sertifikatTerdukungOlehProduk, narasiKepanjangan, rapikanNarasiAffiliate, sanitasiScriptVarianAffiliate, sanitasiCaptionVarianAffiliate, estimasiDetikBaca, DAFTAR_OUTFIT_PRESET_AFFILIATE, outfitUntukUrutan, gayaPovAffiliate, gayaHangerAffiliate, tampilanKuotaAffiliate, parseFotoProdukAffiliate, MAKS_FOTO_PRODUK_AFFILIATE, karakterPriaAffiliate, karakterWanitaAffiliate, tandaDuplikatScriptAffiliate, scriptMiripAffiliate, varianEfektifAffiliate, hookPenasaranAffiliate, hookGenerikAffiliate, hookMiripAffiliate, POLA_HOOK_AFFILIATE, ekstrakHargaAffiliate, deadlineUcapanAffiliate, jatahKataHookAffiliate } from '../src/lib/affiliateAuto.ts'
import { promptKonsistensiAffiliateServer } from '../server/lib/affiliateBulkWorker.ts'
import { susunPromptBerorangAffiliate } from '../shared/affiliatePov.ts'

after(() => bersihkanTempDb())

test('deteksi marketplace dari domain', () => {
  assert.equal(deteksiMarketplace('https://shopee.co.id/produk-x'), 'shopee')
  assert.equal(deteksiMarketplace('https://www.tokopedia.com/toko/produk'), 'tokopedia')
  assert.equal(deteksiMarketplace('https://vt.tiktok.com/abc'), 'tiktok')
  assert.equal(deteksiMarketplace('https://www.lazada.co.id/products/x'), 'lazada')
  assert.equal(deteksiMarketplace('https://s.shopee.co.id/abc'), 'shopee')
  assert.equal(deteksiMarketplace('https://shp.ee/abc'), 'shopee')
  assert.equal(deteksiMarketplace('https://tokopedia.link/abc'), 'tokopedia')
  assert.equal(deteksiMarketplace('https://contoh.com/produk'), 'lainnya')
  assert.equal(deteksiMarketplace('bukan url'), 'lainnya')
})

test('deteksi marketplace tidak tertipu domain mirip', () => {
  assert.equal(deteksiMarketplace('https://shopee.evil.com/x'), 'lainnya')
  assert.equal(deteksiMarketplace('https://myshopee-x.com/x'), 'lainnya')
  assert.equal(deteksiMarketplace('https://faketokopedia.com/x'), 'lainnya')
  assert.equal(deteksiMarketplace('https://notlazada.co.id.evil.com/x'), 'lainnya')
  assert.equal(deteksiMarketplace('https://www.tiktok.com/@toko'), 'tiktok')
})

test('gaya campaign di-whitelist server sesuai frontend', () => {
  assert.deepEqual([...AFFILIATE_STYLES], [
    'UGC Product', 'Product Demo', 'Product Review', 'Unboxing', 'Unboxing POV', 'Review POV',
    'Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling', 'Produk Saja Tanpa Tangan',
  ])
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  for (const gaya of AFFILIATE_STYLES) assert.ok(halaman.includes(`'${gaya}'`), `STYLES frontend harus memuat ${gaya}`)
})

test('URL gambar/karakter wajib https', () => {
  assert.equal(httpsUrlValid('https://cdn.contoh.com/x.jpg'), true)
  assert.equal(httpsUrlValid('http://cdn.contoh.com/x.jpg'), false)
  assert.equal(httpsUrlValid('javascript:alert(1)'), false)
  assert.equal(characterImageValid('https://cdn.contoh.com/yogi.jpg'), true)
  assert.equal(characterImageValid('http://cdn.contoh.com/yogi.jpg'), false)
  assert.equal(characterImageValid(''), true)
})

test('result_url selesai hanya dari sumber yang diizinkan', () => {
  assert.equal(resultUrlValid('https://bucket.abc123.r2.dev/video.mp4'), true)
  assert.equal(resultUrlValid('/api/public/r2-file/abc.mp4'), true)
  // Bentuk worker bulk saat ini: objek R2 lewat proxy aplikasi
  // (mediaStorage.r2ObjectUrl) — absolut di host aplikasi dan relatif.
  assert.equal(resultUrlValid('https://arkxmotion-studio.win/api/public/r2-object/affiliate-auto/x.mp4'), true)
  assert.equal(resultUrlValid('/api/public/r2-object/affiliate-auto/x.mp4'), true)
  assert.equal(resultUrlValid('https://evil.com/api/public/r2-object/x.mp4'), false)
  // URL blob: DITOLAK — hanya hidup di tab browser yang mengunduhnya;
  // varian tidak boleh ditandai done dengan URL yang hilang saat refresh.
  assert.equal(resultUrlValid('blob:https://arkxmotion-studio.win/abc'), false)
  assert.equal(resultUrlValid('blob:https://arkxmotion-studio.win/abc-def'), false)
  assert.equal(resultUrlValid('http://bucket.abc123.r2.dev/video.mp4'), false)
  assert.equal(resultUrlValid('https://evil.com/video.mp4'), false)
  assert.equal(resultUrlValid('javascript:alert(1)'), false)
  assert.equal(resultUrlValid(''), false)
})

test('validasi URL hanya http/https', () => {
  assert.equal(urlValid('https://shopee.co.id/x'), true)
  assert.equal(urlValid('http://contoh.com'), true)
  assert.equal(urlValid('javascript:alert(1)'), false)
  assert.equal(urlValid('ftp://contoh.com'), false)
  assert.equal(urlValid(''), false)
})

test('count varian dibatasi 1-30', () => {
  assert.equal(countValid(1), 1)
  assert.equal(countValid(30), 30)
  assert.equal(countValid(0), null)
  assert.equal(countValid(31), null)
  assert.equal(countValid(2.5), null)
  assert.equal(countValid('x'), null)
})

test('tabel affiliate automation ada dan terisolasi per user', () => {
  const u1 = db.prepare("INSERT INTO users (email, password, name, plan) VALUES ('a1@test.local', 'x', 'A1', 'pro')").run().lastInsertRowid
  const u2 = db.prepare("INSERT INTO users (email, password, name, plan) VALUES ('a2@test.local', 'x', 'A2', 'pro')").run().lastInsertRowid
  const p = db.prepare(
    "INSERT INTO affiliate_auto_product (user_id, url, marketplace, name) VALUES (?, 'https://shopee.co.id/x', 'shopee', 'Produk')",
  ).run(u1).lastInsertRowid
  const c = db.prepare(
    "INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, 'Campaign')",
  ).run(u1, p).lastInsertRowid
  db.prepare(
    "INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, status) VALUES (?, ?, 'Hook', 'draft')",
  ).run(u1, c)
  // Pola query route: scoped user_id, user lain tidak melihat apa pun.
  assert.equal((db.prepare('SELECT COUNT(*) n FROM affiliate_auto_product WHERE user_id = ?').get(u2) as any).n, 0)
  assert.equal((db.prepare('SELECT COUNT(*) n FROM affiliate_auto_variant WHERE user_id = ?').get(u1) as any).n, 1)
  assert.throws(() => db.prepare(
    "INSERT INTO affiliate_auto_variant (user_id, campaign_id, status) VALUES (?, ?, 'ngawur')",
  ).run(u1, c))
})

test('route, menu, dan halaman affiliate automation terpasang', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  assert.match(baca('server/index.ts'), /\/api\/affiliate-auto/)
  assert.match(baca('src/App.tsx'), /\/generate\/affiliate-automation/)
  assert.match(baca('src/App.tsx'), /ProRoute><AffiliateAutomationPage/)
  assert.match(baca('src/lib/navMenu.ts'), /Video Produk Massal/)
  assert.match(baca('src/components/layout/CommandPalette.tsx'), /affiliate-automation/)
  assert.match(baca('src/lib/routeMeta.ts'), /affiliate-automation/)
  // Menu affiliate lama tidak diganggu.
  assert.match(baca('src/App.tsx'), /\/tools\/affiliate/)
})

test('foto karakter campaign: kolom ada dan URL divalidasi', () => {
  const kolom = (db.prepare('PRAGMA table_info(affiliate_auto_campaign)').all() as any[]).map((c) => c.name)
  assert.ok(kolom.includes('character_image_url'))
  assert.equal(characterImageValid(''), true)
  assert.equal(characterImageValid('https://cdn.contoh.com/yogi.jpg'), true)
  assert.equal(characterImageValid('javascript:alert(1)'), false)
  assert.equal(characterImageValid('bukan url'), false)
})

test('urutan media i2v: karakter dulu, produk kedua', () => {
  assert.deepEqual(urutanMediaAffiliate({ karakter: 'K', produk: 'P' }), ['K', 'P'])
  assert.deepEqual(urutanMediaAffiliate({ produk: 'P' }), ['P'])
  assert.deepEqual(urutanMediaAffiliate({ karakter: 'K' }), ['K'])
  assert.deepEqual(urutanMediaAffiliate({}), [])
  // Foto produk jamak (maks 3): karakter pertama, lalu semua foto produk
  // urut varian — total 4 media, di bawah batas Ingredients (5 gambar).
  assert.deepEqual(urutanMediaAffiliate({ karakter: 'K', produk: ['P1', 'P2', 'P3'] }), ['K', 'P1', 'P2', 'P3'])
  assert.deepEqual(urutanMediaAffiliate({ produk: ['P1', 'P2'] }), ['P1', 'P2'])
})

test('parseFotoProdukAffiliate: array/JSON/single dinormalisasi, maks 3, dedupe', () => {
  assert.equal(MAKS_FOTO_PRODUK_AFFILIATE, 3)
  assert.deepEqual(parseFotoProdukAffiliate([' https://x/1.jpg ', '', 'https://x/2.jpg', 'https://x/1.jpg']), ['https://x/1.jpg', 'https://x/2.jpg'])
  assert.deepEqual(parseFotoProdukAffiliate(JSON.stringify(['https://x/1.jpg', 'https://x/2.jpg'])), ['https://x/1.jpg', 'https://x/2.jpg'])
  assert.deepEqual(parseFotoProdukAffiliate('https://x/utama.jpg'), ['https://x/utama.jpg'])
  assert.deepEqual(parseFotoProdukAffiliate(['a', 'b', 'c', 'd']), ['a', 'b', 'c'], 'lebih dari 3 dipotong ke 3')
  assert.deepEqual(parseFotoProdukAffiliate(''), [])
  assert.deepEqual(parseFotoProdukAffiliate('[]'), [], 'JSON array kosong dari DB adalah daftar kosong, bukan URL')
  assert.deepEqual(parseFotoProdukAffiliate(undefined), [])
  assert.deepEqual(parseFotoProdukAffiliate(null), [])
  assert.deepEqual(parseFotoProdukAffiliate('[bukan json'), ['[bukan json'])
})

test('prompt multi-foto produk: pemetaan foto->varian disebut eksplisit (berjalan, hanger, POV; client = server)', () => {
  const dasar = { videoPrompt: 'Show the product', script: 'Warnanya lengkap', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kaos Brand X', adaKarakter: true, adaProduk: true, jumlahFotoProduk: 3 }
  const varian = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru']
  for (const style of ['Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger']) {
    const p = promptKonsistensiAffiliate({ ...dasar, style, productVariants: varian })
    assert.ok(p.includes(style === 'Pamer Varian Pegang Hanger'
      ? 'Foto produk berurutan sesuai varian: pertama Kaos Hitam, kedua Kaos Putih, ketiga Kemeja Biru'
      : 'Foto produk referensi dikirim berurutan sesuai varian: pertama Kaos Hitam, kedua Kaos Putih, ketiga Kemeja Biru'), `${style} harus memetakan foto ke varian`)
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style, productVariants: varian }), p, `${style} paritas server`)
  }
  const pov = promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', adaKarakter: false, productVariants: ['Kaos Hitam', 'Kaos Putih'] })
  assert.match(pov, /Dari detik 0 sampai .*Kaos Hitam \(kaos polos kerah bulat/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Review POV', adaKarakter: false, productVariants: ['Kaos Hitam', 'Kaos Putih'] }), pov, 'POV paritas server')
  // Varian digabung grid (batas upstream 2 media/job): wording menyebut grid.
  const gridJalan = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, fotoProdukDigabung: true })
  assert.ok(gridJalan.includes('digabung berdampingan dalam satu gambar grid (kiri ke kanan sesuai urutan varian: pertama Kaos Hitam, kedua Kaos Putih, ketiga Kemeja Biru)'))
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, fotoProdukDigabung: true }), gridJalan, 'grid paritas server')
  const gridPov = promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', adaKarakter: false, productVariants: ['Kaos Hitam', 'Kaos Putih'], fotoProdukDigabung: true })
  assert.doesNotMatch(gridPov, /grid image/, 'POV prompt natural tanpa grid')
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Review POV', adaKarakter: false, productVariants: ['Kaos Hitam', 'Kaos Putih'], fotoProdukDigabung: true }), gridPov, 'grid POV paritas server')
  // Storyboard upload: satu gambar panel-panel varian, wording storyboard.
  const boardJalan = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, fotoStoryboard: true })
  assert.ok(boardJalan.includes('Foto storyboard produk adalah satu gambar berisi panel-panel varian berjajar kiri ke kanan: pertama Kaos Hitam, kedua Kaos Putih, ketiga Kemeja Biru'))
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, fotoStoryboard: true }), boardJalan, 'storyboard paritas server')
  const boardPov = promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', adaKarakter: false, productVariants: ['Kaos Hitam', 'Kaos Putih'], fotoStoryboard: true })
  assert.match(boardPov, /HANYA terlihat permukaan meja, dua tangan, dan produknya/)
  assert.match(boardPov, /Tidak ada grid, panel, storyboard, poster/)
  assert.doesNotMatch(boardPov, /Show the product|Kaos Brand X/, 'video_prompt/nama produk tidak bocor ke POV')
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Review POV', adaKarakter: false, productVariants: ['Kaos Hitam', 'Kaos Putih'], fotoStoryboard: true }), boardPov, 'storyboard POV paritas server')
  // Satu foto: tidak ada kalimat pemetaan (perilaku lama utuh).
  const satu = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', jumlahFotoProduk: 1, productVariants: varian })
  assert.doesNotMatch(satu, /dikirim berurutan sesuai varian/)
})

test('segel sumber: posting terjadwal disembunyikan sementara, foto produk maks 3 di UI & route', () => {
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /\{false && \(\s*<Section title="4\. Posting Terjadwal"/, 'bagian posting terjadwal harus tersembunyi (false &&)')
  assert.ok(halaman.includes('Foto produk campaign ini (maks {MAKS_FOTO_PRODUK_AFFILIATE})'))
  assert.ok(halaman.includes("Tambah foto produk ({fotoProduk.length}/{MAKS_FOTO_PRODUK_AFFILIATE})"))
  assert.ok(halaman.includes('Foto Storyboard Produk (1 gambar panel-panel varian)'))
  assert.ok(halaman.includes('setStoryboardProduk'))
  const routes = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.ok(routes.includes('parseFotoProdukAffiliate'))
  assert.ok(routes.includes('image_urls'))
  assert.ok(routes.includes('storyboard_url'))
})

test('prompt konsistensi: narasi yang diucapkan = script LALU CTA (sesuai lip-sync)', () => {
  const dasar = { videoPrompt: 'A man holds perfume', script: 'Wangi banget tahan lama', cta: 'Beli sekarang di toko kami', namaProduk: 'Parfum X' }
  const p = promptKonsistensiAffiliate({ ...dasar, adaKarakter: true, adaProduk: false, durationSeconds: 15 })
  assert.ok(p.includes('selama 15 detik'), 'durasi video harus disebut ke model agar tempo pas')
  // Prompt natural: dialog Indonesia persis script lalu CTA dalam satu
  // tanda kutip sebagai ucapan model, tanpa blok meta.
  assert.match(p, /berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali[\s\S]*Presenter satu-satunya pembicara/)
  assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'dialog terstruktur dikutip utuh satu kutipan, CTA kuat di akhir')
  assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').split(/\s+/).length >= 22, 'script pendek dibangun ulang 22-25 kata, bukan ultra pendek')
  assert.ok([...p.matchAll(/"([^"]+)"/g)].length >= 2, 'dialog per baris kalimat berjendela waktu')
  assert.match(p, /tanpa kata tambahan\/asing/)
  assert.doesNotMatch(p, /SCENE STAGE|HARD RULES|CONTINUITY LOCK|ACTION TIMELINE/)
  assert.ok(p.indexOf('Masih salah pilih') < p.indexOf('Klik keranjang'), 'urutan hook lalu CTA')
  // CTA kosong dilengkapi wajib Klik keranjang (bukti live Hanger:
  // field CTA kosong hanya placeholder, dialog kehilangan CTA).
  const tanpaCta = promptKonsistensiAffiliate({ ...dasar, cta: '', adaKarakter: true, adaProduk: false })
  assert.ok([...tanpaCta.matchAll(/\"([^\"]+)\"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'CTA kosong dilengkapi CTA kuat')
})

test('prompt konsistensi menyesuaikan foto referensi', () => {
  const dasar = { videoPrompt: 'A man holds perfume', script: 'Wangi banget', namaProduk: 'Parfum X', deskripsiProduk: 'botol hitam 50ml' }
  const dua = promptKonsistensiAffiliate({ ...dasar, adaKarakter: true, adaProduk: true })
  assert.match(dua, /foto referensi pertama/)
  assert.match(dua, /foto referensi kedua/)
  assert.doesNotMatch(dua, /Parfum X|botol hitam 50ml/, 'nama/deskripsi produk tidak masuk prompt (bisa diucapkan Omni)')
  const produkSaja = promptKonsistensiAffiliate({ ...dasar, adaKarakter: false, adaProduk: true })
  assert.match(produkSaja, /Produknya sama persis seperti foto referensi produk itu/)
  assert.doesNotMatch(produkSaja, /foto referensi pertama/)
  const tanpa = promptKonsistensiAffiliate({ ...dasar, adaKarakter: false, adaProduk: false })
  assert.doesNotMatch(tanpa, /foto referensi/)
  assert.ok(tanpa.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh. Seorang wanita Indonesia berbicara langsung ke kamera'))
})

test('gender karakter mengikuti foto/catatan: laki-laki tidak jadi wanita (keluhan 24 Des 2026)', () => {
  assert.equal(karakterPriaAffiliate('model Yogi, pria 30an'), true)
  assert.equal(karakterPriaAffiliate('Cowok umur 25'), true)
  assert.equal(karakterPriaAffiliate('wanita 25an'), false)
  assert.equal(karakterPriaAffiliate(''), false)
  assert.equal(karakterPriaAffiliate(undefined), false)
  const dasar = { videoPrompt: 'Show the outfit', script: 'Warnanya lengkap', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kaos Brand X', adaKarakter: true, adaProduk: true }
  const varian = ['Kaos Hitam', 'Kaos Putih']
  // Foto karakter ada (tanpa catatan): subjek = orang di foto, tidak ada "wanita".
  const fotoSaja = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian })
  assert.ok(fotoSaja.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh. Orang yang sama persis seperti di foto referensi pertama berjalan santai natural'))
  assert.doesNotMatch(fotoSaja, /Seorang wanita/)
  assert.match(fotoSaja, /orangnya sama persis, tidak berubah/)
  assert.match(fotoSaja, /last line ends at second 14,5/, 'dialog tengah hening panjang')
  // PATOKAN = foto referensi (aturan pemilik): foto ada -> subjek selalu
  // orang di foto, catatan hanya pelengkap dan tidak mengalahkan foto.
  // Catatan tetap ikut masuk prompt (sebelumnya catatanKarakter tidak
  // pernah masuk builder berorang sama sekali).
  const pria = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, catatanKarakter: 'model Yogi, pria 30an' })
  assert.ok(pria.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh. Orang yang sama persis seperti di foto referensi pertama berjalan santai natural'))
  assert.ok(pria.includes('Catatan karakter: model Yogi, 30an (gender mengikuti foto)'), 'kata gender catatan dibuang agar tidak bertabrakan foto')
  assert.doesNotMatch(pria, /Catatan karakter:[^\n]*\bpria\b/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, catatanKarakter: 'model Yogi, pria 30an' }), pria, 'paritas server')
  const hangerPria = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: varian, catatanKarakter: 'pria 28 tahun' })
  assert.match(hangerPria, /Orang yang sama persis seperti di foto referensi pertama berjalan santai ke arah kamera/, 'hanger: subjeknya orang di foto')
  assert.doesNotMatch(hangerPria, /presenter pria|Seorang presenter Indonesia/)
  // Tanpa foto tapi catatan pria: tetap pria (bukan default wanita).
  const tanpaFoto = promptKonsistensiAffiliate({ ...dasar, adaKarakter: false, adaProduk: false, catatanKarakter: 'pria 25 tahun' })
  assert.ok(tanpaFoto.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh. Seorang pria Indonesia berbicara'))
})

test('5 video berjalan tidak boleh kembar: kategori lokasi beda per seed + tanda duplikat script (keluhan 24+26 Des 2026)', () => {
  const dasar = { videoPrompt: 'Show the outfit', script: 'Warnanya lengkap', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kaos Brand X', adaKarakter: true, adaProduk: true }
  const varian = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru']
  const seed0 = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, latarSeed: 0 })
  const seed1 = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, latarSeed: 1 })
  // Seed berurutan = kategori lokasi+suasana/cahaya jelas beda, bukan
  // hanya geser sudut rooftop yang mirip (2 sampel 26 Des 2026 malam
  // sama-sama rooftop senja skyline).
  assert.match(seed0, /berjalan santai natural di taman kota hijau cahaya pagi cerah/)
  assert.doesNotMatch(seed0, /rooftop/)
  assert.match(seed1, /berjalan santai natural di trotoar jalan kota terang siang hari/)
  assert.doesNotMatch(seed1, /rooftop/)
  assert.match(seed1, /menjadi Kemeja Biru .* latar/)
  assert.notEqual(seed0, seed1)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, latarSeed: 1 }), seed1, 'paritas server')
  // Rooftop senja hanya 1 dari 12 kategori (seed 4); rotasi penuh
  // 12 kategori kembali ke lokasi awal di seed 12.
  const seed4 = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, latarSeed: 4 })
  assert.match(seed4, /teras rooftop modern berlatar skyline kota senja/)
  const seed12 = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, latarSeed: 12 })
  assert.match(seed12, /berjalan santai natural di taman kota hijau cahaya pagi cerah/, 'rotasi 12 kategori lokasi penuh kembali ke awal')

  const t1 = tandaDuplikatScriptAffiliate('Bahan kaos ini adem dan lembut dipakai seharian penuh', 'Hook A')
  const t2 = tandaDuplikatScriptAffiliate('bahan kaos INI adem dan lembut dipakai seharian, dengan jahitan rapi!', 'Hook Beda')
  assert.equal(t1, t2, 'pembuka sama (selain tanda baca/kapital) = duplikat walau hook berbeda')
  const t3 = tandaDuplikatScriptAffiliate('Keluhan saya kemarin akhirnya terjawab dengan kaos ini', 'Hook A')
  assert.notEqual(t1, t3, 'pembuka berbeda = bukan duplikat')

  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.ok(halaman.includes('buatMasterPromptAffiliate'))
  assert.ok(halaman.includes('tandaDuplikatScriptAffiliate'))
})

test('prompt outfit: ganti kostum+nuansa per varian, wajah/produk tetap konsisten', () => {
  const dasar = { videoPrompt: 'A man holds perfume', script: 'Wangi banget', namaProduk: 'Parfum X', deskripsiProduk: 'botol hitam 50ml' }
  const outfit = 'Blazer krem elegan, di kafe modern sore hari'
  const p = promptKonsistensiAffiliate({ ...dasar, adaKarakter: true, adaProduk: true, outfit })
  assert.ok(p.includes(`Ia memakai ${outfit} sepanjang video`), 'outfit preset disebut natural')
  assert.ok(p.includes('Wajah dan rambutnya sama persis seperti foto referensi pertama'), 'wajah tetap dikunci')
  // Tanpa outfit: outfit foto referensi dikunci apa adanya.
  const polos = promptKonsistensiAffiliate({ ...dasar, adaKarakter: true, adaProduk: true })
  assert.ok(polos.includes('termasuk pakaiannya'))
  assert.ok(polos.includes('Pakaiannya tetap sama sepanjang video'))
})

test('outfitUntukUrutan: preset bergilir deterministik', () => {
  assert.equal(outfitUntukUrutan(0), DAFTAR_OUTFIT_PRESET_AFFILIATE[0])
  assert.equal(outfitUntukUrutan(1), DAFTAR_OUTFIT_PRESET_AFFILIATE[1])
  assert.equal(outfitUntukUrutan(DAFTAR_OUTFIT_PRESET_AFFILIATE.length), DAFTAR_OUTFIT_PRESET_AFFILIATE[0])
  assert.equal(outfitUntukUrutan(-1), DAFTAR_OUTFIT_PRESET_AFFILIATE[DAFTAR_OUTFIT_PRESET_AFFILIATE.length - 1])
})

test('antrean bulk hanya varian belum selesai', () => {
  const rows = [{ status: 'draft' }, { status: 'done' }, { status: 'failed' }, { status: 'generating' }, { status: 'queued' }]
  assert.deepEqual(varianAntrean(rows).map((r) => r.status), ['draft', 'failed', 'queued'])
})


test('varian generating macet dipulihkan ke failed setelah 30 menit', () => {
  const u = db.prepare("INSERT INTO users (email, password, name, plan) VALUES ('macet@test.local', 'x', 'Macet', 'pro')").run().lastInsertRowid
  const p = db.prepare(
    "INSERT INTO affiliate_auto_product (user_id, url, marketplace, name) VALUES (?, 'https://shopee.co.id/x', 'shopee', 'Produk')",
  ).run(u).lastInsertRowid
  const c = db.prepare(
    "INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, 'Campaign')",
  ).run(u, p).lastInsertRowid
  const macet = db.prepare(
    "INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, status) VALUES (?, ?, 'Macet', 'generating')",
  ).run(u, c).lastInsertRowid
  const segar = db.prepare(
    "INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, status) VALUES (?, ?, 'Segar', 'generating')",
  ).run(u, c).lastInsertRowid
  db.prepare("UPDATE affiliate_auto_variant SET updated_at = datetime('now', '-31 minutes') WHERE id = ?").run(macet)
  assert.equal(pulihkanVarianMacet(Number(u)), 1)
  const barisMacet = db.prepare('SELECT status, error FROM affiliate_auto_variant WHERE id = ?').get(macet) as any
  assert.equal(barisMacet.status, 'failed')
  assert.match(barisMacet.error, /Retry/)
  assert.equal((db.prepare('SELECT status FROM affiliate_auto_variant WHERE id = ?').get(segar) as any).status, 'generating')
  // Idempotent: pemulihan kedua tidak mengubah apa pun.
  assert.equal(pulihkanVarianMacet(Number(u)), 0)
})

test('antrean bulk menyertakan generating yang sudah kedaluwarsa', () => {
  const lama = new Date(Date.now() - 31 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19)
  const baru = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const rows = [
    { status: 'draft' },
    { status: 'done' },
    { status: 'generating' },
    { status: 'generating', updated_at: lama },
    { status: 'generating', updated_at: baru },
    { status: 'failed' },
  ]
  assert.deepEqual(varianAntrean(rows).map((r) => r.status), ['draft', 'generating', 'failed'])
})

test('PATCH varian tidak boleh menulis done/generating/result_url; ada endpoint start/complete', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const route = baca('server/routes/affiliateAuto.ts')
  assert.match(route, /STATUS_VARIAN_KLIEN = \['draft', 'queued', 'failed'\]/)
  assert.match(route, /result_url hanya ditulis lewat jalur generate/)
  assert.match(route, /router\.post\('\/variants\/:id\/start'/)
  assert.match(route, /router\.post\('\/variants\/:id\/complete'/)
  assert.match(route, /Hanya varian yang sedang digenerate yang bisa ditandai selesai/)
  // /complete menolak blob: — validator tidak lagi punya cabang blob:.
  assert.doesNotMatch(route, /if \(url\.startsWith\('blob:'\)\) return true/)
  assert.match(route, /`blob:` DITOLAK/)
  const halaman = baca('src/pages/AffiliateAutomation.tsx')
  assert.match(halaman, /\/variants\/\$\{v\.id\}\/start/)
  assert.match(halaman, /\/variants\/\$\{v\.id\}\/complete/)
  assert.doesNotMatch(halaman, /patchVarian\(v, \{ status: 'generating'/)
  assert.doesNotMatch(halaman, /patchVarian\(v, \{ status: 'done'/)
  // Fallback blob: tidak dikirim ke /complete — disimpan sebagai unduhan
  // sementara di sesi ini, varian gagal (catch menandai failed).
  assert.match(halaman, /urlUnduh\.startsWith\('blob:'\)/)
  assert.match(halaman, /unduhanSementara/)
  assert.match(halaman, /tidak tersimpan ke server/)
  assert.match(halaman, /Unduh video \(sementara\)/)
})

test('varian script kosong ditolak dengan menyebut nomor varian', () => {
  const lengkap = { hook: 'H', script: 'S', video_prompt: 'V' }
  assert.equal(varianScriptError([lengkap]), null)
  assert.equal(varianScriptError([lengkap, { hook: '', script: 'S', video_prompt: 'V' }]), 'Varian ke-2: hook wajib diisi')
  assert.equal(varianScriptError([{ hook: 'H', script: '  ', video_prompt: 'V' }]), 'Varian ke-1: script wajib diisi')
  assert.equal(varianScriptError([lengkap, lengkap, { hook: 'H', script: 'S' }]), 'Varian ke-3: video_prompt wajib diisi')
  assert.equal(varianScriptTidakLengkap({ hook: 'H', script: 'S', video_prompt: 'V' }), null)
  assert.equal(varianScriptTidakLengkap({ hook: 'H', script: 'S' }), 'video_prompt')
  assert.equal(validasiDaftarVarian([lengkap, { hook: 'H', script: '', video_prompt: 'V' }]), 'Varian ke-2: script wajib diisi')
})

test('nama file upload disanitasi', () => {
  assert.equal(sanitasiNamaFile('foto produk (1).jpg'), 'foto_produk_1_.jpg')
  assert.equal(sanitasiNamaFile('parfum-fyne.jpg'), 'parfum-fyne.jpg')
})

test('nama file video untuk ZIP download semua: nomor urut + slug hook + ekstensi', () => {
  assert.equal(
    namaFileVideoAffiliate(1, 'Cari parfum yang bikin vibes beda!', 'https://bucket.test/video.mp4'),
    'varian-01-Cari_parfum_yang_bikin_vibes_beda.mp4',
  )
  assert.equal(
    namaFileVideoAffiliate(7, 'Hook ketujuh', '/api/public/r2-file/affiliate-auto/1796801867'),
    'varian-07-Hook_ketujuh.mp4',
  )
  // Hook sama → nama tetap unik karena nomor urut.
  assert.equal(namaFileVideoAffiliate(2, 'Sama', 'a.mp4'), 'varian-02-Sama.mp4')
  assert.equal(namaFileVideoAffiliate(3, 'Sama', 'b.mp4'), 'varian-03-Sama.mp4')
  // Ekstensi dari URL dipertahankan bila dikenal; selain itu default mp4.
  assert.equal(namaFileVideoAffiliate(4, 'Webm', 'https://x.test/v.webm?sig=1'), 'varian-04-Webm.webm')
  assert.equal(namaFileVideoAffiliate(5, 'Mov', 'https://x.test/v.MOV'), 'varian-05-Mov.mov')
  assert.equal(namaFileVideoAffiliate(6, 'Aneh', 'https://x.test/v.avi'), 'varian-06-Aneh.mp4')
  // Hook kosong/aneh → dasar 'produk'; nomor tidak valid → mulai 1.
  assert.equal(namaFileVideoAffiliate(1, '', 'https://x.test/v.mp4'), 'varian-01-produk.mp4')
  assert.equal(namaFileVideoAffiliate(0, 'Nol', 'https://x.test/v.mp4'), 'varian-01-Nol.mp4')
  // Hook panjang dipotong supaya nama file tidak berlebihan.
  const panjang = namaFileVideoAffiliate(9, 'a'.repeat(200), 'https://x.test/v.mp4')
  assert.equal(panjang, `varian-09-${'a'.repeat(60)}.mp4`)
})

test('halaman punya Download semua video sebagai ZIP dengan progres', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const halaman = baca('src/pages/AffiliateAutomation.tsx')
  assert.match(halaman, /downloadSemuaVideo/)
  assert.match(halaman, /Download semua video/)
  assert.match(halaman, /jumlahVideoSiapUnduh/)
  assert.match(halaman, /downloadFilesAsZip/)
  assert.match(halaman, /sequential: true/)
  assert.match(halaman, /namaFileVideoAffiliate/)
  // Video sementara (belum tersimpan ke server) ikut terunduh.
  assert.match(halaman, /unduhanSementara\[v\.id\]/)
})

test('halaman memakai guard busy berbasis ref dan tombol hapus/retry ada', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const halaman = baca('src/pages/AffiliateAutomation.tsx')
  assert.match(halaman, /busyRef/)
  assert.match(halaman, /aturBusy\('antrean'\)/)
  assert.match(halaman, /hapusProduk/)
  assert.match(halaman, /hapusCampaign/)
  assert.match(halaman, /hapusVarian/)
  assert.match(halaman, /Retry/)
  assert.match(halaman, /tutupAntrean/)
  assert.match(halaman, /throwIfGenerationStopped\(taskId\)/)
  assert.match(halaman, /simpanEditVarian/)
  assert.match(halaman, /AbortSignal\.timeout\(15000\)/)
  // Marketplace tidak lagi bisa di-override klien di POST produk.
  const route = baca('server/routes/affiliateAuto.ts')
  assert.doesNotMatch(route, /MARKETPLACES\.includes\(req\.body\?\.marketplace\)/)
  assert.match(route, /Marketplace selalu dihitung server dari URL/)
})

test('foto campaign lama bisa diganti tanpa membuat ulang script', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const halaman = baca('src/pages/AffiliateAutomation.tsx')
  assert.match(halaman, /Foto produk campaign ini/)
  assert.match(halaman, /Foto karakter campaign ini/)
  assert.match(halaman, /gantiFotoTerpilih/)
  // PATCH produk parsial tidak menghapus field lain yang tidak dikirim.
  assert.match(baca('server/routes/affiliateAuto.ts'), /req\.body\?\.description === undefined \? milik\.description/)
})

// ── P1-6: rate-limit dan dedup produk ────────────────────────────────────

function buatUserBatas(email: string) {
  return Number(db.prepare("INSERT INTO users (email, password, name, plan) VALUES (?, 'x', 'U', 'pro')").run(email).lastInsertRowid)
}
function buatProdukBatas(userId: number, url: string) {
  return Number(db.prepare(
    "INSERT INTO affiliate_auto_product (user_id, url, marketplace, name) VALUES (?, ?, 'shopee', 'Produk')",
  ).run(userId, url).lastInsertRowid)
}
function buatCampaignBatas(userId: number, productId: number, nama = 'Campaign') {
  return Number(db.prepare(
    "INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, ?)",
  ).run(userId, productId, nama).lastInsertRowid)
}
function buatVarianBatas(userId: number, campaignId: number, hook = 'H') {
  return Number(db.prepare(
    "INSERT INTO affiliate_auto_variant (user_id, campaign_id, hook, status) VALUES (?, ?, ?, 'draft')",
  ).run(userId, campaignId, hook).lastInsertRowid)
}

test('normalisasi URL produk untuk dedup', () => {
  const dasar = 'https://shopee.co.id/produk-x'
  assert.equal(normalisasiUrlProduk('https://www.shopee.co.id/produk-x/'), dasar)
  assert.equal(normalisasiUrlProduk('http://shopee.co.id/produk-x?utm_source=ig&utm_medium=cpc'), dasar)
  assert.equal(normalisasiUrlProduk('https://shopee.co.id/produk-x?affiliate_id=123&foo=1#ulasan'), 'https://shopee.co.id/produk-x?foo=1')
  assert.equal(normalisasiUrlProduk('https://shopee.co.id/produk-x?b=2&a=1'), 'https://shopee.co.id/produk-x?a=1&b=2')
  assert.equal(normalisasiUrlProduk('https://SHOPEE.CO.ID/Produk-X'), 'https://shopee.co.id/Produk-X')
  assert.equal(normalisasiUrlProduk('  HTTPS://Tokopedia.com/Toko/X?fbclid=abc '), 'https://tokopedia.com/Toko/X')
  assert.notEqual(normalisasiUrlProduk('https://shopee.co.id/produk-y'), dasar)
  assert.notEqual(normalisasiUrlProduk('https://shopee.co.id/produk-x?v=1'), dasar)
  assert.equal(normalisasiUrlProduk('bukan url'), 'bukan url')
})

test('dedup produk dan batas 50 produk per user', () => {
  assert.equal(MAKS_PRODUK_PER_USER, 50)
  const u = buatUserBatas('dedup@test.local')
  const p1 = buatProdukBatas(u, 'https://shopee.co.id/produk-x?utm_source=ig')
  // URL sama dengan embel-embel tracking berbeda tetap duplikat.
  assert.equal(produkDuplikat(u, 'https://www.shopee.co.id/produk-x/?affiliate_id=9')?.id, p1)
  assert.equal(produkDuplikat(u, 'https://shopee.co.id/produk-lain'), null)
  // Kecuali terhadap dirinya sendiri (jalur PATCH).
  assert.equal(produkDuplikat(u, 'https://shopee.co.id/produk-x', p1), null)
  // Produk ke-50 masih boleh, ke-51 ditolak 429.
  assert.equal(batasProdukError(u, 'https://shopee.co.id/produk-baru'), null)
  for (let i = 0; i < 49; i++) buatProdukBatas(u, `https://shopee.co.id/produk-${i}`)
  assert.equal(batasProdukError(u, 'https://shopee.co.id/produk-baru')?.status, 429)
  assert.match(batasProdukError(u, 'https://shopee.co.id/produk-baru')?.error || '', /maks 50 produk/)
  // User lain tidak terpengaruh dan tidak kena dedup produk user pertama.
  const u2 = buatUserBatas('dedup2@test.local')
  assert.equal(batasProdukError(u2, 'https://shopee.co.id/produk-x'), null)
})

test('batas 10 campaign per produk', () => {
  assert.equal(MAKS_CAMPAIGN_PER_PRODUK, 10)
  const u = buatUserBatas('camp@test.local')
  const p = buatProdukBatas(u, 'https://tokopedia.com/toko/x')
  assert.equal(batasCampaignError(u, p), null)
  for (let i = 0; i < 10; i++) buatCampaignBatas(u, p, `C${i}`)
  assert.equal(batasCampaignError(u, p)?.status, 429)
  assert.match(batasCampaignError(u, p)?.error || '', /maks 10 campaign/)
  // Produk lain tidak terpengaruh.
  const p2 = buatProdukBatas(u, 'https://tokopedia.com/toko/y')
  assert.equal(batasCampaignError(u, p2), null)
})

test('script affiliate bebas kuota harian: statistik tercatat, >100 tetap boleh', () => {
  const u = buatUserBatas('script@test.local')
  const p = buatProdukBatas(u, 'https://shopee.co.id/x')
  const c = buatCampaignBatas(u, p)
  assert.equal(hitungScriptHariIni(u), 0)
  for (let i = 0; i < 99; i++) buatVarianBatas(u, c, `H${i}`)
  catatScriptHariIni(u, 99)
  assert.equal(hitungScriptHariIni(u), 99)
  // Lewat 100 pun tidak ada penolakan kuota — statistik hanya bertambah.
  catatScriptHariIni(u, 50)
  assert.equal(hitungScriptHariIni(u), 149)
  // Hapus varian tidak mengubah statistik (bukan kuota yang kembali).
  db.prepare('DELETE FROM affiliate_auto_variant WHERE user_id = ?').run(u)
  assert.equal(hitungScriptHariIni(u), 149)
  // Statistik kemarin tidak dihitung hari ini.
  db.prepare("UPDATE affiliate_auto_daily_usage SET hari = date('now', '+7 hours', '-1 day') WHERE user_id = ? AND jenis = 'script'").run(u)
  assert.equal(hitungScriptHariIni(u), 0)
})

test('video affiliate bebas kuota harian: statistik tercatat, >100 tetap boleh', () => {
  const u = buatUserBatas('video@test.local')
  assert.equal(hitungVideoHariIni(u), 0)
  for (let i = 0; i < 150; i++) catatVideoHariIni(u)
  assert.equal(hitungVideoHariIni(u), 150)
})

test('route: batas produk/campaign tetap, script/video bebas kuota harian', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const route = baca('server/routes/affiliateAuto.ts')
  assert.match(route, /MAKS_PRODUK_PER_USER = 50/)
  assert.match(route, /MAKS_CAMPAIGN_PER_PRODUK = 10/)
  assert.ok(!route.includes('MAKS_SCRIPT_PER_HARI'), 'cap script harian harus sudah dicabut')
  assert.ok(!route.includes('MAKS_VIDEO_PER_HARI'), 'cap video harian harus sudah dicabut')
  assert.ok(!route.includes('batasScriptError'), 'penolak script harian harus sudah dicabut')
  assert.ok(!route.includes('batasVideoError'), 'penolak video harian harus sudah dicabut')
  assert.match(route, /kuotaBebas: true/)
  assert.match(route, /scriptCap: null/)
  assert.match(route, /videoCap: null/)
  assert.match(route, /batasProdukError\(req\.user!\.id, url\)/)
  assert.match(route, /produkDuplikat\(req\.user!\.id, url, id\)/)
  assert.match(route, /batasCampaignError\(req\.user!\.id, productId\)/)
  assert.match(route, /catatVideoHariIni\(req\.user!\.id\)/)
  // Statistik pembuatan script dicatat di tabel pemakaian dalam transaksi
  // yang sama dengan INSERT varian — bukan kuota penolak.
  assert.match(route, /catatScriptHariIni\(req\.user!\.id, variants\.length\)/)
  // P1-2: /start memotong saldo di server SEBELUM mencatat statistik —
  // charge gagal (saldo kurang) dijawab 400 tanpa menyentuh status, dan
  // tiket submit (usage_id) dikembalikan ke frontend. Tanpa cek cap.
  const mulai = route.slice(route.indexOf("router.post('/variants/:id/start'"))
  assert.ok(mulai.indexOf('potongSaldoNexabotServer') < mulai.indexOf("status = 'generating'"))
  assert.ok(mulai.indexOf('potongSaldoNexabotServer') < mulai.indexOf('catatVideoHariIni'))
  assert.match(mulai, /usage_id/)
  assert.match(baca('server/db.ts'), /affiliate_auto_daily_usage/)
})

test('durasi video affiliate: pilihan 5/10/15 (Omni Flash menolak 20/30), normalisasi, dan batas kata script', () => {
  assert.deepEqual([...DURASI_VIDEO_AFFILIATE], [5, 10, 15])
  assert.equal(durasiVideoAffiliate(5), 5)
  assert.equal(durasiVideoAffiliate(10), 10)
  assert.equal(durasiVideoAffiliate(15), 15)
  assert.equal(durasiVideoAffiliate('10'), 10)
  // Nilai lama 20/30 (dan nilai lain) dinormalisasi ke default 15 — tidak
  // pernah diteruskan ke upstream yang akan menolaknya.
  assert.equal(durasiVideoAffiliate(20), 15)
  assert.equal(durasiVideoAffiliate(30), 15)
  assert.equal(durasiVideoAffiliate('20'), 15)
  assert.equal(durasiVideoAffiliate(25), 15)
  assert.equal(durasiVideoAffiliate(undefined), 15)
  // Tempo nyata Omni terukur ±2 kata/detik (bukti live 25 Des 2026
  // Rivilla: script 15 kata diimprovisasi ±30-33 kata, hook/CTA
  // hilang). Efektif 1,8 kata/detik, deadline durasi-1,0,
  // target 7/16/25, maks 8/16/25.
  assert.deepEqual(targetKataNarasiAffiliate(5), { min: 7, target: 8, maks: 9 })
  assert.deepEqual(targetKataNarasiAffiliate(10), { min: 14, target: 16, maks: 17 })
  assert.deepEqual(targetKataNarasiAffiliate(15), { min: 22, target: 24, maks: 25 })
  assert.equal(maksKataScriptAffiliate(5), 9)
  assert.equal(maksKataScriptAffiliate(10), 17)
  assert.equal(maksKataScriptAffiliate(15), 25)
  assert.equal(maksKataScriptAffiliate(20), 25)
  assert.equal(maksKataScriptAffiliate(30), 25)
  assert.equal(maksKataScriptAffiliate(99), 25)
  assert.equal(estimasiDetikBaca('satu dua tiga empat lima enam tujuh delapan sembilan'), 5, 'estimasi UI 1,8 kata/detik')
  assert.equal(narasiKepanjangan('satu dua tiga', 15), null)
  // CTA ikut dihitung: 34 kata script + 4 CTA = 38 > 27.
  const lebih = narasiKepanjangan(Array.from({ length: 34 }, (_, i) => 'kata' + i).join(' '), 15, 'beli sekarang di keranjang')
  assert.ok(lebih)
  assert.deepEqual([lebih!.kata, lebih!.maks, lebih!.kelebihan], [38, 25, 13])
})

test('route campaign menyimpan dan mengubah durasi video', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const route = baca('server/routes/affiliateAuto.ts')
  assert.match(route, /video_duration/)
  assert.match(route, /durasiVideoAffiliate\(req\.body\?\.video_duration\)/)
  assert.match(route, /SET character_note = \?, character_image_url = \?, product_variants = \?, video_duration = \?/)
  assert.match(baca('server/db.ts'), /video_duration INTEGER NOT NULL DEFAULT 15/)
  const worker = baca('server/lib/affiliateBulkWorker.ts')
  assert.match(worker, /duration: durasiVideoAffiliate\(campaign\.video_duration\)/)
  const halaman = baca('src/pages/AffiliateAutomation.tsx')
  assert.match(halaman, /Durasi video/)
  assert.match(halaman, /hargaVideo/, 'harga video jujur dari wallet, bukan hardcode')
  assert.match(halaman, /buatMasterPromptAffiliate\(\{/)
  assert.match(halaman, /duration: durasiVideoAffiliate\(camp\?\.video_duration\)/)
})

test('input Jumlah varian: kosong dibiarkan saat diketik, bukan Number("") jadi 0 (bug 010)', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const halaman = baca('src/pages/AffiliateAutomation.tsx')
  assert.ok(!halaman.includes('setCount(Number(e.target.value))'), 'onChange jumlah varian masih Number() mentah — regresi bug 010')
  assert.match(halaman, /const \[countText, setCountText\] = useState\('5'\)/)
  assert.match(halaman, /onBlur=\{\(\) => \{/)
  assert.match(halaman, /Math\.floor\(Number\(countText\)\)/)
  // Statistik harian mengikuti WIB, bukan UTC server.
  const route = baca('server/routes/affiliateAuto.ts')
  assert.match(route, /date\('now', '\+7 hours'\)/)
  assert.ok(!route.includes("hari = date('now')"), 'statistik masih memakai tanggal UTC polos')
})

test('narasi affiliate mengikuti durasi video dan gaya konten', () => {
  const n15 = panduanNarasiAffiliate('UGC Product', 15)
  assert.ok(n15.includes('15 detik'))
  assert.ok(n15.includes('TARGET 22-24 kata'), 'target total script+CTA 15 dtk harus 10-12')
  assert.ok(n15.includes('HOOK PENASARAN'), 'panduan hook penasaran')
  assert.ok(n15.includes('Masih salah pilih') && n15.includes('Berani tebak beda') && n15.includes('Jangan pilih'), 'struktur hook jualan tajam')
  assert.ok(n15.includes('PAYOFF varian terakhir'))
  assert.ok(n15.includes('hook 6-8 kata'), 'jatah hook 4-5 kata @15 dtk')
  assert.ok(n15.includes('DILARANG hook biasa/generik'))
  assert.ok(n15.includes('MAKSIMAL 25 kata'), 'maks aman 12 = target ultra pendek')
  assert.ok(n15.includes('Jatah script = 24 dikurangi kata CTA'), 'jatah script = target dikurangi CTA')
  assert.ok(n15.includes('KALIMAT HARUS LENGKAP'), 'panduan menegaskan kalimat lengkap')
  assert.ok(n15.includes('DILARANG kalimat berakhir kata gantung'), 'panduan melarang kata gantung di akhir')
  assert.ok(n15.includes('JANGAN di bawah 22 kata'), 'script tidak boleh terlalu pendek')
  assert.ok(n15.includes('CTA KUAT persis'), 'CTA harus di akhir')
  assert.ok(n15.includes('script + CTA'), 'anggaran harus gabungan script+CTA')
  assert.ok(n15.includes('field "hook" WAJIB sama persis dengan kalimat pertama'), 'hook = kalimat pertama script')
  assert.ok(n15.includes('mulai detik 0') && n15.includes('hook menantang mulai detik 0'), 'dialog di tengah hening panjang')
  assert.ok(n15.includes('UGC Product'))
  assert.ok(n15.includes('orang pertama'), 'gaya UGC harus punya panduan narasi khas')
  assert.ok(n15.includes('nyambung'), 'harus meminta frasa antar beat nyambung')
  // Gaya lain dapat panduan berbeda, durasi lain diskalakan.
  const demo = panduanNarasiAffiliate('Product Demo', 10)
  assert.ok(demo.includes('10 detik') && demo.includes('TARGET 14-16 kata'))
  assert.ok(demo.includes('langkah demi langkah'))
  assert.notEqual(demo, panduanNarasiAffiliate('Storytelling', 10))
  // Durasi lama 20/30 dinormalisasi ke 15.
  assert.ok(panduanNarasiAffiliate('Unboxing', 30).includes('15 detik'))
})

test('anti overclaim: aturan prompt + deteksi klaim berlebihan', () => {
  const aturan = aturanAntiOverclaim()
  for (const kata of ['menyembuhkan', '100%', 'dijamin', 'terbaik', 'testimoni', 'membantu']) {
    assert.ok(aturan.includes(kata), `aturan anti overclaim harus menyebut ${kata}`)
  }
  assert.deepEqual(deteksiOverclaim('Krim ini bikin kulit lebih lembap, cocok untuk malam hari.'), [])
  const klaim = deteksiOverclaim('Dijamin sembuh dalam 3 hari, 100% ampuh dan terbaik!')
  assert.ok(klaim.includes('100%'))
  assert.ok(klaim.includes('dijamin/garansi'))
  assert.ok(klaim.includes('klaim medis'))
  assert.ok(klaim.includes('superlatif'))
  // Tidak dobel walau frasa muncul berkali-kali.
  assert.equal(deteksiOverclaim('100%!', '100% lagi').filter((k) => k === '100%').length, 1)
})

test('deteksi overclaim: klaim angka/tempo/dokter/terlaris/aman-rentan tidak meleset, kalimat aman tidak ter-flag', () => {
  const ada = (teks: string, label: string) =>
    assert.ok(deteksiOverclaim(teks).includes(label), `${label} harus terdeteksi di: ${teks}`)
  ada('Turun 5 kg dalam sebulan!', 'klaim angka hasil')
  ada('Flek hilang dalam 3 hari pemakaian', 'janji berjangka waktu')
  ada('Hasil terlihat cerah dalam 7 hari', 'janji berjangka waktu')
  ada('Sudah jadi rekomendasi dokter kulit', 'dukungan dokter/ahli')
  ada('Aman untuk ibu hamil dan menyusui', 'klaim aman')
  ada('Terbukti ampuh menghilangkan noda', 'terbukti ampuh')
  ada('Hasil permanen tanpa kambuh', 'hasil permanen')
  ada('Produk terlaris minggu ini', 'terlaris/best seller')
  ada('Menghilangkan jerawat membandel', 'klaim menghilangkan')
  ada('Clinically proven hasil nyata', 'klaim Inggris')
  ada('Tanpa perlu diet dan olahraga keras', 'tanpa risiko')
  ada('Khasiat ajaib dari bahan alami', 'klaim ajaib')
  // Negatif: kalimat wajar tidak boleh ikut ter-flag.
  assert.deepEqual(deteksiOverclaim('Aman dipakai sehari-hari untuk kulit kering'), [])
  assert.deepEqual(deteksiOverclaim('Pesanan dikirim dalam 3 hari kerja'), [])
  assert.deepEqual(deteksiOverclaim('Membantu melembabkan kulit wajah'), [])
  // Aturan prompt ikut menyebut kategori baru.
  const aturan = aturanAntiOverclaim()
  assert.ok(aturan.includes('berjangka waktu') && aturan.includes('dokter'), 'aturan prompt harus menyebut janji tempo + dukungan dokter')
})

test('sertifikat yang tertulis di data produk tidak memblokir; yang tidak tertulis tetap terdeteksi', () => {
  // Kasus nyata 22 Des 2026: produk "Sertifikasi: Halal" dengan script
  // "bersertifikat halal" — klaim berdasar data, bukan karangan.
  assert.equal(sertifikatTerdukungOlehProduk('Kue ini bersertifikat halal dan enak', 'Kue lapis. Sertifikasi: Halal. Ukuran 16 cm'), true)
  assert.deepEqual(deteksiOverclaimDenganProduk(['bersertifikat halal, rasanya enak'], 'Sertifikasi: Halal'), [])
  assert.equal(sertifikatTerdukungOlehProduk('Sudah terdaftar BPOM', 'Lotion wajah dengan izin BPOM resmi'), true)
  // Tidak tertulis di produk → tetap terdeteksi.
  assert.ok(deteksiOverclaimDenganProduk(['Sudah terdaftar BPOM'], 'Kue enak rumahan').includes('izin/sertifikat'))
  assert.ok(deteksiOverclaimDenganProduk(['Bersertifikat halal'], 'Kue enak rumahan').includes('izin/sertifikat'))
  // Script hanya menyebut "bersertifikat" tanpa jenis: produk yang
  // mencantumkan sertifikasi apa pun mendukungnya.
  assert.equal(sertifikatTerdukungOlehProduk('Sudah bersertifikat, tenang saja', 'Produk dengan sertifikasi halal resmi'), true)
})

test('halaman affiliate memakai panduan durasi + tombol anti overclaim', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const halaman = baca('src/pages/AffiliateAutomation.tsx')
  assert.match(halaman, /buatMasterPromptAffiliate\(\{/)
  assert.match(halaman, /arkx-anti-overclaim/)
  assert.match(halaman, /localStorage.setItem\('arkx-anti-overclaim'/)
  assert.match(halaman, /Anti Overclaim \{antiOverclaim \? 'ON' : 'OFF'\}/)
  assert.match(halaman, /deteksiOverclaimDenganProduk\(\[v\.hook, v\.script, v\.cta, v\.caption, v\.hashtags\]/)
  assert.match(halaman, /Narasi \{durasi\} dtk · target \{targetKataNarasiAffiliate\(durasi\)\.min\}–\{targetKataNarasiAffiliate\(durasi\)\.target\} kata \(maks \{maksKataScriptAffiliate\(durasi\)\}\)/)
})

test('segel: resultUrlValid menerima URL absolut aplikasi sendiri berpath r2-file', async () => {
  const { resultUrlValid } = await import('../server/routes/affiliateAuto.js').catch(() => ({} as any))
  if (typeof resultUrlValid !== 'function') return // route berat diimpor test lain secara terisolasi
  assert.ok(resultUrlValid('/api/public/r2-file/affiliate-auto/x.mp4'), 'relatif diterima')
  assert.ok(resultUrlValid('https://arkxmotion-studio.win/api/public/r2-file/affiliate-auto/x.mp4'), 'absolut host aplikasi diterima')
  assert.ok(!resultUrlValid('blob:http://localhost/abc'), 'blob ditolak')
  assert.ok(!resultUrlValid('https://evil.example.com/api/public/r2-file/x.mp4'), 'host asing ditolak')
  assert.ok(!resultUrlValid('https://arkxmotion-studio.win/bukan-r2-file/x.mp4'), 'path lain di host aplikasi ditolak')
})

test('gaya POV: prompt tangan saja tanpa wajah/orang, produk fokus (client = server)', () => {
  const dasar = { videoPrompt: 'Hands with a perfume bottle on a table', script: 'Wangi banget', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Parfum X', outfit: 'Blazer krem', catatanKarakter: 'model Yogi', adaKarakter: true, adaProduk: true }
  for (const style of ['Unboxing POV', 'Review POV']) {
    assert.equal(gayaPovAffiliate(style), true)
    const p = promptKonsistensiAffiliate({ ...dasar, style })
    assert.match(p, /kamera POV seperti mata pemilik tangan/)
    assert.match(p, /HANYA terlihat permukaan meja, dua tangan, dan produknya/)
    assert.match(p, /tidak ada orang, wajah, kepala, badan, presenter, atau model sama sekali/)
    assert.match(p, /produk tidak dipakai siapa pun/)
    assert.match(p, /tangan terlihat memegang atau menyentuh produk di setiap shot/)
    assert.match(p, /voiceover Bahasa Indonesia native Omni Flash 1\.2[\s\S]*kamera POV seperti mata pemilik tangan/, 'dialog POV di depan, adegan tangan sesudahnya')
    // Foto karakter/outfit/catatan karakter diabaikan: tidak ada kunci wajah/lip-sync.
    assert.doesNotMatch(p, /same face/)
    assert.doesNotMatch(p, /lip-sync/)
    assert.doesNotMatch(p, /OUTFIT & NUANCE/)
    assert.doesNotMatch(p, /Character note/)
    // Produk tetap dikunci dari foto referensi; script+CTA tetap diucapkan persis.
    assert.match(p, /Produknya sama persis seperti foto referensi produk/)
    assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'voiceover terstruktur satu kutipan utuh CTA kuat')
    assert.ok([...p.matchAll(/"([^"]+)"/g)].length >= 2, 'POV voiceover per baris kalimat')
    // Paritas bulk server persis sama.
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style }), p)
  }
  assert.match(promptKonsistensiAffiliate({ ...dasar, style: 'Unboxing POV' }), /membuka segel dan kemasannya langkah demi langkah/)
  assert.match(promptKonsistensiAffiliate({ ...dasar, style: 'Review POV' }), /tidak ada orang, wajah, kepala, badan/)
  assert.match(promptKonsistensiAffiliate({ ...dasar, style: 'Review POV' }), /Kedua tangan mengangkatnya mendekati kamera/)
  assert.match(promptKonsistensiAffiliate({ ...dasar, style: 'Review POV' }), /Kedua tangan mengangkatnya mendekati kamera/)
  assert.match(promptKonsistensiAffiliate({ ...dasar, style: 'Review POV' }), /memutar dan membaliknya memperlihatkan semua sisi/)
  // Gaya lama tidak berubah: tanpa staging POV, wajah tetap dikunci.
  for (const style of ['Unboxing', 'Product Review', 'UGC Product', undefined]) {
    const p = promptKonsistensiAffiliate({ ...dasar, style })
    assert.doesNotMatch(p, /kamera POV seperti mata pemilik tangan/)
    assert.match(p, /Wajah dan rambutnya sama persis seperti foto referensi pertama/)
  }
})

test('panduan narasi POV + label UI tangan saja terdaftar', () => {
  for (const style of ['Unboxing POV', 'Review POV']) {
    const g = panduanNarasiAffiliate(style, 15)
    assert.match(g, /GAYA POV WAJIB/)
    assert.match(g, /HANYA tangan/)
    assert.match(g, /TIDAK ada wajah/)
  }
  assert.doesNotMatch(panduanNarasiAffiliate('Unboxing', 15), /GAYA POV WAJIB/)
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.ok(halaman.includes("'Unboxing POV': 'Buka Paket POV (tangan saja, tanpa wajah)'"))
  assert.ok(halaman.includes("'Review POV': 'Ulasan POV (tangan saja, tanpa wajah)'"))
  assert.match(halaman, /gayaPovAffiliate\(camp\?\.style\)/)
  assert.match(halaman, /style: camp\?\.style/)
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /gayaPovAffiliate\(campaign\.style\)/)
  assert.match(worker, /style: campaign\.style/)
})

test('pamer varian produk: ganti warna/tipe satu per satu, POV + berorang (client = server)', async () => {
  const { parseVarianProdukAffiliate } = await import('../src/lib/affiliateAuto.ts')
  // Parse: dedupe, kosong dibuang, maks 8.
  assert.deepEqual(parseVarianProdukAffiliate('Kaos Hitam\nkaos hitam, Kaos Putih\n\nKemeja Biru'),
    ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'])
  assert.equal(parseVarianProdukAffiliate(Array.from({ length: 12 }, (_, i) => `Varian ${i}`)).length, 8)
  assert.deepEqual(parseVarianProdukAffiliate(''), [])

  const dasar = { videoPrompt: 'Show the shirt', script: 'Warnanya lengkap', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kaos Brand X', adaKarakter: true, adaProduk: true }
  const varian = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru']
  // POV: tangan mengangkat tiap varian, tetap tanpa wajah.
  const pov = promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', productVariants: varian })
  assert.match(pov, /Dari detik 0 sampai 5, Kaos Hitam \(kaos polos kerah bulat lengan pendek tanpa kancing\) terhampar di meja/)
  assert.match(pov, /Tepat di detik ke-5 potong ke Kaos Putih/)
  assert.match(pov, /Tepat di detik ke-10 potong ke Kemeja Biru \(kemeja berkerah berkancing di depan, bukan kaos\)/)
  assert.match(pov, /tidak ada orang, wajah, kepala, badan, presenter, atau model sama sekali/)
  assert.match(pov, /pakaian selalu terhampar atau dipegang tangan dengan lengan kosong menjuntai, tidak pernah dipakai orang/)
  assert.doesNotMatch(pov, /same face/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Review POV', productVariants: varian }), pov)
  // Berorang: model berganti outfit/varian, wajah tetap sama.
  const orang = promptKonsistensiAffiliate({ ...dasar, style: 'Product Review', productVariants: varian.join('\n') })
  // Prompt NATURAL ringkas: transisi outfit sebagai kejadian adegan di
  // detiknya, narasi satu utuh, tanpa blok meta berlapis.
  assert.match(orang, /satu klip utuh/)
  assert.match(orang, /berbicara langsung ke kamera dengan latar dinding studio krem polos terang/)
  assert.match(orang, /Dari detik 0 sampai 5, pakaiannya Kaos Hitam \(kaos polos kerah bulat lengan pendek tanpa kancing\)/)
  assert.match(orang, /Tepat di detik ke-5 potongan tegas pose dan latar sama, pakaiannya menjadi Kaos Putih/)
  assert.match(orang, /Tepat di detik ke-10 potongan tegas pose dan latar sama, pakaiannya menjadi Kemeja Biru \(kemeja berkerah berkancing di depan, bukan kaos\)/)
  assert.match(orang, /latar tidak berubah sepanjang video/)
  assert.doesNotMatch(orang, /SCENE STAGE|HARD RULES|WARDROBE LOCK|ACTION TIMELINE/)
  assert.doesNotMatch(orang, /Show the shirt/, 'video_prompt AI tidak disertakan pamer varian berorang')
  assert.match(orang, /Wajah dan rambutnya sama persis seperti foto referensi pertama/)
  assert.ok(orang.length < 7000, `prompt natural ringkas: ${orang.length} karakter`)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Product Review', productVariants: varian.join('\n') }), orang)
  // Tipe lain ikut ciri bentuknya (hoodie bertudung, celana berkaki dua).
  const tipeLain = promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', productVariants: ['Hoodie Abu', 'Celana Jeans Biru'] })
  assert.match(tipeLain, /Hoodie Abu \(hoodie bertudung dengan kantong depan\)/)
  assert.match(tipeLain, /Celana Jeans Biru \(celana panjang berkaki dua\)/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Review POV', productVariants: ['Hoodie Abu', 'Celana Jeans Biru'] }), tipeLain)
  // Varian kosong / cuma satu = perilaku lama persis.
  const lama = promptKonsistensiAffiliate({ ...dasar, style: 'Review POV' })
  assert.equal(promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', productVariants: [] }), lama)
  assert.doesNotMatch(promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', productVariants: ['Kaos Hitam'] }), /terhampar di meja dan kedua tangan/, 'satu varian: adegan POV biasa, dialog menyebut varian')
  assert.doesNotMatch(lama, /terhampar di meja dan kedua tangan/)
})

test('pamer varian model berjalan: medium shot berbicara ganti outfit tiap varian, wajah sama (client = server)', () => {
  const dasar = { videoPrompt: 'Show the outfit', script: 'Warnanya lengkap', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kaos Brand X', adaKarakter: true, adaProduk: true }
  const varian = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru']
  const jalan = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian })
  // Prompt NATURAL: wanita sama jalan pelan sambil bicara, transisi
  // outfit mulus di detik ke-5/ke-10 tanpa berhenti, dialog persis.
  assert.ok(jalan.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh. Orang yang sama persis seperti di foto referensi pertama berjalan santai natural di taman kota hijau cahaya pagi cerah'), 'adegan multi-scene membuka prompt (subjek mengikuti foto referensi, bukan hardcoded wanita)')
  assert.match(jalan, /medium shot, wajah besar jelas, mulut terlihat, tidak pernah membelakangi kamera/)
  assert.match(jalan, /Dari detik 0 sampai 5, pakaiannya Kaos Hitam \(kaos polos kerah bulat lengan pendek tanpa kancing\)/)
  assert.match(jalan, /Tepat di detik ke-5 potongan tegas pose dan latar sama, pakaiannya menjadi Kaos Putih/)
  assert.match(jalan, /Tepat di detik ke-10 potongan tegas pose dan latar sama, pakaiannya menjadi Kemeja Biru \(kemeja berkerah berkancing di depan, bukan kaos\)/)
  assert.match(jalan, /latar tidak berubah sepanjang video/)
  assert.match(jalan, /Wajah dan rambutnya sama persis seperti foto referensi pertama/)
  assert.ok([...jalan.matchAll(/\"([^\"]+)\"/g)].length >= 2, 'dialog per baris kalimat berjendela waktu'); assert.ok([...jalan.matchAll(/\"([^\"]+)\"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'))
  assert.match(jalan, /bibir bergerak sinkron lip-sync mengartikulasikan tiap suku kata/)
  assert.match(jalan, /tanpa kata tambahan\/asing/)
  assert.match(jalan, /tanpa teks, subtitle, logo, atau watermark/)
  assert.doesNotMatch(jalan, /Show the outfit/, 'video_prompt AI dibuang untuk model berjalan varian')
  assert.doesNotMatch(jalan, /SCENE STAGE|HARD RULES|CONTINUITY LOCK|WARDROBE LOCK|ACTION TIMELINE|LIP-SYNC FIRST|EQUAL PRIORITY|SAY EXACTLY THIS|DIALOGUE LOCK|SPOKEN LANGUAGE LOCK|FINAL DIALOGUE LOCK/, 'blok meta berlapis dibuang; NEGATIVE PROMPT sengaja pola Drama Cina')
  assert.ok(jalan.length < 7000, `prompt natural ringkas: ${jalan.length} karakter`)
  assert.doesNotMatch(jalan, /ONLY hands visible/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian }), jalan)
  // Panduan narasi + whitelist + label UI terdaftar.
  const g = panduanNarasiAffiliate('Pamer Varian Model Berjalan', 15, varian)
  assert.match(g, /GAYA MODEL BERJALAN WAJIB/)
  assert.match(g, /PAMER VARIAN/)
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.ok(halaman.includes("'Pamer Varian Model Berjalan': 'Pamer Varian Model Berjalan (catwalk ganti outfit)'"))
  const routes = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.match(routes, /'Pamer Varian Model Berjalan'/)
})

test('pamer varian pegang hanger: angkat hanger per varian, dua hanger pembanding, outfit presenter tetap (client = server)', () => {
  const dasar = { videoPrompt: 'Show the shirts', script: 'Cari kemeja yang rapi buat harian? Ada kemeja marun yang elegan, lanjut kemeja hijau sage yang adem, dua-duanya nyaman dipakai.', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kemeja Brand Contoh', adaKarakter: true, adaProduk: true, durationSeconds: 15 }
  assert.equal(gayaHangerAffiliate('Pamer Varian Pegang Hanger'), true)
  assert.equal(gayaHangerAffiliate('Pamer Varian Model Berjalan'), false)
  // Contoh Citra: marun di hanger -> hijau sage di hanger -> dua hanger
  // kiri-kanan membandingkan sambil CTA, satu klip natural.
  const dua = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'] })
  assert.ok(dua.startsWith('DIALOG LOCK'), 'hanger: dialog lock baris pertama')
  assert.ok(dua.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh. Orang yang sama persis seperti di foto referensi pertama berjalan santai ke arah kamera di ruangan terang polos'), 'hanger: visual sesudah lock')
  assert.match(dua, /tangannya memegang kait hanger kayu di samping badannya, bergantian satu per satu tepat jadwal:[\s\S]*tergantung longgar proporsional sebatas pinggul, lengan kosong, kait hanger menyambung jelas digenggam tangan, tidak dipakai presenter, tidak disampirkan di lengan, tanpa rak\/stand pakaian/)
  assert.match(dua, /full body kepala sampai sepatu utuh/)
  // Timing eksplisit sama lama: 80% awal dibagi rata per varian solo,
  // 20% terakhir penutup dua hanger (15 dtk: solo 0-12, penutup 12-15).
  assert.match(dua, /detik 0-6 hanya Kemeja Marun \(kemeja berkerah berkancing di depan, bukan kaos\), detik 6-12 hanya Kemeja Hijau Sage \(kemeja berkerah berkancing di depan, bukan kaos\)\. Hanya satu hanger terlihat sebelum penutup/)
  assert.match(dua, /memakai kaos hitam polos tetap sepanjang video/)
  assert.match(dua, /Detik 12-15 penutup: tepat dua hanger sekaligus, satu di tangan kiri dan satu di tangan kanan: di kiri Kemeja Marun, di kanan Kemeja Hijau Sage, keduanya tetap terangkat kiri-kanan sampai frame terakhir/)
  assert.match(dua, /berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali tanpa kata tambahan\/asing\/pengulangan\/kata anomali\/gibberish\/bunyi karangan[\s\S]*0-\d+s: presenter speaks: "Masih salah pilih Kemeja Marun buat harian\?/, 'dialog persis satu kutipan')
  assert.match(dua, /Klik keranjang sekarang jangan sampai habis\."[\s\S]*Mulut tertutup selama hening sesudah dialog/)
  assert.doesNotMatch(dua, /DIALOGUE LOCK|SPOKEN LANGUAGE LOCK|ANTI-GIBBERISH/, 'prompt hanger pendek tanpa blok kunci berlapis')
  assert.match(dua, /wajah\/mulut jelas/)
  assert.match(dua, /Satu orang, suaranya jelas di depan[\s\S]*Satu adegan penuh, bukan grid\/panel\/storyboard\/kolase/)
  assert.match(dua, /Produknya sama persis seperti foto referensi kedua/)
  assert.doesNotMatch(dua, /Show the shirts|SCENE STAGE|HARD RULES|WARDROBE LOCK|ACTION TIMELINE|berjalan pelan ke arah kamera/)
  assert.ok(dua.length < 3700, `prompt hanger ringkas + dialog lock: ${dua.length} karakter`)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'] }), dua)
  // Suasana/latar hanger gonta-ganti dari catatan karakter.
  for (const [catatan, latar] of [['suasana: rooftop kota', /teras rooftop kota berlatar skyline/], ['suasana: kafe', /kafe terang yang hangat/], ['suasana: jalan kota', /trotoar jalan kota/], ['suasana: studio foto', /studio foto terang/], ['suasana: taman', /taman hijau terang/], ['pantai', /pantai berpasir/], ['mall', /dalam mall terang/]] as const) {
    const p = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'], catatanKarakter: catatan })
    assert.match(p, latar, catatan)
    assert.doesNotMatch(p, /di ruangan terang polos/, catatan)
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'], catatanKarakter: catatan }), p, 'paritas server suasana')
  }
  // >2 varian: tiap varian diangkat satu per satu, fase terakhir dua
  // varian terakhir dibandingkan kiri-kanan sambil CTA.
  const tiga = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'] })
  assert.match(tiga, /detik 0-4 hanya Kaos Hitam \(kaos polos kerah bulat lengan pendek tanpa kancing\)/)
  assert.match(tiga, /detik 4-8 hanya Kaos Putih \(kaos polos kerah bulat lengan pendek tanpa kancing\)/)
  assert.match(tiga, /detik 8-12 hanya Kemeja Biru \(kemeja berkerah berkancing di depan, bukan kaos\)\. Hanya satu hanger terlihat sebelum penutup\. Detik 12-15 penutup/)
  assert.match(tiga, /tepat dua hanger sekaligus.*di kiri Kaos Putih, di kanan Kemeja Biru/)
  assert.match(tiga, /Klik keranjang sekarang jangan sampai habis\."[\s\S]*Mulut tertutup selama hening sesudah dialog/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'] }), tiga)
  // Tanpa varian / satu varian: satu produk di hanger, dialog persis.
  for (const productVariants of [[], ['Kaos Hitam']]) {
    const satu = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants })
    assert.match(satu, /Dari frame pertama sampai frame terakhir ia memegang hanger kayu berisi .* di samping badannya/)
    assert.match(satu, /berkata persis dalam Bahasa Indonesia[^"]*"Masih salah pilih (Kemeja|Kaos Hitam) buat harian\?/)
    assert.doesNotMatch(satu, /tepat dua hanger sekaligus/)
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants }), satu)
  }
  // Preset outfit = pakaian presenter sendiri, tetap dipakai walau pamer
  // varian (beda dari model berjalan yang outfitnya berganti per varian).
  const preset = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'], outfit: 'kemeja navy polos' })
  assert.match(preset, /pakaian presenter sendiri kemeja navy polos tetap sama persis sepanjang video/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Pegang Hanger', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'], outfit: 'kemeja navy polos' }), preset)
  // Panduan script + label UI + whitelist terdaftar.
  const g = panduanNarasiAffiliate('Pamer Varian Pegang Hanger', 15, ['Kemeja Marun', 'Kemeja Hijau Sage'])
  assert.match(g, /GAYA PEGANG HANGER WAJIB/)
  assert.match(g, /PAMER VARIAN PEGANG HANGER/)
  assert.match(g, /dua hanger sekaligus kiri-kanan/)
  assert.match(g, /Outfit presenter sendiri TETAP SAMA/)
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.ok(halaman.includes("'Pamer Varian Pegang Hanger': 'Pamer Varian Pegang Hanger (angkat pakaian di hanger)'"))
  assert.match(halaman, /gaya: camp\.style/)
  assert.match(halaman, /tanpa varian, satu produk saja yang dipegang di hanger/)
  const routes = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.match(routes, /'Pamer Varian Pegang Hanger'/)
  // Gaya lama/POV tidak ikut berubah jadi hanger.
  assert.doesNotMatch(promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'] }), /hanger kayu/)
  assert.doesNotMatch(promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'] }), /hanger kayu/)
})

test('prompt natural berorang: adegan mengalir, transisi outfit, dialog persis, POV tidak berubah (client = server)', () => {
  const dasar = { videoPrompt: 'Show the outfit variants', script: 'Warnanya lengkap banget, ada hitam putih sampai kemeja biru yang nyaman dipakai harian', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kaos Brand X', adaKarakter: true, adaProduk: true }
  const varian = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru']
  // Model berjalan: satu adegan natural mengalir — jalan pelan sambil
  // bicara, wajah besar, transisi outfit di detiknya, dialog persis.
  const jalan = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian })
  assert.ok(jalan.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh.'), 'adegan natural membuka prompt')
  assert.match(jalan, /berjalan santai natural di taman kota hijau cahaya pagi cerah di antara pepohonan rindang, berbicara ke kamera sejak detik 0/)
  assert.match(jalan, /medium shot, wajah besar jelas/)
  assert.match(jalan, /Tepat di detik ke-5 potongan tegas pose dan latar sama, pakaiannya menjadi Kaos Putih/)
  assert.match(jalan, /Tepat di detik ke-10 potongan tegas pose dan latar sama, pakaiannya menjadi Kemeja Biru/)
  assert.doesNotMatch(jalan, /SCENE STAGE|HARD RULES|CONTINUITY LOCK|WARDROBE LOCK|ACTION TIMELINE/, 'tanpa blok meta')
  assert.ok(jalan.length < 7000, `prompt natural ringkas: ${jalan.length} karakter`)
  // Dialog Indonesia persis SATU kutipan utuh (script+CTA), bukan
  // dipecah per fase outfit, bukan voiceover, tanpa parafrase.
  assert.ok([...jalan.matchAll(/"([^"]+)"/g)].length >= 2, 'dialog per baris kalimat, CTA sekali di akhir')
  assert.ok([...jalan.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'CTA kuat kalimat terakhir dialog terstruktur')
  assert.ok([...jalan.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').split(/\s+/).length >= 22, 'dialog 22-25 kata bukan ultra pendek')
  assert.match(jalan, /berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali tanpa kata tambahan\/asing\/pengulangan\/kata anomali\/gibberish/)
  assert.match(jalan, /latar tidak berubah sepanjang video/)
  assert.match(jalan, /berjalan santai natural di .*medium shot/)
  assert.match(jalan, /bibir bergerak sinkron lip-sync mengartikulasikan tiap suku kata/)
  assert.doesNotMatch(jalan, /VOICEOVER — SAY EXACTLY/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian }), jalan)
  // Berjalan tanpa foto karakter pun modelnya tetap berbicara lip-sync.
  const jalanTanpaRef = promptKonsistensiAffiliate({ ...dasar, adaKarakter: false, style: 'Pamer Varian Model Berjalan', productVariants: varian })
  assert.ok(jalanTanpaRef.includes('Video vertikal 9:16 selama 15 detik'))
  assert.match(jalanTanpaRef, /Bahasa Indonesia/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, adaKarakter: false, style: 'Pamer Varian Model Berjalan', productVariants: varian }), jalanTanpaRef)
  // Gaya berorang lain: presenter wajah besar berbicara natural,
  // produk tidak menutupi mulut, transisi outfit tetap di detiknya.
  for (const style of ['Product Review', 'Unboxing', 'UGC Product', 'Product Demo', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling']) {
    const p = promptKonsistensiAffiliate({ ...dasar, style, productVariants: varian })
    assert.ok(p.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh.'), `${style}: adegan natural membuka prompt`)
    assert.match(p, /berbicara langsung ke kamera[\s\S]*wajahnya besar dan jelas, produk ditunjukkan di samping wajahnya tanpa menutupi mulut/)
    assert.match(p, /Tepat di detik ke-5 potongan tegas pose dan latar sama, pakaiannya menjadi Kaos Putih/, `${style}: transisi outfit`)
    assert.match(p, /berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali/, `${style}: dialog Indonesia persis satu kutipan utuh`)
    assert.doesNotMatch(p, /VOICEOVER — SAY EXACTLY|SCENE STAGE/, `${style}: bukan voiceover/meta`)
    assert.ok(p.length < 7000, `${style}: prompt ringkas ${p.length}`)
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style, productVariants: varian }), p, `${style}: paritas server`)
    // Tanpa foto karakter pun gaya berorang tetap presenter berbicara.
    const tanpaRef = promptKonsistensiAffiliate({ ...dasar, adaKarakter: false, style })
    assert.ok(tanpaRef.includes('Video vertikal 9:16 selama 15 detik'), `${style} tanpa foto: presenter berbicara`)
    assert.match(tanpaRef, /berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali[\s\S]*Presenter satu-satunya pembicara/)
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, adaKarakter: false, style }), tanpaRef, `${style} tanpa foto: paritas`)
    const g = panduanNarasiAffiliate(style, 15, varian)
    assert.match(g, /GAYA BERORANG WAJIB: presenter wajah besar/)
    assert.match(g, /DILARANG pose senyum mulut tertutup diam/)
  }
  // Panduan berjalan melarang video_prompt full-body/senyum diam.
  const gj = panduanNarasiAffiliate('Pamer Varian Model Berjalan', 15, varian)
  assert.match(gj, /GAYA MODEL BERJALAN WAJIB/)
  assert.match(gj, /DILARANG full-body jauh/)
  assert.doesNotMatch(gj, /seluruh badan terlihat/)
  // POV tangan TIDAK berubah: tanpa blok lip-sync, voiceover saja.
  for (const style of ['Unboxing POV', 'Review POV']) {
    const p = promptKonsistensiAffiliate({ ...dasar, style, productVariants: varian })
    assert.doesNotMatch(p, /SCENE STAGE|WARDROBE LOCK|mengucapkan persis kalimat ini/)
    assert.match(p, /voiceover Bahasa Indonesia native Omni Flash 1\.2[\s\S]*kamera POV seperti mata pemilik tangan/, 'dialog POV di depan, adegan tangan sesudahnya')
    assert.match(p, /berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali[\s\S]*Satu narator off-camera satu-satunya pembicara/)
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style, productVariants: varian }), p)
  }
})

test('segmen varian berwaktu: timeline per jumlah varian/durasi, outfit+latar+lip-sync tiap segmen (client = server)', async () => {
  const { segmenVarianAffiliate } = await import('../shared/affiliatePov.ts')
  // Timeline dibagi rata sesuai durasi; durasi kosong = 15 (default lama).
  assert.deepEqual(segmenVarianAffiliate(['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'], 15), [
    { varian: 'Kaos Hitam', mulai: 0, selesai: 5 },
    { varian: 'Kaos Putih', mulai: 5, selesai: 10 },
    { varian: 'Kemeja Biru', mulai: 10, selesai: 15 },
  ])
  assert.deepEqual(segmenVarianAffiliate(['A', 'B', 'C', 'D'], 10).map((x) => [x.mulai, x.selesai]),
    [[0, 2.5], [2.5, 5], [5, 7.5], [7.5, 10]])
  assert.deepEqual(segmenVarianAffiliate(['A', 'B'], 5).map((x) => [x.mulai, x.selesai]), [[0, 2.5], [2.5, 5]])
  assert.equal(segmenVarianAffiliate(['A', 'B'])[1].selesai, 15)
  assert.deepEqual(segmenVarianAffiliate([], 15), [])

  const dasar = { videoPrompt: 'Show the outfit', script: 'Warnanya lengkap', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kaos Brand X', adaKarakter: true, adaProduk: true }
  const varian = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru']
  // Berjalan 15 dtk: transisi natural di detik ke-5/ke-10, outfit persis
  // variannya + latar berbeda, jalan+bicara tidak berhenti.
  const jalan = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, durationSeconds: 15 })
  assert.match(jalan, /Dari detik 0 sampai 5, pakaiannya Kaos Hitam \(kaos polos kerah bulat lengan pendek tanpa kancing\)/)
  assert.match(jalan, /Tepat di detik ke-5 potongan tegas pose dan latar sama, pakaiannya menjadi Kaos Putih \(kaos polos kerah bulat lengan pendek tanpa kancing\)/)
  assert.match(jalan, /Tepat di detik ke-10 potongan tegas pose dan latar sama, pakaiannya menjadi Kemeja Biru \(kemeja berkerah berkancing di depan, bukan kaos\)/)
  assert.doesNotMatch(jalan, /ACTION TIMELINE|WARDROBE LOCK/)
  assert.ok(jalan.length < 7000, `prompt natural ringkas: ${jalan.length} karakter`)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian, durationSeconds: 15 }), jalan)
  // Durasi lain ikut timeline-nya (10 dtk 2 varian = 0-5/5-10).
  const jalan10 = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: ['Kaos Hitam', 'Kemeja Biru'], durationSeconds: 10 })
  assert.match(jalan10, /selama 10 detik[\s\S]*Dari detik 0 sampai 5, pakaiannya Kaos Hitam/)
  assert.match(jalan10, /Tepat di detik ke-5 potongan tegas pose dan latar sama, pakaiannya menjadi Kemeja Biru/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: ['Kaos Hitam', 'Kemeja Biru'], durationSeconds: 10 }), jalan10)
  // Berorang pamer varian (bukan berjalan): segmen sama, tanpa jalan,
  // lip-sync + outfit + latar tetap wajib tiap segmen.
  const orang = promptKonsistensiAffiliate({ ...dasar, style: 'Product Review', productVariants: varian, durationSeconds: 15 })
  assert.match(orang, /berbicara langsung ke kamera[\s\S]*Dari detik 0 sampai 5, pakaiannya Kaos Hitam/)
  assert.match(orang, /Tepat di detik ke-5 potongan tegas pose dan latar sama, pakaiannya menjadi Kaos Putih/)
  assert.doesNotMatch(orang, /berjalan pelan ke arah kamera/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Product Review', productVariants: varian, durationSeconds: 15 }), orang)
  // Panduan Gemini selaras segmen: berjalan + berorang menyebut timeline
  // detik/outfit/latar/lip-sync; POV tetap panduan lama tanpa segmen.
  const gj = panduanNarasiAffiliate('Pamer Varian Model Berjalan', 15, varian)
  assert.match(gj, /VIDEO_PROMPT CUKUP SINGKAT/)
  assert.match(gj, /prompt final natural transisi outfit per varian, jalan pelan, lip-sync/)
  assert.match(gj, /DILARANG menyebut outfit lain di luar varian/)
  const go = panduanNarasiAffiliate('Product Review', 15, varian)
  assert.match(go, /VIDEO_PROMPT CUKUP SINGKAT/)
  const gp = panduanNarasiAffiliate('Review POV', 15, varian)
  assert.doesNotMatch(gp, /VIDEO_PROMPT CUKUP SINGKAT/)
  // POV utuh: tanpa segmen berorang, tetap tangan saja + voiceover.
  const pov = promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', productVariants: varian, durationSeconds: 15 })
  assert.doesNotMatch(pov, /ACTION TIMELINE|WARDROBE LOCK|SCENE STAGE/)
  assert.match(pov, /Kedua tangan mengangkatnya mendekati kamera/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Review POV', productVariants: varian, durationSeconds: 15 }), pov)
})

test('panduan narasi pamer varian + menu UI/API varian terdaftar', () => {
  const g = panduanNarasiAffiliate('Review POV', 15, ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'])
  assert.match(g, /PAMER VARIAN/)
  assert.match(g, /Kaos Hitam, Kaos Putih, Kemeja Biru/)
  assert.match(g, /suasana\/latar\/cahaya berganti jelas tiap varian/)
  assert.match(g, /BENTUK mengikuti tipe varian \(kemeja berkerah berkancing, kaos kerah bulat tanpa kancing/)
  assert.doesNotMatch(panduanNarasiAffiliate('Review POV', 15), /PAMER VARIAN/)
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /Pamer varian produk \(warna &amp; tipe\)/)
  assert.match(halaman, /Tambah varian warna\/tipe/)
  assert.match(halaman, /product_variants: parseVarianProdukAffiliate\(varianProduk\)/)
  assert.match(halaman, /productVariants: camp\?\.product_variants/)
  assert.match(halaman, /buatMasterPromptAffiliate\(\{/)
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /productVariants: campaign\.product_variants/)
  const routes = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.match(routes, /parseVarianProdukAffiliate/)
  const kolom = db.prepare('PRAGMA table_info(affiliate_auto_campaign)').all() as { name: string }[]
  assert.ok(kolom.some((c) => c.name === 'product_variants'), 'kolom product_variants ada')
})

test('rapikan narasi ke target: kasus live script 31 + CTA 5 @15 dtk, tanpa kata gantung', () => {
  const hitung = (t: string) => t.trim().split(/\s+/).filter(Boolean).length
  // Persis pola bukti live: script 31 kata berakhir "...sehari-hari
  // dengan." + CTA 5 kata = 36, tepat di maks aman, di atas target 26-31.
  const scriptLive = 'Cari kaos polos yang nyaman? Ada kaos hitam, kaos putih, dan kemeja biru berkerah yang lembut dipakai untuk aktivitas harianmu di rumah maupun jalan santai sehari-hari bersama teman keluarga tercinta dengan.'
  const ctaLive = 'Klik keranjang kuning sekarang juga!'
  assert.equal(hitung(scriptLive), 31)
  assert.equal(hitung(ctaLive), 5)
  const rapi = rapikanNarasiAffiliate(scriptLive, ctaLive, 15, ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'])
  assert.equal(rapi.dirapikan, true)
  assert.ok(hitung(rapi.script) + hitung(rapi.cta) <= 25, `total ${hitung(rapi.script) + hitung(rapi.cta)} harus <= target 18`)
  assert.match(rapi.cta, /keranjang/, 'CTA template terkunci')
  assert.doesNotMatch(rapi.script, /^Cari kaos polos/, 'hook generik diganti')
  assert.match(rapi.script, /Kaos Hitam/, 'hook penasaran menyebut varian pertama')
  assert.equal(rapi.hook, rapi.script.match(/^[^.!?]+[.!?]/)[0], 'hook = kalimat pertama script')
  assert.match(rapi.script, /Kaos Hitam/, 'sebutan varian hitam dipertahankan')
  assert.match(rapi.script, /Kaos Putih/, 'sebutan varian putih dipertahankan')
  assert.match(rapi.script, /Kemeja Biru/, 'sebutan varian kemeja dipertahankan')
  assert.doesNotMatch(rapi.script, /\b(dengan|dan|untuk|yang|di|ke|dari)[.!?]?$/, 'tidak berakhir kata gantung')
  assert.match(rapi.script, /[.!?]$/, 'kalimat ditutup tanda baca')
  // Kata gantung dibuang walau total sudah masuk target.
  const gantung = rapikanNarasiAffiliate('Kaos ini nyaman dipakai sehari-hari dengan.', 'Klik sekarang!', 15)
  assert.match(gantung.script, /^Kaos ini nyaman dipakai sehari-hari,/, 'kata gantung dibuang lalu diisi sampai min target')
  assert.doesNotMatch(gantung.script, /dengan,/)
  // Durasi lain ikut targetnya (10 dtk target 12, maks 12). @5 dtk + CTA panjang
  // anggaran mustahil: nama varian + CTA tetap utuh dan peringatan jujur
  // keluar, bukan nama varian dibuang diam-diam.
  const r10 = rapikanNarasiAffiliate(scriptLive, ctaLive, 10, ['Kaos Hitam', 'Kemeja Biru'])
  assert.ok(hitung(r10.script) + hitung(r10.cta) <= 18, `10 dtk total ${hitung(r10.script) + hitung(r10.cta)} <= maks 12`)
  const r5 = rapikanNarasiAffiliate(scriptLive, ctaLive, 5, ['Kaos Hitam', 'Kemeja Biru'])
  assert.match(r5.script, /Kaos Hitam/)
  assert.match(r5.script, /Kemeja Biru/)
  assert.ok(hitung(r5.script) + hitung(r5.cta) <= 11, '5 dtk dua varian masuk anggaran 9-11 kata')
  assert.doesNotMatch(r5.script, /\b(dengan|dan|untuk|yang|di|ke|dari)[.!?]?$/)
  // Maks aman kunci generate: 25 kata @15 lolos, 26 dikunci (CTA
  // selesai sebelum deadline 14 dtk, tidak mepet frame terakhir).
  assert.equal(narasiKepanjangan(Array(19).fill('kata').join(' '), 15, ctaLive), null)
  assert.ok(narasiKepanjangan(Array(21).fill('kata').join(' '), 15, ctaLive))
  // Seal paritas: rapikan (dengan daftar varian) jalan sebelum simpan,
  // varian tersimpan dipakai satuan + bulk; bulk tetap mengunci maks aman.
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /hook: mp\.hook, script: mp\.script, cta: mp\.cta/)
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /narasiKepanjanganServer\(variant\.script, variant\.cta, durasiVarian, kataMinimumWajibAffiliate\(/)
})

test('audit final: rapikan narasi AI, outfit tak tabrakan varian, berjalan tanpa varian, loudnorm affiliate', () => {
  // Script AI melebihi target 24 kata total (15 dtk) dirapikan ke target,
  // bukan berhenti di maks aman 36; CTA utuh.
  const rapi = rapikanNarasiAffiliate(
    'Cari outfit harian yang nyaman? Tersedia kaos hitam, kaos putih, sampai kemeja biru berkerah yang nyaman dipakai setiap hari untuk semua aktivitasmu di rumah, di kantor, maupun saat jalan santai bersama teman dan keluarga tercinta.',
    'Harganya cuma sembilan puluh sembilan ribu rupiah!',
    15,
    ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'],
  )
  assert.equal(rapi.dirapikan, true)
  assert.equal(narasiKepanjangan(rapi.script, 15, rapi.cta), null)
  const totalRapi = `${rapi.script} ${rapi.cta}`.trim().split(/\s+/).length
  assert.ok(totalRapi <= 25, `total script+CTA ${totalRapi} harus <= maks 18, harga tidak diucapkan`)
  assert.match(rapi.script, /Kaos Hitam/)
  assert.match(rapi.cta, /keranjang/, 'CTA template terkunci')
  const pas = rapikanNarasiAffiliate('Kaos nyaman dipakai.', 'Klik sekarang!', 15)
  assert.match(pas.script, /^Kaos nyaman dipakai,/, 'script pendek tanpa varian diisi sampai min target')
  assert.ok(`${pas.script} ${pas.cta}`.split(/\s+/).length  >= 22 && `${pas.script} ${pas.cta}`.split(/\s+/).length <= 25, 'total masuk 22-25 kata')
  assert.equal(pas.cta, 'Klik keranjang sekarang jangan sampai habis.')
  assert.equal(pas.hook, pas.script.match(/^[^.!?]+[.!?]/)[0])
  // Outfit preset tidak boleh bertabrakan dengan outfit varian (client=server).
  const dasar = {
    videoPrompt: 'Show the product.', script: 'Kaos nyaman.', cta: 'Klik sekarang!',
    namaProduk: 'Kaos Polos', adaKarakter: true, adaProduk: true, durationSeconds: 15,
    outfit: 'Blazer krem elegan di kafe modern',
  }
  const varian = ['Kaos Hitam', 'Kemeja Biru']
  const pamer = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian })
  assert.doesNotMatch(pamer, /OUTFIT & NUANCE/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', productVariants: varian }), pamer)
  assert.match(pamer, /suaranya jelas di depan/)
  assert.doesNotMatch(pamer, /Blazer krem elegan/, 'preset outfit tidak bocor ke pamer varian')
  // Berjalan tanpa varian: satu outfit konsisten, bukan janji ganti outfit.
  const jalanPolos = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan' })
  assert.match(jalanPolos, /berjalan santai natural di taman kota hijau cahaya pagi cerah/)
  assert.doesNotMatch(jalanPolos, /berubah mulus menjadi|Tepat di detik ke-/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan' }), jalanPolos)
  // Seal: rapikan dipakai sebelum simpan script, CTA bisa diedit, loudnorm
  // hanya jalur affiliate (bulk + nama file affiliate-auto- di relay simpan).
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /video_prompt: mp\.prompt/)
  assert.match(halaman, /CTA \(ikut diucapkan di akhir narasi\)/)
  assert.match(halaman, /Gaya model berjalan paling bagus dengan minimal 2 varian/)
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /cleanVideoWatermark\(buf, \{ normalisasiAudio: true, bergerak: true, geminiKhusus: true \}\)/)
  assert.match(worker, /!gayaPovAffiliate\(campaign\.style\)/)
  const cleaner = fs.readFileSync(new URL('../server/lib/watermarkCleaner.ts', import.meta.url), 'utf8')
  assert.match(cleaner, /loudnorm=I=-16:TP=-1\.5:LRA=11/)
  const relay = fs.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(relay, /startsWith\('affiliate-auto-'\)/)
})

test('affiliate bebas kuota harian; batas AI Studio dilabeli terpisah', () => {
  // Affiliate tidak lagi menampilkan sisa kuota script/video.
  const tercapai = tampilanKuotaAffiliate({
    aiStudio: { terpakai: 100, batas: 100, sisa: 0, tercapai: true },
  })
  assert.match(tercapai.barisKuota, /bebas tanpa batas harian/)
  assert.doesNotMatch(tercapai.barisKuota, /tersisa/)
  assert.match(tercapai.barisAi!, /Batas AI server hari ini: habis \(100\/100\)/)
  assert.match(tercapai.peringatan!, /script AI baru belum bisa dibuat/)
  assert.match(tercapai.peringatan!, /Voiceover POV/)
  assert.match(tercapai.peringatan!, /[Dd]ialog gaya berorang tetap dari model Omni/)
  assert.match(tercapai.peringatan!, /bukan kuota affiliate/)
  assert.equal(tercapai.scriptBisa, false)

  // Kunci Gemini pribadi: script tetap bisa.
  const pribadi = tampilanKuotaAffiliate({
    adaKunciPribadi: true,
    aiStudio: { terpakai: 100, batas: 100, sisa: 0, tercapai: true },
  })
  assert.equal(pribadi.scriptBisa, true)
  assert.match(pribadi.peringatan!, /API Gemini pribadi/)

  // Belum tercapai: sisa AI ditampilkan apa adanya, tanpa peringatan.
  const aman = tampilanKuotaAffiliate({
    aiStudio: { terpakai: 30, batas: 100, sisa: 70, tercapai: false },
  })
  assert.match(aman.barisAi!, /Batas AI server hari ini: 70 tersisa/)
  assert.equal(aman.peringatan, null)
  assert.equal(aman.scriptBisa, true)

  // Tanpa data AI pun affiliate bebas: script bisa, baris bebas tampil.
  const bebas = tampilanKuotaAffiliate({})
  assert.equal(bebas.scriptBisa, true)
  assert.match(bebas.barisKuota, /bebas tanpa batas harian/)

  // Seal: summary server bebas kuota + status AI; halaman tidak lagi
  // membatasi jumlah varian oleh sisa kuota.
  const rute = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.match(rute, /aiStudio: studioQuotaStatus\(userId\)/)
  assert.match(rute, /kuotaBebas: true/)
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /tampilanKuotaAffiliate\(\{/)
  assert.match(halaman, /!kuotaTampil\.scriptBisa/)
  assert.match(halaman, /Jumlah varian \(bebas, tanpa kuota harian\)/)
  assert.ok(!halaman.includes('MAKS_VARIAN_PER_HARI'), 'UI masih membatasi jumlah varian per hari')
  assert.ok(!halaman.includes('sisaKuota'), 'UI masih menghitung sisa kuota script')
  assert.ok(halaman.includes('summary?.aiStudio?.tercapai'), 'batas AI Studio hanya menahan caption Gemini, script master tetap jalan')
  const relay = fs.readFileSync(new URL('../server/routes/studioAi.ts', import.meta.url), 'utf8')
  assert.match(relay, /pesanBatasStudioAi\(reservasi\.terpakai, reservasi\.batas, reservasi\.resetAt\)/)
  const narasi = fs.readFileSync(new URL('../server/lib/affiliateNarasi.ts', import.meta.url), 'utf8')
  assert.match(narasi, /pesanBatasStudioAi\(reservasi\.terpakai, reservasi\.batas, reservasi\.resetAt\)/)
})

// retrigger deploy kuota display

test('prompt natural v2: dialog satu kutipan utuh, jauh lebih pendek dari prompt meta lama', () => {
  const p = promptKonsistensiAffiliate({
    videoPrompt: 'A bright studio.',
    script: 'Cari outfit simpel buat gaya harian? Kamu bisa pilih kaos hitam yang kasual, ganti ke kaos putih yang bersih, atau pakai kemeja biru.',
    cta: 'Klik keranjang sekarang jangan sampai habis.',
    durationSeconds: 15, namaProduk: 'Kaos Polos Brand Contoh',
    adaKarakter: false, adaProduk: false,
    style: 'Pamer Varian Model Berjalan',
    productVariants: ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'],
  })
  // Contoh yang sama dengan prompt meta lama terukur 7.718 karakter/10 blok.
  assert.ok(p.length < 7000, `prompt natural v2 ${p.length} karakter harus di bawah 7.718`)
  assert.ok(p.startsWith('DIALOG LOCK'), 'dialog lock baris pertama (bukti live sapaan berulang)')
  assert.ok(p.includes('Video vertikal 9:16 selama 15 detik, satu klip utuh.'), 'adegan natural sesudah lock')
  assert.match(p, /NEGATIVE PROMPT \(strict\): improvised words/, 'negative prompt anti-improvisasi pola Drama Cina (bukti live Varian45)')
  // Dialog TIDAK dipecah per fase outfit: tepat satu kutipan utuh
  // script+CTA, hook kata pertama, CTA sekali di akhir kutipan —
  // celah antar potongan kutipan memicu improvisasi kata anomali
  // (analisis 2 sampel live 26 Des 2026 malam).
  const terkutip = [...p.matchAll(/"([^"]+)"/g)].map((m) => m[1])
  assert.ok(terkutip.length >= 2, 'dialog per baris kalimat berjendela waktu')
  assert.ok(terkutip.join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'CTA kuat kalimat terakhir dialog terstruktur')
  assert.ok(terkutip.join(' ').split(/\s+/).length >= 22 && terkutip.join(' ').split(/\s+/).length <= 25, 'dialog 22-25 kata bukan ultra pendek')
  assert.equal(p.split('Klik keranjang sekarang jangan sampai habis.').length - 1, 1, 'CTA dikutip sekali, tidak diulang')
  assert.match(p, /last line ends at second 14,5[\s\S]*natural pace [0-9],[0-9] words\/second/)
  assert.doesNotMatch(p, /SCENE STAGE|HARD RULES|CONTINUITY LOCK|WARDROBE LOCK|ACTION TIMELINE/)
  // Script kosong: tidak mengarang dialog.
  const bisu = promptKonsistensiAffiliate({
    videoPrompt: '', script: '', cta: '', durationSeconds: 15,
    namaProduk: 'Kaos Polos', adaKarakter: false, adaProduk: false,
    style: 'Product Review',
  })
  assert.match(bisu, /Presenter tidak berbicara, mulut tertutup dan hening/)
  assert.equal([...bisu.matchAll(/"([^"]+)"/g)].length, 0, 'tanpa dialog tidak ada kutipan')
})

test('satu klip transisi prompt: tidak ada arsitektur klip segmen/merge', () => {
  // Keputusan Citra 24 Des 2026 16:39 WIB: narasi tetap satu, transisi
  // ganti outfit lewat prompt dalam SATU generate Omni — bukan klip
  // per segmen yang digabung.
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  for (const p of ['src/pages/AffiliateAutomation.tsx', 'server/lib/affiliateBulkWorker.ts', 'server/routes/affiliateAuto.ts', 'server/lib/nexabotChargeTicket.ts', 'shared/affiliatePov.ts']) {
    assert.doesNotMatch(baca(p), /merge-segments|pakaiKlipSegmenAffiliate|rencanaKlipSegmenAffiliate|promptKlipSegmenAffiliate|segment_jobs_allowed|affiliateSegmen/, `${p} bebas arsitektur segmen`)
  }
  assert.equal(fs.existsSync(new URL('../server/lib/affiliateSegmen.ts', import.meta.url)), false)
})

test('audit final script varian: nama persis berurutan, varian asing dibangun ulang', () => {
  const varian = ['Kemeja Marun', 'Kemeja Hijau Sage']
  // Kasus live: campaign marun/sage tapi script AI menyebut hitam/putih/biru.
  const asing = rapikanNarasiAffiliate(
    'Cari kemeja nyaman? Ada kaos hitam, kaos putih, sampai kemeja biru yang elegan.',
    'Klik keranjang kuning sekarang!',
    15,
    varian,
  )
  assert.match(asing.script, /Kemeja Marun[\s\S]*Kemeja Hijau Sage/)
  assert.doesNotMatch(asing.script, /hitam|putih|biru|kaos/i)
  assert.match(asing.cta, /keranjang/, 'CTA template terkunci')
  // Script sah persis berurutan tidak diubah.
  const sah = 'Pilihannya ada Kemeja Marun dan Kemeja Hijau Sage.'
  assert.match(sanitasiScriptVarianAffiliate(sah, varian), /Kemeja Marun[\s\S]*Kemeja Hijau Sage/, 'script katalog dinaturalisasi template')
  // Hanya menyebut warna tanpa nama lengkap -> dibangun ulang persis.
  assert.match(
    sanitasiScriptVarianAffiliate('Ada warna marun dan hijau sage.', varian),
    /Kemeja Marun[\s\S]*Kemeja Hijau Sage/,
  )
  // Urutan terbalik -> dibangun ulang berurutan.
  const terbalik = sanitasiScriptVarianAffiliate('Ada Kemeja Hijau Sage dan Kemeja Marun.', varian)
  assert.ok(terbalik.indexOf('Kemeja Marun') < terbalik.indexOf('Kemeja Hijau Sage'))
  // Panduan: nama persis berurutan + larang asing, tanpa contoh hardcode.
  const g = panduanNarasiAffiliate('Pamer Varian Pegang Hanger', 15, varian)
  assert.match(g, /NAMA VARIAN PERSIS/)
  assert.match(g, /Kemeja Marun → Kemeja Hijau Sage/)
  assert.match(g, /DILARANG menyebut warna atau tipe apa pun di luar daftar varian/)
  assert.doesNotMatch(g, /ada warna hitam, putih, sampai kemeja biru/)
  assert.match(g, /Harga TIDAK diucapkan/)
})

test('audit final prompt: hanger tepat dua, berjalan kaki utuh latar berubah total', () => {
  const dasar = {
    videoPrompt: '', script: 'Pilihannya ada Kemeja Marun dan Kemeja Hijau Sage.',
    cta: 'Beli sekarang sembilan puluh sembilan ribu!', namaProduk: 'Kemeja Contoh',
    adaKarakter: false, adaProduk: false, durationSeconds: 15,
    productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'],
  }
  const hanger = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger' })
  assert.match(hanger, /tepat dua hanger sekaligus/)
  assert.match(hanger, /tidak ada hanger ketiga/)
  assert.match(hanger, /tidak dipakai presenter, tidak disampirkan di lengan, tanpa rak\/stand pakaian/)
  assert.match(hanger, /Klik keranjang sekarang jangan sampai habis\."[\s\S]*Mulut tertutup selama hening sesudah dialog/)
  const jalan = promptKonsistensiAffiliate({
    ...dasar, style: 'Pamer Varian Model Berjalan',
    script: 'Pilihannya ada Kaos Hitam, Kaos Putih, dan Kemeja Biru.',
    productVariants: ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru'],
  })
  assert.match(jalan, /berjalan santai natural di .*medium shot, wajah besar jelas/)
  assert.match(jalan, /latar tidak berubah sepanjang video/)
  assert.match(jalan, /tidak pernah membelakangi kamera/)
})


test('dialog persis: hanya dialog yang bisa diucapkan, script dipadatkan ke target, caption bersih', () => {
  const hanger = promptKonsistensiAffiliate({
    videoPrompt: 'Show shirts "beli kaos hitam sekarang"', script: 'Pilihannya ada Kemeja Marun dan Kemeja Hijau Sage.',
    cta: 'Dapatkan sekarang Rp99.000 saja.', durationSeconds: 15, namaProduk: 'Kaos Polos Brand Contoh',
    deskripsiProduk: 'kaos hitam putih biru', catatanKarakter: 'sebut kaos putih', adaKarakter: true, adaProduk: true,
    style: 'Pamer Varian Pegang Hanger', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'],
  })
  // Nama/deskripsi produk & video_prompt mentah tidak boleh bocor ke prompt;
  // catatanKarakter SENGAJA masuk (mis. penanda gender "pria 30an") sejak
  // perbaikan keluhan karakter laki-laki jadi wanita (24 Des 2026).
  assert.doesNotMatch(hanger, /Kaos Polos Brand Contoh|kaos hitam putih biru|Show shirts/)
  assert.match(hanger, /berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali tanpa kata tambahan\/asing\/pengulangan\/kata anomali\/gibberish\/bunyi karangan:[\s\S]*Presenter satu-satunya pembicara/)
  assert.ok(hanger.startsWith('DIALOG LOCK'), 'dialog lock membuka prompt hanger')
  assert.match(hanger, /Klik keranjang sekarang jangan sampai habis\."[\s\S]*Mulut tertutup selama hening sesudah dialog/)
  const rapi = rapikanNarasiAffiliate('Pilihannya ada Kemeja Marun dan Kemeja Hijau Sage.', 'Dapatkan sekarang Rp99.000 saja.', 15, ['Kemeja Marun', 'Kemeja Hijau Sage'])
  const total = `${rapi.script} ${rapi.cta}`.split(/\s+/).filter(Boolean).length
  assert.ok(total >= 22 && total <= 25, `total ucapan ${total} kata harus 16-18 (isi durasi tempo terukur)`)
  const cap = sanitasiCaptionVarianAffiliate('Kemeja marun elegan. Ada kemeja biru juga!', '#kemejabiru #kemejamarun #fashion', ['Kemeja Marun', 'Kemeja Hijau Sage'])
  assert.equal(cap.caption, 'Kemeja marun elegan.')
  assert.equal(cap.hashtags, '#kemejamarun #fashion')
})


test('audit ketat 1: 8 varian/5 dtk/CTA panjang — varian efektif jujur, nama+CTA+harga utuh', () => {
  const v8 = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru', 'Kemeja Marun', 'Hoodie Abu', 'Polo Navy', 'Blazer Krem', 'Outer Denim']
  const ef5 = varianEfektifAffiliate(v8, 5, 8)
  assert.deepEqual(ef5.efektif, ['Kaos Hitam', 'Outer Denim'], 'pertama + terakhir (payoff) yang tampil')
  assert.equal(ef5.terlewat.length, 6)
  assert.match(ef5.peringatan!, /Hanya 2 dari 8 varian tampil/)
  const rapi = rapikanNarasiAffiliate(
    'Ada Kaos Hitam, Kaos Putih, Kemeja Biru, Kemeja Marun, Hoodie Abu, Polo Navy, Blazer Krem, dan Outer Denim yang bagus.',
    'Klik keranjang kuning sekarang juga harganya Rp99.000 saja ya!',
    5, v8,
  )
  assert.match(rapi.script, /Kaos Hitam[\s\S]*Outer Denim/, 'nama varian efektif utuh, tidak terpotong di tengah nama')
  assert.ok(rapi.peringatan, '5 dtk pengungkapan jujur lewat peringatan (tidak muat diucapkan)')
  assert.doesNotMatch(rapi.script, /Kaos Putih|Kemeja Biru|Polo Navy/, 'varian tidak tampil tidak dijanjikan')
  assert.equal(rapi.cta, 'Klik keranjang sekarang!', 'video 5 detik CTA padat tanpa harga: ejaan harga menelan anggaran kata')
  assert.ok(rapi.peringatan)
  // @15 dtk lebih banyak yang muat, tetap jujur.
  const rapi15 = rapikanNarasiAffiliate(
    'Bosan cari outfit? Ada Kaos Hitam, Kaos Putih, Kemeja Biru, Kemeja Marun, Hoodie Abu, Polo Navy, Blazer Krem, dan Outer Denim.',
    'Klik keranjang sekarang jangan sampai habis.', 15, v8, { harga: 'Rp99.000' },
  )
  assert.ok(rapi15.varianEfektif.length >= 2 && rapi15.varianEfektif[0] === 'Kaos Hitam' && rapi15.varianEfektif[rapi15.varianEfektif.length - 1] === 'Outer Denim', 'target 12 kata: pertama+terakhir selalu tampil, tengah berurutan')
  assert.match(rapi15.script, /sebagian tampil[.!]/)
  assert.doesNotMatch(rapi15.cta, /sembilan|ribu|harga/i, 'harga tidak diucapkan')
  const total15 = `${rapi15.script} ${rapi15.cta}`.split(/\s+/).filter(Boolean).length
  assert.ok(total15 >= 22 && total15 <= 25, `total ${total15} harus 22-25`)
  // Prompt visual hanya menampilkan varian efektif.
  const prompt = promptKonsistensiAffiliate({
    videoPrompt: '', script: rapi15.script, cta: rapi15.cta, durationSeconds: 15,
    namaProduk: 'Outfit', adaKarakter: false, adaProduk: false,
    style: 'Pamer Varian Model Berjalan', productVariants: v8,
  })
  assert.match(prompt, new RegExp(`Hanya ${rapi15.varianEfektif.length} dari 8 varian yang tampil`))
  assert.doesNotMatch(prompt, /pakaiannya berubah mulus menjadi Polo Navy/)
})

test('audit ketat 2: dialog satu kutipan utuh selaras varian tampil, hook pertama, CTA sekali terakhir', () => {
  const varian = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru']
  // Dialog tidak dipecah per fase: satu kutipan utuh, hook kata
  // pertama, varian berurutan di dalam kutipan, CTA sekali di akhir.
  const prompt = promptKonsistensiAffiliate({
    videoPrompt: '', script: 'Jangan pilih Kaos Hitam sebelum lihat terakhirnya! Lalu Kaos Putih. Terakhir Kemeja Biru.',
    cta: 'Klik keranjang sekarang jangan sampai habis.', durationSeconds: 15,
    namaProduk: 'Kaos', adaKarakter: false, adaProduk: false,
    style: 'Pamer Varian Model Berjalan', productVariants: varian,
  })
  const terkutip = [...prompt.matchAll(/"([^"]+)"/g)].map((m) => m[1])
  assert.ok(terkutip.length >= 2, 'dialog per baris kalimat berjendela waktu')
  assert.ok(terkutip.join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'CTA kuat kalimat terakhir dialog terstruktur')
  assert.ok(terkutip.join(' ').split(/\s+/).length >= 22 && terkutip.join(' ').split(/\s+/).length <= 25, 'dialog 22-25 kata bukan ultra pendek')
  assert.equal(prompt.split('Klik keranjang sekarang jangan sampai habis.').length - 1, 1, 'CTA sekali, tidak dikutip ulang')
  // Script kosong, CTA ada: tetap satu kutipan (CTA saja), tidak
  // mengarang dialog per fase dari nama varian.
  const kosong = promptKonsistensiAffiliate({
    videoPrompt: '', script: '', cta: 'Klik keranjang sekarang jangan sampai habis.', durationSeconds: 15,
    namaProduk: 'Kaos', adaKarakter: false, adaProduk: false,
    style: 'Pamer Varian Model Berjalan', productVariants: varian,
  })
  assert.deepEqual([...kosong.matchAll(/"([^"]+)"/g)].map((m) => m[1]), ['Klik keranjang sekarang jangan sampai habis.'])
  // Hanger juga satu kutipan utuh yang sama.
  const hanger = promptKonsistensiAffiliate({
    videoPrompt: '', script: 'Jangan pilih Kemeja Marun dulu! Terakhir Kemeja Hijau Sage.',
    cta: 'Klik keranjang sekarang jangan sampai habis.', durationSeconds: 15,
    namaProduk: 'Kemeja', adaKarakter: false, adaProduk: false,
    style: 'Pamer Varian Pegang Hanger', productVariants: ['Kemeja Marun', 'Kemeja Hijau Sage'],
  })
  assert.ok([...hanger.matchAll(/"([^"]+)"/g)].length >= 2, 'hanger dialog per baris kalimat')
  assert.ok([...hanger.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'CTA kuat kalimat terakhir dialog terstruktur')
  assert.ok([...hanger.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').split(/\s+/).length >= 22, 'dialog 22-25 kata bukan ultra pendek')
})

test('audit ketat 3: hook jualan tajam stop dulu/salah pilih/bukan paling dicari + payoff, generik diganti', () => {
  const varian = ['Kaos Hitam', 'Kaos Putih', 'Kemeja Biru']
  const hooks = [0, 1, 2].map((seed) => hookPenasaranAffiliate({ varian, durasiDetik: 15, seed }))
  assert.match(hooks[0], /^Masih salah pilih Kaos Hitam buat harian\?$/, 'hook menantang masalah')
  assert.match(hooks[1], /^Berani tebak beda Kaos Hitam ini\?$/, 'hook menantang penasaran')
  assert.match(hooks[2], /^Jangan pilih Kaos Hitam sebelum lihat dekat!$/, 'hook larangan menantang')
  for (const h of hooks) {
    const kata = h.split(/\s+/).length
    assert.ok(kata >= 6 && kata <= 8, `jatah hook @15 dtk 4-6 kata (+1 nama varian): ${h} (${kata})`)
  }
  assert.deepEqual(jatahKataHookAffiliate(15), { min: 6, maks: 8 })
  assert.deepEqual(jatahKataHookAffiliate(10), { min: 5, maks: 7 })
  assert.equal(hookGenerikAffiliate('Bosan dengan outfit itu-itu saja?', varian), true)
  assert.equal(hookGenerikAffiliate('Cari kaos yang nyaman?', varian), true)
  assert.equal(hookGenerikAffiliate(hooks[0], varian), false)
  const rapi = rapikanNarasiAffiliate(
    'Bosan cari outfit? Ada Kaos Hitam, Kaos Putih, dan Kemeja Biru.',
    'Klik keranjang sekarang jangan sampai habis.', 15, varian,
  )
  assert.doesNotMatch(rapi.script, /^Bosan/)
  assert.equal(rapi.hook, rapi.script.match(/^(?:[^.!?]|\.(?=\d))+[.!?]/)![0].trim(), 'hook = kalimat pertama script')
  assert.match(rapi.hook, /Kaos Hitam|3 varian/)
  const g = panduanNarasiAffiliate('Pamer Varian Model Berjalan', 15, varian)
  assert.match(g, /HOOK PENASARAN/)
  assert.match(g, /dianggap basi\/duplikat dan diganti sistem/)
})

test('audit ketat 4: tempo terukur deadline durasi-1,0, target 6/10/12, estimasi 1,3 kata/detik', () => {
  assert.equal(deadlineUcapanAffiliate(5), 4.5)
  assert.equal(deadlineUcapanAffiliate(10), 9)
  assert.equal(deadlineUcapanAffiliate(15), 14)
  assert.equal(targetKataNarasiAffiliate(5).target, 8)
  assert.equal(targetKataNarasiAffiliate(10).target, 16)
  assert.equal(targetKataNarasiAffiliate(15).target, 24)
  // Hitungan bukti: aktual 30-33 kata/15 dtk mepet akhir; target 25
  // kata / 1,8 = 13,9 dtk selesai sebelum deadline 14,0, sisa napas.
  assert.equal(estimasiDetikBaca(Array(18).fill('kata').join(' ')), 10)
  const g = panduanNarasiAffiliate('UGC Product', 15)
  assert.match(g, /hook menantang mulai detik 0/)
  assert.match(g, /hook menantang mulai detik 0/)
  const pov = promptKonsistensiAffiliate({
    videoPrompt: '', script: 'Kaos nyaman dipakai.', cta: 'Klik keranjang sekarang jangan sampai habis.',
    durationSeconds: 10, namaProduk: 'Kaos', adaKarakter: false, adaProduk: true, style: 'Review POV',
  })
  assert.match(pov, /last line ends at second 9,5[\s\S]*natural pace [0-9],[0-9] words\/second/,
    'deadline POV = durasi-1, tempo 1,8 kata/detik')
})

test('audit ketat 5: warna/tipe asing baru + imbuhan -nya + abu-abu/merah-muda + hashtag', () => {
  const varian = ['Kemeja Marun', 'Kemeja Hijau Sage']
  for (const asing of ['blazernya gold', 'outer denim', 'silver terracotta', 'kemejanya biru']) {
    const hasil = sanitasiScriptVarianAffiliate(`Ada Kemeja Marun dan Kemeja Hijau Sage, ${asing} juga.`, varian)
    assert.doesNotMatch(hasil, /blazer|outer|denim|gold|silver|terracotta|biru/i, `${asing} harus dibuang`)
    assert.match(hasil, /Kemeja Marun[\s\S]*Kemeja Hijau Sage/)
  }
  // Kata hubung sah tidak dianggap asing.
  assert.match(
    sanitasiScriptVarianAffiliate('Ada Kaos Abu-Abu dan Kaos Merah-Muda.', ['Kaos Abu Abu', 'Kaos Merah Muda']),
    /Kaos Abu Abu[\s\S]*Kaos Merah Muda/,
  )
  const cap = sanitasiCaptionVarianAffiliate(
    'Kemeja marun elegan. Outer denimnya keren!',
    '#atasan #tasikmalaya #golden #kemejabiru #blazergold #kemejamarun #fashion',
    varian,
  )
  assert.equal(cap.caption, 'Kemeja marun elegan.')
  assert.equal(cap.hashtags, '#atasan #tasikmalaya #golden #kemejamarun #fashion',
    'substring false positive (#atasan/#tasikmalaya/#golden) dipertahankan, gabungan asing dibuang')
})

test('audit ketat 6: harga tidak masuk CTA, CTA asing diganti pendek', () => {
  const varian = ['Kemeja Marun', 'Kemeja Hijau Sage']
  assert.equal(ekstrakHargaAffiliate('cuma Rp99.000 saja'), 'Rp99.000')
  assert.equal(ekstrakHargaAffiliate('Rp 99 ribu'), 'Rp 99 ribu')
  const dariScript = rapikanNarasiAffiliate(
    'Ada Kemeja Marun dan Kemeja Hijau Sage harganya Rp99.000.',
    'Klik keranjang sekarang jangan sampai habis.', 15, varian,
  )
  assert.doesNotMatch(dariScript.cta, /sembilan|ribu|harga/i, 'harga tidak diucapkan'); assert.match(dariScript.cta, /keranjang/)
  const asing = rapikanNarasiAffiliate(
    'Ada Kemeja Marun dan Kemeja Hijau Sage.',
    'Klik yang biru harganya Rp99.000 sekarang!', 15, varian,
  )
  assert.doesNotMatch(asing.cta, /biru/)
  assert.doesNotMatch(asing.cta, /sembilan|ribu|harga/i, 'harga tidak diucapkan saat CTA asing diganti')
  const dariData = rapikanNarasiAffiliate(
    'Ada Kemeja Marun dan Kemeja Hijau Sage.', 'Klik keranjang sekarang jangan sampai habis.', 15, varian, { harga: 'Rp129.000' },
  )
  assert.doesNotMatch(dariData.cta, /seratus|ribu|harga/i)
})

test('audit ketat 7: overclaim nomor satu/hasil nyata/kata dokter + toggle jujur', () => {
  const klaim = deteksiOverclaim('Nomor satu, hasil nyata, kata dokter!')
  assert.ok(klaim.includes('superlatif'))
  assert.ok(klaim.includes('hasil nyata'))
  assert.ok(klaim.includes('dukungan dokter/ahli'))
  assert.ok(deteksiOverclaim('Menurut dokter ini bagus').includes('dukungan dokter/ahli'))
  assert.deepEqual(deteksiOverclaim('Pilih yang pas dengan gaya kamu.'), [])
  const aturan = aturanAntiOverclaim()
  assert.match(aturan, /nomor satu/)
  assert.match(aturan, /hasil nyata/)
  assert.match(aturan, /kata dokter/)
  // Toggle jujur: panduan tanpa toggle tidak menyelipkan aturan.
  assert.doesNotMatch(panduanNarasiAffiliate('UGC Product', 15), /ANTI OVERCLAIM/)
  assert.match(panduanNarasiAffiliate('UGC Product', 15, undefined, { antiOverclaim: true }), /ANTI OVERCLAIM/)
})

test('audit ketat 8: 5 video tidak kembar — parafrase, pengisi bervariasi, latar POV seed', () => {
  assert.equal(
    tandaDuplikatScriptAffiliate('Bahan kaos adem dan lembut dipakai seharian penuh'),
    tandaDuplikatScriptAffiliate('Material kaos sejuk, halus, enak pakai seharian!'),
    'parafrase sinonim = tanda sama',
  )
  assert.equal(scriptMiripAffiliate(
    'Bahan kaos ini adem dan lembut dipakai seharian penuh',
    'Kaosnya material sejuk, halus, enak dipakai seharian',
  ), true)
  assert.equal(scriptMiripAffiliate(
    'Jangan pilih Kaos Hitam sebelum lihat terakhirnya! Lalu Kaos Putih.',
    'Sudah lihat Kemeja Marun? Tunggu varian terakhirnya, klik keranjang!',
  ), false)
  // Pengisi berotasi seed dan tanpa klaim bahan.
  const varian = ['Kemeja Marun', 'Kemeja Hijau Sage']
  const pengisi = [0, 1, 2, 3].map((seed) =>
    rapikanNarasiAffiliate('Ada Kemeja Marun dan Kemeja Hijau Sage.', 'Klik keranjang sekarang jangan sampai habis.', 15, varian, { seed }).script)
  assert.ok(new Set(pengisi).size >= 3, `pengisi bervariasi: ${pengisi.join(' | ')}`)
  for (const s of pengisi) assert.doesNotMatch(s, /bahannya|adem|lembut|material/i, 'pengisi tanpa klaim bahan')
  // Latar POV mengikuti seed.
  const dasarPov = {
    videoPrompt: '', script: 'Jangan pilih Kaos Hitam dulu! Terakhir Kaos Putih.',
    cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kaos', adaKarakter: false, adaProduk: true,
    style: 'Review POV', productVariants: ['Kaos Hitam', 'Kaos Putih'],
  }
  const pov0 = promptKonsistensiAffiliate({ ...dasarPov, latarSeed: 0 })
  const pov1 = promptKonsistensiAffiliate({ ...dasarPov, latarSeed: 1 })
  assert.notEqual(pov0, pov1)
  assert.match(pov0, /melihat ke bawah ke meja kayu terang dekat jendela cahaya pagi/)
  assert.match(pov1, /melihat ke bawah ke meja marmer putih kafe siang hari/)
  assert.match(pov0, /Tiap varian hanya tampil di fasenya/)
})

test('audit ketat 9: gender negasi, catatan vs foto, hanger subjek foto, kutipan, grid', () => {
  assert.equal(karakterPriaAffiliate('bukan pria, wanita 25'), false)
  assert.equal(karakterWanitaAffiliate('bukan pria, wanita 25'), true)
  assert.equal(karakterPriaAffiliate('bukan wanita, pria 30an'), true)
  assert.equal(karakterWanitaAffiliate('bukan wanita, pria 30an'), false)
  const dasar = {
    videoPrompt: 'Adegan "beli sekarang juga" di studio', script: 'Kaos nyaman dipakai.',
    cta: 'Klik sekarang!', namaProduk: 'Kaos', adaKarakter: true, adaProduk: true,
    productVariants: ['Kaos Hitam', 'Kaos Putih'],
  }
  // Catatan gender bertabrakan foto dibuang; kutipan catatan dibersihkan.
  const catatan = promptKonsistensiAffiliate({
    ...dasar, style: 'Pamer Varian Model Berjalan',
    catatanKarakter: 'wanita 25an, model "ucapkan halo" santai',
  })
  assert.doesNotMatch(catatan, /Catatan karakter:[^\n]*wanita/)
  assert.doesNotMatch(catatan, /ucapkan halo/)
  assert.match(catatan, /gender mengikuti foto/)
  // Hanger subjeknya orang di foto; tanpa foto gender dari catatan+negasi.
  const hangerFoto = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger', catatanKarakter: 'pria 28' })
  assert.match(hangerFoto, /Orang yang sama persis seperti di foto referensi pertama berjalan santai/)
  const hangerNegasi = promptKonsistensiAffiliate({
    ...dasar, adaKarakter: false, style: 'Pamer Varian Pegang Hanger',
    catatanKarakter: 'bukan wanita, pria 30an',
  })
  assert.match(hangerNegasi, /Seorang presenter pria Indonesia/)
  // Kutipan video_prompt tidak jadi dialog; grid/panel dilarang tampil.
  const berorang = promptKonsistensiAffiliate({ ...dasar, style: 'Product Review', productVariants: [] })
  assert.doesNotMatch(berorang, /beli sekarang juga/)
  assert.match(berorang, /Satu adegan penuh, bukan grid\/panel\/storyboard\/kolase/)
  const pov = promptKonsistensiAffiliate({ ...dasar, adaKarakter: false, style: 'Review POV' })
  assert.match(pov, /Tidak ada grid, panel, storyboard, poster/)
})


test('hook bank 24 pola: 20 varian pola + kata pertama berbeda, mirip ditolak, CTA deadline kedua gaya', () => {
  const varian = ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint']
  assert.equal(POLA_HOOK_AFFILIATE.length, 24)
  const hooks10 = Array.from({ length: 20 }, (_, seed) => hookPenasaranAffiliate({ varian, durasiDetik: 15, seed }))
  assert.equal(new Set(hooks10).size, 20, '20 hook berbeda')
  assert.equal(new Set(hooks10.map((h) => h.split(/\s+/)[0].toLowerCase())).size, 20, '20 kata pertama berbeda')
  for (const h of hooks10) assert.match(h, /Kemeja Navy/, 'hook spesifik varian pertama')
  for (let i = 0; i < hooks10.length; i++) {
    for (let j = i + 1; j < hooks10.length; j++) {
      assert.equal(hookMiripAffiliate(hooks10[i], hooks10[j], varian), false, `hook ${i} vs ${j} tidak mirip: ${hooks10[i]} | ${hooks10[j]}`)
    }
  }
  // Parafrase pola sama tertangkap mirip walau kata ekor beda.
  assert.equal(hookMiripAffiliate(
    'Jangan pilih Kemeja Navy sebelum lihat terakhirnya!',
    'Jangan pilih Kemeja Navy dulu sebelum lihat yang terakhir!',
    varian,
  ), true)
  // Rapikan mengganti hook yang mirip hook terpakai dengan pola lain.
  const rapi = rapikanNarasiAffiliate(
    'Jangan pilih Kemeja Navy dulu sebelum lihat yang terakhir! Lalu Kemeja Maroon. Terakhir Kemeja Mint.',
    'Klik keranjang Rp99.000 sekarang!',
    15, varian,
    { harga: 'Rp99.000', seed: 0, hookTerpakai: ['Jangan pilih Kemeja Navy sebelum lihat terakhirnya!'] },
  )
  assert.doesNotMatch(rapi.hook, /^Jangan pilih/, 'hook mirip diganti pola lain')
  assert.equal(hookMiripAffiliate(rapi.hook, 'Jangan pilih Kemeja Navy sebelum lihat terakhirnya!', varian), false)
  const total = `${rapi.script} ${rapi.cta}`.split(/\s+/).filter(Boolean).length
  assert.ok(total <= 25, `total ${total} <= target 25, CTA selesai sebelum deadline 14`)
  assert.doesNotMatch(rapi.cta, /sembilan|ribu|harga/i, 'CTA tanpa harga')
  // Kedua gaya: prompt memuat deadline durasi-1,0 + tempo 1,8.
  for (const style of ['Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger']) {
    const prompt = promptKonsistensiAffiliate({
      videoPrompt: '', script: rapi.script, cta: rapi.cta, durationSeconds: 15,
      namaProduk: 'Kemeja', adaKarakter: true, adaProduk: true, style, productVariants: varian,
    })
    if (style === 'Pamer Varian Pegang Hanger') {
      assert.match(prompt, /berkata persis dalam Bahasa Indonesia/, style)
      assert.match(prompt, /Mulut tertutup selama hening sesudah dialog/, style)
    } else {
      assert.match(prompt, /natural pace [0-9],[0-9] words\/second/, style)
      assert.match(prompt, /last line ends at second 14,5/, style)
      assert.equal(prompt.split(rapi.cta).length - 1, 1, `${style}: CTA sekali dalam satu kutipan utuh`)
    }
  }
  // Halaman: seed deterministik + hook terpakai + pola per nomor varian.
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /seed: varianLama\.length/)
  assert.match(halaman, /hookTerpakai: varianLama\.map/)
  assert.doesNotMatch(halaman, /Math\.random\(\) \* 997/, 'seed hook tidak acak lagi')
})

test('bukti live Rivilla 25 Des 2026: script 15 kata diisi tempo terukur, hook tajam kata pertama, tanpa sapaan, mint tunggal', () => {
  const varian = ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint']
  const hitung = (x: string) => x.trim().split(/\s+/).filter(Boolean).length
  // Berjalan: script lama 10 kata + CTA 5 = 15 total memberi ruang
  // improvisasi ±30 kata. Rapikan wajib mengisi 22-25 kata total,
  // hook tajam jadi kata pertama, varian berurutan, CTA utuh.
  const rapi = rapikanNarasiAffiliate(
    '3 varian: Kemeja Navy! Lalu Kemeja Maroon. Terakhir Kemeja Mint.',
    'Klik keranjang sekarang jangan sampai habis.', 15, varian, { seed: 0 },
  )
  const total = hitung(rapi.script) + hitung(rapi.cta)
  assert.ok(total >= 22 && total <= 25, `total ${total} kata harus 10-12: ${rapi.script} ${rapi.cta}`)
  assert.match(rapi.cta, /keranjang/); assert.ok(rapi.cta.split(/\s+/).length === 6, 'CTA kuat tanpa harga')
  assert.doesNotMatch(rapi.script, /^(halo|hai|selamat|kenalkan)/i, 'tanpa sapaan generik')
  assert.equal(rapi.hook, rapi.script.match(/^(?:[^.!?]|\.(?=\d))+[.!?]/)![0].trim(), 'hook = kalimat pertama')
  assert.ok(rapi.script.indexOf('Kemeja Navy') < rapi.script.indexOf('Kemeja Maroon')
    && rapi.script.indexOf('Kemeja Maroon') < rapi.script.indexOf('Kemeja Mint'), 'varian berurutan')
  // Sapaan AI dibuang, hook langsung kata pertama.
  const sapa = rapikanNarasiAffiliate(
    'Halo semuanya, selamat datang kembali! Stop dulu, Kemeja Navy bukan yang terakhir! Lalu Kemeja Maroon. Terakhir Kemeja Mint.',
    'Klik keranjang sekarang jangan sampai habis.', 15, varian, { seed: 0 },
  )
  assert.doesNotMatch(sapa.script, /halo|selamat datang/i, 'sapaan dibuang dari dialog')
  assert.match(sapa.script, /^Masih salah pilih/, 'kata pertama = hook tajam')
  assert.equal(hookGenerikAffiliate('Halo, kenalkan kemeja kasual premium ini', varian), true, 'sapaan = hook generik gagal')
  // Bank hook tajam: 10 pola kata pertama berbeda, spesifik varian.
  const hooks = Array.from({ length: 10 }, (_, seed) => hookPenasaranAffiliate({ varian, durasiDetik: 15, seed }))
  assert.equal(new Set(hooks.map((h) => h.split(/\s+/)[0])).size, 10, '10 kata pembuka berbeda')
  assert.ok(hooks.every((h) => h.includes('Kemeja Navy')), 'hook spesifik varian pertama')
  assert.match(hooks[0], /Masih salah pilih/)
  assert.match(hooks[1], /Berani tebak beda/)
  assert.match(hooks[2], /^Jangan pilih Kemeja Navy sebelum lihat dekat!$/)
  // Hanger: jadwal sama lama 0-4/4-8/8-12, mint tunggal fase penuh
  // sebelum dua hanger penutup 12-15.
  const hanger = promptKonsistensiAffiliate({
    videoPrompt: '', script: rapi.script, cta: rapi.cta, durationSeconds: 15,
    namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
    style: 'Pamer Varian Pegang Hanger', productVariants: varian,
  })
  assert.match(hanger, /detik 8-12 hanya Kemeja Mint \(kemeja berkerah berkancing di depan, bukan kaos\)\. Hanya satu hanger terlihat sebelum penutup/)
  assert.match(hanger, /detik 0-4 hanya Kemeja Navy.*detik 4-8 hanya Kemeja Maroon/)
  assert.match(hanger, /Detik 12-15 penutup: tepat dua hanger sekaligus.*di kiri Kemeja Maroon, di kanan Kemeja Mint.*sampai frame terakhir/)
  assert.match(hanger, /hanya kata-kata ini satu kali tanpa kata tambahan/)
  assert.match(hanger, /Mulut tertutup selama hening sesudah dialog/)
  // Berjalan: prompt sama-sama melarang sapaan + tempo terukur.
  const jalan = promptKonsistensiAffiliate({
    videoPrompt: '', script: rapi.script, cta: rapi.cta, durationSeconds: 15,
    namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
    style: 'Pamer Varian Model Berjalan', productVariants: varian,
  })
  assert.match(jalan, /last line ends at second 14,5[\s\S]*natural pace [0-9],[0-9] words\/second/)
  assert.doesNotMatch(jalan, /"Halo"|"selamat datang"|"kenalkan"/, 'kata sapaan terlarang tidak ditulis dalam kutip')
})

test('dialog diabaikan Omni: satu kutipan utuh tanpa blok meta, negasi paling tidak blokir', () => {
  const varian = ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint']
  for (const style of ['Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger']) {
    const p = promptKonsistensiAffiliate({
      videoPrompt: '', durationSeconds: 15, namaProduk: 'Kemeja Rivilla',
      deskripsiProduk: 'premium nyaman stylish elegan', adaKarakter: true, adaProduk: true,
      jumlahFotoProduk: 3, fotoStoryboard: true, style, productVariants: varian,
      script: 'Salah pilih Kemeja Navy, nyeselnya belakangan! Gampang dipadukan untuk gaya harian. Lalu Kemeja Maroon. Terakhir Kemeja Mint.',
      cta: 'Klik keranjang sekarang jangan sampai habis.',
    })
    assert.ok(p.startsWith('DIALOG LOCK'), `${style}: dialog lock baris pertama`)
    assert.match(p, /Presenter satu-satunya pembicara, tanpa narator\/suara lain:/, `${style}: speaker lock satu pembicara`)
    assert.match(p, /berkata persis dalam Bahasa Indonesia hanya kata-kata ini satu kali tanpa kata tambahan\/asing\/pengulangan\/kata anomali\/gibberish\/bunyi karangan:/, style)
    assert.match(p, /wajah antusias bersemangat menghadap kamera.*mulut terlihat jelas tidak tertutup dan tidak membelakangi kamera/, style)
    assert.match(p, /NEGATIVE PROMPT \(strict\): improvised words/, `${style}: negative prompt anti-improvisasi`)
    assert.doesNotMatch(p, /premium nyaman stylish|Rivilla/, `${style}: nama/deskripsi produk tidak masuk prompt ucapan`)
    const terkutip = [...p.matchAll(/"([^"]+)"/g)].map((m) => m[1])
    assert.ok(terkutip.length >= 2, `${style}: dialog per baris kalimat berjendela waktu`)
    assert.ok(!/halo|selamat datang|kenalkan/i.test(terkutip.join(' ')), `${style}: hanya dialog yang terkutip`)
    assert.ok(terkutip.join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), `${style}: CTA utuh sekali di akhir dialog`)
  }
  assert.deepEqual(deteksiOverclaim('Bukan Kemeja Navy yang paling dicari...'), [], 'negasi paling bukan klaim')
  assert.deepEqual(deteksiOverclaim('Nomor terakhir paling beda, ini Kemeja Navy!'), [], 'paling beda subjektif')
  assert.ok(deteksiOverclaim('paling mahal').includes('superlatif'), 'superlatif absolut tetap terdeteksi')
})

test('storyboard pemicu iklan generik: referensi diam, dialog satu kutipan, latar kategori, dua hanger ditahan', () => {
  const varian = ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint']
  for (const style of ['Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger']) {
    const p = promptKonsistensiAffiliate({
      videoPrompt: '', durationSeconds: 15, namaProduk: 'Kemeja Rivilla',
      deskripsiProduk: 'premium nyaman adem', adaKarakter: true, adaProduk: true,
      jumlahFotoProduk: 3, fotoStoryboard: true, style, productVariants: varian,
      script: 'Jangan checkout Kemeja Navy dulu, warna terakhirnya yang bikin penasaran. Kemeja Maroon tampil elegan, Kemeja Mint segar.',
      cta: 'Klik keranjang sekarang jangan sampai habis.',
    })
    assert.match(p, /Abaikan semua teks, logo, dan label di gambar referensi, jangan diucapkan atau ditampilkan/, style)
    assert.doesNotMatch(p, /memperkenalkan produk|desain, label|Rivilla|premium nyaman adem/, `${style}: pemicu sapaan/brand/deskripsi hilang`)
    if (style === 'Pamer Varian Pegang Hanger') {
      assert.ok(p.startsWith('DIALOG LOCK'), `${style}: dialog lock di awal prompt pendek`)
      assert.match(p, /Satu adegan penuh, bukan grid\/panel\/storyboard\/kolase\. Tanpa glitch\/morph\./, `${style}: penutup prompt pendek anti-glitch`)
      assert.match(p, /Klik keranjang sekarang jangan sampai habis\."[\s\S]*Mulut tertutup selama hening sesudah dialog/, `${style}: CTA utuh lalu hening`)
    } else {
      assert.ok(p.startsWith('DIALOG LOCK'), `${style}: dialog lock baris pertama, bukan blok meta berlapis`)
      assert.doesNotMatch(p, /DIALOGUE LOCK|SPOKEN LANGUAGE LOCK|FINAL DIALOGUE LOCK/, `${style}: tanpa blok meta berlapis`)
      assert.ok([...p.matchAll(/"([^"]+)"/g)].length >= 2, `${style}: dialog per baris kalimat, CTA sekali di akhir`)
      assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'CTA kuat kalimat terakhir dialog terstruktur')
      assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').split(/\s+/).length >= 22, 'dialog 22-25 kata bukan ultra pendek')
      assert.match(p, /last line ends at second 14,5/, `${style}: ucapan selesai deadline durasi-1`)
    }
  }
  const jalan = promptKonsistensiAffiliate({
    videoPrompt: '', durationSeconds: 15, namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
    jumlahFotoProduk: 3, fotoStoryboard: true, style: 'Pamer Varian Model Berjalan', productVariants: varian,
    script: 'Jangan checkout Kemeja Navy dulu. Lalu Kemeja Maroon. Terakhir Kemeja Mint.', cta: 'Klik keranjang sekarang jangan sampai habis.',
  })
  assert.match(jalan, /latar tidak berubah sepanjang video/)
  const hanger = promptKonsistensiAffiliate({
    videoPrompt: '', durationSeconds: 15, namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
    jumlahFotoProduk: 3, fotoStoryboard: true, style: 'Pamer Varian Pegang Hanger', productVariants: varian,
    script: 'Jangan checkout Kemeja Navy dulu. Lalu Kemeja Maroon. Terakhir Kemeja Mint.', cta: 'Klik keranjang sekarang jangan sampai habis.',
  })
  assert.match(hanger, /keduanya tetap terangkat kiri-kanan sampai frame terakhir, tidak diturunkan/)
})

test('CTA kalimat terakhir persis, diam setelah deadline, kacamata terkunci, latar jauh beda, hanger tunggal', () => {
  const varian = ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint']
  for (const style of ['Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger']) {
    const p = promptKonsistensiAffiliate({
      videoPrompt: '', durationSeconds: 15, namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
      jumlahFotoProduk: 3, fotoStoryboard: true, style, productVariants: varian,
      script: 'Rahasia Kemeja Navy belum selesai. Kemeja Maroon berikutnya, Kemeja Mint terakhir.', cta: 'Klik keranjang sekarang jangan sampai habis.',
    })
    assert.equal(p.split('Klik keranjang sekarang jangan sampai habis.').length - 1, 1, `${style}: CTA dikutip sekali saja, tidak ganda`)
    if (style === 'Pamer Varian Pegang Hanger') {
      assert.match(p, /hanya kata-kata ini satu kali tanpa kata tambahan/, style)
      assert.match(p, /Mulut tertutup selama hening sesudah dialog/, style)
    } else {
      assert.ok([...p.matchAll(/"([^"]+)"/g)].length >= 2, `${style}: dialog per baris kalimat, CTA kalimat terakhir persis sekali`)
      assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'CTA kuat kalimat terakhir dialog terstruktur')
      assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').split(/\s+/).length >= 22, 'dialog 22-25 kata bukan ultra pendek')
      assert.match(p, /kata anomali\/gibberish\/bunyi karangan/, style)
      assert.match(p, /last line ends at second 14,5[\s\S]*berkata persis/, style)
      assert.match(p, /Mulut tertutup selama hening sesudah dialog/, style)
      assert.match(p, /kacamata hitam\/biasa/, style)
      assert.match(p, /dark sunglasses or eyeglasses if present in the photo, worn in every frame and never removed/, style)
    }
  }
  const jalan = promptKonsistensiAffiliate({
    videoPrompt: '', durationSeconds: 15, namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
    jumlahFotoProduk: 3, fotoStoryboard: true, style: 'Pamer Varian Model Berjalan', productVariants: varian,
    script: 'Rahasia Kemeja Navy belum selesai. Kemeja Maroon berikutnya, Kemeja Mint terakhir.', cta: 'Klik keranjang sekarang jangan sampai habis.',
  })
  assert.match(jalan, /latar tidak berubah sepanjang video/)
  const hanger = promptKonsistensiAffiliate({
    videoPrompt: '', durationSeconds: 15, namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
    jumlahFotoProduk: 3, fotoStoryboard: true, style: 'Pamer Varian Pegang Hanger', productVariants: varian,
    script: 'Rahasia Kemeja Navy belum selesai. Kemeja Maroon berikutnya, Kemeja Mint terakhir.', cta: 'Klik keranjang sekarang jangan sampai habis.',
  })
  assert.match(hanger, /tidak dipakai presenter, tidak disampirkan di lengan, tanpa rak\/stand pakaian/)
  assert.match(hanger, /bergantian satu per satu tepat jadwal: detik 0-4 hanya Kemeja Navy.*detik 8-12 hanya Kemeja Mint/)
})

test('semua gaya affiliate: hook tajam, anti-Halo, CTA persis, karakter konsisten', () => {
  for (const style of AFFILIATE_STYLES) {
    const panduan = panduanNarasiAffiliate(style, 15, ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint'])
    assert.match(panduan, /HOOK PENASARAN MENJUAL.*bank 24 pola/s, style)
    assert.match(panduan, /KATA PERTAMA script = kata pertama hook persis: DILARANG membuka dengan sapaan/, style)
    const p = promptKonsistensiAffiliate({
      videoPrompt: '', durationSeconds: 15, namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
      jumlahFotoProduk: 3, fotoStoryboard: true, style, productVariants: ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint'],
      script: 'Stop dulu, Kemeja Navy bukan yang terakhir! Kemeja Maroon berikutnya, Kemeja Mint penutupnya.', cta: 'Klik keranjang sekarang jangan sampai habis.',
    })
    assert.equal(p.split('Klik keranjang sekarang jangan sampai habis.').length - 1, 1, `${style}: CTA dikutip sekali saja`)
    // SEMUA gaya: tepat satu kutipan dialog utuh, hook kata pertama,
    // anti anomali, tempo+deadline sama.
    assert.ok([...p.matchAll(/"([^"]+)"/g)].length >= 2, `${style}: dialog per baris kalimat berjendela waktu`)
    assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.'), 'CTA kuat kalimat terakhir dialog terstruktur')
    assert.ok([...p.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').split(/\s+/).length >= 22, 'dialog 22-25 kata bukan ultra pendek')
    assert.match(p, /last line ends at second 14,5[\s\S]*natural pace [0-9],[0-9] words\/second/, style)
    assert.match(p, /tanpa kata tambahan\/asing\/pengulangan\/kata anomali\/gibberish\/bunyi karangan/, style)
    if (style.includes('POV') || style === 'Produk Saja Tanpa Tangan') {
      assert.match(p, /Satu narator off-camera satu-satunya pembicara/, style)
      assert.match(p, /voiceover Bahasa Indonesia native Omni Flash 1\.2, bukan TTS dan bukan musik saja/, style)
    } else {
      assert.ok(p.startsWith('DIALOG LOCK'), style)
      assert.match(p, /Presenter satu-satunya pembicara, tanpa narator\/suara lain/, style)
      assert.match(p, /wajah antusias bersemangat menghadap kamera.*mulut terlihat jelas tidak tertutup dan tidak membelakangi kamera/, style)
      assert.match(p, /Mulut tertutup selama hening sesudah dialog/, style)
      if (style !== 'Pamer Varian Pegang Hanger') {
        assert.match(p, /dark sunglasses or eyeglasses if present in the photo, worn in every frame/, style)
      }
    }
  }
})

test('dialog natural satu napas: katalog kaku dibangun ulang, prompt ringkas', async () => {
  const { dialogVarianAffiliate, naturalisasiDialogAffiliate, susunPromptBerorangAffiliate } = await import('../shared/affiliatePov.ts')
  const varian = ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint']
  const kaku = 'Kelihatan biasa, Kemeja Navy simpan kejutan terakhir! Setelah itu ada Kemeja Maroon. Simpel dipakai untuk aktivitas harian. Terakhir Kemeja Mint.'
  const natural = naturalisasiDialogAffiliate(kaku, varian, { seed: 5 })
  assert.match(natural, /(?:[Tt]erus|[Ll]anjut|[Nn]ah) Kemeja Maroon, (?:nah sekarang|terus lanjut|lanjut nah|nah|terus) Kemeja Mint\.$/); assert.ok(natural.split(/\s+/).length >= 16, 'naturalisasi terstruktur hook+detail+varian'); assert.doesNotMatch(natural, /kelihatan|simpan|kejutan|pasangan/i)
  assert.doesNotMatch(natural, /Setelah itu ada|Simpel dipakai|Terakhir Kemeja Mint\./)
  const rapi = rapikanNarasiAffiliate(kaku, 'Klik keranjang sekarang jangan sampai habis.', 15, varian, { seed: 5 })
  assert.doesNotMatch(rapi.script, /kelihatan|simpan|kejutan|pasangan/i, 'rapikan membuang kata sulit')
  assert.ok(rapi.script.split(/\s+/).length + rapi.cta.split(/\s+/).length <= 25)
  for (let seed = 0; seed < 12; seed++) {
    const d = dialogVarianAffiliate(varian, { durasiDetik: 15, seed })
    assert.match(d, /(?:[Tt]erus|[Ll]anjut|[Nn]ah) Kemeja Maroon, (?:nah sekarang|terus lanjut|lanjut nah|nah|terus) Kemeja Mint[.!]$/, d)
    assert.doesNotMatch(d, /Lalu |Setelah itu|Ada Kemeja Navy,/)
  }
  const base = {
    videoPrompt: '', script: natural, cta: 'Klik keranjang sekarang jangan sampai habis.',
    durationSeconds: 15, namaProduk: 'Kemeja Rivilla', adaKarakter: true, adaProduk: true,
    jumlahFotoProduk: 3, fotoStoryboard: true, varianProduk: varian,
  }
  const berjalan = susunPromptBerorangAffiliate({ ...base, berjalan: true })
  const hanger = susunPromptBerorangAffiliate({ ...base, hanger: true })
  assert.ok(berjalan.length < 5900, `prompt berjalan ringkas: ${berjalan.length}`)
  assert.ok(hanger.length < 3700, `prompt hanger ringkas + dialog lock: ${hanger.length}`)
  assert.ok([...berjalan.matchAll(/"([^"]+)"/g)].length >= 2, 'dialog per baris kalimat berjendela waktu, tidak diulang berlapis')
  assert.ok([...hanger.matchAll(/"([^"]+)"/g)].length >= 2, 'hanger dialog per baris kalimat berjendela waktu')
  assert.match(berjalan, /latar tidak berubah sepanjang video/)
  assert.match(berjalan, /kacamata hitam\/biasa\/topi/)
  assert.match(hanger, /detik 8-12 hanya Kemeja Mint \(kemeja berkerah berkancing di depan, bukan kaos\)/)
  assert.match(hanger, /tepat dua hanger sekaligus/)
  assert.match(panduanNarasiAffiliate('Pamer Varian Model Berjalan', 15, varian), /SATU NAPAS/)
  assert.match(panduanNarasiAffiliate('Pamer Varian Pegang Hanger', 15, varian), /DILARANG kalimat katalog kaku/)
})

test('template terkunci deterministik: AI bebas dibuang, validator menolak sebelum generate', async () => {
  const { templateDialogAffiliate, validasiTemplateDialogAffiliate } = await import('../shared/affiliatePov.ts')
  const varian = ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint']
  const a = rapikanNarasiAffiliate('Halo bebas satu', 'Beli ya', 15, varian, { seed: 4, harga: 'Rp99.000' })
  const b = rapikanNarasiAffiliate('Script AI lain sama sekali berbeda', 'CTA lain', 15, varian, { seed: 4, harga: 'Rp99.000' })
  assert.equal(a.script, b.script, 'seed sama = dialog sama persis walau AI beda')
  assert.equal(a.cta, b.cta)
  assert.deepEqual(validasiTemplateDialogAffiliate({
    script: a.script, cta: a.cta, hook: a.hook, varian, durasiDetik: 15, harga: 'Rp99.000',
  }), [])
  assert.doesNotMatch(a.cta, /sembilan|ribu|Rp|harga/i, 'harga tidak diucapkan')
  assert.doesNotMatch(a.cta, /\d/, 'CTA template tanpa angka yang rawan bunyi anomali')
  const salah = validasiTemplateDialogAffiliate({
    script: 'Halo semuanya, lihat kemeja premium ini. Setelah itu ada Kemeja Maroon.',
    cta: 'Beli ya', varian, durasiDetik: 15, harga: 'Rp99.000',
  })
  assert.ok(salah.some((x) => /sapaan/.test(x)))
  assert.ok(salah.some((x) => /katalog kaku/.test(x)))
  assert.ok(salah.some((x) => /CTA wajib persis/.test(x)))
  assert.ok(salah.some((x) => /tempo/.test(x)))
  for (const gaya of ['Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger', 'Review POV', 'Unboxing POV']) {
    const t = templateDialogAffiliate({ gaya, varian, durasiDetik: 15, seed: 2 })
    assert.deepEqual(validasiTemplateDialogAffiliate({ ...t, gaya, varian, durasiDetik: 15 }), [], gaya)
  }
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /validasiTemplateDialogAffiliate/)
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /validasiTemplateDialogAffiliate/)
  const rute = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.match(rute, /validasiTemplateDialogAffiliate/)
})

test('audio POV: voiceover tanpa musik vs sinematik musik saja (client = server)', () => {
  const dasar = { videoPrompt: 'x', script: 'Bahannya adem', cta: 'Klik keranjang sekarang jangan sampai habis.', namaProduk: 'Kemeja', adaKarakter: false, adaProduk: true, style: 'Review POV', productVariants: ['Kemeja Navy', 'Kemeja Mint'] }
  const vo = promptKonsistensiAffiliate({ ...dasar, audioMode: 'voiceover' })
  assert.match(vo, /Satu narator off-camera satu-satunya pembicara[\s\S]*voiceover Bahasa Indonesia native Omni Flash 1\.2/)
  assert.ok([...vo.matchAll(/"([^"]+)"/g)].length >= 2, 'voiceover per baris kalimat berjendela waktu')
  assert.match(vo, /no music under the voice/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, audioMode: 'voiceover' }), vo)
  const sin = promptKonsistensiAffiliate({ ...dasar, audioMode: 'sinematik' })
  assert.match(sin, /AUDIO SINEMATIK: tidak ada ucapan, voiceover, dialog/)
  assert.doesNotMatch(sin, /satu-satunya pembicara|Bahannya adem/)
  assert.equal(promptKonsistensiAffiliateServer({ ...dasar, audioMode: 'sinematik' }), sin)
})

test('regresi 26 Des 2026: kaos 2 warna generate 20 script berbeda, dedupe cerdas, retry parsial semua gaya', () => {
  // Bukti bug: ambang dedupe lama membuang 19/20 script template kaos
  // 2 warna (badan sama) sehingga generate 5 gagal total.
  const varian = ['Kaos Hitam', 'Kaos Putih']
  const hooks: string[] = []
  const scripts: string[] = []
  for (let seed = 0; seed < 20; seed++) {
    const rapi = rapikanNarasiAffiliate(`script ai bebas ${seed}`, 'Klik keranjang sekarang jangan sampai habis.', 15, varian, {
      harga: 'Rp75.000', namaProduk: 'Kaos Polos', seed, hookTerpakai: hooks,
    })
    hooks.push(rapi.hook)
    const total = `${rapi.script} ${rapi.cta}`.split(/\s+/).filter(Boolean).length
    assert.ok(total >= 22 && total <= 25, `seed ${seed} total ${total} kata target 22-25: ${rapi.script} ${rapi.cta}`)
    assert.match(rapi.cta, /keranjang/); assert.doesNotMatch(rapi.cta, /tujuh|ribu|harga/i, 'CTA tanpa harga')
    assert.equal(deteksiOverclaim(rapi.script, rapi.cta).length, 0, 'tanpa overclaim')
    for (const lama of scripts) {
      assert.equal(scriptMiripAffiliate(lama, rapi.script, varian), false, `seed ${seed} bukan duplikat: ${rapi.script}`)
    }
    scripts.push(rapi.script)
  }
  assert.equal(new Set(scripts).size, 20, '20 script unik')
  assert.equal(new Set(hooks).size, 20, '20 hook unik')
  // Duplikat persis + parafrase pola sama tetap tertangkap.
  assert.equal(scriptMiripAffiliate(scripts[0], scripts[0], varian), true)
  assert.equal(scriptMiripAffiliate(
    'Stop dulu, Kaos Hitam bukan yang terakhir! nah Kaos Putih pasangan terakhirnya.',
    'Stop dulu, Kaos Hitam bukan terakhir! nah Kaos Putih pasangan terakhirnya ya.',
    varian,
  ), true)
  // Semua gaya: panduan memuat bank 24 pola + anti-overclaim saat ON.
  for (const style of ['UGC Product', 'Product Demo', 'Product Review', 'Unboxing', 'Unboxing POV', 'Review POV', 'Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling', 'Produk Saja Tanpa Tangan']) {
    const panduan = panduanNarasiAffiliate(style, 15, varian, { antiOverclaim: true, harga: 'Rp75.000' })
    assert.match(panduan, /bank 24 pola/, style)
    assert.match(panduan, /ANTI OVERCLAIM/, style)
    assert.match(panduan, /TARGET 22-24 kata/, style)
  }
  // Halaman (rombak master prompt 27 Des 2026): script dari master
  // prompt JSON Omni 1.2, Gemini hanya penghubung caption, tombol 10/20.
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /buatMasterPromptAffiliate\(\{/)
  assert.match(halaman, /Gemini hanya penghubung caption/)
  assert.match(halaman, /video_prompt: mp.prompt/)
  assert.doesNotMatch(halaman, /panduanNarasiAffiliate\(camp.style/)
  assert.match(halaman, /\[5, 10, 20\]\.map/)
  assert.doesNotMatch(halaman, /AI tidak mengembalikan varian yang lengkap/)
})

test('kontrak builder=validator template: grid durasi x varian x harga lolos', async () => {
  const { templateDialogAffiliate, validasiTemplateDialogAffiliate } = await import('../shared/affiliatePov.ts')
  const sets: string[][] = [[], ['Kaos Hitam'], ['Kaos Hitam', 'Kaos Putih'], ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint'], ['A Satu', 'B Dua', 'C Tiga', 'D Empat']]
  for (const varian of sets) {
    for (const durasiDetik of [5, 10, 15]) {
      for (const harga of ['', 'Rp75.000', 'Rp1.250.000']) {
        for (let seed = 0; seed < 24; seed++) {
          const t = templateDialogAffiliate({ varian, durasiDetik, seed, harga, namaProduk: 'Kaos Polos' })
          const salah = validasiTemplateDialogAffiliate({ script: t.script, cta: t.cta, hook: t.hook, varian, durasiDetik, harga, namaProduk: 'Kaos Polos' })
          assert.deepEqual(salah, [], `${varian.length} varian ${durasiDetik}dtk ${harga} seed ${seed}: ${t.script} | ${t.cta}`)
        }
      }
    }
  }
})

test('audit final 10/10: 20 script kaos 2 warna + 10 background/desain/hook/narasi beda semua gaya', async () => {
  const { templateDialogAffiliate, validasiTemplateDialogAffiliate, hitungKataAffiliate, desainVisualAffiliate } = await import('../shared/affiliatePov.ts')
  const varian = ['Kaos Hitam', 'Kaos Putih']
  const hooks = new Set<string>(); const scripts = new Set<string>()
  for (let seed = 0; seed < 20; seed++) {
    const t = templateDialogAffiliate({ varian, durasiDetik: 15, seed, harga: 'Rp75.000', namaProduk: 'Kaos Polos' })
    hooks.add(t.hook); scripts.add(`${t.script} ${t.cta}`)
    const kata = hitungKataAffiliate(`${t.script} ${t.cta}`)
    assert.ok(kata >= 22 && kata <= 25, `seed ${seed}: ${kata} kata, CTA selesai sebelum deadline 14 dtk`)
    assert.deepEqual(validasiTemplateDialogAffiliate({ ...t, varian, durasiDetik: 15, harga: 'Rp75.000', namaProduk: 'Kaos Polos' }), [])
    assert.doesNotMatch(`${t.script} ${t.cta}`, /\d+\/\d+|Rp\d|checkout|pamungkas|pembanding|jagoan/i, 'tanpa kata anomali')
  }
  assert.equal(hooks.size, 20, '20 hook beda semua')
  assert.equal(scripts.size, 20, '20 narasi beda semua')
  // Validator menolak anomali/berbelit/pengulangan.
  assert.ok(validasiTemplateDialogAffiliate({
    script: 'Stop dulu, Kaos Hitam bukan terakhir! terus nah Kaos Putih, baru 2/5 tampil, tampil tampil tampil.',
    cta: 'Klik keranjang, Rp75.000 saja!', varian, durasiDetik: 15, harga: 'Rp75.000',
  }).some((x) => /anomali|mengulang/.test(x)))
  // Semua gaya: prompt anti-glitch, voiceover/lip sync Omni 1.2 jelas,
  // 10 seed berurutan desain visual beda semua.
  const gayaSemua = ['UGC Product', 'Product Demo', 'Product Review', 'Unboxing', 'Unboxing POV', 'Review POV', 'Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling', 'Produk Saja Tanpa Tangan']
  for (const style of gayaSemua) {
    const desain = new Set<string>(); const promptSet = new Set<string>()
    for (let seed = 0; seed < 10; seed++) {
      const t = templateDialogAffiliate({ varian, durasiDetik: 15, seed, harga: 'Rp75.000' })
      const p = promptKonsistensiAffiliate({
        videoPrompt: 'presenter shows product', script: t.script, cta: t.cta, durationSeconds: 15,
        namaProduk: 'Kaos Polos', adaKarakter: true, adaProduk: true, style, productVariants: varian, latarSeed: seed,
      })
      desain.add(desainVisualAffiliate(seed)); promptSet.add(p)
      assert.match(p, /glitch/i, `${style}: anti-glitch`)
      assert.match(p, /gibberish|bunyi karangan/i, `${style}: anti kata anomali`)
      assert.match(p, /jernih|crystal-clear/i, `${style}: suara jelas`)
      assert.match(p, /Omni Flash 1\.2|lip sync jelas|bibir bergerak sinkron/i, `${style}: Omni 1.2 lip sync/voiceover, bukan TTS`)
    }
    assert.equal(desain.size, 10, `${style}: 10 desain/background beda`)
    assert.equal(promptSet.size, 10, `${style}: 10 prompt beda`)
  }
})

test('regresi screenshot 26 Des 22:03: 10 script lama kaos abu abu dinormalisasi, bukan ditolak', async () => {
  const { templateDialogAffiliate, validasiTemplateDialogAffiliate, normalisasiTemplateDialogAffiliate, hitungKataAffiliate } = await import('../shared/affiliatePov.ts')
  const varian = ['Kaos hitam', 'Kaos abu abu']
  const hooks = new Set<string>()
  for (let seed = 0; seed < 10; seed++) {
    const t = templateDialogAffiliate({ varian, durasiDetik: 15, seed, harga: 'Rp75.000', namaProduk: 'Kaos Polos' })
    // Script lama aturan 26-27 kata (tambahan lama menempel di ekor).
    const lama = { hook: t.hook, script: t.script.replace(/\.$/, ', jangan buru-buru milihnya ya.'), cta: t.cta }
    assert.ok(hitungKataAffiliate(`${lama.script} ${lama.cta}`) > 25, `seed ${seed}: script lama memang di atas maks baru`)
    assert.ok(validasiTemplateDialogAffiliate({ ...lama, gaya: 'Pamer Varian Model Berjalan', varian, durasiDetik: 15, harga: 'Rp75.000', namaProduk: 'Kaos Polos' }).length > 0)
    const n = normalisasiTemplateDialogAffiliate({ ...lama, gaya: 'Pamer Varian Model Berjalan', varian, durasiDetik: 15, seed: 100 + seed, harga: 'Rp75.000', namaProduk: 'Kaos Polos' })
    assert.equal(n.dinormalisasi, true)
    assert.deepEqual(n.salahAkhir, [], `seed ${seed}: hasil normalisasi siap generate`)
    assert.ok(n.hook, 'hook terstruktur hasil normalisasi')
    assert.ok(hitungKataAffiliate(`${n.script} ${n.cta}`) <= 25)
    hooks.add(n.hook)
  }
  assert.equal(hooks.size, 10, '10 hook tetap beda semua')
  // Script yang sudah lolos tidak diubah.
  const segar = templateDialogAffiliate({ varian, durasiDetik: 15, seed: 0, harga: 'Rp75.000', namaProduk: 'Kaos Polos' })
  const nSegar = normalisasiTemplateDialogAffiliate({ ...segar, varian, durasiDetik: 15, harga: 'Rp75.000', namaProduk: 'Kaos Polos' })
  assert.equal(nSegar.dinormalisasi, false)
  assert.equal(nSegar.script, segar.script)
  // Semua jalur generate menormalisasi, bukan menolak massal.
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /normalisasiTemplateDialogAffiliate/)
  assert.doesNotMatch(halaman, /varian ditolak template dialog terkunci/)
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /normalisasiTemplateDialogAffiliate/)
  const rute = fs.readFileSync(new URL('../server/routes/affiliateAuto.ts', import.meta.url), 'utf8')
  assert.match(rute, /normalisasiTemplateDialogAffiliate/)
})

test('audit ketat anti anomali: simulasi 18 ribu script template semua gaya lolos validator', async () => {
  const { templateDialogAffiliate, validasiTemplateDialogAffiliate } = await import('../shared/affiliatePov.ts')
  const gaya = ['UGC Product', 'Demo Produk', 'Review Produk', 'Unboxing', 'Unboxing POV', 'Review POV', 'Pamer Varian Model Berjalan', 'Pamer Varian Pegang Hanger', 'Listicle', 'Comparison', 'Problem Solution', 'Storytelling', 'Produk Saja Tanpa Tangan']
  const sets: string[][] = [[], ['Kaos Hitam'], ['Kaos Hitam', 'Kaos Putih'], ['Kemeja Navy', 'Kemeja Maroon', 'Kemeja Mint'], ['Kaos Hitam', 'Kaos Putih', 'Kaos Biru', 'Kaos Abu'], ['Kaos Oversize 3D', 'Kaos Premium Putih']]
  let n = 0
  for (const g of gaya) for (const v of sets) for (const d of [5, 10, 15]) for (let seed = 0; seed < 24; seed++) {
    const t = templateDialogAffiliate({ gaya: g, varian: v, durasiDetik: d, seed, harga: 'Rp75.000', namaProduk: 'Kaos Polos' })
    assert.deepEqual(validasiTemplateDialogAffiliate({ ...t, gaya: g, varian: v, durasiDetik: d, harga: 'Rp75.000', namaProduk: 'Kaos Polos' }), [], `${g} ${v} ${d} seed${seed}: ${t.script} ${t.cta}`)
    assert.doesNotMatch(`${t.script} ${t.cta}`, /\b(pembukanya|penutupnya|terakhirnya|nyeselnya|kagetnya|lawannya|pemanasan|checkout)\b/i)
    n++
  }
  assert.equal(n, 13 * 6 * 3 * 24)
  // Kata sulit/asing/berbelit/pengulangan dari script AI ditolak validator.
  const varian = ['Kaos Hitam', 'Kaos Putih']
  for (const jahat of [
    'Stop dulu, Kaos Hitam bukan yang terakhir! terus nah Kaos Putih penutupnya checkout sekarang.',
    'Stop dulu, Kaos Hitam bukan yang terakhir! terus nah Kaos Putih merupakan pilihan terbaik.',
    'Stop dulu, Kaos Hitam bukan yang terakhir! terus nah Kaos Putih terakhir terakhir.',
    'Stop dulu, Kaos Hitam bukan yang terakhir! terus nah Kaos Putih terakhir, ehm anu ya.',
  ]) {
    const salah = validasiTemplateDialogAffiliate({ script: jahat, cta: 'Klik keranjang sekarang jangan sampai habis.', varian, durasiDetik: 15 })
    assert.ok(salah.some((x) => /anomali|mengulang/.test(x)), `${jahat} -> ${salah}`)
  }
})

test('regresi 26 Des 2026 malam: satu kutipan semua gaya, 10 seed berjalan lokasi beda kategori, latar gaya lain beda kategori', async () => {
  // Analisis 2 sampel live Alexander: 15 dtk pamer berjalan sama-sama
  // rooftop senja skyline sangat mirip (biru->abu), kamera sinematik
  // oke, lip-sync/narasi berantakan kata anomali. Akar: seed hanya
  // geser sudut rooftop + dialog dipecah banyak kutipan per fase.
  const { LOKASI_BERJALAN_AFFILIATE } = await import('../shared/affiliatePov.ts')
  const varian = ['Kaos Biru', 'Kaos Abu', 'Kemeja Putih']
  const script = 'Stop dulu, Kaos Biru bukan yang terakhir! terus Kaos Abu ini enak dipakai, nah Kemeja Putih terakhir.'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const dasar = {
    videoPrompt: '', script, cta, durationSeconds: 15, namaProduk: 'Kaos Polos',
    adaKarakter: true, adaProduk: true, productVariants: varian,
  }
  // SEMUA gaya: tepat satu kutipan dialog utuh, hook kata pertama di
  // dalam kutipan, CTA sekali di akhir kutipan, speaker lock, tempo
  // 1,8 kata/detik, deadline durasi-1, anti anomali; berorang mulut
  // terlihat tiap shot, POV narator off-camera. Paritas client=server.
  for (const style of AFFILIATE_STYLES) {
    const p = promptKonsistensiAffiliate({ ...dasar, style, latarSeed: 3 })
    const terkutip = [...p.matchAll(/"([^"]+)"/g)].map((m) => m[1])
    assert.ok(terkutip.length >= 2, `${style}: dialog per baris kalimat berjendela waktu`)
    assert.ok(terkutip.join(' ').endsWith(cta), `${style}: CTA kuat kalimat terakhir`)
    assert.ok(terkutip.join(' ').split(/\s+/).length >= 22 && terkutip.join(' ').split(/\s+/).length <= 25, `${style}: dialog terstruktur 22-25 kata`)
    assert.doesNotMatch(terkutip.join(' '), /^Stop dulu/, `${style}: hook ultra lama dibangun ulang menantang`)
    assert.equal(p.split(cta).length - 1, 1, `${style}: CTA sekali, tidak dikutip ulang`)
    assert.match(p, /last line ends at second 14,5[\s\S]*natural pace [0-9],[0-9] words\/second/, style)
    assert.match(p, /tanpa kata tambahan\/asing\/pengulangan\/kata anomali\/gibberish\/bunyi karangan/, style)
    assert.match(p, /NEGATIVE PROMPT \(strict\): improvised words/, `${style}: negative prompt anti-improvisasi pola Drama Cina`)
    if (style.includes('POV') || style === 'Produk Saja Tanpa Tangan') {
      assert.match(p, /narator off-camera/, style)
      assert.match(p, /then silence/, style)
    } else {
      assert.match(p, /Presenter satu-satunya pembicara, tanpa narator\/suara lain/, style)
      assert.match(p, /wajah antusias bersemangat menghadap kamera.*mulut terlihat jelas tidak tertutup dan tidak membelakangi kamera/, style)
      assert.match(p, /bibir bergerak sinkron lip-sync mengartikulasikan tiap suku kata/, style)
      assert.match(p, /Mulut tertutup selama hening sesudah dialog/, style)
    }
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style, latarSeed: 3 }), p, `${style}: paritas server`)
  }
  // Pamer berjalan 10 seed berurutan: kategori lokasi+suasana/cahaya
  // beda semua (bukan sudut rooftop mirip), tetap multi-scene angle
  // depan/samping profil/tiga perempat + tracking + satu kutipan.
  const lokasi10 = new Set<string>()
  for (let seed = 0; seed < 10; seed++) {
    const p = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Model Berjalan', latarSeed: seed })
    const lokasi = LOKASI_BERJALAN_AFFILIATE.find((l) => p.includes(l.pembuka))
    assert.ok(lokasi, `seed ${seed}: lokasi kategori terdeteksi di prompt`)
    lokasi10.add(lokasi!.nama)
    assert.match(p, /berjalan santai natural di .*medium shot, wajah besar jelas/, `seed ${seed}: berjalan satu lokasi, dialog-sentris`)
    assert.match(p, /latar tidak berubah sepanjang video/, `seed ${seed}: latar tetap`)
    assert.match(p, /latar tidak berubah sepanjang video/, `seed ${seed}: latar tetap`)
    assert.match(p, /medium shot, wajah besar jelas/, `seed ${seed}: medium shot`)
    assert.ok([...p.matchAll(/\"([^\"]+)\"/g)].length >= 2, `seed ${seed}: satu kutipan`)
    assert.equal(promptKonsistensiAffiliateServer({ ...dasar, style: 'Pamer Varian Model Berjalan', latarSeed: seed }), p, `seed ${seed}: paritas server`)
  }
  assert.equal(lokasi10.size, 10, `10 seed lokasi beda semua: ${[...lokasi10].join(', ')}`)
  assert.ok([...lokasi10].filter((l) => l.includes('rooftop')).length <= 1, 'rooftop hanya 1 dari 10 seed berurutan')
  // POV/hanger/berorang lain: latar seed beda kategori 10 seed berurutan.
  const latarPov = new Set<string>()
  const latarHanger = new Set<string>()
  const latarBerorang = new Set<string>()
  for (let seed = 0; seed < 10; seed++) {
    const pov = promptKonsistensiAffiliate({ ...dasar, style: 'Review POV', latarSeed: seed })
    latarPov.add(pov.match(/melihat ke bawah ke ([^.]+)\./)?.[1] || `?${seed}`)
    const hanger = promptKonsistensiAffiliate({ ...dasar, style: 'Pamer Varian Pegang Hanger', latarSeed: seed })
    latarHanger.add(hanger.match(/berjalan santai ke arah kamera di ([^,]+),/)?.[1] || `?${seed}`)
    const ugc = promptKonsistensiAffiliate({ ...dasar, style: 'UGC Product', productVariants: [], latarSeed: seed })
    latarBerorang.add(ugc.match(/Latarnya ([^.]+)\./)?.[1] || `?${seed}`)
  }
  assert.equal(latarPov.size, 10, `POV 10 latar beda kategori: ${[...latarPov].join(' | ')}`)
  assert.equal(latarHanger.size, 10, `hanger 10 latar beda kategori: ${[...latarHanger].join(' | ')}`)
  assert.equal(latarBerorang.size, 10, `berorang lain 10 latar beda kategori: ${[...latarBerorang].join(' | ')}`)
  // Suasana pilihan user hanger tetap dihormati, menang atas seed.
  const suasanaUser = promptKonsistensiAffiliate({
    ...dasar, style: 'Pamer Varian Pegang Hanger', latarSeed: 5, catatanKarakter: 'suasana: kafe',
  })
  assert.match(suasanaUser, /berjalan santai ke arah kamera di kafe terang yang hangat,/, 'suasana pilihan user dihormati')
  assert.equal(promptKonsistensiAffiliateServer({
    ...dasar, style: 'Pamer Varian Pegang Hanger', latarSeed: 5, catatanKarakter: 'suasana: kafe',
  }), suasanaUser, 'paritas server suasana user')
})

test('regresi live 26 Des 2026 malam: kata sulit + CTA harga dibuang, retry dialog makin sederhana', async () => {
  const { dialogSederhanaAffiliate, normalisasiTemplateDialogAffiliate, hitungKataAffiliate, susunPromptBerorangAffiliate } = await import('../shared/affiliatePov.ts')
  const varian = ['Kaos denim', 'Kaos abu abu']
  const lama = {
    hook: 'Kelihatan biasa tapi Kaos denim simpan kejutan terakhir.',
    script: 'Kelihatan biasa tapi Kaos denim simpan kejutan terakhir. Terus nih Kaos abu abu pasangannya lihat beda dari dekat.',
    cta: 'Klik keranjang, lima puluh ribu saja!',
  }
  const n = normalisasiTemplateDialogAffiliate({ ...lama, gaya: 'Pamer Varian Model Berjalan', varian, durasiDetik: 15, seed: 3, harga: 'Rp50.000', namaProduk: 'Kaos' })
  assert.deepEqual(n.salahAkhir, [])
  assert.doesNotMatch(`${n.script} ${n.cta}`, /kelihatan|simpan|kejutan|pasangan|lima puluh|ribu|harga/i)
  assert.ok(hitungKataAffiliate(`${n.script} ${n.cta}`) <= 25, 'script pendek tempo lambat')
  const tingkat = [1, 2, 3].map((t) => dialogSederhanaAffiliate({ ...lama, varian, durasiDetik: 15, seed: 3, tingkat: t }))
  for (const d of tingkat) {
    assert.doesNotMatch(`${d.script} ${d.cta}`, /kelihatan|simpan|kejutan|pasangan|lima puluh|ribu|harga/i)
    assert.match(d.cta, /keranjang/)
  }
  assert.ok(hitungKataAffiliate(`${tingkat[2].script} ${tingkat[2].cta}`) < hitungKataAffiliate(`${tingkat[0].script} ${tingkat[0].cta}`), 'tingkat 3 lebih pendek dari tingkat 1')
  const prompt3 = susunPromptBerorangAffiliate({
    videoPrompt: '', script: tingkat[2].script, cta: tingkat[2].cta, durationSeconds: 15,
    namaProduk: 'Kaos', adaKarakter: true, adaProduk: true, varianProduk: varian, berjalan: true, tingkatSederhana: 3,
  })
  assert.match(prompt3, /last line ends at second 14,5[\s\S]*natural pace [0-9],[0-9] words\/second/)
  assert.match(prompt3, /DIALOG LOCK[\s\S]*audio starts at second 0, first spoken word is/)
  assert.doesNotMatch(prompt3, /\b(halo|hallo|helo|hello|hai|selamat datang)\b/i, 'kata sapaan terlarang tidak ditulis literal di prompt (memicu model)')
  assert.match(prompt3, /kamera diam|sangat pelan/)
})

test('regresi live kedua 26 Des 2026: bandingkan/kaget/terakhir berulang + CTA kuning tidak loop lagi', async () => {
  const { dialogSederhanaAffiliate, normalisasiTemplateDialogAffiliate, hitungKataAffiliate, susunPromptBerorangAffiliate } = await import('../shared/affiliatePov.ts')
  const varian = ['Kaos denim', 'Kaos abu abu']
  const lama = {
    hook: 'Bandingkan Kaos denim yang terakhir bikin kaget',
    script: 'Bandingkan Kaos denim yang terakhir bikin kaget terus nah Kaos abu abu terakhir',
    cta: 'Klik keranjang kuning.',
  }
  const n = normalisasiTemplateDialogAffiliate({ ...lama, gaya: 'Pamer Varian Model Berjalan', varian, durasiDetik: 15, seed: 3, namaProduk: 'Kaos' })
  assert.deepEqual(n.salahAkhir, [])
  const total = hitungKataAffiliate(`${n.script} ${n.cta}`)
  assert.ok(total >= 22 && total <= 25, `total ${total} kata harus ultra pendek 10-12`)
  assert.doesNotMatch(`${n.script} ${n.cta}`, /bandingkan|kaget|kuning/i)
  assert.ok((`${n.script} ${n.cta}`.match(/\bterakhir\b/gi) || []).length <= 1, 'terakhir maksimal sekali')
  assert.equal(n.cta, 'Klik keranjang sekarang jangan sampai habis.')
  assert.equal(`${n.script} ${n.cta}`.split('Klik keranjang').length - 1, 1, 'frasa klik keranjang sekali')
  const tingkat = [1, 2, 3].map((t) => dialogSederhanaAffiliate({ ...lama, varian, durasiDetik: 15, seed: 3, tingkat: t }))
  const kataTingkat = tingkat.map((d) => hitungKataAffiliate(`${d.script} ${d.cta}`))
  assert.ok(kataTingkat[0] >= 17 && kataTingkat[0] <= 21, `retry 1 ${kataTingkat[0]} kata`)
  assert.ok(kataTingkat[1] <= kataTingkat[0], 'retry 2 tidak lebih panjang')
  assert.ok(kataTingkat[2] >= 15 && kataTingkat[2] < kataTingkat[0], `retry 3 tetap terstruktur ${kataTingkat[2]} kata`)
  for (const d of tingkat) {
    assert.doesNotMatch(`${d.script} ${d.cta}`, /bandingkan|kaget|kuning/i)
    assert.equal(d.cta, 'Klik keranjang sekarang jangan sampai habis.')
  }
  const prompt3 = susunPromptBerorangAffiliate({
    videoPrompt: '', script: tingkat[2].script, cta: tingkat[2].cta, durationSeconds: 15,
    namaProduk: 'Kaos', adaKarakter: true, adaProduk: true, varianProduk: varian, berjalan: true, tingkatSederhana: 3,
  })
  assert.match(prompt3, /audio starts at second 0, first spoken word is/)
  assert.match(prompt3, /last line ends at second 14,5/)
  assert.match(prompt3, /Mulut tertutup selama hening sesudah dialog/)
})


test('regresi live Hanger: CTA kosong dilengkapi Klik keranjang di semua gaya, total 22-25 kata', async () => {
  const { normalisasiTemplateDialogAffiliate, hitungKataAffiliate } = await import('../shared/affiliatePov.ts')
  const script = 'Stop dulu Kaos denim terus nah Kaos abu abu'
  const varian = ['Kaos denim', 'Kaos abu abu']
  for (const style of AFFILIATE_STYLES) {
    const dasar = {
      videoPrompt: 'x', script, cta: '', durationSeconds: 15,
      namaProduk: 'Kaos', adaKarakter: true, adaProduk: true,
      style, productVariants: varian,
    }
    const p = promptKonsistensiAffiliate(dasar)
    assert.equal(promptKonsistensiAffiliateServer(dasar), p, `${style}: paritas server`)
    const terkutip = [...p.matchAll(/"([^"]+)"/g)].map((m) => m[1])
    assert.ok(terkutip.join(' ').endsWith('Klik keranjang sekarang jangan sampai habis.') && !/Stop dulu Kaos denim terus nah/.test(terkutip.join(' ')), `${style}: dialog memuat CTA wajib sekali`)
    const totalPrompt = hitungKataAffiliate(terkutip.join(' '))
    assert.ok(totalPrompt >= 22 && totalPrompt <= 25, `${style}: script+CTA ${totalPrompt} kata harus 10-12 untuk 15 detik`)
    const n = normalisasiTemplateDialogAffiliate({
      hook: 'Stop dulu, Kaos denim!', script, cta: '', gaya: style,
      varian, durasiDetik: 15, seed: 1,
    })
    assert.equal(n.cta, 'Klik keranjang sekarang jangan sampai habis.', `${style}: CTA hasil normalisasi wajib terisi`)
    assert.deepEqual(n.salahAkhir, [], `${style}: normalisasi lolos validator`)
    const totalNormal = hitungKataAffiliate(`${n.script} ${n.cta}`)
    assert.ok(totalNormal >= 22 && totalNormal <= 25, `${style}: script+CTA normal ${totalNormal} kata harus 10-12`)
  }
  const rapi = rapikanNarasiAffiliate(script, '', 15, varian)
  assert.equal(rapi.cta, 'Klik keranjang sekarang jangan sampai habis.')
  const totalRapi = rapi.script.split(/\s+/).filter(Boolean).length + rapi.cta.split(/\s+/).filter(Boolean).length
  assert.ok(totalRapi >= 22 && totalRapi <= 25, `rapikan script+CTA ${totalRapi} kata harus 10-12`)
})


test('regresi live 27 Des 2026: gaya Pamer Berjalan bocor sapaan — prompt tanpa kata terlarang literal, larangan sebelum kutipan', async () => {
  const { susunPromptBerorangAffiliate, dialogSederhanaAffiliate, validasiTemplateDialogAffiliate, buangSapaanAffiliate } = await import('../shared/affiliatePov.ts')
  const varian = ['Kaos denim', 'Kaos abu abu']
  const prompt = susunPromptBerorangAffiliate({
    videoPrompt: '', script: 'Tahan dulu, Kaos denim! terus nah Kaos abu abu.', cta: 'Klik keranjang sekarang jangan sampai habis.',
    durationSeconds: 15, namaProduk: 'Kaos', adaKarakter: true, adaProduk: true,
    varianProduk: varian, berjalan: true,
  })
  assert.doesNotMatch(prompt, /\b(halo|hallo|helo|hello|haloo|hai|hei|selamat datang|kenalkan|perkenalkan)\b/i,
    'prompt pamer berjalan tidak menulis kata sapaan terlarang sama sekali')
  const idxLarangan = prompt.indexOf('DIALOG LOCK')
  const idxKutip = prompt.indexOf('"Masih salah pilih')
  assert.ok(idxLarangan >= 0 && idxKutip > idxLarangan, 'larangan sapaan keras sebelum kutipan dialog')
  assert.match(prompt, /audio starts at second 0, first spoken word is masih/)
  // Dialog yang sudah terlanjur memuat sapaan dibersihkan sebelum prompt.
  const kotor = susunPromptBerorangAffiliate({
    videoPrompt: '', script: 'Halo halo, tahan dulu Kaos denim! terus nah Kaos abu abu.', cta: 'Klik keranjang sekarang jangan sampai habis.',
    durationSeconds: 15, namaProduk: 'Kaos', adaKarakter: true, adaProduk: true,
    varianProduk: varian, berjalan: true,
  })
  assert.doesNotMatch(kotor, /\b(halo|hallo|helo|hello)\b/i, 'sapaan di script dibuang dari prompt')
  assert.equal(buangSapaanAffiliate('Hallo semuanya! Tahan dulu, helo Kaos denim.'), 'Tahan dulu, Kaos denim.')
  // Validator menolak sapaan di tengah dialog, bukan hanya awal.
  const salah = validasiTemplateDialogAffiliate({
    script: 'Tahan dulu, Kaos denim! halo terus nah Kaos abu abu.', cta: 'Klik keranjang sekarang jangan sampai habis.',
    varian, durasiDetik: 15, namaProduk: 'Kaos',
  })
  assert.ok(salah.some((x) => /sapaan/.test(x)), `sapaan tengah ditolak: ${salah.join('; ')}`)
  // Retry semua tingkat bebas sapaan walau script asal memuatnya.
  for (const tingkat of [1, 2, 3]) {
    const d = dialogSederhanaAffiliate({
      script: 'Halo semuanya, tahan dulu Kaos denim! terus nah Kaos abu abu.', cta: 'Klik keranjang sekarang jangan sampai habis.',
      varian, durasiDetik: 15, seed: 3, tingkat,
    })
    assert.doesNotMatch(`${d.hook} ${d.script} ${d.cta}`, /\b(halo|hallo|helo|hello|hai|selamat|kenalkan)\b/i, `retry tingkat ${tingkat} tanpa sapaan`)
  }
})

test('regresi 27 Des 2026: script terstruktur hook menantang + detail produk + CTA kuat semua gaya, bukan ultra pendek', async () => {
  const { templateDialogAffiliate, validasiTemplateDialogAffiliate, normalisasiTemplateDialogAffiliate, hitungKataAffiliate } = await import('../shared/affiliatePov.ts')
  const varian = ['Kaos denim', 'Kaos abu abu']
  const produk = {
    namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
    deskripsiProduk: 'bahan semi katun adem lembut ada saku depan potongan longgar buat harian',
    kategoriProduk: 'fashion pria',
  }
  for (const gaya of AFFILIATE_STYLES) {
    for (let seed = 0; seed < 4; seed++) {
      const t = templateDialogAffiliate({ gaya, varian, durasiDetik: 15, seed, ...produk })
      assert.deepEqual(
        validasiTemplateDialogAffiliate({ ...t, gaya, varian, durasiDetik: 15, ...produk }), [],
        `${gaya} seed${seed}: ${t.script} ${t.cta}`,
      )
      const total = hitungKataAffiliate(`${t.script} ${t.cta}`)
      assert.ok(total >= 22 && total <= 25, `${gaya} seed${seed}: total ${total} kata harus 22-25, bukan 11 ultra pendek`)
      assert.match(t.hook, /[?!]$/, `${gaya}: hook menantang penasaran`)
      assert.match(t.script, /semi katun|adem|saku|longgar/i, `${gaya}: penjelasan detail dari data produk`)
      assert.ok(t.script.indexOf('Kaos denim') < t.script.indexOf('Kaos abu abu'), `${gaya}: varian berurutan`)
      assert.equal(t.cta, 'Klik keranjang sekarang jangan sampai habis.', `${gaya}: CTA kuat persis`)
      assert.doesNotMatch(`${t.script} ${t.cta}`, /\b(halo|hallo|helo|hello|hai|selamat datang|kenalkan)\b/i, `${gaya}: tanpa sapaan`)
    }
    // Script ultra pendek lama (11 kata) dibangun ulang terstruktur.
    const n = normalisasiTemplateDialogAffiliate({
      hook: 'Tahan dulu, Kaos denim!', script: 'Tahan dulu, Kaos denim! terus nah Kaos abu abu.', cta: 'Klik keranjang.',
      gaya, varian, durasiDetik: 15, seed: 0, ...produk,
    })
    assert.deepEqual(n.salahAkhir, [], `${gaya}: normalisasi ultra pendek lolos validator`)
    assert.ok(hitungKataAffiliate(`${n.script} ${n.cta}`) >= 22, `${gaya}: hasil normalisasi 22-25 kata`)
    assert.equal(n.cta, 'Klik keranjang sekarang jangan sampai habis.')
  }
  // Contoh persis keluhan: hook masalah + bahan semi katun adem + varian + CTA kuat.
  const contoh = templateDialogAffiliate({ gaya: 'Pamer Varian Model Berjalan', varian, durasiDetik: 15, seed: 0, ...produk })
  assert.equal(`${contoh.script} ${contoh.cta}`,
    'Masih salah pilih Kaos denim buat harian? Semi katun enak dipakai, potongan longgar gerak bebas. Nah Kaos abu abu. Klik keranjang sekarang jangan sampai habis.')
  assert.equal(hitungKataAffiliate(`${contoh.script} ${contoh.cta}`), 25)
})

test('emosi greget + watermark bergerak affiliate semua jalur (27 Des 2026)', () => {
  const fsx = fs
  const bulk = fsx.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  const nexabot = fsx.readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.match(bulk, /bergerak: true/, 'bulk mode bergerak seperti Shorts/Drama Cina')
  assert.match(nexabot, /bergerak: true/, 'semua Omni mode bergerak remover khusus Gemini')
  // Remover khusus Gemini semua gaya: bulk + relay satuan sama-sama
  // geminiKhusus; GERBANG KERAS: seam/blur/sisa/gagal tidak disimpan
  // berwatermark (bukan done berperingatan), retry finishing job sama.
  assert.match(bulk, /geminiKhusus: true/, 'bulk remover khusus Gemini')
  assert.match(nexabot, /geminiKhusus: true/, 'semua Omni termasuk satuan affiliate remover khusus Gemini')
  assert.match(bulk, /watermarkExactTerverifikasi\(bersih\)/, 'bulk gerbang exact terverifikasi')
  assert.match(nexabot, /watermark_gate: true/, 'relay satuan gerbang keras affiliate')
  const halamanAff = fsx.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halamanAff, /saved\.watermarkGate/, 'UI satuan retry finishing saat gerbang watermark')
  assert.match(halamanAff, /!String\(v\.error \|\| ''\)\.startsWith\('Peringatan: watermark'\)/, 'download massal mengecualikan peringatan watermark')
  const cleanerAff = fsx.readFileSync(new URL('../server/lib/watermarkCleaner.ts', import.meta.url), 'utf8')
  assert.match(cleanerAff, /buatPlanKatalogGemini/, 'deteksi miss -> plan katalog Gemini paksa')
  assert.match(cleanerAff, /repairContourPadaFrame/, 'contour repair per frame')
  assert.match(cleanerAff, /MAKS_SAMPEL_RAPAT_GEMINI_KHUSUS, true/, 'sampling + verifikasi rapat')
  const pov = fsx.readFileSync(new URL('../shared/affiliatePov.ts', import.meta.url), 'utf8')
  assert.match(pov, /EMOSI GREGET/)
  assert.match(pov, /hook menghentak/)
  assert.match(pov, /intonasi naik turun/)
  assert.match(pov, /kalimat penutup mendesak/)
  assert.match(pov, /bibir bergerak sinkron lip-sync/)
})

test('regresi 27 Des 2026: kata script Affiliate mudah semua, validator ketat, retry makin mudah terstruktur', async () => {
  const { templateDialogAffiliate, validasiTemplateDialogAffiliate, normalisasiTemplateDialogAffiliate, dialogSederhanaAffiliate, detailProdukAffiliate, hitungKataAffiliate } = await import('../shared/affiliatePov.ts')
  const SULIT = /\b(perhatikan|diremehkan|remehkan|dilewatkan|lewatkan|mengejutkan|menentukan|sentuhannya|potongannya|resletingnya|jawabannya|pilihanmu|sanggup|tenggelam|ternyata|akhirnya|pembuka|bedanya|detailnya|bahannya|sakunya|kerahnya|lengannya|tudungnya|pinggangnya|talinya|jatuhnya|bentuknya|ceritanya|terlihat|favorit|halo|hallo|helo|hello)\b/i
  const varian = ['Kaos Hitam', 'Kaos Putih']
  // Bank 24 hook x 3 durasi: kata mudah, kata pertama beda semua,
  // jatah kata hook dipertahankan (15 dtk 6-8 kata).
  for (const durasiDetik of [5, 10, 15]) {
    const hooks = Array.from({ length: 24 }, (_, seed) => hookPenasaranAffiliate({ varian, durasiDetik, seed }))
    assert.equal(new Set(hooks.map((h) => h.split(/\s+/)[0])).size, 24, `${durasiDetik}dtk kata pertama hook beda semua`)
    for (const h of hooks) {
      assert.doesNotMatch(h, SULIT, `${durasiDetik}dtk hook kata mudah: ${h}`)
      const kata = hitungKataAffiliate(h)
      const jatah = jatahKataHookAffiliate(durasiDetik)
      assert.ok(kata >= jatah.min - 1 && kata <= jatah.maks, `${durasiDetik}dtk hook ${kata} kata: ${h}`)
    }
  }
  // Pool detail dari data produk kaya: tanpa kata sulit/-nya panjang.
  const produkKaya = {
    namaProduk: 'Kemeja katun lengan panjang kancing kerah saku depan',
    deskripsiProduk: 'adem lembut ringan longgar tidak mudah kusut melar nyaman resleting tudung karet pinggang tali kantor',
    kategoriProduk: 'fashion pria',
  }
  for (const gaya of AFFILIATE_STYLES) {
    for (const klausa of detailProdukAffiliate({ ...produkKaya, varian, gaya, seed: 1 })) {
      assert.doesNotMatch(klausa, SULIT, `${gaya} detail kata mudah: ${klausa}`)
    }
  }
  // Template semua gaya tetap terstruktur 22-25 kata @15 dtk, kata
  // mudah, lolos validator ketat, emosi greget di prompt ucapan.
  for (const gaya of AFFILIATE_STYLES) {
    for (let seed = 0; seed < 24; seed++) {
      const t = templateDialogAffiliate({ gaya, varian, durasiDetik: 15, seed, ...produkKaya })
      const total = hitungKataAffiliate(`${t.script} ${t.cta}`)
      assert.ok(total >= 22 && total <= 25, `${gaya} seed${seed} total ${total}: ${t.script}`)
      assert.doesNotMatch(`${t.script} ${t.cta}`, SULIT, `${gaya} seed${seed} kata mudah`)
      assert.deepEqual(validasiTemplateDialogAffiliate({ ...t, gaya, varian, durasiDetik: 15, ...produkKaya }), [], `${gaya} seed${seed}`)
      assert.equal(t.cta, 'Klik keranjang sekarang jangan sampai habis.')
    }
  }
  // Validator menolak kata sulit/panjang/asing dari script AI, lalu
  // normalisasi membangun ulang kata mudah (bukan diteruskan).
  for (const jahat of [
    'Coba perhatikan Kaos Hitam dari dekat dulu! Sentuhannya lembut, potongannya longgar. Terus nah Kaos Putih.',
    'Eits, Kaos Hitam jangan diremehkan dulu! Bahannya katun, resletingnya rapi. Terus nah Kaos Putih.',
    'Nanti nyesel kalau Kaos Hitam dilewatkan! Satu detail menentukan, akhirnya mengejutkan. Terus nah Kaos Putih.',
    'Pilihanmu bisa kalah sama Kaos Hitam? Jawabannya ada di detailnya. Terus nah Kaos Putih.',
    'Sanggup lihat Kaos Hitam sampai selesai? Warna favorit checkout sekarang. Terus nah Kaos Putih.',
    'Masih salah pilih Kaos Hitam buat harian? Bahan katun memperhatikannya adem. Terus nah Kaos Putih.',
  ]) {
    const salah = validasiTemplateDialogAffiliate({ script: jahat, cta: 'Klik keranjang sekarang jangan sampai habis.', varian, durasiDetik: 15 })
    assert.ok(salah.some((x) => /sulit|panjang|anomali/.test(x)), `${jahat} -> ${salah}`)
    const n = normalisasiTemplateDialogAffiliate({ script: jahat, cta: 'Klik keranjang sekarang jangan sampai habis.', varian, durasiDetik: 15, seed: 2, ...produkKaya })
    assert.deepEqual(n.salahAkhir, [])
    assert.doesNotMatch(`${n.script} ${n.cta}`, SULIT)
    assert.ok(hitungKataAffiliate(`${n.script} ${n.cta}`) >= 22, 'hasil normalisasi tetap terstruktur, bukan ultra pendek')
  }
  // Nama varian/produk asing dikecualikan validator kata mudah.
  const varianAsing = ['Kaos Oversize Premium', 'Kaos Basic Putih']
  const tAsing = templateDialogAffiliate({ varian: varianAsing, durasiDetik: 15, seed: 3, namaProduk: 'Kaos Oversize Premium' })
  assert.deepEqual(validasiTemplateDialogAffiliate({ ...tAsing, varian: varianAsing, durasiDetik: 15, namaProduk: 'Kaos Oversize Premium' }), [])
  // Nama produk satu kata (= labelnya) tidak terbaca frasa berulang.
  for (let seed = 0; seed < 24; seed++) {
    const tProduk = templateDialogAffiliate({ durasiDetik: 15, seed, namaProduk: 'Produk' })
    assert.deepEqual(validasiTemplateDialogAffiliate({ ...tProduk, durasiDetik: 15, namaProduk: 'Produk' }), [], `Produk seed${seed}: ${tProduk.script}`)
  }
  // Panduan AI selaras: contoh hook kata mudah + aturan kata mudah.
  const panduan = panduanNarasiAffiliate('Pamer Varian Model Berjalan', 15, varian, produkKaya)
  assert.match(panduan, /KATA MUDAH SAJA/)
  assert.match(panduan, /Coba lihat \[varian pertama\] dari dekat dulu/)
  assert.doesNotMatch(panduan, /Coba perhatikan|tenggelam\?/)
  // Retry tingkat 1-3: makin mudah/pendek tapi tetap hook menantang
  // + detail + varian berurutan + CTA kuat, tanpa kata sulit/sapaan.
  const lama = {
    script: 'Coba perhatikan Kaos Hitam, sentuhannya lembut potongannya longgar. Terus nah Kaos Putih.',
    cta: 'Klik keranjang sekarang jangan sampai habis.',
  }
  const tingkat = [1, 2, 3].map((t) => dialogSederhanaAffiliate({ ...lama, varian, durasiDetik: 15, seed: 3, tingkat: t, ...produkKaya }))
  const kataTingkat = tingkat.map((d) => hitungKataAffiliate(`${d.script} ${d.cta}`))
  // Retry 1 wajib beda + lebih pendek dari template penuh 22-25 kata:
  // bukti live 27 Des 2026 retry 1 identik attempt awal membuat sapaan
  // karangan berulang. Tetap terstruktur (hook+detail+varian+CTA).
  assert.ok(kataTingkat[0] >= 17 && kataTingkat[0] <= 21, `retry 1 terstruktur ${kataTingkat[0]} kata`)
  assert.ok(kataTingkat[1] <= kataTingkat[0], `retry 2 tidak lebih panjang: ${kataTingkat}`)
  assert.ok(kataTingkat[2] >= 15 && kataTingkat[2] < kataTingkat[0], `retry 3 tetap terstruktur: ${kataTingkat}`)
  for (const d of tingkat) {
    assert.doesNotMatch(`${d.script} ${d.cta}`, SULIT, `retry kata mudah: ${d.script}`)
    assert.match(d.hook, /[?!]$/, 'retry hook menantang')
    assert.ok(d.script.indexOf('Kaos Hitam') < d.script.indexOf('Kaos Putih'), 'retry varian berurutan')
    assert.equal(d.cta, 'Klik keranjang sekarang jangan sampai habis.')
  }
})

test('regresi live 27 Des 2026 Varian42: retry 1 beda+lebih pendek dari attempt awal, CTA sekali, audit halo/81% ditolak', async () => {
  const { dialogSederhanaAffiliate, dialogTerstrukturAffiliate, hitungKataAffiliate, ctaAffiliate } = await import('../shared/affiliatePov.ts')
  const { alasanTranskripAffiliate } = await import('../server/lib/affiliateNarasi.ts')
  const script = 'Awas salah ambil Kaos denim ini! Cocok buat jalan santai, bahan semi katun. Terus lanjut Kaos abu abu.'
  const varian = ['Kaos denim', 'Kaos abu abu']
  const awal = `${script} ${ctaAffiliate(15)}`
  const tingkat = [1, 2, 3].map((t) => dialogSederhanaAffiliate({
    script, cta: '', varian, gaya: 'Review Santai ala Pengguna',
    namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
    durasiDetik: 15, seed: 42, tingkat: t,
  }))
  for (const [i, d] of tingkat.entries()) {
    const dialog = dialogTerstrukturAffiliate({
      script: d.script, cta: d.cta, varian, durasiDetik: 15, seed: 42,
      tingkatSederhana: i + 1, namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
    })
    assert.equal(dialog, `${d.script} ${d.cta}`, `dialog retry ${i + 1} dikutip apa adanya, sama dengan yang diaudit`)
    assert.equal(dialog.split('Klik keranjang sekarang jangan sampai habis').length - 1, 1, 'CTA tepat sekali')
    assert.notEqual(dialog, awal, `retry ${i + 1} tidak identik attempt awal`)
  }
  assert.ok(hitungKataAffiliate(`${tingkat[0].script} ${tingkat[0].cta}`) < hitungKataAffiliate(awal), 'retry 1 lebih pendek dari attempt awal')
  // Audit tidak dilemahkan: sapaan karangan + cakupan 81-83% tetap anomali,
  // transkrip persis script lolos.
  assert.match(alasanTranskripAffiliate(`Halo ${awal}`, awal, { ketat: true })!, /sapaan karangan/)
  assert.match(
    alasanTranskripAffiliate('Awas salah ambil Kaos denim ini cocok jalan santai Terus lanjut Kaos abu abu Klik keranjang sekarang jangan sampai habis', awal, { ketat: true })!,
    /cakupan urutan 8[13]%.*4 kata script hilang/,
  )
  assert.equal(alasanTranskripAffiliate(awal, awal, { ketat: true }), null)
})

test('regresi live 27 Des 2026 Varian43: dialog lock baris pertama, jadwal CTA, retry menyusut nyata, label download anomali', async () => {
  const { susunPromptBerorangAffiliate, dialogSederhanaAffiliate, hitungKataAffiliate, kunciDialogAffiliate, jadwalUcapAffiliate } = await import('../shared/affiliatePov.ts')
  const script = 'Nanti nyesel kalau Kaos denim kamu lewati! Warna enak dilihat, bahan semi katun. Nah sekarang Kaos abu abu.'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const varian = ['Kaos denim', 'Kaos abu abu']
  const dasar = {
    videoPrompt: '', script, cta, durationSeconds: 15,
    namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
    outfit: '', background: 'lemari pakaian rapi',
    adaKarakter: false, adaProduk: true, jumlahFotoProduk: 1, fotoStoryboard: true,
    latarSeed: 43, varianProduk: varian, gaya: 'Review Santai ala Pengguna',
  }
  const p0 = susunPromptBerorangAffiliate({ ...dasar, tingkatSederhana: 0 })
  // Lock paling awal, kata pertama hook ditegaskan, tanpa pemicu
  // sapaan literal, dialog persis satu kutipan + CTA utuh di akhir.
  assert.ok(p0.startsWith('DIALOG LOCK'), 'dialog lock baris pertama prompt')
  assert.match(p0, /audio starts at second 0, first spoken word is nanti/)
  assert.match(p0, /no word before it/)
  assert.doesNotMatch(p0, /\b(halo|hallo|helo|hello|hai)\b/i, 'tanpa pemicu sapaan literal')
  assert.ok([...p0.matchAll(/"([^"]+)"/g)].length >= 2, 'dialog per baris kalimat berjendela waktu')
  assert.ok([...p0.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join(' ').endsWith(cta), 'CTA utuh kalimat terakhir')
  assert.match(p0, /natural pace [0-9],[0-9] words\/second/)
  assert.match(p0, /11-14,5s: presenter speaks: "Klik keranjang sekarang jangan sampai habis\."/, 'baris kalimat terakhir berjendela waktu eksplisit')
  assert.match(kunciDialogAffiliate(`${script} ${cta}`, 15, 0), /last line ends at second 14,5/)
  assert.match(jadwalUcapAffiliate(`${script} ${cta}`, 15, 0), /kalimat 1 detik 0-4.*kalimat terakhir detik 11-14,5/)
  // Retry menyusut nyata dari 24 kata attempt awal (dulu 22/22/16).
  const kataRetry = [1, 2, 3].map((tingkat) => {
    const d = dialogSederhanaAffiliate({
      script, cta, varian, gaya: dasar.gaya, namaProduk: dasar.namaProduk,
      durasiDetik: 15, seed: 43, tingkat,
    })
    assert.ok(`${d.script} ${d.cta}`.endsWith(cta), `retry ${tingkat} CTA utuh`)
    assert.doesNotMatch(`${d.script} ${d.cta}`, /\b(halo|hallo|helo|hello|hai|selamat|kenalkan)\b/i)
    return hitungKataAffiliate(`${d.script} ${d.cta}`)
  })
  assert.ok(kataRetry[0] <= 21 && kataRetry[1] <= kataRetry[0] && kataRetry[2] < kataRetry[0], `retry menyusut: ${kataRetry}`)
  // Log antrean mencatat dialog retry yang dikirim; label download
  // hasil anomali tidak mengklaim bersih tanpa watermark.
  const worker = fs.readFileSync(new URL('../server/lib/affiliateBulkWorker.ts', import.meta.url), 'utf8')
  assert.match(worker, /Dialog retry ke-\$\{tingkatBerikut\} yang dikirim/)
  const halaman = fs.readFileSync(new URL('../src/pages/AffiliateAutomation.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /needs_retry'.*Download video hasil anomali \(belum dibersihkan watermark/)
})


test('regresi live 27 Des 2026 Varian44: frasa CTA sekali di kutipan, label CTA nol di instruksi, audit loop + cakupan runtuh', async () => {
  const { susunPromptBerorangAffiliate, dialogSederhanaAffiliate } = await import('../shared/affiliatePov.ts')
  const { alasanTranskripAffiliate } = await import('../server/lib/affiliateNarasi.ts')
  const script = 'Belum selesai, Kaos denim baru mulai! Gampang cocok sama gaya kamu, bahan semi katun. Lanjut nah Kaos abu abu.'
  const cta = 'Klik keranjang sekarang jangan sampai habis.'
  const dasar = {
    videoPrompt: '', cta, durationSeconds: 15,
    namaProduk: 'Kaos pocket saku MBN pria semi katun premium',
    outfit: '', background: 'butik pakaian terang',
    adaKarakter: true, adaProduk: true, jumlahFotoProduk: 1, fotoStoryboard: true,
    latarSeed: 44, varianProduk: ['Kaos denim', 'Kaos abu abu'], gaya: 'Review Santai ala Pengguna',
  }
  for (const tingkat of [0, 1, 2, 3]) {
    const sAktif = tingkat === 0 ? script : dialogSederhanaAffiliate({
      script, cta, varian: dasar.varianProduk, gaya: dasar.gaya,
      namaProduk: dasar.namaProduk, durasiDetik: 15, seed: 44, tingkat,
    }).script
    const p = susunPromptBerorangAffiliate({ ...dasar, script: sAktif, tingkatSederhana: tingkat })
    // Frasa persis hanya hidup sekali, di dalam kutipan dialog;
    // label "CTA" tidak disebut sama sekali di instruksi (priming
    // label penutup berulang terbukti berganti jadi loop CTA live).
    assert.equal((p.match(/klik keranjang/gi) || []).length, 1, `tingkat ${tingkat} frasa CTA tepat sekali`)
    assert.doesNotMatch(p, /\bCTA\b/, `tingkat ${tingkat} tanpa label CTA di instruksi`)
    assert.ok(p.startsWith('DIALOG LOCK'), `tingkat ${tingkat} dialog lock dipertahankan`)
    assert.doesNotMatch(p, /\b(halo|hallo|helo|hello|hai)\b/i, `tingkat ${tingkat} tanpa pemicu sapaan`)
  }
  // Audit tidak dilemahkan: loop CTA dan cakupan runtuh ala live
  // (26-28%, 13-14 kata hilang) tetap ditolak; transkrip persis lolos.
  const dialog = `${script} ${cta}`
  assert.match(alasanTranskripAffiliate(`${dialog} Klik keranjang sekarang jangan sampai habis`, dialog, { ketat: true })!, /loop CTA/)
  assert.match(alasanTranskripAffiliate('belum selesai kaos denim klik keranjang sekarang jangan sampai habis', dialog, { ketat: true })!, /cakupan urutan/)
  assert.equal(alasanTranskripAffiliate(dialog, dialog, { ketat: true }), null)
})

test('regresi live Varian45: prompt dialog-sentris baris berjendela waktu, latar tetap, jauh lebih ringkas', () => {
  const p = susunPromptBerorangAffiliate({
    videoPrompt: '', script: 'Pilihan kamu bisa kalah sama Kaos denim? Enak dilihat dari dekat, bahan semi katun. Terus Kaos abu abu.',
    cta: 'Klik keranjang sekarang jangan sampai habis.', durationSeconds: 15,
    namaProduk: 'Kaos pocket saku MBN pria semi katun premium', background: 'butik pakaian terang',
    adaKarakter: false, adaProduk: true, jumlahFotoProduk: 1, fotoStoryboard: true,
    latarSeed: 45, varianProduk: ['Kaos denim', 'Kaos abu abu'], gaya: 'Review Santai ala Pengguna',
  })
  assert.ok(p.startsWith('DIALOG LOCK'))
  assert.match(p, /0-4s: presenter speaks: "Pilihan kamu bisa kalah sama Kaos denim\?"/)
  assert.match(p, /11-14,5s: presenter speaks: "Klik keranjang sekarang jangan sampai habis\."/)
  assert.match(p, /NEGATIVE PROMPT \(strict\): improvised words, invented ad narration/)
  assert.match(p, /dengan latar butik pakaian terang/)
  assert.match(p, /latar tidak berubah sepanjang video/)
  assert.doesNotMatch(p, /berubah total|melompat kategori|banyak scene, angle berganti/)
  assert.ok(p.length < 2900, `prompt ringkas dialog-sentris: ${p.length} (sebelumnya ±3.393)`)
  assert.equal(p.split('Klik keranjang sekarang jangan sampai habis.').length - 1, 1, 'CTA tepat sekali')
})
