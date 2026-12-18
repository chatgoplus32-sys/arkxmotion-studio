import { Router, Request, Response } from 'express'
import crypto from 'node:crypto'
import { pollVelianpayPayments } from '../lib/velianpay.js'

/**
 * Webhook VelianPay (dashboard → URL publik ini).
 *
 * Payload tidak kita percaya mentah-mentah: setiap hit webhook yang
 * SIGNATURNYA VALID memicu satu siklus poll API VelianPay, dan hanya status
 * yang DITENDANG API-lah yang mengubah baris top-up — jadi pemalsuan body
 * tidak bisa mengkreditkan saldo.
 *
 * Verifikasi: header signature (`X-VelianPay-Signature`, atau varian
 * PayGateMe `X-PayGateMe-Signature`/`X-Signature`) = HMAC-SHA256 (hex,
 * awalan `sha256=` diterima) dari BODY MENTAH memakai
 * `PAYGATEME_WEBHOOK_SECRET` atau `VELIANPAY_WEBHOOK_SECRET` (BUKAN API
 * key), dibandingkan dengan `crypto.timingSafeEqual`. Route ini di-mount
 * dengan `express.raw` SEBELUM `express.json()` supaya body mentah tidak
 * dipotong (lihat server/index.ts).
 *
 * Catatan gateway utama PayGateMe: pembuatan payment TIDAK mengirim
 * callback_url (kontraknya tidak terdokumentasi di repo), jadi webhook
 * hanya jalan bila owner mengonfigurasi URL + secret ini di dashboard
 * PayGateMe. Jalur utama auto-approve tetap polling status tiap 5 detik;
 * webhook yang valid hanya mempercepatnya untuk order yang disebut payload.
 */
const router = Router()

function signatureValid(raw: Buffer, headers: Record<string, string | string[] | undefined>): boolean {
  const secret = (process.env.PAYGATEME_WEBHOOK_SECRET || process.env.VELIANPAY_WEBHOOK_SECRET || '').trim()
  const header = headers['x-velianpay-signature'] || headers['x-paygateme-signature'] || headers['x-signature']
  const sig = Array.isArray(header) ? header[0] : header
  if (!secret || !sig) return false
  const bersih = String(sig).trim().replace(/^sha256=/i, '').toLowerCase()
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(bersih, 'utf8')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

/** Reference order dari payload (hanya untuk memilih baris yang di-poll;
 *  status lunas tetap dibaca dari API gateway, bukan dari payload). */
function referenceDariPayload(raw: Buffer): string | undefined {
  try {
    const j = JSON.parse(raw.toString('utf8'))
    const d = j?.data?.payment || j?.data?.order || j?.data || j?.payment || j
    const ref = d?.reference || d?.order_id || d?.metadata?.order_id || j?.reference || j?.order_id
    const s = String(ref || '').trim()
    return s && s.length <= 200 ? s : undefined
  } catch {
    return undefined
  }
}

router.post('/', async (req: Request, res: Response) => {
  // express.raw({ type: '*/*' }) → req.body adalah Buffer body mentah.
  const raw: Buffer = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.from(typeof req.body === 'string' ? req.body : '')

  if (!signatureValid(raw, req.headers)) {
    // Tanpa log ini, webhook yang ditolak (secret beda / header beda) tidak
    // terlihat sama sekali padahal pembayaran member bergantung padanya.
    console.warn('[velianpay-webhook] signature tidak valid — event diabaikan (cek PAYGATEME_WEBHOOK_SECRET/VELIANPAY_WEBHOOK_SECRET & header signature)')
    return res.status(401).json({ ok: false, error: 'Signature tidak valid' })
  }

  try {
    // Jangan log payload mentah pembayaran; cukup ukuran body untuk jejak debug.
    console.log(`[velianpay-webhook] event diterima (${raw.length} byte), memicu poll pembayaran`)
    const orderId = referenceDariPayload(raw)
    // Poll terarah untuk order di payload (tidak menunggu antrean 25 baris),
    // lalu siklus umum untuk baris pending lain.
    const targeted = orderId ? await pollVelianpayPayments({ orderId }) : null
    const result = await pollVelianpayPayments()
    if (targeted) result.paid += targeted.paid
    res.json({ ok: true, poll: result })
  } catch (error) {
    console.warn('[velianpay-webhook] gagal:', error)
    res.status(200).json({ ok: true, error: 'poll gagal, akan dicoba di siklus berikutnya' })
  }
})

export default router
