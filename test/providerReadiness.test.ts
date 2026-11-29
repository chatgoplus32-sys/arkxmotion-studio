import test from 'node:test'
import assert from 'node:assert/strict'
import { isProviderCardReady } from '../src/lib/providerReadiness.js'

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
