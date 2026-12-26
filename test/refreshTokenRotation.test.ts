// Refresh token member: hash di DB + rotasi + dual-read/grace.
// Kontrak yang diuji: token legacy plaintext termigrasi saat boot tanpa
// sesi putus; /refresh merotasi dan token lama hidup selama grace (legacy
// 24 jam, token baru 120 detik); respons grace token baru tidak membawa
// refreshToken; logout/ganti/reset password mencabut current+prev; gerbang
// cookie menerima hash/grace/legacy dan menolak yang sudah dicabut.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import Database from 'better-sqlite3'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-refresh-rotation.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })

const JWT_SECRET = 'test-jwt-secret-refresh-rotation'
const REFRESH_SECRET = 'test-refresh-secret-refresh-rotation'
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = JWT_SECRET
process.env.JWT_REFRESH_SECRET = REFRESH_SECRET

const PASSWORD = 'rahasia123'
const sha256 = (t: string) => crypto.createHash('sha256').update(t, 'utf8').digest('hex')
const legacyToken = (id: number, email: string) =>
  jwt.sign({ id, email, role: 'user', kind: 'refresh' }, REFRESH_SECRET, { expiresIn: '7d' })
const newToken = (id: number, email: string) =>
  jwt.sign({ id, email, role: 'user', kind: 'refresh' }, REFRESH_SECRET, {
    expiresIn: '7d',
    algorithm: 'HS256',
    jwtid: crypto.randomUUID(),
  })

// DB "produksi lama" dibuat SEBELUM server/db.ts diimpor: skema users tanpa
// kolom hash, refresh token masih plaintext. Impor db.ts harus memigrasinya.
const LEGACY_ID = 1
const legacyRefresh = legacyToken(LEGACY_ID, 'legacy@test.local')
{
  const pre = new Database(DB_PATH)
  pre.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      approved INTEGER NOT NULL DEFAULT 0,
      plan TEXT NOT NULL DEFAULT 'free',
      pro_since DATETIME,
      refresh_token TEXT,
      refresh_expires DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`)
  pre.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan, refresh_token, refresh_expires) VALUES (?, ?, ?, 'Legacy', 'user', 1, 'pro', ?, ?)",
  ).run(
    LEGACY_ID,
    'legacy@test.local',
    bcrypt.hashSync(PASSWORD, 10),
    legacyRefresh,
    new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
  )
  pre.close()
}

const db = (await import('../server/db.js')).default as any
const authRoutes = (await import('../server/routes/auth.js')).default
const { requireProPage } = await import('../server/middleware/requireProPage.js')
const { hashRefreshToken, matchRefreshToken, refreshGraceUntil, REFRESH_GRACE_MS, REFRESH_LEGACY_GRACE_MS } =
  await import('../server/lib/refreshToken.js')

const app = express()
app.use(express.json())
app.use('/api/auth', authRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

async function api(method: string, route: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* bukan JSON */ }
  return { status: res.status, body: json, text, setCookie: res.headers.get('set-cookie') || '' }
}

function refreshRow(id: number) {
  return db.prepare(
    'SELECT refresh_token, refresh_token_hash, refresh_expires, refresh_prev_hash, refresh_prev_expires FROM users WHERE id = ?',
  ).get(id) as any
}

async function seedUser(id: number, email: string, opts: { approved?: number; plan?: string } = {}) {
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan, email_verified) VALUES (?, ?, ?, ?, 'user', ?, ?, 1)",
  ).run(id, email, await bcrypt.hash(PASSWORD, 10), `User ${id}`, opts.approved ?? 1, opts.plan ?? 'free')
}

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('unit: matchRefreshToken dual-read + grace, grace dibatasi exp', () => {
  const tok = newToken(99, 'unit@test.local')
  const old = newToken(99, 'unit@test.local')
  const now = Date.now()
  assert.equal(matchRefreshToken({ refresh_token_hash: sha256(tok) }, tok, now), 'current')
  assert.equal(matchRefreshToken({ refresh_token: tok }, tok, now), 'current', 'plaintext legacy diterima')
  assert.equal(
    matchRefreshToken({ refresh_prev_hash: sha256(old), refresh_prev_expires: new Date(now + 60_000).toISOString() }, old, now),
    'prev',
  )
  assert.equal(
    matchRefreshToken({ refresh_prev_hash: sha256(old), refresh_prev_expires: new Date(now - 1).toISOString() }, old, now),
    'none',
    'grace habis ditolak',
  )
  assert.equal(matchRefreshToken({ refresh_token_hash: sha256(tok) }, old, now), 'none')
  assert.equal(matchRefreshToken(null, tok, now), 'none')
  assert.equal(hashRefreshToken(tok), sha256(tok))

  const expSoon = Math.floor(now / 1000) + 3600
  assert.equal(refreshGraceUntil({ exp: expSoon }, now), expSoon * 1000, 'grace legacy tidak melewati exp')
  assert.equal(refreshGraceUntil({ jti: 'x', exp: expSoon + 7 * 24 * 3600 }, now), now + REFRESH_GRACE_MS)
  assert.equal(REFRESH_LEGACY_GRACE_MS, 24 * 3600 * 1000)
})

test('boot migration: plaintext legacy jadi hash, sesi lama tetap bisa refresh + rotasi', async () => {
  const beforeRow = refreshRow(LEGACY_ID)
  assert.equal(beforeRow.refresh_token, null, 'plaintext dikosongkan saat boot')
  assert.equal(beforeRow.refresh_token_hash, sha256(legacyRefresh), 'hash dari token lama yang sama')

  const res = await api('POST', '/api/auth/refresh', { refreshToken: legacyRefresh })
  assert.equal(res.status, 200, res.text)
  assert.ok(res.body.token)
  const rotated: string = res.body.refreshToken
  assert.ok(rotated && rotated !== legacyRefresh, 'refresh merotasi token')
  assert.ok((jwt.decode(rotated) as any).jti, 'token baru punya jti')
  assert.ok(res.setCookie.includes(`arkx_session=${rotated}`), 'cookie ikut token hasil rotasi')

  const row = refreshRow(LEGACY_ID)
  assert.equal(row.refresh_token, null)
  assert.equal(row.refresh_token_hash, sha256(rotated))
  assert.equal(row.refresh_prev_hash, sha256(legacyRefresh), 'token legacy masuk grace')
  const graceMs = new Date(row.refresh_prev_expires).getTime() - Date.now()
  assert.ok(graceMs > 23 * 3600 * 1000 && graceMs <= REFRESH_LEGACY_GRACE_MS, `grace legacy ~24 jam, dapat ${graceMs}ms`)

  // Klien lama yang tidak menyimpan hasil rotasi masih bisa memakai token
  // legacy selama grace; batas grace tidak diperpanjang, dan responsnya
  // membawa token current baru untuk klien yang sudah versi baru.
  const graceRes = await api('POST', '/api/auth/refresh', { refreshToken: legacyRefresh })
  assert.equal(graceRes.status, 200, graceRes.text)
  const rotated2: string = graceRes.body.refreshToken
  assert.ok(rotated2 && rotated2 !== rotated)
  const row2 = refreshRow(LEGACY_ID)
  assert.equal(row2.refresh_token_hash, sha256(rotated2))
  assert.equal(row2.refresh_prev_hash, sha256(legacyRefresh))
  assert.equal(row2.refresh_prev_expires, row.refresh_prev_expires, 'grace legacy tidak diperpanjang')

  // Token current perantara yang tidak pernah diterima klien mana pun mati.
  const stale = await api('POST', '/api/auth/refresh', { refreshToken: rotated })
  assert.equal(stale.status, 401)

  // Rotasi token baru: grace pendek 120 detik.
  const res3 = await api('POST', '/api/auth/refresh', { refreshToken: rotated2 })
  assert.equal(res3.status, 200, res3.text)
  const rotated3: string = res3.body.refreshToken
  const row3 = refreshRow(LEGACY_ID)
  assert.equal(row3.refresh_prev_hash, sha256(rotated2))
  const grace3Ms = new Date(row3.refresh_prev_expires).getTime() - Date.now()
  assert.ok(grace3Ms > 0 && grace3Ms <= REFRESH_GRACE_MS, `grace token baru <=120 detik, dapat ${grace3Ms}ms`)

  // Tab yang kalah balapan rotasi (token baru dari grace): dapat access
  // token, TANPA refreshToken, dan DB tidak dirotasi lagi.
  const race = await api('POST', '/api/auth/refresh', { refreshToken: rotated2 })
  assert.equal(race.status, 200, race.text)
  assert.ok(race.body.token)
  assert.equal(race.body.refreshToken, undefined)
  assert.equal(refreshRow(LEGACY_ID).refresh_token_hash, sha256(rotated3), 'tidak ada rotasi kedua')

  // Grace habis: token prev ditolak, token current tetap jalan.
  db.prepare('UPDATE users SET refresh_prev_expires = ? WHERE id = ?')
    .run(new Date(Date.now() - 1000).toISOString(), LEGACY_ID)
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: rotated2 })).status, 401)
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: rotated3 })).status, 200)
})

test('login: hanya hash yang disimpan, prev dikosongkan, token selalu unik', async () => {
  await seedUser(2, 'login@test.local')
  const first = await api('POST', '/api/auth/login', { email: 'login@test.local', password: PASSWORD })
  assert.equal(first.status, 200, first.text)
  const row = refreshRow(2)
  assert.equal(row.refresh_token, null, 'tidak ada plaintext di DB')
  assert.equal(row.refresh_token_hash, sha256(first.body.refreshToken))
  assert.equal(row.refresh_prev_hash, null)
  assert.ok((jwt.decode(first.body.refreshToken) as any).jti)

  const second = await api('POST', '/api/auth/login', { email: 'login@test.local', password: PASSWORD })
  assert.notEqual(second.body.refreshToken, first.body.refreshToken, 'login di detik yang sama tetap beda token (jti)')
  // Sesi sebelumnya mati total setelah login baru (tidak ada grace login).
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: first.body.refreshToken })).status, 401)
})

test('dual-read: baris plaintext yang muncul setelah boot tetap diterima lalu dibersihkan', async () => {
  await seedUser(3, 'dualread@test.local')
  const tok = legacyToken(3, 'dualread@test.local')
  db.prepare('UPDATE users SET refresh_token = ?, refresh_expires = ? WHERE id = ?')
    .run(tok, new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(), 3)
  const res = await api('POST', '/api/auth/refresh', { refreshToken: tok })
  assert.equal(res.status, 200, res.text)
  const row = refreshRow(3)
  assert.equal(row.refresh_token, null, 'plaintext dibersihkan pada rotasi')
  assert.equal(row.refresh_token_hash, sha256(res.body.refreshToken))
  assert.equal(row.refresh_prev_hash, sha256(tok))
})

test('refresh: token salah / belum approved ditolak tanpa rotasi', async () => {
  await seedUser(4, 'pending@test.local', { approved: 0 })
  const tok = newToken(4, 'pending@test.local')
  db.prepare('UPDATE users SET refresh_token_hash = ?, refresh_expires = ? WHERE id = ?')
    .run(sha256(tok), new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(), 4)
  const res = await api('POST', '/api/auth/refresh', { refreshToken: tok })
  assert.equal(res.status, 403)
  assert.equal(refreshRow(4).refresh_token_hash, sha256(tok), 'tidak ada rotasi untuk akun pending')
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: newToken(4, 'pending@test.local') })).status, 401)
})

test('logout mencabut current + prev dan membersihkan cookie', async () => {
  await seedUser(5, 'logout@test.local')
  const login = await api('POST', '/api/auth/login', { email: 'logout@test.local', password: PASSWORD })
  const rotated = await api('POST', '/api/auth/refresh', { refreshToken: login.body.refreshToken })
  assert.equal(rotated.status, 200)
  const out = await api('POST', '/api/auth/logout', { refreshToken: rotated.body.refreshToken })
  assert.equal(out.status, 200)
  assert.match(out.setCookie, /arkx_session=;/)
  const row = refreshRow(5)
  assert.deepEqual(
    [row.refresh_token, row.refresh_token_hash, row.refresh_expires, row.refresh_prev_hash, row.refresh_prev_expires],
    [null, null, null, null, null],
  )
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: rotated.body.refreshToken })).status, 401)
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: login.body.refreshToken })).status, 401, 'prev grace ikut dicabut')
})

test('ganti password mencabut current + prev', async () => {
  await seedUser(6, 'ganti@test.local')
  const login = await api('POST', '/api/auth/login', { email: 'ganti@test.local', password: PASSWORD })
  const rotated = await api('POST', '/api/auth/refresh', { refreshToken: login.body.refreshToken })
  const change = await api(
    'POST',
    '/api/auth/change-password',
    { old_password: PASSWORD, new_password: 'password-baru-123' },
    { Authorization: `Bearer ${rotated.body.token}` },
  )
  assert.equal(change.status, 200, change.text)
  assert.match(change.setCookie, /arkx_session=;/)
  const row = refreshRow(6)
  assert.deepEqual([row.refresh_token_hash, row.refresh_prev_hash], [null, null])
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: rotated.body.refreshToken })).status, 401)
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: login.body.refreshToken })).status, 401)
})

test('reset password mencabut current + prev dan membersihkan cookie', async () => {
  await seedUser(7, 'reset@test.local')
  const login = await api('POST', '/api/auth/login', { email: 'reset@test.local', password: PASSWORD })
  const rotated = await api('POST', '/api/auth/refresh', { refreshToken: login.body.refreshToken })
  db.prepare('UPDATE users SET reset_token = ?, reset_expires = ? WHERE id = ?')
    .run('token-reset-uji', new Date(Date.now() + 15 * 60 * 1000).toISOString(), 7)
  const reset = await api('POST', '/api/auth/reset-password', { token: 'token-reset-uji', password: 'password-reset-123' })
  assert.equal(reset.status, 200, reset.text)
  assert.match(reset.setCookie, /arkx_session=;/, 'cookie sesi dibersihkan saat reset')
  const row = refreshRow(7)
  assert.deepEqual(
    [row.refresh_token, row.refresh_token_hash, row.refresh_prev_hash, row.refresh_prev_expires],
    [null, null, null, null],
  )
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: rotated.body.refreshToken })).status, 401)
  assert.equal((await api('POST', '/api/auth/refresh', { refreshToken: login.body.refreshToken })).status, 401)
})

test('gerbang cookie Pro: hash current, prev grace, dan legacy lolos; yang dicabut ditolak', async () => {
  await seedUser(8, 'gate@test.local', { plan: 'pro' })
  const current = newToken(8, 'gate@test.local')
  const prev = newToken(8, 'gate@test.local')
  const runGate = (cookieToken: string) => {
    let nextCalled = false
    const res: any = {
      redirectedTo: undefined as string | undefined,
      redirect(_code: number, url: string) { res.redirectedTo = url; return res },
      status() { return res },
      set() { return res },
      send() { return res },
    }
    requireProPage(
      { headers: { cookie: `arkx_session=${cookieToken}` }, originalUrl: '/studio/' } as any,
      res,
      () => { nextCalled = true },
    )
    return nextCalled
  }

  db.prepare('UPDATE users SET refresh_token_hash = ?, refresh_prev_hash = ?, refresh_prev_expires = ? WHERE id = ?')
    .run(sha256(current), sha256(prev), new Date(Date.now() + 60_000).toISOString(), 8)
  assert.equal(runGate(current), true, 'cookie token current (hash) lolos')
  assert.equal(runGate(prev), true, 'cookie token prev dalam grace lolos')

  db.prepare('UPDATE users SET refresh_prev_expires = ? WHERE id = ?')
    .run(new Date(Date.now() - 1000).toISOString(), 8)
  assert.equal(runGate(prev), false, 'prev lewat grace ditolak')

  const legacy = legacyToken(8, 'gate@test.local')
  db.prepare('UPDATE users SET refresh_token = ?, refresh_token_hash = NULL, refresh_prev_hash = NULL WHERE id = ?')
    .run(legacy, 8)
  assert.equal(runGate(legacy), true, 'cookie legacy plaintext (dual-read) lolos')

  db.prepare('UPDATE users SET refresh_token = NULL WHERE id = ?').run(8)
  assert.equal(runGate(legacy), false, 'sesi dicabut ditolak')
})

test('klien authStore.refresh menyimpan token rotasi dan tidak menimpa saat respons grace', async () => {
  const store = new Map<string, string>()
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }
  const originalFetch = globalThis.fetch
  try {
    const { useAuthStore } = await import('../src/stores/authStore.js')
    store.set('arkxmotion_refresh', 'token-lama')
    useAuthStore.setState({ refreshToken: 'token-lama' })

    let sentBody = ''
    globalThis.fetch = (async (_url: any, init: any) => {
      sentBody = String(init?.body ?? '')
      return Response.json({ token: 'access-baru', refreshToken: 'token-rotasi' })
    }) as typeof fetch
    assert.equal(await useAuthStore.getState().refresh(), true)
    assert.equal(JSON.parse(sentBody).refreshToken, 'token-lama')
    assert.equal(store.get('arkxmotion_refresh'), 'token-rotasi', 'token rotasi tersimpan')
    assert.equal(useAuthStore.getState().refreshToken, 'token-rotasi')

    // Tab lain merotasi: localStorage lebih baru dari state in-memory.
    store.set('arkxmotion_refresh', 'token-tab-lain')
    globalThis.fetch = (async (_url: any, init: any) => {
      sentBody = String(init?.body ?? '')
      return Response.json({ token: 'access-grace' }) // respons grace: tanpa refreshToken
    }) as typeof fetch
    assert.equal(await useAuthStore.getState().refresh(), true)
    assert.equal(JSON.parse(sentBody).refreshToken, 'token-tab-lain', 'membaca localStorage bersama lebih dulu')
    assert.equal(store.get('arkxmotion_refresh'), 'token-tab-lain', 'respons grace tidak menimpa token current')
  } finally {
    globalThis.fetch = originalFetch
    delete (globalThis as any).localStorage
  }
})
