import test from 'node:test'
import assert from 'node:assert/strict'
import { browserCaptureMaamCookies } from '../src/lib/maam.ts'

// Stub fetch: tangkap request yang dikirim lib, jawab seperti server.
function stubFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
  return {
    calls,
    restore() {
      globalThis.fetch = orig
    },
  }
}

test('browserCaptureMaamCookies: POST ke /browser-capture dengan provider + cookie + alias', async () => {
  const stub = stubFetch(201, { created: true, accountId: 7 })
  try {
    const res = await browserCaptureMaamCookies('muse', 'session=abc123456789; lain=xyz', 'akun saya')
    assert.deepEqual(res, { created: true, accountId: 7 })
    assert.equal(stub.calls.length, 1)
    assert.equal(stub.calls[0].url, '/api/maam/browser-capture')
    assert.equal(stub.calls[0].init.method, 'POST')
    const body = JSON.parse(String(stub.calls[0].init.body))
    assert.equal(body.provider, 'muse')
    assert.equal(body.cookies, 'session=abc123456789; lain=xyz')
    assert.equal(body.aliasHint, 'akun saya')
  } finally {
    stub.restore()
  }
})

test('browserCaptureMaamCookies: alias kosong tidak dikirim', async () => {
  const stub = stubFetch(200, { created: false, accountId: 3 })
  try {
    const res = await browserCaptureMaamCookies('muse', 'session=abc123456789')
    assert.deepEqual(res, { created: false, accountId: 3 })
    const body = JSON.parse(String(stub.calls[0].init.body))
    assert.equal(body.aliasHint, undefined)
  } finally {
    stub.restore()
  }
})

test('browserCaptureMaamCookies: error server dilempar sebagai MaamApiError', async () => {
  const stub = stubFetch(500, { error: 'MAAM_ENCRYPTION_KEY belum dikonfigurasi', code: 'ENCRYPTION_KEY_MISSING', requestId: 'r1' })
  try {
    await assert.rejects(
      () => browserCaptureMaamCookies('muse', 'session=abc123456789'),
      (e: unknown) => {
        const err = e as { code?: string; requestId?: string }
        return err.code === 'ENCRYPTION_KEY_MISSING' && err.requestId === 'r1'
      },
    )
  } finally {
    stub.restore()
  }
})
