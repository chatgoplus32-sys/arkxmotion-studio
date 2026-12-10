// ─── Relay ARKX SML: kunci member diteruskan, host tetap, tanpa simpan ─────
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import express from 'express'
import type { AddressInfo } from 'node:net'

process.env.SML_BASE = 'https://sml.test/sml-api/v1'
const { default: smlRoutes } = await import('../server/routes/publicSml.js')

const app = express()
app.use(express.json())
app.use('/api/public/sml', smlRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
await new Promise<void>((r) => { server = app.listen(0, r) })
base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const realFetch = globalThis.fetch
const upstream: { url: string; key: string; body: string }[] = []
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input)
  if (url.startsWith(base)) return realFetch(input, init)
  upstream.push({ url, key: String(init?.headers?.['X-SML-Key'] || ''), body: String(init?.body || '') })
  if (url.includes('/status/')) {
    return Response.json({ ok: true, job_id: 'job_1', status: 'done', output_url: 'https://cdn.example/hasil.mp4' })
  }
  return Response.json({ ok: true, job_id: 'job_1', type: 'wan-3.0' })
}) as typeof fetch
test.after(() => { globalThis.fetch = realFetch; server.close() })

async function api(method: string, path: string, opts: { key?: string; body?: unknown } = {}) {
  const res = await fetch(`${base}/api/public/sml${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(opts.key ? { Authorization: `Bearer ${opts.key}` } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

test('render tanpa kunci ditolak 401 (tidak memakai kunci server)', async () => {
  upstream.length = 0
  const r = await api('POST', '/render', { body: { type: 'wan-3.0', prompt: 'tes' } })
  assert.equal(r.status, 401)
  assert.equal(upstream.length, 0)
})

test('render meneruskan kunci member ke X-SML-Key dan body apa adanya', async () => {
  upstream.length = 0
  const body = { type: 'wan-3.0', prompt: 'gerakan alami', duration: 5, resolution: '720p', aspect_ratio: '9:16', images: ['https://x/foto.jpg'] }
  const r = await api('POST', '/render', { key: 'Sml-uji-123', body })
  assert.equal(r.status, 200)
  assert.equal(r.data.job_id, 'job_1')
  assert.equal(upstream.length, 1)
  assert.equal(upstream[0].key, 'Sml-uji-123')
  assert.ok(upstream[0].url.startsWith('https://sml.test/sml-api/v1/render'))
  assert.deepEqual(JSON.parse(upstream[0].body), body)
})

test('status memakai path tetap dan kunci member; id divalidasi', async () => {
  upstream.length = 0
  const r = await api('GET', '/status/job_1', { key: 'Sml-uji-123' })
  assert.equal(r.status, 200)
  assert.equal(r.data.output_url, 'https://cdn.example/hasil.mp4')
  assert.equal(upstream[0].url, 'https://sml.test/sml-api/v1/status/job_1')
  const bad = await api('GET', '/status/..%2F..%2Fevil', { key: 'Sml-uji-123' })
  assert.equal(bad.status, 400)
})

test('segel: 4 model SML terdaftar di halaman dan provider member', () => {
  const halaman = fs.readFileSync('src/pages/SmlStudio.tsx', 'utf8')
  for (const m of ['wan-3.0', 'seedance-2.5-vip', 'happy-wan', 'happy-wan-prime']) assert.ok(halaman.includes(m), `model ${m} hilang`)
  // Batas media per model persis dokumentasi SML.
  for (const frag of [
    "images: { min: 1, max: 10 }", "videos: { min: 0, max: 5, totalSeconds: 15 }",
    "images: { min: 0, max: 30 }", "videos: { min: 0, max: 10, totalSeconds: 30 }",
    "images: { min: 0, max: 50 }", "perFileSeconds: 45",
    "promptMax: 17000", "promptMax: 14000", "promptMax: 23000",
  ]) assert.ok(halaman.includes(frag), `batas model hilang: ${frag}`)
  assert.match(halaman, /wajib minimal \$\{lim\.min\}/, 'validasi minimal media harus ada')
  assert.match(halaman, /maksimal \$\{lim\.max\}/, 'validasi maksimal media harus ada')
  const store = fs.readFileSync('src/stores/providerManager.ts', 'utf8')
  assert.match(store, /name: 'ARKX SML'/)
  assert.ok(!fs.readFileSync('server/routes/publicSml.ts', 'utf8').includes('console.log'), 'relay tidak boleh mencatat apa pun (kunci)')
})
