// ─── ARKX Shorts Studio: rute member ───────────────────────────────────────
// POST /jobs  → validasi → potong wallet ARKX Nxbot (Rp500, gratis Unlimited)
//               → catat job → worker server mengerjakan pipeline di latar.
// GET  /jobs/:id → progres/script/hasil (hanya pemiliknya).
// GET  /jobs/:id/download → file MP4 hasil.
// GET  /voices → daftar voice ElevenLabs dari ARKX Nxbot.
import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { potongSaldoNexabotServer } from './nexabotWallet.js'
import { kickShortsJob } from '../lib/shortsWorker.js'
import { listNexabotVoices } from '../lib/arkxNexabot.js'

const router = Router()

const DURASI = [15, 30, 45, 60] as const
const teks = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function publik(row: any) {
  let script: unknown = null
  try { script = row.script_json ? JSON.parse(row.script_json) : null } catch { script = null }
  return {
    id: row.id,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    input: (() => { try { return JSON.parse(row.input_json || '{}') } catch { return {} } })(),
    script,
    result_url: row.status === 'done' ? row.result_url : '',
    error: row.error || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

router.get('/voices', authenticateToken, async (_req: AuthRequest, res: Response) => {
  try {
    const voices = await listNexabotVoices()
    res.json({ voices: voices || [] })
  } catch {
    res.status(502).json({ error: 'Gagal mengambil daftar voice ARKX Nxbot' })
  }
})

router.get('/jobs', authenticateToken, (req: AuthRequest, res: Response) => {
  const rows = db.prepare('SELECT * FROM shorts_job WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(req.user!.id) as any[]
  res.json({ jobs: rows.map(publik) })
})

router.post('/jobs', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = req.user!.id
  const topic = teks(req.body?.topic, 600)
  const seconds = Number(req.body?.seconds)
  const voiceId = teks(req.body?.voiceId, 200)
  const language = teks(req.body?.language, 40) || 'Indonesia'
  const tone = teks(req.body?.tone, 40) || 'edukasi'
  if (topic.length < 3) return res.status(400).json({ error: 'Tulis ide/topik short minimal 3 karakter' })
  if (!DURASI.includes(seconds as any)) return res.status(400).json({ error: 'Durasi harus 15, 30, 45, atau 60 detik' })
  if (!voiceId) return res.status(400).json({ error: 'Pilih voice ElevenLabs dulu' })

  const aktif = db.prepare("SELECT id FROM shorts_job WHERE user_id = ? AND status IN ('queued','running') LIMIT 1").get(userId)
  if (aktif) return res.status(429).json({ error: 'Masih ada short yang sedang diproses — tunggu selesai dulu' })

  const potong = potongSaldoNexabotServer(userId, 'yt_short', 'shorts')
  if (potong.ok === false) {
    return res.status(402).json({
      error: potong.error,
      balance: potong.balance,
      required: potong.required,
      packages: potong.packages,
    })
  }

  const info = db.prepare(
    'INSERT INTO shorts_job (user_id, input_json, usage_id) VALUES (?, ?, ?)',
  ).run(userId, JSON.stringify({ topic, seconds, voiceId, language, tone }), potong.hasil.usageId)
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ?').get(Number(info.lastInsertRowid))
  kickShortsJob(Number(info.lastInsertRowid))
  res.status(201).json({
    job: publik(row),
    balance: potong.hasil.balance,
    deducted: potong.hasil.deducted,
    unlimited: potong.hasil.unlimited,
  })
})

router.get('/jobs/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID tidak valid' })
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!row) return res.status(404).json({ error: 'Short tidak ditemukan' })
  res.json({ job: publik(row) })
})

router.get('/jobs/:id/download', authenticateToken, (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID tidak valid' })
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!row) return res.status(404).json({ error: 'Short tidak ditemukan' })
  if (row.status !== 'done' || !row.result_url) return res.status(409).json({ error: 'Short belum selesai' })
  res.redirect(row.result_url)
})

export default router
