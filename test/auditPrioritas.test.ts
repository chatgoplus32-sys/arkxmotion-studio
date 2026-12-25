// ─── Regresi audit prioritas (25 Des 2026) ─────────────────────────────────
// 1. Premium Credit consume lintas lot FIFO + saldo tidak negatif.
// 2. Affiliate /fail tolak refund tiket consumed + lookup walletUserIdFor.
// 3. requirePro di router affiliate-auto + licenseGuard affiliate/shorts.
// 4. Deduct idempoten batch_id (unique index parsial + usage lama).
// 5. Shorts hapus job queued refund (+ charge yatim try/catch, statis).
// 6. Gemini Tools dead link /generate/ugc (statis).
// 7. Double-submit guard sinkron Motion/I2V/Try-On/Upscaler (statis).
import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'
import type { AddressInfo } from 'node:net'

const JWT_SECRET = 'test-audit-prioritas'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
const { potongSaldoNexabotServer } = await import('../server/routes/nexabotWallet.js')
const { consumePremiumUnitsDetailed, premiumUnits, refundNexabotUsageId } = await import('../server/lib/nexabotPremium.js')
const { isGuardedGenerateRequest } = await import('../server/middleware/licenseGuard.js')
const affiliateRouter = (await import('../server/routes/affiliateAuto.js')).default
const shortsRouter = (await import('../server/routes/shorts.js')).default

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')

let urutan = 0
function seedUser(plan = 'pro'): number {
  urutan += 1
  return Number(db.prepare(
    "INSERT INTO users (email, password, name, role, approved, plan) VALUES (?, 'x', 'U', 'user', 1, ?)",
  ).run(`audit${urutan}@test.local`, plan).lastInsertRowid)
}
function aturSaldo(userId: number, jumlah: number): void {
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance')
    .run(userId, jumlah)
}
const saldo = (userId: number): number =>
  (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any)?.balance ?? 0
function seedLot(userId: number, units: number, jamLagi: number): number {
  return Number(db.prepare(
    "INSERT INTO nexabot_premium_lot (user_id, units_remaining, expires_at) VALUES (?, ?, datetime('now', ?))",
  ).run(userId, units, `+${jamLagi} hours`).lastInsertRowid)
}
const sisaLot = (lotId: number): number =>
  (db.prepare('SELECT units_remaining FROM nexabot_premium_lot WHERE id = ?').get(lotId) as any).units_remaining

const app = express()
app.use(express.json())
app.use('/api/affiliate-auto', affiliateRouter)
app.use('/api/shorts', shortsRouter)
let server: ReturnType<typeof app.listen>
let base = ''
before(async () => {
  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  bersihkanTempDb()
})
async function api(userId: number, method: string, url: string, body?: unknown) {
  const token = jwt.sign({ id: userId, email: `u${userId}@test.local`, role: 'user' }, JWT_SECRET)
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, data: (await res.json().catch(() => ({}))) as any }
}

// ── 1. Premium lintas lot ────────────────────────────────────────────────────

test('premium: consume lintas lot FIFO, refund kembali persis per lot', () => {
  const user = seedUser()
  aturSaldo(user, 0)
  const lotA = seedLot(user, 2, 1) // kedaluwarsa duluan
  const lotB = seedLot(user, 4, 40)
  // happywan_15s = 6 unit: lot pertama (2) saja tidak cukup, total cukup.
  const potong = potongSaldoNexabotServer(user, 'happywan_15s')
  assert.ok(potong.ok, JSON.stringify(potong))
  assert.equal(potong.hasil.premiumDeducted, 6)
  assert.equal(potong.hasil.deducted, 0)
  assert.equal(sisaLot(lotA), 0)
  assert.equal(sisaLot(lotB), 0)
  const usage = db.prepare('SELECT premium_lot_allocations FROM nexabot_usage WHERE id = ?').get(potong.hasil.usageId) as any
  assert.deepEqual(JSON.parse(usage.premium_lot_allocations), [
    { lotId: lotA, units: 2 },
    { lotId: lotB, units: 4 },
  ])
  const refund = refundNexabotUsageId(potong.hasil.usageId)
  assert.equal(refund.premiumUnitsRestored, 6)
  assert.equal(sisaLot(lotA), 2, 'unit kembali ke lot asal, bukan menumpuk di lot pertama')
  assert.equal(sisaLot(lotB), 4)
})

test('premium: total tidak cukup → tidak memotong sebagian; saldo Rupiah tidak negatif', () => {
  const user = seedUser()
  aturSaldo(user, 100) // tarif t2v/happywan_15s di atas saldo
  const lot = seedLot(user, 3, 10)
  assert.equal(consumePremiumUnitsDetailed(user, 6), null)
  assert.equal(sisaLot(lot), 3, 'consume gagal tidak boleh memotong sebagian')
  const potongPremium = potongSaldoNexabotServer(user, 'happywan_15s')
  assert.equal(potongPremium.ok, false, 'premium kurang + Rupiah kurang harus ditolak')
  assert.equal(saldo(user), 100, 'saldo tidak boleh negatif/berkurang')
  assert.equal(premiumUnits(user), 3)
  const potongBiasa = potongSaldoNexabotServer(user, 't2v')
  assert.equal(potongBiasa.ok, false)
  assert.equal(saldo(user), 100)
})

// ── 4. Deduct idempoten batch_id ─────────────────────────────────────────────

test('deduct idempoten: batch_id sama mengembalikan usage lama, potong sekali', () => {
  const user = seedUser()
  aturSaldo(user, 1000)
  const pertama = potongSaldoNexabotServer(user, 't2v', 'batch-audit-1')
  const kedua = potongSaldoNexabotServer(user, 't2v', 'batch-audit-1')
  assert.ok(pertama.ok)
  assert.ok(kedua.ok)
  assert.equal(kedua.hasil.usageId, pertama.hasil.usageId)
  assert.equal(kedua.hasil.idempoten, true)
  assert.equal(saldo(user), 850, 'hanya satu potongan Rp150')
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM nexabot_usage WHERE user_id = ? AND batch_id = 'batch-audit-1'").get(user) as any).n,
    1,
  )
  // Unique index parsial benar-benar ada di skema.
  const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_nexabot_usage_batch_idempoten'").get() as any
  assert.ok(idx?.sql?.includes('UNIQUE') && idx.sql.includes('WHERE'), idx?.sql)
  // Sesudah refund, batch yang sama boleh memotong lagi (usage baru).
  refundNexabotUsageId(pertama.hasil.usageId)
  assert.equal(saldo(user), 1000)
  const ketiga = potongSaldoNexabotServer(user, 't2v', 'batch-audit-1')
  assert.ok(ketiga.ok)
  assert.notEqual(ketiga.hasil.usageId, pertama.hasil.usageId)
  assert.equal(saldo(user), 850)
  // Label kategori lama worker bukan kunci idempotensi.
  aturSaldo(user, 2000)
  const s1 = potongSaldoNexabotServer(user, 'yt_short', 'shorts')
  const s2 = potongSaldoNexabotServer(user, 'yt_short', 'shorts')
  assert.ok(s1.ok)
  assert.ok(s2.ok)
  assert.notEqual(s1.hasil.usageId, s2.hasil.usageId)
})

// ── 2+3. Affiliate /fail + requirePro ────────────────────────────────────────

function seedVarianGenerating(userId: number): number {
  const productId = Number(db.prepare(
    "INSERT INTO affiliate_auto_product (user_id, url, marketplace, name) VALUES (?, 'https://shopee.co.id/x', 'shopee', 'Produk')",
  ).run(userId).lastInsertRowid)
  const campaignId = Number(db.prepare(
    "INSERT INTO affiliate_auto_campaign (user_id, product_id, name) VALUES (?, ?, 'Camp')",
  ).run(userId, productId).lastInsertRowid)
  return Number(db.prepare(
    "INSERT INTO affiliate_auto_variant (user_id, campaign_id, script, status) VALUES (?, ?, 'skrip', 'generating')",
  ).run(userId, campaignId).lastInsertRowid)
}
function seedUsage(userId: number, cost = 150): number {
  return Number(db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status) VALUES (?, 't2v', ?, '', 'used')",
  ).run(userId, cost).lastInsertRowid)
}

test('affiliate /fail: tiket consumed → refund ditolak, varian tetap failed', async () => {
  const user = seedUser()
  aturSaldo(user, 850)
  const variantId = seedVarianGenerating(user)
  const usageId = seedUsage(user)
  db.prepare(
    "INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, job_id, created_at, updated_at) VALUES (?, ?, 'test', 'consumed', 'job-1', ?, ?)",
  ).run(usageId, user, Date.now(), Date.now())
  const hasil = await api(user, 'POST', `/api/affiliate-auto/variants/${variantId}/fail`, { usage_id: usageId, error: 'poll timeout' })
  assert.equal(hasil.status, 200, JSON.stringify(hasil.data))
  assert.equal(hasil.data.refunded, 0)
  assert.equal(hasil.data.refund_ditolak, true)
  assert.equal(hasil.data.variant.status, 'failed')
  assert.equal(saldo(user), 850, 'saldo tidak kembali sesudah job terbentuk')
  assert.equal((db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(usageId) as any).status, 'used')
})

test('affiliate /fail: lookup + refund memakai walletUserIdFor (akun add-on)', async () => {
  const owner = seedUser()
  const addon = seedUser()
  aturSaldo(owner, 850)
  aturSaldo(addon, 0)
  db.prepare("INSERT INTO account_addon_links (addon_user_id, owner_user_id, saldo_source) VALUES (?, ?, 'parent')")
    .run(addon, owner)
  const variantId = seedVarianGenerating(addon)
  const usageId = seedUsage(owner) // usage dicatat atas wallet owner
  const hasil = await api(addon, 'POST', `/api/affiliate-auto/variants/${variantId}/fail`, { usage_id: usageId, error: 'gagal submit' })
  assert.equal(hasil.status, 200, JSON.stringify(hasil.data))
  assert.equal(hasil.data.refunded, 150)
  assert.equal(saldo(owner), 1000, 'refund kembali ke wallet owner')
  assert.equal(saldo(addon), 0)
})

test('affiliate-auto: member Free ditolak requirePro, Pro lolos', async () => {
  const free = seedUser('free')
  const pro = seedUser('pro')
  const ditolak = await api(free, 'GET', '/api/affiliate-auto/summary')
  assert.equal(ditolak.status, 403, JSON.stringify(ditolak.data))
  assert.equal(ditolak.data.error, 'pro_required')
  const lolos = await api(pro, 'GET', '/api/affiliate-auto/summary')
  assert.equal(lolos.status, 200, JSON.stringify(lolos.data))
})

test('licenseGuard mencakup generate affiliate-auto & shorts, bukan refund/CRUD', () => {
  assert.equal(isGuardedGenerateRequest('POST', '/api/shorts/jobs'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/affiliate-auto/variants/12/start'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/affiliate-auto/campaigns/3/bulk-start'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/affiliate-auto/campaigns/3/scripts'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/affiliate-auto/variants/12/fail'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/affiliate-auto/variants/12/complete'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/affiliate-auto/campaigns/3/bulk-stop'), false)
  assert.equal(isGuardedGenerateRequest('DELETE', '/api/shorts/jobs/9'), false)
  assert.equal(isGuardedGenerateRequest('GET', '/api/shorts/jobs'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/affiliate-auto/products'), false)
})

// ── 5. Shorts ────────────────────────────────────────────────────────────────

test('shorts: hapus job queued mengembalikan saldo (refund) dan menghapus job', async () => {
  const user = seedUser()
  aturSaldo(user, 500)
  const usageId = seedUsage(user, 500)
  const jobId = Number(db.prepare(
    "INSERT INTO shorts_job (user_id, status, input_json, usage_id) VALUES (?, 'queued', '{}', ?)",
  ).run(user, usageId).lastInsertRowid)
  const hasil = await api(user, 'DELETE', `/api/shorts/jobs/${jobId}`)
  assert.equal(hasil.status, 200, JSON.stringify(hasil.data))
  assert.equal(hasil.data.refunded, 500)
  assert.equal(saldo(user), 1000)
  assert.equal(db.prepare('SELECT id FROM shorts_job WHERE id = ?').get(jobId), undefined)
  assert.equal((db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(usageId) as any).status, 'refunded')
})

test('shorts: charge yatim sesudah potong di-refund di catch (statis)', () => {
  const src = baca('server/routes/shorts.ts')
  assert.ok(src.includes('refundNexabotUsageId(usageId)'), 'catch POST /jobs me-refund usage')
  assert.ok(src.includes("status = 'queued'"), 'hapus queued bersyarat status')
})

// ── 6+7. Statis frontend ─────────────────────────────────────────────────────

test('Gemini Tools: tidak ada dead link /generate/ugc', () => {
  const src = baca('src/pages/GeminiTools.tsx')
  assert.ok(!src.includes("href: '/generate/ugc'"), 'dead link /generate/ugc harus hilang')
  assert.ok(src.includes("href: '/generate/ugc-storyboard'"), 'diarahkan ke rute yang ada')
  assert.ok(baca('src/App.tsx').includes('path="/generate/ugc-storyboard"'))
})

test('double-submit guard sinkron di awal handler Motion/I2V/Try-On/Upscaler', () => {
  const motion = baca('src/pages/Motion.tsx')
  assert.match(motion, /const handleGenerate = async \(\) => \{\s*\n\s*if \(submitRef\.current\) return\s*\n\s*submitRef\.current = true/)
  const i2v = baca('src/pages/ImageToVideo.tsx')
  assert.match(i2v, /const handleGenerate = async \(\) => \{[^}]*generatingRef\.current = true\s*\n\s*if \(provider === 'posbot'\)/)
  const tryOn = baca('src/pages/VirtualTryOn.tsx')
  assert.match(tryOn, /const runWorkflow = async \(\) => \{\s*\n\s*if \(submitRef\.current\) return\s*\n\s*submitRef\.current = true/)
  const upscaler = baca('src/pages/Upscaler.tsx')
  assert.match(upscaler, /async function handleRun\(\) \{\s*\n\s*if \(submitRef\.current\) return\s*\n\s*submitRef\.current = true/)
})
