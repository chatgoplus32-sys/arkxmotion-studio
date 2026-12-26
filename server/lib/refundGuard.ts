// ─── Penjaga refund klien (P0-10) ────────────────────────────────────────────
//
// Masalah: endpoint /refund di semua wallet hanya mengecek status usage =
// 'used' + kepemilikan, tanpa bukti job-nya gagal. Alurnya: generate → unduh
// hasil → panggil /refund dengan usage_id → saldo kembali utuh. Bisa diulang
// untuk semua wallet.
//
// Bukti job yang dipercaya di sini HANYA yang ditulis server (relay) saat
// submit diterima upstream — bukan status generation_job (bisa diubah klien
// lewat PATCH /api/generation-jobs) dan bukan klaim dari browser.
//
// - ARKX Nxbot: tiket di `nexabot_charge_ticket`. state 'consumed' berarti job
//   sudah diterima upstream (job_id tercatat) → refund klien DITOLAK. state
//   'reserved' yang masih segar (< RESERVATION_TTL_MS) berarti submit
//   mungkin masih berjalan → ditolak juga. Tanpa tiket / reservasi basi →
//   boleh (job tidak pernah dibuat, atau sudah di-refund otomatis server
//   saat upstream menolak dengan jelas).
// - Provider lain (seavi/posbot/runninghub/kie/dirghi/muse/createpulse):
//   tiket di `provider_charge_ticket`. `last_job_id` terisi berarti job
//   sudah diterima upstream → DITOLAK. Tanpa job → boleh (klaim saja /
//   tidak pernah diklaim = tidak ada job, atau penolakan upstream yang
//   sudah di-refund otomatis oleh relay).
//
// Sisa celah yang DIKETAHUI (bukan ditutup PR ini — lihat PR): submit dengan
// kunci member sendiri tidak melewati tiket (relay tidak mengklaim), jadi
// refund setelah sukses dengan kunci sendiri masih lolos gate ini. Menutupnya
// butuh relay mewajibkan header linkage usage pada semua submit kunci
// member — pekerjaan lanjutan terpisah. Gate ini menutup jalur kunci server
// (uang operator) untuk kedelapan wallet.
//
// Jendela sisa lain: tiket yang sudah diklaim tapi `last_job_id` belum
// tercatat (submit masih berjalan / respons upstream 5xx setelah job
// dibuat) masih lolos gate — relay mencatat job di jalur yang sama dengan
// penerimaan upstream, jadi jendelanya sempit (submit yang sudah selesai
// pasti tercatat sebelum browser sempat memanggil /refund).
import db from '../db.js'
import { RESERVATION_TTL_MS } from './nexabotChargeTicket.js'

export type RefundGuardProvider =
  | 'muse'
  | 'seavi'
  | 'posbot'
  | 'runninghub'
  | 'kie'
  | 'dirghi'
  | 'sml'
  | 'muller'
  | 'universeai'
  | 'createpulse'
  | 'nexabot'

export type RefundGateResult = { ok: true } | { ok: false; error: string }

const ERR_JOB_SUDAH_DIBUAT =
  'Generate ini sudah membuat job di provider, jadi tidak bisa di-refund. Kalau hasilnya tidak keluar, hubungi admin.'

/**
 * Apakah usage ini boleh di-refund oleh klien?
 * Dipanggil SETELAH usage ditemukan (milik wallet pemanggil, status 'used').
 */
export function canClientRefund(provider: RefundGuardProvider, usageId: number): RefundGateResult {
  if (provider === 'nexabot') {
    const ticket = db
      .prepare('SELECT state, updated_at FROM nexabot_charge_ticket WHERE usage_id = ?')
      .get(usageId) as { state: string; updated_at: number } | undefined
    if (!ticket) return { ok: true }
    if (ticket.state === 'consumed') return { ok: false, error: ERR_JOB_SUDAH_DIBUAT }
    if (ticket.state === 'reserved' && Date.now() - Number(ticket.updated_at) < RESERVATION_TTL_MS) {
      return {
        ok: false,
        error: 'Generate ini masih diproses (submit belum selesai). Tunggu sebentar, lalu coba lagi kalau memang gagal.',
      }
    }
    return { ok: true }
  }

  const ticket = db
    .prepare('SELECT last_job_id, used_jobs, updated_at FROM provider_charge_ticket WHERE provider = ? AND usage_id = ?')
    .get(provider, usageId) as { last_job_id: string | null; used_jobs: number; updated_at: number } | undefined
  if (ticket?.last_job_id) return { ok: false, error: ERR_JOB_SUDAH_DIBUAT }
  // Klaim segar tanpa job_id = submit mungkin masih berjalan (race refund).
  if (ticket && ticket.used_jobs > 0 && Date.now() - Number(ticket.updated_at) < 10 * 60 * 1000) {
    return { ok: false, error: 'Generate ini masih diproses (submit belum selesai). Tunggu sebentar, lalu coba lagi kalau memang gagal.' }
  }
  return { ok: true }
}
