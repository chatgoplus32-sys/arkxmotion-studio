// Lock slot per session Nexabot. Satu baris per session, dengan token unik
// dan lease supaya proses yang mati tidak mengunci session selamanya.
import db from '../db.js'

export const DEFAULT_LEASE_MS = 60_000

export interface SessionLock {
  sessionId: string
  lockToken: string | null
  jobId: number | null
  leaseUntil: number | null
  heartbeatAt: number | null
}

export function getSessionLock(sessionId: string): SessionLock | null {
  const row = db.prepare('SELECT * FROM nexabot_session_lock WHERE session_id = ?').get(sessionId) as any
  if (!row || !row.lock_token) return null
  return {
    sessionId: row.session_id,
    lockToken: row.lock_token ?? null,
    jobId: row.job_id ?? null,
    leaseUntil: row.lease_until ?? null,
    heartbeatAt: row.heartbeat_at ?? null,
  }
}

/**
 * Ambil slot secara atomik. Berhasil hanya bila tidak ada lock aktif atau
 * lease-nya sudah habis. Token unik memastikan hanya pemegang yang bisa
 * memperpanjang/melepas.
 */
export function acquireSessionLock(
  sessionId: string,
  token: string,
  jobId: number,
  leaseMs = DEFAULT_LEASE_MS,
  now = Date.now(),
): boolean {
  if (!sessionId || !token) return false
  const info = db.prepare(
    `INSERT INTO nexabot_session_lock (session_id, lock_token, job_id, lease_until, heartbeat_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       lock_token = excluded.lock_token,
       job_id = excluded.job_id,
       lease_until = excluded.lease_until,
       heartbeat_at = excluded.heartbeat_at
     WHERE nexabot_session_lock.lease_until IS NULL
        OR nexabot_session_lock.lease_until <= ?`,
  ).run(sessionId, token, jobId, now + leaseMs, now, now)
  return info.changes === 1
}

export function renewSessionLock(sessionId: string, token: string, leaseMs = DEFAULT_LEASE_MS): boolean {
  const now = Date.now()
  const info = db.prepare(
    `UPDATE nexabot_session_lock SET lease_until = ?, heartbeat_at = ?
     WHERE session_id = ? AND lock_token = ?`,
  ).run(now + leaseMs, now, sessionId, token)
  return info.changes === 1
}

export function releaseSessionLock(sessionId: string, token: string): boolean {
  const info = db.prepare(
    `UPDATE nexabot_session_lock
     SET lock_token = NULL, job_id = NULL, lease_until = NULL, heartbeat_at = NULL
     WHERE session_id = ? AND lock_token = ?`,
  ).run(sessionId, token)
  return info.changes === 1
}

/** Lepas lock yang lease-nya sudah habis. Mengembalikan jumlah yang dipulihkan. */
export function recoverStaleLocks(now = Date.now()): number {
  const info = db.prepare(
    `UPDATE nexabot_session_lock
     SET lock_token = NULL, job_id = NULL, lease_until = NULL, heartbeat_at = NULL
     WHERE lease_until IS NOT NULL AND lease_until <= ?`,
  ).run(now)
  return info.changes
}

/** Satu slot aktif bila lease lock masih hidup. */
export function activeLockCount(sessionId: string, now = Date.now()): number {
  const lock = getSessionLock(sessionId)
  return lock?.leaseUntil && lock.leaseUntil > now ? 1 : 0
}

/** Lock yang sedang dipegang job tertentu (dipakai finalizer). */
export function lockForJob(jobId: number): SessionLock | null {
  const row = db.prepare('SELECT * FROM nexabot_session_lock WHERE job_id = ?').get(jobId) as any
  if (!row) return null
  return {
    sessionId: row.session_id,
    lockToken: row.lock_token ?? null,
    jobId: row.job_id ?? null,
    leaseUntil: row.lease_until ?? null,
    heartbeatAt: row.heartbeat_at ?? null,
  }
}
