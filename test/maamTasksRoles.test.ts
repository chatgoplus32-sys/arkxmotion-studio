/**
 * SEGEL fitur 7 & 10:
 *  - tugas bisa saling bergantung, ditegakkan server (tidak bisa dikerjakan
 *    sebelum induknya selesai), siklus ditolak, dan hapus induk melepas anak;
 *  - pustaka peran siap pakai valid dan dipakai panel Grup;
 *  - auto-assign by role terpasang di rute pembuatan tugas.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-tasks-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')

const db = (await import('../server/db.ts')).default as any
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const { createGroupTask, createMaamGroup, deleteGroupTask, listGroupTasks, updateGroupTask } = await import('../server/lib/maamGroups.ts')
const { MAAM_ROLE_LIBRARY } = await import('../src/lib/maamRoleLibrary.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

test.before(() => {
  ensureMaamTables()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (1, ?, ?, ?)')
    .run('tasks@test.local', 'x', 'Tasks')
})

test('tugas menunggu induknya selesai, lalu boleh dikerjakan', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Tugas' })
  const induk = await createGroupTask(1, g.id, { title: 'Riset dulu' })
  const anak = await createGroupTask(1, g.id, { title: 'Tulis hasil', dependsOn: induk.id })
  assert.equal(anak.dependsOn, induk.id)

  await assert.rejects(() => updateGroupTask(1, anak.id, { status: 'doing' }), /menunggu tugas #/)
  await updateGroupTask(1, induk.id, { status: 'done' })
  const jalan = await updateGroupTask(1, anak.id, { status: 'doing' })
  assert.equal(jalan.status, 'doing')
})

test('ketergantungan melingkar dan lintas grup ditolak', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Siklus' })
  const g2 = await createMaamGroup(1, { name: 'Tim Lain' })
  const a = await createGroupTask(1, g.id, { title: 'A' })
  const b = await createGroupTask(1, g.id, { title: 'B', dependsOn: a.id })
  await assert.rejects(() => updateGroupTask(1, a.id, { dependsOn: b.id }), /melingkar/)
  const lain = await createGroupTask(1, g2.id, { title: 'Lain' })
  await assert.rejects(() => updateGroupTask(1, a.id, { dependsOn: lain.id }), /tidak ditemukan di grup ini/)
  await assert.rejects(() => createGroupTask(1, g.id, { title: 'Diri sendiri', dependsOn: 99999 }), /tidak ditemukan/)
})

test('hapus induk melepas ketergantungan anak, bukan ikut menghapus', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Hapus' })
  const induk = await createGroupTask(1, g.id, { title: 'Induk' })
  const anak = await createGroupTask(1, g.id, { title: 'Anak', dependsOn: induk.id })
  await deleteGroupTask(1, induk.id)
  const sisa = await listGroupTasks(1, g.id)
  assert.equal(sisa.length, 1)
  assert.equal(sisa[0].id, anak.id)
  assert.equal(sisa[0].dependsOn, null)
})

test('pustaka peran: entri unik, lengkap, dan dipakai panel Grup', () => {
  assert.ok(MAAM_ROLE_LIBRARY.length >= 8)
  const roles = MAAM_ROLE_LIBRARY.map((r) => r.role)
  assert.equal(new Set(roles).size, roles.length, 'nama peran unik')
  for (const r of MAAM_ROLE_LIBRARY) {
    assert.ok(r.role.trim().length > 2, 'nama peran terisi')
    assert.ok(r.instructions.length >= 80, `instruksi ${r.role} cukup jelas`)
  }
  for (const wajib of ['SEO Specialist', 'Customer Support', 'Copywriter', 'Social Media Manager', 'Video Editor', 'Riset Pasar', 'Legal & Kepatuhan', 'Analis Data']) {
    assert.ok(roles.includes(wajib), `peran wajib ${wajib} ada`)
  }
  const panel = fs.readFileSync(new URL('../src/components/maam/GroupPanel.tsx', import.meta.url), 'utf8')
  assert.ok(panel.includes('MAAM_ROLE_LIBRARY'), 'panel Grup memakai pustaka')
  assert.ok(panel.includes('new Set(['), 'penggabungan preset tanpa duplikat')
})

test('auto-assign by role terpasang di rute pembuatan tugas', () => {
  const api = fs.readFileSync(new URL('../server/routes/maamApi.ts', import.meta.url), 'utf8')
  assert.ok(api.includes('Auto-assign by role'), 'komentar alur auto-assign ada')
  assert.ok(api.includes('routeMembers(String(req.body?.title'), 'judul tugas diarahkan lewat router peran')
  assert.ok(api.includes('dependsOn: req.body?.dependsOn'), 'rute meneruskan dependsOn')
})
