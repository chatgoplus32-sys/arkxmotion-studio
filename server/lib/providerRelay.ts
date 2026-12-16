import type { Request } from 'express'
import { userIdFromToken } from './appToken.js'
import { walletUserIdFor } from './effectiveWallet.js'
import { isAdminUser, keyEligibility, masterKey, providerLabel, PROVIDER_SPECS, type ServerKeyProvider } from './providerMasterKey.js'
import { claimChargeTicket, noteChargeTicketJob, releaseChargeTicket } from './providerChargeTicket.js'
import { autoRefundUsage } from './autoRefund.js'

/**
 * Kebijakan kredensial relay ARKX SV labs.
 *
 * Relay menerima dua bentuk kredensial:
 *   1. `Authorization: Bearer <kunci provider>` — kunci milik member (perilaku
 *      lama). Relay meneruskannya apa adanya; tidak ada uang operator yang
 *      dipakai, jadi tidak perlu tiket.
 *   2. `X-App-Token: <JWT app>` (+ `X-Provider-Charge: <usage_id>` untuk submit)
 *      — relay menyuntikkan kunci milik operator. Member harus login, punya
 *      saldo/token (atau admin), dan untuk request yang membuat job harus
 *      membawa tiket pembayaran dari /deduct.
 *
 * Nama header `X-App-Token` dipakai karena `Authorization` sudah berarti kunci
 * provider di kontrak relay ini.
 */

/** Path upstream yang MEMBUAT job (memakai kredit upstream). */
const CONSUMING_PATH: Record<ServerKeyProvider, RegExp> = {
  seavi: /^generate\/?$/,
  posbot: /^generate\/?$/,
  // RunningHub memakai body {action}, bukan subpath — klasifikasi consuming
  // dilakukan di relay-nya sendiri (rhActionConsuming), jadi pola ini tidak dipakai.
  runninghub: /^$/,
  // Clipper memakai relay sendiri (authenticateToken + master key), bukan
  // jalur kredensial providerRelay — pola ini tidak dipakai.
  clipper: /^$/,
  // Kie AI memakai relay sendiri (server/routes/publicEmixKie.ts, action
  // submit/upload/status/credit) — pola ini tidak dipakai di sini, tapi
  // entri harus ada supaya tipe ServerKeyProvider lengkap.
  kie: /^$/,
  dirghi: /^video\/generate\/?$/,
  universeai: /^generate\/?$/,
  sml: /^render\/?$/,
  muller: /^tasks\/?$/,
  // CreatePulse memakai relay sendiri (publicCreatepulse.ts, action
  // generate/status/download) — pola ini tidak dipakai di sini, tapi entri
  // harus ada supaya tipe ServerKeyProvider lengkap.
  createpulse: /^$/,
}

export function isConsumingRequest(provider: ServerKeyProvider, method: string, subpath: string): boolean {
  return method.toUpperCase() === 'POST' && CONSUMING_PATH[provider].test(subpath.replace(/^\/+/, ''))
}

export type CredentialDecision =
  | { kind: 'client' }
  | { kind: 'server'; secret: string; usageId: number | null }
  | { kind: 'reject'; status: number; error: string }

function appUserId(req: Request): number | null {
  const header = req.headers['x-app-token']
  return userIdFromToken(Array.isArray(header) ? header[0] : header)
}

/** Jelaskan kedua jalur yang tersedia, supaya pesan penolakan bisa ditindak. */
function butuhIdentitas(provider: ServerKeyProvider): string {
  const label = providerLabel(provider)
  return (
    `Kunci ${label} milik server hanya untuk member yang login. ` +
    `Tanpa akun app, tempel API key ${label} Anda sendiri lewat header Authorization.`
  )
}

/**
 * Putuskan kredensial mana yang dipakai untuk request ini.
 *
 * Rute BACA (`?path=jobs/{id}`, status polling, dsb.) cukup membutuhkan
 * identitas, bukan kelayakan saldo: job yang sudah berjalan harus tetap bisa
 * dipoll walau saldo member habis di tengah jalan. Yang wajib membawa tiket
 * hanya request yang membuat job.
 */
export function decideCredential(
  provider: ServerKeyProvider,
  req: Request,
  hasClientKey: boolean,
  consuming: boolean,
): CredentialDecision {
  if (hasClientKey) return { kind: 'client' }

  const userId = appUserId(req)
  if (!userId) return { kind: 'reject', status: 401, error: butuhIdentitas(provider) }

  const secret = masterKey(provider)
  if (!secret) {
    return {
      kind: 'reject',
      status: 400,
      error:
        `Kunci ${providerLabel(provider)} milik server belum diatur admin. ` +
        `Tempel API key ${providerLabel(provider)} Anda sendiri di halaman Providers, atau hubungi admin.`,
    }
  }

  if (!consuming) return { kind: 'server', secret, usageId: null }

  // /deduct menulis saldo & `*_usage` pada wallet pemilik (akun utama untuk
  // akun add-on mode 'parent'). Kelayakan dan klaim tiket harus memakai wallet
  // yang sama - kalau tidak, akun add-on selalu ditolak walau induk punya saldo.
  const walletUserId = walletUserIdFor(userId)
  const izin = keyEligibility(provider, walletUserId)
  if (!izin.ok) return { kind: 'reject', status: 402, error: izin.reason }

  // Admin tidak dipotong klien, jadi tidak akan pernah membawa tiket.
  if (isAdminUser(userId)) return { kind: 'server', secret, usageId: null }

  const header = req.headers['x-provider-charge']
  const mentah = Array.isArray(header) ? header[0] : header
  const cek = claimChargeTicket(provider, walletUserId, mentah)
  if (!cek.ok) {
    return { kind: 'reject', status: 402, error: cek.reason || 'Pembayaran generate ini belum terverifikasi.' }
  }
  return { kind: 'server', secret, usageId: cek.usageId ?? null }
}

/** Id job dari respons upstream (`id` ARKX SV labs, `job_code` ARKX PSbot). */
function jobIdDari(bodyText: string): string | null {
  try {
    const data = JSON.parse(bodyText)
    const id = data?.job_code ?? data?.job_id ?? data?.id ?? data?.request_id ?? data?.task_id ??
      data?.data?.job_code ?? data?.data?.job_id ?? data?.data?.id ?? data?.data?.task_id
    return id == null ? null : String(id).slice(0, 200)
  } catch {
    return null
  }
}

/**
 * Status yang PASTI ditolak sebelum job dibuat → jatah tiket dikembalikan.
 * 5xx/timeout sengaja TIDAK di sini: job bisa saja sudah terbentuk.
 *
 * 429 ditangani tersendiri di `settleTicket`: klien mengulang dengan usage_id
 * yang sama, jadi cukup lepas reservasi — me-refund membuat klaim ulang ditolak.
 */
function menolakSebelumJob(status: number, bodyText: string): boolean {
  if (status === 429) return false
  if ([400, 401, 402, 403, 404, 409, 422].includes(status)) return true
  if (status >= 200 && status < 300) {
    // Sebagian provider (ARKX Drghi) menolak dengan HTTP 200 + success:false /
    // status error. Tanpa task id, itu penolakan sebelum job dibuat.
    try {
      const data = JSON.parse(bodyText)
      const statusText = String(data?.status || data?.data?.status || '').toLowerCase()
      return !jobIdDari(bodyText) && (data?.success === false || data?.data?.success === false ||
        ['error', 'failed', 'failure'].includes(statusText))
    } catch {
      return false
    }
  }
  return status === 503 && /coba lagi dalam|try again/i.test(bodyText)
}

/** Setelah respons upstream: catat job kalau dibuat, lepas klaim kalau ditolak. */
export function settleTicket(
  provider: ServerKeyProvider,
  usageId: number | null | undefined,
  status: number,
  bodyText: string,
): void {
  if (!usageId) return
  if (status >= 200 && status < 300 && jobIdDari(bodyText)) {
    noteChargeTicketJob(provider, usageId, jobIdDari(bodyText))
  } else if (status === 429) {
    // Rate-limit: klien mengulang dengan usage_id yang sama → lepas reservasi
    // saja, jangan refund (kalau refund, klaim ulang ditolak).
    releaseChargeTicket(provider, usageId)
  } else if (menolakSebelumJob(status, bodyText)) {
    releaseChargeTicket(provider, usageId)
    // Generate ini jelas tidak pernah membuat job — kembalikan saldonya langsung.
    // Idempoten dengan /refund: pemanggilan klien setelah ini = no-op.
    const spec = PROVIDER_SPECS[provider]
    const hasil = autoRefundUsage(spec.usageTable, spec.balanceTable, usageId)
    if (hasil.refunded) {
      console.warn(`[${provider}-relay] pre-job gagal (HTTP ${status}) — saldo dikembalikan otomatis: ${hasil.amount} unit`)
    }
  }
}
