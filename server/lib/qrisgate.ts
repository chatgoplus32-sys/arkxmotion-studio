/**
 * Konektor QRISGate (qrisgate.web.id) — gateway QRIS dinamis pengganti/
 * pendamping PayGateMe utama. Pola sama persis dengan kontrak checkout
 * existing: create → checkout_url + QR + nominal unik (total_amount dari
 * gateway, tidak pernah dihitung sendiri) → lunas terdeteksi via webhook
 * bertanda tangan HMAC dan/atau polling status → approveTopupRef.
 *
 * Dana pembeli masuk langsung ke QRIS merchant owner; QRISGate hanya
 * membaca mutasi & mengirim webhook. Biaya platform Rp100/transaksi
 * dipotong dari saldo kredit merchant di QRISGate — bukan dari nominal
 * yang dibayar pembeli, jadi amount_total baris pengajuan = total_amount
 * dari QRISGate apa adanya.
 *
 * Checkout disimpan di tabel velianpay_payment yang sama (order_id
 * berawalan `qrisgate-`) supaya reuse-checkout, pencocok nominal, dan
 * kontrak frontend tidak berubah. Webhook WAJIB diverifikasi dari body
 * MENTAH (route dipasang dengan express.raw sebelum parser JSON).
 */
import crypto from 'node:crypto'
import db from '../db.js'
import { approveTopupRef, logPaymentVerify } from './qrisPayment.js'
import type { VelianpayPayment } from './velianpay.js'

const baseUrl = () => (process.env.QRISGATE_BASE_URL || 'https://qrisgate.web.id').replace(/\/+$/, '')
export function qrisgateApiKey(): string {
  return String(process.env.QRISGATE_API_KEY || '').trim()
}
export function qrisgateWebhookSecret(): string {
  return String(process.env.QRISGATE_WEBHOOK_SECRET || '').trim()
}
export function qrisgateEnabled(): boolean {
  return String(process.env.QRISGATE_ENABLED || '').toLowerCase() !== 'false'
}
export function qrisgateReady(): boolean {
  return qrisgateEnabled() && !!qrisgateApiKey()
}

/** Prefix order_id checkout QRISGate di velianpay_payment (pembedaan jalur poll). */
export const QRISGATE_ORDER_PREFIX = 'qrisgate-'

function safeHttpUrl(raw: unknown): string {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:' ? s : ''
  } catch {
    return ''
  }
}

async function qrisgateRequest(path: string, init?: RequestInit): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${qrisgateApiKey()}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { json = { raw: text.slice(0, 300) } }
  return { status: res.status, json }
}

/**
 * Buat checkout QRISGate untuk satu baris pengajuan. external_order_id
 * deterministik per pengajuan+percobaan (idempoten di sisi QRISGate).
 * Mengembalikan bentuk kontrak frontend yang sama dengan gateway utama.
 */
export async function createQrisgatePayment(opts: {
  refTable: string
  refId: number
  userId: number
  baseAmount: number
  description?: string
}): Promise<VelianpayPayment | null> {
  let attempts = 0
  try {
    attempts = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM velianpay_payment WHERE ref_table = ? AND ref_id = ? AND order_id LIKE ?")
        .get(opts.refTable, opts.refId, `${QRISGATE_ORDER_PREFIX}%`) as { c: number }).c,
    )
  } catch { /* tabel belum ada saat boot awal */ }
  const reference = `${QRISGATE_ORDER_PREFIX}${opts.refTable}-${opts.refId}-a${attempts}`.slice(0, 100)
  try {
    const { status, json } = await qrisgateRequest('/api/v1/transactions', {
      method: 'POST',
      body: JSON.stringify({
        external_order_id: reference,
        amount: Math.round(opts.baseAmount),
        payment_method: 'QRIS',
        include_qr_image: true,
        ...(opts.description ? { customer_name: String(opts.description).slice(0, 80) } : {}),
      }),
    })
    const d = json?.data || json
    const transactionId = String(d?.transaction_id || d?.id || '')
    const total = Number(d?.total_amount)
    if (status < 200 || status >= 300 || !transactionId || !Number.isFinite(total) || total <= 0 || String(d?.external_order_id || reference) !== reference) {
      console.warn('[qrisgate] create gagal:', status, JSON.stringify(json).slice(0, 300))
      logPaymentVerify({
        source: 'qrisgate', refTable: opts.refTable, refId: opts.refId,
        amount: Math.round(opts.baseAmount), action: 'create_failed',
        detail: `QRISGate HTTP ${status} ${JSON.stringify(json).slice(0, 300)}`,
      })
      return null
    }
    const code = Math.max(0, Math.round(total) - Math.round(opts.baseAmount))
    const checkout = safeHttpUrl(d?.checkout_url)
    // qr_image_base64 adalah data URL PNG dari QRISGate — disimpan apa adanya
    // (kolom qris_image memang untuk ditampilkan sebagai <img>).
    const imageRaw = String(d?.qr_image_base64 || '')
    const qrisImage = imageRaw.startsWith('data:image/') ? imageRaw : safeHttpUrl(imageRaw)
    const tersimpan = db.transaction((): boolean => {
      const upd = db.prepare(
        `UPDATE ${opts.refTable} SET amount_total = ?, unique_code = ?, pay_ref = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'pending'`,
      ).run(Math.round(total), code, transactionId, opts.refId)
      if (upd.changes === 0) return false
      db.prepare(
        `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      ).run(reference, transactionId, opts.refTable, opts.refId, opts.userId, Math.round(opts.baseAmount), code, Math.round(total), checkout, qrisImage)
      return true
    })()
    if (!tersimpan) {
      logPaymentVerify({
        source: 'qrisgate', refTable: opts.refTable, refId: opts.refId,
        amount: Math.round(total), action: 'create_skipped_not_pending',
        detail: `QRISGate ${transactionId} dibuat tetapi pengajuan sudah tidak pending — checkout tidak diterbitkan ke user`,
      })
      return null
    }
    logPaymentVerify({
      source: 'qrisgate', refTable: opts.refTable, refId: opts.refId, amount: Math.round(total),
      action: 'payment_created',
      detail: `QRISGate ${transactionId} reference ${reference} → QRIS ${qrisImage ? 'tersedia' : 'kosong'}`,
    })
    return { checkout_url: checkout, payable_amount: Math.round(total), unique_code: code, qris_image: qrisImage }
  } catch (e: any) {
    console.warn('[qrisgate] create error:', e?.message)
    logPaymentVerify({
      source: 'qrisgate', refTable: opts.refTable, refId: opts.refId,
      amount: Math.round(opts.baseAmount), action: 'create_failed',
      detail: `QRISGate ${String(e?.message || e).slice(0, 300)}`,
    })
    return null
  }
}

/** Status transaksi QRISGate untuk polling (bentuk disamakan velianpayStatus). */
export async function qrisgateStatus(transactionId: string): Promise<any | null> {
  if (!qrisgateReady()) return null
  try {
    const { status, json } = await qrisgateRequest(`/api/v1/transactions/${encodeURIComponent(transactionId)}`, { method: 'GET' })
    if (status !== 200) return null
    const d = json?.data || json
    const st = String(d?.status || '').trim().toLowerCase()
    return {
      status: st === 'paid' ? 'paid' : st,
      pay_amount: d?.total_amount ?? d?.paid_amount ?? d?.amount,
      paid_at: st === 'paid' ? (d?.paid_at || new Date().toISOString()) : null,
      id: d?.transaction_id || transactionId,
    }
  } catch {
    return null
  }
}

/**
 * Verifikasi signature webhook QRISGate persis kontrak resminya:
 * HMAC-SHA256 hex atas `${timestamp}.${rawBody}` dengan webhook secret,
 * timestamp dalam jendela replay ±300 detik, perbandingan constant-time.
 * Body WAJIB byte mentah dari express.raw — bukan hasil re-serialisasi JSON.
 */
export function verifyQrisgateSignature(opts: {
  rawBody: Buffer | string
  signature: unknown
  timestamp: unknown
  secret?: string
  nowMs?: number
}): boolean {
  const secret = opts.secret ?? qrisgateWebhookSecret()
  if (!secret) return false
  const tsText = String(opts.timestamp ?? '').trim()
  const ts = Number(tsText)
  if (!tsText || !Number.isFinite(ts)) return false
  const nowSec = (opts.nowMs ?? Date.now()) / 1000
  if (Math.abs(nowSec - ts) > 300) return false
  const sigHex = String(opts.signature ?? '').trim().replace(/^sha256=/i, '')
  if (!/^[0-9a-fA-F]{64}$/.test(sigHex)) return false
  const raw = Buffer.isBuffer(opts.rawBody) ? opts.rawBody : Buffer.from(String(opts.rawBody || ''), 'utf8')
  const expected = crypto.createHmac('sha256', secret).update(`${tsText}.`).update(raw).digest()
  const given = Buffer.from(sigHex, 'hex')
  return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}

export interface QrisgateEventResult {
  handled: boolean
  /** true bila route harus menjawab 500 agar QRISGate me-retry. */
  retryable?: boolean
  reason: string
}

/**
 * Proses payload webhook QRISGate yang SUDAH terverifikasi signature-nya.
 * payment.paid: cocokkan nominal dengan tagihan tersimpan (di bawah harga
 * dasar = mismatch, jangan approve), lalu approve lewat mesin existing
 * (idempoten — approveTopupRef menolak kredit ulang). expired/cancelled:
 * tutup baris checkout saja, pengajuan tetap pending untuk jalur manual.
 */
export function processQrisgateEvent(payload: any): QrisgateEventResult {
  const event = String(payload?.event || '')
  const externalId = String(payload?.external_order_id || '').trim()
  if (!externalId) return { handled: false, reason: 'external_order_id kosong' }
  const row = db.prepare('SELECT * FROM velianpay_payment WHERE order_id = ?').get(externalId) as
    | { id: number; ref_table: string; ref_id: number; base_amount: number; payable_amount: number; status: string; payment_id: string }
    | undefined
  if (!row) {
    console.warn(`[qrisgate-webhook] order tidak dikenal: ${externalId}`)
    return { handled: false, reason: 'order tidak dikenal' }
  }

  if (event === 'payment.paid') {
    if (row.status === 'paid') return { handled: true, reason: 'sudah_paid' }
    if (row.status !== 'pending') return { handled: false, reason: `status checkout ${row.status}` }
    const total = Number(payload?.total_amount)
    if (!Number.isFinite(total) || total <= 0) return { handled: false, retryable: true, reason: 'total_amount tidak valid' }
    if (row.base_amount > 0 && total < row.base_amount) {
      logPaymentVerify({
        source: 'qrisgate', refTable: row.ref_table, refId: row.ref_id,
        amount: Math.round(total), action: 'amount_mismatch',
        detail: `QRISGate melaporkan lunas Rp ${Math.round(total).toLocaleString('id-ID')} di bawah harga dasar Rp ${row.base_amount.toLocaleString('id-ID')} (tagihan Rp ${row.payable_amount.toLocaleString('id-ID')}) — tidak di-approve otomatis, perlu rekonsiliasi admin`,
      })
      try {
        db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'warning', 'admins')").run(
          'Pembayaran QRISGate nominal tidak cocok',
          `${row.ref_table} #${row.ref_id}: QRISGate melaporkan Rp ${Math.round(total).toLocaleString('id-ID')}, harga dasar Rp ${row.base_amount.toLocaleString('id-ID')}, tagihan Rp ${row.payable_amount.toLocaleString('id-ID')}. Tidak di-approve otomatis — periksa mutasi lalu approve manual bila benar.`,
        )
      } catch (e) { console.warn('[qrisgate-webhook] notifikasi mismatch gagal:', e) }
      return { handled: true, reason: 'amount_mismatch' }
    }
    db.prepare('UPDATE velianpay_payment SET paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP) WHERE id = ?').run(row.id)
    try {
      const r = approveTopupRef(row.ref_table, row.ref_id, Math.round(total), {
        source: 'qrisgate',
        from: 'qrisgate-webhook',
        subject: externalId,
      })
      if (!['auto_approved', 'auto_activated', 'already_approved'].includes(r.action)) {
        throw new Error(`${r.action}: ${r.detail}`)
      }
      db.prepare("UPDATE velianpay_payment SET status = 'paid', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").run(row.id)
      return { handled: true, reason: 'paid' }
    } catch (e: any) {
      logPaymentVerify({
        source: 'qrisgate', refTable: row.ref_table, refId: row.ref_id,
        amount: Math.round(total), action: 'approval_pending',
        detail: 'Pembayaran lunas; kredit/aktivasi belum selesai. Periksa pengajuan; rekonsiliasi diulang otomatis.',
      })
      return { handled: false, retryable: true, reason: `approve gagal: ${String(e?.message || e).slice(0, 160)}` }
    }
  }

  if (event === 'payment.expired' || event === 'payment.cancelled') {
    if (row.status === 'pending') {
      db.prepare("UPDATE velianpay_payment SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(row.id)
    }
    return { handled: true, reason: event === 'payment.expired' ? 'expired' : 'cancelled' }
  }

  return { handled: false, reason: `event tidak dikenal: ${event || '-'}` }
}
