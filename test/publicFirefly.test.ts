// ─── Test proxy Firefly (P0 audit animasi 7 Des 2026) ──────────────────────
// POST /api/public/firefly dulu meneruskan URL apa pun dari pemanggil ke
// fetch() tanpa auth — SSRF penuh ke layanan internal (127.0.0.1). Sekarang:
// POST wajib login member + URL dikunci ke host Adobe + method hanya GET/POST
// + header kustom dari body tidak lagi digabung. Mode GET tidak butuh auth
// member (header Authorization-nya membawa token Adobe pemanggil sendiri),
// tapi host sudah dikunci dan `path` divalidasi.
//
// Upstream di-stub lewat globalThis.fetch; JWT app ditandatangani dengan
// JWT_SECRET khusus test.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import dns from 'node:dns/promises'
import publicFireflyRoutes from '../server/routes/publicFirefly.js'

process.env.JWT_SECRET = 'test-firefly-secret'

const MEMBER_JWT = jwt.sign(
  { id: 1, email: 'member@test.local', role: 'member' },
  process.env.JWT_SECRET,
)

const originalFetch = globalThis.fetch
const originalLookup = dns.lookup

let upstreamCalls: Array<{ url: string; init: any }> = []

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

const app = express()
app.use(express.json())
app.use('/api/public/firefly', publicFireflyRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  // Host polling bks-epo* pada test ini host fiktif (ENOTFOUND di DNS sungguhan)
  // — stub ke alamat publik, pola yang sama dengan test/ssrfGuard.test.ts.
  // Guard produksi tetap fail-closed untuk host yang benar-benar tidak resolve.
  ;(dns as any).lookup = async (host: string, opts?: any) => {
    if (host.endsWith('.adobe.io')) return [{ address: '93.184.216.34', family: 4 }]
    return (originalLookup as any)(host, opts)
  }
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

beforeEach(() => {
  upstreamCalls = []
  globalThis.fetch = (async (input: any, init?: any) => {
    // Panggilan ke server lokal harus lewat fetch asli — kalau tidak, stub
    // ini ikut mencegat request test sendiri dan semua test "lolos" palsu.
    if (String(input).startsWith(base)) return originalFetch(input, init)
    upstreamCalls.push({ url: String(input), init: init || {} })
    if (String(input).includes('/redirect-evil')) {
      return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest/meta-data/' } })
    }
    return jsonResponse({ ok: true, data: { status: 'COMPLETED' } }, 200, {
      'x-task-status': 'COMPLETED',
    })
  }) as typeof fetch
})

after(async () => {
  globalThis.fetch = originalFetch
  ;(dns as any).lookup = originalLookup
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

async function postFirefly(body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/public/firefly`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

const AUTH = { Authorization: `Bearer ${MEMBER_JWT}` }

test('POST tanpa login → 401, upstream tidak dipanggil', async () => {
  const res = await postFirefly({ url: 'https://firefly-3p.ff.adobe.io/v2/x', method: 'POST' })
  assert.equal(res.status, 401)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + URL loopback → 403, upstream tidak dipanggil', async () => {
  const res = await postFirefly(
    { url: 'http://127.0.0.1:6000/api/backup/status/local', method: 'GET' },
    AUTH,
  )
  assert.equal(res.status, 403)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + URL host asing → 403', async () => {
  const res = await postFirefly({ url: 'https://evil.example.com/x', method: 'POST' }, AUTH)
  assert.equal(res.status, 403)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + URL Adobe http (bukan https) → 403', async () => {
  const res = await postFirefly({ url: 'http://firefly-3p.ff.adobe.io/v2/x', method: 'POST' }, AUTH)
  assert.equal(res.status, 403)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + method PUT → 400', async () => {
  const res = await postFirefly(
    { url: 'https://firefly-3p.ff.adobe.io/v2/x', method: 'PUT' },
    AUTH,
  )
  assert.equal(res.status, 400)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + URL submit Adobe → 200, header upstream dari x-firefly-token (bukan JWT app)', async () => {
  const res = await postFirefly(
    {
      url: 'https://firefly-3p.ff.adobe.io/v2/3p-videos/generate-async',
      method: 'POST',
      body: { modelId: 'firefly-video' },
      headers: { authorization: 'Bearer evil', 'x-api-key': 'evil' },
    },
    { ...AUTH, 'X-Firefly-Token': 'adobe-token-123', 'X-Firefly-Api-Key': 'clio-playground-web' },
  )
  assert.equal(res.status, 200)
  assert.equal(upstreamCalls.length, 1)
  assert.equal(upstreamCalls[0].url, 'https://firefly-3p.ff.adobe.io/v2/3p-videos/generate-async')
  // Header kustom dari body TIDAK boleh menimpa Authorization server.
  assert.equal(upstreamCalls[0].init.headers.authorization, 'Bearer adobe-token-123')
  // Koneksi di-pin ke IP hasil validasi (dispatcher), bukan resolve ulang.
  assert.ok(upstreamCalls[0].init.dispatcher, 'upstream fetch memakai dispatcher pin-IP')
  assert.equal(upstreamCalls[0].init.redirect, 'manual')
  assert.equal(upstreamCalls[0].init.headers['x-api-key'], 'clio-playground-web')
})

test('POST login + URL poll bks-epo Adobe → 200', async () => {
  const res = await postFirefly(
    { url: 'https://bks-epo1234.adobe.io/v2/jobs/result/abc?host=firefly-epo1234', method: 'GET', pollMode: true },
    { ...AUTH, 'X-Firefly-Token': 'adobe-token-123' },
  )
  assert.equal(res.status, 200)
  assert.equal(upstreamCalls.length, 1)
  assert.equal(upstreamCalls[0].init.method, 'GET')
})

test('GET balance tanpa login member → tetap jalan (auth Adobe pemanggil), host dikunci', async () => {
  const res = await fetch(`${base}/api/public/firefly?path=credits/balance`, {
    headers: {
      Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyX2lkIjoidTgifQ.sig',
      'X-Api-Key': 'SunbreakWebUI1',
      'X-Account-Id': 'u8',
    },
  })
  assert.equal(res.status, 200)
  assert.equal(upstreamCalls.length, 1)
  assert.equal(upstreamCalls[0].url, 'https://firefly.adobe.io/v1/credits/balance')
})

test('GET path traversal / URL absolut → 400', async () => {
  for (const bad of ['../v2/x', '/v2/x', 'https://evil.example.com/x', 'credits/../balance', 'a b']) {
    const res = await fetch(`${base}/api/public/firefly?path=${encodeURIComponent(bad)}`)
    assert.equal(res.status, 400, `path=${bad}`)
  }
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + upstream redirect ke metadata cloud → 502, hop jahat tidak di-fetch', async () => {
  const res = await postFirefly(
    { url: 'https://firefly-3p.ff.adobe.io/redirect-evil', method: 'GET', pollMode: true },
    { ...AUTH, 'X-Firefly-Token': 'adobe-token-123' },
  )
  assert.equal(res.status, 502)
  assert.equal(upstreamCalls.length, 1)
  assert.equal(upstreamCalls.some((c) => c.url.includes('169.254')), false)
})
