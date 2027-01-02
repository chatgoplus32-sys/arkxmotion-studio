// ARKX Animasi + Drama Cina jalan bersamaan (live 28 Des 2026 05:37 WIB):
// dracin cuma memakai 2 lane tetapi Animasi disuruh menunggu giliran,
// padahal 4 lane kosong. Akarnya cek "batch aktif" per user tidak
// membedakan mode di tabel bersama animasi_batch. Kontrak baru: satu
// batch aktif per MODE per user; mode lain tetap boleh dibuat dan scene
// keduanya bersaing lane sehat yang kosong (latch lane jadi arbiter).
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-animasi-dracin-paralel.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-animasi-dracin-paralel-secret'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
const animasiRoutes = (await import('../server/routes/animasi.js')).default
const dracinRoutes = (await import('../server/routes/dracin.js')).default

const ADMIN_ID = 31
const token = jwt.sign({ id: ADMIN_ID, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)

const app = express()
app.use(express.json({ limit: '50mb' }))
app.use('/api/animasi', animasiRoutes)
app.use('/api/dracin', dracinRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, 'admin@test.local', 'x', 'Admin', 'admin', 1, 'pro')",
  ).run(ADMIN_ID)
})

after(() => server.close())

beforeEach(() => {
  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
})

function batchAktif(mode: 'dracin' | 'animasi') {
  const input = mode === 'dracin' ? { mode: 'dracin', scenes: [] } : { scenes: [] }
  const info = db.prepare(
    "INSERT INTO animasi_batch (user_id, input_json, status) VALUES (?, ?, 'running')",
  ).run(ADMIN_ID, JSON.stringify(input))
  return Number(info.lastInsertRowid)
}

async function post(pathname: string, body: unknown) {
  const res = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, data: await res.json().catch(() => null) as any }
}

const sceneAnimasi = { duration: 15, scenes: Array.from({ length: 3 }, (_, i) => ({ scene: i + 1, role: i === 0 ? 'Hook' : 'Scene', voiceover: 'Halo dunia ini narasi uji', video_prompt: 'Kucing lucu di taman' })) }
const episodeDracin = {
  duration: 15,
  scenes: Array.from({ length: 6 }, (_, i) => ({
    scene: i + 1, role: 'Scene', voiceover: 'Dialog', video_prompt: `Adegan istana ${i + 1}`,
  })),
}

test('dracin aktif tidak memblokir batch Animasi (lane kosong harus terisi)', async () => {
  batchAktif('dracin')
  const hasil = await post('/api/animasi/batches', sceneAnimasi)
  assert.equal(hasil.status, 201, JSON.stringify(hasil.data))
  assert.ok(hasil.data.batch.id)
})

test('animasi aktif tidak memblokir batch Drama Cina', async () => {
  batchAktif('animasi')
  const hasil = await post('/api/dracin/batches', episodeDracin)
  assert.equal(hasil.status, 201, JSON.stringify(hasil.data))
  assert.ok(hasil.data.batch.id)
})

test('mode yang sama tetap satu batch aktif per user (anti dobel belanja)', async () => {
  batchAktif('animasi')
  const animasiLagi = await post('/api/animasi/batches', sceneAnimasi)
  assert.equal(animasiLagi.status, 429)

  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
  batchAktif('dracin')
  const dracinLagi = await post('/api/dracin/batches', episodeDracin)
  assert.equal(dracinLagi.status, 429)
})

test('batch baru omni_lama ditolak 400; batch lama omni_lama tetap terbaca', async () => {
  const ditolak = await post('/api/animasi/batches', { ...sceneAnimasi, model: 'omni_lama' })
  assert.equal(ditolak.status, 400, JSON.stringify(ditolak.data))
  assert.match(String(ditolak.data.error), /Omni Flash 1\.2/)
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM animasi_batch').get().c, 0, 'batch ditolak tidak tersimpan')

  // Batch lama yang sudah tersimpan dengan omni_lama tetap bisa dibaca.
  const info = db.prepare(
    "INSERT INTO animasi_batch (user_id, input_json, status) VALUES (?, ?, 'done')",
  ).run(ADMIN_ID, JSON.stringify({ model: 'omni_lama', duration: 15, scenes: sceneAnimasi.scenes }))
  const lamaId = Number(info.lastInsertRowid)
  db.prepare('INSERT INTO animasi_batch_scene (batch_id, idx) VALUES (?, 0)').run(lamaId)
  const res = await fetch(`${base}/api/animasi/batches/${lamaId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const data: any = await res.json().catch(() => null)
  assert.equal(res.status, 200, JSON.stringify(data))
  assert.equal(data.batch.input.model, 'omni_lama', 'input batch lama tidak diubah saat dibaca')
})
