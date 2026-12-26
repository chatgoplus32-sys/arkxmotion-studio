// ─── Test watermark-clean (P0 audit animasi 7 Des 2026) ────────────────────
// POST /clean dulu tanpa auth, videoUrl apa pun langsung ke requests.get,
// taskId mentah masuk ke nama file, tanpa batas konkurensi. Sekarang: wajib
// login member + videoUrl dikunci ke CDN RunningHub + taskId hanya
// [A-Za-z0-9_-]+ + clean bersamaan dibatasi (429). GET /download menutup
// traversal lewat validasi taskId + containment path.
//
// Pipeline Python asli tidak dijalankan di sini: PYTHON_EXECUTABLE diarahkan
// ke skrip palsu yang membuat file output dari --input file lokal. Unduhan
// CDN dilakukan Node dengan koneksi ter-pin (anti TOCTOU DNS-rebinding:
// Python tidak lagi menerima --url); upstream di-stub lewat globalThis.fetch
// dan DNS host CDN di-stub ke IP publik, skrip palsu menegaskan ia menerima
// --input (bukan --url) dan isi file raw hasil unduhan.
//
// Router di-import DINAMIS sesudah chdir ke temp dir, karena WATERMARK_OUTPUT_DIR
// dihitung dari process.cwd() saat modul dievaluasi.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import dns from 'node:dns/promises'

process.env.JWT_SECRET = 'test-wm-secret'

const MEMBER_JWT = jwt.sign(
  { id: 1, email: 'member@test.local', role: 'member' },
  process.env.JWT_SECRET,
)

const ORIGINAL_CWD = process.cwd()
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-wm-test-'))
const FAKE_PYTHON = path.join(TMP_ROOT, 'fake-clean.sh')

const app = express()
app.use(express.json())

let server: ReturnType<typeof app.listen>
let base = ''
const originalFetch = globalThis.fetch
const originalLookup = dns.lookup
let upstreamCalls: Array<{ url: string; init: any }> = []

before(async () => {
  // Skrip palsu: parse --id/--output, tidur sebentar (untuk uji konkurensi),
  // lalu buat file clean_<id>.mp4 di folder output.
  fs.writeFileSync(
    FAKE_PYTHON,
    [
      '#!/bin/sh',
      'input=""',
      'out=""',
      'prev=""',
      'for a in "$@"; do',
      '  if [ "$a" = "--url" ]; then echo "URL mentah ke Python dilarang" >&2; exit 9; fi',
      '  if [ "$prev" = "--input" ]; then input="$a"; prev=""; continue; fi',
      '  if [ "$prev" = "--output" ]; then out="$a"; prev=""; continue; fi',
      '  case "$a" in --input|--output) prev="$a";; esac',
      'done',
      'test -f "$input" || { echo "input lokal tidak ada: $input" >&2; exit 8; }',
      'grep -q "ftyp" "$input" || { echo "isi raw bukan unduhan CDN" >&2; exit 7; }',
      'sleep "${FAKE_CLEAN_SLEEP:-0}"',
      'mkdir -p "$(dirname "$out")"',
      "printf 'fake-mp4-content' > \"$out\"",
      '',
    ].join('\n'),
  )
  fs.chmodSync(FAKE_PYTHON, 0o755)
  fs.mkdirSync(path.join(TMP_ROOT, 'python', 'watermark_cleaner'), { recursive: true })
  process.env.PYTHON_EXECUTABLE = FAKE_PYTHON
  ;(dns as any).lookup = async (host: string, opts?: any) => {
    if (host.endsWith('.xiaoyaoyou.com')) return [{ address: '93.184.216.34', family: 4 }]
    return (originalLookup as any)(host, opts)
  }
  globalThis.fetch = (async (input: any, init?: any) => {
    if (String(input).startsWith(base)) return originalFetch(input, init)
    upstreamCalls.push({ url: String(input), init: init || {} })
    if (String(input).includes('/redirect-evil')) {
      return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest/meta-data/' } })
    }
    // Video MP4 palsu > 50KB dengan box ftyp (lolos cek header unduhan).
    const body = Buffer.concat([Buffer.from('....ftypisom'), Buffer.alloc(60 * 1024, 1)])
    return new Response(body, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(body.length) } })
  }) as typeof fetch
  process.chdir(TMP_ROOT)
  const mod = await import('../server/routes/publicRunninghubWatermark.js')
  app.use('/api/public/runninghub/watermark-clean', mod.default)
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  globalThis.fetch = originalFetch
  ;(dns as any).lookup = originalLookup
  await new Promise<void>((resolve) => server.close(() => resolve()))
  process.chdir(ORIGINAL_CWD)
  delete process.env.PYTHON_EXECUTABLE
  fs.rmSync(TMP_ROOT, { recursive: true, force: true })
})

async function postClean(body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/public/runninghub/watermark-clean/clean`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

const AUTH = { Authorization: `Bearer ${MEMBER_JWT}` }
const GOOD_URL = 'https://rh-hk-images.xiaoyaoyou.com/abc/output.mp4'

test('POST /clean tanpa login → 401', async () => {
  const res = await postClean({ taskId: 'rh_task_1', videoUrl: GOOD_URL })
  assert.equal(res.status, 401)
})

test('POST /clean login + taskId traversal → 400', async () => {
  // String kosong sengaja TIDAK di sini: taskId kosong diganti server dengan
  // id generated (`clean_<timestamp>`) — itu perilaku yang sah, bukan celah.
  for (const bad of ['../../etc/passwd', 'a/b', 'a b', 'x.mp4']) {
    const res = await postClean({ taskId: bad, videoUrl: GOOD_URL }, AUTH)
    assert.equal(res.status, 400, `taskId=${JSON.stringify(bad)}`)
  }
})

test('POST /clean login + videoUrl internal/asing → 403', async () => {
  for (const bad of [
    'http://127.0.0.1:6000/api/health/live',
    'https://evil.example.com/v.mp4',
    'http://rh-hk-images.xiaoyaoyou.com/v.mp4',
    'ftp://rh-hk-images.xiaoyaoyou.com/v.mp4',
  ]) {
    const res = await postClean({ taskId: 'rh_task_1', videoUrl: bad }, AUTH)
    assert.equal(res.status, 403, `videoUrl=${bad}`)
  }
})

test('POST /clean login + URL CDN sah → 200 dan file bersih dibuat', async () => {
  const res = await postClean({ taskId: 'rh_task_123', videoUrl: GOOD_URL }, AUTH)
  assert.equal(res.status, 200)
  const data: any = await res.json()
  assert.equal(data.ok, true)
  assert.equal(data.cleanVideoUrl, '/api/public/runninghub/watermark-clean/download/rh_task_123')
  assert.equal(
    fs.existsSync(path.join(TMP_ROOT, 'data', 'watermark_cleaned', 'clean_rh_task_123.mp4')),
    true,
  )
  // Unduhan CDN ter-pin (dispatcher) dan file raw dibersihkan sesudahnya.
  assert.ok(upstreamCalls.some((c) => c.url === GOOD_URL && c.init.dispatcher), 'unduhan CDN memakai dispatcher pin-IP')
  const sisaRaw = fs.readdirSync(path.join(TMP_ROOT, 'data', 'watermark_cleaned')).filter((f) => f.startsWith('raw_'))
  assert.deepEqual(sisaRaw, [])
})

test('POST /clean + CDN redirect ke metadata cloud → 500, hop jahat tidak di-fetch', async () => {
  const sebelum = upstreamCalls.length
  const res = await postClean(
    { taskId: 'rh_redirect_evil', videoUrl: 'https://rh-hk-images.xiaoyaoyou.com/redirect-evil' },
    AUTH,
  )
  assert.equal(res.status, 500)
  const baru = upstreamCalls.slice(sebelum)
  assert.equal(baru.length, 1)
  assert.equal(baru.some((c) => c.url.includes('169.254')), false)
})

test('POST /clean 3 paralel (limit 2) → 2 sukses + 1 ditolak 429', async () => {
  process.env.FAKE_CLEAN_SLEEP = '1'
  try {
    const results = await Promise.all([
      postClean({ taskId: 'conc_a', videoUrl: GOOD_URL }, AUTH),
      postClean({ taskId: 'conc_b', videoUrl: GOOD_URL }, AUTH),
      postClean({ taskId: 'conc_c', videoUrl: GOOD_URL }, AUTH),
    ])
    const statuses = results.map((r) => r.status).sort()
    assert.deepEqual(statuses, [200, 200, 429])
  } finally {
    delete process.env.FAKE_CLEAN_SLEEP
  }
})

test('GET /download traversal → 400; file tidak ada → 404; file hasil clean → 200', async () => {
  const traversal = await fetch(`${base}/api/public/runninghub/watermark-clean/download/..%2F..%2Fsecret`)
  assert.equal(traversal.status, 400)

  const missing = await fetch(`${base}/api/public/runninghub/watermark-clean/download/tidak_ada_123`)
  assert.equal(missing.status, 404)

  const ok = await fetch(`${base}/api/public/runninghub/watermark-clean/download/rh_task_123`)
  assert.equal(ok.status, 200)
  assert.match(ok.headers.get('content-type') || '', /video\/mp4/)
  assert.equal(await ok.text(), 'fake-mp4-content')
})
