// Diadaptasi dari aryarifki/MAAM (Apache-2.0) dan
// ldjx7/multi-agent-account-manager (Apache-2.0).
// Enkripsi envelope untuk nilai sensitif MAAM (mis. proxy URL berkredensial).
// Format simpan: v1:<salt_b64>:<nonce_b64>:<ciphertext_b64+tag>
// Kunci: MAAM_ENCRYPTION_KEY HARUS 64 karakter hex (32 byte) — divalidasi
// fail-closed dan di-hex-decode sebelum dipakai sebagai material kunci
// PBKDF2-HMAC-SHA256(salt 16 B, 120.000 iterasi) -> AES-256-GCM
// (nonce 12 B, tag 16 B ditempel di akhir ciphertext). Kunci lemah/typo
// TIDAK pernah dipakai diam-diam: enkripsi dan dekripsi sama-sama melempar.
// Format ini BUKAN format bundle .maam (itu memakai passphrase user, Fase 4).
// Secret tidak pernah masuk log / error message / snapshot.
import crypto from 'node:crypto'

const ITERATIONS = 120000
const SALT_BYTES = 16
const NONCE_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
const KEY_HEX_RE = /^[0-9a-fA-F]{64}$/

function getEncryptionKeyMaterial(): Buffer {
  const key = process.env.MAAM_ENCRYPTION_KEY
  if (!key) throw new Error('MAAM_ENCRYPTION_KEY belum dikonfigurasi')
  if (!KEY_HEX_RE.test(key)) {
    throw new Error('MAAM_ENCRYPTION_KEY harus 64 karakter hex (32 byte)')
  }
  return Buffer.from(key, 'hex')
}

export function isEncryptedMaamSecret(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith('v1:')
}

/** Apakah MAAM_ENCRYPTION_KEY terkonfigurasi dan valid — boolean saja, tanpa nilai kunci. */
export function isMaamEncryptionConfigured(): boolean {
  try {
    getEncryptionKeyMaterial()
    return true
  } catch {
    return false
  }
}

/** Enkripsi satu nilai sensitif. Melempar bila MAAM_ENCRYPTION_KEY tidak ada. */
export function encryptMaamSecret(plaintext: string): string {
  const salt = crypto.randomBytes(SALT_BYTES)
  const nonce = crypto.randomBytes(NONCE_BYTES)
  const key = crypto.pbkdf2Sync(getEncryptionKeyMaterial(), salt, ITERATIONS, KEY_BYTES, 'sha256')
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  const sealed = Buffer.concat([ciphertext, tag])
  return `v1:${salt.toString('base64')}:${nonce.toString('base64')}:${sealed.toString('base64')}`
}

/** Dekripsi nilai hasil encryptMaamSecret. Melempar bila format/tag/kunci salah. */
export function decryptMaamSecret(envelope: string): string {
  const parts = envelope.split(':')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Format secret MAAM tidak valid')
  const salt = Buffer.from(parts[1], 'base64')
  const nonce = Buffer.from(parts[2], 'base64')
  const sealed = Buffer.from(parts[3], 'base64')
  if (salt.length !== SALT_BYTES || nonce.length !== NONCE_BYTES || sealed.length <= TAG_BYTES) {
    throw new Error('Format secret MAAM tidak valid')
  }
  const key = crypto.pbkdf2Sync(getEncryptionKeyMaterial(), salt, ITERATIONS, KEY_BYTES, 'sha256')
  const ciphertext = sealed.subarray(0, sealed.length - TAG_BYTES)
  const tag = sealed.subarray(sealed.length - TAG_BYTES)
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

/** Apakah URL proxy mengandung kredensial (user:pass@) yang wajib dienkripsi. */
export function proxyUrlHasCredentials(url: string): boolean {
  try {
    const parsed = new URL(url)
    return Boolean(parsed.username || parsed.password)
  } catch {
    return false
  }
}

// ─── Kompatibilitas secret store Fase 2+ (grup/protokol) ────────────────────
// Lapisan envelope di atas format sealed Fase 1: ciphertext menyimpan string
// `v1:...` dari encryptMaamSecret, sehingga satu skema kunci (MAAM_ENCRYPTION_KEY)
// berlaku untuk semua secret MAAM.
export interface MaamEnvelope {
  ciphertext: string
  iv: string
  authTag: string
  keyFp?: string
}

export function fingerprintMaamSecret(plain: string): string {
  return crypto.createHash('sha256').update(`maam:${plain}`).digest('hex')
}

export function encryptMaamSecretEnvelope(plain: string): MaamEnvelope {
  return { ciphertext: encryptMaamSecret(plain), iv: '', authTag: '', keyFp: '' }
}

export function decryptMaamSecretEnvelope(row: MaamEnvelope): string {
  try {
    return decryptMaamSecret(row.ciphertext)
  } catch {
    throw new Error('Secret tidak dapat didekripsi — kunci enkripsi MAAM salah atau telah berubah')
  }
}

/** Masking untuk tampilan: http://user:***@host:port — kredensial tidak pernah dikirim ke klien. */
export function maskProxyUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (parsed.username || parsed.password) {
      parsed.username = parsed.username ? '***' : ''
      parsed.password = ''
    }
    return parsed.toString()
  } catch {
    return url
  }
}
