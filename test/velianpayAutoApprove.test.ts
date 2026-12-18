/**
 * SEGEL: semua jalur pembayaran QRIS PayGateMe wajib auto-approve.
 *
 * Kenapa tes ini ada: `approveTopupRef` menolak tabel yang tidak terdaftar
 * di `QRIS_TABLES` (action `unknown_table`) — satu `refTable` yang lupa
 * didaftarkan membuat pembayaran lunas TIDAK PERNAH dikredit/diaktifkan,
 * tanpa error yang terlihat di mana pun. Tes ini mengunci dua hal:
 *
 *  1. Statis — setiap `refTable: '...'` yang dipakai server ada di
 *     QRIS_TABLES (dan sebaliknya: setiap entri registry benar-benar
 *     dipakai), plus kolom QRIS + balance table lengkap di DB, plus tidak
 *     ada pemanggilan `createVelianpayPayment` dengan refTable dinamis.
 *  2. Perilaku — untuk SETIAP tabel di QRIS_TABLES: seed baris pending +
 *     checkout PayGateMe, poll (jawaban API = lunas), status wajib
 *     `approved` dan efeknya nyata: saldo/token naik, plan Pro aktif,
 *     provider manual ditandai lunas — lalu poll ulang tidak boleh
 *     mengkredit dua kali.
 *
 * Sifatnya dinamis (berjalan di atas QRIS_TABLES & skema yang ada), jadi
 * tabel/route baru yang belum didaftarkan atau belum di-seed langsung
 * gagal di sini.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import jwt from 'jsonwebtoken'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
// Hermetic terhadap .env produksi: kunci QRISGate asli tidak boleh mengubah
// jalur gateway yang diuji file ini.
process.env.QRISGATE_API_KEY = ''
process.env.PAYGATEME_API_KEY = 'test-only'
process.env.PAYGATEME_BASE_URL = 'https://payget.test'
process.env.JWT_SECRET = 'test-only-admin-topup'
const { default: db } = await import('../server/db.js')
const { QRIS_TABLES, approveTopupRef, nextUniqueCode } = await import('../server/lib/qrisPayment.js')
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default
const { pollVelianpayPayments, pollVelianpayLatePayments } = await import('../server/lib/velianpay.js')

// VelianPay selalu menjawab "lunas" — tes ini soal EFEK approve, bukan
// soal parsing response provider.
const originalFetch = globalThis.fetch
globalThis.fetch = async () => Response.json({ success: true, data: { status: 'paid' } })
after(() => { globalThis.fetch = originalFetch; db.close() })

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const rel = (p: string) => relative(ROOT, p).replaceAll('\\', '/')

function walkTs(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walkTs(p))
    else if (name.endsWith('.ts')) out.push(p)
  }
  return out
}

const SERVER_FILES = walkTs(join(ROOT, 'server'))

/** Semua literal `refTable: '...'` di server → daftar file pemakainya. */
function refTableLiterals(): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const file of SERVER_FILES) {
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(/refTable:\s*['"]([A-Za-z0-9_]+)['"]/g)) {
      map.set(m[1], [...(map.get(m[1]) || []), rel(file)])
    }
    // Wiring kedua yang sama nyatanya: peta WALLETS admin (approve/reject/
    // inject per provider) memakai `topup: '..._topup'`. Ini penting untuk
    // tabel yang produksinya sudah ditutup tapi konsumsinya masih jalan —
    // mis. runninghub_topup: pengajuan top up baru ditutup (provider KOID),
    // tapi baris pending lama tetap di-approve otomatis (poll/webhook) dan
    // admin tetap bisa approve/inject lewat WALLETS. Tanpa pengecualian ini
    // segel akan salah menuduh entri registry yang masih hidup sebagai mati.
    for (const m of src.matchAll(/topup:\s*['"]([A-Za-z0-9_]+)['"]/g)) {
      map.set(m[1], [...(map.get(m[1]) || []), rel(file)])
    }
  }
  return map
}

function columnsOf(table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
}

// ── 1. Statis: registry vs pemakaian nyata ────────────────────────────────

test('setiap refTable literal di server terdaftar di QRIS_TABLES', () => {
  const registry = new Set(QRIS_TABLES.map((t) => t.table))
  const literals = refTableLiterals()
  assert.ok(literals.size > 0, 'harus ada minimal satu pemanggilan refTable literal')
  for (const [table, files] of literals) {
    // PENGECUALIAN (P0-10): literal `*_usage` hanya dipakai sebagai
    // rujukan audit di payment_verify_log (log refund klien) — TIDAK PERNAH
    // masuk ke approveTopupRef, yang memang menolak tabel di luar
    // QRIS_TABLES dengan 'unknown_table'. Jadi literal ini tidak bisa
    // merusak auto-approve VelianPay; segel tetap berlaku untuk semua
    // literal lain.
    if (table.endsWith('_usage')) continue
    assert.ok(
      registry.has(table),
      `refTable '${table}' (${files.join(', ')}) TIDAK ada di QRIS_TABLES — ` +
        `pembayaran akan ditolak 'unknown_table' dan tidak pernah auto-approve`,
    )
  }
})

test('setiap tabel di QRIS_TABLES benar-benar dipakai route/lib', () => {
  const literals = refTableLiterals()
  for (const t of QRIS_TABLES) {
    assert.ok(
      literals.has(t.table),
      `QRIS_TABLES['${t.table}'] tidak dipakai refTable literal mana pun — ` +
        `entri registry mati atau route-nya belum terpasang`,
    )
  }
})

test('semua pemanggil createVelianpayPayment di routes tervalidasi', () => {
  const routeFiles = SERVER_FILES.filter((f) => rel(f).startsWith('server/routes/'))
  let dicek = 0
  for (const file of routeFiles) {
    const src = readFileSync(file, 'utf8')
    const calls = (src.match(/createVelianpayPayment\(/g) || []).length
    if (!calls) continue
    dicek++
    const literals = (src.match(/refTable:\s*['"][A-Za-z0-9_]+['"]/g) || []).length
    // refTable dinamis (mis. dari body) hanya boleh kalau file yang sama
    // memvalidasinya terhadap whitelist QRIS_TABLES.
    const validated = /QRIS_TABLES\.(find|some|includes)/.test(src)
    assert.ok(
      literals >= calls || validated,
      `${rel(file)}: ${calls} panggilan createVelianpayPayment tapi hanya ${literals} ` +
        `refTable literal dan tidak ada validasi terhadap QRIS_TABLES — refTable ` +
        `tidak terdaftar dapat lolos`,
    )
  }
  assert.ok(dicek >= 1, 'minimal satu route harus memakai createVelianpayPayment')
})

test('kolom QRIS + balance table lengkap untuk semua entri registry', () => {
  const qrColumns = ['unique_code', 'amount_total', 'paid_amount', 'paid_at', 'pay_ref']
  assert.ok(QRIS_TABLES.length > 0)
  for (const t of QRIS_TABLES) {
    const cols = columnsOf(t.table)
    assert.ok(cols.length > 0, `tabel '${t.table}' tidak ada di skema DB`)
    for (const c of qrColumns) {
      assert.ok(cols.includes(c), `tabel '${t.table}' kehilangan kolom QRIS '${c}'`)
    }
    if (t.mode === 'credit') {
      assert.ok(t.balanceTable, `tabel '${t.table}' mode credit wajib punya balanceTable`)
      assert.ok(t.creditColumn, `tabel '${t.table}' mode credit wajib punya creditColumn`)
      const bcols = columnsOf(String(t.balanceTable))
      assert.ok(
        bcols.includes('user_id') && bcols.includes('balance'),
        `balance table '${t.balanceTable}' tidak punya user_id+balance`,
      )
    }
  }
})

// ── 2. Perilaku: bayar lunas → approve + efek nyata, tiap tabel ───────────

/** Kolom tambahan per tabel (kolom wajib lain punya default di skema). */
const SEED_EXTRA: Record<string, Record<string, string | number>> = {
  provider_topup_request: { provider: 'Roboneo', amount: 71000 },
  createpulse_topup: { amount: 52000 },
  muse_topup: { amount: 48000 },
  nexabot_topup: { amount: 63000, kind: 'balance' },
  seavi_topup: { amount: 84000, tokens: 120 },
  posbot_topup: { amount: 45000 },
  runninghub_topup: { amount: 36000 },
  clipper_topup: { amount: 15000, kind: 'balance' },
  kie_topup: { amount: 36000 },
  dirghi_topup: { amount: 41000 },
  universeai_topup: { amount: 55000 },
  sml_topup: { amount: 30000 },
  muller_topup: { amount: 40000 },
  arkx_api_topup: { amount: 150000 },
  membership_payments: { amount: 250000 },
  pro_payments: { amount: 150000 },
  account_addon_payments: { amount: 100000 },
  token_orders: { amount: 25000 },
  license_payments: { amount: 75000 },
}

const UNIQUE_CODE = 137

function seedUser(userId: number): void {
  db.prepare(
    "INSERT INTO users (id, email, password, name, approved, plan) VALUES (?, ?, 'x', 'Segel Test', 0, 'free')",
  ).run(userId, `segel${userId}@example.test`)
}

/**
 * Baris top-up pending + checkout PayGateMe-nya, persis seperti yang dibuat
 * route: `amount_total` = base + kode unik, `payable_amount` = yang wajib
 * dibayar (dan jadi nominal yang dikredit saat poll).
 */
function seedVelianpayPending(table: string, userId: number, extra: Record<string, string | number>) {
  const amount = Number(extra.amount)
  assert.ok(Number.isFinite(amount) && amount > 0, `SEED_EXTRA['${table}'].amount wajib terisi`)
  if (table === 'token_orders') {
    const tok = db.prepare(
      "INSERT INTO tokens (provider, name, token_value, price) VALUES ('roboneo', 'segel-token', 'segel-token-value', 25000)",
    ).run()
    extra.token_id = Number(tok.lastInsertRowid)
    extra.bulk_id = `segel-bulk-${userId}`
  }
  const payable = amount + UNIQUE_CODE
  const cols: Record<string, string | number> = {
    user_id: userId,
    status: 'pending',
    amount_total: payable,
    unique_code: UNIQUE_CODE,
    ...extra,
  }
  const names = Object.keys(cols)
  db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
    .run(...names.map((n) => cols[n]))
  const row = db
    .prepare(`SELECT id FROM ${table} WHERE user_id = ? ORDER BY id DESC LIMIT 1`)
    .get(userId) as { id: number }
  const orderId = `arkx_${table}_${userId}_segel`
  db.prepare(
    `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
  ).run(orderId, `pg-${orderId}`, table, row.id, userId, amount, UNIQUE_CODE, payable)
  return { rowId: row.id, orderId, amount, payable }
}

function balanceOf(table: string, userId: number): number {
  const row = db
    .prepare(`SELECT COALESCE(balance, 0) AS balance FROM ${table} WHERE user_id = ?`)
    .get(userId) as { balance: number } | undefined
  return row?.balance || 0
}

QRIS_TABLES.forEach((t, i) => {
  test(`PayGateMe lunas → ${t.table} approve otomatis + efeknya nyata`, async () => {
    const extra = SEED_EXTRA[t.table]
    assert.ok(
      extra,
      `tabel baru '${t.table}' belum punya entry SEED_EXTRA — tambahkan kolom seed + assert efeknya`,
    )
    const userId = 810000 + i
    seedUser(userId)
    const seeded = seedVelianpayPending(t.table, userId, extra)

    const r = await pollVelianpayPayments()
    assert.ok(r.paid >= 1, `${t.table}: poll harus menemukan pembayaran lunas (dapat ${r.paid})`)

    const row = db.prepare(`SELECT status FROM ${t.table} WHERE id = ?`).get(seeded.rowId) as { status: string }
    assert.equal(
      row.status,
      t.table === 'token_orders' ? 'confirmed' : 'approved',
      `${t.table} harus auto-approve tanpa admin`,
    )
    const pay = db
      .prepare('SELECT status FROM velianpay_payment WHERE order_id = ?')
      .get(seeded.orderId) as { status: string }
    assert.equal(pay.status, 'paid', 'checkout PayGateMe ditandai lunas')

    // Efek nyata per jenis tabel.
    if (t.table === 'membership_payments') {
      const u = db.prepare('SELECT approved, plan FROM users WHERE id = ?').get(userId) as {
        approved: number
        plan: string
      }
      assert.equal(u.approved, 1, 'registrasi langsung boleh login')
      assert.equal(u.plan, 'pro', 'fitur Pro langsung terbuka')
    } else if (t.table === 'pro_payments') {
      const u = db.prepare('SELECT plan FROM users WHERE id = ?').get(userId) as { plan: string }
      assert.equal(u.plan, 'pro', 'upgrade Pro langsung aktif')
    } else if (t.table === 'account_addon_payments') {
      const p = db.prepare('SELECT period_end FROM account_addon_payments WHERE id = ?').get(seeded.rowId) as {
        period_end: string | null
      }
      assert.ok(p.period_end, 'periode add-on 30 hari terisi otomatis')
    } else if (t.table === 'license_payments') {
      const p = db.prepare('SELECT period_end FROM license_payments WHERE id = ?').get(seeded.rowId) as {
        period_end: string | null
      }
      assert.ok(p.period_end, 'periode lisensi 30 hari terisi otomatis')
      const lic = db
        .prepare('SELECT kind, status, period_end FROM license_memberships WHERE user_id = ?')
        .get(userId) as { kind: string; status: string; period_end: string | null } | undefined
      assert.ok(lic, 'klasifikasi lisensi member baru tercatat')
      assert.equal(lic.kind, 'MONTHLY_LICENSE')
      assert.equal(lic.status, 'ACTIVE')
      assert.ok(lic.period_end, 'masa aktif lisensi terisi')
      const u = db.prepare('SELECT plan, approved FROM users WHERE id = ?').get(userId) as { plan: string; approved: number }
      // Pembayaran lisensi PERTAMA adalah join member baru: akun langsung
      // aktif + Pro (menggantikan fee join lama), tapi tidak pernah
      // menyentuh saldo/transaksi top up existing.
      assert.equal(u.plan, 'pro', 'join via lisensi mengaktifkan plan Pro')
      assert.equal(u.approved, 1, 'join via lisensi langsung menyetujui akun')
    } else if (t.mode === 'credit') {
      const credit = t.table === 'arkx_api_topup' ? 100000 : t.creditColumn === 'tokens' ? Number(extra.tokens) || 0 : seeded.payable
      assert.ok(t.balanceTable)
      assert.equal(
        balanceOf(t.balanceTable, userId),
        credit,
        `${t.balanceTable} harus naik ${credit} (payable/kode unik ikut terkredit)`,
      )
    } else {
      const p = db.prepare(`SELECT paid_amount FROM ${t.table} WHERE id = ?`).get(seeded.rowId) as {
        paid_amount: number
      }
      assert.equal(p.paid_amount, seeded.payable, 'pembayaran lunas dicatat di baris')
    }

    // Jejak audit selalu tertulis.
    const log = db
      .prepare(
        "SELECT COUNT(*) AS n FROM payment_verify_log WHERE ref_table = ? AND action IN ('auto_approved', 'auto_activated')",
      )
      .get(t.table) as { n: number }
    assert.ok(log.n >= 1, `${t.table} harus tercatat di payment_verify_log`)

    // Poll ulang tidak boleh mengkredit/aktivasi dua kali.
    const again = await pollVelianpayPayments()
    assert.equal(again.paid, 0, 'pembayaran lunas tidak dipilih poller lagi')
    if (t.mode === 'credit' && t.balanceTable) {
      const credit = t.table === 'arkx_api_topup' ? 100000 : t.creditColumn === 'tokens' ? Number(extra.tokens) || 0 : seeded.payable
      assert.equal(balanceOf(t.balanceTable, userId), credit, 'saldo tidak dobel')
    }
  })
})

test('nexabot_topup kind=unlimited → paket aktif, bukan kredit saldo', async () => {
  const userId = 810900
  seedUser(userId)
  const seeded = seedVelianpayPending('nexabot_topup', userId, { amount: 99000, kind: 'unlimited', days: 30 })

  assert.ok((await pollVelianpayPayments()).paid >= 1)

  const row = db
    .prepare('SELECT status, expires_at, started_at FROM nexabot_topup WHERE id = ?')
    .get(seeded.rowId) as { status: string; expires_at: string | null; started_at: string | null }
  assert.equal(row.status, 'approved', 'paket Unlimited aktif otomatis')
  assert.ok(row.expires_at, 'masa berlaku terisi')
  assert.ok(row.started_at, 'tanggal mulai terisi')

  const saldo = db.prepare('SELECT COUNT(*) AS n FROM nexabot_balance WHERE user_id = ?').get(userId) as { n: number }
  assert.equal(saldo.n, 0, 'paket Unlimited TIDAK boleh dikredit sebagai saldo')

  const log = db
    .prepare("SELECT COUNT(*) AS n FROM payment_verify_log WHERE ref_table = 'nexabot_topup' AND action = 'auto_activated'")
    .get() as { n: number }
  assert.ok(log.n >= 1, 'aktivasi paket tercatat di log audit')
})

test('checkout kedaluwarsa tapi baris masih pending → admin diberi tahu untuk rekonsiliasi', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => Response.json({ success: true, data: { status: 'expired' } })
  try {
    const userId = 810800
    seedUser(userId)
    const seeded = seedVelianpayPending('nexabot_topup', userId, { amount: 71000, kind: 'balance' })

    const r = await pollVelianpayPayments()
    assert.ok(r.closed >= 1, 'checkout kedaluwarsa ditutup')

    const pay = db.prepare('SELECT status FROM velianpay_payment WHERE order_id = ?').get(seeded.orderId) as { status: string }
    assert.equal(pay.status, 'expired')
    const topup = db.prepare('SELECT status FROM nexabot_topup WHERE id = ?').get(seeded.rowId) as { status: string }
    assert.equal(topup.status, 'pending', 'baris tetap pending — admin yang merekonsiliasi')
    const notif = db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE target = 'admins' AND title LIKE '%ditutup%'").get() as { n: number }
    assert.ok(notif.n >= 1, 'admin diberi tahu untuk rekonsiliasi manual mutasi DANA/bank')
    const log = db
      .prepare("SELECT COUNT(*) AS n FROM payment_verify_log WHERE action = 'checkout_closed' AND ref_table = 'nexabot_topup' AND ref_id = ?")
      .get(seeded.rowId) as { n: number }
    assert.ok(log.n >= 1, 'tercatat di log audit')
  } finally {
    globalThis.fetch = original
  }
})

test('tabel di luar QRIS_TABLES tetap ditolak (gerbang unknown_table)', () => {
  const r = approveTopupRef('users', 1, 1000, { source: 'velianpay' })
  assert.equal(r.action, 'unknown_table', 'registry adalah satu-satunya pintu approve')
})

// ── 3. Regresi admin top-up: provider tak dikenal, transaksi, inject ──────
//
// Harness HTTP asli untuk router adminTopup. Memakai node:http (bukan fetch)
// supaya mock fetch PayGateMe di atas tidak ikut campur.
let adminServer: ReturnType<ReturnType<typeof express>['listen']> | undefined
let adminPort = 0
const adminToken = jwt.sign(
  { id: 820000, email: 'admin-segel@example.test', role: 'admin' },
  process.env.JWT_SECRET as string,
)
after(async () => {
  if (adminServer) await new Promise((resolve) => adminServer?.close(resolve))
})

async function adminApi(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  if (!adminServer) {
    const app = express()
    app.use(express.json())
    app.use('/api/admin/topup', adminTopupRoutes)
    adminServer = app.listen(0)
    await new Promise((resolve) => adminServer?.once('listening', resolve))
    adminPort = (adminServer.address() as AddressInfo).port
  }
  const payload = body === undefined ? '' : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1', port: adminPort, path, method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let raw = ''
        res.on('data', (c) => { raw += c })
        res.on('end', () => resolve({ status: res.statusCode || 0, data: raw ? JSON.parse(raw) : {} }))
      },
    )
    req.on('error', reject)
    req.end(payload)
  })
}

test('admin approve provider tak dikenal → 400, tidak jatuh ke CreatePulse, tanpa efek samping', async () => {
  const userId = 820001
  seedUser(userId)
  const info = db.prepare(
    "INSERT INTO createpulse_topup (user_id, amount, amount_total, unique_code, status) VALUES (?, 50000, 50137, 137, 'pending')",
  ).run(userId)
  const topupId = Number(info.lastInsertRowid)

  for (const body of [{ provider: 'provider-ngawur', id: topupId }, { id: topupId }]) {
    const r = await adminApi('PATCH', '/api/admin/topup/approve', body)
    assert.equal(r.status, 400, `provider ${JSON.stringify(body)} harus 400, dapat ${r.status}`)
  }
  const listed = await adminApi('GET', '/api/admin/topup/pending?provider=provider-ngawur')
  assert.equal(listed.status, 400, 'daftar pending provider tak dikenal juga 400')

  const row = db.prepare('SELECT status FROM createpulse_topup WHERE id = ?').get(topupId) as { status: string }
  assert.equal(row.status, 'pending', 'baris CreatePulse tidak boleh ikut ter-approve')
  assert.equal(balanceOf('createpulse_balance', userId), 0, 'tidak ada saldo yang dikredit')
})

test('admin approve arkxapi transaksional: gagal di ledger me-rollback semua, retry kredit tepat sekali', async () => {
  const userId = 820002
  seedUser(userId)
  const info = db.prepare(
    "INSERT INTO arkx_api_topup (user_id, amount, amount_total, unique_code, status) VALUES (?, 150000, 150137, 137, 'pending')",
  ).run(userId)
  const topupId = Number(info.lastInsertRowid)

  // Simulasi crash/gagal di langkah terakhir (insert ledger): status,
  // credit_amount, dan saldo wajib ikut rollback — bukan approved tanpa saldo.
  db.exec(
    `CREATE TRIGGER segel_gagal_ledger BEFORE INSERT ON arkx_api_ledger
     WHEN NEW.topup_id = ${topupId}
     BEGIN SELECT RAISE(ABORT, 'simulated crash'); END`,
  )
  try {
    const failed = await adminApi('PATCH', '/api/admin/topup/approve', { provider: 'arkxapi', id: topupId })
    assert.equal(failed.status, 500, 'kegagalan ledger harus menggagalkan approve')
  } finally {
    db.exec('DROP TRIGGER segel_gagal_ledger')
  }
  const afterFail = db.prepare(
    'SELECT status, credit_amount FROM arkx_api_topup WHERE id = ?',
  ).get(topupId) as { status: string; credit_amount: number | null }
  assert.equal(afterFail.status, 'pending', 'status rollback ke pending setelah gagal')
  assert.equal(afterFail.credit_amount, null, 'credit_amount tidak tertinggal setelah rollback')
  assert.equal(balanceOf('arkx_api_balance', userId), 0, 'saldo tidak terkredit saat rollback')

  // Retry setelah gagal: top up pertama 150rb → saldo tepat 100rb, sekali.
  const ok = await adminApi('PATCH', '/api/admin/topup/approve', { provider: 'arkxapi', id: topupId })
  assert.equal(ok.status, 200)
  assert.equal(ok.data.balance, 100000, 'aturan top up pertama tetap berlaku')
  const again = await adminApi('PATCH', '/api/admin/topup/approve', { provider: 'arkxapi', id: topupId })
  assert.equal(again.status, 404, 'approve ulang baris approved ditolak')
  assert.equal(balanceOf('arkx_api_balance', userId), 100000, 'retry tidak mengkredit dua kali')
  const ledger = db.prepare(
    "SELECT delta FROM arkx_api_ledger WHERE topup_id = ? AND reason = 'topup'",
  ).all(topupId) as Array<{ delta: number }>
  assert.deepEqual(ledger.map((r) => r.delta), [100000], 'ledger tepat satu baris')
})

test('inject arkxapi ditolak: tidak bisa melewati aturan top up pertama / tanpa ledger', async () => {
  const userId = 820003
  seedUser(userId)
  const r = await adminApi('POST', '/api/admin/topup/inject', {
    provider: 'arkxapi', user_id: userId, amount: 150000, note: 'coba bypass',
  })
  assert.equal(r.status, 400, 'inject arkxapi wajib ditolak')
  assert.match(String(r.data.error), /balance-adjust/, 'error mengarahkan ke penyesuaian saldo partner')

  const topups = db.prepare('SELECT COUNT(*) AS n FROM arkx_api_topup WHERE user_id = ?').get(userId) as { n: number }
  assert.equal(topups.n, 0, 'tidak ada baris approved hasil inject')
  assert.equal(balanceOf('arkx_api_balance', userId), 0, 'saldo tidak bertambah dari inject')
  const ledger = db.prepare('SELECT COUNT(*) AS n FROM arkx_api_ledger WHERE user_id = ?').get(userId) as { n: number }
  assert.equal(ledger.n, 0, 'tidak ada ledger yatim')

  // Bukti aturan pertama masih utuh: top up pertama berikutnya tetap 150→100.
  const info = db.prepare(
    "INSERT INTO arkx_api_topup (user_id, amount, amount_total, unique_code, status) VALUES (?, 150000, 150137, 137, 'pending')",
  ).run(userId)
  const ok = await adminApi('PATCH', '/api/admin/topup/approve', {
    provider: 'arkxapi', id: Number(info.lastInsertRowid),
  })
  assert.equal(ok.status, 200)
  assert.equal(ok.data.balance, 100000, 'top up pertama tetap dipotong Rp50rb')
})

test('kode unik habis → gagal keras, bukan amount_total duplikat diam-diam', () => {
  const userId = 820004
  seedUser(userId)
  const amount = 777000
  const insert = db.prepare(
    "INSERT INTO createpulse_topup (user_id, amount, amount_total, unique_code, status) VALUES (?, ?, ?, ?, 'pending')",
  )
  db.transaction(() => {
    for (let code = 100; code <= 999; code++) insert.run(userId, amount, amount + code, code)
  })()
  try {
    assert.throws(() => nextUniqueCode(amount), /Kode unik QRIS habis/)
  } finally {
    db.prepare('DELETE FROM createpulse_topup WHERE user_id = ? AND amount = ?').run(userId, amount)
  }
})


test('pembayaran lunas SETELAH checkout expired tetap disetujui otomatis (tidak hilang)', async () => {
  const userId = 990001
  seedUser(userId)
  const seeded = seedVelianpayPending('createpulse_topup', userId, SEED_EXTRA.createpulse_topup)
  // Provider menutup checkout lebih dulu; pembayaran member baru tercatat sesudahnya.
  db.prepare("UPDATE velianpay_payment SET status = 'expired', created_at = datetime('now', '-1 hour') WHERE order_id = ?")
    .run(seeded.orderId)
  const saldo0 = balanceOf('createpulse_balance', userId)
  const r = await pollVelianpayLatePayments()
  assert.ok(r.late >= 1, 'pembayaran telat harus terdeteksi')
  assert.ok(r.approved >= 1, 'pembayaran telat harus disetujui otomatis')
  const row = db.prepare('SELECT status FROM createpulse_topup WHERE id = ?').get(seeded.rowId) as { status: string }
  assert.equal(row.status, 'approved')
  assert.equal(balanceOf('createpulse_balance', userId), saldo0 + seeded.payable, 'saldo tetap masuk walau checkout sudah expired')
  const pay = db.prepare('SELECT status FROM velianpay_payment WHERE order_id = ?').get(seeded.orderId) as { status: string }
  assert.equal(pay.status, 'paid')
})

test('segel PayGateMe: gateway utama marilang, qris EMV dirender jadi gambar, status via payment_id', () => {
  const src = readFileSync(new URL('../server/lib/velianpay.ts', import.meta.url), 'utf8')
  for (const needle of ['payget.marilang.com', 'PAYGATEME_API_KEY', '/v1/payments', 'paygatemeRequest', 'qrisImageDariGateway', 'QRCode.toDataURL', 'pay_amount']) {
    assert.ok(src.includes(needle), `velianpay.ts harus memuat ${needle} (transport PayGateMe)`)
  }
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(pkg.dependencies?.qrcode, 'paket qrcode harus jadi dependensi server')
})
