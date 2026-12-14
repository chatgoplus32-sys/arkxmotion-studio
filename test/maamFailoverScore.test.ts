/**
 * SEGEL fitur 4 & 8:
 *  - paralel: satu agen gagal tidak membatalkan hasil agen lain;
 *  - review/estafet: agen gagal diganti anggota sehat lain (tidak dobel);
 *  - review menyimpan skor best-of-N dan pilihannya di ringkasan run.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.ts'
import type { MaamEvent } from '../server/lib/maamTypes.ts'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-foscore-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')

const db = (await import('../server/db.ts')).default as any
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const { createMaamAccount } = await import('../server/lib/maamAccounts.ts')
const { createMaamGroup, listGroupRuns } = await import('../server/lib/maamGroups.ts')
const { scoreOutput, startGroupRun, subscribeRun } = await import('../server/lib/maamOrchestrator.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

test.before(() => {
  ensureMaamTables()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (1, ?, ?, ?)')
    .run('foscore@test.local', 'x', 'Foscore')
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

/** Deps: tiap alias punya perilaku sendiri (lempar / keluaran tertentu). */
function depsPerAkun(perilaku: Record<string, () => string>): OrchestratorDeps {
  return {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(account: any) {
        const fn = perilaku[account.alias]
        const out = fn ? fn() : 'keluaran biasa'
        yield { type: 'text' as const, text: out, at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
  }
}

test('scoreOutput: struktur & panjang menambah, frasa menyerah mengurangi', () => {
  const pendek = scoreOutput('ok')
  const panjang = scoreOutput('## Analisis\n\n- poin satu\n- poin dua\n\n```ts\nconst a = 1\n```\n' + 'isi '.repeat(120))
  assert.ok(panjang > pendek, `panjang (${panjang}) harus > pendek (${pendek})`)
  assert.ok(scoreOutput('Maaf, saya tidak bisa menyelesaikan ini karena error') < scoreOutput('Selesai dengan baik'), 'frasa menyerah menghukum skor')
  assert.equal(scoreOutput(''), 0)
})

test('paralel: satu agen gagal, run tetap selesai dengan hasil agen lain', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Gagal' })
  const a2 = await createMaamAccount(1, { provider: 'cue', alias: 'Selamat' })
  const g = await createMaamGroup(1, { name: 'Tim Paralel', memberAccountIds: [a1.id, a2.id], workflow: 'parallel' })
  const deps = depsPerAkun({
    Gagal: () => { throw new Error('upstream mati') },
    Selamat: () => 'hasil selamat',
  })
  const { runId } = await startGroupRun(1, g.id, 'kerjakan paralel', { deps })
  const events = await waitEvents(runId)
  assert.ok(events.some((e) => e.type === 'status' && /Anggota gagal/.test(String(e.text))), 'kegagalan satu agen dilaporkan')
  const runs = await listGroupRuns(1, g.id)
  assert.equal(runs[0].status, 'done', 'run tidak boleh ikut gagal')
})

test('review: agen gagal diganti anggota sehat, tidak dobel, dan best-of-N tercatat', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Rusak' })
  const a2 = await createMaamAccount(1, { provider: 'cue', alias: 'Cadangan' })
  const a3 = await createMaamAccount(1, { provider: 'dot', alias: 'Rapi' })
  const g = await createMaamGroup(1, { name: 'Tim Review', memberAccountIds: [a1.id, a2.id, a3.id], workflow: 'review' })
  let cadanganDipanggil = 0
  const deps = depsPerAkun({
    Rusak: () => { throw new Error('provider rusak') },
    Cadangan: () => { cadanganDipanggil += 1; return 'jawaban cadangan yang cukup panjang dan jelas' },
    Rapi: () => '## Rapi\n\n- terstruktur\n- lengkap\n\n```ts\nconst x = 1\n```\n' + 'detail '.repeat(60),
  })
  const { runId } = await startGroupRun(1, g.id, 'review', { deps })
  const events = await waitEvents(runId)
  assert.ok(events.some((e) => e.type === 'status' && /Failover dari Rusak/.test(String(e.text))), 'failover diumumkan')
  assert.ok(events.some((e) => e.type === 'status' && /Skor review \(best-of-2\)/.test(String(e.text))), 'skor best-of-N dikirim')
  assert.equal(cadanganDipanggil, 1, 'cadangan tidak dipanggil dua kali')
  const runs = await listGroupRuns(1, g.id)
  assert.match(runs[0].summary, /pilihan: /, 'ringkasan menyimpan pilihan terbaik')
})
