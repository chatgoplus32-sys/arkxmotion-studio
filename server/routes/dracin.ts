// ─── Drama Cina: antrean batch di server ────────────────────────────────────
// Memakai mesin worker yang sama dengan ARKX Animasi (animasi_batch), dengan
// mode 'dracin': tanpa TTS/subtitle, dialog + lip sync dari model video,
// foto referensi per tokoh per scene (mediaByScene).
// POST /batches                 → buat batch
// GET  /batches                 → daftar milik user
// GET  /batches/:id             → detail + status scene
// POST /batches/:id/stop        → berhenti kooperatif
// POST /batches/:id/retry-scene → ulangi satu scene gagal
// POST /batches/:id/merge       → gabungkan scene done (minimal 2)
import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { getLicenseState } from '../lib/license.js'
import { gabungBatchSelesai, kickAnimasiBatch, type AnimasiInput } from '../lib/animasiWorker.js'
import { SHORTS_SUB_COLORS } from '../lib/shortsWorker.js'
import { bolehRetrySceneDracin, batchMasihMemprosesDracin } from '../../shared/dracinSafety.js'

const router = Router()
const MAKS_SCENE = 12

const teks = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const urlHttps = (v: unknown): string => {
  const u = teks(v, 2000)
  return /^https:\/\//i.test(u) ? u : ''
}

function requireProDracin(req: AuthRequest, res: Response, next: any) {
  const uid = req.user?.id
  if (!uid) return res.status(401).json({ error: 'Login dulu.' })
  const row = db.prepare('SELECT role, plan FROM users WHERE id = ?').get(uid) as { role: string; plan: string } | undefined
  const isPro = row?.role === 'admin' || row?.plan === 'pro'
  if (!isPro) return res.status(403).json({ error: 'pro_required', message: 'Drama Cina hanya untuk member Pro.' })
  const lic = getLicenseState(uid)
  if (lic.kind === 'MONTHLY_LICENSE' && !lic.isActive) {
    return res.status(403).json({ error: 'license_expired', message: 'Lisensi bulananmu sudah kedaluwarsa.' })
  }
  next()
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

router.post('/batches', authenticateToken, requireProDracin, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const aktif = db.prepare("SELECT id FROM animasi_batch WHERE user_id = ? AND status IN ('queued','running','stopping') LIMIT 1").get(userId)
    if (aktif) return res.status(429).json({ error: 'Masih ada batch yang sedang diproses — tunggu selesai atau hentikan dulu.' })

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

    const mediaByScene: Array<Record<string, string>> = []
    const mediaRaw = Array.isArray(req.body?.mediaByScene) ? req.body.mediaByScene : []
    for (let i = 0; i < scenes.length; i++) {
      const perTokoh: Record<string, string> = {}
      const mentah = mediaRaw[i] && typeof mediaRaw[i] === 'object' ? mediaRaw[i] : {}
      for (const [tokohId, url] of Object.entries(mentah)) {
        const u = urlHttps(url)
        if (u && /^[A-Za-z0-9_-]{1,20}$/.test(tokohId)) perTokoh[tokohId] = u
      }
      mediaByScene.push(perTokoh)
    }

    const input: AnimasiInput = {
      scenes,
      aspectRatio: req.body?.aspectRatio === '16:9' ? '16:9' : '9:16',
      model: req.body?.model === 'omni_lama' ? 'omni_lama' : 'omni_flash',
      useFixedVoice: false,
      voice: '',
      delivery: 'natural',
      subtitle: false,
      subStyle: 'karaoke',
      subPosition: 'bottom',
      subColor: SHORTS_SUB_COLORS.includes(String(req.body?.subColor || '') as any) ? String(req.body.subColor) : '#FFD400',
      musicUrl: '',
      musicVolume: 0.16,
      karakterUrl: '',
      duration: Math.min(60, Math.max(5, Math.floor(Number(req.body?.duration) || 15))),
      mode: 'dracin',
      mediaByScene,
    }

    const buat = db.transaction(() => {
      const info = db.prepare('INSERT INTO animasi_batch (user_id, input_json) VALUES (?, ?)').run(userId, JSON.stringify(input))
      const batchId = Number(info.lastInsertRowid)
      const ins = db.prepare('INSERT INTO animasi_batch_scene (batch_id, idx) VALUES (?, ?)')
      scenes.forEach((_, i) => ins.run(batchId, i))
      return batchId
    })
    const batchId = buat()
    kickAnimasiBatch()
    res.status(201).json({ batch: publik(batchMilik(batchId, userId)) })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Gagal membuat batch' })
  }
})

router.get('/batches', authenticateToken, requireProDracin, (req: AuthRequest, res: Response) => {
  const rows = db.prepare('SELECT * FROM animasi_batch WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(req.user!.id) as any[]
  res.json({ batches: rows.map(publik) })
})

router.get('/batches/:id', authenticateToken, requireProDracin, (req: AuthRequest, res: Response) => {
  const row = batchMilik(Number(req.params.id), req.user!.id)
  if (!row) return res.status(404).json({ error: 'Batch tidak ditemukan' })
  res.json({ batch: publik(row) })
})

router.post('/batches/:id/stop', authenticateToken, requireProDracin, (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  if (!batchMilik(id, req.user!.id)) return res.status(404).json({ error: 'Batch tidak ditemukan' })
  db.prepare("UPDATE animasi_batch SET status = 'stopping', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued','running')").run(id)
  kickAnimasiBatch()
  res.json({ batch: publik(batchMilik(id, req.user!.id)) })
})

router.post('/batches/:id/retry-scene', authenticateToken, requireProDracin, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const id = Number(req.params.id)
    const idx = Number(req.body?.idx)
    const row = batchMilik(id, userId)
    if (!row) return res.status(404).json({ error: 'Batch tidak ditemukan' })
    const scene = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND idx = ?').get(id, idx) as any
    if (!scene) return res.status(404).json({ error: 'Scene tidak ditemukan' })
    // Scene final (selesai/gagal) tidak mengunci retry: batch
    // selesai-sebagian (4/6, 5/6) dan batch yang baru saja diantrekan
    // ulang untuk scene gagal lain tetap membuka retry scene ini.
    // Worker memindai ulang antrean, scene selesai tidak ditagih ulang.
    const semuaStatus = (db.prepare('SELECT status FROM animasi_batch_scene WHERE batch_id = ?').all(id) as any[]).map((x) => x.status)
    const keputusan = bolehRetrySceneDracin(row.status, scene.status, semuaStatus)
    if (!keputusan.boleh) return res.status(409).json({ error: keputusan.alasan })
    if (scene.usage_id) {
      const usage = db.prepare('SELECT status FROM nexabot_usage WHERE id = ?').get(scene.usage_id) as { status: string } | undefined
      if (usage?.status === 'used') {
        return res.status(409).json({ error: 'Scene ini punya job yang belum jelas hasilnya (saldo belum direfund) — hubungi admin sebelum mengulang.' })
      }
    }
    db.transaction(() => {
      db.prepare(`UPDATE animasi_batch_scene SET status = 'queued', usage_id = NULL, upstream_job_id = '', upstream_account_id = '', video_url = '', final_url = '', error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(scene.id)
      // Batch yang sedang running tetap running (worker aktif memindai
      // ulang antrean); batch final/basi dihidupkan lagi jadi queued.
      db.prepare(`UPDATE animasi_batch SET status = CASE WHEN status = 'running' THEN 'running' ELSE 'queued' END, merged_url = '', error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(id)
    })()
    kickAnimasiBatch()
    res.json({ batch: publik(batchMilik(id, userId)) })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Gagal mengulang scene' })
  }
})

router.post('/batches/:id/merge', authenticateToken, requireProDracin, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    const row = batchMilik(id, req.user!.id)
    if (!row) return res.status(404).json({ error: 'Batch tidak ditemukan' })
    const semuaStatus = (db.prepare('SELECT status FROM animasi_batch_scene WHERE batch_id = ?').all(id) as any[]).map((x) => x.status)
    if (batchMasihMemprosesDracin(row.status, semuaStatus)) {
      return res.status(409).json({ error: 'Batch masih berjalan — tunggu selesai dulu untuk menggabung.' })
    }
    const mergedUrl = await gabungBatchSelesai(id)
    res.json({ batch: publik(batchMilik(id, req.user!.id)), merged_url: mergedUrl })
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Gagal menggabung scene' })
  }
})

export default router
