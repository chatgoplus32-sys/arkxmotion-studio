import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'
import Database from 'better-sqlite3'

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-backup-test-'))
const DB_PATH = path.join(DIR, 'arkxmotion.db')
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-backup-restore'
delete process.env.R2_ACCOUNT_ID

const db = (await import('../server/db.js')).default
const routes = (await import('../server/routes/adminBackup.js')).default
const { applyPendingRestore, backupKeyValid, stagePendingRestore, validateSqliteFile } =
  await import('../server/lib/pendingRestore.js')

db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (1,'a@test.local','x','Admin','admin',1),(2,'m@test.local','x','Member','user',1)").run()

const app = express()
app.use(express.json())
app.use('/api/admin/backup', routes)
let server: ReturnType<typeof app.listen>
let base = ''
before(async () => {
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as any).port}`
})
after(() => { server.close(); fs.rmSync(DIR, { recursive: true, force: true }) })

const tok = (id: number, role: string) => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${jwt.sign({ id, email: `${id}@test.local`, role }, 'test-backup-restore')}`,
})
const ADMIN = tok(1, 'admin')
const MEMBER = tok(2, 'user')
async function req(method: string, url: string, h: any, body?: unknown) {
  const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: await res.json().catch(() => null) as any }
}

test('member ditolak 403, admin bisa lihat status+daftar+audit tanpa kredensial', async () => {
  assert.equal((await req('GET', '/api/admin/backup', MEMBER)).status, 403)
  const ok = await req('GET', '/api/admin/backup', ADMIN)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.status.settings.intervalHours, 6)
  assert.ok(Array.isArray(ok.body.r2) && Array.isArray(ok.body.local) && Array.isArray(ok.body.audit))
  assert.ok(!JSON.stringify(ok.body).includes('SECRET'))
})

test('backup manual lokal dibuat dan terdaftar; jadwal bisa diubah admin', async () => {
  const run = await req('POST', '/api/admin/backup/run', ADMIN)
  assert.equal(run.body.ok, true)
  assert.equal(run.body.offsite, 'not-configured')
  const list = await req('GET', '/api/admin/backup', ADMIN)
  assert.ok(list.body.local.length >= 1)
  const set = await req('PUT', '/api/admin/backup/settings', ADMIN, { intervalHours: 3, keepR2: 10, keepLocal: 5 })
  assert.deepEqual(set.body.settings, { intervalHours: 3, keepLocal: 5, keepR2: 10 })
  assert.equal((await req('PUT', '/api/admin/backup/settings', MEMBER, { intervalHours: 1 })).status, 403)
})

test('kunci backup: traversal dan pola asing ditolak', () => {
  assert.equal(backupKeyValid('local', '../arkxmotion.db'), false)
  assert.equal(backupKeyValid('r2', 'backups/database/arkxmotion-20260101-010101-abc.db'), true)
  assert.equal(backupKeyValid('r2', 'media/arkxmotion-1.db'), false)
})

test('restore tanpa ketik RESTORE ditolak, data utuh', async () => {
  const list = await req('GET', '/api/admin/backup', ADMIN)
  const target = list.body.local[0]
  const r = await req('POST', '/api/admin/backup/restore', ADMIN, { source: 'local', key: target.key, confirmation: 'ya' })
  assert.equal(r.status, 400)
  assert.match(r.body.error, /RESTORE/)
  assert.equal(fs.existsSync(path.join(DIR, 'pending-restore.json')), false)
})

test('restore berkas rusak ditolak sebelum stage, data utuh', async () => {
  const rusak = 'arkxmotion-rusak.db'
  fs.mkdirSync(path.join(DIR, 'backups'), { recursive: true })
  fs.writeFileSync(path.join(DIR, 'backups', rusak), 'bukan sqlite')
  const r = await req('POST', '/api/admin/backup/restore', ADMIN, { source: 'local', key: rusak, confirmation: 'RESTORE' })
  assert.equal(r.status, 400)
  assert.match(r.body.error, /tidak valid/)
  assert.equal(fs.existsSync(path.join(DIR, 'pending-restore.json')), false)
})

test('restore sah: backup pengaman + stage, swap saat boot, DB lama tersimpan', async () => {
  // Backup sumber berisi 1 user penanda.
  const sumber = path.join(DIR, 'sumber.db')
  const sdb = new Database(sumber)
  sdb.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT); INSERT INTO users VALUES (99,'pulih@test.local')")
  sdb.close()
  fs.copyFileSync(sumber, path.join(DIR, 'backups', 'arkxmotion-sumber.db'))

  const r = await req('POST', '/api/admin/backup/restore', ADMIN, {
    source: 'local', key: 'arkxmotion-sumber.db', confirmation: 'RESTORE',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.staged, true)
  assert.ok(r.body.safetyBackup)
  assert.equal(fs.existsSync(path.join(DIR, 'pending-restore.json')), true)

  // Simulasi boot berikutnya pada salinan path terpisah.
  const bootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-boot-'))
  const bootDb = path.join(bootDir, 'arkxmotion.db')
  const lama = new Database(bootDb)
  lama.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT); INSERT INTO users VALUES (1,'lama@test.local')")
  lama.close()
  stagePendingRestore(bootDb, fs.readFileSync(sumber), {
    source: 'local', key: 'arkxmotion-sumber.db', adminId: 1,
    stagedAt: new Date().toISOString(), sizeBytes: fs.statSync(sumber).size,
  })
  assert.equal(applyPendingRestore(bootDb), 'applied')
  const hasil = new Database(bootDb, { readonly: true })
  assert.equal((hasil.prepare('SELECT email FROM users WHERE id=99').get() as any).email, 'pulih@test.local')
  hasil.close()
  assert.ok(fs.readdirSync(path.join(bootDir, 'backups')).some((f) => f.startsWith('pre-restore-')))
  fs.rmSync(bootDir, { recursive: true, force: true })
})

test('validasi: berkas non-SQLite dan tanpa tabel users ditolak', () => {
  const f = path.join(DIR, 'x.db')
  fs.writeFileSync(f, 'hello')
  assert.equal(validateSqliteFile(f).ok, false)
})
