// ─── ElevenLabs langsung: master-key admin + clone/TTS/hapus ───────────────
//
// Engine clone Nexabot mati di semua jalur, jadi Clone Voice memakai API key
// ElevenLabs operator. Yang diuji:
//  1. Empat rute admin /elevenlabs/master-key hanya untuk admin; nilai kunci
//     tidak pernah muncul di respons; /settings umum tidak membocorkannya.
//  2. Probe check menembak GET /user/subscription dengan header xi-api-key.
//  3. Clone admin meneruskan multipart ke POST /voices/add dengan xi-api-key
//     dari dashboard, mencatat kepemilikan di cloned_voices.
//  4. TTS voice milik member lain ditolak 403 sebelum upstream disentuh.
//  5. Hapus hanya oleh pemilik; baris DB soft-delete.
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

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-el-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'uji-elevenlabs-secret'
process.env.JWT_SECRET = JWT_SECRET
delete process.env.ELEVENLABS_MASTER_API_KEY

import { createRequire } from 'node:module'
const requireRepo = createRequire(path.join(__dirname, '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

const DUMMY_KEY = 'sk_el_dummy_RAHASIA_789'
interface Panggilan { method: string; url: string; apiKey: string | null }
const diterima: Panggilan[] = []

const upstream = http.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c) => chunks.push(c as Buffer))
  req.on('end', () => {
    const apiKey = (req.headers['xi-api-key'] as string) || null
    diterima.push({ method: req.method || '', url: req.url || '', apiKey })
    res.setHeader('Content-Type', 'application/json')
    if (apiKey !== DUMMY_KEY) {
      res.statusCode = 401
      res.end(JSON.stringify({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } }))
      return
    }
    if (req.url === '/v1/user/subscription') {
      res.end(JSON.stringify({ tier: 'starter', character_count: 1000, character_limit: 30000 }))
      return
    }
    if (req.url === '/v1/voices/add') {
      res.end(JSON.stringify({ voice_id: 'elVoiceUji1234567890', requires_verification: false }))
      return
    }
    if ((req.url || '').startsWith('/v1/text-to-speech/')) {
      res.end(JSON.stringify({
        audio_base64: Buffer.from('audio-uji').toString('base64'),
        alignment: {
          characters: ['H', 'a', 'i', ' ', 'b', 'r', 'o'],
          character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
          character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
        },
      }))
      return
    }
    if (req.method === 'DELETE' && (req.url || '').startsWith('/v1/voices/')) {
      res.end(JSON.stringify({ status: 'ok' }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ detail: { status: 'not_found', message: 'tidak ada' } }))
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
const MEMBER = 8401
const MEMBER_LAIN = 8402
const ADMIN = { id: 840, email: 'admin-el@test.local', role: 'admin' }
const memberToken = () => jwt.sign({ id: MEMBER, role: 'user' }, JWT_SECRET)
const memberLainToken = () => jwt.sign({ id: MEMBER_LAIN, role: 'user' }, JWT_SECRET)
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
  process.env.ELEVENLABS_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`

  const adminRoutes = (await import('../server/routes/admin.js')).default
  const elRoutes = (await import('../server/routes/elevenlabs.js')).default
  const app = express()
  app.use(express.json())
  app.use('/api/admin', adminRoutes)
  app.use('/api/public/elevenlabs', elRoutes)
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  for (const [id, email, role] of [
    [MEMBER, 'member-el@test.local', 'user'],
    [MEMBER_LAIN, 'member-lain-el@test.local', 'user'],
    [ADMIN.id, ADMIN.email, 'admin'],
  ] as const) {
    jalankanSql(
      `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', ?, 1)`,
      id, email, role,
    )
  }
})

after(() => {
  server.close()
  upstream.close()
  delete process.env.ELEVENLABS_BASE
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

test('member ditolak 403 di rute master-key elevenlabs', async () => {
  for (const [method, pathname, body] of [
    ['GET', '/api/admin/elevenlabs/master-key', undefined],
    ['PUT', '/api/admin/elevenlabs/master-key', { apiKey: 'kunci-ilegal' }],
    ['DELETE', '/api/admin/elevenlabs/master-key', undefined],
    ['POST', '/api/admin/elevenlabs/master-key/check', undefined],
  ] as const) {
    const res = await httpreq(method, pathname, { token: memberToken(), body })
    assert.equal(res.status, 403, `${method} ${pathname} menerima member`)
  }
})

test('status awal belum configured; clone ditolak 503 sebelum upstream', async () => {
  const st = await httpreq('GET', '/api/public/elevenlabs/status', { token: adminToken() })
  assert.equal(st.json.configured, false)

  diterima.length = 0
  const form = new FormData()
  form.append('name', 'Suara Uji')
  form.append('files', new Blob(['audio'], { type: 'audio/wav' }), 'sample.wav')
  const res = await fetch(`${base}/api/public/elevenlabs/voice-clone`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken()}` },
    body: form,
  })
  assert.equal(res.status, 503)
  assert.equal(diterima.length, 0)
})

test('PUT menyimpan kunci tanpa bocor; check probe xi-api-key; settings umum bersih', async () => {
  const kosong = await httpreq('PUT', '/api/admin/elevenlabs/master-key', {
    token: adminToken(), body: { apiKey: '   ' },
  })
  assert.equal(kosong.status, 400)

  const res = await httpreq('PUT', '/api/admin/elevenlabs/master-key', {
    token: adminToken(), body: { apiKey: DUMMY_KEY },
  })
  assert.equal(res.status, 200)
  assert.equal(res.json.configured, true)
  assert.equal(res.json.source, 'database')
  assert.doesNotMatch(res.text, new RegExp(DUMMY_KEY))

  const rows = bacaSql<{ value: string }>(
    'SELECT value FROM app_settings WHERE key = ?', 'elevenlabs_master_api_key',
  )
  assert.equal(rows[0]?.value, DUMMY_KEY)

  diterima.length = 0
  const cek = await httpreq('POST', '/api/admin/elevenlabs/master-key/check', { token: adminToken() })
  assert.equal(cek.json.check.valid, true)
  assert.match(String(cek.json.check.detail), /starter/)
  assert.doesNotMatch(cek.text, new RegExp(DUMMY_KEY))
  assert.equal(diterima[0].url, '/v1/user/subscription')
  assert.equal(diterima[0].apiKey, DUMMY_KEY)

  const settings = await httpreq('GET', '/api/admin/settings', { token: adminToken() })
  assert.doesNotMatch(settings.text, new RegExp(DUMMY_KEY))
  assert.doesNotMatch(settings.text, /elevenlabs_master_api_key/)
})

test('clone admin memakai kunci dashboard dan mencatat kepemilikan', async () => {
  diterima.length = 0
  const form = new FormData()
  form.append('name', 'Suara Uji')
  form.append('gender', 'female')
  form.append('labels', JSON.stringify({ language: 'id', gender: 'female' }))
  form.append('files', new Blob(['audio-sample'], { type: 'audio/wav' }), 'sample.wav')
  const res = await fetch(`${base}/api/public/elevenlabs/voice-clone`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken()}` },
    body: form,
  })
  const json: any = await res.json()
  assert.equal(res.status, 200)
  assert.equal(json.voice.id, 'elVoiceUji1234567890')
  assert.equal(json.voice.source, 'elevenlabs')
  assert.equal(diterima[0].url, '/v1/voices/add')
  assert.equal(diterima[0].apiKey, DUMMY_KEY)

  const rows = bacaSql(
    'SELECT user_id, name FROM cloned_voices WHERE provider_voice_id = ?',
    'elVoiceUji1234567890',
  )
  assert.equal(rows[0]?.user_id, ADMIN.id)
  assert.equal(rows[0]?.name, 'Suara Uji')
})

test('TTS voice milik orang lain ditolak 403; pemilik/admin lolos dengan timestamp kata', async () => {
  diterima.length = 0
  const ditolak = await httpreq('POST', '/api/public/elevenlabs/tts', {
    token: memberToken(),
    body: { text: 'Hai bro', speakerId: 'elVoiceUji1234567890' },
  })
  assert.equal(ditolak.status, 403)
  assert.equal(diterima.length, 0, 'upstream tidak boleh disentuh untuk voice orang lain')

  const res = await httpreq('POST', '/api/public/elevenlabs/tts', {
    token: adminToken(),
    body: { text: 'Hai bro', speakerId: 'elVoiceUji1234567890', model: 'eleven_v4' },
  })
  assert.equal(res.status, 200)
  assert.ok(res.json.result.url)
  assert.deepEqual(
    res.json.result.timestamps.map((t: any) => t.text),
    ['Hai', 'bro'],
  )
  assert.match(diterima[0].url, /\/v1\/text-to-speech\/elVoiceUji1234567890\/with-timestamps/)
})

test('hapus hanya pemilik/admin; setelah hapus daftar kosong', async () => {
  const ditolak = await httpreq('DELETE', '/api/public/elevenlabs/voices/elVoiceUji1234567890', {
    token: memberLainToken(),
  })
  assert.equal(ditolak.status, 403)

  const res = await httpreq('DELETE', '/api/public/elevenlabs/voices/elVoiceUji1234567890', {
    token: adminToken(),
  })
  assert.equal(res.status, 200)

  const daftar = await httpreq('GET', '/api/public/elevenlabs/voices', { token: adminToken() })
  assert.equal(daftar.json.voices.length, 0)
})

test('DELETE master-key menghapus kunci dashboard', async () => {
  const res = await httpreq('DELETE', '/api/admin/elevenlabs/master-key', { token: adminToken() })
  assert.equal(res.json.configured, false)
  assert.equal(res.json.source, 'none')
  const rows = bacaSql('SELECT 1 FROM app_settings WHERE key = ?', 'elevenlabs_master_api_key')
  assert.equal(rows.length, 0)
})
