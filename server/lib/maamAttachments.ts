import path from 'node:path'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import { diskPublicUrl, storeMedia } from './mediaStorage.js'
import { resolveMediaType } from './uploadGuards.js'

ensureMaamTables()

export const MAAM_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024

export interface MaamAttachment {
  id: number
  name: string
  mime: string
  size: number
  url: string
}

export async function saveMaamAttachment(
  userId: number,
  input: { name: string; mime: string; buffer: Buffer },
  req: { headers: Record<string, string | string[] | undefined>; secure?: boolean },
): Promise<MaamAttachment> {
  if (input.buffer.length === 0) throw new Error('File kosong')
  if (input.buffer.length > MAAM_ATTACHMENT_MAX_BYTES) throw new Error('Ukuran file melebihi batas 25 MB')
  const safeName = path.basename(input.name).slice(0, 160) || 'file'
  const { ext, mimeType } = resolveMediaType(input.mime, safeName)
  const stored = await storeMedia(input.buffer, { ext, mimeType, prefix: 'maam-attachments' })
  const url = stored.cdnUrl || diskPublicUrl(req as any, stored.key)
  const result = db.prepare(
    'INSERT INTO maam_attachments (user_id, name, mime, size, storage_key, url) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(userId, safeName, mimeType, input.buffer.length, stored.key, url)
  return {
    id: Number(result.lastInsertRowid),
    name: safeName,
    mime: mimeType,
    size: input.buffer.length,
    url,
  }
}

export async function listMaamAttachments(userId: number): Promise<MaamAttachment[]> {
  return db.prepare(
    'SELECT id, name, mime, size, url FROM maam_attachments WHERE user_id = ? ORDER BY id DESC',
  ).all(userId) as MaamAttachment[]
}

export async function resolveMaamAttachments(userId: number, ids: number[]): Promise<MaamAttachment[]> {
  if (ids.length === 0) return []
  const rows: MaamAttachment[] = []
  for (const id of ids) {
    const row = db.prepare(
      'SELECT id, name, mime, size, url FROM maam_attachments WHERE id = ? AND user_id = ?',
    ).get(id, userId) as MaamAttachment | undefined
    if (!row) throw new Error('not found')
    rows.push(row)
  }
  return rows
}

export function attachmentFooter(attachments: MaamAttachment[]): string {
  if (attachments.length === 0) return ''
  const list = attachments.map((a) => `  - ${a.name} — ${a.url}`).join('\n')
  return `\n\n[Lampiran dari owner:]\n${list}`
}
