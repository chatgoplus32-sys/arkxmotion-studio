// ─── Test P0-3 / P0-4 / P0-5: relay publik CreatePulse, MuseAI, Galleri5 ─────
// Audit 7 Des 2026: ketiga relay ini bisa dipakai tanpa login / tanpa tiket,
// dan dua di antaranya mem-fetch URL apa pun dari pemanggil (SSRF).
//
// Yang dikunci di sini (Express + SQLite, upstream di-stub lewat globalThis.fetch):
//   CreatePulse — tanpa login → 401; login tanpa tiket → 402 (kunci operator
//     tidak lagi gratis); tiket user lain / model lain / tiket terpakai → 402;
//     tiket valid → generate jalan pakai kunci operator; upstream menolak →
//     saldo kembali; download hanya host createpulse.online (tiap hop redirect
//     divalidasi).
//   MuseAI — tanpa login → 401; tanpa tiket → 402; model di luar allowlist /
//     max_tokens / n berlebih → 400; video-status tetap bisa dipoll tanpa tiket.
//   Galleri5 — tanpa login → 401; upload URL internal → ditolak sebelum fetch;
//     upload URL publik → jalan lewat fetchExternalMedia (DNS + batas 200 MB).
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

// Semua impor server HARUS dinamis dan SETELAH env di bawah — impor statis
// di-hoist dan akan memuat server/db.js sebelum ARKXMOTION_DB_PATH disetel.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-relay-p0.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'rahasia-uji-p0-relay'
process.env.JWT_SECRET = JWT_SECRET
process.env.CREATEPULSE_API_KEY = 'cp-operator-test-key'
process.env.MUSE2API_KEY = 'muse-test-key'

const db = (await import('../server/db.js')).default as any
const { isAllowedCreatepulseDownloadUrl } = (await import('../server/routes/publicCreatepulse.js')) as any
const publicCreatepulseRoutes = (await import('../server/routes/publicCreatepulse.js')).default
const createpulseWalletRoutes = (await import('../server/routes/createpulse.js')).default
const publicMuseRoutes = (await import('../server/routes/publicMuse.js')).default
const museWalletRoutes = (await import('../server/routes/museWallet.js')).default
const publicGalleri5Routes = (await import('../server/routes/publicGalleri5.js')).default

const USER_ID = 1
const USER2_ID = 2
const ADMIN_ID = 3
const RATE_USER_ID = 4
const userToken = jwt.sign({ id: USER_ID, email: 'user@test.local', role: 'user' }, JWT_SECRET)
const adminToken = jwt.sign({ id: ADMIN_ID, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)
const rateUserToken = jwt.sign({ id: RATE_USER_ID, email: 'rate@test.local', role: 'user' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/createpulse', createpulseWalletRoutes)
app.use('/api/muse', museWalletRoutes)
app.use('/api/public/createpulse', publicCreatepulseRoutes)
app.use('/api/public/muse', publicMuseRoutes)
app.use('/api/public/galleri5', publicGalleri5Routes)

let server: ReturnType<typeof app.listen>
let base = ''

// ── Stub upstream ──────────────────────────────────────────────────────────
const originalFetch = globalThis.fetch
let calls: Array<{ url: string; method: string; headers: any; body: any }> = []
let queue: Array<() => Response> = []

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}
const enqueue = (body: unknown, status = 200, headers: Record<string, string> = {}) => queue.push(() => jsonResponse(body, status, headers))
const enqueueRaw = (body: string | Uint8Array, status = 200, headers: Record<string, string> = {}) => queue.push(() => new Response(body as BodyInit, { status, headers }))

async function post(path: string, token: string | null, body: any = {}, extraHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...extraHeaders }
  if (token) headers['Authorization'] = `Bearer ${token}`
  const res = await originalFetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const text = await res.text()
  let data: any = null
  try { data = JSON.parse(text) } catch { data = text }
  return { status: res.status, data, text, headers: res.headers }
}

async function get(path: string, token: string | null, extraHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...extraHeaders }
  if (token) headers['Authorization'] = `Bearer ${token}`
  const res = await originalFetch(`${base}${path}`, { method: 'GET', headers })
  const text = await res.text()
  let data: any = null
  try { data = JSON.parse(text) } catch { data = text }
  return { status: res.status, data, text, headers: res.headers }
}

function buatUsageCP(userId: number, model: string, cost: number): number {
  const r = db.prepare(
    "INSERT INTO createpulse_usage (user_id, model, cost, batch_id, status) VALUES (?, ?, ?, '', 'used')",
  ).run(userId, model, cost)
  return Number(r.lastInsertRowid)
}

function buatUsageMuse(userId: number, model: string, cost: number): number {
  const r = db.prepare(
    "INSERT INTO muse_usage (user_id, model, kind, cost, batch_id, status) VALUES (?, ?, 'video', ?, '', 'used')",
  ).run(userId, model, cost)
  return Number(r.lastInsertRowid)
}

function saldoCP(userId: number): number {
  return (db.prepare('SELECT balance FROM createpulse_balance WHERE user_id = ?').get(userId) as any)?.balance ?? 0
}

function saldoMuse(userId: number): number {
  return (db.prepare('SELECT balance FROM muse_balance WHERE user_id = ?').get(userId) as any)?.balance ?? 0
}

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  for (const [id, email, role] of [
    [USER_ID, 'user@test.local', 'user'],
    [USER2_ID, 'user2@test.local', 'user'],
    [ADMIN_ID, 'admin@test.local', 'admin'],
    [RATE_USER_ID, 'rate@test.local', 'user'],
  ] as const) {
    db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Uji', ?, 1)").run(id, email, role)
  }
  for (const id of [USER_ID, USER2_ID, ADMIN_ID, RATE_USER_ID]) {
    db.prepare('INSERT INTO createpulse_balance (user_id, balance) VALUES (?, 10000)').run(id)
    db.prepare('INSERT INTO muse_balance (user_id, balance) VALUES (?, 5000)').run(id)
  }

  globalThis.fetch = (async (input: any, init?: any) => {
    calls.push({ url: String(input), method: init?.method || 'GET', headers: init?.headers || {}, body: init?.body ?? null })
    const next = queue.shift()
    if (!next) throw new Error(`fetch tak terduga ke-${calls.length}: ${input}`)
    return next()
  }) as typeof fetch
})

beforeEach(() => {
  calls = []
  queue = []
})

after(() => {
  globalThis.fetch = originalFetch
  server.close()
})

// ── P0-3 CreatePulse: allowlist URL download (fungsi murni) ─────────────────

test('P0-3 download: hanya host createpulse.online yang lolos allowlist', () => {
  assert.equal(isAllowedCreatepulseDownloadUrl('https://createpulse.online/videos/a.mp4'), true)
  assert.equal(isAllowedCreatepulseDownloadUrl('https://cdn.createpulse.online/a.mp4'), true)
  assert.equal(isAllowedCreatepulseDownloadUrl('http://createpulse.online/a.mp4'), false)
  assert.equal(isAllowedCreatepulseDownloadUrl('https://createpulse.online.evil.com/a.mp4'), false)
  assert.equal(isAllowedCreatepulseDownloadUrl('https://evil.example.com/a.mp4'), false)
  assert.equal(isAllowedCreatepulseDownloadUrl('https://127.0.0.1:6000/api/health/live'), false)
  assert.equal(isAllowedCreatepulseDownloadUrl('https://169.254.169.254/latest/meta-data/'), false)
  assert.equal(isAllowedCreatepulseDownloadUrl('https://user:pass@createpulse.online/a.mp4'), false)
  assert.equal(isAllowedCreatepulseDownloadUrl('/videos/a.mp4'), false)
  assert.equal(isAllowedCreatepulseDownloadUrl('bukan url'), false)
})

// ── P0-3 CreatePulse: generate ───────────────────────────────────────────────

test('P0-3 generate tanpa login → 401, upstream tidak dipanggil', async () => {
  const r = await post('/api/public/createpulse?action=generate', null, { model: 'dreamina-seedance-2.0', prompt: 'x' })
  assert.equal(r.status, 401)
  assert.equal(calls.length, 0)
})

test('P0-3 generate login tanpa tiket → 402, kunci operator tidak dipakai', async () => {
  const r = await post('/api/public/createpulse?action=generate', userToken, { model: 'dreamina-seedance-2.0', prompt: 'x' })
  assert.equal(r.status, 402)
  assert.match(String(r.data?.error || ''), /belum terverifikasi/)
  assert.equal(calls.length, 0, 'upstream tidak boleh dipanggil tanpa tiket')
})

test('P0-3 generate dengan tiket user lain → 402', async () => {
  const usageId = buatUsageCP(USER2_ID, 'dreamina-seedance-2.0', 700)
  const r = await post('/api/public/createpulse?action=generate', userToken,
    { model: 'dreamina-seedance-2.0', prompt: 'x' }, { 'X-Provider-Charge': String(usageId) })
  assert.equal(r.status, 402)
  assert.equal(calls.length, 0)
})

test('P0-3 generate dengan tiket model lain → ditolak sebelum klaim (anti-arbitrase)', async () => {
  const usageId = buatUsageCP(USER_ID, 'dreamina-seedance-2.0', 700)
  const r = await post('/api/public/createpulse?action=generate', userToken,
    { model: 'model-mahal-lain', prompt: 'x' }, { 'X-Provider-Charge': String(usageId) })
  // Model di luar katalog kunci server ditolak 400 oleh binding parameter
  // sebelum tiket diklaim (sebelumnya 402 mismatch tiket) — tiket tetap
  // utuh dan upstream tidak disentuh.
  assert.equal(r.status, 400)
  assert.match(String(r.data.error), /katalog/)
  assert.equal(calls.length, 0)
})

test('P0-3 alur legit: deduct → generate pakai kunci operator → batchId tercatat', async () => {
  const deduct = await post('/api/createpulse/deduct', userToken, { model: 'dreamina-seedance-2.0' })
  assert.equal(deduct.status, 200)
  const usageId = deduct.data.usage_id as number
  assert.ok(Number.isInteger(usageId) && usageId > 0)

  enqueue({ ok: true, batchId: 'batch-1', status: 'processing' })
  const r = await post('/api/public/createpulse?action=generate', userToken,
    { model: 'dreamina-seedance-2.0', prompt: 'kucing menari', kind: 'video', aspect: '16:9', duration: 10 },
    { 'X-Provider-Charge': String(usageId) })
  assert.equal(r.status, 200)
  assert.equal(r.data.batchId, 'batch-1')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /createpulse\.online\/api\/generate/)
  assert.equal(calls[0].headers['X-API-Key'], 'cp-operator-test-key')
  const tiket = db.prepare("SELECT * FROM provider_charge_ticket WHERE provider = 'createpulse' AND usage_id = ?").get(usageId) as any
  assert.equal(tiket.used_jobs, 1)
  assert.equal(tiket.last_job_id, 'batch-1')
})

test('P0-3 satu tiket hanya untuk satu generate (klaim kedua → 402)', async () => {
  const usageId = buatUsageCP(USER_ID, 'dreamina-seedance-2.0', 700)
  enqueue({ ok: true, batchId: 'batch-2', status: 'processing' })
  const pertama = await post('/api/public/createpulse?action=generate', userToken,
    { model: 'dreamina-seedance-2.0', prompt: 'x' }, { 'X-Provider-Charge': String(usageId) })
  assert.equal(pertama.status, 200)
  const kedua = await post('/api/public/createpulse?action=generate', userToken,
    { model: 'dreamina-seedance-2.0', prompt: 'x' }, { 'X-Provider-Charge': String(usageId) })
  assert.equal(kedua.status, 402)
  assert.equal(calls.length, 1)
})

test('P0-3 upstream menolak generate → 400 + saldo kembali otomatis', async () => {
  const usageId = buatUsageCP(USER_ID, 'dreamina-seedance-2.0', 700)
  db.prepare('UPDATE createpulse_balance SET balance = ? WHERE user_id = ?').run(9300, USER_ID)
  enqueue({ ok: false, error: 'Model tidak tersedia' }, 400)
  const r = await post('/api/public/createpulse?action=generate', userToken,
    { model: 'dreamina-seedance-2.0', prompt: 'x' }, { 'X-Provider-Charge': String(usageId) })
  assert.equal(r.status, 400)
  assert.equal(saldoCP(USER_ID), 10000)
  const usage = db.prepare('SELECT status FROM createpulse_usage WHERE id = ?').get(usageId) as any
  assert.equal(usage.status, 'refunded')
})

test('P0-3 kunci member sendiri (BYO) tetap jalan tanpa tiket', async () => {
  enqueue({ ok: true, batchId: 'batch-byo', status: 'processing' })
  const r = await post('/api/public/createpulse?action=generate', userToken,
    { model: 'dreamina-seedance-2.0', prompt: 'x' }, { 'X-API-Key': 'kunci-member-123' })
  assert.equal(r.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].headers['X-API-Key'], 'kunci-member-123')
})

test('P0-3 admin generate tanpa tiket (kunci operator, tanpa potongan)', async () => {
  enqueue({ ok: true, batchId: 'batch-admin', status: 'processing' })
  const r = await post('/api/public/createpulse?action=generate', adminToken,
    { model: 'dreamina-seedance-2.0', prompt: 'x' })
  assert.equal(r.status, 200)
  assert.equal(calls[0].headers['X-API-Key'], 'cp-operator-test-key')
})

test('P0-3 status: tanpa login → 401; login → jalan tanpa tiket', async () => {
  const anon = await get('/api/public/createpulse?action=status&batchId=batch-1', null)
  assert.equal(anon.status, 401)
  enqueue({ ok: true, status: 'done', url: '/videos/x.mp4' })
  const r = await get('/api/public/createpulse?action=status&batchId=batch-1', userToken)
  assert.equal(r.status, 200)
  assert.equal(r.data.status, 'done')
  assert.equal(calls[0].headers['X-API-Key'], 'cp-operator-test-key')
})

// ── P0-3 CreatePulse: download ───────────────────────────────────────────────

test('P0-3 download tanpa login → 401', async () => {
  const r = await get('/api/public/createpulse?action=download&url=https://createpulse.online/videos/a.mp4', null)
  assert.equal(r.status, 401)
  assert.equal(calls.length, 0)
})

test('P0-3 download URL internal → 400, tidak di-fetch', async () => {
  for (const url of [
    'http://127.0.0.1:6000/api/health/live',
    'https://169.254.169.254/latest/meta-data/',
    'https://evil.example.com/x.mp4',
    'http://createpulse.online/x.mp4',
  ]) {
    const r = await get(`/api/public/createpulse?action=download&url=${encodeURIComponent(url)}`, userToken)
    assert.equal(r.status, 400, url)
    assert.match(String(r.data?.error || ''), /tidak diizinkan/)
  }
  assert.equal(calls.length, 0, 'tidak satu pun URL internal/asing boleh di-fetch')
})

test('P0-3 download redirect ke host lain → 400', async () => {
  queue.push(() => new Response(null, { status: 302, headers: { location: 'https://evil.example.com/x.mp4' } }))
  const r = await get('/api/public/createpulse?action=download&url=https://createpulse.online/videos/a.mp4', userToken)
  assert.equal(r.status, 400)
  assert.equal(calls.length, 1)
})

test('P0-3 download legit dari createpulse.online → video di-stream', async () => {
  enqueueRaw('FAKEVIDEO', 200, { 'content-type': 'video/mp4', 'content-length': '9' })
  const r = await get('/api/public/createpulse?action=download&url=https://createpulse.online/videos/a.mp4', userToken)
  assert.equal(r.status, 200)
  assert.equal(r.text, 'FAKEVIDEO')
  assert.equal(r.headers.get('content-type'), 'video/mp4')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://createpulse.online/videos/a.mp4')
})

// ── P0-4 MuseAI ──────────────────────────────────────────────────────────────

test('P0-4 chat tanpa login → 401; login tanpa tiket → 402', async () => {
  const anon = await post('/api/public/muse?action=chat', null, { messages: [{ role: 'user', content: 'halo' }] })
  assert.equal(anon.status, 401)
  const tanpaTiket = await post('/api/public/muse?action=chat', userToken, { messages: [{ role: 'user', content: 'halo' }] })
  assert.equal(tanpaTiket.status, 402)
  assert.equal(calls.length, 0)
})

test('P0-4 alur legit: deduct → chat pakai kunci server', async () => {
  const deduct = await post('/api/muse/deduct', userToken, { model: 'muse-spark', kind: 'chat' })
  assert.equal(deduct.status, 200)
  const usageId = deduct.data.usage_id as number
  assert.ok(Number.isInteger(usageId) && usageId > 0)

  enqueue({ choices: [{ message: { content: 'halo juga' } }] })
  const r = await post('/api/public/muse?action=chat', userToken,
    { messages: [{ role: 'user', content: 'halo' }] }, { 'X-Provider-Charge': String(usageId) })
  assert.equal(r.status, 200)
  assert.equal(r.data.ok, true)
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/chat\/completions/)
  assert.equal(calls[0].headers['Authorization'], 'Bearer muse-test-key')
  const body = JSON.parse(String(calls[0].body))
  assert.equal(body.model, 'muse-spark')
  const tiket = db.prepare("SELECT * FROM provider_charge_ticket WHERE provider = 'muse' AND usage_id = ?").get(usageId) as any
  assert.equal(tiket.used_jobs, 1)
})

test('P0-4 model di luar allowlist / max_tokens berlebih / n berlebih → 400', async () => {
  const usageId = buatUsageMuse(USER_ID, 'muse-spark', 200)
  const tiket = { 'X-Provider-Charge': String(usageId) }
  const chatModelAsing = await post('/api/public/muse?action=chat', userToken,
    { messages: [{ role: 'user', content: 'x' }], model: 'gpt-5' }, tiket)
  assert.equal(chatModelAsing.status, 400)
  const chatTokens = await post('/api/public/muse?action=chat', userToken,
    { messages: [{ role: 'user', content: 'x' }], max_tokens: 99999 }, tiket)
  assert.equal(chatTokens.status, 400)
  const gambarBanyak = await post('/api/public/muse?action=image', userToken,
    { prompt: 'kucing', n: 10 }, tiket)
  assert.equal(gambarBanyak.status, 400)
  const gambarModelChat = await post('/api/public/muse?action=image', userToken,
    { prompt: 'kucing', model: 'muse-spark' }, tiket)
  assert.equal(gambarModelChat.status, 400)
  assert.equal(calls.length, 0, 'validasi gagal → upstream tidak dipanggil, tiket tidak terpakai')
})

test('P0-4 tiket chat tidak bisa dipakai untuk image (model harus cocok)', async () => {
  const usageId = buatUsageMuse(USER_ID, 'muse-spark', 200)
  const r = await post('/api/public/muse?action=image', userToken,
    { prompt: 'kucing' }, { 'X-Provider-Charge': String(usageId) })
  assert.equal(r.status, 402)
  assert.equal(calls.length, 0)
})

test('P0-4 video-create legit + video-status tanpa tiket (rute baca)', async () => {
  const usageId = buatUsageMuse(USER_ID, 'muse-video', 1500)
  enqueue({ id: 'task-1', status: 'processing' })
  const buat = await post('/api/public/muse?action=video-create', userToken,
    { prompt: 'kucing menari', duration: 10 }, { 'X-Provider-Charge': String(usageId) })
  assert.equal(buat.status, 200)
  assert.equal(buat.data.ok, true)
  const body = JSON.parse(String(calls[0].body))
  assert.equal(body.model, 'muse-video')
  assert.equal(body.duration, 10)
  const tiket = db.prepare("SELECT * FROM provider_charge_ticket WHERE provider = 'muse' AND usage_id = ?").get(usageId) as any
  assert.equal(tiket.last_job_id, 'task-1')

  enqueue({ status: 'SUCCEEDED', url: 'https://cdn.example/v.mp4' })
  const status = await get('/api/public/muse?action=video-status&taskId=task-1', userToken)
  assert.equal(status.status, 200)
  assert.equal(status.data.ok, true)
})

test('P0-4 upstream menolak chat → 502 + saldo kembali otomatis', async () => {
  const usageId = buatUsageMuse(USER_ID, 'muse-spark', 200)
  db.prepare('UPDATE muse_balance SET balance = ? WHERE user_id = ?').run(4800, USER_ID)
  enqueue({ error: { message: 'Upstream menolak' } }, 400)
  const r = await post('/api/public/muse?action=chat', userToken,
    { messages: [{ role: 'user', content: 'halo' }] }, { 'X-Provider-Charge': String(usageId) })
  assert.equal(r.status, 502)
  assert.equal(saldoMuse(USER_ID), 5000)
  const usage = db.prepare('SELECT status FROM muse_usage WHERE id = ?').get(usageId) as any
  assert.equal(usage.status, 'refunded')
})

test('P0-4 admin chat tanpa tiket', async () => {
  enqueue({ choices: [{ message: { content: 'ok' } }] })
  const r = await post('/api/public/muse?action=chat', adminToken,
    { messages: [{ role: 'user', content: 'halo' }] })
  assert.equal(r.status, 200)
  assert.equal(calls[0].headers['Authorization'], 'Bearer muse-test-key')
})

test('P0-4 rate limit per user: request ke-31 dalam semenit → 429', async () => {
  let statusTerakhir = 0
  for (let i = 0; i < 31; i++) {
    const r = await post('/api/public/muse?action=chat', rateUserToken,
      { messages: [{ role: 'user', content: 'halo' }] })
    statusTerakhir = r.status
  }
  assert.equal(statusTerakhir, 429)
})

// ── P0-5 Galleri5 ────────────────────────────────────────────────────────────

test('P0-5 galleri5 tanpa login → 401 (semua aksi)', async () => {
  const info = await post('/api/public/galleri5', null, { action: 'info', authHeaders: '{}' })
  assert.equal(info.status, 401)
  const upload = await post('/api/public/galleri5', null,
    { action: 'upload', authHeaders: '{}', fileUrl: 'https://example.com/a.jpg' })
  assert.equal(upload.status, 401)
  assert.equal(calls.length, 0)
})

test('P0-5 upload URL internal → ditolak sebelum fetch (SSRF tertutup)', async () => {
  for (const fileUrl of [
    'http://127.0.0.1:6000/api/health/live',
    'https://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/admin',
  ]) {
    const r = await post('/api/public/galleri5', userToken,
      { action: 'upload', authHeaders: JSON.stringify({ Authorization: 'Bearer g5-token' }), fileUrl, fileName: 'a.jpg' })
    assert.equal(r.status, 200, fileUrl)
    assert.equal(r.data.ok, false, fileUrl)
    assert.match(String(r.data.error || ''), /tidak diizinkan|tidak valid/)
  }
  assert.equal(calls.length, 0, 'tidak satu pun URL internal boleh di-fetch')
})

test('P0-5 upload legit: URL publik → fetchExternalMedia → upload ke G5', async () => {
  // IP publik literal (lolos assertSafeSourceUrl tanpa DNS — DNS sandbox
  // mengembalikan 198.18.x untuk semua host); fetch-nya sendiri di-stub.
  enqueueRaw(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), 200, { 'content-type': 'image/png', 'content-length': '12' })
  enqueue({ file_url: 'https://g5.example/foto.jpg', upload_id: 'up-1' })
  const r = await post('/api/public/galleri5', userToken, {
    action: 'upload',
    authHeaders: JSON.stringify({ Authorization: 'Bearer g5-token' }),
    fileUrl: 'http://1.1.1.1/media/foto.jpg',
    fileName: 'foto.jpg',
  })
  assert.equal(r.status, 200)
  assert.equal(r.data.ok, true)
  assert.equal(r.data.data.file_url, 'https://g5.example/foto.jpg')
  assert.equal(r.data.data.upload_id, 'up-1')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, 'http://1.1.1.1/media/foto.jpg')
  assert.match(calls[1].url, /\/api\/v1\/file-upload$/)
  assert.equal(calls[1].headers['Authorization'], 'Bearer g5-token')
})

test('P0-5 upload sumber HTML (bukan media) → ditolak', async () => {
  enqueueRaw('<html><body>halaman</body></html>', 200, { 'content-type': 'text/html' })
  const r = await post('/api/public/galleri5', userToken, {
    action: 'upload',
    authHeaders: JSON.stringify({ Authorization: 'Bearer g5-token' }),
    fileUrl: 'http://1.1.1.1/page.html',
    fileName: 'a.jpg',
  })
  assert.equal(r.status, 200)
  assert.equal(r.data.ok, false)
  assert.match(String(r.data.error || ''), /Tipe file tidak didukung/)
  assert.equal(calls.length, 1)
})
