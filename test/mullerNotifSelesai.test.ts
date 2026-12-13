/**
 * SEGEL: notifikasi Telegram generate Muller terpasang di relay status task
 * (idempoten per task), mencakup semua halaman Muller.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

process.env.ARKXMOTION_DB_PATH = ':memory:'
const { statusTaskMullerSelesai, catatTaskMuller, notifMullerSelesai } = await import('../server/routes/publicMuller.ts')

test('status task Muller dianggap selesai', () => {
  for (const st of ['completed', 'SUCCEEDED', 'success', 'done', 'finished', 'ready']) assert.equal(statusTaskMullerSelesai(st), true, st)
  for (const st of ['processing', 'queued', 'failed', '', 'error']) assert.equal(statusTaskMullerSelesai(st), false, st)
})

test('relay memanggil notif sekali per task dengan data wallet', () => {
  const s = readFileSync(new URL('../server/routes/publicMuller.ts', import.meta.url), 'utf8')
  assert.ok(s.includes("CREATE TABLE IF NOT EXISTS generate_notified"), 'penanda idempoten ada')
  assert.ok(s.includes("INSERT OR IGNORE INTO generate_notified"), 'klaim sekali per job')
  assert.ok(s.includes('alertGenerateBerhasil'), 'memanggil notif Telegram')
  assert.ok(s.includes('muller_usage WHERE id = ?'), 'model & biaya dari usage')
  assert.ok(s.includes('catatTaskMuller'), 'task dicatat saat dibuat (model tersimpan)')
  assert.ok(s.includes("jalur.startsWith('/tasks/')"), 'dipasang di jalur polling status')
})

test('notif sekali per task walau polling berkali-kali', () => {
  catatTaskMuller({ jobId: 'uji-task-1', userId: 1, model: 'kling-4-0' })
  assert.equal(notifMullerSelesai({ jobId: 'uji-task-1', userId: 1, usageId: null }), true)
  assert.equal(notifMullerSelesai({ jobId: 'uji-task-1', userId: 1, usageId: null }), false)
  // Task lain tetap dapat notif sendiri.
  assert.equal(notifMullerSelesai({ jobId: 'uji-task-2', userId: 1, usageId: null }), true)
  // Tanpa identitas tidak dikirim.
  assert.equal(notifMullerSelesai({ jobId: 'uji-task-3', userId: null, usageId: null }), false)
})
