/**
 * SEGEL rantai otomatis penuh:
 *  - estafet selesai dengan handoff → tugas lanjutan dibuat untuk agen tujuan
 *    dan run berikutnya langsung dijalankan (kedalaman bertambah);
 *  - mode approval: run tidak dijalankan, hanya tugas + notifikasi;
 *  - batas kedalaman dihormati;
 *  - default mati (tidak mengubah perilaku tim lama).
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.ts'
import type { MaamEvent } from '../server/lib/maamTypes.ts'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-chain-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')

const db = (await import('../server/db.ts')).default as any
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const { createMaamAccount } = await import('../server/lib/maamAccounts.ts')
const { createMaamGroup, listGroupTasks } = await import('../server/lib/maamGroups.ts')
const { startGroupRun, subscribeRun } = await import('../server/lib/maamOrchestrator.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

test.before(() => {
  ensureMaamTables()
  db.prepare('INSERT OR IGNORE INTO users (id, email, password, name) VALUES (1, ?, ?, ?)')
    .run('chain@test.local', 'x', 'Chain')
})

function waitDone(runId: string): Promise<MaamEvent[]> {
  return new Promise((resolve) => {
    const events: MaamEvent[] = []
    const off = subscribeRun(runId, (e: MaamEvent) => {
      events.push(e)
      if (e.type === 'done') { off(); resolve(events) }
    })
  })
}

// 30 detik: suite penuh berjalan paralel di VPS dan rantai MAAM bisa lebih
// lambat dari 8 detik saat mesin sibuk (flaky 17 Des 2026).
async function tungguSampai(fn: () => boolean, label: string, ms = 30000): Promise<void> {
  const t0 = Date.now()
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error(`timeout menunggu ${label}`)
    await new Promise((r) => setTimeout(r, 50))
  }
}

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

async function siapkanGrup(opts: { autoChain?: boolean; autoChainMax?: number; autoChainApproval?: boolean } = {}) {
  const rio = await createMaamAccount(1, { provider: 'muse', alias: 'Rio', role: 'Coding' })
  const budi = await createMaamAccount(1, { provider: 'cue', alias: 'Budi', role: 'QA' })
  const sinta = await createMaamAccount(1, { provider: 'hark', alias: 'Sinta', role: 'Design' })
  const g = await createMaamGroup(1, {
    name: `Tim Rantai ${Math.random().toString(36).slice(2, 7)}`,
    memberAccountIds: [rio.id, budi.id, sinta.id],
    workflow: 'a2a_relay',
    maxRelayHops: 1,
    ...opts,
  })
  return { g, rio, budi, sinta }
}

const jumlahRun = (groupId: number) =>
  (db.prepare('SELECT COUNT(*) AS n FROM maam_group_runs WHERE group_id = ?').get(groupId) as { n: number }).n

test('handoff memicu run lanjutan otomatis + tugas untuk agen tujuan', async () => {
  const { g, budi } = await siapkanGrup({ autoChain: true, autoChainMax: 2 })
  const dipanggil: string[] = []
  const deps = depsPercakapan(dipanggil, {
    Rio: 'Coding selesai. @design tolong lanjutkan.',
    Budi: 'QA selesai.',
  })
  const { runId } = await startGroupRun(1, g.id, 'buat halaman', { deps })
  const events = await waitDone(runId)
  assert.ok(events.some((e) => e.type === 'status' && /Auto-lanjut: Budi \(QA\)/.test(String(e.text))), 'auto-lanjut mengikuti urutan')

  await tungguSampai(() => jumlahRun(g.id) >= 2, 'run lanjutan dibuat')
  await tungguSampai(
    () => (db.prepare("SELECT COUNT(*) AS n FROM maam_group_runs WHERE group_id = ? AND status = 'running'").get(g.id) as { n: number }).n === 0,
    'semua run selesai',
  )
  assert.deepEqual(dipanggil, ['Rio', 'Budi', 'Sinta'], 'rantai berlanjut ke anggota berikutnya secara ketat')
  const tugas = await listGroupTasks(1, g.id)
  assert.ok(tugas.length >= 1)
  assert.ok(tugas.some((t) => t.title === 'Lanjutan: Budi'), 'tugas lanjutan dibuat')
  assert.equal(tugas.find((t) => t.title === 'Lanjutan: Budi')?.assigneeAccountId, budi.id)
  const lanjutan = db.prepare('SELECT chain_depth FROM maam_group_runs WHERE group_id = ? ORDER BY id DESC LIMIT 1').get(g.id)
  assert.ok(Number(lanjutan.chain_depth) >= 1)
})

test('mode approval: hanya tugas + notifikasi, run lanjutan tidak jalan', async () => {
  const { g } = await siapkanGrup({ autoChain: true, autoChainMax: 3, autoChainApproval: true })
  const dipanggil: string[] = []
  const deps = depsPercakapan(dipanggil, { Rio: 'Selesai. @design tolong review.' })
  const { runId } = await startGroupRun(1, g.id, 'kerja', { deps })
  await waitDone(runId)
  await tungguSampai(
    () => (db.prepare('SELECT COUNT(*) AS n FROM maam_group_tasks WHERE group_id = ?').get(g.id) as { n: number }).n === 1,
    'tugas lanjutan dibuat',
  )
  assert.equal(jumlahRun(g.id), 1, 'tidak ada run otomatis saat perlu approval')
  const notif = db.prepare("SELECT title FROM notifications WHERE user_id = 1 AND title LIKE '%persetujuan%' ORDER BY id DESC LIMIT 1").get()
  assert.ok(notif, 'notifikasi approval dibuat')
  assert.match(notif.title, /menunggu persetujuan/i)
})

test('batas kedalaman: auto_chain_max 1 berhenti setelah satu lanjutan', async () => {
  const { g } = await siapkanGrup({ autoChain: true, autoChainMax: 1 })
  const dipanggil: string[] = []
  const deps = depsPercakapan(dipanggil, { Rio: 'Selesai. @design lanjut.' })
  const { runId } = await startGroupRun(1, g.id, 'kerja', { deps })
  await waitDone(runId)
  await tungguSampai(() => jumlahRun(g.id) >= 2, 'lanjutan pertama')
  await tungguSampai(
    () => (db.prepare("SELECT COUNT(*) AS n FROM maam_group_runs WHERE group_id = ? AND status = 'running'").get(g.id) as { n: number }).n === 0,
    'lanjutan pertama selesai',
  )
  // Sinta tidak menyebut siapa pun; tidak boleh ada run ketiga.
  assert.equal(jumlahRun(g.id), 2)
})

test('default mati: tanpa auto_chain hanya satu run', async () => {
  const { g } = await siapkanGrup()
  const deps = depsPercakapan([], { Rio: 'Selesai. @design lanjut.' })
  const { runId } = await startGroupRun(1, g.id, 'kerja', { deps })
  await waitDone(runId)
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(jumlahRun(g.id), 1)
})

test('UI: satu klik membuat tim Muse estafet berantai + aturan estafet tersimpan', () => {
  const ui = fs.readFileSync(new URL('../src/components/maam/GroupPanel.tsx', import.meta.url), 'utf8')
  assert.ok(ui.includes("createMuseTeam('otomatis')"), 'tombol tim otomatis ada')
  assert.ok(ui.includes("workflow: otomatis ? 'a2a_relay' : 'route'"), 'mode otomatis memakai estafet')
  assert.ok(ui.includes('autoChain: true'), 'rantai otomatis langsung aktif')
  assert.ok(ui.includes('Aturan estafet tim'), 'aturan estafet disimpan ke memori tim')
})

test('pipeline deterministik: tanpa @ sama sekali, sistem tetap mengoper berurutan', async () => {
  const { g } = await siapkanGrup({ autoChain: true, autoChainMax: 5 })
  const dipanggil: string[] = []
  const deps = depsPercakapan(dipanggil, {
    Rio: 'Bagian pertama selesai.',
    Budi: 'Bagian kedua selesai.',
    Sinta: 'Bagian terakhir selesai.',
  })
  const { runId } = await startGroupRun(1, g.id, 'pipeline', { deps })
  await waitDone(runId)
  await tungguSampai(
    () => (db.prepare("SELECT COUNT(*) AS n FROM maam_group_runs WHERE group_id = ? AND status = 'running'").get(g.id) as { n: number }).n === 0 && jumlahRun(g.id) >= 3,
    'semua tahap pipeline selesai',
  )
  assert.deepEqual(dipanggil, ['Rio', 'Budi', 'Sinta'], 'urutan tim diikuti tanpa perlu @peran')
  assert.equal(jumlahRun(g.id), 3, 'satu run per tahap karena maxRelayHops=1')
})

test('rantai tidak mati bila tugas induk dihapus di tengah jalan', async () => {
  const { g } = await siapkanGrup({ autoChain: true, autoChainMax: 3 })
  const dipanggil: string[] = []
  const deps = depsPercakapan(dipanggil, {
    Rio: 'Bagian pertama selesai.',
    Budi: 'Bagian kedua selesai.',
    Sinta: 'Bagian terakhir selesai.',
  })
  // Hapus semua tugas sebelum rantai berjalan, mensimulasikan owner yang
  // membersihkan papan tugas di tengah otomasi.
  db.prepare('DELETE FROM maam_group_tasks WHERE group_id = ?').run(g.id)
  const { runId } = await startGroupRun(1, g.id, 'uji induk hilang', { deps })
  await waitDone(runId)
  await tungguSampai(
    () => db.prepare("SELECT COUNT(*) AS n FROM maam_group_runs WHERE group_id = ? AND status = 'error'").get(g.id).n === 0 &&
      (db.prepare("SELECT COUNT(*) AS n FROM maam_group_runs WHERE group_id = ? AND status = 'running'").get(g.id).n === 0),
    'rantai tetap selesai',
  )
  assert.ok(jumlahRun(g.id) >= 2, 'lanjutan tetap dibuat walau tugas induk hilang')
})

test('prompt lanjutan tidak berlapis dan meminta artefak dikirim di jawaban', async () => {
  const { g } = await siapkanGrup({ autoChain: true, autoChainMax: 3 })
  const prompts: string[] = []
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(_a: any, _c: any, input: { prompt: string }) {
        prompts.push(input.prompt)
        yield { type: 'text' as const, text: 'selesai, ini kodenya: const a = 1', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
  }
  const { runId } = await startGroupRun(1, g.id, 'Buat web absensi', { deps })
  await waitDone(runId)
  await tungguSampai(
    () => (db.prepare("SELECT COUNT(*) AS n FROM maam_group_runs WHERE group_id = ? AND status = 'running'").get(g.id) as any).n === 0 && jumlahRun(g.id) >= 2,
    'lanjutan selesai',
  )
  const lanjutan = prompts.find((p) => p.includes('Tugas proyek (dari owner'))
  assert.ok(lanjutan, 'ada prompt lanjutan')
  assert.equal((lanjutan!.match(/Tugas proyek \(dari owner/g) || []).length, 1, 'tugas asli hanya muncul sekali (tidak berlapis)')
  assert.ok(!lanjutan!.includes('Lanjutan otomatis dari'), 'tidak ada stack "Lanjutan otomatis" bertingkat')
  assert.match(lanjutan!, /INI PERINTAH BARU/, 'agen diingatkan untuk mengerjakan, bukan mengira selesai')
  assert.match(lanjutan!, /sertakan kode\/artefak/, 'agen diminta menyertakan artefak lintas workspace')
})
