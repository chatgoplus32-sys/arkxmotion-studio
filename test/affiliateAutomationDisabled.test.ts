// ─── Affiliate Automation dinonaktifkan sementara (28 Des 2026) ───────────
// Keputusan operator: fitur dikembangkan terpisah dulu. Flag mati di frontend
// DAN backend, menu/command palette/tautan menyembunyikannya, rute lama
// menampilkan halaman dinonaktifkan, API /api/affiliate-auto tertutup 503
// sebelum auth/potong saldo. Kode + data lama tidak dihapus.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

test('flag AFFILIATE_AUTOMATION_ENABLED mati di frontend dan backend (tidak drift)', () => {
  assert.match(read('src/lib/featureFlags.ts'), /export const AFFILIATE_AUTOMATION_ENABLED = false/)
  assert.match(read('server/lib/featureFlags.ts'), /export const AFFILIATE_AUTOMATION_ENABLED = false/)
})

test('menu, command palette, dan tautan antarhalaman menyembunyikan Affiliate Automation', () => {
  for (const file of [
    'src/lib/navMenu.ts',
    'src/components/layout/CommandPalette.tsx',
    'src/pages/RisetTiktok.tsx',
    'src/pages/GeminiKeys.tsx',
    'src/components/auth/ProRoute.tsx',
  ]) {
    const src = read(file)
    assert.ok(src.includes('AFFILIATE_AUTOMATION_ENABLED'), `${file} menggerbangi Affiliate Automation dengan flag`)
  }
  // Item menu hanya ada di dalam cabang flag hidup.
  const nav = read('src/lib/navMenu.ts')
  assert.ok(nav.indexOf('AFFILIATE_AUTOMATION_ENABLED') < nav.indexOf("href: '/generate/affiliate-automation'"))
})

test('rute lama menampilkan halaman dinonaktifkan, bukan halaman generate', () => {
  const app = read('src/App.tsx')
  assert.ok(
    app.includes('AFFILIATE_AUTOMATION_ENABLED ? <ProRoute><AffiliateAutomationPage /></ProRoute> : <FeaturePausedPage'),
    'rute digerbangi flag + ProRoute saat hidup',
  )
  assert.ok(app.includes('Affiliate Automation sedang dinonaktifkan sementara'))
  assert.ok(app.includes('tetap tersimpan aman'), 'pesan data lama aman tampil')
})

test('API /api/affiliate-auto tertutup 503 sebelum auth dan potong saldo', () => {
  const routes = read('server/routes/affiliateAuto.ts')
  const guard = routes.indexOf("code: 'AFFILIATE_AUTOMATION_DISABLED'")
  const auth = routes.indexOf("router.use(authenticateToken, requirePro('Affiliate Automation'))")
  assert.ok(guard > 0, 'gerbang disabled ada')
  assert.ok(routes.includes('res.status(503)'), 'menjawab 503')
  assert.ok(guard < auth, 'gerbang berjalan sebelum auth/route generate mana pun')
})

test('kode dan data Affiliate Automation tidak dihapus (reversibel)', () => {
  for (const file of [
    'src/pages/AffiliateAutomation.tsx',
    'src/lib/affiliateAuto.ts',
    'server/routes/affiliateAuto.ts',
    'server/lib/affiliateBulkWorker.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} tetap ada untuk dikembangkan lagi`)
  }
  // Worker bulk tetap jalan menuntaskan run lama yang sudah terpotong saldo.
  assert.ok(read('server/lib/backgroundWorkers.ts').includes('startAffiliateBulkWorker()'))
})

test('fitur lain tetap ada: Generate, Animasi, Drama Cina, Premium Beta, Hasil Saya', () => {
  const app = read('src/App.tsx')
  for (const route of ['/generate/image-to-video', '/generate/arkx-health', '/generate/dracin', '/hasil']) {
    assert.ok(app.includes(`path="${route}"`), `rute ${route} tetap ada`)
  }
  assert.ok(read('src/lib/navMenu.ts').includes("href: '/hasil'"), 'menu Hasil Saya tetap ada')
  assert.ok(fs.existsSync(path.join(root, 'shared/premiumBetaSpec.ts')), 'Premium Beta tetap ada')
})
