// ─── Drama Cina: antrean batch di server ────────────────────────────────────
// Memakai mesin worker yang sama dengan ARKX Animasi (animasi_batch), dengan
// mode 'dracin': tanpa TTS/subtitle, dialog + lip sync dari model video,
// foto referensi per tokoh per scene (mediaByScene).
// POST /batches                 → buat batch
// GET  /batches                 → daftar milik user
// GET  /batches/:id             → detail + status scene
// POST /batches/:id/stop        → berhenti kooperatif
// POST /batches/:id/retry-scene → ulangi satu scene gagal
// POST /batches/:id/finishing-ulang → finishing ulang watermark scene done
// POST /batches/:id/merge       → gabungkan scene done (minimal 2)
import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { getLicenseState } from '../lib/license.js'
import { antrekanFinishingUlangScene, antrekanUlangSceneBatch, batchAktifUntukMode, antrekanMergeBatch, kickAnimasiBatch, type AnimasiInput, type MediaTokoh } from '../lib/animasiWorker.js'
import { SHORTS_SUB_COLORS } from '../lib/shortsWorker.js'
import { cekSaldoUntukGenerate } from './nexabotWallet.js'
import { bolehRetrySceneDracin, batchMasihMemprosesDracin, MAKS_PROMPT_SCENE_DRACIN } from '../../shared/dracinSafety.js'

const router = Router()
/** Kontrak episode Drama Cina: tepat 6 scene × tepat 15 detik. */
const JUMLAH_SCENE = 6
const DURASI_SCENE = 15
/** Prompt video per scene maks 12.000 karakter; lebih = ditolak, bukan dipotong diam-diam. */
const MAKS_PROMPT = MAKS_PROMPT_SCENE_DRACIN // sisipan worker ditampung batas payload dracin 14.000
/** Referensi sheet per scene maks 5 (batas ingredients i2v). */
const MAKS_MEDIA_PER_SCENE = 5

const teks = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** URL sheet valid: https, ada host, tanpa kredensial, maks 2000 karakter. */
function urlSheetValid(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const u = v.trim()
  if (!u || u.length > 2000) return null
  try {
    const parsed = new URL(u)
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) return null
    return u
  } catch {
    return null
  }
}

/**
 * Normalisasi mediaByScene ke daftar pasangan TERURUT per scene.
 * Kontrak yang diterima (keduanya):
 *   baru: mediaByScene[idx] = [{tokohId: 'c2', url: 'https://...'}, ...]
 *         urutan array = urutan cast di prompt (cast bisa c2,c1);
 *   lama: mediaByScene[idx] = {c2: 'https://...', c1: 'https://...'}
 *         urutan kunci JSON dipertahankan apa adanya.
 * URL tidak valid / bukan https / tokohId rusak / duplikat TIDAK dibuang
 * diam-diam: seluruh request ditolak 400 menyebut scene + tokohnya,
 * supaya sheet yang gagal terkirim tidak berubah jadi wajah tak konsisten.
 */
function normalisasiMediaByScene(
  mentah: unknown,
): { ok: true; mediaByScene: MediaTokoh[][] } | { ok: false; error: string } {
  if (mentah === undefined || mentah === null) {
    return { ok: true, mediaByScene: Array.from({ length: JUMLAH_SCENE }, () => []) }
  }
  if (!Array.isArray(mentah)) {
    return { ok: false, error: 'mediaByScene harus berupa array per scene.' }
  }
  if (mentah.length > JUMLAH_SCENE) {
    return { ok: false, error: `mediaByScene melebihi ${JUMLAH_SCENE} scene.` }
  }
  const mediaByScene: MediaTokoh[][] = []
  for (let i = 0; i < JUMLAH_SCENE; i++) {
    const perScene = mentah[i]
    const pasangan: Array<[string, unknown]> = []
    if (perScene === undefined || perScene === null) {
      mediaByScene.push([])
      continue
    } else if (Array.isArray(perScene)) {
      for (const item of perScene) {
        if (!item || typeof item !== 'object') {
          return { ok: false, error: `Media scene ${i + 1} tidak valid: tiap entri harus {tokohId, url}.` }
        }
        pasangan.push([String((item as any).tokohId ?? ''), (item as any).url])
      }
    } else if (typeof perScene === 'object') {
      pasangan.push(...Object.entries(perScene as Record<string, unknown>))
    } else {
      return { ok: false, error: `Media scene ${i + 1} tidak valid: harus array pasangan {tokohId, url} atau objek per tokoh.` }
    }
    if (pasangan.length > MAKS_MEDIA_PER_SCENE) {
      return { ok: false, error: `Media scene ${i + 1} melebihi ${MAKS_MEDIA_PER_SCENE} referensi tokoh.` }
    }
    const terlihat = new Set<string>()
    const daftar: MediaTokoh[] = []
    for (const [tokohId, url] of pasangan) {
      if (!/^[A-Za-z0-9_-]{1,20}$/.test(tokohId)) {
        return { ok: false, error: `Media scene ${i + 1} tokoh "${tokohId}" tidak valid: tokohId tidak dikenali.` }
      }
      if (terlihat.has(tokohId)) {
        return { ok: false, error: `Media scene ${i + 1} tokoh ${tokohId} dikirim lebih dari sekali.` }
      }
      terlihat.add(tokohId)
      const u = urlSheetValid(url)
      if (!u) {
        return { ok: false, error: `Media scene ${i + 1} tokoh ${tokohId} tidak valid: URL sheet harus https yang benar.` }
      }
      daftar.push({ tokohId, url: u })
    }
    mediaByScene.push(daftar)
  }
  return { ok: true, mediaByScene }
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
  // Layak gabung = bersih exact ATAU seam-blur berlabel Peringatan,
  // sama seperti sceneLayakGabung worker dan paparan unduh per scene.
  // Menghitung bersih-exact saja menyembunyikan gabungan yang sah
  // (batch done, merged_url ada, tetapi tidak pernah tampil).
  const sceneLayak = scenes.filter((x) => x.status === 'done' && x.final_url && (x.watermark_bersih === 1 || String(x.error || '').startsWith('Peringatan: watermark')))
  // Seam-blur berlabel peringatan (pojok diblur seperti menu Watermark
  // Remover) boleh tampil & tergabung dengan label tidak-bersih; yang
  // disembunyikan hanya final tanpa bukti yang tidak berlabel seam.
  const adaBelumBersih = scenes.some((x) => x.status === 'done' && x.final_url && x.watermark_bersih !== 1 && !String(x.error || '').startsWith('Peringatan: watermark'))
  return {
    id: row.id,
    status: row.status,
    error: row.error || '',
    // Gabungan hanya diserahkan bila semua scene final-nya terbukti
    // bersih; gabungan lama dari scene berwatermark disembunyikan.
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
      error: x.status === 'done' && x.final_url && x.watermark_bersih !== 1 && !seamDiblur
        ? 'Hasil lama scene ini belum terbukti bersih watermark — tekan Ulangi untuk finishing ulang tanpa potong saldo baru.'
        : (x.error || ''),
      // Download utama HANYA final_url (hasil bersih tanpa watermark +
      // finishing). video_url mentah upstream berwatermark sengaja tidak
      // diserahkan ke klien — dulu UI memakainya sebagai fallback unduh
      // sehingga scene yang final-nya belum jadi bisa diunduh berwatermark.
      // final_url lama tanpa bukti bersih (berwatermark) tidak
      // diserahkan untuk diunduh/digabung/Hasil Saya; scene ditandai
      // error supaya tombol Ulangi (finishing ulang) muncul.
      final_url: x.watermark_bersih === 1 || seamDiblur ? (x.final_url || '') : '',
      watermark_bersih: x.watermark_bersih === 1,
      // Bukti skor template cleaner baru; kosong = klaim bersih lama
      // (pra-d62f0e1) yang tidak boleh dipercaya buta.
      watermark_terverifikasi_skor: !!x.watermark_skor_pada,
      perlu_finishing_ulang: x.status === 'done' && !!x.final_url && ((x.watermark_bersih === 1 && !x.watermark_skor_pada) || seamDiblur),
      finishing_ulang: x.finishing_ulang === 1,
      status: x.status === 'done' && x.final_url && x.watermark_bersih !== 1 && !seamDiblur ? 'error' : x.status,
      video_url: '',
      }
    }),
  }
}

function batchMilik(id: number, userId: number): any | null {
  return (db.prepare('SELECT * FROM animasi_batch WHERE id = ? AND user_id = ?').get(id, userId) as any) || null
}

router.post('/batches', authenticateToken, requireProDracin, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    // Satu episode Drama Cina aktif per user; batch ARKX Animasi yang
    // berjalan tidak memblokir Drama Cina (lane kosong harus terisi).
    if (batchAktifUntukMode(userId, 'dracin')) return res.status(429).json({ error: 'Masih ada episode Drama Cina yang sedang diproses — tunggu selesai atau hentikan dulu.' })

    const scenesRaw = Array.isArray(req.body?.scenes) ? req.body.scenes : []
    if (scenesRaw.length !== JUMLAH_SCENE) {
      return res.status(400).json({ error: `Drama Cina harus tepat ${JUMLAH_SCENE} scene per episode (diterima ${scenesRaw.length}).` })
    }
    if (Number(req.body?.duration) !== DURASI_SCENE) {
      return res.status(400).json({ error: `Durasi tiap scene Drama Cina harus tepat ${DURASI_SCENE} detik.` })
    }
    const scenes: AnimasiInput['scenes'] = []
    for (let i = 0; i < scenesRaw.length; i++) {
      const x = scenesRaw[i]
      // Prompt disimpan UTUH (tanpa slice): yang melebihi batas ditolak
      // eksplisit supaya dialog/beat di ekor prompt tidak hilang diam-diam.
      const prompt = typeof x?.video_prompt === 'string' ? x.video_prompt : ''
      if (!prompt.trim()) {
        return res.status(400).json({ error: `Prompt video scene ${i + 1} wajib diisi.` })
      }
      if (prompt.length > MAKS_PROMPT) {
        return res.status(400).json({ error: `Prompt video scene ${i + 1} terlalu panjang (${prompt.length} karakter, maks ${MAKS_PROMPT.toLocaleString('id-ID')}). Persingkat prompt scene itu lalu coba lagi.` })
      }
      scenes.push({
        scene: Number(x?.scene) || i + 1,
        role: teks(x?.role, 40) || (i === 0 ? 'Hook' : 'Scene'),
        voiceover: teks(x?.voiceover, 2500),
        video_prompt: prompt,
      })
    }

    const media = normalisasiMediaByScene(req.body?.mediaByScene)
    if (media.ok === false) return res.status(400).json({ error: media.error })
    const mediaByScene = media.mediaByScene

    // Cek saldo total di muka (6 scene × tarif otoritatif; admin/Unlimited/
    // Booster gratis sesuai logika potong per scene worker) supaya batch
    // tidak dibuat lalu mati di tengah karena saldo habis.
    const barisUser = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role: string } | undefined
    const cekSaldo = cekSaldoUntukGenerate(userId, 'i2v', JUMLAH_SCENE, {
      admin: barisUser?.role === 'admin',
      label: `${JUMLAH_SCENE} scene Drama Cina`,
    })
    if (!cekSaldo.ok) {
      return res.status(402).json({ error: cekSaldo.error, balance: cekSaldo.balance, required: cekSaldo.required })
    }

    const input: AnimasiInput = {
      scenes,
      aspectRatio: req.body?.aspectRatio === '16:9' ? '16:9' : '9:16',
      // Dikunci Omni Flash 1.2 — omni_lama lewat API tidak diterima untuk
      // Drama Cina, apa pun yang dikirim client.
      model: 'omni_flash',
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
      duration: DURASI_SCENE,
      mode: 'dracin',
      mediaByScene,
      // Snapshot episode untuk pemulihan sesudah reload (batas ukuran
      // supaya input_json tidak membengkak; snapshot rusak = abaikan).
      episode: (() => {
        try {
          const ep = req.body?.episode
          if (!ep || typeof ep !== 'object') return undefined
          return JSON.stringify(ep).length <= 300_000 ? ep : undefined
        } catch { return undefined }
      })(),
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
  // Filter mode di SQL SEBELUM LIMIT (tabel dipakai bersama ARKX
  // Animasi): dulu 20 batch terakhir diambil lalu disaring di JS,
  // jadi batch animasi yang lebih baru bisa mendorong episode Drama
  // Cina keluar daftar dan Hasil Saya kosong padahal hasilnya ada.
  const rows = db.prepare(
    "SELECT * FROM animasi_batch WHERE user_id = ? AND json_extract(input_json, '$.mode') = 'dracin' ORDER BY id DESC LIMIT 20",
  ).all(req.user!.id) as any[]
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
    const keputusan = bolehRetrySceneDracin(row.status, scene.status, semuaStatus, scene.watermark_bersih === 1)
    if (!keputusan.boleh) return res.status(409).json({ error: keputusan.alasan })
    // Antre ulang atomik + rencana uangnya:
    // - scene berbayar berjob (sukses tapi gagal unduh/simpan, timeout
    //   poll, stop sesudah job dibuat) → REKONSILIASI job yang sama,
    //   usage/job dipertahankan, tanpa potong/submit baru. Dulu scene
    //   seperti ini terkunci 409 selamanya: sudah bayar, tanpa video.
    // - usage sudah direfund/belum dipotong → submit baru.
    // - usage terpotong tanpa job tercatat → tetap terkunci admin.
    // Helper memeriksa ulang semua keadaan di dalam satu transaksi,
    // jadi retry ganda/stop/finalisasi worker tidak bisa menyela.
    const antre = antrekanUlangSceneBatch(id, idx, { bolehSaatBatchJalan: true })
    if (antre.ok === false) return res.status(antre.status).json({ error: antre.error })
    kickAnimasiBatch()
    res.json({ batch: publik(batchMilik(id, userId)), retry_mode: antre.rencana })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Gagal mengulang scene' })
  }
})

router.post('/batches/:id/finishing-ulang', authenticateToken, requireProDracin, (req: AuthRequest, res: Response) => {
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

router.post('/batches/:id/merge', authenticateToken, requireProDracin, (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    const row = batchMilik(id, req.user!.id)
    if (!row) return res.status(404).json({ error: 'Batch tidak ditemukan' })
    // Background: klik Gabung langsung kembali (202), worker yang menggabung,
    // klien polling GET batch. Dulu request menunggu ffmpeg selesai
    // dan timeout (insiden 28 Des 2026 18:21 WIB).
    const antre = antrekanMergeBatch(id)
    if (antre.ok === false) return res.status(antre.status).json({ error: antre.error })
    res.status(202).json({ batch: publik(batchMilik(id, req.user!.id)), merge_status: antre.merge_status })
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Gagal menggabung scene' })
  }
})

export default router
