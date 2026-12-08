# MAAM Protocol Adapters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adapter protokol server-side untuk 5 provider MAAM (Muse, Hark, Cue, Dot, Xiaodou) dengan antarmuka bersama, status/kuota, kirim pesan, approval, dan logout.

**Architecture:** Satu `MaamProtocol` interface di `maamTypes.ts`; satu file adapter per provider di `server/lib/maamProtocols/`. Semua request keluar lewat helper `maamSafeFetch` yang memvalidasi hostname terhadap allowlist provider. Tidak ada WebView, tidak ada `eval`, tidak ada CLI.

**Tech Stack:** TypeScript, Node `fetch`/`undici`, `ws` untuk Socket.IO/Noise WS, protobuf manual, ConnectRPC headers, SSE parsing.

**Spec:** `docs/superpowers/specs/2026-12-07-maam-web-port-design.md`  
**Depends on:** `2026-12-07-maam-foundation-plan.md` (types, secrets, accounts)

## Global Constraints

- Allowlist host per provider (dari `providers.rs`): `muse.ai|meta.ai|api.hatch...`, `app.hark.com`, `cue.im|api.manus.im`, `auth.openai.com|chatgpt.com|codex-cloud-backend.chatgpt.com`, `api-normal.doubao.com|www.doubao.com|accounts.doubao.com`.
- `maamSafeFetch` menolak `http://` kecuali `127.0.0.1|localhost` untuk test, menolak userinfo, dan memakai `assertSafeSourceUrl`.
- Muse Noise = `Noise_XX_25519_AESGCM_SHA256`; jika gateway gagal → `status()` Return `auth:'unknown', note:'Muse Noise gateway tidak tersedia'` (jangan pura-pura sukses).
- Semua kredensial dibaca via `getMaamCredentials(userId, accountId)`; tidak pernah di-log.
- Approval: `NeedsApproval` harus jadi `MaamEvent { type:'approval', approvalId }`.

## Review Focus

1. **Host allowlist** → test: adapter menolak `https://evil.com` dengan error.
2. **Secret tidak di-log** → test: fake upstream mencatat header, assert tidak ada cookie mentah di log aplikasi (capture `console.error`).
3. **Streaming event urutan** → test: `text` sebelum `done`, `approval` menghentikan `text`.
4. **Muse fallback jujur** → test: gateway 502 → status `auth:'unknown'` dengan note.
5. **OAuth state expiry** → test: state kadaluarsa ditolak di callback.

---

### Task 1: Interface registry + safe fetch

**Files:**
- Create: `server/lib/maamProtocols/index.ts`
- Create: `server/lib/maamProtocols/http.ts`
- Test: `test/maamProtocolRegistry.test.ts`

**Interfaces:**
- Consumes: `MaamProvider`, `MaamCredential`, `MaamStatus`, `MaamEvent`, `MaamAccount` from `maamTypes.ts`.
- Produces:
  - `MaamSendInput = { prompt: string; threadId?: string; attachments?: {url:string;name:string}[]; approval?: { id:string; decision:'approve'|'reject' } }`
  - `MaamProtocol = { status(account: MaamAccount, creds: MaamCredential): Promise<MaamStatus>; send(account: MaamAccount, creds: MaamCredential, input: MaamSendInput): AsyncIterable<MaamEvent>; resolveApproval(account: MaamAccount, creds: MaamCredential, approvalId: string, decision: 'approve'|'reject'): Promise<void>; logout(account: MaamAccount, creds: MaamCredential): Promise<void> }`
  - `protocolFor(provider: MaamProvider): MaamProtocol`
  - `maamSafeFetch(url: string, init: RequestInit, provider: MaamProvider): Promise<Response>`

- [ ] **Step 1: Write failing registry test**

```ts
test('registry returns adapter for all providers and blocks bad host', async () => {
  for (const p of ['muse','hark','cue','dot','xiaodou'] as const) assert.ok(protocolFor(p))
  await assert.rejects(() => maamSafeFetch('https://evil.example/api', {}, 'hark'), /host/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamProtocolRegistry`
Expected: FAIL "protocolFor is not defined"

- [ ] **Step 3: Implement `maamSafeFetch` + lazy registry**

`maamSafeFetch` memakai `assertSafeSourceUrl` dari `uploadGuards.ts` + allowlist. Registry lazy-import adapter agar bundling tidak memaksa semua dependency.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamProtocolRegistry`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamProtocols test/maamProtocolRegistry.test.ts
git commit -m "feat(maam): protocol registry and safe outbound fetch"
```

---

### Task 2: Hark adapter

**Files:**
- Create: `server/lib/maamProtocols/hark.ts`
- Test: `test/maamHark.test.ts`

**Interfaces:**
- Consumes: `MaamProtocol`, `maamSafeFetch`, `MaamSendInput`.
- Produces: `harkProtocol: MaamProtocol`

- [ ] **Step 1: Write failing fake-upstream test**

```ts
test('hark status parses quota and send polls reply', async () => {
  // fake http server: GET /auth/get-session -> {ok:true}; GET /billing/summary -> {daily:{used:1,limit:5}}
  const st = await harkProtocol.status(fakeAccount, { cookies: 'sid=abc' })
  assert.equal(st.auth, 'authenticated')
  assert.deepEqual(st.quota, { daily: { used:1, limit:5 } })
  const events = []
  for await (const e of harkProtocol.send(fakeAccount, { cookies:'sid=abc' }, { prompt:'halo' })) events.push(e)
  assert.equal(events.at(-1)?.type, 'done')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamHark`
Expected: FAIL "harkProtocol is not defined"

- [ ] **Step 3: Implement adapter**

`status()` = GET `/auth/get-session` + `/billing/summary`. `send()` = POST `/messages/send` lalu long-poll `/sync/poll` maksimal 60 detik, emission `text` saat ada reply. `resolveApproval()` = POST `/messages/tool-response`. `logout()` menghapus cookie di request keluar (tidak menghapus DB; user yang hapus akun).

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamHark`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamProtocols/hark.ts test/maamHark.test.ts
git commit -m "feat(maam): Hark protocol adapter"
```

---

### Task 3: Cue adapter

**Files:**
- Create: `server/lib/maamProtocols/cue.ts`
- Test: `test/maamCue.test.ts`

**Interfaces:**
- Produces: `cueProtocol: MaamProtocol`, `listCueAgents(creds): Promise<{id:string;name:string}[]>`

- [ ] **Step 1: Write failing test**

```ts
test('cue RPC headers and stream accumulator', async () => {
  assert.equal(cueRpcHeaders({token:'abc'})['connect-protocol-version'], '1')
  const acc = new CueStreamAccumulator()
  acc.pushFrame({ type:'text', text:'halo' })
  acc.pushFrame({ type:'text', text:' dunia' })
  assert.equal(acc.combinedText(), 'halo dunia')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamCue`
Expected: FAIL

- [ ] **Step 3: Implement adapter**

ConnectRPC POST ke `https://api.manus.im/<service>/<method>` dengan header `connect-protocol-version:1`, `x-product-name: manus-agents`, `x-client-type: web`, `x-client-id` UUID stabil per akun, Cookie/Bearer. Streaming via Socket.IO WS `wss://api.manus.im/socket.io/`. Agent listing & custom role disimpan di `maam_accounts.active_agent`/`maam_secrets`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamCue`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamProtocols/cue.ts test/maamCue.test.ts
git commit -m "feat(maam): Cue protocol adapter"
```

---

### Task 4: Xiaodou adapter

**Files:**
- Create: `server/lib/maamProtocols/xiaodou.ts`
- Test: `test/maamXiaodou.test.ts`

**Interfaces:**
- Produces: `xiaodouProtocol: MaamProtocol`, `startXiaodouQr(userId): Promise<{ qrUrl:string; pollToken:string }>`, `pollXiaodouQr(pollToken): Promise<{ state:'waiting'|'scanned'|'confirmed'|'expired'|'refused'; cookies?: string }>`

- [ ] **Step 1: Write failing test**

```ts
test('xiaodou quota parse and SSE accumulation', () => {
  assert.deepEqual(parseXiaodouQuota({ data:{ quota:{ total:100, used:20 } } }), { total:100, used:20 })
  const acc = new XiaodouSseAccumulator()
  acc.pushEvent({ event:'message', data:{ text:'halo' } })
  acc.pushEvent({ event:'message', data:{ text:' lagi' } })
  assert.equal(acc.combinedText(), 'halo lagi')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamXiaodou`
Expected: FAIL

- [ ] **Step 3: Implement adapter**

REST `https://api-normal.doubao.com/alice/user/launch/core`, `/passport/account/info/v2/`, `/alice/commerce/sale/subscription/quota/summary/`. SSE `GET /chat/completion` dengan header app `AID=1068172`. QR login `get_qrcode` + `check_qrconnect`; cookie hasil disimpan lewat `saveMaamSecret`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamXiaodou`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamProtocols/xiaodou.ts test/maamXiaodou.test.ts
git commit -m "feat(maam): Xiaodou protocol adapter"
```

---

### Task 5: Dot adapter + OAuth callback

**Files:**
- Create: `server/lib/maamProtocols/dot.ts`
- Modify: `server/routes/maam.ts` (tambah `GET /oauth/dot/start`, `GET /oauth/dot/callback`)
- Test: `test/maamDot.test.ts`

**Interfaces:**
- Produces: `dotProtocol: MaamProtocol`, `dotPkce(): { verifier:string; challenge:string; state:string }`, `exchangeDotCode(code:string, verifier:string): Promise<{accessToken:string;refreshToken:string}>`

- [ ] **Step 1: Write failing test**

```ts
test('dot PKCE and callback state expiry', async () => {
  const p = dotPkce()
  assert.notEqual(p.verifier, p.challenge)
  assert.equal(verifyDotState('expired-state'), false)
  const t = await exchangeDotCode('code', p.verifier) // fake upstream
  assert.ok(t.accessToken)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamDot`
Expected: FAIL

- [ ] **Step 3: Implement adapter + OAuth untuk Hark/Cue/Dot**

PKCE `auth.openai.com/oauth/authorize`, callback `/api/maam/oauth/dot/callback`, state disimpan `maam_oauth_states` dengan expiry 10 menit. Tambahkan juga `GET /api/maam/oauth/:provider/start` dan `GET /api/maam/oauth/:provider/callback` untuk `hark` dan `cue` dengan allowlist provider di handler (Hark PKCE via `app.hark.com`, Cue browser login via `cue.im`). Token disimpan terenkripsi via `saveMaamSecret(kind:'oauth')`. Chat via `POST https://codex-cloud-backend.chatgpt.com/grpc` method `ThreadService/...`, NDJSON `Attach` stream. Refresh token otomatis saat 401. Jika callback provider belum terdaftar, UI fallback ke import cookie/token.

- [ ] **Step 4: Wire route & run test**

Run: `npm test -- --testPathPattern=maamDot`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamProtocols/dot.ts server/routes/maam.ts test/maamDot.test.ts
git commit -m "feat(maam): Dot OAuth and Codex adapter"
```

---

### Task 6: Muse adapter + honest fallback

**Files:**
- Create: `server/lib/maamProtocols/muse.ts`
- Test: `test/maamMuse.test.ts`

**Interfaces:**
- Produces: `museProtocol: MaamProtocol`

- [ ] **Step 1: Write failing fallback test**

```ts
test('muse gateway failure returns honest status', async () => {
  // fake muse.ai returns 502 on /api/hatch/token
  const st = await museProtocol.status(fakeAccount, { cookies:'sid=x' })
  assert.equal(st.auth, 'unknown')
  assert.match(st.note!, /tidak tersedia/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamMuse`
Expected: FAIL

- [ ] **Step 3: Implement adapter**

REST `https://muse.ai/api/auth/check` + discovery sub-action id dari HTML. Gateway `wss://hatch.metaaivm.com/v1/noise` dengan Noise_XX_25519_AESGCM_SHA256 + protobuf framing manual. Jika wake/lease/token gagal → `status()` jujur `unknown` + note; `send()` melempar `Error('Muse Noise gateway tidak tersedia')`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamMuse`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamProtocols/muse.ts test/maamMuse.test.ts
git commit -m "feat(maam): Muse adapter with honest fallback"
```

---

### Task 7: Wire `/accounts/:id/test` to real status

**Files:**
- Modify: `server/routes/maam.ts`
- Modify: `src/components/maam/AccountList.tsx`
- Test: `test/maamStatusWire.test.ts`

- [ ] **Step 1: Write failing test**

```ts
test('account test calls protocol status for provider', async () => {
  // seed hark account with valid fake creds via fake upstream
  const res = await apiAs(1).post('/api/maam/accounts/1/test')
  assert.equal(res.body.auth, 'authenticated')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamStatusWire`
Expected: FAIL (still stub)

- [ ] **Step 3: Replace stub with `protocolFor(account.provider).status(...)`**

Tangkap error → kembalikan `{ auth:'unknown', note: error.message.slice(0,160) }`; jangan pernah mengembalikan stack/secret.

- [ ] **Step 4: Run test + typecheck**

Run: `npm test -- --testPathPattern=maamStatusWire && npx tsc --noEmit --skipLibCheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/routes/maam.ts src/components/maam/AccountList.tsx test/maamStatusWire.test.ts
git commit -m "feat(maam): wire account test to protocol adapters"
```
