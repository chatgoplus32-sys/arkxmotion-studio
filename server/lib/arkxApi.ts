/**
 * Inti ARKX API reseller: katalog efektif, API key (hash saja), wallet
 * Rupiah, charge/refund tepat sekali, rate limit per partner.
 *
 * Uang: satu wallet Rupiah (arkx_api_balance). Harga reseller khusus
 * portal: Motion Control Standard Rp1.500, Pro Rp2.500, Omni Flash NexaBot
 * Rp500 per generate; fitur NexaBot lain mengikuti harga member ARKX yang
 * berlaku. Paket unlimited NexaBot Rp25.000/7 hari membuat semua fitur
 * NexaBot Rp0 selama aktif (Motion Control tetap per generate).
 * Plaintext API key tidak pernah disimpan atau dilog; yang disimpan hanya
 * hash SHA-256 + prefix + 4 karakter terakhir untuk tampilan.
 */
import crypto from 'crypto'
import db from '../db.js'
import {
  ARKX_API_FIRST_TOPUP_DEDUCTION,
  ARKX_API_KEY_PREFIX,
  ARKX_API_MODELS,
  ARKX_API_NEXABOT_UNLIMITED_DAYS,
  ARKX_API_NEXABOT_UNLIMITED_PRICE,
  findArkxApiModel,
  type ArkxApiModel,
} from '../../shared/arkxApi.js'
import {
  NEXABOT_PRICING_SETTING_KEYS,
  nexabotPriceForModel,
  parseNexabotPricing,
} from '../../shared/pricing.js'

export interface ArkxApiCatalogueItem extends ArkxApiModel {
  /** Harga efektif Rupiah per generate (override admin bila ada). */
  price: number
}

function effectiveNexabotMemberPrice(): number {
  const keys = NEXABOT_PRICING_SETTING_KEYS
  const rows = db.prepare(
    `SELECT key, value FROM app_settings WHERE key IN (${keys.map(() => '?').join(', ')})`,
  ).all(...keys) as { key: string; value: string }[]
  const settings: Record<string, string> = {}
  for (const row of rows) settings[row.key] = row.value
  return parseNexabotPricing(settings).price
}

export function arkxApiCatalogue(): ArkxApiCatalogueItem[] {
  return ARKX_API_MODELS.map((m) => ({ ...m, price: arkxApiPrice(m.id) ?? m.basePrice }))
}

export function arkxApiPrice(modelId: string): number | null {
  const model = findArkxApiModel(modelId)
  if (!model) return null
  // Motion Control + Omni Flash: harga reseller flat dari katalog bersama,
  // sengaja tidak memakai providerUnitCharge/harga member.
  if (model.provider === 'dirghi' || model.id === 'omni_flash') return model.basePrice
  // Fitur NexaBot lain: harga katalog member ARKX yang berlaku
  // (default Rp150, ElevenLabs Rp30).
  return nexabotPriceForModel(
    model.id === 'nexabot_elevenlabs' ? 'elevenlabs' : model.id,
    effectiveNexabotMemberPrice(),
  )
}

// ── Paket unlimited NexaBot reseller ────────────────────────────────────────
export interface ArkxNexabotPackageRow {
  id: number
  partner_id: number
  user_id: number | null
  amount: number
  days: number
  started_at: string
  expires_at: string
  created_at: string
}

export function arkxNexabotPackageForPartner(partnerId: number): ArkxNexabotPackageRow | undefined {
  return db.prepare(
    'SELECT * FROM arkx_api_package WHERE partner_id = ? ORDER BY datetime(expires_at) DESC, id DESC LIMIT 1',
  ).get(partnerId) as ArkxNexabotPackageRow | undefined
}

export function arkxNexabotPackageActive(partnerId: number, now = new Date()): ArkxNexabotPackageRow | null {
  const row = arkxNexabotPackageForPartner(partnerId)
  if (!row) return null
  return new Date(row.expires_at).getTime() > now.getTime() ? row : null
}

export function arkxNexabotPackagePayload(partnerId: number) {
  const row = arkxNexabotPackageForPartner(partnerId)
  const active = !!row && new Date(row.expires_at).getTime() > Date.now()
  return {
    active,
    price: ARKX_API_NEXABOT_UNLIMITED_PRICE,
    days: ARKX_API_NEXABOT_UNLIMITED_DAYS,
    expiresAt: row?.expires_at || null,
    scope: 'nexabot',
  }
}

/**
 * Beli/perpanjang paket dari saldo wallet: potong tepat sekali + ledger.
 * Beli lagi saat aktif memperpanjang 7 hari dari expiry aktif; bila sudah
 * kedaluwarsa, 7 hari dari sekarang. Null bila saldo tidak cukup.
 */
export function buyArkxNexabotPackage(partner: ArkxPartnerRow): {
  balance: number
  expiresAt: string
  extended: boolean
} | null {
  const run = db.transaction(() => {
    ensureArkxApiBalanceForPartner(partner)
    const deducted = db.prepare(
      'UPDATE arkx_api_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE partner_id = ? AND balance >= ?',
    ).run(ARKX_API_NEXABOT_UNLIMITED_PRICE, partner.id, ARKX_API_NEXABOT_UNLIMITED_PRICE)
    if (deducted.changes === 0) return null
    const now = new Date()
    const current = arkxNexabotPackageForPartner(partner.id)
    const currentExpiry = current ? new Date(current.expires_at).getTime() : 0
    const extended = currentExpiry > now.getTime()
    const base = extended ? currentExpiry : now.getTime()
    const expiresAt = new Date(base + ARKX_API_NEXABOT_UNLIMITED_DAYS * 24 * 60 * 60 * 1000).toISOString()
    db.prepare(
      `INSERT INTO arkx_api_package (partner_id, user_id, amount, days, started_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(partner.id, partner.user_id, ARKX_API_NEXABOT_UNLIMITED_PRICE, ARKX_API_NEXABOT_UNLIMITED_DAYS, now.toISOString(), expiresAt)
    const balance = ensureArkxApiBalanceForPartner(partner)
    db.prepare(
      `INSERT INTO arkx_api_ledger (user_id, partner_id, delta, balance_after, reason)
       VALUES (?, ?, ?, ?, 'package_purchase')`,
    ).run(partner.user_id, partner.id, -ARKX_API_NEXABOT_UNLIMITED_PRICE, balance)
    return { balance, expiresAt, extended }
  })
  return run()
}

export function hashArkxApiKey(plaintext: string): string {
  return crypto.createHash('sha256').update(String(plaintext), 'utf8').digest('hex')
}

export function generateArkxApiKey(): { plaintext: string; keyHash: string; prefix: string; last4: string } {
  const secret = crypto.randomBytes(24).toString('base64url')
  const plaintext = `${ARKX_API_KEY_PREFIX}${secret}`
  return {
    plaintext,
    keyHash: hashArkxApiKey(plaintext),
    prefix: ARKX_API_KEY_PREFIX,
    last4: plaintext.slice(-4),
  }
}

export interface ArkxPartnerRow {
  id: number
  /** Member lama yang terhubung; null untuk akun portal mandiri. */
  user_id: number | null
  /** Akun portal mandiri; null untuk partner member lama. */
  account_id: number | null
  platform_type: string
  estimated_renders_per_day: string
  platform_name: string
  platform_url: string
  pic_contact: string
  integration_plan: string
  status: 'pending' | 'approved' | 'rejected' | 'suspended'
  admin_note: string
  reviewed_by: number | null
  reviewed_at: string | null
  concurrent_limit: number
  created_at: string
  updated_at: string
}

export function partnerForUser(userId: number): ArkxPartnerRow | undefined {
  return db.prepare('SELECT * FROM arkx_api_partner WHERE user_id = ?').get(userId) as
    | ArkxPartnerRow
    | undefined
}

export function partnerForAccount(accountId: number): ArkxPartnerRow | undefined {
  return db.prepare('SELECT * FROM arkx_api_partner WHERE account_id = ?').get(accountId) as
    | ArkxPartnerRow
    | undefined
}

export function partnerById(partnerId: number): ArkxPartnerRow | undefined {
  return db.prepare('SELECT * FROM arkx_api_partner WHERE id = ?').get(partnerId) as
    | ArkxPartnerRow
    | undefined
}

/**
 * Saldo dimiliki partner (bukan member), supaya reseller akun portal tanpa
 * akun member tetap punya wallet. Baris lama yang hanya punya user_id
 * ditautkan ke partner saat pertama disentuh.
 */
export function ensureArkxApiBalanceForPartner(partner: Pick<ArkxPartnerRow, 'id' | 'user_id'>): number {
  const byPartner = db.prepare('SELECT balance FROM arkx_api_balance WHERE partner_id = ?').get(partner.id) as
    | { balance: number }
    | undefined
  if (byPartner) return byPartner.balance
  if (partner.user_id) {
    const legacy = db.prepare('SELECT id, balance FROM arkx_api_balance WHERE user_id = ?').get(partner.user_id) as
      | { id: number; balance: number }
      | undefined
    if (legacy) {
      db.prepare('UPDATE arkx_api_balance SET partner_id = ? WHERE id = ? AND partner_id IS NULL').run(partner.id, legacy.id)
      return legacy.balance
    }
  }
  db.prepare('INSERT OR IGNORE INTO arkx_api_balance (partner_id, user_id, balance) VALUES (?, ?, 0)').run(
    partner.id,
    partner.user_id,
  )
  const row = db.prepare('SELECT balance FROM arkx_api_balance WHERE partner_id = ?').get(partner.id) as {
    balance: number
  }
  return row.balance
}

/** True bila partner belum pernah punya top up approved (top up pertama). */
export function arkxApiIsFirstTopup(partnerId: number | null, userId: number | null, excludeTopupId?: number): boolean {
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM arkx_api_topup
      WHERE status = 'approved'
        AND (? IS NULL OR id <> ?)
        AND ((? IS NOT NULL AND partner_id = ?) OR (? IS NOT NULL AND user_id = ?))`,
  ).get(excludeTopupId ?? null, excludeTopupId ?? null, partnerId, partnerId, userId, userId) as { n: number }
  return row.n === 0
}

/**
 * Kredit saldo untuk satu top up ARKX API, ditentukan saat approval:
 * top up pertama yang approved dipotong Rp50rb dari nominal dasar
 * (150rb -> saldo 100rb, 200rb -> 150rb; kode unik tidak ikut dikredit),
 * top up berikutnya dikredit penuh sesuai nominal terbayar.
 * Pending ganda aman: semua pengajuan sebelum ada yang approved wajib
 * >= Rp150rb di endpoint pembuatan, dan hanya approval pertama yang
 * kena potongan.
 */
export function arkxApiTopupCredit(row: {
  id: number
  partner_id: number | null
  user_id: number | null
  amount: number
  amount_total?: number | null
}, paidAmount?: number): { credit: number; isFirst: boolean } {
  const partnerId = row.partner_id ?? (row.user_id ? partnerForUser(row.user_id)?.id ?? null : null)
  const isFirst = arkxApiIsFirstTopup(partnerId, row.user_id, row.id)
  const credit = isFirst
    ? Math.max(0, Number(row.amount || 0) - ARKX_API_FIRST_TOPUP_DEDUCTION)
    : Number(paidAmount ?? row.amount_total ?? row.amount) || 0
  return { credit, isFirst }
}

export function ensureArkxApiBalance(userId: number): number {
  db.prepare('INSERT OR IGNORE INTO arkx_api_balance (user_id, balance) VALUES (?, 0)').run(userId)
  const row = db.prepare('SELECT balance FROM arkx_api_balance WHERE user_id = ?').get(userId) as {
    balance: number
  }
  return row.balance
}

export interface ArkxKeyAuth {
  partner: ArkxPartnerRow
  apiKeyId: number
  userId: number | null
}

export type ArkxKeyAuthResult =
  | { ok: true; auth: ArkxKeyAuth }
  | { ok: false; status: number; code: string; error: string }

/** Autentikasi API eksternal dari plaintext key (Bearer / X-API-Key). */
export function authenticateArkxApiKey(plaintext: string | null | undefined): ArkxKeyAuthResult {
  const key = String(plaintext || '').trim()
  if (!key) {
    return { ok: false, status: 401, code: 'API_KEY_REQUIRED', error: 'API key wajib dikirim lewat header Authorization: Bearer atau X-API-Key.' }
  }
  if (!key.startsWith(ARKX_API_KEY_PREFIX)) {
    return { ok: false, status: 401, code: 'INVALID_API_KEY', error: 'API key tidak valid.' }
  }
  const row = db.prepare(
    `SELECT k.id AS key_id, k.revoked_at, p.*
       FROM arkx_api_key k
       JOIN arkx_api_partner p ON p.id = k.partner_id
      WHERE k.key_hash = ?`,
  ).get(hashArkxApiKey(key)) as (ArkxPartnerRow & { key_id: number; revoked_at: string | null }) | undefined
  if (!row) {
    return { ok: false, status: 401, code: 'INVALID_API_KEY', error: 'API key tidak valid.' }
  }
  if (row.revoked_at) {
    return { ok: false, status: 401, code: 'API_KEY_REVOKED', error: 'API key sudah dicabut.' }
  }
  if (row.status === 'suspended') {
    return { ok: false, status: 403, code: 'PARTNER_SUSPENDED', error: 'Akun partner sedang ditangguhkan. Hubungi admin ARKX.' }
  }
  if (row.status !== 'approved') {
    return { ok: false, status: 403, code: 'PARTNER_NOT_APPROVED', error: 'Akun partner belum disetujui admin.' }
  }
  db.prepare('UPDATE arkx_api_key SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?').run(row.key_id)
  const { key_id, revoked_at: _revoked, ...partner } = row
  return { ok: true, auth: { partner: partner as ArkxPartnerRow, apiKeyId: key_id, userId: row.user_id } }
}

// ── Rate limit per partner (in-memory, per instance) ────────────────────────
const rateBuckets = new Map<string, number[]>()

export function checkArkxRateLimit(
  bucketKey: string,
  limitPerMinute: number,
  now = Date.now(),
): { ok: boolean; retryAfterSeconds: number } {
  const windowStart = now - 60_000
  const hits = (rateBuckets.get(bucketKey) || []).filter((t) => t > windowStart)
  if (hits.length >= limitPerMinute) {
    const retryAfterSeconds = Math.max(1, Math.ceil((hits[0] + 60_000 - now) / 1000))
    rateBuckets.set(bucketKey, hits)
    return { ok: false, retryAfterSeconds }
  }
  hits.push(now)
  rateBuckets.set(bucketKey, hits)
  return { ok: true, retryAfterSeconds: 0 }
}

export function resetArkxRateLimitsForTest(): void {
  rateBuckets.clear()
}

export function activeTaskCount(partnerId: number): number {
  const row = db.prepare(
    "SELECT COUNT(*) AS n FROM arkx_api_task WHERE partner_id = ? AND status = 'processing'",
  ).get(partnerId) as { n: number }
  return row.n
}

export interface ArkxTaskRow {
  id: string
  partner_id: number
  user_id: number | null
  api_key_id: number | null
  model: string
  provider: string
  status: 'processing' | 'success' | 'failed'
  upstream_task_id: string
  upstream_account_id: string
  upstream_kind: string
  result_url: string
  result_data: string
  package_covered: number
  error: string
  charge_amount: number
  charged: number
  refunded: number
  idempotency_key: string | null
  created_at: string
  updated_at: string
}

/**
 * Potong saldo tepat sekali + buat baris task dalam satu transaksi.
 * Mengembalikan null bila saldo tidak cukup (tidak ada yang berubah).
 */
export function chargeArkxApiTask(opts: {
  taskId: string
  partner: ArkxPartnerRow
  apiKeyId: number
  model: string
  provider?: string
  upstreamKind?: string
  packageCovered?: boolean
  price: number
  idempotencyKey?: string | null
}): ArkxTaskRow | null {
  const run = db.transaction((): ArkxTaskRow | null => {
    ensureArkxApiBalanceForPartner(opts.partner)
    const deducted = db.prepare(
      'UPDATE arkx_api_balance SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP WHERE partner_id = ? AND balance >= ?',
    ).run(opts.price, opts.partner.id, opts.price)
    if (deducted.changes === 0) return null
    db.prepare(
      `INSERT INTO arkx_api_task
         (id, partner_id, user_id, api_key_id, model, provider, upstream_kind, package_covered, status, charge_amount, charged, refunded, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, 1, 0, ?)`,
    ).run(
      opts.taskId,
      opts.partner.id,
      opts.partner.user_id,
      opts.apiKeyId,
      opts.model,
      opts.provider || 'dirghi',
      opts.upstreamKind || '',
      opts.packageCovered ? 1 : 0,
      opts.price,
      opts.idempotencyKey || null,
    )
    const balanceAfter = ensureArkxApiBalanceForPartner(opts.partner)
    db.prepare(
      `INSERT INTO arkx_api_ledger (user_id, partner_id, task_id, delta, balance_after, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      opts.partner.user_id,
      opts.partner.id,
      opts.taskId,
      -opts.price,
      balanceAfter,
      opts.packageCovered ? 'package_charge' : 'charge',
    )
    return db.prepare('SELECT * FROM arkx_api_task WHERE id = ?').get(opts.taskId) as ArkxTaskRow
  })
  return run()
}

/**
 * Refund tepat sekali: hanya task yang sudah terpotong dan belum direfund
 * yang dikreditkan kembali. Panggilan kedua adalah no-op.
 */
export function refundArkxApiTask(taskId: string, errorMessage: string): boolean {
  const run = db.transaction((): boolean => {
    const task = db.prepare('SELECT * FROM arkx_api_task WHERE id = ?').get(taskId) as
      | ArkxTaskRow
      | undefined
    if (!task || !task.charged || task.refunded) return false
    if (task.charge_amount <= 0) {
      // Tercakup paket unlimited: tidak ada uang yang perlu dikembalikan.
      const changed = db.prepare(
        `UPDATE arkx_api_task SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'processing'`,
      ).run(errorMessage.slice(0, 500), taskId)
      return changed.changes > 0
    }
    const changed = db.prepare(
      `UPDATE arkx_api_task
          SET status = 'failed', refunded = 1, error = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND charged = 1 AND refunded = 0`,
    ).run(errorMessage.slice(0, 500), taskId)
    if (changed.changes === 0) return false
    const partner = partnerById(task.partner_id)
    if (partner) ensureArkxApiBalanceForPartner(partner)
    db.prepare(
      'UPDATE arkx_api_balance SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE partner_id = ?',
    ).run(task.charge_amount, task.partner_id)
    const balanceAfter = partner ? ensureArkxApiBalanceForPartner(partner) : 0
    db.prepare(
      `INSERT INTO arkx_api_ledger (user_id, partner_id, task_id, delta, balance_after, reason)
       VALUES (?, ?, ?, ?, ?, 'refund')`,
    ).run(task.user_id, task.partner_id, taskId, task.charge_amount, balanceAfter)
    return true
  })
  return run()
}

export function arkxTaskForPartner(taskId: string, partnerId: number): ArkxTaskRow | undefined {
  return db.prepare('SELECT * FROM arkx_api_task WHERE id = ? AND partner_id = ?').get(taskId, partnerId) as
    | ArkxTaskRow
    | undefined
}
