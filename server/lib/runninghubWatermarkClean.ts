/**
 * Pembersihan watermark RunningHub: unduh ter-pin di Node, proses di Python.
 *
 * Dulu route memvalidasi `videoUrl` (allowlist CDN + resolve publik) lalu
 * menyerahkan URL mentah ke pipeline Python (`requests.get`): Python
 * me-resolve ulang hostname-nya dan mengikuti redirect tanpa validasi —
 * TOCTOU DNS-rebinding klasik, validasi Node tidak mengikat koneksi
 * Python sama sekali. Sekarang Node yang mengunduh dengan koneksi
 * di-pin ke IP hasil validasi tiap hop redirect
 * (fetchAllowlistedPinned + validateAllowedCleanVideoUrlPin), menulisnya
 * ke file raw lokal, dan Python hanya menerima `--input <file lokal>`.
 * Python tidak lagi melakukan fetch jaringan apa pun di jalur server.
 */
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  fetchAllowlistedPinned,
  isSafeTaskId,
  MAX_CLEAN_DOWNLOAD_BYTES,
  validateAllowedCleanVideoUrlPin,
} from './ssrfGuard.js'

const PYTHON_SCRIPT = () => join(process.cwd(), 'python', 'watermark_cleaner', 'cli.py')
/** Batas total unduhan CDN (video besar + jaringan lambat). */
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
/** Paritas pipeline.py lama: di bawah ini bukan video hasil render. */
const MIN_VIDEO_BYTES = 50 * 1024

/**
 * Unduh video CDN RunningHub ke `destPath` dengan pin IP + revalidasi
 * redirect, batas ukuran streaming, dan cek header MP4 dasar.
 * Melempar Error bila URL/redirect tidak lolos allowlist, HTTP non-200,
 * atau isi bukan video. File tujuan dibersihkan bila gagal.
 */
export async function downloadCleanVideoPinned(videoUrl: string, destPath: string): Promise<number> {
  const res = await fetchAllowlistedPinned(
    videoUrl,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    },
    validateAllowedCleanVideoUrlPin,
  )
  if (!res.ok || !res.body) {
    try { await res.body?.cancel() } catch { /* abaikan */ }
    throw new Error(`Gagal mengunduh video dari vendor (HTTP ${res.status})`)
  }
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_CLEAN_DOWNLOAD_BYTES) {
    try { await res.body.cancel() } catch { /* abaikan */ }
    throw new Error(`Ukuran video melebihi batas ${MAX_CLEAN_DOWNLOAD_BYTES / 1024 / 1024} MB`)
  }

  let total = 0
  const head: Buffer[] = []
  let headBytes = 0
  try {
    const out = createWriteStream(destPath, { flags: 'wx', mode: 0o600 })
    try {
      const reader = res.body.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > MAX_CLEAN_DOWNLOAD_BYTES) {
            await reader.cancel().catch(() => {})
            throw new Error(`Ukuran video melebihi batas ${MAX_CLEAN_DOWNLOAD_BYTES / 1024 / 1024} MB`)
          }
          if (headBytes < 512) {
            head.push(Buffer.from(value.subarray(0, 512 - headBytes)))
            headBytes += Math.min(value.byteLength, 512 - headBytes)
          }
          if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()))
        }
      } finally {
        reader.releaseLock()
      }
    } finally {
      await new Promise<void>((r) => out.end(() => r()))
    }
    if (total < MIN_VIDEO_BYTES) {
      throw new Error(`Ukuran file video terlalu kecil (${total} bytes)`)
    }
    const sample = Buffer.concat(head).toString('latin1').toLowerCase()
    if (sample.includes('<html') || sample.includes('<!doctype')) {
      throw new Error('Response dari URL RunningHub adalah halaman HTML error, bukan video MP4')
    }
    return total
  } catch (err) {
    await fsp.rm(destPath, { force: true }).catch(() => {})
    throw err
  }
}

/** Env allowlist untuk proses Python: secret server tidak ikut. */
function pythonEnv(): Record<string, string> {
  const env: Record<string, string> = { PYTHONUNBUFFERED: '1' }
  for (const key of ['PATH', 'HOME', 'LANG', 'TMPDIR', 'LD_LIBRARY_PATH']) {
    if (process.env[key]) env[key] = process.env[key] as string
  }
  return env
}

/**
 * Unduh (ter-pin) lalu bersihkan satu video RunningHub.
 * Mengembalikan path `clean_<taskId>.mp4` di `outputDir`.
 * Pemanggil wajib sudah memvalidasi taskId/URL untuk respons HTTP-nya;
 * di sini divalidasi lagi (pertahanan berlapis) sebelum menyentuh disk.
 */
export async function cleanRunninghubWatermarkToFile(
  videoUrl: string,
  taskId: string,
  outputDir: string,
  crf = 18,
): Promise<string> {
  if (!isSafeTaskId(taskId)) throw new Error('taskId tidak valid')
  await fsp.mkdir(outputDir, { recursive: true })
  const rawPath = join(outputDir, `raw_${taskId}_${randomUUID().slice(0, 8)}.mp4`)
  const cleanPath = join(outputDir, `clean_${taskId}.mp4`)
  try {
    await downloadCleanVideoPinned(videoUrl, rawPath)
    const python = process.env.PYTHON_EXECUTABLE || 'python3'
    let stdout = ''
    let stderr = ''
    await new Promise<void>((resolvePromise, reject) => {
      const child = spawn(
        python,
        [PYTHON_SCRIPT(), '--input', rawPath, '--output', cleanPath, '--id', taskId, '--crf', String(crf)],
        {
          cwd: join(process.cwd(), 'python', 'watermark_cleaner'),
          stdio: ['pipe', 'pipe', 'pipe'],
          env: pythonEnv(),
        },
      )
      child.stdout.on('data', (d) => { stdout += d.toString() })
      child.stderr.on('data', (d) => { stderr += d.toString() })
      child.on('close', (code) => {
        if (code === 0) resolvePromise()
        else reject(new Error(`Python pipeline exit code ${code}: ${stderr.slice(-500)}`))
      })
      child.on('error', (err) => reject(err))
    })
    if (stdout) console.log(`[watermark-clean] Python stdout: ${stdout.slice(0, 300)}`)
    if (!existsSync(cleanPath)) throw new Error('Cleaned video not found')
    return cleanPath
  } finally {
    await fsp.rm(rawPath, { force: true }).catch(() => {})
  }
}
