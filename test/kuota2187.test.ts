import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { isNexabotStockEmptyText } from '../server/lib/nexabotStock.ts'
import { jobStatusFromBody } from '../server/lib/nexabotBrowserAdapter.ts'
import { PROCESSING_MAX_AGE_MS } from '../server/lib/nexabotOrchestratorWorker.ts'
import { BULK_MAKS_POLL_MS } from '../server/lib/affiliateBulkWorker.ts'

after(() => bersihkanTempDb())

// Insiden 28 Des 2026: job member #2187 PROCESSING 17m53s lalu FAILED
// "Server quota is currently exhausted", Admin #2189 PROCESSING 5:05
// belum FINALIZING, Dracin Retry gagal diunduh tanpa sebab terlihat.
test('teks kuota server persis insiden terdeteksi stok kosong', () => {
  assert.equal(isNexabotStockEmptyText('Server quota is currently exhausted. Try again in a little while.'), true)
  assert.equal(isNexabotStockEmptyText('quota exceeded'), true)
  assert.equal(isNexabotStockEmptyText('rate limit, try again'), false)
})

test('kuota habis saat status processing langsung failed, bukan ditahan', () => {
  const st = jobStatusFromBody(JSON.stringify({
    ok: true,
    job: { id: 'q', status: 'processing', error: 'Server quota is currently exhausted. Try again in a little while. Credits are refunded automatically' },
  }))
  assert.equal(st.state, 'failed')
  assert.match(st.error || '', /quota/i)
  const antre = jobStatusFromBody(JSON.stringify({
    ok: true, job: { id: 'q2', status: 'queued', message: 'Server quota is currently exhausted' },
  }))
  assert.equal(antre.state, 'failed')
  // Processing sehat tanpa teks kuota tetap processing.
  const sehat = jobStatusFromBody(JSON.stringify({ ok: true, job: { id: 'y', status: 'processing' } }))
  assert.equal(sehat.state, 'processing')
})

test('cap render PROCESSING 10 menit, bukan 45/20 menit menggantung', () => {
  assert.equal(PROCESSING_MAX_AGE_MS, 10 * 60 * 1000)
  assert.equal(BULK_MAKS_POLL_MS, 10 * 60 * 1000)
  const animasi = fs.readFileSync(new URL('../server/lib/animasiWorker.ts', import.meta.url), 'utf8')
  assert.match(animasi, /const MAKS_POLL_MS = 10 \* 60 \* 1000/)
})

test('kuota submit pindah lane + session ditandai, poll gagal kuota ditandai', () => {
  const router = fs.readFileSync(new URL('../server/lib/nexabotMultiSessionRouter.ts', import.meta.url), 'utf8')
  assert.match(router, /err\?\.status === 429 && !isNexabotStockEmptyText/)
  assert.match(router, /err\?\.status === 402 \|\| isNexabotStockEmptyText/)
  assert.match(router, /setHealth\(session\.id, 'UNHEALTHY', 'NO_CREDIT'\)/)
  const orch = fs.readFileSync(new URL('../server/lib/nexabotOrchestratorWorker.ts', import.meta.url), 'utf8')
  assert.match(orch, /isNexabotStockEmptyText\(String\(status\.error/)
  assert.match(orch, /refundNexabotUsageId\(Number\(row\.charge_usage_id\)\)/)
})

test('gagal unduh dracin menyebut sebab, 404 terminal refund', () => {
  const animasi = fs.readFileSync(new URL('../server/lib/animasiWorker.ts', import.meta.url), 'utf8')
  assert.match(animasi, /gagal diunduh \(\$\{sebabUnduh\}\)/)
  assert.match(animasi, /HTTP 404/)
  assert.match(animasi, /saldo scene ini dikembalikan/)
  const arkx = fs.readFileSync(new URL('../server/lib/arkxNexabot.ts', import.meta.url), 'utf8')
  assert.match(arkx, /unduh job .* HTTP \$\{response\.status\}/)
})
