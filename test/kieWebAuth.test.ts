// ─── Jalur web-auth Kie AI (kind 'web') ─────────────────────────────────────
// Token pool kind web = nilai cookie `authorization` login kie.ai. Diuji
// dengan upstream mock (tanpa jaringan / token asli):
//   1. Migrasi skema CHECK kind ('key','web'): id + sqlite_sequence utuh,
//      baris rejected lama TIDAK auto-convert, idempoten.
//   2. Add bulk web + konversi baris key rejected → web (gerbang aktivasi).
//   3. Probe web: kredit data.credit, 401 = sesi mati (rejected),
//      429 = transient dengan retry backoff terbatas.
//   4. Relay submit/status/credit web: cookie + forwarder + forward-path,
//      afinitas task, rotasi web → key saat 401, token tidak bocor.
//   5. Suno key-only (kandidat web tidak eligible).
//   6. Upload: web tidak dipakai ke redpanda; tanpa key tapi ada web →
//      fallback storage server berkunci UUID, respons {downloadUrl} sama.
//   7. Admin API kind whitelist; providerMasterKey web-only terkonfigurasi
//      dan probe generik tidak mengirim cookie sebagai Bearer.
//   8. Sweeper checkKieTask sadar kind token pembuat task.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import Database from 'better-sqlite3'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.join(__dirname, '..')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-kie-web-'))
const DB_PATH = path.join(TMP, 'kie-web.db')
const UPLOAD_DIR = path.join(TMP, 'uploads')

process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.UPLOAD_DIR = UPLOAD_DIR
process.env.KIE_WEB_MIN_INTERVAL_MS = '0'
const JWT_SECRET = 'kie-web-auth-test-secret'
process.env.JWT_SECRET = JWT_SECRET
delete process.env.KIE_MASTER_API_KEY
for (const k of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_PUBLIC_URL']) {
  delete process.env[k]
}

const db = (await import('../server/db.js')).default as any
const adminRoutes = (await import('../server/routes/admin.js')).default
const publicEmixKieRoutes = (await import('../server/routes/publicEmixKie.js')).default
const {
  kiePoolAddBulk, kiePoolCandidates, kiePoolDeleteAll, kiePoolList,
  kiePoolSummary, kiePoolTokenById, kieProbePoolToken,
  kieRememberTaskToken, kieTaskTokenId,
} = await import('../server/lib/kiePool.js')
const { checkMasterKey, masterKey, masterKeyStatus, KIE_WEB_POOL_PLACEHOLDER } =
  await import('../server/lib/providerMasterKey.js')
const { checkKieTask } = await import('../server/lib/stuckChargeSweeper.js')

const ADMIN_ID = 1
const adminToken = jwt.sign({ id: ADMIN_ID, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)
const SERVER_KEY = '__arkxmotion_server_key__'
const WEB_TOKEN = '11111111-2222-3333-4444-555555555555'
const WEB_TOKEN_2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const KEY_TOKEN = 'key-pool-uji-1'

const app = express()
app.use(express.json({ limit: '80mb' }))
app.use('/api/admin', adminRoutes)
app.use('/api/public/emixkie', publicEmixKieRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Admin Uji', 'admin', 1)")
    .run(ADMIN_ID, 'admin@test.local')
})

beforeEach(() => {
  delete process.env.KIE_MASTER_API_KEY
  kiePoolDeleteAll()
  db.prepare('DELETE FROM kie_task_token').run()
  try { db.prepare('DELETE FROM provider_job_owner').run() } catch { /* tabel dibuat lazily */ }
  db.prepare("DELETE FROM app_settings WHERE key = 'kie_master_api_key'").run()
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  fs.rmSync(TMP, { recursive: true, force: true })
})

const realFetch = globalThis.fetch

function mockKieFetch(handler: (url: string, init: any) => Response | null) {
  const calls: Array<{ url: string; init: any }> = []
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input)
    if (url.startsWith(base)) return realFetch(input, init)
    calls.push({ url, init })
    const res = handler(url, init)
    if (res) return res
    return jsonResponse({ code: 404, msg: 'not found' }, 404)
  }) as typeof fetch
  return { calls, restore: () => { globalThis.fetch = realFetch } }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function api(method: string, p: string, opts: { body?: unknown; token?: string; headers?: Record<string, string> } = {}) {
  const res = await realFetch(`${base}${p}`, {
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

function relay(body: Record<string, unknown>) {
  return api('POST', '/api/public/emixkie', {
    headers: { 'X-App-Token': adminToken },
    body: { provider: 'kie', apiKey: SERVER_KEY, ...body },
  })
}

const MOTION_PAYLOAD = {
  model: 'kling-2.6/motion-control',
  input: {
    prompt: 'ikuti gerakan',
    input_urls: ['https://cdn.example/ref.jpg'],
    video_urls: ['https://cdn.example/ref.mp4'],
    mode: '720p',
  },
}
const SUNO_PAYLOAD = {
  model: 'ai-music-api/generate',
  input: { custom_mode: false, instrumental: false, model: 'V5', prompt: 'lagu uji' },
}

function setCredit(token: string, credit: number) {
  db.prepare('UPDATE kie_master_token SET credit_balance = ? WHERE token = ?').run(credit, token)
}

// ── 1. Migrasi skema ────────────────────────────────────────────────────────

test('migrasi skema: CHECK kind web, id + sequence dipertahankan, rejected tidak auto-convert, idempoten', () => {
  const oldDbPath = path.join(TMP, 'old-schema.db')
  const old = new Database(oldDbPath)
  old.exec(`
    CREATE TABLE kie_master_token (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL DEFAULT '',
      token TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL DEFAULT 'key' CHECK(kind IN ('key')),
      account TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'cooldown', 'rejected')),
      cooldown_until INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      last_used_at INTEGER,
      credit_balance REAL,
      credit_checked_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`)
  const ins = old.prepare(
    'INSERT INTO kie_master_token (id, label, token, kind, status, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1)',
  )
  ins.run(5, 'lama rejected', WEB_TOKEN, 'key', 'rejected', 'Token ditolak Kie AI (401/403)')
  ins.run(9, 'lama aktif', KEY_TOKEN, 'key', 'active', '')
  // Sequence lebih besar dari id terbesar (baris 20 pernah dihapus).
  old.prepare("UPDATE sqlite_sequence SET seq = 20 WHERE name = 'kie_master_token'").run()
  old.close()

  const scriptPath = path.join(TMP, 'migrate-check.mts')
  fs.writeFileSync(scriptPath, `
    const db = (await import(process.env.DB_MODULE)).default
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='kie_master_token'").get().sql
    const rows = db.prepare('SELECT id, kind, status FROM kie_master_token ORDER BY id').all()
    const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='kie_master_token'").get()?.seq
    const res = db.prepare(
      "INSERT INTO kie_master_token (label, token, kind, status, created_at, updated_at) VALUES ('baru', ?, 'web', 'active', 1, 1)",
    ).run('ffffffff-0000-1111-2222-333333333333-' + Date.now())
    console.log(JSON.stringify({ sql, rows, seq, newId: Number(res.lastInsertRowid) }))
    db.close()
  `)
  const run = () => {
    const r = spawnSync('npx', ['tsx', scriptPath], {
      cwd: REPO,
      encoding: 'utf8',
      env: {
        ...process.env,
        ARKXMOTION_DB_PATH: oldDbPath,
        DB_MODULE: pathToFileURL(path.join(REPO, 'server', 'db.ts')).href,
      },
    })
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout.trim().split('\n').at(-1)!)
  }

  const pertama = run()
  assert.match(pertama.sql, /CHECK\(kind IN \('key', 'web'\)\)/)
  assert.deepEqual(pertama.rows, [
    { id: 5, kind: 'key', status: 'rejected' },
    { id: 9, kind: 'key', status: 'active' },
  ], 'baris lama utuh, rejected TIDAK auto-convert ke web')
  assert.equal(pertama.seq, 20, 'sqlite_sequence dipertahankan')
  assert.ok(pertama.newId > 20, `id baru tidak memakai ulang id lama (dapat ${pertama.newId})`)

  const kedua = run()
  assert.match(kedua.sql, /'web'/, 'jalan kedua idempoten')
  assert.equal(kedua.rows.length, 3)
})

// ── 2. Add bulk + konversi ──────────────────────────────────────────────────

test('add bulk web: konversi baris key rejected → web (id sama, aktif, bersih), duplikat kind sama skipped', () => {
  kiePoolAddBulk(WEB_TOKEN, 'batch lama')
  const idLama = kiePoolList()[0].id
  db.prepare(
    "UPDATE kie_master_token SET status='rejected', cooldown_until=9999999999999, last_error='ditolak', credit_balance=3, credit_checked_at=123 WHERE id=?",
  ).run(idLama)

  const hasil = kiePoolAddBulk(`authorization=${WEB_TOKEN}\n${WEB_TOKEN_2}`, 'batch web', 'web')
  assert.equal(hasil.converted, 1)
  assert.equal(hasil.added, 1)
  assert.equal(hasil.skipped, 0)

  const rows = kiePoolList()
  assert.equal(rows.length, 2)
  const converted = rows.find((r) => r.id === idLama)!
  assert.equal(converted.kind, 'web')
  assert.equal(converted.status, 'active')
  assert.equal(converted.cooldown_until, 0)
  assert.equal(converted.last_error, '')
  assert.equal(converted.credit_balance, null)
  assert.equal(converted.label, 'batch web')

  const lagi = kiePoolAddBulk(WEB_TOKEN, '', 'web')
  assert.deepEqual([lagi.added, lagi.converted, lagi.skipped], [0, 0, 1], 'duplikat kind sama tetap skipped')

  const summary = kiePoolSummary()
  assert.equal(summary.byKind.web.total, 2)
  assert.equal(summary.byKind.web.usable, 2)
  assert.equal(summary.byKind.key.total, 0)

  const cand = kiePoolCandidates()
  assert.ok(cand.every((c) => c.kind === 'web'))
  assert.equal(kiePoolTokenById(idLama)?.kind, 'web')
  assert.equal(kiePoolCandidates({ kinds: ['key'] }).length, 0)
})

// ── 3. Probe web ────────────────────────────────────────────────────────────

test('probe web sukses: cookie authorization + Origin/Referer, tanpa Bearer, data.credit terbaca', async () => {
  const m = mockKieFetch(() => jsonResponse({ code: 200, msg: 'success', data: { credit: 80 } }))
  try {
    const hasil = await kieProbePoolToken(WEB_TOKEN, { kind: 'web' })
    assert.equal(hasil.ok, true)
    assert.equal(hasil.creditBalance, 80)
    assert.equal(m.calls.length, 1)
    assert.equal(m.calls[0].url, 'https://api.kie.ai/client/v1/user/credit')
    const h = m.calls[0].init.headers
    assert.equal(h.Cookie, `authorization=${WEB_TOKEN}`)
    assert.equal(h.Origin, 'https://kie.ai')
    assert.equal(h.Referer, 'https://kie.ai/')
    assert.equal(h.Authorization, undefined)
  } finally { m.restore() }
})

test('probe web 401 = sesi mati rejected; 429 di-retry backoff lalu sukses / persisten transient', async () => {
  let mode: '401' | '429-lalu-ok' | '429-terus' = '401'
  let calls = 0
  const m = mockKieFetch(() => {
    calls += 1
    if (mode === '401') return jsonResponse({ code: 401, msg: 'Not logged in' })
    if (mode === '429-lalu-ok' && calls > 1) return jsonResponse({ code: 200, data: { credit: 12 } })
    return jsonResponse({ code: 429, msg: 'Your call frequency is too high' })
  })
  try {
    const mati = await kieProbePoolToken(WEB_TOKEN, { kind: 'web', retryDelayMs: 1 })
    assert.equal(mati.rejected, true)
    assert.equal(mati.status, 401)
    assert.match(mati.message, /login ulang/)

    mode = '429-lalu-ok'; calls = 0
    const pulih = await kieProbePoolToken(WEB_TOKEN, { kind: 'web', retryDelayMs: 1 })
    assert.equal(pulih.ok, true)
    assert.equal(pulih.creditBalance, 12)
    assert.equal(calls, 2, '429 web di-retry terbatas')

    mode = '429-terus'; calls = 0
    const rate = await kieProbePoolToken(WEB_TOKEN, { kind: 'web', retries: 1, retryDelayMs: 1 })
    assert.equal(rate.ok, false)
    assert.equal(rate.transient, true)
    assert.equal(rate.rejected, false)
    assert.equal(calls, 2)
  } finally { m.restore() }
})

// ── 4. Relay web ────────────────────────────────────────────────────────────

test('relay submit+status+credit web: forwarder + forward-path + cookie, afinitas task, token tidak bocor', async () => {
  kiePoolAddBulk(WEB_TOKEN, 'web uji', 'web')
  const webId = kiePoolList()[0].id
  const m = mockKieFetch((url) => {
    if (url.includes('/client/v1/user/credit')) return jsonResponse({ code: 200, data: { credit: 80 } })
    if (url.includes('/playground/forwardByLogin')) return jsonResponse({ code: 200, data: { taskId: 'task-web-1', state: 'success' } })
    return null
  })
  try {
    const submit = await relay({ action: 'submit', payload: MOTION_PAYLOAD })
    assert.equal(submit.data.ok, true)
    assert.equal(submit.data.data.taskId, 'task-web-1')
    assert.ok(!JSON.stringify(submit.data).includes(WEB_TOKEN), 'token web tidak boleh keluar ke browser')
    assert.equal(kieTaskTokenId('task-web-1'), webId, 'afinitas task → token web pembuatnya')

    const submitCall = m.calls.find((c) => c.url.includes('forwardByLogin'))!
    assert.equal(submitCall.url, 'https://api.kie.ai/api/v1/playground/forwardByLogin')
    assert.equal(submitCall.init.method, 'POST')
    assert.equal(submitCall.init.headers.Cookie, `authorization=${WEB_TOKEN}`)
    assert.equal(submitCall.init.headers['X-Kie-Forward-Path'], '/api/v1/jobs/createTask')
    assert.equal(submitCall.init.headers.Authorization, undefined)
    assert.deepEqual(JSON.parse(submitCall.init.body), MOTION_PAYLOAD)

    const status = await relay({ action: 'status', taskId: 'task-web-1' })
    assert.equal(status.data.ok, true)
    const statusCall = m.calls.filter((c) => c.url.includes('forwardByLogin')).at(-1)!
    assert.equal(statusCall.url, 'https://api.kie.ai/api/v1/playground/forwardByLogin?taskId=task-web-1')
    assert.equal(statusCall.init.method, 'GET')
    assert.equal(statusCall.init.headers['X-Kie-Forward-Path'], '/api/v1/jobs/recordInfo')
    assert.equal(statusCall.init.headers.Cookie, `authorization=${WEB_TOKEN}`)

    const credit = await relay({ action: 'credit' })
    assert.equal(credit.data.ok, true)
    assert.equal(credit.data.data.credit, 80)
    const creditCall = m.calls.find((c) => c.url.includes('/client/v1/user/credit'))!
    assert.equal(creditCall.init.headers.Cookie, `authorization=${WEB_TOKEN}`)
  } finally { m.restore() }
})

test('rotasi submit: web 401 (sesi mati) → rejected, lanjut token key Bearer berhasil', async () => {
  kiePoolAddBulk(WEB_TOKEN, 'web', 'web')
  kiePoolAddBulk(KEY_TOKEN, 'key')
  setCredit(WEB_TOKEN, 80) // web dicoba dulu (skor kredit lebih tinggi)
  setCredit(KEY_TOKEN, 10)
  const m = mockKieFetch((url) => {
    if (url.includes('/playground/forwardByLogin')) return jsonResponse({ code: 401, msg: 'Not logged in' })
    if (url.includes('/jobs/createTask')) return jsonResponse({ code: 200, data: { taskId: 'task-key-1' } })
    return null
  })
  try {
    const submit = await relay({ action: 'submit', payload: MOTION_PAYLOAD })
    assert.equal(submit.data.ok, true)
    assert.equal(submit.data.data.taskId, 'task-key-1')
    assert.equal(m.calls.length, 2)
    assert.ok(m.calls[0].url.includes('forwardByLogin'), 'web dicoba pertama')
    assert.equal(m.calls[1].init.headers.Authorization, `Bearer ${KEY_TOKEN}`)
    const webRow = kiePoolList().find((r) => r.kind === 'web')!
    assert.equal(webRow.status, 'rejected', 'sesi web mati ditandai rejected')
    const keyRow = kiePoolList().find((r) => r.kind === 'key')!
    assert.equal(kieTaskTokenId('task-key-1'), keyRow.id)
  } finally { m.restore() }
})

// ── 5. Suno key-only ────────────────────────────────────────────────────────

test('Suno: kandidat web tidak eligible; dengan key+web hanya key yang dipakai', async () => {
  kiePoolAddBulk(WEB_TOKEN, 'web', 'web')
  const m = mockKieFetch((url) => {
    if (url.includes('/jobs/createTask')) return jsonResponse({ code: 200, data: { taskId: 'task-suno-1' } })
    return jsonResponse({ code: 500, msg: 'tidak boleh dipanggil' })
  })
  try {
    const hanyaWeb = await relay({ action: 'submit', payload: SUNO_PAYLOAD })
    assert.equal(hanyaWeb.status, 400)
    assert.match(hanyaWeb.data.error, /Suno.*API key/)
    assert.equal(m.calls.length, 0, 'web tidak boleh submit Suno')

    kiePoolAddBulk(KEY_TOKEN, 'key')
    setCredit(WEB_TOKEN, 999)
    setCredit(KEY_TOKEN, 10)
    const denganKey = await relay({ action: 'submit', payload: SUNO_PAYLOAD })
    assert.equal(denganKey.data.ok, true)
    assert.equal(m.calls.length, 1)
    assert.ok(m.calls[0].url.includes('/jobs/createTask'))
    assert.equal(m.calls[0].init.headers.Authorization, `Bearer ${KEY_TOKEN}`)
    assert.equal(m.calls[0].init.headers.Cookie, undefined)
  } finally { m.restore() }
})

// ── 6. Upload ───────────────────────────────────────────────────────────────

test('upload tanpa key tapi ada web: fallback storage server, URL berkunci UUID, redpanda tidak dipanggil', async () => {
  kiePoolAddBulk(WEB_TOKEN, 'web', 'web')
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(64, 7),
  ])
  const m = mockKieFetch(() => jsonResponse({ code: 500, msg: 'tidak boleh dipanggil' }))
  try {
    const res = await relay({
      action: 'upload',
      fileName: 'ref.png',
      mimeType: 'image/png',
      folder: 'arkxmotion',
      dataBase64: png.toString('base64'),
    })
    assert.equal(res.data.ok, true)
    const url = String(res.data.data.downloadUrl)
    assert.match(url, /\/api\/public\/r2-file\/kie-uploads\/[0-9a-f-]{36}\.png$/)
    assert.equal(m.calls.length, 0, 'token web tidak dipakai upload redpanda')
    const key = url.split('/api/public/r2-file/')[1]
    assert.ok(fs.existsSync(path.join(UPLOAD_DIR, key)), 'file tersimpan di storage server')
  } finally { m.restore() }
})

test('upload video MP4 tanpa key tapi ada web: fallback storage server .mp4, redpanda tidak dipanggil', async () => {
  // Regresi insiden 30 Des 2026: referensi video Motion Control harus
  // sama seperti gambar — disimpan di storage server, bukan redpanda.
  kiePoolAddBulk(WEB_TOKEN, 'web', 'web')
  const mp4 = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from('ftypisom', 'ascii'),
    Buffer.alloc(256, 3),
  ])
  const m = mockKieFetch(() => jsonResponse({ code: 500, msg: 'tidak boleh dipanggil' }))
  try {
    const res = await relay({
      action: 'upload',
      fileName: 'ref.mp4',
      mimeType: 'video/mp4',
      folder: 'chatgoplus32/motion/videos',
      dataBase64: mp4.toString('base64'),
    })
    assert.equal(res.data.ok, true)
    const url = String(res.data.data.downloadUrl)
    assert.match(url, /\/api\/public\/r2-file\/kie-uploads\/[0-9a-f-]{36}\.mp4$/)
    assert.equal(m.calls.length, 0, 'token web tidak dipakai upload redpanda untuk video')
    const key = url.split('/api/public/r2-file/')[1]
    const tersimpan = fs.readFileSync(path.join(UPLOAD_DIR, key))
    assert.ok(tersimpan.equals(mp4), 'isi MP4 tersimpan utuh di storage server')
  } finally { m.restore() }
})

test('upload dengan kandidat key: tetap redpanda Bearer (perilaku lama)', async () => {
  kiePoolAddBulk(WEB_TOKEN, 'web', 'web')
  kiePoolAddBulk(KEY_TOKEN, 'key')
  setCredit(WEB_TOKEN, 999)
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 1)])
  const m = mockKieFetch((url) => {
    if (url.includes('redpandaai')) return jsonResponse({ code: 200, data: { downloadUrl: 'https://cdn.example/up.png' } })
    return null
  })
  try {
    const res = await relay({
      action: 'upload', fileName: 'ref.png', mimeType: 'image/png', dataBase64: png.toString('base64'),
    })
    assert.equal(res.data.ok, true)
    assert.equal(res.data.data.downloadUrl, 'https://cdn.example/up.png')
    assert.equal(m.calls.length, 1)
    assert.equal(m.calls[0].init.headers.Authorization, `Bearer ${KEY_TOKEN}`, 'upload memakai key, bukan web berkredit lebih tinggi')
  } finally { m.restore() }
})

// ── 7. Admin API + providerMasterKey ────────────────────────────────────────

test('admin API: POST kind web + konversi dilaporkan, kind bogus 400, token tidak tampil', async () => {
  kiePoolAddBulk(WEB_TOKEN, 'lama')
  db.prepare("UPDATE kie_master_token SET status='rejected'").run()

  const bogus = await api('POST', '/api/admin/kie/pool', { token: adminToken, body: { tokens: WEB_TOKEN_2, kind: 'cookie' } })
  assert.equal(bogus.status, 400)

  const res = await api('POST', '/api/admin/kie/pool', {
    token: adminToken,
    body: { tokens: WEB_TOKEN, label: 'web admin', kind: 'web' },
  })
  assert.equal(res.status, 200)
  assert.equal(res.data.converted, 1)
  assert.equal(res.data.tokens[0].kind, 'web')
  assert.equal(res.data.tokens[0].status, 'active')
  assert.equal(res.data.summary.byKind.web.total, 1)
  assert.ok(!JSON.stringify(res.data).includes(WEB_TOKEN), 'nilai token tidak pernah dikirim ke browser')
})

test('providerMasterKey web-only: terkonfigurasi, masterKey bukan cookie, probe generik pakai cookie bukan Bearer', async () => {
  kiePoolAddBulk(WEB_TOKEN, 'web', 'web')
  assert.equal(masterKeyStatus('kie').configured, true)
  assert.equal(masterKey('kie'), KIE_WEB_POOL_PLACEHOLDER)
  const m = mockKieFetch(() => jsonResponse({ code: 200, data: { credit: 80 } }))
  try {
    const hasil = await checkMasterKey('kie')
    assert.equal(hasil.ok, true)
    assert.match(hasil.detail || '', /80 kredit/)
    assert.equal(m.calls[0].url, 'https://api.kie.ai/client/v1/user/credit')
    assert.equal(m.calls[0].init.headers.Cookie, `authorization=${WEB_TOKEN}`)
    assert.equal(m.calls[0].init.headers.Authorization, undefined, 'cookie web tidak boleh dikirim sebagai Bearer')
  } finally { m.restore() }
})

// ── 8. Sweeper ──────────────────────────────────────────────────────────────

test('sweeper checkKieTask: task milik token web dipoll lewat forwarder cookie', async () => {
  kiePoolAddBulk(WEB_TOKEN, 'web', 'web')
  const webId = kiePoolList()[0].id
  kieRememberTaskToken('task-sweep-web', webId)
  const calls: Array<{ url: string; init: any }> = []
  const fetchImpl = (async (input: any, init: any) => {
    calls.push({ url: String(input), init })
    return jsonResponse({ code: 200, data: { state: 'success' } })
  }) as typeof fetch
  const hasil = await checkKieTask('task-sweep-web', fetchImpl)
  assert.equal(hasil, 'completed')
  assert.equal(calls[0].url, 'https://api.kie.ai/api/v1/playground/forwardByLogin?taskId=task-sweep-web')
  assert.equal(calls[0].init.headers['X-Kie-Forward-Path'], '/api/v1/jobs/recordInfo')
  assert.equal(calls[0].init.headers.Cookie, `authorization=${WEB_TOKEN}`)
  assert.equal(calls[0].init.headers.Authorization, undefined)
})
