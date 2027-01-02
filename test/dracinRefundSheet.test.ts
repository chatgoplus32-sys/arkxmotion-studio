// ─── Jalur uang Drama Cina: refund sheet terbuang + helper route ─────────────
// Sheet sukses upstream (tiket consumed) yang dibuang UI karena tokoh
// berubah: refund generik menolak (P0-10), endpoint khusus
// /api/nexabot/refund-sheet-terbuang memverifikasi bukti job gambar
// COMPLETED dari server, idempoten, dan berkuota harian.
// Sekalian helper murni route dracin: clientBatchId, subtitle off,
// format storyboard ditolak.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-dracin-refund-sheet.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-dracin-refund-sheet'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
const walletRoutes = (await import('../server/routes/nexabotWallet.js')).default
const { normalisasiClientBatchIdDracin, subtitleDracinDariBody, formatStoryboardDitolakDracin } =
  await import('../server/routes/dracin.js')
const { nilaiRefundSheetTerbuang, MAKS_REFUND_SHEET_TERBUANG_24JAM } =
  await import('../server/lib/refundGuard.js')

const USER_ID = 7
const LAIN_ID = 8
const token = jwt.sign({ id: USER_ID, email: 'u7@test.local', role: 'user' }, JWT_SECRET)
const tokenLain = jwt.sign({ id: LAIN_ID, email: 'u8@test.local', role: 'user' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/nexabot', walletRoutes)
let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  for (const id of [USER_ID, LAIN_ID]) {
    db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'Uji', 'user', 1)")
      .run(id, `u${id}@test.local`)
  }
})
beforeEach(() => {
  db.prepare('DELETE FROM nexabot_global_job').run()
  db.prepare('DELETE FROM nexabot_charge_ticket').run()
  db.prepare('DELETE FROM nexabot_usage').run()
  db.prepare('DELETE FROM nexabot_balance').run()
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 1000)').run(USER_ID)
})
after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function refundSheet(usageId: number, tok = token) {
  const res = await fetch(`${base}/api/nexabot/refund-sheet-terbuang`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
    body: JSON.stringify({ usage_id: usageId }),
  })
  return { status: res.status, body: await res.json() as any }
}

function seedSheetSukses(opsi: { model?: string; jobStatus?: string; jobModel?: string; hasil?: string; userId?: number } = {}): number {
  const userId = opsi.userId ?? USER_ID
  const usage = db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status) VALUES (?, ?, 150, '', 'used')",
  ).run(userId, opsi.model ?? 'img')
  const usageId = Number(usage.lastInsertRowid)
  db.prepare(
    "INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, job_id, created_at, updated_at) VALUES (?, ?, 'orchestrator', 'consumed', 'job-up-1', ?, ?)",
  ).run(usageId, userId, Date.now(), Date.now())
  db.prepare(
    `INSERT INTO nexabot_global_job (user_id, model, queue_status, result_url, payload_json, charge_usage_id, idempotency_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(userId, opsi.jobModel ?? 'gpt_image_2', opsi.jobStatus ?? 'COMPLETED',
    opsi.hasil ?? 'https://cdn.test/sheet.png', JSON.stringify({ mode: 'img' }),
    usageId, `uji-${usageId}`, Date.now())
  return usageId
}
const saldo = () => (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(USER_ID) as any).balance

test('refund sheet terbuang: job gambar sukses -> saldo kembali sekali, ulangan idempoten', async () => {
  const usageId = seedSheetSukses()
  const pertama = await refundSheet(usageId)
  assert.equal(pertama.status, 200)
  assert.equal(pertama.body.refunded, 150)
  assert.equal(saldo(), 1150)
  const kedua = await refundSheet(usageId)
  assert.equal(kedua.status, 200)
  assert.equal(kedua.body.already_refunded, true)
  assert.equal(kedua.body.refunded, 0)
  assert.equal(saldo(), 1150, 'tidak ada kredit kedua')
})

test('refund sheet terbuang: tanpa bukti job selesai / bukan gambar / milik orang lain ditolak', async () => {
  assert.equal((await refundSheet(seedSheetSukses({ jobStatus: 'PROCESSING' }))).status, 409)
  assert.equal((await refundSheet(seedSheetSukses({ hasil: '' }))).status, 409)
  assert.equal((await refundSheet(seedSheetSukses({ model: 'i2v', jobModel: 'omni_flash' }))).status, 400)
  const milikLain = seedSheetSukses({ userId: LAIN_ID })
  assert.equal((await refundSheet(milikLain)).status, 404)
  assert.equal((await refundSheet(milikLain, tokenLain)).status, 200)
  assert.equal(saldo(), 1000, 'saldo pemanggil tidak berubah oleh penolakan')
})

test('refund sheet terbuang: kuota harian membatasi penyalahgunaan', async () => {
  for (let i = 0; i < MAKS_REFUND_SHEET_TERBUANG_24JAM; i++) {
    assert.equal((await refundSheet(seedSheetSukses())).status, 200)
  }
  const lebih = await refundSheet(seedSheetSukses())
  assert.equal(lebih.status, 429)
})

test('guard murni refund sheet: tiket belum consumed ditolak', () => {
  const nilai = nilaiRefundSheetTerbuang({
    usage: { userId: 1, model: 'img', status: 'used', ageMs: 1000 },
    tiket: { userId: 1, state: 'reserved' },
    job: { userId: 1, queueStatus: 'COMPLETED', model: 'gpt_image_2', payloadMode: 'img', adaHasil: true },
    walletUserId: 1, authUserId: 1, jendelaMs: 3600_000, jumlahRefund24Jam: 0,
  })
  assert.equal(nilai.ok, false)
})

test('helper route dracin: clientBatchId, subtitle off, storyboard ditolak', () => {
  assert.equal(normalisasiClientBatchIdDracin('  batch-123_ABC '), 'batch-123_ABC')
  assert.equal(normalisasiClientBatchIdDracin('pendek'), '')
  assert.equal(normalisasiClientBatchIdDracin('ada spasi di sini!!'), '')
  assert.equal(normalisasiClientBatchIdDracin(12345678), '')
  assert.equal(subtitleDracinDariBody(false), false)
  assert.equal(subtitleDracinDariBody(undefined), true)
  assert.equal(subtitleDracinDariBody('false'), true)
  assert.equal(formatStoryboardDitolakDracin('storyboard'), true)
  assert.equal(formatStoryboardDitolakDracin('scene'), false)
  assert.equal(formatStoryboardDitolakDracin(undefined), false)
})
