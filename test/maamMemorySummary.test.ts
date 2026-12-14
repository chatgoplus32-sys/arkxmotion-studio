/**
 * SEGEL fitur 6 & 9:
 *  - memori tim dikirim ke semua agen, memori pribadi hanya ke agen pemiliknya;
 *  - memori hanya bisa dipasang untuk anggota grup itu;
 *  - run menyimpan ringkasan terminal (status · agen · karakter) untuk riwayat.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.ts'
import type { MaamEvent } from '../server/lib/maamTypes.ts'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-memsum-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')

const db = (await import('../server/db.ts')).default as any
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const { createMaamAccount } = await import('../server/lib/maamAccounts.ts')
const { addGroupMemory, createMaamGroup, groupMemoryForPrompt, listGroupRuns, memberMemoryForPrompt } = await import('../server/lib/maamGroups.ts')
const { startGroupRun, subscribeRun } = await import('../server/lib/maamOrchestrator.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

test.before(() => {
  ensureMaamTables()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (1, ?, ?, ?)')
    .run('memsum@test.local', 'x', 'MemSum')
})

function waitDone(runId: string): Promise<void> {
  return new Promise((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      if (e.type === 'done') { off(); resolve() }
    })
  })
}

function fakeDeps(received: string[]): OrchestratorDeps {
  return {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(_account: any, _creds: any, input: { prompt: string }) {
        received.push(input.prompt)
        yield { type: 'text' as const, text: 'jawaban agen', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
  }
}

test('memori tim untuk semua, memori pribadi hanya untuk pemiliknya', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Agen A' })
  const a2 = await createMaamAccount(1, { provider: 'cue', alias: 'Agen B' })
  const g = await createMaamGroup(1, { name: 'Tim Memori', memberAccountIds: [a1.id, a2.id] })

  await addGroupMemory(1, g.id, 'Konvensi tim: pakai TypeScript')
  await addGroupMemory(1, g.id, 'Agen A fokus di UI', a1.id)

  assert.match(groupMemoryForPrompt(1, g.id), /Konvensi tim/)
  assert.doesNotMatch(groupMemoryForPrompt(1, g.id), /fokus di UI/, 'memori pribadi tidak bocor ke tim')
  assert.match(memberMemoryForPrompt(1, g.id, a1.id), /fokus di UI/)
  assert.equal(memberMemoryForPrompt(1, g.id, a2.id), '', 'agen lain tidak mendapat memori pribadi')

  const received: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'kerjakan tugas', { deps: fakeDeps(received) })
  await waitDone(runId)
  assert.equal(received.length, 2)
  for (const prompt of received) assert.match(prompt, /Konvensi tim: pakai TypeScript/, 'memori tim sampai ke semua')
  assert.equal(received.filter((p) => /fokus di UI/.test(p)).length, 1, 'memori pribadi hanya satu agen')
})

test('memori tidak bisa dipasang ke akun yang bukan anggota grup', async () => {
  const luar = await createMaamAccount(1, { provider: 'dot', alias: 'Bukan Anggota' })
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'Anggota' })
  const g = await createMaamGroup(1, { name: 'Tim Kecil', memberAccountIds: [a.id] })
  await assert.rejects(() => addGroupMemory(1, g.id, 'catatan', luar.id), /bukan anggota/)
})

test('run menyimpan ringkasan terminal untuk riwayat', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'Penyendiri' })
  const g = await createMaamGroup(1, { name: 'Tim Ringkas', memberAccountIds: [a.id] })
  const { runId } = await startGroupRun(1, g.id, 'ringkas', { deps: fakeDeps([]) })
  await waitDone(runId)
  const runs = await listGroupRuns(1, g.id)
  assert.equal(runs.length, 1)
  assert.match(runs[0].summary, /^selesai · 1 agen · \d+ karakter$/)
})
