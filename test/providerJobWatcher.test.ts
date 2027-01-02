/**
 * Paket Uang & Kepercayaan item 4 — watcher server Seavi/Kie:
 * tab ditutup tetap finalisasi (generation_job done/failed + result_url),
 * notifikasi in-app tepat sekali, dan refund server idempoten lewat
 * watcher generik provider_job_owner (perluasan pola queueWorker).
 * Refund sweeper dipercepat: kandidat umur 35–45 menit, sweep 30–60 menit,
 * tetap hanya atas bukti upstream FAILED/404.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-secret-watcher'
process.env.SEAVI_MASTER_API_KEY = 'seavi-master-uji'
process.env.KIE_MASTER_API_KEY = 'kie-master-uji'

const { default: db } = await import('../server/db.js')
const { semaiJobProviderKeAntrean, PROVIDER_JOB_WATCHER_SEED_WINDOW_MS } = await import('../server/lib/providerJobWatcher.js')
const { jalankanTickSekali, petakanStatusSeavi, petakanStatusKie } = await import('../server/lib/queueWorker.js')
const {
  sweepStuckCharges, findStuckChargeCandidates,
  STUCK_CHARGE_MAX_AGE_MS, STUCK_CHARGE_SWEEP_INTERVAL_MS,
} = await import('../server/lib/stuckChargeSweeper.js')
// Impor ini membuat tabel provider_job_owner (dibuat lazily di modulnya).
await import('../server/lib/providerChargeTicket.js')

after(() => db.close())

const MENIT = 60_000
function seedUser(id: number, role = 'user') {
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, ?, 'x', ?, ?, 1, 'pro')")
    .run(id, `watch${id}@example.test`, `User ${id}`, role)
}
function seedSaldo(provider: 'seavi' | 'kie', userId: number, balance: number) {
  db.prepare(`INSERT INTO ${provider}_balance (user_id, balance) VALUES (?, ?)`).run(userId, balance)
}
function saldo(provider: 'seavi' | 'kie', userId: number): number {
  return (db.prepare(`SELECT balance FROM ${provider}_balance WHERE user_id = ?`).get(userId) as { balance: number } | undefined)?.balance ?? 0
}
function seedUsage(provider: 'seavi' | 'kie', userId: number, cost: number, units = 1): number {
  const info = db.prepare(
    `INSERT INTO ${provider}_usage (user_id, model, cost, units, batch_id, status) VALUES (?, ?, ?, ?, ?, 'used')`,
  ).run(userId, `${provider}-model-uji`, cost, units, `b-${provider}-${userId}-${Date.now()}-${Math.random()}`)
  return Number(info.lastInsertRowid)
}
function seedTiket(provider: 'seavi' | 'kie', usageId: number, userId: number, jobId: string, maxJobs = 1, umurMs = 0) {
  const t = Date.now() - umurMs
  db.prepare(
    `INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
  ).run(provider, usageId, userId, maxJobs, jobId, t, t)
}
function seedOwner(provider: 'seavi' | 'kie', jobId: string, userId: number, usageId: number | null, umurMs = 2 * MENIT) {
  db.prepare(
    'INSERT INTO provider_job_owner (provider, job_id, user_id, usage_id, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(provider, jobId, userId, usageId, Date.now() - umurMs)
}
function barisJob(provider: string, jobId: string) {
  return db.prepare('SELECT * FROM generation_job WHERE provider = ? AND job_id = ?').get(provider, jobId) as any
}
function jumlahNotif(userId: number, type: string, jobId: string): number {
  return (db.prepare(
    "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = ? AND message LIKE ?",
  ).get(userId, type, `%Job ${jobId}%`) as { n: number }).n
}

// Stub upstream: status per jobId diatur tiap test lewat peta ini.
const statusSeavi = new Map<string, any>()
const statusKie = new Map<string, any>()
const fetchStub = (async (input: any) => {
  const url = String(input?.url || input)
  const mSeavi = /\/generate\/([^/]+)\/status/.exec(url)
  if (mSeavi) {
    const data = statusSeavi.get(decodeURIComponent(mSeavi[1]))
    if (!data) return Response.json({ status: 'running' })
    if (data.__http) return Response.json({}, { status: data.__http })
    return Response.json(data)
  }
  if (url.includes('recordInfo')) {
    const taskId = new URL(url).searchParams.get('taskId') || ''
    const data = statusKie.get(taskId)
    if (!data) return Response.json({ code: 200, data: { state: 'generating' } })
    if (data.__http) return Response.json({}, { status: data.__http })
    return Response.json(data)
  }
  return Response.json({}, { status: 404 })
}) as typeof fetch

test('semai watcher: owner Seavi/Kie masuk antrean sekali, job lama tidak disemai, hapus tidak hidup lagi', () => {
  seedUser(970001)
  seedSaldo('seavi', 970001, 10)
  seedSaldo('kie', 970001, 100000)
  const usageSeavi = seedUsage('seavi', 970001, 2)
  seedTiket('seavi', usageSeavi, 970001, 'sv-sukses-1')
  seedOwner('seavi', 'sv-sukses-1', 970001, usageSeavi)
  const usageKie = seedUsage('kie', 970001, 5000)
  seedTiket('kie', usageKie, 970001, 'kie-gagal-1')
  seedOwner('kie', 'kie-gagal-1', 970001, usageKie)
  // Job lebih tua dari jendela semai: tidak dibanjiri notifikasi lama.
  seedOwner('seavi', 'sv-lama-1', 970001, null, PROVIDER_JOB_WATCHER_SEED_WINDOW_MS + MENIT)

  const pertama = semaiJobProviderKeAntrean()
  assert.equal(pertama.disemai, 2)
  const baris = barisJob('seavi', 'sv-sukses-1')
  assert.equal(baris.status, 'pending')
  assert.equal(baris.credential_source, 'server')
  assert.equal(baris.server_poll, 1)
  assert.equal(baris.model, 'seavi-model-uji')
  assert.equal(barisJob('seavi', 'sv-lama-1'), undefined)

  assert.equal(semaiJobProviderKeAntrean().disemai, 0, 'semai idempoten')

  // Baris Antrean yang dihapus member tidak disemai ulang oleh watcher.
  db.prepare("DELETE FROM generation_job WHERE provider = 'kie' AND job_id = 'kie-gagal-1'").run()
  assert.equal(semaiJobProviderKeAntrean().disemai, 0)
  assert.equal(barisJob('kie', 'kie-gagal-1'), undefined)
  // Kembalikan untuk test finalisasi berikut (seed manual setara watcher).
  db.prepare(
    `INSERT INTO generation_job (user_id, provider, job_id, model, status, credential_source, server_poll, created_at, updated_at)
     VALUES (970001, 'kie', 'kie-gagal-1', 'kie-model-uji', 'pending', 'server', 1, ?, ?)`,
  ).run(Date.now() - 2 * MENIT, Date.now() - 2 * MENIT)
})

test('tab ditutup: Seavi selesai difinalisasi + notifikasi, Kie gagal direfund + notifikasi, tepat sekali', async () => {
  statusSeavi.set('sv-sukses-1', { status: 'completed', result: { url: 'https://cdn.example/sv-sukses-1.mp4' } })
  statusKie.set('kie-gagal-1', { code: 200, data: { state: 'fail', failMsg: 'render gagal' } })

  const tick1 = await jalankanTickSekali(fetchStub)
  assert.equal(tick1.selesai, 1)
  assert.equal(tick1.gagal, 1)

  const sukses = barisJob('seavi', 'sv-sukses-1')
  assert.equal(sukses.status, 'done')
  assert.equal(sukses.result_url, 'https://cdn.example/sv-sukses-1.mp4')
  assert.equal(saldo('seavi', 970001), 10, 'job sukses tidak direfund')
  assert.equal(jumlahNotif(970001, 'success', 'sv-sukses-1'), 1)

  const gagal = barisJob('kie', 'kie-gagal-1')
  assert.equal(gagal.status, 'failed')
  assert.match(gagal.last_error, /saldo dikembalikan otomatis/)
  assert.equal(saldo('kie', 970001), 105000, 'saldo Kie kembali dari server walau tab ditutup')
  assert.equal(jumlahNotif(970001, 'error', 'kie-gagal-1'), 1)

  const tick2 = await jalankanTickSekali(fetchStub)
  assert.equal(tick2.selesai, 0)
  assert.equal(tick2.gagal, 0)
  assert.equal(saldo('kie', 970001), 105000, 'tick ulang tidak refund dobel')
  assert.equal(jumlahNotif(970001, 'success', 'sv-sukses-1'), 1, 'notifikasi tidak dobel')
  assert.equal(jumlahNotif(970001, 'error', 'kie-gagal-1'), 1)
})

test('multi-job gagal: difinalisasi failed tetapi TIDAK refund penuh otomatis', async () => {
  seedUser(970002)
  seedSaldo('seavi', 970002, 10)
  const usage = seedUsage('seavi', 970002, 6, 3)
  seedTiket('seavi', usage, 970002, 'sv-multi-1', 3)
  seedOwner('seavi', 'sv-multi-1', 970002, usage)
  assert.equal(semaiJobProviderKeAntrean().disemai, 1)
  statusSeavi.set('sv-multi-1', { status: 'failed', error: { code: 'GENERATION_FAILED', message: 'gagal' } })

  await jalankanTickSekali(fetchStub)
  assert.equal(barisJob('seavi', 'sv-multi-1').status, 'failed')
  assert.equal(saldo('seavi', 970002), 10, 'usage multi-job tidak direfund penuh (job lain bisa sukses)')
  assert.equal(jumlahNotif(970002, 'error', 'sv-multi-1'), 1)
})

test('admin tanpa potongan: tetap difinalisasi + notifikasi, tanpa klaim refund', async () => {
  seedUser(970003, 'admin')
  seedOwner('kie', 'kie-admin-1', 970003, null)
  assert.equal(semaiJobProviderKeAntrean().disemai, 1)
  statusKie.set('kie-admin-1', {
    code: 200,
    data: { state: 'success', resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/kie-admin-1.mp4'] }) },
  })
  await jalankanTickSekali(fetchStub)
  const baris = barisJob('kie', 'kie-admin-1')
  assert.equal(baris.status, 'done')
  assert.equal(baris.result_url, 'https://cdn.example/kie-admin-1.mp4')
  assert.equal(jumlahNotif(970003, 'success', 'kie-admin-1'), 1)
})

test('masih jalan / 404 / status asing: tidak terminal, tidak refund, browser tidak terganggu', async () => {
  seedUser(970004)
  seedSaldo('seavi', 970004, 10)
  seedSaldo('kie', 970004, 50000)
  const usageSeavi = seedUsage('seavi', 970004, 2)
  seedTiket('seavi', usageSeavi, 970004, 'sv-jalan-1')
  seedOwner('seavi', 'sv-jalan-1', 970004, usageSeavi)
  const usageKie = seedUsage('kie', 970004, 5000)
  seedTiket('kie', usageKie, 970004, 'kie-404-1')
  seedOwner('kie', 'kie-404-1', 970004, usageKie)
  assert.equal(semaiJobProviderKeAntrean().disemai, 2)

  statusSeavi.set('sv-jalan-1', { status: 'running', progress: 40 })
  statusKie.set('kie-404-1', { __http: 404 })
  await jalankanTickSekali(fetchStub)
  assert.equal(barisJob('seavi', 'sv-jalan-1').status, 'pending', 'job berjalan tidak ditandai gagal')
  assert.equal(barisJob('kie', 'kie-404-1').status, 'pending', '404 watcher bukan vonis gagal')
  assert.equal(barisJob('kie', 'kie-404-1').poll_misses, 1)
  assert.equal(saldo('seavi', 970004), 10)
  assert.equal(saldo('kie', 970004), 50000, 'tidak ada refund tanpa bukti gagal final')
  assert.equal(jumlahNotif(970004, 'error', 'kie-404-1'), 0)

  // Upstream akhirnya menjawab selesai: finalisasi tetap jalan.
  statusKie.set('kie-404-1', {
    code: 200,
    data: { state: 'success', resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/kie-404-1.mp4'] }) },
  })
  statusSeavi.set('sv-jalan-1', { status: 'completed', result: { url: 'https://cdn.example/sv-jalan-1.mp4' } })
  await jalankanTickSekali(fetchStub)
  assert.equal(barisJob('kie', 'kie-404-1').status, 'done')
  assert.equal(barisJob('seavi', 'sv-jalan-1').status, 'done')
  assert.equal(saldo('kie', 970004), 50000)
})

test('pemetaan status watcher konservatif: selesai tanpa URL / asing = sementara', () => {
  assert.equal(petakanStatusSeavi({ status: 'completed', result: {} }).keadaan, 'sementara')
  assert.equal(petakanStatusSeavi({ status: 'aneh' }).keadaan, 'sementara')
  assert.equal(petakanStatusSeavi({ status: 'cancelled' }).keadaan, 'gagal')
  assert.equal(petakanStatusKie({ code: 200, data: { state: 'success' } }).keadaan, 'sementara')
  assert.equal(petakanStatusKie({ code: 200, data: { state: 'aneh' } }).keadaan, 'sementara')
  const kie = petakanStatusKie({
    code: 200,
    data: { state: 'success', resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/x.mp4'] }) },
  })
  assert.equal(kie.keadaan, 'selesai')
  assert.equal(kie.resultUrl, 'https://cdn.example/x.mp4')
})

test('sweeper dipercepat: umur 35–45 menit, sweep 30–60 menit, refund atas bukti gagal di 41 menit', async () => {
  assert.ok(STUCK_CHARGE_MAX_AGE_MS >= 35 * MENIT && STUCK_CHARGE_MAX_AGE_MS <= 45 * MENIT,
    `umur kandidat ${STUCK_CHARGE_MAX_AGE_MS / MENIT} menit di rentang 35–45`)
  assert.ok(STUCK_CHARGE_SWEEP_INTERVAL_MS >= 30 * MENIT && STUCK_CHARGE_SWEEP_INTERVAL_MS <= 60 * MENIT,
    `interval sweep ${STUCK_CHARGE_SWEEP_INTERVAL_MS / MENIT} menit di rentang 30–60`)

  seedUser(970005)
  seedSaldo('seavi', 970005, 10)
  const usage = seedUsage('seavi', 970005, 2)
  seedTiket('seavi', usage, 970005, 'sv-sweep-41', 1, 41 * MENIT)
  assert.ok(findStuckChargeCandidates().some((c) => c.usageId === usage), 'tiket 41 menit sudah kandidat')

  const hasil = await sweepStuckCharges({
    checkSeaviJob: async (id) => (id === 'sv-sweep-41' ? 'failed' : 'unknown'),
  })
  assert.equal(hasil.refunded, 1)
  assert.equal(saldo('seavi', 970005), 12)

  const hasil2 = await sweepStuckCharges({
    checkSeaviJob: async (id) => (id === 'sv-sweep-41' ? 'failed' : 'unknown'),
  })
  assert.equal(hasil2.refunded, 0, 'sweep ulang tidak refund dobel')
  assert.equal(saldo('seavi', 970005), 12)
})

test('klien tidak bisa track/claim job Seavi/Kie (anti klaim job orang), hapus baris sendiri tetap bisa', async () => {
  const express = (await import('express')).default
  const jwt = (await import('jsonwebtoken')).default
  const generationJobsRoutes = (await import('../server/routes/generationJobs.js')).default
  const app = express()
  app.use(express.json())
  app.use('/api/generation-jobs', generationJobsRoutes)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const base = `http://127.0.0.1:${(server.address() as any).port}`
  const token = jwt.sign({ id: 970004, email: 'watch970004@example.test', role: 'user' }, 'test-secret-watcher')
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  try {
    const track = await fetch(`${base}/api/generation-jobs`, {
      method: 'POST', headers,
      body: JSON.stringify({ provider: 'seavi', jobId: 'sv-sukses-1', credentialSource: 'server' }),
    })
    assert.equal(track.status, 400, 'track klien untuk job watcher ditolak')
    const claim = await fetch(`${base}/api/generation-jobs/claim/kie/kie-404-1`, { method: 'POST', headers })
    assert.equal(claim.status, 400, 'claim tab untuk job watcher ditolak')
    assert.equal(barisJob('kie', 'kie-404-1').status, 'done', 'status job tidak berubah oleh klaim ditolak')

    const hapus = await fetch(`${base}/api/generation-jobs/seavi/sv-jalan-1`, { method: 'DELETE', headers })
    assert.equal(hapus.status, 200, 'pemilik tetap bisa menghapus baris Antreannya')
    assert.equal(barisJob('seavi', 'sv-jalan-1'), undefined)
    assert.equal(semaiJobProviderKeAntrean().disemai, 0, 'baris terhapus tidak disemai ulang')
  } finally {
    server.close()
  }
})
