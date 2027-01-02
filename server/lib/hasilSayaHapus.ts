// Penanda hapus Hasil Saya untuk hasil yang hidup di server.
//
// Akar bug 28 Des 2026: tombol Hapus/Hapus Semua di Hasil Saya hanya
// menghapus localStorage. Item server (scene/gabungan Drama Cina dari
// animasi_batch dan job antrean/Premium Beta) tidak punya jalur hapus,
// jadi sesudah refresh keduanya ditarik ulang dan tampil lagi seolah
// penghapusan tidak pernah terjadi — toast-nya tetap bilang berhasil.
//
// Hasil server tidak dihapus barisnya: job/batch adalah jejak billing,
// refund, dan proyek Drama Cina. Yang dicatat di sini adalah keputusan
// pemilik "jangan tampilkan lagi di Hasil Saya", persisten per user,
// dan hanya untuk ref yang terbukti milik user itu sendiri.
import db from '../db.js'

db.exec(`
  CREATE TABLE IF NOT EXISTS hasil_saya_dihapus (
    user_id INTEGER NOT NULL,
    sumber TEXT NOT NULL CHECK(sumber IN ('nexabot-server', 'dracin-server', 'animasi-server')),
    ref_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, sumber, ref_id)
  );
`)
// Tabel lama (sebelum batch Animasi masuk Hasil Saya) CHECK-nya belum
// mengenal 'animasi-server' dan SQLite tidak bisa mengubah CHECK di
// tempat: buat ulang tabelnya sekali, baris lama dipertahankan.
{
  const skema = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'hasil_saya_dihapus'",
  ).get() as { sql: string } | undefined
  if (skema && !skema.sql.includes('animasi-server')) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE hasil_saya_dihapus_baru (
          user_id INTEGER NOT NULL,
          sumber TEXT NOT NULL CHECK(sumber IN ('nexabot-server', 'dracin-server', 'animasi-server')),
          ref_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, sumber, ref_id)
        );
        INSERT OR IGNORE INTO hasil_saya_dihapus_baru (user_id, sumber, ref_id, created_at)
          SELECT user_id, sumber, ref_id, created_at FROM hasil_saya_dihapus;
        DROP TABLE hasil_saya_dihapus;
        ALTER TABLE hasil_saya_dihapus_baru RENAME TO hasil_saya_dihapus;
      `)
    })()
  }
}

export type SumberHasilServer = 'nexabot-server' | 'dracin-server' | 'animasi-server'
export interface RefHasilServer {
  sumber: SumberHasilServer
  refId: string
}

const REF_NEXABOT = /^nexabot-job-(\d+)$/
const REF_DRACIN = /^batch-(\d+)-(?:scene-\d+(?:-finishing)?|merged)$/
// Batch Animasi/Showcase juga punya kartu status (berjalan/gagal).
const REF_ANIMASI = /^batch-(\d+)-(?:scene-\d+(?:-finishing)?|merged|status)$/
// Id job Premium Beta digeser sejauh ini di activity supaya tidak
// tabrakan dengan id antrean global (lihat nexabotActivity).
const OFFSET_BETA = 900_000_000

function milikUser(userId: number, ref: RefHasilServer): boolean {
  if (ref.sumber === 'nexabot-server') {
    const cocok = REF_NEXABOT.exec(ref.refId)
    if (!cocok) return false
    const id = Number(cocok[1])
    if (id >= OFFSET_BETA) {
      // Tabel Beta dibuat modulnya sendiri; bila belum ada, tidak ada
      // job Beta yang bisa dimiliki siapa pun.
      try {
        return !!db.prepare('SELECT id FROM premium_beta_job WHERE id = ? AND user_id = ?')
          .get(id - OFFSET_BETA, userId)
      } catch {
        return false
      }
    }
    return !!db.prepare('SELECT id FROM nexabot_global_job WHERE id = ? AND user_id = ?')
      .get(id, userId)
  }
  // Ref batch hanya sah untuk mode sumbernya: batch Drama Cina tidak
  // bisa ditandai lewat sumber Animasi dan sebaliknya, dan hanya
  // pemilik batch yang bisa menandainya (admin-bukan-pemilik tidak).
  if (ref.sumber === 'animasi-server') {
    const cocok = REF_ANIMASI.exec(ref.refId)
    if (!cocok) return false
    return !!db.prepare(
      "SELECT id FROM animasi_batch WHERE id = ? AND user_id = ? AND COALESCE(json_extract(input_json, '$.mode'), 'animasi') <> 'dracin'",
    ).get(Number(cocok[1]), userId)
  }
  const cocok = REF_DRACIN.exec(ref.refId)
  if (!cocok) return false
  return !!db.prepare(
    "SELECT id FROM animasi_batch WHERE id = ? AND user_id = ? AND json_extract(input_json, '$.mode') = 'dracin'",
  ).get(Number(cocok[1]), userId)
}

/**
 * Tandai ref server sebagai terhapus dari Hasil Saya milik user.
 * Ref orang lain / format asing ditolak satu per satu, tidak
 * menggagalkan ref sah lain dalam batch yang sama. Idempoten:
 * klik dua kali menghasilkan daftar diterima yang sama.
 */
export function tandaiHasilDihapus(
  userId: number,
  refs: RefHasilServer[],
): { diterima: RefHasilServer[]; ditolak: RefHasilServer[] } {
  const diterima: RefHasilServer[] = []
  const ditolak: RefHasilServer[] = []
  const simpan = db.prepare(
    `INSERT OR IGNORE INTO hasil_saya_dihapus (user_id, sumber, ref_id, created_at)
     VALUES (?, ?, ?, ?)`,
  )
  const sekarang = Date.now()
  for (const ref of refs) {
    if (!ref || (ref.sumber !== 'nexabot-server' && ref.sumber !== 'dracin-server' && ref.sumber !== 'animasi-server')
      || typeof ref.refId !== 'string' || !milikUser(userId, ref)) {
      ditolak.push(ref)
      continue
    }
    simpan.run(userId, ref.sumber, ref.refId, sekarang)
    diterima.push(ref)
  }
  return { diterima, ditolak }
}

/** Semua ref yang sudah dihapus user dari Hasil Saya, kunci "sumber:refId". */
export function daftarHasilDihapus(userId: number): string[] {
  const rows = db.prepare(
    'SELECT sumber, ref_id FROM hasil_saya_dihapus WHERE user_id = ?',
  ).all(userId) as { sumber: string; ref_id: string }[]
  return rows.map((r) => `${r.sumber}:${r.ref_id}`)
}
