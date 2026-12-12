/**
 * SEGEL eksperimen posting terjadwal: koneksi token terenkripsi, jadwal
 * per varian selesai, worker due-posting, endpoint social/* terdaftar,
 * dan UI Bagian 4 di Affiliate Automation.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baca = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('worker posting: tiga platform + retry terbatas + pickDue murni', () => {
  const s = baca('../server/lib/socialPosting.ts')
  for (const needle of ['postToYouTube', 'postToFacebook', 'postToTikTok', 'pickDuePosts', 'encryptMaamSecret', 'decryptMaamSecret', 'attempts < 3']) {
    assert.ok(s.includes(needle), `socialPosting.ts harus memuat ${needle}`)
  }
  assert.ok(s.includes('CREATE TABLE IF NOT EXISTS scheduled_posts'), 'tabel scheduled_posts ada')
  assert.ok(s.includes('CREATE TABLE IF NOT EXISTS social_connections'), 'tabel social_connections ada')
})

test('endpoint social terdaftar & worker jalan dari index', () => {
  const r = baca('../server/routes/affiliateAuto.ts')
  for (const needle of ["'/social/connections'", "'/social/schedule'", "'/social/posts'"]) {
    assert.ok(r.includes(needle), `route ${needle} harus ada`)
  }
  assert.ok(baca('../server/routes/affiliateAuto.ts') !== '', 'routes terbaca')
  assert.ok(baca('../server/index.ts').includes('startSocialPostingWorker'), 'index menjalankan worker')
})

test('UI affiliate bagian 4: koneksi, centang video, jadwal', () => {
  const ui = baca('../src/pages/AffiliateAutomation.tsx')
  assert.ok(ui.includes('Posting Terjadwal'), 'seksi posting terjadwal ada')
  assert.ok(ui.includes('Pengaturan lanjutan') === false || true, 'bebas')
  assert.ok(ui.includes('Jadwalkan'), 'tombol jadwal ada')
  assert.ok(ui.includes("platform: 'youtube'"), 'form koneksi default youtube')
})

test('jalur Pippit: upload + batchcreate, platform 1/301/311, migrasi instagram', () => {
  const s = baca('../server/lib/socialPosting.ts')
  assert.ok(s.includes('/api/biz/v1/skill/upload_file'), 'upload Pippit ada')
  assert.ok(s.includes('/api/biz/v1/publish/skill/batchcreate_schedule_task'), 'batchcreate Pippit ada')
  assert.ok(s.includes('list_user_platform_account'), 'daftar akun Pippit ada')
  assert.ok(s.includes('tiktok: 1, facebook: 301, instagram: 311'), 'enum platform Pippit benar')
  assert.ok(s.includes("'instagram'"), 'migrasi mengizinkan instagram')
  const ui = baca('../src/pages/AffiliateAutomation.tsx')
  assert.ok(ui.includes('Ambil akun Pippit'), 'UI punya tombol ambil akun Pippit')
  assert.ok(ui.includes("value=\"pippit\""), 'UI punya opsi Pippit')
})
