// ─── Test provider Dirghi Studio ───────────────────────────────────────────
// Katalog hanya 9 model Ready docs 28 Des 2026; Motion flat Rp1.500, non-Motion tarif kredit
// provider × Rp1.000. Semua fetch/DB di test ini lokal/stub — tidak ada
// request ke dirghi-studio.web.id dan tidak memakai API key asli.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import {
  DIRGHI_MODEL_CREDITS,
  DIRGHI_MODEL_PRICES,
  DIRGHI_READY_MODELS,
  getDirghiCharge,
  isDirghiReadyModel,
} from '../shared/pricing.js'
import {
  DIRGHI_MODELS,
  DIRGHI_POLL_INTERVAL_MS,
  DirghiSubmitError,
  buildDirghiPayload,
  dirghiErrorMessage,
  dirghiModelsByCategory,
  getDirghiSpec,
  parseDirghiBalance,
  parseDirghiStatus,
  parseDirghiSubmit,
  submitDirghiGeneration,
} from '../src/lib/dirghi.js'

const READY = [
  'dirghi_motion', 'dirghi_motion_v2', 'kling_mc_hd_1080p',
  'lipsync_v2', 'kling_4.0_r2v',
  'minimax_h3_480p', 'minimax_h3_768p', 'minimax_h3_1080p', 'wan_3.0_ref',
]
const OFFLINE = [
  'kling_2.6_std', 'kling_2.6_pro', 'kling_3.0_mc_std', 'kling_3.0_mc_pro',
  'kling_4.0_flash', 'kling_4.0', 'happy_wan', 'magi_2', 'grok_imagine',
  'wan_3.0', 'wan_3.0_480p_30s', 'seedance_2.0_mini',
  'kling_2.6_cinematic', 'kling_2.5_turbo', 'kling_3.0_turbo_fast',
  'gemini_omni_flash', 'seedance_2.0_mini_ref', 'kling_3.0_omni_ref',
]
const img = (n = 1) => `https://example.com/image-${n}.jpg`
const vid = (n = 1) => `https://example.com/video-${n}.mp4`

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-dirghi.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-dirghi-secret'
process.env.JWT_SECRET = JWT_SECRET
process.env.DIRGHI_BASE = 'http://127.0.0.1:9'

const db = (await import('../server/db.js')).default as any
const publicDirghi = await import('../server/routes/publicDirghi.js')
const { validateDirghiPayload } = publicDirghi
const dirghiWalletRoutes = (await import('../server/routes/dirghiWallet.js')).default
const { QRIS_TABLES } = await import('../server/lib/qrisPayment.js')
const { PROVIDER_IDS, getProviderPricing, providerUnitCharge } = await import('../server/lib/providerPricing.js')
const { buildPublicPricing } = await import('../server/routes/publicPricing.js')
const { petakanStatusDirghi } = await import('../server/lib/queueWorker.js')

const app = express()
app.use(express.json())
app.use('/api/dirghi-wallet', dirghiWalletRoutes)
app.use('/api/public/dirghi', publicDirghi.default)
let server: ReturnType<typeof app.listen>
let base = ''
const token = jwt.sign({ id: 1, email: 'dirghi@test.local', role: 'user' }, JWT_SECRET)

before(async () => {
  db.prepare(
    "INSERT INTO users (id, email, password, name, role, approved) VALUES (1, 'dirghi@test.local', 'x', 'Dirghi Test', 'user', 1)",
  ).run()
  server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function walletApi(method: string, pathName: string, body?: unknown) {
  const res = await fetch(`${base}${pathName}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: await res.json().catch(() => ({})) }
}

test('katalog tepat 9 model Ready: 3 Motion + 6 video, Offline absen', () => {
  assert.deepEqual([...DIRGHI_READY_MODELS], READY)
  assert.deepEqual(Object.keys(DIRGHI_MODELS).sort(), [...READY].sort())
  assert.equal(dirghiModelsByCategory('motion').length, 3)
  assert.equal(dirghiModelsByCategory('video').length, 6)
  for (const id of OFFLINE) {
    assert.equal(DIRGHI_MODELS[id], undefined, `${id} tidak boleh tampil`)
    assert.equal(isDirghiReadyModel(id), false)
    assert.equal(getDirghiSpec(id), undefined)
  }
})

test('harga member: Motion flat Rp1.500, non-Motion kredit × Rp1.000', () => {
  const expected: Record<string, number> = {
    dirghi_motion: 1500, dirghi_motion_v2: 1500, kling_mc_hd_1080p: 1500,
    lipsync_v2: 3000, 'kling_4.0_r2v': 3000,
    minimax_h3_480p: 1000, minimax_h3_768p: 1500, minimax_h3_1080p: 2000,
    'wan_3.0_ref': 2500,
  }
  assert.deepEqual({ ...DIRGHI_MODEL_PRICES }, expected)
  for (const id of READY) {
    assert.equal(getDirghiCharge(id), expected[id])
    assert.equal(DIRGHI_MODELS[id].price, expected[id])
    assert.equal(DIRGHI_MODELS[id].credits, DIRGHI_MODEL_CREDITS[id as keyof typeof DIRGHI_MODEL_CREDITS])
    if (DIRGHI_MODELS[id].category === 'video') {
      assert.equal(expected[id], DIRGHI_MODEL_CREDITS[id as keyof typeof DIRGHI_MODEL_CREDITS] * 1000)
    }
  }
})

test('payload Motion/LipSync/Kling R2V/Wan Ref valid dan invalid', () => {
  const motion = getDirghiSpec('dirghi_motion')!
  assert.deepEqual(
    buildDirghiPayload(motion, { imageUrls: [img()], videoUrls: [vid()], prompt: 'gerak' }),
    { model: 'dirghi_motion', aspect_ratio: '9:16', prompt: 'gerak', image_url: img(), video_url: vid() },
  )
  assert.throws(() => buildDirghiPayload(motion, { imageUrls: [img()] }), /video/)
  assert.throws(() => buildDirghiPayload(motion, { imageUrls: [img(), img(2)], videoUrls: [vid()] }), /1-1 foto/)
  assert.throws(() => buildDirghiPayload(motion, { imageUrls: [img()], videoUrls: [vid()], audioUrl: 'https://example.com/a.mp3' }), /audio/)

  const lipsync = getDirghiSpec('lipsync_v2')!
  assert.deepEqual(
    buildDirghiPayload(lipsync, { imageUrls: [img()], audioUrl: 'https://example.com/a.mp3' }),
    { model: 'lipsync_v2', aspect_ratio: '9:16', image_url: img(), audio_url: 'https://example.com/a.mp3' },
  )
  assert.throws(() => buildDirghiPayload(lipsync, { imageUrls: [img()] }), /audio/)
  assert.throws(() => buildDirghiPayload(lipsync, { audioUrl: 'https://example.com/a.mp3' }), /1-1 foto/)

  const klingR2v = getDirghiSpec('kling_4.0_r2v')!
  assert.deepEqual(
    buildDirghiPayload(klingR2v, { imageUrls: [img(), img(2)], videoUrls: [vid()] }).image_urls,
    [img(), img(2)],
  )
  assert.throws(() => buildDirghiPayload(klingR2v, { imageUrls: [img()] }), /video/)

  const ref = getDirghiSpec('wan_3.0_ref')!
  assert.deepEqual(
    buildDirghiPayload(ref, { imageUrls: [img(), img(2)], videoUrls: [vid()] }).image_urls,
    [img(), img(2)],
  )
  assert.equal(
    (buildDirghiPayload(ref, {
      imageUrls: [1, 2, 3, 4, 5, 6].map(img), videoUrls: [vid()],
    }).image_urls as string[]).length,
    6,
  )
  assert.throws(() => buildDirghiPayload(ref, { imageUrls: [], videoUrls: [vid()] }), /1-6 foto/)
  assert.throws(() => buildDirghiPayload(ref, {
    imageUrls: [1, 2, 3, 4, 5, 6, 7].map(img), videoUrls: [vid()],
  }), /1-6 foto/)
  assert.throws(() => buildDirghiPayload(ref, { imageUrls: [img()] }), /video/)
})

test('payload MiniMax H3 semua mode + durasi/resolusi/prompt', () => {
  const spec = getDirghiSpec('minimax_h3_768p')!
  const free = buildDirghiPayload(spec, { mode: 'free_creation', prompt: 'bebas', duration: 5 })
  assert.equal(free.mode, 'free_creation')
  assert.equal(free.resolution, '768p')
  assert.equal(free.duration, '5')
  assert.equal(buildDirghiPayload(spec, { mode: 'subject', imageUrls: [img()] }).image_url, img())
  const firstLast = buildDirghiPayload(spec, { mode: 'first_last', imageUrls: [img(), img(2)] })
  assert.equal(firstLast.image_url, img())
  assert.equal(firstLast.end_image_url, img(2))
  const edit = buildDirghiPayload(spec, { mode: 'video_edit', imageUrls: [img()], videoUrls: [vid()] })
  assert.equal(edit.video_url, vid())
  const multi = buildDirghiPayload(spec, {
    mode: 'multi_ref',
    imageUrls: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(img),
    videoUrls: [1, 2, 3].map(vid),
    prompt: '@Image1 dan @Video1',
  })
  assert.equal((multi.multi_image_urls as string[]).length, 9)
  assert.equal((multi.multi_video_urls as string[]).length, 3)

  assert.throws(() => buildDirghiPayload(spec, { mode: 'subject' }), /1-1 foto/)
  assert.throws(() => buildDirghiPayload(spec, { mode: 'first_last', imageUrls: [img()] }), /2-2 foto/)
  assert.throws(() => buildDirghiPayload(spec, { mode: 'video_edit', imageUrls: [img()] }), /video/)
  assert.throws(() => buildDirghiPayload(spec, {
    mode: 'multi_ref', imageUrls: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(img),
  }), /0-9 foto/)
  assert.throws(() => buildDirghiPayload(spec, {
    mode: 'multi_ref', videoUrls: [1, 2, 3, 4].map(vid),
  }), /maksimal 3 video/)
  assert.throws(() => buildDirghiPayload(spec, { mode: 'free_creation', duration: 7 }), /5\/10\/15/)
  // Tanpa durasi dipilih, default = durasi pertama yang didukung model.
  assert.equal(buildDirghiPayload(spec, { mode: 'free_creation', prompt: 'bebas' }).duration, '5')
  assert.throws(() => buildDirghiPayload(spec, { mode: 'free_creation', prompt: 'x'.repeat(5001) }), /5000/)
  assert.throws(() => buildDirghiPayload(spec, { mode: 'subject_ref', imageUrls: [img()] }), /tidak tersedia/)
  assert.throws(() => buildDirghiPayload(spec, { mode: 'free_creation', aspectRatio: '1:1' }), /Rasio/)
})

test('parser balance/submit/status dan error mapping', () => {
  assert.deepEqual(
    parseDirghiBalance({ success: true, credits_available: true, max_concurrent: 2, active_jobs: 1, account_status: 'active' }),
    { ok: true, creditsAvailable: true, maxConcurrent: 2, activeJobs: 1, accountStatus: 'active', error: undefined },
  )
  assert.equal(parseDirghiBalance({ success: true, credits_available: false }).creditsAvailable, false)
  assert.equal(parseDirghiBalance({ success: false, error: 'x', code: 'INVALID_API_KEY' }).ok, false)

  assert.deepEqual(
    parseDirghiSubmit(200, { status: 'success', success: true, task_id: 'DS-1' }),
    { taskId: 'DS-1' },
  )
  assert.throws(
    () => parseDirghiSubmit(429, { code: 'CONCURRENCY_LIMIT_REACHED', error: 'penuh' }),
    (err: unknown) => err instanceof DirghiSubmitError && err.beforeTask && err.status === 429,
  )
  assert.deepEqual(
    parseDirghiSubmit(200, { status: 'processing', data: { task_id: 'DS-2' } }),
    { taskId: 'DS-2' },
  )
  assert.throws(
    () => parseDirghiSubmit(200, { status: 'error', success: false, message: 'URL video tidak bisa diakses' }),
    (err: unknown) => err instanceof DirghiSubmitError && err.beforeTask &&
      err.message === 'URL video tidak bisa diakses',
  )
  assert.throws(
    () => parseDirghiSubmit(502, { error: 'gateway' }),
    (err: unknown) => err instanceof DirghiSubmitError && !err.beforeTask,
  )

  assert.deepEqual(parseDirghiStatus({ status: 'processing', success: false }), { kind: 'processing' })
  assert.deepEqual(
    parseDirghiStatus({ status: 'success', success: true, video_url: 'https://cdn/v.mp4', download_url: 'https://dirghi/download/DS-1_suffix' }),
    { kind: 'success', url: 'https://cdn/v.mp4', downloadUrl: 'https://dirghi/download/DS-1_suffix' },
  )
  for (const code of ['CONTENT_MODERATION_BLOCKED', 'FACE_NOT_DETECTED', 'RENDER_TIMEOUT', 'UPSTREAM_ENGINE_ERROR']) {
    const verdict = parseDirghiStatus({ status: 'failed', success: false, code })
    assert.equal(verdict.kind, 'failed')
    if (verdict.kind === 'failed') assert.equal(verdict.code, code)
  }
  assert.match(dirghiErrorMessage(401, { code: 'INVALID_API_KEY' }), /server/)

  // Bentuk asli ARKX Drghi (11-12 Des 2026): status & URL ada di dalam `job`.
  assert.deepEqual(
    parseDirghiStatus({
      code: null, error: null,
      download_url: 'https://cdn.dirghi-studio.web.id/WAN_1.mp4',
      result_video_url: 'https://cdn.dirghi-studio.web.id/WAN_1.mp4',
      video_url: 'https://cdn.dirghi-studio.web.id/WAN_1.mp4',
      job: { task_id: 'DS-49485', status: 'success', video_url: 'https://cdn.dirghi-studio.web.id/WAN_1.mp4', download_url: 'https://cdn.dirghi-studio.web.id/WAN_1.mp4' },
    }),
    { kind: 'success', url: 'https://cdn.dirghi-studio.web.id/WAN_1.mp4', downloadUrl: 'https://cdn.dirghi-studio.web.id/WAN_1.mp4' },
  )
  assert.deepEqual(parseDirghiStatus({ job: { status: 'processing' } }), { kind: 'processing' })
  assert.match(dirghiErrorMessage(403, { code: 'ACCOUNT_SUSPENDED' }), /ditangguhkan/)
  assert.match(dirghiErrorMessage(402, { code: 'INSUFFICIENT_CREDITS' }), /tidak cukup/)
  assert.match(dirghiErrorMessage(429, { code: 'CONCURRENCY_LIMIT_REACHED' }), /penuh/)
  assert.match(dirghiErrorMessage(404, { code: 'TASK_NOT_FOUND' }), /tidak ditemukan/)
  assert.match(dirghiErrorMessage(503, { code: 'MODEL_MAINTENANCE' }), /maintenance.*saldo tidak terpotong/)
  assert.match(dirghiErrorMessage(503, { code: 'PUBLIC_POOL_BUSY' }), /penuh.*saldo tidak terpotong/)
  assert.throws(
    () => parseDirghiSubmit(503, { status: 'error', code: 'MODEL_MAINTENANCE' }),
    (err: unknown) => err instanceof DirghiSubmitError && err.beforeTask,
  )
  assert.ok(DIRGHI_POLL_INTERVAL_MS >= 3000 && DIRGHI_POLL_INTERVAL_MS <= 5000)
})

test('submit 429 retry tiket sama; error ambigu tidak di-retry', async () => {
  const originalFetch = globalThis.fetch
  const charges: Array<string | null> = []
  let calls = 0
  globalThis.fetch = (async (_input: any, init?: RequestInit) => {
    calls++
    charges.push(new Headers(init?.headers).get('X-Provider-Charge'))
    if (calls === 1) {
      return Response.json({ status: 'error', success: false, code: 'CONCURRENCY_LIMIT_REACHED', error: 'penuh' }, { status: 429 })
    }
    return Response.json({ status: 'success', success: true, task_id: 'DS-429' })
  }) as typeof fetch
  try {
    const result = await submitDirghiGeneration({ model: 'minimax_h3_480p', prompt: 'x' }, 77, { retryDelayMs: 1 })
    assert.equal(result.taskId, 'DS-429')
    assert.equal(calls, 2)
    assert.deepEqual(charges, ['77', '77'])
  } finally {
    globalThis.fetch = originalFetch
  }

  calls = 0
  globalThis.fetch = (async () => {
    calls++
    throw new Error('socket reset')
  }) as typeof fetch
  try {
    await assert.rejects(
      submitDirghiGeneration({ model: 'minimax_h3_480p', prompt: 'x' }, 78),
      (err: unknown) => err instanceof DirghiSubmitError && !err.beforeTask && err.status === 0,
    )
    assert.equal(calls, 1, 'submit ambigu tidak boleh dibuat ulang')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('validasi server menolak Offline/field asing/media salah sebelum upstream', () => {
  for (const model of OFFLINE) {
    const result = validateDirghiPayload({ model, image_url: img(), video_url: vid(), prompt: 'x' })
    assert.equal(result.ok, false, `${model} harus ditolak server`)
  }
  assert.equal(validateDirghiPayload({ model: 'minimax_h3_480p', prompt: 'x', api_key: 'nope' }).ok, false)
  assert.equal(validateDirghiPayload({ model: 'dirghi_motion', image_url: img() }).ok, false)
  assert.equal(validateDirghiPayload({ model: 'lipsync_v2', image_url: img() }).ok, false)
  assert.equal(validateDirghiPayload({ model: 'lipsync_v2', image_url: img(), audio_url: 'https://example.com/a.mp3' }).ok, true)
  assert.equal(validateDirghiPayload({ model: 'kling_4.0_r2v', image_urls: [img()], video_url: vid() }).ok, true)
  assert.equal(validateDirghiPayload({ model: 'kling_4.0_r2v', image_urls: [img()], audio_url: 'https://example.com/a.mp3', video_url: vid() }).ok, false)
  assert.equal(validateDirghiPayload({
    model: 'wan_3.0_ref', image_urls: [1, 2, 3, 4, 5, 6, 7].map(img), video_url: vid(),
  }).ok, false)
  assert.equal(validateDirghiPayload({
    model: 'minimax_h3_480p', mode: 'first_last', image_url: img(), end_image_url: img(2), resolution: '480p', duration: '10',
  }).ok, true)
  assert.equal(validateDirghiPayload({
    model: 'minimax_h3_480p', mode: 'free_creation', resolution: '1080p',
  }).ok, false)
  assert.equal(validateDirghiPayload({
    model: 'minimax_h3_1080p', mode: 'multi_ref',
    multi_image_urls: [img()], multi_video_urls: [vid()], prompt: '@Image1 @Video1',
  }).ok, true)
})

test('pricing server/publik, QRIS registry, dan queue status Dirghi', () => {
  assert.ok(PROVIDER_IDS.includes('dirghi'))
  assert.equal(providerUnitCharge('dirghi', 'dg:dirghi_motion'), 1500)
  assert.equal(providerUnitCharge('dirghi', 'wan_3.0_ref'), 2500)
  assert.deepEqual(getProviderPricing('dirghi').catalog, { ...DIRGHI_MODEL_PRICES })

  const pub = buildPublicPricing().providers.dirghi
  assert.equal(pub.name, 'ARKX Drghi')
  assert.deepEqual(pub.models, { ...DIRGHI_MODEL_PRICES })
  assert.deepEqual(pub.price_range, { min: 1000, max: 3000 })

  const qris = QRIS_TABLES.find((t: any) => t.table === 'dirghi_topup')
  assert.deepEqual(
    { mode: qris?.mode, balanceTable: qris?.balanceTable, creditColumn: qris?.creditColumn },
    { mode: 'credit', balanceTable: 'dirghi_balance', creditColumn: 'amount' },
  )

  assert.equal(petakanStatusDirghi({ status: 'processing', success: false }).keadaan, 'berjalan')
  assert.deepEqual(
    petakanStatusDirghi({ status: 'success', success: true, video_url: 'https://cdn/v.mp4' }),
    { keadaan: 'selesai', resultUrl: 'https://cdn/v.mp4' },
  )
  assert.equal(petakanStatusDirghi({ status: 'failed', code: 'RENDER_TIMEOUT' }).keadaan, 'gagal')
})

test('wallet deduct menolak Offline, refund tepat sekali', async () => {
  db.prepare('INSERT INTO dirghi_balance (user_id, balance) VALUES (1, 10000)').run()

  const offline = await walletApi('POST', '/api/dirghi-wallet/deduct', {
    model: 'seedance_2.0_mini', quantity: 1, batch_id: 'offline-test',
  })
  assert.equal(offline.status, 400)
  assert.equal((db.prepare('SELECT balance FROM dirghi_balance WHERE user_id = 1').get() as any).balance, 10000)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM dirghi_usage').get() as any).n, 0)

  const deduct = await walletApi('POST', '/api/dirghi-wallet/deduct', {
    model: 'dg:kling_mc_hd_1080p', quantity: 1, batch_id: 'dirghi-test-batch',
  })
  assert.equal(deduct.status, 200, JSON.stringify(deduct.body))
  assert.equal(deduct.body.deducted, 1500)
  assert.equal(deduct.body.balance, 8500)

  const refund1 = await walletApi('POST', '/api/dirghi-wallet/refund', { batch_id: 'dirghi-test-batch' })
  assert.equal(refund1.status, 200, JSON.stringify(refund1.body))
  assert.equal(refund1.body.balance, 10000)
  const refund2 = await walletApi('POST', '/api/dirghi-wallet/refund', { batch_id: 'dirghi-test-batch' })
  assert.equal(refund2.status, 404)
  assert.equal((db.prepare('SELECT balance FROM dirghi_balance WHERE user_id = 1').get() as any).balance, 10000)
})

test('relay menolak tiket model murah untuk submit model mahal', async () => {
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('dirghi_master_api_key', 'test-only-fake-key')").run()
  const usage = db.prepare(
    "INSERT INTO dirghi_usage (user_id, model, cost, units, batch_id, status) VALUES (1, 'minimax_h3_480p', 1000, 1, 'mismatch-test', 'used')",
  ).run()
  const res = await fetch(`${base}/api/public/dirghi/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-App-Token': token,
      'X-Provider-Charge': String(usage.lastInsertRowid),
    },
    body: JSON.stringify({ model: 'wan_3.0_ref', image_urls: [img()], video_url: vid() }),
  })
  const body = await res.json() as any
  assert.equal(res.status, 402, JSON.stringify(body))
  assert.equal(body.code, 'CHARGE_MODEL_MISMATCH')
  const ticket = db.prepare(
    "SELECT used_jobs FROM provider_charge_ticket WHERE provider = 'dirghi' AND usage_id = ?",
  ).get(Number(usage.lastInsertRowid)) as { used_jobs: number } | undefined
  assert.equal(ticket?.used_jobs ?? 0, 0, 'mismatch ditolak sebelum klaim, tiket tidak hangus')
})

test('chip durasi halaman Drghi = durasi, tarif & resolusi spesifikasi model (satu sumber)', async () => {
  const { QUALITY_OPTIONS } = await import('../src/pages/image-to-video/constants.ts')
  for (const m of dirghiModelsByCategory('video')) {
    const opts = QUALITY_OPTIONS.dirghi[`dg:${m.id}`] || []
    const durasi = m.durations?.length ? m.durations : [Number.parseInt(m.durationLabel) || 15]
    assert.deepEqual(opts.map((q) => q.duration), durasi, `${m.id}: chip durasi = spec`)
    for (const q of opts) {
      assert.equal(q.cr, m.price, `${m.id}: tarif chip = harga spec`)
      assert.equal(q.resolution, m.resolution, `${m.id}: resolusi chip = spec`)
    }
  }
})
