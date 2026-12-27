// Harus impor PALING AWAL: memuat .env sebelum modul lain mana pun
// dievaluasi (sama seperti server/index.ts, lihat server/env.ts).
import './env.js'

/**
 * Entrypoint proses worker latar ARKXMOTION (PM2: arkxmotion-worker).
 *
 * Proses ini TIDAK melayani HTTP. Ia menjalankan worker berat yang dulu
 * hidup di proses API dan memblokir event loop /api/health/live + login
 * (insiden 27 Des 2026: health lokal 3,45 detik, publik timeout).
 * API produksi berjalan sebagai proses terpisah dengan
 * ARKX_PROCESS_ROLE=api; proses ini ARKX_PROCESS_ROLE=worker.
 */
import { processRole, startEventLoopLagMonitor } from './lib/processRole.js'
import { startBackgroundWorkers } from './lib/backgroundWorkers.js'

const role = processRole()
if (role === 'api') {
  // Salah konfigurasi yang jelas: entrypoint worker dengan peran api tidak
  // akan menjalankan apa pun. Gagal keras supaya terlihat di log PM2,
  // bukan diam-diam tidak ada worker yang jalan.
  console.error('[worker] ARKX_PROCESS_ROLE=api di entrypoint worker — periksa ecosystem.config.cjs')
  process.exit(1)
}

process.on('unhandledRejection', (reason) => {
  console.error('[worker] Unhandled rejection:', reason)
})
process.on('uncaughtException', (err) => {
  console.error('[worker] Uncaught exception:', err)
})
process.on('SIGTERM', () => {
  console.log('[worker] SIGTERM — berhenti')
  process.exit(0)
})
process.on('SIGINT', () => {
  console.log('[worker] SIGINT — berhenti')
  process.exit(0)
})

startEventLoopLagMonitor('worker')
startBackgroundWorkers()

// Hampir semua timer worker memakai .unref() (pola lama dari proses API,
// supaya tidak menahan proses HTTP). Tanpa timer ber-ref ini proses worker
// akan langsung keluar sesudah boot. Heartbeat ini yang menahannya hidup.
setInterval(() => {}, 60_000)

console.log(`[worker] proses worker latar berjalan (role=${role}, pid=${process.pid})`)
