// ─── Test penjaga refund klien (P0-10) ───────────────────────────────────────
// Eksploitasi yang ditutup: generate → unduh hasil → panggil /refund klien
// dengan usage_id → saldo kembali utuh, padahal job sudah sukses upstream.
// Bukti job yang dipercaya hanyalah tiket yang ditulis relay saat submit
// diterima upstream (provider_charge_ticket.last_job_id /
// nexabot_charge_ticket.state='consumed'). Test ini menembak HTTP sungguhan
// — kedelapan router wallet dipasang di port acak — supaya gate, validasi,
// dan bentuk respons ikut teruji.
//
// Alur legit yang harus TETAP jalan: refund usage tanpa job (tidak pernah
// submit / gagal sebelum submit) → 200 + saldo kembali; refund ganda
// bersamaan → hanya satu yang mengkredit.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-client-refund-guard.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-client-refund-guard'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
const { canClientRefund } = await import('../server/lib/refundGuard.js')

const USER_ID = 1
const userToken = jwt.sign({ id: USER_ID, email: 'user@test.local', role: 'user' }, JWT_SECRET)

const PROVIDERS = [
  { name: 'muse', mount: '/api/muse', usage: 'muse_usage', balance: 'muse_balance' },
  { name: 'seavi', mount: '/api/seavi', usage: 'seavi_usage', balance: 'seavi_balance' },
  { name: 'posbot', mount: '/api/posbot', usage: 'posbot_usage', balance: 'posbot_balance' },
  { name: 'runninghub', mount: '/api/runninghub-wallet', usage: 'runninghub_usage', balance: 'runninghub_balance' },
  { name: 'kie', mount: '/api/kie-wallet', usage: 'kie_usage', balance: 'kie_balance' },
  { name: 'dirghi', mount: '/api/dirghi-wallet', usage: 'dirghi_usage', balance: 'dirghi_balance' },
  { name: 'createpulse', mount: '/api/createpulse', usage: 'createpulse_usage', balance: 'createpulse_balance' },
  { name: 'nexabot', mount: '/api/nexabot', usage: 'nexabot_usage', balance: 'nexabot_balance' },
] as const

type ProviderName = (typeof PROVIDERS)[number]['name']

const app = express()
app.use(express.json())
for (const p of PROVIDERS) {
  const file = p.name === 'createpulse' ? 'createpulse' : `${p.name}Wallet`
  const router = (await import(`../server/routes/${file}.js`)).default
  app.use(p.mount, router)
}

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'User Uji', 'user', 1)").run(USER_ID, 'user@test.local')
})

beforeEach(() => {
  for (const p of PROVIDERS) {
    db.prepare(`DELETE FROM ${p.usage}`).run()
    db.prepare(`DELETE FROM ${p.balance}`).run()
  }
  db.prepare('DELETE FROM provider_charge_ticket').run()
  db.prepare('DELETE FROM nexabot_charge_ticket').run()
  db.prepare('DELETE FROM payment_verify_log').run()
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function api(method: string, path: string, opts: { body?: unknown; token?: string } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : undefined }
}

function tableOf(name: ProviderName, kind: 'usage' | 'balance'): string {
  return PROVIDERS.find((p) => p.name === name)![kind]
}

function seedUsage(name: ProviderName, cost = 100): { id: number; batchId: string } {
  const batchId = `batch-${name}-${Date.now()}-${Math.random()}`
  const res = db
    .prepare(`INSERT INTO ${tableOf(name, 'usage')} (user_id, model, cost, batch_id, status) VALUES (?, ?, ?, ?, 'used')`)
    .run(USER_ID, 'model-uji', cost, batchId)
  return { id: Number(res.lastInsertRowid), batchId }
}

/** Body refund per provider: seavi/posbot hanya mengenal batch_id/model. */
function refundBody(name: ProviderName, usage: { id: number; batchId: string }): Record<string, unknown> {
  return name === 'seavi' || name === 'posbot' ? { batch_id: usage.batchId } : { usage_id: usage.id }
}

function setBalance(name: ProviderName, amount: number): void {
  db.prepare(
    `INSERT INTO ${tableOf(name, 'balance')} (user_id, balance) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance`,
  ).run(USER_ID, amount)
}

function getBalance(name: ProviderName): number {
  const row = db.prepare(`SELECT balance FROM ${tableOf(name, 'balance')} WHERE user_id = ?`).get(USER_ID) as { balance: number } | undefined
  return row?.balance ?? 0
}

function getUsageStatus(name: ProviderName, id: number): string {
  return (db.prepare(`SELECT status FROM ${tableOf(name, 'usage')} WHERE id = ?`).get(id) as { status: string }).status
}

/** Tiket provider: job sudah diterima upstream (last_job_id terisi). */
function seedProviderTicket(name: ProviderName, usageId: number, lastJobId: string | null, updatedAt = Date.now()): void {
  db.prepare(
    `INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
     VALUES (?, ?, ?, 1, 1, ?, ?, ?)`,
  ).run(name, usageId, USER_ID, lastJobId, Date.now(), updatedAt)
}

/** Tiket NexaBot: state 'consumed' = job diterima upstream. */
function seedNexabotTicket(usageId: number, state: 'reserved' | 'consumed', jobId: string | null, updatedAt = Date.now()): void {
  db.prepare(
    `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, job_id, created_at, updated_at)
     VALUES (?, ?, 'generate', ?, ?, ?, ?)`,
  ).run(usageId, USER_ID, state, jobId, Date.now(), updatedAt)
}

function countLog(refTable: string, refId: number, action: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM payment_verify_log WHERE ref_table = ? AND ref_id = ? AND action = ?').get(refTable, refId, action) as { n: number }).n
}

// ─── Gate (unit) ─────────────────────────────────────────────────────────────

test('gate: provider menolak bila last_job_id terisi, mengizinkan bila hanya klaim', () => {
  for (const name of ['muse', 'seavi', 'posbot', 'runninghub', 'kie', 'dirghi', 'createpulse'] as ProviderName[]) {
    const denganJob = seedUsage(name).id
    seedProviderTicket(name, denganJob, 'job-upstream-1')
    assert.equal(canClientRefund(name, denganJob).ok, false, `${name}: job sudah dibuat harus ditolak`)

    const klaimSaja = seedUsage(name).id
    seedProviderTicket(name, klaimSaja, null)
    assert.equal(canClientRefund(name, klaimSaja).ok, false, `${name}: klaim segar (submit berjalan) harus ditolak`)
    const klaimBasi = seedUsage(name).id
    seedProviderTicket(name, klaimBasi, null, Date.now() - 11 * 60 * 1000)
    assert.equal(canClientRefund(name, klaimBasi).ok, true, `${name}: klaim basi tanpa job harus diizinkan`)

    const tanpaTiket = seedUsage(name).id
    assert.equal(canClientRefund(name, tanpaTiket).ok, true, `${name}: tanpa tiket harus diizinkan`)
  }
})

test('gate: nexabot menolak consumed + reserved segar, mengizinkan reserved basi / tanpa tiket', () => {
  const consumed = seedUsage('nexabot').id
  seedNexabotTicket(consumed, 'consumed', 'job-nb-1')
  assert.equal(canClientRefund('nexabot', consumed).ok, false, 'consumed harus ditolak')

  const reservedSegar = seedUsage('nexabot').id
  seedNexabotTicket(reservedSegar, 'reserved', null, Date.now())
  assert.equal(canClientRefund('nexabot', reservedSegar).ok, false, 'reserved segar (submit mungkin jalan) harus ditolak')

  const reservedBasi = seedUsage('nexabot').id
  seedNexabotTicket(reservedBasi, 'reserved', null, Date.now() - 3 * 60 * 1000)
  assert.equal(canClientRefund('nexabot', reservedBasi).ok, true, 'reserved basi (>2 menit, submit ditinggalkan) harus diizinkan')

  const tanpaTiket = seedUsage('nexabot').id
  assert.equal(canClientRefund('nexabot', tanpaTiket).ok, true, 'tanpa tiket harus diizinkan')
})

// ─── HTTP: exploit tertutup untuk kedelapan wallet ───────────────────────────

for (const p of PROVIDERS) {
  test(`HTTP ${p.name}: refund generate sukses (job sudah dibuat) → 409, saldo utuh`, async () => {
    const usage = seedUsage(p.name)
    setBalance(p.name, 1000)
    if (p.name === 'nexabot') seedNexabotTicket(usage.id, 'consumed', 'job-nb-1')
    else seedProviderTicket(p.name, usage.id, 'job-upstream-1')

    const { status, body } = await api('POST', `${p.mount}/refund`, { token: userToken, body: refundBody(p.name, usage) })
    assert.equal(status, 409, `${p.name}: harus 409, dapat ${status} ${JSON.stringify(body)}`)
    assert.equal(getBalance(p.name), 1000, `${p.name}: saldo tidak boleh berubah`)
    assert.equal(getUsageStatus(p.name, usage.id), 'used', `${p.name}: usage harus tetap 'used'`)
    assert.equal(countLog(tableOf(p.name, 'usage'), usage.id, 'client_refund_denied'), 1, `${p.name}: penolakan harus tercatat di payment_verify_log`)
  })
}

// ─── HTTP: alur legit tetap jalan ────────────────────────────────────────────

test('HTTP seavi: refund tanpa job (gagal sebelum submit) → 200 + saldo kembali', async () => {
  const usage = seedUsage('seavi', 150)
  setBalance('seavi', 1000)
  const { status, body } = await api('POST', '/api/seavi/refund', { token: userToken, body: refundBody('seavi', usage) })
  assert.equal(status, 200, `harus 200, dapat ${status} ${JSON.stringify(body)}`)
  assert.equal(getBalance('seavi'), 1150)
  assert.equal(getUsageStatus('seavi', usage.id), 'refunded')
  assert.equal(countLog('seavi_usage', usage.id, 'client_refund'), 1, 'refund legit harus tercatat di payment_verify_log')
})

test('HTTP seavi: klaim tiket basi tanpa job (upstream menolak jelas) → refund tetap 200', async () => {
  const usage = seedUsage('seavi', 150)
  setBalance('seavi', 1000)
  seedProviderTicket('seavi', usage.id, null, Date.now() - 11 * 60 * 1000)
  const { status } = await api('POST', '/api/seavi/refund', { token: userToken, body: refundBody('seavi', usage) })
  assert.equal(status, 200)
  assert.equal(getBalance('seavi'), 1150)
})

test('HTTP nexabot: reserved basi → 200; reserved segar → 409', async () => {
  const basi = seedUsage('nexabot', 100)
  seedNexabotTicket(basi.id, 'reserved', null, Date.now() - 3 * 60 * 1000)
  setBalance('nexabot', 1000)
  const r1 = await api('POST', '/api/nexabot/refund', { token: userToken, body: { usage_id: basi.id } })
  assert.equal(r1.status, 200, `reserved basi harus 200, dapat ${r1.status}`)
  assert.equal(getBalance('nexabot'), 1100)

  const segar = seedUsage('nexabot', 100)
  seedNexabotTicket(segar.id, 'reserved', null, Date.now())
  const r2 = await api('POST', '/api/nexabot/refund', { token: userToken, body: { usage_id: segar.id } })
  assert.equal(r2.status, 409, `reserved segar harus 409, dapat ${r2.status}`)
  assert.equal(getBalance('nexabot'), 1100, 'saldo tidak boleh berubah setelah 409')
})

test('HTTP muse: lookup model-fallback dengan job → 409 (gate berlaku untuk usage yang ter-resolve)', async () => {
  const usage = seedUsage('muse', 100)
  setBalance('muse', 1000)
  seedProviderTicket('muse', usage.id, 'job-muse-1')
  const { status } = await api('POST', '/api/muse/refund', { token: userToken, body: { model: 'model-uji' } })
  assert.equal(status, 409, `model fallback dengan job harus 409, dapat ${status}`)
  assert.equal(getBalance('muse'), 1000)
})

test('HTTP seavi: refund ganda → hanya satu yang mengkredit', async () => {
  const usage = seedUsage('seavi', 150)
  setBalance('seavi', 1000)
  const r1 = await api('POST', '/api/seavi/refund', { token: userToken, body: refundBody('seavi', usage) })
  const r2 = await api('POST', '/api/seavi/refund', { token: userToken, body: refundBody('seavi', usage) })
  assert.equal(r1.status, 200)
  // Refund kedua idempoten (200 already_refunded + saldo terkini) sejak
  // relay me-refund job gagal final dari sisi server — UI harus bisa
  // menampilkan token yang sudah kembali. Yang dikunci: tidak dobel kredit.
  assert.equal(r2.status, 200, `refund kedua harus 200 idempoten, dapat ${r2.status}`)
  assert.equal(r2.body.already_refunded, true)
  assert.equal(getBalance('seavi'), 1150, 'saldo hanya boleh dikredit sekali')
})

test('HTTP seavi: refund usage milik orang lain → 404', async () => {
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (2, 'lain@test.local', 'x', 'User Lain', 'user', 1)").run()
  db.prepare("INSERT INTO seavi_usage (user_id, model, cost, batch_id, status) VALUES (2, 'model-uji', 100, 'batch-lain', 'used')").run()
  const { status } = await api('POST', '/api/seavi/refund', { token: userToken, body: { batch_id: 'batch-lain' } })
  assert.equal(status, 404)
})
