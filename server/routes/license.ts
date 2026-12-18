/**
 * License System V1 — routes (khusus MEMBER BARU, additive).
 *
 * Mount: /api/license
 *  - GET  /config            publik: harga + saklar guard (untuk halaman bayar)
 *  - GET  /status            login: klasifikasi + pembayaran terakhir + checkout
 *  - POST /payment           login MONTHLY_LICENSE: ajukan pembayaran Rp75rb
 *                            (nominal DIKUNCI server ala membership.ts;
 *                            checkout PayGateMe ref_table='license_payments',
 *                            aktivasi otomatis oleh poller existing)
 *  - GET  /admin/payments    admin: antrean + riwayat pembayaran lisensi
 *  - POST /admin/payments/:id/approve   admin: approve manual (rekonsiliasi)
 *  - POST /admin/payments/:id/reject    admin: tolak + catatan
 *  - POST /admin/settings    admin: ubah harga / saklar guard
 *
 * Member EXISTING (/status kind=EXISTING) dan admin tidak bisa/ tidak perlu
 * mengajukan pembayaran lisensi — ditolak eksplisit di server, bukan hanya UI.
 */
import { Router, Response } from 'express'
import crypto from 'node:crypto'
import db from '../db.js'
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js'
import { nextUniqueCode } from '../lib/qrisPayment.js'
import { createVelianpayPayment, paygatemeSuspendedUntil } from '../lib/velianpay.js'
import {
  LICENSE_PERIOD_DAYS,
  approveLicensePaymentRow,
  approveLifetimeUpgrade,
  getLifetimeFee,
  getLicenseFee,
  getLicenseState,
  isLicenseGuardEnabled,
  listLifetimeCandidates,
  rejectLicensePaymentRow,
  setLifetimeFee,
  setLicenseFee,
  setLicenseGuardEnabled,
} from '../lib/license.js'
import {
  createSidecarPayment,
  getPaygatemeStaticQris,
  getSidecarPayment,
  isPaygatemeEnabledSetting,
  paygatemeAvailability,
  paygatemeCallbackSecret,
  paygatemeSidecarUrl,
  setPaygatemeEnabled,
  setPaygatemeStaticQris,
} from '../lib/paygateme.js'
import { staticToDynamicQris, validateStaticQris } from '../lib/paygatemeQris.js'

const router = Router()

interface LicensePaymentRow {
  id: number
  user_id: number
  transaction_type?: string
  channel?: string
  qris_payload?: string
  amount: number
  unique_code: number | null
  amount_total: number | null
  status: string
  proof_note: string
  admin_note: string
  period_start: string | null
  period_end: string | null
  created_at: string
}

function paymentPayload(p: LicensePaymentRow) {
  const bp = db.prepare(
    "SELECT checkout_url, qris_image FROM velianpay_payment WHERE ref_table = 'license_payments' AND ref_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1",
  ).get(p.id) as { checkout_url?: string; qris_image?: string } | undefined
  return {
    id: p.id,
    channel: p.channel || 'VELIANPAY',
    qrisPayload: p.qris_payload || null,
    amount: p.amount,
    amountTotal: p.amount_total,
    uniqueCode: p.unique_code,
    status: p.status,
    proofNote: p.proof_note,
    adminNote: p.admin_note,
    periodStart: p.period_start,
    periodEnd: p.period_end,
    createdAt: p.created_at,
    checkoutUrl: bp?.checkout_url || null,
    qrisImage: bp?.qris_image || null,
  }
}

function latestLicensePayment(userId: number): LicensePaymentRow | undefined {
  return db.prepare('SELECT * FROM license_payments WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId) as LicensePaymentRow | undefined
}

function statusPayload(userId: number, role: string) {
  const state = getLicenseState(userId)
  const payment = latestLicensePayment(userId)
  return {
    ok: true,
    kind: state.kind,
    status: state.status,
    isActive: state.isActive,
    isAdmin: role === 'admin',
    periodStart: state.periodStart,
    periodEnd: state.periodEnd,
    fee: getLicenseFee(),
    lifetimeFee: getLifetimeFee(),
    gatewaySuspendedUntil: paygatemeSuspendedUntil(),
    periodDays: LICENSE_PERIOD_DAYS,
    guardEnabled: isLicenseGuardEnabled(),
    paygateme: paygatemeAvailability(),
    // Member lama & admin tidak pernah ditagih lisensi.
    needsLicense: state.kind === 'MONTHLY_LICENSE',
    payment: payment ? paymentPayload(payment) : null,
  }
}

/**
 * Rekonsiliasi pasif: bila pembayaran PayGateMe (mode sidecar) masih pending
 * di DB kita tapi sidecar sudah menandainya paid (callback terlewat), aktifkan
 * sekarang. Kegagalan cek sidecar tidak pernah menggagalkan pembacaan status.
 */
async function reconcilePaygatemePayment(userId: number): Promise<void> {
  if (!paygatemeSidecarUrl()) return
  const pending = db.prepare(
    "SELECT id, channel, pay_ref, amount_total FROM license_payments WHERE user_id = ? AND status = 'pending' AND channel = 'PAYGATEME' ORDER BY id DESC LIMIT 1",
  ).get(userId) as { id: number; pay_ref: string; amount_total: number | null } | undefined
  if (!pending?.pay_ref) return
  try {
    const sidecar = await getSidecarPayment(pending.pay_ref)
    if (sidecar?.status === 'paid') {
      // Nominal sidecar wajib sama dengan tagihan baris (sama seperti poller
      // latar di lib/paygateme.ts) — status paid untuk nominal lain tidak
      // boleh mengaktifkan lisensi ini.
      if (!pending.amount_total || !sidecar.uniqueAmount || Math.round(sidecar.uniqueAmount) !== Math.round(pending.amount_total)) {
        console.warn(`[license] rekonsiliasi PayGateMe #${pending.id} dilewati — nominal sidecar ${sidecar.uniqueAmount} != tagihan ${pending.amount_total}`)
        return
      }
      approveLicensePaymentRow(pending.id, 'paygateme', pending.amount_total || undefined)
    }
  } catch (e) {
    console.warn('[license] rekonsiliasi PayGateMe gagal (diabaikan):', e)
  }
}

router.get('/config', (_req, res: Response) => {
  res.json({
    ok: true,
    fee: getLicenseFee(),
    periodDays: LICENSE_PERIOD_DAYS,
    guardEnabled: isLicenseGuardEnabled(),
    paygateme: paygatemeAvailability(),
    // Terisi ISO saat gateway utama PayGateMe sedang ditangguhkan gateway
    // (circuit breaker anti-spam) — panel bayar member menampilkannya terus
    // terang supaya tidak mengira checkout rusak permanen.
    gatewaySuspendedUntil: paygatemeSuspendedUntil(),
  })
})

router.get('/status', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(req.user!.id) as { id: number; role: string } | undefined
    if (!user) return res.status(404).json({ error: 'User not found' })
    await reconcilePaygatemePayment(user.id)
    res.json(statusPayload(user.id, user.role))
  } catch (error) {
    console.error('Get license status error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

interface LicenseUserLite {
  id: number
  email: string
  name: string
  role: string
}

type CreateLicenseResult =
  | { kind: 'pending'; payment: LicensePaymentRow }
  | { kind: 'created'; channel: 'VELIANPAY' | 'PAYGATEME'; velianpay: Awaited<ReturnType<typeof createVelianpayPayment>>; payment: LicensePaymentRow }
  | { kind: 'error'; status: number; error: string }

/**
 * Inti pembuatan pengajuan pembayaran lisensi — dipakai jalur login
 * (POST /payment) maupun jalur pendaftar belum-login (POST /payment-by-token,
 * identitas payment_token/email seperti flow membership lama).
 * Prasyarat di pemanggil: user terklasifikasi MONTHLY_LICENSE.
 */
async function createLicensePaymentForUser(user: LicenseUserLite, requestedRaw: unknown, proofNoteRaw: unknown): Promise<CreateLicenseResult> {
  try {
    const pending = db.prepare("SELECT id FROM license_payments WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(user.id) as { id: number } | undefined
    if (pending) {
      const row = db.prepare('SELECT * FROM license_payments WHERE id = ?').get(pending.id) as LicensePaymentRow
      // Channel gateway utama: checkout yang gagal dibuat/expired tidak
      // boleh membuat pendaftar stuck tanpa QR (halaman status tanpa login
      // tidak punya tombol recreate ber-auth). Buat checkout baru untuk
      // pengajuan yang sama; createVelianpayPayment memakai ulang checkout
      // pending yang masih bisa dibayar.
      if ((row.channel || 'VELIANPAY') === 'VELIANPAY') {
        const velianpay = await createVelianpayPayment({
          refTable: 'license_payments',
          refId: row.id,
          userId: user.id,
          baseAmount: row.amount,
          description: `Lisensi Bulanan — ${user.email}`,
        })
        const segar = db.prepare('SELECT * FROM license_payments WHERE id = ?').get(pending.id) as LicensePaymentRow
        return { kind: 'created', channel: 'VELIANPAY', velianpay, payment: segar }
      }
      return { kind: 'pending', payment: row }
    }

    const amount = getLicenseFee()
    const proofNote = String(proofNoteRaw || '').slice(0, 500)

    // Pemilihan channel: body.channel eksplisit menang; tanpa pilihan,
    // channel merchant PayGateMe (sidecar/native) dipakai begitu owner
    // mengaktifkannya, kalau tidak lisensi tetap bisa dibayar lewat
    // PayGateMe gateway utama (nilai channel internal legacy 'VELIANPAY' —
    // VelianPay-nya sendiri sudah mati, checkout-nya murni PayGateMe).
    // Channel eksplisit yang belum terkonfigurasi ditolak terang-terangan —
    // tidak pernah diam-diam membelokkan pembayaran ke rel lain.
    const requested = String(requestedRaw || '').trim().toLowerCase()
    const pgm = paygatemeAvailability()
    let channel: 'VELIANPAY' | 'PAYGATEME'
    if (requested === 'paygateme') {
      if (!pgm.available) {
        return { kind: 'error', status: 400, error: 'PayGateMe belum dikonfigurasi (aktifkan di Admin → Lisensi Member Baru / jalankan sidecar).' }
      }
      channel = 'PAYGATEME'
    } else if (requested === 'velianpay' || requested === 'gateway') {
      channel = 'VELIANPAY'
    } else if (requested === '') {
      channel = pgm.available ? 'PAYGATEME' : 'VELIANPAY'
    } else {
      return { kind: 'error', status: 400, error: 'Channel pembayaran tidak dikenal' }
    }

    let velianpay: Awaited<ReturnType<typeof createVelianpayPayment>> = null
    let refId: number

    if (channel === 'PAYGATEME' && pgm.mode === 'sidecar') {
      // Sidecar yang mengalokasikan nominal unik + membuat QR (library
      // PayGateMe), server ini hanya mencatat baris dengan reference stabil.
      const inserted = db.prepare(
        "INSERT INTO license_payments (user_id, transaction_type, channel, amount, status, proof_note) VALUES (?, 'LICENSE_PAYMENT', 'PAYGATEME', ?, 'pending', ?)",
      ).run(user.id, amount, proofNote)
      refId = Number(inserted.lastInsertRowid)
      const reference = `license_payments:${refId}`
      try {
        const created = await createSidecarPayment(reference, amount)
        db.prepare(
          "UPDATE license_payments SET amount_total = ?, unique_code = ?, pay_ref = ?, gateway_ref = ?, qris_payload = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        ).run(created.uniqueAmount, Math.max(0, created.uniqueAmount - amount), created.id, reference, created.qrString, refId)
      } catch (e: any) {
        db.prepare("UPDATE license_payments SET status = 'rejected', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(`Sidecar PayGateMe tidak tersedia: ${String(e?.message || e).slice(0, 300)}`, refId)
        console.error('License PayGateMe sidecar create error:', e)
        return { kind: 'error', status: 502, error: 'Layanan QRIS PayGateMe sedang tidak tersedia. Coba lagi sebentar atau hubungi admin.' }
      }
    } else if (channel === 'PAYGATEME') {
      // Native: QR dinamis dibuat lokal (port paket qris PayGateMe) dari QRIS
      // statis merchant owner; settlement dicocokkan pencocok nominal existing.
      let payload: string
      try {
        const { unique_code, amount_total } = nextUniqueCode(amount)
        payload = staticToDynamicQris(getPaygatemeStaticQris(), amount_total)
        const inserted = db.prepare(
          "INSERT INTO license_payments (user_id, transaction_type, channel, qris_payload, amount, unique_code, amount_total, status, proof_note) VALUES (?, 'LICENSE_PAYMENT', 'PAYGATEME', ?, ?, ?, ?, 'pending', ?)",
        ).run(user.id, payload, amount, unique_code, amount_total, proofNote)
        refId = Number(inserted.lastInsertRowid)
      } catch (e: any) {
        console.error('License PayGateMe native QR error:', e)
        return { kind: 'error', status: 500, error: 'QRIS PayGateMe belum bisa dibuat — periksa konfigurasi QRIS statis di Admin → Lisensi Member Baru.' }
      }
    } else {
      const { unique_code, amount_total } = nextUniqueCode(amount)
      const inserted = db.prepare(
        "INSERT INTO license_payments (user_id, transaction_type, channel, amount, unique_code, amount_total, status, proof_note) VALUES (?, 'LICENSE_PAYMENT', 'VELIANPAY', ?, ?, ?, 'pending', ?)",
      ).run(user.id, amount, unique_code, amount_total, proofNote)
      refId = Number(inserted.lastInsertRowid)
      velianpay = await createVelianpayPayment({
        refTable: 'license_payments',
        refId,
        userId: user.id,
        baseAmount: amount,
        description: `Lisensi Bulanan — ${user.email}`,
      })
    }
    const payment = db.prepare('SELECT * FROM license_payments WHERE id = ?').get(refId) as LicensePaymentRow

    db.prepare("INSERT INTO notifications (title, message, type, target) VALUES (?, ?, 'warning', 'admins')").run(
      'Pengajuan Lisensi Bulanan',
      `${user.name} (${user.email}) mengajukan pembayaran lisensi ${formatRp(amount)} via ${channel === 'PAYGATEME' ? 'PayGateMe merchant' : 'PayGateMe gateway'} — teraktivasi otomatis begitu lunas terdeteksi.`,
    )

    return { kind: 'created', channel, velianpay, payment }
  } catch (error) {
    console.error('License payment error:', error)
    return { kind: 'error', status: 500, error: 'Internal server error' }
  }
}

function sendCreateLicenseResult(res: Response, result: CreateLicenseResult) {
  if (result.kind === 'error') return res.status(result.status).json({ error: result.error })
  if (result.kind === 'pending') {
    return res.json({ ok: true, pending: true, message: 'Pembayaran lisensi sebelumnya masih menunggu — gunakan QRIS yang sama.', payment: paymentPayload(result.payment) })
  }
  return res.status(201).json({
    ok: true,
    channel: result.channel,
    message: `Konfirmasi pembayaran lisensi ${formatRp(result.payment.amount)} diterima. Lisensi aktif otomatis begitu pembayaran terdeteksi.`,
    payment: paymentPayload(result.payment),
    velianpay: result.velianpay,
  })
}

router.post('/payment', authenticateToken, async (req: AuthRequest, res: Response) => {
  const user = db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(req.user!.id) as LicenseUserLite | undefined
  if (!user) return res.status(404).json({ error: 'User not found' })
  const state = getLicenseState(user.id)
  if (user.role === 'admin' || state.kind !== 'MONTHLY_LICENSE') {
    return res.status(400).json({ error: 'Akun ini adalah member existing/admin — tidak memerlukan lisensi bulanan.' })
  }
  const result = await createLicensePaymentForUser(user, (req.body as any)?.channel, (req.body as any)?.proof_note)
  return sendCreateLicenseResult(res, result)
})

// Pembayaran lisensi untuk PENDAFTAR BARU yang belum bisa login (approved=0):
// identitasnya payment_token dari registrasi (seperti POST /api/membership/payment
// lama) atau email (halaman Cek Status). Hanya untuk akun terklasifikasi
// MONTHLY_LICENSE — member existing/pra-lisensi ditolak dengan code
// EXISTING_MEMBER agar UI kembali ke alur join lama untuk mereka.
router.post('/payment-by-token', async (req, res: Response) => {
  try {
    const body = (req.body || {}) as { token?: unknown; email?: unknown; channel?: unknown; proof_note?: unknown }
    const token = String(body.token || '').trim()
    const email = String(body.email || '').trim().toLowerCase()
    if (!token && !email) return res.status(400).json({ error: 'Token atau email pembayaran diperlukan' })

    const user = (token
      ? db.prepare('SELECT id, email, name, role FROM users WHERE payment_token = ?').get(token)
      : db.prepare('SELECT id, email, name, role FROM users WHERE email = ? OR LOWER(email) = ?').get(email, email)) as LicenseUserLite | undefined
    if (!user) return res.status(404).json({ error: 'Pendaftaran tidak ditemukan — periksa token/email kamu' })

    const state = getLicenseState(user.id)
    if (user.role === 'admin' || state.kind !== 'MONTHLY_LICENSE') {
      return res.status(400).json({
        code: 'EXISTING_MEMBER',
        error: 'Akun ini adalah member existing — selesaikan pembayaran aktivasi lama dari halaman Cek Status Pendaftaran.',
      })
    }
    const result = await createLicensePaymentForUser(user, body.channel, body.proof_note)
    return sendCreateLicenseResult(res, result)
  } catch (error) {
    console.error('License payment-by-token error:', error)
    return res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Callback PayGateMe (sidecar → server ini) ──────────────────────────────
// Sidecar memanggil ini saat feed merchant menandai pembayaran lunas.
// Keamanan: shared secret header x-paygateme-secret (env
// PAYGATEME_CALLBACK_SECRET/PAYGATEME_SECRET) dibandingkan timing-safe;
// reference wajib berbentuk license_payments:<id>; nominal wajib sama
// dengan amount_total baris — callback tidak bisa mengaktifkan lisensi
// untuk jumlah yang salah. Endpoint ini tidak mengubah gateway existing.
function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

router.post('/paygateme/callback', (req, res: Response) => {
  try {
    const expected = paygatemeCallbackSecret()
    if (!expected) return res.status(503).json({ error: 'Callback PayGateMe belum dikonfigurasi' })
    const provided = String(req.headers['x-paygateme-secret'] || req.headers['x-payment-secret'] || '')
    if (!provided || !secretMatches(provided, expected)) return res.status(401).json({ error: 'Unauthorized' })

    const body = (req.body || {}) as { reference?: unknown; paymentId?: unknown; uniqueAmount?: unknown; amount?: unknown }
    const reference = String(body.reference || '')
    const match = /^license_payments:(\d+)$/.exec(reference)
    if (!match) return res.status(400).json({ error: 'Reference tidak valid' })
    const paymentId = Number(match[1])

    const row = db.prepare('SELECT id, status, channel, amount_total, pay_ref FROM license_payments WHERE id = ?').get(paymentId) as
      | { id: number; status: string; channel: string; amount_total: number | null; pay_ref: string }
      | undefined
    if (!row) return res.status(404).json({ error: 'Pembayaran lisensi tidak ditemukan' })
    if (row.status === 'approved') return res.json({ ok: true, already: true })
    if (row.status !== 'pending') return res.status(400).json({ error: 'Pembayaran sudah diproses' })
    // Callback sidecar hanya untuk baris channel PAYGATEME — baris gateway
    // utama (VELIANPAY) lunas lewat poller gateway, bukan callback ini.
    if (row.channel !== 'PAYGATEME') return res.status(400).json({ error: 'Pembayaran ini bukan channel PayGateMe sidecar' })
    const sidecarIdAwal = String(body.paymentId || '').trim()
    if (sidecarIdAwal && row.pay_ref && sidecarIdAwal !== row.pay_ref) {
      return res.status(400).json({ error: 'Payment ID callback tidak cocok dengan pembayaran lisensi' })
    }

    const reportedAmount = Number(body.uniqueAmount ?? body.amount)
    // Sidecar selalu melaporkan uniqueAmount; callback tanpa nominal tidak
    // cukup bukti untuk mengaktifkan lisensi.
    if (!Number.isFinite(reportedAmount) || reportedAmount <= 0 || !row.amount_total) {
      return res.status(400).json({ error: 'Nominal callback tidak ada — lisensi tidak diaktifkan' })
    }
    if (Math.round(reportedAmount) !== Math.round(row.amount_total)) {
      try {
        db.prepare('INSERT INTO payment_verify_log (source, ref_table, ref_id, amount, action, detail) VALUES (?, ?, ?, ?, ?, ?)')
          .run('paygateme', 'license_payments', paymentId, Math.round(reportedAmount), 'callback_amount_mismatch', `Callback melaporkan ${Math.round(reportedAmount)}, baris menagih ${row.amount_total}`)
      } catch { /* log best-effort */ }
      return res.status(400).json({ error: 'Nominal callback tidak cocok dengan tagihan lisensi' })
    }

    const sidecarId = String(body.paymentId || '').trim()
    if (sidecarId && row.channel === 'PAYGATEME') {
      db.prepare('UPDATE license_payments SET pay_ref = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sidecarId.slice(0, 200), paymentId)
    }
    const r = approveLicensePaymentRow(paymentId, 'paygateme', row.amount_total || undefined)
    if (!r.ok) return res.status(400).json({ error: 'Lisensi tidak bisa diaktifkan dari callback ini' })
    res.json({ ok: true, periodEnd: r.periodEnd })
  } catch (error) {
    console.error('PayGateMe callback error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Admin ───────────────────────────────────────────────────────────────────

router.get('/admin/payments', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare(
      `SELECT lp.*, u.email, u.name, u.role, u.plan
         FROM license_payments lp JOIN users u ON u.id = lp.user_id
        ORDER BY CASE lp.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, lp.id DESC
        LIMIT 200`,
    ).all() as Array<LicensePaymentRow & { email: string; name: string; role: string; plan: string }>
    res.json({
      ok: true,
      fee: getLicenseFee(),
      guardEnabled: isLicenseGuardEnabled(),
      paygateme: paygatemeAvailability(),
      lifetimeFee: getLifetimeFee(),
      paygatemeEnabledSetting: isPaygatemeEnabledSetting(),
      paygatemeStaticConfigured: !!getPaygatemeStaticQris(),
      payments: rows.map((r) => ({ ...paymentPayload(r), userId: r.user_id, email: r.email, name: r.name, role: r.role, plan: r.plan })),
    })
  } catch (error) {
    console.error('Admin license payments error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/admin/payments/:id/approve', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const r = approveLicensePaymentRow(String(req.params.id), 'manual-admin')
    if (!r.ok) return res.status(400).json({ error: r.reason === 'sudah_approve' ? 'Pembayaran sudah disetujui sebelumnya' : 'Pembayaran tidak bisa disetujui' })
    res.json({ ok: true, message: `Lisensi ${r.name} aktif sampai ${r.periodEnd}.`, periodEnd: r.periodEnd })
  } catch (error) {
    console.error('Admin license approve error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/admin/payments/:id/reject', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const note = String((req.body as any)?.admin_note || '').slice(0, 500)
    const r = rejectLicensePaymentRow(String(req.params.id), note, 'manual-admin')
    if (!r.ok) return res.status(400).json({ error: 'Pembayaran tidak bisa ditolak (sudah diproses)' })
    res.json({ ok: true, message: 'Pembayaran lisensi ditolak.' })
  } catch (error) {
    console.error('Admin license reject error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ── Upgrade Lifetime manual (pilihan admin, bayar manual ke admin) ─────────
// Bukan self-service: tidak ada endpoint member untuk ini. Admin mencari
// member MONTHLY_LICENSE, memastikan pembayaran manual sudah diterima, lalu
// approve di sini — status berubah permanen menjadi LIFETIME.

router.get('/admin/lifetime/candidates', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const q = String((req.query as any)?.q || '')
    res.json({ ok: true, fee: getLifetimeFee(), candidates: listLifetimeCandidates(q) })
  } catch (error) {
    console.error('Admin lifetime candidates error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/admin/lifetime/approve', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const body = (req.body || {}) as { userId?: unknown; amount?: unknown; note?: unknown }
    const amount = body.amount !== undefined ? Number(body.amount) : undefined
    if (amount !== undefined && (!Number.isFinite(amount) || amount <= 0)) {
      return res.status(400).json({ error: 'Nominal lifetime tidak valid' })
    }
    const r = approveLifetimeUpgrade(Number(body.userId), req.user!.id, {
      amount,
      note: String(body.note || ''),
    })
    if (!r.ok) {
      const pesan: Record<string, string> = {
        id_tidak_valid: 'User tidak valid',
        tidak_ditemukan: 'User tidak ditemukan',
        admin_dikecualikan: 'Akun admin tidak perlu lifetime',
        bukan_monthly_license: 'User ini bukan member lisensi bulanan (existing/admin tidak bisa diupgrade dari sini)',
        sudah_lifetime: 'User ini sudah lifetime',
      }
      return res.status(400).json({ error: pesan[r.reason || ''] || 'Upgrade lifetime gagal' })
    }
    res.json({ ok: true, message: `Lifetime ${r.name} aktif permanen (Rp ${r.amount?.toLocaleString('id-ID')}).`, userId: r.userId, amount: r.amount })
  } catch (error) {
    console.error('Admin lifetime approve error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.post('/admin/settings', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const body = (req.body || {}) as { fee?: unknown; lifetimeFee?: unknown; guardEnabled?: unknown; paygatemeEnabled?: unknown; paygatemeStaticQris?: unknown }
    if (body.fee !== undefined) {
      const fee = Number(body.fee)
      if (!Number.isFinite(fee) || fee <= 0 || fee > 10000000) return res.status(400).json({ error: 'Harga lisensi tidak valid' })
      setLicenseFee(fee)
    }
    if (body.lifetimeFee !== undefined) {
      const lifetimeFee = Number(body.lifetimeFee)
      if (!Number.isFinite(lifetimeFee) || lifetimeFee <= 0 || lifetimeFee > 100000000) return res.status(400).json({ error: 'Harga lifetime tidak valid' })
      setLifetimeFee(lifetimeFee)
    }
    if (body.guardEnabled !== undefined) {
      setLicenseGuardEnabled(body.guardEnabled === true || body.guardEnabled === '1')
    }
    if (body.paygatemeStaticQris !== undefined) {
      const staticQris = String(body.paygatemeStaticQris || '').trim()
      if (staticQris) {
        const problem = validateStaticQris(staticQris)
        if (problem) return res.status(400).json({ error: `QRIS statis ditolak: ${problem}` })
      }
      setPaygatemeStaticQris(staticQris)
    }
    if (body.paygatemeEnabled !== undefined) {
      setPaygatemeEnabled(body.paygatemeEnabled === true || body.paygatemeEnabled === '1')
    }
    res.json({
      ok: true,
      fee: getLicenseFee(),
      lifetimeFee: getLifetimeFee(),
      guardEnabled: isLicenseGuardEnabled(),
      paygateme: paygatemeAvailability(),
      paygatemeEnabledSetting: isPaygatemeEnabledSetting(),
      paygatemeStaticConfigured: !!getPaygatemeStaticQris(),
    })
  } catch (error) {
    console.error('Admin license settings error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

function formatRp(value: number): string {
  return `Rp ${value.toLocaleString('id-ID')}`
}

export default router
