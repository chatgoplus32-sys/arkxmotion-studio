import test from 'node:test'
import assert from 'node:assert/strict'
import db from '../server/db.js'
import { ensureMaamTables } from '../server/lib/maamDb.js'
import { createMaamAccount } from '../server/lib/maamAccounts.js'
import { createMaamGroup } from '../server/lib/maamGroups.js'
import { startGroupRun, subscribeRun, type OrchestratorDeps } from '../server/lib/maamOrchestrator.js'
import type { MaamEvent, MaamProvider } from '../server/lib/maamTypes.js'

test.before(() => {
  ensureMaamTables()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
    .run(1, 'orch@test.local', 'x', 'Test')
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
    protocolFor: (provider: MaamProvider) => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(_account: any, _creds: any, input: { prompt: string }) {
        received.push(input.prompt)
        yield { type: 'text' as const, text: `output-${provider}`, at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
}

test('review mode feeds prior output to next member', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'H' })
  const a2 = await createMaamAccount(1, { provider: 'cue', alias: 'C' })
  const g = await createMaamGroup(1, { name: 'G', memberAccountIds: [a1.id, a2.id], workflow: 'review' })
  const received: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'awal', { deps: fakeDeps(received) })
  await waitDone(runId)
  assert.equal(received.length, 2)
  assert.match(received[1]!, /output-hark/)
})

test('a2a relay never exceeds maxRelayHops', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'H' })
  const a2 = await createMaamAccount(1, { provider: 'cue', alias: 'C' })
  const g = await createMaamGroup(1, { name: 'A', memberAccountIds: [a1.id, a2.id], workflow: 'a2a_relay', maxRelayHops: 2 })
  const received: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'awal', { deps: fakeDeps(received) })
  await waitDone(runId)
  assert.equal(received.length, 2)
})
