// Tes lib PosBot — murni dengan fetch stub (tanpa jaringan).
// Kontrak dari dokumen resmi v1: POST /generate → {success, job_code},
// GET /status/<job_code> → {status, progress, result_url}; saldo Rupiah.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildPosbotPayload,
  fetchPosbotBalance,
  formatPosbotRupiah,
  getPosbotSpec,
  isValidPosbotKey,
  listPosbotModelIds,
  normalizePosbotKey,
  pollPosbotStatus,
  PosbotMonitoringInterrupted,
  PosbotJobFailed,
  posbotModelsByCategory,
  posbotModeSummary,
  POSBOT_MODELS,
  submitPosbotGeneration,
} from '../src/lib/posbot.js'
import { getPosbotCharge, POSBOT_DEFAULT_CHARGE } from '../shared/pricing.js'

type StubRes = { status: number; body: unknown }

function withFetchStub<T>(impl: (url: string, init?: RequestInit) => StubRes | Promise<StubRes>, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input?.url ?? input)
    const { status, body } = await impl(url, init)
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return fn().finally(() => {
    globalThis.fetch = real
  })
}

test('monitoring interruption retains job; recovery only GETs the same job', async () => {
  const calls: string[] = []
  let completed = false
  await withFetchStub((url, init) => {
    assert.equal(init?.method ?? 'GET', 'GET')
    calls.push(url)
    return { status: 200, body: completed ? { status: 'completed', result_url: 'https://cdn/result.mp4' } : { status: 'processing' } }
  }, async () => {
    let statusText = ''
    await assert.rejects(pollPosbotStatus('key', 'same-job', {
      maxAttempts: 1, onStatus: (text) => { statusText = text },
    }), (err: unknown) => err instanceof PosbotMonitoringInterrupted && err.jobCode === 'same-job' && /1 percobaan/.test(err.message))
    assert.match(statusText, /progres belum tersedia/)
    assert.doesNotMatch(statusText, /0%/)
    completed = true
    assert.equal((await pollPosbotStatus('key', 'same-job')).url, 'https://cdn/result.mp4')
    assert.equal(calls[0], calls[1])
  })
})

for (const phase of ['fetch', 'body'] as const) {
  test(`deadline aborts hung ${phase} and retains job`, async () => {
    const real = globalThis.fetch
    let signal: AbortSignal | undefined
    globalThis.fetch = (async (_input, init) => {
      signal = init?.signal ?? undefined
      if (phase === 'fetch') return new Promise<Response>(() => {})
      return { status: 200, text: () => new Promise<string>(() => {}) } as Response
    }) as typeof fetch
    try {
      await assert.rejects(pollPosbotStatus('key', 'hung', { maxTotalMs: 30, requestTimeoutMs: 100 }),
        (err: unknown) => err instanceof PosbotMonitoringInterrupted && err.jobCode === 'hung' && /timeout/.test(err.message))
      assert.equal(signal?.aborted, true)
    } finally { globalThis.fetch = real }
  })
}

test('short request timeout retries a hung fetch before total deadline', async () => {
  const real = globalThis.fetch
  let calls = 0
  let firstSignal: AbortSignal | undefined
  globalThis.fetch = (async (_input, init) => {
    if (++calls === 1) {
      firstSignal = init?.signal ?? undefined
      return new Promise<Response>(() => {})
    }
    return new Response(JSON.stringify({ status: 'completed', result_url: 'https://cdn/done' }))
  }) as typeof fetch
  try {
    assert.equal((await pollPosbotStatus('key', 'retry', { requestTimeoutMs: 10, maxTotalMs: 1000, baseMs: 0 })).url, 'https://cdn/done')
    assert.equal(firstSignal?.aborted, true)
    assert.equal(calls, 2)
  } finally { globalThis.fetch = real }
})

test('transient HTTP and malformed body recover without resubmission', async () => {
  const replies = [
    { status: 503, body: {} },
    { status: 200, body: null },
    { status: 429, body: {} },
    { status: 200, body: { status: 'completed', result_url: 'https://cdn/recovered' } },
  ]
  await withFetchStub((_url, init) => {
    assert.equal(init?.method ?? 'GET', 'GET')
    return replies.shift()!
  }, async () => {
    assert.equal((await pollPosbotStatus('key', 'transient', { baseMs: 0 })).url, 'https://cdn/recovered')
  })
})

test('default polling is not capped at 240 attempts', async () => {
  let attempts = 0
  await withFetchStub(() => ({ status: 200, body: ++attempts > 240
    ? { status: 'completed', result_url: 'https://cdn/long' }
    : { status: 'processing' } }), async () => {
    assert.equal((await pollPosbotStatus('key', 'long', { baseMs: 0, maxTotalMs: 10000 })).url, 'https://cdn/long')
    assert.equal(attempts, 241)
  })
})

test('only explicit failed status confirms job failure', async () => {
  for (const status of [401, 403, 404]) {
    await withFetchStub(() => ({ status, body: {} }), async () => {
      await assert.rejects(pollPosbotStatus('key', 'job'), PosbotMonitoringInterrupted)
    })
  }
  await withFetchStub(() => ({ status: 200, body: { status: 'failed', error: 'rejected' } }), async () => {
    await assert.rejects(pollPosbotStatus('key', 'job'), (err: unknown) => err instanceof PosbotJobFailed && err.jobCode === 'job')
  })
})

// ── Katalog ────────────────────────────────────────────────────────────────

test('katalog: 77 model terdaftar per kategori, id unik (sinkron LIVE 14 Nov 2026; lipsync_pro dihapus)', () => {
  assert.equal(listPosbotModelIds().length, 77)
  assert.equal(listPosbotModelIds().length, new Set(listPosbotModelIds()).size)
  assert.equal(posbotModelsByCategory('image').length, 23)
  assert.equal(posbotModelsByCategory('image_edit').length, 2)
  assert.equal(posbotModelsByCategory('video').length, 24)
  assert.equal(posbotModelsByCategory('lipsync').length, 2)
  assert.equal(posbotModelsByCategory('motion').length, 8)
  assert.equal(posbotModelsByCategory('upscale').length, 2)
  assert.equal(posbotModelsByCategory('r2v').length, 6)
  assert.equal(posbotModelsByCategory('tts', 'music').length, 10)
})

// Detail per model: setiap model wajib punya matriks mode, termasuk R2V & V2V
// yang sebelumnya tidak tercatat (Seedance 2.5 tanpa R2V, motion tanpa V2V).
test('matriks mode: setiap model punya detail mode; R2V/V2V/F2F terdaftar', () => {
  for (const id of listPosbotModelIds()) {
    const spec = getPosbotSpec(id)!
    assert.ok(spec.modes && spec.modes.length > 0, `${id} belum punya modes`)
  }
  assert.deepEqual(getPosbotSpec('s2_seedance_25_30s')?.modes, ['t2v', 'i2v', 'f2f'])
  assert.equal(getPosbotSpec('s2_seedance_25_30s')?.sendMode, true)
  assert.deepEqual(getPosbotSpec('seedance_25_30s_strict')?.modes, ['t2v', 'i2v'])
  assert.deepEqual(getPosbotSpec('seedance_20_15s')?.modes, ['t2v', 'i2v'])
  assert.deepEqual(getPosbotSpec('omni_flash_11_720p')?.modes, ['t2v', 'sfv', 'i2v', 'r2v'])
  assert.deepEqual(getPosbotSpec('omni_flash_12_1080p')?.modes, ['t2v', 'sfv', 'i2v', 'r2v'])
  assert.deepEqual(getPosbotSpec('grok_imagine_2_15s')?.modes, ['t2v', 'i2v'])
  assert.deepEqual(getPosbotSpec('motion_control_std')?.modes, ['v2v'])
  assert.deepEqual(getPosbotSpec('watermark_remover')?.modes, ['v2v'])
  assert.deepEqual(getPosbotSpec('upscale_2k_60fps')?.modes, ['v2v'])
  assert.deepEqual(getPosbotSpec('omni_flash_r2v')?.modes, ['r2v', 'v2v'])
  assert.deepEqual(getPosbotSpec('seedance_25_30s_r2v')?.modes, ['t2v', 'i2v', 'r2v'])
  assert.deepEqual(getPosbotSpec('seedance_25_30s_strict_r2v')?.modes, ['r2v'])
  assert.deepEqual(getPosbotSpec('wan3_hd_15s')?.modes, ['i2v'])
  assert.deepEqual(getPosbotSpec('wan3_hd_30s')?.modes, ['i2v'])
  assert.deepEqual(getPosbotSpec('suno_cover_v6')?.modes, ['music'])
  assert.deepEqual(getPosbotSpec('upscale_video')?.modes, ['v2v'])
  assert.deepEqual(getPosbotSpec('gpt_image_26_flare')?.modes, ['t2i', 'i2i'])
  assert.equal(getPosbotSpec('minimax_lipsync_pro'), undefined)
  assert.deepEqual(getPosbotSpec('wan_30_r2v')?.modes, ['r2v', 'v2v'])
  assert.deepEqual(getPosbotSpec('krea2_2k')?.modes, ['i2i'])
  assert.deepEqual(getPosbotSpec('nano_banana_2_4k')?.modes, ['t2i', 'i2i'])
  assert.deepEqual(getPosbotSpec('face_swap')?.modes, ['face_swap'])
  assert.deepEqual(getPosbotSpec('google_tts')?.modes, ['tts'])
  assert.deepEqual(getPosbotSpec('suno_v6')?.modes, ['music'])
  assert.equal(posbotModeSummary(getPosbotSpec('s2_seedance_25_30s')!), 'T2V · I2V · F2F')
  assert.equal(posbotModeSummary(getPosbotSpec('motion_control_std')!), 'V2V')
})

test('katalog: tarif Rupiah kunci sesuai dokumen developer', () => {
  assert.equal(getPosbotSpec('gpt_image_25')?.price, 350)
  assert.equal(getPosbotSpec('gpt_image_25')?.promptMax, 20000)
  assert.equal(getPosbotSpec('seedream_5_pro_2k')?.promptMax, 3000)
  assert.equal(getPosbotSpec('omni_flash_11_720p')?.price, 1000)
  assert.equal(getPosbotSpec('kling_30_pro')?.price, 3500)
  assert.equal(getPosbotSpec('s2_seedance_25_30s')?.price, 6000)
  assert.equal(getPosbotSpec('seedance_25_30s_r2v')?.price, 6000)
  assert.equal(getPosbotSpec('seedance_25_30s_strict_r2v')?.price, 6000)
  assert.equal(getPosbotSpec('wan_remix_720p')?.price, 2500)
  assert.equal(getPosbotSpec('minimax_h3')?.price, 2500)
  assert.equal(getPosbotSpec('suno_cover_v6')?.price, 500)
  assert.equal(getPosbotSpec('gpt_image_2_high'), undefined)
  assert.equal(getPosbotSpec('google_tts')?.price, 500)
  assert.equal(getPosbotSpec('nano_banana_2_4k')?.promptMax, 2000)
  assert.equal(getPosbotSpec('nano_banana_21_4k')?.promptMax, 20000)
  assert.equal(getPosbotSpec('model_ngawur'), undefined)
  assert.equal(formatPosbotRupiah(6000), `Rp ${(6000).toLocaleString('id-ID')}`)
})

// Kontrak klien↔server: potongan saldo server (getPosbotCharge, shared/pricing)
// harus SAMA persis dengan harga yang ditampilkan katalog klien. Kalau salah
// satu diedit tanpa yang lain, member melihat tarif yang tidak benar-benar
// dipotong server — saldo PosBot kini dompet member, jadi angka wajib cocok.
test('kontrak: harga katalog klien == tarif potongan server (getPosbotCharge)', () => {
  for (const [key, spec] of Object.entries(POSBOT_MODELS)) {
    assert.equal(spec.id, key, `POSBOT_MODELS[${key}] punya id beda dari key`)
    assert.equal(getPosbotCharge(spec.id), spec.price, `${spec.id}: server tagih ${getPosbotCharge(spec.id)} tapi katalog ${spec.price}`)
    // Relay mengirim 'pb:<id>'; prefix wajib dinetralkan sebelum lookup.
    assert.equal(getPosbotCharge(`pb:${spec.id}`), spec.price, `pb:${spec.id} prefix tidak dinormalkan`)
    assert.ok(Number.isInteger(spec.price) && spec.price > 0, `${spec.id} tarif harus integer > 0`)
  }
  // Id tak dikenal jatuh ke default (bukan 0/NaN) supaya generate tak gratis.
  assert.equal(getPosbotCharge('model_ngawur'), POSBOT_DEFAULT_CHARGE)
  assert.equal(getPosbotCharge(), POSBOT_DEFAULT_CHARGE)
})

// ── buildPosbotPayload: video ──────────────────────────────────────────────

test('payload: durasi tak didukung model yang menerima duration ditolak, bukan dibuang diam-diam', () => {
  const spec = getPosbotSpec('kling_30_std')! // motionSpec sendDuration, durations [10,15,30]
  assert.equal(spec.sendDuration, true)
  assert.throws(
    () => buildPosbotPayload(spec, { imageUrl: 'i', videoUrl: 'v', duration: 25 }),
    /hanya mendukung durasi 10\/15\/30 detik \(dipilih: 25 detik\)/,
  )
  assert.equal(buildPosbotPayload(spec, { imageUrl: 'i', videoUrl: 'v', duration: 30 }).duration, 30)
  // Model dengan durasi tetap (sendDuration false) tetap boleh diberi durasi
  // informasi dari halaman tanpa dikirim ke upstream.
  const tetap = getPosbotSpec('omni_flash_i2v')!
  assert.equal(buildPosbotPayload(tetap, { imageUrl: 'a', prompt: 'x', duration: 99 }).duration, undefined)
})

test('chip durasi halaman PSbot = durasi & tarif spesifikasi model (satu sumber)', async () => {
  const { PROVIDER_MODELS, QUALITY_OPTIONS } = await import('../src/pages/image-to-video/constants.ts')
  for (const m of PROVIDER_MODELS.posbot) {
    const spec = POSBOT_MODELS[m.apiModel || '']!
    assert.ok(spec, `${m.value}: spec harus ada`)
    const opts = QUALITY_OPTIONS.posbot[m.value] || []
    assert.deepEqual(opts.map((q) => q.duration), spec.durations, `${m.value}: chip durasi = spec`)
    for (const q of opts) assert.equal(q.cr, spec.price, `${m.value}: tarif chip = harga spec`)
  }
})

test('payload i2v: gambar + prompt, aspek di luar daftar diabaikan', () => {
  const spec = getPosbotSpec('omni_flash_i2v')!
  const body = buildPosbotPayload(spec, { imageUrl: 'https://x/a.jpg', prompt: 'kamera maju', aspectRatio: '1:1' })
  assert.deepEqual(body, {
    model: 'omni_flash_i2v',
    notify_telegram: false,
    prompt: 'kamera maju',
    image_url: 'https://x/a.jpg',
    aspect_ratio: '1:1',
  })
  assert.equal(buildPosbotPayload(spec, { imageUrl: 'a', prompt: 'x', aspectRatio: '4:3' }).aspect_ratio, undefined)
  assert.throws(() => buildPosbotPayload(spec, { prompt: 'x' }), /tepat 1 gambar/)
})

test('payload t2v: gambar ditolak; prompt tetap wajib', () => {
  const spec = getPosbotSpec('omni_flash_t2v')!
  assert.throws(
    () => buildPosbotPayload(spec, { imageUrl: 'a', prompt: 'x' }),
    /tidak menerima gambar/,
  )
  assert.throws(() => buildPosbotPayload(spec, { prompt: '  ' }), /Prompt wajib/)
})

test('payload mode Omni Flash 1.1: sfv butuh 1 gambar, r2v butuh video, t2v bebas gambar', () => {
  const spec = getPosbotSpec('omni_flash_11_720p')!
  assert.throws(() => buildPosbotPayload(spec, { prompt: 'x', mode: 'sfv' }), /tepat 1 gambar/)
  assert.throws(() => buildPosbotPayload(spec, { prompt: 'x', mode: 'r2v', imageUrl: 'a' }), /video referensi/)
  assert.throws(() => buildPosbotPayload(spec, { prompt: 'x', mode: 'nope' }), /Mode nope/)
  const t2v = buildPosbotPayload(spec, { prompt: 'x', mode: 't2v' })
  assert.equal(t2v.mode, 't2v')
  assert.equal(t2v.image_url, undefined)
  assert.equal(t2v.aspect_ratio, undefined)
})

test('payload tanpa aspect_ratio: Wan 3.0 HD mengabaikan rasio', () => {
  const spec = getPosbotSpec('wan_30_hd')!
  const body = buildPosbotPayload(spec, { imageUrl: 'a', prompt: 'ombak', aspectRatio: '9:16' })
  assert.equal(body.aspect_ratio, undefined)
})

test('payload prompt dibatasi per model; Seedance T2V minimal 3 karakter', () => {
  const seedream = getPosbotSpec('seedream_45')!
  assert.throws(() => buildPosbotPayload(seedream, { prompt: 'x'.repeat(2001) }), /maksimal 2000/)
  const gpt = getPosbotSpec('gpt_image_25')!
  const long = buildPosbotPayload(gpt, { prompt: 'x'.repeat(5000) })
  assert.equal(String(long.prompt).length, 5000)
  const seedance = getPosbotSpec('s2_seedance_25_30s')!
  assert.throws(() => buildPosbotPayload(seedance, { prompt: 'ab', mode: 't2v' }), /minimal 3/)
})

// ── matriks mode: V2V, F2F, R2V, multi-gambar ──────────────────────────────

test('v2v: upscale hanya video, mode internal tidak dikirim ke upstream', () => {
  const spec = getPosbotSpec('upscale_2k_60fps')!
  assert.throws(() => buildPosbotPayload(spec, { videoUrl: '' }), /video referensi/)
  const body = buildPosbotPayload(spec, { videoUrl: 'in.mp4', mode: 'v2v' })
  assert.equal(body.video_url, 'in.mp4')
  assert.equal(body.mode, undefined)
  assert.throws(() => buildPosbotPayload(spec, { videoUrl: 'in.mp4', imageUrl: 'x' }), /tidak menerima gambar/)
})

test('mode hanya dikirim bila model mendukung parameter mode upstream', () => {
  const seeded = buildPosbotPayload(getPosbotSpec('s2_seedance_25_30s')!, {
    prompt: 'abc', mode: 'i2v', imageUrl: 'a',
  })
  assert.equal(seeded.mode, 'i2v')
  const grok = buildPosbotPayload(getPosbotSpec('grok_imagine_2_15s')!, {
    prompt: 'gerak', mode: 'i2v', imageUrl: 'a',
  })
  assert.equal(grok.mode, undefined)
})

test('f2f: butuh 1-2 gambar, menolak video', () => {
  const spec = getPosbotSpec('s2_seedance_25_30s')!
  assert.throws(() => buildPosbotPayload(spec, { prompt: 'abc', mode: 'f2f' }), /f2f.*gambar/)
  assert.throws(() => buildPosbotPayload(spec, { prompt: 'abc', mode: 'f2f', videoUrl: 'v' }), /tidak menerima video/)
  const two = buildPosbotPayload(spec, { prompt: 'abc', mode: 'f2f', imageUrls: ['a', 'b'] })
  assert.equal(two.mode, 'f2f')
  assert.equal((two.image_urls as string[]).length, 2)
})

test('betagrok: 1-4 gambar referensi (bukan tepat 1)', () => {
  const spec = getPosbotSpec('betagrok_15s')!
  assert.throws(() => buildPosbotPayload(spec, { prompt: 'x' }), /menerima 1-4 gambar/)
  const body = buildPosbotPayload(spec, { prompt: 'x', imageUrls: ['1', '2', '3', '4'] })
  assert.equal((body.image_urls as string[]).length, 4)
})

test('r2v: video & gambar pendamping opsional untuk Seedance, maks 1 pendamping di Omni', () => {
  const seedance = buildPosbotPayload(getPosbotSpec('seedance_25_30s_r2v')!, { prompt: 'gerak sinematik' })
  assert.equal(seedance.video_url, undefined)
  assert.equal(seedance.image_url, undefined)

  const omni = getPosbotSpec('omni_flash_11_720p')!
  assert.throws(
    () => buildPosbotPayload(omni, { prompt: 'x', mode: 'r2v', videoUrl: 'v', imageUrls: ['a', 'b'] }),
    /maksimal 1 gambar pendamping/,
  )
  const body = buildPosbotPayload(omni, { prompt: 'x', mode: 'r2v', videoUrl: 'v', imageUrl: 'a' })
  assert.equal(body.mode, 'r2v')
  assert.equal(body.video_url, 'v')
  assert.equal(body.image_url, 'a')
})

// ── buildPosbotPayload: motion & lipsync ───────────────────────────────────

test('motion: butuh gambar + video, prompt opsional, negative prompt diteruskan', () => {
  const spec = getPosbotSpec('motion_control_std')!
  const body = buildPosbotPayload(spec, {
    imageUrl: 'img.jpg',
    videoUrl: 'moves.mp4',
    prompt: 'ikuti gerakan',
    negativePrompt: 'blur',
    aspectRatio: '9:16',
  })
  assert.deepEqual(body, {
    model: 'motion_control_std',
    notify_telegram: false,
    prompt: 'ikuti gerakan',
    image_url: 'img.jpg',
    video_url: 'moves.mp4',
    negative_prompt: 'blur',
  })
  assert.throws(() => buildPosbotPayload(spec, { imageUrl: 'img', prompt: '' }), /video referensi/)
  assert.throws(() => buildPosbotPayload(spec, { videoUrl: 'v' }), /tepat 1 gambar/)
  assert.equal('prompt' in buildPosbotPayload(spec, { imageUrl: 'i', videoUrl: 'v' }), false)
})

test('motion Kling 3.0: duration divalidasi terhadap pilihan model', () => {
  const spec = getPosbotSpec('kling_30_std')!
  assert.equal(buildPosbotPayload(spec, { imageUrl: 'i', videoUrl: 'v', duration: 30 }).duration, 30)
  assert.throws(
    () => buildPosbotPayload(spec, { imageUrl: 'i', videoUrl: 'v', duration: 25 }),
    /hanya mendukung durasi/,
  )
  const beta = getPosbotSpec('betamotion_hd')!
  assert.equal(buildPosbotPayload(beta, { imageUrl: 'i', videoUrl: 'v', duration: 30 }).duration, undefined)
})

test('lipsync: audio wajib; video tidak diterima', () => {
  const spec = getPosbotSpec('minimax_lipsync')!
  assert.throws(() => buildPosbotPayload(spec, { imageUrl: 'face.jpg' }), /file audio/)
  const body = buildPosbotPayload(spec, { imageUrl: 'face.jpg', audioUrl: 'voice.mp3' })
  assert.deepEqual(body, { model: 'minimax_lipsync', notify_telegram: false, image_url: 'face.jpg', audio_url: 'voice.mp3' })
  assert.throws(
    () => buildPosbotPayload(spec, { imageUrl: 'f', audioUrl: 'a', videoUrl: 'v' }),
    /tidak menerima video/,
  )
})

// ── buildPosbotPayload: image edit, music, tts ─────────────────────────────

test('face_swap: wajib gambar target + gambar wajah sumber', () => {
  const spec = getPosbotSpec('face_swap')!
  assert.throws(() => buildPosbotPayload(spec, { imageUrl: 'target.jpg' }), /gambar wajah sumber/)
  const body = buildPosbotPayload(spec, { imageUrl: 'target.jpg', swapImage: 'face.jpg' })
  assert.equal(body.image_url, 'target.jpg')
  assert.equal(body.swap_image, 'face.jpg')
  assert.throws(() => buildPosbotPayload(getPosbotSpec('upscale_4k')!, { imageUrl: 'i', swapImage: 's' }), /tidak menerima parameter swap/)
})

test('music: prompt + lirik + instrumental; gambar tidak diterima', () => {
  const spec = getPosbotSpec('suno_v6')!
  const body = buildPosbotPayload(spec, {
    prompt: 'pop akustik hangat',
    lyrics: '[Verse 1]\nhalo',
    instrumental: false,
  })
  assert.deepEqual(body, {
    model: 'suno_v6',
    notify_telegram: false,
    prompt: 'pop akustik hangat',
    lyrics: '[Verse 1]\nhalo',
    instrumental: false,
  })
  assert.throws(() => buildPosbotPayload(spec, { prompt: 'x', imageUrl: 'i' }), /tidak menerima gambar/)
  assert.throws(() => buildPosbotPayload(spec, { prompt: '' }), /Prompt wajib/)
})

test('tts: voice diteruskan; model musik tanpa lirik tidak mengirim lyrics', () => {
  const tts = buildPosbotPayload(getPosbotSpec('google_tts')!, { prompt: 'selamat pagi', voice: 'id-ID-Wavenet-B' })
  assert.equal(tts.voice, 'id-ID-Wavenet-B')
  const lyria = buildPosbotPayload(getPosbotSpec('lyria_35')!, { prompt: 'ambient', lyrics: 'abaikan', instrumental: true })
  assert.equal(lyria.lyrics, undefined)
  assert.equal(lyria.instrumental, undefined)
})

test('fps: upscale_video hanya menerima 60 atau 30; fps lain ditolak', () => {
  const spec = getPosbotSpec('upscale_video')!
  assert.equal(buildPosbotPayload(spec, { videoUrl: 'in.mp4', fps: 30 }).fps, 30)
  assert.equal(buildPosbotPayload(spec, { videoUrl: 'in.mp4' }).fps, undefined)
  assert.equal(buildPosbotPayload(getPosbotSpec('upscale_2k_60fps')!, { videoUrl: 'in.mp4', fps: 60 }).fps, 60)
  assert.throws(() => buildPosbotPayload(spec, { videoUrl: 'in.mp4', fps: 24 }), /fps/)
})

test('suno cover v6: audio wajib; style/title/instrumental diteruskan; prompt opsional', () => {
  const spec = getPosbotSpec('suno_cover_v6')!
  assert.throws(() => buildPosbotPayload(spec, {}), /file audio/)
  const body = buildPosbotPayload(spec, { audioUrl: 'src.mp3', style: 'city pop', title: 'Lagu Baru', instrumental: true })
  assert.equal(body.audio_url, 'src.mp3')
  assert.equal(body.style, 'city pop')
  assert.equal(body.title, 'Lagu Baru')
  assert.equal(body.instrumental, true)
  assert.equal(body.prompt, undefined)
  assert.equal(body.lyrics, undefined)
})

// ── submit ─────────────────────────────────────────────────────────────────

test('submit: job_code diekstrak dari respons datar & bersarang', async () => {
  await withFetchStub(
    (url, init) => {
      assert.match(url, /\/api\/public\/posbot\?path=generate$/)
      assert.equal(init?.method, 'POST')
      assert.equal(((init?.headers ?? {}) as Record<string, string>).Authorization, 'Bearer pb_live_test1234')
      return { status: 200, body: { success: true, job_code: 'job_abc123' } }
    },
    async () => {
      const id = await submitPosbotGeneration('pb_live_test1234', { model: 'gpt_image_25', prompt: 'x' })
      assert.equal(id, 'job_abc123')
    },
  )
  await withFetchStub(
    () => ({ status: 200, body: { success: true, data: { job_code: 'job_nested' } } }),
    async () => {
      assert.equal(await submitPosbotGeneration('pb_live_test1234', { model: 'x' }), 'job_nested')
    },
  )
})

test('submit: success:false dan respons tanpa job_code ditolak', async () => {
  await withFetchStub(
    () => ({ status: 400, body: { success: false, error: { code: 'prompt_too_long', message: 'Prompt terlalu panjang' } } }),
    async () => {
      await assert.rejects(
        submitPosbotGeneration('pb_live_test1234', { model: 'x' }),
        /prompt_too_long.*Prompt terlalu panjang/,
      )
    },
  )
  await withFetchStub(
    () => ({ status: 200, body: { success: true } }),
    async () => {
      await assert.rejects(submitPosbotGeneration('pb_live_test1234', { model: 'x' }), /tanpa job_code/)
    },
  )
})

// ── poll & balance ─────────────────────────────────────────────────────────

test('poll: completed di tick pertama → result_url', async () => {
  await withFetchStub(
    (url) => {
      assert.match(url, /path=status\/job_abc123$/)
      return { status: 200, body: { success: true, status: 'completed', progress: 100, result_url: 'https://cdn.posbot/x.mp4' } }
    },
    async () => {
      const out = await pollPosbotStatus('pb_live_test1234', 'job_abc123')
      assert.equal(out.url, 'https://cdn.posbot/x.mp4')
    },
  )
})

test('poll: failed → confirmed failure with upstream error', async () => {
  await withFetchStub(
    () => ({ status: 200, body: { success: true, status: 'failed', error: 'engine error' } }),
    async () => {
      await assert.rejects(pollPosbotStatus('pb_live_test1234', 'job_x'), /job gagal: engine error/)
    },
  )
})

test('balance: saldo_generate dibaca sebagai angka Rupiah', async () => {
  await withFetchStub(
    (url) => {
      assert.match(url, /path=balance$/)
      return { status: 200, body: { success: true, user_id: 7, saldo_generate: 12500, currency: 'IDR' } }
    },
    async () => {
      const out = await fetchPosbotBalance('pb_live_test1234')
      assert.equal(out.ok, true)
      assert.equal(out.balance, 12500)
      assert.equal(out.currency, 'IDR')
    },
  )
  await withFetchStub(
    () => ({ status: 401, body: { success: false, error: 'Invalid API key' } }),
    async () => {
      const out = await fetchPosbotBalance('pb_bad')
      assert.equal(out.ok, false)
      assert.match(String(out.error), /Invalid API key/)
    },
  )
})

// ── kunci ──────────────────────────────────────────────────────────────────

test('kunci: prefix Bearer dibuang; format pb_ divalidasi', () => {
  assert.equal(normalizePosbotKey('  Bearer pb_live_abc12345 '), 'pb_live_abc12345')
  assert.equal(isValidPosbotKey('pb_live_abc12345'), true)
  assert.equal(isValidPosbotKey('Bearer pb_live_abc12345'), true)
  assert.equal(isValidPosbotKey('pb_short'), false)
  assert.equal(isValidPosbotKey('sk-other'), false)
})
