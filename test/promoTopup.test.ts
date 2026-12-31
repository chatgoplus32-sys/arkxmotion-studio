import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-promo-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH
process.env.JWT_SECRET = 'test-promo-topup'
// Tanpa key gateway: checkout null, invoice + kode unik tetap lahir,
// tidak ada panggilan jaringan di tes.
delete process.env.QRISGATE_API_KEY
delete process.env.VELIANPAY_API_KEY
delete process.env.PAYGATEME_API_KEY

const db = (await import('../server/db.js')).default
const promoRoutes = (await import('../server/routes/promoTopup.js')).default
const posbotRoutes = (await import('../server/routes/posbotWallet.js')).default
const kieRoutes = (await import('../server/routes/kieWallet.js')).default
const seaviRoutes = (await import('../server/routes/seaviWallet.js')).default
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default
const { approveTopupRef } = await import('../server/lib/qrisPayment.js')

for (const [id, role] of [[1, 'admin'], [2, 'user'], [3, 'user']] as const) {
  db.prepare('INSERT INTO users (id, email, password, name, role, plan, approved) VALUES (?, ?, ?, ?, ?, ?, 1)')
    .run(id, `user${id}@test.local`, 'x', `User ${id}`, role, 'pro')
}

const app = express()
app.use(express.json())
app.use('/api/promo-topup', promoRoutes)
app.use('/api/posbot', posbotRoutes)
app.use('/api/kie-wallet', kieRoutes)
app.use('/api/seavi', seaviRoutes)
app.use('/api/admin/topup', adminTopupRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
before(async () => {
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as any).port}`
})
after(() => {
  server.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

const headers = (id: number, role: string) => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${jwt.sign({ id, email: `${id}@test.local`, role }, 'test-promo-topup')}`,
})
const ADMIN = headers(1, 'admin')
const MEMBER = headers(2, 'user')
const MEMBER3 = headers(3, 'user')

async function req(method: string, url: string, h: Record<string, string>, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method, headers: h, body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}
const saldo = (tabel: string, userId = 2) =>
  (db.prepare(`SELECT balance FROM ${tabel} WHERE user_id = ?`).get(userId) as any)?.balance ?? 0
const redemption = (refTable: string, refId: number) =>
  db.prepare('SELECT * FROM promo_redemption WHERE ref_table = ? AND ref_id = ?').get(refTable, refId) as any

test('member tidak bisa buat promo (403), admin bisa, kode dobel 409', async () => {
  const ditolak = await req('POST', '/api/promo-topup/admin', MEMBER, {
    code: 'HEMAT10', discount_type: 'percent', discount_value: 10,
  })
  assert.equal(ditolak.status, 403)

  const dibuat = await req('POST', '/api/promo-topup/admin', ADMIN, {
    code: 'hemat10', description: 'Tes', discount_type: 'percent', discount_value: 10,
    max_discount: 5000, min_topup: 20000, quota_per_member: 1,
  })
  assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body))
  assert.equal(dibuat.body.promo.code, 'HEMAT10')

  const dobel = await req('POST', '/api/promo-topup/admin', ADMIN, {
    code: 'HEMAT10', discount_type: 'percent', discount_value: 20,
  })
  assert.equal(dobel.status, 409)
})

test('pratinjau: persen kena batas maks, bayar vs saldo masuk; min topup dijaga', async () => {
  const r = await req('POST', '/api/promo-topup/preview', MEMBER, {
    code: 'HEMAT10', provider: 'posbot', amount: 100000,
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.promo.discount, 5000) // 10% dari 100rb = 10rb, dipangkas maks 5rb
  assert.equal(r.body.promo.pay_base, 95000)
  assert.equal(r.body.promo.credit_amount, 100000)

  const kurang = await req('POST', '/api/promo-topup/preview', MEMBER, {
    code: 'HEMAT10', provider: 'posbot', amount: 10000,
  })
  assert.equal(kurang.status, 400)
  assert.match(kurang.body.error, /minimal/i)
})

test('kode salah: invoice tidak dibuat', async () => {
  const sebelum = (db.prepare('SELECT COUNT(*) AS c FROM posbot_topup').get() as any).c
  const r = await req('POST', '/api/posbot/topup', MEMBER, { amount: 50000, promo_code: 'NGACO99' })
  assert.equal(r.status, 400)
  assert.equal((db.prepare('SELECT COUNT(*) AS c FROM posbot_topup').get() as any).c, sebelum)
})

test('topup promo: bayar diskon, lunas saldo masuk penuh, webhook retry tidak dobel, kuota terpakai sekali', async () => {
  const r = await req('POST', '/api/posbot/topup', MEMBER, { amount: 50000, promo_code: 'HEMAT10' })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(r.body.promo.discount, 5000)
  assert.equal(r.body.promo.pay_base, 45000)
  const topup = r.body.topup
  assert.equal(topup.amount, 50000)
  assert.ok(topup.amount_total > 45000 && topup.amount_total < 46000, `amount_total=${topup.amount_total}`)
  assert.equal(redemption('posbot_topup', topup.id).status, 'pending')
  assert.equal(saldo('posbot_balance'), 0)

  // Webhook/polling lunas dengan nominal diskon + kode unik.
  const hasil = approveTopupRef('posbot_topup', topup.id, topup.amount_total, { source: 'qrisgate' })
  assert.equal(hasil.action, 'auto_approved')
  assert.equal(saldo('posbot_balance'), 50000) // penuh, bukan 45rb+code
  assert.equal(redemption('posbot_topup', topup.id).status, 'used')

  // Retry webhook yang sama: tidak kredit ulang, kuota tidak dobel.
  const ulang = approveTopupRef('posbot_topup', topup.id, topup.amount_total, { source: 'qrisgate' })
  assert.equal(ulang.action, 'already_approved')
  assert.equal(saldo('posbot_balance'), 50000)

  // Kuota per member 1 sudah terpakai.
  const lagi = await req('POST', '/api/posbot/topup', MEMBER, { amount: 50000, promo_code: 'HEMAT10' })
  assert.equal(lagi.status, 400)
  assert.match(lagi.body.error, /batas per member/i)
})

test('promo khusus provider + kedaluwarsa ditolak', async () => {
  await req('POST', '/api/promo-topup/admin', ADMIN, {
    code: 'KIEONLY', discount_type: 'nominal', discount_value: 3000, provider: 'kie',
  })
  const salahProvider = await req('POST', '/api/promo-topup/preview', MEMBER, {
    code: 'KIEONLY', provider: 'posbot', amount: 50000,
  })
  assert.equal(salahProvider.status, 400)
  assert.match(salahProvider.body.error, /Kie AI/)

  await req('POST', '/api/promo-topup/admin', ADMIN, {
    code: 'LEWAT', discount_type: 'percent', discount_value: 50,
    ends_at: new Date(Date.now() - 60_000).toISOString(),
  })
  const lewat = await req('POST', '/api/promo-topup/preview', MEMBER, {
    code: 'LEWAT', provider: 'posbot', amount: 50000,
  })
  assert.equal(lewat.status, 400)
  assert.match(lewat.body.error, /berakhir/i)
})

test('reject admin membebaskan kuota: promo bisa dipakai lagi, approve manual kredit penuh', async () => {
  const r1 = await req('POST', '/api/kie-wallet/topup', MEMBER, { amount: 20000, promo_code: 'KIEONLY' })
  assert.equal(r1.status, 201, JSON.stringify(r1.body))
  assert.equal(r1.body.promo.pay_base, 17000)

  const reject = await req('PATCH', '/api/admin/topup/reject', ADMIN, { id: r1.body.topup.id, provider: 'kie' })
  assert.equal(reject.status, 200, JSON.stringify(reject.body))
  assert.equal(redemption('kie_topup', r1.body.topup.id).status, 'void')
  assert.equal(saldo('kie_balance'), 0)

  const r2 = await req('POST', '/api/kie-wallet/topup', MEMBER, { amount: 20000, promo_code: 'KIEONLY' })
  assert.equal(r2.status, 201, JSON.stringify(r2.body))
  const approve = await req('PATCH', '/api/admin/topup/approve', ADMIN, { id: r2.body.topup.id, provider: 'kie' })
  assert.equal(approve.status, 200, JSON.stringify(approve.body))
  assert.equal(saldo('kie_balance'), 20000) // penuh, bukan amount_total diskon
  assert.equal(redemption('kie_topup', r2.body.topup.id).status, 'used')
})

test('kuota total: reservasi invoice pending menahan member lain', async () => {
  await req('POST', '/api/promo-topup/admin', ADMIN, {
    code: 'SATU', discount_type: 'nominal', discount_value: 2000, quota_total: 1,
  })
  const a = await req('POST', '/api/posbot/topup', MEMBER, { amount: 30000, promo_code: 'SATU' })
  assert.equal(a.status, 201, JSON.stringify(a.body))
  const b = await req('POST', '/api/posbot/topup', MEMBER3, { amount: 30000, promo_code: 'SATU' })
  assert.equal(b.status, 400)
  assert.match(b.body.error, /kuota/i)
})

test('seavi: bayar diskon, token masuk penuh', async () => {
  await req('POST', '/api/promo-topup/admin', ADMIN, {
    code: 'SEAVI50', discount_type: 'percent', discount_value: 50, provider: 'seavi',
  })
  const r = await req('POST', '/api/seavi/topup', MEMBER, { package_slug: 'seavi_10', promo_code: 'SEAVI50' })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(r.body.promo.pay_base, 8500) // harga paket 17.000
  const hasil = approveTopupRef('seavi_topup', r.body.topup.id, r.body.topup.amount_total, { source: 'qrisgate' })
  assert.equal(hasil.action, 'auto_approved')
  assert.equal(saldo('seavi_balance'), 10)
  assert.equal(redemption('seavi_topup', r.body.topup.id).status, 'used')
})

test('tanpa kode promo perilaku lama: kredit = nominal dibayar termasuk kode unik', async () => {
  const sebelum = saldo('posbot_balance')
  const r = await req('POST', '/api/posbot/topup', MEMBER, { amount: 20000 })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(r.body.promo, null)
  const hasil = approveTopupRef('posbot_topup', r.body.topup.id, r.body.topup.amount_total, { source: 'qrisgate' })
  assert.equal(hasil.action, 'auto_approved')
  assert.equal(saldo('posbot_balance'), sebelum + r.body.topup.amount_total)
})

test('admin list + riwayat memuat pemakaian', async () => {
  const list = await req('GET', '/api/promo-topup/admin/list', ADMIN)
  assert.equal(list.status, 200)
  const hemat = list.body.promos.find((p: any) => p.code === 'HEMAT10')
  assert.equal(hemat.used_count, 1)
  assert.equal(hemat.total_discount_used, 5000)

  const history = await req('GET', '/api/promo-topup/admin/history', ADMIN)
  assert.equal(history.status, 200)
  assert.ok(history.body.history.some((h: any) => h.code === 'HEMAT10' && h.status === 'used'))

  const memberList = await req('GET', '/api/promo-topup/admin/list', MEMBER)
  assert.equal(memberList.status, 403)
})
