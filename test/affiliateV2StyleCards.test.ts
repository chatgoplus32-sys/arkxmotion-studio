// ─── Kartu gaya dan bank background V2 (Fase 1 Paket 3, 29 Des 2026) ────
// Mengunci kontrak desain Paket 3: enam kartu lengkap sebagai data berversi,
// bank background 20 per kategori, setiap kombinasi gaya x kategori x mode
// yang ditawarkan menghasilkan minimal 15 background tersaring, contoh hook
// bebas sapaan/kelangkaan/klaim terlarang global, dan racun_live rilis
// paling akhir. Flag per gaya tetap mati dijaga test isolasi Paket 1.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const {
  AFFILIATE_V2_BACKGROUND_BANKS,
  AFFILIATE_V2_EMOTIONS,
  AFFILIATE_V2_HOOK_TYPES,
  AFFILIATE_V2_MIN_BACKGROUNDS,
  AFFILIATE_V2_STYLE_CARDS,
  AFFILIATE_V2_STYLE_CARD_LIST,
  affiliateV2ActionsFor,
  affiliateV2BackgroundsFor,
  affiliateV2ModeNeedsFacePhoto,
  affiliateV2ModeVoice,
  affiliateV2StyleOffered,
} = await import('../shared/affiliateV2StyleCards.js')
const { AFFILIATE_V2_STYLES } = await import('../shared/affiliateV2Styles.js')
const { AFFILIATE_V2_CATEGORIES } = await import('../shared/affiliateV2TruthSheet.js')
const { AFFILIATE_V2_GLOBAL_FORBIDDEN_CLAIMS } = await import('../shared/affiliateV2ClaimRules.js')

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

test('keenam kunci kartu persis sama dengan daftar gaya Paket 1 dan flag per gaya', () => {
  assert.deepEqual(Object.keys(AFFILIATE_V2_STYLE_CARDS).sort(), [...AFFILIATE_V2_STYLES].sort())
  for (const flagsFile of ['src/lib/featureFlags.ts', 'server/lib/featureFlags.ts']) {
    const flags = read(flagsFile)
    for (const style of AFFILIATE_V2_STYLES) {
      assert.match(flags, new RegExp(`${style}: false`), `${flagsFile} flag ${style} harus ada dan mati`)
    }
  }
  for (const card of AFFILIATE_V2_STYLE_CARD_LIST) {
    assert.equal(card.release_flag, card.key)
    assert.ok(card.version >= 1)
    assert.ok(card.label.length > 0)
    assert.ok(card.description.length > 0)
  }
})

test('tiap kartu lengkap: mode, beat, aksi, hook, emosi, staging', () => {
  for (const card of AFFILIATE_V2_STYLE_CARD_LIST) {
    assert.ok(card.visible_modes.includes(card.default_mode), `${card.key} mode default harus sah`)
    for (const mode of card.visible_modes) {
      assert.equal(
        card.needs_face_photo_by_mode[mode],
        affiliateV2ModeNeedsFacePhoto(mode),
        `${card.key}/${mode} kebutuhan foto wajah`,
      )
      assert.equal(card.voice_by_mode[mode], affiliateV2ModeVoice(mode), `${card.key}/${mode} suara`)
      assert.ok((card.staging_by_mode[mode] ?? '').length > 0, `${card.key}/${mode} staging`)
    }
    // Beat hook 0-3, isi 3-12, CTA tepat satu sebagai beat terakhir 12-15.
    assert.deepEqual(
      card.beats.map((b) => [b.key, b.start_sec, b.end_sec]),
      [
        ['hook', 0, 3],
        ['isi', 3, 12],
        ['cta', 12, 15],
      ],
      `${card.key} beat`,
    )
    assert.equal(card.beats.filter((b) => b.key === 'cta').length, 1)
    assert.ok(card.allowed_actions.length >= 8, `${card.key} aksi diizinkan minimal 8`)
    assert.equal(new Set(card.allowed_actions).size, card.allowed_actions.length, `${card.key} aksi duplikat`)
    assert.ok(card.forbidden_actions.length >= 4, `${card.key} aksi terlarang`)
    assert.ok(card.hook_types.length >= 3 && card.hook_types.length <= 5, `${card.key} jenis hook 3-5`)
    for (const hookType of card.hook_types) {
      assert.ok(AFFILIATE_V2_HOOK_TYPES.includes(hookType))
      assert.ok((card.hook_examples[hookType] ?? []).length >= 1, `${card.key} contoh hook ${hookType}`)
    }
    for (const emotion of card.emotion_range) assert.ok(AFFILIATE_V2_EMOTIONS.includes(emotion))
    assert.ok(card.background_tags.length >= 3)
    assert.deepEqual([...card.category_rules.allowed_categories].sort(), [...AFFILIATE_V2_CATEGORIES].sort())
  }
})

test('mode wajah meminta foto wajah, POV dan produk saja tidak; default sesuai desain', () => {
  assert.equal(affiliateV2ModeNeedsFacePhoto('face_product'), true)
  assert.equal(affiliateV2ModeNeedsFacePhoto('pov_hands'), false)
  assert.equal(affiliateV2ModeNeedsFacePhoto('product_only'), false)
  assert.equal(affiliateV2ModeVoice('face_product'), 'dialog_langsung')
  assert.equal(affiliateV2ModeVoice('pov_hands'), 'voiceover')
  assert.equal(affiliateV2ModeVoice('product_only'), 'voiceover')
  // Unboxing default POV tangan; storytelling mode aktivitas menyusul.
  assert.equal(AFFILIATE_V2_STYLE_CARDS.unboxing.default_mode, 'pov_hands')
  assert.deepEqual(AFFILIATE_V2_STYLE_CARDS.unboxing.visible_modes, ['pov_hands', 'face_product'])
  assert.deepEqual(AFFILIATE_V2_STYLE_CARDS.storytelling.planned_modes, ['activity'])
  assert.ok(!AFFILIATE_V2_STYLE_CARDS.storytelling.visible_modes.includes('activity'))
  assert.deepEqual(AFFILIATE_V2_STYLE_CARDS.demo_cara_pakai.visible_modes, ['pov_hands', 'product_only'])
})

test('bank aksi per kategori untuk pov_pakai dan demo_cara_pakai', () => {
  for (const style of ['pov_pakai', 'demo_cara_pakai'] as const) {
    const card = AFFILIATE_V2_STYLE_CARDS[style]
    for (const category of AFFILIATE_V2_CATEGORIES) {
      assert.ok((card.actions_by_category?.[category] ?? []).length >= 4, `${style}/${category} aksi kategori`)
      assert.ok(affiliateV2ActionsFor(style, category).length >= 12, `${style}/${category} total aksi`)
    }
  }
})

test('bank background 20 per kategori, tanpa duplikat, bertag suasana dan mode', () => {
  assert.deepEqual(Object.keys(AFFILIATE_V2_BACKGROUND_BANKS).sort(), [...AFFILIATE_V2_CATEGORIES].sort())
  for (const category of AFFILIATE_V2_CATEGORIES) {
    const bank = AFFILIATE_V2_BACKGROUND_BANKS[category]
    assert.ok(bank.length >= 18 && bank.length <= 20, `${category} bank 18-20`)
    const names = bank.map((entry) => entry.name.toLowerCase())
    assert.equal(new Set(names).size, names.length, `${category} background duplikat`)
    for (const entry of bank) {
      assert.ok(entry.tags.length >= 3, `${category}/${entry.name} tag suasana`)
      assert.ok(entry.modes.length >= 1, `${category}/${entry.name} mode`)
    }
  }
})

test('setiap kombinasi gaya x kategori x mode yang ditawarkan tersaring minimal 15', () => {
  let minimum = Number.POSITIVE_INFINITY
  for (const card of AFFILIATE_V2_STYLE_CARD_LIST) {
    for (const category of AFFILIATE_V2_CATEGORIES) {
      for (const mode of card.visible_modes) {
        const filtered = affiliateV2BackgroundsFor(card.key, category, mode)
        minimum = Math.min(minimum, filtered.length)
        assert.ok(
          filtered.length >= AFFILIATE_V2_MIN_BACKGROUNDS,
          `${card.key}/${category}/${mode} tersaring ${filtered.length} < ${AFFILIATE_V2_MIN_BACKGROUNDS}`,
        )
        assert.equal(affiliateV2StyleOffered(card.key, category, mode), true)
        // Hasil saringan tanpa duplikat, siap untuk batch 15 berbeda semua.
        assert.equal(new Set(filtered.map((entry) => entry.name)).size, filtered.length)
      }
      // Mode yang tidak sah untuk gaya ini tidak ditawarkan.
      const modeTidakSah = (['face_product', 'pov_hands', 'product_only'] as const).find(
        (mode) => !card.visible_modes.includes(mode),
      )
      if (modeTidakSah) assert.equal(affiliateV2StyleOffered(card.key, category, modeTidakSah), false)
    }
  }
  assert.ok(minimum >= AFFILIATE_V2_MIN_BACKGROUNDS)
})

test('contoh hook bebas sapaan, frasa kelangkaan, dan klaim terlarang global', () => {
  const sapaan = /\b(halo|hai|hei|selamat pagi|selamat siang|selamat sore|selamat malam|perkenalkan|assalamualaikum)\b/i
  const kelangkaan =
    /\b(jangan sampai habis|stok terbatas|stok menipis|buruan|kehabisan|hari ini saja|harga naik|promo berakhir|sebelum kehabisan)\b/i
  for (const card of AFFILIATE_V2_STYLE_CARD_LIST) {
    for (const examples of Object.values(card.hook_examples)) {
      for (const example of examples ?? []) {
        assert.doesNotMatch(example, sapaan, `${card.key}: "${example}" berisi sapaan`)
        assert.doesNotMatch(example, kelangkaan, `${card.key}: "${example}" berisi kelangkaan`)
        for (const forbidden of AFFILIATE_V2_GLOBAL_FORBIDDEN_CLAIMS) {
          const pattern = new RegExp(`\\b${forbidden.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
          assert.doesNotMatch(example, pattern, `${card.key}: "${example}" berisi klaim terlarang "${forbidden}"`)
        }
      }
    }
  }
})

test('racun_live kartu baru belum terbukti dan urutan rilis paling akhir', () => {
  const orders = AFFILIATE_V2_STYLE_CARD_LIST.map((card) => card.release_order)
  assert.deepEqual(orders, [1, 2, 3, 4, 5, 6])
  const terakhir = AFFILIATE_V2_STYLE_CARD_LIST[AFFILIATE_V2_STYLE_CARD_LIST.length - 1]
  assert.equal(terakhir.key, 'racun_live')
  assert.equal(terakhir.proven_from_old_code, false)
  for (const card of AFFILIATE_V2_STYLE_CARD_LIST.slice(0, -1)) {
    assert.equal(card.proven_from_old_code, true, `${card.key} berfondasi gaya lama`)
    assert.ok(card.source_old_styles.length >= 1)
  }
})

test('modul lama tidak disentuh: kartu V2 tidak mengimpor staging atau master prompt lama', () => {
  const source = read('shared/affiliateV2StyleCards.ts')
  assert.doesNotMatch(source, /affiliatePov|masterPromptAffiliate|affiliateAuto/)
  assert.match(source, /from '\.\/affiliateV2Styles\.js'/)
  assert.match(source, /from '\.\/affiliateV2TruthSheet\.js'/)
})
