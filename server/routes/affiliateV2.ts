// ─── Affiliate Automation V2 (Fase 1 Paket 1–2, 28 Des 2026) ────────────
// Route V2 yang terisolasi di balik flag. Selama AFFILIATE_V2_ENABLED mati,
// seluruh /api/affiliate-v2 menjawab 503 SEBELUM auth dan sebelum potong
// saldo apa pun, meniru gerbang AFFILIATE_AUTOMATION_DISABLED di
// affiliateAuto.ts. Paket 2 menambah endpoint Product Truth Sheet di belakang
// gerbang yang sama; generate belum ada.
import { Router, type Response } from 'express'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'
import { requirePro } from '../middleware/requirePro.js'
import { AFFILIATE_V2_ENABLED, AFFILIATE_V2_STYLE_FLAGS } from '../lib/featureFlags.js'
import {
  AffiliateV2TruthSheetError,
  confirmAffiliateV2Price,
  confirmAffiliateV2TruthSheet,
  createAffiliateV2TruthSheet,
  getAffiliateV2TruthSheet,
  importAffiliateV2TruthSheet,
  serializeAffiliateV2TruthSheet,
  updateAffiliateV2TruthSheet,
} from '../lib/affiliateV2TruthSheet.js'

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

function tanganiGalat(res: Response, err: unknown) {
  if (err instanceof AffiliateV2TruthSheetError) {
    return res.status(err.status).json({ ok: false, error: err.message, code: err.code, fields: err.fields })
  }
  return res.status(500).json({ ok: false, error: 'Terjadi kesalahan di server.', code: 'INTERNAL_ERROR' })
}

// ─── Product Truth Sheet (Paket 2) ───────────────────────────────────────
router.post('/truth-sheet', (req: AuthRequest, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const sheet =
      body.import_product_id !== undefined
        ? importAffiliateV2TruthSheet(req.user!.id, body.campaign_id, body.import_product_id, body.platform as string)
        : createAffiliateV2TruthSheet(req.user!.id, body)
    return res.status(201).json({ ok: true, truth_sheet: serializeAffiliateV2TruthSheet(sheet) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.get('/truth-sheet/:campaignId', (req: AuthRequest, res) => {
  try {
    const sheet = getAffiliateV2TruthSheet(req.user!.id, req.params.campaignId)
    return res.json({ ok: true, truth_sheet: serializeAffiliateV2TruthSheet(sheet) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.put('/truth-sheet/:campaignId', (req: AuthRequest, res) => {
  try {
    const sheet = updateAffiliateV2TruthSheet(req.user!.id, req.params.campaignId, req.body ?? {})
    return res.json({ ok: true, truth_sheet: serializeAffiliateV2TruthSheet(sheet) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/truth-sheet/:campaignId/confirm', (req: AuthRequest, res) => {
  try {
    const sheet = confirmAffiliateV2TruthSheet(req.user!.id, req.params.campaignId, req.body ?? {})
    return res.json({ ok: true, truth_sheet: serializeAffiliateV2TruthSheet(sheet) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/truth-sheet/:campaignId/confirm-price', (req: AuthRequest, res) => {
  try {
    const sheet = confirmAffiliateV2Price(req.user!.id, req.params.campaignId, req.body ?? {})
    return res.json({ ok: true, truth_sheet: serializeAffiliateV2TruthSheet(sheet) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

export default router
