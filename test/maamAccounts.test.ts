process.env.MAAM_ENCRYPTION_KEY ??= 'ab'.repeat(32)
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-accounts-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
const {
  createMaamAccount,
  listMaamAccounts,
  updateMaamAccount,
  saveMaamSecret,
  getMaamCredentials,
  deleteMaamAccount,
} = await import('../server/lib/maamAccounts.js')

ensureMaamTables()
for (const id of [1, 2]) {
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(id, `maam${id}@test.local`, 'x', 'Test')
}

after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

test('account CRUD is per-user and never returns secrets', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'A' })
  await saveMaamSecret(1, a.id, 'cookie', 'sessionid=secret')
  const list = await listMaamAccounts(1)
  assert.equal(list.length, 1)
  assert.equal(list[0]!.has_secret, true)
  assert.ok(!JSON.stringify(list).includes('sessionid=secret'))
  await assert.rejects(() => updateMaamAccount(2, a.id, { alias: 'hack' }), /not found/)
  const creds = await getMaamCredentials(1, a.id)
  assert.equal(creds.cookies, 'sessionid=secret')
  await assert.rejects(() => getMaamCredentials(2, a.id), /not found/)
  await deleteMaamAccount(1, a.id)
  assert.equal((await listMaamAccounts(1)).length, 0)
})
