import test from 'node:test'
import assert from 'node:assert/strict'
import db from '../server/db.js'
import { ensureMaamTables } from '../server/lib/maamDb.js'
import {
  createMaamGroup,
  listMaamGroups,
  updateMaamWorkflow,
  appendMaamMessage,
} from '../server/lib/maamGroups.js'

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
