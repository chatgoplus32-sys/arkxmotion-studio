// ─── HappyWAN: billing Premium Credit (ARKX Nxbot) ─────────────────────────
// Docs Premium Generator (/api/v1/premium, model happywan): 0,5 premium credit (10 dtk) / 0,75 (15 dtk), hanya
// Premium Credit, refund otomatis bila gagal. Yang dikunci di sini: model
// dikenali sebagai premium, tarif member 10s/15s, dan unit lot yang dipotong
// (lot premium = setengah kredit → 15 dtk = 2 unit).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NEXABOT_MODEL_PRICES,
  isHappywanModelName,
  isPremiumCreditModelName,
  premiumUnitsForModel,
} from '../shared/pricing.ts'

test('happywan dikenali sebagai model premium, bukan paket Unlimited', () => {
  assert.equal(isHappywanModelName('happywan'), true)
  assert.equal(isHappywanModelName('happywan_15s'), true)
  assert.equal(isHappywanModelName('nexavids_t2v'), false)
  assert.equal(isPremiumCreditModelName('happywan'), true)
  assert.equal(isPremiumCreditModelName('happywan_15s'), true)
  assert.equal(isPremiumCreditModelName('nexavids_i2v'), true)
  assert.equal(isPremiumCreditModelName('t2v'), false)
})

test('tarif member: 10 dtk Rp500 (0,5 cr / 2 unit), 15 dtk Rp1.500 (1,5 cr / 6 unit)', () => {
  assert.equal(NEXABOT_MODEL_PRICES.happywan, 500)
  assert.equal(NEXABOT_MODEL_PRICES.happywan_15s, 1500)
  assert.equal(premiumUnitsForModel('happywan'), 2)
  assert.equal(premiumUnitsForModel('happywan_15s'), 6)
  // Model premium lain tidak berubah.
  assert.equal(premiumUnitsForModel('nexavids_t2v'), 2)
})
