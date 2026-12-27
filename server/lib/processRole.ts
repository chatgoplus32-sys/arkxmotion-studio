/**
 * Peran proses ARKXMOTION: API HTTP dan worker latar dipisah jadi dua proses
 * PM2 supaya pekerjaan berat (antrean generasi, bulk affiliate, animasi,
 * shorts, orchestrator Nexabot, retention, sweeper) tidak lagi memblokir
 * event loop yang melayani /api/health/live dan login.
 *
 * Bukti insiden 27 Des 2026: health lokal yang biasanya 0,003 detik menjadi
 * 3,45 detik dan health publik timeout, sementara PM2 tidak restart —
 * event loop proses API terblokir pekerjaan latar di proses yang sama.
 *
 * ARKX_PROCESS_ROLE:
 *  - 'api'    : hanya HTTP + poller ringan yang terikat request/status
 *               in-memory (pembayaran, lisensi, backup, klaim RunningHub).
 *  - 'worker' : hanya worker latar (server/worker.ts), tanpa HTTP.
 *  - 'all'    : keduanya dalam satu proses (perilaku lama).
 *
 * Default tanpa env adalah 'all' supaya dev dan deploy lama yang belum
 * mengenal variabel ini tetap menjalankan semuanya dalam satu proses.
 * Produksi menyetel peran eksplisit lewat ecosystem.config.cjs.
 */
export type ProcessRole = 'api' | 'worker' | 'all'

export function processRole(env: NodeJS.ProcessEnv = process.env): ProcessRole {
  const raw = String(env.ARKX_PROCESS_ROLE || '').trim().toLowerCase()
  if (raw === 'api' || raw === 'worker' || raw === 'all') return raw
  return 'all'
}

/** Proses ini boleh menjalankan worker latar berat. */
export function runsWorkers(env: NodeJS.ProcessEnv = process.env): boolean {
  return processRole(env) !== 'api'
}

/** Proses ini melayani HTTP. */
export function runsApi(env: NodeJS.ProcessEnv = process.env): boolean {
  return processRole(env) !== 'worker'
}

/**
 * Catat event-loop lag yang parah saja (drift timer > 1 detik), dibatasi
 * satu baris per menit supaya log tidak berisik. Ini bukti langsung bila
 * health/login melambat lagi: lag besar di proses api berarti masih ada
 * pekerjaan sinkron berat di jalur request; di proses worker itu wajar
 * sesekali dan tidak mengganggu API.
 */
export function startEventLoopLagMonitor(label: string): void {
  const INTERVAL_MS = 1_000
  const AMBANG_MS = 1_000
  let terakhir = Date.now()
  let logTerakhir = 0
  const timer = setInterval(() => {
    const kini = Date.now()
    const lag = kini - terakhir - INTERVAL_MS
    terakhir = kini
    if (lag > AMBANG_MS && kini - logTerakhir > 60_000) {
      logTerakhir = kini
      console.warn(`[event-loop:${label}] lag ${lag}ms — event loop terblokir pekerjaan sinkron`)
    }
  }, INTERVAL_MS)
  timer.unref()
}
