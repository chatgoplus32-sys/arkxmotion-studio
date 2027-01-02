// ─── Pasang hasil job ARKXVids ke Generate Movie ────────────────────────────
// Bug 2 Jan 2027: video part selesai/gagal di upstream tapi tidak pernah
// terpasang ke movie_part karena jobId baru ditulis frontend sesudah
// polling+save tuntas di tab yang sama. Sekarang jobId dicatat ke part
// segera sesudah submit, dan modul ini memasang hasil terminal dari jalur
// mana pun yang lebih dulu tahu (queue worker server, laporan klien lewat
// PATCH generation-jobs) — tab ditutup/reload tidak lagi mengyatimkan hasil.
// Idempoten: URL yang sudah terpasang tidak ditimpa URL lain.
import db from '../db.js'

export interface HasilPasangMovie {
  video: number
  storyboard: number
  sheet: number
}

export function pasangHasilMovieJob(
  jobId: string,
  status: 'done' | 'failed',
  resultUrl: string | null | undefined,
): HasilPasangMovie {
  const hasil: HasilPasangMovie = { video: 0, storyboard: 0, sheet: 0 }
  const id = String(jobId || '').trim()
  if (!id) return hasil
  const url = String(resultUrl || '').trim()
  try {
    if (status === 'done' && url) {
      hasil.video = db.prepare(
        `UPDATE movie_part SET video_url = ?, status = 'done', updated_at = CURRENT_TIMESTAMP
         WHERE video_job_id = ? AND (video_url = '' OR video_url = ?)`,
      ).run(url, id, url).changes
      hasil.storyboard = db.prepare(
        `UPDATE movie_part SET storyboard_url = ?,
           status = CASE WHEN status = 'done' THEN status ELSE 'storyboard' END,
           updated_at = CURRENT_TIMESTAMP
         WHERE storyboard_job_id = ? AND (storyboard_url = '' OR storyboard_url = ?)`,
      ).run(url, id, url).changes
      hasil.sheet = db.prepare(
        `UPDATE movie_character SET sheet_url = ?, updated_at = CURRENT_TIMESTAMP
         WHERE sheet_job_id = ? AND (sheet_url = '' OR sheet_url = ?)`,
      ).run(url, id, url).changes
    } else if (status === 'failed') {
      // Gagal terminal: status part jujur 'failed' (bukan menggantung
      // 'generating'/'storyboard'), kecuali video sudah terpasang.
      hasil.video = db.prepare(
        `UPDATE movie_part SET status = 'failed', updated_at = CURRENT_TIMESTAMP
         WHERE video_job_id = ? AND video_url = '' AND status != 'done'`,
      ).run(id).changes
      hasil.storyboard = db.prepare(
        `UPDATE movie_part SET status = 'failed', updated_at = CURRENT_TIMESTAMP
         WHERE storyboard_job_id = ? AND storyboard_url = '' AND video_url = '' AND status != 'done'`,
      ).run(id).changes
    }
  } catch (err) {
    // Tabel movie bisa belum ada di DB lama — pemasangan hasil tidak boleh
    // menggagalkan transisi terminal job utama.
    console.warn('[movie-attach] gagal memasang hasil job:', (err as Error)?.message || err)
  }
  return hasil
}
