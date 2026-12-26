import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-muse-base-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
const originalEnvBase = process.env.MUSE_BASE
delete process.env.MUSE_BASE

const db = (await import('../server/db.js')).default
const {
  validateMuseBaseUrl,
  saveMuseCredentials,
  museBaseUrl,
  museApiKey,
  DEFAULT_MUSE_BASE,
  MUSE_BASE_SETTING,
  MUSE_KEY_SETTING,
} = await import('../server/lib/museAi.js')

after(() => {
  if (originalEnvBase === undefined) delete process.env.MUSE_BASE
  else process.env.MUSE_BASE = originalEnvBase
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB_PATH + suffix, { force: true }) } catch { /* file sementara */ }
  }
})

function expectOk(raw: string, value?: string) {
  const hasil = validateMuseBaseUrl(raw)
  assert.equal(hasil.ok, true, `${raw} harus lolos, dapat: ${JSON.stringify(hasil)}`)
  if (hasil.ok && value !== undefined) assert.equal(hasil.value, value)
}

function expectTolak(raw: string) {
  const hasil = validateMuseBaseUrl(raw)
  assert.equal(hasil.ok, false, `${raw} harus ditolak`)
  if (hasil.ok === false) assert.match(hasil.error, /Base URL Muse tidak valid/)
}

test('default loopback dan loopback lain lolos via http', () => {
  expectOk(DEFAULT_MUSE_BASE, 'http://127.0.0.1:18610/v1')
  expectOk('http://localhost:18610/v1', 'http://localhost:18610/v1')
  expectOk('http://[::1]:18610/v1', 'http://[::1]:18610/v1')
  expectOk('https://127.0.0.1:18610/v1/')
})

test('https publik lolos dan dinormalisasi', () => {
  expectOk('https://api.example.com/v1', 'https://api.example.com/v1')
  expectOk('https://API.Example.COM:8443/v1///', 'https://api.example.com:8443/v1')
  expectOk('https://8.8.8.8/v1')
  expectOk('https://172.32.0.1/v1') // di luar 172.16.0.0/12
  expectOk('https://[2606:4700:4700::1111]/v1')
})

test('http publik ditolak', () => {
  expectTolak('http://api.example.com/v1')
  expectTolak('http://8.8.8.8/v1')
  expectTolak('http://[2606:4700:4700::1111]/v1')
})

test('metadata, privat, link-local, CGNAT, dan hostname internal ditolak', () => {
  // Metadata cloud, apa pun skemanya.
  expectTolak('http://169.254.169.254/latest/meta-data')
  expectTolak('https://169.254.169.254/v1')
  // Privat / CGNAT.
  expectTolak('https://10.0.0.5/v1')
  expectTolak('https://172.16.0.5/v1')
  expectTolak('https://172.31.255.1/v1')
  expectTolak('https://192.168.1.1/v1')
  expectTolak('https://100.64.0.1/v1')
  expectTolak('https://100.127.255.1/v1')
  // IPv6 privat/link-local dan bentuk tertanam.
  expectTolak('https://[fd00::1]/v1')
  expectTolak('https://[fd12:3456::1]/v1')
  expectTolak('https://[fe80::1]/v1')
  expectTolak('https://[::ffff:169.254.169.254]/v1')
  // Loopback selain yang diizinkan persis, dan 0.0.0.0.
  expectTolak('http://127.0.0.2:18610/v1')
  expectTolak('http://0.0.0.0:18610/v1')
  // Hostname internal / bukan domain publik.
  expectTolak('https://musang.local/v1')
  expectTolak('https://musang.internal/v1')
  expectTolak('https://sub.localhost/v1')
  expectTolak('https://intranet/v1')
})

test('kredensial di URL dan bentuk berbahaya lain ditolak', () => {
  expectTolak('https://user:pass@api.example.com/v1')
  expectTolak('https://user@api.example.com/v1')
  expectTolak('http://user:pass@127.0.0.1:18610/v1')
  expectTolak('ftp://api.example.com/v1')
  expectTolak('file:///etc/passwd')
  expectTolak('https://api.example.com/v1?x=1')
  expectTolak('https://api.example.com/v1#fragmen')
  expectTolak('bukan-url')
  expectTolak('')
  expectTolak(`https://api.example.com/${'a'.repeat(600)}`)
})

test('saveMuseCredentials melempar MuseBaseValidationError dan tidak menyimpan apa pun', () => {
  assert.throws(
    () => saveMuseCredentials('kunci-rahasia', 'https://169.254.169.254/v1'),
    (err: any) => err?.name === 'MuseBaseValidationError' && /tidak valid/.test(err.message),
  )
  assert.equal(museApiKey(), '', 'key tidak boleh ikut tersimpan saat base ditolak')
})

test('saveMuseCredentials menyimpan base ternormalisasi; base kosong hanya update key', () => {
  saveMuseCredentials('kunci-1', 'https://API.Example.com/v1/')
  assert.equal(museBaseUrl(), 'https://api.example.com/v1')
  assert.equal(museApiKey(), 'kunci-1')

  saveMuseCredentials('kunci-2', '')
  assert.equal(museApiKey(), 'kunci-2')
  assert.equal(museBaseUrl(), 'https://api.example.com/v1', 'base lama tidak berubah')
})

test('museBaseUrl jatuh ke env/default aman bila setting DB invalid', () => {
  const upsert = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
  )
  // Setting DB berbahaya (mis. diubah langsung) tidak pernah dipakai.
  upsert.run(MUSE_BASE_SETTING, 'http://169.254.169.254/v1')
  process.env.MUSE_BASE = 'https://env.example.com/v1/'
  assert.equal(museBaseUrl(), 'https://env.example.com/v1')

  // Env pun invalid -> default loopback.
  process.env.MUSE_BASE = 'http://10.0.0.5/v1'
  assert.equal(museBaseUrl(), DEFAULT_MUSE_BASE)

  // Tanpa setting DB dan env -> default.
  db.prepare('DELETE FROM app_settings WHERE key IN (?, ?)').run(MUSE_BASE_SETTING, MUSE_KEY_SETTING)
  delete process.env.MUSE_BASE
  assert.equal(museBaseUrl(), DEFAULT_MUSE_BASE)
})
