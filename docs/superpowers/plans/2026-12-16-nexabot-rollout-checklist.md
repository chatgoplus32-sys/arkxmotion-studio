# Rollout Checklist — Nexabot Multi-Session Orchestrator

Plan: `docs/superpowers/plans/2026-12-16-nexabot-multi-session-orchestrator.md`
Spec: `docs/superpowers/specs/2026-12-16-nexabot-multi-session-orchestrator-design.md`

Aturan keselamatan: **tidak ada hard reset**. Setiap tahap punya bukti dan jalan mundur.

| # | Tahap | Bukti wajib | Jalan mundur |
|---|-------|-------------|--------------|
| 1 | Audit source code | Laporan audit integrasi Nexabot (session akun, endpoint, queue, wallet) | — (read-only) |
| 2 | Dokumentasikan integrasi lama | Desain + plan ini di repo | — |
| 3 | Backup | `pm2 stop arkxmotion`? Tidak perlu: backup DB online aman di WAL. `sqlite3 data/arkxmotion.db ".backup data/backups/pre-orchestrator-$(date +%F).db"` dan arsipkan `.env` | Kembalikan file backup |
| 4 | Implementasikan adapter terpisah | Task 4 lolos (`test/nexabotAdapters.test.ts`) | Kode belum aktif tanpa flag |
| 5 | Integrasikan queue | Task 5, 6 lolos | `NEXABOT_ORCHESTRATOR_ENABLED=0` |
| 6 | Integrasikan session manager | Task 2, 3, 8 lolos | `NEXABOT_ORCHESTRATOR_ENABLED=0` |
| 7 | Test empat session | Admin → Nexabot Sessions → Test satu per satu; semua `VALID` | Nonaktifkan session bermasalah |
| 8 | Simulasi 30–100 member | `test/nexabotLoad100.test.ts` hijau + `npm test` penuh | — |
| 9 | Staging | Jalankan dengan upstream rendah (1 session), pantau log `[nexabot-orchestrator]` | Matikan flag |
| 10 | Deploy bertahap | `NEXABOT_ORCHESTRATOR_ENABLED=1` hanya setelah session 1–4 sehat; pantau antrean 30 menit | `NEXABOT_ORCHESTRATOR_ENABLED=0`; job `SUBMITTING`/`PROCESSING` di-drain sampai terminal |
| 11 | Rollback siap | Bila gagal: flag `0`, pastikan `curl -sS http://127.0.0.1:6000/api/health/live` OK, lalu `pm2 restart arkxmotion` | Relay lama tetap terpasang di `/api/public/nexabot` |

## Sebelum menyalakan flag di produksi

```bash
# 1. Kunci enkripsi session harus ada (jangan di-commit ke repo)
grep -q '^NEXABOT_SESSION_ENCRYPTION_KEY=.\+' /opt/arkxmotion-studio/.env && echo "kunci ada"

# 2. JWT_SECRET wajib ada (login 500 tanpa ini)
grep -q '^JWT_SECRET=.\+' /opt/arkxmotion-studio/.env && echo "jwt ada"

# 3. Migrasi empat akun (idempoten, tidak menghapus plaintext lama)
cd /opt/arkxmotion-studio && npx tsx scripts/migrate-nexabot-sessions.mjs

# 4. Uji tiap session dari UI admin, lalu cek kesehatan API
curl -sS -H "Authorization: Bearer <TOKEN_ADMIN>" \
  https://arkxmotion-studio.win/api/admin/nexabot/sessions | head -c 800
```

## Saat flag menyala

Pantau:

- `pm2 logs arkxmotion --lines 100` untuk `[nexabot-orchestrator]` atau error session.
- Halaman **My Generation Activity**: job harus berpindah `QUEUED → ASSIGNED → SUBMITTING → PROCESSING → COMPLETED`.
- Halaman **Antrean Generate** lama tetap berfungsi (kompatibilitas).
- Saldo member: satu potong per job; refund otomatis hanya saat submit pasti gagal.

## Pemicu rollback

- Job `QUEUED` menumpuk > 15 menit tanpa dispatch padahal ada session `VALID`.
- Session menerima dua job bersamaan (cek kartu: slot tersedia tidak pernah negatif).
- Member kehilangan saldo tanpa job (`nexabot_usage` ada, job tidak ada).
- Cookie atau kredensial muncul di response admin/log.

## Catatan

- Menyalakan flag membutuhkan `NEXABOT_ORCHESTRATOR_ENABLED=1` di `.env` VPS dan restart PM2 (worker membaca flag tiap tick, tapi env baru perlu restart).
- Empat session wajib akun Nexabot terpisah: satu akun = satu job aktif.
- Kredensial pribadi member tetap lewat relay lama, bukan orchestrator.
