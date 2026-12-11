import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-capture-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-maam-capture'
process.env.MAAM_ENABLED = '1'
process.env.MAAM_ENCRYPTION_KEY = 'ab'.repeat(32)

const db = (await import('../server/db.js')).default
const maamRoutes = (await import('../server/routes/maam.js')).default
const maamApiRoutes = (await import('../server/routes/maamApi.js')).default
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, ?, ?)')
  .run(1, 'cap1@test.local', 'x', 'Cap1', 'pro', 1)
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, plan, approved) VALUES (?, ?, ?, ?, ?, ?)')
  .run(2, 'cap2@test.local', 'x', 'Cap2', 'free', 0)

const app = express()
app.use(express.json())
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
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

const tok = (id: number) => jwt.sign({ id, email: `${id}@test.local`, role: 'user' }, 'test-maam-capture')

test('browser capture creates account, dedupes, hides secret, Pro-gated', async () => {
  const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${tok(1)}` }
  const cookies = 'session=abc123; other=xyz789'
  const first = await fetch(`${base}/api/maam/browser-capture`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ provider: 'muse', cookies, aliasHint: 'Muse Saya' }),
  })
  assert.equal(first.status, 201)
  const body1 = await first.json() as any
  assert.equal(body1.created, true)
  assert.ok(!JSON.stringify(body1).includes('abc123'))

  const second = await fetch(`${base}/api/maam/browser-capture`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ provider: 'muse', cookies }),
  })
  const body2 = await second.json() as any
  assert.equal(body2.created, false)
  assert.equal(body2.accountId, body1.accountId)

  const list = await (await fetch(`${base}/api/maam/accounts`, { headers: H })).json() as any
  assert.equal(list.accounts.length, 1)
  assert.equal(list.accounts[0].provider, 'muse')
  assert.equal(list.accounts[0].alias, 'Muse Saya')
  assert.equal(list.accounts[0].has_secret, true)
  assert.ok(!JSON.stringify(list).includes('abc123'))

  const free = await fetch(`${base}/api/maam/browser-capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok(2)}` },
    body: JSON.stringify({ provider: 'muse', cookies }),
  })
  assert.equal(free.status, 403)
})

test('UI menyediakan Login via Browser dan extension Muse terdaftar', () => {
  const form = fs.readFileSync('src/components/maam/AccountForm.tsx', 'utf8')
  assert.ok(form.includes('Login via Browser'))
  assert.ok(form.includes('muse.ai'))
  const manifest = JSON.parse(fs.readFileSync('extensions/muse-token-ext/manifest.json', 'utf8'))
  const hosts = JSON.stringify(manifest.host_permissions || [])
  assert.ok(hosts.includes('muse.ai'))
  // Flow "Login via Browser": halaman ARKX minta start, extension membuka tab
  // login Muse yang bersih, menangkap sesi, lalu mengirim header cookie balik.
  const content = fs.readFileSync('extensions/muse-token-ext/content.js', 'utf8')
  assert.ok(content.includes('ARKX_MUSE_LOGIN_START'))
  assert.ok(content.includes('ARKX_MUSE_LOGIN_DONE'))
  const background = fs.readFileSync('extensions/muse-token-ext/background.js', 'utf8')
  assert.ok(background.includes('clearMuseCookies'))
  assert.ok(background.includes('maybeCapture'))
  assert.ok(background.includes('chrome.cookies.onChanged'))
  assert.ok(background.includes('chrome.alarms.onAlarm'))
  const popup = fs.readFileSync('extensions/muse-token-ext/popup.html', 'utf8')
  assert.ok(popup.includes('copy-header'), 'popup harus bisa menyalin header cookie')
  assert.ok(!fs.existsSync('extensions/muse-token-ext/bridge.js'), 'bridge.js lama sudah diganti content.js protokol ARKX_MUSE')
})
