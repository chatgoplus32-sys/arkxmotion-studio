import db from '../db.js'
import { SEAVI_TOKEN_PRICE } from '../../shared/pricing.js'
import { ensureClipperTables } from './clipperDb.js'

ensureClipperTables()

/**
 * Migrasi saldo antar provider oleh admin (mis. provider asal gangguan,
 * saldo member dipindah ke provider lain tanpa mengubah total nilai Rp).
 *
 * Semua wallet member satuannya Rupiah, kecuali ARKX SV labs (Seavi) yang
 * satuannya token dengan harga SEAVI_TOKEN_PRICE Rp/token. Konversi:
 * - asal Seavi: nominal token x harga = Rp yang dikreditkan ke tujuan.
 * - tujuan Seavi: token = floor(Rp / harga); sisa Rp TIDAK ikut dipotong,
 *   tetap di saldo asal, jadi total nilai member tidak berubah.
 *
 * ARKX API tidak ikut: wallet-nya milik partner (partner_id), bukan member.
 */

export const PROVIDER_MIGRASI = {
  nexabot: { label: 'ARKX Nxbot', table: 'nexabot_balance', unit: 'rp' },
  posbot: { label: 'ARKX PSbot', table: 'posbot_balance', unit: 'rp' },
  seavi: { label: 'ARKX SV labs', table: 'seavi_balance', unit: 'token' },
  universeai: { label: 'ARKX Studio', table: 'universeai_balance', unit: 'rp' },
  kie: { label: 'Kie AI', table: 'kie_balance', unit: 'rp' },
  runninghub: { label: 'RunningHub', table: 'runninghub_balance', unit: 'rp' },
  dirghi: { label: 'ARKX Drghi', table: 'dirghi_balance', unit: 'rp' },
  sml: { label: 'ARKX SML', table: 'sml_balance', unit: 'rp' },
  muller: { label: 'ARKX Muller', table: 'muller_balance', unit: 'rp' },
  createpulse: { label: 'CreatePulse', table: 'createpulse_balance', unit: 'rp' },
  muse: { label: 'MuseAI', table: 'muse_balance', unit: 'rp' },
  clipper: { label: 'Clipper', table: 'clipper_balance', unit: 'rp' },
} as const

export type ProviderMigrasi = keyof typeof PROVIDER_MIGRASI

export function providerMigrasiValid(v: unknown): v is ProviderMigrasi {
  return typeof v === 'string' && v in PROVIDER_MIGRASI
}

export function ensureMigrasiSaldoTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS provider_balance_migration (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idempotency_key TEXT UNIQUE NOT NULL,
      admin_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      from_provider TEXT NOT NULL,
      to_provider TEXT NOT NULL,
      amount_from INTEGER NOT NULL,
      amount_to INTEGER NOT NULL,
      amount_rp INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      from_before INTEGER NOT NULL,
      from_after INTEGER NOT NULL,
      to_before INTEGER NOT NULL,
      to_after INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
}

function saldo(provider: ProviderMigrasi, userId: number): number {
  const row = db
    .prepare(`SELECT balance FROM ${PROVIDER_MIGRASI[provider].table} WHERE user_id = ?`)
    .get(userId) as { balance: number } | undefined
  return row?.balance ?? 0
}

export interface HasilMigrasi {
  id: number
  idempotent: boolean
  user_id: number
  from_provider: ProviderMigrasi
  to_provider: ProviderMigrasi
  amount_from: number
  amount_to: number
  amount_rp: number
  sisa_rp_tetap_di_asal: number
  from_before: number
  from_after: number
  to_before: number
  to_after: number
  reason: string
  created_at: string
}

export class MigrasiSaldoError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/**
 * nominal = jumlah dalam satuan provider ASAL (Rp, atau token untuk Seavi).
 * 'semua' = seluruh saldo asal.
 */
export function migrasiSaldo(opts: {
  adminId: number
  userId: number
  from: ProviderMigrasi
  to: ProviderMigrasi
  nominal: number | 'semua'
  reason?: string
  idempotencyKey: string
}): HasilMigrasi {
  ensureMigrasiSaldoTable()
  if (opts.from === opts.to) throw new MigrasiSaldoError(400, 'Provider asal dan tujuan tidak boleh sama')
  if (!opts.idempotencyKey?.trim()) throw new MigrasiSaldoError(400, 'Idempotency key wajib ada')

  const tx = db.transaction((): HasilMigrasi => {
    const lama = db
      .prepare('SELECT * FROM provider_balance_migration WHERE idempotency_key = ?')
      .get(opts.idempotencyKey) as any
    if (lama) {
      return { ...lama, idempotent: true, sisa_rp_tetap_di_asal: 0 }
    }

    const member = db.prepare('SELECT id FROM users WHERE id = ?').get(opts.userId)
    if (!member) throw new MigrasiSaldoError(404, 'Member tidak ditemukan')

    const fromBefore = saldo(opts.from, opts.userId)
    const toBefore = saldo(opts.to, opts.userId)

    let nominal = opts.nominal === 'semua' ? fromBefore : opts.nominal
    if (!Number.isInteger(nominal) || nominal <= 0) {
      throw new MigrasiSaldoError(400, 'Nominal harus bilangan bulat lebih dari 0')
    }
    if (nominal > fromBefore) {
      throw new MigrasiSaldoError(400, `Saldo ${PROVIDER_MIGRASI[opts.from].label} tidak cukup: tersedia ${fromBefore}`)
    }

    // Konversi ke nilai Rp, lalu ke satuan tujuan.
    const nilaiRpDiminta =
      PROVIDER_MIGRASI[opts.from].unit === 'token' ? nominal * SEAVI_TOKEN_PRICE : nominal
    let amountTo: number
    let amountRp: number
    if (PROVIDER_MIGRASI[opts.to].unit === 'token') {
      amountTo = Math.floor(nilaiRpDiminta / SEAVI_TOKEN_PRICE)
      if (amountTo <= 0) {
        throw new MigrasiSaldoError(400, `Nominal kurang dari harga 1 token ARKX SV labs (Rp${SEAVI_TOKEN_PRICE})`)
      }
      amountRp = amountTo * SEAVI_TOKEN_PRICE
    } else {
      amountTo = nilaiRpDiminta
      amountRp = nilaiRpDiminta
    }
    const amountFrom =
      PROVIDER_MIGRASI[opts.from].unit === 'token' ? amountRp / SEAVI_TOKEN_PRICE : amountRp
    const sisa = nilaiRpDiminta - amountRp

    const potong = db
      .prepare(
        `UPDATE ${PROVIDER_MIGRASI[opts.from].table}
         SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP
         WHERE user_id = ? AND balance >= ?`,
      )
      .run(amountFrom, opts.userId, amountFrom)
    if (potong.changes !== 1) throw new MigrasiSaldoError(400, 'Saldo asal tidak cukup')

    db.prepare(
      `INSERT INTO ${PROVIDER_MIGRASI[opts.to].table} (user_id, balance) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = CURRENT_TIMESTAMP`,
    ).run(opts.userId, amountTo)

    const fromAfter = saldo(opts.from, opts.userId)
    const toAfter = saldo(opts.to, opts.userId)
    const ins = db
      .prepare(
        `INSERT INTO provider_balance_migration
           (idempotency_key, admin_id, user_id, from_provider, to_provider,
            amount_from, amount_to, amount_rp, reason, from_before, from_after, to_before, to_after)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        opts.idempotencyKey, opts.adminId, opts.userId, opts.from, opts.to,
        amountFrom, amountTo, amountRp, (opts.reason || '').slice(0, 500),
        fromBefore, fromAfter, toBefore, toAfter,
      )
    const row = db
      .prepare('SELECT * FROM provider_balance_migration WHERE id = ?')
      .get(Number(ins.lastInsertRowid)) as any
    return { ...row, idempotent: false, sisa_rp_tetap_di_asal: sisa }
  })
  return tx()
}

export function saldoSemuaProvider(userId: number) {
  return (Object.keys(PROVIDER_MIGRASI) as ProviderMigrasi[]).map((id) => ({
    id,
    label: PROVIDER_MIGRASI[id].label,
    unit: PROVIDER_MIGRASI[id].unit,
    balance: saldo(id, userId),
  }))
}

export function riwayatMigrasi(limit = 50) {
  ensureMigrasiSaldoTable()
  return db
    .prepare(
      `SELECT m.*, u.email AS user_email, u.name AS user_name, a.email AS admin_email
       FROM provider_balance_migration m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN users a ON a.id = m.admin_id
       ORDER BY m.id DESC LIMIT ?`,
    )
    .all(Math.min(Math.max(limit, 1), 200))
}
