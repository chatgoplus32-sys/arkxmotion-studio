import db from '../db.js'
import { PROVIDER_SPECS, type ServerKeyProvider } from './providerMasterKey.js'
import { autoRefundUsage, type AutoRefundHasil } from './autoRefund.js'
import { walletUserIdFor } from './effectiveWallet.js'
import { kieModelKey } from '../../shared/pricing.js'

/**
 * Tiket pembayaran untuk jalur kunci server ARKX SV labs.
 *
 * Kenapa ada
 * ----------
 * Potongan saldo dilakukan klien lewat `/api/seavi/deduct`, sedangkan relay
 * yang menyuntikkan kunci server tidak
 * pernah tahu apakah potongan itu benar-benar terjadi. Tanpa tiket, member
 * (atau siapa pun yang memegang JWT-nya) bisa memanggil relay langsung dan
 * memakai kunci operator berkali-kali padahal saldonya sudah habis.
 *
 * Klien mengirim `usage_id` hasil `/deduct` sebagai header X-Provider-Charge.
 * Satu usage boleh menghasilkan sebanyak `units` job — angka itu ditulis
 * server saat potong (mis. Motion Control multi-slot membayar 3 job sekaligus),
 * jadi klien tidak bisa mengarang jumlahnya.
 */

/** Umur maksimum usage yang masih boleh dipakai sebagai tiket. */
export const CHARGE_TICKET_TTL_MS = 2 * 60 * 60 * 1000

export interface TicketCheck {
  ok: boolean
  usageId?: number
  reason?: string
  code?: string
}

/**
 * Normalisasi nama model tagih untuk perbandingan tiket.
 * Klien kadang mengirim prefix katalog (`kie:kling-3.0-motion`, `sv:…`,
 * `nb:…`) sedangkan relay melihat id upstream (`kling-3.0/motion-control`).
 * Keduanya harus dianggap model yang sama; combo `model|mode|durasi|resolusi`
 * (UniverseAI/SML) dipertahankan utuh supaya durasi/resolusi ikut terikat.
 */
export function normalizeTicketModel(provider: string, model: unknown): string {
  let raw = String(model ?? '').trim().toLowerCase()
  if (!raw) return ''
  const prefix = /^([a-z]{1,4}):(.+)$/.exec(raw)
  if (prefix) raw = prefix[2]
  if (provider === 'kie') raw = kieModelKey(raw).toLowerCase()
  return raw
}

/** Apakah model yang dibayar cocok dengan salah satu nama yang diharapkan relay. */
export function ticketModelMatches(provider: string, paidModel: unknown, expected: unknown): boolean {
  const paid = normalizeTicketModel(provider, paidModel)
  const list = (Array.isArray(expected) ? expected : [expected])
    .map((m) => normalizeTicketModel(provider, m)).filter(Boolean)
  if (!list.length) return true
  // Tiket tanpa model (deduct kosong = tarif default) tidak boleh dipakai
  // submit model apa pun yang relay kenali — itu celah deduct-murah.
  if (!paid) return false
  return list.includes(paid)
}

// ─── Kepemilikan job provider (anti-IDOR status/unduh) ─────────────────────
// Job yang dibuat dengan kredensial SERVER hanya boleh dipoll/diunduh
// pemiliknya. `last_job_id` tiket tidak cukup (multi-job menimpanya, admin
// tanpa tiket), jadi tiap job dicatat di sini saat submit diterima upstream.
db.exec(`
  CREATE TABLE IF NOT EXISTS provider_job_owner (
    provider TEXT NOT NULL,
    job_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    usage_id INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (provider, job_id)
  )
`)

export function recordProviderJobOwner(
  provider: string, jobId: unknown, userId: number | null | undefined, usageId?: number | null,
): void {
  const id = String(jobId ?? '').trim().slice(0, 200)
  if (!id || !userId) return
  try {
    db.prepare(
      `INSERT INTO provider_job_owner (provider, job_id, user_id, usage_id, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(provider, job_id) DO NOTHING`,
    ).run(provider, id, userId, usageId ?? null, Date.now())
  } catch (error) {
    console.error(`[provider-job-owner] gagal mencatat ${provider}:`, error)
  }
}

function ownerFrom(sql: string, params: unknown[]): number | null {
  try {
    const row = db.prepare(sql).get(...(params as any[])) as { user_id?: number | null } | undefined
    return row?.user_id != null ? Number(row.user_id) : null
  } catch { return null }
}

/**
 * Pemilik job menurut catatan server, termasuk bukti lama sebelum tabel
 * owner ada (tiket charge, notif generate, owner Dirghi/UniverseAI,
 * tiket Nexabot, job orchestrator Nexabot, usage Clipper, draft Muller).
 * Null = tidak dikenal.
 *
 * `generation_job` SENGAJA tidak dipakai sebagai bukti: barisnya dicatat
 * klien sendiri (POST /api/generation-jobs menerima jobId apa pun), jadi
 * memakainya berarti siapa pun bisa mengklaim job orang lain hanya dengan
 * mendaftarkan id-nya — IDOR lewat klaim.
 */
export function providerJobOwnerId(provider: string, jobId: unknown): number | null {
  const id = String(jobId ?? '').trim()
  if (!id) return null
  return ownerFrom('SELECT user_id FROM provider_job_owner WHERE provider = ? AND job_id = ?', [provider, id])
    ?? ownerFrom('SELECT user_id FROM provider_charge_ticket WHERE provider = ? AND last_job_id = ? ORDER BY updated_at DESC LIMIT 1', [provider, id])
    ?? ownerFrom('SELECT user_id FROM generate_notified WHERE provider = ? AND job_id = ?', [provider, id])
    ?? (provider === 'dirghi' ? ownerFrom('SELECT user_id FROM dirghi_task_owner WHERE task_id = ?', [id]) : null)
    ?? (provider === 'universeai' ? ownerFrom('SELECT user_id FROM universeai_task_owner WHERE task_id = ?', [id]) : null)
    ?? (provider === 'nexabot' ? ownerFrom('SELECT user_id FROM nexabot_charge_ticket WHERE job_id = ? ORDER BY updated_at DESC LIMIT 1', [id]) : null)
    ?? (provider === 'nexabot' ? ownerFrom("SELECT user_id FROM nexabot_global_job WHERE provider_job_id = ? AND provider_job_id != '' ORDER BY id DESC LIMIT 1", [id]) : null)
    ?? (provider === 'clipper' ? ownerFrom("SELECT user_id FROM clipper_usage WHERE ref_id = ? AND kind = 'render' ORDER BY id DESC LIMIT 1", [id]) : null)
    ?? (provider === 'muller' ? ownerFrom('SELECT user_id FROM muller_script_owner WHERE script_id = ?', [id]) : null)
}

/**
 * Pesan penolakan status/unduh job berkredensial server. Sama untuk job
 * milik orang lain dan job lama tanpa catatan pemilik (tidak membocorkan
 * keberadaan job), tapi menyebut jalur klaim manualnya dengan jelas:
 * klaim mandiri tidak disediakan karena memegang id saja bukan bukti
 * kepemilikan untuk provider non-capability.
 */
export function pesanJobTidakDitemukan(label: string): string {
  return `${label} tidak ditemukan untuk akun ini. ` +
    'Bila ini job lama dari sebelum pencatatan pemilik, hubungi admin untuk klaim manual.'
}

/** Provider yang job-nya boleh diklaim manual oleh admin. */
export const PROVIDER_JOB_OWNER_PROVIDERS = new Set([
  'posbot', 'seavi', 'kie', 'runninghub', 'createpulse', 'muse', 'clipper',
  'clipper-plan', 'sml', 'muller', 'dirghi', 'universeai', 'nexabot',
])

/**
 * Klaim manual job lama tanpa owner oleh admin (sudah diverifikasi admin
 * di luar sistem, mis. dari bukti pembayaran member). Menolak menimpa
 * pemilik yang sudah tercatat dari bukti mana pun — klaim hanya mengisi
 * kekosongan, tidak pernah memindahkan job antar-member.
 */
export function claimProviderJobOwner(
  provider: string, jobId: unknown, userId: number,
): { ok: true; ownerId: number; alreadyOwned: boolean } | { ok: false; error: string } {
  const id = String(jobId ?? '').trim().slice(0, 200)
  if (!PROVIDER_JOB_OWNER_PROVIDERS.has(provider)) return { ok: false, error: `Provider ${provider} tidak dikenal.` }
  if (!id) return { ok: false, error: 'jobId wajib diisi.' }
  if (!Number.isInteger(userId) || userId <= 0) return { ok: false, error: 'userId tidak valid.' }
  const user = ownerFrom('SELECT id AS user_id FROM users WHERE id = ?', [userId])
  if (user == null) return { ok: false, error: `User ${userId} tidak ditemukan.` }
  const existing = providerJobOwnerId(provider, id)
  if (existing != null) {
    if (existing === userId || existing === walletUserIdFor(userId)) {
      recordProviderJobOwner(provider, id, existing)
      return { ok: true, ownerId: existing, alreadyOwned: true }
    }
    return { ok: false, error: 'Job ini sudah tercatat milik akun lain; klaim ditolak.' }
  }
  recordProviderJobOwner(provider, id, userId)
  return { ok: true, ownerId: userId, alreadyOwned: false }
}

/**
 * Boleh tidaknya user ini membaca job provider berkredensial server.
 * Admin boleh; pemilik boleh (termasuk wallet induk akun add-on, karena
 * tiket dicatat atas wallet pemilik saldo); job tak dikenal DITOLAK —
 * tanpa catatan kepemilikan tidak ada bukti job ini milik pemanggil.
 */
export function canAccessProviderJob(
  provider: string, jobId: unknown, userId: number | null | undefined, isAdmin = false,
): boolean {
  if (isAdmin) return true
  if (!userId) return false
  const owner = providerJobOwnerId(provider, jobId)
  if (owner == null) return false
  // Backfill: bukti lama (tiket/notif/owner provider) dipersist ke tabel
  // owner supaya pemeriksaan berikutnya satu sumber dan job lama yang sah
  // tidak bergantung selamanya pada tabel bukti yang bisa dibersihkan.
  recordProviderJobOwner(provider, jobId, owner)
  return owner === userId || owner === walletUserIdFor(userId)
}

interface UsageRow {
  id: number
  units: number
  status: string
  model?: string
  age_ms: number
}

/**
 * Klaim satu jatah job dari usage ini. Aman dipanggil paralel: UPDATE bersyarat
 * `used_jobs < max_jobs` memastikan jumlah job tidak melebihi yang dibayar.
 */
export function claimChargeTicket(
  provider: ServerKeyProvider,
  userId: number,
  rawUsageId: unknown,
  expectedModel?: unknown,
): TicketCheck {
  const usageId = typeof rawUsageId === 'string' ? Number(rawUsageId.trim()) : Number(rawUsageId)
  if (!Number.isInteger(usageId) || usageId <= 0) {
    return {
      ok: false,
      reason:
        'Pembayaran generate ini belum terverifikasi server (tiket X-Provider-Charge tidak ada). ' +
        'Muat ulang aplikasi lalu coba lagi.',
    }
  }

  // Umur dihitung di SQL supaya tidak tergantung timezone mesin (CURRENT_TIMESTAMP
  // SQLite = UTC).
  const tabel = PROVIDER_SPECS[provider].usageTable
  const usage = db.prepare(`
    SELECT id, units, status, model,
           CAST((julianday('now') - julianday(created_at)) * 86400000 AS INTEGER) AS age_ms
    FROM ${tabel}
    WHERE id = ? AND user_id = ?
  `).get(usageId, userId) as UsageRow | undefined

  if (!usage) {
    return { ok: false, reason: 'Tiket pembayaran tidak ditemukan untuk akun ini.' }
  }
  if (usage.status !== 'used') {
    return { ok: false, reason: 'Tiket pembayaran sudah tidak berlaku (generate dibatalkan/direfund).' }
  }
  // Tiket terikat model yang dibayar: deduct model murah tidak bisa
  // dipakai submit model mahal (bila relay tahu model request-nya).
  if (!ticketModelMatches(provider, usage.model, expectedModel)) {
    return { ok: false, code: 'CHARGE_MODEL_MISMATCH', reason: 'Tiket pembayaran ini untuk model lain. Generate ulang dari aplikasi agar pembayaran sesuai model.' }
  }
  if (usage.age_ms > CHARGE_TICKET_TTL_MS) {
    return { ok: false, reason: 'Tiket pembayaran kedaluwarsa — muat ulang aplikasi lalu coba lagi.' }
  }

  const maxJobs = Math.max(1, Number(usage.units) || 1)
  const now = Date.now()
  db.prepare(`
    INSERT INTO provider_charge_ticket (provider, usage_id, user_id, max_jobs, used_jobs, created_at, updated_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(provider, usage_id) DO NOTHING
  `).run(provider, usageId, userId, maxJobs, now, now)

  const klaim = db.prepare(`
    UPDATE provider_charge_ticket
    SET used_jobs = used_jobs + 1, updated_at = ?
    WHERE provider = ? AND usage_id = ? AND used_jobs < max_jobs
  `).run(now, provider, usageId)

  if (klaim.changes === 0) {
    return {
      ok: false,
      reason: `Tiket pembayaran ini sudah dipakai untuk ${maxJobs} job yang dibayar.`,
    }
  }
  return { ok: true, usageId }
}

/** Upstream jelas menolak sebelum job dibuat: kembalikan jatah yang diklaim. */
export function releaseChargeTicket(provider: ServerKeyProvider, usageId: number): void {
  try {
    db.prepare(`
      UPDATE provider_charge_ticket
      SET used_jobs = MAX(0, used_jobs - 1), updated_at = ?
      WHERE provider = ? AND usage_id = ?
    `).run(Date.now(), provider, usageId)
  } catch (error) {
    console.error(`[provider-ticket] gagal melepas tiket ${provider}:`, error)
  }
}

/** Upstream menerima job: simpan id-nya untuk jejak (jatah tetap terpakai). */
export function noteChargeTicketJob(provider: ServerKeyProvider, usageId: number, jobId: string | null): void {
  try {
    db.prepare(`
      UPDATE provider_charge_ticket SET last_job_id = ?, updated_at = ?
      WHERE provider = ? AND usage_id = ?
    `).run(jobId, Date.now(), provider, usageId)
    if (jobId) {
      const row = db.prepare('SELECT user_id FROM provider_charge_ticket WHERE provider = ? AND usage_id = ?')
        .get(provider, usageId) as { user_id: number } | undefined
      recordProviderJobOwner(provider, jobId, row?.user_id, usageId)
    }
  } catch (error) {
    console.error(`[provider-ticket] gagal mencatat job ${provider}:`, error)
  }
}

/**
 * Job yang tercatat di tiket ini sudah gagal final (dikonfirmasi status
 * upstream) → kembalikan saldo sekarang, jangan menunggu sweeper.
 * Idempoten: baris usage hanya bisa `used` sekali.
 *
 * Hanya tiket 1-job: tiket multi-job hanya menyimpan `last_job_id`
 * terakhir, jadi refund penuh bisa mengembalikan job lain yang sukses
 * (aturan yang sama dengan sweeper). Multi-job tetap jalur manual/admin.
 */
export function refundChargeTicketForJob(provider: ServerKeyProvider, jobId: string): AutoRefundHasil {
  const spec = PROVIDER_SPECS[provider]
  const row = db
    .prepare('SELECT usage_id, max_jobs FROM provider_charge_ticket WHERE provider = ? AND last_job_id = ? ORDER BY updated_at DESC LIMIT 1')
    .get(provider, jobId) as { usage_id: number; max_jobs: number } | undefined
  if (!row || row.max_jobs !== 1) return { refunded: 0, amount: 0, status: 'not_found' }
  return autoRefundUsage(spec.usageTable, spec.balanceTable, row.usage_id)
}

/**
 * Refund job gagal final berdasarkan catatan pemilik server
 * (`provider_job_owner.usage_id`, ditulis relay saat submit diterima) —
 * dipakai watcher generik Seavi/Kie yang memfinalisasi job walau tab
 * member sudah ditutup. Lebih tepat daripada tiket `last_job_id` (job
 * ini persis job yang gagal), tetapi guard multi-job tetap berlaku:
 * usage yang membayar >1 job tidak direfund penuh otomatis karena job
 * lain dari usage yang sama bisa saja sukses (aturan sweeper yang sama).
 *
 * `usageId: null` = job tanpa potongan (admin) — pemanggil tidak boleh
 * mengklaim refund maupun memperingatkan soal saldo.
 */
export function refundProviderJobOwnerUsage(
  provider: ServerKeyProvider, jobId: string,
): { usageId: number | null; hasil: AutoRefundHasil | null } {
  const spec = PROVIDER_SPECS[provider]
  let owner: { usage_id: number | null } | undefined
  try {
    owner = db.prepare(
      'SELECT usage_id FROM provider_job_owner WHERE provider = ? AND job_id = ?',
    ).get(provider, jobId) as { usage_id: number | null } | undefined
  } catch { /* tabel owner belum ada: jatuh ke tiket di bawah */ }
  const usageId = owner?.usage_id != null ? Number(owner.usage_id) : null
  if (usageId == null) {
    // Job lama sebelum owner mencatat usage_id: tiket last_job_id masih
    // bisa membuktikan pasangan usage↔job (guard 1-job di dalamnya).
    const viaTiket = refundChargeTicketForJob(provider, jobId)
    return { usageId: null, hasil: viaTiket.status === 'not_found' ? null : viaTiket }
  }
  const tiket = db.prepare(
    'SELECT max_jobs FROM provider_charge_ticket WHERE provider = ? AND usage_id = ?',
  ).get(provider, usageId) as { max_jobs: number } | undefined
  if (tiket && tiket.max_jobs !== 1) {
    return { usageId, hasil: { refunded: 0, amount: 0, status: 'not_found' } }
  }
  return { usageId, hasil: autoRefundUsage(spec.usageTable, spec.balanceTable, usageId) }
}
