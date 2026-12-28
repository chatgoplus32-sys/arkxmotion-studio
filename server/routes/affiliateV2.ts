// ─── Affiliate Automation V2 (Fase 1 Paket 1, 28 Des 2026) ───────────────
// Kerangka route V2 yang terisolasi di balik flag. Selama
// AFFILIATE_V2_ENABLED mati, seluruh /api/affiliate-v2 menjawab 503 SEBELUM
// auth dan sebelum potong saldo apa pun, meniru gerbang
// AFFILIATE_AUTOMATION_DISABLED di affiliateAuto.ts. Endpoint produk,
// campaign, dan generate belum ada di paket ini; /status hanya membuktikan
// jalur hidup saat flag menyala di lingkungan uji.
import { Router } from 'express'
import { authenticateToken } from '../middleware/auth.js'
import { requirePro } from '../middleware/requirePro.js'
import { AFFILIATE_V2_ENABLED, AFFILIATE_V2_STYLE_FLAGS } from '../lib/featureFlags.js'

const router = Router()

// Gerbang V2: tertutup sebelum auth dan sebelum potong saldo apa pun.
router.use((_req, res, next) => {
  if (AFFILIATE_V2_ENABLED) return next()
  return res.status(503).json({
    ok: false,
    error: 'Affiliate Automation V2 belum dibuka.',
    code: 'AFFILIATE_V2_DISABLED',
  })
})
router.use(authenticateToken, requirePro('Affiliate Automation V2'))

router.get('/status', (_req, res) => {
  res.json({ ok: true, enabled: true, styles: AFFILIATE_V2_STYLE_FLAGS })
})

export default router
