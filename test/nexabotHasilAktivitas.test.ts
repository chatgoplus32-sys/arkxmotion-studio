// Regresi celah tampilan hasil 27 Des 2026: job antrean global selesai
// (Admin/member) hanya tampil di Riwayat Generate, tidak di /hasil dan
// panel Aktivitas; sukses session tidak pernah tercatat.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const baca = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')

const { mapNexabotActivityResults } = await import('../src/lib/nexabotActivityResults.ts')

test('job antrean selesai dipetakan jadi hasil, yang belum bersih/selesai tidak', () => {
  const hasil = mapNexabotActivityResults([
    { id: 2123, model: 'seedance', queueStatus: 'COMPLETED', resultUrl: 'https://cdn.example/a.mp4', createdAt: 1000, completedAt: 2000 },
    { id: 2124, model: 'nano_banana', queueStatus: 'COMPLETED', resultUrl: '/files/b.png', createdAt: 1000, completedAt: 3000 },
    // Belum terminal / finalisasi watermark belum beres: resultUrl kosong,
    // tidak boleh tampil sebagai hasil unduh.
    { id: 2125, model: 'omni_flash', queueStatus: 'PROCESSING', resultUrl: '', createdAt: 1000, completedAt: null },
    { id: 2126, model: 'omni_flash', queueStatus: 'FAILED', resultUrl: 'https://cdn.example/berwatermark.mp4', createdAt: 1000, completedAt: 4000 },
    { id: 2127, model: 'seedance', queueStatus: 'COMPLETED', resultUrl: '', createdAt: 1000, completedAt: 5000 },
  ])
  assert.deepEqual(hasil.map((h) => h.jobId), [2124, 2123])
  assert.equal(hasil[0].kind, 'image')
  assert.equal(hasil[1].kind, 'video')
  assert.equal(hasil[1].createdAt, new Date(2000).toISOString())
})

test('/hasil dan panel Aktivitas sama-sama menggabung hasil antrean server', () => {
  const assets = baca('src/pages/Assets.tsx')
  assert.match(assets, /fetchNexabotActivityResults/)
  assert.match(assets, /nexabot-server/)
  const panel = baca('src/components/layout/GenerationIndicator.tsx')
  assert.match(panel, /fetchNexabotActivityResults/)
  // Satu modul bersama, bukan dua jalur fetch yang bisa drift.
  const modul = baca('src/lib/nexabotActivityResults.ts')
  assert.match(modul, /\/api\/nexabot\/activity/)
})

test('sukses session tercatat di worker + router dan ditampilkan jujur', () => {
  assert.match(baca('server/lib/nexabotSessionManager.ts'), /export function markSessionSuccess/)
  assert.match(baca('server/lib/nexabotSessionManager.ts'), /last_success_at = \?/)
  assert.match(baca('server/lib/nexabotOrchestratorWorker.ts'), /markSessionSuccess\(session\.id\)/)
  assert.match(baca('server/lib/nexabotMultiSessionRouter.ts'), /markSessionSuccess\(session\.id\)/)
  assert.match(baca('server/routes/nexabotSessionsAdmin.ts'), /lastSuccessAt: session\.lastSuccessAt/)
  assert.match(baca('src/pages/AdminNexabotSessions.tsx'), /sudah pulih/)
})
