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

// ─── Whitelist host/path relay Posbot/Seavi/Kie ─────────────────────────────
//
// Relay BUKAN proxy umum. Tanpa whitelist, `?path=` bebas membuat pemanggil
// bisa (a) memakai kunci server ke endpoint upstream mana pun yang tidak
// terklasifikasi consuming — tanpa tiket bayar, dan (b) keluar dari prefix
// API provider lewat `../`, URL absolut, query/fragment sisipan, dsb.
// Karena itu rute relay wajib memvalidasi method+path lewat fungsi di sini
// SEBELUM decideCredential (klaim tiket/charge) dan sebelum fetch upstream.
//
// Daftar di bawah = persis yang dipakai klien repo ini:
//   Seavi  (src/lib/seavi.ts):  GET balance, POST generate,
//                               GET generate/{id}/status
//                               (+ GET status/{id}, bentuk baca lama yang
//                               masih dilayani relay untuk klien lama)
//   Posbot (src/lib/posbot.ts): GET balance, GET models/status,
//                               POST generate, GET status/{id}
// Segmen {id} dibatasi charset aman (tanpa `/`, `%`, `?`, `#`, `\`, spasi,
// atau segmen `.`/`..`) supaya tidak bisa menyisipkan path/query baru.

export type WhitelistedRelayProvider = 'posbot' | 'seavi'

/** Base upstream bawaan — host provider terkunci di sini, bukan dari klien. */
const RELAY_DEFAULT_BASE: Record<WhitelistedRelayProvider, string> = {
  posbot: 'https://api.posbot.web.id/api/v1',
  seavi: 'https://api.seavilabs.site/v1',
}

const RELAY_ID_SEGMENT = '[A-Za-z0-9][A-Za-z0-9._~-]{0,199}'

const ALLOWED_RELAY_PATHS: Record<
  WhitelistedRelayProvider,
  ReadonlyArray<{ method: string; pattern: RegExp }>
> = {
  seavi: [
    { method: 'GET', pattern: /^balance$/ },
    { method: 'POST', pattern: /^generate$/ },
    { method: 'GET', pattern: new RegExp(`^generate/${RELAY_ID_SEGMENT}/status$`) },
    { method: 'GET', pattern: new RegExp(`^status/${RELAY_ID_SEGMENT}$`) },
  ],
  posbot: [
    { method: 'GET', pattern: /^balance$/ },
    { method: 'GET', pattern: /^models\/status$/ },
    { method: 'POST', pattern: /^generate$/ },
    { method: 'GET', pattern: new RegExp(`^status/${RELAY_ID_SEGMENT}$`) },
  ],
}

/**
 * Subpath ternormalisasi bila method+path ada di whitelist, selain itu null.
 * Satu garis miring penutup ditoleransi (perilaku lama `generate/`), sisanya
 * harus persis: huruf besar, `//`, `../`, `%2f`, `?query`, `#frag`, URL
 * absolut, dan method lain (PUT/DELETE/…) semuanya ditolak.
 */
export function allowedRelaySubpath(
  provider: WhitelistedRelayProvider,
  method: string,
  rawSubpath: unknown,
): string | null {
  if (typeof rawSubpath !== 'string') return null
  const subpath = rawSubpath.endsWith('/') ? rawSubpath.slice(0, -1) : rawSubpath
  if (!subpath) return null
  const upperMethod = method.toUpperCase()
  const allowed = ALLOWED_RELAY_PATHS[provider].some(
    (entry) => entry.method === upperMethod && entry.pattern.test(subpath),
  )
  return allowed ? subpath : null
}

/**
 * URL upstream final untuk relay Posbot/Seavi, atau null bila ditolak.
 *
 * Host selalu berasal dari base provider di atas. `baseOverride` hanya untuk
 * konfigurasi operator (env POSBOT_BASE/SEAVI_BASE: tes/staging) — klien
 * tidak pernah bisa mengisinya — dan tetap dikunci: skema http(s) tanpa
 * kredensial/query/fragment, origin hasil harus sama dengan origin base,
 * dan pathname harus tetap di bawah prefix base. Path klien yang lolos
 * whitelist pun tidak bisa mengubah host/prefix itu.
 */
export function relayUpstreamUrl(
  provider: WhitelistedRelayProvider,
  method: string,
  rawSubpath: unknown,
  baseOverride?: string | null,
): string | null {
  const subpath = allowedRelaySubpath(provider, method, rawSubpath)
  if (!subpath) return null

  const base = baseOverride?.trim() ? baseOverride.trim() : RELAY_DEFAULT_BASE[provider]
  let url: URL
  try {
    url = new URL(base)
  } catch {
    return null
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.search || url.hash) {
    return null
  }
  const origin = url.origin
  const basePath = url.pathname.replace(/\/+$/, '')
  url.pathname = `${basePath}/${subpath}`
  if (url.origin !== origin || !url.pathname.startsWith(`${basePath}/`)) return null
  return url.toString()
}

// Kie tidak menerima path dari klien: klien hanya menyebut `action`, dan
// action itu dipetakan ke host/path tetap di sini. Action di luar daftar
// harus ditolak rute SEBELUM klaim tiket (charge), bukan sesudahnya.
export const KIE_RELAY_ACTIONS = ['submit', 'status', 'credit', 'upload'] as const
export type KieRelayAction = (typeof KIE_RELAY_ACTIONS)[number]

export function isKieRelayAction(action: unknown): action is KieRelayAction {
  return typeof action === 'string' && (KIE_RELAY_ACTIONS as readonly string[]).includes(action)
}

/** Target upstream tetap per action Kie; null untuk action/taskId tak sah. */
export function kieRelayTarget(
  action: unknown,
  taskId?: unknown,
): { action: KieRelayAction; method: string; url: string } | null {
  if (!isKieRelayAction(action)) return null
  switch (action) {
    case 'submit':
      return { action, method: 'POST', url: 'https://api.kie.ai/api/v1/jobs/createTask' }
    case 'credit':
      return { action, method: 'GET', url: 'https://api.kie.ai/api/v1/chat/credit' }
    case 'upload':
      return { action, method: 'POST', url: 'https://kieai.redpandaai.co/api/file-stream-upload' }
    case 'status': {
      if (typeof taskId !== 'string' || !taskId) return null
      // encodeURIComponent: taskId tidak bisa menyisipkan path/query/host baru.
      return {
        action,
        method: 'GET',
        url: `https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`,
      }
    }
  }
}


// ─── Whitelist relay kunci-client lain ──────────────────────────────────────
// Relay yang meneruskan kunci MILIK member (Creatomate/Framia/Shotstack/
// Genspark/Leonardo/Roboneo/Weavy/dll) tetap bukan proxy umum: tanpa
// whitelist method+path, pemanggil bisa memakai VPS sebagai proxy ke
// endpoint upstream mana pun (termasuk traversal keluar prefix API dan
// endpoint akun yang tidak dipakai aplikasi). Rute wajib memvalidasi lewat
// fungsi ini SEBELUM fetch upstream; host selalu dari base tetap di kode.
export interface RelayPathRule { method: string; pattern: RegExp }

/** Segmen id aman untuk pola whitelist (tanpa `/ % ? # \` spasi atau `..`). */
export const RELAY_ID = RELAY_ID_SEGMENT

export function matchRelayPath(
  method: string, rawSubpath: unknown, allowed: ReadonlyArray<RelayPathRule>,
): string | null {
  if (typeof rawSubpath !== 'string') return null
  const subpath = rawSubpath.replace(/^\/+/, '').replace(/\/+$/, '')
  if (!subpath) return null
  const upper = method.toUpperCase()
  return allowed.some((e) => e.method === upper && e.pattern.test(subpath)) ? subpath : null
}

/** URL upstream dari base tetap + subpath yang sudah lolos whitelist. */
export function relayUrlFromBase(base: string, subpath: string): string | null {
  let url: URL
  try { url = new URL(base) } catch { return null }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.search || url.hash) return null
  const origin = url.origin
  const basePath = url.pathname.replace(/\/+$/, '')
  url.pathname = `${basePath}/${subpath}`
  if (url.origin !== origin || !url.pathname.startsWith(`${basePath}/`)) return null
  return url.toString()
}

/** Id job dari subpath status Posbot/Seavi yang sudah lolos whitelist. */
export function statusJobIdFromSubpath(provider: WhitelistedRelayProvider, subpath: string): string | null {
  const m = provider === 'seavi'
    ? /^generate\/([^/]+)\/status$/.exec(subpath) || /^status\/([^/]+)$/.exec(subpath)
    : /^status\/([^/]+)$/.exec(subpath)
  return m ? m[1] : null
}

export type CredentialDecision =
  | { kind: 'client' }
  | { kind: 'server'; secret: string; usageId: number | null }
  | { kind: 'reject'; status: number; error: string; code?: string }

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
  // Nama model tagih yang diharapkan relay (combo durasi/resolusi dsb).
  // undefined = turunkan dari body.model/type; null = relay mengecek sendiri
  // (binding khusus), jangan tebak dari body.
  expectedModel?: string | string[] | null,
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
  const cek = claimChargeTicket(provider, walletUserId, mentah, expectedModel === undefined ? ((req.body as any)?.model ?? (req.body as any)?.type) : expectedModel ?? undefined)
  if (!cek.ok) {
    return { kind: 'reject', status: 402, code: cek.code, error: cek.reason || 'Pembayaran generate ini belum terverifikasi.' }
  }
  return { kind: 'server', secret, usageId: cek.usageId ?? null }
}

/** Id job dari respons upstream (`id` ARKX SV labs, `job_code` ARKX PSbot). */
export function jobIdFromRelayBody(bodyText: string): string | null {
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
      return !jobIdFromRelayBody(bodyText) && (data?.success === false || data?.data?.success === false ||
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
  if (status >= 200 && status < 300 && jobIdFromRelayBody(bodyText)) {
    noteChargeTicketJob(provider, usageId, jobIdFromRelayBody(bodyText))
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
