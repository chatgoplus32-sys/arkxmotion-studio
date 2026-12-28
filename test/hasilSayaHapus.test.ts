// Regresi 28 Des 2026: Hapus Semua di Hasil Saya bilang berhasil tapi
// sesudah refresh 55 hasil tampil lagi. Akarnya hapus hanya menyentuh
// localStorage; item server (Drama Cina + antrean/Premium Beta) tidak
// punya jalur hapus dan ditarik ulang tiap halaman dimuat.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const baca = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-hasil-hapus-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.ts')).default
const { tandaiHasilDihapus, daftarHasilDihapus } = await import('../server/lib/hasilSayaHapus.ts')
await import('../server/lib/premiumBetaJobs.ts') // membuat tabel premium_beta_job

function bersih() {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB_PATH + suffix, { force: true }) } catch { /* file sementara */ }
  }
}

test('hapus semua multi-sumber persisten, milik orang lain utuh, idempoten', () => {
  const user = db.prepare("INSERT INTO users (email, password, name) VALUES ('a@x.id', 'x', 'A')").run()
  const lain = db.prepare("INSERT INTO users (email, password, name) VALUES ('b@x.id', 'x', 'B')").run()
  const uid = Number(user.lastInsertRowid)
  const uidLain = Number(lain.lastInsertRowid)

  const job = db.prepare(
    "INSERT INTO nexabot_global_job (user_id, model, queue_status, result_url, created_at, idempotency_key) VALUES (?, 'kling', 'COMPLETED', 'https://cdn/a.mp4', 1, 'k-a')",
  ).run(uid)
  const jobLain = db.prepare(
    "INSERT INTO nexabot_global_job (user_id, model, queue_status, result_url, created_at, idempotency_key) VALUES (?, 'kling', 'COMPLETED', 'https://cdn/b.mp4', 1, 'k-b')",
  ).run(uidLain)
  const beta = db.prepare(
    "INSERT INTO premium_beta_job (user_id, upstream_job_id, model, status, result_url, created_at) VALUES (?, 'up-1', 'seedance', 'COMPLETED', 'https://cdn/c.mp4', 1)",
  ).run(uid)
  const batch = db.prepare(
    "INSERT INTO animasi_batch (user_id, status, input_json, merged_url) VALUES (?, 'done', '{\"mode\":\"dracin\"}', 'https://cdn/gabung.mp4')",
  ).run(uid)
  const batchLain = db.prepare(
    "INSERT INTO animasi_batch (user_id, status, input_json) VALUES (?, 'done', '{\"mode\":\"dracin\"}')",
  ).run(uidLain)

  const refsSaya = [
    { sumber: 'nexabot-server' as const, refId: `nexabot-job-${job.lastInsertRowid}` },
    { sumber: 'nexabot-server' as const, refId: `nexabot-job-${900_000_000 + Number(beta.lastInsertRowid)}` },
    { sumber: 'dracin-server' as const, refId: `batch-${batch.lastInsertRowid}-scene-0` },
    { sumber: 'dracin-server' as const, refId: `batch-${batch.lastInsertRowid}-scene-1-finishing` },
    { sumber: 'dracin-server' as const, refId: `batch-${batch.lastInsertRowid}-merged` },
  ]
  const refsOrang = [
    { sumber: 'nexabot-server' as const, refId: `nexabot-job-${jobLain.lastInsertRowid}` },
    { sumber: 'dracin-server' as const, refId: `batch-${batchLain.lastInsertRowid}-scene-0` },
    { sumber: 'nexabot-server' as const, refId: 'nexabot-job-abc' },
  ]

  const hasil = tandaiHasilDihapus(uid, [...refsSaya, ...refsOrang])
  assert.equal(hasil.diterima.length, refsSaya.length)
  assert.equal(hasil.ditolak.length, refsOrang.length)

  // Refresh = ambil ulang daftar: semua ref saya tetap terhapus,
  // tidak ada ref orang lain yang ikut tertandai.
  const daftar = daftarHasilDihapus(uid)
  assert.equal(daftar.length, refsSaya.length)
  for (const r of refsSaya) assert.ok(daftar.includes(`${r.sumber}:${r.refId}`))
  assert.equal(daftarHasilDihapus(uidLain).length, 0)

  // Klik dua kali: diterima lagi, daftar tidak dobel.
  const lagi = tandaiHasilDihapus(uid, refsSaya)
  assert.equal(lagi.diterima.length, refsSaya.length)
  assert.equal(daftarHasilDihapus(uid).length, refsSaya.length)

  // Baris job/batch tidak dihapus: jejak billing/proyek tetap utuh.
  assert.ok(db.prepare('SELECT id FROM nexabot_global_job WHERE id = ?').get(job.lastInsertRowid))
  assert.ok(db.prepare('SELECT id FROM animasi_batch WHERE id = ?').get(batch.lastInsertRowid))
  bersih()
})

test('UI Hasil Saya menghapus server dulu dan menyaring yang terhapus', () => {
  const assets = baca('src/pages/Assets.tsx')
  assert.match(assets, /fetchHasilDihapus/)
  assert.match(assets, /hapusHasilServer\(refs\)/)
  assert.match(assets, /assetsTampil/)
  // Angka tombol adalah janji: tidak ada lagi pengecualian diam-diam
  // item perlu finishing dari Hapus Semua.
  assert.doesNotMatch(assets, /filtered\.filter\(\(a\) => !a\.perluFinishing\)/)
  // Kegagalan server tampil jujur, bukan toast sukses.
  assert.match(assets, /Gagal menghapus hasil/)
  const route = baca('server/routes/hasilSaya.ts')
  assert.match(route, /authenticateToken/)
  assert.match(baca('server/index.ts'), /\/api\/hasil/)
})
