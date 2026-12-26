import test from 'node:test'
import assert from 'node:assert/strict'
import { protocolFor, maamSafeFetch } from '../server/lib/maamProtocols/index.js'

test('registry returns adapter for all providers and blocks bad host', async () => {
  for (const p of ['muse', 'hark', 'cue', 'dot', 'xiaodou'] as const) {
    const adapter = protocolFor(p)
    assert.equal(typeof adapter.status, 'function')
    assert.equal(typeof adapter.send, 'function')
  }
  // Host di luar allowlist ditolak: pesan guard SSRF berbahasa Indonesia
  // ("Alamat tujuan tidak diizinkan") bila DNS berhasil, atau pesan host
  // dari resolver bila DNS gagal — keduanya penolakan yang sah.
  await assert.rejects(
    () => maamSafeFetch('https://example.com/api', {}, 'hark'),
    /host|Alamat tujuan tidak diizinkan/i,
  )
})

import dns from 'node:dns/promises'

test('maamSafeFetch: koneksi di-pin ke IP hasil validasi (anti TOCTOU rebinding)', async () => {
  const originalLookup = dns.lookup
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; init: any }> = []
  ;(dns as any).lookup = async (host: string, opts?: any) => {
    if (host === 'app.hark.com') return [{ address: '93.184.216.34', family: 4 }]
    return (originalLookup as any)(host, opts)
  }
  globalThis.fetch = (async (input: any, init?: any) => {
    calls.push({ url: String(input), init: init || {} })
    if (calls.length === 1) {
      return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest/meta-data/' } })
    }
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  try {
    // Redirect keluar allowlist provider ditolak sebelum di-fetch.
    await assert.rejects(() => maamSafeFetch('https://app.hark.com/auth/get-session', {}, 'hark'))
    assert.equal(calls.length, 1)
    assert.ok(calls[0].init.dispatcher, 'fetch memakai dispatcher pin-IP')
    assert.equal(calls[0].init.redirect, 'manual')
  } finally {
    globalThis.fetch = originalFetch
    ;(dns as any).lookup = originalLookup
  }
})
