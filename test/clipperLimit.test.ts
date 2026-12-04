import test from 'node:test'
import assert from 'node:assert/strict'
import { clipperLimitFromMasterCheck, clipperLimitFromWallet } from '../src/lib/clipperLimit.js'
import { CLIPPER_UNLIMITED_FALLBACK, type ClipperWallet } from '../src/lib/clipperWallet.js'

function wallet(overrides: Partial<ClipperWallet> = {}): ClipperWallet {
  return {
    balance: 50000,
    clip_price: 1500,
    presets: [25000, 50000],
    min_topup: 10000,
    max_topup: 5000000,
    unlimited: { active: false, expires_at: null, daily_quota: 0, used_today: 0, remaining_today: 0 },
    unlimited_packages: CLIPPER_UNLIMITED_FALLBACK,
    server_key: { available: true },
    ...overrides,
  }
}

test('kunci server valid → status aktif dengan detail upstream', () => {
  const hasil = clipperLimitFromMasterCheck({ valid: true, detail: 'saldo akun cuplik Rp 1.000.000' })
  assert.equal(hasil.state, 'active')
  assert.match(hasil.detail, /kunci server Clipper valid/i)
  assert.match(hasil.detail, /Rp 1\.000\.000/)
})

test('kunci server transient → failed, ditolak → invalid', () => {
  assert.equal(clipperLimitFromMasterCheck({ valid: false, transient: true }).state, 'failed')
  const tolak = clipperLimitFromMasterCheck({ valid: false, detail: '401 unauthorized' })
  assert.equal(tolak.state, 'invalid')
  assert.match(tolak.detail, /401 unauthorized/)
  assert.match(clipperLimitFromMasterCheck({ valid: false }).detail, /perbarui di Settings/)
  assert.equal(clipperLimitFromMasterCheck(null).state, 'failed')
})

test('wallet tanpa kunci server → failed dengan petunjuk Settings', () => {
  const hasil = clipperLimitFromWallet(wallet({ server_key: { available: false, reason: 'Kunci belum diatur' } }))
  assert.equal(hasil.state, 'failed')
  assert.equal(hasil.detail, 'Kunci belum diatur')
})

test('saldo & unlimited ditampilkan sebagai limit', () => {
  const biasa = clipperLimitFromWallet(wallet())
  assert.equal(biasa.state, 'active')
  assert.equal(biasa.balance, 50000)
  assert.match(biasa.detail, /Rp 50\.000/)
  assert.match(biasa.detail, /Rp 1\.500\/klip/)

  const unlimited = clipperLimitFromWallet(wallet({
    unlimited: { active: true, expires_at: null, daily_quota: 20, used_today: 5, remaining_today: 15 },
  }))
  assert.equal(unlimited.state, 'active')
  assert.match(unlimited.detail, /Unlimited sisa 15\/20/)
})

test('kuota unlimited habis → tetap aktif bila saldo ada; habis semua → empty', () => {
  const habisKuota = clipperLimitFromWallet(wallet({
    unlimited: { active: true, expires_at: null, daily_quota: 20, used_today: 20, remaining_today: 0 },
  }))
  assert.equal(habisKuota.state, 'active')
  assert.match(habisKuota.detail, /kuota Unlimited hari ini habis/)

  const miskin = clipperLimitFromWallet(wallet({ balance: 0 }))
  assert.equal(miskin.state, 'empty')
  assert.match(miskin.detail, /top up/i)
})

test('wallet gagal dimuat → failed', () => {
  assert.equal(clipperLimitFromWallet(null).state, 'failed')
})
