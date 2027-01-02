// ─── Sweeper tiket charge Seavi/RunningHub yang macet (P1-1 audit animasi) ──
// Saldo yang hangus karena tab ditutup di tengah generate harus kembali — tapi
// HANYA bila upstream memastikan job FAILED / tidak ditemukan. COMPLETED,
// masih jalan, dan status tak dikenal tidak boleh direfund.
//
// Tes memakai DB sementara + stub pemeriksa status upstream (tanpa network).

import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-stuckcharge-${process.pid}-${Date.now()}.db`)
const PREFIX_DB_TES = 'arkxmotion-stuckcharge-'
function bersihkanSisaDbTes() {
  let nama: string[]
  try { nama = fs.readdirSync(os.tmpdir()) } catch { return }
  const batas = Date.now() - 60 * 60 * 1000
  for (const n of nama) {
    if (!n.startsWith(PREFIX_DB_TES)) continue
    const p = path.join(os.tmpdir(), n)
    try {
      if (fs.statSync(p).mtimeMs > batas) continue
      fs.rmSync(p, { force: true })
    } catch { /* terkunci atau sudah hilang — abaikan */ }
  }
}
bersihkanSisaDbTes()
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })

process.env.ARKXMOTION_DB_PATH = DB_PATH

const { createRequire } = await import('node:module')
const requireRepo = createRequire(path.join(__dirname, '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

const { sweepStuckCharges, findStuckChargeCandidates } = await import('../server/lib/stuckChargeSweeper.js')

type StatusUpstream = 'completed' | 'failed' | 'running' | 'unknown' | 'not-found'

/**
 * Stub pemeriksa upstream: balas status hanya untuk jobId yang disebut di
 * test ini, 'unknown' untuk yang lain — tiket dari test sebelumnya tetap
 * jadi kandidat sweep, tapi tidak boleh ikut ter-refund.
 */
function stub(statusPerJob: Record<string, StatusUpstream>) {
  return {
    checkRunningHubTask: async (id: string): Promise<StatusUpstream> => statusPerJob[id] ?? 'unknown',
    checkSeaviJob: async (id: string): Promise<StatusUpstream> => statusPerJob[id] ?? 'unknown',
  }
}

function jalankanSql(sql: string, ...args: unknown[]) {
  const db = new Database(DB_PATH)
  const info = db.prepare(sql).run(...args)
  db.close()
  return info
}

function bacaSql<T = any>(sql: string, ...args: unknown[]): T[] {
  const db = new Database(DB_PATH)
  const rows = db.prepare(sql).all(...args) as T[]
  db.close()
  return rows
}

const TABEL = {
  seavi: { usage: 'seavi_usage', balance: 'seavi_balance', cost: 2 },
  runninghub: { usage: 'runninghub_usage', balance: 'runninghub_balance', cost: 1500 },
} as const

const JAM = 60 * 60 * 1000
let urutan = 0

function seedUsage(provider: keyof typeof TABEL, userId: number, cost?: number) {
  const spec = TABEL[provider]
  const info = jalankanSql(
    `INSERT INTO ${spec.usage} (user_id, model, cost, units, batch_id, status) VALUES (?, 'uji', ?, 1, ?, 'used')`,
    userId,
    cost ?? spec.cost,
    `b-stuck-${userId}-${Date.now()}-${urutan++}`,
  )
  return Number(info.lastInsertRowid)
}

function seedBalance(provider: keyof typeof TABEL, userId: number, balance: number) {
  jalankanSql(`INSERT INTO ${TABEL[provider].balance} (user_id, balance) VALUES (?, ?)`, userId, balance)
}

function seedTicket(
  provider: keyof typeof TABEL,
  usageId: number,
  userId: number,
  jobId: string,
  umurMs: number,
  maxJobs = 1,
) {
  const now = Date.now()
  jalankanSql(
    `INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
    provider, usageId, userId, maxJobs, jobId, now - umurMs, now - umurMs,
  )
}

function saldo(provider: keyof typeof TABEL, userId: number) {
  return bacaSql<{ balance: number }>(
    `SELECT balance FROM ${TABEL[provider].balance} WHERE user_id = ?`,
    userId,
  )[0]?.balance
}

function statusUsage(provider: keyof typeof TABEL, usageId: number) {
  return bacaSql<{ status: string }>(
    `SELECT status FROM ${TABEL[provider].usage} WHERE id = ?`,
    usageId,
  )[0]?.status
}

before(() => {
  for (const id of [5201, 5202, 5203, 5204, 5205, 5206, 5207]) {
    jalankanSql(
      `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', 'user', 1)`,
      id,
      `member-stuck-${id}@test.local`,
    )
  }
  seedBalance('runninghub', 5201, 100000)
  seedBalance('seavi', 5202, 10)
  seedBalance('runninghub', 5203, 100000)
  seedBalance('seavi', 5204, 10)
  seedBalance('runninghub', 5205, 100000)
  seedBalance('runninghub', 5206, 100000)
  seedBalance('seavi', 5207, 10)
})

after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

test('RunningHub FAILED (>24 jam) → saldo dikembalikan', async () => {
  const usageId = seedUsage('runninghub', 5201)
  seedTicket('runninghub', usageId, 5201, 'rh-gagal-1', 25 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'rh-gagal-1': 'failed' }))
  assert.equal(hasil.refunded, 1)
  assert.equal(saldo('runninghub', 5201), 101500)
  assert.equal(statusUsage('runninghub', usageId), 'refunded')
})

test('Seavi tidak ditemukan (404) → token dikembalikan', async () => {
  const usageId = seedUsage('seavi', 5202)
  seedTicket('seavi', usageId, 5202, 'sv-hilang-1', 30 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'sv-hilang-1': 'not-found' }))
  assert.equal(hasil.refunded, 1)
  assert.equal(saldo('seavi', 5202), 12)
  assert.equal(statusUsage('seavi', usageId), 'refunded')
})

test('COMPLETED → TIDAK direfund (hasil didapat user)', async () => {
  const usageId = seedUsage('runninghub', 5203)
  seedTicket('runninghub', usageId, 5203, 'rh-selesai-1', 25 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'rh-selesai-1': 'completed' }))
  assert.equal(hasil.refunded, 0)
  assert.equal(saldo('runninghub', 5203), 100000)
  assert.equal(statusUsage('runninghub', usageId), 'used')
})

test('masih RUNNING → TIDAK direfund, dicoba lagi sweep berikutnya', async () => {
  const usageId = seedUsage('seavi', 5204)
  seedTicket('seavi', usageId, 5204, 'sv-jalan-1', 25 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'sv-jalan-1': 'running' }))
  assert.equal(hasil.refunded, 0)
  assert.equal(saldo('seavi', 5204), 10)
  assert.equal(statusUsage('seavi', usageId), 'used')
})

test('multi-job FAILED → dilewati (last_job_id hanya job terakhir)', async () => {
  const usageId = seedUsage('runninghub', 5205)
  seedTicket('runninghub', usageId, 5205, 'rh-multi-1', 25 * JAM, 3)
  const hasil = await sweepStuckCharges(stub({ 'rh-multi-1': 'failed' }))
  assert.equal(hasil.refunded, 0)
  assert.equal(saldo('runninghub', 5205), 100000)
  assert.equal(statusUsage('runninghub', usageId), 'used')
  assert.ok(hasil.skipped.some((s) => s.usageId === usageId && s.reason === 'multi-job'))
})

test('tiket muda (<40 menit) → bukan kandidat, TIDAK disentuh walau FAILED', async () => {
  const usageId = seedUsage('runninghub', 5206)
  seedTicket('runninghub', usageId, 5206, 'rh-muda-1', 30 * 60 * 1000)
  assert.equal(findStuckChargeCandidates().some((c) => c.usageId === usageId), false)
  const hasil = await sweepStuckCharges(stub({ 'rh-muda-1': 'failed' }))
  assert.equal(hasil.refunded, 0)
  assert.equal(saldo('runninghub', 5206), 100000)
  assert.equal(statusUsage('runninghub', usageId), 'used')
})

test('status tidak dikenal → TIDAK direfund', async () => {
  const usageId = seedUsage('seavi', 5207)
  seedTicket('seavi', usageId, 5207, 'sv-aneh-1', 25 * JAM)
  const hasil = await sweepStuckCharges(stub({ 'sv-aneh-1': 'unknown' }))
  assert.equal(hasil.refunded, 0)
  assert.equal(saldo('seavi', 5207), 10)
  assert.equal(statusUsage('seavi', usageId), 'used')
})
