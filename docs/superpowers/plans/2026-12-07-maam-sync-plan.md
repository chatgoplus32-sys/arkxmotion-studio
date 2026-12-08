# MAAM Sync & Backup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ekspor/import bundle `.maam` terenkripsi (PBKDF2-SHA256 120k + AES-256-GCM), tanpa cloud sync, dengan pilihan akun/group dan penanganan konflik UUID.

**Architecture:** Bundle dibuat di server dari data per-user, dienkripsi dengan passphrase user, diunduh langsung. Import mendekripsi, memvalidasi batas 16 MB, lalu menulis dalam transaksi. Tidak ada WebDAV/Gist/Cloudflare/LAN relay.

**Tech Stack:** TypeScript, Node `crypto`, Express, React.

**Spec:** `docs/superpowers/specs/2026-12-07-maam-web-port-design.md`  
**Depends on:** foundation + chat + proxy plans.

## Global Constraints

- Magic `MAAM_SYNC`, version 1, `kdf:'pbkdf2-sha256'`, iterations **120000**, `cipher:'aes-256-gcm'`.
- Passphrase minimal **4 karakter**, tidak pernah disimpan.
- Batas body **16 MB**; metadata response ≤2 MB.
- Nama file `arkxmotion-maam-<timestamp>.maam`.
- Tidak ada cloud sync; UI harus menyebut terus terang.
- Tidak ada secret plaintext di bundle hasil export (semua secret sudah terenkripsi di DB; bundle dienkripsi lagi dengan passphrase).

## Review Focus

1. **Wrong passphrase** → test: decrypt bundle dengan passphrase salah melempar.
2. **Size cap** → test: bundle >16 MB ditolak.
3. **UUID conflict** → test: import akun uuid duplikat mengembalikan daftar konflik, tidak menimpa.
4. **Cross-user import** → test: user B import bundle user A tidak menambah akun ke user A.
5. **No plaintext secret** → test: decrypted bundle berisi `ciphertext`, bukan cookie mentah.

---

### Task 1: Bundle crypto + export/import

**Files:**
- Create: `server/lib/maamSync.ts`
- Test: `test/maamSync.test.ts`

**Interfaces:**
- Consumes: `listMaamAccounts`, `getMaamCredentials`, `listMaamGroups`, `resolveMaamProxy` (untuk includeProxy).
- Produces:
  - `exportMaamBundle(userId:number, passphrase:string, options?:{ includeProxy?:boolean }): Promise<{ filename:string; bytes:Buffer; accountCount:number }>`
  - `importMaamBundle(userId:number, bytes:Buffer, passphrase:string): Promise<{ accounts:number; groups:number; conflicts:string[] }>`

- [ ] **Step 1: Write failing crypto test**

```ts
test('bundle roundtrip, wrong passphrase, size cap', async () => {
  const b = await exportMaamBundle(1, 'rahasia')
  const res = await importMaamBundle(2, b.bytes, 'rahasia')
  assert.equal(res.accounts, 1)
  await assert.rejects(() => importMaamBundle(2, b.bytes, 'salah'))
  await assert.rejects(() => importMaamBundle(2, Buffer.alloc(17*1024*1024), 'rahasia'))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamSync`
Expected: FAIL

- [ ] **Step 3: Implement bundle**

Envelope JSON: `{ magic, version, kdf, iterations, cipher, createdAtMs, sourcePlatform:'web', accountCount, salt, nonce, ciphertext }`. PBKDF2 120k → 32-byte key, AES-256-GCM nonce 12 byte. Bundle plaintext berisi account records + **ciphertext secret** (bukan secret terdekripsi) + groups + messages. Import: validasi magic/version/iterations 10k–1M, ukuran ≤16 MB, konflik uuid dikembalikan bukan ditimpa.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamSync`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamSync.ts test/maamSync.test.ts
git commit -m "feat(maam): encrypted sync bundle export/import"
```

---

### Task 2: Sync API + UI

**Files:**
- Modify: `server/routes/maam.ts` (tambah endpoints sync)
- Create: `src/components/maam/SyncPanel.tsx`
- Modify: `src/pages/MultiAgent.tsx`
- Test: `test/maamSyncApi.test.ts`

**Interfaces:**
- Produces:
  - `POST /api/maam/sync/export` body `{ passphrase, includeProxy? }` → file download
  - `POST /api/maam/sync/import` multipart `{ file, passphrase }` → `{ accounts, groups, conflicts }`
  - `GET /api/maam/sync/info` → `{ cloudSync:false, maxBundleBytes:16777216 }`

- [ ] **Step 1: Write failing API test**

```ts
test('sync API requires passphrase and returns honest cloud flag', async () => {
  assert.equal((await apiAs(1).post('/api/maam/sync/export').send({})).status, 400)
  const info = await apiAs(1).get('/api/maam/sync/info')
  assert.equal(info.body.cloudSync, false)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamSyncApi`
Expected: FAIL

- [ ] **Step 3: Implement endpoints + UI**

Export mengirim `Content-Disposition: attachment; filename="arkxmotion-maam-<ts>.maam"`. Import memakai `multer` memory storage dengan limit 16 MB. UI SyncPanel: form passphrase, checkbox includeProxy, tombol Unduh/Impor, teks jujur "Cloud sync tidak tersedia di web".

- [ ] **Step 4: Run test + typecheck**

Run: `npm test -- --testPathPattern=maamSyncApi && npx tsc --noEmit --skipLibCheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/routes/maam.ts src/components/maam/SyncPanel.tsx src/pages/MultiAgent.tsx test/maamSyncApi.test.ts
git commit -m "feat(maam): sync API and UI"
```
