// ─── Pool token master Kie AI (milik operator) ────────────────────────────
// Meniru server/lib/runninghubPool.ts, TANPA fitur khusus RunningHub:
//  - tanpa klaim harian (Kie AI tidak punya klaim poin);
//  - tanpa klasifikasi JWT vs API key — format token Kie tidak ada di repo,
//    jadi token apa pun tanpa spasi diterima dan kebenarannya divalidasi
//    lewat probe GET https://api.kie.ai/api/v1/chat/credit saat Cek/Cek Semua.
// Aturan main (sama seperti RunningHub):
//  - token TIDAK PERNAH keluar dari modul ini menuju browser (hanya status);
//  - saldo habis → cooldown 1 jam, bukan rejected: kredit bisa terisi lagi
//    lewat top up operator;
//  - token ditolak (401/403) → rejected permanen sampai admin mengganti;
//  - env KIE_MASTER_API_KEY adalah entri implisit id 0 (tidak bisa dihapus);
//  - task terikat token pembuatnya → afinitas task→token disimpan di DB supaya
//    polling status tetap memakai token yang benar walau server restart.
import db from '../db.js'

export const KIE_POOL_MAX = (() => {
  const raw = Number.parseInt(process.env.KIE_POOL_MAX ?? '', 10)
  if (Number.isFinite(raw) && raw > 0) return Math.min(raw, 5000)
  return 1000
})()

/** Saldo kredit habis: jeda pendek supaya token tidak dihantam berulang.
 *  Token yang benar-benar tipis (<= KIE_MIN_CREDIT) dipensiunkan otomatis,
 *  bukan menunggu 1 jam. */
const COOLDOWN_SALDO_MS = 5 * 60 * 1000

/**
 * Ambang kredit minimum: token dengan sisa kredit diketahui di bawah/sama
 * dengan ini tidak dipakai lagi dan dipensiunkan otomatis. Bisa diubah
 * lewat env KIE_MIN_CREDIT (default 5 kredit).
 */
export const KIE_MIN_CREDIT = (() => {
  const raw = (process.env.KIE_MIN_CREDIT ?? '').trim()
  if (!raw) return 5
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : 5
})()
/** Batas concurrent / rate limit upstream: sebentar saja. */
const COOLDOWN_RATE_MS = 2 * 60 * 1000

export const KIE_CREDIT_URL = 'https://api.kie.ai/api/v1/chat/credit'

export type KiePoolFailureKind = 'saldo' | 'invalid' | 'rate'

export interface KiePoolRow {
  id: number
  label: string
  kind: 'key'
  account: string
  status: 'active' | 'cooldown' | 'rejected'
  cooldown_until: number
  last_error: string
  last_used_at: number | null
  credit_balance: number | null
  credit_checked_at: number | null
  created_at: number
  updated_at: number
}

/** Kandidat untuk relay — membawa nilai token, HANYA dipakai di server. */
export interface KiePoolCandidate {
  id: number
  token: string
  kind: 'key'
  label: string
  /** Sisa kredit Kie terakhir yang diketahui (null = belum pernah dicek). */
  credit?: number | null
}

function normalizeToken(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^[•*`'"\s-]+|[•*`'"\s-]+$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim()
}

/**
 * Token Kie diterima apa adanya selama tidak mengandung spasi — tidak ada
 * format resmi di repo yang bisa dipakai untuk mengklasifikasi. Validasi
 * kebenaran dilakukan probe /chat/credit (kieProbePoolToken), bukan di sini.
 */
function isValidToken(token: string): boolean {
  return !!token && !/\s/.test(token)
}

function envToken(): string {
  return normalizeToken(process.env.KIE_MASTER_API_KEY)
}

// Kesehatan token env tidak punya baris DB — disimpan di proses.
const envHealth = { cooldownUntil: 0, rejected: false, lastError: '' }

/** Daftar untuk admin: tanpa nilai token. */
export function kiePoolList(): KiePoolRow[] {
  const rows = db
    .prepare('SELECT * FROM kie_master_token ORDER BY id')
    .all() as Array<KiePoolRow & { token: string }>
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    kind: r.kind,
    account: r.account,
    status: r.status,
    cooldown_until: r.cooldown_until,
    last_error: r.last_error,
    last_used_at: r.last_used_at,
    credit_balance: r.credit_balance,
    credit_checked_at: r.credit_checked_at,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }))
}

export function kiePoolSummary() {
  const rows = kiePoolList()
  const now = Date.now()
  const usable = rows.filter((r) => r.status !== 'rejected' && r.cooldown_until <= now && (r.credit_balance == null || r.credit_balance > KIE_MIN_CREDIT)).length
  return {
    total: rows.length + (envToken() ? 1 : 0),
    usable: usable + (envToken() && !envHealth.rejected && envHealth.cooldownUntil <= now ? 1 : 0),
    active: rows.filter((r) => r.status === 'active').length,
    cooldown: rows.filter((r) => r.status === 'cooldown' && r.cooldown_until > now).length,
    rejected: rows.filter((r) => r.status === 'rejected').length,
    envConfigured: !!envToken(),
    max: KIE_POOL_MAX,
  }
}

/**
 * Tambah banyak token sekaligus (satu per baris / dipisah koma/titik koma).
 * Duplikat dilewati, token kosong/berspasi ditolak. Mengembalikan jumlah
 * added/skipped/invalid tanpa pernah memantulkan nilai token.
 */
export function kiePoolAddBulk(raw: unknown, label = ''): { added: number; skipped: number; invalid: number } {
  const items = Array.isArray(raw)
    ? raw
    : String(raw ?? '').split(/[\n,;]+/)
  const bersihLabel = String(label || '').trim().slice(0, 80)
  const existing = new Set(
    (db.prepare('SELECT token FROM kie_master_token').all() as { token: string }[]).map((r) => r.token),
  )
  const env = envToken()
  if (env) existing.add(env)

  let added = 0
  let skipped = 0
  let invalid = 0
  const now = Date.now()
  const insert = db.prepare(
    `INSERT INTO kie_master_token
     (label, token, kind, account, status, created_at, updated_at)
     VALUES (?, ?, 'key', '', 'active', ?, ?)`,
  )
  const tx = db.transaction(() => {
    for (const item of items) {
      const token = normalizeToken(item)
      if (!token) continue
      if (!isValidToken(token)) { invalid += 1; continue }
      if (existing.has(token)) { skipped += 1; continue }
      const total = (db.prepare('SELECT COUNT(*) AS n FROM kie_master_token').get() as { n: number }).n
      if (total >= KIE_POOL_MAX) break
      insert.run(bersihLabel, token, now, now)
      existing.add(token)
      added += 1
    }
  })
  tx()
  return { added, skipped, invalid }
}

export function kiePoolDelete(id: number): boolean {
  const tx = db.transaction(() => {
    const res = db.prepare('DELETE FROM kie_master_token WHERE id = ?').run(id)
    db.prepare('DELETE FROM kie_task_token WHERE token_id = ?').run(id)
    return res.changes > 0
  })
  return tx()
}

/** Hapus SEMUA token pool (bulk). Mengembalikan jumlah yang dihapus. */
export function kiePoolDeleteAll(): number {
  const tx = db.transaction(() => {
    const res = db.prepare('DELETE FROM kie_master_token').run()
    db.prepare('DELETE FROM kie_task_token').run()
    return res.changes
  })
  return tx()
}

/** Hapus hanya token yang ditolak permanen (bulk). Mengembalikan jumlah dihapus. */
export function kiePoolDeleteRejected(): number {
  const tx = db.transaction(() => {
    const ids = (db.prepare("SELECT id FROM kie_master_token WHERE status = 'rejected'").all() as { id: number }[]).map((r) => r.id)
    for (const id of ids) {
      db.prepare('DELETE FROM kie_master_token WHERE id = ?').run(id)
      db.prepare('DELETE FROM kie_task_token WHERE token_id = ?').run(id)
    }
    return ids.length
  })
  return tx()
}

export function kiePoolSetLabel(id: number, label: string): boolean {
  const res = db.prepare('UPDATE kie_master_token SET label = ?, updated_at = ? WHERE id = ?')
    .run(String(label || '').trim().slice(0, 80), Date.now(), id)
  return res.changes > 0
}

let cursor = 0

/**
 * Kandidat token yang layak dicoba SEKARANG, urut round-robin mulai setelah
 * token yang terakhir dipakai. Token env ikut sebagai id 0. Token rejected
 * tidak ikut; cooldown yang sudah lewat ikut lagi.
 */
export function kiePoolCandidates(): KiePoolCandidate[] {
  const now = Date.now()
  const out: KiePoolCandidate[] = []

  const env = envToken()
  if (env && !envHealth.rejected && envHealth.cooldownUntil <= now) {
    out.push({ id: 0, token: env, kind: 'key', label: 'Token env', credit: null })
  }

  const rows = db
    .prepare("SELECT * FROM kie_master_token WHERE status != 'rejected' AND cooldown_until <= ? AND (credit_balance IS NULL OR credit_balance > ?) ORDER BY id")
    .all(now, KIE_MIN_CREDIT) as Array<KiePoolRow & { token: string }>
  for (const r of rows) {
    out.push({ id: r.id, token: r.token, kind: 'key', label: r.label || `Token #${r.id}`, credit: r.credit_balance })
  }

  if (out.length === 0) return out
  const mulai = cursor % out.length
  cursor = (cursor + 1) % Math.max(1, out.length)
  const rotasi = [...out.slice(mulai), ...out.slice(0, mulai)]
  // Rotasi dulu (keadilan antar token), lalu urutkan stabil per skor kredit:
  // token yang diketahui kaya kredit dicoba lebih dulu, token bersisa tipis
  // paling akhir. Tanpa ini token sisa 4 kredit bisa dicoba untuk job 84
  // kredit, gagal, dan baru pindah token berikutnya (audit 10 Des 2026).
  // Kredit tidak diketahui (null) dianggap 1: masih lebih baik daripada token
  // yang sudah terbukti tinggal sedikit, tapi di bawah token yang terbukti ada.
  return rotasi.sort((a, b) => skorKredit(b) - skorKredit(a))
}

/** Skor prioritas kredit: terbukti banyak mengalahkan tidak diketahui,
 *  tidak diketahui mengalahkan terbukti tinggal sedikit. */
function skorKredit(c: KiePoolCandidate): number {
  return c.credit == null ? 1 : Math.max(0, c.credit)
}

/**
 * Ambil satu kandidat berdasarkan id (afinitas task). Null kalau tak layak.
 * `allowUnusable` dipakai untuk polling status: sebuah task terikat akun
 * token pembuatnya, jadi polling harus memakai token itu walau pool sedang
 * menandainya cooldown/rejected — polling tidak memakai kredit, dan memakai
 * token lain hanya menghasilkan "task tidak ditemukan" yang menyesatkan.
 */
export function kiePoolTokenById(id: number, opts?: { allowUnusable?: boolean }): KiePoolCandidate | null {
  if (id === 0) {
    const env = envToken()
    if (!env || (envHealth.rejected && !opts?.allowUnusable)) return null
    return { id: 0, token: env, kind: 'key', label: 'Token env' }
  }
  const r = db.prepare('SELECT * FROM kie_master_token WHERE id = ?').get(id) as (KiePoolRow & { token: string }) | undefined
  if (!r || (r.status === 'rejected' && !opts?.allowUnusable)) return null
  return { id: r.id, token: r.token, kind: 'key', label: r.label || `Token #${r.id}`, credit: r.credit_balance }
}

export function kiePoolMarkSuccess(id: number): void {
  const now = Date.now()
  if (id === 0) {
    envHealth.cooldownUntil = 0
    envHealth.rejected = false
    envHealth.lastError = ''
    return
  }
  db.prepare(
    "UPDATE kie_master_token SET status = 'active', cooldown_until = 0, last_error = '', last_used_at = ?, updated_at = ? WHERE id = ?",
  ).run(now, now, id)
}

export function kiePoolMarkFailure(id: number, kind: KiePoolFailureKind, message: string): void {
  const now = Date.now()
  const pesan = String(message || '').slice(0, 300)
  if (id === 0) {
    if (kind === 'invalid') envHealth.rejected = true
    else envHealth.cooldownUntil = now + (kind === 'saldo' ? COOLDOWN_SALDO_MS : COOLDOWN_RATE_MS)
    envHealth.lastError = pesan
    return
  }
  if (kind === 'invalid') {
    db.prepare(
      "UPDATE kie_master_token SET status = 'rejected', last_error = ?, updated_at = ? WHERE id = ?",
    ).run(pesan, now, id)
    return
  }
  const until = now + (kind === 'saldo' ? COOLDOWN_SALDO_MS : COOLDOWN_RATE_MS)
  db.prepare(
    "UPDATE kie_master_token SET status = 'cooldown', cooldown_until = ?, last_error = ?, updated_at = ? WHERE id = ?",
  ).run(until, pesan, now, id)
}

/** Hasil "Cek" admin: snapshot kredit + status token. */
export function kiePoolRecordCheck(id: number, hasil: { ok: boolean; creditBalance?: number | null; message?: string; rejected?: boolean }): void {
  const now = Date.now()
  if (id === 0) {
    if (hasil.rejected) envHealth.rejected = true
    else if (hasil.ok) { envHealth.rejected = false; envHealth.cooldownUntil = 0 }
    else if (typeof hasil.creditBalance === 'number' && hasil.creditBalance <= 0) {
      envHealth.cooldownUntil = now + COOLDOWN_SALDO_MS
    }
    envHealth.lastError = String(hasil.message || '').slice(0, 300)
    return
  }
  if (hasil.rejected) {
    db.prepare("UPDATE kie_master_token SET status = 'rejected', last_error = ?, updated_at = ? WHERE id = ?")
      .run(String(hasil.message || '').slice(0, 300), now, id)
    return
  }
  if (hasil.ok) {
    // Kredit 0 = token sudah habis: masuk cooldown 1 jam seperti token yang
    // gagal submit karena saldo, supaya kiePoolCandidates() melewatinya
    // (dan ringkasan "Siap pakai" tidak menghitungnya). Setelah cooldown
    // lewat token ikut lagi — kalau operator sudah top up, generate jalan;
    // kalau belum, submit berikutnya menandainya lagi.
    if (typeof hasil.creditBalance === 'number' && hasil.creditBalance <= 0) {
      db.prepare(
        "UPDATE kie_master_token SET status = 'cooldown', cooldown_until = ?, last_error = ?, credit_balance = ?, credit_checked_at = ?, updated_at = ? WHERE id = ?",
      ).run(now + COOLDOWN_SALDO_MS, 'Kredit Kie AI habis (0) — top up akun Kie lalu Cek lagi', hasil.creditBalance, now, now, id)
      return
    }
    if (typeof hasil.creditBalance === 'number' && hasil.creditBalance <= KIE_MIN_CREDIT) {
      // Kredit tersisa tipis: simpan angkanya lalu pensiunkan (hapus bila
      // tidak ada task yang masih bergantung pada token ini).
      db.prepare(
        "UPDATE kie_master_token SET credit_balance = ?, credit_checked_at = ?, updated_at = ? WHERE id = ?",
      ).run(hasil.creditBalance, now, now, id)
      kiePoolRetireLowCredit()
      return
    }
    if (typeof hasil.creditBalance === 'number') {
      db.prepare(
        "UPDATE kie_master_token SET status = 'active', cooldown_until = 0, last_error = '', credit_balance = ?, credit_checked_at = ?, updated_at = ? WHERE id = ?",
      ).run(hasil.creditBalance, now, now, id)
    } else {
      // Probe OK tapi angka kredit tidak terbaca: jangan timpa snapshot lama
      // dengan null — biarkan nilai terakhir tetap tampil di System Setting.
      db.prepare(
        "UPDATE kie_master_token SET status = 'active', cooldown_until = 0, last_error = '', updated_at = ? WHERE id = ?",
      ).run(now, id)
    }
  } else {
    // Probe gagal TAPI kredit terbaca 0 (mis. Kie menjawab 402): token sudah
    // habis — masuk cooldown dan simpan snapshot 0 supaya System Setting
    // menampilkan angkanya, bukan '—'.
    if (typeof hasil.creditBalance === 'number' && hasil.creditBalance <= 0) {
      db.prepare(
        "UPDATE kie_master_token SET status = 'cooldown', cooldown_until = ?, last_error = ?, credit_balance = ?, credit_checked_at = ?, updated_at = ? WHERE id = ?",
      ).run(now + COOLDOWN_SALDO_MS, String(hasil.message || '').slice(0, 300), hasil.creditBalance, now, now, id)
      return
    }
    db.prepare('UPDATE kie_master_token SET last_error = ?, updated_at = ? WHERE id = ?')
      .run(String(hasil.message || '').slice(0, 300), now, id)
  }
}

/**
 * Baca sisa kredit dari respons Kie.
 *
 * Format resmi (docs.kie.ai, Common API): `GET /api/v1/chat/credit`
 * mengembalikan `{"code":200,"msg":"success","data":100.5}` — `data` adalah
 * ANGKA mentah, bukan objek. Kode lama hanya membaca field objek
 * (`balance`/`credit`/...) dari `data`, jadi angka itu tidak pernah ketemu
 * dan credit_balance selalu null → System Setting menampilkan '—'.
 * Fungsi ini menangani angka mentah, string numerik, maupun objek.
 */
export function parseKieCreditBalance(data: unknown): number | null {
  const asNumber = (v: unknown): number | null => {
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v.trim())
      if (Number.isFinite(n)) return n
    }
    return null
  }
  if (data == null) return null
  const direct = asNumber(data)
  if (direct !== null) return direct
  if (typeof data === 'object') {
    const d = (data as any)?.data ?? data
    const fromData = asNumber(d)
    if (fromData !== null) return fromData
    if (d && typeof d === 'object') {
      for (const f of ['balance', 'credit', 'credits', 'remaining', 'remainingCredits', 'creditBalance', 'availableCredits']) {
        const num = asNumber(d[f])
        if (num !== null) return num
      }
    }
  }
  return null
}

/**
 * Segarkan token yang sedang cooldown karena kredit habis: probe sisa kredit
 * (gratis, GET /chat/credit) lalu pulihkan statusnya bila operator sudah top up.
 * Dipanggil berkala dari server (bukan menunggu admin menekan "Cek"), supaya
 * token yang kehabisan kredit otomatis ikut rotasi lagi setelah diisi.
 *
 * Hanya menyentuh token dengan pesan kegagalan berbau kredit dan cooldown
 * yang masih jauh (cooldown rate-limit 2 menit tidak perlu diprobe).
 * Mengembalikan jumlah token yang pulih.
 */
export async function refreshStaleKieTokens(limit = 2): Promise<number> {
  const now = Date.now()
  let rows: Array<{ id: number; token: string }>
  try {
    rows = db
      .prepare(
        `SELECT id, token FROM kie_master_token
         WHERE status = 'cooldown' AND cooldown_until > ?
           AND (last_error LIKE '%insufficient%' OR last_error LIKE '%redit%'
                OR last_error LIKE '%saldo%' OR last_error LIKE '%402%')
         ORDER BY COALESCE(credit_checked_at, 0) ASC, id ASC
         LIMIT ?`,
      )
      .all(now, Math.max(1, Math.floor(limit))) as Array<{ id: number; token: string }>
  } catch {
    return 0
  }
  let pulih = 0
  for (const r of rows) {
    const hasil = await kieProbePoolToken(r.token, { retries: 0 })
    kiePoolRecordCheck(r.id, {
      ok: hasil.ok,
      creditBalance: hasil.creditBalance,
      message: hasil.message,
      rejected: hasil.rejected,
    })
    if (hasil.ok && (hasil.creditBalance ?? 0) > 0) pulih += 1
  }
  if (pulih > 0) console.log(`[kie-pool] ${pulih} token pulih setelah top up kredit`)
  return pulih
}

/**
 * Pensiunkan token yang sisa kreditnya diketahui <= KIE_MIN_CREDIT supaya
 * tidak pernah dipakai lagi dan pool tetap bersih.
 *
 * - Token tanpa afinitas task dihapus permanen dari pool.
 * - Token yang masih punya baris `kie_task_token` TIDAK dihapus: polling task
 *   lama membutuhkan token pembuatnya (kalau dihapus, status task jadi
 *   "tidak ditemukan"). Token itu ditandai `rejected` dulu, dan bisa dihapus
 *   admin lewat "Hapus yang ditolak" setelah task-nya selesai.
 *
 * Mengembalikan jumlah yang dihapus & ditandai.
 */
export function kiePoolRetireLowCredit(): { deleted: number; rejected: number } {
  let deleted = 0
  let rejected = 0
  try {
    const rows = db
      .prepare("SELECT id FROM kie_master_token WHERE status != 'rejected' AND credit_balance IS NOT NULL AND credit_balance <= ?")
      .all(KIE_MIN_CREDIT) as Array<{ id: number }>
    for (const r of rows) {
      const dipakai = (db.prepare('SELECT COUNT(*) AS n FROM kie_task_token WHERE token_id = ?').get(r.id) as { n: number }).n
      if (dipakai > 0) {
        db.prepare("UPDATE kie_master_token SET status = 'rejected', last_error = ?, updated_at = ? WHERE id = ?")
          .run(`Kredit tersisa <= ${KIE_MIN_CREDIT} — dipensiunkan otomatis (masih dipakai polling task lama)`, Date.now(), r.id)
        rejected += 1
      } else {
        db.prepare('DELETE FROM kie_master_token WHERE id = ?').run(r.id)
        deleted += 1
      }
    }
  } catch (err) {
    console.error('[kie-pool] gagal memensiunkan token kredit tipis:', err)
  }
  if (deleted || rejected) console.log(`[kie-pool] pensiun token kredit <= ${KIE_MIN_CREDIT}: ${deleted} dihapus, ${rejected} ditandai ditolak`)
  return { deleted, rejected }
}

/** Kode bisnis Kie dari body respons (angka), kalau ada. */
export function kieBodyCode(data: unknown): number | null {
  const raw = (data as any)?.code
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return Number(raw.trim())
  return null
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)))

/** Timeout probe per percobaan: pertama 20 dtk, retry 10 dtk (lebih pendek supaya satu token yang menggantung tidak menahan batch terlalu lama). */
const KIE_PROBE_TIMEOUT_MS = 20_000
const KIE_PROBE_RETRY_TIMEOUT_MS = 10_000
/** Retry kegagalan jaringan transient: 2×, jeda bertambah. */
const KIE_PROBE_RETRIES = 2
const KIE_PROBE_RETRY_DELAY_MS = [500, 1500]

export interface KieProbeResult {
  ok: boolean
  creditBalance: number | null
  rejected: boolean
  message: string
  /** Gagal karena jaringan/rate limit (bukan token ditolak / saldo habis) — boleh dicoba lagi. */
  transient?: boolean
}

/** Kode error jaringan transient (undici + Node): koneksi di-reset, timeout, DNS sementara. */
const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE', 'ECONNABORTED', 'ENOTFOUND',
  'UND_ERR_SOCKET', 'UND_ERR_SOCKET_CLOSED', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_RESPONSE_CLOSED',
])

/**
 * Apakah error ini kegagalan jaringan transient (layak di-retry)? Undici
 * membungkus kegagalan socket sebagai `TypeError: fetch failed` dengan
 * penyebab asli di `err.cause` (mis. `UND_ERR_SOCKET` / `ECONNRESET`) —
 * penyebab itu yang menentukan, bukan pesan "fetch failed" yang generik.
 */
export function isTransientKieNetworkError(err: unknown): boolean {
  const e: any = err
  if (e?.name === 'TimeoutError') return true
  let cur: any = e
  for (let depth = 0; depth < 3 && cur; depth++) {
    if (typeof cur?.code === 'string' && TRANSIENT_NETWORK_CODES.has(cur.code)) return true
    if (typeof cur?.message === 'string' && /socket hang up|network timeout|temporarily unavailable/i.test(cur.message)) return true
    cur = cur?.cause
  }
  // 'fetch failed' tanpa kode yang dikenali tetap dianggap transient: persis
  // gejala koneksi di-drop upstream (reset tanpa 429). Retry berbatas (GET
  // idempotent) jadi aman; kegagalan persisten tetap dilaporkan setelah
  // retry habis, lengkap dengan penyebabnya.
  if (e?.name === 'TypeError' && /fetch failed/i.test(String(e?.message || ''))) return true
  return false
}

/**
 * Uraikan penyebab asli kegagalan jaringan untuk diagnosis: kode + pesan
 * dari rantai `err.cause`. Tanpa ini admin hanya melihat "fetch failed"
 * padahal penyebabnya bisa ECONNRESET, timeout, atau DNS.
 */
export function describeKieNetworkError(err: unknown): string {
  const e: any = err
  if (e?.name === 'TimeoutError') {
    return 'timeout — tidak ada respons dari api.kie.ai dalam batas waktu'
  }
  const codes: string[] = []
  let cur: any = e
  for (let depth = 0; depth < 3 && cur; depth++) {
    if (cur?.code != null) {
      const code = String(cur.code)
      if (!codes.includes(code)) codes.push(code)
    }
    cur = cur?.cause
  }
  let causeMsg = ''
  cur = e?.cause
  for (let depth = 0; depth < 3 && cur; depth++) {
    if (typeof cur?.message === 'string' && cur.message && cur.message !== 'fetch failed') causeMsg = cur.message
    cur = cur?.cause
  }
  const base = typeof e?.message === 'string' && e.message ? e.message : 'fetch failed'
  if (codes.length > 0 && causeMsg) return `${base} (${codes.join(' / ')} — ${causeMsg})`
  if (codes.length > 0) return `${base} (${codes.join(' / ')})`
  if (causeMsg) return `${base} (${causeMsg})`
  return base
}

/**
 * Probe satu token ke endpoint kredit Kie. Dipakai tombol Cek / Cek Semua di
 * System Setting. 401/403 = token ditolak permanen; selain itu gangguan
 * sementara (token belum tentu salah).
 *
 * Kie mengembalikan error sebagai HTTP 200 + kode di body
 * (`{"code":401,...}`, `{"code":402,...}` — lihat docs.kie.ai), jadi kode
 * body harus diperiksa, bukan hanya status HTTP.
 *
 * Kegagalan jaringan transient (koneksi di-reset / timeout / DNS sementara)
 * di-retry 2× dengan backoff — api.kie.ai men-drop koneksi berupa reset
 * (bukan 429) saat dihantam banyak probe, dan tanpa retry satu reset
 * langsung mematikan hasil token itu. Penyebab asli (err.cause) ditulis ke
 * log server dan ke pesan yang kembali ke admin, bukan sekadar "fetch
 * failed". 401/403/402/429 TIDAK di-retry: itu jawaban definitif upstream.
 */
export async function kieProbePoolToken(
  token: string,
  opts?: { retries?: number },
): Promise<KieProbeResult> {
  const bersih = normalizeToken(token)
  if (!bersih) return { ok: false, creditBalance: null, rejected: false, message: 'Token kosong' }
  const maxRetries = Math.max(0, Math.min(3, opts?.retries ?? KIE_PROBE_RETRIES))
  let lastError: unknown = null
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(KIE_CREDIT_URL, {
        method: 'GET',
        headers: { Authorization: `Bearer ${bersih}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(attempt === 0 ? KIE_PROBE_TIMEOUT_MS : KIE_PROBE_RETRY_TIMEOUT_MS),
      })
      const data: any = await res.json().catch(() => null)
      const code = kieBodyCode(data)
      const effStatus = code ?? res.status
      if (effStatus === 401 || effStatus === 403) {
        return { ok: false, creditBalance: null, rejected: true, message: 'Token ditolak Kie AI (401/403) — ganti token baru' }
      }
      if (effStatus === 402) {
        return { ok: false, creditBalance: 0, rejected: false, message: 'Kredit Kie AI habis (402) — top up akun Kie lalu Cek lagi' }
      }
      if (effStatus === 429) {
        return { ok: false, creditBalance: null, rejected: false, transient: true, message: 'Kie AI rate limit (429) — tunggu sebentar lalu Cek lagi' }
      }
      if (!res.ok || (code !== null && code !== 200)) {
        const msg = String(data?.msg || data?.error || '')
        return { ok: false, creditBalance: null, rejected: false, message: msg ? `Kie AI: ${msg}` : `Kie AI tidak membalas OK (HTTP ${res.status}) — coba lagi` }
      }
      const credit = parseKieCreditBalance(data)
      return { ok: true, creditBalance: credit, rejected: false, message: credit !== null ? `Token valid · sisa ${credit} kredit Kie` : 'Token valid' }
    } catch (err: any) {
      lastError = err
      const transient = isTransientKieNetworkError(err)
      if (!transient || attempt >= maxRetries) break
      console.warn(`[kie-pool] probe gagal jaringan (${describeKieNetworkError(err)}), retry ${attempt + 1}/${maxRetries}`)
      await sleep(KIE_PROBE_RETRY_DELAY_MS[Math.min(attempt, KIE_PROBE_RETRY_DELAY_MS.length - 1)])
    }
  }
  const detail = describeKieNetworkError(lastError)
  console.warn(`[kie-pool] probe gagal total: ${detail}`)
  return { ok: false, creditBalance: null, rejected: false, transient: true, message: `Gagal terhubung ke Kie AI: ${detail} — coba lagi` }
}

// ── Afinitas task → token ─────────────────────────────────────────────────
export function kieRememberTaskToken(taskId: string, tokenId: number): void {
  if (!taskId) return
  try {
    db.prepare(
      'INSERT INTO kie_task_token (task_id, token_id, created_at) VALUES (?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET token_id = excluded.token_id',
    ).run(String(taskId).slice(0, 200), tokenId, Date.now())
    // Pangkas baris tua supaya tabel tidak tumbuh tanpa batas.
    db.prepare('DELETE FROM kie_task_token WHERE created_at < ?').run(Date.now() - 7 * 24 * 60 * 60 * 1000)
  } catch (err) {
    console.error('[kie-pool] gagal menyimpan afinitas task:', err)
  }
}

export function kieTaskTokenId(taskId: string): number | null {
  if (!taskId) return null
  try {
    const row = db.prepare('SELECT token_id FROM kie_task_token WHERE task_id = ?').get(String(taskId)) as { token_id: number } | undefined
    return row ? row.token_id : null
  } catch {
    return null
  }
}
