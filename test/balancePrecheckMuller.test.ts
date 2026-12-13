/**
 * SEGEL: pre-check saldo ARKX Muller tidak boleh menyuruh member menambah API
 * key di halaman Providers — Muller server-managed (kunci operator di
 * System Settings). Dengan kunci server tersedia, precheck harus lolos.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
const { precheckProviderBalance } = await import('../src/lib/balancePrecheck.ts')

test('muller: lolos bila kunci server tersedia', async () => {
  const r = await precheckProviderBalance('muller', 2500, { serverKey: true })
  assert.equal(r.ok, true)
})

test('muller: tanpa key/server mengarahkan ke System Settings, bukan Providers', async () => {
  const r = await precheckProviderBalance('muller', 2500, {})
  assert.equal(r.ok, false)
  assert.match(String(r.error), /System Settings|Login dulu/)
  assert.ok(!/Tambahkan di halaman Providers/.test(String(r.error)))
})

test('biaya nol selalu lolos', async () => {
  assert.equal((await precheckProviderBalance('muller', 0, {})).ok, true)
})
