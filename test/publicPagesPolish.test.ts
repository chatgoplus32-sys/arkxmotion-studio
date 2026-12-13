/**
 * SEGEL pass UI halaman publik lanjutan:
 *  - halaman legal punya bar progres baca yang semantik dan header lengket ringan;
 *  - Portal memakai header floating glass dan link aktif ber-pill;
 *  - kartu katalog portal punya state hover yang jelas.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('bar progres baca: semantik progressbar, pasif saat scroll, bersih saat dilepas', () => {
  const s = baca('../src/components/ui/ReadingProgress.tsx')
  assert.ok(s.includes('role="progressbar"'), 'punya role progressbar')
  assert.ok(s.includes('aria-valuenow'), 'nilai progres diumumkan')
  assert.ok(s.includes("{ passive: true }"), 'listener scroll pasif')
  assert.ok(s.includes('removeEventListener'), 'listener dilepas saat unmount')
})

test('halaman legal: bar progres + header lengket dengan blur bertingkat', () => {
  for (const f of ['TermsPage', 'PrivacyPage']) {
    const s = baca(`../src/pages/${f}.tsx`)
    assert.ok(s.includes('<ReadingProgress />'), `${f} memakai bar progres`)
    assert.ok(s.includes('sticky top-0'), `${f} header lengket`)
    assert.ok(s.includes('backdrop-blur-md sm:backdrop-blur-xl'), `${f} blur ringan di HP`)
    assert.ok(s.includes('rounded-2xl border border-white/[0.06]'), `${f} section berkartu kaca`)
  }
})

test('portal: header floating glass lengket + link aktif ber-pill', () => {
  const s = baca('../src/pages/PortalLayout.tsx')
  assert.ok(s.includes('sticky top-3'), 'header portal lengket')
  assert.ok(s.includes('backdrop-blur-md'), 'header portal berkaca')
  assert.ok(s.includes('border-primary/40 bg-primary/10'), 'link aktif ber-pill')
  assert.ok(s.includes('memberToken'), 'tetap mengenali sesi member')
})

test('portal: kartu katalog hidup dan harga dipisah garis', () => {
  const s = baca('../src/pages/Portal.tsx')
  assert.ok(s.includes('hover:border-primary/40 hover:bg-elevated/40'), 'kartu model punya hover')
  assert.ok(s.includes('border-t border-border/60 pt-3'), 'baris harga dipisah garis')
  assert.ok(s.includes("border-primary/50 bg-primary/10 font-semibold text-primary"), 'chip kategori aktif jelas')
})
