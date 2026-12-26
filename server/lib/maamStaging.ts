/**
 * Staging otomatis untuk hasil proyek tim MAAM.
 *
 * Artefak dari repo bersama disalin ke /opt/arkx-staging/<group_id>/ lalu
 * disajikan lewat satu router di :8890. Nginx cukup sekali memetakan
 * /staging/ ke router ini — tidak perlu reload tiap proyek baru.
 *
 * Artefak adalah kode tak tepercaya (hasil AI): halaman HTML-nya disajikan
 * router dengan CSP sandbox origin buram, dan aplikasi Python-nya
 * dijalankan di sandbox bubblewrap (filesystem hanya folder grup +
 * runtime read-only, env allowlist, batas sumber daya) — bukan sebagai
 * user server yang bisa membaca .env/DB aplikasi utama. Bila sandbox
 * tidak bisa dipakai, aplikasi TIDAK dijalankan (fail-closed), kecuali
 * operator secara eksplisit mengizinkan tanpa sandbox lewat env.
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import db from '../db.js'

const REPO_DIR = (process.env.MAAM_REPO_DIR || '/opt/arkxmotion-ai-projects').trim()
const ROOT = (process.env.MAAM_STAGING_ROOT || '/opt/arkx-staging').trim()

// ─── Token akses staging per grup ──────────────────────────────────────────
// URL /staging/<grup>/ sebelumnya publik dan ID grup berurutan, jadi siapa pun
// bisa menebak dan melihat artefak grup lain. Token diturunkan HMAC dari
// secret server (tidak disimpan di DB, tidak pernah dikirim selain di URL
// berumur pendek / cookie HttpOnly). Router staging (scripts/
// maam-staging-router.mjs) menghitung token yang sama dari secret yang sama.
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000

function stagingSecret(): string {
  return (process.env.MAAM_STAGING_SECRET || '').trim()
}

/** Token `<expUnix>.<hmac16>`; string kosong bila secret belum dikonfigurasi. */
export function stagingToken(groupId: number, now = Date.now()): string {
  const secret = stagingSecret()
  if (!secret) return ''
  const exp = Math.floor((now + TOKEN_TTL_MS) / 1000)
  const sig = crypto.createHmac('sha256', secret).update(`staging:${groupId}:${exp}`).digest('hex').slice(0, 32)
  return `${exp}.${sig}`
}

/** Validasi token (paritas persis dengan router staging). */
export function stagingTokenValid(groupId: number, token: string, now = Date.now()): boolean {
  const secret = stagingSecret()
  const m = /^(\d{10,})\.([0-9a-f]{32})$/.exec(String(token || ''))
  if (!secret || !m) return false
  const exp = Number(m[1])
  if (exp * 1000 <= now) return false
  const expected = crypto.createHmac('sha256', secret).update(`staging:${groupId}:${exp}`).digest('hex').slice(0, 32)
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(m[2]))
}

/**
 * Origin staging terpisah (mis. https://staging.arkxmotion-studio.win)
 * bila operator sudah menyiapkan DNS + sertifikat + vhost nginx-nya.
 * Tanpa itu staging tetap di origin utama, dilindungi CSP sandbox origin
 * buram dari router. Nilai tidak valid / sama dengan origin utama diabaikan
 * (origin "terpisah" yang sebenarnya sama tidak memberi isolasi apa pun).
 */
export function stagingOrigin(): string {
  const mentah = (process.env.MAAM_STAGING_ORIGIN || '').trim()
  if (!mentah) return ''
  try {
    const url = new URL(mentah)
    const lokal = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    if (url.protocol !== 'https:' && !(lokal && url.protocol === 'http:')) return ''
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return ''
    if (url.origin === 'https://arkxmotion-studio.win' || url.origin === 'https://www.arkxmotion-studio.win') return ''
    return url.origin
  } catch {
    return ''
  }
}

export function stagingUrl(groupId: number): string {
  const t = stagingToken(groupId)
  const origin = stagingOrigin() || 'https://arkxmotion-studio.win'
  return `${origin}/staging/${groupId}/${t ? `?t=${t}` : ''}`
}

interface RunningApp { port: number; proc: ReturnType<typeof spawn> }
const berjalan = new Map<number, RunningApp>()

const EKSTENSI_STAGING = /\.(html?|css|js|mjs|py|json|md|csv|txt|svg|png|jpe?g|webp|gif|ico|woff2?)$/i
const MAKS_FILE_STAGING = 25 * 1024 * 1024

/**
 * Pilih file yang boleh disajikan: hanya artefak grup ini. Symlink ditolak
 * (artefak bernama leak.txt yang menunjuk /etc/passwd atau .env tidak boleh
 * ikut tersalin) dan ukuran per file dibatasi.
 */
export function fileUntukStaging(groupId: number): string[] {
  const folder = path.join(REPO_DIR, 'projects', String(groupId), 'artifacts')
  if (!fs.existsSync(folder)) return []
  return fs.readdirSync(folder).filter((f) => {
    if (!EKSTENSI_STAGING.test(f)) return false
    try {
      const st = fs.lstatSync(path.join(folder, f))
      return st.isFile() && !st.isSymbolicLink() && st.size <= MAKS_FILE_STAGING
    } catch {
      return false
    }
  }).sort()
}

/** Salin artefak terbaru ke folder staging grup. */
export function siapkanStaging(groupId: number): { folder: string; file: number } | null {
  try {
    const sumber = path.join(REPO_DIR, 'projects', String(groupId), 'artifacts')
    const file = fileUntukStaging(groupId)
    if (file.length === 0) return null
    const tujuan = path.join(ROOT, String(groupId))
    fs.mkdirSync(tujuan, { recursive: true, mode: 0o700 })
    // Bersihkan hanya file lama yang kami kelola (bukan folder lain).
    for (const lama of fs.readdirSync(tujuan)) {
      if (EKSTENSI_STAGING.test(lama)) {
        fs.rmSync(path.join(tujuan, lama), { force: true })
      }
    }
    for (const nama of file) fs.copyFileSync(path.join(sumber, nama), path.join(tujuan, nama))
    return { folder: tujuan, file: file.length }
  } catch {
    return null
  }
}

// ─── Sandbox aplikasi staging (bubblewrap) ─────────────────────────────────
// MAAM_STAGING_SANDBOX: default (tidak diset / 'auto' / 'require' / nilai
// tak dikenal) = FAIL-CLOSED: aplikasi artefak hanya jalan di dalam
// bubblewrap; bila probe gagal, aplikasi tidak dijalankan sama sekali.
// Jalan tanpa sandbox hanya bila operator EKSPLISIT menyetel 'off' atau
// 'allow-unsandboxed' (mis. mesin dev tanpa user-namespace) — fallback
// diam-diam ke proses tak ter-sandbox adalah celah, bukan kenyamanan:
// artefak adalah kode tak tepercaya hasil AI.
// Probe dijalankan sekali: bwrap harus benar-benar bisa menjalankan
// python3 di dalam sandbox di mesin ini (user-namespace bisa dimatikan
// kernel/container, dan itu tidak terlihat dari sekadar binary ada).

export interface PerintahStaging {
  cmd: string
  args: string[]
  env: Record<string, string>
  sandboxed: boolean
}

function envAplikasi(folder: string, port: number): Record<string, string> {
  // Allowlist env: secret server (.env) tidak pernah masuk proses artefak.
  return {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: folder,
    LANG: 'C.UTF-8',
    PORT: String(port),
    ABSENSI_DB: path.join(folder, 'staging.db'),
    ABSENSI_SEED_PLACEHOLDERS: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    TMPDIR: '/tmp',
  }
}

function argsBwrap(folder: string, port: number, perintah: string[]): string[] {
  const args = [
    '--unshare-all', '--share-net', '--die-with-parent', '--new-session',
    '--ro-bind', '/usr', '/usr',
  ]
  for (const dir of ['/usr/local', '/lib', '/lib64', '/bin']) {
    if (fs.existsSync(dir)) args.push('--ro-bind', dir, dir)
  }
  // DNS + CA untuk aplikasi yang memanggil API publik. /etc lain (passwd,
  // shadow, konfigurasi) tidak ikut.
  if (fs.existsSync('/etc/resolv.conf')) args.push('--ro-bind', '/etc/resolv.conf', '/etc/resolv.conf')
  if (fs.existsSync('/etc/ssl')) args.push('--ro-bind', '/etc/ssl', '/etc/ssl')
  args.push(
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--bind', folder, folder,
    '--chdir', folder,
    '--clearenv',
  )
  for (const [k, v] of Object.entries(envAplikasi(folder, port))) {
    args.push('--setenv', k, v)
  }
  args.push('--', ...perintah)
  return args
}

let probeSandbox: boolean | null = null

function sandboxBisa(folder: string, port: number): boolean {
  if (probeSandbox !== null) return probeSandbox
  try {
    const hasil = spawnSync(
      'bwrap',
      argsBwrap(folder, port, ['python3', '-c', 'pass']),
      { timeout: 10_000, stdio: 'ignore' },
    )
    probeSandbox = hasil.status === 0
  } catch {
    probeSandbox = false
  }
  return probeSandbox
}

/** Perintah menjalankan aplikasi staging, atau null bila sandbox wajib tapi tidak bisa. */
export function perintahAplikasiStaging(folder: string, py: string, port: number): PerintahStaging | null {
  const mode = (process.env.MAAM_STAGING_SANDBOX || '').trim().toLowerCase()
  const izinkanTanpaSandbox = mode === 'off' || mode === 'allow-unsandboxed'
  const env = envAplikasi(folder, port)
  if (!izinkanTanpaSandbox && sandboxBisa(folder, port)) {
    // Batas sumber daya di dalam sandbox bila prlimit ada: CPU, memori
    // virtual, ukuran file, jumlah fd/proses — aplikasi artefak yang
    // berputar liar tidak boleh menghabiskan VPS.
    const perintah = fs.existsSync('/usr/bin/prlimit')
      ? ['/usr/bin/prlimit', '--cpu=3600', '--as=1073741824', '--fsize=52428800',
        '--nofile=256', '--nproc=128', '--', 'python3', py]
      : ['python3', py]
    return { cmd: 'bwrap', args: argsBwrap(folder, port, perintah), env, sandboxed: true }
  }
  if (!izinkanTanpaSandbox) {
    // Fail-closed: tanpa bubblewrap, kode artefak tidak dijalankan.
    console.warn('[maam-staging] bubblewrap tidak bisa dipakai di mesin ini; aplikasi staging TIDAK dijalankan (fail-closed). Set MAAM_STAGING_SANDBOX=allow-unsandboxed hanya bila operator sadar risikonya.')
    return null
  }
  console.warn('[maam-staging] MAAM_STAGING_SANDBOX eksplisit mengizinkan tanpa sandbox; aplikasi staging jalan TANPA sandbox filesystem')
  return { cmd: 'python3', args: [path.join(folder, py)], env, sandboxed: false }
}

/** Jalankan aplikasi Python bila ada, supaya hasilnya benar-benar hidup. */
export function jalankanAplikasiStaging(groupId: number): boolean {
  const folder = path.join(ROOT, String(groupId))
  let py: string | undefined
  try {
    py = fs.readdirSync(folder).find((f) => f.endsWith('-app.py') || f === 'app.py')
  } catch {
    return false
  }
  if (!py) return false
  // Artefak baru = proses baru: proses lama menjalankan kode lama (dan
  // mungkin tanpa sandbox dari sebelum deploy ini), jadi matikan dulu.
  const sudah = berjalan.get(groupId)
  if (sudah && !sudah.proc.killed) {
    try {
      if (sudah.proc.pid) process.kill(-sudah.proc.pid, 'SIGTERM')
    } catch {
      try { sudah.proc.kill('SIGTERM') } catch { /* sudah mati */ }
    }
    berjalan.delete(groupId)
  }
  const port = 8900 + (groupId % 100)
  const perintah = perintahAplikasiStaging(folder, py, port)
  if (!perintah) {
    console.warn(`[maam-staging] aplikasi grup ${groupId} tidak dijalankan: bubblewrap tidak bisa dipakai dan tidak ada izin eksplisit tanpa sandbox (fail-closed)`)
    return false
  }
  const proc = spawn(perintah.cmd, perintah.args, {
    cwd: folder,
    env: perintah.env,
    stdio: 'ignore',
    detached: true,
  })
  proc.on('error', (err) => console.warn(`[maam-staging] gagal menjalankan aplikasi grup ${groupId}:`, err.message))
  proc.unref()
  berjalan.set(groupId, { port, proc })
  fs.writeFileSync(path.join(folder, '.app-port'), String(port))
  return true
}

export function portAplikasiStaging(groupId: number): number | null {
  try {
    const n = Number(fs.readFileSync(path.join(ROOT, String(groupId), '.app-port'), 'utf8'))
    return Number.isInteger(n) && n >= 8900 && n <= 8999 ? n : null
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
