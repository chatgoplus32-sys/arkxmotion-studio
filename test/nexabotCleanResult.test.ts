// ─── Jaminan hasil ARKX Nxbot bersih dari watermark ─────────────────────────
//
// Hasil generate ARKX Nxbot tidak boleh sampai ke member berwatermark:
//  1. Bila server sudah membersihkan (`watermarkApplied`) → URL apa adanya.
//  2. Bila server gagal membersihkan → bersihkan di browser (clean) lalu
//     unggah permanen (upload); URL hasil bersih yang dikembalikan.
//  3. Gagal bersih total → URL asli tetap dikembalikan (hasil tidak hilang)
//     dengan notice yang jelas; untuk URL permanen tidak diunggah ulang,
//     untuk URL sementara (blob:) video asli tetap diunggah agar permanen.
//  4. Non-video (musik/gambar) tidak disentuh sama sekali.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureNexabotResultCleaned } from '../src/lib/nexabot.js'

const URL_ASAL = 'https://cdn.test/hasil/job-1.mp4'
const URL_BERSIH = 'https://cdn.test/bersih/job-1.mp4'

function depsDasar() {
  const calls = { fetch: 0, clean: 0, upload: 0 }
  const deps = {
    fetchBlob: async (_url: string) => {
      calls.fetch++
      return new Blob(['video-kotor'], { type: 'video/mp4' })
    },
    clean: async (blob: Blob) => {
      calls.clean++
      return { blob: new Blob(['video-bersih'], { type: 'video/mp4' }), via: 'gemini-exact', frames: 42 }
    },
    upload: async (_blob: Blob) => {
      calls.upload++
      return { ok: true, url: URL_BERSIH }
    },
  }
  return { calls, deps }
}

test('sudah dibersihkan server: URL apa adanya, deps tidak dipanggil', async () => {
  const { calls, deps } = depsDasar()
  const url = await ensureNexabotResultCleaned({
    url: URL_ASAL, watermarkApplied: true, jobId: 'job-1', deps,
  })
  assert.equal(url, URL_ASAL)
  assert.deepEqual(calls, { fetch: 0, clean: 0, upload: 0 })
})

test('server gagal membersihkan: dibersihkan di browser lalu diunggah permanen', async () => {
  const { calls, deps } = depsDasar()
  const notices: string[] = []
  const url = await ensureNexabotResultCleaned({
    url: URL_ASAL, watermarkApplied: false, jobId: 'job-1', fileName: 'job-1.mp4',
    onNotice: (m) => notices.push(m), deps,
  })
  assert.equal(url, URL_BERSIH)
  assert.deepEqual(calls, { fetch: 1, clean: 1, upload: 1 })
  assert.ok(notices.some((n) => /Watermark dibersihkan/.test(n)), notices.join(' | '))
})

test('bersih gagal + URL permanen: URL asli dikembalikan, tidak diunggah ulang', async () => {
  const notices: string[] = []
  let uploadCalls = 0
  const url = await ensureNexabotResultCleaned({
    url: URL_ASAL, jobId: 'job-1', permanent: true,
    onNotice: (m) => notices.push(m),
    deps: {
      fetchBlob: async () => new Blob(['x'], { type: 'video/mp4' }),
      clean: async () => { throw new Error('mesin menolak frame') },
      upload: async () => { uploadCalls++; return { ok: true, url: URL_BERSIH } },
    },
  })
  assert.equal(url, URL_ASAL)
  assert.equal(uploadCalls, 0)
  assert.ok(notices.some((n) => /Pembersihan watermark gagal/.test(n)), notices.join(' | '))
})

test('bersih gagal + URL sementara: video asli tetap diunggah permanen', async () => {
  let uploadedType = ''
  const url = await ensureNexabotResultCleaned({
    url: 'blob:job-2', jobId: 'job-2',
    deps: {
      fetchBlob: async () => new Blob(['asli'], { type: 'video/mp4' }),
      clean: async () => { throw new Error('gagal') },
      upload: async (blob) => { uploadedType = blob.type; return { ok: true, url: URL_BERSIH } },
    },
  })
  assert.equal(url, URL_BERSIH)
  assert.equal(uploadedType, 'video/mp4')
})

test('unduh hasil gagal: URL asli dikembalikan dengan notice, bukan throw', async () => {
  const notices: string[] = []
  const url = await ensureNexabotResultCleaned({
    url: URL_ASAL, jobId: 'job-1',
    onNotice: (m) => notices.push(m),
    deps: {
      fetchBlob: async () => { throw new Error('HTTP 404') },
      clean: async (b) => ({ blob: b, via: 'seam-area', frames: 1 }),
      upload: async () => ({ ok: true, url: URL_BERSIH }),
    },
  })
  assert.equal(url, URL_ASAL)
  assert.ok(notices.some((n) => /Gagal mengambil hasil/.test(n)), notices.join(' | '))
})

test('non-video tidak disentuh helper', async () => {
  const { calls, deps } = depsDasar()
  const url = await ensureNexabotResultCleaned({
    url: 'https://cdn.test/audio/track.mp3', jobId: 'job-9', fileName: 'track.mp3', deps,
  })
  assert.equal(url, 'https://cdn.test/audio/track.mp3')
  assert.deepEqual(calls, { fetch: 0, clean: 0, upload: 0 })
})
