import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-attach-'))
const DB_PATH = path.join(TMP, 'test.db')
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.UPLOAD_DIR = path.join(TMP, 'uploads')
process.env.JWT_SECRET = 'test-maam-attach'
process.env.MAAM_ENABLED = '1'

const db = (await import('../server/db.js')).default
const { readMaamAttachmentBytes } = await import('../server/lib/maamAttachments.js')
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default
for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, \'pro\', 1)')
    .run(id, `at${id}@test.local`, 'x', 'Test')
}

const app = express()
app.use(express.json({ limit: '30mb' }))
app.use('/api/maam', maamApiRoutes)
app.use('/api/maam', maamRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
before(async () => {
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as any).port}`
})
after(() => {
  server.close()
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

const tok = (id: number) => jwt.sign({ id, email: `${id}@test.local`, role: 'user' }, 'test-maam-attach')
async function api(id: number, method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok(id)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

test('attachment upload is per-user and group message carries it', async () => {
  const data = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64')
  const up = await api(1, 'POST', '/api/maam/attachments', { name: 'foto.jpg', mime: 'image/jpeg', dataBase64: data })
  assert.equal(up.status, 201)
  assert.equal(up.body.name, 'foto.jpg')
  assert.ok(String(up.body.url).includes('maam-attachments'))

  const mine = await api(1, 'GET', '/api/maam/attachments/mine')
  assert.equal(mine.body.attachments.length, 1)
  const theirs = await api(2, 'GET', '/api/maam/attachments/mine')
  assert.equal(theirs.body.attachments.length, 0)

  const g = await api(1, 'POST', '/api/maam/groups', { name: 'G', memberAccountIds: [] })
  const run = await api(1, 'POST', `/api/maam/groups/${g.body.id}/messages`, {
    prompt: 'lihat lampiran ini',
    attachmentIds: [up.body.id],
  })
  assert.equal(run.status, 201)
  let msgs: { text: string }[] = []
  for (let i = 0; i < 50; i++) {
    msgs = db.prepare('SELECT text FROM maam_messages WHERE user_id = 1 AND group_id = ?').all(g.body.id) as { text: string }[]
    if (msgs.some((m) => m.text.includes('[Lampiran dari owner:]') && m.text.includes('foto.jpg'))) break
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.ok(msgs.some((m) => m.text.includes('[Lampiran dari owner:]') && m.text.includes('foto.jpg')))

  const foreign = await api(2, 'POST', `/api/maam/groups/${g.body.id}/messages`, {
    prompt: 'halo',
    attachmentIds: [up.body.id],
  })
  assert.equal(foreign.status, 404)
})

test('readMaamAttachmentBytes: pemilik bisa membaca bytes, user lain tidak', async () => {
  const data = Buffer.from('isi-file-uji-123')
  const up = await api(1, 'POST', '/api/maam/attachments', {
    name: 'catatan.txt', mime: 'text/plain', dataBase64: data.toString('base64'),
  })
  assert.equal(up.status, 201)
  const mine = await readMaamAttachmentBytes(1, up.body.id)
  assert.ok(mine)
  assert.equal(mine.name, 'catatan.txt')
  assert.equal(mine.bytes.toString('utf8'), 'isi-file-uji-123')
  assert.equal(await readMaamAttachmentBytes(2, up.body.id), null)
  assert.equal(await readMaamAttachmentBytes(1, 999999), null)
})

test('media-proxy: path traversal & akun asing ditolak sebelum baca VM', async () => {
  const trav = await api(1, 'GET', '/api/maam/media-proxy?accountId=1&path=..%2Fetc%2Fpasswd')
  assert.equal(trav.status, 400)
  const missing = await api(1, 'GET', '/api/maam/media-proxy')
  assert.equal(missing.status, 400)
  const foreign = await api(2, 'GET', '/api/maam/media-proxy?accountId=999&path=workspace%2Fx.txt')
  assert.equal(foreign.status, 404)
})

test('lampiran media palsu (HTML bernama .jpg) ditolak magic bytes', async () => {
  const data = Buffer.from('<!doctype html><script>alert(1)</script>').toString('base64')
  const up = await api(1, 'POST', '/api/maam/attachments', { name: 'jahat.jpg', mime: 'image/jpeg', dataBase64: data })
  assert.equal(up.status, 400)
})
