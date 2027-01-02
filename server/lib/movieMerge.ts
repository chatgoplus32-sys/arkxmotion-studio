// ─── Merge full movie Generate Movie Muse 2.0 (ffmpeg server) ──────────────
// Mengikuti finishing Penjaga Gerbang yang disetujui user: intro emboss
// ARKX MOTION STUDIO PRESENT + judul, watermark emboss kanan bawah, xfade
// energy-flash 0,7 detik antar part tanpa kartu episode, audio crossfade,
// backsound genre di-ducking di bawah dialog, outro bersih judul+studio
// (tanpa tulisan episode berikutnya), 1080p CRF22 maxrate 6 Mbps faststart.
// Backsound auto = sintesis prosedural server per genre (tanpa lagu berhak
// cipta). Dakwah: pad lembut prosedural, BUKAN nasheed rekaman asli — UI
// menyediakan opsi tanpa backsound / URL backsound sendiri.
import { spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fetchSafePublic } from './ssrfGuard.js'
import { getR2Client, r2BucketName, UPLOAD_DIR } from './mediaStorage.js'
import {
  MOVIE_MERGE_LIMITS, urlMediaMovieAman,
  type MovieBacksoundMode, type MovieGenre, type MovieRatio,
} from '../../shared/generateMovie.js'

const FONT = '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf'
const FONT_CADANGAN = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
const fontFile = () => (fs.existsSync(FONT) ? FONT : FONT_CADANGAN)

export function escapeDrawtext(teks: string): string {
  return String(teks || '')
    .replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'")
    .replace(/%/g, '\\%').replace(/\[/g, '\\[').replace(/\]/g, '\\]')
    .replace(/[\r\n]+/g, ' ').slice(0, 90)
}

function jalankan(
  cmd: string, args: string[], opts: { timeoutMs?: number; signal?: AbortSignal; onStderr?: (s: string) => void } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const anak = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''; let err = ''
    const timer = setTimeout(() => {
      anak.kill('SIGKILL')
      reject(new Error(`${cmd} timeout ${Math.round((opts.timeoutMs || 0) / 1000)} detik`))
    }, opts.timeoutMs || 20 * 60_000)
    const batal = () => { anak.kill('SIGKILL') }
    opts.signal?.addEventListener('abort', batal, { once: true })
    anak.stdout.on('data', (d) => { out += d })
    anak.stderr.on('data', (d) => { const s = String(d); err += s; opts.onStderr?.(s) })
    anak.on('error', (e) => { clearTimeout(timer); reject(e) })
    anak.on('close', (code) => {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', batal)
      if (opts.signal?.aborted) return reject(new Error('Merge dibatalkan.'))
      if (code === 0) return resolve(out)
      reject(new Error(`${cmd} gagal (${code}): ${err.slice(-600)}`))
    })
  })
}

const ffmpeg = (args: string[], opts?: Parameters<typeof jalankan>[2]) =>
  jalankan('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], opts)

export interface InfoMediaMovie { durationSec: number; hasAudio: boolean; width: number; height: number }

export async function probeMediaMovie(file: string): Promise<InfoMediaMovie> {
  const out = await jalankan('ffprobe', [
    '-protocol_whitelist', 'file,crypto,pipe', '-v', 'error',
    '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file,
  ], { timeoutMs: 30_000 })
  const data = JSON.parse(out) as any
  const streams = data.streams || []
  const video = streams.find((s: any) => s.codec_type === 'video')
  if (!video) throw new Error('File part tidak punya stream video.')
  const durationSec = Number(data.format?.duration)
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Error('Durasi part tidak bisa dibaca.')
  return {
    durationSec,
    hasAudio: streams.some((s: any) => s.codec_type === 'audio'),
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
  }
}

/** Unduh media milik project (URL tersimpan di DB) dengan cap ukuran + anti-SSRF. */
export async function unduhMediaMovie(url: string, maxBytes: number): Promise<Buffer> {
  if (!urlMediaMovieAman(url)) throw new Error('URL media part tidak aman/tidak diizinkan.')
  if (url.startsWith('/api/public/r2-file/')) {
    const key = decodeURIComponent(url.slice('/api/public/r2-file/'.length).split(/[?#]/)[0])
    const abs = path.resolve(UPLOAD_DIR, key)
    if (!abs.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) throw new Error('Path media tidak valid.')
    const stat = await fsp.stat(abs)
    if (stat.size > maxBytes) throw new Error('File part melebihi batas ukuran merge.')
    return fsp.readFile(abs)
  }
  if (url.startsWith('/api/public/r2-object/')) {
    const key = decodeURIComponent(url.slice('/api/public/r2-object/'.length).split(/[?#]/)[0])
    const r2 = await getR2Client()
    if (!r2) throw new Error('Penyimpanan R2 tidak aktif untuk membaca part.')
    const hasil = await r2.client.send(new r2.GetObjectCommand({ Bucket: r2BucketName(), Key: key }))
    const buf = Buffer.from(await hasil.Body.transformToByteArray())
    if (buf.length > maxBytes) throw new Error('File part melebihi batas ukuran merge.')
    return buf
  }
  const res = await fetchSafePublic(url, { signal: AbortSignal.timeout(180_000) })
  if (!res.ok || !res.body) throw new Error(`Gagal mengunduh part (HTTP ${res.status}).`)
  const declared = Number(res.headers.get('content-length') || 0)
  if (declared > maxBytes) throw new Error('File part melebihi batas ukuran merge.')
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    total += chunk.length
    if (total > maxBytes) throw new Error('File part melebihi batas ukuran merge.')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

// ─── Backsound prosedural per genre (WAV PCM16 stereo 48k) ─────────────────
const GENRE_AUDIO: Record<MovieGenre, { root: number; tempo: number; taiko: number; pulse: number; pad: number; arp: number }> = {
  action: { root: 73.42, tempo: 1.5, taiko: 0.5, pulse: 0.09, pad: 0.035, arp: 0 },
  horor: { root: 55, tempo: 2.4, taiko: 0.35, pulse: 0.05, pad: 0.045, arp: 0 },
  drama: { root: 87.31, tempo: 2.0, taiko: 0, pulse: 0.03, pad: 0.04, arp: 0.02 },
  anime: { root: 82.41, tempo: 1.2, taiko: 0.3, pulse: 0.07, pad: 0.03, arp: 0.05 },
  // Dakwah: pad sangat lembut saja, bukan nasheed/MIDI religi.
  dakwah: { root: 73.42, tempo: 3.0, taiko: 0, pulse: 0, pad: 0.03, arp: 0 },
}

export function synthBacksoundWav(genre: MovieGenre, durationSec: number): Buffer {
  const SR = 48000
  const dur = Math.max(1, Math.min(900, durationSec))
  const N = Math.floor(dur * SR)
  const x = new Float32Array(N)
  const cfg = GENRE_AUDIO[genre] || GENRE_AUDIO.action
  let seed = 7
  const acak = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x40000000 - 1 }
  const tambah = (seg: Float32Array, startSec: number) => {
    const i = Math.floor(startSec * SR)
    for (let j = 0; j < seg.length && i + j < N; j++) x[i + j] += seg[j]
  }
  const chords = [[1, 1.189, 1.5], [0.794, 1, 1.189], [1.189, 1.5, 1.782], [0.891, 1.122, 1.335]]
  const bar = cfg.tempo * 4
  for (let t = 0, i = 0; t < dur; t += bar, i++) {
    const notes = chords[i % 4].map((r) => cfg.root * 2 * r)
    const n = Math.floor(Math.min(bar, dur - t) * SR)
    const pad = new Float32Array(n)
    for (let j = 0; j < n; j++) {
      const tt = j / SR
      const env = Math.min(1, tt * 0.8) * Math.min(1, (n / SR - tt) * 0.8)
      let v = 0
      for (const f of notes) v += Math.sin(2 * Math.PI * f * tt) + 0.35 * Math.sin(2 * Math.PI * f * 2 * tt)
      pad[j] = cfg.pad * v * env
    }
    tambah(pad, t)
    if (cfg.pulse > 0) {
      for (let s = t; s < Math.min(dur, t + bar); s += cfg.tempo / 4) {
        const m = Math.floor(0.3 * SR); const seg = new Float32Array(m)
        for (let j = 0; j < m; j++) {
          const tt = j / SR
          seg[j] = cfg.pulse * (Math.sin(2 * Math.PI * cfg.root * tt) + 0.6 * Math.sin(2 * Math.PI * cfg.root * 2 * tt)) * Math.exp(-tt * 7)
        }
        tambah(seg, s)
      }
    }
    if (cfg.taiko > 0) {
      for (let b = 0; b < 4; b++) {
        const m = Math.floor(0.9 * SR); const seg = new Float32Array(m)
        for (let j = 0; j < m; j++) {
          const tt = j / SR
          seg[j] = cfg.taiko * (b % 2 ? 0.6 : 1) *
            (Math.sin(2 * Math.PI * (90 * Math.exp(-tt * 3) + 42) * tt) * Math.exp(-tt * 4.5) + 0.1 * acak() * Math.exp(-tt * 30))
        }
        tambah(seg, t + b * cfg.tempo)
      }
    }
    if (cfg.arp > 0) {
      const skala = [2, 2.378, 3, 4, 3, 2.378]
      for (let s = 0; s < 8; s++) {
        const f = cfg.root * skala[(i * 8 + s) % skala.length]
        const m = Math.floor(0.25 * SR); const seg = new Float32Array(m)
        for (let j = 0; j < m; j++) seg[j] = cfg.arp * Math.sin(2 * Math.PI * f * (j / SR)) * Math.exp(-(j / SR) * 10)
        tambah(seg, t + s * bar / 8)
      }
    }
  }
  let puncak = 0
  for (let i = 0; i < N; i++) {
    const t = i / SR
    x[i] *= Math.min(1, t / 0.4) * Math.min(1, (dur - t) / 2)
    puncak = Math.max(puncak, Math.abs(x[i]))
  }
  const skala = puncak > 0 ? 0.89 / puncak : 1
  const buf = Buffer.alloc(44 + N * 4)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32)
  buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(N * 4, 40)
  for (let i = 0; i < N; i++) {
    const v = Math.max(-32767, Math.min(32767, Math.round(x[i] * skala * 32767)))
    buf.writeInt16LE(v, 44 + i * 4)
    buf.writeInt16LE(Math.round(v * 0.98), 44 + i * 4 + 2)
  }
  return buf
}

// ─── Filtergraph merge (murni, untuk tes) ───────────────────────────────────
export interface RencanaMergeMovie {
  durations: number[]
  hasAudio: boolean[]
  ratio: MovieRatio
  adaBacksound: boolean
  totalSec: number
  filter: string
}

export function dimensiMovie(ratio: MovieRatio): { width: number; height: number } {
  return ratio === '9:16' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }
}

export function buildMergeFilter(opts: {
  durations: number[]; hasAudio: boolean[]; ratio: MovieRatio; adaBacksound: boolean
}): RencanaMergeMovie {
  const { introSec, outroSec, xfadeSec } = MOVIE_MERGE_LIMITS
  const { width, height } = dimensiMovie(opts.ratio)
  const n = opts.durations.length
  if (!n) throw new Error('Merge butuh minimal 1 part.')
  const skala = `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p`
  const bagian: string[] = []
  bagian.push(`[0:v]scale=${width}:${height},zoompan=z='1+0.04*on/${Math.round(introSec * 24)}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${Math.round(introSec * 24)}:s=${width}x${height}:fps=24,trim=0:${introSec},setpts=PTS-STARTPTS,format=yuv420p[v0]`)
  opts.durations.forEach((d, i) => {
    bagian.push(`[${i + 1}:v]trim=0:${d.toFixed(3)},setpts=PTS-STARTPTS,${skala.replace('format=yuv420p', 'unsharp=5:5:0.5:5:5:0,eq=contrast=1.04:saturation=1.07,format=yuv420p')}[v${i + 1}]`)
  })
  bagian.push(`[${n + 1}:v]scale=${width}:${height},zoompan=z='1+0.04*on/${Math.round(outroSec * 24)}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${Math.round(outroSec * 24)}:s=${width}x${height}:fps=24,trim=0:${outroSec},setpts=PTS-STARTPTS,format=yuv420p,fade=t=out:st=${(outroSec - 0.7).toFixed(2)}:d=0.7[v${n + 1}]`)
  const semuaDurasi = [introSec, ...opts.durations, outroSec]
  let total = semuaDurasi[0]
  let label = 'v0'
  for (let i = 1; i < semuaDurasi.length; i++) {
    const transisi = i === 1 || i === semuaDurasi.length - 1 ? 'fadeblack' : 'fadewhite'
    bagian.push(`[${label}][v${i}]xfade=transition=${transisi}:duration=${xfadeSec}:offset=${(total - xfadeSec).toFixed(3)}[x${i}]`)
    total += semuaDurasi[i] - xfadeSec
    label = `x${i}`
  }
  bagian.push(`[${n + 2}:v]scale=${Math.round(width * 0.22)}:-1,format=rgba,colorchannelmixer=aa=0.55[wm]`)
  bagian.push(`[${label}][wm]overlay=W-w-40:H-h-30:enable='between(t,${introSec},${(total - outroSec).toFixed(3)})'[vout]`)
  // Audio: hening intro/outro + part, acrossfade sejajar xfade.
  bagian.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${introSec},asetpts=PTS-STARTPTS[a0]`)
  opts.durations.forEach((d, i) => {
    if (opts.hasAudio[i]) {
      bagian.push(`[${i + 1}:a]atrim=0:${d.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${d.toFixed(3)},atrim=0:${d.toFixed(3)}[a${i + 1}]`)
    } else {
      bagian.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${d.toFixed(3)},asetpts=PTS-STARTPTS[a${i + 1}]`)
    }
  })
  bagian.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${outroSec},asetpts=PTS-STARTPTS[a${n + 1}]`)
  let alabel = 'a0'
  for (let i = 1; i < semuaDurasi.length; i++) {
    bagian.push(`[${alabel}][a${i}]acrossfade=d=${xfadeSec}:c1=tri:c2=tri[ac${i}]`)
    alabel = `ac${i}`
  }
  if (opts.adaBacksound) {
    bagian.push(`[${alabel}]asplit=2[origv][sc]`)
    bagian.push(`[${n + 3}:a]atrim=0:${total.toFixed(3)},aresample=48000,volume=0.34[mus]`)
    bagian.push('[mus][sc]sidechaincompress=threshold=0.02:ratio=5:attack=6:release=320:makeup=1[duck]')
    bagian.push('[origv]volume=0.88[ov]')
    bagian.push('[ov][duck]amix=inputs=2:normalize=0,volume=-1dB,alimiter=limit=0.89[aout]')
  } else {
    bagian.push(`[${alabel}]volume=-1dB,alimiter=limit=0.89[aout]`)
  }
  return { durations: opts.durations, hasAudio: opts.hasAudio, ratio: opts.ratio, adaBacksound: opts.adaBacksound, totalSec: total, filter: bagian.join(';') }
}

async function buatGambarJudul(
  bgPath: string, outPath: string, ratio: MovieRatio,
  baris: { teks: string; ukuran: number; warna: string; y: number }[],
  signal?: AbortSignal,
): Promise<void> {
  const { width, height } = dimensiMovie(ratio)
  const font = fontFile()
  const filter = [
    `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height}`,
    'gblur=sigma=2,eq=brightness=-0.22:saturation=1.05',
    `drawbox=x=0:y=${Math.round(height * 0.3)}:w=${width}:h=${Math.round(height * 0.42)}:color=black@0.45:t=fill`,
    ...baris.flatMap((b) => {
      const ukuran = Math.round(b.ukuran * (ratio === '9:16' ? 0.8 : 1))
      const dasar = `fontfile=${font}:text='${escapeDrawtext(b.teks)}':fontsize=${ukuran}:x=(w-text_w)/2`
      return [
        `drawtext=${dasar}:y=${b.y + 5}:fontcolor=black@0.9`,
        `drawtext=${dasar}:y=${b.y - 2}:fontcolor=white@0.55`,
        `drawtext=${dasar}:y=${b.y}:fontcolor=${b.warna}`,
      ]
    }),
  ].join(',')
  await ffmpeg(['-protocol_whitelist', 'file,crypto,pipe', '-i', bgPath, '-vf', filter, '-frames:v', '1', outPath],
    { timeoutMs: 60_000, signal })
}

async function buatWatermarkPng(outPath: string, signal?: AbortSignal): Promise<void> {
  const font = fontFile()
  const teks = 'ARKX MOTION STUDIO'
  const filter = [
    `drawtext=fontfile=${font}:text='${teks}':fontsize=44:x=(w-text_w)/2+3:y=24:fontcolor=black@0.8`,
    `drawtext=fontfile=${font}:text='${teks}':fontsize=44:x=(w-text_w)/2-1:y=19:fontcolor=white@0.6`,
    `drawtext=fontfile=${font}:text='${teks}':fontsize=44:x=(w-text_w)/2:y=21:fontcolor=0xFFD700@0.92`,
  ].join(',')
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black@0:s=760x90,format=rgba', '-vf', filter, '-frames:v', '1', outPath],
    { timeoutMs: 60_000, signal })
}

export interface HasilMergeMovie {
  video: Buffer
  thumbnail: Buffer
  durationSec: number
  partCount: number
}

export async function mergeMovie(opts: {
  title: string
  genre: MovieGenre
  ratio: MovieRatio
  partUrls: string[]
  thumbnailUrl?: string
  backsoundMode: MovieBacksoundMode
  customBacksoundUrl?: string
  onProgress?: (progress: number, stage: string) => void
  signal?: AbortSignal
}): Promise<HasilMergeMovie> {
  const batas = MOVIE_MERGE_LIMITS
  if (opts.partUrls.length < 2) throw new Error('Gabung full movie butuh minimal 2 part selesai.')
  if (opts.partUrls.length > batas.maxParts) {
    throw new Error(`Merge maksimal ${batas.maxParts} part sekali jalan (batas server); gabung bertahap per ${batas.maxParts} part.`)
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'arkx-movie-merge-'))
  try {
    const partPaths: string[] = []
    const infos: InfoMediaMovie[] = []
    let totalBytes = 0
    for (let i = 0; i < opts.partUrls.length; i++) {
      if (opts.signal?.aborted) throw new Error('Merge dibatalkan.')
      opts.onProgress?.(Math.round((i / opts.partUrls.length) * 25), `Mengunduh part ${i + 1}/${opts.partUrls.length}`)
      const buf = await unduhMediaMovie(opts.partUrls[i], batas.maxPartBytes)
      totalBytes += buf.length
      if (totalBytes > batas.maxTotalBytes) throw new Error('Total ukuran part melebihi batas merge server.')
      const p = path.join(dir, `part_${i}.mp4`)
      await fsp.writeFile(p, buf)
      const info = await probeMediaMovie(p)
      if (info.durationSec > 45) throw new Error(`Part ${i + 1} berdurasi ${Math.round(info.durationSec)} detik, melebihi batas part movie.`)
      partPaths.push(p); infos.push(info)
    }
    // Potong ekor 0,7 dtk part non-terakhir (kartu judul upstream) supaya
    // transisi tidak terlihat; part terakhir utuh.
    const durations = infos.map((info, i) =>
      i < infos.length - 1 && info.durationSec >= 10 ? info.durationSec - 0.7 : info.durationSec)
    const totalPart = durations.reduce((s, d) => s + d, 0)
    if (totalPart > batas.maxTotalDurationSec) {
      throw new Error(`Total durasi part ${Math.round(totalPart)} detik melebihi batas merge ${batas.maxTotalDurationSec} detik.`)
    }
    opts.onProgress?.(28, 'Menyiapkan intro, outro, thumbnail')
    const bgPath = path.join(dir, 'bg.jpg')
    let bgSiap = false
    if (opts.thumbnailUrl && urlMediaMovieAman(opts.thumbnailUrl)) {
      try {
        const buf = await unduhMediaMovie(opts.thumbnailUrl, 30 * 1024 * 1024)
        await fsp.writeFile(bgPath, buf)
        await probeMediaMovie(bgPath).catch(() => null)
        bgSiap = true
      } catch { bgSiap = false }
    }
    if (!bgSiap) {
      await ffmpeg(['-protocol_whitelist', 'file,crypto,pipe', '-ss', '1', '-i', partPaths[0], '-frames:v', '1', bgPath],
        { timeoutMs: 60_000, signal: opts.signal })
    }
    const { height } = dimensiMovie(opts.ratio)
    const introPath = path.join(dir, 'intro.jpg')
    const outroPath = path.join(dir, 'outro.jpg')
    const thumbPath = path.join(dir, 'thumbnail.jpg')
    const wmPath = path.join(dir, 'watermark.png')
    await buatGambarJudul(bgPath, introPath, opts.ratio, [
      { teks: 'ARKX MOTION STUDIO', ukuran: 92, warna: '0xFFD700', y: Math.round(height * 0.36) },
      { teks: 'P R E S E N T', ukuran: 64, warna: 'white', y: Math.round(height * 0.47) },
      { teks: opts.title.toUpperCase(), ukuran: 58, warna: '0xFFD700', y: Math.round(height * 0.58) },
    ], opts.signal)
    await buatGambarJudul(bgPath, outroPath, opts.ratio, [
      { teks: opts.title.toUpperCase(), ukuran: 76, warna: '0xFFD700', y: Math.round(height * 0.43) },
      { teks: 'ARKX MOTION STUDIO', ukuran: 44, warna: '0xCCCCCC', y: Math.round(height * 0.55) },
    ], opts.signal)
    await buatGambarJudul(bgPath, thumbPath, opts.ratio, [
      { teks: opts.title.toUpperCase(), ukuran: 84, warna: '0xFFD700', y: Math.round(height * 0.42) },
      { teks: `EPISODE 1-${opts.partUrls.length}  FULL MOVIE`, ukuran: 64, warna: 'white', y: Math.round(height * 0.54) },
    ], opts.signal)
    await buatWatermarkPng(wmPath, opts.signal)

    const adaBacksound = opts.backsoundMode !== 'none'
    const rencana = buildMergeFilter({
      durations, hasAudio: infos.map((x) => x.hasAudio), ratio: opts.ratio, adaBacksound,
    })
    let backsoundPath = ''
    if (adaBacksound) {
      backsoundPath = path.join(dir, 'backsound.wav')
      if (opts.backsoundMode === 'custom') {
        if (!opts.customBacksoundUrl) throw new Error('URL backsound sendiri wajib diisi untuk mode custom.')
        const buf = await unduhMediaMovie(opts.customBacksoundUrl, 60 * 1024 * 1024)
        const mentah = path.join(dir, 'backsound-mentah')
        await fsp.writeFile(mentah, buf)
        await ffmpeg(['-stream_loop', '-1', '-protocol_whitelist', 'file,crypto,pipe', '-i', mentah,
          '-t', rencana.totalSec.toFixed(3), '-ar', '48000', '-ac', '2', backsoundPath],
          { timeoutMs: 120_000, signal: opts.signal })
      } else {
        await fsp.writeFile(backsoundPath, synthBacksoundWav(opts.genre, rencana.totalSec))
      }
    }
    opts.onProgress?.(35, 'Menggabungkan full movie (ffmpeg)')
    const outPath = path.join(dir, 'full-movie.mp4')
    const args: string[] = ['-i', introPath]
    for (const p of partPaths) args.push('-protocol_whitelist', 'file,crypto,pipe', '-i', p)
    args.push('-i', outroPath, '-i', wmPath)
    if (adaBacksound) args.push('-i', backsoundPath)
    args.push(
      '-filter_complex', rencana.filter,
      '-map', '[vout]', '-map', '[aout]',
      '-t', rencana.totalSec.toFixed(3),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-tune', 'film',
      '-maxrate', '6M', '-bufsize', '12M', '-profile:v', 'high', '-level', '4.2',
      '-pix_fmt', 'yuv420p', '-r', '24',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-movflags', '+faststart', '-progress', 'pipe:2', '-nostats',
      '-metadata', `title=${opts.title} - Full Movie | ARKX MOTION STUDIO`,
      outPath,
    )
    let sisa = ''
    await ffmpeg(args, {
      timeoutMs: 30 * 60_000,
      signal: opts.signal,
      onStderr: (s) => {
        sisa += s
        const cocok = [...sisa.matchAll(/out_time_ms=(\d+)/g)].pop()
        if (cocok) {
          const detik = Number(cocok[1]) / 1_000_000
          const persen = 35 + Math.min(60, Math.round((detik / rencana.totalSec) * 60))
          opts.onProgress?.(persen, 'Menggabungkan full movie (ffmpeg)')
        }
        if (sisa.length > 20000) sisa = sisa.slice(-5000)
      },
    })
    const infoHasil = await probeMediaMovie(outPath)
    opts.onProgress?.(98, 'Menyimpan hasil')
    return {
      video: await fsp.readFile(outPath),
      thumbnail: await fsp.readFile(thumbPath),
      durationSec: infoHasil.durationSec,
      partCount: opts.partUrls.length,
    }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}
