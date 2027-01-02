// Paket Uang & Kepercayaan item 5+6 (Animasi/Dracin):
// 5. Rekonsiliasi finishing persisten: jadwal retry next_retry_at +
//    upaya di DB (bukan setTimeout memori yang hilang saat restart),
//    retry otomatis maks 2x termasuk gagal finishing TTS/ffmpeg/simpan,
//    job/hasil TTS tersimpan dipakai lagi (tidak bakar lane), cache
//    preview voice per voice (preview berulang tidak submit baru).
// 6. Anti jalan buntu musik: preflight musik sebelum batch dibuat/
//    dibayar (URL bisa diunduh/format/ukuran), merge gagal karena
//    musik bisa gabung tanpa musik atau ganti musik tanpa bayar ulang.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { before, beforeEach } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DB_PATH = path.join(ROOT, 'data', 'test-animasi-finishing-persisten.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-finishing-persisten'

const db = (await import('../server/db.js')).default as any
const {
  antrekanMergeBatch,
  deteksiFormatAudioMusik,
  jadwalkanRekonsiliasiOtomatis,
  kunciTtsScene,
  MAKS_REKONSILIASI_OTOMATIS,
  preflightMusikAnimasi,
  prosesRetryFinishingJatuhTempo,
} = await import('../server/lib/animasiWorker.js')
const { apakahTtsJobMati, buatCachePreviewVoice, buatVoiceoverNexabot } =
  await import('../server/lib/nexabotNaturalTts.js')

const baca = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const WAV = Buffer.from('RIFFxxxxWAVEfmt ')
const tanpaTidur = async () => {}

before(() => {
  db.prepare(
    "INSERT OR IGNORE INTO users (id, email, password, name, role, approved, plan) VALUES (1, 'pro@test.local', 'x', 'Pro', 'user', 1, 'pro')",
  ).run()
})

beforeEach(() => {
  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
  db.prepare('DELETE FROM nexabot_usage').run()
})

function buatBatchSceneErrorBerjob(): { batchId: number; sceneId: number } {
  const info = db.prepare(
    "INSERT INTO animasi_batch (user_id, input_json, status) VALUES (1, ?, 'failed')",
  ).run(JSON.stringify({ mode: 'animasi', musicUrl: 'https://cdn.example/musik.mp3', musicDiGabungan: true, scenes: [] }))
  const batchId = Number(info.lastInsertRowid)
  const usage = db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status) VALUES (1, 't2v', 150, 'animasi', 'used')",
  ).run()
  const scene = db.prepare(
    `INSERT INTO animasi_batch_scene
       (batch_id, idx, status, usage_id, upstream_job_id, upstream_account_id, video_url, error)
     VALUES (?, 0, 'error', ?, 'job-video-1', 'akun-1', 'https://upstream.example/hasil.mp4', 'finishing gagal')`,
  ).run(batchId, Number(usage.lastInsertRowid))
  return { batchId, sceneId: Number(scene.lastInsertRowid) }
}
const bacaScene = (id: number) => db.prepare('SELECT * FROM animasi_batch_scene WHERE id = ?').get(id) as any
const bacaBatch = (id: number) => db.prepare('SELECT * FROM animasi_batch WHERE id = ?').get(id) as any

test('jadwal retry finishing persisten: next_retry_at + upaya di DB, jatuh tempo diantrekan tanpa timer memori', () => {
  const { batchId, sceneId } = buatBatchSceneErrorBerjob()
  const sekarang = Date.now()
  assert.equal(jadwalkanRekonsiliasiOtomatis(batchId, 0, sceneId, sekarang), true)
  let scene = bacaScene(sceneId)
  assert.equal(scene.upaya_rekonsiliasi, 1)
  assert.ok(scene.next_retry_at > sekarang, 'next_retry_at tersimpan di DB (selamat dari restart)')
  assert.ok(scene.hold_berjob_pada_ms >= sekarang - 1000)

  // Belum jatuh tempo: tidak diantrekan.
  assert.equal(prosesRetryFinishingJatuhTempo(sekarang + 1000), 0)
  assert.equal(bacaScene(sceneId).status, 'error')

  // Jatuh tempo (mis. tick pertama sesudah restart): rekonsiliasi job
  // yang sama diantrekan, jadwal dibersihkan, usage/job utuh.
  assert.equal(prosesRetryFinishingJatuhTempo(scene.next_retry_at + 1), 1)
  scene = bacaScene(sceneId)
  assert.equal(scene.status, 'queued')
  assert.equal(scene.next_retry_at, 0)
  assert.equal(scene.upstream_job_id, 'job-video-1', 'job yang sama, bukan submit baru')
  assert.ok(scene.usage_id, 'usage utuh, tidak potong baru')
  assert.equal(bacaBatch(batchId).status, 'queued')
})

test('retry otomatis maks 2x: upaya ketiga tidak dijadwalkan (manual)', () => {
  const { batchId, sceneId } = buatBatchSceneErrorBerjob()
  const sekarang = Date.now()
  assert.equal(jadwalkanRekonsiliasiOtomatis(batchId, 0, sceneId, sekarang), true)
  // Scene gagal lagi sesudah retry pertama.
  db.prepare("UPDATE animasi_batch_scene SET status = 'error', next_retry_at = 0 WHERE id = ?").run(sceneId)
  assert.equal(jadwalkanRekonsiliasiOtomatis(batchId, 0, sceneId, sekarang), true)
  assert.equal(bacaScene(sceneId).upaya_rekonsiliasi, MAKS_REKONSILIASI_OTOMATIS)
  db.prepare("UPDATE animasi_batch_scene SET status = 'error', next_retry_at = 0 WHERE id = ?").run(sceneId)
  assert.equal(jadwalkanRekonsiliasiOtomatis(batchId, 0, sceneId, sekarang), false)
  assert.equal(bacaScene(sceneId).next_retry_at, 0, 'upaya habis: tidak ada jadwal, Retry manual')
})

test('jadwal basi scene done dibersihkan, tidak diantrekan', () => {
  const { batchId, sceneId } = buatBatchSceneErrorBerjob()
  const sekarang = Date.now()
  jadwalkanRekonsiliasiOtomatis(batchId, 0, sceneId, sekarang)
  db.prepare("UPDATE animasi_batch_scene SET status = 'done', final_url = 'https://cdn.example/final.mp4', watermark_bersih = 1 WHERE id = ?").run(sceneId)
  assert.equal(prosesRetryFinishingJatuhTempo(sekarang + 10 * 60_000), 0)
  assert.equal(bacaScene(sceneId).next_retry_at, 0)
  assert.equal(bacaScene(sceneId).status, 'done')
})

test('TTS resume job tersimpan: tidak submit baru, poll+unduh job yang sama', async () => {
  let submitPanggil = 0
  const wav = await buatVoiceoverNexabot('Narasi scene.', 'Kore', {
    jobTersimpan: { jobId: 'job-tts-lama', accountId: 'akun-1' },
    submit: async () => { submitPanggil += 1; throw new Error('tidak boleh submit') },
    status: async (jobId, accountId) => {
      assert.equal(jobId, 'job-tts-lama')
      assert.equal(accountId, 'akun-1')
      return { state: 'success', resultUrl: 'https://upstream.example/vo.mp3' }
    },
    unduhSesi: async () => Buffer.from('audio-lama'),
    konversiWav: async () => WAV,
    tidur: tanpaTidur,
  })
  assert.equal(wav, WAV)
  assert.equal(submitPanggil, 0, 'lane NexaBot tidak dibakar lagi')
})

test('TTS resultUrl tersimpan langsung diunduh; job mati ditandai ttsJobMati', async () => {
  let submitPanggil = 0
  const wav = await buatVoiceoverNexabot('Narasi.', 'Kore', {
    jobTersimpan: { jobId: '', accountId: 'akun-1', resultUrl: 'https://upstream.example/vo.mp3' },
    submit: async () => { submitPanggil += 1; throw new Error('tidak boleh submit') },
    unduhUrl: async () => Buffer.from('audio-url'),
    konversiWav: async () => WAV,
    tidur: tanpaTidur,
  })
  assert.equal(wav, WAV)
  assert.equal(submitPanggil, 0)

  await assert.rejects(
    buatVoiceoverNexabot('Narasi.', 'Kore', {
      jobTersimpan: { jobId: 'job-mati', accountId: 'akun-1' },
      submit: async () => { throw new Error('tidak boleh submit') },
      status: async () => ({ state: 'failed', error: 'job gagal' }),
      tidur: tanpaTidur,
    }),
    (e: any) => apakahTtsJobMati(e),
  )
})

test('job TTS baru dilaporkan ke onJobTersimpan sebelum poll (simpan DB)', async () => {
  const tersimpan: any[] = []
  await buatVoiceoverNexabot('Narasi.', 'Kore', {
    submit: async () => ({ ok: true, upstreamTaskId: 'job-baru', accountId: 'akun-2', upstreamKind: 'job' }),
    status: async () => ({ state: 'success', resultUrl: 'https://upstream.example/vo.mp3' }),
    unduhSesi: async () => Buffer.from('audio'),
    konversiWav: async () => WAV,
    onJobTersimpan: (job) => tersimpan.push(job),
    tidur: tanpaTidur,
  })
  assert.deepEqual(tersimpan[0], { jobId: 'job-baru', accountId: 'akun-2', resultUrl: '' })
  assert.equal(tersimpan.at(-1).resultUrl, 'https://upstream.example/vo.mp3')
  assert.notEqual(kunciTtsScene('Narasi.', 'Kore'), kunciTtsScene('Narasi lain.', 'Kore'))
  assert.notEqual(kunciTtsScene('Narasi.', 'Kore'), kunciTtsScene('Narasi.', 'Puck'))
})

test('cache preview voice: berulang voice sama tidak submit baru, gagal tidak di-cache', async () => {
  const cache = buatCachePreviewVoice(60_000)
  let buatPanggil = 0
  const buat = async () => { buatPanggil += 1; return WAV }
  const pertama = await cache.ambil('Kore', buat)
  const kedua = await cache.ambil('Kore', buat)
  assert.equal(pertama.dariCache, false)
  assert.equal(kedua.dariCache, true)
  assert.equal(buatPanggil, 1, 'preview berulang tidak submit baru')
  const lain = await cache.ambil('Puck', buat)
  assert.equal(lain.dariCache, false)
  assert.equal(buatPanggil, 2)

  // Bersamaan voice sama = satu submit.
  let lambatPanggil = 0
  const lambat = async () => { lambatPanggil += 1; await new Promise((r) => setTimeout(r, 20)); return WAV }
  await Promise.all([cache.ambil('Zephyr', lambat), cache.ambil('Zephyr', lambat)])
  assert.equal(lambatPanggil, 1)

  // Gagal tidak di-cache: percobaan berikut membuat lagi.
  let gagalPanggil = 0
  await assert.rejects(cache.ambil('Achird', async () => { gagalPanggil += 1; throw new Error('lane sibuk') }))
  const pulih = await cache.ambil('Achird', async () => { gagalPanggil += 1; return WAV })
  assert.equal(pulih.dariCache, false)
  assert.equal(gagalPanggil, 2)
})

test('preflight musik: format audio sah lolos, bukan-audio/kosong/tidak terunduh ditolak sebelum bayar', async () => {
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2048, 1)])
  assert.equal(deteksiFormatAudioMusik(mp3), 'mp3')
  assert.equal(deteksiFormatAudioMusik(Buffer.from('RIFFxxxxWAVEfmt ')), 'wav')
  assert.equal(deteksiFormatAudioMusik(Buffer.from('<html>bukan audio</html>')), null)

  const ok = await preflightMusikAnimasi('https://cdn.example/musik.mp3', {
    unduh: async () => ({ buffer: mp3, contentType: 'audio/mpeg' }),
  })
  assert.equal(ok.format, 'mp3')

  await assert.rejects(
    preflightMusikAnimasi('https://cdn.example/musik.mp3', {
      unduh: async () => ({ buffer: Buffer.from('<html>404</html>'.repeat(200)), contentType: 'text/html' }),
    }),
    /bukan audio yang dikenal.*saldo belum dipotong/,
  )
  await assert.rejects(
    preflightMusikAnimasi('https://cdn.example/musik.mp3', {
      unduh: async () => ({ buffer: Buffer.alloc(10) }),
    }),
    /kosong\/terlalu kecil.*saldo belum dipotong/,
  )
  await assert.rejects(
    preflightMusikAnimasi('https://cdn.example/musik.mp3', {
      unduh: async () => { throw new Error('HTTP 404') },
    }),
    /tidak bisa diunduh.*saldo belum dipotong/,
  )
  await assert.rejects(preflightMusikAnimasi('http://cdn.example/musik.mp3'), /harus https/)
})

test('merge tanpa musik / ganti musik: input batch diperbarui, scene selesai tidak disentuh', () => {
  const info = db.prepare(
    "INSERT INTO animasi_batch (user_id, input_json, status, merge_status, merge_error) VALUES (1, ?, 'failed', 'failed', 'Musik latar gagal diunduh')",
  ).run(JSON.stringify({ mode: 'animasi', musicUrl: 'https://cdn.example/mati.mp3', musicDiGabungan: true, scenes: [] }))
  const batchId = Number(info.lastInsertRowid)
  const ins = db.prepare(
    "INSERT INTO animasi_batch_scene (batch_id, idx, status, final_url, watermark_bersih) VALUES (?, ?, 'done', ?, 1)",
  )
  ins.run(batchId, 0, 'https://cdn.example/scene1.mp4')
  ins.run(batchId, 1, 'https://cdn.example/scene2.mp4')

  const tanpa = antrekanMergeBatch(batchId, { tanpaMusik: true })
  assert.equal(tanpa.ok, true)
  let batch = bacaBatch(batchId)
  assert.equal(JSON.parse(batch.input_json).musicUrl, '')
  assert.equal(batch.merge_status, 'queued')
  assert.equal(batch.merge_error, '')

  db.prepare("UPDATE animasi_batch SET merge_status = 'failed' WHERE id = ?").run(batchId)
  const ganti = antrekanMergeBatch(batchId, { musicUrlBaru: 'https://cdn.example/baru.mp3' })
  assert.equal(ganti.ok, true)
  batch = bacaBatch(batchId)
  assert.equal(JSON.parse(batch.input_json).musicUrl, 'https://cdn.example/baru.mp3')
  assert.equal(JSON.parse(batch.input_json).musicDiGabungan, true)
  const scenes = db.prepare('SELECT status, final_url FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(batchId) as any[]
  assert.deepEqual(scenes.map((x) => x.status), ['done', 'done'], 'scene tidak dibayar ulang')
})

test('jalur kode: preflight sebelum INSERT batch, cache preview route, opsi musik UI, catch finishing terjadwal', () => {
  const route = baca('server/routes/animasi.ts')
  const idxPreflight = route.indexOf('await preflightMusikAnimasi(input.musicUrl)')
  const idxInsert = route.indexOf('INSERT INTO animasi_batch (user_id, input_json)')
  assert.ok(idxPreflight > 0 && idxInsert > idxPreflight, 'preflight musik sebelum batch dibuat/dibayar')
  assert.ok(route.includes('buatCachePreviewVoice'), 'preview voice di-cache per voice di server')
  assert.ok(route.includes("code: 'musik_gagal'"), 'merge musik gagal memberi kode + opsi keluar')
  assert.ok(route.includes('tanpaMusik'), 'route merge menerima opsi tanpa musik')

  const worker = baca('server/lib/animasiWorker.ts')
  assert.ok(worker.includes('next_retry_at = ?'), 'jadwal retry ditulis ke DB')
  const jadwal = worker.slice(worker.indexOf('export function jadwalkanRekonsiliasiOtomatis'), worker.indexOf('export function prosesRetryFinishingJatuhTempo'))
  assert.ok(!jadwal.includes('setTimeout'), 'jadwal retry bukan setTimeout memori lagi')
  assert.ok(worker.includes('otomatisFinishing'), 'gagal finishing TTS/ffmpeg/simpan dijadwalkan otomatis')
  assert.ok(worker.includes('tts_wav_url'), 'hasil TTS tersimpan persisten')
  assert.ok(worker.includes('jobTersimpan:'), 'retry TTS me-resume job tersimpan')

  const page = baca('src/pages/HealthAnimPage.tsx')
  assert.ok(page.includes('Gabungkan tanpa musik'), 'UI opsi gabung tanpa musik')
  assert.ok(page.includes('Ganti musik'), 'UI opsi ganti musik')
  assert.ok(page.includes('tidak perlu dibayar ulang'), 'UI menegaskan scene tidak dibayar ulang')
})
