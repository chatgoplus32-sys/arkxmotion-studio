// ─── Pemisahan worker latar dari proses API ─────────────────────────────────
// Insiden 27 Des 2026: /api/health/live lokal 3,45 detik (biasanya 0,003)
// dan publik timeout, PM2 tidak restart — event loop API terblokir worker
// latar di proses yang sama. Perbaikan: peran proses api/worker/all,
// entrypoint server/worker.ts, app PM2 kedua arkxmotion-worker, dan deploy
// yang menyalakan keduanya. Test ini menjaga kontrak itu tidak lepas lagi:
// mode api tidak boleh memulai worker berat, mode worker harus memulainya,
// dan poller pembayaran/lisensi/backup tetap di API.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { processRole, runsWorkers, runsApi } from '../server/lib/processRole'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')

function baca(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

/** Baris kode saja — komentar dibuang supaya penjaga tidak cocok dengan
 *  kalimat penjelas yang menyebut pola lamanya. */
function kode(rel: string): string {
  return baca(rel)
    .split('\n')
    .filter((l) => {
      const t = l.trim()
      return !t.startsWith('#') && !t.startsWith('//')
    })
    .join('\n')
}

test('peran proses: default all, api/worker eksplisit, nilai ngawur jatuh ke all', () => {
  assert.equal(processRole({}), 'all')
  assert.equal(processRole({ ARKX_PROCESS_ROLE: 'api' }), 'api')
  assert.equal(processRole({ ARKX_PROCESS_ROLE: 'worker' }), 'worker')
  assert.equal(processRole({ ARKX_PROCESS_ROLE: 'all' }), 'all')
  assert.equal(processRole({ ARKX_PROCESS_ROLE: ' API ' }), 'api')
  assert.equal(processRole({ ARKX_PROCESS_ROLE: 'ngawur' }), 'all')
})

test('mode api tidak menjalankan worker, mode worker/all menjalankannya', () => {
  assert.equal(runsWorkers({ ARKX_PROCESS_ROLE: 'api' }), false)
  assert.equal(runsWorkers({ ARKX_PROCESS_ROLE: 'worker' }), true)
  assert.equal(runsWorkers({}), true)
  assert.equal(runsApi({ ARKX_PROCESS_ROLE: 'worker' }), false)
  assert.equal(runsApi({ ARKX_PROCESS_ROLE: 'api' }), true)
})

test('server/index.ts: worker berat hanya lewat gerbang runsWorkers', () => {
  const idx = kode('server/index.ts')
  assert.match(idx, /if \(runsWorkers\(\)\) \{\s*startBackgroundWorkers\(\)/)
  // Start worker berat tidak boleh kembali dipanggil langsung dari API.
  for (const fn of [
    'startQueueWorker(',
    'startNexabotOrchestrator(',
    'startMaamScheduler(',
    'startAffiliateBulkWorker(',
    'startAnimasiWorker(',
    'startSocialPostingWorker(',
    'pulihkanShortsJobs(',
    'startStuckChargeSweeper(',
    'refreshStaleKieTokens(',
    'pruneOldUploads(',
  ]) {
    assert.ok(!idx.includes(fn), `${fn} kembali dipanggil langsung di server/index.ts — harus lewat startBackgroundWorkers`)
  }
})

test('server/index.ts: poller pembayaran/lisensi/backup/klaim tetap di API', () => {
  const idx = kode('server/index.ts')
  for (const fn of [
    'startPaymentEmailWatcher()',
    'startVelianpayPoller()',
    'startPaygatemeLicensePoller()',
    'startRunningHubDailyClaimScheduler()',
    'backupOnStartup()',
    'startBackupScheduler()',
  ]) {
    assert.ok(idx.includes(fn), `${fn} hilang dari proses API`)
  }
})

test('backgroundWorkers memulai semua worker berat yang dipindah', () => {
  const bg = kode('server/lib/backgroundWorkers.ts')
  for (const fn of [
    'startQueueWorker()',
    'startNexabotOrchestrator()',
    'startMaamScheduler()',
    'startAffiliateBulkWorker()',
    'startAnimasiWorker()',
    'startSocialPostingWorker()',
    'pulihkanShortsJobs()',
    'kickQueuedShortsJobs()',
    'startStuckChargeSweeper()',
    'refreshStaleKieTokens(',
    'pruneOldUploads(',
  ]) {
    assert.ok(bg.includes(fn), `${fn} tidak dimulai backgroundWorkers`)
  }
})

test('server/worker.ts: entrypoint worker tanpa HTTP, heartbeat menahan proses', () => {
  const w = kode('server/worker.ts')
  assert.match(w, /startBackgroundWorkers\(\)/)
  assert.ok(!w.includes('.listen('), 'proses worker tidak boleh melayani HTTP')
  // Timer worker hampir semua .unref(); tanpa heartbeat ber-ref proses
  // langsung keluar sesudah boot.
  assert.match(w, /setInterval\(\(\) => \{\}, 60_000\)/)
  assert.match(w, /role === 'api'/, 'entrypoint worker harus menolak peran api')
})

test('ecosystem: dua app dengan peran benar', () => {
  const require = createRequire(import.meta.url)
  const eco = require(path.join(ROOT, 'ecosystem.config.cjs')) as {
    apps: Array<{ name: string; args: string; env: Record<string, unknown> }>
  }
  assert.equal(eco.apps.length, 2)
  const api = eco.apps.find((a) => a.name === 'arkxmotion')
  const worker = eco.apps.find((a) => a.name === 'arkxmotion-worker')
  assert.ok(api, 'app arkxmotion hilang')
  assert.ok(worker, 'app arkxmotion-worker hilang')
  assert.equal(api.args, 'server/index.ts')
  assert.equal(api.env.ARKX_PROCESS_ROLE, 'api')
  assert.equal(api.env.PORT, 6000)
  assert.equal(api.env.NODE_ENV, 'production')
  assert.equal(worker.args, 'server/worker.ts')
  assert.equal(worker.env.ARKX_PROCESS_ROLE, 'worker')
  assert.equal(worker.env.NODE_ENV, 'production')
  assert.equal(worker.env.PORT, undefined, 'worker tidak boleh mengikat port HTTP')
})

test('deploy-webhook: restart kedua proses dengan env peran, start bila belum ada', () => {
  const sh = kode('scripts/deploy-webhook.sh')
  assert.match(sh, /ARKX_PROCESS_ROLE=api[\s\S]*?pm2 restart arkxmotion --update-env/)
  assert.match(sh, /ARKX_PROCESS_ROLE=worker[\s\S]*?pm2 restart arkxmotion-worker --update-env/)
  assert.ok(sh.includes('pm2 start ecosystem.config.cjs --only arkxmotion'), 'fallback start API hilang')
  assert.ok(sh.includes('pm2 start ecosystem.config.cjs --only arkxmotion-worker'), 'worker pertama kali harus bisa di-start dari ecosystem')
  // Rollback ke ecosystem lama (tanpa worker) tidak boleh gagal/crash-loop.
  assert.match(sh, /grep -q 'arkxmotion-worker' ecosystem\.config\.cjs/)
  assert.match(sh, /pm2 delete arkxmotion-worker/)
  assert.match(sh, /pm2 pid arkxmotion-worker/, 'deploy harus membuktikan worker hidup, bukan hanya API sehat')
})

test('route bulk affiliate dan shorts tidak menendang worker di peran api', () => {
  const aff = kode('server/routes/affiliateAuto.ts')
  assert.match(aff, /if \(runsWorkers\(\)\) jalankanBulkRun\(run\.id\)/)
  const shorts = kode('server/routes/shorts.ts')
  assert.match(shorts, /if \(runsWorkers\(\)\) kickShortsJob\(jobId\)/)
})

test('health/live melaporkan role proses yang menjawab', () => {
  const idx = kode('server/index.ts')
  assert.match(idx, /"\/api\/health\/live"[\s\S]*?role: processRole\(\)/)
})
