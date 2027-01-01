// ─── Regresi 1 Jan 2027: Motion Control V3 S19 gagal GENERATION_FAILED ─────
//
// Job member (kunci server) dibuat upstream lalu gagal final saat polling.
// Token TIDAK kembali saat itu juga: /refund klien ditolak gate P0-10 (job
// sudah dibuat — memang disengaja anti-cheat) dan relay Seavi tidak
// me-refund saat melihat status gagal, jadi member menunggu sweeper
// (tiket >2 jam + jadwal 6 jam) padahal UI bilang "direfund otomatis".
// Relay Kie sudah me-refund langsung; Seavi belum.
//
// Yang dikunci tes ini:
//  - poll status kunci server yang membalas failed/cancelled → token
//    kembali SEKETIKA, idempoten pada poll berikutnya;
//  - status completed/running TIDAK me-refund;
//  - tiket multi-job tidak direfund penuh (bisa mengembalikan job sukses);
//  - /api/seavi/refund sesudah refund server menjawab saldo terkini
//    (already_refunded), bukan 404, dan tidak mengkredit dua kali;
//  - validasi durasi video referensi per model (S19 maks 15, S10 maks 30)
//    sebelum upload/potong token.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'

import { getSeaviSpec, validateSeaviReferenceVideoDuration } from '../src/lib/seavi.js'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-seavi-refund-gagal-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'uji-seavi-refund-gagal'
process.env.JWT_SECRET = JWT_SECRET
process.env.SEAVI_MASTER_API_KEY = 'kunci-seavi-server-uji'

// Status upstream per job id; default running.
const statusUpstream: Record<string, string> = {
  'req-gagal-1': 'failed',
  'req-batal-1': 'cancelled',
  'req-sukses-1': 'completed',
  'req-multi-1': 'failed',
}
const upstream = http.createServer((req, res) => {
  req.on('data', () => {})
  req.on('end', () => {
    const m = /^\/v1\/generate\/([^/]+)\/status$/.exec(req.url || '')
    res.setHeader('Content-Type', 'application/json')
    if (m) {
      const status = statusUpstream[m[1]] || 'running'
      res.end(JSON.stringify({
        status,
        progress: status === 'completed' ? 100 : 25,
        ...(status === 'failed'
          ? { error: { code: 'GENERATION_FAILED', message: 'The generation process failed. Please try again.' } }
          : {}),
        ...(status === 'completed' ? { result: { url: 'https://x/hasil.mp4' } } : {}),
      }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ error: { code: 'NOT_FOUND' } }))
  })
})

const MEMBER = 9401
const tokenMember = () => jwt.sign({ id: MEMBER, role: 'user' }, JWT_SECRET)

let db: any
let server: any
let base = ''

function seedJob(jobId: string, batchId: string, maxJobs = 1): number {
  const info = db.prepare(
    `INSERT INTO seavi_usage (user_id, model, cost, units, batch_id, status)
     VALUES (?, 'motion_control_v3_server19_15dtk', 1, ?, ?, 'used')`,
  ).run(MEMBER, maxJobs, batchId)
  const usageId = Number(info.lastInsertRowid)
  const now = Date.now()
  db.prepare(
    `INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
     VALUES ('seavi', ?, ?, ?, 1, ?, ?, ?)`,
  ).run(usageId, MEMBER, maxJobs, jobId, now, now)
  db.prepare(
    `INSERT INTO provider_job_owner (provider, job_id, user_id, usage_id, created_at)
     VALUES ('seavi', ?, ?, ?, ?)`,
  ).run(jobId, MEMBER, usageId, now)
  return usageId
}

const saldo = () =>
  (db.prepare('SELECT balance FROM seavi_balance WHERE user_id = ?').get(MEMBER) as any).balance
const statusUsage = (usageId: number) =>
  (db.prepare('SELECT status FROM seavi_usage WHERE id = ?').get(usageId) as any).status

async function pollStatus(jobId: string) {
  const res = await fetch(`${base}/api/public/seavi?path=generate/${jobId}/status`, {
    headers: {
      Authorization: 'Bearer __arkxmotion_server_key__',
      'X-App-Token': tokenMember(),
    },
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

before(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  process.env.SEAVI_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`

  db = (await import('../server/db.js')).default as any
  db.prepare(`INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', 'user', 1)`)
    .run(MEMBER, 'member-seavi-refund@test.local')
  db.prepare('INSERT INTO seavi_balance (user_id, balance) VALUES (?, 7)').run(MEMBER)

  const seaviRelay = (await import('../server/routes/publicSeavi.js')).default
  const seaviWallet = (await import('../server/routes/seaviWallet.js')).default
  const app = express()
  app.use(express.json())
  app.use('/api/public/seavi', seaviRelay)
  app.use('/api/seavi', seaviWallet)
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(() => {
  server.close()
  upstream.close()
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* terkunci */ }
  }
})

test('poll failed → token kembali seketika, poll ulang tidak menggandakan', async () => {
  const usageId = seedJob('req-gagal-1', 'batch-gagal-1')
  assert.equal(saldo(), 7)

  const pertama = await pollStatus('req-gagal-1')
  assert.equal(pertama.status, 200)
  assert.equal(pertama.body.status, 'failed')
  assert.equal(statusUsage(usageId), 'refunded', 'usage harus langsung refunded, bukan menunggu sweeper')
  assert.equal(saldo(), 8, '1 token kembali saat status gagal terbaca relay')

  const kedua = await pollStatus('req-gagal-1')
  assert.equal(kedua.body.status, 'failed')
  assert.equal(saldo(), 8, 'poll ulang idempoten')
})

test('/refund klien sesudah refund server → saldo terkini, bukan 404/dobel', async () => {
  const res = await fetch(`${base}/api/seavi/refund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenMember()}` },
    body: JSON.stringify({ batch_id: 'batch-gagal-1' }),
  })
  assert.equal(res.status, 200)
  const body: any = await res.json()
  assert.equal(body.already_refunded, true)
  assert.equal(body.tokens, 8)
  assert.equal(saldo(), 8, 'tidak mengkredit dua kali')
})

test('poll cancelled → token kembali; completed/running tidak direfund', async () => {
  const batal = seedJob('req-batal-1', 'batch-batal-1')
  await pollStatus('req-batal-1')
  assert.equal(statusUsage(batal), 'refunded')
  assert.equal(saldo(), 9)

  const sukses = seedJob('req-sukses-1', 'batch-sukses-1')
  const hasilSukses = await pollStatus('req-sukses-1')
  assert.equal(hasilSukses.body.status, 'completed')
  assert.equal(statusUsage(sukses), 'used', 'job sukses tidak boleh direfund')
  assert.equal(saldo(), 9)

  const jalan = seedJob('req-jalan-1', 'batch-jalan-1')
  await pollStatus('req-jalan-1')
  assert.equal(statusUsage(jalan), 'used', 'job masih jalan tidak boleh direfund')
  assert.equal(saldo(), 9)
})

test('tiket multi-job gagal → tidak refund penuh otomatis', async () => {
  const multi = seedJob('req-multi-1', 'batch-multi-1', 3)
  await pollStatus('req-multi-1')
  assert.equal(statusUsage(multi), 'used', 'multi-job: refund penuh bisa mengembalikan job yang sukses')
  assert.equal(saldo(), 9)
})

test('validasi durasi referensi: S19 maks 15 dtk, S10 maks 30 dtk', () => {
  const s19 = getSeaviSpec('motion_control_v3_server19_15dtk')!
  const s10 = getSeaviSpec('motion_control_v3_server10_30dtk')!
  // Kasus nyata 1 Jan 2027: 14,58 dtk lolos di S19.
  validateSeaviReferenceVideoDuration(s19, 14.58)
  validateSeaviReferenceVideoDuration(s19, 15.4) // toleransi metadata
  assert.throws(() => validateSeaviReferenceVideoDuration(s19, 20), /melewati batas.*maks 15 detik/)
  assert.throws(() => validateSeaviReferenceVideoDuration(s19, 20), /Server 10 \(30 dtk\)/)
  validateSeaviReferenceVideoDuration(s10, 20)
  assert.throws(() => validateSeaviReferenceVideoDuration(s10, 45), /maks 30 detik/)
  // Durasi tak terbaca tidak ditolak di klien.
  validateSeaviReferenceVideoDuration(s19, 0)
  validateSeaviReferenceVideoDuration(s19, Number.NaN)
})
