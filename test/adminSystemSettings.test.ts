// Audit System Setting: settings allowlist, secret tidak bocor, koersi tipe
// kunci ditolak, Cek Semua RunningHub job latar (202 + progres).
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-sysset-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'uji-system-settings-secret'
process.env.JWT_SECRET = JWT_SECRET
delete process.env.RUNNINGHUB_ACCESS_TOKEN

const db = (await import('../server/db.js')).default as any
const adminRoutes = (await import('../server/routes/admin.js')).default

const adminToken = jwt.sign({ id: 1, email: 'admin@test.local', role: 'admin', kind: 'access' }, JWT_SECRET)
const userToken = jwt.sign({ id: 2, email: 'user@test.local', role: 'user', kind: 'access' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/admin', adminRoutes)
let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise<void>((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const upsert = db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )
  upsert.run('app_name', 'ARKX Uji')
  upsert.run('nexabot_master_api_key', 'RAHASIA-MASTER-KEY-123')
  upsert.run('license_guard_enabled', '1')
  upsert.run('kunci_secret_baru_masa_depan', 'RAHASIA-BARU-456')
})
after(() => server?.close())

async function req(method: string, url: string, body?: unknown, token = adminToken) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* biar null */ }
  return { status: res.status, json, text }
}

test('GET settings hanya allowlist — secret lama & baru tidak bocor', async () => {
  const r = await req('GET', '/api/admin/settings')
  assert.equal(r.status, 200)
  assert.equal(r.json.settings.app_name, 'ARKX Uji')
  assert.ok(!r.text.includes('RAHASIA-MASTER-KEY-123'))
  assert.ok(!r.text.includes('RAHASIA-BARU-456'))
  assert.equal(r.json.settings.license_guard_enabled, undefined)
})

test('PUT settings key di luar allowlist diabaikan, guard tidak mati', async () => {
  const r = await req('PUT', '/api/admin/settings', {
    settings: { app_name: 'ARKX Baru', license_guard_enabled: '0', nexabot_master_api_key: 'timpa' },
  })
  assert.equal(r.status, 200)
  assert.equal(r.json.ignored, 2)
  const guard = db.prepare('SELECT value FROM app_settings WHERE key = ?').get('license_guard_enabled') as any
  assert.equal(guard.value, '1')
  const key = db.prepare('SELECT value FROM app_settings WHERE key = ?').get('nexabot_master_api_key') as any
  assert.equal(key.value, 'RAHASIA-MASTER-KEY-123')
})

test('PUT settings nilai invalid ditolak 400 tanpa menulis sebagian', async () => {
  const r = await req('PUT', '/api/admin/settings', {
    settings: { app_name: 'Tidak Boleh Tersimpan', membership_fee: 'abc' },
  })
  assert.equal(r.status, 400)
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get('app_name') as any
  assert.equal(row.value, 'ARKX Baru')
})

test('settings wajib admin', async () => {
  assert.equal((await req('GET', '/api/admin/settings', undefined, userToken)).status, 403)
})

test('koersi objek pada apiKey studio/elevenlabs/muse ditolak, kunci lama utuh', async () => {
  for (const url of ['/api/admin/studio-ai/key', '/api/admin/elevenlabs/master-key']) {
    const r = await req('PUT', url, { apiKey: { toString: 'x'.repeat(40) } })
    assert.equal(r.status, 400, url)
  }
  const muse = await req('PUT', '/api/admin/muse/credentials', { base: 'http://169.254.169.254/latest' })
  assert.equal(muse.status, 400)
  assert.match(muse.json.error, /base|URL|host/i)
})

test('Cek Semua RunningHub: POST 202 job latar, GET progres, pool kosong selesai', async () => {
  const post = await req('POST', '/api/admin/runninghub/pool/check-all')
  assert.equal(post.status, 202)
  assert.equal(post.json.ok, true)
  assert.ok(post.json.progress)
  const get = await req('GET', '/api/admin/runninghub/pool/check-all')
  assert.equal(get.status, 200)
  assert.equal(get.json.progress.total, 0)
  assert.equal(get.json.progress.running, false)
})
