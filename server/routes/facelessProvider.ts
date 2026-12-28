// ─── Pilihan provider Video Faceless & Motion Grafis ───────────────────────
// Muller tetap jalur lama (/api/public/muller). Di sini:
// - Nexabot: API resmi YT Short yang sama dengan Shorts Studio
//   (naskah+voice over+gambar+musik+caption+render), Rp500 dari saldo Nxbot,
//   Admin tanpa potongan, refund terminal lewat worker shorts.
// - Gemini BYOK: API key pengguna sendiri (terenkripsi, tidak pernah tampil
//   utuh), pipeline server, tanpa potongan saldo ARKX.
import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { requirePro } from '../middleware/requirePro.js'
import { potongSaldoNexabotServer } from './nexabotWallet.js'
import { refundNexabotUsageId } from '../lib/nexabotPremium.js'
import { kickShortsJob, jumlahScene } from '../lib/shortsWorker.js'
import { isAdminUser } from '../lib/nexabotChargeTicket.js'
import { runsWorkers } from '../lib/processRole.js'
import {
  ambilKunciGemini, hapusKunciGemini, kickFacelessGeminiJob,
  simpanKunciGemini, statusKunciGemini,
} from '../lib/facelessGemini.js'
import {
  FACELESS_NEXABOT_HARGA, FACELESS_PROVIDERS, imageStyleNexabot,
  kunciGeminiValid, toneNexabot, validasiFacelessJob, voiceProvider,
} from '../../shared/facelessProvider.js'
import { SHORTS_DEFAULT_VOICE_ID } from '../../shared/shortsVoices.js'

const router = Router()
const LABEL = { faceless: 'Video Faceless', motion: 'Motion Grafis' } as const

router.get('/status', authenticateToken, requirePro('Video Faceless'), (req: AuthRequest, res: Response) => {
  res.json({
    providers: FACELESS_PROVIDERS,
    nexabot: { harga: FACELESS_NEXABOT_HARGA, adminGratis: true },
    gemini: { ...statusKunciGemini(req.user!.id), harga: 0 },
  })
})

router.put('/gemini-key', authenticateToken, requirePro('Video Faceless'), (req: AuthRequest, res: Response) => {
  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : ''
  if (!kunciGeminiValid(apiKey)) {
    return res.status(400).json({ error: 'API key Gemini tidak valid — tempel kunci utuh dari Google AI Studio' })
  }
  try {
    const hint = simpanKunciGemini(req.user!.id, apiKey)
    return res.json({ ok: true, tersimpan: true, hint })
  } catch {
    return res.status(500).json({ error: 'Kunci belum bisa disimpan — enkripsi server belum siap, hubungi admin' })
  }
})

router.delete('/gemini-key', authenticateToken, requirePro('Video Faceless'), (req: AuthRequest, res: Response) => {
  hapusKunciGemini(req.user!.id)
  res.json({ ok: true, tersimpan: false, hint: '' })
})

function publikGemini(row: any) {
  let script: any = null
  try { script = row.script_json ? JSON.parse(row.script_json) : null } catch { script = null }
  return {
    id: `g-${row.id}`,
    provider: 'gemini',
    service: row.service,
    status: row.status === 'done' ? 'completed' : row.status,
    stage: row.stage,
    progress: row.progress,
    lines: (script?.scenes || []).map((s: any) => s.narration),
    caption: script?.caption || '',
    hashtags: script?.hashtags || [],
    videoUrl: row.status === 'done' ? row.result_url : '',
    error: row.error || '',
    price: 0,
  }
}

function publikNexabot(row: any, service: string) {
  let input: any = {}
  try { input = JSON.parse(row.input_json || '{}') } catch { input = {} }
  return {
    id: `n-${row.id}`,
    provider: 'nexabot',
    service,
    status: row.status === 'done' ? 'completed' : row.status === 'queued' || row.status === 'running' ? 'processing' : row.status,
    stage: row.stage,
    progress: row.progress,
    lines: [],
    caption: '',
    hashtags: [],
    videoUrl: row.status === 'done' ? row.result_url : '',
    error: row.error || '',
    price: FACELESS_NEXABOT_HARGA,
    topic: input.topic || '',
  }
}

router.post('/jobs', authenticateToken, requirePro('Video Faceless'), (req: AuthRequest, res: Response) => {
  const cek = validasiFacelessJob(req.body)
  if (cek.ok === false) return res.status(400).json({ error: cek.error })
  const input = cek.input
  const userId = req.user!.id

  if (input.provider === 'gemini') {
    // Tanpa kunci ditolak SEBELUM job dibuat; tidak ada potongan apa pun.
    if (!ambilKunciGemini(userId)) {
      return res.status(400).json({ error: 'API key Gemini belum tersimpan — isi dulu di pilihan provider Gemini API saya' })
    }
    const aktif = db.prepare(
      "SELECT id FROM faceless_provider_job WHERE user_id = ? AND status IN ('queued','running') LIMIT 1",
    ).get(userId)
    if (aktif) return res.status(429).json({ error: 'Masih ada video Gemini yang diproses — tunggu selesai dulu' })
    const info = db.prepare(
      'INSERT INTO faceless_provider_job (user_id, service, provider, input_json) VALUES (?, ?, ?, ?)',
    ).run(userId, input.service, 'gemini', JSON.stringify(input))
    const id = Number(info.lastInsertRowid)
    if (runsWorkers()) kickFacelessGeminiJob(id)
    const row = db.prepare('SELECT * FROM faceless_provider_job WHERE id = ?').get(id)
    return res.status(201).json({ job: publikGemini(row), deducted: 0 })
  }

  // Nexabot lewat job YT Short yang sama dengan Shorts Studio.
  const aktif = db.prepare(
    "SELECT id FROM shorts_job WHERE user_id = ? AND status IN ('queued','running') LIMIT 1",
  ).get(userId)
  if (aktif) return res.status(429).json({ error: 'Masih ada video Nexabot/Shorts yang diproses — tunggu selesai dulu' })

  const admin = isAdminUser(userId)
  let usageId: number | null = null
  let deducted = 0
  let balance: number | null = null
  if (!admin) {
    const potong = potongSaldoNexabotServer(userId, 'yt_short', 'shorts')
    if (potong.ok === false) {
      return res.status(402).json({ error: potong.error, balance: potong.balance, required: potong.required })
    }
    usageId = potong.hasil.usageId
    deducted = potong.hasil.deducted
    balance = potong.hasil.balance
  }
  let jobId: number | null = null
  try {
    const info = db.prepare(
      'INSERT INTO shorts_job (user_id, input_json, usage_id) VALUES (?, ?, ?)',
    ).run(userId, JSON.stringify({
      topic: input.topic,
      seconds: input.duration,
      voiceId: voiceProvider(input.voice) || SHORTS_DEFAULT_VOICE_ID,
      language: 'id',
      tone: toneNexabot(input.jenis),
      source: 'topic',
      scriptText: '',
      scenes: jumlahScene(input.duration),
      imageStyle: input.service === 'motion' ? 'flat' : imageStyleNexabot(input.jenis),
      voiceSpeed: 1,
      subStyle: input.service === 'motion' ? 'bold' : 'karaoke',
      subPosition: input.service === 'motion' ? 'middle' : 'bottom',
      motion: 'auto',
      quality: 720,
      music: 'auto',
      transition: 'mix',
      visual: 'image',
      orientation: 'portrait',
      subColor: '#FFD400',
      musicVolume: 0.16,
      facelessService: input.service,
      facelessJenis: input.jenis,
    }), usageId)
    jobId = Number(info.lastInsertRowid)
    if (runsWorkers()) kickShortsJob(jobId)
    const row = db.prepare('SELECT * FROM shorts_job WHERE id = ?').get(jobId)
    return res.status(201).json({ job: publikNexabot(row, input.service), deducted, balance, admin })
  } catch (error) {
    console.error('[faceless-nexabot] buat job gagal sesudah potong:', error)
    if (jobId) {
      try { db.prepare("DELETE FROM shorts_job WHERE id = ? AND status = 'queued'").run(jobId) } catch { /* refund tetap */ }
    }
    if (usageId) {
      try { refundNexabotUsageId(usageId) } catch (e) { console.error('[faceless-nexabot] refund gagal:', e) }
    }
    return res.status(500).json({ error: `Gagal membuat ${LABEL[input.service]} Nexabot — saldo yang terpotong sudah dikembalikan.` })
  }
})

router.get('/jobs/:id', authenticateToken, requirePro('Video Faceless'), (req: AuthRequest, res: Response) => {
  const m = /^([gn])-(\d+)$/.exec(String(req.params.id || ''))
  if (!m) return res.status(400).json({ error: 'ID job tidak valid' })
  const id = Number(m[2])
  if (m[1] === 'g') {
    const row = db.prepare('SELECT * FROM faceless_provider_job WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
    if (!row) return res.status(404).json({ error: 'Job tidak ditemukan' })
    return res.json({ job: publikGemini(row) })
  }
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!row) return res.status(404).json({ error: 'Job tidak ditemukan' })
  let service = 'faceless'
  try { service = JSON.parse(row.input_json || '{}').facelessService || 'faceless' } catch { /* default */ }
  return res.json({ job: publikNexabot(row, service) })
})

export default router
