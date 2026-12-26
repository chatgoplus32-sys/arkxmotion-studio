// ─── Test fitur Clipper: wallet + relay ke cuplik (Express + SQLite) ────────
// Yang paling mahal kalau salah: server memotong saldo member SENDIRI saat
// render, mengembalikannya kalau upstream menolak/gagal, dan kuota paket
// unlimited harian dikembalikan saat refund. Upstream cuplik di-stub lewat
// globalThis.fetch supaya tidak ada render berbayar ke akun produksi.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'
import {
  CLIPPER_CLIP_PRICE,
  CLIPPER_SERVER_CLIP_PRICE,
  CLIPPER_MIN_TOPUP,
  CLIPPER_TOPUP_MAX,
  CLIPPER_UNLIMITED_DAILY,
} from '../shared/pricing.js'
import { normalizeStringList, pickRenderOptions } from '../src/lib/clipper.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-clipper.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-clipper'
process.env.JWT_SECRET = JWT_SECRET
process.env.CUPLIK_API_KEY = 'cpk_live_test_key'
delete process.env.CUPLIK_BASE

const db = (await import('../server/db.js')).default as any
const clipperWalletRoutes = (await import('../server/routes/clipperWallet.js')).default
const publicClipperRoutes = (await import('../server/routes/publicClipper.js')).default
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default

const USER_ID = 1
const ADMIN_ID = 2
const userToken = jwt.sign({ id: USER_ID, email: 'user@test.local', role: 'user' }, JWT_SECRET)
const adminToken = jwt.sign({ id: ADMIN_ID, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/clipper-wallet', clipperWalletRoutes)
app.use('/api/public/clipper', publicClipperRoutes)
app.use('/api/admin/topup', adminTopupRoutes)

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

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'User Uji', 'user', 1)").run(USER_ID, 'user@test.local')
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Admin Uji', 'admin', 1)").run(ADMIN_ID, 'admin@test.local')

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
  for (const t of ['clipper_topup', 'clipper_usage', 'clipper_balance', 'clipper_unlimited', 'clipper_unlimited_usage']) {
    db.prepare(`DELETE FROM ${t}`).run()
  }
  db.prepare("DELETE FROM app_settings WHERE key = 'clipper_master_api_key'").run()
})

after(async () => {
  globalThis.fetch = originalFetch
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function api(method: string, path: string, opts: { body?: unknown; token?: string } = {}) {
  const res = await originalFetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  let body: any
  try { body = text ? JSON.parse(text) : undefined } catch { body = text }
  return { status: res.status, headers: res.headers, body }
}

function setBalance(amount: number, userId = USER_ID) {
  db.prepare(`
    INSERT INTO clipper_balance (user_id, balance) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance
  `).run(userId, amount)
}
function getBalance(): number {
  return (db.prepare('SELECT balance FROM clipper_balance WHERE user_id = ?').get(USER_ID) as { balance: number } | undefined)?.balance ?? 0
}
function unlimitedRow(): any {
  return db.prepare('SELECT * FROM clipper_unlimited WHERE user_id = ?').get(USER_ID)
}

test('normalizeStringList (klien): string dipisah koma, duplikat dibuang, maks 10, kosong jadi undefined', () => {
  assert.deepEqual(normalizeStringList('Podcast, Edukasi, Gaming'), ['Podcast', 'Edukasi', 'Gaming'])
  assert.deepEqual(normalizeStringList('A, B, A, , C'), ['A', 'B', 'C'])
  assert.deepEqual(normalizeStringList(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L']), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'])
  assert.equal(normalizeStringList('  , , '), undefined)
  assert.equal(normalizeStringList(''), undefined)
  assert.equal(normalizeStringList(undefined), undefined)
})

// ── Wallet ─────────────────────────────────────────────────────────────────
test('POST /topup: nominal tidak valid / di bawah minimum / di atas maksimum ditolak', async () => {
  assert.equal((await api('POST', '/api/clipper-wallet/topup', { token: userToken, body: { amount: 0 } })).status, 400)
  const low = await api('POST', '/api/clipper-wallet/topup', { token: userToken, body: { amount: CLIPPER_MIN_TOPUP - 1 } })
  assert.equal(low.status, 400)
  assert.match(low.body.error, /Minimal/)
  const high = await api('POST', '/api/clipper-wallet/topup', { token: userToken, body: { amount: CLIPPER_TOPUP_MAX + 1 } })
  assert.equal(high.status, 400)
  assert.match(high.body.error, /Maksimal/)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clipper_topup').get().n, 0)
})

test('GET /balance: tarif klip, presets, status unlimited, dan server_key', async () => {
  setBalance(1000)
  const { status, body } = await api('GET', '/api/clipper-wallet/balance', { token: userToken })
  assert.equal(status, 200)
  assert.equal(body.balance, 1000)
  assert.equal(body.clip_price, CLIPPER_CLIP_PRICE)
  assert.equal(body.min_topup, CLIPPER_MIN_TOPUP)
  assert.equal(body.unlimited.active, false)
  assert.equal(body.server_key.available, true)
  assert.ok(Array.isArray(body.packages))
  assert.equal(body.unlimited_packages[0].slug, 'clipper_unlimited_daily')
})

test('POST /topup saldo: baris pending tersimpan (user_id = pengguna)', async () => {
  const { status, body } = await api('POST', '/api/clipper-wallet/topup', { token: userToken, body: { amount: 50000 } })
  assert.equal(status, 201)
  assert.equal(body.topup.kind, 'balance')
  assert.equal(body.topup.status, 'pending')
  assert.equal(body.topup.amount, 50000)
  // velianpay null saat belum dikonfigurasi — invoice menyusul, bukan error.
  assert.ok(body.topup.id)
})

test('POST /topup unlimited + approve admin: paket aktif dengan kuota harian', async () => {
  const submit = await api('POST', '/api/clipper-wallet/topup', {
    token: userToken,
    body: { kind: 'unlimited', package_slug: CLIPPER_UNLIMITED_DAILY.slug },
  })
  assert.equal(submit.status, 201)
  assert.equal(submit.body.topup.kind, 'unlimited')
  assert.equal(submit.body.topup.days, CLIPPER_UNLIMITED_DAILY.days)
  assert.equal(submit.body.topup.amount, CLIPPER_UNLIMITED_DAILY.price)

  const approve = await api('PATCH', '/api/admin/topup/approve', {
    token: adminToken,
    body: { provider: 'clipper', id: submit.body.topup.id },
  })
  assert.equal(approve.status, 200)
  assert.equal(approve.body.unlimited.active, true)

  const unlim = await api('GET', '/api/clipper-wallet/unlimited', { token: userToken })
  assert.equal(unlim.status, 200)
  assert.equal(unlim.body.unlimited.active, true)
  assert.equal(unlim.body.unlimited.daily_quota, CLIPPER_UNLIMITED_DAILY.dailyQuota)
  assert.equal(unlim.body.unlimited.used_today, 0)
  assert.ok(unlim.body.unlimited.remaining_today === CLIPPER_UNLIMITED_DAILY.dailyQuota)
})

test('unlimited dibeli lagi saat aktif → masa berlaku MENUMPUK dari expiry terJAUH', async () => {
  const again = async () => {
    const s = await api('POST', '/api/clipper-wallet/topup', {
      token: userToken,
      body: { kind: 'unlimited', package_slug: CLIPPER_UNLIMITED_DAILY.slug },
    })
    await api('PATCH', '/api/admin/topup/approve', { token: adminToken, body: { provider: 'clipper', id: s.body.topup.id } })
  }
  await again()
  await again()
  const end = new Date(String(unlimitedRow().expires_at).replace(' ', 'T') + 'Z').getTime()
  const daysFromNow = (end - Date.now()) / 86400000
  assert.ok(daysFromNow > 1.9 && daysFromNow <= 2.01, `expiry harus ~2 hari, dapat ${daysFromNow}`)
})

test('POST /topup unlimited dengan slug tak dikenal ditolak', async () => {
  const { status } = await api('POST', '/api/clipper-wallet/topup', {
    token: userToken,
    body: { kind: 'unlimited', package_slug: 'clipper_ngawur' },
  })
  assert.equal(status, 400)
})

// ── Relay ──────────────────────────────────────────────────────────────────
const PLAN_BODY = { url: 'https://www.tiktok.com/@a/video/123', targetClips: 3, callbackUrl: 'https://evil.example/hook' }

test('POST /plans: gratis, whitelist field, kunci server tidak bocor ke respons', async () => {
  enqueue({ id: 'p_1', object: 'plan', status: 'queued', statusUrl: 'https://cuplik.online/api/v1/plans/p_1' }, 202)
  const res = await api('POST', '/api/public/clipper/plans', { token: userToken, body: PLAN_BODY })
  assert.equal(res.status, 202)
  assert.equal(res.body.id, 'p_1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://cuplik.online/api/v1/plans')
  assert.equal(calls[0].headers.Authorization, 'Bearer cpk_live_test_key')
  // callbackUrl tidak boleh diteruskan (webhook v1 tidak dipakai).
  assert.equal(JSON.parse(String(calls[0].body)).callbackUrl, undefined)
  assert.equal(getBalance(), 0)
})

test('POST /plans: topic + keywords diteruskan ke upstream', async () => {
  enqueue({ id: 'p_topic', object: 'plan', status: 'queued', statusUrl: 'https://cuplik.online/api/v1/plans/p_topic' }, 202)
  const res = await api('POST', '/api/public/clipper/plans', {
    token: userToken,
    body: { ...PLAN_BODY, topic: 'Fokus ke momen paling lucu, lewati sponsor.', keywords: 'lucu, viral' },
  })
  assert.equal(res.status, 202)
  assert.equal(res.body.id, 'p_topic')
  const sent = JSON.parse(String(calls[0].body))
  assert.equal(sent.topic, 'Fokus ke momen paling lucu, lewati sponsor.')
  // keywords string dipisah koma harus dinormalisasi jadi array string.
  assert.deepEqual(sent.keywords, ['lucu', 'viral'])
  assert.equal(sent.callbackUrl, undefined)
})

test('POST /plans: categories string "Podcast, Edukasi, Gaming" menjadi array 3 string', async () => {
  enqueue({ id: 'p_cat', object: 'plan', status: 'queued', statusUrl: 'https://cuplik.online/api/v1/plans/p_cat' }, 202)
  const res = await api('POST', '/api/public/clipper/plans', {
    token: userToken,
    body: { ...PLAN_BODY, categories: 'Podcast, Edukasi, Gaming', keywords: 'Podcast, Edukasi, Gaming' },
  })
  assert.equal(res.status, 202)
  const sent = JSON.parse(String(calls[0].body))
  assert.deepEqual(sent.categories, ['Podcast', 'Edukasi', 'Gaming'])
  assert.deepEqual(sent.keywords, ['Podcast', 'Edukasi', 'Gaming'])
})

test('POST /plans: categories lebih dari 10 dipotong jadi 10, duplikat dan kosong dibuang', async () => {
  enqueue({ id: 'p_cat10', object: 'plan', status: 'queued', statusUrl: 'https://cuplik.online/api/v1/plans/p_cat10' }, 202)
  const res = await api('POST', '/api/public/clipper/plans', {
    token: userToken,
    body: {
      ...PLAN_BODY,
      categories: 'A, B, A, , C, D, E, F, G, H, I, J, K, L',
      keywords: 'A, B, A, , C, D, E, F, G, H, I, J, K, L',
    },
  })
  assert.equal(res.status, 202)
  const sent = JSON.parse(String(calls[0].body))
  assert.deepEqual(sent.categories, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'])
  assert.deepEqual(sent.keywords, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'])
})

test('POST /plans: categories/keywords kosong tidak dikirim ke upstream', async () => {
  enqueue({ id: 'p_cat0', object: 'plan', status: 'queued', statusUrl: 'https://cuplik.online/api/v1/plans/p_cat0' }, 202)
  const res = await api('POST', '/api/public/clipper/plans', {
    token: userToken,
    body: { ...PLAN_BODY, categories: '  , , ', keywords: '' },
  })
  assert.equal(res.status, 202)
  const sent = JSON.parse(String(calls[0].body))
  assert.equal(sent.categories, undefined)
  assert.equal(sent.keywords, undefined)
})

test('POST /plans: categories array yang sudah benar tetap dipertahankan', async () => {
  enqueue({ id: 'p_catarr', object: 'plan', status: 'queued', statusUrl: 'https://cuplik.online/api/v1/plans/p_catarr' }, 202)
  const res = await api('POST', '/api/public/clipper/plans', {
    token: userToken,
    body: { ...PLAN_BODY, categories: ['Podcast', 'Edukasi'], keywords: ['viral'] },
  })
  assert.equal(res.status, 202)
  const sent = JSON.parse(String(calls[0].body))
  assert.deepEqual(sent.categories, ['Podcast', 'Edukasi'])
  assert.deepEqual(sent.keywords, ['viral'])
})

test('POST /renders: opsi render (layout/aspect/captions/captionStyle/hook/trim) diteruskan', async () => {
  setBalance(50000)
  enqueue({ id: 'r_opt', object: 'render', status: 'queued', candidateId: 'c1', charged: 200 }, 202)
  const res = await api('POST', '/api/public/clipper/renders', {
    token: userToken,
    body: {
      planId: 'p_1', candidateId: 'c1',
      layout: 'face', aspect: '9:16', captions: true,
      captionStyle: { preset: 'hormozi', effect: 'kinetic', alignment: 'top', fontName: 'Archivo Black', fontColor: '#FFFFFF', highlightColor: '#22D3EE', borderWidth: 5, shadow: 3, uppercase: false, letterSpacing: 2, wordSpacing: 1.2, lineHeight: 1.1, fontWeight: 'black', fontSize: 96, maxChars: 28, baseOpacity: 0.8 },
      hook: { enabled: true, style: 'boom', seconds: 3 }, startSeconds: 12, endSeconds: 45,
    },
  })
  assert.equal(res.status, 202)
  assert.equal(res.body.charged, CLIPPER_CLIP_PRICE)
  const sent = JSON.parse(String(calls[0].body))
  assert.equal(sent.layout, 'face')
  assert.equal(sent.aspect, '9:16')
  assert.equal(sent.captions, true)
  assert.deepEqual(sent.captionStyle, { preset: 'hormozi', effect: 'kinetic', alignment: 'top', fontName: 'Archivo Black', fontColor: '#FFFFFF', highlightColor: '#22D3EE', borderWidth: 5, shadow: 3, uppercase: false, letterSpacing: 2, wordSpacing: 1.2, lineHeight: 1.1, fontWeight: 'black', fontSize: 96, maxChars: 28, baseOpacity: 0.8 })
  assert.deepEqual(sent.hook, { enabled: true, style: 'boom', seconds: 3 })
  assert.equal(sent.startSeconds, 12)
  assert.equal(sent.endSeconds, 45)
  assert.equal(getBalance(), 50000 - CLIPPER_CLIP_PRICE)
})

test('POST /renders/batch: opsi render diteruskan ke upstream', async () => {
  setBalance(50000)
  enqueue({
    object: 'list',
    data: [{ id: 'r_b2', status: 'queued', candidateId: 'c1', charged: 200 }],
    errors: [],
  }, 202)
  const res = await api('POST', '/api/public/clipper/renders/batch', {
    token: userToken,
    body: { planId: 'p_1', candidateIds: ['c1'], layout: 'split', captions: false, captionStyle: 'clean', aspect: '1:1' },
  })
  assert.equal(res.status, 202)
  const sent = JSON.parse(String(calls[0].body))
  assert.equal(sent.layout, 'split')
  assert.equal(sent.aspect, '1:1')
  assert.equal(sent.captions, false)
  assert.equal(sent.captionStyle, 'clean')
})

test('GET /plans dan GET /renders: riwayat diteruskan dari upstream', async () => {
  // Riwayat hanya item milik pemanggil (anti-IDOR): catat kepemilikan dulu.
  db.prepare("INSERT OR IGNORE INTO provider_job_owner (provider, job_id, user_id, created_at) VALUES ('clipper-plan', 'p_1', ?, 0)").run(USER_ID)
  db.prepare("INSERT OR IGNORE INTO provider_job_owner (provider, job_id, user_id, created_at) VALUES ('clipper', 'r_1', ?, 0)").run(USER_ID)
  enqueue({ object: 'list', data: [{ id: 'p_1', status: 'done', candidates: [{ id: 'c1' }] }, { id: 'p_orang', status: 'done' }] }, 200)
  const plans = await api('GET', '/api/public/clipper/plans?limit=10', { token: userToken })
  assert.equal(plans.status, 200)
  assert.equal(plans.body.data[0].id, 'p_1')
  assert.equal(plans.body.data.length, 1, 'plan member lain tidak boleh bocor di riwayat')
  assert.equal(calls[0].url, 'https://cuplik.online/api/v1/plans?limit=10')

  enqueue({ object: 'list', data: [{ id: 'r_1', status: 'done', candidateId: 'c1' }, { id: 'r_orang', status: 'done' }] }, 200)
  const renders = await api('GET', '/api/public/clipper/renders?limit=10', { token: userToken })
  assert.equal(renders.status, 200)
  assert.equal(renders.body.data[0].id, 'r_1')
  assert.equal(renders.body.data.length, 1, 'render member lain tidak boleh bocor di riwayat')
  assert.equal(calls[1].url, 'https://cuplik.online/api/v1/renders?limit=10')
})

test('POST /plans tanpa url → 400, tidak menyentuh upstream', async () => {
  const res = await api('POST', '/api/public/clipper/plans', { token: userToken, body: { targetClips: 3 } })
  assert.equal(res.status, 400)
  assert.equal(calls.length, 0)
})

test('POST /renders: potong saldo, catat id render, charged = tarif kita', async () => {
  setBalance(50000)
  enqueue({ id: 'r_1', object: 'render', status: 'queued', candidateId: 'c1', charged: 200, statusUrl: 'https://cuplik.online/api/v1/renders/r_1' }, 202)
  const res = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c1' } })
  assert.equal(res.status, 202)
  assert.equal(res.body.charged, CLIPPER_CLIP_PRICE)
  assert.equal(getBalance(), 50000 - CLIPPER_CLIP_PRICE)
  const usage = db.prepare("SELECT * FROM clipper_usage WHERE user_id = ? AND ref_id = 'r_1'").get(USER_ID) as any
  assert.equal(usage.amount, CLIPPER_CLIP_PRICE)
  assert.equal(usage.status, 'used')
})

test('POST /renders: saldo kurang → 400 dan tidak menyentuh upstream', async () => {
  setBalance(CLIPPER_CLIP_PRICE - 1)
  const res = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c1' } })
  assert.equal(res.status, 400)
  assert.equal(res.body.code, 'clipper_insufficient_balance')
  assert.equal(res.body.required, CLIPPER_CLIP_PRICE)
  assert.equal(calls.length, 0)
  assert.equal(getBalance(), CLIPPER_CLIP_PRICE - 1)
})

test('POST /renders: upstream menolak (400) → saldo direfund, error diteruskan', async () => {
  setBalance(50000)
  enqueue({ error: { code: 'plan_not_ready', message: 'Plan belum selesai.' } }, 400)
  const res = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c1' } })
  assert.equal(res.status, 400)
  assert.equal(res.body.error.code, 'plan_not_ready')
  assert.equal(getBalance(), 50000, 'saldo harus kembali penuh')
  assert.equal((db.prepare("SELECT status FROM clipper_usage WHERE user_id = ?").get(USER_ID) as any).status, 'refunded')
})

test('POST /renders: 402 akun cuplik (insufficient_balance) → 502 ramah + refund', async () => {
  setBalance(50000)
  enqueue({ error: { code: 'insufficient_balance', message: 'Saldo tidak cukup.', needed: 600, balance: 400 } }, 402)
  const res = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c1' } })
  assert.equal(res.status, 502)
  assert.equal(res.body.code, 'clipper_account_balance')
  assert.equal(getBalance(), 50000)
})

test('POST /renders: 500 upstream dengan detail internal → pesan generik Indonesia (bukan bocor) + refund', async () => {
  setBalance(50000)
  const internal = 'TypeError: Cannot read properties of undefined (reading "plan") at /srv/cuplik/app.js:42'
  enqueue({ error: { message: internal }, stack: internal }, 500)
  const res = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'boom1' } })
  assert.equal(res.status, 502)
  assert.equal(res.body.code, 'clipper_upstream_error')
  assert.equal(res.body.error, 'Layanan Clipper sedang bermasalah, coba lagi.')
  assert.doesNotMatch(JSON.stringify(res.body), /TypeError|stack|app\.js/)
  assert.equal(getBalance(), 50000, 'gangguan upstream tetap direfund')
})

test('POST /renders: error 4xx tak terstruktur juga disaring jadi pesan generik', async () => {
  setBalance(50000)
  enqueue('Internal error: rute tidak ada', 400)
  const res = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c1' } })
  assert.equal(res.status, 400)
  assert.equal(res.body.code, 'clipper_upstream_error')
  assert.doesNotMatch(JSON.stringify(res.body), /rute tidak ada/)
  assert.equal(getBalance(), 50000)
})

test('POST /renders: 429 meneruskan Retry-After + refund', async () => {
  setBalance(50000)
  enqueue({ error: { code: 'rate_limited', message: 'Terlalu banyak permintaan.' } }, 429, { 'Retry-After': '20' })
  const res = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c1' } })
  assert.equal(res.status, 429)
  assert.equal(res.headers.get('retry-after'), '20')
  assert.equal(getBalance(), 50000)
})

test('unlimited aktif: render gratis sampai kuota harian, lalu charge normal', async () => {
  // Aktifkan paket langsung lewat DB (approve sudah diuji di atas).
  setBalance(0)
  db.prepare("INSERT INTO clipper_unlimited (user_id, expires_at, daily_quota) VALUES (?, datetime('now', '+1 day'), ?)").run(USER_ID, CLIPPER_UNLIMITED_DAILY.dailyQuota)

  enqueue({ id: 'r_u1', status: 'queued', candidateId: 'c1', charged: 200 }, 202)
  const gratis = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c1' } })
  assert.equal(gratis.status, 202)
  assert.equal(gratis.body.charged, 0)
  assert.equal(getBalance(), 0)
  assert.equal((db.prepare('SELECT clips FROM clipper_unlimited_usage WHERE user_id = ?').get(USER_ID) as any).clips, 1)

  // Habiskan kuota.
  db.prepare('UPDATE clipper_unlimited_usage SET clips = ? WHERE user_id = ?').run(CLIPPER_UNLIMITED_DAILY.dailyQuota, USER_ID)
  setBalance(10000)
  enqueue({ id: 'r_u2', status: 'queued', candidateId: 'c2', charged: 200 }, 202)
  const bayar = await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c2' } })
  assert.equal(bayar.status, 202)
  assert.equal(bayar.body.charged, CLIPPER_CLIP_PRICE)
  assert.equal(getBalance(), 10000 - CLIPPER_CLIP_PRICE)
})

test('GET /renders/:id status failed → refund member sekali saja', async () => {
  setBalance(50000)
  enqueue({ id: 'r_9', status: 'queued', candidateId: 'c1', charged: 200 }, 202)
  await api('POST', '/api/public/clipper/renders', { token: userToken, body: { planId: 'p_1', candidateId: 'c1' } })
  assert.equal(getBalance(), 50000 - CLIPPER_CLIP_PRICE)

  enqueue({ id: 'r_9', status: 'failed', error: 'gagal', charged: 0, refunded: true }, 200)
  const failed = await api('GET', '/api/public/clipper/renders/r_9', { token: userToken })
  assert.equal(failed.status, 200)
  assert.equal(failed.body.refunded, true)
  assert.equal(failed.body.charged, 0)
  assert.equal(getBalance(), 50000)

  // Polling lagi tidak boleh menambah saldo dua kali.
  enqueue({ id: 'r_9', status: 'failed', error: 'gagal', charged: 0, refunded: true }, 200)
  await api('GET', '/api/public/clipper/renders/r_9', { token: userToken })
  assert.equal(getBalance(), 50000)
})

test('POST /renders/batch: yang sukses dibayar, yang gagal direfund', async () => {
  setBalance(50000)
  enqueue({
    object: 'list',
    data: [{ id: 'r_b1', status: 'queued', candidateId: 'c1', charged: 200 }],
    errors: [{ candidateId: 'c2', error: { code: 'too_many_active', message: 'Maks 15 klip.' } }],
  }, 202)
  const res = await api('POST', '/api/public/clipper/renders/batch', { token: userToken, body: { planId: 'p_1', candidateIds: ['c1', 'c2'] } })
  assert.equal(res.status, 202)
  assert.equal(res.body.data.length, 1)
  assert.equal(res.body.data[0].charged, CLIPPER_CLIP_PRICE)
  assert.equal(getBalance(), 50000 - CLIPPER_CLIP_PRICE, 'hanya satu klip yang benar-benar dibayar')
  const refunded = db.prepare("SELECT COUNT(*) AS n FROM clipper_usage WHERE user_id = ? AND status = 'refunded'").get(USER_ID) as any
  assert.equal(refunded.n, 1)
})

test('GET /renders/:id tidak valid → 400 tanpa upstream', async () => {
  const res = await api('GET', '/api/public/clipper/renders/..%2F..%2Fme', { token: userToken })
  assert.equal(res.status, 400)
  assert.equal(calls.length, 0)
})

test('tanpa kunci server → 503 dan tidak memanggil upstream', async () => {
  const saved = process.env.CUPLIK_API_KEY
  process.env.CUPLIK_API_KEY = ''
  try {
    const res = await api('POST', '/api/public/clipper/plans', { token: userToken, body: PLAN_BODY })
    assert.equal(res.status, 503)
    assert.equal(res.body.code, 'clipper_key_missing')
    assert.equal(calls.length, 0)
  } finally {
    process.env.CUPLIK_API_KEY = saved
  }
})

test('tarif member Rp700 dan admin Rp200 per klip', () => {
  assert.equal(CLIPPER_CLIP_PRICE, 700)
  assert.equal(CLIPPER_SERVER_CLIP_PRICE, 200)
})

test('GET /balance: admin melihat tarif server Rp200 (bukan tarif member)', async () => {
  const member = await api('GET', '/api/clipper-wallet/balance', { token: userToken })
  assert.equal(member.body.clip_price, CLIPPER_CLIP_PRICE)
  assert.equal(member.body.server_billed, false)

  const admin = await api('GET', '/api/clipper-wallet/balance', { token: adminToken })
  assert.equal(admin.status, 200)
  assert.equal(admin.body.clip_price, CLIPPER_SERVER_CLIP_PRICE)
  assert.equal(admin.body.server_billed, true)
})

test('admin render: Rp200 dari saldo server, wallet member tidak dipotong', async () => {
  setBalance(50000, ADMIN_ID)
  enqueue({ id: 'r_admin1', status: 'queued', candidateId: 'c_admin', charged: 200 }, 202)
  const res = await api('POST', '/api/public/clipper/renders', { token: adminToken, body: { planId: 'p_1', candidateId: 'c_admin' } })
  assert.equal(res.status, 202)
  assert.equal(res.body.charged, CLIPPER_SERVER_CLIP_PRICE)
  assert.equal((db.prepare('SELECT balance FROM clipper_balance WHERE user_id = ?').get(ADMIN_ID) as any).balance, 50000)
  const usage = db.prepare("SELECT amount, note FROM clipper_usage WHERE user_id = ? AND kind = 'render'").get(ADMIN_ID) as any
  assert.equal(usage.amount, CLIPPER_SERVER_CLIP_PRICE)
  assert.equal(usage.note, 'server')
})

test('admin render gagal → refund server tidak mengkredit saldo member', async () => {
  enqueue({ id: 'r_admin2', status: 'queued', candidateId: 'c_admin2', charged: 200 }, 202)
  await api('POST', '/api/public/clipper/renders', { token: adminToken, body: { planId: 'p_1', candidateId: 'c_admin2' } })
  enqueue({ id: 'r_admin2', status: 'failed', error: 'gagal', charged: 0, refunded: true }, 200)
  const res = await api('GET', '/api/public/clipper/renders/r_admin2', { token: adminToken })
  assert.equal(res.status, 200)
  assert.equal(res.body.refunded, true)
  assert.equal(res.body.charged, 0)
  const usage = db.prepare("SELECT status, amount FROM clipper_usage WHERE user_id = ? AND ref_id = 'r_admin2'").get(ADMIN_ID) as any
  assert.equal(usage.status, 'refunded')
  assert.equal(usage.amount, CLIPPER_SERVER_CLIP_PRICE, 'jejak biaya server tetap tercatat')
})

test('relay butuh login', async () => {
  const res = await api('POST', '/api/public/clipper/plans', { body: PLAN_BODY })
  assert.equal(res.status, 401)
})

test('pickRenderOptions: enum API diteruskan, field kosong dibuang, hook/effects/background objek utuh', () => {
  assert.deepEqual(pickRenderOptions(undefined), {})
  assert.deepEqual(pickRenderOptions({}), {})
  const picked = pickRenderOptions({
    layout: 'face', aspect: '1:1', captions: false,
    captionStyle: { preset: 'hormozi', effect: 'kinetic', alignment: 'top', fontName: 'Archivo Black', fontColor: '#FFFFFF', highlightColor: '#22D3EE', borderWidth: 5, shadow: 3, uppercase: false, letterSpacing: 2, wordSpacing: 1.2, lineHeight: 1.1, fontWeight: 'black', fontSize: 96, maxChars: 28, baseOpacity: 0.8 },
    hook: { enabled: true, style: 'boom', seconds: 3 },
    effects: { mode: 'emoji', intensity: 'high', animation: 'pop' },
    background: { mode: 'color', color: '#112233' },
    contentType: 'podcast',
  })
  assert.equal(picked.layout, 'face')
  assert.equal(picked.aspect, '1:1')
  assert.equal(picked.captions, false)
  assert.deepEqual(picked.captionStyle, { preset: 'hormozi', effect: 'kinetic', alignment: 'top', fontName: 'Archivo Black', fontColor: '#FFFFFF', highlightColor: '#22D3EE', borderWidth: 5, shadow: 3, uppercase: false, letterSpacing: 2, wordSpacing: 1.2, lineHeight: 1.1, fontWeight: 'black', fontSize: 96, maxChars: 28, baseOpacity: 0.8 })
  assert.deepEqual(picked.hook, { enabled: true, style: 'boom', seconds: 3 })
  assert.deepEqual(picked.effects, { mode: 'emoji', intensity: 'high', animation: 'pop' })
  assert.deepEqual(picked.background, { mode: 'color', color: '#112233' })
  assert.equal(picked.contentType, 'podcast')
})


test('halaman Clipping punya galeri pratinjau preset/animasi + phone preview (bukan dropdown buta)', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'ClipperTool.tsx'), 'utf8')
  const preview = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'clipper', 'ClipperPreview.tsx'), 'utf8')
  for (const needle of ['Live Preview', 'MULAI DARI KEBIASAAN', 'KECIL INI', 'Jeda animasi', '01 · Tempel Link', '02 · Pilih Jenis Momen', '04 · Atur Tampilan', '05 · Export & Hasil', 'Lanjut ke Export', 'Pratinjau tampilan', 'clipper-preview', 'Tampilkan semua', 'Render · Lihat Hasil Asli', 'Render Hasil Asli', 'hasil render asli Cuplik', 'Lambat', 'Contoh teks font', 'eksperimental']) {
    assert.ok(page.includes(needle), `halaman Clipping kehilangan: ${needle}`)
  }
  assert.ok(page.includes('ClipperPhonePreview'), 'phone preview tidak dipasang di halaman')
  assert.ok(page.includes('CaptionSample'), 'contoh subtitle tidak dipasang di halaman')
  for (const v of ['hormozi', 'pill', 'lime', 'oneword', 'cine', 'clean', 'komik', 'bebas', 'heboh', 'gamer', 'hype', 'ketik', 'gelombang', 'warna', 'balik', 'editorial', 'kinetik', 'naik']) {
    assert.ok(preview.includes(`value: '${v}'`), `preset pratinjau hilang: ${v}`)
  }
  for (const v of ['karaoke', 'pop', 'highlight', 'glow', 'oneword', 'none', 'reveal', 'rise', 'bounce', 'slide', 'typewriter', 'shake', 'zoom', 'wave', 'behind', 'kinetic', 'scatter', 'neon', 'colorpop', 'emoji']) {
    assert.ok(preview.includes(`value: '${v}'`), `animasi pratinjau hilang: ${v}`)
  }
  assert.ok(page.includes('captionAlignment') && page.includes('alignment: captionAlignment'), 'alignment subtitle tidak diteruskan')
  // 26 font resmi API ada di komponen pratinjau & panel font terpasang di halaman.
  for (const v of ['Archivo Black', 'Bebas Neue', 'Plus Jakarta Sans', 'Luckiest Guy', 'Permanent Marker', 'Caveat', 'Montserrat ExtraBold']) {
    assert.ok(preview.includes(`value: '${v}'`), `font pratinjau hilang: ${v}`)
  }
  assert.equal((preview.match(/value: '/g) || []).length >= 26 + 19 + 21, true, 'jumlah opsi preset/animasi/font berubah')
  for (const needle of ['fontName', 'fontColor', 'highlightColor', 'borderWidth', 'letterSpacing', 'wordSpacing', 'lineHeight', 'fontWeight', 'uppercase', 'fontSize', 'maxChars', 'baseOpacity']) {
    assert.ok(page.includes(needle), `panel editor kehilangan field: ${needle}`)
  }
  assert.ok(page.includes('captionCustomValue'), 'pratinjau tidak memakai font/warna pilihan member')
})
