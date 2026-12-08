# MAAM Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fondasi fitur Multi Agent: schema DB per-user, secret store terenkripsi, akun CRUD, flag fitur, route `/tools/multi-agent`, dan UI shell dengan daftar akun.

**Architecture:** Helper idempoten `ensureMaamTables()` dipanggil dari router, bukan migrasi manual. Semua secret dienkripsi AES-256-GCM sebelum disimpan dan tidak pernah dikembalikan ke browser. Router `/api/maam` di-mount di Express dengan `authenticateToken`; UI React memakai klien same-origin.

**Tech Stack:** TypeScript, Express, better-sqlite3, Node `crypto`, React/Vite, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-07-maam-web-port-design.md`

## Global Constraints

- 5 provider: `muse|hark|cue|dot|xiaodou`.
- Secret: **AES-256-GCM**, IV 12 byte random. Kunci `MAAM_SECRET_KEY` base64 32-byte; fallback `sha256(JWT_SECRET + ':maam-v1')`.
- Secret tidak pernah dikirim ke browser; response hanya `has_secret: boolean` + expiry.
- Flag `MAAM_ENABLED` default `false`; saat mati endpoint 404 dan menu hilang.
- Fitur **Pro-only**; mengikuti `ProRoute` dan `proOnly` metadata.
- Tanpa WebView per akun, tanpa TUN/sing-box, tanpa CLI/local command.
- Callback OAuth mustard di `https://arkxmotion-studio.win/api/maam/oauth/<provider>/callback`.
- Semua data diikat `user_id`; cross-user akses = 404.

## Review Focus

1. **Secret bocor lewat API** → test: response `GET /api/maam/accounts` tidak mengandung field `ciphertext|iv|authTag|value|token|cookie`.
2. **Cross-user isolation** → test: user A `PATCH /api/maam/accounts/:idB` → 404.
3. **Flag mati** → test: `MAAM_ENABLED=0` → endpoint 404 dan menu tidak tampil di `routeMeta`/Sidebar.
4. **Tamper ciphertext** → test: ubah `authTag` lalu `decryptMaamSecret` melempar.
5. **DB idempoten** → test: `ensureMaamTables()` dipanggil 2× tidak error, kolom tetap lengkap.

---

### Task 1: Schema, crypto, config, types

**Files:**
- Create: `server/lib/maamDb.ts`
- Create: `server/lib/maamCrypto.ts`
- Create: `server/lib/maamConfig.ts`
- Create: `server/lib/maamTypes.ts`
- Test: `test/maamCrypto.test.ts`

**Interfaces:**
- Produces:
  - `ensureMaamTables(): void`
  - `encryptMaamSecret(plain: string): { ciphertext: string; iv: string; authTag: string }`
  - `decryptMaamSecret(row: { ciphertext: string; iv: string; authTag: string }): string`
  - `fingerprintMaamSecret(plain: string): string`
  - `maamEnabled(): boolean`
  - `MaamProvider = 'muse'|'hark'|'cue'|'dot'|'xiaodou'`
  - `MaamAccount` (id, user_id, provider, alias, uuid, status_auth, quota_json, cookie_expiry, proxy_url, proxy_pool_id, lightweight_chat, active_agent, created_at, updated_at)
  - `MaamPublicAccount = Omit<MaamAccount,'quota_json'> & { quota: unknown; has_secret: boolean }`
  - `MaamCredential = { cookies?: string; token?: string; oauth?: { accessToken: string; refreshToken?: string; expiresAt?: number }; apiKey?: string }`
  - `MaamStatus = { auth: 'unknown'|'authenticated'|'logged_out'; quota?: unknown; expiry?: string|null; note?: string }`
  - `MaamEvent = { type: 'text'|'status'|'approval'|'error'|'done'; text?: string; approvalId?: string; at: number }`

- [ ] **Step 1: Write failing crypto test**

```ts
test('AES-GCM roundtrip and tamper detection', () => {
  const enc = encryptMaamSecret('sessionid=abc')
  assert.notEqual(enc.ciphertext, 'sessionid=abc')
  assert.equal(decryptMaamSecret(enc), 'sessionid=abc')
  assert.throws(() => decryptMaamSecret({ ...enc, authTag: '00'.repeat(16) }))
  assert.equal(fingerprintMaamSecret('sessionid=abc'), fingerprintMaamSecret('sessionid=abc'))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamCrypto`
Expected: FAIL "encryptMaamSecret is not defined"

- [ ] **Step 3: Implement crypto/config/types**

Gunakan `randomBytes(12)`, `createCipheriv('aes-256-gcm', key, iv)`, `cipher.getAuthTag()`. `maamEnabled()` = `process.env.MAAM_ENABLED === '1' || process.env.MAAM_ENABLED === 'true'`.

- [ ] **Step 4: Implement `ensureMaamTables()`**

Buat tabel `maam_accounts`, `maam_secrets`, `maam_audit_log` dengan kolom dari Global Constraints + index `(user_id)`, `(user_id, provider)`, `(account_id)`. Pola idempoten module-level `let ensured = false`.

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamCrypto`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add server/lib/maamDb.ts server/lib/maamCrypto.ts server/lib/maamConfig.ts server/lib/maamTypes.ts test/maamCrypto.test.ts
git commit -m "feat(maam): schema, encrypted secret store, types"
```

---

### Task 2: Account CRUD + secret projection

**Files:**
- Create: `server/lib/maamAccounts.ts`
- Test: `test/maamAccounts.test.ts`

**Interfaces:**
- Consumes: `ensureMaamTables`, `encryptMaamSecret`, `decryptMaamSecret`, `fingerprintMaamSecret`, `MaamAccount`, `MaamPublicAccount`, `MaamCredential`.
- Produces:
  - `listMaamAccounts(userId: number): Promise<MaamPublicAccount[]>`
  - `createMaamAccount(userId: number, input: { provider: MaamProvider; alias: string; uuid?: string }): Promise<MaamPublicAccount>`
  - `updateMaamAccount(userId: number, id: number, patch: Partial<Pick<MaamAccount,'alias'|'proxy_url'|'lightweight_chat'|'active_agent'>>): Promise<MaamPublicAccount>`
  - `deleteMaamAccount(userId: number, id: number): Promise<void>`
  - `saveMaamSecret(userId: number, accountId: number, kind: 'cookie'|'token'|'oauth'|'api_key', plain: string): Promise<void>`
  - `getMaamCredentials(userId: number, accountId: number): Promise<MaamCredential>`
  - `maamAudit(userId: number, accountId: number|null, action: string, ip?: string): void`

- [ ] **Step 1: Write failing isolation/projection test**

```ts
test('account CRUD is per-user and never returns secrets', async () => {
  const a = await createMaamAccount(1, { provider: 'hark', alias: 'A' })
  await saveMaamSecret(1, a.id, 'cookie', 'sessionid=secret')
  const list = await listMaamAccounts(1)
  assert.equal(list[0].has_secret, true)
  assert.ok(!JSON.stringify(list).includes('sessionid=secret'))
  await assert.rejects(() => updateMaamAccount(2, a.id, { alias: 'hack' }))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamAccounts`
Expected: FAIL "createMaamAccount is not defined"

- [ ] **Step 3: Implement CRUD with transactions**

Semua query harus `WHERE user_id = ?`; `update`/`delete` yang `changes === 0` melempar `Error('not found')`. `saveMaamSecret` upsert by `(user_id, account_id, kind)`. `getMaamCredentials` menggabungkan semua kind menjadi satu objek.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamAccounts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamAccounts.ts test/maamAccounts.test.ts
git commit -m "feat(maam): per-user account CRUD and secret projection"
```

---

### Task 3: API router + flag + UI shell/menu

**Files:**
- Create: `server/routes/maam.ts`
- Modify: `server/index.ts` (mount `/api/maam`)
- Create: `src/lib/maam.ts`
- Create: `src/pages/MultiAgent.tsx`
- Create: `src/components/maam/AccountList.tsx`
- Create: `src/components/maam/AccountForm.tsx`
- Modify: `src/App.tsx`, `src/lib/routeMeta.ts`, `src/components/layout/Sidebar.tsx`, `src/components/layout/CommandPalette.tsx`
- Test: `test/maamApi.test.ts`, modify `test/hiddenMenus.test.ts`

**Interfaces:**
- Consumes: Task 1 & 2 interfaces.
- Produces:
  - `GET /api/maam/state -> { enabled: boolean; accounts: MaamPublicAccount[] }`
  - `GET /api/maam/accounts`, `POST /api/maam/accounts`, `PATCH /api/maam/accounts/:id`, `DELETE /api/maam/accounts/:id`
  - `POST /api/maam/accounts/:id/secrets` body `{ kind, value }`
  - `POST /api/maam/accounts/:id/test` → sementara `{ auth:'unknown', note:'Protocol adapter belum terpasang' }`
  - Client: `fetchMaamState()`, `createMaamAccount(input)`, `saveMaamSecret(id, kind, value)`, `deleteMaamAccount(id)`

- [ ] **Step 1: Write failing API test**

```ts
test('maam router: flag, auth, isolation, no secret in response', async () => {
  process.env.MAAM_ENABLED = '1'
  const a = await apiAs(1).post('/api/maam/accounts').send({ provider:'hark', alias:'A' })
  await apiAs(1).post(`/api/maam/accounts/${a.id}/secrets`).send({ kind:'cookie', value:'sessionid=x' })
  const res = await apiAs(1).get('/api/maam/accounts')
  assert.ok(!JSON.stringify(res.body).includes('sessionid=x'))
  assert.equal((await apiAs(2).patch(`/api/maam/accounts/${a.id}`).send({ alias:'hack' })).status, 404)
  delete process.env.MAAM_ENABLED
  assert.equal((await apiAs(1).get('/api/maam/state')).status, 404)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamApi`
Expected: FAIL "Cannot GET /api/maam/state"

- [ ] **Step 3: Implement router**

`router.use((req,res,next) => { if (!maamEnabled()) return res.status(404).json({error:'Not found'}); next() })` lalu `router.use(authenticateToken)`. Semua handler memakai `req.user!.id`.

- [ ] **Step 4: Implement UI shell**

Route `/tools/multi-agent` (alias `/tools/maam`) di `App.tsx` dibungkus `ProRoute`. `routeMeta.ts`: label `Multi Agent`, grup `Buat`, `proOnly: true`. Sidebar & CommandPalette mengikuti pola existing. `MultiAgent.tsx` bertab: **Akun | Chat | Grup | Proxy | Sync**; tab selain Akun menampilkan placeholder "Menunggu modul ...". Form hanya kirim secret sekali dan tidak menampilkannya lagi.

- [ ] **Step 5: Update hidden menu test**

Tambah assertion `/tools/multi-agent` dan `/tools/maam` ada di metadata & sidebar dengan `proOnly: true`.

- [ ] **Step 6: Run API + hidden menu tests**

Run: `npm test -- --testPathPattern='maamApi|hiddenMenus'`
Expected: PASS

- [ ] **Step 7: Typecheck**

Run: `npx tsc --noEmit --skipLibCheck`
Expected: no output

- [ ] **Step 8: Commit**

```bash
git add server/routes/maam.ts server/index.ts src/lib/maam.ts src/pages/MultiAgent.tsx src/components/maam src/App.tsx src/lib/routeMeta.ts src/components/layout/Sidebar.tsx src/components/layout/CommandPalette.tsx test/maamApi.test.ts test/hiddenMenus.test.ts
git commit -m "feat(maam): foundation API and account UI"
```
