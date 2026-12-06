import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  AUTO_MOTION_FORMATS, AUTO_MOTION_STYLES, buatSceneAutoMotion,
  daftarFitur, formatAutoMotion, gayaAutoMotion, teksNarasiAutoMotion,
} from '../src/lib/autoMotionV2.ts'

const produk = {
  brand: 'ARKX', name: 'Parfum Aura', tagline: 'Wangi seharian',
  description: 'Parfum 50ml', features: '- Tahan lama\n• Aroma segar\n\n* Botol kaca',
  price: 'Rp99.000', cta: 'Klik keranjang kuning',
}
const naskah = { hook: 'Cari parfum awet?', body: 'Parfum Aura wanginya segar.', cta: 'Klik keranjang kuning sekarang.' }

test('gaya produk minimal 8 dengan palet berbeda', () => {
  assert.ok(AUTO_MOTION_STYLES.length >= 8)
  const label = AUTO_MOTION_STYLES.map((s) => s.label)
  for (const wajib of ['Clean Studio', 'Glass Premium', 'Keranjang Kuning', 'Royal Gold Luxury', 'Aura Parfum & Mist', 'Kuliner Menggoda', 'Neon Malam Viral']) {
    assert.ok(label.includes(wajib), wajib)
  }
  assert.equal(new Set(AUTO_MOTION_STYLES.map((s) => s.bg)).size, AUTO_MOTION_STYLES.length)
  assert.equal(gayaAutoMotion('tidak-ada').id, AUTO_MOTION_STYLES[0].id)
})

test('format 9:16 utama plus 1:1 dan 16:9', () => {
  assert.deepEqual(AUTO_MOTION_FORMATS.map((f) => f.id), ['9:16', '1:1', '16:9'])
  assert.equal(formatAutoMotion('9:16').width, 1080)
  assert.equal(formatAutoMotion('9:16').height, 1920)
  assert.equal(formatAutoMotion('ngawur').id, '9:16')
})

test('scene hook -> fitur -> harga menutup tepat durasi', () => {
  for (const durasi of [15, 20, 30]) {
    const scenes = buatSceneAutoMotion(produk, naskah, durasi)
    assert.deepEqual(scenes.map((s) => s.kind), ['hook', 'fitur', 'harga'])
    assert.equal(scenes[0].start, 0)
    assert.equal(scenes[2].end, durasi)
    assert.equal(scenes[0].end, scenes[1].start)
    assert.equal(scenes[1].end, scenes[2].start)
    assert.match(scenes[1].body, /Tahan lama/)
    assert.equal(scenes[2].title, 'Rp99.000')
  }
})

test('scene tanpa naskah/harga memakai fallback produk', () => {
  const scenes = buatSceneAutoMotion({ ...produk, price: '' }, { hook: '', body: '', cta: '' }, 15)
  assert.equal(scenes[0].title, 'Wangi seharian')
  assert.equal(scenes[2].title, 'Klik keranjang kuning')
  assert.deepEqual(daftarFitur(produk.features), ['Tahan lama', 'Aroma segar', 'Botol kaca'])
  assert.equal(teksNarasiAutoMotion(naskah), 'Cari parfum awet? Parfum Aura wanginya segar. Klik keranjang kuning sekarang.')
})

test('route V2 Pro-gated terpasang, menu lama tetap jalan', () => {
  const baca = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  assert.match(baca('src/App.tsx'), /\/generate\/auto-motion-v2/)
  assert.match(baca('src/App.tsx'), /ProRoute><AutoMotionV2Page/)
  assert.match(baca('src/components/layout/Sidebar.tsx'), /ARKX AUTO Motion V2/)
  assert.match(baca('src/components/layout/CommandPalette.tsx'), /auto-motion-v2/)
  assert.match(baca('src/lib/routeMeta.ts'), /auto-motion-v2/)
  assert.match(baca('src/lib/backgroundTasks.ts'), /'auto-motion-v2': '\/generate\/auto-motion-v2'/)
  // Menu lama tidak diganti/dihapus.
  assert.match(baca('src/App.tsx'), /\/generate\/auto-motion" element=\{<ProRoute><AutoMotionRedirectPage/)
  assert.match(baca('src/pages/AutoMotionV2.tsx'), /Buka versi lama/)
})
