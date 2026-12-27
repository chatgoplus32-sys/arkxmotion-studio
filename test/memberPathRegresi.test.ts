// Regresi jalur member 27 Des 2026: admin lancar, member kena.
// Setiap bug hari itu dikunci di sini supaya tidak kambuh diam-diam.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

test('deteksi Omni member: model job adalah mode t2v, bukan nama model', async () => {
  process.env.ARKXMOTION_DB_PATH = path.join(root, 'data', 'test-member-regresi.db')
  const { jobOmniBerWatermark } = await import('../server/lib/nexabotOrchestratorWorker.js')
  assert.equal(jobOmniBerWatermark({ model: 't2v', payload_json: JSON.stringify({ model: 'omni_flash' }) }), true)
  assert.equal(jobOmniBerWatermark({ model: 'i2v', payload_json: '{}' }), true)
  assert.equal(jobOmniBerWatermark({ model: 'veo_t2v', payload_json: '{}' }), false)
  assert.equal(jobOmniBerWatermark({ model: 'nano_banana', payload_json: '{}' }), false)
})

test('router session: 401/429/402 lepas reservasi, bukan refund tiket', () => {
  const s = baca('server/lib/nexabotMultiSessionRouter.ts')
  const blokContinue = s.slice(s.indexOf("err?.status === 401"), s.indexOf('[400, 404, 422]'))
  assert.match(blokContinue, /releaseChargeTicket/)
  assert.doesNotMatch(blokContinue, /refundChargeForJob/)
})

test('finalisasi member: hasil Omni wajib bersih, tidak simpan asli', () => {
  const s = baca('server/lib/nexabotOrchestratorWorker.ts')
  assert.match(s, /jobOmniBerWatermark\(row\)/)
  assert.match(s, /Pembersihan watermark belum berhasil/)
})

test('remover Gemini: deteksi frame penuh persis menu, plan dipilih skor template', () => {
  const s = baca('server/lib/watermarkCleaner.ts')
  // Crop setengah frame + plan pertama tanpa bukti terbukti merusak
  // Drama Cina 1080p (sparkle utuh / diamond hitam, klaim bersih palsu).
  assert.match(s, /framePenuh: true/)
  assert.match(s, /skorTemplatePlanWatermark/)
  assert.match(s, /bersihTerbukti/)
  assert.doesNotMatch(s.slice(s.indexOf('opts?.geminiKhusus'), s.indexOf('if (opts?.bergerak)')), /median|klasterPlanStatis\(sampelAwal\)/)
})

test('sesi login aktif terus: access 24 jam, refresh 90 hari, grace 24 jam', async () => {
  const auth = baca('server/routes/auth.ts')
  assert.match(auth, /ACCESS_EXPIRES = '24h'/)
  assert.match(auth, /REFRESH_EXPIRES = '90d'/)
  const { refreshGraceUntil, REFRESH_GRACE_MS } = await import('../server/lib/refreshToken.js')
  assert.equal(REFRESH_GRACE_MS, 24 * 60 * 60 * 1000)
  const now = Date.now()
  assert.ok(refreshGraceUntil({ jti: 'x', exp: (now / 1000) + 90 * 86400 }, now) >= now + 23 * 3600 * 1000)
})

test('proxy preview/download: timeout hanya header, rate limit longgar', () => {
  const s = baca('server/routes/publicVideoProxy.ts')
  assert.match(s, /RATE_LIMIT = 1200/)
  assert.doesNotMatch(s, /signal: AbortSignal\.timeout\(PROXY_TIMEOUT_MS\)/)
  assert.match(s, /upstream\.body\?\.cancel\(\)/)
})
