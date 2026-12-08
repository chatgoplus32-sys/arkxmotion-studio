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
  listMaamGroups,
  updateMaamWorkflow,
  appendMaamMessage,
} = await import('../server/lib/maamGroups.ts')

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
