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
import { approveTopupRef, logPaymentVerify, QRIS_TABLES } from './qrisPayment.js'
import { checkoutExpiryDariPayload } from './checkoutExpiry.js'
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

/**
 * Pembayaran tidak boleh buta: setiap kejadian QRISGate yang tidak berujung
 * kredit otomatis (order tidak dikenal, lunas setelah checkout ditutup,
 * signature invalid, create gagal, event asing) WAJIB tercatat di
 * payment_verify_log DAN muncul sebagai notifikasi admin di panel yang
 * sudah ada — bukan hanya baris console.warn yang hilang di log server.
 * Dedupe jendela waktu mencegah replay/serangan membanjiri panel dengan
 * notifikasi yang sama; kejadian pertamanya tetap tercatat + ter-alert.
 */
function alertAdminQrisgate(title: string, message: string): void {
  try {
    db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'warning', 'admins')").run(
      title.slice(0, 200), message.slice(0, 2000),
    )
  } catch (e) {
    console.warn('[qrisgate] notifikasi admin gagal:', e)
  }
}

function catatDanAlertQrisgate(opts: {
  action: string
  refTable?: string
  refId?: number | null
  amount?: number
  /** Identitas dedupe (order_id/event) — disimpan di email_subject log. */
  subject: string
  detail: string
  title: string
  message: string
  /** Menit dedupe log+alert untuk action+subject yang sama; 0 = selalu catat. */
  dedupeMenit?: number
}): boolean {
  if (opts.dedupeMenit && opts.dedupeMenit > 0) {
    try {
      const baru = db.prepare(
        `SELECT 1 FROM payment_verify_log
          WHERE source = 'qrisgate' AND action = ? AND email_subject = ?
            AND created_at >= datetime('now', ?) LIMIT 1`,
      ).get(opts.action, opts.subject.slice(0, 300), `-${Math.floor(opts.dedupeMenit)} minutes`)
      if (baru) return false
    } catch { /* log belum ada: tetap catat di bawah */ }
  }
  logPaymentVerify({
    source: 'qrisgate', refTable: opts.refTable, refId: opts.refId ?? null,
    amount: opts.amount || 0, action: opts.action,
    emailSubject: opts.subject, detail: opts.detail,
  })
  alertAdminQrisgate(opts.title, opts.message)
  return true
}

/**
 * Penolakan webhook di route (signature invalid / secret kosong / body
 * bukan JSON / proses melempar): tercatat + alert admin, di-throttle
 * 5 menit per jenis supaya pemindai internet tidak membanjiri panel/DB —
 * webhook ini bebas rate-limit publik (HMAC adalah gerbangnya), jadi
 * throttle pencatatan inilah pengaman banjirnya.
 */
export function catatPenolakanWebhookQrisgate(
  action: 'webhook_signature_invalid' | 'webhook_not_configured' | 'webhook_invalid_json' | 'webhook_process_error',
  detail: string,
): void {
  const judul: Record<typeof action, string> = {
    webhook_signature_invalid: 'Webhook QRISGate signature tidak valid',
    webhook_not_configured: 'Webhook QRISGate belum dikonfigurasi',
    webhook_invalid_json: 'Webhook QRISGate body bukan JSON valid',
    webhook_process_error: 'Webhook QRISGate gagal diproses',
  }
  catatDanAlertQrisgate({
    action,
    subject: action,
    detail,
    title: judul[action],
    message: `${detail} — periksa konfigurasi webhook QRISGate (secret/URL) di server dan dashboard QRISGate. Pembayaran lunas tetap bisa terdeteksi lewat polling status.`,
    dedupeMenit: 5,
  })
}

/**
 * Alert admin saat pembuatan checkout QRISGate gagal — pola sama dengan
 * PayGateMe (alertCreateGagalVelianpay): throttle 60 detik global supaya
 * gateway down tidak mengubur notifikasi pertama dengan spam per order.
 * Log create_failed per order tetap ditulis pemanggil seperti sebelumnya.
 */
let alertCreateQrisgateTerakhirMs = 0
function alertCreateGagalQrisgate(
  opts: { refTable: string; refId: number; baseAmount: number },
  detail: string,
): void {
  const sekarang = Date.now()
  if (sekarang - alertCreateQrisgateTerakhirMs < 60_000) return
  alertCreateQrisgateTerakhirMs = sekarang
  const label = QRIS_TABLES.find((x) => x.table === opts.refTable)?.label || opts.refTable
  alertAdminQrisgate(
    `Checkout QRIS QRISGate gagal dibuat (${label})`,
    `Pembuatan checkout untuk ${label} #${opts.refId} (Rp ${Math.round(opts.baseAmount).toLocaleString('id-ID')}) gagal: ${detail.slice(0, 200)} — user melihat panel QRIS manual. Cek API key/koneksi QRISGate di server.`,
  )
}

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

/**
 * Header `Retry-After` → milidetik tunggu. Bentuk sahnya detik bulat atau
 * tanggal HTTP; nilai tidak sah/absen → null (pemanggil memakai backoff
 * eksponensialnya sendiri). Tanggal yang sudah lewat → 0.
 */
export function parseRetryAfterMs(header: string | null | undefined, nowMs = Date.now()): number | null {
  const v = String(header ?? '').trim()
  if (!v) return null
  if (/^\d+$/.test(v)) return Number(v) * 1000
  const t = Date.parse(v)
  if (Number.isFinite(t)) return Math.max(0, t - nowMs)
  return null
}

async function qrisgateRequest(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; json: any; retryAfterMs: number | null }> {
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
  return { status: res.status, json, retryAfterMs: parseRetryAfterMs(res.headers.get('retry-after')) }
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
      alertCreateGagalQrisgate(opts, `QRISGate HTTP ${status} ${JSON.stringify(json).slice(0, 200)}`)
      return null
    }
    const code = Math.max(0, Math.round(total) - Math.round(opts.baseAmount))
    const checkout = safeHttpUrl(d?.checkout_url)
    // qr_image_base64 adalah data URL PNG dari QRISGate — disimpan apa adanya
    // (kolom qris_image memang untuk ditampilkan sebagai <img>).
    // Expiry resmi gateway untuk countdown UI; null bila tidak dikirim.
    const expiresAt = checkoutExpiryDariPayload(d)
    const imageRaw = String(d?.qr_image_base64 || '')
    const qrisImage = imageRaw.startsWith('data:image/') ? imageRaw : safeHttpUrl(imageRaw)
    const tersimpan = db.transaction((): boolean => {
      const upd = db.prepare(
        `UPDATE ${opts.refTable} SET amount_total = ?, unique_code = ?, pay_ref = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'pending'`,
      ).run(Math.round(total), code, transactionId, opts.refId)
      if (upd.changes === 0) return false
      db.prepare(
        `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      ).run(reference, transactionId, opts.refTable, opts.refId, opts.userId, Math.round(opts.baseAmount), code, Math.round(total), checkout, qrisImage, expiresAt)
      return true
    })()
    if (!tersimpan) {
      logPaymentVerify({
        source: 'qrisgate', refTable: opts.refTable, refId: opts.refId,
        amount: Math.round(total), action: 'create_skipped_not_pending',
        detail: `QRISGate ${transactionId} dibuat tetapi pengajuan sudah tidak pending — checkout tidak diterbitkan ke user`,
      })
      alertCreateGagalQrisgate(opts, `checkout ${transactionId} dibuat tetapi pengajuan sudah tidak pending — tidak diterbitkan ke user`)
      return null
    }
    logPaymentVerify({
      source: 'qrisgate', refTable: opts.refTable, refId: opts.refId, amount: Math.round(total),
      action: 'payment_created',
      detail: `QRISGate ${transactionId} reference ${reference} → QRIS ${qrisImage ? 'tersedia' : 'kosong'}`,
    })
    return { checkout_url: checkout, payable_amount: Math.round(total), unique_code: code, qris_image: qrisImage, expires_at: expiresAt }
  } catch (e: any) {
    console.warn('[qrisgate] create error:', e?.message)
    logPaymentVerify({
      source: 'qrisgate', refTable: opts.refTable, refId: opts.refId,
      amount: Math.round(opts.baseAmount), action: 'create_failed',
      detail: `QRISGate ${String(e?.message || e).slice(0, 300)}`,
    })
    alertCreateGagalQrisgate(opts, `QRISGate ${String(e?.message || e)}`)
    return null
  }
}

/**
 * Hasil cek status gateway, terdiskriminasi supaya poller bisa membedakan
 * "belum lunas" (ok + status pending) dari "gateway menolak/mati":
 * 429 → `rate_limited` (poller berhenti + backoff menghormati Retry-After),
 * 5xx/network → `error` transient (beruntun ≥3 → jeda), 4xx lain/konfigurasi
 * kosong → `error` non-transient. Dulu semuanya null dan poller mengetuk
 * gateway yang sedang rate-limit tiap 3 detik tanpa jeda.
 */
export type GatewayStatusResult =
  | {
      kind: 'ok'
      data: {
        status: string
        paid?: boolean
        paid_at?: string | null
        pay_amount?: unknown
        id?: string
        expires_at?: string | null
      }
    }
  | { kind: 'rate_limited'; httpStatus: 429; retryAfterMs: number | null }
  | {
      kind: 'error'
      httpStatus: number | null
      retryAfterMs: number | null
      /** true = 5xx/network, layak dihitung ke streak jeda poller. */
      transient: boolean
      message?: string
    }

/** Status transaksi QRISGate untuk polling (bentuk disamakan velianpayStatus). */
export async function qrisgateStatus(transactionId: string): Promise<GatewayStatusResult> {
  if (!qrisgateReady()) {
    return { kind: 'error', httpStatus: null, retryAfterMs: null, transient: false, message: 'QRISGate tidak terkonfigurasi' }
  }
  try {
    const { status, json, retryAfterMs } = await qrisgateRequest(
      `/api/v1/transactions/${encodeURIComponent(transactionId)}`,
      { method: 'GET' },
    )
    if (status === 429) return { kind: 'rate_limited', httpStatus: 429, retryAfterMs }
    if (status !== 200) {
      return {
        kind: 'error', httpStatus: status, retryAfterMs,
        transient: status >= 500, message: `QRISGate HTTP ${status}`,
      }
    }
    const d = json?.data || json
    const st = String(d?.status || '').trim().toLowerCase()
    return {
      kind: 'ok',
      data: {
        status: st === 'paid' ? 'paid' : st,
        pay_amount: d?.total_amount ?? d?.paid_amount ?? d?.amount,
        paid_at: st === 'paid' ? (d?.paid_at || new Date().toISOString()) : null,
        id: d?.transaction_id || transactionId,
        expires_at: checkoutExpiryDariPayload(d),
      },
    }
  } catch (e: any) {
    return {
      kind: 'error', httpStatus: null, retryAfterMs: null, transient: true,
      message: `QRISGate ${String(e?.message || e).slice(0, 160)}`,
    }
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
 * Setiap webhook yang lolos HMAC dicatat (`webhook_received`, sumber
 * "webhook terakhir" di panel admin) sebelum diproses.
 *
 * payment.paid: cocokkan nominal dengan tagihan tersimpan (di bawah harga
 * dasar = mismatch, jangan approve), lalu approve lewat mesin existing
 * (idempoten — approveTopupRef menolak kredit ulang). Lunas yang datang
 * SETELAH checkout ditutup (expired/cancelled/failed) TIDAK dibuang:
 * pengajuan yang masih pending tetap dikredit; yang sudah tidak pending
 * ditandai `paid_late` + alert admin untuk rekonsiliasi manual.
 * expired/cancelled: tutup baris checkout, pengajuan tetap pending untuk
 * jalur manual — tercatat + alert bila pengajuannya masih pending (member
 * mungkin sudah bayar tapi tidak terdeteksi, pola alertCheckoutClosed).
 * Order/event tidak dikenal: tercatat + alert, tetap 200 supaya QRISGate
 * tidak me-retry selamanya kejadian yang tidak akan pernah cocok.
 */
export function processQrisgateEvent(payload: any): QrisgateEventResult {
  const event = String(payload?.event || '')
  const externalId = String(payload?.external_order_id || '').trim()
  const totalPayload = Number(payload?.total_amount)
  logPaymentVerify({
    source: 'qrisgate',
    amount: Number.isFinite(totalPayload) && totalPayload > 0 ? Math.round(totalPayload) : 0,
    action: 'webhook_received',
    emailSubject: externalId,
    detail: `Webhook ${event || '-'} order ${externalId || '-'} diterima (signature valid)`,
  })
  if (!externalId) {
    catatDanAlertQrisgate({
      action: 'webhook_malformed', subject: `tanpa-order:${event || '-'}`,
      detail: `Webhook QRISGate ${event || '-'} tanpa external_order_id — tidak bisa dipetakan ke pengajuan mana pun`,
      title: 'Webhook QRISGate tanpa external_order_id',
      message: `Webhook ${event || '-'} dari QRISGate tidak membawa external_order_id. Periksa mutasi merchant dan konfigurasi webhook; pembayaran lunas tanpa pemetaan perlu rekonsiliasi manual.`,
      dedupeMenit: 60,
    })
    return { handled: false, reason: 'external_order_id kosong' }
  }
  const row = db.prepare('SELECT * FROM velianpay_payment WHERE order_id = ?').get(externalId) as
    | { id: number; ref_table: string; ref_id: number; base_amount: number; payable_amount: number; status: string; payment_id: string }
    | undefined
  if (!row) {
    console.warn(`[qrisgate-webhook] order tidak dikenal: ${externalId}`)
    catatDanAlertQrisgate({
      action: 'webhook_unknown_order', subject: externalId,
      amount: Number.isFinite(totalPayload) && totalPayload > 0 ? Math.round(totalPayload) : 0,
      detail: `Webhook ${event || '-'} untuk order tidak dikenal ${externalId} — tidak ada checkout tersimpan dengan order_id itu`,
      title: 'Webhook QRISGate order tidak dikenal',
      message: `QRISGate mengirim ${event || '-'} untuk order ${externalId} yang tidak dikenal server (mungkin checkout dari database/instance lain atau barisnya sudah terhapus). Periksa mutasi merchant; bila uang masuk, rekonsiliasi manual.`,
      dedupeMenit: 60,
    })
    return { handled: false, reason: 'order tidak dikenal' }
  }

  if (event === 'payment.paid') {
    if (row.status === 'paid') return { handled: true, reason: 'sudah_paid' }
    const terlambat = row.status !== 'pending'
    const total = Number(payload?.total_amount)
    if (!Number.isFinite(total) || total <= 0) {
      catatDanAlertQrisgate({
        action: 'webhook_invalid_amount', refTable: row.ref_table, refId: row.ref_id, subject: externalId,
        detail: `Webhook payment.paid order ${externalId} (${row.ref_table} #${row.ref_id}) tanpa total_amount valid — QRISGate diminta retry, polling status jadi jaring pengaman`,
        title: 'Webhook QRISGate lunas tanpa nominal valid',
        message: `Order ${externalId} (${row.ref_table} #${row.ref_id}, tagihan Rp ${row.payable_amount.toLocaleString('id-ID')}) dilaporkan lunas tanpa total_amount valid. Belum dikredit; periksa mutasi bila polling juga tidak mengkredit.`,
        dedupeMenit: 60,
      })
      return { handled: false, retryable: true, reason: 'total_amount tidak valid' }
    }
    if (row.base_amount > 0 && total < row.base_amount) {
      // Checkout yang sudah ditutup + nominal mismatch: tandai paid_late
      // supaya terlihat di panel sebagai uang masuk belum terekonsiliasi,
      // bukan hilang sebagai 'expired' biasa.
      if (terlambat) {
        db.prepare("UPDATE velianpay_payment SET status = 'paid_late', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(row.id)
      }
      catatDanAlertQrisgate({
        action: 'amount_mismatch', refTable: row.ref_table, refId: row.ref_id, subject: externalId,
        amount: Math.round(total),
        detail: `QRISGate melaporkan lunas Rp ${Math.round(total).toLocaleString('id-ID')} di bawah harga dasar Rp ${row.base_amount.toLocaleString('id-ID')} (tagihan Rp ${row.payable_amount.toLocaleString('id-ID')}) — tidak di-approve otomatis, perlu rekonsiliasi admin`,
        title: 'Pembayaran QRISGate nominal tidak cocok',
        message: `${row.ref_table} #${row.ref_id}: QRISGate melaporkan Rp ${Math.round(total).toLocaleString('id-ID')}, harga dasar Rp ${row.base_amount.toLocaleString('id-ID')}, tagihan Rp ${row.payable_amount.toLocaleString('id-ID')}. Tidak di-approve otomatis — periksa mutasi lalu approve manual bila benar.`,
        dedupeMenit: 60,
      })
      return { handled: true, reason: 'amount_mismatch' }
    }
    db.prepare('UPDATE velianpay_payment SET paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP) WHERE id = ?').run(row.id)
    try {
      const r = approveTopupRef(row.ref_table, row.ref_id, Math.round(total), {
        source: 'qrisgate',
        from: 'qrisgate-webhook',
        subject: externalId,
      })
      if (['auto_approved', 'auto_activated', 'already_approved'].includes(r.action)) {
        db.prepare("UPDATE velianpay_payment SET status = 'paid', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'paid'").run(row.id)
        if (terlambat) {
          catatDanAlertQrisgate({
            action: 'late_paid_approved', refTable: row.ref_table, refId: row.ref_id, subject: externalId,
            amount: Math.round(total),
            detail: `Order ${externalId} lunas setelah checkout berstatus ${row.status}; pengajuan masih pending sehingga tetap dikredit otomatis (${r.action})`,
            title: 'Pembayaran QRISGate lunas setelah checkout ditutup — sudah dikredit',
            message: `Order ${externalId} (${row.ref_table} #${row.ref_id}, Rp ${Math.round(total).toLocaleString('id-ID')}) lunas setelah checkout ${row.status}, tetapi pengajuannya masih pending dan sudah dikredit otomatis. Tidak perlu tindakan, dicatat untuk audit.`,
            dedupeMenit: 60,
          })
          return { handled: true, reason: 'paid_late_approved' }
        }
        return { handled: true, reason: 'paid' }
      }
      if (['no_pending_row', 'unknown_table', 'activate_failed'].includes(r.action)) {
        // Uang terbukti masuk tetapi pengajuan tidak bisa dikredit
        // otomatis (sudah ditolak/expired/diproses jalur lain): tandai
        // paid_late + alert, jawab 200 — retry webhook tidak akan
        // mengubah keadaan ini, rekonsiliasinya manual oleh admin.
        db.prepare("UPDATE velianpay_payment SET status = 'paid_late', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(row.id)
        catatDanAlertQrisgate({
          action: 'late_paid_unreconciled', refTable: row.ref_table, refId: row.ref_id, subject: externalId,
          amount: Math.round(total),
          detail: `Order ${externalId} LUNAS Rp ${Math.round(total).toLocaleString('id-ID')} tetapi pengajuan tidak lagi pending (${r.action}: ${r.detail}) — ditandai paid_late, perlu rekonsiliasi manual`,
          title: 'Pembayaran QRISGate lunas tetapi belum terekonsiliasi',
          message: `Order ${externalId} (${row.ref_table} #${row.ref_id}, Rp ${Math.round(total).toLocaleString('id-ID')}) LUNAS di QRISGate tetapi pengajuannya tidak lagi pending (${r.action}: ${r.detail}). Ditandai paid_late — periksa mutasi lalu rekonsiliasi manual (kredit/refund ke member).`,
          dedupeMenit: 60,
        })
        return { handled: true, reason: 'paid_late' }
      }
      throw new Error(`${r.action}: ${r.detail}`)
    } catch (e: any) {
      catatDanAlertQrisgate({
        action: 'approval_pending', refTable: row.ref_table, refId: row.ref_id, subject: externalId,
        amount: Math.round(total),
        detail: `Pembayaran lunas; kredit/aktivasi belum selesai (${String(e?.message || e).slice(0, 160)}). Periksa pengajuan; rekonsiliasi diulang otomatis.`,
        title: 'Pembayaran QRISGate lunas, kredit belum selesai',
        message: `Order ${externalId} (${row.ref_table} #${row.ref_id}, Rp ${Math.round(total).toLocaleString('id-ID')}) lunas tetapi kredit/aktivasi gagal (${String(e?.message || e).slice(0, 160)}). Retry webhook + polling akan mencoba lagi; periksa pengajuan bila berulang.`,
        dedupeMenit: 60,
      })
      return { handled: false, retryable: true, reason: `approve gagal: ${String(e?.message || e).slice(0, 160)}` }
    }
  }

  if (event === 'payment.expired' || event === 'payment.cancelled') {
    const aksi = event === 'payment.expired' ? 'webhook_expired' : 'webhook_cancelled'
    if (row.status === 'pending') {
      db.prepare("UPDATE velianpay_payment SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").run(row.id)
      // Pengajuan masih pending = member belum terlayani; pola yang sama
      // dengan alertCheckoutClosed jalur polling PayGateMe.
      let pengajuanPending = false
      if (QRIS_TABLES.some((t) => t.table === row.ref_table)) {
        try {
          const ref = db.prepare(`SELECT status FROM ${row.ref_table} WHERE id = ?`).get(row.ref_id) as { status: string } | undefined
          pengajuanPending = ref?.status === 'pending'
        } catch { /* tabel ref tidak terbaca: anggap tidak pending */ }
      }
      if (pengajuanPending) {
        catatDanAlertQrisgate({
          action: aksi, refTable: row.ref_table, refId: row.ref_id, subject: externalId,
          amount: row.payable_amount,
          detail: `Checkout QRISGate ${externalId} ${event === 'payment.expired' ? 'kedaluwarsa' : 'dibatalkan'}; pengajuan ${row.ref_table} #${row.ref_id} masih pending — member mungkin sudah membayar tapi tidak terdeteksi`,
          title: `Checkout QRISGate ${event === 'payment.expired' ? 'kedaluwarsa' : 'dibatalkan'} — cek mutasi`,
          message: `Order ${externalId} (${row.ref_table} #${row.ref_id}, Rp ${row.payable_amount.toLocaleString('id-ID')}) berakhir ${event}. Pengajuannya masih pending — periksa mutasi merchant; bila member sudah membayar, approve manual. Bila belum, member bisa membuat checkout baru.`,
          dedupeMenit: 60,
        })
      } else {
        logPaymentVerify({
          source: 'qrisgate', refTable: row.ref_table, refId: row.ref_id,
          amount: row.payable_amount, action: aksi, emailSubject: externalId,
          detail: `Checkout QRISGate ${externalId} ${event}; pengajuan sudah tidak pending`,
        })
      }
    } else {
      // Replay expired/cancelled untuk checkout yang sudah terminal:
      // tercatat (dedupe), tanpa alert ulang dan tanpa mengubah status —
      // terutama tidak boleh menimpa paid/paid_late.
      logPaymentVerify({
        source: 'qrisgate', refTable: row.ref_table, refId: row.ref_id,
        amount: row.payable_amount, action: `${aksi}_replay`, emailSubject: externalId,
        detail: `Webhook ${event} order ${externalId} diterima saat checkout sudah berstatus ${row.status} — diabaikan, status tidak diubah`,
      })
    }
    return { handled: true, reason: event === 'payment.expired' ? 'expired' : 'cancelled' }
  }

  catatDanAlertQrisgate({
    action: 'webhook_unknown_event', refTable: row.ref_table, refId: row.ref_id,
    subject: `${externalId}:${event || '-'}`,
    amount: Number.isFinite(totalPayload) && totalPayload > 0 ? Math.round(totalPayload) : 0,
    detail: `Webhook QRISGate event tidak dikenal '${event || '-'}' untuk order ${externalId} (${row.ref_table} #${row.ref_id}, status checkout ${row.status})`,
    title: 'Webhook QRISGate event tidak dikenal',
    message: `QRISGate mengirim event '${event || '-'}' untuk order ${externalId} (${row.ref_table} #${row.ref_id}) yang belum dikenal server. Tidak ada kredit yang diubah; periksa dashboard QRISGate dan mutasi bila ini pembayaran.`,
    dedupeMenit: 60,
  })
  return { handled: false, reason: `event tidak dikenal: ${event || '-'}` }
}
