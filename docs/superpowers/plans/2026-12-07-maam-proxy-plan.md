# MAAM Per-Account Proxy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Proxy HTTP/SOCKS5 per akun dengan pool, rotasi saat node gagal, blokir direct khi semua node gagal, plus UI pengaturan dan test latency.

**Architecture:** `maamProxy.ts` membangun `undici.ProxyAgent` per request dari `maam_proxy_nodes`. Tidak ada TUN/sing-box. Semua URL tervalidasi; VMess/Trojan/Hysteria ditolak dengan pesan jelas.

**Tech Stack:** TypeScript, `undici.ProxyAgent`, Express, React.

**Spec:** `docs/superpowers/specs/2026-12-07-maam-web-port-design.md`  
**Depends on:** foundation plan (accounts/secrets), protocols plan (`maamSafeFetch`)

## Global Constraints

- Node proxy: `http://user:pass@host:port` atau `socks5://user:pass@host:port`; HTTPS only untuk subscription URL.
- Failover: 2 kegagalan → cooldown 60 detik; bila semua node cooldown → **blokir direct**.
- Bind node ke akun via hash UUID stabil (`FNV-1a`), bukan random.
- `maamSafeFetch` tetap dipakai untuk request keluar; proxy agent diteruskan sebagai `dispatcher`.
- Tidak ada TUN, tidak ada sing-box, tidak ada format VMess/Trojan/Hysteria.

## Review Focus

1. **No-direct on total failure** → test: semua node cooldown → `resolveMaamProxy` melempar.
2. **SSRF proxy URL** → test: `http://169.254.169.254` ditolak.
3. **Stable pinning** → test: UUID sama selalu pilih node sama saat semua sehat.
4. **Cross-user pool** → test: user B tidak bisa pakai pool user A.
5. **Secret proxy URL** → test: password proxy tidak muncul di API response.

---

### Task 1: Proxy resolver + failover

**Files:**
- Create: `server/lib/maamProxy.ts`
- Test: `test/maamProxy.test.ts`

**Interfaces:**
- Produces:
  - `parseMaamProxyUrl(raw:string): { protocol:'http'|'socks5'; host:string; port:number; username?:string; password?:string }`
  - `validateMaamProxyUrl(raw:string): void` (throws on SSRF/private IP)
  - `pinNodeForAccount(uuid:string, nodes:string[]): string`
  - `markMaamProxyFailure(nodeId:number): void`
  - `resolveMaamProxy(userId:number, accountId:number): Promise<{ url:string; dispatcher?:Dispatcher } | null>`
  - `testMaamProxyNode(raw:string): Promise<{ ok:boolean; exitIp?:string; latencyMs:number; error?:string }>`

- [ ] **Step 1: Write failing resolver test**

```ts
test('proxy: stable pin, failure cooldown, no direct fallback', async () => {
  const nodes = ['http://a:80','http://b:80','http://c:80']
  assert.equal(pinNodeForAccount('uuid-1', nodes), pinNodeForAccount('uuid-1', nodes))
  assert.throws(() => validateMaamProxyUrl('http://169.254.169.254'))
  markMaamProxyFailure(1); markMaamProxyFailure(1)
  // after two failures node is cooldown
  await assert.rejects(() => resolveMaamProxy(1, 1), /semua node/i)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamProxy`
Expected: FAIL

- [ ] **Step 3: Implement resolver**

Gunakan `assertSafeSourceUrl` + block private link-local. Simpan failure count di tabel `maam_proxy_nodes` (kolom `fail_count`, `cooldown_until`). FNV-1a untuk pinning. `resolveMaamProxy` mengembalikan `null` hanya jika akun memang tidak punya pool/proxy; kalau punya tapi semua gagal → throw.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- --testPathPattern=maamProxy`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamProxy.ts test/maamProxy.test.ts
git commit -m "feat(maam): proxy resolver with failover and SSRF guard"
```

---

### Task 2: Proxy routes + pool CRUD + UI

**Files:**
- Modify: `server/lib/maamDb.ts` (tambah `maam_proxy_pools`, `maam_proxy_nodes` kolom lengkap)
- Modify: `server/routes/maam.ts` (tambah endpoints proxy)
- Create: `src/components/maam/ProxyPanel.tsx`
- Modify: `src/pages/MultiAgent.tsx`
- Test: `test/maamProxyApi.test.ts`

**Interfaces:**
- Produces:
  - `GET /api/maam/proxy/pools`, `POST /api/maam/proxy/pools`
  - `POST /api/maam/proxy/pools/:id/nodes`, `DELETE /api/maam/proxy/nodes/:id`
  - `POST /api/maam/proxy/nodes/:id/test`
  - `PATCH /api/maam/accounts/:id/proxy` body `{ proxyUrl?, proxyPoolId? }`
  - `GET /api/maam/accounts/:id/proxy` → `{ mode:'direct'|'single'|'pool'; maskedUrl?:string; nodeCount?:number }`

- [ ] **Step 1: Write failing API test**

```ts
test('proxy pool API masks credentials and isolates users', async () => {
  const p = await apiAs(1).post('/api/maam/proxy/pools').send({ name:'P' })
  await apiAs(1).post(`/api/maam/proxy/pools/${p.body.id}/nodes`).send({ url:'http://user:pass@1.2.3.4:80' })
  const res = await apiAs(1).get('/api/maam/accounts/1/proxy')
  assert.ok(!JSON.stringify(res.body).includes('pass'))
  assert.equal((await apiAs(2).get(`/api/maam/proxy/pools/${p.body.id}`)).status, 404)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --testPathPattern=maamProxyApi`
Expected: FAIL

- [ ] **Step 3: Implement endpoints + UI**

Masking: ganti user/pass dengan `***:***`. UI ProxyPanel: daftar pool, tambah node, test latency, pilih binding akun. Tolak format non HTTP/SOCKS5 dengan pesan "Butuh sing-box (tidak didukung web)".

- [ ] **Step 4: Run test + typecheck**

Run: `npm test -- --testPathPattern=maamProxyApi && npx tsc --noEmit --skipLibCheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lib/maamDb.ts server/routes/maam.ts src/components/maam/ProxyPanel.tsx src/pages/MultiAgent.tsx test/maamProxyApi.test.ts
git commit -m "feat(maam): proxy pool API and UI"
```
