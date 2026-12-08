// ─── Test portal API reseller mandiri (akun terpisah dari member) ───────────
// DB temp terisolasi yang di-seed skema arkx_api_* LAMA (terikat user_id)
// untuk membuktikan migrasi, upstream di-stub — tidak ada request ke provider
// asli, tidak ada API key asli, tidak ada uang bergerak.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import Database from 'better-sqlite3'
import express from 'express'
import jwt from 'jsonwebtoken'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-portal-test-'))
const dbFile = path.join(tmpDir, 'test.db')
process.env.ARKXMOTION_DB_PATH = dbFile
const JWT_SECRET = 'portal-test-secret'
process.env.JWT_SECRET = JWT_SECRET
process.env.DIRGHI_BASE = 'http://upstream.test'
process.env.VELIANPAY_ENABLED = 'false'
delete process.env.VELIANPAY_API_KEY

// Seed skema lama sebelum db.ts dimuat: partner member + saldo 7000.
{
  const seed = new Database(dbFile)
  seed.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      approved INTEGER NOT NULL DEFAULT 0,
      plan TEXT NOT NULL DEFAULT 'free',
      pro_since DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO users (id, email, password, name, role, approved) VALUES
      (1, 'admin@test.local', 'x', 'Admin', 'admin', 1),
      (2, 'member@test.local', 'x', 'Member Lama', 'user', 1);
    CREATE TABLE arkx_api_partner (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL,
      platform_type TEXT NOT NULL DEFAULT '',
      estimated_renders_per_day TEXT NOT NULL DEFAULT '',
      platform_name TEXT NOT NULL DEFAULT '',
      platform_url TEXT NOT NULL DEFAULT '',
      pic_contact TEXT NOT NULL DEFAULT '',
      integration_plan TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'suspended')),
      admin_note TEXT NOT NULL DEFAULT '',
      reviewed_by INTEGER,
      reviewed_at DATETIME,
      concurrent_limit INTEGER NOT NULL DEFAULT 2,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    INSERT INTO arkx_api_partner (id, user_id, platform_type, estimated_renders_per_day, platform_name, platform_url, pic_contact, status)
      VALUES (1, 2, 'Bot Telegram', '10-50', 'Bot Member Lama', '@botlama', '@piclama', 'approved');
    CREATE TABLE arkx_api_key (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      partner_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      key_hash TEXT UNIQUE NOT NULL,
      prefix TEXT NOT NULL DEFAULT 'arkx-live-',
      last4 TEXT NOT NULL DEFAULT '',
      revoked_at DATETIME,
      last_used_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE TABLE arkx_api_balance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL,
      balance INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    INSERT INTO arkx_api_balance (user_id, balance) VALUES (2, 7000);
    CREATE TABLE arkx_api_topup (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      proof_note TEXT NOT NULL DEFAULT '',
      admin_note TEXT NOT NULL DEFAULT '',
      unique_code INTEGER,
      amount_total INTEGER,
      paid_amount INTEGER,
      paid_at DATETIME,
      pay_ref TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE TABLE arkx_api_task (
      id TEXT PRIMARY KEY,
      partner_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      api_key_id INTEGER,
      model TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processing' CHECK(status IN ('processing', 'success', 'failed')),
      upstream_task_id TEXT NOT NULL DEFAULT '',
      result_url TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      charge_amount INTEGER NOT NULL DEFAULT 0,
      charged INTEGER NOT NULL DEFAULT 0,
      refunded INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (partner_id) REFERENCES arkx_api_partner(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE TABLE arkx_api_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      partner_id INTEGER,
      task_id TEXT,
      topup_id INTEGER,
      delta INTEGER NOT NULL,
      balance_after INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL CHECK(reason IN ('topup', 'charge', 'refund')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
  `)
  seed.close()
}

const db = (await import('../server/db.js')).default as any
const arkxApiRoutes = (await import('../server/routes/arkxApi.js')).default
const { arkxApiExternalRoutes } = await import('../server/routes/arkxApi.js')
const authRoutes = (await import('../server/routes/auth.js')).default
const { approveTopupRef } = await import('../server/lib/qrisPayment.js')
const { resolveArkxClientIp } = await import('../server/lib/arkxApi.js')

const realFetch = globalThis.fetch
let upstreamCalls = 0
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url || input)
  if (url.startsWith('http://upstream.test/')) {
    upstreamCalls += 1
    return new Response(
      JSON.stringify({ success: true, status: 'processing', task_id: `up_${upstreamCalls}` }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }
  return realFetch(input, init)
}) as typeof fetch

const app = express()
app.use('/api/v1', arkxApiExternalRoutes)
app.use(express.json())
app.use('/api/arkx-api', arkxApiRoutes)
app.use('/api/auth', authRoutes)
let server: ReturnType<typeof app.listen>
let base = ''

const adminToken = jwt.sign({ id: 1, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)
const memberToken = jwt.sign({ id: 2, email: 'member@test.local', role: 'user' }, JWT_SECRET)

let portalToken = ''
let portalRefresh = ''
let portalPartnerId = 0
let apiKey = ''

before(async () => {
  db.prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('dirghi_master_api_key', 'test-operator-key')").run()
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

async function call(
  method: string,
  pathName: string,
  opts: { token?: string; apiKey?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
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
  return { status: res.status, data }
}

const registerBody = {
  username: 'reseller1',
  email: 'reseller1@test.local',
  password: 'password-portal-1',
  name: 'Reseller Satu',
  platformType: 'Bot Telegram',
  estimatedRendersPerDay: '50-200',
  platformName: 'Bot Reseller',
  platformUrl: '@botreseller',
  picContact: '@picreseller',
  integrationPlan: 'Motion control untuk pengguna bot',
}
const generateBody = {
  model: 'kling_2.6_std',
  image_url: 'https://example.com/foto.jpg',
  video_url: 'https://example.com/referensi.mp4',
  aspect_ratio: '9:16',
}

test('migrasi skema lama: partner member + saldo dipertahankan, wallet ke partner_id', async () => {
  const cols = db.prepare('PRAGMA table_info(arkx_api_partner)').all().map((c: any) => c.name)
  assert.ok(cols.includes('account_id'))
  const partner = db.prepare('SELECT * FROM arkx_api_partner WHERE id = 1').get()
  assert.equal(partner.user_id, 2)
  assert.equal(partner.account_id, null)
  assert.equal(partner.status, 'approved')
  assert.equal(partner.concurrent_limit, 12, 'partner lama 2 slot dinaikkan ke minimum 12 saat migrasi/init')
  const balance = db.prepare('SELECT * FROM arkx_api_balance WHERE partner_id = 1').get()
  assert.equal(balance.balance, 7000)
  assert.equal(balance.user_id, 2)

  // Partner member lama tetap bisa dashboard dengan sesi member.
  const me = await call('GET', '/api/arkx-api/me', { token: memberToken })
  assert.equal(me.status, 200)
  assert.equal(me.data.identity, 'member')
  assert.equal(me.data.balance, 7000)
  assert.equal(me.data.partner.platformName, 'Bot Member Lama')
})

test('register portal tanpa akun member: pending, belum bisa key/topup', async () => {
  const registered = await call('POST', '/api/arkx-api/portal/register', { body: registerBody })
  assert.equal(registered.status, 201)
  assert.equal(registered.data.account.username, 'reseller1')
  assert.equal(registered.data.partner.status, 'pending')
  assert.equal(registered.data.partner.concurrentLimit, 12, 'partner portal baru default 12 slot')
  assert.ok(registered.data.token)
  portalToken = registered.data.token
  portalRefresh = registered.data.refreshToken
  portalPartnerId = registered.data.partner.id

  // Tidak ada baris users yang dibuat untuk akun portal.
  const userRow = db.prepare('SELECT id FROM users WHERE email = ?').get(registerBody.email)
  assert.equal(userRow, undefined)
  const account = db.prepare('SELECT * FROM arkx_api_account WHERE username = ?').get('reseller1')
  assert.ok(account.password.startsWith('$2'), 'password harus hash bcrypt')
  assert.notEqual(account.password, registerBody.password)

  const me = await call('GET', '/api/arkx-api/me', { token: portalToken })
  assert.equal(me.status, 200)
  assert.equal(me.data.identity, 'portal')
  assert.equal(me.data.partner.status, 'pending')

  const key = await call('POST', '/api/arkx-api/keys', { token: portalToken, body: { name: 'bot' } })
  assert.equal(key.status, 403)
  assert.equal(key.data.code, 'PARTNER_PENDING')
  const topup = await call('POST', '/api/arkx-api/topup', { token: portalToken, body: { amount: 50000 } })
  assert.equal(topup.status, 403)
  const generate = await call('POST', '/api/v1/video/generate', { apiKey: 'arkx-live-belum-ada', body: generateBody })
  assert.equal(generate.status, 401)
  assert.equal(upstreamCalls, 0)
})

test('duplikat username/email ditolak', async () => {
  const dupUsername = await call('POST', '/api/arkx-api/portal/register', {
    body: { ...registerBody, email: 'lain@test.local' },
  })
  assert.equal(dupUsername.status, 409)
  const dupEmail = await call('POST', '/api/arkx-api/portal/register', {
    body: { ...registerBody, username: 'resellerlain' },
  })
  assert.equal(dupEmail.status, 409)
})

test('sesi portal tidak bisa masuk route member; login portal bekerja', async () => {
  const memberMe = await call('GET', '/api/auth/me', { token: portalToken })
  assert.equal(memberMe.status, 401)

  const wrong = await call('POST', '/api/arkx-api/portal/login', {
    body: { identifier: 'reseller1', password: 'salah-password' },
  })
  assert.equal(wrong.status, 401)

  const login = await call('POST', '/api/arkx-api/portal/login', {
    body: { identifier: 'reseller1@test.local', password: registerBody.password },
  })
  assert.equal(login.status, 200)
  portalToken = login.data.token
  portalRefresh = login.data.refreshToken

  const refreshed = await call('POST', '/api/arkx-api/portal/refresh', { body: { refreshToken: portalRefresh } })
  assert.equal(refreshed.status, 200)
  assert.ok(refreshed.data.token)
  // Refresh lama sudah dirotasi, tidak bisa dipakai lagi.
  const replay = await call('POST', '/api/arkx-api/portal/refresh', { body: { refreshToken: portalRefresh } })
  assert.equal(replay.status, 401)
  portalToken = refreshed.data.token
  portalRefresh = refreshed.data.refreshToken
})

test('admin melihat akun portal dan approve membuka key/topup/generate', async () => {
  const list = await call('GET', '/api/arkx-api/admin/partners?status=pending', { token: adminToken })
  assert.equal(list.status, 200)
  const row = list.data.partners.find((p: any) => p.id === portalPartnerId)
  assert.ok(row, 'partner portal harus muncul di admin')
  assert.equal(row.source, 'portal')
  assert.equal(row.account_username, 'reseller1')
  assert.equal(row.user_email, null)

  // Token portal tidak bisa jadi admin.
  const portalAdmin = await call('GET', '/api/arkx-api/admin/partners', { token: portalToken })
  assert.equal(portalAdmin.status, 401)

  const approved = await call('POST', `/api/arkx-api/admin/partners/${portalPartnerId}/approve`, {
    token: adminToken,
    body: { concurrentLimit: 2 },
  })
  assert.equal(approved.status, 200)
  assert.equal(approved.data.partner.status, 'approved')
  assert.equal(approved.data.partner.concurrentLimit, 12, 'admin set 2 harus di-clamp ke minimum 12')

  const created = await call('POST', '/api/arkx-api/keys', { token: portalToken, body: { name: 'bot' } })
  assert.equal(created.status, 201)
  apiKey = created.data.key.apiKey
  assert.ok(apiKey.startsWith('arkx-live-'))

  const tooSmall = await call('POST', '/api/arkx-api/topup', { token: portalToken, body: { amount: 50000 } })
  assert.equal(tooSmall.status, 400)
  const topup = await call('POST', '/api/arkx-api/topup', { token: portalToken, body: { amount: 150000 } })
  assert.equal(topup.status, 201)
  assert.equal(topup.data.creditAmount, 100000)
  assert.equal(topup.data.topup.partner_id, portalPartnerId)
  assert.equal(topup.data.topup.user_id, null)
  const auto = approveTopupRef('arkx_api_topup', topup.data.topup.id, topup.data.topup.amount_total, { source: 'test' } as any)
  assert.equal(auto.action, 'auto_approved')

  const balance = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(balance.status, 200)
  assert.equal(balance.data.balance, 100000, 'top up pertama portal 150rb kredit 100rb')

  const generated = await call('POST', '/api/v1/video/generate', { apiKey, body: generateBody })
  assert.equal(generated.status, 202)
  assert.equal(generated.data.charge_amount, 1500)
})

test('suspend akun portal memutus akses API', async () => {
  await call('POST', `/api/arkx-api/admin/partners/${portalPartnerId}/suspend`, { token: adminToken, body: {} })
  const balance = await call('GET', '/api/v1/user/balance', { apiKey })
  assert.equal(balance.status, 403)
  assert.equal(balance.data.code, 'PARTNER_SUSPENDED')
  const key = await call('POST', '/api/arkx-api/keys', { token: portalToken, body: {} })
  assert.equal(key.status, 403)
  const me = await call('GET', '/api/arkx-api/me', { token: portalToken })
  assert.equal(me.data.partner.status, 'suspended')
})

test('login throttling: 5 gagal lalu 429', async () => {
  const registered = await call('POST', '/api/arkx-api/portal/register', {
    body: { ...registerBody, username: 'reseller2', email: 'reseller2@test.local', platformName: 'Bot Dua' },
  })
  assert.equal(registered.status, 201)
  for (let i = 0; i < 5; i += 1) {
    const wrong = await call('POST', '/api/arkx-api/portal/login', {
      body: { identifier: 'reseller2', password: 'salah-terus' },
    })
    assert.equal(wrong.status, 401)
  }
  const blocked = await call('POST', '/api/arkx-api/portal/login', {
    body: { identifier: 'reseller2', password: registerBody.password },
  })
  assert.equal(blocked.status, 429)
})

test('client IP throttle: XFF entri terakhir hanya dari socket loopback/private', () => {
  // Di belakang nginx lokal: entri awal bisa dipalsukan, entri terakhir asli.
  assert.equal(resolveArkxClientIp('127.0.0.1', '1.2.3.4, 203.0.113.9'), '203.0.113.9')
  assert.equal(resolveArkxClientIp('::ffff:127.0.0.1', '1.2.3.4, 203.0.113.9'), '203.0.113.9')
  assert.equal(resolveArkxClientIp('172.17.0.1', '203.0.113.9'), '203.0.113.9')
  assert.equal(resolveArkxClientIp('192.168.1.1', '203.0.113.9'), '203.0.113.9')
  // Socket publik: XFF diabaikan total.
  assert.equal(resolveArkxClientIp('198.51.100.7', '1.2.3.4'), '198.51.100.7')
  // Tanpa socket / XFF rusak: jangan percaya header.
  assert.equal(resolveArkxClientIp('', '1.2.3.4'), 'unknown')
  assert.equal(resolveArkxClientIp('127.0.0.1', 'bukan-ip'), '127.0.0.1')
  assert.equal(resolveArkxClientIp('127.0.0.1', undefined), '127.0.0.1')
})

test('login throttling tidak bisa dihindari dengan memalsukan entri awal XFF', async () => {
  const registered = await call('POST', '/api/arkx-api/portal/register', {
    body: { ...registerBody, username: 'reseller3', email: 'reseller3@test.local', platformName: 'Bot Tiga' },
  })
  assert.equal(registered.status, 201)
  for (let i = 0; i < 5; i += 1) {
    const wrong = await call('POST', '/api/arkx-api/portal/login', {
      body: { identifier: 'reseller3', password: 'salah-terus' },
      headers: { 'X-Forwarded-For': `10.0.0.${i + 1}, 203.0.113.9` },
    })
    assert.equal(wrong.status, 401)
  }
  const blocked = await call('POST', '/api/arkx-api/portal/login', {
    body: { identifier: 'reseller3', password: registerBody.password },
    headers: { 'X-Forwarded-For': '9.9.9.9, 203.0.113.9' },
  })
  assert.equal(blocked.status, 429, 'entri XFF pertama yang berganti tidak mereset throttle')
  const otherIp = await call('POST', '/api/arkx-api/portal/login', {
    body: { identifier: 'reseller3', password: registerBody.password },
    headers: { 'X-Forwarded-For': '9.9.9.9, 203.0.113.10' },
  })
  assert.equal(otherIp.status, 200)
})

test('lupa password portal: token hash, reset mengganti password dan mencabut sesi', async () => {
  const registered = await call('POST', '/api/arkx-api/portal/register', {
    body: { ...registerBody, username: 'reseller4', email: 'reseller4@test.local', platformName: 'Bot Empat' },
    headers: { 'X-Forwarded-For': '203.0.113.44' },
  })
  assert.equal(registered.status, 201)
  const refreshLama = registered.data.refreshToken
  assert.ok(refreshLama)

  // Email tak dikenal: respons sama, tidak membocorkan keberadaan akun.
  const unknown = await call('POST', '/api/arkx-api/portal/forgot-password', {
    body: { email: 'tidak-ada@test.local' },
  })
  assert.equal(unknown.status, 200)
  assert.equal(unknown.data.success, true)

  const forgot = await call('POST', '/api/arkx-api/portal/forgot-password', {
    body: { email: 'reseller4@test.local' },
  })
  assert.equal(forgot.status, 200)
  const row = db.prepare('SELECT reset_token_hash, reset_expires FROM arkx_api_account WHERE email = ?')
    .get('reseller4@test.local') as any
  assert.ok(row.reset_token_hash, 'hash token reset tersimpan')
  assert.ok(new Date(row.reset_expires).getTime() > Date.now(), 'token belum kedaluwarsa')

  // Token salah ditolak.
  const wrong = await call('POST', '/api/arkx-api/portal/reset-password', {
    body: { token: 'token-salah', password: 'password-baru-123' },
  })
  assert.equal(wrong.status, 400)

  // Pasang token yang diketahui hash-nya untuk menguji jalur sukses.
  const crypto = await import('node:crypto')
  const knownToken = 'token-reset-uji-portal'
  db.prepare('UPDATE arkx_api_account SET reset_token_hash = ? WHERE email = ?')
    .run(crypto.createHash('sha256').update(knownToken, 'utf8').digest('hex'), 'reseller4@test.local')
  const reset = await call('POST', '/api/arkx-api/portal/reset-password', {
    body: { token: knownToken, password: 'password-baru-123' },
  })
  assert.equal(reset.status, 200)

  // Password lama gagal, password baru berhasil, refresh lama dicabut.
  const oldLogin = await call('POST', '/api/arkx-api/portal/login', {
    body: { identifier: 'reseller4', password: registerBody.password },
  })
  assert.equal(oldLogin.status, 401)
  const newLogin = await call('POST', '/api/arkx-api/portal/login', {
    body: { identifier: 'reseller4', password: 'password-baru-123' },
  })
  assert.equal(newLogin.status, 200)
  const refresh = await call('POST', '/api/arkx-api/portal/refresh', {
    body: { refreshToken: refreshLama },
  })
  assert.equal(refresh.status, 401, 'refresh token lama harus dicabut setelah reset')
})
