import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jedaPollSceneBerikutnya, konkurensiPekerjaScene } from '../server/lib/animasiWorker.js'
import { buatSemaphore } from '../server/lib/affiliateBulkWorker.js'

test('poll scene Animasi/Dracin rapat di awal seperti Generate', () => {
  assert.equal(jedaPollSceneBerikutnya(0), 2_000)
  assert.equal(jedaPollSceneBerikutnya(59_000), 2_000)
  assert.equal(jedaPollSceneBerikutnya(60_000), 4_000)
  assert.equal(jedaPollSceneBerikutnya(180_000), 8_000)
})

test('semaphore finalisasi mengikuti batas dinamis pool', async () => {
  let batas = 1
  const sem = buatSemaphore(() => batas)
  const lepas1 = await sem.acquire()
  batas = 2
  const lepas2 = await sem.acquire()
  lepas1(); lepas2()
})

test('pekerja scene pool+2: scene berikut submit saat lane bebas, tidak nunggu finalisasi', () => {
  assert.equal(konkurensiPekerjaScene(4, 6), 6)
  assert.equal(konkurensiPekerjaScene(7, 6), 6)
  assert.equal(konkurensiPekerjaScene(4, 3), 3)
  assert.equal(konkurensiPekerjaScene(1, 6), 3)
})
