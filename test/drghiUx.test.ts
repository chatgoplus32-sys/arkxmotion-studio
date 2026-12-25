// ─── ARKX Drghi (provider dirghi, jalur Biasa) ───────────────────────────
// Ritme Citra: pilih model AI → kebutuhan/mode → ukuran/durasi →
// lampirkan → prompt → periksa & buat. Provider lain (Nxbot, SV labs,
// PSbot, Studio, Muller), jalur ARKXVids Premium, backend/billing/tarif
// tidak diganggu. Yang dikunci: 10 model + pengelompokan kemampuan +
// aturan lampiran/mode/harga dari spec katalog (termasuk harga per
// resolusi MiniMax H3), validasi cermin buildDirghiPayload sebelum
// saldo Rupiah dipotong, prompt boleh kosong, dan segel sumber urutan
// langkah + pemisahan provider di ImageToVideo.tsx.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DRGHI_CATALOG,
  DRGHI_GROUPS,
  drghiCaraPakai,
  drghiDefaultMode,
  drghiInputBadges,
  drghiMetaOfValue,
  drghiModeButuh,
  drghiModeLimits,
  drghiModeMetaOf,
  drghiModelsInGroup,
  drghiValidate,
} from '../src/lib/drghiUx.ts'
import { buildDirghiPayload, getDirghiSpec } from '../src/lib/dirghi.ts'
import {
  MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA,
  PROVIDER_MODELS,
  QUALITY_OPTIONS,
} from '../src/pages/image-to-video/constants.ts'

const PAGE = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')

test('katalog Drghi: 10 model video, value sama persis dengan katalog halaman', () => {
  assert.equal(DRGHI_CATALOG.length, 10)
  assert.deepEqual(
    DRGHI_CATALOG.map((m) => m.value).sort(),
    PROVIDER_MODELS.dirghi.map((m) => m.value).sort(),
  )
  // Kelompok kemampuan: teks-foto 4 (Grok + 3 MiniMax), foto Wan 5, referensi 1.
  assert.deepEqual(
    DRGHI_GROUPS.map((g) => drghiModelsInGroup(g.id).length),
    [4, 5, 1],
  )
  // Tidak ada nama tampil yang sama persis (MiniMax dibedakan resolusi).
  const labels = DRGHI_CATALOG.map((m) => m.label)
  assert.equal(new Set(labels).size, labels.length)
  // Model motion Kling MC tidak masuk halaman ini.
  for (const entry of DRGHI_CATALOG) {
    assert.equal(drghiMetaOfValue(entry.value)!.spec.category, 'video', entry.value)
  }
})

test('harga/durasi/resolusi tiap model mengikuti spec katalog (bukan karangan)', () => {
  for (const entry of DRGHI_CATALOG) {
    const meta = drghiMetaOfValue(entry.value)!
    const spec = getDirghiSpec(meta.apiModel)!
    assert.equal(meta.price, spec.price, entry.value)
    assert.equal(meta.price, PROVIDER_MODELS.dirghi.find((m) => m.value === entry.value)?.cr, entry.value)
    assert.equal(meta.durationLabel, spec.durationLabel, entry.value)
    assert.equal(meta.resolution, spec.resolution, entry.value)
    assert.deepEqual(meta.aspects, ['9:16', '16:9'], entry.value)
    assert.equal(meta.promptMax, spec.promptMax, entry.value)
    // Opsi kualitas halaman: cr = harga spec; MiniMax durasi 5/10/15,
    // model lain satu opsi terkunci.
    const opts = QUALITY_OPTIONS.dirghi[entry.value] || []
    assert.ok(opts.length >= 1, entry.value)
    for (const o of opts) assert.equal(o.cr, meta.price, entry.value)
    if (meta.durations.length > 0) {
      assert.deepEqual(opts.map((o) => o.duration), meta.durations, entry.value)
      assert.deepEqual(opts.map((o) => o.value), meta.durations.map((d) => `d${d}`), entry.value)
    } else {
      assert.equal(opts.length, 1, entry.value)
      assert.equal(opts[0].value, 'fixed', entry.value)
    }
    // Kelompok sesuai kemampuan nyata.
    if (entry.group === 'teks-foto') assert.ok(meta.modes.some((m) => m.imageMin === 0), entry.value)
    if (entry.group === 'foto') {
      assert.ok(meta.modes.every((m) => m.imageMin === 1 && m.imageMax === 1 && m.video === 'none'), entry.value)
    }
    if (entry.group === 'referensi') {
      assert.ok(meta.modes.every((m) => m.video === 'required'), entry.value)
    }
  }
  const prices = DRGHI_CATALOG.map((m) => drghiMetaOfValue(m.value)!.price)
  assert.equal(Math.min(...prices), 1000)
  assert.equal(Math.max(...prices), 3500)
})

test('MiniMax H3: harga berubah menurut resolusi, 5 mode, durasi pilihan 5/10/15', () => {
  const h480 = drghiMetaOfValue('dg:minimax_h3_480p')!
  const h768 = drghiMetaOfValue('dg:minimax_h3_768p')!
  const h1080 = drghiMetaOfValue('dg:minimax_h3_1080p')!
  assert.equal(h480.price, 1000)
  assert.equal(h768.price, 1500)
  assert.equal(h1080.price, 2000)
  for (const meta of [h480, h768, h1080]) {
    assert.deepEqual(meta.durations, [5, 10, 15])
    assert.deepEqual(
      meta.modes.map((m) => m.id),
      ['free_creation', 'subject', 'first_last', 'video_edit', 'multi_ref'],
    )
    assert.equal(drghiDefaultMode(meta), 'free_creation')
    // Label mode Indonesia jelas, tidak disamarkan.
    assert.deepEqual(
      meta.modes.map((m) => drghiModeMetaOf(meta, m.id).labelId),
      ['Kreasi Bebas', 'Subjek', 'Foto Awal + Akhir', 'Edit Video', 'Multi-Referensi'],
    )
  }
  // Aturan lampiran per mode MiniMax persis spec.
  assert.deepEqual(drghiModeLimits(h480, 'free_creation'), { minImages: 0, maxImages: 1, video: 'none', maxVideos: 0 })
  assert.deepEqual(drghiModeLimits(h480, 'subject'), { minImages: 1, maxImages: 1, video: 'none', maxVideos: 0 })
  assert.deepEqual(drghiModeLimits(h480, 'first_last'), { minImages: 2, maxImages: 2, video: 'none', maxVideos: 0 })
  assert.deepEqual(drghiModeLimits(h480, 'video_edit'), { minImages: 0, maxImages: 1, video: 'required', maxVideos: 1 })
  assert.deepEqual(drghiModeLimits(h480, 'multi_ref'), { minImages: 0, maxImages: 9, video: 'optional', maxVideos: 3 })
  assert.match(drghiModeButuh(h480, 'first_last'), /tepat 2 foto/)
  assert.match(drghiModeButuh(h480, 'multi_ref'), /foto opsional maks 9 \+ video opsional maks 3/)
})

test('aturan lampiran Grok/Wan/Referensi cermin buildDirghiPayload', () => {
  const grok = drghiMetaOfValue('dg:grok_imagine')!
  assert.deepEqual(drghiModeLimits(grok, 'i2v'), { minImages: 0, maxImages: 1, video: 'none', maxVideos: 0 })
  assert.equal(drghiModeMetaOf(grok, 'i2v').labelId, 'Teks atau Foto Jadi Video')
  const wan = drghiMetaOfValue('dg:wan_3.0_720p_20s')!
  assert.deepEqual(drghiModeLimits(wan, 'i2v'), { minImages: 1, maxImages: 1, video: 'none', maxVideos: 0 })
  assert.equal(drghiModeMetaOf(wan, 'i2v').labelId, 'Foto Jadi Video')
  const ref = drghiMetaOfValue('dg:wan_3.0_ref')!
  assert.deepEqual(drghiModeLimits(ref, 'r2v'), { minImages: 1, maxImages: 6, video: 'required', maxVideos: 1 })

  // Payload builder menerima tepat batas yang ditampilkan UI.
  const img = (n: number) => Array.from({ length: n }, (_, i) => `https://x/${i}.jpg`)
  const vid = (n: number) => Array.from({ length: n }, (_, i) => `https://x/${i}.mp4`)
  assert.doesNotThrow(() => buildDirghiPayload(grok.spec, { mode: 'i2v', prompt: 'kota malam' }))
  assert.doesNotThrow(() => buildDirghiPayload(grok.spec, { mode: 'i2v', imageUrls: img(1) }))
  assert.throws(() => buildDirghiPayload(grok.spec, { mode: 'i2v' }), /foto atau prompt/)
  assert.doesNotThrow(() => buildDirghiPayload(wan.spec, { mode: 'i2v', imageUrls: img(1) }))
  assert.throws(() => buildDirghiPayload(wan.spec, { mode: 'i2v', imageUrls: img(2) }), /membutuhkan 1-1 foto/)
  assert.doesNotThrow(() => buildDirghiPayload(ref.spec, { mode: 'r2v', imageUrls: img(6), videoUrls: vid(1) }))
  assert.throws(() => buildDirghiPayload(ref.spec, { mode: 'r2v', imageUrls: img(1) }), /tepat 1 video/)
  const h3 = drghiMetaOfValue('dg:minimax_h3_768p')!
  assert.doesNotThrow(() => buildDirghiPayload(h3.spec, { mode: 'first_last', imageUrls: img(2), duration: 10 }))
  assert.throws(() => buildDirghiPayload(h3.spec, { mode: 'first_last', imageUrls: img(1), duration: 10 }), /membutuhkan 2-2 foto/)
  assert.doesNotThrow(() => buildDirghiPayload(h3.spec, { mode: 'multi_ref', imageUrls: img(9), videoUrls: vid(3), duration: 15 }))
  assert.throws(() => buildDirghiPayload(h3.spec, { mode: 'multi_ref', duration: 15 }), /prompt atau media/)
  assert.throws(() => buildDirghiPayload(h3.spec, { mode: 'free_creation', prompt: 'x', duration: 7 }), /Durasi/)
})

test('validasi sebelum charge: media, prompt boleh kosong, batas prompt', () => {
  const grok = drghiMetaOfValue('dg:grok_imagine')!
  const wan = drghiMetaOfValue('dg:wan_3.0')!
  const h3 = drghiMetaOfValue('dg:minimax_h3_480p')!
  const ref = drghiMetaOfValue('dg:wan_3.0_ref')!
  // Prompt kosong sah asal syarat media terpenuhi (pengecualian Drghi).
  assert.equal(drghiValidate(wan, 'i2v', '', { images: 1, videos: 0, audios: 0 }), null)
  assert.equal(drghiValidate(grok, 'i2v', '', { images: 1, videos: 0, audios: 0 }), null)
  assert.equal(drghiValidate(grok, 'i2v', 'kota malam', { images: 0, videos: 0, audios: 0 }), null)
  assert.match(drghiValidate(grok, 'i2v', '', { images: 0, videos: 0, audios: 0 })!, /butuh foto atau prompt/)
  assert.match(drghiValidate(wan, 'i2v', '', { images: 0, videos: 0, audios: 0 })!, /tepat 1 foto/)
  assert.match(drghiValidate(wan, 'i2v', '', { images: 2, videos: 0, audios: 0 })!, /maks 1 foto/)
  assert.match(drghiValidate(ref, 'r2v', '', { images: 1, videos: 0, audios: 0 })!, /1 video referensi/)
  assert.match(drghiValidate(h3, 'first_last', '', { images: 1, videos: 0, audios: 0 })!, /tepat 2 foto/)
  assert.match(drghiValidate(h3, 'multi_ref', '', { images: 0, videos: 0, audios: 0 })!, /prompt atau media/)
  assert.equal(drghiValidate(h3, 'multi_ref', '', { images: 0, videos: 1, audios: 0 }), null)
  assert.match(drghiValidate(h3, 'multi_ref', '', { images: 10, videos: 0, audios: 0 })!, /maks 9 foto/)
  assert.match(drghiValidate(h3, 'multi_ref', '', { images: 0, videos: 4, audios: 0 })!, /maks 3 video/)
  assert.match(drghiValidate(wan, 'i2v', '', { images: 1, videos: 0, audios: 1 })!, /tidak memakai audio/)
  assert.match(drghiValidate(wan, 'i2v', 'x'.repeat(10001), { images: 1, videos: 0, audios: 0 })!, /maks 10\.000/)
  assert.match(drghiValidate(grok, 'i2v', 'x'.repeat(2501), { images: 0, videos: 0, audios: 0 })!, /maks 2\.500/)
})

test('badge + cara pakai jujur (tanpa klaim audio)', () => {
  const grok = drghiMetaOfValue('dg:grok_imagine')!
  assert.ok(drghiInputBadges(grok).some((b) => b.includes('bisa tanpa foto')))
  const h3 = drghiMetaOfValue('dg:minimax_h3_1080p')!
  assert.ok(drghiInputBadges(h3).some((b) => b.includes('video referensi')))
  const wan = drghiMetaOfValue('dg:wan_3.0_480p_30s')!
  assert.ok(drghiInputBadges(wan).some((b) => b.includes('1 foto wajib')))
  for (const entry of DRGHI_CATALOG) {
    const meta = drghiMetaOfValue(entry.value)!
    const teks = [...drghiInputBadges(meta), ...drghiCaraPakai(meta, drghiDefaultMode(meta))].join(' ')
    assert.doesNotMatch(teks, /audio/i, entry.value)
  }
  assert.match(drghiCaraPakai(h3, 'free_creation').join(' '), /5 cara pakai/)
  assert.match(drghiCaraPakai(wan, 'i2v').join(' '), /terkunci/)
})

test('segel sumber: ritme Drghi berurutan, grid lama + provider lain + Premium utuh', () => {
  const strip = PAGE.indexOf('aria-label="Cara pakai ARKX Drghi"')
  const jalur = PAGE.indexOf('title="1 · Mau pakai jalur yang mana?"')
  const layanan = PAGE.indexOf('title="2 · Pilih Layanan Video"')
  const panel = PAGE.indexOf('id="drghi-ux"')
  const langkah = [
    'title="3 · Pilih Model AI"',
    'title="4 · Kebutuhan model ini"',
    'title="5 · Atur ukuran & durasi"',
    'title="6 · Lampirkan"',
    'title="7 · Tulis perintah (prompt)"',
    'title="8 · Periksa & buat video"',
  ].map((t) => PAGE.indexOf(t, panel))
  assert.ok(strip > 0 && jalur > strip && layanan > jalur && panel > layanan)
  for (let i = 0; i < langkah.length; i++) {
    assert.ok(langkah[i] > panel, `langkah ${i + 3} ada di panel Drghi`)
    if (i > 0) assert.ok(langkah[i] > langkah[i - 1], `langkah ${i + 3} setelah langkah ${i + 2}`)
  }
  // Gerbang provider: panel hanya jalur Biasa + dirghi; grid lama tidak
  // dirender untuk Nxbot/SV labs/PSbot/Drghi.
  assert.match(PAGE, /const dgMeta = !isPremiumJalur && isDirghi \? drghiMetaOfValue\(model, dirghiSpec\) : null/)
  assert.match(PAGE, /\{isDrghiUx && dgMeta && dgLimits && \(/)
  assert.match(PAGE, /\{!isOmniNxbot && !isSvLabs && !isPsbot && !isDrghiUx && !isStudioUx && !isMullerUx && !isSd25Premium && \(/)
  // Kartu layanan + panel saldo jujur, top up rute yang ada.
  assert.ok(PAGE.includes('10 model AI · <b className="text-foreground">Rp1.000–3.500</b>/video'))
  assert.ok(PAGE.includes('href="/topup/dirghi"'))
  assert.ok(PAGE.includes('Top Up Saldo ARKX Drghi →'))
  // Validasi panel dipakai validateGenerate sebelum charge; builder tetap gerbang.
  assert.match(PAGE, /if \(isDrghiUx && dgValidationError\) return dgValidationError/)
  // Provider lain + Premium tetap ada.
  assert.ok(PAGE.includes('id="omni-nxbot"'))
  assert.ok(PAGE.includes('id="psbot-ux"') || PAGE.includes('ARKX PSbot'))
  assert.ok(PAGE.includes('ARKXVids 2.0 Premium'))
  // Hide-list Nxbot tidak dihidupkan.
  assert.equal(MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.size, 12)
})
