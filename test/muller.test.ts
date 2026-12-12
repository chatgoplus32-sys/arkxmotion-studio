// ─── ARKX Muller: normalisasi katalog & status task ────────────────────────
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const { normalizeMullerModels, mullerModelMeta, mullerTaskId, mullerOutputUrl, mullerStatus } = await import('../src/lib/muller.js')

test('normalisasi /models: array polos, dibungkus models/data, string, buang kosong', () => {
  assert.deepEqual(normalizeMullerModels([{ id: 'kling-4-0', name: 'Kling 4.0', kind: 'video' }, 'wan-3-0', {}]).map((m) => m.id), ['kling-4-0', 'wan-3-0'])
  assert.deepEqual(normalizeMullerModels({ models: [{ model: 'seedance-2-5' }] }).map((m) => m.id), ['seedance-2-5'])
  assert.deepEqual(normalizeMullerModels({ data: [{ id: 'a' }] }).map((m) => m.id), ['a'])
  assert.deepEqual(normalizeMullerModels({ data: { models: [{ id: 'b' }] } }).map((m) => m.id), ['b'])
  assert.deepEqual(normalizeMullerModels(null), [])
})

test('meta model: mode/durasi/resolusi/aspek dari berbagai bentuk', () => {
  const meta = mullerModelMeta({
    id: 'x', raw: {
      modes: [{ id: 't2v' }, 'i2v'],
      durations: [5, 10, { duration: 15 }],
      resolutions: ['720p', '1080p'],
      aspect_ratio: ['9:16', '16:9'],
    },
  })
  assert.deepEqual(meta.modes, ['t2v', 'i2v'])
  assert.deepEqual(meta.durations, [5, 10, 15])
  assert.deepEqual(meta.resolutions, ['720p', '1080p'])
  assert.deepEqual(meta.aspects, ['9:16', '16:9'])
  assert.deepEqual(mullerModelMeta(null), { modes: [], durations: [], resolutions: [], aspects: [], images: { min: 0, max: 0 }, video: { required: false, maxSeconds: 0 }, audio: { required: false, maxSeconds: 0 } })
})

test('ID task, URL hasil, dan status dari bentuk respons Muller', () => {
  assert.equal(mullerTaskId({ id: 't1' }), 't1')
  assert.equal(mullerTaskId({ data: { task_id: 't2' } }), 't2')
  assert.equal(mullerTaskId({ task: { id: 't3' } }), 't3')
  assert.equal(mullerTaskId({}), '')

  assert.equal(mullerOutputUrl({ output: { url: 'https://cdn.x/hasil.mp4' } }), 'https://cdn.x/hasil.mp4')
  assert.equal(mullerOutputUrl({ data: { result_url: 'https://cdn.x/g.png' } }), 'https://cdn.x/g.png')
  assert.equal(mullerOutputUrl({ output: { url: 'bukan-url' } }), '')

  assert.equal(mullerStatus({ status: 'processing' }), 'processing')
  assert.equal(mullerStatus({ status: 'completed' }), 'success')
  assert.equal(mullerStatus({ output: { url: 'https://cdn.x/v.mp4' } }), 'success')
  assert.equal(mullerStatus({ data: { status: 'failed' } }), 'failed')
})

test('segel: relay tetap ke host Muller, kunci server lewat providerMasterKey + tiket wallet', () => {
  const relay = fs.readFileSync('server/routes/publicMuller.ts', 'utf8')
  assert.match(relay, /mullerai\.id\/api\/open\/v1/)
  assert.ok(!/console\.log/.test(relay), 'relay tidak boleh mencatat apa pun (kunci)')
  // Kunci induk tidak dibaca manual di relay; keputusan kredensial dan tiket
  // walletnya lewat providerRelay, dan kunci server hidup di providerMasterKey.
  assert.ok(!relay.includes('muller_master_api_key'), 'relay tidak boleh membaca kunci server langsung')
  assert.match(relay, /decideCredential\('muller'/)
  assert.match(relay, /noteChargeTicketJob\('muller'/)
  assert.match(fs.readFileSync('server/lib/providerMasterKey.ts', 'utf8'), /muller_master_api_key/)
  // Bukan menu sidebar: diakses dari kartu provider di Image to Video.
  const sidebar = fs.readFileSync('src/components/layout/Sidebar.tsx', 'utf8')
  assert.ok(!sidebar.includes("'/generate/muller'"), 'Muller tidak boleh jadi menu sidebar sendiri')
  const i2v = fs.readFileSync('src/pages/ImageToVideo.tsx', 'utf8')
  assert.ok(i2v.includes("to=\"/generate/muller\""), 'kartu Muller harus ada di Image to Video')
})
