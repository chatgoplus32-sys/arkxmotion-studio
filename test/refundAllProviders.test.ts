/**
 * SEGEL refund lintas provider:
 *  - sweeper kini menyapu semua wallet bertiket (PSbot/Drghi/Studio/SML/Muller)
 *    plus ARKX Nxbot (tabel tiket sendiri);
 *  - batas waktu keras mengembalikan saldo job yang tidak pernah terbukti selesai
 *    (running/unknown) setelah 72 jam, tapi COMPLETED tidak pernah direfund;
 *  - job antrean yang menggantung ditutup timeout oleh queue worker → failed
 *    sekaligus refund.
 */
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-refundall-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default as any
const { sweepStuckCharges } = await import('../server/lib/stuckChargeSweeper.js')
const { sweepTimedOutJobs } = await import('../server/lib/queueWorker.js')
const { kieTaskState } = await import('../server/lib/kieStatus.js')
const { refundChargeTicketForJob } = await import('../server/lib/providerChargeTicket.js')

type StatusUpstream = 'completed' | 'failed' | 'running' | 'unknown' | 'not-found'
const JAM = 60 * 60 * 1000

/** Stub: hanya job yang disebut yang punya status; sisanya unknown. */
function stub(statusPerJob: Record<string, StatusUpstream>) {
  return {
    checkJob: async (_provider: string, id: string): Promise<StatusUpstream> => statusPerJob[id] ?? 'unknown',
  }
}

function seedUser(id: number) {
  db.prepare(`INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', 'user', 1)`)
    .run(id, `member-refund-${id}@test.local`)
}
function seedBalance(table: string, userId: number, balance: number) {
  db.prepare(`INSERT INTO ${table} (user_id, balance) VALUES (?, ?)`).run(userId, balance)
}
function bacaSaldo(table: string, userId: number): number {
  return (db.prepare(`SELECT balance FROM ${table} WHERE user_id = ?`).get(userId) as any)?.balance
}
function seedUsage(table: string, userId: number, cost: number): number {
  const info = db.prepare(`INSERT INTO ${table} (user_id, model, cost, units, batch_id, status) VALUES (?, 'uji', ?, 1, ?, 'used')`)
    .run(userId, cost, `b-refund-${userId}-${Date.now()}-${Math.random()}`)
  return Number(info.lastInsertRowid)
}
function seedTicket(provider: string, usageId: number, userId: number, jobId: string, umurMs: number, maxJobs = 1) {
  const now = Date.now()
  db.prepare(`INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?, ?)`).run(provider, usageId, userId, maxJobs, jobId, now - umurMs, now - umurMs)
}

before(() => {
  for (const id of [7301, 7302, 7303, 7304, 7305, 7306, 7307, 7308]) seedUser(id)
  seedBalance('posbot_balance', 7301, 1000)
  seedBalance('universeai_balance', 7302, 2000)
  seedBalance('muller_balance', 7303, 3000)
  seedBalance('nexabot_balance', 7304, 4000)
  seedBalance('posbot_balance', 7305, 5000)
  seedBalance('seavi_balance', 7306, 50)
  seedBalance('kie_balance', 7307, 800)
  seedBalance('muse_balance', 7308, 600)
})

after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* sudah hilang */ }
  }
})

test('PSbot gagal (>24 jam) → saldo kembali', async () => {
  const usageId = seedUsage('posbot_usage', 7301, 500)
  seedTicket('posbot', usageId, 7301, 'pb-gagal-1', 25 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'pb-gagal-1': 'failed' }))
  assert.equal(hasil.refunded, 1)
  assert.equal(bacaSaldo('posbot_balance', 7301), 1500)
  assert.equal((db.prepare('SELECT status FROM posbot_usage WHERE id = ?').get(usageId) as any).status, 'refunded')
})

test('ARKX Studio masih RUNNING di batas keras (73 jam) → tetap direfund', async () => {
  const usageId = seedUsage('universeai_usage', 7302, 700)
  seedTicket('universeai', usageId, 7302, 'ua-macet-1', 73 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'ua-macet-1': 'running' }))
  assert.equal(hasil.refunded, 1, 'batas keras tidak boleh membiarkan job menggantung selamanya')
  assert.equal(bacaSaldo('universeai_balance', 7302), 2700)
})

test('Muller COMPLETED (73 jam) → TIDAK direfund', async () => {
  const usageId = seedUsage('muller_usage', 7303, 900)
  seedTicket('muller', usageId, 7303, 'mu-selesai-1', 73 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'mu-selesai-1': 'completed' }))
  assert.equal(hasil.refunded, 0)
  assert.equal(bacaSaldo('muller_balance', 7303), 3000)
  assert.equal((db.prepare('SELECT status FROM muller_usage WHERE id = ?').get(usageId) as any).status, 'used')
})

test('ARKX Nxbot gagal (>24 jam) → saldo kembali dari tiket Nxbot', async () => {
  const info = db.prepare(`INSERT INTO nexabot_usage (user_id, model, cost, status) VALUES (?, 't2v', ?, 'used')`).run(7304, 150)
  const usageId = Number(info.lastInsertRowid)
  const now = Date.now()
  db.prepare(`INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, job_id, created_at, updated_at)
    VALUES (?, ?, 'jobs', 'consumed', ?, ?, ?)`).run(usageId, 7304, 'nx-gagal-1', now - 25 * JAM, now - 25 * JAM)
  // Muller dari test sebelumnya masih kandidat di batas keras: nyatakan selesai
  // supaya sweep ini hanya menghitung refund Nxbot.
  const hasil = await sweepStuckCharges(stub({ 'nx-gagal-1': 'failed', 'mu-selesai-1': 'completed' }))
  assert.equal(hasil.refunded, 1)
  assert.equal(bacaSaldo('nexabot_balance', 7304), 4150)
  assert.equal((db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(usageId) as any).status, 'refunded')
})

test('queue worker: job menggantung 25 jam → failed + saldo kembali; job muda aman', async () => {
  const sekarang = Date.now()
  const usageId = seedUsage('posbot_usage', 7305, 300)
  seedTicket('posbot', usageId, 7305, 'pb-timeout-1', 25 * JAM)
  const masukkanJob = (jobId: string, umurMs: number) =>
    db.prepare(`INSERT INTO generation_job (user_id, provider, job_id, page, prompt, status, credential_source, server_poll, poll_misses, created_at, updated_at)
      VALUES (?, 'posbot', ?, 'motion', '', 'processing', 'server', 1, 0, ?, ?)`)
      .run(7305, jobId, sekarang - umurMs, sekarang - umurMs)
  masukkanJob('pb-timeout-1', 25 * JAM)
  masukkanJob('pb-muda-1', 5 * 60 * 1000)

  assert.equal(sweepTimedOutJobs(sekarang), 1, 'hanya job yang melewati batas yang ditutup')
  assert.equal((db.prepare("SELECT status FROM generation_job WHERE job_id = 'pb-timeout-1'").get() as any).status, 'failed')
  assert.equal((db.prepare("SELECT status FROM generation_job WHERE job_id = 'pb-muda-1'").get() as any).status, 'processing')
  assert.equal(bacaSaldo('posbot_balance', 7305), 5300)
  assert.equal((db.prepare('SELECT status FROM posbot_usage WHERE id = ?').get(usageId) as any).status, 'refunded')
})

test('terpotong tapi tanpa job id: ditahan dulu, direfund saat batas keras', async () => {
  const usageId = seedUsage('seavi_usage', 7306, 2)
  const now = Date.now()
  db.prepare(`INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
    VALUES ('seavi', ?, 7306, 1, 1, NULL, ?, ?)`).run(usageId, now - 3 * JAM, now - 3 * JAM)

  const cepat = await sweepStuckCharges(stub({ 'mu-selesai-1': 'completed' }))
  assert.equal(cepat.refunded, 0, 'tanpa job id jangan direfund cepat')
  assert.equal(bacaSaldo('seavi_balance', 7306), 50)

  db.prepare('UPDATE provider_charge_ticket SET updated_at = ? WHERE provider = ? AND usage_id = ?')
    .run(now - 73 * JAM, 'seavi', usageId)
  const keras = await sweepStuckCharges(stub({ 'mu-selesai-1': 'completed' }))
  assert.equal(keras.refunded, 1)
  assert.equal(bacaSaldo('seavi_balance', 7306), 52)
})

test('Kie AI: status task dipetakan konservatif', () => {
  assert.equal(kieTaskState({ data: { state: 'success' } }), 'completed')
  assert.equal(kieTaskState({ data: { state: 'fail' } }), 'failed')
  assert.equal(kieTaskState({ data: { state: 'generating' } }), 'running')
  assert.equal(kieTaskState({ data: { state: 'aneh-sekali' } }), 'unknown')
  assert.equal(kieTaskState(null), 'unknown')
})

test('Kie AI gagal (>2 jam) → saldo kembali lewat sweeper', async () => {
  const usageId = seedUsage('kie_usage', 7307, 250)
  seedTicket('kie', usageId, 7307, 'kie-gagal-1', 3 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'mu-selesai-1': 'completed', 'kie-gagal-1': 'failed' }))
  assert.equal(hasil.refunded, 1)
  assert.equal(bacaSaldo('kie_balance', 7307), 1050)
})

test('Kie AI: refund langsung saat status upstream gagal (tanpa menunggu sweeper)', () => {
  const usageId = seedUsage('kie_usage', 7307, 120)
  seedTicket('kie', usageId, 7307, 'kie-langsung-1', 5 * 60 * 1000)
  const hasil = refundChargeTicketForJob('kie', 'kie-langsung-1')
  assert.equal(hasil.refunded, 1)
  assert.equal(hasil.amount, 120)
  assert.equal(bacaSaldo('kie_balance', 7307), 1170)
  // Idempoten: panggilan kedua tidak menggandakan.
  assert.equal(refundChargeTicketForJob('kie', 'kie-langsung-1').refunded, 0)
  assert.equal(bacaSaldo('kie_balance', 7307), 1170)
})

test('MuseAI video gagal (>2 jam) → saldo kembali lewat sweeper', async () => {
  // muse_usage tidak punya kolom units (satu usage = satu generate).
  const usageId = Number(
    db.prepare("INSERT INTO muse_usage (user_id, model, cost, status) VALUES (?, 'muse-video', 400, 'used')").run(7308).lastInsertRowid,
  )
  seedTicket('muse', usageId, 7308, 'muse-gagal-1', 3 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'mu-selesai-1': 'completed', 'muse-gagal-1': 'failed' }))
  assert.equal(hasil.refunded, 1)
  assert.equal(bacaSaldo('muse_balance', 7308), 1000)
  assert.equal((db.prepare('SELECT status FROM muse_usage WHERE id = ?').get(usageId) as any).status, 'refunded')
})
