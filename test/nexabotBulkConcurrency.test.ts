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

test('bulk concurrency: default dinamis mengikuti pool, simpan + baca kembali, batas 1..20 ditolak', () => {
  hapusSetelan()
  delete process.env.NEXABOT_BULK_CONCURRENCY
  // Pool kosong di DB uji: default 1 (bukan hardcode 4).
  assert.equal(getNexabotBulkConcurrency(), 1)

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
    assert.equal(getNexabotBulkConcurrency(), 1, 'env tak valid -> default dinamis pool kosong')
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
    Math.max(1, pool),
    'default dinamis = pool (paling sedikit 1 supaya varian tetap diproses dan gagal lewat cek ketersediaan)',
  )
  setNexabotBulkConcurrency(20)
  assert.equal(
    bulkConcurrencyEfektif(),
    Math.min(20, Math.max(1, pool)),
    'setelan 20 tetap tidak melewati pool',
  )
  hapusSetelan()
})

test('bulk concurrency: pool 7 akun -> default dan efektif 7 tanpa ubah kode', () => {
  hapusSetelan()
  delete process.env.NEXABOT_BULK_CONCURRENCY
  const akun = Array.from({ length: 7 }, (_, i) => ({
    id: `acc_bulk${i + 1}`, label: `Akun ${i + 1}`, cookie: `session=bulk${i + 1}; theme=dark`,
  }))
  db.prepare(`INSERT INTO app_settings (key, value) VALUES ('nexabot_master_accounts', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(akun))
  try {
    assert.equal(nexabotRealParallelism(), 7)
    assert.equal(getNexabotBulkConcurrency(), 7, 'default bulk mengikuti pool 7')
    assert.equal(bulkConcurrencyEfektif(), 7)
  } finally {
    db.prepare("DELETE FROM app_settings WHERE key = 'nexabot_master_accounts'").run()
  }
})
