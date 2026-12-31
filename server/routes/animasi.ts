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
import { antrekanFinishingUlangScene, antrekanMergeBatch, antrekanUlangSceneBatch, batchAktifUntukMode, kickAnimasiBatch, type AnimasiInput } from '../lib/animasiWorker.js'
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
  // Gerbang watermark sama untuk semua jalur (member+admin): final_url
  // tanpa bukti bersih tidak diserahkan, video_url mentah upstream
  // berwatermark tidak pernah jadi fallback unduh, gabungan lama dari
  // scene belum bersih disembunyikan.
  const adaBelumBersih = scenes.some((x) => x.status === 'done' && x.final_url && x.watermark_bersih !== 1 && !String(x.error || '').startsWith('Peringatan: watermark'))
  // Layak gabung = bersih exact ATAU seam-blur berlabel Peringatan,
  // sama seperti sceneLayakGabung worker dan paparan unduh per scene.
  // Menghitung bersih-exact saja menyembunyikan gabungan yang sah
  // (batch done, merged_url ada, tetapi tidak pernah tampil).
  const sceneLayak = scenes.filter((x) => x.status === 'done' && x.final_url && (x.watermark_bersih === 1 || String(x.error || '').startsWith('Peringatan: watermark')))
  return {
    id: row.id,
    status: row.status,
    error: row.error || '',
    merged_url: row.merged_url && !adaBelumBersih && (sceneLayak.length >= 2 || scenes.some((x) => x.finishing_ulang === 1)) ? row.merged_url : '',
    // Gabungan lama dari scene klaim-bersih pra-skor-template ditandai
    // perlu verifikasi (tidak disembunyikan): sesudah finishing ulang
    // semua scene, worker menggabung ulang otomatis dari file bersih.
    merge_status: row.merge_status || '',
    merge_error: row.merge_error || '',
    merged_perlu_verifikasi: !!row.merged_url && scenes.some((x) => x.finishing_ulang === 1 || (x.status === 'done' && x.final_url && x.watermark_bersih === 1 && !x.watermark_skor_pada) || (x.status === 'done' && x.final_url && x.watermark_bersih !== 1 && String(x.error || '').startsWith('Peringatan: watermark'))),
    created_at: row.created_at,
    updated_at: row.updated_at,
    input,
    scenes: scenes.map((x) => {
      const seamDiblur = x.watermark_bersih !== 1 && String(x.error || '').startsWith('Peringatan: watermark')
      return {
      idx: x.idx,
      status: x.status === 'done' && x.final_url && x.watermark_bersih !== 1 && !seamDiblur ? 'error' : x.status,
      error: x.status === 'done' && x.final_url && x.watermark_bersih !== 1 && !seamDiblur
        ? 'Hasil lama scene ini belum terbukti bersih watermark — tekan Ulangi untuk finishing ulang tanpa potong saldo baru.'
        : (x.error || ''),
      final_url: x.watermark_bersih === 1 || seamDiblur ? (x.final_url || '') : '',
      watermark_bersih: x.watermark_bersih === 1,
      // Bukti skor template cleaner baru; kosong = klaim bersih lama
      // (pra-d62f0e1) yang tidak boleh dipercaya buta.
      watermark_terverifikasi_skor: !!x.watermark_skor_pada,
      perlu_finishing_ulang: x.status === 'done' && !!x.final_url && ((x.watermark_bersih === 1 && !x.watermark_skor_pada) || seamDiblur),
      finishing_ulang: x.finishing_ulang === 1,
      video_url: '',
      }
    }),
  }
}

function batchMilik(id: number, userId: number): any | null {
  return (db.prepare('SELECT * FROM animasi_batch WHERE id = ? AND user_id = ?').get(id, userId) as any) || null
}

router.post('/batches', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    // Satu batch Animasi aktif per user; episode Drama Cina yang berjalan
    // tidak memblokir Animasi (lane kosong harus terisi, bukan menunggu).
    if (batchAktifUntukMode(userId, 'animasi')) return res.status(429).json({ error: 'Masih ada batch ARKX Animasi yang sedang diproses — tunggu selesai atau hentikan dulu.' })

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
  // Sibling Drama Cina: filter mode di SQL sebelum LIMIT, batch dracin
  // tidak ikut daftar animasi dan tidak mendorong batch animasi keluar.
  const rows = db.prepare(
    "SELECT * FROM animasi_batch WHERE user_id = ? AND COALESCE(json_extract(input_json, '$.mode'), 'animasi') <> 'dracin' ORDER BY id DESC LIMIT 20",
  ).all(req.user!.id) as any[]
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
    // Antre ulang atomik yang sama dengan Drama Cina (worker bersama):
    // scene berbayar berjob direkonsiliasi (poll/unduh job yang sama,
    // tanpa potong/submit baru), bukan terkunci 409 selamanya. ARKX
    // Animasi tetap tidak mengantrekan retry selagi batch berjalan.
    const antre = antrekanUlangSceneBatch(id, idx, { bolehSaatBatchJalan: false })
    if (antre.ok === false) return res.status(antre.status).json({ error: antre.error })
    kickAnimasiBatch()
    res.json({ batch: publik(batchMilik(id, userId)), retry_mode: antre.rencana })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Gagal mengulang scene' })
  }
})

router.post('/batches/:id/finishing-ulang', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const id = Number(req.params.id)
    const idx = Number(req.body?.idx)
    if (!batchMilik(id, userId)) return res.status(404).json({ error: 'Batch tidak ditemukan' })
    // Finishing ulang scene done: unduh job asli + cleaner skor
    // template, tanpa potong saldo baru, member+admin sama. File lama
    // hanya diganti bila pengganti terverifikasi bersih.
    const antre = antrekanFinishingUlangScene(id, idx)
    if (antre.ok === false) return res.status(antre.status).json({ error: antre.error })
    kickAnimasiBatch()
    res.json({ batch: publik(batchMilik(id, userId)), retry_mode: antre.rencana })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Gagal finishing ulang scene' })
  }
})

router.post('/batches/:id/merge', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    if (!batchMilik(id, req.user!.id)) return res.status(404).json({ error: 'Batch tidak ditemukan' })
    // Background sama seperti Drama Cina: 202 + polling, tanpa timeout.
    const antre = antrekanMergeBatch(id)
    if (antre.ok === false) return res.status(antre.status).json({ error: antre.error })
    res.status(202).json({ batch: publik(batchMilik(id, req.user!.id)), merge_status: antre.merge_status })
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Gagal menggabung scene' })
  }
})

export default router
