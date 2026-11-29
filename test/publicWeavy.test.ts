/**
 * SEGEL: relay Weavy server-side.
 *
 * Yang dijaga tes ini:
 *  - Tanpa WEAVY_PROXY_URL → 503 dan TIDAK ada request keluar (jangan coba
 *    langsung ke api.weavy.ai, IP datacenter diblok Cloudflare).
 *  - Dengan proxy → dispatcher ProxyAgent dikirim ke fetch.
 *  - Token non-JWT (Firebase refresh token) → ditukar ke Google dulu (TANPA
 *    proxy), lalu id_token dipakai ke Weavy.
 *  - Path kosong → 400; host tidak bisa diganti lewat `path`.
 *  - Balasan sukses/error mengikuti kontrak { ok, status, data } / { ok, status, error, data }.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import { ProxyAgent } from 'undici'

const { default: publicWeavyRoutes } = await import('../server/routes/publicWeavy.js')

// fetch global di-stub HANYA untuk panggilan keluar; request tes ke server
// lokal memakai `realFetch` supaya tidak ikut ter-stub.
const realFetch = globalThis.fetch
type Call = { url: string; init: any }
const calls: Call[] = []
let responder: (url: string, init: any) => Response = () => Response.json({}, { status: 200 })
globalThis.fetch = (async (url: any, init: any) => {
  const u = String(url)
  calls.push({ url: u, init })
  return responder(u, init)
}) as typeof fetch

const app = express()
app.use(express.json())
app.use('/api/public/weavy', publicWeavyRoutes)
const server = http.createServer(app)
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
const port = (server.address() as { port: number }).port
const BASE = `http://127.0.0.1:${port}/api/public/weavy`
const url = (q = '') => (q ? `${BASE}?${q}` : BASE)
const JWT = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.sig'

after(() => {
  globalThis.fetch = realFetch
  delete process.env.WEAVY_PROXY_URL
  server.close()
})

test('(a) tanpa WEAVY_PROXY_URL → 503 weavy_proxy_unconfigured, tanpa request keluar', async () => {
  delete process.env.WEAVY_PROXY_URL
  calls.length = 0
  const r = await realFetch(url('path=v1/credits'), { headers: { authorization: `Bearer ${JWT}` } })
  assert.equal(r.status, 503)
  const j = (await r.json()) as any
  assert.equal(j.ok, false)
  assert.equal(j.code, 'weavy_proxy_unconfigured')
  assert.equal(calls.length, 0, 'tidak boleh mencoba langsung ke api.weavy.ai')
})

test('(b) env ada → ProxyAgent dipakai sebagai dispatcher + header asal Weavy', async () => {
  process.env.WEAVY_PROXY_URL = 'http://user:secret@127.0.0.1:8080'
  calls.length = 0
  responder = () => Response.json({ credits: 5 }, { status: 200 })

  const r = await realFetch(url('path=v1/credits'), { headers: { authorization: `Bearer ${JWT}` } })
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { ok: true, status: 200, data: { credits: 5 } })

  assert.equal(calls.length, 1)
  assert.ok(calls[0].init.dispatcher instanceof ProxyAgent, 'dispatcher harus ProxyAgent')
  assert.equal(new URL(calls[0].url).origin, 'https://api.weavy.ai')
  assert.equal(new URL(calls[0].url).pathname, '/api/v1/credits')
  assert.equal(calls[0].init.headers.Origin, 'https://app.weavy.ai')
  assert.equal(calls[0].init.headers.Referer, 'https://app.weavy.ai/')
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${JWT}`)
})

test('(c) token non-JWT → refresh ke Google (tanpa proxy), lalu id_token dipakai', async () => {
  process.env.WEAVY_PROXY_URL = 'http://user:secret@127.0.0.1:8080'
  calls.length = 0
  responder = (u) =>
    u.startsWith('https://securetoken.googleapis.com/')
      ? Response.json({ id_token: 'eyJnew.a.b', refresh_token: 'AMf-x' }, { status: 200 })
      : Response.json({ ok: true }, { status: 200 })

  const r = await realFetch(url('path=v1/credits'), { headers: { 'x-weavy-token': 'AMf-refresh-token' } })
  assert.equal(r.status, 200)
  assert.equal(calls.length, 2)
  assert.ok(calls[0].url.startsWith('https://securetoken.googleapis.com/'), 'panggilan refresh lebih dulu')
  assert.equal(calls[0].init.dispatcher, undefined, 'refresh Google tidak lewat proxy')
  assert.equal(calls[1].url.startsWith('https://api.weavy.ai/api/'), true)
  assert.equal(calls[1].init.headers.Authorization, 'Bearer eyJnew.a.b')
})

test('refresh gagal → 401 weavy_token_expired', async () => {
  process.env.WEAVY_PROXY_URL = 'http://user:secret@127.0.0.1:8080'
  calls.length = 0
  responder = () => Response.json({ error: 'invalid grant' }, { status: 400 })
  const r = await realFetch(url('path=v1/credits'), { headers: { 'x-weavy-token': 'AMf-bad' } })
  assert.equal(r.status, 401)
  assert.equal(((await r.json()) as any).code, 'weavy_token_expired')
})

test('token hilang → 401 weavy_token_missing', async () => {
  process.env.WEAVY_PROXY_URL = 'http://user:secret@127.0.0.1:8080'
  calls.length = 0
  const r = await realFetch(url('path=v1/credits'), {})
  assert.equal(r.status, 401)
  assert.equal(((await r.json()) as any).code, 'weavy_token_missing')
})

test('(d) path kosong → 400', async () => {
  process.env.WEAVY_PROXY_URL = 'http://user:secret@127.0.0.1:8080'
  calls.length = 0
  const r = await realFetch(url(), { headers: { authorization: `Bearer ${JWT}` } })
  assert.equal(r.status, 400)
  assert.equal(calls.length, 0)
})

test('(e) host tidak bisa diganti lewat path', async () => {
  process.env.WEAVY_PROXY_URL = 'http://user:secret@127.0.0.1:8080'
  calls.length = 0
  responder = () => Response.json({}, { status: 200 })
  const r = await realFetch(url('path=' + encodeURIComponent('https://evil.example/x')), {
    headers: { authorization: `Bearer ${JWT}` },
  })
  assert.equal(r.status, 200)
  assert.equal(new URL(calls[0].url).host, 'api.weavy.ai', 'host tetap api.weavy.ai')
})

test('error upstream → { ok:false, status, error, data } dengan status upstream', async () => {
  process.env.WEAVY_PROXY_URL = 'http://user:secret@127.0.0.1:8080'
  calls.length = 0
  responder = () => Response.json({ error: 'forbidden by cf' }, { status: 403 })
  const r = await realFetch(url('path=v1/credits'), { headers: { authorization: `Bearer ${JWT}` } })
  assert.equal(r.status, 403)
  const j = (await r.json()) as any
  assert.equal(j.ok, false)
  assert.equal(j.status, 403)
  assert.equal(j.error, 'forbidden by cf')
  assert.deepEqual(j.data, { error: 'forbidden by cf' })
})

test('POST meneruskan method + body JSON', async () => {
  process.env.WEAVY_PROXY_URL = 'http://user:secret@127.0.0.1:8080'
  calls.length = 0
  responder = () => Response.json({ batchId: 'b1' }, { status: 200 })
  const r = await realFetch(url('path=v1/batches/recipes/execute'), {
    method: 'POST',
    headers: { authorization: `Bearer ${JWT}`, 'content-type': 'application/json' },
    body: JSON.stringify({ recipeId: 1 }),
  })
  assert.equal(r.status, 200)
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json')
  assert.equal(calls[0].init.body, JSON.stringify({ recipeId: 1 }))
})
