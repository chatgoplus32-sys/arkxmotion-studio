// Empat session Nexabot milik operator. Satu session = satu akun upstream.
// Kredensial dienkripsi di DB; tampilan admin tidak pernah membawa rahasia.
import db from '../db.js'
import { decryptCredential, credentialFingerprint, encryptCredential } from './sessionCrypto.js'
import { serverAccounts } from './nexabotAccounts.js'

export const SESSION_IDS = [
  'NEXABOT_SESSION_1', 'NEXABOT_SESSION_2', 'NEXABOT_SESSION_3', 'NEXABOT_SESSION_4',
] as const

export interface StoredSession {
  id: string
  label: string
  authenticationType: string
  secret: string
  apiKey: string
  healthStatus: string
  verifiedConcurrencyLimit: number
  enabled: boolean
  paused: boolean
}

export interface SessionView {
  id: string
  label: string
  authenticationType: string
  connectionStatus: string
  healthStatus: string
  verifiedConcurrencyLimit: number
  expirationStatus: string
  enabled: boolean
  paused: boolean
  lastAuthenticatedAt: number | null
  lastSuccessAt: number | null
  lastErrorAt: number | null
  lastErrorCode: string | null
  credentialFingerprint: string
}

interface Credentials { secret: string; apiKey: string }

function encryptionKey(): string {
  const key = process.env.NEXABOT_SESSION_ENCRYPTION_KEY || ''
  if (!key) throw new Error('NEXABOT_SESSION_ENCRYPTION_KEY is required')
  return key
}

function decode(row: any): Credentials {
  let raw: string
  try {
    raw = decryptCredential(row.encrypted_credentials, encryptionKey())
  } catch {
    // Jangan pernah mengirim ciphertext sebagai kredensial: gagalkan jelas.
    throw new Error(`Kredensial session ${row.id} tidak bisa didekripsi — periksa NEXABOT_SESSION_ENCRYPTION_KEY`)
  }
  try {
    const parsed = JSON.parse(raw)
    return { secret: String(parsed?.secret || ''), apiKey: String(parsed?.apiKey || '') }
  } catch {
    // Format lama satu kredensial: seluruh nilai terdekripsi adalah secret.
    return { secret: raw, apiKey: '' }
  }
}

export function upsertSession(input: {
  id: string
  label: string
  authenticationType: string
  secret: string
  apiKey?: string
}): void {
  const now = Date.now()
  const payload = encryptCredential(JSON.stringify({
    secret: String(input.secret || ''), apiKey: String(input.apiKey || ''),
  }), encryptionKey())
  db.prepare(
    `INSERT INTO nexabot_session (id, label, authentication_type, encrypted_credentials, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       label = excluded.label,
       authentication_type = excluded.authentication_type,
       encrypted_credentials = excluded.encrypted_credentials,
       updated_at = excluded.updated_at`,
  ).run(input.id, input.label, input.authenticationType, payload, now, now)
}

export function getSession(id: string): StoredSession | null {
  const row = db.prepare('SELECT * FROM nexabot_session WHERE id = ?').get(id) as any
  if (!row) return null
  const credentials = decode(row)
  return {
    id: row.id,
    label: row.label,
    authenticationType: row.authentication_type,
    secret: credentials.secret,
    apiKey: credentials.apiKey,
    healthStatus: row.health_status,
    verifiedConcurrencyLimit: Number(row.verified_concurrency_limit) || 1,
    enabled: !!row.enabled,
    paused: !!row.paused,
  }
}

export function listSessions(): SessionView[] {
  const rows = db.prepare('SELECT * FROM nexabot_session ORDER BY id').all() as any[]
  return rows.map((row) => {
    const credentials = decode(row)
    return {
      id: row.id,
      label: row.label,
      authenticationType: row.authentication_type,
      connectionStatus: row.connection_status,
      healthStatus: row.health_status,
      verifiedConcurrencyLimit: Number(row.verified_concurrency_limit) || 1,
      expirationStatus: row.expiration_status,
      enabled: !!row.enabled,
      paused: !!row.paused,
      lastAuthenticatedAt: row.last_authenticated_at ?? null,
      lastSuccessAt: row.last_success_at ?? null,
      lastErrorAt: row.last_error_at ?? null,
      lastErrorCode: row.last_error_code ?? null,
      credentialFingerprint: credentialFingerprint(credentials.secret || credentials.apiKey),
    }
  })
}

export function setHealth(id: string, status: string, code?: string): void {
  if (code) {
    db.prepare(
      `UPDATE nexabot_session SET health_status = ?, last_error_code = ?, last_error_at = ?, updated_at = ? WHERE id = ?`,
    ).run(status, code, Date.now(), Date.now(), id)
    return
  }
  // Kesehatan pulih TIDAK menghapus riwayat error terakhir: kartu admin perlu
  // menampilkan penyebab terakhir walau session sekarang sehat.
  db.prepare('UPDATE nexabot_session SET health_status = ?, updated_at = ? WHERE id = ?')
    .run(status, Date.now(), id)
}

export function setAvailability(id: string, enabled: boolean, paused: boolean): void {
  db.prepare('UPDATE nexabot_session SET enabled = ?, paused = ?, updated_at = ? WHERE id = ?')
    .run(enabled ? 1 : 0, paused ? 1 : 0, Date.now(), id)
}

/** Migrasi sekali dari pool lama ke empat session. Tidak menghapus plaintext. */
export function migrateFromLegacyPool(): number {
  const accounts = serverAccounts()
  if (accounts.length < 4) throw new Error('Migrasi butuh empat akun Nexabot yang sudah terdaftar')
  accounts.slice(0, 4).forEach((account, index) => {
    const id = SESSION_IDS[index]
    // Jangan menimpa session yang sudah ada: admin mungkin sudah melakukan
    // reauth setelah migrasi pertama. Migrasi hanya mengisi yang kosong.
    const existing = db.prepare('SELECT id FROM nexabot_session WHERE id = ?').get(id)
    if (existing) return
    upsertSession({
      id,
      label: account.label || `Akun ${index + 1}`,
      authenticationType: account.cookie ? 'cookie' : 'api_key',
      secret: account.cookie || account.apiKey || '',
      apiKey: account.apiKey || undefined,
    })
  })
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES ('nexabot_sessions_migrated_at', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(String(Date.now()))
  return 4
}
