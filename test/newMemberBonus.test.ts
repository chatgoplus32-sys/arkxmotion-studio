/**
 * Bonus saldo member baru — sekali seumur akun saat lisensi pertama aktif.
 *
 * Mengunci perilaku uangnya:
 *  1. lisensi pertama akun MONTHLY_LICENSE mengkredit bonus tepat sekali,
 *     tercatat di grant + riwayat saldo (nexabot_topup penanda khusus);
 *  2. replay/approve ganda dan perpanjangan tidak menggandakan;
 *  3. member existing (tanpa klasifikasi) dan member yang sudah pernah
 *     berlisensi sebelum fitur ini tidak dapat bonus retroaktif;
 *  4. kill switch + nominal config admin dihormati;
 *  5. referral 25% tetap berjalan berdampingan (tidak diubah fitur ini).
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

process.env.ARKXMOTION_DB_PATH = ':memory:'
process.env.ALERT_WEBHOOK_URL = ''
const { default: db } = await import('../server/db.js')
const {
  approveLicensePaymentRow,
  classifyNewUser,
  getNewMemberBonusConfig,
  grantNewMemberBonusForLicensePayment,
  setNewMemberBonusAmount,
  setNewMemberBonusEnabled,
} = await import('../server/lib/license.js')
const { AFFILIATE_RATE, assignReferralCode, getAffiliateOverview } = await import('../server/lib/affiliate.js')

after(() => db.close())

let seq = 0
function seedUser(opts: { referredBy?: number; role?: string; classify?: boolean } = {}) {
  seq += 1
  const id = 900000 + seq
  db.prepare(
    'INSERT INTO users (id,email,password,name,role,approved,email_verified,referred_by,referral_code) VALUES (?,?,?,?,?,1,1,?,?)',
  ).run(id, `bonus${id}@example.test`, 'x', `Member ${id}`, opts.role || 'user', opts.referredBy ?? null, null)
  if (opts.classify) classifyNewUser(id)
  return id
}

function seedLicensePayment(userId: number, amount = 75000, status = 'pending') {
  const res = db.prepare(
    'INSERT INTO license_payments (user_id, amount, amount_total, status) VALUES (?, ?, ?, ?)',
  ).run(userId, amount, amount + 137, status)
  return Number(res.lastInsertRowid)
}

function balanceOf(userId: number): number {
  const row = db.prepare('SELECT balance FROM nexabot_balance WHERE user_id = ?').get(userId) as
    | { balance: number }
    | undefined
  return row?.balance ?? 0
}

function grantOf(userId: number) {
  return db.prepare('SELECT * FROM new_member_bonus_grants WHERE user_id = ?').get(userId) as
    | { amount: number; license_payment_id: number; topup_id: number | null; balance_after: number | null; reason: string }
    | undefined
}

function resetBonusConfig() {
  setNewMemberBonusEnabled(true)
  setNewMemberBonusAmount(3000)
}

test('lisensi pertama member baru mengkredit bonus Rp3.000 tepat sekali + tercatat', () => {
  resetBonusConfig()
  const user = seedUser({ classify: true })
  const paymentId = seedLicensePayment(user)

  const r = approveLicensePaymentRow(paymentId, 'velianpay')
  assert.equal(r.ok, true)
  assert.equal(r.bonusAmount, 3000)
  assert.equal(balanceOf(user), 3000)

  const grant = grantOf(user)
  assert.ok(grant, 'baris grant wajib ada')
  assert.equal(grant.amount, 3000)
  assert.equal(grant.license_payment_id, paymentId)
  assert.equal(grant.balance_after, 3000)
  assert.equal(grant.reason, 'Bonus member baru')
  assert.ok(grant.topup_id, 'grant harus menunjuk baris riwayat saldo')

  const riwayat = db.prepare('SELECT amount, status, proof_note, admin_note FROM nexabot_topup WHERE id = ?').get(grant.topup_id) as {
    amount: number; status: string; proof_note: string; admin_note: string
  }
  assert.equal(riwayat.amount, 3000)
  assert.equal(riwayat.status, 'approved')
  assert.equal(riwayat.proof_note, '[bonus-member-baru]')
  assert.match(riwayat.admin_note, /Bonus member baru/)

  const notif = db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE 'Bonus Member Baru%'").get(user) as { n: number }
  assert.equal(notif.n, 1, 'member harus diberi tahu bonusnya masuk')
})

test('replay/approve ganda dan perpanjangan tidak menggandakan bonus', () => {
  resetBonusConfig()
  const user = seedUser({ classify: true })
  const first = seedLicensePayment(user)
  assert.equal(approveLicensePaymentRow(first, 'velianpay').ok, true)
  assert.equal(balanceOf(user), 3000)

  // Webhook replay + approve manual susulan untuk pembayaran yang sama.
  assert.equal(approveLicensePaymentRow(first, 'velianpay').ok, false)
  assert.equal(approveLicensePaymentRow(first, 'manual-admin').ok, false)
  // Panggilan grant langsung pun tidak bisa menggandakan (grant unik).
  assert.equal(grantNewMemberBonusForLicensePayment(first, user), 0)
  assert.equal(balanceOf(user), 3000)

  // Perpanjangan lisensi: aktif seperti biasa, tanpa bonus kedua.
  const renewal = seedLicensePayment(user)
  const r2 = approveLicensePaymentRow(renewal, 'manual')
  assert.equal(r2.ok, true)
  assert.equal(r2.bonusAmount, 0)
  assert.equal(balanceOf(user), 3000)
  const grants = db.prepare('SELECT COUNT(*) AS n FROM new_member_bonus_grants WHERE user_id = ?').get(user) as { n: number }
  assert.equal(grants.n, 1)
})

test('member existing tanpa klasifikasi tidak dapat bonus', () => {
  resetBonusConfig()
  const user = seedUser() // tanpa baris license_memberships = member lama
  const paymentId = seedLicensePayment(user)
  const r = approveLicensePaymentRow(paymentId, 'manual-admin')
  assert.equal(r.ok, true)
  assert.equal(r.bonusAmount, 0)
  assert.equal(balanceOf(user), 0)
  assert.equal(grantOf(user), undefined)
})

test('sudah pernah berlisensi sebelum fitur ini: perpanjangan tidak retroaktif', () => {
  resetBonusConfig()
  const user = seedUser({ classify: true })
  // Lisensi pertama sudah approved sebelum bonus ada (disimulasikan langsung).
  seedLicensePayment(user, 75000, 'approved')
  db.prepare("UPDATE license_memberships SET status = 'ACTIVE', period_start = CURRENT_TIMESTAMP, period_end = datetime('now', '+30 days') WHERE user_id = ?").run(user)

  const renewal = seedLicensePayment(user)
  const r = approveLicensePaymentRow(renewal, 'manual')
  assert.equal(r.ok, true)
  assert.equal(r.bonusAmount, 0)
  assert.equal(balanceOf(user), 0)
  assert.equal(grantOf(user), undefined)
})

test('kill switch mematikan pemberian baru, lisensi tetap aktif', () => {
  resetBonusConfig()
  setNewMemberBonusEnabled(false)
  try {
    assert.equal(getNewMemberBonusConfig().enabled, false)
    const user = seedUser({ classify: true })
    const r = approveLicensePaymentRow(seedLicensePayment(user), 'manual')
    assert.equal(r.ok, true)
    assert.equal(r.bonusAmount, 0)
    assert.equal(balanceOf(user), 0)
    assert.equal(grantOf(user), undefined)
  } finally {
    resetBonusConfig()
  }
})

test('nominal config admin dihormati', () => {
  resetBonusConfig()
  setNewMemberBonusAmount(5000)
  try {
    assert.equal(getNewMemberBonusConfig().amount, 5000)
    const user = seedUser({ classify: true })
    const r = approveLicensePaymentRow(seedLicensePayment(user), 'manual')
    assert.equal(r.bonusAmount, 5000)
    assert.equal(balanceOf(user), 5000)
    assert.equal(grantOf(user)?.amount, 5000)
  } finally {
    resetBonusConfig()
  }
})

test('referral 25% tetap berjalan berdampingan dengan bonus', () => {
  resetBonusConfig()
  assert.equal(AFFILIATE_RATE, 25)
  const referrer = seedUser()
  assignReferralCode(referrer)
  const referred = seedUser({ referredBy: referrer, classify: true })

  const r = approveLicensePaymentRow(seedLicensePayment(referred, 75000), 'velianpay')
  assert.equal(r.ok, true)
  assert.equal(r.bonusAmount, 3000, 'member baru tetap dapat bonusnya')
  assert.equal(balanceOf(referred), 3000)
  assert.equal(getAffiliateOverview(referrer).balance, 18750, 'komisi referral 25% tidak berubah')
})
