/**
 * Polling pembayaran adaptif (Paket Kecepatan item 3):
 * jadwal due per umur checkout, query eksplisit tanpa qris_image,
 * backoff 429/5xx (stop siklus, Retry-After, heartbeat panel),
 * dan retry kredit paid_at yang tidak pernah tertahan jadwal/backoff.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-secret-polling-adaptif'
process.env.QRISGATE_API_KEY = 'qg_test_key'
process.env.QRISGATE_WEBHOOK_SECRET = 'whsec_test_rahasia'
delete process.env.PAYGATEME_API_KEY
delete process.env.PAYGATEME_ENABLED

const { default: db } = await import('../server/db.js')
const {
  pollVelianpayPayments, velianpayStatus, intervalPollMsUntukUmur, pollCheckoutDue,
  backoffRateLimitMs, backoffErrorMs, resetGatewayPollBackoffForTest, infoPanelPembayaran,
} = await import('../server/lib/velianpay.js')
const { qrisgateStatus, parseRetryAfterMs } = await import('../server/lib/qrisgate.js')

// ── API QRISGate palsu, mode bisa diganti per tes ────────────────────────────
type ModeGateway =
  | { type: 'pending' }
  | { type: '429'; retryAfterDetik: number }
  | { type: '500' }
let mode: ModeGateway = { type: 'pending' }
const fetchTx: string[] = []
const originalFetch = globalThis.fetch
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url || input)
  if (!url.startsWith('https://qrisgate.web.id/')) return originalFetch(input, init)
  const m = /\/api\/v1\/transactions\/([^/]+)$/.exec(url)
  assert.ok(m, `fetch gateway tak terduga: ${url}`)
  fetchTx.push(m[1])
  if (mode.type === '429') {
    return Response.json(
      { error: 'rate limited' },
      { status: 429, headers: { 'Retry-After': String(mode.retryAfterDetik) } },
    )
  }
  if (mode.type === '500') return Response.json({ error: 'boom' }, { status: 500 })
  return Response.json({
    success: true,
    data: { transaction_id: m[1], status: 'PENDING', total_amount: 0 },
  })
}) as typeof fetch
after(() => { globalThis.fetch = originalFetch; db.close() })

let urut = 0
function seedCheckout(opts: {
  umurDetik: number
  /** Detik sejak updated_at (cek valid terakhir); default = umur (belum dicek). */
  sejakCekDetik?: number
  paidAt?: boolean
}): { id: number; orderId: string; txId: string; userId: number; payable: number } {
  urut++
  const userId = 970000 + urut
  const amount = 10000 + urut * 1000
  const payable = amount + 7
  db.prepare("INSERT INTO users (id, email, password, name, approved, plan) VALUES (?, ?, 'x', ?, 1, 'pro')")
    .run(userId, `poll${urut}@example.test`, `Poll ${urut}`)
  const ref = db.prepare(
    "INSERT INTO muller_topup (user_id, amount, unique_code, amount_total, status) VALUES (?, ?, 7, ?, 'pending')",
  ).run(userId, amount, payable)
  const orderId = `qrisgate-muller_topup-${Number(ref.lastInsertRowid)}-a0`
  const txId = `trx_poll_${urut}`
  const sejakCek = opts.sejakCekDetik ?? opts.umurDetik
  const info = db.prepare(
    `INSERT INTO velianpay_payment
       (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code,
        payable_amount, checkout_url, qris_image, status, created_at, paid_at, updated_at)
     VALUES (?, ?, 'muller_topup', ?, ?, ?, 7, ?, 'https://qrisgate.web.id/pay/x',
             'data:image/png;base64,FAKE', 'pending',
             datetime('now', ?), ${opts.paidAt ? "datetime('now')" : 'NULL'}, datetime('now', ?))`,
  ).run(
    orderId, txId, Number(ref.lastInsertRowid), userId, amount, payable,
    `-${opts.umurDetik} seconds`, `-${sejakCek} seconds`,
  )
  return { id: Number(info.lastInsertRowid), orderId, txId, userId, payable }
}
const updatedAt = (id: number) =>
  (db.prepare('SELECT updated_at FROM velianpay_payment WHERE id = ?').get(id) as { updated_at: string }).updated_at
const saldo = (userId: number) =>
  (db.prepare('SELECT balance FROM muller_balance WHERE user_id = ?').get(userId) as { balance: number } | undefined)?.balance ?? 0
/** Tutup baris sisa tes supaya tidak ikut siklus tes berikutnya. */
function tutupBaris(...ids: number[]) {
  for (const id of ids) db.prepare("UPDATE velianpay_payment SET status = 'paid' WHERE id = ?").run(id)
}

test('bucket due: interval per umur checkout + batas 7 hari', () => {
  const mnt = 60_000
  const jam = 60 * mnt
  assert.equal(intervalPollMsUntukUmur(0), 3_000)
  assert.equal(intervalPollMsUntukUmur(2 * mnt - 1), 3_000)
  assert.equal(intervalPollMsUntukUmur(2 * mnt), 10_000)
  assert.equal(intervalPollMsUntukUmur(10 * mnt - 1), 10_000)
  assert.equal(intervalPollMsUntukUmur(10 * mnt), 30_000)
  assert.equal(intervalPollMsUntukUmur(30 * mnt - 1), 30_000)
  assert.equal(intervalPollMsUntukUmur(30 * mnt), 2 * mnt)
  assert.equal(intervalPollMsUntukUmur(2 * jam - 1), 2 * mnt)
  assert.equal(intervalPollMsUntukUmur(2 * jam), 10 * mnt)
  assert.equal(intervalPollMsUntukUmur(24 * jam - 1), 10 * mnt)
  assert.equal(intervalPollMsUntukUmur(24 * jam), 60 * mnt)
  assert.equal(intervalPollMsUntukUmur(7 * 24 * jam), 60 * mnt)
  assert.equal(intervalPollMsUntukUmur(7 * 24 * jam + 1), null, '>7 hari berhenti dipoll')

  const now = Date.parse('2027-01-02T00:00:00Z')
  const iso = (ms: number) => new Date(ms).toISOString()
  // Belum pernah dicek (updated_at = created_at) langsung due.
  assert.equal(pollCheckoutDue(iso(now - 3 * jam), iso(now - 3 * jam), now), true)
  // Umur 3 jam (bucket 10 mnt), dicek 5 menit lalu → belum due; 11 menit → due.
  assert.equal(pollCheckoutDue(iso(now - 3 * jam), iso(now - 5 * mnt), now), false)
  assert.equal(pollCheckoutDue(iso(now - 3 * jam), iso(now - 11 * mnt), now), true)
  // Format waktu DB SQLite (tanpa T/Z) juga terbaca.
  assert.equal(pollCheckoutDue('2027-01-01 21:00:00', '2027-01-01 23:49:00', now), true)
  // >7 hari tidak due walau lama tidak dicek.
  assert.equal(pollCheckoutDue(iso(now - 8 * 24 * jam), iso(now - 2 * jam), now), false)
})

test('backoff murni: eksponensial, cap, jitter, Retry-After', () => {
  const tanpaJitter = () => 0
  assert.equal(backoffRateLimitMs(1, null, tanpaJitter), 15_000)
  assert.equal(backoffRateLimitMs(2, null, tanpaJitter), 30_000)
  assert.equal(backoffRateLimitMs(3, null, tanpaJitter), 60_000)
  assert.equal(backoffRateLimitMs(4, null, tanpaJitter), 120_000)
  assert.equal(backoffRateLimitMs(6, null, tanpaJitter), 300_000, 'cap 5 menit')
  assert.equal(backoffRateLimitMs(1, 45_000, tanpaJitter), 45_000, 'Retry-After dihormati')
  assert.equal(backoffRateLimitMs(1, 600_000, tanpaJitter), 600_000, 'Retry-After di atas cap tetap dihormati')
  const berjitter = backoffRateLimitMs(1, null, () => 0.999)
  assert.ok(berjitter > 15_000 && berjitter <= 18_000, `jitter terbatas: ${berjitter}`)

  assert.equal(backoffErrorMs(3, null, tanpaJitter), 15_000)
  assert.equal(backoffErrorMs(4, null, tanpaJitter), 30_000)
  assert.equal(backoffErrorMs(7, null, tanpaJitter), 120_000, 'cap 2 menit')
  assert.equal(backoffErrorMs(3, 90_000, tanpaJitter), 90_000)

  assert.equal(parseRetryAfterMs('45'), 45_000)
  assert.equal(parseRetryAfterMs(null), null)
  assert.equal(parseRetryAfterMs('bukan-tanggal'), null)
  const now = Date.parse('2027-01-02T00:00:00Z')
  assert.equal(parseRetryAfterMs(new Date(now + 60_000).toUTCString(), now), 60_000)
})

test('query poll eksplisit tanpa qris_image/checkout_url + indeks status_updated', () => {
  const src = readFileSync(new URL('../server/lib/velianpay.ts', import.meta.url), 'utf8')
  assert.ok(!src.includes('SELECT * FROM velianpay_payment'), 'tidak ada SELECT * checkout di poller')
  const kolom = /const KOLOM_POLL_CHECKOUT =\s*'([^']+)'/.exec(src)?.[1] || ''
  assert.ok(kolom.includes('payment_id') && kolom.includes('paid_at'), `kolom poll: ${kolom}`)
  assert.ok(!kolom.includes('qris_image') && !kolom.includes('checkout_url'), `kolom poll tanpa gambar/url: ${kolom}`)
  assert.equal((src.match(/SELECT \$\{KOLOM_POLL_CHECKOUT\}/g) || []).length, 3, 'tiga query poll memakai kolom eksplisit')
  assert.equal(
    (src.match(/velianpayStatus\(m\.order_id, m\.payment_id\)/g) || []).length, 2,
    'payment_id diteruskan ke velianpayStatus (tanpa query per baris)',
  )
  const idx = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_velianpay_payment_status_updated'",
  ).get() as { sql: string } | undefined
  assert.ok(idx && /\(status, updated_at\)/.test(idx.sql), `indeks (status, updated_at): ${idx?.sql}`)

  const panel = readFileSync(new URL('../src/pages/AdminTopup.tsx', import.meta.url), 'utf8')
  assert.ok(panel.includes('last_poll_backoff_until') && panel.includes('text-amber-400'), 'panel menampilkan backoff amber')
})

test('status terdiskriminasi + payment_id diteruskan tanpa query baris', async () => {
  mode = { type: '429', retryAfterDetik: 30 }
  assert.deepEqual(await qrisgateStatus('trx_langsung'), {
    kind: 'rate_limited', httpStatus: 429, retryAfterMs: 30_000,
  })
  mode = { type: '500' }
  const err = await qrisgateStatus('trx_langsung')
  assert.equal(err.kind, 'error')
  assert.equal(err.kind === 'error' && err.transient, true)
  assert.equal(err.kind === 'error' && err.httpStatus, 500)

  mode = { type: 'pending' }
  fetchTx.length = 0
  // order_id tidak ada di DB: payment_id eksplisit tetap yang ditanyakan.
  const ok = await velianpayStatus('qrisgate-tidak-ada-di-db', 'trx_diteruskan')
  assert.equal(ok.kind, 'ok')
  assert.deepEqual(fetchTx, ['trx_diteruskan'])
})

test('jadwal due di siklus: hanya baris jatuh tempo ditanyakan, bump hanya respons valid', async () => {
  resetGatewayPollBackoffForTest()
  mode = { type: 'pending' }
  const belumDue = seedCheckout({ umurDetik: 3600, sejakCekDetik: 60 }) // bucket 2 mnt
  const due = seedCheckout({ umurDetik: 3600, sejakCekDetik: 180 })
  const terlaluTua = seedCheckout({ umurDetik: 8 * 86400, sejakCekDetik: 7200 })
  const tuaBelumDue = seedCheckout({ umurDetik: 3 * 86400, sejakCekDetik: 1800 }) // bucket 60 mnt
  const tuaDue = seedCheckout({ umurDetik: 3 * 86400, sejakCekDetik: 3660 })
  const sebelum = new Map([belumDue, due, terlaluTua, tuaBelumDue, tuaDue].map((r) => [r.id, updatedAt(r.id)]))

  fetchTx.length = 0
  const r = await pollVelianpayPayments()
  assert.deepEqual([...fetchTx].sort(), [due.txId, tuaDue.txId].sort(), 'hanya baris due yang ke gateway')
  assert.equal(r.checked, 2)
  assert.equal(r.errors, 0)
  assert.ok(updatedAt(due.id) > sebelum.get(due.id)!, 'respons valid → updated_at di-bump')
  assert.ok(updatedAt(tuaDue.id) > sebelum.get(tuaDue.id)!)
  assert.equal(updatedAt(belumDue.id), sebelum.get(belumDue.id), 'belum due → tidak disentuh')
  assert.equal(updatedAt(terlaluTua.id), sebelum.get(terlaluTua.id), '>7 hari → berhenti')
  tutupBaris(belumDue.id, due.id, terlaluTua.id, tuaBelumDue.id, tuaDue.id)
})

test('paid_at tetap retry kredit tiap tick tanpa gateway (walau umur >7 hari)', async () => {
  resetGatewayPollBackoffForTest()
  mode = { type: '500' } // gateway mati pun tidak relevan: tanpa panggilan
  const row = seedCheckout({ umurDetik: 8 * 86400, sejakCekDetik: 60, paidAt: true })
  fetchTx.length = 0
  const r = await pollVelianpayPayments()
  assert.deepEqual(fetchTx, [], 'retry kredit paid_at tanpa panggilan gateway')
  assert.equal(r.paid, 1)
  assert.equal(saldo(row.userId), row.payable)
  const st = db.prepare('SELECT status FROM velianpay_payment WHERE id = ?').get(row.id) as { status: string }
  assert.equal(st.status, 'paid')
})

test('429 menghentikan sisa siklus, backoff + heartbeat paksa, paid_at tetap jalan, poll terarah 1 percobaan', async () => {
  resetGatewayPollBackoffForTest()
  const g1 = seedCheckout({ umurDetik: 600, sejakCekDetik: 300 })
  const g2 = seedCheckout({ umurDetik: 600, sejakCekDetik: 240 })
  const g3 = seedCheckout({ umurDetik: 600, sejakCekDetik: 180 })
  const lunas = seedCheckout({ umurDetik: 600, sejakCekDetik: 60, paidAt: true })
  const sebelum = new Map([g1, g2, g3].map((r) => [r.id, updatedAt(r.id)]))

  mode = { type: '429', retryAfterDetik: 45 }
  fetchTx.length = 0
  const mulai = Date.now()
  const r = await pollVelianpayPayments()
  assert.equal(fetchTx.length, 1, '429 menghentikan sisa siklus gateway')
  assert.equal(r.rate_limited, true)
  assert.equal(r.errors, 1)
  assert.equal(r.paid, 1, 'retry kredit paid_at tetap jalan di siklus 429')
  assert.equal(saldo(lunas.userId), lunas.payable)
  const backoffMs = Date.parse(r.backoff_until || '')
  assert.ok(backoffMs >= mulai + 44_000 && backoffMs <= Date.now() + 46_000,
    `backoff menghormati Retry-After 45dtk: ${r.backoff_until}`)
  for (const g of [g1, g2, g3]) {
    assert.equal(updatedAt(g.id), sebelum.get(g.id), 'baris 429/dilewati tidak di-bump (tetap due)')
  }

  // Heartbeat dipaksa tulis saat masuk backoff (menembus throttle 30 detik).
  const hb = JSON.parse(
    (db.prepare("SELECT value FROM app_settings WHERE key = 'payment_gateway_poll_last'").get() as { value: string }).value,
  )
  assert.equal(hb.rate_limited, true)
  assert.equal(hb.errors, 1)
  assert.equal(hb.backoff_until, r.backoff_until)
  const info = infoPanelPembayaran()
  assert.equal(info.last_poll_rate_limited, true)
  assert.equal(info.last_poll_errors, 1)
  assert.equal(info.last_poll_backoff_until, r.backoff_until)

  // Siklus berikutnya selama backoff: nol panggilan gateway.
  const r2 = await pollVelianpayPayments()
  assert.equal(fetchTx.length, 1, 'selama backoff gateway tidak diketuk')
  assert.equal(r2.checked, 0)
  assert.equal(r2.backoff_until, r.backoff_until)

  // Poll terarah webhook boleh satu percobaan menembus backoff.
  const r3 = await pollVelianpayPayments({ orderId: g2.orderId })
  assert.equal(fetchTx.length, 2, 'poll terarah tepat satu percobaan')
  assert.equal(r3.rate_limited, true)
  assert.ok(Date.parse(r3.backoff_until || '') >= backoffMs, '429 lagi → backoff tidak memendek')

  // Sukses mereset backoff + bump baris yang dicek.
  mode = { type: 'pending' }
  const r4 = await pollVelianpayPayments({ orderId: g2.orderId })
  assert.equal(r4.errors, 0)
  assert.equal(r4.backoff_until, null, 'sukses mereset backoff')
  assert.ok(updatedAt(g2.id) > sebelum.get(g2.id)!)
  tutupBaris(g1.id, g2.id, g3.id)
})

test('5xx beruntun ≥3 menjeda polling (cap 2 menit), sisa siklus berhenti', async () => {
  resetGatewayPollBackoffForTest()
  const rows = [300, 240, 180, 120].map((sejakCekDetik) =>
    seedCheckout({ umurDetik: 600, sejakCekDetik }))
  const sebelum = new Map(rows.map((r) => [r.id, updatedAt(r.id)]))

  mode = { type: '500' }
  fetchTx.length = 0
  const mulai = Date.now()
  const r = await pollVelianpayPayments()
  assert.equal(fetchTx.length, 3, 'error transient ke-3 menghentikan sisa siklus')
  assert.equal(r.errors, 3)
  assert.equal(r.rate_limited, false)
  const backoffMs = Date.parse(r.backoff_until || '')
  assert.ok(backoffMs >= mulai + 14_000 && backoffMs <= Date.now() + 2 * 60_000,
    `jeda error mulai ~15dtk cap 2mnt: ${r.backoff_until}`)
  for (const row of rows) {
    assert.equal(updatedAt(row.id), sebelum.get(row.id), 'respons error tidak di-bump')
  }

  const r2 = await pollVelianpayPayments()
  assert.equal(fetchTx.length, 3, 'selama jeda error gateway tidak diketuk')
  assert.equal(r2.checked, 0)

  // Sesudah reset, baris yang sama tetap due dan berhasil dicek.
  resetGatewayPollBackoffForTest()
  mode = { type: 'pending' }
  const r3 = await pollVelianpayPayments()
  assert.equal(r3.checked, 4)
  assert.equal(r3.errors, 0)
  tutupBaris(...rows.map((row) => row.id))
})
