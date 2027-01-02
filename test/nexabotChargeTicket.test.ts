// ─── Tiket X-Nexabot-Charge: satu potongan = satu job ───────────────────────
//
// Potongan Rp 150 dilakukan klien lewat /api/nexabot/deduct. Sebelum ada tiket,
// relay tidak pernah tahu apakah potongan itu terjadi: member bisa memanggil
// relay langsung dan memakai kunci/sesi server berkali-kali hanya berbekal saldo
// > 0 — biaya upstream-nya ditanggung operator.
//
// Tes ini menguji penegakan itu pada relay sungguhan dengan upstream tiruan:
//  - kredensial server tanpa tiket → 402 SEBELUM upstream disentuh;
//  - tiket sah → job dibuat, tiket hangus, tidak bisa dipakai lagi;
//  - tiket milik orang lain / kedaluwarsa / sudah direfund → 402;
//  - upstream menolak sebelum job (429) → tiket dilepas, boleh diulang;
//  - kunci/cookie milik member dan admin tidak terpengaruh.
//
// Juga menguji jendela refund 60 menit di wallet: refund otomatis klien paling
// lambat ~35 menit setelah potong, jadi usage yang jauh lebih tua dari itu tidak
// boleh lagi diuangkan kembali.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'
import { resetNexabotLaneJobs } from '../shared/nexabotProxy.js'

// Latch lane sekarang otoritasnya DB (antar-proses): reset uji harus
// membebaskan klaim DB juga, bukan hanya cermin in-memory.
let laneClaim: typeof import('../server/lib/nexabotLaneClaim.js') | null = null
function resetLaneUji() {
  resetNexabotLaneJobs()
  laneClaim?.clearAllLanes()
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-nxb-tiket-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-nexabot-tiket'
process.env.JWT_SECRET = JWT_SECRET
process.env.NEXABOT_MASTER_API_KEY = 'kunci-induk-untuk-tiket-777'
delete process.env.NEXABOT_MASTER_KEY_MODE
delete process.env.NEXABOT_MASTER_DAILY_CAP

import { createRequire } from 'node:module'
const requireRepo = createRequire(path.join(__dirname, '..', 'package.json'))
const Database = requireRepo('better-sqlite3') as new (file: string) => any

const MASTER = process.env.NEXABOT_MASTER_API_KEY
const KUNCI_SENDIRI = 'kunci-pribadi-member-tiket'

interface Panggilan { url: string; apiKey: string | null; cookie?: string | null; body?: string }
const diterima: Panggilan[] = []
/** Tes 429: upstream menolak SEBELUM job dibuat, lalu kembali normal. */
let tolakSekali = false
/** Status poll NexaVids: 'ok' (processing) atau 'failed' (gagal terminal). */
let statusNexavids: 'ok' | 'failed' = 'ok'

const upstream = http.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c) => chunks.push(Buffer.from(c as any)))
  req.on('end', () => {
    diterima.push({ url: req.url || '', apiKey: (req.headers['x-api-key'] as string) || null, cookie: (req.headers.cookie as string) || null, body: Buffer.concat(chunks).toString() })
    res.setHeader('Content-Type', 'application/json')
    if (tolakSekali) {
      tolakSekali = false
      res.statusCode = 429
      res.end(JSON.stringify({ ok: false, error: 'rate limited' }))
      return
    }
    if ((req.url || '').startsWith('/api/v1/gpt-image')) {
      res.end(JSON.stringify({ ok: true, id: 'img-' + diterima.length }))
      return
    }
    // Poll status NexaVids: bisa dibuat gagal terminal untuk menguji refund server.
    if (/^\/api\/v1\/premium\/[^/]+$/.test(req.url || '') && req.method === 'GET') {
      res.end(JSON.stringify(statusNexavids === 'failed'
        ? { ok: true, status: 'failed', error: 'Generation took too long. Your premium credits have been refunded' }
        : { ok: true, status: 'processing' }))
      return
    }
    res.end(JSON.stringify({ ok: true, job_id: 'job-' + diterima.length, credits: 0.15 }))
  })
})

const terakhir = () => diterima[diterima.length - 1]

let server: any
let base = ''

const MEMBER = 8201
const LAIN = 8202
const ADMIN = { id: 8200, email: 'admin-tiket@test.local', role: 'admin' }
const tokenUntuk = (payload: Record<string, unknown>) => jwt.sign(payload, JWT_SECRET)
const memberToken = () => tokenUntuk({ id: MEMBER, role: 'user' })
const adminToken = () => tokenUntuk(ADMIN)

function jalankanSql(sql: string, ...args: unknown[]) {
  const db = new Database(DB_PATH)
  const info = db.prepare(sql).run(...args)
  db.close()
  return info
}

function bacaSql<T = any>(sql: string, ...args: unknown[]): T[] {
  const db = new Database(DB_PATH)
  const rows = db.prepare(sql).all(...args) as T[]
  db.close()
  return rows
}

/** Baris usage seperti hasil /deduct (bukti bayar). */
function potong(userId: number, opts: { cost?: number; umurMenit?: number; status?: string; model?: string } = {}): number {
  const { cost = 150, umurMenit = 0, status = 'used', model = 't2v' } = opts
  const info = jalankanSql(
    `INSERT INTO nexabot_usage (user_id, model, cost, status, created_at)
     VALUES (?, ?, ?, ?, datetime('now', ?))`,
    userId,
    model,
    cost,
    status,
    `-${umurMenit} minutes`,
  )
  return Number(info.lastInsertRowid)
}

async function submit(headers: Record<string, string>) {
  // Kunci job per-lane bersifat proses-wide (satu akun = satu job). File ini
  // menguji tiket pembayaran, bukan penjadwalan, jadi mulai dari lane bersih.
  resetLaneUji()
  const res = await fetch(`${base}/api/public/nexabot/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ mode: 't2v', prompt: 'uji tiket' }),
  })
  return { status: res.status, json: (await res.json().catch(() => null)) as any }
}

async function gptImage(headers: Record<string, string>) {
  const res = await fetch(`${base}/api/public/nexabot/gpt-image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ prompt: 'uji tiket gambar', aspect: 2 }),
  })
  return { status: res.status, json: (await res.json().catch(() => null)) as any }
}

async function refund(token: string, usageId: number) {
  const res = await fetch(`${base}/api/nexabot/refund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ usage_id: usageId }),
  })
  return { status: res.status, json: (await res.json().catch(() => null)) as any }
}

const saldoOf = (userId: number) =>
  (bacaSql<{ balance: number }>(`SELECT balance FROM nexabot_balance WHERE user_id = ?`, userId)[0] || { balance: 0 }).balance

const statusTiket = (usageId: number) =>
  bacaSql<{ state: string; job_id: string | null }>(
    `SELECT state, job_id FROM nexabot_charge_ticket WHERE usage_id = ?`,
    usageId,
  )[0]

before(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  process.env.NEXABOT_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`

  const relayRoutes = (await import('../server/routes/nexabot.js')).default
  laneClaim = await import('../server/lib/nexabotLaneClaim.js')
  const walletRoutes = (await import('../server/routes/nexabotWallet.js')).default

  const app = express()
  app.use(express.json())
  app.use('/api/public/nexabot', relayRoutes)
  app.use('/api/nexabot', walletRoutes)
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  for (const [id, email, role] of [
    [MEMBER, 'member-tiket@test.local', 'user'],
    [LAIN, 'lain-tiket@test.local', 'user'],
    [ADMIN.id, ADMIN.email, 'admin'],
  ] as const) {
    jalankanSql(`INSERT OR IGNORE INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', 'uji', ?, 1)`, id, email, role)
  }
  for (const id of [MEMBER, LAIN, ADMIN.id]) {
    jalankanSql(`INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 50000)`, id)
  }
})

after(() => {
  server.close()
  upstream.close()
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix) } catch { /* belum ada / terkunci */ }
  }
})

// ── Penegakan tiket ─────────────────────────────────────────────────────────

test('kredensial server tanpa tiket ditolak 402 dan upstream tidak dipanggil', async () => {
  const sebelum = diterima.length
  const hasil = await submit({ Authorization: `Bearer ${memberToken()}` })

  assert.equal(hasil.status, 402, JSON.stringify(hasil.json))
  assert.match(String(hasil.json?.error), /tiket|terverifikasi/i)
  assert.equal(diterima.length, sebelum, 'relay menembak upstream tanpa bukti bayar')
})

test('tiket sah: job dibuat, tiket hangus, dan tidak bisa dipakai untuk job kedua', async () => {
  const tiket = potong(MEMBER)

  const pertama = await submit({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) })
  assert.equal(pertama.status, 200, JSON.stringify(pertama.json))
  assert.equal(terakhir().apiKey, MASTER, 'kunci induk tidak dipakai')

  const tiketDb = statusTiket(tiket)
  assert.equal(tiketDb?.state, 'consumed', 'tiket tidak ditandai terpakai setelah job dibuat')
  assert.ok(tiketDb?.job_id, 'job_id upstream tidak dicatat di tiket')

  const kedua = await submit({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) })
  assert.equal(kedua.status, 402, 'satu potongan dipakai untuk dua job')
  assert.match(String(kedua.json?.error), /sudah dipakai/i)
})

test('tiket milik member lain ditolak', async () => {
  const tiketLain = potong(LAIN)
  const hasil = await submit({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiketLain) })
  assert.equal(hasil.status, 402, JSON.stringify(hasil.json))
  assert.match(String(hasil.json?.error), /tidak ditemukan/i)
  assert.equal(statusTiket(tiketLain), undefined)
})

test('tiket kedaluwarsa (lebih dari 30 menit) ditolak', async () => {
  const tiket = potong(MEMBER, { umurMenit: 31 })
  const hasil = await submit({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) })
  assert.equal(hasil.status, 402, JSON.stringify(hasil.json))
  assert.match(String(hasil.json?.error), /kedaluwarsa/i)
})

test('reservasi basi dilepas lalu dipasang ulang (bukan menolak retry)', async () => {
  const tiket = potong(MEMBER)
  const basi = Date.now() - 60 * 60 * 1000
  jalankanSql(
    `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, created_at, updated_at)
     VALUES (?, ?, 'submit', 'reserved', ?, ?)`,
    tiket, MEMBER, basi, basi,
  )
  const hasil = await submit({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) })
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  assert.equal(statusTiket(tiket)?.state, 'consumed', 'tiket basi dipakai ulang lalu hangus setelah job')
})

test('usage yang sudah direfund tidak bisa dipakai sebagai tiket', async () => {
  const tiket = potong(MEMBER, { status: 'refunded' })
  const hasil = await submit({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) })
  assert.equal(hasil.status, 402, JSON.stringify(hasil.json))
  assert.match(String(hasil.json?.error), /tidak berlaku/i)
})

test('upstream menolak sebelum job (429): tiket dilepas, saldo TIDAK direfund supaya client bisa retry', async () => {
  const tiket = potong(MEMBER)
  const saldoSebelum = saldoOf(MEMBER)
  tolakSekali = true

  const gagal = await submit({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) })
  assert.equal(gagal.status, 429, JSON.stringify(gagal.json))
  assert.equal(statusTiket(tiket), undefined, 'tiket tidak dilepas padahal upstream menolak tanpa job')
  assert.equal(
    saldoOf(MEMBER),
    saldoSebelum,
    'saldo tidak boleh direfund saat 429: client mengulang dengan usage_id yang sama',
  )
  assert.equal(
    bacaSql<{ status: string }>(`SELECT status FROM nexabot_usage WHERE id = ?`, tiket)[0]?.status,
    'used',
    'usage harus tetap used agar klaim ulang diterima',
  )

  // Retry dengan tiket yang sama berhasil: reservasi dilepas, usage masih sah.
  const ulang = await submit({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) })
  assert.equal(ulang.status, 200, JSON.stringify(ulang.json))
  assert.equal(statusTiket(tiket)?.state, 'consumed', 'tiket harus hangus setelah retry berhasil')
})

test('admin tidak perlu tiket (pemilik kredensial server)', async () => {
  const sebelum = diterima.length
  const hasil = await submit({ Authorization: `Bearer ${adminToken()}` })
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  assert.equal(diterima.length, sebelum + 1)
  assert.equal(terakhir().apiKey, MASTER)
})

test('kunci milik member sendiri tidak butuh tiket', async () => {
  const hasil = await submit({ Authorization: `Bearer ${memberToken()}`, 'x-api-key': KUNCI_SENDIRI })
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  assert.equal(terakhir().apiKey, KUNCI_SENDIRI)
})

test('jalur gpt-image juga menuntut tiket dan mencatatnya', async () => {
  const tanpaTiket = await gptImage({ Authorization: `Bearer ${memberToken()}` })
  assert.equal(tanpaTiket.status, 402, JSON.stringify(tanpaTiket.json))

  const tiket = potong(MEMBER, { model: 'gpt-image' })
  const hasil = await gptImage({ Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) })
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))

  const tiketDb = statusTiket(tiket)
  assert.equal(tiketDb?.state, 'consumed')
  assert.equal(tiketDb?.job_id, 'img-' + diterima.length)

  const baris = bacaSql<{ route: string; credential_source: string }>(
    `SELECT route, credential_source FROM nexabot_upstream_usage ORDER BY id DESC LIMIT 1`,
  )
  assert.equal(baris[0].route, 'gpt-image')
  assert.equal(baris[0].credential_source, 'master')
})

// ── Jendela refund ──────────────────────────────────────────────────────────

test('refund untuk usage baru tetap mengembalikan saldo', async () => {
  const tiket = potong(MEMBER)
  jalankanSql(`UPDATE nexabot_balance SET balance = balance - 150 WHERE user_id = ?`, MEMBER)
  const sebelum = saldoOf(MEMBER)

  const hasil = await refund(memberToken(), tiket)
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  assert.equal(hasil.json?.refunded, 150)
  assert.equal(saldoOf(MEMBER), sebelum + 150)
  assert.equal(bacaSql<{ status: string }>(`SELECT status FROM nexabot_usage WHERE id = ?`, tiket)[0].status, 'refunded')
})

test('refund untuk usage lebih dari 60 menit ditolak dan saldo tidak berubah', async () => {
  const tiket = potong(MEMBER, { umurMenit: 61 })
  const sebelum = saldoOf(MEMBER)

  const hasil = await refund(memberToken(), tiket)
  assert.equal(hasil.status, 400, JSON.stringify(hasil.json))
  assert.match(String(hasil.json?.error), /60 menit/i)
  assert.equal(saldoOf(MEMBER), sebelum, 'saldo bertambah dari refund usage lama')
  assert.equal(
    bacaSql<{ status: string }>(`SELECT status FROM nexabot_usage WHERE id = ?`, tiket)[0].status,
    'used',
    'usage lama tetap ditandai used setelah refund ditolak',
  )
})

test('usage Unlimited lama (cost 0) boleh dilabeli refund — tidak ada uang yang kembali', async () => {
  const tiket = potong(MEMBER, { cost: 0, umurMenit: 120 })
  const sebelum = saldoOf(MEMBER)

  const hasil = await refund(memberToken(), tiket)
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  assert.equal(hasil.json?.refunded, 0)
  assert.equal(saldoOf(MEMBER), sebelum)
})

// ── NexaVids 2.0 ────────────────────────────────────────────────────────────

async function nexavidsSubmit(headers: Record<string, string>, body: unknown) {
  resetLaneUji()
  const res = await fetch(`${base}/api/public/nexabot/nexavids`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json().catch(() => null)) as any }
}

test('nexavids: validasi body menolak sebelum upstream disentuh', async () => {
  const sebelum = diterima.length
  const tiket = potong(MEMBER, { cost: 400, model: 'nexavids_i2v' })
  const headers = { Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) }

  const tanpaPrompt = await nexavidsSubmit(headers, { mode: 't2v', prompt: '' })
  assert.equal(tanpaPrompt.status, 400)
  // NexaVids 2.0 menerima prompt panjang sampai 12.000 karakter; di atas itu ditolak.
  const promptPanjang = await nexavidsSubmit(headers, { mode: 't2v', prompt: 'x'.repeat(12001) })
  assert.equal(promptPanjang.status, 400)
  const durasiSalah = await nexavidsSubmit(headers, { mode: 't2v', prompt: 'tes', duration_sec: 60 })
  assert.equal(durasiSalah.status, 400)
  const i2vTanpaGambar = await nexavidsSubmit(headers, { mode: 'i2v', prompt: 'tes' })
  assert.equal(i2vTanpaGambar.status, 400)
  const extendDuaSumber = await nexavidsSubmit(headers, {
    mode: 'extend', prompt: 'tes',
    previous_video: 'data:video/mp4;base64,AAAA',
    reference_videos: ['data:video/mp4;base64,AAAA'],
  })
  assert.equal(extendDuaSumber.status, 400)
  assert.equal(diterima.length, sebelum, 'validasi yang gagal tidak boleh menyentuh upstream')
})

async function happywanSubmit(headers: Record<string, string>, body: unknown) {
  const res = await fetch(`${base}/api/public/nexabot/happywan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json().catch(() => null)) as any }
}

test('happywan: validasi body menolak sebelum upstream disentuh', async () => {
  const sebelum = diterima.length
  const headers = { Authorization: `Bearer ${memberToken()}` }
  // Prompt > 4000 karakter (batas docs) ditolak tanpa memotong apa pun.
  assert.equal((await happywanSubmit(headers, { mode: 't2v', prompt: 'x'.repeat(4001) })).status, 400)
  assert.equal((await happywanSubmit(headers, { mode: 't2v' })).status, 400, 't2v wajib prompt')
  assert.equal((await happywanSubmit(headers, { mode: 't2v', prompt: 'tes', duration_sec: 20 })).status, 400, 'durasi hanya 10/15')
  assert.equal((await happywanSubmit(headers, { mode: 'v2v', prompt: 'tes' })).status, 400, 'v2v wajib video sumber')
  assert.equal((await happywanSubmit(headers, { mode: 'i2v', prompt: 'tes' })).status, 400, 'i2v wajib gambar')
  assert.equal(diterima.length, sebelum, 'validasi yang gagal tidak boleh menyentuh upstream')
})

test('happywan i2v: aspect_ratio perintah diteruskan ke upstream (bukan rasio frame sumber)', async () => {
  // Kasus nyata 20 Des 2026: job i2v 15 dtk dengan perintah 9:16 menghasilkan
  // 612x668 karena relay hanya mengirim aspect_ratio untuk t2v/r2v.
  const tiket = potong(MEMBER, { cost: 1000, model: 'happywan_15s' })
  const hasil = await happywanSubmit(
    { Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) },
    {
      mode: 'i2v', prompt: 'uji rasio', duration_sec: 15, aspect_ratio: '9:16',
      image: 'data:image/png;base64,AAAA',
    },
  )
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  assert.equal(terakhir().url, '/api/v1/premium', `upstream yang dipanggil: ${terakhir().url}`)
  const bodyUpstream = JSON.parse(terakhir().body || '{}')
  assert.equal(bodyUpstream.model, 'happywan')
  assert.equal(bodyUpstream.mode, 'i2v')
  assert.equal(bodyUpstream.aspect_ratio, '9:16', 'aspect_ratio harus diteruskan juga untuk mode i2v')
  assert.equal(bodyUpstream.duration_sec, 15)
  // Live 22 Des 2026: upstream happywan hanya membaca `duration` —
  // duration_sec saja menghasilkan job 10 detik di upstream.
  assert.equal(bodyUpstream.duration, 15)
})

test('nexavids: submit sah memakai API key induk ke /api/v1/premium, tiket hangus dengan job_id', async () => {
  const tiket = potong(MEMBER, { cost: 400, model: 'nexavids_i2v' })
  const hasil = await nexavidsSubmit(
    { Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) },
    {
      mode: 'i2v', prompt: 'tes nexavids', aspect_ratio: '9:16', duration_sec: 10,
      images: ['data:image/png;base64,AAAA'],
    },
  )
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  assert.equal(terakhir().url, '/api/v1/premium', `upstream yang dipanggil: ${terakhir().url}`)
  assert.equal(terakhir().apiKey, MASTER, 'Premium Generator resmi memakai API key (x-api-key)')
  const bodyUpstream = JSON.parse(terakhir().body || '{}')
  assert.equal(bodyUpstream.model, 'nexavids')
  assert.equal(bodyUpstream.mode, 'i2v')
  assert.equal(bodyUpstream.aspect_ratio, '9:16')
  assert.equal(bodyUpstream.duration_sec, 10)
  assert.deepEqual(bodyUpstream.images, ['data:image/png;base64,AAAA'])
  const tiketDb = statusTiket(tiket)
  assert.equal(tiketDb?.state, 'consumed')
  assert.ok(tiketDb?.job_id, 'job_id NexaVids tidak tercatat di tiket')
})

test('nexavids: job gagal terminal di upstream → tiket member direfund server-side oleh polling', async () => {
  // Kasus nyata: render >15 menit lalu upstream menghentikan ("Generation took
  // too long", kredit premium dikembalikan). Refund tidak boleh bergantung tab
  // browser member yang masih terbuka.
  const tiket = potong(MEMBER, { cost: 400, model: 'nexavids_i2v' })
  const hasil = await nexavidsSubmit(
    { Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) },
    { mode: 'i2v', prompt: 'uji refund gagal', aspect_ratio: '9:16', duration_sec: 10, images: ['data:image/png;base64,AAAA'] },
  )
  assert.equal(hasil.status, 200, JSON.stringify(hasil.json))
  const jobId = statusTiket(tiket)?.job_id
  assert.ok(jobId, 'job_id tercatat di tiket')
  statusNexavids = 'failed'
  try {
    const poll = await fetch(`${base}/api/public/nexabot/nexavids/job/${jobId}`, {
      headers: { Authorization: `Bearer ${memberToken()}` },
    })
    assert.equal(poll.status, 200)
    const usage = bacaSql<{ status: string }>('SELECT status FROM nexabot_usage WHERE id = ?', tiket)[0]
    assert.equal(usage.status, 'refunded', 'saldo member dikembalikan otomatis saat job gagal terminal')
    // Polling ulang tidak me-refund dua kali (idempoten).
    await fetch(`${base}/api/public/nexabot/nexavids/job/${jobId}`, { headers: { Authorization: `Bearer ${memberToken()}` } })
    const usage2 = bacaSql<{ status: string }>('SELECT status FROM nexabot_usage WHERE id = ?', tiket)[0]
    assert.equal(usage2.status, 'refunded')
  } finally {
    statusNexavids = 'ok'
  }
})

test('nexavids: kombinasi media terlarang + MIME asing ditolak 400 sebelum upstream', async () => {
  const sebelum = diterima.length
  const tiket = potong(MEMBER, { cost: 500 })
  const headers = { Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiket) }
  const img = 'data:image/png;base64,AAAA'
  const vid = 'data:video/mp4;base64,AAAA'
  // t2v dengan lampiran, i2v/img dengan video, r2v dengan previous_video:
  // dulu dibuang diam-diam, sekarang ditolak jelas.
  assert.equal((await nexavidsSubmit(headers, { mode: 't2v', prompt: 'tes', images: [img] })).status, 400)
  assert.equal((await nexavidsSubmit(headers, { mode: 'i2v', prompt: 'tes', images: [img], reference_videos: [vid] })).status, 400)
  assert.equal((await nexavidsSubmit(headers, { mode: 'img', prompt: 'tes', previous_video: vid })).status, 400)
  assert.equal((await nexavidsSubmit(headers, { mode: 'r2v', prompt: 'tes', reference_videos: [vid], previous_video: vid })).status, 400)
  // MIME di luar whitelist docs (gambar .bmp, video .avi) ditolak.
  assert.equal((await nexavidsSubmit(headers, { mode: 'i2v', prompt: 'tes', images: ['data:image/bmp;base64,AAAA'] })).status, 400)
  assert.equal((await nexavidsSubmit(headers, { mode: 'r2v', prompt: 'tes', reference_videos: ['data:video/x-msvideo;base64,AAAA'] })).status, 400)
  assert.equal(diterima.length, sebelum, 'kombinasi terlarang tidak boleh menyentuh upstream')
})

test('nexavids r2v/extend/img: payload multi-video, previous_video, dan img tanpa durasi diteruskan', async () => {
  const img = 'data:image/jpeg;base64,AAAA'
  const vid = 'data:video/mp4;base64,AAAA'

  const tiketR2v = potong(MEMBER, { cost: 500, model: 'nexavids_r2v' })
  const r2v = await nexavidsSubmit(
    { Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiketR2v) },
    {
      mode: 'r2v', prompt: 'gabungkan @Video1 dan @Video2 dengan @Image1',
      aspect_ratio: '21:9', duration_sec: 30,
      images: [img, img], reference_videos: [vid, vid, vid, vid, vid],
    },
  )
  assert.equal(r2v.status, 200, JSON.stringify(r2v.json))
  let body = JSON.parse(terakhir().body || '{}')
  assert.equal(body.mode, 'r2v')
  assert.equal(body.aspect_ratio, '21:9')
  assert.equal(body.duration_sec, 30)
  assert.equal(body.reference_videos.length, 5, 'r2v multi-video sungguhan harus sampai upstream')
  assert.equal(body.images.length, 2)
  assert.equal(body.previous_video, undefined)

  const tiketExt = potong(MEMBER, { cost: 500, model: 'nexavids_extend' })
  const ext = await nexavidsSubmit(
    { Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiketExt) },
    { mode: 'extend', prompt: 'dia lalu berlari', aspect_ratio: '9:16', duration_sec: 4, images: [img], previous_video: vid },
  )
  assert.equal(ext.status, 200, JSON.stringify(ext.json))
  body = JSON.parse(terakhir().body || '{}')
  assert.equal(body.mode, 'extend')
  assert.equal(body.previous_video, vid)
  assert.equal(body.reference_videos, undefined)
  assert.equal(body.duration_sec, 4)

  const tiketImg = potong(MEMBER, { cost: 500, model: 'nexavids_img' })
  const hasilImg = await nexavidsSubmit(
    { Authorization: `Bearer ${memberToken()}`, 'X-Nexabot-Charge': String(tiketImg) },
    { mode: 'img', prompt: 'poster film', aspect_ratio: '2:3', images: [img] },
  )
  assert.equal(hasilImg.status, 200, JSON.stringify(hasilImg.json))
  body = JSON.parse(terakhir().body || '{}')
  assert.equal(body.mode, 'img')
  assert.equal(body.aspect_ratio, '2:3')
  assert.equal(body.duration_sec, undefined, 'mode img tidak mengirim durasi')
})

test('nexavids parallel: dua submit premium berurutan sama-sama jalan; model Unlimited tetap 1 job/akun', async () => {
  // Tanpa reset lane di antara submit: upstream Premium Generator unlimited
  // parallel, jadi job ARKXVids pertama yang masih berjalan tidak boleh
  // menahan submit kedua di relay kita.
  resetLaneUji()
  const mentah = async (path: string, body: unknown, tiket: number) => {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberToken()}`,
        'X-Nexabot-Charge': String(tiket),
      },
      body: JSON.stringify(body),
    })
    return { status: res.status, json: (await res.json().catch(() => null)) as any }
  }
  const pertama = await mentah('/api/public/nexabot/nexavids', { mode: 't2v', prompt: 'parallel satu', duration_sec: 10 }, potong(MEMBER, { cost: 500, model: 'nexavids_t2v' }))
  assert.equal(pertama.status, 200, JSON.stringify(pertama.json))
  const kedua = await mentah('/api/public/nexabot/nexavids', { mode: 't2v', prompt: 'parallel dua', duration_sec: 10 }, potong(MEMBER, { cost: 500, model: 'nexavids_t2v' }))
  assert.equal(kedua.status, 200, `submit premium kedua ditahan lane: ${JSON.stringify(kedua.json)}`)
  assert.notEqual(pertama.json?.job_id, kedua.json?.job_id)

  // Model Unlimited (Omni) tetap terkunci 1 job per akun: submit kedua
  // selama job pertama berjalan dijawab 429 antrean oleh relay.
  resetLaneUji()
  const omni1 = await mentah('/api/public/nexabot/submit', { mode: 't2v', prompt: 'omni satu' }, potong(MEMBER))
  assert.equal(omni1.status, 200, JSON.stringify(omni1.json))
  const omni2 = await mentah('/api/public/nexabot/submit', { mode: 't2v', prompt: 'omni dua' }, potong(MEMBER))
  assert.equal(omni2.status, 429, `Omni kedua harus ditahan lane: ${JSON.stringify(omni2.json)}`)
  resetLaneUji()
})

test('premium-topup: slug paket menentukan harga/kredit di server; approval mengkredit lot 48 jam', async () => {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken()}` }
  const salahSlug = await fetch(`${base}/api/nexabot/premium-topup`, {
    method: 'POST', headers, body: JSON.stringify({ slug: 'bukan-paket', amount: 2000 }),
  })
  assert.equal(salahSlug.status, 400)

  const res = await fetch(`${base}/api/nexabot/premium-topup`, {
    method: 'POST', headers, body: JSON.stringify({ slug: 'nexavids_24', amount: 2000, proof_note: 'uji' }),
  })
  assert.equal(res.status, 201, JSON.stringify(await res.clone().json().catch(() => null)))
  const body = await res.json() as any
  assert.equal(body.topup.amount, 24000, 'harga dari paket server, bukan amount kiriman klien')
  assert.equal(body.topup.credits, 24)
  assert.equal(body.topup.package_slug, 'nexavids_24')

  // Pengajuan kedua saat masih pending ditolak.
  const kedua = await fetch(`${base}/api/nexabot/premium-topup`, {
    method: 'POST', headers, body: JSON.stringify({ slug: 'nexavids_10' }),
  })
  assert.equal(kedua.status, 400)

  const { approveTopupRef } = await import('../server/lib/qrisPayment.js')
  const hasil = approveTopupRef('nexabot_topup', body.topup.id, 24000, { source: 'test' })
  assert.equal(hasil.action, 'auto_activated', JSON.stringify(hasil))
  const lot = bacaSql<{ units_remaining: number; jam_sisa: number }>(
    `SELECT units_remaining, (julianday(expires_at) - julianday('now')) * 24 AS jam_sisa
     FROM nexabot_premium_lot WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
    MEMBER,
  )[0]
  assert.equal(lot.units_remaining, 96, '24 kredit = 96 unit seperempat kredit')
  assert.ok(lot.jam_sisa > 47.9 && lot.jam_sisa <= 48.01, `kedaluwarsa harus ±48 jam, dapat ${lot.jam_sisa}`)
})

test('wallet state: saldo premium upstream server hanya untuk admin', async () => {
  const sebagai = async (token: string) => {
    const res = await fetch(`${base}/api/nexabot/balance`, { headers: { Authorization: `Bearer ${token}` } })
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json().catch(() => null)))
    return res.json() as Promise<any>
  }
  const admin = await sebagai(adminToken())
  assert.ok('server_premium_credits' in admin, 'admin harus melihat saldo premium upstream server')
  assert.equal(admin.premium_credits, 0, 'admin belum punya kredit member sendiri')
  const member = await sebagai(memberToken())
  assert.equal('server_premium_credits' in member, false, 'member biasa tidak melihat saldo upstream server')
  assert.equal(member.premium_credits, 24, 'saldo kredit member dari lot uji di atas')
})
