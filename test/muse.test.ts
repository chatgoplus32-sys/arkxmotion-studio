import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import {
  fetchMusePricing,
  musePrice,
  museChat,
  museImage,
  museVideoCreate,
  museVideoStatus,
  MUSE_MODEL_PRICE_FALLBACK,
  MUSE_DEFAULT_PRICE_FALLBACK,
} from '../src/lib/muse.js'

const originalFetch = globalThis.fetch
after(() => { globalThis.fetch = originalFetch })

const json = (data: any, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

test('fetchMusePricing pakai fallback saat API gagal', async () => {
  globalThis.fetch = async () => { throw new Error('network down') }
  const p = await fetchMusePricing()
  assert.deepEqual(p.models, MUSE_MODEL_PRICE_FALLBACK)
  assert.equal(p.defaultPrice, MUSE_DEFAULT_PRICE_FALLBACK)
})

test('fetchMusePricing menggabungkan harga server dan meng-cache', async () => {
  let dipanggil = 0
  globalThis.fetch = async () => {
    dipanggil++
    return json({
      providers: {
        muse: { models: { 'muse-spark': 250 }, default_price: 700 },
      },
    })
  }
  const p = await fetchMusePricing()
  assert.equal(p.models['muse-spark'], 250)
  assert.equal(p.models['muse-image'], MUSE_MODEL_PRICE_FALLBACK['muse-image'])
  assert.equal(p.defaultPrice, 700)
  await fetchMusePricing()
  assert.equal(dipanggil, 1, 'cache harus dipakai untuk panggilan kedua')
})

test('musePrice memilih harga model lalu fallback default', () => {
  const p = { models: { a: 10 }, defaultPrice: 99 }
  assert.equal(musePrice(p, 'a'), 10)
  assert.equal(musePrice(p, 'tidak-ada'), 99)
  assert.equal(musePrice(p), 99)
})

test('museChat mengambil teks jawaban', async () => {
  let url = ''
  globalThis.fetch = async (u: any) => {
    url = String(u)
    return json({ ok: true, data: { choices: [{ message: { content: 'Halo dari Muse' } }] } })
  }
  const hasil = await museChat('tok', [{ role: 'user', content: 'Hai' }])
  assert.equal(hasil, 'Halo dari Muse')
  assert.match(url, /action=chat/)
})

test('museImage membuang hasil tanpa URL', async () => {
  globalThis.fetch = async () => json({
    ok: true,
    data: { data: [{ url: 'https://img/1.png' }, { b64_json: '' }, {}] },
  })
  assert.deepEqual(await museImage('tok', 'kucing'), ['https://img/1.png'])
})

test('museVideoCreate mengirim idempotency key', async () => {
  let body: any = null
  globalThis.fetch = async (_u: any, init: any) => {
    body = JSON.parse(init.body)
    return json({ ok: true, data: { task_id: 'task-1' } })
  }
  assert.equal(await museVideoCreate('tok', 'prompt'), 'task-1')
  assert.ok(body.idempotency_key)
  assert.equal(body.duration, 10)
})

test('museVideoStatus memetakan status sukses &error', async () => {
  globalThis.fetch = async () => json({ ok: true, data: { status: 'SUCCEEDED', video_url: 'https://v/1.mp4' } })
  assert.deepEqual(await museVideoStatus('tok', 'task-1'), { status: 'SUCCEEDED', url: 'https://v/1.mp4' })

  globalThis.fetch = async () => json({ ok: false, error: 'task tidak ada' }, 404)
  assert.deepEqual(await museVideoStatus('tok', 'x'), { status: 'ERROR', error: 'task tidak ada' })
})

test('api muse melempar error saat HTTP gagal', async () => {
  globalThis.fetch = async () => json({ ok: false, error: 'unauthorized' }, 401)
  await assert.rejects(() => museChat('tok', [{ role: 'user', content: 'x' }]), /unauthorized/)
})
