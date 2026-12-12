/**
 * SEGEL audit bar: topbar memakai target sentuh >=44px dengan label cari
 * yang terlihat di HP, dan semua bar progres (Motion, ImageToVideo,
 * GenerationIndicator) mempunyai semantik progressbar.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('topbar: tombol 44px dan label Cari terlihat di HP', () => {
  const h = baca('../src/components/layout/Header.tsx')
  assert.ok(h.includes('min-h-11 min-w-11'), 'tombol toggle sidebar minimal 44px')
  assert.ok(h.includes('h-11 items-center'), 'tombol pencarian setinggi 44px')
  assert.ok(h.includes('>Cari<span'), 'label "Cari" terlihat di HP (bukan ikon saja)')
  assert.ok(baca('../src/components/ui/ThemeToggle.tsx').includes('h-11 w-11'), 'ThemeToggle 44px')
  assert.ok(baca('../src/components/ui/NotificationPanel.tsx').includes('h-11 w-11'), 'NotificationPanel 44px')
  assert.ok(baca('../src/components/layout/GenerationIndicator.tsx').includes('min-h-[44px]'), 'GenerationIndicator 44px')
})

test('bar progres bersemantik di semua halaman generate', () => {
  assert.ok(baca('../src/pages/Motion.tsx').includes('role="progressbar"'), 'Motion punya progressbar')
  const itv = baca('../src/pages/ImageToVideo.tsx')
  assert.ok((itv.match(/role="progressbar"/g) || []).length >= 2, 'ImageToVideo punya >=2 progressbar (generate + kompres)')
  assert.ok(baca('../src/components/layout/GenerationIndicator.tsx').includes('role="progressbar"'), 'GenerationIndicator punya progressbar')
  assert.ok(baca('../src/components/layout/Sidebar.tsx').includes('min-h-[36px] w-11'), 'toggle mini sidebar lebih besar')
})
