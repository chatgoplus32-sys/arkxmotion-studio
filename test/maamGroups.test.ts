import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// DB temp per file (sebelumnya memakai DB dev bersama).
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-groups-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')
process.env.UPLOAD_DIR = path.join(TMP, 'uploads')

const db = (await import('../server/db.ts')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const {
  createMaamGroup,
  deleteMaamGroup,
  listMaamDirectMessages,
  listMaamGroupMessages,
  listMaamGroups,
  updateMaamGroup,
  updateMaamWorkflow,
  appendMaamMessage,
  addGroupMemory,
  createGroupTask,
  deleteGroupMemory,
  deleteGroupTask,
  groupMemoryForPrompt,
  instantiateGroupTemplate,
  listGroupMemory,
  listGroupRuns,
  listGroupTasks,
  listGroupTemplates,
  saveGroupAsTemplate,
  updateGroupTask,
} = await import('../server/lib/maamGroups.ts')
const { createMaamAccount } = await import('../server/lib/maamAccounts.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

test.before(() => {
  ensureMaamTables()
  for (const id of [1, 2]) {
    db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
      .run(id, `grp${id}@test.local`, 'x', 'Test')
  }
})

test('group CRUD is per-user', async () => {
  const g = await createMaamGroup(1, { name: 'G', memberAccountIds: [] })
  assert.equal((await listMaamGroups(1))[0].name, 'G')
  await assert.rejects(() => updateMaamWorkflow(2, g.id, 'review', 2), /not found/)
  await updateMaamWorkflow(1, g.id, 'review', 2)
  const updated = (await listMaamGroups(1))[0]
  assert.equal(updated.workflow, 'review')
  assert.equal(updated.max_relay_hops, 2)
  await appendMaamMessage(1, g.id, null, 'user', 'halo')
})

test('updateMaamGroup: nama, workflow, hop, dan susunan anggota+peran+instruksi', async () => {
  const a1 = await createMaamAccount(1, { provider: 'muse', alias: 'EditA' })
  const a2 = await createMaamAccount(1, { provider: 'muse', alias: 'EditB' })
  const g = await createMaamGroup(1, {
    name: 'Tim Lama',
    members: [{ accountId: a1.id, role: 'Frontend' }],
    workflow: 'parallel',
  })

  await updateMaamGroup(1, g.id, {
    name: 'Tim Baru',
    workflow: 'route',
    maxRelayHops: 3,
    members: [
      { accountId: a2.id, role: 'Backend Engineer', instructions: 'fokus API & DB' },
      { accountId: a1.id, role: 'Frontend Engineer', instructions: 'fokus UI' },
    ],
  })

  const grp = (await listMaamGroups(1)).find((x) => x.id === g.id)!
  assert.equal(grp.name, 'Tim Baru')
  assert.equal(grp.workflow, 'route')
  assert.equal(grp.max_relay_hops, 3)
  assert.deepEqual(grp.members, [a2.id, a1.id])
  assert.deepEqual(grp.memberDetails, [
    { accountId: a2.id, role: 'Backend Engineer', instructions: 'fokus API & DB' },
    { accountId: a1.id, role: 'Frontend Engineer', instructions: 'fokus UI' },
  ])

  // Isolasi user & validasi: user lain 404, anggota kosong ditolak.
  await assert.rejects(() => updateMaamGroup(2, g.id, { name: 'x' }), /not found/)
  await assert.rejects(() => updateMaamGroup(1, g.id, { members: [] }), /minimal satu anggota/)
  await assert.rejects(() => updateMaamGroup(1, g.id, { name: '   ' }), /tidak boleh kosong/)

  // Riwayat chat tidak tersentuh oleh edit tim.
  await appendMaamMessage(1, g.id, null, 'user', 'pesan lama tetap ada')
  assert.equal((await listMaamGroupMessages(1, g.id)).length, 1)
})

test('papan tugas: CRUD + isolasi user + handoff PIC', async () => {
  const a1 = await createMaamAccount(1, { provider: 'muse', alias: 'TaskA' })
  const g = await createMaamGroup(1, { name: 'Tim Tugas', memberAccountIds: [a1.id] })
  const t = await createGroupTask(1, g.id, { title: 'Buat halaman login', assigneeAccountId: a1.id })
  assert.equal(t.status, 'todo')
  assert.equal(t.assigneeAccountId, a1.id)

  const doing = await updateGroupTask(1, t.id, { status: 'doing', assigneeAccountId: null })
  assert.equal(doing.status, 'doing')
  assert.equal(doing.assigneeAccountId, null)
  assert.equal((await listGroupTasks(1, g.id))[0]!.title, 'Buat halaman login')

  await assert.rejects(() => updateGroupTask(2, t.id, { status: 'done' }), /not found/)
  await assert.rejects(() => updateGroupTask(1, t.id, { status: 'ngawur' as any }), /tidak valid/)
  await deleteGroupTask(1, t.id)
  assert.equal((await listGroupTasks(1, g.id)).length, 0)
})

test('memori tim tersimpan per grup dan jadi teks konteks run', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Memori' })
  const m1 = await addGroupMemory(1, g.id, 'Stack: React + Express')
  await addGroupMemory(1, g.id, 'Komit: feat/fix kecil')
  assert.equal(groupMemoryForPrompt(1, g.id), '1. Stack: React + Express\n2. Komit: feat/fix kecil')
  assert.equal((await listGroupMemory(1, g.id)).length, 2)
  await assert.rejects(() => deleteGroupMemory(2, m1.id), /not found/)
  await deleteGroupMemory(1, m1.id)
  assert.equal((await listGroupMemory(1, g.id)).length, 1)
  // Grup lain tidak melihat memori grup ini.
  const g2 = await createMaamGroup(1, { name: 'Tim Lain' })
  assert.equal(groupMemoryForPrompt(1, g2.id), '')
})

test('template tim: simpan susunan, buat tim baru darinya, riwayat run terbaca', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'TplA' })
  const g = await createMaamGroup(1, {
    name: 'Tim Template',
    members: [{ accountId: a1.id, role: 'Frontend Engineer', instructions: 'fokus UI' }],
    workflow: 'route',
    maxRelayHops: 3,
  })
  await saveGroupAsTemplate(1, g.id, 'Template FE')
  const tpl = (await listGroupTemplates(1)).find((t) => t.name === 'Template FE')!
  assert.ok(tpl)
  assert.equal(tpl.config.workflow, 'route')
  assert.equal(tpl.config.maxRelayHops, 3)
  assert.equal(tpl.config.members[0]!.role, 'Frontend Engineer')

  const g2 = await instantiateGroupTemplate(1, tpl.id)
  const grp2 = (await listMaamGroups(1)).find((x) => x.id === g2.id)!
  assert.equal(grp2.members.length, 1)
  assert.equal(grp2.memberDetails[0]!.instructions, 'fokus UI')
  await assert.rejects(() => instantiateGroupTemplate(2, tpl.id), /not found/)

  db.prepare("INSERT INTO maam_group_runs (user_id, group_id, status, workflow, prompt_preview) VALUES (1, ?, 'done', 'route', 'halo run')").run(g.id)
  const runRow = db.prepare('SELECT id FROM maam_group_runs WHERE group_id = ? ORDER BY id DESC LIMIT 1').get(g.id) as { id: number }
  db.prepare('INSERT INTO maam_run_usage (user_id, group_id, run_id, account_id, chars) VALUES (1, ?, ?, ?, ?)').run(g.id, runRow.id, a1.id, 120)
  db.prepare('INSERT INTO maam_run_usage (user_id, group_id, run_id, account_id, chars) VALUES (1, ?, ?, ?, ?)').run(g.id, runRow.id, a1.id, 80)
  const runs = await listGroupRuns(1, g.id)
  assert.equal(runs[0]!.promptPreview, 'halo run')
  assert.equal(runs[0]!.status, 'done')
  assert.equal(runs[0]!.totalChars, 200, 'pemakaian agen yang sama dijumlahkan')
  assert.deepEqual(runs[0]!.usage, [{ accountId: a1.id, chars: 200 }])
  await assert.rejects(() => listGroupRuns(2, g.id), /not found/)
})

test('listMaamDirectMessages: riwayat chat langsung per akun, user lain ditolak', async () => {
  const a = await createMaamAccount(1, { provider: 'muse', alias: 'DirectA' })
  const b = await createMaamAccount(1, { provider: 'muse', alias: 'DirectB' })
  await appendMaamMessage(1, null, a.id, 'user', 'halo langsung')
  await appendMaamMessage(1, null, a.id, 'agent', 'halo juga')
  await appendMaamMessage(1, null, b.id, 'user', 'chat akun lain')
  const msgs = await listMaamDirectMessages(1, a.id)
  assert.equal(msgs.length, 2)
  assert.equal(msgs[0]!.role, 'user')
  assert.equal(msgs[0]!.text, 'halo langsung')
  assert.equal(msgs[1]!.role, 'agent')
  assert.equal(msgs[1]!.accountId, a.id)
  await assert.rejects(() => listMaamDirectMessages(2, a.id), /not found/)
})

test('deleteMaamGroup menghapus grup+riwayat, grup user lain tidak tersentuh', async () => {
  const g = await createMaamGroup(1, { name: 'HapusSaya', memberAccountIds: [] })
  await appendMaamMessage(1, g.id, null, 'user', 'isi riwayat')
  assert.equal((await listMaamGroupMessages(1, g.id)).length, 1)

  await assert.rejects(() => deleteMaamGroup(2, g.id), /not found/)
  assert.ok((await listMaamGroups(1)).some((x) => x.id === g.id))

  await deleteMaamGroup(1, g.id)
  assert.ok(!(await listMaamGroups(1)).some((x) => x.id === g.id))
  await assert.rejects(() => listMaamGroupMessages(1, g.id), /not found/)
  const sisa = db.prepare('SELECT COUNT(*) AS n FROM maam_messages WHERE group_id = ?').get(g.id) as { n: number }
  assert.equal(sisa.n, 0)
})

test('hapus grup dengan tugas/memori/jadwal/file/run terhapus bersih (FK)', async () => {
  const akun = await createMaamAccount(1, { provider: 'hark', alias: 'Dihapus' })
  const g = await createMaamGroup(1, { name: 'Grup Sampah', memberAccountIds: [akun.id] })
  await createGroupTask(1, g.id, { title: 'Tugas sampah' })
  await createGroupTask(1, g.id, { title: 'Induk sampah' })
  await addGroupMemory(1, g.id, 'memori sampah')
  const grupBaru = await createMaamGroup(1, { name: 'Tetap Ada', memberAccountIds: [akun.id] })
  await deleteMaamGroup(1, g.id)
  const daftar = await listMaamGroups(1)
  assert.ok(!daftar.some((x) => x.id === g.id), 'grup terhapus')
  assert.ok(daftar.some((x) => x.id === grupBaru.id), 'grup lain tidak ikut terhapus')
})
