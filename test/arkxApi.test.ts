// ─── Test ARKX API reseller (portal partner) ────────────────────────────────
// DB temp terisolasi, upstream di-stub lewat global fetch — tidak ada request
// ke provider asli, tidak ada API key asli, tidak ada uang bergerak.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import { ARKX_API_MODELS } from '../shared/arkxApi.js'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-api-test-'))
process.env.ARKXMOTION_DB_PATH = path.join(tmpDir, 'test.db')
const JWT_SECRET = 'arkx-api-test-secret'
process.env.JWT_SECRET = JWT_SECRET
process.env.DIRGHI_BASE = 'http://upstream.test'
process.env.VELIANPAY_ENABLED = 'false'
delete process.env.VELIANPAY_API_KEY

const db = (await import('../server/db.js')).default as any
const arkxApiRoutes = (await import('../server/routes/arkxApi.js')).default
const { arkxApiExternalRoutes } = await import('../server/routes/arkxApi.js')
const { checkArkxRateLimit, hashArkxApiKey, refundArkxApiTask, resetArkxRateLimitsForTest } =
  await import('../server/lib/arkxApi.js')
const { QRIS_TABLES, approveTopupRef } = await import('../server/lib/qrisPayment.js')
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default

// Stub upstream: hanya host upstream.test yang dicegat, sisanya fetch asli
// ke server test lokal.
const realFetch = globalThis.fetch
let upstreamCalls = 0
let upstreamMode: 'success' | 'reject' = 'success'
let upstreamStatus: 'processing' | 'success' | 'failed' = 'processing'
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url || input)
  if (url.startsWith('http://upstream.test/')) {
    upstreamCalls += 1
    if (url.includes('/video/generate')) {
      if (upstreamMode === 'reject') {
        return new Response(JSON.stringify({ success: false, status: 'error', message: 'Media tidak valid' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ success: true, status: 'processing', task_id: `up_${upstreamCalls}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.includes('/video/status/')) {
      const body =
        upstreamStatus === 'success'
          ? { success: true, status: 'success', video_url: 'https://example.com/hasil.mp4' }
          : upstreamStatus === 'failed'
            ? { success: false, status: 'failed', error: 'Render gagal di mesin' }
            : { success: true, status: 'processing' }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } })
  }
  return realFetch(input, init)
}) as typeof fetch

const app = express()
app.use('/api/v1', arkxApiExternalRoutes)
app.use(express.json())
app.use('/api/arkx-api', arkxApiRoutes)
app.use('/api/admin/topup', adminTopupRoutes)
let server: ReturnType<typeof app.listen>
let base = ''

const adminToken = jwt.sign({ id: 1, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)
const partnerToken = jwt.sign({ id: 2, email: 'partner@test.local', role: 'user' }, JWT_SECRET)
const otherToken = jwt.sign({ id: 3, email: 'other@test.local', role: 'user' }, JWT_SECRET)

let apiKey = ''
let otherApiKey = ''
let partnerId = 0
let firstTaskId = ''

before(async () => {
  const insertUser = db.prepare(
    'INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, ?, ?, ?, 1)',
  )
  insertUser.run(1, 'admin@test.local', 'x', 'Admin', 'admin')
  insertUser.run(2, 'partner@test.local', 'x', 'Partner', 'user')
  insertUser.run(3, 'other@test.local', 'x', 'Other', 'user')
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('dirghi_master_api_key', 'test-operator-key')").run()
  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  globalThis.fetch = realFetch
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  try { db.close() } catch { /* sudah tertutup */ }
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

async function call(method: string, pathName: string, opts: { token?: string; apiKey?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`
  const res = await realFetch(`${base}${pathName}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    redirect: 'manual',
  })
  const data = await res.json().catch(() => null)
  return { status: res.status, data, headers: res.headers }
}

const applyBody = {
  platformType: 'Bot Telegram',
  estimatedRendersPerDay: '50-200',
  platformName: 'Bot Uji',
  platformUrl: '@botuji',
  picContact: '@picuji',
  integrationPlan: 'Motion control untuk pengguna bot',
}
const generateBody = {
  model: 'kling_2.6_std',
  image_url: 'https://example.com/foto.jpg',
  video_url: 'https://example.com/referensi.mp4',
  aspect_ratio: '9:16',
}

test('katalog: portal/docs/API satu sumber, harga awal Rp1.500', async () => {
  const catalogue = await call('GET', '/api/arkx-api/catalogue')
  assert.equal(catalogue.status, 200)
  assert.deepEqual(
    catalogue.data.models.map((m: any) => m.id),
    ARKX_API_MODELS.map((m) => m.id),
  )
  assert.ok(catalogue.data.models.every((m: any) => m.price === 1500))
  // Portal & docs membaca endpoint katalog yang sama, bukan harga hardcode.
  for (const file of ['src/pages/Portal.tsx', 'src/pages/PortalDocs.tsx']) {
    const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8')
    assert.ok(source.includes('fetchArkxCatalogue'), `${file} harus membaca katalog server`)
    assert.ok(!source.includes('1500'), `${file} tidak boleh hardcode harga`)
  }
})

test('approval gate: pending tidak bisa buat key / top up', async () => {
  const applied = await call('POST', '/api/arkx-api/apply', { token: partnerToken, body: applyBody })
  assert.equal(applied.status, 201)
  assert.equal(applied.data.partner.status, 'pending')
  assert.equal(applied.data.partner.concurrentLimit, 12, 'partner baru default 12 slot')
  partnerId = applied.data.partner.id

  const key = await call('POST', '/api/arkx-api/keys', { token: partnerToken, body: { name: 'bot' } })
  assert.equal(key.status, 403)
  assert.equal(key.data.code, 'PARTNER_PENDING')

  const topup = await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 50000 } })
  assert.equal(topup.status, 403)
})

test('admin approve → buat key: plaintext sekali, DB hanya hash', async () => {
  const approved = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/approve`, {
    token: adminToken,
    body: { concurrentLimit: 2 },
  })
  assert.equal(approved.status, 200)
  assert.equal(approved.data.partner.status, 'approved')
  assert.equal(approved.data.partner.concurrentLimit, 12, 'admin set 2 harus di-clamp ke minimum 12')

  const created = await call('POST', '/api/arkx-api/keys', { token: partnerToken, body: { name: 'bot' } })
  assert.equal(created.status, 201)
  apiKey = created.data.key.apiKey
  assert.ok(apiKey.startsWith('arkx-live-'))
  assert.equal(created.data.key.last4, apiKey.slice(-4))

  const row = db.prepare('SELECT key_hash, prefix, last4 FROM arkx_api_key WHERE id = ?').get(created.data.key.id)
  assert.notEqual(row.key_hash, apiKey)
  assert.equal(row.key_hash, hashArkxApiKey(apiKey))
  assert.equal(row.key_hash, crypto.createHash('sha256').update(apiKey).digest('hex'))

  const me = await call('GET', '/api/arkx-api/me', { token: partnerToken })
  assert.ok(!JSON.stringify(me.data).includes(apiKey), 'plaintext tidak boleh muncul lagi')
})

test('auth eksternal: Bearer & X-API-Key valid, key salah ditolak', async () => {
  const bearer = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(bearer.status, 200)
  assert.equal(bearer.data.balance, 0)
  assert.equal(bearer.data.currency, 'IDR')

  const headerKey = await call('GET', '/api/v1/models', { headers: { 'X-API-Key': apiKey } })
  assert.equal(headerKey.status, 200)
  assert.deepEqual(
    headerKey.data.data.map((m: any) => [m.id, m.price]),
    ARKX_API_MODELS.map((m) => [m.id, 1500]),
  )

  const invalid = await call('GET', '/api/v1/user/balance', { apiKey: 'arkx-live-salah' })
  assert.equal(invalid.status, 401)
  const missing = await call('GET', '/api/v1/user/balance')
  assert.equal(missing.status, 401)
})

test('saldo kurang & model tak dikenal ditolak sebelum upstream', async () => {
  const before = upstreamCalls
  const insufficient = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  assert.equal(insufficient.status, 402)
  assert.equal(insufficient.data.code, 'INSUFFICIENT_BALANCE')

  const unknown = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { ...generateBody, model: 'grok_imagine' },
  })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.data.code, 'MODEL_NOT_AVAILABLE')
  assert.equal(upstreamCalls, before, 'upstream tidak boleh dipanggil')
})

test('top up pertama min 150rb saldo 100rb, berikutnya normal, pending ganda aman', async () => {
  assert.ok(QRIS_TABLES.some((t) => t.table === 'arkx_api_topup' && t.balanceTable === 'arkx_api_balance'))
  const tooSmall = await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 50000 } })
  assert.equal(tooSmall.status, 400)
  assert.match(tooSmall.data.error, /Top up pertama minimum Rp150\.000.*saldo masuk Rp100\.000/)

  const topup = await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 150000 } })
  assert.equal(topup.status, 201)
  assert.equal(topup.data.isFirstTopup, true)
  assert.equal(topup.data.creditAmount, 100000)
  const row = topup.data.topup
  assert.equal(row.status, 'pending')
  assert.ok(row.amount_total > 150000)

  // Pending kedua sebelum ada yang approved juga wajib >= 150rb.
  const secondPending = await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 150000 } })
  assert.equal(secondPending.status, 201)
  const dodge = await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 10000 } })
  assert.equal(dodge.status, 400)

  const approved = approveTopupRef('arkx_api_topup', row.id, row.amount_total, { source: 'test' } as any)
  assert.equal(approved.action, 'auto_approved')
  const again = approveTopupRef('arkx_api_topup', row.id, row.amount_total, { source: 'test' } as any)
  assert.equal(again.action, 'already_approved')

  let balance = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(balance.data.balance, 100000, 'top up pertama 150rb harus kredit tepat 100rb sekali')
  let ledger = db.prepare("SELECT delta FROM arkx_api_ledger WHERE reason = 'topup' ORDER BY id").all()
  assert.deepEqual(ledger.map((r: any) => r.delta), [100000])

  // Pending kedua yang dibuat sebelum approval pertama kini normal penuh
  // (approve manual admin), bukan kena potongan lagi.
  const manual = await call('PATCH', '/api/admin/topup/approve', {
    token: adminToken,
    body: { provider: 'arkxapi', id: secondPending.data.topup.id },
  })
  assert.equal(manual.status, 200)
  balance = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(balance.data.balance, 100000 + secondPending.data.topup.amount_total)
  ledger = db.prepare("SELECT delta FROM arkx_api_ledger WHERE reason = 'topup' ORDER BY id").all()
  assert.deepEqual(ledger.map((r: any) => r.delta), [100000, secondPending.data.topup.amount_total])

  // Top up berikutnya 10rb normal.
  const next = await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 10000 } })
  assert.equal(next.status, 201)
  assert.equal(next.data.isFirstTopup, false)
  approveTopupRef('arkx_api_topup', next.data.topup.id, next.data.topup.amount_total, { source: 'test' } as any)
  balance = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(balance.data.balance, 100000 + secondPending.data.topup.amount_total + next.data.topup.amount_total)
})

test('generate sukses: potong tepat sekali, idempotency replay gratis', async () => {
  const before = upstreamCalls
  const balanceBefore = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const generated = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: generateBody,
    headers: { 'Idempotency-Key': 'order-1' },
  })
  assert.equal(generated.status, 202)
  assert.equal(generated.data.status, 'processing')
  assert.equal(generated.data.charge_amount, 1500)
  firstTaskId = generated.data.task_id
  assert.equal(upstreamCalls, before + 1)

  const replay = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: generateBody,
    headers: { 'Idempotency-Key': 'order-1' },
  })
  assert.equal(replay.data.task_id, firstTaskId)
  assert.equal(upstreamCalls, before + 1, 'replay tidak boleh submit ulang')
  const balanceAfter = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  assert.equal(balanceBefore - balanceAfter, 1500)
})

test('status/result/download task sendiri', async () => {
  upstreamStatus = 'success'
  const status = await call('GET', `/api/v1/video/status/${firstTaskId}`, { apiKey })
  assert.equal(status.data.status, 'success')
  assert.equal(status.data.result_url, 'https://example.com/hasil.mp4')

  const result = await call('GET', `/api/v1/video/result/${firstTaskId}`, { apiKey })
  assert.equal(result.data.result_url, 'https://example.com/hasil.mp4')

  const download = await call('GET', `/api/v1/video/download/${firstTaskId}`, { apiKey })
  assert.equal(download.status, 302)
  assert.equal(download.headers.get('location'), 'https://example.com/hasil.mp4')
  upstreamStatus = 'processing'
})

test('partner lain tidak bisa membaca task orang lain', async () => {
  const applied = await call('POST', '/api/arkx-api/apply', { token: otherToken, body: { ...applyBody, platformName: 'Bot Lain' } })
  await call('POST', `/api/arkx-api/admin/partners/${applied.data.partner.id}/approve`, { token: adminToken, body: {} })
  const created = await call('POST', '/api/arkx-api/keys', { token: otherToken, body: {} })
  otherApiKey = created.data.key.apiKey

  const status = await call('GET', `/api/v1/video/status/${firstTaskId}`, { apiKey: otherApiKey })
  assert.equal(status.status, 404)
  const result = await call('GET', `/api/v1/video/result/${firstTaskId}`, { apiKey: otherApiKey })
  assert.equal(result.status, 404)
})

test('penolakan eksplisit upstream: refund tepat sekali', async () => {
  upstreamMode = 'reject'
  const balanceBefore = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const generated = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  assert.equal(generated.status, 502)
  assert.equal(generated.data.refunded, true)
  const balanceAfter = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  assert.equal(balanceAfter, balanceBefore)

  assert.equal(refundArkxApiTask(generated.data.task_id, 'lagi'), false, 'refund kedua harus no-op')
  const refunds = db.prepare(
    "SELECT COUNT(*) AS n FROM arkx_api_ledger WHERE task_id = ? AND reason = 'refund'",
  ).get(generated.data.task_id)
  assert.equal(refunds.n, 1)
  upstreamMode = 'success'
})

test('concurrent limit: slot penuh ditolak tanpa potong saldo', async () => {
  db.prepare('UPDATE arkx_api_partner SET concurrent_limit = 1 WHERE id = ?').run(partnerId)
  const first = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  assert.equal(first.status, 202)
  const balanceBefore = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const second = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  assert.equal(second.status, 429)
  assert.equal(second.data.code, 'CONCURRENCY_LIMIT')
  const balanceAfter = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  assert.equal(balanceAfter, balanceBefore)

  // Render gagal → refund + slot bebas lagi.
  upstreamStatus = 'failed'
  const status = await call('GET', `/api/v1/video/status/${first.data.task_id}`, { apiKey })
  assert.equal(status.data.status, 'failed')
  assert.equal(status.data.refunded, true)
  const balanceFinal = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  assert.equal(balanceFinal, balanceBefore + 1500)
  upstreamStatus = 'processing'
  db.prepare('UPDATE arkx_api_partner SET concurrent_limit = 12 WHERE id = ?').run(partnerId)
})

test('rate limit per partner', () => {
  resetArkxRateLimitsForTest()
  assert.equal(checkArkxRateLimit('test:partner', 2).ok, true)
  assert.equal(checkArkxRateLimit('test:partner', 2).ok, true)
  const blocked = checkArkxRateLimit('test:partner', 2)
  assert.equal(blocked.ok, false)
  assert.ok(blocked.retryAfterSeconds >= 1)
  resetArkxRateLimitsForTest()
})

test('approve manual top up pertama: 150rb kredit 100rb tepat sekali', async () => {
  const topup = await call('POST', '/api/arkx-api/topup', { token: otherToken, body: { amount: 150000 } })
  assert.equal(topup.status, 201)
  const manual = await call('PATCH', '/api/admin/topup/approve', {
    token: adminToken,
    body: { provider: 'arkxapi', id: topup.data.topup.id },
  })
  assert.equal(manual.status, 200)
  assert.equal(manual.data.balance, 100000)
  const again = await call('PATCH', '/api/admin/topup/approve', {
    token: adminToken,
    body: { provider: 'arkxapi', id: topup.data.topup.id },
  })
  assert.equal(again.status, 404)
  const balance = await call('GET', '/api/v1/user/balance', { apiKey: otherApiKey })
  assert.equal(balance.data.balance, 100000)
  const ledger = db.prepare(
    "SELECT delta FROM arkx_api_ledger WHERE topup_id = ? AND reason = 'topup'",
  ).all(topup.data.topup.id)
  assert.deepEqual(ledger.map((r: any) => r.delta), [100000])
})

test('key dicabut & partner ditangguhkan ditolak', async () => {
  const created = await call('POST', '/api/arkx-api/keys', { token: partnerToken, body: { name: 'sementara' } })
  const tempKey = created.data.key.apiKey
  await call('POST', `/api/arkx-api/keys/${created.data.key.id}/revoke`, { token: partnerToken, body: {} })
  const revoked = await call('GET', '/api/v1/user/balance', { apiKey: tempKey })
  assert.equal(revoked.status, 401)
  assert.equal(revoked.data.code, 'API_KEY_REVOKED')

  await call('POST', `/api/arkx-api/admin/partners/${partnerId}/suspend`, { token: adminToken, body: {} })
  const suspended = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(suspended.status, 403)
  assert.equal(suspended.data.code, 'PARTNER_SUSPENDED')
  const createWhileSuspended = await call('POST', '/api/arkx-api/keys', { token: partnerToken, body: {} })
  assert.equal(createWhileSuspended.status, 403)

  await call('POST', `/api/arkx-api/admin/partners/${partnerId}/approve`, { token: adminToken, body: {} })
  const restored = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(restored.status, 200)
})
