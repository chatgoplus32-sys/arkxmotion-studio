import test from 'node:test'
import assert from 'node:assert/strict'
import { formatQuotaExtra, formatQuotaReset, quotaRemainingPercent, quotaUsedPercent, timezoneShort } from '../src/lib/maamQuota.ts'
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

test('quotaUsedPercent: bentuk mentah provider non-Muse (Hark daily, Xiaodou total)', () => {
  assert.equal(quotaUsedPercent(detail({ plan_used_percent: null, ...( { daily: { used: 1, limit: 5 } } as any) })), 20)
  assert.equal(quotaUsedPercent(detail({ plan_used_percent: null, ...( { used: 30, total: 100 } as any) })), 30)
  assert.equal(quotaUsedPercent(detail({ plan_used_percent: null, ...( { percentUsed: 55 } as any) })), 55)
  assert.equal(quotaUsedPercent(detail({ plan_used_percent: null })), null)
  assert.equal(quotaUsedPercent(null), null)
  assert.equal(quotaRemainingPercent(detail({ plan_used_percent: null, ...( { daily: { used: 1, limit: 4 } } as any) })), 75)
})

test('formatQuotaExtra: hanya bila ada data topup', () => {
  // Tanpa saldo absolut: sisa diturunkan dari persen ekstra, BUKAN persen paket.
  assert.equal(
    formatQuotaExtra(detail({ extra_label: 'Kuota tambahan', extra_used_percent: 0, plan_used_percent: 66 })),
    'Ekstra 0% · sisa 100%',
  )
  assert.equal(formatQuotaExtra(detail()), null)
})

test('formatQuotaExtra: nominal sisa dari label upstream (11B tokens left -> sisa 11 M)', () => {
  // Saldo mentah upstream (440 juta) bukan token — label resmi yang dipakai,
  // sama seperti aplikasi Muse ("sisa 11 M token") dan desktop MAAM.
  assert.equal(
    formatQuotaExtra(detail({
      extra_label: 'Additional tokens', extra_value: '0% used (11B tokens left)',
      extra_used_percent: 0, topup_balance: 440_000_000, topup_total: 440_000_000,
      plan_used_percent: 85,
    })),
    'Ekstra 0% · sisa 11 M',
  )
  assert.equal(
    formatQuotaExtra(detail({
      extra_label: 'Token tambahan', extra_value: '0% digunakan (sisa 11 M token)',
      extra_used_percent: 0, topup_balance: 440_000_000,
    })),
    'Ekstra 0% · sisa 11 M',
  )
  assert.equal(
    formatQuotaExtra(detail({
      extra_label: 'Additional tokens', extra_value: '25% used (500M tokens left)',
      extra_used_percent: 25,
    })),
    'Ekstra 25% · sisa 500 jt',
  )
})
