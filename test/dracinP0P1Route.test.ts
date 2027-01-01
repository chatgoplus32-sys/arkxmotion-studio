// ─── P0+P1 route Drama Cina / Animasi / relay Gemini ────────────────────────
// Satu-batch-aktif juga di retry/finishing/merge batch lama, validasi
// voiceover/dialog server (tidak dipotong diam-diam), cap body relay
// Gemini + bucket transkripsi terpisah, snapshot episode utuh
// (rasio+sheet+foto wajah), draft_updated_at, sisa kuota Gemini, dan
// error selalu {message} manusia. Admin+member sama.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-dracin-p0p1-route.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-dracin-p0p1'
process.env.JWT_SECRET = JWT_SECRET
process.env.GEMINI_API_KEY = ''

const db = (await import('../server/db.js')).default as any
const dracinRoutes = (await import('../server/routes/dracin.js')).default
const animasiRoutes = (await import('../server/routes/animasi.js')).default
const studioAiModule = await import('../server/routes/studioAi.js')
const { batasiBodyRelayGemini, apakahTranskripsiGemini, MAKS_OUTPUT_TOKENS } = studioAiModule

const PRO_ID = 31
const ADMIN_ID = 32
const FREE_ID = 33
const LISENSI_ID = 34
const token = (id: number, role = 'user') => jwt.sign({ id, email: `u${id}@test.local`, role }, JWT_SECRET)

const app = express()
app.use(express.json({ limit: '50mb' }))
app.use('/api/dracin', dracinRoutes)
app.use('/api/animasi', animasiRoutes)
app.use('/api/public/studio-ai', studioAiModule.default)

let server: ReturnType<typeof app.listen>
let base = ''
const fetchAsli = globalThis.fetch

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const insert = db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, ?, 'x', ?, ?, 1, ?)",
  )
  insert.run(PRO_ID, 'pro@test.local', 'Pro', 'user', 'pro')
  insert.run(ADMIN_ID, 'admin@test.local', 'Admin', 'admin', 'pro')
  insert.run(FREE_ID, 'free@test.local', 'Free', 'user', 'free')
  insert.run(LISENSI_ID, 'lisensi@test.local', 'Lisensi', 'user', 'pro')
  db.prepare(
    "INSERT INTO license_memberships (user_id, kind, status, period_start, period_end) VALUES (?, 'MONTHLY_LICENSE', 'EXPIRED', datetime('now','-40 days'), datetime('now','-10 days'))",
  ).run(LISENSI_ID)
})

beforeEach(() => {
  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
  db.prepare('DELETE FROM nexabot_topup').run()
  db.prepare('DELETE FROM nexabot_balance').run()
  db.prepare('DELETE FROM studio_ai_usage').run()
  try { db.prepare('DELETE FROM studio_ai_transkrip_usage').run() } catch { /* tabel dibuat malas */ }
  db.prepare("DELETE FROM app_settings WHERE key IN ('studio_ai_daily_cap','studio_gemini_key')").run()
  const saldo = db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, ?)')
  saldo.run(PRO_ID, 100_000)
  saldo.run(ADMIN_ID, 0)
  globalThis.fetch = fetchAsli
})

after(() => { globalThis.fetch = fetchAsli; server.close() })

async function req(pathname: string, opts: { method?: string; id?: number; role?: string; body?: unknown } = {}) {
  const res = await fetchAsli(`${base}${pathname}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token(opts.id ?? PRO_ID, opts.role || 'user')}`,
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, json: (await res.json().catch(() => null)) as any }
}

const SHEET = 'https://127.0.0.1/sheet.png'
function bodyDracin(ubah: Record<string, unknown> = {}) {
  return {
    scenes: Array.from({ length: 6 }, (_, i) => ({
      scene: i + 1,
      role: i === 0 ? 'Hook' : 'Scene',
      voiceover: `Sari: "Dialog scene ${i + 1}, aku tidak akan menyerah."`,
      video_prompt: `Adegan istana ${i + 1}. Sari berkata, "Dialog scene ${i + 1}."`,
    })),
    aspectRatio: '9:16',
    duration: 15,
    mediaByScene: Array.from({ length: 6 }, () => [{ tokohId: 'c1', url: SHEET }]),
    ...ubah,
  }
}

function buatBatchDb(userId: number, mode: string, status: string, sceneStatus = 'error') {
  const info = db.prepare('INSERT INTO animasi_batch (user_id, input_json, status) VALUES (?, ?, ?)')
    .run(userId, JSON.stringify({ mode, scenes: [] }), status)
  const batchId = Number(info.lastInsertRowid)
  const ins = db.prepare(
    "INSERT INTO animasi_batch_scene (batch_id, idx, status, final_url, upstream_job_id, watermark_bersih) VALUES (?, ?, ?, ?, ?, 1)",
  )
  for (let i = 0; i < 6; i++) {
    ins.run(batchId, i, i === 0 ? sceneStatus : 'done', 'https://127.0.0.1/final.mp4', `job-${i}`)
  }
  return batchId
}

// ─── (a) satu batch aktif di retry/finishing/merge batch lama ───────────────

test('retry/finishing/merge batch lama ditolak 429 + message bila episode lain aktif (member+admin)', async () => {
  for (const [id, role] of [[PRO_ID, 'user'], [ADMIN_ID, 'admin']] as const) {
    db.prepare('DELETE FROM animasi_batch_scene').run()
    db.prepare('DELETE FROM animasi_batch').run()
    const lama = buatBatchDb(id, 'dracin', 'failed', 'error')
    buatBatchDb(id, 'dracin', 'running', 'generating')
    for (const aksi of ['retry-scene', 'finishing-ulang', 'merge']) {
      const { status, json } = await req(`/api/dracin/batches/${lama}/${aksi}`, {
        method: 'POST', id, role, body: { idx: 0 },
      })
      assert.equal(status, 429, `${aksi} role=${role}: ${JSON.stringify(json)}`)
      assert.match(json.message, /episode Drama Cina lain yang sedang diproses/)
      assert.equal(json.error, json.message)
    }
  }
})

test('tanpa batch aktif lain retry batch lama lolos gerbang; batch Animasi aktif tidak memblokir Dracin', async () => {
  const lama = buatBatchDb(PRO_ID, 'dracin', 'failed', 'error')
  buatBatchDb(PRO_ID, 'animasi', 'running', 'generating') // mode lain: tidak memblokir
  const { status, json } = await req(`/api/dracin/batches/${lama}/retry-scene`, { method: 'POST', body: { idx: 0 } })
  assert.equal(status, 200, JSON.stringify(json))
})

test('retry batch Animasi lama ditolak 429 bila batch Animasi lain aktif', async () => {
  const lama = buatBatchDb(PRO_ID, 'animasi', 'failed', 'error')
  buatBatchDb(PRO_ID, 'animasi', 'queued', 'queued')
  const { status, json } = await req(`/api/animasi/batches/${lama}/retry-scene`, { method: 'POST', body: { idx: 0 } })
  assert.equal(status, 429, JSON.stringify(json))
  assert.match(json.message, /batch ARKX Animasi lain/)
})

// ─── (b) validasi voiceover/dialog ──────────────────────────────────────────

test('scene dialog voiceover kosong ditolak; dialog tanpa label/kutipan ditolak; >2500 ditolak eksplisit', async () => {
  const kosong = bodyDracin()
  ;(kosong.scenes[1] as any).voiceover = ''
  let hasil = await req('/api/dracin/batches', { method: 'POST', body: kosong })
  assert.equal(hasil.status, 400, JSON.stringify(hasil.json))
  assert.match(hasil.json.message, /scene dialog.*kosong/i)

  const tanpaLabel = bodyDracin()
  ;(tanpaLabel.scenes[0] as any).voiceover = 'aku tidak akan menyerah begitu saja'
  hasil = await req('/api/dracin/batches', { method: 'POST', body: tanpaLabel })
  assert.equal(hasil.status, 400, JSON.stringify(hasil.json))
  assert.match(hasil.json.message, /belum terdeteksi sebagai dialog/)

  const kepanjangan = bodyDracin()
  ;(kepanjangan.scenes[2] as any).voiceover = `Sari: "${'a'.repeat(2600)}"`
  hasil = await req('/api/dracin/batches', { method: 'POST', body: kepanjangan })
  assert.equal(hasil.status, 400, JSON.stringify(hasil.json))
  assert.match(hasil.json.message, /maks 2\.500/)
  assert.match(hasil.json.message, /tidak dipotong otomatis/)
  const n = db.prepare('SELECT COUNT(*) AS n FROM animasi_batch').get() as any
  assert.equal(Number(n.n), 0, 'batch tidak boleh dibuat saat validasi gagal')
})

test('dialog sah diterima; scene tanpa tanda dialog boleh voiceover kosong (longgar)', async () => {
  const sah = await req('/api/dracin/batches', { method: 'POST', body: bodyDracin() })
  assert.equal(sah.status, 201, JSON.stringify(sah.json))

  db.prepare('DELETE FROM animasi_batch_scene').run()
  db.prepare('DELETE FROM animasi_batch').run()
  const bisu = bodyDracin({
    scenes: Array.from({ length: 6 }, (_, i) => ({
      scene: i + 1, role: 'Scene', voiceover: '', video_prompt: `Pemandangan istana ${i + 1} tanpa ucapan.`,
    })),
  })
  const hasilBisu = await req('/api/dracin/batches', { method: 'POST', body: bisu })
  assert.equal(hasilBisu.status, 201, JSON.stringify(hasilBisu.json))
})

test('snapshot episode lines menandai scene dialog walau prompt tanpa kutipan', async () => {
  const body = bodyDracin({
    scenes: Array.from({ length: 6 }, (_, i) => ({
      scene: i + 1, role: 'Scene', voiceover: '', video_prompt: `Adegan ${i + 1}.`,
    })),
    episode: {
      cerita: 'Uji', tokoh: [{ id: 'c1', nama: 'Sari' }],
      scenes: Array.from({ length: 6 }, () => ({ lines: [{ who: 'c1', text: 'Halo' }] })),
    },
  })
  const { status, json } = await req('/api/dracin/batches', { method: 'POST', body })
  assert.equal(status, 400, JSON.stringify(json))
  assert.match(json.message, /scene dialog/)
})

// ─── (d) snapshot utuh + (P0-3) draft_updated_at ────────────────────────────

test('snapshot episode memuat rasio+sheet+foto wajah+media dan draft_updated_at dikembalikan', async () => {
  const draft = 1767225600000
  const body = bodyDracin({
    aspectRatio: '16:9',
    draft_updated_at: draft,
    sheetImages: { c1: { url: 'https://127.0.0.1/sheet-sari.png', sidik: 'x' }, c2: 'bukan-url' },
    referensiWajah: { c1: 'https://127.0.0.1/wajah-sari.png' },
    episode: {
      cerita: 'Sari bangkit', tokoh: [{ id: 'c1', nama: 'Sari' }], lokasi: [], episode: 2,
      rencana: {}, scenes: [],
    },
  })
  const { status, json } = await req('/api/dracin/batches', { method: 'POST', body })
  assert.equal(status, 201, JSON.stringify(json))
  assert.equal(json.batch.draft_updated_at, draft)
  const ep = json.batch.input.episode
  assert.equal(ep.aspectRatio, '16:9')
  assert.equal(ep.sheetImages.c1, 'https://127.0.0.1/sheet-sari.png')
  assert.equal(ep.sheetImages.c2, undefined, 'URL sheet rusak tidak disimpan')
  assert.equal(ep.referensiWajah.c1, 'https://127.0.0.1/wajah-sari.png')
  assert.equal(ep.mediaByScene[0][0].url, SHEET)
  assert.equal(ep.draft_updated_at, draft)
  assert.equal(json.batch.input.draft_updated_at, draft)
  assert.equal(ep.cerita, 'Sari bangkit', 'isi snapshot klien dipertahankan')
})

test('klien lama tanpa sheet eksplisit: sheet snapshot diturunkan dari mediaByScene; draft ISO dinormalisasi', async () => {
  const body = bodyDracin({ episode: { cerita: 'Lama', tokoh: [], draft_updated_at: '2027-01-01T12:00:00.000Z' } })
  const { status, json } = await req('/api/dracin/batches', { method: 'POST', body })
  assert.equal(status, 201, JSON.stringify(json))
  assert.equal(json.batch.input.episode.sheetImages.c1, SHEET)
  assert.equal(json.batch.input.episode.aspectRatio, '9:16')
  assert.equal(json.batch.draft_updated_at, '2027-01-01T12:00:00.000Z')
})

// ─── (f) error {message} manusia ────────────────────────────────────────────

test('pro_required dan license_expired berpasangan message manusia; 404 juga {message}', async () => {
  const free = await req('/api/dracin/batches', { method: 'POST', id: FREE_ID, body: bodyDracin() })
  assert.equal(free.status, 403)
  assert.equal(free.json.error, 'pro_required')
  assert.match(free.json.message, /hanya untuk member Pro/)

  const lisensi = await req('/api/dracin/batches', { method: 'POST', id: LISENSI_ID, body: bodyDracin() })
  assert.equal(lisensi.status, 403, JSON.stringify(lisensi.json))
  assert.equal(lisensi.json.error, 'license_expired')
  assert.match(lisensi.json.message, /Lisensi bulananmu sudah kedaluwarsa/)
  assert.doesNotMatch(lisensi.json.message, /license_expired/)

  const tidakAda = await req('/api/dracin/batches/99999')
  assert.equal(tidakAda.status, 404)
  assert.equal(tidakAda.json.message, 'Batch tidak ditemukan')
})

// ─── (c) cap relay + bucket transkripsi ─────────────────────────────────────

test('batasiBodyRelayGemini: maxOutputTokens dijepit, inline/body kegedean ditolak 413', () => {
  const jepit = batasiBodyRelayGemini({
    contents: [{ parts: [{ text: 'halo' }] }],
    generationConfig: { maxOutputTokens: 999_999, candidateCount: 4, temperature: 0.7 },
  })
  assert.equal(jepit.ok, true)
  if (jepit.ok) {
    assert.equal(jepit.body.generationConfig.maxOutputTokens, MAKS_OUTPUT_TOKENS)
    assert.equal(jepit.body.generationConfig.candidateCount, 1)
    assert.equal(jepit.body.generationConfig.temperature, 0.7)
    assert.equal(jepit.transkripsi, false)
  }
  const inlineBesar = batasiBodyRelayGemini({
    contents: [{ parts: [{ text: 'transkrip ini' }, { inlineData: { mimeType: 'audio/wav', data: 'a'.repeat(8_000_001) } }] }],
  })
  assert.equal(inlineBesar.ok, false)
  if (!inlineBesar.ok) assert.equal(inlineBesar.status, 413)
  const bodyBesar = batasiBodyRelayGemini({ contents: [{ parts: [{ text: 'x'.repeat(9_600_000) }] }] })
  assert.equal(bodyBesar.ok, false)
  if (!bodyBesar.ok) assert.equal(bodyBesar.status, 413)
})

test('deteksi transkripsi: audio+instruksi transkrip ya; foto generate bukan', () => {
  assert.equal(apakahTranskripsiGemini({
    contents: [{ parts: [{ text: 'Transkrip audio ini ke teks' }, { inlineData: { mimeType: 'audio/wav', data: 'aa' } }] }],
  }), true)
  assert.equal(apakahTranskripsiGemini({
    contents: [{ parts: [{ text: 'Buat narasi produk ini' }, { inlineData: { mimeType: 'image/png', data: 'aa' } }] }],
  }), false)
  assert.equal(apakahTranskripsiGemini({
    contents: [{ parts: [{ text: 'Analisis video ini' }, { inlineData: { mimeType: 'video/mp4', data: 'aa' } }] }],
  }), false)
})

function stubUpstreamGemini() {
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )) as typeof fetch
}

test('kuota transkripsi bucket sendiri: habis tidak memblokir generate, usage melaporkan keduanya', async () => {
  db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('studio_ai_daily_cap', '2', CURRENT_TIMESTAMP)").run()
  db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('studio_gemini_key', 'kunci-uji', CURRENT_TIMESTAMP)").run()
  stubUpstreamGemini()
  const bodyTranskrip = {
    contents: [{ parts: [{ text: 'Transkrip audio ini' }, { inlineData: { mimeType: 'audio/wav', data: 'aa' } }] }],
  }
  const url = '/api/public/studio-ai/v1beta/models/gemini-3-flash-preview:generateContent'
  for (let i = 0; i < 2; i++) {
    const hasil = await req(url, { method: 'POST', body: bodyTranskrip })
    assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  }
  const ketiga = await req(url, { method: 'POST', body: bodyTranskrip })
  assert.equal(ketiga.status, 429, JSON.stringify(ketiga.json))
  assert.match(ketiga.json.message, /Batas transkripsi AI Studio/)
  assert.equal(ketiga.json.error.message, ketiga.json.message)

  const generate = await req(url, { method: 'POST', body: { contents: [{ parts: [{ text: 'Buat rencana cerita' }] }] } })
  assert.equal(generate.status, 200, 'generate tetap jalan walau bucket transkripsi habis')

  const usage = await req('/api/public/studio-ai/usage')
  assert.equal(usage.status, 200)
  assert.equal(usage.json.used, 1)
  assert.equal(usage.json.remaining, 1)
  assert.equal(usage.json.sisaKuotaGemini, 1)
  assert.equal(usage.json.transkripsi.used, 2)
  assert.equal(usage.json.transkripsi.remaining, 0)
  assert.equal(usage.json.transkripsi.tercapai, true)
})

test('body relay kegedean ditolak 413 {message} sebelum kuota terpakai', async () => {
  db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('studio_gemini_key', 'kunci-uji', CURRENT_TIMESTAMP)").run()
  stubUpstreamGemini()
  const hasil = await req('/api/public/studio-ai/v1beta/models/gemini-3-flash-preview:generateContent', {
    method: 'POST',
    body: { contents: [{ parts: [{ text: 'x'.repeat(9_600_000) }] }] },
  })
  assert.equal(hasil.status, 413, JSON.stringify(hasil.json).slice(0, 200))
  assert.match(hasil.json.message, /terlalu besar/)
  const usage = await req('/api/public/studio-ai/quota')
  assert.equal(usage.json.used, 0)
  assert.equal(usage.json.transkripsi.used, 0)
})

test('Generate Lagi scene done bersih: retry polos 409, generate_lagi antre submit baru', async () => {
  const batchId = buatBatchDb(PRO_ID, 'dracin', 'done', 'done')
  const polos = await req(`/api/dracin/batches/${batchId}/retry-scene`, { method: 'POST', body: { idx: 0 } })
  assert.equal(polos.status, 409, JSON.stringify(polos.json))
  const lagi = await req(`/api/dracin/batches/${batchId}/retry-scene`, { method: 'POST', body: { idx: 0, generate_lagi: true } })
  assert.equal(lagi.status, 200, JSON.stringify(lagi.json))
  assert.equal(lagi.json.retry_mode, 'submit-baru')
  const scene = db.prepare('SELECT status, upstream_job_id FROM animasi_batch_scene WHERE batch_id = ? AND idx = 0').get(batchId) as any
  assert.equal(scene.status, 'queued')
  assert.equal(scene.upstream_job_id, '')
})
