// ─── Jalur kredensial NexaBot: selalu server bila relay siap ───────────────
//
// Keputusan operator: semua generate ARKX Nxbot berjalan lewat server dengan
// session pool milik operator (sama seperti bulk Affiliate Automation),
// untuk member berpakat maupun bersaldo. Billing tetap di /deduct: paket
// yang menanggung model = Rp0, tanpa paket = saldo terpotong per generate.
// Kunci pribadi hanya cadangan bila relay server belum siap.
import test from 'node:test'
import assert from 'node:assert/strict'
import { nexabotPreferServerKey } from '../src/lib/nexabotWallet.js'

test('paket aktif → kunci server walau member punya API key sendiri', () => {
  assert.equal(
    nexabotPreferServerKey({ hasOwnKey: true, serverReady: true, coveredByPackage: true }),
    true
  )
})

test('tanpa paket pun → tetap kunci server bila relay siap (billing saldo lewat /deduct)', () => {
  assert.equal(
    nexabotPreferServerKey({ hasOwnKey: true, serverReady: true, coveredByPackage: false }),
    true
  )
  assert.equal(
    nexabotPreferServerKey({ hasOwnKey: true, serverReady: true, coveredByPackage: false, isAdmin: true }),
    true
  )
})

test('tanpa kunci pribadi → kunci server selama relay menyatakan siap', () => {
  assert.equal(
    nexabotPreferServerKey({ hasOwnKey: false, serverReady: true, coveredByPackage: false }),
    true
  )
})

test('relay belum siap → tidak pernah memaksa jalur server', () => {
  assert.equal(
    nexabotPreferServerKey({ hasOwnKey: false, serverReady: false, coveredByPackage: true }),
    false
  )
  assert.equal(
    nexabotPreferServerKey({ hasOwnKey: true, serverReady: false, coveredByPackage: true }),
    false
  )
})
