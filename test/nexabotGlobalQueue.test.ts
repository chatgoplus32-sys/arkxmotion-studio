// Task 5 — antrean global persisten Nexabot.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-global-queue.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default as any
const queue = await import('../server/lib/nexabotGlobalQueue.js')

test('enqueue membuat job QUEUED tanpa menyentuh credits_reserved', () => {
  const { jobId, created } = queue.enqueue({ userId: 1, model: 'omni_flash', idempotencyKey: 'idem-a' })
  assert.equal(created, true)
  const job = queue.listByUser(1).find((j) => j.id === jobId)!
  assert.equal(job.queueStatus, 'QUEUED')
  assert.equal(job.creditsReserved, 0)
  assert.equal(job.creditsCharged, 0)
})

test('idempotencyKey sama tidak membuat baris kedua', () => {
  const first = queue.enqueue({ userId: 2, model: 'omni_flash', idempotencyKey: 'idem-b' })
  const second = queue.enqueue({ userId: 2, model: 'omni_flash', idempotencyKey: 'idem-b' })
  assert.equal(second.created, false)
  assert.equal(second.jobId, first.jobId)
  assert.equal(queue.listByUser(2).length, 1)
})

test('dua claimNext tidak pernah mengembalikan job yang sama', () => {
  const a = queue.claimNext()
  const b = queue.claimNext()
  assert.ok(a)
  assert.ok(b)
  assert.notEqual(a!.id, b!.id)
  assert.equal(a!.queueStatus, 'ASSIGNED')
  assert.ok(a!.startedAt)
})

test('prioritas admin didahulukan', () => {
  queue.enqueue({ userId: 3, model: 'omni_flash', idempotencyKey: 'idem-c' })
  const admin = queue.enqueue({ userId: 3, model: 'omni_flash', idempotencyKey: 'idem-admin', priority: 10 })
  const claimed = queue.claimNext()
  assert.equal(claimed!.id, admin.jobId)
})

test('markState menyimpan session, provider job, dan kredit', () => {
  const { jobId } = queue.enqueue({ userId: 4, model: 'omni_flash', idempotencyKey: 'idem-d' })
  queue.markState(jobId, 'SUBMITTING', { sessionId: 'NEXABOT_SESSION_2', creditsReserved: 150 })
  queue.markState(jobId, 'PROCESSING', { providerJobId: 'up-123' })
  queue.markState(jobId, 'COMPLETED', { creditsCharged: 150, resultUrl: 'https://cdn.example/result.mp4' })
  const job = queue.listByUser(4)[0]
  assert.equal(job.sessionId, 'NEXABOT_SESSION_2')
  assert.equal(job.providerJobId, 'up-123')
  assert.equal(job.creditsReserved, 150)
  assert.equal(job.creditsCharged, 150)
  assert.equal(job.resultUrl, 'https://cdn.example/result.mp4')
  assert.equal(job.queueStatus, 'COMPLETED')
  assert.ok(job.completedAt)
})

test('cancelQueued hanya berhasil pada status QUEUED', () => {
  const queued = queue.enqueue({ userId: 5, model: 'omni_flash', idempotencyKey: 'idem-e' })
  assert.equal(queue.cancelQueued(queued.jobId, 999), false, 'bukan pemilik')
  assert.equal(queue.cancelQueued(queued.jobId, 5), true)
  assert.equal(queue.cancelQueued(queued.jobId, 5), false, 'sudah dibatalkan')

  const claimed = queue.enqueue({ userId: 5, model: 'omni_flash', idempotencyKey: 'idem-f' })
  let got = queue.claimNext()
  while (got && got.id !== claimed.jobId) got = queue.claimNext()
  assert.equal(got?.id, claimed.jobId, 'job berhasil diklaim')
  assert.equal(queue.cancelQueued(claimed.jobId, 5), false, 'job yang sudah diklaim tidak bisa dibatalkan lewat antrean')
})

test('job tetap ada di disk setelah koneksi lain membaca ulang', () => {
  const reader = new Database(DB_PATH, { readonly: true })
  const row = reader.prepare("SELECT id, queue_status FROM nexabot_global_job WHERE idempotency_key = 'idem-a'").get() as any
  reader.close()
  assert.ok(row, 'baris harus persisten di file DB')
  assert.equal(row.queue_status, 'ASSIGNED')
})

after(() => {
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})
