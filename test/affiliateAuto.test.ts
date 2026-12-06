import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import db from '../server/db.ts'
import { deteksiMarketplace, urlValid, countValid } from '../server/routes/affiliateAuto.ts'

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
