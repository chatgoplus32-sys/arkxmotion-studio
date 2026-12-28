// Aktivitas generate milik member sendiri. Session yang menangani job tidak
// pernah ditampilkan di sini.
import crypto from 'node:crypto'
import { Router, type Response } from 'express'
import { authenticateToken, type AuthRequest } from '../middleware/auth.js'
import { cancelQueued, enqueue, getJob, listByUser, QueueLimitError } from '../lib/nexabotGlobalQueue.js'
import { orchestratorEnabled } from '../lib/nexabotOrchestratorWorker.js'
import { walletUserIdFor } from '../lib/effectiveWallet.js'
import { isAdminUser, nexabotExpectedModels, nexabotOrchestratorModelAllowed } from '../lib/nexabotChargeTicket.js'
import { validateNexabotSubmitParams } from '../../shared/relayParamBinding.js'
import { ticketModelMatches } from '../lib/providerChargeTicket.js'
import db from '../db.js'
import { isOmniR2vPayload } from '../../shared/nexabotOmniR2v.js'
import { siapkanPayloadOmniR2v } from '../lib/nexabotOmniR2vTrim.js'
import { validateOmniFlashPayload } from '../lib/arkxNexabot.js'
import { daftarPremiumBetaJobs, premiumBetaModeLabel } from '../lib/premiumBetaJobs.js'

const router = Router()

/**
 * Payload estafet Omni Flash 1.2: penanda `model: 'omni_flash'` dari UI
 * jalur server. Payload seperti ini wajib lolos validator Omni Flash yang
 * sama dengan jalur cookie yang sudah terbukti, lalu disimpan dalam bentuk
 * tervalidasi (marker dipertahankan supaya router tahu ini cookie-only).
 */
function isOmniFlashEstafetPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const model = (payload as Record<string, unknown>).model
  return typeof model === 'string' && model.trim().toLowerCase() === 'omni_flash'
}

function activityView(job: ReturnType<typeof listByUser>[number]) {
  // Posisi antrean jujur untuk member: peringkat menurut urutan claim
  // yang sama dengan dispatcher (prioritas, lalu member job aktif paling
  // sedikit, lalu FIFO), bukan sekadar urutan masuk — job member yang
  // baru datang memang bisa mendahului job ke-5 member lain.
  let queuePosition: number | null = null
  if (job.queueStatus === 'QUEUED') {
    const aktif = (userId: number) => Number((db.prepare(
      `SELECT COUNT(*) AS c FROM nexabot_global_job
       WHERE user_id = ? AND queue_status IN ('ASSIGNED','SUBMITTING','PROCESSING') AND upstream_done_at IS NULL`,
    ).get(userId) as { c: number }).c || 0)
    const row = db.prepare(
      `SELECT COUNT(*) AS c FROM nexabot_global_job q
       WHERE q.queue_status = 'QUEUED' AND q.id != ?
         AND (
           q.priority > ?
           OR (q.priority = ? AND (
             (SELECT COUNT(*) FROM nexabot_global_job a
              WHERE a.user_id = q.user_id
                AND a.queue_status IN ('ASSIGNED','SUBMITTING','PROCESSING') AND a.upstream_done_at IS NULL) < ?
             OR (
               (SELECT COUNT(*) FROM nexabot_global_job a
                WHERE a.user_id = q.user_id
                  AND a.queue_status IN ('ASSIGNED','SUBMITTING','PROCESSING') AND a.upstream_done_at IS NULL) = ?
               AND (q.created_at < ? OR (q.created_at = ? AND q.id < ?))
             )
           ))
         )`,
    ).get(job.id, job.priority, job.priority, aktif(job.userId), aktif(job.userId), job.createdAt, job.createdAt, job.id) as { c: number }
    queuePosition = Number(row?.c || 0) + 1
  }
  return {
    queuePosition,
    id: job.id,
    model: job.model,
    queueStatus: job.queueStatus,
    finalizing: job.queueStatus === 'PROCESSING' && job.upstreamDoneAt != null,
    resultUrl: job.resultUrl,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    upstreamDoneAt: job.upstreamDoneAt,
    completedAt: job.completedAt,
    // Timing per tahap supaya lambat langsung ketahuan tahapnya:
    // antre (created->started), render provider (started->upstreamDone),
    // finalisasi unduh/bersih/simpan (upstreamDone->completed).
    timings: {
      queueMs: job.startedAt ? job.startedAt - job.createdAt : null,
      renderMs: job.startedAt && job.upstreamDoneAt ? job.upstreamDoneAt - job.startedAt : null,
      finalizeMs: job.upstreamDoneAt && job.completedAt ? job.completedAt - job.upstreamDoneAt : null,
      totalMs: job.completedAt ? job.completedAt - job.createdAt : null,
    },
  }
}

/** Publik: halaman memakai ini untuk memilih jalur orchestrator atau relay lama. */
router.get('/capabilities', (_req, res: Response) => {
  res.json({ orchestrator: orchestratorEnabled() })
})

router.get('/', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
    // Job Premium Beta jalur API key resmi tidak masuk antrean global;
    // gabungkan jejak servernya supaya Riwayat Generate + Hasil Saya
    // (keduanya membaca endpoint ini) memuatnya, admin+member sama.
    // Id digeser jauh dari id antrean supaya tidak tabrakan kunci UI.
    const betaJobs = daftarPremiumBetaJobs(req.user.id).map((j) => ({
      queuePosition: null,
      id: 900_000_000 + j.id,
      model: `${j.label || j.model} Beta · ${premiumBetaModeLabel(j.mode)}`,
      queueStatus: j.status,
      finalizing: false,
      resultUrl: j.resultUrl,
      errorMessage: j.errorMessage,
      createdAt: j.createdAt,
      startedAt: j.createdAt,
      upstreamDoneAt: j.completedAt,
      completedAt: j.completedAt,
      timings: { queueMs: 0, renderMs: null, finalizeMs: null, totalMs: j.completedAt ? j.completedAt - j.createdAt : null },
    }))
    const jobs = [...listByUser(req.user.id).map(activityView), ...betaJobs]
      .sort((a, b) => b.createdAt - a.createdAt)
    res.json({ jobs })
  } catch (error: any) {
    console.error('[nexabot-activity]', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/**
 * Jalur Generate baru (fire-and-forget): member mengirim permintaan, server
 * mengantrekannya, dan dispatcher yang memilih session. Relay lama tetap
 * dipakai halaman yang belum dipindah dan kredensial pribadi member.
 */
router.post('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
    if (!orchestratorEnabled()) {
      return res.status(503).json({ error: 'Orkestrator multi-session belum aktif. Gunakan alur generate biasa.' })
    }
    const model = String(req.body?.model || '').trim().slice(0, 80)
    let payload = req.body?.payload
    if (!model || payload === undefined || payload === null) {
      return res.status(400).json({ error: 'model dan payload wajib diisi' })
    }
    // Whitelist model/mode orchestrator: payload tidak boleh menyelinapkan
    // mode upstream lain di balik model job (binding tiket di dispatch).
    if (!nexabotOrchestratorModelAllowed(model, payload)) {
      return res.status(400).json({ error: 'Model/mode generate tidak valid untuk antrean server.' })
    }
    // Estafet Omni Flash 1.2: validasi final di server sebelum masuk
    // antrean. Payload yang tersimpan adalah hasil validator (rasio/resolusi
    // ternormalisasi), bukan kiriman klien mentah.
    const estafetOmniFlash = isOmniFlashEstafetPayload(payload)
    if (estafetOmniFlash) {
      const divalidasi = validateOmniFlashPayload(payload)
      if (!divalidasi.ok) return res.status(400).json({ error: (divalidasi as { error: string }).error })
      payload = { ...divalidasi.payload, model: 'omni_flash' }
    }
    // Binding durasi/resolusi tarif rata yang sama dengan relay /submit:
    // job antrean selalu memakai session server, jadi parameter di luar
    // katalog UI ditolak sebelum masuk antrean. Model gambar dikecualikan
    // (resolution-nya enum K, bukan 720/1080 video).
    if (!/^(nano_banana|gpt_image|mai_image)/i.test(model) && !isAdminUser(req.user.id)) {
      const salahParam = validateNexabotSubmitParams(payload)
      if (salahParam) return res.status(400).json({ error: salahParam })
    }
    // Video to Reference: kontrak stabil + video maks 10 detik dipotong
    // server sebelum masuk antrean (payload tersimpan sudah final).
    if (isOmniR2vPayload(payload)) {
      try {
        payload = await siapkanPayloadOmniR2v(payload)
        // Trim r2v membuang marker model; pasang lagi untuk estafet supaya
        // router tetap tahu job ini cookie-only.
        if (estafetOmniFlash) payload = { ...payload, model: 'omni_flash' }
      } catch (e: any) {
        return res.status(400).json({ error: e?.message || 'Payload Video to Reference tidak valid.' })
      }
    }

    const userId = req.user.id
    // Halaman member sudah memotong saldo dan memegang usage_id. Server hanya
    // me-reserve tiket itu saat dispatch (tidak memotong dua kali). Tiket harus
    // milik wallet user pemanggil.
    const chargeUsageId = Number(req.body?.chargeUsageId) || 0
    if (chargeUsageId) {
      const owned = db.prepare("SELECT id, model FROM nexabot_usage WHERE id = ? AND user_id = ? AND status = 'used'")
        .get(chargeUsageId, walletUserIdFor(userId)) as { id: number; model: string | null } | undefined
      if (!owned) return res.status(400).json({ error: 'chargeUsageId tidak valid untuk akun ini' })
      if (!ticketModelMatches('nexabot', owned.model, nexabotExpectedModels(model, payload))) {
        return res.status(400).json({ error: 'Tiket pembayaran tidak sesuai model generate ini.' })
      }
    }
    // Kunci idempoten diturunkan SERVER dari isi permintaan: klik ganda tidak
    // membuat dua job, dan klien tidak bisa memakai kunci milik orang lain.
    const fingerprint = crypto.createHash('sha256')
      .update(JSON.stringify({ userId, model, payload }))
      .digest('hex').slice(0, 24)
    let key = `member-${userId}-${fingerprint}`
    let { jobId, created } = enqueue({ userId, model, payload, idempotencyKey: key, chargeUsageId: chargeUsageId || undefined })
    if (!created) {
      const prior = getJob(jobId)
      // Permintaan identik SETELAH job lama selesai = generate baru, bukan duplikat.
      if (prior && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(prior.queueStatus)) {
        key = `${key}-${Date.now()}`
        ;({ jobId, created } = enqueue({ userId, model, payload, idempotencyKey: key, chargeUsageId: chargeUsageId || undefined }))
      }
    }
    console.log(`[nexabot-activity] enqueue job #${jobId} user=${userId} role=${(req.user as any)?.role || '?'} model=${model} created=${created}`)
    return res.status(created ? 201 : 200).json({ ok: true, jobId, created })
  } catch (error: any) {
    if (error instanceof QueueLimitError) {
      // 429 hanya untuk batas antrean per member yang benar-benar penuh,
      // lengkap dengan Retry-After supaya klien tidak retry membabi buta.
      if (/^Batas \d+ job menunggu/.test(error.message)) res.setHeader('Retry-After', '30')
      return res.status(429).json({ error: error.message })
    }
    console.error('[nexabot-activity] enqueue', error?.message || error)
    return res.status(500).json({ error: 'Internal server error' })
  }
})

/** Pantau satu job milik sendiri (dipoll halaman Generate). */
router.get('/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
    const jobId = Number(req.params.id)
    if (!Number.isInteger(jobId) || jobId <= 0) return res.status(400).json({ error: 'id tidak valid' })
    const job = getJob(jobId)
    // 404 juga untuk job orang lain: jangan bocorkan keberadaannya.
    if (!job || job.userId !== req.user.id) return res.status(404).json({ error: 'Job tidak ditemukan' })
    res.json({ job: activityView(job) })
  } catch (error: any) {
    console.error('[nexabot-activity] detail', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

/** Batalkan job yang masih menunggu di antrean. */
router.post('/:id/cancel', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({ error: 'Access token required' })
    const jobId = Number(req.params.id)
    if (!Number.isInteger(jobId) || jobId <= 0) return res.status(400).json({ error: 'id tidak valid' })
    if (!cancelQueued(jobId, req.user.id)) {
      return res.status(404).json({ error: 'Job tidak ditemukan atau sudah diproses' })
    }
    res.json({ ok: true })
  } catch (error: any) {
    console.error('[nexabot-activity] cancel', error?.message || error)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
