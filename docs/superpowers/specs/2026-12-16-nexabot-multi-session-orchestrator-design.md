# Desain: Nexabot Multi-Session Orchestrator untuk ARKXMotion Studio

- Tanggal: 2026-12-16
- Status: **menunggu persetujuan pemilik project** — belum ada kode produksi yang diubah.
- Repo: `arkxmotion-studio` (produksi = VPS, Express + SQLite, PM2 1 instance, nginx). `api/*.ts` adalah cermin Vercel lama dan bukan target produksi.

## 1. Intent dan why

Saat ini member yang menekan Generate bergantung pada satu kredensial Nexabot yang tersedia, dan batas "satu akun = satu job aktif" membuat member lain ditolak (`429 queued`) atau menunggu di klien. Target: **30–100+ member** bisa menekan tombol Generate seperti biasa, sementara backend memilih di antara **empat akun Nexabot**, mengantre, membatasi concurrency, memantau, dan mengembalikan hasil ke pemiliknya. Penyedia tetap Nexabot; tidak ada provider switching, kebocoran cookie, dobel tagih, atau job hilang. Fitur lain ARKXMotion harus tetap berjalan.

## 2. Goals

1. Satu *global generation queue* bernama logis `arkx-nexabot-global-queue` untuk semua job Nexabot.
2. `NexabotSessionManager` mengelola tepat empat session (`NEXABOT_SESSION_1..4`), satu per akun Nexabot.
3. `NexabotMultiSessionRouter` memilih session sehat dengan slot tersedia, round-robin saat kapasitas sama.
4. Dua adapter terpisah: browser (cookie) dan API (kunci), dengan aturan kompatibilitas endpoint yang eksplisit.
5. Semua negara job persisten di SQLite; klaim atomik; tidak ada job yang hilang saat restart.
6. Wallet existing dipakai: sekali reserve, sekali charge, refund sesuai aturan lama.
7. Admin melihat empat kartu session tanpa cookie mentah; member melihat aktivitasnya tanpa mengetahui session.
8. Bisa diuji dengan 30/50/100 member simultan tanpa melewati batas concurrency tiap akun.

## 3. Non-goals dan anti-goals

- **Non-goal:** mengganti payment gateway, sistem membership, atau harga; menambah Redis sekarang; mengubah tombol Generate di halaman member; mengubah alur provider lain.
- **Anti-goal (gagal walau kode jalan):** provider switching otomatis, cookie/API key mentah muncul di dashboard/API/log, satu job dipotong dua kali, job sudah disubmit dipindah ke session lain karena polling gagal, akun expired tetap menerima job, atau fitur existing (wallet, antrean lama, worker, refund) rusak.

## 4. Constraint yang ditemukan saat audit

- Batas 1 job aktif per akun sudah diverifikasi di kode (`server/lib/nexabotAccounts.ts:27-31`, `shared/nexabotProxy.ts:521-537`). Empat akun berarti empat slot aktif; 96 job menunggu pada beban 100 member.
- Antrean submit, job-lock, dan afinitas akun saat ini **in-memory per proses** (`shared/nexabotProxy.ts:398-401`, `server/routes/nexabot.ts:545-558`); PM2 `instances: 1`. Tidak ada Redis/BullMQ di `package.json`, deploy, maupun nginx.
- `generation_job` (`server/db.ts:64-124`) menyimpan `job_id`, `credential_source`, `server_poll`, `poll_misses`, `notified_at`; `nexabot_charge_ticket` (`db.ts:354-364`) mengikat satu potong saldo ke satu job; belum ada kolom `provider_job_id`.
- Kredensial master/akun disimpan plaintext di `app_settings` (`nexabotMasterKey.ts`, `nexabotMasterCookie.ts`, `nexabotAccounts.ts`); cookie tidak pernah boleh dikirim ke browser.
- Endpoint web `/api/v1/generate`, `/api/v1/credits`, `/api/generators/*` memakai cookie + UA/Origin/Referer; `/api/v1/api/credit`, `/api/v1/image`, `/api/generators/voices` menolak cookie. Submit tidak boleh di-retry; polling transient ditunggu (`shared/nexabotProxy.ts:64-66`, `src/lib/nexabotRetry.ts`).
- Pasangan `UPDATE balance` + `INSERT usage` dan `UPDATE status refund` + kredit saldo saat ini **belum** satu transaksi DB (`server/routes/nexabotWallet.ts:435-498, 529-586`).
- Halaman member saat ini bernama "Antrean Generate" (`/queue`); admin mengatur Nexabot di `AdminSystemSettings.tsx`.

## 5. Approaches dan keputusan

| Pendekatan | Kelebihan | Kekurangan | Keputusan |
|---|---|---|---|
| **A. SQLite + lock di DB, PM2 1 instance** | Infra tidak berubah; job dan klaim persisten; cocok dengan batas 4 slot dan deploy VPS yang baru stabil | Tidak bisa dipakai kalau PM2 naik banyak instance | **Dipilih** |
| B. Redis + BullMQ | Distributed lock, observability bawaan | Layanan baru di VPS, ubah deploy, tidak diperlukan saat satu proses | Tidak dipakai sekarang |
| C. SQLite job + Redis lock | Job persisten + lock distributed | Dua sumber kebenaran, kompleks tanpa manfaat pada skala ini | Tidak dipakai |

Keputusan A mengikuti backend existing dan syarat "gas 100 member": yang membatasi adalah 4 slot upstream, bukan mesin antrean. Jika kelak PM2 dijalankan dengan banyak instance, desain ini sudah memisahkan interface `SessionLock` dan `QueueStore` sehingga bisa ditukar ke Redis tanpa mengubah router.

## 6. Arsitektur yang akan dibangun

### 6.1 `nexabot_session` (tabel baru)

Satu baris per akun, ID stabil `NEXABOT_SESSION_1..4`. Kolom: `id`, `label`, `authentication_type` (`cookie` | `api_key`), `encrypted_credentials` (AES-256-GCM), `connection_status`, `health_status`, `verified_concurrency_limit` (default 1), `expiration_status`, `enabled`, `paused`, `last_authenticated_at`, `last_success_at`, `last_error_at`, `last_error_code`, `created_at`, `updated_at`.

- Kredensial dienkripsi dengan `NEXABOT_SESSION_ENCRYPTION_KEY` (secret VPS, bukan repo). Migrasi dari `app_settings` plaintext dilakukan sekali lewat skrip; nilai lama **tidak dihapus** sampai rollout dikonfirmasi (lihat bagian 7).
- API admin **tidak pernah** mengembalikan `encrypted_credentials`, cookie, atau kunci; hanya status + sidik jari SHA256 pendek untuk membedakan akun.
- `active_jobs` dan `available_slots` dihitung dari lock rows aktif, bukan disimpan sebagai angka yang bisa meleset.

### 6.2 `NexabotSessionManager`

- CRUD session internal, enkripsi/dekripsi, validasi bentuk kredensial (cookie satu baris ASCII vs API key).
- `markHealthy`, `markUnhealthy(code)`, `requireReauth`, `enable/disable/pause/resume`.
- Reautentikasi hanya lewat aksi admin sah (extension sync yang sudah ada atau input sekali pakai melalui endpoint admin) — **tanpa login bypass**.
- Satu session UNHEALTHY tidak menghentikan tiga session lain.

### 6.3 Session health monitor

Probe per tipe auth, memakai kebijakan probe existing (single-flight, concurrency 2, timeout 20–25s):

- `cookie` → `GET {BASE}/api/v1/credits`
- `api_key` → `GET {BASE}/api/v1/api/credit`

Klasifikasi: `VALID`, `EXPIRED`, `AUTH_FAILURE`, `PROVIDER_UNAVAILABLE`, `RATE_LIMITED`, `REVOKED`, `REFRESH_REQUIRED`. Aturan: probe 401/403/teks "harus login" → UNHEALTHY + notifikasi admin + stop assign; 429/5xx/timeout sementara → `DEGRADED`, tidak langsung dimatikan; session revoked → `REFRESH_REQUIRED` sampai admin mengautentikasi ulang. Tidak ada retry submit otomatis.

### 6.4 `NexabotMultiSessionRouter`

Algoritma persis:

1. Ambil job `QUEUED` dari global queue (klaim atomik).
2. Baca model; tentukan kelas endpoint yang dibutuhkan (`web-cookie`, `api-key`, atau keduanya).
3. Filter session: `enabled`, tidak `paused`, health `VALID`/`DEGRADED` (bukan `UNHEALTHY`), tipe auth kompatibel, dan `available_slots > 0`.
4. Pilih `available_slots` terbesar; jika sama → round-robin deterministik dengan penanda `last_assigned_at`.
5. Tulis `session_id` + status `ASSIGNED` dalam satu transaksi; ambil lock session.
6. Kirim lewat adapter yang sesuai; status `SUBMITTING` → `PROCESSING` setelah `provider_job_id` diterima.
7. Catat `provider_job_id` di job. **Job yang sudah disubmit tidak pernah dipindah session** walaupun polling gagal.
8. Lepaskan lock hanya pada status terminal (`COMPLETED`/`FAILED`/`CANCELLED`) atau setelah lease stale; langsung dispatch job berikutnya.

### 6.5 Dual adapter

- `NexabotBrowserAdapter`: cookie + UA/Origin/Referer, `/api/v1/generate`, `/api/generators/*`, `/api/v1/credits`.
- `NexabotApiAdapter`: `x-api-key`, `/api/v1/api`, `/api/v1/api/credit`, `/api/v1/image`, `/api/v1/voice*`, `/api/v1/jobs/:id`.

Keduanya punya: validasi auth sebelum request, timeout (submit 180s, job 25s, download 180s mengikuti `shared/nexabotProxy.ts`), error classification (401/403/429/5xx/timeout), job tracking, isolasi kredensial per session, dan penanganan rate-limit dengan `Retry-After`. Matriks kompatibilitas auth×endpoint menjadi konstanta bersama, bukan asumsi di masing-masing adapter. Cookie dari session A tidak pernah dipakai adapter session B.

### 6.6 Global queue (SQLite, `arkx-nexabot-global-queue`)

Tabel baru `nexabot_global_job` sebagai sumber kebenaran, dengan kolom: `id`, `user_id`, `provider` (selalu `nexabot`), `model`, `session_id`, `provider_job_id`, `queue_status`, `credits_reserved`, `credits_charged`, `result_url`, `priority`, `created_at`, `started_at`, `completed_at`, `error_message`, `idempotency_key`. Status: `QUEUED`, `ASSIGNED`, `SUBMITTING`, `PROCESSING`, `COMPLETED`, `FAILED`, `CANCELLED`.

- SQLite WAL + `busy_timeout`; klaim dengan `UPDATE ... WHERE queue_status='QUEUED'` bersyarat dalam transaksi (satu pekerja yang mendapat `changes > 0`).
- `generation_job` dipertahankan sebagai cermin kompatibilitas untuk halaman `/queue` dan worker lama: kolom `status` lama (`pending`/`processing`/`done`/`failed`) diupdate mengikuti `queue_status`, dan `job_id` diisi `provider_job_id`. Tidak ada dua sumber kebenaran untuk keputusan penjadwalan.
- `idempotency_key` unik per (user, request, model) untuk mencegah submit ganda.

### 6.7 Concurrency control

Satu baris lock per session di `nexabot_session_lock`: `session_id` (UNIQUE), `lock_token`, `job_id`, `lease_until`, `heartbeat_at`. Aturan:

- Atomic acquire: `UPDATE ... SET lock_token=?, job_id=?, lease_until=? WHERE session_id=? AND (lock_token IS NULL OR lease_until < now)`; hanya `changes=1` yang boleh submit.
- Lease renewal oleh dispatcher/poller tiap 30s; safe release hanya bila `lock_token` cocok.
- Stale lock recovery setelah lease habis (job tetap dicatat, tidak dianggap gagal).
- Default concurrency = `verified_concurrency_limit` = 1 per akun; bisa dinaikkan hanya jika admin membuktikan batas resmi baru.
- Request HTTP yang terkirim **tidak** dihitung selesai; slot dilepas setelah status provider terminal.

### 6.8 Fair scheduling

- Round-robin per member untuk job `QUEUED` (urutan: prioritas admin dulu, lalu giliran member dengan job menunggu paling sedikit).
- Default: maks 10 job `QUEUED` per member, maks 2 job aktif per member, admin prioritas tinggi. Nilai bisa disetel admin lewat `app_settings`.
- Member bisa membatalkan job `QUEUED`; job `SUBMITTING`/`PROCESSING` tidak dibatalkan lewat antrean (harus lewat mekanisme provider bila ada).

### 6.9 Wallet

- `reserve` tetap memakai `X-Nexabot-Charge` + `nexabot_charge_ticket` (TTL existen 30 menit reservasi 2 menit).
- Perbaikan yang wajib: `UPDATE balance` + `INSERT usage` + reservasi tiket dibungkus `db.transaction`; refund (`UPDATE usage status` + kredit saldo) juga satu transaksi.
- Charge hanya saat submit berhasil; **tidak ada potongan saat polling**; refund mengikuti aturan lama (gate tiket `consumed`, jendela 60 menit, 429 melepas reservasi tanpa refund).
- `nexabot_upstream_usage` mencatat biaya + `session_id` + sidik jari kredensial, bukan cookie.

### 6.10 UI

- Admin: menu **ARKX Admin > Provider Management > Nexabot Sessions** (`/admin/nexabot-sessions`). Empat kartu: auth status, health, available slots, active/completed/failed jobs, last success, last auth error, concurrency limit. Tombol: Test Session, Reauthenticate, Enable, Disable, Pause, Resume. Cookie mentah tidak pernah dirender.
- Member: halaman **My Generation Activity** (`/my-generation-activity`) menampilkan job ID, model, queue status, progress, waktu dibuat/selesai, preview, download. Session tidak ditampilkan. Route `/queue` lama tetap berfungsi selama rollout.

### 6.11 Error recovery

Tangani: session expired/invalid, 429, 500, 503, network timeout, worker crash, kehilangan koneksi DB, duplicate request, provider job timeout. Aturan: tidak retry submit buta; rekonsiliasi memakai `provider_job_id` bila tersedia; job terminal tidak ditimpa; notifikasi admin sekali per insiden; session gagal diisolasi.

### 6.12 Load test dan rollout

- Test otomatis dengan upstream tiruan untuk 30/50/100 member simultan. Invariant: semua request tercatat, owner benar, tidak ada session melewati concurrency, session gagal tidak menghentikan session lain, tidak ada job hilang, tidak ada dobel billing, hasil sampai ke member benar, other providers tetap jalan.
- Rollout bertahap: audit (selesai) → dokumen ini disetujui → backup DB → adapter + tabel + lock → migrasi 4 akun → uji 4 session → simulasi 30/50/100 → staging → deploy bertahap dengan feature flag → rollback siap (nonaktifkan flag, kembalikan ke relay lama). **Tidak ada hard reset.**

## 7. Keputusan tambahan setelah builder check

1. **Pemetaan akun → session.** Sesuai instruksi pemilik, ada empat akun dan masing-masing punya session cookie. Migrasi mengambil maksimal empat entri dari pool existing (legacy `utama` + `nexabot_master_accounts`) dan menamainya `NEXABOT_SESSION_1..4`. Akun yang menyimpan **cookie dan API key** disimpan keduanya, dengan `preferred_auth_type=cookie` untuk endpoint web dan `api_key` sebagai cadangan; bukan dua session. Jika pool berisi lebih dari empat akun, kelebihannya tetap di UI lama dan tidak masuk orchestrator. Jika kurang dari empat, migrasi gagal dengan pesan jelas — tidak ada session fiktif. UI `master-accounts` lama **coexists** selama rollout; UI baru yang menjadi acuan orchestrator.
2. **Kontrak Generate.** Jalur baru bersifat fire-and-forget: `POST` mengembalikan `job_id` antrean, member tidak perlu polling upstream. Dispatcher server yang submit, poll, unduh, simpan hasil, dan notifikasi lewat `nexabotOrchestratorWorker`. Endpoint relay lama `/job/:id`, `/download/:id`, `/save/:id` tetap ada untuk kompatibilitas dan untuk job lama, bukan dipakai jalur baru.
3. **Model → kelas endpoint.** Matriks punya tiga nilai: `cookie`, `api_key`, `both`. `/api/v1/jobs/:id` dan `/api/v1/jobs/:id/download` adalah `both` — job yang disubmit lewat cookie tetap dipoll dengan cookie session yang sama. Aturan "job tidak pindah session" mengikat `session_id` sejak submit; polling memakai session itu, bukan memilih ulang.
4. **Tiket saldo saat antre panjang.** Reserve tiket terjadi **saat dispatch**, bukan saat enqueue. Job `QUEUED` tidak memegang reservasi. Saat `ASSIGNED`, tiket di-reserve dengan TTL 2 menit yang ada; bila kedaluwarsa sebelum submit, reservasi dilepas dan diulang dengan `usage_id` yang sama — tidak ada charge baru. Charge hanya setelah submit 2xx.
5. **Cutover & rollback.** Nilai plaintext lama **tidak dihapus** saat migrasi; hanya ditandai `migrated_at`. Penghapusan dilakukan setelah flag menyala penuh dan admin mengonfirmasi. Mematikan flag menghentikan dispatch job baru; job `SUBMITTING`/`PROCESSING` dibiarkan selesai (*drain*), lalu flag off mengembalikan Generate ke relay lama. Job lama yang sudah in-flight sebelum cutover tetap dipegang worker lama (afinitas memori tidak dipindah).
6. **Kredensial pribadi member.** Kunci/cookie pribadi member tetap memakai jalur relay lama dan charge ticket yang ada; **tidak** masuk empat session orchestrator. Ini menjaga fitur existing dan billing lama tidak berubah.
7. **Reautentikasi.** Endpoint reauth wajib menyertakan `sessionId` eksplisit dan `kind` (`cookie`|`api_key`). Sync extension tetap mengisi antrean token member, bukan mengganti session server — dengan demikian tidak bisa menimpa session yang salah.

## 8. Yang diserahkan ke builder (keputusan teknis kecil)

Struktur file, nama kolom tambahan migration SQL, nilai env/config default, susunan komponen React, format notifikasi admin, dan rincian test harness ditentukan saat menulis rencana implementasi, selama tidak bertentangan dengan bagian 3–6 di atas.
