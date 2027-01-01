// ─── Drama Cina: rekonsiliasi scene berbayar + orphan/race finalisasi ───────
// (1) Scene sukses tetapi gagal diunduh/disimpan (usage 'used', job tercatat,
//     tanpa video) dulu terkunci 409 selamanya di retry. Sekarang Retry =
//     rekonsiliasi job yang sama: usage/job/video_url dipertahankan, tanpa
//     potong saldo/submit baru. Usage terpotong TANPA job tetap terkunci
//     admin (job mungkin terbentuk tanpa id saat crash di tengah submit).
// (2) Scene generating yatim sesudah stop+restart disembuhkan finalisasi
//     stop + sweep tick; retry yang masuk di tengah finalisasi batch
//     membatalkan finalisasi, bukan tertinggal queued di batch final.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-dracin-rekonsiliasi.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-dracin-rekonsiliasi'
process.env.JWT_SECRET = JWT_SECRET
process.env.GEMINI_API_KEY = ''

const db = (await import('../server/db.js')).default as any
const dracinRoutes = (await import('../server/routes/dracin.js')).default
const {
  ambilAlihSceneGenerating,
  antrekanUlangSceneBatch,
  batchPerluDiproses,
  cobaFinalisasiBatch,
  finalisasiStopBatch,
  rencanaRetryScene,
} = await import('../server/lib/animasiWorker.js')

const PRO_ID = 31
const token = jwt.sign({ id: PRO_ID, email: 'pro@test.local', role: 'user' }, JWT_SECRET)

const app = express()
app.use(express.json({ limit: '50mb' }))
app.use('/api/dracin', dracinRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, 'pro@test.local', 'x', 'Pro', 'user', 1, 'pro')",
  ).run(PRO_ID)
})

beforeEach(() => {
  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
  db.prepare('DELETE FROM nexabot_usage').run()
  db.prepare('DELETE FROM nexabot_balance').run()
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 100000)').run(PRO_ID)
})

after(() => server.close())

const INPUT_DRACIN = JSON.stringify({
  mode: 'dracin',
  model: 'omni_flash',
  duration: 15,
  aspectRatio: '9:16',
  scenes: Array.from({ length: 6 }, (_, i) => ({
    scene: i + 1, role: 'Scene', voiceover: '', video_prompt: `Prompt ${i + 1}`,
  })),
  mediaByScene: Array.from({ length: 6 }, () => [{ tokohId: 'c1', url: 'https://127.0.0.1/sheet.png' }]),
})

function buatUsage(status: 'used' | 'refunded', cost = 150): number {
  const info = db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status) VALUES (?, 'i2v', ?, 'dracin', ?)",
  ).run(PRO_ID, cost, status)
  return Number(info.lastInsertRowid)
}

interface SpekScene {
  status?: string
  usage_id?: number | null
  upstream_job_id?: string
  upstream_account_id?: string
  video_url?: string
  final_url?: string
  error?: string
}

function buatBatch(statusBatch: string, scenes: SpekScene[]): number {
  const info = db.prepare('INSERT INTO animasi_batch (user_id, input_json, status) VALUES (?, ?, ?)')
    .run(PRO_ID, INPUT_DRACIN, statusBatch)
  const batchId = Number(info.lastInsertRowid)
  const ins = db.prepare(
    `INSERT INTO animasi_batch_scene
       (batch_id, idx, status, usage_id, upstream_job_id, upstream_account_id, video_url, final_url, error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  scenes.forEach((s, i) => ins.run(
    batchId, i, s.status ?? 'done', s.usage_id ?? null, s.upstream_job_id ?? '',
    s.upstream_account_id ?? '', s.video_url ?? '', s.final_url ?? 'https://cdn.example/final.mp4',
    s.error ?? '',
  ))
  return batchId
}

const bacaBatch = (id: number) => db.prepare('SELECT * FROM animasi_batch WHERE id = ?').get(id) as any
const bacaScene = (batchId: number, idx: number) =>
  db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND idx = ?').get(batchId, idx) as any
const saldo = () =>
  (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(PRO_ID) as any).balance
const jumlahUsage = () =>
  (db.prepare('SELECT COUNT(*) AS n FROM nexabot_usage').get() as any).n

test('rencanaRetryScene: berbayar berjob = rekonsiliasi, refund = submit baru, terpotong tanpa job = terkunci', () => {
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: 'job-1' }, 'used'), 'rekonsiliasi')
  assert.equal(rencanaRetryScene({ usage_id: null, upstream_job_id: 'job-1' }, undefined), 'rekonsiliasi', 'admin tanpa usage')
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: 'job-1' }, 'refunded'), 'submit-baru')
  assert.equal(rencanaRetryScene({ usage_id: null, upstream_job_id: '' }, undefined), 'submit-baru')
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: '' }, 'used'), 'terkunci')
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: 'job-1' }, undefined), 'terkunci', 'baris usage hilang')
})

test('route retry: scene sukses gagal unduh (berbayar, tanpa video) tidak lagi 409 — rekonsiliasi job sama', async () => {
  const usageId = buatUsage('used')
  const batchId = buatBatch('failed', [
    { status: 'done' },
    {
      status: 'error', usage_id: usageId, upstream_job_id: 'job-sukses-1',
      upstream_account_id: 'akun-1', video_url: 'https://cdn.example/hasil.mp4',
      final_url: '', error: 'Hasil sudah jadi tetapi gagal diunduh.',
    },
    { status: 'done' }, { status: 'done' }, { status: 'done' }, { status: 'done' },
  ])
  const res = await fetch(`${base}/api/dracin/batches/${batchId}/retry-scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ idx: 1 }),
  })
  const json = (await res.json()) as any
  assert.equal(res.status, 200, JSON.stringify(json))
  assert.equal(json.retry_mode, 'rekonsiliasi')
  const scene = bacaScene(batchId, 1)
  // Jejak bayar+job utuh: worker poll/unduh job yang sama, tanpa charge dobel.
  assert.equal(scene.usage_id, usageId)
  assert.equal(scene.upstream_job_id, 'job-sukses-1')
  assert.equal(scene.upstream_account_id, 'akun-1')
  assert.equal(scene.video_url, 'https://cdn.example/hasil.mp4')
  assert.equal(scene.final_url, '')
  assert.ok(['queued', 'generating'].includes(scene.status), scene.status)
  assert.equal(saldo(), 100000, 'retry rekonsiliasi tidak memotong saldo')
  assert.equal(jumlahUsage(), 1, 'tidak ada usage/charge baru')
  assert.equal(
    (db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(usageId) as any).status,
    'used',
    'usage tidak direfund diam-diam',
  )
  // Hentikan poll worker latar (job palsu) supaya tidak menggantung test,
  // dan tunggu tick kick (50ms) terpicu saat DB kosong — kalau tidak, tick
  // itu memungut fixture batch test berikutnya dan memprosesnya betulan.
  db.prepare('DELETE FROM animasi_batch_scene WHERE batch_id = ?').run(batchId)
  db.prepare('DELETE FROM animasi_batch WHERE id = ?').run(batchId)
  await new Promise((resolve) => setTimeout(resolve, 200))
})

test('retry submit-baru: usage sudah direfund membersihkan jejak job lama', () => {
  const usageId = buatUsage('refunded')
  const batchId = buatBatch('failed', [
    { status: 'error', usage_id: usageId, upstream_job_id: 'job-gagal', video_url: 'https://cdn.example/x.mp4', final_url: '' },
  ])
  const hasil = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.deepEqual(hasil, { ok: true, rencana: 'submit-baru' })
  const scene = bacaScene(batchId, 0)
  assert.equal(scene.status, 'queued')
  assert.equal(scene.usage_id, null)
  assert.equal(scene.upstream_job_id, '')
  assert.equal(scene.video_url, '')
  assert.equal(bacaBatch(batchId).status, 'queued')
})

test('retry terkunci: usage terpotong tanpa job tercatat tetap 409 dan tidak mengubah apa pun', () => {
  const usageId = buatUsage('used')
  const batchId = buatBatch('failed', [
    { status: 'error', usage_id: usageId, upstream_job_id: '', final_url: '' },
  ])
  const hasil = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.equal(hasil.ok, false)
  if (hasil.ok === false) {
    assert.equal(hasil.status, 409)
    assert.match(hasil.error, /hubungi admin/)
  }
  assert.equal(bacaScene(batchId, 0).status, 'error')
  assert.equal(bacaScene(batchId, 0).usage_id, usageId)
  assert.equal(bacaBatch(batchId).status, 'failed')
})

test('retry ganda/in-flight: pemenang pertama antre, berikutnya 409 tanpa membersihkan usage/job', () => {
  const usageId = buatUsage('used')
  const batchId = buatBatch('failed', [
    { status: 'error', usage_id: usageId, upstream_job_id: 'job-1', final_url: '' },
    { status: 'done' },
  ])
  assert.equal(antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true }).ok, true)
  const kedua = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.equal(kedua.ok, false)
  // Worker mengklaim scene (queued → generating, sudah submit/poll):
  // retry yang datang terlambat tidak boleh membersihkan jejaknya.
  db.prepare("UPDATE animasi_batch_scene SET status = 'generating' WHERE batch_id = ? AND idx = 0").run(batchId)
  const terlambat = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.equal(terlambat.ok, false)
  const scene = bacaScene(batchId, 0)
  assert.equal(scene.usage_id, usageId)
  assert.equal(scene.upstream_job_id, 'job-1')
})

test('finalisasi stop menyembuhkan generating yatim (stop+restart) jadi error yang bisa di-retry', () => {
  const usageBerjob = buatUsage('used')
  const usageTanpaJob = buatUsage('used')
  const batchId = buatBatch('stopping', [
    { status: 'generating', usage_id: usageBerjob, upstream_job_id: 'job-yatim', upstream_account_id: 'akun-1', video_url: 'https://cdn.example/hasil.mp4', final_url: '' },
    { status: 'queued', final_url: '' },
    { status: 'done' },
    { status: 'generating', final_url: '' },
    { status: 'generating', usage_id: usageTanpaJob, final_url: '' },
  ])
  // Yatim sesudah restart = lease basi (heartbeat berhenti >120 dtk).
  db.prepare("UPDATE animasi_batch_scene SET updated_at = datetime('now', '-300 seconds') WHERE batch_id = ?").run(batchId)
  finalisasiStopBatch(batchId)
  const rows = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(batchId) as any[]
  assert.deepEqual(rows.map((r) => r.status), ['error', 'stopped', 'done', 'error', 'error'])
  assert.equal(bacaBatch(batchId).status, 'stopped')
  assert.match(rows[0].error, /Retry untuk memeriksa\/mengambil job yang sama tanpa potong saldo baru/)
  assert.equal(rows[0].usage_id, usageBerjob, 'jejak bayar yatim dipertahankan')
  assert.equal(rows[0].upstream_job_id, 'job-yatim')
  assert.match(rows[3].error, /Silakan Retry/)
  // P0-1: terpotong tanpa job = ambigu bertenggat (tahan saldo, penyapu
  // refund sesudah 30 menit), bukan lagi terkunci hubungi-admin.
  assert.match(rows[4].error, /^\[submit-ambigu:\d+\]/)
  assert.match(rows[4].error, /tenggat rekonsiliasi 30 menit/)
  // Scene yatim berjob sekarang benar-benar bisa di-retry (rekonsiliasi),
  // bukan ditolak "sedang dibuat" selamanya.
  const retry = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.deepEqual(retry, { ok: true, rencana: 'rekonsiliasi' })
  assert.equal(bacaScene(batchId, 0).upstream_job_id, 'job-yatim')
  assert.equal(bacaBatch(batchId).status, 'queued')
})

test('sweep tick: batch final berantrean yatim dipilih, batch final bersih tidak', () => {
  const stoppedYatim = buatBatch('stopped', [{ status: 'generating', upstream_job_id: 'job-1', final_url: '' }])
  const failedYatim = buatBatch('failed', [{ status: 'queued', final_url: '' }])
  const doneYatim = buatBatch('done', [{ status: 'generating', upstream_job_id: 'job-2', final_url: '' }])
  const failedBersih = buatBatch('failed', [{ status: 'error', final_url: '' }, { status: 'done' }])
  const doneBersih = buatBatch('done', [{ status: 'done' }])
  const stoppedBersih = buatBatch('stopped', [{ status: 'stopped', final_url: '' }])
  const queued = buatBatch('queued', [{ status: 'queued', final_url: '' }])

  const dipilih = batchPerluDiproses().map((b) => b.id)
  assert.ok(dipilih.includes(stoppedYatim), 'stopped+generating yatim disembuhkan')
  assert.ok(dipilih.includes(failedYatim), 'failed+queued yatim diproses lagi')
  assert.ok(dipilih.includes(doneYatim))
  assert.ok(dipilih.includes(queued))
  assert.ok(!dipilih.includes(failedBersih), 'failed bersih tidak di-loop')
  assert.ok(!dipilih.includes(doneBersih))
  assert.ok(!dipilih.includes(stoppedBersih))

  db.prepare("UPDATE animasi_batch_scene SET updated_at = datetime('now', '-300 seconds') WHERE batch_id = ?").run(stoppedYatim)
  finalisasiStopBatch(stoppedYatim)
  assert.ok(!batchPerluDiproses().map((b) => b.id).includes(stoppedYatim), 'sesudah sembuh tidak dipilih lagi')
})

test('race retry vs finalisasi: retry di tengah finalisasi membatalkan status final', () => {
  const usageId = buatUsage('refunded')
  const batchId = buatBatch('running', [
    { status: 'done' }, { status: 'done' },
    { status: 'error', usage_id: usageId, upstream_job_id: 'job-gagal', final_url: '' },
  ])
  // Retry masuk saat worker hendak menandai batch failed.
  assert.equal(antrekanUlangSceneBatch(batchId, 2, { bolehSaatBatchJalan: true }).ok, true)
  const hasil = cobaFinalisasiBatch(batchId, { status: 'failed', error: '2/3 scene berhasil' })
  assert.equal(hasil, 'antrean')
  assert.equal(bacaBatch(batchId).status, 'running', 'batch tidak ditimpa final')
  assert.equal(bacaScene(batchId, 2).status, 'queued', 'scene retry tidak yatim di batch final')

  // Sesudah scene retry selesai, finalisasi yang sama berhasil.
  db.prepare("UPDATE animasi_batch_scene SET status = 'done', final_url = 'https://cdn.example/f.mp4' WHERE batch_id = ? AND idx = 2").run(batchId)
  assert.equal(
    cobaFinalisasiBatch(batchId, { status: 'done', merged_url: 'https://cdn.example/merged.mp4', error: '' }),
    'final',
  )
  assert.equal(bacaBatch(batchId).status, 'done')
  assert.equal(bacaBatch(batchId).merged_url, 'https://cdn.example/merged.mp4')
})

test('finalisasi saat stopping batal (berhenti), retry saat stopping 409 lalu boleh sesudah stopped', () => {
  const usageId = buatUsage('used')
  const batchId = buatBatch('stopping', [
    { status: 'error', usage_id: usageId, upstream_job_id: 'job-1', final_url: '' },
    { status: 'done' },
  ])
  assert.equal(cobaFinalisasiBatch(batchId, { status: 'failed', error: 'x' }), 'berhenti')
  assert.equal(bacaBatch(batchId).status, 'stopping', 'finalisasi tidak menimpa stopping')

  const saatStopping = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.equal(saatStopping.ok, false)
  assert.equal(bacaScene(batchId, 0).status, 'error', 'retry kalah dari stop tidak mengubah scene')

  finalisasiStopBatch(batchId)
  assert.equal(bacaBatch(batchId).status, 'stopped')
  const sesudahStop = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.deepEqual(sesudahStop, { ok: true, rencana: 'rekonsiliasi' })
})

test('mode animasi (bolehSaatBatchJalan=false): batch jalan tetap 409, batch failed rekonsiliasi boleh', () => {
  const usageId = buatUsage('used')
  const jalan = buatBatch('running', [
    { status: 'error', usage_id: usageId, upstream_job_id: 'job-1', final_url: '' },
  ])
  assert.equal(antrekanUlangSceneBatch(jalan, 0, { bolehSaatBatchJalan: false }).ok, false)
  assert.equal(bacaScene(jalan, 0).status, 'error')

  db.prepare("UPDATE animasi_batch SET status = 'failed' WHERE id = ?").run(jalan)
  assert.deepEqual(
    antrekanUlangSceneBatch(jalan, 0, { bolehSaatBatchJalan: false }),
    { ok: true, rencana: 'rekonsiliasi' },
  )
  assert.equal(bacaScene(jalan, 0).upstream_job_id, 'job-1')
})


test('lease scene: generating lease segar tidak diambil alih, lease basi diambil alih', () => {
  const batchId = buatBatch('running', [{ status: 'generating', final_url: '' }])
  const segar = bacaScene(batchId, 0)
  assert.equal(ambilAlihSceneGenerating(segar), null, 'lease segar = milik run lain, jangan vonis/ambil')
  db.prepare("UPDATE animasi_batch_scene SET updated_at = datetime('now', '-300 seconds') WHERE batch_id = ?").run(batchId)
  const basi = bacaScene(batchId, 0)
  const token = ambilAlihSceneGenerating(basi)
  assert.ok(token, 'lease basi (pemilik mati) diambil alih untuk resume otomatis')
  assert.equal(bacaScene(batchId, 0).klaim_token, token)
  assert.equal(ambilAlihSceneGenerating(bacaScene(batchId, 0)), null, 'lease baru segar lagi')
})

test('finishing ulang scene done: klaim bersih lama ditandai, antre tanpa potong, file lama dipertahankan', async () => {
  const usageId = buatUsage('used')
  const batchId = buatBatch('done', Array.from({ length: 6 }, (_, i) => ({
    status: 'done', usage_id: i === 0 ? usageId : null,
    upstream_job_id: `job-lama-${i}`, upstream_account_id: 'akun-1',
    final_url: `https://cdn.example/lama-${i}.mp4`,
  })))
  db.prepare('UPDATE animasi_batch_scene SET watermark_bersih = 1 WHERE batch_id = ?').run(batchId)
  db.prepare("UPDATE animasi_batch SET merged_url = 'https://cdn.example/gabungan-lama.mp4' WHERE id = ?").run(batchId)
  const saldoAwal = saldo(); const usageAwal = jumlahUsage()

  // Klaim bersih pra-skor-template: ditandai perlu finishing ulang +
  // gabungan perlu verifikasi, download TIDAK disembunyikan.
  const detail = await (await fetch(`${base}/api/dracin/batches/${batchId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })).json() as any
  assert.equal(detail.batch.scenes[0].perlu_finishing_ulang, true)
  assert.equal(detail.batch.scenes[0].watermark_terverifikasi_skor, false)
  assert.equal(detail.batch.scenes[0].final_url, 'https://cdn.example/lama-0.mp4', 'download lama tidak disembunyikan')
  assert.equal(detail.batch.merged_perlu_verifikasi, true)
  assert.equal(detail.batch.merged_url, 'https://cdn.example/gabungan-lama.mp4')

  const res = await fetch(`${base}/api/dracin/batches/${batchId}/finishing-ulang`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ idx: 0 }),
  })
  assert.equal(res.status, 200)
  const scene = bacaScene(batchId, 0)
  assert.ok(['queued', 'generating'].includes(scene.status), 'terantre finishing ulang (worker bisa langsung mengklaim)')
  assert.equal(scene.finishing_ulang, 1)
  assert.equal(scene.final_url, 'https://cdn.example/lama-0.mp4', 'file lama dipertahankan sampai pengganti terverifikasi')
  assert.equal(scene.upstream_job_id, 'job-lama-0', 'job asli dipertahankan')
  assert.equal(scene.usage_id, usageId)
  assert.equal(saldo(), saldoAwal, 'tanpa potong saldo baru')
  assert.equal(jumlahUsage(), usageAwal, 'tanpa usage baru')

  // Klik ganda / scene tanpa job / scene bukan done ditolak jelas.
  const lagi = await fetch(`${base}/api/dracin/batches/${batchId}/finishing-ulang`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ idx: 0 }),
  })
  assert.equal(lagi.status, 409)
  db.prepare("UPDATE animasi_batch_scene SET upstream_job_id = '' WHERE batch_id = ? AND idx = 1").run(batchId)
  const tanpaJob = await fetch(`${base}/api/dracin/batches/${batchId}/finishing-ulang`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ idx: 1 }),
  })
  assert.equal(tanpaJob.status, 409)
  assert.match((await tanpaJob.json() as any).error, /Job asli/)
})
