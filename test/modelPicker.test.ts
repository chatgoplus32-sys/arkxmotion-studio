import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  categoryGroups,
  cheapestModelValue,
  cleanModelLabel,
  filterModels,
  modelCategory,
  presentModel,
  priceRangeLabel,
  type PickerModel,
} from '../src/pages/image-to-video/modelPicker'

const nexabot: PickerModel[] = [
  { value: 'nb:t2v', label: '✍️ Text to Video — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, apiModel: 't2v' },
  { value: 'nb:i2v', label: '🧩 Ingredients to Video (1-5 img) — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, apiModel: 'i2v' },
  { value: 'nb:r2v', label: '🎬 Reference Video to Video — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, apiModel: 'r2v' },
  { value: 'nb:extend', label: '⏩ Extend Video (1 video) — Omni Flash 1.2 (ARKX Nxbot)', cr: 0.3, apiModel: 'extend' },
  { value: 'nb:hw45_t2v', label: '✍️ Text to Video 45 dtk — HappyWan 45s 480p Premium (ARKX Nxbot)', cr: 1.5, apiModel: 'happywan45_t2v' },
  { value: 'nb:klingmc3', label: '🎭 Motion Control (1 gambar + 1 video) — Kling Motion Control 3.0 Premium (ARKX Nxbot)', cr: 1.5, apiModel: 'klingmotion3_motion' },
]

test('cleanModelLabel membuang emoji dan nama provider berulang', () => {
  assert.equal(cleanModelLabel('✍️ Text to Video — Omni Flash 1.2 (ARKX Nxbot)'), 'Text to Video — Omni Flash 1.2')
  assert.equal(cleanModelLabel('Kling 3.0 (Framia)'), 'Kling 3.0')
})

test('presentModel: nama bersih, kategori, badge, premium', () => {
  const hw = presentModel(nexabot[4])
  assert.equal(hw.name, 'HappyWan 45s 480p Premium')
  assert.equal(hw.category, 'teks')
  assert.equal(hw.premium, true)
  assert.ok(hw.badges.includes('45 detik'))
  assert.ok(hw.badges.includes('480p'))

  const kling = presentModel(nexabot[5])
  assert.equal(kling.category, 'motion')
  assert.ok(kling.badges.includes('1 gambar + 1 video'))

  const i2v = presentModel(nexabot[1])
  assert.equal(i2v.category, 'referensi')
  assert.ok(i2v.badges.includes('1-5 gambar'))
})

test('presentModel: kartu Extend ARKXVids menampilkan nama model, bukan frasa mode beremoji', () => {
  const ext = presentModel({ value: 'nb:nvx_extend', label: '⏩ Extend Video (1 video) — ARKXVids 2.0 Premium (ARKX Nxbot)', cr: 0.5, apiModel: 'nexavids_extend' })
  assert.equal(ext.name, 'ARKXVids 2.0 Premium')
  assert.equal(ext.premium, true)
  assert.equal(ext.family, 'ARKXVids')
})

test('presentModel: HappyWAN ARKX Nxbot terdeteksi Premium walau label tanpa kata Premium', () => {
  const hw = presentModel({ value: 'nb:hw_i2v', label: '🧩 Image to Video (1-2 img) — HappyWAN (ARKX Nxbot)', cr: 0.5, apiModel: 'happywan_i2v' })
  assert.equal(hw.premium, true)
  assert.equal(hw.name, 'HappyWAN Premium')
  // Negatif: HappyWAN provider token/Rupiah BUKAN Premium Credit Nxbot.
  assert.equal(presentModel({ value: 'sv:happywan_server19', label: 'HappyWan · S19 — multi + audio, 2 token (ARKX SV labs)', cr: 2, apiModel: 'happywan_server19' }).premium, false)
  assert.equal(presentModel({ value: 'ua:happywan:image-to-video', label: 'HappyWAN 4.0 — Reference to Video (ARKX Studio)', cr: 6930, apiModel: 'happywan' }).premium, false)
})

test('modelCategory untuk label generik provider lain', () => {
  assert.equal(modelCategory({ value: 'sv:x', label: 'Kling 3 · S10 — 6/10s (ARKX SV labs)', cr: 1 }), 'gambar')
  assert.equal(modelCategory({ value: 'pb:x', label: 'Seedance 2.5 R2V Pro · 30 dtk', cr: 6000 }), 'referensi')
  assert.equal(modelCategory({ value: 'pb:y', label: 'Omni Flash 720p T2V · 10 dtk', cr: 1000 }), 'teks')
})

test('categoryGroups hanya kategori yang ada, urut alur pemula', () => {
  const groups = categoryGroups(nexabot)
  assert.deepEqual(groups.map((g) => g.category), ['teks', 'referensi', 'motion', 'perpanjang'])
  assert.equal(groups[0].count, 2)
})

test('filterModels: kategori + pencarian + urut termurah', () => {
  assert.equal(filterModels(nexabot, { category: 'teks' }).length, 2)
  assert.deepEqual(filterModels(nexabot, { search: 'happywan premium' }).map((m) => m.value), ['nb:hw45_t2v'])
  assert.deepEqual(filterModels(nexabot, { search: 'motion' }).map((m) => m.value), ['nb:klingmc3'])
  const sorted = filterModels(nexabot, { sort: 'termurah' })
  assert.equal(sorted[0].cr, 0.3)
  assert.equal(sorted[sorted.length - 1].cr, 1.5)
  assert.equal(filterModels(nexabot, { search: 'tidakada' }).length, 0)
})

test('cheapestModelValue dan priceRangeLabel', () => {
  assert.equal(cheapestModelValue(nexabot), 'nb:t2v')
  assert.equal(cheapestModelValue([{ value: 'a', label: 'A', cr: 1 }, { value: 'b', label: 'B', cr: 1 }]), null)
  assert.equal(priceRangeLabel(nexabot, (cr) => `${cr} kredit`), '0.3 kredit–1.5 kredit')
  assert.equal(priceRangeLabel([], (cr) => `${cr}`), null)
  assert.equal(priceRangeLabel([{ value: 'a', label: 'A', cr: 2 }], (cr) => `${cr} token`), '2 token')
})
