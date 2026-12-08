import test from 'node:test'
import assert from 'node:assert/strict'
import { protocolFor, maamSafeFetch } from '../server/lib/maamProtocols/index.js'

test('registry returns adapter for all providers and blocks bad host', async () => {
  for (const p of ['muse', 'hark', 'cue', 'dot', 'xiaodou'] as const) {
    const adapter = protocolFor(p)
    assert.equal(typeof adapter.status, 'function')
    assert.equal(typeof adapter.send, 'function')
  }
  await assert.rejects(() => maamSafeFetch('https://example.com/api', {}, 'hark'), /host/i)
})
