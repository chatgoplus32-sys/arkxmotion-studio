// Draft Drama Cina per user di server (lintas perangkat).
//
// Satu baris per user: draft terakhir (judul/konsep/tokoh/rencana/
// scene + character sheet berbayar) yang bisa dilanjut dari perangkat
// lain. Endpoint-nya tidak menerima parameter user sama sekali —
// baris selalu dipilih dari token pemilik, jadi user lain maupun
// admin-bukan-pemilik tidak punya jalur membaca draft ini (admin
// tetap memakai jalur admin yang sudah ada untuk hal lain).
import db from '../db.js'
import {
  normalisasiDraftDracin,
  type DraftDracin,
} from '../../shared/dracinDraft.js'

db.exec(`
  CREATE TABLE IF NOT EXISTS dracin_draft (
    user_id INTEGER PRIMARY KEY,
    draft_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`)

export function bacaDraftDracin(userId: number): DraftDracin | null {
  const row = db.prepare('SELECT draft_json FROM dracin_draft WHERE user_id = ?')
    .get(userId) as { draft_json: string } | undefined
  if (!row) return null
  try {
    const hasil = normalisasiDraftDracin(JSON.parse(row.draft_json))
    return hasil.ok ? hasil.draft : null
  } catch {
    return null
  }
}

export type HasilSimpanDraft =
  | { ok: true; draft: DraftDracin }
  | { ok: false; status: number; error: string; draftServer?: DraftDracin }

/**
 * Simpan draft milik user. Tulisan basi (tersimpanPada lebih lama
 * dari yang sudah di server, mis. tab lama yang baru bangun) ditolak
 * 409 beserta draft server, supaya tidak menimpa kerja perangkat
 * lain yang lebih baru.
 */
export function simpanDraftDracin(userId: number, mentah: unknown): HasilSimpanDraft {
  const hasil = normalisasiDraftDracin(mentah)
  if (hasil.ok === false) return { ok: false, status: 400, error: hasil.error }
  const draft = hasil.draft
  const lama = bacaDraftDracin(userId)
  if (lama && lama.tersimpanPada > draft.tersimpanPada) {
    return {
      ok: false,
      status: 409,
      error: 'Draft di server lebih baru dari perangkat ini — muat ulang draft server sebelum menyimpan.',
      draftServer: lama,
    }
  }
  db.prepare(
    `INSERT INTO dracin_draft (user_id, draft_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET draft_json = excluded.draft_json, updated_at = excluded.updated_at`,
  ).run(userId, JSON.stringify(draft), draft.tersimpanPada)
  return { ok: true, draft }
}

export function hapusDraftDracin(userId: number): boolean {
  return db.prepare('DELETE FROM dracin_draft WHERE user_id = ?').run(userId).changes > 0
}
