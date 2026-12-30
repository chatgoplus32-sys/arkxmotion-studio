// ─── ARKX Studio (provider universeai, jalur Biasa) ──────────────────────
// Ritme Citra: pilih model AI → cara pakai/mode → ukuran/durasi/resolusi
// → lampirkan → prompt → periksa & buat. Provider lain (Nxbot, SV labs,
// PSbot, Drghi, Muller), jalur ARKXVids Premium, backend/billing/tarif
// tidak diganggu. Yang dikunci: 37 model (96 entri model×mode katalog
// halaman) berkelompok keluarga + filter kemampuan, harga kartu/combo =
// tarif spec yang ditagih wallet (termasuk per-detik HappyWAN dan edit
// 2× durasi sumber), aturan lampiran/mode cermin buildUniverseAiPayload,
// validasi sebelum saldo dipotong, dan segel sumber urutan langkah +
// pemisahan provider di ImageToVideo.tsx.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  STUDIO_FILTERS,
  STUDIO_GROUPS,
  studioAspects,
  studioCaraPakai,
  studioCatalog,
  studioComboPilihan,
  studioCombos,
  studioDefaultMode,
  studioHargaPasti,
  studioInputBadges,
  studioLolosFilter,
  studioMetaOfValue,
  studioModeButuh,
  studioModeLimits,
  studioModeMetaOf,
  studioModelsInGroup,
  studioPerSecondRate,
  studioValidate,
  studioValueFor,
} from '../src/lib/studioUx.ts'
import { buildUniverseAiPayload, getUniverseAiParsed } from '../src/lib/universeai.ts'
import {
  MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA,
  PROVIDER_MODELS,
  QUALITY_OPTIONS,
} from '../src/pages/image-to-video/constants.ts'

const PAGE = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')
const metaOf = (apiModel: string, mode: string) => studioMetaOfValue(studioValueFor(apiModel, mode))!

test('katalog Studio: 37 model, 96 entri model×mode sama persis katalog halaman', () => {
  const catalog = studioCatalog()
  assert.equal(catalog.length, 37)
  assert.equal(PROVIDER_MODELS.universeai.length, 96)
  // Setiap entri katalog halaman terwakili tepat satu model+mode di panel,
  // dan sebaliknya — tidak ada model hilang/bertambah diam-diam.
  const dariPanel = catalog.flatMap((m) => m.modes.map((md) => studioValueFor(m.apiModel, md.value))).sort()
  assert.deepEqual(dariPanel, PROVIDER_MODELS.universeai.map((m) => m.value).sort())
  // Kelompok keluarga: Seedance 9, HappyWAN 7, Wan 7, Kling&MiniMax 4
  // (Kling 4.5 masuk sini), Lainnya 6 (PixVerse V7 keluarga baru).
  assert.deepEqual(
    STUDIO_GROUPS.map((g) => studioModelsInGroup(g.id).length),
    [11, 7, 8, 4, 7],
  )
  // Nama tampil tidak ada yang sama persis.
  const labels = catalog.map((m) => m.label)
  assert.equal(new Set(labels).size, labels.length)
  // Model gambar/musik/motion/upscale tidak masuk halaman ini.
  for (const m of catalog) {
    assert.equal(m.spec.kind ?? 'video', 'video', m.apiModel)
    for (const md of m.modes) {
      assert.notEqual(md.label, 'Motion Control', m.apiModel)
      assert.notEqual(md.value, 'upscale', m.apiModel)
    }
  }
  // Filter kemampuan jujur terhadap mode nyata.
  assert.ok(STUDIO_FILTERS.length >= 5)
  for (const m of catalog) {
    if (studioLolosFilter(m, 'tanpa-foto')) {
      assert.ok(m.modes.some((md) => md.minImages === 0 && md.video !== 'required'), m.apiModel)
    }
    if (studioLolosFilter(m, 'video')) assert.ok(m.modes.some((md) => !!md.video), m.apiModel)
    if (studioLolosFilter(m, 'audio')) assert.ok(m.modes.some((md) => !!md.audio), m.apiModel)
  }
  assert.ok(studioLolosFilter(metaOf('muse_ai', 'image-to-video').meta, 'foto'))
  assert.ok(!studioLolosFilter(metaOf('muse_ai', 'image-to-video').meta, 'tanpa-foto'))
  assert.ok(studioLolosFilter(metaOf('happywan', 'text-to-video').meta, 'audio'))
})

test('harga kartu/combo = tarif spec yang ditagih (sampel tiap kelompok)', () => {
  for (const m of studioCatalog()) {
    // Harga mulai kartu = cr katalog halaman termurah model itu.
    const crKatalog = PROVIDER_MODELS.universeai
      .filter((e) => e.apiModel === m.apiModel)
      .map((e) => e.cr)
    assert.equal(m.minPrice, Math.min(...crKatalog), m.apiModel)
    for (const md of m.modes) {
      // Setiap combo panel ada di opsi kualitas halaman dengan cr sama,
      // kecuali mode edit (opsi per resolusi, harga dari detik tertagih).
      const opts = QUALITY_OPTIONS.universeai[studioValueFor(m.apiModel, md.value)] || []
      assert.ok(opts.length >= 1, `${m.apiModel}:${md.value}`)
      if (m.spec.editMode === md.value) {
        for (const o of opts) {
          assert.ok(o.value.startsWith('edit|'), o.value)
          const minRes = Math.min(...studioCombos(m, md.value)
            .filter((c) => c.resolution === o.resolution).map((c) => c.price))
          assert.equal(o.cr, minRes, o.value)
        }
      } else {
        assert.deepEqual(
          opts.map((o) => o.value).sort(),
          studioCombos(m, md.value).map((c) => `${c.duration}|${c.resolution}`).sort(),
          `${m.apiModel}:${md.value}`,
        )
        for (const o of opts) {
          const combo = studioCombos(m, md.value)
            .find((c) => `${c.duration}|${c.resolution}` === o.value)!
          assert.equal(o.cr, combo.price, o.value)
        }
      }
    }
  }
  // Sampel persis per kelompok.
  assert.equal(metaOf('seedance_2_15s', 'image-to-video').meta.minPrice, 3600)
  assert.equal(metaOf('seedance26_video', 'image-to-video').meta.minPrice, 33750)
  assert.equal(metaOf('hwlite', 'text-to-video').meta.minPrice, 3150)
  assert.equal(metaOf('wan_30_lite', 'image-to-video').meta.minPrice, 4500)
  assert.equal(metaOf('kling4_720p', 'text-to-video').meta.minPrice, 6300)
  assert.equal(metaOf('minimaxh3_spicy', 'image-to-video').meta.minPrice, 2700)
  assert.equal(metaOf('muse_ai', 'image-to-video').meta.minPrice, 180)
  assert.equal(metaOf('omni_flash_i2v', 't2v').meta.minPrice, 540)
  assert.equal(Math.min(...studioCatalog().map((m) => m.minPrice)), 180)
})

test('model baru 21 Des 2026: Kling 4.5 + PixVerse V7 (kelompok/mode/harga/lampiran)', () => {
  // Kling 4.5 masuk Kling & MiniMax; PixVerse V7 keluarga baru di Lainnya.
  const kling45 = metaOf('k45_video', 'text-to-video').meta
  assert.equal(kling45.group, 'kling-minimax')
  assert.equal(kling45.label, 'Kling 4.5')
  assert.equal(kling45.minPrice, 13140)
  assert.equal(kling45.promptMax, 50000)
  assert.deepEqual(kling45.aspects, ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'])
  assert.deepEqual(kling45.modes.map((m) => studioModeMetaOf(kling45, m.value).labelId),
    ['Video dari Teks', 'Foto Awal + Akhir'])
  assert.deepEqual(studioModeLimits(kling45, 'first-end-frame'),
    { minImages: 1, maxImages: 2, video: 'none', maxVideos: 0, audio: 'none', maxAudios: 0, promptRequired: true })
  // Harga combo upstream apa adanya (tanpa markup), resolusi otomatis 480p.
  for (const mode of ['text-to-video', 'first-end-frame']) {
    assert.deepEqual(studioCombos(kling45, mode).map((c) => [c.duration, c.resolution, c.price]),
      [['15', '480p', 13140], ['30', '480p', 20880], ['45', '480p', 28530]])
  }
  assert.equal(kling45.perDetik, false)

  const pix = metaOf('pixverse_v7', 'text-to-video').meta
  assert.equal(pix.group, 'lainnya')
  assert.equal(pix.label, 'PixVerse V7')
  assert.equal(pix.minPrice, 4950)
  assert.equal(pix.promptMax, 20000)
  assert.deepEqual(pix.aspects, ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'])
  assert.deepEqual(pix.modes.map((m) => studioModeMetaOf(pix, m.value).labelId),
    ['Video dari Teks', 'Subjek (1 foto)', 'Foto Referensi Jadi Video', 'Edit Video (video acuan)'])
  assert.deepEqual(studioModeLimits(pix, 'subject'),
    { minImages: 1, maxImages: 1, video: 'none', maxVideos: 0, audio: 'none', maxAudios: 0, promptRequired: true })
  assert.deepEqual(studioModeLimits(pix, 'image-to-video'),
    { minImages: 1, maxImages: 10, video: 'none', maxVideos: 0, audio: 'none', maxAudios: 0, promptRequired: true })
  assert.deepEqual(studioModeLimits(pix, 'video-to-video'),
    { minImages: 0, maxImages: 10, video: 'required', maxVideos: 1, audio: 'none', maxAudios: 0, promptRequired: true })
  for (const mode of ['text-to-video', 'subject', 'image-to-video']) {
    assert.deepEqual(studioCombos(pix, mode).map((c) => [c.duration, c.resolution, c.price]),
      [['15', '720p', 4950], ['30', '720p', 6750], ['60', '720p', 9450]])
  }
  assert.deepEqual(studioCombos(pix, 'video-to-video').map((c) => [c.duration, c.resolution, c.price]),
    [['15', '720p', 6750], ['30', '720p', 9450]])
  assert.equal(pix.perDetik, false)

  // Payload submit: model/mode/duration/aspect/resolution/media benar,
  // harga builder = combo yang ditampilkan.
  const img = (n: number) => Array.from({ length: n }, (_, i) => `https://x/${i}.jpg`)
  const k45 = buildUniverseAiPayload(getUniverseAiParsed('ua:k45_video:first-end-frame')!, {
    prompt: 'kamera mendekat', imageUrls: img(2), aspectRatio: '21:9', duration: 45, resolution: '480p',
  })
  assert.deepEqual(k45.payload, {
    model: 'k45_video', mode: 'first-end-frame', resolution: '480p',
    prompt: 'kamera mendekat', aspect: '21:9', images: img(2), duration: '45',
  })
  assert.equal(k45.price, 28530)
  assert.equal(k45.comboKey, 'k45_video|first-end-frame|45|480p')
  const pixV2v = buildUniverseAiPayload(getUniverseAiParsed('ua:pixverse_v7:video-to-video')!, {
    prompt: 'ubah jadi anime', videoUrl: 'https://x/v.mp4', aspectRatio: '9:16', duration: 30, resolution: '720p',
  })
  assert.deepEqual(pixV2v.payload, {
    model: 'pixverse_v7', mode: 'video-to-video', resolution: '720p',
    prompt: 'ubah jadi anime', aspect: '9:16', video: 'https://x/v.mp4', duration: '30',
  })
  assert.equal(pixV2v.price, 9450)
  // Batas lampiran builder = batas UI.
  assert.throws(() => buildUniverseAiPayload(getUniverseAiParsed('ua:pixverse_v7:subject')!, {
    prompt: 'x', imageUrls: img(2), aspectRatio: '9:16', duration: 15, resolution: '720p',
  }), /membutuhkan 1-1 foto/)
  assert.throws(() => buildUniverseAiPayload(getUniverseAiParsed('ua:pixverse_v7:video-to-video')!, {
    prompt: 'x', aspectRatio: '9:16', duration: 15, resolution: '720p',
  }), /membutuhkan 1 video referensi/)
  assert.throws(() => buildUniverseAiPayload(getUniverseAiParsed('ua:k45_video:text-to-video')!, {
    prompt: 'x', imageUrls: img(1), aspectRatio: '9:16', duration: 15, resolution: '480p',
  }), /membutuhkan 0-0 foto/)
  // Validasi sebelum charge + promptMax per model.
  assert.equal(studioValidate(pix, 'subject', 'orang tersenyum', { images: 1, videos: 0, audios: 0 }, { ratio: '3:4' }), null)
  assert.match(studioValidate(pix, 'video-to-video', 'edit', { images: 0, videos: 0, audios: 0 })!, /1 video referensi/)
  assert.match(studioValidate(kling45, 'text-to-video', 'x'.repeat(50001), { images: 0, videos: 0, audios: 0 })!, /maks 50\.000/)
})

test('per-detik HappyWAN + edit 2× sumber: rincian dan total dari combo harga', () => {
  const happy = metaOf('happywan', 'text-to-video').meta
  assert.equal(happy.perDetik, true)
  assert.deepEqual(studioPerSecondRate(happy.spec, 'text-to-video', '720p'),
    { firstSeconds: 2, firstPrice: 8550, perSecond: 1440 })
  assert.deepEqual(studioPerSecondRate(happy.spec, 'text-to-video', '480p'),
    { firstSeconds: 2, firstPrice: 6930, perSecond: 720 })
  const wan4v = metaOf('wan4v_std', 'text-to-video').meta
  assert.deepEqual(studioPerSecondRate(wan4v.spec, 'text-to-video', '480p'),
    { firstSeconds: 4, firstPrice: 8370, perSecond: 720 })
  // Model flat tidak diklaim per detik.
  const seedance = metaOf('seedance_official', 'text-to-video').meta
  assert.equal(seedance.perDetik, false)
  assert.equal(studioPerSecondRate(seedance.spec, 'text-to-video', '720p'), null)
  // Total slider = combo persis (15 dtk 720p HappyWAN).
  const combo15 = studioComboPilihan(happy, 'text-to-video', '15|720p', null)!
  assert.equal(combo15.price, 8550 + 1440 * 13)
  assert.equal(combo15.qualityValue, '15|720p')
  // Kualitas basi jatuh ke combo wajar 15 detik resolusi default.
  const wajar = studioComboPilihan(happy, 'text-to-video', 'std', null)!
  assert.equal(wajar.qualityValue, '15|720p')
  // Edit: sebelum video terbaca harga = minimum resolusi, belum pasti;
  // sesudah terbaca total = combo detik tertagih.
  const belum = studioComboPilihan(happy, 'video-to-video', 'edit|720p', null)!
  assert.equal(belum.price, 8550)
  assert.equal(studioHargaPasti(happy, 'video-to-video', null), false)
  const sudah = studioComboPilihan(happy, 'video-to-video', 'edit|720p', 30)!
  assert.equal(sudah.price, 8550 + 1440 * 28)
  assert.equal(studioHargaPasti(happy, 'video-to-video', 30), true)
  // Builder menagih harga yang sama untuk combo yang ditampilkan.
  const parsed = getUniverseAiParsed('ua:happywan:video-to-video')!
  const built = buildUniverseAiPayload(parsed, {
    prompt: 'ubah jadi malam', videoUrl: 'https://x/v.mp4', duration: 30, resolution: '720p',
  })
  assert.equal(built.price, sudah.price)
})

test('mode + aturan lampiran cermin buildUniverseAiPayload', () => {
  const omni = metaOf('omni_flash_i2v', 't2v').meta
  assert.deepEqual(omni.modes.map((m) => studioModeMetaOf(omni, m.value).labelId),
    ['Foto Jadi Video', 'Foto Awal Jadi Video', 'Video dari Teks', 'Lanjutkan Video'])
  assert.equal(studioDefaultMode(omni), 't2v')
  assert.deepEqual(studioModeLimits(omni, 'extend'),
    { minImages: 0, maxImages: 0, video: 'required', maxVideos: 1, audio: 'none', maxAudios: 0, promptRequired: false })
  const happy = metaOf('happywan', 'image-to-video').meta
  assert.deepEqual(studioModeLimits(happy, 'image-to-video'),
    { minImages: 1, maxImages: 50, video: 'none', maxVideos: 0, audio: 'optional', maxAudios: 1, promptRequired: true })
  assert.match(studioModeButuh(happy, 'image-to-video'), /1–50 foto \+ audio opsional maks 1 \+ prompt wajib/)
  const sdFef = metaOf('seedance26_video', 'first-end-frame').meta
  assert.equal(studioModeMetaOf(sdFef, 'first-end-frame').labelId, 'Foto Awal + Akhir')
  const kling = metaOf('kling4_720p', 'subject').meta
  assert.equal(studioModeMetaOf(kling, 'subject').labelId, 'Subjek Konsisten')
  assert.deepEqual(studioModeLimits(kling, 'first-end-frame').minImages, 2)
  const cadangan = metaOf('seedance_cadangan_30s', 'text-to-video').meta
  assert.equal(studioModeLimits(cadangan, 'text-to-video').audio, 'optional')

  // Payload builder menerima tepat batas yang ditampilkan UI.
  const img = (n: number) => Array.from({ length: n }, (_, i) => `https://x/${i}.jpg`)
  const sd = getUniverseAiParsed('ua:seedance_official:video-to-video')!
  assert.doesNotThrow(() => buildUniverseAiPayload(sd, {
    prompt: 'tiru gerakan', imageUrls: img(15), videoUrl: 'https://x/v.mp4',
    aspectRatio: '9:16', duration: 15, resolution: '720p',
  }))
  assert.throws(() => buildUniverseAiPayload(sd, {
    prompt: 'tiru gerakan', imageUrls: img(16), videoUrl: 'https://x/v.mp4',
    aspectRatio: '9:16', duration: 15, resolution: '720p',
  }), /membutuhkan 0-15 foto/)
  assert.throws(() => buildUniverseAiPayload(sd, {
    prompt: 'tiru gerakan', aspectRatio: '9:16', duration: 15, resolution: '720p',
  }), /membutuhkan 1 video referensi/)
  const ext = getUniverseAiParsed('ua:omni_flash_i2v:extend')!
  assert.doesNotThrow(() => buildUniverseAiPayload(ext, {
    videoUrl: 'https://x/v.mp4', aspectRatio: '16:9', duration: 15, resolution: '720p',
  }))
  assert.throws(() => buildUniverseAiPayload(ext, {
    prompt: 'lanjutkan', aspectRatio: '16:9', duration: 15, resolution: '720p',
  }), /membutuhkan 1 video referensi/)
})

test('validasi sebelum charge: media, prompt, rasio, detik tertagih edit', () => {
  const muse = metaOf('muse_ai', 'image-to-video').meta
  assert.equal(studioValidate(muse, 'image-to-video', 'kucing berlari', { images: 1, videos: 0, audios: 0 }, { ratio: 'auto' }), null)
  assert.match(studioValidate(muse, 'image-to-video', 'kucing', { images: 0, videos: 0, audios: 0 })!, /minimal 1 foto/)
  assert.match(studioValidate(muse, 'image-to-video', 'kucing', { images: 5, videos: 0, audios: 0 })!, /maks 4 foto/)
  assert.match(studioValidate(muse, 'image-to-video', '', { images: 1, videos: 0, audios: 0 })!, /butuh prompt/)
  assert.match(studioValidate(muse, 'image-to-video', 'x'.repeat(7001), { images: 1, videos: 0, audios: 0 })!, /maks 7\.000/)
  assert.match(studioValidate(muse, 'image-to-video', 'kucing', { images: 1, videos: 1, audios: 0 })!, /tidak memakai video/)
  assert.match(studioValidate(muse, 'image-to-video', 'kucing', { images: 1, videos: 0, audios: 1 })!, /tidak memakai audio/)
  const omni = metaOf('omni_flash_i2v', 'extend').meta
  // Prompt extend boleh kosong; video wajib.
  assert.equal(studioValidate(omni, 'extend', '', { images: 0, videos: 1, audios: 0 }, { ratio: '9:16' }), null)
  assert.match(studioValidate(omni, 'extend', '', { images: 0, videos: 0, audios: 0 })!, /video yang mau dilanjutkan/)
  assert.match(studioValidate(omni, 'extend', '', { images: 0, videos: 1, audios: 0 }, { ratio: '1:1' })!, /tidak didukung/)
  const happy = metaOf('happywan', 'video-to-video').meta
  assert.match(studioValidate(happy, 'video-to-video', 'edit', { images: 0, videos: 1, audios: 0 }, { billedSeconds: null })!, /belum terbaca/)
  assert.equal(studioValidate(happy, 'video-to-video', 'edit', { images: 0, videos: 1, audios: 1 }, { billedSeconds: 30 }), null)
  // Rasio spec termasuk 3:4/21:9 ditawarkan apa adanya.
  const sd26 = metaOf('seedance26_video', 'text-to-video').meta
  assert.deepEqual(studioAspects(sd26, 'text-to-video'), ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'])
  assert.equal(studioValidate(sd26, 'text-to-video', 'kota', { images: 0, videos: 0, audios: 0 }, { ratio: '21:9' }), null)
})

test('badge + cara pakai jujur (audio hanya bila spec menerima)', () => {
  const happy = metaOf('happywan', 'text-to-video').meta
  assert.ok(studioInputBadges(happy).some((b) => b.includes('bisa tanpa foto')))
  assert.ok(studioInputBadges(happy).some((b) => b.includes('audio referensi opsional')))
  const muse = metaOf('muse_ai', 'image-to-video').meta
  assert.ok(studioInputBadges(muse).some((b) => b.includes('1–4 foto')))
  assert.ok(!studioInputBadges(muse).join(' ').includes('audio'))
  for (const m of studioCatalog()) {
    const teks = studioCaraPakai(m, studioDefaultMode(m)).join(' ')
    if (!m.modes.some((md) => md.audio)) {
      assert.doesNotMatch(teks, /audio referensi/i, m.apiModel)
    }
  }
  assert.match(studioCaraPakai(happy, 'video-to-video').join(' '), /2× durasi sumber/)
  assert.match(studioCaraPakai(happy, 'text-to-video').join(' '), /bertarif per detik/)
})

test('segel sumber: ritme Studio berurutan, grid lama + provider lain + Premium utuh', () => {
  const strip = PAGE.indexOf('aria-label="Cara pakai ARKX Studio"')
  const jalur = PAGE.indexOf('title="1 · Mau pakai jalur yang mana?"')
  const layanan = PAGE.indexOf('title="2 · Pilih Layanan Video"')
  const panel = PAGE.indexOf('id="studio-ux"')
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
    assert.ok(langkah[i] > panel, `langkah ${i + 3} ada di panel Studio`)
    if (i > 0) assert.ok(langkah[i] > langkah[i - 1], `langkah ${i + 3} setelah langkah ${i + 2}`)
  }
  // Gerbang provider: panel hanya jalur Biasa + universeai; grid lama
  // tidak dirender untuk Nxbot/SV labs/PSbot/Drghi/Studio/Muller.
  assert.match(PAGE, /const stParsed = !isPremiumJalur && isUniverseAi \? studioMetaOfValue\(model\) : null/)
  assert.match(PAGE, /\{isStudioUx && stMeta && stLimits && stCombo && \(/)
  assert.match(PAGE, /\{!isOmniNxbot && !isSvLabs && !isPsbot && !isDrghiUx && !isStudioUx && !isMullerUx && !isSd25Premium && \(/)
  // Kartu layanan + panel saldo jujur, top up rute yang ada.
  assert.ok(PAGE.includes('37 model AI · <b className="text-foreground">mulai Rp180</b>/video'))
  assert.ok(PAGE.includes('href="/topup/universeai"'))
  assert.ok(PAGE.includes('Top Up Saldo ARKX Studio →'))
  // Validasi panel dipakai validateGenerate sebelum charge; builder tetap gerbang.
  assert.match(PAGE, /if \(isStudioUx && stValidationError\) return stValidationError/)
  // Rasio spec Studio tidak ditimpa pembatas lama.
  assert.match(PAGE, /if \(isStudioUx\) return/)
  // Provider lain + Premium tetap ada.
  assert.ok(PAGE.includes('id="omni-nxbot"'))
  assert.ok(PAGE.includes('id="drghi-ux"'))
  assert.ok(PAGE.includes('ARKXVids 2.0 Premium'))
  // Hide-list Nxbot tidak dihidupkan.
  assert.equal(MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.size, 12)
})
