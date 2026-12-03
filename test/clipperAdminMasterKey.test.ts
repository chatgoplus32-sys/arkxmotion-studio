// ─── Rute admin master-key Clipper (cuplik.online) ─────────────────────────
//
// Admin harus bisa menyimpan kunci server untuk provider `clipper` dari
// dashboard; tanpa rute ini fitur Clipper tidak bisa diaktifkan sama sekali.
// Yang dikunci di sini:
//  1. Empat rute (`GET`/`PUT`/`DELETE`/`POST .../check`) benar-benar terdaftar
//     untuk `clipper` — bukan hanya seavi/posbot.
//  2. Nilai kunci TIDAK PERNAH muncul di respons mana pun (hanya status
//     `configured`/`source`), persis seperti seavi/posbot.
//  3. `check` menembak probe `GET {CUPLIK_BASE}/me` memakai Bearer kunci.
//  4. Hanya admin; member ditolak 403.
//  5. Perilaku seavi/posbot tidak ikut berubah.
//
// Tanpa kunci asli: seluruh tes memakai kunci dummy dan upstream tiruan.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-clipper-admin-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-clipper-admin'
process.env.JWT_SECRET = JWT_SECRET
// File ini menguji kunci dari dashboard, jadi tidak boleh ada fallback env.
delete process.env.CUPLIK_API_KEY

import { createRequire } from 'node:module'
const requireRepo = createRequire(path.join(__dirname, '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

const DUMMY_KEY = 'cpk_live_dummy_RAHASIA_123'
interface Panggilan { url: string; auth: string | null }
const diterima: Panggilan[] = []

const upstream = http.createServer((req, res) => {
  req.on('data', () => {})
  req.on('end', () => {
    diterima.push({ url: req.url || '', auth: (req.headers['authorization'] as string) || null })
    res.setHeader('Content-Type', 'application/json')
    if ((req.url || '') === '/api/v1/me') {
      res.end(JSON.stringify({ balance: 12345, currency: 'IDR' }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ error: { code: 'not_found', message: 'tidak ada' } }))
  })
})

function jalankanSql(sql: string, ...args: unknown[]) {
  const db = new Database(DB_PATH)
  const info = db.prepare(sql).run(...args)
  db.close()
  return info
}

function bacaSql<T = any>(sql: string, ...args: unknown[]): T[] {
  const db = new Database(DB_PATH)
  const rows = db.prepare(sql).all(...args) as T[]
  db.close()
  return rows
}

let server: any
let base = ''
const MEMBER = 8201
const ADMIN = { id: 820, email: 'admin-clipper@test.local', role: 'admin' }
const memberToken = () => jwt.sign({ id: MEMBER, role: 'user' }, JWT_SECRET)
const adminToken = () => jwt.sign(ADMIN, JWT_SECRET)

async function httpreq(method: string, pathname: string, opts: { token?: string; body?: unknown } = {}) {
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  let json: any
  try { json = text ? JSON.parse(text) : undefined } catch { json = undefined }
  return { status: res.status, text, json }
}

before(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  process.env.CUPLIK_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/api/v1`

  const adminRoutes = (await import('../server/routes/admin.js')).default
  const app = express()
  app.use(express.json())
  app.use('/api/admin', adminRoutes)
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  for (const [id, email, role] of [[MEMBER, 'member-clipper@test.local', 'user'], [ADMIN.id, ADMIN.email, 'admin']] as const) {
    jalankanSql(
      `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', ?, 1)`,
      id, email, role,
    )
  }
})

after(() => {
  server.close()
  upstream.close()
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

// ── Hak akses ──────────────────────────────────────────────────────────────

test('member tidak boleh memakai rute master-key clipper (GET/PUT/DELETE/check → 403)', async () => {
  for (const [method, pathname, body] of [
    ['GET', '/api/admin/clipper/master-key', undefined],
    ['PUT', '/api/admin/clipper/master-key', { apiKey: 'kunci-ilegal' }],
    ['DELETE', '/api/admin/clipper/master-key', undefined],
    ['POST', '/api/admin/clipper/master-key/check', undefined],
  ] as const) {
    const res = await httpreq(method, pathname, { token: memberToken(), body })
    assert.equal(res.status, 403, `${method} ${pathname} menerima member`)
  }
})

// ── Rute terdaftar + status ────────────────────────────────────────────────

test('GET awal: configured:false, source:none, tanpa nilai kunci', async () => {
  const res = await httpreq('GET', '/api/admin/clipper/master-key', { token: adminToken() })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.configured, false)
  assert.equal(res.json.source, 'none')
  assert.doesNotMatch(res.text, /RAHASIA|cpk_live/)
})

test('PUT menyimpan kunci dummy → configured:true, nilai TIDAK bocor di respons', async () => {
  const res = await httpreq('PUT', '/api/admin/clipper/master-key', { token: adminToken(), body: { apiKey: DUMMY_KEY } })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.configured, true)
  assert.equal(res.json.source, 'database')
  assert.doesNotMatch(res.text, new RegExp(DUMMY_KEY), 'nilai kunci tidak boleh ikut respons')

  // Tersimpan di app_settings, tapi hanya di DB — bukan di respons.
  const rows = bacaSql<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', 'clipper_master_api_key')
  assert.equal(rows[0]?.value, DUMMY_KEY)
})

test('GET setelah PUT: configured:true, tetap tanpa nilai', async () => {
  const res = await httpreq('GET', '/api/admin/clipper/master-key', { token: adminToken() })
  assert.equal(res.status, 200)
  assert.equal(res.json.configured, true)
  assert.equal(res.json.source, 'database')
  assert.doesNotMatch(res.text, new RegExp(DUMMY_KEY))
})

test('PUT kunci kosong → 400', async () => {
  const res = await httpreq('PUT', '/api/admin/clipper/master-key', { token: adminToken(), body: { apiKey: '   ' } })
  assert.equal(res.status, 400)
  assert.match(String(res.json.error), /Clipper/)
})

// ── Probe (check) ──────────────────────────────────────────────────────────

test('POST check: menembak {CUPLIK_BASE}/me dengan Bearer kunci & saldo terbaca', async () => {
  diterima.length = 0
  const res = await httpreq('POST', '/api/admin/clipper/master-key/check', { token: adminToken() })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.check.valid, true)
  assert.equal(res.json.check.status, 200)
  assert.match(String(res.json.check.detail), /12\.345/)
  assert.doesNotMatch(res.text, new RegExp(DUMMY_KEY), 'kunci tidak boleh muncul di hasil check')

  assert.equal(diterima.length, 1)
  assert.equal(diterima[0].url, '/api/v1/me')
  assert.equal(diterima[0].auth, `Bearer ${DUMMY_KEY}`)
})

// ── Hapus ──────────────────────────────────────────────────────────────────

test('DELETE menghapus kunci dashboard → configured:false', async () => {
  const res = await httpreq('DELETE', '/api/admin/clipper/master-key', { token: adminToken() })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.configured, false)
  assert.equal(res.json.source, 'none')

  const rows = bacaSql('SELECT 1 FROM app_settings WHERE key = ?', 'clipper_master_api_key')
  assert.equal(rows.length, 0)
})

test('POST check tanpa kunci → ok:false (bukan 500)', async () => {
  const res = await httpreq('POST', '/api/admin/clipper/master-key/check', { token: adminToken() })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.check.ok, false)
})

// ── Regresi: seavi/posbot tetap seperti semula ─────────────────────────────

test('seavi & posbot tetap terdaftar di loop master-key', async () => {
  for (const provider of ['seavi', 'posbot']) {
    const res = await httpreq('GET', `/api/admin/${provider}/master-key`, { token: adminToken() })
    assert.equal(res.status, 200, `${provider} master-key hilang`)
    assert.equal(typeof res.json.configured, 'boolean')
    assert.equal(typeof res.json.source, 'string')
  }
})
