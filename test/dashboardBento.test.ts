/**
 * SEGEL pass UI "minimal + kaca + bento":
 *  - bar bawah HP punya indikator aktif berbentuk pill (bukan hanya warna teks);
 *  - hero dashboard jadi dua kolom di desktop, satu kolom di HP;
 *  - toggle Detail Penggunaan terhubung ke panelnya (aria-controls + id);
 *  - kaca di HP memakai blur lebih ringan supaya scroll tidak berat.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('bottom nav HP: pill aktif, hairline gradient, safe-area', () => {
  const app = baca('../src/App.tsx')
  assert.ok(app.includes('Navigasi bawah'), 'nav bawah ada')
  assert.ok(app.includes('pb-[env(safe-area-inset-bottom)]'), 'safe-area dipertahankan')
  assert.ok(app.includes('bg-primary/15'), 'item aktif punya pill latar')
  assert.ok(app.includes('via-primary/50'), 'hairline gradient di atas bar')
  assert.ok(app.includes('aria-current={active ? \'page\' : undefined}'), 'item aktif tetap semantik')
})

test('dashboard: hero dua kolom di desktop, rail kanan tetap terakhir di HP', () => {
  const d = baca('../src/pages/Dashboard.tsx')
  assert.ok(d.includes('lg:grid-cols-[minmax(0,1fr)_340px]'), 'hero bento 2 kolom di lg')
  assert.ok(d.includes('max-lg:order-3'), 'urutan rail di HP tidak berubah')
  assert.ok(d.includes('max-lg:contents'), 'grid utama tetap flat di HP')
})

test('detail penggunaan: toggle terhubung ke panelnya', () => {
  const d = baca('../src/pages/Dashboard.tsx')
  assert.ok(d.includes('aria-controls="detail-penggunaan"'), 'toggle menunjuk panel')
  assert.ok(d.includes('id="detail-penggunaan"'), 'panel punya id')
  assert.ok(d.includes("detailOpen ? 'border-primary/40 bg-elevated' : 'border-border bg-surface'"), 'state buka terlihat jelas')
})

test('kaca di HP memakai blur lebih ringan', () => {
  const css = baca('../src/index.css')
  assert.match(
    css,
    /@media \(max-width: 639px\)[\s\S]*?\.glass-panel[\s\S]*?blur\(10px\)/,
    'media query HP menurunkan blur glass-panel',
  )
})
