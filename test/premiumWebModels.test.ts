// ─── Model premium jalur web Premium Generator ───────────────────────────
// HappyWan 45s 480p, Seedance 2.5 Flash 30s 480p, Kling Motion Control 3.0:
// 1,5 Premium Credit upstream = Rp1.500 / 6 unit seperempat kredit, sesi
// cookie (bukan API key), tidak dibebaskan paket. Yang dikunci di sini:
// pengenalan model premium, tarif + unit, pengecualian seedance25flash dari
// daftar model terhapus, aturan media, cermin klien, dan katalog UI.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NEXABOT_MODEL_PRICES,
  isPremiumCreditModelName,
  isPremiumWebModelName,
  isRemovedNexabotModelName,
  premiumUnitsForModel,
} from '../shared/pricing.ts'
import {
  isPremiumCreditModelName as isPremiumCreditKlien,
  isPremiumWebModelName as isPremiumWebKlien,
  nexabotFreeForModel,
  premiumUnitsForModel as premiumUnitsKlien,
} from '../src/lib/nexabotWallet.ts'
import { NB_MEDIA_RULES, nbValidateMedia } from '../src/lib/nexabotMediaRules.ts'
import { MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA, PROVIDER_MODELS, QUALITY_OPTIONS } from '../src/pages/image-to-video/constants.ts'

const MODEL_TAGIH = [
  'happywan45_t2v', 'happywan45_i2v', 'happywan45_r2v',
  'seedance25flash_t2v', 'seedance25flash_i2v', 'seedance25flash_r2v',
  'seedance26flash_t2v', 'seedance26flash_i2v', 'seedance26flash_r2v',
  'klingmotion3_motion',
]

test('model jalur web dikenali premium: tarif member per model / unit kredit per model, cermin klien sepakat', () => {
  // Tarif member (keputusan operator 20 Des 2026): HappyWAN 45s Rp2.500 =
  // 2,5 kredit (10 unit), Seedance 2.5 Flash Rp2.000 = 2 kredit (8 unit),
  // Kling Motion Control 3.0 Rp1.500 = 1,5 kredit (6 unit). 1 kredit = Rp1.000.
  const tarifMember: Record<string, number> = {
    'happywan45_t2v': 2500, 'happywan45_i2v': 2500, 'happywan45_r2v': 2500,
    'seedance25flash_t2v': 2000, 'seedance25flash_i2v': 2000, 'seedance25flash_r2v': 2000,
    'seedance26flash_t2v': 2000, 'seedance26flash_i2v': 2000, 'seedance26flash_r2v': 2000,
    'klingmotion3_motion': 1500,
  }
  const unitMember: Record<string, number> = {
    'happywan45_t2v': 10, 'happywan45_i2v': 10, 'happywan45_r2v': 10,
    'seedance25flash_t2v': 8, 'seedance25flash_i2v': 8, 'seedance25flash_r2v': 8,
    'seedance26flash_t2v': 8, 'seedance26flash_i2v': 8, 'seedance26flash_r2v': 8,
    'klingmotion3_motion': 6,
  }
  for (const model of MODEL_TAGIH) {
    // Sejak 23 Des 2026 Seedance 2.5 Flash memakai API Premium resmi
    // (bukan jalur web lagi) tapi TETAP model Premium Credit.
    const web = !model.startsWith('seedance25flash_')
    assert.equal(isPremiumWebModelName(model), web, model)
    assert.equal(isPremiumCreditModelName(model), true, model)
    assert.equal(NEXABOT_MODEL_PRICES[model], tarifMember[model], model)
    assert.equal(premiumUnitsForModel(model), unitMember[model], model)
    assert.equal(isPremiumWebKlien(model), web, model)
    assert.equal(isPremiumCreditKlien(model), true, model)
    assert.equal(premiumUnitsKlien(model), unitMember[model], model)
  }
  // Model lama tidak berubah.
  assert.equal(isPremiumWebModelName('happywan'), false)
  assert.equal(isPremiumWebModelName('nexavids_t2v'), false)
  assert.equal(premiumUnitsForModel('happywan_15s'), 6)
  assert.equal(premiumUnitsForModel('nexavids_t2v'), 2)
})

test('seedance25flash Premium dihapus (ditolak deduct), seedance26 tetap dikecualikan', () => {
  for (const model of ['seedance25flash_t2v', 'seedance25flash_i2v', 'seedance25flash_r2v', 'nb:seedance25flash_r2v']) {
    assert.equal(isRemovedNexabotModelName(model), true, model)
  }
  for (const model of ['seedance26flash_t2v', 'seedance26flash_i2v', 'seedance26flash_r2v', 'nb:seedance26flash_r2v']) {
    assert.equal(isRemovedNexabotModelName(model), false, model)
  }
  for (const model of ['seedance', 'seedance-2.5', 'seedance25', 'seedance25_30s', 'nexadance', 'nb:seedance']) {
    assert.equal(isRemovedNexabotModelName(model), true, model)
  }
})

test('paket Unlimited tidak menggratiskan model premium jalur web', () => {
  const wallet: any = {
    balance: 0,
    unlimited: { active: true },
    booster_unlimited: { active: true },
  }
  for (const model of MODEL_TAGIH) {
    assert.equal(nexabotFreeForModel(wallet, model), false, model)
  }
  assert.equal(nexabotFreeForModel(wallet, 't2v'), true)
})

test('aturan media: i2v 1-2 gambar, r2v total terbatas, motion tepat 1+1', () => {
  assert.deepEqual(NB_MEDIA_RULES.happywan45_t2v, { minImages: 0, maxImages: 0, minVideos: 0, maxVideos: 0 })
  assert.equal(nbValidateMedia('happywan45_i2v', 2, 0), null)
  assert.match(String(nbValidateMedia('happywan45_i2v', 3, 0)), /1-2/)
  assert.equal(nbValidateMedia('seedance25flash_i2v', 1, 0), null)
  assert.equal(nbValidateMedia('happywan45_r2v', 19, 1), null)
  assert.match(String(nbValidateMedia('happywan45_r2v', 21, 0)), /0-20/)
  // Seedance 2.5 Flash (API Premium resmi): gambar saja, i2v/r2v 1-10.
  assert.equal(nbValidateMedia('seedance25flash_r2v', 9, 0), null)
  assert.match(String(nbValidateMedia('seedance25flash_r2v', 9, 1)), /video/)
  assert.match(String(nbValidateMedia('seedance25flash_r2v', 11, 0)), /1-10/)
  assert.equal(nbValidateMedia('seedance26flash_i2v', 1, 0), null)
  assert.match(String(nbValidateMedia('seedance26flash_r2v', 11, 0)), /0-10/)
  assert.equal(nbValidateMedia('klingmotion3_motion', 1, 1), null)
  assert.match(String(nbValidateMedia('klingmotion3_motion', 1, 0)), /video/)
  assert.match(String(nbValidateMedia('klingmotion3_motion', 2, 1)), /tepat 1 gambar/)
})

test('katalog UI: model koid disembunyikan sementara, termasuk Kling (22 Des 2026)', () => {
  // Keputusan operator 21–22 Des 2026: HappyWan 45s, Seedance 2.6,
  // Kling Motion Control 3.0, dan HappyWAN 10/15 detik upstream-nya
  // koid — disembunyikan dari katalog member. Seedance 2.5 Flash
  // ditampilkan lagi 28 Des 2026 (picker Premium). Tarif/backend
  // tetap ada supaya gampang ditampilkan lagi.
  const disembunyikan = [
    'happywan45_t2v', 'happywan45_i2v', 'happywan45_r2v',
    'seedance26flash_t2v', 'seedance26flash_i2v', 'seedance26flash_r2v',
    'klingmotion3_motion',
    'happywan_t2v', 'happywan_i2v',
  ]
  assert.deepEqual([...MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA].sort(), [...disembunyikan].sort())
  const katalog = PROVIDER_MODELS.nexabot
  const byApi = new Map(katalog.map((m) => [m.apiModel, m]))
  for (const model of disembunyikan) {
    assert.equal(byApi.has(model), false, `katalog tidak boleh memuat ${model}`)
  }
  for (const model of MODEL_TAGIH.filter((m) => !MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.has(m) && !m.startsWith('seedance25flash_'))) {
    const entri = byApi.get(model)
    assert.ok(entri, `katalog harus memuat ${model}`)
    // Seedance 2.5 Flash kini ditagih API Premium: Rp2.000 = 2 kredit.
    assert.equal(entri.cr, model.startsWith('seedance25flash_') ? 2 : 1.5, model)
    const kualitas = QUALITY_OPTIONS.nexabot[entri.value]
    assert.ok(kualitas?.length, `opsi kualitas ${entri.value}`)
    assert.ok(kualitas.every((q) => q.cr === (model.startsWith('seedance25flash_') ? 2 : 1.5)), model)
  }
  // Seedance 2.5 Flash Premium dihapus 28 Des 2026: tidak ada di katalog.
  for (const model of ['seedance25flash_t2v', 'seedance25flash_i2v', 'seedance25flash_r2v']) {
    assert.equal(byApi.has(model), false, `katalog tidak boleh memuat ${model}`)
  }
  // Kling ikut disembunyikan (22 Des 2026); opsi kualitasnya tetap ada di
  // katalog kualitas supaya tinggal mengosongkan set saat upstream pulih.
  assert.equal(byApi.has('klingmotion3_motion'), false)
  const kling = QUALITY_OPTIONS.nexabot['nb:klingmc3']
  assert.deepEqual(kling.map((q) => q.resolution), ['720p', '1080p'])
})

test('katalog NexaVids: harga tampil = tarif billing member (0,5 kredit/Rp500)', () => {
  // Docs upstream menulis 0,4 Premium Credit, tapi billing member memotong
  // premiumUnitsForModel = 2 unit = 0,5 kredit (Rp500). Kartu model & opsi
  // durasi tidak boleh menampilkan 0,4 — member akan merasa ditagih lebih.
  const katalog = PROVIDER_MODELS.nexabot
  for (const model of ['nexavids_t2v', 'nexavids_i2v', 'nexavids_r2v', 'nexavids_extend']) {
    const entri = katalog.find((m) => m.apiModel === model)
    assert.ok(entri, `katalog harus memuat ${model}`)
    assert.equal(entri.cr, premiumUnitsForModel(model) / 4, model)
    assert.equal(NEXABOT_MODEL_PRICES[model], 500, model)
    const kualitas = QUALITY_OPTIONS.nexabot[entri.value]
    assert.ok(kualitas?.length, `opsi kualitas ${entri.value}`)
    assert.ok(kualitas.every((q) => q.cr === entri.cr), model)
  }
})
