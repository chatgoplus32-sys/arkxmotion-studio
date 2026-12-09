// ─── Rotasi token Kie AI + penghapusan provider Emix ───────────────────────
// Regresi live 2026-12-08 14:15 WIB: tes Edit Image (Admin, Seedream Pro)
// gagal "Credits insufficient" TANPA pindah ke token lain. Pool terbukti
// sehat (screenshot System Settings 14:19 WIB: 242 token, semua Aktif,
// masing-masing sisa 80 kredit) — jadi penyebabnya jalur kunci member:
// submit memakai key Kie member sendiri, satu percobaan, tanpa rotasi dan
// tanpa fallback ke pool. Perbaikan: kunci member yang habis kredit
// (402/insufficient) otomatis di-fallback sekali ke token pool server;
// kunci member yang ditolak (401/403) TIDAK di-fallback supaya key yang
// dicabut tidak menguras pool.
// Diuji di sini (HTTP sungguhan, router asli, SQLite sementara, upstream
// Kie di-mock): rotasi pool di relay, fallback klien, penolakan Emix,
// dan tidak adanya lagi opsi Emix di katalog/UI.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'
import { EMIX_KIE_MODELS } from '../src/lib/emixKie.js'
import { AA2_MOTION_MODELS } from '../src/lib/aa2Motion.js'
import { buildKieImagePayload, isKieCreditError, submitKieImageTask } from '../src/lib/kieImage.js'
import { SERVER_KEY } from '../src/lib/providerServerKey.js'
import { PROVIDER_CONFIGS } from '../src/stores/providerManager.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// ── 1. Katalog: tidak ada lagi model/provider Emix ─────────────────────────

test('katalog motion: tidak ada model Emix (hanya Kie)', () => {
  for (const m of EMIX_KIE_MODELS) {
    assert.equal(m.provider, 'kie')
    assert.ok(!m.key.startsWith('emix:'))
  }
  for (const m of AA2_MOTION_MODELS) {
    assert.equal(m.provider, 'kie')
    assert.ok(!m.key.startsWith('emix:'))
  }
})

test('providerManager: konfigurasi Emix AI sudah dihapus', () => {
  assert.ok(!('emix' in PROVIDER_CONFIGS))
  assert.ok('kie' in PROVIDER_CONFIGS)
})

test('UI: opsi provider Emix tidak muncul di Motion/Suno/Providers', () => {
  const motion = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'Motion.tsx'), 'utf8')
  assert.doesNotMatch(motion, /MOTION_PROVIDER_IDS = \[[^\]]*'emix'/)
  assert.doesNotMatch(motion, /emix: \{ name: 'Emix AI'/)
  assert.doesNotMatch(motion, /<option[^>]*value="emix"/)
  // Yang BOLEH tersisa: migrasi member lama 'emix' → 'kie'.
  assert.match(motion, /\(provider as string\) === 'emix'/)
  const suno = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'SunoMusic.tsx'), 'utf8')
  assert.doesNotMatch(suno, /value="emix"/)
  assert.doesNotMatch(suno, /Emix AI/)
  const providers = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'Providers.tsx'), 'utf8')
  assert.doesNotMatch(providers, /key: 'emix'/)
  assert.doesNotMatch(providers, /selectedProvider === 'emix'/)
})

// ── 2. Klasifikasi error kredit (penentu fallback) ─────────────────────────

test('isKieCreditError: 402/insufficient → true; 401/403/key invalid → false', () => {
  assert.equal(isKieCreditError(new Error("Credits insufficient: Your current balance isn't enough to run this request. Please top up to continue.")), true)
  assert.equal(isKieCreditError(new Error('Insufficient credits')), true)
  assert.equal(isKieCreditError(new Error('402 Payment Required')), true)
  assert.equal(isKieCreditError(new Error('Quota exceeded')), true)
  assert.equal(isKieCreditError(new Error('401 Unauthorized')), false)
  assert.equal(isKieCreditError(new Error('403 Forbidden')), false)
  assert.equal(isKieCreditError(new Error('Invalid API key')), false)
  assert.equal(isKieCreditError(new Error('API key tidak valid atau kedaluwarsa')), false)
  assert.equal(isKieCreditError(new Error('boom')), false)
})

// ── 3. Fallback klien: kunci member habis kredit → token server ────────────

/** Mock fetch untuk proxy /api/public/emixkie; tangkap body + header. */
function mockProxy(handler: (body: any, headers: Record<string, string>) => { status: number; json: any }) {
  const originalFetch = globalThis.fetch
  const calls: Array<{ body: any; headers: Record<string, string> }> = []
  globalThis.fetch = (async (_input: any, init: any) => {
    const body = JSON.parse(String(init?.body || '{}'))
    calls.push({ body, headers: { ...(init?.headers || {}) } })
    const r = handler(body, calls.at(-1)!.headers)
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return {
    calls,
    restore: () => {
      globalThis.fetch = originalFetch
    },
  }
}

function imagePayload() {
  return buildKieImagePayload({
    model: 'seedream/5-pro-image-to-image',
    prompt: 'Buat pakai kacamata',
    imageUrls: ['https://cdn.example/ref.jpg'],
    aspectRatio: '9:16',
    quality: 'high',
    outputFormat: 'jpeg',
  })
}

test('submitKieImageTask: kunci member 402 → fallback token server sukses', async () => {
  let fallbackCalls = 0
  const m = mockProxy((body) => {
    if (body.apiKey === SERVER_KEY) {
      return { status: 200, json: { ok: true, data: { taskId: 'task-fallback-1' } } }
    }
    return { status: 200, json: { ok: false, error: "Credits insufficient: Your current balance isn't enough to run this request. Please top up to continue." } }
  })
  try {
    const hasil = await submitKieImageTask('key-member-1', imagePayload(), null, {
      toServerKey: async () => {
        fallbackCalls += 1
        return { apiKey: SERVER_KEY, chargeId: 99 }
      },
    })
    assert.equal(hasil.taskId, 'task-fallback-1')
    assert.equal(hasil.apiKey, SERVER_KEY, 'poll harus memakai kunci server pembuat task, bukan kunci member')
    assert.equal(hasil.chargeId, 99)
    assert.equal(m.calls.length, 2, 'submit diulang sekali lewat token server')
    assert.equal(m.calls[0].body.apiKey, 'key-member-1')
    assert.equal(m.calls[1].body.apiKey, SERVER_KEY)
    assert.equal(m.calls[1].headers['X-Provider-Charge'], '99', 'tiket /deduct ikut ke relay')
    assert.equal(fallbackCalls, 1)
  } finally {
    m.restore()
  }
})

test('submitKieImageTask: kunci member 401 → TIDAK fallback', async () => {
  let fallbackCalls = 0
  const m = mockProxy(() => ({ status: 200, json: { ok: false, error: 'Invalid API key' } }))
  try {
    await assert.rejects(
      submitKieImageTask('key-member-1', imagePayload(), null, {
        toServerKey: async () => {
          fallbackCalls += 1
          return { apiKey: SERVER_KEY }
        },
      }),
      /Invalid API key/,
    )
    assert.equal(m.calls.length, 1, 'kunci ditolak tidak boleh mencoba pool')
    assert.equal(fallbackCalls, 0)
  } finally {
    m.restore()
  }
})

test('submitKieImageTask: kunci server 402 → TIDAK fallback (relay yang merotasi)', async () => {
  let fallbackCalls = 0
  const m = mockProxy(() => ({ status: 200, json: { ok: false, error: 'Insufficient credits' } }))
  try {
    await assert.rejects(
      submitKieImageTask(SERVER_KEY, imagePayload(), 7, {
        toServerKey: async () => {
          fallbackCalls += 1
          return { apiKey: SERVER_KEY }
        },
      }),
      /Insufficient credits/,
    )
    assert.equal(m.calls.length, 1)
    assert.equal(fallbackCalls, 0)
  } finally {
    m.restore()
  }
})

test('submitKieImageTask: fallback ikut gagal → error fallback yang dilempar', async () => {
  const m = mockProxy((body) => {
    if (body.apiKey === SERVER_KEY) {
      return { status: 200, json: { ok: false, error: 'Insufficient credits' } }
    }
    return { status: 200, json: { ok: false, error: 'Insufficient credits' } }
  })
  try {
    await assert.rejects(
      submitKieImageTask('key-member-1', imagePayload(), null, {
        toServerKey: async () => ({ apiKey: SERVER_KEY, chargeId: 5 }),
      }),
      /Insufficient credits/,
    )
    assert.equal(m.calls.length, 2)
  } finally {
    m.restore()
  }
})

// ── 4. Rotasi pool di relay + penolakan Emix ───────────────────────────────

const DB_PATH = path.join(__dirname, '..', 'data', 'test-kie-image-rotation.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-jwt-secret-kie-image-rotation'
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

async function deductTicket() {
  const deduct = await api('POST', '/api/kie-wallet/deduct', {
    token: userToken,
    body: { model: 'seedream/5-pro-image-to-image', quantity: 1 },
  })
  assert.equal(deduct.status, 200)
  return deduct.data.usage_id as number
}

async function submitServerKey(usageId: number) {
  return api('POST', '/api/public/emixkie', {
    headers: { 'X-App-Token': userToken, 'X-Provider-Charge': String(usageId) },
    body: { action: 'submit', provider: 'kie', apiKey: '__arkxmotion_server_key__', payload: IMAGE_PAYLOAD },
  })
}

test('relay kunci server: token pertama 402 → rotasi ke token kedua', async () => {
  kiePoolAddBulk('pool-token-1\npool-token-2', 'Pool uji')
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)
  const auths: string[] = []
  const restore = mockKieFetch((url, init) => {
    if (!url.includes('/jobs/createTask')) return null
    const auth = String(init?.headers?.Authorization || '')
    auths.push(auth)
    if (auths.length === 1) {
      return new Response(JSON.stringify({ code: 402, msg: "Credits insufficient: Your current balance isn't enough" }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ code: 200, data: { taskId: 'kie-task-rotasi-1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const usageId = await deductTicket()
    const res = await submitServerKey(usageId)
    assert.equal(res.status, 200)
    assert.equal(res.data.ok, true)
    assert.equal(res.data.data.taskId, 'kie-task-rotasi-1')
    assert.equal(auths.length, 2, 'token pertama yang habis harus dilewati')
    assert.notEqual(auths[0], auths[1], 'token kedua berbeda dari yang pertama')
    const cooldown = (db.prepare("SELECT COUNT(*) AS n FROM kie_master_token WHERE status = 'cooldown'").get() as { n: number }).n
    assert.equal(cooldown, 1, 'token yang habis kredit masuk cooldown 1 jam')
  } finally {
    restore()
  }
})

test('relay kunci server: error kredit tanpa field code tetap merotasi', async () => {
  kiePoolAddBulk('pool-token-1\npool-token-2', 'Pool uji')
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)
  let calls = 0
  const restore = mockKieFetch((url) => {
    if (!url.includes('/jobs/createTask')) return null
    calls += 1
    if (calls === 1) {
      // Kie kadang menjawab HTTP 200 + msg tanpa code — klasifikasi rotasi
      // tidak boleh bergantung pada field code saja.
      return new Response(JSON.stringify({ msg: "Credits insufficient: Your current balance isn't enough" }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ code: 200, data: { taskId: 'kie-task-rotasi-2' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const usageId = await deductTicket()
    const res = await submitServerKey(usageId)
    assert.equal(res.status, 200)
    assert.equal(res.data.ok, true)
    assert.equal(res.data.data.taskId, 'kie-task-rotasi-2')
    assert.equal(calls, 2)
  } finally {
    restore()
  }
})

test('relay kunci server: semua token 402 → error menyebut pool + saldo dikembalikan', async () => {
  kiePoolAddBulk('pool-token-1\npool-token-2', 'Pool uji')
  db.prepare('INSERT INTO kie_balance (user_id, balance) VALUES (?, 25000)').run(USER_ID)
  const restore = mockKieFetch((url) => {
    if (!url.includes('/jobs/createTask')) return null
    return new Response(JSON.stringify({ code: 402, msg: 'Credits insufficient' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const usageId = await deductTicket()
    const res = await submitServerKey(usageId)
    assert.equal(res.status, 200)
    assert.equal(res.data.ok, false)
    assert.match(res.data.error, /semua 2 token pool Kie AI kehabisan kredit/)
    assert.match(res.data.error, /System Settings/)
    const bal = await api('GET', '/api/kie-wallet/balance', { token: userToken })
    assert.equal(bal.data.balance, 25000, 'saldo kembali penuh saat semua token gagal')
  } finally {
    restore()
  }
})

test('relay kunci member: error kredit tanpa field code diteruskan (bukan "tanpa Task ID")', async () => {
  const restore = mockKieFetch((url) => {
    if (!url.includes('/jobs/createTask')) return null
    return new Response(JSON.stringify({ msg: "Credits insufficient: Your current balance isn't enough" }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const res = await api('POST', '/api/public/emixkie', {
      body: { action: 'submit', provider: 'kie', apiKey: 'key-member-1', payload: IMAGE_PAYLOAD },
    })
    assert.equal(res.status, 200)
    assert.equal(res.data.ok, false)
    assert.match(res.data.error, /Credits insufficient/)
  } finally {
    restore()
  }
})

test('relay: provider emix ditolak 400 dengan pesan jelas, tanpa upstream', async () => {
  let upstreamCalls = 0
  const restore = mockKieFetch((url) => {
    if (url.includes('/jobs/createTask')) upstreamCalls += 1
    return new Response(JSON.stringify({ code: 200, data: { taskId: 'x' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  try {
    const res = await api('POST', '/api/public/emixkie', {
      body: { action: 'submit', provider: 'emix', apiKey: 'key-member-1', payload: IMAGE_PAYLOAD },
    })
    assert.equal(res.status, 400)
    assert.equal(res.data.ok, false)
    assert.match(res.data.error, /Emix AI sudah dihapus.*Kie AI/)
    assert.equal(upstreamCalls, 0)
  } finally {
    restore()
  }
})
