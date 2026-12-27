// ─── Simpan hasil ARKX Nxbot async (anti HTTP 524) ────────────────────────
// Insiden 27 Des 2026: video Omni Flash 1.2 15 detik selesai generate,
// lalu tahap "[3/3] Menyimpan hasil permanen ke CDN (termasuk pembersihan
// watermark di server)" gagal "Simpan gagal: HTTP 524" setelah 186 detik.
// Penyebab: POST /save sinkron (unduh + FFmpeg + simpan dalam satu
// request) dan Cloudflare memutus request tanpa respons ~100 detik.
//
// Perbaikan yang dijaga test ini:
//  1. Server mendaftarkan job simpan latar, menjawab 202 + save_id, dan
//     klien polling /save-status/:id — tidak ada request menggantung.
//  2. POST ulang idempoten: job sama tidak dibersihkan/disimpan dua kali.
//  3. Status terikat pemilik; job gagal boleh dicoba lagi.
//  4. Konkurensi job berat dibatasi antrean FIFO.
//  5. Polling klien tahan gangguan sesaat (524/jaringan) dan mengenali
//     server restart (404 save_job_not_found) untuk daftar ulang.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createNexabotSaveJobRegistry } from '../server/lib/nexabotSaveJobs.ts'
import { pollNexabotSaveStatus } from '../src/lib/nexabot.js'

const tunggu = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Tunggu sampai kondisi benar (tahan beban CPU runner yang lambat). */
async function tungguSampai(kondisi: () => boolean, maksMs = 5000): Promise<void> {
  const mulai = Date.now()
  while (!kondisi()) {
    if (Date.now() - mulai > maksMs) throw new Error('tungguSampai: kondisi tidak tercapai')
    await tunggu(5)
  }
}

test('registry: POST ulang dengan key sama mengembalikan job yang sama, run sekali', async () => {
  const reg = createNexabotSaveJobRegistry()
  let runs = 0
  const run = async () => {
    runs++
    await tunggu(20)
    return { status: 200, body: { ok: true, url: 'https://cdn.test/a.mp4' } }
  }
  const pertama = reg.start({ key: 'k1', userId: 7, run })
  const kedua = reg.start({ key: 'k1', userId: 7, run })
  assert.equal(pertama.created, true)
  assert.equal(kedua.created, false)
  assert.equal(kedua.job.id, pertama.job.id)
  await tungguSampai(() => reg.get(pertama.job.id, 7)?.status === 'done')
  const selesai = reg.get(pertama.job.id, 7)
  assert.equal(selesai?.status, 'done')
  assert.equal((selesai?.result?.body as any)?.url, 'https://cdn.test/a.mp4')
  // Selesai pun idempoten: hasil yang sama, tanpa run lagi.
  const ketiga = reg.start({ key: 'k1', userId: 7, run })
  assert.equal(ketiga.created, false)
  assert.equal(ketiga.job.status, 'done')
  assert.equal(runs, 1)
})

test('registry: status hanya untuk pemilik; user lain melihat tidak ditemukan', async () => {
  const reg = createNexabotSaveJobRegistry()
  const { job } = reg.start({
    key: 'k2',
    userId: 7,
    run: async () => ({ status: 200, body: { ok: true, url: 'https://cdn.test/b.mp4' } }),
  })
  assert.equal(reg.get(job.id, 8), null)
  await tungguSampai(() => reg.get(job.id, 7)?.status === 'done')
  assert.equal(reg.get(job.id, 8), null)
  assert.equal(reg.get(job.id, 7)?.status, 'done')
  assert.equal(reg.get('tidak-ada', 7), null)
})

test('registry: job gagal boleh dicoba lagi dengan key yang sama', async () => {
  const reg = createNexabotSaveJobRegistry()
  let percobaan = 0
  const run = async () => {
    percobaan++
    return percobaan === 1
      ? { status: 502, body: { ok: false, error: 'upstream menolak' } }
      : { status: 200, body: { ok: true, url: 'https://cdn.test/c.mp4' } }
  }
  const pertama = reg.start({ key: 'k3', userId: 7, run })
  await tungguSampai(() => reg.get(pertama.job.id, 7)?.status === 'failed')
  const kedua = reg.start({ key: 'k3', userId: 7, run })
  assert.equal(kedua.created, true)
  assert.notEqual(kedua.job.id, pertama.job.id)
  await tungguSampai(() => reg.get(kedua.job.id, 7)?.status === 'done')
  assert.equal(percobaan, 2)
})

test('registry: konkurensi dibatasi, antrean FIFO', async () => {
  const reg = createNexabotSaveJobRegistry({ maxConcurrent: 1 })
  const urutan: string[] = []
  const buatRun = (nama: string) => async () => {
    urutan.push(`mulai:${nama}`)
    await tunggu(15)
    urutan.push(`selesai:${nama}`)
    return { status: 200, body: { ok: true, url: `https://cdn.test/${nama}.mp4` } }
  }
  const a = reg.start({ key: 'ka', userId: 7, run: buatRun('a') })
  const b = reg.start({ key: 'kb', userId: 7, run: buatRun('b') })
  assert.equal(reg.get(a.job.id, 7)?.status, 'running')
  assert.equal(reg.get(b.job.id, 7)?.status, 'queued')
  await tungguSampai(() => reg.get(b.job.id, 7)?.status === 'done')
  assert.deepEqual(urutan, ['mulai:a', 'selesai:a', 'mulai:b', 'selesai:b'])
  assert.equal(reg.get(b.job.id, 7)?.status, 'done')
})

test('registry: hasil kedaluwarsa dibuang sesudah TTL', async () => {
  let sekarang = 1_000_000
  const reg = createNexabotSaveJobRegistry({ ttlMs: 60_000, now: () => sekarang })
  const { job } = reg.start({
    key: 'k4',
    userId: 7,
    run: async () => ({ status: 200, body: { ok: true, url: 'https://cdn.test/d.mp4' } }),
  })
  await tungguSampai(() => reg.get(job.id, 7)?.status === 'done')
  sekarang += 61_000
  assert.equal(reg.get(job.id, 7), null)
})

test('registry: antrean penuh menolak job baru, job lama tetap jalan', async () => {
  const reg = createNexabotSaveJobRegistry({ maxConcurrent: 1, maxEntries: 1 })
  const run = async () => {
    await tunggu(20)
    return { status: 200, body: { ok: true, url: 'https://cdn.test/g.mp4' } }
  }
  const pertama = reg.start({ key: 'k5', userId: 7, run })
  assert.throws(() => reg.start({ key: 'k6', userId: 7, run }), /penuh/)
  // Key yang sama tetap idempoten walau antrean penuh.
  assert.equal(reg.start({ key: 'k5', userId: 7, run }).created, false)
  await tungguSampai(() => reg.get(pertama.job.id, 7)?.status === 'done')
})

function responsJson(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response
}

test('poll klien: processing lalu done mengembalikan data hasil', async () => {
  const antrean = [
    responsJson(200, { ok: true, processing: true, save_status: 'running' }),
    responsJson(200, { ok: true, processing: true, save_status: 'running' }),
    responsJson(200, { ok: true, url: 'https://cdn.test/e.mp4', save_status: 'done' }),
  ]
  const hasil = await pollNexabotSaveStatus('save-1', 'token', {
    fetchImpl: async () => antrean.shift() as Response,
    sleep: async () => {},
  })
  assert.equal(hasil.kind, 'done')
  if (hasil.kind === 'done') assert.equal(hasil.data.url, 'https://cdn.test/e.mp4')
})

test('poll klien: 524/jaringan sesaat ditunggu, bukan menggagalkan simpan', async () => {
  let panggilan = 0
  const hasil = await pollNexabotSaveStatus('save-2', 'token', {
    fetchImpl: async () => {
      panggilan++
      if (panggilan === 1) return responsJson(524, null)
      if (panggilan === 2) throw new Error('network putus')
      return responsJson(200, { ok: true, url: 'https://cdn.test/f.mp4', save_status: 'done' })
    },
    sleep: async () => {},
  })
  assert.equal(hasil.kind, 'done')
  assert.equal(panggilan, 3)
})

test('poll klien: 404 save_job_not_found = server restart, daftar ulang', async () => {
  const hasil = await pollNexabotSaveStatus('save-3', 'token', {
    fetchImpl: async () => responsJson(404, { ok: false, code: 'save_job_not_found', error: 'hilang' }),
    sleep: async () => {},
  })
  assert.equal(hasil.kind, 'restart')
})

test('poll klien: job gagal meneruskan error server', async () => {
  const hasil = await pollNexabotSaveStatus('save-4', 'token', {
    fetchImpl: async () =>
      responsJson(502, { ok: false, error: 'ARKX Nxbot menolak unduhan: HTTP 404', save_status: 'failed' }),
    sleep: async () => {},
  })
  assert.equal(hasil.kind, 'failed')
  if (hasil.kind === 'failed') assert.match(hasil.error, /menolak unduhan/)
})

test('segel sumber: /save menjawab 202 job latar + route /save-status, klien polling', () => {
  const route = readFileSync(new URL('../server/routes/nexabot.ts', import.meta.url), 'utf8')
  assert.ok(route.includes('nexabotSaveJobs.start({'), 'simpan didaftarkan sebagai job latar')
  assert.ok(route.includes('res.status(202).json({'), 'POST /save menjawab 202 seketika')
  assert.ok(route.includes("router.get('/save-status/:id', authenticateToken"), 'route status terikat login')
  assert.ok(route.includes('prosesSimpanHasilJob(snapshotReq, auth, userId, jobId, upstreamUrl, opts,'))
  assert.ok(route.includes('unduhParalelBilaBisa({'), 'unduh hasil Range paralel bila upstream mendukung')
  assert.ok(route.includes('timing_ms: timingMs'), 'rincian timing tahap simpan dilaporkan')
  assert.ok(route.includes("stage: job.stage"), 'tahap simpan terlihat polling UI')
  const klien = readFileSync(new URL('../src/lib/nexabot.ts', import.meta.url), 'utf8')
  assert.ok(klien.includes('pollNexabotSaveStatus(String(data.save_id), appToken'), 'klien polling sesudah 202')
  assert.ok(klien.includes('/save-status/${encodeURIComponent(saveId)}'), 'klien menembak endpoint status')
})
