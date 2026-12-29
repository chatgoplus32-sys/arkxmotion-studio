// ─── Validator satu gerbang V2 (Fase 1 Paket 6, 29 Des 2026) ────────────
// Setiap kode kegagalan dipicu contoh yang memang melanggar: sapaan, CTA
// dobel/bukan bank/platform lain/bukan terakhir/tidak ada, kata di luar
// rentang, sertifikasi tak terkonfirmasi, testimoni tanpa pernyataan,
// kelangkaan, harga kedaluwarsa, angka tanpa fakta, hook beda satu kata,
// narasi terlalu mirip, caption dan hashtag melanggar, serta suntingan user
// yang sah diterima dan yang melanggar ditolak gerbang yang sama.
import test from 'node:test'
import assert from 'node:assert/strict'

const { planAffiliateV2Angles } = await import('../shared/affiliateV2AnglePlanner.js')
const {
  affiliateV2NarrationSimilarity,
  validateAffiliateV2Script,
  validateAffiliateV2ScriptBatchUniqueness,
} = await import('../shared/affiliateV2Validator.js')
const { validateAffiliateV2EditedScript } = await import(
  '../server/lib/affiliateV2ScriptService.js'
)

const NOW = new Date('2026-12-29T00:00:00Z')

function sheet(extra: Record<string, unknown> = {}) {
  return {
    status: 'confirmed',
    product_name: 'Serum Wajah Lumiere Brightening 30ml',
    short_name: 'Serum Lumiere',
    category: 'skincare_beauty',
    platform: 'tiktok',
    visible_features: ['teksturnya ringan', 'kemasan pump praktis'],
    user_claims: [],
    forbidden_claims: [],
    price_text: '',
    promo_text: '',
    price_confirmed_at: null,
    user_used_product: false,
    selected_variant: '30ml',
    ...extra,
  } as never
}

const DIALOG_SAH =
  'Kenapa detail kecil ini sering kelewat? Serum Lumiere ini teksturnya ringan dan kemasannya praktis. Detailnya dicek sendiri saja. Klik keranjang kuningnya sekarang ya.'

function kode(dialog: string, extra: Record<string, unknown> = {}, candidateExtra = {}) {
  const report = validateAffiliateV2Script(
    { dialog, ...candidateExtra },
    { truth_sheet: sheet(extra), now: NOW },
  )
  return report.failures.map((failure) => failure.code)
}

test('dialog sah lolos, suntingan sah diterima gerbang yang sama', () => {
  const report = validateAffiliateV2Script(
    { dialog: DIALOG_SAH },
    { truth_sheet: sheet(), now: NOW },
  )
  assert.ok(report.ok, JSON.stringify(report.failures))
  assert.equal(report.word_count, 23)
  const editan = validateAffiliateV2EditedScript(
    { dialog: DIALOG_SAH.replace('sering kelewat', 'sering terlewat') },
    sheet(),
    undefined,
    NOW,
  )
  assert.ok(editan.ok, JSON.stringify(editan.failures))
})

test('struktur: sapaan, kata di luar rentang, nama produk dobel, hook bukan pertama', () => {
  assert.ok(kode(`Halo semuanya. ${DIALOG_SAH}`).includes('SAPAAN_TERDETEKSI'))
  assert.ok(
    kode('Serum Lumiere ini teksturnya ringan. Klik keranjang kuningnya sekarang ya.').includes(
      'KATA_DI_LUAR_RENTANG',
    ),
  )
  assert.ok(
    kode(DIALOG_SAH.replace('Detailnya dicek', 'Serum Lumiere dicek')).includes(
      'NAMA_PRODUK_LEBIH_SEKALI',
    ),
  )
  assert.ok(
    kode(DIALOG_SAH, {}, { hook: 'Hook lain yang tidak ada di dialog.' }).includes(
      'HOOK_TIDAK_PERTAMA',
    ),
  )
  assert.ok(kode(DIALOG_SAH, { status: 'draft' }).includes('TRUTH_SHEET_BELUM_TERKONFIRMASI'))
  assert.ok(kode('').includes('DIALOG_KOSONG'))
})

test('CTA: dobel, bukan bank, platform lain, bukan terakhir, tidak ada', () => {
  const cta = 'Klik keranjang kuningnya sekarang ya.'
  assert.ok(kode(DIALOG_SAH.replace(cta, `${cta} ${cta}`)).includes('CTA_DOBEL'))
  assert.ok(
    kode(DIALOG_SAH.replace(cta, 'Klik keranjang kuning sekarang juga ya.')).includes(
      'CTA_BUKAN_BANK',
    ),
  )
  const platformLain = kode(DIALOG_SAH.replace(cta, 'Klik keranjang oranyenya sekarang ya.'))
  assert.ok(platformLain.includes('KERANJANG_PLATFORM_LAIN'))
  assert.ok(
    kode(`${DIALOG_SAH} Detailnya memang menarik sekali.`).includes('CTA_TIDAK_TERAKHIR'),
  )
  assert.ok(
    kode(DIALOG_SAH.replace(cta, 'Detailnya memang menarik untuk dicek.')).includes(
      'CTA_TIDAK_ADA',
    ),
  )
  // Suntingan user tidak bisa menjadikan CTA kalimat bebas.
  const editan = validateAffiliateV2EditedScript(
    { dialog: DIALOG_SAH.replace(cta, 'Buruan beli sekarang juga ya teman-teman.') },
    sheet(),
    undefined,
    NOW,
  )
  assert.equal(editan.ok, false)
})

test('klaim: overclaim, kategori, sertifikasi, testimoni, kelangkaan', () => {
  assert.ok(kode(DIALOG_SAH.replace('teksturnya ringan', 'teksturnya paling ringan')).includes('OVERCLAIM'))
  assert.ok(
    kode(DIALOG_SAH.replace('teksturnya ringan', 'memutihkan kulit wajah')).includes(
      'KLAIM_KATEGORI_TERLARANG',
    ),
  )
  assert.ok(
    kode(DIALOG_SAH.replace('kemasannya praktis', 'sudah BPOM resmi')).includes(
      'SERTIFIKASI_TIDAK_TERKONFIRMASI',
    ),
  )
  const sertifikasiSah = kode(DIALOG_SAH.replace('kemasannya praktis', 'sudah BPOM resmi'), {
    user_claims: ['terdaftar BPOM'],
  })
  assert.ok(!sertifikasiSah.includes('SERTIFIKASI_TIDAK_TERKONFIRMASI'))
  assert.ok(
    kode(
      DIALOG_SAH.replace(
        'Serum Lumiere ini teksturnya ringan dan kemasannya praktis.',
        'Aku sudah pakai sendiri, teksturnya ringan sekali.',
      ),
    ).includes('TESTIMONI_TANPA_PERNYATAAN'),
  )
  assert.ok(
    kode(DIALOG_SAH.replace('Detailnya dicek sendiri saja.', 'Stok terbatas, jangan sampai habis.')).includes(
      'KELANGKAAN_TERDETEKSI',
    ),
  )
  assert.ok(
    kode(DIALOG_SAH, { forbidden_claims: ['teksturnya ringan'] }).includes(
      'KLAIM_DILARANG_TRUTH_SHEET',
    ),
  )
})

test('fakta: harga kedaluwarsa, harga segar, angka tanpa dukungan', () => {
  const dialogHarga = DIALOG_SAH.replace(
    'Detailnya dicek sendiri saja.',
    'Harganya Rp49 ribu untuk varian ini.',
  )
  assert.ok(
    kode(dialogHarga, {
      price_text: 'Rp49 ribu',
      price_confirmed_at: '2026-12-01T00:00:00Z',
    }).includes('HARGA_KEDALUWARSA'),
  )
  const segar = kode(dialogHarga, {
    price_text: 'Rp49 ribu',
    price_confirmed_at: '2026-12-28T00:00:00Z',
  })
  assert.ok(!segar.includes('HARGA_KEDALUWARSA'))
  assert.ok(!segar.includes('ANGKA_TIDAK_DIDUKUNG_FAKTA'))
  assert.ok(kode(dialogHarga).includes('HARGA_TIDAK_TERKONFIRMASI'))
  assert.ok(
    kode(DIALOG_SAH.replace('teksturnya ringan', 'teksturnya ringan dalam 3 hari')).includes(
      'ANGKA_TIDAK_DIDUKUNG_FAKTA',
    ),
  )
})

test('caption dan hashtag melewati validator klaim yang sama', () => {
  const captionSah = validateAffiliateV2Script(
    {
      dialog: DIALOG_SAH,
      caption: 'Serum Lumiere teksturnya ringan. Klik keranjang kuningnya sekarang ya. Konten afiliasi #ad',
      hashtags: ['#SkincareRoutine', '#TikTokShop'],
    },
    { truth_sheet: sheet(), now: NOW },
  )
  assert.ok(captionSah.ok, JSON.stringify(captionSah.failures))
  const captionMelanggar = validateAffiliateV2Script(
    {
      dialog: DIALOG_SAH,
      caption: 'Sudah BPOM, stok terbatas. Klik keranjang oranyenya sekarang ya.',
      hashtags: ['#terlaris'],
    },
    { truth_sheet: sheet(), now: NOW },
  )
  const codes = captionMelanggar.failures.map((failure) => failure.code)
  assert.ok(codes.includes('SERTIFIKASI_TIDAK_TERKONFIRMASI'))
  assert.ok(codes.includes('KELANGKAAN_TERDETEKSI'))
  assert.ok(codes.includes('KERANJANG_PLATFORM_LAIN'))
  assert.ok(codes.includes('HASHTAG_KLAIM'))
})

test('keunikan batch: hook beda satu kata, narasi mirip, angle tidak unik', () => {
  const a = { dialog: DIALOG_SAH, hook: 'Kenapa detail kecil ini sering kelewat?' }
  const b = {
    dialog: DIALOG_SAH.replace('sering kelewat', 'sering terlewat').replace(
      'Klik keranjang kuningnya sekarang ya.',
      'Cek keranjang kuning di bawah ya.',
    ),
    hook: 'Kenapa detail kecil ini sering terlewat?',
  }
  const failures = validateAffiliateV2ScriptBatchUniqueness([a, b], {
    truth_sheet: sheet(),
    now: NOW,
  })
  const codes = failures.map((failure) => failure.code)
  assert.ok(codes.includes('HOOK_MIRIP'))
  assert.ok(codes.includes('NARASI_TERLALU_MIRIP'))
  assert.ok(affiliateV2NarrationSimilarity(a, a, sheet()) === 1)

  const plan = planAffiliateV2Angles({
    style: 'review_kamera',
    category: 'skincare_beauty',
    platform: 'tiktok',
    batch_size: 5,
    seed: 'angle-uji',
    truth_status: 'confirmed',
  })
  assert.ok(plan.ok)
  const cardsRusak = plan.cards.map((card, index) =>
    index === 1 ? { ...card, background: plan.cards[0].background } : card,
  )
  const angleFailures = validateAffiliateV2ScriptBatchUniqueness([a], {
    truth_sheet: sheet(),
    angle_cards: cardsRusak,
    now: NOW,
  })
  assert.ok(angleFailures.some((failure) => failure.code === 'ANGLE_TIDAK_UNIK'))
})
