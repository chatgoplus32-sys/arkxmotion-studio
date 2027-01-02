// ─── Webhook QRISGate (payment.paid / expired / cancelled) ─────────────────
// Dipasang dengan express.raw SEBELUM parser JSON global (lihat index.ts):
// verifikasi HMAC-SHA256 memakai byte mentah persis seperti yang ditandatangani
// QRISGate — body hasil re-serialisasi JSON tidak akan pernah cocok.
// Semua penolakan di sini tercatat + alert admin (ter-throttle) lewat
// catatPenolakanWebhookQrisgate — pembayaran tidak boleh buta.
import { Router, Request, Response } from 'express'
import {
  catatPenolakanWebhookQrisgate,
  processQrisgateEvent,
  qrisgateWebhookSecret,
  verifyQrisgateSignature,
} from '../lib/qrisgate.js'

const router = Router()

router.post('/', (req: Request, res: Response) => {
  if (!qrisgateWebhookSecret()) {
    catatPenolakanWebhookQrisgate(
      'webhook_not_configured',
      'Webhook QRISGate masuk tetapi QRISGATE_WEBHOOK_SECRET belum dikonfigurasi di server — webhook ditolak 503',
    )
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
    catatPenolakanWebhookQrisgate(
      'webhook_signature_invalid',
      'Webhook QRISGate ditolak: signature tidak valid atau timestamp basi (di luar jendela ±300 detik)',
    )
    return res.status(401).json({ ok: false, error: 'Invalid signature' })
  }
  let payload: any
  try {
    payload = JSON.parse(raw.toString('utf8'))
  } catch {
    catatPenolakanWebhookQrisgate(
      'webhook_invalid_json',
      'Webhook QRISGate signature valid tetapi body bukan JSON valid — ditolak 400',
    )
    return res.status(400).json({ ok: false, error: 'Body bukan JSON valid' })
  }
  let hasil
  try {
    hasil = processQrisgateEvent(payload)
  } catch (e: any) {
    console.error('[qrisgate-webhook] proses gagal:', e)
    catatPenolakanWebhookQrisgate(
      'webhook_process_error',
      `Webhook QRISGate ${String(payload?.event || '-')} order ${String(payload?.external_order_id || '-')} gagal diproses: ${String(e?.message || e).slice(0, 200)} — QRISGate diminta retry`,
    )
    return res.status(500).json({ ok: false, error: 'retry' })
  }
  console.info(`[qrisgate-webhook] ${String(payload?.event || '-')} ${String(payload?.external_order_id || '-')} → ${hasil.reason}`)
  if (hasil.retryable) {
    // Biarkan QRISGate me-retry pengiriman ini.
    return res.status(500).json({ ok: false, error: 'retry' })
  }
  res.json({ received: true })
})

export default router
