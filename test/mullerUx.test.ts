// ─── ARKX Muller (provider muller, jalur Biasa) ──────────────────────────
// Ritme Citra: pilih model AI → cara pakai/mode → ukuran/durasi/resolusi
// → lampirkan → prompt → periksa & buat. Katalog Muller DINAMIS dari
// relay, jadi yang dikunci di sini memakai fixture bentuk asli /models:
// pengelompokan keluarga (+ cadangan "Lainnya" untuk model tak dikenal,
// tidak ada yang hilang), katalog kosong aman, harga kartu/pilihan =
// variant katalog yang ditagih wallet (estimate = ±), aturan lampiran
// cermin metadata mode + submit, validasi sebelum saldo dipotong, dan
// segel sumber urutan langkah + pemisahan provider di ImageToVideo.tsx.
// Provider lain, jalur ARKXVids Premium, backend/billing/tarif utuh.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  MULLER_FILTERS,
  mullerUxCaraPakai,
  mullerUxCatalog,
  mullerUxCocok,
  mullerUxGroups,
  mullerUxHarga,
  mullerUxInputBadges,
  mullerUxLolosFilter,
  mullerUxMetaOf,
  mullerUxModeButuh,
  mullerUxModeLimits,
  mullerUxModeMetaOf,
  mullerUxModeMinPrice,
  mullerUxModeOptions,
  mullerUxValidate,
} from '../src/lib/mullerUx.ts'
import {
  mullerHargaMulai,
  mullerVariantPrice,
  normalizeMullerModels,
  type MullerModel,
} from '../src/lib/muller.ts'
import { MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA } from '../src/pages/image-to-video/constants.ts'

const PAGE = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')

// Fixture bentuk asli GET /models (modes[].variants, aspect_ratios,
// default_mode/duration/resolution, price_type) — termasuk model tak
// dikenal dan model tanpa harga variant.
const FIXTURE = normalizeMullerModels({
  models: [
    {
      id: 'kling-3-turbo', name: 'Kling 3.0 Turbo', kind: 'video', status: 'available',
      default_mode: 'i2v', default_duration: 10, default_resolution: '720p',
      aspect_ratios: ['9:16', '16:9', '1:1'],
      modes: [
        {
          mode: 'i2v', label: 'Image to Video', prompt: 'required',
          images: { min: 1, max: 1 },
          variants: [
            { available: true, price: 2500, duration: 5, resolution: '720p' },
            { available: true, price: 4500, duration: 10, resolution: '720p' },
            { available: true, price: 8000, duration: 10, resolution: '1080p' },
          ],
        },
        {
          mode: 't2v', label: 'Text to Video', prompt: 'required',
          images: { min: 0, max: 0 },
          variants: [{ available: true, price: 3000, duration: 10, resolution: '720p' }],
        },
      ],
    },
    {
      id: 'seedance-2-ref', name: 'Seedance 2.0 Referensi', kind: 'video', status: 'available',
      default_mode: 'r2v',
      modes: [
        {
          mode: 'r2v', label: 'Referensi Multi', prompt: 'optional',
          images: { min: 1, max: 9 },
          video: { required: true, min_seconds: 2, max_seconds: 15 },
          audio: { required: false, max_seconds: 15 },
          variants: [{ available: true, price: 6000, duration: 15, resolution: '720p' }],
        },
      ],
    },
    {
      id: 'wan-3-prime', name: 'Wan 3.0 Prime', kind: 'video', status: 'available',
      price_type: 'estimate',
      modes: [
        {
          mode: 't2v', label: 'Teks ke Video', prompt: 'optional',
          images: { min: 0, max: 2 },
          variants: [
            { available: true, price: 15379, duration: 5, resolution: '720p', price_type: 'estimate' },
            { available: true, price: 92372, duration: 30, resolution: '720p', price_type: 'estimate' },
          ],
        },
      ],
    },
    {
      // Model baru yang belum dikenal aturan keluarga — harus tetap
      // tampil rapi di kelompok cadangan, bukan hilang.
      id: 'zebraquantum-x9', name: 'ZebraQuantum X9', kind: 'video', status: 'available',
      modes: [
        {
          mode: 'default', label: 'Default', prompt: 'optional',
          images: { min: 0, max: 1 },
          variants: [{ available: true, price: 900, duration: 8, resolution: '720p' }],
        },
      ],
    },
    {
      // Katalog tanpa harga variant: UI tidak mengklaim angka.
      id: 'veo-baru', name: 'Veo Baru', kind: 'video', status: 'available',
      modes: [
        { mode: 't2v', label: 'Text to Video', prompt: 'required', images: { min: 0, max: 0 }, variants: [] },
      ],
    },
  ],
})

const metaOf = (id: string) => mullerUxCatalog(FIXTURE).find((m) => m.id === id)!

test('katalog runtime: kelompok keluarga + cadangan Lainnya, tidak ada model hilang', () => {
  const groups = mullerUxGroups(FIXTURE)
  const semua = groups.flatMap((g) => g.models.map((m) => m.id)).sort()
  assert.deepEqual(semua, FIXTURE.map((m: MullerModel) => m.id).sort())
  // Keluarga dikenal dari id katalog; tak dikenal jatuh ke Lainnya (terakhir).
  const labels = groups.map((g) => g.label)
  for (const label of ['Kling', 'Seedance', 'Wan', 'Veo', 'Lainnya']) {
    assert.ok(labels.includes(label), label)
  }
  assert.equal(groups[groups.length - 1].key, 'lain')
  assert.deepEqual(groups[groups.length - 1].models.map((m) => m.id), ['zebraquantum-x9'])
  // Nama tampil tidak ada yang sama persis.
  const nama = mullerUxCatalog(FIXTURE).map((m) => m.label)
  assert.equal(new Set(nama).size, nama.length)
  // Katalog kosong aman: tidak ada kelompok, tidak melempar.
  assert.deepEqual(mullerUxGroups([]), [])
  assert.deepEqual(mullerUxCatalog([]), [])
  // Filter kemampuan jujur terhadap mode katalog.
  assert.ok(MULLER_FILTERS.length >= 5)
  assert.ok(mullerUxLolosFilter(metaOf('kling-3-turbo'), 'tanpa-foto'))
  assert.ok(mullerUxLolosFilter(metaOf('kling-3-turbo'), 'foto'))
  assert.ok(!mullerUxLolosFilter(metaOf('kling-3-turbo'), 'video'))
  assert.ok(mullerUxLolosFilter(metaOf('seedance-2-ref'), 'video'))
  assert.ok(mullerUxLolosFilter(metaOf('seedance-2-ref'), 'audio'))
  assert.ok(!mullerUxLolosFilter(metaOf('seedance-2-ref'), 'tanpa-foto'))
  // Pencarian: nama, keluarga, dan kata "murah" untuk harga mulai ≤ Rp1.000.
  assert.ok(mullerUxCocok(metaOf('kling-3-turbo'), 'kling turbo', 'semua'))
  assert.ok(!mullerUxCocok(metaOf('kling-3-turbo'), 'seedance', 'semua'))
  assert.ok(mullerUxCocok(metaOf('zebraquantum-x9'), 'murah', 'semua'))
  assert.ok(!mullerUxCocok(metaOf('wan-3-prime'), 'murah', 'semua'))
})

test('harga kartu/pilihan = variant katalog yang ditagih (estimate = ±)', () => {
  for (const m of mullerUxCatalog(FIXTURE)) {
    assert.equal(m.minPrice, mullerHargaMulai(m.model), m.id)
  }
  const kling = metaOf('kling-3-turbo')
  assert.equal(kling.minPrice, 2500)
  assert.equal(kling.maxPrice, 8000)
  assert.equal(kling.estimate, false)
  assert.deepEqual(mullerUxHarga(kling, 'i2v', 10, '1080p'), { price: 8000, estimate: false })
  assert.equal(mullerUxHarga(kling, 'i2v', 10, '1080p').price,
    mullerVariantPrice(kling.model, 'i2v', 10, '1080p'))
  assert.equal(mullerUxModeMinPrice(kling, 't2v'), 3000)
  assert.deepEqual(mullerUxModeOptions(kling, 'i2v'),
    { durations: [5, 10], resolutions: ['720p', '1080p'] })
  // Estimate ditandai ±, bukan harga pasti.
  const wan = metaOf('wan-3-prime')
  assert.equal(wan.estimate, true)
  assert.deepEqual(mullerUxHarga(wan, 't2v', 30, '720p'), { price: 92372, estimate: true })
  // Tanpa harga variant: 0, UI tidak mengklaim angka.
  const veo = metaOf('veo-baru')
  assert.equal(veo.minPrice, 0)
  assert.equal(mullerUxHarga(veo, 't2v').price, 0)
})

test('mode + aturan lampiran cermin metadata katalog & submit', () => {
  const kling = metaOf('kling-3-turbo')
  assert.deepEqual(kling.modes.map((md) => mullerUxModeMetaOf(kling, md.mode).labelId),
    ['Foto Jadi Video', 'Video dari Teks'])
  assert.deepEqual(mullerUxModeLimits(kling, 'i2v'), {
    minImages: 1, maxImages: 1, video: 'none', maxVideos: 0,
    videoMinSeconds: 0, videoMaxSeconds: 0, audio: 'none', maxAudios: 0,
    audioMaxSeconds: 0, prompt: 'required',
  })
  const seedance = metaOf('seedance-2-ref')
  assert.deepEqual(mullerUxModeLimits(seedance, 'r2v'), {
    minImages: 1, maxImages: 9, video: 'required', maxVideos: 1,
    videoMinSeconds: 2, videoMaxSeconds: 15, audio: 'optional', maxAudios: 1,
    audioMaxSeconds: 15, prompt: 'optional',
  })
  assert.match(mullerUxModeButuh(seedance, 'r2v'), /1–9 foto \+ 1 video wajib \+ audio opsional maks 1 \+ prompt boleh kosong/)
  // Mode tak dikenal katalog tetap berlabel apa adanya, tidak dikarang.
  const zebra = metaOf('zebraquantum-x9')
  assert.equal(mullerUxModeMetaOf(zebra, 'default').labelId, 'Default')
  // Badge jujur: audio hanya bila katalog menerima.
  assert.ok(mullerUxInputBadges(seedance).some((b) => b.includes('audio referensi opsional')))
  assert.ok(!mullerUxInputBadges(kling).join(' ').includes('audio'))
  assert.ok(mullerUxInputBadges(kling).some((b) => b.includes('bisa tanpa foto')))
  for (const m of mullerUxCatalog(FIXTURE)) {
    const teks = mullerUxCaraPakai(m, m.modes[0]?.mode || '').join(' ')
    if (!m.modes.some((md) => md.audio.required || md.audio.maxSeconds > 0)) {
      assert.doesNotMatch(teks, /audio referensi/i, m.id)
    }
  }
  assert.match(mullerUxCaraPakai(metaOf('wan-3-prime'), 't2v').join(' '), /perkiraan \(±\)/)
})

test('validasi sebelum charge: media, durasi media, prompt', () => {
  const kling = metaOf('kling-3-turbo')
  assert.equal(mullerUxValidate(kling, 'i2v', 'kucing berlari', { images: 1, videos: 0, audios: 0 }), null)
  assert.match(mullerUxValidate(kling, 'i2v', 'kucing', { images: 0, videos: 0, audios: 0 })!, /tepat 1 foto/)
  assert.match(mullerUxValidate(kling, 'i2v', 'kucing', { images: 2, videos: 0, audios: 0 })!, /maks 1 foto/)
  assert.match(mullerUxValidate(kling, 'i2v', '', { images: 1, videos: 0, audios: 0 })!, /butuh prompt/)
  assert.match(mullerUxValidate(kling, 't2v', 'kucing', { images: 1, videos: 0, audios: 0 })!, /tidak memakai foto/)
  assert.match(mullerUxValidate(kling, 'i2v', 'kucing', { images: 1, videos: 1, audios: 0 })!, /tidak memakai video/)
  assert.match(mullerUxValidate(kling, 'i2v', 'x'.repeat(20001), { images: 1, videos: 0, audios: 0 })!, /maks 20\.000/)
  const seedance = metaOf('seedance-2-ref')
  // Prompt opsional benar-benar boleh kosong; video wajib + batas detik.
  assert.equal(mullerUxValidate(seedance, 'r2v', '', { images: 1, videos: 1, audios: 1 },
    { videoSeconds: 10, audioSeconds: 10 }), null)
  assert.match(mullerUxValidate(seedance, 'r2v', '', { images: 1, videos: 0, audios: 0 })!, /1 video referensi/)
  assert.match(mullerUxValidate(seedance, 'r2v', '', { images: 1, videos: 1, audios: 0 },
    { videoSeconds: 20 })!, /melebihi batas/)
  assert.match(mullerUxValidate(seedance, 'r2v', '', { images: 1, videos: 1, audios: 0 },
    { videoSeconds: 1 })!, /terlalu pendek/)
  assert.match(mullerUxValidate(seedance, 'r2v', '', { images: 1, videos: 1, audios: 1 },
    { audioSeconds: 30 })!, /Audio referensi 30 detik melebihi/)
  // Meta dari model tanpa mode katalog: validasi menolak jujur.
  const kosong = mullerUxMetaOf({ id: 'tanpa-mode', raw: {} })
  assert.equal(mullerUxModeLimits(kosong, 't2v'), null)
  assert.match(mullerUxValidate(kosong, 't2v', 'x', { images: 0, videos: 0, audios: 0 })!, /tidak dikenal/)
})

test('segel sumber: ritme Muller berurutan, katalog live jujur, provider lain + Premium utuh', () => {
  const strip = PAGE.indexOf('aria-label="Cara pakai ARKX Muller"')
  const jalur = PAGE.indexOf('title="1 · Mau pakai jalur yang mana?"')
  const layanan = PAGE.indexOf('title="2 · Pilih Layanan Video"')
  const panel = PAGE.indexOf('id="muller-ux"')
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
    assert.ok(langkah[i] > panel, `langkah ${i + 3} ada di panel Muller`)
    if (i > 0) assert.ok(langkah[i] > langkah[i - 1], `langkah ${i + 3} setelah langkah ${i + 2}`)
  }
  // Gerbang provider: panel hanya jalur Biasa + muller; grid lama tidak
  // dirender untuk Nxbot/SV labs/PSbot/Drghi/Studio/Muller.
  assert.match(PAGE, /const isMullerUx = !isPremiumJalur && isMuller/)
  assert.match(PAGE, /\{isMullerUx && \(/)
  assert.match(PAGE, /\{!isOmniNxbot && !isSvLabs && !isPsbot && !isDrghiUx && !isStudioUx && !isMullerUx && !isSd25Premium && \(/)
  // Katalog runtime: keadaan loading/kosong/gagal + coba lagi jujur.
  assert.ok(PAGE.includes("mullerCatalogStatus === 'loading'"))
  assert.ok(PAGE.includes("mullerCatalogStatus === 'error'"))
  assert.ok(PAGE.includes('Katalog model Muller belum bisa dimuat'))
  assert.ok(PAGE.includes('sedang tidak menyediakan model video'))
  assert.ok(PAGE.includes('Coba muat katalog lagi'))
  assert.ok(PAGE.includes('setMullerCatalogTick'))
  // Kartu layanan + panel saldo jujur, top up rute yang ada.
  assert.ok(PAGE.includes('model AI katalog live'))
  assert.ok(PAGE.includes('href="/topup/muller"'))
  assert.ok(PAGE.includes('Top Up Saldo ARKX Muller →'))
  // Validasi panel dipakai validateGenerate sebelum charge; deduct tetap gerbang.
  assert.match(PAGE, /if \(isMullerUx && muValidationError\) return muValidationError/)
  assert.ok(PAGE.includes('mullerDeduct(authToken'))
  // Provider lain + Premium tetap ada.
  assert.ok(PAGE.includes('id="omni-nxbot"'))
  assert.ok(PAGE.includes('id="studio-ux"'))
  assert.ok(PAGE.includes('ARKXVids 2.0 Premium'))
  // Hide-list Nxbot tidak dihidupkan.
  assert.equal(MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.size, 12)
})
