/**
 * Workspace file tim MAAM: lampiran yang dibagikan ke satu grup.
 *
 * File fisik tetap di `maam_attachments` (penyimpanan & URL yang sudah ada);
 * tabel ini hanya menautkannya ke grup. Saat run, daftar nama + URL ikut
 * sebagai konteks supaya semua agen tahu berkas apa yang tersedia tanpa
 * mengirim isi file ke prompt.
 */
import db from '../db.js'
import { ensureMaamTables } from './maamDb.js'

ensureMaamTables()

export interface GroupFile {
  /** id tautan (bukan id lampiran) */
  id: number
  attachmentId: number
  name: string
  mime: string
  size: number
  url: string
  createdAt: string
}

interface FileRow {
  id: number
  attachment_id: number
  name: string
  mime: string
  size: number
  url: string
  created_at: string
}

function ownedGroup(userId: number, groupId: number): void {
  const row = db.prepare('SELECT id FROM maam_groups WHERE id = ? AND user_id = ?').get(groupId, userId)
  if (!row) throw new Error('not found')
}

const toFile = (r: FileRow): GroupFile => ({
  id: r.id,
  attachmentId: r.attachment_id,
  name: r.name,
  mime: r.mime,
  size: Number(r.size) || 0,
  url: r.url,
  createdAt: r.created_at,
})

export function listGroupFiles(userId: number, groupId: number): GroupFile[] {
  ownedGroup(userId, groupId)
  const rows = db.prepare(
    `SELECT f.id, f.attachment_id, a.name, a.mime, a.size, a.url, f.created_at
     FROM maam_group_files f
     JOIN maam_attachments a ON a.id = f.attachment_id AND a.user_id = f.user_id
     WHERE f.user_id = ? AND f.group_id = ?
     ORDER BY f.id DESC`,
  ).all(userId, groupId) as FileRow[]
  return rows.map(toFile)
}

/** Bagikan lampiran milik user ke grup. Duplikat diabaikan. */
export function addGroupFile(userId: number, groupId: number, attachmentId: number): GroupFile {
  ownedGroup(userId, groupId)
  const id = Number(attachmentId)
  if (!Number.isInteger(id) || id <= 0) throw new Error('Lampiran tidak valid')
  const att = db.prepare('SELECT id FROM maam_attachments WHERE id = ? AND user_id = ?').get(id, userId)
  if (!att) throw new Error('Lampiran tidak ditemukan')
  db.prepare('INSERT OR IGNORE INTO maam_group_files (user_id, group_id, attachment_id) VALUES (?, ?, ?)')
    .run(userId, groupId, id)
  const row = db.prepare(
    `SELECT f.id, f.attachment_id, a.name, a.mime, a.size, a.url, f.created_at
     FROM maam_group_files f
     JOIN maam_attachments a ON a.id = f.attachment_id AND a.user_id = f.user_id
     WHERE f.user_id = ? AND f.group_id = ? AND f.attachment_id = ?`,
  ).get(userId, groupId, id) as FileRow | undefined
  if (!row) throw new Error('Gagal membagikan lampiran')
  return toFile(row)
}

export function removeGroupFile(userId: number, fileId: number): void {
  const r = db.prepare('DELETE FROM maam_group_files WHERE id = ? AND user_id = ?').run(Number(fileId), userId)
  if (r.changes === 0) throw new Error('not found')
}

/** Daftar file untuk konteks run ('' bila tidak ada). */
export function groupFilesForPrompt(userId: number, groupId: number, max = 10, maxChars = 1500): string {
  let files: GroupFile[]
  try {
    files = listGroupFiles(userId, groupId).slice(0, max)
  } catch {
    return ''
  }
  if (files.length === 0) return ''
  return files
    .map((f, i) => `${i + 1}. ${f.name} (${f.mime}, ${(f.size / 1024).toFixed(0)} KB) — ${f.url}`)
    .join('\n')
    .slice(0, maxChars)
}
