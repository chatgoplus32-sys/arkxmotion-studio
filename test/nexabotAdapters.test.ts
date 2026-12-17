// Task 4 — matriks kompatibilitas endpoint × auth dan dua adapter terpisah.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-adapters.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
process.env.NEXABOT_BASE = 'https://nexabot.id'

const db = (await import('../server/db.js')).default as any
const { SESSION_IDS, upsertSession } = await import('../server/lib/nexabotSessionManager.js')
const { authKindForEndpoint, NEXABOT_ADAPTER_TIMEOUTS } = await import('../shared/nexabotEndpointAuth.js')
const { browserAdapter } = await import('../server/lib/nexabotBrowserAdapter.js')
const { apiAdapter } = await import('../server/lib/nexabotApiAdapter.js')

const COOKIE = 'session=cookie-satu; theme=dark'
const API_KEY = 'api-key-dua'
upsertSession({ id: SESSION_IDS[0], label: 'Cookie', authenticationType: 'cookie', secret: COOKIE })
upsertSession({ id: SESSION_IDS[1], label: 'API', authenticationType: 'api_key', secret: API_KEY, apiKey: API_KEY })

const calls: { url: string; init: any }[] = []
let nextResponse: { status: number; body: string; headers?: Record<string, string> } = { status: 200, body: '{"job_id":"job-1"}' }
const originalFetch = globalThis.fetch
globalThis.fetch = async (url: any, init: any) => {
  calls.push({ url: String(url), init })
  return new Response(nextResponse.body, {
    status: nextResponse.status,
    headers: { 'Content-Type': 'application/json', ...(nextResponse.headers || {}) },
  })
}

const logs: string[] = []
const originalWarn = console.warn
const originalError = console.error
console.warn = (...args: any[]) => { logs.push(args.map(String).join(' ')) }
console.error = (...args: any[]) => { logs.push(args.map(String).join(' ')) }

after(() => {
  globalThis.fetch = originalFetch
  console.warn = originalWarn
  console.error = originalError
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('matriks endpoint menentukan jenis auth yang sah', () => {
  for (const ep of ['/api/v1/api/credit', '/api/v1/image', '/api/generators/voices']) {
    assert.equal(authKindForEndpoint(ep), 'api_key', ep)
  }
  for (const ep of ['/api/v1/generate', '/api/generators/image', '/api/v1/credits']) {
    assert.equal(authKindForEndpoint(ep), 'cookie', ep)
  }
  for (const ep of ['/api/v1/jobs/abc', '/api/v1/jobs/abc/download']) {
    assert.equal(authKindForEndpoint(ep), 'both', ep)
  }
})

test('adapter browser menolak session api-key sebelum fetch', async () => {
  calls.length = 0
  await assert.rejects(() => browserAdapter.authenticate(SESSION_IDS[1]), /cookie/i)
  assert.equal(calls.length, 0)
})

test('adapter API menolak session cookie sebelum fetch', async () => {
  calls.length = 0
  await assert.rejects(() => apiAdapter.authenticate(SESSION_IDS[0]), /api key/i)
  assert.equal(calls.length, 0)
})

test('submit browser memakai /api/v1/generate dengan Cookie, UA, Origin, Referer, dan timeout 180s', async () => {
  calls.length = 0
  nextResponse = { status: 200, body: '{"job_id":"job-browser"}' }
  const hasil = await browserAdapter.submit({ sessionId: SESSION_IDS[0], model: 'omni_flash', payload: { prompt: 'kucing' }, chargeToken: 'usage-1' })
  assert.equal(hasil.providerJobId, 'job-browser')
  assert.ok(calls[0].url.endsWith('/api/v1/generate'))
  assert.equal(calls[0].init.method, 'POST')
  assert.ok(calls[0].init.headers.Cookie.includes('cookie-satu'))
  assert.ok(calls[0].init.headers['User-Agent'])
  assert.equal(calls[0].init.headers.Origin, 'https://nexabot.id')
  assert.ok(calls[0].init.headers.Referer.startsWith('https://nexabot.id'))
  assert.ok(calls[0].init.signal instanceof AbortSignal)
  assert.equal(NEXABOT_ADAPTER_TIMEOUTS.submit, 180_000)
  assert.equal(NEXABOT_ADAPTER_TIMEOUTS.poll, 25_000)
  assert.equal(NEXABOT_ADAPTER_TIMEOUTS.download, 180_000)
})

test('submit API memakai /api/v1/api dengan x-api-key tanpa Cookie', async () => {
  calls.length = 0
  nextResponse = { status: 200, body: '{"job_id":"job-api"}' }
  const hasil = await apiAdapter.submit({ sessionId: SESSION_IDS[1], model: 'omni_flash', payload: { prompt: 'kucing' }, chargeToken: 'usage-2' })
  assert.equal(hasil.providerJobId, 'job-api')
  assert.ok(calls[0].url.endsWith('/api/v1/api'))
  assert.equal(calls[0].init.headers['x-api-key'], API_KEY)
  assert.equal(calls[0].init.headers.Cookie, undefined)
})

test('429 menyimpan Retry-After pada error', async () => {
  nextResponse = { status: 429, body: '{"error":"busy"}', headers: { 'Retry-After': '7' } }
  await assert.rejects(
    () => browserAdapter.submit({ sessionId: SESSION_IDS[0], model: 'omni_flash', payload: {}, chargeToken: 'usage-3' }),
    (error: any) => {
      assert.equal(error.status, 429)
      assert.equal(error.retryAfterSeconds, 7)
      assert.equal(error.transient, true)
      return true
    },
  )
})

test('poll memakai session yang menyimpan job, bukan session lain', async () => {
  calls.length = 0
  nextResponse = { status: 200, body: '{"status":"processing"}' }
  await browserAdapter.pollStatus('job-abc', SESSION_IDS[0])
  assert.ok(calls[0].url.endsWith('/api/v1/jobs/job-abc'))
  assert.ok(calls[0].init.headers.Cookie.includes('cookie-satu'))
  assert.equal(calls[0].init.headers['x-api-key'], undefined)

  calls.length = 0
  await apiAdapter.pollStatus('job-abc', SESSION_IDS[1])
  assert.equal(calls[0].init.headers['x-api-key'], API_KEY)
  assert.equal(calls[0].init.headers.Cookie, undefined)
})

test('endpoint gambar sinkron mengembalikan resultUrl, bukan job id', async () => {
  nextResponse = { status: 200, body: '{"image":{"url":"https://cdn.example/img.png"}}' }
  calls.length = 0
  const viaApi = await apiAdapter.submit({ sessionId: SESSION_IDS[1], model: 'nano_banana_2', payload: { prompt: 'x' }, chargeToken: 'u', endpoint: '/api/v1/image' })
  assert.equal(viaApi.resultUrl, 'https://cdn.example/img.png')
  assert.equal(viaApi.providerJobId, undefined)
  assert.ok(calls[0].url.endsWith('/api/v1/image'))

  calls.length = 0
  const viaWeb = await browserAdapter.submit({ sessionId: SESSION_IDS[0], model: 'nano_banana_2', payload: { prompt: 'x', refs: ['r'], use_unlimited: true }, chargeToken: 'u', endpoint: '/api/generators/image' })
  assert.equal(viaWeb.resultUrl, 'https://cdn.example/img.png')
  assert.ok(calls[0].url.endsWith('/api/generators/image'))
})

test('payload multipart (base64) dikirim sebagai FormData untuk voice clone', async () => {
  calls.length = 0
  nextResponse = { status: 200, body: '{"job_id":"up-voice"}' }
  await apiAdapter.submit({
    sessionId: SESSION_IDS[1],
    model: 'tts',
    chargeToken: 'u',
    endpoint: '/api/v1/voice/clone',
    payload: {
      multipart: {
        fields: { name: 'my-voice' },
        files: [{ field: 'audio', filename: 'sampel.wav', type: 'audio/wav', dataUrl: `data:audio/wav;base64,${Buffer.from('wav-bytes').toString('base64')}` }],
      },
    },
  })
  const body = calls[0].init.body
  assert.ok(body instanceof FormData, 'body harus FormData, bukan JSON')
  assert.equal(calls[0].init.headers['Content-Type'], undefined, 'boundary diatur fetch, bukan manual')
  assert.equal(calls[0].init.headers['x-api-key'], API_KEY)
  assert.equal(body.get('name'), 'my-voice')
  assert.equal((body.get('audio') as File).name, 'sampel.wav')
})

test('status job dibaca dari bentuk upstream bersarang (job.status & job.storage_url)', async () => {
  const { jobStatusFromBody } = await import('../server/lib/nexabotBrowserAdapter.js')
  const done = jobStatusFromBody(JSON.stringify({
    ok: true,
    job: { id: 'x', status: 'done', has_file: true, storage_url: 'https://cdn.example/a.mp4' },
  }))
  assert.equal(done.state, 'completed')
  assert.equal(done.resultUrl, 'https://cdn.example/a.mp4')

  const processing = jobStatusFromBody(JSON.stringify({ ok: true, job: { id: 'y', status: 'processing' } }))
  assert.equal(processing.state, 'processing')

  const failed = jobStatusFromBody(JSON.stringify({ ok: true, job: { id: 'z', status: 'failed', error: 'boom' } }))
  assert.equal(failed.state, 'failed')
  assert.equal(failed.error, 'boom')
})

test('error upstream tidak membocorkan kredensial ke log', async () => {
  logs.length = 0
  nextResponse = { status: 500, body: '{"error":"boom"}' }
  await assert.rejects(() => apiAdapter.submit({ sessionId: SESSION_IDS[1], model: 'omni_flash', payload: {}, chargeToken: 'usage-4' }))
  const joined = logs.join('\n')
  assert.ok(!joined.includes(API_KEY), 'log tidak boleh memuat API key')
  assert.ok(!joined.includes(COOKIE), 'log tidak boleh memuat cookie')
})
