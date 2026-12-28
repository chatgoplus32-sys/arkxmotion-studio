// Klien frontend untuk antrean orchestrator Nexabot.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

const originalFetch = globalThis.fetch
after(() => { globalThis.fetch = originalFetch })

const calls: { url: string; init: any }[] = []
let responder: (url: string, init: any) => Response = () => new Response('{}', { status: 200 })

globalThis.fetch = async (url: any, init: any) => {
  calls.push({ url: String(url), init })
  return responder(String(url), init)
}

const client = await import('../src/lib/nexabotOrchestrator.js')

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

test('capability dibaca publik; 503 berarti orchestrator tidak tersedia', async () => {
  responder = () => json({ orchestrator: true })
  assert.equal(await client.fetchOrchestratorCapability(), true)

  responder = () => json({ error: 'Orkestrator multi-session belum aktif.' }, 503)
  const hasil = await client.enqueueOrchestratorJob('tok', { model: 'omni_flash', payload: { prompt: 'x' } })
  assert.equal(hasil, null, '503 → null supaya halaman bisa fallback ke relay lama')
})

test('enqueue mengirim model+payload dan mengembalikan jobId', async () => {
  responder = () => json({ ok: true, jobId: 42, created: true }, 201)
  const hasil = await client.enqueueOrchestratorJob('tok', { model: 'omni_flash', payload: { prompt: 'kucing' } })
  assert.deepEqual(hasil, { jobId: 42, created: true })
  const sent = calls.at(-1)!
  assert.ok(sent.url.endsWith('/api/nexabot/activity'))
  assert.equal(sent.init.headers.Authorization, 'Bearer tok')
  assert.equal(JSON.parse(sent.init.body).model, 'omni_flash')
})

test('menunggu job: polling sampai COMPLETED lalu mengembalikan resultUrl', async () => {
  let poll = 0
  responder = () => {
    poll++
    return json({
      job: {
        id: 7,
        model: 'omni_flash',
        queueStatus: poll < 3 ? (poll === 1 ? 'QUEUED' : 'PROCESSING') : 'COMPLETED',
        resultUrl: poll < 3 ? '' : 'https://cdn.example/hasil.mp4',
        errorMessage: '',
        createdAt: 1, startedAt: 2, completedAt: 3,
      },
    })
  }
  const progress: string[] = []
  const url = await client.waitForOrchestratorJob('tok', 7, {
    intervalMs: 1,
    onProgress: (job: any) => progress.push(job.queueStatus),
  })
  assert.equal(url, 'https://cdn.example/hasil.mp4')
  assert.ok(progress.includes('PROCESSING'))
})

test('502 saat polling ditunggu, bukan menggagalkan job', async () => {
  let attempt = 0
  responder = () => {
    attempt++
    if (attempt <= 2) return new Response('<html>bad gateway</html>', { status: 502 })
    return json({ job: { id: 5, model: 'omni_flash', queueStatus: 'COMPLETED', resultUrl: 'https://cdn.example/a.mp4', errorMessage: '', createdAt: 1 } })
  }
  const url = await client.waitForOrchestratorJob('tok', 5, { intervalMs: 1 })
  assert.equal(url, 'https://cdn.example/a.mp4')
  assert.equal(attempt, 3)
})

test('job FAILED melempar pesan server', async () => {
  responder = () => json({ job: { id: 8, model: 'omni_flash', queueStatus: 'FAILED', resultUrl: '', errorMessage: 'saldo tidak cukup', createdAt: 1 } })
  await assert.rejects(() => client.waitForOrchestratorJob('tok', 8, { intervalMs: 1 }), /saldo tidak cukup/)
})

test('job FAILED karena tiket sudah direfund → pesan jelas, bukan "session error"', async () => {
  responder = () => json({ job: { id: 9, model: 'extend', queueStatus: 'FAILED', resultUrl: '', errorMessage: 'session error: Error: Tiket pembayaran sudah tidak berlaku (generate dibatalkan/direfund).', createdAt: 1 } })
  await assert.rejects(
    () => client.waitForOrchestratorJob('tok', 9, { intervalMs: 1 }),
    /sudah dikembalikan \(refund\) sebelum dikirim ke ARKX Nxbot, jadi tidak ada potongan saldo/,
  )
})

test('runOrchestratedNexabotJob: fallback saat 503, lalu onEnqueued sekali saat job dibuat', async () => {
  responder = () => json({ error: 'off' }, 503)
  let enqueued = 0
  const kosong = await client.runOrchestratedNexabotJob({
    token: 'tok', model: 'music', payload: {}, chargeUsageId: 1, onEnqueued: () => enqueued++,
  })
  assert.equal(kosong, null)
  assert.equal(enqueued, 0, 'tidak ada job → halaman tetap boleh fallback')

  responder = (url) => url.endsWith('/api/nexabot/activity')
    ? json({ jobId: 77, created: true }, 201)
    : json({ job: { id: 77, model: 'music', queueStatus: 'COMPLETED', resultUrl: 'https://cdn.example/r.mp4', errorMessage: '', createdAt: 1, startedAt: 2, completedAt: 3 } })
  const url = await client.runOrchestratedNexabotJob({
    token: 'tok', model: 'music', payload: { mode: 'music' }, chargeUsageId: 1, onEnqueued: () => enqueued++,
  })
  assert.equal(url, 'https://cdn.example/r.mp4')
  assert.equal(enqueued, 1)
})

test('enqueue ditolak validasi (400/422): error membawa status dan ditandai jangan fallback', async () => {
  for (const status of [400, 422]) {
    responder = () => json({ error: 'prompt wajib diisi untuk omni_flash (maks 10000 karakter).' }, status)
    await assert.rejects(
      () => client.enqueueOrchestratorJob('tok', { model: 'nb:extend', payload: { mode: 'extend', prompt: '' } }),
      (error: any) => {
        assert.equal(error.status, status, 'status HTTP harus ikut di error enqueue')
        assert.equal(error.name, 'OrchestratorHttpError')
        assert.match(error.message, /prompt wajib diisi/)
        assert.equal(client.isOrchestratorEnqueueValidationError(error), true)
        return true
      },
    )
  }
  // runOrchestratedNexabotJob meneruskan penolakan itu (bukan null/fallback)
  // dan onEnqueued tidak dipanggil: tiket saldo tetap dipegang halaman.
  responder = () => json({ error: 'payload tidak valid' }, 400)
  let enqueued = 0
  await assert.rejects(
    () => client.runOrchestratedNexabotJob({
      token: 'tok', model: 'nb:extend', payload: {}, chargeUsageId: 1, onEnqueued: () => enqueued++,
    }),
    (error: any) => client.isOrchestratorEnqueueValidationError(error),
  )
  assert.equal(enqueued, 0)
})

test('enqueue gagal transient (500/jaringan): status terbawa, bukan error validasi', async () => {
  responder = () => json({ error: 'server sibuk' }, 500)
  await assert.rejects(
    () => client.enqueueOrchestratorJob('tok', { model: 'music', payload: {} }),
    (error: any) => {
      assert.equal(error.status, 500)
      assert.equal(client.isOrchestratorEnqueueValidationError(error), false, '500 tetap boleh fallback relay lama')
      return true
    },
  )

  const fetchMock = globalThis.fetch
  globalThis.fetch = (async () => { throw new TypeError('Failed to fetch') }) as typeof fetch
  try {
    await assert.rejects(
      () => client.enqueueOrchestratorJob('tok', { model: 'music', payload: {} }),
      (error: any) => {
        assert.equal(error.status, 0, 'gagal jaringan = status 0')
        assert.equal(client.isOrchestratorEnqueueValidationError(error), false)
        return true
      },
    )
  } finally {
    globalThis.fetch = fetchMock
  }
})

test('cancel hanya mengirim POST ke job sendiri', async () => {
  responder = () => json({ ok: true })
  assert.equal(await client.cancelOrchestratorJob('tok', 9), true)
  const sent = calls.at(-1)!
  assert.ok(sent.url.endsWith('/api/nexabot/activity/9/cancel'))
  assert.equal(sent.init.method, 'POST')
})

test('admin tanpa tiket tetap masuk antrean server (tercatat activity)', async () => {
  responder = (url) => url.endsWith('/api/nexabot/activity')
    ? json({ jobId: 88, created: true }, 201)
    : json({ job: { id: 88, model: 'omni_flash', queueStatus: 'COMPLETED', resultUrl: 'https://cdn.example/admin.mp4', errorMessage: '', createdAt: 1, startedAt: 2, completedAt: 3 } })
  let enqueued = 0
  const url = await client.runOrchestratedNexabotJob({
    token: 'tok', model: 'omni_flash', payload: { prompt: 'admin' },
    chargeUsageId: null, isAdmin: true,
    onEnqueued: () => { enqueued++ },
  })
  assert.equal(url, 'https://cdn.example/admin.mp4')
  assert.equal(enqueued, 1)
  const sent = calls.filter((c) => c.url.endsWith('/api/nexabot/activity')).at(-1)!
  assert.equal(JSON.parse(sent.init.body).chargeUsageId, undefined, 'admin tanpa tiket saldo')
})
