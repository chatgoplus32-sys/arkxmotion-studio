// ─── ARKX PSbot (provider posbot, jalur Biasa) ───────────────────────────
// Ritme Citra: pilih model AI → kebutuhan/mode → ukuran/durasi →
// lampirkan → prompt → periksa & buat. Provider lain (Nxbot, SV labs,
// Drghi, Studio, Muller), jalur ARKXVids Premium, backend/billing/tarif
// tidak diganggu. Yang dikunci: 29 model + pengelompokan kemampuan +
// aturan lampiran/mode/harga dari spec katalog, validasi cermin
// buildPosbotPayload sebelum saldo Rupiah dipotong, prompt opsional
// model yang memang opsional, dan segel sumber urutan langkah +
// pemisahan provider di ImageToVideo.tsx.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  PSBOT_CATALOG,
  PSBOT_GROUPS,
  psbotCaraPakai,
  psbotDefaultMode,
  psbotInputBadges,
  psbotMetaOfValue,
  psbotModeLimits,
  psbotModelsInGroup,
  psbotValidate,
} from '../src/lib/psbotUx.ts'
import { buildPosbotPayload, getPosbotSpec } from '../src/lib/posbot.ts'
import {
  MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA,
  PROVIDER_MODELS,
  QUALITY_OPTIONS,
} from '../src/pages/image-to-video/constants.ts'

const PAGE = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')

test('katalog PSbot: 77 model, value sama persis dengan katalog halaman', () => {
  assert.equal(PSBOT_CATALOG.length, 77)
  assert.deepEqual(
    PSBOT_CATALOG.map((m) => m.value).sort(),
    PROVIDER_MODELS.posbot.map((m) => m.value).sort(),
  )
  // Kelompok kemampuan: teks-foto 20, foto 39, referensi 18.
  assert.deepEqual(
    PSBOT_GROUPS.map((g) => psbotModelsInGroup(g.id).length),
    [20, 39, 18],
  )
  // Tidak ada nama tampil yang sama persis (duplikat dibedakan).
  const labels = PSBOT_CATALOG.map((m) => m.label)
  assert.equal(new Set(labels).size, labels.length)
})

test('harga/durasi/mode tiap model mengikuti spec katalog (bukan karangan)', () => {
  for (const entry of PSBOT_CATALOG) {
    const meta = psbotMetaOfValue(entry.value)!
    const spec = getPosbotSpec(meta.apiModel)!
    assert.equal(meta.price, spec.price, entry.value)
    assert.equal(meta.price, PROVIDER_MODELS.posbot.find((m) => m.value === entry.value)?.cr, entry.value)
    assert.equal(meta.duration, spec.durations?.[0], entry.value)
    // Opsi kualitas halaman: durasi terkunci + cr = harga spec.
    const opts = QUALITY_OPTIONS.posbot[entry.value] || []
    assert.equal(opts.length, 1, entry.value)
    assert.equal(opts[0].duration, meta.duration, entry.value)
    assert.equal(opts[0].cr, meta.price, entry.value)
    // Mode UI adalah subset mode spec (v2v hanya Seedance 2.6 Flash/Standard).
    for (const mode of meta.modes) assert.ok(spec.modes?.includes(mode), `${entry.value} mode ${mode}`)
    if (!['pb:sd26_flash_720p_30s', 'pb:sd26_std_720p_30s'].includes(entry.value)) {
      assert.ok(!meta.modes.includes('v2v'), entry.value)
    }
    // Kelompok sesuai kemampuan nyata.
    if (entry.group === 'teks-foto') assert.ok(meta.modes.includes('t2v'), entry.value)
    if (entry.group === 'referensi') {
      // Kategori r2v, kecuali Omni Flash R2V (kategori video, mode r2v saja).
      assert.ok(meta.spec.category === 'r2v' || meta.modes.every((m) => m === 'r2v' || m === 'v2v'), entry.value)
    }
    if (entry.group === 'foto') {
      assert.ok(!meta.modes.includes('t2v'), entry.value)
      assert.ok(meta.spec.videoMode === 'none' || meta.spec.videoOptional, entry.value)
    }
  }
  const prices = PSBOT_CATALOG.map((m) => psbotMetaOfValue(m.value)!.price)
  assert.equal(Math.min(...prices), 1000)
  assert.equal(Math.max(...prices), 10000)
})

test('aturan lampiran per mode cermin buildPosbotPayload', () => {
  const cek = (value: string, mode: Parameters<typeof psbotModeLimits>[1], exp: { min: number; max: number; video: string }) => {
    const meta = psbotMetaOfValue(value)!
    assert.deepEqual(psbotModeLimits(meta, mode), { minImages: exp.min, maxImages: exp.max, video: exp.video }, `${value} ${mode}`)
  }
  cek('pb:grok_imagine_2_15s', 't2v', { min: 0, max: 0, video: 'none' })
  cek('pb:grok_imagine_2_15s', 'i2v', { min: 1, max: 7, video: 'none' })
  cek('pb:s2_seedance_25_30s', 'f2f', { min: 1, max: 2, video: 'none' })
  cek('pb:seedance_25_30s_strict', 'i2v', { min: 1, max: 6, video: 'none' })
  cek('pb:omni_flash_12_1080p', 'sfv', { min: 1, max: 1, video: 'none' })
  cek('pb:omni_flash_12_1080p', 'i2v', { min: 1, max: 3, video: 'none' })
  cek('pb:omni_flash_12_1080p', 'r2v', { min: 0, max: 1, video: 'required' })
  cek('pb:omni_flash_r2v', 'r2v', { min: 1, max: 1, video: 'required' })
  cek('pb:seedance_25_30s_r2v', 't2v', { min: 0, max: 0, video: 'none' })
  cek('pb:seedance_25_30s_r2v', 'r2v', { min: 0, max: 9, video: 'required' })
  cek('pb:seedance_25_30s_strict_r2v', 'r2v', { min: 0, max: 6, video: 'required' })
  cek('pb:wan_30_r2v', 'r2v', { min: 1, max: 10, video: 'required' })
  cek('pb:wan3_hd_15s', 'i2v', { min: 1, max: 9, video: 'none' })
  // Mode awal: r2v untuk model referensi, t2v untuk yang bisa teks.
  assert.equal(psbotDefaultMode(psbotMetaOfValue('pb:wan_30_r2v')!), 'r2v')
  assert.equal(psbotDefaultMode(psbotMetaOfValue('pb:grok_imagine_2_15s')!), 't2v')
  assert.equal(psbotDefaultMode(psbotMetaOfValue('pb:omni_flash_12_1080p')!), 't2v')
  assert.equal(psbotDefaultMode(psbotMetaOfValue('pb:kling_25_turbo')!), 'i2v')
  // Tidak ada model video PSbot di halaman ini yang menerima audio.
  for (const entry of PSBOT_CATALOG) {
    assert.ok(!psbotMetaOfValue(entry.value)!.spec.audio, entry.value)
  }
})

test('badge + cara pakai jujur: bisa tanpa foto, prompt opsional, durasi terkunci', () => {
  const grok = psbotMetaOfValue('pb:grok_imagine_2_15s')!
  assert.ok(psbotInputBadges(grok).includes('✍️ bisa tanpa foto'))
  assert.ok(psbotInputBadges(grok).includes('📷 foto opsional maks 7'))
  // Resolusi ringkasan selaras label katalog halaman (720p).
  assert.equal(grok.resolution, '720p')
  const kling = psbotMetaOfValue('pb:kling_25_turbo')!
  assert.ok(psbotInputBadges(kling).includes('📷 1 foto wajib'))
  assert.ok(psbotInputBadges(kling).includes('✍️ prompt boleh kosong'))
  assert.ok(psbotCaraPakai(kling, 'i2v').some((l) => l.includes('Durasi tetap 10 detik')))
  const omniT2v = psbotMetaOfValue('pb:omni_flash_t2v')!
  assert.ok(psbotCaraPakai(omniT2v, 't2v').some((l) => l.includes('Tidak perlu upload')))
  // Model tanpa aspek di spec: tidak dijanjikan pilihan rasio.
  assert.deepEqual(kling.aspects, [])
  assert.ok(psbotCaraPakai(kling, 'i2v').some((l) => l.includes('tidak ada pilihan rasio')))
})

test('validasi sebelum saldo dipotong: media per mode, prompt wajib/opsional/min/maks', () => {
  const grok = psbotMetaOfValue('pb:grok_imagine_2_15s')!
  // t2v tanpa foto sah; i2v tanpa foto tidak.
  assert.equal(psbotValidate(grok, 't2v', 'kota malam', { images: 0, videos: 0, audios: 0 }), null)
  assert.match(psbotValidate(grok, 't2v', 'kota malam', { images: 1, videos: 0, audios: 0 })!, /tidak memakai foto/)
  assert.match(psbotValidate(grok, 'i2v', 'kota malam', { images: 0, videos: 0, audios: 0 })!, /minimal 1 foto/)
  assert.match(psbotValidate(grok, 'i2v', 'kota malam', { images: 8, videos: 0, audios: 0 })!, /maks 7 foto/)
  assert.match(psbotValidate(grok, 't2v', '  ', { images: 0, videos: 0, audios: 0 })!, /Prompt wajib/)
  const kling = psbotMetaOfValue('pb:kling_25_turbo')!
  // Prompt opsional: kosong + 1 foto sah (dulu halaman mewajibkan prompt).
  assert.equal(psbotValidate(kling, 'i2v', '', { images: 1, videos: 0, audios: 0 }), null)
  assert.match(psbotValidate(kling, 'i2v', '', { images: 1, videos: 0, audios: 1 })!, /tidak memakai audio/)
  const seedance = psbotMetaOfValue('pb:s2_seedance_25_30s')!
  assert.match(psbotValidate(seedance, 't2v', 'ab', { images: 0, videos: 0, audios: 0 })!, /minimal 3 karakter/)
  const r2v = psbotMetaOfValue('pb:wan_30_r2v')!
  assert.match(psbotValidate(r2v, 'r2v', '', { images: 1, videos: 0, audios: 0 })!, /butuh 1 video referensi/)
  assert.equal(psbotValidate(r2v, 'r2v', '', { images: 2, videos: 1, audios: 0 }), null)
  // Cermin builder: kombinasi yang lolos validasi UI juga lolos payload.
  const payload = buildPosbotPayload(grok.spec, { prompt: 'kota malam', mode: 't2v', aspectRatio: '16:9' })
  assert.equal(payload.model, 'grok_imagine_2_15s')
  assert.throws(
    () => buildPosbotPayload(grok.spec, { prompt: 'kota malam', mode: 't2v', imageUrls: ['a'] }),
    /t2v tidak menerima gambar/,
  )
})

test('segel sumber: ritme PSbot berurutan, grid lama + Nxbot + SV labs + Premium utuh', () => {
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
  const psStart = PAGE.indexOf('id="psbot-ux"')
  assert.ok(psStart > PAGE.indexOf(judul[1]), 'panel PSbot setelah langkah layanan')
  let prev = psStart
  for (const j of judul.slice(2)) {
    const idx = PAGE.indexOf(j, psStart)
    assert.ok(idx > prev, `judul "${j}" berurutan setelah sebelumnya`)
    prev = idx
  }
  // Gerbang provider: panel hanya jalur Biasa + posbot; grid lama tidak
  // dirender untuk PSbot, Nxbot, maupun SV labs.
  assert.match(PAGE, /const psMeta = !isPremiumJalur && isPosbot \? psbotMetaOfValue\(model, posbotSpec\) : null/)
  assert.match(PAGE, /\{isPsbot && psMeta && psLimits && \(/)
  assert.match(PAGE, /\{!isOmniNxbot && !isSvLabs && !isPsbot && !isDrghiUx && !isStudioUx && !isMullerUx && !isSd25Premium && \(/)
  // Ritme Nxbot, SV labs, dan panel Premium tetap ada.
  assert.match(PAGE, /id="omni-nxbot"/)
  assert.match(PAGE, /id="svlabs-ux"/)
  assert.match(PAGE, /◆ 2 · Pilih mau buat apa/)
  // Kartu provider + panel saldo jujur, klaim "terbanyak" hilang.
  assert.match(PAGE, /29 model AI · <b className="text-foreground">Rp1\.000–6\.000<\/b>\/video/)
  assert.doesNotMatch(PAGE, /Pilihan model terbanyak/)
  // Ringkasan biaya Rupiah + saldo + sisa + top up rute yang ada.
  assert.match(PAGE, /Kamu memakai: <b className="text-foreground">ARKX PSbot · \{psMeta\.label\}<\/b>/)
  assert.match(PAGE, /sisa setelah generate/)
  assert.match(PAGE, /href="\/topup\/posbot"/)
  // Prompt opsional model PSbot tidak lagi diblokir validasi global.
  assert.match(PAGE, /provider === 'posbot' && posbotSpec\?\.promptRequired === false/)
  // Hide-list Nxbot + filter ARKXVids tidak berubah.
  assert.equal(MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.size, 12)
  assert.match(PAGE, /nexavids_/)
})
