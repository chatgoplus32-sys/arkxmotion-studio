import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PREMIUM_MODEL_TARIFFS,
  estimatePremiumGenerates,
  buildTopupSummary,
  historyKindLabel,
} from '../src/pages/nexabot-topup/topupGuide.ts'

test('tarif premium sesuai pricing terkini (0,5–2,5 kredit)', () => {
  const byName = Object.fromEntries(PREMIUM_MODEL_TARIFFS.map((t) => [t.name, t.credits]))
  assert.equal(byName['ARKXVids 2.0'], 0.5)
  assert.equal(byName['HappyWAN 15 detik'], 1.5)
  assert.equal(byName['Seedance 2.5 Flash 30 detik'], undefined)
  assert.equal(byName['HappyWan 45 detik'], 2.5)
  assert.equal(byName['Kling Motion Control 3.0'], 1.5)
})

test('perkiraan generate premium dari kredit', () => {
  assert.deepEqual(estimatePremiumGenerates(10), { min: 4, max: 20, label: '±4–20 kali generate' })
  assert.equal(estimatePremiumGenerates(2).min, 0)
  assert.equal(estimatePremiumGenerates(2).max, 4)
})

test('ringkasan premium memperingatkan hangus 48 jam dan bukan saldo/unlimited', () => {
  const s = buildTopupSummary({ kind: 'premium', price: 10000, credits: 10 })
  assert.match(s.expiry, /48 jam/)
  assert.ok(s.warnings.some((w) => /BUKAN saldo Rupiah/.test(w)))
  assert.match(s.gets, /4–20 kali/)
})

test('ringkasan unlimited menegaskan tidak menambah saldo dan model premium tetap berbayar', () => {
  const s = buildTopupSummary({ kind: 'package', price: 119000, days: 30, packageLabel: 'Bulanan' })
  assert.ok(s.warnings.some((w) => /TIDAK menambah saldo/.test(w)))
  assert.ok(s.warnings.some((w) => /tetap berbayar/.test(w)))
})

test('ringkasan saldo membedakan dari unlimited dan premium credit', () => {
  const s = buildTopupSummary({ kind: 'balance', price: 10000, amount: 10000, pricePerGenerate: 150 })
  assert.match(s.gets, /66 kali/)
  assert.ok(s.warnings.some((w) => /BUKAN Paket Unlimited/.test(w)))
  assert.ok(s.warnings.some((w) => /BUKAN Premium Credit/.test(w)))
})

test('label riwayat membedakan tiga jenis pembelian', () => {
  assert.equal(historyKindLabel({ kind: 'balance' }), 'Top up Saldo Rupiah')
  assert.equal(historyKindLabel({ kind: 'unlimited', days: 30, package_slug: 'unlimited_monthly' }), 'Paket Unlimited 30 hari')
  assert.equal(historyKindLabel({ kind: 'balance', package_slug: 'nexavids_10', credits: 10 }), 'Premium Credit 10 kredit')
})

test('alur top up terpisah: Unlimited NexaVids di jalur Premium, bukan Paket ARKX Nxbot', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/pages/NexaBotTopup.tsx', import.meta.url), 'utf8')
  assert.ok(src.includes("judul: 'Unlimited ARKX Nxbot'"), 'kartu Unlimited khusus ARKX Nxbot')
  assert.ok(src.includes("judul: 'Premium Credit & Unlimited NexaVids'"), 'kartu Premium memuat Unlimited NexaVids')
  assert.ok(src.includes('paketNxbot.map'), 'daftar Paket ARKX Nxbot tidak memuat NexaVids')
  assert.ok(src.includes("premiumChoice === 'unlimited'"), 'pilihan Unlimited di dalam jalur Premium')
  assert.ok(src.includes('2. Premium: pilih Credit atau Unlimited NexaVids'))
  const s = buildTopupSummary({ kind: 'package', price: 15000, days: 1, nexavids: true })
  assert.equal(s.kindLabel, 'Unlimited Premium NexaVids 2.0')
  assert.match(s.gets, /ARKXVIDS 2.0 semua mode/)
  assert.equal(
    historyKindLabel({ kind: 'unlimited', days: 1, package_slug: 'unlimited_nexavids_daily' }),
    'Unlimited Premium NexaVids 2.0 1 hari',
  )
})
