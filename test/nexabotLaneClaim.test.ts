// Latch lane NexaBot antar-proses via SQLite (nexabot_lane_claim).
// Dua koneksi better-sqlite3 ke file yang sama mensimulasikan proses api +
// worker: klaim atomik hanya boleh dimenangkan satu pihak.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', 'data', 'test-nexabot-lane-claim.db')
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default as any
const lane = await import('../server/lib/nexabotLaneClaim.js')

// Koneksi kedua = "proses lain" di atas file DB yang sama.
const conn2 = new Database(DB_PATH)
conn2.pragma('journal_mode = WAL')
conn2.pragma('busy_timeout = 5000')
const store2 = lane.createNexabotLaneClaimStore(conn2 as any)

after(() => {
  try { conn2.close() } catch { /* sudah tertutup */ }
  try { db.close() } catch { /* sudah tertutup */ }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true })
})

const T0 = 1_700_000_000_000

test('lane_key adalah sha256 kind+secret; secret mentah tidak dipersist', () => {
  lane.clearAllLanes()
  const secret = 'session=rahasia-uji; theme=dark'
  const hasil = lane.tryClaimLane({ kind: 'cookie', secret }, { ownerKind: 'relay', nowMs: T0 })
  assert.equal(hasil.ok, true)
  const row = db.prepare('SELECT * FROM nexabot_lane_claim').get() as any
  const harap = createHash('sha256').update(`cookie\0${secret}`).digest('hex')
  assert.equal(row.lane_key, harap)
  assert.ok(!JSON.stringify(row).includes(secret), 'secret tidak boleh muncul di baris DB')
  assert.equal(row.state, 'reserved')
  // Kunci lane lama shared memetakan ke lane yang sama.
  assert.equal(lane.laneClaimKey(`lane:cookie:${secret}`), harap)
  assert.notEqual(lane.laneClaimKey({ kind: 'api-key', secret }), harap)
})

test('dua koneksi berebut klaim: tepat satu menang', () => {
  lane.clearAllLanes()
  const kredensial = { kind: 'cookie', secret: 'cookie-berebut' }
  const a = lane.tryClaimLane(kredensial, { ownerKind: 'relay', nowMs: T0 })
  const b = store2.tryClaimLane(kredensial, { ownerKind: 'orchestrator', nowMs: T0 })
  assert.equal(a.ok, true)
  assert.equal(b.ok, false)
  if (!b.ok) assert.equal(b.busy.busy, true)
  // Advisory koneksi lain melihat kesibukan yang sama.
  assert.equal(store2.laneBusyDb(kredensial, T0).busy, true)
  // Sesudah pemilik melepas, pihak lain menang.
  if (a.ok) assert.equal(lane.releaseLane(a.claim), true)
  const c = store2.tryClaimLane(kredensial, { ownerKind: 'orchestrator', nowMs: T0 })
  assert.equal(c.ok, true)
})

test('lease reserved kedaluwarsa dicuri; CAS pemilik lama gagal', () => {
  lane.clearAllLanes()
  const kredensial = { kind: 'api-key', secret: 'kunci-lease' }
  const a = lane.tryClaimLane(kredensial, { leaseMs: 1_000, nowMs: T0 })
  assert.equal(a.ok, true)
  // Masih hidup: tidak bisa dicuri.
  assert.equal(store2.tryClaimLane(kredensial, { nowMs: T0 + 999 }).ok, false)
  // Kedaluwarsa: dicuri koneksi lain.
  const b = store2.tryClaimLane(kredensial, { nowMs: T0 + 1_001 })
  assert.equal(b.ok, true)
  if (a.ok) assert.equal(lane.markLaneRunning(a.claim, 'job-lama', { nowMs: T0 + 1_002 }), false)
  if (b.ok) assert.equal(store2.markLaneRunning(b.claim, 'job-baru', { nowMs: T0 + 1_002 }), true)
  assert.equal(lane.laneBusyDb(kredensial, T0 + 1_003).jobId, 'job-baru')
})

test('lease reserved menutupi timeout aksi + buffer', () => {
  assert.equal(lane.laneLeaseMsForAction('submit'), 180_000 + 60_000)
  assert.equal(lane.laneLeaseMsForAction('generate'), 180_000 + 60_000)
  assert.equal(lane.laneLeaseMsForAction('image'), 300_000 + 60_000)
  assert.equal(lane.laneLeaseMsForAction('generators-image'), 300_000 + 60_000)
})

test('cooldown tidak menimpa running/reserved sah milik pihak lain', () => {
  lane.clearAllLanes()
  const kredensial = { kind: 'cookie', secret: 'cookie-cooldown' }
  const a = lane.tryClaimLane(kredensial, { nowMs: T0 })
  assert.equal(a.ok, true)
  // Reserved milik A: cooldown tanpa token / token salah ditolak.
  assert.equal(store2.cooldownLane(kredensial, 20_000, { nowMs: T0 }), false)
  assert.equal(store2.cooldownLane(kredensial, 20_000, { nowMs: T0, token: 'token-salah' }), false)
  assert.equal(lane.getLaneClaim(kredensial)?.state, 'reserved')
  if (a.ok) assert.equal(lane.markLaneRunning(a.claim, 'job-cd', { nowMs: T0 }), true)
  // Running sah: cooldown pihak lain tetap ditolak, job tetap tercatat.
  assert.equal(store2.cooldownLane(kredensial, 20_000, { nowMs: T0 + 1_000 }), false)
  const sibuk = lane.laneBusyDb(kredensial, T0 + 1_000)
  assert.equal(sibuk.busy, true)
  assert.equal(sibuk.reason, 'job')
  assert.equal(sibuk.jobId, 'job-cd')
  // Sesudah job selesai, cooldown bisa dipasang dan menahan klaim baru.
  assert.equal(lane.finishLaneByJobId('job-cd'), true)
  assert.equal(store2.cooldownLane(kredensial, 20_000, { nowMs: T0 + 2_000 }), true)
  assert.equal(lane.tryClaimLane(kredensial, { nowMs: T0 + 3_000 }).ok, false)
  assert.equal(lane.laneBusyDb(kredensial, T0 + 3_000).reason, 'cooldown')
  // Cooldown lewat: klaim menang lagi.
  assert.equal(lane.tryClaimLane(kredensial, { nowMs: T0 + 22_001 }).ok, true)
})

test('pemilik reserved boleh mengubah klaimnya menjadi cooldown', () => {
  lane.clearAllLanes()
  const kredensial = { kind: 'cookie', secret: 'cookie-cd-sendiri' }
  const a = lane.tryClaimLane(kredensial, { nowMs: T0 })
  assert.equal(a.ok, true)
  if (a.ok) {
    assert.equal(
      lane.cooldownLane(kredensial, 20_000, { nowMs: T0, token: a.claim.token }),
      true,
    )
  }
  assert.equal(lane.getLaneClaim(kredensial)?.state, 'cooldown')
  assert.equal(store2.tryClaimLane(kredensial, { nowMs: T0 + 1_000 }).ok, false)
})

test('finish by provider_job_id oleh bukan pemilik membebaskan lane', () => {
  lane.clearAllLanes()
  const kredensial = { kind: 'cookie', secret: 'cookie-finish' }
  const a = lane.tryClaimLane(kredensial, { nowMs: T0 })
  assert.equal(a.ok, true)
  if (a.ok) assert.equal(lane.markLaneRunning(a.claim, 'job-finish', { nowMs: T0 }), true)
  // Proses lain (poller) yang membuktikan job terminal membebaskan lane.
  assert.equal(store2.finishLaneByJobId('job-finish'), true)
  assert.equal(lane.laneBusyDb(kredensial, T0 + 1_000).busy, false)
  assert.equal(store2.finishLaneByJobId('job-finish'), false, 'idempoten')
  assert.equal(store2.tryClaimLane(kredensial, { nowMs: T0 + 1_000 }).ok, true)
})

test('heartbeat di-throttle dan lease dikepit maxHold', () => {
  lane.clearAllLanes()
  const kredensial = { kind: 'cookie', secret: 'cookie-heartbeat' }
  const idleMs = 120_000
  const maxHoldMs = 300_000
  const a = lane.tryClaimLane(kredensial, { nowMs: T0 })
  assert.equal(a.ok, true)
  if (a.ok) {
    assert.equal(lane.markLaneRunning(a.claim, 'job-hb', { nowMs: T0, idleMs, maxHoldMs }), true)
  }
  const leaseAwal = lane.getLaneClaim(kredensial)?.lease_until
  assert.equal(leaseAwal, T0 + idleMs)
  // Poll rapat di bawah throttle: tercatat hidup, tanpa tulis lease baru.
  assert.equal(
    store2.heartbeatLaneByJobId('job-hb', { nowMs: T0 + 5_000, idleMs, maxHoldMs }),
    true,
  )
  assert.equal(lane.getLaneClaim(kredensial)?.lease_until, leaseAwal)
  // Heartbeat sah memperpanjang lease idle...
  assert.equal(
    store2.heartbeatLaneByJobId('job-hb', { nowMs: T0 + 60_000, idleMs, maxHoldMs }),
    true,
  )
  assert.equal(lane.getLaneClaim(kredensial)?.lease_until, T0 + 180_000)
  // ...tetapi tidak pernah melewati claimed_at + maxHold.
  assert.equal(
    store2.heartbeatLaneByJobId('job-hb', { nowMs: T0 + 240_000, idleMs, maxHoldMs }),
    true,
  )
  assert.equal(lane.getLaneClaim(kredensial)?.lease_until, T0 + maxHoldMs)
  // Lewat maxHold heartbeat tidak menghidupkan lagi; lane bisa diklaim.
  assert.equal(
    store2.heartbeatLaneByJobId('job-hb', { nowMs: T0 + maxHoldMs + 1, idleMs, maxHoldMs }),
    false,
  )
  assert.equal(lane.tryClaimLane(kredensial, { nowMs: T0 + maxHoldMs + 1 }).ok, true)
})

test('submit ambigu: hold running-unknown lease idle pendek lalu bebas', () => {
  lane.clearAllLanes()
  const kredensial = { kind: 'cookie', secret: 'cookie-ambigu' }
  const a = lane.tryClaimLane(kredensial, { nowMs: T0 })
  assert.equal(a.ok, true)
  if (a.ok) assert.equal(lane.holdLaneUnknown(a.claim, { nowMs: T0 }), true)
  const row = lane.getLaneClaim(kredensial)
  assert.equal(row?.state, 'running')
  assert.equal(row?.provider_job_id, null)
  assert.equal(row?.lease_until, T0 + 120_000, 'lease idle 2 menit')
  assert.equal(store2.tryClaimLane(kredensial, { nowMs: T0 + 60_000 }).ok, false)
  assert.equal(store2.tryClaimLane(kredensial, { nowMs: T0 + 120_001 }).ok, true)
})

test('admin clear membebaskan semua state; advisory tidak mencuri baris', () => {
  lane.clearAllLanes()
  const a = lane.tryClaimLane({ kind: 'cookie', secret: 'clear-1' }, { nowMs: T0 })
  const b = lane.tryClaimLane({ kind: 'cookie', secret: 'clear-2' }, { nowMs: T0 })
  assert.equal(a.ok && b.ok, true)
  if (b.ok) lane.markLaneRunning(b.claim, 'job-clear', { nowMs: T0 })
  lane.cooldownLane({ kind: 'api-key', secret: 'clear-3' }, 60_000, { nowMs: T0 })
  // Advisory pada lane kedaluwarsa tidak menghapus baris.
  const c = lane.tryClaimLane({ kind: 'api-key', secret: 'clear-4' }, { leaseMs: 1_000, nowMs: T0 })
  assert.equal(c.ok, true)
  assert.equal(lane.laneBusyDb({ kind: 'api-key', secret: 'clear-4' }, T0 + 2_000).busy, false)
  assert.ok(lane.getLaneClaim({ kind: 'api-key', secret: 'clear-4' }), 'baris advisory tidak dihapus')

  const hasil = store2.clearAllLanes()
  assert.deepEqual(hasil, { jobs: 1, reserved: 2, cooldowns: 1, total: 4 })
  assert.equal(lane.laneBusyDb({ kind: 'cookie', secret: 'clear-2' }, T0).busy, false)
  assert.equal(lane.tryClaimLane({ kind: 'cookie', secret: 'clear-2' }, { nowMs: T0 }).ok, true)
  assert.deepEqual(lane.clearAllLanes(), { jobs: 0, reserved: 1, cooldowns: 0, total: 1 })
})
