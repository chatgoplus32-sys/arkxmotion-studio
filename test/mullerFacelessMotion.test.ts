/**
 * Video Faceless & Motion Grafis Muller: naskah gratis (tidak consuming),
 * approve consuming terikat draft + kepemilikan, refund saat approve
 * ditolak / render gagal, dan normalisasi options/draft di klien.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'
import jwt from 'jsonwebtoken'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.JWT_SECRET = 'uji-faceless-motion'
process.env.MULLER_API_KEY = 'kunci-server-uji'

const {
  normalizeMullerScriptOptions, normalizeMullerScript, mullerScriptHargaOptions, MULLER_FACELESS_HARGA,
} = await import('../src/lib/muller.ts')
const db = (await import('../server/db.ts')).default
const publicMuller = (await import('../server/routes/publicMuller.ts')).default
const mullerWallet = (await import('../server/routes/mullerWallet.ts')).default

test('harga faceless terverifikasi & options motion dibaca live (tidak dikarang)', () => {
  assert.equal(MULLER_FACELESS_HARGA[30].gemini, 1000)
  assert.equal(MULLER_FACELESS_HARGA[60].sonnet, 2000)
  assert.equal(MULLER_FACELESS_HARGA[120].opus, 3500)
  const opt = normalizeMullerScriptOptions({
    styles: { cerita: { label: 'Kartun Cerita', extra_price: 500, voices_for_style: ['budi', 'ayu'], sample_video: 'https://x/v.mp4' } },
    ai: ['gemini', 'haiku'],
    voices: [{ id: 'budi', label: 'Budi', sample: 'https://x/b.mp3' }],
    prices: { '60': { haiku: 1500 } },
    news_context: { extra_price: { haiku: 700 }, styles_not_supported: ['stickman'] },
  })
  assert.equal(opt.styles[0].extraPrice, 500)
  assert.deepEqual(opt.styles[0].voices, ['budi', 'ayu'])
  assert.equal(opt.voices[0].sample, 'https://x/b.mp3')
  assert.equal(mullerScriptHargaOptions(opt, 60, 'haiku'), 1500)
  assert.equal(mullerScriptHargaOptions(opt, 30, 'haiku'), 0)
  assert.equal(opt.newsContext?.extraPrice.haiku, 700)
})

test('normalisasi draft/status: naskah, harga, video, caption, hashtags', () => {
  const d = normalizeMullerScript({
    id: 'MLR-1', status: 'completed', price: 1500,
    script: [{ text: 'Pembuka' }, 'Isi', { narration: 'Penutup' }],
    free_revisions_left: 2, video_url: 'https://cdn.x/v.mp4',
    caption: 'Halo', hashtags: ['#fakta', '#viral'],
  })
  assert.deepEqual(d.lines, ['Pembuka', 'Isi', 'Penutup'])
  assert.equal(d.price, 1500)
  assert.equal(d.freeRevisionsLeft, 2)
  assert.equal(d.videoUrl, 'https://cdn.x/v.mp4')
  assert.deepEqual(d.hashtags, ['#fakta', '#viral'])
})

// ─── Integrasi relay + wallet dengan upstream Muller palsu ─────────────────
db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (1, 'a@uji.local', 'x', 'A', 'user', 1)").run()
db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (2, 'b@uji.local', 'x', 'B', 'user', 1)").run()
db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (3, 'admin@uji.local', 'x', 'Admin', 'admin', 1)").run()
db.prepare('INSERT INTO muller_balance (user_id, balance) VALUES (1, 10000), (2, 10000)').run()

let statusUpstream = 'processing'
let approveDitolak = false
let urutanDraft = 0
const panggilanUpstream: string[] = []
const fetchAsli = globalThis.fetch
globalThis.fetch = (async (url: any, init: any) => {
  const u = String(url)
  if (!u.includes('mullerai.id')) return fetchAsli(url, init)
  panggilanUpstream.push(`${init?.method || 'GET'} ${u}`)
  const json = (status: number, body: any) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  })
  if (u.endsWith('/options')) return json(200, { styles: { otomatis: { label: 'Otomatis' } }, ai: ['haiku'], voices: ['arnold'] })
  if (u.endsWith('/scripts')) {
    urutanDraft++
    return json(201, { id: `MLR-DRAFT-${urutanDraft}`, status: 'draft', script: ['Satu', 'Dua'], price: 1500, free_revisions_left: 3 })
  }
  if (u.endsWith('/revise')) return json(200, { id: 'MLR-DRAFT-1', status: 'draft', script: ['Satu diubah'], price: 1500, free_revisions_left: 2 })
  if (u.endsWith('/approve')) {
    if (approveDitolak) return json(400, { error: { code: 'invalid_parameter', message: 'ditolak uji' } })
    return json(200, { id: 'x', status: 'processing', price: 1500 })
  }
  return json(200, {
    id: 'x', status: statusUpstream, price: 1500,
    ...(statusUpstream === 'completed' ? { video_url: 'https://cdn.x/hasil.mp4', caption: 'Cap', hashtags: ['#uji'] } : {}),
  })
}) as typeof fetch

const app = express()
app.use(express.json())
app.use('/api/public/muller', publicMuller)
app.use('/api/muller', mullerWallet)
const server = app.listen(0)
const alamat = server.address() as { port: number }
const base = `http://127.0.0.1:${alamat.port}`
const tokenA = jwt.sign({ id: 1, email: 'a@uji.local', role: 'user' }, process.env.JWT_SECRET)
const tokenB = jwt.sign({ id: 2, email: 'b@uji.local', role: 'user' }, process.env.JWT_SECRET)
const tokenAdmin = jwt.sign({ id: 3, email: 'admin@uji.local', role: 'admin' }, process.env.JWT_SECRET)

async function panggil(path: string, opts: { method?: string; token?: string; body?: any; charge?: number } = {}) {
  const res = await fetchAsli(`${base}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { 'X-App-Token': opts.token, ...(path.startsWith('/api/muller/') ? { Authorization: `Bearer ${opts.token}` } : {}) } : {}),
      ...(opts.charge ? { 'X-Provider-Charge': String(opts.charge) } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}
const saldo = (id: number) => (db.prepare('SELECT balance FROM muller_balance WHERE user_id = ?').get(id) as { balance: number }).balance

test('alur penuh: naskah gratis, kepemilikan, deduct terikat draft, approve, completed', async () => {
  const opt = await panggil('/api/public/muller/motion/options', { token: tokenA })
  assert.equal(opt.status, 200)

  const buat = await panggil('/api/public/muller/faceless/scripts', {
    method: 'POST', token: tokenA,
    body: { topic: 'fakta gunung', duration: 60, ai: 'haiku', voice: 'arnold', type: 'fakta_unik', media_mode: 'mix' },
  })
  assert.equal(buat.status, 201)
  assert.equal(buat.data.id, 'MLR-DRAFT-1')
  assert.equal(saldo(1), 10000, 'naskah gratis: saldo belum dipotong')

  // Member lain tidak bisa lihat/revise/approve/deduct draft orang lain.
  assert.equal((await panggil('/api/public/muller/faceless/MLR-DRAFT-1', { token: tokenB })).status, 404)
  assert.equal((await panggil('/api/public/muller/faceless/scripts/MLR-DRAFT-1/revise', {
    method: 'POST', token: tokenB, body: { instruction: 'ubah' },
  })).status, 404)
  assert.equal((await panggil('/api/muller/deduct', {
    method: 'POST', token: tokenB, body: { model: 'muller-faceless', script_service: 'faceless', script_id: 'MLR-DRAFT-1' },
  })).status, 404)

  const revisi = await panggil('/api/public/muller/faceless/scripts/MLR-DRAFT-1/revise', {
    method: 'POST', token: tokenA, body: { instruction: 'lebih santai' },
  })
  assert.equal(revisi.status, 200)
  assert.equal(saldo(1), 10000, 'revise gratis: saldo belum dipotong')

  // Approve tanpa deduct ditolak sebelum upstream dipanggil.
  const sebelum = panggilanUpstream.length
  assert.equal((await panggil('/api/public/muller/faceless/scripts/MLR-DRAFT-1/approve', {
    method: 'POST', token: tokenA, body: {},
  })).status, 402)
  assert.equal(panggilanUpstream.length, sebelum)

  const potong = await panggil('/api/muller/deduct', {
    method: 'POST', token: tokenA,
    body: { model: 'muller-faceless', script_service: 'faceless', script_id: 'MLR-DRAFT-1', amount: 1 },
  })
  assert.equal(potong.status, 200)
  assert.equal(potong.data.deducted, 1500, 'harga dari price draft server, bukan angka klien')
  assert.equal(saldo(1), 8500)
  // Deduct ulang idempoten.
  const potongLagi = await panggil('/api/muller/deduct', {
    method: 'POST', token: tokenA, body: { model: 'muller-faceless', script_service: 'faceless', script_id: 'MLR-DRAFT-1' },
  })
  assert.equal(potongLagi.data.usage_id, potong.data.usage_id)
  assert.equal(saldo(1), 8500)

  const approve = await panggil('/api/public/muller/faceless/scripts/MLR-DRAFT-1/approve', {
    method: 'POST', token: tokenA, body: {}, charge: potong.data.usage_id,
  })
  assert.equal(approve.status, 200)

  statusUpstream = 'completed'
  const st = await panggil('/api/public/muller/faceless/MLR-DRAFT-1', { token: tokenA })
  assert.equal(st.data.status, 'completed')
  assert.equal(st.data.video_url, 'https://cdn.x/hasil.mp4')
  assert.equal(saldo(1), 8500)
})

test('approve ditolak upstream <500 → saldo kembali; render failed → saldo kembali', async () => {
  const buat2 = await panggil('/api/public/muller/motion/scripts', {
    method: 'POST', token: tokenA, body: { topic: 'grafik', duration: 60, ai: 'haiku', voice: 'arnold', style: 'grafik' },
  })
  const id2 = buat2.data.id
  const potong2 = await panggil('/api/muller/deduct', {
    method: 'POST', token: tokenA, body: { model: 'muller-motion', script_service: 'motion', script_id: id2 },
  })
  assert.equal(saldo(1), 7000)
  approveDitolak = true
  const tolak = await panggil(`/api/public/muller/motion/scripts/${id2}/approve`, {
    method: 'POST', token: tokenA, body: {}, charge: potong2.data.usage_id,
  })
  assert.equal(tolak.status, 400)
  assert.equal(saldo(1), 8500, 'approve ditolak: refund otomatis')
  approveDitolak = false

  // Deduct ulang draft sama lalu approve diterima, render gagal → refund.
  const potong3 = await panggil('/api/muller/deduct', {
    method: 'POST', token: tokenA, body: { model: 'muller-motion', script_service: 'motion', script_id: id2 },
  })
  assert.equal(saldo(1), 7000)
  assert.equal((await panggil(`/api/public/muller/motion/scripts/${id2}/approve`, {
    method: 'POST', token: tokenA, body: {}, charge: potong3.data.usage_id,
  })).status, 200)
  statusUpstream = 'failed'
  const st = await panggil(`/api/public/muller/motion/${id2}`, { token: tokenA })
  assert.equal(st.data.status, 'failed')
  assert.equal(saldo(1), 8500, 'render gagal: refund wallet')
  // Polling ulang tidak refund dua kali.
  await panggil(`/api/public/muller/motion/${id2}`, { token: tokenA })
  assert.equal(saldo(1), 8500)
})

test('admin Video Faceless: bypass saldo — deduct Rp0, approve langsung API server', async () => {
  // Naskah gratis seperti member.
  const buat = await panggil('/api/public/muller/faceless/scripts', {
    method: 'POST', token: tokenAdmin,
    body: { topic: 'fakta laut dalam', duration: 60, ai: 'haiku', voice: 'arnold', type: 'fakta_unik', media_mode: 'mix' },
  })
  assert.equal(buat.status, 201)
  const idAdmin = buat.data.id

  // Saldo admin nol/tidak ada baris — deduct tetap lolos dengan potongan Rp0.
  const potong = await panggil('/api/muller/deduct', {
    method: 'POST', token: tokenAdmin,
    body: { model: 'muller-faceless', script_service: 'faceless', script_id: idAdmin },
  })
  assert.equal(potong.status, 200, JSON.stringify(potong.data))
  assert.equal(potong.data.deducted, 0)
  assert.equal(potong.data.admin, true)
  assert.equal(saldo(3), 0)

  // Deduct ulang idempoten untuk admin (tiket Rp0) — tidak kena 409 harga berubah.
  const potongLagi = await panggil('/api/muller/deduct', {
    method: 'POST', token: tokenAdmin,
    body: { model: 'muller-faceless', script_service: 'faceless', script_id: idAdmin },
  })
  assert.equal(potongLagi.status, 200, JSON.stringify(potongLagi.data))
  assert.equal(potongLagi.data.usage_id, potong.data.usage_id)

  const approve = await panggil(`/api/public/muller/faceless/scripts/${idAdmin}/approve`, {
    method: 'POST', token: tokenAdmin, body: {}, charge: potong.data.usage_id,
  })
  assert.equal(approve.status, 200, JSON.stringify(approve.data))
  assert.equal(saldo(3), 0, 'admin tidak pernah terpotong saldo')

  statusUpstream = 'completed'
  const st = await panggil(`/api/public/muller/faceless/${idAdmin}`, { token: tokenAdmin })
  assert.equal(st.data.status, 'completed')
  assert.equal(st.data.video_url, 'https://cdn.x/hasil.mp4')
})

test('segel sumber: consuming hanya approve, timeout naskah 180dtk, menu & route terdaftar', () => {
  const relay = readFileSync(new URL('../server/routes/publicMuller.ts', import.meta.url), 'utf8')
  assert.match(relay, /timeoutMs: 180_000/)
  assert.match(relay, /scripts\/\$\{encodeURIComponent\(id\)\}\/approve`,\s*\n?\s*\{ method: 'POST', body: \{\} \}, true/)
  assert.ok(relay.includes('bolehAksesScriptMuller'), 'kepemilikan dicek relay')
  const appTsx = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.ok(appTsx.includes('/generate/faceless') && appTsx.includes('/generate/motion-grafis'))
  const sidebar = readFileSync(new URL('../src/components/layout/Sidebar.tsx', import.meta.url), 'utf8')
  assert.ok(sidebar.includes("href: '/generate/faceless'") && sidebar.includes("href: '/generate/motion-grafis'"))
  const palette = readFileSync(new URL('../src/components/layout/CommandPalette.tsx', import.meta.url), 'utf8')
  assert.ok(palette.includes("route: '/generate/faceless'") && palette.includes("route: '/generate/motion-grafis'"))
  // Bypass admin di klien: saldoKurang tidak boleh memblokir approve admin.
  const halaman = readFileSync(new URL('../src/pages/MullerFacelessMotion.tsx', import.meta.url), 'utf8')
  assert.match(halaman, /saldoKurang = !isAdmin &&/, 'admin dibypass dari gerbang saldo di halaman Faceless/Motion')
})

test.after(() => {
  server.close()
  globalThis.fetch = fetchAsli
})
