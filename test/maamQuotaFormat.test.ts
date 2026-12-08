import test from 'node:test'
import assert from 'node:assert/strict'
import { formatCompactTokens, formatQuotaExtra, formatQuotaReset, quotaRemainingPercent, timezoneShort } from '../src/lib/maamQuota.ts'
import type { MaamQuotaDetail } from '../src/lib/maam.ts'

function detail(overrides: Partial<MaamQuotaDetail> = {}): MaamQuotaDetail {
  return {
    plan_label: 'Paket gratis',
    plan_value: 'Terpakai 66%',
    plan_subtext: null,
    plan_used_percent: 66,
    extra_label: null,
    extra_value: null,
    extra_subtext: null,
    extra_used_percent: null,
    topup_balance: null,
    topup_total: null,
    resets_at_ms: null,
    ...overrides,
  }
}

test('timezoneShort: segmen terakhir setelah /', () => {
  assert.equal(timezoneShort('America/New_York'), 'New_York')
  assert.equal(timezoneShort('Asia/Singapore'), 'Singapore')
  assert.equal(timezoneShort('Asia/Jakarta'), 'Jakarta')
  assert.equal(timezoneShort(null), null)
  assert.equal(timezoneShort('  '), null)
})

test('formatQuotaReset: tanggal absolut dari resets_at_ms', () => {
  const now = new Date('2026-12-08T10:00:00Z')
  const reset = new Date('2026-12-11T12:00:00Z')
  const text = formatQuotaReset(detail({ resets_at_ms: reset.getTime() }), now)
  assert.ok(text?.startsWith('Batas mingguan diatur ulang pada '))
  assert.ok(text?.includes(reset.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })))
})

test('formatQuotaReset: fallback ke plan_subtext bila tidak ada resets_at_ms', () => {
  assert.equal(
    formatQuotaReset(detail({ plan_subtext: 'Diatur ulang sekitar 3 hari lagi' })),
    'Diatur ulang sekitar 3 hari lagi',
  )
  assert.equal(formatQuotaReset(detail()), null)
  assert.equal(formatQuotaReset(null), null)
})

test('quotaRemainingPercent: 100 - terpakai, dijepit 0..100', () => {
  assert.equal(quotaRemainingPercent(detail({ plan_used_percent: 66 })), 34)
  assert.equal(quotaRemainingPercent(detail({ plan_used_percent: 100 })), 0)
  assert.equal(quotaRemainingPercent(detail({ plan_used_percent: null })), null)
  assert.equal(quotaRemainingPercent(null), null)
})

test('formatQuotaExtra: hanya bila ada data topup', () => {
  // Tanpa saldo absolut: sisa diturunkan dari persen ekstra, BUKAN persen paket.
  assert.equal(
    formatQuotaExtra(detail({ extra_label: 'Kuota tambahan', extra_used_percent: 0, plan_used_percent: 66 })),
    'Ekstra 0% · sisa 100%',
  )
  assert.equal(formatQuotaExtra(detail()), null)
})

test('formatQuotaExtra: sisa token absolut ala referensi (Ekstra 0% · sisa 11 M)', () => {
  assert.equal(
    formatQuotaExtra(detail({
      extra_label: 'Kuota tambahan', extra_used_percent: 0,
      topup_balance: 11_000_000, topup_total: 11_000_000, plan_used_percent: 66,
    })),
    'Ekstra 0% · sisa 11 M',
  )
  assert.equal(
    formatQuotaExtra(detail({ extra_label: 'Kuota tambahan', extra_used_percent: 25, topup_balance: 1_500_000 })),
    'Ekstra 25% · sisa 1.5 M',
  )
})

test('formatCompactTokens: M/B/rb', () => {
  assert.equal(formatCompactTokens(11_000_000), '11 M')
  assert.equal(formatCompactTokens(2_500_000_000), '2.5 B')
  assert.equal(formatCompactTokens(45_000), '45 rb')
  assert.equal(formatCompactTokens(900), '900')
})
