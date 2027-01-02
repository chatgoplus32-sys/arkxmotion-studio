/**
 * Semua worker latar berat ARKXMOTION, dimulai dari SATU tempat.
 *
 * Di produksi fungsi ini hanya dipanggil proses worker
 * (server/worker.ts, peran 'worker'); proses API (peran 'api') tidak
 * memanggilnya sama sekali, jadi antrean generasi/bulk/animasi/shorts,
 * orchestrator, retention sinkron, dan sweeper tidak lagi memblokir
 * event loop yang melayani /api/health/live dan login.
 *
 * Di dev (peran default 'all') server/index.ts tetap memanggilnya,
 * sehingga perilaku satu-proses lama tidak berubah.
 *
 * Keamanan antarproses: SQLite sudah WAL + busy_timeout 5 detik
 * (server/db.ts) dan worker di bawah mengklaim pekerjaan lewat UPDATE
 * bersyarat/status DB (queueWorker, animasi, socialPosting) atau hanya
 * berjalan di satu proses worker ini (affiliate bulk, MAAM scheduler,
 * shorts). Route yang dulu menendang worker di proses API kini digerbang
 * runsWorkers() dan worker mengambil pekerjaan lewat tick/poll DB.
 *
 * Yang SENGAJA tidak dipindah ke sini (tetap di proses API):
 *  - backup startup + scheduler R2: statusnya in-memory dan dibaca
 *    /api/backup/status + gerbang deploy.
 *  - klaim harian RunningHub: progresnya in-memory untuk panel admin.
 *  - watcher email pembayaran, poller PayGateMe, poller lisensi:
 *    ringan, kritis uang/lisensi, dan harus hidup selama API hidup.
 */
import { startQueueWorker } from './queueWorker.js'
import { startProviderJobWatcher } from './providerJobWatcher.js'
import { startNexabotOrchestrator } from './nexabotOrchestratorWorker.js'
import { pulihkanShortsJobs, kickQueuedShortsJobs } from './shortsWorker.js'
import { startAffiliateBulkWorker } from './affiliateBulkWorker.js'
import { startAnimasiWorker } from './animasiWorker.js'
import { startSocialPostingWorker } from './socialPosting.js'
import { startStuckChargeSweeper } from './stuckChargeSweeper.js'
import { startMaamScheduler } from './maamScheduler.js'
import { refreshStaleKieTokens, kiePoolRetireLowCredit } from './kiePool.js'
import { alertError } from './alerts.js'
import { startUniverseAiPriceSyncWorker } from './universeaiPriceSync.js'
import {
  UPLOAD_DIR,
  UPLOAD_RETENTION_DAYS,
  WATERMARK_CLEANED_DIR,
  pruneOldUploads,
  freeDiskBytes,
  diskSpace,
  mediaStorageMode,
} from './mediaStorage.js'

let started = false

export function startBackgroundWorkers(): void {
  if (started) return
  started = true

  // Retention hasil generate di disk. Tanpa R2, uploads/ tumbuh ~1,5 GB/hari;
  // kalau disk penuh, nginx gagal men-buffer body besar dan membalas halaman
  // HTML sehingga frontend hanya melihat "Unexpected token '<'". Jalankan
  // sekali saat start lalu tiap 6 jam. pruneOldUploads sinkron memindai
  // filesystem — justru jenis pekerjaan yang tidak boleh di proses API.
  if (UPLOAD_RETENTION_DAYS > 0) {
    const jalankanRetention = () => {
      const hasil = pruneOldUploads(UPLOAD_RETENTION_DAYS, [WATERMARK_CLEANED_DIR])
      // Peringatan dini disk hampir penuh (R2 belum terpasang = uploads lokal).
      // Di bawah 15% bebas, hasil generate mulai gagal disimpan.
      const ruang = diskSpace(UPLOAD_DIR)
      if (ruang && ruang.ratio < 0.15) {
        alertError('Disk VPS hampir penuh', {
          bebas: `${Math.round(ruang.freeBytes / 1048576)}MB (${(ruang.ratio * 100).toFixed(1)}%)`,
          total: `${Math.round(ruang.totalBytes / 1073741824)}GB`,
          mode: mediaStorageMode().backend,
        })
      }
      if (hasil.deleted || hasil.failed) {
        console.log(
          `[retention] hapus ${hasil.deleted} file > ${UPLOAD_RETENTION_DAYS} hari ` +
            `(${(hasil.bytes / 1073741824).toFixed(2)} GB)${hasil.failed ? `, ${hasil.failed} gagal` : ''} ` +
            `dari uploads/ + data/watermark_cleaned; ` +
            `sisa disk ${Math.round((freeDiskBytes() ?? 0) / 1048576)}MB`,
        )
      }
    }
    jalankanRetention()
    setInterval(jalankanRetention, 6 * 60 * 60 * 1000).unref()
  }

  // Sinkronisasi harga ARKX Studio dari API UniverseAI (15 menit).
  // No-op selama UNIVERSEAI_PRICE_SYNC_MODE=off (default).
  startUniverseAiPriceSyncWorker()

  // Token pool Kie yang kehabisan kredit diprobe berkala (maks 2 tiap 10
  // menit): begitu operator top up, token otomatis aktif lagi tanpa
  // menekan "Cek".
  setInterval(() => {
    void refreshStaleKieTokens(2).then(() => kiePoolRetireLowCredit())
  }, 10 * 60 * 1000).unref()

  // Sweeper tiket charge ARKX SV labs/RunningHub yang macet (P1-1): refund
  // saldo yang hangus karena tab ditutup di tengah generate.
  startStuckChargeSweeper()

  // Worker antrean generasi (ARKX Nxbot/ARKX PSbot): mem-poll job berkunci
  // server dan membuat notifikasi saat job selesai/gagal. Default aktif di
  // production; dimatikan dengan QUEUE_WORKER=0. Job berkunci pribadi TIDAK
  // dipoll worker (kuncinya hanya ada di browser) — statusnya dilanjutkan
  // alur resume klien.
  startQueueWorker()
  // Watcher generik Seavi/Kie: semai job berkunci server dari
  // provider_job_owner ke antrean di atas, supaya tab yang ditutup tetap
  // difinalisasi/dinotifikasi/direfund server (providerJobWatcher.ts).
  startProviderJobWatcher()
  // Orchestrator empat session Nexabot. Default mati
  // (NEXABOT_ORCHESTRATOR_ENABLED); job yang sudah berjalan tetap
  // dituntaskan saat flag dimatikan.
  startNexabotOrchestrator()
  startMaamScheduler()

  // Worker antrean bulk Affiliate Automation: memproses run `running`/
  // `stopping` di server (bukan browser) dan melanjutkan run yang
  // tertinggal setelah restart. Tanpa gerbang env — run yang tertinggal
  // harus dilanjutkan di semua environment. Route bulk-start di proses API
  // tidak lagi menendang loop ini; tick worker (30 detik) mengambilnya.
  startAffiliateBulkWorker()
  startAnimasiWorker()
  startSocialPostingWorker()

  // Shorts: pulihkan job lama saat boot, lalu poll job `queued` berkala.
  // Route buat-job di proses API tidak lagi menendang prosesnya; poll ini
  // yang mengambilnya (maks ~10 detik sesudah job dibuat).
  pulihkanShortsJobs()
  setInterval(() => {
    try {
      kickQueuedShortsJobs()
    } catch (e) {
      console.warn('[shorts] poll antrean gagal:', e)
    }
  }, 10_000).unref()

  console.log('[worker] worker latar aktif di proses ini')
}
