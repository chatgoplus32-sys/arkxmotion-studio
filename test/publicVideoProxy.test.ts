// ─── Test video proxy (P0-6 audit penuh 7 Des 2026) ────────────────────────
// Dulu: tanpa auth, cek hostname cuma regex, `redirect: 'follow'` tanpa
// validasi ulang — domain yang resolve ke IP privat lolos, begitu juga
// redirect 302 ke IP privat. Sekarang: wajib login member (Bearer ATAU
// cookie `arkx_session`), URL awal + tiap hop redirect divalidasi
// `assertSafeSourceUrl` (DNS resolve + tolak IP privat), rate limit/user.
//
// DNS di-stub: host `*.example.com` diarahkan ke IP yang ditentukan test
// (publik vs privat); host lain memakai DNS asli. Upstream di-stub lewat
// globalThis.fetch; JWT app ditandatangani dengan JWT_SECRET khusus test.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'
import dns from 'node:dns/promises'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.JWT_SECRET = 'test-video-proxy-secret'
process.env.JWT_REFRESH_SECRET = 'test-video-proxy-refresh-secret'
process.env.ARKXMOTION_DB_PATH = path.join(os.tmpdir(), `arkxmotion-videoproxy-test-${process.pid}-${Date.now()}.db`)

const MEMBER_JWT = jwt.sign(
  { id: 1, email: 'member@test.local', role: 'member' },
  process.env.JWT_SECRET,
)
const RATE_JWT = jwt.sign(
  { id: 99, email: 'rate@test.local', role: 'member' },
  process.env.JWT_SECRET,
)

const originalFetch = globalThis.fetch
const originalLookup = dns.lookup

let upstreamCalls: Array<{ url: string; init: any }> = []

function videoResponse(body = 'fake-video-bytes', status = 200) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(body.length) },
  })
}

const app = express()
app.use(express.json())

let server: ReturnType<typeof app.listen>
let base = ''
let db: any

before(async () => {
  ;(dns as any).lookup = async (host: string, opts?: any) => {
    if (host === 'cdn.example.com') return [{ address: '93.184.216.34', family: 4 }]
    if (host === 'redirect.example.com') return [{ address: '93.184.216.35', family: 4 }]
    if (host === 'redirect-ok.example.com') return [{ address: '93.184.216.36', family: 4 }]
    if (host === 'evil.example.com') return [{ address: '127.0.0.1', family: 4 }]
    if (host === 'metadata.example.com') return [{ address: '169.254.169.254', family: 4 }]
    return (originalLookup as any)(host, opts)
  }
  const mod = await import('../server/routes/publicVideoProxy.js')
  app.use('/api/public/video-proxy', mod.default)
  db = (await import('../server/db.js')).default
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
    const url = String(input)
    upstreamCalls.push({ url, init: init || {} })
    if (url === 'https://redirect.example.com/old') {
      return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:6000/api/health/live' } })
    }
    if (url === 'https://redirect-ok.example.com/a') {
      return new Response(null, { status: 302, headers: { Location: 'https://cdn.example.com/v.mp4' } })
    }
    if (url === 'https://cdn.example.com/notfound') {
      return new Response('nope', { status: 404, headers: { 'Content-Type': 'text/plain' } })
    }
    if (url === 'https://cdn.example.com/v.mp4') return videoResponse()
    return new Response('unexpected upstream', { status: 500 })
  }) as typeof fetch
})

after(async () => {
  globalThis.fetch = originalFetch
  ;(dns as any).lookup = originalLookup
  await new Promise<void>((resolve) => server.close(() => resolve()))
  try { db?.close() } catch {}
  fs.rmSync(process.env.ARKXMOTION_DB_PATH as string, { force: true })
  fs.rmSync(`${process.env.ARKXMOTION_DB_PATH}-wal`, { force: true })
  fs.rmSync(`${process.env.ARKXMOTION_DB_PATH}-shm`, { force: true })
})

async function getProxy(url: string, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/public/video-proxy?url=${encodeURIComponent(url)}`, { headers })
}

const AUTH = { Authorization: `Bearer ${MEMBER_JWT}` }

test('GET tanpa login → 401, upstream tidak dipanggil', async () => {
  const res = await getProxy('https://cdn.example.com/v.mp4')
  assert.equal(res.status, 401)
  assert.equal(upstreamCalls.length, 0)
})

test('GET token palsu → 401', async () => {
  const res = await getProxy('https://cdn.example.com/v.mp4', { Authorization: 'Bearer palsu' })
  assert.equal(res.status, 401)
  assert.equal(upstreamCalls.length, 0)
})

test('GET login + URL yang resolve ke 127.0.0.1 → 403, upstream tidak dipanggil', async () => {
  const res = await getProxy('https://evil.example.com/v.mp4', AUTH)
  assert.equal(res.status, 403)
  assert.equal(upstreamCalls.length, 0)
})

test('GET login + URL yang resolve ke metadata cloud → 403', async () => {
  const res = await getProxy('https://metadata.example.com/latest/meta-data/', AUTH)
  assert.equal(res.status, 403)
  assert.equal(upstreamCalls.length, 0)
})

test('GET login + URL IP privat literal / localhost → 403', async () => {
  for (const bad of [
    'http://127.0.0.1:6000/api/health/live',
    'http://localhost:3000/video.mp4',
    'http://10.0.0.5/v.mp4',
    'http://169.254.169.254/latest/meta-data/',
  ]) {
    const res = await getProxy(bad, AUTH)
    assert.equal(res.status, 403, bad)
  }
  assert.equal(upstreamCalls.length, 0)
})

test('GET login + redirect 302 ke IP privat → 403, hop privat tidak pernah di-fetch', async () => {
  const res = await getProxy('https://redirect.example.com/old', AUTH)
  assert.equal(res.status, 403)
  assert.equal(upstreamCalls.length, 1)
  assert.equal(upstreamCalls[0].url, 'https://redirect.example.com/old')
  assert.equal(upstreamCalls.some((c) => c.url.includes('127.0.0.1')), false)
})

test('GET login + redirect 302 ke URL publik → 200, body diteruskan', async () => {
  const res = await getProxy('https://redirect-ok.example.com/a', AUTH)
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'fake-video-bytes')
  assert.deepEqual(upstreamCalls.map((c) => c.url), [
    'https://redirect-ok.example.com/a',
    'https://cdn.example.com/v.mp4',
  ])
})

test('GET login + URL publik sah → 200 video/mp4', async () => {
  const res = await getProxy('https://cdn.example.com/v.mp4', AUTH)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') || '', /video\/mp4/)
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(await res.text(), 'fake-video-bytes')
  assert.equal(upstreamCalls.length, 1)
  // Koneksi di-pin ke IP hasil validasi (dispatcher), bukan resolve ulang.
  assert.ok(upstreamCalls[0].init.dispatcher, 'upstream fetch memakai dispatcher pin-IP')
  assert.equal(upstreamCalls[0].init.redirect, 'manual')
})

test('GET login + upstream 404 → 404 diteruskan', async () => {
  const res = await getProxy('https://cdn.example.com/notfound', AUTH)
  assert.equal(res.status, 404)
})

test('GET cookie arkx_session (tanpa Bearer) → 200 (jalur <video src> / anchor)', async () => {
  const refreshToken = jwt.sign(
    { kind: 'refresh', id: 4242 },
    process.env.JWT_REFRESH_SECRET as string,
  )
  db.prepare('INSERT INTO users (id, email, password, name, role, refresh_token) VALUES (?,?,?,?,?,?)').run(
    4242, 'cookie@test.local', 'x', 'Cookie User', 'user', refreshToken,
  )
  const res = await getProxy('https://cdn.example.com/v.mp4', {
    Cookie: `arkx_session=${refreshToken}`,
  })
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'fake-video-bytes')
})

test('GET cookie arkx_session yang sudah dicabut (tidak cocok DB) → 401', async () => {
  // Payload dibedakan (jti) supaya token ini pasti berbeda string dari yang
  // tersimpan di DB — dua JWT dengan payload sama yang ditandatangani dalam
  // detik yang sama akan identik.
  const staleToken = jwt.sign(
    { kind: 'refresh', id: 4242, jti: 'stale-token' },
    process.env.JWT_REFRESH_SECRET as string,
  )
  const res = await getProxy('https://cdn.example.com/v.mp4', {
    Cookie: `arkx_session=${staleToken}`,
  })
  assert.equal(res.status, 401)
  assert.equal(upstreamCalls.length, 0)
})

test('GET 121x user sama → request ke-121 ditolak 429 (rate limit)', async () => {
  const headers = { Authorization: `Bearer ${RATE_JWT}` }
  let lastStatus = 0
  for (let i = 0; i < 121; i++) {
    const res = await getProxy('https://cdn.example.com/v.mp4', headers)
    lastStatus = res.status
    // Konsumsi body supaya koneksi tidak menumpuk.
    await res.text().catch(() => {})
  }
  assert.equal(lastStatus, 429)
})
