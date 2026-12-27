import db from '../db.js'
import { nexabotSubmitQueueConfig, type NexabotSubmitQueueConfig } from '../../shared/nexabotProxy.js'
import { serverAccounts } from './nexabotAccounts.js'

/**
 * Batas submit bersamaan PER jalur kredensial (lane), disetel admin.
 *
 * Kenapa di admin, bukan di member
 * --------------------------------
 * Angka ini mengatur antrean internal relay, bukan hak yang bisa dibeli: punya
 * 5 slot di antrian tidak berarti 5 video jalan bersamaan. Yang membatasi
 * paralelitas nyata adalah JUMLAH AKUN di pool server — satu akun ARKX Nxbot hanya
 * menjalankan satu job, dan lane (jalur kredensial) yang sama tidak bisa
 * menjalankan dua job walau `concurrency`-nya 8. Karena itu halaman admin
 * menampilkan kedua angka ini berdampingan.
 *
 * Urutan prioritas: nilai app_settings → env → default katalog. Nilai di luar
 * 1..20 ditolak (20 = batas pool), jadi salah ketik tidak bisa membuka
 * floodgate ke upstream.
 */
export const SUBMIT_CONCURRENCY_SETTING = 'nexabot_submit_concurrency'

const MIN_CONCURRENCY = 1
const MAKS_CONCURRENCY = 20

/** Config antrean submit efektif — dipakai rute relay tiap kali mengantre. */
export function getNexabotSubmitQueueConfig(): NexabotSubmitQueueConfig {
  const base = nexabotSubmitQueueConfig()
  const row = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(SUBMIT_CONCURRENCY_SETTING) as { value: string } | undefined
  const n = Number(row?.value)
  if (!Number.isFinite(n)) return base
  return { ...base, concurrency: Math.max(MIN_CONCURRENCY, Math.min(MAKS_CONCURRENCY, Math.floor(n))) }
}

/**
 * Simpan batas submit bersamaan. Nilai tak valid dilempar sebagai Error dengan
 * pesan yang menyebut batasnya, sama seperti pengaturan harga.
 */
export function setNexabotSubmitConcurrency(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < MIN_CONCURRENCY || n > MAKS_CONCURRENCY) {
    throw new Error(`Submit bersamaan harus antara ${MIN_CONCURRENCY} dan ${MAKS_CONCURRENCY}`)
  }
  const concurrency = Math.floor(n)
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
  ).run(SUBMIT_CONCURRENCY_SETTING, String(concurrency))
  return concurrency
}

/**
 * Paralelitas nyata: sebanyak apa job bisa benar-benar jalan bersamaan.
 * Ini jumlah akun di pool server (mode 'off' menghasilkan 0), bukan angka
 * `concurrency` — itu hanya batas antrean per akun.
 */
export function nexabotRealParallelism(): number {
  return serverAccounts().length
}

/** Paralelitas nyata jalur session cookie: sebanyak akun pool yang punya
 *  cookie sesi. Bulk Affiliate Automation hanya memakai jalur ini. */
export function nexabotSessionParallelism(): number {
  return serverAccounts().filter((a) => !!a.cookie).length
}

// ── Video bulk Affiliate Automation berjalan bersamaan ────────────────────
//
// Beda dengan `nexabot_submit_concurrency` di atas (slot antrean PER akun):
// ini jumlah VARIAN yang diproses bersamaan oleh satu run bulk. Angka
// efektifnya tetap dibatasi jumlah akun pool — satu akun ARKX Nxbot hanya
// menjalankan satu job — jadi menaikkan angka ini tanpa menambah akun pool
// tidak menambah video yang benar-benar jalan bersamaan, hanya menambah
// varian yang menunggu lane. Default 4 = jumlah akun pool Nexabot saat ini,
// supaya semua lane cookie terpakai paralel (bulk 10/10 live bersih 27 Des
// 2026); angka efektif tetap dibatasi akun pool yang benar-benar ada.
// Urutan prioritas sama: app_settings → env → default.

export const BULK_CONCURRENCY_SETTING = 'nexabot_bulk_concurrency'
/** Default bulk mengikuti pool cookie; 1 bila pool kosong (cek ketersediaan yang menggagalkan). */
export function bulkConcurrencyDefault(): number {
  return Math.max(1, nexabotSessionParallelism() || nexabotRealParallelism() || 1)
}
export const BULK_CONCURRENCY_DEFAULT = 4 // kompatibilitas lama; jangan pakai untuk logika baru
const BULK_MIN_CONCURRENCY = 1
const BULK_MAKS_CONCURRENCY = 20

/** Nilai setelan bulk apa adanya (1..20), tanpa dibatasi pool. */
export function getNexabotBulkConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const row = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(BULK_CONCURRENCY_SETTING) as { value: string } | undefined
  const dariDb = Number(row?.value)
  if (Number.isFinite(dariDb)) {
    return Math.max(BULK_MIN_CONCURRENCY, Math.min(BULK_MAKS_CONCURRENCY, Math.floor(dariDb)))
  }
  const dariEnv = Number(env.NEXABOT_BULK_CONCURRENCY)
  if (Number.isFinite(dariEnv)) {
    return Math.max(BULK_MIN_CONCURRENCY, Math.min(BULK_MAKS_CONCURRENCY, Math.floor(dariEnv)))
  }
  return bulkConcurrencyDefault()
}

/**
 * Simpan batas video bulk bersamaan. Nilai tak valid dilempar sebagai Error
 * dengan pesan yang menyebut batasnya, sama seperti pengaturan antrean submit.
 */
export function setNexabotBulkConcurrency(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < BULK_MIN_CONCURRENCY || n > BULK_MAKS_CONCURRENCY) {
    throw new Error(`Video bulk bersamaan harus antara ${BULK_MIN_CONCURRENCY} dan ${BULK_MAKS_CONCURRENCY}`)
  }
  const concurrency = Math.floor(n)
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
  ).run(BULK_CONCURRENCY_SETTING, String(concurrency))
  return concurrency
}

/**
 * Concurrency bulk yang benar-benar dipakai worker: setelan dibatasi jumlah
 * akun pool (paling sedikit 1 — pool 0 berarti tidak ada lane sama sekali dan
 * varian akan gagal lewat cek ketersediaan, bukan menggantung tanpa pekerja).
 */
export function bulkConcurrencyEfektif(): number {
  return Math.min(getNexabotBulkConcurrency(), Math.max(1, nexabotRealParallelism()))
}

/** Concurrency bulk efektif untuk jalur session cookie: dibatasi jumlah
 *  akun pool yang benar-benar punya cookie sesi (bukan akun API-key saja). */
export function bulkConcurrencyEfektifSession(): number {
  return Math.min(getNexabotBulkConcurrency(), Math.max(1, nexabotSessionParallelism()))
}
