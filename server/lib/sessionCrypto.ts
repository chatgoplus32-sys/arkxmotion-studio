// Enkripsi kredensial session Nexabot. Kunci berasal dari environment VPS
// (NEXABOT_SESSION_ENCRYPTION_KEY) — tidak ada nilai hard-coded di repo.
import crypto from 'node:crypto'

function keyBytes(key: string): Buffer {
  if (!key) throw new Error('NEXABOT_SESSION_ENCRYPTION_KEY is required')
  return crypto.createHash('sha256').update(key).digest()
}

/** Format payload: iv:tag:ciphertext (semua base64). */
export function encryptCredential(plaintext: string, key: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes(key), iv)
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), ciphertext].map((b) => b.toString('base64')).join(':')
}

export function decryptCredential(payload: string, key: string): string {
  const parts = String(payload).split(':')
  if (parts.length !== 3) throw new Error('Invalid encrypted credential')
  const [iv, tag, ciphertext] = parts.map((part) => Buffer.from(part, 'base64'))
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes(key), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

/** Sidik jari pendek untuk membedakan akun tanpa menyimpan rahasianya. */
export function credentialFingerprint(secret: string): string {
  return crypto.createHash('sha256').update(String(secret)).digest('hex').slice(0, 12)
}
