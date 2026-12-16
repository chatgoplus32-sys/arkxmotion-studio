# Nexabot Multi-Session Orchestrator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Satu antrean global Nexabot yang mendistribusikan job ke empat session akun secara adil, aman, dan persisten untuk 30–100 member tanpa mengubah tombol Generate atau provider lain.

**Architecture:** SQLite sebagai satu sumber kebenaran untuk job, lock session, dan status session; dispatcher dalam proses PM2 tunggal memilih session sehat dan mengirim lewat adapter browser/API yang terpisah. Modul lama (`/api/public/nexabot/*`, wallet, worker, `/queue`) tetap berjalan di balik flag `NEXABOT_ORCHESTRATOR_ENABLED`.

**Tech Stack:** TypeScript, Express 5, better-sqlite3 (WAL), Node test runner via `tsx`, React 19 + React Router, AES-256-GCM (`node:crypto`), tanpa Redis/BullMQ.

**Spec:** `docs/superpowers/specs/2026-12-16-nexabot-multi-session-orchestrator-design.md`

## Global Constraints

- Empat session tetap: `NEXABOT_SESSION_1`, `NEXABOT_SESSION_2`, `NEXABOT_SESSION_3`, `NEXABOT_SESSION_4`.
- Verified concurrency default = 1 job aktif per akun; tidak boleh melewati batas ini.
- Provider tetap Nexabot; tidak ada provider switching otomatis.
- Cookie/API key mentah tidak boleh muncul di dashboard, response API, atau log.
- Cookie tidak boleh dipakai pada endpoint yang menolak cookie (`/api/v1/api/credit`, `/api/v1/image`, `/api/generators/voices`).
- Submit tidak boleh di-retry buta; polling transient tidak boleh memindahkan job yang sudah disubmit.
- Saldo dipotong sekali saat reserve/charge; tidak ada potongan saat polling; refund mengikuti aturan existing.
- Semua job persisten di SQLite; PM2 tetap `instances: 1`; tidak menambah Redis/BullMQ.
- Tidak ada hard reset; perubahan lama tetap bisa dipakai lewat flag.

## Review Focus

- Endpoint yang menolak cookie: adapter harus menolak session cookie untuk endpoint itu dan memilih session API — test di Task 4 (`cookie tidak dikirim ke /api/v1/api/credit`).
- Polling gagal pada job yang sudah disubmit: job tidak dipindah session dan tidak di-charge ulang — test di Task 6 (`polling transient tidak mereassign`).
- Session expired saat job menunggu: session ditandai UNHEALTHY, tiga session lain tetap jalan — test di Task 3 dan Task 6.
- Duplicate Generate / submit ganda: idempotency key dan lock mencegah dua reserve/charge — test di Task 5 dan Task 7.
- Burst 100 member dengan 4 slot: tidak ada session over-concurrency, tidak ada job hilang, hasil sampai ke owner — test di Task 10.

---

## File Structure

- `server/lib/sessionCrypto.ts` — enkripsi/dekripsi kredensial + sidik jari.
- `server/db.ts` — tabel `nexabot_session`, `nexabot_session_lock`, `nexabot_global_job` + indeks.
- `server/lib/nexabotSessionManager.ts` — CRUD session, status, redaksi.
- `scripts/migrate-nexabot-sessions.mjs` — migrasi sekali dari `app_settings` ke 4 session terenkripsi.
- `server/lib/nexabotSessionHealth.ts` — probe & klasifikasi kesehatan.
- `shared/nexabotEndpointAuth.ts` — matriks endpoint × tipe auth.
- `server/lib/nexabotBrowserAdapter.ts`, `server/lib/nexabotApiAdapter.ts` — adapter pengirim.
- `server/lib/nexabotGlobalQueue.ts` — enqueue/claim/state/cancel/list.
- `server/lib/nexabotSessionLock.ts` — acquire/renew/release/recover lock.
- `server/lib/nexabotMultiSessionRouter.ts` — algoritma pemilihan session + dispatch.
- `server/lib/nexabotOrchestratorWorker.ts` — loop dispatcher & penutup job.
- `server/routes/nexabotSessionsAdmin.ts`, `server/routes/nexabotActivity.ts` — API admin & member.
- `server/routes/nexabotWallet.ts`, `server/lib/nexabotChargeTicket.ts` — transaksi atomik & atribusi session.
- `server/index.ts` — mount routes & worker di balik flag.
- `src/pages/AdminNexabotSessions.tsx`, `src/pages/MyGenerationActivity.tsx`, `src/App.tsx`, `src/components/layout/Sidebar.tsx` — UI.
- `test/nexabot*.test.ts` — test per task (lihat Files tiap task).

Semua perintah test di bawah dijalankan dengan `NODE_OPTIONS=--max-old-space-size=2048` karena lingkungan kerja membatasi heap Node ke 192 MB.

---

### Task 1: Skema DB dan enkripsi kredensial

**Files:**
- Modify: `server/db.ts` (tambah tabel setelah `generation_job`, sebelum `tokens`)
- Create: `server/lib/sessionCrypto.ts`
- Test: `test/nexabotSessionSchema.test.ts`

**Interfaces:**
- Produces: `encryptCredential(plaintext: string, key: string): string`, `decryptCredential(payload: string, key: string): string`, `credentialFingerprint(secret: string): string`.
- Produces tabel: `nexabot_session(id TEXT PK, label, authentication_type, encrypted_credentials, connection_status, health_status, verified_concurrency_limit INTEGER DEFAULT 1, expiration_status, enabled INTEGER DEFAULT 1, paused INTEGER DEFAULT 0, last_authenticated_at INTEGER, last_success_at INTEGER, last_error_at INTEGER, last_error_code TEXT, created_at INTEGER, updated_at INTEGER)`; `nexabot_session_lock(session_id TEXT PK, lock_token TEXT, job_id INTEGER, lease_until INTEGER, heartbeat_at INTEGER)`; `nexabot_global_job(id INTEGER PK, user_id, provider, model, session_id, provider_job_id, queue_status, credits_reserved, credits_charged, result_url, priority, created_at, started_at, completed_at, error_message, idempotency_key TEXT UNIQUE)`; indeks pada `(queue_status, priority, created_at)`, `(user_id, created_at DESC)`, `(session_id)`.

- [ ] **Step 1: Tulis test gagal** untuk: payload terenkripsi tidak mengandung plaintext; decrypt dengan kunci salah melempar; fingerprint stabil; tabel dan indeks ada setelah import db dengan `ARKXMOTION_DB_PATH` sementara.
- [ ] **Step 2: Jalankan** `NODE_OPTIONS=--max-old-space-size=2048 npx tsx --tsconfig tsconfig.test.json --test test/nexabotSessionSchema.test.ts` — expected FAIL (modul belum ada).
- [ ] **Step 3: Implementasi** `sessionCrypto.ts` (AES-256-GCM, format `iv:tag:ciphertext` base64) dan tabel/indeks di `db.ts`. Kunci dibaca dari `NEXABOT_SESSION_ENCRYPTION_KEY`; tidak ada fallback hard-coded.
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git add server/db.ts server/lib/sessionCrypto.ts test/nexabotSessionSchema.test.ts && git commit -m "feat(nexabot): schema session & enkripsi kredensial"`.

---

### Task 2: SessionManager dan migrasi 4 akun

**Files:**
- Create: `server/lib/nexabotSessionManager.ts`
- Create: `scripts/migrate-nexabot-sessions.mjs`
- Test: `test/nexabotSessionManager.test.ts`

**Interfaces:**
- Consumes: `encryptCredential`, `decryptCredential`, `credentialFingerprint` dari Task 1.
- Produces: `listSessions(): SessionView[]` (tanpa kredensial), `getSession(id: string): StoredSession | null` (internal, terdekripsi), `upsertSession(input: {id, label, authenticationType, secret}): void`, `setHealth(id: string, status: string, code?: string): void`, `setAvailability(id: string, enabled: boolean, paused: boolean): void`, `SESSION_IDS: readonly ['NEXABOT_SESSION_1', ...]`.

- [ ] **Step 1: Tulis test gagal**: empat ID tersedia; `listSessions()` tidak mengandung field `encrypted_credentials`, cookie, atau api key; `setHealth('...','UNHEALTHY','AUTH_FAILURE')` tersimpan; migrasi dari `app_settings` menghasilkan tepat 4 baris dan idempoten saat diulang.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** manager + skrip migrasi (baca `nexabot_master_cookie`, `nexabot_master_api_key`, `nexabot_master_accounts`; petakan tepat 4 akun menjadi `NEXABOT_SESSION_1..4`, gagal jelas bila kurang; akun dengan cookie+api_key disimpan keduanya; enkripsi; tandai `migrated_at`, **jangan hapus** plaintext sampai rollout dikonfirmasi).
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(nexabot): session manager dan migrasi 4 akun"`.

---

### Task 3: Health monitor

**Files:**
- Create: `server/lib/nexabotSessionHealth.ts`
- Test: `test/nexabotSessionHealth.test.ts`

**Interfaces:**
- Consumes: `getSession`, `setHealth` dari Task 2; kebijakan probe dari `shared/nexabotProxy.ts`.
- Produces: `probeSession(id: string): Promise<HealthResult>`, `runHealthChecks(): Promise<HealthResult[]>`, `classifyProbe(status: number, bodyText: string): HealthStatus`. `HealthStatus = 'VALID' | 'DEGRADED' | 'EXPIRED' | 'AUTH_FAILURE' | 'PROVIDER_UNAVAILABLE' | 'RATE_LIMITED' | 'REVOKED' | 'REFRESH_REQUIRED'`.

- [ ] **Step 1: Tulis test gagal** dengan fetch tiruan: cookie session memanggil `/api/v1/credits` dan mengirim `Cookie`; api-key session memanggil `/api/v1/api/credit` dan mengirim `x-api-key`; 401 → `AUTH_FAILURE` + `setHealth UNHEALTHY`; 429/503/timeout → `DEGRADED`; teks "harus login" → `REVOKED`; log tidak mengandung kredensial.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** probe single-flight per session + timeout 20s + klasifikasi; tidak ada retry submit; notifikasi admin lewat helper existing.
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(nexabot): health monitor empat session"`.

---

### Task 4: Dua adapter dan matriks kompatibilitas

**Files:**
- Create: `shared/nexabotEndpointAuth.ts`
- Create: `server/lib/nexabotBrowserAdapter.ts`
- Create: `server/lib/nexabotApiAdapter.ts`
- Test: `test/nexabotAdapters.test.ts`

**Interfaces:**
- Consumes: `getSession` dari Task 2; endpoint/timeout dari `shared/nexabotProxy.ts`.
- Produces: `authKindForEndpoint(endpoint: string): 'cookie' | 'api_key' | 'both'`; `NexabotAdapter = { authenticate(sessionId: string): Promise<void>; submit(input: {sessionId: string; model: string; payload: unknown; chargeToken: string}): Promise<{providerJobId: string}>; pollStatus(providerJobId: string, sessionId: string): Promise<JobStatus>; downloadResult(providerJobId: string, sessionId: string): Promise<string> }`.

- [ ] **Step 1: Tulis test gagal**: `/api/v1/api/credit`, `/api/v1/image`, `/api/generators/voices` → `api_key`; `/api/v1/generate`, `/api/generators/image`, `/api/v1/credits` → `cookie`; `/api/v1/jobs/:id` dan `/api/v1/jobs/:id/download` → `both` dan dipoll dengan `session_id` yang menyimpan job (bukan pemilihan ulang); adapter menolak session bertipe salah sebelum fetch; submit 180s timeout; error 429 menyimpan `Retry-After`; payload log tidak mengandung cookie/kunci.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** matriks + kedua adapter dengan validasi auth, timeout, error handling, dan tracking; cookie adapter menyuntik UA/Origin/Referer seperti relay lama.
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(nexabot): adapter browser dan API terpisah"`.

---

### Task 5: Antrean global dan klaim atomik

**Files:**
- Create: `server/lib/nexabotGlobalQueue.ts`
- Test: `test/nexabotGlobalQueue.test.ts`

**Interfaces:**
- Consumes: tabel `nexabot_global_job` dari Task 1.
- Produces: `enqueue(input: {userId: number; model: string; priority?: number; idempotencyKey: string}): {jobId: number; created: boolean}`, `claimNext(): GlobalJob | null`, `markState(jobId: number, status: QueueStatus, patch?: Partial<GlobalJob>): void`, `cancelQueued(jobId: number, userId: number): boolean`, `listByUser(userId: number): GlobalJob[]`.

- [ ] **Step 1: Tulis test gagal**: status awal `QUEUED`; `enqueue` tidak menyentuh `credits_reserved` (reserve terjadi saat dispatch); dua `claimNext()` konkuren tidak pernah mengembalikan job sama; `idempotencyKey` sama tidak membuat baris kedua; `cancelQueued` hanya berhasil pada `QUEUED`; job tetap ada setelah DB ditutup dan dibuka ulang; field `credits_reserved`, `credits_charged`, `provider_job_id` tersimpan.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** dengan `db.transaction` + `UPDATE ... WHERE queue_status='QUEUED'` bersyarat; WAL + busy timeout; uri idempotency unik.
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(nexabot): antrean global persisten"`.

---

### Task 6: Lock session dan router multi-session

**Files:**
- Create: `server/lib/nexabotSessionLock.ts`
- Create: `server/lib/nexabotMultiSessionRouter.ts`
- Test: `test/nexabotMultiSessionRouter.test.ts`

**Interfaces:**
- Consumes: `claimNext`, `markState` dari Task 5; `listSessions` dari Task 2; adapter dari Task 4.
- Produces: `acquireSessionLock(sessionId: string, token: string, jobId: number, leaseMs?: number): boolean`, `renewSessionLock(sessionId, token): boolean`, `releaseSessionLock(sessionId, token): boolean`, `recoverStaleLocks(): number`, `routeNextJob(): Promise<boolean>`.

- [ ] **Step 1: Tulis test gagal**: dua session dengan 0 slot → tidak ada job di-route; session dengan slot terbesar dipilih; kapasitas sama → round-robin; session UNHEALTHY/P AUSED dilewati; `routeNextJob()` tidak pernah memindahkan job yang sudah `SUBMITTING`/`PROCESSING` meski `pollStatus` melempar timeout; lock stale dikembalikan setelah lease habis; `releaseSessionLock` dengan token salah gagal.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** lock DB dengan token unik + lease renewal; router mengikuti 12 langkah di desain; transisi status `ASSIGNED → SUBMITTING → PROCESSING`; slot dilepas hanya pada status terminal.
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(nexabot): router empat session dengan lock DB"`.

---

### Task 7: Wallet atomik dan atribusi session

**Files:**
- Modify: `server/routes/nexabotWallet.ts` (`/deduct`, `/refund`), `server/lib/nexabotChargeTicket.ts`, `server/lib/nexabotUpstreamUsage.ts`
- Test: `test/nexabotWalletAtomic.test.ts`

**Interfaces:**
- Consumes: `markState` dari Task 5 (untuk `credits_reserved`/`credits_charged`), `getSession` dari Task 2.
- Produces: `reserveChargeForJob(userId: number, usageId: string, jobId: number): {ok: boolean; error?: string}`, `refundChargeForJob(usageId: string): {ok: boolean}`.

- [ ] **Step 1: Tulis test gagal**: `reserveChargeForJob` dipanggil saat dispatch (bukan enqueue) dan TTL 2 menit berlaku; reservasi kedaluwarsa dilepas lalu diulang dengan `usage_id` yang sama tanpa charge baru; kegagalan di tengah reserve tidak menyisakan saldo terpotong tanpa `usage`; refund dua kali hanya mengredit sekali; polling tidak memanggil deduct/refund; `nexabot_upstream_usage` menyimpan `session_id` dan fingerprint tetapi bukan cookie.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** `db.transaction` untuk pasangan update+insert pada deduct dan refund; teruskan gate `refundGuard` dan jendela 60 menit; tambah kolom `session_id` via migrasi aman (`ALTER TABLE ...` bersyarat).
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git commit -m "fix(nexabot): wallet atomik dan atribusi session"`.

---

### Task 6 self-check catatan

Typo pada Step 1 Task 6: `P AUSED` dibaca `PAUSED`. Gunakan `PAUSED` di test.

---

### Task 8: Wiring server, worker, dan API admin/member

**Files:**
- Create: `server/lib/nexabotOrchestratorWorker.ts`, `server/routes/nexabotSessionsAdmin.ts`, `server/routes/nexabotActivity.ts`
- Modify: `server/index.ts`
- Test: `test/nexabotOrchestratorWiring.test.ts`

**Interfaces:**
- Consumes: `routeNextJob` dari Task 6, `runHealthChecks` dari Task 3, `listByUser` dari Task 5, `listSessions` dari Task 2.
- Produces: `startNexabotOrchestrator(): () => void` (stop function), endpoint admin `GET /api/admin/nexabot/sessions`, `POST /api/admin/nexabot/sessions/:id/:action` dengan `action ∈ {test,reauthenticate,enable,disable,pause,resume}`, endpoint member `GET /api/nexabot/activity`.

- [ ] **Step 1: Tulis test gagal**: dengan flag `NEXABOT_ORCHESTRATOR_ENABLED=0` worker tidak start dan relay lama tetap terpasang; dengan flag `=1` worker start dan `routeNextJob` dipanggil pada tick; mematikan flag menghentikan job `QUEUED` baru tetapi job `SUBMITTING`/`PROCESSING` tetap di-drain sampai terminal; kredensial pribadi member tetap lewat relay lama; response admin tidak mengandung `encrypted_credentials`/cookie/kunci; reauth tanpa `sessionId` ditolak; endpoint member hanya mengembalikan job milik JWT yang bersangkutan.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** worker tick 2s (dispatch) + health tick 60s, mount routes dengan `authenticateToken`, feature flag default `0`.
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(nexabot): wiring orchestrator di balik feature flag"`.

---

### Task 9: Dashboard admin dan aktivitas member

**Files:**
- Create: `src/pages/AdminNexabotSessions.tsx`, `src/pages/MyGenerationActivity.tsx`
- Modify: `src/App.tsx`, `src/components/layout/Sidebar.tsx`
- Test: `test/nexabotSessionsUi.test.ts`

**Interfaces:**
- Consumes: endpoint Task 8.
- Produces: route `/admin/nexabot-sessions` dan `/my-generation-activity`; komponen `AdminNexabotSessions`, `MyGenerationActivity`.

- [ ] **Step 1: Tulis test gagal (pemeriksaan sumber)**: empat kartu session dirender dari `SESSION_IDS`; keenam tombol ada; tidak ada string `encrypted_credentials`, `cookie=`, atau `apiKey` di JSX; route terdaftar di `App.tsx`; `/queue` masih terdaftar; halaman member tidak merender ID session.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** kedua halaman mengikuti gaya `AdminSystemSettings.tsx` dan `Queue.tsx`; sembunyikan kredensial; tampilkan status, slot, aktif/selesai/gagal, waktu, dan tombol aksi.
- [ ] **Step 4: Jalankan test** — expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(nexabot): dashboard session dan aktivitas member"`.

---

### Task 10: Load test 30/50/100 member dan checklist rollout

**Files:**
- Create: `test/nexabotLoad100.test.ts`
- Create: `docs/superpowers/plans/2026-12-16-nexabot-rollout-checklist.md`
- Test: `test/nexabotLoad100.test.ts`

**Interfaces:**
- Consumes: seluruh modul Task 1–9 dengan upstream tiruan.
- Produces: tidak ada API baru; artifact test + checklist.

- [ ] **Step 1: Tulis test gagal** untuk tiga skenario (30/50/100 member): semua request tercatat; owner job benar; tidak ada session melewati `verified_concurrency_limit`; session yang ditandai UNHEALTHY tidak menerima job; tidak ada job hilang; tidak ada dobel charge; hasil sampai ke user yang benar; probe/relay provider lain tidak dipanggil.
- [ ] **Step 2: Jalankan test** — expected FAIL.
- [ ] **Step 3: Implementasi** perbaikan minor yang dibutuhkan agar invariant lolos (jangan menambah provider/flag baru).
- [ ] **Step 4: Jalankan test** — expected PASS; jalankan juga `npm test` penuh dan `npm run typecheck:backend`.
- [ ] **Step 5: Commit** `git commit -m "test(nexabot): simulasi 30/50/100 member"`.

---

## Langkah berikutnya (keputusan 4, batch gambar/voice)

Halaman yang sudah pindah: Image to Video, Music Generator, ARKX Animasi, Voice Over, Edit Image (text-to-image).

Adapter gambar perlu mendukung hasil **sinkron** (bukan hanya `job_id`):

- `/api/generators/image` (cookie): `POST {prompt, refs, aspect, use_unlimited: true}` → respons berisi URL/id gambar.
- `/api/v1/image` (API key): `POST {prompt, model, aspect|image_size, resolution, images:[...]}` → respons berisi URL gambar.
- Kontrak `NexabotAdapter.submit` diperluas menjadi `{ providerJobId?: string; resultUrl?: string }`.
- Router: bila `resultUrl` ada → unduh, `cleanVideoIfVideo`, `storeMedia`, lalu `COMPLETED` tanpa polling.
- Halaman yang menunggu: Dracin, Travel Photo, Virtual Try-On, Upscaler (gambar); Clone Voice butuh multipart `/api/v1/voice/clone`.
- TDD: test adapter (cookie tidak boleh ke endpoint API), test router untuk hasil sinkron, lalu migrasi halaman satu per satu.

## Self-review

- Spec sections 1–6.12 tercakup Task 1–10: session manager (2), health (3), router/adapter (4,6), queue (5), concurrency (6), fair scheduling (6+5), wallet (7), UI (9), recovery (3,6,7), load test & rollout (10).
- Review Focus memiliki test pemilik: Task 4, 6, 3/6, 5/7, 10.
- Nama konsisten: `nexabot_session`, `nexabot_session_lock`, `nexabot_global_job`, `SESSION_IDS`, `routeNextJob`, `claimNext`, `acquireSessionLock`, `listByUser`.
- Flag `NEXABOT_ORCHESTRATOR_ENABLED` default `0` menjamin tidak ada hard reset.
