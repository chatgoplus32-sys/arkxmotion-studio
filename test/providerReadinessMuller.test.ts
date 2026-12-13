import test from 'node:test'
import assert from 'node:assert/strict'
const { isProviderCardReady, providerStatusLabel } = await import('../src/lib/providerReadiness.ts')

test('kartu ARKX Muller siap dipakai bila sesi server tersedia', () => {
  const base = { keys: {} as any }
  assert.equal(isProviderCardReady({ pid: 'muller' as any, ...base, mullerServerReady: true }), true)
  assert.equal(isProviderCardReady({ pid: 'muller' as any, ...base, mullerServerReady: false }), false)
  assert.equal(providerStatusLabel({ ready: true }), 'Siap dipakai')
  // Provider lain tidak ikut berubah
  assert.equal(isProviderCardReady({ pid: 'nexabot' as any, ...base }), false)
})
