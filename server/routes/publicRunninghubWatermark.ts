import { Router, Request, Response } from 'express'
import { spawn } from 'child_process'
import { join, resolve, sep } from 'path'
import { existsSync, mkdirSync, statSync } from 'fs'
import { authenticateToken } from '../middleware/auth.js'
import { WATERMARK_CLEANED_DIR as WATERMARK_OUTPUT_DIR } from '../lib/mediaStorage.js'
import {
  assertAllowedCleanVideoUrl,
  isSafeTaskId,
  MAX_CONCURRENT_CLEANS,
} from '../lib/ssrfGuard.js'

const router = Router()

// ── Konfigurasi ──────────────────────────────────────────────────────
const PYTHON_SCRIPT = join(process.cwd(), 'python', 'watermark_cleaner', 'cli.py')

if (!existsSync(WATERMARK_OUTPUT_DIR)) {
  mkdirSync(WATERMARK_OUTPUT_DIR, { recursive: true })
}

// Anti-DoS ffmpeg: tiap clean = download + re-encode berat. Tanpa batas,
// siapa pun bisa membanjiri VPS dengan job bersamaan.
let activeCleans = 0

function log(msg: string) {
  console.log(`[watermark-clean] ${msg}`)
}

/** Path file bersih untuk taskId — aman dipakai hanya sesudah isSafeTaskId. */
function cleanPathFor(taskId: string): string {
  return join(WATERMARK_OUTPUT_DIR, `clean_${taskId}.mp4`)
}

/**
 * POST /api/public/runninghub/watermark-clean
 * Body: { taskId, videoUrl }
 *
 * Keamanan (P0 audit animasi 7 Des 2026): route ini dulu tanpa auth dan
 * meneruskan `videoUrl` apa pun ke `requests.get`, `taskId` mentah ke nama
 * file, dan tanpa batas konkurensi. Sekarang: wajib login member, `videoUrl`
 * dikunci ke CDN RunningHub, `taskId` hanya `[A-Za-z0-9_-]+`, dan clean
 * bersamaan dibatasi (429 kalau penuh). Tidak ada pemanggil HTTP yang sah
 * selain pemakaian manual — auto-clean internal di `publicRunninghub.ts`
 * memanggil pipeline Python langsung (bukan lewat HTTP), jadi tidak kena
 * auth ini.
 */
router.post('/clean', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { taskId, videoUrl } = req.body

    if (!videoUrl) {
      return res.status(400).json({ ok: false, error: 'Missing videoUrl' })
    }

    // Allowlist CDN RunningHub + DNS resolve harus publik (P0-6 audit penuh
    // 7 Des 2026): cek hostname saja rentan DNS rebinding.
    try {
      await assertAllowedCleanVideoUrl(videoUrl)
    } catch {
      return res.status(403).json({ ok: false, error: 'videoUrl tidak diizinkan (hanya CDN RunningHub)' })
    }

    const task_id = taskId || `clean_${Date.now()}`
    if (!isSafeTaskId(task_id)) {
      return res.status(400).json({ ok: false, error: 'taskId tidak valid' })
    }

    if (activeCleans >= MAX_CONCURRENT_CLEANS) {
      return res.status(429).json({ ok: false, error: 'Terlalu banyak pembersihan bersamaan — coba lagi sebentar lagi' })
    }

    log(`Memulai pembersihan: taskId=${task_id}, url=${videoUrl}`)
    activeCleans += 1
    try {
      // Jalankan pipeline Python
      const python = process.env.PYTHON_EXECUTABLE || 'python3'
      const child = spawn(python, [
        PYTHON_SCRIPT,
        '--url', videoUrl,
        '--id', task_id,
        '--output', WATERMARK_OUTPUT_DIR,
        '--crf', '18'
      ], {
        cwd: join(process.cwd(), 'python', 'watermark_cleaner'),
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUNBUFFERED: '1' }
      })

      let stdout = ''
      let stderr = ''

      child.stdout.on('data', (data) => { stdout += data.toString() })
      child.stderr.on('data', (data) => { stderr += data.toString() })

      await new Promise<void>((resolvePromise, reject) => {
        child.on('close', (code) => {
          if (code === 0) resolvePromise()
          else reject(new Error(`Python pipeline exit code ${code}: ${stderr.slice(-500)}`))
        })
        child.on('error', (err) => reject(err))
      })

      log(`Python stdout: ${stdout.slice(0, 300)}`)

      const cleanPath = cleanPathFor(task_id)

      if (!existsSync(cleanPath)) {
        console.error(`[watermark-clean] File tidak ditemukan: ${cleanPath}`)
        console.error(`[watermark-clean] stdout: ${stdout}`)
        console.error(`[watermark-clean] stderr: ${stderr.slice(-500)}`)
        return res.status(500).json({ ok: false, error: 'Cleaned video not found' })
      }

      const stat = statSync(cleanPath)
      const fileSize = (stat.size / (1024 * 1024)).toFixed(2)

      log(`Selesai: ${cleanPath} (${fileSize} MB)`)

      return res.json({
        ok: true,
        taskId: task_id,
        cleanVideoUrl: `/api/public/runninghub/watermark-clean/download/${task_id}`,
        fileSizeMb: Number(fileSize),
        message: 'Watermark RunningHub berhasil dibersihkan',
      })
    } finally {
      activeCleans -= 1
    }
  } catch (err: any) {
    console.error('[watermark-clean] error:', err.message)
    return res.status(500).json({ ok: false, error: err.message })
  }
})

/**
 * GET /api/public/runninghub/watermark-clean/download/:taskId
 *
 * Sengaja TANPA auth member: URL ini dipakai sebagai `src` elemen <video> /
 * tautan unduh di browser, yang tidak bisa mengirim header Authorization.
 * `taskId` di sini berlaku sebagai capability — dan traversal ditutup dengan
 * validasi karakter + pengecekan containment (path hasil resolve wajib tetap
 * di dalam WATERMARK_OUTPUT_DIR).
 */
router.get('/download/:taskId', (req: Request, res: Response) => {
  const { taskId } = req.params
  if (!isSafeTaskId(taskId)) {
    return res.status(400).json({ ok: false, error: 'taskId tidak valid' })
  }
  const cleanPath = resolve(cleanPathFor(taskId))
  const outputRoot = resolve(WATERMARK_OUTPUT_DIR) + sep
  if (!cleanPath.startsWith(outputRoot)) {
    return res.status(400).json({ ok: false, error: 'taskId tidak valid' })
  }

  if (!existsSync(cleanPath)) {
    return res.status(404).json({ ok: false, error: 'Cleaned video not found' })
  }

  res.setHeader('Content-Type', 'video/mp4')
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Cache-Control', 'public, max-age=86400')
  res.download(cleanPath, `clean_${taskId}.mp4`)
})

export default router
