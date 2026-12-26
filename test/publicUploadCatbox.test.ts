// ─── Test upload Catbox (P0-7 audit penuh 7 Des 2026) ──────────────────────
// Dulu: tanpa auth, tanpa batas ukuran/tipe, seluruh body dibaca ke RAM —
// siapa pun bisa memakai VPS sebagai proksi hosting file anonim dan
// membanjirinya sampai OOM. Sekarang: wajib login member + rate limit per
// user, batas 200 MB (tolak cepat via Content-Length + abort streaming),
// allowlist MIME video/audio/gambar.
//
// Upstream (uguu/catbox/…) di-stub lewat globalThis.fetch; JWT app
// ditandatangani dengan JWT_SECRET khusus test.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import express from 'express'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import publicUploadCatboxRoutes from '../server/routes/publicUploadCatbox.js'

process.env.JWT_SECRET = 'test-catbox-secret'

const MEMBER_JWT = jwt.sign(
  { id: 1, email: 'member@test.local', role: 'member' },
  process.env.JWT_SECRET,
)
const RATE_JWT = jwt.sign(
  { id: 7, email: 'rate@test.local', role: 'member' },
  process.env.JWT_SECRET,
)

const originalFetch = globalThis.fetch

let upstreamCalls: Array<{ url: string }> = []

const BOUNDARY = '----arkx-test-boundary'

function multipartBody(filename: string, mime: string, content: Buffer): Buffer {
  const head = Buffer.from(
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${BOUNDARY}--\r\n`)
  return Buffer.concat([head, content, tail])
}

const app = express()
app.use('/api/public/upload-catbox', publicUploadCatboxRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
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
    upstreamCalls.push({ url })
    if (url === 'https://uguu.se/upload.php') {
      return new Response(JSON.stringify({ files: [{ url: 'https://uguu.se/abc123.mp4' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url === 'https://catbox.moe/user/api.php') {
      return new Response('https://files.catbox.moe/abc123.mp4', { status: 200 })
    }
    return new Response('upstream fail', { status: 500 })
  }) as typeof fetch
})

after(async () => {
  globalThis.fetch = originalFetch
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function postUpload(
  body: Buffer,
  headers: Record<string, string> = {},
  target = '',
) {
  return fetch(`${base}/api/public/upload-catbox${target}`, {
    method: 'POST',
    headers: {
      'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
      ...headers,
    },
    body: body as unknown as BodyInit,
  })
}

const AUTH = { Authorization: `Bearer ${MEMBER_JWT}` }
const SMALL_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(16)])

test('POST tanpa login → 401, upstream tidak dipanggil', async () => {
  const res = await postUpload(multipartBody('video.mp4', 'video/mp4', SMALL_MP4))
  assert.equal(res.status, 401)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + file executable → 400, upstream tidak dipanggil', async () => {
  const res = await postUpload(
    multipartBody('malware.exe', 'application/x-msdownload', Buffer.from('MZfake')),
    AUTH,
  )
  assert.equal(res.status, 400)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + file .bat / .sh → 400', async () => {
  for (const [name, mime] of [
    ['run.bat', 'application/x-bat'],
    ['evil.sh', 'application/x-sh'],
    ['doc.pdf', 'application/pdf'],
  ] as const) {
    const res = await postUpload(multipartBody(name, mime, Buffer.from('x')), AUTH)
    assert.equal(res.status, 400, name)
  }
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + video mp4 → 200, URL dari upstream', async () => {
  const res = await postUpload(multipartBody('video.mp4', 'video/mp4', SMALL_MP4), AUTH)
  assert.equal(res.status, 200)
  const data: any = await res.json()
  assert.equal(data.ok, true)
  assert.equal(data.url, 'https://uguu.se/abc123.mp4')
  assert.equal(upstreamCalls.length, 1)
})

test('POST login + gambar png + target=catbox → 200', async () => {
  const res = await postUpload(
    multipartBody('foto.png', 'image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])),
    AUTH,
    '?target=catbox',
  )
  assert.equal(res.status, 200)
  const data: any = await res.json()
  assert.equal(data.url, 'https://files.catbox.moe/abc123.mp4')
})

test('POST login + body bukan multipart → 400', async () => {
  const res = await fetch(`${base}/api/public/upload-catbox`, {
    method: 'POST',
    headers: { ...AUTH, 'Content-Type': 'text/plain' },
    body: 'bukan multipart',
  })
  assert.equal(res.status, 400)
})

test('POST login + Content-Length 300 MB dideklarasi → 413 sebelum baca body', async () => {
  const res = await new Promise<{ status: number }>((resolve, reject) => {
    const req = http.request(
      `${base}/api/public/upload-catbox`,
      {
        method: 'POST',
        // Connection: close — request ini sengaja "berbohong" (deklarasi
        // 300 MB, kirim ~1 KB): socket-nya tidak boleh dipakai ulang
        // agent keep-alive untuk request berikutnya.
        headers: {
          ...AUTH,
          'Connection': 'close',
          'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
          'Content-Length': String(300 * 1024 * 1024),
        },
      },
      (r) => {
        r.resume()
        r.on('end', () => resolve({ status: r.statusCode || 0 }))
      },
    )
    req.on('error', reject)
    // Body yang dikirim jauh lebih kecil dari deklarasi — server harus
    // menolak dari header-nya saja, tanpa menunggu 300 MB.
    req.write(multipartBody('video.mp4', 'video/mp4', SMALL_MP4))
    req.end()
  })
  assert.equal(res.status, 413)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login + streaming 300 MB chunked → 413 dan transfer berhenti sebelum 300 MB', async () => {
  const totalToSend = 300 * 1024 * 1024
  const result = await new Promise<{ status: number | string; sent: number }>((resolve) => {
    let sent = 0
    let done = false
    let stopWriting = false
    // EPIPE bisa menang balapan dengan respons 413 saat server menutup
    // socket yang masih berisi data upload yang belum dibaca — jangan
    // langsung menyimpulkan gagal; beri kesempatan respons tiba.
    let errorTimer: ReturnType<typeof setTimeout> | null = null
    const finish = (v: { status: number | string; sent: number }) => {
      if (!done) { done = true; resolve(v) }
    }
    const req = http.request(
      `${base}/api/public/upload-catbox`,
      {
        method: 'POST',
        headers: {
          ...AUTH,
          // Sengaja TANPA 'Connection: close': dengan close, socket yang
          // masih berisi data upload yang belum dibaca ditutup pakai RST
          // sehingga klien bisa menerima EPIPE sebelum sempat membaca 413.
          // Keep-alive membiarkan klien membaca 413 lalu menutup sendiri.
          'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
          'Transfer-Encoding': 'chunked',
        },
      },
      (r) => {
        // Server menolak di tengah jalan → berhenti mengirim, baca respons.
        stopWriting = true
        if (errorTimer) { clearTimeout(errorTimer); errorTimer = null }
        let body = ''
        r.on('data', (c) => { body += c })
        r.on('end', () => finish({ status: r.statusCode || 0, sent }))
      },
    )
    req.on('error', (e: any) => {
      if (stopWriting) return
      if (!errorTimer) {
        errorTimer = setTimeout(() => finish({ status: `error:${e.code}`, sent }), 3000)
      }
    })
    const chunk = Buffer.alloc(1024 * 1024, 7)
    const writeNext = () => {
      if (stopWriting || req.destroyed || sent >= totalToSend) {
        try { req.end() } catch {}
        return
      }
      sent += chunk.byteLength
      const ok = req.write(chunk)
      if (!ok) req.once('drain', writeNext)
      else setImmediate(writeNext)
    }
    writeNext()
    setTimeout(() => finish({ status: 'timeout', sent }), 60000)
  })
  assert.equal(result.status, 413)
  // Server abort begitu melewati 200 MB — klien berhenti jauh sebelum
  // 300 MB terkirim (sisa = buffer kernel yang sudah jalan).
  assert.ok(result.sent < totalToSend, `terkirim ${result.sent} dari ${totalToSend}`)
  assert.ok(result.sent < 230 * 1024 * 1024, `terkirim ${result.sent}, abort tidak jalan`)
  assert.equal(upstreamCalls.length, 0)
})

test('POST login 61x user sama → upload ke-61 ditolak 429 (rate limit)', async () => {
  const headers = { Authorization: `Bearer ${RATE_JWT}` }
  let lastStatus = 0
  for (let i = 0; i < 61; i++) {
    const res = await postUpload(multipartBody('video.mp4', 'video/mp4', SMALL_MP4), headers)
    lastStatus = res.status
    await res.text().catch(() => {})
  }
  assert.equal(lastStatus, 429)
})
