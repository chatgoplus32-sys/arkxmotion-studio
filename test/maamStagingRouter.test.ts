// Router staging MAAM: token per grup, cookie HttpOnly, dan isolasi folder.
// Dijalankan sebagai proses nyata (scripts/maam-staging-router.mjs) supaya
// perilaku yang diuji sama persis dengan yang berjalan di VPS.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-staging-router-'))
fs.mkdirSync(path.join(ROOT, '18'))
fs.writeFileSync(path.join(ROOT, '18', 'index.html'), '<h1>halo</h1>')
fs.writeFileSync(path.join(ROOT, '18', 'aset.css'), 'body{}')
fs.symlinkSync('/etc/hostname', path.join(ROOT, '18', 'leak.txt'))

const SECRET = 'uji-secret-router-staging'
const PORT = 18800 + Math.floor(Math.random() * 100)
const script = fileURLToPath(new URL('../scripts/maam-staging-router.mjs', import.meta.url))
const child = spawn(process.execPath, [script], {
  env: {
    ...process.env,
    MAAM_STAGING_ROOT: ROOT,
    MAAM_STAGING_PORT: String(PORT),
    MAAM_STAGING_HOST: '127.0.0.1',
    MAAM_STAGING_SECRET: SECRET,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})

await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('router staging tidak mulai')), 10000)
  child.stdout!.on('data', (d) => {
    if (String(d).includes('listening')) { clearTimeout(timer); resolve() }
  })
  child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`router staging keluar (${code})`)) })
})
after(() => {
  child.kill()
  fs.rmSync(ROOT, { recursive: true, force: true })
})

const BASE = `http://127.0.0.1:${PORT}`
function token(grup: number, exp = Math.floor(Date.now() / 1000) + 600): string {
  const sig = crypto.createHmac('sha256', SECRET).update(`staging:${grup}:${exp}`).digest('hex').slice(0, 32)
  return `${exp}.${sig}`
}

test('tanpa token, token salah, dan token grup lain ditolak 403', async () => {
  assert.equal((await fetch(`${BASE}/staging/18/`)).status, 403)
  assert.equal((await fetch(`${BASE}/staging/18/?t=123.abc`)).status, 403)
  assert.equal((await fetch(`${BASE}/staging/18/?t=${token(19)}`)).status, 403, 'token grup lain tidak berlaku')
})

test('token valid diterima, dipasang cookie HttpOnly, dan aset berikutnya ikut terotorisasi', async () => {
  const t = token(18)
  const res = await fetch(`${BASE}/staging/18/?t=${t}`)
  assert.equal(res.status, 200)
  assert.match(await res.text(), /halo/)
  const setCookie = res.headers.get('set-cookie') || ''
  assert.match(setCookie, /arkx_staging_18=/)
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /SameSite=Lax/)
  const aset = await fetch(`${BASE}/staging/18/aset.css`, { headers: { cookie: `arkx_staging_18=${t}` } })
  assert.equal(aset.status, 200)
})

test('token kedaluwarsa ditolak', async () => {
  const t = token(18, Math.floor(Date.now() / 1000) - 10)
  assert.equal((await fetch(`${BASE}/staging/18/?t=${t}`)).status, 403)
})

test('symlink yang keluar dari folder grup tidak disajikan', async () => {
  const res = await fetch(`${BASE}/staging/18/leak.txt`, { headers: { cookie: `arkx_staging_18=${token(18)}` } })
  assert.equal(res.status, 404)
})
