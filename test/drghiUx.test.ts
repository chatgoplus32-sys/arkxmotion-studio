// ─── ARKX Drghi (provider dirghi, jalur Biasa) ───────────────────────────
// Ritme Citra: pilih model AI → kebutuhan/mode → ukuran/durasi →
// lampirkan → prompt → periksa & buat. Provider lain (Nxbot, SV labs,
// PSbot, Studio, Muller), jalur ARKXVids Premium, backend/billing/tarif
// tidak diganggu. Yang dikunci: model Ready yang tersisa (1 Jan 2027
// MiniMax H3 offline, LipSync v2 + Kling 4.0 R2V hilang dari portal
// Dirghi — disembunyikan; tinggal Wan 3.0 Ref) + pengelompokan kemampuan +
// aturan lampiran/mode/harga dari spec katalog, validasi cermin
// buildDirghiPayload sebelum
// saldo Rupiah dipotong, prompt boleh kosong, dan segel sumber urutan
// langkah + pemisahan provider di ImageToVideo.tsx.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DRGHI_CATALOG,
  DRGHI_GROUPS,
  drghiCaraPakai,
  drghiInputBadges,
  drghiMetaOfValue,
  drghiModeButuh,
  drghiModeLimits,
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

test('katalog Drghi: 1 model video Ready, value sama persis dengan katalog halaman', () => {
  assert.equal(DRGHI_CATALOG.length, 1)
  assert.deepEqual(DRGHI_CATALOG.map((m) => m.value), ['dg:wan_3.0_ref'])
  assert.deepEqual(
    DRGHI_CATALOG.map((m) => m.value).sort(),
    PROVIDER_MODELS.dirghi.map((m) => m.value).sort(),
  )
  // Kelompok kemampuan: teks-foto & foto kosong (modelnya disembunyikan
  // 1 Jan 2027, grup kosong tidak dirender), referensi 1 (Wan 3.0 Ref).
  assert.deepEqual(
    DRGHI_GROUPS.map((g) => drghiModelsInGroup(g.id).length),
    [0, 0, 1],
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
  assert.equal(Math.min(...prices), 2500)
  assert.equal(Math.max(...prices), 2500)
})

test('aturan lampiran Referensi cermin buildDirghiPayload; model tersembunyi absen', () => {
  // Disembunyikan 1 Jan 2027 — tidak boleh bisa dipilih lagi.
  for (const value of ['dg:lipsync_v2', 'dg:kling_4.0_r2v', 'dg:minimax_h3_480p', 'dg:minimax_h3_768p', 'dg:minimax_h3_1080p']) {
    assert.equal(drghiMetaOfValue(value), null, `${value} harus absen`)
  }
  const ref = drghiMetaOfValue('dg:wan_3.0_ref')!
  assert.deepEqual(drghiModeLimits(ref, 'r2v'), { minImages: 1, maxImages: 6, video: 'required', maxVideos: 1 })

  const img = (n: number) => Array.from({ length: n }, (_, i) => `https://x/${i}.jpg`)
  const vid = (n: number) => Array.from({ length: n }, (_, i) => `https://x/${i}.mp4`)
  assert.doesNotThrow(() => buildDirghiPayload(ref.spec, { mode: 'r2v', imageUrls: img(6), videoUrls: vid(1) }))
  assert.throws(() => buildDirghiPayload(ref.spec, { mode: 'r2v', imageUrls: img(1) }), /tepat 1 video/)
})

test('validasi sebelum charge: media, prompt boleh kosong, batas prompt', () => {
  const ref = drghiMetaOfValue('dg:wan_3.0_ref')!
  assert.match(drghiValidate(ref, 'r2v', '', { images: 1, videos: 0, audios: 0 })!, /1 video referensi/)
  assert.match(drghiValidate(ref, 'r2v', '', { images: 0, videos: 1, audios: 0 })!, /minimal 1 foto/)
  assert.match(drghiValidate(ref, 'r2v', '', { images: 7, videos: 1, audios: 0 })!, /maks 6 foto/)
  assert.equal(drghiValidate(ref, 'r2v', '', { images: 1, videos: 1, audios: 0 }), null)
  assert.match(drghiValidate(ref, 'r2v', 'x'.repeat(10001), { images: 1, videos: 1, audios: 0 })!, /maks 10\.000/)
})

test('badge + cara pakai jujur', () => {
  const ref = drghiMetaOfValue('dg:wan_3.0_ref')!
  assert.ok(drghiInputBadges(ref).some((b) => b.includes('video referensi')))
  assert.match(drghiCaraPakai(ref, 'r2v').join(' '), /terkunci/)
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
  assert.match(PAGE, /\{!isOmniNxbot && !isSvLabs && !isPsbot && !isDrghiUx && !isStudioUx && !isMullerUx && \(/)
  // Kartu layanan + panel saldo jujur, top up rute yang ada.
  assert.ok(PAGE.includes('1 model AI · <b className="text-foreground">Rp2.500</b>/video'))
  assert.ok(PAGE.includes('href="/topup/dirghi"'))
  assert.ok(PAGE.includes('Top Up Saldo ARKX Drghi →'))
  // Validasi panel dipakai validateGenerate sebelum charge; builder tetap gerbang.
  assert.match(PAGE, /if \(isDrghiUx && dgValidationError\) return dgValidationError/)
  // Provider lain + Premium tetap ada.
  assert.ok(PAGE.includes('id="omni-nxbot"'))
  assert.ok(PAGE.includes('id="psbot-ux"') || PAGE.includes('ARKX PSbot'))
  assert.ok(PAGE.includes('ARKXVids 2.0 Premium'))
  // Hide-list Nxbot tidak dihidupkan.
  assert.equal(MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.size, 9)
})
