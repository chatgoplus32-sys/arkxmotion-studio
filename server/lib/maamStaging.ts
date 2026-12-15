/**
 * Staging otomatis untuk hasil proyek tim MAAM.
 *
 * Artefak dari repo bersama disalin ke /opt/arkx-staging/<group_id>/ lalu
 * disajikan lewat satu router di :8890. Nginx cukup sekali memetakan
 * /staging/ ke router ini — tidak perlu reload tiap proyek baru.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import db from '../db.js'

const REPO_DIR = (process.env.MAAM_REPO_DIR || '/opt/arkxmotion-ai-projects').trim()
const ROOT = (process.env.MAAM_STAGING_ROOT || '/opt/arkx-staging').trim()
const PORT = (process.env.MAAM_STAGING_PORT || '8890').trim()

export function stagingUrl(groupId: number): string {
  return `https://arkxmotion-studio.win/staging/${groupId}/`
}

interface RunningApp { port: number; proc: ReturnType<typeof spawn> }
const berjalan = new Map<number, RunningApp>()

/** Pilih file yang boleh disajikan: hanya artefak grup ini. */
export function fileUntukStaging(groupId: number): string[] {
  const folder = path.join(REPO_DIR, 'projects', String(groupId), 'artifacts')
  if (!fs.existsSync(folder)) return []
  return fs.readdirSync(folder).filter((f) => /\.(html?|css|js|mjs|py|json|md|csv|txt|svg|png|jpe?g|webp|gif|ico|woff2?)$/i.test(f)).sort()
}

/** Salin artefak terbaru ke folder staging grup. */
export function siapkanStaging(groupId: number): { folder: string; file: number } | null {
  try {
    const sumber = path.join(REPO_DIR, 'projects', String(groupId), 'artifacts')
    const file = fileUntukStaging(groupId)
    if (file.length === 0) return null
    const tujuan = path.join(ROOT, String(groupId))
    fs.mkdirSync(tujuan, { recursive: true })
    // Bersihkan hanya file lama yang kami kelola (bukan folder lain).
    for (const lama of fs.readdirSync(tujuan)) {
      if (/\.(html?|css|js|mjs|py|json|md|csv|txt|svg|png|jpe?g|webp|gif|ico|woff2?)$/i.test(lama)) {
        fs.rmSync(path.join(tujuan, lama), { force: true })
      }
    }
    for (const nama of file) fs.copyFileSync(path.join(sumber, nama), path.join(tujuan, nama))
    return { folder: tujuan, file: file.length }
  } catch {
    return null
  }
}

/** Jalankan aplikasi Python/Node bila ada, supaya hasilnya benar-benar hidup. */
export function jalankanAplikasiStaging(groupId: number): boolean {
  const folder = path.join(ROOT, String(groupId))
  const sudah = berjalan.get(groupId)
  if (sudah && !sudah.proc.killed) return true
  const py = fs.readdirSync(folder).find((f) => f.endsWith('-app.py') || f === 'app.py')
  if (py) {
    const port = 8900 + (groupId % 100)
    const proc = spawn('python3', [path.join(folder, py)], {
      cwd: folder,
      env: { ...process.env, PORT: String(port), ABSENSI_DB: path.join(folder, 'staging.db'), ABSENSI_SEED_PLACEHOLDERS: '1' },
      stdio: 'ignore',
      detached: true,
    })
    proc.unref()
    berjalan.set(groupId, { port, proc })
    fs.writeFileSync(path.join(folder, '.app-port'), String(port))
    return true
  }
  return false
}

export function portAplikasiStaging(groupId: number): number | null {
  try {
    const n = Number(fs.readFileSync(path.join(ROOT, String(groupId), '.app-port'), 'utf8'))
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

/** Dipanggil tiap selesai tahap: salin artefak & nyalakan app bila perlu. */
export function pasangStaging(groupId: number): { url: string; file: number } | null {
  const siap = siapkanStaging(groupId)
  if (!siap) return null
  if (fileUntukStaging(groupId).some((f) => f.endsWith('-app.py') || f === 'app.py')) {
    jalankanAplikasiStaging(groupId)
  }
  const row = db.prepare('SELECT COUNT(*) AS n FROM maam_group_members WHERE group_id = ?').get(groupId) as { n: number } | undefined
  if (!row?.n) return null
  return { url: stagingUrl(groupId), file: siap.file }
}
