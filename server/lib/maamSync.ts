import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'

ensureMaamTables()

const MAGIC = 'MAAM_SYNC'
const VERSION = 1
const ITERATIONS = 120_000
const MAX_BYTES = 16 * 1024 * 1024

function key(passphrase: string, salt: Buffer): Buffer {
  return pbkdf2Sync(passphrase, salt, ITERATIONS, 32, 'sha256')
}

interface BundlePayload {
  accounts: Record<string, unknown>[]
  secrets: Record<string, unknown>[]
  groups: Record<string, unknown>[]
  messages: Record<string, unknown>[]
  groupMembers?: Record<string, unknown>[]
}

export async function exportMaamBundle(
  userId: number,
  passphrase: string,
  options?: { includeProxy?: boolean },
): Promise<{ filename: string; bytes: Buffer; accountCount: number }> {
  // Bundle berisi ciphertext secret semua akun — passphrase pendek (dulu
  // minimal 4) bisa di-brute-force offline. Import tetap menerima passphrase
  // berapa pun panjangnya supaya bundle lama tetap bisa dibuka.
  if (String(passphrase).length < 12) throw new Error('Passphrase minimal 12 karakter')
  const accountRows = db.prepare('SELECT * FROM maam_accounts WHERE user_id = ?').all(userId) as Record<string, unknown>[]
  // Checkbox "Sertakan konfigurasi proxy" harus jujur: tanpa centang,
  // kolom proxy tidak ikut bundle sama sekali.
  if (!options?.includeProxy) {
    for (const a of accountRows) {
      delete a.proxy_url
      delete a.proxy_display
      delete a.proxy_pool_id
    }
  }
  const payload: BundlePayload = {
    accounts: accountRows,
    secrets: db.prepare('SELECT account_id, kind, ciphertext, iv, auth_tag, fingerprint, key_fp FROM maam_secrets WHERE user_id = ?')
      .all(userId) as Record<string, unknown>[],
    groups: db.prepare('SELECT * FROM maam_groups WHERE user_id = ?').all(userId) as Record<string, unknown>[],
    messages: db.prepare('SELECT group_id, role, text FROM maam_messages WHERE user_id = ?').all(userId) as Record<string, unknown>[],
    groupMembers: db.prepare('SELECT group_id, account_id, role, instructions FROM maam_group_members WHERE user_id = ?')
      .all(userId) as Record<string, unknown>[],
  }
  const salt = randomBytes(16)
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(passphrase, salt), nonce)
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const envelope = {
    magic: MAGIC,
    version: VERSION,
    kdf: 'pbkdf2-sha256',
    iterations: ITERATIONS,
    cipher: 'aes-256-gcm',
    createdAtMs: Date.now(),
    sourcePlatform: 'web',
    accountCount: payload.accounts.length,
    salt: salt.toString('base64'),
    nonce: nonce.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  }
  return {
    filename: `arkxmotion-maam-${Date.now()}.maam`,
    bytes: Buffer.from(JSON.stringify(envelope), 'utf8'),
    accountCount: payload.accounts.length,
  }
}

export async function importMaamBundle(
  userId: number,
  bytes: Buffer,
  passphrase: string,
): Promise<{ accounts: number; groups: number; conflicts: string[] }> {
  if (bytes.length > MAX_BYTES) throw new Error('Ukuran bundle melebihi batas 16 MB')
  let envelope: any
  try { envelope = JSON.parse(bytes.toString('utf8')) } catch { throw new Error('Bundle tidak valid') }
  if (envelope?.magic !== MAGIC || envelope?.version !== VERSION || envelope?.cipher !== 'aes-256-gcm') {
    throw new Error('Bundle tidak dikenal')
  }
  if (envelope.iterations < 10_000 || envelope.iterations > 1_000_000) throw new Error('Iterations tidak valid')
  const salt = Buffer.from(envelope.salt, 'base64')
  const nonce = Buffer.from(envelope.nonce, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key(passphrase, salt), nonce)
  decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'))
  let payload: BundlePayload
  try {
    const plain = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ])
    payload = JSON.parse(plain.toString('utf8'))
  } catch {
    throw new Error('Passphrase salah atau bundle rusak')
  }
  // Struktur payload harus array — bundle asing/rusak ditolak sebelum tulis DB.
  for (const key of ['accounts', 'secrets', 'groups', 'messages'] as const) {
    if (!Array.isArray((payload as any)[key])) throw new Error('Bundle tidak valid')
  }
  if (payload.accounts.length > 200 || payload.secrets.length > 2000 || payload.groups.length > 200) {
    throw new Error('Bundle tidak valid')
  }

  const conflicts: string[] = []
  const groupIdMap = new Map<number, number>()
  const accountIdMap = new Map<number, number>()
  let accounts = 0
  db.transaction(() => {
    // Batas yang sama dengan createMaamAccount (100/user) — import bundle
    // tidak boleh menjadi jalan pintas menembus batas itu.
    let totalAkun = (db.prepare('SELECT COUNT(*) AS n FROM maam_accounts WHERE user_id = ?').get(userId) as { n: number }).n
    for (const a of payload.accounts) {
      const uuid = String(a.uuid || '')
      const existing = uuid
        ? db.prepare('SELECT id FROM maam_accounts WHERE user_id = ? AND uuid = ?').get(userId, uuid) as { id: number } | undefined
        : undefined
      if (existing) {
        conflicts.push(uuid)
        // Akun yang sudah ada tetap dipetakan agar anggota grup hasil
        // import menunjuk akun yang benar, bukan hilang.
        if (a.id != null) accountIdMap.set(Number(a.id), existing.id)
        continue
      }
      const providerId = String(a.provider_id || a.provider || 'muse')
      const authState = String(a.auth_state || a.status_auth || 'unknown')
      const quotaDetail = a.quota_detail ?? a.quota_json ?? null
      const cookieMs = a.cookie_expires_at_ms ?? (a.cookie_expiry ? Date.parse(String(a.cookie_expiry)) : null)
      const result = db.prepare(
        `INSERT INTO maam_accounts (user_id, provider_id, alias, uuid, auth_state, quota_detail, cookie_expires_at_ms, proxy_url, proxy_display, proxy_pool_id, lightweight_chat, active_cue_agent_uid, role, instructions, sort_order, email, timezone, daily_limit, quota_pause_percent, auto_approve)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      ).run(
        userId, providerId, String(a.alias || ''), uuid, authState,
        quotaDetail == null ? null : String(quotaDetail),
        cookieMs == null || Number.isNaN(Number(cookieMs)) ? null : Number(cookieMs),
        a.proxy_url == null ? null : String(a.proxy_url),
        a.proxy_display == null ? null : String(a.proxy_display),
        a.proxy_pool_id == null ? null : String(a.proxy_pool_id),
        Number(a.lightweight_chat || 0),
        (a.active_cue_agent_uid ?? a.active_agent) == null ? null : String(a.active_cue_agent_uid ?? a.active_agent),
        String(a.role || ''), String(a.instructions || ''),
        a.email == null ? null : String(a.email),
        a.timezone == null ? null : String(a.timezone),
        Number(a.daily_limit || 0),
        Number(a.quota_pause_percent || 0),
        Number(a.auto_approve || 0),
      )
      const newId = Number(result.lastInsertRowid)
      if (a.id != null) accountIdMap.set(Number(a.id), newId)
      accounts++
      totalAkun++
      if (totalAkun > 100) throw new Error('ACCOUNT_LIMIT')
      for (const s of payload.secrets.filter((x) => Number(x.account_id) === Number(a.id))) {
        db.prepare(
          `INSERT INTO maam_secrets (user_id, account_id, kind, ciphertext, iv, auth_tag, fingerprint, key_fp)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(userId, newId, String(s.kind), String(s.ciphertext), String(s.iv), String(s.auth_tag), String(s.fingerprint || ''), String(s.key_fp || ''))
      }
    }
    for (const g of payload.groups) {
      const result = db.prepare(
        `INSERT INTO maam_groups (user_id, name, workflow, max_relay_hops) VALUES (?, ?, ?, ?)`,
      ).run(userId, String(g.name || 'Grup'), String(g.workflow || 'parallel'), Number(g.max_relay_hops || 2))
      groupIdMap.set(Number(g.id), Number(result.lastInsertRowid))
      for (const member of (payload.groupMembers || []).filter((x) => Number(x.group_id) === Number(g.id))) {
        const newAccountId = accountIdMap.get(Number(member.account_id))
        if (!newAccountId) continue
        db.prepare(
          `INSERT INTO maam_group_members (user_id, group_id, account_id, role, instructions) VALUES (?, ?, ?, ?, ?)`,
        ).run(userId, Number(result.lastInsertRowid), newAccountId, String(member.role || ''), String(member.instructions || ''))
      }
      for (const m of payload.messages.filter((x) => Number(x.group_id) === Number(g.id))) {
        db.prepare(
          `INSERT INTO maam_messages (user_id, group_id, account_id, role, text) VALUES (?, ?, ?, ?, ?)`,
        ).run(userId, Number(result.lastInsertRowid), null, String(m.role || 'agent'), String(m.text || ''))
      }
    }
  })()

  return { accounts, groups: groupIdMap.size, conflicts }
}
