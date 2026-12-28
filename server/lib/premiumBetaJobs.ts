// Jejak job Premium Beta di server (Hasil Saya + Riwayat Generate).
//
// Akar celah live 28 Des 2026: job Beta jalur API key resmi tidak masuk
// antrean global, jadi satu-satunya jejaknya localStorage halaman —
// tab pindah/tutup = hasil hilang dari Hasil Saya & Riwayat walau MP4
// selesai. Tabel ini mencatat job sejak submit diterima upstream,
// status terminal saat polling melihatnya, dan result_url saat simpan
// CDN berhasil. Activity menggabungkannya ke daftar job user yang sama
// untuk admin+member.
import db from '../db.js'

db.exec(`
  CREATE TABLE IF NOT EXISTS premium_beta_job (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    upstream_job_id TEXT NOT NULL UNIQUE,
    model TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'PROCESSING' CHECK(status IN ('PROCESSING','COMPLETED','FAILED')),
    result_url TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    completed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_premium_beta_job_user ON premium_beta_job(user_id, id DESC);
`)
// Akun pool pembuat job WAJIB persisten: peta akunJob relay hidup di memori
// dan hilang saat restart deploy — polling sesudah restart memakai akun
// pertama dan upstream menjawab 404 "job tidak ditemukan" untuk job yang
// sebenarnya masih processing (kegagalan live Seedance Beta 28 Des 2026).
try { db.exec(`ALTER TABLE premium_beta_job ADD COLUMN account_id TEXT NOT NULL DEFAULT ''`) } catch { /* kolom sudah ada */ }

export interface PremiumBetaJobRow {
  id: number
  userId: number
  upstreamJobId: string
  model: string
  label: string
  mode: string
  prompt: string
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED'
  resultUrl: string
  errorMessage: string
  createdAt: number
  completedAt: number | null
  accountId: string
}

function petakan(r: any): PremiumBetaJobRow {
  return {
    id: r.id, userId: r.user_id, upstreamJobId: r.upstream_job_id,
    model: r.model, label: r.label, mode: r.mode, prompt: r.prompt,
    status: r.status, resultUrl: r.result_url, errorMessage: r.error_message,
    createdAt: r.created_at, completedAt: r.completed_at,
    accountId: String(r.account_id || ''),
  }
}

/** Catat job Beta yang diterima upstream. Idempoten per upstream_job_id. */
export function catatPremiumBetaJob(input: {
  userId: number | null | undefined
  upstreamJobId: string
  model: string
  label: string
  mode: string
  prompt: string
  accountId?: string
}): void {
  if (!input.userId || !input.upstreamJobId) return
  try {
    db.prepare(
      `INSERT INTO premium_beta_job (user_id, upstream_job_id, model, label, mode, prompt, created_at, account_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(upstream_job_id) DO UPDATE SET account_id = CASE WHEN premium_beta_job.account_id = '' THEN excluded.account_id ELSE premium_beta_job.account_id END`,
    ).run(input.userId, input.upstreamJobId, input.model, input.label, input.mode, input.prompt.slice(0, 500), Date.now(), String(input.accountId || ''))
  } catch (e) {
    console.warn('[premium-beta] catat job gagal:', e)
  }
}

/** Gagal terminal upstream: tandai FAILED (refund tiket jalur terpisah). */
export function tandaiPremiumBetaGagal(upstreamJobId: string, errorMessage = ''): void {
  try {
    db.prepare(
      `UPDATE premium_beta_job SET status = 'FAILED', error_message = ?, completed_at = ?
       WHERE upstream_job_id = ? AND status = 'PROCESSING'`,
    ).run(errorMessage.slice(0, 300), Date.now(), upstreamJobId)
  } catch { /* jejak tidak boleh menggagalkan polling */ }
}

/** Simpan CDN berhasil: hasil resmi masuk Hasil Saya/Riwayat. */
export function simpanHasilPremiumBeta(upstreamJobId: string, resultUrl: string): void {
  if (!upstreamJobId || !resultUrl) return
  try {
    db.prepare(
      `UPDATE premium_beta_job SET status = 'COMPLETED', result_url = ?, completed_at = ?
       WHERE upstream_job_id = ? AND status != 'FAILED'`,
    ).run(resultUrl, Date.now(), upstreamJobId)
  } catch { /* jejak tidak boleh menggagalkan simpan */ }
}

export function daftarPremiumBetaJobs(userId: number, limit = 50): PremiumBetaJobRow[] {
  try {
    const rows = db.prepare(
      'SELECT * FROM premium_beta_job WHERE user_id = ? ORDER BY id DESC LIMIT ?',
    ).all(userId, limit) as any[]
    return rows.map(petakan)
  } catch {
    return []
  }
}

/** Id job Beta yang sudah tercatat — rekonsiliasi 504 tidak mengadopsi job yang sudah dikenal. */
export function idJobPremiumBetaDikenal(): Set<string> {
  try {
    const rows = db.prepare('SELECT upstream_job_id FROM premium_beta_job ORDER BY id DESC LIMIT 500').all() as any[]
    return new Set(rows.map((r) => String(r.upstream_job_id)))
  } catch {
    return new Set()
  }
}

/** Akun pool pembuat job — memulihkan afinitas polling sesudah restart. */
export function akunPremiumBetaJob(upstreamJobId: string): string {
  try {
    const r = db.prepare('SELECT account_id FROM premium_beta_job WHERE upstream_job_id = ?').get(upstreamJobId) as any
    return String(r?.account_id || '')
  } catch {
    return ''
  }
}

/**
 * Job PROCESSING yang harus dilanjutkan polling-nya server sesudah restart
 * (tab tutup / deploy di tengah render). Batas umur 6 jam: lewat itu job
 * upstream pasti kedaluwarsa dan ditandai gagal oleh resume worker.
 */
export function daftarPremiumBetaProcessing(limit = 20): PremiumBetaJobRow[] {
  try {
    const rows = db.prepare(
      `SELECT * FROM premium_beta_job WHERE status = 'PROCESSING' AND created_at > ? ORDER BY id ASC LIMIT ?`,
    ).all(Date.now() - 6 * 60 * 60_000, limit) as any[]
    return rows.map(petakan)
  } catch {
    return []
  }
}

/** Label mode manusia untuk Riwayat/Hasil (bukan label halaman). */
export function premiumBetaModeLabel(mode: string): string {
  const map: Record<string, string> = {
    t2v: 'Text to Video', i2v: 'Image to Video', r2v: 'Reference to Video',
    v2v: 'Video to Video', extend: 'Extend Video', motion: 'Motion Control',
    a2v: 'Audio to Video', avatar: 'Avatar',
  }
  return map[String(mode || '').toLowerCase()] || String(mode || '').toUpperCase()
}
