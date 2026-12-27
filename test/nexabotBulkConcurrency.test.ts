// ─── Video bulk Affiliate Automation berjalan bersamaan ────────────────────
// Setelan admin (app_settings / env NEXABOT_BULK_CONCURRENCY, default 4 = akun pool)
// dan angka efektif yang dibatasi jumlah akun pool NexaBot.
import { bersihkanTempDb } from './helpers/tempDb.ts'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import db from '../server/db.ts'
import {
  BULK_CONCURRENCY_DEFAULT,
  BULK_CONCURRENCY_SETTING,
  bulkConcurrencyEfektif,
  getNexabotBulkConcurrency,
  setNexabotBulkConcurrency,
  nexabotRealParallelism,
} from '../server/lib/nexabotQueueSettings.ts'

after(() => bersihkanTempDb())

function hapusSetelan(): void {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(BULK_CONCURRENCY_SETTING)
}

test('bulk concurrency: default 4 (semua lane pool), simpan + baca kembali, batas 1..20 ditolak', () => {
  hapusSetelan()
  delete process.env.NEXABOT_BULK_CONCURRENCY
  assert.equal(getNexabotBulkConcurrency(), BULK_CONCURRENCY_DEFAULT)
  assert.equal(getNexabotBulkConcurrency(), 4)

  assert.equal(setNexabotBulkConcurrency(3), 3)
  assert.equal(getNexabotBulkConcurrency(), 3)

  assert.throws(() => setNexabotBulkConcurrency(0), /antara 1 dan 20/)
  assert.throws(() => setNexabotBulkConcurrency(21), /antara 1 dan 20/)
  assert.throws(() => setNexabotBulkConcurrency('banyak'), /antara 1 dan 20/)
  // Nilai tak valid tidak mengubah yang tersimpan.
  assert.equal(getNexabotBulkConcurrency(), 3)
  hapusSetelan()
})

test('bulk concurrency: env dipakai bila app_settings kosong', () => {
  hapusSetelan()
  const semula = process.env.NEXABOT_BULK_CONCURRENCY
  try {
    process.env.NEXABOT_BULK_CONCURRENCY = '4'
    assert.equal(getNexabotBulkConcurrency(), 4)
    process.env.NEXABOT_BULK_CONCURRENCY = '99'
    assert.equal(getNexabotBulkConcurrency(), 20, 'env ikut di-clamp 1..20')
    process.env.NEXABOT_BULK_CONCURRENCY = 'bukan-angka'
    assert.equal(getNexabotBulkConcurrency(), 4, 'env tak valid -> default')
  } finally {
    if (semula === undefined) delete process.env.NEXABOT_BULK_CONCURRENCY
    else process.env.NEXABOT_BULK_CONCURRENCY = semula
  }
  hapusSetelan()
})

test('bulk concurrency efektif: setelan dibatasi jumlah akun pool', () => {
  hapusSetelan()
  delete process.env.NEXABOT_BULK_CONCURRENCY
  const pool = nexabotRealParallelism()
  assert.equal(
    bulkConcurrencyEfektif(),
    Math.min(4, Math.max(1, pool)),
    'default 4 dibatasi pool (paling sedikit 1 supaya varian tetap diproses dan gagal lewat cek ketersediaan)',
  )
  setNexabotBulkConcurrency(20)
  assert.equal(
    bulkConcurrencyEfektif(),
    Math.min(20, Math.max(1, pool)),
    'setelan 20 tetap tidak melewati pool',
  )
  hapusSetelan()
})
