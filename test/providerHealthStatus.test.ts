// ─── Test status provider: "Online" hanya bila kunci/API benar-benar valid ──
// Audit UI 2026-12-05: leonardo tampil "Online" padahal upstream balas 401
// (dianggap bukti layanan hidup), magnific "Online" padahal key invalid,
// roboneo "Online" padahal token ditolak (error_code 98), dan gangguan
// upstream RunningHub juga "Online". Setelah perbaikan, semua kasus itu harus
// 'down' (atau 'nokey' bila tidak ada key sama sekali), dan ringkasan
// online/down/nokey dihitung dari hasil checkAllProviderHealth yang sama
// dengan daftar — bukan dari ada-tidaknya key.
//
// fetch di-stub per URL (relay mengembalikan HTTP 200 + {ok:false,...} untuk
// error upstream, jadi stub meniru bentuk itu). Key diatur lewat zustand
// useProviderManager.setState.
import test, { beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { checkAllProviderHealth } from '../src/lib/providerHealth.js'
import { useProviderManager, type ProviderKey } from '../src/stores/providerManager.js'

const originalFetch = globalThis.fetch

let stubs: Record<string, (url: string) => Response> = {}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

globalThis.fetch = (async (input: any) => {
  const url = typeof input === 'string' ? input : input.url ?? String(input)
  for (const [match, fn] of Object.entries(stubs)) {
    if (url.includes(match)) return fn(url)
  }
  throw new Error(`fetch tak terduga dalam test: ${url}`)
}) as typeof fetch

after(() => {
  globalThis.fetch = originalFetch
})

function key(id: string): ProviderKey {
  return { id, key: 'test-key-valid', name: 'Test', status: 'active' } as ProviderKey
}

function setKeys(keys: Record<string, ProviderKey[]>) {
  useProviderManager.setState({ keys: keys as never })
}

beforeEach(() => {
  stubs = {}
  setKeys({})
})

test('leonardo tanpa key → nokey dan tidak ada probe', async () => {
  const health = await checkAllProviderHealth()
  assert.equal(health.leonardo.status, 'nokey')
})

test('leonardo 401 → down, bukan online', async () => {
  setKeys({ leonardo: [key('leo-1')] })
  stubs['/api/public/leonardo'] = () =>
    jsonResponse({ ok: false, status: 401, error: 'Unauthorized' })
  const health = await checkAllProviderHealth()
  assert.equal(health.leonardo.status, 'down')
  assert.equal(health.leonardo.detail, 'API key tidak valid')
})

test('leonardo 404 → down, bukan online', async () => {
  setKeys({ leonardo: [key('leo-1')] })
  stubs['/api/public/leonardo'] = () =>
    jsonResponse({ ok: false, status: 404, error: 'Not found' })
  const health = await checkAllProviderHealth()
  assert.equal(health.leonardo.status, 'down')
  assert.match(health.leonardo.detail ?? '', /Resource tidak ada/)
})

test('leonardo probe sukses → online', async () => {
  setKeys({ leonardo: [key('leo-1')] })
  stubs['/api/public/leonardo'] = () => jsonResponse({ ok: true, data: {} })
  const health = await checkAllProviderHealth()
  assert.equal(health.leonardo.status, 'online')
})

test('magnific tanpa key → nokey dan tidak ada probe', async () => {
  const health = await checkAllProviderHealth()
  assert.equal(health.magnific.status, 'nokey')
})

test('magnific 401 → down, bukan online', async () => {
  setKeys({ magnific: [key('mag-1')] })
  stubs['/api/public/magnific'] = () =>
    jsonResponse({ ok: false, error: 'Unauthorized: API key is invalid' })
  const health = await checkAllProviderHealth()
  assert.equal(health.magnific.status, 'down')
  assert.equal(health.magnific.detail, 'API key tidak valid')
})

test('magnific error validasi 400 (payload kosong) → online, key valid', async () => {
  setKeys({ magnific: [key('mag-1')] })
  stubs['/api/public/magnific'] = () =>
    jsonResponse({ ok: false, error: 'image is required' })
  const health = await checkAllProviderHealth()
  assert.equal(health.magnific.status, 'online')
})

test('magnific probe sukses → online', async () => {
  setKeys({ magnific: [key('mag-1')] })
  stubs['/api/public/magnific'] = () => jsonResponse({ ok: true, data: {} })
  const health = await checkAllProviderHealth()
  assert.equal(health.magnific.status, 'online')
})

test('omni 401 → down, bukan online', async () => {
  setKeys({ omni: [key('omni-1')] })
  stubs['generativelanguage.googleapis.com'] = () => new Response(null, { status: 401 })
  const health = await checkAllProviderHealth()
  assert.equal(health.omni.status, 'down')
  assert.match(health.omni.detail ?? '', /tidak valid/)
})

test('roboneo token ditolak (error_code 98) → down, bukan online', async () => {
  setKeys({ roboneo: [key('rb-1')] })
  stubs['/api/public/roboneo-membership'] = () =>
    jsonResponse({
      ok: false,
      error_code: 98,
      error: 'Token rejected',
      data: { error_code: 98, error_msg: 'Token rejected' },
    })
  const health = await checkAllProviderHealth()
  assert.equal(health.roboneo.status, 'down')
  assert.equal(health.roboneo.detail, 'Token ditolak')
})

test('roboneo probe sukses → online', async () => {
  setKeys({ roboneo: [key('rb-1')] })
  stubs['/api/public/roboneo-membership'] = () =>
    jsonResponse({ ok: true, data: {} })
  const health = await checkAllProviderHealth()
  assert.equal(health.roboneo.status, 'online')
})

test('roboneo sibuk (error_code 6003) tetap busy', async () => {
  setKeys({ roboneo: [key('rb-1')] })
  stubs['/api/public/roboneo-membership'] = () =>
    jsonResponse({ ok: true, data: { error_code: 6003 } })
  const health = await checkAllProviderHealth()
  assert.equal(health.roboneo.status, 'busy')
})

test('runninghub upstream gagal → down, bukan online', async () => {
  setKeys({ runninghub: [key('rh-server')] })
  stubs['/api/public/runninghub'] = () =>
    jsonResponse({ ok: false, error: 'Upstream timeout', transient: true })
  const health = await checkAllProviderHealth()
  assert.equal(health.runninghub.status, 'down')
})

test('posbot 401 → down', async () => {
  setKeys({ posbot: [key('pb-1')] })
  stubs['/api/public/posbot'] = () => jsonResponse({}, 401)
  const health = await checkAllProviderHealth()
  assert.equal(health.posbot.status, 'down')
})

test('hitungan ringkasan dari satu hasil checkAll: online/down/nokey konsisten', async () => {
  setKeys({
    leonardo: [key('leo-1')],
    roboneo: [key('rb-1')],
    posbot: [key('pb-1')],
  })
  stubs['/api/public/leonardo'] = () => jsonResponse({ ok: true, data: {} })
  stubs['/api/public/roboneo-membership'] = () => jsonResponse({ ok: true, data: {} })
  stubs['/api/public/posbot'] = () => jsonResponse({}, 401)
  stubs['/api/public/runninghub'] = () =>
    jsonResponse({ ok: false, error: 'Upstream timeout', transient: true })

  const health = await checkAllProviderHealth()
  const values = Object.values(health)
  const count = (s: string) => values.filter((h) => h.status === s).length

  assert.equal(values.length, 13, 'semua provider ter-probe')
  assert.equal(count('online'), 2, 'hanya leonardo + roboneo yang online')
  assert.equal(count('down'), 1, 'posbot 401 = down')
  assert.equal(count('nokey'), 10, 'sisanya tanpa key/login — dihitung, bukan disembunyikan')
})
