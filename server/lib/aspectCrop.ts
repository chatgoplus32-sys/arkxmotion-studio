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
    const { stdout } = await execFileAsync('ffprobe', ['-protocol_whitelist', 'file,crypto,pipe', 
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
      '-v', 'error', '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', masuk,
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

/** Dimensi kanonik hasil untuk rasio target dari ukuran sumber. */
export function dimensiHasilRasio(
  width: number,
  height: number,
  target: AspectTarget,
): { w: number; h: number } {
  const rasio = target.w / target.h
  const sisiPendek = Math.max(2, Math.min(width, height))
  let w = rasio >= 1 ? Math.round(sisiPendek * rasio) : sisiPendek
  let h = rasio >= 1 ? sisiPendek : Math.round(sisiPendek / rasio)
  const sisiPanjang = Math.max(w, h)
  if (sisiPanjang > 1920) {
    const skala = 1920 / sisiPanjang
    w = Math.round(w * skala)
    h = Math.round(h * skala)
  }
  return { w: Math.max(2, w & ~1), h: Math.max(2, h & ~1) }
}

/**
 * Normalisasi HASIL akhir (video/gambar) ke rasio perintah: center-crop
 * lalu scale ke dimensi kanonik. Ini jaminan terakhir bila upstream
 * mengabaikan aspect_ratio (mengikuti rasio media sumber) — member yang
 * memilih 9:16 tidak lagi menerima file 16:9. Sudah sesuai rasio (atau
 * ffmpeg gagal) = buffer asli apa adanya, simpan tidak pernah gagal
 * hanya karena normalisasi.
 */
export async function normalisasiHasilKeRasio(
  buf: Buffer,
  aspectRatio: string | null | undefined,
  jenis: 'video' | 'image',
): Promise<{ buffer: Buffer; applied: boolean; dari?: string; ke?: string }> {
  const target = parseRasio(aspectRatio)
  if (!target || !buf.length) return { buffer: buf, applied: false }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-rasio-'))
  const masuk = path.join(dir, jenis === 'video' ? 'masuk.mp4' : 'masuk.img')
  const keluar = path.join(dir, jenis === 'video' ? 'keluar.mp4' : 'keluar.jpg')
  try {
    fs.writeFileSync(masuk, buf)
    const ukuran = await probeGambar(masuk)
    if (!ukuran) return { buffer: buf, applied: false }
    if (rasioSudahSesuai(ukuran.width, ukuran.height, target)) {
      return { buffer: buf, applied: false, dari: `${ukuran.width}x${ukuran.height}` }
    }
    const area = areaCropTengah(ukuran.width, ukuran.height, target)
    if (!area) return { buffer: buf, applied: false }
    const dimensi = dimensiHasilRasio(ukuran.width, ukuran.height, target)
    const filter = `crop=${area.w}:${area.h}:${area.x}:${area.y},scale=${dimensi.w}:${dimensi.h}:flags=lanczos,setsar=1`
    const args = jenis === 'video'
      ? ['-v', 'error', '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', masuk, '-vf', filter,
         '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
         '-c:a', 'copy', '-movflags', '+faststart', keluar]
      : ['-v', 'error', '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', masuk, '-vf', filter, '-frames:v', '1', '-q:v', '3', keluar]
    await jalankanProses('ffmpeg', args)
    const hasil = fs.readFileSync(keluar)
    if (!hasil.length) return { buffer: buf, applied: false }
    return {
      buffer: hasil,
      applied: true,
      dari: `${ukuran.width}x${ukuran.height}`,
      ke: `${dimensi.w}x${dimensi.h}`,
    }
  } catch (err) {
    console.warn('[rasio-hasil] normalisasi gagal, hasil asli disimpan:', err instanceof Error ? err.message : String(err))
    return { buffer: buf, applied: false }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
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
    // Probe hanya dipakai untuk menghitung crop. Probe gagal BUKAN berarti
    // ffmpeg tidak bisa men-decode: format tertentu (mis. sebagian HEIF/JXL
    // codestream) tidak lolos ffprobe stream=width,height tetapi tetap bisa
    // dikonversi ffmpeg langsung. Jadi kegagalan probe tidak lagi langsung
    // membatalkan konversi — cukup lewati crop-nya.
    const ukuran = await probeGambar(masuk)
    const target = parseRasio(aspectRatio)
    const area = ukuran && target ? areaCropTengah(ukuran.width, ukuran.height, target) : null
    // Urutan percobaan: dengan crop (bila ada) -> polos -> paksa format piksel
    // yuvj420p (menolong JPEG CMYK/12-bit yang encoder mjpeg biasa tolak).
    const percobaan: string[][] = []
    if (area) percobaan.push(['-vf', `crop=${area.w}:${area.h}:${area.x}:${area.y}`])
    percobaan.push([])
    percobaan.push(['-vf', 'format=yuvj420p'])
    let galatTerakhir = ''
    for (const ekstra of percobaan) {
      try {
        fs.rmSync(keluar, { force: true })
        await jalankanProses('ffmpeg', ['-v', 'error', '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', masuk, ...ekstra, '-frames:v', '1', '-q:v', '3', keluar])
        if (fs.existsSync(keluar) && fs.statSync(keluar).size > 0) return fs.readFileSync(keluar)
        galatTerakhir = 'ffmpeg keluar tanpa output'
      } catch (err) {
        galatTerakhir = err instanceof Error ? err.message : String(err)
      }
    }
    // Tanpa log ini kegagalan format tertentu tidak terlacak di produksi:
    // klien hanya menerima 422 generik dan melaporkan "format tidak dikenal".
    console.warn(`[convert-image] gambar tidak terkonversi ffmpeg (probe=${ukuran ? `${ukuran.width}x${ukuran.height}` : 'null'}, ${buf.length} byte): ${galatTerakhir}`)
    return null
  } catch (err) {
    console.warn(`[convert-image] normalisasi gagal: ${err instanceof Error ? err.message : String(err)}`)
    return null
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Gabung beberapa data URI gambar menjadi satu grid horizontal (tiap sel
 * 512x640 cover-crop) dan kembalikan sebagai data URI JPEG. Dipakai jalur
 * Affiliate Automation: audit live 24 Des 2026 membuktikan endpoint i2v
 * sesi cookie ARKX Nxbot gagal render instan untuk >2 media (1–2 sukses),
 * jadi foto produk ke-2/3 digabung ke dalam satu gambar grid agar total
 * media yang dikirim tetap <= 2. Gagal apa pun -> null (pemanggil memakai
 * cadangan lama).
 */
export async function gabungFotoJadiGrid(dataUris: string[]): Promise<string | null> {
  const valid = dataUris.filter((u) => DATA_URI_RE.test(u))
  if (valid.length < 2) return null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-grid-'))
  try {
    const berkas: string[] = []
    for (let i = 0; i < valid.length; i++) {
      const m = DATA_URI_RE.exec(valid[i])!
      const f = path.join(dir, `masuk${i}.img`)
      fs.writeFileSync(f, Buffer.from(m[2], 'base64'))
      berkas.push(f)
    }
    const keluar = path.join(dir, 'keluar.jpg')
    const rantai = berkas.map((_, i) => `[${i}:v]scale=512:640:force_original_aspect_ratio=increase,crop=512:640,format=yuvj420p[v${i}]`).join(';')
    const tumpuk = berkas.map((_, i) => `[v${i}]`).join('') + `hstack=inputs=${berkas.length}[out]`
    const args = ['-v', 'error', '-y']
    for (const f of berkas) args.push('-protocol_whitelist', 'file,crypto,pipe', '-i', f)
    args.push('-filter_complex', `${rantai};${tumpuk}`, '-map', '[out]', '-frames:v', '1', '-q:v', '3', keluar)
    await jalankanProses('ffmpeg', args)
    if (!fs.existsSync(keluar) || fs.statSync(keluar).size === 0) return null
    return `data:image/jpeg;base64,${fs.readFileSync(keluar).toString('base64')}`
  } catch (err) {
    console.warn(`[gabung-grid] gagal: ${err instanceof Error ? err.message : String(err)}`)
    return null
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
