/**
 * SEGEL interaksi antar "karyawan AI":
 *  - setiap agen menerima roster tim (nama + jabatan) dan tahu siapa dirinya;
 *  - estafet A2A memilih penerima berikut dari jawaban agen (@peran),
 *    bukan sekadar urutan daftar.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.ts'
import type { MaamEvent } from '../server/lib/maamTypes.ts'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-interaksi-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')

const db = (await import('../server/db.ts')).default as any
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const { createMaamAccount } = await import('../server/lib/maamAccounts.ts')
const { createMaamGroup } = await import('../server/lib/maamGroups.ts')
const { startGroupRun, subscribeRun } = await import('../server/lib/maamOrchestrator.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

test.before(() => {
  ensureMaamTables()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (1, ?, ?, ?)')
    .run('interaksi@test.local', 'x', 'Interaksi')
})

function waitEvents(runId: string): Promise<MaamEvent[]> {
  return new Promise((resolve) => {
    const events: MaamEvent[] = []
    const off = subscribeRun(runId, (e: MaamEvent) => {
      events.push(e)
      if (e.type === 'done') { off(); resolve(events) }
    })
  })
}

/** Deps: catat alias yang dipanggil, balas teks sesuai skenario. */
function depsPercakapan(dipanggil: string[], balasan: Record<string, string>): OrchestratorDeps {
  return {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(account: any) {
        dipanggil.push(account.alias)
        yield { type: 'text' as const, text: balasan[account.alias] || `${account.alias} selesai.`, at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
  }
}

test('roster: tiap agen tahu nama & bagian anggota lain serta dirinya', async () => {
  const rio = await createMaamAccount(1, { provider: 'muse', alias: 'Rio', role: 'Coding' })
  const sinta = await createMaamAccount(1, { provider: 'hark', alias: 'Sinta', role: 'Design' })
  const g = await createMaamGroup(1, { name: 'Tim Roster', memberAccountIds: [rio.id, sinta.id], workflow: 'parallel' })

  const prompts: string[] = []
  const deps: OrchestratorDeps = {
    ...depsPercakapan([], {}),
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(_a: any, _c: any, input: { prompt: string }) {
        prompts.push(input.prompt)
        yield { type: 'text' as const, text: 'ok', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
  }
  const { runId } = await startGroupRun(1, g.id, 'kerjakan', { deps })
  await waitEvents(runId)

  assert.equal(prompts.length, 2)
  for (const p of prompts) {
    assert.match(p, /- Rio: Coding/)
    assert.match(p, /- Sinta: Design/)
    assert.match(p, /sebut @nama atau @peran/i)
  }
  assert.ok(prompts.some((p) => p.includes('Kamu: Rio.')), 'Rio tahu dirinya')
  assert.ok(prompts.some((p) => p.includes('Kamu: Sinta.')), 'Sinta tahu dirinya')
})

test('handoff: Rio selesai melempar ke Sinta (design), bukan urutan berikutnya', async () => {
  const rio = await createMaamAccount(1, { provider: 'muse', alias: 'Rio', role: 'Coding' })
  const budi = await createMaamAccount(1, { provider: 'cue', alias: 'Budi', role: 'QA' })
  const sinta = await createMaamAccount(1, { provider: 'hark', alias: 'Sinta', role: 'Design' })
  const g = await createMaamGroup(1, {
    name: 'Tim Estafet',
    memberAccountIds: [rio.id, budi.id, sinta.id],
    workflow: 'a2a_relay',
    maxRelayHops: 2,
  })

  const dipanggil: string[] = []
  const deps = depsPercakapan(dipanggil, {
    Rio: 'Bagian coding selesai. @design tolong lanjutkan tampilannya.',
    Sinta: 'Design selesai.',
  })
  const { runId } = await startGroupRun(1, g.id, 'buat halaman', { deps })
  const events = await waitEvents(runId)

  assert.deepEqual(dipanggil, ['Rio', 'Sinta'], 'Budi (QA) dilewati karena Rio meminta design')
  assert.ok(
    events.some((e) => e.type === 'status' && /Handoff: Rio → Sinta \(Design\)/.test(String(e.text))),
    'handoff diumumkan dengan jabatan tujuan',
  )
})
