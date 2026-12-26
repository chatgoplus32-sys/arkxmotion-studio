// ─── Test ketahanan submit/poll NexaBot (fetch di-stub) ─────────────────────
// Meniru kejadian nyata dari log browser:
//   /api/public/nexabot/credit & /job/:id → 504 (upstream menggantung >20s),
//   /api/public/nexabot/generate          → 429 (rate limit).
// Dulu satu 504 di tengah polling langsung menggagalkan job yang statusnya
// masih `queued` di NexaBot. Test ini mengunci perilaku baru: transient
// ditunggu lalu dicoba lagi, sedangkan 4xx asli tetap gagal cepat.
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { pollNexabotJob, submitNexabot } from '../src/lib/nexabot.js'

const originalFetch = globalThis.fetch
const AUTH = { cookies: 'session=abc' }
/** Jeda kecil sekali supaya test tidak benar-benar menunggu detik-an. */
const FAST = { baseMs: 1, maxMs: 1, jitter: 0 }

let calls: string[] = []
let queue: Array<() => Response> = []

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

test('submitNexabot mengirim resolution di body (mode video)', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-res', status: 'queued' })
  }) as typeof fetch
  try {
    const r = await submitNexabot({ mode: 't2v', prompt: 'drone shot', resolution: 1080 }, AUTH, FAST)
    assert.equal(r.ok, true)
    const body = JSON.parse(sentBody)
    assert.equal(body.resolution, 1080)
    assert.equal(body.mode, 't2v')
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('submitNexabot: resolution TIDAK dikirim untuk mode non-video (img)', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-img', status: 'queued' })
  }) as typeof fetch
  try {
    await submitNexabot({ mode: 'img', prompt: 'kucing', resolution: 1080 }, AUTH, FAST)
    const body = JSON.parse(sentBody)
    assert.equal(body.resolution, undefined)
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('submitNexabot mengirim duration di body (mode Google Vids t2v/sfv/i2v/extend)', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-dur', status: 'queued' })
  }) as typeof fetch
  try {
    const r = await submitNexabot({ mode: 't2v', prompt: 'drone shot', duration: 15 }, AUTH, FAST)
    assert.equal(r.ok, true)
    const body = JSON.parse(sentBody)
    assert.equal(body.duration, 15)
    assert.equal(body.mode, 't2v')
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('submitNexabot: duration di-clamp ke rentang docs (1–60)', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-dur2', status: 'queued' })
  }) as typeof fetch
  try {
    await submitNexabot({ mode: 'sfv', prompt: 'animasikan', duration: 90 }, AUTH, FAST)
    assert.equal(JSON.parse(sentBody).duration, 60)
    await submitNexabot({ mode: 'i2v', prompt: 'animasikan', duration: 0 }, AUTH, FAST)
    assert.equal(JSON.parse(sentBody).duration, 1)
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('submitNexabot: duration TIDAK dikirim untuk r2v & mode non-video', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-nodur', status: 'queued' })
  }) as typeof fetch
  try {
    // r2v mengikuti durasi video sumber — duration diabaikan, media[0]
    // video + media[1] gambar opsional walau masukan terbalik.
    await submitNexabot({
      mode: 'r2v',
      prompt: 'buat versi baru',
      duration: 15,
      ratio: 2,
      resolution: 1080,
      media: ['data:image/png;base64,AAA', 'data:video/mp4;base64,AAAA'],
    }, AUTH, FAST)
    const r2vBody = JSON.parse(sentBody)
    assert.equal(r2vBody.duration, undefined)
    assert.deepEqual(r2vBody.media, ['data:video/mp4;base64,AAAA', 'data:image/png;base64,AAA'])
    assert.equal(r2vBody.ratio, 2)
    assert.equal(r2vBody.resolution, 1080)
    await submitNexabot({ mode: 'img', prompt: 'kucing', duration: 15 }, AUTH, FAST)
    assert.equal(JSON.parse(sentBody).duration, undefined)
  } finally {
    globalThis.fetch = prevFetch
  }
})

const QUEUED_JOB = { ok: true, job: { id: 'job-1', status: 'queued', mode: 'sfv', prompt: 'animasikan' } }
const DONE_JOB = { ok: true, job: { id: 'job-1', status: 'done', mode: 'sfv', prompt: 'animasikan' } }

/** Respons yang selalu sama (mis. 504 terus-menerus). */
function always(factory: () => Response) {
  queue.push(factory, factory, factory, factory, factory, factory, factory, factory, factory, factory, factory, factory, factory, factory, factory, factory)
}

beforeEach(() => {
  calls = []
  queue = []
  globalThis.fetch = (async (input: any) => {
    calls.push(String(input))
    const next = queue.shift()
    if (!next) throw new Error(`fetch dipanggil ke-${calls.length} tanpa respons yang disiapkan`)
    return next()
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

// ── Poll: transient tidak menggagalkan job ─────────────────────────────────

test('poll: 504 lalu selesai → job tetap dianggap berjalan', async () => {
  queue.push(
    () => jsonResponse({ ok: false, error: 'NexaBot timeout — server mereka tidak merespons' }, 504),
    () => jsonResponse(QUEUED_JOB),
    () => jsonResponse(DONE_JOB),
  )

  const job = await pollNexabotJob('job-1', AUTH, undefined, FAST)

  assert.equal(job.status, 'done')
  assert.equal(calls.length, 3, '504 harus dicoba ulang, bukan langsung gagal')
})

test('poll: 429 + Retry-After dihormati (jeda dari upstream tetap dibatasi)', async () => {
  queue.push(
    () => jsonResponse({ ok: false, error: 'rate limit' }, 429, { 'Retry-After': '0' }),
    () => jsonResponse(DONE_JOB),
  )
  const retries: { status: number | null; delayMs: number }[] = []

  const job = await pollNexabotJob('job-1', AUTH, undefined, {
    ...FAST,
    onRetry: (info) => retries.push({ status: info.status, delayMs: info.delayMs }),
  })

  assert.equal(job.status, 'done')
  assert.equal(retries.length, 1)
  assert.equal(retries[0].status, 429)
  assert.equal(retries[0].delayMs, 0, 'Retry-After: 0 → langsung coba lagi')
})

test('poll: koneksi putus (fetch throw) juga transient', async () => {
  queue.push(
    () => { throw new TypeError('Failed to fetch') },
    () => jsonResponse(DONE_JOB),
  )

  const job = await pollNexabotJob('job-1', AUTH, undefined, FAST)
  assert.equal(job.status, 'done')
  assert.equal(calls.length, 2)
})

test('poll: 504 terus-menerus menyerah dengan pesan yang jelas (bukan menggantung)', async () => {
  always(() => jsonResponse({ ok: false, error: 'timeout' }, 504))

  await assert.rejects(
    () => pollNexabotJob('job-1', AUTH, undefined, FAST),
    /ARKX Nxbot tidak merespons \(12 percobaan berturut-turut gagal\)/,
  )
  assert.equal(calls.length, 12, 'berhenti setelah 12 kegagalan berturut-turut')
})

test('poll: tahap sama terus tanpa kemajuan → berhenti sebagai macet (bukan menunggu upstream ±24 menit)', async () => {
  const stuck = () => jsonResponse({ ok: true, job: { id: 'job-stuck', status: 'processing', stage: 'submitting', progress: 'Submitting to model…', mode: 'i2v' } })
  for (let i = 0; i < 200; i++) queue.push(stuck)

  await assert.rejects(
    () => pollNexabotJob('job-stuck', AUTH, undefined, { ...FAST, stuckMs: 40 }),
    /masih memproses di tahap "Submitting to model…"/,
  )
  assert.ok(calls.length < 200, 'harus berhenti jauh sebelum antrean respons habis')
})

test('poll: progres berubah terus (mis. persen naik) me-reset deteksi macet sampai done', async () => {
  for (let p = 1; p <= 30; p++) {
    queue.push(() => jsonResponse({ ok: true, job: { id: 'job-1', status: 'processing', stage: 'processing', progress: `Processing model… ${p * 3}%`, mode: 'sfv' } }))
  }
  queue.push(() => jsonResponse(DONE_JOB))

  const job = await pollNexabotJob('job-1', AUTH, undefined, { ...FAST, stuckMs: 40 })
  assert.equal(job.status, 'done')
})

test('poll: siklus teks submit upstream (Trying↔Submitting↔Waking) terdeteksi macet', async () => {
  // Kasus nyata 21 Des 2026 (NexaVids): teks berganti terus antar-tahap
  // pengiriman tanpa pernah masuk render selama 41 menit. Deteksi lama
  // (kunci teks persis) tidak menangkap ini karena teks selalu berubah.
  const texts = ['Trying to submit...', 'Submitting to NexaVids...', 'Waking account VM...', 'Server busy — auto retrying...', 'Trying to submit (retry 2)...']
  for (let i = 0; i < 200; i++) {
    const t = texts[i % texts.length]!
    queue.push(() => jsonResponse({ ok: true, job: { id: 'job-loop', status: 'processing', stage: 'submitting', progress: t, mode: 'i2v' } }))
  }

  await assert.rejects(
    () => pollNexabotJob('job-loop', AUTH, undefined, { ...FAST, stuckMs: 40 }),
    /masih memproses di tahap/,
  )
  assert.ok(calls.length < 200, 'harus berhenti jauh sebelum antrean respons habis')
})

test('poll: render mundur ke submit/waking berulang kali → berhenti sebagai berputar mengulang (kasus nyata 22 Des 2026)', async () => {
  // NexaVids i2v 30s nyata: Processing model ↔ Waking account VM /
  // Submitting to NexaVids berputar 4× ±11 menit sampai upstream membunuh
  // job ("Generation took too long"). Timer macet selalu ter-reset oleh
  // teks "Processing model", jadi pola ini butuh deteksi regresi sendiri:
  // sudah pernah render, lalu mundur ke submit-loop = 1 regresi.
  const render = () => jsonResponse({ ok: true, job: { id: 'job-cycle', status: 'processing', stage: 'processing', progress: 'Processing model…', mode: 'i2v' } })
  const waking = () => jsonResponse({ ok: true, job: { id: 'job-cycle', status: 'processing', stage: 'waking_vm', progress: 'Waking account VM...', mode: 'i2v' } })
  const submitting = () => jsonResponse({ ok: true, job: { id: 'job-cycle', status: 'processing', stage: 'submitting', progress: 'Submitting to NexaVids...', mode: 'i2v' } })
  for (let r = 0; r < 6; r++) {
    for (let i = 0; i < 6; i++) queue.push(render)
    for (let i = 0; i < 3; i++) queue.push(r % 2 ? submitting : waking)
  }

  await assert.rejects(
    () => pollNexabotJob('job-cycle', AUTH, undefined, { ...FAST }),
    /berputar mengulang submit\/render 3×/,
  )
  assert.ok(calls.length < 54, 'harus berhenti jauh sebelum antrean pola habis (54 respons)')
})

test('poll: satu regresi render sesekali tidak menggagalkan job yang akhirnya selesai', async () => {
  const render = () => jsonResponse({ ok: true, job: { id: 'job-1', status: 'processing', stage: 'processing', progress: 'Processing model…', mode: 'i2v' } })
  const waking = () => jsonResponse({ ok: true, job: { id: 'job-1', status: 'processing', stage: 'waking_vm', progress: 'Waking account VM...', mode: 'i2v' } })
  for (let i = 0; i < 5; i++) queue.push(render)
  for (let i = 0; i < 2; i++) queue.push(waking)
  for (let i = 0; i < 5; i++) queue.push(render)
  queue.push(() => jsonResponse(DONE_JOB))

  const job = await pollNexabotJob('job-1', AUTH, undefined, { ...FAST })
  assert.equal(job.status, 'done')
})

test('poll: batas waktu total juga ditegakkan pada respons sukses (200 processing)', async () => {
  always(() => jsonResponse({ ok: true, job: { id: 'job-1', status: 'processing', stage: 'processing', progress: 'Processing model… 10%', mode: 'sfv' } }))

  await assert.rejects(
    () => pollNexabotJob('job-1', AUTH, undefined, { ...FAST, maxTotalMs: 0 }),
    /polling timeout/,
  )
  assert.equal(calls.length, 1)
})

test('poll: batas waktu total dihormati', async () => {
  always(() => jsonResponse({ ok: false, error: 'timeout' }, 504))

  await assert.rejects(
    () => pollNexabotJob('job-1', AUTH, undefined, { ...FAST, maxTotalMs: -1 }),
    /polling timeout/,
  )
  assert.equal(calls.length, 1)
})

// ── Poll: yang memang fatal harus tetap fatal ──────────────────────────────

test('poll: 404 → job tidak ditemukan (gagal cepat, tidak diulang)', async () => {
  queue.push(() => jsonResponse({ ok: false, error: 'not found' }, 404))

  await assert.rejects(() => pollNexabotJob('job-1', AUTH, undefined, FAST), /tidak ditemukan/)
  assert.equal(calls.length, 1)
})

test('poll: 401/403 → pesan sesi kedaluwarsa (agar fallback ke API key jalan)', async () => {
  queue.push(() => jsonResponse({ ok: false, error: 'unauthorized' }, 403))

  await assert.rejects(() => pollNexabotJob('job-1', AUTH, undefined, FAST), /session cookie kedaluwarsa/)
  assert.equal(calls.length, 1)
})

test('poll: halaman HTML (cookie mati) tetap fatal, bukan diulang', async () => {
  queue.push(() => new Response('<!DOCTYPE html><html>login</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))

  await assert.rejects(() => pollNexabotJob('job-1', AUTH, undefined, FAST), /bukan JSON/)
  assert.equal(calls.length, 1)
})

test('poll: status failed dari upstream → error job gagal', async () => {
  queue.push(() => jsonResponse({ ok: true, job: { id: 'job-1', status: 'failed', mode: 'sfv', prompt: 'x', error: 'prompt ditolak' } }))

  await assert.rejects(() => pollNexabotJob('job-1', AUTH, undefined, FAST), /prompt ditolak/)
})

test('poll: ditolak filter keamanan → keterangan Indonesia + info refund', async () => {
  queue.push(() => jsonResponse({
    ok: true,
    job: { id: 'job-1', status: 'failed', mode: 'extend', prompt: 'x', error: 'Content was rejected by the safety filter. The prompt and/or photo/video was considered to contain disallowed elements. Credits are refunded automatically' },
  }))
  await assert.rejects(
    () => pollNexabotJob('job-1', AUTH, undefined, FAST),
    /ditolak filter keamanan upstream.*dikembalikan otomatis/,
  )
})

test('poll: gagal render dengan kredit direfund → keterangan Indonesia yang bisa ditindak', async () => {
  queue.push(() => jsonResponse({
    ok: true,
    job: { id: 'job-1', status: 'failed', mode: 'i2v', prompt: 'x', error: 'Seedance 2.5 Flash generation failed. Your Premium Credit has been refunded' },
  }))

  await assert.rejects(
    () => pollNexabotJob('job-1', AUTH, undefined, FAST),
    /render gagal di upstream dan kredit Premium sudah dikembalikan otomatis/,
  )
})

// ── Submit: 429 diulang, tapi 5xx TIDAK (hindari job ganda) ────────────────

test('submit: 429 lalu sukses → job dibuat sekali, retry dilaporkan', async () => {
  queue.push(
    () => jsonResponse({ ok: false, error: 'rate limit' }, 429, { 'Retry-After': '0' }),
    () => jsonResponse({ ok: true, job_id: 'job-9', status: 'queued', credit_cost: 0 }),
  )
  const retries: (number | null)[] = []

  const result = await submitNexabot({ mode: 'sfv', prompt: 'animasikan' }, AUTH, {
    ...FAST,
    maxAttempts: 3,
    onRetry: (info) => retries.push(info.status),
  })

  assert.equal(result.jobId, 'job-9')
  assert.equal(calls.length, 2)
  assert.deepEqual(retries, [429])
})

test('submit: 429 terus-menerus berhenti dengan pesan rate limit yang ramah', async () => {
  queue.push(
    () => jsonResponse({ ok: false, error: 'rate limit' }, 429),
    () => jsonResponse({ ok: false, error: 'rate limit' }, 429),
  )

  await assert.rejects(
    () => submitNexabot({ mode: 'sfv', prompt: 'x' }, AUTH, { ...FAST, maxAttempts: 2 }),
    /rate limit/i,
  )
  assert.equal(calls.length, 2, 'tidak boleh mencoba tanpa batas')
})

test('submit: 503 tidak diulang (job mungkin sudah terbentuk upstream)', async () => {
  queue.push(() => jsonResponse({ ok: false, error: 'unavailable' }, 503))

  await assert.rejects(
    () => submitNexabot({ mode: 'sfv', prompt: 'x' }, AUTH, { ...FAST, maxAttempts: 3 }),
    /HTTP 503/,
  )
  assert.equal(calls.length, 1)
})

test('submit: 401 → sesi kedaluwarsa tanpa retry', async () => {
  queue.push(() => jsonResponse({ ok: false, error: 'unauthorized' }, 401))

  await assert.rejects(
    () => submitNexabot({ mode: 'sfv', prompt: 'x' }, AUTH, { ...FAST, maxAttempts: 3 }),
    /session cookie kedaluwarsa/,
  )
  assert.equal(calls.length, 1)
})

test('submit: 402 → kredit tidak cukup', async () => {
  queue.push(() => jsonResponse({ ok: false, error: 'insufficient' }, 402))

  await assert.rejects(() => submitNexabot({ mode: 't2v', prompt: 'x' }, AUTH, FAST), /Kredit tidak cukup/)
})

test('poll: Trying to submit -> Submitting to NexaVids adalah kemajuan, timer macet reset (kasus 25 Des 2026)', async () => {
  // Job nyata: Trying 151s lalu Submitting, masih jalan di web Nexabot,
  // tapi dinyatakan error di 304s. Transisi maju harus me-reset timer.
  for (let i = 0; i < 15; i++) queue.push(() => jsonResponse({ ok: true, job: { id: 'job-maju', status: 'processing', stage: 'submitting', progress: 'Trying to submit...', mode: 'i2v' } }))
  for (let i = 0; i < 15; i++) queue.push(() => jsonResponse({ ok: true, job: { id: 'job-maju', status: 'processing', stage: 'submitting', progress: 'Submitting to NexaVids...', mode: 'i2v' } }))
  queue.push(() => jsonResponse(DONE_JOB))
  const job = await pollNexabotJob('job-maju', AUTH, undefined, { ...FAST, stuckMs: 60 })
  assert.equal(job.status, 'done')
})
