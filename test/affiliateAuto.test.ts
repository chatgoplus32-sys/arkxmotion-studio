import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import db from '../server/db.ts'
import { deteksiMarketplace, urlValid, countValid, characterImageValid, httpsUrlValid, resultUrlValid, varianScriptError, pulihkanVarianMacet, AFFILIATE_STYLES } from '../server/routes/affiliateAuto.ts'
import { urutanMediaAffiliate, promptKonsistensiAffiliate, varianAntrean, sanitasiNamaFile, validasiDaftarVarian, varianScriptTidakLengkap } from '../src/lib/affiliateAuto.ts'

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
    'UGC Product', 'Product Demo', 'Product Review', 'Unboxing',
    'Listicle', 'Comparison', 'Problem Solution', 'Storytelling',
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


test('varian generating macet dipulihkan ke failed setelah 30 menit', () => {
  const u = db.prepare("INSERT INTO users (email, password, name) VALUES ('macet@test.local', 'x', 'Macet')").run().lastInsertRowid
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
