/**
 * Repo bersama untuk hasil kerja tim MAAM.
 *
 * Server yang melakukan git push (kredensial tidak pernah masuk ke prompt
 * agen). Tiap agen mendapat satu file di projects/<group_id>/NN-alias.md;
 * agen berikutnya menerima ringkasan isi repo lewat prompt.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import db from '../db.js'

const REPO_DIR = (process.env.MAAM_REPO_DIR || '/opt/arkxmotion-ai-projects').trim()
const SSH_KEY = (process.env.MAAM_REPO_KEY || '/root/.ssh/arkxmotion_ai_repo').trim()

/** Nama file deterministik untuk satu tahap agen. */
export function namaFileAgen(urutan: number, alias: string): string {
  const aman = String(alias || 'agen').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 60).toLowerCase()
  return `${String(Math.max(0, urutan)).padStart(2, '0')}-${aman}.md`
}

function jalankanGit(args: string[]): boolean {
  try {
    execFileSync('git', args, {
      cwd: REPO_DIR,
      env: {
        ...process.env,
        GIT_SSH_COMMAND: `ssh -i ${SSH_KEY} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new`,
      },
      stdio: 'ignore',
      timeout: 60_000,
    })
    return true
  } catch {
    return false
  }
}

/** Tulis hasil satu agen ke repo bersama + commit/push. Best-effort. */
export function simpanHasilAgen(opts: {
  groupId: number
  urutan: number
  alias: string
  peran: string
  tugas: string
  hasil: string
}): boolean {
  try {
    if (!fs.existsSync(path.join(REPO_DIR, '.git'))) return false
    jalankanGit(['pull', '--ff-only', 'origin', 'HEAD'])
    const folder = path.join(REPO_DIR, 'projects', String(opts.groupId))
    fs.mkdirSync(folder, { recursive: true })
    const isi = [
      `# ${opts.alias} — ${opts.peran}`,
      '',
      '## Tugas',
      String(opts.tugas || '').slice(0, 3000),
      '',
      '## Hasil',
      String(opts.hasil || '').slice(0, 20000),
      '',
    ].join('\n')
    fs.writeFileSync(path.join(folder, namaFileAgen(opts.urutan, opts.alias)), isi)
    jalankanGit(['add', '-A'])
    jalankanGit(['commit', '-q', '-m', `${opts.alias}: ${opts.peran} (grup ${opts.groupId})`])
    return jalankanGit(['push', '-q', 'origin', 'HEAD'])
  } catch {
    return false
  }
}

/** Daftar file yang sudah tersimpan untuk grup ini (untuk konteks prompt). */
export function daftarHasilRepo(groupId: number): string[] {
  try {
    const folder = path.join(REPO_DIR, 'projects', String(groupId))
    if (!fs.existsSync(folder)) return []
    return fs.readdirSync(folder).filter((f) => f.endsWith('.md')).sort()
  } catch {
    return []
  }
}

/** Info repo untuk ditampilkan di prompt (bukan rahasia). */
export function infoRepoUntukPrompt(groupId: number): string {
  const files = daftarHasilRepo(groupId)
  const row = db.prepare('SELECT COUNT(*) AS n FROM maam_group_members WHERE group_id = ?').get(groupId) as { n: number } | undefined
  return [
    'Repo bersama tim (server yang menyimpan; kamu tidak perlu mengakses git):',
    `- ${files.length} hasil agen tersimpan di projects/${groupId}/`,
    `- total anggota: ${row?.n ?? 0}`,
    ...files.map((f) => `  - ${f}`),
  ].join('\n')
}
