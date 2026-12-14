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
