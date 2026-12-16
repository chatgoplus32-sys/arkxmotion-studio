// Task 10 — simulasi beban 30/50/100 member dengan upstream tiruan.
// Invariant yang dikunci: semua job tercatat, tidak ada session melewati
// concurrency, session rusak diisolasi, tidak ada job hilang, tidak ada dobel
// billing, dan hasil kembali ke pemilik yang benar.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-load.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
process.env.JWT_SECRET = 'test-secret-load'
process.env.NEXABOT_BASE = 'https://nexabot.id'
process.env.NEXABOT_ORCHESTRATOR_ENABLED = '1'
process.env.APP_URL = 'https://app.test.local'
const UPLOAD_DIR = path.join(__dirname, '..', 'data', 'test-uploads-load')
fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
process.env.UPLOAD_DIR = UPLOAD_DIR

const db = (await import('../server/db.js')).default as any
const { SESSION_IDS, upsertSession, setHealth } = await import('../server/lib/nexabotSessionManager.js')
const queue = await import('../server/lib/nexabotGlobalQueue.js')
const worker = await import('../server/lib/nexabotOrchestratorWorker.js')

const MAX_MEMBERS = 100
for (let i = 1; i <= MAX_MEMBERS; i++) {
  db.prepare('INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, ?, ?, ?, 1)')
    .run(i, `load${i}@test.local`, 'x', `Member ${i}`, 'user')
}
for (const id of SESSION_IDS) {
  upsertSession({ id, label: id, authenticationType: 'cookie', secret: `session=${id}; theme=dark` })
}

let counter = 0
let upstreamCalls: string[] = []
const originalFetch = globalThis.fetch
globalThis.fetch = async (url: any) => {
  const target = String(url)
  upstreamCalls.push(target)
  // URL hasil (CDN) boleh diunduh saat finalisasi; generate tetap hanya Nexabot.
  if (target.startsWith('https://cdn.example/')) {
    return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  assert.ok(target.startsWith('https://nexabot.id/'), `provider lain tidak boleh dipanggil: ${target}`)
  const jobMatch = target.match(/\/api\/v1\/jobs\/([^/]+)/)
  if (jobMatch) {
    const id = decodeURIComponent(jobMatch[1])
    return new Response(JSON.stringify({ status: 'completed', url: `https://cdn.example/${id}.mp4` }), { status: 200 })
  }
  counter++
  return new Response(JSON.stringify({ job_id: `up-load-${counter}` }), { status: 200 })
}

after(() => {
  globalThis.fetch = originalFetch
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
})

function resetState() {
  db.exec(`
    DELETE FROM nexabot_global_job;
    DELETE FROM nexabot_usage;
    DELETE FROM nexabot_charge_ticket;
    UPDATE nexabot_session_lock SET lock_token = NULL, job_id = NULL, lease_until = NULL, heartbeat_at = NULL;
    UPDATE nexabot_session SET health_status = 'VALID', enabled = 1, paused = 0;
  `)
  counter = 0
  upstreamCalls = []
}

/** Tidak boleh ada session dengan lebih dari satu job aktif / satu lock. */
function assertConcurrencyNeverExceeded(step: string) {
  const perSession = db.prepare(
    `SELECT session_id, COUNT(*) AS n FROM nexabot_global_job
     WHERE queue_status IN ('ASSIGNED', 'SUBMITTING', 'PROCESSING') AND session_id IS NOT NULL
     GROUP BY session_id`,
  ).all() as { session_id: string; n: number }[]
  for (const row of perSession) {
    assert.ok(row.n <= 1, `${step}: ${row.session_id} punya ${row.n} job aktif (batas 1)`)
  }
  const locks = db.prepare('SELECT session_id, COUNT(*) AS n FROM nexabot_session_lock WHERE lock_token IS NOT NULL GROUP BY session_id').all() as { session_id: string; n: number }[]
  for (const row of locks) assert.ok(row.n <= 1, `${step}: lock ganda di ${row.session_id}`)
}

async function runScenario(members: number, opts: { unhealthy?: string; midRunUnhealthy?: string } = {}) {
  resetState()
  if (opts.unhealthy) setHealth(opts.unhealthy, 'UNHEALTHY', 'AUTH_FAILURE')
  for (let i = 1; i <= members; i++) {
    db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 1000) ON CONFLICT(user_id) DO UPDATE SET balance = 1000').run(i)
    queue.enqueue({ userId: i, model: 'omni_flash', idempotencyKey: `load-${members}-${i}`, payload: { prompt: `prompt-${i}` } })
  }

  let rounds = 0
  let killed = false
  while (rounds++ < 500) {
    const pending = (db.prepare(
      "SELECT COUNT(*) AS n FROM nexabot_global_job WHERE queue_status IN ('QUEUED','ASSIGNED','SUBMITTING','PROCESSING')",
    ).get() as { n: number }).n
    if (pending === 0) break
    if (opts.midRunUnhealthy && !killed && rounds === 5) {
      setHealth(opts.midRunUnhealthy, 'UNHEALTHY', 'AUTH_FAILURE')
      killed = true
    }
    await worker.dispatchTick()
    assertConcurrencyNeverExceeded(`putaran ${rounds} setelah dispatch`)
    await worker.drainTick()
    assertConcurrencyNeverExceeded(`putaran ${rounds} setelah drain`)
  }

  const jobs = db.prepare('SELECT * FROM nexabot_global_job ORDER BY id').all() as any[]
  assert.equal(jobs.length, members, 'semua job tercatat')
  const resultUrls = new Set<string>()
  for (const job of jobs) {
    assert.equal(job.queue_status, 'COMPLETED', `job ${job.id} harus selesai`)
    assert.match(job.result_url, /^https:\/\/app\.test\.local\/api\/public\/r2-file\//, `hasil job ${job.id} harus tersimpan permanen`)
    assert.ok(!resultUrls.has(job.result_url), `hasil job ${job.id} tidak boleh tertukar dengan job lain`)
    resultUrls.add(job.result_url)
    assert.ok(job.session_id, `job ${job.id} punya session`)
  }
  if (opts.unhealthy) {
    assert.ok(!jobs.some((j) => j.session_id === opts.unhealthy), `${opts.unhealthy} yang rusak sejak awal tidak boleh menerima job`)
  }
  if (opts.midRunUnhealthy) {
    // Job yang sudah diberikan sebelum session mati TIDAK dipindah (aturan
    // utama), jadi cukup dipastikan semuanya tetap selesai dan session lain
    // terus bekerja setelahnya.
    assert.ok(jobs.some((j) => j.session_id !== opts.midRunUnhealthy), 'session lain tetap bekerja')
  }

  const usages = db.prepare('SELECT user_id, COUNT(*) AS n, SUM(cost) AS total FROM nexabot_usage GROUP BY user_id').all() as any[]
  assert.equal(usages.length, members, 'setiap member punya usage sendiri')
  for (const usage of usages) {
    assert.equal(usage.n, 1, 'tidak ada dobel potong')
    assert.equal(usage.total, 150)
  }
  const balances = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id <= ?').all(members) as { balance: number }[]
  assert.ok(balances.every((b) => b.balance === 850), 'saldo tiap member terpotong tepat sekali')
}

test('30 member bersamaan dengan satu session rusak', async () => {
  await runScenario(30, { unhealthy: SESSION_IDS[3] })
})

test('50 member bersamaan, session kedua mati di tengah jalan', async () => {
  await runScenario(50, { midRunUnhealthy: SESSION_IDS[1] })
})

test('100 member bersamaan tanpa kehilangan job atau dobel billing', async () => {
  await runScenario(100)
})
