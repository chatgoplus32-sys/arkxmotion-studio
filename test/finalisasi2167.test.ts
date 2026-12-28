import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  WM_CHILD_SLOT_WAIT_MS,
  WM_CHILD_TIMEOUT_MS,
  WM_ENGINE_SLOT_WAIT_MS,
  WM_ENGINE_TIMEOUT_MS,
} from '../server/lib/watermarkCleaner.ts'

after(() => bersihkanTempDb())

// Insiden job #2167 (28 Des 2026): FINALIZING >4 menit padahal fix
// f9c8e7a membatasi engine resmi 45 detik. Akar: lapisan luar longgar —
// antre slot child tanpa batas, child cleaning 30 menit, 3 geometri
// encode + lintasan bergerak, unduh 180s, simpan R2 120s.
// Target user: finalisasi total keras <=60 detik, selalu terminal.
test('semua lapisan cleaning dibatasi, total slot+child <=45 detik', () => {
  assert.ok(WM_CHILD_SLOT_WAIT_MS <= 5_000, `antre slot child ${WM_CHILD_SLOT_WAIT_MS}ms`)
  assert.ok(WM_CHILD_TIMEOUT_MS <= 40_000, `child cleaning ${WM_CHILD_TIMEOUT_MS}ms`)
  assert.ok(WM_CHILD_SLOT_WAIT_MS + WM_CHILD_TIMEOUT_MS <= 45_000)
  assert.ok(WM_ENGINE_TIMEOUT_MS <= 30_000, `engine ${WM_ENGINE_TIMEOUT_MS}ms`)
  assert.ok(WM_ENGINE_SLOT_WAIT_MS <= 5_000, `antre slot engine ${WM_ENGINE_SLOT_WAIT_MS}ms`)
})

test('cleaning geminiKhusus satu geometri, tanpa fallback bergerak kedua', () => {
  const src = fs.readFileSync(new URL('../server/lib/watermarkCleaner.ts', import.meta.url), 'utf8')
  assert.match(src, /const upaya = ranked\.slice\(0, 1\)/)
  assert.doesNotMatch(src, /gemini-statis-gagal-bergerak/)
  assert.match(src, /opts\?\.geminiKhusus \? WM_CHILD_TIMEOUT_MS/)
})

test('orchestrator finalisasi deadline 60 detik + retry hanya dalam jendela', () => {
  const src = fs.readFileSync(new URL('../server/lib/nexabotOrchestratorWorker.ts', import.meta.url), 'utf8')
  assert.match(src, /FINALIZE_DEADLINE_MS = 60_000/)
  assert.match(src, /Promise\.race\(\[\s*finalizeCompletedJobDalam/)
  assert.match(src, /umurFinalisasiMs > FINALIZE_DEADLINE_MS/)
  // Unduh hasil budget 45 detik/percobaan bergantian sumber (seperti
  // dracin c5e2cac), simpan tetap 15 detik, total race tetap 60 detik.
  assert.match(src, /AbortSignal\.timeout\(45_000\)/)
  assert.match(src, /timeoutMs: 15_000/)
  // Watermark gate tetap: applied=false tidak pernah disimpan.
  assert.match(src, /if \(!bersih\.applied\)/)
})
