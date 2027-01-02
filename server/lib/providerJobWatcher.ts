// ─── Watcher generik job provider berkunci server (Seavi/Kie) ──────────────
//
// Masalah: job ARKX SV labs (Seavi) dan Kie AI hanya dipoll browser.
// Tab ditutup di tengah generate = tidak ada yang memfinalisasi hasil,
// memberi notifikasi, atau mengembalikan saldo saat job gagal — refund
// baru datang dari sweeper tiket macet berjam-jam kemudian, dan hasil
// sukses tidak pernah masuk Antrean/notifikasi.
//
// Pola yang diperluas adalah queueWorker yang sudah ada (Nexabot/Posbot/
// Dirghi/UniverseAI): job server-key dicatat di `generation_job`, worker
// mem-poll upstream, menerapkan transisi terminal + refund + notifikasi
// dalam transaksi yang sama. Bedanya hanya sumber pencatatan: untuk
// Seavi/Kie klien tidak pernah memanggil trackGenerationJob, tetapi relay
// SUDAH mencatat setiap job yang diterima upstream ke
// `provider_job_owner` (provider, job_id, user_id, usage_id, created_at).
// Watcher ini menyemai baris generation_job dari catatan pemilik itu —
// generik per provider, tanpa mengubah jalur browser sama sekali:
//
//  - Poll watcher bersifat read-only dan transisi terminal dijaga guard
//    status di queueWorker, jadi tab yang masih terbuka tidak terganggu:
//    browser tetap menerima hasil/refund lewat jalurnya, watcher hanya
//    memastikan keadaan akhir + notifikasi tercatat tepat sekali.
//  - Seed hanya sekali per job (tabel penanda provider_job_watch_seed):
//    baris Antrean yang dihapus member tidak hidup lagi, dan job terminal
//    tidak disemai ulang.
//  - Hanya job <6 jam yang disemai: cukup untuk tab ditutup + restart/
//    deploy, tanpa membanjiri member dengan notifikasi job lama saat
//    watcher pertama kali dinyalakan. Job lebih tua tetap ditangani
//    refund sweeper (stuckChargeSweeper).
//  - Admin dan member diperlakukan sama; job admin tanpa usage_id tetap
//    difinalisasi + dinotifikasi, hanya tanpa refund (tidak ada potongan).
import db from '../db.js'
import { PROVIDER_SPECS, type ServerKeyProvider } from './providerMasterKey.js'

/** Provider yang job server-key-nya diawasi watcher generik ini. */
export const PROVIDER_JOB_WATCHER_PROVIDERS = ['seavi', 'kie'] as const
export type ProviderJobWatcherProvider = (typeof PROVIDER_JOB_WATCHER_PROVIDERS)[number]

/** Jendela semai: job pemilik lebih tua dari ini tidak disemai ulang. */
export const PROVIDER_JOB_WATCHER_SEED_WINDOW_MS = 6 * 60 * 60 * 1000
/** Interval semai watcher (poll upstream-nya sendiri di queueWorker). */
export const PROVIDER_JOB_WATCHER_INTERVAL_MS = 30_000

db.exec(`
  CREATE TABLE IF NOT EXISTS provider_job_watch_seed (
    provider TEXT NOT NULL,
    job_id TEXT NOT NULL,
    seeded_at INTEGER NOT NULL,
    PRIMARY KEY (provider, job_id)
  )
`)

export interface SeedWatcherHasil {
  /** Baris generation_job baru yang disemai putaran ini. */
  disemai: number
  /** Kandidat owner yang diperiksa putaran ini. */
  diperiksa: number
}

/**
 * Satu putaran semai: salin job Seavi/Kie terbaru dari provider_job_owner
 * ke generation_job (credential_source='server', server_poll=1) supaya
 * queueWorker mem-poll + memfinalisasi + menotifikasi + me-refund-nya.
 * Idempoten: penanda seed + UNIQUE(user_id, provider, job_id).
 */
export function semaiJobProviderKeAntrean(now = Date.now()): SeedWatcherHasil {
  const hasil: SeedWatcherHasil = { disemai: 0, diperiksa: 0 }
  const batas = now - PROVIDER_JOB_WATCHER_SEED_WINDOW_MS
  for (const provider of PROVIDER_JOB_WATCHER_PROVIDERS) {
    let rows: Array<{ job_id: string; user_id: number; usage_id: number | null; created_at: number }>
    try {
      rows = db.prepare(
        `SELECT o.job_id, o.user_id, o.usage_id, o.created_at
           FROM provider_job_owner o
           LEFT JOIN provider_job_watch_seed s
             ON s.provider = o.provider AND s.job_id = o.job_id
          WHERE o.provider = ? AND o.created_at >= ? AND s.job_id IS NULL
          ORDER BY o.created_at ASC LIMIT 50`,
      ).all(provider, batas) as typeof rows
    } catch {
      // Tabel owner dibuat lazily oleh providerChargeTicket; belum ada =
      // belum ada job server-key provider ini, bukan error.
      continue
    }
    for (const row of rows) {
      hasil.diperiksa++
      try {
        const disemai = db.transaction((): boolean => {
          const penanda = db.prepare(
            `INSERT INTO provider_job_watch_seed (provider, job_id, seeded_at)
             VALUES (?, ?, ?) ON CONFLICT(provider, job_id) DO NOTHING`,
          ).run(provider, row.job_id, now)
          if (penanda.changes === 0) return false
          // Label model dari usage yang membayar job ini (bila ada) supaya
          // Antrean/notifikasi menyebut modelnya, bukan hanya provider.
          let model = ''
          if (row.usage_id != null) {
            try {
              const usage = db.prepare(
                `SELECT model FROM ${PROVIDER_SPECS[provider as ServerKeyProvider].usageTable} WHERE id = ?`,
              ).get(row.usage_id) as { model?: string } | undefined
              model = String(usage?.model || '').slice(0, 120)
            } catch { /* model hanya label */ }
          }
          const dibuatPada = Number(row.created_at) || now
          const info = db.prepare(
            `INSERT INTO generation_job
               (user_id, provider, job_id, page, model, prompt, status,
                credential_source, server_poll, created_at, updated_at)
             VALUES (?, ?, ?, '', ?, '', 'pending', 'server', 1, ?, ?)
             ON CONFLICT(user_id, provider, job_id) DO NOTHING`,
          ).run(row.user_id, provider, row.job_id, model, dibuatPada, dibuatPada)
          return info.changes > 0
        })()
        if (disemai) hasil.disemai++
      } catch (err) {
        console.error('[provider-job-watcher] semai gagal:', provider, row.job_id, (err as Error)?.message || err)
      }
    }
  }
  return hasil
}

let watcherStarted = false
let watcherBerjalan = false

/**
 * Scheduler watcher — pola sama dengan queueWorker: guard sekali-jalan,
 * tick tumpang-tindih dilewati, interval .unref(). Semai pertama segera
 * saat boot supaya job yang tab-nya ditutup sebelum restart langsung
 * masuk Antrean tanpa menunggu interval.
 */
export function startProviderJobWatcher(): void {
  if (watcherStarted) return
  watcherStarted = true
  const tick = () => {
    if (watcherBerjalan) return
    watcherBerjalan = true
    try {
      const hasil = semaiJobProviderKeAntrean()
      if (hasil.disemai > 0) {
        console.log(`[provider-job-watcher] ${hasil.disemai} job Seavi/Kie disemai ke antrean server`)
      }
    } catch (err) {
      console.error('[provider-job-watcher] tick gagal:', (err as Error)?.message || err)
    } finally {
      watcherBerjalan = false
    }
  }
  tick()
  setInterval(tick, PROVIDER_JOB_WATCHER_INTERVAL_MS).unref()
  console.log('[provider-job-watcher] watcher Seavi/Kie aktif — semai tiap 30 detik dari provider_job_owner')
}
