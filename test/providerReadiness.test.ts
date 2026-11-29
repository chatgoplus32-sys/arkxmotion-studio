import test from 'node:test'
import assert from 'node:assert/strict'
import { isProviderCardReady, providerStatusLabel } from '../src/lib/providerReadiness.js'

const keysKosong = {} as any

function input(overrides: Record<string, unknown> = {}) {
  return {
    pid: 'posbot' as const,
    keys: keysKosong,
    nexabotServerReady: false,
    seaviServerReady: false,
    posbotServerReady: false,
    ...overrides,
  }
}

test('kartu PosBot siap dipakai saat kunci server tersedia tanpa API key member', () => {
  assert.equal(isProviderCardReady(input({ posbotServerReady: true })), true)
})

test('kartu PosBot tetap perlu kunci saat kunci server tidak tersedia', () => {
  assert.equal(isProviderCardReady(input()), false)
})

test('provider lain tidak berubah', () => {
  assert.equal(isProviderCardReady(input({ pid: 'nexabot', nexabotServerReady: true })), true)
  assert.equal(isProviderCardReady(input({ pid: 'seavi', seaviServerReady: true })), true)
  assert.equal(isProviderCardReady(input({ pid: 'roboneo' })), false)
})

test('member dengan saldo PosBot kosong diberi label perlu saldo, bukan perlu API key', () => {
  assert.equal(
    providerStatusLabel({ ready: false, serverReason: 'Saldo PosBot kosong — top up dulu, atau pakai API key PosBot milik Anda sendiri' }),
    'Perlu saldo',
  )
})

test('kunci server belum diatur admin diberi label belum tersedia', () => {
  assert.equal(
    providerStatusLabel({ ready: false, serverReason: 'Kunci PosBot milik server belum diatur admin' }),
    'Belum tersedia',
  )
})

test('tanpa alasan dari server, label lama tetap dipakai', () => {
  assert.equal(providerStatusLabel({ ready: false, serverReason: null }), 'Perlu API key')
  assert.equal(providerStatusLabel({ ready: true }), 'Siap dipakai')
})
