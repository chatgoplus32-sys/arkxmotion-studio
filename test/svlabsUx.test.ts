// ─── ARKX SV labs (provider seavi, jalur Biasa) ───────────────────────────
// Ritme Citra: pilih model AI → kebutuhan model → ukuran/durasi →
// lampirkan → prompt → periksa & buat. Provider lain (termasuk ritme
// Nxbot), jalur ARKXVids Premium, backend/billing/tarif tidak diganggu.
// Yang dikunci: 16 model + pengelompokan + aturan lampiran/token dari
// spec katalog, validasi sebelum token dipotong, video opsional
// Mini Omni/HappyWan, prompt opsional HappyWan, dan segel sumber
// urutan langkah + pemisahan provider di ImageToVideo.tsx.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  SVLABS_CATALOG,
  SVLABS_GROUPS,
  svlabsCaraPakai,
  svlabsInputBadges,
  svlabsMetaOfValue,
  svlabsModelsInGroup,
  svlabsValidate,
} from '../src/lib/svlabsUx.ts'
import { buildSeaviPayload, getSeaviSpec, seaviDurationOptions } from '../src/lib/seavi.ts'
import {
  MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA,
  PROVIDER_MODELS,
} from '../src/pages/image-to-video/constants.ts'

const PAGE = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')

test('katalog SV labs: 16 model, value sama persis dengan katalog halaman', () => {
  assert.equal(SVLABS_CATALOG.length, 16)
  assert.deepEqual(
    SVLABS_CATALOG.map((m) => m.value).sort(),
    PROVIDER_MODELS.seavi.map((m) => m.value).sort(),
  )
  // Kelompok: sederhana 6, banyak foto 2, referensi 5, panjang 3.
  assert.deepEqual(
    SVLABS_GROUPS.map((g) => svlabsModelsInGroup(g.id).length),
    [6, 2, 5, 3],
  )
  // Dua "Wan 3.0" dibedakan jelas, bukan nama sama persis.
  const wanLabels = SVLABS_CATALOG.filter((m) => m.label.startsWith('Wan 3.0 (')).map((m) => m.label)
  assert.deepEqual(wanLabels.sort(), ['Wan 3.0 (1 foto saja)', 'Wan 3.0 (bisa audio)'])
})

test('aturan lampiran + token tiap model mengikuti spec katalog (bukan karangan)', () => {
  const cek = (value: string, exp: Partial<{ min: number; max: number; vid: number; audio: boolean; tokens: number; promptOptional: boolean }>) => {
    const meta = svlabsMetaOfValue(value)
    assert.ok(meta, value)
    if (exp.min != null) assert.equal(meta.minImages, exp.min, value)
    if (exp.max != null) assert.equal(meta.maxImages, exp.max, value)
    if (exp.vid != null) assert.equal(meta.maxVideos, exp.vid, value)
    if (exp.audio != null) assert.equal(meta.audio, exp.audio, value)
    if (exp.tokens != null) assert.equal(meta.tokens, exp.tokens, value)
    if (exp.promptOptional != null) assert.equal(meta.promptOptional, exp.promptOptional, value)
    // Token meta = token spec = cr katalog halaman.
    assert.equal(meta.tokens, getSeaviSpec(meta.apiModel)?.tokens, value)
    assert.equal(meta.tokens, PROVIDER_MODELS.seavi.find((m) => m.value === value)?.cr, value)
  }
  cek('sv:kling3_server10', { min: 1, max: 1, vid: 0, audio: false, tokens: 1 })
  cek('sv:grok_imagine_s15', { min: 1, max: 7, vid: 0, audio: false, tokens: 1 })
  cek('sv:seedance2_multi_s15', { min: 1, max: 2, vid: 0, tokens: 1 })
  cek('sv:seedance2_mini_omni_server23', { min: 1, max: 8, vid: 1, audio: false, tokens: 1 })
  cek('sv:wan30_omni_server23', { min: 1, max: 10, vid: 2, audio: false, tokens: 1 })
  cek('sv:seedance2_omni_server10', { min: 1, max: 9, vid: 1, audio: true, tokens: 2 })
  cek('sv:gemini_omni_server19', { min: 1, max: 9, vid: 3, audio: true, tokens: 2 })
  cek('sv:gemini_omni_12_server10', { min: 1, max: 9, vid: 1, audio: true, tokens: 2 })
  cek('sv:wan30_server19', { min: 1, max: 1, vid: 0, audio: true, tokens: 2 })
  cek('sv:wan3_server23', { min: 1, max: 1, vid: 0, audio: false, tokens: 2 })
  cek('sv:seedance25_server10', { min: 1, max: 20, vid: 1, audio: true, tokens: 2 })
  cek('sv:wan30_prime_server19', { min: 1, max: 10, vid: 1, audio: true, tokens: 2 })
  cek('sv:happywan_server19', { min: 1, max: 50, vid: 1, audio: true, tokens: 2, promptOptional: true })
  // 8 model 1 token, 8 model 2 token — bukan "semua 1 token".
  const tokens = SVLABS_CATALOG.map((m) => svlabsMetaOfValue(m.value)!.tokens)
  assert.equal(tokens.filter((t) => t === 1).length, 8)
  assert.equal(tokens.filter((t) => t === 2).length, 8)
  // Chip durasi halaman diturunkan dari spec model provider: sama persis,
  // tidak ada durasi karangan dan tidak ada model yang kehilangan pilihannya.
  for (const m of SVLABS_CATALOG) {
    const meta = svlabsMetaOfValue(m.value)!
    const opts = seaviDurationOptions(meta.spec)
    assert.deepEqual(opts.map((q) => q.duration), meta.durations, `${m.value} chip durasi = spec`)
    for (const q of opts) assert.equal(q.cr, meta.tokens, `${m.value} cr opsi durasi`)
  }
})

test('badge + cara pakai jujur: foto wajib, video/audio opsional, tanpa klaim audio hasil', () => {
  const mini = svlabsMetaOfValue('sv:seedance2_mini_omni_server23')!
  assert.ok(svlabsInputBadges(mini).includes('📷 1–8 foto wajib'))
  assert.ok(svlabsInputBadges(mini).includes('🎬 1 video opsional'))
  assert.ok(!svlabsInputBadges(mini).some((b) => b.includes('audio')), 'Mini Omni tanpa audio')
  const happy = svlabsMetaOfValue('sv:happywan_server19')!
  assert.ok(svlabsInputBadges(happy).includes('✍️ prompt boleh kosong'))
  assert.ok(svlabsCaraPakai(happy).some((l) => l.includes('bukan janji suara hasil')))
  const sora = svlabsMetaOfValue('sv:sora2_server10')!
  assert.deepEqual(sora.aspects, [])
  assert.ok(svlabsCaraPakai(sora).some((l) => l.includes('mengikuti foto')))
})

test('validasi sebelum token dipotong: media, prompt wajib/opsional, batas prompt', () => {
  const kling = svlabsMetaOfValue('sv:kling3_server10')!
  assert.match(svlabsValidate(kling, 'x', { images: 0, videos: 0, audios: 0 })!, /tepat 1 foto/)
  assert.match(svlabsValidate(kling, 'x', { images: 2, videos: 0, audios: 0 })!, /maks 1 foto/)
  assert.match(svlabsValidate(kling, 'x', { images: 1, videos: 1, audios: 0 })!, /tidak memakai video/)
  assert.match(svlabsValidate(kling, '  ', { images: 1, videos: 0, audios: 0 })!, /Prompt wajib/)
  assert.equal(svlabsValidate(kling, 'x', { images: 1, videos: 0, audios: 0 }), null)
  const happy = svlabsMetaOfValue('sv:happywan_server19')!
  // HappyWan: prompt kosong + tanpa video/audio tetap sah (docs: opsional).
  assert.equal(svlabsValidate(happy, '', { images: 1, videos: 0, audios: 0 }), null)
  assert.match(svlabsValidate(happy, '', { images: 1, videos: 2, audios: 0 })!, /maks 1 video/)
  const mini = svlabsMetaOfValue('sv:seedance2_mini_omni_server23')!
  assert.equal(svlabsValidate(mini, 'x', { images: 3, videos: 0, audios: 0 }), null, 'video Mini Omni opsional')
  assert.match(svlabsValidate(mini, 'x', { images: 3, videos: 0, audios: 1 })!, /tidak memakai audio/)
})

test('payload: video tunggal opsional Mini Omni/HappyWan, Motion Control tetap wajib', () => {
  const mini = getSeaviSpec('seedance2_mini_omni_server23')!
  const tanpaVideo = buildSeaviPayload(mini, { imageUrls: ['a'], prompt: 'x', duration: 10 })
  assert.deepEqual(tanpaVideo.input, { image_urls: ['a'] })
  const happy = getSeaviSpec('happywan_server19')!
  const happyTanpa = buildSeaviPayload(happy, { imageUrls: ['a'], duration: 45 })
  assert.deepEqual(happyTanpa.input, { image_urls: ['a'] })
  assert.equal(happyTanpa.params.duration, 45)
  assert.throws(
    () => buildSeaviPayload(happy, { imageUrls: ['a'], videoUrls: ['v1', 'v2'] }),
    /maksimal 1 video/,
  )
  const mc = getSeaviSpec('motion_control_v3_server19_15dtk')!
  assert.throws(
    () => buildSeaviPayload(mc, { imageUrls: ['a'] }),
    /tepat 1 video/,
  )
})

test('segel sumber: ritme SV labs berurutan, grid lama + Nxbot + Premium utuh', () => {
  const judul = [
    '1 · Mau pakai jalur yang mana?',
    '2 · Pilih Layanan Video',
    '3 · Pilih Model AI',
    '4 · Kebutuhan model ini',
    '5 · Atur ukuran & durasi',
    '6 · Lampirkan',
    '7 · Tulis perintah (prompt)',
    '8 · Periksa & buat video',
  ]
  // Judul 3-8 SV labs muncul setelah langkah 2 dan berurutan di DOM.
  const svStart = PAGE.indexOf('id="svlabs-ux"')
  assert.ok(svStart > PAGE.indexOf(judul[1]), 'panel SV labs setelah langkah layanan')
  let prev = svStart
  for (const j of judul.slice(2)) {
    const idx = PAGE.indexOf(j, svStart)
    assert.ok(idx > prev, `judul "${j}" berurutan setelah sebelumnya`)
    prev = idx
  }
  // Gerbang provider: panel hanya jalur Biasa + seavi; grid lama tidak
  // dirender untuk SV labs maupun Nxbot.
  assert.match(PAGE, /const svMeta = !isPremiumJalur && isSeavi \? svlabsMetaOfValue\(model, seaviSpec\) : null/)
  assert.match(PAGE, /\{isSvLabs && svMeta && \(/)
  assert.match(PAGE, /\{!isOmniNxbot && !isSvLabs && !isPsbot && !isDrghiUx && !isStudioUx && !isMullerUx && \(/)
  // Ritme Nxbot + panel Premium tetap ada.
  assert.match(PAGE, /id="omni-nxbot"/)
  assert.match(PAGE, /ARKXVids 2\.0 Premium — 1 · Pilih mau buat apa/)
  // Kartu provider + panel harga jujur 1–2 token, klaim lama hilang.
  assert.match(PAGE, /16 model AI · <b className="text-foreground">1–2 token<\/b>\/video/)
  assert.doesNotMatch(PAGE, /Semua model ARKX SV labs: <b className="text-foreground">1 token per generate<\/b>/)
  // Ringkasan biaya token + saldo + sisa + top up.
  assert.match(PAGE, /Kamu memakai: <b className="text-foreground">ARKX SV labs · \{svMeta\.label\}<\/b>/)
  assert.match(PAGE, /sisa setelah generate/)
  assert.match(PAGE, /href="\/topup\/seavi"/)
  // Submit mengirim semua video sampai batas spec (bukan hanya pertama).
  assert.match(PAGE, /refFiles\.filter\(\(f\) => f\.type\.startsWith\('video\/'\)\)\.slice\(0, seaviSpec\.videoMax \?\? 1\)/)
  // Hide-list Nxbot + filter ARKXVids tidak berubah.
  assert.equal(MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.size, 12)
  assert.match(PAGE, /nexavids_/)
})
