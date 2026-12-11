/**
 * Pembersih watermark video server-side — dipakai worker bulk Affiliate
 * Automation setelah video hasil generate NexaBot diunduh, SEBELUM video
 * disimpan sebagai hasil final (`done`).
 *
 * Jalur (cermin tangga lokal di src/lib/auto-watermark.ts, versi server):
 *   1. Exact Gemini: deteksi plan dari frame sampel memakai mesin yang sama
 *      (@pilio/gemini-watermark-remover — fungsi sinkron + alpha map engine,
 *      keduanya jalan di Node), lalu reverse-alpha-blend diterapkan ke ROI
 *      di SETIAP frame lewat pipeline FFmpeg (decode rawvideo -> transform
 *      -> encode libx264, audio disalin). Ini mengembalikan piksel asli,
 *      bukan tambalan blur.
 *   2. Exact tidak terdeteksi -> fallback seam-area: region katalog Gemini
 *      (kanan-bawah) ditimpa salinan blur dari frame yang sama lewat filter
 *      FFmpeg. Hasilnya tidak selossless exact, tapi watermark tertutup.
 *
 * Kegagalan pembersih TIDAK boleh menggagalkan video yang sudah jadi dan
 * sudah dibayar: pemanggil menangkap error dan menyimpan video asli.
 * Sukses/gagalnya dibedakan lewat `via` di hasil supaya run bisa mencatat
 * mana video yang benar-benar bersih.
 */
import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  removeWatermarkFromImageDataSync,
  detectWatermarkConfig,
  calculateWatermarkPosition,
  WatermarkEngine,
} from '@pilio/gemini-watermark-remover'

const execFileAsync = promisify(execFile)

export type WatermarkVia = 'gemini-exact' | 'seam-area' | 'none'

export interface CleanVideoResult {
  buffer: Buffer
  applied: boolean
  via: WatermarkVia
  reason?: string
}

export interface FramePlan {
  x: number
  y: number
  width: number
  height: number
  alphaMap: Float32Array
  alphaGain: number
}

// Konstanta identik dengan applyReverseAlphaToRegion di
// src/lib/gemini-watermark.ts (Reverse Alpha Blending):
// original = (watermarked - alpha * logo) / (1 - alpha)
const ALPHA_NOISE_FLOOR = 3 / 255
const ALPHA_THRESHOLD = 0.002
const MAX_ALPHA = 0.99
const BATAS_PROSES_MS = 10 * 60 * 1000

/**
 * Terapkan reverse-alpha ke ROI satu frame penuh (RGBA) secara in-place.
 * `frame` adalah buffer satu frame selebar `frameWidth` piksel.
 * Paritas dengan applyReverseAlphaToRegion di frontend — dijaga test.
 */
export function applyReverseAlphaToFrame(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): void {
  const { x, y, width, height, alphaMap, alphaGain } = plan
  if (alphaMap.length !== width * height) return
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const i = py * width + px
      const rawAlpha = alphaMap[i]
      const magnitude = Math.abs(rawAlpha)
      const logoValue = rawAlpha < 0 ? 0 : 255
      const signalAlpha = Math.max(0, magnitude - ALPHA_NOISE_FLOOR) * alphaGain
      if (signalAlpha < ALPHA_THRESHOLD) continue
      const alpha = Math.min(magnitude * alphaGain, MAX_ALPHA)
      const oneMinusAlpha = 1 - alpha
      const idx = ((y + py) * frameWidth + (x + px)) * 4
      for (let c = 0; c < 3; c++) {
        const original = (frame[idx + c] - alpha * logoValue) / oneMinusAlpha
        frame[idx + c] = Math.max(0, Math.min(255, Math.round(original)))
      }
    }
  }
}

let enginePromise: Promise<WatermarkEngine> | null = null
function getEngine(): Promise<WatermarkEngine> {
  if (!enginePromise) {
    enginePromise = WatermarkEngine.create().catch((e) => {
      enginePromise = null
      throw e
    })
  }
  return enginePromise
}

/** Cermin resolveAlphaMap di src/lib/gemini-watermark.ts. */
async function resolveAlphaMap(
  size: number | null,
  variant: string | undefined,
): Promise<Float32Array | null> {
  if (!size) return null
  if (variant === 'v2') return null
  const getMap = (key: number | string) =>
    (getEngine() as Promise<{ getAlphaMap(k: number | string): Promise<Float32Array> }>)
      .then((e) => e.getAlphaMap(key))
  if (variant === '20260520' && size === 96) return getMap('96-20260520')
  if (variant === 'outline-light') return getMap('96-outline-light')
  if (variant === 'outline-dark') return getMap('96-outline-dark')
  if (variant && size !== 48 && size !== 96) return null
  if (size !== 48 && size !== 96) return null
  return getMap(size)
}

/** Buat plan exact dari satu frame RGBA, atau null bila tidak terdeteksi. */
export async function buatPlanDariFrame(
  width: number,
  height: number,
  rgba: Uint8Array,
): Promise<FramePlan | null> {
  const frame = { width, height, data: new Uint8ClampedArray(rgba) }
  const result = removeWatermarkFromImageDataSync(frame as any)
  const meta: any = result.meta
  if (!meta?.applied || !meta.position || !meta.size) return null
  const variant = meta.config?.alphaVariant as string | undefined
  const alphaMap = await resolveAlphaMap(meta.size, variant)
  if (!alphaMap) return null
  const { x, y, width: pw, height: ph } = meta.position
  if (
    alphaMap.length !== pw * ph ||
    x < 0 || y < 0 ||
    x + pw > width ||
    y + ph > height
  ) {
    return null
  }
  const alphaGain = Number.isFinite(meta.alphaGain) && meta.alphaGain > 0 ? meta.alphaGain : 1
  return { x, y, width: pw, height: ph, alphaMap, alphaGain }
}

interface ProbeInfo {
  width: number
  height: number
  fps: number
  duration: number
  hasAudio: boolean
}

async function probeVideo(file: string): Promise<ProbeInfo> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file,
  ], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 })
  const j = JSON.parse(stdout)
  const video = (j.streams || []).find((s: any) => s.codec_type === 'video')
  if (!video?.width || !video?.height) throw new Error('ffprobe: stream video tidak ditemukan')
  const rate = String(video.avg_frame_rate || '25/1')
  const [num, den] = rate.split('/').map(Number)
  const fps = den ? num / den : 25
  return {
    width: video.width,
    height: video.height,
    fps: Number.isFinite(fps) && fps > 0 ? fps : 25,
    duration: Number(j.format?.duration) || 0,
    hasAudio: (j.streams || []).some((s: any) => s.codec_type === 'audio'),
  }
}

/** Ambil satu frame RGBA mentah pada waktu t (detik) dari file video. */
async function ambilFrameRgba(file: string, t: number, info: ProbeInfo): Promise<Uint8Array | null> {
  try {
    const { stdout } = await execFileAsync('ffmpeg', [
      '-v', 'error', '-ss', String(Math.max(0, t)), '-i', file,
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ], { timeout: 30000, encoding: 'buffer', maxBuffer: info.width * info.height * 4 + 1024 * 1024 })
    const buf = Buffer.from(stdout)
    if (buf.length < info.width * info.height * 4) return null
    return new Uint8Array(buf.subarray(0, info.width * info.height * 4))
  } catch {
    return null
  }
}

/** Jalankan proses anak sampai selesai; lempar bila exit code != 0. */
function jalankanProses(
  cmd: string,
  args: string[],
  setup?: (child: ReturnType<typeof spawn>) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), BATAS_PROSES_MS)
    child.stderr.on('data', (d) => { stderr += d.toString() })
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`${cmd} keluar dengan kode ${code}: ${stderr.slice(-300)}`))
    })
    setup?.(child)
  })
}

/**
 * Pipeline exact: decode (rawvideo) -> transform per frame -> encode ulang
 * (libx264 + audio asli disalin). Frame diproses streaming, jadi memori
 * hanya menahan sepotong frame terakhir — bukan seluruh video mentah.
 */
async function prosesExact(
  inFile: string,
  outFile: string,
  info: ProbeInfo,
  plan: FramePlan,
): Promise<void> {
  const frameBytes = info.width * info.height * 4
  const decode = spawn('ffmpeg', [
    '-v', 'error', '-i', inFile, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  const encodeArgs = [
    '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba',
    '-s', `${info.width}x${info.height}`, '-r', String(info.fps), '-i', 'pipe:0',
    '-i', inFile,
    '-map', '0:v:0',
  ]
  if (info.hasAudio) encodeArgs.push('-map', '1:a?')
  encodeArgs.push(
    ...(info.width % 2 || info.height % 2
      ? ['-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2']
      : []),
    '-c:v', 'libx264', '-preset', 'superfast', '-crf', '17', '-pix_fmt', 'yuv420p',
    ...(info.hasAudio ? ['-c:a', 'copy'] : []),
    '-shortest', outFile,
  )
  const encode = spawn('ffmpeg', ['-v', 'error', ...encodeArgs], { stdio: ['pipe', 'ignore', 'pipe'] })

  let stderr = ''
  decode.stderr.on('data', (d) => { stderr += d.toString() })
  encode.stderr.on('data', (d) => { stderr += d.toString() })
  const timer = setTimeout(() => { decode.kill('SIGKILL'); encode.kill('SIGKILL') }, BATAS_PROSES_MS)

  const tungguEncode = new Promise<number | null>((resolve) => {
    encode.on('error', () => resolve(null))
    encode.on('close', (code) => resolve(code))
  })
  const tungguDecode = new Promise<number | null>((resolve) => {
    decode.on('error', () => resolve(null))
    decode.on('close', (code) => resolve(code))
  })

  try {
    // Async iterator menjamin urutan frame: tidak ada dua handler `data`
    // yang bisa tumpang tindih memotong buffer yang sama.
    let potongan: Buffer[] = []
    let totalPotongan = 0
    for await (const chunk of decode.stdout as AsyncIterable<Buffer>) {
      potongan.push(chunk)
      totalPotongan += chunk.length
      while (totalPotongan >= frameBytes) {
        const gabung = potongan.length === 1 ? potongan[0] : Buffer.concat(potongan, totalPotongan)
        const frame = gabung.subarray(0, frameBytes)
        applyReverseAlphaToFrame(frame, info.width, plan)
        const sisa = gabung.subarray(frameBytes)
        potongan = sisa.length ? [Buffer.from(sisa)] : []
        totalPotongan = sisa.length
        if (!encode.stdin.write(frame)) {
          await new Promise<void>((r) => encode.stdin.once('drain', () => r()))
        }
      }
    }
    encode.stdin.end()
    const [kodeDecode, kodeEncode] = await Promise.all([tungguDecode, tungguEncode])
    if (kodeDecode !== 0) throw new Error(`decode keluar dengan kode ${kodeDecode}: ${stderr.slice(-300)}`)
    if (kodeEncode !== 0) throw new Error(`encode keluar dengan kode ${kodeEncode}: ${stderr.slice(-300)}`)
  } finally {
    clearTimeout(timer)
  }
}

/** Fallback seam-area: timpa region katalog kanan-bawah dengan blur. */
async function prosesBlurRegion(
  inFile: string,
  outFile: string,
  info: ProbeInfo,
): Promise<void> {
  const cfg = detectWatermarkConfig(info.width, info.height)
  const pos = calculateWatermarkPosition(info.width, info.height, cfg)
  const radius = Math.min(20, Math.max(8, Math.round(pos.width / 3)))
  // boxblur=radius:power:chromaRadius:chromaPower — chroma dibatasi <=12
  // oleh FFmpeg; radius luma lebih besar dari itu tetap diterima.
  const chromaRadius = Math.min(12, radius)
  const filter = `[0:v]split=2[base][src];[src]crop=${pos.width}:${pos.height}:${pos.x}:${pos.y},boxblur=${radius}:1:${chromaRadius}:1[bl];[base][bl]overlay=${pos.x}:${pos.y}[v]`
  const args = [
    '-y', '-i', inFile,
    '-filter_complex', filter,
    '-map', '[v]',
    ...(info.hasAudio ? ['-map', '0:a?'] : []),
    '-c:v', 'libx264', '-preset', 'superfast', '-crf', '17', '-pix_fmt', 'yuv420p',
    ...(info.hasAudio ? ['-c:a', 'copy'] : []),
    outFile,
  ]
  await jalankanProses('ffmpeg', ['-v', 'error', ...args])
}

/**
 * Bersihkan HANYA bila buffer adalah video; jenis lain (musik, gambar, ...)
 * dikembalikan apa adanya tanpa menyentuh FFmpeg. Dipakai jalur simpan
 * hasil relay NexaBot (`/save`, `/veo/save`) supaya semua hasil video
 * Animasi otomatis bersih, sementara hasil non-video tidak berubah.
 */
export async function cleanVideoIfVideo(
  input: Buffer,
  mimeType: string,
  ext: string,
): Promise<CleanVideoResult> {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase()
  const e = (ext || '').toLowerCase().replace(/^\./, '')
  const isVideo = mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(e)
  if (!isVideo) {
    return { buffer: input, applied: false, via: 'none', reason: 'bukan video' }
  }
  return cleanVideoWatermark(input)
}

/**
 * Bersihkan watermark dari satu buffer video MP4. Urutan: exact Gemini
 * (plan dari frame sampel di awal/tengah/akhir) -> fallback blur region
 * katalog. Selalu mengembalikan buffer yang bisa diputar; `applied=false`
 * hanya bila kedua jalur gagal menyiapkan output (buffer asli utuh).
 */
export async function cleanVideoWatermark(input: Buffer): Promise<CleanVideoResult> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-'))
  const inFile = path.join(dir, 'in.mp4')
  const outFile = path.join(dir, 'out.mp4')
  try {
    fs.writeFileSync(inFile, input)
    const info = await probeVideo(inFile)

    // Sampling: awal, tengah, dan dekat akhir — watermark Gemini selalu ada
    // sepanjang video, jadi salah satu titik pasti kena.
    const titik = [0, info.duration ? info.duration / 2 : 0]
    if (info.duration > 2) titik.push(info.duration - 0.5)
    let plan: FramePlan | null = null
    for (const t of [...new Set(titik.map((x) => Math.round(x * 10) / 10))]) {
      const frame = await ambilFrameRgba(inFile, t, info)
      if (!frame) continue
      plan = await buatPlanDariFrame(info.width, info.height, frame)
      if (plan) break
    }

    if (plan) {
      await prosesExact(inFile, outFile, info, plan)
      const buffer = fs.readFileSync(outFile)
      if (!buffer.length) throw new Error('Hasil pembersihan exact kosong')
      return { buffer, applied: true, via: 'gemini-exact' }
    }

    await prosesBlurRegion(inFile, outFile, info)
    const buffer = fs.readFileSync(outFile)
    if (!buffer.length) throw new Error('Hasil pembersihan blur kosong')
    return { buffer, applied: true, via: 'seam-area' }
  } catch (e: any) {
    return {
      buffer: input,
      applied: false,
      via: 'none',
      reason: String(e?.message || e).slice(0, 300),
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
