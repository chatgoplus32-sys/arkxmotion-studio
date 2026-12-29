// ─── Perencana angle V2 (Fase 1 Paket 5, 29 Des 2026) ────────────────────
// Mengunci kontrak desain Paket 5: rencana deterministik dari seed untuk
// 6 gaya x 5 kategori utama x batch 5/10/15, background berbeda semua,
// pasangan hook + pain point tidak berulang, jarak jenis hook minimal 4,
// riwayat campaign sebelumnya dihindari, penolakan terstruktur sebelum
// saldo, dan bank momen berisi situasi bukan klaim hasil.
import test from 'node:test'
import assert from 'node:assert/strict'

const {
  AFFILIATE_V2_HOOK_MIN_SPACING,
  AFFILIATE_V2_MOMENT_BANKS,
  AFFILIATE_V2_MOMENT_BANK_VERSION,
  affiliateV2CamerasFor,
  planAffiliateV2Angles,
} = await import('../shared/affiliateV2AnglePlanner.js')
const { AFFILIATE_V2_STYLES } = await import('../shared/affiliateV2Styles.js')
const { AFFILIATE_V2_CATEGORIES } = await import('../shared/affiliateV2TruthSheet.js')
const { affiliateV2ActionsFor, affiliateV2BackgroundsFor, affiliateV2StyleCard } =
  await import('../shared/affiliateV2StyleCards.js')
const { affiliateV2CtaForbiddenPhraseIn } = await import('../shared/affiliateV2CtaBank.js')

const KATEGORI_UTAMA = [
  'fashion',
  'skincare_beauty',
  'makanan_minuman',
  'home_living',
  'gadget_elektronik',
] as const

function assertAturanTerkunci(cards: { hook_type: string; pain_point: string; background: string; action: string; cta_index: number }[]) {
  // Background berbeda semua.
  assert.equal(new Set(cards.map((c) => c.background)).size, cards.length, 'background berbeda semua')
  // Pasangan hook + pain point dan aksi + background tidak berulang.
  assert.equal(
    new Set(cards.map((c) => `${c.hook_type}|${c.pain_point}`)).size,
    cards.length,
    'pasangan hook+pain unik',
  )
  assert.equal(
    new Set(cards.map((c) => `${c.action}|${c.background}`)).size,
    cards.length,
    'pasangan aksi+background unik',
  )
  // Jenis hook yang sama berjarak minimal 4 video.
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      if (cards[i].hook_type === cards[j].hook_type) {
        assert.ok(j - i >= AFFILIATE_V2_HOOK_MIN_SPACING, `jarak hook ${cards[i].hook_type} ${i}->${j}`)
      }
    }
  }
  // CTA tidak berurutan sama.
  for (let i = 1; i < cards.length; i++) {
    assert.notEqual(cards[i].cta_index, cards[i - 1].cta_index, 'cta tidak berurutan sama')
  }
}

test('parametrik 6 gaya x 5 kategori utama x batch 5/10/15 selalu terencana dan unik', () => {
  let kombinasi = 0
  for (const style of AFFILIATE_V2_STYLES) {
    for (const category of KATEGORI_UTAMA) {
      for (const batchSize of [5, 10, 15]) {
        const plan = planAffiliateV2Angles({
          style,
          category,
          platform: 'tiktok',
          batch_size: batchSize,
          seed: `uji-${style}-${category}-${batchSize}`,
          truth_status: 'confirmed',
          pain_points: ['masalah utama pembeli'],
        })
        const pesanGagal = plan.ok === false ? plan.message : ''
        assert.ok(plan.ok, `${style} ${category} batch ${batchSize}: ${pesanGagal}`)
        if (!plan.ok) continue
        kombinasi++
        assert.equal(plan.cards.length, batchSize)
        assertAturanTerkunci(plan.cards)
        const card = affiliateV2StyleCard(style)
        const backgroundsSah = new Set(
          affiliateV2BackgroundsFor(style, category, plan.mode).map((entry) => entry.name),
        )
        const actionsSah = new Set(affiliateV2ActionsFor(style, category))
        for (const [index, angle] of plan.cards.entries()) {
          assert.equal(angle.index, index)
          assert.ok(card.hook_types.includes(angle.hook_type), 'hook dari kartu gaya')
          assert.ok(card.emotion_range.includes(angle.emotion), 'emosi dari kartu gaya')
          assert.ok(backgroundsSah.has(angle.background), 'background dari bank tersaring')
          assert.ok(actionsSah.has(angle.action), 'aksi dari kartu gaya')
          assert.ok(affiliateV2CamerasFor(plan.mode).includes(angle.camera), 'kamera cocok mode')
          assert.ok(angle.cta_index >= 0 && angle.cta_index < 10, 'cta_index dalam bank')
          assert.equal(angle.seed, `uji-${style}-${category}-${batchSize}#${index}`)
        }
        assert.equal(plan.versions.moment_bank, AFFILIATE_V2_MOMENT_BANK_VERSION)
      }
    }
  }
  assert.equal(kombinasi, 6 * 5 * 3)
})

test('seed sama rencana sama persis, seed beda rencana beda', () => {
  const input = {
    style: 'review_kamera' as const,
    category: 'skincare_beauty' as const,
    platform: 'shopee' as const,
    batch_size: 15,
    truth_status: 'locked' as const,
    pain_points: [],
  }
  const a = planAffiliateV2Angles({ ...input, seed: 'kampanye-1' })
  const b = planAffiliateV2Angles({ ...input, seed: 'kampanye-1' })
  const c = planAffiliateV2Angles({ ...input, seed: 'kampanye-2' })
  assert.ok(a.ok && b.ok && c.ok)
  if (a.ok && b.ok && c.ok) {
    assert.deepEqual(a.cards, b.cards)
    assert.notDeepEqual(a.cards, c.cards)
  }
})

test('setiap gaya punya minimal 4 jenis hook dan lolos jarak hook batch 15', () => {
  for (const style of AFFILIATE_V2_STYLES) {
    assert.ok(
      affiliateV2StyleCard(style).hook_types.length >= AFFILIATE_V2_HOOK_MIN_SPACING,
      `${style} jenis hook cukup untuk jarak ${AFFILIATE_V2_HOOK_MIN_SPACING}`,
    )
    const plan = planAffiliateV2Angles({
      style,
      category: 'lainnya',
      platform: 'tiktok',
      batch_size: 15,
      seed: `jarak-${style}`,
      truth_status: 'confirmed',
    })
    assert.ok(plan.ok, style)
    if (plan.ok) assertAturanTerkunci(plan.cards)
  }
})

test('truth sheet draf ditolak, tanpa pain point tetap terencana dari bank momen', () => {
  const draf = planAffiliateV2Angles({
    style: 'pov_pakai',
    category: 'home_living',
    platform: 'tiktok',
    batch_size: 5,
    seed: 'draf',
    truth_status: 'draft',
  })
  assert.equal(draf.ok, false)
  if (!draf.ok) assert.equal(draf.code, 'TRUTH_SHEET_BELUM_TERKONFIRMASI')

  const tanpaPain = planAffiliateV2Angles({
    style: 'pov_pakai',
    category: 'home_living',
    platform: 'tiktok',
    batch_size: 15,
    seed: 'tanpa-pain',
    truth_status: 'confirmed',
    pain_points: [],
  })
  assert.ok(tanpaPain.ok)
  if (tanpaPain.ok) {
    for (const angle of tanpaPain.cards) {
      assert.ok(AFFILIATE_V2_MOMENT_BANKS.home_living.includes(angle.pain_point))
    }
  }
})

test('pain point truth sheet dipakai, riwayat campaign sebelumnya dihindari', () => {
  const dasar = {
    style: 'unboxing' as const,
    category: 'gadget_elektronik' as const,
    platform: 'shopee' as const,
    batch_size: 10,
    truth_status: 'confirmed' as const,
    pain_points: ['kabel bawaan cepat rusak'],
  }
  const pertama = planAffiliateV2Angles({ ...dasar, seed: 'riwayat-1' })
  assert.ok(pertama.ok)
  if (!pertama.ok) return
  assert.ok(pertama.cards.some((angle) => angle.pain_point === 'kabel bawaan cepat rusak'))

  const history = pertama.cards.map((angle) => ({
    hook_type: angle.hook_type,
    pain_point: angle.pain_point,
    background: angle.background,
  }))
  const kedua = planAffiliateV2Angles({ ...dasar, seed: 'riwayat-1', history })
  assert.ok(kedua.ok)
  if (!kedua.ok) return
  assert.notDeepEqual(kedua.cards, pertama.cards, 'clone tidak menghasilkan rencana sama persis')
  const pasanganRiwayat = new Set(history.map((h) => `${h.hook_type}|${h.pain_point}`))
  const backgroundRiwayat = new Set(history.map((h) => h.background))
  for (const angle of kedua.cards) {
    assert.ok(!pasanganRiwayat.has(`${angle.hook_type}|${angle.pain_point}`), 'pasangan riwayat dihindari')
    assert.ok(!backgroundRiwayat.has(angle.background), 'background riwayat dihindari')
  }
  assertAturanTerkunci(kedua.cards)
})

test('bank background di bawah kebutuhan batch ditolak terstruktur sebelum saldo', () => {
  const plan = planAffiliateV2Angles({
    style: 'storytelling',
    category: 'skincare_beauty',
    platform: 'tiktok',
    batch_size: 15,
    seed: 'kurang',
    truth_status: 'confirmed',
    backgrounds_override: ['kamar terang', 'teras rumah', 'kafe sore'],
  })
  assert.equal(plan.ok, false)
  if (!plan.ok) {
    assert.equal(plan.code, 'BANK_BACKGROUND_KURANG')
    assert.ok(plan.suggestion.length > 0)
  }
})

test('bank momen minimal 8 per kategori, situasi bukan klaim hasil, bebas kelangkaan dan sapaan', () => {
  const frasaKlaimHasil = [
    'terbukti',
    'hasilnya',
    'jadi glowing',
    'kulit cerah',
    'turun berat',
    'sembuh',
    'menyembuhkan',
    'paling ampuh',
    'dijamin',
  ]
  const sapaan = /^(halo|hai|selamat|perkenalkan)\b/i
  for (const category of AFFILIATE_V2_CATEGORIES) {
    const bank = AFFILIATE_V2_MOMENT_BANKS[category]
    assert.ok(bank.length >= 8, `${category} minimal 8 momen`)
    assert.equal(new Set(bank).size, bank.length, `${category} momen tidak duplikat`)
    for (const moment of bank) {
      assert.equal(affiliateV2CtaForbiddenPhraseIn(moment), null, `kelangkaan: ${moment}`)
      assert.ok(!sapaan.test(moment), `sapaan: ${moment}`)
      for (const frasa of frasaKlaimHasil) {
        assert.ok(!moment.toLowerCase().includes(frasa), `klaim hasil "${frasa}": ${moment}`)
      }
    }
  }
})

test('pelonggaran hanya dimensi lunak dan dicatat, aturan terkunci tidak disentuh', () => {
  const plan = planAffiliateV2Angles({
    style: 'demo_cara_pakai',
    category: 'fashion',
    platform: 'tiktok',
    batch_size: 15,
    seed: 'longgar',
    truth_status: 'confirmed',
  })
  assert.ok(plan.ok)
  if (!plan.ok) return
  assertAturanTerkunci(plan.cards)
  for (const relaxation of plan.relaxations) {
    assert.ok(
      ['outfit_light_berulang', 'emosi_berulang', 'kamera_berulang', 'aksi_berulang'].includes(relaxation),
    )
  }
  // Mode POV hanya memakai kamera POV dan close-up produk.
  for (const angle of plan.cards) {
    assert.ok(['over_shoulder_pov', 'close_up_produk'].includes(angle.camera))
    assert.ok(!angle.outfit_light.includes('atasan'), 'mode POV tanpa variasi pakaian')
  }
})
