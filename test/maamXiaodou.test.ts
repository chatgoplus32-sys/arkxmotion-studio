import test from 'node:test'
import assert from 'node:assert/strict'
import { parseXiaodouQuota, XiaodouSseAccumulator, xiaodouProtocol } from '../server/lib/maamProtocols/xiaodou.js'

test('xiaodou quota parse and SSE accumulation', () => {
  assert.deepEqual(parseXiaodouQuota({ data: { quota: { total: 100, used: 20 } } }), { total: 100, used: 20 })
  const acc = new XiaodouSseAccumulator()
  acc.pushEvent({ event: 'message', data: { text: 'halo' } })
  acc.pushEvent({ event: 'message', data: { text: ' lagi' } })
  assert.equal(acc.combinedText(), 'halo lagi')
  assert.equal(typeof xiaodouProtocol.status, 'function')
})
