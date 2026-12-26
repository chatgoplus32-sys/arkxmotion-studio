// ─── Test proxy NexaBot lokal (Express) lewat HTTP sungguhan ────────────────
// Menguji efek yang dilihat klien: 504 pada /credit dan /job/:id dulu muncul
// walau upstream hanya hiccup sekali. Sekarang percobaan pertama yang timeout
// diulang di sisi proxy, sehingga klien menerima jawaban asli — sementara
// /submit & /generate tetap SEKALI jalan supaya job/kredit tidak ganda.
//
// Upstream di-stub lewat globalThis.fetch; jeda retry dikecilkan via env
// NEXABOT_PROXY_RETRY_* supaya test tidak menunggu setengah detik.
import { bersihkanTempDb, TEST_DB_PATH } from './helpers/tempDb.js'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'

// JWT app untuk test yang memakai pool server (hanya member login yang boleh).
process.env.JWT_SECRET = 'uji-rahasia-image-key-20261208'
const JWT_SECRET = process.env.JWT_SECRET as string

const requireRepo = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

/** Tulis langsung ke DB test (dipakai untuk menyusun pool server). */
function jalankanSql(sql: string, ...args: unknown[]) {
  const db = new Database(TEST_DB_PATH)
  try {
    return db.prepare(sql).run(...args)
  } finally {
    db.close()
  }
}
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import express from 'express'
import nexabotRoutes from '../server/routes/nexabot.js'
import { NEXABOT_PROXY_POLICY, resetNexabotLaneJobs } from '../shared/nexabotProxy.js'

const originalFetch = globalThis.fetch

function timeoutError() {
  const err: any = new Error('The operation was aborted due to timeout')
  err.name = 'TimeoutError'
  return err
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}

let calls: string[] = []
let bodies: any[] = []
let queue: Array<() => Response> = []

const app = express()
app.use(express.json())
app.use('/api/public/nexabot', nexabotRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  process.env.NEXABOT_PROXY_RETRY_BASE_MS = '1'
  process.env.NEXABOT_PROXY_RETRY_MAX_MS = '1'
  // Retry-After upstream tetap DITERUSKAN ke klien, tapi proxy tidak ikut
  // menunggu 7 detik di dalam test.
  process.env.NEXABOT_PROXY_RETRY_MAX_RETRY_AFTER_MS = '1'

  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

beforeEach(() => {
  calls = []
  bodies = []
  queue = []
  globalThis.fetch = (async (input: any, init?: any) => {
    calls.push(String(input))
    if (!init?.body) bodies.push(null)
    else if (typeof init.body === 'string') {
      try { bodies.push(JSON.parse(init.body)) } catch { bodies.push(init.body) }
    } else if (init.body instanceof Uint8Array) bodies.push(Buffer.from(init.body).toString('latin1'))
    else bodies.push(init.body)
    const next = queue.shift()
    if (!next) throw new Error(`fetch dipanggil ke-${calls.length} tanpa langkah berikutnya`)
    return next()
  }) as typeof fetch
})

after(async () => {
  globalThis.fetch = originalFetch
  delete process.env.NEXABOT_PROXY_RETRY_BASE_MS
  delete process.env.NEXABOT_PROXY_RETRY_MAX_MS
  delete process.env.NEXABOT_PROXY_RETRY_MAX_RETRY_AFTER_MS
  await new Promise((resolve) => server.close(resolve))
  bersihkanTempDb()
})

// Klien test memakai fetch ASLI yang disimpan di awal — globalThis.fetch sudah
// diganti stub untuk meniru upstream, jadi jangan dipakai dari sisi test.
async function get(path: string, headers: Record<string, string> = {}) {
  const res = await originalFetch(`${base}${path}`, { headers })
  const text = await res.text()
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : undefined }
}

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  // Kunci job per-lane proses-wide: file ini menguji timeout/retry proxy, bukan
  // penjadwalan akun, jadi tiap POST mulai dari lane bersih.
  resetNexabotLaneJobs()
  const res = await originalFetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : undefined }
}

test('/credit: satu timeout lalu sukses → klien tidak pernah melihat 504', async () => {
  queue.push(
    () => { throw timeoutError() },
    () => jsonResponse({ ok: true, credit: 4.75, credit_cost: 0.15 }),
  )

  const res = await get('/api/public/nexabot/credit', { 'X-Api-Key': 'nxb_test' })

  assert.equal(res.status, 200)
  assert.equal(res.body.credit, 4.75)
  assert.equal(calls.length, 2, 'percobaan kedua dijalankan proxy, bukan klien')
})

test('/credit: upstream benar-benar mati → 504 dengan pesan yang menyebut jenis request & percobaan', async () => {
  const policy = NEXABOT_PROXY_POLICY.credit
  for (let i = 0; i < policy.attempts + 2; i++) queue.push(() => { throw timeoutError() })

  const res = await get('/api/public/nexabot/credit', { 'X-Api-Key': 'nxb_test' })

  assert.equal(res.status, 504)
  assert.match(res.body.error, /cek saldo/)
  // Angka di pesan mengikuti policy, bukan ditulis tangan: policy-nya memang
  // perlu bisa disetel tanpa membuat test berbohong.
  assert.match(res.body.error, new RegExp(`${policy.attempts}×${Math.round(policy.timeoutMs / 1000)}s`))
  assert.equal(calls.length, policy.attempts, `berhenti setelah ${policy.attempts} percobaan`)
})

test('/credit: key salah (401) diteruskan tanpa diulang', async () => {
  queue.push(() => jsonResponse({ ok: false, error: 'unauthorized' }, 401))

  const res = await get('/api/public/nexabot/credit', { 'X-Api-Key': 'nxb_test' })

  assert.equal(res.status, 401)
  assert.equal(calls.length, 1)
})

test('/job/:id: 429 + Retry-After diulang, lalu sukses', async () => {
  queue.push(
    () => jsonResponse({ ok: false, error: 'rate limit' }, 429, { 'Retry-After': '0' }),
    () => jsonResponse({ ok: true, job: { id: 'j1', status: 'queued', mode: 'sfv', prompt: 'x' } }),
  )

  const res = await get('/api/public/nexabot/job/j1', { 'X-Nexabot-Cookie': 'session=abc' })

  assert.equal(res.status, 200)
  assert.equal(res.body.job.status, 'queued')
  assert.equal(calls.length, 2)
})

test('/job/:id: rate limit terus-menerus → status & Retry-After upstream diteruskan ke klien', async () => {
  queue.push(
    () => jsonResponse({ ok: false, error: 'rate limit' }, 429, { 'Retry-After': '7' }),
    () => jsonResponse({ ok: false, error: 'rate limit' }, 429, { 'Retry-After': '7' }),
  )

  const res = await get('/api/public/nexabot/job/j1', { 'X-Nexabot-Cookie': 'session=abc' })

  assert.equal(res.status, 429)
  assert.equal(res.headers.get('retry-after'), '7', 'klien bisa menghormati jeda yang diminta upstream')
  assert.equal(calls.length, 2, 'poll status: 2 percobaan')
})

test('/job/:id: halaman HTML (cookie mati) diteruskan apa adanya, bukan diulang', async () => {
  queue.push(() => new Response('<html>login</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))

  const res = await originalFetch(`${base}/api/public/nexabot/job/j1`, { headers: { 'X-Nexabot-Cookie': 'session=abc' } })
  const text = await res.text()

  assert.equal(res.status, 200)
  assert.match(text, /<html>/)
  assert.equal(calls.length, 1)
})

test('/generate: resolution diteruskan ke upstream', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-res', status: 'queued' })
  }) as typeof fetch
  try {
    const res = await post('/api/public/nexabot/generate', { mode: 't2v', prompt: 'drone shot', resolution: 1080 }, { 'X-Nexabot-Cookie': 'session=abc' })
    assert.equal(res.status, 200)
    assert.equal(JSON.parse(sentBody).resolution, 1080)
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('/generate r2v: media video→gambar, duration dibuang, invalid tidak ke upstream', async () => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arkx-r2v-relay-'))
  try {
    const file = path.join(dir, 'ref.mp4')
    await promisify(execFile)('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file,
    ], { timeout: 60_000 })
    const video = `data:video/mp4;base64,${(await fs.readFile(file)).toString('base64')}`
    const gambar = 'data:image/png;base64,iVBORw0KGgo='
    queue.push(() => jsonResponse({ ok: true, job_id: 'job-r2v', status: 'queued' }))
    const res = await post('/api/public/nexabot/generate', {
      mode: 'r2v', prompt: 'tiru gerakannya', media: [gambar, video],
      aspect_ratio: '9:16', resolution: '1080p', duration: 15,
    }, { 'X-Nexabot-Cookie': 'session=abc' })
    assert.equal(res.status, 200)
    assert.deepEqual(bodies[0].media, [video, gambar])
    assert.equal(bodies[0].duration, undefined)
    assert.equal(bodies[0].ratio, 2)
    assert.equal(bodies[0].resolution, 1080)

    const invalid = await post('/api/public/nexabot/generate', {
      mode: 'r2v', prompt: '', media: [video],
    }, { 'X-Nexabot-Cookie': 'session=abc' })
    assert.equal(invalid.status, 400)
    assert.equal(calls.length, 1, 'payload invalid tidak menyentuh upstream')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('/submit & /generate: duration diteruskan ke upstream', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-dur', status: 'queued' })
  }) as typeof fetch
  try {
    // Jalur API key → POST /api/v1/api (mode Google Vids, default 15 detik).
    const sub = await post('/api/public/nexabot/submit', { mode: 't2v', prompt: 'drone shot', resolution: 720, duration: 15 }, { 'X-Api-Key': 'nxb_test' })
    assert.equal(sub.status, 200)
    assert.equal(JSON.parse(sentBody).duration, 15)
    assert.equal(JSON.parse(sentBody).resolution, 720)

    // Jalur session (Unlimited) → POST /api/v1/generate.
    const gen = await post('/api/public/nexabot/generate', { mode: 'i2v', prompt: 'animasikan', duration: 15 }, { 'X-Nexabot-Cookie': 'session=abc' })
    assert.equal(gen.status, 200)
    assert.equal(JSON.parse(sentBody).duration, 15)
  } finally {
    globalThis.fetch = prevFetch
  }
})

// ── Model video (update 10 Nov 2026): omni_lama & validasi ───────────────────
// Tiga model video kini lewat endpoint yang sama; `model` hanya boleh dikirim
// kalau bukan default (`omni_flash`), dan nilai di luar daftar harus ditolak
// lokal sebelum memanggil upstream.
test('/submit: model omni_lama diteruskan; tanpa model tetap default (tidak dikirim)', async () => {
  const bodies: any[] = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')))
    return jsonResponse({ ok: true, job_id: 'job-lama', status: 'queued' })
  }) as typeof fetch
  try {
    const lama = await post('/api/public/nexabot/submit', {
      mode: 't2v', prompt: 'ombak senja', model: 'omni_lama', duration: 10, resolution: 720,
    }, { 'X-Api-Key': 'nxb_test' })
    assert.equal(lama.status, 200)
    assert.equal(bodies[0].model, 'omni_lama')
    assert.equal(bodies[0].duration, 10)

    const flash = await post('/api/public/nexabot/submit', { mode: 't2v', prompt: 'ombak senja' }, { 'X-Api-Key': 'nxb_test' })
    assert.equal(flash.status, 200)
    assert.equal(bodies[1].model, undefined, 'default omni_flash tidak boleh ikut dikirim')
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('/generate: model omni_lama diterjemahkan ke id web (vertex_omni_flash)', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-lama-sesi', status: 'queued' })
  }) as typeof fetch
  try {
    const res = await post('/api/public/nexabot/generate', {
      mode: 'sfv', prompt: 'ombak senja', model: 'omni_lama', duration: 10, media: ['data:image/png;base64,AAA'],
    }, { 'X-Nexabot-Cookie': 'session=abc' })
    assert.equal(res.status, 200)
    const body = JSON.parse(sentBody)
    // Web memakai id internal 'vertex_omni_flash' (bukan 'omni_lama') — id API
    // yang asing diabaikan web dan job-nya jatuh ke omni_flash.
    assert.equal(body.model, 'vertex_omni_flash')
    assert.equal(body.mode, 'sfv')
    assert.equal(body.duration, 10)
    assert.deepEqual(body.media, ['data:image/png;base64,AAA'])
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('/generate: model default (omni_flash) tidak mengirim field model ke web', async () => {
  let sentBody = ''
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    sentBody = String(init?.body ?? '')
    return jsonResponse({ ok: true, job_id: 'job-flash-sesi', status: 'queued' })
  }) as typeof fetch
  try {
    const res = await post('/api/public/nexabot/generate', { mode: 't2v', prompt: 'ombak senja' }, { 'X-Nexabot-Cookie': 'session=abc' })
    assert.equal(res.status, 200)
    assert.equal(JSON.parse(sentBody).model, undefined)
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('/submit: model di luar daftar ditolak 400 SEBELUM memanggil upstream', async () => {
  const res = await post('/api/public/nexabot/submit', { mode: 't2v', prompt: 'x', model: 'omni' }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 400)
  assert.match(res.body.error, /omni_flash atau omni_lama/)
  assert.equal(calls.length, 0, 'upstream tidak boleh dipanggil — tidak ada kredit terpakai')
})

test('/generate: model di luar daftar juga ditolak 400 tanpa menyentuh upstream', async () => {
  const res = await post('/api/public/nexabot/generate', { mode: 't2v', prompt: 'x', model: 'omni' }, { 'X-Nexabot-Cookie': 'session=abc' })
  assert.equal(res.status, 400)
  assert.match(res.body.error, /omni_lama/)
  assert.equal(calls.length, 0)
})

test('/submit mode img: gpt_image_2 diterima & diteruskan (sheet Dracin)', async () => {
  const bodies: any[] = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (_input: any, init?: any) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')))
    return jsonResponse({ ok: true, job_id: 'job-sheet', status: 'queued' })
  }) as typeof fetch
  try {
    const res = await post('/api/public/nexabot/submit', {
      mode: 'img', prompt: 'character sheet', model: 'gpt_image_2', aspect: 2,
    }, { 'X-Api-Key': 'nxb_test' })
    assert.equal(res.status, 200)
    assert.equal(bodies[0].model, 'gpt_image_2')
    assert.equal(bodies[0].mode, 'img')
    assert.equal(bodies[0].aspect, 2)
  } finally {
    globalThis.fetch = prevFetch
  }
})

test('/submit mode img: model ngawur ditolak 400 sebelum upstream', async () => {
  const res = await post('/api/public/nexabot/submit', { mode: 'img', prompt: 'x', model: 'model_ngawur' }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 400)
  assert.match(res.body.error, /Model gambar tidak valid/)
  assert.equal(calls.length, 0)
})

test('/generate: timeout TIDAK diulang (hindari job & kredit ganda)', async () => {
  queue.push(() => { throw timeoutError() })

  const res = await post('/api/public/nexabot/generate', { mode: 'sfv', prompt: 'animasikan' }, { 'X-Nexabot-Cookie': 'session=abc' })

  assert.equal(res.status, 504)
  assert.equal(calls.length, 1)
  assert.match(res.body.error, /generate via session/)
})

test('/submit: timeout TIDAK diulang, dan 429 upstream diteruskan', async () => {
  queue.push(() => { throw timeoutError() })
  const timedOut = await post('/api/public/nexabot/submit', { mode: 't2v', prompt: 'x' }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(timedOut.status, 504)
  assert.equal(calls.length, 1)

  calls = []
  queue = [() => jsonResponse({ ok: false, error: 'rate limit' }, 429, { 'Retry-After': '3' })]
  const limited = await post('/api/public/nexabot/submit', { mode: 't2v', prompt: 'x' }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '3')
  assert.equal(calls.length, 1)
})

test('/modes: read-only, diulang saat upstream hiccup', async () => {
  queue.push(
    () => { throw timeoutError() },
    () => jsonResponse({ ok: true, modes: ['t2v', 'sfv'] }),
  )

  const res = await get('/api/public/nexabot/modes', { 'X-Api-Key': 'nxb_test' })

  assert.equal(res.status, 200)
  assert.deepEqual(res.body.modes, ['t2v', 'sfv'])
  assert.equal(calls.length, 2)
})

// Insiden nyata: submit menggantung ~61s lalu koneksi ke nexabot.id putus
// (undici: TypeError "fetch failed"). Pesannya harus menyebut penyebab asli dan
// TIDAK menyarankan mengulang begitu saja — job bisa sudah terbentuk di sana.
test('/submit: koneksi upstream putus → 502 yang menjelaskan risikonya', async () => {
  const cause: any = new Error('socket hang up')
  cause.code = 'ECONNRESET'
  const netError: any = new TypeError('fetch failed')
  netError.cause = cause
  queue.push(() => { throw netError })

  const res = await post('/api/public/nexabot/submit', { mode: 'sfv', prompt: 'animasikan' }, { 'X-Api-Key': 'nxb_test' })

  assert.equal(res.status, 502)
  assert.equal(calls.length, 1, 'submit tetap sekali jalan (tidak pernah diulang)')
  assert.match(res.body.error, /submit ke ARKX Nxbot/)
  assert.match(res.body.error, /ECONNRESET/, 'penyebab asli ikut terbaca')
  assert.match(res.body.error, /MUNGKIN sudah terbentuk/, 'jangan menyuruh retry buta')
})


// ── GPT Image 2.5 (nexabot.id/gpt-image) ─────────────────────────────────────
// POST sekali jalan: job & 0,1 cr tidak boleh ganda. GET status read-only.

test('/gpt-image: hasil upstream diteruskan apa adanya', async () => {
  queue.push(() => jsonResponse({ ok: true, id: 'gptjob-123' }))
  const res = await post('/api/public/nexabot/gpt-image', { prompt: 'kucing astronot', aspect: 2, references: [] }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.id, 'gptjob-123')
  assert.equal(calls.length, 1)
  assert.match(calls[0], /\/api\/v1\/gpt-image$/)
})

test('/gpt-image: timeout TIDAK diulang (job & kredit tidak ganda)', async () => {
  queue.push(() => { throw timeoutError() })
  const res = await post('/api/public/nexabot/gpt-image', { prompt: 'x', aspect: 1 }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(calls.length, 1, 'gpt-image tetap sekali jalan')
  assert.match(res.body.error, /generate GPT Image/)
})

test('/gpt-image: tanpa kredensial → 400 jelas', async () => {
  const res = await post('/api/public/nexabot/gpt-image', { prompt: 'x' })
  assert.equal(res.status, 400)
  assert.match(res.body.error, /X-Api-Key/)
  assert.equal(calls.length, 0, 'upstream tidak pernah dipanggil')
})

test('/gpt-image: 429 upstream diteruskan tanpa membuat job', async () => {
  queue.push(() => jsonResponse({ ok: false, error: 'rate limited' }, 429, { 'Retry-After': '7' }))
  const res = await post('/api/public/nexabot/gpt-image', { prompt: 'x' }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 429)
  assert.equal(calls.length, 1, '429 tidak diulang di proxy')
})

// ── /image (dokumen resmi NexaBot: API key saja + param `images`) ────────────
// Regresi Des 2026: relay mengirim sesi cookie pool ke /api/v1/image (401
// "API key tidak valid") dan referensi sebagai `reference_images` — dua-duanya
// tidak sesuai dokumen resmi, jadi edit ber-referensi tidak pernah berhasil.
test('/image: referensi diteruskan sebagai semua alias images/refs/reference_images/references', async () => {
  queue.push(() => jsonResponse({ ok: true, image: { url: 'https://cdn.nexabot.id/x.png' }, model: 'nano_banana_pro_2_1', credit_cost: 0.5, balance: 24.25 }))
  const res = await post('/api/public/nexabot/image', {
    prompt: 'Buat pakai kacamata',
    model: 'nano_banana_2',
    aspect: 'auto',
    reference_images: ['data:image/png;base64,AAA'],
  }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.image.url, 'https://cdn.nexabot.id/x.png')
  assert.equal(calls.length, 1)
  assert.match(calls[0], /\/api\/v1\/image$/)
  assert.deepEqual(bodies[0].images, ['data:image/png;base64,AAA'])
  assert.deepEqual(bodies[0].reference_images, ['data:image/png;base64,AAA'])
  assert.deepEqual(bodies[0].refs, ['data:image/png;base64,AAA'])
  assert.deepEqual(bodies[0].references, ['data:image/png;base64,AAA'])
})

test('/image: nano_banana_pro_2_1 diterima; aspect 21:9 dijepit ke auto (enum dokumen)', async () => {
  queue.push(() => jsonResponse({ ok: true, image: { url: 'https://cdn.nexabot.id/x.png' }, model: 'nano_banana_pro_2_1', credit_cost: 0.5, balance: 24.25 }))
  const res = await post('/api/public/nexabot/image', {
    prompt: 'Buat pakai kacamata',
    model: 'nano_banana_pro_2_1',
    aspect: '21:9',
    reference_images: ['data:image/png;base64,AAA'],
  }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(calls.length, 1)
  assert.equal(bodies[0].model, 'nano_banana_pro_2_1')
  assert.equal(bodies[0].aspect, 'auto', '21:9 di luar enum dokumen Pro 2.1')
  assert.equal(bodies[0].resolution, undefined, 'Pro 2.1 tanpa resolution')
  assert.deepEqual(bodies[0].images, ['data:image/png;base64,AAA'])
})

test('/image: GPT Image 2.5 edit meneruskan model + image_size + images', async () => {
  queue.push(() => jsonResponse({ ok: true, image: { url: 'https://cdn.nexabot.id/gpt25.png' }, model: 'gpt_image_2_5_flare', credit_cost: 0.1, balance: 24.25 }))
  const res = await post('/api/public/nexabot/image', {
    prompt: 'Ganti latar jadi pantai',
    model: 'gpt_image_2_5_flare',
    image_size: 'portrait_16_9',
    reference_images: ['data:image/png;base64,AAA'],
  }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(calls.length, 1)
  assert.match(calls[0], /\/api\/v1\/image$/)
  assert.equal(bodies[0].model, 'gpt_image_2_5_flare')
  assert.equal(bodies[0].image_size, 'portrait_16_9')
  assert.deepEqual(bodies[0].images, ['data:image/png;base64,AAA'])
  assert.equal(bodies[0].aspect, undefined)
  assert.deepEqual(bodies[0].reference_images, ['data:image/png;base64,AAA'])
  assert.deepEqual(bodies[0].refs, ['data:image/png;base64,AAA'])
  assert.deepEqual(bodies[0].references, ['data:image/png;base64,AAA'])
})

test('/image: referensi URL https diubah relay menjadi data URI sebelum ke upstream', async () => {
  // Live 21 Des 2026: upstream menolak URL dengan "Reference must be a
  // PNG, JPG or WEBP image (data URI)". Klien GPT mengirim URL CDN, jadi
  // relay wajib mengunduh + mengubahnya ke data URI.
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
  queue.push(
    () => new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } }),
    () => jsonResponse({ ok: true, image: { url: 'https://cdn.nexabot.id/gpt25.png' }, model: 'gpt_image_2_5_sunburst', credit_cost: 0.1, balance: 24.25 }),
  )
  const res = await post('/api/public/nexabot/image', {
    prompt: 'Buat pakai kacamata',
    model: 'gpt_image_2_5_sunburst',
    reference_images: ['https://cdn.example/ref.png'],
  }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(calls.length, 2, 'fetch CDN dulu, lalu submit upstream')
  assert.match(calls[1]!, /\/api\/v1\/image$/)
  const expected = `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`
  assert.deepEqual(bodies[1].images, [expected])
  assert.deepEqual(bodies[1].reference_images, [expected])
})

test('/image: referensi URL gagal dimuat → 400 jelas di relay, upstream tidak dipanggil', async () => {
  queue.push(() => new Response('not found', { status: 404 }))
  const res = await post('/api/public/nexabot/image', {
    prompt: 'Buat pakai kacamata',
    model: 'gpt_image_2_5_sunburst',
    reference_images: ['https://cdn.example/hilang.png'],
  }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 400)
  assert.match(String(res.body.error), /gagal dimuat dari URL-nya/)
  assert.equal(calls.length, 1, 'hanya fetch CDN yang gagal — upstream tidak dipanggil')
})

test('/submit: images diteruskan ke upstream bersama media (eksperimen edit referensi)', async () => {
  // EKSPERIMEN Des 2026: jalur job async mode=img membawa referensi sebagai
  // `images` (+ `media`) saat /image sinkron timeout 524. Relay tidak boleh
  // men-strip field ini — upstream yang memutuskan memakainya atau tidak.
  queue.push(() => jsonResponse({ ok: true, job_id: 'job-9', status: 'queued', credit_cost: 0.15, model: 'omni_flash' }))
  const res = await post('/api/public/nexabot/submit', {
    mode: 'img',
    prompt: 'Buat pakai kacamata',
    aspect: 5,
    media: ['data:image/png;base64,AAA'],
    images: ['data:image/png;base64,AAA'],
  }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(calls.length, 1)
  assert.match(calls[0], /\/api\/v1\/api$/)
  assert.deepEqual(bodies[0].images, ['data:image/png;base64,AAA'])
  assert.deepEqual(bodies[0].media, ['data:image/png;base64,AAA'])
  assert.equal(bodies[0].model, undefined, 'tanpa model — upstream default omni_flash')
})

test('/image: pool cookie-only → 400 jelas (endpoint ini butuh API key)', async () => {
  // Membuktikan rute memakai kunciSaja: pool tanpa API key harus ditolak di
  // relay dengan pesan yang benar — bukan cookie diteruskan lalu 401 upstream.
  // Pool server hanya boleh dipakai member yang login (app JWT admin).
  jalankanSql(
    `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', ?, 1)`,
    9001, 'admin-uji@example.com', 'admin',
  )
  jalankanSql(
    `INSERT INTO app_settings (key, value) VALUES ('nexabot_master_cookie', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    'nexabot_session=sesi-server-uji.abc',
  )
  try {
    const token = jwt.sign({ id: 9001, role: 'admin' }, JWT_SECRET)
    const res = await post('/api/public/nexabot/image', { prompt: 'x', model: 'nano_banana_2' }, { Authorization: `Bearer ${token}` })
    assert.equal(res.status, 400)
    assert.match(String(res.body.error), /tidak punya API key/)
    assert.equal(calls.length, 0, 'upstream tidak pernah dipanggil')
  } finally {
    jalankanSql(`DELETE FROM app_settings WHERE key = 'nexabot_master_cookie'`)
    jalankanSql(`DELETE FROM users WHERE id = 9001`)
  }
})

test('/gpt-image/:id: status job diteruskan', async () => {
  queue.push(() => jsonResponse({ ok: true, job: { status: 'completed', images: [{ url: 'https://cdn.example/x.png' }] } }))
  const res = await get('/api/public/nexabot/gpt-image/gptjob-123', { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 200)
  assert.equal(res.body.job.status, 'completed')
  assert.match(calls[0], /\/api\/v1\/gpt-image\/gptjob-123$/)
})


test('/gpt-image/:id/download: header auth diteruskan, gambar di-stream', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  queue.push(() => new Response(png, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '4' } }))
  const res = await originalFetch(`${base}/api/public/nexabot/gpt-image/gptjob-1/download?index=0`, { headers: { 'X-Api-Key': 'nxb_test' } })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'image/png')
  const buf = new Uint8Array(await res.arrayBuffer())
  assert.deepEqual(Array.from(buf), Array.from(png), 'byte gambar diteruskan utuh')
  assert.match(calls[0], /\/api\/v1\/gpt-image\/gptjob-1\/download\?index=0/)
})

// Insiden produksi 2026-10-27: soket undici putus di tengah transfer gambar
// (UND_ERR_SOCKET "terminated") SETELAH header 200 terkirim. Catch lama mencoba
// res.status().json() di atas respons yang sudah berjalan → ERR_HTTP_HEADERS_SENT,
// dan klien tidak pernah menerima akhir respons.
test('/gpt-image/:id/download: upstream putus di tengah stream → sambungan diputus, tanpa ERR_HTTP_HEADERS_SENT', async () => {
  const sebagian = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  queue.push(() => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(sebagian)
      const putus: any = new TypeError('terminated')
      putus.cause = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' })
      setTimeout(() => controller.error(putus), 5)
    },
  }), { status: 200, headers: { 'Content-Type': 'image/png' } }))

  const dicatat: string[] = []
  const consoleErrorAsli = console.error
  console.error = (...args: unknown[]) => { dicatat.push(args.map(String).join(' ')) }
  let gagalDiKlien = false
  try {
    const res = await originalFetch(`${base}/api/public/nexabot/gpt-image/gptjob-putus/download?index=0`, { headers: { 'X-Api-Key': 'nxb_test' } })
    await res.arrayBuffer()
  } catch {
    gagalDiKlien = true
  } finally {
    console.error = consoleErrorAsli
  }

  assert.equal(gagalDiKlien, true, 'klien harus tahu unduhan gagal, bukan menunggu respons yang tak pernah berakhir')
  assert.ok(dicatat.some((baris) => baris.includes('gpt-image download error')), 'kegagalan upstream tetap tercatat di log')
  assert.ok(!dicatat.some((baris) => baris.includes('ERR_HTTP_HEADERS_SENT')), 'catch tidak boleh mencoba merespons dua kali')
})

test('/gpt-image/:id/download: tanpa kredensial → 400 tanpa memanggil upstream', async () => {
  const res = await originalFetch(`${base}/api/public/nexabot/gpt-image/gpt-job/download`)
  assert.equal(res.status, 400)
  assert.equal(calls.length, 0)
})

test('/gpt-image/:id/download: ?download=1 → attachment', async () => {
  queue.push(() => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'image/png' } }))
  const res = await originalFetch(`${base}/api/public/nexabot/gpt-image/abc/download?index=0&download=1`, { headers: { 'X-Api-Key': 'nxb_test' } })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-disposition') || '', /attachment; filename="nexabot-gpt-image-abc\.png"/)
})

// ── Model lama terhapus + Voice API v1 ─────────────────────────────────────
test('/nexadance: rute lama sudah dihapus dan tidak memanggil upstream', async () => {
  const res = await originalFetch(`${base}/api/public/nexabot/nexadance`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': 'nxb_test' },
    body: JSON.stringify({ prompt: 'x', duration: 20 }),
  })
  assert.equal(res.status, 404)
  assert.equal(calls.length, 0)
})

test('/submit: model lama terhapus ditolak sebelum memanggil upstream', async () => {
  const res = await post('/api/public/nexabot/submit', {
    mode: 't2v',
    prompt: 'x',
    model: 'nexadance',
  }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 400)
  assert.match(res.body.error, /omni_flash atau omni_lama/)
  assert.equal(calls.length, 0)
})

test('/voices: API key memakai GET /api/v1/voices', async () => {
  queue.push(() => jsonResponse({
    ok: true,
    voices: [{ voice_id: 'voice-1', label: 'Suara Satu' }],
  }))

  const res = await get('/api/public/nexabot/voices', { 'X-Api-Key': 'nxb_test' })

  assert.equal(res.status, 200)
  assert.equal(res.body.voices[0].voice_id, 'voice-1')
  assert.match(calls[0], /\/api\/v1\/voices$/)
})

test('/convert-image: gambar apa pun dikonversi server ke JPEG (fallback HEIC browser)', async () => {
  // PNG 64x36 valid (cukup besar untuk crop 9:16) — ffmpeg server bisa
  // membacanya; file HEIC/AVIF dari galeri HP lewat jalur yang sama walau
  // browser tidak bisa men-decode-nya.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAkCAIAAAC2bqvFAAAACXBIWXMAAAABAAAAAQBPJcTWAAAATUlEQVR4nO3PQQ0AMBCEwPWv+R6VQUhJEDDsNnW8oAF5vKABebygAXm8oAF5vKABebygAXm8oAF5vKABebygAXm8oAF5vKABebzg94EHe2vceYUb2uQAAAAASUVORK5CYII=',
    'base64',
  )
  const token = jwt.sign({ id: 9001, role: 'admin' }, JWT_SECRET)
  const res = await originalFetch(`${base}/api/public/nexabot/convert-image?aspect=9:16`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    body: png,
  })
  const body: any = await res.json()
  assert.equal(res.status, 200)
  assert.equal(body.ok, true)
  assert.match(String(body.dataUri), /^data:image\/jpeg;base64,/)
})

test('/convert-image: data tak terbaca → 422 dengan penjelasan, bukan crash', async () => {
  const token = jwt.sign({ id: 9001, role: 'admin' }, JWT_SECRET)
  const res = await originalFetch(`${base}/api/public/nexabot/convert-image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    body: Buffer.from('bukan gambar sama sekali'),
  })
  const body: any = await res.json()
  assert.equal(res.status, 422)
  assert.match(String(body.error), /tidak bisa dikonversi/)
})

test('/seedance25flash: submit ke /api/v1/premium dengan parameter docs', async () => {
  queue.push(() => jsonResponse({ ok: true, job_id: 'job-sd25', status: 'queued', model: 'seedance25flash', credit_cost: 1 }))
  const img = 'data:image/jpeg;base64,' + 'A'.repeat(64)
  const res = await post('/api/public/nexabot/seedance25flash', {
    mode: 'i2v', prompt: 'karakter melambai', duration_sec: 10, resolution: '720p', aspect_ratio: '9:16', audio: false, images: [img],
  }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(res.status, 200)
  assert.equal(res.body.job_id, 'job-sd25')
  assert.match(calls[0], /\/api\/v1\/premium$/)
  assert.deepEqual(bodies[0], {
    model: 'seedance25flash', mode: 'i2v', prompt: 'karakter melambai',
    aspect_ratio: '9:16', duration: 10, duration_sec: 10, resolution: '720p', audio: false, images: [img],
  })
})

test('/seedance25flash: durasi 720p > 12 dtk dan gambar > 10 ditolak sebelum upstream', async () => {
  const img = 'data:image/jpeg;base64,' + 'A'.repeat(64)
  const lama = await post('/api/public/nexabot/seedance25flash', { mode: 't2v', prompt: 'x', duration_sec: 15, resolution: '720p' }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(lama.status, 400)
  assert.match(String(lama.body.error), /720p maksimal 12 detik/)
  const banyak = await post('/api/public/nexabot/seedance25flash', { mode: 'r2v', prompt: 'x', images: Array.from({ length: 11 }, () => img) }, { 'X-Api-Key': 'nxb_test' })
  assert.equal(banyak.status, 400)
  assert.equal(calls.length, 0)
})

test('/elevenlabs: API key memakai POST /api/v1/voice dan timestamps diteruskan', async () => {
  queue.push(() => jsonResponse({
    ok: true,
    kind: 'audio',
    url: 'https://cdn.example/voice.wav',
    timestamps: [{ text: 'Halo', start: 0 }, { text: 'dunia', start: 0.4 }],
    voice_id: 'voice-1',
    credit_cost: 0.02,
    credit_balance: 9.98,
  }))

  const res = await post('/api/public/nexabot/elevenlabs', {
    text: 'Halo dunia',
    speakerId: 'voice-1',
    languageCode: 'id-id',
    model: 'eleven_v4',
    style: 0.35,
    stability: 0.5,
    similarityBoost: 0.75,
    speed: 1.1,
    pitch: 0,
    instruct: 'female, cheerful',
    effect_preset: 'podcast',
    num_step: 99,
    guidance_scale: 2.5,
    t_shift: 0.2,
    seed: 42,
  }, { 'X-Api-Key': 'nxb_test' })

  assert.equal(res.status, 200)
  assert.equal(res.body.timestamps.length, 2)
  assert.match(calls[0], /\/api\/v1\/voice$/)
  assert.deepEqual(bodies[0], {
    mode: 'natural',
    text: 'Halo dunia',
    voice_id: 'voice-1',
    language: 'id',
    model: 'eleven_multilingual_v2',
    speed: 1.1,
    instruct: 'female, cheerful',
    effect_preset: 'podcast',
    num_step: 64,
    guidance_scale: 2.5,
    t_shift: 0.2,
    seed: 42,
  })
})

test('/elevenlabs: cookie sesi tetap memakai endpoint web + pengaturan ekspresi', async () => {
  queue.push(() => jsonResponse({ ok: true, url: 'https://cdn.example/voice.wav' }))

  const res = await post('/api/public/nexabot/elevenlabs', {
    text: 'Halo dunia',
    speakerId: 'voice-1',
    languageCode: 'id-id',
    model: 'eleven_v4',
    style: 0.35,
    stability: 0.5,
    similarityBoost: 0.75,
    speed: 1,
    pitch: 0,
  }, { 'X-Nexabot-Cookie': 'session=abc' })

  assert.equal(res.status, 200)
  assert.match(calls[0], /\/api\/generators\/voice$/)
  assert.equal(bodies[0].speakerId, 'voice-1')
  assert.equal(bodies[0].model, 'eleven_v4')
  assert.equal(bodies[0].stability, 0.5)
})

test('/voice-clone: API key memakai /api/v1/voice/clone dengan field file', async () => {
  queue.push(() => jsonResponse({
    ok: true,
    voice: { voice_id: 'clone-1', label: 'Suara Clone' },
  }))
  const fd = new FormData()
  fd.append('files', new Blob(['audio'], { type: 'audio/wav' }), 'sample.wav')
  fd.append('name', 'Suara Clone')
  fd.append('gender', 'female')

  const res = await originalFetch(`${base}/api/public/nexabot/voice-clone`, {
    method: 'POST',
    headers: { 'X-Api-Key': 'nxb_test' },
    body: fd,
  })
  const body = await res.json()

  assert.equal(res.status, 200)
  assert.equal(body.voice.voice_id, 'clone-1')
  assert.match(calls[0], /\/api\/v1\/voice\/clone$/)
  assert.match(String(bodies[0]), /name="file"/)
  assert.doesNotMatch(String(bodies[0]), /name="files"/)
})

// Regresi 17 Des 2026: clone lewat server berhenti di jalur web (cookie)
// dengan "Clone voice belum dikonfigurasi." padahal endpoint API resmi
// POST /api/v1/voice/clone adalah jalur clone yang terdokumentasi. Clone
// server harus langsung lewat API key pool (field `file`), bukan cookie.
test('/voice-clone: server langsung lewat API key pool', async () => {
  jalankanSql(
    `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', ?, 1)`,
    9001, 'admin-uji@example.com', 'admin',
  )
  for (const [key, value] of [
    ['nexabot_master_cookie', 'nexabot_session=sesi-server-uji.abc'],
    ['nexabot_master_api_key', 'nxb_kunci_server_uji'],
  ] as const) {
    jalankanSql(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key, value,
    )
  }
  queue.push(
    () => jsonResponse({ ok: true, voice: { voice_id: 'clone-2', name: 'Suara Clone' }, credit_cost: 0 }),
  )
  try {
    resetNexabotLaneJobs()
    const fd = new FormData()
    fd.append('files', new Blob(['audio'], { type: 'audio/wav' }), 'sample.wav')
    fd.append('name', 'Suara Clone')
    fd.append('gender', 'female')
    const token = jwt.sign({ id: 9001, role: 'admin' }, JWT_SECRET)
    const res = await originalFetch(`${base}/api/public/nexabot/voice-clone`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    })
    const body = await res.json()

    assert.equal(res.status, 200, JSON.stringify(body))
    assert.equal(body.voice.voice_id, 'clone-2')
    assert.equal(calls.length, 1, 'langsung jalur API, cookie tidak dicoba')
    assert.match(calls[0], /\/api\/v1\/voice\/clone$/)
    assert.match(String(bodies[0]), /name="file"/)
    assert.doesNotMatch(String(bodies[0]), /name="files"/)
  } finally {
    jalankanSql(`DELETE FROM app_settings WHERE key IN ('nexabot_master_cookie', 'nexabot_master_api_key')`)
    jalankanSql(`DELETE FROM users WHERE id = 9001`)
  }
})

// Bila jalur API dan cookie sama-sama menolak, error akhir harus menyebut
// hasil tiap jalur — bukan hanya pesan cookie terakhir yang menutup sebab
// jalur API (kunci ditolak / rate limit / upstream belum konfigurasi).
test('/voice-clone: semua jalur gagal → error merangkum tiap jalur', async () => {
  jalankanSql(
    `INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', ?, 1)`,
    9001, 'admin-uji@example.com', 'admin',
  )
  for (const [key, value] of [
    ['nexabot_master_cookie', 'nexabot_session=sesi-server-uji.abc'],
    ['nexabot_master_api_key', 'nxb_kunci_server_uji'],
  ] as const) {
    jalankanSql(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key, value,
    )
  }
  queue.push(
    () => jsonResponse({ ok: false, error: 'Voice engine belum tersedia.' }, 503),
    () => jsonResponse({ ok: false, error: 'Clone voice belum dikonfigurasi.' }, 503),
  )
  try {
    resetNexabotLaneJobs()
    const fd = new FormData()
    fd.append('files', new Blob(['audio'], { type: 'audio/wav' }), 'sample.wav')
    fd.append('name', 'Suara Clone')
    fd.append('gender', 'female')
    const token = jwt.sign({ id: 9001, role: 'admin' }, JWT_SECRET)
    const res = await originalFetch(`${base}/api/public/nexabot/voice-clone`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    })
    const body = await res.json()

    assert.equal(res.status, 503, JSON.stringify(body))
    assert.equal(calls.length, 2)
    assert.match(calls[0], /\/api\/v1\/voice\/clone$/)
    assert.match(calls[1], /\/api\/generators\/voice\/clone$/)
    assert.match(body.error, /API key: HTTP 503/)
    assert.match(body.error, /cookie: HTTP 503/)
    assert.equal(body.attempts.length, 2)
  } finally {
    jalankanSql(`DELETE FROM app_settings WHERE key IN ('nexabot_master_cookie', 'nexabot_master_api_key')`)
    jalankanSql(`DELETE FROM users WHERE id = 9001`)
  }
})
