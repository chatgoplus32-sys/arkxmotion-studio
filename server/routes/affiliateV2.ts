// ─── Affiliate Automation V2 (Fase 1 Paket 1–2, Fase 2 Paket 1) ─────────
// Route V2 yang terisolasi di balik flag. Selama AFFILIATE_V2_ENABLED mati,
// seluruh /api/affiliate-v2 menjawab 503 SEBELUM auth dan sebelum potong
// saldo apa pun, meniru gerbang AFFILIATE_AUTOMATION_DISABLED di
// affiliateAuto.ts. Paket 2 menambah endpoint Product Truth Sheet dan
// Fase 2 Paket 1 endpoint campaign/batch di belakang gerbang yang sama;
// generate belum dibuka dan harga belum ditetapkan, jadi belum ada charge nyata.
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
import {
  AffiliateV2CampaignBatchError,
  ambilBatchV2,
  ambilCampaignV2,
  batalkanBatchV2,
  batalkanJobV2,
  buatCampaignV2,
  daftarBatchV2,
  daftarCampaignV2,
  rekonsiliasiBatchV2,
  submitBatchV2,
  ubahCampaignV2,
} from '../lib/affiliateV2CampaignBatch.js'
import {
  AffiliateV2PilotError,
  batalkanSisaBatchSesudahPilotGagalAffiliateV2,
  buatPratinjauKarakterAffiliateV2,
  lanjutkanBatchSesudahPilotGagalAffiliateV2,
  setujuiPratinjauKarakterAffiliateV2,
  tolakPratinjauKarakterAffiliateV2,
} from '../lib/affiliateV2Pilot.js'
import { ringkasanEkonomiRetryAffiliateV2 } from '../lib/affiliateV2Retry.js'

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
  if (err instanceof AffiliateV2PilotError) {
    return res.status(err.status).json({ ok: false, error: err.message, code: err.code })
  }
  if (err instanceof AffiliateV2CampaignBatchError) {
    return res.status(err.status).json({
      ok: false,
      error: err.message,
      code: err.code,
      suggestion: err.suggestion,
      fields: err.fields,
      failures: err.failures,
    })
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

// ─── Campaign dan batch (Fase 2 Paket 1, tanpa generate) ─────────────────
router.post('/campaign', (req: AuthRequest, res) => {
  try {
    const campaign = buatCampaignV2(req.user!.id, req.body ?? {})
    return res.status(201).json({ ok: true, campaign })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.get('/campaign', (req: AuthRequest, res) => {
  try {
    return res.json({ ok: true, campaigns: daftarCampaignV2(req.user!.id) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.get('/campaign/:campaignId', (req: AuthRequest, res) => {
  try {
    return res.json({ ok: true, campaign: ambilCampaignV2(req.user!.id, req.params.campaignId) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.patch('/campaign/:campaignId', (req: AuthRequest, res) => {
  try {
    const campaign = ubahCampaignV2(req.user!.id, req.params.campaignId, req.body ?? {})
    return res.json({ ok: true, campaign })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/campaign/:campaignId/batch', (req: AuthRequest, res) => {
  try {
    const detail = submitBatchV2(req.user!.id, req.params.campaignId, req.body ?? {})
    return res.status(detail.created ? 201 : 200).json({ ok: true, ...detail })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.get('/campaign/:campaignId/batch', (req: AuthRequest, res) => {
  try {
    return res.json({ ok: true, batches: daftarBatchV2(req.user!.id, req.params.campaignId) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.get('/batch/:batchId', (req: AuthRequest, res) => {
  try {
    return res.json({ ok: true, ...ambilBatchV2(req.user!.id, req.params.batchId) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.get('/batch/:batchId/billing', (req: AuthRequest, res) => {
  try {
    return res.json({ ok: true, billing: rekonsiliasiBatchV2(req.user!.id, req.params.batchId) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/batch/:batchId/cancel', (req: AuthRequest, res) => {
  try {
    return res.json({ ok: true, ...batalkanBatchV2(req.user!.id, req.params.batchId) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/job/:jobId/cancel', (req: AuthRequest, res) => {
  try {
    return res.json({ ok: true, job: batalkanJobV2(req.user!.id, req.params.jobId) })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})


// ─── Pratinjau karakter dan pilot (Fase 2 Paket 6) ────────────────────────
// Pembuatan pratinjau AI belum disambungkan adaptornya: route menjawab
// jujur 503 dari layanan, bukan gambar karangan. Persetujuan/penolakan
// dan keputusan pilot bekerja di belakang gerbang flag yang sama.
router.post('/campaign/:campaignId/character-preview', async (req: AuthRequest, res) => {
  try {
    const campaign = await buatPratinjauKarakterAffiliateV2(
      req.user!.id,
      Number(req.params.campaignId),
    )
    return res.json({ ok: true, campaign })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/campaign/:campaignId/character-preview/approve', (req: AuthRequest, res) => {
  try {
    const campaign = setujuiPratinjauKarakterAffiliateV2(
      req.user!.id,
      Number(req.params.campaignId),
    )
    return res.json({ ok: true, campaign })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/campaign/:campaignId/character-preview/reject', (req: AuthRequest, res) => {
  try {
    const campaign = tolakPratinjauKarakterAffiliateV2(req.user!.id, Number(req.params.campaignId))
    return res.json({ ok: true, campaign })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/batch/:batchId/pilot/continue', (req: AuthRequest, res) => {
  try {
    const batch = lanjutkanBatchSesudahPilotGagalAffiliateV2(
      req.user!.id,
      Number(req.params.batchId),
    )
    return res.json({ ok: true, batch })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.post('/batch/:batchId/pilot/cancel', (req: AuthRequest, res) => {
  try {
    const batch = batalkanSisaBatchSesudahPilotGagalAffiliateV2(
      req.user!.id,
      Number(req.params.batchId),
    )
    return res.json({ ok: true, batch })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

router.get('/batch/:batchId/metrics', (req: AuthRequest, res) => {
  try {
    ambilBatchV2(req.user!.id, req.params.batchId)
    return res.json({
      ok: true,
      metrics: ringkasanEkonomiRetryAffiliateV2(req.user!.id, Number(req.params.batchId)),
    })
  } catch (err) {
    return tanganiGalat(res, err)
  }
})

export default router
