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

// ─── Finishing Drama Cina 10/10 ─────────────────────────────────────────────
// Merge dracin SELALU re-encode (bukan concat-copy): canvas final persis
// 1080×1920 (9:16) / 1920×1080 (16:9) walau scene upstream 720, fps 24 CFR,
// hard cut antar-scene (concat filter, BUKAN xfade), audio dialog
// dinormalisasi loudnorm dan dikunci mulai detik 0 sepanjang durasi video.
// CRF 19 + preset veryfast tajam (medium membuat merge 90 dtk timeout), tetapi VBV maxrate membatasi ukuran:
// (3200k video + 160k audio) × 90 dtk ≈ 37,8 MB — jauh di bawah 52 MB.
export type AspekDracin = '9:16' | '16:9'

export interface SceneFinishingDracin {
  durasiDetik: number
  adaAudio: boolean
}

export function dimensiFinishingDracin(aspectRatio: AspekDracin): { width: number; height: number } {
  return aspectRatio === '16:9' ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 }
}

const detik = (n: number) => Math.max(0.01, n).toFixed(3)

/**
 * Filtergraph finishing dracin (murni, tanpa ffmpeg — untuk test).
 * Per scene: video di-trim persis durasinya, SAR dinormalisasi, di-scale
 * lanczos TANPA distorsi (force_original_aspect_ratio=decrease) lalu di-pad
 * simetris ke canvas final (tidak ada konten terpotong seperti crop),
 * fps 24, sharpen ringan untuk upscale. Audio scene di-trim/apad persis
 * durasi scene dan aresample first_pts=0 supaya mulai detik 0 dan tidak
 * bergeser antar-scene; scene tanpa audio diisi anullsrc sepanjang scene.
 * Sesudah concat (hard cut): loudnorm dialog + kunci ulang total durasi.
 */
export function filterFinishingDracin(scenes: SceneFinishingDracin[], aspectRatio: AspekDracin): string {
  if (!scenes.length) throw new Error('Finishing dracin butuh minimal 1 scene')
  const { width, height } = dimensiFinishingDracin(aspectRatio)
  const bagian: string[] = []
  scenes.forEach((scene, i) => {
    const d = detik(scene.durasiDetik)
    bagian.push(
      `[${i}:v]trim=duration=${d},setpts=PTS-STARTPTS,` +
      `scale=trunc(iw*sar/2)*2:ih:flags=lanczos,setsar=1,` +
      `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,` +
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,` +
      `unsharp=5:5:0.6:5:5:0,format=yuv420p[v${i}]`,
    )
    if (scene.adaAudio) {
      bagian.push(
        `[${i}:a]atrim=0:${d},asetpts=PTS-STARTPTS,` +
        `aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
        `apad=whole_dur=${d},atrim=0:${d}[a${i}]`,
      )
    } else {
      bagian.push(
        `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${d},asetpts=PTS-STARTPTS[a${i}]`,
      )
    }
  })
  const total = detik(scenes.reduce((s, x) => s + Math.max(0.01, x.durasiDetik), 0))
  const pasangan = scenes.map((_, i) => `[v${i}][a${i}]`).join('')
  bagian.push(`${pasangan}concat=n=${scenes.length}:v=1:a=1[vcat][acat]`)
  bagian.push(
    `[acat]highpass=f=80,loudnorm=I=-14:TP=-1.5:LRA=11,` +
    `aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
    `apad=whole_dur=${total},atrim=0:${total}[aout]`,
  )
  return bagian.join(';')
}

/** Argumen ffmpeg finishing dracin (murni, tanpa menjalankan ffmpeg). */
export function argsFinishingDracin(
  inputPaths: string[],
  outputPath: string,
  scenes: SceneFinishingDracin[],
  aspectRatio: AspekDracin,
): string[] {
  if (inputPaths.length !== scenes.length) throw new Error('Jumlah input dan scene finishing dracin tidak sama')
  const args: string[] = []
  for (const p of inputPaths) args.push('-protocol_whitelist', 'file,crypto,pipe', '-i', p)
  args.push(
    '-filter_complex', filterFinishingDracin(scenes, aspectRatio),
    '-map', '[vcat]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
    '-maxrate', '3200k', '-bufsize', '6400k',
    '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p',
    '-r', '24', '-g', '48',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart',
    outputPath,
  )
  return args
}

async function probeSceneDracin(file: string): Promise<SceneFinishingDracin> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-protocol_whitelist', 'file,crypto,pipe', '-v', 'error',
    '-show_entries', 'stream=codec_type,duration:format=duration',
    '-of', 'json', file,
  ], { timeout: 30_000 })
  const data = JSON.parse(String(stdout)) as {
    streams?: Array<{ codec_type?: string; duration?: string }>
    format?: { duration?: string }
  }
  const streams = data.streams ?? []
  const video = streams.find((s) => s.codec_type === 'video')
  if (!video) throw new Error('Scene dracin tidak punya stream video')
  const durasi = Number(video.duration) || Number(data.format?.duration)
  if (!Number.isFinite(durasi) || durasi <= 0) throw new Error('Durasi scene dracin tidak bisa dibaca')
  return { durasiDetik: durasi, adaAudio: streams.some((s) => s.codec_type === 'audio') }
}

/**
 * Gabung scene Drama Cina dengan finishing 10/10: selalu re-encode ke
 * canvas 1080 (9:16 → 1080×1920, 16:9 → 1920×1080), hard cut, audio
 * loudnorm sinkron detik 0, faststart. Satu scene pun tetap di-finishing.
 */
export async function gabungVideoDracin(buffers: Buffer[], aspectRatio: AspekDracin = '9:16'): Promise<Buffer> {
  if (!buffers.length) throw new Error('Finishing dracin butuh minimal 1 scene')
  const dir = await tmpdir('arkx-dracin-finishing-')
  try {
    const inputPaths: string[] = []
    const scenes: SceneFinishingDracin[] = []
    for (let i = 0; i < buffers.length; i++) {
      const p = path.join(dir, `scene_${i}.mp4`)
      inputPaths.push(p)
    }
    await Promise.all(buffers.map((b, i) => fsp.writeFile(inputPaths[i], b)))
    scenes.push(...await Promise.all(inputPaths.map((p) => probeSceneDracin(p))))
    const outPath = path.join(dir, 'dracin-finishing.mp4')
    await ffmpeg(argsFinishingDracin(inputPaths, outPath, scenes, aspectRatio))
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
