import db from '../db.js'
import { queueMaxWaitMs, updateJob } from './nexabotGlobalQueue.js'
import { recordProviderJobOwner as recordNexabotJobOwnerRaw, ticketModelMatches } from './providerChargeTicket.js'

function recordNexabotJobOwner(jobId: string, userId: number, usageId: number): void {
  recordNexabotJobOwnerRaw('nexabot', jobId, userId, usageId)
}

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
 * Perpanjangan TTL tiket selama mengantre premium-web: heartbeat retry
 * klien (tiap ±30 detik) menyegarkan reservasi antrean, dan tiket yang
 * umurnya melewati TTL tetap sah selama heartbeat-nya segar — member yang
 * antre sah tidak boleh gagal 402 "kedaluwarsa" tepat saat gilirannya tiba.
 * Batas keras total perpanjangan supaya tiket lama tidak hidup selamanya.
 */
export const CHARGE_TICKET_QUEUE_EXTEND_MAX_MS = 3 * 60 * 60 * 1000
/** Heartbeat antrean dianggap segar selama ini (retry klien ±30 dtk + jitter). */
export const CHARGE_TICKET_QUEUE_HEARTBEAT_MS = 180 * 1000
/** Penanda route reservasi yang dibuat heartbeat antrean premium-web. */
export const CHARGE_TICKET_QUEUE_ROUTE = 'premium-web-queue'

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
  model: string | null
}

/**
 * Model tagih yang sah untuk job orchestrator (model + payload klien).
 * Payload menentukan endpoint/mode upstream sebenarnya, jadi payload tidak
 * boleh menyelinapkan mode mahal di balik model job murah (mis. model
 * `music` + payload mode `t2v`). Gambar ditagih rata `gpt-image`/`img`
 * walau model upstream-nya nano/gpt/mai.
 */
export function nexabotExpectedModels(model: unknown, payload?: unknown): string[] {
  const m = String(model || '').trim().toLowerCase()
  const p = payload && typeof payload === 'object' ? (payload as Record<string, any>) : {}
  const mode = typeof p.mode === 'string' ? p.mode.trim().toLowerCase() : ''
  if (/^(nano_banana|gpt_image|mai_image)/.test(m)) return ['gpt-image', 'img', m]
  if (m === 'veo_t2v' || m === 'veo_i2v') return [m]
  if (m === 'omni_flash' || m === 'omni_lama') return [mode || 't2v', m]
  if (mode === 'img') return ['img', 'gpt-image']
  if (mode) return [mode]
  if (m === 'img' || m === 'gpt-image') return ['img', 'gpt-image']
  return m ? [m] : []
}

/** Model job orchestrator yang dikenal relay (whitelist enqueue). */
export function nexabotOrchestratorModelAllowed(model: unknown, payload?: unknown): boolean {
  const m = String(model || '').trim().toLowerCase()
  const p = payload && typeof payload === 'object' ? (payload as Record<string, any>) : {}
  const mode = typeof p.mode === 'string' ? p.mode.trim().toLowerCase() : ''
  const payloadModel = typeof p.model === 'string' ? p.model.trim().toLowerCase() : ''
  if (payloadModel && !['omni_flash', 'omni_lama'].includes(payloadModel)
      && !/^(nano_banana|gpt_image|mai_image)/.test(payloadModel)) return false
  if (/^(nano_banana|gpt_image|mai_image)/.test(m)) return !mode || mode === 'img'
  if (m === 'veo_t2v') return !mode || mode === 't2v'
  if (m === 'veo_i2v') return !mode || mode === 'i2v'
  if (['t2v', 'i2v', 'sfv', 'r2v', 'extend', 'music', 'tts'].includes(m)) return !mode || mode === m
  if (m === 'omni_flash' || m === 'omni_lama') {
    return !mode || ['t2v', 'i2v', 'sfv', 'r2v', 'extend'].includes(mode)
  }
  if (m === 'img' || m === 'gpt-image') return !mode || mode === 'img'
  return false
}

function modelTidakCocok(paidModel: string | null, expectedModel?: string | string[] | null): string | null {
  if (expectedModel == null) return null
  if (ticketModelMatches('nexabot', paidModel, expectedModel)) return null
  const harap = (Array.isArray(expectedModel) ? expectedModel : [expectedModel]).join('/')
  return `Tiket pembayaran untuk model ${paidModel || '(kosong)'} tidak bisa dipakai untuk generate ${harap}. Muat ulang aplikasi lalu coba lagi.`
}

/**
 * Validasi + reservasi tiket. Aman dipanggil sebelum request ke upstream:
 * reservasi ini yang mencegah dua request bersamaan memakai tiket yang sama.
 */
export function reserveChargeTicket(
  userId: number,
  rawUsageId: unknown,
  route: string,
  expectedModel?: string | string[] | null,
  opts: { izinkanPerpanjangAntre?: boolean } = {},
): TicketCheck {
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
    SELECT id, cost, status, model,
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
  // Binding model/durasi/resolusi: varian bertarif beda terkode di nama
  // model tagih (happywan_15s, nexavids_*, premium *_mode, dst).
  const salahModel = modelTidakCocok(usage.model, expectedModel)
  if (salahModel) return { ok: false, reason: salahModel }

  const tiket = db
    .prepare('SELECT state, route, updated_at FROM nexabot_charge_ticket WHERE usage_id = ?')
    .get(usageId) as { state: string; route: string; updated_at: number } | undefined

  if (tiket?.state === 'consumed') {
    return { ok: false, reason: 'Tiket pembayaran ini sudah dipakai untuk job lain.' }
  }

  const now = Date.now()
  if (usage.age_ms > CHARGE_TICKET_TTL_MS) {
    // Pengecualian antrean premium-web: tiket yang heartbeat antreannya
    // segar (member benar-benar masih mengantre, bukan tiket lama yang
    // dihidupkan lagi) tetap sah sampai batas perpanjangan total.
    const heartbeatSegar =
      opts.izinkanPerpanjangAntre === true
      && tiket?.state === 'reserved'
      && tiket.route === CHARGE_TICKET_QUEUE_ROUTE
      && now - tiket.updated_at <= CHARGE_TICKET_QUEUE_HEARTBEAT_MS
      && usage.age_ms <= CHARGE_TICKET_TTL_MS + CHARGE_TICKET_QUEUE_EXTEND_MAX_MS
    if (!heartbeatSegar) {
      return { ok: false, reason: 'Tiket pembayaran kedaluwarsa — muat ulang aplikasi lalu coba lagi.' }
    }
  }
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
      `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, created_at, updated_at)
       VALUES (?, ?, ?, 'reserved', ?, ?)`,
    ).run(usageId, userId, route, now, now)
    return { ok: true, usageId }
  }
  // Percobaan ulang yang sah (mis. upstream membalas 429): perpanjang reservasi.
  db.prepare('UPDATE nexabot_charge_ticket SET updated_at = ?, route = ? WHERE usage_id = ?').run(now, route, usageId)
  return { ok: true, usageId }
}

/**
 * Heartbeat tiket selama mengantre premium-web: segarkan reservasi antrean
 * supaya TTL tiket tidak habis di tengah antrean (lihat konstanta di atas).
 *
 * Tiket yang SUDAH kedaluwarsa sebelum pertama kali mengantre tidak
 * dihidupkan lagi: perpanjangan hanya jalan bila tiket masih dalam TTL,
 * atau heartbeat antrean sebelumnya masih segar. `paksaSetelah429` hanya
 * untuk server sendiri sesudah relay menjawab 429 antrean/rate-limit pada
 * percobaan yang tiketnya baru saja terverifikasi — reservasi dilepas oleh
 * jalur 429, jadi heartbeat berikutnya tidak boleh gagal hanya karena itu.
 */
export function perpanjangTiketAntrePremium(
  userId: number,
  rawUsageId: unknown,
  expectedModel?: string | string[] | null,
  opts: { paksaSetelah429?: boolean } = {},
): TicketCheck {
  const usageId = typeof rawUsageId === 'string' ? Number(rawUsageId.trim()) : Number(rawUsageId)
  if (!Number.isInteger(usageId) || usageId <= 0) {
    return {
      ok: false,
      reason:
        'Pembayaran generate ini belum terverifikasi server (tiket X-Nexabot-Charge tidak ada). ' +
        'Muat ulang aplikasi lalu coba lagi.',
    }
  }
  const usage = db.prepare(`
    SELECT id, cost, status, model,
           CAST((julianday('now') - julianday(created_at)) * 86400000 AS INTEGER) AS age_ms
    FROM nexabot_usage
    WHERE id = ? AND user_id = ?
  `).get(usageId, userId) as UsageRow | undefined
  if (!usage) return { ok: false, reason: 'Tiket pembayaran tidak ditemukan untuk akun ini.' }
  if (usage.status !== 'used') {
    return { ok: false, reason: 'Tiket pembayaran sudah tidak berlaku (generate dibatalkan/direfund).' }
  }
  const salahModel = modelTidakCocok(usage.model, expectedModel)
  if (salahModel) return { ok: false, reason: salahModel }

  const tiket = db
    .prepare('SELECT state, route, updated_at FROM nexabot_charge_ticket WHERE usage_id = ?')
    .get(usageId) as { state: string; route: string; updated_at: number } | undefined
  if (tiket?.state === 'consumed') {
    return { ok: false, reason: 'Tiket pembayaran ini sudah dipakai untuk job lain.' }
  }

  const now = Date.now()
  if (usage.age_ms > CHARGE_TICKET_TTL_MS) {
    const heartbeatSegar =
      tiket?.state === 'reserved'
      && tiket.route === CHARGE_TICKET_QUEUE_ROUTE
      && now - tiket.updated_at <= CHARGE_TICKET_QUEUE_HEARTBEAT_MS
    const bolehPerpanjang =
      (heartbeatSegar || opts.paksaSetelah429 === true)
      && usage.age_ms <= CHARGE_TICKET_TTL_MS + CHARGE_TICKET_QUEUE_EXTEND_MAX_MS
    if (!bolehPerpanjang) {
      return { ok: false, reason: 'Tiket pembayaran kedaluwarsa — muat ulang aplikasi lalu coba lagi.' }
    }
  }

  db.prepare(
    `INSERT INTO nexabot_charge_ticket (usage_id, user_id, route, state, created_at, updated_at)
     VALUES (?, ?, ?, 'reserved', ?, ?)
     ON CONFLICT(usage_id) DO UPDATE SET
       route = excluded.route, updated_at = excluded.updated_at
       WHERE nexabot_charge_ticket.state = 'reserved'`,
  ).run(usageId, userId, CHARGE_TICKET_QUEUE_ROUTE, now, now)
  return { ok: true, usageId }
}

/** Upstream sudah menerima job: tiket hangus. */
export function consumeChargeTicket(usageId: number, jobId: string | null): void {
  try {
    if (jobId) {
      const row = db.prepare('SELECT user_id FROM nexabot_charge_ticket WHERE usage_id = ?').get(usageId) as
        | { user_id: number } | undefined
      if (row?.user_id) {
        // Impor dinamis dihindari: providerChargeTicket tidak mengimpor modul ini.
        recordNexabotJobOwner(jobId, row.user_id, usageId)
      }
    }
    db.prepare(
      "UPDATE nexabot_charge_ticket SET state = 'consumed', job_id = ?, updated_at = ? WHERE usage_id = ? AND state = 'reserved'",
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
export function reserveChargeForJob(userId: number, usageId: number, jobId: number, expectedModel?: string | string[] | null): { ok: boolean; error?: string } {
  const now = Date.now()
  const result = db.transaction((): { ok: boolean; error?: string; cost?: number } => {
    const usage = db.prepare(`
      SELECT id, cost, status, model,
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
    const salahModel = modelTidakCocok(usage.model, expectedModel)
    if (salahModel) return { ok: false, error: salahModel }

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
    db.prepare("DELETE FROM nexabot_charge_ticket WHERE usage_id = ? AND state = 'reserved'").run(usageId)
  } catch (error) {
    console.error('[nexabot-ticket] gagal melepas tiket:', error)
  }
}

/**
 * Tiket generate ulang GRATIS sekali untuk hasil Affiliate yang audio
 * Omni-nya terbukti anomali oleh verifikasi transkrip ketat server
 * (audit Alexander 26 Des 2026). Member sudah membayar job pertama;
 * anomali bukan kesalahannya, jadi job pengganti tidak dipotong lagi
 * dan tidak diganti TTS. Idempoten per job anomali (batch_id penanda):
 * simpan ulang job yang sama mengembalikan tiket yang sama, dan tiket
 * itu sendiri sekali pakai seperti tiket charge biasa — tidak bisa
 * jadi jalur generate gratis berulang.
 */
export function terbitkanTiketRetryAffiliate(userId: number, jobId: string, model?: string): number | null {
  const job = String(jobId || '').trim()
  if (!userId || !job) return null
  const batchId = `affiliate-retry:${job}`
  const ada = db.prepare('SELECT id FROM nexabot_usage WHERE user_id = ? AND batch_id = ?')
    .get(userId, batchId) as { id: number } | undefined
  if (ada) return ada.id
  const m = model === 'i2v' ? 'i2v' : 't2v'
  const hasil = db.prepare(
    "INSERT INTO nexabot_usage (user_id, model, cost, batch_id, status) VALUES (?, ?, 0, ?, 'used')",
  ).run(userId, m, batchId)
  return Number(hasil.lastInsertRowid) || null
}
