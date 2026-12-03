/**
 * SEGEL: relay Weavy (`/api/public/weavy`).
 *
 * Yang dijaga:
 *  - Tanpa WEAVY_PROXY_URL(S) → 503 dan TIDAK ada request keluar sama sekali.
 *    Request langsung ke api.weavy.ai pasti 403 Cloudflare, jadi jangan dicoba.
 *  - Dengan proxy → ProxyAgent dipakai sebagai `dispatcher`, header asal
 *    app.weavy.ai terpasang, host tetap api.weavy.ai.
 *  - Host lock: skema absolut, `//host`, `..`, backslash, encoding ganda
 *    semuanya ditolak 400 tanpa satu pun fetch.
 *  - Refresh token Firebase ditukar ke Google TANPA proxy, lalu `id_token`
 *    dipakai ke Weavy; gagal → 401 weavy_token_expired.
 *  - Shape respons: sukses `{ok:true,status,data}`, gagal `{ok:false,status,error,data}`.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import jwt from 'jsonwebtoken'
import { ProxyAgent } from 'undici'

// Test ini menguji jalur relay LANGSUNG. Mode bridge (bookmarklet) dipakai
// saat runtime produksi, tapi kalau env-nya menyala di proses test, request
// akan mengantre 120 detik dan test gagal — matikan secara eksplisit.
process.env.WEAVY_BRIDGE_MODE = '0'

process.env.JWT_SECRET = 'weavy-test-jwt-secret'

const { default: publicWeavyRoutes, looksLikeJwt, looksLikeRefreshToken, redact } = await import(
  '../server/routes/publicWeavy.js'
)

// fetch global di-stub HANYA untuk panggilan keluar; request uji ke server
// lokal memakai `realFetch` agar tidak ikut ter-stub.
const realFetch = globalThis.fetch
type Call = { url: string; init: any }
const calls: Call[] = []
let responder: (url: string, init: any) => Response = () => Response.json({}, { status: 200 })
globalThis.fetch = (async (url: any, init: any) => {
  calls.push({ url: String(url), init })
  return responder(String(url), init)
}) as typeof fetch

const app = express()
app.use(express.json())
app.use('/api/public/weavy', publicWeavyRoutes)
const server = http.createServer(app)
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
const port = (server.address() as { port: number }).port
const BASE = `http://127.0.0.1:${port}/api/public/weavy`

const ARKX = jwt.sign({ id: 42, email: 'member@example.test', role: 'user' }, process.env.JWT_SECRET!)
const WEAVY_JWT = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.sig'
const PROXY_A = 'http://user:rahasia@127.0.0.1:8080'
const PROXY_B = 'http://user:rahasia@127.0.0.1:8081'

function clearEnv() {
  delete process.env.WEAVY_PROXY_URL
  delete process.env.WEAVY_PROXY_URLS
  delete process.env.WEAVY_FIREBASE_API_KEY
}
clearEnv()

/** Mulai tiap tes dari env bersih supaya kunci/proxy tes sebelumnya tidak bocor. */
function setProxy(...urls: string[]) {
  clearEnv()
  process.env.WEAVY_PROXY_URL = urls[0]
  if (urls.length > 1) process.env.WEAVY_PROXY_URLS = urls.join(',')
}

after(() => {
  globalThis.fetch = realFetch
  clearEnv()
  server.close()
})

type CallOpts = {
  path?: string
  method?: string
  /** Identitas ARKX → `X-App-Token` (opsional). */
  appToken?: string | null
  /** Kredensial Weavy → `Authorization` (default) atau `X-Weavy-Token`. */
  weavyToken?: string | null
  tokenHeader?: 'authorization' | 'x-weavy-token'
  body?: unknown
  headers?: Record<string, string>
}

async function call(o: CallOpts = {}): Promise<{ status: number; json: any; raw: string }> {
  const q = o.path === undefined ? '' : `?path=${encodeURIComponent(o.path)}`
  const headers: Record<string, string> = { ...(o.headers || {}) }
  if (o.appToken) headers['x-app-token'] = o.appToken
  if (o.weavyToken) {
    const h = o.tokenHeader ?? 'authorization'
    headers[h] = h === 'authorization' ? `Bearer ${o.weavyToken}` : o.weavyToken
  }
  const init: RequestInit = { method: o.method || 'GET', headers }
  if (o.body !== undefined) {
    headers['content-type'] = 'application/json'
    init.body = JSON.stringify(o.body)
  }
  const r = await realFetch(`${BASE}${q}`, init)
  const raw = await r.text()
  let json: any = null
  try {
    json = JSON.parse(raw)
  } catch {
    json = null
  }
  return { status: r.status, json, raw }
}

test('token helper: JWT vs refresh token', () => {
  assert.equal(looksLikeJwt(WEAVY_JWT), true)
  assert.equal(looksLikeJwt('AMf-vB-refresh'), false)
  assert.equal(looksLikeRefreshToken('AMf-vB-refresh'), true)
  assert.equal(looksLikeRefreshToken(WEAVY_JWT), false)
})

test('alias X-Weavy-Token tetap didukung, identitas app tidak diteruskan ke Weavy', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  responder = () => Response.json({ credits: 1 }, { status: 200 })
  const r = await call({
    path: '/v1/credits',
    weavyToken: WEAVY_JWT,
    tokenHeader: 'x-weavy-token',
    appToken: ARKX,
  })
  assert.equal(r.status, 200)
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${WEAVY_JWT}`)
  assert.ok(!('x-app-token' in calls[0].init.headers), 'identitas ARKX tidak boleh ikut ke Weavy')
})

test('(1) tanpa WEAVY_PROXY_URL(S) → 503 weavy_proxy_unconfigured, 0 fetch keluar', async () => {
  clearEnv()
  calls.length = 0
  const r = await call({ path: '/v1/credits', weavyToken: WEAVY_JWT })
  assert.equal(r.status, 503)
  assert.equal(r.json.ok, false)
  assert.equal(r.json.code, 'weavy_proxy_unconfigured')
  assert.equal(calls.length, 0, 'tidak boleh mencoba langsung ke api.weavy.ai')
})

test('(2) dispatcher ProxyAgent dipakai + header Origin/Referer/UA/Accept', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  responder = () => Response.json({ credits: 7 }, { status: 200 })

  const r = await call({ path: '/v1/credits', weavyToken: WEAVY_JWT })
  assert.equal(r.status, 200)
  assert.deepEqual(r.json, { ok: true, status: 200, data: { credits: 7 } })

  assert.equal(calls.length, 1)
  assert.ok(calls[0].init.dispatcher instanceof ProxyAgent, 'dispatcher harus ProxyAgent')
  const u = new URL(calls[0].url)
  assert.equal(u.origin, 'https://api.weavy.ai')
  assert.equal(u.pathname, '/api/v1/credits')
  assert.equal(calls[0].init.headers.Origin, 'https://app.weavy.ai')
  assert.equal(calls[0].init.headers.Referer, 'https://app.weavy.ai/')
  assert.match(calls[0].init.headers['User-Agent'], /Chrome\//)
  assert.equal(calls[0].init.headers.Accept, 'application/json')
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${WEAVY_JWT}`)
})

test('(3) WEAVY_PROXY_URLS dipakai bergiliran (round-robin)', async () => {
  setProxy(PROXY_A, PROXY_B)
  calls.length = 0
  responder = () => Response.json({}, { status: 200 })

  await call({ path: '/v1/credits', weavyToken: WEAVY_JWT })
  await call({ path: '/v1/credits', weavyToken: WEAVY_JWT })
  const d = calls.map((c) => c.init.dispatcher)
  assert.ok(d[0] instanceof ProxyAgent && d[1] instanceof ProxyAgent)
  assert.notEqual(d[0], d[1], 'dua proxy berbeda harus dipakai bergiliran')
})

test('(4) host lock: 5 payload ditolak 400 tanpa fetch', async () => {
  setProxy(PROXY_A)
  const payloads = ['//evil.example/x', 'https://evil.example/x', '../../x', '/v1/../../x', '%2F%2Fevil.example']
  for (const p of payloads) {
    calls.length = 0
    const r = await call({ path: p, weavyToken: WEAVY_JWT })
    assert.equal(r.status, 400, `payload ${p} harus ditolak`)
    assert.equal(r.json.code, 'weavy_path_invalid', `payload ${p} harus weavy_path_invalid`)
    assert.equal(calls.length, 0, `payload ${p} tidak boleh menghasilkan fetch`)
  }
})

test('(4b) backslash dan encoding ganda juga ditolak', async () => {
  setProxy(PROXY_A)
  for (const p of ['\\\\evil.example/x', '/v1/%252F%252Fevil.example']) {
    calls.length = 0
    const r = await call({ path: p, weavyToken: WEAVY_JWT })
    assert.equal(r.status, 400, `payload ${p} harus ditolak`)
    assert.equal(calls.length, 0)
  }
})

test('path kosong → 400 weavy_path_missing', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  const r = await call({ weavyToken: WEAVY_JWT })
  assert.equal(r.status, 400)
  assert.equal(r.json.code, 'weavy_path_missing')
  assert.equal(calls.length, 0)
})

test('path tanpa slash awal → 400 weavy_path_invalid (satu bentuk saja)', async () => {
  setProxy(PROXY_A)
  for (const p of ['v1/credits', 'v1%2Fcredits', 'v1\\credits']) {
    calls.length = 0
    const r = await call({ path: p, weavyToken: WEAVY_JWT })
    assert.equal(r.status, 400, `path ${p} harus ditolak`)
    assert.equal(r.json.code, 'weavy_path_invalid', `path ${p} harus weavy_path_invalid`)
    assert.equal(calls.length, 0, `path ${p} tidak boleh menghasilkan fetch`)
  }
})

test('redact() membuang Bearer, sisa JWT, dan userinfo proxy', () => {
  const teks = 'fetch failed http://u:p@127.0.0.1:9 Bearer eyJhbGciOi.abc.def'
  const hasil = redact(teks)
  assert.ok(!hasil.includes('eyJ'), 'JWT tidak boleh tertinggal di log')
  assert.ok(!hasil.includes('u:p@'), 'userinfo proxy tidak boleh tertinggal di log')
  assert.match(hasil, /127\.0\.0\.1:9/, 'bagian pesan yang berguna tetap ada')
})

test('(5) refresh token → Google tanpa proxy, id_token dipakai ke Weavy', async () => {
  setProxy(PROXY_A)
  process.env.WEAVY_FIREBASE_API_KEY = 'kunci-dari-env'
  calls.length = 0
  responder = (u) =>
    u.startsWith('https://securetoken.googleapis.com/')
      ? Response.json({ id_token: 'eyJbaru.a.b', refresh_token: 'AMf-vB-x' }, { status: 200 })
      : Response.json({ ok: true }, { status: 200 })

  const r = await call({ path: '/v1/credits', weavyToken: 'AMf-vB-refresh-lama' })
  assert.equal(r.status, 200)
  assert.equal(calls.length, 2)
  assert.match(calls[0].url, /^https:\/\/securetoken\.googleapis\.com\/v1\/token\?key=kunci-dari-env$/)
  assert.equal(calls[0].init.dispatcher, undefined, 'refresh Google TIDAK lewat proxy')
  assert.match(calls[0].init.body, /grant_type=refresh_token/)
  assert.equal(calls[1].init.headers.Authorization, 'Bearer eyJbaru.a.b')
  assert.ok(calls[1].init.dispatcher instanceof ProxyAgent)
})

test('(5b) kunci Firebase boleh dari body firebaseApiKey, tidak ikut diteruskan ke Weavy', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  responder = (u) =>
    u.startsWith('https://securetoken.googleapis.com/')
      ? Response.json({ id_token: 'eyJbody.a.b' }, { status: 200 })
      : Response.json({ ok: true }, { status: 200 })

  const r = await call({
    path: '/v1/batches/recipes/execute',
    method: 'POST',
    weavyToken: 'AMf-vB-refresh',
    body: { recipeId: 9, firebaseApiKey: 'kunci-dari-body' },
  })
  assert.equal(r.status, 200)
  assert.match(calls[0].url, /key=kunci-dari-body$/)
  const dikirim = JSON.parse(calls[1].init.body)
  assert.deepEqual(dikirim, { recipeId: 9 }, 'firebaseApiKey tidak boleh ikut ke Weavy')
})

test('(6) refresh gagal → 401 weavy_token_expired', async () => {
  setProxy(PROXY_A)
  process.env.WEAVY_FIREBASE_API_KEY = 'kunci'
  calls.length = 0
  responder = () => Response.json({ error: 'TOKEN_EXPIRED' }, { status: 400 })
  const r = await call({ path: '/v1/credits', weavyToken: 'AMf-vB-basi' })
  assert.equal(r.status, 401)
  assert.equal(r.json.code, 'weavy_token_expired')
})

test('(6b) tanpa kunci Firebase di env/body → 401 tanpa memanggil Google', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  const r = await call({ path: '/v1/credits', weavyToken: 'AMf-vB-refresh' })
  assert.equal(r.status, 401)
  assert.equal(r.json.code, 'weavy_token_expired')
  assert.equal(calls.length, 0)
})

test('(7) token hilang → 401 weavy_token_missing', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  const r = await call({ path: '/v1/credits' })
  assert.equal(r.status, 401)
  assert.equal(r.json.code, 'weavy_token_missing')
  assert.equal(calls.length, 0)
})

test('(7b) token tak dikenali (bukan JWT/refresh) → 401 weavy_token_expired', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  const r = await call({ path: '/v1/credits', weavyToken: 'token-ngawur' })
  assert.equal(r.status, 401)
  assert.equal(r.json.code, 'weavy_token_expired')
  assert.equal(calls.length, 0)
})

test('(8) error upstream → { ok:false, status, error, data } dengan status upstream', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  responder = () => new Response('<html>Attention Required</html>', { status: 403 })
  const r = await call({ path: '/v1/credits', weavyToken: WEAVY_JWT })
  assert.equal(r.status, 403)
  assert.equal(r.json.ok, false)
  assert.equal(r.json.status, 403)
  assert.equal(r.json.data, '<html>Attention Required</html>')
  assert.match(r.json.error, /HTTP 403/)
})

test('(9) POST meneruskan method + body JSON', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  responder = () => Response.json({ batchId: 'b1' }, { status: 201 })
  const r = await call({
    path: '/v1/batches/recipes/execute',
    method: 'POST',
    weavyToken: WEAVY_JWT,
    body: { recipeId: 3 },
  })
  assert.equal(r.status, 201)
  assert.equal(r.json.ok, true)
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json')
  assert.equal(calls[0].init.body, JSON.stringify({ recipeId: 3 }))
})

test('(10) error jaringan → 502 dan kredensial proxy di-redaksi', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  globalThis.fetch = (async () => {
    const e: any = new Error(`connect ECONNREFUSED ${PROXY_A}`)
    e.cause = { code: 'ECONNREFUSED' }
    throw e
  }) as any
  try {
    const r = await call({ path: '/v1/credits', weavyToken: WEAVY_JWT })
    assert.equal(r.status, 502)
    assert.equal(r.json.code, 'weavy_upstream_error')
    assert.ok(!r.raw.includes('rahasia'), 'kredensial proxy tidak boleh bocor di respons')
  } finally {
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), init })
      return responder(String(url), init)
    }) as typeof fetch
  }
})

test('status/rate: relay tidak mengarang endpoint — path apa pun di bawah /api diteruskan', async () => {
  setProxy(PROXY_A)
  calls.length = 0
  responder = () => Response.json({ ok: 1 }, { status: 200 })
  const r = await call({ path: '/v1/batches/abc/status', weavyToken: WEAVY_JWT })
  assert.equal(r.status, 200)
  assert.equal(new URL(calls[0].url).pathname, '/api/v1/batches/abc/status')
})
