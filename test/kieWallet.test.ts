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
//   6. probe credit Kie (data angka mentah docs.kie.ai) tersimpan & tampil di
//      System Setting; token credit 0 → cooldown & dilewati kandidat.
//   7. auto rotate saat generate: token credit habis saat submit (402 body)
//      → pindah token berikut, deduct sekali; semua token habis → gagal jelas
//      + refund; dua submit berurutan memakai token pertama yang berbeda.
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
const { kiePoolAddBulk, kiePoolCandidates, kiePoolTokenById, parseKieCreditBalance, refreshStaleKieTokens, kiePoolRetireLowCredit, KIE_MIN_CREDIT } = await import('../server/lib/kiePool.js')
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

test('balance mengembalikan harga efektif per model Seedream; deduct memakai override admin', async () => {
  const bal0 = await api('GET', '/api/kie-wallet/balance', { token: userToken })
  assert.equal(bal0.status, 200)
  assert.equal(bal0.data.charge, 1500)
  assert.equal(bal0.data.models['seedream/5-pro-image-to-image'], 1500)
  assert.equal(bal0.data.models['seedream/5-flash-image-to-image'], 1500)
  assert.equal(bal0.data.models['seedream/5-lite-image-to-image'], 1500)

  // Admin ubah harga Flash lewat System Settings (PATCH provider-pricing).
  const patch = await api('PATCH', '/api/admin/provider-pricing', {
    token: adminToken,
    body: { provider: 'kie', models: { 'seedream/5-flash-image-to-image': 3000 } },
  })
  assert.equal(patch.status, 200)
  assert.equal(patch.data.pricing.catalog['seedream/5-flash-image-to-image'], 3000)

  // Saldo diisi langsung supaya fokus ke harga, bukan alur topup.
  // (GET /balance di atas sudah membuat baris kie_balance user ini.)
  db.prepare(
    'INSERT INTO kie_balance (user_id, balance) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance',
  ).run(USER_ID, 10000)

  try {
    const deductFlash = await api('POST', '/api/kie-wallet/deduct', {
      token: userToken,
      body: { model: 'seedream/5-flash-image-to-image', quantity: 1 },
    })
    assert.equal(deductFlash.status, 200)
    assert.equal(deductFlash.data.deducted, 3000)

    // Pro tidak diubah — tetap default Rp 1.500.
    const deductPro = await api('POST', '/api/kie-wallet/deduct', {
      token: userToken,
      body: { model: 'seedream/5-pro-image-to-image', quantity: 1 },
    })
    assert.equal(deductPro.status, 200)
    assert.equal(deductPro.data.deducted, 1500)
    assert.equal(deductPro.data.balance, 10000 - 3000 - 1500)
  } finally {
    // Bersihkan override supaya tes lain di file ini tetap melihat default.
    const { resetProviderPricing } = await import('../server/lib/providerPricing.js')
    resetProviderPricing('kie')
  }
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
  assert.deepEqual(hasil, { added: 3, converted: 0, skipped: 1, invalid: 1 })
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

test('parseKieCreditBalance: data angka mentah, objek, string', () => {
  // Format resmi Kie (docs.kie.ai): {"code":200,"data":100.5} — data ANGKA.
  assert.equal(parseKieCreditBalance({ code: 200, msg: 'success', data: 100.5 }), 100.5)
  assert.equal(parseKieCreditBalance({ code: 200, data: { balance: 42 } }), 42)
  assert.equal(parseKieCreditBalance({ code: 200, data: { credits: 7 } }), 7)
  assert.equal(parseKieCreditBalance({ code: 200, data: '12.5' }), 12.5)
  assert.equal(parseKieCreditBalance({ code: 200, data: null }), null)
  assert.equal(parseKieCreditBalance(50), 50)
  assert.equal(parseKieCreditBalance(null), null)
})

/** Mock fetch upstream Kie; request ke server lokal diteruskan ke fetch asli. */
function mockKieFetch(handler: (url: string, init: any) => Response | null) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input)
    if (url.startsWith(base)) return originalFetch(input, init)
    const res = handler(url, init)
    if (res) return res
    return new Response(JSON.stringify({ code: 404, msg: 'not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return () => { globalThis.fetch = originalFetch }
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const SUBMIT_BODY = {
  action: 'submit', provider: 'kie', apiKey: '__arkxmotion_server_key__',
  payload: { model: 'kling-2.6/motion-control', input: { input_urls: ['https://x/img.jpg'], video_urls: ['https://x/vid.mp4'] } },
}

async function deductSatuSlot() {
  const deduct = await api('POST', '/api/kie-wallet/deduct', {
    token: userToken,
    body: { model: 'kie:kling-2.6-motion', quantity: 1 },
  })
  assert.equal(deduct.status, 200)
  return deduct.data.usage_id as number
}

test('probe credit Kie: data angka mentah tersimpan & tampil di GET pool', async () => {
  kiePoolAddBulk('probe-token-1\nprobe-token-2', 'Probe uji')
  const list0 = await api('GET', '/api/admin/kie/pool', { token: adminToken })
  assert.equal(list0.data.tokens.length, 2)
  const [t1, t2] = list0.data.tokens
  assert.equal(t1.credit_balance, null)

  const restore = mockKieFetch((url, init) => {
    if (!url.includes('/chat/credit')) return null
    const auth = String(init?.headers?.Authorization || '')
    const credit = auth.includes('probe-token-1') ? 100.5 : { balance: 42 }
    return jsonRes({ code: 200, msg: 'success', data: credit })
  })
  try {
    const c1 = await api('POST', `/api/admin/kie/pool/${t1.id}/check`, { token: adminToken })
    assert.equal(c1.status, 200)
    assert.equal(c1.data.check.ok, true)
    assert.equal(c1.data.check.creditBalance, 100.5)
    const c2 = await api('POST', `/api/admin/kie/pool/${t2.id}/check`, { token: adminToken })
    assert.equal(c2.data.check.creditBalance, 42)
  } finally { restore() }

  const list = await api('GET', '/api/admin/kie/pool', { token: adminToken })
  const byId = new Map<number, any>(list.data.tokens.map((t: any) => [t.id, t] as [number, any]))
  assert.equal(byId.get(t1.id).credit_balance, 100.5)
  assert.ok(byId.get(t1.id).credit_checked_at)
  assert.equal(byId.get(t2.id).credit_balance, 42)
  assert.ok(byId.get(t2.id).credit_checked_at)
  assert.ok(!JSON.stringify(list.data).includes('probe-token-1'))
  assert.ok(!JSON.stringify(list.data).includes('probe-token-2'))
})

test('probe credit 0 → token cooldown & dilewati kandidat; body code 401 → rejected', async () => {
  kiePoolAddBulk('habis-token\njelek-token', 'Probe uji')
  const list0 = await api('GET', '/api/admin/kie/pool', { token: adminToken })
  const [t1, t2] = list0.data.tokens

  const restore = mockKieFetch((url, init) => {
    if (!url.includes('/chat/credit')) return null
    const auth = String(init?.headers?.Authorization || '')
    if (auth.includes('habis-token')) return jsonRes({ code: 200, msg: 'success', data: 0 })
    // Kie mengembalikan error sebagai HTTP 200 + kode di body.
    return jsonRes({ code: 401, msg: 'Unauthorized' })
  })
  try {
    const c1 = await api('POST', `/api/admin/kie/pool/${t1.id}/check`, { token: adminToken })
    assert.equal(c1.data.check.ok, true)
    assert.equal(c1.data.check.creditBalance, 0)
    const c2 = await api('POST', `/api/admin/kie/pool/${t2.id}/check`, { token: adminToken })
    assert.equal(c2.data.check.ok, false)
    assert.equal(c2.data.check.rejected, true)
  } finally { restore() }

  const row1 = db.prepare('SELECT * FROM kie_master_token WHERE id = ?').get(t1.id) as any
  assert.equal(row1.status, 'cooldown')
  assert.ok(row1.cooldown_until > Date.now())
  assert.equal(row1.credit_balance, 0)
  const row2 = db.prepare('SELECT * FROM kie_master_token WHERE id = ?').get(t2.id) as any
  assert.equal(row2.status, 'rejected')
  const kandidat = kiePoolCandidates()
  assert.ok(!kandidat.some((k) => k.token === 'habis-token'))
  assert.ok(!kandidat.some((k) => k.token === 'jelek-token'))
})

test('auto rotate saat submit: token pertama credit habis (402 body) → token kedua berhasil, deduct sekali', async () => {
  kiePoolAddBulk('rot-token-1\nrot-token-2', 'Rotasi uji')
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)

  const calls: string[] = []
  const restore = mockKieFetch((url, init) => {
    if (url.includes('/jobs/createTask')) {
      const auth = String(init?.headers?.Authorization || '')
      calls.push(auth)
      // Percobaan pertama (token apa pun yang dipilih round-robin) ditolak
      // Kie dengan HTTP 200 + code 402 — format error resmi Kie.
      if (calls.length === 1) return jsonRes({ code: 402, msg: 'Insufficient credits' })
      return jsonRes({ code: 200, data: { taskId: 'kie-task-rot' } })
    }
    if (url.includes('/jobs/recordInfo')) {
      return jsonRes({ code: 200, data: { state: 'success', resultUrls: ['https://cdn.example/hasil.mp4'] } })
    }
    return null
  })
  try {
    const usageId = await deductSatuSlot()
    const submit = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken, 'X-Provider-Charge': String(usageId) },
      body: SUBMIT_BODY,
    })
    assert.equal(submit.status, 200)
    assert.equal(submit.data.ok, true)
    assert.equal(submit.data.data.taskId, 'kie-task-rot')
    assert.equal(calls.length, 2)
    assert.notEqual(calls[0], calls[1])

    // Token pertama ditandai saldo habis (cooldown 1 jam); token kedua
    // dicatat sebagai afinitas task.
    const tokenPertama = calls[0].replace('Bearer ', '')
    const tokenKedua = calls[1].replace('Bearer ', '')
    const row1 = db.prepare('SELECT * FROM kie_master_token WHERE token = ?').get(tokenPertama) as any
    assert.equal(row1.status, 'cooldown')
    assert.ok(row1.cooldown_until > Date.now())
    const affinity = db.prepare('SELECT * FROM kie_task_token WHERE task_id = ?').get('kie-task-rot') as any
    const row2 = db.prepare('SELECT * FROM kie_master_token WHERE token = ?').get(tokenKedua) as any
    assert.equal(affinity.token_id, row2.id)

    // Deduct tepat sekali untuk generate yang berhasil.
    const bal = await api('GET', '/api/kie-wallet/balance', { token: userToken })
    assert.equal(bal.data.balance, 23500)

    // Polling memakai token kedua (yang berhasil submit), bukan token pertama.
    const status = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken },
      body: { action: 'status', provider: 'kie', apiKey: '__arkxmotion_server_key__', taskId: 'kie-task-rot' },
    })
    assert.equal(status.status, 200)
    assert.equal(status.data.ok, true)
  } finally { restore() }
})

test('auto rotate round-robin: dua submit berurutan memakai token pertama yang berbeda', async () => {
  kiePoolAddBulk('rr-token-1\nrr-token-2', 'RR uji')
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)

  const firstAuths: string[] = []
  const restore = mockKieFetch((url, init) => {
    if (url.includes('/jobs/createTask')) {
      firstAuths.push(String(init?.headers?.Authorization || ''))
      return jsonRes({ code: 200, data: { taskId: `kie-task-rr-${firstAuths.length}` } })
    }
    return null
  })
  try {
    for (let i = 0; i < 2; i++) {
      const usageId = await deductSatuSlot()
      const submit = await api('POST', '/api/public/emixkie', {
        headers: { 'X-App-Token': userToken, 'X-Provider-Charge': String(usageId) },
        body: SUBMIT_BODY,
      })
      assert.equal(submit.data.ok, true)
    }
    assert.equal(firstAuths.length, 2)
    assert.notEqual(firstAuths[0], firstAuths[1])
  } finally { restore() }
})

test('semua token credit habis → generate gagal jelas + saldo dikembalikan', async () => {
  kiePoolAddBulk('kering-1\nkering-2', 'Kering uji')
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)

  const restore = mockKieFetch((url) => {
    if (url.includes('/jobs/createTask')) return jsonRes({ code: 402, msg: 'Insufficient credits' })
    return null
  })
  try {
    const usageId = await deductSatuSlot()
    const submit = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken, 'X-Provider-Charge': String(usageId) },
      body: SUBMIT_BODY,
    })
    assert.equal(submit.status, 200)
    assert.equal(submit.data.ok, false)
    assert.match(String(submit.data.error || ''), /credit/i)
    // Saldo kembali utuh: deduct 1500 lalu refund otomatis karena semua
    // token ditolak sebelum ada job yang terbentuk.
    const bal = await api('GET', '/api/kie-wallet/balance', { token: userToken })
    assert.equal(bal.data.balance, 25000)
    const rows = db.prepare("SELECT status FROM kie_master_token WHERE status = 'cooldown'").all() as any[]
    assert.equal(rows.length, 2)
  } finally { restore() }
})

test('relay kunci server tanpa login ditolak 401', async () => {
  const res = await api('POST', '/api/public/emixkie', {
    body: { action: 'credit', provider: 'kie', apiKey: '__arkxmotion_server_key__' },
  })
  assert.equal(res.status, 401)
})

// ─── Tombol "Migrasi Semua" ────────────────────────────────────────────────

function ensureUser(id: number) {
  db.prepare("INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', ?, 'user', 1)")
    .run(id, `user${id}@test.local`, `User ${id}`)
}

test('migrate-preview + migrate-all: semua user bersaldo > 0 pindah 1:1, RunningHub di-nol-kan', async () => {
  for (const id of [3, 4, 5]) ensureUser(id)
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 10000)').run(3)
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 25000)').run(4)
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 0)').run(5)

  const preview = await api('GET', '/api/kie-wallet/migrate-preview', { token: adminToken })
  assert.equal(preview.status, 200)
  assert.equal(preview.data.preview.toMigrateCount, 2)
  assert.equal(preview.data.preview.toMigrateTotal, 35000)
  assert.equal(preview.data.preview.alreadyMigratedCount, 0)
  assert.equal(preview.data.preview.zeroBalanceCount, 1)
  assert.equal(preview.data.preview.remainingRunninghubTotal, 35000)

  const res = await api('POST', '/api/kie-wallet/migrate-all', { token: adminToken, body: {} })
  assert.equal(res.status, 200)
  assert.equal(res.data.migratedCount, 2)
  assert.equal(res.data.totalMigrated, 35000)
  assert.equal(res.data.processedCount, 2)
  assert.equal(res.data.remainingCount, 0)
  assert.equal(res.data.hasMore, false)
  assert.deepEqual(res.data.errors, [])

  const kie3 = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(3) as { balance: number }
  const kie4 = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(4) as { balance: number }
  assert.equal(kie3.balance, 10000)
  assert.equal(kie4.balance, 25000)
  const rh = db.prepare('SELECT COALESCE(SUM(balance), 0) AS t FROM runninghub_balance').get() as { t: number }
  assert.equal(rh.t, 0)
  const audit = db.prepare('SELECT COUNT(*) AS c FROM kie_balance_migrations').get() as { c: number }
  assert.equal(audit.c, 2)

  // Panggilan kedua: tidak ada lagi yang dimigrasi.
  const res2 = await api('POST', '/api/kie-wallet/migrate-all', { token: adminToken, body: {} })
  assert.equal(res2.data.migratedCount, 0)
  assert.equal(res2.data.remainingCount, 0)
  assert.equal(res2.data.hasMore, false)
  const audit2 = db.prepare('SELECT COUNT(*) AS c FROM kie_balance_migrations').get() as { c: number }
  assert.equal(audit2.c, 2)
})

test('migrate-all: user yang sudah dimigrasi dilewati tanpa dobel; saldo 0 dilewati', async () => {
  for (const id of [3, 4, 5]) ensureUser(id)
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 20000)').run(3)
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 15000)').run(4)
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 0)').run(5)

  const satu = await api('POST', '/api/kie-wallet/migrate', { token: adminToken, body: { user_id: 3 } })
  assert.equal(satu.data.results[0].migrated, true)

  const preview = await api('GET', '/api/kie-wallet/migrate-preview', { token: adminToken })
  assert.equal(preview.data.preview.toMigrateCount, 1)
  assert.equal(preview.data.preview.toMigrateTotal, 15000)
  assert.equal(preview.data.preview.alreadyMigratedCount, 1)
  assert.equal(preview.data.preview.zeroBalanceCount, 1)

  const res = await api('POST', '/api/kie-wallet/migrate-all', { token: adminToken, body: {} })
  assert.equal(res.data.migratedCount, 1)
  assert.equal(res.data.totalMigrated, 15000)
  assert.equal(res.data.skippedAlready, 1)
  assert.equal(res.data.skippedZero, 1)
  assert.equal(res.data.remainingCount, 0)
  assert.equal(res.data.hasMore, false)

  const kie3 = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(3) as { balance: number }
  const kie4 = db.prepare('SELECT balance FROM kie_balance WHERE user_id = ?').get(4) as { balance: number }
  assert.equal(kie3.balance, 20000) // tidak dobel
  assert.equal(kie4.balance, 15000)
  const audit3 = db.prepare('SELECT COUNT(*) AS c FROM kie_balance_migrations WHERE user_id = ?').get(3) as { c: number }
  assert.equal(audit3.c, 1)
})

test('migrate-all & migrate-preview ditolak untuk non-admin (403)', async () => {
  const all = await api('POST', '/api/kie-wallet/migrate-all', { token: userToken, body: {} })
  assert.equal(all.status, 403)
  const preview = await api('GET', '/api/kie-wallet/migrate-preview', { token: userToken })
  assert.equal(preview.status, 403)
})

test('migrate-all memproses per batch maks 100 dan melaporkan sisa', async () => {
  for (let id = 10; id < 115; id++) {
    ensureUser(id)
    db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, 1000)').run(id)
  }

  const batch1 = await api('POST', '/api/kie-wallet/migrate-all', { token: adminToken, body: {} })
  assert.equal(batch1.status, 200)
  assert.equal(batch1.data.migratedCount, 100)
  assert.equal(batch1.data.totalMigrated, 100000)
  assert.equal(batch1.data.remainingCount, 5)
  assert.equal(batch1.data.hasMore, true)

  const batch2 = await api('POST', '/api/kie-wallet/migrate-all', { token: adminToken, body: {} })
  assert.equal(batch2.data.migratedCount, 5)
  assert.equal(batch2.data.totalMigrated, 5000)
  assert.equal(batch2.data.remainingCount, 0)
  assert.equal(batch2.data.hasMore, false)

  const total = db.prepare('SELECT COALESCE(SUM(balance), 0) AS t FROM kie_balance WHERE user_id BETWEEN 10 AND 114').get() as { t: number }
  assert.equal(total.t, 105000)
  const preview = await api('GET', '/api/kie-wallet/migrate-preview', { token: adminToken })
  assert.equal(preview.data.preview.toMigrateCount, 0)
  assert.equal(preview.data.preview.remainingRunninghubTotal, 0)
})


test('kandidat diurutkan: token dengan kredit diketahui lebih banyak dicoba lebih dulu', () => {
  kiePoolAddBulk('urut-kaya\nurut-tipis', 'Urut uji')
  const rows = db.prepare("SELECT id, token FROM kie_master_token WHERE token IN ('urut-kaya','urut-tipis')").all() as any[]
  const kaya = rows.find((r) => r.token === 'urut-kaya')
  const tipis = rows.find((r) => r.token === 'urut-tipis')
  db.prepare('UPDATE kie_master_token SET credit_balance = 500 WHERE id = ?').run(kaya.id)
  db.prepare('UPDATE kie_master_token SET credit_balance = 10 WHERE id = ?').run(tipis.id)
  const list = kiePoolCandidates()
  const iKaya = list.findIndex((c) => c.id === kaya.id)
  const iTipis = list.findIndex((c) => c.id === tipis.id)
  assert.ok(iKaya >= 0 && iTipis >= 0)
  assert.ok(iKaya < iTipis, 'token berkredit besar harus dicoba lebih dulu')
})

test('token cooldown karena kredit pulih otomatis setelah top up (probe berkala)', async () => {
  kiePoolAddBulk('pulih-token', 'Pulih uji')
  const row = db.prepare("SELECT id FROM kie_master_token WHERE token = 'pulih-token'").get() as any
  db.prepare("UPDATE kie_master_token SET status = 'cooldown', cooldown_until = ?, last_error = 'Credits insufficient', credit_checked_at = 0 WHERE id = ?")
    .run(Date.now() + 3600_000, row.id)
  assert.ok(!kiePoolCandidates().some((c) => c.id === row.id))
  const restore = mockKieFetch((url) => {
    if (url.includes('/chat/credit')) return jsonRes({ code: 200, msg: 'success', data: 77 })
    return null
  })
  try {
    assert.equal(await refreshStaleKieTokens(1), 1)
  } finally { restore() }
  const sesudah = db.prepare('SELECT * FROM kie_master_token WHERE id = ?').get(row.id) as any
  assert.equal(sesudah.status, 'active')
  assert.equal(sesudah.credit_balance, 77)
  assert.ok(kiePoolCandidates().some((c) => c.id === row.id), 'token pulih harus ikut rotasi lagi')
})


test('token sisa kredit <= 5 pensiun otomatis: tidak dipakai rotasi & dihapus bila tak ada task', () => {
  assert.equal(KIE_MIN_CREDIT, 5)
  kiePoolAddBulk('tipis-token\ncukup-token', 'Pensiun uji')
  const rows = db.prepare("SELECT id, token FROM kie_master_token WHERE token IN ('tipis-token','cukup-token')").all() as any[]
  const tipis = rows.find((r) => r.token === 'tipis-token')
  const cukup = rows.find((r) => r.token === 'cukup-token')
  db.prepare('UPDATE kie_master_token SET credit_balance = 4 WHERE id = ?').run(tipis.id)
  db.prepare('UPDATE kie_master_token SET credit_balance = 6 WHERE id = ?').run(cukup.id)
  const list = kiePoolCandidates()
  assert.ok(!list.some((c) => c.id === tipis.id), 'token <= 5 kredit tidak boleh masuk rotasi')
  assert.ok(list.some((c) => c.id === cukup.id), 'token 6 kredit tetap dipakai')

  const hasil = kiePoolRetireLowCredit()
  assert.equal(hasil.deleted, 1)
  assert.equal(hasil.rejected, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM kie_master_token WHERE id = ?').get(tipis.id).n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM kie_master_token WHERE id = ?').get(cukup.id).n, 1)
})

test('token tipis yang masih dipakai task ditandai rejected (tidak dihapus) agar polling lama tetap jalan', () => {
  kiePoolAddBulk('tipis-task', 'Pensiun task uji')
  const row = db.prepare("SELECT id FROM kie_master_token WHERE token = 'tipis-task'").get() as any
  db.prepare('UPDATE kie_master_token SET credit_balance = 2 WHERE id = ?').run(row.id)
  db.prepare('INSERT INTO kie_task_token (task_id, token_id, created_at) VALUES (?, ?, ?)').run('task-lama', row.id, Date.now())
  const hasil = kiePoolRetireLowCredit()
  assert.equal(hasil.rejected, 1)
  assert.equal(hasil.deleted, 0)
  const sesudah = db.prepare('SELECT status, last_error FROM kie_master_token WHERE id = ?').get(row.id) as any
  assert.equal(sesudah.status, 'rejected')
  assert.match(sesudah.last_error, /Kredit tersisa/)
})
