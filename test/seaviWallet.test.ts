// Tes refund wallet Seavi: retry error jaringan, antre persisten, flush,
// dan idempotensi (batch_id yang sama tidak mengkredit dua kali — server
// conditional update; klien berhenti pada jawaban terminal 404/409).

import test from 'node:test'
import assert from 'node:assert/strict'

import { refundSeaviWallet, flushPendingSeaviRefunds } from '../src/lib/seaviWallet.js'

const KEY = 'arkxmotion.pendingSeaviRefunds'

function pasangLocalStorage() {
  const store = new Map<string, string>()
  ;(globalThis as any).window = globalThis
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  }
  return store
}

function antrean(store: Map<string, string>): Array<{ batch_id: string }> {
  const raw = store.get(KEY)
  return raw ? JSON.parse(raw) : []
}

test('refund: network error 2x lalu sukses → token kembali, tidak terantre', async () => {
  const store = pasangLocalStorage()
  let n = 0
  const real = globalThis.fetch
  globalThis.fetch = (async () => {
    n++
    if (n <= 2) throw new TypeError('Failed to fetch')
    return new Response(JSON.stringify({ tokens: 7, refunded: 1 }), { status: 200 })
  }) as typeof fetch
  try {
    const sisa = await refundSeaviWallet('tok', { batch_id: 'b-retry', retryDelayMs: 1 })
    assert.equal(sisa, 7)
    assert.equal(n, 3)
    assert.deepEqual(antrean(store), [])
  } finally {
    globalThis.fetch = real
  }
})

test('refund: jaringan mati terus → diantre, flush saat online berhasil sekali saja', async () => {
  const store = pasangLocalStorage()
  const logs: string[] = []
  let online = false
  let kredit = 0
  const real = globalThis.fetch
  globalThis.fetch = (async () => {
    if (!online) throw new TypeError('Failed to fetch')
    kredit++
    // Server idempoten per batch_id: panggilan kedua menjawab 404.
    if (kredit > 1) return new Response(JSON.stringify({ error: 'Usage not found' }), { status: 404 })
    return new Response(JSON.stringify({ tokens: 6, refunded: 1 }), { status: 200 })
  }) as typeof fetch
  try {
    const sisa = await refundSeaviWallet('tok', {
      batch_id: 'b-antre',
      retryDelayMs: 1,
      maxAttempts: 3,
      onLog: (msg) => logs.push(msg),
    })
    assert.equal(sisa, null)
    assert.deepEqual(antrean(store).map((e) => e.batch_id), ['b-antre'])
    assert.ok(logs.some((l) => /diantre/.test(l)), 'kegagalan refund harus di-log jujur')

    online = true
    assert.equal(await flushPendingSeaviRefunds('tok'), 1)
    assert.deepEqual(antrean(store), [])
    // Flush kedua tidak mengkredit lagi: antrean kosong, tidak ada panggilan.
    assert.equal(await flushPendingSeaviRefunds('tok'), 0)
    assert.equal(kredit, 1)
  } finally {
    globalThis.fetch = real
  }
})

test('refund: 409 job sudah dibuat upstream → terminal, tidak di-retry/di-antre', async () => {
  const store = pasangLocalStorage()
  let n = 0
  const logs: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async () => {
    n++
    return new Response(JSON.stringify({ error: 'job sudah dibuat' }), { status: 409 })
  }) as typeof fetch
  try {
    const sisa = await refundSeaviWallet('tok', {
      batch_id: 'b-409',
      retryDelayMs: 1,
      onLog: (msg) => logs.push(msg),
    })
    assert.equal(sisa, null)
    assert.equal(n, 1)
    assert.deepEqual(antrean(store), [])
    assert.ok(logs.some((l) => /tidak dikembalikan/.test(l)))
  } finally {
    globalThis.fetch = real
  }
})

test('refund: 5xx sementara di-retry lalu sukses', async () => {
  pasangLocalStorage()
  let n = 0
  const real = globalThis.fetch
  globalThis.fetch = (async () => {
    n++
    if (n === 1) return new Response(JSON.stringify({ error: 'boom' }), { status: 502 })
    return new Response(JSON.stringify({ tokens: 9, refunded: 1 }), { status: 200 })
  }) as typeof fetch
  try {
    assert.equal(await refundSeaviWallet('tok', { batch_id: 'b-5xx', retryDelayMs: 1 }), 9)
    assert.equal(n, 2)
  } finally {
    globalThis.fetch = real
  }
})
