// ─── ARKX Animasi selaras tema biru gelap app induk ─────────────────────
// Regresi: halaman tampil putih janggal karena temanya disuntik <style>
// inline yang terblokir/drift CSP. Sekarang CSS bundled ter-scope
// .arkx-health memetakan utilitas terang markup ke token ARKX.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const baca = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('HealthAnimPage memakai CSS bundled, bukan <style> inline', () => {
  const page = baca('src/pages/HealthAnimPage.tsx')
  assert.match(page, /import '\.\/health-anim\.css';/)
  assert.ok(!page.includes('dangerouslySetInnerHTML'))
  assert.match(page, /className="arkx-health /)
  assert.match(page, /className="arkx-header /)
  assert.match(page, /className="arkx-tabs /)
})

test('health-anim.css memetakan permukaan terang ke token gelap ARKX', () => {
  const css = baca('src/pages/health-anim.css')
  for (const wajib of [
    '.arkx-health {',
    '.arkx-header {',
    '.arkx-health .bg-white { background-color: var(--color-card',
    '.arkx-health .bg-slate-50 {',
    '.arkx-health .text-slate-900,',
    '.arkx-health .border-slate-200,',
    '.arkx-health .bg-indigo-600 {',
    '.arkx-health .disabled\\:bg-slate-200:disabled {',
    '.arkx-health input,',
    'color-scheme: dark',
  ]) {
    assert.ok(css.includes(wajib), `CSS tema kehilangan: ${wajib}`)
  }
  // Tidak ada permukaan putih murni yang tertinggal di pemetaan.
  assert.ok(!/background-color:\s*(#fff|#ffffff|white)\b/i.test(css))
})
