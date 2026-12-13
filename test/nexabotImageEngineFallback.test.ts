// ─── Fallback mesin /api/v1/image mati → endpoint web /api/generators/image ─
// Kejadian nyata 16 Nov 2026: nexabot.id menjawab HTTP 502
// {"error":"image engine initialization failed (401).","refunded":true} untuk
// model non-GPT (nano_banana_2 dkk.) di endpoint sinkron /api/v1/image.
// Fallback dulunya jalur job /api/v1/gpt-image — endpoint itu SUDAH MATI
// upstream (404 halaman HTML, Des 2026). Penggantinya endpoint web
// /api/generators/image (nexabot.id/image-generator): sinkron, menerima
// sesi cookie, membawa `refs`, selalu memakai Nano Banana Pro 2.1.
//
// Yang dijaga:
//  - error NON-mesin (throttle, sesi app, auth) TIDAK memicu fallback;
//  - fallback memakai referensi & rasio yang sama;
//  - model yang diminta TIDAK dikirim ke generator web (endpointnya tidak
//    menerima field model) — hasil mencatat model EFEKTIF (Nano Banana Pro
//    2.1), karena kedua jalur edit ber-referensi selalu Pro 2.1 (dokumen
//    resmi ARKX Nxbot Des 2026).
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { generateNexabotImageResilient, isNexabotImageEngineError } from '../src/lib/nexabot.js'

const originalFetch = globalThis.fetch
const originalObjectURL = (URL as any).createObjectURL

let langkah: Array<{ status?: number; body?: unknown; contentType?: string }> = []
let calls: { url: string; body: any }[] = []

beforeEach(() => {
  langkah = []
  calls = []
  // Node tidak punya URL.createObjectURL — cukup untuk pengujian.
  ;(URL as any).createObjectURL = (blob: Blob) => `blob:uji-${(blob as any).size}`
  globalThis.fetch = (async (input: any, init: any) => {
    calls.push({ url: String(input), body: init?.body ? JSON.parse(init.body) : undefined })
    const next = langkah.shift()
    if (!next) throw new Error(`fetch dipanggil ke-${calls.length} tanpa langkah berikutnya`)
    const payload = next.body == null ? undefined : (typeof next.body === 'string' ? next.body : JSON.stringify(next.body))
    const headers: Record<string, string> = {}
    if (next.contentType) headers['Content-Type'] = next.contentType
    return new Response(payload, { status: next.status ?? 200, headers })
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  ;(URL as any).createObjectURL = originalObjectURL
})

const pollCepat = { baseMs: 1, maxMs: 2, random: () => 0.5, maxTotalMs: 5_000 }

test('mesin sinkron mati (502 engine init) → otomatis beralih ke generator web', async () => {
  const log: string[] = []
  langkah = [
    // 1) POST /image: mesin sinkron gagal init (kejadian nyata).
    { status: 502, body: { ok: false, error: 'image engine initialization failed (401).', refunded: true } },
    // 2) POST /generators-image: sinkron, langsung berisi url akhir.
    { status: 200, body: { ok: true, image: { id: 'img-9', url: 'https://cdn.nexabot.id/e.png' }, free: false, credit_cost: 0.5, credit_balance: 9.9 } },
  ]

  const hasil = await generateNexabotImageResilient({
    prompt: 'kucing oren petugas pajak',
    model: 'nano_banana_2',
    aspect: '9:16',
    resolution: '1K',
  }, 'nxb_kunci', { onLog: (m) => log.push(m), poll: pollCepat })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.viaJobFallback, true, 'hasil ditandai berasal dari fallback')
  assert.equal(hasil.viaGeneratorsImage, true)
  assert.equal(hasil.model, 'nano_banana_pro_2_1', 'hasil mencatat model efektif (Pro 2.1), bukan model yang diminta')
  assert.equal(hasil.creditCost, 0.5)
  assert.equal(hasil.creditBalance, 9.9)
  assert.equal(hasil.url, 'https://cdn.nexabot.id/e.png', 'url akhir dipakai langsung (sinkron, bukan blob)')

  // Submit fallback: referensi & rasio sama; model & resolution TIDAK dikirim
  // (generator web tidak menerima field itu — selalu Nano Banana Pro 2.1).
  assert.equal(calls.length, 2)
  assert.match(calls[1].url, /\/generators-image$/)
  assert.equal(calls[1].body.model, undefined)
  assert.equal(calls[1].body.resolution, undefined)
  assert.equal(calls[1].body.aspect, '9:16')

  assert.ok(log.some((m) => m.includes('Mesin /api/v1/image mati')), 'fallback diumumkan di log')
})

test('model yang diminta tidak dikirim ke generator web (endpoint tanpa field model)', async () => {
  langkah = [
    { status: 502, body: { ok: false, error: 'image engine initialization failed (401).', refunded: true } },
    { status: 200, body: { ok: true, image: { id: 'img-10', url: 'https://cdn.nexabot.id/f.png' }, free: false, credit_cost: 0.5 } },
  ]

  const hasil = await generateNexabotImageResilient({
    prompt: 'x',
    model: 'nano_banana_2_lite',
    aspect: '1:1',
  }, 'nxb_kunci', { poll: pollCepat })

  assert.equal(hasil.ok, true)
  assert.equal(hasil.model, 'nano_banana_pro_2_1', 'hasil mencatat model efektif (Pro 2.1), bukan model yang diminta')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].body.model, undefined, 'tidak ada field model di request generator web')
  assert.equal(calls[1].body.aspect, '1:1', 'rasio tetap dikirim apa adanya')
})

test('error non-mesin tidak memicu fallback (throttle & auth diteruskan)', async () => {
  // Throttle antrean relay → NexabotThrottleError, tanpa request tambahan.
  langkah = [{ status: 429, body: { ok: false, queued: true, retry_after_seconds: 30, error: 'Antrian penuh' } }]
  await assert.rejects(
    generateNexabotImageResilient({ prompt: 'x', model: 'nano_banana_2' }, 'nxb_kunci', { poll: pollCepat }),
    (err: any) => err?.name === 'NexabotThrottleError',
  )
  assert.equal(calls.length, 1, 'tidak ada request fallback')

  // Mesin mati, tapi submit fallback kena 401 → error auth diteruskan apa adanya.
  langkah = [
    { status: 502, body: { ok: false, error: 'image engine initialization failed (401).', refunded: true } },
    { status: 401, body: { ok: false, error: 'unauthorized' } },
  ]
  await assert.rejects(
    generateNexabotImageResilient({ prompt: 'x', model: 'nano_banana_2' }, 'nxb_kunci', { poll: pollCepat }),
    /API key tidak valid/,
  )
})

test('error 5xx tanpa ciri mesin tetap diteruskan tanpa fallback', async () => {
  langkah = [{ status: 500, body: { ok: false, error: 'internal error lain' } }]
  await assert.rejects(
    generateNexabotImageResilient({ prompt: 'x', model: 'nano_banana_2' }, 'nxb_kunci', { poll: pollCepat }),
    /ARKX Nxbot HTTP 500/,
  )
  assert.equal(calls.length, 1)
})

test('isNexabotImageEngineError mengenali variasi pesan mesin', () => {
  assert.equal(isNexabotImageEngineError('ARKX Nxbot HTTP 502: {"error":"image engine initialization failed (401)."}'), true)
  assert.equal(isNexabotImageEngineError('ARKX Nxbot HTTP 503: image engine is starting'), true)
  assert.equal(isNexabotImageEngineError('ARKX Nxbot: Kredit tidak cukup (perlu 0.1)'), false)
  assert.equal(isNexabotImageEngineError(''), false)
  assert.equal(isNexabotImageEngineError(undefined), false)
})
