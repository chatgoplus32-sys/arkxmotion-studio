/**
 * SEGEL fitur 5 (workspace file tim):
 *  - lampiran dibagikan ke grup, duplikat diabaikan, hanya milik user;
 *  - daftar file ikut sebagai konteks run (nama + URL, bukan isi);
 *  - hapus tautan tidak menghapus file aslinya;
 *  - tab File tersedia di panel tim.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.ts'
import type { MaamEvent } from '../server/lib/maamTypes.ts'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-files-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')

const db = (await import('../server/db.ts')).default as any
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const { createMaamAccount } = await import('../server/lib/maamAccounts.ts')
const { createMaamGroup } = await import('../server/lib/maamGroups.ts')
const { addGroupFile, groupFilesForPrompt, listGroupFiles, removeGroupFile } = await import('../server/lib/maamGroupFiles.ts')
const { startGroupRun, subscribeRun } = await import('../server/lib/maamOrchestrator.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

test.before(() => {
  ensureMaamTables()
  for (const id of [1, 2]) {
    db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (?, ?, ?, ?)')
      .run(id, `files${id}@test.local`, 'x', `User ${id}`)
  }
})

function seedAttachment(userId: number, name: string): number {
  const info = db.prepare(
    'INSERT INTO maam_attachments (user_id, name, mime, size, storage_key, url) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(userId, name, 'application/pdf', 2048, `key-${name}`, `https://cdn.test/${name}`)
  return Number(info.lastInsertRowid)
}

function waitDone(runId: string): Promise<void> {
  return new Promise((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      if (e.type === 'done') { off(); resolve() }
    })
  })
}

test('bagikan, daftar, duplikat, dan hapus tautan file', async () => {
  const g = await createMaamGroup(1, { name: 'Tim File' })
  const att = seedAttachment(1, 'brief.pdf')
  assert.equal(listGroupFiles(1, g.id).length, 0)

  const file = addGroupFile(1, g.id, att)
  assert.equal(file.name, 'brief.pdf')
  assert.equal(listGroupFiles(1, g.id).length, 1)

  addGroupFile(1, g.id, att)
  assert.equal(listGroupFiles(1, g.id).length, 1, 'duplikat diabaikan')

  const prompt = groupFilesForPrompt(1, g.id)
  assert.match(prompt, /brief\.pdf/)
  assert.match(prompt, /https:\/\/cdn\.test\/brief\.pdf/)

  removeGroupFile(1, file.id)
  assert.equal(listGroupFiles(1, g.id).length, 0)
  assert.ok(db.prepare('SELECT 1 FROM maam_attachments WHERE id = ?').get(att), 'file asli tetap ada')
})

test('lampiran user lain tidak bisa dibagikan ke grup kita', async () => {
  const g = await createMaamGroup(1, { name: 'Tim Lain' })
  const milikOrangLain = seedAttachment(2, 'rahasia.pdf')
  assert.throws(() => addGroupFile(1, g.id, milikOrangLain), /tidak ditemukan/)
})

test('file workspace ikut konteks run tim', async () => {
  const akun = await createMaamAccount(1, { provider: 'hark', alias: 'Agen File' })
  const g = await createMaamGroup(1, { name: 'Tim Konteks', memberAccountIds: [akun.id] })
  addGroupFile(1, g.id, seedAttachment(1, 'kontrak.pdf'))

  const received: string[] = []
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(_a: any, _c: any, input: { prompt: string }) {
        received.push(input.prompt)
        yield { type: 'text' as const, text: 'ok', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
  }
  const { runId } = await startGroupRun(1, g.id, 'kerjakan', { deps })
  await waitDone(runId)
  assert.equal(received.length, 1)
  assert.match(received[0], /File workspace tim/)
  assert.match(received[0], /kontrak\.pdf/)
})

test('UI: tab File dengan unggah dan daftar file', () => {
  const ui = fs.readFileSync(new URL('../src/components/maam/TeamOpsPanel.tsx', import.meta.url), 'utf8')
  assert.ok(ui.includes("'File'"), 'tab File ada')
  assert.ok(ui.includes('uploadMaamAttachment'), 'unggah memakai jalur lampiran yang ada')
  assert.ok(ui.includes('addMaamGroupFile'), 'file ditautkan ke grup')
})
