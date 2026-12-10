// ─── Rotasi API key Gemini pribadi member ─────────────────────────────────
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const { putarGemini, kunciGeminiSiap, isGeminiQuotaError, isGeminiKeyError } = await import('../src/lib/geminiRotation.js')

const k1 = { id: 'k1', key: 'AIza-satu', name: 'Satu', status: 'active' }
const k2 = { id: 'k2', key: 'AIza-dua', name: 'Dua', status: 'active' }
const k3 = { id: 'k3', key: 'AIza-tiga', name: 'Tiga', status: 'invalid' }

test('hanya key berisi dan belum ditolak yang ikut rotasi', () => {
  assert.deepEqual(kunciGeminiSiap([k1, { ...k2, key: '  ' }, k3, { ...k2, id: 'k4', status: 'expired' }]).map((k) => k.id), ['k1'])
})

test('klasifikasi error kuota vs key rusak vs payload', () => {
  assert.equal(isGeminiQuotaError(429, { error: { message: 'Quota exceeded' } }), true)
  assert.equal(isGeminiQuotaError(200, { error: { status: 'RESOURCE_EXHAUSTED' } }), true)
  assert.equal(isGeminiQuotaError(400, { error: { message: 'API key not valid' } }), false)
  assert.equal(isGeminiKeyError(401, { error: { message: 'API key not valid' } }), true)
  assert.equal(isGeminiKeyError(403, { error: { message: 'Permission denied' } }), true)
  assert.equal(isGeminiKeyError(429, { error: { message: 'Quota exceeded' } }), false)
})

test('key pertama kena limit → otomatis pindah ke key kedua sampai berhasil', async () => {
  const calls: string[] = []
  const statuses: string[] = []
  const switches: string[] = []
  const fetchFn = (async (_url: string, init: any) => {
    calls.push(init.headers['x-goog-api-key'])
    if (calls.length === 1) {
      return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }), { status: 429 })
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"variants":[]}' }] } }] }), { status: 200 })
  }) as unknown as typeof fetch
  const r = await putarGemini({
    body: { contents: [] }, keys: [k1, k2], fetchFn,
    onStatus: (id, st) => statuses.push(`${id}:${st}`),
    onSwitch: (from, to) => switches.push(`${from.id}->${to.id}`),
  })
  assert.equal(r.ok, true)
  assert.equal(r.key?.id, 'k2')
  assert.equal(r.tried, 2)
  assert.deepEqual(calls, ['AIza-satu', 'AIza-dua'])
  assert.deepEqual(statuses, ['k1:empty', 'k2:active'])
  assert.deepEqual(switches, ['k1->k2'])
  assert.equal(r.gagal[0].id, 'k1')
})

test('semua key kena limit → gagal dengan daftar penyebab', async () => {
  const fetchFn = (async () => new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 })) as unknown as typeof fetch
  const r = await putarGemini({ body: {}, keys: [k1, k2], fetchFn, onStatus: () => {} })
  assert.equal(r.ok, false)
  assert.equal(r.tried, 2)
  assert.equal(r.gagal.length, 2)
})

test('key ditolak (401) ditandai invalid lalu lanjut key berikutnya', async () => {
  const statuses: string[] = []
  const fetchFn = (async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 401 })) as unknown as typeof fetch
  const r = await putarGemini({ body: {}, keys: [k1, k2], fetchFn, onStatus: (id, st) => statuses.push(`${id}:${st}`) })
  assert.equal(r.ok, false)
  assert.deepEqual(statuses, ['k1:invalid', 'k2:invalid'])
})

test('error payload/model tidak memutar key (bukan salah key)', async () => {
  let calls = 0
  const fetchFn = (async () => { calls++; return new Response(JSON.stringify({ error: { message: 'Invalid JSON payload' } }), { status: 400 }) }) as unknown as typeof fetch
  const r = await putarGemini({ body: {}, keys: [k1, k2], fetchFn, onStatus: () => {} })
  assert.equal(r.ok, false)
  assert.equal(calls, 1)
})

test('segel: Affiliate Automation memakai rotasi key pribadi + menu Gemini Keys terdaftar', () => {
  const halaman = fs.readFileSync('src/pages/AffiliateAutomation.tsx', 'utf8')
  assert.match(halaman, /putarGemini\(/)
  assert.match(halaman, /kunciGeminiPribadi\(\)/)
  assert.match(halaman, /if \(!hasil\) \{\n          const res = await fetch\('\/api\/public\/studio-ai/)
  const sidebar = fs.readFileSync('src/components/layout/Sidebar.tsx', 'utf8')
  assert.ok(sidebar.includes("'/tools/gemini-keys'"))
  const menu = fs.readFileSync('src/pages/GeminiKeys.tsx', 'utf8')
  assert.ok(menu.includes('addKey(\'gemini\''))
  assert.ok(menu.includes('removeKey(\'gemini\''))
})

test('model high demand (503 UNAVAILABLE) → pindah key tanpa menandai key rusak', async () => {
  const statuses: string[] = []
  let calls = 0
  const fetchFn = (async () => {
    calls++
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.' } }), { status: 503 })
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"variants":[]}' }] } }] }), { status: 200 })
  }) as unknown as typeof fetch
  const r = await putarGemini({ body: {}, keys: [k1, k2], fetchFn, onStatus: (id, st) => statuses.push(`${id}:${st}`) })
  assert.equal(r.ok, true)
  assert.equal(r.key?.id, 'k2')
  assert.deepEqual(statuses, ['k2:active'], 'key yang sibuk tidak boleh ditandai rusak/limit')
})

test('segel: relay ARKX juga fallback model saat 503 high demand', () => {
  const relay = fs.readFileSync('server/routes/studioAi.ts', 'utf8')
  assert.match(relay, /\[404, 429, 500, 502, 503, 504\]/)
})
