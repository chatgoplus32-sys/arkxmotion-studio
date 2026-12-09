import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB_PATH = path.join(os.tmpdir(), `arkxmotion-maam-roles-${process.pid}-${Date.now()}.db`)
process.env.ARKXMOTION_DB_PATH = DB_PATH

const db = (await import('../server/db.js')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.js')
ensureMaamTables()
db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
  .run(1, 'roles@test.local', 'x', 'Test')

const { createMaamAccount, listMaamAccounts } = await import('../server/lib/maamAccounts.js')
const { createMaamGroup, listMaamGroups } = await import('../server/lib/maamGroups.js')
const { startGroupRun, subscribeRun } = await import('../server/lib/maamOrchestrator.js')
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.js'

test.after(() => {
  db.close()
  for (const s of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + s) } catch { /* ignore */ }
  }
})

function waitDone(runId: string): Promise<void> {
  return new Promise((resolve) => {
    const off = subscribeRun(runId, (e) => {
      if (e.type === 'done') { off(); resolve() }
    }, 1)
  })
}

test('account role and instructions persist and are listed', async () => {
  const a = await createMaamAccount(1, {
    provider: 'muse',
    alias: 'Muse Peneliti',
    role: 'Peneliti',
    instructions: 'Riset dari sumber terpercaya dan sertakan sitasi',
  })
  const found = (await listMaamAccounts(1)).find((x) => x.id === a.id)
  assert.equal(found?.role, 'Peneliti')
  assert.match(found?.instructions || '', /sitasi/)
})

test('group member role override is stored', async () => {
  const a = await createMaamAccount(1, { provider: 'muse', alias: 'M2', role: 'Penulis' })
  const g = await createMaamGroup(1, {
    name: 'Tim',
    members: [{ accountId: a.id, role: 'SEO Writer', instructions: 'Tulis natural, hindari keyword stuffing' }],
    workflow: 'parallel',
  })
  const found = (await listMaamGroups(1)).find((x) => x.id === g.id)
  assert.equal(found?.memberDetails?.[0]?.role, 'SEO Writer')
})

function makeDeps(received: string[]): OrchestratorDeps {
  return {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(_a: any, _c: any, input: { prompt: string }) {
        received.push(input.prompt)
        yield { type: 'text' as const, text: 'hasil', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
}

test('route workflow memahami sinonim tugas: Excel/PPT masuk ke Analis Data, bukan fallback orang pertama', async () => {
  const programmer = await createMaamAccount(1, { provider: 'muse', alias: 'Prog', role: 'Programmer' })
  const analis = await createMaamAccount(1, { provider: 'muse', alias: 'Analis', role: 'Analis Data' })
  const g = await createMaamGroup(1, {
    name: 'Tim Data',
    members: [{ accountId: programmer.id }, { accountId: analis.id }],
    workflow: 'route',
  })
  const received: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'tolong olah Excel dan bikin PPT yang keren', { deps: makeDeps(received) })
  await waitDone(runId)
  assert.equal(received.length, 1)
  assert.match(received[0]!, /Analis Data/)
})

test('route workflow tanpa kecocokan pada tim kecil tetap memanggil semua anggota', async () => {
  const a = await createMaamAccount(1, { provider: 'muse', alias: 'R1', role: 'Programmer' })
  const b = await createMaamAccount(1, { provider: 'muse', alias: 'R2', role: 'Desainer' })
  const g = await createMaamGroup(1, {
    name: 'Tim Kecil',
    members: [{ accountId: a.id }, { accountId: b.id }],
    workflow: 'route',
  })
  const received: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'halo semuanya', { deps: makeDeps(received) })
  await waitDone(runId)
  assert.equal(received.length, 2)
})

test('route workflow only calls the matching-role member and prepends role instructions', async () => {
  const peneliti = await createMaamAccount(1, {
    provider: 'muse', alias: 'P1', role: 'Peneliti', instructions: 'riset data sumber terpercaya',
  })
  const penulis = await createMaamAccount(1, {
    provider: 'muse', alias: 'P2', role: 'Penulis', instructions: 'menulis artikel menarik',
  })
  const g = await createMaamGroup(1, {
    name: 'Tim Muse',
    members: [{ accountId: peneliti.id }, { accountId: penulis.id }],
    workflow: 'route',
  })
  const received: string[] = []
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(_a: any, _c: any, input: { prompt: string }) {
        received.push(input.prompt)
        yield { type: 'text' as const, text: 'hasil', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'tolong riset data terbaru', { deps })
  await waitDone(runId)
  assert.equal(received.length, 1)
  assert.match(received[0]!, /Peneliti/)
  assert.match(received[0]!, /riset data sumber terpercaya/)
})
