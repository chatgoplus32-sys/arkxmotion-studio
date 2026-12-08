import test from 'node:test'
import assert from 'node:assert/strict'
import { cueRpcHeaders, CueStreamAccumulator, cueProtocol } from '../server/lib/maamProtocols/cue.js'

test('cue RPC headers and stream accumulator', () => {
  const h = cueRpcHeaders({ token: 'abc' })
  assert.equal(h['connect-protocol-version'], '1')
  assert.equal(h['x-product-name'], 'manus-agents')
  assert.equal(h['x-client-type'], 'web')
  assert.equal(h.Authorization, 'Bearer abc')
  const acc = new CueStreamAccumulator()
  acc.pushFrame({ type: 'text', text: 'halo' })
  acc.pushFrame({ type: 'text', text: ' dunia' })
  assert.equal(acc.combinedText(), 'halo dunia')
  assert.equal(typeof cueProtocol.status, 'function')
})
