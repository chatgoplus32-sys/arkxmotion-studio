// ─── Relay edit gambar Kie AI (Seedream 5.0) ───────────────────────────────
// Alur yang diuji di sini (HTTP sungguhan, router asli, SQLite sementara,
// upstream Kie di-mock):
//   1. submit image-edit kunci member: payload tervalidasi diteruskan ke
//      createTask persis kontrak docs.kie.ai (model, prompt, image_urls,
//      aspect_ratio, quality, output_format, nsfw_checker);
//   2. payload tidak sah (aspect di luar enum, image_urls kosong / >10 /
//      bukan URL, prompt kosong) ditolak 400 SEBELUM upstream dipanggil;
//   3. penolakan upstream (HTTP 200 + code 402) diteruskan sebagai
//      {ok:false, error} tanpa HTML mentah;
//   4. jalur kunci server: tanpa tiket → 402; dengan tiket /deduct → submit
//      memakai token pool (bukan sentinel), polling memakai token yang sama
//      (afinitas task).
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-kie-image-proxy.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-jwt-secret-kie-image-proxy'
process.env.JWT_SECRET = JWT_SECRET

const db = (await import('../server/db.js')).default as any
const kieWalletRoutes = (await import('../server/routes/kieWallet.js')).default
const publicEmixKieRoutes = (await import('../server/routes/publicEmixKie.js')).default
const { kiePoolAddBulk } = await import('../server/lib/kiePool.js')

const USER_ID = 1
const userToken = jwt.sign({ id: USER_ID, email: 'user@test.local', role: 'user' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/kie-wallet', kieWalletRoutes)
app.use('/api/public/emixkie', publicEmixKieRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'User Uji', 'user', 1)").run(USER_ID, 'user@test.local')
})

beforeEach(() => {
  for (const t of ['kie_topup', 'kie_usage', 'kie_balance', 'kie_master_token', 'kie_task_token', 'provider_charge_ticket']) {
    db.prepare(`DELETE FROM ${t}`).run()
  }
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function api(method: string, path: string, opts: { body?: unknown; token?: string; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

/** Mock fetch upstream Kie; request ke server lokal diteruskan ke fetch asli. */
function mockKieFetch(handler: (url: string, init: any) => Response | null) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input)
    if (url.startsWith(base)) return originalFetch(input, init)
    const res = handler(url, init)
    if (res) return res
    return new Response(JSON.stringify({ code: 404, msg: 'not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return () => {
    globalThis.fetch = originalFetch
  }
}

const IMAGE_PAYLOAD = {
  model: 'seedream/5-pro-image-to-image',
  input: {
    prompt: 'Buat pakai kacamata',
    image_urls: ['https://cdn.example/ref.jpg'],
    aspect_ratio: '9:16',
    quality: 'high',
    output_format: 'jpeg',
    nsfw_checker: true,
  },
}

test('submit kunci member: payload edit gambar diteruskan utuh ke createTask', async () => {
  const upstream: Array<{ url: string; body: any; auth: string }> = []
  const restore = mockKieFetch((url, init) => {
    if (!url.includes('/jobs/createTask')) return null
    upstream.push({ url, body: JSON.parse(String(init?.body || '{}')), auth: String(init?.headers?.Authorization || '') })
    return new Response(JSON.stringify({ code: 200, data: { taskId: 'task_seedream_9' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const res = await api('POST', '/api/public/emixkie', {
      body: { action: 'submit', provider: 'kie', apiKey: 'key-member-1', payload: IMAGE_PAYLOAD },
    })
    assert.equal(res.status, 200)
    assert.equal(res.data.ok, true)
    assert.equal(res.data.data.taskId, 'task_seedream_9')
    assert.equal(upstream.length, 1)
    assert.equal(upstream[0].auth, 'Bearer key-member-1')
    assert.deepEqual(upstream[0].body, IMAGE_PAYLOAD)
  } finally {
    restore()
  }
})

test('submit kunci member: ketiga slug Seedream diterima', async () => {
  const restore = mockKieFetch((url) => {
    if (!url.includes('/jobs/createTask')) return null
    return new Response(JSON.stringify({ code: 200, data: { taskId: 'task_seedream_x' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    for (const model of ['seedream/5-pro-image-to-image', 'seedream/5-flash-image-to-image', 'seedream/5-lite-image-to-image']) {
      const res = await api('POST', '/api/public/emixkie', {
        body: { action: 'submit', provider: 'kie', apiKey: 'key-member-1', payload: { ...IMAGE_PAYLOAD, model } },
      })
      assert.equal(res.status, 200, model)
      assert.equal(res.data.ok, true, model)
    }
  } finally {
    restore()
  }
})

test('submit: payload tidak sah ditolak 400 sebelum upstream dipanggil', async () => {
  let upstreamCalls = 0
  const restore = mockKieFetch((url) => {
    if (url.includes('/jobs/createTask')) upstreamCalls += 1
    return new Response(JSON.stringify({ code: 200, data: { taskId: 'task_seedream_x' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const bad: Array<[string, any, RegExp?]> = [
      ['aspect di luar enum', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, aspect_ratio: '21:9' } }],
      ['quality di luar enum', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, quality: 'ultra' } }],
      ['format di luar enum', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, output_format: 'webp' } }],
      // Regresi live 2026-12-08: Kie menolak output_format "jpg" — relay
      // harus menolaknya 400 dengan pesan jelas sebelum sampai upstream.
      ['format jpg ditolak Kie', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, output_format: 'jpg' } }, /"jpg" tidak diterima Kie AI.*jpeg/],
      ['prompt kosong', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, prompt: '   ' } }],
      ['tanpa image_urls', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, image_urls: [] } }],
      ['image_urls > 10', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, image_urls: Array.from({ length: 11 }, (_, i) => `https://a.example/${i}.jpg`) } }],
      ['image_urls data URI', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, image_urls: ['data:image/png;base64,AAA'] } }],
      ['image_urls bukan URL', { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, image_urls: ['notaurl'] } }],
    ]
    for (const [nama, payload, pola] of bad) {
      const res = await api('POST', '/api/public/emixkie', {
        body: { action: 'submit', provider: 'kie', apiKey: 'key-member-1', payload },
      })
      assert.equal(res.status, 400, nama)
      assert.equal(res.data.ok, false, nama)
      assert.ok(typeof res.data.error === 'string' && res.data.error.length > 0, nama)
      if (pola) assert.match(res.data.error, pola, nama)
    }
    assert.equal(upstreamCalls, 0, 'tidak satu pun payload buruk boleh sampai ke upstream')
  } finally {
    restore()
  }
})

test('submit: penolakan upstream (code 402 di body) diteruskan sebagai error bersih', async () => {
  const restore = mockKieFetch((url) => {
    if (!url.includes('/jobs/createTask')) return null
    return new Response(JSON.stringify({ code: 402, msg: 'Insufficient credits' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const res = await api('POST', '/api/public/emixkie', {
      body: { action: 'submit', provider: 'kie', apiKey: 'key-member-1', payload: IMAGE_PAYLOAD },
    })
    assert.equal(res.status, 200)
    assert.equal(res.data.ok, false)
    assert.match(res.data.error, /Insufficient credits/)
  } finally {
    restore()
  }
})

test('relay kunci server: tanpa tiket → 402; dengan tiket → token pool, status afinitas sama', async () => {
  kiePoolAddBulk('pool-token-1\npool-token-2', 'Pool uji')
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)

  const calls: Array<{ url: string; auth: string }> = []
  const restore = mockKieFetch((url, init) => {
    const auth = String(init?.headers?.Authorization || '')
    calls.push({ url, auth })
    if (url.includes('/jobs/createTask')) {
      return new Response(JSON.stringify({ code: 200, data: { taskId: 'kie-task-img-1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('/jobs/recordInfo')) {
      return new Response(
        JSON.stringify({ code: 200, data: { state: 'success', resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/hasil.png'] }) } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    return null
  })
  try {
    const tanpaTiket = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken },
      body: { action: 'submit', provider: 'kie', apiKey: '__arkxmotion_server_key__', payload: IMAGE_PAYLOAD },
    })
    assert.equal(tanpaTiket.status, 402)

    const deduct = await api('POST', '/api/kie-wallet/deduct', {
      token: userToken,
      body: { model: 'seedream/5-pro-image-to-image', quantity: 1 },
    })
    assert.equal(deduct.status, 200)
    assert.equal(deduct.data.deducted, 1500, 'tarif default wallet Kie Rp 1.500')

    const submit = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken, 'X-Provider-Charge': String(deduct.data.usage_id) },
      body: { action: 'submit', provider: 'kie', apiKey: '__arkxmotion_server_key__', payload: IMAGE_PAYLOAD },
    })
    assert.equal(submit.status, 200)
    assert.equal(submit.data.ok, true)
    assert.equal(submit.data.data.taskId, 'kie-task-img-1')

    const createCall = calls.find((c) => c.url.includes('/jobs/createTask'))
    assert.ok(createCall)
    assert.ok(createCall.auth.startsWith('Bearer pool-token-'))
    assert.ok(!createCall.auth.includes('__arkxmotion_server_key__'))

    const status = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken },
      body: { action: 'status', provider: 'kie', apiKey: '__arkxmotion_server_key__', taskId: 'kie-task-img-1' },
    })
    assert.equal(status.status, 200)
    assert.equal(status.data.ok, true)
    assert.equal(status.data.data.state, 'success')
    const statusCall = calls.filter((c) => c.url.includes('/jobs/recordInfo')).at(-1)
    assert.ok(statusCall)
    assert.equal(statusCall.auth, createCall.auth, 'polling memakai token pembuat task')
  } finally {
    restore()
  }
})

test('submit kunci server: payload tidak sah → 400 dan saldo dikembalikan', async () => {
  kiePoolAddBulk('pool-token-1', 'Pool uji')
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)
  let upstreamCalls = 0
  const restore = mockKieFetch((url) => {
    if (url.includes('/jobs/createTask')) upstreamCalls += 1
    return new Response(JSON.stringify({ code: 200, data: { taskId: 'kie-task-img-1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const deduct = await api('POST', '/api/kie-wallet/deduct', {
      token: userToken,
      body: { model: 'seedream/5-pro-image-to-image', quantity: 1 },
    })
    assert.equal(deduct.status, 200)
    const bal0 = deduct.data.balance

    const res = await api('POST', '/api/public/emixkie', {
      headers: { 'X-App-Token': userToken, 'X-Provider-Charge': String(deduct.data.usage_id) },
      body: {
        action: 'submit',
        provider: 'kie',
        apiKey: '__arkxmotion_server_key__',
        payload: { ...IMAGE_PAYLOAD, input: { ...IMAGE_PAYLOAD.input, aspect_ratio: '21:9' } },
      },
    })
    assert.equal(res.status, 400)
    assert.match(res.data.error, /aspect_ratio/)
    assert.equal(upstreamCalls, 0)

    const bal = await api('GET', '/api/kie-wallet/balance', { token: userToken })
    assert.equal(bal.data.balance, bal0 + 1500, 'saldo kembali setelah penolakan validasi')
  } finally {
    restore()
  }
})
