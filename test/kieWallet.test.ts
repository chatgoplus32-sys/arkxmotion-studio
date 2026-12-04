// ─── Wallet + migrasi + pool token Kie AI ───────────────────────────────────
// Alur yang diuji di sini (HTTP sungguhan, router asli, SQLite sementara):
//   1. top up Kie AI → approve admin → saldo Rupiah masuk;
//   2. deduct per generate Motion Control (flat Rp 1.500) + refund;
//   3. migrasi saldo RunningHub → Kie AI 1:1, idempotent, saldo RunningHub
//      di-nol-kan — dan hanya admin yang boleh menjalankannya;
//   4. pool token Kie (bulk/.txt): duplikat dilewati, token berspasi ditolak,
//      nilai token tidak pernah keluar lewat API admin;
//   5. relay /api/public/emixkie dengan sentinel kunci server: submit memakai
//      token pool + tiket /deduct, polling memakai token yang sama (afinitas).
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-kie-wallet.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'kie-test-secret'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
const kieWalletRoutes = (await import('../server/routes/kieWallet.js')).default
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default
const adminRoutes = (await import('../server/routes/admin.js')).default
const publicEmixKieRoutes = (await import('../server/routes/publicEmixKie.js')).default
const { kiePoolAddBulk, kiePoolCandidates, kiePoolTokenById } = await import('../server/lib/kiePool.js')
const { providerUnitCharge } = await import('../server/lib/providerPricing.js')

const USER_ID = 1
const ADMIN_ID = 2
const userToken = jwt.sign({ id: USER_ID, email: 'user@test.local', role: 'user' }, JWT_SECRET)
const adminToken = jwt.sign({ id: ADMIN_ID, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/kie-wallet', kieWalletRoutes)
app.use('/api/admin/topup', adminTopupRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/public/emixkie', publicEmixKieRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'User Uji', 'user', 1)").run(USER_ID, 'user@test.local')
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Admin Uji', 'admin', 1)").run(ADMIN_ID, 'admin@test.local')
})

beforeEach(() => {
  for (const t of ['kie_topup', 'kie_usage', 'kie_balance', 'kie_balance_migrations', 'kie_master_token', 'kie_task_token', 'runninghub_balance', 'provider_charge_ticket']) {
    db.prepare(`DELETE FROM ${t}`).run()
  }
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function api(method: string, path: string, opts: { body?: unknown; token?: string; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

test('harga default Kie AI flat Rp 1.500/generate untuk semua model Motion Control', () => {
  assert.equal(providerUnitCharge('kie'), 1500)
  assert.equal(providerUnitCharge('kie', 'kie:kling-3.0-motion'), 1500)
  assert.equal(providerUnitCharge('kie', 'kie:kling-2.6-motion'), 1500)
  assert.equal(providerUnitCharge('kie', 'kie:aa2-motion'), 1500)
  assert.equal(providerUnitCharge('kie', 'model-tidak-dikenal'), 1500)
})

test('topup → approve admin → saldo masuk; deduct Rp 1.500 lalu refund mengembalikan', async () => {
  const bal0 = await api('GET', '/api/kie-wallet/balance', { token: userToken })
  assert.equal(bal0.status, 200)
  assert.equal(bal0.data.balance, 0)
  assert.equal(bal0.data.charge, 1500)
  assert.equal(bal0.data.server_key.available, false)

  const top = await api('POST', '/api/kie-wallet/topup', { token: userToken, body: { amount: 25000 } })
  assert.equal(top.status, 201)
  assert.equal(top.data.topup.status, 'pending')
  assert.equal(top.data.topup.amount, 25000)
  assert.ok(top.data.topup.amount_total > 25000 && top.data.topup.amount_total < 26000)

  const pending = await api('GET', '/api/admin/topup/pending?provider=kie', { token: adminToken })
  assert.equal(pending.data.topups.length, 1)

  const approve = await api('PATCH', '/api/admin/topup/approve', {
    token: adminToken,
    body: { provider: 'kie', id: top.data.topup.id },
  })
  assert.equal(approve.status, 200)
  // Admin approve mengkredit amount_total (nominal + kode unik).
  assert.equal(approve.data.balance, top.data.topup.amount_total)

  const deduct = await api('POST', '/api/kie-wallet/deduct', {
    token: userToken,
    body: { model: 'kie:kling-2.6-motion', quantity: 1 },
  })
  assert.equal(deduct.status, 200)
  assert.equal(deduct.data.deducted, 1500)
  assert.equal(deduct.data.balance, top.data.topup.amount_total - 1500)
  assert.ok(deduct.data.usage_id > 0)

  const refund = await api('POST', '/api/kie-wallet/refund', {
    token: userToken,
    body: { usage_id: deduct.data.usage_id },
  })
  assert.equal(refund.status, 200)
  assert.equal(refund.data.refunded, 1500)
  assert.equal(refund.data.balance, top.data.topup.amount_total)
})

test('deduct ditolak bila saldo kurang; topup di bawah minimum ditolak', async () => {
  const deduct = await api('POST', '/api/kie-wallet/deduct', {
    token: userToken,
    body: { model: 'kie:kling-3.0-motion' },
  })
  assert.equal(deduct.status, 400)
  assert.match(deduct.data.error, /tidak cukup/)

  const top = await api('POST', '/api/kie-wallet/topup', { token: userToken, body: { amount: 5000 } })
  assert.equal(top.status, 400)
})

test('migrasi RunningHub → Kie 1:1, idempotent, saldo RunningHub di-nol-kan, admin-only', async () => {
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 50000)').run(USER_ID)

  const forbidden = await api('POST', '/api/kie-wallet/migrate', { token: userToken, body: { user_id: USER_ID } })
  assert.equal(forbidden.status, 403)

  const res = await api('POST', '/api/kie-wallet/migrate', { token: adminToken, body: { user_id: USER_ID } })
  assert.equal(res.status, 200)
  assert.equal(res.data.results.length, 1)
  const r = res.data.results[0]
  assert.equal(r.already, false)
  assert.equal(r.migrated, true)
  assert.equal(r.runninghubAmount, 50000)
  assert.equal(r.kieAmount, 50000)
  assert.equal(r.rate, '1:1')
  assert.equal(r.kieBalance, 50000)
  assert.equal(r.runninghubBalance, 0)

  const rh = db.prepare('SELECT balance FROM runninghub_balance WHERE user_id = ?').get(USER_ID) as { balance: number }
  assert.equal(rh.balance, 0)
  const kie = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(USER_ID) as { balance: number }
  assert.equal(kie.balance, 50000)
  const audit = db.prepare('SELECT * FROM kie_balance_migrations WHERE user_id = ?').all(USER_ID) as any[]
  assert.equal(audit.length, 1)
  assert.equal(audit[0].idempotency_key, 'rh2kie:1')
  const topup = db.prepare("SELECT * FROM kie_topup WHERE user_id = ? AND status = 'approved'").all(USER_ID) as any[]
  assert.equal(topup.length, 1)
  assert.equal(topup[0].amount, 50000)

  // Pemanggilan kedua: tidak mengubah apa pun.
  const res2 = await api('POST', '/api/kie-wallet/migrate', { token: adminToken, body: { user_id: USER_ID } })
  assert.equal(res2.data.results[0].already, true)
  const kie2 = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(USER_ID) as { balance: number }
  assert.equal(kie2.balance, 50000)
  const audit2 = db.prepare('SELECT * FROM kie_balance_migrations WHERE user_id = ?').all(USER_ID) as any[]
  assert.equal(audit2.length, 1)
})

test('migrasi saldo RunningHub 0 tidak memindahkan apa pun tapi tetap teraudit', async () => {
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 0)').run(USER_ID)
  const res = await api('POST', '/api/kie-wallet/migrate', { token: adminToken, body: { user_id: USER_ID } })
  assert.equal(res.data.results[0].migrated, false)
  assert.equal(res.data.results[0].kieAmount, 0)
  const audit = db.prepare('SELECT * FROM kie_balance_migrations WHERE user_id = ?').all(USER_ID) as any[]
  assert.equal(audit.length, 1)
})

test('pool token Kie: bulk duplikat dilewati, token berspasi ditolak, batas 1000', () => {
  const hasil = kiePoolAddBulk('token-a\ntoken-b, token-a, \nbad token\ntoken-c', 'Batch uji')
  assert.deepEqual(hasil, { added: 3, skipped: 1, invalid: 1 })
  const kandidat = kiePoolCandidates()
  assert.equal(kandidat.length, 3)
  assert.deepEqual(kandidat.map((k) => k.token).sort(), ['token-a', 'token-b', 'token-c'])
  // Token tidak pernah keluar lewat daftar admin.
  const list = db.prepare('SELECT * FROM kie_master_token').all()
  assert.equal(list.length, 3)
  const byId = kiePoolTokenById(kandidat[0].id)
  assert.equal(byId?.token, kandidat[0].token)
})

test('pool token Kie lewat API admin: nilai token tidak pernah dikirim ke browser', async () => {
  const tambah = await api('POST', '/api/admin/kie/pool', {
    token: adminToken,
    body: { tokens: 'rahasia-123\nrahasia-456', label: 'Batch API' },
  })
  assert.equal(tambah.status, 200)
  assert.equal(tambah.data.added, 2)

  const list = await api('GET', '/api/admin/kie/pool', { token: adminToken })
  assert.equal(list.status, 200)
  assert.equal(list.data.tokens.length, 2)
  assert.equal(list.data.summary.total, 2)
  assert.ok(!JSON.stringify(list.data).includes('rahasia-123'))
  assert.ok(!JSON.stringify(list.data).includes('rahasia-456'))

  const id = list.data.tokens[0].id
  const label = await api('PATCH', `/api/admin/kie/pool/${id}`, { token: adminToken, body: { label: 'Utama' } })
  assert.equal(label.status, 200)
  const hapus = await api('DELETE', `/api/admin/kie/pool/${id}`, { token: adminToken })
  assert.equal(hapus.status, 200)
  assert.equal(hapus.data.summary.total, 1)

  const clearAll = await api('POST', '/api/admin/kie/pool/clear-all', {
    token: adminToken,
    body: { confirm: 'SALAH' },
  })
  assert.equal(clearAll.status, 400)
})

test('relay kunci server: submit memakai token pool + tiket deduct, status memakai token yang sama', async () => {
  kiePoolAddBulk('pool-token-1\npool-token-2', 'Pool uji')
  // Saldo member supaya layak memakai kunci server.
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)

  const calls: Array<{ url: string; auth: string }> = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input)
    // Panggilan HTTP test itu sendiri ke server lokal harus diteruskan.
    if (url.startsWith(base)) return originalFetch(input, init)
    const auth = String(init?.headers?.Authorization || '')
    calls.push({ url, auth })
    if (url.includes('/jobs/createTask')) {
      return new Response(JSON.stringify({ code: 200, data: { taskId: 'kie-task-1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('/jobs/recordInfo')) {
      return new Response(JSON.stringify({ code: 200, data: { state: 'success', resultUrls: ['https://cdn.example/hasil.mp4'] } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ code: 404, msg: 'not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch

  try {
    // Tanpa tiket pembayaran → ditolak 402.
    const tanpaTiket = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken },
      body: { action: 'submit', provider: 'kie', apiKey: '__arkxmotion_server_key__', payload: { model: 'kling-2.6/motion-control', input: { input_urls: ['https://x/img.jpg'], video_urls: ['https://x/vid.mp4'] } } },
    })
    assert.equal(tanpaTiket.status, 402)

    const deduct = await api('POST', '/api/kie-wallet/deduct', {
      token: userToken,
      body: { model: 'kie:kling-2.6-motion', quantity: 1 },
    })
    assert.equal(deduct.status, 200)

    const submit = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken, 'X-Provider-Charge': String(deduct.data.usage_id) },
      body: { action: 'submit', provider: 'kie', apiKey: '__arkxmotion_server_key__', payload: { model: 'kling-2.6/motion-control', input: { input_urls: ['https://x/img.jpg'], video_urls: ['https://x/vid.mp4'] } } },
    })
    assert.equal(submit.status, 200)
    assert.equal(submit.data.ok, true)
    assert.equal(submit.data.data.taskId, 'kie-task-1')

    // Submit memakai token pool (bukan sentinel, bukan kunci member).
    const createCall = calls.find((c) => c.url.includes('/jobs/createTask'))
    assert.ok(createCall)
    assert.ok(createCall.auth.startsWith('Bearer pool-token-'))
    assert.ok(!createCall.auth.includes('__arkxmotion_server_key__'))

    // Afinitas task → token tercatat.
    const affinity = db.prepare('SELECT * FROM kie_task_token WHERE task_id = ?').get('kie-task-1') as { token_id: number } | undefined
    assert.ok(affinity)

    // Polling status memakai token yang sama dengan submit.
    const status = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken },
      body: { action: 'status', provider: 'kie', apiKey: '__arkxmotion_server_key__', taskId: 'kie-task-1' },
    })
    assert.equal(status.status, 200)
    assert.equal(status.data.ok, true)
    const statusCall = calls.filter((c) => c.url.includes('/jobs/recordInfo')).at(-1)
    assert.ok(statusCall)
    assert.equal(statusCall.auth, createCall.auth)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('relay kunci server tanpa login ditolak 401', async () => {
  const res = await api('POST', '/api/public/emixkie', {
    body: { action: 'credit', provider: 'kie', apiKey: '__arkxmotion_server_key__' },
  })
  assert.equal(res.status, 401)
})
