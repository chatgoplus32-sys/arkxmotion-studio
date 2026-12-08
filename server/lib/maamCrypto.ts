import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

export interface MaamEnvelope {
  ciphertext: string
  iv: string
  authTag: string
}

function maamKey(): Buffer {
  const dedicated = process.env.MAAM_SECRET_KEY
  if (dedicated) {
    try {
      const key = Buffer.from(dedicated, 'base64')
      if (key.length === 32) return key
    } catch {
      // fallback ke turunan JWT_SECRET
    }
  }
  return createHash('sha256').update(`${process.env.JWT_SECRET || 'arkxmotion'}:maam-v1`).digest()
}

export function encryptMaamSecret(plain: string): MaamEnvelope {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', maamKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  }
}

export function decryptMaamSecret(row: MaamEnvelope): string {
  const decipher = createDecipheriv('aes-256-gcm', maamKey(), Buffer.from(row.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(row.authTag, 'base64'))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(row.ciphertext, 'base64')),
    decipher.final(),
  ])
  return decrypted.toString('utf8')
}

export function fingerprintMaamSecret(plain: string): string {
  return createHash('sha256').update(`maam:${plain}`).digest('hex')
}
