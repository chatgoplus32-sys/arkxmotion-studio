// Task 7 — wallet atomik, reservasi saat dispatch, dan atribusi session.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-wallet-atomic.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.NEXABOT_SESSION_ENCRYPTION_KEY = 'kunci-uji-32-byte-yang-cukup-panjang!!'
process.env.JWT_SECRET = 'test-secret-wallet-atomic'
process.env.NEXABOT_BASE = 'https://nexabot.id'

const db = (await import('../server/db.js')).default as any
const { SESSION_IDS, upsertSession, setHealth } = await import('../server/lib/nexabotSessionManager.js')
const queue = await import('../server/lib/nexabotGlobalQueue.js')
const router = await import('../server/lib/nexabotMultiSessionRouter.js')
const { reserveChargeForJob, RESERVATION_TTL_MS } = await import('../server/lib/nexabotChargeTicket.js')
const { refundChargeForJob, potongSaldoNexabotServer, serverPremiumUpstream, _resetServerPremiumCacheForTest } = await import('../server/routes/nexabotWallet.js')
const { recordUpstreamUsage } = await import('../server/lib/nexabotUpstreamUsage.js')

const USER = 1
const COOKIE = 'session=wallet-cookie; theme=dark'
db.prepare("INSERT INTO users (id, email, password, name, role, approved) VALUES (?, 'member@test.local', 'x', 'Member', 'user', 1)").run(USER)
db.prepare('INSERT INTO nexabot_balance (user_id, balance) VALUES (?, 1000)').run(USER)
for (const id of SESSION_IDS) {
  upsertSession({ id, label: id, authenticationType: 'cookie', secret: `session=${id}; theme=dark` })
  setHealth(id, 'VALID')
}

const balance = () => (db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(USER) as { balance: number }).balance
const usageCount = () => (db.prepare('SELECT COUNT(*) AS n FROM nexabot_usage WHERE user_id = ?').get(USER) as { n: number }).n

const originalFetch = globalThis.fetch
let upstream: () => Response = () => new Response('{"job_id":"up-w1"}', { status: 200 })
globalThis.fetch = async () => upstream()

after(() => {
  globalThis.fetch = originalFetch
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

test('enqueue tidak memotong saldo', () => {
  queue.enqueue({ userId: USER, model: 'omni_flash', idempotencyKey: 'wallet-enqueue', payload: { prompt: 'x' } })
  assert.equal(balance(), 1000)
  assert.equal(usageCount(), 0)
})

test('dispatch memotong tepat sekali dan mencatat reservasi', async () => {
  assert.equal(await router.routeNextJob(), true)
  assert.equal(balance(), 850)
  assert.equal(usageCount(), 1)
  const job = queue.listByUser(USER)[0]
  assert.equal(job.queueStatus, 'PROCESSING')
  assert.equal(job.creditsReserved, 150)
  const ticket = db.prepare('SELECT state, job_id FROM nexabot_charge_ticket WHERE usage_id = (SELECT id FROM nexabot_usage LIMIT 1)').get() as any
  assert.equal(ticket.state, 'consumed')
  assert.equal(String(ticket.job_id), 'up-w1')
})

test('reservasi kedaluwarsa dilepas lalu diulang dengan usage_id sama tanpa potongan baru', () => {
  const usage = db.prepare('SELECT id FROM nexabot_usage LIMIT 1').get() as { id: number }
  db.prepare("UPDATE nexabot_charge_ticket SET state = 'reserved', updated_at = ? WHERE usage_id = ?").run(Date.now() - RESERVATION_TTL_MS - 1000, usage.id)
  const result = reserveChargeForJob(USER, usage.id, 12345)
  assert.equal(result.ok, true, result.error)
  assert.equal(balance(), 850, 'tidak ada potongan baru')
  assert.equal(usageCount(), 1, 'tidak ada usage baru')
  const ticket = db.prepare('SELECT job_id FROM nexabot_charge_ticket WHERE usage_id = ?').get(usage.id) as any
  assert.equal(String(ticket.job_id), '12345')
})

test('refund dua kali hanya mengkredit sekali', () => {
  const usage = db.prepare('SELECT id FROM nexabot_usage LIMIT 1').get() as { id: number }
  assert.equal(refundChargeForJob(usage.id).ok, true)
  assert.equal(balance(), 1000)
  refundChargeForJob(usage.id)
  assert.equal(balance(), 1000, 'refund kedua tidak menambah saldo')
})

test('submit yang jelas ditolak me-refund saldo dan menandai job gagal', async () => {
  upstream = () => new Response('{"error":"bad request"}', { status: 400 })
  const before = balance()
  const { jobId } = queue.enqueue({ userId: USER, model: 'omni_flash', idempotencyKey: 'wallet-reject', payload: { prompt: 'y' } })
  assert.equal(await router.routeNextJob(), false)
  assert.equal(balance(), before, 'saldo kembali setelah submit ditolak')
  const job = queue.getJob(jobId)!
  assert.equal(job.queueStatus, 'FAILED')
  const lastUsage = db.prepare('SELECT status FROM nexabot_usage ORDER BY id DESC LIMIT 1').get() as any
  assert.equal(lastUsage.status, 'refunded')
})

test('kegagalan DB di tengah potong saldo tidak menyisakan saldo terpotong tanpa usage', () => {
  db.exec("CREATE TRIGGER fail_usage BEFORE INSERT ON nexabot_usage BEGIN SELECT RAISE(ABORT, 'boom'); END")
  const before = balance()
  const countBefore = usageCount()
  assert.throws(() => potongSaldoNexabotServer(USER, 'omni_flash'))
  db.exec('DROP TRIGGER fail_usage')
  assert.equal(balance(), before, 'UPDATE balance harus ikut di-rollback')
  assert.equal(usageCount(), countBefore)
})

test('status PROCESSING berulang tidak memotong saldo lagi', () => {
  const job = queue.listByUser(USER).find((j) => j.queueStatus === 'PROCESSING')!
  const before = balance()
  queue.markState(job.id, 'PROCESSING', { providerJobId: job.providerJobId })
  queue.markState(job.id, 'PROCESSING', { providerJobId: job.providerJobId })
  assert.equal(balance(), before)
})

test('member Unlimited tidak dipotong tapi job tetap diproses orchestrator', async () => {
  db.prepare("UPDATE nexabot_global_job SET queue_status = 'CANCELLED' WHERE queue_status = 'QUEUED'").run()
  db.prepare('UPDATE nexabot_session_lock SET lock_token = NULL, job_id = NULL, lease_until = NULL, heartbeat_at = NULL').run()
  db.prepare(`INSERT INTO nexabot_topup (user_id, amount, kind, days, package_slug, status, started_at, expires_at)
              VALUES (?, 35000, 'unlimited', 7, 'unlimited_weekly', 'approved', datetime('now'), datetime('now', '+7 days'))`).run(USER)
  const sebelum = balance()
  const potong = potongSaldoNexabotServer(USER, 'omni_flash')
  assert.equal(potong.ok, true)
  assert.equal((potong as any).hasil.deducted, 0, 'paket Unlimited → Rp 0')
  assert.equal((potong as any).hasil.unlimited, true)
  assert.equal(balance(), sebelum, 'saldo tidak berubah')
  const usageId = (potong as any).hasil.usageId
  upstream = () => new Response('{"job_id":"up-unlimited"}', { status: 200 })
  const { jobId } = queue.enqueue({ userId: USER, model: 'omni_flash', idempotencyKey: 'unlimited-1', payload: { prompt: 'u' }, chargeUsageId: usageId })
  assert.equal(await router.routeNextJob(), true)
  assert.equal(queue.getJob(jobId)!.queueStatus, 'PROCESSING')
  assert.equal(balance(), sebelum, 'tidak ada potongan setelah dispatch')
})

test('usage dari antrean panjang tetap bisa direservasi bila batas antre dinaikkan', () => {
  // .env produksi memuat batas antre asli (mis. 120) — test harus menetapkannya eksplisit.
  const original = process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES
  try {
    delete process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES
    const lama = db.prepare("INSERT INTO nexabot_usage (user_id, model, cost, status, created_at) VALUES (?, 'omni_flash', 150, 'used', datetime('now', '-31 minutes'))").run(USER)
    assert.equal(reserveChargeForJob(USER, Number(lama.lastInsertRowid), 901).ok, false, 'default 30 menit menolak')

    const lebihLama = db.prepare("INSERT INTO nexabot_usage (user_id, model, cost, status, created_at) VALUES (?, 'omni_flash', 150, 'used', datetime('now', '-60 minutes'))").run(USER)
    process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES = '120'
    assert.equal(reserveChargeForJob(USER, Number(lebihLama.lastInsertRowid), 902).ok, true, 'batas 120 menit mencakup antrean 60 menit')
  } finally {
    if (original === undefined) delete process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES
    else process.env.NEXABOT_QUEUE_MAX_WAIT_MINUTES = original
  }
})

test('pemakaian upstream menyimpan session dan fingerprint, bukan cookie', () => {
  const token = jwt.sign({ id: USER, email: 'member@test.local', role: 'user' }, process.env.JWT_SECRET!)
  recordUpstreamUsage({
    req: { headers: { authorization: `Bearer ${token}` } } as any,
    route: 'generate',
    statusCode: 200,
    bodyText: '{"credit_cost":2}',
    credential: { kind: 'cookie', source: 'master', secret: COOKIE },
    sessionId: SESSION_IDS[0],
  })
  const row = db.prepare('SELECT session_id, credential_fingerprint, evidence FROM nexabot_upstream_usage ORDER BY id DESC LIMIT 1').get() as any
  assert.equal(row.session_id, SESSION_IDS[0])
  assert.ok(row.credential_fingerprint && row.credential_fingerprint.length > 0)
  assert.ok(!JSON.stringify(row).includes(COOKIE), 'cookie tidak boleh tersimpan')
})

// ─── Premium Credit NexaVids 2.0 ────────────────────────────────────────────

const premiumUnitsAktif = () =>
  (db.prepare(
    `SELECT COALESCE(SUM(units_remaining), 0) AS units FROM nexabot_premium_lot
     WHERE user_id = ? AND datetime(expires_at) > datetime('now')`,
  ).get(USER) as { units: number }).units

const tambahLotPremium = (units: number, kedaluwarsa: string) =>
  Number(db.prepare(
    "INSERT INTO nexabot_premium_lot (user_id, units_remaining, expires_at) VALUES (?, ?, datetime('now', ?))",
  ).run(USER, units, kedaluwarsa).lastInsertRowid)

test('deduct NexaVids memakai Premium Credit dulu (0,5 kredit), refund kembali sebagai kredit', () => {
  tambahLotPremium(8, '+48 hours') // 2 kredit (4 unit = 1 kredit)
  const saldoSebelum = balance()
  const potong = potongSaldoNexabotServer(USER, 'nexavids_t2v')
  assert.equal(potong.ok, true)
  if (potong.ok === false) return
  assert.equal(potong.hasil.deducted, 0, 'saldo Rupiah tidak terpotong')
  assert.equal(potong.hasil.premiumDeducted, 2, 'dua unit (0,5 kredit) terpotong')
  assert.equal(potong.hasil.premiumCredits, 1.5)
  assert.equal(balance(), saldoSebelum)
  const usage = db.prepare('SELECT premium_credit, premium_lot_id FROM nexabot_usage WHERE id = ?').get(potong.hasil.usageId) as any
  assert.equal(usage.premium_credit, 2)
  assert.ok(usage.premium_lot_id > 0)

  assert.equal(refundChargeForJob(potong.hasil.usageId).ok, true)
  assert.equal(premiumUnitsAktif(), 8, 'unit kembali ke lot asal')
  assert.equal(balance(), saldoSebelum, 'refund premium tidak menambah saldo Rupiah')
  // Refund kedua no-op.
  refundChargeForJob(potong.hasil.usageId)
  assert.equal(premiumUnitsAktif(), 8)
})

test('deduct NexaVids tanpa kredit aktif jatuh ke saldo Rupiah Rp500', () => {
  db.prepare('UPDATE nexabot_premium_lot SET units_remaining = 0 WHERE user_id = ?').run(USER)
  const saldoSebelum = balance()
  const potong = potongSaldoNexabotServer(USER, 'nexavids_i2v')
  assert.equal(potong.ok, true)
  if (potong.ok === false) return
  assert.equal(potong.hasil.deducted, 500)
  assert.equal(potong.hasil.premiumDeducted, 0)
  assert.equal(balance(), saldoSebelum - 500)
  assert.equal(refundChargeForJob(potong.hasil.usageId).ok, true)
  assert.equal(balance(), saldoSebelum, 'refund Rupiah kembali seperti biasa')
})

test('member Unlimited tetap membayar NexaVids dengan Premium Credit (tidak gratis)', () => {
  tambahLotPremium(2, '+48 hours')
  db.prepare(
    "INSERT INTO nexabot_topup (user_id, amount, kind, days, package_slug, status, expires_at) VALUES (?, 99000, 'unlimited', 30, 'unlimited_monthly', 'approved', datetime('now', '+30 days'))",
  ).run(USER)
  const saldoSebelum = balance()
  const potong = potongSaldoNexabotServer(USER, 'nexavids_img')
  assert.equal(potong.ok, true)
  if (potong.ok === false) return
  assert.equal(potong.hasil.unlimited, false, 'paket Unlimited tidak membebaskan NexaVids')
  assert.equal(potong.hasil.premiumDeducted, 2)
  assert.equal(potong.hasil.deducted, 0)
  assert.equal(balance(), saldoSebelum)
})

test('saldo premium upstream: nilai sukses terakhir tidak tertimpa kegagalan fetch', async () => {
  _resetServerPremiumCacheForTest()
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('nexabot_master_api_key', 'kunci-uji-premium', CURRENT_TIMESTAMP)").run()
  try {
    upstream = () => new Response(JSON.stringify({ premium_credit: { balance: 9.6, active: true, until: 1797757628184 } }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
    const pertama = await serverPremiumUpstream()
    assert.equal(pertama?.balance, 9.6)

    upstream = () => new Response('bad gateway', { status: 504 })
    const kedua = await serverPremiumUpstream()
    assert.equal(kedua?.balance, 9.6, 'cache sukses tetap tampil saat upstream gagal')

    // Restart proses: cache memori kosong, nilai persisten tetap tampil.
    _resetServerPremiumCacheForTest()
    upstream = () => new Response('bad gateway', { status: 504 })
    const ketiga = await serverPremiumUpstream()
    assert.equal(ketiga?.balance, 9.6, 'nilai persisten dimuat ulang setelah cache memori kosong')
  } finally {
    _resetServerPremiumCacheForTest()
    db.prepare("DELETE FROM app_settings WHERE key IN ('nexabot_master_api_key', 'nexabot_server_premium_cache')").run()
    upstream = () => new Response('{"job_id":"up-w1"}', { status: 200 })
  }
})

test('lot Premium Credit yang sudah kedaluwarsa tidak terpakai dan tidak bisa direfund hidup lagi', () => {
  db.prepare('UPDATE nexabot_premium_lot SET units_remaining = 0 WHERE user_id = ?').run(USER)
  const lotMati = tambahLotPremium(2, '-1 hours')
  assert.equal(premiumUnitsAktif(), 0, 'lot kedaluwarsa tidak dihitung saldo')
  const saldoSebelum = balance()
  const potong = potongSaldoNexabotServer(USER, 'nexavids_t2v')
  assert.equal(potong.ok, true)
  if (potong.ok === false) return
  assert.equal(potong.hasil.premiumDeducted, 0, 'lot mati dilewati, jatuh ke Rupiah')
  assert.equal(potong.hasil.deducted, 500)
  assert.equal(balance(), saldoSebelum - 500)
  void lotMati
})
