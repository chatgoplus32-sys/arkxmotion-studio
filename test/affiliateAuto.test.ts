import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import db from '../server/db.ts'
import { deteksiMarketplace, urlValid, countValid, characterImageValid } from '../server/routes/affiliateAuto.ts'
import { urutanMediaAffiliate, promptKonsistensiAffiliate, varianAntrean } from '../src/lib/affiliateAuto.ts'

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
  const u1 = db.prepare("INSERT INTO users (email, password, name) VALUES ('a1@test.local', 'x', 'A1')").run().lastInsertRowid
  const u2 = db.prepare("INSERT INTO users (email, password, name) VALUES ('a2@test.local', 'x', 'A2')").run().lastInsertRowid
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
  assert.match(baca('src/components/layout/Sidebar.tsx'), /ARKX Affiliate Automation/)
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
})

test('prompt konsistensi menyesuaikan foto referensi', () => {
  const dasar = { videoPrompt: 'A man holds perfume', script: 'Wangi banget', namaProduk: 'Parfum X', deskripsiProduk: 'botol hitam 50ml' }
  const dua = promptKonsistensiAffiliate({ ...dasar, adaKarakter: true, adaProduk: true })
  assert.match(dua, /FIRST reference photo/)
  assert.match(dua, /SECOND reference photo/)
  assert.match(dua, /Parfum X/)
  assert.match(dua, /botol hitam 50ml/)
  const produkSaja = promptKonsistensiAffiliate({ ...dasar, adaKarakter: false, adaProduk: true })
  assert.match(produkSaja, /same product as in the reference photo/)
  assert.doesNotMatch(produkSaja, /FIRST reference/)
  const tanpa = promptKonsistensiAffiliate({ ...dasar, adaKarakter: false, adaProduk: false })
  assert.doesNotMatch(tanpa, /CONSISTENCY/)
})

test('antrean bulk hanya varian belum selesai', () => {
  const rows = [{ status: 'draft' }, { status: 'done' }, { status: 'failed' }, { status: 'generating' }, { status: 'queued' }]
  assert.deepEqual(varianAntrean(rows).map((r) => r.status), ['draft', 'failed', 'queued'])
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
