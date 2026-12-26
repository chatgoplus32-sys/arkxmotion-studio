/**
 * Saldo komisi affiliate → pengajuan beli paket/saldo (approval manual admin
 * di approval top up, tanpa payment gateway/QRIS). Mengunci: harga katalog
 * existing, saldo direservasi saat pending dan paket BELUM aktif, approve
 * admin baru aktif, reject saldo kembali, idempoten per key, dan pembelian
 * dari komisi tidak menghasilkan komisi berulang untuk referrer pembeli.
 */
import test, { after, before } from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
process.env.JWT_SECRET = 'test-affiliate-redeem'
const { default: db } = await import('../server/db.js')
const {
  AffiliateError,
  ensureAffiliateAccount,
  getAffiliateBalances,
  getAffiliateRedeemOptions,
  listAffiliatePackagePurchases,
  redeemAffiliateBalance,
} = await import('../server/lib/affiliate.js')
const adminTopupRoutes = (await import('../server/routes/adminTopup.js')).default

const app = express()
app.use(express.json())
app.use('/api/admin/topup', adminTopupRoutes)
let server: ReturnType<typeof app.listen>
let base = ''
before(async () => {
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as any).port}`
})
after(() => { server.close(); db.close() })

let adminSeq = 0
async function adminDecision(action: 'approve' | 'reject', topupId: number) {
  adminSeq += 1
  const adminId = 820000 + adminSeq
  db.prepare('INSERT INTO users (id,email,password,name,role,approved,email_verified) VALUES (?,?,?,?,?,1,1)')
    .run(adminId, `admin${adminId}@example.test`, 'x', 'Admin', 'admin')
  const token = jwt.sign({ id: adminId, email: `admin${adminId}@example.test`, role: 'admin' }, 'test-affiliate-redeem')
  const res = await fetch(`${base}/api/admin/topup/${action}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ id: topupId, provider: 'nexabot', admin_note: action === 'approve' ? 'Disetujui' : 'Ditolak tes' }),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

let seq = 0
function seedMember(balance: number, referredBy?: number) {
  seq += 1
  const id = 810000 + seq
  db.prepare(
    'INSERT INTO users (id,email,password,name,role,approved,email_verified,referred_by) VALUES (?,?,?,?,?,1,1,?)',
  ).run(id, `redeem${id}@example.test`, 'x', `Member ${id}`, 'user', referredBy ?? null)
  ensureAffiliateAccount(id)
  db.prepare('UPDATE affiliate_accounts SET balance = ?, total_earned = ? WHERE user_id = ?').run(balance, balance, id)
  return id
}
const affBalance = (id: number) =>
  (db.prepare('SELECT balance, total_spent_packages FROM affiliate_accounts WHERE user_id = ?').get(id) as any)

test('katalog redeem memakai harga existing, Booster tutup tidak dijual', () => {
  const opsi = getAffiliateRedeemOptions()
  assert.equal(opsi.minBalanceTopup, 10000)
  const nexavids = opsi.packages.find((p) => p.slug === 'unlimited_nexavids_daily')
  assert.ok(nexavids)
  assert.equal(nexavids.price, 15000)
  assert.equal(nexavids.days, 1)
  assert.ok(!opsi.packages.some((p) => p.slug === 'unlimited_seedance_daily'))
  assert.ok(opsi.premiumPacks.some((p) => p.slug === 'nexavids_10' && p.price === 10000 && p.credits === 10))
})

test('ajukan Unlimited dari komisi: pending direservasi, approve admin baru aktif, idempoten', async () => {
  const referrer = seedMember(0)
  const member = seedMember(50000, referrer)
  const hasil = redeemAffiliateBalance(member, {
    kind: 'unlimited', slug: 'unlimited_nexavids_daily', idempotencyKey: 'beli-nexavids-1',
  })
  assert.equal(hasil.amount, 15000)
  assert.equal(hasil.balanceAfter, 35000)
  assert.equal(hasil.idempoten, false)
  assert.equal(hasil.status, 'pending')
  // Reservasi: saldo tersedia turun, belum dihitung terpakai, paket belum aktif.
  assert.deepEqual(affBalance(member), { balance: 35000, total_spent_packages: 0 })
  assert.equal(getAffiliateBalances(member).reserved, 15000)

  const topup = db.prepare('SELECT * FROM nexabot_topup WHERE id = ?').get(hasil.topupId) as any
  assert.equal(topup.status, 'pending', 'muncul di approval top up admin')
  assert.equal(topup.kind, 'unlimited')
  assert.equal(topup.package_slug, 'unlimited_nexavids_daily')
  assert.ok(!topup.expires_at, 'belum aktif sebelum approve')
  const notifAdmin = db.prepare("SELECT title FROM notifications WHERE target = 'admins' ORDER BY id DESC LIMIT 1").get() as any
  assert.match(notifAdmin.title, /Approval Top Up/)

  // Retry key sama: hasil lama, tidak potong lagi, tidak paket dobel.
  const ulang = redeemAffiliateBalance(member, {
    kind: 'unlimited', slug: 'unlimited_nexavids_daily', idempotencyKey: 'beli-nexavids-1',
  })
  assert.equal(ulang.idempoten, true)
  assert.equal(ulang.id, hasil.id)
  assert.equal(affBalance(member).balance, 35000)
  assert.equal(listAffiliatePackagePurchases(member).length, 1)

  // Tidak ada komisi berulang untuk referrer dari pembelian komisi sendiri.
  assert.equal(affBalance(referrer).balance, 0)
  const komisi = db.prepare(
    "SELECT COUNT(*) AS n FROM affiliate_transaction_commissions WHERE ref_table = 'nexabot_topup' AND ref_id = ?",
  ).get(hasil.topupId) as { n: number }
  assert.equal(komisi.n, 0)

  // Admin approve di approval top up -> paket aktif, reservasi selesai.
  const approve = await adminDecision('approve', hasil.topupId!)
  assert.equal(approve.status, 200, JSON.stringify(approve.body))
  const topupAktif = db.prepare('SELECT * FROM nexabot_topup WHERE id = ?').get(hasil.topupId) as any
  assert.equal(topupAktif.status, 'approved')
  assert.ok(topupAktif.expires_at > new Date().toISOString().replace('T', ' ').slice(0, 19))
  assert.equal(listAffiliatePackagePurchases(member)[0].status, 'completed')
  assert.deepEqual(affBalance(member), { balance: 35000, total_spent_packages: 15000 })

  // Approve kedua tidak dobel aktif/komisi.
  const approveLagi = await adminDecision('approve', hasil.topupId!)
  assert.equal(approveLagi.status, 404)

  const balances = getAffiliateBalances(member)
  assert.equal(balances.reserved, 0)
  assert.equal(balances.spentPackages, 15000)
  assert.equal(balances.totalEarned, 50000)
})

test('saldo Rupiah approve masuk; Premium Credit reject saldo komisi kembali', async () => {
  const member = seedMember(40000)
  const saldo = redeemAffiliateBalance(member, { kind: 'balance', amount: 20000, idempotencyKey: 'beli-saldo-1' })
  assert.equal(saldo.balanceAfter, 20000)
  assert.equal(saldo.status, 'pending')
  assert.equal(db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(member), undefined, 'saldo belum masuk sebelum approve')
  const approveSaldo = await adminDecision('approve', saldo.topupId!)
  assert.equal(approveSaldo.status, 200, JSON.stringify(approveSaldo.body))
  const wallet = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(member) as { balance: number }
  assert.equal(wallet.balance, 20000)

  const premium = redeemAffiliateBalance(member, { kind: 'premium', slug: 'nexavids_10', idempotencyKey: 'beli-premium-1' })
  assert.equal(premium.amount, 10000)
  assert.equal(premium.balanceAfter, 10000)
  assert.equal(db.prepare('SELECT units_remaining FROM nexabot_premium_lot WHERE user_id = ?').get(member), undefined, 'premium belum aktif sebelum approve')
  const rejectPremium = await adminDecision('reject', premium.topupId!)
  assert.equal(rejectPremium.status, 200, JSON.stringify(rejectPremium.body))
  assert.equal(affBalance(member).balance, 20000, 'saldo komisi kembali sesudah reject')
  assert.equal(getAffiliateBalances(member).reserved, 0)
  assert.equal(listAffiliatePackagePurchases(member).length, 2)
  assert.equal(listAffiliatePackagePurchases(member)[0].status, 'rejected')
  // Reject kedua tidak mengembalikan saldo dobel.
  assert.equal((await adminDecision('reject', premium.topupId!)).status, 404)
  assert.equal(affBalance(member).balance, 20000)

  // Ajukan lagi lalu approve: lot Premium Credit baru aktif sesudah approve.
  const premium2 = redeemAffiliateBalance(member, { kind: 'premium', slug: 'nexavids_10', idempotencyKey: 'beli-premium-2' })
  assert.equal((await adminDecision('approve', premium2.topupId!)).status, 200)
  const lot = db.prepare('SELECT units_remaining FROM nexabot_premium_lot WHERE user_id = ?').get(member) as { units_remaining: number }
  assert.equal(lot.units_remaining, 40) // 10 kredit × 4 unit
})

test('saldo kurang / nominal kecil / slug asing ditolak tanpa perubahan', () => {
  const member = seedMember(10000)
  assert.throws(
    () => redeemAffiliateBalance(member, { kind: 'unlimited', slug: 'unlimited_monthly', idempotencyKey: 'beli-mahal-1' }),
    AffiliateError,
  )
  assert.throws(
    () => redeemAffiliateBalance(member, { kind: 'balance', amount: 5000, idempotencyKey: 'beli-kecil-1' }),
    AffiliateError,
  )
  assert.throws(
    () => redeemAffiliateBalance(member, { kind: 'premium', slug: 'tidak-ada', idempotencyKey: 'beli-asing-1' }),
    AffiliateError,
  )
  assert.equal(affBalance(member).balance, 10000)
  assert.equal(listAffiliatePackagePurchases(member).length, 0)
})
