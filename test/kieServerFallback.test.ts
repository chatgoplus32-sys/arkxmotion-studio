// ─── Fallback pool server Kie AI untuk Motion Control & Suno Music ──────────
// Lanjutan PR #93 (hanya Edit Image): withTokenRotation tidak pernah mencoba
// kunci server bila member punya kunci sendiri — rotasi berhenti setelah
// kunci member terakhir, padahal pool berisi 242 token @ 80 kredit.
// Perbaikan: bila ada kegagalan kredit di sepanjang rotasi kunci member,
// coba SEKALI lewat token pool server (relay merotasi antar token pool).
// Hanya kegagalan kredit yang memicu fallback; kunci member yang ditolak
// (401/403/invalid) TIDAK di-fallback supaya key yang dicabut tidak
// menguras pool. Suno juga kini menagih pemakaian pool lewat wallet Kie
// (tiket /deduct + refund), seperti Motion/Edit Image — sebelumnya Suno
// tidak punya jalur billing pool sama sekali.
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { isKieCreditError } from '../src/lib/providerErrorPatterns.js'
import { KIE_MODEL_PRICES } from '../shared/pricing.js'
import { SERVER_KEY } from '../src/lib/providerServerKey.js'
import { sunoUpstreamModel, submitSunoMusic, pollSunoMusic } from '../src/lib/emixKieMusic.js'

// localStorage stub — providerManager menulis localStorage tanpa guard di
// updateKeyStatus; pasang SEBELUM import store/rotasi (dynamic import di
// bawah), karena store membaca storage saat modul dimuat.
const mem = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  removeItem: (k: string) => { mem.delete(k) },
}

const { withTokenRotation } = await import('../src/lib/tokenRotation.js')
const { useProviderManager } = await import('../src/stores/providerManager.js')

const origFetch = globalThis.fetch

type Key = { id: string; key: string; name: string; status: 'active' }
const key1: Key = { id: 'k1', key: 'member-key-1', name: 'Kunci 1', status: 'active' }
const key2: Key = { id: 'k2', key: 'member-key-2', name: 'Kunci 2', status: 'active' }

function seedKeys(keys: Key[]) {
  useProviderManager.setState((s: any) => ({ keys: { ...s.keys, kie: keys } }))
}

beforeEach(() => { mem.clear() })
afterEach(() => {
  seedKeys([])
  globalThis.fetch = origFetch
})

// ── 1. Predikat kegagalan kredit (penentu fallback) ─────────────────────────

test('isKieCreditError: kredit habis → true; auth ditolak → false', () => {
  assert.equal(isKieCreditError(new Error("Credits insufficient: Your current balance isn't enough to run this request. Please top up to continue.")), true)
  assert.equal(isKieCreditError(new Error('Insufficient credits')), true)
  assert.equal(isKieCreditError(new Error('402 Payment Required')), true)
  assert.equal(isKieCreditError(new Error('Quota exceeded')), true)
  assert.equal(isKieCreditError(new Error('Kunci K1 kredit 5 < 20')), true)
  assert.equal(isKieCreditError(new Error('Saldo Kie AI tidak cukup')), true)
  assert.equal(isKieCreditError(new Error('401 Unauthorized')), false)
  assert.equal(isKieCreditError(new Error('403 Forbidden')), false)
  assert.equal(isKieCreditError(new Error('Invalid API key')), false)
  assert.equal(isKieCreditError(new Error('API key tidak valid atau kedaluwarsa')), false)
  assert.equal(isKieCreditError(new Error('Pembayaran generate ini belum terverifikasi.')), false)
  assert.equal(isKieCreditError(new Error('boom')), false)
})

// ── 2. withTokenRotation: fallback pool setelah kunci member habis kredit ──

test('rotasi Kie: kunci member 402 → coba sekali token server, berhasil', async () => {
  seedKeys([key1])
  const calls: string[] = []
  const rotation = await withTokenRotation<string>('kie', async (apiKey) => {
    calls.push(apiKey)
    if (apiKey === key1.key) throw new Error("Credits insufficient: Your current balance isn't enough")
    return 'hasil-pool'
  }, { requiredCredits: 20 })
  assert.equal(rotation.ok, true)
  assert.equal(rotation.result, 'hasil-pool')
  assert.equal(rotation.usedKey?.name, 'Kunci server Kie AI')
  assert.equal(rotation.usedKey?.key, SERVER_KEY)
  assert.deepEqual(calls, [key1.key, SERVER_KEY])
  assert.equal(rotation.triedKeys, 2)
})

test('rotasi Kie: kunci member 401 → TIDAK fallback ke pool', async () => {
  seedKeys([key1])
  const calls: string[] = []
  const rotation = await withTokenRotation<string>('kie', async (apiKey) => {
    calls.push(apiKey)
    throw new Error('401 Unauthorized')
  }, { requiredCredits: 20 })
  assert.equal(rotation.ok, false)
  assert.deepEqual(calls, [key1.key])
  assert.equal(rotation.triedKeys, 1)
})

test('rotasi Kie: semua kunci member + pool habis kredit → gagal, error dari pool', async () => {
  seedKeys([key1, key2])
  const calls: string[] = []
  const rotation = await withTokenRotation<string>('kie', async (apiKey) => {
    calls.push(apiKey)
    throw new Error('Credits insufficient')
  }, { requiredCredits: 20 })
  assert.equal(rotation.ok, false)
  assert.deepEqual(calls, [key1.key, key2.key, SERVER_KEY])
  assert.equal(rotation.triedKeys, 3)
  assert.match(rotation.error || '', /Credits insufficient/)
})

test('rotasi Kie: kunci member dilewati precheck (saldo < required) → fallback pool', async () => {
  seedKeys([key1])
  // Precheck membaca saldo lewat relay credit — mock saldo 5 < 20.
  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({ ok: true, data: 5 }),
  })) as any
  const calls: string[] = []
  const rotation = await withTokenRotation<string>('kie', async (apiKey) => {
    calls.push(apiKey)
    return 'hasil-pool'
  }, { requiredCredits: 20 })
  assert.equal(rotation.ok, true)
  assert.equal(rotation.result, 'hasil-pool')
  // Kunci member tidak pernah dipakai (dilewati precheck); hanya pool.
  assert.deepEqual(calls, [SERVER_KEY])
  assert.equal(rotation.usedKey?.key, SERVER_KEY)
})

test('rotasi Kie: tanpa kunci member → token server seperti sebelumnya', async () => {
  seedKeys([])
  const calls: string[] = []
  const rotation = await withTokenRotation<string>('kie', async (apiKey) => {
    calls.push(apiKey)
    return 'hasil-pool'
  }, { requiredCredits: 20 })
  assert.equal(rotation.ok, true)
  assert.deepEqual(calls, [SERVER_KEY])
  assert.equal(rotation.triedKeys, 1)
})

// ── 3. Suno: plumbing chargeId + harga pool ────────────────────────────────

test('sunoUpstreamModel: generate & cover memakai slug Kie yang benar', () => {
  assert.equal(sunoUpstreamModel('simple'), 'ai-music-api/generate')
  assert.equal(sunoUpstreamModel('custom'), 'ai-music-api/generate')
  assert.equal(sunoUpstreamModel('cover'), 'ai-music-api/upload-and-cover-audio')
})

test('KIE_MODEL_PRICES: Suno tercantum Rp 1.500 (bisa diubah admin)', () => {
  assert.equal(KIE_MODEL_PRICES['ai-music-api/generate'], 1500)
  assert.equal(KIE_MODEL_PRICES['ai-music-api/upload-and-cover-audio'], 1500)
})

test('submitSunoMusic: chargeId diteruskan sebagai header X-Provider-Charge (pool)', async () => {
  const seen: Array<{ body: any; headers: Record<string, string> }> = []
  globalThis.fetch = (async (_url: string, opts: any) => {
    seen.push({ body: JSON.parse(String(opts?.body || '{}')), headers: opts?.headers || {} })
    return { ok: true, json: async () => ({ ok: true, data: { taskId: 'task_suno_1' } }) }
  }) as any
  const id = await submitSunoMusic({
    provider: 'kie',
    apiKey: SERVER_KEY,
    model: 'V6',
    mode: 'simple',
    instrumental: false,
    prompt: 'lagu tes',
  }, 123)
  assert.equal(id, 'task_suno_1')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].body.action, 'submit')
  assert.equal(seen[0].headers['X-Provider-Charge'], '123')
})

test('submitSunoMusic: kunci member tanpa chargeId → tanpa header tiket', async () => {
  const seen: Array<{ body: any; headers: Record<string, string> }> = []
  globalThis.fetch = (async (_url: string, opts: any) => {
    seen.push({ body: JSON.parse(String(opts?.body || '{}')), headers: opts?.headers || {} })
    return { ok: true, json: async () => ({ ok: true, data: { taskId: 'task_suno_2' } }) }
  }) as any
  const id = await submitSunoMusic({
    provider: 'kie',
    apiKey: 'member-key-9',
    model: 'V6',
    mode: 'simple',
    instrumental: true,
  })
  assert.equal(id, 'task_suno_2')
  // Kunci member dikirim di body (bukan header Authorization) — dan tanpa
  // header tiket X-Provider-Charge yang hanya dipakai jalur token server.
  assert.equal(seen[0].body.apiKey, 'member-key-9')
  assert.equal(seen[0].headers['X-Provider-Charge'], undefined)
  assert.equal(seen[0].headers.Authorization, undefined)
})

test('pollSunoMusic: sukses + resultJson → trek terbaca', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({
      ok: true,
      data: {
        state: 'success',
        resultJson: JSON.stringify({ sunoData: [{ audio_url: 'https://x/a.mp3', title: 'Lagu 1', tags: 'Pop' }] }),
      },
    }),
  })) as any
  const res = await pollSunoMusic('kie', SERVER_KEY, 'task_suno_1', 123)
  assert.equal(res.state, 'success')
  assert.equal(res.tracks.length, 1)
  assert.equal(res.tracks[0].audioUrl, 'https://x/a.mp3')
})
