import test from 'node:test'
import assert from 'node:assert/strict'
import { NAV_GROUPS, NAV_ITEMS, BOTTOM_NAV, DASHBOARD_SHORTCUTS, itemsInGroup, searchNav } from '../src/lib/navMenu'

test('semua menu member lama tetap ada (39 item, tanpa duplikat rute)', () => {
  assert.equal(NAV_ITEMS.length, 39)
  assert.equal(new Set(NAV_ITEMS.map((i) => i.href)).size, NAV_ITEMS.length)
  for (const href of ['/dashboard','/hasil','/queue','/generate/image-to-video','/generate/image-studio','/saldo','/settings','/providers'])
    assert.ok(NAV_ITEMS.some((i) => i.href === href), href)
})

test('grup menurut tujuan member, default hanya Utama & Buat Video terbuka', () => {
  assert.deepEqual(NAV_GROUPS.map((g) => g.label),
    ['Utama','Buat Video','Buat Gambar & Edit','Suara & Musik','Saldo & Paket','Jualan & Alat Lain','Akun & Pengaturan Lanjutan'])
  assert.deepEqual(NAV_GROUPS.filter((g) => g.defaultOpen).map((g) => g.id), ['utama','video'])
  assert.equal(itemsInGroup('video').length, 11)
  assert.equal(NAV_GROUPS.reduce((n, g) => n + itemsInGroup(g.id).length, 0), NAV_ITEMS.length)
})

test('pencarian menu paham kata awam & sinonim', () => {
  assert.ok(searchNav('isi saldo').some((i) => i.href === '/saldo'))
  assert.ok(searchNav('beli paket').some((i) => i.href === '/saldo'))
  assert.ok(searchNav('gambar jadi video').some((i) => i.href === '/generate/image-to-video'))
  assert.ok(searchNav('suara').some((i) => i.href === '/generate/voice-over'))
  assert.ok(searchNav('image to video').some((i) => i.href === '/generate/image-to-video'))
  assert.equal(searchNav('xyzqq').length, 0)
  assert.equal(searchNav('').length, 0)
})

test('bottom nav & shortcut dashboard menunjuk rute menu yang ada', () => {
  assert.deepEqual(BOTTOM_NAV.map((i) => i.label), ['Beranda','Buat Video','Buat Gambar','Hasil Saya'])
  for (const i of [...BOTTOM_NAV, ...DASHBOARD_SHORTCUTS])
    assert.ok(NAV_ITEMS.some((n) => n.href === i.href), i.href)
})
