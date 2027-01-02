// Worker orchestrator Nexabot: dispatch job baru dan menuntaskan job yang
// sedang berjalan. Seluruh loop hidup di balik NEXABOT_ORCHESTRATOR_ENABLED
// (default mati) supaya relay lama tetap jadi jalur utama sampai diaktifkan.
import db from '../db.js'
import { markState, queueMaxWaitMs, type GlobalJob } from './nexabotGlobalQueue.js'
import { laneKeyForCredential, routeNextJob } from './nexabotMultiSessionRouter.js'
import { markNexabotJobFinished, touchNexabotJob } from '../../shared/nexabotProxy.js'
import { ensureLaneRunning, finishLaneByJobId, heartbeatLaneByJobId } from './nexabotLaneClaim.js'
import { runHealthChecks } from './nexabotSessionHealth.js'
import { getSession, listSessions, markSessionSuccess, setHealth } from './nexabotSessionManager.js'
import { lockForJob, recoverStaleLocks, releaseSessionLock, renewSessionLock } from './nexabotSessionLock.js'
import { browserAdapter } from './nexabotBrowserAdapter.js'
import { apiAdapter } from './nexabotApiAdapter.js'
import { createNotificationOnce, type NotificationType } from './notifications.js'
import { alertGenerateBerhasil } from './alerts.js'
import { refundChargeForJob } from '../routes/nexabotWallet.js'
import { refundNexabotUsageId } from './nexabotPremium.js'
import { cleanVideoIfVideo } from './watermarkCleaner.js'
import { DISK_FILE_BASE, storeMedia } from './mediaStorage.js'
import { NEXABOT_ADAPTER_TIMEOUTS, NexabotAdapterError, type JobStatus, type NexabotAdapter } from '../../shared/nexabotEndpointAuth.js'
import { isNexabotStockEmptyText } from './nexabotStock.js'
import { antreanFinalisasiNexabot, bacaBufferTerbatas, MAX_RESULT_BYTES } from './nexabotFinalizeQueue.js'

export { MAX_RESULT_BYTES, bacaBufferTerbatas }
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const execFileAsync = promisify(execFile)

/**
 * Faststart MP4 (moov di kepala file) supaya player browser bisa memutar
 * tanpa mengunduh hampir seluruh file dulu (insiden Error Code 4,
 * 30 Des 2026). Remux -c copy dulu; gagal -> re-encode libx264/AAC;
 * masih gagal -> buffer asli (hasil tetap tersimpan).
 */
/** MP4 sudah faststart bila box moov muncul sebelum mdat (hasil encode
 *  watermarkCleaner sekarang +faststart) — remux ulang hanya membuang
 *  detik di tahap simpan. */
export function mp4SudahFaststart(buffer: Buffer): boolean {
  const moov = buffer.indexOf('moov')
  const mdat = buffer.indexOf('mdat')
  return moov >= 0 && (mdat < 0 || moov < mdat)
}

export async function faststartMp4(buffer: Buffer): Promise<Buffer> {
  if (mp4SudahFaststart(buffer)) return buffer
  const dir = await mkdtemp(join(tmpdir(), 'arkx-faststart-'))
  const masuk = join(dir, 'in.mp4')
  const keluar = join(dir, 'out.mp4')
  try {
    await writeFile(masuk, buffer)
    try {
      await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-i', masuk, '-c', 'copy', '-movflags', '+faststart', keluar], { timeout: 120_000 })
    } catch {
      await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-i', masuk, '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', keluar], { timeout: 300_000 })
    }
    const hasil = await readFile(keluar)
    return hasil.length > 0 ? hasil : buffer
  } catch {
    return buffer
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** Flag dibaca setiap tick supaya bisa dimatikan tanpa restart. */
export function orchestratorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return ['1', 'true'].includes(String(env.NEXABOT_ORCHESTRATOR_ENABLED || '').toLowerCase())
}

const MAX_POLL_PER_TICK = 20
/** Batch dispatch = jumlah lane terkonfigurasi (pool 4 → 4, pool 7 → 7). */
export function dispatchBatchSize(): number {
  try { return Math.max(1, listSessions().length) } catch { return 1 }
}
/** Submit yang terputus (worker mati) tidak boleh diulang buta setelah ini. */
const SUBMITTING_STALE_MS = 10 * 60 * 1000
/** Job provider yang tidak kunjung terminal dipindah ke FAILED + refund.
 *  10 menit, bukan 45: render Omni sehat 43-214 detik terukur; job yang
 *  PROCESSING lebih lama dari ini hampir pasti antre kuota upstream
 *  (insiden #2187: 17m53s lalu FAILED kuota habis, #2189 5 menit belum
 *  FINALIZING). Menahan member menit-menitan lalu gagal juga lebih buruk
 *  daripada gagal terminal cepat + refund + lane bebas. */
export const PROCESSING_MAX_AGE_MS = 10 * 60 * 1000
/** Job ASSIGNED yang kehilangan worker-nya dipulihkan setelah ini. */
const ASSIGNED_ORPHAN_MS = 5 * 60 * 1000


export async function dispatchTick(deps: { routeNextJob: typeof routeNextJob; poolSize?: () => number } = { routeNextJob }): Promise<number> {
  if (!orchestratorEnabled()) return 0
  // Batch paralel sebesar jumlah lane pool (dinamis): mengisi cookies tidak boleh
  // serial menunggu submit upstream satu per satu (submit bisa detik-an
  // per job, lane terakhir baru terisi belasan detik kemudian). Claim
  // atomik + lock session di DB menjadi arbiter balapan antar panggilan
  // paralel; yang kalah lane mencoba session berikutnya atau requeue.
  // Ulangi batch selama masih ada yang berhasil ter-dispatch (job sinkron
  // gambar selesai seketika dan lane-nya harus langsung diisi lagi),
  // berhenti begitu satu batch penuh tidak menghasilkan dispatch.
  let dispatched = 0
  for (let batch = 0; batch < 25; batch++) {
    const hasil = await Promise.all(
      Array.from({ length: Math.max(1, deps.poolSize ? deps.poolSize() : dispatchBatchSize()) }, () => deps.routeNextJob()),
    )
    const sukses = hasil.filter(Boolean).length
    dispatched += sukses
    if (sukses === 0) break
  }
  return dispatched
}

/**
 * Notifikasi member bertipe jelas (success/error/warning — sebelumnya
 * semua 'info' sehingga selesai dan gagal terlihat sama di panel lonceng)
 * dan idempoten per job: pesan wajib memuat `Job #<id>` sebagai kunci
 * dedupe createNotificationOnce.
 */
function notify(userId: number, type: NotificationType, title: string, message: string): void {
  try {
    createNotificationOnce({ userId, type, title, message, link: '/my-generation-activity' })
  } catch { /* notifikasi tidak boleh menghentikan worker */ }
}

function notifyAdmin(title: string, message: string): void {
  try {
    db.prepare(
      `INSERT INTO notifications (title, message, type, target, link) VALUES (?, ?, 'warning', 'admins', ?)`,
    ).run(title, message, '/admin/nexabot-sessions')
  } catch { /* abaikan */ }
}

function releaseJobLock(jobId: number): void {
  const held = lockForJob(jobId)
  if (held?.lockToken) releaseSessionLock(held.sessionId, held.lockToken)
}

/**
 * Pulihkan job yatim: worker mati di antara ASSIGNED/SUBMITTING dan submit.
 * Uang yang sudah direservasi dikembalikan bila tiket belum dipakai upstream.
 * Tidak pernah men-submit ulang job yang status submit-nya belum diketahui.
 */
export function recoverOrphanedJobs(now = Date.now()): number {
  const staleLocks = recoverStaleLocks(now)
  if (staleLocks) console.warn(`[nexabot-orchestrator] ${staleLocks} lock basi dilepas`)

  const rows = db.prepare(
    `SELECT * FROM nexabot_global_job
     WHERE queue_status IN ('ASSIGNED', 'SUBMITTING')
       AND started_at IS NOT NULL AND started_at < ?`,
  ).all(now - ASSIGNED_ORPHAN_MS) as any[]

  let recovered = 0
  for (const row of rows) {
    const held = lockForJob(row.id)
    const leaseAlive = held?.leaseUntil && held.leaseUntil > now
    if (leaseAlive) continue // masih dikerjakan proses ini

    let refunded = false
    if (row.charge_usage_id) {
      const ticket = db.prepare('SELECT state FROM nexabot_charge_ticket WHERE usage_id = ?').get(row.charge_usage_id) as { state: string } | undefined
      if (ticket?.state !== 'consumed') refunded = refundChargeForJob(Number(row.charge_usage_id)).ok
    }
    markState(row.id, 'FAILED', {
      errorMessage: row.provider_job_id
        ? 'Worker berhenti saat memantau job provider'
        : 'Worker berhenti sebelum submit selesai — status upstream belum diketahui' + (refunded ? ' (saldo dikembalikan)' : ''),
    })
    releaseJobLock(row.id)
    // Job yatim divonis FAILED: bebaskan latch lane DB milik job ini saja.
    // Boot/recovery TIDAK clear-all — klaim job lain yang masih hidup
    // harus tetap menahan lane-nya melewati restart.
    if (row.provider_job_id) {
      finishLaneByJobId(row.provider_job_id)
      markNexabotJobFinished(row.provider_job_id)
    }
    notifyAdmin(
      'Job Nexabot yatim',
      `Job #${row.id} dipulihkan menjadi FAILED setelah worker berhenti.${refunded ? ' Saldo sudah dikembalikan.' : row.charge_usage_id ? ' Periksa tiket saldo sebelum refund manual.' : ''}`,
    )
    // Member juga harus tahu (sebelumnya hanya admin): tanpa kabar, job
    // yang menggantung memancing generate ulang padahal status saldo
    // belum jelas.
    notify(
      Number(row.user_id),
      'error',
      'Generate gagal',
      `Job #${row.id} terhenti karena worker berhenti di tengah proses.` +
        (refunded
          ? ' Saldo sudah dikembalikan — aman generate lagi bila masih dibutuhkan.'
          : ' Jangan generate ulang dulu: cek saldo/refund atau hubungi admin supaya tidak terpotong dua kali.'),
    )
    recovered++
  }
  return recovered
}

/**
 * Job yang menunggu > 30 menit tidak dibiarkan menggantung: gagalkan dengan
 * pesan jelas dan kembalikan saldo yang sudah dipotong halaman member.
 */
export function expireStaleQueuedJobs(now = Date.now()): number {
  const maxWaitMs = queueMaxWaitMs()
  const rows = db.prepare(
    `SELECT * FROM nexabot_global_job WHERE queue_status = 'QUEUED' AND created_at < ?`,
  ).all(now - maxWaitMs) as any[]
  for (const row of rows) {
    if (row.charge_usage_id) refundChargeForJob(Number(row.charge_usage_id))
    markState(row.id, 'FAILED', {
      errorMessage: `Menunggu lebih dari ${Math.round(maxWaitMs / 60_000)} menit di antrean. Saldo sudah dikembalikan — silakan generate lagi.`,
    })
    notify(Number(row.user_id), 'error', 'Generate gagal', `Job #${row.id} menunggu terlalu lama di antrean dan dibatalkan. Saldo sudah dikembalikan — aman generate lagi bila masih dibutuhkan.`)
  }
  return rows.length
}

/** Percobaan finalisasi per job di proses ini (unduh/bersihkan/simpan). */
const finalizeAttempts = new Map<number, number>()
const MAX_FINALIZE_ATTEMPTS = 3
/** Batas keras total finalisasi Omni (insiden #2167: FINALIZING >4 menit
 *  padahal engine sudah dibatasi 45 detik — lapisan luarnya yang longgar:
 *  unduh 180s, antre+child cleaning 30 menit, simpan R2 120s). Batas
 *  60 detik terbukti menolak hasil yang cleaner-nya selesai sah dalam
 *  +-110 detik (job #2364, konten terang); disamakan jalur 3-scene
 *  600 detik, cleaner tetap berbatas child 600 dtk + fallback blur. */
export const FINALIZE_DEADLINE_MS = 600_000
/** Jendela retry finalisasi sejak upstream selesai: satu percobaan penuh
 *  (600 dtk) + ruang satu percobaan ulang singkat untuk kegagalan sesaat,
 *  bukan 3x deadline yang bisa menggantung 30 menit. */
export const FINALIZE_RETRY_WINDOW_MS = FINALIZE_DEADLINE_MS + 180_000

function extForMime(mimeType: string): string {
  const mime = mimeType.toLowerCase()
  if (mime.includes('image/png')) return 'png'
  if (mime.includes('image/jpeg')) return 'jpg'
  if (mime.includes('image/webp')) return 'webp'
  if (mime.includes('image/gif')) return 'gif'
  if (mime.includes('audio/mpeg')) return 'mp3'
  if (mime.includes('audio/wav')) return 'wav'
  if (mime.includes('audio/')) return 'mp3'
  return 'mp4'
}


/**
 * Job Omni Flash 1.2 ber-watermark? Model job dari halaman member adalah
 * MODE ('t2v'/'i2v'/'sfv'/'r2v'/'extend'), bukan nama model — cek /omni/
 * pada row.model saja selalu meleset dan hasil member tersimpan
 * ber-watermark (insiden 27 Des 2026). Nama model asli ada di
 * payload.model ('omni_flash'); mode video Nexabot selain Veo = Omni.
 */
export function jobOmniBerWatermark(row: any): boolean {
  const model = String(row?.model || '')
  if (/omni/i.test(model)) return true
  if (/^veo/i.test(model)) return false
  try {
    const payload = typeof row?.payload_json === 'string' ? JSON.parse(row.payload_json) : row?.payload
    if (/omni/i.test(String(payload?.model || ''))) return true
  } catch { /* payload rusak: jatuh ke cek mode di bawah */ }
  return ['t2v', 'i2v', 'sfv', 'r2v', 'extend'].includes(model)
}

/**
 * Unduh hasil upstream, bersihkan watermark video, lalu simpan permanen.
 * Ini yang membuat hasil member bersih seperti alur lama; tanpa ini video
 * kembali dengan watermark provider.
 */
async function finalizeCompletedJobDalam(
  row: any,
  session: { id: string },
  adapter: NexabotAdapter,
  status: JobStatus,
): Promise<string> {
  const tMulaiFinalisasi = Date.now()
  // Unduh hasil budget sendiri seperti dracin c5e2cac: timeout 15 detik
  // membunuh file 15 detik yang sehat saat lane lain ikut unduh.
  // Maks 3 percobaan 45 detik bergantian URL hasil <-> endpoint sesi,
  // total unduh <=120 detik; cleaning+simpan tetap dibatasi race 60
  // detik di finalizeCompletedJob (clock-nya mulai sesudah unduh di
  // pemanggil? tidak — race membungkus fungsi ini, jadi unduh lambat
  // tetap terminal di 60 detik total finalisasi, bukan menggantung).
  let buffer: Buffer | null = null
  let mimeType = 'video/mp4'
  let galatUnduh: unknown = new Error('unduhan upstream tidak tersedia')
  const sumberUrl: Array<() => Promise<string>> = status.resultUrl
    ? [async () => status.resultUrl!, () => adapter.downloadResult(row.provider_job_id, session.id), async () => status.resultUrl!]
    : [() => adapter.downloadResult(row.provider_job_id, session.id)]
  for (const ambilUrl of sumberUrl) {
    try {
      const sourceUrl = await ambilUrl()
      const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(45_000) })
      if (!response.ok) throw new NexabotAdapterError(`Unduh hasil HTTP ${response.status}`, { status: response.status })
      mimeType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() || 'video/mp4'
      buffer = await bacaBufferTerbatas(response)
      // Jangan terima buffer non-kosong apa pun: unduhan terpotong/bukan
      // MP4 harus jatuh ke sumber berikutnya (URL hasil <-> endpoint
      // sesi), bukan meledak di ffprobe cleaner (insiden job #2361).
      const contentLength = Number(response.headers.get('content-length')) || 0
      const ftyp = buffer.length >= 8 && buffer.subarray(4, 8).toString('latin1') === 'ftyp'
      const perluMp4 = mimeType.includes('mp4')
      if (buffer.length > 0 && (!contentLength || contentLength === buffer.length) && (!perluMp4 || ftyp)) break
      galatUnduh = new Error(`unduhan upstream tidak valid (bytes=${buffer.length} content-length=${contentLength || '-'} content-type=${mimeType} ftyp=${ftyp})`)
      buffer = null
    } catch (e) { galatUnduh = e }
  }
  if (!buffer) throw galatUnduh instanceof Error ? galatUnduh : new Error(String(galatUnduh))
  const msUnduh = Date.now() - tMulaiFinalisasi
  if (buffer.length === 0) throw new NexabotAdapterError('Hasil upstream kosong', { status: 502 })
  if (buffer.length > MAX_RESULT_BYTES) throw new NexabotAdapterError('Hasil upstream terlalu besar', { status: 413 })

  const ext = extForMime(mimeType)
  // Buffer dari ArrayBufferLike vs ArrayBuffer dibedakan tipe TS; runtime sama.
  let finalBuffer: Buffer = buffer
  let finalExt = ext
  let finalMime = mimeType
  // Hanya Omni Flash 1.2 yang ber-watermark (remover khusus Gemini);
  // model lain (Veo dll) bersih dari upstream, simpan langsung.
  // Member DAN admin sama: hasil Omni TIDAK BOLEH tersimpan ber-watermark.
  // Pembersih gagal/applied=false -> lempar error supaya finalisasi diulang
  // tick berikutnya (maks 3x lalu FAILED + notifikasi), bukan diam-diam
  // menyimpan video asli ber-watermark untuk diunduh member.
  if (jobOmniBerWatermark(row)) {
    // Satu lintasan cleaning saja (aturan terkunci logika menu).
    // Mengulang seluruh cleaning dari awal saat applied=false
    // menggandakan waktu finalisasi menit-menitan (job #2166);
    // kegagalan ditangani retry finalisasi tick berikut, maks 3x.
    const bersih = await cleanVideoIfVideo(buffer, mimeType, ext, { bergerak: true, geminiKhusus: true })
    console.log(`[nexabot-orchestrator] watermark job #${row.id}: ${bersih.via}${bersih.applied ? '' : ' (TIDAK dibersihkan)'}${bersih.reason ? ` — ${String(bersih.reason).slice(0, 160)}` : ''}`)
    if (!bersih.applied) {
      throw new NexabotAdapterError(`Pembersihan watermark belum berhasil (${bersih.reason || bersih.via})`, { status: 502 })
    }
    finalBuffer = bersih.buffer
    finalExt = 'mp4'
    finalMime = 'video/mp4'
  }

  const msBersih = Date.now() - tMulaiFinalisasi - msUnduh
  if (finalMime === 'video/mp4') finalBuffer = await faststartMp4(finalBuffer)
  // Simpan disk-dulu + R2 latar: hasil bisa diunduh seketika sesudah
  // bersih, upload R2 (2,9-8,4 dtk, kadang >15 dtk lalu jatuh ke disk
  // juga — job #2396 simpan 15,7 dtk) tidak menahan finalisasi.
  // Begitu R2 selesai, result_url diganti ke URL R2 (kunci sama);
  // admin dan member sama, jalur global.
  const stored = await storeMedia(finalBuffer, {
    ext: finalExt, mimeType: finalMime, latarBelakangR2: true,
    onR2Selesai: (cdnUrl, key) => {
      const hasil = db.prepare(
        "UPDATE nexabot_global_job SET result_url = ? WHERE id = ? AND result_url LIKE '%' || ?",
      ).run(cdnUrl, row.id, key)
      console.log(`[nexabot-orchestrator] job #${row.id} result_url -> R2 (${hasil.changes} baris)`)
    },
  })
  console.log(`[nexabot-orchestrator] timing finalisasi job #${row.id}: unduh=${msUnduh}ms bersih=${msBersih}ms simpan=${Date.now() - tMulaiFinalisasi - msUnduh - msBersih}ms total=${Date.now() - tMulaiFinalisasi}ms`)
  const base = (process.env.APP_URL || 'http://localhost:6000').replace(/\/+$/, '')
  return stored.cdnUrl || `${base}${DISK_FILE_BASE}/${stored.key}`
}


async function finalizeCompletedJob(
  row: any,
  session: { id: string },
  adapter: NexabotAdapter,
  status: JobStatus,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      finalizeCompletedJobDalam(row, session, adapter, status),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new NexabotAdapterError(`Finalisasi melewati batas ${FINALIZE_DEADLINE_MS / 1000} detik (unduh/bersihkan/simpan)`, { status: 502 })),
          FINALIZE_DEADLINE_MS,
        )
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Selesai-ganti seketika: begitu job terminal di upstream, lane/session
 * dilepas dan job antrean berikutnya langsung di-dispatch ke lane itu —
 * tidak menunggu tick 2 detik, poll job lain, apalagi finalisasi
 * (unduh + bersihkan watermark) job yang baru selesai. Fire-and-forget
 * supaya finalisasi hasil tidak tertahan submit berikutnya; claimNext
 * atomik menjaga dispatch bersamaan tidak mengambil job yang sama.
 */
function lepasLaneLaluDispatch(jobId: number, providerJobId?: string | null): void {
  releaseJobLock(jobId)
  if (providerJobId) {
    finishLaneByJobId(providerJobId)
    markNexabotJobFinished(providerJobId)
  }
  void dispatchTick().catch((e) => console.error('[nexabot-orchestrator] dispatch seketika:', e))
}

/** Jeda antar percobaan finalisasi di dalam antrean (bukan di poll). */
const FINALIZE_RETRY_DELAY_MS = 5_000

/**
 * Satu tugas finalisasi utuh untuk antrean terpisah: unduh/bersihkan/
 * simpan dengan retry terbatas di dalam tugas ini sendiri. Dulu retry
 * bergantung pada poll berikutnya mendeteksi ulang job yang sama —
 * itu yang memaksa finalisasi tinggal di dalam loop poll. Sekarang
 * poll bebas; job yang sedang difinalisasi tidak dipoll lagi
 * (upstream_done_at terisi) dan kegagalan sesaat diulang di sini.
 */
async function tugasFinalisasi(
  row: any,
  session: { id: string },
  adapter: NexabotAdapter,
  status: JobStatus,
  upstreamDoneAt: number,
): Promise<void> {
  for (;;) {
    try {
      const url = await finalizeCompletedJob(row, session, adapter, status)
      finalizeAttempts.delete(row.id)
      markState(row.id, 'COMPLETED', { resultUrl: url })
      notify(Number(row.user_id), 'success', 'Generate selesai — jangan generate ulang', `Job #${row.id} (${row.model}) sudah selesai dan hasilnya tersimpan, siap diunduh. Generate ulang job yang sama akan memotong saldo/kredit lagi.`)
      // Notifikasi Telegram "GENERATE BERHASIL" — jalur yang sama dengan
      // relay save lama. Gagal di sini tidak boleh menggagalkan hasil.
      try {
        const u = row.charge_usage_id
          ? db.prepare('SELECT id, cost FROM nexabot_usage WHERE id = ?').get(row.charge_usage_id) as { id: number; cost: number } | undefined
          : undefined
        alertGenerateBerhasil({
          userId: Number(row.user_id),
          trxId: u ? `AM-${u.id}` : `AM-${String(row.provider_job_id).slice(0, 8).toUpperCase()}`,
          model: /veo/i.test(row.model) ? 'Veo (ARKX Nxbot)' : 'Omni Flash (ARKX Nxbot)',
          hargaLabel: u ? (u.cost > 0 ? `Rp ${u.cost.toLocaleString('id-ID')}` : 'Paket Unlimited (Rp0)') : 'Sesuai saldo/paket',
        })
      } catch { /* notifikasi tidak boleh menggagalkan hasil */ }
      return
    } catch (e: any) {
      // Gagal unduh/bersihkan/simpan: ulangi di dalam antrean ini,
      // jangan kehilangan hasil. Setelah beberapa percobaan atau
      // jendela retry lewat, laporkan gagal terminal yang jujur.
      const attempt = (finalizeAttempts.get(row.id) || 0) + 1
      finalizeAttempts.set(row.id, attempt)
      const umurFinalisasiMs = Date.now() - upstreamDoneAt
      if (attempt >= MAX_FINALIZE_ATTEMPTS || umurFinalisasiMs > FINALIZE_RETRY_WINDOW_MS) {
        finalizeAttempts.delete(row.id)
        markState(row.id, 'FAILED', { errorMessage: `Hasil gagal disimpan (${String(e?.message || e).slice(0, 120)})` })
        notifyAdmin('Hasil Nexabot gagal disimpan', `Job #${row.id} selesai di upstream tapi gagal diunduh/disimpan ${attempt}×.`)
        notify(
          Number(row.user_id),
          'warning',
          'Hasil generate belum bisa disimpan — jangan generate ulang',
          `Job #${row.id} (${row.model}) sebenarnya sudah selesai diproses, tapi hasilnya gagal diunduh/disimpan server. ` +
            'Jangan generate ulang (saldo/kredit akan terpotong lagi) — hubungi admin untuk mengambilkan hasil job ini.',
        )
        return
      }
      console.warn(`[nexabot-orchestrator] finalisasi job #${row.id} gagal (percobaan ${attempt}), ulangi di antrean:`, e?.message || e)
      await new Promise((resolve) => setTimeout(resolve, FINALIZE_RETRY_DELAY_MS * attempt))
    }
  }
}

/**
 * Titipkan finalisasi job yang baru terdeteksi selesai ke antrean
 * terpisah (semaphore global maks 3). Poll tidak menunggu ini.
 * Mengembalikan false bila job yang sama sudah antre/berjalan.
 */
export function titipFinalisasi(
  row: any,
  session: { id: string },
  adapter: NexabotAdapter,
  status: JobStatus,
  upstreamDoneAt: number,
): boolean {
  return antreanFinalisasiNexabot.titip(row.id, () => tugasFinalisasi(row, session, adapter, status, upstreamDoneAt))
}

/**
 * Pulihkan finalisasi tertinggal: job PROCESSING yang upstream-nya
 * sudah selesai (upstream_done_at terisi) tapi tidak ada di antrean
 * proses ini — sisa worker yang restart di tengah finalisasi. Tanpa
 * ini job seperti itu tidak pernah dipoll lagi (poll melewati
 * upstream_done_at) dan menggantung selamanya. Hasil diambil lewat
 * endpoint sesi (adapter.downloadResult), sama seperti fallback unduh
 * biasa. Job yang sudah antre/berjalan dilewati antrean (dedupe).
 */
export function pulihkanFinalisasiTertinggal(): number {
  const rows = db.prepare(
    `SELECT * FROM nexabot_global_job
     WHERE queue_status = 'PROCESSING' AND upstream_done_at IS NOT NULL
     ORDER BY id ASC LIMIT ?`,
  ).all(MAX_POLL_PER_TICK) as any[]
  let dititip = 0
  for (const row of rows) {
    if (antreanFinalisasiNexabot.punya(row.id)) continue
    const session = row.session_id ? getSession(row.session_id) : null
    if (!session) continue // session hilang: jangan tebak jalur unduh
    const adapter = session.authenticationType === 'cookie' ? browserAdapter : apiAdapter
    const status: JobStatus = { state: 'completed' }
    if (titipFinalisasi(row, session, adapter, status, Number(row.upstream_done_at))) dititip++
  }
  if (dititip > 0) console.warn(`[nexabot-orchestrator] ${dititip} finalisasi tertinggal dititipkan ulang ke antrean`)
  return dititip
}

export { antreanFinalisasiNexabot }

async function doPollInFlightJobs(): Promise<number> {
  // Job yang upstream-nya sudah selesai (upstream_done_at terisi) TIDAK
  // dipoll lagi: finalisasinya hidup di antrean terpisah
  // (nexabotFinalizeQueue). Dulu job seperti itu tetap masuk daftar
  // poll dan finalisasinya di-await di sini, sehingga satu finalisasi
  // 2-10 menit menahan deteksi terminal semua lane lain (rantai
  // pollInFlight) dan menghabiskan slot LIMIT poll.
  const rows = db.prepare(
    `SELECT * FROM nexabot_global_job
     WHERE queue_status IN ('SUBMITTING', 'PROCESSING')
       AND upstream_done_at IS NULL
     ORDER BY id ASC LIMIT ?`,
  ).all(MAX_POLL_PER_TICK) as any[]

  let finished = 0
  // Poll tiap lane paralel: poll satu job yang lambat (timeout 25s)
  // tidak boleh menahan deteksi terminal lane lain — itu yang membuat
  // lane selesai tapi job berikutnya idle. Finalisasi tidak lagi
  // dikerjakan di loop ini sama sekali.
  await Promise.all(rows.map(async (row) => {
    // Submit yang terputus tanpa provider_job_id: jangan submit ulang buta.
    if (row.queue_status === 'SUBMITTING' && !row.provider_job_id) {
      if (Date.now() - Number(row.started_at || 0) < SUBMITTING_STALE_MS) return
      markState(row.id, 'FAILED', {
        errorMessage: 'Submit terputus saat worker berhenti — status upstream ambigu, periksa manual sebelum refund.',
      })
      lepasLaneLaluDispatch(row.id, row.provider_job_id)
      notify(
        Number(row.user_id),
        'warning',
        'Generate terhenti — jangan generate ulang dulu',
        `Job #${row.id} (${row.model}) terputus saat pengiriman dan statusnya belum pasti. ` +
          'Jangan generate ulang dulu supaya saldo/kredit tidak terpotong dua kali; admin akan memeriksa dan mengembalikan saldo bila job tidak jalan.',
      )
      finished++
      return
    }

    const session = row.session_id ? getSession(row.session_id) : null
    if (!session) {
      // Session hilang dari konfigurasi: hentikan dengan jelas, jangan pindah.
      markState(row.id, 'FAILED', { errorMessage: 'Session pencatat job tidak ditemukan' })
      lepasLaneLaluDispatch(row.id, row.provider_job_id)
      notify(
        Number(row.user_id),
        'error',
        'Generate gagal',
        `Job #${row.id} (${row.model}) tidak bisa dilanjutkan server. ` +
          'Cek saldo/refund sebelum generate ulang supaya tidak terpotong dua kali; hubungi admin bila saldo tidak kembali.',
      )
      finished++
      return
    }

    const adapter = session.authenticationType === 'cookie' ? browserAdapter : apiAdapter
    const laneKey = laneKeyForCredential(session.authenticationType, session.secret, session.apiKey)
    try {
      const status = await adapter.pollStatus(row.provider_job_id, session.id)
      // Job masih hidup → lane tetap dipegang (relay proses api tidak boleh
      // menyela). Heartbeat DB di-throttle; baris yang hilang (restart /
      // clear admin) diklaim ulang bila lane bebas.
      if (laneKey) ensureLaneRunning(laneKey, row.provider_job_id, { ownerKind: 'orchestrator' })
      else heartbeatLaneByJobId(row.provider_job_id)
      touchNexabotJob(row.provider_job_id)
      const held = lockForJob(row.id)
      if (held?.lockToken) renewSessionLock(held.sessionId, held.lockToken, NEXABOT_ADAPTER_TIMEOUTS.poll + 60_000)

      if (status.state === 'completed') {
        // Tandai upstream selesai SEBELUM finalisasi: counter aktif admin
        // dan keadilan antrean tidak boleh menghitung job finalisasi
        // (unduh/watermark menit-an) sebagai job upstream yang berjalan,
        // apalagi lane-nya sudah diisi job berikutnya (activeJobs 2-3
        // per session adalah gejala counter ini, bukan render dobel).
        const upstreamDoneAt = Number(row.upstream_done_at) || Date.now()
        if (!row.upstream_done_at) markState(row.id, 'PROCESSING', { upstreamDoneAt })
        // Sukses upstream tercatat di session: kartu admin tidak lagi
        // menampilkan error lama sebagai keadaan sekarang.
        try { markSessionSuccess(session.id) } catch { /* observability tidak boleh menggagalkan hasil */ }
        // Upstream sudah selesai: akun bebas SEKARANG. Lepas lane + dispatch
        // job berikutnya sebelum finalisasi (unduh/watermark bisa menit-an);
        // hasil job ini tetap bisa diunduh lewat session yang sama walau
        // session itu sudah menjalankan job berikutnya.
        lepasLaneLaluDispatch(row.id, row.provider_job_id)
        // Finalisasi dititipkan ke antrean terpisah (semaphore global
        // maks 3) dan TIDAK di-await di sini: poll tick ini selesai
        // sekarang, tick berikutnya bebas mendeteksi job lane lain
        // yang terminal walau finalisasi ini berjalan menit-menitan.
        titipFinalisasi(row, session, adapter, status, upstreamDoneAt)
        finished++
      } else if (status.state === 'failed') {
        // Kuota session ini habis: tandai supaya job berikutnya langsung
        // pindah lane sehat, bukan menembak session kosong yang sama.
        if (isNexabotStockEmptyText(String(status.error || ''))) {
          try { setHealth(session.id, 'UNHEALTHY', 'NO_CREDIT') } catch { /* abaikan */ }
          console.warn(`[nexabot-orchestrator] job #${row.id} gagal kuota di session ${session.id}: ${String(status.error).slice(0, 120)}`)
        }
        // Gagal terminal terverifikasi poll server: refund otomatis walau
        // tiket sudah consumed (job memang lahir, tapi tidak menghasilkan
        // video). Idempoten lewat status usage 'used' sekali.
        const refund = row.charge_usage_id ? refundNexabotUsageId(Number(row.charge_usage_id)) : null
        markState(row.id, 'FAILED', { errorMessage: status.error || 'Upstream melaporkan job gagal' })
        lepasLaneLaluDispatch(row.id, row.provider_job_id)
        notify(
          Number(row.user_id),
          'error',
          'Generate gagal',
          `Job #${row.id} (${row.model}) gagal diproses.` +
            (refund?.refunded
              ? ' Saldo sudah dikembalikan otomatis — aman generate lagi bila masih dibutuhkan.'
              : ' Cek saldo/refund sebelum generate ulang supaya tidak terpotong dua kali; hubungi admin bila saldo tidak kembali.'),
        )
        finished++
      } else if (Date.now() - Number(row.started_at || 0) > PROCESSING_MAX_AGE_MS) {
        // Provider tidak terminal dalam 10 menit: hampir pasti antre
        // kuota upstream. Terminal + refund sekarang, lane bebas —
        // bukan menggantung 45 menit (insiden #2187/#2189).
        const refundTimeout = row.charge_usage_id ? refundNexabotUsageId(Number(row.charge_usage_id)) : null
        markState(row.id, 'FAILED', { errorMessage: 'Render provider melewati batas 10 menit (kemungkinan antre kuota upstream) — saldo dikembalikan, silakan generate lagi.' })
        lepasLaneLaluDispatch(row.id, row.provider_job_id)
        notifyAdmin('Job Nexabot timeout', `Job #${row.id} (${row.model}) tidak terminal dalam 10 menit di session ${session.id}. Diterminalkan + refund otomatis.`)
        notify(
          Number(row.user_id),
          'error',
          'Generate gagal — saldo dikembalikan',
          `Job #${row.id} (${row.model}) tidak selesai dalam 10 menit di provider (kemungkinan antre kuota). ` +
            (refundTimeout?.refunded ? 'Saldo sudah dikembalikan otomatis — aman generate lagi.' : 'Cek saldo sebelum generate ulang.'),
        )
        finished++
      }
      // pending/processing: biarkan lock dipegang sampai terminal.
    } catch (error) {
      const err = error as NexabotAdapterError
      if (err?.status === 401 || err?.status === 403) {
        setHealth(session.id, 'UNHEALTHY', 'AUTH_FAILURE')
      }
      // Poll yang selalu error tidak boleh membuat job PROCESSING nyangkut
      // selamanya memblokir lane (activeJobs menumpuk, snapshot tidak
      // berubah): melewati batas umur yang sama, job diterminalkan dan
      // lane dilepas untuk job berikutnya. Tidak refund otomatis.
      if (Date.now() - Number(row.started_at || 0) > PROCESSING_MAX_AGE_MS) {
        if (row.charge_usage_id) refundNexabotUsageId(Number(row.charge_usage_id))
        markState(row.id, 'FAILED', { errorMessage: 'Render provider melewati batas 10 menit dan polling terus gagal — saldo dikembalikan, silakan generate lagi.' })
        lepasLaneLaluDispatch(row.id, row.provider_job_id)
        notifyAdmin('Job Nexabot timeout', `Job #${row.id} (${row.model}) tidak terminal dalam 10 menit dan polling gagal. Diterminalkan + refund otomatis.`)
        finished++
      }
      // Gangguan sementara lain (timeout/5xx/429) tidak mengubah status job.
    }
  }))
  return finished
}

// Satu rantai poll: tick berikutnya menunggu yang sekarang, supaya job yang
// sama tidak diproses dua kali saat poll butuh lebih dari 2 detik.
let pollInFlight: Promise<number> | null = null

export function pollInFlightJobs(): Promise<number> {
  if (pollInFlight) return pollInFlight
  pollInFlight = doPollInFlightJobs()
    .then((finished) => {
      try { expireStaleQueuedJobs() } catch (e) { console.error('[nexabot-orchestrator] expire:', e) }
      return finished
    })
    .finally(() => { pollInFlight = null })
  return pollInFlight
}

export async function drainTick(deps = { pollInFlightJobs }): Promise<number> {
  return deps.pollInFlightJobs()
}

/** Loop produksi. Mengembalikan fungsi berhenti untuk shutdown/test. */
export function startNexabotOrchestrator(): () => void {
  // Pulihkan sisa worker sebelumnya sebelum menerima job baru.
  try { recoverOrphanedJobs() } catch (e) { console.error('[nexabot-orchestrator] recovery:', e) }
  // Finalisasi yang terputus restart dititipkan ulang ke antrean
  // terpisah; poll tidak lagi menyentuh job upstream_done_at.
  try { pulihkanFinalisasiTertinggal() } catch (e) { console.error('[nexabot-orchestrator] recovery finalisasi:', e) }

  let dispatching = false
  const dispatchTimer = setInterval(async () => {
    if (dispatching) return
    dispatching = true
    try { await dispatchTick() } catch (e) { console.error('[nexabot-orchestrator] dispatch:', e) } finally { dispatching = false }
  }, 2_000)

  const drainTimer = setInterval(() => {
    // Auto-rotate: begitu satu pool selesai, job tertua di antrean langsung
    // dikirim ke pool yang baru kosong tanpa menunggu tick berikutnya.
    // Poll 1 detik (dari 2): job candi #2393 total 63,5 dtk =
    // antre 0,9 + upstream 46,2 + finalisasi 16,5; deteksi terminal
    // yang lebih rapat memangkas rata-rata ~0,5 dtk lag poll tanpa
    // membebani upstream (maks 6 lane = 6 poll/dtk, pollInFlight
    // tetap satu rantai sehingga tidak pernah tumpang tindih).
    void drainTick()
      .then((finished) => (finished > 0 ? dispatchTick() : 0))
      .catch((e) => console.error('[nexabot-orchestrator] drain:', e))
  }, 1_000)

  const healthTimer = setInterval(() => {
    if (!orchestratorEnabled()) return
    try { recoverOrphanedJobs() } catch (e) { console.error('[nexabot-orchestrator] recovery:', e) }
    // Jaring pengaman finalisasi tertinggal (mis. tugas antrean hilang
    // karena restart sebagian): dedupe antrean membuat ini idempoten.
    try { pulihkanFinalisasiTertinggal() } catch (e) { console.error('[nexabot-orchestrator] recovery finalisasi:', e) }
    void runHealthChecks().catch((e) => console.error('[nexabot-orchestrator] health:', e))
  }, 60_000)

  for (const timer of [dispatchTimer, drainTimer, healthTimer]) timer.unref()
  return () => {
    clearInterval(dispatchTimer)
    clearInterval(drainTimer)
    clearInterval(healthTimer)
  }
}

export type { GlobalJob }
