import test from 'node:test'
import assert from 'node:assert/strict'
import {
  KIE_IMAGE_MODELS,
  KIE_IMAGE_ASPECTS,
  KIE_IMAGE_QUALITIES,
  KIE_IMAGE_FORMATS,
  augmentKieImageEditPrompt,
  buildKieImagePayload,
  extractKieImageUrl,
  kieImageModelCharge,
  sanitizeKieImageError,
  submitKieImageTask,
  pollKieImageTask,
  uploadKieImageReference,
} from '../src/lib/kieImage.js'

test('katalog: 3 model Seedream 5.0 dengan slug persis dokumen Kie AI', () => {
  assert.deepEqual(
    KIE_IMAGE_MODELS.map((m) => m.model),
    [
      'seedream/5-pro-image-to-image',
      'seedream/5-flash-image-to-image',
      'seedream/5-lite-image-to-image',
    ],
  )
  assert.equal(new Set(KIE_IMAGE_MODELS.map((m) => m.key)).size, 3)
  assert.deepEqual([...KIE_IMAGE_ASPECTS], ['1:1', '9:16', '16:9', '3:4', '4:3', '2:3', '3:2'])
  assert.deepEqual([...KIE_IMAGE_QUALITIES], ['basic', 'high'])
  assert.deepEqual([...KIE_IMAGE_FORMATS], ['png', 'jpeg'])
})

test('kieImageModelCharge: harga per model dari wallet, fallback default, fallback Rp 1.500', () => {
  const wallet = {
    charge: 1500,
    models: {
      'seedream/5-pro-image-to-image': 2000,
      'seedream/5-flash-image-to-image': 3000,
    },
  }
  assert.equal(kieImageModelCharge(wallet, 'seedream/5-pro-image-to-image'), 2000)
  assert.equal(kieImageModelCharge(wallet, 'seedream/5-flash-image-to-image'), 3000)
  // Lite tidak ada di models → tarif default wallet.
  assert.equal(kieImageModelCharge(wallet, 'seedream/5-lite-image-to-image'), 1500)
  // Wallet belum dimuat / rusak → fallback Rp 1.500, tidak crash.
  assert.equal(kieImageModelCharge(null, 'seedream/5-pro-image-to-image'), 1500)
  assert.equal(kieImageModelCharge(undefined, 'seedream/5-pro-image-to-image'), 1500)
  assert.equal(kieImageModelCharge({}, 'seedream/5-pro-image-to-image'), 1500)
  assert.equal(
    kieImageModelCharge({ models: { 'seedream/5-pro-image-to-image': 0 } }, 'seedream/5-pro-image-to-image'),
    1500,
  )
  assert.equal(
    kieImageModelCharge(
      { models: { 'seedream/5-pro-image-to-image': -50 }, charge: Number.NaN },
      'seedream/5-pro-image-to-image',
    ),
    1500,
  )
  // Charge default wallet yang sudah diubah admin dipakai bila model tak tercantum.
  assert.equal(kieImageModelCharge({ charge: 2500 }, 'seedream/5-pro-image-to-image'), 2500)
})

test('buildKieImagePayload: bentuk createTask persis dokumen + default', () => {
  const p = buildKieImagePayload({
    model: 'seedream/5-pro-image-to-image',
    prompt: 'Buat pakai kacamata',
    imageUrls: ['https://cdn.example/ref.jpg'],
  })
  assert.deepEqual(p, {
    model: 'seedream/5-pro-image-to-image',
    input: {
      prompt: 'Buat pakai kacamata',
      image_urls: ['https://cdn.example/ref.jpg'],
      aspect_ratio: '1:1',
      quality: 'basic',
      output_format: 'png',
      nsfw_checker: true,
    },
  })
  const p2 = buildKieImagePayload({
    model: 'seedream/5-flash-image-to-image',
    prompt: 'x',
    imageUrls: ['https://a.example/1.png', 'https://a.example/2.png'],
    aspectRatio: '9:16',
    quality: 'high',
    outputFormat: 'jpeg',
  })
  assert.equal(p2.input.aspect_ratio, '9:16')
  assert.equal(p2.input.quality, 'high')
  assert.equal(p2.input.output_format, 'jpeg')
  assert.equal(p2.input.image_urls.length, 2)
})

test('buildKieImagePayload: menolak "jpg" dengan error jelas (Kie hanya terima png/jpeg)', () => {
  const ok = {
    model: 'seedream/5-pro-image-to-image',
    prompt: 'Buat pakai kacamata',
    imageUrls: ['https://cdn.example/ref.jpg'],
  }
  assert.throws(
    () => buildKieImagePayload({ ...ok, outputFormat: 'jpg' }),
    /"jpg" tidak diterima Kie AI.*jpeg/,
  )
  // 'jpeg' diterima; default tetap 'png'.
  assert.equal(buildKieImagePayload({ ...ok, outputFormat: 'jpeg' }).input.output_format, 'jpeg')
  assert.equal(buildKieImagePayload({ ...ok }).input.output_format, 'png')
})

test('buildKieImagePayload: menolak input tidak sah sebelum kredit terpakai', () => {
  const ok = {
    model: 'seedream/5-pro-image-to-image',
    prompt: 'Buat pakai kacamata',
    imageUrls: ['https://cdn.example/ref.jpg'],
  }
  assert.throws(() => buildKieImagePayload({ ...ok, model: 'seedream/9-x' }), /tidak dikenal/)
  assert.throws(() => buildKieImagePayload({ ...ok, prompt: '   ' }), /wajib diisi/)
  assert.throws(() => buildKieImagePayload({ ...ok, prompt: 'x'.repeat(4001) }), /terlalu panjang/)
  assert.throws(() => buildKieImagePayload({ ...ok, imageUrls: [] }), /minimal 1/)
  assert.throws(
    () => buildKieImagePayload({ ...ok, imageUrls: Array.from({ length: 11 }, (_, i) => `https://a.example/${i}.jpg`) }),
    /maksimal 10/,
  )
  assert.throws(() => buildKieImagePayload({ ...ok, imageUrls: ['data:image/png;base64,AAA'] }), /URL publik/)
  assert.throws(() => buildKieImagePayload({ ...ok, imageUrls: ['notaurl'] }), /URL publik/)
  assert.throws(() => buildKieImagePayload({ ...ok, aspectRatio: '21:9' }), /aspect_ratio/)
  assert.throws(() => buildKieImagePayload({ ...ok, quality: 'ultra' }), /quality/)
  assert.throws(() => buildKieImagePayload({ ...ok, outputFormat: 'webp' }), /output_format/)
})

test('augmentKieImageEditPrompt: penjaga identitas, bahasa mengikuti prompt', () => {
  const id = augmentKieImageEditPrompt('Buat pakai kacamata dan tato di tangan', 1)
  assert.match(id, /Pertahankan wajah, identitas, dan penampilan orang pada foto referensi persis seperti aslinya/)
  assert.ok(id.endsWith('Buat pakai kacamata dan tato di tangan'))
  const en = augmentKieImageEditPrompt('Make him wear glasses', 1)
  assert.match(en, /Keep the face, identity, and appearance of the person in the reference photo exactly as they are/)
  assert.ok(en.endsWith('Make him wear glasses'))
  assert.equal(augmentKieImageEditPrompt('Buat pakai kacamata', 0), 'Buat pakai kacamata')
  assert.match(augmentKieImageEditPrompt('Buat pakai kacamata', 2), /foto-foto referensi/)
})

test('extractKieImageUrl: resultJson string ganda + fallback images[]', () => {
  assert.equal(
    extractKieImageUrl({ data: { state: 'success', resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/hasil.png'] }) } }),
    'https://cdn.example/hasil.png',
  )
  assert.equal(
    extractKieImageUrl({ data: { state: 'success', resultJson: { resultUrls: ['https://cdn.example/h2.jpg'] } } }),
    'https://cdn.example/h2.jpg',
  )
  // Fallback seperti extractMediaUrl situs rujukan.
  assert.equal(
    extractKieImageUrl({ data: { state: 'success', resultJson: JSON.stringify({ images: ['https://cdn.example/i1.png'] }) } }),
    'https://cdn.example/i1.png',
  )
  assert.equal(
    extractKieImageUrl({ data: { state: 'success', resultJson: JSON.stringify({ images: [{ url: 'https://cdn.example/i2.png' }] }) } }),
    'https://cdn.example/i2.png',
  )
  assert.equal(extractKieImageUrl({ data: { state: 'success', resultJson: '{"resultUrls":[]}' } }), '')
  assert.equal(extractKieImageUrl({ data: { state: 'generating' } }), '')
})

test('sanitizeKieImageError: HTML mentah tidak lolos; kode dikenal dipetakan jelas', () => {
  assert.equal(
    sanitizeKieImageError(new Error('Kie AI HTTP 524: <!DOCTYPE html><html>...')),
    'Kie AI: server Kie AI timeout / tidak merespons — coba lagi sebentar lagi',
  )
  assert.doesNotMatch(sanitizeKieImageError(new Error('Kie AI HTTP 524: <!DOCTYPE html>')), /</)
  assert.match(sanitizeKieImageError(new Error('401 invalid api key')), /API key tidak valid/)
  assert.match(sanitizeKieImageError(new Error('402 Insufficient credits')), /kredit Kie AI habis/)
  assert.match(sanitizeKieImageError(new Error('429 Too Many Requests')), /terlalu banyak permintaan/)
  assert.match(sanitizeKieImageError(new Error('422 task tidak ditemukan')), /task tidak ditemukan/)
  assert.equal(sanitizeKieImageError(new Error('boom')), 'boom')
})

/** Mock fetch untuk proxy /api/public/emixkie; tangkap body yang dikirim. */
function mockProxy(handler: (body: any) => { status: number; json: any }) {
  const originalFetch = globalThis.fetch
  const calls: any[] = []
  globalThis.fetch = (async (_input: any, init: any) => {
    const body = JSON.parse(String(init?.body || '{}'))
    calls.push(body)
    const r = handler(body)
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return {
    calls,
    restore: () => {
      globalThis.fetch = originalFetch
    },
  }
}

test('submitKieImageTask: mengirim payload lengkap ke proxy; taskId kembali', async () => {
  const m = mockProxy(() => ({ status: 200, json: { ok: true, data: { taskId: 'task_seedream_1' } } }))
  try {
    const payload = buildKieImagePayload({
      model: 'seedream/5-pro-image-to-image',
      prompt: 'Buat pakai kacamata',
      imageUrls: ['https://cdn.example/ref.jpg'],
      aspectRatio: '9:16',
      quality: 'high',
      outputFormat: 'jpeg',
    })
    const hasil = await submitKieImageTask('key-member', payload)
    assert.equal(hasil.taskId, 'task_seedream_1')
    assert.equal(hasil.apiKey, 'key-member', 'poll harus memakai kunci pembuat task')
    assert.equal(m.calls.length, 1)
    assert.equal(m.calls[0].action, 'submit')
    assert.equal(m.calls[0].provider, 'kie')
    assert.equal(m.calls[0].apiKey, 'key-member')
    assert.deepEqual(m.calls[0].payload, payload)
  } finally {
    m.restore()
  }
})

test('submitKieImageTask: penolakan upstream dilempar sebagai error bersih', async () => {
  const m = mockProxy(() => ({ status: 200, json: { ok: false, error: 'Insufficient credits' } }))
  try {
    const payload = buildKieImagePayload({
      model: 'seedream/5-lite-image-to-image',
      prompt: 'x',
      imageUrls: ['https://cdn.example/ref.jpg'],
    })
    await assert.rejects(submitKieImageTask('key-member', payload), /Insufficient credits/)
  } finally {
    m.restore()
  }
})

test('pollKieImageTask: waiting → generating → success, resultJson string', async () => {
  const states = ['waiting', 'generating', 'success']
  let n = 0
  const m = mockProxy((body) => {
    assert.equal(body.action, 'status')
    assert.equal(body.taskId, 'task_seedream_1')
    const state = states[Math.min(n, states.length - 1)]
    n += 1
    return {
      status: 200,
      json: {
        ok: true,
        data: {
          state,
          resultJson: state === 'success' ? JSON.stringify({ resultUrls: ['https://cdn.example/hasil.png'] }) : undefined,
        },
      },
    }
  })
  try {
    const seen: string[] = []
    const hasil = await pollKieImageTask('key-member', 'task_seedream_1', {
      intervalMs: 0,
      onLog: (s) => seen.push(s),
    })
    assert.equal(hasil.state, 'success')
    assert.equal(hasil.imageUrl, 'https://cdn.example/hasil.png')
    assert.equal(n, 3, 'poll berhenti begitu sukses')
    assert.deepEqual(seen, ['Status Kie AI: waiting', 'Status Kie AI: generating', 'Status Kie AI: success'])
  } finally {
    m.restore()
  }
})

test('pollKieImageTask: state fail melempar failMsg upstream', async () => {
  const m = mockProxy(() => ({
    status: 200,
    json: { ok: true, data: { state: 'fail', failCode: '500', failMsg: 'Image generation failed' } },
  }))
  try {
    await assert.rejects(
      pollKieImageTask('key-member', 'task_seedream_1', { intervalMs: 0 }),
      /Image generation failed/,
    )
    assert.equal(m.calls.length, 1)
  } finally {
    m.restore()
  }
})

test('pollKieImageTask: timeout setelah maxAttempts', async () => {
  const m = mockProxy(() => ({
    status: 200,
    json: { ok: true, data: { state: 'generating' } },
  }))
  try {
    await assert.rejects(
      pollKieImageTask('key-member', 'task_seedream_1', { intervalMs: 0, maxAttempts: 3 }),
      /polling timeout/,
    )
    assert.equal(m.calls.length, 3)
  } finally {
    m.restore()
  }
})

test('pollKieImageTask: 502 sesaat saat polling diulang, bukan menggagalkan job', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    if (calls <= 2) return new Response('', { status: 502 })
    return new Response(
      JSON.stringify({ ok: true, data: { state: 'success', resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/hasil.png'] }) } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch
  try {
    const hasil = await pollKieImageTask('key-member', 'task_seedream_1', { intervalMs: 0 })
    assert.equal(hasil.state, 'success')
    assert.equal(hasil.imageUrl, 'https://cdn.example/hasil.png')
    assert.equal(calls, 3)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('uploadKieImageReference: R2 gagal (tanpa login di Node) → cadangan upload Kie', async () => {
  // FileReader tidak ada di Node — stub minimal untuk fileToBase64.
  const G = globalThis as any
  const PrevReader = G.FileReader
  G.FileReader = class {
    result: string | null = null
    onload: (() => void) | null = null
    onerror: ((e: any) => void) | null = null
    readAsDataURL(blob: Blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`
          this.onload?.()
        })
        .catch((e) => this.onerror?.(e))
    }
  }
  const m = mockProxy((body) => {
    assert.equal(body.action, 'upload')
    assert.equal(body.provider, 'kie')
    return { status: 200, json: { ok: true, data: { downloadUrl: 'https://kieai.redpandaai.co/f/ref.jpg' } } }
  })
  try {
    const file = new File([new Uint8Array([1, 2, 3])], 'ref.jpg', { type: 'image/jpeg' })
    const url = await uploadKieImageReference(file, 'key-member')
    assert.equal(url, 'https://kieai.redpandaai.co/f/ref.jpg')
  } finally {
    m.restore()
    if (PrevReader === undefined) delete G.FileReader
    else G.FileReader = PrevReader
  }
})
