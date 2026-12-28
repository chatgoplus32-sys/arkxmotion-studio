// ─── Omni Flash khusus ARKX Nxbot (jalur Biasa) ────────────────────────────
// Ritme Citra: pilih model AI → mode → ukuran/kualitas → lampirkan →
// prompt → periksa & buat. Provider lain + jalur ARKXVids Premium tidak
// diganggu. Yang dikunci: pemetaan model/mode di src/lib/omniflashNxbot.ts,
// opsi durasi slider 3–15 di katalog, validasi + prompt Extend opsional,
// biaya member (Rp150/Unlimited, bukan 0,3 cr upstream), dan segel sumber
// urutan langkah + pemisahan jalur/provider di ImageToVideo.tsx.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  OMNI_NXBOT_DURATION,
  OMNI_NXBOT_MODELS,
  OMNI_NXBOT_MODES,
  buildOmniFlashEstafetPayload,
  isOmniFlashEstafetPayload,
  omniNxbotCostLabel,
  omniNxbotModeFor,
  omniNxbotModeMeta,
  omniNxbotOfValue,
  omniNxbotParseQuality,
  omniNxbotQualityValue,
  omniNxbotValidate,
  omniNxbotValueFor,
} from '../src/lib/omniflashNxbot.ts'
import { OMNI_EXTEND_DEFAULT_PROMPT } from '../shared/nexabotOmniExtend.ts'
import {
  MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA,
  PROVIDER_MODELS,
  QUALITY_OPTIONS,
} from '../src/pages/image-to-video/constants.ts'

const PAGE = readFileSync(new URL('../src/pages/ImageToVideo.tsx', import.meta.url), 'utf8')

test('model AI: Omni Flash 1.2 utama 5 mode, Omni Lama 10 detik 2 mode', () => {
  assert.deepEqual(OMNI_NXBOT_MODELS.map((m) => m.label), ['Omni Flash 1.2', 'Omni Lama 10 detik'])
  assert.deepEqual(OMNI_NXBOT_MODELS[0].modes, ['t2v', 'sfv', 'i2v', 'r2v', 'extend'])
  assert.deepEqual(OMNI_NXBOT_MODELS[1].modes, ['t2v', 'sfv'])
  // Value katalog lama persis — makna apiModel/upstreamModel tidak berubah.
  assert.equal(omniNxbotValueFor('flash', 'extend'), 'nb:extend')
  assert.equal(omniNxbotValueFor('lama', 'sfv'), 'nb:lama_sfv')
  // Mode yang tidak ada di Omni Lama tidak dikarang: jatuh ke mode pertama.
  assert.equal(omniNxbotModeFor('lama', 'i2v'), 't2v')
  assert.equal(omniNxbotValueFor('lama', 'r2v'), 'nb:lama_t2v')
  assert.deepEqual(omniNxbotOfValue('nb:i2v'), { modelId: 'flash', mode: 'i2v' })
  assert.deepEqual(omniNxbotOfValue('nb:lama_t2v'), { modelId: 'lama', mode: 't2v' })
  assert.equal(omniNxbotOfValue('nb:nvx_t2v'), null, 'ARKXVids bukan Omni Nxbot')
  assert.equal(omniNxbotOfValue('sv:seedance2_omni_server10'), null, 'provider lain bukan Omni Nxbot')
})

test('mode pakem Nexabot: label Indonesia, ATTACH, kebutuhan lampiran', () => {
  assert.deepEqual(
    OMNI_NXBOT_MODES.map((m) => m.labelId),
    ['Video dari Teks', 'Foto Awal Jadi Video', 'Bahan Gambar Jadi Video', 'Referensi Video', 'Lanjutkan Video'],
  )
  assert.deepEqual(
    OMNI_NXBOT_MODES.map((m) => m.label),
    ['Text to Video', 'Start Frame to Video', 'Ingredients to Video', 'Reference Video to Video', 'Extend Video'],
  )
  assert.equal(omniNxbotModeMeta('t2v').attachMax, 0)
  assert.equal(omniNxbotModeMeta('sfv').attachMax, 1)
  assert.equal(omniNxbotModeMeta('i2v').attachMax, 5)
  assert.equal(omniNxbotModeMeta('r2v').attachMax, 2)
  assert.equal(omniNxbotModeMeta('extend').attachMax, 1)
  assert.deepEqual(
    [omniNxbotModeMeta('r2v').minVideos, omniNxbotModeMeta('r2v').maxImages],
    [1, 1],
    'Reference: 1 video wajib + 1 foto opsional',
  )
  assert.equal(omniNxbotModeMeta('extend').promptOptional, true)
  assert.equal(omniNxbotModeMeta('t2v').promptOptional, false)
})

test('durasi slider 3–15 default 15 terkirim lewat string quality yang sama', () => {
  assert.deepEqual({ ...OMNI_NXBOT_DURATION }, { min: 3, max: 15, default: 15 })
  assert.equal(omniNxbotQualityValue('flash', 't2v', 7, '1080'), '7-1080')
  assert.equal(omniNxbotQualityValue('flash', 'sfv', 3, '720'), '3-720')
  assert.equal(omniNxbotQualityValue('flash', 'i2v', 99, '720'), '15-720')
  assert.equal(omniNxbotQualityValue('flash', 'r2v', 7, '1080'), '1080', 'Reference tanpa durasi')
  assert.equal(omniNxbotQualityValue('flash', 'extend', 7, '720'), '7-1080', 'Extend selalu 1080p')
  assert.equal(omniNxbotQualityValue('lama', 't2v', 7, '1080'), '10-1080', 'Omni Lama tetap 10 detik')
  assert.deepEqual(omniNxbotParseQuality('7-1080'), { duration: 7, resolution: '1080' })
  assert.deepEqual(omniNxbotParseQuality('720'), { duration: 15, resolution: '720' })

  const nexabot = QUALITY_OPTIONS.nexabot as Record<string, Array<{ value: string; duration: number; cr?: number; resolution?: string }>>
  for (const value of ['nb:t2v', 'nb:sfv', 'nb:i2v']) {
    const opts = nexabot[value]
    assert.equal(opts[0].value, '15-720', `${value} default 15 detik 720p`)
    assert.deepEqual(
      [...new Set(opts.map((o) => o.duration))].sort((a, b) => a - b),
      [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      `${value} durasi 3–15 step 1`,
    )
    assert.ok(opts.every((o) => o.cr === 0.3), `${value} cr upstream tetap 0,3`)
    assert.ok(opts.some((o) => o.value === '7-1080'), `${value} nilai slider ada di katalog`)
  }
  assert.deepEqual(nexabot['nb:r2v'].map((o) => o.value), ['720', '1080'])
  assert.ok(nexabot['nb:extend'].every((o) => o.resolution === '1080'))
  assert.equal(nexabot['nb:extend'][0].value, '15-1080')
  assert.deepEqual(nexabot['nb:lama_t2v'].map((o) => o.value), ['10-720', '10-1080'])
})

test('validasi Omni: media per mode + prompt Extend opsional', () => {
  assert.equal(omniNxbotValidate('t2v', 'halo', 0, 0), null)
  assert.match(String(omniNxbotValidate('t2v', 'halo', 1, 0)), /tidak memakai foto/)
  assert.match(String(omniNxbotValidate('sfv', 'halo', 0, 0)), /tepat 1 foto/)
  assert.equal(omniNxbotValidate('i2v', 'halo', 5, 0), null)
  assert.match(String(omniNxbotValidate('i2v', 'halo', 6, 0)), /maks 5 foto/)
  assert.match(String(omniNxbotValidate('r2v', 'halo', 1, 0)), /1 video referensi/)
  assert.equal(omniNxbotValidate('r2v', 'halo', 1, 1), null)
  assert.match(String(omniNxbotValidate('r2v', 'halo', 2, 1)), /maks 1 foto/)
  assert.match(String(omniNxbotValidate('extend', '', 0, 0)), /1 video sumber/)
  assert.equal(omniNxbotValidate('extend', '', 0, 1), null, 'prompt Extend boleh kosong')
  assert.match(String(omniNxbotValidate('t2v', '  ', 0, 0)), /Tulis prompt dulu di langkah 7/)
})

test('payload estafet Omni Flash 1.2: marker omni_flash, tanpa durasi r2v / resolusi extend', () => {
  assert.deepEqual(
    buildOmniFlashEstafetPayload({
      mode: 't2v', prompt: ' halo ', media: [], aspectRatio: '16:9', resolution: 1080, duration: 7,
    }),
    { model: 'omni_flash', mode: 't2v', prompt: 'halo', aspect_ratio: '16:9', resolution: 1080, duration: 7 },
  )
  assert.deepEqual(
    buildOmniFlashEstafetPayload({
      mode: 'r2v', prompt: 'tiru geraknya', media: ['data:video/mp4;base64,AAA', 'data:image/png;base64,BBB'],
      aspectRatio: '9:16', resolution: 720, duration: 15,
    }),
    {
      model: 'omni_flash', mode: 'r2v', prompt: 'tiru geraknya',
      media: ['data:video/mp4;base64,AAA', 'data:image/png;base64,BBB'],
      aspect_ratio: '9:16', resolution: 720,
    },
    'r2v: media [video, gambar] apa adanya, tanpa duration',
  )
  const extend = buildOmniFlashEstafetPayload({
    mode: 'extend', prompt: '', media: ['data:video/mp4;base64,AAA'], aspectRatio: '1:1', resolution: 1080, duration: 10,
  })
  assert.equal(extend.resolution, undefined, 'extend: resolution tidak dikirim (selalu 1080p upstream)')
  assert.equal(extend.aspect_ratio, undefined, 'rasio di luar 16:9/9:16 tidak dikirim')
  assert.equal(extend.duration, 10)
  // Prompt Extend boleh kosong di UI, tapi payload estafet tidak boleh:
  // kosong diganti prompt kelanjutan bawaan (insiden 29 Des 2026).
  assert.equal(extend.prompt, OMNI_EXTEND_DEFAULT_PROMPT)
  assert.deepEqual(extend.media, ['data:video/mp4;base64,AAA'])

  assert.equal(isOmniFlashEstafetPayload(extend), true)
  assert.equal(isOmniFlashEstafetPayload({ model: 'omni_lama', mode: 't2v' }), false, 'Omni Lama bukan estafet 1.2')
  assert.equal(isOmniFlashEstafetPayload({ mode: 't2v', prompt: 'x' }), false)
  assert.equal(isOmniFlashEstafetPayload(null), false)
  // UI hanya memakai jalur ini untuk Flash 1.2 jalur kunci server.
  assert.ok(PAGE.includes("isOmniNxbot && omniModelId === 'flash'"))
  assert.ok(PAGE.includes('buildOmniFlashEstafetPayload'))
})

test('biaya member: Rp150 / gratis Unlimited, bukan 0,3 cr upstream', () => {
  assert.equal(omniNxbotCostLabel('saldo', 150), 'Saldo Rp150')
  assert.equal(omniNxbotCostLabel('unlimited', 150), 'Gratis · Paket Unlimited')
  assert.equal(omniNxbotCostLabel('api-key-sendiri', 150), 'API key sendiri')
  assert.ok(!omniNxbotCostLabel('saldo', 150).includes('0,3'))
})

test('katalog Biasa Nxbot tetap 7 entri Omni; model tersembunyi tidak dihidupkan', () => {
  const biasa = PROVIDER_MODELS.nexabot
    .filter((m) => !String(m.apiModel || '').startsWith('nexavids_'))
    .map((m) => m.value)
  // 23 Des 2026: Seedance 2.5 Flash disembunyikan lagi (upstream gagal render).
  assert.deepEqual(biasa, ['nb:t2v', 'nb:sfv', 'nb:i2v', 'nb:r2v', 'nb:extend', 'nb:lama_t2v', 'nb:lama_sfv'])
  assert.equal(MODEL_NEXABOT_DI_SEMBUNYIKAN_SEMENTARA.size, 12)
  assert.ok(!PAGE.includes('video panjang 45 detik'), 'tagline Nxbot tidak lagi menjanjikan 45 detik')
})

test('segel sumber: ritme Omni berurutan model→mode→pengaturan→lampiran→prompt→periksa', () => {
  const urutan = [
    '1 · Mau pakai jalur yang mana?',
    '2 · Pilih Layanan Video',
    '3 · Pilih Model AI',
    '4 · Pilih mau buat apa',
    '5 · Atur ukuran & kualitas',
    '6 · Lampirkan',
    '7 · Tulis perintah (prompt)',
    '8 · Periksa & buat video',
  ]
  let pos = -1
  for (const judul of urutan) {
    const idx = PAGE.indexOf(judul)
    assert.ok(idx > pos, `judul "${judul}" harus muncul berurutan di DOM`)
    pos = idx
  }
  for (const segel of [
    'Lebar 16:9 (Landscape)',
    'Tegak 9:16 (Portrait)',
    'ATTACH {refFiles.length}/{omniMeta.attachMax}',
    'Mode ini tidak perlu upload.',
    'Prompt kelanjutan (boleh dikosongkan)',
    'Kamu memakai: <b className="text-foreground">ARKX Nxbot · {omniModelMeta.label}</b>',
    'Buat Video · {omniCostLabel}',
    '⏩ Lanjutkan Video (Extend)',
    'extendDariHasilOmni',
    'omniMediaSiap',
    'saldo belum dipotong',
  ]) {
    assert.ok(PAGE.includes(segel), `segel Omni hilang: ${segel}`)
  }
})

test('segel pemisahan: Omni hanya jalur Biasa + Nxbot; provider lain & Premium utuh', () => {
  assert.ok(PAGE.includes("const omniOf = !isPremiumJalur && isNb ? omniNxbotOfValue(model) : null"))
  assert.ok(PAGE.includes('{isOmniNxbot && ('))
  assert.ok(PAGE.includes('{!isOmniNxbot && !isSvLabs && !isPsbot && !isDrghiUx && !isStudioUx && !isMullerUx && !isSd25Premium && ('), 'grid lama hanya untuk provider selain Nxbot/SV labs/PSbot/Drghi/Studio/Muller')
  // Alur lama provider lain tetap ada persis.
  for (const segel of [
    '3 · Unggah Foto/Video — ARKX SV labs',
    '3 · Unggah Foto/Video — ARKX PSbot',
    '3 · Unggah Foto/Video — ARKX Drghi',
    '3 · Unggah Foto/Video — ARKX Studio',
    '3 · Unggah Foto/Video — ARKX Muller',
    '4 · Pilih Model, Tulis Prompt & Buat Video',
    'Pengaturan tambahan',
    // Jalur Premium ARKXVids tetap terpisah.
    '◆ 2 · Pilih mau buat apa',
    '◆ 4 · Lampirkan gambar/video',
    '✦ Generate | 0,5 Premium Credit (Rp500)',
  ]) {
    assert.ok(PAGE.includes(segel), `segel alur lama/Premium hilang: ${segel}`)
  }
  // Kartu provider Nxbot menampilkan biaya member, bukan kredit upstream.
  assert.ok(PAGE.includes('2 model AI · <b className="text-foreground">{formatRp(nbWallet?.price ?? NEXABOT_PRICE_FALLBACK)}/video</b> atau gratis Paket Unlimited'))
})
