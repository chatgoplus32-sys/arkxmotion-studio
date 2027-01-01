// ─── Rute admin master-key CreatePulse + relay membaca kunci dashboard ─────
//
// CreatePulse satu-satunya provider server-key lama yang kuncinya hanya dari
// env VPS. Sekarang ia bagian dari loop master-key generik:
//  1. Empat rute (`GET`/`PUT`/`DELETE`/`POST .../check`) terdaftar untuk
//     `createpulse`; nilai kunci tidak pernah muncul di respons.
//  2. Probe check menembak `GET /status?batchId=probe-ping` dengan header
//     X-API-Key; batch tidak ada (404) = kunci valid, 401 = ditolak.
//  3. Generate admin TANPA kunci member memakai kunci dari app_settings
//     (bukan env) — bukti dashboard → relay tersambung per request.
//  4. Hanya admin yang boleh memakai rute master-key.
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

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-cp-admin-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-cp-admin'
process.env.JWT_SECRET = JWT_SECRET
// File ini menguji kunci dari dashboard, jadi tidak boleh ada fallback env.
delete process.env.CREATEPULSE_API_KEY

import { createRequire } from 'node:module'
const requireRepo = createRequire(path.join(__dirname, '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

const DUMMY_KEY = 'cp_dummy_RAHASIA_456'
interface Panggilan { method: string; url: string; apiKey: string | null }
const diterima: Panggilan[] = []

const upstream = http.createServer((req, res) => {
  req.on('data', () => {})
  req.on('end', () => {
    const apiKey = (req.headers['x-api-key'] as string) || null
    diterima.push({ method: req.method || '', url: req.url || '', apiKey })
    res.setHeader('Content-Type', 'application/json')
    if (apiKey !== DUMMY_KEY) {
      res.statusCode = 401
      res.end(JSON.stringify({ error: 'API key tidak valid' }))
      return
    }
    if ((req.url || '').startsWith('/api/status')) {
      // Batch uji memang tidak ada — upstream menjawab 404 setelah auth lolos.
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'batch tidak ditemukan' }))
      return
    }
    if ((req.url || '') === '/api/generate') {
      res.end(JSON.stringify({ ok: true, batchId: 'batch-uji' }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ error: 'tidak ada' }))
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
const MEMBER = 8301
const ADMIN = { id: 830, email: 'admin-cp@test.local', role: 'admin' }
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
  process.env.CREATEPULSE_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/api`

  const adminRoutes = (await import('../server/routes/admin.js')).default
  const cpRoutes = (await import('../server/routes/publicCreatepulse.js')).default
  const app = express()
  app.use(express.json())
  app.use('/api/admin', adminRoutes)
  app.use('/api/public/createpulse', cpRoutes)
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  for (const [id, email, role] of [[MEMBER, 'member-cp@test.local', 'user'], [ADMIN.id, ADMIN.email, 'admin']] as const) {
    jalankanSql(
      `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', ?, 1)`,
      id, email, role,
    )
  }
})

after(() => {
  server.close()
  upstream.close()
  delete process.env.CREATEPULSE_BASE
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

test('member ditolak 403 di rute master-key createpulse', async () => {
  for (const [method, pathname, body] of [
    ['GET', '/api/admin/createpulse/master-key', undefined],
    ['PUT', '/api/admin/createpulse/master-key', { apiKey: 'kunci-ilegal' }],
    ['DELETE', '/api/admin/createpulse/master-key', undefined],
    ['POST', '/api/admin/createpulse/master-key/check', undefined],
  ] as const) {
    const res = await httpreq(method, pathname, { token: memberToken(), body })
    assert.equal(res.status, 403, `${method} ${pathname} menerima member`)
  }
})

test('GET awal: configured:false, source:none; generate admin ditolak (kunci belum diatur)', async () => {
  const res = await httpreq('GET', '/api/admin/createpulse/master-key', { token: adminToken() })
  assert.equal(res.status, 200)
  assert.equal(res.json.configured, false)
  assert.equal(res.json.source, 'none')
  assert.doesNotMatch(res.text, /RAHASIA/)

  const gen = await httpreq('POST', '/api/public/createpulse?action=generate', {
    token: adminToken(),
    body: { kind: 'video', model: 'muse-2.0', prompt: 'x', aspect: '9:16', duration: 30 },
  })
  assert.equal(gen.status, 400)
  assert.match(String(gen.json.error), /belum diatur/)
})

test('PUT menyimpan kunci → configured:true, nilai tidak bocor; generate memakai kunci dashboard', async () => {
  const res = await httpreq('PUT', '/api/admin/createpulse/master-key', { token: adminToken(), body: { apiKey: DUMMY_KEY } })
  assert.equal(res.status, 200)
  assert.equal(res.json.configured, true)
  assert.equal(res.json.source, 'database')
  assert.doesNotMatch(res.text, new RegExp(DUMMY_KEY), 'nilai kunci tidak boleh ikut respons')

  const rows = bacaSql<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', 'createpulse_master_api_key')
  assert.equal(rows[0]?.value, DUMMY_KEY)

  diterima.length = 0
  const gen = await httpreq('POST', '/api/public/createpulse?action=generate', {
    token: adminToken(),
    body: { kind: 'video', model: 'muse-2.0', prompt: 'x', aspect: '9:16', duration: 30 },
  })
  assert.equal(gen.status, 200)
  assert.equal(gen.json.batchId, 'batch-uji')
  assert.doesNotMatch(gen.text, new RegExp(DUMMY_KEY))
  assert.equal(diterima.length, 1)
  assert.equal(diterima[0].url, '/api/generate')
  assert.equal(diterima[0].apiKey, DUMMY_KEY, 'relay harus memakai kunci dari app_settings')
})

test('POST check: probe /status dengan X-API-Key; 404 batch = valid', async () => {
  diterima.length = 0
  const res = await httpreq('POST', '/api/admin/createpulse/master-key/check', { token: adminToken() })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.check.valid, true)
  assert.equal(res.json.check.status, 404)
  assert.doesNotMatch(res.text, new RegExp(DUMMY_KEY))

  assert.equal(diterima.length, 1)
  assert.equal(diterima[0].method, 'GET')
  assert.match(diterima[0].url, /^\/api\/status\?batchId=probe-ping/)
  assert.equal(diterima[0].apiKey, DUMMY_KEY)
})

test('DELETE menghapus kunci dashboard → configured:false, generate ditolak lagi', async () => {
  const res = await httpreq('DELETE', '/api/admin/createpulse/master-key', { token: adminToken() })
  assert.equal(res.status, 200)
  assert.equal(res.json.configured, false)
  assert.equal(res.json.source, 'none')

  const rows = bacaSql('SELECT 1 FROM app_settings WHERE key = ?', 'createpulse_master_api_key')
  assert.equal(rows.length, 0)

  const gen = await httpreq('POST', '/api/public/createpulse?action=generate', {
    token: adminToken(),
    body: { kind: 'video', model: 'muse-2.0', prompt: 'x', aspect: '9:16', duration: 30 },
  })
  assert.equal(gen.status, 400)
})
