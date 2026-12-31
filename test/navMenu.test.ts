import test from 'node:test'
import assert from 'node:assert/strict'
import { NAV_GROUPS, NAV_ITEMS, BOTTOM_NAV, DASHBOARD_SHORTCUTS, itemsInGroup, searchNav } from '../src/lib/navMenu'

test('semua menu member lama tetap ada (40 item dengan Product Showcase 360, selama Affiliate Automation + Animation Generator nonaktif, tanpa duplikat rute)', () => {
  assert.equal(NAV_ITEMS.length, 40)
  assert.ok(!NAV_ITEMS.some((i) => i.href === '/generate/animation-generator'), 'Animation Generator tersembunyi')
  assert.ok(!NAV_ITEMS.some((i) => i.href === '/generate/affiliate-automation'), 'Affiliate Automation tersembunyi')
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
  assert.deepEqual(BOTTOM_NAV.map((i) => i.label), ['Beranda','Buat Video','Edit Gambar','Hasil Saya'])
  for (const i of [...BOTTOM_NAV, ...DASHBOARD_SHORTCUTS])
    assert.ok(NAV_ITEMS.some((n) => n.href === i.href), i.href)
})

test('member Free hanya Image to Video + Edit Image, fitur lain Pro', async () => {
  const { NAV_ITEMS, FREE_FEATURE_HREFS } = await import('../src/lib/navMenu.ts')
  assert.deepEqual([...FREE_FEATURE_HREFS], ['/generate/image-to-video', '/generate/edit-image'])
  const akun = new Set(['/dashboard', '/hasil', '/queue', '/my-generation-activity', '/status', '/saldo', '/license', '/providers', '/tools/gemini-keys', '/settings'])
  for (const item of NAV_ITEMS) {
    if (akun.has(item.href) || FREE_FEATURE_HREFS.includes(item.href as any)) {
      assert.ok(!item.pro, `${item.href} harus terbuka untuk Free`)
    } else {
      assert.ok(item.pro, `${item.href} harus khusus Pro`)
    }
  }
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  for (const path of ['/generate/arkx-health', '/generate/dracin', '/generate/shorts', '/generate/motion', '/generate/image-studio', '/generate/auto-content']) {
    assert.ok(app.includes(`path="${path}" element={<ProRoute>`), `${path} wajib ProRoute`)
  }
  // Affiliate Automation nonaktif sementara: rute lama halaman paused,
  // cabang hidupnya tetap ProRoute (lihat affiliateAutomationDisabled.test).
  assert.ok(app.includes('AFFILIATE_AUTOMATION_ENABLED ? <ProRoute><AffiliateAutomationPage /></ProRoute> : <FeaturePausedPage'))
  // Animation Generator disembunyikan sementara: cabang hidup tetap ProRoute.
  assert.ok(app.includes('ANIMATION_GENERATOR_ENABLED ? <ProRoute><AnimationGeneratorPage /></ProRoute> : <FeaturePausedPage'))
  assert.ok(app.includes('path="/generate/image-to-video" element={<ImageToVideoPage />}'))
  assert.ok(app.includes('path="/generate/edit-image" element={<EditImagePage />}'))
  const shorts = readFileSync(new URL('../server/routes/shorts.ts', import.meta.url), 'utf8')
  assert.ok(shorts.includes("requirePro('Shorts Studio')"), 'API Shorts wajib gerbang Pro server')
})
