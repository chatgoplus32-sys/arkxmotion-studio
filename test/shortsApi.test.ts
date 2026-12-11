import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import http from 'node:http'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-shortsapi-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-shortsapi'

const db = (await import('../server/db.js')).default
const shortsRoutes = (await import('../server/routes/shorts.js')).default

for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
    .run(id, `sh${id}@test.local`, 'x', 'Test')
}
function seedJob(userId: number, status: string, resultUrl = ''): number {
  const info = db.prepare(
    "INSERT INTO shorts_job (user_id, status, stage, result_url, input_json) VALUES (?, ?, 'x', ?, '{}')",
  ).run(userId, status, resultUrl)
  return Number(info.lastInsertRowid)
}

const app = express()
app.use(express.json())
app.use('/api/shorts', shortsRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
before(async () => {
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as any).port}`
})
after(() => {
  server.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})
const token = (id: number) => jwt.sign({ id, email: `${id}@test.local`, role: 'user' }, 'test-shortsapi')
async function api(id: number, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token(id)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

test('unduh: stream=1 mengalirkan file dari storage dengan attachment; tanpa stream redirect', async () => {
  const isiFile = Buffer.from('video-mp4-palsu-buat-test')
  const upstream = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'video/mp4')
    res.end(isiFile)
  })
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r))
  try {
    const port = (upstream.address() as any).port
    const doneId = seedJob(1, 'done', `http://127.0.0.1:${port}/hasil.mp4`)

    const stream = await fetch(`${base}/api/shorts/jobs/${doneId}/download?stream=1`, {
      headers: { Authorization: `Bearer ${token(1)}` },
    })
    assert.equal(stream.status, 200)
    assert.match(stream.headers.get('content-disposition') || '', /attachment/)
    assert.deepEqual(Buffer.from(await stream.arrayBuffer()), isiFile)

    const redirect = await fetch(`${base}/api/shorts/jobs/${doneId}/download`, {
      headers: { Authorization: `Bearer ${token(1)}` },
      redirect: 'manual',
    })
    assert.equal(redirect.status, 302)
    assert.match(redirect.headers.get('location') || '', /hasil\.mp4$/)
  } finally {
    upstream.close()
  }
})

test('hapus satu: done bisa, running ditolak 409, milik user lain 404', async () => {
  const doneId = seedJob(1, 'done', '/api/public/r2-file/shorts/abc.mp4')
  const runId = seedJob(1, 'running')
  const milik2 = seedJob(2, 'done')

  assert.equal((await api(1, 'DELETE', `/api/shorts/jobs/${runId}`)).status, 409)
  assert.equal((await api(1, 'DELETE', `/api/shorts/jobs/${milik2}`)).status, 404)

  const hapus = await api(1, 'DELETE', `/api/shorts/jobs/${doneId}`)
  assert.equal(hapus.status, 200)
  assert.equal(hapus.body.ok, true)
  assert.equal((await api(1, 'GET', `/api/shorts/jobs/${doneId}`)).status, 404)
  assert.equal((await api(1, 'DELETE', `/api/shorts/jobs/${doneId}`)).status, 404, 'hapus dua kali 404')
})

test('hapus semua: hanya terminal milik sendiri, yang berjalan tetap ada', async () => {
  // User 1 sekarang punya: 1 running (dari test atas). Tambah 2 terminal.
  seedJob(1, 'done')
  seedJob(1, 'failed')
  const sebelum = await api(1, 'GET', '/api/shorts/jobs')
  const jumlahSebelum = sebelum.body.jobs.length

  const res = await api(1, 'DELETE', '/api/shorts/jobs')
  assert.equal(res.status, 200)
  assert.equal(res.body.deleted, jumlahSebelum - 1, 'semua terminal terhapus, running tidak')
  assert.equal(res.body.kept, 1)

  const sesudah = await api(1, 'GET', '/api/shorts/jobs')
  assert.equal(sesudah.body.jobs.length, 1)
  assert.equal(sesudah.body.jobs[0].status, 'running')
  // Milik user 2 tidak tersentuh.
  const punya2 = await api(2, 'GET', '/api/shorts/jobs')
  assert.equal(punya2.body.jobs.length, 1)
})
