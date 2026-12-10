import crypto from 'crypto'
import type { Request } from 'express'
import db from '../db.js'
import { userIdFromRequest } from './appToken.js'
import { walletUserIdFor } from './effectiveWallet.js'

export { userIdFromRequest }

/**
 * Mencatat pemakaian upstream ARKX Nxbot untuk setiap request yang MENGONSUMSI
 * kuota (generate/submit) — bukan rute baca.
 *
 * Kenapa ini ada
 * -------------
 * Paket Unlimited dijual mingguan/bulanan, dan di sisi app biaya lokal untuk
 * member yang paketnya aktif memang 0. Tapi job itu tetap berjalan di upstream
 * dengan kredensial yang tersedia — cookie sesi (jalur Unlimited) atau API key
 * (pay-as-you-go). Kalau API key, yang membayar adalah pemilik key, bukan member
 * yang sudah membayar flat. Selama tidak ada catatan, subsidinya tidak terlihat
 * sama sekali: `nexabot_usage.cost` menyimpan HARGA LOKAL (0 saat unlimited),
 * bukan biaya upstream.
 *
 * Prinsip yang dipegang
 * ---------------------
 * - Rahasia kredensial tidak pernah disimpan; hanya sidik jarinya, supaya bisa
 *   membedakan "kredensial milik member ini" dari "kredensial induk" tanpa
 *   memegang nilainya.
 * - Biaya dicatat HANYA kalau upstream melaporkannya. Kalau tidak ada field
 *   angka yang bisa dipercaya, `cost_value` dibiarkan NULL dan yang tersisa
 *   adalah jumlah job — bukan angka karangan.
 * - Pencatatan tidak boleh menjatuhkan relay: semua kegagalan di sini ditelan
 *   dan dicatat ke console.
 */

/** Rute yang mengonsumsi kuota upstream. Poll job/health/credit sengaja tidak. */
export type ConsumingRoute =
  | 'generate' | 'submit' | 'gpt-image' | 'generators-image' | 'image' | 'voice-clone' | 'veo'
  // Antrean bulk Affiliate Automation (worker server, tanpa Request express).
  | 'affiliate-bulk'

const EVIDENCE_MAX = 300

/** Nama field yang menandakan biaya/kredit di respons upstream. */
const COST_FIELD_PATTERN = /(credit|kredit|cost|price|charge|usage|saldo|point|quota)/i

/** Sidik jari kredensial: cukup untuk membedakan, tidak untuk memakainya. */
export function credentialFingerprint(kind: string, secret: string): string {
  return crypto.createHash('sha256').update(`${kind}\u0000${secret}`).digest('hex').slice(0, 12)
}

/** Jenis kredensial yang dipakai sebuah request relay, dari header-nya. */
export function credentialKindOf(req: Request): { kind: 'cookie' | 'api-key'; secret: string } | null {
  const cookie = req.headers['x-nexabot-cookie']
  if (typeof cookie === 'string' && cookie.trim()) return { kind: 'cookie', secret: cookie.trim() }
  const apiKey = req.headers['x-api-key']
  if (typeof apiKey === 'string' && apiKey.trim()) return { kind: 'api-key', secret: apiKey.trim() }
  return null
}

/**
 * Cari angka biaya di respons upstream tanpa mengandaikan skema mereka.
 * Kita belum tahu nama field yang nexabot pakai untuk kredit; yang pertama kali
 * cocok dicatat beserta bukti potongan responsnya, supaya bentuk aslinya bisa
 * dilihat setelah pemakaian nyata — bukan ditebak sekarang.
 */
export function extractCost(bodyText: string): { field: string; value: number; evidence: string } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    return null
  }

  const temukan = (obj: unknown, jejak: string, kedalaman: number): { field: string; value: number } | null => {
    if (kedalaman > 3 || !obj || typeof obj !== 'object') return null
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value) && COST_FIELD_PATTERN.test(key)) {
        return { field: jejak ? `${jejak}.${key}` : key, value }
      }
      if (value && typeof value === 'object') {
        const dalam = temukan(value, jejak ? `${jejak}.${key}` : key, kedalaman + 1)
        if (dalam) return dalam
      }
    }
    return null
  }

  const hit = temukan(parsed, '', 0)
  if (!hit) return null
  return { ...hit, evidence: bodyText.slice(0, EVIDENCE_MAX) }
}

/** Kredensial yang benar-benar dipakai ke upstream, sudah diresolusi relay. */
export interface ResolvedCredential {
  kind: 'cookie' | 'api-key'
  /**
   * Dari mana kredensial ini datang. 'master' berarti relay yang menyuntikkan
   * kunci induk; 'client-master' berarti kunci induk MASIH dikirim klien —
   * jejak kunci yang beredar di browser, dan itulah yang ingin dihabiskan.
   */
  source: 'own-key' | 'own-cookie' | 'master' | 'client-master'
  secret: string
  /** Akun pool server pemilik kredensial (hanya 'master'); dipakai kunci lane per akun. */
  accountId?: string
}

export interface UpstreamUsageInput {
  req: Request
  route: ConsumingRoute
  statusCode: number
  bodyText: string
  /** Hasil resolusi relay; kalau tidak diberikan, diturunkan dari header. */
  credential?: ResolvedCredential | null
}

/**
 * Catat satu pemakaian upstream. Aman dipanggil kapan saja: kegagalan di sini
 * tidak pernah dilempar ke pemanggil.
 */
export function recordUpstreamUsage({ req, route, statusCode, bodyText, credential }: UpstreamUsageInput): void {
  try {
    // Relay menyerahkan kredensial yang benar-benar dipakai (termasuk saat ia
    // menyuntikkan kunci induk). Fallback dari header tetap ada supaya pemanggil
    // lama tidak diam-diam berhenti mencatat.
    const kredensial: ResolvedCredential | null =
      credential ?? (() => {
        const dariHeader = credentialKindOf(req)
        if (!dariHeader) return null
        return {
          kind: dariHeader.kind,
          source: dariHeader.kind === 'cookie' ? 'own-cookie' : 'own-key',
          secret: dariHeader.secret,
        } as ResolvedCredential
      })()
    if (!kredensial) return // tanpa kredensial tidak ada kuota upstream yang terpakai

    const biaya = extractCost(bodyText)

    // Pencatatan mengikuti wallet yang menanggung biaya: akun add-on mode
    // 'parent' ditulis ke akun utama, supaya batas harian (`underDailyCap`)
    // yang membaca tabel ini sejalan dengan gerbang kelayakan.
    const pengguna = userIdFromRequest(req)
    const walletUserId = pengguna == null ? null : walletUserIdFor(pengguna)

    db.prepare(
      `INSERT INTO nexabot_upstream_usage
         (user_id, route, credential_kind, credential_fingerprint, credential_source, status_code, cost_field, cost_value, evidence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      walletUserId,
      route,
      kredensial.kind,
      credentialFingerprint(kredensial.kind, kredensial.secret),
      kredensial.source,
      statusCode,
      biaya?.field ?? null,
      biaya?.value ?? null,
      biaya?.evidence ?? null,
      Date.now(),
    )
  } catch (error) {
    console.error('[nexabot-upstream] gagal mencatat pemakaian:', error)
  }
}

/**
 * Pencatatan untuk jalur server yang TIDAK punya Request express — mis. worker
 * antrean bulk Affiliate Automation. Dulu jalur itu sama sekali tidak tercatat,
 * sehingga job bulk tidak terlihat di laporan pemakaian upstream dan tidak
 * dihitung batas harian (`underDailyCap` membaca tabel ini).
 *
 * Rahasia kredensial tidak pernah diterima di sini: pemanggil menyerahkan sidik
 * jarinya saja. Sama seperti `recordUpstreamUsage`, kegagalan ditelan.
 */
export interface ServerUpstreamUsageInput {
  /** User yang LOGIN; dipetakan ke wallet penanggung (akun add-on mode 'parent'). */
  userId: number | null
  route: ConsumingRoute
  statusCode: number
  credentialKind: 'cookie' | 'api-key'
  credentialFingerprint: string
  credentialSource: ResolvedCredential['source']
  bodyText?: string
}

export function recordUpstreamUsageServer(input: ServerUpstreamUsageInput): void {
  try {
    const biaya = input.bodyText ? extractCost(input.bodyText) : null
    const walletUserId = input.userId == null ? null : walletUserIdFor(input.userId)
    db.prepare(
      `INSERT INTO nexabot_upstream_usage
         (user_id, route, credential_kind, credential_fingerprint, credential_source, status_code, cost_field, cost_value, evidence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      walletUserId,
      input.route,
      input.credentialKind,
      input.credentialFingerprint,
      input.credentialSource,
      input.statusCode,
      biaya?.field ?? null,
      biaya?.value ?? null,
      biaya?.evidence ?? null,
      Date.now(),
    )
  } catch (error) {
    console.error('[nexabot-upstream] gagal mencatat pemakaian server:', error)
  }
}
