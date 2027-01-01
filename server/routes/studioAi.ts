// ─── Relay AI ARKX AUTO Studio (kunci Gemini milik server) ──────────────────
// Studio sebelumnya memanggil generativelanguage.googleapis.com langsung dari
// browser dengan API key member sendiri. Relay ini menggantinya supaya member
// Pro/Unlimited tidak perlu punya kunci Google: kunci disimpan di server
// (app_settings 'studio_gemini_key' atau env GEMINI_API_KEY), dan setiap
// panggilan dicatat untuk batas harian.
//
// Bentuk request/response sengaja identik dengan endpoint Gemini asli supaya
// bundle Studio cukup dialihkan URL-nya oleh shim di index.html.
import { Router, Response } from 'express'
import { Readable } from 'node:stream'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import {
  GEMINI_BASE,
  finalizeStudioUsage,
  markStudioModelUnavailable,
  parseStudioTarget,
  refundStudioUsage,
  reserveStudioUsage,
  studioDailyCap,
  studioEntitlement,
  studioGeminiKey,
  pesanBatasStudioAi,
  studioBebasKuota,
  studioModelOrder,
  studioQuotaStatus,
} from '../lib/studioAi.js'

const router = Router()

/**
 * Bentuk error relay: { message, error: { code, message, status } }.
 * error.message dipertahankan persis untuk klien Gemini/Studio lama;
 * message top-level supaya UI umum bisa membaca data.message, dan
 * isinya selalu kalimat manusia (termasuk lisensi kedaluwarsa),
 * tidak pernah kode mentah seperti license_expired.
 */
function geminiError(code: number, message: string, status: string) {
  return { message, error: { code, message, status } }
}

// ─── Batas body relay (kunci server bukan proxy bebas) ──────────────────────
// Parser JSON global 10mb; cap route di bawahnya supaya satu panggilan
// tidak bisa membakar kuota/biaya Gemini lewat inlineData raksasa atau
// maxOutputTokens tak terbatas. Body/inline kegedean ditolak eksplisit
// 413 sebelum reservasi kuota; maxOutputTokens dijepit (clamp) ke cap
// supaya permintaan sah yang minta lebih tetap jalan, bukan gagal total.
export const MAKS_BODY_RELAY = 9_500_000 // karakter JSON total
export const MAKS_INLINE_PER_PART = 8_000_000 // karakter base64 per inlineData (~6 MB biner)
export const MAKS_INLINE_TOTAL = 9_000_000 // karakter base64 semua inlineData
export const MAKS_OUTPUT_TOKENS = 32_768

type HasilBatasiBody =
  | { ok: true; body: any; transkripsi: boolean }
  | { ok: false; status: number; message: string }

function kumpulkanParts(body: any): any[] {
  const parts: any[] = []
  const contents = Array.isArray(body?.contents) ? body.contents : []
  for (const c of contents) if (Array.isArray(c?.parts)) parts.push(...c.parts)
  if (Array.isArray(body?.systemInstruction?.parts)) parts.push(...body.systemInstruction.parts)
  if (Array.isArray(body?.system_instruction?.parts)) parts.push(...body.system_instruction.parts)
  return parts
}

/**
 * Panggilan transkripsi? Media audio/video inline + instruksi
 * transkrip/subtitle/caption. Foto produk (image) untuk generate
 * narasi/prompt BUKAN transkripsi dan tetap bucket generate.
 */
export function apakahTranskripsiGemini(body: any): boolean {
  const parts = kumpulkanParts(body)
  const adaMediaSuara = parts.some((p) => {
    const mime = String(p?.inlineData?.mimeType || p?.inline_data?.mime_type || '')
    return mime.startsWith('audio/') || mime.startsWith('video/')
  })
  if (!adaMediaSuara) return false
  const teks = parts.map((p) => String(p?.text || '')).join('\n')
  return /transkrip|transcribe|transcription|subtitle|caption|ucapan.*teks|teks.*ucapan/i.test(teks)
}

/** Validasi + jepit body relay. Murni (tidak menyentuh DB/jaringan). */
export function batasiBodyRelayGemini(mentah: unknown): HasilBatasiBody {
  const body = mentah && typeof mentah === 'object' ? (mentah as any) : {}
  let json = ''
  try { json = JSON.stringify(body) } catch { json = '' }
  if (json.length > MAKS_BODY_RELAY) {
    return { ok: false, status: 413, message: `Permintaan AI Studio terlalu besar (${json.length.toLocaleString('id-ID')} karakter, maks ${MAKS_BODY_RELAY.toLocaleString('id-ID')}). Kecilkan media/teks yang dikirim lalu coba lagi.` }
  }
  let inlineTotal = 0
  for (const part of kumpulkanParts(body)) {
    const data = part?.inlineData?.data ?? part?.inline_data?.data
    if (typeof data !== 'string') continue
    if (data.length > MAKS_INLINE_PER_PART) {
      return { ok: false, status: 413, message: `Media inline AI Studio terlalu besar (maks ${MAKS_INLINE_PER_PART.toLocaleString('id-ID')} karakter base64 per media). Kompres/kecilkan media itu lalu coba lagi.` }
    }
    inlineTotal += data.length
  }
  if (inlineTotal > MAKS_INLINE_TOTAL) {
    return { ok: false, status: 413, message: `Total media inline AI Studio terlalu besar (maks ${MAKS_INLINE_TOTAL.toLocaleString('id-ID')} karakter base64). Kurangi jumlah/ukuran media lalu coba lagi.` }
  }
  // Jepit generationConfig (camelCase REST + snake_case): output
  // tokens dan jumlah kandidat tidak bisa tak terbatas.
  const hasil: any = { ...body }
  for (const kunci of ['generationConfig', 'generation_config']) {
    const cfg = body[kunci]
    if (!cfg || typeof cfg !== 'object') continue
    const jepit = { ...cfg }
    for (const field of ['maxOutputTokens', 'max_output_tokens']) {
      const n = Number(jepit[field])
      if (Number.isFinite(n) && n > MAKS_OUTPUT_TOKENS) jepit[field] = MAKS_OUTPUT_TOKENS
      else if (jepit[field] !== undefined && (!Number.isFinite(n) || n <= 0)) delete jepit[field]
    }
    for (const field of ['candidateCount', 'candidate_count']) {
      const n = Number(jepit[field])
      if (Number.isFinite(n) && n > 1) jepit[field] = 1
    }
    hasil[kunci] = jepit
  }
  return { ok: true, body: hasil, transkripsi: apakahTranskripsiGemini(body) }
}

// ─── Bucket kuota transkripsi terpisah ──────────────────────────────────────
// Transkripsi tidak lagi memakan kuota generate (dan sebaliknya):
// tabel + hitungan sendiri, cap harian yang sama angkanya dengan
// studioDailyCap, admin bebas seperti bucket generate. Tabel dibuat
// malas di route ini supaya tidak menunggu migrasi db.ts.
let tabelTranskripSiap = false
function pastikanTabelTranskrip() {
  if (tabelTranskripSiap) return
  db.exec(`CREATE TABLE IF NOT EXISTS studio_ai_transkrip_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT '',
    status INTEGER NOT NULL DEFAULT 0,
    ms INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`)
  db.exec('CREATE INDEX IF NOT EXISTS idx_studio_ai_transkrip_day ON studio_ai_transkrip_usage(user_id, created_at)')
  tabelTranskripSiap = true
}

function transkripTerpakai(userId: number): number {
  pastikanTabelTranskrip()
  const row = db.prepare('SELECT COUNT(*) AS n FROM studio_ai_transkrip_usage WHERE user_id = ? AND created_at >= ?')
    .get(userId, Date.now() - 24 * 60 * 60 * 1000) as { n: number } | undefined
  return Number(row?.n) || 0
}

export function statusKuotaTranskripsi(userId: number) {
  const batas = studioDailyCap()
  const terpakai = transkripTerpakai(userId)
  const bebas = studioBebasKuota(userId)
  let resetAt: number | null = null
  if (!bebas && terpakai >= batas) {
    const row = db.prepare('SELECT MIN(created_at) AS tertua FROM studio_ai_transkrip_usage WHERE user_id = ? AND created_at >= ?')
      .get(userId, Date.now() - 24 * 60 * 60 * 1000) as { tertua: number | null } | undefined
    resetAt = row?.tertua ? Number(row.tertua) + 24 * 60 * 60 * 1000 : null
  }
  return {
    dailyCap: batas,
    used: terpakai,
    remaining: bebas ? batas : Math.max(0, batas - terpakai),
    tercapai: !bebas && terpakai >= batas,
    bebas,
    resetAt,
  }
}

type ReservasiRelay =
  | { ok: true; id: number; transkripsi: boolean }
  | { ok: false; terpakai: number; batas: number; resetAt: number | null; transkripsi: boolean }

/** Reservasi atomik bucket transkripsi (pola sama reserveStudioUsage). */
function reserveTranskripsi(userId: number, model: string, method: string): ReservasiRelay {
  pastikanTabelTranskrip()
  const batas = studioDailyCap()
  const bebas = studioBebasKuota(userId)
  const jalankan = db.transaction((): ReservasiRelay => {
    const terpakai = transkripTerpakai(userId)
    if (!bebas && terpakai >= batas) {
      return { ok: false, terpakai, batas, resetAt: statusKuotaTranskripsi(userId).resetAt, transkripsi: true }
    }
    const info = db.prepare(
      'INSERT INTO studio_ai_transkrip_usage (user_id, model, method, status, ms, created_at) VALUES (?, ?, ?, 0, 0, ?)',
    ).run(userId, model, method, Date.now())
    return { ok: true, id: Number(info.lastInsertRowid), transkripsi: true }
  })
  return jalankan.immediate()
}

function finalizeTranskripsi(id: number, model: string, status: number, ms: number) {
  try {
    pastikanTabelTranskrip()
    db.prepare('UPDATE studio_ai_transkrip_usage SET model = ?, status = ?, ms = ? WHERE id = ?').run(model, status, ms, id)
  } catch (err) {
    console.error('[studio-ai] gagal memfinalkan reservasi transkripsi:', (err as Error)?.message)
  }
}

function refundTranskripsi(id: number) {
  try {
    pastikanTabelTranskrip()
    db.prepare('DELETE FROM studio_ai_transkrip_usage WHERE id = ? AND NOT (status BETWEEN 200 AND 299)').run(id)
  } catch (err) {
    console.error('[studio-ai] gagal mengembalikan reservasi transkripsi:', (err as Error)?.message)
  }
}

router.get('/status', (_req, res: Response) => {
  res.json({
    ok: true,
    configured: !!studioGeminiKey(),
    dailyCap: studioDailyCap(),
  })
})

/**
 * GET /usage (alias /quota): sisa kuota Gemini untuk UI, ringan dan
 * tanpa memanggil upstream. Bucket generate dan bucket transkripsi
 * dilaporkan terpisah supaya UI tidak mengklaim sisa yang salah.
 */
function tanganiUsage(req: AuthRequest, res: Response) {
  const userId = req.user?.id
  const ent = studioEntitlement(userId)
  const kuota = userId ? studioQuotaStatus(userId) : { terpakai: 0, batas: studioDailyCap(), sisa: studioDailyCap(), tercapai: false }
  const dailyCap = kuota.batas
  const used = kuota.terpakai
  const transkripsi = userId
    ? statusKuotaTranskripsi(userId)
    : { dailyCap: studioDailyCap(), used: 0, remaining: studioDailyCap(), tercapai: false, bebas: false, resetAt: null }
  res.setHeader('Cache-Control', 'no-store')
  res.json({
    ok: true,
    configured: !!studioGeminiKey(),
    eligible: ent.ok,
    reason: ent.reason,
    // Pesan manusia bila tidak eligible (mis. lisensi kedaluwarsa),
    // supaya UI bisa menampilkan data.message apa adanya.
    message: ent.ok
      ? ''
      : ent.reason === 'license'
        ? 'Lisensi bulanan kamu sudah berakhir — perpanjang di halaman Lisensi untuk memakai AI Studio kembali.'
        : ent.reason === 'login'
          ? 'Sesi login tidak dikenali — muat ulang aplikasi lalu coba lagi.'
          : 'AI Studio hanya tersedia untuk member Pro / Unlimited. Upgrade dulu untuk memakainya.',
    dailyCap,
    used,
    remaining: kuota.sisa,
    sisaKuotaGemini: kuota.sisa,
    tercapai: kuota.tercapai,
    bebas: !!kuota.bebas,
    resetAt: kuota.resetAt ?? null,
    transkripsi,
  })
}
router.get('/usage', authenticateToken, tanganiUsage)
router.get('/quota', authenticateToken, tanganiUsage)

/**
 * POST /api/public/studio-ai/v1beta/models/:target
 *
 * `:target` berbentuk `<model>:<method>`, mis. `gemini-3-flash-preview:generateContent`.
 * Query string klien (mis. `?alt=sse`) diteruskan apa adanya.
 */
router.post('/v1beta/models/:target', authenticateToken, async (req: AuthRequest, res: Response) => {
  const rawTarget = Array.isArray(req.params.target) ? req.params.target[0] : req.params.target
  const target = parseStudioTarget(rawTarget ?? '')
  if (!target) {
    return res
      .status(400)
      .json(geminiError(400, 'Model/method Gemini ini tidak didukung relay Studio.', 'INVALID_ARGUMENT'))
  }

  const userId = req.user?.id
  const ent = studioEntitlement(userId)
  if (!ent.ok) {
    if (ent.reason === 'login') {
      return res.status(401).json(geminiError(401, 'Sesi login tidak dikenali — muat ulang aplikasi lalu coba lagi.', 'UNAUTHENTICATED'))
    }
    if (ent.reason === 'license') {
      return res.status(403).json(geminiError(403, 'Lisensi bulanan kamu sudah berakhir — perpanjang di halaman Lisensi untuk memakai AI Studio kembali.', 'PERMISSION_DENIED'))
    }
    return res
      .status(402)
      .json(geminiError(402, 'AI Studio memakai kunci server dan hanya tersedia untuk member Pro / Unlimited. Upgrade dulu untuk memakainya.', 'PERMISSION_DENIED'))
  }

  const apiKey = studioGeminiKey()
  if (!apiKey) {
    return res
      .status(503)
      .json(geminiError(503, 'Kunci Gemini server belum diisi admin. Tambahkan "studio_gemini_key" di System Settings.', 'UNAVAILABLE'))
  }

  // Batas body/generationConfig/inlineData SEBELUM reservasi: request
  // yang ditolak batas tidak memakan kuota siapa pun.
  const batasi = batasiBodyRelayGemini(req.body ?? {})
  if (batasi.ok === false) {
    return res.status(batasi.status).json(geminiError(batasi.status, batasi.message, 'INVALID_ARGUMENT'))
  }

  // Reservasi slot kuota atomik SEBELUM upstream: request paralel tidak
  // bisa sama-sama melewati cap. Transkripsi memakai bucket sendiri,
  // terpisah dari kuota generate. Entitlement ok ⇒ userId pasti ada.
  const reservasi: ReservasiRelay = batasi.transkripsi
    ? reserveTranskripsi(userId!, target.model, target.method)
    : { ...reserveStudioUsage(userId!, target.model, target.method), transkripsi: false }
  if (reservasi.ok === false) {
    const pesan = batasi.transkripsi
      ? `Batas transkripsi AI Studio hari ini tercapai (${reservasi.terpakai}/${reservasi.batas}). Kuota generate tidak ikut terpakai; coba lagi setelah jendela 24 jam bergeser.`
      : pesanBatasStudioAi(reservasi.terpakai, reservasi.batas, reservasi.resetAt)
    return res.status(429).json(geminiError(429, pesan, 'RESOURCE_EXHAUSTED'))
  }
  const finalkan = (model: string, status: number, ms: number) =>
    reservasi.transkripsi ? finalizeTranskripsi(reservasi.id, model, status, ms) : finalizeStudioUsage(reservasi.id, model, status, ms)
  const kembalikan = () =>
    reservasi.transkripsi ? refundTranskripsi(reservasi.id) : refundStudioUsage(reservasi.id)

  const queryIndex = req.originalUrl.indexOf('?')
  const query = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : ''
  const startedAt = Date.now()
  let usedModel = target.model

  try {
    // Model yang dipaku Studio bisa ditolak kuota/404 pada kunci server; coba
    // model cadangan hanya untuk dua status itu dan hanya bila belum ada byte
    // yang dikirim ke klien.
    const models = studioModelOrder(target.model)
    let upstream: globalThis.Response | null = null
    for (let i = 0; i < models.length; i++) {
      const model = models[i]
      const attempt = await fetch(`${GEMINI_BASE}/v1beta/models/${model}:${target.method}${query}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          Accept: String(req.headers.accept || 'application/json'),
        },
        body: JSON.stringify(batasi.body),
      })
      usedModel = model
      // 5xx ikut fallback: Gemini kadang membalas 503 "high demand" untuk model yang
      // sedang sibuk, padahal model cadangan bisa melayani.
      const bisaCadangan = i < models.length - 1 && [404, 429, 500, 502, 503, 504].includes(attempt.status)
      if (!bisaCadangan) { upstream = attempt; break }
      // Body wajib dibaca supaya koneksi upstream tidak menggantung.
      await attempt.text().catch(() => '')
      markStudioModelUnavailable(model)
      console.warn(`[studio-ai] model ${model} ditolak (HTTP ${attempt.status}) — mencoba ${models[i + 1]}`)
    }
    if (!upstream) {
      // Tidak ada model yang menjawab: job gagal, slot kuota dikembalikan.
      kembalikan()
      return res
        .status(502)
        .json(geminiError(502, 'Semua model Gemini untuk AI Studio sedang menolak permintaan.', 'UNAVAILABLE'))
    }

    const contentType = upstream.headers.get('content-type') || 'application/json'
    const isStream = contentType.includes('text/event-stream') || target.method === 'streamGenerateContent'
    if (isStream && upstream.body) {
      // Stream 2xx mulai mengalir = pemakaian sah, finalkan sekarang;
      // stream non-2xx adalah body error, slot dikembalikan.
      if (upstream.ok) {
        finalkan(usedModel, upstream.status, Date.now() - startedAt)
      } else {
        kembalikan()
      }
      res.status(upstream.status)
      res.setHeader('Content-Type', contentType)
      res.setHeader('Cache-Control', 'no-store')
      Readable.fromWeb(upstream.body as any).pipe(res)
      return
    }

    // Baca body dulu sebelum finalisasi: exception di sini masuk catch
    // dan ter-refund, bukan terlanjur tercatat sukses.
    const text = await upstream.text()
    if (upstream.ok) {
      finalkan(usedModel, upstream.status, Date.now() - startedAt)
    } else {
      // Non-2xx final (fallback sudah habis di loop di atas): refund.
      kembalikan()
    }
    res.status(upstream.status)
    res.setHeader('Content-Type', contentType)
    res.setHeader('Cache-Control', 'no-store')
    res.send(text)
  } catch (err) {
    // Exception (fetch gagal, body putus, dsb.): refund idempoten —
    // no-op bila baris sudah ter-refund atau sudah sukses terfinalisasi.
    kembalikan()
    console.error('[studio-ai] upstream error:', (err as Error)?.message)
    res
      .status(502)
      .json(geminiError(502, 'Gagal menghubungi Gemini dari server. Coba lagi sebentar lagi.', 'UNAVAILABLE'))
  }
})

export default router
