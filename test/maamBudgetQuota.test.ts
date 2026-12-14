/**
 * SEGEL anggaran & kuota MAAM:
 *  - batas run harian tim menghentikan run berikutnya di hari yang sama;
 *  - batas harian per akun membuat agen itu dijeda;
 *  - ambang kuota (akun menang, lalu tim) menjeda anggota sebelum dipanggil;
 *  - di bawah ambang, run tetap berjalan;
 *  - hasil run mengirim notifikasi in-app (selesai/gagal).
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.ts'
import type { MaamEvent, MaamProvider } from '../server/lib/maamTypes.ts'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-budget-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')
process.env.UPLOAD_DIR = path.join(TMP, 'uploads')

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
    .run('budget@test.local', 'x', 'Budget')
})

function waitDone(runId: string): Promise<void> {
  return new Promise((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      if (e.type === 'done') { off(); resolve() }
    })
  })
}

function waitError(runId: string): Promise<string> {
  return new Promise((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      if (e.type === 'error') { off(); resolve(String(e.text || '')) }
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
  }
}

test('batas run harian tim menghentikan run berikutnya', async () => {
  const akun = await createMaamAccount(1, { provider: 'hark', alias: 'Batas Tim' })
  const g = await createMaamGroup(1, { name: 'Tim Berbatas', memberAccountIds: [akun.id], dailyRunLimit: 1 })
  const diterima: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'kerja pertama', { deps: fakeDeps(diterima) })
  await waitDone(runId)
  assert.equal(diterima.length, 1)
  await assert.rejects(
    () => startGroupRun(1, g.id, 'kerja kedua', { deps: fakeDeps(diterima) }),
    /Batas run harian tim/,
  )
})

test('batas harian akun menjeda agen itu', async () => {
  const akun = await createMaamAccount(1, { provider: 'cue', alias: 'Batas Akun', dailyLimit: 1 })
  db.prepare("INSERT INTO maam_messages (user_id, group_id, account_id, role, text) VALUES (1, NULL, ?, 'agent', 'sudah kerja hari ini')")
    .run(akun.id)
  const g = await createMaamGroup(1, { name: 'Tim Akun', memberAccountIds: [akun.id] })
  const { runId } = await startGroupRun(1, g.id, 'lagi', { deps: fakeDeps([]) })
  const error = await waitError(runId)
  assert.match(error, /Semua anggota sedang dijeda/)
  assert.match(error, /batas harian akun/)
})

test('ambang kuota akun menjeda walau tim tidak mengatur ambang', async () => {
  const akun = await createMaamAccount(1, { provider: 'dot', alias: 'Kuota Akun', quotaPausePercent: 90 })
  db.prepare('UPDATE maam_accounts SET quota_detail = ? WHERE id = ?')
    .run(JSON.stringify({ plan_used_percent: 95 }), akun.id)
  const g = await createMaamGroup(1, { name: 'Tim Kuota', memberAccountIds: [akun.id] })
  const { runId } = await startGroupRun(1, g.id, 'jalan?', { deps: fakeDeps([]) })
  const error = await waitError(runId)
  assert.match(error, /kuota akun 95%/)
  assert.match(error, /batas jeda 90%/)
})

test('ambang kuota tim dipakai bila akun tidak punya ambang sendiri', async () => {
  const akun = await createMaamAccount(1, { provider: 'xiaodou', alias: 'Kuota Tim' })
  db.prepare('UPDATE maam_accounts SET quota_detail = ? WHERE id = ?')
    .run(JSON.stringify({ plan_used_percent: 95 }), akun.id)
  const g = await createMaamGroup(1, { name: 'Tim Ambang', memberAccountIds: [akun.id], quotaPausePercent: 90 })
  const { runId } = await startGroupRun(1, g.id, 'jalan?', { deps: fakeDeps([]) })
  const error = await waitError(runId)
  assert.match(error, /batas jeda 90%/)
})

test('di bawah ambang: run tetap berjalan dan notifikasi sukses dibuat', async () => {
  const akun = await createMaamAccount(1, { provider: 'muse', alias: 'Masih Sehat' })
  db.prepare('UPDATE maam_accounts SET quota_detail = ? WHERE id = ?')
    .run(JSON.stringify({ plan_used_percent: 50 }), akun.id)
  const g = await createMaamGroup(1, { name: 'Tim Sehat', memberAccountIds: [akun.id], quotaPausePercent: 90 })
  const diterima: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'kerjakan', { deps: fakeDeps(diterima) })
  await waitDone(runId)
  assert.equal(diterima.length, 1)
  const notif = db.prepare("SELECT type, title FROM notifications WHERE user_id = 1 ORDER BY id DESC LIMIT 1").get()
  assert.equal(notif.type, 'success')
  assert.match(notif.title, /Tim selesai: Tim Sehat/)
})

test('run gagal mengirim notifikasi gagal', async () => {
  const akun = await createMaamAccount(1, { provider: 'hark', alias: 'Akan Gagal' })
  const g = await createMaamGroup(1, { name: 'Tim Rusak', memberAccountIds: [akun.id] })
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() { throw new Error('upstream mati') },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
  }
  const { runId } = await startGroupRun(1, g.id, 'coba', { deps })
  await waitDone(runId)
  const notif = db.prepare("SELECT type, title FROM notifications WHERE user_id = 1 ORDER BY id DESC LIMIT 1").get()
  assert.equal(notif.type, 'error')
  assert.match(notif.title, /Tim gagal: Tim Rusak/)
})
