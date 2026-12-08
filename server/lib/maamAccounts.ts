import { randomUUID } from 'node:crypto'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import { decryptMaamSecret, encryptMaamSecret, fingerprintMaamSecret } from './maamCrypto.js'
import type { MaamAccount, MaamCredential, MaamProvider, MaamPublicAccount } from './maamTypes.js'

ensureMaamTables()

type SecretKind = 'cookie' | 'token' | 'oauth' | 'api_key'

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

function owned(userId: number, id: number): MaamAccount {
  const row = db.prepare('SELECT * FROM maam_accounts WHERE id = ? AND user_id = ?')
    .get(id, userId) as MaamAccount | undefined
  if (!row) throw new Error('not found')
  return row
}

export function maamAudit(userId: number, accountId: number | null, action: string, ip = ''): void {
  db.prepare('INSERT INTO maam_audit_log (user_id, account_id, action, ip) VALUES (?, ?, ?, ?)')
    .run(userId, accountId, action, ip)
}

export async function listMaamAccounts(userId: number): Promise<MaamPublicAccount[]> {
  const rows = db.prepare('SELECT * FROM maam_accounts WHERE user_id = ? ORDER BY id DESC')
    .all(userId) as MaamAccount[]
  const secrets = new Set(
    (db.prepare('SELECT DISTINCT account_id FROM maam_secrets WHERE user_id = ?').all(userId) as { account_id: number }[])
      .map((s) => s.account_id),
  )
  return rows.map((r) => publicOf(r, secrets.has(r.id)))
}

export async function createMaamAccount(
  userId: number,
  input: { provider: MaamProvider; alias: string; uuid?: string; role?: string; instructions?: string },
): Promise<MaamPublicAccount> {
  const uuid = input.uuid || randomUUID()
  const result = db.prepare(
    `INSERT INTO maam_accounts (user_id, provider, alias, uuid, status_auth, role, instructions)
     VALUES (?, ?, ?, ?, 'unknown', ?, ?)`,
  ).run(userId, input.provider, input.alias, uuid, String(input.role || '').slice(0, 80), String(input.instructions || '').slice(0, 2000))
  maamAudit(userId, Number(result.lastInsertRowid), 'account.create')
  return publicOf(owned(userId, Number(result.lastInsertRowid)), false)
}

export async function updateMaamAccount(
  userId: number,
  id: number,
  patch: Partial<Pick<MaamAccount, 'alias' | 'proxy_url' | 'lightweight_chat' | 'active_agent' | 'role' | 'instructions'>>,
): Promise<MaamPublicAccount> {
  owned(userId, id)
  const fields: string[] = []
  const values: unknown[] = []
  for (const key of ['alias', 'proxy_url', 'lightweight_chat', 'active_agent', 'role', 'instructions'] as const) {
    if (patch[key] !== undefined) {
      fields.push(`${key} = ?`)
      values.push(patch[key])
    }
  }
  if (fields.length === 0) return publicOf(owned(userId, id), hasSecret(userId, id))
  values.push(id, userId)
  const result = db.prepare(
    `UPDATE maam_accounts SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
  ).run(...values)
  if (result.changes === 0) throw new Error('not found')
  maamAudit(userId, id, 'account.update')
  return publicOf(owned(userId, id), hasSecret(userId, id))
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
  const enc = encryptMaamSecret(plain)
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
    const plain = decryptMaamSecret({
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.auth_tag,
      keyFp: row.key_fp || undefined,
    })
    if (row.kind === 'cookie') creds.cookies = plain
    else if (row.kind === 'token') creds.token = plain
    else if (row.kind === 'api_key') creds.apiKey = plain
    else if (row.kind === 'oauth') {
      try { creds.oauth = JSON.parse(plain) } catch { creds.oauth = undefined }
    }
  }
  return creds
}
