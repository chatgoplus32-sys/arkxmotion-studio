/**
 * License System V1 — regresi addendum proteksi existing.
 *
 * Mengunci pemetaan skenario wajib owner:
 *  - Member lama (tanpa baris license_memberships) SELALU lolos guard,
 *    plan/approved/saldo/riwayat tidak berubah (snapshot = fail-open).
 *  - Admin selalu lolos.
 *  - Member baru (MONTHLY_LICENSE) pending/expired -> POST generate 403
 *    LICENSE_INACTIVE; GET, pembayaran lisensi, dan top up tetap lolos.
 *  - Pembayaran lisensi lunas lewat poller VelianPay existing -> lisensi
 *    aktif 30 hari TANPA menyentuh plan/saldo wallet existing.
 *  - Top up wallet existing tetap mengkredit saldo DAN tidak memperpanjang
 *    lisensi (pemindahan tegas dua arah).
 *  - Perpanjangan menambah dari period_end terakhir, bukan reset dari kini.
 *  - Registrasi normal setelah modul aktif terklasifikasi MONTHLY_LICENSE;
 *    registrasi akun add-on (sistem existing) TIDAK terklasifikasi.
 *  - Saklar license_guard_enabled=0 meloloskan semua (rollback instan).
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-secret-license-system'
process.env.PAYGATEME_API_KEY = 'test-only'
process.env.PAYGATEME_BASE_URL = 'https://payget.test'
// Hermetic terhadap .env produksi: kunci QRISGate asli tidak boleh mengubah
// jalur gateway yang diuji file ini.
process.env.QRISGATE_API_KEY = ''
// Paksa jalur VelianPay: .env produksi berisi kunci PayGateMe yang akan
// mengubah bentuk respons dan membuat test ini gagal secara semu.
// requireProPage membaca secret refresh sekali saat impor — tetapkan nilai test
// secara eksplisit supaya .env produksi tidak bocor ke test.
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-license-system'

const { default: db } = await import('../server/db.js')
const { classifyNewUser, getLicenseState, approveLicensePaymentRow, rejectLicensePaymentRow, setLicenseGuardEnabled, approveLifetimeUpgrade, listLifetimeCandidates, getLifetimeFee, setLifetimeFee } = await import('../server/lib/license.js')
const { licenseGuard, isGuardedGenerateRequest } = await import('../server/middleware/licenseGuard.js')
const { requireProPage } = await import('../server/middleware/requireProPage.js')
const { studioEntitlement } = await import('../server/lib/studioAi.js')
const { pollVelianpayPayments } = await import('../server/lib/velianpay.js')
const jwt = (await import('jsonwebtoken')).default

const originalFetch = globalThis.fetch
globalThis.fetch = async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url || ''
  if (String(url).startsWith('http://127.0.0.1')) return originalFetch(input, init)
  return Response.json({ success: true, data: { status: 'paid' } })
}
after(() => { globalThis.fetch = originalFetch; db.close() })

function seedUser(id: number, opt: { role?: string; plan?: string; approved?: number } = {}) {
  db.prepare("INSERT INTO users (id, email, password, name, role, approved, plan) VALUES (?, ?, 'x', ?, ?, ?, ?)")
    .run(id, `license${id}@example.test`, `User ${id}`, opt.role || 'user', opt.approved ?? 1, opt.plan || 'pro')
}

function tokenFor(id: number, role = 'user'): string {
  return jwt.sign({ id, email: `license${id}@example.test`, role }, process.env.JWT_SECRET!, { expiresIn: '15m' })
}

interface GuardResult { passed: boolean; statusCode: number; body: any }
function runGuard(method: string, path: string, token?: string): GuardResult {
  let passed = false
  const req: any = { method, originalUrl: path, url: path, headers: token ? { authorization: `Bearer ${token}` } : {} }
  const res: any = {
    statusCode: 200,
    body: null,
    status(c: number) { this.statusCode = c; return this },
    json(b: any) { this.body = b; return this },
  }
  licenseGuard(req, res, () => { passed = true })
  return { passed, statusCode: res.statusCode, body: res.body }
}

function seedLicensePayment(userId: number, amount = 75000): number {
  const code = 100 + (userId % 800)
  const total = amount + code
  const r = db.prepare(
    "INSERT INTO license_payments (user_id, transaction_type, amount, unique_code, amount_total, status) VALUES (?, 'LICENSE_PAYMENT', ?, ?, ?, 'pending')",
  ).run(userId, amount, code, total)
  const refId = Number(r.lastInsertRowid)
  db.prepare(
    "INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, status) VALUES (?, ?, 'license_payments', ?, ?, ?, ?, ?, 'pending')",
  ).run(`arkx_license_${refId}`, `pg-license-${refId}`, refId, userId, amount, code, total)
  return refId
}

// ── Klasifikasi path guard ──────────────────────────────────────────────────

test('isGuardedGenerateRequest: hanya POST generate yang dijaga', () => {
  assert.equal(isGuardedGenerateRequest('POST', '/api/public/nexabot/generate'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/public/seavi/motion-control'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/nexabot/deduct'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/kie-wallet/deduct'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/tts'), true)
  assert.equal(isGuardedGenerateRequest('POST', '/api/generation-jobs'), true)
  assert.equal(isGuardedGenerateRequest('GET', '/api/public/nexabot/generate'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/license/payment'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/nexabot/topup'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/nexabot/refund'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/public/velianpay/webhook'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/auth/login'), false)
  assert.equal(isGuardedGenerateRequest('POST', '/api/payments/qris/recreate'), false)
})

// ── Member existing & admin: tidak pernah terkunci ─────────────────────────

test('member existing (tanpa baris lisensi) lolos guard & status EXISTING aktif', () => {
  seedUser(910001, { plan: 'pro', approved: 1 })
  const state = getLicenseState(910001)
  assert.equal(state.kind, 'EXISTING')
  assert.equal(state.isActive, true)
  const r = runGuard('POST', '/api/public/nexabot/generate', tokenFor(910001))
  assert.equal(r.passed, true, 'member lama tidak boleh terblokir guard lisensi baru')
})

test('admin selalu lolos guard', () => {
  seedUser(910004, { role: 'admin', plan: 'pro' })
  const r = runGuard('POST', '/api/public/nexabot/generate', tokenFor(910004, 'admin'))
  assert.equal(r.passed, true)
})

test('request tanpa token / token tidak sah diteruskan persis seperti semula', () => {
  const noToken = runGuard('POST', '/api/public/nexabot/generate')
  assert.equal(noToken.passed, true)
  const bad = runGuard('POST', '/api/public/nexabot/generate', 'bukan-token-sah')
  assert.equal(bad.passed, true)
})

// ── Member baru pending: generate terkunci, baca & bayar tetap jalan ───────

test('member baru PENDING_PAYMENT: POST generate 403, GET & bayar lolos', () => {
  seedUser(910003, { plan: 'pro', approved: 1 })
  classifyNewUser(910003)
  const state = getLicenseState(910003)
  assert.equal(state.kind, 'MONTHLY_LICENSE')
  assert.equal(state.status, 'PENDING_PAYMENT')
  assert.equal(state.isActive, false)

  const post = runGuard('POST', '/api/nexabot/deduct', tokenFor(910003))
  assert.equal(post.passed, false)
  assert.equal(post.statusCode, 403)
  assert.equal(post.body?.code, 'LICENSE_INACTIVE')

  assert.equal(runGuard('GET', '/api/public/nexabot/jobs/abc', tokenFor(910003)).passed, true, 'baca status tetap jalan')
  assert.equal(runGuard('POST', '/api/license/payment', tokenFor(910003)).passed, true, 'bayar lisensi tetap jalan')
  assert.equal(runGuard('POST', '/api/nexabot/topup', tokenFor(910003)).passed, true, 'top up tetap jalan')
})

// ── Saklar rollback ─────────────────────────────────────────────────────────

test('license_guard_enabled=0 meloloskan member baru pending (rollback)', () => {
  try {
    setLicenseGuardEnabled(false)
    assert.equal(runGuard('POST', '/api/nexabot/deduct', tokenFor(910003)).passed, true)
  } finally {
    setLicenseGuardEnabled(true)
  }
  assert.equal(runGuard('POST', '/api/nexabot/deduct', tokenFor(910003)).passed, false, 'guard aktif kembali setelah saklar dinyalakan')
})

// ── Pembayaran lunas: aktif otomatis, existing tidak tersentuh ─────────────

test('PayGateMe lunas -> lisensi aktif 30 hari; plan utuh, saldo hanya bertambah bonus member baru', async () => {
  // Saldo wallet existing member baru (dari top up lama) harus utuh.
  db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 5000)').run(910003)
  const planBefore = (db.prepare('SELECT plan, approved FROM users WHERE id = 910003').get() as any)

  const refId = seedLicensePayment(910003)
  const poll = await pollVelianpayPayments()
  assert.ok(poll.paid >= 1)

  const pay = db.prepare('SELECT status, period_end FROM license_payments WHERE id = ?').get(refId) as any
  assert.equal(pay.status, 'approved')
  assert.ok(pay.period_end)

  const state = getLicenseState(910003)
  assert.equal(state.status, 'ACTIVE')
  assert.equal(state.isActive, true)

  const planAfter = (db.prepare('SELECT plan, approved FROM users WHERE id = 910003').get() as any)
  assert.deepEqual(planAfter, planBefore, 'users.plan/approved tidak boleh berubah oleh lisensi')
  const bal = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = 910003').get() as any
  assert.equal(bal.balance, 5000 + 3000, 'saldo hanya bertambah bonus member baru Rp3.000, bukan nominal lisensi')
  const joinRows = db.prepare('SELECT COUNT(*) AS n FROM membership_payments WHERE user_id = 910003').get() as any
  assert.equal(joinRows.n, 0, 'tidak ada transaksi join yang dibuat lisensi')

  // Sesudah aktif, generate lolos lagi.
  assert.equal(runGuard('POST', '/api/nexabot/deduct', tokenFor(910003)).passed, true)
})

test('approve kedua kali tidak memperpanjang dua kali', () => {
  const before = getLicenseState(910003)
  const approved = db.prepare("SELECT id FROM license_payments WHERE user_id = 910003 AND status = 'approved' ORDER BY id DESC LIMIT 1").get() as { id: number }
  const again = approveLicensePaymentRow(approved.id, 'manual-admin')
  assert.equal(again.ok, false)
  assert.equal(again.reason, 'sudah_approve')
  assert.equal(getLicenseState(910003).periodEnd, before.periodEnd, 'masa aktif tidak berubah oleh approve ganda')
})

// ── Top up existing tetap normal & tidak memperpanjang lisensi ─────────────

test('top up wallet lunas: saldo naik, masa lisensi TIDAK berubah', async () => {
  const licBefore = getLicenseState(910003)
  const amount = 50000
  const code = 321
  const total = amount + code
  const r = db.prepare(
    "INSERT INTO nexabot_topup (user_id, amount, kind, status, amount_total, unique_code) VALUES (?, ?, 'balance', 'pending', ?, ?)",
  ).run(910003, amount, total, code)
  const topupId = Number(r.lastInsertRowid)
  db.prepare(
    "INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, status) VALUES (?, ?, 'nexabot_topup', ?, ?, ?, ?, ?, 'pending')",
  ).run(`arkx_nexabot_${topupId}_license_test`, `pg-nexabot-${topupId}`, topupId, 910003, amount, code, total)

  const poll = await pollVelianpayPayments()
  assert.ok(poll.paid >= 1)
  const topup = db.prepare('SELECT status FROM nexabot_topup WHERE id = ?').get(topupId) as any
  assert.equal(topup.status, 'approved', 'top up existing tetap auto-approve')
  const bal = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = 910003').get() as any
  assert.equal(bal.balance, 5000 + 3000 + total, 'saldo bertambah persis seperti sistem existing (termasuk bonus member baru sebelumnya)')
  const licAfter = getLicenseState(910003)
  assert.equal(licAfter.periodEnd, licBefore.periodEnd, 'top up TIDAK boleh memperpanjang lisensi')
})

// ── Perpanjangan & expired ──────────────────────────────────────────────────

test('perpanjang saat masih aktif menambah 30 hari dari period_end terakhir', () => {
  const before = getLicenseState(910003)
  const r = db.prepare(
    "INSERT INTO license_payments (user_id, transaction_type, amount, amount_total, status) VALUES (?, 'LICENSE_PAYMENT', 75000, 75137, 'pending')",
  ).run(910003)
  const res = approveLicensePaymentRow(Number(r.lastInsertRowid), 'velianpay', 75137)
  assert.equal(res.ok, true)
  const after = getLicenseState(910003)
  const diffDays = (new Date(after.periodEnd!).getTime() - new Date(before.periodEnd!).getTime()) / 86400000
  assert.ok(Math.abs(diffDays - 30) < 0.01, `perpanjangan harus +30 hari dari expiry lama (dapat ${diffDays})`)
})

test('lisensi berakhir (period_end lampau): status EXPIRED & generate terkunci', () => {
  db.prepare("UPDATE license_memberships SET period_end = datetime('now', '-1 day') WHERE user_id = 910003").run()
  const state = getLicenseState(910003)
  assert.equal(state.status, 'EXPIRED')
  assert.equal(state.isActive, false)
  const post = runGuard('POST', '/api/public/seavi/motion-control', tokenFor(910003))
  assert.equal(post.passed, false)
  assert.equal(post.statusCode, 403)
  // Member existing tetap lolos walau member baru terkunci.
  assert.equal(runGuard('POST', '/api/public/seavi/motion-control', tokenFor(910001)).passed, true)
})

test('pembayaran lunas setelah expired mengaktifkan kembali dari sekarang', () => {
  const r = db.prepare(
    "INSERT INTO license_payments (user_id, transaction_type, amount, amount_total, status) VALUES (?, 'LICENSE_PAYMENT', 75000, 75222, 'pending')",
  ).run(910003)
  const res = approveLicensePaymentRow(Number(r.lastInsertRowid), 'velianpay', 75222)
  assert.equal(res.ok, true)
  const state = getLicenseState(910003)
  assert.equal(state.isActive, true)
  const daysLeft = (new Date(state.periodEnd!).getTime() - Date.now()) / 86400000
  assert.ok(daysLeft > 29 && daysLeft <= 30, `masa aktif baru ~30 hari (dapat ${daysLeft.toFixed(2)})`)
})

test('reject: pembayaran pending ditolak, lisensi tidak aktif', () => {
  seedUser(910005, { plan: 'free', approved: 1 })
  classifyNewUser(910005)
  const r = db.prepare(
    "INSERT INTO license_payments (user_id, transaction_type, amount, status) VALUES (?, 'LICENSE_PAYMENT', 75000, 'pending')",
  ).run(910005)
  const res = rejectLicensePaymentRow(Number(r.lastInsertRowid), 'bukti tidak terbaca')
  assert.equal(res.ok, true)
  assert.equal(getLicenseState(910005).isActive, false)
})

// ── Registrasi: klasifikasi otomatis & jalur existing add-on aman ───────────

test('registrasi normal baru terklasifikasi MONTHLY_LICENSE; alur join existing utuh', async () => {
  const express = (await import('express')).default
  const { default: authRoutes } = await import('../server/routes/auth.js')
  const app = express()
  app.use(express.json())
  app.use('/api/auth', authRoutes)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const port = (server.address() as any).port
  try {
    const res = await originalFetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'barulicense@test.dev', password: 'password-kuat-12', name: 'Member Baru' }),
    })
    assert.equal(res.status, 201)
    const body = await res.json()
    assert.equal(body.needsApproval, true, 'alur join existing (menunggu pembayaran membership) tidak berubah')
    const user = db.prepare('SELECT id, approved, plan FROM users WHERE email = ?').get('barulicense@test.dev') as any
    assert.ok(user, 'user terdaftar dengan email ternormalisasi existing')
    assert.equal(user.approved, 0)
    assert.equal(user.plan, 'free')
    const state = getLicenseState(user.id)
    assert.equal(state.kind, 'MONTHLY_LICENSE')
    assert.equal(state.status, 'PENDING_PAYMENT')

    // Akun add-on existing: langsung Pro tertaut, TANPA klasifikasi lisensi.
    seedUser(910010, { plan: 'pro', approved: 1 })
    db.prepare(
      "INSERT INTO account_addon_payments (user_id, amount, status, accounts, period_start, period_end) VALUES (?, 100000, 'approved', ?, datetime('now', '-1 day'), datetime('now', '+29 days'))",
    ).run(910010, JSON.stringify([{ email: 'addonlicense@test.dev', password: 'x' }]))
    const res2 = await originalFetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'addonlicense@test.dev', password: 'password-kuat-12', name: 'Akun AddOn' }),
    })
    assert.equal(res2.status, 201)
    const addonUser = db.prepare('SELECT id, plan, approved FROM users WHERE email = ?').get('addonlicense@test.dev') as any
    assert.equal(addonUser.plan, 'pro', 'jalur add-on existing tetap langsung Pro')
    assert.equal(addonUser.approved, 1)
    assert.equal(getLicenseState(addonUser.id).kind, 'EXISTING', 'akun add-on existing tidak boleh diklasifikasi lisensi')
  } finally {
    server.close()
    ;(server as any).closeAllConnections?.()
  }
})

// ── Expired benar-benar mengunci semua pintu, bukan cuma API generate ──────

function makeExpiredMember(id: number) {
  seedUser(id, { plan: 'pro', approved: 1 })
  classifyNewUser(id)
  db.prepare("UPDATE license_memberships SET status = 'ACTIVE', period_end = datetime('now', '-1 day') WHERE user_id = ?").run(id)
  return id
}

test('expired: /auth/me & /auth/login mengirim status lisensi ke klien', async () => {
  const id = 930001
  makeExpiredMember(id)
  const state = getLicenseState(id)
  assert.equal(state.status, 'EXPIRED')
  assert.equal(state.isActive, false)

  const { default: authRoutes } = await import('../server/routes/auth.js')
  const express = (await import('express')).default
  const app = express()
  app.use(express.json())
  app.use('/api/auth', authRoutes)
  const srv = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => srv.once('listening', () => resolve()))
  const port = (srv.address() as any).port
  try {
    const me = await originalFetch(`http://127.0.0.1:${port}/api/auth/me`, { headers: { Authorization: `Bearer ${tokenFor(id)}` } })
    const data = await me.json() as any
    assert.equal(me.status, 200)
    assert.equal(data.user.plan, 'pro', 'plan lama tidak diubah modul lisensi')
    assert.equal(data.user.license.kind, 'MONTHLY_LICENSE')
    assert.equal(data.user.license.isActive, false, 'klien harus tahu lisensi sudah habis agar UI terkunci')
    assert.equal(data.user.license.status, 'EXPIRED')

    const bcrypt = (await import('bcryptjs')).default
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await bcrypt.hash('x', 10), id)
    const login = await originalFetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `license${id}@example.test`, password: 'x' }),
    })
    assert.equal(login.status, 200)
    const loginData = await login.json() as any
    assert.equal(loginData.user.license.isActive, false)
  } finally {
    srv.close()
    ;(srv as any).closeAllConnections?.()
  }
})

test('expired: gerbang halaman studio menolak dengan halaman perpanjang', () => {
  const id = 930002
  makeExpiredMember(id)
  const refresh = jwt.sign({ id, role: 'user', kind: 'refresh' }, process.env.JWT_REFRESH_SECRET!, { expiresIn: '7d' })
  db.prepare('UPDATE users SET refresh_token = ? WHERE id = ?').run(refresh, id)
  let statusCode = 0
  let body = ''
  const req: any = { headers: { cookie: `arkx_session=${refresh}` }, originalUrl: '/studio/index.html' }
  const res: any = {
    status(c: number) { statusCode = c; return this },
    set() { return this },
    send(html: string) { body = html; return this },
    redirect() { return this },
  }
  requireProPage(req, res, () => { statusCode = 200 })
  assert.equal(statusCode, 403, 'halaman studio statis harus terkunci')
  assert.match(body, /Lisensi bulanan berakhir/)
  assert.match(body, /\/license/)

  // Member existing dengan plan pro tetap lolos (tidak terkena aturan lisensi).
  const existing = 930003
  seedUser(existing, { plan: 'pro', approved: 1 })
  const tok2 = jwt.sign({ id: existing, role: 'user', kind: 'refresh' }, process.env.JWT_REFRESH_SECRET!, { expiresIn: '7d' })
  db.prepare('UPDATE users SET refresh_token = ? WHERE id = ?').run(tok2, existing)
  let passed = false
  requireProPage(
    { headers: { cookie: `arkx_session=${tok2}` }, originalUrl: '/studio/' } as any,
    { status() { return this }, set() { return this }, send() { return this }, redirect() { return this } } as any,
    () => { passed = true },
  )
  assert.equal(passed, true, 'member existing tidak boleh terkena guard lisensi')
})

test('expired: studioEntitlement menolak walau plan masih pro', () => {
  const id = 930004
  makeExpiredMember(id)
  const ent = studioEntitlement(id)
  assert.equal(ent.ok, false)
  assert.equal(ent.reason, 'license')
})

// ── Upgrade Lifetime manual (pilihan admin, bayar manual ke admin) ───────────

test('upgrade lifetime: MONTHLY_LICENSE berubah jadi LIFETIME selamanya + tercatat', () => {
  setLifetimeFee(250000)
  const uid = 940001
  seedUser(uid, { plan: 'pro', approved: 1 })
  classifyNewUser(uid)
  assert.equal(approveLicensePaymentRow(seedLicensePayment(uid), 'manual').ok, true)
  assert.equal(getLicenseState(uid).kind, 'MONTHLY_LICENSE')

  const adminActor = 940010
  seedUser(adminActor, { role: 'admin', plan: 'pro' })

  const r = approveLifetimeUpgrade(uid, adminActor, {})
  assert.equal(r.ok, true)
  assert.equal(r.amount, 250000)

  const state = getLicenseState(uid)
  assert.equal(state.kind, 'LIFETIME')
  assert.equal(state.isActive, true)
  assert.equal(state.periodEnd, null)

  const audit = db.prepare('SELECT * FROM lifetime_upgrades WHERE user_id = ?').get(uid) as
    | { amount: number; admin_id: number }
    | undefined
  assert.ok(audit, 'upgrade wajib tercatat di lifetime_upgrades')
  assert.equal(audit.amount, 250000)
  assert.equal(audit.admin_id, adminActor)

  // Approve kedua ditolak — tidak ada upgrade ganda.
  const again = approveLifetimeUpgrade(uid, adminActor, {})
  assert.equal(again.ok, false)
  assert.equal(again.reason, 'sudah_lifetime')
})

test('upgrade lifetime: member existing & admin ditolak; kandidat hanya MONTHLY_LICENSE', () => {
  const existingId = 940002
  seedUser(existingId, { plan: 'pro', approved: 1 })
  assert.equal(approveLifetimeUpgrade(existingId, 1, {}).ok, false)

  const adminId = 940003
  seedUser(adminId, { role: 'admin', plan: 'pro' })
  classifyNewUser(adminId)
  const adminAttempt = approveLifetimeUpgrade(adminId, 1, {})
  assert.equal(adminAttempt.ok, false)
  assert.equal(adminAttempt.reason, 'admin_dikecualikan')

  const monthlyId = 940004
  seedUser(monthlyId, { plan: 'pro', approved: 1 })
  classifyNewUser(monthlyId)
  const candidates = listLifetimeCandidates(`license${monthlyId}@`)
  assert.equal(candidates.some((c) => c.userId === monthlyId), true)
  assert.equal(candidates.some((c) => c.userId === existingId), false)
})

test('harga lifetime: default Rp250.000 dan bisa diubah', () => {
  setLifetimeFee(300000)
  assert.equal(getLifetimeFee(), 300000)
  setLifetimeFee(250000)
  assert.equal(getLifetimeFee(), 250000)
})
