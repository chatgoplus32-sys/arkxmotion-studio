// ─── Test logika harga NexaBot (murni, tanpa DB) ────────────────────────────
// shared/pricing.ts adalah satu-satunya sumber angka tarif: dipakai server
// Express, fungsi Vercel, endpoint publik, dan klien. Test di sini mengunci
// perilaku yang mudah rusak tanpa terlihat:
//  - kunci app_settings varian pertama = kunci LAMA (kompatibilitas data admin);
//  - app_settings kosong / setengah terisi / berisi nilai ngawur tidak pernah
//    membuat harga jadi 0 atau NaN — selalu jatuh ke default per field.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NEXABOT_PACKAGES,
  NEXABOT_PRICING_KEYS,
  NEXABOT_PRICING_SETTING_KEYS,
  NEXABOT_SCOPED_SLUGS,
  NEXABOT_BOOSTER_SLUGS,
  NEXABOT_NEXAVIDS_SLUGS,
  NEXABOT_UNLIMITED_SLUG,
  NEXABOT_OMNI_MODELS,
  NEXABOT_IMAGE_MODELS,
  SEAVI_TOKEN_PRICE,
  SEAVI_MIN_TOPUP,
  SEAVI_PACKAGES,
  describeNexabotPricing,
  findNexabotPackage,
  findSeaviPackage,
  getSeaviCharge,
  isRemovedNexabotModelName,
  isBoosterPackage,
  isNexavidsPackage,
  isBoosterModelName,
  nexabotPackageName,
  parseNexabotPricing,
  validateNexabotPackageValue,
  validateNexabotPricing,
} from '../shared/pricing.js'

test('katalog: slug & kunci app_settings unik, varian pertama pakai kunci lama', () => {
  const slugs = NEXABOT_PACKAGES.map((p) => p.slug)
  assert.equal(new Set(slugs).size, slugs.length, 'slug varian harus unik')

  const keys = NEXABOT_PACKAGES.flatMap((p) => [p.priceKey, p.daysKey])
  assert.equal(new Set(keys).size, keys.length, 'kunci app_settings harus unik')

  // Varian pertama wajib memakai kunci LAMA: harga yang sudah disimpan admin
  // sebelum varian ini ada harus tetap terbaca sebagai paket Mingguan.
  assert.equal(NEXABOT_UNLIMITED_SLUG, NEXABOT_PACKAGES[0].slug)
  assert.equal(NEXABOT_PRICING_KEYS.unlimitedPrice, NEXABOT_PACKAGES[0].priceKey)
  assert.equal(NEXABOT_PRICING_KEYS.unlimitedDays, NEXABOT_PACKAGES[0].daysKey)

  // Daftar kunci yang dibaca server tidak boleh duplikat (dipakai IN / ANY).
  assert.equal(NEXABOT_PRICING_SETTING_KEYS.length, new Set(NEXABOT_PRICING_SETTING_KEYS).size)
  for (const key of [NEXABOT_PRICING_KEYS.price, NEXABOT_PRICING_KEYS.unlimitedPrice, NEXABOT_PRICING_KEYS.unlimitedDays]) {
    assert.ok(NEXABOT_PRICING_SETTING_KEYS.includes(key), `kunci lama ${key} harus ikut dibaca`)
  }
})

test('app_settings kosong → semua harga jatuh ke default', () => {
  const pricing = parseNexabotPricing({})

  assert.equal(pricing.price, 150)
  assert.equal(pricing.packages.length, NEXABOT_PACKAGES.length)
  assert.deepEqual(
    pricing.packages.map((p) => [p.slug, p.label, p.price, p.days]),
    NEXABOT_PACKAGES.map((p) => [p.slug, p.label, p.defaultPrice, p.days]),
  )
  // Field lama tetap mencerminkan varian pertama.
  assert.equal(pricing.unlimitedPrice, pricing.packages[0].price)
  assert.equal(pricing.unlimitedDays, pricing.packages[0].days)
})

test('app_settings null/undefined → tetap default, bukan error', () => {
  for (const saved of [null, undefined]) {
    const pricing = parseNexabotPricing(saved as never)
    assert.equal(pricing.price, 150)
    assert.deepEqual(pricing.packages, parseNexabotPricing({}).packages)
  }
})

test('harga tiap varian dibaca terpisah (tidak saling bocor)', () => {
  const pricing = parseNexabotPricing({
    nexabot_price: '500',
    nexabot_unlimited_price: '45000',
    nexabot_unlimited_days: '10',
    nexabot_unlimited_monthly_price: '99000',
    nexabot_unlimited_monthly_days: '30',
    nexabot_unlimited_yearly_price: '1200000',
    nexabot_unlimited_yearly_days: '365',
  })

  assert.equal(pricing.price, 500)
  assert.deepEqual(
    pricing.packages.map((p) => [p.slug, p.price, p.days]),
    [
      ['unlimited_weekly', 45000, 10],
      ['unlimited_monthly', 99000, 30],
      ['unlimited_yearly', 1200000, 365],
      // Varian ber-scope tidak punya kunci lama, jadi tetap default sampai admin
      // mengubahnya lewat kunci nexabot_unlimited_seedance_daily_*.
      ['unlimited_seedance_daily', 15000, 1],
      ['unlimited_daily', 7000, 1],
      ['unlimited_nexavids_daily', 15000, 1],
    ],
  )
})

test('katalog: Premium Booster = Rp 15.000 / 1 hari, scope booster', () => {
  const booster = NEXABOT_PACKAGES.find((p) => p.slug === 'unlimited_seedance_daily')
  assert.ok(booster, 'varian Booster harus ada di katalog')
  assert.equal(booster.label, 'Booster')
  assert.equal(booster.defaultPrice, 15000)
  assert.equal(booster.days, 1)
  assert.equal(booster.scope, 'booster')
  // Tidak boleh menyelinap ke posisi pertama: `packages[0]` adalah varian utama
  // yang dipakai klien lama (`unlimitedPrice`/`unlimitedDays`).
  assert.ok(NEXABOT_PACKAGES.indexOf(booster) > 0, 'varian baru harus di akhir katalog')

  assert.deepEqual(NEXABOT_BOOSTER_SLUGS, ['unlimited_seedance_daily'])
  assert.deepEqual(NEXABOT_SCOPED_SLUGS, ['unlimited_seedance_daily', 'unlimited_nexavids_daily'])
  assert.equal(isBoosterPackage('unlimited_seedance_daily'), true)
  // Baris legacy (kolom baru, default '') tetap berarti Unlimited semua mode.
  assert.equal(isBoosterPackage(''), false)
  assert.equal(isBoosterPackage(undefined), false)
  assert.equal(isBoosterPackage('unlimited_monthly'), false)

  // Model lama yang sudah dihapus tetap dikenali supaya /deduct bisa menolak
  // klien lama sebelum saldo/paket disentuh.
  for (const model of ['nexadance', 'nexadance_3_0', 'nb:nexadance', 'NEXADANCE', 'seedance', 'seedance-2.5', 'nb:seedance']) {
    assert.equal(isRemovedNexabotModelName(model), true, `${model} harus dikenali sebagai model terhapus`)
  }
  for (const model of ['t2v', 'i2v', 'r2v', 'sfv', 'extend', 'music', '', undefined, null]) {
    assert.equal(isRemovedNexabotModelName(model), false, `${model} bukan model terhapus`)
  }
})

test('Booster membebaskan Omni Flash 1.2, Omni Lama 10s, dan GPT Image', () => {
  assert.deepEqual(NEXABOT_OMNI_MODELS, ['t2v', 'sfv', 'i2v', 'r2v', 'extend'])
  assert.deepEqual(NEXABOT_IMAGE_MODELS, ['gpt-image', 'img'])

  const gratis = ['t2v', 'sfv', 'i2v', 'r2v', 'extend', 'gpt-image', 'img', 'nb:r2v', 'NB:GPT-IMAGE']
  for (const model of gratis) {
    assert.equal(isBoosterModelName(model), true, `${model} harus dibebaskan Booster`)
  }
  // Audio sengaja tidak ikut — Booster dijual sebagai paket visual.
  const tetapBayar = ['nexadance', 'seedance', 'music', 'tts', '', 'unknown-mode', undefined, null]
  for (const model of tetapBayar) {
    assert.equal(isBoosterModelName(model), false, `${model} tidak boleh dibebaskan Booster`)
  }
})

test('harga Booster dibaca dari kunci sendiri', () => {
  const pricing = parseNexabotPricing({
    nexabot_unlimited_seedance_daily_price: '20000',
    nexabot_unlimited_seedance_daily_days: '3',
  })
  const tier = pricing.packages.find((p) => p.slug === 'unlimited_seedance_daily')
  assert.deepEqual([tier?.price, tier?.days], [20000, 3])
  // Nilai tidak menular ke varian lain.
  assert.equal(pricing.packages[0].price, NEXABOT_PACKAGES[0].defaultPrice)
  // Bentuk payload tetap 4 field — klien & test kontrak lain bergantung pada ini.
  assert.deepEqual(Object.keys(tier!), ['slug', 'label', 'price', 'days'])
})

test('kunci lama (data admin sebelum varian ada) terbaca sebagai paket Mingguan', () => {
  const pricing = parseNexabotPricing({ nexabot_unlimited_price: '45000', nexabot_unlimited_days: '14' })

  assert.equal(pricing.unlimitedPrice, 45000)
  assert.equal(pricing.unlimitedDays, 14)
  assert.deepEqual(pricing.packages[0], {
    slug: 'unlimited_weekly',
    label: NEXABOT_PACKAGES[0].label,
    price: 45000,
    days: 14,
  })
  // Varian lain tetap default — nilai lama tidak menular ke tetangganya.
  assert.equal(pricing.packages[1].price, NEXABOT_PACKAGES[1].defaultPrice)
  assert.equal(pricing.packages[2].price, NEXABOT_PACKAGES[2].defaultPrice)
})

test('nilai tidak masuk akal → default per field (harga tidak pernah 0/NaN)', () => {
  const pricing = parseNexabotPricing({
    nexabot_price: 'abc',
    nexabot_unlimited_price: '0',
    nexabot_unlimited_days: '9999',
    nexabot_unlimited_monthly_price: '-100',
    nexabot_unlimited_monthly_days: '',
    nexabot_unlimited_yearly_price: '999999999999',
    nexabot_unlimited_yearly_days: 'NaN',
  })

  assert.equal(pricing.price, 150)
  assert.equal(pricing.packages[0].price, NEXABOT_PACKAGES[0].defaultPrice)
  assert.equal(pricing.packages[0].days, NEXABOT_PACKAGES[0].days)
  assert.equal(pricing.packages[1].price, NEXABOT_PACKAGES[1].defaultPrice)
  assert.equal(pricing.packages[1].days, NEXABOT_PACKAGES[1].days)
  assert.equal(pricing.packages[2].price, NEXABOT_PACKAGES[2].defaultPrice)
  assert.equal(pricing.packages[2].days, NEXABOT_PACKAGES[2].days)

  for (const p of pricing.packages) {
    assert.ok(Number.isFinite(p.price) && p.price > 0, `${p.slug} harga harus angka positif`)
    assert.ok(Number.isInteger(p.days) && p.days > 0, `${p.slug} durasi harus hari bulat`)
  }
})

test('harga dibulatkan ke rupiah utuh', () => {
  const pricing = parseNexabotPricing({ nexabot_unlimited_price: '35000.6', nexabot_price: '249.5' })
  assert.equal(pricing.packages[0].price, 35001)
  assert.equal(pricing.price, 250)
})

test('validateNexabotPricing: nilai wajar lolos, di luar batas dapat pesan', () => {
  assert.equal(validateNexabotPricing('price', 250), null)
  assert.equal(validateNexabotPricing('unlimitedPrice', 35000), null)
  assert.equal(validateNexabotPricing('unlimitedDays', 365), null)

  for (const [key, value] of [['price', 0], ['price', 10_000_001], ['unlimitedPrice', 0], ['unlimitedDays', 0], ['unlimitedDays', 366]] as const) {
    const message = validateNexabotPricing(key, value)
    assert.ok(message, `${key}=${value} harus ditolak`)
    assert.match(message, new RegExp(key))
    assert.match(message, /antara/)
  }

  for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.ok(validateNexabotPricing('price', value), 'NaN/Infinity harus ditolak')
  }
})

test('validateNexabotPackageValue: batas yang sama untuk semua varian', () => {
  assert.equal(validateNexabotPackageValue('price', 1), null)
  assert.equal(validateNexabotPackageValue('price', 100_000_000), null)
  assert.equal(validateNexabotPackageValue('days', 1), null)
  assert.equal(validateNexabotPackageValue('days', 365), null)

  assert.match(validateNexabotPackageValue('price', 0)!, /harga paket/)
  assert.match(validateNexabotPackageValue('price', 100_000_001)!, /harga paket/)
  assert.match(validateNexabotPackageValue('days', 0)!, /durasi paket/)
  assert.match(validateNexabotPackageValue('days', 366)!, /durasi paket/)
})

test('findNexabotPackage: slug dikenal / kosong (klien lama) / asing', () => {
  assert.equal(findNexabotPackage('unlimited_yearly')?.slug, 'unlimited_yearly')
  // Tanpa slug = klien lama → varian utama, bukan error.
  assert.equal(findNexabotPackage()?.slug, NEXABOT_UNLIMITED_SLUG)
  assert.equal(findNexabotPackage('')?.slug, NEXABOT_UNLIMITED_SLUG)
  assert.equal(findNexabotPackage(null)?.slug, NEXABOT_UNLIMITED_SLUG)
  // Slug asing harus undefined supaya route bisa menolak (bukan diam-diam
  // menagih paket utama).
  assert.equal(findNexabotPackage('unlimited_harian'), undefined)
})

test('nama varian & pesan admin memakai label katalog', () => {
  assert.equal(nexabotPackageName('unlimited_monthly', 30), `${NEXABOT_PACKAGES[1].label} 30 hari`)
  assert.equal(nexabotPackageName('unlimited_harian', 3), 'Unlimited 3 hari')
  assert.equal(nexabotPackageName(undefined, 7), 'Unlimited 7 hari')

  const message = describeNexabotPricing(parseNexabotPricing({ nexabot_price: '500' }))
  assert.match(message, /Rp 500\/generate/)
  for (const plan of NEXABOT_PACKAGES) {
    assert.ok(message.includes(plan.label), `pesan harus menyebut paket ${plan.label}`)
  }
})

test('katalog Seavi: 1 token Rp 1.700, paket 3.400=2 & 8.500=5', () => {
  assert.equal(SEAVI_TOKEN_PRICE, 1700)
  assert.equal(SEAVI_MIN_TOPUP, 3400)

  const slugs = SEAVI_PACKAGES.map((p) => p.slug)
  assert.equal(new Set(slugs).size, slugs.length, 'slug paket harus unik')
  assert.deepEqual(
    SEAVI_PACKAGES.map((p) => [p.slug, p.price, p.tokens]),
    [['seavi_2', 3400, 2], ['seavi_3', 5100, 3], ['seavi_4', 6800, 4], ['seavi_5', 8500, 5], ['seavi_10', 17000, 10], ['seavi_25', 42500, 25], ['seavi_50', 85000, 50]],
  )
  // Harga paket harus persis tokens × harga token.
  for (const plan of SEAVI_PACKAGES) {
    assert.equal(plan.price, plan.tokens * SEAVI_TOKEN_PRICE)
  }
})

test('findSeaviPackage: slug dikenal / kosong / asing', () => {
  assert.equal(findSeaviPackage('seavi_2')?.tokens, 2)
  assert.equal(findSeaviPackage('seavi_3')?.tokens, 3)
  assert.equal(findSeaviPackage('seavi_4')?.tokens, 4)
  assert.equal(findSeaviPackage('seavi_5')?.tokens, 5)
  assert.equal(findSeaviPackage('seavi_50')?.tokens, 50)
  assert.equal(findSeaviPackage(), undefined)
  assert.equal(findSeaviPackage(''), undefined)
  assert.equal(findSeaviPackage('seavi_100'), undefined)
})

test('getSeaviCharge: model 1 token & 2 token sesuai katalog, default 1 token', () => {
  // Katalog Seavi dashboard 20 Des 2026 (27 model Aktif): 18 model 1 token,
  // 9 model 2 token. sd2_omni_s15 & kling4_server19 sudah dicabut upstream.
  for (const id of [
    'motion_control_v3_server19_15dtk',
    'kling3_server10',
    'kling21pro_server10',
    'grok_imagine_s15',
    'sora2_server10',
    'seedance2_multi_s15',
    'seedance2_mini_omni_server23',
    'kling25_turbo_server23',
    'wan30_omni_server23',
    'gpt_image_2_server15',
    'nano_banana_2_lite_server15',
    'nano_banana_2_server15',
    'nano_banana_pro_server15',
    'seavi_image_server15',
    'seedream_4_server15',
    'seedream_4_5_server15',
  ]) {
    assert.equal(getSeaviCharge(id), 1, `${id} harus 1 token`)
  }
  // Dashboard 20 Des 2026: sembilan model menagih 2 token.
  for (const id of [
    'gemini_omni_12_server10',
    'gemini_omni_server19',
    'happywan_server19',
    'seedance2_omni_server10',
    'seedance25_server10',
    'motion_control_v3_server10_30dtk',
    'wan30_prime_server19',
    'wan30_server19',
    'wan3_server23',
  ]) {
    assert.equal(getSeaviCharge(id), 2, `${id} harus 2 token`)
    assert.equal(getSeaviCharge(`sv:${id}`), 2, `prefix sv: ${id} harus 2 token`)
  }
  // Prefix sv: dari client dinormalisasi dulu.
  assert.equal(getSeaviCharge('sv:wan30_server19'), 2)
  assert.equal(getSeaviCharge('sv:kling21pro_server10'), 1)
  assert.equal(getSeaviCharge('model_baru_xx'), 1)
  assert.equal(getSeaviCharge(), 1)
  assert.equal(getSeaviCharge(''), 1)
})

test('getSeaviCharge selaras dengan spec.tokens src/lib/seavi.ts', async () => {
  // Kontrak silang: angka deduct server HARUS sama dengan bobot `tokens`
  // di SEAVI_MODELS / SEAVI_IMAGE_MODELS.
  const { SEAVI_MODELS, SEAVI_IMAGE_MODELS } = await import('../src/lib/seavi.js')
  const specs = [...Object.values(SEAVI_MODELS), ...Object.values(SEAVI_IMAGE_MODELS)]
  assert.ok(specs.length > 0)
  for (const spec of specs) {
    assert.equal(
      getSeaviCharge(spec.id),
      spec.tokens,
      `charge ${spec.id} harus ${spec.tokens} token`,
    )
  }
})


test('katalog: Unlimited Harian = Rp 7.000 / 1 hari, semua mode (bukan Booster)', () => {
  const harian = NEXABOT_PACKAGES.find((p) => p.slug === 'unlimited_daily')
  assert.ok(harian, 'varian Harian harus ada di katalog')
  assert.equal(harian.label, 'Harian')
  assert.equal(harian.defaultPrice, 7000)
  assert.equal(harian.days, 1)
  assert.equal(harian.scope || 'all', 'all', 'Harian membebaskan semua mode')
  assert.equal(isBoosterPackage('unlimited_daily'), false)
  assert.equal(NEXABOT_SCOPED_SLUGS.includes('unlimited_daily'), false)
  assert.equal(findNexabotPackage('unlimited_daily')?.slug, 'unlimited_daily')
  assert.equal(nexabotPackageName('unlimited_daily', 1), 'Harian 1 hari')

  const pricing = parseNexabotPricing({
    nexabot_unlimited_daily_price: '9000',
    nexabot_unlimited_daily_days: '2',
  })
  const tier = pricing.packages.find((p) => p.slug === 'unlimited_daily')
  assert.deepEqual([tier?.price, tier?.days], [9000, 2], 'harga/durasi dibaca dari kunci sendiri')
  assert.equal(pricing.packages[0].price, NEXABOT_PACKAGES[0].defaultPrice, 'tidak menular ke varian lain')
})


test('katalog: Unlimited Premium NexaVids 2.0 = Rp15.000 / 1 hari, scope nexavids', () => {
  const paket = NEXABOT_PACKAGES.find((p) => p.slug === 'unlimited_nexavids_daily')
  assert.ok(paket, 'varian Premium NexaVids harus ada di katalog')
  assert.equal(paket.label, 'Premium NexaVids 2.0')
  assert.equal(paket.defaultPrice, 15000)
  assert.equal(paket.days, 1)
  assert.equal(paket.scope, 'nexavids')
  assert.deepEqual(NEXABOT_NEXAVIDS_SLUGS, ['unlimited_nexavids_daily'])
  assert.equal(isNexavidsPackage('unlimited_nexavids_daily'), true)
  assert.equal(isNexavidsPackage('unlimited_monthly'), false)
  assert.equal(nexabotPackageName('unlimited_nexavids_daily', 1), 'Premium NexaVids 2.0 1 hari')
})
