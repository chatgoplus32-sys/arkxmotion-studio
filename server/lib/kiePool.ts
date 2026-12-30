// ─── Pool token master Kie AI (milik operator) ────────────────────────────
// Meniru server/lib/runninghubPool.ts, TANPA fitur khusus RunningHub:
//  - tanpa klaim harian (Kie AI tidak punya klaim poin);
//  - dua kind kredensial: 'key' (API key Bearer) dan 'web' (nilai cookie
//    `authorization` login web kie.ai — transport di kieTransport.ts).
//    Token apa pun tanpa spasi diterima dan kebenarannya divalidasi lewat
//    probe kredit sesuai kind saat Cek/Cek Semua.
// Aturan main (sama seperti RunningHub):
//  - token TIDAK PERNAH keluar dari modul ini menuju browser (hanya status);
//  - saldo habis → cooldown 1 jam, bukan rejected: kredit bisa terisi lagi
//    lewat top up operator;
//  - token ditolak (401/403) → rejected permanen sampai admin mengganti;
//  - env KIE_MASTER_API_KEY adalah entri implisit id 0 (tidak bisa dihapus);
//  - task terikat token pembuatnya → afinitas task→token disimpan di DB supaya
//    polling status tetap memakai token yang benar walau server restart.
import db from '../db.js'
import {
  KIE_API_CREDIT_URL,
  kieUpstreamFetch,
  type KieTokenKind,
} from './kieTransport.js'

export type { KieTokenKind }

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

export const KIE_CREDIT_URL = KIE_API_CREDIT_URL

export type KiePoolFailureKind = 'saldo' | 'invalid' | 'rate'

export interface KiePoolRow {
  id: number
  label: string
  kind: KieTokenKind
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
  kind: KieTokenKind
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

/** Normalisasi kind dari input tak tepercaya: hanya 'web' yang web. */
export function normalizeKieKind(raw: unknown): KieTokenKind {
  return raw === 'web' ? 'web' : 'key'
}

/**
 * Token web yang ditempel admin kadang berbentuk `authorization=<uuid>`
 * (salinan cookie) — ambil nilainya saja. Selain itu sama seperti key:
 * UUID tanpa spasi diterima apa adanya, kebenaran dicek probe.
 */
function normalizePoolToken(raw: unknown, kind: KieTokenKind): string {
  let token = normalizeToken(raw)
  if (kind === 'web') {
    const m = /^authorization=([^;\s]+)/i.exec(token)
    if (m) token = m[1]
  }
  return token
}

function envToken(): string {
  return normalizeToken(process.env.KIE_MASTER_API_KEY)
}

// Kesehatan token env tidak punya baris DB — disimpan di proses.
const envHealth = { cooldownUntil: 0, rejected: false, lastError: '', creditBalance: null as number | null, creditCheckedAt: null as number | null }

// Cache hasil Cek/Cek Semua per id token (detail di bagian Cek Semua).
// Dideklarasikan di sini supaya hapus token bisa membuang entrinya: id
// SQLite bisa dipakai ulang token lain, dan hasil token lama tidak boleh
// menempel ke token baru dengan id yang sama.
const kieCheckCache = new Map<number, KieCheckAllResult>()

/** Daftar untuk admin: tanpa nilai token. */
export function kiePoolList(): KiePoolRow[] {
  const rows = db
    .prepare('SELECT * FROM kie_master_token ORDER BY id')
    .all() as Array<KiePoolRow & { token: string }>
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    kind: normalizeKieKind(r.kind),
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
  const envAda = !!envToken()
  // Token env yang kredit terakhirnya terbaca <= 0 TIDAK siap pakai, sama
  // seperti token DB berkredit habis — jangan dihitung usable hanya karena
  // cooldown-nya sudah lewat.
  const envUsable = envAda && !envHealth.rejected && envHealth.cooldownUntil <= now
    && (envHealth.creditBalance === null || envHealth.creditBalance > 0)
  const perKind = (kind: KieTokenKind) => {
    const milik = rows.filter((r) => normalizeKieKind(r.kind) === kind)
    return {
      total: milik.length + (kind === 'key' && envAda ? 1 : 0),
      usable: milik.filter((r) => r.status !== 'rejected' && r.cooldown_until <= now && (r.credit_balance == null || r.credit_balance > KIE_MIN_CREDIT)).length
        + (kind === 'key' && envUsable ? 1 : 0),
      rejected: milik.filter((r) => r.status === 'rejected').length
        + (kind === 'key' && envAda && envHealth.rejected ? 1 : 0),
    }
  }
  return {
    byKind: { key: perKind('key'), web: perKind('web') },
    total: rows.length + (envAda ? 1 : 0),
    usable: usable + (envUsable ? 1 : 0),
    active: rows.filter((r) => r.status === 'active').length,
    cooldown: rows.filter((r) => r.status === 'cooldown' && r.cooldown_until > now).length
      + (envAda && !envHealth.rejected && envHealth.cooldownUntil > now ? 1 : 0),
    rejected: rows.filter((r) => r.status === 'rejected').length
      + (envAda && envHealth.rejected ? 1 : 0),
    envConfigured: envAda,
    max: KIE_POOL_MAX,
  }
}

/**
 * Tambah banyak token sekaligus (satu per baris / dipisah koma/titik koma).
 * Duplikat kind sama dilewati, token kosong/berspasi ditolak. Token yang
 * SUDAH ada dengan kind BERBEDA di-convert ke kind baru: status kembali
 * active, cooldown/error + snapshot kredit lama dibersihkan (snapshot dari
 * jalur lama tidak berlaku untuk jalur baru), id + afinitas task dipertahankan.
 * Inilah gerbang aktivasi web-auth: baris key rejected lama (UUID cookie
 * yang dulu ditolak sebagai Bearer) menjadi web hanya saat admin
 * menambahkan ulang token yang sama dengan kind 'web' — migrasi skema
 * sendiri tidak mengubah baris apa pun. Mengembalikan jumlah
 * added/converted/skipped/invalid tanpa pernah memantulkan nilai token.
 */
export function kiePoolAddBulk(
  raw: unknown,
  label = '',
  kind: KieTokenKind = 'key',
): { added: number; converted: number; skipped: number; invalid: number } {
  const kindBaru = normalizeKieKind(kind)
  const items = Array.isArray(raw)
    ? raw
    : String(raw ?? '').split(/[\n,;]+/)
  const bersihLabel = String(label || '').trim().slice(0, 80)
  const existing = new Map<string, { id: number; kind: KieTokenKind }>(
    (db.prepare('SELECT id, token, kind FROM kie_master_token').all() as Array<{ id: number; token: string; kind: string }>)
      .map((r) => [r.token, { id: r.id, kind: normalizeKieKind(r.kind) }]),
  )
  const env = envToken()
  // Token env adalah entri implisit kind key tanpa baris DB: tidak bisa
  // di-convert, jadi penambahan nilai yang sama selalu duplikat.
  if (env && !existing.has(env)) existing.set(env, { id: 0, kind: 'key' })

  let added = 0
  let converted = 0
  let skipped = 0
  let invalid = 0
  const now = Date.now()
  const insert = db.prepare(
    `INSERT INTO kie_master_token
     (label, token, kind, account, status, created_at, updated_at)
     VALUES (?, ?, ?, '', 'active', ?, ?)`,
  )
  const convert = db.prepare(
    `UPDATE kie_master_token
     SET kind = ?, status = 'active', cooldown_until = 0, last_error = '',
         credit_balance = NULL, credit_checked_at = NULL,
         label = CASE WHEN ? != '' THEN ? ELSE label END,
         updated_at = ?
     WHERE id = ?`,
  )
  const tx = db.transaction(() => {
    for (const item of items) {
      const token = normalizePoolToken(item, kindBaru)
      if (!token) continue
      if (!isValidToken(token)) { invalid += 1; continue }
      const lama = existing.get(token)
      if (lama) {
        if (lama.id > 0 && lama.kind !== kindBaru) {
          convert.run(kindBaru, bersihLabel, bersihLabel, now, lama.id)
          // Hasil Cek jalur lama tidak boleh menempel ke kind baru.
          kieCheckCache.delete(lama.id)
          existing.set(token, { id: lama.id, kind: kindBaru })
          converted += 1
        } else {
          skipped += 1
        }
        continue
      }
      const total = (db.prepare('SELECT COUNT(*) AS n FROM kie_master_token').get() as { n: number }).n
      if (total >= KIE_POOL_MAX) break
      const res = insert.run(bersihLabel, token, kindBaru, now, now)
      existing.set(token, { id: Number(res.lastInsertRowid), kind: kindBaru })
      added += 1
    }
  })
  tx()
  return { added, converted, skipped, invalid }
}

export function kiePoolDelete(id: number): boolean {
  kieCheckCache.delete(id)
  const tx = db.transaction(() => {
    const res = db.prepare('DELETE FROM kie_master_token WHERE id = ?').run(id)
    db.prepare('DELETE FROM kie_task_token WHERE token_id = ?').run(id)
    return res.changes > 0
  })
  return tx()
}

/** Hapus SEMUA token pool (bulk). Mengembalikan jumlah yang dihapus. */
export function kiePoolDeleteAll(): number {
  kieCheckCache.clear()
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
    for (const id of ids) kieCheckCache.delete(id)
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
export function kiePoolCandidates(opts?: { kinds?: readonly KieTokenKind[] }): KiePoolCandidate[] {
  const now = Date.now()
  const out: KiePoolCandidate[] = []
  const kinds = opts?.kinds?.length ? opts.kinds : null
  const boleh = (kind: KieTokenKind) => !kinds || kinds.includes(kind)

  const env = envToken()
  if (boleh('key') && env && !envHealth.rejected && envHealth.cooldownUntil <= now
    && (envHealth.creditBalance === null || envHealth.creditBalance > 0)) {
    out.push({ id: 0, token: env, kind: 'key', label: 'Token env', credit: envHealth.creditBalance })
  }

  const rows = db
    .prepare("SELECT * FROM kie_master_token WHERE status != 'rejected' AND cooldown_until <= ? AND (credit_balance IS NULL OR credit_balance > ?) ORDER BY id")
    .all(now, KIE_MIN_CREDIT) as Array<KiePoolRow & { token: string }>
  for (const r of rows) {
    const kind = normalizeKieKind(r.kind)
    if (!boleh(kind)) continue
    out.push({ id: r.id, token: r.token, kind, label: r.label || `Token #${r.id}`, credit: r.credit_balance })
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
  return { id: r.id, token: r.token, kind: normalizeKieKind(r.kind), label: r.label || `Token #${r.id}`, credit: r.credit_balance }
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
    if (hasil.rejected) { envHealth.rejected = true; envHealth.cooldownUntil = 0 }
    else if (typeof hasil.creditBalance === 'number' && hasil.creditBalance <= 0) {
      // Kredit env habis (probe ok angka 0 maupun 402): masuk cooldown
      // saldo seperti token DB, bukan dibersihkan jadi siap pakai.
      envHealth.rejected = false
      envHealth.cooldownUntil = now + COOLDOWN_SALDO_MS
    } else if (hasil.ok) { envHealth.rejected = false; envHealth.cooldownUntil = 0 }
    envHealth.lastError = hasil.ok && !hasil.rejected
      && !(typeof hasil.creditBalance === 'number' && hasil.creditBalance <= 0)
      ? ''
      : String(hasil.message || '').slice(0, 300)
    if (typeof hasil.creditBalance === 'number') {
      envHealth.creditBalance = hasil.creditBalance
      // checkedAt hanya maju bila kredit benar terbaca; kegagalan
      // transient tidak boleh memperpanjang umur cache snapshot lama.
      envHealth.creditCheckedAt = now
    }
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
  let rows: Array<{ id: number; token: string; kind: string }>
  try {
    rows = db
      .prepare(
        `SELECT id, token, kind FROM kie_master_token
         WHERE status = 'cooldown' AND cooldown_until > ?
           AND (last_error LIKE '%insufficient%' OR last_error LIKE '%redit%'
                OR last_error LIKE '%saldo%' OR last_error LIKE '%402%')
         ORDER BY COALESCE(credit_checked_at, 0) ASC, id ASC
         LIMIT ?`,
      )
      .all(now, Math.max(1, Math.floor(limit))) as Array<{ id: number; token: string; kind: string }>
  } catch {
    return 0
  }
  let pulih = 0
  for (const r of rows) {
    const hasil = await kieProbePoolToken(r.token, { retries: 0, kind: normalizeKieKind(r.kind) })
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
const KIE_PROBE_TIMEOUT_MS = 12_000
const KIE_PROBE_RETRY_TIMEOUT_MS = 8_000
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
  /** Kode status efektif upstream (401/402/429/200) bila ada respons. */
  status?: number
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
 * Probe satu token ke endpoint kredit Kie sesuai kind-nya. Dipakai tombol
 * Cek / Cek Semua di System Setting. 401/403 = token ditolak permanen
 * (untuk web: sesi login mati, tidak ada refresh — login ulang); selain
 * itu gangguan sementara (token belum tentu salah). Kredit 0 semantiknya
 * sama untuk kedua kind (recordCheck men-cooldown/memensiunkannya).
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
  opts?: { retries?: number; timeoutMs?: number; retryTimeoutMs?: number; retryDelayMs?: number; kind?: KieTokenKind },
): Promise<KieProbeResult> {
  const kind = normalizeKieKind(opts?.kind)
  const bersih = normalizePoolToken(token, kind)
  if (!bersih) return { ok: false, creditBalance: null, rejected: false, message: 'Token kosong' }
  const maxRetries = Math.max(0, Math.min(3, opts?.retries ?? KIE_PROBE_RETRIES))
  let lastError: unknown = null
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      // kind key: GET /chat/credit Bearer (data = angka kredit mentah).
      // kind web: GET /client/v1/user/credit cookie authorization
      // (data = {credit: angka}); pacing anti-429 di kieTransport.
      const res = await kieUpstreamFetch(kind, bersih, 'credit', {
        signal: AbortSignal.timeout(attempt === 0 ? (opts?.timeoutMs ?? KIE_PROBE_TIMEOUT_MS) : (opts?.retryTimeoutMs ?? KIE_PROBE_RETRY_TIMEOUT_MS)),
      })
      const data: any = await res.json().catch(() => null)
      const code = kieBodyCode(data)
      const effStatus = code ?? res.status
      if (effStatus === 401 || effStatus === 403) {
        return {
          ok: false, creditBalance: null, rejected: true, status: effStatus,
          message: kind === 'web'
            ? 'Sesi web Kie AI mati/ditolak (401/403) — login ulang di kie.ai lalu tambahkan ulang token web-nya'
            : 'Token ditolak Kie AI (401/403) — ganti token baru',
        }
      }
      if (effStatus === 402) {
        return { ok: false, creditBalance: 0, rejected: false, status: 402, message: 'Kredit Kie AI habis (402) — top up akun Kie lalu Cek lagi' }
      }
      if (effStatus === 429) {
        // Jalur web rate limit-nya cepat: 429 di-retry terbatas dengan
        // backoff (selain pacing transport). Jalur key tetap langsung
        // kembali transient — Cek Semua yang mengantre ulangnya.
        if (kind === 'web' && attempt < maxRetries) {
          await sleep(opts?.retryDelayMs ?? 800 * (attempt + 1))
          continue
        }
        return { ok: false, creditBalance: null, rejected: false, transient: true, status: 429, message: 'Kie AI rate limit (429) — tunggu sebentar lalu Cek lagi' }
      }
      if (!res.ok || (code !== null && code !== 200)) {
        // Pesan upstream tidak boleh memantulkan token ke UI/log.
        const msg = String(data?.msg || data?.error || '').split(bersih).join('[token disembunyikan]').slice(0, 240)
        return { ok: false, creditBalance: null, rejected: false, transient: res.status >= 500, status: effStatus, message: msg ? `Kie AI: ${msg}` : `Kie AI tidak membalas OK (HTTP ${res.status}) — coba lagi` }
      }
      const credit = parseKieCreditBalance(data)
      const labelValid = kind === 'web' ? 'Sesi web valid' : 'Token valid'
      return { ok: true, creditBalance: credit, rejected: false, status: 200, message: credit !== null ? `${labelValid} · sisa ${credit} kredit Kie` : labelValid }
    } catch (err: any) {
      lastError = err
      const transient = isTransientKieNetworkError(err)
      if (!transient || attempt >= maxRetries) break
      console.warn(`[kie-pool] probe gagal jaringan (${describeKieNetworkError(err)}), retry ${attempt + 1}/${maxRetries}`)
      await sleep(opts?.retryDelayMs ?? KIE_PROBE_RETRY_DELAY_MS[Math.min(attempt, KIE_PROBE_RETRY_DELAY_MS.length - 1)])
    }
  }
  const detail = describeKieNetworkError(lastError)
  console.warn(`[kie-pool] probe gagal total: ${detail}`)
  return { ok: false, creditBalance: null, rejected: false, transient: true, message: `Gagal terhubung ke Kie AI: ${detail} — coba lagi` }
}


// ── Cek Semua: job latar progresif ───────────────────────────────────────
// Akar masalah lama: satu request HTTP menahan ratusan probe (batch 3 +
// jeda 600ms + timeout probe s.d. ~42 dtk/token). Di pool 242 token request
// itu melewati timeout proxy/browser, jadi UI hanya melihat "gagal" padahal
// cek manual satu-satu bisa. Sekarang POST hanya MEMULAI job dan langsung
// kembali; worker paralel terbatas berjalan di latar, hasil per token
// tercatat begitu selesai, dan UI mem-poll progresnya. Pacing awal request
// menjaga laju aman tanpa batch barrier (detail pacing adaptif di startKiePoolCheckAll):
// token lambat tidak lagi menahan token berikutnya di batch yang sama.
export interface KieCheckAllResult {
  ok: boolean
  message: string
  transient: boolean
  rejected: boolean
  creditBalance: number | null
  cached: boolean
  checkedAt: number
}
export interface KieCheckAllProgress {
  running: boolean
  total: number
  checked: number
  ok: number
  failed: number
  transient: number
  cached: number
  networkFailures: number
  /** Token yang kena 429 lalu diantre ulang otomatis (bukan langsung gagal). */
  rateLimited: number
  /** Token yang benar-benar di-probe upstream (di luar cache). */
  probed: number
  concurrency: number
  /** Pacing awal request saat ini (ms) — adaptif, naik saat 429/reset. */
  pacingMs: number
  /** Estimasi sisa waktu job (ms); null bila belum bisa diperkirakan. */
  etaMs: number | null
  estimatedFinishAt: number | null
  startedAt: number | null
  finishedAt: number | null
  results: Record<number, KieCheckAllResult>
}
export interface KieCheckAllOptions {
  concurrency?: number
  pacingMs?: number
  cacheTtlMs?: number
  timeoutMs?: number
  retryTimeoutMs?: number
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
// Endpoint kredit Kie limitnya 10 req/dtk PER AKUN (docs.kie.ai
// rate-limits), bukan 20/10 dtk seperti submit generate — dan tiap token
// pool umumnya akun berbeda. Jadi pacing agregat 100ms (~10/dtk) aman;
// pacing adaptif di bawah otomatis melambat bila upstream memberi 429 /
// reset, lalu mempercepat lagi saat sukses beruntun.
export const KIE_CHECK_ALL_CONCURRENCY = envInt('KIE_CHECK_ALL_CONCURRENCY', 12, 1, 24)
export const KIE_CHECK_ALL_PACING_MS = envInt('KIE_CHECK_ALL_PACING_MS', 100, 0, 5000)
// Hasil definitif (valid) di-cache 10 menit: Cek Semua ulang sesaat
// sesudahnya melewati token yang baru dicek, bukan mengulang 400 probe.
export const KIE_CHECK_ALL_CACHE_TTL_MS = envInt('KIE_CHECK_ALL_CACHE_TTL_MS', 600_000, 0, 3_600_000)

let kieCheckAllState: KieCheckAllProgress = {
  running: false, total: 0, checked: 0, ok: 0, failed: 0, transient: 0,
  cached: 0, networkFailures: 0, rateLimited: 0, probed: 0,
  concurrency: KIE_CHECK_ALL_CONCURRENCY, pacingMs: KIE_CHECK_ALL_PACING_MS,
  etaMs: null, estimatedFinishAt: null, startedAt: null, finishedAt: null, results: {},
}
let kieCheckAllPromise: Promise<KieCheckAllProgress> | null = null

/** Apakah job Cek Semua Kie sedang berjalan (guard clear-all di route). */
export function kiePoolCheckAllRunning(): boolean {
  return kieCheckAllState.running
}

export function kiePoolCheckAllProgress(): KieCheckAllProgress {
  const st = kieCheckAllState
  let etaMs: number | null = null
  if (st.running && st.startedAt) {
    const sisa = Math.max(0, st.total - st.checked)
    const elapsed = Date.now() - st.startedAt
    if (sisa === 0) etaMs = 0
    else if (st.probed >= 5 && elapsed > 1000) {
      // Laju probe nyata (cache tidak dihitung) — paling akurat.
      etaMs = Math.round((elapsed / st.probed) * sisa)
    } else {
      // Awal job: perkirakan dari pacing agregat + ekor latensi.
      etaMs = Math.round(sisa * st.pacingMs + 2000)
    }
  }
  return {
    ...st,
    etaMs,
    estimatedFinishAt: etaMs !== null ? Date.now() + etaMs : null,
    results: { ...st.results },
  }
}

/** Ingat hasil cek manual supaya Cek Semua sesaat sesudahnya memakai cache. */
export function kiePoolRememberCheck(id: number, hasil: KieProbeResult): void {
  // Kegagalan transient (jaringan/429) tidak di-cache: admin yang menekan
  // Cek Semua lagi harus benar-benar mencoba ulang token itu.
  if (hasil.transient) { kieCheckCache.delete(id); return }
  // Probe "ok" dengan kredit terbaca <= 0 adalah token habis (recordCheck
  // men-cooldown-nya) — cache tidak boleh menghitungnya valid/siap pakai.
  const kreditHabis = typeof hasil.creditBalance === 'number' && hasil.creditBalance <= 0
  kieCheckCache.set(id, {
    ok: hasil.ok && !kreditHabis,
    message: kreditHabis && hasil.ok
      ? 'Kredit Kie AI habis (0) — top up akun Kie lalu Cek lagi'
      : hasil.message,
    transient: !!hasil.transient,
    rejected: hasil.rejected,
    creditBalance: hasil.creditBalance,
    cached: false,
    checkedAt: Date.now(),
  })
}

function cachedCheck(id: number, ttlMs: number, snapshot: Map<number, KiePoolRow>): KieCheckAllResult | null {
  if (ttlMs <= 0) return null
  const now = Date.now()
  const row = id === 0 ? undefined : snapshot.get(id)
  // Status TERKINI token menentukan kejujuran cache: hasil "valid" lama
  // tidak boleh menutupi token yang sejak itu ditolak / masuk cooldown /
  // kreditnya habis, dan pesan token rejected tidak boleh berbunyi valid.
  const rejectedNow = id === 0 ? envHealth.rejected : row?.status === 'rejected'
  const cooldownUntil = id === 0 ? envHealth.cooldownUntil : (row?.cooldown_until ?? 0)
  const cooldownNow = !rejectedNow && cooldownUntil > now
  const creditNow = id === 0 ? envHealth.creditBalance : (row?.credit_balance ?? null)
  const bermasalah = rejectedNow || cooldownNow || (creditNow !== null && creditNow <= 0)
  // Valid: cache penuh. Bermasalah/ditolak/kredit habis: maks 5 menit,
  // supaya token yang baru di-top-up/diganti cepat terdeteksi pulih.
  const ttlEfektif = bermasalah ? Math.min(ttlMs, 300_000) : ttlMs

  let base: KieCheckAllResult | null = null
  const hit = kieCheckCache.get(id)
  const ttlHit = hit?.ok && !bermasalah ? ttlMs : Math.min(ttlMs, 300_000)
  if (hit && now - hit.checkedAt < ttlHit) {
    base = { ...hit, cached: true }
  } else if (id === 0) {
    // Seed dari snapshot env sesudah restart: hanya hasil definitif
    // (kredit terbaca) yang boleh jadi cache, bukan kegagalan transient.
    if (envHealth.creditCheckedAt && now - envHealth.creditCheckedAt < ttlEfektif && envHealth.creditBalance !== null) {
      base = {
        ok: envHealth.creditBalance > 0, transient: false, rejected: envHealth.rejected,
        creditBalance: envHealth.creditBalance, cached: true, checkedAt: envHealth.creditCheckedAt,
        message: envHealth.creditBalance > 0
          ? `Token valid · sisa ${envHealth.creditBalance} kredit Kie (cache)`
          : 'Kredit Kie AI habis (0) — top up akun Kie lalu Cek lagi (cache)',
      }
    }
  } else if (row?.credit_checked_at && now - row.credit_checked_at < ttlEfektif && row.credit_balance !== null) {
    base = {
      ok: row.credit_balance > 0, transient: false,
      rejected: row.status === 'rejected', creditBalance: row.credit_balance,
      cached: true, checkedAt: row.credit_checked_at,
      message: row.credit_balance > 0
        ? `Token valid · sisa ${row.credit_balance} kredit Kie (cache)`
        : 'Kredit Kie AI habis (0) — top up akun Kie lalu Cek lagi (cache)',
    }
  }
  if (!base) return null

  if (rejectedNow) {
    return {
      ...base, ok: false, rejected: true,
      message: 'Token ditolak Kie AI (401/403) — ganti token baru (cache)',
    }
  }
  if (creditNow !== null && creditNow <= 0) {
    return {
      ...base, ok: false, rejected: false, creditBalance: creditNow,
      message: 'Kredit Kie AI habis (0) — top up akun Kie lalu Cek lagi (cache)',
    }
  }
  if (cooldownNow) {
    return {
      ...base, ok: false, rejected: false,
      message: 'Token sedang cooldown — belum siap pakai, Cek lagi sesudah cooldown lewat (cache)',
    }
  }
  if (base.rejected) {
    // Cache bilang ditolak tapi status terkini sudah bukan rejected
    // (pulih lewat jalur lain): jangan percaya cache, probe ulang.
    kieCheckCache.delete(id)
    return null
  }
  if (base.ok && base.creditBalance !== null && base.creditBalance <= 0) {
    return {
      ...base, ok: false,
      message: 'Kredit Kie AI habis (0) — top up akun Kie lalu Cek lagi (cache)',
    }
  }
  if (!base.ok && base.creditBalance !== null && base.creditBalance <= 0
    && creditNow !== null && creditNow > 0) {
    // Snapshot terkini sudah terisi lagi; cache habisnya basi, probe ulang.
    kieCheckCache.delete(id)
    return null
  }
  return base
}

export function startKiePoolCheckAll(opts: KieCheckAllOptions = {}): { started: boolean; progress: KieCheckAllProgress; done: Promise<KieCheckAllProgress> } {
  if (kieCheckAllState.running && kieCheckAllPromise) {
    return { started: false, progress: kiePoolCheckAllProgress(), done: kieCheckAllPromise }
  }
  const concurrency = Math.min(24, Math.max(1, Math.floor(opts.concurrency ?? KIE_CHECK_ALL_CONCURRENCY)))
  const pacingAwal = Math.min(5000, Math.max(0, opts.pacingMs ?? KIE_CHECK_ALL_PACING_MS))
  const cacheTtlMs = Math.min(3_600_000, Math.max(0, opts.cacheTtlMs ?? KIE_CHECK_ALL_CACHE_TTL_MS))
  // Token env hanya ikut bila benar terkonfigurasi (dulu id 0 selalu ikut
  // dan tercatat gagal). Token rejected ikut dicek ulang (allowUnusable)
  // supaya yang sudah pulih bisa aktif lagi, sama seperti cek manual.
  const snapshot = new Map(kiePoolList().map((t) => [t.id, t]))
  const semuaId = [...(envToken() ? [0] : []), ...snapshot.keys()]
  kieCheckAllState = {
    running: true, total: semuaId.length, checked: 0, ok: 0, failed: 0, transient: 0,
    cached: 0, networkFailures: 0, rateLimited: 0, probed: 0,
    concurrency, pacingMs: pacingAwal, etaMs: null, estimatedFinishAt: null,
    startedAt: Date.now(), finishedAt: null, results: {},
  }
  const catat = (id: number, r: KieCheckAllResult) => {
    kieCheckAllState.results[id] = r
    kieCheckAllState.checked += 1
    if (r.ok) kieCheckAllState.ok += 1
    else kieCheckAllState.failed += 1
    if (r.transient) { kieCheckAllState.transient += 1; kieCheckAllState.networkFailures += 1 }
    if (r.cached) kieCheckAllState.cached += 1
  }
  // Token yang baru dicek (hasil definitif masih segar) langsung dilewati
  // dari cache — tidak membakar probe upstream sama sekali.
  const antre: number[] = []
  for (const id of semuaId) {
    const dariCache = cachedCheck(id, cacheTtlMs, snapshot)
    if (dariCache) catat(id, dariCache)
    else antre.push(id)
  }
  // Prioritas token bermasalah lebih dulu (ditolak → cooldown/error →
  // belum pernah dicek → kredit tipis → paling lama tidak dicek), supaya
  // admin melihat kabar terpenting di detik-detik pertama, bukan terakhir.
  const now = Date.now()
  const prioritas = (id: number): [number, number] => {
    if (id === 0) return [envHealth.rejected ? 0 : envHealth.creditCheckedAt ? 4 : 2, envHealth.creditCheckedAt ?? 0]
    const r = snapshot.get(id)
    if (!r) return [5, 0]
    if (r.status === 'rejected') return [0, r.credit_checked_at ?? 0]
    if (r.cooldown_until > now || r.last_error) return [1, r.credit_checked_at ?? 0]
    if (!r.credit_checked_at || r.credit_balance === null) return [2, 0]
    if (r.credit_balance <= KIE_MIN_CREDIT) return [3, r.credit_checked_at]
    return [4, r.credit_checked_at]
  }
  antre.sort((a, b) => {
    const [ga, ta] = prioritas(a)
    const [gb, tb] = prioritas(b)
    return ga - gb || ta - tb || a - b
  })

  // Pacing adaptif (AIMD): mulai ~10 req/dtk agregat, sukses beruntun
  // mempercepat ke lantai 60% pacing awal, 429/reset langsung melambatkan
  // + jeda global — jadi cepat tanpa 429 massal. pacingMs=0 (test) mati.
  let pacingMs = pacingAwal
  const pacingMin = Math.round(pacingAwal * 0.6)
  let nextStartAt = 0
  let suksesBeruntun = 0
  const pace = async () => {
    if (pacingAwal <= 0) return
    const t = Date.now()
    const slot = Math.max(t, nextStartAt)
    nextStartAt = slot + pacingMs
    kieCheckAllState.pacingMs = pacingMs
    if (slot > t) await sleep(slot - t)
  }
  const lambatkan = (faktor: number, jedaGlobalMs: number) => {
    if (pacingAwal <= 0) return
    suksesBeruntun = 0
    pacingMs = Math.min(800, Math.max(Math.round(pacingMs * faktor), 250))
    nextStartAt = Math.max(nextStartAt, Date.now() + jedaGlobalMs)
    kieCheckAllState.pacingMs = pacingMs
  }
  const catatSukses = () => {
    if (pacingAwal <= 0) return
    suksesBeruntun += 1
    if (suksesBeruntun >= 25) {
      suksesBeruntun = 0
      pacingMs = Math.max(pacingMin, Math.round(pacingMs * 0.85))
      kieCheckAllState.pacingMs = pacingMs
    }
  }

  let cursor = 0
  let aktif = 0
  const percobaan = new Map<number, number>()
  const worker = async () => {
    for (;;) {
      if (cursor >= antre.length) {
        // Worker lain mungkin mengantre ulang token 429 ke ekor.
        if (aktif === 0) return
        await sleep(30)
        continue
      }
      const id = antre[cursor++]
      aktif += 1
      try {
        const kandidat = kiePoolTokenById(id, { allowUnusable: true })
        if (!kandidat) {
          catat(id, { ok: false, transient: false, rejected: false, creditBalance: null, cached: false, checkedAt: Date.now(), message: 'Token tidak tersedia (sudah dihapus?)' })
          continue
        }
        const ke = percobaan.get(id) ?? 0
        if (ke > 0) await sleep(800 * ke) // jeda antre ulang 429
        await pace()
        // Timeout pendek: endpoint kredit ringan, 5 dtk + retry 4 dtk
        // cukup; satu token menggantung tidak menahan 400 lainnya.
        const hasil = await kieProbePoolToken(kandidat.token, {
          kind: kandidat.kind,
          retries: 1,
          timeoutMs: opts.timeoutMs ?? 5_000,
          retryTimeoutMs: opts.retryTimeoutMs ?? 4_000,
          retryDelayMs: 600,
        })
        if (hasil.status === 429 && ke < 2) {
          // Bukan gagal final: lambatkan pacing global lalu antre ulang
          // ke ekor (maks 2×) — 429 sesaat tidak mematikan hasil token.
          kieCheckAllState.rateLimited += 1
          percobaan.set(id, ke + 1)
          lambatkan(2, 1000)
          antre.push(id)
          continue
        }
        if (hasil.transient) lambatkan(1.5, 300)
        else catatSukses()
        try {
          kiePoolRecordCheck(id, { ok: hasil.ok, creditBalance: hasil.creditBalance, message: hasil.message, rejected: hasil.rejected })
        } catch (recordErr: any) {
          console.error('[kie-pool] check-all record error:', recordErr?.message || recordErr)
        }
        kiePoolRememberCheck(id, hasil)
        kieCheckAllState.probed += 1
        // Sama seperti cache: probe ok berkredit <= 0 = token habis yang
        // baru saja di-cooldown recordCheck, bukan token valid siap pakai.
        const kreditHabis = typeof hasil.creditBalance === 'number' && hasil.creditBalance <= 0
        catat(id, {
          ok: hasil.ok && !kreditHabis,
          message: kreditHabis && hasil.ok
            ? 'Kredit Kie AI habis (0) — top up akun Kie lalu Cek lagi'
            : hasil.message,
          transient: !!hasil.transient,
          rejected: hasil.rejected, creditBalance: hasil.creditBalance,
          cached: false, checkedAt: Date.now(),
        })
      } catch (err: any) {
        // Error per token tidak menggagalkan job; pesan tidak memuat token.
        kieCheckAllState.probed += 1
        catat(id, {
          ok: false, transient: true, rejected: false, creditBalance: null,
          cached: false, checkedAt: Date.now(),
          message: `Cek token gagal: ${String(err?.message || err).slice(0, 200)}`,
        })
      } finally {
        aktif -= 1
      }
    }
  }
  kieCheckAllPromise = (async () => {
    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, antre.length)) }, () => worker()))
    } finally {
      kieCheckAllState.running = false
      kieCheckAllState.finishedAt = Date.now()
      console.log(`[kie-pool] check-all selesai: ${kieCheckAllState.checked}/${kieCheckAllState.total} ok=${kieCheckAllState.ok} gagal=${kieCheckAllState.failed} transient=${kieCheckAllState.transient} cache=${kieCheckAllState.cached} rateLimited=${kieCheckAllState.rateLimited} pacingAkhir=${pacingMs}ms`)
    }
    return kiePoolCheckAllProgress()
  })()
  return { started: true, progress: kiePoolCheckAllProgress(), done: kieCheckAllPromise }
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
