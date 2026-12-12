/**
 * Konektor VelianPay — checkout QRIS dinamis + deteksi bayar otomatis.
 *
 * Alur (sesuai dokumentasi merchant VelianPay, velianpay.my.id):
 *   1. Server POST /api/v1/orders { amount, callback_url, metadata.order_id }
 *      → dapat reference, final_amount, payment_link, qris_branded_image_url
 *   2. Baris top-up di-update ke final_amount (mis. Rp 50.137) —
 *      payment_link/qris_branded_image_url ditampilkan ke user.
 *   3. User bayar QRIS → VelianPay menandai PAID.
 *   4. VelianPay memanggil webhook merchant (POST /api/public/velianpay/webhook)
 *      DAN/ATAU kita polling GET /api/v1/orders/:reference tiap 2 menit.
 *   5. `pollVelianpayPayments` menyetujui baris: kredit saldo / tandai lunas
 *      + notifikasi — memakai mesin yang sama dengan jalur paste-mutasi.
 *
 * Catatan: `order_id` di tabel kita = `reference` dari VelianPay. Karena
 * provider yang menerbitkan reference, kita tidak menebak sendiri.
 *
 * Fail-safe: bila API key kosong / VelianPay tidak bisa dihubungi, pengajuan
 * top-up TETAP jalan dengan kode unik lokal (perilaku sebelumnya); pembayaran
 * otomatis bisa diverifikasi lewat email/paste.
 *
 * Secret hanya dipakai server — tidak pernah dikirim ke browser.
 */
import db from '../db.js'
import QRCode from 'qrcode'
import { approveTopupRef, logPaymentVerify, QRIS_TABLES } from './qrisPayment.js'
import { alertInfo } from './alerts.js'

const baseUrl = () => (process.env.VELIANPAY_BASE_URL || 'https://velianpay.my.id').replace(/\/+$/, '')
const apiKey = () => (process.env.VELIANPAY_API_KEY || '').trim()
const pgBaseUrl = () => (process.env.PAYGATEME_BASE_URL || 'https://payget.marilang.com').replace(/\/+$/, '')
const pgApiKey = () => (process.env.PAYGATEME_API_KEY || '').trim()
const pgEnabled = () => String(process.env.PAYGATEME_ENABLED || '').toLowerCase() !== 'false'
const callbackUrl = () =>
  (process.env.VELIANPAY_CALLBACK_URL || 'https://arkxmotion-studio.win/api/public/velianpay/webhook').trim()
const enabled = () => String(process.env.VELIANPAY_ENABLED || '').toLowerCase() === 'true'

export function velianpayReady(): boolean {
  // PayGateMe adalah gateway utama (VelianPay koid sejak 12 Des 2026).
  // VelianPay lama hanya dipakai bila key PayGateMe belum terpasang.
  if (pgEnabled() && pgApiKey()) return true
  return enabled() && !!apiKey()
}

function paygatemeReady(): boolean {
  return pgEnabled() && !!pgApiKey()
}

/** Bentuk checkout yang dikirim ke klien (kontrak frontend dibekukan). */
export interface VelianpayPayment {
  checkout_url: string
  payable_amount: number
  unique_code: number
  /** URL PNG QRIS dinamis (dari qris_branded_image_url) — bukan data URI. */
  qris_image: string
}

async function paygatemeRequest(path: string, init?: RequestInit): Promise<{ status: number; json: any }> {
  const res = await fetch(`${pgBaseUrl()}${path}`, {
    ...init,
    headers: {
      'Authorization': `Bearer ${pgApiKey()}`,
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

async function velianpayRequest(path: string, init?: RequestInit): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      'Authorization': `Bearer ${apiKey()}`,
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
 * Hanya terima URL absolut http/https; selain itu kembalikan '' (string kosong).
 * Kolom `checkout_url`/`qris_image` berkontrak URL, jadi nilai tak sah seperti
 * 'bukan-url' atau data URI TIDAK boleh disimpan apa adanya. Kegagalan satu
 * field tidak menggagalkan pembayaran — order tetap dibuat, field lain tetap.
 */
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
 * Alert admin saat pembuatan checkout VelianPay gagal — tanpa ini, kegagalan
 * hanya terlihat setelah user komplain "QRIS belum siap". Di-throttle 60
 * detik global: VelianPay down akan menggagalkan banyak order berurutan,
 * dan notifikasi per order hanya mengubur notifikasi pertamanya.
 */
let alertCreateTerakhirMs = 0
function alertCreateGagalVelianpay(
  opts: { refTable: string; refId: number; baseAmount: number },
  detail: string,
): void {
  const sekarang = Date.now()
  if (sekarang - alertCreateTerakhirMs < 60_000) return
  alertCreateTerakhirMs = sekarang
  try {
    const t = QRIS_TABLES.find((x) => x.table === opts.refTable)
    const label = t?.label || opts.refTable
    db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'warning', 'admins')").run(
      `Checkout QRIS PayGateMe gagal dibuat (${label})`,
      `Pembuatan checkout untuk ${label} #${opts.refId} (Rp ${Math.round(opts.baseAmount).toLocaleString('id-ID')}) gagal: ${detail.slice(0, 200)} — user melihat panel QRIS manual. Cek API key/koneksi PayGateMe di server.`,
    )
  } catch (e) {
    console.warn('[velianpay] alert create gagal gagal:', e)
  }
}


/** Payload QRIS dari gateway (URL/data-URI dipakai apa adanya; string EMV
 *  mentah — bentuk `qris` PayGateMe — dirender jadi PNG data URI di server
 *  supaya kontrak frontend (`qris_image` = URL gambar) tetap berlaku. */
async function qrisImageDariGateway(raw: unknown): Promise<string> {
  const v = String(raw ?? '').trim()
  if (!v) return ''
  const aman = safeHttpUrl(v)
  if (aman) return aman
  if (v.startsWith('data:image/')) return v
  try {
    return await QRCode.toDataURL(v, { width: 480, margin: 2, errorCorrectionLevel: 'M' })
  } catch (e) {
    console.warn('[paygateme] gagal me-render payload QRIS jadi gambar:', e)
    return ''
  }
}


/** Nama + email pembayar untuk notif Telegram pembayaran baru. */
function infoUserPending(userId: number): Record<string, string> {
  const out: Record<string, string> = { user_id: String(userId) }
  try {
    const u = db.prepare('SELECT name, email FROM users WHERE id = ?').get(userId) as { name: string; email: string } | undefined
    if (u?.name) out.nama = u.name
    if (u?.email) out.email = u.email
  } catch { /* notif tetap terkirim dengan user_id */ }
  return out
}

/**
 * Buat pembayaran PayGateMe (pengganti VelianPay). Reference deterministik
 * per percobaan (`<tabel>-<id>-<suffix>`, maks 80 karakter) supaya retry
 * timeout dengan reference sama aman (200 dari gateway), sedangkan baris
 * velianpay_payment baru selalu bisa dibuat untuk percobaan berikutnya.
 * `pay_amount` dari gateway sudah termasuk kode pembeda — baris top-up
 * diselaraskan ke nominal itu, persis seperti jalur VelianPay sebelumnya.
 */
async function createPaygatemePayment(opts: {
  refTable: string
  refId: number
  userId: number
  baseAmount: number
}): Promise<VelianpayPayment | null> {
  const reference = `${opts.refTable}-${opts.refId}-${Date.now().toString(36)}`.slice(0, 80)
  try {
    const { status, json } = await paygatemeRequest('/v1/payments', {
      method: 'POST',
      body: JSON.stringify({ reference, amount: Math.round(opts.baseAmount) }),
    })
    const data = json?.data || json
    const paymentId = String(data?.id || data?.payment_id || '')
    const payable = Number(data?.pay_amount ?? data?.payable_amount ?? data?.final_amount)
    if (status >= 400 || !paymentId || !Number.isFinite(payable) || payable <= 0) {
      console.warn('[paygateme] create gagal:', status, JSON.stringify(json).slice(0, 300))
      logPaymentVerify({
        source: 'velianpay', refTable: opts.refTable, refId: opts.refId,
        amount: Math.round(opts.baseAmount), action: 'create_failed',
        detail: `PayGateMe HTTP ${status} ${JSON.stringify(json).slice(0, 300)}`,
      })
      alertCreateGagalVelianpay(opts, `PayGateMe HTTP ${status} ${JSON.stringify(json).slice(0, 200)}`)
      return null
    }
    const code = Math.max(0, payable - Math.round(opts.baseAmount))
    const qrisImage = await qrisImageDariGateway(data?.qris_image_url || data?.qris_url || data?.qr_url || data?.qris || data?.qr_string || data?.qr_code)
    const checkout = safeHttpUrl(data?.checkout_url || data?.payment_link || data?.payment_url || data?.url)
    db.transaction(() => {
      db.prepare(
        `UPDATE ${opts.refTable} SET amount_total = ?, unique_code = ?, pay_ref = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'pending'`,
      ).run(payable, code, paymentId, opts.refId)
      db.prepare(
        `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      ).run(reference, paymentId, opts.refTable, opts.refId, opts.userId, Math.round(opts.baseAmount), code, payable, checkout, qrisImage)
    })()
    logPaymentVerify({
      source: 'velianpay', refTable: opts.refTable, refId: opts.refId, amount: payable,
      action: 'payment_created',
      detail: `PayGateMe ${paymentId} reference ${reference} → QRIS ${qrisImage ? 'tersedia' : 'kosong'}`,
    })
    alertInfo('🧾 Pembayaran Baru di Web (menunggu bayar)', {
      jenis: String(QRIS_TABLES.find((x) => x.table === opts.refTable)?.label || opts.refTable),
      id: String(opts.refId),
      nominal: `Rp ${Math.round(payable).toLocaleString('id-ID')}`,
      ...infoUserPending(opts.userId),
      gateway: 'PayGateMe',
    })
    return { checkout_url: checkout, payable_amount: payable, unique_code: code, qris_image: qrisImage }
  } catch (e: any) {
    console.warn('[paygateme] create error:', e?.message)
    logPaymentVerify({
      source: 'velianpay', refTable: opts.refTable, refId: opts.refId,
      amount: Math.round(opts.baseAmount), action: 'create_failed',
      detail: `PayGateMe ${String(e?.message || e).slice(0, 300)}`,
    })
    alertCreateGagalVelianpay(opts, `PayGateMe ${String(e?.message || e)}`)
    return null
  }
}
/**
 * Buat pembayaran gateway (PayGateMe utama, VelianPay fallback) untuk sebuah baris top-up yang baru diajukan.
 * Mengembalikan checkout (link + nominal bayar + QR) atau null bila gagal
 * (caller boleh lanjut dengan perilaku kode unik lokal).
 */
export async function createVelianpayPayment(opts: {
  refTable: string
  refId: number
  userId: number
  baseAmount: number
  description: string
}): Promise<VelianpayPayment | null> {
  if (!velianpayReady()) return null
  // Gateway utama: PayGateMe (marilang). VelianPay hanya fallback lama.
  if (paygatemeReady()) {
    return createPaygatemePayment({ refTable: opts.refTable, refId: opts.refId, userId: opts.userId, baseAmount: opts.baseAmount })
  }

  try {
    const { status, json } = await velianpayRequest('/api/v1/orders', {
      method: 'POST',
      body: JSON.stringify({
        amount: Math.round(opts.baseAmount),
        callback_url: callbackUrl(),
        metadata: { order_id: `${opts.refTable}:${opts.refId}` },
      }),
    })
    const data = json?.data
    const reference = String(data?.reference || '')
    const payable = Number(data?.final_amount)
    if (!json?.success || !reference || !Number.isFinite(payable) || payable <= 0) {
      console.warn('[velianpay] create gagal:', status, JSON.stringify(json).slice(0, 300))
      logPaymentVerify({
        source: 'velianpay', refTable: opts.refTable, refId: opts.refId,
        amount: Math.round(opts.baseAmount), action: 'create_failed',
        detail: `HTTP ${status} ${JSON.stringify(json).slice(0, 300)}`,
      })
      alertCreateGagalVelianpay(opts, `HTTP ${status} ${JSON.stringify(json).slice(0, 200)}`)
      return null
    }
    const code = Math.max(0, payable - Math.round(opts.baseAmount))
    const checkout = safeHttpUrl(data?.payment_link)
    const qrisImage = safeHttpUrl(data?.qris_branded_image_url || data?.qris_image_url)

    // Selaraskan baris top-up dengan nominal VelianPay — parser paste-mutasi
    // & tampilan "Bayar TEPAT" otomatis ikut benar.
    db.transaction(() => {
      db.prepare(
        `UPDATE ${opts.refTable} SET amount_total = ?, unique_code = ?, pay_ref = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'pending'`,
      ).run(payable, code, reference, opts.refId)
      db.prepare(
        `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      ).run(reference, '', opts.refTable, opts.refId, opts.userId, Math.round(opts.baseAmount), code, payable, checkout, qrisImage)
    })()

    logPaymentVerify({
      source: 'velianpay',
      refTable: opts.refTable,
      refId: opts.refId,
      amount: payable,
      action: 'payment_created',
      detail: `reference ${reference} → checkout ${checkout ? 'tersedia' : 'kosong'}`,
    })
    alertInfo('🧾 Pembayaran Baru di Web (menunggu bayar)', {
      jenis: String(QRIS_TABLES.find((x) => x.table === opts.refTable)?.label || opts.refTable),
      id: String(opts.refId),
      nominal: `Rp ${Math.round(payable).toLocaleString('id-ID')}`,
      ...infoUserPending(opts.userId),
      gateway: 'VelianPay',
    })
    return { checkout_url: checkout, payable_amount: payable, unique_code: code, qris_image: qrisImage }
  } catch (e: any) {
    // Dulu cabang ini hanya console.warn — kegagalan jaringan/timeout ke
    // VelianPay tidak tercatat sama sekali, jadi terlihat seperti "tidak
    // pernah gagal" padahal user melihat QRIS belum siap.
    console.warn('[velianpay] create error:', e?.message)
    logPaymentVerify({
      source: 'velianpay', refTable: opts.refTable, refId: opts.refId,
      amount: Math.round(opts.baseAmount), action: 'create_failed',
      detail: String(e?.message || e).slice(0, 300),
    })
    alertCreateGagalVelianpay(opts, String(e?.message || e))
    return null
  }
}

/** Status yang dianggap lunas oleh penyedia. `paid` adalah yang resmi;
 *  sinonim lain disiapkan karena API bisa mengganti istilah (success/
 *  settled/completed) tanpa kita tahu. */
export const PAID_STATUSES = new Set(['paid', 'success', 'settled', 'completed', 'capture'])

/**
 * Apakah respons order menyatakan lunas. `paid_at` ikut diperiksa: order
 * yang sudah dibayar tetapi statusnya masih pending/istilah lain tetap
 * dianggap lunas (audit 10 Des 2026).
 */
export function isPaidStatus(d: any): boolean {
  if (!d) return false
  if (d.paid_at) return true
  return PAID_STATUSES.has(String(d.status || '').toLowerCase())
}
/** Status terminal (checkout ditutup penyedia). */
export const CLOSED_STATUSES = new Set(['expired', 'failed', 'cancelled', 'canceled'])

/**
 * Checkout ditutup penyedia TAPI baris top-up masih pending — kemungkinan
 * member sudah bayar (mis. QRIS lunas di DANA) tapi tidak terdeteksi PayGateMe.
 * Beri tahu admin supaya rekonsiliasi manual DANA/bank tidak terlewat.
 */
function alertCheckoutClosed(m: { ref_table: string; ref_id: number; payable_amount: number; order_id: string }, st: string): void {
  try {
    const t = QRIS_TABLES.find((x) => x.table === m.ref_table)
    if (!t) return
    const row = db.prepare(`SELECT status FROM ${t.table} WHERE id = ?`).get(m.ref_id) as { status: string } | undefined
    if (row?.status !== 'pending') return
    const amount = Number(m.payable_amount) || 0
    db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'warning', 'admins')").run(
      `Checkout ${t.label} ditutup (${st}) — cek mutasi`,
      `Order ${m.order_id} (${t.label} #${m.ref_id}, Rp ${amount.toLocaleString('id-ID')}) berakhir dengan status '${st}'. Member kemungkinan sudah membayar (tidak terdeteksi PayGateMe) — periksa mutasi bank/e-wallet lalu approve manual di Admin.`,
    )
    logPaymentVerify({
      source: 'velianpay',
      refTable: m.ref_table,
      refId: m.ref_id,
      amount,
      action: 'checkout_closed',
      detail: `Checkout ditutup penyedia (${st}); baris masih pending — kemungkinan perlu rekonsiliasi manual mutasi bank/e-wallet`,
    })
  } catch (e) {
    console.warn('[velianpay] alert checkout closed gagal:', e)
  }
}

/** Status pembayaran dari API (sumber kebenaran — webhook hanya memicu). */
export async function velianpayStatus(reference: string): Promise<any | null> {
  if (paygatemeReady()) {
    // order_id di tabel kita adalah reference PayGateMe; API status memakai
    // id pembayaran gateway (`payment_id`), jadi cari dulu dari barisnya.
    let paymentId = reference
    try {
      const row = db.prepare('SELECT payment_id FROM velianpay_payment WHERE order_id = ?').get(reference) as { payment_id: string } | undefined
      if (row?.payment_id) paymentId = row.payment_id
    } catch { /* tabel belum ada saat boot awal: pakai apa adanya */ }
    try {
      const { status, json } = await paygatemeRequest(`/v1/payments/${encodeURIComponent(paymentId)}`, { method: 'GET' })
      if (status !== 200) return null
      const d = json?.data || json
      const st = String(d?.status || '').toLowerCase()
      return {
        status: st,
        paid_at: st === 'paid' || PAID_STATUSES.has(st) ? (d?.paid_at || d?.updated_at || new Date().toISOString()) : (d?.paid_at || null),
        pay_amount: d?.pay_amount,
        id: d?.id || paymentId,
      }
    } catch {
      return null
    }
  }
  try {
    const { status, json } = await velianpayRequest(`/api/v1/orders/${encodeURIComponent(reference)}`, { method: 'GET' })
    if (status !== 200 || json?.success === false) return null
    return json?.data || json || null
  } catch {
    return null
  }
}

export interface VelianpayPollResult {
  checked: number
  paid: number
  closed: number
}

/** Sekali siklus: cek semua pembayaran VelianPay yang masih pending. */
export async function pollVelianpayPayments(): Promise<VelianpayPollResult> {
  const result: VelianpayPollResult = { checked: 0, paid: 0, closed: 0 }
  if (!velianpayReady()) return result

  const rows = db.prepare(
    "SELECT * FROM velianpay_payment WHERE status = 'pending' AND (paid_at IS NOT NULL OR created_at >= datetime('now', '-7 days')) ORDER BY updated_at ASC, id ASC LIMIT 25",
  ).all() as Array<{ id: number; order_id: string; ref_table: string; ref_id: number; payable_amount: number; payment_id: string; paid_at: string | null }>

  for (const m of rows) {
    result.checked++
    const d = m.paid_at ? { status: 'paid' } : await velianpayStatus(m.order_id)
    const st = String(d?.status || '').toLowerCase()
    db.prepare('UPDATE velianpay_payment SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(m.id)
    if (!st) continue

    if (isPaidStatus(d)) {
      // Simpan bukti lunas sebelum kredit; kegagalan kredit tetap bisa direkonsiliasi tanpa memanggil provider lagi.
      db.prepare('UPDATE velianpay_payment SET paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP) WHERE id = ?').run(m.id)
      try {
        const r = approveTopupRef(m.ref_table, m.ref_id, Number(m.payable_amount) || 0, {
          source: 'velianpay',
          from: 'velianpay-api',
          subject: m.order_id,
        })
        if (!['auto_approved', 'auto_activated', 'already_approved'].includes(r.action)) {
          throw new Error(`${r.action}: ${r.detail}`)
        }
        const updated = db.prepare("UPDATE velianpay_payment SET status = 'paid', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").run(m.id)
        result.paid += updated.changes
      } catch {
        logPaymentVerify({
          source: 'velianpay', refTable: m.ref_table, refId: m.ref_id,
          amount: Number(m.payable_amount) || 0, action: 'approval_pending',
          detail: 'Pembayaran lunas; kredit/aktivasi belum selesai. Periksa pengajuan; rekonsiliasi diulang otomatis.',
        })
      }
    } else if (CLOSED_STATUSES.has(st)) {
      db.prepare('UPDATE velianpay_payment SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(st, m.id)
      result.closed++
      alertCheckoutClosed(m, st)
    }
  }
  return result
}

export interface VelianpayLateResult {
  checked: number
  late: number
  approved: number
}

/**
 * Rekonsiliasi pembayaran yang lunas SETELAH checkout ditutup/expired.
 *
 * Kenapa perlu: poller utama hanya memeriksa baris berstatus `pending`. Kalau
 * member membayar mendekati kedaluwarsa (atau webhook/provider terlambat),
 * baris sudah ditandai `expired` dan pembayaran lunasnya tidak pernah dilihat
 * lagi — uang masuk, saldo tidak. Fungsi ini memeriksa ulang baris yang baru
 * expired (<= 72 jam): bila VelianPay menyatakan lunas, pengajuan disetujui
 * otomatis; kalau pengajuannya sudah tidak pending, admin dinotifikasi untuk
 * rekonsiliasi manual dan barisnya ditandai `paid_late` (tidak hilang).
 *
 * Dijalankan terpisah dari poller 2 menit (tiap 30 menit) supaya tidak
 * menambah panggilan API untuk baris lama. Mengembalikan ringkasan.
 */
export async function pollVelianpayLatePayments(): Promise<VelianpayLateResult> {
  const result: VelianpayLateResult = { checked: 0, late: 0, approved: 0 }
  if (!velianpayReady()) return result
  const rows = db.prepare(
    `SELECT * FROM velianpay_payment
      WHERE status IN ('expired', 'failed', 'cancelled', 'canceled')
        AND created_at >= datetime('now', '-72 hours')
      ORDER BY id DESC LIMIT 10`,
  ).all() as Array<{ id: number; order_id: string; ref_table: string; ref_id: number; payable_amount: number }>

  for (const m of rows) {
    result.checked++
    const d = await velianpayStatus(m.order_id)
    if (!isPaidStatus(d)) continue
    result.late++
    const amount = Number(m.payable_amount) || 0
    const r = approveTopupRef(m.ref_table, m.ref_id, amount, {
      source: 'velianpay',
      from: 'velianpay-late',
      subject: m.order_id,
    })
    const ok = ['auto_approved', 'auto_activated', 'already_approved'].includes(r.action)
    if (ok) result.approved++
    db.prepare(
      "UPDATE velianpay_payment SET status = ?, paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).run(ok ? 'paid' : 'paid_late', m.id)
    if (!ok) {
      try {
        db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'warning', 'admins')").run(
          'Pembayaran PayGateMe lunas setelah checkout ditutup',
          `Order ${m.order_id} (${m.ref_table} #${m.ref_id}, Rp ${amount.toLocaleString('id-ID')}) LUNAS di PayGateMe tetapi pengajuannya tidak lagi pending (${r.action}: ${r.detail}). Perlu rekonsiliasi manual.`,
        )
      } catch { /* notifikasi gagal tidak boleh menggagalkan poller */ }
      logPaymentVerify({
        source: 'velianpay', refTable: m.ref_table, refId: m.ref_id, amount,
        action: 'late_paid_unreconciled', detail: `${r.action}: ${r.detail}`,
      })
    }
  }
  return result
}

/** Poller internal tiap 2 menit — dipanggil dari server/index.ts. */
export function startVelianpayPoller(): () => void {
  if (!velianpayReady()) {
    console.log('[velianpay] Poller nonaktif — set VELIANPAY_ENABLED=true + VELIANPAY_API_KEY di .env.')
    return () => {}
  }
  // 5 detik untuk PayGateMe (10 detik sebelumnya): auto-approve terasa cepat setelah gateway
  // mencatat lunas. (PayGateMe menyarankan 8–15 dtk; 5 dtk aman karena hanya baris pending yang dicek.) Murah karena poller hanya memeriksa baris pending
  // (maks 25) dan berhenti total kalau tidak ada. Bisa diatur lewat env
  // (batas bawah 5 detik; lebih cepat dari itu tidak berguna tanpa webhook
  // karena API VelianPay sendiri yang mencatat lunas).
  const intervalMs = Math.max(5_000, Number(process.env.PAYGATEME_POLL_MS || process.env.VELIANPAY_POLL_MS) || (paygatemeReady() ? 5_000 : 15_000))
  console.log(`[velianpay] Poller aktif — cek payment pending tiap ${Math.round(intervalMs / 1000)} detik.`)
  const timer = setInterval(() => {
    pollVelianpayPayments().catch((e) => console.warn('[velianpay] poll gagal:', e))
  }, intervalMs)
  timer.unref?.()
  // Baris yang telanjur expired tapi ternyata dibayar: cek tiap 30 menit.
  const lateTimer = setInterval(() => {
    pollVelianpayLatePayments().catch((e) => console.warn('[velianpay] late poll gagal:', e))
  }, 30 * 60 * 1000)
  lateTimer.unref?.()
  return () => { clearInterval(timer); clearInterval(lateTimer) }
}
