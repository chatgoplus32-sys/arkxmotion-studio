// ─── ARKX Shorts Studio: rute member ───────────────────────────────────────
// POST /jobs  → validasi → potong wallet ARKX Nxbot (Rp500, gratis Unlimited)
//               → catat job → worker server mengerjakan pipeline di latar.
// GET  /jobs/:id → progres/script/hasil (hanya pemiliknya).
// GET  /jobs/:id/download → file MP4 hasil.
// GET  /voices → voice bawaan Nexabot (selalu ada) + ElevenLabs opsional.
import { Router, Response } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import db from '../db.js'
import { DISK_FILE_BASE, UPLOAD_DIR } from '../lib/mediaStorage.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { potongSaldoNexabotServer } from './nexabotWallet.js'
import { kickShortsJob, SHORTS_MOTION_API, SHORTS_TRANSITION_API, SHORTS_ORIENTATION_API, SHORTS_SUB_COLORS, SHORTS_LANGUAGE_API, SHORTS_TONE_API, SHORTS_IMAGE_STYLE_API, SHORTS_MUSIC_API } from '../lib/shortsWorker.js'
import { runsWorkers } from '../lib/processRole.js'
import { listNexabotVoices } from '../lib/arkxNexabot.js'
import { isAdminUser } from '../lib/nexabotChargeTicket.js'
import { requirePro } from '../middleware/requirePro.js'
import { refundNexabotUsageId } from '../lib/nexabotPremium.js'
import { SHORTS_DEFAULT_VOICE_ID, SHORTS_DEFAULT_VOICES } from '../../shared/shortsVoices.js'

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

router.get('/voices', authenticateToken, requirePro('Shorts Studio'), async (_req: AuthRequest, res: Response) => {
  // Voice bawaan YT Short selalu tersedia; ElevenLabs akun server hanya
  // tambahan opsional. Daftar ElevenLabs kosong/gagal TIDAK boleh
  // menghalangi generate (bug: akun server tanpa voice ElevenLabs).
  const bawaan = SHORTS_DEFAULT_VOICES.map((name) => ({ id: name, name, provider: 'nexabot' }))
  let tambahan: unknown[] = []
  try {
    const voices = await listNexabotVoices()
    tambahan = (voices || []).filter((v) => !(SHORTS_DEFAULT_VOICES as readonly string[]).includes(v.id))
  } catch { /* fallback voice bawaan saja */ }
  res.json({ voices: [...bawaan, ...tambahan], defaultVoiceId: SHORTS_DEFAULT_VOICE_ID })
})

router.get('/jobs', authenticateToken, requirePro('Shorts Studio'), (req: AuthRequest, res: Response) => {
  const rows = db.prepare('SELECT * FROM shorts_job WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(req.user!.id) as any[]
  res.json({ jobs: rows.map(publik) })
})

router.post('/jobs', authenticateToken, requirePro('Shorts Studio'), (req: AuthRequest, res: Response) => {
  if (!SHORTS_ENABLED) {
    return res.status(503).json({ error: 'Shorts Studio sedang nonaktif di server' })
  }
  const userId = req.user!.id
  if (typeof req.body?.topic === 'string' && req.body.topic.trim().length > 600) return res.status(400).json({ error: 'Topik maksimal 600 karakter' })
  if (typeof req.body?.scriptText === 'string' && req.body.scriptText.trim().length > 1100) return res.status(400).json({ error: 'Script sendiri maksimal 1100 karakter' })
  const topic = teks(req.body?.topic, 600)
  const seconds = Number(req.body?.seconds)
  const voiceId = teks(req.body?.voiceId, 200) || SHORTS_DEFAULT_VOICE_ID
  const language = teks(req.body?.language, 40) || 'id'
  const tone = teks(req.body?.tone, 40) || 'facts'
  const source = req.body?.source === 'script' ? 'script' : 'topic'
  const scriptText = teks(req.body?.scriptText, 1100)
  if (source === 'topic' && topic.length < 3) return res.status(400).json({ error: 'Tulis ide/topik short minimal 3 karakter' })
  if (source === 'script') {
    // Kontrak API resmi: script minimal 8 kata, ~2,3-2,5 kata/detik.
    const jumlahKata = scriptText.split(/\s+/).filter(Boolean).length
    if (jumlahKata < 8) return res.status(400).json({ error: 'Script sendiri minimal 8 kata' })
  }
  if (!DURASI.includes(seconds as any)) return res.status(400).json({ error: 'Durasi harus 15, 30, 45, atau 60 detik' })
  if (req.body?.scenes !== undefined && (!Number.isInteger(Number(req.body.scenes)) || Number(req.body.scenes) < 3 || Number(req.body.scenes) > 15)) {
    return res.status(400).json({ error: 'Jumlah adegan harus 3 sampai 15' })
  }
  const scenes = req.body?.scenes === undefined ? 10 : Number(req.body.scenes)
  const imageStyle = teks(req.body?.imageStyle, 60) || 'auto'
  if (!SHORTS_LANGUAGE_API.has(language.toLowerCase())) return res.status(400).json({ error: 'Bahasa tidak didukung' })
  if (!SHORTS_TONE_API.has(tone.toLowerCase())) return res.status(400).json({ error: 'Tone tidak didukung' })
  if (!SHORTS_IMAGE_STYLE_API.has(imageStyle)) return res.status(400).json({ error: 'Gaya gambar tidak didukung' })
  const voiceSpeed = Math.min(1.25, Math.max(0.8, Number(req.body?.voiceSpeed) || 1))
  const subStyle = ['karaoke', 'bold', 'box', 'neon', 'classic', 'none'].includes(String(req.body?.subStyle)) ? String(req.body?.subStyle) : 'karaoke'
  const subPosition = ['top', 'middle', 'bottom'].includes(String(req.body?.subPosition)) ? String(req.body?.subPosition) : 'bottom'
  const motion = SHORTS_MOTION_API.has(String(req.body?.motion || '')) ? String(req.body.motion) : 'auto'
  const quality = Number(req.body?.quality) === 1080 ? 1080 : 720
  const music = teks(req.body?.music, 40) || 'auto'
  if (!SHORTS_MUSIC_API.has(music.toLowerCase())) return res.status(400).json({ error: 'Musik tidak didukung' })
  const transition = String(req.body?.transition) === 'cut' ? 'cut'
    : SHORTS_TRANSITION_API.has(String(req.body?.transition || '')) ? String(req.body.transition) : 'mix'
  const orientation = SHORTS_ORIENTATION_API.has(String(req.body?.orientation || '')) ? String(req.body.orientation) : 'portrait'
  const subColor = SHORTS_SUB_COLORS.includes(String(req.body?.subColor || '') as any) ? String(req.body.subColor) : '#FFD400'
  const musicVolume = Math.min(0.4, Math.max(0.05, Number(req.body?.musicVolume) || 0.16))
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

  // Sesudah saldo terpotong, kegagalan apa pun (insert job/kick worker)
  // tidak boleh meninggalkan charge yatim: job yang sempat tercatat
  // dihapus dan usage di-refund (idempoten, sadar Premium Credit).
  let jobId: number | null = null
  try {
    const info = db.prepare(
      'INSERT INTO shorts_job (user_id, input_json, usage_id) VALUES (?, ?, ?)',
    ).run(userId, JSON.stringify({
      topic, seconds, voiceId, language, tone, source, scriptText, scenes, imageStyle,
      voiceSpeed, subStyle, subPosition, motion, quality, music, transition, visual,
      orientation, subColor, musicVolume,
    }), usageId)
    jobId = Number(info.lastInsertRowid)
    const row = db.prepare('SELECT * FROM shorts_job WHERE id = ?').get(jobId)
    // Di produksi (peran api) job tidak diproses di event loop HTTP:
    // poll antrean proses arkxmotion-worker mengambilnya (maks ~10 detik).
    if (runsWorkers()) kickShortsJob(jobId)
    res.status(201).json({ job: publik(row), balance, deducted, unlimited, admin })
  } catch (error) {
    console.error('Shorts buat job gagal sesudah potong saldo:', error)
    if (jobId) {
      try { db.prepare("DELETE FROM shorts_job WHERE id = ? AND status = 'queued'").run(jobId) } catch { /* refund tetap jalan */ }
    }
    if (usageId) {
      try { refundNexabotUsageId(usageId) } catch (e) { console.error('Shorts refund charge yatim gagal:', e) }
    }
    if (!res.headersSent) {
      res.status(500).json({ error: 'Gagal membuat short — saldo yang terpotong sudah dikembalikan, silakan coba lagi.' })
    }
  }
})

router.get('/jobs/:id', authenticateToken, requirePro('Shorts Studio'), (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID tidak valid' })
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!row) return res.status(404).json({ error: 'Short tidak ditemukan' })
  res.json({ job: publik(row) })
})

/**
 * Hapus file hasil lokal (disk) milik satu job — best-effort. File di R2
 * tidak dihapus dari sini (tidak ada deleter objek di mediaStorage); baris
 * DB tetap sumber kebenaran tampilannya di riwayat.
 */
function hapusFileHasil(resultUrl: string): void {
  try {
    if (!resultUrl) return
    const marker = `${DISK_FILE_BASE}/`
    const idx = resultUrl.indexOf(marker)
    if (idx < 0) return
    const key = resultUrl.slice(idx + marker.length).split(/[?#]/)[0]
    const abs = path.join(UPLOAD_DIR, key)
    if (abs.startsWith(UPLOAD_DIR) && fs.existsSync(abs)) fs.unlinkSync(abs)
  } catch { /* cleanup file tidak boleh menggagalkan hapus riwayat */ }
}

router.delete('/jobs/:id', authenticateToken, requirePro('Shorts Studio'), (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID tidak valid' })
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!row) return res.status(404).json({ error: 'Short tidak ditemukan' })
  if (row.status === 'running') {
    return res.status(409).json({ error: 'Short masih diproses — tunggu selesai dulu untuk menghapusnya' })
  }
  if (row.status === 'queued') {
    // Job belum dikerjakan worker tapi saldo sudah terpotong: hapus +
    // refund dalam satu transaksi. Delete bersyarat status='queued'
    // menutup balapan dengan worker yang baru mengambil job (status
    // berubah running → delete 0 baris → 409, tanpa refund).
    const hasil = db.transaction(() => {
      const info = db.prepare(
        "DELETE FROM shorts_job WHERE id = ? AND user_id = ? AND status = 'queued'",
      ).run(id, req.user!.id)
      if (!info.changes) return null
      return row.usage_id ? refundNexabotUsageId(Number(row.usage_id)) : { refunded: 0, amount: 0, premiumUnitsRestored: 0 }
    })()
    if (!hasil) {
      return res.status(409).json({ error: 'Short baru saja mulai diproses — tunggu selesai dulu untuk menghapusnya' })
    }
    return res.json({ ok: true, refunded: hasil.amount, premium_refunded_units: hasil.premiumUnitsRestored })
  }
  db.prepare('DELETE FROM shorts_job WHERE id = ? AND user_id = ?').run(id, req.user!.id)
  hapusFileHasil(String(row.result_url || ''))
  res.json({ ok: true })
})

router.delete('/jobs', authenticateToken, requirePro('Shorts Studio'), (req: AuthRequest, res: Response) => {
  const rows = db.prepare("SELECT result_url FROM shorts_job WHERE user_id = ? AND status NOT IN ('queued','running')")
    .all(req.user!.id) as { result_url: string }[]
  const info = db.prepare("DELETE FROM shorts_job WHERE user_id = ? AND status NOT IN ('queued','running')")
    .run(req.user!.id)
  for (const r of rows) hapusFileHasil(String(r.result_url || ''))
  const kept = (db.prepare("SELECT COUNT(*) AS n FROM shorts_job WHERE user_id = ? AND status IN ('queued','running')")
    .get(req.user!.id) as { n: number }).n
  res.json({ ok: true, deleted: info.changes, kept })
})

const APP_URL = (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')

router.get('/jobs/:id/download', authenticateToken, requirePro('Shorts Studio'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID tidak valid' })
  const row = db.prepare('SELECT * FROM shorts_job WHERE id = ? AND user_id = ?').get(id, req.user!.id) as any
  if (!row) return res.status(404).json({ error: 'Short tidak ditemukan' })
  if (row.status !== 'done' || !row.result_url) return res.status(409).json({ error: 'Short belum selesai' })
  const resultUrl = String(row.result_url)

  // Mode stream (?stream=1, dipakai tombol Unduh di UI): file dialirkan
  // server dengan Content-Disposition attachment. Tanpa ini browser fetch
  // diblokir CORS saat redirect menyentuh storage eksternal (R2) dan klik
  // Unduh terasa tidak berfungsi sama sekali. Tanpa stream: redirect biasa.
  if (String(req.query.stream || '') !== '1') {
    return res.redirect(resultUrl)
  }
  const filename = `arkx-short-${id}.mp4`
  try {
    const marker = `${DISK_FILE_BASE}/`
    const idx = resultUrl.indexOf(marker)
    if (idx >= 0) {
      const key = resultUrl.slice(idx + marker.length).split(/[?#]/)[0]
      const abs = path.join(UPLOAD_DIR, key)
      if (abs.startsWith(UPLOAD_DIR) && fs.existsSync(abs)) {
        res.setHeader('Content-Type', 'video/mp4')
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
        res.setHeader('Content-Length', String(fs.statSync(abs).size))
        return fs.createReadStream(abs).pipe(res)
      }
    }
    const upstreamUrl = /^https?:\/\//i.test(resultUrl) ? resultUrl : `${APP_URL}${resultUrl}`
    const upstream = await fetch(upstreamUrl, { signal: AbortSignal.timeout(180_000), redirect: 'follow' })
    if (!upstream.ok || !upstream.body) {
      return res.status(502).json({ error: 'Gagal mengambil file hasil dari penyimpanan' })
    }
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'video/mp4')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    const len = upstream.headers.get('content-length')
    if (len) res.setHeader('Content-Length', len)
    const { Readable } = await import('node:stream')
    Readable.fromWeb(upstream.body as any).pipe(res)
    return undefined
  } catch (e: any) {
    if (!res.headersSent) {
      return res.status(502).json({ error: `Gagal mengunduh file hasil (${String(e?.message || e).slice(0, 160)})` })
    }
    return res.destroy()
  }
})

export default router
