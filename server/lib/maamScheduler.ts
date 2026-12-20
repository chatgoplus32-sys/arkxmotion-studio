/**
 * Jadwal otomatis tim MAAM ("karyawan AI bekerja sendiri").
 *
 * Satu baris = satu grup + perintah + interval menit. Scheduler berjalan
 * in-process (pola yang sama dengan queue worker): cek tiap menit, jalankan
 * yang jatuh tempo, lalu geser next_run_at. Bila grup masih punya run
 * berjalan, jadwal ditunda 5 menit agar tidak menumpuk run paralel.
 */
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import { startGroupRun } from './maamOrchestrator.js'
import { maamEnabled } from './maamConfig.js'

ensureMaamTables()

export interface MaamSchedule {
  id: number
  groupId: number
  groupName?: string
  prompt: string
  intervalMinutes: number
  enabled: boolean
  nextRunAt: number
  lastRunAt: string | null
  lastStatus: string
  lastError: string
}

export const MIN_SCHEDULE_MINUTES = 5
export const MAX_SCHEDULE_MINUTES = 60 * 24 * 30

/** Interval dijepit 5 menit … 30 hari; nilai ngawur jatuh ke harian. */
export function clampScheduleInterval(value: unknown, fallback = 1440): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.max(MIN_SCHEDULE_MINUTES, Math.min(MAX_SCHEDULE_MINUTES, Math.round(n)))
}

interface ScheduleRow {
  id: number
  group_id: number
  group_name?: string
  prompt: string
  interval_minutes: number
  enabled: number
  next_run_at: number
  last_run_at: string | null
  last_status: string
  last_error: string
}

function toSchedule(row: ScheduleRow): MaamSchedule {
  return {
    id: row.id,
    groupId: row.group_id,
    groupName: row.group_name,
    prompt: row.prompt,
    intervalMinutes: row.interval_minutes,
    enabled: !!row.enabled,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    lastError: row.last_error,
  }
}

const SELECT_SCHEDULE = `
  SELECT s.id, s.group_id, g.name AS group_name, s.prompt, s.interval_minutes, s.enabled,
         s.next_run_at, s.last_run_at, s.last_status, s.last_error
  FROM maam_group_schedules s
  JOIN maam_groups g ON g.id = s.group_id AND g.user_id = s.user_id`

export function listMaamSchedules(userId: number, groupId?: number): MaamSchedule[] {
  const rows = groupId
    ? db.prepare(`${SELECT_SCHEDULE} WHERE s.user_id = ? AND s.group_id = ? ORDER BY s.id DESC`).all(userId, groupId)
    : db.prepare(`${SELECT_SCHEDULE} WHERE s.user_id = ? ORDER BY s.id DESC`).all(userId)
  return (rows as ScheduleRow[]).map(toSchedule)
}

export function getMaamSchedule(userId: number, id: number): MaamSchedule {
  const row = db.prepare(`${SELECT_SCHEDULE} WHERE s.user_id = ? AND s.id = ?`).get(userId, id) as ScheduleRow | undefined
  if (!row) throw new Error('not found')
  return toSchedule(row)
}

export function createMaamSchedule(
  userId: number,
  groupId: number,
  input: { prompt: string; intervalMinutes?: number; enabled?: boolean },
): MaamSchedule {
  const grup = db.prepare('SELECT id FROM maam_groups WHERE id = ? AND user_id = ?').get(groupId, userId)
  if (!grup) throw new Error('not found')
  const prompt = String(input.prompt || '').trim().slice(0, 4000)
  if (!prompt) throw new Error('Perintah jadwal tidak boleh kosong')
  const interval = clampScheduleInterval(input.intervalMinutes)
  const now = Date.now()
  const info = db.prepare(
    `INSERT INTO maam_group_schedules (user_id, group_id, prompt, interval_minutes, enabled, next_run_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(userId, groupId, prompt, interval, input.enabled === false ? 0 : 1, now + interval * 60_000)
  return getMaamSchedule(userId, Number(info.lastInsertRowid))
}

export function updateMaamSchedule(
  userId: number,
  id: number,
  patch: { prompt?: string; intervalMinutes?: number; enabled?: boolean },
): MaamSchedule {
  const lama = getMaamSchedule(userId, id)
  const sets: string[] = []
  const values: unknown[] = []
  if (patch.prompt !== undefined) {
    const prompt = String(patch.prompt).trim().slice(0, 4000)
    if (!prompt) throw new Error('Perintah jadwal tidak boleh kosong')
    sets.push('prompt = ?'); values.push(prompt)
  }
  if (patch.intervalMinutes !== undefined) {
    const interval = clampScheduleInterval(patch.intervalMinutes)
    sets.push('interval_minutes = ?', 'next_run_at = ?')
    values.push(interval, Date.now() + interval * 60_000)
  }
  if (patch.enabled !== undefined) {
    sets.push('enabled = ?'); values.push(patch.enabled ? 1 : 0)
    // Diaktifkan lagi setelah lama mati: jalankan cepat (1 menit), bukan
    // menunggu jadwal lama yang mungkin sudah lewat berhari-hari.
    if (patch.enabled && lama.nextRunAt < Date.now()) {
      sets.push('next_run_at = ?'); values.push(Date.now() + 60_000)
    }
  }
  if (sets.length === 0) return lama
  db.prepare(`UPDATE maam_group_schedules SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`)
    .run(...values, id, userId)
  return getMaamSchedule(userId, id)
}

export function deleteMaamSchedule(userId: number, id: number): void {
  const info = db.prepare('DELETE FROM maam_group_schedules WHERE id = ? AND user_id = ?').run(id, userId)
  if (info.changes === 0) throw new Error('not found')
}

export interface SchedulerTickResult {
  started: number
  skipped: number
  failed: number
}

/**
 * Jalankan jadwal yang jatuh tempo. `startRun` bisa diganti stub di test;
 * kegagalan satu jadwal tidak menghentikan jadwal lain.
 */
export async function runDueSchedules(
  now = Date.now(),
  deps: { startRun?: typeof startGroupRun } = {},
): Promise<SchedulerTickResult> {
  // Fitur dimatikan admin = jadwal ikut berhenti, bukan jalan diam-diam.
  if (!maamEnabled()) return { started: 0, skipped: 0, failed: 0 }
  const rows = db.prepare(
    `SELECT id, user_id, group_id, prompt, interval_minutes
     FROM maam_group_schedules
     WHERE enabled = 1 AND next_run_at <= ?
     ORDER BY next_run_at ASC LIMIT 10`,
  ).all(now) as Array<{ id: number; user_id: number; group_id: number; prompt: string; interval_minutes: number }>
  const hasil: SchedulerTickResult = { started: 0, skipped: 0, failed: 0 }
  for (const row of rows) {
    const intervalMs = Math.max(1, Number(row.interval_minutes) || 1440) * 60_000
    const sibuk = db.prepare(
      "SELECT 1 FROM maam_group_runs WHERE group_id = ? AND user_id = ? AND status = 'running' LIMIT 1",
    ).get(row.group_id, row.user_id)
    if (sibuk) {
      db.prepare("UPDATE maam_group_schedules SET next_run_at = ?, last_status = 'sibuk', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(now + 5 * 60_000, row.id)
      hasil.skipped += 1
      continue
    }
    try {
      await (deps.startRun ?? startGroupRun)(row.user_id, row.group_id, row.prompt)
      db.prepare(
        `UPDATE maam_group_schedules
         SET last_run_at = CURRENT_TIMESTAMP, last_status = 'dijalankan', last_error = '',
             next_run_at = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(now + intervalMs, row.id)
      hasil.started += 1
    } catch (e) {
      const pesan = e instanceof Error ? e.message.slice(0, 300) : 'Error'
      db.prepare(
        `UPDATE maam_group_schedules
         SET last_status = 'gagal', last_error = ?, next_run_at = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(pesan, now + intervalMs, row.id)
      hasil.failed += 1
    }
  }
  return hasil
}

/** Gerbang env: aktif di production, bisa dipaksa di dev lewat MAAM_SCHEDULER=1. */
export function maamSchedulerEnabled(): boolean {
  const raw = (process.env.MAAM_SCHEDULER ?? '').trim().toLowerCase()
  if (raw) return !['0', 'false', 'off', 'no'].includes(raw)
  return process.env.NODE_ENV === 'production'
}

let schedulerStarted = false

export function startMaamScheduler(): void {
  if (schedulerStarted) return
  schedulerStarted = true
  if (!maamSchedulerEnabled()) {
    console.log('[maam-scheduler] dimatikan (aktif di production; set MAAM_SCHEDULER=1 untuk memaksa).')
    return
  }
  const tick = () => {
    runDueSchedules()
      .then((r) => {
        if (r.started || r.skipped || r.failed) {
          console.log(`[maam-scheduler] tick: ${r.started} dijalankan, ${r.skipped} ditunda, ${r.failed} gagal`)
        }
      })
      .catch((err) => console.error('[maam-scheduler] tick gagal:', (err as Error)?.message || err))
  }
  setTimeout(tick, 30_000).unref()
  setInterval(tick, 60_000).unref()
}
