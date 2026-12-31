/**
 * Automatic SQLite backup to Cloudflare R2.
 *
 * Env vars:
 *   R2_ACCOUNT_ID      — Cloudflare account ID
 *   R2_ACCESS_KEY_ID   — R2 access key ID
 *   R2_SECRET_ACCESS_KEY — R2 secret access key
 *   R2_BUCKET_NAME     — R2 bucket name
 *   R2_PUBLIC_URL      — (optional) custom domain for public URLs
 *   BACKUP_INTERVAL_MS — jarak antar backup berkala (default: 6 jam)
 *   BACKUP_KEEP_LOCAL  — jumlah backup lokal yang disimpan (default: 7)
 *   BACKUP_KEEP_R2     — jumlah backup R2 yang disimpan (default: 30)
 *
 * Usage:
 *   import { startBackupScheduler, runBackupNow } from './lib/backupR2.js'
 *   startBackupScheduler()
 */

import fs from 'fs'
import crypto from 'crypto'
import path from 'path'
import { fileURLToPath } from 'url'
import db, { dbPath } from '../db.js'
import { appendBackupAudit, backupKeyValid, readPendingMarker, stagePendingRestore, validateSqliteFile, RESTORE_CONFIRMATION } from './pendingRestore.js'
import { execFile } from 'child_process'
import { countRows, hasBackupableData, getStartupBackupStatus } from '../backup.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// ── Config ────────────────────────────────────────────────────
// Dibaca saat modul dimuat, jadi .env WAJIB sudah termuat sebelum modul ini
// dievaluasi. Itu tugas server/env.ts, yang diimpor paling awal oleh index.ts —
// lihat test/envLoadOrder.test.ts. Tanpa itu nilai di bawah semuanya kosong, dan
// kredensial R2 yang sudah benar tinggal tidak terpakai.
const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || ''
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || ''
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || ''
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || ''
const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL || ''
const BACKUP_PREFIX = 'backups/database'
const MAX_LOCAL = Number(process.env.BACKUP_KEEP_LOCAL) || 7
const MAX_R2 = Number(process.env.BACKUP_KEEP_R2) || 30
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(path.dirname(dbPath), 'backups')

// ── Pengaturan jadwal & retensi (app_settings, env sebagai awal) ──────
export interface BackupSettings { intervalHours: number; keepLocal: number; keepR2: number }
export function getBackupSettings(): BackupSettings {
  const baca = (key: string, envVal: number, min: number, max: number) => {
    try {
      const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as any
      const v = Number(row?.value)
      if (Number.isFinite(v) && v >= min && v <= max) return Math.floor(v)
    } catch { /* tabel belum ada saat boot awal */ }
    return Math.min(max, Math.max(min, Math.floor(envVal) || min))
  }
  return {
    intervalHours: baca('backup_interval_hours', (Number(process.env.BACKUP_INTERVAL_MS) || 6*3600_000)/3600_000, 1, 168),
    keepLocal: baca('backup_keep_local', MAX_LOCAL, 1, 100),
    keepR2: baca('backup_keep_r2', MAX_R2, 1, 200),
  }
}
export function saveBackupSettings(input: Partial<BackupSettings>): BackupSettings {
  const cur = getBackupSettings()
  const next: BackupSettings = {
    intervalHours: Math.min(168, Math.max(1, Math.floor(Number(input.intervalHours ?? cur.intervalHours)) || cur.intervalHours)),
    keepLocal: Math.min(100, Math.max(1, Math.floor(Number(input.keepLocal ?? cur.keepLocal)) || cur.keepLocal)),
    keepR2: Math.min(200, Math.max(1, Math.floor(Number(input.keepR2 ?? cur.keepR2)) || cur.keepR2)),
  }
  const up = db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`)
  up.run('backup_interval_hours', String(next.intervalHours))
  up.run('backup_keep_local', String(next.keepLocal))
  up.run('backup_keep_r2', String(next.keepR2))
  return next
}

// ── R2 Client ─────────────────────────────────────────────────
let s3Client: any = null
let PutObjectCommand: any = null
let ListObjectsV2Command: any = null
let DeleteObjectCommand: any = null
let GetObjectCommand: any = null

async function getR2Client() {
  if (s3Client) return s3Client
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    console.warn('[backup-r2] ⚠️  R2 not configured — set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME')
    return null
  }
  try {
    const mod: any = await import('@aws-sdk/client-s3')
    PutObjectCommand = mod.PutObjectCommand
    ListObjectsV2Command = mod.ListObjectsV2Command
    DeleteObjectCommand = mod.DeleteObjectCommand
    GetObjectCommand = mod.GetObjectCommand
    s3Client = new mod.S3Client({
      region: 'auto',
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
    })
    return s3Client
  } catch (err: any) {
    console.error('[backup-r2] Failed to create R2 client:', err.message)
    return null
  }
}

// ── Helpers ───────────────────────────────────────────────────
function timestamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

// ── Core backup function ──────────────────────────────────────
export interface BackupRunResult {
  ok: boolean
  localPath?: string
  r2Key?: string
  /** Diisi kalau tidak ada snapshot yang dibuat (selain ini = snapshot dibuat). */
  skipped?: 'database-empty'
  /**
   * Apa yang terjadi pada salinan off-site. Inilah yang membedakan "backup"
   * yang hanya ada di disk VPS dari "backup" yang punya salinan di luar VPS.
   */
  offsite?: 'uploaded' | 'not-configured' | 'failed'
  error?: string
}

/** Keadaan upaya terakhir, supaya pertanyaan "apakah off-site benar-benar
 *  jalan?" bisa dijawab dari /api/backup/status tanpa masuk ke VPS. */
let lastAttemptAt: string | null = null
let lastUploadAt: string | null = null
let lastUploadKey: string | null = null
let lastError: string | null = null
let lastDrill: any = null

export async function runBackup(trigger: 'scheduled'|'manual'|'safety' = 'scheduled'): Promise<BackupRunResult> {
  const startTime = Date.now()
  lastAttemptAt = new Date().toISOString()
  lastError = null

  try {
    // 1. Create local backup
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true })

    const counts = [countRows('users'), countRows('tokens'), countRows('generation_logs')]
    if (counts.includes(null)) {
      console.warn(
        '[backup-r2] ⚠️  Isi database tidak sepenuhnya terbaca — snapshot tetap dibuat daripada dilewati',
      )
    }
    if (!hasBackupableData(counts)) {
      console.log('[backup-r2] ⏭️  Database still empty, skipping backup')
      return { ok: true, skipped: 'database-empty' }
    }

    const filename = `arkxmotion-${timestamp()}-${crypto.randomBytes(16).toString('hex')}.db`
    const localPath = path.join(BACKUP_DIR, filename)
    await db.backup(localPath)

    const sizeKb = Math.round(fs.statSync(localPath).size / 1024)
    console.log(`[backup-r2] ✅ Local backup: ${filename} (${sizeKb} KB)`)

    // 2. Upload to R2
    const client = await getR2Client()
    if (!client) {
      // Bukan sekadar catatan: snapshot ini hanya ada di disk VPS yang sama
      // dengan aplikasi yang menjalankannya, jadi belum ada salinan off-site.
      console.warn(
        '[backup-r2] ⚠️  R2 belum dikonfigurasi — snapshot hanya di disk VPS, TIDAK ada salinan off-site',
      )
      pruneLocalBackups()
      appendBackupAudit(dbPath, { action: 'backup', trigger, file: filename, offsite: 'not-configured' })
      return { ok: true, localPath, offsite: 'not-configured' }
    }

    const r2Key = `${BACKUP_PREFIX}/${filename}`
    const fileBuffer = fs.readFileSync(localPath)

    try {
      await client.send(new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: r2Key,
        Body: fileBuffer,
        ContentType: 'application/octet-stream',
        Metadata: {
          'backup-timestamp': new Date().toISOString(),
          'backup-size': String(sizeKb),
        },
      }))
    } catch (err: any) {
      // Gagal mengunggah tidak boleh menghapus apa pun: pemangkasan (lokal dan
      // R2) dilewati supaya tidak ada riwayat yang hilang justru ketika jalur
      // off-site sedang rusak.
      const message = String(err?.message || err)
      lastError = message
      console.error('[backup-r2] ❌ Unggahan ke R2 GAGAL: ' + message)
      console.error('[backup-r2]    Snapshot lokal tetap ada; pemangkasan dilewati.')
      return { ok: false, localPath, offsite: 'failed', error: message }
    }

    const cdnUrl = R2_PUBLIC_URL
      ? `${R2_PUBLIC_URL.replace(/\/$/, '')}/${r2Key}`
      : `https://${R2_BUCKET_NAME}.${R2_ACCOUNT_ID}.r2.dev/${r2Key}`

    console.log(`[backup-r2] ✅ Uploaded to R2: ${r2Key} → ${cdnUrl}`)

    lastUploadAt = new Date().toISOString()
    lastUploadKey = r2Key

    // 3. Prune old backups
    pruneLocalBackups()
    await pruneR2Backups(client)

    const durationMs = Date.now() - startTime
    console.log(`[backup-r2] ✅ Backup complete in ${durationMs}ms`)

    appendBackupAudit(dbPath, { action: 'backup', trigger, file: filename, r2Key, offsite: 'uploaded', sizeKb })
    return { ok: true, localPath, r2Key, offsite: 'uploaded' }
  } catch (err: any) {
    const message = String(err?.message || err)
    lastError = message
    console.error('[backup-r2] ❌ Backup failed:', message)
    return { ok: false, error: message }
  }
}

// ── Prune local backups ──────────────────────────────────────
function pruneLocalBackups() {
  try {
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => /^arkxmotion-.*\.db$/.test(f))
      .map((f) => ({ f, mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)

    for (const old of files.slice(getBackupSettings().keepLocal)) {
      fs.unlinkSync(path.join(BACKUP_DIR, old.f))
      console.log(`[backup-r2] 🗑️  Local prune: ${old.f}`)
    }
  } catch (err: any) {
    console.warn('[backup-r2] Local prune error:', err.message)
  }
}

// ── Prune R2 backups ─────────────────────────────────────────
async function pruneR2Backups(client: any) {
  try {
    const listRes = await client.send(new ListObjectsV2Command({
      Bucket: R2_BUCKET_NAME,
      Prefix: BACKUP_PREFIX + '/',
    }))

    const objects = (listRes.Contents || [])
      .sort((a: any, b: any) => new Date(b.LastModified).getTime() - new Date(a.LastModified).getTime())

    const toDelete = objects.slice(getBackupSettings().keepR2)
    if (toDelete.length === 0) return

    console.log(`[backup-r2] 🗑️  Pruning ${toDelete.length} old R2 backups...`)
    for (const obj of toDelete) {
      await client.send(new DeleteObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: obj.Key,
      }))
    }
  } catch (err: any) {
    console.warn('[backup-r2] R2 prune error:', err.message)
  }
}

// ── Scheduler (simple cron-like) ─────────────────────────────
let backupInterval: ReturnType<typeof setInterval> | null = null
let firstRunTimer: ReturnType<typeof setTimeout> | null = null
let drillTimers: Array<ReturnType<typeof setTimeout>> = []
let nextRunAt: string | null = null

/**
 * Jalankan backup terjadwal dan pastikan kegagalannya BERAKHIR DI LOG.
 * Versi sebelumnya memakai `.catch(() => {})`, sehingga kegagalan apa pun di
 * luar try/catch runBackup() hilang tanpa jejak.
 */
function runScheduledBackup() {
  runBackup()
    .then((result) => {
      if (!result.ok) {
        console.error('[backup-r2] ❌ Backup terjadwal gagal: ' + (result.error || 'tanpa keterangan'))
      }
    })
    .catch((err: any) => {
      console.error('[backup-r2] ❌ Backup terjadwal melempar error: ' + (err?.message || err))
    })
}

/**
 * Start periodic backup scheduler.
 * Default: every 6 hours. Set BACKUP_INTERVAL_MS env to customize.
 */
export function startBackupScheduler(firstDelayMs = 5 * 60 * 1000) {
  if (backupInterval) {
    console.warn('[backup-r2] ⚠️  Scheduler sudah jalan — startBackupScheduler() diabaikan')
    return
  }

  const intervalMs = getBackupSettings().intervalHours * 3600_000

  console.log(`[backup-r2] ⏰ Scheduler started — backup every ${intervalMs / 1000 / 60} minutes`)

  // First backup after 5 minutes (don't block startup)
  nextRunAt = new Date(Date.now() + firstDelayMs).toISOString()
  firstRunTimer = setTimeout(runScheduledBackup, firstDelayMs)

  // Uji restore otomatis: 10 menit sesudah start, lalu mingguan.
  // Hasilnya masuk notifikasi admin + status backup.
  const jalankanDrill = () => {
    runRestoreDrill()
      .then((hasil: any) => {
        try {
          db.prepare(
            `INSERT INTO notifications (title, message, type, target) VALUES ('Uji restore backup', ?, 'info', 'admins')`,
          ).run(hasil.ok
            ? `Restore drill OK: integrity ${hasil.integrity}, users ${hasil.baris?.users}, usage ${hasil.baris?.nexabot_usage}, umur backup ${hasil.umurBackupJam} jam, durasi ${hasil.durasiDetik} detik.`
            : `Restore drill GAGAL: ${hasil.error || hasil.integrity || 'tidak diketahui'}`)
        } catch { /* notifikasi opsional */ }
      })
      .catch((err: any) => console.error('[backup-r2] restore drill error:', err?.message || err))
  }
  drillTimers = [setTimeout(jalankanDrill, 10 * 60 * 1000), setInterval(jalankanDrill, 7 * 24 * 60 * 60 * 1000)]
  drillTimers.forEach((t) => t.unref?.())

  // Recurring backup
  backupInterval = setInterval(() => {
    nextRunAt = new Date(Date.now() + intervalMs).toISOString()
    runScheduledBackup()
  }, intervalMs)
}

/** Stop the backup scheduler */
export function stopBackupScheduler() {
  // Timer pertama juga harus dibatalkan: tanpa ini scheduler "berhenti"
  // tapi backup 5 menit kemudian tetap berjalan, dan proses ikut tertahan.
  if (firstRunTimer) {
    clearTimeout(firstRunTimer)
    firstRunTimer = null
  }
  drillTimers.forEach((t) => clearTimeout(t))
  drillTimers = []
  if (backupInterval) {
    clearInterval(backupInterval)
    backupInterval = null
    nextRunAt = null
    console.log('[backup-r2] ⏹️  Scheduler stopped')
  }
}

/** Get backup status */
export function getBackupStatus() {
  const localFiles = fs.existsSync(BACKUP_DIR)
    ? fs.readdirSync(BACKUP_DIR).filter((f) => /^arkxmotion-.*\.db$/.test(f))
    : []

  const totalSize = localFiles.reduce((acc, f) => {
    try { return acc + fs.statSync(path.join(BACKUP_DIR, f)).size } catch { return acc }
  }, 0)

  return {
    local: {
      count: localFiles.length,
      latest: localFiles.sort().pop() || null,
      totalSizeMB: Math.round(totalSize / 1024 / 1024 * 100) / 100,
    },
    // Hasil snapshot saat start: dibuat / dilewati karena kosong / gagal /
    // tidak dijalankan. Inilah yang membedakan keempatnya tanpa perlu masuk
    // ke VPS — sebelum ini semuanya tampak sama saja: tidak ada snapshot.
    startup: getStartupBackupStatus(),
    r2: {
      configured: !!(R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME),
      bucket: R2_BUCKET_NAME || null,
      // Tanpa ini, "configured: true" tidak bisa dibedakan dari "sudah pernah
      // benar-benar mengunggah" — persis celah yang membuat R2 tampak beres
      // padahal tidak pernah ada satu objek pun yang naik.
      lastAttemptAt,
      lastUploadAt,
      lastUploadKey,
      lastError,
      lastDrill,
    },
    scheduler: {
      running: backupInterval !== null,
      intervalMs: getBackupSettings().intervalHours * 3600_000,
      nextRunAt,
    },
    settings: getBackupSettings(),
    pendingRestore: readPendingMarker(dbPath),
  }
}

/**
 * Uji restore tanpa menyentuh database produksi: unduh backup R2 terbaru
 * ke file sementara, buka read-only, integrity_check, hitung baris tabel
 * inti, lalu hapus file sementara. Membuktikan backup benar-benar bisa
 * dipulihkan, bukan sekadar terunggah.
 */
export async function runRestoreDrill() {
  const mulai = Date.now()
  const client = await getR2Client()
  if (!client) return { ok: false, error: 'R2 belum dikonfigurasi, tidak ada backup off-site untuk diuji' }
  const listRes = await client.send(new ListObjectsV2Command({
    Bucket: R2_BUCKET_NAME, Prefix: BACKUP_PREFIX + '/',
  }))
  const objects = (listRes.Contents || [])
    .sort((a: any, b: any) => new Date(b.LastModified).getTime() - new Date(a.LastModified).getTime())
  if (!objects.length) return { ok: false, error: 'Tidak ada backup di R2' }
  const terbaru = objects[0]
  const obj = await client.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: terbaru.Key }))
  const bytes = Buffer.from(await obj.Body.transformToByteArray())
  const tmpPath = path.join(BACKUP_DIR, `restore-drill-${Date.now()}.db`)
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  fs.writeFileSync(tmpPath, bytes)
  try {
    const Database = (await import('better-sqlite3')).default
    const drill = new Database(tmpPath, { readonly: true })
    const integrity = drill.pragma('integrity_check', { simple: true })
    const hitung = (t: string) => {
      try { return Number((drill.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as any).c) }
      catch { return null }
    }
    const hasil = {
      ok: integrity === 'ok',
      r2Key: terbaru.Key,
      ukuranMB: Math.round(bytes.length / 1024 / 1024 * 100) / 100,
      umurBackupJam: Math.round((Date.now() - new Date(terbaru.LastModified).getTime()) / 360000) / 10,
      integrity,
      baris: { users: hitung('users'), nexabot_usage: hitung('nexabot_usage'), nexabot_global_job: hitung('nexabot_global_job') },
      durasiDetik: Math.round((Date.now() - mulai) / 100) / 10,
    }
    drill.close()
    lastDrill = { ...hasil, pada: new Date().toISOString() }
    return hasil
  } finally {
    try { fs.unlinkSync(tmpPath) } catch { /* sudah hilang */ }
  }
}

/** Jadwal diubah admin: pasang ulang timer, backup pertama sesudah interval. */
export function rescheduleBackupScheduler() {
  const wasRunning = backupInterval !== null
  stopBackupScheduler()
  if (wasRunning) startBackupScheduler(getBackupSettings().intervalHours * 3600_000)
  return getBackupStatus().scheduler
}

export interface BackupEntry { source: 'r2'|'local'; key: string; name: string; sizeBytes: number; modifiedAt: string | null }

/** Daftar backup R2 + lokal. Kredensial tidak pernah ikut keluar. */
export async function listBackups(): Promise<{ r2: BackupEntry[]; local: BackupEntry[]; r2Error: string | null }> {
  const local: BackupEntry[] = fs.existsSync(BACKUP_DIR)
    ? fs.readdirSync(BACKUP_DIR).filter((f) => /^arkxmotion-[\w-]+\.db$/.test(f)).map((f) => {
        const st = fs.statSync(path.join(BACKUP_DIR, f))
        return { source: 'local' as const, key: f, name: f, sizeBytes: st.size, modifiedAt: st.mtime.toISOString() }
      }).sort((a, b) => String(b.modifiedAt).localeCompare(String(a.modifiedAt)))
    : []
  let r2: BackupEntry[] = []
  let r2Error: string | null = null
  const client = await getR2Client()
  if (!client) r2Error = 'R2 belum dikonfigurasi'
  else {
    try {
      const res = await client.send(new ListObjectsV2Command({ Bucket: R2_BUCKET_NAME, Prefix: BACKUP_PREFIX + '/' }))
      r2 = (res.Contents || [])
        .filter((o: any) => backupKeyValid('r2', o.Key))
        .map((o: any) => ({ source: 'r2' as const, key: o.Key, name: path.basename(o.Key), sizeBytes: Number(o.Size || 0), modifiedAt: o.LastModified ? new Date(o.LastModified).toISOString() : null }))
        .sort((a: BackupEntry, b: BackupEntry) => String(b.modifiedAt).localeCompare(String(a.modifiedAt)))
    } catch (err: any) { r2Error = String(err?.message || err) }
  }
  return { r2, local, r2Error }
}

export async function downloadBackup(source: string, key: string): Promise<Buffer> {
  if (!backupKeyValid(source, key)) throw new Error('Kunci backup tidak valid')
  if (source === 'local') return fs.readFileSync(path.join(BACKUP_DIR, key))
  const client = await getR2Client()
  if (!client) throw new Error('R2 belum dikonfigurasi')
  const obj = await client.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }))
  return Buffer.from(await obj.Body.transformToByteArray())
}

/**
 * Restore nyata: unduh+validasi target DULU (supaya pemangkasan backup
 * pengaman tidak bisa menghapus target), buat backup pengaman, stage,
 * lalu restart API+worker terkendali. Swap berkas terjadi saat boot.
 */
export async function restoreBackup(input: {
  source: string; key: string; confirmation: string; adminId: number; adminEmail?: string
}): Promise<{ ok: boolean; staged?: boolean; restart?: string; safetyBackup?: string | null; error?: string }> {
  if (input.confirmation !== RESTORE_CONFIRMATION) {
    return { ok: false, error: `Ketik ${RESTORE_CONFIRMATION} untuk konfirmasi restore` }
  }
  if (!backupKeyValid(input.source, input.key)) return { ok: false, error: 'Kunci backup tidak valid' }
  if (readPendingMarker(dbPath)) return { ok: false, error: 'Restore lain sudah tertunda, tunggu restart selesai' }
  try {
    const bytes = await downloadBackup(input.source, input.key)
    const tmpCheck = path.join(BACKUP_DIR, `restore-check-${Date.now()}.db`)
    fs.mkdirSync(BACKUP_DIR, { recursive: true })
    fs.writeFileSync(tmpCheck, bytes)
    const check = validateSqliteFile(tmpCheck)
    try { fs.unlinkSync(tmpCheck) } catch { /* abaikan */ }
    if (!check.ok) {
      appendBackupAudit(dbPath, { action: 'restore-rejected', adminId: input.adminId, key: input.key, error: check.error })
      return { ok: false, error: `Backup tidak valid: ${check.error}. Data lama utuh.` }
    }
    const safety = await runBackup('safety')
    if (!safety.ok || safety.skipped) {
      return { ok: false, error: `Backup pengaman gagal (${safety.error || safety.skipped}); restore dibatalkan, data lama utuh.` }
    }
    stagePendingRestore(dbPath, bytes, {
      source: input.source as 'r2'|'local', key: input.key, adminId: input.adminId,
      adminEmail: input.adminEmail, stagedAt: new Date().toISOString(),
      sizeBytes: bytes.length, safetyBackup: safety.r2Key || safety.localPath || null,
    })
    appendBackupAudit(dbPath, { action: 'restore-staged', adminId: input.adminId, adminEmail: input.adminEmail, source: input.source, key: input.key, safetyBackup: safety.r2Key || safety.localPath })
    let restart = 'manual'
    if (process.env.NODE_ENV === 'production' && process.env.BACKUP_RESTORE_RESTART !== '0') {
      restart = 'pm2'
      setTimeout(() => {
        execFile('pm2', ['restart', 'arkxmotion', 'arkxmotion-worker'], (err) => {
          if (err) {
            appendBackupAudit(dbPath, { action: 'restore-restart-failed', error: String(err.message || err) })
            console.error('[backup] restart pm2 gagal, restore tertunda sampai restart manual:', err.message)
          }
        })
      }, 1500).unref?.()
    }
    return { ok: true, staged: true, restart, safetyBackup: safety.r2Key || safety.localPath || null }
  } catch (err: any) {
    appendBackupAudit(dbPath, { action: 'restore-failed', adminId: input.adminId, key: input.key, error: String(err?.message || err) })
    return { ok: false, error: String(err?.message || err) }
  }
}
