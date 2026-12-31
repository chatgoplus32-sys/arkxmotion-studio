/**
 * Restore database yang aman: berkas backup TIDAK pernah ditimpakan ke DB
 * yang sedang dibuka API/worker. Alurnya:
 *   1. admin memilih backup -> diunduh + divalidasi (integrity_check)
 *   2. backup pengaman dibuat dari DB saat ini
 *   3. berkas terpilih ditulis sebagai pending-restore.db + penanda JSON
 *   4. API + worker di-restart terkendali (pm2)
 *   5. saat boot, SEBELUM database dibuka, applyPendingRestore() menukar
 *      berkas secara atomik; DB lama disimpan sebagai pre-restore-*.db
 * Validasi gagal di tahap mana pun = DB lama utuh, tidak ada yang ditimpa.
 * Audit ditulis ke berkas JSONL di luar DB (audit di dalam DB akan ikut
 * tertimpa oleh restore itu sendiri).
 */
import fs from 'fs'
import path from 'path'
import Database from 'better-sqlite3'

export const RESTORE_CONFIRMATION = 'RESTORE'

export interface PendingRestoreMarker {
  source: 'r2' | 'local'
  key: string
  adminId: number
  adminEmail?: string
  stagedAt: string
  sizeBytes: number
  safetyBackup?: string | null
}

export function pendingPaths(dbPath: string) {
  const dir = path.dirname(dbPath)
  return {
    dir,
    pendingDb: path.join(dir, 'pending-restore.db'),
    marker: path.join(dir, 'pending-restore.json'),
    lockDir: path.join(dir, '.restore-lock'),
    auditFile: path.join(dir, 'backup-audit.jsonl'),
    backupsDir: path.join(dir, 'backups'),
  }
}

export function appendBackupAudit(dbPath: string, entry: Record<string, unknown>): void {
  try {
    const { auditFile, dir } = pendingPaths(dbPath)
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(auditFile, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
  } catch (err: any) {
    console.error('[backup] audit gagal ditulis:', err?.message || err)
  }
}

export function readBackupAudit(dbPath: string, limit = 50): Array<Record<string, unknown>> {
  try {
    const { auditFile } = pendingPaths(dbPath)
    if (!fs.existsSync(auditFile)) return []
    return fs.readFileSync(auditFile, 'utf8').trim().split('\n').filter(Boolean)
      .slice(-limit).reverse()
      .map((l) => { try { return JSON.parse(l) } catch { return null } })
      .filter(Boolean) as Array<Record<string, unknown>>
  } catch { return [] }
}

/** Validasi berkas SQLite: header, integrity_check, tabel inti ada. */
export function validateSqliteFile(filePath: string): { ok: boolean; error?: string; users?: number } {
  try {
    const head = Buffer.alloc(16)
    const fd = fs.openSync(filePath, 'r')
    fs.readSync(fd, head, 0, 16, 0)
    fs.closeSync(fd)
    if (head.toString('utf8') !== 'SQLite format 3\0') {
      return { ok: false, error: 'Berkas bukan database SQLite' }
    }
    const probe = new Database(filePath, { readonly: true })
    try {
      const integrity = probe.pragma('integrity_check', { simple: true })
      if (integrity !== 'ok') return { ok: false, error: `integrity_check: ${integrity}` }
      const tables = probe.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('users','app_settings')",
      ).all() as Array<{ name: string }>
      if (!tables.some((t) => t.name === 'users')) {
        return { ok: false, error: 'Tabel users tidak ada — bukan backup ARKXMOTION' }
      }
      const users = Number((probe.prepare('SELECT COUNT(*) AS c FROM users').get() as any).c)
      return { ok: true, users }
    } finally { probe.close() }
  } catch (err: any) {
    return { ok: false, error: String(err?.message || err) }
  }
}

/** Tulis berkas restore terpilih + penanda, atomik lewat rename. */
export function stagePendingRestore(dbPath: string, bytes: Buffer, marker: PendingRestoreMarker): void {
  const p = pendingPaths(dbPath)
  fs.mkdirSync(p.dir, { recursive: true })
  const tmp = `${p.pendingDb}.tmp-${process.pid}`
  fs.writeFileSync(tmp, bytes)
  const check = validateSqliteFile(tmp)
  if (!check.ok) {
    try { fs.unlinkSync(tmp) } catch { /* abaikan */ }
    throw new Error(`Backup tidak valid: ${check.error}`)
  }
  fs.renameSync(tmp, p.pendingDb)
  fs.writeFileSync(p.marker, JSON.stringify(marker, null, 2))
}

export function readPendingMarker(dbPath: string): PendingRestoreMarker | null {
  try {
    const { marker } = pendingPaths(dbPath)
    if (!fs.existsSync(marker)) return null
    return JSON.parse(fs.readFileSync(marker, 'utf8'))
  } catch { return null }
}

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Dipanggil di server/db.ts SEBELUM database dibuka. API dan worker boot
 * bersamaan sesudah restart: yang menang lock menukar berkas, yang lain
 * menunggu penanda hilang lalu membuka DB hasil restore.
 */
export function applyPendingRestore(dbPath: string): 'none' | 'applied' | 'rejected' {
  const p = pendingPaths(dbPath)
  if (!fs.existsSync(p.marker)) return 'none'

  let locked = false
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try { fs.mkdirSync(p.lockDir); locked = true; break }
    catch {
      if (!fs.existsSync(p.marker)) return 'applied' // proses lain selesai
      sleepSync(250)
    }
  }
  if (!locked) {
    console.error('[backup] restore tertunda: lock tidak didapat, DB lama dipakai')
    return 'rejected'
  }
  try {
    if (!fs.existsSync(p.marker)) return 'applied'
    const marker = readPendingMarker(dbPath)
    const check = fs.existsSync(p.pendingDb)
      ? validateSqliteFile(p.pendingDb)
      : { ok: false, error: 'pending-restore.db hilang' }
    if (!check.ok) {
      console.error('[backup] restore DITOLAK, DB lama utuh:', check.error)
      appendBackupAudit(dbPath, { action: 'restore-rejected', key: marker?.key, error: check.error })
      try { fs.renameSync(p.marker, `${p.marker}.failed-${Date.now()}`) } catch { /* abaikan */ }
      try { fs.unlinkSync(p.pendingDb) } catch { /* abaikan */ }
      return 'rejected'
    }
    fs.mkdirSync(p.backupsDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const preRestore = path.join(p.backupsDir, `pre-restore-${stamp}.db`)
    if (fs.existsSync(dbPath)) fs.renameSync(dbPath, preRestore)
    for (const suffix of ['-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix) } catch { /* tidak ada */ }
    }
    fs.renameSync(p.pendingDb, dbPath)
    try { fs.unlinkSync(p.marker) } catch { /* abaikan */ }
    appendBackupAudit(dbPath, {
      action: 'restore-applied', key: marker?.key, source: marker?.source,
      adminId: marker?.adminId, preRestore: path.basename(preRestore), users: check.users,
    })
    console.log(`[backup] ✅ Restore diterapkan dari ${marker?.key}; DB lama: ${preRestore}`)
    return 'applied'
  } finally {
    try { fs.rmdirSync(p.lockDir) } catch { /* abaikan */ }
  }
}

/** Kunci backup yang sah: hanya pola berkas kita, tanpa traversal. */
export function backupKeyValid(source: string, key: string): boolean {
  if (typeof key !== 'string' || key.includes('..') || key.includes('\\')) return false
  if (source === 'local') return /^arkxmotion-[\w-]+\.db$/.test(key)
  if (source === 'r2') return /^backups\/database\/arkxmotion-[\w-]+\.db$/.test(key)
  return false
}
