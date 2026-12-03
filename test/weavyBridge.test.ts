import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clearBridgeQueue,
  enqueueBridge,
  pendingFor,
  submitBridgeResult,
} from '../server/lib/weavyBridge.js'

test('antrean bridge: request dibuat, diambil, lalu dijawab user yang sama', async () => {
  clearBridgeQueue()
  const job = enqueueBridge({
    userId: 7,
    path: '/v1/workspaces',
    method: 'GET',
    body: null,
    token: 'jwt-rahasia',
    timeoutMs: 3000,
  })

  const pending = pendingFor(7)
  assert.ok(pending)
  assert.equal(pending.path, '/v1/workspaces')
  assert.equal(pending.token, 'jwt-rahasia')
  assert.equal(pendingFor(8), null, 'user lain tidak boleh melihat antrean')

  assert.equal(submitBridgeResult(pending.id, 8, { status: 200, data: {} }), false, 'user lain tidak boleh menjawab')
  assert.equal(submitBridgeResult(pending.id, 7, { status: 200, data: { credits: 42 } }), true)

  const hasil = await job
  assert.deepEqual(hasil, { ok: true, status: 200, data: { credits: 42 } })
  assert.equal(pendingFor(7), null, 'antrean dihapus setelah dijawab')
})

test('jawaban error dari browser diteruskan dengan rapi', async () => {
  clearBridgeQueue()
  const job = enqueueBridge({
    userId: 1,
    path: '/v1/batches/recipes/execute',
    method: 'POST',
    body: { nodes: [] },
    token: 'jwt',
    timeoutMs: 3000,
  })
  const p = pendingFor(1)!
  assert.equal(p.method, 'POST')
  assert.deepEqual(p.body, { nodes: [] })
  submitBridgeResult(p.id, 1, { status: 401, data: { error: 'token ditolak' } })
  const hasil = await job
  assert.equal(hasil.ok, false)
  assert.equal(hasil.status, 401)
  assert.equal((hasil.data as any).error, 'token ditolak')
})

test('bridge timeout bila bookmarklet tidak merespons', async () => {
  clearBridgeQueue()
  const hasil = await enqueueBridge({
    userId: 2,
    path: '/v1/workspaces',
    method: 'GET',
    body: null,
    token: 'jwt',
    timeoutMs: 20,
  })
  assert.equal(hasil.ok, false)
  assert.equal(hasil.status, 504)
  assert.match(String(hasil.error), /bookmarklet/i)
  assert.equal(pendingFor(2), null)
  clearBridgeQueue()
})
