# Design: Port Multi Agent Account Manager (MAAM) ke Web ARKXMotion

Tanggal: 2026-12-07  
Status: menunggu persetujuan  
Sumber: `https://github.com/aryarifki/MAAM` (Apache-2.0, di-clone ke `/tmp/opencode/MAAM`)  
Target: `https://arkxmotion-studio.win` (repo `/root/workspace/arkxmotion-studio`)

## Intent & why

User ingin fitur **multi agent account manager** dari MAAM hadir di website ARKXMotion. MAAM aslinya aplikasi Android/Tauri 2: 110 Tauri commands, `session_manager.rs` ~25k baris, 5 protokol native, proxy per akun, chat grup, dan sinkronisasi terenkripsi. User memilih **port penuh dengan adaptasi web**: protokol berjalan di server Express, login via OAuth browser + import cookie/token, tanpa WebView per akun dan tanpa TUN/sing-box lokal.

## Goals

1. Member bisa **menambah, mengedit, menghapus, mengaktifkan akun AI** untuk 5 provider MAAM: Muse/Meta, Hark, Cue/Manus, Dot/ChatGPT, Xiaodou/Doubao — dari website, dengan kredensial tersimpan aman dan terpisah per user.
2. Website bisa melakukan **native-equivalent protocol calls** dari server (bukan WebView): cek status/kuota, kirim pesan, streaming reply, approval.
3. Ada ** chat langsung per akun** dan **chat grup multi-agent** dengan 3 mode: Paralel, Review beruntun, A2A relay — plus `@sebut`, konteks bersama, ekspor Markdown.
4. Ada **proxy per akun** berbasis HTTP/SOCKS5 upstream (server-side routing), tanpa TUN/sing-box lokal.
5. Ada **dashboard status akun** (kuota, auth, proxy, expiry) dan sinkronisasi/backup bundle terenkripsi.
6. Semua data terikat `user_id` ARKXMotion; admin tidak bisa melihat kredensial member.

## Non-goals / anti-goals

- Tidak memport **WebView per akun**, TUN interface, sing-box sidecar, updater APK, tray/window/zoom/theme, community QR.
- Tidak menjalankan **local CLI agent** dari server web (bahaya RCE). External agent hanya OpenAI-compatible HTTP API dengan base URL tervalidasi.
- Tidak menyimpan cookie/token/kata sandi secara plaintext di DB/browser. MAAM asli menyimpan plaintext `accounts.json`; ini **tidak boleh** ditiru.
- Tidak mengubah sistem provider/wallet ARKXMotion yang sudah ada (Clipper, Kie AI, RunningHub, dll.) — MAAM adalah fitur baru, terpisah.
- Tidak meniru所 all 110 Tauri commands satu-satu; yang diport adalah **kapabilitas** yang disebut di Goals.

## Constraints & temuan kode

### MAAM (sumber)
- Backend: semua command ada di `src-tauri/src/lib.rs:2061-2172`; logika inti di `session_manager.rs` (~25k baris). Protokol: `protocol_muse.rs` (Noise_XX_25519_AESGCM_SHA256 + protobuf manual via WSS), `protocol_hark.rs` (REST + long-poll), `protocol_cue.rs` (ConnectRPC + Socket.IO WS), `protocol_xiaodou.rs` (REST + SSE + QR/SMS login), `protocol_dot.rs` (PKCE OAuth + Codex gRPC-over-HTTP).
- Proxy: `proxy_bridge.rs` menerjemahkan HTTP CONNECT/SOCKS5; `singbox_sidecar.rs` untuk TUN — **tidak dipakai**.
- Storage MAAM: `accounts.json` plaintext; enkripsi hanya untuk bundle sync (`sync_bundle.rs`: PBKDF2 120k + AES-256-GCM). Dot OAuth plaintext `dot_oauth.json` (mode 0600).
- Frontend: `src/main.ts` ~659 KB, 16 modal, tanpa router, re-render `innerHTML`.

### Web ARKXMotion
- Auth: JWT access 15m + refresh 7d, `authenticateToken` di `server/middleware/auth.ts`, `req.user.id`. Akses browser juga pakai `arkxmotion_token` localStorage.
- Provider key saat ini: plaintext di `localStorage` (`src/stores/providerManager.ts`) dan sebagian plaintext di SQLite (`sync_token_queue`, `runninghub_claim_token`). **Tidak ada** encrypted secret store.
- Pola server: Express router mount di `server/index.ts`, DB schema di `server/db.ts` + helper idempoten (`server/lib/clipperDb.ts`), relay dengan `X-App-Token`/`X-Provider-Charge` (`server/lib/providerRelay.ts`), SSRF guard di `server/lib/uploadGuards.ts`.
- Routing: `src/App.tsx` + `routeMeta.ts` + Sidebar/CommandPalette; test kontrak menu tersembunyi di `test/hiddenMenus.test.ts`.
- Testing: Node built-in test (`test/*.test.ts`), DB sementara via `ARKXMOTION_DB_PATH`, fake upstream HTTP server.

## Approaches

1. **Copy Tauri command surface 1:1 ke Express** — ditolak: 110 command, banyak UI/window-specific, dan WebView/TUN tidak ada di web.
2. **Pakai iframe/embed frontend MAAM** — ditolak user (Opsi C); tidak menyatu dengan auth & UI web.
3. **Port kapabilitas inti ke modul web-native** (dipilih): satu fitur "Multi Agent" dengan DB per-user, klien protokol server-side, UI React, proxy HTTP/SOCKS5 tingkat server, dan adaptasi login. Ini yang didesain di bawah.

## Design detail

### 1. Data & keamanan

Tabel baru (helper idempoten `server/lib/maamDb.ts`, pola `clipperDb.ts`), semua `user_id` + index:

- `maam_accounts`: id, user_id, provider (`muse|hark|cue|dot|xiaodou`), alias, uuid, status_auth, quota_json, cookie_expiry, proxy_url, proxy_pool_id, lightweight_chat, active_agent, created_at, updated_at.
- `maam_secrets`: id, user_id, account_id, kind (`cookie|token|oauth|api_key`), ciphertext, iv, auth_tag, created_at. **Selalu terenkripsi AES-256-GCM** dengan kunci turunan `MAAM_SECRET_KEY` (ATAU fallback hash `JWT_SECRET` + label tetap). Kunci tidak pernah dikirim ke browser; endpoint tidak pernah mengembalikan secret, hanya `has_secret: boolean` + expiry.
- `maam_groups`, `maam_group_members`, `maam_messages`, `maam_group_runs`, `maam_direct_topics`.
- `maam_proxy_pools`, `maam_proxy_nodes`, `maam_external_agents` (hanya HTTP API, base URL HTTPS/loopback tervalidasi; **tidak ada command/args**).
- `maam_oauth_states`: state, user_id, provider, code_verifier, created_at, expires_at (PKCE).
- `maam_sync_bundles`: user_id, name, created_at, size (metadata saja; file bundle di-unduh langsung).

 helper `server/lib/maamCrypto.ts`: `encryptSecret(plain)`, `decryptSecret(row)`, `fingerprint(secret)` (SHA-256 untuk audit, tidak reversible). Semua akses secret dicatat di `maam_audit_log` (user, account, action, IP, waktu) tanpa nilai secret.

### 2. Provider adapters (server-side)

Modul `server/lib/maamProtocols/` satu file per provider, antarmuka umum:

```ts
interface MaamProtocol {
  provider: 'muse'|'hark'|'cue'|'dot'|'xiaodou'
  status(account): Promise<{ auth, quota, expiry }>
  send(account, { prompt, threadId?, attachments?, approval? }): AsyncIterable<MaamEvent>
  resolveApproval(account, approvalId, decision): Promise<void>
  logout(account): Promise<void>
}
```

- **Hark**: REST `app.hark.com/api/*` + long-poll `/sync/poll`, PKCE via browser redirect + callback endpoint `/api/maam/oauth/hark/callback`.
- **Cue**: ConnectRPC `api.manus.im` + Socket.IO `wss://api.manus.im/socket.io/`, token/cookie import, agent listing & custom role.
- **Xiaodou**: REST `api-normal.doubao.com`, SSE `/chat/completion`, QR login (QR ditampilkan di UI, poll server), SMS OTP via UI form.
- **Dot**: PKCE OAuth `auth.openai.com` (browser redirect + callback), Codex gRPC-over-HTTP `codex-cloud-backend.chatgpt.com/grpc`, refresh token terenkripsi.
- **Muse**: REST auth/quota + WSS Noise/protobuf ke `hatch.metaaivm.com` — **paling berisiko**; jika gateway berubah, adapter jatuh ke mode "manual cookie + status only" dengan pesan jujur di UI, bukan palsu sukses.

Semua request keluar memakai `assertSafeSourceUrl`/allowlist host per provider + proxy opsional. Tidak ada `eval`, tidak ada HTML WebView injection.

### 3. Login & import flow (adaptasi web)

- OAuth provider (Hark, Dot, Cue): tombol "Hubungkan" → server buat state+PKCE → redirect browser → callback simpan token terenkripsi → UI tampil status.
- Cookie import (Muse, Xiaodou, fallback semua): textarea cookie/token → server validasi ringan (host, format) → enkripsi → tidak pernah direturn.
- QR Xiaodou: server request QR, UI tampil gambar, polling status;提拔 tos.
- Setiap akun punya opsi "Uji koneksi" yang memanggil `status()` tanpa mengirim prompt.

### 4. Group chat & direct chat

- Endpoint `/api/maam/groups`, `/api/maam/groups/:id/messages`, `/api/maam/groups/:id/workflow`.
- Orkestrator `server/lib/maamOrchestrator.ts`: `parallel` (semua member并发), `review` (berurutan dengan konteks sebelumnya), `a2a_relay` (hop 1-3). Stream event via SSE `/api/maam/stream/:runId` (bukan WebSocket agar melewati proxy/nignx yang sudah ada).
- `@member`/`@all`, konteks bersama, ekspor Markdown. Approval ditampilkan sebagai tombol Setuju/Tolak yang memanggil `resolveApproval`.
- External agent: hanya OpenAI-compatible HTTP API (`group_transport.rs` diport); validasi base URL dengan `assertSafeSourceUrl`, API key terenkripsi.

### 5. Proxy per akun (server-side)

- `maamProxy.ts` memakai `undici.ProxyAgent`/SOCKS5 agent untuk outbound per akun. Pool dengan rotasi失败 counter + cooldown 60s, **blokir direct** saat semua node gagal (sama seperti `proxy_bridge.rs`).
- UI: halaman "Proxy Pool" dengan tambah node, test latency, binding akun. Tidak ada TUN, tidak ada sing-box, tidak ada `http://` selain loopback untuk local dev.
- Subscription URL (Clash YAML/base64) diparsing ke node HTTP/SOCKS5; format VMess/Trojan/Hysteria ditolak dengan pesan jelas (butuh sing-box yang tidak dipakai).

### 6. Sync/backup

- Export bundle `.maam` dibuat di server dengan PBKDF2-SHA256 120k + AES-256-GCM (sama seperti `sync_bundle.rs`), passphrase minimal 4 karakter, tidak pernah disimpan.
- Import bundle: decrypt, validasi ukuran ≤16 MB, pilih akun/group yang akan digabung (konflik uuid ditanyakan), tulis dengan transaksi.
- Cloud sync (WebDAV/Gist/Cloudflare) **tidak dipakai dulu** — tidak ada kredensial cloud per user; only file download/upload manual. Ini disebut eksplisit agar tidak ada janji palsu.

### 7. UI & menu

- Rute baru: `/tools/multi-agent` (label **Multi Agent**, grup **Buat**, pro-only seperti tool lain), alias `/tools/maam`.
- Halaman bertab: **Akun** (kartu provider, status, kuota, tambah/import), **Chat** (direct + grup), **Grup** (mode workflow, anggota), **Proxy**, **Sync**.
- Sidebar + CommandPalette mengikuti pola `Sidebar.tsx`/`CommandPalette.tsx`; `routeMeta.ts` ditambah; test `hiddenMenus.test.ts` tetap hijau.
- Komponen React baru di `src/components/maam/`; klien `src/lib/maam.ts` (fetch same-origin, tanpa kredensial mentah).
- Tidak ada `dangerouslySetInnerHTML` untuk konten pesan; render sebagai teks/Markdown aman.

### 8. Testing & rollout

- Unit test: crypto encrypt/decrypt/tamper, adapter parsing (fake upstream HTTP), orkestrator urutan review/a2a, proxy failover/no-direct, bundle encrypt/decrypt.
- HTTP test: auth required, isolation antar user (user A tidak bisa baca account user B), secret tidak pernah muncul di response, SSRF ditolak, callback state kadaluarsa.
- Gate: `npm test`, `npx tsc --noEmit`, build, dan workflow deploy yang sudah ada (git push → VPS).
- Rollout: fitur di-balik flag `MAAM_ENABLED` (default false di env; aktif setelah admin siap). UI menyembunyikan menu kalau flag mati.

## What's left to the builder (keputusan kecil, saya yang putuskan)
- Nama tabel persis: `maam_*` seperti di atas.
- Nama endpoint: `/api/maam/*` seperti di atas.
- SSE (bukan WebSocket) untuk streaming karena nginx/proxy sudah ada.
- Fallback Muse ke "status only" jika Noise gateway gagal — lebih jujur daripada pura-pura sukses.
- File bundle bernama `arkxmotion-maam-<timestamp>.maam`.

## Builder check (self-review)

Reviewer subagent tidak tersedia (limit free usage), jadi dokumen ini dibaca ulang oleh penulisnya sebagai engineer yang akan mengerjakan. Keputusan yang saya settle sendiri:

1. **Gating**: fitur ini **Pro-only**, mengikuti pola `ProRoute` untuk tool berat lain. Jika user ingin semua member boleh pakai, ini satu baris di route + test menu.
2. **OAuth client**: memakai client ID/publik dari kode MAAM (`protocol_hark.rs`, `protocol_dot.rs`, `protocol_cue.rs`) dengan callback ke `https://arkxmotion-studio.win/api/maam/oauth/<provider>/callback`. Jika provider belum mendaftarkan callback tersebut, UI otomatis memakai jalur **import cookie/token** — tidak ada janji OAuth pasti jalan.
3. **Kunci enkripsi secret**: gunakan `MAAM_SECRET_KEY` (32-byte base64) bila ada; fallback = `sha256(JWT_SECRET + ':maam-v1')`. Deploy tidak gagal hanya karena env belum diisi, tetapi operator disarankan mengisi key dedicated.
4. **Urutan implementasi internal** (tetap satu rilis, di balik flag): DB + UI shell → account CRUD + secret store → 5 protocol adapter → direct/group chat → proxy → sync. Tidak mengubah scope yang disetujui.
5. **External agent**: hanya OpenAI-compatible HTTP API; CLI/local command tetap tidak diizinkan (RCE risk).

Tidak ada pertanyaan user yang tersisa — semua yang bisa ditentukan sendiri sudah diputuskan di atas.
