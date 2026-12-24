import db from '../db.js'
import { queueMaxWaitMs, updateJob } from './nexabotGlobalQueue.js'

/**
 * Tiket pembayaran untuk jalur kredensial server di relay ARKX Nxbot.
 *
 * Kenapa ada
 * ----------
 * Potongan Rp 150 dilakukan klien lewat `/api/nexabot/deduct`, sedangkan relay
 * yang menyuntikkan kunci/sesi induk tidak pernah tahu apakah potongan itu
 * terjadi. Akibatnya member bisa memanggil relay langsung (tanpa browser) dan
 * memakai kredensial server berkali-kali hanya dengan saldo > 0 — biaya
 * upstream-nya ditanggung operator, bukan member.
 *
 * Sekarang relay menuntut `usage_id` hasil `/deduct` (header X-Nexabot-Charge)
 * sebelum memakai kredensial server. Sekali dipakai untuk job yang benar-benar
 * dibuat upstream, tiket itu hangus — jadi satu potongan = satu job.
 *
 * Yang TIDAK diwajibkan: member yang memakai kunci/cookie sendiri (tidak ada
 * uang operator yang dipakai) dan admin (mereka mengelola kredensial server).
 */

/** Umur maksimum usage yang masih boleh dipakai sebagai tiket. */
export const CHARGE_TICKET_TTL_MS = 30 * 60 * 1000

/**
 * Reservasi yang lebih tua dari ini dianggap percobaan yang ditinggalkan:
 * klien tidak mengulang submit setelah 5xx/putus koneksi (hanya 429/throttle,
 * dan itu melepas reservasi). Menahannya lebih lama hanya menyisakan tiket
 * yang tidak bisa dipakai padahal tidak pernah menghasilkan job.
 */
export const RESERVATION_TTL_MS = 2 * 60 * 1000

export interface TicketCheck {
  ok: boolean
  usageId?: number
  reason?: string
}

export function isAdminUser(userId: number): boolean {
  try {
    const row = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role?: string } | undefined
    return row?.role === 'admin'
  } catch {
    return false
  }
}

interface UsageRow {
  id: number
  cost: number
  status: string
  age_ms: number
  segment_jobs_allowed?: number
}

/** Tiket klip segmen affiliate berlaku lebih lama: beberapa klip
 *  berurutan + retry bisa melewati TTL satu job. */
export const CHARGE_TICKET_SEGMEN_TTL_MS = 2 * 60 * 60 * 1000

/** Izinkan satu usage menghasilkan N job segmen terbatas (affiliate
 *  pamer varian). Dipanggil server saat /start; bukan dari klien. */
export function izinkanJobSegmen(usageId: number, jumlahJob: number): void {
  const n = Math.max(1, Math.min(24, Math.floor(jumlahJob) || 1))
  try {
    db.prepare('UPDATE nexabot_usage SET segment_jobs_allowed = ? WHERE id = ?').run(n, usageId)
  } catch (error) {
    console.error('[nexabot-ticket] gagal mengizinkan job segmen:', error)
  }
}

/**
 * Validasi + reservasi tiket. Aman dipanggil sebelum request ke upstream:
 * reservasi ini yang mencegah dua request bersamaan memakai tiket yang sama.
 */
export function reserveChargeTicket(userId: number, rawUsageId: unknown, route: string): TicketCheck {
  const usageId = typeof rawUsageId === 'string' ? Number(rawUsageId.trim()) : Number(rawUsageId)
  if (!Number.isInteger(usageId) || usageId <= 0) {
    return {
      ok: false,
      reason:
        'Pembayaran generate ini belum terverifikasi server (tiket X-Nexabot-Charge tidak ada). ' +
        'Muat ulang aplikasi lalu coba lagi.',
    }
  }

  // Umur dihitung di SQL supaya tidak tergantung timezone mesin (CURRENT_TIMESTAMP
  // SQLite = UTC).
  const usage = db.prepare(`
    SELECT id, cost, status, segment_jobs_allowed,
           CAST((julianday('now') - julianday(created_at)) * 86400000 AS INTEGER) AS age_ms
    FROM nexabot_usage
    WHERE id = ? AND user_id = ?
  `).get(usageId, userId) as UsageRow | undefined

  if (!usage) {
    return { ok: false, reason: 'Tiket pembayaran tidak ditemukan untuk akun ini.' }
  }
  if (usage.status !== 'used') {
    return { ok: false, reason: 'Tiket pembayaran sudah tidak berlaku (generate dibatalkan/direfund).' }
  }
  const jobsDiizinkan = Math.max(1, Number(usage.segment_jobs_allowed) || 1)
  if (usage.age_ms > (jobsDiizinkan > 1 ? CHARGE_TICKET_SEGMEN_TTL_MS : CHARGE_TICKET_TTL_MS)) {
    return { ok: false, reason: 'Tiket pembayaran kedaluwarsa — muat ulang aplikasi lalu coba lagi.' }
  }

  const tiket = db
    .prepare('SELECT state, updated_at, jobs_used FROM nexabot_charge_ticket WHERE usage_id = ?')
    .get(usageId) as { state: string; updated_at: number; jobs_used?: number } | undefined
  const jobsTerpakai = Math.max(0, Number(tiket?.jobs_used) || 0)

  if (tiket?.state === 'consumed' && jobsTerpakai >= jobsDiizinkan) {
    return { ok: false, reason: 'Tiket pembayaran ini sudah dipakai untuk job lain.' }
  }
  if (tiket?.state === 'consumed') {
    // Tiket segmen masih punya jatah job: reservasi ulang untuk klip
    // berikutnya, jobs_used dipertahankan.
    db.prepare("UPDATE nexabot_charge_ticket SET state = 'reserved', updated_at = ?, route = ? WHERE usage_id = ?")
      .run(Date.now(), route, usageId)
    return { ok: true, usageId }
  }

  const now = Date.now()
  if (!tiket) {
    db.prepare(
      `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, created_at, updated_at)
       VALUES (?, ?, ?, 'reserved', ?, ?)`,
    ).run(usageId, userId, route, now, now)
    return { ok: true, usageId }
  }

  if (now - tiket.updated_at > RESERVATION_TTL_MS) {
    // Reservasi basi (percobaan sebelumnya tidak menghasilkan job): LEPAS lalu
    // pasang ulang, bukan menolak. Dulu pesannya menyuruh "coba sekali lagi"
    // padahal percobaan berikutnya ditolak dengan alasan yang sama persis.
    // reserveChargeForJob (jalur orchestrator) sudah berperilaku begini.
    db.prepare("DELETE FROM nexabot_charge_ticket WHERE usage_id = ? AND state = 'reserved'").run(usageId)
    db.prepare(
      `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, jobs_used, created_at, updated_at)
       VALUES (?, ?, ?, 'reserved', ?, ?, ?)`,
    ).run(usageId, userId, route, jobsTerpakai, now, now)
    return { ok: true, usageId }
  }
  // Percobaan ulang yang sah (mis. upstream membalas 429): perpanjang reservasi.
  db.prepare('UPDATE nexabot_charge_ticket SET updated_at = ?, route = ? WHERE usage_id = ?').run(now, route, usageId)
  return { ok: true, usageId }
}

/** Upstream sudah menerima job: tiket hangus. */
export function consumeChargeTicket(usageId: number, jobId: string | null): void {
  try {
    db.prepare(
      "UPDATE nexabot_charge_ticket SET state = 'consumed', jobs_used = jobs_used + 1, job_id = ?, updated_at = ? WHERE usage_id = ? AND state = 'reserved'",
    ).run(jobId, Date.now(), usageId)
  } catch (error) {
    console.error('[nexabot-ticket] gagal menandai tiket terpakai:', error)
  }
}

/**
 * Reservasi tiket untuk job orchestrator.
 *
 * Berbeda dari `reserveChargeTicket` (jalur relay lama): reservasi basi
 * (> RESERVATION_TTL_MS) DILEPAS lalu dipasang ulang dengan `usage_id` yang
 * sama, bukan ditolak. Pengguna tidak perlu generate ulang (dan tidak ada
 * potongan baru) hanya karena satu job menunggu lebih lama dari TTL.
 */
export function reserveChargeForJob(userId: number, usageId: number, jobId: number): { ok: boolean; error?: string } {
  const now = Date.now()
  const result = db.transaction((): { ok: boolean; error?: string; cost?: number } => {
    const usage = db.prepare(`
      SELECT id, cost, status,
             CAST((julianday('now') - julianday(created_at)) * 86400000 AS INTEGER) AS age_ms
      FROM nexabot_usage WHERE id = ? AND user_id = ?
    `).get(usageId, userId) as UsageRow | undefined
    if (!usage) return { ok: false, error: 'Tiket pembayaran tidak ditemukan untuk akun ini.' }
    if (usage.status !== 'used') return { ok: false, error: 'Tiket pembayaran sudah tidak berlaku (generate dibatalkan/direfund).' }
    // Tiket harus tetap sah selama job boleh menunggu di antrean (+ margin).
    // Default tidak berubah: margin hanya dipakai bila batas antre dinaikkan.
    const waitMs = queueMaxWaitMs()
    const ttl = waitMs > CHARGE_TICKET_TTL_MS ? waitMs + 5 * 60_000 : CHARGE_TICKET_TTL_MS
    if (usage.age_ms > ttl) return { ok: false, error: 'Tiket pembayaran kedaluwarsa.' }

    const tiket = db.prepare('SELECT state, updated_at FROM nexabot_charge_ticket WHERE usage_id = ?').get(usageId) as
      | { state: string; updated_at: number }
      | undefined
    if (tiket?.state === 'consumed') return { ok: false, error: 'Tiket pembayaran ini sudah dipakai untuk job lain.' }
    if (tiket && now - Number(tiket.updated_at) > RESERVATION_TTL_MS) {
      db.prepare("DELETE FROM nexabot_charge_ticket WHERE usage_id = ? AND state = 'reserved'").run(usageId)
    }
    db.prepare(
      `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, job_id, created_at, updated_at)
       VALUES (?, ?, 'orchestrator', 'reserved', ?, ?, ?)
       ON CONFLICT(usage_id) DO UPDATE SET
         updated_at = excluded.updated_at, job_id = excluded.job_id, route = excluded.route`,
    ).run(usageId, userId, String(jobId), now, now)
    return { ok: true, cost: usage.cost }
  })()

  // Status job TIDAK diubah di sini: router yang memegang transisi status.
  if (result.ok) updateJob(jobId, { creditsReserved: result.cost ?? 0 })
  return { ok: result.ok, error: result.error }
}

/** Upstream jelas menolak sebelum membuat job (429/4xx): tiket boleh dipakai lagi. */
export function releaseChargeTicket(usageId: number): void {
  try {
    // Tiket segmen yang sudah menghasilkan job tidak dihapus (jobs_used
    // adalah hitungan jatah); cukup kembalikan ke 'consumed'.
    const info = db.prepare(
      "UPDATE nexabot_charge_ticket SET state = 'consumed', updated_at = ? WHERE usage_id = ? AND state = 'reserved' AND jobs_used > 0",
    ).run(Date.now(), usageId)
    if (!info.changes) {
      db.prepare("DELETE FROM nexabot_charge_ticket WHERE usage_id = ? AND state = 'reserved'").run(usageId)
    }
  } catch (error) {
    console.error('[nexabot-ticket] gagal melepas tiket:', error)
  }
}
