/**
 * Potong & refund saldo Clipper untuk relay render (`/api/public/clipper`).
 *
 * Berbeda dari provider lain yang memotong lewat `/deduct` dari klien, relay
 * Clipper memotong SALDO SENDIRI di server tepat sebelum meneruskan ke cuplik.
 * Jadi member tidak bisa memakai kunci operator tanpa membayar.
 *
 * Urutan: reserve (potong) → panggil upstream → sukses: catat id render;
 * gagal: refund. Refund idempoten (status 'used' → 'refunded'), jadi aman
 * dipanggil di jalur error mana pun. Kuota unlimited juga dikembalikan.
 */
import db from '../db.js'
import { providerUnitCharge } from './providerPricing.js'
import { ensureClipperTables, clipperDayKey, unlimitedUsageDay } from './clipperDb.js'
import { CLIPPER_SERVER_CLIP_PRICE } from '../../shared/pricing.js'

/** Saldo tidak cukup untuk jumlah klip yang diminta. */
export class ClipperInsufficientFunds extends Error {
  readonly balance: number
  readonly required: number
  constructor(balance: number, required: number) {
    super('Saldo Clipper tidak cukup')
    this.name = 'ClipperInsufficientFunds'
    this.balance = balance
    this.required = required
  }
}

export interface ReservedClip {
  usageId: number
  cost: number
  unlimited: boolean
  /** true = biaya ditanggung saldo server (admin), bukan wallet member. */
  serverBilled: boolean
}

/** Tarif satu klip (Rp), minimal 1 supaya tidak pernah gratis karena salah set. */
export function clipperClipPrice(): number {
  return Math.max(1, Math.round(providerUnitCharge('clipper')))
}

/** Tarif klip admin: langsung memotong saldo akun Cuplik server. */
export function clipperServerClipPrice(): number {
  return Math.max(1, Math.round(CLIPPER_SERVER_CLIP_PRICE))
}

function ensureBalanceRow(userId: number): number {
  const row = db.prepare('SELECT balance FROM clipper_balance WHERE user_id = ?').get(userId) as { balance: number } | undefined
  if (row) return row.balance
  db.prepare('INSERT INTO clipper_balance (user_id, balance) VALUES (?, 0)').run(userId)
  return 0
}

/**
 * Potong saldo untuk sejumlah klip sekaligus, dalam satu transaksi.
 *
 * Klip yang masih tercakup paket unlimited harian dicatat biaya 0 dan menambah
 * counter harian. Kalau saldo tidak cukup untuk klip berikutnya, seluruh
 * transaksi dibatalkan (tidak ada potongan separuh) dan melempar
 * `ClipperInsufficientFunds`.
 */
export function reserveClipperRenders(
  userId: number,
  refIds: string[],
  opts: { serverBilled?: boolean } = {},
): ReservedClip[] {
  ensureClipperTables()
  const serverBilled = !!opts.serverBilled
  const price = serverBilled ? clipperServerClipPrice() : clipperClipPrice()
  const day = clipperDayKey()

  return db.transaction(() => {
    let balance = serverBilled ? Number.MAX_SAFE_INTEGER : ensureBalanceRow(userId)

    const unlim = db.prepare('SELECT expires_at, daily_quota FROM clipper_unlimited WHERE user_id = ?').get(userId) as
      | { expires_at: string | null; daily_quota: number }
      | undefined
    const end = unlim?.expires_at ? new Date(String(unlim.expires_at).replace(' ', 'T') + 'Z').getTime() : 0
    const quota = Number(unlim?.daily_quota) || 0
    let usedToday = (db.prepare('SELECT clips FROM clipper_unlimited_usage WHERE user_id = ? AND day = ?').get(userId, day) as { clips: number } | undefined)?.clips || 0
    const unlimitedAktif = !serverBilled && Number.isFinite(end) && end > Date.now() && quota > 0

    const reserved: ReservedClip[] = []
    for (const refId of refIds) {
      let cost = price
      let unlimited = false
      if (unlimitedAktif && usedToday < quota) {
        cost = 0
        unlimited = true
        usedToday += 1
        db.prepare(`
          INSERT INTO clipper_unlimited_usage (user_id, day, clips) VALUES (?, ?, 1)
          ON CONFLICT(user_id, day) DO UPDATE SET clips = clips + 1
        `).run(userId, day)
      } else if (!serverBilled) {
        if (balance < price) throw new ClipperInsufficientFunds(balance, price)
        balance -= price
        db.prepare('UPDATE clipper_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(price, userId)
      }
      // Admin: biaya Rp200 ditanggung akun Cuplik server (upstream sudah
      // memotongnya). Tidak ada saldo/unlimited member yang disentuh.
      const note = serverBilled ? 'server' : unlimited ? `unlimited:${day}` : 'render'
      const ins = db.prepare(
        'INSERT INTO clipper_usage (user_id, kind, ref_id, amount, status, note) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(userId, 'render', refId, cost, 'used', note)
      reserved.push({ usageId: Number(ins.lastInsertRowid), cost, unlimited, serverBilled })
    }
    return reserved
  })()
}

/** Catat id render cuplik pada baris usage setelah upstream menerimanya. */
export function attachClipperRenderId(userId: number, usageId: number, renderId: string): void {
  db.prepare('UPDATE clipper_usage SET ref_id = ? WHERE id = ? AND user_id = ?').run(renderId, usageId, userId)
}

/**
 * Kembalikan biaya satu usage Clipper (saldo atau jatah kuota harian).
 * Idempoten: baris yang sudah 'refunded' tidak dikembalikan dua kali.
 */
export function refundClipperUsage(userId: number, usageId: number): boolean {
  return db.transaction(() => {
    const u = db.prepare('SELECT id, amount, status, note, created_at FROM clipper_usage WHERE id = ? AND user_id = ?').get(usageId, userId) as
      | { id: number; amount: number; status: string; note: string | null; created_at: string | null }
      | undefined
    if (!u || u.status !== 'used') return false

    if (String(u.note || '') === 'server') {
      // Admin: upstream yang mengembalikan Rp200 ke akun Cuplik server. Tidak
      // ada potongan wallet member, jadi jangan mengkredit saldo siapa pun.
      db.prepare("UPDATE clipper_usage SET status = 'refunded' WHERE id = ?").run(usageId)
      return true
    }
    if (Number(u.amount) > 0) {
      db.prepare('UPDATE clipper_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(Number(u.amount), userId)
    } else {
      const note = String(u.note || '')
      const day = note.startsWith('unlimited:') ? note.slice('unlimited:'.length) : unlimitedUsageDay(u)
      db.prepare('UPDATE clipper_unlimited_usage SET clips = MAX(0, clips - 1) WHERE user_id = ? AND day = ?').run(userId, day)
    }
    db.prepare("UPDATE clipper_usage SET status = 'refunded' WHERE id = ?").run(usageId)
    return true
  })()
}

/** Cari usage render milik user berdasarkan id render cuplik (untuk refund saat polling). */
export function findUsageByRenderId(userId: number, renderId: string): { id: number; status: string; amount: number } | undefined {
  return db.prepare(
    "SELECT id, status, amount FROM clipper_usage WHERE user_id = ? AND ref_id = ? AND kind = 'render' ORDER BY id DESC LIMIT 1"
  ).get(userId, renderId) as { id: number; status: string; amount: number } | undefined
}

/** Saldo Clipper saat ini (0 kalau belum punya baris). */
export function clipperBalanceOf(userId: number): number {
  const row = db.prepare('SELECT balance FROM clipper_balance WHERE user_id = ?').get(userId) as { balance: number } | undefined
  return row?.balance ?? 0
}
