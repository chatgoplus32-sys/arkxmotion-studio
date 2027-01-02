// ─── Worker antrean bulk Affiliate Automation (server-side) ───────────────
//
// Dulu antrean bulk jalan di browser (loop di AffiliateAutomation.tsx):
// tab ditutup → antrean mati, varian macet di `generating`, saldo sudah
// terpotong tanpa video. Sekarang antrean jalan di sini: satu baris
// `affiliate_auto_bulk_run` per run, diproses oleh worker dengan
// konkurensi N varian bersamaan (pola yang sama dengan
// server/lib/queueWorker.ts: guard sekali-jalan, jeda awal, setInterval
// .unref()). N default 4 (semua lane pool), diatur admin (app_settings / env
// NEXABOT_BULK_CONCURRENCY), dan dibatasi jumlah akun pool ber-cookie —
// satu akun hanya menjalankan satu job, jadi paralel nyata =
// min(N, akun pool ber-cookie). Tiap varian in-flight dilacak di tabel
// `affiliate_auto_bulk_run_job` (bukan lagi satu set kolom current_* di
// run, yang saling menimpa begitu 2+ varian jalan bersamaan).
//
// Alur satu varian (sama persis dengan jalur frontend, hanya lokasinya pindah):
//   0. tunggu lane ARKX Nxbot bebas SEBELUM potong saldo (MODEL_BUSY → tunggu,
//      bukan gagal) — varian tidak ditagih saat semua lane sibuk;
//   1. klaim varian — cap video harian (P1-6) dicek + dicatat di /start yang
//      sama, status -> `generating`;
//   2. potong wallet (kecuali admin) lewat potongSaldoNexabotServer —
//      pemotongan yang sama dengan POST /deduct, usage_id disimpan di job
//      supaya resume bisa me-refund;
//   3. cek kelayakan bulk wajib Unlimited (bulkCookieEligible — aturan yang
//      sama dengan relay jalur cookie) — tanpa ini, worker bisa memakai
//      sesi Unlimited operator untuk member yang tidak berhak;
//   4. submit HANYA lewat session cookie akun ARKX Nxbot di pool server
//      (submitNexabotOmniSession — endpoint web /api/v1/generate, menghormati
//      paket Unlimited). API key TIDAK pernah jadi fallback: kalau cookie
//      ditolak/kedaluwarsa, varian gagal + saldo direfund dan admin
//      memperbarui cookie lewat dashboard. Nilai cookie tidak pernah
//      dikirim ke browser maupun disimpan di baris run.
//   5. poll sampai selesai/gagal (maks 20 menit, seperti polling frontend),
//      lalu unduh hasil, BERSIHKAN watermark-nya (watermarkCleaner: exact
//      Gemini reverse-alpha per frame, fallback blur region katalog), baru
//      simpan ke R2/disk (storeMedia) dan tandai varian `done` dengan
//      result_url yang sama validasinya dengan /complete. GERBANG KERAS:
//      hanya exact Gemini terverifikasi frame yang boleh disimpan;
//      gagal/blur/tidak terverifikasi = video berwatermark tidak disimpan,
//      saldo tidak direfund, Retry mengulang finishing job yang sama
//      tanpa potong/submit baru (state finishing_* di varian).
//   Satu varian gagal TIDAK menghentikan antrean; saldo varian gagal
//   di-refund (autoRefundUsage, idempoten).
//
// Keputusan desain (ringkas; detail di PR):
//   - RESTART: tidak ada status 'interrupted'. Run yang masih 'running'
//     saat server restart DILANJUTKAN tick berikutnya dari state DB:
//     varian yang sedang `generating` + ada job upstream yang tercatat di
//     tabel job -> poll job itu lagi (bukan submit ulang); tanpa job id ->
//     varian ditandai gagal + refund (job-nya tidak bisa dilacak lagi, dan
//     user bisa Retry). Varian yang sudah `done` tidak pernah diproses ulang.
//   - STOP: kooperatif. Tombol berhenti mengubah run jadi 'stopping'; loop
//     mengeceknya tiap poll (15 detik), antar varian, dan saat menunggu lane.
//     SEMUA varian in-flight DITANDAI GAGAL + SALDO DIREFUND — bukan
//     dibiarkan selesai — karena user yang menekan berhenti tidak mau
//     menunggu sampai 20 menit dan tidak mau membayar video yang tidak
//     dimintanya lagi. Varian yang sudah selesai tetap `done`.
//   - Submit AMBIGU (timeout/5xx — job mungkin sudah terbentuk tapi id-nya
//     tidak diketahui): refund, varian gagal. Video yang mungkin terbentuk
//     tidak bisa diambil tanpa job id, jadi menahan uang user lebih buruk
//     daripada me-refund dan membiarkan Retry.
//   - MODEL_BUSY (semua lane sibuk, 429): BUKAN gagal — varian menunggu
//     lane bebas (maks 10 menit total per varian, lalu gagal + refund).
//     Submit yang sudah ditagih tidak diulang dari klaim; yang belum
//     ditagih tidak dipotong sampai lane ada.
//   - SATU antrean aktif per campaign dijaga UNIQUE INDEX parsial di DB
//     (bukan hanya di memori), jadi dua tab / dua proses tidak bisa
//     menjalankan antrean yang sama bersamaan.
//   - Batas umur run 12 jam: run yang lebih tua dari itu dihentikan sebagai
//     'failed' supaya tidak menggantung selamanya kalau upstream macet.
import db from '../db.js'
import { alertGenerateBerhasil } from './alerts.js'
import {
  submitNexabotOmniSession,
  fetchNexabotOmniStatusSession,
  fetchNexabotOmniDownloadSession,
  validateOmniFlashPayload,
  nexabotOmniSessionAvailability,
  type NexabotSubmitResult,
  type NexabotStatusResult,
} from './arkxNexabot.js'
import { bulkConcurrencyEfektifSession } from './nexabotQueueSettings.js'
import { bulkCookieEligible } from './nexabotAccounts.js'
import { potongSaldoNexabotServer } from '../routes/nexabotWallet.js'
import { autoRefundUsage, type AutoRefundHasil } from './autoRefund.js'
import { storeMedia, DISK_FILE_BASE } from './mediaStorage.js'
import { cleanVideoWatermark, watermarkExactTerverifikasi, type CleanVideoResult } from './watermarkCleaner.js'
import { jaminNarasiAffiliate, maksKataNarasiAffiliateServer, targetKataNarasiAffiliateServer, type HasilNarasiAffiliate } from './affiliateNarasi.js'
import { fetchAman, UnduhAmanError } from './unduhAman.js'
import { createNotificationOnce } from './notifications.js'
import {
  catatVideoHariIni,
  resultUrlValid,
  STALE_GENERATING_MINUTES,
} from '../routes/affiliateAuto.js'
import { deteksiOverclaimDenganProduk } from '../../shared/affiliateOverclaim.js'
import { gayaPovAffiliate, stagingPovAffiliate, gayaBerjalanAffiliate, gayaHangerAffiliate, stagingBerjalanAffiliate, stagingLipSyncAffiliate, blokUcapanAffiliate, parseVarianProdukAffiliate, stagingVarianProdukAffiliate, promptIntiVarianBerorangAffiliate, susunPromptBerorangAffiliate, susunPromptPovAffiliate, parseFotoProdukAffiliate, validasiTemplateDialogAffiliate, normalisasiTemplateDialogAffiliate, dialogSederhanaAffiliate, kataMinimumWajibAffiliate, ctaAffiliate, promptProdukTanpaTanganAffiliate, backgroundDariOutfitAffiliate, backgroundDariVideoPromptAffiliate } from '../../shared/affiliatePov.js'
import { outfitUntukUrutan } from '../../shared/affiliateOutfit.js'
import { isAdminUser } from './nexabotChargeTicket.js'
import { gabungFotoJadiGrid } from './aspectCrop.js'

/** Jeda antar poll status ARKX Nxbot (setelah tahap awal yang rapat). */
export const BULK_JEDA_POLL_MS = 10_000

/**
 * Jeda poll adaptif: video pendek sering selesai jauh di bawah 1 menit,
 * jadi menunggu 15 detik penuh setelah job selesai hanya menambah jeda
 * mati rata-rata ~7 detik per video. Diperketat 22 Des 2026: 3 detik di
 * menit pertama, 6 detik sampai 3 menit, lalu jeda dasar 10 detik —
 * deteksi selesai lebih cepat ±4 detik per video, beban upstream tetap
 * kecil karena yang dicek hanya status job sendiri.
 */
export function jedaPollBulkBerikutnya(msBerlalu: number, jedaDasar: number = BULK_JEDA_POLL_MS): number {
  if (msBerlalu < 60_000) return Math.min(3_000, jedaDasar)
  if (msBerlalu < 180_000) return Math.min(6_000, jedaDasar)
  return jedaDasar
}
/** Batas poll satu varian 10 menit: render sehat <4 menit, lebih lama
 *  hampir pasti antre kuota upstream (insiden #2187) — refund terminal. */
export const BULK_MAKS_POLL_MS = 10 * 60 * 1000
/** Batas menunggu lane ARKX Nxbot bebas per varian (pre-check + retry submit
 *  MODEL_BUSY digabung). Sesudah ini varian digagalkan + refund — lane yang
 *  macet tidak boleh menahan slot konkurensi selamanya. */
export const BULK_MAKS_TUNGGU_LANE_MS = 10 * 60 * 1000
/** Unduhan + pembersihan video bersamaan — tiap video ditahan penuh di
 *  memori (maks 200 MB secara teori; video affiliate nyata ±5-15 MB) plus
 *  satu proses FFmpeg. 4 bersamaan sejajar jumlah lane cookie pool agar
 *  unduh/bersih tidak lagi jadi titik sempit saat semua lane selesai
 *  hampir bersamaan (22 Des 2026; VPS 6 CPU / 10 GB memadai). */
export const BULK_MAKS_UNDUH_BERSAMAAN = 4
/** Batas umur satu run sebelum dihentikan paksa. */
export const BULK_MAKS_RUN_MS = 12 * 60 * 60 * 1000
/** Jeda tick worker yang mengecek run aktif. 5 detik (dulu 30): di produksi
 *  peran api tidak menendang loop, jadi tick ini adalah latensi mulai bulk
 *  (rata-rata 15 dtk -> 2,5 dtk). Query tick hanya membaca id run aktif. */
export const BULK_TICK_MS = 5_000
/** Batas finishing pembersihan watermark per varian, disamakan dengan
 *  Generate/Animasi/Drama Cina (5b2a5d8 + ee44e7f): cleaner geminiKhusus
 *  yang sama (slot child 5s + child 40s + engine 30s, satu geometri),
 *  jadi batas bersih 45 detik, bukan 4 menit. Lewat batas / gagal /
 *  blur / tidak terverifikasi exact: video berwatermark TIDAK disimpan
 *  (gerbang keras, samakan Animasi/Drama Cina) — varian gagal jelas dan
 *  Retry berikutnya mengulang finishing job yang sama tanpa potong baru. */
export const BULK_MAKS_BERSIH_MS = 45_000
/** Batas keras total finalisasi per varian (unduh + narasi + bersihkan
 *  watermark + simpan), sama seperti Generate/Animasi/Drama Cina.
 *  Mulai dihitung saat slot finishing didapat; generate ulang anomali
 *  adalah render baru dengan jendela finalisasi baru. */
export const BULK_FINALISASI_DEADLINE_MS = 60_000
export const BULK_UNDUH_TIMEOUT_MS = 15_000
export const BULK_SIMPAN_TIMEOUT_MS = 15_000

export function buatBatasFinalisasiBulk(
  deadlineMs: number = BULK_FINALISASI_DEADLINE_MS,
  mulaiMs: number = Date.now(),
): <T>(janji: Promise<T>, tahap: string) => Promise<T> {
  return async <T>(janji: Promise<T>, tahap: string): Promise<T> => {
    const sisaMs = deadlineMs - (Date.now() - mulaiMs)
    const galat = (): Error & { nonRetryable?: boolean } => {
      const e = new Error(
        `Finalisasi varian melewati batas ${Math.round(deadlineMs / 1000)} detik di tahap ${tahap} (unduh/narasi/bersihkan watermark/simpan)`,
      ) as Error & { nonRetryable?: boolean }
      e.nonRetryable = true
      return e
    }
    if (sisaMs <= 0) throw galat()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        janji,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(galat()), sisaMs)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}
/** Foto referensi diambil server; tanpa kompres canvas, jadi dibatasi 3 MB
 *  per gambar (dua gambar -> ~8 juta karakter base64, masih di bawah batas
 *  total 10 juta karakter validasi Omni Flash). */
export const BULK_MAKS_MEDIA_BYTES = 3 * 1024 * 1024
/** Hasil video yang diunduh dari ARKX Nxbot dibatasi seperti relay /save. */
export const BULK_MAKS_HASIL_BYTES = 200 * 1024 * 1024
/** Log run disimpan sebagai JSON array; dibatasi supaya baris tidak membengkak. */
export const BULK_MAKS_LOG_BARIS = 200

/**
 * Durasi video affiliate yang diizinkan (detik). ARKX Nxbot Omni Flash (1.2)
 * di upstream hanya menerima 5/10/15 detik — sama seperti QUALITY_OPTIONS
 * `nb:t2v`/`nb:sfv`/`nb:i2v` di halaman Image to Video; 20/30 detik ditolak
 * upstream. Default 15 — perilaku lama; tarif wallet flat Rp 150/video,
 * tidak tergantung durasi. Campaign lama tersimpan 20/30 detik
 * dinormalisasi ke 15 oleh durasiVideoAffiliate() sebelum submit, jadi
 * antrean bulk tidak pernah mengirim durasi yang akan ditolak.
 */
export const DURASI_VIDEO_AFFILIATE = [5, 10, 15] as const
export type DurasiVideoAffiliate = (typeof DURASI_VIDEO_AFFILIATE)[number]

/**
 * Normalisasi durasi dari input apa pun (body JSON, kolom DB lama, dsb.)
 * → 5/10/15. Nilai lain / kosong / bukan angka → 15 (default lama);
 * termasuk nilai lama 20/30 yang ditolak Omni Flash.
 */
export function durasiVideoAffiliate(value: unknown): DurasiVideoAffiliate {
  const n = typeof value === 'string' ? Number(value.trim()) : Number(value)
  return (DURASI_VIDEO_AFFILIATE as readonly number[]).includes(n) ? (n as DurasiVideoAffiliate) : 15
}

/**
 * Batas kata narasi server selaras klien (audit ketat 25 Des 2026):
 * maks script+CTA 5 dtk=8, 10 dtk=16, 15 dtk=25; target 7/16/25 (tempo nyata Omni ±2 kata/detik, efektif 1,8).
 * Di atas maks worker menggagalkan SEBELUM klaim/potong saldo supaya
 * CTA tidak terpotong di video jadi.
 */
export function targetKataNarasiServer(durasiDetik: number): { target: number; maks: number } {
  return targetKataNarasiAffiliateServer(durasiVideoAffiliate(durasiDetik))
}
export function maksKataNarasiServer(durasiDetik: number): number {
  return maksKataNarasiAffiliateServer(durasiVideoAffiliate(durasiDetik))
}
export function narasiKepanjanganServer(
  script: string,
  cta: string,
  durasiDetik: number,
  maksOverride?: number,
): { kata: number; maks: number } | null {
  const kata = `${script || ''} ${cta || ''}`.trim().split(/\s+/).filter(Boolean).length
  const maks = Math.max(maksKataNarasiServer(durasiDetik), maksOverride || 0)
  return kata > maks ? { kata, maks } : null
}

const tidurNyata = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export interface BulkRunRow {
  id: number
  user_id: number
  campaign_id: number
  status: 'running' | 'stopping' | 'done' | 'stopped' | 'failed'
  total: number
  selesai: number
  berhasil: number
  gagal: number
  current_variant_id: number | null
  current_upstream_job_id: string
  current_upstream_account_id: string
  current_usage_id: number | null
  /** JSON array id varian pilihan (generate satuan lewat antrean server);
   *  kosong = semua varian eligible campaign (bulk biasa). */
  variant_ids?: string
  log: string
  error: string
  created_at: string
  updated_at: string
}

/** Satu varian in-flight dalam satu run — sumber kebenaran resume/stop/
 *  refund paralel. Kolom current_* di run hanya dipertahankan untuk
 *  kompatibilitas (ditulis seperti dulu, dibaca tidak lagi). */
export interface BulkRunJobRow {
  id: number
  run_id: number
  variant_id: number
  upstream_job_id: string
  upstream_account_id: string
  usage_id: number | null
  status: 'running' | 'done' | 'failed'
  created_at: string
  updated_at: string
}

/** Semaphore sederhana in-process (satu proses, sama seperti antrean submit
 *  ARKX Nxbot). Slot ditransfer langsung ke penunggu saat dilepas, jadi jumlah
 *  pemegang tidak pernah melebihi batas walau ada yang bangun bersamaan. */
export function buatSemaphore(batas: number | (() => number)) {
  const batasEfektif = () => Math.max(1, Math.floor(typeof batas === 'function' ? batas() : batas))
  let aktif = 0
  const menunggu: Array<() => void> = []
  async function acquire(): Promise<() => void> {
    if (aktif < batasEfektif()) {
      aktif += 1
      return release
    }
    await new Promise<void>((resolve) => menunggu.push(resolve))
    // Slot sudah ditransfer oleh release() — aktif tidak berubah.
    return release
  }
  function release(): void {
    const lanjut = menunggu.shift()
    if (lanjut) {
      lanjut()
      return
    }
    aktif = Math.max(0, aktif - 1)
  }
  return { acquire }
}

/** Unduhan video bersamaan di seluruh proses (bukan per run) — yang dijaga
 *  adalah memori, bukan run-nya. */
// Batas mengikuti pool cookie dinamis (4 akun=4, 7 akun=7): cap tetap 4
// membuat finalisasi varian antre padahal lane render bebas saat pool naik.
const semaphoreUnduh = buatSemaphore(() => Math.max(BULK_MAKS_UNDUH_BERSAMAAN, bulkConcurrencyEfektifSession()))

/** Buat / perbarui baris job satu varian (upsert per UNIQUE run+variant).
 *  Hanya kolom yang dikirim yang diubah — memanggil tanpa field hanya
 *  memastikan barisnya ada. */
export function catatJobBulk(
  runId: number,
  variantId: number,
  fields: Partial<Pick<BulkRunJobRow, 'upstream_job_id' | 'upstream_account_id' | 'usage_id' | 'status'>> = {},
): BulkRunJobRow {
  const set: string[] = []
  const params: unknown[] = []
  if (fields.upstream_job_id !== undefined) {
    set.push('upstream_job_id = ?')
    params.push(fields.upstream_job_id)
  }
  if (fields.upstream_account_id !== undefined) {
    set.push('upstream_account_id = ?')
    params.push(fields.upstream_account_id)
  }
  if (fields.usage_id !== undefined) {
    set.push('usage_id = ?')
    params.push(fields.usage_id)
  }
  if (fields.status !== undefined) {
    set.push('status = ?')
    params.push(fields.status)
  }
  set.push('updated_at = CURRENT_TIMESTAMP')
  db.prepare(
    `INSERT INTO affiliate_auto_bulk_run_job (run_id, variant_id, upstream_job_id, upstream_account_id, usage_id, status)
     VALUES (?, ?, '', '', NULL, 'running')
     ON CONFLICT(run_id, variant_id) DO UPDATE SET ${set.join(', ')}`,
  ).run(runId, variantId, ...params)
  return ambilJobBulk(runId, variantId) as BulkRunJobRow
}

export function ambilJobBulk(runId: number, variantId: number): BulkRunJobRow | null {
  return (db.prepare(
    'SELECT * FROM affiliate_auto_bulk_run_job WHERE run_id = ? AND variant_id = ?',
  ).get(runId, variantId) as BulkRunJobRow | undefined) ?? null
}

/** Semua job yang masih 'running' di run ini (untuk resume + stop). */
export function ambilJobBerjalanBulk(runId: number): BulkRunJobRow[] {
  return db.prepare(
    `SELECT * FROM affiliate_auto_bulk_run_job
     WHERE run_id = ? AND status = 'running' ORDER BY id ASC`,
  ).all(runId) as BulkRunJobRow[]
}

function tandaiJobBulk(runId: number, variantId: number, status: 'done' | 'failed'): void {
  db.prepare(
    `UPDATE affiliate_auto_bulk_run_job SET status = ?, updated_at = CURRENT_TIMESTAMP
     WHERE run_id = ? AND variant_id = ?`,
  ).run(status, runId, variantId)
}

/** Baris run + log yang sudah diparse, untuk endpoint status & frontend. */
export type BulkRunTampil = Omit<BulkRunRow, 'log'> & { log_lines: string[] }

export interface VarianBulk {
  id: number
  user_id: number
  campaign_id: number
  hook: string
  script: string
  cta: string
  outfit: string
  caption: string
  hashtags: string
  video_prompt: string
  status: string
  result_url: string
  error: string
  updated_at?: string
  /** Retry finishing watermark job yang sama tanpa potong/submit baru. */
  finishing_job_id?: string
  finishing_account_id?: string
  finishing_usage_id?: number | null
}

export class BulkRunAktifError extends Error {}
/** Cap video harian habis di tengah run — run berakhir 'done', sisa varian tidak disentuh. */
/** Run diminta berhenti — loop menyelesaikan administrasi lalu berhenti. */
export class BulkBerhentiError extends Error {}

/** Sinyal internal: audio Omni terbukti anomali, job pengganti sudah
 *  ter-submit (saldo yang sama, tanpa potong ulang) — poll lanjut ke
 *  job baru, bukan gagal/refund. */
class BulkAnomaliUlangError extends Error {
  constructor(public jobIdBaru: string, public accountIdBaru: string) { super('generate ulang anomali') }
}

/** Sinyal internal: gerbang keras watermark tidak lolos (gagal/blur/
 *  timeout/tidak terverifikasi exact). Video berwatermark tidak disimpan,
 *  saldo TIDAK direfund — job+usage disimpan di varian untuk retry
 *  finishing tanpa potong baru (pola Animasi/Drama Cina). */
class BulkWatermarkFinishingError extends Error {}

/** Simpan state retry finishing di varian + tandai gagal jelas. */
function tandaiRetryFinishingWatermark(
  variantId: number,
  userId: number,
  jobId: string,
  accountId: string,
  usageId: number | null,
  sebab: string,
): string {
  const pesan = `Watermark belum berhasil dibersihkan terverifikasi exact (${sebab}), jadi video berwatermark tidak disimpan. Saldo belum direfund — tekan Generate/Retry untuk mengulang finishing job yang sama tanpa potong saldo baru.`
  db.prepare(
    `UPDATE affiliate_auto_variant
     SET status = 'failed', error = ?, finishing_job_id = ?, finishing_account_id = ?,
         finishing_usage_id = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(pesan.slice(0, 500), jobId, accountId, usageId, variantId, userId)
  return pesan
}

/** Kosongkan state retry finishing (done / refund terminal). */
function bersihkanStateFinishing(variantId: number, userId: number): void {
  db.prepare(
    `UPDATE affiliate_auto_variant
     SET finishing_job_id = '', finishing_account_id = '', finishing_usage_id = NULL
     WHERE id = ? AND user_id = ?`,
  ).run(variantId, userId)
}

export function bacaBulkRunUntukKlien(run: BulkRunRow): BulkRunTampil {
  let logLines: string[] = []
  try {
    const parsed: unknown = JSON.parse(run.log || '[]')
    if (Array.isArray(parsed)) logLines = parsed.filter((x): x is string => typeof x === 'string')
  } catch { /* log rusak -> tampilkan kosong */ }
  const { log: _log, ...rest } = run
  return { ...rest, log_lines: logLines }
}

export function ambilBulkRun(id: number): BulkRunRow | null {
  return (db.prepare('SELECT * FROM affiliate_auto_bulk_run WHERE id = ?').get(id) as BulkRunRow | undefined) ?? null
}

export function ambilBulkRunAktifCampaign(campaignId: number, userId: number): BulkRunRow | null {
  return (db.prepare(
    `SELECT * FROM affiliate_auto_bulk_run
     WHERE campaign_id = ? AND user_id = ? AND status IN ('running', 'stopping')
     ORDER BY id DESC LIMIT 1`,
  ).get(campaignId, userId) as BulkRunRow | undefined) ?? null
}

export function ambilBulkRunTerakhirCampaign(campaignId: number, userId: number): BulkRunRow | null {
  return (db.prepare(
    `SELECT * FROM affiliate_auto_bulk_run
     WHERE campaign_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1`,
  ).get(campaignId, userId) as BulkRunRow | undefined) ?? null
}

/** Buat run baru. Lempar BulkRunAktifError kalau masih ada antrean aktif
 *  untuk campaign ini (UNIQUE INDEX parsial di DB). */
/** Id varian pilihan run ini; [] = semua varian eligible (bulk biasa). */
export function variantIdsBulkRun(run: Pick<BulkRunRow, 'variant_ids'>): number[] {
  try {
    const parsed = JSON.parse(run.variant_ids || '[]')
    return Array.isArray(parsed) ? parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []
  } catch { return [] }
}

export function buatBulkRun(userId: number, campaignId: number, total: number, variantIds?: number[]): BulkRunRow {
  try {
    const info = db.prepare(
      `INSERT INTO affiliate_auto_bulk_run (user_id, campaign_id, status, total, variant_ids)
       VALUES (?, ?, 'running', ?, ?)`,
    ).run(userId, campaignId, total, JSON.stringify(variantIds ?? []))
    const run = ambilBulkRun(Number(info.lastInsertRowid))
    if (!run) throw new Error('Gagal membuat antrean bulk')
    return run
  } catch (e: any) {
    if (String(e?.message || '').includes('UNIQUE constraint')) {
      throw new BulkRunAktifError('Antrean masih berjalan untuk campaign ini. Tunggu selesai atau hentikan dulu.')
    }
    throw e
  }
}

/** Minta run berhenti: 'running' -> 'stopping'. Loop yang melihat status ini
 *  menyelesaikan varian yang sedang jalan (gagal + refund) lalu berhenti. */
export function mintaBerhentiBulkRun(id: number, userId: number): BulkRunRow | null {
  const info = db.prepare(
    `UPDATE affiliate_auto_bulk_run SET status = 'stopping', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND status IN ('running', 'stopping')`,
  ).run(id, userId)
  if (info.changes === 0) return null
  return ambilBulkRun(id)
}

export function tambahLogBulkRun(id: number, baris: string): void {
  const run = ambilBulkRun(id)
  if (!run) return
  let lines: string[] = []
  try {
    const parsed: unknown = JSON.parse(run.log || '[]')
    if (Array.isArray(parsed)) lines = parsed.filter((x): x is string => typeof x === 'string')
  } catch { /* mulai dari kosong */ }
  lines.push(baris.slice(0, 300))
  if (lines.length > BULK_MAKS_LOG_BARIS) lines = lines.slice(-BULK_MAKS_LOG_BARIS)
  db.prepare(
    'UPDATE affiliate_auto_bulk_run SET log = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
  ).run(JSON.stringify(lines), id)
}

function simpanCurrent(
  id: number,
  fields: Partial<Pick<BulkRunRow, 'current_variant_id' | 'current_upstream_job_id' | 'current_upstream_account_id' | 'current_usage_id'>>,
): void {
  const run = ambilBulkRun(id)
  if (!run) return
  db.prepare(
    `UPDATE affiliate_auto_bulk_run
     SET current_variant_id = ?, current_upstream_job_id = ?, current_upstream_account_id = ?,
         current_usage_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
  ).run(
    fields.current_variant_id !== undefined ? fields.current_variant_id : run.current_variant_id,
    fields.current_upstream_job_id !== undefined ? fields.current_upstream_job_id : run.current_upstream_job_id,
    fields.current_upstream_account_id !== undefined ? fields.current_upstream_account_id : run.current_upstream_account_id,
    fields.current_usage_id !== undefined ? fields.current_usage_id : run.current_usage_id,
    id,
  )
}

/** Heartbeat: sentuh updated_at supaya tick tahu loop masih hidup. */
function sentuhBulkRun(id: number): void {
  db.prepare('UPDATE affiliate_auto_bulk_run SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id)
}

function hitungBulkRun(id: number, hasil: 'selesai' | 'gagal' | 'dilewati'): void {
  db.prepare(
    `UPDATE affiliate_auto_bulk_run
     SET selesai = selesai + 1,
         berhasil = berhasil + ?,
         gagal = gagal + ?,
         updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
  ).run(hasil === 'selesai' ? 1 : 0, hasil === 'gagal' ? 1 : 0, id)
}

/** Parse datetime SQLite (YYYY-MM-DD HH:MM:SS, UTC) jadi epoch ms. */
function parseWaktuDb(waktu?: string): number | null {
  if (!waktu) return null
  const ms = Date.parse(waktu.replace(' ', 'T') + 'Z')
  return Number.isFinite(ms) ? ms : null
}

/**
 * Varian yang masuk antrean bulk — cerminan server dari `varianAntrean`
 * (src/lib/affiliateAuto.ts): semua yang belum selesai; `generating` yang
 * sudah kedaluwarsa ikut antre (dianggap macet, akan di-retry); `generating`
 * yang masih segar tidak disentuh. Paritas dijaga test.
 */
export function pilihVarianBulkRun<T extends { status: string; updated_at?: string }>(
  variants: T[],
  sekarang: Date = new Date(),
): T[] {
  return variants.filter((v) => {
    if (v.status === 'done') return false
    if (v.status !== 'generating') return true
    const mulai = parseWaktuDb(v.updated_at)
    if (mulai === null) return false
    return sekarang.getTime() - mulai > STALE_GENERATING_MINUTES * 60 * 1000
  })
}

/**
 * Prompt video yang mengunci konsistensi terhadap foto referensi — salinan
 * server dari `promptKonsistensiAffiliate` (src/lib/affiliateAuto.ts).
 * Server tidak mengimpor lib frontend; paritas dijaga test.
 */
export function promptKonsistensiAffiliateServer(opts: {
  videoPrompt: string
  script: string
  /** CTA ikut DIUCAPKAN (paritas dengan builder client) supaya lip-sync
   *  mencakup seluruh narasi yang dianggarkan, bukan script saja. */
  cta?: string
  /** Panjang video (detik): diberitahukan ke model agar temponya pas. */
  durationSeconds?: number
  namaProduk: string
  deskripsiProduk?: string
  catatanKarakter?: string
  outfit?: string
  adaKarakter: boolean
  adaProduk: boolean
  /** Jumlah foto produk referensi yang dikirim (>1 = urut varian warna). */
  jumlahFotoProduk?: number
  /** Foto produk digabung satu gambar grid (batas upstream 2 media/job). */
  fotoProdukDigabung?: boolean
  /** Media produk berupa satu gambar storyboard panel varian (upload). */
  fotoStoryboard?: boolean
  /** Geser rotasi latar per varian (ID varian) agar 5 video tidak berlatar sama. */
  latarSeed?: number
  audioMode?: string | null
  /** Gaya campaign; gaya POV = tangan saja tanpa orang (foto karakter diabaikan). */
  style?: string
  /** Daftar varian produk (warna/tipe) untuk pamer varian; <2 = perilaku lama. */
  productVariants?: string | string[]
  tingkatSederhana?: number
}): string {
  // Master Prompt: gaya Produk Saja Tanpa Tangan memakai master prompt
  // JSON Omni 1.2 apa adanya (video_prompt tersimpan), tanpa orang/tangan.
  if (String(opts.style || '').trim() === 'Produk Saja Tanpa Tangan') {
    // Master prompt tersimpan dipakai apa adanya; bila kosong builder
    // bersama tanpa-tangan (paritas klien, tempo/deadline per durasi).
    if (opts.videoPrompt.trim().includes('"')) return opts.videoPrompt.trim()
    return promptProdukTanpaTanganAffiliate({
      script: opts.script, cta: opts.cta, durasiDetik: opts.durationSeconds,
      varian: parseVarianProdukAffiliate(opts.productVariants),
      namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk,
      seed: opts.latarSeed, tingkatSederhana: opts.tingkatSederhana,
      background: backgroundDariOutfitAffiliate(opts.outfit) || backgroundDariVideoPromptAffiliate(opts.videoPrompt) || undefined,
    })
  }
  const pov = gayaPovAffiliate(opts.style)
  const berjalan = gayaBerjalanAffiliate(opts.style)
  const hanger = gayaHangerAffiliate(opts.style)
  const varianProduk = parseVarianProdukAffiliate(opts.productVariants)
  const pamerVarian = varianProduk.length >= 2
  const adaKarakter = pov ? false : opts.adaKarakter
  // Pamer varian: outfit ditentukan daftar varian — preset outfit satuan
  // akan bertabrakan ("MUST be changed to this outfit" vs ganti tiap varian).
  // Pegang hanger beda: preset outfit adalah pakaian presenter SENDIRI
  // yang tetap sama sepanjang video, jadi tetap dipakai.
  // Background master per varian tersimpan di outfit "Latar: ..."
  // (terlihat di UI); varian lama background-nya hanya di
  // video_prompt master — dua-duanya dibaca supaya benar-benar
  // masuk prompt video, bukan hilang di tengah.
  const backgroundMaster = backgroundDariOutfitAffiliate(opts.outfit)
    || backgroundDariVideoPromptAffiliate(opts.videoPrompt)
  const outfitMentah = backgroundDariOutfitAffiliate(opts.outfit) ? '' : (opts.outfit || '').trim()
  const outfit = pov || (pamerVarian && !hanger) ? '' : outfitMentah
  // Lip-sync berorang ditaruh PALING AWAL prompt (mengalahkan staging
  // video_prompt AI) dan diulang di aturan penutup. POV tidak berubah.
  // Semua gaya non-POV adalah gaya berorang: model tampil dan
  // mengucapkan dialognya sendiri (audio native Omni 1.2), walau tanpa
  // foto karakter. POV tangan saja tidak punya mulut -> voiceover.
  const lipSyncBerorang = !pov
  // Pamer varian berorang/berjalan: prompt INTI PENDEK satu blok tegas.
  // Bukti live 24 Des 2026 15:38 WIB prompt berlapis 8.618 karakter
  // membuat outfit segmen diabaikan model; video_prompt AI yang panjang
  // TIDAK disertakan untuk gaya ini (menenggelamkan segmen outfit).
  const intiVarian = pamerVarian && !pov
  // Berorang: prompt NATURAL ringkas seperti prompt manusia di UI Omni
  // (satu adegan mengalir, transisi outfit di detiknya, dialog Indonesia
  // persis dalam tanda kutip). Bukti live 24 Des 2026 16:57 WIB prompt
  // meta terstruktur panjang membuat transisi outfit tidak terjadi dan
  // narasi jadi karangan generik. Satu builder shared = paritas
  // client/server. POV tidak berubah.
  if (!pov) {
    return susunPromptBerorangAffiliate({
      videoPrompt: opts.videoPrompt,
      script: opts.script,
      cta: opts.cta,
      durationSeconds: opts.durationSeconds,
      namaProduk: opts.namaProduk,
      deskripsiProduk: opts.deskripsiProduk,
      catatanKarakter: opts.catatanKarakter,
      outfit,
      background: backgroundMaster || undefined,
      adaKarakter,
      adaProduk: opts.adaProduk,
      jumlahFotoProduk: opts.jumlahFotoProduk,
      fotoProdukDigabung: opts.fotoProdukDigabung,
      fotoStoryboard: opts.fotoStoryboard,
      latarSeed: opts.latarSeed,
      berjalan,
      hanger,
      varianProduk,
      tingkatSederhana: opts.tingkatSederhana,
      gaya: opts.style,
    })
  }
  if (pov) {
    return susunPromptPovAffiliate({
      script: opts.script, cta: opts.cta, durationSeconds: opts.durationSeconds,
      style: opts.style, varianProduk, latarSeed: opts.latarSeed, background: backgroundMaster || undefined,
      adaProduk: opts.adaProduk, audioMode: opts.audioMode, tingkatSederhana: opts.tingkatSederhana,
    })
  }
  const baris: string[] = intiVarian
    ? [promptIntiVarianBerorangAffiliate(varianProduk, { berjalan, durasiDetik: opts.durationSeconds })]
    : lipSyncBerorang ? [stagingLipSyncAffiliate({ berjalan, pamerVarian })]
    // POV: VOICEOVER LOCK paling depan — bukti live 25 Des 2026 voiceover
    // hilang (audio musik saja) saat blok ucapan hanya di akhir prompt.
    : [blokUcapanAffiliate({ script: opts.script, cta: opts.cta, durasiDetik: opts.durationSeconds, pov, berjalan, pamerVarian: intiVarian, gaya: opts.style, varian: varianProduk, seed: opts.latarSeed, namaProduk: opts.namaProduk, deskripsiProduk: opts.deskripsiProduk, kategoriProduk: (opts as any).kategoriProduk })]
  // POV: video_prompt AI TIDAK disertakan — isinya sering menyebut nama
  // produk/brand asing dari hasil generate script dan menenggelamkan
  // staging tangan-saja; adegan POV cukup dari staging + foto referensi.
  if (!intiVarian && !pov) baris.push(opts.videoPrompt.trim())
  if (pov) baris.push(stagingPovAffiliate(opts.style))
  if (berjalan && !intiVarian) baris.push(stagingBerjalanAffiliate(pamerVarian))
  if (pamerVarian && pov) baris.push(stagingVarianProdukAffiliate(varianProduk, { pov, berjalan, durasiDetik: opts.durationSeconds }))
  if (pov && opts.fotoStoryboard) {
    // Jumlah panel storyboard tidak diketahui server — jangan dikarang
    // dari daftar varian; sebut gambarnya apa adanya.
    baris.push('The product reference is ONE storyboard/poster image — use it ONLY for the product shape and color. NEVER show that image, its grid/panels, headline text, icons, or layout in the video, not even in the first frame; the video opens on the real hands-and-product scene. Do not invent extra product variants beyond those named above.')
  } else if (pov && (opts.jumlahFotoProduk || 0) > 1) {
    baris.push(opts.fotoStoryboard
      ? (pamerVarian
        ? `The product storyboard is ONE image containing side-by-side panels in variant order (left to right: ${varianProduk.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['1st', '2nd', '3rd'][i] || `${i + 1}th`} = ${v}`).join(', ')}) — show each variant exactly as its panel.`
        : 'The product storyboard is ONE image containing side-by-side panels of the product colors/types (left to right) — show every variant exactly as its panel.')
      : opts.fotoProdukDigabung
      ? (pamerVarian
        ? `The product reference photos are combined side by side into ONE grid image (left to right in variant order: ${varianProduk.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['1st', '2nd', '3rd'][i] || `${i + 1}th`} = ${v}`).join(', ')}) — show each variant exactly as its section of the grid.`
        : 'The product reference photos are combined side by side into ONE grid image (left to right) — show every color/type exactly as its section of the grid.')
      : pamerVarian
        ? `Product reference photos are sent in variant order: ${varianProduk.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['1st', '2nd', '3rd'][i] || `${i + 1}th`} photo = ${v}`).join(', ')} — show each variant exactly as its own photo.`
        : 'The following product reference photos show the other colors/types of the same product — show each variant exactly as its own photo.')
  }
  if (intiVarian && (adaKarakter || opts.adaProduk)) {
    baris.push(
      'CONSISTENCY: ' + (adaKarakter ? 'same face, hairstyle, and skin tone as the reference photo of the person; her outfit is ONLY each segment variant listed above. ' : '')
      + (opts.adaProduk ? 'Same product design/label as the reference photo; each segment changes color AND garment shape exactly as listed.' : ''),
    )
  } else if (adaKarakter && opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the FIRST reference photo — same face, hairstyle, skin tone' + (pamerVarian ? ' (her outfit changes per segment exactly as listed above). ' : outfit ? '. ' : ', and outfit. ') +
      'The product must be exactly the same product as in the SECOND reference photo — same label, logo, and material quality' + (pamerVarian ? ' (the reference photo shows the base design; each variant changes color AND garment shape/type exactly as listed above — a shirt variant must look like a shirt, not the reference garment recolored). ' : ', same shape/design, and colors. ') +
      'Do not redesign or replace the product; keep it clearly visible' + (pamerVarian ? ' and recognizable in every variant.' : ' and unchanged in every frame.'),
    )
  } else if (adaKarakter) {
    baris.push(
      'CONSISTENCY: The person in the video must be exactly the same person as in the reference photo — same face, hairstyle, skin tone' + (pamerVarian ? ' (her outfit changes per segment exactly as listed above).' : outfit ? '.' : ', and outfit in every frame.'),
    )
  } else if (opts.adaProduk) {
    baris.push(
      'CONSISTENCY: The product must be exactly the same product as in the reference photo — same label, logo, and material quality' + (pamerVarian ? ' (the reference photo shows the base design; each variant changes color AND garment shape/type exactly as listed above — a shirt variant must look like a shirt, not the reference garment recolored). ' : ', same shape/design, and colors. ') +
      'Do not redesign or replace the product; keep it clearly visible' + (pamerVarian ? ' and recognizable in every variant.' : ' and unchanged in every frame.'),
    )
  }
  if (outfit) {
    baris.push(`OUTFIT & NUANCE: ${outfit} — the character's clothing MUST be changed to this outfit (ignore the outfit in the reference photo; keep her face and identity exactly the same), and the scene, lighting and mood must follow this description. The product stays exactly the same.`)
  }
  // POV juga tanpa baris nama/deskripsi produk (nama asing di prompt
  // membuat model mengarang label/brand lain); produk dikunci foto.
  if (!pov) baris.push(`Product: ${opts.namaProduk}${opts.deskripsiProduk ? `. ${opts.deskripsiProduk}` : ''}`)
  if (opts.catatanKarakter && !pov) baris.push(`Character note: ${opts.catatanKarakter}`)
  // Ucapan dikunci PERSIS di akhir prompt (paling diingat model).
  // Berorang: dialog native Omni 1.2 diucapkan model sendiri supaya
  // mulut+suara satu sumber (lip-sync bagus); POV: voiceover saja.
  if (!pov) baris.push(blokUcapanAffiliate({
    script: opts.script,
    cta: opts.cta,
    durasiDetik: opts.durationSeconds,
    pov,
    berjalan,
    pamerVarian: intiVarian,
    gaya: opts.style,
    varian: varianProduk,
    seed: opts.latarSeed,
    namaProduk: opts.namaProduk,
    deskripsiProduk: opts.deskripsiProduk,
    kategoriProduk: (opts as any).kategoriProduk,
  }))
  return baris.filter(Boolean).join('\n')
}

/** Ambil satu foto referensi (URL https) jadi data URI base64 untuk i2v.
 *  Lewat fetchAman/unduhAman: SSRF guard (https saja, IP privat/metadata
 *  diblokir, DNS semua alamat harus publik, redirect manual divalidasi
 *  tiap hop) + batas streaming 3MB berhenti di tengah body, bukan
 *  arrayBuffer() tanpa batas. URL foto diisi member, jadi server tidak
 *  boleh diarahkan ke alamat internal. Gagal -> { gagal } dengan alasan;
 *  pemanggil memutuskan fatal/tidak (siapkanMediaBulk). */
export async function ambilMediaReferensi(
  url: string,
  label: string,
  opsi?: typeof fetch | { fetchImpl?: typeof fetch; lookup?: (hostname: string) => Promise<Array<{ address: string }>> },
): Promise<{ media?: string; gagal?: string }> {
  if (!url) return {}
  const fetchImpl = typeof opsi === 'function' ? opsi : opsi?.fetchImpl
  const lookup = typeof opsi === 'function' ? undefined : opsi?.lookup
  try {
    const hasil = await fetchAman(url, {
      maksBytes: BULK_MAKS_MEDIA_BYTES,
      timeoutMs: 15_000,
      appUrl: (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, ''),
      ...(fetchImpl ? { fetchImpl } : {}),
      ...(lookup ? { lookup } : {}),
    })
    const tipe = hasil.contentType || ''
    if (tipe && !tipe.startsWith('image/')) return { gagal: `${label} bukan gambar (${tipe})` }
    if (!hasil.buffer.length) return { gagal: `${label} kosong (0 byte)` }
    const mime = tipe || 'image/jpeg'
    return { media: `data:${mime};base64,${hasil.buffer.toString('base64')}` }
  } catch (e: any) {
    if (e instanceof UnduhAmanError && e.status) return { gagal: `${label} gagal diambil (HTTP ${e.status})` }
    if (e?.name === 'TimeoutError') return { gagal: `${label} timeout saat diambil (15 detik)` }
    return { gagal: `${label} gagal diambil (${e?.message || 'tidak bisa diakses'})` }
  }
}

// ── Dependensi (bisa diganti stub di test) ──────────────────────────────────

export interface BulkDeps {
  /** Potong wallet; kembalikan usageId untuk refund bila generate gagal. */
  potongSaldo: (userId: number, model: string) => { ok: true; usageId: number } | { ok: false; error: string }
  /** Hasil refund jujur (autoRefundUsage); pesan yang mengklaim "saldo
   *  direfund" wajib memeriksanya. void hanya untuk stub test lama. */
  refund: (usageId: number | null | undefined) => AutoRefundHasil | void
  submit: (payload: Record<string, unknown>) => Promise<NexabotSubmitResult>
  pollStatus: (taskId: string, accountId: string) => Promise<NexabotStatusResult>
  /** Unduh hasil video upstream (streaming); null bila upstream menolak. */
  unduh: (taskId: string, accountId: string) => Promise<Response | null>
  /** Bersihkan watermark dari buffer hasil generate. Default: remover
   *  khusus Gemini (geminiKhusus). Hanya applied + gemini-exact +
   *  terverifikasi:true yang lolos gerbang keras simpan/done. */
  bersihkan: (buf: Buffer) => Promise<CleanVideoResult>
  /** Tangani narasi sesuai gaya: berorang = suara asli Omni 1.2
   *  dipertahankan (fallback TTS hanya bila nyaris bisu), POV = voiceover native Omni 1.2
   *  (TTS hanya fallback bila nyaris bisu). Opsional di deps supaya stub test lama tetap jalan;
   *  default produksi memakai jaminNarasiAffiliate. */
  narasi?: (buf: Buffer, userId: number, script: string, cta: string, style?: string, durasiDetik?: number, audioMode?: string) => Promise<HasilNarasiAffiliate>
  /** Simpan buffer video ke R2/disk; kembalikan URL publik permanen. */
  simpan: (buf: Buffer, nama: string) => Promise<string>
  ambilMedia: (url: string, label: string) => Promise<{ media?: string; gagal?: string }>
  /** Kelayakan memakai session cookie server (aturan yang sama dengan relay
   *  jalur cookie: paket/saldo + batas harian). */
  cekKelayakanKunci: (userId: number) => { ok: boolean; reason: string }
  /** Ada lane ARKX Nxbot bebas? Dipanggil SEBELUM potong saldo — varian tidak
   *  ditagih saat semua lane sibuk. */
  cekKetersediaan: () => { ok: boolean; retryAfterSeconds?: number }
  /** Varian yang boleh jalan bersamaan dalam satu run. Default deps memakai
   *  bulkConcurrencyEfektif() (setelan admin, dibatasi akun pool). */
  konkurensi: number
  tidur: (ms: number) => Promise<void>
  jedaPollMs: number
  maksPollMs: number
  /** Batas pembersihan watermark finishing (default BULK_MAKS_BERSIH_MS). */
  maksBersihMs?: number
}

async function simpanHasilDefault(buf: Buffer, _nama: string): Promise<string> {
  const stored = await storeMedia(buf, { ext: 'mp4', mimeType: 'video/mp4', prefix: 'affiliate-auto', timeoutMs: BULK_SIMPAN_TIMEOUT_MS })
  return stored.cdnUrl ?? `${DISK_FILE_BASE}/${stored.key}`
}

export function buatDepsDefault(): BulkDeps {
  return {
    // CATATAN: cek hasil discriminated union di file ini memakai
    // `x.ok === false`, bukan `!x.ok` — tsconfig proyek (strict: false,
    // TS 6.0) tidak bisa me-narrow `!x.ok` ke cabang false, jadi
    // `x.error` dianggap tidak ada. Jangan disederhanakan kembali.
    potongSaldo: (userId, model) => {
      const hasil = potongSaldoNexabotServer(userId, model)
      if (hasil.ok === false) return { ok: false, error: hasil.error }
      return { ok: true, usageId: hasil.hasil.usageId }
    },
    refund: (usageId) => autoRefundUsage('nexabot_usage', 'nexabot_balance', usageId),
    // Session-cookie only: submit/poll/unduh semuanya lewat cookie sesi akun
    // ARKX Nxbot di pool server. Tidak ada fallback API key pay-as-you-go.
    submit: (payload) => submitNexabotOmniSession(payload),
    pollStatus: (taskId, accountId) => fetchNexabotOmniStatusSession(taskId, accountId),
    unduh: (taskId, accountId) => fetchNexabotOmniDownloadSession(taskId, accountId),
    bersihkan: (buf) => cleanVideoWatermark(buf, { normalisasiAudio: true, bergerak: true, geminiKhusus: true }), // remover khusus Gemini semua gaya: sampling rapat, exact+contour per frame, katalog paksa bila deteksi miss, lintasan ulang sisa>=1, verifikasi akhir rapat; seam/blur/sisa ditandai peringatan, bukan klaim bersih
    narasi: (buf, userId, script, cta, style, durasiDetik, audioMode) => jaminNarasiAffiliate(buf, { userId, script, cta, style, durationSeconds: durasiDetik, audioMode }),
    simpan: simpanHasilDefault,
    ambilMedia: (url, label) => ambilMediaReferensi(url, label),
    cekKelayakanKunci: (userId) => bulkCookieEligible(userId),
    cekKetersediaan: () => nexabotOmniSessionAvailability(),
    konkurensi: bulkConcurrencyEfektifSession(),
    tidur: tidurNyata,
    jedaPollMs: BULK_JEDA_POLL_MS,
    maksPollMs: BULK_MAKS_POLL_MS,
  }
}

// ── Transisi varian (cermin endpoint /start dan /complete) ─────────────────

function ambilVarian(id: number, userId: number): VarianBulk | null {
  return (db.prepare('SELECT * FROM affiliate_auto_variant WHERE id = ? AND user_id = ?').get(id, userId) as VarianBulk | undefined) ?? null
}

/**
 * Klaim varian untuk digenerate: statistik pemakaian dicatat, status ->
 * `generating`. Satu transaksi supaya catat dan ubah status tidak bisa
 * disalip. Tanpa kuota harian video (bebas, keputusan 26 Des 2026).
 * Sama aturannya dengan POST /variants/:id/start (boleh generate ulang varian
 * `done`; hanya `generating` yang ditolak).
 */
export function klaimVarianBulk(userId: number, variantId: number): { ok: true; hari: string } | { ok: false; error: string } {
  return db.transaction(() => {
    const info = db.prepare(
      `UPDATE affiliate_auto_variant SET status = 'generating', error = '', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND status != 'generating'`,
    ).run(variantId, userId)
    if (info.changes === 0) {
      return { ok: false as const, error: 'Varian sedang digenerate atau tidak ditemukan' }
    }
    catatVideoHariIni(userId)
    const hari = (db.prepare("SELECT date('now', '+7 hours') AS hari").get() as { hari: string }).hari
    return { ok: true as const, hari }
  })()
}

/**
 * Kurangi 1 statistik video harian yang dicatat klaim, untuk kegagalan
 * SEBELUM generate benar-benar mulai (lane timeout, saldo gagal, cookie
 * tidak layak, validasi/submit ditolak, berhenti saat menunggu lane):
 * statistik tidak boleh menghitung video yang tidak pernah dibuat.
 * Bukan kuota — tidak ada batas yang ditegakkan dari angka ini.
 * `hari` = hari pencatatan klaim (WIB) supaya pengurangan lintas
 * tengah malam tidak mengurangi statistik hari berikutnya.
 */
export function kurangiStatistikVideoBulk(userId: number, hari?: string): void {
  if (hari) {
    db.prepare(
      `UPDATE affiliate_auto_daily_usage SET jumlah = MAX(0, jumlah - 1)
       WHERE user_id = ? AND hari = ? AND jenis = 'video' AND jumlah > 0`,
    ).run(userId, hari)
  } else {
    db.prepare(
      `UPDATE affiliate_auto_daily_usage SET jumlah = MAX(0, jumlah - 1)
       WHERE user_id = ? AND hari = date('now', '+7 hours') AND jenis = 'video' AND jumlah > 0`,
    ).run(userId)
  }
}

function gagalkanVarian(variantId: number, userId: number, error: string): void {
  db.prepare(
    `UPDATE affiliate_auto_variant SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ?`,
  ).run(error.slice(0, 500), variantId, userId)
}

/** Akhiran pesan refund yang jujur dari hasil autoRefundUsage: klaim
 *  "saldo direfund" hanya bila refund benar terjadi / sudah terjadi;
 *  usage tidak ditemukan disebut apa adanya, bukan diklaim berhasil.
 *  Tanpa usageId (admin/gratis) tidak ada saldo yang perlu disebut. */
function catatanRefundBulk(hasil: AutoRefundHasil | void, usageId: number | null | undefined): string {
  if (!usageId) return ''
  if (!hasil) return ''
  if (hasil.status === 'refunded' || hasil.status === 'already_refunded') return ' Saldo direfund.'
  return ' Saldo belum bisa direfund otomatis — hubungi admin.'
}

function notifGenerateSelesai(userId: number, variantId: number, usageId: number | null | undefined): void {
  // Notifikasi in-app per varian (sebelumnya hanya alert Telegram admin):
  // member yang menutup tab harus tahu varian ini SUDAH jadi dan tersimpan
  // di campaign, supaya tidak generate ulang dan terpotong saldo lagi.
  // Idempoten per varian — jalur sinkron/poll/resume yang sama-sama sampai
  // ke sini tidak membuat baris kedua.
  try {
    createNotificationOnce({
      userId,
      type: 'success',
      title: 'Video Affiliate tersimpan di campaign — jangan generate ulang',
      message:
        `Affiliate Automation · varian #${variantId} — videonya sudah jadi dan tersimpan di campaign kamu. ` +
        'Buka Affiliate Automation untuk melihat/mengunduhnya. Generate ulang varian ini akan memotong saldo lagi.',
      link: '/generate/affiliate-automation',
    })
  } catch { /* notifikasi tidak boleh menggagalkan bulk */ }
  try {
    const u = usageId ? db.prepare('SELECT id, cost FROM nexabot_usage WHERE id = ?').get(usageId) as { id: number; cost: number } | undefined : undefined
    alertGenerateBerhasil({
      userId,
      trxId: u ? `AM-${u.id}` : `AM-${variantId}`,
      model: 'Video Affiliate (ARKX Nxbot)',
      hargaLabel: u ? (u.cost > 0 ? `Rp ${u.cost.toLocaleString('id-ID')}` : 'Paket Unlimited (Rp0)') : 'Sesuai saldo/paket',
    })
  } catch { /* notifikasi tidak boleh menggagalkan bulk */ }
}

/**
 * Heartbeat varian yang sedang digenerate worker ini. Tanpa ini,
 * `updated_at` varian membeku sejak klaim: tunggu lane (≤10 mnt) + poll
 * (≤20 mnt) + unduh/bersihkan bisa melewati 30 menit, lalu
 * pulihkanVarianMacet (dipanggil tiap GET campaign) menandainya 'failed'
 * saat worker masih jalan — dan hasil yang sudah dibayar terbuang.
 */
function sentuhVarianGenerating(variantId: number, userId: number): void {
  db.prepare(
    `UPDATE affiliate_auto_variant SET updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND status = 'generating'`,
  ).run(variantId, userId)
}

function selesaikanVarian(
  variantId: number,
  userId: number,
  resultUrl: string,
  kepemilikan?: { runId: number; jobId: string },
  peringatan = '',
): boolean {
  if (!resultUrlValid(resultUrl)) return false
  const info = db.prepare(
    `UPDATE affiliate_auto_variant SET status = 'done', result_url = ?, error = ?,
       finishing_job_id = '', finishing_account_id = '', finishing_usage_id = NULL,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND status = 'generating'`,
  ).run(resultUrl, peringatan.slice(0, 500), variantId, userId)
  if (info.changes > 0) return true
  // Penyelamatan hasil yang sudah dibayar/dihasilkan: varian bisa terlanjur
  // ditandai 'failed' (mis. pulihkanVarianMacet saat unduh/bersihkan lama)
  // padahal baris job run ini masih 'running' dengan upstream job yang sama.
  // Hanya dalam kepemilikan itu ia boleh dipulihkan failed -> done; varian
  // yang sudah 'done' milik jalur lain tidak pernah ditimpa.
  if (!kepemilikan) return false
  const job = ambilJobBulk(kepemilikan.runId, variantId)
  if (!job || job.status !== 'running' || job.upstream_job_id !== kepemilikan.jobId) return false
  const pulih = db.prepare(
    `UPDATE affiliate_auto_variant SET status = 'done', result_url = ?, error = ?,
       finishing_job_id = '', finishing_account_id = '', finishing_usage_id = NULL,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND status = 'failed'`,
  ).run(resultUrl, peringatan.slice(0, 500), variantId, userId)
  return pulih.changes > 0
}


/** Hasil anomali sesudah retry habis: simpan URL untuk dicek, tetapi
 * status BUKAN done/bersih — member wajib generate ulang. */
function tandaiPerluGenerateUlang(
  variantId: number,
  userId: number,
  resultUrl: string,
  error: string,
  kepemilikan?: { runId: number; jobId: string },
): boolean {
  if (!resultUrlValid(resultUrl)) return false
  const info = db.prepare(
    `UPDATE affiliate_auto_variant SET status = 'needs_retry', result_url = ?, error = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND status = 'generating'`,
  ).run(resultUrl, error.slice(0, 500), variantId, userId)
  if (info.changes > 0) return true
  if (!kepemilikan) return false
  const job = ambilJobBulk(kepemilikan.runId, variantId)
  if (!job || job.status !== 'running' || job.upstream_job_id !== kepemilikan.jobId) return false
  const pulih = db.prepare(
    `UPDATE affiliate_auto_variant SET status = 'needs_retry', result_url = ?, error = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_id = ? AND status = 'failed'`,
  ).run(resultUrl, error.slice(0, 500), variantId, userId)
  return pulih.changes > 0
}

/** Ringkasan URL aman untuk pesan error/log: host + path saja, tanpa query. */
function ringkasUrlHasil(url: string): string {
  try {
    const u = new URL(url)
    return `${u.hostname}${u.pathname}`.slice(0, 120)
  } catch {
    return url.startsWith('/') ? url.slice(0, 120) : '(bukan URL)'
  }
}

/** Baca body Response jadi Buffer dengan batas ukuran (cermin relay /save). */
async function bacaBufferTerbatas(res: Response, maksBytes = BULK_MAKS_HASIL_BYTES, timeoutMs = BULK_UNDUH_TIMEOUT_MS): Promise<Buffer> {
  if (!res.body) throw new Error('ARKX Nxbot tidak mengirim data')
  const reader = res.body.getReader()
  const timerUnduh = setTimeout(() => { reader.cancel().catch(() => {}) }, timeoutMs)
  timerUnduh.unref?.()
  const chunks: Buffer[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maksBytes) {
      await reader.cancel().catch(() => {})
      throw new Error('Hasil video terlalu besar untuk disimpan (maks 200 MB)')
    }
    chunks.push(Buffer.from(value))
  }
  clearTimeout(timerUnduh)
  if (total === 0) throw new Error('Hasil video kosong')
  return Buffer.concat(chunks)
}

// ── Satu varian ─────────────────────────────────────────────────────────────

export interface MediaBulk {
  karakter?: string
  /** Foto produk pertama yang berhasil diambil (kompatibilitas lama). */
  produk?: string
  /** Semua foto produk yang berhasil diambil, urut varian warna (maks 3). */
  produkList: string[]
  /** True bila foto produk digabung satu grid karena total media asli
   *  melebihi batas upstream sesi cookie (2 media/job, audit live
   *  24 Des 2026). Prompt menyebut posisi grid-nya. */
  digabungFotoProduk?: boolean
  /** True bila media produk adalah satu gambar storyboard upload pengguna
   *  (panel-panel varian dalam satu foto) — diutamakan atas foto satuan. */
  storyboard?: boolean
  /** Jumlah foto/panel produk untuk prompt (pemetaan ke varian). */
  jumlahFotoProduk: number
  /** Media yang benar-benar dikirim — selalu <= 2 item. */
  media: string[]
  /** Foto referensi yang terdaftar gagal diambil / grid gagal digabung:
   *  run HARUS gagal jelas sebelum klaim/potong saldo. Melanjutkan tanpa
   *  foto itu menggeser label varian (foto ke-3 terbaca varian ke-2) dan
   *  member membayar video produk yang salah. */
  gagalFatal?: string
}

/** Siapkan foto referensi sekali per run (bukan per varian). */
export async function siapkanMediaBulk(
  campaign: { character_image_url: string; style?: string; product_variants?: string | null },
  product: { image_url: string; image_urls?: string | null; storyboard_url?: string | null },
  deps: BulkDeps,
): Promise<MediaBulk & { gagal: string[] }> {
  const daftarProduk = parseFotoProdukAffiliate(product.image_urls || product.image_url || '')
  const pov = gayaPovAffiliate(campaign.style)
  const ambilKarakter = () => pov
    ? Promise.resolve<{ media?: string; gagal?: string }>({})
    : deps.ambilMedia(campaign.character_image_url || '', 'Foto karakter')
  // Storyboard upload pengguna (satu gambar berisi panel foto produk)
  // diutamakan: terkirim sebagai SATU media produk apa adanya, total
  // tetap <= 2. Jumlah panelnya TIDAK diketahui server dan tidak boleh
  // dikarang dari daftar varian/foto satuan — jumlahFotoProduk=1 dan
  // prompt menyebut gambarnya apa adanya. Gagal mengambilnya -> jatuh
  // ke jalur foto satuan/grid biasa di bawah.
  const storyboardUrl = (product.storyboard_url || '').trim()
  let gagalStoryboard: string | undefined
  // POV: storyboard/poster TIDAK PERNAH dikirim sebagai media — bukti
  // live 25 Des 2026 model menganimasikan posternya utuh (grid, teks,
  // ikon keranjang) tanpa tangan sama sekali, prompt anti-grid kalah
  // oleh kondisioning gambar. POV memakai maks SATU foto produk bersih
  // sebagai referensi bentuk; tanpa foto bersih -> t2v, warna/tipe
  // varian dikunci teks prompt. Stabil > fidelitas poster.
  if (pov) {
    const satuFoto = daftarProduk.slice(0, 1)
    const produkSatu = await Promise.all(satuFoto.map((url) => deps.ambilMedia(url, 'Foto produk')))
    const gagal = produkSatu.map((x) => x.gagal).filter((g): g is string => !!g)
    if (gagal.length) {
      return {
        karakter: undefined, produk: undefined, produkList: [],
        digabungFotoProduk: false, storyboard: false, jumlahFotoProduk: 0,
        media: [], gagal,
        gagalFatal: `${gagal.join('; ')} — perbaiki URL foto lalu jalankan lagi (generate tidak dilanjutkan supaya label varian tidak bergeser).`,
      }
    }
    const produkList = produkSatu.map((x) => x.media).filter((m): m is string => !!m)
    return {
      karakter: undefined, produk: produkList[0], produkList,
      digabungFotoProduk: false, storyboard: false,
      jumlahFotoProduk: produkList.length, media: produkList, gagal,
    }
  }
  // Hanger: storyboard ghost-mannequin TIDAK dikirim — bukti live
  // 25 Des 2026 model memakaikan kemeja storyboard ke presenter
  // (tanpa hanger sama sekali). Hanger = foto karakter + maks satu
  // foto produk bersih; tanpa foto bersih cukup karakter, varian
  // dikunci teks prompt.
  if (gayaHangerAffiliate(campaign.style)) {
    const [karakter, produkSatu] = await Promise.all([
      ambilKarakter(),
      daftarProduk[0] ? deps.ambilMedia(daftarProduk[0], 'Foto produk') : Promise.resolve<{ media?: string; gagal?: string }>({}),
    ])
    const gagal = [karakter.gagal, produkSatu.gagal].filter((g): g is string => !!g)
    const gagalFatal = campaign.character_image_url && karakter.gagal
      ? `${karakter.gagal} — perbaiki URL foto karakter lalu jalankan lagi (generate tidak dilanjutkan tanpa referensi karakter).`
      : produkSatu.gagal
        ? `${produkSatu.gagal} — perbaiki URL foto lalu jalankan lagi (generate tidak dilanjutkan supaya label varian tidak bergeser).`
        : undefined
    const produkList = produkSatu.media ? [produkSatu.media] : []
    return {
      karakter: karakter.media, produk: produkList[0], produkList,
      digabungFotoProduk: false, storyboard: false,
      jumlahFotoProduk: produkList.length,
      media: gagalFatal ? [] : [karakter.media, ...produkList].filter((m): m is string => !!m),
      gagal, gagalFatal,
    }
  }
  if (storyboardUrl) {
    const [karakter, board] = await Promise.all([
      ambilKarakter(),
      deps.ambilMedia(storyboardUrl, 'Foto storyboard produk'),
    ])
    if (board.media) {
      const gagal = [karakter.gagal].filter((g): g is string => !!g)
      const gagalFatal = !pov && campaign.character_image_url && karakter.gagal
        ? `${karakter.gagal} — perbaiki URL foto karakter lalu jalankan lagi (generate tidak dilanjutkan tanpa referensi karakter).`
        : undefined
      return {
        karakter: karakter.media, produk: board.media, produkList: [board.media],
        digabungFotoProduk: false, storyboard: true,
        jumlahFotoProduk: 1,
        media: gagalFatal ? [] : [karakter.media, board.media].filter((m): m is string => !!m),
        gagal, gagalFatal,
      }
    }
    gagalStoryboard = board.gagal
  }
  const [karakter, ...produkSatu] = await Promise.all([
    ambilKarakter(),
    ...daftarProduk.map((url, i) => deps.ambilMedia(url, i === 0 ? 'Foto produk' : `Foto produk ${i + 1}`)),
  ])
  const gagal = [karakter.gagal, gagalStoryboard, ...produkSatu.map((x) => x.gagal)].filter((g): g is string => !!g)
  // Foto yang TERDAFTAR tapi gagal diambil = fatal: daftar yang tersisa
  // terkompresi dan label grid/prompt bergeser ke varian yang salah.
  // Tanpa foto terdaftar sama sekali tetap boleh t2v.
  const gagalTerdaftar: string[] = []
  if (!pov && campaign.character_image_url && karakter.gagal) gagalTerdaftar.push(karakter.gagal)
  produkSatu.forEach((x) => { if (x.gagal) gagalTerdaftar.push(x.gagal) })
  if (gagalTerdaftar.length) {
    return {
      karakter: karakter.media, produk: undefined, produkList: [],
      digabungFotoProduk: false, storyboard: false, jumlahFotoProduk: 0,
      media: [], gagal,
      gagalFatal: `${gagalTerdaftar.join('; ')} — perbaiki URL foto lalu jalankan lagi (generate tidak dilanjutkan supaya label varian tidak bergeser).`,
    }
  }
  const produkList = produkSatu.map((x) => x.media).filter((m): m is string => !!m)
  // Batas upstream sesi cookie terbukti live: >2 media per job i2v gagal
  // render instan (1–2 sukses). Bila karakter+foto produk melebihi 2,
  // seluruh foto produk digabung satu gambar grid berdampingan (urutan
  // varian kiri→kanan, prompt menyebutnya) sehingga media terkirim <= 2.
  // Gagal menggabung = fatal juga: memotong ke 2 media pertama membuang
  // varian terakhir diam-diam sementara prompt tetap menjanjikannya.
  let media = [karakter.media, ...produkList].filter((m): m is string => !!m)
  let digabungFotoProduk = false
  if (media.length > 2 && produkList.length > 1) {
    const grid = await gabungFotoJadiGrid(produkList)
    if (!grid) {
      return {
        karakter: karakter.media, produk: produkList[0], produkList,
        digabungFotoProduk: false, storyboard: false, jumlahFotoProduk: produkList.length,
        media: [], gagal,
        gagalFatal: 'Foto produk gagal digabung jadi grid (batas upstream 2 media/job) — periksa format foto produk lalu jalankan lagi.',
      }
    }
    media = [karakter.media, grid].filter((m): m is string => !!m)
    digabungFotoProduk = true
  }
  return { karakter: karakter.media, produk: produkList[0], produkList, digabungFotoProduk, storyboard: false, jumlahFotoProduk: produkList.length, media, gagal }
}

/** Run diminta berhenti ATAU sudah berakhir (oleh pekerja lain — mis. stop
 *  dari varian lain). Varian in-flight harus berhenti juga
 *  (gagal + refund), bukan terus polling sampai timeout: begitu satu
 *  pekerja menutup run, status tidak kembali ke 'running'. */
function runHarusBerhenti(runId: number): boolean {
  const run = ambilBulkRun(runId)
  return !!run && (run.status === 'stopping' || run.status === 'stopped' || run.status === 'done' || run.status === 'failed')
}

/** Hasil menunggu lane ARKX Nxbot bebas. */
type HasilTungguLane = 'bebas' | 'tenggat' | 'berhenti'

/**
 * Tunggu sampai ada lane ARKX Nxbot bebas (cekKetersediaan), sampai tenggat.
 * Jeda tiap putaran mengikuti retryAfterSeconds upstream, dibatasi
 * 3–20 detik (22 Des 2026: cap 60 detik lama membuat varian menunggu
 * penuh padahal lane sudah bebas).
 * Dipakai SEBELUM potong saldo dan saat submit mengembalikan MODEL_BUSY —
 * di kedua titik varian menunggu, bukan gagal. Kembalikan 'berhenti' bila
 * run diminta berhenti di tengah menunggu.
 */
async function tungguLaneBebas(
  deps: BulkDeps, runId: number, tenggat: number,
  label?: string,
): Promise<HasilTungguLane> {
  const mulaiTunggu = Date.now()
  let logTerakhir = 0
  for (;;) {
    // Tenggat diperiksa SEBELUM ketersediaan: bukti live bulk 7
    // 27 Des 2026 empat varian menunggu lane ±25 menit melewati
    // tenggat segar 10 menit — cek lama mengembalikan 'bebas' tiap
    // lane sesaat terlihat bebas walau tenggat sudah lewat, submit
    // berikutnya MODEL_BUSY lagi, dan loop submit/tunggu berputar
    // tanpa jeda (spin microtask) menahan slot worker + semaphore
    // unduh, mengeringkan timer poll/heartbeat varian lain.
    if (Date.now() >= tenggat) return 'tenggat'
    const cek = deps.cekKetersediaan()
    if (cek.ok) return 'bebas'
    if (runHarusBerhenti(runId)) return 'berhenti'
    // Panel tidak boleh diam tanpa keterangan: tunggu lane dilog di
    // awal lalu heartbeat maks 1x/menit (bukti live bulk 27 Des 2026
    // panel tampak macet padahal varian menunggu lane/poll).
    if (label && Date.now() - logTerakhir >= 60_000) {
      const detik = Math.round((Date.now() - mulaiTunggu) / 1000)
      tambahLogBulkRun(runId, detik < 60
        ? `Menunggu jalur ARKX Nxbot bebas: ${label}`
        : `Masih menunggu jalur ARKX Nxbot bebas (${detik} dtk): ${label}`)
      logTerakhir = Date.now()
    }
    const jedaMs = Math.min(Math.max((cek.retryAfterSeconds ?? 5) * 1000, 2000), 5000)
    await deps.tidur(Math.min(jedaMs, Math.max(1, tenggat - Date.now())))
  }
}

/**
 * Submit dengan tunggu lane MODEL_BUSY yang PASTI terminal: tenggat
 * diperiksa di loop submit itu sendiri (bukan hanya di tungguLaneBebas),
 * jeda anti-spin antar percobaan, dan batas putaran keras. Tanpa ini
 * ketersediaan yang berosilasi bebas/sibuk membuat loop berputar
 * melewati tenggat tanpa tidur — livelock bulk 7 live 27 Des 2026.
 * Kembalikan submit terakhir + hasil tunggu terakhir.
 */
async function submitDenganTungguLane(
  deps: BulkDeps, runId: number, tenggat: number, label: string,
  payload: Record<string, unknown>,
): Promise<{ submit: NexabotSubmitResult; tunggu: HasilTungguLane }> {
  let submit = await deps.submit(payload)
  let putaran = 0
  while (submit.ok === false && submit.code === 'MODEL_BUSY') {
    putaran += 1
    if (putaran > 120 || Date.now() >= tenggat) return { submit, tunggu: 'tenggat' }
    const tunggu = await tungguLaneBebas(deps, runId, tenggat, label)
    if (tunggu !== 'bebas') return { submit, tunggu }
    // Lane terlihat bebas sesaat lalu submit tetap MODEL_BUSY (balapan
    // antar varian/member): jeda nyata sebelum mencoba lagi supaya
    // loop tidak spin microtask dan mengeringkan timer proses lain.
    await deps.tidur(2000)
    if (Date.now() >= tenggat) return { submit, tunggu: 'tenggat' }
    submit = await deps.submit(payload)
  }
  return { submit, tunggu: 'bebas' }
}

/**
 * Proses satu varian sampai selesai/gagal/dilewati.
 *
 * Dilewati = varian sedang digenerate pihak lain (tab lain / generate
 * satuan) dan masih segar — jangan disentuh, antrean lanjut.
 * Lempar BulkBerhentiError kalau user menekan berhenti di tengah varian.
 * Tanpa kuota harian: antrean jalan sampai varian habis/berhenti/umur maks.
 *
 * Paralel: pelacakan in-flight memakai baris job per varian (tabel
 * affiliate_auto_bulk_run_job), bukan kolom current_* run — beberapa
 * varian boleh jalan bersamaan tanpa saling menimpa. MODEL_BUSY bukan
 * kegagalan: varian menunggu lane bebas (maks 10 menit total per varian,
 * pre-check + retry submit digabung), baru digagalkan + refund bila
 * tenggat lewat.
 */
async function prosesSatuVarianBulkDalam(
  runId: number,
  variant: VarianBulk,
  media: MediaBulk,
  campaign: { name: string; character_note: string; video_duration?: number; style?: string; product_variants?: string; audio_mode?: string },
  product: { name: string; description: string; price?: string },
  deps: BulkDeps,
): Promise<'selesai' | 'gagal' | 'dilewati'> {
  const run = ambilBulkRun(runId)
  if (!run) throw new Error(`Bulk run ${runId} tidak ditemukan`)
  const userId = run.user_id
  const admin = isAdminUser(userId)
  const label = variant.hook || `#${variant.id}`

  // ── Resume: varian ini sudah `generating` dengan job upstream yang
  //    tercatat di baris job run ini (loop mati sebelum selesai / server
  //    restart). Langsung poll job itu — JANGAN klaim ulang, potong ulang,
  //    atau submit ulang (akan menagih dobel dan membuat job ganda).
  const job = ambilJobBulk(runId, variant.id)
  const diResume = variant.status === 'generating'
    && !!job && job.status === 'running'
    && !!job.upstream_job_id
  // Retry finishing watermark (gerbang keras gagal di run sebelumnya):
  // job upstream + usage tersimpan di varian. Langsung poll/unduh/
  // bersihkan/simpan job yang sama — TANPA klaim statistik, tunggu lane,
  // potong saldo, atau submit baru. Admin=member, single (variant_ids)
  // maupun bulk, karena jalurnya worker yang sama ini.
  const finishingUlang = !diResume
    && variant.status !== 'generating' && variant.status !== 'done'
    && !!String(variant.finishing_job_id || '').trim()
  let usageId: number | null = finishingUlang
    ? (variant.finishing_usage_id ?? null)
    : (job?.usage_id ?? null)
  let jobId = finishingUlang ? String(variant.finishing_job_id) : (job?.upstream_job_id || '')
  let accountId = finishingUlang ? String(variant.finishing_account_id || '') : (job?.upstream_account_id || '')
  if (finishingUlang) {
    const klaimFinishing = db.prepare(
      `UPDATE affiliate_auto_variant SET status = 'generating', error = '', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ? AND status NOT IN ('generating', 'done') AND finishing_job_id = ?`,
    ).run(variant.id, userId, jobId)
    if (klaimFinishing.changes === 0) {
      tambahLogBulkRun(runId, `Dilewati: ${label} — retry finishing sedang berjalan/sudah selesai di tempat lain`)
      return 'dilewati'
    }
    simpanCurrent(runId, { current_variant_id: variant.id, current_upstream_job_id: jobId, current_upstream_account_id: accountId, current_usage_id: usageId })
    catatJobBulk(runId, variant.id, { upstream_job_id: jobId, upstream_account_id: accountId, usage_id: usageId, status: 'running' })
    tambahLogBulkRun(runId, `Retry finishing watermark job yang sama (tanpa potong saldo/submit baru): ${label}`)
  }
  // Tenggat bersama untuk menunggu lane: pre-check sebelum potong saldo
  // + retry submit MODEL_BUSY. Dihitung sekali per varian supaya varian
  // tidak menunggu selamanya bila pool macet.
  const tenggatLane = Date.now() + BULK_MAKS_TUNGGU_LANE_MS
  const durasiVarian = durasiVideoAffiliate(campaign.video_duration)
  // Statistik video harian dicatat saat klaim; kegagalan sebelum job
  // upstream terbentuk wajib menguranginya lagi (sekali saja).
  let statistikHari: string | null = null
  const pulihkanStatistik = () => {
    if (!statistikHari) return
    kurangiStatistikVideoBulk(userId, statistikHari)
    statistikHari = null
  }

  // Payload generate dibangun closure supaya submit awal DAN generate
  // ulang anomali (termasuk jalur resume) memakai prompt/media persis
  // sama — script terbaca saat dipanggil (sesudah normalisasi).
  let scriptAktif = variant.script
  let ctaAktif = variant.cta?.trim() ? variant.cta : ctaAffiliate(durasiVarian)
  let jumlahUlangAnomali = 0
  const buatPayloadGenerate = () => validateOmniFlashPayload({
    mode: media.media.length ? 'i2v' : 't2v',
    prompt: promptKonsistensiAffiliateServer({
      videoPrompt: variant.video_prompt,
      script: scriptAktif,
      cta: ctaAktif,
      durationSeconds: durasiVarian,
      outfit: variant.outfit,
      namaProduk: product.name || 'produk',
      deskripsiProduk: product.description,
      catatanKarakter: campaign.character_note,
      adaKarakter: !!media.karakter,
      adaProduk: media.produkList.length > 0,
      jumlahFotoProduk: media.jumlahFotoProduk,
      fotoProdukDigabung: media.digabungFotoProduk,
      fotoStoryboard: media.storyboard,
      latarSeed: variant.id,
      style: campaign.style,
      productVariants: campaign.product_variants,
      audioMode: campaign.audio_mode,
      tingkatSederhana: jumlahUlangAnomali,
    }),
    aspect_ratio: '9:16',
    resolution: 720,
    duration: durasiVideoAffiliate(campaign.video_duration),
    ...(media.media.length ? { media: media.media } : {}),
  })

  if (!diResume && !finishingUlang) {
    // Varian `generating` yang bukan milik run ini: segar -> dilewati
    // (generate satuan di tab lain); kedaluwarsa -> reset ke failed dulu
    // supaya bisa diklaim ulang (aturan yang sama dengan pulihkanVarianMacet).
    // Varian MILIK run ini (loop sebelumnya mati sebelum job id tercatat):
    // tidak ada yang benar-benar menggenerate-nya sekarang — refund
    // potongan yang tersimpan (kalau ada), reset, lalu klaim ulang.
    // Tanpa ini, uang potongan itu tidak pernah kembali.
    if (variant.status === 'generating') {
      const milikRunIni = !!job && job.status === 'running'
      if (milikRunIni) {
        if (!job.upstream_job_id && job.usage_id) {
          deps.refund(job.usage_id)
          simpanCurrent(runId, { current_usage_id: null })
        }
        if (!job.upstream_job_id) {
          // Klaim lama mencatat statistik tapi job tidak pernah terbentuk;
          // kurangi supaya klaim ulang di bawah tidak menghitung dobel.
          const hariLama = variant.updated_at
            ? (db.prepare("SELECT date(?, '+7 hours') AS hari").get(variant.updated_at) as { hari: string } | undefined)?.hari
            : undefined
          kurangiStatistikVideoBulk(userId, hariLama)
        }
        catatJobBulk(runId, variant.id, { upstream_job_id: '', upstream_account_id: '', usage_id: null, status: 'running' })
        gagalkanVarian(variant.id, userId, 'Generate sebelumnya terhenti — dicoba ulang oleh antrean.')
      } else {
        const mulai = parseWaktuDb(variant.updated_at)
        const kedaluwarsa = mulai !== null && Date.now() - mulai > STALE_GENERATING_MINUTES * 60 * 1000
        if (!kedaluwarsa) {
          tambahLogBulkRun(runId, `Dilewati: ${label} — sedang digenerate di tempat lain`)
          return 'dilewati'
        }
        gagalkanVarian(variant.id, userId, 'Generate sebelumnya macet — dicoba ulang oleh antrean.')
      }
    }
    // Validasi panjang narasi SEBELUM klaim & potong saldo: script
    // + CTA yang melebihi anggaran kata untuk durasi video pasti
    // terpotong di hasil — gagalkan sekarang dengan pesan yang bisa
    // ditindak (persingkat script/CTA lalu Retry), tanpa memotong saldo.
    // Peringatan overclaim di log run (tidak memblokir — toggle Anti
    // Overclaim adalah pilihan operator di UI; server mencatat supaya
    // varian berisiko terlihat di audit, bukan lolos diam-diam).
    const klaimOc: string[] = deteksiOverclaimDenganProduk([variant.hook, variant.script, variant.cta, variant.caption, variant.hashtags], `${product.name} ${product.description || ''}`)
    if (klaimOc.length) {
      tambahLogBulkRun(runId, `⚠ Overclaim terdeteksi (${klaimOc.join(', ')}): ${label}`)
    }
    // Script lama dinormalisasi otomatis + disimpan (bukan digagalkan):
    // aturan tempo/hook yang diketatkan tidak boleh menolak script
    // hasil generator sendiri di antrean (bukti live 26 Des 2026).
    const normalBulk = normalisasiTemplateDialogAffiliate({
      script: variant.script, cta: variant.cta, hook: variant.hook, gaya: campaign.style,
      varian: campaign.product_variants, durasiDetik: durasiVarian, seed: variant.id,
      harga: product.price, namaProduk: product.name, deskripsiProduk: product.description, kategoriProduk: (product as any).category,
    })
    if (normalBulk.salahAkhir.length) {
      const pesan = `Template dialog terkunci menolak generate: ${normalBulk.salahAkhir.join('; ')}. Buat ulang script AI.`
      gagalkanVarian(variant.id, userId, pesan)
      tambahLogBulkRun(runId, `Gagal: ${label} — ${pesan}`)
      return 'gagal'
    }
    if (normalBulk.dinormalisasi) {
      db.prepare(
        'UPDATE affiliate_auto_variant SET hook = ?, script = ?, cta = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      ).run(normalBulk.hook, normalBulk.script, normalBulk.cta, variant.id, userId)
      variant.hook = normalBulk.hook; variant.script = normalBulk.script; variant.cta = normalBulk.cta
      // CTA tidak pernah kosong masuk dialog/audit: fallback frasa wajib
      // per durasi (bukti live 27 Des 2026 field CTA tampil kosong).
      scriptAktif = variant.script; ctaAktif = variant.cta?.trim() ? variant.cta : ctaAffiliate(durasiVarian)
      tambahLogBulkRun(runId, `Script lama dinormalisasi otomatis ke template dialog terkini: ${label}`)
    }
    const narasiLebih = narasiKepanjanganServer(variant.script, variant.cta, durasiVarian, kataMinimumWajibAffiliate(campaign.product_variants, durasiVarian, variant.cta))
    if (narasiLebih) {
      const pesan = `Narasi kepanjangan: ${narasiLebih.kata} kata (maks ${narasiLebih.maks} untuk video ${durasiVarian} detik) — persingkat script/CTA lalu Retry.`
      gagalkanVarian(variant.id, userId, pesan)
      tambahLogBulkRun(runId, `Gagal: ${label} — ${pesan}`)
      return 'gagal'
    }
    // Outfit otomatis untuk bulk: varian yang outfit-nya masih kosong
    // diisi preset bergilir (deterministik per id varian) dan disimpan,
    // supaya tiap video dalam satu run berkostum/bernuansa berbeda
    // tanpa user harus menekan "Variasikan outfit" dulu. Outfit yang
    // sudah diisi manual/tombol variasikan TIDAK ditimpa.
    // POV tidak memakai outfit (tangan saja) dan pamer varian outfit-nya
    // ditentukan daftar varian — preset di sini hanya membingungkan log/UI.
    if (!variant.outfit?.trim() && !gayaPovAffiliate(campaign.style) && parseVarianProdukAffiliate(campaign.product_variants).length < 2) {
      const preset = outfitUntukUrutan(variant.id)
      db.prepare(
        `UPDATE affiliate_auto_variant SET outfit = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND (outfit IS NULL OR trim(outfit) = '')`,
      ).run(preset, variant.id, userId)
      variant.outfit = preset
      tambahLogBulkRun(runId, `Outfit otomatis: ${preset} — ${label}`)
    }
    const klaim = klaimVarianBulk(userId, variant.id)
    if (klaim.ok === false) {
      tambahLogBulkRun(runId, `Dilewati: ${label} — ${klaim.error}`)
      return 'dilewati'
    }
    statistikHari = klaim.hari
    simpanCurrent(runId, { current_variant_id: variant.id, current_upstream_job_id: '', current_upstream_account_id: '', current_usage_id: null })
    catatJobBulk(runId, variant.id)

    // ── Tunggu lane ARKX Nxbot bebas SEBELUM potong saldo. Semua lane sibuk
    //    -> tunggu (bukan gagal): varian belum ditagih, jadi menunggu
    //    tidak merugikan user. Tenggat lewat -> gagal TANPA refund
    //    (belum ada yang dipotong).
    const tungguAwal = await tungguLaneBebas(deps, runId, tenggatLane, label)
    if (tungguAwal === 'berhenti') {
      pulihkanStatistik()
      gagalkanVarian(variant.id, userId, 'Antrean dihentikan — generate varian ini dibatalkan.')
      tambahLogBulkRun(runId, `Dihentikan: ${label}`)
      throw new BulkBerhentiError('Antrean dihentikan')
    }
    if (tungguAwal === 'tenggat') {
      pulihkanStatistik()
      gagalkanVarian(variant.id, userId, 'Semua jalur ARKX Nxbot sibuk lebih dari 10 menit — saldo tidak dipotong, coba lagi nanti.')
      tambahLogBulkRun(runId, `Gagal: ${label} — semua jalur ARKX Nxbot sibuk lebih dari 10 menit`)
      return 'gagal'
    }

    // ── Kelayakan sesi cookie server SEBELUM potong saldo (semua user,
    //    termasuk admin bila cookie pool belum diatur): cookie gagal =
    //    statistik dikurangi lagi, saldo tidak pernah tersentuh.
    const layak = deps.cekKelayakanKunci(userId)
    if (!layak.ok) {
      pulihkanStatistik()
      gagalkanVarian(variant.id, userId, layak.reason)
      tambahLogBulkRun(runId, `Gagal: ${label} — ${layak.reason}`)
      return 'gagal'
    }

    // ── Wallet (kecuali admin — sama seperti generate satuan).
    if (!admin) {
      const potong = deps.potongSaldo(userId, media.media.length ? 'i2v' : 't2v')
      if (potong.ok === false) {
        pulihkanStatistik()
        gagalkanVarian(variant.id, userId, potong.error)
        tambahLogBulkRun(runId, `Gagal: ${label} — ${potong.error}`)
        return 'gagal'
      }
      usageId = potong.usageId
      simpanCurrent(runId, { current_usage_id: usageId })
      catatJobBulk(runId, variant.id, { usage_id: usageId })
    }

    // ── Submit lewat session cookie akun ARKX Nxbot (pool server, cookie-only).
    const validasi = buatPayloadGenerate()
    if (validasi.ok === false) {
      pulihkanStatistik()
      deps.refund(usageId)
      gagalkanVarian(variant.id, userId, validasi.error)
      tambahLogBulkRun(runId, `Gagal: ${label} — ${validasi.error}`)
      return 'gagal'
    }
    // MODEL_BUSY (semua lane sibuk) -> tunggu lane lalu coba lagi, tanpa
    // refund dan tanpa klaim ulang. Submit yang sudah ditagih tidak
    // diulang dari klaim; tenggat yang sama dengan pre-check di atas.
    tambahLogBulkRun(runId, `Mengirim generate ke ARKX Nxbot: ${label}`)
    const hasilSubmit = await submitDenganTungguLane(deps, runId, tenggatLane, label, validasi.payload)
    let submit = hasilSubmit.submit
    if (submit.ok === false && submit.code === 'MODEL_BUSY') {
      const tunggu = hasilSubmit.tunggu
      if (tunggu === 'berhenti') {
        pulihkanStatistik()
        const catatan = catatanRefundBulk(deps.refund(usageId), usageId)
        gagalkanVarian(variant.id, userId, `Antrean dihentikan — generate varian ini dibatalkan.${catatan}`)
        tambahLogBulkRun(runId, `Dihentikan: ${label}${catatan}`)
        throw new BulkBerhentiError('Antrean dihentikan')
      }
      if (tunggu === 'tenggat') {
        pulihkanStatistik()
        const catatan = catatanRefundBulk(deps.refund(usageId), usageId)
        gagalkanVarian(variant.id, userId, `Semua jalur ARKX Nxbot sibuk lebih dari 10 menit — coba lagi nanti.${catatan}`)
        tambahLogBulkRun(runId, `Gagal: ${label} — semua jalur ARKX Nxbot sibuk lebih dari 10 menit`)
        return 'gagal'
      }
    }
    if (submit.ok === false) {
      // Gagal pasti maupun ambigu: refund. Pada kasus ambigu job id tidak
      // diketahui sehingga videonya tidak bisa diambil lagi; menahan uang
      // user lebih buruk daripada refund + Retry.
      pulihkanStatistik()
      deps.refund(usageId)
      gagalkanVarian(variant.id, userId, `ARKX Nxbot: ${submit.error}`)
      tambahLogBulkRun(runId, `Gagal: ${label} — ${submit.error}`)
      return 'gagal'
    }
    jobId = submit.upstreamTaskId
    accountId = submit.accountId
    simpanCurrent(runId, { current_upstream_job_id: jobId, current_upstream_account_id: accountId })
    catatJobBulk(runId, variant.id, { upstream_job_id: jobId, upstream_account_id: accountId })

    // Submit yang langsung selesai (hasil sinkron) TIDAK diterima
    // begitu saja: tetap lewat poll/unduh/finishing di bawah supaya
    // verifikasi transkrip anomali + pembersihan watermark berlaku
    // sama seperti job biasa (celah audit 26 Des 2026).
  }

  // ── Poll sampai selesai/gagal/timeout (juga dipakai jalur resume).
  let mulaiPoll = Date.now()
  let logPollTerakhir = Date.now()
  let sebabPollTerakhir = ''
  while (true) {
    if (runHarusBerhenti(runId)) {
      const catatan = catatanRefundBulk(deps.refund(usageId), usageId)
      bersihkanStateFinishing(variant.id, userId)
      gagalkanVarian(variant.id, userId, `Antrean dihentikan — generate varian ini dibatalkan.${catatan}`)
      tambahLogBulkRun(runId, `Dihentikan: ${label}${catatan}`)
      throw new BulkBerhentiError('Antrean dihentikan')
    }
    let status: NexabotStatusResult
    try {
      status = await deps.pollStatus(jobId, accountId)
    } catch (e: any) {
      // Poll gagal (jaringan/timeout) — bukan vonis atas job; coba lagi tick berikut.
      console.warn(`[affiliate-bulk] poll ${jobId} gagal:`, e?.message || e)
      status = { state: 'unknown', error: String(e?.message || e).slice(0, 200) }
    }
    if (status.state === 'success') {
      // Unduhan + pembersihan bisa lama — segarkan varian dulu supaya
      // tidak ditandai macet oleh pembaca lain di tengah jalan.
      sentuhVarianGenerating(variant.id, userId)
      // Unduhan dibatasi 2 bersamaan di seluruh proses — tiap video
      // ditahan penuh di memori, jadi unduhan tidak boleh ikut
      // konkurensi varian (N besar + video 200 MB = OOM).
      const lepasUnduhMentah = await semaphoreUnduh.acquire()
      // Lepas idempoten: slot unduh dilepas LEBIH AWAL sebelum submit
      // retry anomali + tunggu lane (bisa 10 menit) — bukti live bulk 7
      // 27 Des 2026 empat varian memegang semua slot unduh sambil
      // menunggu lane retry, varian lain tidak bisa finishing.
      // Buffer hasil sudah di memori; yang dijaga semaphore adalah
      // unduh/bersih bersamaan, bukan masa tunggu lane.
      let unduhSudahLepas = false
      const lepasUnduh = () => {
        if (unduhSudahLepas) return
        unduhSudahLepas = true
        lepasUnduhMentah()
      }
      // Stop dihormati juga di finishing (unduh/narasi/bersihkan/simpan
      // bisa lama): cek di tiap tahap, bukan hanya saat poll — user yang
      // menekan berhenti tidak membayar video yang tidak dimintanya lagi.
      const cekBerhentiFinishing = () => {
        if (runHarusBerhenti(runId)) throw new BulkBerhentiError('Antrean dihentikan')
      }
      const tMulaiFinalisasiBulk = Date.now()
      const denganBatasFinalisasi = buatBatasFinalisasiBulk(BULK_FINALISASI_DEADLINE_MS, tMulaiFinalisasiBulk)
      try {
        cekBerhentiFinishing()
        const bufMentah = await denganBatasFinalisasi((async () => {
          const res = await deps.unduh(jobId, accountId)
          if (!res) throw new Error('Hasil video tidak bisa diunduh dari ARKX Nxbot.')
          return bacaBufferTerbatas(res)
        })(), 'unduh hasil')
        cekBerhentiFinishing()
        // Narasi SEBELUM pembersih watermark: cleaner menjalankan
        // loudnorm -16 LUFS yang mengangkat audio nyaris bisu melewati
        // ambang probe, sehingga probe audio Omni tidak membaca buffer hasil loudnorm.
        // POV tangan voiceover native Omni; gagal narasi bukan gagal varian.
        let buf = bufMentah
        let hasilNarasi: HasilNarasiAffiliate | null = null
        try {
          hasilNarasi = await denganBatasFinalisasi((deps.narasi
            || ((b: Buffer, u: number, sc: string, c: string, st?: string, d?: number, am?: string) => jaminNarasiAffiliate(b, { userId: u, script: sc, cta: c, style: st, durationSeconds: d, audioMode: am })))(
            buf, userId, scriptAktif, ctaAktif, campaign.style, durasiVarian, campaign.audio_mode,
          ), 'narasi')
          buf = hasilNarasi.buffer
          if (hasilNarasi.transkrip !== undefined) {
            tambahLogBulkRun(runId, `Transkrip audio attempt ke-${jumlahUlangAnomali + 1}: "${hasilNarasi.transkrip.replace(/\s+/g, ' ').trim().slice(0, 220)}" — ${label}`)
          }
          tambahLogBulkRun(
            runId,
            !hasilNarasi.applied
              ? `Narasi TIDAK tertangani (${hasilNarasi.reason || 'tanpa keterangan'}) — video disimpan apa adanya: ${label}`
              : hasilNarasi.sumber === 'omni'
                ? `Narasi asli Omni 1.2 dipertahankan (dialog/voiceover native, tanpa TTS overlay)${hasilNarasi.reason ? ` — ${hasilNarasi.reason}` : ''}: ${label}`
                : hasilNarasi.sumber === 'tts-fallback'
                  ? `Narasi fallback TTS overlay dicampur (${hasilNarasi.reason || 'audio asli nyaris bisu'}): ${label}`
                  : `Narasi voiceover POV native Omni dipertahankan: ${label}`,
          )
        } catch (e: any) {
          if (e?.nonRetryable) throw e // deadline finalisasi: terminal jujur, bukan simpan apa adanya
          tambahLogBulkRun(runId, `Penanganan narasi gagal (${String(e?.message || e).slice(0, 120)}) — video disimpan apa adanya: ${label}`)
        }
        // Anomali audio terbukti: generate ulang sampai 3x, tiap kali
        // dialog + prompt makin sederhana, saldo sama, tanpa TTS.
        // Sesudah 3x masih anomali (atau submit retry gagal) hasil
        // disimpan untuk dicek tetapi status needs_retry, bukan done.
        let anomaliFinal = false
        if (hasilNarasi?.anomali && campaign.audio_mode !== 'sinematik') {
          if (jumlahUlangAnomali < 3) {
            cekBerhentiFinishing()
            const tingkatBerikut = jumlahUlangAnomali + 1
            const dialogBerikut = dialogSederhanaAffiliate({
              script: variant.script, cta: variant.cta, varian: campaign.product_variants, gaya: campaign.style,
              namaProduk: product.name, deskripsiProduk: product.description, kategoriProduk: (product as any).category,
              durasiDetik: durasiVarian, seed: variant.id, tingkat: tingkatBerikut,
            })
            const scriptSebelum = scriptAktif
            const ctaSebelum = ctaAktif
            scriptAktif = dialogBerikut.script
            ctaAktif = dialogBerikut.cta
            jumlahUlangAnomali = tingkatBerikut
            const validasiUlang = buatPayloadGenerate()
            if (validasiUlang.ok === false) {
              anomaliFinal = true
              tambahLogBulkRun(runId, `Generate ulang anomali ke-${tingkatBerikut} batal (${validasiUlang.error}) — status perlu generate ulang: ${label}`)
            } else {
              // Lepas slot unduh sebelum submit retry/tunggu lane:
              // menunggu lane tidak boleh menahan finishing varian lain.
              lepasUnduh()
              const tenggatLaneRetry = Date.now() + BULK_MAKS_TUNGGU_LANE_MS
              const hasilUlang = await submitDenganTungguLane(deps, runId, tenggatLaneRetry, label, validasiUlang.payload)
              const submitUlang = hasilUlang.submit
              if (submitUlang.ok === false) {
                anomaliFinal = true
                scriptAktif = scriptSebelum
                ctaAktif = ctaSebelum
                tambahLogBulkRun(runId, `Generate ulang anomali ke-${tingkatBerikut} gagal submit (${submitUlang.error}) — status perlu generate ulang: ${label}`)
              } else {
                tambahLogBulkRun(runId, `Audio anomali terbukti — generate ulang otomatis ke-${tingkatBerikut} dari 3 dengan dialog/prompt lebih sederhana, tanpa potong saldo lagi: ${label}`)
                // Dialog retry yang BENAR-BENAR dikirim dicatat apa
                // adanya supaya bisa diverifikasi dari UI (bukti live
                // 27 Des 2026 sapaan karangan berulang tanpa terlihat
                // dialog retry-nya di log antrean).
                tambahLogBulkRun(runId, `Dialog retry ke-${tingkatBerikut} yang dikirim: "${dialogBerikut.script} ${dialogBerikut.cta}"`)
                throw new BulkAnomaliUlangError(submitUlang.upstreamTaskId, submitUlang.accountId)
              }
            }
          } else {
            anomaliFinal = true
            tambahLogBulkRun(runId, `Audio masih anomali sesudah 3x generate ulang — status perlu generate ulang, bukan selesai bersih: ${label}`)
          }
        }
        cekBerhentiFinishing()
        // GERBANG KERAS watermark (samakan Animasi/Drama Cina, audit
        // user masih melihat watermark Affiliate): hanya exact Gemini
        // TER-VERIFIKASI frame hasil yang boleh disimpan/done. Gagal,
        // seam/blur, sisa, timeout, atau tanpa bukti verifikasi =
        // video berwatermark TIDAK disimpan dan tidak ditandai done
        // berperingatan — varian gagal jelas, saldo tidak direfund,
        // Retry mengulang finishing job yang sama tanpa potong baru.
        // Hasil anomali final pun dibersihkan+digate dulu (cleaner kini
        // berbatas 45 detik di dalam deadline finalisasi 60 detik, bukan
        // belasan menit seperti insiden lama) supaya salinan untuk dicek
        // tidak ikut berwatermark.
        try {
          tambahLogBulkRun(runId, `Finishing: membersihkan watermark lalu menyimpan hasil: ${label}`)
          const maksBersihMs = deps.maksBersihMs ?? BULK_MAKS_BERSIH_MS
          const bersih = await denganBatasFinalisasi(Promise.race([
            deps.bersihkan(buf),
            new Promise<never>((_, reject) => {
              const t = setTimeout(() => reject(new Error(`pembersihan watermark melewati batas ${Math.round(maksBersihMs / 1000)} detik`)), maksBersihMs)
              t.unref?.()
            }),
          ]), 'bersihkan watermark')
          if (!watermarkExactTerverifikasi(bersih)) {
            const sebab = !bersih.applied
              ? `pembersih gagal: ${String(bersih.reason || bersih.via).slice(0, 160)}`
              : bersih.via === 'seam-area'
                ? `hasil hanya blur pojok (seam-area), bukan exact: ${String(bersih.reason || '').slice(0, 160)}`
                : `exact belum terverifikasi bersih: ${String(bersih.reason || bersih.via).slice(0, 160)}`
            throw new BulkWatermarkFinishingError(sebab)
          }
          buf = bersih.buffer
          tambahLogBulkRun(runId, `Watermark dibersihkan terverifikasi (exact Gemini): ${label}`)
        } catch (e: any) {
          if (e instanceof BulkBerhentiError) throw e
          // Stop ditekan saat cleaning berjalan: hormati stop (refund di
          // catch luar), jangan tahan saldo sebagai retry finishing.
          cekBerhentiFinishing()
          // Anomali final + watermark gagal: hasil memang wajib generate
          // ulang dan saldonya direfund di bawah — jangan tahan sebagai
          // retry finishing (audio job ini sudah divonis anomali).
          if (anomaliFinal) {
            const catatan = catatanRefundBulk(deps.refund(usageId), usageId)
            const pesan = `Audio masih anomali sesudah ${jumlahUlangAnomali}x generate ulang (${hasilNarasi?.reason || 'cek suara videonya'}) dan watermark belum terverifikasi bersih (${String(e?.message || e).slice(0, 160)}) — video berwatermark tidak disimpan, perlu generate ulang manual.${catatan}`
            db.prepare(
              `UPDATE affiliate_auto_variant SET status = 'needs_retry', result_url = '', error = ?,
                 finishing_job_id = '', finishing_account_id = '', finishing_usage_id = NULL,
                 updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND user_id = ? AND status IN ('generating', 'failed')`,
            ).run(pesan.slice(0, 500), variant.id, userId)
            tambahLogBulkRun(runId, `Perlu generate ulang: ${label} — ${pesan}`)
            return 'gagal'
          }
          throw e instanceof BulkWatermarkFinishingError
            ? e
            : new BulkWatermarkFinishingError(String(e?.message || e).slice(0, 200))
        }
        cekBerhentiFinishing()
        const url = await denganBatasFinalisasi(deps.simpan(buf, `affiliate-auto-${jobId}.mp4`), 'simpan hasil')
        tambahLogBulkRun(runId, `Timing finalisasi varian ${Math.round((Date.now() - tMulaiFinalisasiBulk) / 100) / 10} dtk: ${label}`)
        cekBerhentiFinishing()
        if (anomaliFinal) {
          const catatan = catatanRefundBulk(deps.refund(usageId), usageId)
          const pesan = `Audio masih anomali sesudah ${jumlahUlangAnomali}x generate ulang (${hasilNarasi?.reason || 'cek suara videonya'}) — perlu generate ulang manual, hasil ini belum bersih.${catatan}`
          if (!tandaiPerluGenerateUlang(variant.id, userId, url, pesan, { runId, jobId })) {
            throw new Error(resultUrlValid(url)
              ? `Status varian berubah di tengah generate dan tidak bisa dipulihkan (job ${jobId}).`
              : `URL hasil tidak valid (${ringkasUrlHasil(url)}) (job ${jobId}).`)
          }
          tambahLogBulkRun(runId, `Perlu generate ulang: ${label} — ${pesan}`)
          return 'gagal'
        }
        if (!selesaikanVarian(variant.id, userId, url, { runId, jobId })) {
          throw new Error(resultUrlValid(url)
            ? `Status varian berubah di tengah generate dan tidak bisa dipulihkan (job ${jobId}).`
            : `URL hasil tidak valid (${ringkasUrlHasil(url)}) (job ${jobId}).`)
        }
        notifGenerateSelesai(userId, variant.id, usageId)
        tambahLogBulkRun(runId, `Selesai: ${label}`)
        return 'selesai'
      } catch (e: any) {
        if (e instanceof BulkAnomaliUlangError) {
          jobId = e.jobIdBaru
          accountId = e.accountIdBaru
          simpanCurrent(runId, { current_upstream_job_id: jobId, current_upstream_account_id: accountId })
          catatJobBulk(runId, variant.id, { upstream_job_id: jobId, upstream_account_id: accountId })
          mulaiPoll = Date.now()
          logPollTerakhir = Date.now()
          continue
        }
        if (e instanceof BulkWatermarkFinishingError) {
          // Gerbang keras: tidak simpan, tidak refund. Job+usage utuh di
          // varian untuk retry finishing tanpa potong baru.
          const pesan = tandaiRetryFinishingWatermark(
            variant.id, userId, jobId, accountId, usageId, String(e.message || e).slice(0, 200),
          )
          tambahLogBulkRun(runId, `Gagal finishing watermark (video berwatermark tidak disimpan, saldo tidak direfund): ${label} — ${pesan}`)
          return 'gagal'
        }
        const catatan = catatanRefundBulk(deps.refund(usageId), usageId)
        bersihkanStateFinishing(variant.id, userId)
        if (e instanceof BulkBerhentiError) {
          gagalkanVarian(variant.id, userId, `Antrean dihentikan — generate varian ini dibatalkan.${catatan}`)
          tambahLogBulkRun(runId, `Dihentikan: ${label}${catatan}`)
          throw e
        }
        gagalkanVarian(variant.id, userId, String(e?.message || e).slice(0, 500))
        tambahLogBulkRun(runId, `Gagal: ${label} — ${String(e?.message || e).slice(0, 160)} (job ${jobId})`)
        return 'gagal'
      } finally {
        lepasUnduh()
      }
    }
    if (status.state === 'failed') {
      deps.refund(usageId)
      bersihkanStateFinishing(variant.id, userId)
      gagalkanVarian(variant.id, userId, `ARKX Nxbot: ${status.error || 'render gagal'}`)
      tambahLogBulkRun(runId, `Gagal: ${label} — ${status.error || 'render gagal'} (job ${jobId})`)
      return 'gagal'
    }
    if (status.state === 'unknown') sebabPollTerakhir = status.error
    // 'processing' / 'unknown' — tunggu.
    if (Date.now() - mulaiPoll > deps.maksPollMs) {
      deps.refund(usageId)
      bersihkanStateFinishing(variant.id, userId)
      gagalkanVarian(variant.id, userId, `ARKX Nxbot polling timeout (${Math.round(deps.maksPollMs / 60000)} menit)${sebabPollTerakhir ? ` — sebab terakhir: ${sebabPollTerakhir}` : ''} — cek status job ${jobId} di nexabot.id, lalu coba lagi.`)
      tambahLogBulkRun(runId, `Gagal: ${label} — polling timeout (job ${jobId})`)
      return 'gagal'
    }
    sentuhBulkRun(runId)
    sentuhVarianGenerating(variant.id, userId)
    // Heartbeat log maks 1x/menit per varian: panel tidak boleh diam
    // >1 menit tanpa keterangan tahap (poll upstream bisa belasan menit).
    if (Date.now() - logPollTerakhir >= 60_000) {
      logPollTerakhir = Date.now()
      tambahLogBulkRun(runId, `Masih render di ARKX Nxbot (${Math.round((Date.now() - mulaiPoll) / 1000)} dtk): ${label}`)
    }
    await deps.tidur(jedaPollBulkBerikutnya(Date.now() - mulaiPoll, deps.jedaPollMs))
  }
}

/**
 * Proses satu varian dengan jaring pengaman error tak terduga: exception
 * apa pun sesudah potong saldo (submit melempar, DB, dsb.) wajib refund
 * dan — bila job upstream belum terbentuk — mengurangi statistik harian.
 * Varian yang sudah `done` tidak pernah direfund. BulkBerhentiError
 * sudah menangani refund-nya sendiri di dalam.
 */
export async function prosesSatuVarianBulk(
  runId: number,
  variant: VarianBulk,
  media: MediaBulk,
  campaign: { name: string; character_note: string; video_duration?: number; style?: string; product_variants?: string },
  product: { name: string; description: string },
  deps: BulkDeps,
): Promise<'selesai' | 'gagal' | 'dilewati'> {
  try {
    return await prosesSatuVarianBulkDalam(runId, variant, media, campaign, product, deps)
  } catch (e: any) {
    if (e instanceof BulkBerhentiError) throw e
    try {
      const run = ambilBulkRun(runId)
      const segar = run ? ambilVarian(variant.id, run.user_id) : null
      const job = ambilJobBulk(runId, variant.id)
      if (run && segar && segar.status !== 'done' && job) {
        if (job.usage_id) deps.refund(job.usage_id)
        if (!job.upstream_job_id && segar.status === 'generating') kurangiStatistikVideoBulk(run.user_id)
      }
    } catch { /* cleanup tidak boleh menelan error aslinya */ }
    throw e
  }
}

// ── Loop run ────────────────────────────────────────────────────────────────

function akhiriBulkRun(id: number, status: 'done' | 'stopped' | 'failed', error: string): void {
  const run = ambilBulkRun(id)
  if (!run) return
  // Klaim transisi terminal secara ATOMIK: beberapa pekerja paralel bisa
  // sampai di sini bersamaan (mis. dua varian in-flight sama-sama melihat
  // 'stopping'). Guard baca-lalu-tulis lama bisa diloloskan dua pekerja
  // sekaligus -> run ditutup dua kali + notifikasi akhir dobel. UPDATE
  // ber-guard status ini hanya berhasil untuk penutup pertama.
  const klaim = db.prepare(
    `UPDATE affiliate_auto_bulk_run
     SET status = ?, error = ?,
         current_variant_id = NULL, current_upstream_job_id = '', current_upstream_account_id = '', current_usage_id = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND status NOT IN ('done', 'stopped', 'failed')`,
  ).run(status, error.slice(0, 500), id)
  if (klaim.changes === 0) return
  // Sisa job 'running' yang tidak lagi dilacak (mis. run berakhir karena
  // batas umur di tengah jalan) ditandai gagal supaya tidak disangka
  // masih berjalan oleh resume berikutnya.
  db.prepare(
    `UPDATE affiliate_auto_bulk_run_job SET status = 'failed', updated_at = CURRENT_TIMESTAMP
     WHERE run_id = ? AND status = 'running'`,
  ).run(id)
  const akhir = ambilBulkRun(id)
  if (!akhir) return
  try {
    const campaign = db.prepare('SELECT name FROM affiliate_auto_campaign WHERE id = ?').get(run.campaign_id) as { name?: string } | undefined
    const nama = campaign?.name || `campaign #${run.campaign_id}`
    const judul = status === 'done' ? 'Antrean bulk Affiliate selesai' : status === 'stopped' ? 'Antrean bulk Affiliate dihentikan' : 'Antrean bulk Affiliate gagal'
    const tipe = status === 'done' ? 'success' : status === 'stopped' ? 'info' : 'error'
    createNotificationOnce({
      userId: run.user_id,
      type: tipe,
      title: judul,
      message:
        `Affiliate Automation · ${nama} · antrean #${id} — ${akhir.berhasil}/${akhir.total} video berhasil, ${akhir.gagal} gagal.` +
        (akhir.berhasil > 0
          ? ' Video yang berhasil sudah tersimpan di campaign — jangan generate ulang varian yang sudah selesai, saldo akan terpotong lagi.'
          : '') +
        (akhir.gagal > 0 ? ' Varian yang gagal boleh di-Retry dari campaign setelah cek saldo/refund.' : '') +
        (error ? ` ${error}` : ''),
      link: '/generate/affiliate-automation',
    })
  } catch (err) {
    console.error('[affiliate-bulk] notifikasi akhir run gagal:', (err as Error)?.message || err)
  }
}

/**
 * Satu putaran penuh run: siapkan media sekali, lalu proses varian dengan
 * konkurensi N (deps.konkurensi, default dinamis pool — setelan admin dibatasi akun
 * pool). Dipanggil dari loop terdaftar (jalankanBulkRun) atau langsung di
 * test. Idempoten terhadap restart: varian `done` dilewati, varian
 * `generating` milik run ini dilanjutkan polling-nya (lihat
 * prosesSatuVarianBulk). Pekerja berhenti meluncurkan varian baru begitu
 * run diminta berhenti / melewati batas umur. Tanpa kuota harian.
 */
export async function prosesBulkRun(runId: number, deps: BulkDeps): Promise<void> {
  let run = ambilBulkRun(runId)
  if (!run) return
  if (run.status === 'done' || run.status === 'stopped' || run.status === 'failed') return

  const umurMs = Date.now() - (parseWaktuDb(run.created_at) ?? Date.now())
  if (umurMs > BULK_MAKS_RUN_MS) {
    akhiriBulkRun(runId, 'failed', 'Antrean melebihi batas 12 jam — dihentikan otomatis. Sisa varian bisa dijalankan lagi.')
    return
  }

  const campaign = db.prepare('SELECT * FROM affiliate_auto_campaign WHERE id = ? AND user_id = ?').get(run.campaign_id, run.user_id) as any
  if (!campaign) {
    akhiriBulkRun(runId, 'failed', 'Campaign sudah dihapus — antrean dihentikan.')
    return
  }
  const product = db.prepare('SELECT * FROM affiliate_auto_product WHERE id = ? AND user_id = ?').get(campaign.product_id, run.user_id) as any
  if (!product) {
    akhiriBulkRun(runId, 'failed', 'Produk campaign sudah dihapus — antrean dihentikan.')
    return
  }

  // Foto referensi sekali per run (sama seperti frontend).
  let media: MediaBulk & { gagal: string[] }
  try {
    media = await siapkanMediaBulk(campaign, product, deps)
  } catch (e: any) {
    media = { media: [], produkList: [], jumlahFotoProduk: 0, gagal: [`Foto referensi gagal disiapkan (${e?.message || e})`] }
  }
  run = ambilBulkRun(runId) ?? run
  if (media.gagalFatal) {
    // Foto terdaftar gagal/grid gagal: gagalkan run jelas SEBELUM klaim
    // & potong saldo — melanjutkan menggeser label varian.
    tambahLogBulkRun(runId, `Gagal: ${media.gagalFatal}`)
    akhiriBulkRun(runId, 'failed', media.gagalFatal)
    return
  }
  if (media.gagal.length) tambahLogBulkRun(runId, `Foto referensi gagal: ${media.gagal.join('; ')} — memakai foto satuan sebagai gantinya`)
  else if (media.media.length) tambahLogBulkRun(runId, 'Foto referensi: ' + [media.karakter && 'karakter', media.produkList.length && (media.storyboard ? 'storyboard produk (1 gambar apa adanya)' : `produk x${media.produkList.length}${media.digabungFotoProduk ? ' (digabung grid 1 gambar — batas upstream 2 media/job)' : ''}`)].filter(Boolean).join(' + '))
  else tambahLogBulkRun(runId, 'Tanpa foto referensi (t2v) — upload foto produk/karakter agar lebih konsisten')
  if (run.status === 'stopping') {
    akhiriBulkRun(runId, 'stopped', 'Antrean dihentikan sebelum varian pertama.')
    return
  }

  const semuaVarian = db.prepare(
    'SELECT * FROM affiliate_auto_variant WHERE campaign_id = ? AND user_id = ? ORDER BY id ASC',
  ).all(run.campaign_id, run.user_id) as VarianBulk[]
  const pilihan = variantIdsBulkRun(run)
  const antrean = pilihVarianBulkRun(semuaVarian)
    .filter((v) => !pilihan.length || pilihan.includes(v.id))

  // Resume dulu semua job yang masih 'running' di tabel job run ini dan
  // variannya masih `generating` (loop mati / server restart di tengah
  // beberapa varian sekaligus). Bila baris job sudah punya job id upstream
  // -> poll ulang (tanpa submit/potong ulang); bila belum punya job id ->
  // klaim ulang dari awal (refund potongan lama, reset) di dalam
  // prosesSatuVarianBulk.
  const tugas: VarianBulk[] = []
  const idResume = new Set<number>()
  for (const job of ambilJobBerjalanBulk(runId)) {
    const v = semuaVarian.find((x) => x.id === job.variant_id)
    if (v && v.status === 'generating') {
      tugas.push(v)
      idResume.add(v.id)
    }
  }
  // Lalu antrean biasa — lewati varian yang sudah masuk daftar resume
  // supaya tidak diproses (dan dihitung) dua kali.
  for (const v of antrean) {
    if (!idResume.has(v.id)) tugas.push(v)
  }

  const konkurensi = Math.max(1, Math.floor(deps.konkurensi ?? bulkConcurrencyEfektifSession()))
  let indeks = 0
  let berhenti = false
  let melebihiUmur = false

  // Ambil tugas berikutnya untuk satu pekerja. Cek status run tiap kali —
  // stop / akhir / batas umur menghentikan peluncuran varian baru; varian
  // yang sudah jalan menyelesaikan jalannya sendiri (gagal + refund bila
  // berhenti). JS satu thread, jadi indeks++ di sini atomik.
  const ambilTugasBerikutnya = (): VarianBulk | null => {
    const r = ambilBulkRun(runId)
    if (!r || r.status === 'done' || r.status === 'stopped' || r.status === 'failed' || r.status === 'stopping') return null
    if (Date.now() - (parseWaktuDb(r.created_at) ?? Date.now()) > BULK_MAKS_RUN_MS) {
      melebihiUmur = true
      return null
    }
    if (indeks >= tugas.length) return null
    return tugas[indeks++]
  }

  async function pekerja(): Promise<void> {
    try {
    for (;;) {
      if (berhenti || melebihiUmur) return
      const item = ambilTugasBerikutnya()
      if (!item) return
      // Refresh tiap varian: yang sudah selesai/dihapus di tengah jalan dilewati.
      const segar = ambilVarian(item.id, ambilBulkRun(runId)?.user_id ?? 0)
      if (!segar) {
        tambahLogBulkRun(runId, `Dilewati: varian sudah dihapus`)
        hitungBulkRun(runId, 'dilewati')
        continue
      }
      if (segar.status === 'done') {
        tambahLogBulkRun(runId, `Dilewati: ${segar.hook || `#${segar.id}`} — sudah selesai`)
        hitungBulkRun(runId, 'dilewati')
        continue
      }
      tambahLogBulkRun(runId, `Memproses varian: ${segar.hook || `#${segar.id}`}`)
      const hasil = await prosesVarianDenganAkhir(runId, segar, media, campaign, product, deps)
      if (hasil === 'berhenti') {
        berhenti = true
        return
      }
    }
    } catch (e: any) {
      // Satu pekerja crash tidak boleh menutup run selagi pekerja lain
      // masih in-flight (Promise.all menolak -> akhiriBulkRun dini).
      console.error('[affiliate-bulk] pekerja gagal tak terduga:', e?.message || e)
    }
  }

  await Promise.all(Array.from({ length: konkurensi }, () => pekerja()))

  // Run hanya ditutup di sini, sesudah SEMUA pekerja selesai — pekerja
  // yang kena stop tidak menutup run bagi varian in-flight lain.
  const runAkhir = ambilBulkRun(runId)
  if (!runAkhir || runAkhir.status === 'done' || runAkhir.status === 'stopped' || runAkhir.status === 'failed') return
  if (berhenti || runAkhir.status === 'stopping') {
    akhiriBulkRun(runId, 'stopped', 'Antrean dihentikan.')
    return
  }
  if (melebihiUmur) {
    akhiriBulkRun(runId, 'failed', 'Antrean melebihi batas 12 jam — dihentikan otomatis. Sisa varian bisa dijalankan lagi.')
    return
  }
  akhiriBulkRun(runId, 'done', '')
}

/**
 * Proses satu varian + hitung + log. Kembalikan 'berhenti' bila run
 * harus berakhir, selain itu 'lanjut'.
 */
async function prosesVarianDenganAkhir(
  runId: number,
  variant: VarianBulk,
  media: MediaBulk,
  campaign: { name: string; character_note: string; video_duration?: number; style?: string },
  product: { name: string; description: string },
  deps: BulkDeps,
): Promise<'lanjut' | 'berhenti'> {
  try {
    const hasil = await prosesSatuVarianBulk(runId, variant, media, campaign, product, deps)
    hitungBulkRun(runId, hasil)
    if (hasil === 'selesai') tandaiJobBulk(runId, variant.id, 'done')
    else if (hasil === 'gagal') tandaiJobBulk(runId, variant.id, 'failed')
    return 'lanjut'
  } catch (e: any) {
    if (e instanceof BulkBerhentiError) {
      // Varian yang sedang jalan sudah ditandai gagal + refund di
      // prosesSatuVarianBulk — hitung supaya progres tidak menggantung.
      tandaiJobBulk(runId, variant.id, 'failed')
      hitungBulkRun(runId, 'gagal')
      // TIDAK menutup run di sini: pekerja lain mungkin masih in-flight
      // dan harus menyelesaikan refund/finishing-nya sendiri dulu.
      return 'berhenti'
    }
    // Error tak terduga di satu varian (mis. DB) — jangan matikan antrean.
    console.error('[affiliate-bulk] varian gagal tak terduga:', variant.id, e?.message || e)
    try {
      gagalkanVarian(variant.id, ambilBulkRun(runId)?.user_id ?? 0, `Error worker: ${String(e?.message || e).slice(0, 200)}`)
    } catch { /* varian mungkin sudah dihapus */ }
    tandaiJobBulk(runId, variant.id, 'failed')
    tambahLogBulkRun(runId, `Gagal: ${variant.hook || `#${variant.id}`} — error worker, lanjut varian berikutnya`)
    hitungBulkRun(runId, 'gagal')
    return 'lanjut'
  }
}

// ── Scheduler (pola queueWorker) ────────────────────────────────────────────

const loopAktif = new Set<number>()
let schedulerStarted = false
let sedangBerjalan = false

/** Jalankan loop untuk run ini kalau belum ada loop aktif di proses ini. */
export function jalankanBulkRun(runId: number, deps: BulkDeps = buatDepsDefault()): void {
  if (loopAktif.has(runId)) return
  loopAktif.add(runId)
  void prosesBulkRun(runId, deps)
    .catch((err) => {
      console.error(`[affiliate-bulk] run ${runId} crash:`, (err as Error)?.message || err)
      try {
        akhiriBulkRun(runId, 'failed', `Worker berhenti tak terduga: ${String((err as Error)?.message || err).slice(0, 200)}`)
      } catch { /* abaikan — run mungkin sudah dihapus */ }
    })
    .finally(() => { loopAktif.delete(runId) })
}

/** Satu tick: spawn loop untuk run aktif yang belum jalan di proses ini.
 *  Ini juga yang melanjutkan run setelah server restart. */
export function jalankanTickBulkSekali(deps: BulkDeps = buatDepsDefault()): void {
  const aktif = db.prepare(
    `SELECT id FROM affiliate_auto_bulk_run WHERE status IN ('running', 'stopping') ORDER BY id ASC`,
  ).all() as { id: number }[]
  for (const row of aktif) {
    if (!loopAktif.has(row.id)) jalankanBulkRun(row.id, deps)
  }
}

/**
 * Scheduler in-process — pola yang sama dengan startQueueWorker: guard
 * sekali-jalan, jeda awal supaya boot tidak langsung dihujani request
 * upstream, interval .unref() supaya tidak menahan proses.
 * Tidak ada gerbang env: antrean yang tertinggal harus dilanjutkan di semua
 * environment, kalau tidak run 'running' akan memblokir bulk-start berikutnya
 * (UNIQUE INDEX) selamanya.
 */
export function startAffiliateBulkWorker(): void {
  if (schedulerStarted) return
  schedulerStarted = true
  const tick = () => {
    if (sedangBerjalan) return
    sedangBerjalan = true
    try {
      jalankanTickBulkSekali()
    } catch (err) {
      console.error('[affiliate-bulk] tick gagal:', (err as Error)?.message || err)
    } finally {
      sedangBerjalan = false
    }
  }
  setTimeout(() => { tick() }, 15_000).unref()
  setInterval(() => { tick() }, BULK_TICK_MS).unref()
  console.log(`[affiliate-bulk] worker aktif — cek antrean tiap ${Math.round(BULK_TICK_MS / 1000)} detik.`)
}
