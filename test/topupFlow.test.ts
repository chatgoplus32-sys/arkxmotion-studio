// ─── Alur top up: QRIS auto-approve + penutupan top up RunningHub ──────────
//   1. Top up RunningHub DITUTUP: POST /topup → 410, tidak ada baris baru;
//      jalur manual provider-topup juga menolak runninghub (410). Saldo,
//      riwayat, /deduct & /refund tetap jalan (GET /balance 200).
//   2. Tombol cek manual member DIHAPUS (James, 2026-12-05): tidak ada lagi
//      POST /api/payments/check-mine maupun komponen PaidCheckButton —
//      alurnya murni scan QRIS lalu tunggu auto-approve (webhook VelianPay
//      + poller server + auto-refresh halaman tiap 8 detik). Segel di bawah
//      mengunci penghapusan itu.
//   3. Segel statis: RunningHub tidak ada lagi di daftar top up member
//      (SaldoLayanan, MANUAL_PROVIDERS, halaman top up), halaman
//      /topup/runninghub menampilkan pengumuman penutupan, dan tidak ada
//      lagi pesan "waiting admin approval" di respons top up dompet.
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-topup-flow.db')

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
const JWT_SECRET = 'test-secret-topup-flow'
process.env.JWT_SECRET = JWT_SECRET
process.env.PAYGATEME_API_KEY = 'test-only'
process.env.PAYGATEME_BASE_URL = 'https://payget.test'
// Hermetic terhadap .env produksi: kunci QRISGate asli tidak boleh mengubah
// jalur gateway yang diuji file ini.
process.env.QRISGATE_API_KEY = ''

const db = (await import('../server/db.js')).default as any
const runninghubWalletRoutes = (await import('../server/routes/runninghubWallet.js')).default
const providerTopupRoutes = (await import('../server/routes/providerTopup.js')).default
const paymentsRoutes = (await import('../server/routes/payments.js')).default

// PayGateMe palsu: create mengembalikan payment + pay_amount berkode,
// status selalu "lunas"; panggilan HTTP ke server lokal diteruskan asli.
const originalFetch = globalThis.fetch
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(typeof input === 'string' ? input : input?.url || '')
  if (url.startsWith('http://127.0.0.1')) return originalFetch(input, init)
  if (init?.method === 'POST') {
    const body = JSON.parse(String(init.body || '{}'))
    return Response.json({ data: { id: 'pg-topupflow', pay_amount: Number(body.amount || 0) + 137, qris: '000201010212' } })
  }
  return Response.json({ data: { status: 'paid' } })
}) as typeof fetch

const userToken = (id: number) =>
  jwt.sign({ id, email: `user${id}@test.local`, role: 'user' }, JWT_SECRET)

const app = express()
app.use(express.json())
app.use('/api/runninghub-wallet', runninghubWalletRoutes)
app.use('/api/provider-topup', providerTopupRoutes)
app.use('/api/payments', paymentsRoutes)

let server: ReturnType<typeof app.listen>
let base = ''

before(async () => {
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  for (const id of [1, 2, 3]) {
    db.prepare(
      "INSERT INTO users (id, email, password, name, role, approved) VALUES (?, ?, 'x', ?, 'user', 1)",
    ).run(id, `user${id}@test.local`, `User ${id}`)
  }
})

beforeEach(() => {
  for (const t of [
    'runninghub_topup',
    'runninghub_balance',
    'velianpay_payment',
    'provider_topup_request',
    'payment_verify_log',
    'notifications',
  ]) {
    db.prepare(`DELETE FROM ${t}`).run()
  }
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  globalThis.fetch = originalFetch
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

async function api(method: string, pathName: string, opts: { body?: unknown; token?: string } = {}) {
  const res = await fetch(`${base}${pathName}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, body: await res.json().catch(() => ({})) }
}

// ── Penutupan top up RunningHub ─────────────────────────────────────────────

test('POST /api/runninghub-wallet/topup ditolak 410 dan tidak membuat baris baru', async () => {
  const res = await api('POST', '/api/runninghub-wallet/topup', {
    token: userToken(1),
    body: { amount: 25000 },
  })
  assert.equal(res.status, 410, JSON.stringify(res.body))
  assert.match(String(res.body.error || ''), /dihentikan sementara/i)
  assert.match(String(res.body.error || ''), /Kie AI/i)
  const rows = db.prepare('SELECT COUNT(*) AS n FROM runninghub_topup').get() as { n: number }
  assert.equal(rows.n, 0)
})

test('saldo & riwayat RunningHub tetap bisa dibaca setelah penutupan top up', async () => {
  db.prepare('INSERT INTO runninghub_balance (user_id, balance) VALUES (?, ?)').run(1, 40000)
  const bal = await api('GET', '/api/runninghub-wallet/balance', { token: userToken(1) })
  assert.equal(bal.status, 200)
  assert.equal(bal.body.balance, 40000)
  const mine = await api('GET', '/api/runninghub-wallet/topups/mine', { token: userToken(1) })
  assert.equal(mine.status, 200)
  assert.deepEqual(mine.body.topups, [])
})

test('jalur manual provider-topup juga menolak runninghub (410), roboneo tetap jalan', async () => {
  const rh = await api('POST', '/api/provider-topup/request', {
    token: userToken(1),
    body: { provider: 'runninghub', amount: 50000 },
  })
  assert.equal(rh.status, 410, JSON.stringify(rh.body))
  assert.match(String(rh.body.error || ''), /dihentikan sementara/i)

  const ok = await api('POST', '/api/provider-topup/request', {
    token: userToken(1),
    body: { provider: 'roboneo', amount: 50000, note: 'tes' },
  })
  assert.equal(ok.status, 201, JSON.stringify(ok.body))
  assert.equal(ok.body.request.provider, 'roboneo')
})

// ── Segel statis: RunningHub hilang dari alur top up member ────────────────

const ROOT = path.join(__dirname, '..')
function src(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

test('MANUAL_PROVIDERS tidak lagi berisi runninghub', async () => {
  const { MANUAL_PROVIDERS } = await import('../src/lib/manualTopup.js')
  assert.ok(!MANUAL_PROVIDERS.some((p: { key: string }) => p.key === 'runninghub'))
})

test('SaldoLayanan tidak lagi menampilkan kartu top up RunningHub', () => {
  const s = src('src/pages/SaldoLayanan.tsx')
  assert.ok(!s.includes("key: 'runninghub'"), 'kartu runninghub masih ada di SERVICES')
  assert.ok(!s.includes('/topup/runninghub'), 'link top up runninghub masih ada di SaldoLayanan')
  assert.ok(s.includes('Top up RunningHub dihentikan sementara'), 'banner penutupan tidak ada')
  assert.ok(s.includes('/topup/kie'), 'banner harus mengarahkan ke top up Kie AI')
})

test('halaman /topup/runninghub menampilkan pengumuman penutupan, bukan form top up', () => {
  const s = src('src/pages/RunningHubTopup.tsx')
  assert.ok(s.includes('Dihentikan Sementara'))
  assert.ok(s.includes('/topup/kie'))
  assert.ok(!s.includes('Pilih Nominal Top Up'), 'form top up masih ada di halaman RunningHub')
  assert.ok(!s.includes("fetch(`${API}/topup`"), 'halaman masih memanggil POST topup')
})

test('tidak ada lagi pesan "waiting admin approval" di respons top up dompet', () => {
  const dir = path.join(ROOT, 'server', 'routes')
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('Wallet.ts') && name !== 'createpulse.ts') continue
    const s = fs.readFileSync(path.join(dir, name), 'utf8')
    assert.ok(
      !s.includes('Topup request submitted, waiting admin approval'),
      `${name} masih bilang menunggu approval admin padahal auto-approve`,
    )
  }
})

test('tidak ada lagi tombol cek pembayaran member (PaidCheckButton / check-mine)', () => {
  for (const f of [
    'NexaBotTopup',
    'SeaviTopup',
    'PosBotTopup',
    'KieTopup',
    'DirghiTopup',
    'ClipperTopup',
    'CreatePulseTopup',
    'MuseTopup',
  ]) {
    const s = src(`src/pages/${f}.tsx`)
    assert.ok(!s.includes('PaidCheckButton'), `${f} masih memakai PaidCheckButton`)
  }
  assert.ok(!src('src/components/QrisPayment.tsx').includes('PaidCheckButton'), 'PaidCheckButton masih ada di QrisPayment.tsx')
  assert.ok(!src('src/components/QrisPayment.tsx').includes('check-mine'), 'QrisPayment.tsx masih merujuk check-mine')
  assert.ok(!src('server/routes/payments.ts').includes('check-mine'), 'endpoint check-mine masih ada di server/routes/payments.ts')
  assert.ok(!src('server/routes/payments.ts').includes('CHECK_MINE_THROTTLE_MS'), 'throttle check-mine masih ada')
  // Petunjuk auto-approve tetap ada: member cukup scan QRIS lalu menunggu.
  const kie = src('src/pages/KieTopup.tsx')
  assert.ok(kie.includes('Verifikasi berjalan otomatis'), 'petunjuk auto-approve hilang dari KieTopup')
})

test('tidak ada lagi tombol "Sudah Bayar" di pay step — lunas pindah otomatis ke confirm', () => {
  for (const f of [
    'SeaviTopup',
    'PosBotTopup',
    'KieTopup',
    'DirghiTopup',
    'ClipperTopup',
    'CreatePulseTopup',
  ]) {
    const s = src(`src/pages/${f}.tsx`)
    assert.ok(!s.includes('handleConfirmTransfer'), `${f} masih memakai handleConfirmTransfer`)
    assert.ok(!s.includes('Sudah Bayar'), `${f} masih menampilkan tombol "Sudah Bayar" di pay step`)
    // Begitu polling melihat baris approved, halaman pindah sendiri ke confirm.
    assert.ok(s.includes("if (lunas && step === 'pay') setStep('confirm')"), `${f} tidak punya transisi otomatis pay → confirm saat lunas`)
    // Tombol "Kembali" (navigasi) dan layar confirm tetap ada.
    assert.ok(s.includes('Kembali'), `${f} kehilangan tombol Kembali`)
    assert.ok(s.includes("step === 'confirm'"), `${f} kehilangan layar confirm`)
  }
  // NexaBot & Muse memang tidak pernah punya tombol ini: submit langsung ke
  // confirm (NexaBot) atau pay step hanya berisi Kembali (Muse).
  assert.ok(!src('src/pages/NexaBotTopup.tsx').includes('Sudah Bayar'), 'NexaBotTopup menampilkan "Sudah Bayar"')
  assert.ok(!src('src/pages/MuseTopup.tsx').includes('Sudah Bayar'), 'MuseTopup menampilkan "Sudah Bayar"')
  // Alur lain yang sengaja dipertahankan: konfirmasi manual UpgradePro.
  assert.ok(src('src/pages/UpgradePro.tsx').includes('Kirim Konfirmasi'), 'tombol konfirmasi UpgradePro ikut terhapus')
})

test('NexaBotTopup: submit Premium Credit memakai segmen URL premium-topup yang benar', () => {
  // Kasus nyata 20 Des 2026: mode internal 'premium' dipakai langsung sebagai
  // segmen URL → POST /api/nexabot/premium 404 → member melihat "Network error".
  const s = src('src/pages/NexaBotTopup.tsx')
  assert.ok(s.includes("'premium-topup'"), 'mode submit premium harus premium-topup')
  assert.ok(s.includes("mode === 'premium' ? 'premium-topup'"), 'tombol bayar harus memetakan mode premium ke endpoint premium-topup')
  assert.ok(!s.includes("mode === 'premium' ? 'premium' :"), 'segmen URL lama /premium (404) tidak boleh kembali')
})
