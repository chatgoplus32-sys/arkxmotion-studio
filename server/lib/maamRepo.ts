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
import { getMaamCredentials } from './maamAccounts.js'
import { dispatcherForAccount } from './maamProxy.js'
import { connectMuseNoise, readMuseFsFile } from './maamProtocols/museNoise.js'
import { MAAM_ATTACHMENT_MAX_BYTES } from './maamAttachments.js'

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


/**
 * Ekstrak path file workspace Muse dari teks jawaban agen.
 * Agen sering menulis tautan /api/maam/media-proxy?accountId=..&path=.. atau
 * menuliskan path sandbox://workspace/... — keduanya dikenali di sini.
 */
export function ekstrakPathWorkspace(teks: string): Array<{ accountId: number; rel: string }> {
  const hasil: Array<{ accountId: number; rel: string }> = []
  const terlihat = new Set<string>()
  const tambah = (accountId: number, relRaw: string) => {
    let rel = String(relRaw || '').split(/[\s"'<>)]/)[0]
    try { rel = decodeURIComponent(rel) } catch { /* biarkan apa adanya */ }
    rel = rel.replace(/^\/+/, '')
    if (!rel.startsWith('workspace/') || rel.includes('..')) return
    const kunci = `${accountId}:${rel}`
    if (terlihat.has(kunci)) return
    terlihat.add(kunci)
    hasil.push({ accountId, rel })
  }
  const proxy = /\/api\/maam\/media-proxy\?accountId=(\d+)&path=([^\s"'<>]+)/g
  for (const m of String(teks || '').matchAll(proxy)) tambah(Number(m[1]), m[2])
  const sandbox = /(?:sandbox:\/\/)?(workspace\/[A-Za-z0-9_.\/-]+\.[A-Za-z0-9]{1,8})/g
  for (const m of String(teks || '').matchAll(sandbox)) {
    // Akun belum diketahui dari bentuk ini; dipakai caller bila punya satu akun.
    tambah(0, m[1])
  }
  return hasil.slice(0, 20)
}

/** Ambil satu file dari workspace Muse akun tertentu (server-side). */
export async function ambilFileWorkspace(
  userId: number,
  accountId: number,
  rel: string,
): Promise<{ nama: string; bytes: Buffer } | null> {
  if (!/^workspace\//.test(rel) || rel.includes('..') || !accountId) return null
  const akun = db.prepare("SELECT id FROM maam_accounts WHERE id = ? AND user_id = ? AND provider_id = 'muse'")
    .get(accountId, userId)
  if (!akun) return null
  const creds = await getMaamCredentials(userId, accountId)
  if (!creds.cookies) return null
  const dispatcher = await dispatcherForAccount({
    id: accountId, user_id: userId, provider: 'muse', alias: '', email: null, uuid: '',
    status_auth: '', quota_json: null, timezone: null, cookie_expiry: null,
    proxy_url: null, proxy_pool_id: null, vpn_profile_id: null, auto_approve: 0,
    lightweight_chat: 0, active_agent: null, role: '', instructions: '',
    created_at: '', updated_at: '',
  } as any)
  const conn = await connectMuseNoise(creds.cookies, dispatcher)
  try {
    await conn.sendRequest(1, 0x03, 'POST', '/chat/subscribe', Buffer.from(JSON.stringify({ delta_stream: true })))
    const bytes = await readMuseFsFile(conn as any, rel, MAAM_ATTACHMENT_MAX_BYTES)
    return { nama: rel.split('/').pop() || 'file', bytes }
  } finally {
    conn.close()
  }
}

/**
 * Tarik artefak asli dari jawaban agen lalu commit ke repo.
 * Best-effort: kegagalan satu file tidak menghentikan yang lain.
 */
export async function simpanArtefakAgen(opts: {
  userId: number
  groupId: number
  urutan: number
  alias: string
  hasil: string
  fallbackAccountId?: number
}): Promise<{ tersimpan: string[]; gagal: string[] }> {
  const out = { tersimpan: [] as string[], gagal: [] as string[] }
  const daftar = ekstrakPathWorkspace(opts.hasil).map((x) =>
    x.accountId ? x : { ...x, accountId: Number(opts.fallbackAccountId) || 0 })
  if (daftar.length === 0) return out
  if (!fs.existsSync(path.join(REPO_DIR, '.git'))) return out
  jalankanGit(['pull', '--ff-only', 'origin', 'HEAD'])
  const folder = path.join(REPO_DIR, 'projects', String(opts.groupId), 'artifacts')
  fs.mkdirSync(folder, { recursive: true })
  for (const item of daftar) {
    try {
      const file = await ambilFileWorkspace(opts.userId, item.accountId, item.rel)
      if (!file) { out.gagal.push(item.rel); continue }
      const aman = String(file.nama).replace(/[^a-z0-9._-]+/gi, '-').slice(0, 120)
      const tujuan = path.join(folder, `${String(opts.urutan).padStart(2, '0')}-${opts.alias.replace(/[^a-z0-9_-]+/gi, '-')}-${aman}`)
      fs.writeFileSync(tujuan, file.bytes)
      out.tersimpan.push(path.relative(REPO_DIR, tujuan))
    } catch {
      out.gagal.push(item.rel)
    }
  }
  if (out.tersimpan.length > 0) {
    jalankanGit(['add', '-A'])
    jalankanGit(['commit', '-q', '-m', `artefak ${opts.alias} (grup ${opts.groupId})`])
    jalankanGit(['push', '-q', 'origin', 'HEAD'])
  }
  return out
}
