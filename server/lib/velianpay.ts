/**
 * Konektor PayGateMe (gateway utama, payget.marilang.com) — checkout QRIS
 * dinamis + deteksi bayar otomatis untuk semua top-up/membership/lisensi.
 *
 * VelianPay SUDAH MATI TOTAL (konfirmasi owner 2026-12-18) dan tidak ada
 * lagi jalur aktif yang memanggilnya: tidak ada fallback diam-diam saat
 * PAYGATEME_API_KEY kosong. Nama file/fungsi/tabel (`velianpay.ts`,
 * `velianpay_payment`, channel lisensi 'VELIANPAY', path webhook) adalah
 * nama internal legacy yang dipertahankan karena menggantinya menyentuh
 * skema DB + kontrak frontend; isinya murni PayGateMe.
 *
 * Alur:
 *   1. Server POST /v1/payments { reference, amount } ke PayGateMe
 *      → payment id, pay_amount (termasuk kode pembeda), QR/checkout.
 *   2. Baris pengajuan diselaraskan ke pay_amount; QR ditampilkan ke user.
 *   3. Deteksi lunas: polling status dengan jadwal due adaptif per umur
 *      checkout (3 detik saat baru lahir, melambat sampai 60 menit di umur
 *      1–7 hari, berhenti >7 hari) + backoff saat gateway 429/5xx;
 *      webhook dashboard PayGateMe ke /api/public/velianpay/webhook hanya
 *      memicu poll (payload tidak dipercaya).
 *   4. `pollVelianpayPayments` meng-approve persis sekali (kredit saldo /
 *      aktivasi) memakai mesin yang sama dengan pencocok nominal.
 *
 * Fail-safe: PAYGATEME_API_KEY kosong / gateway tidak terjangkau →
 * checkout null, pengajuan tetap jalan dengan kode unik lokal dan bisa
 * ter-approve lewat pencocok nominal (Android ingest/paste mutasi) atau
 * approve admin — BUKAN checkout gateway mati yang menggantung.
 * Baris checkout legacy VelianPay (payment_id kosong) tidak pernah
 * ditanyakan ke gateway mana pun; nominalnya tetap bisa cocok lewat
 * pencocok nominal/admin.
 *
 * Secret hanya dipakai server — tidak pernah dikirim ke browser.
 */
import db from '../db.js'
import QRCode from 'qrcode'
import { approveTopupRef, logPaymentVerify, QRIS_TABLES } from './qrisPayment.js'
import { checkoutExpiryDariPayload } from './checkoutExpiry.js'
import {
  createQrisgatePayment, qrisgateReady, qrisgateStatus, parseRetryAfterMs,
  QRISGATE_ORDER_PREFIX, type GatewayStatusResult,
} from './qrisgate.js'

export type { GatewayStatusResult }

const pgBaseUrl = () => (process.env.PAYGATEME_BASE_URL || 'https://payget.marilang.com').replace(/\/+$/, '')
const pgApiKey = () => (process.env.PAYGATEME_API_KEY || '').trim()
const pgEnabled = () => String(process.env.PAYGATEME_ENABLED || '').toLowerCase() !== 'false'
export function velianpayReady(): boolean {
  // QRISGate didahulukan bila terkonfigurasi (dana langsung ke QRIS merchant
  // owner); sisanya PayGateMe. VelianPay mati total — tidak ada fallback ke
  // sana saat key kosong (fallback-nya QRIS manual/pencocok nominal).
  return qrisgateReady() || paygatemeReady()
}

function paygatemeReady(): boolean {
  return pgEnabled() && !!pgApiKey()
}

/**
 * Sampai kapan akun PayGateMe ditangguhkan gateway, dibaca dari log kegagalan
 * create terakhir yang memuat `account_suspended` ("...ditangguhkan sampai
 * <ISO>"). Sumbernya DB (bukan memori) supaya jeda anti-spam ini bertahan
 * melewati restart/deploy. Selama suspensi aktif, pembuatan checkout baru
 * dihentikan total (return null → panel QRIS manual) — mengetuk gateway yang
 * menangguhkan akun hanya memperpanjang spam yang melatarinya.
 */
export function paygatemeSuspendedUntil(): string | null {
  try {
    const row = db.prepare(
      "SELECT detail FROM payment_verify_log WHERE action = 'create_failed' AND detail LIKE '%account_suspended%' ORDER BY id DESC LIMIT 1",
    ).get() as { detail: string } | undefined
    const m = /sampai\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/.exec(String(row?.detail || ''))
    if (m && Date.parse(m[1]) > Date.now()) return m[1]
  } catch { /* log belum ada — anggap tidak ditangguhkan */ }
  return null
}

/** Kegagalan create untuk pengajuan yang sama dalam 30 detik terakhir. */
function createGagalBaruIni(refTable: string, refId: number): boolean {
  try {
    const row = db.prepare(
      `SELECT 1 AS ok FROM payment_verify_log
        WHERE ref_table = ? AND ref_id = ? AND action = 'create_failed'
          AND created_at >= datetime('now', '-30 seconds') LIMIT 1`,
    ).get(refTable, refId)
    return !!row
  } catch {
    return false
  }
}

/**
 * Checkout pending milik user yang sama di tabel yang sama dengan nominal
 * dasar yang sama (pengajuan berbeda, <10 menit). Dipakai ulang lintas
 * pengajuan supaya submit ganda/refresh yang melahirkan baris topup baru
 * tidak melahirkan payment gateway baru — pola inilah yang menumpuk
 * transaksi kedaluwarsa hingga gateway menangguhkan akun (18 Des 2026).
 */
function findReusableCheckoutUserTable(
  refTable: string,
  refId: number,
  userId: number,
  baseAmount: number,
): VelianpayPayment | undefined {
  try {
    const row = db.prepare(
      `SELECT checkout_url, payable_amount, unique_code, qris_image, expires_at
         FROM velianpay_payment
        WHERE ref_table = ? AND user_id = ? AND ref_id <> ? AND status = 'pending'
          AND base_amount = ?
          AND created_at >= datetime('now', '-10 minutes')
          AND (COALESCE(checkout_url, '') <> '' OR COALESCE(qris_image, '') <> '')
        ORDER BY id DESC LIMIT 1`,
    ).get(refTable, userId, refId, Math.round(baseAmount)) as VelianpayPayment | undefined
    return row && Number(row.payable_amount) > 0 ? row : undefined
  } catch {
    return undefined
  }
}

/** Bentuk checkout yang dikirim ke klien (kontrak frontend dibekukan). */
export interface VelianpayPayment {
  checkout_url: string
  payable_amount: number
  unique_code: number
  /** URL PNG QRIS dinamis (dari qris_branded_image_url) — bukan data URI. */
  qris_image: string
  /** ISO kedaluwarsa dari gateway; null bila gateway tidak mengirimnya —
   *  UI hanya menampilkan countdown bila ini terisi (tidak mengarang). */
  expires_at: string | null
}

async function paygatemeRequest(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; json: any; retryAfterMs: number | null }> {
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
  return { status: res.status, json, retryAfterMs: parseRetryAfterMs(res.headers.get('retry-after')) }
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
 * Alert admin saat pembuatan checkout PayGateMe gagal — tanpa ini, kegagalan
 * hanya terlihat setelah user komplain "QRIS belum siap". Di-throttle 60
 * detik global: PayGateMe down akan menggagalkan banyak order berurutan,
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
  // Hanya payload EMV QRIS yang dirender jadi QR. String sampah dari field
  // gambar gateway tidak boleh berubah jadi QR tak valid yang dipindai member.
  if (!v.startsWith('000201')) return ''
  try {
    return await QRCode.toDataURL(v, { width: 480, margin: 2, errorCorrectionLevel: 'M' })
  } catch (e) {
    console.warn('[paygateme] gagal me-render payload QRIS jadi gambar:', e)
    return ''
  }
}


/**
 * Buat pembayaran PayGateMe. Reference deterministik per upaya tersimpan
 * (`<tabel>-<id>-a<jumlah baris tersimpan>`, maks 80 karakter): retry setelah
 * timeout SEBELUM baris tersimpan memakai reference yang sama (gateway
 * menjawab payment yang sama, 200), sedangkan percobaan berikutnya setelah
 * baris tersimpan memakai reference baru. Suffix timestamp lama justru
 * mengalahkan dedupe ini — setiap retry melahirkan payment yatim baru.
 * `pay_amount` dari gateway sudah termasuk kode pembeda — baris top-up
 * diselaraskan ke nominal itu.
 */
async function createPaygatemePayment(opts: {
  refTable: string
  refId: number
  userId: number
  baseAmount: number
}): Promise<VelianpayPayment | null> {
  let upayaTersimpan = 0
  try {
    upayaTersimpan = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM velianpay_payment WHERE ref_table = ? AND ref_id = ?')
        .get(opts.refTable, opts.refId) as { c: number }).c,
    )
  } catch { /* tabel belum ada saat boot awal */ }
  const reference = `${opts.refTable}-${opts.refId}-a${upayaTersimpan}`.slice(0, 80)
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
    const expiresAt = checkoutExpiryDariPayload(data)
    const tersimpan = db.transaction((): boolean => {
      const upd = db.prepare(
        `UPDATE ${opts.refTable} SET amount_total = ?, unique_code = ?, pay_ref = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'pending'`,
      ).run(payable, code, paymentId, opts.refId)
      // Pengajuan sudah tidak pending (ter-approve/expired saat request
      // berjalan): jangan lahirkan checkout yatim yang bisa dibayar tapi
      // tidak pernah bisa di-approve.
      if (upd.changes === 0) return false
      db.prepare(
        `INSERT INTO velianpay_payment (order_id, payment_id, ref_table, ref_id, user_id, base_amount, unique_code, payable_amount, checkout_url, qris_image, status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      ).run(reference, paymentId, opts.refTable, opts.refId, opts.userId, Math.round(opts.baseAmount), code, payable, checkout, qrisImage, expiresAt)
      return true
    })()
    if (!tersimpan) {
      logPaymentVerify({
        source: 'velianpay', refTable: opts.refTable, refId: opts.refId,
        amount: payable, action: 'create_skipped_not_pending',
        detail: `PayGateMe ${paymentId} dibuat tetapi pengajuan sudah tidak pending — checkout tidak diterbitkan ke user`,
      })
      return null
    }
    logPaymentVerify({
      source: 'velianpay', refTable: opts.refTable, refId: opts.refId, amount: payable,
      action: 'payment_created',
      detail: `PayGateMe ${paymentId} reference ${reference} → QRIS ${qrisImage ? 'tersedia' : 'kosong'}`,
    })
    // Sengaja TANPA notifikasi Telegram di sini: checkout dibuat bukan
    // transaksi — member bisa saja tidak jadi membayar, dan notif "pembayaran
    // baru" untuk pembayaran yang kedaluwarsa hanya membingungkan admin
    // (keluhan 18 Des 2026). Telegram hanya untuk yang LUNAS, terpusat di
    // handleRow (qrisPayment). Aktivitas pending cukup tercatat di
    // payment_verify_log + antrean admin web.
    return { checkout_url: checkout, payable_amount: payable, unique_code: code, qris_image: qrisImage, expires_at: expiresAt }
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
 * Buat pembayaran PayGateMe untuk sebuah baris pengajuan yang baru dibuat.
 * Mengembalikan checkout (link + nominal bayar + QR) atau null bila gateway
 * belum terkonfigurasi/gagal (caller lanjut dengan kode unik lokal/manual).
 */
/**
 * Checkout pending yang masih bisa dibayar untuk satu pengajuan.
 * PayGateMe bisa mengembalikan QR saja tanpa checkout_url — checkout seperti
 * itu TETAP sah dan wajib dipakai ulang. Membuat payment baru tiap refresh/
 * tombol Coba lagi mengganti amount_total pengajuan dan membuat QR lama
 * yang sudah terlanjur dibayar member jadi tidak cocok nominalnya.
 */
export function findReusableCheckout(refTable: string, refId: number): VelianpayPayment | undefined {
  try {
    const row = db.prepare(
      `SELECT checkout_url, payable_amount, unique_code, qris_image, expires_at
         FROM velianpay_payment
        WHERE ref_table = ? AND ref_id = ? AND status = 'pending'
          AND (COALESCE(checkout_url, '') <> '' OR COALESCE(qris_image, '') <> '')
        ORDER BY id DESC LIMIT 1`,
    ).get(refTable, refId) as VelianpayPayment | undefined
    return row && Number(row.payable_amount) > 0 ? row : undefined
  } catch {
    return undefined
  }
}

export async function createVelianpayPayment(opts: {
  refTable: string
  refId: number
  userId: number
  baseAmount: number
  description: string
}): Promise<VelianpayPayment | null> {
  // Pakai ulang checkout pending yang masih bisa dibayar (QR dan/atau link)
  // sebelum membuat payment gateway baru — double-submit/refresh tidak boleh
  // melahirkan dua QR aktif untuk satu pengajuan.
  const existing = findReusableCheckout(opts.refTable, opts.refId)
  if (existing) return existing
  // Submit ganda/refresh pada jalur topup saldo melahirkan baris pengajuan
  // BARU (bukan checkout ulang untuk baris yang sama) — tanpa guard lintas
  // pengajuan ini setiap klik adalah payment gateway baru yang akhirnya
  // kedaluwarsa. Checkout pending user+nominal yang sama dipakai ulang.
  const lintasPengajuan = findReusableCheckoutUserTable(opts.refTable, opts.refId, opts.userId, opts.baseAmount)
  if (lintasPengajuan) return lintasPengajuan
  // QRISGate terkonfigurasi → didahulukan (pengganti gateway utama; checkout
  // disimpan di tabel yang sama, approve/polling memakai mesin existing).
  if (qrisgateReady()) {
    return createQrisgatePayment({
      refTable: opts.refTable, refId: opts.refId, userId: opts.userId,
      baseAmount: opts.baseAmount, description: opts.description,
    })
  }
  // PayGateMe saja. Key kosong/gateway mati → null (panel QRIS manual +
  // pencocok nominal), tidak pernah checkout VelianPay.
  if (!paygatemeReady()) return null
  // Anti-spam gateway: akun sedang ditangguhkan, atau pengajuan ini baru saja
  // gagal dibuat — jangan ketuk gateway lagi, caller jatuh ke QRIS manual.
  if (paygatemeSuspendedUntil()) return null
  if (createGagalBaruIni(opts.refTable, opts.refId)) return null
  return createPaygatemePayment({ refTable: opts.refTable, refId: opts.refId, userId: opts.userId, baseAmount: opts.baseAmount })
}

/** Status yang dianggap lunas oleh penyedia. `paid` adalah yang resmi;
 *  sinonim lain disiapkan karena API bisa mengganti istilah (success/
 *  settled/completed) tanpa kita tahu. */
export const PAID_STATUSES = new Set(['paid', 'success', 'settled', 'completed', 'capture', 'lunas', 'sukses', 'berhasil', 'paid_success'])

/**
 * Apakah respons order menyatakan lunas. `paid_at` ikut diperiksa: order
 * yang sudah dibayar tetapi statusnya masih pending/istilah lain tetap
 * dianggap lunas (audit 10 Des 2026).
 */
export function isPaidStatus(d: any): boolean {
  if (!d) return false
  if (d.paid === true || d.is_paid === true) return true
  if (d.paid_at || d.paidAt || d.payment_at || d.settled_at) return true
  return PAID_STATUSES.has(String(d.status || d.state || d.payment_status || '').trim().toLowerCase())
}
/** Status terminal (checkout ditutup penyedia). */
export const CLOSED_STATUSES = new Set(['expired', 'expire', 'failed', 'cancelled', 'canceled', 'timeout', 'void', 'rejected', 'denied'])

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

/** Status pembayaran dari API gateway (sumber kebenaran — webhook hanya memicu).
 *
 * Hasil terdiskriminasi ok/rate_limited/error (GatewayStatusResult) supaya
 * poller bisa backoff saat 429/5xx alih-alih mengetuk terus. `paymentId`
 * diteruskan pemanggil yang sudah memegang baris checkout (poller) supaya
 * tidak ada query per baris; tanpa itu payment_id dicari dari order_id.
 * String kosong eksplisit = baris legacy tanpa payment_id.
 *
 * Baris tanpa payment_id adalah checkout legacy VelianPay yang sudah mati:
 * TIDAK ditanyakan ke gateway mana pun — pembayaran yang telanjur masuk
 * tetap bisa ter-approve lewat pencocok nominal (Android ingest/paste
 * mutasi) atau admin, karena amount_total-nya ada.
 */
export async function velianpayStatus(reference: string, paymentId?: string): Promise<GatewayStatusResult> {
  let knownPaymentId = paymentId
  if (knownPaymentId === undefined) {
    let row: { payment_id: string } | undefined
    try {
      row = db.prepare('SELECT payment_id FROM velianpay_payment WHERE order_id = ?').get(reference) as { payment_id: string } | undefined
    } catch { /* tabel belum ada saat boot awal */ }
    // Baris tidak dikenal: reference sendiri dianggap payment id (jalur
    // force-verify admin lama); baris dikenal tanpa payment_id = legacy.
    knownPaymentId = row ? String(row.payment_id || '') : reference
  }
  const pid = String(knownPaymentId || '').trim()
  // Checkout QRISGate: status dari API QRISGate (bukan PayGateMe).
  if (reference.startsWith(QRISGATE_ORDER_PREFIX)) {
    return pid
      ? qrisgateStatus(pid)
      : { kind: 'error', httpStatus: null, retryAfterMs: null, transient: false, message: 'checkout QRISGate tanpa payment_id' }
  }
  if (!paygatemeReady()) {
    return { kind: 'error', httpStatus: null, retryAfterMs: null, transient: false, message: 'PayGateMe tidak terkonfigurasi' }
  }
  if (!pid) {
    return { kind: 'error', httpStatus: null, retryAfterMs: null, transient: false, message: 'checkout legacy tanpa payment_id' }
  }
  try {
    const { status, json, retryAfterMs } = await paygatemeRequest(`/v1/payments/${encodeURIComponent(pid)}`, { method: 'GET' })
    if (status === 429) return { kind: 'rate_limited', httpStatus: 429, retryAfterMs }
    if (status !== 200) {
      return {
        kind: 'error', httpStatus: status, retryAfterMs,
        transient: status >= 500, message: `PayGateMe HTTP ${status}`,
      }
    }
    const d = json?.data?.payment || json?.data?.transaction || json?.data || json?.payment || json
    const st = String(d?.status || d?.state || d?.payment_status || '').trim().toLowerCase()
    return {
      kind: 'ok',
      data: {
        status: st,
        paid: d?.paid === true || d?.is_paid === true || undefined,
        paid_at: PAID_STATUSES.has(st)
          ? (d?.paid_at || d?.paidAt || d?.updated_at || new Date().toISOString())
          : (d?.paid_at || d?.paidAt || null),
        pay_amount: d?.pay_amount ?? d?.payable_amount ?? d?.final_amount ?? d?.paid_amount ?? d?.amount,
        id: d?.id || d?.payment_id || pid,
        expires_at: checkoutExpiryDariPayload(d),
      },
    }
  } catch (e: any) {
    return {
      kind: 'error', httpStatus: null, retryAfterMs: null, transient: true,
      message: `PayGateMe ${String(e?.message || e).slice(0, 160)}`,
    }
  }
}

/**
 * Nominal yang dilaporkan gateway saat lunas. Bila gateway melaporkan
 * nominal DI BAWAH harga dasar pengajuan, itu bukan pembayaran penuh untuk
 * pengajuan ini (salah petakan/parsial) — jangan approve, catat untuk
 * rekonsiliasi admin. Selisih kode unik saja (base..payable) tetap diterima
 * dan dikredit sebesar yang benar-benar dilaporkan.
 */
export function nominalLunasValid(
  m: { ref_table: string; ref_id: number; payable_amount: number; base_amount?: number },
  d: any,
  source: 'velianpay' | 'qrisgate' = 'velianpay',
): number | null {
  const payable = Number(m.payable_amount) || 0
  const reported = Number(d?.pay_amount)
  if (!Number.isFinite(reported) || reported <= 0) return payable
  const base = Number(m.base_amount) || 0
  if (base > 0 && reported < base) {
    try {
      const recent = db.prepare(
        `SELECT 1 FROM payment_verify_log
          WHERE ref_table = ? AND ref_id = ? AND action = 'amount_mismatch'
            AND created_at >= datetime('now', '-1 hour') LIMIT 1`,
      ).get(m.ref_table, m.ref_id)
      if (!recent) {
        logPaymentVerify({
          source, refTable: m.ref_table, refId: m.ref_id,
          amount: reported, action: 'amount_mismatch',
          detail: `Gateway melaporkan lunas Rp ${reported.toLocaleString('id-ID')} di bawah harga dasar Rp ${base.toLocaleString('id-ID')} (tagihan Rp ${payable.toLocaleString('id-ID')}) — tidak di-approve otomatis, perlu rekonsiliasi admin`,
        })
        db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'warning', 'admins')").run(
          `Pembayaran ${source === 'qrisgate' ? 'QRISGate' : 'PayGateMe'} nominal tidak cocok`,
          `${m.ref_table} #${m.ref_id}: gateway melaporkan Rp ${reported.toLocaleString('id-ID')}, harga dasar Rp ${base.toLocaleString('id-ID')}, tagihan Rp ${payable.toLocaleString('id-ID')}. Tidak di-approve otomatis — periksa mutasi lalu approve manual bila benar.`,
        )
      }
    } catch (e) {
      console.warn('[velianpay] catat amount mismatch gagal:', e)
    }
    return null
  }
  return Math.round(reported)
}

export interface VelianpayPollResult {
  checked: number
  paid: number
  closed: number
  /** Panggilan gateway gagal siklus ini (429 + error lain). */
  errors: number
  /** Siklus ini kena 429 dari gateway. */
  rate_limited: boolean
  /** ISO kapan jeda backoff berakhir; null bila tidak sedang backoff. */
  backoff_until: string | null
}

const hasilPollKosong = (): VelianpayPollResult => ({
  checked: 0, paid: 0, closed: 0, errors: 0, rate_limited: false, backoff_until: null,
})

// ── Jadwal due adaptif per umur checkout ────────────────────────────────────
// Checkout baru hampir selalu dibayar dalam hitungan menit; mengetuk gateway
// tiap 3 detik untuk checkout berumur berhari-hari hanya membuang kuota dan
// mengundang 429. Interval cek (sejak cek valid terakhir, `updated_at`)
// melambat mengikuti umur checkout; >7 hari berhenti total (jalur manual/
// pencocok nominal tetap bisa meng-approve). Baris `paid_at` (lunas terbukti,
// kredit belum selesai) TIDAK ikut jadwal: retry kredit tiap tick tanpa
// panggilan gateway.
export function intervalPollMsUntukUmur(ageMs: number): number | null {
  if (!Number.isFinite(ageMs) || ageMs < 2 * 60_000) return 3_000
  if (ageMs < 10 * 60_000) return 10_000
  if (ageMs < 30 * 60_000) return 30_000
  if (ageMs < 2 * 3_600_000) return 2 * 60_000
  if (ageMs < 24 * 3_600_000) return 10 * 60_000
  if (ageMs <= 7 * 24 * 3_600_000) return 60 * 60_000
  return null
}

/** Waktu DB SQLite (`YYYY-MM-DD HH:MM:SS`, UTC) / ISO → epoch ms. */
function parseWaktuDbMs(v: string | null | undefined): number {
  const s = String(v ?? '').trim()
  if (!s) return NaN
  return Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`)
}

/**
 * Apakah checkout jatuh tempo dicek sekarang. Belum pernah dicek
 * (`updated_at` <= `created_at`, keadaan baris baru lahir) langsung due —
 * cek pertama tidak menunggu satu interval. Cermin SQL-nya ada di query
 * pollVelianpayPayments; keduanya harus berubah bersama.
 */
export function pollCheckoutDue(
  createdAt: string | null | undefined,
  updatedAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const createdMs = parseWaktuDbMs(createdAt)
  const updatedMs = parseWaktuDbMs(updatedAt)
  if (!Number.isFinite(createdMs)) return true
  const interval = intervalPollMsUntukUmur(nowMs - createdMs)
  if (interval === null) return false
  if (!Number.isFinite(updatedMs) || updatedMs <= createdMs) return true
  return nowMs - updatedMs >= interval
}

// ── Backoff gateway (429 / 5xx-network beruntun) ────────────────────────────
// State di memori proses poller: restart membersihkannya, dan itu aman —
// siklus pertama setelah boot paling banter kena satu 429 lagi lalu backoff
// terbentuk ulang. Selama backoff, baris gateway dilewati (tidak di-bump,
// tetap due) tetapi retry kredit `paid_at` tetap jalan tiap tick; poll
// terarah webhook boleh satu percobaan menembus backoff.
let gatewayBackoffUntilMs = 0
let rateLimitStreak = 0
let transientErrorStreak = 0

export function resetGatewayPollBackoffForTest(): void {
  gatewayBackoffUntilMs = 0
  rateLimitStreak = 0
  transientErrorStreak = 0
}

function denganJitter(baseMs: number, capMs: number, random: () => number): number {
  const jitter = Math.floor(random() * Math.min(5_000, baseMs * 0.2))
  return Math.min(capMs, baseMs + jitter)
}

/**
 * Jeda sesudah 429 ke-`streak`: eksponensial 15→30→60→120 detik (lanjut
 * 240) cap 5 menit + jitter, dan tidak pernah lebih pendek dari
 * Retry-After gateway (Retry-After di atas cap tetap dihormati).
 */
export function backoffRateLimitMs(
  streak: number,
  retryAfterMs?: number | null,
  random: () => number = Math.random,
): number {
  const base = 15_000 * 2 ** Math.max(0, streak - 1)
  return Math.max(retryAfterMs || 0, denganJitter(base, 5 * 60_000, random))
}

/**
 * Jeda sesudah error transient (5xx/network) beruntun ≥3: eksponensial
 * mulai 15 detik pada streak 3, cap 2 menit + jitter, menghormati
 * Retry-After bila gateway mengirimnya.
 */
export function backoffErrorMs(
  streak: number,
  retryAfterMs?: number | null,
  random: () => number = Math.random,
): number {
  const base = 15_000 * 2 ** Math.max(0, streak - 3)
  return Math.max(retryAfterMs || 0, denganJitter(base, 2 * 60_000, random))
}

interface HasilGatewayTercatat {
  /** Hentikan sisa panggilan gateway siklus ini. */
  stopGateway: boolean
  /** Backoff baru terbentuk/memanjang siklus ini (heartbeat dipaksa tulis). */
  enteredBackoff: boolean
}

/**
 * Catat satu hasil panggilan gateway ke state backoff + hasil siklus.
 * Sukses (respons valid apa pun statusnya) me-reset streak dan backoff.
 */
function catatHasilGateway(
  result: { errors: number; rate_limited: boolean },
  outcome: GatewayStatusResult,
  nowMs = Date.now(),
): HasilGatewayTercatat {
  if (outcome.kind === 'ok') {
    rateLimitStreak = 0
    transientErrorStreak = 0
    gatewayBackoffUntilMs = 0
    return { stopGateway: false, enteredBackoff: false }
  }
  result.errors++
  if (outcome.kind === 'rate_limited') {
    result.rate_limited = true
    rateLimitStreak++
    const sampai = nowMs + backoffRateLimitMs(rateLimitStreak, outcome.retryAfterMs)
    const entered = sampai > gatewayBackoffUntilMs
    gatewayBackoffUntilMs = Math.max(gatewayBackoffUntilMs, sampai)
    console.warn(
      `[velianpay] gateway rate-limited (429, streak ${rateLimitStreak}) — polling jeda sampai ${new Date(gatewayBackoffUntilMs).toISOString()}`,
    )
    return { stopGateway: true, enteredBackoff: entered }
  }
  if (outcome.transient) {
    transientErrorStreak++
    if (transientErrorStreak >= 3) {
      const sampai = nowMs + backoffErrorMs(transientErrorStreak, outcome.retryAfterMs)
      const entered = sampai > gatewayBackoffUntilMs
      gatewayBackoffUntilMs = Math.max(gatewayBackoffUntilMs, sampai)
      console.warn(
        `[velianpay] gateway error transient beruntun ${transientErrorStreak} (${outcome.message || outcome.httpStatus || 'network'}) — polling jeda sampai ${new Date(gatewayBackoffUntilMs).toISOString()}`,
      )
      return { stopGateway: true, enteredBackoff: entered }
    }
  }
  return { stopGateway: false, enteredBackoff: false }
}

const backoffUntilIso = (nowMs = Date.now()): string | null =>
  gatewayBackoffUntilMs > nowMs ? new Date(gatewayBackoffUntilMs).toISOString() : null

// ── Panel admin: webhook terakhir / poll terakhir / pending tertua ─────────
// Admin harus bisa menjawab "gateway masih hidup?" tanpa membaca log server:
// webhook QRISGate terakhir yang lolos HMAC (payment_verify_log
// webhook_received), siklus poll terakhir (heartbeat app_settings, ditulis
// ter-throttle supaya poll 3 detik tidak menghajar DB), dan checkout
// pending tertua yang masih menunggu bayar.
const POLL_HEARTBEAT_KEY = 'payment_gateway_poll_last'
let pollHeartbeatTerakhirMs = 0

/**
 * Catat siklus poll yang benar-benar jalan (maks 1 tulis DB / 30 detik).
 * `force` menembus throttle — dipakai saat siklus masuk backoff, supaya
 * panel admin langsung menunjukkan jeda/429 dan bukan heartbeat lama yang
 * terlihat sehat. Isi heartbeat: checked/paid/closed + errors/
 * rate_limited/backoff_until.
 */
export function catatPollTerakhir(result: VelianpayPollResult, now = Date.now(), force = false): void {
  if (!force && now - pollHeartbeatTerakhirMs < 30_000) return
  pollHeartbeatTerakhirMs = now
  try {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).run(POLL_HEARTBEAT_KEY, JSON.stringify({ at: new Date(now).toISOString(), ...result }))
  } catch (e) {
    console.warn('[velianpay] heartbeat poll gagal:', e)
  }
}

export interface InfoPanelPembayaran {
  last_webhook_at: string | null
  last_webhook_detail: string | null
  last_signature_invalid_at: string | null
  last_poll_at: string | null
  last_poll_detail: string | null
  /** Error gateway pada siklus poll terakhir yang tercatat. */
  last_poll_errors: number
  /** Siklus poll terakhir kena 429. */
  last_poll_rate_limited: boolean
  /** ISO akhir jeda backoff poller; null bila tidak sedang backoff. */
  last_poll_backoff_until: string | null
  oldest_pending: {
    order_id: string
    ref_table: string
    ref_id: number
    payable_amount: number
    created_at: string
    age_seconds: number
  } | null
  paid_late: number
}

/** Ringkasan kesehatan gateway untuk panel admin (GET /api/payments/status). */
export function infoPanelPembayaran(): InfoPanelPembayaran {
  const logTerakhir = (action: string) => {
    try {
      return db.prepare(
        `SELECT detail, created_at FROM payment_verify_log
          WHERE source = 'qrisgate' AND action = ? ORDER BY id DESC LIMIT 1`,
      ).get(action) as { detail: string; created_at: string } | undefined
    } catch { return undefined }
  }
  const webhook = logTerakhir('webhook_received')
  const signatureInvalid = logTerakhir('webhook_signature_invalid')
  let lastPollAt: string | null = null
  let lastPollDetail: string | null = null
  let lastPollErrors = 0
  let lastPollRateLimited = false
  // Backoff yang sedang berjalan di proses ini menang atas heartbeat lama;
  // heartbeat jadi cadangan (mis. panel dibaca proses lain).
  let lastPollBackoffUntil: string | null = backoffUntilIso()
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(POLL_HEARTBEAT_KEY) as { value: string } | undefined
    const parsed = row ? JSON.parse(row.value) : null
    if (parsed?.at) {
      lastPollAt = String(parsed.at)
      lastPollErrors = Number(parsed.errors) || 0
      lastPollRateLimited = parsed.rate_limited === true
      if (!lastPollBackoffUntil && parsed.backoff_until
        && Date.parse(String(parsed.backoff_until)) > Date.now()) {
        lastPollBackoffUntil = String(parsed.backoff_until)
      }
      lastPollDetail = `${Number(parsed.checked) || 0} dicek · ${Number(parsed.paid) || 0} lunas · ${Number(parsed.closed) || 0} ditutup`
        + (lastPollErrors > 0 ? ` · ${lastPollErrors} error` : '')
        + (lastPollRateLimited ? ' · rate-limited' : '')
    }
  } catch { /* heartbeat belum ada / rusak: panel menampilkan belum ada poll */ }
  let oldestPending: InfoPanelPembayaran['oldest_pending'] = null
  let paidLate = 0
  try {
    const row = db.prepare(
      `SELECT order_id, ref_table, ref_id, payable_amount, created_at,
              CAST((julianday('now') - julianday(created_at)) * 86400 AS INTEGER) AS age_seconds
         FROM velianpay_payment WHERE status = 'pending'
        ORDER BY created_at ASC, id ASC LIMIT 1`,
    ).get() as InfoPanelPembayaran['oldest_pending']
    oldestPending = row ?? null
    paidLate = (db.prepare(
      "SELECT COUNT(*) AS n FROM velianpay_payment WHERE status = 'paid_late'",
    ).get() as { n: number }).n
  } catch { /* tabel belum ada saat boot awal */ }
  return {
    last_webhook_at: webhook?.created_at ?? null,
    last_webhook_detail: webhook?.detail ?? null,
    last_signature_invalid_at: signatureInvalid?.created_at ?? null,
    last_poll_at: lastPollAt,
    last_poll_detail: lastPollDetail,
    last_poll_errors: lastPollErrors,
    last_poll_rate_limited: lastPollRateLimited,
    last_poll_backoff_until: lastPollBackoffUntil,
    oldest_pending: oldestPending,
    paid_late: paidLate,
  }
}

/**
 * Kolom checkout yang dibutuhkan poller — eksplisit, TANPA `qris_image`
 * (base64 bisa puluhan KB per baris) dan `checkout_url`: menariknya tiap
 * siklus untuk maks 25 baris adalah beban DB/heap murni tanpa guna.
 */
const KOLOM_POLL_CHECKOUT =
  'id, order_id, payment_id, ref_table, ref_id, base_amount, payable_amount, paid_at, created_at, updated_at'

interface BarisPollCheckout {
  id: number
  order_id: string
  payment_id: string
  ref_table: string
  ref_id: number
  base_amount: number
  payable_amount: number
  paid_at: string | null
  created_at: string
  updated_at: string
}

/**
 * Klausa due SQL — cermin intervalPollMsUntukUmur/pollCheckoutDue (detik):
 * umur <2mnt→3, 2–10mnt→10, 10–30mnt→30, 30mnt–2jam→120, 2–24jam→600,
 * 1–7hari→3600, >7hari berhenti. Belum pernah dicek (updated_at <=
 * created_at) langsung due.
 */
const KLAUSA_DUE_SQL = `(
  COALESCE(updated_at, created_at) <= created_at
  OR (julianday('now') - julianday(COALESCE(updated_at, created_at))) * 86400 >= CASE
    WHEN (julianday('now') - julianday(created_at)) * 86400 < 120 THEN 3
    WHEN (julianday('now') - julianday(created_at)) * 86400 < 600 THEN 10
    WHEN (julianday('now') - julianday(created_at)) * 86400 < 1800 THEN 30
    WHEN (julianday('now') - julianday(created_at)) * 86400 < 7200 THEN 120
    WHEN (julianday('now') - julianday(created_at)) * 86400 < 86400 THEN 600
    ELSE 3600
  END
)`

/** Sekali siklus: cek pembayaran pending yang jatuh tempo (jadwal adaptif). */
let pollBerjalan = 0

export async function pollVelianpayPayments(
  opts?: { orderId?: string; force?: boolean },
): Promise<VelianpayPollResult> {
  const result = hasilPollKosong()
  result.backoff_until = backoffUntilIso()
  if (!velianpayReady()) return result
  // Tick 3 detik bisa tumpang tindih dengan siklus sebelumnya (25 baris ×
  // timeout gateway) dan dengan poll yang dipicu webhook. Approve memang
  // idempoten, tapi tumpang tindih membuang kuota API dan memperlambat
  // deteksi baris lain — satu siklus saja yang jalan, kecuali poll terarah
  // dari webhook (satu order) yang selalu boleh menyela.
  if (pollBerjalan > 0 && !opts?.orderId) return result
  pollBerjalan++
  let enteredBackoff = false
  try {
    // Poll terarah webhook: satu order, tanpa jadwal due dan boleh satu
    // percobaan menembus backoff. `force` (tombol admin "Cek Pembayaran
    // Sekarang") melewati jadwal due tetapi TIDAK menembus backoff.
    // Baris paid_at selalu di depan: retry kreditnya tanpa gateway dan
    // tidak boleh tertahan antrean/backoff.
    const rows = (opts?.orderId
      ? db.prepare(
          `SELECT ${KOLOM_POLL_CHECKOUT} FROM velianpay_payment WHERE status = 'pending' AND order_id = ? LIMIT 1`,
        ).all(opts.orderId)
      : db.prepare(
          `SELECT ${KOLOM_POLL_CHECKOUT} FROM velianpay_payment
            WHERE status = 'pending'
              AND (paid_at IS NOT NULL
                   OR (COALESCE(payment_id, '') <> ''
                       AND created_at >= datetime('now', '-7 days')
                       ${opts?.force ? '' : `AND ${KLAUSA_DUE_SQL}`}))
            ORDER BY (paid_at IS NULL) ASC, updated_at ASC, id ASC LIMIT 25`,
        ).all()) as BarisPollCheckout[]

    let stopGateway = false
    for (const m of rows) {
      if (!m.paid_at) {
        // 429/error beruntun siklus ini, atau backoff masih berjalan:
        // sisa baris gateway dilewati tanpa bump (tetap due sesudah jeda).
        // Baris paid_at tidak pernah kena aturan ini.
        if (stopGateway) continue
        if (!opts?.orderId && Date.now() < gatewayBackoffUntilMs) continue
      }
      result.checked++

      let d: { status: string; paid?: boolean; paid_at?: string | null; pay_amount?: unknown }
      if (m.paid_at) {
        d = { status: 'paid' }
        // Bump sebagai penanda percobaan retry kredit: baris yang kreditnya
        // terus gagal berotasi ke belakang antrean paid_at, bukan memblokir
        // 25 slot selamanya. Jadwal due tidak berlaku untuk paid_at.
        db.prepare('UPDATE velianpay_payment SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(m.id)
      } else {
        const outcome = await velianpayStatus(m.order_id, m.payment_id)
        const tercatat = catatHasilGateway(result, outcome)
        enteredBackoff = enteredBackoff || tercatat.enteredBackoff
        if (tercatat.stopGateway) stopGateway = true
        // Bump updated_at HANYA baris yang benar-benar dicek dengan respons
        // valid: baris error/429/dilewati tetap due untuk siklus berikut
        // (sesudah backoff), bukan tertunda satu interval penuh.
        if (outcome.kind !== 'ok') continue
        db.prepare('UPDATE velianpay_payment SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(m.id)
        d = outcome.data
      }
      const st = String(d?.status || '').toLowerCase()
      if (!st) continue

      if (isPaidStatus(d)) {
        const nominal = m.paid_at ? (Number(m.payable_amount) || 0) : nominalLunasValid(m, d, m.order_id.startsWith(QRISGATE_ORDER_PREFIX) ? 'qrisgate' : 'velianpay')
        if (nominal === null) continue
        // Simpan bukti lunas sebelum kredit; kegagalan kredit tetap bisa direkonsiliasi tanpa memanggil provider lagi.
        db.prepare('UPDATE velianpay_payment SET paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP) WHERE id = ?').run(m.id)
        try {
          const dariQrisgate = m.order_id.startsWith(QRISGATE_ORDER_PREFIX)
          const r = approveTopupRef(m.ref_table, m.ref_id, nominal, {
            source: dariQrisgate ? 'qrisgate' : 'velianpay',
            from: dariQrisgate ? 'qrisgate-api' : 'velianpay-api',
            subject: m.order_id,
          })
          if (!['auto_approved', 'auto_activated', 'already_approved'].includes(r.action)) {
            throw new Error(`${r.action}: ${r.detail}`)
          }
          const updated = db.prepare("UPDATE velianpay_payment SET status = 'paid', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").run(m.id)
          result.paid += updated.changes
        } catch (e: any) {
          // Error aslinya WAJIB tercatat: tanpa ini, kegagalan approval cuma
          // terlihat sebagai approval_pending berulang tanpa sebab (kasus nyata
          // topup Premium Credit 20 Des 2026 — pembayaran lunas berjam-jam
          // tanpa kredit terbentuk dan log tidak menunjukkan alasannya).
          console.error(
            `[velianpay] approval gagal untuk ${m.ref_table} #${m.ref_id} (order ${m.order_id}):`,
            String(e?.stack || e?.message || e).slice(0, 600),
          )
          logPaymentVerify({
            source: m.order_id.startsWith(QRISGATE_ORDER_PREFIX) ? 'qrisgate' : 'velianpay', refTable: m.ref_table, refId: m.ref_id,
            amount: Number(m.payable_amount) || 0, action: 'approval_pending',
            detail: `Pembayaran lunas; kredit/aktivasi belum selesai (${String(e?.message || e).slice(0, 160)}). Periksa pengajuan; rekonsiliasi diulang otomatis.`,
          })
        }
      } else if (CLOSED_STATUSES.has(st)) {
        // Normalisasi sinonim status tutup ke nilai yang dikenal skema.
        const closedStatus = ['expired', 'failed', 'cancelled', 'canceled'].includes(st) ? st : 'expired'
        db.prepare('UPDATE velianpay_payment SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(closedStatus, m.id)
        result.closed++
        alertCheckoutClosed(m, st)
      }
    }
    return result
  } finally {
    pollBerjalan--
    result.backoff_until = backoffUntilIso()
    // Heartbeat panel admin: siklus ini benar-benar jalan (bukan return
    // awal karena gateway mati / tumpang tindih); dipaksa tulis saat masuk
    // backoff supaya jeda/429 langsung terlihat admin.
    catatPollTerakhir(result, Date.now(), enteredBackoff)
  }
}

export interface VelianpayLateResult {
  checked: number
  late: number
  approved: number
  errors: number
  rate_limited: boolean
  backoff_until: string | null
}

/**
 * Rekonsiliasi pembayaran yang lunas SETELAH checkout ditutup/expired.
 *
 * Kenapa perlu: poller utama hanya memeriksa baris berstatus `pending`. Kalau
 * member membayar mendekati kedaluwarsa (atau webhook/provider terlambat),
 * baris sudah ditandai `expired` dan pembayaran lunasnya tidak pernah dilihat
 * lagi — uang masuk, saldo tidak. Fungsi ini memeriksa ulang baris yang baru
 * expired (<= 72 jam): bila gateway menyatakan lunas, pengajuan disetujui
 * otomatis; kalau pengajuannya sudah tidak pending, admin dinotifikasi untuk
 * rekonsiliasi manual dan barisnya ditandai `paid_late` (tidak hilang).
 *
 * Dijalankan terpisah tiap 30 menit supaya tidak menambah panggilan API
 * untuk baris lama; kadens 30 menit itulah jadwalnya (tanpa due per baris),
 * tetapi backoff gateway tetap dihormati dan 429 menghentikan siklusnya.
 * Mengembalikan ringkasan.
 */
let latePollBerjalan = false

export async function pollVelianpayLatePayments(): Promise<VelianpayLateResult> {
  const result: VelianpayLateResult = {
    checked: 0, late: 0, approved: 0, errors: 0, rate_limited: false,
    backoff_until: backoffUntilIso(),
  }
  if (!velianpayReady() || latePollBerjalan) return result
  // Sedang backoff: jangan ketuk gateway; siklus 30 menit berikutnya mencoba.
  if (Date.now() < gatewayBackoffUntilMs) return result
  latePollBerjalan = true
  let enteredBackoff = false
  try {
    const rows = db.prepare(
      `SELECT ${KOLOM_POLL_CHECKOUT} FROM velianpay_payment
        WHERE status IN ('expired', 'failed', 'cancelled', 'canceled')
          AND COALESCE(payment_id, '') <> ''
          AND created_at >= datetime('now', '-72 hours')
        ORDER BY id DESC LIMIT 10`,
    ).all() as BarisPollCheckout[]

    for (const m of rows) {
      result.checked++
      const outcome = await velianpayStatus(m.order_id, m.payment_id)
      const tercatat = catatHasilGateway(result, outcome)
      enteredBackoff = enteredBackoff || tercatat.enteredBackoff
      if (outcome.kind !== 'ok') {
        if (tercatat.stopGateway) break
        continue
      }
      // Bump hanya sesudah respons valid, sama seperti poller utama.
      db.prepare('UPDATE velianpay_payment SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(m.id)
      const d = outcome.data
      if (!isPaidStatus(d)) continue
      const dariQrisgate = m.order_id.startsWith(QRISGATE_ORDER_PREFIX)
      const amount = nominalLunasValid(m, d, dariQrisgate ? 'qrisgate' : 'velianpay')
      if (amount === null) continue
      result.late++
      const r = approveTopupRef(m.ref_table, m.ref_id, amount, {
        source: dariQrisgate ? 'qrisgate' : 'velianpay',
        from: dariQrisgate ? 'qrisgate-late' : 'velianpay-late',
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
            `Pembayaran ${dariQrisgate ? 'QRISGate' : 'PayGateMe'} lunas setelah checkout ditutup`,
            `Order ${m.order_id} (${m.ref_table} #${m.ref_id}, Rp ${amount.toLocaleString('id-ID')}) LUNAS di ${dariQrisgate ? 'QRISGate' : 'PayGateMe'} tetapi pengajuannya tidak lagi pending (${r.action}: ${r.detail}). Ditandai paid_late — perlu rekonsiliasi manual.`,
          )
        } catch { /* notifikasi gagal tidak boleh menggagalkan poller */ }
        logPaymentVerify({
          source: dariQrisgate ? 'qrisgate' : 'velianpay', refTable: m.ref_table, refId: m.ref_id, amount,
          action: 'late_paid_unreconciled', detail: `${r.action}: ${r.detail}`,
        })
      }
    }
    return result
  } finally {
    latePollBerjalan = false
    result.backoff_until = backoffUntilIso()
    // Heartbeat utama milik poller pending; siklus late hanya memaksa tulis
    // saat ia yang memasukkan poller ke backoff, supaya panel tidak buta.
    if (enteredBackoff) {
      catatPollTerakhir(
        {
          checked: result.checked, paid: result.approved, closed: 0,
          errors: result.errors, rate_limited: result.rate_limited,
          backoff_until: result.backoff_until,
        },
        Date.now(),
        true,
      )
    }
  }
}

/** Poller internal — dipanggil dari server/index.ts. */
export function startVelianpayPoller(): () => void {
  if (!velianpayReady()) {
    console.log('[paygateme] Poller nonaktif — set PAYGATEME_API_KEY di .env server (VelianPay sudah mati, tidak ada fallback gateway lain).')
    return () => {}
  }
  // Tick dasar 3 detik (QRISGate; webhook jalur utama, polling jaring
  // pengaman) / 5 detik lantai env untuk PayGateMe-only (saran gateway
  // 8–15 dtk). Tick BUKAN kadens per checkout: tiap siklus hanya baris
  // yang jatuh tempo menurut jadwal due adaptif per umur yang ditanyakan
  // ke gateway (maks 25), baris paid_at retry kredit tiap tick, dan
  // backoff 429/5xx menjeda panggilan gateway tanpa menghentikan tick.
  const intervalMs = qrisgateReady()
    ? 3_000
    : Math.max(5_000, Number(process.env.PAYGATEME_POLL_MS) || 5_000)
  console.log(`[velianpay] Poller aktif — tick ${Math.round(intervalMs / 1000)} detik, jadwal due adaptif per umur checkout + backoff gateway.`)
  const timer = setInterval(() => {
    pollVelianpayPayments().catch((e) => console.warn('[velianpay] poll gagal:', e))
  }, intervalMs)
  // Rekonsiliasi segera setelah boot: pembayaran yang lunas saat server
  // restart/deploy tidak menunggu siklus interval pertama.
  const first = setTimeout(() => {
    pollVelianpayPayments().catch((e) => console.warn('[velianpay] poll awal gagal:', e))
  }, 3_000)
  first.unref?.()
  timer.unref?.()
  // Baris yang telanjur expired tapi ternyata dibayar: cek tiap 30 menit.
  const lateTimer = setInterval(() => {
    pollVelianpayLatePayments().catch((e) => console.warn('[velianpay] late poll gagal:', e))
  }, 30 * 60 * 1000)
  lateTimer.unref?.()
  return () => { clearInterval(timer); clearInterval(lateTimer); clearTimeout(first) }
}
