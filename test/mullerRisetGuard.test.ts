// ─── Penjaga refund riset Muller ────────────────────────────────────────────
// Riset TikTok Shop memotong 300 Kredit sebelum ambil data. Karena riset tidak
// punya ID job, relay mencatat bukti server `riset:<usage_id>` di tiket hanya
// bila jawaban berbayar benar-benar diterima (cost > 0). Test ini memastikan
// refund klien DITOLAK setelah itu, dan tetap diizinkan untuk jalur
// gratis/gagal yang belum ada bukti hasil.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(os.tmpdir(), `arkxmotion-muller-riset-guard-${process.pid}-${Date.now()}.db`)
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default as any
const { canClientRefund } = await import('../server/lib/refundGuard.js')

after(() => {
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

function buatUsage(marker?: string | null): number {
  db.prepare('INSERT INTO users (email, password, name, role, approved) VALUES (?, ?, ?, ?, ?)')
    .run(`riset-${marker ?? 'kosong'}-${Math.random().toString(36).slice(2)}@test.local`, 'x', 'Riset', 'user', 1)
  const uid = Number((db.prepare('SELECT last_insert_rowid() AS id').get() as any).id)
  const usage = db.prepare('INSERT INTO muller_usage (user_id, model, cost, units, status) VALUES (?, ?, ?, ?, ?)')
    .run(uid, 'riset', 300, 1, 'used')
  const usageId = Number(usage.lastInsertRowid)
  if (marker !== undefined) {
    db.prepare(`
      INSERT INTO provider_charge_ticket
        (provider, usage_id, user_id, max_jobs, used_jobs, last_job_id, created_at, updated_at)
      VALUES ('muller', ?, ?, 1, 1, ?, ?, ?)
    `).run(usageId, uid, marker, Date.now() - 11 * 60 * 1000, Date.now() - 11 * 60 * 1000)
  }
  return usageId
}

test('refund riset: tanpa tiket / tiket tanpa bukti hasil → diizinkan', () => {
  assert.equal(canClientRefund('muller', buatUsage(undefined) as any).ok, true)
  assert.equal(canClientRefund('muller', buatUsage(null) as any).ok, true)
})

test('refund riset: bukti hasil server (cost > 0) → DITOLAK', () => {
  const usageId = buatUsage(`riset:${0}`) // marker diganti di bawah supaya unik
  const marker = `riset:${usageId}`
  db.prepare("UPDATE provider_charge_ticket SET last_job_id = ? WHERE provider = 'muller' AND usage_id = ?").run(marker, usageId)
  const gate = canClientRefund('muller', usageId)
  assert.equal(gate.ok, false)
  assert.match(!gate.ok ? gate.error : '', /sudah membuat job|tidak bisa di-refund/)
})

test('refund riset: ID job biasa juga tetap diblokir (regresi jalur generate)', () => {
  const usageId = buatUsage('MLR-TEST-0001')
  assert.equal(canClientRefund('muller', usageId).ok, false)
})
