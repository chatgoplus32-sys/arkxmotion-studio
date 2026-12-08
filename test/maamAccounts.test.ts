import test from 'node:test'
import assert from 'node:assert/strict'
import db from '../server/db.js'
import {
  createMaamAccount,
  listMaamAccounts,
  updateMaamAccount,
  saveMaamSecret,
  getMaamCredentials,
  deleteMaamAccount,
} from '../server/lib/maamAccounts.js'
import { ensureMaamTables } from '../server/lib/maamDb.js'

test.before(() => {
  ensureMaamTables()
  for (const id of [1, 2]) {
    db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
      .run(id, `maam${id}@test.local`, 'x', 'Test')
  }
})

test('account CRUD is per-user and never returns secrets', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'A' })
  await saveMaamSecret(1, a.id, 'cookie', 'sessionid=secret')
  const list = await listMaamAccounts(1)
  assert.equal(list[0].has_secret, true)
  assert.ok(!JSON.stringify(list).includes('sessionid=secret'))
  await assert.rejects(() => updateMaamAccount(2, a.id, { alias: 'hack' }), /not found/)
  const creds = await getMaamCredentials(1, a.id)
  assert.equal(creds.cookies, 'sessionid=secret')
  await assert.rejects(() => getMaamCredentials(2, a.id), /not found/)
  await deleteMaamAccount(1, a.id)
  assert.equal((await listMaamAccounts(1)).length, 0)
})
