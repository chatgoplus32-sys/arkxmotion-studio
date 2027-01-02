// Paket Uang & Kepercayaan A item 1+2 — probe pool NexaBot sadar
// kredit dan finalisasi lepas dari poll orchestrator.
//
// Item 2: body probe di-parse; kredit 0 tidak kembali VALID; routing
// memakai akun paling dekat kedaluwarsa dulu (yang masih layak); alert
// admin kredit tipis / expiry <48 jam lewat notifikasi panel admin.
// Item 1 (perilaku): finalisasi lambat satu job tidak menahan poll
// mendeteksi job lane lain yang terminal.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clearNexabotLanes } from '../shared/nexabotProxy.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-probe-kredit.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
process.env.NEXABOT_BASE = 'https://nexabot.id'
process.env.APP_URL = 'https://app.test.local'
const UPLOAD_DIR = path.join(__dirname, '..', 'data', 'test-uploads-probe-kredit')
fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
process.env.UPLOAD_DIR = UPLOAD_DIR
delete process.env.NEXABOT_MASTER_API_KEY
delete process.env.NEXABOT_ORCHESTRATOR_ENABLED

const db = (await import('../server/db.js')).default as any
const manager = await import('../server/lib/nexabotSessionManager.js')
const health = await import('../server/lib/nexabotSessionHealth.js')
const router = await import('../server/lib/nexabotMultiSessionRouter.js')
const worker = await import('../server/lib/nexabotOrchestratorWorker.js')
const queue = await import('../server/lib/nexabotGlobalQueue.js')
const { SESSION_IDS } = manager

for (const [i, id] of SESSION_IDS.entries()) {
  manager.upsertSession({ id, label: `S${i + 1}`, authenticationType: 'cookie', secret: `session=akun-${i + 1}; theme=dark` })
  manager.setHealth(id, 'VALID')
}
db.prepare('INSERT INTO users (id, email, password, name, role, approved) VALUES (1, ?, ?, ?, ?, 1)')
  .run('probe@test.local', 'x', 'Probe', 'user')
db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (1, 10000)').run()

const HARI = 24 * 60 * 60 * 1000
let respond: (url: string, init: any) => Promise<Response> | Response =
  () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
const originalFetch = globalThis.fetch
globalThis.fetch = async (url: any, init: any) => respond(String(url), init)

function resetPool() {
  clearNexabotLanes()
  db.prepare('UPDATE nexabot_session_lock SET lock_token = NULL, job_id = NULL, lease_until = NULL').run()
  db.prepare('UPDATE nexabot_session SET credit_balance = NULL, credit_checked_at = NULL, package_expires_at = NULL, unlimited_active = NULL').run()
  for (const id of SESSION_IDS) {
    manager.setHealth(id, 'VALID')
    manager.setAvailability(id, true, false)
  }
  db.prepare("DELETE FROM notifications WHERE target = 'admins'").run()
  db.prepare("DELETE FROM app_settings WHERE key = 'last_assigned_pool'").run()
}

function notifikasiAdmin(title: string, sessionId: string): number {
  return (db.prepare(
    "SELECT COUNT(*) AS n FROM notifications WHERE target = 'admins' AND title = ? AND message LIKE ?",
  ).get(title, `%${sessionId}%`) as any).n
}

after(async () => {
  globalThis.fetch = originalFetch
  await worker.antreanFinalisasiNexabot.kosong()
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
})

test('classifyProbe membaca body: kredit 0 bukan VALID, tipis LOW_CREDIT, tak terbaca tetap VALID', () => {
  const now = Date.now()
  assert.equal(health.classifyProbe(200, '{"credit":0}', now), 'NO_CREDIT')
  assert.equal(health.classifyProbe(200, '{"credit":0,"unlimited":true,"expires_at":"' + new Date(now + 10 * HARI).toISOString() + '"}', now), 'LOW_CREDIT',
    'kredit 0 + Unlimited aktif: DEGRADED, bukan VALID')
  assert.equal(health.classifyProbe(200, '{"credit":3}', now), 'LOW_CREDIT')
  assert.equal(health.classifyProbe(200, '{"credit":54}', now), 'VALID')
  assert.equal(health.classifyProbe(200, '{}', now), 'VALID', 'kredit tidak terbaca bukan kredit nol')
  assert.equal(health.classifyProbe(200, '{"ok":false,"error":"sesi tidak dikenal"}', now), 'EXPIRED')
  assert.equal(health.classifyProbe(200, '{"authenticated":false}', now), 'REVOKED')
  assert.equal(health.classifyProbe(503, '{"credit":0}', now), 'PROVIDER_UNAVAILABLE',
    'gangguan sementara tidak mematikan session walau body menyebut kredit')
})

test('probe kredit 0: UNHEALTHY NO_CREDIT, tersimpan, alert admin, router melewati; kredit kembali = VALID lagi', async () => {
  resetPool()
  respond = (url) => url.endsWith('/api/auth/me')
    ? new Response('{}', { status: 200 })
    : new Response('{"ok":true,"credit":0}', { status: 200 })

  const hasil = await health.probeSession(SESSION_IDS[0])
  assert.equal(hasil.classification, 'NO_CREDIT')
  assert.equal(hasil.health, 'UNHEALTHY')
  assert.equal(hasil.creditBalance, 0)
  const view = manager.listSessions().find((s) => s.id === SESSION_IDS[0])!
  assert.equal(view.healthStatus, 'UNHEALTHY')
  assert.equal(view.lastErrorCode, 'NO_CREDIT')
  assert.equal(view.creditBalance, 0)
  assert.ok(view.creditCheckedAt)
  assert.equal(notifikasiAdmin('Session Nexabot bermasalah', SESSION_IDS[0]), 1)
  assert.ok(!router.candidateSessions('t2v').some((s) => s.id === SESSION_IDS[0]),
    'akun kredit habis tidak menerima job')

  respond = () => new Response('{"ok":true,"credit":20}', { status: 200 })
  const pulih = await health.probeSession(SESSION_IDS[0])
  assert.equal(pulih.classification, 'VALID')
  assert.equal(manager.listSessions().find((s) => s.id === SESSION_IDS[0])!.creditBalance, 20)
  assert.ok(router.candidateSessions('t2v').some((s) => s.id === SESSION_IDS[0]))
})

test('alert admin kredit tipis dan expiry <48 jam, dedupe selama belum dibaca', async () => {
  resetPool()
  const expiry = Date.now() + 24 * 60 * 60 * 1000
  respond = () => new Response(
    JSON.stringify({ ok: true, credit: 0, plan: 'Omni Unlimited', expires_at: new Date(expiry).toISOString() }),
    { status: 200 },
  )
  const hasil = await health.probeSession(SESSION_IDS[0])
  assert.equal(hasil.classification, 'LOW_CREDIT', 'Unlimited aktif: masih layak, tapi tidak VALID')
  assert.equal(hasil.health, 'DEGRADED')
  assert.equal(hasil.packageExpiresAt, expiry)
  assert.equal(hasil.unlimitedActive, true)
  assert.equal(notifikasiAdmin('Kredit Nexabot tipis', SESSION_IDS[0]), 1)
  assert.equal(notifikasiAdmin('Paket Nexabot hampir kedaluwarsa', SESSION_IDS[0]), 1)
  // Masih layak dirouting karena Unlimited yang membayar.
  assert.ok(router.candidateSessions('t2v').some((s) => s.id === SESSION_IDS[0]))

  await health.probeSession(SESSION_IDS[0])
  assert.equal(notifikasiAdmin('Kredit Nexabot tipis', SESSION_IDS[0]), 1, 'probe berikutnya tidak membanjiri panel')
  assert.equal(notifikasiAdmin('Paket Nexabot hampir kedaluwarsa', SESSION_IDS[0]), 1)
})

test('sesi cookie: masa berlaku dilengkapi dari /api/auth/me bila credits tanpa sinyal paket', async () => {
  resetPool()
  const expiry = Date.now() + 10 * HARI
  const urls: string[] = []
  respond = (url) => {
    urls.push(url)
    if (url.endsWith('/api/auth/me')) {
      return new Response(JSON.stringify({
        authenticated: true, plan: 'Omni Unlimited', until: new Date(expiry).toISOString(),
      }), { status: 200 })
    }
    return new Response('{"ok":true,"telegram_id":"123","registered":true,"credit":54}', { status: 200 })
  }
  const hasil = await health.probeSession(SESSION_IDS[1])
  assert.equal(hasil.classification, 'VALID')
  assert.equal(hasil.creditBalance, 54)
  assert.equal(hasil.packageExpiresAt, expiry)
  assert.equal(hasil.unlimitedActive, true)
  assert.ok(urls.some((u) => u.endsWith('/api/auth/me')))
  const view = manager.listSessions().find((s) => s.id === SESSION_IDS[1])!
  assert.equal(view.packageExpiresAt, expiry)
  assert.equal(view.unlimitedActive, true)
})

test('routing: akun paling dekat kedaluwarsa dulu, tanpa data expiry terakhir, kredit habis dilewati', () => {
  resetPool()
  const now = Date.now()
  manager.recordProbeKredit(SESSION_IDS[0], { creditBalance: 54, packageExpiresAt: now + 30 * HARI, unlimitedActive: true }, now)
  manager.recordProbeKredit(SESSION_IDS[1], { creditBalance: 54, packageExpiresAt: now + 2 * HARI, unlimitedActive: true }, now)
  manager.recordProbeKredit(SESSION_IDS[2], { creditBalance: 54, packageExpiresAt: now + 10 * HARI, unlimitedActive: true }, now)
  // SESSION_IDS[3]: belum ada data probe sama sekali.
  assert.deepEqual(
    router.candidateSessions('t2v', now).map((s) => s.id),
    [SESSION_IDS[1], SESSION_IDS[2], SESSION_IDS[0], SESSION_IDS[3]],
    'expiry terdekat dulu, yang tak diketahui terakhir',
  )

  // Akun terdekat kedaluwarsa tapi kreditnya habis tanpa Unlimited:
  // tidak layak, walau health-nya VALID (mis. baru sukses job lama).
  manager.recordProbeKredit(SESSION_IDS[1], { creditBalance: 0, packageExpiresAt: now + 2 * HARI, unlimitedActive: false }, now)
  manager.setHealth(SESSION_IDS[1], 'VALID')
  assert.match(router.sessionSkipReasons('t2v', now)[SESSION_IDS[1]] || '', /kredit habis/)
  assert.deepEqual(
    router.candidateSessions('t2v', now).map((s) => s.id),
    [SESSION_IDS[2], SESSION_IDS[0], SESSION_IDS[3]],
  )

  // Flag Unlimited lama yang masa berlakunya sudah lewat juga tidak
  // membebaskan akun kredit 0.
  manager.recordProbeKredit(SESSION_IDS[1], { creditBalance: 0, packageExpiresAt: now - HARI, unlimitedActive: true }, now)
  assert.match(router.sessionSkipReasons('t2v', now)[SESSION_IDS[1]] || '', /kredit habis/)
})

test('markSessionSuccess tidak menghidupkan lagi akun kredit habis', () => {
  resetPool()
  const now = Date.now()
  manager.recordProbeKredit(SESSION_IDS[0], { creditBalance: 0, packageExpiresAt: null, unlimitedActive: false }, now)
  manager.setHealth(SESSION_IDS[0], 'UNHEALTHY', 'NO_CREDIT')
  manager.markSessionSuccess(SESSION_IDS[0])
  const view = manager.listSessions().find((s) => s.id === SESSION_IDS[0])!
  assert.equal(view.healthStatus, 'UNHEALTHY', 'sukses job lama bukan bukti kredit kembali')
  assert.ok(view.lastSuccessAt, 'sukses terakhir tetap tercatat')
})

test('finalisasi lambat satu job tidak menahan poll mendeteksi job lane lain', async () => {
  resetPool()
  const mp4 = Buffer.concat([
    Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(16),
    Buffer.from('moov'), Buffer.alloc(16),
  ])
  let pollB = 0
  respond = async (url) => {
    if (url.includes('/api/v1/jobs/up-lambat')) {
      return new Response('{"status":"completed","url":"https://cdn.example/lambat.mp4"}', { status: 200 })
    }
    if (url.includes('/api/v1/jobs/up-cepat')) {
      pollB++
      // Poll pertama B masih processing; sesudah A terdeteksi selesai
      // dan finalisasinya menggantung, poll berikutnya harus tetap
      // jalan dan mendeteksi B selesai.
      return pollB === 1
        ? new Response('{"status":"processing"}', { status: 200 })
        : new Response('{"status":"completed","url":"https://cdn.example/cepat.mp4"}', { status: 200 })
    }
    if (url.includes('lambat.mp4')) {
      await new Promise((r) => setTimeout(r, 400))
      return new Response(mp4, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(mp4.length) } })
    }
    if (url.includes('cepat.mp4')) {
      return new Response(mp4, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(mp4.length) } })
    }
    return new Response('{}', { status: 200 })
  }

  const a = queue.enqueue({ userId: 1, model: 'veo_t2v', idempotencyKey: 'finalisasi-lambat', payload: { prompt: 'a' } })
  const b = queue.enqueue({ userId: 1, model: 'veo_t2v', idempotencyKey: 'finalisasi-cepat', payload: { prompt: 'b' } })
  queue.markState(a.jobId, 'PROCESSING', { sessionId: SESSION_IDS[0], providerJobId: 'up-lambat', startedAt: Date.now() })
  queue.markState(b.jobId, 'PROCESSING', { sessionId: SESSION_IDS[1], providerJobId: 'up-cepat', startedAt: Date.now() })

  const mulai = Date.now()
  assert.equal(await worker.drainTick(), 1, 'A terdeteksi selesai')
  assert.ok(Date.now() - mulai < 300, 'poll tidak menunggu unduhan finalisasi A (400ms)')
  assert.equal(queue.getJob(a.jobId)!.queueStatus, 'PROCESSING', 'A masih difinalisasi di antrean terpisah')
  assert.ok(queue.getJob(a.jobId)!.upstreamDoneAt)

  assert.equal(await worker.drainTick(), 1, 'poll berikutnya mendeteksi B selesai walau A belum beres')
  await worker.antreanFinalisasiNexabot.kosong()
  assert.equal(queue.getJob(a.jobId)!.queueStatus, 'COMPLETED', JSON.stringify(queue.getJob(a.jobId)))
  assert.equal(queue.getJob(b.jobId)!.queueStatus, 'COMPLETED')
  assert.match(queue.getJob(a.jobId)!.resultUrl, /^https:\/\/app\.test\.local\//)
})

test('finalisasi tertinggal (upstream selesai, antrean kosong) dipulihkan', async () => {
  resetPool()
  const mp4 = Buffer.concat([
    Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(16),
    Buffer.from('moov'), Buffer.alloc(16),
  ])
  respond = (url) => {
    if (url.includes('/download')) {
      return new Response('{"url":"https://cdn.example/tertulis.mp4"}', { status: 200 })
    }
    if (url.includes('tertulis.mp4')) {
      return new Response(mp4, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(mp4.length) } })
    }
    return new Response('{}', { status: 200 })
  }
  const job = queue.enqueue({ userId: 1, model: 'veo_t2v', idempotencyKey: 'finalisasi-tertinggal', payload: { prompt: 'c' } })
  queue.markState(job.jobId, 'PROCESSING', {
    sessionId: SESSION_IDS[2], providerJobId: 'up-tertinggal',
    startedAt: Date.now() - 60_000, upstreamDoneAt: Date.now() - 30_000,
  })
  assert.equal(worker.pulihkanFinalisasiTertinggal(), 1)
  assert.equal(worker.pulihkanFinalisasiTertinggal(), 0, 'dedupe: yang sudah antre tidak dititip ulang')
  await worker.antreanFinalisasiNexabot.kosong()
  assert.equal(queue.getJob(job.jobId)!.queueStatus, 'COMPLETED', JSON.stringify(queue.getJob(job.jobId)))
})
