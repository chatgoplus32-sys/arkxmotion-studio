// ─── Mesin naskah V2 (Fase 1 Paket 6, 29 Des 2026) ───────────────────────
// Mengunci kontrak desain Paket 6: parametrik 6 gaya x 5 kategori utama x
// batch 5/10/15 menghasilkan naskah lolos validator satu gerbang dengan
// target 23-24 kata, deterministik dari seed, CTA persis bank, caption dan
// hashtag berdisclosure, prompt JSON berisi dialog terkunci persis, harga
// hanya bila konfirmasi segar, dan testimoni hanya bila user sudah memakai.
import test from 'node:test'
import assert from 'node:assert/strict'

const { planAffiliateV2Angles } = await import('../shared/affiliateV2AnglePlanner.js')
const { AFFILIATE_V2_STYLES } = await import('../shared/affiliateV2Styles.js')
const { affiliateV2IsBankCta } = await import('../shared/affiliateV2CtaBank.js')
const {
  affiliateV2NarrationSimilarity,
  validateAffiliateV2Script,
  validateAffiliateV2ScriptBatchUniqueness,
} = await import('../shared/affiliateV2Validator.js')
const { generateAffiliateV2ScriptBatch } = await import(
  '../server/lib/affiliateV2ScriptService.js'
)

const KATEGORI_UTAMA = [
  'fashion',
  'skincare_beauty',
  'makanan_minuman',
  'home_living',
  'gadget_elektronik',
] as const

const PRODUK_CONTOH: Record<string, Record<string, unknown>> = {
  fashion: {
    product_name: 'Kemeja Linen Pria Lengan Panjang Premium',
    short_name: 'Kemeja Linen',
    visible_features: ['potongannya longgar', 'warnanya netral', 'kancingnya rapi', 'jahitannya bersih'],
  },
  skincare_beauty: {
    product_name: 'Serum Wajah Lumiere Brightening 30ml',
    short_name: 'Serum Lumiere',
    visible_features: ['teksturnya ringan', 'kemasan pump praktis', 'aromanya lembut', 'warnanya bening'],
  },
  makanan_minuman: {
    product_name: 'Keripik Singkong Balado Renyah 250 gram',
    short_name: 'Keripik Balado',
    visible_features: ['rasanya gurih', 'kemasannya praktis', 'potongannya tipis', 'bumbunya merata'],
  },
  home_living: {
    product_name: 'Tumbler Stainless Tahan Dingin 750ml',
    short_name: 'Tumbler Baja',
    visible_features: ['kapasitasnya besar', 'tutupnya rapat', 'pegangannya nyaman', 'badannya kokoh'],
  },
  gadget_elektronik: {
    product_name: 'Kabel Data Braided Fast Charging Type C',
    short_name: 'Kabel Braided',
    visible_features: ['kabelnya lentur', 'kepalanya kecil', 'anyamannya rapat', 'ujungnya kokoh'],
  },
}

function truthSheet(category: string, platform: string, extra: Record<string, unknown> = {}) {
  return {
    status: 'confirmed',
    category,
    platform,
    user_claims: [],
    forbidden_claims: [],
    price_text: '',
    promo_text: '',
    price_confirmed_at: null,
    user_used_product: false,
    selected_variant: '',
    ...PRODUK_CONTOH[category],
    ...extra,
  } as never
}

function buatBatch(
  style: (typeof AFFILIATE_V2_STYLES)[number],
  category: string,
  size: number,
  extra: Record<string, unknown> = {},
  mode?: string,
) {
  const platform = size === 10 ? 'shopee' : 'tiktok'
  const sheet = truthSheet(category, platform, extra)
  const plan = planAffiliateV2Angles({
    style,
    category: category as never,
    platform: platform as never,
    mode: mode as never,
    batch_size: size,
    seed: `uji-${category}-${style}-${size}`,
    truth_status: 'confirmed',
  })
  assert.ok(plan.ok, `rencana ${style}/${category}/${size}`)
  const result = generateAffiliateV2ScriptBatch({
    truth_sheet: sheet,
    style,
    mode: mode as never,
    angle_cards: plan.cards,
    now: new Date('2026-12-29T00:00:00Z'),
  })
  return { sheet, plan, result }
}

test('parametrik 6 gaya x 5 kategori utama x batch 5/10/15 lolos validator', () => {
  let kombinasi = 0
  for (const category of KATEGORI_UTAMA) {
    for (const style of AFFILIATE_V2_STYLES) {
      for (const size of [5, 10, 15]) {
        const { sheet, plan, result } = buatBatch(style, category, size)
        assert.ok(result.ok, `${style}/${category}/${size}: ${JSON.stringify(result)}`)
        assert.equal(result.scripts.length, size)
        for (const script of result.scripts) {
          assert.ok(script.validator_report.ok, script.dialog)
          assert.ok(
            script.validator_report.word_count >= 23 &&
              script.validator_report.word_count <= 24,
            `${script.validator_report.word_count} kata: ${script.dialog}`,
          )
          assert.ok(script.dialog.startsWith(script.hook), 'hook kalimat pertama')
          assert.ok(script.dialog.endsWith(script.cta), 'CTA kalimat terakhir')
          assert.ok(
            affiliateV2IsBankCta((sheet as { platform: never }).platform, script.cta),
            'CTA anggota bank platform',
          )
          assert.equal(script.prompt_json.dialog_locked, script.dialog)
          assert.equal(script.prompt_json.schema_version, 1)
          assert.ok(script.caption.includes('#ad'), 'caption berdisclosure')
          assert.equal(script.hashtags.length, 5)
          // Validasi ulang penuh termasuk caption dan hashtag.
          const ulang = validateAffiliateV2Script(script, {
            truth_sheet: sheet,
            angle_card: plan.cards[result.scripts.indexOf(script)],
            now: new Date('2026-12-29T00:00:00Z'),
          })
          assert.ok(ulang.ok, `${script.dialog} :: ${JSON.stringify(ulang.failures)}`)
        }
        assert.deepEqual(
          validateAffiliateV2ScriptBatchUniqueness(result.scripts, {
            truth_sheet: sheet,
            angle_cards: plan.cards,
          }),
          [],
          `keunikan batch ${style}/${category}/${size}`,
        )
        for (let i = 0; i < result.scripts.length; i++) {
          for (let j = i + 1; j < result.scripts.length; j++) {
            assert.ok(
              affiliateV2NarrationSimilarity(result.scripts[i], result.scripts[j], sheet) < 0.55,
              `kemiripan narasi ${style}/${category}/${size} ${i}-${j}`,
            )
          }
        }
        kombinasi++
      }
    }
  }
  assert.equal(kombinasi, 90)
})

test('deterministik: seed sama dialog sama persis, seed beda dialog beda', () => {
  const pertama = buatBatch('review_kamera', 'fashion', 15)
  const kedua = buatBatch('review_kamera', 'fashion', 15)
  assert.ok(pertama.result.ok && kedua.result.ok)
  assert.deepEqual(
    pertama.result.scripts.map((script) => script.dialog),
    kedua.result.scripts.map((script) => script.dialog),
  )
  const sheet = truthSheet('fashion', 'tiktok')
  const planLain = planAffiliateV2Angles({
    style: 'review_kamera',
    category: 'fashion',
    platform: 'tiktok',
    batch_size: 15,
    seed: 'seed-lain',
    truth_status: 'confirmed',
  })
  assert.ok(planLain.ok)
  const lain = generateAffiliateV2ScriptBatch({
    truth_sheet: sheet,
    style: 'review_kamera',
    angle_cards: planLain.cards,
  })
  assert.ok(lain.ok)
  assert.notDeepEqual(
    lain.scripts.map((script) => script.dialog),
    pertama.result.scripts.map((script) => script.dialog),
  )
})

test('nama produk panjang memakai sebutan pendek tepat sekali', () => {
  const { result } = buatBatch('unboxing', 'gadget_elektronik', 15)
  assert.ok(result.ok)
  for (const script of result.scripts) {
    assert.equal(script.dialog.split('Kabel Braided').length - 1, 1, script.dialog)
    assert.ok(!script.dialog.includes('Kabel Data Braided Fast Charging'), script.dialog)
  }
})

test('keunggulan utama bergilir antarvideo dalam batch', () => {
  const { result } = buatBatch('pov_pakai', 'home_living', 15)
  assert.ok(result.ok)
  const keunggulan = result.scripts.map((script) => script.advantage_used)
  assert.equal(new Set(keunggulan.slice(0, 4)).size, 4, 'empat video pertama beda keunggulan')
})

test('harga hanya disebut bila konfirmasi belum kedaluwarsa', () => {
  const segar = buatBatch('review_kamera', 'skincare_beauty', 15, {
    price_text: 'Rp49 ribu',
    price_confirmed_at: '2026-12-28T00:00:00Z',
  })
  assert.ok(segar.result.ok)
  assert.ok(
    segar.result.scripts.some((script) => script.dialog.includes('Rp49 ribu')),
    'harga segar muncul di sebagian naskah',
  )
  const kedaluwarsa = buatBatch('review_kamera', 'skincare_beauty', 15, {
    price_text: 'Rp49 ribu',
    price_confirmed_at: '2026-12-01T00:00:00Z',
  })
  assert.ok(kedaluwarsa.result.ok)
  for (const script of kedaluwarsa.result.scripts) {
    assert.ok(!script.dialog.includes('Rp49'), script.dialog)
    assert.ok(!script.caption.includes('Rp49'), script.caption)
  }
})

test('testimoni hanya storytelling bila user sudah memakai produk', () => {
  const belum = buatBatch('storytelling', 'fashion', 15)
  assert.ok(belum.result.ok)
  for (const script of belum.result.scripts) {
    assert.ok(!/aku sudah pakai|pengalaman aku/i.test(script.dialog), script.dialog)
  }
  const sudah = buatBatch('storytelling', 'fashion', 15, { user_used_product: true })
  assert.ok(sudah.result.ok)
  for (const script of sudah.result.scripts) {
    assert.ok(script.validator_report.ok, script.dialog)
  }
})

test('prompt JSON valid untuk mode alternatif unboxing dan demo', () => {
  const unboxingWajah = buatBatch('unboxing', 'fashion', 5, {}, 'face_product')
  assert.ok(unboxingWajah.result.ok)
  assert.equal(unboxingWajah.result.scripts[0].prompt_json.visible_mode, 'face_product')
  assert.equal(unboxingWajah.result.scripts[0].prompt_json.voice, 'dialog_langsung')
  const demoProduk = buatBatch('demo_cara_pakai', 'gadget_elektronik', 5, {}, 'product_only')
  assert.ok(demoProduk.result.ok)
  assert.equal(demoProduk.result.scripts[0].prompt_json.visible_mode, 'product_only')
  assert.equal(demoProduk.result.scripts[0].prompt_json.voice, 'voiceover')
  for (const script of demoProduk.result.scripts) {
    const parsed = JSON.parse(JSON.stringify(script.prompt_json))
    assert.equal(parsed.dialog_locked, script.dialog)
    assert.ok(parsed.composition.includes('zona aman'))
    assert.ok(parsed.anti.length > 0)
    assert.equal(parsed.duration_sec, 15)
  }
})

test('truth sheet draf ditolak sebelum naskah dibuat', () => {
  const sheet = truthSheet('fashion', 'tiktok', { status: 'draft' })
  const plan = planAffiliateV2Angles({
    style: 'review_kamera',
    category: 'fashion',
    platform: 'tiktok',
    batch_size: 5,
    seed: 'draf',
    truth_status: 'confirmed',
  })
  assert.ok(plan.ok)
  const result = generateAffiliateV2ScriptBatch({
    truth_sheet: sheet,
    style: 'review_kamera',
    angle_cards: plan.cards,
  })
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'TRUTH_SHEET_BELUM_TERKONFIRMASI')
})
