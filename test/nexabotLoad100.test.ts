// Task 10 — simulasi beban 30/50/100 member dengan upstream tiruan.
// Model Veo dipakai supaya finalisasi tidak melewati gerbang watermark
// Omni: berkas tiruan bukan video ber-watermark Gemini yang valid dan
// gerbang itu memang wajib menolaknya. Watermark diuji terpisah; yang
// diuji di sini skala antrean, keadilan, dan billing.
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
const { clearNexabotLanes } = await import('../shared/nexabotProxy.js')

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
  clearNexabotLanes()
  counter = 0
  upstreamCalls = []
}

/** Tidak boleh ada session dengan lebih dari satu job aktif / satu lock. */
function assertConcurrencyNeverExceeded(step: string) {
  const perSession = db.prepare(
    `SELECT session_id, COUNT(*) AS n FROM nexabot_global_job
     WHERE queue_status IN ('ASSIGNED', 'SUBMITTING', 'PROCESSING') AND upstream_done_at IS NULL AND session_id IS NOT NULL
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
    queue.enqueue({ userId: i, model: 'veo_t2v', idempotencyKey: `load-${members}-${i}`, payload: { prompt: `prompt-${i}` } })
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
    // Semua cookies pool selalu terisi selama masih ada job yang bisa
    // di-dispatch: sesudah dispatch, job aktif = min(jumlah lane, job
    // antre + job upstream berjalan). Job yang upstream-nya sudah
    // selesai tapi masih difinalisasi di antrean terpisah tidak
    // dihitung: lane-nya memang sudah bebas dan tidak ada job antre
    // yang bisa mengisinya di ekor antrean.
    const aktif = (db.prepare(
      "SELECT COUNT(DISTINCT session_id) AS n FROM nexabot_global_job WHERE queue_status = 'PROCESSING' AND upstream_done_at IS NULL",
    ).get() as { n: number }).n
    const sisa = (db.prepare(
      `SELECT COUNT(*) AS n FROM nexabot_global_job
       WHERE queue_status IN ('QUEUED','ASSIGNED','SUBMITTING')
          OR (queue_status = 'PROCESSING' AND upstream_done_at IS NULL)`,
    ).get() as { n: number }).n
    const totalLane = (db.prepare('SELECT COUNT(*) AS n FROM nexabot_session').get() as { n: number }).n
    const laneSehat = opts.unhealthy || (opts.midRunUnhealthy && killed) ? totalLane - 1 : totalLane
    assert.ok(aktif >= Math.min(laneSehat, sisa), `putaran ${rounds}: lane sehat harus penuh selama antrean berisi (aktif ${aktif})`)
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
    assert.equal(usage.total, 100, 'tarif Veo Rp100 sekali potong')
  }
  const balances = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id <= ?').all(members) as { balance: number }[]
  assert.ok(balances.every((b) => b.balance === 900), 'saldo tiap member terpotong tepat sekali')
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

test('bulk satu member tidak memonopoli lane saat 49 member lain menunggu', async () => {
  resetState()
  for (let i = 1; i <= 50; i++) {
    db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 100000) ON CONFLICT(user_id) DO UPDATE SET balance = 100000').run(i)
  }
  // Member 1 antre 10 job duluan, lalu 49 member lain masing-masing 1.
  for (let i = 0; i < 10; i++) {
    queue.enqueue({ userId: 1, model: 'veo_t2v', idempotencyKey: `bulk-monopoli-${i}`, payload: { prompt: `bulk-${i}` } })
  }
  for (let i = 2; i <= 50; i++) {
    queue.enqueue({ userId: i, model: 'veo_t2v', idempotencyKey: `bulk-member-${i}`, payload: { prompt: `member-${i}` } })
  }

  await worker.dispatchTick()
  const gelombang1 = db.prepare(
    "SELECT user_id, session_id FROM nexabot_global_job WHERE queue_status = 'PROCESSING'",
  ).all() as { user_id: number; session_id: string }[]
  assert.equal(gelombang1.length, 4, 'keempat lane terisi')
  assert.equal(new Set(gelombang1.map((j) => j.session_id)).size, 4, '4 lane berbeda')
  assert.equal(new Set(gelombang1.map((j) => j.user_id)).size, 4, 'gelombang pertama 4 member berbeda, bukan bulk satu orang')
  assert.equal(gelombang1.filter((j) => j.user_id === 1).length, 1)

  // Selesai-ganti terus sampai habis: tidak ada job hilang/dobel.
  let rounds = 0
  while (rounds++ < 200) {
    const pending = (db.prepare(
      "SELECT COUNT(*) AS n FROM nexabot_global_job WHERE queue_status IN ('QUEUED','ASSIGNED','SUBMITTING','PROCESSING')",
    ).get() as { n: number }).n
    if (pending === 0) break
    await worker.drainTick()
    await worker.dispatchTick()
    assertConcurrencyNeverExceeded(`bulk putaran ${rounds}`)
  }
  const jobs = db.prepare('SELECT * FROM nexabot_global_job').all() as any[]
  assert.equal(jobs.length, 59)
  assert.ok(jobs.every((j) => j.queue_status === 'COMPLETED'), 'semua 59 job selesai')
  assert.equal(new Set(jobs.map((j) => j.provider_job_id)).size, 59, 'provider job id unik, tidak ada submit dobel')
  const usage1 = db.prepare('SELECT COUNT(*) AS n FROM nexabot_usage WHERE user_id = 1').get() as { n: number }
  assert.equal(usage1.n, 10, 'member bulk terpotong tepat 10x')
})

test('pool 7 akun: 50 member, 7 lane selalu penuh selama antrean berisi', async () => {
  const { sessionIdForIndex } = await import('../server/lib/nexabotSessionManager.js')
  for (let i = 4; i < 7; i++) {
    const id = sessionIdForIndex(i)
    upsertSession({ id, label: id, authenticationType: 'cookie', secret: `session=${id}; theme=dark` })
  }
  try {
    await runScenario(50)
    const lanes = db.prepare('SELECT COUNT(DISTINCT session_id) AS n FROM nexabot_global_job').get() as { n: number }
    assert.equal(lanes.n, 7, 'ketujuh lane pool terpakai')
  } finally {
    db.prepare("DELETE FROM nexabot_session WHERE id IN ('NEXABOT_SESSION_5','NEXABOT_SESSION_6','NEXABOT_SESSION_7')").run()
  }
})
