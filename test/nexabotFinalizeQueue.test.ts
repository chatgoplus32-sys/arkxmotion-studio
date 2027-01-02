// Paket Uang & Kepercayaan A item 1 — finalisasi lepas dari poll
// orchestrator: antrean sendiri, semaphore global maks 3, buffer
// unduhan dibatasi selama membaca. Tes murni tanpa DB/jaringan.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AntreanFinalisasi,
  MAKS_FINALISASI_PARALEL,
  MAX_RESULT_BYTES,
  bacaBufferTerbatas,
} from '../server/lib/nexabotFinalizeQueue.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const baca = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')

test('semaphore global: maks 3 finalisasi berjalan bersamaan, sisanya antre FIFO', async () => {
  assert.equal(MAKS_FINALISASI_PARALEL, 3)
  const antrean = new AntreanFinalisasi()
  let berjalan = 0
  let maksBerjalan = 0
  const urutanMulai: number[] = []
  const pelepas = new Map<number, () => void>()
  for (let jobId = 1; jobId <= 7; jobId++) {
    const diterima = antrean.titip(jobId, async () => {
      urutanMulai.push(jobId)
      berjalan++
      maksBerjalan = Math.max(maksBerjalan, berjalan)
      await new Promise<void>((resolve) => pelepas.set(jobId, resolve))
      berjalan--
    })
    assert.equal(diterima, true)
  }
  // Tiga pertama langsung jalan, empat berikutnya antre — bukan 7 paralel.
  assert.deepEqual(urutanMulai, [1, 2, 3])
  assert.equal(antrean.jumlahBerjalan, 3)
  assert.equal(antrean.jumlahAntre, 4)

  pelepas.get(2)!()
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(urutanMulai, [1, 2, 3, 4], 'slot bebas diisi antrean terdepan (FIFO)')
  assert.equal(maksBerjalan, 3, 'tidak pernah melewati semaphore global')

  for (const jobId of [1, 3, 4]) pelepas.get(jobId)!()
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(urutanMulai, [1, 2, 3, 4, 5, 6, 7])
  for (const jobId of [5, 6, 7]) pelepas.get(jobId)!()
  await antrean.kosong()
  assert.equal(antrean.jumlahBerjalan, 0)
  assert.equal(antrean.jumlahAntre, 0)
})

test('job yang sama tidak bisa dititip dua kali selama antre/berjalan', async () => {
  const antrean = new AntreanFinalisasi(1)
  let lepas!: () => void
  const tugas = () => new Promise<void>((resolve) => { lepas = resolve })
  assert.equal(antrean.titip(10, tugas), true)
  assert.equal(antrean.titip(10, tugas), false, 'deteksi terminal berulang tidak menggandakan finalisasi')
  assert.equal(antrean.titip(11, async () => {}), true)
  assert.equal(antrean.titip(11, async () => {}), false, 'yang masih antre juga dedupe')
  assert.equal(antrean.punya(10), true)
  lepas()
  await antrean.kosong()
  assert.equal(antrean.punya(10), false)
  assert.equal(antrean.titip(10, async () => {}), true, 'sesudah selesai boleh dititip lagi (retry pemulihan)')
  await antrean.kosong()
})

test('tugas yang melempar error tidak menjatuhkan antrean dan slot tetap dilepas', async () => {
  const antrean = new AntreanFinalisasi(1)
  const selesai: number[] = []
  antrean.titip(1, async () => { throw new Error('ledakan tak terduga') })
  antrean.titip(2, async () => { selesai.push(2) })
  await antrean.kosong()
  assert.deepEqual(selesai, [2])
})

test('buffer unduhan: content-length melewati plafon ditolak sebelum body dibaca', async () => {
  assert.equal(MAX_RESULT_BYTES, 100 * 1024 * 1024)
  let bodyDibaca = false
  // Response palsu: konstruktor Response asli menarik stream-nya sendiri,
  // jadi penolakan sebelum body dibaca hanya bisa dibuktikan di sini.
  const response = {
    headers: new Headers({ 'content-length': String(MAX_RESULT_BYTES + 1) }),
    body: {
      getReader() {
        bodyDibaca = true
        throw new Error('body tidak boleh dibaca')
      },
    },
  } as unknown as Response
  await assert.rejects(() => bacaBufferTerbatas(response), /terlalu besar/)
  assert.equal(bodyDibaca, false, 'body tidak boleh mulai dibaca')
})

test('buffer unduhan: aliran melewati plafon di tengah jalan dibatalkan', async () => {
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(60))
      controller.enqueue(new Uint8Array(60))
      controller.close()
    },
  }))
  await assert.rejects(() => bacaBufferTerbatas(response, 100), /terlalu besar/)
  const utuh = await bacaBufferTerbatas(new Response(Buffer.from('halo')), 100)
  assert.equal(utuh.toString(), 'halo')
})

test('poll orchestrator tidak lagi meng-await finalisasi dan melewati job upstream selesai', () => {
  const src = baca('server/lib/nexabotOrchestratorWorker.ts')
  assert.match(src, /upstream_done_at IS NULL/, 'job yang sedang difinalisasi tidak masuk daftar poll')
  assert.match(src, /titipFinalisasi\(row, session, adapter, status, upstreamDoneAt\)/)
  const pollSrc = src.slice(src.indexOf('async function doPollInFlightJobs'), src.indexOf('let pollInFlight'))
  assert.doesNotMatch(pollSrc, /await finalizeCompletedJob/,
    'finalisasi tidak boleh di-await di loop poll')
  assert.match(src, /pulihkanFinalisasiTertinggal\(\)/, 'finalisasi tertinggal sesudah restart dipulihkan')
  // Watermark cleaner hanya dipanggil seperti sebelumnya, tidak diubah.
  assert.match(src, /cleanVideoIfVideo\(buffer, mimeType, ext, \{ bergerak: true, geminiKhusus: true \}\)/)
})
