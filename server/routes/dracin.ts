// ─── Drama Cina: antrean batch di server ────────────────────────────────────
// Memakai mesin worker yang sama dengan ARKX Animasi (animasi_batch), dengan
// mode 'dracin': tanpa TTS, dialog + lip sync dari model video, subtitle
// Indonesia dibakar di finishing dari timestamp dialog snapshot,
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
import { checkArkxRateLimit } from '../lib/arkxApi.js'
import { bacaDraftDracin, simpanDraftDracin, hapusDraftDracin } from '../lib/dracinDraft.js'

const router = Router()

/** clientBatchId sah: 8-80 karakter aman; selain itu dianggap tidak ada. */
export function normalisasiClientBatchIdDracin(v: unknown): string {
  const mentah = typeof v === 'string' ? v.trim() : ''
  return /^[A-Za-z0-9_-]{8,80}$/.test(mentah) ? mentah : ''
}

/** Subtitle terbakar default nyala; hanya boolean false yang mematikan. */
export function subtitleDracinDariBody(v: unknown): boolean {
  return v !== false
}

/** Mode storyboard per shot sudah dihapus: batch baru format itu ditolak. */
export function formatStoryboardDitolakDracin(v: unknown): boolean {
  return v === 'storyboard'
}

/** Kontrak episode Drama Cina: tepat 6 scene × tepat 15 detik. */
const JUMLAH_SCENE = 6
const DURASI_SCENE = 15
/** Prompt video per scene maks 12.000 karakter; lebih = ditolak, bukan dipotong diam-diam. */
const MAKS_PROMPT = MAKS_PROMPT_SCENE_DRACIN // sisipan worker ditampung batas payload dracin 14.000
/** Referensi sheet per scene maks 5 (batas ingredients i2v). */
const MAKS_MEDIA_PER_SCENE = 5

const teks = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Batas voiceover/dialog per scene; lebih = ditolak eksplisit, bukan dipotong diam-diam. */
const MAKS_VOICEOVER = 2500

/**
 * Semua error route ini berbentuk { error, message } dengan message
 * manusia yang bisa langsung ditampilkan UI (data.message). `error`
 * dipertahankan sama persis untuk klien lama yang membaca data.error;
 * untuk kode mesin (pro_required/license_expired) error = kode dan
 * message = kalimat manusia, tidak pernah kode mentah saja.
 */
function gagal(res: Response, status: number, pesan: string, extra: Record<string, unknown> = {}) {
  return res.status(status).json({ error: pesan, message: pesan, ...extra })
}
function gagalKode(res: Response, status: number, kode: string, pesan: string) {
  return res.status(status).json({ error: kode, message: pesan })
}

/** Error tak terduga: detail hanya ke log server, klien dapat pesan
 *  generik (pesan DB/internal tidak bocor ke member). */
function gagalInternal(res: Response, konteks: string, e: unknown, pesan: string, status = 500) {
  console.error(`[dracin] ${konteks}:`, e)
  return gagal(res, status, pesan)
}

/**
 * Rate limit khusus Drama Cina per user (pola checkArkxRateLimit yang
 * sama dengan route lain): pembuatan batch + aksi berat (retry/
 * finishing/merge) dibatasi ketat, polling GET lebih longgar supaya
 * UI yang memantau progres tidak kena.
 */
function rateLimitDracin(aksi: string, maksPerMenit: number) {
  return (req: AuthRequest, res: Response, next: any) => {
    const rl = checkArkxRateLimit(`dracin:${aksi}:${req.user?.id ?? 'anon'}`, maksPerMenit)
    if (!rl.ok) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds))
      return gagal(res, 429, 'Terlalu banyak permintaan Drama Cina — coba lagi sebentar lagi.')
    }
    next()
  }
}

/**
 * Batch aktif LAIN milik user untuk mode ini (retry/finishing/merge
 * batch lama tidak boleh jalan bersamaan episode lain yang sedang
 * diproses — dulu cek satu-batch-aktif hanya di pembuatan, jadi
 * retry batch lama bisa menumpuk lane + belanja di atas episode baru).
 * Batch itu sendiri dikecualikan: retry scene di dalam batch yang
 * sedang berjalan tetap sah. Merge batch lain yang sedang antre/jalan
 * juga dihitung aktif (ffmpeg gabungan = kerja berat yang sama).
 */
function adaBatchAktifLain(userId: number, kecualiId: number): boolean {
  const row = db.prepare(
    `SELECT id FROM animasi_batch
     WHERE user_id = ? AND id <> ?
       AND json_extract(input_json, '$.mode') = 'dracin'
       AND (status IN ('queued','running','stopping') OR merge_status IN ('queued','running'))
     LIMIT 1`,
  ).get(userId, kecualiId)
  return !!row
}
const PESAN_BATCH_AKTIF_LAIN =
  'Masih ada episode Drama Cina lain yang sedang diproses — tunggu selesai atau hentikan dulu sebelum mengulang/menggabung batch lama ini.'

/** Tanda kutip dialog (lurus, lengkung, atau guillemet) berisi teks. */
const POLA_KUTIPAN_DIALOG = /["“”«»][^"“”«»]{2,}["“”«»]/
/** Label pembicara di awal baris/frasa: `Sari: ...` / `Narator: ...`. */
const POLA_LABEL_PEMBICARA = /(^|[.!?…]\s+|\n)\s*[A-ZÀ-Þ][\p{L}'’.-]{1,30}(?:\s+[A-ZÀ-Þ][\p{L}'’.-]{1,30}){0,2}\s*:/u

/**
 * Scene ini scene dialog? Longgar tapi nyata: snapshot episode
 * menyebut baris dialog (lines), atau prompt video memuat kutipan
 * dialog / blok DIALOG eksplisit. Kata "dialog" lepas di prompt
 * (mis. "dialog persis") TIDAK cukup — scene bisu/narasi sah tetap
 * boleh voiceover kosong.
 */
function sceneDialogDracin(prompt: string, episodeScene: any): boolean {
  if (Array.isArray(episodeScene?.lines) && episodeScene.lines.some((l: any) => String(l?.text || '').trim())) return true
  if (POLA_KUTIPAN_DIALOG.test(prompt)) return true
  if (/(^|\n)\s*(DIALOG|Dialog)\s*:/.test(prompt)) return true
  return false
}

/** Voiceover memuat dialog yang terdeteksi: kutipan, label pembicara, atau nama tokoh snapshot. */
function voiceoverAdaDialog(voiceover: string, namaTokoh: string[]): boolean {
  if (POLA_KUTIPAN_DIALOG.test(voiceover)) return true
  if (POLA_LABEL_PEMBICARA.test(voiceover)) return true
  const rendah = voiceover.toLowerCase()
  return namaTokoh.some((n) => n.length >= 2 && rendah.includes(n.toLowerCase()))
}

/**
 * Penanda versi draft dari klien (P0-3): epoch ms (number / string
 * angka) atau ISO string. Disimpan + dikembalikan apa adanya dalam
 * bentuk ternormalisasi (epoch ms number, atau ISO string) supaya
 * pemulihan bisa membandingkan draft lokal vs batch server dan tidak
 * menimpa draft Part 2 yang lebih baru. Nilai rusak = diabaikan
 * (field opsional, bukan alasan menolak batch berbayar).
 */
function normalisasiDraftUpdatedAt(v: unknown): number | string | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.floor(v)
  if (typeof v === 'string' && v.trim()) {
    const s = v.trim().slice(0, 64)
    if (/^\d+$/.test(s)) { const n = Number(s); return n > 0 ? n : undefined }
    const t = Date.parse(s)
    if (Number.isFinite(t)) return new Date(t).toISOString()
  }
  return undefined
}

/** Peta tokohId → URL https dari berbagai bentuk kiriman klien (record atau array pasangan). */
/** Maks entri peta sheet/foto per tokoh (tokoh sah maks 3; 20 longgar
 *  untuk varian id, tapi input_json tidak bisa dibengkakkan ribuan URL). */
const MAKS_ENTRI_PETA_TOKOH = 20

function petaUrlTokoh(mentah: unknown): Record<string, string> {
  const hasil: Record<string, string> = {}
  const tambah = (id: unknown, nilai: unknown) => {
    if (Object.keys(hasil).length >= MAKS_ENTRI_PETA_TOKOH) return
    const tokohId = String(id ?? '')
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(tokohId) || hasil[tokohId]) return
    // Nilai bisa URL string atau objek sheet {url, sidik} dari state halaman.
    const url = urlSheetValid(typeof nilai === 'string' ? nilai : (nilai as any)?.url)
    if (url) hasil[tokohId] = url
  }
  if (Array.isArray(mentah)) {
    for (const item of mentah) if (item && typeof item === 'object') tambah((item as any).tokohId ?? (item as any).id, item)
  } else if (mentah && typeof mentah === 'object') {
    for (const [id, nilai] of Object.entries(mentah as Record<string, unknown>)) tambah(id, nilai)
  }
  return hasil
}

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
  if (!uid) return gagal(res, 401, 'Login dulu untuk memakai Drama Cina.')
  const row = db.prepare('SELECT role, plan FROM users WHERE id = ?').get(uid) as { role: string; plan: string } | undefined
  const isPro = row?.role === 'admin' || row?.plan === 'pro'
  if (!isPro) return gagalKode(res, 403, 'pro_required', 'Drama Cina hanya untuk member Pro. Upgrade dulu untuk membuat episode.')
  const lic = getLicenseState(uid)
  if (lic.kind === 'MONTHLY_LICENSE' && !lic.isActive) {
    return gagalKode(res, 403, 'license_expired', 'Lisensi bulananmu sudah kedaluwarsa. Perpanjang lisensi untuk memakai Drama Cina lagi.')
  }
  next()
}

/** Input ringkas untuk daftar batch: judul + voiceover per scene saja
 *  (dipakai Hasil Saya), tanpa snapshot episode/prompt penuh. */
function inputRingkas(input: any): unknown {
  if (!input || typeof input !== 'object') return null
  return {
    mode: input.mode,
    aspectRatio: input.aspectRatio,
    duration: input.duration,
    subtitle: input.subtitle,
    draft_updated_at: input.draft_updated_at ?? null,
    scenes: Array.isArray(input.scenes)
      ? input.scenes.map((x: any) => ({ scene: x?.scene, role: x?.role, voiceover: x?.voiceover || '' }))
      : [],
    episode: {
      cerita: {
        judul: input.episode?.cerita?.judul || input.episode?.cerita?.title || '',
        title: input.episode?.cerita?.title || '',
      },
      episode: input.episode?.episode ?? null,
    },
  }
}

function publik(row: any, scenesSiap?: any[], opsi: { ringkas?: boolean } = {}) {
  let input: unknown = null
  try { input = row.input_json ? JSON.parse(row.input_json) : null } catch { input = null }
  const scenes = scenesSiap ?? db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? ORDER BY idx').all(row.id) as any[]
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
    // Penanda versi draft saat batch dibuat (P0-3): klien membandingkan
    // dengan draft lokalnya sebelum memulihkan snapshot, supaya draft
    // Part 2 yang lebih baru tidak tertimpa snapshot batch lama.
    draft_updated_at: (input as any)?.draft_updated_at ?? (input as any)?.episode?.draft_updated_at ?? null,
    input: opsi.ringkas ? inputRingkas(input) : input,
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
  // Filter mode: batch ARKX Animasi milik sendiri tidak bisa diakses/
  // di-retry/di-merge lewat route Drama Cina (dan sebaliknya).
  return (db.prepare(
    "SELECT * FROM animasi_batch WHERE id = ? AND user_id = ? AND json_extract(input_json, '$.mode') = 'dracin'",
  ).get(id, userId) as any) || null
}

// ─── Draft lintas perangkat ────────────────────────────────────────────────
// GET/PUT/DELETE /draft: draft terakhir milik pemilik token (judul/
// konsep/tokoh/rencana/scene + character sheet berbayar), supaya bisa
// dilanjut dari perangkat lain. Sengaja TANPA parameter user/batch:
// baris selalu dipilih dari token, jadi user lain maupun admin-bukan-
// pemilik tidak punya jalur membaca/menimpa draft orang (admin tetap
// jalur admin yang ada). Tanpa gerbang Pro/lisensi: membaca kembali
// draft + sheet yang sudah dibayar bukan generate baru, dan lisensi
// kedaluwarsa tidak boleh mengunci data pemiliknya sendiri. Admin =
// member: aturan yang sama persis.
router.get('/draft', authenticateToken, rateLimitDracin('draft', 120), (req: AuthRequest, res: Response) => {
  if (!req.user?.id) return gagal(res, 401, 'Login dulu untuk memuat draft Drama Cina.')
  res.setHeader('Cache-Control', 'no-store, private')
  res.json({ draft: bacaDraftDracin(req.user.id) })
})

router.put('/draft', authenticateToken, rateLimitDracin('draft', 120), (req: AuthRequest, res: Response) => {
  if (!req.user?.id) return gagal(res, 401, 'Login dulu untuk menyimpan draft Drama Cina.')
  const hasil = simpanDraftDracin(req.user.id, req.body?.draft ?? req.body)
  if (hasil.ok === false) {
    return gagal(res, hasil.status, hasil.error,
      hasil.draftServer ? { draft: hasil.draftServer } : {})
  }
  res.json({ ok: true, draft: hasil.draft })
})

router.delete('/draft', authenticateToken, rateLimitDracin('draft', 120), (req: AuthRequest, res: Response) => {
  if (!req.user?.id) return gagal(res, 401, 'Login dulu untuk menghapus draft Drama Cina.')
  res.json({ ok: true, terhapus: hapusDraftDracin(req.user.id) })
})

router.post('/batches', authenticateToken, requireProDracin, rateLimitDracin('buat', 30), (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    // Idempotensi pembuatan batch: klien mengirim clientBatchId yang sama
    // untuk percobaan submit yang sama (double-click/retry jaringan/
    // respons hilang). Replay mengembalikan batch yang sudah dibuat,
    // bukan episode berbayar kedua.
    const clientBatchId = normalisasiClientBatchIdDracin(req.body?.clientBatchId)
    if (clientBatchId) {
      const sudahAda = db.prepare(
        "SELECT * FROM animasi_batch WHERE user_id = ? AND json_extract(input_json, '$.mode') = 'dracin' AND json_extract(input_json, '$.clientBatchId') = ? ORDER BY id DESC LIMIT 1",
      ).get(userId, clientBatchId) as any
      if (sudahAda) return res.status(200).json({ batch: publik(sudahAda), idempotentReplay: true })
    }
    // Satu episode Drama Cina aktif per user; batch ARKX Animasi yang
    // berjalan tidak memblokir Drama Cina (lane kosong harus terisi).
    if (batchAktifUntukMode(userId, 'dracin')) return gagal(res, 429, 'Masih ada episode Drama Cina yang sedang diproses — tunggu selesai atau hentikan dulu.')

    const scenesRaw = Array.isArray(req.body?.scenes) ? req.body.scenes : []
    // Dua format sah: scene 6x15 detik (hemat) atau storyboard
    // 18 shot x 5 detik (kualitas, hard-cut hasil edit ffmpeg).
    // Mode storyboard per shot sudah dihapus dari produk: batch BARU
    // format storyboard ditolak; batch lama tetap bisa digabung worker.
    if (formatStoryboardDitolakDracin(req.body?.format)) {
      return gagal(res, 400, 'Mode storyboard per shot sudah tidak tersedia. Gunakan format scene 6 × 15 detik.')
    }
    const formatStoryboard = false
    const jumlahWajib = formatStoryboard ? JUMLAH_SCENE * 3 : JUMLAH_SCENE
    const durasiWajib = formatStoryboard ? 5 : DURASI_SCENE
    if (scenesRaw.length !== jumlahWajib) {
      return gagal(res, 400, formatStoryboard
        ? `Mode storyboard Drama Cina harus tepat ${jumlahWajib} shot per episode (diterima ${scenesRaw.length}).`
        : `Drama Cina harus tepat ${JUMLAH_SCENE} scene per episode (diterima ${scenesRaw.length}).`)
    }
    if (Number(req.body?.duration) !== durasiWajib) {
      return gagal(res, 400, `Durasi tiap ${formatStoryboard ? 'shot' : 'scene'} Drama Cina harus tepat ${durasiWajib} detik.`)
    }
    // Snapshot episode (bila dikirim) jadi konteks validasi dialog:
    // nama tokoh + baris dialog per scene. Bentuk rusak = abaikan
    // konteksnya, validasi prompt/voiceover tetap jalan.
    const epMentah = req.body?.episode && typeof req.body.episode === 'object' ? req.body.episode : null
    const namaTokoh: string[] = Array.isArray(epMentah?.tokoh)
      ? epMentah.tokoh.map((t: any) => String(t?.nama || '').trim()).filter(Boolean).slice(0, 20)
      : []
    const scenes: AnimasiInput['scenes'] = []
    for (let i = 0; i < scenesRaw.length; i++) {
      const x = scenesRaw[i]
      // Prompt disimpan UTUH (tanpa slice): yang melebihi batas ditolak
      // eksplisit supaya dialog/beat di ekor prompt tidak hilang diam-diam.
      const prompt = typeof x?.video_prompt === 'string' ? x.video_prompt : ''
      if (!prompt.trim()) {
        return gagal(res, 400, `Prompt video scene ${i + 1} wajib diisi.`)
      }
      if (prompt.length > MAKS_PROMPT) {
        return gagal(res, 400, `Prompt video scene ${i + 1} terlalu panjang (${prompt.length} karakter, maks ${MAKS_PROMPT.toLocaleString('id-ID')}). Persingkat prompt scene itu lalu coba lagi.`)
      }
      // Voiceover/dialog: tidak dipotong diam-diam (dulu slice 2500
      // membuang ekor dialog tanpa jejak), scene dialog wajib punya
      // voiceover, dan voiceover yang ada wajib memuat dialog yang
      // terdeteksi (kutipan / label pembicara / nama tokoh) supaya
      // scene berbayar tidak lahir bisu atau tanpa pembicara jelas.
      const voiceover = typeof x?.voiceover === 'string' ? x.voiceover.trim() : ''
      if (voiceover.length > MAKS_VOICEOVER) {
        return gagal(res, 400, `Dialog/voiceover scene ${i + 1} terlalu panjang (${voiceover.length} karakter, maks ${MAKS_VOICEOVER.toLocaleString('id-ID')}). Persingkat dialog scene itu lalu coba lagi — dialog tidak dipotong otomatis.`)
      }
      const episodeScene = Array.isArray(epMentah?.scenes) ? epMentah.scenes[formatStoryboard ? Math.floor(i / 3) : i] : undefined
      if (sceneDialogDracin(prompt, episodeScene)) {
        if (!voiceover) {
          return gagal(res, 400, `Scene ${i + 1} adalah scene dialog tetapi dialog/voiceover-nya kosong. Isi dialog scene itu (mis. Sari: "…") lalu coba lagi.`)
        }
        if (!voiceoverAdaDialog(voiceover, namaTokoh)) {
          return gagal(res, 400, `Dialog/voiceover scene ${i + 1} belum terdeteksi sebagai dialog: tulis dengan nama pembicara dan tanda kutip, mis. Sari: "Aku tidak akan menyerah."`)
        }
      }
      scenes.push({
        scene: Number(x?.scene) || i + 1,
        role: teks(x?.role, 40) || (i === 0 ? 'Hook' : 'Scene'),
        voiceover,
        video_prompt: prompt,
      })
    }

    const media = normalisasiMediaByScene(req.body?.mediaByScene)
    if (media.ok === false) return gagal(res, 400, media.error)
    const mediaByScene = media.mediaByScene

    // Cek saldo total di muka (6 scene × tarif otoritatif; admin/Unlimited/
    // Booster gratis sesuai logika potong per scene worker) supaya batch
    // tidak dibuat lalu mati di tengah karena saldo habis.
    const barisUser = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role: string } | undefined
    const cekSaldo = cekSaldoUntukGenerate(userId, 'i2v', jumlahWajib, {
      admin: barisUser?.role === 'admin',
      label: `${jumlahWajib} ${formatStoryboard ? 'shot storyboard' : 'scene'} Drama Cina`,
    })
    if (!cekSaldo.ok) {
      return gagal(res, 402, cekSaldo.error, { balance: cekSaldo.balance, required: cekSaldo.required })
    }

    const aspectRatio = req.body?.aspectRatio === '16:9' ? '16:9' : '9:16'
    // Penanda versi draft klien (P0-3), opsional: top-level atau di
    // dalam snapshot episode. Disimpan di input + snapshot dan
    // dikembalikan publik() sebagai draft_updated_at.
    const draftUpdatedAt = normalisasiDraftUpdatedAt(req.body?.draft_updated_at ?? epMentah?.draft_updated_at)
    // Sheet + foto wajah untuk snapshot resume lintas perangkat.
    // Klien boleh mengirimnya top-level atau di dalam episode dengan
    // nama field halaman (sheetImages/dracinSheetImages,
    // referensiWajah/dracinReferensiWajah/fotoWajah); hanya URL https
    // per tokohId yang disimpan. Sheet yang tidak dikirim eksplisit
    // diturunkan dari mediaByScene yang benar-benar terkirim, jadi
    // snapshot lama dari klien lama pun pulih dengan sheet cast-nya.
    const sheetDariMedia: Record<string, string> = {}
    for (const perScene of mediaByScene) {
      for (const m of perScene) if (!sheetDariMedia[m.tokohId]) sheetDariMedia[m.tokohId] = m.url
    }
    const sheetImages = {
      ...sheetDariMedia,
      ...petaUrlTokoh(req.body?.sheetImages ?? req.body?.sheets ?? req.body?.dracinSheetImages
        ?? epMentah?.sheetImages ?? epMentah?.sheets ?? epMentah?.dracinSheetImages),
    }
    const fotoPerTokoh = petaUrlTokoh(req.body?.fotoPerTokoh ?? epMentah?.fotoPerTokoh)
    const referensiWajah = petaUrlTokoh(
      req.body?.referensiWajah ?? req.body?.dracinReferensiWajah ?? req.body?.fotoWajah
      ?? epMentah?.referensiWajah ?? epMentah?.dracinReferensiWajah ?? epMentah?.fotoWajah,
    )
    const input: AnimasiInput & { draft_updated_at?: number | string } = {
      scenes,
      aspectRatio,
      // Dikunci Omni Flash 1.2 — omni_lama lewat API tidak diterima untuk
      // Drama Cina, apa pun yang dikirim client.
      model: 'omni_flash',
      useFixedVoice: false,
      voice: '',
      delivery: 'natural',
      // Default subtitle terbakar; member boleh mematikan (mis. mau
      // tambah subtitle sendiri di editor).
      subtitle: subtitleDracinDariBody(req.body?.subtitle),
      subStyle: 'karaoke',
      subPosition: 'bottom',
      subColor: SHORTS_SUB_COLORS.includes(String(req.body?.subColor || '') as any) ? String(req.body.subColor) : '#FFD400',
      musicUrl: '',
      musicVolume: 0.16,
      karakterUrl: '',
      duration: durasiWajib,
      format: formatStoryboard ? 'storyboard' : 'scene',
      mode: 'dracin',
      ...(clientBatchId ? { clientBatchId } : {}),
      mediaByScene,
      ...(draftUpdatedAt !== undefined ? { draft_updated_at: draftUpdatedAt } : {}),
      // Snapshot episode untuk pemulihan sesudah reload/pindah
      // perangkat, dilengkapi server supaya utuh walau klien lama
      // hanya mengirim cerita/tokoh/lokasi/rencana/scenes: rasio,
      // sheet per tokoh, foto wajah per tokoh, media per scene, dan
      // penanda versi draft selalu ikut. Batas ukuran supaya
      // input_json tidak membengkak; snapshot yang kegedean tidak
      // membuang semuanya — versi ringkas (rasio/sheet/foto/media/
      // draft) tetap disimpan supaya resume tidak kosong total.
      episode: (() => {
        const pelengkap = {
          aspectRatio,
          // Nama field halaman (rasio/sheets/fotoPerTokoh) ikut disimpan
          // supaya pemulihan frontend membaca snapshot yang sama.
          rasio: aspectRatio,
          sheetImages,
          sheets: sheetImages,
          fotoPerTokoh,
          referensiWajah,
          mediaByScene,
          ...(draftUpdatedAt !== undefined ? { draft_updated_at: draftUpdatedAt } : {}),
        }
        try {
          // Pelengkap sendiri dibatasi: peta sheet/foto sudah maks
          // 20 entri, tapi mediaByScene + URL panjang tetap dicek
          // supaya input_json tidak membengkak lewat jalur ringkas.
          const pelengkapAman = JSON.stringify(pelengkap).length <= 100_000
            ? pelengkap
            : { aspectRatio, rasio: aspectRatio, ...(draftUpdatedAt !== undefined ? { draft_updated_at: draftUpdatedAt } : {}) }
          if (!epMentah) return pelengkapAman
          const utuh = { ...epMentah, ...pelengkapAman }
          return JSON.stringify(utuh).length <= 300_000 ? utuh : pelengkapAman
        } catch { return { aspectRatio, rasio: aspectRatio } }
      })(),
    }

    // Cek aktif + cek idempoten + insert dalam SATU transaksi IMMEDIATE:
    // dua submit paralel tidak bisa sama-sama lolos cek lalu membuat dua
    // episode berbayar.
    const buat = db.transaction((): { batchId: number; replay: boolean } => {
      if (clientBatchId) {
        const sudahAda = db.prepare(
          "SELECT id FROM animasi_batch WHERE user_id = ? AND json_extract(input_json, '$.mode') = 'dracin' AND json_extract(input_json, '$.clientBatchId') = ? ORDER BY id DESC LIMIT 1",
        ).get(userId, clientBatchId) as any
        if (sudahAda) return { batchId: Number(sudahAda.id), replay: true }
      }
      if (batchAktifUntukMode(userId, 'dracin')) {
        const e = new Error('batch-aktif') as Error & { kodeDracin?: string }
        e.kodeDracin = 'batch-aktif'
        throw e
      }
      const info = db.prepare('INSERT INTO animasi_batch (user_id, input_json) VALUES (?, ?)').run(userId, JSON.stringify(input))
      const batchId = Number(info.lastInsertRowid)
      const ins = db.prepare('INSERT INTO animasi_batch_scene (batch_id, idx) VALUES (?, ?)')
      scenes.forEach((_, i) => ins.run(batchId, i))
      return { batchId, replay: false }
    })
    let hasilBuat: { batchId: number; replay: boolean }
    try {
      hasilBuat = buat.immediate()
    } catch (e: any) {
      if (e?.kodeDracin === 'batch-aktif') return gagal(res, 429, 'Masih ada episode Drama Cina yang sedang diproses — tunggu selesai atau hentikan dulu.')
      throw e
    }
    const batchId = hasilBuat.batchId
    if (hasilBuat.replay) return res.status(200).json({ batch: publik(batchMilik(batchId, userId)), idempotentReplay: true })
    kickAnimasiBatch()
    res.status(201).json({ batch: publik(batchMilik(batchId, userId)) })
  } catch (e: any) {
    gagalInternal(res, 'buat batch', e, 'Gagal membuat batch Drama Cina — coba lagi sebentar lagi.')
  }
})

router.get('/batches', authenticateToken, requireProDracin, rateLimitDracin('list', 60), (req: AuthRequest, res: Response) => {
  // Filter mode di SQL SEBELUM LIMIT (tabel dipakai bersama ARKX
  // Animasi): dulu 20 batch terakhir diambil lalu disaring di JS,
  // jadi batch animasi yang lebih baru bisa mendorong episode Drama
  // Cina keluar daftar dan Hasil Saya kosong padahal hasilnya ada.
  const rows = db.prepare(
    "SELECT * FROM animasi_batch WHERE user_id = ? AND json_extract(input_json, '$.mode') = 'dracin' ORDER BY id DESC LIMIT 20",
  ).all(req.user!.id) as any[]
  // Scene semua batch dalam SATU query (dulu N+1: 20 query scene).
  const scenesPerBatch = new Map<number, any[]>()
  if (rows.length) {
    const penanda = rows.map(() => '?').join(',')
    const semuaScene = db.prepare(
      `SELECT * FROM animasi_batch_scene WHERE batch_id IN (${penanda}) ORDER BY batch_id, idx`,
    ).all(...rows.map((r) => r.id)) as any[]
    for (const sc of semuaScene) {
      const daftar = scenesPerBatch.get(sc.batch_id) || []
      daftar.push(sc)
      scenesPerBatch.set(sc.batch_id, daftar)
    }
  }
  // Payload ringkas untuk daftar; batch TERBARU tetap utuh karena
  // halaman Drama Cina memulihkan snapshot episode dari batches[0]
  // sesudah reload/pindah perangkat. Detail per batch tetap utuh.
  res.json({
    batches: rows.map((row, i) => publik(row, scenesPerBatch.get(row.id) || [], { ringkas: i > 0 })),
  })
})

router.get('/batches/:id', authenticateToken, requireProDracin, rateLimitDracin('poll', 240), (req: AuthRequest, res: Response) => {
  const row = batchMilik(Number(req.params.id), req.user!.id)
  if (!row) return gagal(res, 404, 'Batch tidak ditemukan')
  res.json({ batch: publik(row) })
})

router.post('/batches/:id/stop', authenticateToken, requireProDracin, rateLimitDracin('aksi', 60), (req: AuthRequest, res: Response) => {
  const id = Number(req.params.id)
  if (!batchMilik(id, req.user!.id)) return gagal(res, 404, 'Batch tidak ditemukan')
  db.prepare("UPDATE animasi_batch SET status = 'stopping', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued','running')").run(id)
  kickAnimasiBatch()
  res.json({ batch: publik(batchMilik(id, req.user!.id)) })
})

router.post('/batches/:id/retry-scene', authenticateToken, requireProDracin, rateLimitDracin('aksi', 60), (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id
    const id = Number(req.params.id)
    const idx = Number(req.body?.idx)
    const row = batchMilik(id, userId)
    if (!row) return gagal(res, 404, 'Batch tidak ditemukan')
    // Satu batch aktif juga untuk retry batch lama (admin+member sama).
    if (adaBatchAktifLain(userId, id)) return gagal(res, 429, PESAN_BATCH_AKTIF_LAIN)
    const scene = db.prepare('SELECT * FROM animasi_batch_scene WHERE batch_id = ? AND idx = ?').get(id, idx) as any
    if (!scene) return gagal(res, 404, 'Scene tidak ditemukan')
    // Scene final (selesai/gagal) tidak mengunci retry: batch
    // selesai-sebagian (4/6, 5/6) dan batch yang baru saja diantrekan
    // ulang untuk scene gagal lain tetap membuka retry scene ini.
    // Worker memindai ulang antrean, scene selesai tidak ditagih ulang.
    const semuaStatus = (db.prepare('SELECT status FROM animasi_batch_scene WHERE batch_id = ?').all(id) as any[]).map((x) => x.status)
    const generateLagi = req.body?.generate_lagi === true && scene.status === 'done' && scene.watermark_bersih === 1
    const keputusan = bolehRetrySceneDracin(row.status, scene.status, semuaStatus, scene.watermark_bersih === 1, generateLagi)
    if (!keputusan.boleh) return gagal(res, 409, keputusan.alasan)
    if (generateLagi) {
      // Generate Lagi berbayar 1 scene: cek saldo di muka (admin/
      // Unlimited/Booster gratis, sama seperti buat batch).
      const barisUser = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as { role: string } | undefined
      const cekSaldo = cekSaldoUntukGenerate(userId, 'i2v', 1, {
        admin: barisUser?.role === 'admin',
        label: 'Generate Lagi 1 scene Drama Cina',
      })
      if (!cekSaldo.ok) return gagal(res, 402, cekSaldo.error, { balance: cekSaldo.balance, required: cekSaldo.required })
    }
    // Antre ulang atomik + rencana uangnya:
    // - scene berbayar berjob (sukses tapi gagal unduh/simpan, timeout
    //   poll, stop sesudah job dibuat) → REKONSILIASI job yang sama,
    //   usage/job dipertahankan, tanpa potong/submit baru. Dulu scene
    //   seperti ini terkunci 409 selamanya: sudah bayar, tanpa video.
    // - usage sudah direfund/belum dipotong → submit baru.
    // - usage terpotong tanpa job tercatat → tetap terkunci admin.
    // Helper memeriksa ulang semua keadaan di dalam satu transaksi,
    // jadi retry ganda/stop/finalisasi worker tidak bisa menyela.
    const antre = antrekanUlangSceneBatch(id, idx, { bolehSaatBatchJalan: true, generateLagiBerbayar: generateLagi })
    if (antre.ok === false) return gagal(res, antre.status, antre.error)
    kickAnimasiBatch()
    res.json({ batch: publik(batchMilik(id, userId)), retry_mode: antre.rencana })
  } catch (e: any) {
    gagalInternal(res, 'retry scene', e, 'Gagal mengulang scene — coba lagi sebentar lagi.')
  }
})

router.post('/batches/:id/finishing-ulang', authenticateToken, requireProDracin, rateLimitDracin('aksi', 60), (req: AuthRequest, res: Response) => {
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
    gagalInternal(res, 'finishing ulang', e, 'Gagal finishing ulang scene — coba lagi sebentar lagi.')
  }
})

router.post('/batches/:id/merge', authenticateToken, requireProDracin, rateLimitDracin('aksi', 60), (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id)
    const row = batchMilik(id, req.user!.id)
    if (!row) return gagal(res, 404, 'Batch tidak ditemukan')
    if (adaBatchAktifLain(req.user!.id, id)) return gagal(res, 429, PESAN_BATCH_AKTIF_LAIN)
    // Background: klik Gabung langsung kembali (202), worker yang menggabung,
    // klien polling GET batch. Dulu request menunggu ffmpeg selesai
    // dan timeout (insiden 28 Des 2026 18:21 WIB).
    const antre = antrekanMergeBatch(id)
    if (antre.ok === false) return gagal(res, antre.status, antre.error)
    res.status(202).json({ batch: publik(batchMilik(id, req.user!.id)), merge_status: antre.merge_status })
  } catch (e: any) {
    gagalInternal(res, 'merge', e, 'Gagal menggabung scene — coba lagi sebentar lagi.', 400)
  }
})

export default router
