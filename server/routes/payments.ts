import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import {
  getPaymentEmailStatus,
  checkPaymentEmailOnce,
  paymentEmailReady,
} from '../lib/paymentEmailWatcher.js'
import { QRIS_TABLES, extractAmounts, matchIncomingAmount, approveTopupRef, logPaymentVerify } from '../lib/qrisPayment.js'
import { velianpayReady, velianpayStatus, isPaidStatus, CLOSED_STATUSES, pollVelianpayPayments, createVelianpayPayment, findReusableCheckout, nominalLunasValid, paygatemeSuspendedUntil, infoPanelPembayaran } from '../lib/velianpay.js'
import { qrisgateReady } from '../lib/qrisgate.js'
import { getLicenseState } from '../lib/license.js'

type VelianpayCheckout = {
  checkout_url: string
  payable_amount: number
  unique_code: number
  qris_image: string
  expires_at: string | null
}

/**
 * Checkout VelianPay terbaru yang masih pending untuk satu baris pengajuan.
 * Dipakai ulang supaya halaman yang di-refresh tidak membuat order baru.
 */
function findPendingCheckout(refTable: string, refId: number): VelianpayCheckout | undefined {
  // PayGateMe bisa hanya memberi QR tanpa checkout_url — checkout QR-only
  // tetap dipakai ulang, jangan buat payment baru tiap refresh.
  return findReusableCheckout(refTable, refId)
}

/**
 * Panel kontrol verifikasi pembayaran QRIS manual — status koneksi email,
 * trigger cek manual, dan jejak audit pencocokan nominal.
 */
const router = Router()

router.get('/status', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const email = getPaymentEmailStatus()

    // Antrean pending per tabel + yang sudah dibayar menunggu approve.
    const queues = QRIS_TABLES.map((t) => {
      const pending = db.prepare(`SELECT COUNT(*) AS n FROM ${t.table} WHERE status = 'pending'`).get() as { n: number }
      const awaiting = db.prepare(
        `SELECT COUNT(*) AS n FROM ${t.table} WHERE status = 'pending' AND paid_at IS NOT NULL`,
      ).get() as { n: number }
      const verified24h = db.prepare(
        `SELECT COUNT(*) AS n FROM ${t.table} WHERE paid_at >= datetime('now', '-24 hours')`,
      ).get() as { n: number }
      return { table: t.table, label: t.label, pending: pending.n, awaiting_admin: awaiting.n, verified_24h: verified24h.n }
    })

    const unmatched = db.prepare(
      "SELECT COUNT(*) AS n FROM payment_verify_log WHERE action IN ('no_match', 'no_amount') AND created_at >= datetime('now', '-24 hours')",
    ).get() as { n: number }

    const bp = db.prepare(
      `SELECT
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'paid' AND paid_at >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS paid_24h,
         MAX(created_at) AS last_created_at
       FROM velianpay_payment`,
    ).get() as { pending: number | null; paid_24h: number | null; last_created_at: string | null }
    const velianpay = {
      ready: velianpayReady(),
      // Nama gateway utama yang sedang dipakai (QRISGate bila terkonfigurasi).
      provider: qrisgateReady() ? 'QRISGate' : 'PayGateMe',
      pending: bp.pending ?? 0,
      paid_24h: bp.paid_24h ?? 0,
      last_created_at: bp.last_created_at,
      // Terisi ISO saat akun PayGateMe sedang ditangguhkan gateway (circuit
      // breaker anti-spam aktif; checkout baru tidak dibuat sampai lewat).
      suspended_until: paygatemeSuspendedUntil(),
      // Kesehatan gateway yang terlihat admin: webhook QRISGate terakhir,
      // poll terakhir, checkout pending tertua, dan paid_late yang menunggu
      // rekonsiliasi manual (infoPanelPembayaran di velianpay.ts).
      ...infoPanelPembayaran(),
    }

    res.json({ email, ready: paymentEmailReady(), velianpay, queues, unmatched_24h: unmatched.n })
  } catch (error) {
    console.error('Payment status error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/check-now', authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const bpReady = velianpayReady()
    const emailReady = paymentEmailReady()
    if (!bpReady && !emailReady) {
      return res.status(400).json({ error: 'Belum ada jalur verifikasi aktif — set PAYGATEME_API_KEY (gateway utama) atau PAYMENT_IMAP_* di .env server' })
    }
    // Tombol admin: lewati jadwal due adaptif, tetapi backoff gateway
    // (429/5xx) tetap dihormati — hasilnya membawa backoff_until bila jeda.
    const velianpay = bpReady ? await pollVelianpayPayments({ force: true }) : null
    const email = emailReady ? await checkPaymentEmailOnce() : null
    res.json({ ok: !email?.error, velianpay, email })
  } catch (error) {
    console.error('Payment check-now error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * Paste mutasi m-banking/e-wallet: admin menyalin teks riwayat transaksi
 * (bukan PDF — seleksi teks biasa), sistem mengekstrak SEMUA nominal yang
 * terdeteksi lalu mencocokkan satu per satu ke baris pending lewat kode unik.
 * Baris yang sudah ditemukan tidak akan "dimakan" dua kali karena setelah
 * auto-approve ia bukan pending lagi.
 */
router.post('/match-text', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const text = String(req.body?.text || '').slice(0, 20000)
    if (text.trim().length < 8) {
      return res.status(400).json({ error: 'Teks terlalu pendek — paste seluruh isi mutasi' })
    }

    const amounts = extractAmounts(text)
    if (!amounts.length) {
      logPaymentVerify({
        source: 'paste',
        action: 'no_amount',
        detail: 'Teks paste admin tidak mengandung nominal',
      })
      return res.status(200).json({ ok: true, amounts: [], matched: [], note: 'Tidak ada nominal terdeteksi di teks' })
    }

    // Terbesar dulu — biaya admin kecil tidak boleh mengambil baris orang lain.
    const matched: Array<{ amount: number; action: string; table?: string; id?: number; detail: string }> = []
    for (const amount of amounts.sort((a, b) => b - a)) {
      const r = matchIncomingAmount(amount, {
        from: 'paste-admin',
        subject: 'Paste mutasi admin',
        source: 'paste',
      })
      if (r.action !== 'no_match') matched.push({ amount, ...r })
    }

    logPaymentVerify({
      source: 'paste',
      amount: amounts[0] || 0,
      action: 'paste_processed',
      detail: `paste: ${amounts.length} nominal, ${matched.length} cocok`,
    })
    res.json({
      ok: true,
      amounts,
      matched,
      note: matched.length
        ? `${matched.length} pembayaran cocok — saldo dikredit / lunas`
        : 'Tidak ada nominal yang cocok dengan pengajuan pending (kode unik biasanya belum dibayar, atau user membayar nominal bulat)',
    })
  } catch (error) {
    console.error('Match-text error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * Siapkan (atau ambil ulang) QRIS PayGateMe untuk pengajuan yang masih
 * pending — tombol "Coba lagi" di halaman top up / pembayaran.
 *
 * Kenapa perlu: checkout pertama bisa gagal dibuat (jaringan/API VelianPay
 * sedang bermasalah). Tanpa endpoint ini satu-satunya jalan adalah mengajukan
 * ulang → baris pengajuan dobel. Di sini HANYA checkout yang dibuat baru;
 * baris pengajuan, nominal, dan kode unik tetap yang lama. QRIS statis lama
 * tidak pernah dipakai.
 */
router.post('/qris/recreate', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const refTable = String(req.body?.refTable || '')
    const refId = Number(req.body?.refId)
    const t = QRIS_TABLES.find((x) => x.table === refTable)
    if (!t) return res.status(400).json({ error: 'Tabel pembayaran tidak dikenal' })
    if (!Number.isInteger(refId) || refId <= 0) return res.status(400).json({ error: 'Pengajuan tidak valid' })

    const row = db.prepare(`SELECT id, user_id, amount, status FROM ${t.table} WHERE id = ?`).get(refId) as
      | { id: number; user_id: number; amount: number; status: string }
      | undefined
    if (!row || row.user_id !== req.user!.id) return res.status(404).json({ error: 'Pengajuan tidak ditemukan' })
    if (row.status !== 'pending') {
      return res.status(400).json({ error: 'Pengajuan sudah diproses — tidak perlu QR baru' })
    }

    const existing = findPendingCheckout(refTable, refId)
    if (existing?.checkout_url || existing?.qris_image) return res.json(existing)

    if (!velianpayReady()) {
      return res.status(503).json({ error: 'QRIS dinamis sedang tidak tersedia — hubungi admin' })
    }
    const bp = await createVelianpayPayment({
      refTable,
      refId,
      userId: row.user_id,
      baseAmount: row.amount,
      description: t.label,
    })
    if (!bp) return res.status(502).json({ error: 'QRIS dinamis gagal disiapkan — coba lagi' })
    res.json(bp)
  } catch (error) {
    console.error('Velianpay recreate error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * QRIS PayGateMe untuk pembayaran join Pro pada halaman status pendaftaran
 * (belum login, identitas = email). Mengembalikan checkout terbaru bila ada;
 * kalau belum pernah dibuat, dibuat sekarang. Hanya untuk akun yang masih
 * belum aktif — akun approved tidak punya tagihan pending.
 */
router.post('/qris/membership', async (req, res: Response) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return res.status(400).json({ error: 'Email tidak valid' })
    }
    const user = db.prepare('SELECT id FROM users WHERE email = ? AND approved = 0').get(email) as
      | { id: number }
      | undefined
    if (!user) return res.status(404).json({ error: 'Pendaftaran dengan email itu tidak ditemukan atau sudah aktif' })

    // Member baru berlisensi tidak lagi membayar fee join lama di jalur ini;
    // QRIS lisensinya dibuat lewat POST /api/license/payment-by-token.
    if (getLicenseState(user.id).kind === 'MONTHLY_LICENSE') {
      return res.status(400).json({ code: 'LICENSE_REQUIRED', error: 'Akun baru memakai lisensi bulanan, bukan fee join.' })
    }

    const payment = db.prepare(
      "SELECT id, amount, amount_total FROM membership_payments WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1",
    ).get(user.id) as { id: number; amount: number; amount_total: number | null } | undefined
    if (!payment) return res.status(404).json({ error: 'Belum ada tagihan pembayaran yang menunggu' })

    const existing = findPendingCheckout('membership_payments', payment.id)
    if (existing?.checkout_url || existing?.qris_image) return res.json(existing)

    if (!velianpayReady()) {
      return res.status(503).json({ error: 'QRIS dinamis sedang tidak tersedia — hubungi admin' })
    }
    const bp = await createVelianpayPayment({
      refTable: 'membership_payments',
      refId: payment.id,
      userId: user.id,
      baseAmount: payment.amount,
      description: `Join Pro — ${email}`,
    })
    if (!bp) return res.status(502).json({ error: 'QRIS dinamis gagal disiapkan — coba lagi' })
    res.json(bp)
  } catch (error) {
    console.error('Velianpay membership QR error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * Cek status manual oleh PEMILIK checkout — tombol "Sudah bayar, cek
 * sekarang" di UI checkout HP. Admin dan member memakai jalur yang sama
 * persis (tidak ada gerbang role; yang membedakan hanya kepemilikan baris).
 *
 * Aman diulang: klik berkali-kali / bersamaan webhook / polling tidak bisa
 * mengkredit dua kali karena (1) klik bersamaan untuk checkout yang sama
 * bergabung ke satu panggilan gateway yang sedang berjalan, (2) kredit
 * lewat approveTopupRef yang sama dengan webhook/poller — klaim
 * pending→approved kondisional di dalam transaksinya, dan baris yang sudah
 * approved dijawab LUNAS tanpa mengetuk gateway lagi.
 *
 * Rate-limit wajar per user+checkout: jeda minimum antar panggilan gateway
 * untuk checkout yang sama + plafon per menit per user. Kena limit dijawab
 * 429 beserta status lokal terakhir, bukan error kosong.
 */
export const CEK_MANUAL_JEDA_MS = 5_000
export const CEK_MANUAL_MAKS_PER_MENIT = 30
const cekManualTerakhirMs = new Map<string, number>()
const cekManualPerUserMs = new Map<number, number[]>()
const cekManualBerjalan = new Map<string, Promise<{ http: number; body: any }>>()

/** Hanya untuk tes: kosongkan state rate-limit/dedupe cek manual. */
export function resetCekManualUntukTes(): void {
  cekManualTerakhirMs.clear()
  cekManualPerUserMs.clear()
  cekManualBerjalan.clear()
}

type HasilCekManual = { http: number; body: any }

function badanCekManual(
  status: 'pending' | 'paid' | 'expired' | 'unknown',
  detail: string,
  extra: Record<string, unknown> = {},
): any {
  return { ok: true, status, detail, checked_at: new Date().toISOString(), ...extra }
}

async function jalankanCekManual(
  userId: number,
  refTable: string,
  refId: number,
): Promise<HasilCekManual> {
  const t = QRIS_TABLES.find((x) => x.table === refTable)!
  const row = db.prepare(
    `SELECT id, user_id, amount, amount_total, status FROM ${t.table} WHERE id = ?`,
  ).get(refId) as
    | { id: number; user_id: number; amount: number; amount_total: number | null; status: string }
    | undefined
  // Hanya pemilik: baris orang lain dijawab sama seperti tidak ada.
  if (!row || row.user_id !== userId) {
    return { http: 404, body: { error: 'Pengajuan tidak ditemukan' } }
  }
  const payable = Number(row.amount_total) || null
  if (row.status === 'approved' || row.status === 'confirmed') {
    return { http: 200, body: badanCekManual('paid', 'LUNAS — pembayaran sudah terverifikasi, saldo/paketmu sudah diproses.', { payable_amount: payable }) }
  }
  if (row.status !== 'pending') {
    return { http: 200, body: badanCekManual('expired', 'Pengajuan ini sudah tidak aktif (kedaluwarsa/ditutup). Buat pengajuan baru bila masih ingin membayar.', { payable_amount: payable }) }
  }

  // Hanya checkout yang terpetakan ke pengajuan INI. Checkout lintas
  // pengajuan (reuse submit ganda) sengaja tidak dicek dari sini: kreditnya
  // milik baris terpetakan lewat webhook/poller, dan mengkredit baris ini
  // juga bisa berarti satu pembayaran dikredit dua baris.
  const checkout = db.prepare(
    `SELECT id, order_id, payment_id, payable_amount, base_amount, status, expires_at
       FROM velianpay_payment WHERE ref_table = ? AND ref_id = ? ORDER BY id DESC LIMIT 1`,
  ).get(refTable, refId) as
    | { id: number; order_id: string; payment_id: string; payable_amount: number; base_amount: number; status: string; expires_at: string | null }
    | undefined
  if (!checkout) {
    return {
      http: 200,
      body: badanCekManual('pending', 'Belum terbayar — checkout QRIS dinamis belum tersedia untuk pengajuan ini. Pembayaran manual tetap terdeteksi otomatis dari nominal uniknya.', { payable_amount: payable, expires_at: null }),
    }
  }
  const dasar = { payable_amount: checkout.payable_amount, expires_at: checkout.expires_at ?? null }

  const sumber = checkout.order_id.startsWith('qrisgate-') ? 'qrisgate' as const : 'velianpay' as const
  const kreditSekali = (nominal: number): HasilCekManual => {
    const r = approveTopupRef(refTable, refId, nominal, {
      source: sumber,
      from: 'cek-manual-member',
      subject: checkout.order_id,
    })
    if (['auto_approved', 'auto_activated', 'already_approved'].includes(r.action)) {
      db.prepare(
        "UPDATE velianpay_payment SET status = 'paid', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'paid'",
      ).run(checkout.id)
      return { http: 200, body: badanCekManual('paid', 'LUNAS — pembayaran terverifikasi, saldo/paketmu sudah diproses.', dasar) }
    }
    // Lunas terbukti tetapi pengajuan berubah di tengah jalan (race webhook/
    // admin): bila ternyata sudah approved itu tetap LUNAS; selain itu
    // tandai paid_late untuk rekonsiliasi admin, jangan hilang diam-diam.
    const segar = db.prepare(`SELECT status FROM ${t.table} WHERE id = ?`).get(refId) as { status: string } | undefined
    if (segar?.status === 'approved' || segar?.status === 'confirmed') {
      return { http: 200, body: badanCekManual('paid', 'LUNAS — pembayaran sudah terverifikasi, saldo/paketmu sudah diproses.', dasar) }
    }
    db.prepare(
      "UPDATE velianpay_payment SET status = 'paid_late', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).run(checkout.id)
    logPaymentVerify({
      source: sumber, refTable, refId, amount: nominal, action: 'late_paid_unreconciled',
      emailSubject: checkout.order_id,
      detail: `Cek manual member: gateway lunas tetapi pengajuan tidak bisa dikredit otomatis (${r.action}: ${r.detail}) — ditandai paid_late`,
    })
    return { http: 200, body: badanCekManual('unknown', 'Pembayaran terdeteksi lunas tetapi belum bisa diproses otomatis — admin akan merekonsiliasi. Simpan bukti bayarmu.', dasar) }
  }

  // Checkout sudah ditandai lunas lokal tetapi kredit belum selesai
  // (paid_at terisi / status paid, pengajuan masih pending): selesaikan
  // kreditnya tanpa mengetuk gateway lagi.
  if (checkout.status === 'paid') return kreditSekali(checkout.payable_amount)
  if (!velianpayReady()) {
    return { http: 503, body: badanCekManual('unknown', 'Gateway pembayaran sedang tidak tersedia untuk dicek. Pembayaranmu tetap terdeteksi otomatis — coba lagi nanti.', dasar) }
  }

  const outcome = await velianpayStatus(checkout.order_id, checkout.payment_id)
  if (outcome.kind !== 'ok') {
    return {
      http: 200,
      body: badanCekManual('unknown',
        outcome.kind === 'rate_limited'
          ? 'Gateway sedang membatasi permintaan — tunggu sebentar lalu cek lagi. Pembayaranmu tetap terdeteksi otomatis.'
          : 'Gateway belum bisa ditanyakan saat ini — coba lagi nanti. Pembayaranmu tetap terdeteksi otomatis.',
        dasar),
    }
  }
  const d = outcome.data
  // Expiry dari status gateway melengkapi checkout lama yang belum punya.
  if (d.expires_at && !checkout.expires_at) {
    db.prepare('UPDATE velianpay_payment SET expires_at = ? WHERE id = ? AND expires_at IS NULL').run(d.expires_at, checkout.id)
    dasar.expires_at = d.expires_at
  }
  if (isPaidStatus(d)) {
    const nominal = nominalLunasValid(
      { ref_table: refTable, ref_id: refId, payable_amount: checkout.payable_amount, base_amount: checkout.base_amount },
      d,
      sumber,
    )
    if (nominal === null) {
      return { http: 200, body: badanCekManual('unknown', 'Gateway melaporkan nominal di bawah harga dasar — belum dikredit, perlu rekonsiliasi admin. Simpan bukti bayarmu.', dasar) }
    }
    db.prepare('UPDATE velianpay_payment SET paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP) WHERE id = ?').run(checkout.id)
    return kreditSekali(nominal)
  }
  const st = String(d.status || '').trim().toLowerCase()
  if (CLOSED_STATUSES.has(st)) {
    const closedStatus = ['expired', 'failed', 'cancelled', 'canceled'].includes(st) ? st : 'expired'
    db.prepare(
      "UPDATE velianpay_payment SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'",
    ).run(closedStatus, checkout.id)
    return { http: 200, body: badanCekManual('expired', 'Kedaluwarsa — QR ini sudah tidak berlaku. Jangan bayar QR lama; buat QR/pengajuan baru. Bila kamu sudah membayar, simpan bukti dan hubungi admin.', dasar) }
  }
  return { http: 200, body: badanCekManual('pending', 'Belum terbayar — gateway belum menerima pembayaran untuk QR ini. Bila baru saja bayar, tunggu sebentar lalu cek lagi.', dasar) }
}

router.post('/qris/check-status', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const refTable = String(req.body?.refTable || '')
    const refId = Number(req.body?.refId)
    const t = QRIS_TABLES.find((x) => x.table === refTable)
    if (!t) return res.status(400).json({ error: 'Tabel pembayaran tidak dikenal' })
    if (!Number.isInteger(refId) || refId <= 0) return res.status(400).json({ error: 'Pengajuan tidak valid' })

    const userId = req.user!.id
    const kunci = `${userId}:${refTable}:${refId}`
    // Klik bersamaan (dobel-tap HP) bergabung ke panggilan yang berjalan.
    const berjalan = cekManualBerjalan.get(kunci)
    if (berjalan) {
      const hasil = await berjalan
      return res.status(hasil.http).json(hasil.body)
    }

    // Sudah lunas/tidak aktif dijawab dari status lokal tanpa rate-limit
    // dan tanpa gateway — mengklik lagi sesudah lunas tidak boleh 429.
    const rowAwal = db.prepare(`SELECT user_id, status FROM ${t.table} WHERE id = ?`).get(refId) as
      | { user_id: number; status: string }
      | undefined
    const perluGateway = !!rowAwal && rowAwal.user_id === userId && rowAwal.status === 'pending'
    if (perluGateway) {
      const sekarang = Date.now()
      const terakhir = cekManualTerakhirMs.get(kunci) || 0
      const riwayat = (cekManualPerUserMs.get(userId) || []).filter((ms) => sekarang - ms < 60_000)
      if (sekarang - terakhir < CEK_MANUAL_JEDA_MS || riwayat.length >= CEK_MANUAL_MAKS_PER_MENIT) {
        const tungguMs = Math.max(
          CEK_MANUAL_JEDA_MS - (sekarang - terakhir),
          riwayat.length >= CEK_MANUAL_MAKS_PER_MENIT ? 60_000 - (sekarang - riwayat[0]) : 0,
        )
        return res.status(429).json({
          ...badanCekManual('pending', 'Baru saja dicek — tunggu sebentar sebelum cek lagi. Pembayaran tetap terdeteksi otomatis.'),
          retry_after_seconds: Math.max(1, Math.ceil(tungguMs / 1000)),
        })
      }
      if (cekManualTerakhirMs.size > 5000) {
        for (const [k, ms] of cekManualTerakhirMs) {
          if (sekarang - ms >= 60_000) cekManualTerakhirMs.delete(k)
        }
      }
      cekManualTerakhirMs.set(kunci, sekarang)
      riwayat.push(sekarang)
      cekManualPerUserMs.set(userId, riwayat)
    }

    const janji = jalankanCekManual(userId, refTable, refId)
    cekManualBerjalan.set(kunci, janji)
    try {
      const hasil = await janji
      return res.status(hasil.http).json(hasil.body)
    } finally {
      if (cekManualBerjalan.get(kunci) === janji) cekManualBerjalan.delete(kunci)
    }
  } catch (error) {
    console.error('Cek manual pembayaran error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * Paksa verifikasi segera ke VelianPay untuk satu pengajuan pending — admin
 * tidak perlu menunggu poller 2 menit. Kalau VelianPay sudah menandai order
 * sebagai lunas, auto-approve akan trigger sekarang (jalan mesinya yang sama
 * dengan poller, jadi konsisten).
 */
router.post(
  '/admin/payments/qris/verify/:refTable/:refId',
  authenticateToken,
  requireAdmin,
  async (req: AuthRequest, res: Response) => {
    try {
      const refTable = String(req.params.refTable)
      const refId = Number(req.params.refId)
      const t = QRIS_TABLES.find((x) => x.table === refTable)
      if (!t) return res.status(400).json({ error: 'Tabel pembayaran tidak dikenal' })
      if (!Number.isInteger(refId) || refId <= 0) {
        return res.status(400).json({ error: 'Pengajuan tidak valid' })
      }

      const row = db.prepare(
        `SELECT id, user_id, amount, status FROM ${t.table} WHERE id = ?`,
      ).get(refId) as { id: number; user_id: number; amount: number; status: string } | undefined
      if (!row) {
        return res.status(404).json({ error: 'Pengajuan tidak ditemukan' })
      }
      if (row.status !== 'pending') {
        return res.status(400).json({ error: 'Pengajuan sudah diproses' })
      }

      // Checkout terakhir apa pun status lokalnya: checkout yang sudah
      // ditandai expired/failed oleh poller masih bisa ternyata lunas
      // (bayar mepet kedaluwarsa) dan admin harus bisa memverifikasinya.
      const checkout = db.prepare(
        'SELECT id, order_id, payment_id, payable_amount, base_amount, status FROM velianpay_payment WHERE ref_table = ? AND ref_id = ? ORDER BY id DESC LIMIT 1',
      ).get(refTable, refId) as
        | { id: number; order_id: string; payment_id: string; payable_amount: number; base_amount: number; status: string }
        | undefined
      if (!checkout) {
        return res.status(404).json({ error: 'Checkout QRIS tidak ditemukan' })
      }

      if (!velianpayReady()) {
        return res.status(503).json({ error: 'QRIS dinamis sedang tidak tersedia' })
      }

      const outcome = await velianpayStatus(checkout.order_id, checkout.payment_id)
      const d = outcome.kind === 'ok' ? outcome.data : null
      const st = String(d?.status || '').toLowerCase()
      if (!isPaidStatus(d)) {
        return res.status(200).json({
          verified: false,
          status: st || 'unknown',
          detail: outcome.kind === 'rate_limited'
            ? 'Gateway sedang rate-limited (429) — coba lagi sesudah jeda polling berakhir.'
            : outcome.kind === 'error'
              ? `Gateway tidak bisa ditanyakan (${outcome.message || 'error'}) — coba lagi nanti.`
              : 'Gateway belum melaporkan lunas — coba lagi nanti.',
        })
      }

      const nominal = nominalLunasValid(
        { ref_table: refTable, ref_id: refId, payable_amount: checkout.payable_amount, base_amount: checkout.base_amount },
        d,
      )
      if (nominal === null) {
        return res.status(400).json({ error: 'Nominal yang dilaporkan gateway di bawah harga dasar — perlu rekonsiliasi manual' })
      }
      const r = approveTopupRef(refTable, refId, nominal, {
        source: 'velianpay',
        from: 'velianpay-api-force-verify',
        subject: checkout.order_id,
      })
      if (!['auto_approved', 'auto_activated', 'already_approved'].includes(r.action)) {
        return res.status(400).json({ error: r.detail || 'Gagal menyetujui' })
      }

      db.prepare(
        "UPDATE velianpay_payment SET status = 'paid', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).run(checkout.id)

      return res.json({ verified: true, action: r.action, detail: r.detail })
    } catch (error) {
      console.error('Velianpay force verify error:', error)
      res.status(500).json({ error: 'Internal server error' })
    }
  },
)

router.get('/log', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50))
    const log = db.prepare('SELECT * FROM payment_verify_log ORDER BY created_at DESC LIMIT ?').all(limit)
    res.json({ log })
  } catch (error) {
    console.error('Payment log error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
