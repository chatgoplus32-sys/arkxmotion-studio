// ─── Kepemilikan naskah Video Faceless & Motion Grafis (ARKX Muller) ───────
// Dua layanan komposit Muller (/faceless/*, /motion/*) bukan model /tasks:
// naskah ditulis gratis → opsional revise gratis → approve baru memotong
// Kredit sebesar `price` draft → render ±2–4 menit → completed/failed
// (gagal = Kredit kembali otomatis upstream).
//
// Draft dibuat memakai kunci server bersama, jadi tanpa pemetaan ini member
// mana pun yang tahu ID draft bisa melihat/menyetujui draft member lain dan
// membakar Kredit akun server. Tabel ini mencatat pemilik (wallet user id,
// selaras tiket charge & wallet Muller), harga draft, dan usage tiket yang
// sudah dipotong untuk draft itu. Approve/revise/status wajib cocok pemilik
// (admin boleh). Draft kunci member sendiri (mlr_live) dilindungi kunci itu
// sendiri di upstream, jadi pemegang kunci boleh mengaksesnya.
import db from '../db.js'

export type MullerScriptService = 'faceless' | 'motion'

export interface MullerScriptRow {
  service: MullerScriptService
  script_id: string
  user_id: number | null
  own_key: number
  price: number
  usage_id: number | null
  status: string
}

db.exec(`
  CREATE TABLE IF NOT EXISTS muller_script_owner (
    service TEXT NOT NULL,
    script_id TEXT NOT NULL,
    user_id INTEGER,
    own_key INTEGER NOT NULL DEFAULT 0,
    price INTEGER NOT NULL DEFAULT 0,
    usage_id INTEGER,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (service, script_id)
  )
`)

export function layananScriptMuller(v: unknown): MullerScriptService | null {
  return v === 'faceless' || v === 'motion' ? v : null
}

/** Catat/perbarui draft yang baru ditulis upstream (gratis, belum dipotong). */
export function catatScriptMuller(opts: {
  service: MullerScriptService
  scriptId: string
  userId: number | null
  ownKey: boolean
  price: number
  status?: string
}): void {
  if (!opts.scriptId) return
  try {
    db.prepare(
      `INSERT INTO muller_script_owner (service, script_id, user_id, own_key, price, status)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(service, script_id) DO UPDATE SET
         price = CASE WHEN excluded.price > 0 THEN excluded.price ELSE muller_script_owner.price END,
         status = excluded.status,
         updated_at = CURRENT_TIMESTAMP`,
    ).run(
      opts.service,
      opts.scriptId,
      opts.userId,
      opts.ownKey ? 1 : 0,
      Math.max(0, Math.round(Number(opts.price) || 0)),
      String(opts.status || 'draft').toLowerCase(),
    )
  } catch (e) {
    console.warn('[muller-script] catat draft gagal:', (e as Error)?.message || e)
  }
}

export function ambilScriptMuller(service: MullerScriptService, scriptId: string): MullerScriptRow | undefined {
  try {
    return db
      .prepare('SELECT service, script_id, user_id, own_key, price, usage_id, status FROM muller_script_owner WHERE service = ? AND script_id = ?')
      .get(service, scriptId) as MullerScriptRow | undefined
  } catch {
    return undefined
  }
}

/**
 * Boleh akses draft ini? Pemilik cocok, admin, atau pemegang kunci member
 * sendiri (upstream menolak kunci yang bukan pemilik draft). Tanpa baris
 * kepemilikan, jalur kunci server DITOLAK — tidak bisa membuktikan pemilik.
 */
export function bolehAksesScriptMuller(
  row: MullerScriptRow | undefined,
  opts: { userId: number | null; hasClientKey: boolean; isAdmin: boolean },
): boolean {
  if (opts.isAdmin) return true
  if (opts.hasClientKey) return true
  if (!row || row.user_id == null || opts.userId == null) return false
  return row.user_id === opts.userId
}

/** Perbarui status/harga/tiket draft (hanya field yang diberikan). */
export function tandaiScriptMuller(
  service: MullerScriptService,
  scriptId: string,
  patch: { status?: string; price?: number; usageId?: number | null },
): void {
  try {
    const sets: string[] = ['updated_at = CURRENT_TIMESTAMP']
    const args: unknown[] = []
    if (patch.status !== undefined) { sets.push('status = ?'); args.push(String(patch.status).toLowerCase()) }
    if (patch.price !== undefined && Number(patch.price) > 0) { sets.push('price = ?'); args.push(Math.round(Number(patch.price))) }
    if (patch.usageId !== undefined) { sets.push('usage_id = ?'); args.push(patch.usageId) }
    db.prepare(`UPDATE muller_script_owner SET ${sets.join(', ')} WHERE service = ? AND script_id = ?`)
      .run(...(args as never[]), service, scriptId)
  } catch (e) {
    console.warn('[muller-script] tandai draft gagal:', (e as Error)?.message || e)
  }
}

/** Lepas kaitan tiket dari draft mana pun (setelah refund wallet). */
export function lepasTiketScriptMuller(usageId: number | null | undefined): void {
  if (!usageId) return
  try {
    db.prepare('UPDATE muller_script_owner SET usage_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE usage_id = ?').run(usageId)
  } catch { /* jalur refund utama tetap jalan */ }
}
