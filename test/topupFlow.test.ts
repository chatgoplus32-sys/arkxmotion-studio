// ─── Alur top up: QRIS auto-approve + penutupan top up RunningHub ──────────
//   1. Top up RunningHub DITUTUP: POST /topup → 410, tidak ada baris baru;
//      jalur manual provider-topup juga menolak runninghub (410). Saldo,
//      riwayat, /deduct & /refund tetap jalan (GET /balance 200).
//   2. Member bisa cek pembayaran sendiri: POST /api/payments/check-mine
//      (auth, throttle 30 detik) memicu poll VelianPay yang sama dengan
//      webhook/poller — baris lunas milik member ikut ter-approve.
//   3. Segel statis: RunningHub tidak ada lagi di daftar top up member
//      (SaldoLayanan, MANUAL_PROVIDERS, halaman top up), halaman
//      /topup/runninghub menampilkan pengumuman penutupan, dan tidak ada
//      lagi pesan "waiting admin approval" di respons top up dompet.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-topup-flow.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-topup-flow'
process.env.JWT_SECRET = JWT_SECRET
process.env.VELIANPAY_ENABLED = 'true'
process.env.VELIANPAY_API_KEY = 'test-key'

const db = (await import('../server/db.js')).default as any
const runninghubWalletRoutes = (await import('../server/routes/runninghubWallet.js')).default
const providerTopupRoutes = (await import('../server/routes/providerTopup.js')).default
const paymentsRoutes = (await import('../server/routes/payments.js')).default

// VelianPay selalu menjawab "lunas" untuk panggilan API-nya; panggilan HTTP
// ke server lokal sendiri tetap diteruskan ke fetch asli.
const originalFetch = globalThis.fetch
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(typeof input === 'string' ? input : input?.url || '')
  if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init)
  return Response.json({ success: true, data: { status: 'paid' } })
}) as typeof fetch

const userToken = (id: number) =>
  jwt.sign({ id, email: `user${id}@test.local`, role: 'user' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/runninghub-wallet', runninghubWalletRoutes)
app.use('/api/provider-topup', providerTopupRoutes)
app.use('/api/payments', paymentsRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  for (const id of [1, 2, 3]) {
    db.prepare(
      "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', ?, 'user', 1)",
    ).run(id, `user${id}@test.local`, `User ${id}`)
  }
})

beforeEach(() => {
  for (const t of [
    'runninghub_topup',
    'runninghub_balance',
    'velianpay_payment',
    'provider_topup_request',
    'payment_verify_log',
    'notifications',
  ]) {
    db.prepare(`DELETE FROM ${t}`).run()
  }
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  globalThis.fetch = originalFetch
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function api(method: string, pathName: string, opts: { body?: unknown; token?: string } = {}) {
  const res = await fetch(`${base}${pathName}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, body: await res.json().catch(() => ({})) }
}

// ── Penutupan top up RunningHub ─────────────────────────────────────────────

test('POST /api/runninghub-wallet/topup ditolak 410 dan tidak membuat baris baru', async () => {
  const res = await api('POST', '/api/runninghub-wallet/topup', {
    token: userToken(1),
    body: { amount: 25000 },
  })
  assert.equal(res.status, 410, JSON.stringify(res.body))
  assert.match(String(res.body.error || ''), /dihentikan sementara/i)
  assert.match(String(res.body.error || ''), /Kie AI/i)
  const rows = db.prepare('SELECT COUNT(*) AS n FROM runninghub_topup').get() as { n: number }
  assert.equal(rows.n, 0)
})

test('saldo & riwayat RunningHub tetap bisa dibaca setelah penutupan top up', async () => {
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, ?)').run(1, 40000)
  const bal = await api('GET', '/api/runninghub-wallet/balance', { token: userToken(1) })
  assert.equal(bal.status, 200)
  assert.equal(bal.body.balance, 40000)
  const mine = await api('GET', '/api/runninghub-wallet/topups/mine', { token: userToken(1) })
  assert.equal(mine.status, 200)
  assert.deepEqual(mine.body.topups, [])
})

test('jalur manual provider-topup juga menolak runninghub (410), roboneo tetap jalan', async () => {
  const rh = await api('POST', '/api/provider-topup/request', {
    token: userToken(1),
    body: { provider: 'runninghub', amount: 50000 },
  })
  assert.equal(rh.status, 410, JSON.stringify(rh.body))
  assert.match(String(rh.body.error || ''), /dihentikan sementara/i)

  const ok = await api('POST', '/api/provider-topup/request', {
    token: userToken(1),
    body: { provider: 'roboneo', amount: 50000, note: 'tes' },
  })
  assert.equal(ok.status, 201, JSON.stringify(ok.body))
  assert.equal(ok.body.request.provider, 'roboneo')
})

// ── Tombol cek pembayaran member ────────────────────────────────────────────

test('check-mine butuh login; tanpa pengajuan pending langsung dijawab tanpa poll', async () => {
  const anon = await api('POST', '/api/payments/check-mine', {})
  assert.equal(anon.status, 401)

  const res = await api('POST', '/api/payments/check-mine', { token: userToken(1) })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.hasPending, false)
  assert.equal(res.body.approvedMine, 0)
})

test('check-mine di-throttle 30 detik per member', async () => {
  const first = await api('POST', '/api/payments/check-mine', { token: userToken(2) })
  assert.equal(first.status, 200)
  const second = await api('POST', '/api/payments/check-mine', { token: userToken(2) })
  assert.equal(second.status, 429, JSON.stringify(second.body))
  assert.match(String(second.body.error || ''), /Terlalu sering/i)
})

test('check-mine meng-approve top up lunas milik member (saldo masuk)', async () => {
  const userId = 3
  db.prepare(
    "INSERT INTO runninghub_topup (user_id, amount, unique_code, amount_total, proof_note, status) VALUES (?, ?, ?, ?, '', 'pending')",
  ).run(userId, 25000, 137, 25137)
  const row = db.prepare('SELECT id FROM runninghub_topup WHERE user_id = ?').get(userId) as { id: number }
  db.prepare(
    "INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, status) VALUES (?, ?, 'runninghub_topup', ?, ?, 25000, 137, 25137, 'pending')",
  ).run('VP-TEST-1', 'PAY-TEST-1', row.id, userId)

  const res = await api('POST', '/api/payments/check-mine', { token: userToken(userId) })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.paid, 1)
  assert.equal(res.body.approvedMine, 1)

  const topup = db.prepare('SELECT status FROM runninghub_topup WHERE id = ?').get(row.id) as { status: string }
  assert.equal(topup.status, 'approved')
  const bal = db.prepare('SELECT balance FROM runninghub_balance WHERE user_id = ?').get(userId) as { balance: number }
  assert.equal(bal.balance, 25137)
})

// ── Segel statis: RunningHub hilang dari alur top up member ────────────────

const ROOT = path.join(__dirname, '..')
function src(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

test('MANUAL_PROVIDERS tidak lagi berisi runninghub', async () => {
  const { MANUAL_PROVIDERS } = await import('../src/lib/manualTopup.js')
  assert.ok(!MANUAL_PROVIDERS.some((p: { key: string }) => p.key === 'runninghub'))
})

test('SaldoLayanan tidak lagi menampilkan kartu top up RunningHub', () => {
  const s = src('src/pages/SaldoLayanan.tsx')
  assert.ok(!s.includes("key: 'runninghub'"), 'kartu runninghub masih ada di SERVICES')
  assert.ok(!s.includes('/topup/runninghub'), 'link top up runninghub masih ada di SaldoLayanan')
  assert.ok(s.includes('Top up RunningHub dihentikan sementara'), 'banner penutupan tidak ada')
  assert.ok(s.includes('/topup/kie'), 'banner harus mengarahkan ke top up Kie AI')
})

test('halaman /topup/runninghub menampilkan pengumuman penutupan, bukan form top up', () => {
  const s = src('src/pages/RunningHubTopup.tsx')
  assert.ok(s.includes('Dihentikan Sementara'))
  assert.ok(s.includes('/topup/kie'))
  assert.ok(!s.includes('Pilih Nominal Top Up'), 'form top up masih ada di halaman RunningHub')
  assert.ok(!s.includes("fetch(`${API}/topup`"), 'halaman masih memanggil POST topup')
})

test('tidak ada lagi pesan "waiting admin approval" di respons top up dompet', () => {
  const dir = path.join(ROOT, 'server', 'routes')
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('Wallet.ts') && name !== 'createpulse.ts') continue
    const s = fs.readFileSync(path.join(dir, name), 'utf8')
    assert.ok(
      !s.includes('Topup request submitted, waiting admin approval'),
      `${name} masih bilang menunggu approval admin padahal auto-approve`,
    )
  }
})

test('semua halaman top up dompet memakai tombol cek pembayaran member', () => {
  for (const f of [
    'NexaBotTopup',
    'SeaviTopup',
    'PosBotTopup',
    'KieTopup',
    'ClipperTopup',
    'CreatePulseTopup',
    'MuseTopup',
  ]) {
    const s = src(`src/pages/${f}.tsx`)
    assert.ok(s.includes('PaidCheckButton'), `${f} belum memakai PaidCheckButton`)
  }
})
