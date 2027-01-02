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
process.env.NEXABOT_BASE = 'http://nexabot.test'
process.env.VELIANPAY_ENABLED = 'false'
delete process.env.VELIANPAY_API_KEY

const db = (await import('../server/db.js')).default as any
const arkxApiRoutes = (await import('../server/routes/arkxApi.js')).default
const { arkxApiExternalRoutes } = await import('../server/routes/arkxApi.js')
const { checkArkxRateLimit, hashArkxApiKey, reapStaleArkxApiTasks, refundArkxApiTask, resetArkxRateLimitsForTest } =
  await import('../server/lib/arkxApi.js')
const { QRIS_TABLES, approveTopupRef } = await import('../server/lib/qrisPayment.js')
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default
const laneClaim = await import('../server/lib/nexabotLaneClaim.js')

// Stub upstream: hanya host upstream.test yang dicegat, sisanya fetch asli
// ke server test lokal.
const realFetch = globalThis.fetch
let upstreamCalls = 0
let upstreamMode: 'success' | 'reject' | 'ambiguous500' | 'ambiguous2xx' = 'success'
let upstreamStatus: 'processing' | 'success' | 'failed' | 'completed_with_error' | 'success_no_url' | 'unknown' = 'processing'
let nexabotCalls = 0
let nexabotMode: 'success' | 'reject' | 'ambiguous500' | 'ambiguous2xx' = 'success'
let nexabotStatus: 'processing' | 'done' | 'failed' | 'completed_with_error' | 'unknown' = 'processing'
let lastNexabotBody: any = null
let lastNexabotHeaders: any = null
let lastCloneForm: Record<string, string> = {}
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url || input)
  if (url.startsWith('http://upstream.test/')) {
    upstreamCalls += 1
    if (url.includes('/video/generate')) {
      if (upstreamMode === 'ambiguous500') {
        return new Response(JSON.stringify({ error: 'boom' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
      }
      if (upstreamMode === 'ambiguous2xx') {
        return new Response(JSON.stringify({ hello: 'world' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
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
            : upstreamStatus === 'completed_with_error'
              ? { success: false, status: 'completed_with_error', error: 'Selesai dengan error' }
              : upstreamStatus === 'success_no_url'
                ? { success: true, status: 'success' }
                : upstreamStatus === 'unknown'
                  ? { success: true, status: 'mystery' }
                  : { success: true, status: 'processing' }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } })
  }
  if (url.startsWith('http://nexabot.test/')) {
    nexabotCalls += 1
    if (url.includes('/api/v1/voices')) {
      return new Response(JSON.stringify({
        ok: true,
        voices: [
          { voice_id: 'preset-voice-1', name: 'Preset Satu', provider: 'elevenlabs', isCloned: false },
          { voice_id: 'clone-voice-123456', displayName: 'Suara Brand', provider: 'elevenlabs', isCloned: true },
          { voice_id: 'clone-orang-lain', displayName: 'Rahasia Orang', provider: 'elevenlabs', isCloned: true },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('/api/generators/voices/')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('/api/v1/voice/clone')) {
      lastCloneForm = {}
      const form = init?.body as FormData
      for (const [key, value] of form.entries()) {
        lastCloneForm[key] = typeof value === 'string' ? value : `file:${(value as File).name}:${(value as File).type}`
      }
      if (nexabotMode === 'reject') {
        return new Response(JSON.stringify({ ok: false, error: 'Sample ditolak' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        ok: true,
        voice: { name: 'clone-voice-123456', displayName: lastCloneForm.name, provider: 'elevenlabs' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.endsWith('/api/v1/voice')) {
      lastNexabotBody = JSON.parse(String(init?.body || '{}'))
      if (nexabotMode === 'reject') {
        return new Response(JSON.stringify({ ok: false, error: 'Voice ditolak' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        ok: true,
        result: {
          audio_url: 'https://example.com/eleven.mp3',
          voice_id: lastNexabotBody.voice_id,
          timestamps: [{ text: 'halo', start: 0, end: 0.4 }],
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.endsWith('/api/v1/image')) {
      lastNexabotBody = JSON.parse(String(init?.body || '{}'))
      if (nexabotMode === 'reject') {
        return new Response(JSON.stringify({ ok: false, error: 'Gambar ditolak' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ ok: true, kind: 'image', model: lastNexabotBody.model, url: 'https://example.com/gambar.png' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.includes('/api/v1/gpt-image')) {
      if (url.includes('/download')) {
        return new Response(new Uint8Array([9, 8, 7]), { status: 200, headers: { 'Content-Type': 'image/png' } })
      }
      if ((init?.method || 'GET') === 'POST') {
        lastNexabotBody = JSON.parse(String(init?.body || '{}'))
        if (nexabotMode === 'reject') {
          return new Response(JSON.stringify({ ok: false, error: 'GPT Image ditolak' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify({ ok: true, id: `gpt_${nexabotCalls}` }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      const job = nexabotStatus === 'done'
        ? { id: 'gpt', status: 'completed', images: [{ url: '/api/v1/gpt-image/gpt/download?index=0' }] }
        : nexabotStatus === 'failed'
          ? { id: 'gpt', status: 'failed', error: 'GPT Image gagal' }
          : { id: 'gpt', status: 'processing' }
      return new Response(JSON.stringify({ ok: true, job }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('/api/v1/api') || url.includes('/api/v1/generate')) {
      lastNexabotBody = JSON.parse(String(init?.body || '{}'))
      lastNexabotHeaders = init?.headers || {}
      if (nexabotMode === 'ambiguous500') {
        return new Response(JSON.stringify({ ok: false, error: 'boom' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
      }
      if (nexabotMode === 'ambiguous2xx') {
        return new Response(JSON.stringify({ ok: true, hello: 'world' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (nexabotMode === 'reject') {
        return new Response(JSON.stringify({ ok: false, error: 'Media ditolak upstream' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ ok: true, job_id: `nb_${nexabotCalls}`, status: 'queued' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.includes('/download')) {
      return new Response(new Uint8Array([0, 1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' },
      })
    }
    if (url.includes('/api/v1/jobs/')) {
      const job =
        nexabotStatus === 'done'
          ? { id: 'nb', status: 'done' }
          : nexabotStatus === 'failed'
            ? { id: 'nb', status: 'failed', error: 'Render Omni gagal' }
            : nexabotStatus === 'completed_with_error'
              ? { id: 'nb', status: 'completed_with_error', error: 'Selesai dengan error' }
              : nexabotStatus === 'unknown'
                ? { id: 'nb', status: 'mystery' }
                : { id: 'nb', status: 'processing' }
      return new Response(JSON.stringify({ ok: true, job }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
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
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('nexabot_master_api_key', 'test-nexabot-key')").run()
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
  model: 'dirghi_motion',
  image_url: 'https://example.com/foto.jpg',
  video_url: 'https://example.com/referensi.mp4',
  aspect_ratio: '9:16',
}

test('katalog: portal/docs/API satu sumber, semua fitur NexaBot + harga + paket', async () => {
  const catalogue = await call('GET', '/api/arkx-api/catalogue')
  assert.equal(catalogue.status, 200)
  assert.deepEqual(
    catalogue.data.models.map((m: any) => m.id),
    ARKX_API_MODELS.map((m) => m.id),
  )
  assert.deepEqual(
    catalogue.data.models.map((m: any) => [m.id, m.price]),
    ARKX_API_MODELS.map((m) => [m.id, m.basePrice]),
  )
  assert.deepEqual(Object.fromEntries(catalogue.data.models.map((m: any) => [m.id, m.price])), {
    dirghi_motion: 3000,
    dirghi_motion_v2: 3000,
    kling_mc_hd_1080p: 3000,
    omni_flash: 500,
    omni_lama: 150,
    nexabot_image: 150,
    nexabot_gpt_image: 150,
    nexabot_music: 150,
    nexabot_tts: 150,
    nexabot_elevenlabs: 30,
    nexabot_voice_clone: 150,
  })
  assert.deepEqual(catalogue.data.nexabotUnlimitedPackage, { price: 25000, days: 7, scope: 'nexabot' })
  const omni = catalogue.data.models.find((m: any) => m.id === 'omni_flash')
  assert.equal(omni.category, 'ARKX Nxbot Video')
  assert.deepEqual(omni.modes, ['t2v', 'sfv', 'i2v', 'r2v', 'extend'])
  // Portal & docs membaca endpoint katalog yang sama, bukan harga hardcode.
  for (const file of ['src/pages/Portal.tsx', 'src/pages/PortalDocs.tsx', 'src/pages/PortalDashboard.tsx']) {
    const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8')
    assert.ok(source.includes('fetchArkxCatalogue'), `${file} harus membaca katalog server`)
    if (!file.includes('Dashboard')) {
      assert.ok(!source.includes('1500'), `${file} tidak boleh hardcode harga`)
    }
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
    ARKX_API_MODELS.map((m) => [m.id, m.basePrice]),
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
  assert.equal(generated.data.charge_amount, 3000)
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
  assert.equal(balanceBefore - balanceAfter, 3000)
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

test('Omni Flash invalid mode/media ditolak sebelum charge dan upstream', async () => {
  const beforeCalls = nexabotCalls
  const balanceBefore = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const invalidMode = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'omni_flash', mode: 'img', prompt: 'halo' },
  })
  assert.equal(invalidMode.status, 400)
  const invalidMedia = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'omni_flash', mode: 'sfv', prompt: 'halo', media: ['https://example.com/foto.jpg'] },
  })
  assert.equal(invalidMedia.status, 400)
  const wrongCount = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'omni_flash', mode: 'i2v', prompt: 'halo', media: [] },
  })
  assert.equal(wrongCount.status, 400)
  assert.equal(nexabotCalls, beforeCalls)
  assert.equal((await call('GET', '/api/v1/user/balance', { apiKey })).data.balance, balanceBefore)
})

test('Omni Flash generate: potong Rp500 sekali, idempotency, status/result/download', async () => {
  const beforeCalls = nexabotCalls
  const balanceBefore = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const body = {
    model: 'omni_flash',
    mode: 'i2v',
    prompt: 'karakter melambai',
    media: ['data:image/jpeg;base64,/9j/4AAQ'],
    aspect_ratio: '9:16',
    resolution: 720,
    duration: 15,
  }
  const generated = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body,
    headers: { 'Idempotency-Key': 'order-omni-1' },
  })
  assert.equal(generated.status, 202)
  assert.equal(generated.data.model, 'omni_flash')
  assert.equal(generated.data.provider, 'nexabot')
  assert.equal(generated.data.charge_amount, 500)
  assert.ok(!JSON.stringify(generated.data).includes('test-nexabot-key'))
  assert.equal(nexabotCalls, beforeCalls + 1)
  assert.equal(lastNexabotHeaders['x-api-key'], 'test-nexabot-key')
  assert.deepEqual(lastNexabotBody, {
    mode: 'i2v',
    prompt: 'karakter melambai',
    media: ['data:image/jpeg;base64,/9j/4AAQ'],
    ratio: 2,
    resolution: 720,
    duration: 15,
  })

  const replay = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body,
    headers: { 'Idempotency-Key': 'order-omni-1' },
  })
  assert.equal(replay.data.task_id, generated.data.task_id)
  assert.equal(nexabotCalls, beforeCalls + 1)
  assert.equal(balanceBefore - (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance, 500)

  const taskRow = db.prepare('SELECT provider, upstream_task_id, upstream_account_id FROM arkx_api_task WHERE id = ?').get(generated.data.task_id)
  assert.equal(taskRow.provider, 'nexabot')
  assert.ok(taskRow.upstream_task_id.startsWith('nb_'))
  assert.equal(taskRow.upstream_account_id, 'utama')

  nexabotStatus = 'done'
  const status = await call('GET', `/api/v1/video/status/${generated.data.task_id}`, { apiKey })
  assert.equal(status.data.status, 'success')
  assert.equal(status.data.result_url, null)
  assert.equal(status.data.download_url, `/api/v1/video/download/${generated.data.task_id}`)
  const result = await call('GET', `/api/v1/video/result/${generated.data.task_id}`, { apiKey })
  assert.equal(result.data.status, 'success')
  assert.equal(result.data.download_url, `/api/v1/video/download/${generated.data.task_id}`)

  const download = await realFetch(`${base}/api/v1/video/download/${generated.data.task_id}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  assert.equal(download.status, 200)
  assert.equal(download.headers.get('content-type'), 'video/mp4')
  assert.deepEqual([...new Uint8Array(await download.arrayBuffer())], [0, 1, 2, 3])
  nexabotStatus = 'processing'
})

test('Omni Flash ditolak upstream dan render gagal: refund Rp500 tepat sekali', async () => {
  const balanceBefore = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  nexabotMode = 'reject'
  const rejected = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'omni_flash', mode: 't2v', prompt: 'kucing berlari' },
  })
  assert.equal(rejected.status, 502)
  assert.equal(rejected.data.refunded, true)
  assert.equal((await call('GET', '/api/v1/user/balance', { apiKey })).data.balance, balanceBefore)
  assert.equal(refundArkxApiTask(rejected.data.task_id, 'lagi'), false)
  nexabotMode = 'success'

  const generated = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'omni_flash', mode: 't2v', prompt: 'kucing berlari' },
  })
  assert.equal(generated.status, 202)
  assert.equal(generated.data.charge_amount, 500)
  nexabotStatus = 'failed'
  const status = await call('GET', `/api/v1/video/status/${generated.data.task_id}`, { apiKey })
  assert.equal(status.data.status, 'failed')
  assert.equal(status.data.refunded, true)
  assert.equal((await call('GET', '/api/v1/user/balance', { apiKey })).data.balance, balanceBefore)
  const refunds = db.prepare(
    "SELECT COUNT(*) AS n FROM arkx_api_ledger WHERE task_id = ? AND reason = 'refund'",
  ).get(generated.data.task_id)
  assert.equal(refunds.n, 1)
  nexabotStatus = 'processing'
})


test('partner lain tidak bisa membaca task orang lain', async () => {
  const applied = await call('POST', '/api/arkx-api/apply', { token: otherToken, body: { ...applyBody, platformName: 'Bot Lain' } })
  await call('POST', `/api/arkx-api/admin/partners/${applied.data.partner.id}/approve`, { token: adminToken, body: {} })
  const created = await call('POST', '/api/arkx-api/keys', { token: otherToken, body: {} })
  otherApiKey = created.data.key.apiKey

  const omniInsufficient = await call('POST', '/api/v1/video/generate', {
    apiKey: otherApiKey,
    body: { model: 'omni_flash', mode: 't2v', prompt: 'halo' },
  })
  assert.equal(omniInsufficient.status, 402)
  assert.equal(omniInsufficient.data.code, 'INSUFFICIENT_BALANCE')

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

test('Motion Control HD reseller: potong Rp3.000 (3 CR)', async () => {
  const balanceBefore = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const generated = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { ...generateBody, model: 'kling_mc_hd_1080p' },
  })
  assert.equal(generated.status, 202)
  assert.equal(generated.data.charge_amount, 3000)
  assert.equal(balanceBefore - (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance, 3000)
  upstreamStatus = 'success'
  const status = await call('GET', `/api/v1/video/status/${generated.data.task_id}`, { apiKey })
  assert.equal(status.data.status, 'success')
  upstreamStatus = 'processing'
})


test('semua fitur NexaBot: validasi, charge, status/result per fitur', async () => {
  const balance = async () => (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const finishJob = async (taskId: string) => {
    nexabotStatus = 'done'
    const status = await call('GET', `/api/v1/video/status/${taskId}`, { apiKey })
    assert.equal(status.data.status, 'success')
    nexabotStatus = 'processing'
    return status
  }

  // Invalid per fitur ditolak sebelum charge/upstream.
  const callsBefore = nexabotCalls
  const balanceBeforeInvalid = await balance()
  for (const body of [
    { model: 'omni_lama', mode: 'i2v', prompt: 'halo' },
    { model: 'nexabot_image', prompt: 'halo', image_model: 'model_ngawur' },
    { model: 'nexabot_gpt_image', prompt: 'halo', references: ['https://example.com/x.jpg'] },
    { model: 'nexabot_tts', prompt: 'halo', voice: 'SuaraNgawur' },
    { model: 'nexabot_elevenlabs', text: 'halo' },
    { model: 'nexabot_voice_clone', name: 'Brand', gender: 'female', audio: 'https://example.com/sample.wav' },
  ]) {
    const invalid = await call('POST', '/api/v1/video/generate', { apiKey, body })
    assert.equal(invalid.status, 400, JSON.stringify(body))
  }
  assert.equal(nexabotCalls, callsBefore)
  assert.equal(await balance(), balanceBeforeInvalid)

  // Omni Lama sfv: Rp150, model upstream omni_lama, durasi tetap.
  let before = await balance()
  const lama = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'omni_lama', mode: 'sfv', prompt: 'bergerak', media: ['data:image/jpeg;base64,/9j/4AAQ'] },
  })
  assert.equal(lama.status, 202)
  assert.equal(lama.data.charge_amount, 150)
  assert.equal(lastNexabotBody.model, 'omni_lama')
  assert.equal(lastNexabotBody.mode, 'sfv')
  assert.equal(before - await balance(), 150)
  const lamaSelesai = await finishJob(lama.data.task_id)
  // Task video NexaBot: URL upstream TIDAK diserahkan ke partner (bisa diunduh
  // mentah berwatermark) — partner diarahkan ke download_url yang membersihkan.
  assert.equal(lamaSelesai.data.result_url, null, 'result_url upstream NexaBot harus disembunyikan')
  assert.equal(lamaSelesai.data.download_url, `/api/v1/video/download/${lama.data.task_id}`)
  const lamaResult = await call('GET', `/api/v1/video/result/${lama.data.task_id}`, { apiKey })
  assert.equal(lamaResult.data.result_url, null, 'endpoint result juga tidak boleh membocorkan URL upstream')

  // Image premium sinkron: Rp150, langsung success + result_url.
  before = await balance()
  const image = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'nexabot_image', image_model: 'nano_banana_2', prompt: 'poster kopi', aspect_ratio: '9:16', resolution: '2K' },
  })
  assert.equal(image.status, 202)
  assert.equal(image.data.status, 'success')
  assert.equal(image.data.charge_amount, 150)
  assert.equal(image.data.result_url, 'https://example.com/gambar.png')
  assert.deepEqual(lastNexabotBody, { prompt: 'poster kopi', model: 'nano_banana_2', aspect: '9:16', resolution: '2K' })
  assert.equal(before - await balance(), 150)

  // GPT Image job: Rp150, status completed, download proxy PNG.
  before = await balance()
  const gpt = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'nexabot_gpt_image', prompt: 'kucing astronot', aspect_ratio: '1:1', references: ['data:image/png;base64,iVBORw=='] },
  })
  assert.equal(gpt.status, 202)
  assert.equal(gpt.data.charge_amount, 150)
  assert.deepEqual(lastNexabotBody, { prompt: 'kucing astronot', aspect: 1, references: ['data:image/png;base64,iVBORw=='] })
  assert.equal(before - await balance(), 150)
  await finishJob(gpt.data.task_id)
  const gptDownload = await realFetch(`${base}/api/v1/video/download/${gpt.data.task_id}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  assert.equal(gptDownload.headers.get('content-type'), 'image/png')
  assert.deepEqual([...new Uint8Array(await gptDownload.arrayBuffer())], [9, 8, 7])

  // Music + TTS job: masing-masing Rp150.
  for (const body of [
    { model: 'nexabot_music', prompt: 'lo-fi piano' },
    { model: 'nexabot_tts', prompt: 'halo dunia', voice: 'Kore' },
  ]) {
    before = await balance()
    const generated = await call('POST', '/api/v1/video/generate', { apiKey, body })
    assert.equal(generated.status, 202, JSON.stringify(body))
    assert.equal(generated.data.charge_amount, 150)
    assert.equal(before - await balance(), 150)
    await finishJob(generated.data.task_id)
  }
  assert.equal((lastNexabotBody as any).mode, 'tts')
  assert.equal((lastNexabotBody as any).voice, 'Kore')

  // ElevenLabs sinkron: Rp30 + timestamps.
  before = await balance()
  const eleven = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'nexabot_elevenlabs', text: 'halo', speaker_id: 'preset-voice-1' },
  })
  assert.equal(eleven.status, 202)
  assert.equal(eleven.data.status, 'success')
  assert.equal(eleven.data.charge_amount, 30)
  assert.equal(eleven.data.result_url, 'https://example.com/eleven.mp3')
  assert.deepEqual(eleven.data.result.timestamps, [{ text: 'halo', start: 0, end: 0.4 }])
  assert.equal(before - await balance(), 30)

  // Clone voice sinkron: Rp150, multipart file/name/gender, result voice_id.
  before = await balance()
  const clone = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: {
      model: 'nexabot_voice_clone',
      name: 'Suara Brand',
      gender: 'female',
      audio: 'data:audio/wav;base64,UklGRg==',
      filename: 'sample.wav',
    },
  })
  assert.equal(clone.status, 202, JSON.stringify(clone.data))
  assert.equal(clone.data.status, 'success')
  assert.equal(clone.data.charge_amount, 150)
  assert.equal(clone.data.result.voice_id, 'clone-voice-123456')
  assert.equal(clone.data.download_url, null)
  assert.equal(lastCloneForm.name, 'Suara Brand')
  assert.equal(lastCloneForm.gender, 'female')
  assert.ok(lastCloneForm.file.startsWith('file:sample.wav'))
  assert.equal(before - await balance(), 150)

  // Daftar voice: preset + clone sendiri, clone orang lain disembunyikan.
  const voices = await call('GET', '/api/v1/nexabot/voices', { apiKey })
  assert.equal(voices.status, 200)
  assert.deepEqual(voices.data.data.map((v: any) => v.id), ['preset-voice-1', 'clone-voice-123456'])

  // Partner lain tidak bisa menghapus voice clone ini; pemilik bisa sekali.
  const otherDelete = await call('DELETE', '/api/v1/nexabot/voices/clone-voice-123456', { apiKey: otherApiKey })
  assert.equal(otherDelete.status, 404)
  const deleted = await call('DELETE', '/api/v1/nexabot/voices/clone-voice-123456', { apiKey })
  assert.equal(deleted.status, 200)
  const deletedAgain = await call('DELETE', '/api/v1/nexabot/voices/clone-voice-123456', { apiKey })
  assert.equal(deletedAgain.status, 404)
})

test('paket unlimited NexaBot Rp25rb/7 hari: beli, perpanjang, Rp0 NexaBot, Motion tetap bayar, expiry normal lagi', async () => {
  const balance = async (key = apiKey) => (await call('GET', '/api/v1/user/balance', { apiKey: key })).data

  // Saldo kurang tidak bisa beli (partner lain saldo 0 pada titik ini).
  const insufficient = await call('POST', '/api/arkx-api/package/nexabot-unlimited', { token: otherToken, body: {} })
  assert.equal(insufficient.status, 402)
  assert.equal(insufficient.data.code, 'INSUFFICIENT_BALANCE')

  const before = (await balance()).balance
  const bought = await call('POST', '/api/arkx-api/package/nexabot-unlimited', { token: partnerToken, body: {} })
  assert.equal(bought.status, 201)
  assert.equal(bought.data.extended, false)
  assert.equal(bought.data.nexabotPackage.active, true)
  assert.equal(bought.data.nexabotPackage.price, 25000)
  assert.equal(bought.data.nexabotPackage.days, 7)
  assert.equal(before - bought.data.balance, 25000)
  const firstExpiry = new Date(bought.data.nexabotPackage.expiresAt).getTime()
  assert.ok(Math.abs(firstExpiry - (Date.now() + 7 * 24 * 60 * 60 * 1000)) < 60_000)

  // Beli lagi saat aktif: potong lagi tepat sekali, expiry +7 hari dari expiry aktif.
  const extended = await call('POST', '/api/arkx-api/package/nexabot-unlimited', { token: partnerToken, body: {} })
  assert.equal(extended.status, 201)
  assert.equal(extended.data.extended, true)
  assert.equal(bought.data.balance - extended.data.balance, 25000)
  assert.equal(new Date(extended.data.nexabotPackage.expiresAt).getTime() - firstExpiry, 7 * 24 * 60 * 60 * 1000)
  const purchases = db.prepare(
    "SELECT delta FROM arkx_api_ledger WHERE partner_id = ? AND reason = 'package_purchase' ORDER BY id",
  ).all(partnerId)
  assert.deepEqual(purchases.map((r: any) => r.delta), [-25000, -25000])

  // NexaBot Rp0 selama paket aktif, tetap tercatat.
  const balanceActive = (await balance()).balance
  const omni = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'omni_flash', mode: 't2v', prompt: 'gratis paket' },
  })
  assert.equal(omni.status, 202)
  assert.equal(omni.data.charge_amount, 0)
  assert.equal(omni.data.package_covered, true)
  assert.equal((await balance()).balance, balanceActive)
  nexabotStatus = 'done'
  await call('GET', `/api/v1/video/status/${omni.data.task_id}`, { apiKey })
  nexabotStatus = 'processing'

  // Motion Control tetap dipotong walau paket aktif.
  const motion = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  assert.equal(motion.status, 202)
  assert.equal(motion.data.charge_amount, 3000)
  assert.equal(motion.data.package_covered, false)
  assert.equal(balanceActive - (await balance()).balance, 3000)
  upstreamStatus = 'success'
  await call('GET', `/api/v1/video/status/${motion.data.task_id}`, { apiKey })
  upstreamStatus = 'processing'

  // Admin melihat expiry paket partner.
  const adminList = await call('GET', '/api/arkx-api/admin/partners?status=approved', { token: adminToken })
  const mine = adminList.data.partners.find((row: any) => row.id === partnerId)
  assert.equal(mine.nexabot_package_expires_at, extended.data.nexabotPackage.expiresAt)

  // Setelah expiry, harga NexaBot normal lagi otomatis.
  db.prepare("UPDATE arkx_api_package SET expires_at = datetime('now', '-1 hour') WHERE partner_id = ?").run(partnerId)
  const expiredBalance = await balance()
  assert.equal(expiredBalance.nexabot_unlimited_package.active, false)
  const paidOmni = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: { model: 'omni_flash', mode: 't2v', prompt: 'bayar lagi' },
  })
  assert.equal(paidOmni.status, 202)
  assert.equal(paidOmni.data.charge_amount, 500)
  assert.equal(paidOmni.data.package_covered, false)
  nexabotStatus = 'done'
  await call('GET', `/api/v1/video/status/${paidOmni.data.task_id}`, { apiKey })
  nexabotStatus = 'processing'
})


test('dashboard reseller + admin: ringkasan, detail, adjust saldo, grant/revoke paket', async () => {
  // Ringkasan reseller cocok dengan data task partner ini.
  const me = await call('GET', '/api/arkx-api/me', { token: partnerToken })
  assert.equal(me.status, 200)
  const expected = db.prepare(
    `SELECT COUNT(*) AS tasks,
            COALESCE(SUM(CASE WHEN refunded = 0 THEN charge_amount ELSE 0 END), 0) AS spend
       FROM arkx_api_task WHERE partner_id = ? AND created_at >= datetime('now', '-30 days')`,
  ).get(partnerId)
  assert.equal(me.data.usageSummary.last30Days.tasks, expected.tasks)
  assert.equal(me.data.usageSummary.last30Days.spend, expected.spend)
  assert.equal(me.data.usageSummary.today.tasks, expected.tasks)
  assert.ok(me.data.usageByModel.some((row: any) => row.model === 'omni_flash'))
  assert.equal(typeof me.data.activeTasks, 'number')
  assert.equal(me.data.nexabotPackage.active, false)

  // Admin-only enforcement.
  for (const [method, pathName, body] of [
    ['GET', '/api/arkx-api/admin/summary', undefined],
    ['GET', `/api/arkx-api/admin/partners/${partnerId}`, undefined],
    ['POST', `/api/arkx-api/admin/partners/${partnerId}/balance-adjust`, { amount: 1000, reason: 'uji' }],
    ['POST', `/api/arkx-api/admin/partners/${partnerId}/package`, { action: 'grant', days: 7 }],
  ] as const) {
    const asPartner = await call(method, pathName, { token: partnerToken, body })
    assert.equal(asPartner.status, 403, pathName)
    const anonymous = await call(method, pathName, { body })
    assert.equal(anonymous.status, 401, pathName)
  }

  // Ringkasan admin cocok dengan agregat DB.
  const summary = await call('GET', '/api/arkx-api/admin/summary', { token: adminToken })
  assert.equal(summary.status, 200)
  assert.equal(summary.data.partnersByStatus.approved, 2)
  assert.equal(summary.data.activePackages, 0)
  const topupRevenue = db.prepare(
    "SELECT COALESCE(SUM(amount_total),0) AS n FROM arkx_api_topup WHERE status = 'approved'",
  ).get().n
  assert.equal(summary.data.topupRevenue, topupRevenue)
  assert.equal(summary.data.packageRevenue, 50000)
  assert.equal(summary.data.packagePurchases, 2)
  const wallet = db.prepare('SELECT COALESCE(SUM(balance),0) AS n FROM arkx_api_balance').get().n
  assert.equal(summary.data.walletOutstanding, wallet)
  const taskTotals = db.prepare(
    `SELECT COUNT(*) AS tasks,
            COALESCE(SUM(CASE WHEN refunded = 0 THEN charge_amount ELSE 0 END),0) AS spend,
            COALESCE(SUM(refunded),0) AS refunds
       FROM arkx_api_task`,
  ).get()
  assert.equal(summary.data.tasksTotal, taskTotals.tasks)
  assert.equal(summary.data.spendTotal, taskTotals.spend)
  assert.equal(summary.data.refundsTotal, taskTotals.refunds)
  assert.equal(summary.data.usageSummary.last30Days.tasks, taskTotals.tasks)

  // Search partner.
  const searched = await call('GET', '/api/arkx-api/admin/partners?q=bot%20uji', { token: adminToken })
  assert.deepEqual(searched.data.partners.map((row: any) => row.id), [partnerId])

  // Detail partner: key masked, tanpa plaintext, task hanya milik partner.
  const detail = await call('GET', `/api/arkx-api/admin/partners/${partnerId}`, { token: adminToken })
  assert.equal(detail.status, 200)
  assert.ok(!JSON.stringify(detail.data).includes(apiKey))
  assert.ok(detail.data.keys.every((k: any) => k.prefix && k.last4 && !k.key_hash))
  const ownTaskIds = new Set(
    db.prepare('SELECT id FROM arkx_api_task WHERE partner_id = ?').all(partnerId).map((r: any) => r.id),
  )
  assert.ok(detail.data.tasks.every((t: any) => ownTaskIds.has(t.task_id)))
  assert.equal(detail.data.usageSummary.last30Days.tasks, expected.tasks)

  // Adjust saldo: wajib alasan, ledger tercatat, tidak boleh negatif.
  const balanceBefore = (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const noReason = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/balance-adjust`, {
    token: adminToken,
    body: { amount: 10000, reason: '' },
  })
  assert.equal(noReason.status, 400)
  const adjusted = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/balance-adjust`, {
    token: adminToken,
    body: { amount: 10000, reason: 'Kompensasi gangguan uji' },
  })
  assert.equal(adjusted.status, 200)
  assert.equal(adjusted.data.balance, balanceBefore + 10000)
  const adjustLedger = db.prepare(
    "SELECT delta, note FROM arkx_api_ledger WHERE partner_id = ? AND reason = 'admin_adjustment' ORDER BY id DESC LIMIT 1",
  ).get(partnerId)
  assert.deepEqual(adjustLedger, { delta: 10000, note: 'Kompensasi gangguan uji' })
  const tooNegative = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/balance-adjust`, {
    token: adminToken,
    body: { amount: -(balanceBefore + 20000), reason: 'uji negatif' },
  })
  assert.equal(tooNegative.status, 400)
  const deducted = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/balance-adjust`, {
    token: adminToken,
    body: { amount: -10000, reason: 'Koreksi kompensasi uji' },
  })
  assert.equal(deducted.data.balance, balanceBefore)

  // Grant paket admin (tanpa potong saldo), lalu revoke.
  const granted = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/package`, {
    token: adminToken,
    body: { action: 'grant', days: 7 },
  })
  assert.equal(granted.status, 200)
  assert.equal(granted.data.nexabotPackage.active, true)
  assert.equal((await call('GET', '/api/v1/user/balance', { apiKey })).data.balance, balanceBefore)
  const summaryActive = await call('GET', '/api/arkx-api/admin/summary', { token: adminToken })
  assert.equal(summaryActive.data.activePackages, 1)
  const revoked = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/package`, {
    token: adminToken,
    body: { action: 'revoke' },
  })
  assert.equal(revoked.data.nexabotPackage.active, false)
  const grantLedger = db.prepare(
    "SELECT COUNT(*) AS n FROM arkx_api_ledger WHERE partner_id = ? AND reason = 'package_grant'",
  ).get(partnerId)
  assert.equal(grantLedger.n, 2)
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
  assert.equal(balanceFinal, balanceBefore + 3000)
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

test('idempotency portal/admin: key, rotate, topup, paket, adjust, grant/revoke tidak dobel', async () => {
  const balanceNow = async () => (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance

  // Buat key: replay masked, tanpa plaintext, tanpa key kedua.
  const keyCount = () => db.prepare('SELECT COUNT(*) AS n FROM arkx_api_key WHERE partner_id = ?').get(partnerId).n
  const keysBefore = keyCount()
  const created = await call('POST', '/api/arkx-api/keys', {
    token: partnerToken, body: { name: 'idem' }, headers: { 'Idempotency-Key': 'key-1' },
  })
  assert.equal(created.status, 201)
  assert.ok(created.data.key.apiKey)
  const keyReplay = await call('POST', '/api/arkx-api/keys', {
    token: partnerToken, body: { name: 'idem' }, headers: { 'Idempotency-Key': 'key-1' },
  })
  assert.equal(keyReplay.status, 201)
  assert.equal(keyReplay.data.idempotentReplay, true)
  assert.equal(keyReplay.data.key.id, created.data.key.id)
  assert.equal(keyReplay.data.key.apiKey, null)
  assert.equal(keyCount(), keysBefore + 1)
  const stored = db.prepare('SELECT response_json FROM arkx_api_idempotency').all()
    .map((r: any) => r.response_json).join(' ')
  assert.ok(!stored.includes(created.data.key.apiKey), 'plaintext tidak boleh tersimpan di catatan idempotency')

  // Rotate: replay tidak membuat key ketiga / mencabut lagi.
  const rotated = await call('POST', `/api/arkx-api/keys/${created.data.key.id}/rotate`, {
    token: partnerToken, body: {}, headers: { 'Idempotency-Key': 'rotate-1' },
  })
  assert.equal(rotated.status, 201)
  const rotateReplay = await call('POST', `/api/arkx-api/keys/${created.data.key.id}/rotate`, {
    token: partnerToken, body: {}, headers: { 'Idempotency-Key': 'rotate-1' },
  })
  assert.equal(rotateReplay.data.key.id, rotated.data.key.id)
  assert.equal(rotateReplay.data.key.apiKey, null)
  assert.equal(keyCount(), keysBefore + 2)

  // Top up: replay baris sama; cap 3 pending; replay tetap lolos cap.
  db.prepare("UPDATE arkx_api_topup SET status = 'rejected' WHERE partner_id = ? AND status = 'pending'").run(partnerId)
  const topup = await call('POST', '/api/arkx-api/topup', {
    token: partnerToken, body: { amount: 10000 }, headers: { 'Idempotency-Key': 'topup-1' },
  })
  assert.equal(topup.status, 201)
  const topupReplay = await call('POST', '/api/arkx-api/topup', {
    token: partnerToken, body: { amount: 10000 }, headers: { 'Idempotency-Key': 'topup-1' },
  })
  assert.equal(topupReplay.data.topup.id, topup.data.topup.id)
  assert.equal(topupReplay.data.idempotentReplay, true)
  await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 10000 } })
  await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 10000 } })
  const capped = await call('POST', '/api/arkx-api/topup', { token: partnerToken, body: { amount: 10000 } })
  assert.equal(capped.status, 429)
  assert.equal(capped.data.code, 'TOO_MANY_PENDING_TOPUPS')
  const replayAtCap = await call('POST', '/api/arkx-api/topup', {
    token: partnerToken, body: { amount: 10000 }, headers: { 'Idempotency-Key': 'topup-1' },
  })
  assert.equal(replayAtCap.status, 201)
  assert.equal(replayAtCap.data.topup.id, topup.data.topup.id)
  db.prepare("UPDATE arkx_api_topup SET status = 'rejected' WHERE partner_id = ? AND status = 'pending'").run(partnerId)

  // Paket: potong Rp25rb tepat sekali.
  db.prepare("UPDATE arkx_api_package SET expires_at = datetime('now', '-1 hour') WHERE partner_id = ?").run(partnerId)
  const beforePackage = await balanceNow()
  const bought = await call('POST', '/api/arkx-api/package/nexabot-unlimited', {
    token: partnerToken, body: {}, headers: { 'Idempotency-Key': 'package-1' },
  })
  assert.equal(bought.status, 201)
  const packageReplay = await call('POST', '/api/arkx-api/package/nexabot-unlimited', {
    token: partnerToken, body: {}, headers: { 'Idempotency-Key': 'package-1' },
  })
  assert.equal(packageReplay.data.nexabotPackage.expiresAt, bought.data.nexabotPackage.expiresAt)
  assert.equal(beforePackage - await balanceNow(), 25000)
  db.prepare("UPDATE arkx_api_package SET expires_at = datetime('now', '-1 hour') WHERE partner_id = ?").run(partnerId)

  // Admin adjust + grant/revoke: efek tepat sekali per kunci.
  const beforeAdjust = await balanceNow()
  const adjusted = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/balance-adjust`, {
    token: adminToken, body: { amount: 5000, reason: 'idem adjust' }, headers: { 'Idempotency-Key': 'adjust-1' },
  })
  const adjustReplay = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/balance-adjust`, {
    token: adminToken, body: { amount: 5000, reason: 'idem adjust' }, headers: { 'Idempotency-Key': 'adjust-1' },
  })
  assert.equal(adjustReplay.data.balance, adjusted.data.balance)
  assert.equal(await balanceNow(), beforeAdjust + 5000)

  const grantLedger = () => db.prepare(
    "SELECT COUNT(*) AS n FROM arkx_api_ledger WHERE partner_id = ? AND reason = 'package_grant'",
  ).get(partnerId).n
  const ledgerBefore = grantLedger()
  const granted = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/package`, {
    token: adminToken, body: { action: 'grant', days: 7 }, headers: { 'Idempotency-Key': 'grant-1' },
  })
  const grantReplay = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/package`, {
    token: adminToken, body: { action: 'grant', days: 7 }, headers: { 'Idempotency-Key': 'grant-1' },
  })
  assert.equal(grantReplay.data.nexabotPackage.expiresAt, granted.data.nexabotPackage.expiresAt)
  assert.equal(grantLedger(), ledgerBefore + 1)
  await call('POST', `/api/arkx-api/admin/partners/${partnerId}/package`, {
    token: adminToken, body: { action: 'revoke' }, headers: { 'Idempotency-Key': 'revoke-1' },
  })
  const revokeReplay = await call('POST', `/api/arkx-api/admin/partners/${partnerId}/package`, {
    token: adminToken, body: { action: 'revoke' }, headers: { 'Idempotency-Key': 'revoke-1' },
  })
  assert.equal(revokeReplay.data.idempotentReplay, true)
  assert.equal(grantLedger(), ledgerBefore + 2)
})

test('isolasi voice clone: clone orang lain ditolak sebelum charge, preset + clone sendiri boleh', async () => {
  const balanceNow = async () => (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  // Clone sendiri (baru) lalu pakai sebagai speaker.
  const clone = await call('POST', '/api/v1/video/generate', {
    apiKey,
    body: {
      model: 'nexabot_voice_clone', name: 'Brand Lagi', gender: 'female',
      audio: `data:audio/wav;base64,${Buffer.from('sample-audio').toString('base64')}`,
    },
  })
  assert.equal(clone.status, 202)
  assert.equal(clone.data.result.voice_id, 'clone-voice-123456')

  const before = await balanceNow()
  const own = await call('POST', '/api/v1/video/generate', {
    apiKey, body: { model: 'nexabot_elevenlabs', text: 'halo', speaker_id: 'clone-voice-123456' },
  })
  assert.equal(own.status, 202)
  assert.equal(before - await balanceNow(), 30)

  const beforeReject = await balanceNow()
  const other = await call('POST', '/api/v1/video/generate', {
    apiKey, body: { model: 'nexabot_elevenlabs', text: 'halo', speaker_id: 'clone-orang-lain' },
  })
  assert.equal(other.status, 403)
  assert.equal(other.data.code, 'VOICE_NOT_ALLOWED')
  assert.equal(await balanceNow(), beforeReject, 'tidak boleh ada charge untuk voice orang lain')

  const unknown = await call('POST', '/api/v1/video/generate', {
    apiKey, body: { model: 'nexabot_elevenlabs', text: 'halo', speaker_id: 'tidak-ada-voice-ini' },
  })
  assert.equal(unknown.status, 403)
  assert.equal(await balanceNow(), beforeReject)
})

test('submit ambiguous Dirghi/NexaBot: tetap processing tanpa refund, reaper refund tepat sekali', async () => {
  const balanceNow = async () => (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance
  const before = await balanceNow()
  upstreamMode = 'ambiguous500'
  const ambiguous = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  upstreamMode = 'success'
  assert.equal(ambiguous.status, 202)
  assert.equal(ambiguous.data.status, 'processing')
  assert.equal(ambiguous.data.code, 'SUBMIT_AMBIGUOUS')
  assert.ok(ambiguous.data.status_detail)
  assert.equal(ambiguous.data.refunded, false)
  assert.equal(before - await balanceNow(), 3000, 'charge ditahan, belum direfund')

  // Basi (crash-after-charge tanpa upstream id): status memicu reaper.
  db.prepare("UPDATE arkx_api_task SET created_at = datetime('now', '-3 hours') WHERE id = ?").run(ambiguous.data.task_id)
  const reaped = await call('GET', `/api/v1/video/status/${ambiguous.data.task_id}`, { apiKey })
  assert.equal(reaped.data.status, 'failed')
  assert.equal(reaped.data.refunded, true)
  assert.equal(await balanceNow(), before)
  assert.equal(reapStaleArkxApiTasks({ partnerId }).reaped, 0, 'refund tepat sekali')

  const beforeNb = await balanceNow()
  nexabotMode = 'ambiguous2xx'
  const ambiguousNb = await call('POST', '/api/v1/video/generate', {
    apiKey, body: { model: 'omni_flash', mode: 't2v', prompt: 'ambiguous' },
  })
  nexabotMode = 'success'
  assert.equal(ambiguousNb.status, 202)
  assert.equal(ambiguousNb.data.status, 'processing')
  assert.equal(ambiguousNb.data.refunded, false)
  assert.equal(beforeNb - await balanceNow(), 500)
  db.prepare("UPDATE arkx_api_task SET created_at = datetime('now', '-3 hours') WHERE id = ?").run(ambiguousNb.data.task_id)
  const result = reapStaleArkxApiTasks({ partnerId })
  assert.deepEqual(result.taskIds, [ambiguousNb.data.task_id])
  assert.equal(await balanceNow(), beforeNb)
})

test('completed_with_error, sukses tanpa URL sesudah grace, status tak dikenal', async () => {
  // Submit ambigu test sebelumnya menahan lane running-unknown 2 menit;
  // di sini lease itu dianggap sudah lewat.
  laneClaim.clearAllLanes()
  const balanceNow = async () => (await call('GET', '/api/v1/user/balance', { apiKey })).data.balance

  const beforeNb = await balanceNow()
  const omni = await call('POST', '/api/v1/video/generate', {
    apiKey, body: { model: 'omni_flash', mode: 't2v', prompt: 'cwe' },
  })
  assert.equal(omni.status, 202)
  nexabotStatus = 'completed_with_error'
  const cwe = await call('GET', `/api/v1/video/status/${omni.data.task_id}`, { apiKey })
  nexabotStatus = 'processing'
  assert.equal(cwe.data.status, 'failed')
  assert.equal(cwe.data.refunded, true)
  assert.equal(await balanceNow(), beforeNb)

  const beforeDirghi = await balanceNow()
  const motion = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  assert.equal(motion.status, 202)
  upstreamStatus = 'success_no_url'
  const grace = await call('GET', `/api/v1/video/status/${motion.data.task_id}`, { apiKey })
  assert.equal(grace.data.status, 'processing')
  assert.ok(grace.data.status_detail)
  db.prepare("UPDATE arkx_api_task SET created_at = datetime('now', '-31 minutes') WHERE id = ?").run(motion.data.task_id)
  const afterGrace = await call('GET', `/api/v1/video/status/${motion.data.task_id}`, { apiKey })
  assert.equal(afterGrace.data.status, 'failed')
  assert.equal(afterGrace.data.refunded, true)
  assert.equal(await balanceNow(), beforeDirghi)

  const unknownTask = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  upstreamStatus = 'unknown'
  const unknown = await call('GET', `/api/v1/video/status/${unknownTask.data.task_id}`, { apiKey })
  assert.equal(unknown.data.status, 'processing', 'status tak dikenal tetap processing sampai reaper')
  upstreamStatus = 'failed'
  const cleaned = await call('GET', `/api/v1/video/status/${unknownTask.data.task_id}`, { apiKey })
  upstreamStatus = 'processing'
  assert.equal(cleaned.data.status, 'failed')
})

test('reaper: task paket Rp0 basi gagal dan slot bebas, tepat sekali', async () => {
  const staleId = 'arkx_test_stale_package'
  db.prepare(
    `INSERT INTO arkx_api_task
       (id, partner_id, user_id, model, provider, status, charge_amount, charged, refunded, package_covered, created_at)
     VALUES (?, ?, 2, 'omni_flash', 'nexabot', 'processing', 0, 1, 0, 1, datetime('now', '-3 hours'))`,
  ).run(staleId, partnerId)
  const activeBefore = db.prepare(
    "SELECT COUNT(*) AS n FROM arkx_api_task WHERE partner_id = ? AND status = 'processing'",
  ).get(partnerId).n
  // Balance endpoint memicu reaper oportunistik partner ini.
  const after = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(after.data.active_tasks, activeBefore - 1)
  const row = db.prepare('SELECT status, refunded FROM arkx_api_task WHERE id = ?').get(staleId)
  assert.equal(row.status, 'failed')
  assert.equal(reapStaleArkxApiTasks({ partnerId }).reaped, 0)
})

test('segel: download reseller Nxbot dibersihkan watermark; docs memuat kode error aktual', () => {
  const route = fs.readFileSync(new URL('../server/routes/arkxApi.ts', import.meta.url), 'utf8')
  assert.match(route, /cleanVideoIfVideo/, 'download ARKX Nxbot harus melewati pembersih watermark')
  assert.match(route, /bacaBodyTerbatasArk/, 'download dibaca terbuffer dengan batas ukuran')
  const docs = fs.readFileSync(new URL('../src/pages/PortalDocs.tsx', import.meta.url), 'utf8')
  const sidebar = fs.readFileSync(new URL('../src/components/layout/Sidebar.tsx', import.meta.url), 'utf8')
  assert.ok(sidebar.includes('Portal Reseller'), 'menu admin harus memuat tautan Portal Reseller')
  assert.ok(sidebar.includes('https://arkxmotion-studio.win/portal'), 'tautan portal harus URL absolut (tab baru)')

  for (const needle of ['TASK_PROCESSING', 'TASK_FAILED', 'MODEL_UNAVAILABLE', 'SUBMIT_AMBIGUOUS', 'VOICE_NOT_ALLOWED', 'idempotent_replay', 'arkx-api-docs.txt', 'Unduh Dokumentasi (.txt)', 'Memperbarui katalog']) {
    assert.ok(docs.includes(needle), `docs kehilangan kode: ${needle}`)
  }
})

test('segel UI portal: form auth semantik, unduh bersih di dashboard, label dinamis', () => {
  const baca = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8')
  for (const rel of ['../src/pages/PortalLogin.tsx', '../src/pages/PortalRegister.tsx', '../src/pages/PortalForgotPassword.tsx', '../src/pages/PortalResetPassword.tsx']) {
    const s = baca(rel)
    assert.ok(s.includes('<form'), `${rel} harus memakai <form> agar Enter submit berfungsi`)
    assert.ok(!s.includes("e.key === 'Enter'"), `${rel} tidak boleh lagi memakai handler Enter manual`)
  }
  const dash = baca('../src/pages/PortalDashboard.tsx')
  assert.ok(dash.includes('downloadArkxTaskResult'), 'dashboard mengunduh lewat sesi portal')
  assert.ok(dash.includes('Unduh bersih'), 'tombol unduh hasil bersih ada di riwayat generate')
  assert.ok(dash.includes('me.nexabotPackage.days'), 'durasi paket dinamis dari server, bukan hardcode 7 hari')
  const layout = baca('../src/pages/PortalLayout.tsx')
  assert.ok(layout.includes('memberToken'), 'header portal mengenali sesi member')
})
