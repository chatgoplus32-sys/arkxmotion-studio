import test from 'node:test'
import assert from 'node:assert/strict'
import { EMIX_KIE_MODELS, emixKieRequiredCredits, pollEmixKieTask } from '../src/lib/emixKie.js'

test('hanya model motion control yang terverifikasi yang tersedia', () => {
  assert.deepEqual(
    EMIX_KIE_MODELS.map((m) => m.key).sort(),
    [
      'emix:kling-2.6-motion',
      'emix:kling-3.0-motion',
      'kie:kling-2.6-motion',
      'kie:kling-3.0-motion',
    ],
  )
})

test('setiap model memiliki endpoint provider dan biaya yang jelas', () => {
  for (const m of EMIX_KIE_MODELS) {
    assert.ok(['emix', 'kie'].includes(m.provider))
    assert.match(m.model, /motion-control$/)
    assert.ok(m.cr > 0)
    assert.ok(m.label.length > 0)
  }
})

test('biaya label dropdown sama dengan preflight dan rotasi (satu sumber kebenaran)', () => {
  for (const m of EMIX_KIE_MODELS) {
    assert.equal(m.cr, emixKieRequiredCredits(m.model, '720p'))
    assert.equal(emixKieRequiredCredits(m.model, '1080p') > m.cr, true)
  }
  const emix3 = EMIX_KIE_MODELS.find((m) => m.key === 'emix:kling-3.0-motion')
  const kie3 = EMIX_KIE_MODELS.find((m) => m.key === 'kie:kling-3.0-motion')
  assert.equal(emix3?.cr, 69)
  assert.equal(kie3?.cr, 69)
})

test('pollEmixKieTask: 502 sesaat saat polling tidak menggagalkan job yang masih waiting', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    // Dua respons pertama = edge/proxy 502 saat server sedang restart (3 Des 2026).
    if (calls <= 2) return new Response('', { status: 502 })
    return new Response(JSON.stringify({
      ok: true,
      data: { state: 'success', resultUrls: ['https://cdn.example/hasil.mp4'] },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    const result = await pollEmixKieTask('kie', 'key-test', 'task-123')
    assert.equal(result.state, 'success')
    assert.equal(result.videoUrl, 'https://cdn.example/hasil.mp4')
    assert.equal(calls, 3, '502 sesaat harus diulang, bukan langsung menggagalkan job')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('pollEmixKieTask: error auth/validasi langsung dilempar tanpa retry', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response(JSON.stringify({ ok: false, error: 'API key tidak valid' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
  try {
    await assert.rejects(
      pollEmixKieTask('kie', 'key-buruk', 'task-123'),
      /API key tidak valid/,
    )
    assert.equal(calls, 1, 'error auth harus segera memicu rotasi key, tidak dibungkus retry')
  } finally {
    globalThis.fetch = originalFetch
  }
})
