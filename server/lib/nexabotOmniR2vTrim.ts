// Potong otomatis video referensi Omni Flash 1.2 r2v ke maks 10 detik.
// UI member sudah memotong sebelum upload, tetapi relay/orchestrator/API
// partner tidak boleh percaya klien: payload data URI diperiksa ulang di
// server sebelum tiket saldo diklaim / job upstream dibuat.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  OMNI_R2V_MAX_REFERENCE_SECONDS,
  normalizeOmniR2vPayload,
} from '../../shared/nexabotOmniR2v.js'

const execFileAsync = promisify(execFile)
const PROBE_TIMEOUT_MS = 30_000
const TRIM_TIMEOUT_MS = 120_000
// Toleransi metadata/container: 10,04 detik tidak perlu re-encode.
const TOLERANSI_DETIK = 0.05

function decodeDataUri(dataUri: string): { mime: string; buffer: Buffer } {
  const match = /^data:([^;]+);base64,([\s\S]+)$/i.exec(dataUri.trim())
  if (!match) throw new Error('Video referensi bukan base64 data URI yang valid.')
  const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64')
  if (!buffer.length) throw new Error('Video referensi kosong.')
  return { mime: match[1].toLowerCase(), buffer }
}

async function probeDurationSeconds(file: string): Promise<number> {
  let stdout: string
  try {
    const hasil = await execFileAsync('ffprobe', [
      '-protocol_whitelist', 'file,crypto,pipe',
      '-v', 'error',
      '-show_entries', 'format=duration:stream=codec_type,duration',
      '-of', 'json',
      file,
    ], { timeout: PROBE_TIMEOUT_MS, maxBuffer: 1024 * 1024 })
    stdout = String(hasil.stdout)
  } catch {
    throw new Error('Durasi video referensi tidak terbaca server — unggah ulang video yang valid.')
  }
  let data: any = null
  try { data = JSON.parse(stdout) } catch { /* ditangani di bawah */ }
  const streams: any[] = Array.isArray(data?.streams) ? data.streams : []
  if (!streams.some((s) => s?.codec_type === 'video')) {
    throw new Error('File referensi bukan video yang terbaca server.')
  }
  const kandidat = [
    Number(data?.format?.duration),
    ...streams.map((s) => Number(s?.duration)),
  ].filter((d) => Number.isFinite(d) && d > 0)
  if (!kandidat.length) {
    throw new Error('Durasi video referensi tidak terbaca server — unggah ulang video yang valid.')
  }
  return Math.max(...kandidat)
}

/**
 * Normalisasi payload r2v lalu potong media[0] ke 10 detik pertama bila
 * lebih panjang. Mengembalikan payload siap upstream (media[0] video,
 * media[1] gambar opsional, tanpa duration). Throw berpesan siap-tampil
 * sebelum job dibuat bila media tidak valid/gagal dipotong.
 */
export async function siapkanPayloadOmniR2v(raw: unknown): Promise<Record<string, unknown>> {
  const normal = normalizeOmniR2vPayload(raw)
  if ('error' in normal) throw new Error(normal.error)
  const payload = normal.payload
  const media = payload.media as string[]
  const { buffer } = decodeDataUri(media[0])

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'arkx-omni-r2v-'))
  try {
    const input = path.join(dir, 'reference')
    await fsp.writeFile(input, buffer)
    const durasi = await probeDurationSeconds(input)
    if (durasi <= OMNI_R2V_MAX_REFERENCE_SECONDS + TOLERANSI_DETIK) return payload

    const output = path.join(dir, 'reference-10s.mp4')
    try {
      await execFileAsync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-protocol_whitelist', 'file,crypto,pipe',
        '-i', input,
        '-t', String(OMNI_R2V_MAX_REFERENCE_SECONDS),
        '-map', '0:v:0',
        '-map', '0:a?',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart',
        output,
      ], { timeout: TRIM_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 })
    } catch {
      throw new Error('Video referensi gagal dipotong otomatis ke 10 detik — potong manual lalu coba lagi. Saldo belum dipotong.')
    }
    const hasil = await fsp.readFile(output)
    if (!hasil.length) {
      throw new Error('Video referensi gagal dipotong otomatis ke 10 detik — potong manual lalu coba lagi. Saldo belum dipotong.')
    }
    const durasiHasil = await probeDurationSeconds(output)
    if (durasiHasil > OMNI_R2V_MAX_REFERENCE_SECONDS + TOLERANSI_DETIK) {
      throw new Error('Video referensi masih lebih dari 10 detik sesudah dipotong — potong manual lalu coba lagi. Saldo belum dipotong.')
    }
    return {
      ...payload,
      media: [`data:video/mp4;base64,${hasil.toString('base64')}`, ...media.slice(1)],
    }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
