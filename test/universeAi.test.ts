// ─── Test provider ARKX Studio ───────────────────────────────────────────────
// Katalog MVP (teks/foto/frame saja) + wallet combo + relay tiket. Semua
// fetch upstream di-stub lokal — tidak ada request ke api.universeai.id dan
// tidak memakai API key asli.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import {
  UNIVERSEAI_MODELS,
  UNIVERSEAI_MODEL_PRICES,
  getUniverseAiPrice,
  parseUniverseAiComboKey,
  parseUniverseAiModelValue,
  universeAiCatalogEntries,
  universeAiComboKey,
  getUniverseAiModeSpec,
  universeAiMotionCatalogEntries,
  universeAiImageToVideoCatalogEntries,
} from '../shared/universeaiSpec.js'
import {
  buildUniverseAiPayload,
  getUniverseAiParsed,
  parseUniverseAiSubmit,
  parseUniverseAiTask,
  pollUniverseAiStatus,
} from '../src/lib/universeai.js'
import { pickUniverseAiTaskIds } from '../shared/universeaiTaskId.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-universeai.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-universeai-secret'
process.env.JWT_SECRET = JWT_SECRET
process.env.UNIVERSEAI_MASTER_API_KEY = 'uai_test_master'

const upstreamCalls: Array<{ method: string; path: string; auth: string; idem: string }> = []
const upstream = express()
upstream.use(express.json())
upstream.get('/v1/balance', (req, res) => {
  upstreamCalls.push({ method: 'GET', path: '/v1/balance', auth: String(req.headers.authorization || ''), idem: '' })
  res.json({ data: { balance_rupiah: 500000, credits: 5000, spent_today_rupiah: 0, daily_limit_rupiah: 1000000, max_concurrent: 10 } })
})
upstream.post('/v1/generate', (req, res) => {
  upstreamCalls.push({ method: 'POST', path: '/v1/generate', auth: String(req.headers.authorization || ''), idem: String(req.headers['idempotency-key'] || '') })
  // Upstream nyata bisa mengirim id pesanan DAN task_id: polling wajib
  // memakai task_id (dulu id pesanan -> GET /tasks/<id> selalu 400).
  res.status(201).json({ data: { id: 'order-123', task_id: 'task-123', status: 'processing', cost_rupiah: 180, credits: 2 } })
})
upstream.get('/v1/tasks/:id', (req, res) => {
  res.json({ data: { id: req.params.id, status: 'succeeded', output_url: 'https://b2.example.test/out.mp4', cost_rupiah: 180 } })
})
let upstreamServer: ReturnType<typeof upstream.listen>
upstreamServer = upstream.listen(0, '127.0.0.1')
await new Promise<void>((resolve) => upstreamServer.once('listening', resolve))
process.env.UNIVERSEAI_BASE = `http://127.0.0.1:${(upstreamServer.address() as AddressInfo).port}/v1`

const db = (await import('../server/db.js')).default as any
const { validateUniverseAiPayload } = await import('../server/routes/publicUniverseAi.js')
const universeAiWalletRoutes = (await import('../server/routes/universeaiWallet.js')).default
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default
const publicUniverseAi = (await import('../server/routes/publicUniverseAi.js')).default
const { QRIS_TABLES } = await import('../server/lib/qrisPayment.js')
const { providerUnitCharge } = await import('../server/lib/providerPricing.js')
const { PROVIDER_IDS } = await import('../server/lib/providerPricing.js')
const { petakanStatusUniverseAi, pollUniverseAiJobKandidat } = await import('../server/lib/queueWorker.js')
const generationJobsRoutes = (await import('../server/routes/generationJobs.js')).default

const app = express()
app.use(express.json())
app.use('/api/universeai-wallet', universeAiWalletRoutes)
app.use('/api/admin/topup', adminTopupRoutes)
app.use('/api/public/universeai', publicUniverseAi)
app.use('/api/generation-jobs', generationJobsRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
const token = jwt.sign({ id: 1, email: 'universeai@test.local', role: 'user' }, JWT_SECRET)

before(async () => {
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (1, 'universeai@test.local', 'x', 'ARKX Studio Test', 'user', 1)",
  ).run()
  db.prepare('INSERT INTO universeai_balance (user_id, balance) VALUES (1, 100000)').run()
  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  server?.close()
  upstreamServer?.close()
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('katalog: semua entri punya combo harga, parse combo & harga server sinkron', () => {
  const entries = universeAiCatalogEntries()
  assert.ok(entries.length > 20)
  for (const e of entries) {
    assert.ok(e.combos.length > 0, e.value)
    const parsed = parseUniverseAiModelValue(e.value)
    assert.ok(parsed, e.value)
    assert.equal(parsed.spec.id, e.apiModel)
    assert.equal(parsed.mode.value, e.mode)
  }
  assert.equal(getUniverseAiPrice('omni_flash_i2v', 't2v', '15 detik', '720p'), 540)
  assert.equal(getUniverseAiPrice('muse_ai', 'image-to-video', '10 detik', '720p'), 180)
  assert.equal(getUniverseAiPrice('seedance_pro_video', 'image-to-video', '15', '720p'), 12600)
  // Mode tanpa tabel harga di docs tidak ditawarkan (tidak ada harga dikarang).
  assert.equal(getUniverseAiPrice('seedance_pro_video', 'video-to-video', '15', '720p'), null)
  const combo = universeAiComboKey('seedance_flash_plus', 'image-to-video', '30', '720p')
  assert.deepEqual(parseUniverseAiComboKey(combo), {
    apiModel: 'seedance_flash_plus', mode: 'image-to-video', duration: '30', resolution: '720p', price: 21600,
  })
  assert.equal(parseUniverseAiComboKey('bukan-combo'), null)
  assert.equal(UNIVERSEAI_MODEL_PRICES[combo], 21600)
  assert.equal(providerUnitCharge('universeai', combo), 21600)
  assert.ok(PROVIDER_IDS.includes('universeai'))
})

test('buildUniverseAiPayload: durasi/resolusi dari combo, validasi jumlah foto & prompt', () => {
  const parsed = getUniverseAiParsed('ua:seedance_pro_video:image-to-video')!
  const built = buildUniverseAiPayload(parsed, {
    prompt: 'kucing berjalan', imageUrls: ['https://x.test/a.jpg', 'https://x.test/b.jpg'],
    aspectRatio: '9:16', duration: 15, resolution: '720p',
  })
  assert.equal(built.payload.model, 'seedance_pro_video')
  assert.equal(built.payload.duration, '15')
  assert.equal(built.comboKey, 'seedance_pro_video|image-to-video|15|720p')
  assert.equal(built.price, 12600)
  assert.throws(
    () => buildUniverseAiPayload(parsed, { prompt: 'x', imageUrls: [], aspectRatio: '9:16' }),
    /membutuhkan 1-10 foto/,
  )
  assert.throws(
    () => buildUniverseAiPayload(parsed, { prompt: 'x'.repeat(15001), imageUrls: ['https://x.test/a.jpg'] }),
    /Prompt maksimal/,
  )

  // Model durasi tetap upstream (omni/muse): duration TIDAK dikirim.
  const omni = getUniverseAiParsed('ua:omni_flash_i2v:t2v')!
  const omniBuilt = buildUniverseAiPayload(omni, { prompt: 'ombak', aspectRatio: '9:16' })
  assert.equal('duration' in omniBuilt.payload, false)
  assert.equal(omniBuilt.price, 540)
  assert.equal(omniBuilt.comboKey, 'omni_flash_i2v|t2v|15 detik|720p')
})

test('parse submit/status klien', () => {
  assert.deepEqual(parseUniverseAiSubmit(201, { success: true, task_id: 't1', cost_rupiah: 540 }), { taskId: 't1', costRupiah: 540 })
  // task_id bersarang menang atas id generik (id pesanan bukan id tugas).
  const nested = parseUniverseAiSubmit(201, { success: true, data: { id: 'order-1', task_id: 'task-9' } })
  assert.equal(nested.taskId, 'task-9')
  assert.deepEqual(nested.altTaskIds, ['order-1'], 'id lain disimpan sebagai alternatif')
  assert.equal(parseUniverseAiSubmit(201, { success: true, data: { id: 'task-only' } }).taskId, 'task-only')
  // job_id juga lebih spesifik daripada id generik.
  assert.equal(pickUniverseAiTaskIds({ data: { id: 'order-1', job_id: 'job-7' } })[0], 'job-7')
  assert.throws(() => parseUniverseAiSubmit(402, { success: false, code: 'INSUFFICIENT_BALANCE' }), /tidak cukup/)
  assert.deepEqual(parseUniverseAiTask({ status: 'succeeded', output_url: 'https://b2.test/o.mp4' }), { kind: 'success', url: 'https://b2.test/o.mp4' })
  // Semua sinonim selesai + output_url tanpa status final juga sukses
  // (upstream nyata memakai 'succeeded', sinonim lain jangan sampai nyangkut).
  for (const st of ['completed', 'done', 'success', 'finished', 'ready']) {
    assert.deepEqual(parseUniverseAiTask({ data: { status: st, output_url: 'https://b2.test/o.mp4' } }), { kind: 'success', url: 'https://b2.test/o.mp4' }, st)
  }
  assert.deepEqual(parseUniverseAiTask({ output_url: 'https://b2.test/o.mp4' }), { kind: 'success', url: 'https://b2.test/o.mp4' })
  assert.equal(parseUniverseAiTask({ status: 'cancelled' }).kind, 'failed')
  assert.equal(parseUniverseAiTask({ status: 'processing', output_url: 'https://b2.test/o.mp4' }).kind, 'processing')
  assert.equal(parseUniverseAiTask({ data: { status: 'processing' } }).kind, 'processing')
  assert.equal(parseUniverseAiTask({ status: 'failed', error_code: 'CONTENT_POLICY' }).kind, 'failed')
  // Output kedaluwarsa tanpa URL: gagal terminal yang jelas, bukan polling tanpa akhir.
  const kedaluwarsa = parseUniverseAiTask({ status: 'succeeded', output_url: null, output_expired: true })
  assert.equal(kedaluwarsa.kind, 'failed')
  if (kedaluwarsa.kind === 'failed') assert.equal(kedaluwarsa.code, 'OUTPUT_EXPIRED')
})

test('ImageToVideo: log selesai ARKX Studio dicatat sesudah poll berhasil', () => {
  // Regresi nyata 16 Des 2026: generate selesai + notif terkirim, tetapi
  // log panel berhenti di baris poll indeks terakhir karena cabang
  // universeai tidak pernah mencatat baris selesai.
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'ImageToVideo.tsx'), 'utf8')
  const branchIdx = src.indexOf("provider === 'universeai'")
  const pollIdx = src.indexOf('pollUniverseAiStatus(taskId', branchIdx)
  const doneIdx = src.indexOf('[3/3] ✅ Video ARKX Studio selesai', branchIdx)
  assert.ok(branchIdx >= 0 && pollIdx > branchIdx, 'cabang universeai harus mem-poll status')
  assert.ok(doneIdx > pollIdx, 'log selesai harus dicatat sesudah poll berhasil di cabang yang sama')
})

test('poll mencoba id alternatif saat id utama ditolak upstream', async () => {
  const calls: string[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any) => {
    const url = String(input)
    calls.push(url)
    if (url.includes('/status/task-primary')) {
      return Response.json({ status: 'error', success: false, error: 'API Key not found' }, { status: 400 })
    }
    return Response.json({ success: true, status: 'succeeded', output_url: 'https://b2.test/x.mp4' })
  }) as typeof fetch
  try {
    const r = await pollUniverseAiStatus('task-primary', {
      altTaskIds: ['order-1'],
      intervalMs: 1, // dijepit server ke minimum 3 detik
      maxTotalMs: 20000,
      onLog: () => {},
    })
    assert.equal(r.url, 'https://b2.test/x.mp4')
    assert.equal(calls.length, 2)
    assert.match(calls[0]!, /status\/task-primary/)
    assert.match(calls[1]!, /status\/order-1/, 'id alternatif dicoba setelah 400')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('poll menahan 400 API Key not found sebagai sementara lalu berhasil', async () => {
  let calls = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any) => {
    const url = String(input)
    if (url.includes('127.0.0.1') || url.includes('localhost')) return originalFetch(input)
    calls++
    if (calls <= 2) {
      return Response.json({ error: { code: 'INVALID_REQUEST', message: 'API Key not found' } }, { status: 400 })
    }
    return Response.json({ success: true, status: 'succeeded', output_url: 'https://b2.test/late.mp4' })
  }) as typeof fetch
  try {
    const r = await pollUniverseAiStatus('task-lambat', { intervalMs: 3000, maxTotalMs: 120000, onLog: () => {} })
    assert.equal(r.url, 'https://b2.test/late.mp4')
    assert.equal(calls, 3, 'dua 400 awal ditahan sebagai sementara, ketiga berhasil')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('poll menahan banyak 400 belum terindeks tanpa spam log lalu berhasil', async () => {
  let calls = 0
  const logs: string[] = []
  const statuses: Array<[string, number]> = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any) => {
    const url = String(input)
    if (url.includes('127.0.0.1') || url.includes('localhost')) return originalFetch(input)
    calls++
    if (calls <= 20) {
      return Response.json({ error: { code: 'INVALID_REQUEST', message: 'API Key not found (task belum terindeks, coba lagi)' } }, { status: 400 })
    }
    return Response.json({ success: true, status: 'succeeded', output_url: 'https://b2.test/late-indexed.mp4' })
  }) as typeof fetch
  try {
    const r = await pollUniverseAiStatus('task-index-lambat', {
      intervalMs: 3000,
      maxTotalMs: 120000,
      sleep: async () => {},
      onLog: (msg) => logs.push(msg),
      onStatus: (text, pct) => statuses.push([text, pct]),
    })
    assert.equal(r.url, 'https://b2.test/late-indexed.mp4')
    assert.equal(calls, 21, '20 penolakan indeks awal tidak mematikan polling')
    assert.ok(logs.length <= 5, `log 400 awal harus jarang, diterima ${logs.length}: ${logs.join(' | ')}`)
    assert.ok(statuses.some(([text]) => text.includes('Menunggu task terindeks')), 'status harus menjelaskan fase indeks awal')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('poll berhenti pada batas 180 untuk 400 selang-seling (tidak berputar tanpa akhir)', async () => {
  let calls = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any) => {
    const url = String(input)
    if (url.includes('127.0.0.1') || url.includes('localhost')) return originalFetch(input)
    calls++
    if (calls % 2 === 1) {
      return Response.json({ error: { code: 'INVALID_REQUEST', message: 'API Key not found' } }, { status: 400 })
    }
    return Response.json({ success: true, status: 'processing' })
  }) as typeof fetch
  try {
    await assert.rejects(
      pollUniverseAiStatus('task-selalulambat', {
        intervalMs: 3000,
        maxTotalMs: 10 * 60 * 1000,
        sleep: async () => {},
        onLog: () => {},
      }),
      /Pemantauan ARKX Studio terputus/,
    )
    assert.ok(calls >= 350 && calls <= 365, `rentetan 400 harus berhenti di anggaran indeks 180 (sekitar 359 panggilan berselang-seling), calls=${calls}`)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('poll pulih dari token app kedaluwarsa di tengah jalan (refresh lalu lanjut)', async () => {
  let calls = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any) => {
    const url = String(input)
    if (url.includes('127.0.0.1') || url.includes('localhost')) return originalFetch(input)
    calls++
    if (calls === 1) {
      return Response.json(
        { status: 'error', success: false, error: 'Kunci ARKX Studio milik server hanya untuk member yang login. Tanpa akun app, tempel API key ARKX Studio Anda sendiri lewat header Authorization.' },
        { status: 401 },
      )
    }
    return Response.json({ success: true, status: 'succeeded', output_url: 'https://b2.test/pulih.mp4' })
  }) as typeof fetch
  try {
    const r = await pollUniverseAiStatus('task-token', { intervalMs: 3000, maxTotalMs: 60000, onLog: () => {} })
    assert.equal(r.url, 'https://b2.test/pulih.mp4')
    assert.equal(calls, 2, '401 identitas tidak mematikan pemantauan')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('appToken memprioritaskan token store dibanding localStorage basi', async () => {
  const g = globalThis as any
  const hadWindow = 'window' in g
  const hadLs = 'localStorage' in g
  const prevWindow = g.window
  const prevLs = g.localStorage
  const store = new Map<string, string>([['arkxmotion_token', 'token-stale-local']])
  g.window = g
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }
  try {
    const { useAuthStore } = await import('../src/stores/authStore.ts')
    const { appToken, relayAuthHeaders, SERVER_KEY } = await import('../src/lib/providerServerKey.ts')
    useAuthStore.setState({ token: 'token-store-baru' })
    assert.equal(appToken(), 'token-store-baru')
    assert.equal(relayAuthHeaders(SERVER_KEY)['X-App-Token'], 'token-store-baru')
    useAuthStore.setState({ token: null })
  } finally {
    if (hadWindow) g.window = prevWindow; else delete g.window
    if (hadLs) g.localStorage = prevLs; else delete g.localStorage
  }
})

test('validateUniverseAiPayload server: default resolusi, tolak mode di luar MVP & field asing', () => {
  const ok = validateUniverseAiPayload({
    model: 'seedance_official', mode: 'text-to-video', prompt: 'halaman', duration: '15', aspect: '9:16',
  })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.value.payload.resolution, '720p')
    assert.equal(ok.value.comboKey, 'seedance_official|text-to-video|15|720p')
  }
  const v2vNoVideo = validateUniverseAiPayload({
    model: 'seedance_official', mode: 'video-to-video', prompt: 'x', duration: '15', resolution: '720p', aspect: '9:16',
  })
  assert.equal(v2vNoVideo.ok, false)
  const v2v = validateUniverseAiPayload({
    model: 'seedance_official', mode: 'video-to-video', prompt: 'x', duration: '15', resolution: '720p', aspect: '9:16',
    video: 'https://x.test/ref.mp4',
  })
  assert.equal(v2v.ok, true)
  if (v2v.ok) {
    assert.equal(v2v.value.payload.video, 'https://x.test/ref.mp4')
    assert.equal(v2v.value.comboKey, 'seedance_official|video-to-video|15|720p')
  }
  // Motion control: prompt opsional, aspect auto tidak dikirim, video wajib.
  const motion = validateUniverseAiPayload({
    model: 'kmc_26_std', mode: 'image-to-video', aspect: '9:16',
    images: ['https://x.test/karakter.jpg'], video: 'https://x.test/gerakan.mp4',
  })
  assert.equal(motion.ok, true)
  if (motion.ok) {
    assert.equal('aspect' in motion.value.payload, false)
    assert.equal('prompt' in motion.value.payload, false)
    assert.equal(motion.value.comboKey, 'kmc_26_std|image-to-video|Ikut video (maks 30 detik)|720p')
  }
  const motionNoVideo = validateUniverseAiPayload({
    model: 'kmc_26_std', mode: 'image-to-video', images: ['https://x.test/karakter.jpg'],
  })
  assert.equal(motionNoVideo.ok, false)
  const tooMany = validateUniverseAiPayload({
    model: 'muse_ai', mode: 'image-to-video', prompt: 'x', aspect: '9:16',
    images: ['a', 'b', 'c', 'd', 'e'].map((c) => `https://x.test/${c}.jpg`),
  })
  assert.equal(tooMany.ok, false)
  const foreign = validateUniverseAiPayload({
    model: 'muse_ai', mode: 'image-to-video', prompt: 'x', aspect: '9:16',
    images: ['https://x.test/a.jpg'], video: 'https://x.test/v.mp4',
  })
  assert.equal(foreign.ok, false)
})

test('wallet: deduct per combo, combo asing ditolak, topup terdaftar di QRIS', async () => {
  assert.ok(QRIS_TABLES.some((t: any) => t.table === 'universeai_topup' && t.balanceTable === 'universeai_balance'))
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const bad = await fetch(`${base}/api/universeai-wallet/deduct`, {
    method: 'POST', headers,
    body: JSON.stringify({ model: 'seedance_pro_video|video-to-video|15|1080p', quantity: 1 }),
  })
  assert.equal(bad.status, 400)

  const res = await fetch(`${base}/api/universeai-wallet/deduct`, {
    method: 'POST', headers,
    body: JSON.stringify({ model: 'muse_ai|image-to-video|10 detik|720p', quantity: 1, batch_id: 'test-batch-1' }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  const data = await res.json()
  assert.equal(data.deducted, 180)
  assert.equal(data.balance, 99820)
  assert.ok(data.usage_id > 0)

  // Potongan saldo = harga API developer (bukan web): Kling 4.5 15dtk.
  const pix = await fetch(`${base}/api/universeai-wallet/deduct`, {
    method: 'POST', headers,
    body: JSON.stringify({ model: 'k45_video|text-to-video|15|480p', quantity: 1, batch_id: 'test-batch-kling45' }),
  })
  assert.equal(pix.status, 200, await pix.clone().text())
  const pixData = await pix.json()
  assert.equal(pixData.deducted, 13140)
  assert.equal(pixData.balance, 99820 - 13140)
  // Refund mengembalikan persis jumlah potongan yang sama.
  const refund = await fetch(`${base}/api/universeai-wallet/refund`, {
    method: 'POST', headers,
    body: JSON.stringify({ usage_id: pixData.usage_id }),
  })
  assert.equal(refund.status, 200, await refund.clone().text())
  const refundData = await refund.json()
  assert.equal(refundData.refunded, 13140)
  assert.equal(refundData.balance, 99820)
})

test('relay: tiket combo tidak cocok ditolak; combo cocok diteruskan dengan Idempotency-Key', async () => {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  // Deduct combo termurah (muse) untuk dipakai submit combo mahal → 402.
  const deduct = await fetch(`${base}/api/universeai-wallet/deduct`, {
    method: 'POST', headers,
    body: JSON.stringify({ model: 'muse_ai|image-to-video|10 detik|720p', quantity: 1, batch_id: 'test-batch-2' }),
  })
  const { usage_id } = await deduct.json()
  const mismatch = await fetch(`${base}/api/public/universeai/generate`, {
    method: 'POST',
    headers: { ...headers, 'X-App-Token': token, 'X-Provider-Charge': String(usage_id) },
    body: JSON.stringify({
      model: 'seedance_pro_video', mode: 'image-to-video', prompt: 'kucing',
      images: ['https://x.test/a.jpg'], duration: '15', resolution: '720p', aspect: '9:16',
    }),
  })
  assert.equal(mismatch.status, 402)

  // Refund tiket yang baru dibuang relay (claim dilepas tanpa job) lalu deduct ulang yang cocok.
  await fetch(`${base}/api/universeai-wallet/refund`, { method: 'POST', headers, body: JSON.stringify({ usage_id }) }).catch(() => {})
  const deduct2 = await fetch(`${base}/api/universeai-wallet/deduct`, {
    method: 'POST', headers,
    body: JSON.stringify({ model: 'muse_ai|image-to-video|10 detik|720p', quantity: 1, batch_id: 'test-batch-3' }),
  })
  const second = await deduct2.json()
  const okRes = await fetch(`${base}/api/public/universeai/generate`, {
    method: 'POST',
    headers: { ...headers, 'X-App-Token': token, 'X-Provider-Charge': String(second.usage_id), 'Idempotency-Key': 'test-order-1' },
    body: JSON.stringify({
      model: 'muse_ai', mode: 'image-to-video', prompt: 'kucing oranye',
      images: ['https://x.test/a.jpg'], aspect: '9:16',
    }),
  })
  assert.equal(okRes.status, 201, await okRes.clone().text())
  const submitted = await okRes.json()
  assert.equal(submitted.task_id, 'task-123', 'relay mengembalikan task_id, bukan id pesanan upstream')
  const owner = db.prepare('SELECT task_id FROM universeai_task_owner WHERE task_id = ?').get('task-123') as { task_id: string } | undefined
  assert.ok(owner, 'kepemilikan dicatat dengan task_id yang sama')
  assert.deepEqual(submitted.alt_task_ids, ['order-123'], 'id lain dikirim sebagai alternatif')
  const altOwner = db.prepare('SELECT task_id FROM universeai_task_owner WHERE task_id = ?').get('order-123') as { task_id: string } | undefined
  assert.ok(altOwner, 'id alternatif juga tercatat agar status-nya boleh dipoll')
  const genCall = upstreamCalls.find((c) => c.path === '/v1/generate')
  assert.equal(genCall?.auth, 'Bearer uai_test_master')
  assert.equal(genCall?.idem, 'test-order-1')

  const statusRes = await fetch(`${base}/api/public/universeai/status/task-123`, {
    headers: { 'X-App-Token': token },
  })
  assert.equal(statusRes.status, 200)
  const st = await statusRes.json()
  assert.equal(st.status, 'succeeded')
  assert.equal(st.output_url, 'https://b2.example.test/out.mp4')
})

test('queueWorker memetakan status task ARKX Studio', () => {
  assert.deepEqual(petakanStatusUniverseAi({ status: 'succeeded', output_url: 'https://b2.test/o.mp4' }), {
    keadaan: 'selesai', resultUrl: 'https://b2.test/o.mp4',
  })
  assert.equal(petakanStatusUniverseAi({ status: 'failed', error: 'brok' }).keadaan, 'gagal')
  assert.equal(petakanStatusUniverseAi({ status: 'cancelled' }).keadaan, 'gagal')
  assert.equal(petakanStatusUniverseAi({ status: 'processing' }).keadaan, 'berjalan')
  assert.equal(petakanStatusUniverseAi(null).keadaan, 'sementara')
  // Paritas klien: sinonim selesai + output_url tanpa status final = selesai.
  for (const st of ['completed', 'done', 'success', 'finished', 'ready']) {
    assert.deepEqual(petakanStatusUniverseAi({ status: st, output_url: 'https://b2.test/o.mp4' }), {
      keadaan: 'selesai', resultUrl: 'https://b2.test/o.mp4',
    }, st)
  }
  assert.equal(petakanStatusUniverseAi({ output_url: 'https://b2.test/o.mp4' }).keadaan, 'selesai')
  // Sukses tanpa URL hasil: JANGAN done (hasil hilang) — tunggu tick berikut.
  assert.equal(petakanStatusUniverseAi({ status: 'succeeded', output_url: null }).keadaan, 'sementara')
  assert.equal(petakanStatusUniverseAi({ status: 'completed', output_url: null }).keadaan, 'sementara')
  assert.equal(petakanStatusUniverseAi({ status: 'succeeded', output_url: null, output_expired: true }).keadaan, 'gagal')
})

test('queueWorker poll kandidat: id utama 400, id alternatif selesai', async () => {
  db.prepare(
    "INSERT OR REPLACE INTO universeai_task_owner (task_id, user_id, usage_id, created_at) VALUES ('order-x', 1, NULL, '2026-12-16 01:00:00'), ('task-x', 1, NULL, '2026-12-16 01:00:00')",
  ).run()
  const fetchAlt = (async (input: any) => {
    const url = String(input)
    if (url.includes('order-x')) return Response.json({ error: { code: 'INVALID_REQUEST', message: 'API Key not found' } }, { status: 400 })
    return Response.json({ data: { status: 'completed', output_url: 'https://b2.test/alt.mp4' } })
  }) as typeof fetch
  const hasil = await pollUniverseAiJobKandidat({ job_id: 'order-x' }, fetchAlt)
  assert.deepEqual(hasil, { keadaan: 'selesai', resultUrl: 'https://b2.test/alt.mp4' })
  // Semua kandidat menolak sementara → sementara (bukan failed).
  const fetch400 = (async () => Response.json({ error: { message: 'API Key not found' } }, { status: 400 })) as typeof fetch
  assert.equal((await pollUniverseAiJobKandidat({ job_id: 'order-x' }, fetch400)).keadaan, 'sementara')
})

test('generation-jobs memuat alt_task_ids ARKX Studio untuk resume', async () => {
  const now = Date.now()
  db.prepare(
    `INSERT INTO generation_job (user_id, provider, job_id, page, prompt, status, credential_source, created_at, updated_at)
     VALUES (1, 'universeai', 'order-x', 'image-to-video', '', 'pending', 'server', ?, ?)`,
  ).run(now - 10 * 60 * 1000, now - 120 * 1000)
  const res = await fetch(`${base}/api/generation-jobs`, { headers: { Authorization: `Bearer ${token}` } })
  assert.equal(res.status, 200)
  const body = await res.json()
  const job = (body.jobs || []).find((j: any) => j.job_id === 'order-x')
  assert.ok(job, 'job order-x harus terdaftar untuk resume')
  assert.deepEqual(job.alt_task_ids, ['task-x'])
})

test('buildUniverseAiPayload motion: tanpa prompt/aspect, video wajib', () => {
  const parsed = getUniverseAiParsed('ua:kmc_26_std:image-to-video')!
  const built = buildUniverseAiPayload(parsed, {
    imageUrls: ['https://x.test/karakter.jpg'], videoUrl: 'https://x.test/gerakan.mp4', aspectRatio: '9:16',
  })
  assert.equal(built.price, 2700)
  assert.equal(built.comboKey, 'kmc_26_std|image-to-video|Ikut video (maks 30 detik)|720p')
  assert.equal(built.payload.video, 'https://x.test/gerakan.mp4')
  assert.equal('aspect' in built.payload, false)
  assert.throws(
    () => buildUniverseAiPayload(parsed, { imageUrls: ['https://x.test/karakter.jpg'] }),
    /membutuhkan 1 video referensi/,
  )
  // Upscale: tanpa foto/prompt, video saja.
  const upside = getUniverseAiParsed('ua:video_upscale:upscale')!
  const upBuilt = buildUniverseAiPayload(upside, { videoUrl: 'https://x.test/v.mp4', resolution: '4K' })
  assert.equal(upBuilt.price, 3600)
  assert.equal(upBuilt.payload.resolution, '4K')
})

test('payload gambar: seedream tanpa resolusi/durasi, GPT Image per resolusi', () => {
  const nano = getUniverseAiParsed('ua:hq_seedream_5_pro:image')!
  const nanoBuilt = buildUniverseAiPayload(nano, {
    prompt: 'kucing oranye di jendela', aspectRatio: '16:9',
    imageUrls: ['https://x.test/ref.jpg'],
  })
  assert.equal(nanoBuilt.price, 585)
  assert.equal(nanoBuilt.comboKey, 'hq_seedream_5_pro|image||')
  assert.equal('resolution' in nanoBuilt.payload, false)
  assert.equal('duration' in nanoBuilt.payload, false)
  assert.equal(nanoBuilt.payload.aspect, '16:9')
  assert.deepEqual(nanoBuilt.payload.images, ['https://x.test/ref.jpg'])

  const gpt = getUniverseAiParsed('ua:hq_gpt_image_26:image')!
  const gptBuilt = buildUniverseAiPayload(gpt, { prompt: 'kucing', resolution: '1K' })
  assert.equal(gptBuilt.price, 720)
  assert.equal(gptBuilt.payload.resolution, '1K')
  assert.equal(gptBuilt.comboKey, 'hq_gpt_image_26|image||1K')

  const okServer = validateUniverseAiPayload({
    model: 'hq_seedream_55_flash', mode: 'image', prompt: 'kucing', resolution: '1.5K', aspect: '1:1',
  })
  assert.equal(okServer.ok, true)
  if (okServer.ok) assert.equal(okServer.value.comboKey, 'hq_seedream_55_flash|image||1.5K')
})

test('payload musik: suno dengan lirik/instrumental/judul, cover wajib audio', () => {
  const suno = getUniverseAiParsed('ua:suno_v6:music')!
  const built = buildUniverseAiPayload(suno, {
    prompt: 'pop akustik ceria tentang liburan', lyrics: '[Verse] pantai cerah',
    instrumental: false, title: 'Liburan di Pantai',
  })
  assert.equal(built.price, 2700) // harga API developer 29 Des 2026
  assert.equal(built.comboKey, 'suno_v6|music||')
  assert.equal(built.payload.mode, 'music')
  assert.equal(built.payload.lyrics, '[Verse] pantai cerah')
  assert.equal(built.payload.instrumental, false)
  assert.equal(built.payload.title, 'Liburan di Pantai')
  assert.equal('aspect' in built.payload, false)
  assert.equal('resolution' in built.payload, false)

  const cover = getUniverseAiParsed('ua:nonax_cover:cover')!
  assert.throws(() => buildUniverseAiPayload(cover, {}), /membutuhkan 1 file audio/)
  const coverBuilt = buildUniverseAiPayload(cover, {
    audioUrl: 'https://x.test/lagu.mp3', prompt: 'versi akustik santai', title: 'Versi Baru',
  })
  assert.equal(coverBuilt.price, 1800)
  assert.equal(coverBuilt.payload.audio, 'https://x.test/lagu.mp3')

  const okServer = validateUniverseAiPayload({
    model: 'suno_v6_mini', mode: 'music', prompt: 'lofi santai', instrumental: true,
  })
  assert.equal(okServer.ok, true)
  const coverNoAudio = validateUniverseAiPayload({ model: 'nonax_cover', mode: 'cover', prompt: 'x' })
  assert.equal(coverNoAudio.ok, false)
  const sunoTooLongLyrics = validateUniverseAiPayload({
    model: 'suno_v6', mode: 'music', prompt: 'x', lyrics: 'a'.repeat(5001),
  })
  assert.equal(sunoTooLongLyrics.ok, false)
})

test('HappyWAN harga per detik sesuai rumus docs + payload mode edit', () => {
  // Contoh resmi: HappyWAN 720p 10 detik = 8550 + 1440*8 = 20070; Prime = 10800 + 2700*8 = 32400.
  assert.equal(getUniverseAiPrice('happywan', 'text-to-video', '10', '720p'), 20070)
  assert.equal(getUniverseAiPrice('wan4_prime', 'text-to-video', '10', '720p'), 32400)
  assert.equal(getUniverseAiPrice('happywan', 'text-to-video', '2', '480p'), 6930)
  assert.equal(getUniverseAiPrice('happywan', 'video-to-video', '90', '1080p'), 11250 + 2880 * 88)
  assert.equal(getUniverseAiPrice('happywan', 'video-to-video', '11', '720p'), null)

  const edit = getUniverseAiParsed('ua:happywan:video-to-video')!
  const built = buildUniverseAiPayload(edit, {
    prompt: 'ubah suasana jadi senja',
    videoUrl: 'https://x.test/sumber.mp4',
    duration: 20, resolution: '720p', aspectRatio: '16:9',
  })
  assert.equal(built.price, 8550 + 1440 * 18)
  assert.equal(built.comboKey, 'happywan|video-to-video|20|720p')
  assert.equal(built.payload.duration, '20')
  assert.equal('aspect' in built.payload, false)

  // Server: combo edit diterima, duration dibuang sebelum ke upstream.
  const okServer = validateUniverseAiPayload({
    model: 'wan4_prime', mode: 'video-to-video', prompt: 'edit',
    video: 'https://x.test/sumber.mp4', duration: '20', resolution: '720p',
  })
  assert.equal(okServer.ok, true)
  if (okServer.ok) {
    assert.equal(okServer.value.comboKey, 'wan4_prime|video-to-video|20|720p')
    assert.equal('duration' in okServer.value.payload, false)
  }

  // I2V HappyWAN menerima audio opsional.
  const i2v = getUniverseAiParsed('ua:happywan:image-to-video')!
  const i2vBuilt = buildUniverseAiPayload(i2v, {
    prompt: 'karakter menari', imageUrls: ['https://x.test/a.jpg'],
    audioUrl: 'https://x.test/lagu.mp3', duration: 10, resolution: '720p', aspectRatio: '9:16',
  })
  assert.equal(i2vBuilt.price, 20070)
  assert.equal(i2vBuilt.payload.audio, 'https://x.test/lagu.mp3')
})

test('katalog Image to Video: tanpa model gambar/musik/motion (hanya video biasa)', () => {
  const entries = universeAiImageToVideoCatalogEntries()
  assert.ok(entries.length > 20)
  assert.ok(entries.every((e) => e.kind === 'video'))
  assert.ok(entries.every((e) => !e.apiModel.startsWith('hq_')))
  assert.ok(entries.every((e) => !e.apiModel.startsWith('suno')))
  assert.ok(entries.every((e) => e.apiModel !== 'nonax_cover'))
  assert.ok(entries.every((e) => UNIVERSEAI_MODELS[e.apiModel].modes.find((m) => m.value === e.mode)?.label !== 'Motion Control'))
  assert.ok(entries.some((e) => e.apiModel === 'omni_flash_i2v'))
  assert.ok(entries.some((e) => e.apiModel === 'seedance_pro_video'))
  assert.ok(entries.every((e) => e.apiModel !== 'video_upscale'))
  assert.ok(entries.every((e) => e.mode !== 'upscale'))
})

test('entri Motion Control: semua mode Motion Control, termurah Rp1.800', () => {
  const motion = universeAiMotionCatalogEntries()
  assert.ok(motion.length >= 5, `entri motion dari katalog docs, dapat ${motion.length}`)
  assert.ok(motion.every((e) => e.mode === 'image-to-video'))
  assert.equal(Math.min(...motion.map((e) => e.minPrice)), 1800)
  assert.ok(motion.some((e) => e.apiModel === 'kmc_26_std'))
  assert.ok(motion.some((e) => e.apiModel === 'kling_motion_30'))
  assert.ok(motion.some((e) => e.apiModel === 'motion_control_15s'))
})

test('approval admin: provider universeai terdaftar (pending + approve kredit)', async () => {
  db.prepare(
    "INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (2, 'admin@test.local', 'x', 'Admin', 'admin', 1)",
  ).run()
  const adminToken = jwt.sign({ id: 2, email: 'admin@test.local', role: 'admin' }, JWT_SECRET)
  const ins = db.prepare(
    "INSERT INTO universeai_topup (user_id, amount, status, proof_note) VALUES (1, 50000, 'pending', 'tes')",
  ).run()
  const topupId = Number(ins.lastInsertRowid)

  const list = await fetch(`${base}/api/admin/topup/pending?provider=universeai`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  })
  assert.equal(list.status, 200, await list.clone().text())
  const listData = await list.json()
  assert.ok(listData.topups.some((t: any) => t.id === topupId))

  const before = (db.prepare('SELECT balance FROM universeai_balance WHERE user_id = 1').get() as any).balance
  const approve = await fetch(`${base}/api/admin/topup/approve`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ id: topupId, provider: 'universeai', admin_note: 'Approved' }),
  })
  assert.equal(approve.status, 200, await approve.clone().text())
  const after = (db.prepare('SELECT balance FROM universeai_balance WHERE user_id = 1').get() as any).balance
  assert.equal(after, before + 50000)
})

test('model gambar ARKX Studio ada di Edit Image, tidak lagi di AI Image Studio', () => {
  const baca = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  const editImage = baca('src/pages/EditImage.tsx')
  assert.match(editImage, /universeai.*ARKX Studio|ARKX Studio.*universeai/s)
  assert.match(editImage, /handleGenerateUniverseAi/)
  assert.match(editImage, /buildUniverseAiPayload/)
  assert.match(editImage, /chargeUniverseAiWallet/)
  assert.match(editImage, /universeAiCatalogEntriesByKind\('image'\)/)

  const imageStudio = baca('src/pages/ImageStudio.tsx')
  assert.doesNotMatch(imageStudio, /universeai|ARKX Studio/)

  const musicGenerator = baca('src/pages/MusicGenerator.tsx')
  assert.doesNotMatch(musicGenerator, /universeai|ARKX Studio/)

  const arkxMusic = baca('src/pages/ArkxMusic.tsx')
  assert.match(arkxMusic, /submitUniverseAiGeneration/)
  assert.match(arkxMusic, /chargeUniverseAiWallet/)
  assert.match(arkxMusic, /universeAiCatalogEntriesByKind\('audio'\)/)

  const musicStudio = baca('src/pages/MusicStudio.tsx')
  assert.doesNotMatch(musicStudio, /universeai|ARKX Studio/)
})

test('batas media per model sesuai spec upstream: Seedance, Kling 4, WAN, HappyWAN', () => {
  const mode = (id: string, v: string) => getUniverseAiModeSpec(id, v)
  // Seedance 2.5: foto 1-10 (official 1-15), v2v video wajib + foto opsional 0-10/15
  assert.deepEqual([mode('seedance_pro_video', 'image-to-video')?.minImages, mode('seedance_pro_video', 'image-to-video')?.maxImages], [1, 10])
  // v2v tidak lagi ditawarkan untuk model ini: docs tidak mempublikasikan harganya.
  assert.equal(mode('seedance_pro_video', 'video-to-video'), undefined)
  assert.equal(mode('seedance_official', 'image-to-video')?.maxImages, 15)
  assert.equal(mode('seedance_official', 'video-to-video')?.maxImages, 15)
  assert.equal(mode('seedance_flash_plus', 'image-to-video')?.maxImages, 10)
  // Seedance 2.6 (baru): i2v 1-10, fef 1-2, t2v tanpa foto; 720p/1080p/4k.
  assert.deepEqual([mode('seedance26_video', 'image-to-video')?.minImages, mode('seedance26_video', 'image-to-video')?.maxImages], [1, 10])
  assert.deepEqual([mode('seedance26_video', 'first-end-frame')?.minImages, mode('seedance26_video', 'first-end-frame')?.maxImages], [1, 2])
  assert.equal(mode('seedance26_video', 'text-to-video')?.maxImages, 0)
  assert.deepEqual(UNIVERSEAI_MODELS.seedance26_video.resolutions, ['720p', '1080p', '4k'])
  assert.equal(getUniverseAiPrice('seedance26_video', 'image-to-video', '15', '720p'), 33750)
  assert.equal(getUniverseAiPrice('seedance26_video', 'text-to-video', '30', '4k'), 297000)
  // WAN: premium fef 0-2 + i2v 1-9 video opsional; ref 1-9; pro v2v durasi 14
  assert.deepEqual([mode('wan_30_std', 'first-end-frame')?.minImages, mode('wan_30_std', 'first-end-frame')?.maxImages], [0, 2])
  assert.equal(mode('wan_30_std', 'image-to-video')?.video, 'optional')
  assert.equal(mode('kling_motion_26', 'image-to-video')?.video, 'required')
  assert.deepEqual(mode('wan_30_pro', 'video-to-video')?.durations, ['14'])
  // HappyWAN: i2v 1-50 + audio opsional, edit video wajib + audio opsional, t2v tanpa foto
  assert.deepEqual([mode('happywan', 'image-to-video')?.minImages, mode('happywan', 'image-to-video')?.maxImages], [1, 50])
  assert.equal(mode('happywan', 'image-to-video')?.audio, 'optional')
  assert.equal(mode('happywan', 'video-to-video')?.audio, 'optional')
  assert.equal(mode('happywan', 'video-to-video')?.video, 'required')
  assert.equal(mode('happywan', 'video-to-video')?.aspectUsed, false)
  assert.deepEqual([mode('happywan', 'text-to-video')?.minImages, mode('happywan', 'text-to-video')?.maxImages], [0, 0])
  assert.equal(mode('wan4_prime', 'image-to-video')?.maxImages, 50)
  assert.equal(mode('wan4_prime', 'image-to-video')?.audio, 'optional')

  const halaman = fs.readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /universeAiAudioFile/)
  assert.match(halaman, /Audio Referensi/)
  assert.match(halaman, /audioUrl: universeAudioUrl/)
  assert.match(halaman, /video wajib 1/)
  assert.match(halaman, /audio opsional maks 1/)
  assert.match(halaman, /Isian \{universeAiParsed\.spec\.name\}/)
  assert.match(halaman, /Durasi \{universeAiParsed\.spec\.durations/)
  assert.match(halaman, /tidak dipakai di mode/)
  assert.match(halaman, /Pindah ke mode/)
})

test('Upscale Video ARKX Studio ada di menu Upscale Video, bukan Image to Video', () => {
  const baca = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  const upscale = baca('src/pages/UpscaleVideo.tsx')
  assert.match(upscale, /video_upscale:upscale/)
  assert.match(upscale, /submitUniverseAiGeneration/)
  assert.match(upscale, /chargeUniverseAiWallet/)
  const i2v = universeAiImageToVideoCatalogEntries()
  assert.ok(i2v.every((e) => e.apiModel !== 'video_upscale'))
})

test('katalog client & server tidak drift dari spec bersama', () => {
  for (const spec of Object.values(UNIVERSEAI_MODELS)) {
    for (const price of spec.prices) {
      assert.equal(UNIVERSEAI_MODEL_PRICES[universeAiComboKey(spec.id, price.mode, price.duration, price.resolution)], price.price)
      assert.ok(price.price > 0)
    }
  }
})



test('harga API developer UniverseAI 29 Des 2026 (bukan harga web)', () => {
  // Harga tampil katalog = harga potong wallet (providerUnitCharge) =
  // harga API developer, untuk combo yang diubah/dicek. Satu sumber
  // shared/universeaiSpec.ts; tidak ada tabel harga web terpisah.
  const cekPotong = (apiModel: string, mode: string, duration: string, resolution: string, api: number) => {
    assert.equal(getUniverseAiPrice(apiModel, mode, duration, resolution), api, `${apiModel} tampil`)
    const combo = universeAiComboKey(apiModel, mode, duration, resolution)
    assert.equal(UNIVERSEAI_MODEL_PRICES[combo], api, `${combo} katalog server`)
    assert.equal(providerUnitCharge('universeai', combo), api, `${combo} potong saldo`)
  }
  // Kling 4.5 semua mode/durasi (docs API).
  for (const mode of ['text-to-video', 'first-end-frame']) {
    cekPotong('k45_video', mode, '15', '480p', 13140)
    cekPotong('k45_video', mode, '30', '480p', 20880)
    cekPotong('k45_video', mode, '45', '480p', 28530)
  }
  // Seedance 2.5 Flash Plus / 2.6 Flash / 2.5 Pro / 2.5 Video (docs API).
  cekPotong('seedance_flash_plus', 'image-to-video', '15', '480p', 10800)
  cekPotong('seedance_flash_plus', 'image-to-video', '15', '720p', 12600)
  cekPotong('seedance_flash_plus', 'image-to-video', '30', '480p', 19800)
  cekPotong('seedance_flash_plus', 'image-to-video', '30', '720p', 21600)
  for (const mode of ['image-to-video', 'first-end-frame', 'text-to-video']) {
    cekPotong('seedance26_flash', mode, '15', '720p', 11250)
    cekPotong('seedance26_flash', mode, '15', '1080p', 18000)
    cekPotong('seedance26_flash', mode, '30', '720p', 20250)
    cekPotong('seedance26_flash', mode, '30', '1080p', 33750)
    cekPotong('seedance_pro_video', mode, '15', '480p', 11700)
    cekPotong('seedance_pro_video', mode, '15', '720p', 12600)
    cekPotong('seedance_pro_video', mode, '30', '480p', 21600)
    cekPotong('seedance_pro_video', mode, '30', '720p', 22500)
    cekPotong('seedance_video', mode, '15', '480p', 11700)
    cekPotong('seedance_video', mode, '30', '480p', 21600)
    // Seedance 2.6 semua combo sudah = API (patch web dibalik).
    cekPotong('seedance26_video', mode, '15', '720p', 33750)
    cekPotong('seedance26_video', mode, '30', '720p', 67500)
    cekPotong('seedance26_video', mode, '15', '1080p', 96300)
    cekPotong('seedance26_video', mode, '30', '1080p', 191250)
    cekPotong('seedance26_video', mode, '15', '4k', 148500)
    cekPotong('seedance26_video', mode, '30', '4k', 297000)
  }
  // HappyWAN 4.0 Video Promo (docs API).
  for (const mode of ['text-to-video', 'image-to-video']) {
    cekPotong('wan4_promo', mode, '15', 'std', 5400)
    cekPotong('wan4_promo', mode, '15', 'prime', 6300)
    cekPotong('wan4_promo', mode, '30', 'std', 9900)
    cekPotong('wan4_promo', mode, '30', 'prime', 11700)
    cekPotong('wan4_promo', mode, '45', 'std', 14400)
    cekPotong('wan4_promo', mode, '45', 'prime', 17100)
  }
  // Sudah persis API: Flash/Official/Official 30s mode utama, per detik
  // HappyWAN 4.0/Video/Video Prime, Prime Spicy 20dtk, Premium Spicy,
  // Minimax H3 Video, Omni Flash Referens.
  cekPotong('seedance_pro_30s', 'image-to-video', '15', '480p', 6750)
  cekPotong('seedance_pro_30s', 'image-to-video', '30', '720p', 13050)
  cekPotong('seedance_official', 'image-to-video', '15', '480p', 9450)
  cekPotong('seedance_official', 'image-to-video', '30', '720p', 18450)
  cekPotong('seedance_cadangan_30s', 'image-to-video', '30', '720p', 18450)
  cekPotong('happywan', 'text-to-video', '2', '480p', 6930)
  cekPotong('happywan', 'text-to-video', '15', '720p', 8550 + 1440 * 13)
  cekPotong('happywan', 'text-to-video', '45', '1080p', 11250 + 2880 * 43)
  cekPotong('wan4v_std', 'text-to-video', '4', '480p', 8370)
  cekPotong('wan4v_std', 'text-to-video', '45', '480p', 6930 + 720 * 43)
  cekPotong('wan4v_prime', 'text-to-video', '4', '480p', 10800)
  cekPotong('wan4v_prime', 'text-to-video', '45', '480p', 8100 + 1350 * 43)
  cekPotong('wan30_prime_spicy', 'image-to-video', '20', '480p', 19350)
  cekPotong('wan30_prime_spicy', 'image-to-video', '20', '720p', 20250)
  cekPotong('wan30_premium_spicy', 'image-to-video', '30', '480p', 28800)
  cekPotong('mmx_h3_spicy', 'image-to-video', '15', '1080p', 5850)
  cekPotong('omni_flash_r2v', 'r2v', '10 detik', '720p', 630)
  // Lanjutan docs API 29 Des 2026: diubah ke API — Nonax turun,
  // Suno Studio/Wild/Cover naik. Musik flat per generate.
  for (const mode of ['text-to-video', 'image-to-video']) {
    cekPotong('nonax_video_v2', mode, '15', '720p', 2700)
    cekPotong('nonax_video_v2', mode, '30', '720p', 4050)
  }
  cekPotong('suno_v6', 'music', '', '', 2700)
  cekPotong('suno_v6_wild', 'music', '', '', 1800)
  cekPotong('suno_cover_v6', 'cover', '', '', 2700)
  // Sudah persis API: HappyWAN 4.0 Prime per detik (first2 + per x
  // (detik-2)) beberapa durasi/resolusi/mode.
  cekPotong('wan4_prime', 'text-to-video', '2', '480p', 8100)
  cekPotong('wan4_prime', 'text-to-video', '15', '480p', 8100 + 1350 * 13)
  cekPotong('wan4_prime', 'image-to-video', '2', '720p', 10800)
  cekPotong('wan4_prime', 'image-to-video', '10', '720p', 10800 + 2700 * 8)
  cekPotong('wan4_prime', 'first-end-frame', '45', '720p', 10800 + 2700 * 43)
  cekPotong('wan4_prime', 'text-to-video', '2', '1080p', 16200)
  cekPotong('wan4_prime', 'text-to-video', '30', '1080p', 16200 + 5400 * 28)
  // Sudah persis API: Minimax H3 Spicy, Nano Banana 3, Seedream 5.0
  // Pro, Nonax Cover, Suno v6 Mini, Motion Control 15s, Upscale Video.
  cekPotong('minimaxh3_spicy', 'image-to-video', '15', 'pro_05m', 2700)
  cekPotong('minimaxh3_spicy', 'image-to-video', '15', 'pro_075m', 4500)
  cekPotong('minimaxh3_spicy', 'image-to-video', '15', 'max_05m', 4500)
  cekPotong('minimaxh3_spicy', 'image-to-video', '15', 'max_075m', 8100)
  cekPotong('hq_nano_banana_3', 'image', '', '1K', 585)
  cekPotong('hq_nano_banana_3', 'image', '', '2K', 765)
  cekPotong('hq_nano_banana_3', 'image', '', '4K', 990)
  cekPotong('hq_seedream_5_pro', 'image', '', '', 585)
  cekPotong('nonax_cover', 'cover', '', '', 1800)
  cekPotong('suno_v6_mini', 'music', '', '', 900)
  cekPotong('motion_control_15s', 'image-to-video', '15 detik', '720p', 1800)
  cekPotong('video_upscale', 'upscale', 'Ikut video', '1080p', 1800)
  cekPotong('video_upscale', 'upscale', 'Ikut video', '4K', 3600)
  // Jenjang gambar + mode v2v docs API 29 Des 2026: diubah Seedream
  // 5.5 Spicy dan Flash v2v 30dtk; sisanya sudah persis API.
  cekPotong('hq_seedream_55_spicy', 'image', '', '1.5K', 1440)
  cekPotong('hq_seedream_55_spicy', 'image', '', '2K', 2160)
  cekPotong('seedance_pro_30s', 'video-to-video', '15', '480p', 9450)
  cekPotong('seedance_pro_30s', 'video-to-video', '15', '720p', 10800)
  cekPotong('seedance_pro_30s', 'video-to-video', '30', '480p', 18450)
  cekPotong('seedance_pro_30s', 'video-to-video', '30', '720p', 19800)
  cekPotong('seedance_official', 'video-to-video', '15', '480p', 13500)
  cekPotong('seedance_official', 'video-to-video', '15', '720p', 14850)
  cekPotong('seedance_official', 'video-to-video', '30', '480p', 25650)
  cekPotong('seedance_official', 'video-to-video', '30', '720p', 27000)
  cekPotong('hq_gpt_image_26', 'image', '', '1K', 720)
  cekPotong('hq_kling_image_4', 'image', '', '2K', 900)
  cekPotong('hq_seedream_55_flash', 'image', '', '1K', 900)
  cekPotong('hq_seedream_55_flash', 'image', '', '1.5K', 1260)
  cekPotong('hq_seedream_55_flash', 'image', '', '2K', 1800)
  cekPotong('hq_qwen_image_3', 'image', '', '2K', 1350)
  // Upscale Bytedance/Proteus combo overlap = tabel API; combo fps
  // dan struktur 15dtk/4k tidak diubah di patch harga ini.
  for (const model of ['upscale_bytedance', 'upscale_proteus']) {
    cekPotong(model, 'upscale', '30', '1080p', 2700)
    cekPotong(model, 'upscale', '30', '2k', 3600)
    cekPotong(model, 'upscale', '60', '1080p', 5400)
    cekPotong(model, 'upscale', '60', '2k', 7200)
  }
  // Dibalik dari harga web.
  assert.equal(getUniverseAiPrice('seedance_2_15s', 'image-to-video', '15', '720p'), 3600)
  assert.equal(getUniverseAiPrice('hwlite', 'text-to-video', '15', '480p'), 3150)
  assert.equal(getUniverseAiPrice('muse_ai', 'image-to-video', '10 detik', '720p'), 180)
  // Belum terverifikasi API = tidak diubah, tidak dikarang: PixVerse V7
  // (tidak ada di API, maintenance notice 29 Des), WAN Prime Spicy 30dtk
  // (tanpa padanan API), model tanpa API, Kling Image 4.0 combo 4K
  // tanpa padanan API (dipertahankan menunggu keputusan), dan combo
  // fps Upscale Bytedance/Proteus yang tidak ada di tabel API.
  assert.equal(getUniverseAiPrice('pixverse_v7', 'image-to-video', '15', '720p'), 4950)
  assert.equal(getUniverseAiPrice('pixverse_v7', 'video-to-video', '30', '720p'), 9450)
  assert.equal(getUniverseAiPrice('wan30_prime_spicy', 'image-to-video', '30', '480p'), 26100)
  assert.equal(getUniverseAiPrice('hq_kling_image_4', 'image', '', '4K'), 1350)
  assert.equal(getUniverseAiPrice('magi_2', 'image-to-video', '30', '1080p'), 31500)
  assert.equal(getUniverseAiPrice('kling4_720p', 'image-to-video', '15', '720p'), 6300)
  assert.equal(getUniverseAiPrice('wan_30_lite', 'image-to-video', '14', '480p'), 4500)
  assert.equal(getUniverseAiPrice('wan_30_prime', 'image-to-video', '30', '480p'), 6750)
  assert.equal(getUniverseAiPrice('wan_30_pro', 'image-to-video', '30', '480p'), 7200)
})
