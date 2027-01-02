// ─── Generate Movie Muse 2.0 ───────────────────────────────────────────────
// Satu tools series: ide → bible → character sheet detail → storyboard
// per part → master prompt → video part (ARKXVids 2.0) → lanjut part
// (continuity) → gabung full movie.
// Di balik flag GENERATE_MOVIE_MUSE2_ENABLED (default OFF): seluruh route
// menjawab 503 sebelum auth/potong saldo, tools lain tidak tersentuh.
// Generate gambar/video sendiri lewat relay ARKXVids yang sudah ada
// (/api/public/nexabot/nexavids, tiket /deduct nexavids_img/nexavids_i2v,
// refund otomatis saat job gagal) — route ini hanya menyimpan project,
// karakter, part, prompt, dan URL hasil. Admin dan member sama (Pro).
import { Router, Response } from 'express'
import db from '../db.js'
import { authenticateToken, AuthRequest } from '../middleware/auth.js'
import { GENERATE_MOVIE_MUSE2_ENABLED } from '../lib/featureFlags.js'
import {
  validateMovieProject, buildBibleDraft, buildCharacterSheetPrompt,
  buildStoryboardPrompt, buildMasterPrompt, buildContinuity,
  buildCaption, buildThumbnailPrompt, buildMergePlan, estimateMovieCost,
  renderBibleText, buildFullMovieCaption, MOVIE_MERGE_LIMITS,
  type MovieProjectInput, type MovieCharacterInput, type MovieBacksoundMode,
} from '../../shared/generateMovie.js'
import { buatBibleLlm } from '../lib/movieBible.js'
import { mergeMovie } from '../lib/movieMerge.js'
import { storeMedia } from '../lib/mediaStorage.js'

const router = Router()

router.use((_req, res, next) => {
  if (!GENERATE_MOVIE_MUSE2_ENABLED) {
    return res.status(503).json({ ok: false, error: 'Generate Movie Muse 2.0 belum dibuka.' })
  }
  next()
})

const teks = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function requirePro(req: AuthRequest, res: Response, next: any) {
  const uid = req.user?.id
  if (!uid) return res.status(401).json({ error: 'Login dulu.' })
  const row = db.prepare('SELECT role, plan FROM users WHERE id = ?').get(uid) as { role: string; plan: string } | undefined
  if (!(row?.role === 'admin' || row?.plan === 'pro')) {
    return res.status(403).json({ error: 'pro_required', message: 'Generate Movie Muse 2.0 hanya untuk member Pro.' })
  }
  next()
}

function projectMilikUser(projectId: number, userId: number): any | null {
  return db.prepare('SELECT * FROM movie_project WHERE id = ? AND user_id = ?').get(projectId, userId) || null
}

function detailProject(project: any) {
  const characters = db.prepare('SELECT * FROM movie_character WHERE project_id = ? ORDER BY id').all(project.id)
  const parts = db.prepare('SELECT * FROM movie_part WHERE project_id = ? ORDER BY part_no').all(project.id)
  const mergeJobs = db.prepare('SELECT * FROM movie_merge_job WHERE project_id = ? ORDER BY id DESC LIMIT 5').all(project.id)
  return {
    ...project,
    characters,
    parts,
    mergeJobs,
    estimate: estimateMovieCost({ characterCount: characters.length, partCount: project.total_parts }),
  }
}

function inputProject(project: any): MovieProjectInput {
  return {
    title: project.title, idea: project.idea, genre: project.genre,
    ratio: project.ratio, totalParts: project.total_parts, durationSec: project.duration_sec,
  }
}

function inputKarakter(rows: any[]): MovieCharacterInput[] {
  return rows.map((c) => ({
    name: c.name, role: c.role, appearance: c.appearance,
    outfit: c.outfit, power: c.power, palette: c.palette,
  }))
}

router.get('/projects', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const rows = db.prepare('SELECT * FROM movie_project WHERE user_id = ? ORDER BY updated_at DESC').all(req.user!.id)
  res.json({ ok: true, projects: rows })
})

router.post('/projects', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const input: MovieProjectInput = {
    title: teks(req.body?.title, 120),
    idea: teks(req.body?.idea, 2000),
    genre: req.body?.genre,
    ratio: req.body?.ratio,
    totalParts: Number(req.body?.totalParts),
    durationSec: Number(req.body?.durationSec),
  }
  const salah = validateMovieProject(input)
  if (salah) return res.status(400).json({ ok: false, error: salah })
  const bible = buildBibleDraft(input)
  const info = db.prepare(
    `INSERT INTO movie_project (user_id, title, idea, genre, ratio, total_parts, duration_sec, bible)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(req.user!.id, input.title, input.idea, input.genre, input.ratio, input.totalParts, input.durationSec, bible)
  const project = projectMilikUser(Number(info.lastInsertRowid), req.user!.id)
  res.json({ ok: true, project: detailProject(project) })
})

router.get('/projects/:id', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  res.json({ ok: true, project: detailProject(project) })
})

router.patch('/projects/:id', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const bible = req.body?.bible !== undefined ? teks(req.body.bible, 20000) : project.bible
  const thumbnailUrl = req.body?.thumbnailUrl !== undefined ? teks(req.body.thumbnailUrl, 2000) : project.thumbnail_url
  db.prepare('UPDATE movie_project SET bible = ?, thumbnail_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(bible, thumbnailUrl, project.id)
  res.json({ ok: true, project: detailProject(projectMilikUser(project.id, req.user!.id)) })
})

router.post('/projects/:id/characters', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const c: MovieCharacterInput = {
    name: teks(req.body?.name, 80), role: teks(req.body?.role, 200),
    appearance: teks(req.body?.appearance, 600), outfit: teks(req.body?.outfit, 600),
    power: teks(req.body?.power, 400), palette: teks(req.body?.palette, 200),
  }
  if (!c.name) return res.status(400).json({ ok: false, error: 'Nama karakter wajib diisi.' })
  const jumlah = db.prepare('SELECT COUNT(*) AS n FROM movie_character WHERE project_id = ?').get(project.id) as { n: number }
  if (jumlah.n >= 4) return res.status(400).json({ ok: false, error: 'Maksimal 4 karakter utama per series (konsistensi wajah).' })
  const info = db.prepare(
    `INSERT INTO movie_character (project_id, name, role, appearance, outfit, power, palette)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(project.id, c.name, c.role, c.appearance, c.outfit, c.power, c.palette)
  res.json({
    ok: true,
    characterId: Number(info.lastInsertRowid),
    sheetPrompt: buildCharacterSheetPrompt(inputProject(project), c),
    project: detailProject(project),
  })
})

router.get('/projects/:id/characters/:cid/sheet-prompt', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const c = db.prepare('SELECT * FROM movie_character WHERE id = ? AND project_id = ?')
    .get(Number(req.params.cid), project.id) as any
  if (!c) return res.status(404).json({ ok: false, error: 'Karakter tidak ditemukan.' })
  res.json({ ok: true, sheetPrompt: buildCharacterSheetPrompt(inputProject(project), inputKarakter([c])[0]) })
})

router.patch('/projects/:id/characters/:cid', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const sheetUrl = teks(req.body?.sheetUrl, 2000)
  const sheetJobId = teks(req.body?.sheetJobId, 200)
  const info = db.prepare(
    'UPDATE movie_character SET sheet_url = ?, sheet_job_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ?',
  ).run(sheetUrl, sheetJobId, Number(req.params.cid), project.id)
  if (!info.changes) return res.status(404).json({ ok: false, error: 'Karakter tidak ditemukan.' })
  res.json({ ok: true, project: detailProject(project) })
})

router.post('/projects/:id/parts', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const partNo = Number(req.body?.partNo)
  if (!Number.isInteger(partNo) || partNo < 1 || partNo > project.total_parts) {
    return res.status(400).json({ ok: false, error: `Nomor part harus 1–${project.total_parts}.` })
  }
  const part = {
    partNo,
    title: teks(req.body?.title, 160) || `Part ${partNo}`,
    synopsis: teks(req.body?.synopsis, 2000),
    cliffhanger: teks(req.body?.cliffhanger, 600),
  }
  if (!part.synopsis) return res.status(400).json({ ok: false, error: 'Sinopsis part wajib diisi.' })
  db.prepare(
    `INSERT INTO movie_part (project_id, part_no, title, synopsis, cliffhanger)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(project_id, part_no) DO UPDATE SET
       title = excluded.title, synopsis = excluded.synopsis,
       cliffhanger = excluded.cliffhanger, updated_at = CURRENT_TIMESTAMP`,
  ).run(project.id, part.partNo, part.title, part.synopsis, part.cliffhanger)

  const detail = detailProject(project)
  const continuity = buildContinuity(detail.parts.map((x: any) => ({
    partNo: x.part_no, title: x.title, synopsis: x.synopsis,
    cliffhanger: x.cliffhanger, status: x.status,
  })).filter((x: any) => x.partNo < partNo))
  const characters = inputKarakter(detail.characters)
  const masterPrompt = buildMasterPrompt(inputProject(project), part, characters, continuity)
  db.prepare('UPDATE movie_part SET master_prompt = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE project_id = ? AND part_no = ?')
    .run(masterPrompt, 'prompt', project.id, partNo)
  res.json({
    ok: true,
    storyboardPrompt: buildStoryboardPrompt(inputProject(project), part, characters, continuity),
    masterPrompt,
    caption: buildCaption(inputProject(project), part),
    continuity,
    project: detailProject(project),
  })
})

router.patch('/projects/:id/parts/:partNo', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const partNo = Number(req.params.partNo)
  const row = db.prepare('SELECT * FROM movie_part WHERE project_id = ? AND part_no = ?').get(project.id, partNo) as any
  if (!row) return res.status(404).json({ ok: false, error: 'Part tidak ditemukan.' })
  const status = ['draft', 'storyboard', 'prompt', 'generating', 'done', 'failed'].includes(req.body?.status)
    ? req.body.status : row.status
  db.prepare(
    `UPDATE movie_part SET storyboard_url = ?, storyboard_job_id = ?, video_url = ?,
       video_job_id = ?, status = ?, updated_at = CURRENT_TIMESTAMP
     WHERE project_id = ? AND part_no = ?`,
  ).run(
    req.body?.storyboardUrl !== undefined ? teks(req.body.storyboardUrl, 2000) : row.storyboard_url,
    req.body?.storyboardJobId !== undefined ? teks(req.body.storyboardJobId, 200) : row.storyboard_job_id,
    req.body?.videoUrl !== undefined ? teks(req.body.videoUrl, 2000) : row.video_url,
    req.body?.videoJobId !== undefined ? teks(req.body.videoJobId, 200) : row.video_job_id,
    status, project.id, partNo,
  )
  res.json({ ok: true, project: detailProject(project) })
})

router.get('/projects/:id/merge-plan', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const detail = detailProject(project)
  const doneParts = detail.parts.filter((x: any) => x.status === 'done' && x.video_url)
  res.json({
    ok: true,
    doneParts: doneParts.length,
    ready: doneParts.length >= 2,
    plan: buildMergePlan(inputProject(project), doneParts.length),
    thumbnailPrompt: buildThumbnailPrompt(inputProject(project), inputKarakter(detail.characters)),
    note: 'Eksekusi gabung: POST /projects/:id/merge (async, gratis/termasuk). Rencana + thumbnail prompt di sini.',
  })
})

// ─── Bible AI (Gemini server, kuota Studio, tanpa potong saldo) ────────────
router.post('/projects/:id/bible-ai', authenticateToken, requirePro, async (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const input = inputProject(project)
  try {
    const hasil = await buatBibleLlm(req.user!.id, input)
    const bibleText = renderBibleText(hasil.bible)
    const simpan = db.transaction(() => {
      db.prepare('UPDATE movie_project SET title = ?, bible = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(hasil.bible.title, bibleText, project.id)
      // Karakter: isi otomatis hanya bila belum ada (tidak menimpa sheet user).
      const adaKarakter = db.prepare('SELECT COUNT(*) AS n FROM movie_character WHERE project_id = ?')
        .get(project.id) as { n: number }
      if (!adaKarakter.n) {
        const ins = db.prepare(
          `INSERT INTO movie_character (project_id, name, role, appearance, outfit, power, palette)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const c of hasil.bible.characters) {
          ins.run(project.id, c.name, c.role, c.appearance, c.outfit, c.power, c.palette)
        }
      }
      // Rencana part: upsert judul/sinopsis/cliffhanger, status & URL hasil
      // yang sudah ada tidak disentuh.
      const insPart = db.prepare(
        `INSERT INTO movie_part (project_id, part_no, title, synopsis, cliffhanger)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(project_id, part_no) DO UPDATE SET
           title = excluded.title, synopsis = excluded.synopsis,
           cliffhanger = excluded.cliffhanger, updated_at = CURRENT_TIMESTAMP`,
      )
      for (const part of hasil.bible.parts) {
        insPart.run(project.id, part.partNo, part.title, part.synopsis, part.cliffhanger)
      }
    })
    simpan()
    res.json({
      ok: true, sumber: 'llm', model: hasil.model, percobaan: hasil.percobaan,
      bible: hasil.bible, project: detailProject(projectMilikUser(project.id, req.user!.id)),
      note: 'Bible AI memakai kuota harian AI Studio (biaya operator), tanpa potong saldo. Hasil bisa diedit sebelum lanjut.',
    })
  } catch (e: any) {
    // Fallback jujur: draft terstruktur lama tetap bisa diedit manual.
    const draft = buildBibleDraft(input)
    db.prepare('UPDATE movie_project SET bible = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(draft, project.id)
    res.status(502).json({
      ok: false, sumber: 'draft',
      error: `Bible AI gagal (${String(e?.message || e).slice(0, 300)}). Draft terstruktur sudah diisi dan bisa diedit manual, tanpa potong saldo.`,
      project: detailProject(projectMilikUser(project.id, req.user!.id)),
    })
  }
})

// ─── Merge full movie async (ffmpeg server, gratis/termasuk) ───────────────
const mergeControllers = new Map<number, AbortController>()
let mergeAntrean: Promise<void> = Promise.resolve()

function urlHasilSimpan(stored: { cdnUrl: string | null; key: string }): string {
  if (stored.cdnUrl) return stored.cdnUrl
  const base = (process.env.APP_URL || 'https://arkxmotion-studio.win').replace(/\/+$/, '')
  return `${base}/api/public/r2-file/${stored.key}`
}

async function jalankanMerge(jobId: number): Promise<void> {
  const job = db.prepare('SELECT * FROM movie_merge_job WHERE id = ?').get(jobId) as any
  if (!job || job.status === 'cancelled') return
  const project = db.prepare('SELECT * FROM movie_project WHERE id = ?').get(job.project_id) as any
  if (!project) return
  const controller = new AbortController()
  mergeControllers.set(jobId, controller)
  const ubah = (status: string, progress: number, stage: string, error = '') =>
    db.prepare('UPDATE movie_merge_job SET status = ?, progress = ?, stage = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(status, progress, stage, error, jobId)
  try {
    ubah('running', 2, 'Menyiapkan merge')
    const parts = db.prepare(
      "SELECT * FROM movie_part WHERE project_id = ? AND status = 'done' AND video_url != '' ORDER BY part_no",
    ).all(project.id) as any[]
    const hasil = await mergeMovie({
      title: project.title, genre: project.genre, ratio: project.ratio,
      partUrls: parts.map((x) => x.video_url),
      thumbnailUrl: project.thumbnail_url || undefined,
      backsoundMode: job.backsound_mode as MovieBacksoundMode,
      customBacksoundUrl: job.custom_backsound_url || undefined,
      signal: controller.signal,
      onProgress: (progress, stage) => ubah('running', progress, stage),
    })
    const simpanVideo = await storeMedia(hasil.video, { ext: 'mp4', mimeType: 'video/mp4', prefix: 'movie-full' })
    const simpanThumb = await storeMedia(hasil.thumbnail, { ext: 'jpg', mimeType: 'image/jpeg', prefix: 'movie-thumb' })
    const resultUrl = urlHasilSimpan(simpanVideo)
    const thumbnailUrl = urlHasilSimpan(simpanThumb)
    const caption = buildFullMovieCaption(inputProject(project), hasil.partCount)
    db.prepare(
      `UPDATE movie_merge_job SET status = 'done', progress = 100, stage = 'Selesai',
         result_url = ?, thumbnail_url = ?, caption = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    ).run(resultUrl, thumbnailUrl, caption, jobId)
    db.prepare('UPDATE movie_project SET merged_url = ?, thumbnail_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(resultUrl, thumbnailUrl, project.id)
  } catch (e: any) {
    const pesan = String(e?.message || e).slice(0, 500)
    ubah(controller.signal.aborted ? 'cancelled' : 'failed', 0, '', pesan)
  } finally {
    mergeControllers.delete(jobId)
  }
}

router.post('/projects/:id/merge', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const mode = ['auto', 'none', 'custom'].includes(req.body?.backsoundMode) ? req.body.backsoundMode : 'auto'
  const customUrl = teks(req.body?.customBacksoundUrl, 2000)
  if (mode === 'custom' && !customUrl) {
    return res.status(400).json({ ok: false, error: 'URL backsound sendiri wajib diisi untuk mode custom.' })
  }
  const parts = db.prepare(
    "SELECT COUNT(*) AS n FROM movie_part WHERE project_id = ? AND status = 'done' AND video_url != ''",
  ).get(project.id) as { n: number }
  if (parts.n < 2) return res.status(400).json({ ok: false, error: 'Gabung full movie butuh minimal 2 part selesai.' })
  if (parts.n > MOVIE_MERGE_LIMITS.maxParts) {
    return res.status(400).json({ ok: false, error: `Merge maksimal ${MOVIE_MERGE_LIMITS.maxParts} part sekali jalan (batas server).` })
  }
  const jalan = db.prepare(
    "SELECT id FROM movie_merge_job WHERE project_id = ? AND status IN ('queued','running') LIMIT 1",
  ).get(project.id) as any
  if (jalan) return res.status(409).json({ ok: false, error: 'Merge project ini sedang berjalan.', jobId: jalan.id })
  const info = db.prepare(
    `INSERT INTO movie_merge_job (project_id, user_id, status, stage, backsound_mode, custom_backsound_url, part_count)
     VALUES (?, ?, 'queued', 'Antre', ?, ?, ?)`,
  ).run(project.id, req.user!.id, mode, customUrl, parts.n)
  const jobId = Number(info.lastInsertRowid)
  // Antrean server concurrency 1: ffmpeg merge berat, jangan paralel.
  mergeAntrean = mergeAntrean.then(() => jalankanMerge(jobId)).catch(() => undefined)
  res.json({
    ok: true, jobId,
    note: 'Merge full movie gratis/termasuk (biaya server sendiri, tanpa potong saldo). Backsound auto prosedural per genre; dakwah bukan nasheed rekaman asli — pakai mode none/custom bila perlu.',
  })
})

router.get('/projects/:id/merge/:jobId', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const job = db.prepare('SELECT * FROM movie_merge_job WHERE id = ? AND project_id = ? AND user_id = ?')
    .get(Number(req.params.jobId), project.id, req.user!.id)
  if (!job) return res.status(404).json({ ok: false, error: 'Job merge tidak ditemukan.' })
  res.json({ ok: true, job })
})

router.post('/projects/:id/merge/:jobId/cancel', authenticateToken, requirePro, (req: AuthRequest, res: Response) => {
  const project = projectMilikUser(Number(req.params.id), req.user!.id)
  if (!project) return res.status(404).json({ ok: false, error: 'Project tidak ditemukan.' })
  const job = db.prepare('SELECT * FROM movie_merge_job WHERE id = ? AND project_id = ? AND user_id = ?')
    .get(Number(req.params.jobId), project.id, req.user!.id) as any
  if (!job) return res.status(404).json({ ok: false, error: 'Job merge tidak ditemukan.' })
  if (!['queued', 'running'].includes(job.status)) {
    return res.status(409).json({ ok: false, error: `Job merge sudah ${job.status}.` })
  }
  mergeControllers.get(job.id)?.abort()
  db.prepare("UPDATE movie_merge_job SET status = 'cancelled', stage = 'Dibatalkan', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .run(job.id)
  res.json({ ok: true, jobId: job.id, status: 'cancelled' })
})

export default router
