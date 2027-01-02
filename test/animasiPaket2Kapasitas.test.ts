// ─── Audit Animasi Narasi Bebas Paket 2 (kapasitas) + item 2 Paket 1 ──
// Hold scene berjob persisten + refund terminal/eskalasi, batas global
// batch/pekerja/buffer/merge, slot finalisasi sebelum unduh, deadline
// finalisasi abort nyata, TTS prioritas/cap retry/tenggat terikat.
import test, { before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-animasi-paket2.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-secret-paket2'
process.env.GEMINI_API_KEY = 'test'

const db = (await import('../server/db.js')).default as any
const worker = await import('../server/lib/animasiWorker.js')
const {
  buatSemaphore,
  buatSemaphoreByte,
  buatKontrolFinalisasiScene,
  holdBerjobTerminal,
  MAKS_BATCH_BERJALAN_GLOBAL,
  MAKS_BUFFER_GLOBAL_BYTES,
  MAKS_FINALISASI_GLOBAL,
  MAKS_HOLD_BERJOB_MS,
  MAKS_MERGE_GLOBAL,
  MAKS_PEKERJA_SCENE_GLOBAL,
  pilihBatchUntukTick,
  rencanaRetryScene,
  sapuUsageYatimScene,
  tafsirkanHasilRefund,
} = worker
const {
  buatAntrePrioritasTts,
  buatVoiceoverNexabot,
  MAKS_TTS_BERSAMAAN,
  MAKS_TTS_PREVIEW_BERSAMAAN,
  MAKS_UPAYA_SUBMIT_TTS_NON_BUSY,
} = await import('../server/lib/nexabotNaturalTts.js')
const { jalankanFfmpeg } = await import('../server/lib/ffmpegServer.js')

const USER_ID = 77
const SEKARANG = Date.now()
const WAV_PALSU = Buffer.from('RIFFxxxxWAVEfmt ')
const tanpaTidur = async () => {}

before(() => {
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, 'paket2@test.local', 'x', 'P2', 'user', 1, 'pro')",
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
  mode: 'animasi', model: 'omni_flash', duration: 15, aspectRatio: '9:16',
  scenes: [{ scene: 1, role: 'Scene', voiceover: 'Halo', video_prompt: 'Prompt 1' }],
})

function buatUsage(status: 'used' | 'refunded' = 'used'): number {
  const info = db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status) VALUES (?, 'i2v', 150, 'animasi', ?)",
  ).run(USER_ID, status)
  return Number(info.lastInsertRowid)
}

function buatSceneBerjob(spek: {
  usage_id?: number | null
  upstream_job_id?: string
  video_url?: string
  error?: string
  umurMs: number
  upaya?: number
}): { batchId: number; sceneId: number } {
  const info = db.prepare("INSERT INTO animasi_batch (user_id, input_json, status) VALUES (?, ?, 'failed')")
    .run(USER_ID, INPUT)
  const batchId = Number(info.lastInsertRowid)
  const ins = db.prepare(
    `INSERT INTO animasi_batch_scene (batch_id, idx, status, usage_id, upstream_job_id, video_url, final_url, error)
     VALUES (?, 0, 'error', ?, ?, ?, '', ?)`,
  ).run(batchId, spek.usage_id ?? null, spek.upstream_job_id ?? 'job-1', spek.video_url ?? '', spek.error ?? 'Hasil gagal diunduh.')
  const sceneId = Number(ins.lastInsertRowid)
  const diubah = new Date(SEKARANG - spek.umurMs).toISOString().replace('T', ' ').slice(0, 19)
  db.prepare('UPDATE animasi_batch_scene SET updated_at = ?, upaya_rekonsiliasi = ? WHERE id = ?')
    .run(diubah, spek.upaya ?? 0, sceneId)
  return { batchId, sceneId }
}

const bacaScene = (id: number) => db.prepare('SELECT * FROM animasi_batch_scene WHERE id = ?').get(id) as any
const statusUsage = (id: number) => (db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(id) as any)?.status
const saldo = () => (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(USER_ID) as any).balance

test('angka batas kapasitas global konservatif', () => {
  assert.equal(MAKS_BATCH_BERJALAN_GLOBAL, 4)
  assert.equal(MAKS_PEKERJA_SCENE_GLOBAL, 12)
  assert.equal(MAKS_FINALISASI_GLOBAL, 3)
  assert.equal(MAKS_MERGE_GLOBAL, 1)
  assert.equal(MAKS_BUFFER_GLOBAL_BYTES, 512 * 1024 * 1024)
  assert.equal(MAKS_TTS_BERSAMAAN, 4)
  assert.equal(MAKS_TTS_PREVIEW_BERSAMAAN, 1)
})

test('pilihBatchUntukTick: cap batch berjalan, stopping selalu masuk, aktif dilewati', () => {
  const batch = (id: number, status: string) => ({ id, status }) as any
  const semua = [batch(1, 'queued'), batch(2, 'queued'), batch(3, 'queued'), batch(4, 'stopping'), batch(5, 'queued')]
  assert.deepEqual(pilihBatchUntukTick(semua, new Set([9, 10]), 3).map((b: any) => b.id), [1, 4])
  assert.deepEqual(pilihBatchUntukTick(semua, new Set([1]), 4).map((b: any) => b.id), [2, 3, 4])
})

test('semaphore: timeout/abort antre membuang penunggu, slot tidak bocor', async () => {
  const sem = buatSemaphore(1)
  const lepas = await sem.ambil()
  await assert.rejects(sem.ambil({ timeoutMs: 20 }), /antre semaphore melewati/)
  assert.equal(sem.menunggu(), 0)
  const kontrol = new AbortController()
  const janji = sem.ambil({ signal: kontrol.signal })
  kontrol.abort()
  await assert.rejects(janji, /dibatalkan/)
  assert.equal(sem.menunggu(), 0)
  lepas()
  assert.equal(sem.aktif(), 0)
  const lepas2 = await sem.ambil()
  lepas2()
})

test('semaphore byte: total reservasi tidak melewati batas, FIFO kepala antrean', async () => {
  const sem = buatSemaphoreByte(100)
  const lepasA = await sem.ambil(60)
  const urutan: string[] = []
  const janjiB = sem.ambil(60).then((lepas) => { urutan.push('B'); return lepas })
  const janjiC = sem.ambil(40).then((lepas) => { urutan.push('C'); return lepas })
  assert.equal(sem.terpakai(), 60)
  assert.equal(sem.menunggu(), 2, 'C yang muat tidak menyalip B (anti-starvasi)')
  lepasA()
  const lepasB = await janjiB
  const lepasC = await janjiC
  assert.deepEqual(urutan, ['B', 'C'], 'kepala antrean B bangun sebelum C')
  assert.equal(sem.terpakai(), 100, 'total reservasi persis batas, tidak lebih')
  lepasB()
  lepasC()
  assert.equal(sem.terpakai(), 0)
})

test('kontrol finalisasi: deadline meng-abort signal tahap, budget tahap memotong', async () => {
  const kontrol = buatKontrolFinalisasiScene(40)
  let signalTahap: AbortSignal | null = null
  await assert.rejects(
    kontrol.denganBatas((signal) => {
      signalTahap = signal
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('tahap berhenti')), { once: true })
      })
    }, 'bersihkan watermark'),
    /melewati batas/,
  )
  assert.equal(signalTahap!.aborted, true, 'signal tahap benar di-abort, bukan race yatim')
  assert.equal(kontrol.signal.aborted, true)
  kontrol.selesai()

  const kontrol2 = buatKontrolFinalisasiScene(10_000)
  let signal2: AbortSignal | null = null
  await assert.rejects(
    kontrol2.denganBatas((signal) => {
      signal2 = signal
      return new Promise(() => {})
    }, 'tempel suara', 30),
    /melewati batas/,
  )
  assert.equal(signal2!.aborted, true, 'budget tahap meng-abort tahapnya')
  assert.equal(kontrol2.signal.aborted, false, 'budget tahap tidak membunuh deadline induk')
  kontrol2.selesai()
})

test('ffmpeg abort membunuh proses (tidak menunggu encode selesai)', async () => {
  const kontrol = new AbortController()
  const mulai = Date.now()
  const janji = jalankanFfmpeg(
    ['-re', '-f', 'lavfi', '-i', 'testsrc=duration=60:size=320x240:rate=10', '-f', 'null', '-'],
    { signal: kontrol.signal, timeoutMs: 60_000 },
  )
  setTimeout(() => kontrol.abort(), 200)
  await assert.rejects(janji, /dibatalkan/)
  assert.ok(Date.now() - mulai < 10_000, `abort harus cepat, ${Date.now() - mulai}ms`)
})

test('tafsirkanHasilRefund: hanya refunded/already_refunded yang sah diklaim', () => {
  assert.equal(tafsirkanHasilRefund({ refunded: 1, amount: 150, status: 'refunded' }), true)
  assert.equal(tafsirkanHasilRefund({ refunded: 0, amount: 0, status: 'already_refunded' }), true)
  assert.equal(tafsirkanHasilRefund({ refunded: 0, amount: 0, status: 'not_found' }), false)
  assert.equal(tafsirkanHasilRefund({ refunded: 0, amount: 0, status: 'invalid' }), false)
  assert.equal(tafsirkanHasilRefund(true), true)
  assert.equal(tafsirkanHasilRefund({ refunded: 1 }), true)
  assert.equal(tafsirkanHasilRefund(null), false)
})

test('hold berjob: ambang terminal umur/upaya', () => {
  assert.equal(holdBerjobTerminal(MAKS_HOLD_BERJOB_MS - 1, 0), false)
  assert.equal(holdBerjobTerminal(MAKS_HOLD_BERJOB_MS, 0), true)
  assert.equal(holdBerjobTerminal(35 * 60_000, 2), true)
  assert.equal(holdBerjobTerminal(35 * 60_000, 1), false)
  assert.equal(holdBerjobTerminal(10 * 60_000, 2), false)
})

test('penyapu berjob muda: hold dicap persisten, saldo ditahan, job utuh', () => {
  const usageId = buatUsage()
  const { sceneId } = buatSceneBerjob({ usage_id: usageId, umurMs: 10 * 60_000 })
  const sapuan = sapuUsageYatimScene(SEKARANG)
  assert.equal(sapuan.holdTerminal, 0)
  assert.equal(statusUsage(usageId), 'used')
  assert.equal(bacaScene(sceneId).upstream_job_id, 'job-1')
  assert.ok(bacaScene(sceneId).hold_berjob_pada_ms > 0, 'awal hold persisten di DB')
})

test('penyapu berjob tua: refund terminal terverifikasi, jejak job dibersihkan, idempoten', () => {
  const usageId = buatUsage()
  const { sceneId } = buatSceneBerjob({ usage_id: usageId, umurMs: 2 * 60 * 60_000 })
  const sapuan = sapuUsageYatimScene(SEKARANG)
  assert.equal(sapuan.holdTerminal, 1)
  assert.equal(sapuan.direfund, 1)
  assert.equal(statusUsage(usageId), 'refunded')
  assert.equal(saldo(), 100150)
  const scene = bacaScene(sceneId)
  assert.equal(scene.upstream_job_id, '')
  assert.match(scene.error, /saldo scene ini direfund/)
  assert.match(scene.error, /tekan Ulangi/)
  const lagi = sapuUsageYatimScene(SEKARANG)
  assert.equal(lagi.holdTerminal, 0)
  assert.equal(saldo(), 100150, 'tidak refund dobel')
})

test('penyapu berjob upaya habis 35 menit terminal; admin tanpa usage dibersihkan tanpa klaim refund', () => {
  const usageId = buatUsage()
  const member = buatSceneBerjob({ usage_id: usageId, umurMs: 36 * 60_000, upaya: 2 })
  const admin = buatSceneBerjob({ usage_id: null, umurMs: 2 * 60 * 60_000 })
  const sapuan = sapuUsageYatimScene(SEKARANG)
  assert.equal(sapuan.holdTerminal, 2)
  assert.equal(statusUsage(usageId), 'refunded')
  assert.doesNotMatch(bacaScene(admin.sceneId).error, /saldo scene ini direfund/)
  assert.equal(bacaScene(admin.sceneId).upstream_job_id, '')
  assert.equal(bacaScene(member.sceneId).upaya_rekonsiliasi, 0)
})

test('penyapu berjob usage hilang: eskalasi admin jujur, saldo tidak diklaim direfund', () => {
  const { sceneId } = buatSceneBerjob({ usage_id: 999999, umurMs: 2 * 60 * 60_000 })
  const sapuan = sapuUsageYatimScene(SEKARANG)
  assert.equal(sapuan.eskalasiAdmin, 1)
  assert.equal(sapuan.holdTerminal, 0)
  const scene = bacaScene(sceneId)
  assert.match(scene.error, /^\[eskalasi-admin:/)
  assert.match(scene.error, /BELUM berhasil direfund/)
  assert.equal(scene.upstream_job_id, 'job-1', 'jejak utuh untuk admin')
  assert.equal(saldo(), 100000)
})

test('rencanaRetry hasil sinkron video_url tanpa job: rekonsiliasi, bukan terkunci', () => {
  assert.equal(
    rencanaRetryScene({ usage_id: 1, upstream_job_id: '', video_url: 'https://x/hasil.mp4', error: 'gagal unduh' }, 'used', SEKARANG),
    'rekonsiliasi',
  )
  assert.equal(
    rencanaRetryScene({ usage_id: null, upstream_job_id: '', video_url: 'https://x/hasil.mp4', error: '' }, undefined, SEKARANG),
    'rekonsiliasi',
  )
  assert.equal(
    rencanaRetryScene({ usage_id: 1, upstream_job_id: '', video_url: 'https://x/hasil.mp4', error: '' }, undefined, SEKARANG),
    'terkunci',
    'usage hilang tetap tidak ditebak',
  )
})

test('TTS penolakan non-MODEL_BUSY dibatasi cap upaya, bukan putaran tanpa akhir', async () => {
  let percobaan = 0
  await assert.rejects(
    buatVoiceoverNexabot('Narasi.', 'Kore', {
      antre: buatAntrePrioritasTts(4, 1),
      submit: async () => {
        percobaan += 1
        return { ok: false, status: 429, code: 'GENERATE_REJECTED', error: 'rate limit, try again' }
      },
      tidur: tanpaTidur,
    }),
    /Voice-over NexaBot Natural TTS gagal/,
  )
  assert.equal(percobaan, MAKS_UPAYA_SUBMIT_TTS_NON_BUSY)
})

test('TTS MODEL_BUSY ditunggu sampai lane bebas; completed tanpa job_id langsung URL', async () => {
  let percobaan = 0
  let unduhSesiDipanggil = false
  const wav = await buatVoiceoverNexabot('Narasi.', 'Kore', {
    antre: buatAntrePrioritasTts(4, 1),
    prioritas: 'berbayar',
    submit: async () => (++percobaan < 3
      ? { ok: false, status: 429, code: 'MODEL_BUSY', error: 'sibuk', retryAfterSeconds: 2 }
      : { ok: true, upstreamTaskId: '', accountId: 'akun-1', upstreamKind: 'job', completed: true, resultUrl: 'https://upstream.example/vo.mp3' }),
    unduhSesi: async () => { unduhSesiDipanggil = true; return Buffer.from('sesi') },
    unduhUrl: async () => Buffer.from('dari-url'),
    konversiWav: async () => WAV_PALSU,
    tidur: tanpaTidur,
  })
  assert.equal(wav, WAV_PALSU)
  assert.equal(percobaan, 3)
  assert.equal(unduhSesiDipanggil, false, 'job kosong tidak diunduh lewat sesi')
})

test('TTS satu submit melewati cap = ambigu, tidak diulang', async () => {
  let percobaan = 0
  await assert.rejects(
    buatVoiceoverNexabot('Narasi.', 'Kore', {
      antre: buatAntrePrioritasTts(4, 1),
      maksSubmitMs: 30,
      submit: async () => {
        percobaan += 1
        await new Promise((r) => setTimeout(r, 500))
        return { ok: true, upstreamTaskId: 'job-x', accountId: 'akun-1', upstreamKind: 'job' }
      },
      tidur: tanpaTidur,
    }),
    /submit tidak jelas/,
  )
  assert.equal(percobaan, 1)
})

test('antre prioritas TTS: preview maks 1, berbayar menyalip preview menunggu', async () => {
  const antre = buatAntrePrioritasTts(2, 1)
  const lepasPreview1 = await antre.ambil('preview')
  const lepasBerbayar1 = await antre.ambil('berbayar')
  const urutan: string[] = []
  const janjiPreview2 = antre.ambil('preview').then((lepas) => { urutan.push('preview2'); return lepas })
  const janjiBerbayar2 = antre.ambil('berbayar').then((lepas) => { urutan.push('berbayar2'); return lepas })
  assert.equal(antre.menunggu(), 2)
  lepasBerbayar1()
  const lepasBerbayar2 = await janjiBerbayar2
  assert.deepEqual(urutan, ['berbayar2'], 'berbayar didahulukan dari preview')
  lepasPreview1()
  const lepasPreview2 = await janjiPreview2
  assert.deepEqual(urutan, ['berbayar2', 'preview2'])
  lepasBerbayar2()
  lepasPreview2()
  assert.equal(antre.aktif(), 0)
})

test('TTS abort saat menunggu lane menghentikan submit berikutnya', async () => {
  const kontrol = new AbortController()
  let percobaan = 0
  const janji = buatVoiceoverNexabot('Narasi.', 'Kore', {
    antre: buatAntrePrioritasTts(4, 1),
    signal: kontrol.signal,
    submit: async () => {
      percobaan += 1
      return { ok: false, status: 429, code: 'MODEL_BUSY', error: 'sibuk', retryAfterSeconds: 5 }
    },
    tidur: (ms) => new Promise((r) => setTimeout(r, ms)),
  })
  setTimeout(() => kontrol.abort(), 50)
  await assert.rejects(janji, /dibatalkan/)
  assert.equal(percobaan, 1)
})

test('kabel worker: slot sebelum unduh, TTS paralel cleaning, merge/pekerja global', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'lib', 'animasiWorker.ts'), 'utf8')
  const idxSlot = src.indexOf('if (!(await ambilSlotFinalisasiScene())) return')
  const idxUnduh = src.indexOf('videoBuf = await unduhHasilScene')
  assert.ok(idxSlot > 0 && idxUnduh > idxSlot, 'slot finalisasi diambil sebelum unduh hasil')
  assert.ok(src.indexOf('const janjiTts') < src.indexOf('bersihWatermark = await'), 'TTS mulai sebelum cleaning selesai (paralel)')
  assert.match(src, /prioritas: 'berbayar'/)
  assert.match(src, /tenggatPadaMs: kontrolFinalisasi\.tenggatPadaMs/)
  assert.match(src, /semaphoreMergeGlobal\.ambil/)
  assert.match(src, /semaphorePekerjaSceneGlobal\.ambil/)
  assert.match(src, /gabungVideoDracinDariFile\(inputPaths, outPath/)
  assert.match(src, /gabungVideoDariFile\(inputPaths, outPath/)
  assert.doesNotMatch(src, /Promise\.all\(semua\.map\(\(x\) => ambilBufferInternal/)
  assert.doesNotMatch(src, /Promise\.all\(selesai\.map\(\(x\) => ambilBufferInternal/)
  assert.match(src, /cleanVideoWatermark\(videoBuf, \{ bergerak: true, geminiKhusus: true, signal \}\)/)
})
