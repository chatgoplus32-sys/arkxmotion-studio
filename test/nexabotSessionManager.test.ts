// Task 2 — manager empat session & migrasi akun lama.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-session-manager.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
delete process.env.NEXABOT_MASTER_API_KEY

const db = (await import('../server/db.js')).default as any
const manager = await import('../server/lib/nexabotSessionManager.js')

function seedSettings() {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('nexabot_master_cookie', ?)").run('session=utama123; theme=dark')
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('nexabot_master_api_key', ?)").run('key-utama-123')
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('nexabot_master_accounts', ?)").run(JSON.stringify([
    { id: 'acc_2', label: 'Akun 2', api_key: 'key-2', cookie: 'session=dua123; theme=dark' },
    { id: 'acc_3', label: 'Akun 3', api_key: 'key-3', cookie: 'session=tiga123; theme=dark' },
    { id: 'acc_4', label: 'Akun 4', api_key: 'key-4', cookie: 'session=empat123; theme=dark' },
  ]))
}

test('empat ID session tersedia dan daftar admin tidak mengandung kredensial', () => {
  assert.deepEqual([...manager.SESSION_IDS], [
    'NEXABOT_SESSION_1', 'NEXABOT_SESSION_2', 'NEXABOT_SESSION_3', 'NEXABOT_SESSION_4',
  ])
  manager.upsertSession({
    id: manager.SESSION_IDS[0], label: 'Akun 1', authenticationType: 'cookie',
    secret: 'session=rahasia123; theme=dark', apiKey: 'api-rahasia-123',
  })
  const list = JSON.stringify(manager.listSessions())
  assert.ok(!list.includes('encrypted_credentials'))
  assert.ok(!list.includes('rahasia123'))
  assert.ok(!list.includes('api-rahasia-123'))
  const stored = manager.getSession(manager.SESSION_IDS[0])!
  assert.equal(stored.secret, 'session=rahasia123; theme=dark')
  assert.equal(stored.apiKey, 'api-rahasia-123')
})

test('setHealth menyimpan status dan kode error, riwayat tetap saat pulih', () => {
  manager.setHealth(manager.SESSION_IDS[0], 'UNHEALTHY', 'AUTH_FAILURE')
  const view = manager.listSessions().find((s) => s.id === manager.SESSION_IDS[0])!
  assert.equal(view.healthStatus, 'UNHEALTHY')
  assert.equal(view.lastErrorCode, 'AUTH_FAILURE')
  manager.setHealth(manager.SESSION_IDS[0], 'VALID')
  const pulih = manager.listSessions().find((s) => s.id === manager.SESSION_IDS[0])!
  assert.equal(pulih.healthStatus, 'VALID')
  assert.equal(pulih.lastErrorCode, 'AUTH_FAILURE', 'riwayat error terakhir tidak dihapus')
})

test('migrasi menghasilkan tepat empat session terenkripsi dan idempoten', () => {
  seedSettings()
  const first = manager.migrateFromLegacyPool()
  assert.equal(first, 4)
  const rows = db.prepare('SELECT id, encrypted_credentials FROM nexabot_session').all() as { id: string; encrypted_credentials: string }[]
  assert.equal(rows.length, 4)
  for (const row of rows) {
    assert.ok(!row.encrypted_credentials.includes('session='))
    assert.ok(!row.encrypted_credentials.includes('key-'))
  }
  assert.equal(manager.migrateFromLegacyPool(), 4, 'migrasi ulang tidak boleh menambah session')
  assert.ok(db.prepare("SELECT value FROM app_settings WHERE key = 'nexabot_sessions_migrated_at'").get())
})

test('kredensial rusak tidak pernah dipakai dan gagal jelas', () => {
  db.prepare("UPDATE nexabot_session SET encrypted_credentials = 'bukan-payload' WHERE id = ?").run(manager.SESSION_IDS[1])
  assert.throws(() => manager.getSession(manager.SESSION_IDS[1]), /kunci|key|dekripsi/i)
})

test('migrasi ulang tidak menimpa kredensial hasil reauth', () => {
  manager.upsertSession({ id: manager.SESSION_IDS[0], label: 'Baru', authenticationType: 'cookie', secret: 'session=baru123' })
  manager.migrateFromLegacyPool()
  assert.equal(manager.getSession(manager.SESSION_IDS[0])!.secret, 'session=baru123')
})

test('migrasi gagal jelas bila akun kurang dari empat', () => {
  db.prepare("DELETE FROM nexabot_session").run()
  db.prepare("UPDATE app_settings SET value = ? WHERE key = 'nexabot_master_accounts'").run('[]')
  assert.throws(() => manager.migrateFromLegacyPool(), /empat akun|4 akun/i)
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})
