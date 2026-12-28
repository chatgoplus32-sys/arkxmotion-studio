// ─── Regresi: gateway upstream Seavi membalas 502 HTML mentah ───────────────
//
// Insiden 29 Des 2026 (Motion Control V3 S19): upload sukses, POST generate
// menunggu ±31 detik, lalu upstream membalas HTTP 502 berupa halaman HTML
// dan UI menampilkan HTML itu sebagai error ke member.
//
// Yang dikunci tes ini:
//  - relay server + legacy Vercel tidak meneruskan HTML mentah; responsnya
//    JSON terstruktur bersih berkode SEAVI_UPSTREAM_GATEWAY + ambiguous
//    untuk POST generate (job bisa sudah terbentuk — tidak boleh retry,
//    tidak diklaim pasti refund seketika);
//  - status gateway 502/503/504 dipertahankan, 200 HTML menjadi 502;
//  - error JSON terstruktur upstream yang sah (MODEL_NOT_FOUND) tetap utuh;
//  - klien defensif terhadap relay lama yang masih membocorkan HTML/error
//    string: pesan submit & cek saldo bersih tanpa markup;
//  - POST generate hanya dipanggil SEKALI (tidak ada retry 502).
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'

import {
  extractSeaviError,
  normalizeSeaviUpstreamResponse,
  sanitizeSeaviErrorText,
  SEAVI_UPSTREAM_GATEWAY_CODE,
} from '../shared/seaviUpstreamError.js'
import { fetchSeaviBalance, submitSeaviGeneration } from '../src/lib/seavi.js'
import legacySeaviHandler from '../api/public/seavi.js'

const HTML_502 =
  '<!DOCTYPE html>\n<!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]-->\n' +
  '<html><head><title>502 Bad Gateway</title></head><body>Bad Gateway</body></html>'

const tanpaMarkup = (s: string) => {
  assert.ok(!s.includes('<'), `pesan masih mengandung markup: ${s}`)
  assert.ok(!/doctype|html/i.test(s), `pesan masih mengandung HTML: ${s}`)
}

// ── Kontrak helper bersama ───────────────────────────────────────────────────

test('helper: 502 HTML (consuming) → JSON gateway bersih + ambiguous, status dipertahankan', () => {
  const out = normalizeSeaviUpstreamResponse(502, HTML_502, { consuming: true })
  assert.equal(out.status, 502)
  assert.equal(out.sanitized, true)
  const body = out.body as any
  assert.equal(body.ok, false)
  assert.equal(body.error.code, SEAVI_UPSTREAM_GATEWAY_CODE)
  assert.equal(body.ambiguous, true)
  assert.match(body.error.message, /gangguan \(HTTP 502\)/)
  assert.match(body.error.message, /belum terkonfirmasi/)
  assert.doesNotMatch(body.error.message, /refund/i, 'tidak boleh menjanjikan refund seketika')
  tanpaMarkup(JSON.stringify(body))
})

test('helper: 503/504 dipertahankan; 200 HTML menjadi 502; GET tanpa ambiguous', () => {
  assert.equal(normalizeSeaviUpstreamResponse(503, HTML_502).status, 503)
  assert.equal(normalizeSeaviUpstreamResponse(504, HTML_502).status, 504)
  const ok200 = normalizeSeaviUpstreamResponse(200, HTML_502, { consuming: true })
  assert.equal(ok200.status, 502)
  assert.equal((ok200.body as any).ambiguous, true)
  const baca = normalizeSeaviUpstreamResponse(503, HTML_502)
  assert.equal((baca.body as any).ambiguous, undefined)
})

test('helper: JSON terstruktur sah diteruskan apa adanya; JSON string HTML disanitasi', () => {
  const sah = { error: { code: 'MODEL_NOT_FOUND', message: 'model gone' } }
  const out = normalizeSeaviUpstreamResponse(404, JSON.stringify(sah), { consuming: true })
  assert.equal(out.status, 404)
  assert.equal(out.sanitized, false)
  assert.deepEqual(out.body, sah)

  const stringHtml = normalizeSeaviUpstreamResponse(502, JSON.stringify(HTML_502), { consuming: true })
  assert.equal((stringHtml.body as any).error.code, SEAVI_UPSTREAM_GATEWAY_CODE)
  tanpaMarkup(JSON.stringify(stringHtml.body))
})

test('helper: error teks biasa non-HTML dipertahankan bersih dalam bentuk terstruktur', () => {
  const out = normalizeSeaviUpstreamResponse(429, 'rate limited, coba lagi', { consuming: true })
  assert.equal(out.status, 429)
  assert.equal((out.body as any).error.message, 'rate limited, coba lagi')
  assert.equal(sanitizeSeaviErrorText('<b>halo</b> <script>x</script>'), 'halo x')
  assert.equal(sanitizeSeaviErrorText(HTML_502), '')
  const ekstrak = extractSeaviError(null, HTML_502, 502)
  assert.equal(ekstrak.code, SEAVI_UPSTREAM_GATEWAY_CODE)
  tanpaMarkup(ekstrak.message)
})

// ── Klien: defensif terhadap HTML mentah dari relay lama ────────────────────

function withRawFetch<T>(
  impl: (url: string, init?: RequestInit) => Response | Promise<Response>,
  fn: (calls: () => number) => Promise<T>,
): Promise<T> {
  const real = globalThis.fetch
  let n = 0
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    n++
    const url = typeof input === 'string' ? input : String(input?.url ?? input)
    return impl(url, init)
  }) as typeof fetch
  return fn(() => n).finally(() => {
    globalThis.fetch = real
  })
}

const payloadMc = {
  model: 'motion_control_v3_server19_15dtk',
  input: { image_url: 'https://x/i.png', video_url: 'https://x/v.mp4' },
  params: {},
}

test('klien submit: 502 HTML mentah → pesan bersih, POST tepat sekali (tanpa retry)', async () => {
  await withRawFetch(
    () => new Response(HTML_502, { status: 502, headers: { 'Content-Type': 'text/html' } }),
    async (calls) => {
      await assert.rejects(submitSeaviGeneration('kunci-member', payloadMc), (err: any) => {
        tanpaMarkup(String(err.message))
        assert.match(err.message, /gangguan \(HTTP 502\)/)
        assert.match(err.message, /belum terkonfirmasi/)
        return true
      })
      assert.equal(calls(), 1, 'POST generate tidak boleh di-retry saat 502 ambigu')
    },
  )
})

test('klien submit: JSON gateway terstruktur + error string HTML sama-sama bersih', async () => {
  await withRawFetch(
    () =>
      new Response(
        JSON.stringify({
          ok: false,
          error: { code: SEAVI_UPSTREAM_GATEWAY_CODE, message: 'Server ARKX SV labs sedang gangguan (HTTP 502) — job belum terkonfirmasi. Tunggu beberapa menit sebelum mencoba lagi.' },
          ambiguous: true,
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      ),
    async (calls) => {
      await assert.rejects(submitSeaviGeneration('kunci-member', payloadMc), /gangguan \(HTTP 502\)/)
      assert.equal(calls(), 1)
    },
  )
  // Relay lama: body JSON string berisi HTML (hasil res.json(text) lama).
  await withRawFetch(
    () => new Response(JSON.stringify(HTML_502), { status: 502, headers: { 'Content-Type': 'application/json' } }),
    async () => {
      await assert.rejects(submitSeaviGeneration('kunci-member', payloadMc), (err: any) => {
        tanpaMarkup(String(err.message))
        assert.match(err.message, /gangguan \(HTTP 502\)/)
        return true
      })
    },
  )
})

test('klien submit: MODEL_NOT_FOUND dan error JSON valid tetap seperti sebelumnya', async () => {
  await withRawFetch(
    () =>
      new Response(JSON.stringify({ error: { code: 'MODEL_NOT_FOUND', message: 'gone' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    async () => {
      await assert.rejects(submitSeaviGeneration('kunci-member', payloadMc), /sudah tidak tersedia/)
    },
  )
  await withRawFetch(
    () =>
      new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'The API key is missing or invalid.' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    async () => {
      await assert.rejects(submitSeaviGeneration('kunci-member', payloadMc), /UNAUTHORIZED/)
    },
  )
})

test('klien cek saldo: 502 HTML dan error string HTML → pesan bersih', async () => {
  await withRawFetch(
    () => new Response(HTML_502, { status: 502, headers: { 'Content-Type': 'text/html' } }),
    async () => {
      const hasil = await fetchSeaviBalance('kunci-member')
      assert.equal(hasil.ok, false)
      tanpaMarkup(String(hasil.error))
      assert.match(String(hasil.error), /gangguan \(HTTP 502\)/)
    },
  )
  await withRawFetch(
    () =>
      new Response(JSON.stringify({ ok: false, error: HTML_502 }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
    async () => {
      const hasil = await fetchSeaviBalance('kunci-member')
      assert.equal(hasil.ok, false)
      tanpaMarkup(String(hasil.error))
    },
  )
})

// ── Relay server sungguhan + upstream tiruan ────────────────────────────────

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-seavi-502-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'uji-seavi-gateway-502'

type ModeUpstream = 'html502' | 'html200' | 'html503' | 'modelNotFound' | 'ok'
let modeUpstream: ModeUpstream = 'html502'
const panggilanUpstream: Array<{ method: string; url: string }> = []

const upstream = http.createServer((req, res) => {
  req.on('data', () => {})
  req.on('end', () => {
    panggilanUpstream.push({ method: req.method || '', url: req.url || '' })
    if (modeUpstream === 'html502' || modeUpstream === 'html200' || modeUpstream === 'html503') {
      res.setHeader('Content-Type', 'text/html')
      res.statusCode = modeUpstream === 'html502' ? 502 : modeUpstream === 'html503' ? 503 : 200
      res.end(HTML_502)
      return
    }
    res.setHeader('Content-Type', 'application/json')
    if (modeUpstream === 'modelNotFound') {
      res.statusCode = 404
      res.end(JSON.stringify({ error: { code: 'MODEL_NOT_FOUND', message: 'model gone' } }))
      return
    }
    res.statusCode = 202
    res.end(JSON.stringify({ id: 'sv-ok-1', status: 'queued' }))
  })
})

let server: any
let base = ''

before(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  const port = (upstream.address() as AddressInfo).port
  process.env.SEAVI_BASE = `http://127.0.0.1:${port}/v1`
  const seaviRelay = (await import('../server/routes/publicSeavi.js')).default
  const app = express()
  app.use(express.json())
  app.use('/api/public/seavi', seaviRelay)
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

async function submitViaRelay() {
  const res = await fetch(`${base}/api/public/seavi?path=generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer kunci-member-uji' },
    body: JSON.stringify(payloadMc),
  })
  return { status: res.status, text: await res.text() }
}

test('relay: upstream 502 HTML → JSON gateway bersih + ambiguous, upstream dipanggil sekali', async () => {
  modeUpstream = 'html502'
  const sebelum = panggilanUpstream.length
  const hasil = await submitViaRelay()
  assert.equal(hasil.status, 502)
  tanpaMarkup(hasil.text)
  const body = JSON.parse(hasil.text)
  assert.equal(body.ok, false)
  assert.equal(body.error.code, SEAVI_UPSTREAM_GATEWAY_CODE)
  assert.equal(body.ambiguous, true)
  assert.match(body.error.message, /gangguan \(HTTP 502\)/)
  assert.equal(panggilanUpstream.length - sebelum, 1, 'POST generate tidak boleh di-retry')
})

test('relay: upstream 200 HTML → 502 gateway; error JSON sah tetap diteruskan', async () => {
  modeUpstream = 'html200'
  const html200 = await submitViaRelay()
  assert.equal(html200.status, 502)
  assert.equal(JSON.parse(html200.text).error.code, SEAVI_UPSTREAM_GATEWAY_CODE)
  tanpaMarkup(html200.text)

  modeUpstream = 'modelNotFound'
  const sah = await submitViaRelay()
  assert.equal(sah.status, 404)
  assert.deepEqual(JSON.parse(sah.text), { error: { code: 'MODEL_NOT_FOUND', message: 'model gone' } })

  modeUpstream = 'ok'
  const ok = await submitViaRelay()
  assert.equal(ok.status, 202)
  assert.equal(JSON.parse(ok.text).id, 'sv-ok-1')
})

test('relay: GET balance 503 HTML → 503 bersih tanpa ambiguous', async () => {
  modeUpstream = 'html503'
  const res = await fetch(`${base}/api/public/seavi?path=balance`, {
    headers: { Authorization: 'Bearer kunci-member-uji' },
  })
  const text = await res.text()
  assert.equal(res.status, 503)
  tanpaMarkup(text)
  const body = JSON.parse(text)
  assert.equal(body.error.code, SEAVI_UPSTREAM_GATEWAY_CODE)
  assert.equal(body.ambiguous, undefined)
})

// ── Legacy Vercel api/public/seavi.ts ───────────────────────────────────────

function mockRes() {
  const res: any = { statusCode: 0, body: undefined }
  res.setHeader = () => res
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (body: unknown) => { res.body = body; return res }
  res.end = () => res
  return res
}

test('legacy: upstream 502 HTML → JSON gateway bersih + ambiguous, fetch sekali', async () => {
  await withRawFetch(
    () => new Response(HTML_502, { status: 502, headers: { 'Content-Type': 'text/html' } }),
    async (calls) => {
      const res = mockRes()
      await legacySeaviHandler(
        {
          method: 'POST',
          headers: { authorization: 'Bearer kunci-member-uji' },
          query: { path: 'generate' },
          body: payloadMc,
        } as any,
        res,
      )
      assert.equal(res.statusCode, 502)
      assert.equal(res.body.ok, false)
      assert.equal(res.body.error.code, SEAVI_UPSTREAM_GATEWAY_CODE)
      assert.equal(res.body.ambiguous, true)
      tanpaMarkup(JSON.stringify(res.body))
      assert.equal(calls(), 1, 'POST generate tidak boleh di-retry')
    },
  )
})
