# MAAM Chat & Group Orchestration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chat langsung per akun dan chat grup multi-agent dengan mode Paralel, Review beruntun, A2A relay, `@sebut`, konteks bersama, approval, SSE streaming, dan ekspor Markdown.

**Architecture:** Orkestrator di server memanggil `MaamProtocol.send()` untuk tiap member, menghasilkan `MaamEvent` yang dialirkan via SSE `/api/maam/stream/:runId`. UI React merender teks sebagai teks (tanpa `dangerouslySetInnerHTML`).

**Tech Stack:** TypeScript, Express SSE, Node test runner, React.

**Spec:** `docs/superpowers/specs/2026-12-07-maam-web-port-design.md`  
**Depends on:** foundation plan + protocols plan.

## Global Constraints

- Mode: `parallel | review | a2a_relay`; default `parallel`, `maxRelayHops` 1–3.
- External agent: **hanya** OpenAI-compatible HTTP API; base URL HTTPS/loopback tervalidasi; **tidak ada** command/args/CLI.
- Semua event SSE berhenti dengan `type:'done'`; approval menghentikan alur sampai `resolveApproval` dipanggil.
- Pesan dienkripsi? Tidak — hanya kredensial yang dienkripsi; teks chat disimpan plain di DB per-user.
- Ekspor Markdown harus escape HTML.

## Review Focus

1. **Urutan Review/A2A** → test: review member ke-2 menerima output member ke-1; A2A hop tidak melebihi batas.
2. **Approval gate** → test: event `approval` menunda `done` sampai keputusan.
3. **Cross-user group access** → test: user B tidak bisa baca group user A.
4. **SSE cleanup** → test: klien disconnect tidak meninggalkan listener/run aktif.
5. **Markdown injection** → test: `<script>` di pesan diescape di ekspor.

---

### Task 1: Group data model + CRUD

**Files:**
- Modify: `server/lib/maamDb.ts` (tambah `maam_groups`, `maam_group_members`, `maam_messages`, `maam_group_runs`, `maam_direct_topics`, `maam_external_agents`)
- Create: `server/lib/maamGroups.ts`
- Test: `test/maamGroups.test.ts`

**Interfaces:**
- Produces:
  - `MaamWorkflow = 'parallel'|'review'|'a2a_relay'`
  - `createMaamGroup(userId, input:{ name:string; memberAccountIds:number[]; workflow?:MaamWorkflow; maxRelayHops?:number }): Promise<{id:number}>`
  - `listMaamGroups(userId): Promise<GroupRecord[]>`
  - `updateMaamWorkflow(userId, groupId, workflow:MaamWorkflow, maxRelayHops:number): Promise<void>`
  - `appendMaamMessage(userId, groupId|null, accountId|null, role:'user'|'agent', text:string): Promise<number>`

- [ ] **Step 1: Write failing isolation test**

```ts
test('group CRUD is per-user', async () => {
  const g = await createMaamGroup(1, { name:'G', memberAccountIds:[] })
  await assert.rejects(() => updateMaamWorkflow(2, g.id, 'review', 2))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamGroups`
Expected: FAIL

- [ ] **Step 3: Implement schema + CRUD**

FK `user_id`; semua query filter `user_id`; `update` `changes===0` → throw.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamGroups`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamDb.ts server/lib/maamGroups.ts test/maamGroups.test.ts
git commit -m "feat(maam): group data model and CRUD"
```

---

### Task 2: Orchestrator modes

**Files:**
- Create: `server/lib/maamOrchestrator.ts`
- Test: `test/maamOrchestrator.test.ts`

**Interfaces:**
- Consumes: `protocolFor`, `getMaamCredentials`, `appendMaamMessage`.
- Produces:
  - `startGroupRun(userId, groupId, prompt, options?): Promise<{ runId:string }>`
  - `subscribeRun(runId, cb:(e:MaamEvent)=>void): () => void`
  - `resolveMaamApproval(userId, runId, approvalId, decision): Promise<void>`
  - `startDirectRun(userId, accountId, prompt): Promise<{ runId:string }>`

- [ ] **Step 1: Write failing order test**

```ts
test('review mode feeds prior output to next member', async () => {
  // fake protocols log received prompts
  const { runId } = await startGroupRun(1, groupId, 'awal')
  await waitDone(runId)
  assert.match(received[1], /output-member-1/)
})
test('a2a relay never exceeds maxRelayHops', async () => {
  await startGroupRun(1, groupId, 'awal', { workflow:'a2a_relay', maxRelayHops:2 })
  await waitDone(runId)
  assert.equal(calls.length, 2)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamOrchestrator`
Expected: FAIL

- [ ] **Step 3: Implement orchestrator**

`parallel`: `Promise.allSettled` tiap member, event di-emit saat datang. `review`: loop berurutan, prompt next = `prompt + '\n\nKonteks sebelumnya:\n' + prev`. `a2a_relay`: loop sampai `maxRelayHops`. Simpan tiap output via `appendMaamMessage`. Event `approval` menahan loop sampai `resolveMaamApproval`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamOrchestrator`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamOrchestrator.ts test/maamOrchestrator.test.ts
git commit -m "feat(maam): group orchestrator modes"
```

---

### Task 3: SSE route + approval + Markdown export

**Files:**
- Modify: `server/routes/maam.ts` (tambah group/message/stream/export endpoints)
- Test: `test/maamChatApi.test.ts`

**Interfaces:**
- Produces:
  - `GET /api/maam/groups`, `POST /api/maam/groups`, `PATCH /api/maam/groups/:id/workflow`
  - `POST /api/maam/groups/:id/messages` → `{ runId }`
  - `GET /api/maam/stream/:runId` (text/event-stream)
  - `POST /api/maam/runs/:runId/approval` → `{ approvalId, decision }`
  - `GET /api/maam/groups/:id/export.md`

- [ ] **Step 1: Write failing API test**

```ts
test('chat API: stream ends with done and export escapes html', async () => {
  const run = await apiAs(1).post('/api/maam/groups/1/messages').send({ prompt:'halo' })
  const sse = await apiAs(1).get(`/api/maam/stream/${run.body.runId}`)
  assert.match(sse.text, /"type":"done"/)
  const md = await apiAs(1).get('/api/maam/groups/1/export.md')
  assert.ok(!md.text.includes('<script>'))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamChatApi`
Expected: FAIL

- [ ] **Step 3: Implement routes**

SSE: `res.setHeader('Content-Type','text/event-stream')`, `res.write('data: '+JSON.stringify(e)+'\n\n')`, `req.on('close', unsubscribe)`. Export escape `<`, `>`, `&`, backticks.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamChatApi`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/routes/maam.ts test/maamChatApi.test.ts
git commit -m "feat(maam): chat API, SSE, approval, markdown export"
```

---

### Task 4: Chat & group UI

**Files:**
- Create: `src/components/maam/ChatPanel.tsx`
- Create: `src/components/maam/GroupPanel.tsx`
- Modify: `src/pages/MultiAgent.tsx`
- Modify: `src/lib/maam.ts`
- Test: modify `test/hiddenMenus.test.ts` (source invariant: no `dangerouslySetInnerHTML` in maam components)

- [ ] **Step 1: Write failing source-invariant test**

```ts
test('maam chat components never use dangerouslySetInnerHTML', () => {
  const src = readFileSync('src/components/maam/ChatPanel.tsx','utf8')
  assert.ok(!src.includes('dangerouslySetInnerHTML'))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=hiddenMenus`
Expected: FAIL

- [ ] **Step 3: Implement UI**

ChatPanel: pilih akun, textarea, kirim, render event SSE sebagai `<div>{event.text}</div>`. GroupPanel: buat grup, pilih anggota, mode segmented (Paralel/Review/A2A), hop 1–3, tombol `@member`/`@all`, textarea **Konteks Bersama** yang dikirim sebagai awalan prompt setiap member, input, tombol approval, ekspor .md.

- [ ] **Step 4: Run test + typecheck**

Run: `npm test -- --testPathPattern=hiddenMenus && npx tsc --noEmit --skipLibCheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/maam/ChatPanel.tsx src/components/maam/GroupPanel.tsx src/pages/MultiAgent.tsx src/lib/maam.ts test/hiddenMenus.test.ts
git commit -m "feat(maam): chat and group UI"
```
