import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OrchestratorDeps } from '../server/lib/maamOrchestrator.ts'
import type { MaamEvent, MaamProvider } from '../server/lib/maamTypes.ts'

// DB temp per file: sebelumnya file ini memakai data/arkxmotion.db bersama
// sehingga akun uji menumpuk sampai kena batas 100/user (ACCOUNT_LIMIT).
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arkxmotion-maam-orch-'))
process.env.ARKXMOTION_DB_PATH = path.join(TMP, 'test.db')
process.env.UPLOAD_DIR = path.join(TMP, 'uploads')

const db = (await import('../server/db.ts')).default
const { ensureMaamTables } = await import('../server/lib/maamDb.ts')
const { createMaamAccount } = await import('../server/lib/maamAccounts.ts')
const { appendMaamMessage, addGroupMemory, createMaamGroup, createGroupTask, listGroupTasks, listMaamGroupMessages } = await import('../server/lib/maamGroups.ts')
const { startGroupRun, subscribeRun, resolveMaamApproval, routeMembers, dangerousApprovalReason } = await import('../server/lib/maamOrchestrator.ts')

after(() => {
  db.close()
  fs.rmSync(TMP, { recursive: true, force: true })
})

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

test('route melewati akun logout/kuota habis dan menjelaskan alasan pemilihan', async () => {
  const sehat = await createMaamAccount(1, { provider: 'hark', alias: 'Sehat', role: 'Programmer' })
  const logout = await createMaamAccount(1, { provider: 'cue', alias: 'Logout', role: 'Programmer' })
  const penuh = await createMaamAccount(1, { provider: 'dot', alias: 'KuotaHabis', role: 'Programmer' })
  db.prepare("UPDATE maam_accounts SET auth_state = 'logged_out' WHERE id = ?").run(logout.id)
  db.prepare('UPDATE maam_accounts SET quota_detail = ? WHERE id = ?')
    .run(JSON.stringify({ plan_label: 'Pro', plan_used_percent: 100 }), penuh.id)

  const g = await createMaamGroup(1, {
    name: 'RouteSehat',
    members: [
      { accountId: logout.id, role: 'Programmer' },
      { accountId: penuh.id, role: 'Programmer' },
      { accountId: sehat.id, role: 'Programmer' },
    ],
    workflow: 'route',
  })
  const received: string[] = []
  const events: MaamEvent[] = []
  const { runId } = await startGroupRun(1, g.id, 'tulis kode react', { deps: fakeDeps(received) })
  await new Promise<void>((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      events.push(e)
      if (e.type === 'done') { off(); resolve() }
    })
  })
  assert.equal(received.length, 1, 'hanya akun sehat yang dipanggil')
  const status = events.find((e) => e.type === 'status' && e.accountId === sehat.id)
  assert.ok(status, 'status pemilihan dikirim')
  assert.match(String(status!.text), /Dipilih untuk peran: Programmer/)
})

test('event stream membawa atribusi agen (accountId/alias/provider)', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'HarkTag' })
  const g = await createMaamGroup(1, { name: 'GT', memberAccountIds: [a1.id], workflow: 'parallel' })
  const received: string[] = []
  const events: MaamEvent[] = []
  const { runId } = await startGroupRun(1, g.id, 'halo', { deps: fakeDeps(received) })
  await new Promise<void>((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      events.push(e)
      if (e.type === 'done') { off(); resolve() }
    })
  })
  const textEvent = events.find((e) => e.type === 'text')
  assert.ok(textEvent)
  assert.equal(textEvent.accountId, a1.id)
  assert.equal(textEvent.alias, 'HarkTag')
  assert.equal(textEvent.provider, 'hark')
})

test('targetAccountId hanya memanggil anggota itu', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'T1' })
  const a2 = await createMaamAccount(1, { provider: 'cue', alias: 'T2' })
  const g = await createMaamGroup(1, { name: 'GT2', memberAccountIds: [a1.id, a2.id], workflow: 'parallel' })
  const called: string[] = []
  const deps: OrchestratorDeps = {
    protocolFor: (provider: MaamProvider) => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(account: any) {
        called.push(`${account.alias}`)
        yield { type: 'text' as const, text: `dari-${account.alias}`, at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'halo target', { deps, targetAccountId: a2.id })
  await waitDone(runId)
  assert.deepEqual(called, ['T2'])
  await assert.rejects(() => startGroupRun(1, g.id, 'halo', { deps, targetAccountId: 999999 }))
})

test('listMaamGroupMessages: riwayat urut dengan atribusi, user lain ditolak', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Hist' })
  const g = await createMaamGroup(1, { name: 'GH', memberAccountIds: [a1.id], workflow: 'parallel' })
  await appendMaamMessage(1, g.id, null, 'user', 'pertanyaan user')
  await appendMaamMessage(1, g.id, a1.id, 'agent', 'jawaban agen')
  const msgs = await listMaamGroupMessages(1, g.id)
  assert.equal(msgs.length, 2)
  assert.equal(msgs[0]!.role, 'user')
  assert.equal(msgs[0]!.accountId, null)
  assert.equal(msgs[1]!.role, 'agent')
  assert.equal(msgs[1]!.accountId, a1.id)
  assert.equal(msgs[1]!.text, 'jawaban agen')
  assert.ok(msgs[1]!.createdAt)
  await assert.rejects(() => listMaamGroupMessages(2, g.id))
})

test('lampiran diteruskan ke protokol pengirim (input.attachments)', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Att' })
  const g = await createMaamGroup(1, { name: 'GAtt', memberAccountIds: [a1.id], workflow: 'parallel' })
  const seen: any[] = []
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send(_account: any, _creds: any, input: any) {
        seen.push(input.attachments)
        yield { type: 'text' as const, text: 'ok', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'lihat lampiran', {
    deps,
    attachments: [{ name: 'foto.jpg', url: 'https://x/foto.jpg', id: 42 }],
  })
  await waitDone(runId)
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0], [{ name: 'foto.jpg', url: 'https://x/foto.jpg', id: 42 }])
})

test('run yang gagal berakhir berstatus error di DB (bukan running selamanya)', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Err' })
  const g = await createMaamGroup(1, { name: 'GErr', memberAccountIds: [a1.id], workflow: 'parallel' })
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() { throw new Error('gateway boom') },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'halo', { deps })
  await waitDone(runId)
  const row = db.prepare('SELECT status FROM maam_group_runs WHERE group_id = ? ORDER BY id DESC LIMIT 1')
    .get(g.id) as { status: string }
  assert.equal(row.status, 'error')
})

test('subscribeRun memutar ulang event yang terlewat dengan nomor urut', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Replay' })
  const g = await createMaamGroup(1, { name: 'GReplay', memberAccountIds: [a1.id], workflow: 'parallel' })
  const received: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'halo replay', { deps: fakeDeps(received) })
  await waitDone(runId)
  // Subscriber bergabung SETELAH run selesai (kasus reconnect): harus menerima
  // ulang teks yang sudah lewat, berurutan, lalu done penutup.
  const replayed: MaamEvent[] = []
  await new Promise<void>((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      replayed.push(e)
      if (e.type === 'done') { off(); resolve() }
    }, 1)
  })
  const textEv = replayed.find((e) => e.type === 'text')
  assert.ok(textEv)
  assert.match(textEv.text || '', /output-hark/)
  const seqs = replayed.map((e) => e.seq).filter((s): s is number => typeof s === 'number')
  assert.ok(seqs.length >= 2)
  assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y))
  assert.equal(new Set(seqs).size, seqs.length)
})

test('parallel dibatasi batch: maksimum 3 anggota jalan bersamaan', async () => {
  const ids: number[] = []
  for (let i = 0; i < 5; i++) {
    ids.push((await createMaamAccount(1, { provider: 'hark', alias: `Batch${i}` })).id)
  }
  const g = await createMaamGroup(1, { name: 'GBatch', memberAccountIds: ids, workflow: 'parallel' })
  let aktif = 0
  let maksAktif = 0
  let selesai = 0
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() {
        aktif++
        maksAktif = Math.max(maksAktif, aktif)
        await new Promise((r) => setTimeout(r, 30))
        aktif--
        selesai++
        yield { type: 'text' as const, text: 'ok', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'halo batch', { deps })
  await waitDone(runId)
  assert.equal(selesai, 5)
  assert.ok(maksAktif <= 3, `bersamaan maks ${maksAktif} melebihi batas 3`)
  assert.ok(maksAktif >= 2, 'batch tetap benar-benar paralel')
})

test('run timeout: stream provider menggantung berakhir error, bukan running selamanya', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Hang' })
  const g = await createMaamGroup(1, { name: 'GHang', memberAccountIds: [a1.id], workflow: 'parallel' })
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() {
        await new Promise(() => { /* tidak pernah selesai */ })
        yield { type: 'text' as const, text: 'tidak sampai', at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'halo hang', { deps, runTimeoutMs: 80 })
  await waitDone(runId)
  const row = db.prepare('SELECT status FROM maam_group_runs WHERE group_id = ? ORDER BY id DESC LIMIT 1')
    .get(g.id) as { status: string }
  assert.equal(row.status, 'error')
})

test('approval: resolveApproval upstream gagal tidak menggantung turn', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Appr' })
  const g = await createMaamGroup(1, { name: 'GAppr', memberAccountIds: [a1.id], workflow: 'parallel' })
  let panggilanSend = 0
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() {
        panggilanSend++
        if (panggilanSend === 1) {
          yield { type: 'approval' as const, approvalId: 'ap-1', text: 'setuju?', at: Date.now() }
          return
        }
        yield { type: 'text' as const, text: 'lanjut sesudah approval', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() { throw new Error('upstream menolak resolve') },
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'butuh approval', { deps })
  const selesaiPromise = waitDone(runId)
  // Tunggu event approval muncul lalu jawab — resolve upstream sengaja gagal.
  await new Promise<void>((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      if (e.type === 'approval') { off(); resolve() }
    }, 1)
  })
  await resolveMaamApproval(1, runId, 'ap-1', 'approve')
  await Promise.race([
    selesaiPromise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('run menggantung setelah approval gagal')), 3000)),
  ])
  assert.equal(panggilanSend, 2, 'turn lanjut ke ronde berikutnya meski resolve upstream gagal')
})

test('memori tim otomatis ikut sebagai konteks run (chat tetap perintah asli)', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Mem' })
  const g = await createMaamGroup(1, { name: 'GMem', memberAccountIds: [a1.id], workflow: 'parallel' })
  await addGroupMemory(1, g.id, 'Konvensi: TypeScript strict, tanpa dependency baru')
  const received: string[] = []
  // Tanpa override appendMessage: pesan benar-benar tersimpan ke DB grup.
  const deps = { ...fakeDeps(received), appendMessage: undefined }
  const { runId } = await startGroupRun(1, g.id, 'kerjakan fitur', { deps })
  await waitDone(runId)
  assert.match(received[0]!, /Memori tim/)
  assert.match(received[0]!, /TypeScript strict/)
  const msgs = await listMaamGroupMessages(1, g.id)
  const userMsg = msgs.find((m) => m.role === 'user')!
  assert.equal(userMsg.text, 'kerjakan fitur', 'chat menyimpan perintah asli, bukan memori yang ditempel')
})

test('auto-approve per akun menyetujui otomatis dan tercatat di audit log', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'AutoAppr' })
  db.prepare('UPDATE maam_accounts SET auto_approve = 1 WHERE id = ?').run(a1.id)
  const g = await createMaamGroup(1, { name: 'GAuto', memberAccountIds: [a1.id], workflow: 'parallel' })
  const resolved: string[] = []
  let sendCount = 0
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() {
        sendCount++
        if (sendCount === 1) {
          yield { type: 'approval' as const, approvalId: 'ap-auto', text: 'jalankan?', at: Date.now() }
          return
        }
        yield { type: 'text' as const, text: 'lanjut', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval(_a: any, _b: any, id: string, decision: string) { resolved.push(`${id}:${decision}`) },
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'butuh approval otomatis', { deps })
  await Promise.race([
    waitDone(runId),
    new Promise((_, reject) => setTimeout(() => reject(new Error('auto-approve menggantung')), 3000)),
  ])
  assert.deepEqual(resolved, ['ap-auto:approve'], 'approval dijawab setuju tanpa menunggu owner')
  assert.equal(sendCount, 2, 'ronde berikutnya tetap berjalan')
  const audit = db.prepare("SELECT COUNT(*) AS n FROM maam_audit_log WHERE account_id = ? AND action = 'approval.auto'").get(a1.id) as { n: number }
  assert.ok(audit.n >= 1, 'setiap auto-approve meninggalkan jejak audit')
})

test('route: @peran diprioritaskan, alasan dicantumkan, jumlah dibatasi', () => {
  const mk = (id: number, provider: MaamProvider, role: string) => ({
    account: { id, provider, role: '', instructions: '' } as any,
    role,
    instructions: '',
  })
  const tim = [
    mk(1, 'hark', 'Frontend Engineer'),
    mk(2, 'cue', 'Backend Engineer'),
    mk(3, 'muse', 'Frontend Engineer'),
    mk(4, 'dot', 'DevOps / Release & Support'),
    mk(5, 'xiaodou', 'QA Tester'),
  ]
  const picks = routeMembers('@frontend buat halaman login', tim)
  assert.equal(picks.length, 2, 'hanya peran yang disebut')
  assert.ok(picks.every((p) => p.member.role.includes('Frontend')))
  assert.ok(picks.every((p) => p.reason === 'disebut @peran'))

  const umum = routeMembers('deploy server produksi', tim)
  assert.ok(umum.length <= 3, 'route dibatasi maksimal 3 anggota')
  assert.match(umum[0]!.reason, /cocok:|fallback/)
})

test('dangerousApprovalReason: aksi destruktif/uang/produksi/kredensial ditahan', () => {
  assert.equal(dangerousApprovalReason('hapus semua data'), 'menghapus data')
  assert.equal(dangerousApprovalReason('transfer dana ke rekening'), 'transaksi uang')
  assert.equal(dangerousApprovalReason('deploy ke produksi'), 'mengubah produksi')
  assert.equal(dangerousApprovalReason('reset password admin'), 'kredensial')
  assert.equal(dangerousApprovalReason('tulis ringkasan laporan'), null)
  assert.equal(dangerousApprovalReason(''), null)
})

test('route fallback ke anggota sehat lain saat provider gagal', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Gagal' })
  const a2 = await createMaamAccount(1, { provider: 'cue', alias: 'Cadangan' })
  const g = await createMaamGroup(1, {
    name: 'GFallback',
    members: [
      { accountId: a1.id, role: 'Frontend Engineer' },
      { accountId: a2.id, role: 'Backend Engineer' },
    ],
    workflow: 'route',
  })
  const called: string[] = []
  const deps: OrchestratorDeps = {
    protocolFor: (provider: MaamProvider) => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() {
        called.push(provider)
        if (provider === 'hark') throw new Error('provider hark down')
        yield { type: 'text' as const, text: `output-${provider}`, at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'frontend ui react', { deps })
  await waitDone(runId)
  assert.deepEqual(called, ['hark', 'cue'], 'gagal di hark lalu fallback ke cue')
})

test('batas keluaran run menghentikan agen boros & tercatat di riwayat', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Boros' })
  const g = await createMaamGroup(1, { name: 'GBudget', memberAccountIds: [a1.id], workflow: 'parallel', maxRunChars: 5000 })
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() {
        yield { type: 'text' as const, text: 'x'.repeat(6000), at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval() {},
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const events: MaamEvent[] = []
  const { runId } = await startGroupRun(1, g.id, 'tulis panjang', { deps })
  await new Promise<void>((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      events.push(e)
      if (e.type === 'done') { off(); resolve() }
    })
  })
  assert.ok(events.some((e) => e.type === 'error' && /Batas keluaran/.test(String(e.text))))
  const run = db.prepare('SELECT status, error FROM maam_group_runs WHERE group_id = ? ORDER BY id DESC LIMIT 1').get(g.id) as any
  assert.equal(run.status, 'error')
  assert.match(run.error, /Batas keluaran/)
})

test('auto-approve menahan aksi berbahaya sampai owner menyetujui manual', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Danger' })
  db.prepare('UPDATE maam_accounts SET auto_approve = 1 WHERE id = ?').run(a1.id)
  const g = await createMaamGroup(1, { name: 'GDanger', memberAccountIds: [a1.id], workflow: 'parallel' })
  const resolved: string[] = []
  let sendCount = 0
  const deps: OrchestratorDeps = {
    protocolFor: () => ({
      async status() { return { auth: 'authenticated' as const } },
      async *send() {
        sendCount++
        if (sendCount === 1) {
          yield { type: 'approval' as const, approvalId: 'ap-danger', text: 'hapus semua data produksi', at: Date.now() }
          return
        }
        yield { type: 'text' as const, text: 'lanjut', at: Date.now() }
        yield { type: 'done' as const, at: Date.now() }
      },
      async resolveApproval(_a: any, _b: any, id: string, decision: string) { resolved.push(`${id}:${decision}`) },
      async logout() {},
    }),
    getCredentials: async () => ({}),
    appendMessage: async () => 1,
  }
  const { runId } = await startGroupRun(1, g.id, 'kerjakan sesuatu', { deps })
  await new Promise<void>((resolve) => {
    const off = subscribeRun(runId, (e: MaamEvent) => {
      if (e.type === 'approval') { off(); resolve() }
    }, 1)
  })
  await new Promise((r) => setTimeout(r, 150))
  assert.deepEqual(resolved, [], 'aksi berbahaya TIDAK dijawab otomatis')
  const blocked = db.prepare("SELECT COUNT(*) AS n FROM maam_audit_log WHERE account_id = ? AND action = 'approval.auto_blocked'").get(a1.id) as { n: number }
  assert.ok(blocked.n >= 1, 'penahanan auto-approve tercatat')
  await resolveMaamApproval(1, runId, 'ap-danger', 'reject')
  await Promise.race([
    waitDone(runId),
    new Promise((_, reject) => setTimeout(() => reject(new Error('run menggantung setelah approval manual')), 3000)),
  ])
  assert.deepEqual(resolved, ['ap-danger:reject'], 'keputusan owner yang diteruskan')
})

test('handoff server: run tertaut tugas -> status review & pemakaian per agen tercatat', async () => {
  const a1 = await createMaamAccount(1, { provider: 'hark', alias: 'Handoff' })
  const g = await createMaamGroup(1, { name: 'GHandoff', memberAccountIds: [a1.id], workflow: 'parallel' })
  const t = await createGroupTask(1, g.id, { title: 'Kerjakan halaman X', assigneeAccountId: a1.id })
  const received: string[] = []
  const { runId } = await startGroupRun(1, g.id, 'kerjakan tugas', { deps: fakeDeps(received), taskId: t.id })
  await waitDone(runId)

  const taskAfter = (await listGroupTasks(1, g.id)).find((x) => x.id === t.id)!
  assert.equal(taskAfter.status, 'review', 'run selesai -> tugas pindah Review')

  const run = db.prepare('SELECT id, task_id, status FROM maam_group_runs WHERE group_id = ? ORDER BY id DESC LIMIT 1').get(g.id) as any
  assert.equal(run.task_id, t.id, 'run tertaut ke tugasnya')
  assert.equal(run.status, 'done')
  const usage = db.prepare('SELECT account_id, chars FROM maam_run_usage WHERE run_id = ?').all(run.id) as Array<{ account_id: number; chars: number }>
  assert.equal(usage.length, 1)
  assert.equal(usage[0]!.account_id, a1.id)
  assert.ok(usage[0]!.chars > 0, 'karakter keluaran per agen tercatat')

  // Tugas dari tim lain tidak bisa dipakai di run tim ini.
  const g2 = await createMaamGroup(1, { name: 'GLain', memberAccountIds: [a1.id] })
  const t2 = await createGroupTask(1, g2.id, { title: 'Tugas tim lain' })
  await assert.rejects(() => startGroupRun(1, g.id, 'x', { deps: fakeDeps([]), taskId: t2.id }), /not found/)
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
