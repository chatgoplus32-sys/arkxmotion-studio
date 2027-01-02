// Task 8 — wiring worker di balik feature flag dan API admin/member.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'
import type { AddressInfo } from 'node:net'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-orchestrator-wiring.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
process.env.JWT_SECRET = 'test-secret-orchestrator-wiring'
process.env.NEXABOT_BASE = 'https://nexabot.id'
const UPLOAD_DIR = path.join(__dirname, '..', 'data', 'test-uploads-wiring')
fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
process.env.UPLOAD_DIR = UPLOAD_DIR
process.env.APP_URL = 'https://app.test.local'

const db = (await import('../server/db.js')).default as any
const { SESSION_IDS, upsertSession, setHealth, getSession } = await import('../server/lib/nexabotSessionManager.js')
const queue = await import('../server/lib/nexabotGlobalQueue.js')
const lock = await import('../server/lib/nexabotSessionLock.js')
const router = await import('../server/lib/nexabotMultiSessionRouter.js')
const worker = await import('../server/lib/nexabotOrchestratorWorker.js')
const laneClaim = await import('../server/lib/nexabotLaneClaim.js')
const adminRoutes = (await import('../server/routes/nexabotSessionsAdmin.js')).default
const activityRoutes = (await import('../server/routes/nexabotActivity.js')).default

for (const [id, email, role] of [[1, 'member@test.local', 'user'], [2, 'member2@test.local', 'user'], [3, 'admin@test.local', 'admin']] as const) {
  db.prepare('INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, ?, ?, ?, 1)').run(id, email, 'x', email, role)
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 10000)').run(id)
}
for (const id of SESSION_IDS) {
  upsertSession({ id, label: id, authenticationType: 'cookie', secret: `session=${id}; theme=dark` })
  setHealth(id, 'VALID')
}

const tokenFor = (id: number, role: string) => jwt.sign({ id, email: `u${id}@test.local`, role }, process.env.JWT_SECRET!)

const app = express()
app.use(express.json())
app.use('/api/admin/nexabot/sessions', adminRoutes)
app.use('/api/nexabot/activity', activityRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
server = app.listen(0)
await new Promise((resolve) => server.once('listening', resolve))
base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

async function api(method: string, route: string, token?: string, body?: unknown) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* bukan JSON */ }
  return { status: res.status, json, text }
}

const originalFetch = globalThis.fetch
let upstream: () => Response = () => new Response('{"job_id":"up-w"}' , { status: 200 })
const fetchedUrls: string[] = []
globalThis.fetch = async (url: any, init: any) => {
  fetchedUrls.push(String(url))
  return String(url).includes('127.0.0.1') ? originalFetch(url, init) : upstream(String(url))
}

after(async () => {
  globalThis.fetch = originalFetch
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
})

test('flag orchestrator default mati', () => {
  assert.equal(worker.orchestratorEnabled({}), false)
  assert.equal(worker.orchestratorEnabled({ NEXABOT_ORCHESTRATOR_ENABLED: '0' }), false)
  assert.equal(worker.orchestratorEnabled({ NEXABOT_ORCHESTRATOR_ENABLED: '1' }), true)
  assert.equal(worker.orchestratorEnabled({ NEXABOT_ORCHESTRATOR_ENABLED: 'true' }), true)
})

test('flag mati: dispatch tidak dipanggil; flag nyala: batch paralel 4 lane', async () => {
  let calls = 0
  let bersamaan = 0
  let maksBersamaan = 0
  const answers = [true, true, true, true]
  const route = async () => {
    const idx = calls++
    bersamaan++
    maksBersamaan = Math.max(maksBersamaan, bersamaan)
    await new Promise((r) => setTimeout(r, 5))
    bersamaan--
    return answers[idx] ?? false
  }

  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '0'
  assert.equal(await worker.dispatchTick({ routeNextJob: route }), 0)
  assert.equal(calls, 0)

  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '1'
  assert.equal(await worker.dispatchTick({ routeNextJob: route }), 4)
  assert.equal(maksBersamaan, 4, 'mengisi 4 lane paralel, bukan serial satu-satu')
  // Pool dinamis: 7 akun -> batch dispatch 7, tanpa ubah kode.
  calls = 0; bersamaan = 0; maksBersamaan = 0
  assert.equal(await worker.dispatchTick({ routeNextJob: route, poolSize: () => 7 }), 4)
  assert.equal(maksBersamaan, 7, 'batch dispatch mengikuti pool 7')
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '0'
})

test('flag dimatikan: job PROCESSING tetap di-drain sampai terminal dan lock dilepas', async () => {
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '1'
  upstream = () => new Response('{"job_id":"up-drain"}', { status: 200 })
  const { jobId } = queue.enqueue({ userId: 1, model: 'veo_t2v', idempotencyKey: 'drain-1', payload: { prompt: 'z' } })
  assert.equal(await router.routeNextJob(), true)
  const job = queue.getJob(jobId)!
  assert.equal(job.queueStatus, 'PROCESSING')
  assert.ok(lock.getSessionLock(job.sessionId!))

  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '0'
  process.env.TELEGRAM_BOT_TOKEN_GENERATE = 'test-bot-token'
  process.env.TELEGRAM_CHAT_ID_GENERATE = '12345'
  // Test ini SENGAJA memverifikasi pengiriman notif — opt-in eksplisit
  // melewati guard test-runner di alerts.ts (default-nya terblokir).
  process.env.ARKXMOTION_TEST_ALLOW_ALERTS = '1'
  // Test ini mensimulasikan instance produksi — gerbang instance (alerts.ts)
  // hanya mengizinkan notif generate dari ARKX_INSTANCE=production.
  process.env.ARKX_INSTANCE = 'production'
  fetchedUrls.length = 0
  upstream = () => new Response('{"status":"completed","url":"https://cdn.example/hasil.mp4"}', { status: 200 })
  assert.equal(await worker.drainTick(), 1)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.ok(fetchedUrls.some((u) => u.includes('api.telegram.org')), 'notifikasi Telegram harus dikirim saat hasil selesai')
  delete process.env.TELEGRAM_BOT_TOKEN_GENERATE
  delete process.env.TELEGRAM_CHAT_ID_GENERATE
  delete process.env.ARKXMOTION_TEST_ALLOW_ALERTS
  delete process.env.ARKX_INSTANCE
  assert.equal(queue.getJob(jobId)!.queueStatus, 'COMPLETED')
  // Hasil disimpan permanen (bukan URL upstream mentah yang ber-watermark).
  assert.match(queue.getJob(jobId)!.resultUrl, /^https:\/\/app\.test\.local\/api\/public\/r2-file\//)
  assert.equal(lock.getSessionLock(job.sessionId!), null, 'slot dilepas setelah terminal')
})

test('API admin: empat session tanpa kredensial; member ditolak', async () => {
  const admin = await api('GET', '/api/admin/nexabot/sessions', tokenFor(3, 'admin'))
  assert.equal(admin.status, 200)
  assert.equal(admin.json.sessions.length, 4)
  for (const forbidden of ['encrypted_credentials', 'session=NEXABOT', 'apiKey']) {
    assert.ok(!admin.text.includes(forbidden), `respons tidak boleh memuat ${forbidden}`)
  }
  const member = await api('GET', '/api/admin/nexabot/sessions', tokenFor(1, 'user'))
  assert.equal(member.status, 403)
})

test('reauth wajib menyebut sessionId yang cocok dengan path', async () => {
  const tanpaId = await api('POST', `/api/admin/nexabot/sessions/${SESSION_IDS[0]}/reauthenticate`, tokenFor(3, 'admin'), { kind: 'cookie', secret: 'session=baru; x=1' })
  assert.equal(tanpaId.status, 400)
  const beda = await api('POST', `/api/admin/nexabot/sessions/${SESSION_IDS[0]}/reauthenticate`, tokenFor(3, 'admin'), { sessionId: SESSION_IDS[1], kind: 'cookie', secret: 'session=baru; x=1' })
  assert.equal(beda.status, 400)
  const benar = await api('POST', `/api/admin/nexabot/sessions/${SESSION_IDS[0]}/reauthenticate`, tokenFor(3, 'admin'), { sessionId: SESSION_IDS[0], kind: 'cookie', secret: 'session=baru; x=1' })
  assert.equal(benar.status, 200, benar.text)
  assert.equal(getSession(SESSION_IDS[0])!.secret, 'session=baru; x=1')
  assert.ok(!benar.text.includes('session=baru'))
})

test('aktivitas member hanya milik JWT yang bersangkutan', async () => {
  const milikOrangLain = queue.enqueue({ userId: 2, model: 'omni_flash', idempotencyKey: 'activity-2', payload: {} })
  const res = await api('GET', '/api/nexabot/activity', tokenFor(1, 'user'))
  assert.equal(res.status, 200)
  assert.ok(res.json.jobs.length > 0)
  assert.ok(!res.json.jobs.some((j: any) => j.id === milikOrangLain.jobId), 'job member lain tidak boleh tampil')
  for (const job of res.json.jobs) {
    assert.equal(job.sessionId, undefined, 'session tidak boleh ditampilkan ke member')
  }
  const tanpaToken = await api('GET', '/api/nexabot/activity')
  assert.equal(tanpaToken.status, 401)
})

test('member bisa enqueue lewat API, idempoten, dan membatalkan job', async () => {
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '1'
  const body = { model: 'omni_flash', payload: { prompt: 'dari member' } }
  const a = await api('POST', '/api/nexabot/activity', tokenFor(1, 'user'), body)
  assert.equal(a.status, 201, a.text)
  const b = await api('POST', '/api/nexabot/activity', tokenFor(1, 'user'), body)
  assert.equal(b.status, 200)
  assert.equal(b.json.jobId, a.json.jobId, 'klik ganda = job sama')
  const cancel = await api('POST', `/api/nexabot/activity/${a.json.jobId}/cancel`, tokenFor(1, 'user'))
  assert.equal(cancel.status, 200)
  const other = await api('POST', `/api/nexabot/activity/${a.json.jobId}/cancel`, tokenFor(2, 'user'))
  assert.equal(other.status, 404, 'job orang lain tidak bisa dibatalkan')
  const c = await api('POST', '/api/nexabot/activity', tokenFor(1, 'user'), body)
  assert.equal(c.status, 201, 'setelah job lama terminal, permintaan identik boleh jadi job baru')
  assert.notEqual(c.json.jobId, a.json.jobId)
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '0'
})

test('enqueue estafet Omni Flash 1.2: payload tervalidasi tersimpan, payload rusak ditolak', async () => {
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '1'
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (9, ?, ?, ?, ?, 1)').run('estafet9@test.local', 'x', 'Estafet 9', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (9, 10000)').run()
  const ok = await api('POST', '/api/nexabot/activity', tokenFor(9, 'user'), {
    model: 't2v',
    payload: {
      model: 'omni_flash', mode: 't2v', prompt: 'estafet halo',
      aspect_ratio: '9:16', resolution: 720, duration: 10,
    },
  })
  assert.equal(ok.status, 201, ok.text)
  const tersimpan = queue.getJob(ok.json.jobId)!.payload as Record<string, unknown>
  assert.equal(tersimpan.model, 'omni_flash', 'marker estafet dipertahankan untuk router cookie-only')
  assert.equal(tersimpan.mode, 't2v')
  assert.equal(tersimpan.ratio, 2, 'aspect_ratio 9:16 ternormalisasi server')
  assert.equal(tersimpan.aspect_ratio, undefined)
  assert.equal(tersimpan.resolution, 720)
  assert.equal(tersimpan.duration, 10)

  const rusak = await api('POST', '/api/nexabot/activity', tokenFor(9, 'user'), {
    model: 'sfv',
    payload: { model: 'omni_flash', mode: 'sfv', prompt: 'tanpa gambar' },
  })
  assert.equal(rusak.status, 400, rusak.text)
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '0'
})

test('enqueue ditolak saat flag mati', async () => {
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '0'
  const res = await api('POST', '/api/nexabot/activity', tokenFor(1, 'user'), { model: 'omni_flash', payload: {} })
  assert.equal(res.status, 503)
})

test('job yatim ASSIGNED dipulihkan jadi FAILED dan saldo dikembalikan', () => {
  const userId = 3
  db.prepare('UPDATE nexabot_balance SET balance = 10000 - 150 WHERE user_id = ?').run(userId)
  const usage = db.prepare("INSERT INTO nexabot_usage (user_id, model, cost, status) VALUES (?, 'omni_flash', 150, 'used')").run(userId)
  const usageId = Number(usage.lastInsertRowid)
  db.prepare("INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, created_at, updated_at) VALUES (?, ?, 'orchestrator', 'reserved', ?, ?)")
    .run(usageId, userId, Date.now(), Date.now())
  const { jobId } = queue.enqueue({ userId, model: 'omni_flash', idempotencyKey: 'orphan-1', payload: {} })
  queue.markState(jobId, 'ASSIGNED', { sessionId: SESSION_IDS[0], chargeUsageId: usageId, startedAt: Date.now() - 10 * 60 * 1000 })
  assert.equal(worker.recoverOrphanedJobs(), 1)
  assert.equal(queue.getJob(jobId)!.queueStatus, 'FAILED')
  assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any).balance, 10000)
})

test('pantau satu job hanya untuk pemiliknya, dan capability bisa dibaca publik', async () => {
  const own = queue.enqueue({ userId: 1, model: 'omni_flash', idempotencyKey: 'one-job-view', payload: {} })
  const mine = await api('GET', `/api/nexabot/activity/${own.jobId}`, tokenFor(1, 'user'))
  assert.equal(mine.status, 200, mine.text)
  assert.equal(mine.json.job.id, own.jobId)
  const orangLain = await api('GET', `/api/nexabot/activity/${own.jobId}`, tokenFor(2, 'user'))
  assert.equal(orangLain.status, 404)
  const cap = await api('GET', '/api/nexabot/activity/capabilities')
  assert.equal(cap.status, 200)
  assert.equal(typeof cap.json.orchestrator, 'boolean')
})

test('chargeUsageId dari halaman tidak dipotong dua kali saat dispatch', async () => {
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '1'
  db.prepare("UPDATE nexabot_global_job SET queue_status = 'CANCELLED' WHERE queue_status = 'QUEUED'").run()
  upstream = () => new Response('{"job_id":"up-precharge"}', { status: 200 })
  const userId = 3
  db.prepare('UPDATE nexabot_balance SET balance = 1000 WHERE user_id = ?').run(userId)
  const { potongSaldoNexabotServer } = await import('../server/routes/nexabotWallet.js')
  const potong = potongSaldoNexabotServer(userId, 'omni_flash')
  assert.equal(potong.ok, true)
  const usageId = (potong as any).hasil.usageId
  const setelahPotong = (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any).balance
  assert.equal(setelahPotong, 850)

  const res = await api('POST', '/api/nexabot/activity', tokenFor(3, 'user'), {
    model: 'omni_flash', payload: { prompt: 'pre' }, chargeUsageId: usageId,
  })
  assert.equal(res.status, 201, res.text)
  await worker.dispatchTick()
  assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any).balance, setelahPotong, 'tidak ada potongan kedua')
  const job = queue.getJob(res.json.jobId)!
  assert.equal(job.chargeUsageId, usageId)
  assert.equal(job.queueStatus, 'PROCESSING')
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '0'
})

test('job menunggu lebih dari 30 menit digagalkan dan saldonya dikembalikan', () => {
  const userId = 3
  db.prepare('UPDATE nexabot_balance SET balance = 1000 WHERE user_id = ?').run(userId)
  db.prepare('UPDATE nexabot_balance SET balance = balance - 150 WHERE user_id = ?').run(userId)
  const usage = db.prepare("INSERT INTO nexabot_usage (user_id, model, cost, status) VALUES (?, 'omni_flash', 150, 'used')").run(userId)
  const usageId = Number(usage.lastInsertRowid)
  db.prepare("INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, created_at, updated_at) VALUES (?, ?, 'orchestrator', 'reserved', ?, ?)")
    .run(usageId, userId, Date.now(), Date.now())
  const { jobId } = queue.enqueue({ userId, model: 'omni_flash', idempotencyKey: 'queued-expire', payload: {}, chargeUsageId: usageId })
  db.prepare('UPDATE nexabot_global_job SET created_at = ? WHERE id = ?').run(Date.now() - 31 * 60 * 1000, jobId)
  // .env produksi bisa berisi batas antre yang lebih longgar — tetapkan 30 di sini.
  const original = process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES
  process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES = '30'
  try {
    assert.equal(worker.expireStaleQueuedJobs(), 1)
  } finally {
    if (original === undefined) delete process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES
    else process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES = original
  }
  assert.equal(queue.getJob(jobId)!.queueStatus, 'FAILED')
  assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as any).balance, 1000)
})

test('relay lama (kredensial pribadi member) tetap terpasang di server', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.ts'), 'utf8')
  assert.ok(source.includes("app.use('/api/public/nexabot', nexabotRoutes)"))
  // Orchestrator dimulai dari backgroundWorkers (proses worker), bukan index.
  const workers = fs.readFileSync(path.join(__dirname, '..', 'server', 'lib', 'backgroundWorkers.ts'), 'utf8')
  assert.ok(workers.includes('startNexabotOrchestrator()'))
})

test('selesai-ganti seketika: lane bebas langsung mengisi job antrean tanpa tick', async () => {
  const { clearNexabotLanes } = await import('../shared/nexabotProxy.js')
  db.prepare("UPDATE nexabot_global_job SET queue_status = 'CANCELLED' WHERE queue_status IN ('QUEUED','ASSIGNED','SUBMITTING','PROCESSING')").run()
  db.prepare('UPDATE nexabot_session_lock SET lock_token = NULL, job_id = NULL, lease_until = NULL').run()
  clearNexabotLanes()
  laneClaim.clearAllLanes()
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '1'
  let seq = 0
  upstream = (url?: string) => {
    if (url?.includes('/api/v1/jobs/up-isi-1')) {
      return new Response('{"status":"completed","url":"https://cdn.example/isi1.mp4"}', { status: 200 })
    }
    if (url?.includes('/api/v1/jobs/')) {
      return new Response('{"status":"processing"}', { status: 200 })
    }
    if (url?.includes('cdn.example')) {
      return new Response('{"status":"completed","url":"https://cdn.example/isi1.mp4"}', { status: 200 })
    }
    return new Response(JSON.stringify({ job_id: `up-isi-${++seq}` }), { status: 200 })
  }
  const jobIds: number[] = []
  for (let i = 0; i < 5; i++) {
    jobIds.push(queue.enqueue({ userId: i % 2 + 1, model: 'omni_flash', idempotencyKey: `isi-${i}`, payload: { prompt: `isi-${i}` } }).jobId)
  }
  assert.equal(await worker.dispatchTick(), 4, 'empat lane terisi paralel')
  assert.equal(queue.getJob(jobIds[4])!.queueStatus, 'QUEUED', 'job ke-5 antre selama 4 lane sibuk')
  const laneBebas = queue.getJob(jobIds[0])!.sessionId

  // Job pertama terminal di upstream. Tanpa memanggil dispatchTick/tick
  // berikutnya, job ke-5 harus mulai sendiri di lane yang bebas.
  await worker.drainTick()
  const mulai = Date.now()
  while (queue.getJob(jobIds[4])!.queueStatus === 'QUEUED' && Date.now() - mulai < 5_000) {
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  assert.equal(queue.getJob(jobIds[4])!.queueStatus, 'PROCESSING', 'job ke-5 mulai seketika sesudah lane bebas')
  assert.equal(queue.getJob(jobIds[4])!.sessionId, laneBebas, 'job ke-5 mengambil lane yang baru bebas')
  process.env.NEXABOT_ORCHESTRATOR_ENABLED = '0'
})
