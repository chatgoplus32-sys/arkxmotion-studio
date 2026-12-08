import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

export interface MaamEnvelope {
  ciphertext: string
  iv: string
  authTag: string
  keyFp?: string
}

function maamKey(): Buffer {
  const dedicated = process.env.MAAM_SECRET_KEY
  if (dedicated) {
    const key = Buffer.from(dedicated, 'base64')
    if (key.length === 32) return key
    throw new Error('MAAM_SECRET_KEY harus base64 dari 32 byte')
  }
  return createHash('sha256').update(`${process.env.JWT_SECRET || 'arkxmotion'}:maam-v1`).digest()
}

function keyFingerprint(key: Buffer): string {
  return createHash('sha256').update(`maam-key:${key.toString('base64')}`).digest('hex').slice(0, 16)
}

export function encryptMaamSecret(plain: string): MaamEnvelope {
  const iv = randomBytes(12)
  const key = maamKey()
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    keyFp: keyFingerprint(key),
  }
}

export function decryptMaamSecret(row: MaamEnvelope): string {
  const key = maamKey()
  if (row.keyFp && row.keyFp !== keyFingerprint(key)) {
    throw new Error('Kunci enkripsi MAAM telah berubah — secret tidak dapat didekripsi')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv, 'base64'))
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
