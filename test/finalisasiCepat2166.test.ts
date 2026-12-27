import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { WM_ENGINE_SLOT_WAIT_MS, WM_ENGINE_TIMEOUT_MS } from '../server/lib/watermarkCleaner.ts'

after(() => bersihkanTempDb())

// Insiden job #2166 (28 Des 2026): upstream selesai ~05:43, lane kosong,
// tapi UI PROCESSING >4m30s. Akar: fallback engine resmi watermark boleh
// menggantung 25 menit + antre slot semaphore 10 menit, dan orchestrator
// mengulang seluruh cleaning dari awal saat applied=false.
// Target user: render ~43s + bersih maks ~60s, total <1m45s.
test('engine resmi watermark tidak boleh menggantung menit-menitan', () => {
  assert.ok(WM_ENGINE_TIMEOUT_MS <= 45_000, `timeout engine ${WM_ENGINE_TIMEOUT_MS}ms`)
  assert.ok(WM_ENGINE_SLOT_WAIT_MS <= 10_000, `antre slot engine ${WM_ENGINE_SLOT_WAIT_MS}ms`)
})

test('orchestrator satu lintasan cleaning + timing finalisasi tercatat', () => {
  const src = fs.readFileSync(new URL('../server/lib/nexabotOrchestratorWorker.ts', import.meta.url), 'utf8')
  const panggilan = src.match(/cleanVideoIfVideo\(/g) || []
  assert.equal(panggilan.length, 1, 'cleaning tidak boleh diulang penuh di orchestrator')
  assert.match(src, /timing finalisasi job/)
})

test('activity menampilkan upstreamDoneAt + timing per tahap', () => {
  const src = fs.readFileSync(new URL('../server/routes/nexabotActivity.ts', import.meta.url), 'utf8')
  assert.match(src, /upstreamDoneAt: job\.upstreamDoneAt/)
  assert.match(src, /queueMs:/)
  assert.match(src, /renderMs:/)
  assert.match(src, /finalizeMs:/)
})
