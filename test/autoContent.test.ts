import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AUTO_CONTENT_CATEGORIES,
  AUTO_CONTENT_LANGUAGES,
  AUTO_CONTENT_TEMPLATES,
  autoContentDefaultAnswers,
  autoContentFieldsOf,
  autoContentImagesOf,
  autoContentOrientation,
  autoContentPrompt,
  autoContentSelectLabel,
  autoContentTemplateById,
  autoContentValidate,
} from '../src/lib/autoContent.js'
import { AUTO_CONTENT_FIELDS, AUTO_CONTENT_IMAGES } from '../src/lib/autoContentData.js'

test('pustaka template lengkap dan terindeks dengan benar', () => {
  assert.equal(AUTO_CONTENT_CATEGORIES.length, 9)
  assert.ok(AUTO_CONTENT_TEMPLATES.length >= 90)

  const catIds = new Set(AUTO_CONTENT_CATEGORIES.map((c) => c.id))
  const ids = new Set<string>()
  for (const t of AUTO_CONTENT_TEMPLATES) {
    assert.ok(!ids.has(t.id), `id duplikat: ${t.id}`)
    ids.add(t.id)
    assert.ok(catIds.has(t.category), `${t.id}: kategori tak dikenal ${t.category}`)
    assert.ok(t.defaultRatio === 1 || t.defaultRatio === 2, `${t.id}: ratio ${t.defaultRatio}`)
    assert.ok([8, 10, 15].includes(t.defaultDuration), `${t.id}: durasi ${t.defaultDuration}`)
    assert.ok(t.fields.length > 0, `${t.id}: tanpa field`)
    for (const i of t.fields) {
      assert.ok(i >= 0 && i < AUTO_CONTENT_FIELDS.length, `${t.id}: indeks field ${i} di luar pool`)
    }
    for (const i of t.images) {
      assert.ok(i >= 0 && i < AUTO_CONTENT_IMAGES.length, `${t.id}: indeks gambar ${i} di luar pool`)
    }
  }

  assert.ok(AUTO_CONTENT_LANGUAGES.some((l) => l.value === 'id'))
  assert.ok(AUTO_CONTENT_LANGUAGES.some((l) => l.value === 'en'))
})

test('setiap field select punya options valid dan default yang konsisten', () => {
  for (const f of AUTO_CONTENT_FIELDS) {
    assert.ok(['text', 'textarea', 'select'].includes(f.type), `${f.id}: type ${f.type}`)
    if (f.type === 'select') {
      assert.ok(f.options && f.options.length > 0, `${f.id}: select tanpa options`)
      const values = new Set(f.options!.map((o) => o.value))
      if (f.default !== undefined) {
        assert.ok(values.has(f.default), `${f.id}: default "${f.default}" tidak ada di options`)
      }
      if (f.required) {
        assert.ok(f.default !== undefined, `${f.id}: select wajib tanpa default (user selalu gagal validasi)`)
      }
    }
  }
})

test('decode template → field & slot gambar final', () => {
  const t = autoContentTemplateById('ugc-vlog-review')
  assert.ok(t, 'template ugc-vlog-review harus ada')
  assert.equal(t.name, 'Vlog Product Review')

  const fields = autoContentFieldsOf(t)
  assert.equal(fields.length, t.fields.length)
  assert.ok(fields.some((f) => f.id === 'brand' && f.required))
  assert.ok(fields.some((f) => f.id === 'cta' && !f.required))

  const images = autoContentImagesOf(t)
  assert.ok(images.some((s) => s.id === 'product' && s.required))
  assert.ok(images.some((s) => s.id === 'person' && !s.required))

  assert.equal(autoContentTemplateById('tidak-ada'), undefined)
})

test('default jawaban memakai default dari tiap field', () => {
  const t = autoContentTemplateById('ugc-vlog-review')!
  const answers = autoContentDefaultAnswers(t)
  for (const f of autoContentFieldsOf(t)) {
    assert.equal(answers[f.id], f.default ?? '', `${f.id}`)
  }
  // brand tidak punya default — wajib diisi user
  assert.equal(answers.brand, '')
})

test('validasi menandai field & foto wajib yang kosong', () => {
  const t = autoContentTemplateById('ugc-vlog-review')!
  const answers = autoContentDefaultAnswers(t)

  const errs = autoContentValidate(t, answers, [])
  assert.ok(errs.some((e) => e.includes('Brand name')), errs.join(' | '))
  assert.ok(errs.some((e) => e.includes('Product photo')), errs.join(' | '))

  const filled = { ...answers, brand: 'Glowra', product: 'Shampoo 250ml', details: 'Bebas ketombe' }
  assert.deepEqual(autoContentValidate(t, filled, ['product']), [])
})

test('prompt memuat scene, durasi, dan arah rasio', () => {
  const t = autoContentTemplateById('ugc-vlog-review')!
  const p = autoContentPrompt(t, autoContentDefaultAnswers(t), { duration: 15, ratio: 2, voice: false })
  assert.match(p, /^Create a 15-second 9:16 vertical video/)
  assert.ok(p.includes(`Scene: ${t.description}`))
  assert.equal(autoContentOrientation(1), '16:9 landscape')
  assert.equal(autoContentOrientation(2), '9:16 vertical')

  const pLandscape = autoContentPrompt(t, autoContentDefaultAnswers(t), { duration: 8, ratio: 1, voice: false })
  assert.match(pLandscape, /Create a 8-second 16:9 landscape video/)
  // field opsional yang kosong tidak ikut tercetak
  assert.ok(!pLandscape.includes('Call to action:'))
})

test('nilai select ditampilkan sebagai label, bukan kodingan', () => {
  const t = autoContentTemplateById('ugc-vlog-review')!
  const gender = autoContentFieldsOf(t).find((f) => f.id === 'gender')
  assert.ok(gender && gender.type === 'select')
  const opt = gender.options![0]
  assert.notEqual(opt.label, opt.value)

  assert.equal(autoContentSelectLabel(gender, opt.value), opt.label)
  const p = autoContentPrompt(t, { ...autoContentDefaultAnswers(t), gender: opt.value }, {
    duration: 15,
    ratio: 2,
    voice: false,
  })
  assert.ok(p.includes(opt.label), `prompt harus memuat label "${opt.label}"`)
})

test('voiceover memakai bahasa pilihan dan baris script tidak dobel', () => {
  const t = AUTO_CONTENT_TEMPLATES.find(
    (x) => x.voice && autoContentFieldsOf(x).some((f) => f.id === 'script'),
  )
  assert.ok(t, 'harus ada template bersuara yang punya field script')

  const withScript = { ...autoContentDefaultAnswers(t), script: 'Coba sekarang!' }
  const p = autoContentPrompt(t, withScript, { duration: 10, ratio: 2, languageLabel: 'Bahasa Indonesia' })
  assert.ok(p.includes('Voiceover in Bahasa Indonesia: "Coba sekarang!"'), p)
  // script hanya muncul sekali (di blok voiceover, bukan juga di baris field)
  assert.equal(p.split('Coba sekarang!').length - 1, 1)

  // tanpa script → panduan voiceover otomatis
  const pAuto = autoContentPrompt(t, autoContentDefaultAnswers(t), {
    duration: 10,
    ratio: 2,
    languageLabel: 'Bahasa Indonesia',
  })
  assert.match(pAuto, /Voiceover in Bahasa Indonesia: a short, natural spoken line/)

  // voice dimatikan → tidak ada blok voiceover, script tampil sebagai baris field biasa
  const pOff = autoContentPrompt(t, withScript, { duration: 10, ratio: 2, voice: false })
  assert.ok(!pOff.includes('Voiceover'))
  const scriptField = autoContentFieldsOf(t).find((f) => f.id === 'script')!
  assert.ok(pOff.includes(`${scriptField.label}: Coba sekarang!`), pOff)
})

test('template tanpa voiceover tidak memunculkan blok voiceover', () => {
  const t = AUTO_CONTENT_TEMPLATES.find((x) => !x.voice)
  assert.ok(t, 'harus ada template non-voice')
  const p = autoContentPrompt(t, autoContentDefaultAnswers(t), { duration: 10, ratio: 2 })
  assert.ok(!p.includes('Voiceover'))
})
