import fs from 'node:fs'
import path from 'node:path'
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'
import { diskPublicUrl, UPLOAD_DIR, storeMedia } from './mediaStorage.js'
import { resolveMediaType, sniffMediaType, UploadError } from './uploadGuards.js'

ensureMaamTables()

export const MAAM_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024

export interface MaamAttachment {
  id: number
  name: string
  mime: string
  size: number
  url: string
}

/**
 * Allowlist ekstensi lampiran MAAM di luar media (foto/video/audio sudah
 * lolos resolveMediaType). HTML/SVG/executable sengaja TIDAK termasuk
 * karena file disimpan lalu disajikan publik dari origin yang sama.
 */
export const MAAM_ATTACHMENT_MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  log: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  pdf: 'application/pdf',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  js: 'text/javascript',
  mjs: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  jsx: 'text/javascript',
  py: 'text/x-python',
}

export function resolveMaamAttachmentType(fileName: string): { mimeType: string; ext: string } {
  const base = String(fileName || '').split(/[\\/]/).pop() || ''
  const match = base.match(/\.([a-z0-9]{1,8})$/i)
  const ext = match ? match[1].toLowerCase() : ''
  const mimeType = MAAM_ATTACHMENT_MIME_BY_EXT[ext]
  if (!mimeType) {
    throw new UploadError(400, 'Tipe file tidak didukung untuk lampiran (izinkan: media, txt/md/csv/json/pdf/zip/dokumen/kode)')
  }
  return { mimeType, ext }
}

/**
 * Magic bytes lampiran non-media: ekstensi saja tidak cukup (executable
 * bernama .pdf/.docx/.txt sebelumnya lolos lalu disajikan publik).
 * PDF/ZIP/Office-OLE wajib tanda tangan formatnya; tipe teks wajib benar
 * teks (tanpa byte NUL di awal — binary menyamar ditolak).
 */
export function validateMaamAttachmentBytes(ext: string, buffer: Buffer): void {
  const kepala = buffer.subarray(0, Math.min(buffer.length, 8192))
  const tolak = () => {
    throw new UploadError(400, `Isi file tidak cocok dengan ekstensi .${ext}`)
  }
  switch (ext) {
    case 'pdf':
      if (kepala.subarray(0, 5).toString('latin1') !== '%PDF-') tolak()
      return
    case 'zip':
    case 'docx':
    case 'xlsx':
    case 'pptx':
      // ZIP lokal / arsip kosong / spanned.
      if (!(kepala[0] === 0x50 && kepala[1] === 0x4b && [0x03, 0x05, 0x07].includes(kepala[2]))) tolak()
      return
    case 'doc':
    case 'xls':
    case 'ppt':
      if (!kepala.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) tolak()
      return
    default:
      // txt/md/log/csv/json/js/mjs/ts/tsx/jsx/py: teks sungguhan.
      if (kepala.includes(0)) tolak()
  }
}

export async function saveMaamAttachment(
  userId: number,
  input: { name: string; mime: string; buffer: Buffer },
  req: { headers: Record<string, string | string[] | undefined>; secure?: boolean },
): Promise<MaamAttachment> {
  if (input.buffer.length === 0) throw new Error('File kosong')
  if (input.buffer.length > MAAM_ATTACHMENT_MAX_BYTES) throw new Error('Ukuran file melebihi batas 25 MB')
  const safeName = path.basename(input.name).slice(0, 160) || 'file'
  let resolved: { ext: string; mimeType: string }
  try {
    resolveMediaType(input.mime, safeName)
    // Klaim media wajib dibuktikan magic bytes; tipe simpan dari sniff.
    const sniffed = sniffMediaType(input.buffer)
    if (!sniffed) throw new UploadError(400, 'Isi file bukan media yang dikenal (video/audio/gambar)')
    resolved = sniffed
  } catch (err) {
    if (err instanceof UploadError && /Isi file/.test(err.message)) throw err
    resolved = resolveMaamAttachmentType(safeName)
    validateMaamAttachmentBytes(resolved.ext, input.buffer)
  }
  const { ext, mimeType } = resolved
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

/**
 * Baca bytes lampiran milik user (disk dulu, lalu URL publik/R2) untuk
 * diteruskan ke provider yang butuh isi file sungguhan (mis. Muse).
 * Mengembalikan null bila lampiran tidak ada / tidak bisa dibaca.
 */
export async function readMaamAttachmentBytes(
  userId: number,
  id: number,
): Promise<{ id: number; name: string; mime: string; bytes: Buffer } | null> {
  const row = db.prepare(
    'SELECT id, name, mime, size, storage_key, url FROM maam_attachments WHERE id = ? AND user_id = ?',
  ).get(id, userId) as { id: number; name: string; mime: string; size: number; storage_key: string; url: string } | undefined
  if (!row) return null
  try {
    const diskPath = path.join(UPLOAD_DIR, row.storage_key)
    if (row.storage_key && fs.existsSync(diskPath)) {
      const bytes = fs.readFileSync(diskPath)
      if (bytes.length > 0) return { id: row.id, name: row.name, mime: row.mime, bytes }
    }
  } catch { /* lanjut ke URL */ }
  if (row.url) {
    try {
      const res = await fetch(row.url, { signal: AbortSignal.timeout(30_000) })
      if (res.ok) {
        const bytes = Buffer.from(await res.arrayBuffer())
        if (bytes.length > 0 && bytes.length <= MAAM_ATTACHMENT_MAX_BYTES) {
          return { id: row.id, name: row.name, mime: row.mime, bytes }
        }
      }
    } catch { /* tidak terbaca */ }
  }
  return null
}

export function attachmentFooter(attachments: MaamAttachment[]): string {
  if (attachments.length === 0) return ''
  const list = attachments.map((a) => `  - ${a.name} — ${a.url}`).join('\n')
  return `\n\n[Lampiran dari owner:]\n${list}`
}
