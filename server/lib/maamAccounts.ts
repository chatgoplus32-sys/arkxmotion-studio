import { randomUUID } from 'node:crypto'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import {
  decryptMaamSecretEnvelope,
  encryptMaamSecretEnvelope,
  fingerprintMaamSecret,
  isEncryptedMaamSecret,
  decryptMaamSecret,
  maskProxyUrl,
} from './maamCrypto.js'
import type { MaamAccount, MaamCredential, MaamProvider, MaamPublicAccount } from './maamTypes.js'
import type { MuseQuotaDetail } from './maamMuseQuota.js'

ensureMaamTables()

type SecretKind = 'cookie' | 'token' | 'oauth' | 'api_key'

export const MAX_MAAM_ACCOUNTS = 100

interface AccountRow {
  id: number
  user_id: number
  provider_id: string
  alias: string
  email: string | null
  uuid: string
  auth_state: string
  quota_detail: string | null
  timezone: string | null
  cookie_expires_at_ms: number | null
  proxy_url: string | null
  proxy_pool_id: string | null
  vpn_profile_id: number | null
  auto_approve: number
  daily_limit: number
  quota_pause_percent: number
  lightweight_chat: number
  active_cue_agent_uid: string | null
  role: string
  instructions: string
  created_at: string
  updated_at: string
}

function fromRow(row: AccountRow): MaamAccount {
  let proxyUrl: string | null = row.proxy_url
  if (proxyUrl && isEncryptedMaamSecret(proxyUrl)) {
    try { proxyUrl = decryptMaamSecret(proxyUrl) } catch { proxyUrl = null }
  }
  return {
    id: row.id,
    user_id: row.user_id,
    provider: row.provider_id as MaamProvider,
    alias: row.alias,
    // Akun lama yang email-nya ditaruh di alias tetap terbaca.
    email: row.email || (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.alias) ? row.alias : null),
    uuid: row.uuid,
    status_auth: row.auth_state,
    quota_json: row.quota_detail,
    timezone: row.timezone || null,
    cookie_expiry: row.cookie_expires_at_ms ? new Date(row.cookie_expires_at_ms).toISOString() : null,
    proxy_url: proxyUrl,
    proxy_pool_id: row.proxy_pool_id == null || row.proxy_pool_id === '' ? null : Number(row.proxy_pool_id),
    vpn_profile_id: row.vpn_profile_id == null ? null : Number(row.vpn_profile_id),
    auto_approve: Number(row.auto_approve) ? 1 : 0,
    daily_limit: Number(row.daily_limit) || 0,
    quota_pause_percent: Number(row.quota_pause_percent) || 0,
    lightweight_chat: row.lightweight_chat,
    active_agent: row.active_cue_agent_uid,
    role: row.role || '',
    instructions: row.instructions || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function publicOf(row: MaamAccount, hasSecret: boolean): MaamPublicAccount {
  const { quota_json, proxy_url, ...rest } = row
  let quota: unknown = null
  if (quota_json) {
    try { quota = JSON.parse(quota_json) } catch { quota = null }
  }
  return {
    ...rest,
    proxy_url: null,
    proxy_configured: !!proxy_url,
    quota,
    has_secret: hasSecret,
  }
}

const COLUMNS =
  'id, user_id, provider_id, alias, email, uuid, auth_state, quota_detail, timezone, cookie_expires_at_ms, proxy_url, proxy_pool_id, vpn_profile_id, auto_approve, daily_limit, quota_pause_percent, lightweight_chat, active_cue_agent_uid, role, instructions, created_at, updated_at'

export function getMaamAccountRow(userId: number, id: number): MaamAccount {
  const row = db.prepare(`SELECT ${COLUMNS} FROM maam_accounts WHERE id = ? AND user_id = ?`)
    .get(id, userId) as AccountRow | undefined
  if (!row) throw new Error('not found')
  return fromRow(row)
}

function owned(userId: number, id: number): MaamAccount {
  return getMaamAccountRow(userId, id)
}

export function maamAudit(userId: number, accountId: number | null, action: string, ip = ''): void {
  db.prepare('INSERT INTO maam_audit_log (user_id, account_id, action, ip) VALUES (?, ?, ?, ?)')
    .run(userId, accountId, action, ip)
}

export async function listMaamAccounts(userId: number): Promise<MaamPublicAccount[]> {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM maam_accounts WHERE user_id = ? ORDER BY sort_order ASC, id ASC`)
    .all(userId) as AccountRow[]
  const secrets = new Set(
    (db.prepare('SELECT DISTINCT account_id FROM maam_secrets WHERE user_id = ?').all(userId) as { account_id: number }[])
      .map((s) => s.account_id),
  )
  return rows.map((r) => publicOf(fromRow(r), secrets.has(r.id)))
}

export async function createMaamAccount(
  userId: number,
  input: { provider: MaamProvider; alias: string; email?: string; uuid?: string; role?: string; instructions?: string; timezone?: string; dailyLimit?: number; quotaPausePercent?: number },
): Promise<MaamPublicAccount> {
  const count = (db.prepare('SELECT COUNT(*) AS n FROM maam_accounts WHERE user_id = ?')
    .get(userId) as { n: number }).n
  if (count >= MAX_MAAM_ACCOUNTS) throw new Error('ACCOUNT_LIMIT')
  const uuid = input.uuid || randomUUID()
  const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM maam_accounts WHERE user_id = ?')
    .get(userId) as { m: number }).m
  // Email eksplisit menang; bila tidak diisi tapi alias berbentuk email,
  // simpan juga sebagai email (jalur akun lama / form satu kolom).
  const email = String(input.email || '').trim().slice(0, 254) ||
    (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.alias) ? input.alias : null)
  const result = db.prepare(
    `INSERT INTO maam_accounts (user_id, provider_id, alias, email, uuid, auth_state, sort_order, role, instructions, timezone, daily_limit, quota_pause_percent)
     VALUES (?, ?, ?, ?, ?, 'unknown', ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId, input.provider, input.alias, email, uuid, maxOrder + 1,
    String(input.role || '').slice(0, 80),
    String(input.instructions || '').slice(0, 2000),
    String(input.timezone || '').trim().slice(0, 64) || null,
    Math.max(0, Math.min(10000, Number(input.dailyLimit) || 0)),
    Math.max(0, Math.min(100, Number(input.quotaPausePercent) || 0)),
  )
  maamAudit(userId, Number(result.lastInsertRowid), 'account.create')
  return publicOf(owned(userId, Number(result.lastInsertRowid)), false)
}

export async function updateMaamAccount(
  userId: number,
  id: number,
  patch: Partial<Pick<MaamAccount, 'alias' | 'email' | 'proxy_url' | 'lightweight_chat' | 'active_agent' | 'role' | 'instructions' | 'timezone' | 'daily_limit' | 'quota_pause_percent'>>,
): Promise<MaamPublicAccount> {
  owned(userId, id)
  const sets: string[] = []
  const values: unknown[] = []
  if (patch.alias !== undefined) { sets.push('alias = ?'); values.push(patch.alias) }
  if (patch.email !== undefined) {
    sets.push('email = ?')
    values.push(patch.email ? String(patch.email).trim().slice(0, 254) : null)
  }
  if (patch.timezone !== undefined) { sets.push('timezone = ?'); values.push(patch.timezone ? String(patch.timezone).slice(0, 64) : null) }
  if (patch.proxy_url !== undefined) {
    if (patch.proxy_url) {
      sets.push('proxy_url = ?', 'proxy_display = ?')
      values.push(encryptMaamSecretEnvelope(patch.proxy_url).ciphertext, maskProxyUrl(patch.proxy_url))
    } else {
      sets.push('proxy_url = NULL', 'proxy_display = NULL')
    }
  }
  if (patch.lightweight_chat !== undefined) { sets.push('lightweight_chat = ?'); values.push(patch.lightweight_chat) }
  if (patch.active_agent !== undefined) { sets.push('active_cue_agent_uid = ?'); values.push(patch.active_agent) }
  if (patch.daily_limit !== undefined) { sets.push('daily_limit = ?'); values.push(Math.max(0, Math.min(10000, Number(patch.daily_limit) || 0))) }
  if (patch.quota_pause_percent !== undefined) { sets.push('quota_pause_percent = ?'); values.push(Math.max(0, Math.min(100, Number(patch.quota_pause_percent) || 0))) }
  if (patch.role !== undefined) { sets.push('role = ?'); values.push(String(patch.role).slice(0, 80)) }
  if (patch.instructions !== undefined) { sets.push('instructions = ?'); values.push(String(patch.instructions).slice(0, 2000)) }
  if (sets.length > 0) {
    const result = db.prepare(
      `UPDATE maam_accounts SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
    ).run(...values, id, userId)
    if (result.changes === 0) throw new Error('not found')
  }
  maamAudit(userId, id, 'account.update')
  return publicOf(owned(userId, id), hasSecret(userId, id))
}

/**
 * Simpan hasil pemeriksaan status (Uji / refresh latar): auth_state selalu
 * diperbarui; quota_detail hanya ditimpa bila kuota baru berhasil diambil,
 * supaya kegagalan jaringan tidak menghapus kuota lama yang masih tampil.
 */
export async function saveMaamAccountStatus(
  userId: number,
  id: number,
  auth: 'unknown' | 'authenticated' | 'logged_out',
  quota: MuseQuotaDetail | null,
  detectedEmail?: string | null,
): Promise<void> {
  owned(userId, id)
  // Email hasil deteksi otomatis (provider/JWT). Hanya menulis bila email
  // ditemukan dan berbeda — kegagalan deteksi tidak pernah menghapus email
  // yang sudah tersimpan.
  const email = typeof detectedEmail === 'string' ? detectedEmail.trim().slice(0, 254) : ''
  if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    db.prepare(
      'UPDATE maam_accounts SET email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND COALESCE(email, \'\') <> ?',
    ).run(email, id, userId, email)
  }
  if (quota) {
    db.prepare(
      `UPDATE maam_accounts SET auth_state = ?, quota_detail = ?, quota_text = ?, quota_percent = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
    ).run(auth, JSON.stringify(quota), quota.plan_value,
      quota.plan_used_percent !== null && quota.plan_used_percent !== undefined
        ? Math.max(0, Math.min(100, 100 - quota.plan_used_percent))
        : null, id, userId)
  } else {
    db.prepare(
      `UPDATE maam_accounts SET auth_state = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
    ).run(auth, id, userId)
  }
  maamAudit(userId, id, 'account.status')
}

export async function deleteMaamAccount(userId: number, id: number): Promise<void> {
  owned(userId, id)
  db.transaction(() => {
    db.prepare('DELETE FROM maam_secrets WHERE user_id = ? AND account_id = ?').run(userId, id)
    db.prepare('DELETE FROM maam_accounts WHERE user_id = ? AND id = ?').run(userId, id)
    maamAudit(userId, id, 'account.delete')
  })()
}

function hasSecret(userId: number, accountId: number): boolean {
  return !!db.prepare('SELECT 1 FROM maam_secrets WHERE user_id = ? AND account_id = ? LIMIT 1')
    .get(userId, accountId)
}

export async function saveMaamSecret(
  userId: number,
  accountId: number,
  kind: SecretKind,
  plain: string,
): Promise<void> {
  owned(userId, accountId)
  const enc = encryptMaamSecretEnvelope(plain)
  const fingerprint = fingerprintMaamSecret(plain)
  db.transaction(() => {
    db.prepare('DELETE FROM maam_secrets WHERE user_id = ? AND account_id = ? AND kind = ?')
      .run(userId, accountId, kind)
    db.prepare(
      `INSERT INTO maam_secrets (user_id, account_id, kind, ciphertext, iv, auth_tag, fingerprint, key_fp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(userId, accountId, kind, enc.ciphertext, enc.iv, enc.authTag, fingerprint, enc.keyFp || '')
    maamAudit(userId, accountId, `secret.${kind}`)
  })()
}

export async function getMaamCredentials(userId: number, accountId: number): Promise<MaamCredential> {
  owned(userId, accountId)
  const rows = db.prepare('SELECT * FROM maam_secrets WHERE user_id = ? AND account_id = ?')
    .all(userId, accountId) as {
      kind: SecretKind
      ciphertext: string
      iv: string
      auth_tag: string
      key_fp: string
    }[]
  const creds: MaamCredential = {}
  for (const row of rows) {
    const plain = decryptMaamSecretEnvelope({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag })
    if (row.kind === 'cookie') creds.cookies = plain
    else if (row.kind === 'token') creds.token = plain
    else if (row.kind === 'api_key') creds.apiKey = plain
    else if (row.kind === 'oauth') {
      try { creds.oauth = JSON.parse(plain) } catch { creds.oauth = undefined }
    }
  }
  return creds
}
