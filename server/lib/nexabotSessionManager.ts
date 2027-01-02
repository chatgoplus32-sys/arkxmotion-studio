// Session Nexabot milik operator. Satu session = satu akun upstream, jumlahnya
// DINAMIS mengikuti pool akun yang dikonfigurasi admin (4 sekarang, ~7 nanti,
// maks 20 = batas pool). Kredensial dienkripsi di DB; tampilan admin tidak
// pernah membawa rahasia.
import db from '../db.js'
import { decryptCredential, credentialFingerprint, encryptCredential } from './sessionCrypto.js'
import { serverAccounts } from './nexabotAccounts.js'

export const MAKS_SESSION = 20
/** Id session ke-n (1-based): NEXABOT_SESSION_1, _2, … tanpa batas 4. */
export function sessionIdForIndex(index: number): string {
  return `NEXABOT_SESSION_${index + 1}`
}
export function isValidSessionId(id: string): boolean {
  const m = /^NEXABOT_SESSION_(\d+)$/.exec(id)
  return !!m && Number(m[1]) >= 1 && Number(m[1]) <= MAKS_SESSION
}
/** Empat id pertama (kompatibilitas lama); pool nyata dibaca dari DB. */
export const SESSION_IDS = [0, 1, 2, 3].map(sessionIdForIndex) as readonly string[]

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
  /** Saldo kredit biasa dari probe terakhir; null = belum terbaca. */
  creditBalance: number | null
  creditCheckedAt: number | null
  /** Masa berlaku paket (epoch ms) dari probe terakhir; null = tak terbaca. */
  packageExpiresAt: number | null
  /** Paket Unlimited terbaca aktif pada probe terakhir; null = tak ada sinyal. */
  unlimitedActive: boolean | null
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
  syncSessionsFromPool()
  const rows = db.prepare('SELECT * FROM nexabot_session ORDER BY id').all() as any[]
  // Sukses lama sebelum markSessionSuccess ada: turunkan dari job selesai
  // terakhir per session supaya kartu admin jujur tanpa ubah data manual.
  let suksesTerakhir = new Map<string, number>()
  try {
    const jobRows = db.prepare(
      `SELECT session_id, MAX(completed_at) AS terakhir FROM nexabot_global_job
       WHERE queue_status = 'COMPLETED' AND session_id IS NOT NULL GROUP BY session_id`,
    ).all() as any[]
    suksesTerakhir = new Map(jobRows.map((r) => [String(r.session_id), Number(r.terakhir) || 0]))
  } catch { /* tabel job belum ada di DB uji lama */ }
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
      lastSuccessAt: Math.max(Number(row.last_success_at) || 0, suksesTerakhir.get(row.id) || 0) || null,
      lastErrorAt: row.last_error_at ?? null,
      lastErrorCode: row.last_error_code ?? null,
      credentialFingerprint: credentialFingerprint(credentials.secret || credentials.apiKey),
      creditBalance: row.credit_balance == null ? null : Number(row.credit_balance),
      creditCheckedAt: row.credit_checked_at ?? null,
      packageExpiresAt: row.package_expires_at ?? null,
      unlimitedActive: row.unlimited_active == null ? null : !!row.unlimited_active,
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

/**
 * Catat job sukses di session ini. Dulu last_success_at tidak pernah
 * ditulis siapa pun (hanya dibaca), jadi kartu admin selalu "Sukses
 * terakhir —" dan error lama terlihat seperti keadaan sekarang walau
 * job terus selesai. Error terakhir tidak dihapus: riwayat tetap ada,
 * tampilan membandingkan waktunya.
 */
export function markSessionSuccess(id: string): void {
  const now = Date.now()
  // Sukses satu job tidak menghidupkan lagi akun yang probe terakhirnya
  // kredit habis tanpa Unlimited aktif: job itu bisa saja disubmit
  // sebelum kreditnya menyentuh nol. Health akun seperti itu hanya
  // pulih lewat probe berikutnya yang membaca kredit kembali ada.
  db.prepare(
    `UPDATE nexabot_session
     SET last_success_at = ?,
         health_status = CASE
           WHEN credit_balance IS NOT NULL AND credit_balance <= 0
                AND (COALESCE(unlimited_active, 0) = 0
                     OR (package_expires_at IS NOT NULL AND package_expires_at <= ?))
           THEN health_status ELSE 'VALID' END,
         updated_at = ?
     WHERE id = ?`,
  ).run(now, now, now, id)
}

/**
 * Simpan hasil probe kredit/paket terakhir. Field yang tidak terbaca
 * (null) tidak menimpa nilai lama: probe yang body-nya tidak memuat
 * masa berlaku tidak boleh menghapus expiry yang sudah diketahui,
 * karena routing mengurutkan akun dari yang paling dekat kedaluwarsa.
 */
export function recordProbeKredit(
  id: string,
  hasil: { creditBalance: number | null; packageExpiresAt: number | null; unlimitedActive: boolean | null },
  now = Date.now(),
): void {
  db.prepare(
    `UPDATE nexabot_session
     SET credit_balance = COALESCE(?, credit_balance),
         credit_checked_at = CASE WHEN ? IS NOT NULL THEN ? ELSE credit_checked_at END,
         package_expires_at = COALESCE(?, package_expires_at),
         unlimited_active = COALESCE(?, unlimited_active),
         updated_at = ?
     WHERE id = ?`,
  ).run(
    hasil.creditBalance,
    hasil.creditBalance, now,
    hasil.packageExpiresAt,
    hasil.unlimitedActive == null ? null : hasil.unlimitedActive ? 1 : 0,
    now,
    id,
  )
}

export function setAvailability(id: string, enabled: boolean, paused: boolean): void {
  db.prepare('UPDATE nexabot_session SET enabled = ?, paused = ?, updated_at = ? WHERE id = ?')
    .run(enabled ? 1 : 0, paused ? 1 : 0, Date.now(), id)
}

/**
 * Sinkronkan session dari pool akun: setiap akun yang ditambah admin di pool
 * otomatis punya session/lane sendiri tanpa ubah kode (4 → 7 → maks 20).
 * Hanya MEMBUAT yang belum ada; session lama tidak ditimpa (reauth admin di
 * halaman session tidak boleh dibatalkan sync), dan akun yang dihapus dari
 * pool tidak menghapus session (riwayat job tetap utuh; admin bisa pause).
 * Mengembalikan jumlah session yang baru dibuat.
 */
export function syncSessionsFromPool(): number {
  let accounts: ReturnType<typeof serverAccounts>
  try { accounts = serverAccounts() } catch { return 0 }
  if (accounts.length === 0) return 0
  const existing = new Set(
    (db.prepare('SELECT id FROM nexabot_session').all() as any[]).map((r) => r.id),
  )
  if (accounts.length <= existing.size && accounts.every((_, i) => existing.has(sessionIdForIndex(i)))) return 0
  let dibuat = 0
  accounts.slice(0, MAKS_SESSION).forEach((account, index) => {
    const id = sessionIdForIndex(index)
    if (existing.has(id)) return
    try {
      upsertSession({
        id,
        label: account.label || `Akun ${index + 1}`,
        authenticationType: account.cookie ? 'cookie' : 'api_key',
        secret: account.cookie || '',
        apiKey: account.apiKey || '',
      })
      dibuat++
    } catch { /* kunci enkripsi belum siap: jangan jatuhkan pembaca session */ }
  })
  if (dibuat > 0) {
    db.prepare(
      `INSERT INTO app_settings (key, value) VALUES ('nexabot_sessions_migrated_at', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(String(Date.now()))
  }
  return dibuat
}

/** Alias lama: migrasi awal kini sama dengan sync dinamis dari pool. */
export function migrateFromLegacyPool(): number {
  return syncSessionsFromPool()
}
