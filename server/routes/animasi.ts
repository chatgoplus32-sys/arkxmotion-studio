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
import { antrekanFinishingUlangScene, antrekanMergeBatch, antrekanUlangSceneBatch, batchAktifUntukMode, kickAnimasiBatch, preflightMusikAnimasi, type AnimasiInput } from '../lib/animasiWorker.js'
import { buatCachePreviewVoice, buatVoiceoverNexabot, NEXABOT_TTS_VOICE_SET } from '../lib/nexabotNaturalTts.js'
import { SHORTS_SUB_COLORS } from '../lib/shortsWorker.js'
import { cekSaldoUntukGenerate } from './nexabotWallet.js'

const router = Router()
const JUMLAH_SCENE_SAH = [3, 4, 6]
const DURASI_SCENE = 15
const MAKS_KARAKTER_VOICEOVER = 250
const MAKS_KATA_VOICEOVER = 33

/** Gerbang Pro server (halaman ARKX Animasi juga di belakang ProRoute).
 *  Tanpa ini, akun free bisa memanggil API langsung dan melewati halaman. */
function requireProAnimasi(req: AuthRequest, res: Response, next: NextFunction) {
  const uid = req.user?.id
  if (!uid) return gagal(res, 401, 'Login dulu untuk memakai ARKX Animasi.')
  const row = db.prepare('SELECT role, plan FROM users WHERE id = ?').get(uid) as { role: string; plan: string } | undefined
  const isPro = row?.role === 'admin' || row?.plan === 'pro'
  if (!isPro) {
    return gagalKode(res, 403, 'pro_required', 'ARKX Animasi hanya untuk member Pro. Upgrade dulu untuk membuat batch.')
  }
  const lic = getLicenseState(uid)
  if (lic.kind === 'MONTHLY_LICENSE' && !lic.isActive) {
    return gagalKode(res, 403, 'license_expired', 'Lisensi bulananmu sudah kedaluwarsa. Perpanjang lisensi untuk memakai ARKX Animasi lagi.')
  }
  next()
}

const teks = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const urlHttps = (v: unknown): string => {
  const u = teks(v, 2000)
  return /^https:\/\//i.test(u) ? u : ''
}

/** Semua error route ini { error, message }: message manusia untuk UI
 *  (data.message), error dipertahankan untuk klien lama; kode mesin
 *  (pro_required/license_expired) selalu berpasangan pesan manusia. */
function gagal(res: Response, status: number, pesan: string, extra: Record<string, unknown> = {}) {
  return res.status(status).json({ error: pesan, message: pesan, ...extra })
}
function gagalKode(res: Response, status: number, kode: string, pesan: string) {
  return res.status(status).json({ error: kode, message: pesan })
}

/** Batch Animasi aktif LAIN milik user: retry/finishing/merge batch
 *  lama tidak menumpuk di atas batch yang sedang diproses (cek yang
 *  sama seperti pembuatan; batch itu sendiri dikecualikan, episode
 *  Drama Cina tidak memblokir Animasi). */
function adaBatchAktifLain(userId: number, kecualiId: number): boolean {
  const row = db.prepare(
    `SELECT id FROM animasi_batch
     WHERE user_id = ? AND id <> ?
       AND COALESCE(json_extract(input_json, '$.mode'), 'animasi') <> 'dracin'
       AND (status IN ('queued','running','stopping') OR merge_status IN ('queued','running'))
     LIMIT 1`,
  ).get(userId, kecualiId)
  return !!row
}
const PESAN_BATCH_AKTIF_LAIN =
  'Masih ada batch ARKX Animasi lain yang sedang diproses — tunggu selesai atau hentikan dulu sebelum mengulang/menggabung batch lama ini.'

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
  // Filter mode: batch Drama Cina milik sendiri tidak bisa diakses/
  // di-retry/di-merge lewat route ARKX Animasi (dan sebaliknya).
  // Batch lama tanpa field mode = animasi (perilaku asal).
  return (db.prepare(
    "SELECT * FROM animasi_batch WHERE id = ? AND user_id = ? AND COALESCE(json_extract(input_json, '$.mode'), 'animasi') <> 'dracin'",
  ).get(id, userId) as any) || null
}

router.post('/batches', authenticateToken, requireProAnimasi, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    // Satu batch Animasi aktif per user; episode Drama Cina yang berjalan
    // tidak memblokir Animasi (lane kosong harus terisi, bukan menunggu).
    if (batchAktifUntukMode(userId, 'animasi')) return gagal(res, 429, 'Masih ada batch ARKX Animasi yang sedang diproses — tunggu selesai atau hentikan dulu.')

    // Batas server = batas UI (P0): scene hanya 3/4/6, durasi terkunci
    // 15 detik/scene, voiceover maks 250 karakter/33 kata. API langsung
    // tidak bisa membuat 12 scene x 60 detik seharga flat per scene.
    // Omni Lama (10 dtk) tidak lagi diterima untuk batch BARU Animasi/
    // Narasi Bebas: voiceover 33 kata dirancang untuk 15 detik dan harga
    // per scene sama Rp150, jadi model itu hanya memberi hasil lebih
    // pendek dengan durasi tidak konsisten. Batch lama omni_lama yang
    // sudah tersimpan tetap terbaca (GET) dan diproses worker apa adanya.
    const scenesRaw = Array.isArray(req.body?.scenes) ? req.body.scenes : []
    if (!JUMLAH_SCENE_SAH.includes(scenesRaw.length)) {
      return gagal(res, 400, `Jumlah scene harus 3, 4, atau 6 (diterima ${scenesRaw.length}).`)
    }
    if (req.body?.duration != null && Number(req.body.duration) !== DURASI_SCENE) {
      return gagal(res, 400, `Durasi tiap scene terkunci ${DURASI_SCENE} detik.`)
    }
    if (req.body?.model != null && req.body.model !== 'omni_flash') {
      return gagal(res, 400, 'Model batch ARKX Animasi dikunci Omni Flash 1.2 (15 detik/scene). Omni Lama 10 detik tidak tersedia untuk Narasi Bebas karena voiceover 33 kata tidak muat dalam 10 detik.')
    }
    const scenes: Array<{ scene: number; role: string; voiceover: string; video_prompt: string }> = []
    for (let i = 0; i < scenesRaw.length; i++) {
      const x = scenesRaw[i]
      const voiceover = typeof x?.voiceover === 'string' ? x.voiceover.trim() : ''
      if (!voiceover) return gagal(res, 400, `Voiceover scene ${i + 1} wajib diisi.`)
      if (voiceover.length > MAKS_KARAKTER_VOICEOVER) {
        return gagal(res, 400, `Voiceover scene ${i + 1} terlalu panjang (${voiceover.length} karakter, maks ${MAKS_KARAKTER_VOICEOVER}).`)
      }
      const kata = voiceover.split(/\s+/).filter(Boolean).length
      if (kata > MAKS_KATA_VOICEOVER) {
        return gagal(res, 400, `Voiceover scene ${i + 1} ${kata} kata — maks ${MAKS_KATA_VOICEOVER} kata agar pas dibacakan.`)
      }
      const videoPrompt = teks(x?.video_prompt, 4000)
      if (!videoPrompt) return gagal(res, 400, `Prompt video scene ${i + 1} wajib diisi.`)
      scenes.push({
        scene: Number(x?.scene) || i + 1,
        role: teks(x?.role, 40) || (i === 0 ? 'Hook' : 'Scene'),
        voiceover,
        video_prompt: videoPrompt,
      })
    }

    const useFixedVoice = req.body?.useFixedVoice === true
    const voice = teks(req.body?.voice, 60)
    // Voice-over = Natural TTS bawaan NexaBot (keputusan user 2027-01-02),
    // bukan Gemini: validasi ke daftar voice NexaBot yang sama dengan menu
    // VoiceOver. `delivery` legacy Gemini TTS diterima demi batch/client
    // lama tetapi diabaikan — endpoint tts NexaBot tidak menerimanya.
    if (useFixedVoice && !NEXABOT_TTS_VOICE_SET.has(voice)) {
      return gagal(res, 400, 'Pilih voice narator Natural TTS NexaBot yang valid dulu')
    }
    const delivery = 'natural'
    const subStyleRaw = teks(req.body?.subStyle, 40) || 'karaoke'
    const subStyle = ['karaoke', 'bold', 'box', 'neon', 'classic', 'none'].includes(subStyleRaw) ? subStyleRaw : 'karaoke'

    const input: AnimasiInput = {
      scenes,
      aspectRatio: req.body?.aspectRatio === '16:9' ? '16:9' : '9:16',
      model: 'omni_flash',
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
      duration: DURASI_SCENE,
      musicDiGabungan: true,
    }

    // Preflight musik SEBELUM batch dibuat/dibayar: URL musik yang
    // dikirim tetapi tidak valid https dulu diam-diam dibuang (user
    // mengira ada musik), dan file rusak/kedaluwarsa baru ketahuan
    // saat merge sesudah semua scene dibayar. Sekarang ditolak jelas
    // di sini — belum ada batch, belum ada potongan saldo.
    if (req.body?.musicUrl && !input.musicUrl) {
      return gagal(res, 400, 'URL musik latar tidak valid (harus https) — periksa file musiknya, batch belum dibuat dan saldo belum dipotong.')
    }
    if (input.musicUrl) {
      try {
        await preflightMusikAnimasi(input.musicUrl)
      } catch (e: any) {
        return gagal(res, 422, e?.message || 'Musik latar tidak lolos pemeriksaan — ganti file musiknya, batch belum dibuat dan saldo belum dipotong.')
      }
    }

    // Cek saldo total di muka (N scene x Rp150; admin/Unlimited/Booster
    // gratis sesuai logika potong per scene worker) — batch tidak dibuat
    // lalu mati di tengah karena saldo hanya cukup sebagian scene.
    const barisUser = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role: string } | undefined
    const cekSaldo = cekSaldoUntukGenerate(userId, input.karakterUrl ? 'i2v' : 't2v', scenes.length, {
      admin: barisUser?.role === 'admin',
      label: `${scenes.length} scene ARKX Animasi`,
    })
    if (!cekSaldo.ok) {
      return gagal(res, 402, cekSaldo.error, { balance: cekSaldo.balance, required: cekSaldo.required })
    }

    // Preflight musik di atas async: cek batch aktif diulang tepat
    // sebelum INSERT supaya dua POST bersamaan tidak sama-sama lolos
    // gerbang satu-batch-aktif (dobel bayar).
    if (batchAktifUntukMode(userId, 'animasi')) return gagal(res, 429, 'Masih ada batch ARKX Animasi yang sedang diproses — tunggu selesai atau hentikan dulu.')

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
    gagal(res, 500, e?.message || 'Gagal membuat batch')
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
  if (!row) return gagal(res, 404, 'Batch tidak ditemukan')
  res.json({ batch: publik(row) })
})

router.post('/batches/:id/stop', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  const row = batchMilik(id, req.user!.id)
  if (!row) return gagal(res, 404, 'Batch tidak ditemukan')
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
    if (!row) return gagal(res, 404, 'Batch tidak ditemukan')
    if (adaBatchAktifLain(userId, id)) return gagal(res, 429, PESAN_BATCH_AKTIF_LAIN)
    // Antre ulang atomik yang sama dengan Drama Cina (worker bersama):
    // scene berbayar berjob direkonsiliasi (poll/unduh job yang sama,
    // tanpa potong/submit baru), bukan terkunci 409 selamanya. ARKX
    // Animasi tetap tidak mengantrekan retry selagi batch berjalan.
    const antre = antrekanUlangSceneBatch(id, idx, { bolehSaatBatchJalan: false })
    if (antre.ok === false) return gagal(res, antre.status, antre.error)
    kickAnimasiBatch()
    res.json({ batch: publik(batchMilik(id, userId)), retry_mode: antre.rencana })
  } catch (e: any) {
    gagal(res, 500, e?.message || 'Gagal mengulang scene')
  }
})

router.post('/batches/:id/finishing-ulang', authenticateToken, requireProAnimasi, (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const id = Number(req.params.id)
    const idx = Number(req.body?.idx)
    if (!batchMilik(id, userId)) return gagal(res, 404, 'Batch tidak ditemukan')
    if (adaBatchAktifLain(userId, id)) return gagal(res, 429, PESAN_BATCH_AKTIF_LAIN)
    // Finishing ulang scene done: unduh job asli + cleaner skor
    // template, tanpa potong saldo baru, member+admin sama. File lama
    // hanya diganti bila pengganti terverifikasi bersih.
    const antre = antrekanFinishingUlangScene(id, idx)
    if (antre.ok === false) return gagal(res, antre.status, antre.error)
    kickAnimasiBatch()
    res.json({ batch: publik(batchMilik(id, userId)), retry_mode: antre.rencana })
  } catch (e: any) {
    gagal(res, 500, e?.message || 'Gagal finishing ulang scene')
  }
})

router.post('/batches/:id/merge', authenticateToken, requireProAnimasi, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    const row = batchMilik(id, req.user!.id)
    if (!row) return gagal(res, 404, 'Batch tidak ditemukan')
    if (adaBatchAktifLain(req.user!.id, id)) return gagal(res, 429, PESAN_BATCH_AKTIF_LAIN)
    // Anti jalan buntu musik: merge gagal karena musik tidak memaksa
    // bayar ulang scene — gabung tanpa musik, atau ganti musik
    // (di-preflight dulu) lalu gabung. Scene selesai tidak disentuh.
    const tanpaMusik = req.body?.tanpaMusik === true
    const musicUrlBaruMentah = typeof req.body?.musicUrl === 'string' ? req.body.musicUrl.trim() : ''
    let musicUrlBaru = ''
    if (!tanpaMusik && musicUrlBaruMentah) {
      musicUrlBaru = urlHttps(musicUrlBaruMentah)
      if (!musicUrlBaru) {
        return gagal(res, 400, 'URL musik pengganti tidak valid (harus https) — scene selesai tidak perlu dibayar ulang, periksa file musiknya atau gabungkan tanpa musik.')
      }
      try {
        await preflightMusikAnimasi(musicUrlBaru)
      } catch (e: any) {
        return gagal(res, 422, e?.message || 'Musik pengganti tidak lolos pemeriksaan — gabungkan tanpa musik atau pilih file lain, scene tidak perlu dibayar ulang.')
      }
    } else if (!tanpaMusik) {
      // Gabung ulang musik yang sama: preflight dulu supaya kegagalan
      // musik langsung jelas + opsi keluarnya, bukan antre merge yang
      // gagal lagi di background tanpa jalan keluar.
      let inputLama: any = null
      try { inputLama = JSON.parse(row.input_json || '{}') } catch { inputLama = null }
      const musikLama = typeof inputLama?.musicUrl === 'string' ? inputLama.musicUrl : ''
      if (musikLama && inputLama?.musicDiGabungan === true) {
        try {
          await preflightMusikAnimasi(musikLama)
        } catch (e: any) {
          return gagal(res, 422, `Musik latar batch ini tidak bisa dipakai lagi (${String(e?.message || e).slice(0, 200)}) Scene tetap selesai dan tidak perlu dibayar ulang — gabungkan tanpa musik, atau ganti musiknya lalu gabungkan lagi.`, { code: 'musik_gagal' })
        }
      }
    }
    // Background sama seperti Drama Cina: 202 + polling, tanpa timeout.
    const antre = antrekanMergeBatch(id, { tanpaMusik, musicUrlBaru: musicUrlBaru || undefined })
    if (antre.ok === false) return gagal(res, antre.status, antre.error)
    res.status(202).json({ batch: publik(batchMilik(id, req.user!.id)), merge_status: antre.merge_status })
  } catch (e: any) {
    gagal(res, 400, e?.message || 'Gagal menggabung scene')
  }
})

// Preview suara narator Narasi Bebas: Natural TTS NexaBot yang sama dengan
// voice-over batch (bukan Gemini). Teks contoh TETAP di server dan rate
// limit per user, jadi endpoint ini tidak bisa dipakai sebagai TTS gratis
// teks bebas; tidak ada potongan saldo (preview sebelumnya juga hanya
// memakai kuota, bukan saldo). Admin = member Pro.
const PREVIEW_RATE_WINDOW_MS = 10 * 60 * 1000
const PREVIEW_RATE_LIMIT = 6
const previewRateBuckets = new Map<number, { start: number; count: number }>()
// Cache preview per voice (teks contoh tetap): preview berulang voice
// yang sama tidak submit TTS baru dan tidak membakar lane NexaBot;
// rate limit hanya untuk cache miss. Admin = member Pro.
const cachePreviewVoice = buatCachePreviewVoice()
router.post('/voice-preview', authenticateToken, requireProAnimasi, async (req: AuthRequest, res: Response) => {
  const voice = teks(req.body?.voice, 60)
  if (!NEXABOT_TTS_VOICE_SET.has(voice)) {
    return gagal(res, 400, 'Pilih voice narator Natural TTS NexaBot yang valid dulu')
  }
  const userId = req.user!.id
  try {
    const { wav, dariCache } = await cachePreviewVoice.ambil(voice, async () => {
      // Hanya cache miss yang kena rate limit + submit TTS baru.
      const now = Date.now()
      const bucket = previewRateBuckets.get(userId)
      if (!bucket || now - bucket.start >= PREVIEW_RATE_WINDOW_MS) {
        previewRateBuckets.set(userId, { start: now, count: 1 })
      } else if (bucket.count >= PREVIEW_RATE_LIMIT) {
        const e = new Error('Preview suara terlalu sering — tunggu sebentar lalu coba lagi.') as Error & { status?: number }
        e.status = 429
        throw e
      } else {
        bucket.count += 1
      }
      return buatVoiceoverNexabot(
        `Halo, ini contoh suara ${voice} dari Natural TTS NexaBot. Suara ini akan dipakai tetap untuk semua scene narasi kamu.`,
        voice,
      )
    })
    res.setHeader('Content-Type', 'audio/wav')
    res.setHeader('Content-Length', String(wav.byteLength))
    res.setHeader('Cache-Control', 'no-store, private')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Preview-Cache', dariCache ? 'hit' : 'miss')
    res.send(wav)
  } catch (e: any) {
    if (e?.status === 429) return gagal(res, 429, e.message)
    gagal(res, 502, e?.message || 'Preview suara NexaBot Natural TTS gagal dibuat.')
  }
})

export default router
