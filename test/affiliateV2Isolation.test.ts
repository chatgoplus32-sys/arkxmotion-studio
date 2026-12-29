// ─── Isolasi Affiliate Automation V2 (Fase 1 Paket 1, 28 Des 2026) ───────
// V2 dibangun di balik flag sendiri yang default mati, terpisah dari flag
// affiliate lama. Route /api/affiliate-v2 tertutup 503 sebelum auth/potong
// saldo, belum ada menu/UI V2, dan tools lain tetap ada. Meniru gaya
// affiliateAutomationDisabled.test.ts: membaca file sebagai teks, tidak
// butuh server berjalan.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

const GAYA_MVP = [
  'review_kamera',
  'pov_pakai',
  'storytelling',
  'unboxing',
  'demo_cara_pakai',
  'racun_live',
]

function blokFlagGaya(src: string): string {
  const awal = src.indexOf('export const AFFILIATE_V2_STYLE_FLAGS')
  assert.ok(awal >= 0, 'blok AFFILIATE_V2_STYLE_FLAGS ada')
  const akhir = src.indexOf('} as const', awal)
  assert.ok(akhir > awal, 'blok AFFILIATE_V2_STYLE_FLAGS tertutup')
  return src.slice(awal, akhir + '} as const'.length)
}

test('flag AFFILIATE_V2_ENABLED mati di frontend dan backend (tidak drift)', () => {
  assert.match(read('src/lib/featureFlags.ts'), /export const AFFILIATE_V2_ENABLED = false/)
  assert.match(read('server/lib/featureFlags.ts'), /export const AFFILIATE_V2_ENABLED = false/)
})

test('flag per gaya MVP mati semua dan identik di kedua sisi (anti-drift)', () => {
  const frontend = blokFlagGaya(read('src/lib/featureFlags.ts'))
  const backend = blokFlagGaya(read('server/lib/featureFlags.ts'))
  assert.equal(frontend, backend, 'blok flag per gaya tidak drift')
  for (const gaya of GAYA_MVP) {
    assert.ok(frontend.includes(`${gaya}: false`), `flag gaya ${gaya} mati`)
  }
})

test('daftar gaya MVP satu sumber di shared/affiliateV2Styles.ts', () => {
  const styles = read('shared/affiliateV2Styles.ts')
  for (const gaya of GAYA_MVP) {
    assert.ok(styles.includes(`'${gaya}'`), `gaya ${gaya} terdaftar`)
  }
  assert.ok(styles.includes('export type AffiliateV2Style'), 'tipe gaya diekspor')
})

test('API /api/affiliate-v2 tertutup 503 sebelum auth dan potong saldo', () => {
  const routes = read('server/routes/affiliateV2.ts')
  const guard = routes.indexOf("code: 'AFFILIATE_V2_DISABLED'")
  const auth = routes.indexOf("router.use(authenticateToken, requirePro('Affiliate Automation V2'))")
  assert.ok(guard > 0, 'gerbang disabled ada')
  assert.ok(routes.includes('res.status(503)'), 'menjawab 503')
  assert.ok(auth > 0, 'auth + Pro ada sesudah gerbang')
  assert.ok(guard < auth, 'gerbang berjalan sebelum auth/route mana pun')
})

test('route V2 terdaftar tepat satu kali di server/index.ts', () => {
  const index = read('server/index.ts')
  assert.equal(index.split("app.use('/api/affiliate-v2', affiliateV2Routes)").length - 1, 1)
  assert.equal(index.split("from './routes/affiliateV2.js'").length - 1, 1)
})

test('flag affiliate lama tetap mati dan jalur lama tidak berubah', () => {
  assert.match(read('src/lib/featureFlags.ts'), /export const AFFILIATE_AUTOMATION_ENABLED = false/)
  assert.match(read('server/lib/featureFlags.ts'), /export const AFFILIATE_AUTOMATION_ENABLED = false/)
  for (const file of [
    'src/pages/AffiliateAutomation.tsx',
    'server/routes/affiliateAuto.ts',
    'server/lib/affiliateBulkWorker.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} tetap ada`)
  }
})

test('menu dan tautan V2 hanya di balik flag mati (UI Paket 8)', () => {
  // Paket 8 mendaftarkan menu/command palette/rute V2, tetapi semuanya
  // digerbangi AFFILIATE_V2_ENABLED yang mati: selama mati tidak tampil.
  for (const file of ['src/lib/navMenu.ts', 'src/components/layout/CommandPalette.tsx']) {
    const src = read(file)
    const gerbang = src.indexOf('...(AFFILIATE_V2_ENABLED')
    const tautan = src.indexOf('/generate/affiliate-v2')
    assert.ok(gerbang > 0, `${file} menggerbangi V2 dengan flag`)
    assert.ok(tautan > gerbang, `${file} menautkan V2 hanya di dalam gerbang flag`)
    assert.equal(src.split('/generate/affiliate-v2').length - 1, 1, `${file} tepat satu tautan V2`)
  }
  const app = read('src/App.tsx')
  assert.ok(
    app.includes('path="/generate/affiliate-v2" element={AFFILIATE_V2_ENABLED ?'),
    'rute V2 digerbangi flag, mati berarti halaman dinonaktifkan',
  )
})

test('fitur lain tetap ada: Generate, Animasi, Drama Cina, Premium Beta, Hasil Saya', () => {
  const app = read('src/App.tsx')
  for (const route of ['/generate/image-to-video', '/generate/arkx-health', '/generate/dracin', '/hasil']) {
    assert.ok(app.includes(`path="${route}"`), `rute ${route} tetap ada`)
  }
  assert.ok(read('src/lib/navMenu.ts').includes("href: '/hasil'"), 'menu Hasil Saya tetap ada')
  assert.ok(fs.existsSync(path.join(root, 'shared/premiumBetaSpec.ts')), 'Premium Beta tetap ada')
})
