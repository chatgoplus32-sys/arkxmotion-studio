// ─── ARKX Animasi: antrean batch di server ──────────────────────────────────
// POST /batches          → buat batch (3/4/6 scene) → worker server mengerjakan
// GET  /batches          → batch milik user (terbaru dulu)
// GET  /batches/:id      → detail + status tiap scene (polling klien)
// POST /batches/:id/stop → minta berhenti kooperatif (worker yang menghentikan)
// POST /batches/:id/retry-scene {idx} → antrekan ulang satu scene gagal
//
// Saldo dipotong PER SCENE oleh worker (potongSaldoNexabotServer, sama seperti
// jalur browser lama) — route ini tidak memotong apa pun saat batch dibuat,
// jadi batch yang gagal validasi tidak pernah menagih member.
import { Router, Response, NextFunction } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { getLicenseState } from '../lib/license.js'
import { kickAnimasiBatch, type AnimasiInput } from '../lib/animasiWorker.js'
import { ALLOWED_VOICES, DELIVERY } from '../lib/geminiTts.js'
import { SHORTS_SUB_COLORS } from '../lib/shortsWorker.js'

const router = Router()
const MAKS_SCENE = 12

/** Gerbang Pro server (halaman ARKX Animasi juga di belakang ProRoute).
 *  Tanpa ini, akun free bisa memanggil API langsung dan melewati halaman. */
function requireProAnimasi(req: AuthRequest, res: Response, next: NextFunction) {
  const uid = req.user?.id
  if (!uid) return res.status(401).json({ error: 'Login dulu.' })
  const row = db.prepare('SELECT role, plan FROM users WHERE id = ?').get(uid) as { role: string; plan: string } | undefined
  const isPro = row?.role === 'admin' || row?.plan === 'pro'
  if (!isPro) {
    return res.status(403).json({ error: 'pro_required', message: 'ARKX Animasi hanya untuk member Pro. Upgrade dulu untuk membuat batch.' })
  }
  const lic = getLicenseState(uid)
  if (lic.kind === 'MONTHLY_LICENSE' && !lic.isActive) {
    return res.status(403).json({ error: 'license_expired', message: 'Lisensi bulananmu sudah kedaluwarsa. Perpanjang lisensi untuk memakai ARKX Animasi.' })
  }
  next()
}

const teks = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const urlHttps = (v: unknown): string => {
  const u = teks(v, 2000)
  return /^https:\/\//i.test(u) ? u : ''
}

function publik(row: any) {
  let input: unknown = null
  try { input = row.input_json ? JSON.parse(row.input_json) : null } catch { input = null }
  const scenes = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(row.id) as any[]
  return {
    id: row.id,
    status: row.status,
    error: row.error || '',
    merged_url: row.merged_url || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
    input,
    scenes: scenes.map((x) => ({
      idx: x.idx,
      status: x.status,
      error: x.error || '',
      final_url: x.final_url || '',
      video_url: x.video_url || '',
    })),
  }
}

function batchMilik(id: number, userId: number): any | null {
  return (db.prepare('SELECT * FROM animasi_batch WHERE id = ? AND user_id = ?').get(id, userId) as any) || null
}

router.post('/batches', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const aktif = db.prepare("SELECT id FROM animasi_batch WHERE user_id = ? AND status IN ('queued','running','stopping') LIMIT 1").get(userId)
    if (aktif) return res.status(429).json({ error: 'Masih ada batch ARKX Animasi yang sedang diproses — tunggu selesai atau hentikan dulu.' })

    const scenesRaw = Array.isArray(req.body?.scenes) ? req.body.scenes : []
    if (!scenesRaw.length || scenesRaw.length > MAKS_SCENE) {
      return res.status(400).json({ error: `Jumlah scene harus 1–${MAKS_SCENE}` })
    }
    const scenes = scenesRaw.map((x: any, i: number) => ({
      scene: Number(x?.scene) || i + 1,
      role: teks(x?.role, 40) || (i === 0 ? 'Hook' : 'Scene'),
      voiceover: teks(x?.voiceover, 2500),
      video_prompt: teks(x?.video_prompt, 4000),
    }))
    if (scenes.some((x) => !x.video_prompt)) {
      return res.status(400).json({ error: 'Prompt video tiap scene wajib diisi' })
    }

    const useFixedVoice = req.body?.useFixedVoice === true
    const voice = teks(req.body?.voice, 60)
    if (useFixedVoice && !ALLOWED_VOICES.has(voice)) {
      return res.status(400).json({ error: 'Pilih voice narator yang valid dulu' })
    }
    const deliveryRaw = teks(req.body?.delivery, 40) || 'natural'
    const delivery = Object.prototype.hasOwnProperty.call(DELIVERY, deliveryRaw) ? deliveryRaw : 'natural'
    const subStyleRaw = teks(req.body?.subStyle, 40) || 'karaoke'
    const subStyle = ['karaoke', 'bold', 'box', 'neon', 'classic', 'none'].includes(subStyleRaw) ? subStyleRaw : 'karaoke'

    const input: AnimasiInput = {
      scenes,
      aspectRatio: req.body?.aspectRatio === '16:9' ? '16:9' : '9:16',
      model: req.body?.model === 'omni_lama' ? 'omni_lama' : 'omni_flash',
      useFixedVoice,
      voice: useFixedVoice ? voice : '',
      delivery,
      subtitle: useFixedVoice && req.body?.subtitle === true,
      subStyle,
      subPosition: req.body?.subPosition === 'top' || req.body?.subPosition === 'middle' ? req.body.subPosition : 'bottom',
      subColor: SHORTS_SUB_COLORS.includes(String(req.body?.subColor || '') as any) ? String(req.body.subColor) : '#FFD400',
      musicUrl: urlHttps(req.body?.musicUrl),
      musicVolume: Math.min(0.4, Math.max(0.05, Number(req.body?.musicVolume) || 0.16)),
      karakterUrl: urlHttps(req.body?.karakterUrl),
      duration: Math.min(60, Math.max(5, Math.floor(Number(req.body?.duration) || 15))),
    }

    const buat = db.transaction(() => {
      const info = db.prepare('INSERT INTO animasi_batch (user_id, input_json) VALUES (?, ?)').run(userId, JSON.stringify(input))
      const batchId = Number(info.lastInsertRowid)
      const ins = db.prepare('INSERT INTO animasi_batch_scene (batch_id, idx) VALUES (?, ?)')
      scenes.forEach((_, i) => ins.run(batchId, i))
      return batchId
    })
    const batchId = buat()
    const row = batchMilik(batchId, userId)
    kickAnimasiBatch()
    res.status(201).json({ batch: publik(row) })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Gagal membuat batch' })
  }
})

router.get('/batches', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  const rows = db.prepare('SELECT * FROM animasi_batch WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(req.user!.id) as any[]
  res.json({ batches: rows.map(publik) })
})

router.get('/batches/:id', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  const row = batchMilik(Number(req.params.id), req.user!.id)
  if (!row) return res.status(404).json({ error: 'Batch tidak ditemukan' })
  res.json({ batch: publik(row) })
})

router.post('/batches/:id/stop', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  const row = batchMilik(id, req.user!.id)
  if (!row) return res.status(404).json({ error: 'Batch tidak ditemukan' })
  db.prepare("UPDATE animasi_batch SET status = 'stopping', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued','running')").run(id)
  kickAnimasiBatch()
  res.json({ batch: publik(batchMilik(id, req.user!.id)) })
})

router.post('/batches/:id/retry-scene', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const id = Number(req.params.id)
    const idx = Number(req.body?.idx)
    const row = batchMilik(id, userId)
    if (!row) return res.status(404).json({ error: 'Batch tidak ditemukan' })
    if (row.status === 'running' || row.status === 'stopping' || row.status === 'queued') {
      return res.status(409).json({ error: 'Batch masih berjalan — tunggu selesai dulu untuk mengulang scene.' })
    }
    const scene = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND idx = ?').get(id, idx) as any
    if (!scene) return res.status(404).json({ error: 'Scene tidak ditemukan' })
    if (scene.status === 'done') return res.status(400).json({ error: 'Scene ini sudah selesai — tidak perlu diulang.' })
    if (scene.usage_id) {
      const usage = db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(scene.usage_id) as { status: string } | undefined
      if (usage?.status === 'used') {
        return res.status(409).json({ error: 'Scene ini punya job yang belum jelas hasilnya (saldo belum direfund) — hubungi admin sebelum mengulang.' })
      }
    }
    db.transaction(() => {
      db.prepare(`UPDATE animasi_batch_scene SET status = 'queued', usage_id = NULL, upstream_job_id = '', upstream_account_id = '', video_url = '', final_url = '', error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(scene.id)
      db.prepare(`UPDATE animasi_batch SET status = 'queued', merged_url = '', error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(id)
    })()
    kickAnimasiBatch()
    res.json({ batch: publik(batchMilik(id, userId)) })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Gagal mengulang scene' })
  }
})

export default router
