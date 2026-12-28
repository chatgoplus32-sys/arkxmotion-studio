// ─── Bank CTA per platform V2 (Fase 1 Paket 4, 29 Des 2026) ────────────
// Mengunci kontrak desain Paket 4: 10 kalimat per platform persis daftar
// yang disetujui user, 5-6 kata, bebas sapaan dan kelangkaan, tanpa frasa
// platform lain, putaran batch deterministik dari seed tanpa dua berurutan
// sama dan sebaran merata, serta keanggotaan persis untuk validator Paket 6.
import test from 'node:test'
import assert from 'node:assert/strict'

const {
  AFFILIATE_V2_CTA_BANKS,
  AFFILIATE_V2_CTA_BANK_ENTRIES,
  AFFILIATE_V2_CTA_BANK_VERSION,
  AFFILIATE_V2_CTA_CART_PHRASES,
  AFFILIATE_V2_CTA_FORBIDDEN_PHRASES,
  affiliateV2CtaAt,
  affiliateV2CtaForbiddenPhraseIn,
  affiliateV2CtaRotation,
  affiliateV2CtaRotationIndices,
  affiliateV2IsBankCta,
  affiliateV2OtherPlatformCartPhrase,
} = await import('../shared/affiliateV2CtaBank.js')

const APPROVED_TIKTOK = [
  'Klik keranjang kuningnya sekarang ya.',
  'Cek keranjang kuning di bawah ya.',
  'Keranjang kuningnya ada di bawah ya.',
  'Langsung klik keranjang kuningnya ya.',
  'Klik keranjang kuning di bawah ya.',
  'Produknya ada di keranjang kuning ya.',
  'Intip keranjang kuningnya dulu yuk.',
  'Sudah cek keranjang kuningnya belum?',
  'Keranjang kuning di bawah, klik ya.',
  'Yuk cek keranjang kuningnya sekarang.',
]

const APPROVED_SHOPEE = APPROVED_TIKTOK.map((sentence) =>
  sentence.replace(/kuning/g, 'oranye'),
)

const GREETINGS = ['halo', 'hai', 'selamat', 'perkenalkan', 'assalamualaikum']

function wordCount(sentence: string): number {
  return sentence.replace(/[.?!,]/g, '').split(/\s+/).filter(Boolean).length
}

test('bank persis 10 kalimat per platform yang disetujui user', () => {
  assert.deepEqual([...AFFILIATE_V2_CTA_BANKS.tiktok], APPROVED_TIKTOK)
  assert.deepEqual([...AFFILIATE_V2_CTA_BANKS.shopee], APPROVED_SHOPEE)
  assert.equal(AFFILIATE_V2_CTA_BANK_VERSION, 1)
  // Shopee identik dengan TikTok selain warna keranjang.
  for (let i = 0; i < 10; i++) {
    assert.equal(
      AFFILIATE_V2_CTA_BANKS.shopee[i],
      AFFILIATE_V2_CTA_BANKS.tiktok[i].replace(/kuning/g, 'oranye'),
    )
  }
})

test('setiap kalimat 5-6 kata, menyebut keranjang platformnya, bebas sapaan dan kelangkaan', () => {
  for (const platform of ['tiktok', 'shopee'] as const) {
    for (const sentence of AFFILIATE_V2_CTA_BANKS[platform]) {
      const words = wordCount(sentence)
      assert.ok(words >= 5 && words <= 6, `${sentence}: ${words} kata`)
      assert.ok(
        sentence.toLowerCase().includes(AFFILIATE_V2_CTA_CART_PHRASES[platform]),
        `${sentence}: harus menyebut ${AFFILIATE_V2_CTA_CART_PHRASES[platform]}`,
      )
      for (const greeting of GREETINGS) {
        assert.ok(
          !new RegExp(`\\b${greeting}\\b`, 'i').test(sentence),
          `${sentence}: mengandung sapaan ${greeting}`,
        )
      }
      assert.equal(affiliateV2CtaForbiddenPhraseIn(sentence), null, sentence)
      for (const phrase of AFFILIATE_V2_CTA_FORBIDDEN_PHRASES) {
        assert.ok(!sentence.toLowerCase().includes(phrase), `${sentence}: ${phrase}`)
      }
    }
  }
})

test('tidak ada frasa keranjang platform lain di bank sendiri', () => {
  for (const platform of ['tiktok', 'shopee'] as const) {
    for (const sentence of AFFILIATE_V2_CTA_BANKS[platform]) {
      assert.equal(affiliateV2OtherPlatformCartPhrase(platform, sentence), null, sentence)
    }
  }
  // Deteksi menangkap bentuk dasar dan berimbuhan -nya.
  assert.equal(
    affiliateV2OtherPlatformCartPhrase('tiktok', 'Klik keranjang oranye di bawah ya.'),
    'keranjang oranye',
  )
  assert.equal(
    affiliateV2OtherPlatformCartPhrase('shopee', 'Sudah cek keranjang kuningnya belum?'),
    'keranjang kuning',
  )
  assert.equal(
    affiliateV2OtherPlatformCartPhrase('tiktok', 'Produknya ada di keranjang kuning ya.'),
    null,
  )
})

test('bentuk pertanyaan tercatat sebagai CTA lengkap yang sah untuk gerbang QA', () => {
  for (const platform of ['tiktok', 'shopee'] as const) {
    const questions = AFFILIATE_V2_CTA_BANK_ENTRIES[platform].filter(
      (entry) => entry.form === 'pertanyaan',
    )
    assert.equal(questions.length, 1)
    assert.equal(questions[0].question_form_is_complete_cta, true)
    assert.ok(questions[0].text.endsWith('?'))
  }
})

test('rotasi batch 5/10/15 deterministik dari seed yang sama', () => {
  for (const batchSize of [5, 10, 15]) {
    const first = affiliateV2CtaRotation('tiktok', batchSize, 'seed-batch-uji')
    const second = affiliateV2CtaRotation('tiktok', batchSize, 'seed-batch-uji')
    assert.deepEqual(first, second)
    assert.equal(first.length, batchSize)
    assert.deepEqual(
      affiliateV2CtaRotationIndices(batchSize, 42),
      affiliateV2CtaRotationIndices(batchSize, 42),
    )
  }
  // Seed berbeda memberi putaran berbeda pada batch 15 (bukan stempel sama).
  assert.notDeepEqual(
    affiliateV2CtaRotation('tiktok', 15, 'seed-a'),
    affiliateV2CtaRotation('tiktok', 15, 'seed-b'),
  )
})

test('rotasi tidak pernah dua berurutan sama dan sebarannya merata', () => {
  for (const batchSize of [5, 10, 15]) {
    for (const seed of ['seed-1', 'seed-2', 'seed-3', 7, 12345]) {
      const rotation = affiliateV2CtaRotation('shopee', batchSize, seed)
      for (let i = 1; i < rotation.length; i++) {
        assert.notEqual(rotation[i], rotation[i - 1], `batch ${batchSize} seed ${seed} urutan ${i}`)
      }
      const counts = new Map<string, number>()
      for (const sentence of rotation) counts.set(sentence, (counts.get(sentence) ?? 0) + 1)
      const values = [...counts.values()]
      assert.ok(Math.max(...values) - Math.min(...values) <= 1, `sebaran batch ${batchSize}`)
      if (batchSize === 15) {
        assert.ok(Math.max(...values) <= 2, 'batch 15 tiap kalimat paling banyak dua kali')
        assert.equal(counts.size, 10, 'batch 15 memakai kesepuluh kalimat')
      }
      if (batchSize === 10) assert.equal(counts.size, 10)
    }
  }
})

test('keanggotaan persis menolak kalimat bebas dan CTA platform lain', () => {
  for (const sentence of APPROVED_TIKTOK) {
    assert.equal(affiliateV2IsBankCta('tiktok', sentence), true)
    assert.equal(affiliateV2IsBankCta('shopee', sentence), false)
  }
  for (const sentence of APPROVED_SHOPEE) {
    assert.equal(affiliateV2IsBankCta('shopee', sentence), true)
    assert.equal(affiliateV2IsBankCta('tiktok', sentence), false)
  }
  // Kalimat bebas, CTA lama, dan variasi redaksi bukan anggota bank.
  assert.equal(affiliateV2IsBankCta('tiktok', 'Klik keranjang sekarang jangan sampai habis.'), false)
  assert.equal(affiliateV2IsBankCta('tiktok', 'Klik keranjang kuningnya ya.'), false)
  assert.equal(affiliateV2IsBankCta('shopee', 'Buruan cek keranjang oranyenya.'), false)
})

test('frasa kelangkaan terdeteksi untuk validator', () => {
  assert.equal(
    affiliateV2CtaForbiddenPhraseIn('Klik keranjang sekarang jangan sampai habis.'),
    'jangan sampai habis',
  )
  assert.equal(affiliateV2CtaForbiddenPhraseIn('Buruan, stok terbatas!'), 'stok terbatas')
  assert.equal(affiliateV2CtaForbiddenPhraseIn('Klik keranjang kuningnya sekarang ya.'), null)
})

test('ambil kalimat per indeks berputar modulo bank', () => {
  assert.equal(affiliateV2CtaAt('tiktok', 0), APPROVED_TIKTOK[0])
  assert.equal(affiliateV2CtaAt('tiktok', 10), APPROVED_TIKTOK[0])
  assert.equal(affiliateV2CtaAt('shopee', -1), APPROVED_SHOPEE[9])
})
