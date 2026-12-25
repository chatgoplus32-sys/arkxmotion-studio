// ─── Whitelist relay Posbot/Seavi/Kie ────────────────────────────────────────
//
// Relay provider bukan proxy umum: hanya host/path provider yang dipakai
// klien repo ini yang boleh diteruskan. Path/action lain — traversal, URL
// absolut, endpoint consuming tak terklasifikasi, method asing — harus
// ditolak SEBELUM klaim tiket (charge) dan sebelum upstream disentuh,
// supaya kunci server tidak bisa dipakai gratis ke endpoint lain.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-relay-whitelist-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-secret-relay-whitelist'

// Upstream tiruan untuk Posbot+Seavi (override env operator, seperti tes lain).
const diterima: Array<{ method: string; url: string }> = []
const upstream = http.createServer((req, res) => {
  req.on('data', () => {})
  req.on('end', () => {
    diterima.push({ method: req.method || '', url: req.url || '' })
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ok: true, success: true, id: 'job-1', job_code: 'job-1' }))
  })
})

let server: any
let base = ''
let relay: typeof import('../server/lib/providerRelay.js')

before(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  const port = (upstream.address() as AddressInfo).port
  process.env.SEAVI_BASE = `http://127.0.0.1:${port}/v1`
  process.env.POSBOT_BASE = `http://127.0.0.1:${port}/api/v1`

  relay = await import('../server/lib/providerRelay.js')
  const seaviRelay = (await import('../server/routes/publicSeavi.js')).default
  const posbotRelay = (await import('../server/routes/publicPosbot.js')).default
  const kieRelay = (await import('../server/routes/publicEmixKie.js')).default

  const app = express()
  app.use(express.json())
  app.use('/api/public/seavi', seaviRelay)
  app.use('/api/public/posbot', posbotRelay)
  app.use('/api/public/emixkie', kieRelay)
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(() => {
  server.close()
  upstream.close()
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

// ── Unit: pemetaan host/path ─────────────────────────────────────────────────

test('path sah Posbot/Seavi dipetakan ke host provider yang terkunci', () => {
  assert.equal(relay.relayUpstreamUrl('seavi', 'GET', 'balance'), 'https://api.seavilabs.site/v1/balance')
  assert.equal(relay.relayUpstreamUrl('seavi', 'POST', 'generate'), 'https://api.seavilabs.site/v1/generate')
  assert.equal(
    relay.relayUpstreamUrl('seavi', 'GET', 'generate/sv-1/status'),
    'https://api.seavilabs.site/v1/generate/sv-1/status',
  )
  assert.equal(relay.relayUpstreamUrl('seavi', 'GET', 'status/sv-1'), 'https://api.seavilabs.site/v1/status/sv-1')
  assert.equal(relay.relayUpstreamUrl('posbot', 'GET', 'balance'), 'https://api.posbot.web.id/api/v1/balance')
  assert.equal(relay.relayUpstreamUrl('posbot', 'GET', 'models/status'), 'https://api.posbot.web.id/api/v1/models/status')
  assert.equal(relay.relayUpstreamUrl('posbot', 'POST', 'generate'), 'https://api.posbot.web.id/api/v1/generate')
  assert.equal(relay.relayUpstreamUrl('posbot', 'GET', 'status/job_1'), 'https://api.posbot.web.id/api/v1/status/job_1')
  // Garis miring penutup lama tetap ditoleransi, dinormalisasi hilang.
  assert.equal(relay.relayUpstreamUrl('seavi', 'POST', 'generate/'), 'https://api.seavilabs.site/v1/generate')
})

test('path/method lain ditolak: traversal, URL absolut, sisipan query, endpoint asing', () => {
  const jahat: Array<[string, string]> = [
    ['POST', '../generate'],
    ['POST', 'generate/../balance'],
    ['GET', 'generate/../../admin'],
    ['GET', 'https://evil.example/generate'],
    ['GET', '//evil.example/balance'],
    ['GET', '/balance'],
    ['GET', 'balance?admin=1'],
    ['POST', 'generate#frag'],
    ['GET', 'generate/%2e%2e/status'],
    ['GET', 'generate/a%2fb/status'],
    ['GET', 'generate/a b/status'],
    ['GET', 'generate//status'],
    ['GET', 'admin/users'],
    ['POST', 'topup'],
    ['POST', 'balance'],
    ['GET', 'generate'],
    ['DELETE', 'generate'],
    ['PUT', 'balance'],
    ['GET', 'BALANCE'],
    ['GET', ''],
  ]
  for (const provider of ['seavi', 'posbot'] as const) {
    for (const [method, subpath] of jahat) {
      assert.equal(relay.relayUpstreamUrl(provider, method, subpath), null, `${provider} ${method} ${subpath}`)
    }
    assert.equal(relay.relayUpstreamUrl(provider, 'GET', ['balance']), null, `${provider} path array`)
    assert.equal(relay.relayUpstreamUrl(provider, 'GET', undefined), null, `${provider} path kosong`)
  }
  // Path khas provider lain tidak ikut lolos.
  assert.equal(relay.relayUpstreamUrl('seavi', 'GET', 'models/status'), null)
  assert.equal(relay.relayUpstreamUrl('posbot', 'GET', 'generate/job-1/status'), null)
})

test('override base operator tetap terkunci origin+prefix; base jahat ditolak', () => {
  assert.equal(
    relay.relayUpstreamUrl('seavi', 'GET', 'balance', 'http://127.0.0.1:9999/v1'),
    'http://127.0.0.1:9999/v1/balance',
  )
  assert.equal(relay.relayUpstreamUrl('seavi', 'GET', 'balance', 'https://user:pass@api.seavilabs.site/v1'), null)
  assert.equal(relay.relayUpstreamUrl('seavi', 'GET', 'balance', 'https://api.seavilabs.site/v1?x=1'), null)
  assert.equal(relay.relayUpstreamUrl('seavi', 'GET', 'balance', 'ftp://api.seavilabs.site/v1'), null)
  assert.equal(relay.relayUpstreamUrl('seavi', 'GET', 'balance', 'bukan-url'), null)
})

test('Kie: hanya action whitelist yang punya target host/path tetap', () => {
  assert.deepEqual(relay.kieRelayTarget('submit'), {
    action: 'submit', method: 'POST', url: 'https://api.kie.ai/api/v1/jobs/createTask',
  })
  assert.deepEqual(relay.kieRelayTarget('credit'), {
    action: 'credit', method: 'GET', url: 'https://api.kie.ai/api/v1/chat/credit',
  })
  assert.deepEqual(relay.kieRelayTarget('upload'), {
    action: 'upload', method: 'POST', url: 'https://kieai.redpandaai.co/api/file-stream-upload',
  })
  assert.equal(
    relay.kieRelayTarget('status', 'task-1')?.url,
    'https://api.kie.ai/api/v1/jobs/recordInfo?taskId=task-1',
  )
  // taskId tidak bisa menyisipkan path/query/host baru.
  assert.equal(
    relay.kieRelayTarget('status', '../../evil?x=1#y')?.url,
    'https://api.kie.ai/api/v1/jobs/recordInfo?taskId=..%2F..%2Fevil%3Fx%3D1%23y',
  )
  for (const action of ['delete', 'admin', 'https://evil.example', '', undefined, null, 42]) {
    assert.equal(relay.kieRelayTarget(action), null, String(action))
    assert.equal(relay.isKieRelayAction(action), false, String(action))
  }
  assert.equal(relay.kieRelayTarget('status'), null)
  assert.equal(relay.kieRelayTarget('status', ''), null)
})

// ── Integrasi rute: penolakan sebelum charge/upstream ───────────────────────

async function panggilRelay(provider: 'seavi' | 'posbot', method: string, subpath: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}/api/public/${provider}?path=${encodeURIComponent(subpath)}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: method === 'POST' ? JSON.stringify({ model: 'uji' }) : undefined,
  })
  return { status: res.status, json: (await res.json().catch(() => null)) as any }
}

test('rute Seavi/Posbot: path jahat ditolak 400 sebelum tiket & upstream, path sah diteruskan', async () => {
  for (const provider of ['seavi', 'posbot'] as const) {
    const sebelum = diterima.length
    // Dengan header tiket sekalipun: whitelist menang atas klaim charge —
    // penolakan 400 (bukan 402 tiket), upstream tidak disentuh.
    for (const [method, subpath] of [
      ['POST', 'topup'],
      ['POST', '../generate'],
      ['GET', 'https://evil.example/balance'],
      ['DELETE', 'generate'],
    ] as const) {
      const hasil = await panggilRelay(provider, method, subpath, {
        'X-App-Token': 'token-apa-pun',
        'X-Provider-Charge': '123',
      })
      assert.equal(hasil.status, 400, `${provider} ${method} ${subpath}: ${JSON.stringify(hasil.json)}`)
      assert.match(String(hasil.json?.error), /tidak diizinkan/)
    }
    assert.equal(diterima.length, sebelum, `${provider}: upstream disentuh path jahat`)

    // Kunci member pun tidak bisa memakai relay sebagai proxy umum.
    const proxyUmum = await panggilRelay(provider, 'GET', 'admin/users', { Authorization: 'Bearer kunci-member' })
    assert.equal(proxyUmum.status, 400, provider)
    assert.equal(diterima.length, sebelum, provider)

    // Path sah kunci member tetap diteruskan persis ke prefix provider.
    const sah = await panggilRelay(provider, 'GET', 'balance', { Authorization: 'Bearer kunci-member' })
    assert.equal(sah.status, 200, `${provider}: ${JSON.stringify(sah.json)}`)
    assert.equal(diterima.length, sebelum + 1, provider)
    assert.match(diterima[diterima.length - 1].url, /\/balance$/, provider)
  }
})

test('rute Kie: action asing ditolak 400 sebelum auth/tiket/upstream', async () => {
  let upstreamCalls = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input)
    if (url.startsWith(base)) return originalFetch(input, init)
    upstreamCalls += 1
    return new Response(JSON.stringify({ code: 200, data: {} }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
  try {
    // Sentinel kunci server + tiket, tanpa login: bila whitelist berjalan
    // setelah klaim, jawabannya 401/402; whitelist dulu → 400 action.
    const res = await fetch(`${base}/api/public/emixkie`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Provider-Charge': '123',
      },
      body: JSON.stringify({ action: 'delete', provider: 'kie', apiKey: '__arkxmotion_server_key__' }),
    })
    const json = (await res.json().catch(() => null)) as any
    assert.equal(res.status, 400, JSON.stringify(json))
    assert.match(String(json?.error), /Action tidak dikenal/)
    assert.equal(upstreamCalls, 0, 'action asing sampai ke upstream')
  } finally {
    globalThis.fetch = originalFetch
  }
})
