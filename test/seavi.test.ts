// Tes lib Seavi — murni dengan fetch stub (tanpa jaringan).
// Kontrak upstream terverifikasi via probe nyata: POST /generate → 202 {id,...},
// GET /generate/{id}/status → {status, progress, result:{url,format}}.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildSeaviPayload,
  generateSeaviImage,
  getSeaviSpec,
  pollSeaviStatus,
  seaviDurationOptions,
  SEAVI_IMAGE_MODELS,
  SEAVI_MODELS,
  submitSeaviGeneration,
} from '../src/lib/seavi.js'

type SeaviStubRes = { status: number; body: unknown }

function withFetchStub<T>(impl: (url: string, init?: RequestInit) => SeaviStubRes | Promise<SeaviStubRes>, fn: () => Promise<T>): Promise<T> {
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

// ── Spesifikasi model ────────────────────────────────────────────────────────

test('SEAVI_MODELS: 17 model video/motion aktif (katalog 11 Des 2026) dan spec kunci tersedia', () => {
  assert.equal(Object.keys(SEAVI_MODELS).length, 18)
  assert.ok(getSeaviSpec('seedance2_multi_s15'))
  assert.ok(getSeaviSpec('motion_control_v3_server19_15dtk'))
  assert.ok(getSeaviSpec('sora2_server10'))
  // Katalog 11 Des 2026: seedance25_server10 muncul lagi di /v1/models.
  // Server 16 & Server 23 MC serta Seedance 2.5 Server 19 tetap absen.
  assert.equal(getSeaviSpec('motion_control_v3_server16'), undefined)
  assert.equal(getSeaviSpec('motion_control_v3_server23_15dtk'), undefined)
  assert.equal(getSeaviSpec('seedance25_server19'), undefined)
  assert.equal(getSeaviSpec('seedance25_server10')?.tokens, 2)
  assert.equal(getSeaviSpec('happyhorse11_server23'), undefined)
  // Seedance 2 Omni pindah ke Server 10 (2 token, dashboard 20 Des 2026);
  // sd2_omni_s15 & kling4_server19 sudah tidak aktif dan dicabut.
  assert.equal(getSeaviSpec('sd2_omni_s15'), undefined)
  assert.equal(getSeaviSpec('kling4_server19'), undefined)
  assert.deepEqual(getSeaviSpec('seedance2_omni_server10')?.durations, [5, 10, 15])
  assert.deepEqual(getSeaviSpec('seedance2_mini_omni_server23')?.durations, [5, 10, 15])
  assert.equal(getSeaviSpec('seedance2_omni_server10')?.tokens, 2)
  // Docs resmi 20 Des 2026: HappyWan s/d 45 detik, Wan Prime s/d 30 detik.
  assert.deepEqual(getSeaviSpec('happywan_server19')?.durations, [5, 10, 15, 25, 30, 40, 45])
  assert.equal(getSeaviSpec('gemini_omni_12_server10')?.tokens, 2)
  assert.deepEqual(getSeaviSpec('wan30_prime_server19')?.durations, [5, 10, 15, 30])
  assert.deepEqual(getSeaviSpec('seedance25_server10')?.durations, [5, 10, 15, 25, 30])
  assert.deepEqual(getSeaviSpec('grok_imagine_s15')?.durations, [5, 10, 15])
  // Model baru: Kling 2.5 Turbo — i2v, 5/10 detik, hanya 1 token.
  const turbo = getSeaviSpec('kling25_turbo_server23')
  assert.ok(turbo)
  assert.equal(turbo?.tokens, 1)
  assert.deepEqual(turbo?.durations, [5, 10])
  assert.deepEqual(turbo?.aspects, [])
  assert.deepEqual(getSeaviSpec('wan30_omni_server23')?.durations, [5, 10])
  assert.equal(getSeaviSpec('wan30_omni_server23')?.tokens, 1)
  assert.equal(getSeaviSpec('happywan_server19')?.tokens, 2)
  assert.equal(getSeaviSpec('wan30_prime_server19')?.tokens, 2)
  assert.equal(getSeaviSpec('gemini_omni_server19')?.tokens, 2)
  assert.equal(getSeaviSpec('wan30_server19')?.tokens, 2)
  assert.equal(getSeaviSpec('motion_control_v3_server10_30dtk')?.tokens, 2)
  assert.equal(getSeaviSpec('wan3_server23')?.tokens, 2)
  assert.equal(getSeaviSpec('veo31_s9'), undefined)
  assert.equal(getSeaviSpec('model_ngawur'), undefined)
})

// ── buildSeaviPayload: image modes ──────────────────────────────────────────

test('payload i2v: 1 gambar → image_url + params lengkap', () => {
  const spec = getSeaviSpec('kling3_server10')!
  const p = buildSeaviPayload(spec, {
    imageUrls: ['https://x/cat.png'],
    prompt: 'zoom lambat',
    aspectRatio: '9:16',
    duration: 10,
  })
  assert.deepEqual(p, {
    model: 'kling3_server10',
    input: { image_url: 'https://x/cat.png' },
    params: { prompt: 'zoom lambat', aspect_ratio: '9:16', duration: 10 },
  })
})

test('payload i2v: durasi di luar kapasitas model ditolak, bukan dibuang diam-diam', () => {
  const spec = getSeaviSpec('kling3_server10')! // durasi [6, 10]
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['a'], prompt: 'x', duration: 15 }),
    /hanya mendukung durasi 6\/10 detik \(dipilih: 15 detik\)/,
  )
  const p = buildSeaviPayload(spec, { imageUrls: ['a'], prompt: 'x', duration: 6 })
  assert.equal(p.params.duration, 6)
  // Model tanpa batas durasi tetap boleh mengirim durasi apa pun (upstream
  // yang memutuskan); model dengan daftar durasi dan tanpa durasi terkirim
  // tetap jalan dengan default upstream.
  const tanpaDurasi = buildSeaviPayload(spec, { imageUrls: ['a'], prompt: 'x' })
  assert.equal((tanpaDurasi.params as any).duration, undefined)
})

test('seaviDurationOptions: chip durasi diturunkan persis dari spec model', () => {
  for (const id of Object.keys(SEAVI_MODELS)) {
    const spec = SEAVI_MODELS[id]!
    assert.deepEqual(
      seaviDurationOptions(spec).map((q) => q.duration),
      spec.durations ?? [],
      `${id}: chip durasi harus sama dengan spec`,
    )
    for (const q of seaviDurationOptions(spec)) assert.equal(q.cr, spec.tokens)
  }
})

test('payload i2v: gambar 0 atau 2 ditolak', () => {
  const spec = getSeaviSpec('kling3_server10')!
  assert.throws(() => buildSeaviPayload(spec, { imageUrls: [], prompt: 'x' }), /tepat 1 gambar/)
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['a', 'b'], prompt: 'x' }),
    /tepat 1 gambar/,
  )
})

test('payload multi: seedance2_multi_s15 menerima 1-2 gambar (docs resmi) → image_urls', () => {
  const spec = getSeaviSpec('seedance2_multi_s15')!
  const p = buildSeaviPayload(spec, { imageUrls: ['a', 'b'], prompt: 'x' })
  assert.deepEqual(p.input, { image_urls: ['a', 'b'] })
  assert.throws(() => buildSeaviPayload(spec, { imageUrls: [], prompt: 'x' }), /menerima|butuh/)
  assert.throws(() => buildSeaviPayload(spec, { imageUrls: ['1', '2', '3'], prompt: 'x' }), /menerima 1-2 gambar/)
})

// Sora 2 upstream MENOLAK t2v ("Missing required input: image_url") DAN
// aspect_ratio ("Unsupported parameter: aspect_ratio") — 422, terverifikasi
// 17 Okt 2026. Wajib i2v, field image_url tunggal, params tanpa aspect_ratio.
test('payload sora2: 1 gambar wajib → image_url, tanpa aspect_ratio', () => {
  const spec = getSeaviSpec('sora2_server10')!
  const p = buildSeaviPayload(spec, { imageUrls: ['https://x/f.jpg'], prompt: 'animasikan', duration: 10 })
  assert.equal(p.model, 'sora2_server10')
  assert.deepEqual(p.input, { image_url: 'https://x/f.jpg' })
  assert.deepEqual(p.params, { prompt: 'animasikan', duration: 10 })
  assert.throws(() => buildSeaviPayload(spec, { prompt: 'tanpa gambar' }), /tepat 1 gambar/)
})

// Seedance 2 Omni (seedance2_omni_server10) menerima gambar 1-9 + video opsional (maks 1) + audio.
test('payload multimodal: seedance2_omni_server10 gambar 1-9 + video 0-1', () => {
  const spec = getSeaviSpec('seedance2_omni_server10')!
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['a'], videoUrls: ['v1', 'v2'], prompt: 'x' }),
    /maksimal 1 video/,
  )
  assert.throws(() => buildSeaviPayload(spec, { prompt: 'hanya prompt' }), /menerima 1-9 gambar/)
  const withVideo = buildSeaviPayload(spec, { imageUrls: ['a'], videoUrls: ['v1'], prompt: 'x' })
  assert.deepEqual(withVideo.input, { image_urls: ['a'], video_urls: ['v1'] })
})

// ── buildSeaviPayload: motion control ───────────────────────────────────────

// Upstream 5 Nov 2026: kedua model Motion Control punya supported_params KOSONG.
// Mengirim prompt berbalas 422 "Unsupported parameter: prompt", jadi prompt yang
// diketik member harus diabaikan, bukan diteruskan.
test('payload MC: butuh gambar + video, prompt & aspek & durasi diabaikan', () => {
  const spec = getSeaviSpec('motion_control_v3_server19_15dtk')!
  const p = buildSeaviPayload(spec, {
    imageUrls: ['img'],
    videoUrls: ['vid'],
    prompt: 'follow moves',
    aspectRatio: '9:16',
    duration: 10,
  })
  assert.deepEqual(p.input, { image_url: 'img', video_url: 'vid' })
  assert.deepEqual(p.params, {})
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['img'], prompt: '' }),
    /tepat 1 video referensi/,
  )
  assert.throws(
    () => buildSeaviPayload(spec, { videoUrls: ['vid'], prompt: '' }),
    /tepat 1 gambar/,
  )
})

// ── buildSeaviPayload: prompt & audio ───────────────────────────────────────

test('prompt wajib ditolak bila kosong; panjang dibatasi', () => {
  const spec = getSeaviSpec('kling3_server10')!
  assert.throws(() => buildSeaviPayload(spec, { imageUrls: ['i'], prompt: '   ' }), /Prompt wajib/)
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['i'], prompt: 'x'.repeat(2001) }),
    /maksimal 2000/,
  )
})

test('audio ditolak di model tanpa audio; diterima di model ber-audio', () => {
  assert.throws(
    () => buildSeaviPayload(getSeaviSpec('kling3_server10')!, { imageUrls: ['i'], prompt: 'x', audioUrl: 'a.mp3' }),
    /tidak menerima audio/,
  )
  const ok = buildSeaviPayload(getSeaviSpec('wan30_server19')!, {
    imageUrls: ['i'],
    prompt: 'x',
    audioUrl: 'a.mp3',
    duration: 15,
  })
  assert.equal(ok.input.audio_url, 'a.mp3')
  assert.equal(ok.params.duration, 15)
})

test('MC tanpa prompt: prompt kosong tidak error (promptRequired=false)', () => {
  const spec = getSeaviSpec('motion_control_v3_server10_30dtk')!
  const p = buildSeaviPayload(spec, { imageUrls: ['i'], videoUrls: ['v'] })
  assert.deepEqual(p.params, {})
})

// ── submitSeaviGeneration ───────────────────────────────────────────────────

test('submit: 202 → id diekstrak; 401 → error kode UNAUTHORIZED', async () => {
  await withFetchStub(
    () => ({ status: 202, body: { id: 'req_abc123', status: 'queued', token_cost: 1 } }),
    async () => {
      const id = await submitSeaviGeneration('sea-key', {
        model: 'kling3_server10',
        input: { image_url: 'x' },
        params: { prompt: 'p' },
      })
      assert.equal(id, 'req_abc123')
    },
  )
  await withFetchStub(
    () => ({ status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'The API key is missing or invalid.' } } }),
    async () => {
      await assert.rejects(
        submitSeaviGeneration('sea-bad', { model: 'kling3_server10', input: {}, params: {} }),
        /UNAUTHORIZED/,
      )
    },
  )
})

// ── pollSeaviStatus ─────────────────────────────────────────────────────────

test('poll: processing → completed mengembalikan URL hasil', async () => {
  let n = 0
  const out = await withFetchStub(
    () => {
      n++
      if (n < 3) return { status: 200, body: { id: 'r1', status: 'processing', progress: 40 } }
      return {
        status: 200,
        body: {
          id: 'r1',
          status: 'completed',
          progress: 100,
          result: { url: 'https://cdn.seavilabs.site/x.mp4', format: 'mp4' },
        },
      }
    },
    () =>
      pollSeaviStatus('sea-key', 'r1', {
        onStatus: () => {}, // sleep dipanggil via await — stub membuat loop cepat karena status jadi completed
      }),
  )
  assert.equal(out.url, 'https://cdn.seavilabs.site/x.mp4')
  assert.equal(out.format, 'mp4')
})

test('poll: failed → error dengan kode + info refund', async () => {
  await withFetchStub(
    () => ({
      status: 200,
      body: { id: 'r2', status: 'failed', error: { code: 'CONTENT_SAFETY_REJECTED', message: 'ganti media' } },
    }),
    async () => {
      await assert.rejects(
        pollSeaviStatus('sea-key', 'r2'),
        /content safety|direfund/i,
      )
    },
  )
})

test('poll: HTTP 5xx sementara dilompati, bukan gagal permanen', async () => {
  let n = 0
  const out = await withFetchStub(
    () => {
      n++
      if (n < 2) return { status: 502, body: { ok: false, error: 'boom' } }
      return {
        status: 200,
        body: { id: 'r3', status: 'completed', result: { url: 'https://cdn/x.mp4', format: 'mp4' } },
      }
    },
    () => pollSeaviStatus('sea-key', 'r3'),
  )
  assert.equal(out.url, 'https://cdn/x.mp4')
})


// ── Image models & upscaler ─────────────────────────────────────────────────

test('SEAVI_IMAGE_MODELS: 7 model image aktif (katalog 22 Nov 2026); tiap model wajib 1 gambar sumber', () => {
  assert.equal(Object.keys(SEAVI_IMAGE_MODELS).length, 7)
  // Katalog 22 Nov 2026: 7 model image, semuanya 1 token. Model lama
  // (nano_banana, GPT Image 2.5, MAI Image) sudah dicabut upstream.
  for (const id of [
    'gpt_image_2_server15',
    'nano_banana_2_lite_server15',
    'nano_banana_2_server15',
    'nano_banana_pro_server15',
    'seedream_4_server15',
    'seedream_4_5_server15',
    'seavi_image_server15',
  ]) {
    const spec = SEAVI_IMAGE_MODELS[id]
    assert.ok(spec, `${id} harus ada di katalog`)
    assert.equal(spec.tokens, 1)
    assert.equal(spec.imageMin, 1)
  }
  // Model lama sudah tidak aktif di dashboard Seavi.
  assert.equal(SEAVI_IMAGE_MODELS['nano_banana'], undefined)
  assert.equal(SEAVI_IMAGE_MODELS['gpt_image_2_5_flare'], undefined)
  assert.equal(SEAVI_IMAGE_MODELS['mai_image_2_6'], undefined)
  assert.equal(SEAVI_IMAGE_MODELS['gpt_image2_s9'], undefined)
  assert.equal(SEAVI_IMAGE_MODELS['seedream5_s9'], undefined)
  // linocut_image_edit_qwen_server15 dipensiunkan upstream (404 MODEL_NOT_FOUND).
  assert.equal(SEAVI_IMAGE_MODELS['linocut_image_edit_qwen_server15'], undefined)
  const spec = SEAVI_IMAGE_MODELS['gpt_image_2_server15']
  assert.throws(() => buildSeaviPayload(spec, { prompt: 'sunset indah' }), /menerima 1-5 gambar/)
  const p = buildSeaviPayload(spec, { imageUrls: ['a.png'], prompt: 'sunset indah', aspectRatio: '16:9' })
  assert.deepEqual(p.input, { image_urls: ['a.png'] })
  assert.equal(p.params.aspect_ratio, '16:9')
})

// Daftar rasio tiap model image mengikuti upstream 5 Nov 2026 dan tidak sama
// antar model: Lite punya 8:1, Nano Banana 2 berhenti di 21:9, Seavi Image
// berhenti di 3:4, GPT Image 2 menerima ukuran piksel.
test('image model: daftar aspek per model; di luar daftar diabaikan; prompt wajib', () => {
  const n2 = SEAVI_IMAGE_MODELS['nano_banana_2_server15']
  assert.equal(buildSeaviPayload(n2, { imageUrls: ['a.png'], prompt: 'x', aspectRatio: '21:9' }).params.aspect_ratio, '21:9')
  assert.equal(buildSeaviPayload(n2, { imageUrls: ['a.png'], prompt: 'x', aspectRatio: '8:1' }).params.aspect_ratio, undefined)

  const lite = SEAVI_IMAGE_MODELS['nano_banana_2_lite_server15']
  assert.equal(buildSeaviPayload(lite, { imageUrls: ['a.png'], prompt: 'x', aspectRatio: '8:1' }).params.aspect_ratio, '8:1')

  const seaviImg = SEAVI_IMAGE_MODELS['seavi_image_server15']
  assert.equal(buildSeaviPayload(seaviImg, { imageUrls: ['a.png'], prompt: 'x', aspectRatio: '21:9' }).params.aspect_ratio, undefined)

  // GPT Image 2 menerima ukuran piksel eksplisit (sampai 4K).
  const gpt = SEAVI_IMAGE_MODELS['gpt_image_2_server15']
  assert.equal(buildSeaviPayload(gpt, { imageUrls: ['a.png'], prompt: 'x', aspectRatio: '3840x2160' }).params.aspect_ratio, '3840x2160')

  assert.throws(() => buildSeaviPayload(n2, { imageUrls: ['a.png'], prompt: '' }), /Prompt wajib/)
})

test('Seedream 4: maksimal 4 gambar referensi (schema upstream 1 Nov 2026)', () => {
  const spec = SEAVI_IMAGE_MODELS['seedream_4_server15']
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['a', 'b', 'c', 'd', 'e'], prompt: 'x' }),
    /menerima 1-4 gambar/,
  )
  const p = buildSeaviPayload(spec, { imageUrls: ['a.png'], prompt: 'ubah gaya' })
  assert.deepEqual(p.input, { image_urls: ['a.png'] })
})

// Upstream mempersempit video referensi menjadi SATU video_url
// (docs resmi HappyWan: field video_url tunggal); dua video ditolak.
test('model 2 token: HappyWan hanya menerima 1 video referensi + audio', () => {
  const spec = getSeaviSpec('happywan_server19')
  assert.ok(spec)
  assert.equal(spec.tokens, 2)
  const p = buildSeaviPayload(spec, {
    imageUrls: ['a.png'],
    videoUrls: ['v1'],
    audioUrl: 'a.mp3',
    prompt: 'gerakan sinematik',
    duration: 10,
    aspectRatio: '9:16',
  })
  assert.deepEqual(p.input, { image_urls: ['a.png'], video_url: 'v1', audio_url: 'a.mp3' })
  assert.equal(p.params.duration, 10)
  // Video HappyWan opsional (docs: video_url tunggal opsional) — dua video ditolak.
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['a'], videoUrls: ['v1', 'v2'], prompt: 'x' }),
    /maksimal 1 video/,
  )
})

// Skema upstream 5 Nov 2026 (probe langsung): hanya image_url wajib, TANPA
// audio_url, parameter prompt (≤2000) + duration 5/10/15.
test('wan3_server23: satu gambar, audio ditolak, tanpa aspect_ratio', () => {
  const spec = getSeaviSpec('wan3_server23')!
  const p = buildSeaviPayload(spec, {
    imageUrls: ['https://x/f.jpg'],
    prompt: 'ombak pecah di pantai',
    duration: 15,
    aspectRatio: '9:16',
  })
  assert.deepEqual(p.input, { image_url: 'https://x/f.jpg' })
  assert.deepEqual(p.params, { prompt: 'ombak pecah di pantai', duration: 15 })
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['i'], prompt: 'x', audioUrl: 'a.mp3' }),
    /tidak menerima audio/,
  )
})

// Seavi Image · Server 15 (masuk katalog 5 Nov 2026): referensi 1-2 gambar.
test('seavi_image_server15: 1-2 referensi, 3 ditolak', () => {
  const spec = SEAVI_IMAGE_MODELS['seavi_image_server15']
  assert.equal(spec.tokens, 1)
  const p = buildSeaviPayload(spec, { imageUrls: ['a.png', 'b.png'], prompt: 'gaya poster' })
  assert.deepEqual(p.input, { image_urls: ['a.png', 'b.png'] })
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['a', 'b', 'c'], prompt: 'x' }),
    /menerima 1-2 gambar/,
  )
})

// wan30_omni_server23 (docs resmi): image_urls 1-10, video_urls opsional
// maks 2, prompt wajib ≤8000, aspect 9:16/16:9/3:4/4:3, durasi 5/10, tanpa audio.
test('wan30_omni_server23: 1-10 gambar + maks 2 video, audio ditolak', () => {
  const spec = getSeaviSpec('wan30_omni_server23')!
  assert.equal(spec.tokens, 1)
  const p = buildSeaviPayload(spec, {
    imageUrls: ['https://x/1.jpg', 'https://x/2.jpg'],
    prompt: 'animasi produk',
    duration: 10,
    aspectRatio: '9:16',
  })
  assert.deepEqual(p.input, { image_urls: ['https://x/1.jpg', 'https://x/2.jpg'] })
  assert.deepEqual(p.params, { prompt: 'animasi produk', aspect_ratio: '9:16', duration: 10 })
  assert.throws(() => buildSeaviPayload(spec, { prompt: 'x' }), /menerima 1-10 gambar/)
  const withVideos = buildSeaviPayload(spec, { imageUrls: ['a'], videoUrls: ['v1', 'v2'], prompt: 'x' })
  assert.deepEqual(withVideos.input, { image_urls: ['a'], video_urls: ['v1', 'v2'] })
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['a'], videoUrls: ['v1', 'v2', 'v3'], prompt: 'x' }),
    /maksimal 2 video/,
  )
  assert.throws(
    () => buildSeaviPayload(spec, { imageUrls: ['a'], audioUrl: 'a.mp3', prompt: 'x' }),
    /tidak menerima audio/,
  )
})

test('upscaler Seavi: modul tidak mengekspor SEAVI_VIDEO_UPSCALER', async () => {
  const mod = await import('../src/lib/seavi.js')
  assert.equal((mod as Record<string, unknown>).SEAVI_VIDEO_UPSCALER, undefined)
})

test('generateSeaviImage: poll image completed → URL string', async () => {
  let n = 0
  const real = globalThis.fetch
  globalThis.fetch = (async () => {
    n++
    if (n === 1) {
      return new Response(JSON.stringify({ id: 'img1', status: 'queued' }), { status: 202 })
    }
    return new Response(JSON.stringify({
      id: 'img1', status: 'completed', progress: 100,
      result: { url: 'https://cdn.seavilabs.site/img.png', format: 'png' },
    }), { status: 200 })
  }) as typeof fetch
  try {
    const url = await generateSeaviImage('sea-key', { model: 'gpt_image_2_server15', input: {}, params: { prompt: 'x' } })
    assert.equal(url, 'https://cdn.seavilabs.site/img.png')
  } finally {
    globalThis.fetch = real
  }
})

// ── Polling tahan putus jaringan (kasus member 1 Jan 2027) ──────────────────
// Job sudah dibuat upstream, lalu koneksi browser member putus sesaat saat
// polling ("Failed to fetch"). Itu bukan kegagalan job: polling harus
// mencoba lagi sampai completed, bukan langsung gagal total.

test('poll: beberapa network error lalu completed → tetap berhasil + log peringatan', async () => {
  let n = 0
  const logs: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async () => {
    n++
    if (n <= 3) throw new TypeError('Failed to fetch')
    if (n === 4) {
      return new Response(JSON.stringify({ id: 'r-net', status: 'processing', progress: 60 }), { status: 200 })
    }
    return new Response(JSON.stringify({
      id: 'r-net', status: 'completed', progress: 100,
      result: { url: 'https://cdn.seavilabs.site/net.mp4', format: 'mp4' },
    }), { status: 200 })
  }) as typeof fetch
  try {
    const out = await pollSeaviStatus('sea-key', 'r-net', {
      pollIntervalMs: 1,
      onLog: (msg) => logs.push(msg),
    })
    assert.equal(out.url, 'https://cdn.seavilabs.site/net.mp4')
    assert.equal(n, 5)
    assert.equal(logs.filter((l) => /koneksi putus/.test(l)).length, 3)
  } finally {
    globalThis.fetch = real
  }
})

test('generateSeaviImage: network error saat polling image lalu completed → URL', async () => {
  let n = 0
  const logs: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async () => {
    n++
    if (n === 1) return new Response(JSON.stringify({ id: 'img-net', status: 'queued' }), { status: 202 })
    if (n <= 3) throw new TypeError('Failed to fetch')
    return new Response(JSON.stringify({
      id: 'img-net', status: 'completed', progress: 100,
      result: { url: 'https://cdn.seavilabs.site/net.png', format: 'png' },
    }), { status: 200 })
  }) as typeof fetch
  try {
    const url = await generateSeaviImage(
      'sea-key',
      { model: 'gpt_image_2_server15', input: {}, params: { prompt: 'x' } },
      null,
      { pollIntervalMs: 1, onLog: (msg) => logs.push(msg) },
    )
    assert.equal(url, 'https://cdn.seavilabs.site/net.png')
    assert.equal(logs.filter((l) => /koneksi putus/.test(l)).length, 2)
  } finally {
    globalThis.fetch = real
  }
})
