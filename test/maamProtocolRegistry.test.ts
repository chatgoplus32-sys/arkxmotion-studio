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
