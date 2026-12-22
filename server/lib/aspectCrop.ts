// ─── Center-crop gambar ke rasio perintah (semua model premium i2v) ─────────
// Upstream premium (HappyWAN API/web, Seedance) untuk mode i2v MENGABIKAN
// `aspect_ratio` dan menghasilkan video mengikuti rasio frame sumber —
// terbukti live 20 Des 2026: perintah 9:16 dari frame 16:9 menghasilkan
// 854x480, dan frame 9:16 murni menghasilkan 480x854 yang benar. Jadi
// satu-satunya jaminan rasio adalah mengirim frame yang SUDAH berasio
// perintah. Helper ini men-center-crop data URI gambar apa pun (JPEG/PNG/
// WEBP/GIF/AVIF/HEIC bila ffmpeg mampu) ke rasio target di server, supaya
// berlaku juga untuk klien lama/API tanpa crop browser. Kegagalan apa pun
// (format tak terbaca, ffmpeg absen) mengembalikan gambar ASLI apa adanya —
// generate tidak pernah gagal hanya karena crop.
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const execFileAsync = promisify(execFile)

export interface AspectTarget {
  w: number
  h: number
}

/** Parse "9:16" -> {w:9,h:16}; null bila bentuknya bukan rasio angka positif. */
export function parseRasio(aspectRatio: string | null | undefined): AspectTarget | null {
  const m = /^(\d+)\s*:\s*(\d+)$/.exec(String(aspectRatio || '').trim())
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  return w > 0 && h > 0 ? { w, h } : null
}

/** Apakah dimensi sumber sudah sesuai rasio target (toleransi 1%)? */
export function rasioSudahSesuai(width: number, height: number, target: AspectTarget): boolean {
  if (!width || !height) return false
  const rasioTarget = target.w / target.h
  return Math.abs(width / height - rasioTarget) / rasioTarget <= 0.01
}

/** Area crop tengah untuk sebuah frame; null bila sudah sesuai rasio. */
export function areaCropTengah(
  width: number,
  height: number,
  target: AspectTarget,
): { x: number; y: number; w: number; h: number } | null {
  if (!width || !height || rasioSudahSesuai(width, height, target)) return null
  const rasioTarget = target.w / target.h
  if (width / height > rasioTarget) {
    // Lebar genap: encoder (420) menolak dimensi ganjil untuk crop sempit.
    const w = Math.max(2, Math.round(height * rasioTarget) & ~1)
    return { x: Math.round((width - w) / 2), y: 0, w, h: height }
  }
  const h = Math.max(2, Math.round(width / rasioTarget) & ~1)
  return { x: 0, y: Math.round((height - h) / 2), w: width, h }
}

function jalankanProses(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    child.stderr?.on('data', (d) => { stderr += d.toString() })
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`${cmd} keluar ${code}: ${stderr.slice(-200)}`))
    })
  })
}

interface UkuranGambar { width: number; height: number }

async function probeGambar(file: string): Promise<UkuranGambar | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file,
    ], { timeout: 20_000, maxBuffer: 1024 * 1024 })
    const [w, h] = String(stdout).trim().split(',').map(Number)
    return w > 0 && h > 0 ? { width: w, height: h } : null
  } catch {
    return null
  }
}

const DATA_URI_RE = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s

/**
 * Center-crop satu data URI gambar ke rasio target. Mengembalikan data URI
 * baru (JPEG) bila crop benar-benar terjadi; selain itu string ASLI apa
 * adanya (sudah sesuai rasio, bukan data URI gambar, atau ffmpeg gagal).
 */
export async function cropGambarKeRasio(
  dataUri: unknown,
  aspectRatio: string | null | undefined,
): Promise<string> {
  const target = parseRasio(aspectRatio)
  if (typeof dataUri !== 'string' || !target) return String(dataUri ?? '')
  const m = DATA_URI_RE.exec(dataUri)
  if (!m) return dataUri
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-crop-'))
  const masuk = path.join(dir, 'masuk.img')
  const keluar = path.join(dir, 'keluar.jpg')
  try {
    fs.writeFileSync(masuk, Buffer.from(m[2], 'base64'))
    const ukuran = await probeGambar(masuk)
    if (!ukuran) return dataUri
    const area = areaCropTengah(ukuran.width, ukuran.height, target)
    if (!area) return dataUri
    await jalankanProses('ffmpeg', [
      '-v', 'error', '-y', '-i', masuk,
      '-vf', `crop=${area.w}:${area.h}:${area.x}:${area.y}`,
      '-frames:v', '1', '-q:v', '3', keluar,
    ])
    const buf = fs.readFileSync(keluar)
    if (!buf.length) return dataUri
    return `data:image/jpeg;base64,${buf.toString('base64')}`
  } catch {
    return dataUri
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** Crop semua gambar dalam daftar; kegagalan satu gambar tidak menggagalkan lainnya. */
export async function cropGambarListKeRasio(
  daftar: unknown[],
  aspectRatio: string | null | undefined,
): Promise<string[]> {
  const hasil: string[] = []
  for (const item of daftar) {
    hasil.push(await cropGambarKeRasio(item, aspectRatio))
  }
  return hasil
}

/**
 * Normalisasi gambar apa pun yang bisa dibaca ffmpeg (HEIC dari galeri HP,
 * AVIF, BMP, TIFF, …) menjadi JPEG, opsional di-center-crop ke rasio target.
 * Dipakai jalur i2v: browser tidak bisa men-decode HEIC, sedangkan server
 * punya ffmpeg. Mengembalikan null bila gambar tidak terbaca sama sekali.
 */
export async function normalisasiGambarKeJpeg(
  buf: Buffer,
  aspectRatio?: string | null,
): Promise<Buffer | null> {
  if (!buf.length) return null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-norm-'))
  const masuk = path.join(dir, 'masuk.img')
  const keluar = path.join(dir, 'keluar.jpg')
  try {
    fs.writeFileSync(masuk, buf)
    const ukuran = await probeGambar(masuk)
    if (!ukuran) return null
    const target = parseRasio(aspectRatio)
    const area = target ? areaCropTengah(ukuran.width, ukuran.height, target) : null
    const args = ['-v', 'error', '-y', '-i', masuk]
    if (area) args.push('-vf', `crop=${area.w}:${area.h}:${area.x}:${area.y}`)
    args.push('-frames:v', '1', '-q:v', '3', keluar)
    await jalankanProses('ffmpeg', args)
    const hasil = fs.readFileSync(keluar)
    return hasil.length ? hasil : null
  } catch {
    return null
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
