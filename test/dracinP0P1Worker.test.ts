// ─── Dracin/Animasi worker P0+P1 ─────────────────────────────────────────────
// P0-1 submit ambigu: tahan saldo + penanda bertenggat, retry dilarang
// submit baru selama tenggat, sesudahnya refund + submit baru.
// P0-2 penyapu usage yatim idempoten + membuka kunci.
// P1 plafon job otomatis, semaphore finalisasi global, timeout
// verifikasi dialog = lolos tanpa bukti eksplisit.
import test, { before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-dracin-p0p1-worker.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-secret-dracin-p0p1'
process.env.GEMINI_API_KEY = ''

const db = (await import('../server/db.js')).default as any
const {
  antrekanUlangSceneBatch,
  bacaPenandaScene,
  bolehJobOtomatisBerikutnya,
  buatPenandaScene,
  buatSemaphore,
  catatUsageUpstreamWorker,
  MAKS_JOB_OTOMATIS_PER_SCENE,
  pesanAmbiguScene,
  rencanaRetryScene,
  sapuUsageYatimScene,
  statusPenandaScene,
  TENGGAT_REKONSILIASI_AMBIGU_MS,
} = await import('../server/lib/animasiWorker.js')
const { hasilLolosTanpaBuktiVerifikasiDracin, verifikasiAudioSceneDracin } =
  await import('../server/lib/dracinVerifikasi.js')

const USER_ID = 41
const SEKARANG = Date.now()

before(() => {
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, 'p0p1@test.local', 'x', 'P0P1', 'user', 1, 'pro')",
  ).run(USER_ID)
})

beforeEach(() => {
  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
  db.prepare('DELETE FROM nexabot_usage').run()
  db.prepare('DELETE FROM nexabot_balance').run()
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 100000)').run(USER_ID)
})

const INPUT = JSON.stringify({
  mode: 'dracin', model: 'omni_flash', duration: 15, aspectRatio: '9:16',
  scenes: [{ scene: 1, role: 'Scene', voiceover: '', video_prompt: 'Prompt 1' }],
  mediaByScene: [[{ tokohId: 'c1', url: 'https://127.0.0.1/sheet.png' }]],
})

function buatUsage(status: 'used' | 'refunded', umurMs = 0, batchId = 'dracin'): number {
  const dibuat = new Date(SEKARANG - umurMs).toISOString().replace('T', ' ').slice(0, 19)
  const info = db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status, created_at) VALUES (?, 'i2v', 150, ?, ?, ?)",
  ).run(USER_ID, batchId, status, dibuat)
  return Number(info.lastInsertRowid)
}

function buatScene(spek: {
  status?: string
  usage_id?: number | null
  upstream_job_id?: string
  error?: string
  umurSceneMs?: number
}): { batchId: number; sceneId: number } {
  const info = db.prepare("INSERT INTO animasi_batch (user_id, input_json, status) VALUES (?, ?, 'failed')")
    .run(USER_ID, INPUT)
  const batchId = Number(info.lastInsertRowid)
  const ins = db.prepare(
    `INSERT INTO animasi_batch_scene (batch_id, idx, status, usage_id, upstream_job_id, final_url, error)
     VALUES (?, 0, ?, ?, ?, '', ?)`,
  ).run(batchId, spek.status ?? 'error', spek.usage_id ?? null, spek.upstream_job_id ?? '', spek.error ?? '')
  const sceneId = Number(ins.lastInsertRowid)
  if (spek.umurSceneMs) {
    const diubah = new Date(SEKARANG - spek.umurSceneMs).toISOString().replace('T', ' ').slice(0, 19)
    db.prepare('UPDATE animasi_batch_scene SET updated_at = ? WHERE id = ?').run(diubah, sceneId)
  }
  return { batchId, sceneId }
}

const bacaScene = (id: number) => db.prepare('SELECT * FROM animasi_batch_scene WHERE id = ?').get(id) as any
const statusUsage = (id: number) =>
  (db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(id) as any)?.status
const saldo = () =>
  (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(USER_ID) as any).balance

test('penanda ambigu/intent: roundtrip + status menunggu/kedaluwarsa', () => {
  const error = pesanAmbiguScene(SEKARANG, 'timeout', true)
  assert.deepEqual(bacaPenandaScene(error), { jenis: 'submit-ambigu', padaMs: SEKARANG })
  assert.equal(statusPenandaScene(error, SEKARANG + 60_000), 'menunggu')
  assert.equal(statusPenandaScene(error, SEKARANG + TENGGAT_REKONSILIASI_AMBIGU_MS), 'kedaluwarsa')
  assert.equal(statusPenandaScene('error biasa', SEKARANG), 'tidak-ada')
  assert.equal(bacaPenandaScene('[submit-ambigu:bukan-angka] x'), null)
  assert.deepEqual(
    bacaPenandaScene(buatPenandaScene('intent-submit', SEKARANG, 'Mengirim…')),
    { jenis: 'intent-submit', padaMs: SEKARANG },
  )
})

test('rencanaRetryScene ambigu: dalam tenggat terkunci (member+admin), lewat tenggat submit-baru', () => {
  const segar = pesanAmbiguScene(SEKARANG, '5xx', true)
  const basi = pesanAmbiguScene(SEKARANG - TENGGAT_REKONSILIASI_AMBIGU_MS - 1, '5xx', true)
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: '', error: segar }, 'used', SEKARANG), 'terkunci')
  assert.equal(rencanaRetryScene({ usage_id: null, upstream_job_id: '', error: segar }, undefined, SEKARANG), 'terkunci', 'admin tanpa usage tetap terkunci (kredit pool)')
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: '', error: basi }, 'used', SEKARANG), 'submit-baru')
  assert.equal(rencanaRetryScene({ usage_id: null, upstream_job_id: '', error: basi }, undefined, SEKARANG), 'submit-baru')
  // Tanpa penanda perilaku lama utuh; berjob tetap rekonsiliasi.
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: '', error: '' }, 'used', SEKARANG), 'terkunci')
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: 'job-1', error: segar }, 'used', SEKARANG), 'rekonsiliasi')
  // Baris usage hilang tidak pernah ditebak walau tenggat lewat.
  assert.equal(rencanaRetryScene({ usage_id: 1, upstream_job_id: '', error: basi }, undefined, SEKARANG), 'terkunci')
})

test('retry ambigu dalam tenggat: 409, saldo ditahan, tidak ada yang berubah', () => {
  const usageId = buatUsage('used')
  const { batchId, sceneId } = buatScene({
    usage_id: usageId,
    error: pesanAmbiguScene(SEKARANG, 'koneksi terputus', true),
  })
  const hasil = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.equal(hasil.ok, false)
  if (hasil.ok === false) assert.match(hasil.error, /tenggat rekonsiliasi/)
  assert.equal(bacaScene(sceneId).status, 'error')
  assert.equal(bacaScene(sceneId).usage_id, usageId)
  assert.equal(statusUsage(usageId), 'used', 'saldo ditahan, belum direfund')
  assert.equal(saldo(), 100000)
})

test('retry ambigu sesudah tenggat: refund dulu lalu submit-baru (satu potongan bersih)', () => {
  const usageId = buatUsage('used', TENGGAT_REKONSILIASI_AMBIGU_MS + 60_000)
  const { batchId, sceneId } = buatScene({
    usage_id: usageId,
    error: pesanAmbiguScene(SEKARANG - TENGGAT_REKONSILIASI_AMBIGU_MS - 1, '5xx', true),
  })
  const hasil = antrekanUlangSceneBatch(batchId, 0, { bolehSaatBatchJalan: true })
  assert.deepEqual(hasil, { ok: true, rencana: 'submit-baru' })
  assert.equal(statusUsage(usageId), 'refunded')
  assert.equal(saldo(), 100150, 'Rp150 scene kembali sebelum submit baru memotong lagi')
  assert.equal(bacaScene(sceneId).usage_id, null)
  assert.equal(bacaScene(sceneId).status, 'queued')
  assert.equal(bacaPenandaScene(bacaScene(sceneId).error), null)
})

test('penyapu: ambigu kedaluwarsa direfund + dibuka kunci, idempoten; yang segar ditahan', () => {
  const usageBasi = buatUsage('used', TENGGAT_REKONSILIASI_AMBIGU_MS + 60_000)
  const basi = buatScene({
    usage_id: usageBasi,
    error: pesanAmbiguScene(SEKARANG - TENGGAT_REKONSILIASI_AMBIGU_MS - 1, 'timeout', true),
  })
  const usageSegar = buatUsage('used')
  const segar = buatScene({ usage_id: usageSegar, error: pesanAmbiguScene(SEKARANG, 'timeout', true) })
  const adminBasi = buatScene({
    usage_id: null,
    error: pesanAmbiguScene(SEKARANG - TENGGAT_REKONSILIASI_AMBIGU_MS - 1, 'timeout', false),
  })

  const sapuan = sapuUsageYatimScene(SEKARANG)
  assert.equal(sapuan.direfund, 1)
  assert.equal(statusUsage(usageBasi), 'refunded')
  assert.equal(saldo(), 100150)
  assert.match(bacaScene(basi.sceneId).error, /saldo scene ini direfund otomatis/)
  assert.equal(bacaPenandaScene(bacaScene(basi.sceneId).error), null, 'kunci terbuka')
  assert.equal(bacaPenandaScene(bacaScene(adminBasi.sceneId).error), null, 'admin dibuka tanpa refund')
  assert.equal(statusUsage(usageSegar), 'used', 'ambigu segar tetap ditahan')
  assert.ok(bacaPenandaScene(bacaScene(segar.sceneId).error))

  const lagi = sapuUsageYatimScene(SEKARANG)
  assert.deepEqual(lagi, { direfund: 0, dibukaKunci: 0, yatimDirefund: 0, holdTerminal: 0, eskalasiAdmin: 0 }, 'sapuan kedua no-op')
  assert.equal(saldo(), 100150, 'tidak refund dobel')
})

test('penyapu: generating lease-basi berintent divonis ambigu (bukan refund langsung), usage yatim tua direfund', () => {
  const usageId = buatUsage('used', 10 * 60_000)
  const yatimScene = buatScene({
    status: 'generating',
    usage_id: usageId,
    error: buatPenandaScene('intent-submit', SEKARANG - 10 * 60_000, 'Mengirim…'),
    umurSceneMs: 10 * 60_000,
  })
  const usageYatim = buatUsage('used', 2 * 60 * 60_000) // tak dirujuk scene, > ambang
  const usageMuda = buatUsage('used', 5 * 60_000) // tak dirujuk tetapi masih muda

  const sapuan = sapuUsageYatimScene(SEKARANG)
  assert.equal(bacaScene(yatimScene.sceneId).status, 'error')
  assert.equal(bacaPenandaScene(bacaScene(yatimScene.sceneId).error)?.jenis, 'submit-ambigu')
  assert.equal(statusUsage(usageId), 'used', 'dalam tenggat: ditahan, bukan refund')
  assert.equal(sapuan.yatimDirefund, 1)
  assert.equal(statusUsage(usageYatim), 'refunded')
  assert.equal(statusUsage(usageMuda), 'used', 'usage muda bisa jadi jendela potong yang masih jalan')
})

test('penyapu tidak menyentuh scene berjob dalam ambang hold (rekonsiliasi job sama)', () => {
  const usageId = buatUsage('used', 10 * 60_000)
  const { sceneId } = buatScene({
    usage_id: usageId,
    upstream_job_id: 'job-1',
    error: 'Hasil gagal diunduh.',
    umurSceneMs: 10 * 60_000,
  })
  sapuUsageYatimScene(SEKARANG)
  assert.equal(statusUsage(usageId), 'used')
  assert.equal(bacaScene(sceneId).error, 'Hasil gagal diunduh.')
})

test('plafon total job otomatis per scene: awal+safety+dialog maks 6', () => {
  assert.equal(MAKS_JOB_OTOMATIS_PER_SCENE, 6)
  assert.equal(bolehJobOtomatisBerikutnya(0, 0), true)
  assert.equal(bolehJobOtomatisBerikutnya(4, 0), true, 'job ke-6 masih boleh')
  assert.equal(bolehJobOtomatisBerikutnya(5, 0), false, 'safety penuh = 6 job')
  assert.equal(bolehJobOtomatisBerikutnya(4, 1), false, 'dialog+safety tidak melampaui 6')
  assert.equal(bolehJobOtomatisBerikutnya(3, 1), true)
  assert.equal(bolehJobOtomatisBerikutnya(0, 1), true)
})

test('semaphore finalisasi global: cap dipatuhi, FIFO, pelepas idempoten', async () => {
  const sem = buatSemaphore(2)
  const lepas1 = await sem.ambil()
  const lepas2 = await sem.ambil()
  assert.equal(sem.aktif(), 2)
  const urutan: string[] = []
  const janji3 = sem.ambil().then((lepas) => { urutan.push('ketiga'); return lepas })
  const janji4 = sem.ambil().then((lepas) => { urutan.push('keempat'); return lepas })
  assert.equal(sem.menunggu(), 2)
  lepas1()
  lepas1() // idempoten: tidak melepas slot orang lain
  const lepas3 = await janji3
  assert.deepEqual(urutan, ['ketiga'])
  assert.equal(sem.aktif(), 2)
  lepas2()
  const lepas4 = await janji4
  assert.deepEqual(urutan, ['ketiga', 'keempat'])
  lepas3()
  lepas4()
  assert.equal(sem.aktif(), 0)
  assert.equal(sem.menunggu(), 0)
})

test('timeout verifikasi dialog: lolos tanpa bukti eksplisit, bukan terverifikasi', async () => {
  const hasil = await verifikasiAudioSceneDracin(Buffer.from([1]), USER_ID, 'Pergi sekarang juga!', {
    transkripAudioAsli: () => new Promise<string>(() => { /* tidak pernah selesai */ }),
    timeoutMs: 20,
  })
  assert.equal(hasil.ok, true, 'timeout bukan bukti dialog rusak: tidak retry scene berbayar')
  assert.match(hasil.alasan!, /timeout/)
  assert.match(hasil.alasan!, /lolos tanpa bukti/)
  assert.notEqual(hasil.alasan, null)
  const helper = hasilLolosTanpaBuktiVerifikasiDracin('verifikasi dialog tidak selesai (batas finalisasi)')
  assert.equal(helper.ok, true)
  assert.match(helper.alasan!, /tidak terverifikasi cocok/)
})

test('catat usage upstream worker: akun tak dikenal tidak menjatuhkan scene', () => {
  assert.equal(catatUsageUpstreamWorker(USER_ID, 'akun-tidak-ada', 200), false)
})

test('kabel worker: ambigu tanpa refund, upayaDialog diteruskan, slot+catat upstream terpasang', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'lib', 'animasiWorker.ts'), 'utf8')
  const cabangAmbigu = src.slice(src.indexOf('// AMBIGU (timeout/5xx'), src.indexOf('Penolakan pasti sebelum job dibuat'))
  assert.ok(cabangAmbigu.length > 0)
  assert.doesNotMatch(cabangAmbigu, /refund\(usageId\)/, 'cabang ambigu tidak boleh refund')
  assert.match(cabangAmbigu, /pesanAmbiguScene/)
  assert.match(src, /upayaSafety: upayaSafety \+ 1, upayaDialog/, 'rekursi safety meneruskan upayaDialog')
  assert.match(src, /semaphoreFinalisasiGlobal\.ambil\(opsi\)/)
  assert.match(src, /catatUsageUpstreamWorker\(batch\.user_id, accountId, 200\)/)
  assert.match(src, /sapuUsageYatimBerkala\(\)/, 'penyapu dipanggil dari tick worker')
  assert.doesNotMatch(src, /alasan: null \} as Awaited/, 'timeout verifikasi tidak lagi diklaim terverifikasi')
})
