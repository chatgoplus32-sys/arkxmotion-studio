// ─── Webhook QRISGate (payment.paid / expired / cancelled) ─────────────────
// Dipasang dengan express.raw SEBELUM parser JSON global (lihat index.ts):
// verifikasi HMAC-SHA256 memakai byte mentah persis seperti yang ditandatangani
// QRISGate — body hasil re-serialisasi JSON tidak akan pernah cocok.
import { Router, Request, Response } from 'express'
import {
  processQrisgateEvent,
  qrisgateWebhookSecret,
  verifyQrisgateSignature,
} from '../lib/qrisgate.js'

const router = Router()

router.post('/', (req: Request, res: Response) => {
  if (!qrisgateWebhookSecret()) {
    return res.status(503).json({ ok: false, error: 'Webhook QRISGate belum dikonfigurasi' })
  }
  const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''), 'utf8')
  const valid = verifyQrisgateSignature({
    rawBody: raw,
    signature: req.headers['x-qrisgate-signature'],
    timestamp: req.headers['x-qrisgate-timestamp'],
  })
  if (!valid) {
    console.warn('[qrisgate-webhook] signature tidak valid / timestamp basi — ditolak')
    return res.status(401).json({ ok: false, error: 'Invalid signature' })
  }
  let payload: any
  try {
    payload = JSON.parse(raw.toString('utf8'))
  } catch {
    return res.status(400).json({ ok: false, error: 'Body bukan JSON valid' })
  }
  const hasil = processQrisgateEvent(payload)
  console.info(`[qrisgate-webhook] ${String(payload?.event || '-')} ${String(payload?.external_order_id || '-')} → ${hasil.reason}`)
  if (hasil.retryable) {
    // Biarkan QRISGate me-retry pengiriman ini.
    return res.status(500).json({ ok: false, error: 'retry' })
  }
  res.json({ received: true })
})

export default router
