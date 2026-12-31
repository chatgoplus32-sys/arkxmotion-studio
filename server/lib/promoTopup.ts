import db from '../db.js'
import { ensureClipperTables } from './clipperDb.js'

ensureClipperTables()

/**
 * Promo / kode diskon topup saldo provider.
 *
 * Cara kerja uangnya (penting, jangan diubah separuh):
 * - Baris topup provider tetap menyimpan `amount` = nominal PENUH yang
 *   menjadi saldo masuk member.
 * - Yang dibayar member lewat QRIS adalah `pay_base` = amount - diskon
 *   (ditambah kode unik gateway seperti biasa). Nominal diskon inilah yang
 *   diteruskan ke nextUniqueCode + checkout gateway, jadi pencocokan
 *   nominal, webhook QRISGate/PayGateMe, dan cek amount_mismatch existing
 *   tetap bekerja apa adanya.
 * - Saat pembayaran lunas, approveCredit/admin approve mengkredit nominal
 *   PENUH (bukan nominal dibayar) bila ada redemption promo pending, dan
 *   redemption ditandai `used` di transaksi yang sama — kuota hanya
 *   terpakai saat pembayaran sukses, webhook retry tidak dobel.
 * - Invoice yang dibuat tapi tidak dibayar tidak menghanguskan kuota:
 *   redemption `pending` hanya dihitung sebagai reservasi selama 24 jam
 *   (jendela pencocokan pembayaran existing) supaya kuota tidak bisa
 *   dilampaui banyak invoice bersamaan; lewat itu reservasi lepas sendiri.
 *   Reject admin menandai redemption `void` (kuota langsung bebas).
 *
 * Cakupan: topup SALDO provider member saja. Paket Unlimited, Premium
 * Credit, lisensi, membership, token bank, ARKX API partner, dan topup
 * manual provider tidak ikut promo ini.
 */

export const PROVIDER_PROMO = {
  nexabot: { label: 'ARKX Nxbot', topupTable: 'nexabot_topup' },
  posbot: { label: 'ARKX PSbot', topupTable: 'posbot_topup' },
  seavi: { label: 'ARKX SV labs', topupTable: 'seavi_topup' },
  universeai: { label: 'ARKX Studio', topupTable: 'universeai_topup' },
  kie: { label: 'Kie AI', topupTable: 'kie_topup' },
  dirghi: { label: 'ARKX Drghi', topupTable: 'dirghi_topup' },
  sml: { label: 'ARKX SML', topupTable: 'sml_topup' },
  muller: { label: 'ARKX Muller', topupTable: 'muller_topup' },
  createpulse: { label: 'CreatePulse', topupTable: 'createpulse_topup' },
  muse: { label: 'MuseAI', topupTable: 'muse_topup' },
  clipper: { label: 'Clipper', topupTable: 'clipper_topup' },
} as const

export type ProviderPromo = keyof typeof PROVIDER_PROMO

export function providerPromoValid(v: unknown): v is ProviderPromo {
  return typeof v === 'string' && v in PROVIDER_PROMO
}

/** Nominal bayar dasar minimum sesudah diskon (QRIS tidak masuk akal di bawah ini). */
export const PROMO_MIN_PAY_BASE = 1000
/** Reservasi kuota invoice pending — sama dengan jendela pencocokan pembayaran. */
export const PROMO_RESERVATION_HOURS = 24

const CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/

export class PromoError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function ensurePromoTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS promo_code (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'nominal')),
      discount_value INTEGER NOT NULL,
      max_discount INTEGER NOT NULL DEFAULT 0,
      min_topup INTEGER NOT NULL DEFAULT 0,
      quota_total INTEGER NOT NULL DEFAULT 0,
      quota_per_member INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT '',
      starts_at TEXT,
      ends_at TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER,
      updated_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS promo_redemption (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      promo_id INTEGER NOT NULL REFERENCES promo_code(id),
      code TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      provider TEXT NOT NULL,
      ref_table TEXT NOT NULL,
      ref_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      discount INTEGER NOT NULL,
      pay_base INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'used', 'void')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      used_at DATETIME,
      UNIQUE (ref_table, ref_id)
    );
    CREATE INDEX IF NOT EXISTS idx_promo_redemption_promo
      ON promo_redemption (promo_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_promo_redemption_user
      ON promo_redemption (promo_id, user_id, status, created_at);
  `)
}
ensurePromoTables()

export interface PromoRow {
  id: number
  code: string
  description: string
  discount_type: 'percent' | 'nominal'
  discount_value: number
  max_discount: number
  min_topup: number
  quota_total: number
  quota_per_member: number
  provider: string
  starts_at: string | null
  ends_at: string | null
  active: number
  created_by: number | null
  updated_by: number | null
  created_at: string
  updated_at: string
}

export interface PromoHitung {
  promo: PromoRow
  code: string
  provider: ProviderPromo
  amount: number
  discount: number
  pay_base: number
  /** Saldo yang masuk = nominal penuh. */
  credit_amount: number
}

export function normalisasiKodePromo(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase()
}

/** Pemakaian yang mengikat kuota: sudah used + reservasi pending < 24 jam. */
function pemakaianKuota(promoId: number, userId?: number): number {
  const row = userId
    ? db.prepare(
        `SELECT COUNT(*) AS c FROM promo_redemption
          WHERE promo_id = ? AND user_id = ?
            AND (status = 'used'
                 OR (status = 'pending' AND created_at >= datetime('now', ?)))`,
      ).get(promoId, userId, `-${PROMO_RESERVATION_HOURS} hours`) as { c: number }
    : db.prepare(
        `SELECT COUNT(*) AS c FROM promo_redemption
          WHERE promo_id = ?
            AND (status = 'used'
                 OR (status = 'pending' AND created_at >= datetime('now', ?)))`,
      ).get(promoId, `-${PROMO_RESERVATION_HOURS} hours`) as { c: number }
  return Number(row.c) || 0
}

/**
 * Validasi + hitung promo di server. Dipakai pratinjau member maupun saat
 * invoice dibuat — hasil hitungan tidak pernah dipercaya dari klien.
 * Melempar PromoError dengan pesan siap tampil bila tidak bisa dipakai.
 */
export function hitungPromo(opts: {
  code: unknown
  userId: number
  provider: ProviderPromo
  amount: number
  now?: Date
}): PromoHitung {
  const code = normalisasiKodePromo(opts.code)
  const amount = Math.round(Number(opts.amount))
  if (!CODE_PATTERN.test(code)) throw new PromoError(400, 'Kode promo tidak valid')
  if (!Number.isInteger(amount) || amount <= 0) throw new PromoError(400, 'Nominal topup tidak valid')

  const promo = db.prepare('SELECT * FROM promo_code WHERE code = ?').get(code) as PromoRow | undefined
  // Pesan sama untuk kode tidak ada / nonaktif: jangan bocorkan daftar kode.
  if (!promo || !promo.active) throw new PromoError(400, 'Kode promo tidak ditemukan atau sudah tidak aktif')

  const now = opts.now ?? new Date()
  if (promo.starts_at && now < new Date(promo.starts_at)) {
    throw new PromoError(400, 'Promo ini belum dimulai')
  }
  if (promo.ends_at && now > new Date(promo.ends_at)) {
    throw new PromoError(400, 'Promo ini sudah berakhir')
  }
  if (promo.provider && promo.provider !== opts.provider) {
    const label = providerPromoValid(promo.provider) ? PROVIDER_PROMO[promo.provider].label : promo.provider
    throw new PromoError(400, `Kode promo ini hanya untuk topup ${label}`)
  }
  if (promo.min_topup > 0 && amount < promo.min_topup) {
    throw new PromoError(400, `Promo ini untuk topup minimal Rp ${promo.min_topup.toLocaleString('id-ID')}`)
  }
  if (promo.quota_total > 0 && pemakaianKuota(promo.id) >= promo.quota_total) {
    throw new PromoError(400, 'Kuota promo ini sudah habis')
  }
  if (promo.quota_per_member > 0 && pemakaianKuota(promo.id, opts.userId) >= promo.quota_per_member) {
    throw new PromoError(400, 'Kamu sudah memakai promo ini sampai batas per member')
  }

  let discount =
    promo.discount_type === 'percent'
      ? Math.floor((amount * promo.discount_value) / 100)
      : promo.discount_value
  if (promo.max_discount > 0) discount = Math.min(discount, promo.max_discount)
  // Bayar dasar tidak boleh di bawah minimum QRIS; diskon dipangkas, bukan
  // invoice-nya yang dibuat mustahil dibayar.
  discount = Math.min(discount, amount - PROMO_MIN_PAY_BASE)
  if (discount <= 0) {
    throw new PromoError(400, 'Promo ini tidak memberi diskon untuk nominal tersebut')
  }

  return {
    promo,
    code,
    provider: opts.provider,
    amount,
    discount,
    pay_base: amount - discount,
    credit_amount: amount,
  }
}

/**
 * Catat reservasi promo untuk satu invoice topup. WAJIB dipanggil di dalam
 * transaksi yang sama dengan INSERT baris topup supaya invoice dan
 * reservasinya lahir atomik (atau tidak sama sekali).
 */
export function catatReservasiPromo(hitung: PromoHitung, userId: number, refId: number): void {
  const refTable = PROVIDER_PROMO[hitung.provider].topupTable
  db.prepare(
    `INSERT INTO promo_redemption
       (promo_id, code, user_id, provider, ref_table, ref_id, amount, discount, pay_base, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
  ).run(
    hitung.promo.id, hitung.code, userId, hitung.provider, refTable, refId,
    hitung.amount, hitung.discount, hitung.pay_base,
  )
}

export interface PromoRedemptionRow {
  id: number
  promo_id: number
  code: string
  user_id: number
  provider: string
  ref_table: string
  ref_id: number
  amount: number
  discount: number
  pay_base: number
  status: 'pending' | 'used' | 'void'
  created_at: string
  used_at: string | null
}

export function redemptionUntukRef(refTable: string, refId: number): PromoRedemptionRow | undefined {
  try {
    return db.prepare('SELECT * FROM promo_redemption WHERE ref_table = ? AND ref_id = ?')
      .get(refTable, refId) as PromoRedemptionRow | undefined
  } catch {
    return undefined
  }
}

/**
 * Tandai promo terpakai. Dipanggil di dalam transaksi approve yang sama
 * dengan kredit saldo. Idempoten: hanya transisi pending -> used yang
 * mengembalikan baris; retry webhook/approve kedua mengembalikan null.
 */
export function tandaiPromoTerpakai(refTable: string, refId: number): PromoRedemptionRow | null {
  const info = db.prepare(
    `UPDATE promo_redemption SET status = 'used', used_at = CURRENT_TIMESTAMP
      WHERE ref_table = ? AND ref_id = ? AND status = 'pending'`,
  ).run(refTable, refId)
  if (info.changes === 0) return null
  return redemptionUntukRef(refTable, refId) ?? null
}

/** Batalkan reservasi (reject admin): kuota langsung bebas, tidak terpakai. */
export function batalkanReservasiPromo(refTable: string, refId: number): void {
  try {
    db.prepare(
      `UPDATE promo_redemption SET status = 'void'
        WHERE ref_table = ? AND ref_id = ? AND status = 'pending'`,
    ).run(refTable, refId)
  } catch { /* tabel promo belum ada di DB lama yang belum boot modul ini */ }
}

// ── Admin CRUD ────────────────────────────────────────────────────────────

function angkaBulat(raw: unknown, label: string, min: number, max: number): number {
  const n = Math.round(Number(raw ?? 0))
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new PromoError(400, `${label} harus ${min.toLocaleString('id-ID')}–${max.toLocaleString('id-ID')}`)
  }
  return n
}

function tanggalIso(raw: unknown, label: string): string | null {
  if (raw === null || raw === undefined || raw === '') return null
  const d = new Date(String(raw))
  if (Number.isNaN(d.getTime())) throw new PromoError(400, `${label} tidak valid`)
  return d.toISOString()
}

export interface PromoInput {
  code?: unknown
  description?: unknown
  discount_type?: unknown
  discount_value?: unknown
  max_discount?: unknown
  min_topup?: unknown
  quota_total?: unknown
  quota_per_member?: unknown
  provider?: unknown
  starts_at?: unknown
  ends_at?: unknown
  active?: unknown
}

function validasiInputPromo(input: PromoInput, sebagian: boolean) {
  const out: Record<string, unknown> = {}
  const ada = (k: keyof PromoInput) => input[k] !== undefined
  if (!sebagian || ada('code')) {
    const code = normalisasiKodePromo(input.code)
    if (!CODE_PATTERN.test(code)) {
      throw new PromoError(400, 'Kode promo 3–32 karakter: huruf, angka, strip, atau garis bawah')
    }
    out.code = code
  }
  if (ada('description')) out.description = String(input.description ?? '').trim().slice(0, 200)
  if (!sebagian || ada('discount_type')) {
    const t = String(input.discount_type || '')
    if (t !== 'percent' && t !== 'nominal') throw new PromoError(400, 'Tipe diskon harus percent atau nominal')
    out.discount_type = t
  }
  if (!sebagian || ada('discount_value')) {
    const tipe = (out.discount_type as string) || String(input.discount_type || '')
    out.discount_value =
      tipe === 'percent'
        ? angkaBulat(input.discount_value, 'Persen diskon', 1, 100)
        : angkaBulat(input.discount_value, 'Nominal diskon (Rp)', 1, 100_000_000)
  }
  if (ada('max_discount')) out.max_discount = angkaBulat(input.max_discount, 'Batas maks diskon', 0, 100_000_000)
  if (ada('min_topup')) out.min_topup = angkaBulat(input.min_topup, 'Minimal topup', 0, 100_000_000)
  if (ada('quota_total')) out.quota_total = angkaBulat(input.quota_total, 'Kuota total', 0, 1_000_000)
  if (ada('quota_per_member')) out.quota_per_member = angkaBulat(input.quota_per_member, 'Kuota per member', 0, 100_000)
  if (ada('provider')) {
    const p = String(input.provider || '').trim().toLowerCase()
    if (p && !providerPromoValid(p)) throw new PromoError(400, 'Provider tujuan tidak dikenal')
    out.provider = p
  }
  if (ada('starts_at')) out.starts_at = tanggalIso(input.starts_at, 'Tanggal mulai')
  if (ada('ends_at')) out.ends_at = tanggalIso(input.ends_at, 'Tanggal berakhir')
  if (ada('active')) out.active = input.active ? 1 : 0
  const mulai = out.starts_at as string | null | undefined
  const selesai = out.ends_at as string | null | undefined
  if (mulai && selesai && new Date(mulai) >= new Date(selesai)) {
    throw new PromoError(400, 'Tanggal berakhir harus sesudah tanggal mulai')
  }
  return out
}

export function buatPromo(adminId: number, input: PromoInput): PromoRow {
  const v = validasiInputPromo(input, false)
  try {
    const info = db.prepare(
      `INSERT INTO promo_code
         (code, description, discount_type, discount_value, max_discount, min_topup,
          quota_total, quota_per_member, provider, starts_at, ends_at, active, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      v.code, v.description ?? '', v.discount_type, v.discount_value,
      v.max_discount ?? 0, v.min_topup ?? 0, v.quota_total ?? 0, v.quota_per_member ?? 0,
      v.provider ?? '', v.starts_at ?? null, v.ends_at ?? null, v.active ?? 1, adminId, adminId,
    )
    return db.prepare('SELECT * FROM promo_code WHERE id = ?').get(Number(info.lastInsertRowid)) as PromoRow
  } catch (e: any) {
    if (String(e?.message || '').includes('UNIQUE')) {
      throw new PromoError(409, `Kode promo ${String(v.code)} sudah ada`)
    }
    throw e
  }
}

export function ubahPromo(adminId: number, id: number, input: PromoInput): PromoRow {
  const existing = db.prepare('SELECT * FROM promo_code WHERE id = ?').get(id) as PromoRow | undefined
  if (!existing) throw new PromoError(404, 'Promo tidak ditemukan')
  const v = validasiInputPromo({ discount_type: existing.discount_type, ...input }, true)
  const mulai = (v.starts_at !== undefined ? v.starts_at : existing.starts_at) as string | null
  const selesai = (v.ends_at !== undefined ? v.ends_at : existing.ends_at) as string | null
  if (mulai && selesai && new Date(mulai) >= new Date(selesai)) {
    throw new PromoError(400, 'Tanggal berakhir harus sesudah tanggal mulai')
  }
  const kolom = Object.keys(v)
  if (kolom.length === 0) return existing
  try {
    db.prepare(
      `UPDATE promo_code SET ${kolom.map((k) => `${k} = ?`).join(', ')},
         updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    ).run(...kolom.map((k) => v[k] as any), adminId, id)
  } catch (e: any) {
    if (String(e?.message || '').includes('UNIQUE')) {
      throw new PromoError(409, `Kode promo ${String(v.code)} sudah ada`)
    }
    throw e
  }
  return db.prepare('SELECT * FROM promo_code WHERE id = ?').get(id) as PromoRow
}

export function daftarPromo() {
  return db.prepare(
    `SELECT p.*,
       (SELECT COUNT(*) FROM promo_redemption r WHERE r.promo_id = p.id AND r.status = 'used') AS used_count,
       (SELECT COUNT(*) FROM promo_redemption r WHERE r.promo_id = p.id AND r.status = 'pending'
          AND r.created_at >= datetime('now', ?)) AS reserved_count,
       (SELECT COALESCE(SUM(r.discount), 0) FROM promo_redemption r WHERE r.promo_id = p.id AND r.status = 'used') AS total_discount_used
     FROM promo_code p ORDER BY p.id DESC`,
  ).all(`-${PROMO_RESERVATION_HOURS} hours`)
}

export function riwayatPromo(limit = 100) {
  return db.prepare(
    `SELECT r.*, u.email AS user_email, u.name AS user_name
       FROM promo_redemption r
       LEFT JOIN users u ON u.id = r.user_id
      ORDER BY r.id DESC LIMIT ?`,
  ).all(Math.max(1, Math.min(500, Math.round(limit) || 100)))
}

/**
 * Persiapan promo untuk route topup wallet: kode kosong = tanpa promo
 * (payBase = nominal penuh, perilaku lama persis). Kode terisi tapi tidak
 * valid = error siap tampil, invoice TIDAK dibuat.
 */
export function siapkanPromoTopup(
  codeRaw: unknown,
  userId: number,
  provider: ProviderPromo,
  amount: number,
): { hitung: PromoHitung | null; payBase: number } | { error: string; status: number } {
  const code = normalisasiKodePromo(codeRaw)
  if (!code) return { hitung: null, payBase: Number(amount) }
  try {
    const hitung = hitungPromo({ code, userId, provider, amount })
    return { hitung, payBase: hitung.pay_base }
  } catch (e) {
    if (e instanceof PromoError) return { error: e.message, status: e.status }
    throw e
  }
}

/** Bentuk promo untuk response invoice topup (null bila tanpa promo). */
export function promoResponse(hitung: PromoHitung | null) {
  if (!hitung) return null
  return {
    code: hitung.code,
    discount: hitung.discount,
    pay_base: hitung.pay_base,
    credit_amount: hitung.credit_amount,
  }
}
