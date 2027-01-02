// Task 6 — lock slot per session dan router multi-session.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clearNexabotLanes, markNexabotJobFinished } from '../shared/nexabotProxy.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-router.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
process.env.NEXABOT_BASE = 'https://nexabot.id'
process.env.APP_URL = 'https://app.test.local'
const UPLOAD_DIR = path.join(__dirname, '..', 'data', 'test-uploads-router')
fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
process.env.UPLOAD_DIR = UPLOAD_DIR

const db = (await import('../server/db.js')).default as any
const { SESSION_IDS, upsertSession, setHealth, setAvailability, listSessions, getSession } = await import('../server/lib/nexabotSessionManager.js')
const lock = await import('../server/lib/nexabotSessionLock.js')
const queue = await import('../server/lib/nexabotGlobalQueue.js')
const router = await import('../server/lib/nexabotMultiSessionRouter.js')
const laneClaim = await import('../server/lib/nexabotLaneClaim.js')

/** Selesai job di test: bebaskan latch DB (otoritas) + cermin in-memory. */
function selesaiLaneUji(providerJobId: string) {
  laneClaim.finishLaneByJobId(providerJobId)
  markNexabotJobFinished(providerJobId)
}

for (const [i, id] of SESSION_IDS.entries()) {
  upsertSession({ id, label: `S${i + 1}`, authenticationType: i === 2 ? 'api_key' : 'cookie', secret: `session=${id}; theme=dark`, apiKey: `key-${id}` })
  setHealth(id, 'VALID')
}

// Router memotong saldo saat dispatch; user uji butuh baris users + saldo cukup.
for (let i = 1; i <= 7; i++) {
  db.prepare('INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, ?, ?, ?, 1)').run(i, `router${i}@test.local`, 'x', `Router ${i}`, 'user')
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 10000)').run(i)
}

const calls: { url: string; init: any }[] = []
let respond: (url: string) => Promise<Response> | Response = () => new Response('{"job_id":"up-1"}', { status: 200 })
const originalFetch = globalThis.fetch
globalThis.fetch = async (url: any, init: any) => {
  calls.push({ url: String(url), init })
  return respond(String(url))
}

after(() => {
  globalThis.fetch = originalFetch
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
})

/** Isolasi antar-test: antrean kosong, slot & lane bebas. */
async function freshState() {
  db.prepare("UPDATE nexabot_global_job SET queue_status = 'CANCELLED' WHERE queue_status = 'QUEUED'").run()
  db.prepare('UPDATE nexabot_session_lock SET lock_token = NULL, job_id = NULL, lease_until = NULL, heartbeat_at = NULL').run()
  clearNexabotLanes()
  laneClaim.clearAllLanes()
}

test('session tanpa slot tidak menerima job', async () => {
  await freshState()
  for (const s of listSessions()) lock.acquireSessionLock(s.id, `tok-${s.id}`, 999)
  const { jobId } = queue.enqueue({ userId: 1, model: 'omni_flash', idempotencyKey: 'route-no-slot', payload: { prompt: 'a' } })
  assert.equal(await router.routeNextJob(), false)
  assert.equal(queue.getJob(jobId)!.queueStatus, 'QUEUED')
  lock.recoverStaleLocks(Date.now() + 10_000_000)
})

test('session UNHEALTHY dan PAUSED dilewati', async () => {
  await freshState()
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
  await freshState()
  const seen: string[] = []
  for (let i = 0; i < 4; i++) {
    const { jobId } = queue.enqueue({ userId: 3, model: 'omni_flash', idempotencyKey: `rr-${i}`, payload: { prompt: 'c' } })
    assert.equal(await router.routeNextJob(), true)
    const job = queue.getJob(jobId)!
    seen.push(String(job.sessionId))
    // lepas slot & tutup job supaya setiap putaran punya kapasitas sama
    lock.releaseSessionLock(job.sessionId!, lock.getSessionLock(job.sessionId!)!.lockToken!)
    queue.markState(jobId, 'CANCELLED')
  }
  assert.ok(new Set(seen).size >= 2, `round-robin harus berganti session, dapat ${seen.join(',')}`)
})

test('submit sukses mencatat provider job id, payload, dan memegang lock', async () => {
  await freshState()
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
  const usage = db.prepare('SELECT session_id, credential_fingerprint FROM nexabot_upstream_usage ORDER BY id DESC LIMIT 1').get() as any
  assert.equal(usage.session_id, job.sessionId)
  assert.ok(usage.credential_fingerprint)
})

test('poll timeout tidak pernah memindahkan job yang sudah PROCESSING', async () => {
  await freshState()
  const before = queue.listByUser(4)[0]
  respond = () => { throw new DOMException('timeout', 'TimeoutError') }
  const { jobId } = queue.enqueue({ userId: 5, model: 'omni_flash', idempotencyKey: 'route-after', payload: { prompt: 'd' } })
  await router.routeNextJob().catch(() => false)
  const after = queue.getJob(before.id)!
  assert.equal(after.sessionId, before.sessionId)
  assert.equal(after.queueStatus, 'PROCESSING')
  assert.equal(after.providerJobId, 'up-9')

  // Timeout submit = status upstream ambigu: job gagal terlihat, tapi tiket
  // TIDAK direfund diam-diam (butuh rekonsiliasi admin).
  assert.equal(queue.getJob(jobId)!.queueStatus, 'FAILED')
  const usage = db.prepare('SELECT status FROM nexabot_usage WHERE user_id = 5 ORDER BY id DESC LIMIT 1').get() as any
  assert.equal(usage.status, 'used')
})

test('lock yang dipegang submit in-flight tidak bisa dicuri', async () => {
  await freshState()
  respond = () => new Response('{"job_id":"up-lease"}', { status: 200 })
  queue.enqueue({ userId: 6, model: 'omni_flash', idempotencyKey: 'lease-1', payload: {} })
  assert.equal(await router.routeNextJob(), true)
  const job = queue.listByUser(6)[0]
  assert.equal(lock.acquireSessionLock(job.sessionId!, 'token-pencuri', 999), false, 'lease submit harus menutupi seluruh request')
})

test('error tak terduga saat dispatch tidak meninggalkan job ASSIGNED dengan saldo terpotong', async () => {
  await freshState()
  const sebelum = (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = 7').get() as any).balance
  db.exec("CREATE TRIGGER boom_usage BEFORE INSERT ON nexabot_usage BEGIN SELECT RAISE(ABORT, 'boom'); END")
  respond = () => new Response('{"job_id":"tidak-dipakai"}', { status: 200 })
  const { jobId } = queue.enqueue({ userId: 7, model: 'omni_flash', idempotencyKey: 'boom-1', payload: {} })
  await router.routeNextJob().catch(() => false)
  db.exec('DROP TRIGGER boom_usage')
  const job = queue.getJob(jobId)!
  assert.notEqual(job.queueStatus, 'ASSIGNED', 'job tidak boleh tertinggal ASSIGNED')
  assert.equal(job.queueStatus, 'FAILED')
  assert.match(job.errorMessage, /boom/, 'penyebab lokal harus tercatat, bukan generik')
  assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = 7').get() as any).balance, sebelum)
  assert.equal(lock.lockForJob(jobId), null, 'lock dilepas')
})

test('round robin ketat 1→2→3→4, FIFO saat penuh, dan pool yang selesai langsung diisi', async () => {
  await freshState()
  db.prepare("DELETE FROM app_settings WHERE key = 'last_assigned_pool'").run()
  for (let i = 0; i < 10; i++) {
    const userId = 101 + i
    db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, ?, ?, ?, 1)').run(userId, `rr${userId}@test.local`, 'x', `RR ${userId}`, 'user')
    db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (?, 10000)').run(userId)
    queue.enqueue({ userId, model: 'omni_flash', idempotencyKey: `rr-strict-${i}`, payload: { prompt: `rr-${i}` } })
  }
  // Provider job id harus unik per job (lane dilepas berdasarkan id ini).
  let rrSeq = 0
  respond = () => new Response(JSON.stringify({ job_id: `up-rr-${++rrSeq}` }), { status: 200 })

  // 10 request bersamaan: 4 langsung diproses sesuai urutan pool 1..4.
  for (let i = 0; i < 4; i++) assert.equal(await router.routeNextJob(), true)
  assert.equal(await router.routeNextJob(), false, 'semua pool penuh → tetap di antrean, bukan ditolak')
  const urutan = db.prepare(
    "SELECT session_id FROM nexabot_global_job WHERE queue_status = 'PROCESSING' AND user_id BETWEEN 101 AND 110 ORDER BY id ASC",
  ).all() as { session_id: string }[]
  assert.deepEqual(urutan.map((r) => r.session_id), [...SESSION_IDS])

  const selesaikan = (sessionId: string) => {
    const job = db.prepare("SELECT id, provider_job_id FROM nexabot_global_job WHERE session_id = ? AND queue_status = 'PROCESSING' ORDER BY id DESC LIMIT 1").get(sessionId) as { id: number; provider_job_id: string }
    lock.releaseSessionLock(sessionId, lock.getSessionLock(sessionId)!.lockToken!)
    // Seperti worker sungguhan: job terminal juga melepas lane bersama.
    if (job.provider_job_id) selesaiLaneUji(job.provider_job_id)
    queue.markState(job.id, 'COMPLETED')
    return job.id
  }

  // Pool 2 selesai → job tertua (user 105) masuk Pool 2.
  selesaikan(SESSION_IDS[1])
  assert.equal(await router.routeNextJob(), true)
  assert.equal(queue.listByUser(105)[0].sessionId, SESSION_IDS[1])

  // Pool 4 selesai → job berikutnya (user 106) masuk Pool 4.
  selesaikan(SESSION_IDS[3])
  assert.equal(await router.routeNextJob(), true)
  assert.equal(queue.listByUser(106)[0].sessionId, SESSION_IDS[3])

  // Request baru saat pool 1 & 3 kosong (2 & 4 masih sibuk): pointer terakhir
  // = 4, rotasi berikutnya pool 1.
  selesaikan(SESSION_IDS[0])
  selesaikan(SESSION_IDS[2])
  db.prepare("UPDATE nexabot_global_job SET queue_status = 'CANCELLED' WHERE queue_status = 'QUEUED'").run()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (200, ?, ?, ?, ?, 1)').run('rr200@test.local', 'x', 'RR 200', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (200, 10000)').run()
  queue.enqueue({ userId: 200, model: 'omni_flash', idempotencyKey: 'rr-strict-new', payload: {} })
  assert.equal(await router.routeNextJob(), true)
  assert.equal(queue.listByUser(200)[0].sessionId, SESSION_IDS[0], 'mulai dari pool 1 sesuai pointer')

  // Job yang sedang berjalan di pool 2 & 4 tidak terganggu.
  assert.equal(queue.listByUser(105)[0].queueStatus, 'PROCESSING')
  assert.equal(queue.listByUser(105)[0].sessionId, SESSION_IDS[1])
  assert.equal(queue.listByUser(106)[0].queueStatus, 'PROCESSING')
  assert.equal(queue.listByUser(106)[0].sessionId, SESSION_IDS[3])
})

test('402 menandai session UNHEALTHY dan job tetap di antrean', async () => {
  await freshState()
  for (const id of SESSION_IDS.slice(0, 3)) setHealth(id, 'UNHEALTHY', 'AUTH_FAILURE')
  setHealth(SESSION_IDS[3], 'VALID')
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (111, ?, ?, ?, ?, 1)').run('rr111@test.local', 'x', 'RR 111', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (111, 10000)').run()
  const sebelum = (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = 111').get() as any).balance
  respond = () => new Response('{"error":"insufficient credit"}', { status: 402 })
  const { jobId } = queue.enqueue({ userId: 111, model: 'omni_flash', idempotencyKey: 'no-credit', payload: {} })
  assert.equal(await router.routeNextJob(), false)
  const session = listSessions().find((s) => s.id === SESSION_IDS[3])!
  assert.equal(session.healthStatus, 'UNHEALTHY')
  assert.equal(session.lastErrorCode, 'NO_CREDIT')
  assert.equal(queue.getJob(jobId)!.queueStatus, 'QUEUED', 'semua pool error → job dipertahankan')
  // Aturan terkunci: tiket TIDAK direfund selama job masih bisa dicoba
  // session lain/kembali QUEUED, cukup reservasi dilepas. Saldo tetap
  // terpotong sekali sampai job terminal.
  assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = 111').get() as any).balance, sebelum - 150, 'terpotong sekali, belum refund')
  const usage402 = db.prepare('SELECT status FROM nexabot_usage WHERE user_id = 111 ORDER BY id DESC LIMIT 1').get() as any
  assert.equal(usage402.status, 'used', 'bukan refunded selama job masih QUEUED')
  for (const id of SESSION_IDS) setHealth(id, 'VALID')
  setAvailability(SESSION_IDS[3], true, false)
})

test('lane lock bersama relay lama: session yang dipakai relay dilewati', async () => {
  await freshState()
  const { nexabotSubmitLaneKey, markNexabotJobRunning, markNexabotJobFinished, nexabotLaneBusy } = await import('../shared/nexabotProxy.js')
  const session = getSession(SESSION_IDS[0])!
  const laneKey = nexabotSubmitLaneKey({ kind: 'cookie', source: 'master', secret: session.secret })
  for (const id of SESSION_IDS.slice(1)) setAvailability(id, true, true)
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (112, ?, ?, ?, ?, 1)').run('rr112@test.local', 'x', 'RR 112', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (112, 10000)').run()

  const klaimRelay = laneClaim.tryClaimLane(laneKey, { ownerKind: 'relay' })
  assert.equal(klaimRelay.ok, true)
  if (klaimRelay.ok) laneClaim.markLaneRunning(klaimRelay.claim, 'job-relay-lama')
  markNexabotJobRunning(laneKey, 'job-relay-lama')
  respond = () => new Response('{"job_id":"up-shared"}', { status: 200 })
  const { jobId } = queue.enqueue({ userId: 112, model: 'omni_flash', idempotencyKey: 'shared-lane', payload: {} })
  assert.equal(await router.routeNextJob(), false, 'satu-satunya session sedang dipakai relay lama')
  assert.equal(queue.getJob(jobId)!.queueStatus, 'QUEUED')

  selesaiLaneUji('job-relay-lama')
  assert.equal(await router.routeNextJob(), true)
  const job = queue.getJob(jobId)!
  assert.equal(job.sessionId, SESSION_IDS[0])
  assert.equal(nexabotLaneBusy(laneKey).busy, true, 'lane kini dipegang job orchestrator')
  assert.equal(nexabotLaneBusy(laneKey).jobId, job.providerJobId)

  // Job terminal → lane dilepas untuk relay lama.
  db.prepare("UPDATE nexabot_global_job SET queue_status = 'CANCELLED' WHERE id = ?").run(jobId)
  selesaiLaneUji(job.providerJobId)
  for (const id of SESSION_IDS.slice(1)) setAvailability(id, true, false)
})

test('hasil sinkron (gambar) langsung disimpan dan job COMPLETED', async () => {
  await freshState()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (8, ?, ?, ?, ?, 1)').run('router8@test.local', 'x', 'Router 8', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (8, 10000)').run()
  respond = (url) => url.includes('cdn.example')
    ? new Response(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png-bytes')]), { status: 200, headers: { 'Content-Type': 'image/png' } })
    : new Response('{"image":{"url":"https://cdn.example/img.png"}}', { status: 200 })
  calls.length = 0
  const { jobId } = queue.enqueue({ userId: 8, model: 'nano_banana_2', idempotencyKey: 'sync-img', payload: { prompt: 'x', refs: ['r'] } })
  assert.equal(await router.routeNextJob(), true)
  assert.ok(calls[0].url.endsWith('/api/generators/image'), 'edit ber-referensi lewat generator web')
  const job = queue.getJob(jobId)!
  assert.equal(job.queueStatus, 'COMPLETED')
  assert.match(job.resultUrl, /^https:\/\/app\.test\.local\/api\/public\/r2-file\//)
  assert.equal(lock.getSessionLock(job.sessionId!), null, 'slot dilepas setelah hasil sinkron')
})

test('lock stale bisa dipulihkan setelah lease habis', async () => {
  await freshState()
  const token = 'tok-stale'
  assert.equal(lock.acquireSessionLock(SESSION_IDS[3], token, 1), true)
  assert.equal(lock.acquireSessionLock(SESSION_IDS[3], 'tok-baru', 2), false, 'lease masih hidup')
  assert.equal(lock.recoverStaleLocks(Date.now() + 61_000), 1)
  assert.equal(lock.acquireSessionLock(SESSION_IDS[3], 'tok-baru', 2), true)
})

test('release dengan token salah gagal dan tidak melepas lock', async () => {
  await freshState()
  assert.equal(lock.acquireSessionLock('NEXABOT_SESSION_TEST', 'token-benar', 7), true)
  assert.equal(lock.releaseSessionLock('NEXABOT_SESSION_TEST', 'token-salah'), false)
  assert.ok(lock.getSessionLock('NEXABOT_SESSION_TEST'))
  assert.equal(lock.releaseSessionLock('NEXABOT_SESSION_TEST', 'token-benar'), true)
  assert.equal(lock.getSessionLock('NEXABOT_SESSION_TEST'), null)
})


test('GPT Image 2.5 edit: endpoint + payload mempertahankan model dan referensi', async () => {
  const payload = { prompt: 'ganti latar', refs: ['data:image/png;base64,AAA'], image_size: 'portrait_16_9', use_unlimited: true }
  assert.equal(router.endpointForModel('gpt_image_2_5_flare', 'cookie', payload), '/api/v1/generate', 'cookie GPT tidak jatuh ke generator web Nano')
  assert.equal(router.endpointForModel('gpt_image_2_5_flare', 'api_key', payload), '/api/v1/image')
  assert.equal(router.endpointForModel('nano_banana_2', 'cookie', payload), '/api/generators/image')

  assert.deepEqual(
    router.payloadForNexabotEndpoint('gpt_image_2_5_flare', payload, '/api/v1/image'),
    { prompt: 'ganti latar', model: 'gpt_image_2_5_flare', image_size: 'portrait_16_9', images: ['data:image/png;base64,AAA'], refs: ['data:image/png;base64,AAA'], reference_images: ['data:image/png;base64,AAA'], references: ['data:image/png;base64,AAA'] },
    'API key: refs internal menjadi images upstream',
  )
  assert.deepEqual(
    router.payloadForNexabotEndpoint('gpt_image_2_5_flare', payload, '/api/v1/generate'),
    { mode: 'img', prompt: 'ganti latar', model: 'gpt_image_2_5_flare', aspect: 5, media: ['data:image/png;base64,AAA'], images: ['data:image/png;base64,AAA'], refs: ['data:image/png;base64,AAA'], reference_images: ['data:image/png;base64,AAA'], references: ['data:image/png;base64,AAA'] },
    'cookie: job edit membawa model + gambar input',
  )
  assert.deepEqual(
    router.payloadForNexabotEndpoint('nano_banana_2', { prompt: 'x', refs: ['r'], aspect: '9:16' }, '/api/v1/image'),
    { prompt: 'x', model: 'nano_banana_pro_2_1', aspect: '9:16', images: ['r'], refs: ['r'], reference_images: ['r'], references: ['r'] },
    'edit Nano tetap Pro 2.1',
  )
})

test('Omni Flash 1.2 estafet: hanya sesi cookie, payload upstream tanpa model', async () => {
  await freshState()
  for (const id of SESSION_IDS) { setHealth(id, 'VALID'); setAvailability(id, true, false) }
  const pointerSebelum = db.prepare("SELECT value FROM app_settings WHERE key = 'last_assigned_pool'").get() as { value: string } | undefined
  const estafet = {
    model: 'omni_flash', mode: 't2v', prompt: 'halo estafet',
    aspect_ratio: '16:9', resolution: 1080, duration: 7,
  }
  assert.equal(router.isOmniFlashEstafetPayload(estafet), true)
  assert.equal(router.isOmniFlashEstafetPayload({ ...estafet, model: 'omni_lama' }), false)
  assert.deepEqual(
    router.payloadForNexabotEndpoint('t2v', { ...estafet, voice: 'Achernar', aspect: 2 }, '/api/v1/generate'),
    { mode: 't2v', prompt: 'halo estafet', ratio: 1, resolution: 1080, duration: 7 },
    'whitelist upstream: tanpa model/voice/aspect, rasio dari aspect_ratio',
  )
  assert.equal(router.endpointForModel('t2v', 'api_key', estafet), '/api/v1/generate')
  // SESSION_IDS[2] adalah sesi API key pada fixture ini.
  assert.match(router.sessionSkipReasons('t2v', Date.now(), estafet)[SESSION_IDS[2]] || '', /cookie/)
  assert.ok(!router.candidateSessions('t2v', Date.now(), estafet).some((s) => s.id === SESSION_IDS[2]))
  assert.equal(router.anySessionAvailable(Date.now(), 't2v', estafet), true, 'sesi cookie bebas tersedia')

  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (309, ?, ?, ?, ?, 1)').run('estafet309@test.local', 'x', 'Estafet 309', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (309, 100000)').run()
  respond = () => new Response('{"job_id":"up-estafet-1"}', { status: 200 })
  calls.length = 0
  const { jobId } = queue.enqueue({ userId: 309, model: 't2v', idempotencyKey: 'estafet-cookie-1', payload: estafet })
  assert.equal(await router.routeNextJob(), true)
  const job = queue.getJob(jobId)!
  assert.equal(job.queueStatus, 'PROCESSING')
  assert.notEqual(job.sessionId, SESSION_IDS[2], 'job estafet lahir di sesi cookie, bukan API key')
  const bodyUpstream = JSON.parse(String(calls.at(-1)!.init.body))
  assert.equal(bodyUpstream.model, undefined, 'field model tidak dikirim ke upstream')
  assert.equal(bodyUpstream.mode, 't2v')
  assert.equal(bodyUpstream.prompt, 'halo estafet')

  // Hanya sesi API key yang bebas: estafet tidak tersedia, jalur umum tetap
  // melihat ada lane bebas (dipakai anti head-of-line dispatcher).
  for (const id of [SESSION_IDS[0], SESSION_IDS[1], SESSION_IDS[3]]) setAvailability(id, true, true)
  try {
    assert.equal(router.anySessionAvailable(Date.now(), 't2v', estafet), false)
    assert.equal(router.anySessionAvailable(), true)
  } finally {
    for (const id of SESSION_IDS) setAvailability(id, true, false)
  }
  // Bersihkan job uji ini supaya tidak bocor ke test berikutnya (termasuk
  // pointer rotasi yang dimajukan submit estafet ini).
  lock.releaseSessionLock(job.sessionId!, lock.getSessionLock(job.sessionId!)!.lockToken!)
  selesaiLaneUji(job.providerJobId)
  queue.markState(jobId, 'COMPLETED')
  if (pointerSebelum) {
    db.prepare(
      `INSERT INTO app_settings (key, value) VALUES ('last_assigned_pool', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(pointerSebelum.value)
  } else {
    db.prepare("DELETE FROM app_settings WHERE key = 'last_assigned_pool'").run()
  }
})

test('429 di akun pertama: cooldown lane, job pindah akun sehat, tiket tidak refund', async () => {
  await freshState()
  for (const id of SESSION_IDS) { setHealth(id, 'VALID'); setAvailability(id, true, false) }
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (113, ?, ?, ?, ?, 1)').run('rr113@test.local', 'x', 'RR 113', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (113, 10000)').run()
  db.prepare('UPDATE nexabot_balance SET balance = 10000 WHERE user_id = 113').run()
  let percobaan = 0
  respond = () => (++percobaan === 1
    ? new Response('{"error":"rate limit"}', { status: 429, headers: { 'Retry-After': '30' } })
    : new Response('{"job_id":"up-setelah-429"}', { status: 200 }))
  calls.length = 0
  const { jobId } = queue.enqueue({ userId: 113, model: 'omni_flash', idempotencyKey: 'rate-limit-pindah-akun', payload: {} })
  assert.equal(await router.routeNextJob(), true, 'job tetap jalan di akun berikutnya')
  const job = queue.getJob(jobId)!
  assert.equal(job.queueStatus, 'PROCESSING')
  assert.equal(job.providerJobId, 'up-setelah-429')
  // Akun pertama yang kena 429 dikenali dari cookie percobaan pertama.
  const headerPertama = JSON.stringify(calls[0].init?.headers ?? {})
  const akun429 = SESSION_IDS.find((id) => headerPertama.includes(id))
  assert.ok(akun429, 'percobaan pertama membawa identitas session')
  assert.notEqual(job.sessionId, akun429, 'job lahir di akun lain, bukan akun 429')
  // Lane akun 429 masuk cooldown bersama: kandidat berikutnya melewatinya.
  const { nexabotSubmitLaneKey, nexabotLaneBusy } = await import('../shared/nexabotProxy.js')
  const sesi429 = getSession(akun429!)!
  const lane429 = nexabotSubmitLaneKey({ kind: 'cookie', source: 'master', secret: sesi429.secret })
  const sibuk = nexabotLaneBusy(lane429)
  assert.equal(sibuk.busy, true)
  assert.equal(sibuk.reason, 'cooldown')
  assert.ok(!router.candidateSessions('omni_flash').some((s) => s.id === akun429), 'akun cooldown dilewati rotasi')
  // Tiket: terpotong sekali dan consumed, bukan refunded saat pindah session.
  assert.equal((db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = 113').get() as any).balance, 9850)
  const tiket = db.prepare('SELECT state FROM nexabot_charge_ticket WHERE usage_id = ?').get(job.chargeUsageId) as any
  assert.equal(tiket.state, 'consumed')
})

test('satu member 5 job: 4 lane penuh paralel, ke-5 antre lalu langsung isi lane bebas', async () => {
  await freshState()
  db.prepare("DELETE FROM app_settings WHERE key = 'last_assigned_pool'").run()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (300, ?, ?, ?, ?, 1)').run('penuh300@test.local', 'x', 'Penuh 300', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (300, 100000)').run()
  let seq = 0
  respond = () => new Response(JSON.stringify({ job_id: `up-penuh-${++seq}` }), { status: 200 })
  const jobIds: number[] = []
  for (let i = 0; i < 5; i++) {
    jobIds.push(queue.enqueue({ userId: 300, model: 'omni_flash', idempotencyKey: `penuh-${i}`, payload: { prompt: `penuh-${i}` } }).jobId)
  }
  // Cap aktif per member (2) tidak boleh menyisakan lane idle selama tidak
  // ada member lain yang mengantre: keempat akun harus terpakai.
  for (let i = 0; i < 4; i++) assert.equal(await router.routeNextJob(), true, `job ${i + 1} harus jalan`)
  const sessions = jobIds.slice(0, 4).map((id) => queue.getJob(id)!.sessionId)
  assert.deepEqual(new Set(sessions), new Set(SESSION_IDS), '4 job di 4 lane berbeda')
  assert.equal(await router.routeNextJob(), false, 'keempat lane sibuk: job ke-5 antre, bukan 429/ditolak')
  assert.equal(queue.getJob(jobIds[4])!.queueStatus, 'QUEUED')

  // Lane pertama selesai → job ke-5 langsung mengambil lane itu.
  const pertama = queue.getJob(jobIds[0])!
  lock.releaseSessionLock(pertama.sessionId!, lock.getSessionLock(pertama.sessionId!)!.lockToken!)
  selesaiLaneUji(pertama.providerJobId)
  queue.markState(jobIds[0], 'COMPLETED')
  assert.equal(await router.routeNextJob(), true, 'job ke-5 langsung jalan begitu lane bebas')
  assert.equal(queue.getJob(jobIds[4])!.queueStatus, 'PROCESSING')
  assert.equal(queue.getJob(jobIds[4])!.sessionId, pertama.sessionId)
})

test('lane baru pulih dari cooldown ikut terisi: 4 job satu member di 4 lane', async () => {
  await freshState()
  for (const id of SESSION_IDS) { setHealth(id, 'VALID'); setAvailability(id, true, false) }
  db.prepare("DELETE FROM app_settings WHERE key = 'last_assigned_pool'").run()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (301, ?, ?, ?, ?, 1)').run('pulih301@test.local', 'x', 'Pulih 301', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (301, 100000)').run()
  // Lane #3 baru kena error: cooldown singkat yang segera habis, persis
  // kondisi uji member 27 Des 2026 (baseline bersih, #3 kosong tapi
  // dilewati). Sesudah pulih ia wajib ikut terisi, bukan idle.
  const { nexabotSubmitLaneKey, markNexabotLaneCooldown } = await import('../shared/nexabotProxy.js')
  const sesi3 = getSession(SESSION_IDS[2])!
  const lane3 = nexabotSubmitLaneKey({ kind: 'api-key', source: 'master', secret: sesi3.apiKey })
  laneClaim.cooldownLane(lane3, 30)
  markNexabotLaneCooldown(lane3, 30)
  assert.ok(router.sessionSkipReasons('omni_flash')[SESSION_IDS[2]]?.includes('cooldown'), 'alasan skip lane #3 terlihat')
  await new Promise((r) => setTimeout(r, 45))
  assert.equal(router.sessionSkipReasons('omni_flash')[SESSION_IDS[2]], undefined, 'cooldown habis: lane #3 kandidat lagi')

  let seq = 0
  respond = () => new Response(JSON.stringify({ job_id: `up-pulih-${++seq}` }), { status: 200 })
  const jobIds: number[] = []
  for (let i = 0; i < 5; i++) {
    jobIds.push(queue.enqueue({ userId: 301, model: 'omni_flash', idempotencyKey: `pulih-${i}`, payload: { prompt: `pulih-${i}` } }).jobId)
  }
  for (let i = 0; i < 4; i++) assert.equal(await router.routeNextJob(), true, `job ${i + 1} jalan`)
  assert.deepEqual(
    new Set(jobIds.slice(0, 4).map((id) => queue.getJob(id)!.sessionId)),
    new Set(SESSION_IDS),
    'keempat lane terisi termasuk lane yang baru pulih',
  )
  assert.equal(await router.routeNextJob(), false, 'job ke-5 antre saat semua lane sibuk')
  const pertama = queue.getJob(jobIds[0])!
  lock.releaseSessionLock(pertama.sessionId!, lock.getSessionLock(pertama.sessionId!)!.lockToken!)
  selesaiLaneUji(pertama.providerJobId)
  queue.markState(jobIds[0], 'COMPLETED')
  assert.equal(await router.routeNextJob(), true, 'selesai-ganti: job ke-5 langsung isi lane bebas')
  assert.equal(queue.getJob(jobIds[4])!.sessionId, pertama.sessionId)
})

test('cooldown 429 dibatasi: Retry-After raksasa tidak menyideline lane', async () => {
  await freshState()
  for (const id of SESSION_IDS) { setHealth(id, 'VALID'); setAvailability(id, true, false) }
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (302, ?, ?, ?, ?, 1)').run('cap302@test.local', 'x', 'Cap 302', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (302, 100000)').run()
  let percobaan = 0
  respond = () => (++percobaan === 1
    ? new Response('{"error":"rate limit"}', { status: 429, headers: { 'Retry-After': '3600' } })
    : new Response('{"job_id":"up-cap-429"}', { status: 200 }))
  calls.length = 0
  const { jobId } = queue.enqueue({ userId: 302, model: 'omni_flash', idempotencyKey: 'cap-429', payload: {} })
  assert.equal(await router.routeNextJob(), true, 'job pindah akun sehat')
  const headerPertama = JSON.stringify(calls[0].init?.headers ?? {})
  const akun429 = SESSION_IDS.find((id) => headerPertama.includes(id))!
  const alasan = router.sessionSkipReasons('omni_flash')[akun429] || ''
  const detik = Number(alasan.match(/cooldown lane (\d+)s/)?.[1] || 0)
  assert.ok(detik > 0 && detik <= 90, `cooldown dibatasi 90 detik, dapat: ${alasan}`)
  assert.notEqual(queue.getJob(jobId)!.sessionId, akun429)
})

test('head-of-line: job model terblokir tidak menahan job lain', async () => {
  await freshState()
  for (const id of SESSION_IDS) { setHealth(id, 'VALID'); setAvailability(id, true, false) }
  // Edit GPT ber-referensi hanya boleh session API key (#3). Jeda #3:
  // job GPT tertua tidak bisa dilayani, tapi job Omni di belakangnya
  // wajib tetap jalan di lane cookie yang kosong.
  setAvailability(SESSION_IDS[2], true, true)
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (303, ?, ?, ?, ?, 1)').run('hol303@test.local', 'x', 'HOL 303', 'user')
  db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (303, 100000)').run()
  respond = () => new Response('{"job_id":"up-hol"}', { status: 200 })
  const gpt = queue.enqueue({ userId: 303, model: 'gpt_image_2_5_flare', idempotencyKey: 'hol-gpt', payload: { prompt: 'x', refs: ['r'] } })
  const omni = queue.enqueue({ userId: 303, model: 'omni_flash', idempotencyKey: 'hol-omni', payload: { prompt: 'y' } })
  assert.equal(await router.routeNextJob(), true, 'job Omni di belakang tetap jalan')
  assert.equal(queue.getJob(omni.jobId)!.queueStatus, 'PROCESSING')
  assert.equal(queue.getJob(gpt.jobId)!.queueStatus, 'QUEUED', 'job terblokir tetap antre, tidak hilang/gagal')
  setAvailability(SESSION_IDS[2], true, false)
})

test('1 admin + 3 member berbarengan mengisi 4 lane, admin tanpa tiket', async () => {
  await freshState()
  for (const id of SESSION_IDS) { setHealth(id, 'VALID'); setAvailability(id, true, false) }
  db.prepare("DELETE FROM app_settings WHERE key = 'last_assigned_pool'").run()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (304, ?, ?, ?, ?, 1)').run('admin304@test.local', 'x', 'Admin 304', 'admin')
  const memberIds = [305, 306, 307]
  for (const id of memberIds) {
    db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, ?, ?, ?, 1)').run(id, `member${id}@test.local`, 'x', `Member ${id}`, 'user')
    db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (?, 100000)').run(id)
  }
  let seq = 0
  respond = () => new Response(JSON.stringify({ job_id: `up-campur-${++seq}` }), { status: 200 })
  // Persis uji user 27 Des 2026: 4 tab, 4 akun user berbeda.
  const jobIds = [304, ...memberIds].map((userId, i) =>
    queue.enqueue({ userId, model: 'omni_flash', idempotencyKey: `campur-${userId}`, payload: { prompt: `campur-${i}` } }).jobId)
  for (let i = 0; i < 4; i++) assert.equal(await router.routeNextJob(), true, `job akun ke-${i + 1} jalan`)
  assert.deepEqual(
    new Set(jobIds.map((id) => queue.getJob(id)!.sessionId)),
    new Set(SESSION_IDS),
    'admin + 3 member tersebar ke 4 lane, tidak ada lane kosong',
  )
  assert.ok(jobIds.every((id) => queue.getJob(id)!.queueStatus === 'PROCESSING'))
  // Admin tidak dipotong saldo/tiket; member masing-masing sekali.
  assert.equal(queue.getJob(jobIds[0])!.chargeUsageId, null)
  for (const id of jobIds.slice(1)) assert.ok(queue.getJob(id)!.chargeUsageId)
})

test('pool dinamis 7 akun: sync dari pool, 7 job 7 lane, job ke-8 selesai-ganti', async () => {
  await freshState()
  // Admin menambah akun sampai 7 di pool: session/lane harus muncul sendiri
  // lewat sync, tanpa ubah kode dan tanpa hardcode 4.
  const akun = Array.from({ length: 7 }, (_, i) => ({
    id: `acc_pool${i + 1}`, label: `Akun ${i + 1}`, cookie: `session=pool${i + 1}; theme=dark`,
  }))
  db.prepare(`INSERT INTO app_settings (key, value) VALUES ('nexabot_master_accounts', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(akun))
  try {
    const { listSessions, sessionIdForIndex, setHealth: sh, setAvailability: sa } =
      await import('../server/lib/nexabotSessionManager.js')
    const sessions = listSessions()
    assert.equal(sessions.length, 7, 'pool 7 akun -> 7 session otomatis')
    for (const s of sessions) { sh(s.id, 'VALID'); sa(s.id, true, false) }
    db.prepare("DELETE FROM app_settings WHERE key = 'last_assigned_pool'").run()
    db.prepare('INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (308, ?, ?, ?, ?, 1)').run('pool7@test.local', 'x', 'Pool7', 'user')
    db.prepare('INSERT OR IGNORE INTO nexabot_balance (user_id, balance) VALUES (308, 100000)').run()
    let seq = 0
    respond = () => new Response(JSON.stringify({ job_id: `up-pool7-${++seq}` }), { status: 200 })
    const jobIds = Array.from({ length: 8 }, (_, i) =>
      queue.enqueue({ userId: 308, model: 'omni_flash', idempotencyKey: `pool7-${i}`, payload: { prompt: `p7-${i}` } }).jobId)
    for (let i = 0; i < 7; i++) assert.equal(await router.routeNextJob(), true, `job ke-${i + 1} jalan`)
    assert.deepEqual(
      new Set(jobIds.slice(0, 7).map((id) => queue.getJob(id)!.sessionId)),
      new Set(Array.from({ length: 7 }, (_, i) => sessionIdForIndex(i))),
      '7 job menempati 7 lane berbeda',
    )
    assert.equal(queue.getJob(jobIds[7])!.queueStatus, 'QUEUED', 'job ke-8 antre, semua lane penuh')
    assert.equal(await router.routeNextJob(), false, 'tidak ada lane kosong: tidak memaksa')
    // Selesai-ganti: bebaskan lane job pertama, job ke-8 langsung mengisi.
    const { releaseSessionLock, lockForJob } = await import('../server/lib/nexabotSessionLock.js')
    const bebas = queue.getJob(jobIds[0])!
    queue.markState(jobIds[0], 'COMPLETED')
    const held = lockForJob(jobIds[0])
    if (held?.lockToken) releaseSessionLock(held.sessionId, held.lockToken)
    selesaiLaneUji(bebas.providerJobId)
    assert.equal(await router.routeNextJob(), true, 'job ke-8 selesai-ganti seketika')
    assert.equal(queue.getJob(jobIds[7])!.sessionId, bebas.sessionId)
  } finally {
    db.prepare("DELETE FROM app_settings WHERE key = 'nexabot_master_accounts'").run()
    db.prepare("DELETE FROM nexabot_session WHERE id IN ('NEXABOT_SESSION_5','NEXABOT_SESSION_6','NEXABOT_SESSION_7')").run()
  }
})
