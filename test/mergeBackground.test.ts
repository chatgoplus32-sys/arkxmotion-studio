// Merge manual background (insiden 28 Des 2026 18:21 WIB): klik Gabung
// 6 scene error "The operation was aborted due to timeout" karena request
// HTTP menunggu ffmpeg 1080 preset medium selesai (klien 120 dtk).
// Sekarang POST /merge mengantre (202), worker menggabung, klien polling.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baca = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')
const worker = baca('server/lib/animasiWorker.ts')
const dracinRoute = baca('server/routes/dracin.ts')
const animasiRoute = baca('server/routes/animasi.ts')
const dracinPage = baca('src/pages/DracinPage.tsx')
const animasiPage = baca('src/pages/HealthAnimPage.tsx')

test('POST merge dracin+animasi 202 background, tidak menunggu ffmpeg', () => {
  for (const route of [dracinRoute, animasiRoute]) {
    assert.match(route, /antrekanMergeBatch\(id\)/)
    assert.match(route, /res\.status\(202\)/)
    assert.doesNotMatch(route, /await gabungBatchSelesai/)
  }
})

test('antre merge idempoten klik dobel + klaim atomik satu ffmpeg', () => {
  assert.match(worker, /merge_status === 'queued' \|\| batch\.merge_status === 'running'/)
  assert.match(worker, /SET merge_status = 'running'.*WHERE id = \? AND merge_status = 'queued'/)
  assert.match(worker, /mergeAktif\.has\(id\)/)
  // Restart di tengah merge diantrekan lagi, bukan menggantung.
  assert.match(worker, /merge_status = 'running' AND updated_at < datetime\('now', '-20 minutes'\)/)
})

test('UI polling merge background, bukan fetch menunggu 120 detik', () => {
  assert.match(dracinPage, /merge_status === 'queued' \|\| batch\.merge_status === 'running'/)
  assert.match(animasiPage, /merge_status === 'queued' \|\| batch\.merge_status === 'running'/)
  assert.doesNotMatch(dracinPage, /batches\/\$\{batchId\}\/merge`[\s\S]{0,200}120_000/)
})
