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
import { isAdminUser } from '../lib/nexabotChargeTicket.js'

const router = Router()

const DURASI = [15, 30, 45, 60] as const
/**
 * Shorts Studio HIDUP lewat API resmi YT Short NexaBot (dirilis operator —
 * sebelumnya ditahan menunggu API ini, 10 Des 2026). Tetap bisa dimatikan
 * darurat dengan SHORTS_ENABLED=false di .env tanpa deploy.
 */
const SHORTS_ENABLED = process.env.SHORTS_ENABLED !== 'false'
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
  if (!SHORTS_ENABLED) {
    return res.status(503).json({ error: 'Shorts Studio sedang nonaktif di server' })
  }
  const userId = req.user!.id
  const topic = teks(req.body?.topic, 600)
  const seconds = Number(req.body?.seconds)
  const voiceId = teks(req.body?.voiceId, 200)
  const language = teks(req.body?.language, 40) || 'Indonesia'
  const tone = teks(req.body?.tone, 40) || 'edukasi'
  const source = req.body?.source === 'script' ? 'script' : 'topic'
  const scriptText = teks(req.body?.scriptText, 4000)
  if (source === 'topic' && topic.length < 3) return res.status(400).json({ error: 'Tulis ide/topik short minimal 3 karakter' })
  if (source === 'script') {
    // Kontrak API resmi: script minimal 8 kata, ~2,3-2,5 kata/detik.
    const jumlahKata = scriptText.split(/\s+/).filter(Boolean).length
    if (jumlahKata < 8) return res.status(400).json({ error: 'Script sendiri minimal 8 kata' })
    if (DURASI.includes(seconds as any) && jumlahKata > seconds * 4) {
      return res.status(400).json({ error: `Script terlalu panjang untuk durasi ${seconds} detik (maks sekitar ${seconds * 4} kata)` })
    }
  }
  if (!DURASI.includes(seconds as any)) return res.status(400).json({ error: 'Durasi harus 15, 30, 45, atau 60 detik' })
  if (!voiceId) return res.status(400).json({ error: 'Pilih voice ElevenLabs dulu' })
  const scenes = Math.min(15, Math.max(3, Math.floor(Number(req.body?.scenes)) || 7))
  const imageStyle = teks(req.body?.imageStyle, 60) || 'auto'
  const voiceSpeed = Math.min(1.25, Math.max(0.8, Number(req.body?.voiceSpeed) || 1))
  const subStyle = ['karaoke', 'bold', 'box', 'neon', 'classic', 'none'].includes(String(req.body?.subStyle)) ? String(req.body?.subStyle) : 'karaoke'
  const subPosition = ['top', 'middle', 'bottom'].includes(String(req.body?.subPosition)) ? String(req.body?.subPosition) : 'bottom'
  const motion = req.body?.motion === 'none' ? 'none' : 'auto'
  const quality = Number(req.body?.quality) === 1080 ? 1080 : 720
  const music = ['auto', 'none', 'epic', 'lofi', 'pop', 'dark', 'piano', 'corporate', 'upbeat', 'suspense'].includes(String(req.body?.music)) ? String(req.body?.music) : 'auto'
  const transition = req.body?.transition === 'cut' ? 'cut' : 'smooth'
  const visual = req.body?.visual === 'video' ? 'video' : 'image'

  const aktif = db.prepare("SELECT id FROM shorts_job WHERE user_id = ? AND status IN ('queued','running') LIMIT 1").get(userId)
  if (aktif) return res.status(429).json({ error: 'Masih ada short yang sedang diproses — tunggu selesai dulu' })

  // Admin tidak dipotong (sama seperti fitur ARKX Nxbot lain): operatorm emakai
  // akun server yang sudah Unlimited.
  const admin = isAdminUser(userId)
  let usageId: number | null = null
  let balance: number | null = null
  let deducted = 0
  let unlimited = admin
  if (!admin) {
    const potong = potongSaldoNexabotServer(userId, 'yt_short', 'shorts')
    if (potong.ok === false) {
      return res.status(402).json({
        error: potong.error,
        balance: potong.balance,
        required: potong.required,
        packages: potong.packages,
      })
    }
    usageId = potong.hasil.usageId
    balance = potong.hasil.balance
    deducted = potong.hasil.deducted
    unlimited = potong.hasil.unlimited
  }

  const info = db.prepare(
    'INSERT INTO shorts_job (user_id, input_json, usage_id) VALUES (?, ?, ?)',
  ).run(userId, JSON.stringify({
    topic, seconds, voiceId, language, tone, source, scriptText, scenes, imageStyle,
    voiceSpeed, subStyle, subPosition, motion, quality, music, transition, visual,
  }), usageId)
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ?').get(Number(info.lastInsertRowid))
  kickShortsJob(Number(info.lastInsertRowid))
  res.status(201).json({ job: publik(row), balance, deducted, unlimited, admin })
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
