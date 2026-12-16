// Task 6 — lock slot per session dan router multi-session.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-router.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
process.env.NEXABOT_BASE = 'https://nexabot.id'

const db = (await import('../server/db.js')).default as any
const { SESSION_IDS, upsertSession, setHealth, setAvailability, listSessions } = await import('../server/lib/nexabotSessionManager.js')
const lock = await import('../server/lib/nexabotSessionLock.js')
const queue = await import('../server/lib/nexabotGlobalQueue.js')
const router = await import('../server/lib/nexabotMultiSessionRouter.js')

for (const [i, id] of SESSION_IDS.entries()) {
  upsertSession({ id, label: `S${i + 1}`, authenticationType: i === 2 ? 'api_key' : 'cookie', secret: `session=${id}; theme=dark`, apiKey: `key-${id}` })
  setHealth(id, 'VALID')
}

// Router memotong saldo saat dispatch; user uji butuh baris users + saldo cukup.
for (let i = 1; i <= 5; i++) {
  db.prepare('INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, ?, ?, ?, 1)').run(i, `router${i}@test.local`, 'x', `Router ${i}`, 'user')
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 10000)').run(i)
}

const calls: { url: string; init: any }[] = []
let respond: () => Promise<Response> | Response = () => new Response('{"job_id":"up-1"}', { status: 200 })
const originalFetch = globalThis.fetch
globalThis.fetch = async (url: any, init: any) => {
  calls.push({ url: String(url), init })
  return respond()
}

after(() => {
  globalThis.fetch = originalFetch
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

/** Isolasi antar-test: antrean kosong dan semua slot bebas. */
function freshState() {
  db.prepare("UPDATE nexabot_global_job SET queue_status = 'CANCELLED' WHERE queue_status = 'QUEUED'").run()
  db.prepare('UPDATE nexabot_session_lock SET lock_token = NULL, job_id = NULL, lease_until = NULL, heartbeat_at = NULL').run()
}

test('session tanpa slot tidak menerima job', async () => {
  freshState()
  for (const s of listSessions()) lock.acquireSessionLock(s.id, `tok-${s.id}`, 999)
  const { jobId } = queue.enqueue({ userId: 1, model: 'omni_flash', idempotencyKey: 'route-no-slot', payload: { prompt: 'a' } })
  assert.equal(await router.routeNextJob(), false)
  assert.equal(queue.getJob(jobId)!.queueStatus, 'QUEUED')
  lock.recoverStaleLocks(Date.now() + 10_000_000)
})

test('session UNHEALTHY dan PAUSED dilewati', async () => {
  freshState()
  setHealth(SESSION_IDS[1], 'UNHEALTHY', 'AUTH_FAILURE')
  setHealth(SESSION_IDS[2], 'UNHEALTHY', 'AUTH_FAILURE')
  setAvailability(SESSION_IDS[3], true, true)
  respond = () => new Response('{"job_id":"up-2"}', { status: 200 })
  const { jobId } = queue.enqueue({ userId: 2, model: 'omni_flash', idempotencyKey: 'route-skip', payload: { prompt: 'b' } })
  assert.equal(await router.routeNextJob(), true)
  const job = queue.getJob(jobId)!
  assert.equal(job.sessionId, SESSION_IDS[0])
  setHealth(SESSION_IDS[1], 'VALID')
  setHealth(SESSION_IDS[2], 'VALID')
  setAvailability(SESSION_IDS[3], true, false)
})

test('kapasitas sama → round-robin antar session', async () => {
  freshState()
  const seen: string[] = []
  for (let i = 0; i < 4; i++) {
    const { jobId } = queue.enqueue({ userId: 3, model: 'omni_flash', idempotencyKey: `rr-${i}`, payload: { prompt: 'c' } })
    assert.equal(await router.routeNextJob(), true)
    const job = queue.getJob(jobId)!
    seen.push(String(job.sessionId))
    // lepaskan slot supaya setiap putaran punya kapasitas sama
    lock.releaseSessionLock(job.sessionId!, lock.getSessionLock(job.sessionId!)!.lockToken!)
  }
  assert.ok(new Set(seen).size >= 2, `round-robin harus berganti session, dapat ${seen.join(',')}`)
})

test('submit sukses mencatat provider job id, payload, dan memegang lock', async () => {
  freshState()
  respond = () => new Response('{"job_id":"up-9"}', { status: 200 })
  const { jobId } = queue.enqueue({ userId: 4, model: 'omni_flash', idempotencyKey: 'route-ok', payload: { prompt: 'kucing oranye' } })
  assert.equal(await router.routeNextJob(), true)
  const job = queue.getJob(jobId)!
  assert.equal(job.queueStatus, 'PROCESSING')
  assert.equal(job.providerJobId, 'up-9')
  assert.ok(job.sessionId)
  assert.ok(lock.getSessionLock(job.sessionId!)?.lockToken)
  const sent = calls.at(-1)!
  assert.ok(String(sent.init.body).includes('kucing oranye'), 'payload job harus diteruskan ke upstream')
})

test('poll timeout tidak pernah memindahkan job yang sudah PROCESSING', async () => {
  const before = queue.listByUser(4)[0]
  respond = () => { throw new DOMException('timeout', 'TimeoutError') }
  queue.enqueue({ userId: 5, model: 'omni_flash', idempotencyKey: 'route-after', payload: { prompt: 'd' } })
  await router.routeNextJob().catch(() => false)
  const after = queue.getJob(before.id)!
  assert.equal(after.sessionId, before.sessionId)
  assert.equal(after.queueStatus, 'PROCESSING')
  assert.equal(after.providerJobId, 'up-9')
})

test('lock stale bisa dipulihkan setelah lease habis', () => {
  freshState()
  const token = 'tok-stale'
  assert.equal(lock.acquireSessionLock(SESSION_IDS[3], token, 1), true)
  assert.equal(lock.acquireSessionLock(SESSION_IDS[3], 'tok-baru', 2), false, 'lease masih hidup')
  assert.equal(lock.recoverStaleLocks(Date.now() + 61_000), 1)
  assert.equal(lock.acquireSessionLock(SESSION_IDS[3], 'tok-baru', 2), true)
})

test('release dengan token salah gagal dan tidak melepas lock', () => {
  freshState()
  assert.equal(lock.acquireSessionLock('NEXABOT_SESSION_TEST', 'token-benar', 7), true)
  assert.equal(lock.releaseSessionLock('NEXABOT_SESSION_TEST', 'token-salah'), false)
  assert.ok(lock.getSessionLock('NEXABOT_SESSION_TEST'))
  assert.equal(lock.releaseSessionLock('NEXABOT_SESSION_TEST', 'token-benar'), true)
  assert.equal(lock.getSessionLock('NEXABOT_SESSION_TEST'), null)
})
