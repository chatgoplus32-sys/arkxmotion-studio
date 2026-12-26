// ─── P1 server Drama Cina ────────────────────────────────────────────────────
// Kontrak batch 6 scene × 15 detik, prompt utuh maks 12.000 (tolak eksplisit,
// bukan potong diam-diam), media sheet terurut + invalid ditolak menyebut
// scene/tokoh, model dikunci omni_flash, cek saldo total di muka, klaim
// scene queued→generating, finalisasi stop tidak menimpa in-flight, SSRF
// guard unduhan, dan kuota Gemini atomik + whitelist model.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-dracin-p1.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-dracin-p1'
process.env.JWT_SECRET = JWT_SECRET
process.env.GEMINI_API_KEY = ''

const db = (await import('../server/db.js')).default as any
const dracinRoutes = (await import('../server/routes/dracin.js')).default
const { klaimSceneUntukProses, tandaiSceneAntreStopped, urlMediaTerurut } =
  await import('../server/lib/animasiWorker.js')
const { fetchAman, validasiUrlEksternal } = await import('../server/lib/unduhAman.js')
const { parseStudioTarget, reserveStudioUsage, studioModelOrder, STUDIO_ALLOWED_MODELS } =
  await import('../server/lib/studioAi.js')
const { validateOmniFlashPayload } = await import('../server/lib/arkxNexabot.js')
const { MAKS_PROMPT_PAYLOAD_DRACIN, MAKS_PROMPT_SCENE_DRACIN } =
  await import('../shared/dracinSafety.ts')

const PRO_ID = 21
const MISKIN_ID = 22
const BOOSTER_ID = 23
const ADMIN_ID = 24
const token = (id: number, role = 'user') =>
  jwt.sign({ id, email: `u${id}@test.local`, role }, JWT_SECRET)

const app = express()
app.use(express.json({ limit: '50mb' }))
app.use('/api/dracin', dracinRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const insert = db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, ?, 'x', ?, ?, 1, 'pro')",
  )
  insert.run(PRO_ID, 'pro@test.local', 'Pro', 'user')
  insert.run(MISKIN_ID, 'miskin@test.local', 'Miskin', 'user')
  insert.run(BOOSTER_ID, 'booster@test.local', 'Booster', 'user')
  insert.run(ADMIN_ID, 'admin@test.local', 'Admin', 'admin')
})

beforeEach(() => {
  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
  db.prepare('DELETE FROM nexabot_topup').run()
  db.prepare('DELETE FROM nexabot_balance').run()
  db.prepare('DELETE FROM studio_ai_usage').run()
  db.prepare("DELETE FROM app_settings WHERE key = 'studio_ai_daily_cap'").run()
  const saldo = db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, ?)')
  saldo.run(PRO_ID, 100_000)
  saldo.run(MISKIN_ID, 500) // < 6 × Rp150
  saldo.run(BOOSTER_ID, 0)
  saldo.run(ADMIN_ID, 0)
})

after(() => server.close())

const SHEET = 'https://127.0.0.1/sheet.png' // lolos format route; worker SSRF menolak sebelum jaringan

function bodyValid(ubah: Record<string, unknown> = {}) {
  return {
    scenes: Array.from({ length: 6 }, (_, i) => ({
      scene: i + 1,
      role: i === 0 ? 'Hook' : 'Scene',
      voiceover: '',
      video_prompt: `Prompt scene ${i + 1} dialog persis.`,
    })),
    aspectRatio: '9:16',
    model: 'omni_flash',
    duration: 15,
    mediaByScene: Array.from({ length: 6 }, () => [{ tokohId: 'c1', url: SHEET }]),
    ...ubah,
  }
}

async function postBatch(body: unknown, id = PRO_ID, role = 'user') {
  const res = await fetch(`${base}/api/dracin/batches`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token(id, role)}` },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json()) as any }
}

function inputTersimpan() {
  const row = db.prepare('SELECT input_json FROM animasi_batch ORDER BY id DESC LIMIT 1').get() as any
  return row ? JSON.parse(row.input_json) : null
}

test('prompt 7.329 karakter tersimpan utuh, model dikunci omni_flash walau client minta omni_lama', async () => {
  const prompt = 'A'.repeat(7329)
  const body = bodyValid({ model: 'omni_lama' })
  body.scenes[2].video_prompt = prompt
  const { status, json } = await postBatch(body)
  assert.equal(status, 201, JSON.stringify(json))
  const input = inputTersimpan()
  assert.equal(input.scenes[2].video_prompt.length, 7329)
  assert.equal(input.scenes[2].video_prompt, prompt)
  assert.equal(input.model, 'omni_flash')
  assert.equal(input.duration, 15)
})

test('prompt >12.000 ditolak eksplisit menyebut scene + maks, batch tidak dibuat', async () => {
  const body = bodyValid()
  body.scenes[4].video_prompt = 'B'.repeat(12_001)
  const { status, json } = await postBatch(body)
  assert.equal(status, 400)
  assert.match(json.error, /scene 5/)
  assert.match(json.error, /12\.001|12001/)
  assert.match(json.error, /maks 12\.000/)
  assert.equal(inputTersimpan(), null)
})

test('prompt 9.925 (kasus error live) dan tepat 12.000 diterima utuh tanpa dipotong', async () => {
  const body = bodyValid()
  body.scenes[0].video_prompt = 'C'.repeat(9_925)
  body.scenes[1].video_prompt = 'D'.repeat(12_000)
  const { status, json } = await postBatch(body)
  assert.equal(status, 201, JSON.stringify(json))
  assert.equal(inputTersimpan().scenes[0].video_prompt.length, 9_925)
  assert.equal(inputTersimpan().scenes[1].video_prompt, 'D'.repeat(12_000))
})

test('payload worker: scene 12.000 + sisipan staging/continuity lolos validator dracin, jalur umum tetap 10.000', () => {
  assert.equal(MAKS_PROMPT_SCENE_DRACIN, 12_000)
  // Scene maks + staging konfrontasi (~230) + continuity lock (~372).
  const promptWorker = 'E'.repeat(12_602)
  const dracin = validateOmniFlashPayload(
    { mode: 't2v', prompt: promptWorker, aspect_ratio: '9:16', resolution: 1080, duration: 15 },
    { maksPrompt: MAKS_PROMPT_PAYLOAD_DRACIN },
  )
  assert.equal(dracin.ok, true, JSON.stringify(dracin))
  if (dracin.ok) assert.equal(String(dracin.payload.prompt).length, 12_602)
  const umum = validateOmniFlashPayload({ mode: 't2v', prompt: promptWorker, duration: 15 })
  assert.equal(umum.ok, false)
  if (!umum.ok) assert.match(umum.error, /maks 10000/)
  const lewat = validateOmniFlashPayload(
    { mode: 't2v', prompt: 'F'.repeat(MAKS_PROMPT_PAYLOAD_DRACIN + 1), duration: 15 },
    { maksPrompt: MAKS_PROMPT_PAYLOAD_DRACIN },
  )
  assert.equal(lewat.ok, false)
  if (!lewat.ok) assert.match(lewat.error, /maks 14000/)
})

test('5 dan 7 scene ditolak; durasi selain 15 ditolak', async () => {
  for (const n of [5, 7]) {
    const body = bodyValid()
    body.scenes = Array.from({ length: n }, (_, i) => ({
      scene: i + 1, role: 'Scene', voiceover: '', video_prompt: 'p',
    }))
    const { status, json } = await postBatch(body)
    assert.equal(status, 400, `n=${n}`)
    assert.match(json.error, /tepat 6 scene/)
  }
  for (const duration of [10, 30, undefined]) {
    const { status, json } = await postBatch(bodyValid({ duration }))
    assert.equal(status, 400, `duration=${duration}`)
    assert.match(json.error, /tepat 15 detik/)
  }
  assert.equal(inputTersimpan(), null)
})

test('media invalid/bukan https ditolak 400 menyebut scene + tokoh, tidak dibuang diam-diam', async () => {
  const kasus: Array<[unknown, RegExp]> = [
    [[{ tokohId: 'c2', url: 'http://cdn.example/sheet.png' }], /scene 1 tokoh c2/],
    [[{ tokohId: 'c3', url: 'bukan-url' }], /scene 1 tokoh c3/],
    [[{ tokohId: 'c1', url: '' }], /scene 1 tokoh c1/],
    [{ c2: 'ftp://cdn.example/x.png' }, /scene 1 tokoh c2/],
    [[{ tokohId: 'c1', url: SHEET }, { tokohId: 'c1', url: SHEET }], /lebih dari sekali/],
  ]
  for (const [mediaScene1, pola] of kasus) {
    const mediaByScene = Array.from({ length: 6 }, () => [{ tokohId: 'c1', url: SHEET }]) as unknown[]
    mediaByScene[0] = mediaScene1
    const { status, json } = await postBatch(bodyValid({ mediaByScene }))
    assert.equal(status, 400, JSON.stringify(json))
    assert.match(json.error, pola)
  }
  assert.equal(inputTersimpan(), null)
})

test('urutan media array pasangan dipertahankan (cast c2,c1) dan record lama mempertahankan urutan kunci', async () => {
  const mediaByScene: unknown[] = Array.from({ length: 6 }, () => [])
  mediaByScene[0] = [
    { tokohId: 'c2', url: 'https://127.0.0.1/rizky.png' },
    { tokohId: 'c1', url: 'https://127.0.0.1/sari.png' },
  ]
  mediaByScene[1] = { c2: 'https://127.0.0.1/rizky.png', c1: 'https://127.0.0.1/sari.png' }
  const { status } = await postBatch(bodyValid({ mediaByScene }))
  assert.equal(status, 201)
  const input = inputTersimpan()
  assert.deepEqual(input.mediaByScene[0].map((x: any) => x.tokohId), ['c2', 'c1'])
  assert.deepEqual(input.mediaByScene[1].map((x: any) => x.tokohId), ['c2', 'c1'])
  // Worker membaca urutan yang sama persis untuk ingredients.
  assert.deepEqual(urlMediaTerurut(input.mediaByScene[0]), [
    'https://127.0.0.1/rizky.png',
    'https://127.0.0.1/sari.png',
  ])
  // Record batch lama (tersimpan sebelum kontrak array) diurutkan c1,c2,c3.
  assert.deepEqual(
    urlMediaTerurut({ c3: 'u3', c1: 'u1', c2: 'u2' }),
    ['u1', 'u2', 'u3'],
  )
})

test('saldo kurang dari total 6 scene ditolak sebelum batch dibuat; pesan menyebut kebutuhan', async () => {
  const { status, json } = await postBatch(bodyValid(), MISKIN_ID)
  assert.equal(status, 402)
  assert.match(json.error, /Rp900/)
  assert.match(json.error, /6 × Rp150/)
  assert.equal(json.required, 900)
  assert.equal(json.balance, 500)
  assert.equal(inputTersimpan(), null)
})

test('Booster aktif dan admin gratis walau saldo 0', async () => {
  db.prepare(
    `INSERT INTO nexabot_topup (user_id, amount, status, kind, days, package_slug, started_at, expires_at)
     VALUES (?, 0, 'approved', 'unlimited', 1, 'unlimited_seedance_daily', datetime('now'), datetime('now', '+1 day'))`,
  ).run(BOOSTER_ID)
  const booster = await postBatch(bodyValid(), BOOSTER_ID)
  assert.equal(booster.status, 201, JSON.stringify(booster.json))

  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
  const admin = await postBatch(bodyValid(), ADMIN_ID, 'admin')
  assert.equal(admin.status, 201, JSON.stringify(admin.json))
})

test('klaim scene queued→generating hanya dimenangkan satu pemroses', () => {
  const batch = db.prepare("INSERT INTO animasi_batch (user_id, input_json) VALUES (?, '{}')").run(PRO_ID)
  const scene = db.prepare('INSERT INTO animasi_batch_scene (batch_id, idx) VALUES (?, 0)').run(batch.lastInsertRowid)
  const sceneId = Number(scene.lastInsertRowid)
  assert.equal(klaimSceneUntukProses(sceneId), true)
  assert.equal(klaimSceneUntukProses(sceneId), false, 'klaim kedua harus kalah')
  const row = db.prepare('SELECT status FROM animasi_batch_scene WHERE id = ?').get(sceneId) as any
  assert.equal(row.status, 'generating')
})

test('finalisasi stop hanya menandai queued; scene in-flight berbayar tidak ditimpa stopped', () => {
  const batch = db.prepare("INSERT INTO animasi_batch (user_id, input_json, status) VALUES (?, '{}', 'stopping')").run(PRO_ID)
  const batchId = Number(batch.lastInsertRowid)
  const ins = db.prepare(
    'INSERT INTO animasi_batch_scene (batch_id, idx, status, usage_id, upstream_job_id) VALUES (?, ?, ?, ?, ?)',
  )
  ins.run(batchId, 0, 'generating', 99, 'job-1') // in-flight sudah berbayar
  ins.run(batchId, 1, 'queued', null, '')
  ins.run(batchId, 2, 'done', 98, 'job-0')
  tandaiSceneAntreStopped(batchId)
  const rows = db.prepare('SELECT idx, status FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(batchId) as any[]
  assert.deepEqual(rows.map((r) => r.status), ['generating', 'stopped', 'done'])
})

test('SSRF: https saja, localhost/IP privat/metadata/link-local ditolak', async () => {
  const terlarang = [
    'http://cdn.example/x.png',
    'https://localhost/x.png',
    'https://foo.localhost/x.png',
    'https://127.0.0.1/x.png',
    'https://10.0.0.5/x.png',
    'https://172.16.1.1/x.png',
    'https://192.168.1.1/x.png',
    'https://169.254.169.254/latest/meta-data/',
    'https://[::1]/x.png',
    'https://[fe80::1]/x.png',
    'https://[::ffff:127.0.0.1]/x.png',
    'https://user:pass@cdn.example/x.png',
  ]
  for (const url of terlarang) {
    await assert.rejects(() => validasiUrlEksternal(url), /https|internal|kredensial/, url)
  }
})

test('SSRF: DNS yang resolve campuran publik+privat ditolak; publik lolos; same-origin APP_URL boleh', async () => {
  const lookupCampur = async () => [{ address: '93.184.216.34' }, { address: '10.0.0.1' }]
  await assert.rejects(
    () => validasiUrlEksternal('https://cdn.example/x.png', { lookup: lookupCampur }),
    /internal/,
  )
  const lookupPublik = async () => [{ address: '93.184.216.34' }]
  const ok = await validasiUrlEksternal('https://cdn.example/x.png', { lookup: lookupPublik })
  assert.equal(ok.hostname, 'cdn.example')
  // final_url disk internal same-origin tetap boleh diunduh worker.
  const internal = await validasiUrlEksternal('https://arkxmotion-studio.win/api/public/r2-file/abc.mp4', {
    appUrl: 'https://arkxmotion-studio.win',
    lookup: async () => { throw new Error('tidak boleh dipanggil') },
  })
  assert.match(internal.pathname, /r2-file/)
})

test('SSRF: redirect ke alamat internal ditolak di hop berikutnya; redirect publik diikuti maks 3', async () => {
  const lookupPublik = async () => [{ address: '93.184.216.34' }]
  const fetchKeInternal = (async () =>
    new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/meta' } })) as typeof fetch
  await assert.rejects(
    () => fetchAman('https://cdn.example/x.png', { maksBytes: 1024, lookup: lookupPublik, fetchImpl: fetchKeInternal }),
    /internal/,
  )

  let panggilan = 0
  const fetchRedirectTerus = (async () => {
    panggilan++
    return new Response(null, { status: 302, headers: { Location: `https://cdn.example/hop${panggilan}.png` } })
  }) as typeof fetch
  await assert.rejects(
    () => fetchAman('https://cdn.example/x.png', { maksBytes: 1024, lookup: lookupPublik, fetchImpl: fetchRedirectTerus }),
    /melewati 3 redirect/,
  )
  assert.equal(panggilan, 4) // awal + 3 redirect yang diikuti
})

test('unduhan streaming berhenti melewati batas byte (media karakter 8MB)', async () => {
  const lookupPublik = async () => [{ address: '93.184.216.34' }]
  const fetchBesar = (async () =>
    new Response(new Uint8Array(9 * 1024 * 1024), {
      status: 200,
      headers: { 'Content-Type': 'image/png' },
    })) as typeof fetch
  await assert.rejects(
    () => fetchAman('https://cdn.example/besar.png', {
      maksBytes: 8 * 1024 * 1024, lookup: lookupPublik, fetchImpl: fetchBesar,
    }),
    /terlalu besar/,
  )
  const fetchKecil = (async () =>
    new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'image/png' } })) as typeof fetch
  const hasil = await fetchAman('https://cdn.example/kecil.png', {
    maksBytes: 8 * 1024 * 1024, lookup: lookupPublik, fetchImpl: fetchKecil,
  })
  assert.equal(hasil.buffer.length, 3)
  assert.equal(hasil.contentType, 'image/png')
})

test('whitelist model Gemini: hanya model produk, fallback hanya whitelist', () => {
  for (const model of STUDIO_ALLOWED_MODELS) {
    assert.ok(parseStudioTarget(`${model}:generateContent`), model)
  }
  for (const model of ['gemini-2.5-pro', 'gemini-3-pro-preview', 'gemini-3.8-flash-tts', 'gemini-apa-saja']) {
    assert.equal(parseStudioTarget(`${model}:generateContent`), null, model)
  }
  assert.equal(parseStudioTarget('gemini-3-flash-preview:deleteModel'), null)
  for (const model of studioModelOrder('gemini-3-flash-preview')) {
    assert.ok(STUDIO_ALLOWED_MODELS.has(model), model)
  }
  assert.deepEqual(studioModelOrder('gemini-2.5-pro'), [])
})

test('kuota Gemini atomik: reservasi paralel tidak melewati cap', async () => {
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('studio_ai_daily_cap', '3', CURRENT_TIMESTAMP)",
  ).run()
  const hasil = await Promise.all(
    Array.from({ length: 10 }, async () => reserveStudioUsage(PRO_ID, 'gemini-3-flash-preview', 'generateContent')),
  )
  assert.equal(hasil.filter((h) => h.ok).length, 3)
  assert.equal(hasil.filter((h) => !h.ok).length, 7)
  const row = db.prepare('SELECT COUNT(*) AS n FROM studio_ai_usage WHERE user_id = ?').get(PRO_ID) as any
  assert.equal(Number(row.n), 3)
})
