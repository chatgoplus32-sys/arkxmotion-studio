// ─── ffmpeg di server (worker ARKX Animasi) ─────────────────────────────────
// Dulu tempel suara + gabung scene dikerjakan browser, jadi batch mati saat
// tab ditutup. Worker server memakai ffmpeg VPS yang sama (libass, amix,
// apad, concat tersedia) supaya job bisa ditinggal.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const execFileAsync = promisify(execFile)

async function ffmpeg(args: string[], timeoutMs = 15 * 60_000): Promise<void> {
  try {
    await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    })
  } catch (e: any) {
    const detail = String(e?.stderr || e?.message || e).slice(-500)
    throw new Error(`ffmpeg gagal: ${detail}`)
  }
}

async function durasiVideoFile(file: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', ['-protocol_whitelist', 'file,crypto,pipe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 30_000 })
    const d = Number(String(stdout).trim())
    return Number.isFinite(d) && d > 0 ? d : 15
  } catch {
    return 15
  }
}

async function tmpdir(prefix: string): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix))
}

export interface TempelSuaraOpts {
  /** ASS subtitle yang dibakar ke video (teks narasi per kata). */
  assText?: string
  /** Musik latar (volume kecil, otomatis dipotong sepanjang video). */
  music?: Buffer
  musicVolume?: number
}

/**
 * Ganti audio video dengan voice-over narator (dan musik latar opsional),
 * plus bakar subtitle ASS bila diminta. Video hasil selalu H.264 + AAC agar
 * bisa digabung dengan mulus.
 */
export async function tempelSuaraVideo(video: Buffer, voiceWav: Buffer, opts: TempelSuaraOpts = {}): Promise<Buffer> {
  const dir = await tmpdir('arkx-animasi-mux-')
  try {
    const videoPath = path.join(dir, 'video.mp4')
    const voicePath = path.join(dir, 'voice.wav')
    const outPath = path.join(dir, 'out.mp4')
    await fsp.writeFile(videoPath, video)
    await fsp.writeFile(voicePath, voiceWav)

    const args: string[] = ['-protocol_whitelist', 'file,crypto,pipe', '-i', videoPath, '-protocol_whitelist', 'file,crypto,pipe', '-i', voicePath]
    let musicPath = ''
    if (opts.music) {
      musicPath = path.join(dir, 'music')
      await fsp.writeFile(musicPath, opts.music)
      args.push('-stream_loop', '-1', '-protocol_whitelist', 'file,crypto,pipe', '-i', musicPath)
    }

    const filter: string[] = []
    const durasi = await durasiVideoFile(videoPath)
    // apad WAJIB dibatasi sepanjang video: tanpa whole_dur ia tidak pernah
    // berakhir dan amix(duration=first) macet — frame video tidak mengalir.
    filter.push(`[1:a]apad=whole_dur=${durasi.toFixed(3)}[voice]`)
    let audioMap = '[voice]'
    if (opts.music) {
      const vol = Math.min(0.4, Math.max(0.05, opts.musicVolume ?? 0.16))
      filter.push(`[2:a]volume=${vol.toFixed(2)}[mus]`)
      filter.push('[voice][mus]amix=inputs=2:duration=first:dropout_transition=0[aout]')
      audioMap = '[aout]'
    }
    let videoMap = '0:v'
    if (opts.assText) {
      const assPath = path.join(dir, 'sub.ass')
      await fsp.writeFile(assPath, opts.assText)
      filter.push(`[0:v]ass=${assPath}[vout]`)
      videoMap = '[vout]'
    }

    args.push(
      '-filter_complex', filter.join(';'),
      '-map', videoMap, '-map', audioMap,
      '-shortest',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart',
      outPath,
    )
    await ffmpeg(args)
    return await fsp.readFile(outPath)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

/** Gabung beberapa video scene jadi satu MP4 (copy dulu, re-encode bila beda codec). */
export async function gabungVideo(buffers: Buffer[]): Promise<Buffer> {
  if (buffers.length === 1) return buffers[0]
  const dir = await tmpdir('arkx-animasi-merge-')
  try {
    const listLines: string[] = []
    for (let i = 0; i < buffers.length; i++) {
      const name = `scene_${i}.mp4`
      await fsp.writeFile(path.join(dir, name), buffers[i])
      listLines.push(`file '${name}'`)
    }
    const listPath = path.join(dir, 'list.txt')
    await fsp.writeFile(listPath, listLines.join('\n') + '\n')
    const outPath = path.join(dir, 'merged.mp4')
    try {
      await ffmpeg(['-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,crypto,pipe', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', outPath])
    } catch {
      // Scene yang belum di-mux bisa beda parameter encoder — gabung ulang
      // dengan decode/encode supaya tetap jadi satu video utuh.
      await ffmpeg([
        '-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,crypto,pipe', '-i', listPath,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outPath,
      ])
    }
    return await fsp.readFile(outPath)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}
