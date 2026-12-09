import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildKieImagePayload,
  extractKieImageUrl,
  pollKieImageTask,
  sanitizeKieImageError,
  submitKieImageTask,
} from '../src/lib/kieImage.js'
import { pollEmixKieTask } from '../src/lib/emixKie.js'
import { pollSunoMusic } from '../src/lib/emixKieMusic.js'
import { SERVER_KEY } from '../src/lib/providerServerKey.js'
import { isKieRecordNotFoundError } from '../src/lib/providerErrorPatterns.js'

/**
 * Live 2026-12-09 11:48 WIB: Edit Image Kie submit jatuh ke token pool
 * server (kunci member habis kredit), task 97537ddc... berhasil dibuat,
 * tapi poll sedetik kemudian gagal "recordInfo is null" — poll memakai
 * kunci member, sementara record Kie bersifat per-key.
 */

// ── 1. Submit → poll end-to-end dengan fallback ──────────────────────────

test('submit→poll: fallback ke pool → poll memakai kunci server pembuat task', async () => {
  const originalFetch = globalThis.fetch
  const statusKeys: string[] = []
  globalThis.fetch = (async (_input: any, init: any) => {
    const body = JSON.parse(String(init?.body || '{}'))
    if (body.action === 'submit') {
      if (body.apiKey === SERVER_KEY) {
        return new Response(JSON.stringify({ ok: true, data: { taskId: 'task-pool-1' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(
        JSON.stringify({ ok: false, error: "Credits insufficient: Your current balance isn't enough." }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    statusKeys.push(body.apiKey)
    return new Response(
      JSON.stringify({
        ok: true,
        data: { state: 'success', resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/hasil.png'] }) },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch
  try {
    const payload = buildKieImagePayload({
      model: 'seedream/5-pro-image-to-image',
      prompt: 'Buat pose nude',
      imageUrls: ['https://cdn.example/ref.jpg'],
    })
    const submitted = await submitKieImageTask('key-member-1', payload, null, {
      toServerKey: async () => ({ apiKey: SERVER_KEY, chargeId: 42 }),
    })
    assert.equal(submitted.taskId, 'task-pool-1')
    assert.equal(submitted.apiKey, SERVER_KEY)
    // Inilah perbaikan bug live: poll memakai kunci hasil submit.
    const hasil = await pollKieImageTask(submitted.apiKey, submitted.taskId, {
      chargeId: submitted.chargeId,
      intervalMs: 0,
    })
    assert.equal(hasil.state, 'success')
    assert.equal(hasil.imageUrl, 'https://cdn.example/hasil.png')
    assert.ok(statusKeys.length >= 1, 'poll harus memanggil status')
    assert.ok(statusKeys.every((k) => k === SERVER_KEY), 'semua poll harus pakai kunci server, bukan member')
  } finally {
    globalThis.fetch = originalFetch
  }
})

// ── 2. recordInfo null di awal polling ───────────────────────────────────

test('pollKieImageTask: recordInfo is null di awal → menunggu lalu sukses', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    if (calls === 1) {
      return new Response(JSON.stringify({ ok: false, error: 'recordInfo is null' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const state = calls === 2 ? 'waiting' : 'success'
    return new Response(
      JSON.stringify({
        ok: true,
        data: {
          state,
          resultJson: state === 'success' ? JSON.stringify({ resultUrls: ['https://cdn.example/hasil.png'] }) : undefined,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch
  try {
    const hasil = await pollKieImageTask('key-member', 'task_seedream_1', { intervalMs: 0 })
    assert.equal(hasil.state, 'success')
    assert.equal(hasil.imageUrl, 'https://cdn.example/hasil.png')
    assert.equal(calls, 3, 'record null pertama tidak boleh langsung menggagalkan')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('pollKieImageTask: recordInfo null persisten → error jelas, bukan mentahan', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: false, error: 'recordInfo is null' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch
  try {
    await assert.rejects(
      pollKieImageTask('key-member', 'task_seedream_1', { intervalMs: 0, recordNotFoundGraceMs: 0 }),
      /task tidak ditemukan — coba generate lagi/,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

// ── 3. Bentuk respons recordInfo ─────────────────────────────────────────

test('pollKieImageTask + extractKieImageUrl: respons recordInfo bersarang tetap terbaca', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        data: {
          recordInfo: {
            state: 'success',
            resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/hasil-bersarang.png'] }),
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch
  try {
    const hasil = await pollKieImageTask('key-member', 'task_seedream_1', { intervalMs: 0 })
    assert.equal(hasil.state, 'success')
    assert.equal(hasil.imageUrl, 'https://cdn.example/hasil-bersarang.png')
    assert.equal(
      extractKieImageUrl({ data: { recordInfo: { state: 'success', resultJson: JSON.stringify({ resultUrls: ['https://cdn.example/x.png'] }) } } }),
      'https://cdn.example/x.png',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('sanitizeKieImageError + isKieRecordNotFoundError: "recordInfo is null" dipetakan jelas', () => {
  assert.equal(
    sanitizeKieImageError(new Error('recordInfo is null')),
    'Kie AI: task tidak ditemukan — coba generate lagi',
  )
  assert.equal(isKieRecordNotFoundError(new Error('recordInfo is null')), true)
  assert.equal(isKieRecordNotFoundError(new Error('task not found')), true)
  assert.equal(isKieRecordNotFoundError(new Error('422 task tidak ditemukan')), true)
  assert.equal(isKieRecordNotFoundError(new Error('fetch failed')), false)
  assert.equal(isKieRecordNotFoundError(new Error('Invalid API key')), false)
})

// ── 4. Motion + Suno: record null = waiting, bukan re-submit ─────────────

test('pollEmixKieTask (Motion): recordInfo is null → waiting, bukan throw', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: false, error: 'recordInfo is null' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch
  try {
    const result = await pollEmixKieTask('kie', 'key-test', 'task-123')
    assert.equal(result.state, 'waiting')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('pollSunoMusic (Suno): recordInfo is null → waiting, bukan throw', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: false, error: 'recordInfo is null' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch
  try {
    const result = await pollSunoMusic('kie', 'key-test', 'task-123')
    assert.equal(result.state, 'waiting')
    assert.deepEqual(result.tracks, [])
  } finally {
    globalThis.fetch = originalFetch
  }
})
