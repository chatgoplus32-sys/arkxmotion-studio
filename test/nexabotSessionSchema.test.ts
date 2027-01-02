// Task 1 — skema tabel orchestrator dan enkripsi kredensial session.
// Kredensial tidak boleh tersimpan plaintext, dan skema harus siap dipakai
// task-task berikutnya (manager, lock, antrean, router).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-session-schema.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'

test('enkripsi kredensial menyembunyikan plaintext dan bisa didekripsi', async () => {
  const { encryptCredential, decryptCredential } = await import('../server/lib/sessionCrypto.js')
  const secret = 'SESSION_COOKIE=rahasia-sesi-123; other=value'
  const payload = encryptCredential(secret, process.env.NEXABOT_SESSION_ENCRYPTION_KEY!)
  assert.ok(!payload.includes(secret), 'payload tidak boleh mengandung plaintext')
  assert.ok(!payload.includes('rahasia-sesi-123'))
  assert.equal(decryptCredential(payload, process.env.NEXABOT_SESSION_ENCRYPTION_KEY!), secret)
  assert.throws(() => decryptCredential(payload, 'kunci-salah-32-byte-yang-cukup-panjang!!!'))
})

test('sidik jari kredensial stabil dan bukan nilai asli', async () => {
  const { credentialFingerprint } = await import('../server/lib/sessionCrypto.js')
  const secret = 'SESSION_COOKIE=rahasia-sesi-123'
  const a = credentialFingerprint(secret)
  assert.equal(a, credentialFingerprint(secret))
  assert.notEqual(a, secret)
  assert.ok(!a.includes('rahasia'))
})

test('tabel dan indeks orchestrator tersedia setelah db diimpor', async () => {
  const db = (await import('../server/db.js')).default as any
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name)
  for (const name of ['nexabot_session', 'nexabot_session_lock', 'nexabot_global_job']) {
    assert.ok(tables.includes(name), `tabel ${name} harus ada`)
  }
  const cols = (name: string) => (db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[]).map((r) => r.name)
  assert.deepEqual(cols('nexabot_session'), [
    'id', 'label', 'authentication_type', 'encrypted_credentials', 'connection_status',
    'health_status', 'verified_concurrency_limit', 'expiration_status', 'enabled', 'paused',
    'last_authenticated_at', 'last_success_at', 'last_error_at', 'last_error_code',
    'created_at', 'updated_at',
    // Hasil probe kredit/paket terakhir (routing expiry-first).
    'credit_balance', 'credit_checked_at', 'package_expires_at', 'unlimited_active',
  ])
  for (const col of ['lock_token', 'job_id', 'lease_until', 'heartbeat_at']) {
    assert.ok(cols('nexabot_session_lock').includes(col), `kolom ${col} harus ada`)
  }
  for (const col of ['user_id', 'provider', 'model', 'session_id', 'provider_job_id', 'queue_status', 'credits_reserved', 'credits_charged', 'result_url', 'priority', 'created_at', 'started_at', 'completed_at', 'error_message', 'idempotency_key']) {
    assert.ok(cols('nexabot_global_job').includes(col), `kolom ${col} harus ada`)
  }
  const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as { name: string }[]).map((r) => r.name)
  for (const name of ['idx_nexabot_global_queue', 'idx_nexabot_global_user', 'idx_nexabot_global_session']) {
    assert.ok(indexes.includes(name), `indeks ${name} harus ada`)
  }
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})
