// ─── Notifikasi in-app (dipakai worker antrean) ────────────────────────────
//
// Tabel `notifications` SUDAH ADA di repo (dipakai pengumuman admin — lihat
// server/routes/admin.ts: POST /notifications, GET /notifications/mine).
// Modul ini TIDAK membuat tabel baru; ia hanya menulis baris notifikasi
// personal (target 'users', user_id terisi) untuk job generasi, plus
// membersihkan notifikasi lama. Panel lonceng yang sudah ada
// (src/components/ui/NotificationPanel.tsx) membacanya lewat endpoint
// /api/admin/notifications/mine yang sudah ada — tidak ada endpoint baca baru.
//
// Kolom `link` ditambahkan migrasi di server/db.ts (ALTER TABLE bila belum
// ada): klik notifikasi job mengarah ke /queue, bukan sekadar teks.
import db from '../db.js'

export type NotificationType = 'info' | 'warning' | 'success' | 'error' | 'announcement'

export interface BuatNotifikasi {
  userId: number
  type: NotificationType
  title: string
  message: string
  /** Tujuan klik (mis. '/queue'). Kosong = tidak bisa diklik. */
  link?: string
}

/**
 * Tulis satu baris notifikasi personal. Mengembalikan id baris.
 * Judul dibatasi 200 karakter, pesan 2000, link 500 — sama seperti batas
 * yang dipakai rute admin.
 */
export function createNotification(input: BuatNotifikasi): number {
  const hasil = db
    .prepare(
      `INSERT INTO notifications (title, message, type, target, user_id, link)
       VALUES (?, ?, ?, 'users', ?, ?)`,
    )
    .run(
      input.title.slice(0, 200),
      input.message.slice(0, 2000),
      input.type,
      input.userId,
      (input.link || '').slice(0, 500),
    )
  return Number(hasil.lastInsertRowid)
}

/**
 * Sama seperti createNotification, tapi idempoten: bila baris identik
 * (user + type + title + message + link) sudah ada, id baris lama yang
 * dikembalikan dan TIDAK ada baris baru. Pemanggil WAJIB menyertakan
 * identitas unik job/varian/run di dalam `message` (mis. "Job nx-123",
 * "varian #45") — identitas itulah kunci dedupe-nya, sekaligus membantu
 * member/support menyebut job yang dimaksud. Tanpa identitas unik, dua
 * job berbeda berpesan sama akan tertahan sebagai satu notifikasi.
 *
 * Cek + insert dalam satu transaksi (better-sqlite3 sinkron, satu proses)
 * supaya dua pemanggil bersamaan tidak sama-sama lolos cek. Dedupe berlaku
 * selama baris lama belum ter-prune (30 hari) — jauh melewati umur job.
 */
export function createNotificationOnce(input: BuatNotifikasi): number {
  const title = input.title.slice(0, 200)
  const message = input.message.slice(0, 2000)
  const link = (input.link || '').slice(0, 500)
  return db.transaction((): number => {
    const lama = db
      .prepare(
        `SELECT id FROM notifications
         WHERE user_id = ? AND type = ? AND title = ? AND message = ? AND link = ?
         ORDER BY id ASC LIMIT 1`,
      )
      .get(input.userId, input.type, title, message, link) as { id: number } | undefined
    if (lama) return Number(lama.id)
    return createNotification({ ...input, title, message, link })
  })()
}

/** Baris job minimal yang dibutuhkan untuk menyusun teks notifikasi. */
export interface JobUntukNotifikasi {
  user_id: number
  provider: string
  job_id: string
  page: string
  prompt: string
  status: string
  result_url: string
  last_error: string
  /** Nama model/tagih bila diketahui (mis. `nexavids_t2v` = ARKXVIDS 2.0). */
  model?: string
}

const LABEL_PROVIDER: Record<string, string> = {
  nexabot: 'ARKX Nxbot',
  posbot: 'ARKX PSbot',
  dirghi: 'ARKX Drghi',
  universeai: 'ARKX Studio',
  seavi: 'ARKX SV labs',
  kie: 'Kie AI',
}

function labelProvider(provider: string): string {
  return LABEL_PROVIDER[provider] || provider
}

function cuplikanPrompt(job: JobUntukNotifikasi): string {
  const prompt = (job.prompt || '').trim()
  if (prompt) return prompt.length > 120 ? `${prompt.slice(0, 120)}…` : prompt
  return `Job ${job.job_id.slice(0, 12)}…`
}

/**
 * Nama fitur yang dikenali member dari job ini, supaya judul notifikasi
 * tidak generik: member yang generate Affiliate/ARKXVIDS harus langsung
 * tahu job MANA yang selesai/gagal tanpa membuka Antrean — judul generik
 * "Generate selesai" membuat member mengira hasilnya belum jadi lalu
 * generate ulang dan terpotong saldo/kredit lagi.
 */
function namaFiturJob(job: JobUntukNotifikasi): string {
  if (job.page === 'affiliate-automation') return 'Video Affiliate'
  let model = String(job.model || '').toLowerCase()
  if (!model && job.provider === 'nexabot' && job.job_id) {
    // Kolom model di generation_job sering kosong (klien tidak mengisinya);
    // model tagih sebenarnya ada di nexabot_usage, tertaut lewat tiket
    // charge saat submit diterima upstream (nexavids_* = ARKXVIDS 2.0).
    try {
      const row = db
        .prepare(
          `SELECT u.model AS model FROM nexabot_charge_ticket t
           JOIN nexabot_usage u ON u.id = t.usage_id
           WHERE t.job_id = ? LIMIT 1`,
        )
        .get(job.job_id) as { model?: string } | undefined
      model = String(row?.model || '').toLowerCase()
    } catch { /* lookup gagal → label generik, notifikasi tetap dibuat */ }
  }
  if (model.includes('nexavids') || model.includes('arkxvids')) return 'ARKXVIDS 2.0'
  return 'Generate'
}

/**
 * Buat notifikasi untuk satu job yang selesai/gagal. Mengembalikan id
 * notifikasi, atau null kalau statusnya bukan terminal (tidak ada yang
 * dibuat). Idempoten per job (createNotificationOnce + job_id di pesan):
 * dipanggil ulang untuk job terminal yang sama tidak membuat baris kedua,
 * di luar penjagaan `notified_at` milik queueWorker.
 *
 * Link: job Affiliate mengarah ke campaign-nya (hasil tersimpan di sana);
 * job lain ke '/queue' — hasil ARKX Nxbot yang belum disimpan tetap
 * diunduh lewat halaman Antrean (alur resume yang sudah ada).
 */
export function buatNotifikasiJob(job: JobUntukNotifikasi): number | null {
  const label = labelProvider(job.provider)
  const cuplikan = cuplikanPrompt(job)
  const fitur = namaFiturJob(job)
  const affiliate = job.page === 'affiliate-automation'
  const link = affiliate ? '/generate/affiliate-automation' : '/queue'
  if (job.status === 'done') {
    return createNotificationOnce({
      userId: job.user_id,
      type: 'success',
      title: `${fitur} selesai — jangan generate ulang`,
      message:
        `${label} · ${cuplikan} · Job ${job.job_id} — hasilnya sudah jadi dan tersimpan. ` +
        (affiliate
          ? 'Buka Affiliate Automation untuk melihat/mengunduhnya di campaign kamu. '
          : 'Buka Antrean untuk melihat/mengunduhnya. ') +
        'Generate ulang job yang sama akan memotong saldo/kredit lagi.',
      link,
    })
  }
  if (job.status === 'failed') {
    const sebab = (job.last_error || '').trim().slice(0, 300)
    return createNotificationOnce({
      userId: job.user_id,
      type: 'error',
      title: `${fitur} gagal`,
      message:
        `${label} · ${cuplikan} · Job ${job.job_id} — ${sebab || 'generate tidak selesai.'} ` +
        'Cek status job dan saldo/kredit (termasuk refund bila berlaku) di ' +
        (affiliate ? 'Affiliate Automation' : 'Antrean') +
        ' sebelum generate ulang, supaya tidak terpotong dua kali.',
      link,
    })
  }
  return null
}

/**
 * Hapus notifikasi yang dibuat lebih dari `olderThanDays` hari lalu.
 * created_at memakai CURRENT_TIMESTAMP (UTC), jadi perbandingannya memakai
 * datetime('now') SQLite. Mengembalikan jumlah baris yang dihapus.
 */
export function pruneOldNotifications(olderThanDays = 30): number {
  const hari = Math.max(1, Math.floor(olderThanDays))
  const hasil = db
    .prepare(`DELETE FROM notifications WHERE created_at < datetime('now', ?)`)
    .run(`-${hari} days`)
  return hasil.changes
}
