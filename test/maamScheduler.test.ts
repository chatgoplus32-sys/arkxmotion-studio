/**
 * SEGEL jadwal otomatis tim MAAM:
 *  - jadwal milik satu user tidak terlihat/diubah user lain;
 *  - run jatuh tempo dijalankan, next_run_at bergeser sesuai interval;
 *  - grup yang masih punya run berjalan ditunda 5 menit (bukan dobel);
 *  - kegagalan start dicatat, jadwal tetap terjadwal ulang;
 *  - interval dijepit, perintah kosong ditolak.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-sched-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')
process.env.MAAM_ENABLED = '1'

const db = (await import('../server/db.ts')).default as any
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const { createMaamGroup } = await import('../server/lib/maamGroups.ts')
const {
  clampScheduleInterval,
  createMaamSchedule,
  deleteMaamSchedule,
  listMaamSchedules,
  runDueSchedules,
  updateMaamSchedule,
} = await import('../server/lib/maamScheduler.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

test.before(() => {
  ensureMaamTables()
  for (const id of [1, 2]) {
    db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
      .run(id, `sched${id}@test.local`, 'x', `User ${id}`)
  }
})

function due(id: number, at = Date.now() - 1000) {
  db.prepare('UPDATE maam_group_schedules SET next_run_at = ? WHERE id = ?').run(at, id)
}

test('interval dijepit 5 menit … 30 hari, nilai ngawur = harian', () => {
  assert.equal(clampScheduleInterval(60), 60)
  assert.equal(clampScheduleInterval(1), 5)
  assert.equal(clampScheduleInterval(999999), 60 * 24 * 30)
  assert.equal(clampScheduleInterval(0), 1440)
  assert.equal(clampScheduleInterval('abc'), 1440)
})

test('jadwal terpisah per user dan tidak bisa diubah user lain', async () => {
  const g1 = await createMaamGroup(1, { name: 'Tim Satu' })
  const g2 = await createMaamGroup(2, { name: 'Tim Dua' })
  const s = createMaamSchedule(1, g1.id, { prompt: 'Laporan pagi', intervalMinutes: 60 })

  assert.equal(listMaamSchedules(1).length, 1)
  assert.equal(listMaamSchedules(2).length, 0)
  assert.equal(listMaamSchedules(1)[0].prompt, 'Laporan pagi')
  assert.equal(listMaamSchedules(1, g1.id).length, 1)
  assert.equal(listMaamSchedules(1, g2.id).length, 0, 'grup user lain tidak ikut')

  assert.throws(() => updateMaamSchedule(2, s.id, { enabled: false }), /not found/)
  assert.throws(() => deleteMaamSchedule(2, s.id), /not found/)
  deleteMaamSchedule(1, s.id)
  assert.equal(listMaamSchedules(1).length, 0)
})

test('perintah kosong ditolak', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Kosong' })
  assert.throws(() => createMaamSchedule(1, g.id, { prompt: '   ' }), /tidak boleh kosong/)
})

test('jadwal jatuh tempo dijalankan dan dijadwalkan ulang', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Jalan' })
  const s = createMaamSchedule(1, g.id, { prompt: 'Riset harian', intervalMinutes: 60 })
  due(s.id)
  const dipanggil: Array<[number, number, string]> = []
  const now = Date.now()
  const hasil = await runDueSchedules(now, {
    startRun: (async (userId: number, groupId: number, prompt: string) => {
      dipanggil.push([userId, groupId, prompt])
      return { runId: 'uji' }
    }) as any,
  })
  assert.equal(hasil.started, 1)
  assert.deepEqual(dipanggil, [[1, g.id, 'Riset harian']])
  const sesudah = listMaamSchedules(1).find((x) => x.id === s.id)!
  assert.equal(sesudah.lastStatus, 'dijalankan')
  assert.ok(sesudah.nextRunAt > now + 59 * 60_000, 'next_run_at bergeser satu interval')
})

test('grup yang masih punya run berjalan ditunda 5 menit', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Sibuk' })
  const s = createMaamSchedule(1, g.id, { prompt: 'Kerja lagi', intervalMinutes: 60 })
  due(s.id)
  db.prepare("INSERT INTO maam_group_runs (user_id, group_id, status) VALUES (1, ?, 'running')").run(g.id)
  const now = Date.now()
  const hasil = await runDueSchedules(now, {
    startRun: (async () => { throw new Error('tidak boleh dipanggil') }) as any,
  })
  assert.equal(hasil.skipped, 1)
  const sesudah = listMaamSchedules(1).find((x) => x.id === s.id)!
  assert.equal(sesudah.lastStatus, 'sibuk')
  assert.ok(sesudah.nextRunAt >= now + 4 * 60_000 && sesudah.nextRunAt <= now + 6 * 60_000)
  db.prepare("UPDATE maam_group_runs SET status = 'done' WHERE group_id = ? AND status = 'running'").run(g.id)
})

test('start gagal: dicatat, tetap dijadwalkan ulang', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Gagal' })
  const s = createMaamSchedule(1, g.id, { prompt: 'Coba lagi', intervalMinutes: 30 })
  due(s.id)
  const hasil = await runDueSchedules(Date.now(), {
    startRun: (async () => { throw new Error('provider mati') }) as any,
  })
  assert.equal(hasil.failed, 1)
  const sesudah = listMaamSchedules(1).find((x) => x.id === s.id)!
  assert.equal(sesudah.lastStatus, 'gagal')
  assert.match(sesudah.lastError, /provider mati/)
})

test('jadwal nonaktif tidak dijalankan; diaktifkan lagi menjadwalkan 1 menit', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Jeda' })
  const s = createMaamSchedule(1, g.id, { prompt: 'Tunda dulu', intervalMinutes: 60 })
  updateMaamSchedule(1, s.id, { enabled: false })
  due(s.id)
  const hasil = await runDueSchedules(Date.now(), {
    startRun: (async () => { throw new Error('tidak boleh dipanggil') }) as any,
  })
  assert.equal(hasil.started + hasil.skipped + hasil.failed, 0)

  const sebelum = Date.now()
  const aktif = updateMaamSchedule(1, s.id, { enabled: true })
  assert.equal(aktif.enabled, true)
  assert.ok(aktif.nextRunAt >= sebelum + 50_000, 'diaktifkan → jalan sekitar 1 menit lagi')
})

test('UI: panel jadwal & input batas tampil di komponen', () => {
  const grup = fs.readFileSync(new URL('../src/components/maam/GroupPanel.tsx', import.meta.url), 'utf8')
  const form = fs.readFileSync(new URL('../src/components/maam/AccountForm.tsx', import.meta.url), 'utf8')
  assert.ok(grup.includes('Jadwal Otomatis'), 'panel jadwal ada')
  assert.ok(grup.includes('Run/hari'), 'input batas run harian tim ada')
  assert.ok(grup.includes('Jeda kuota %'), 'input ambang jeda kuota ada')
  assert.ok(form.includes('Batas run/hari'), 'batas per akun bisa diatur saat tambah akun')
})
