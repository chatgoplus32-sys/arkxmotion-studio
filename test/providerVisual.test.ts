import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PROVIDER_VISUALS } from '../src/lib/providerVisual.tsx'
import { NAV_ITEMS } from '../src/lib/navMenu.ts'

const SALDO_SERVICES = ['nexabot', 'seavi', 'posbot', 'kie', 'dirghi', 'sml', 'muller', 'universeai']

test('tiap layanan saldo punya ikon berbeda + penjelasan dipakai untuk apa', () => {
  const icons = SALDO_SERVICES.map((k) => PROVIDER_VISUALS[k]?.icon)
  assert.ok(icons.every(Boolean), 'semua layanan saldo harus punya ikon')
  assert.equal(new Set(icons).size, SALDO_SERVICES.length, 'ikon layanan tidak boleh kembar')
  for (const k of SALDO_SERVICES) {
    assert.ok(PROVIDER_VISUALS[k].dipakai.length > 20, `${k} harus menjelaskan dipakai untuk apa`)
  }
})

test('ikon menu member tidak kembar antar tujuan', () => {
  const seen = new Map<string, string>()
  for (const item of NAV_ITEMS) {
    const prev = seen.get(item.icon)
    assert.ok(!prev, `ikon ${item.icon} dipakai "${prev}" dan "${item.label}"`)
    seen.set(item.icon, item.label)
  }
})
