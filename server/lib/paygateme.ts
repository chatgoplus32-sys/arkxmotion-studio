/**
 * Konektor PayGateMe untuk pembayaran LISENSI (channel terpisah dari
 * gateway existing — lihat routes/license.ts).
 *
 * Dua mode, dipilih otomatis dari konfigurasi:
 *  1. Sidecar (utama): program Go di services/paygateme-sidecar memakai
 *     library github.com/hirotomasato/paygateme (ShopeePay merchant,
 *     sesi OTP owner). Ia membuat pembayaran + QR dinamis + nominal unik,
 *     mem-poll feed merchant secara realtime, lalu memanggil callback
 *     POST /api/license/paygateme/callback di server ini saat lunas.
 *     Server ini hanya membuat baris lisensi dengan reference
 *     `license_payments:<id>` dan meneruskan pembuatan ke sidecar.
 *  2. Native (fallback tanpa sidecar): QR dinamis dihasilkan lokal dari
 *     QRIS statis merchant owner (server/lib/paygatemeQris.ts, port persis
 *     paket qris referensi) dan settlement dideteksi pencocok nominal
 *     existing (email mutasi / Android ingest / paste admin).
 *
 * Secret tidak pernah dikembalikan ke client. URL sidecar & secret hanya
 * dari env — tidak ada konfigurasi gateway existing yang diubah ke sini.
 */
import db from '../db.js'
import { approveLicensePaymentRow } from './license.js'

const setting = (key: string): string => {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
    return String(row?.value || '').trim()
  } catch {
    return ''
  }
}

const setSetting = (key: string, value: string): void => {
  db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
  ).run(key, value)
}

// ── Pengaturan ──────────────────────────────────────────────────────────────

export function getPaygatemeStaticQris(): string {
  return setting('paygateme_static_qris')
}

export function setPaygatemeStaticQris(payload: string): void {
  setSetting('paygateme_static_qris', String(payload || '').trim())
}

export function isPaygatemeEnabledSetting(): boolean {
  return setting('paygateme_enabled') === '1'
}

export function setPaygatemeEnabled(enabled: boolean): void {
  setSetting('paygateme_enabled', enabled ? '1' : '0')
}

export function paygatemeSidecarUrl(): string {
  return String(process.env.PAYGATEME_SIDECAR_URL || '').trim().replace(/\/+$/, '')
}

/** Secret Node → sidecar (header x-paygateme-secret saat membuat pembayaran). */
export function paygatemeApiSecret(): string {
  return (process.env.PAYGATEME_API_SECRET || process.env.PAYGATEME_SECRET || '').trim()
}

/** Secret sidecar → Node (header x-paygateme-secret pada callback lunas). */
export function paygatemeCallbackSecret(): string {
  return (process.env.PAYGATEME_CALLBACK_SECRET || process.env.PAYGATEME_SECRET || '').trim()
}

export type PaygatemeMode = 'sidecar' | 'native' | null

export interface PaygatemeAvailability {
  available: boolean
  mode: PaygatemeMode
  sidecarConfigured: boolean
  staticConfigured: boolean
}

/**
 * PayGateMe tersedia HANYA bila owner mengaktifkan (app_settings) DAN salah
 * satu dari: sidecar terkonfigurasi (URL env) atau QRIS statis tersimpan.
 * Tanpa itu channel merchant tidak pernah dipilih — lisensi jatuh ke PayGateMe gateway utama (channel internal 'VELIANPAY'), bukan VelianPay yang sudah mati.
 */
export function paygatemeAvailability(): PaygatemeAvailability {
  const sidecarConfigured = !!paygatemeSidecarUrl()
  const staticConfigured = !!getPaygatemeStaticQris()
  const enabled = isPaygatemeEnabledSetting()
  const mode: PaygatemeMode = sidecarConfigured ? 'sidecar' : staticConfigured ? 'native' : null
  return { available: enabled && !!mode, mode, sidecarConfigured, staticConfigured }
}

// ── Client sidecar ──────────────────────────────────────────────────────────

export interface SidecarPayment {
  id: string
  reference: string
  baseAmount: number
  uniqueAmount: number
  qrString: string
  status: string
  expiresAt?: string
}

async function sidecarRequest(path: string, init?: RequestInit): Promise<{ status: number; json: any }> {
  const base = paygatemeSidecarUrl()
  if (!base) throw new Error('PAYGATEME_SIDECAR_URL belum diatur')
  const secret = paygatemeApiSecret()
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) }
  if (secret) headers['x-paygateme-secret'] = secret
  const res = await fetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(15000) })
  let json: any = null
  try { json = await res.json() } catch { json = null }
  return { status: res.status, json }
}

/** Buat pembayaran lisensi di sidecar PayGateMe. Reference = `license_payments:<id>`. */
export async function createSidecarPayment(reference: string, baseAmount: number): Promise<SidecarPayment> {
  const { status, json } = await sidecarRequest('/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference, amount: Math.round(baseAmount) }),
  })
  const uniqueAmount = Number(json?.uniqueAmount)
  const qrString = String(json?.qrString || '')
  if (status < 200 || status >= 300 || !json?.id || !Number.isFinite(uniqueAmount) || uniqueAmount <= 0 || !qrString) {
    throw new Error(`Sidecar PayGateMe menolak pembuatan pembayaran (HTTP ${status})`)
  }
  return {
    id: String(json.id),
    reference: String(json.reference || reference),
    baseAmount: Number(json.baseAmount) || Math.round(baseAmount),
    uniqueAmount,
    qrString,
    status: String(json.status || 'pending'),
    expiresAt: json.expiresAt ? String(json.expiresAt) : undefined,
  }
}

/** Baca status pembayaran di sidecar (rekonsiliasi bila callback terlewat). */
export async function getSidecarPayment(id: string): Promise<SidecarPayment | null> {
  const { status, json } = await sidecarRequest(`/payments/${encodeURIComponent(id)}`)
  if (status < 200 || status >= 300 || !json?.id) return null
  return {
    id: String(json.id),
    reference: String(json.reference || ''),
    baseAmount: Number(json.baseAmount) || 0,
    uniqueAmount: Number(json.uniqueAmount) || 0,
    qrString: String(json.qrString || ''),
    status: String(json.status || ''),
    expiresAt: json.expiresAt ? String(json.expiresAt) : undefined,
  }
}

// ── Rekonsiliasi latar sidecar ─────────────────────────────────────────────
// Callback sidecar bisa terlewat (server restart, jaringan, secret belum
// terpasang saat pembayaran lunas). Sebelumnya satu-satunya rekonsiliasi
// adalah saat user membuka GET /api/license/status — lisensi yang sudah
// dibayar bisa menggantung berhari-hari bila user tidak membuka halaman
// itu. Poller ini memeriksa baris lisensi PAYGATEME pending langsung ke
// sidecar dan mengaktifkan yang sudah lunas, tanpa menunggu user.

export interface PaygatemeLicensePollResult {
  checked: number
  approved: number
}

let licensePollBerjalan = false

export async function pollPaygatemeLicensePayments(): Promise<PaygatemeLicensePollResult> {
  const result: PaygatemeLicensePollResult = { checked: 0, approved: 0 }
  if (!paygatemeSidecarUrl() || licensePollBerjalan) return result
  licensePollBerjalan = true
  try {
    const rows = db.prepare(
      `SELECT id, pay_ref, amount_total FROM license_payments
        WHERE status = 'pending' AND channel = 'PAYGATEME'
          AND COALESCE(pay_ref, '') <> ''
          AND created_at >= datetime('now', '-7 days')
        ORDER BY id ASC LIMIT 25`,
    ).all() as Array<{ id: number; pay_ref: string; amount_total: number | null }>
    for (const row of rows) {
      result.checked++
      try {
        const sidecar = await getSidecarPayment(row.pay_ref)
        if (!sidecar || String(sidecar.status || '').trim().toLowerCase() !== 'paid') continue
        // Nominal sidecar wajib sama dengan tagihan baris — status paid
        // untuk nominal lain tidak boleh mengaktifkan lisensi ini.
        if (row.amount_total && Math.round(sidecar.uniqueAmount) !== Math.round(row.amount_total)) {
          console.warn(
            `[paygateme] lisensi #${row.id} paid di sidecar tapi nominal ${sidecar.uniqueAmount} != tagihan ${row.amount_total} — tidak di-approve`,
          )
          continue
        }
        const r = approveLicensePaymentRow(row.id, 'paygateme', row.amount_total || sidecar.uniqueAmount || undefined)
        if (r.ok) result.approved++
      } catch (e) {
        console.warn(`[paygateme] rekonsiliasi lisensi #${row.id} gagal (diulang siklus berikutnya):`, e)
      }
    }
    return result
  } finally {
    licensePollBerjalan = false
  }
}

/** Poller rekonsiliasi lisensi sidecar — dipanggil dari server/index.ts. */
export function startPaygatemeLicensePoller(): () => void {
  if (!paygatemeSidecarUrl()) {
    console.log('[paygateme] Poller rekonsiliasi lisensi nonaktif — PAYGATEME_SIDECAR_URL belum diatur.')
    return () => {}
  }
  const intervalMs = Math.max(5_000, Number(process.env.PAYGATEME_LICENSE_POLL_MS) || 15_000)
  console.log(`[paygateme] Poller rekonsiliasi lisensi aktif — cek pembayaran sidecar pending tiap ${Math.round(intervalMs / 1000)} detik.`)
  const timer = setInterval(() => {
    pollPaygatemeLicensePayments().catch((e) => console.warn('[paygateme] poll lisensi gagal:', e))
  }, intervalMs)
  timer.unref?.()
  const first = setTimeout(() => {
    pollPaygatemeLicensePayments().catch((e) => console.warn('[paygateme] poll lisensi awal gagal:', e))
  }, 5_000)
  first.unref?.()
  return () => { clearInterval(timer); clearTimeout(first) }
}
