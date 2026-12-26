import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-public-status-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
delete process.env.ELEVENLABS_MASTER_API_KEY

const db = (await import('../server/db.js')).default
const { buildPublicStatus, classifyRecentOutcome, CLONE_VOICE_PUBLIC_ENABLED } =
  await import('../server/lib/publicStatus.js')

after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB_PATH + suffix, { force: true }) } catch { /* file sementara */ }
  }
})

const byId = (status: ReturnType<typeof buildPublicStatus>, id: string) =>
  status.services.find((s) => s.id === id)!

test('classifyRecentOutcome: sukses normal, gagal beruntun gangguan, tanpa data terbatas', () => {
  assert.equal(classifyRecentOutcome({ success: 1, failed: 1, running: 0, lastSuccessAt: null }).status, 'normal')
  assert.equal(classifyRecentOutcome({ success: 0, failed: 3, running: 0, lastSuccessAt: null }).status, 'gangguan')
  assert.equal(classifyRecentOutcome({ success: 0, failed: 0, running: 1, lastSuccessAt: null }).status, 'normal')
  assert.equal(classifyRecentOutcome({ success: 0, failed: 0, running: 0, lastSuccessAt: null }).status, 'terbatas')
})

test('status publik awal jujur: web normal, clone/ElevenLabs gangguan, fitur tanpa data terbatas', () => {
  const status = buildPublicStatus(new Date('2026-12-26T01:40:00.000Z'))
  assert.deepEqual(
    status.services.map((s) => s.id),
    ['web', 'nexabot', 'elevenlabs', 'clone', 'shorts', 'affiliate', 'dracin'],
  )
  assert.equal(byId(status, 'web').status, 'normal')
  assert.equal(byId(status, 'elevenlabs').status, 'gangguan')
  assert.match(byId(status, 'elevenlabs').message, /Natural TTS tetap normal/)
  assert.equal(byId(status, 'clone').status, 'gangguan')
  assert.equal(byId(status, 'shorts').status, 'terbatas')
  assert.equal(status.overall, 'gangguan')
})

test('sukses terbaru membuat provider/fitur normal tanpa membocorkan data internal', () => {
  const userId = Number(db.prepare(
    "INSERT INTO users (email, password, name, role, approved, plan) VALUES ('status@test.local', 'x', 'Status', 'user', 1, 'pro')",
  ).run().lastInsertRowid)
  const now = Date.now()

  db.prepare(
    `INSERT INTO nexabot_session
       (id, label, encrypted_credentials, health_status, enabled, paused, last_success_at, created_at, updated_at)
     VALUES ('sesi-rahasia', 'internal', 'cookie-rahasia', 'VALID', 1, 0, ?, ?, ?)`,
  ).run(now, now, now)
  db.prepare(
    `INSERT INTO generation_logs (user_id, page, provider, model, prompt, status)
     VALUES (?, 'voice-over', 'nexabot', 'elevenlabs · voice-rahasia', 'prompt rahasia', 'completed')`,
  ).run(userId)
  db.prepare(
    "INSERT INTO shorts_job (user_id, status, stage, result_url) VALUES (?, 'done', 'Selesai', 'https://rahasia.example/video.mp4')",
  ).run(userId)

  const productId = Number(db.prepare(
    "INSERT INTO affiliate_auto_product (user_id, url, name) VALUES (?, 'https://example.com/produk', 'Produk')",
  ).run(userId).lastInsertRowid)
  const campaignId = Number(db.prepare(
    "INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, 'Campaign')",
  ).run(userId, productId).lastInsertRowid)
  db.prepare(
    "INSERT INTO affiliate_auto_variant (user_id, campaign_id, status, result_url) VALUES (?, ?, 'done', 'https://rahasia.example/affiliate.mp4')",
  ).run(userId, campaignId)
  db.prepare(
    `INSERT INTO animasi_batch (user_id, status, input_json, merged_url)
     VALUES (?, 'done', '{"mode":"dracin","prompt":"rahasia"}', 'https://rahasia.example/dracin.mp4')`,
  ).run(userId)

  const status = buildPublicStatus()
  for (const id of ['web', 'nexabot', 'elevenlabs', 'shorts', 'affiliate', 'dracin']) {
    assert.equal(byId(status, id).status, 'normal', id)
    assert.ok(byId(status, id).lastSuccessAt, `${id} punya waktu sukses terakhir`)
  }
  assert.equal(byId(status, 'clone').status, 'gangguan')

  const json = JSON.stringify(status)
  for (const secret of ['cookie-rahasia', 'voice-rahasia', 'prompt rahasia', 'rahasia.example', 'status@test.local']) {
    assert.ok(!json.includes(secret), `status publik tidak boleh memuat ${secret}`)
  }
})

test('maintenance dan kegagalan beruntun tampil gangguan, pesan maintenance disanitasi', () => {
  db.prepare(
    "UPDATE provider_maintenance SET is_maintenance = 1, message = ? WHERE provider = 'nexabot'",
  ).run('Maintenance https://internal.example hubungi admin@test.local token-123456789')
  const userId = (db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id
  for (let i = 0; i < 3; i++) {
    db.prepare(
      "INSERT INTO shorts_job (user_id, status, stage, error) VALUES (?, 'failed', 'Gagal', 'error internal rahasia')",
    ).run(userId)
  }

  const status = buildPublicStatus()
  assert.equal(byId(status, 'nexabot').status, 'gangguan')
  assert.equal(byId(status, 'shorts').status, 'gangguan')
  const json = JSON.stringify(status)
  assert.ok(!json.includes('internal.example'))
  assert.ok(!json.includes('admin@test.local'))
  assert.ok(!json.includes('token-123456789'))
  assert.ok(!json.includes('error internal rahasia'))
})

test('route publik, menu, footer, dan saklar clone terhubung', () => {
  const read = (file: string) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  assert.match(read('src/App.tsx'), /path="\/status" element=\{<PublicStatusPage \/>\}/)
  assert.match(read('server/index.ts'), /app\.use\('\/api\/public\/status', publicStatusRoutes\)/)
  assert.match(read('src/lib/navMenu.ts'), /label: 'Status Layanan'.*href: '\/status'/)
  assert.match(read('src/pages/LandingPage.tsx'), /to="\/status"[^>]*>Status Layanan/)
  assert.equal(CLONE_VOICE_PUBLIC_ENABLED, false)
  assert.match(read('src/lib/featureFlags.ts'), /export const CLONE_VOICE_ENABLED = false/)
})
