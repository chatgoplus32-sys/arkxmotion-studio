import { FFmpeg } from '@ffmpeg/ffmpeg'
import { fetchFile } from '@ffmpeg/util'

// ── Pemuatan FFmpeg (dipakai semua tool video di browser) ──────────────────
// Core FFmpeg (±31 MB wasm) dimuat dari CDN saat pertama kali dibutuhkan.
// Dulu hanya dari unpkg, tanpa retry/fallback/timeout: di jaringan atau
// perangkat member tertentu unduhan gagal/menggantung dan error-nya tampil
// sebagai "undefined" karena penolakan dari worker ffmpeg.wasm bukan objek
// Error standar (tidak punya .message). Sekarang: unpkg tetap sumber utama
// (perilaku user yang selama ini lancar tidak berubah), lalu fallback
// jsDelivr untuk paket/versi/path yang sama, lalu unpkg sekali lagi untuk
// gangguan sesaat. API publik getFFmpeg() tidak berubah.

/**
 * Ubah nilai error apa pun menjadi teks yang layak ditampilkan ke user.
 * Tidak pernah menghasilkan "undefined"/kosong: worker ffmpeg.wasm bisa
 * menolak promise dengan string atau objek tanpa .message.
 */
export function formatUnknownError(
  error: unknown,
  fallback = 'penyebab tidak diketahui (browser tidak memberikan detail error)'
): string {
  const MAX = 500
  const clean = (s: string): string | null => {
    const t = s.trim()
    if (!t || t === 'undefined' || t === 'null') return null
    return t.length > MAX ? `${t.slice(0, MAX)}…` : t
  }

  if (typeof error === 'string') return clean(error) ?? fallback
  if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') {
    return String(error)
  }
  if (error && typeof error === 'object') {
    const e = error as { message?: unknown; name?: unknown; code?: unknown }
    const message = typeof e.message === 'string' ? clean(e.message) : null
    const name = typeof e.name === 'string' ? clean(e.name) : null
    if (message) {
      // DOMException-like: sertakan nama bila memberi konteks (mis. AbortError).
      return name && name !== 'Error' && !message.includes(name) ? `${name}: ${message}` : message
    }
    if (name) {
      const code = typeof e.code === 'string' || typeof e.code === 'number' ? ` (kode ${e.code})` : ''
      return `${name}${code}`
    }
    try {
      const json = JSON.stringify(error)
      if (json && json !== '{}') return clean(json) ?? fallback
    } catch {
      // Objek sirkular dsb. — jatuh ke fallback di bawah.
    }
  }
  return fallback
}

export interface FFmpegCoreSource {
  name: string
  baseURL: string
}

/** Urutan percobaan muat core: utama, fallback, lalu utama sekali lagi. */
export const FFMPEG_CORE_SOURCES: FFmpegCoreSource[] = [
  { name: 'unpkg', baseURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm' },
  { name: 'jsDelivr', baseURL: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm' },
  { name: 'unpkg', baseURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm' },
]

/**
 * Batas total per percobaan (unduh core.js + wasm ±31 MB + inisialisasi).
 * 150 detik memberi ruang jaringan lambat yang masih bergerak (±1,7 Mbps
 * sudah cukup), tapi tidak menggantung selamanya. Unduhan yang berhenti
 * total terdeteksi lebih cepat lewat batas stall di bawah, jadi fallback
 * ke CDN lain tidak perlu menunggu 150 detik pada kasus yang umum
 * (CDN terblokir/putus). Trade-off: koneksi yang sangat lambat tapi stabil
 * di bawah ±1,7 Mbps kini gagal dengan pesan jelas, bukan menunggu tanpa
 * kepastian seperti sebelumnya.
 */
export const FFMPEG_LOAD_TIMEOUT_MS = 150_000
/** Unduhan dianggap berhenti bila tidak ada data baru selama ini. */
export const FFMPEG_LOAD_STALL_TIMEOUT_MS = 30_000
export const FFMPEG_LOAD_RETRY_DELAY_MS = 1_000

export interface FFmpegLike {
  load: (
    config: { coreURL: string; wasmURL: string },
    options?: { signal?: AbortSignal }
  ) => Promise<unknown>
  terminate: () => void
}

export interface FFmpegLoaderDeps {
  createFFmpeg: () => FFmpegLike
  fetchBlobURL: (
    url: string,
    mimeType: string,
    signal: AbortSignal,
    onActivity: () => void
  ) => Promise<string>
  revokeBlobURL?: (url: string) => void
  sources?: FFmpegCoreSource[]
  timeoutMs?: number
  stallTimeoutMs?: number
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
}

/**
 * Muat FFmpeg dengan retry/fallback antar-CDN. Dependensi diinjeksi supaya
 * logikanya bisa diuji unit tanpa jaringan dan tanpa wasm asli.
 */
export async function loadFFmpegWithFallback(deps: FFmpegLoaderDeps): Promise<FFmpegLike> {
  const sources = deps.sources ?? FFMPEG_CORE_SOURCES
  const timeoutMs = deps.timeoutMs ?? FFMPEG_LOAD_TIMEOUT_MS
  const stallTimeoutMs = deps.stallTimeoutMs ?? FFMPEG_LOAD_STALL_TIMEOUT_MS
  const retryDelayMs = deps.retryDelayMs ?? FFMPEG_LOAD_RETRY_DELAY_MS
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const failures: string[] = []

  for (let attempt = 0; attempt < sources.length; attempt++) {
    const source = sources[attempt]
    const controller = new AbortController()
    let timeoutKind: 'total' | 'stall' | null = null
    let stallTimer: ReturnType<typeof setTimeout> | null = null
    const armStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        timeoutKind = 'stall'
        controller.abort()
      }, stallTimeoutMs)
    }
    const totalTimer = setTimeout(() => {
      timeoutKind = 'total'
      controller.abort()
    }, timeoutMs)
    const blobURLs: string[] = []
    let ffmpeg: FFmpegLike | null = null
    try {
      ffmpeg = deps.createFFmpeg()
      armStallTimer()
      const coreURL = await deps.fetchBlobURL(
        `${source.baseURL}/ffmpeg-core.js`,
        'text/javascript',
        controller.signal,
        armStallTimer
      )
      blobURLs.push(coreURL)
      const wasmURL = await deps.fetchBlobURL(
        `${source.baseURL}/ffmpeg-core.wasm`,
        'application/wasm',
        controller.signal,
        armStallTimer
      )
      blobURLs.push(wasmURL)
      // Unduhan selesai: yang tersisa inisialisasi wasm, cukup dijaga
      // batas total (tidak ada data jaringan lagi yang bisa di-stall).
      if (stallTimer) clearTimeout(stallTimer)
      stallTimer = null
      await ffmpeg.load({ coreURL, wasmURL }, { signal: controller.signal })
      return ffmpeg
    } catch (e) {
      // Instance yang gagal jangan dipakai lagi; blob URL percobaan ini
      // dibuang supaya tidak menahan memori (wasm ±31 MB) di HP member.
      try {
        ffmpeg?.terminate()
      } catch {
        // Sudah mati — abaikan.
      }
      for (const url of blobURLs) {
        try {
          deps.revokeBlobURL?.(url)
        } catch {
          // Abaikan; kegagalan revoke tidak boleh menutupi error asli.
        }
      }
      const detail =
        timeoutKind === 'total'
          ? `melewati batas waktu ${Math.round(timeoutMs / 1000)} detik (koneksi terlalu lambat)`
          : timeoutKind === 'stall'
            ? `unduhan berhenti, tidak ada data selama ${Math.round(stallTimeoutMs / 1000)} detik`
            : formatUnknownError(e)
      failures.push(`${source.name}: ${detail}`)
    } finally {
      clearTimeout(totalTimer)
      if (stallTimer) clearTimeout(stallTimer)
    }
    if (attempt < sources.length - 1 && retryDelayMs > 0) await sleep(retryDelayMs)
  }

  throw new Error(
    `FFmpeg gagal dimuat dari semua sumber (${failures.join('; ')}). ` +
      'Periksa koneksi internet (coba WiFi), gunakan Chrome versi terbaru, tutup tab lain, lalu coba lagi.'
  )
}

/**
 * Unduh file core menjadi blob URL — setara toBlobURL dari @ffmpeg/util,
 * ditambah: cek status HTTP (404 tidak lagi lolos jadi blob rusak),
 * AbortSignal untuk timeout, dan callback aktivitas per potongan data
 * untuk deteksi stall.
 */
async function fetchAsBlobURL(
  url: string,
  mimeType: string,
  signal: AbortSignal,
  onActivity: () => void
): Promise<string> {
  const resp = await fetch(url, { signal })
  onActivity()
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} saat mengunduh ${url.split('/').pop() ?? 'file FFmpeg'}`)
  }
  const reader = resp.body?.getReader()
  if (!reader) {
    const buf = await resp.arrayBuffer()
    onActivity()
    return URL.createObjectURL(new Blob([buf], { type: mimeType }))
  }
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      total += value.byteLength
      onActivity()
    }
  }
  const data = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    data.set(chunk, offset)
    offset += chunk.byteLength
  }
  return URL.createObjectURL(new Blob([data], { type: mimeType }))
}

/**
 * Singleton promise: panggilan paralel berbagi satu proses muat (dulu bisa
 * membuat beberapa instance FFmpeg sekaligus), hasil sukses di-cache, dan
 * kegagalan total mereset state supaya percobaan berikutnya benar-benar
 * mencoba lagi dari awal.
 */
export function createFFmpegSingleton<T>(load: () => Promise<T>): () => Promise<T> {
  let instance: T | null = null
  let loading: Promise<T> | null = null
  return () => {
    if (instance) return Promise.resolve(instance)
    if (!loading) {
      loading = load().then(
        (loaded) => {
          instance = loaded
          loading = null
          return loaded
        },
        (e) => {
          loading = null
          throw e
        }
      )
    }
    return loading
  }
}

const loadSharedFFmpeg = createFFmpegSingleton<FFmpeg>(
  () =>
    loadFFmpegWithFallback({
      createFFmpeg: () => new FFmpeg(),
      fetchBlobURL: fetchAsBlobURL,
      revokeBlobURL: (url) => URL.revokeObjectURL(url),
    }) as Promise<FFmpeg>
)

export function getFFmpeg(): Promise<FFmpeg> {
  return loadSharedFFmpeg()
}

function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return `${mb.toFixed(1)} MB`
}

export async function trimVideoFFmpeg(
  file: File,
  maxDuration: number,
  onProgress?: (msg: string, pct?: number) => void
): Promise<File> {
  onProgress?.('Loading FFmpeg for trim...')
  const ffmpeg = await getFFmpeg()

  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase()
  const inputFile = `trim_in_${Date.now()}.${ext}`
  const outputFile = `trim_out_${Date.now()}.mp4`
  const inputData = await fetchFile(file)
  await ffmpeg.writeFile(inputFile, inputData)

  try {
    onProgress?.(`Trimming to ${maxDuration}s...`, 30)
    await ffmpeg.exec([
      '-i', inputFile,
      '-t', String(maxDuration),
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      outputFile,
    ])

    const data = await ffmpeg.readFile(outputFile)
    await ffmpeg.deleteFile(outputFile).catch(() => {})
    const dataBytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    const byteLength = dataBytes.byteLength

    onProgress?.(`Trimmed — ${formatSize(byteLength)}`, 100)
    const buf = new ArrayBuffer(byteLength)
    new Uint8Array(buf).set(dataBytes)
    const outName = file.name.replace(/\.[^.]+$/, '_trimmed.mp4')
    return new File([buf], outName, { type: 'video/mp4' })
  } finally {
    await ffmpeg.deleteFile(inputFile).catch(() => {})
  }
}

export interface DelogoBox {
  /** Koordinat piksel absolut dalam frame video */
  x: number
  y: number
  w: number
  h: number
}

export async function removeWatermarkFFmpeg(
  file: File,
  box: DelogoBox,
  onProgress?: (msg: string, pct?: number) => void
): Promise<File> {
  const x = Math.max(0, Math.round(box.x))
  const y = Math.max(0, Math.round(box.y))
  const w = Math.max(8, Math.round(box.w))
  const h = Math.max(8, Math.round(box.h))

  onProgress?.('Loading FFmpeg...', 5)
  const ffmpeg = await getFFmpeg()

  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase()
  const inputFile = `delogo_in_${Date.now()}.${ext}`
  const outputFile = `delogo_out_${Date.now()}.mp4`
  const inputData = await fetchFile(file)
  await ffmpeg.writeFile(inputFile, inputData)

  try {
    onProgress?.(`Membersihkan area ${w}×${h}...`, 30)
    const onFfmpegProgress = ({ progress }: { progress: number }) => {
      const pct = Math.round(30 + Math.min(Math.max(progress, 0), 1) * 65)
      onProgress?.(`Memproses...`, pct)
    }
    ffmpeg.on('progress', onFfmpegProgress)
    try {
      await ffmpeg.exec([
        '-i', inputFile,
        '-vf', `delogo=x=${x}:y=${y}:w=${w}:h=${h}`,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '20',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-c:a', 'copy',
        outputFile,
      ])
    } finally {
      ffmpeg.off('progress', onFfmpegProgress)
    }

    const data = await ffmpeg.readFile(outputFile)
    await ffmpeg.deleteFile(outputFile).catch(() => {})
    const dataBytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    const byteLength = dataBytes.byteLength

    onProgress?.(`Selesai — ${formatSize(byteLength)}`, 100)
    const buf = new ArrayBuffer(byteLength)
    new Uint8Array(buf).set(dataBytes)
    const outName = file.name.replace(/\.[^.]+$/, '') + '_nowm.mp4'
    return new File([buf], outName, { type: 'video/mp4' })
  } finally {
    await ffmpeg.deleteFile(inputFile).catch(() => {})
  }
}

// ══════════════════════════════════════════════════════════════
// MUSIC AVATAR STORYBOARD — split audio + concat video
// ══════════════════════════════════════════════════════════════

/** Durasi audio (detik) via Web Audio API — tanpa perlu ffprobe. */
export async function getAudioDuration(file: File): Promise<number> {
  const buf = await file.arrayBuffer()
  const Ctx = window.AudioContext || (window as any).webkitAudioContext
  if (!Ctx) throw new Error('Web Audio API tidak tersedia di browser ini')
  const ctx = new Ctx()
  try {
    const audio = await ctx.decodeAudioData(buf.slice(0))
    return audio.duration
  } finally {
    ctx.close().catch(() => {})
  }
}

/**
 * Pecah audio menjadi N segmen mp3 berdurasi sama (re-encode libmp3lame
 * supaya titik potong akurat untuk semua format input: mp3/m4a/wav/ogg).
 */
export async function splitAudioFFmpeg(
  file: File,
  segmentCount: number,
  onProgress?: (msg: string) => void
): Promise<File[]> {
  const duration = await getAudioDuration(file)
  if (!isFinite(duration) || duration <= 0) throw new Error('Gagal membaca durasi audio')
  const segDur = duration / segmentCount

  onProgress?.(`Memuat FFmpeg — durasi audio ${duration.toFixed(1)}s → ${segmentCount} segmen (@${segDur.toFixed(1)}s)`)
  const ffmpeg = await getFFmpeg()

  const ext = (file.name.split('.').pop() || 'mp3').toLowerCase()
  const inputName = `split_in_${Date.now()}.${ext}`
  await ffmpeg.writeFile(inputName, await fetchFile(file))

  const out: File[] = []
  try {
    for (let i = 0; i < segmentCount; i++) {
      const ss = (i * segDur).toFixed(3)
      const t = (i === segmentCount - 1 ? duration - i * segDur : segDur).toFixed(3)
      const outName = `split_seg_${Date.now()}_${i}.mp3`
      onProgress?.(`Memecah audio ${i + 1}/${segmentCount} (${ss}s → ${t}s)...`)
      await ffmpeg.exec([
        '-ss', ss,
        '-t', t,
        '-i', inputName,
        '-c:a', 'libmp3lame',
        '-b:a', '192k',
        outName,
      ])
      const data = await ffmpeg.readFile(outName)
      await ffmpeg.deleteFile(outName).catch(() => {})
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
      const buf = new ArrayBuffer(bytes.byteLength)
      new Uint8Array(buf).set(bytes)
      out.push(new File([buf], `segment_${i + 1}.mp3`, { type: 'audio/mpeg' }))
    }
  } finally {
    await ffmpeg.deleteFile(inputName).catch(() => {})
  }
  return out
}

/** Opsi finishing gabungan: re-encode tajam ke ukuran target. */
export interface ConcatFinishingOptions {
  /** Lebar target piksel (default 1080, dibulatkan ke genap). */
  targetWidth?: number
  /** Tinggi target piksel (default 1920, dibulatkan ke genap). */
  targetHeight?: number
  /** CRF libx264 (default 19 — tajam, file tetap ringkas). */
  crf?: number
}

interface FinishingConcat { width: number; height: number; crf: number }

function normalisasiFinishingConcat(options: ConcatFinishingOptions): FinishingConcat {
  const sisi = (nilai: number | undefined, bawaan: number) => {
    const n = Math.round(Number(nilai))
    const valid = Number.isFinite(n) && n >= 2 ? Math.min(n, 3840) : bawaan
    return valid - (valid % 2)
  }
  const crfMentah = Math.round(Number(options.crf))
  return {
    width: sisi(options.targetWidth, 1080),
    height: sisi(options.targetHeight, 1920),
    crf: Number.isFinite(crfMentah) ? Math.min(51, Math.max(0, crfMentah)) : 19,
  }
}

/**
 * Filter finishing gabungan: tiap segmen di-scale lanczos menjaga rasio
 * lalu di-pad hitam ke target persis (mis. 1080×1920), fps/SAR/format
 * diseragamkan supaya concat filter tidak bergeser; audio segmen
 * dipad/dipotong sepanjang segmennya (segmen tanpa audio diisi hening)
 * lalu loudnorm sekali sesudah concat supaya volume antar-scene rata.
 * Audio native dipertahankan — tidak ada TTS/subtitle yang ditempel.
 */
export function filterFinishingConcat(
  segmen: { hasAudio: boolean; durationSec: number | null }[],
  options: ConcatFinishingOptions = {},
): string {
  const { width, height } = normalisasiFinishingConcat(options)
  const durasiCadangan = Math.max(
    0,
    ...segmen.map((s) => (s.durationSec && s.durationSec > 0 ? s.durationSec : 0)),
  ) || 15
  const bagian: string[] = []
  const urutan: string[] = []
  segmen.forEach((s, i) => {
    bagian.push(
      `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,`
      + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=24,format=yuv420p,settb=AVTB[v${i}]`,
    )
    const durasi = (s.durationSec && s.durationSec > 0 ? s.durationSec : durasiCadangan).toFixed(3)
    bagian.push(s.hasAudio
      ? `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${durasi},atrim=0:${durasi},asetpts=PTS-STARTPTS[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=0:${durasi},asetpts=PTS-STARTPTS[a${i}]`)
    urutan.push(`[v${i}][a${i}]`)
  })
  bagian.push(`${urutan.join('')}concat=n=${segmen.length}:v=1:a=1[vcat][acat]`)
  bagian.push('[acat]loudnorm=I=-16:TP=-1.5:LRA=11[aout]')
  return bagian.join(';')
}

/**
 * Gabungkan beberapa mp4 menjadi satu file.
 *
 * Tanpa `options` perilaku lama persis: concat demuxer -c copy (tanpa
 * re-encode), fallback re-encode libx264 CRF 23 kalau parameter codec
 * segmen tidak identik, dan 1 file dikembalikan apa adanya.
 *
 * Dengan `options` (finishing, mis. dracin 1080×1920): selalu
 * re-encode — scale lanczos + pad ke target, libx264 CRF 19 (atau
 * `options.crf`), AAC 160k, loudnorm, faststart. Satu file pun tetap
 * di-finishing ke target.
 */
export async function concatVideosFFmpeg(
  files: File[],
  onProgress?: (msg: string) => void,
  options?: ConcatFinishingOptions
): Promise<File> {
  const finishing = options ? normalisasiFinishingConcat(options) : null
  if (files.length < 2 && !finishing) return files[0]
  if (!files.length) return files[0]
  const ffmpeg = await getFFmpeg()
  const stamp = Date.now()

  onProgress?.(`Menyiapkan ${files.length} segmen untuk digabung...`)
  const list: string[] = []
  const inputNames: string[] = []
  for (let i = 0; i < files.length; i++) {
    const name = `cat_${stamp}_${i}.mp4`
    await ffmpeg.writeFile(name, await fetchFile(files[i]))
    inputNames.push(name)
    list.push(`file '${name}'`)
  }
  const listName = `cat_${stamp}_list.txt`
  if (!finishing) await ffmpeg.writeFile(listName, new TextEncoder().encode(list.join('\n')))
  const outName = `cat_${stamp}_out.mp4`

  const cleanup = async () => {
    await ffmpeg.deleteFile(listName).catch(() => {})
    await ffmpeg.deleteFile(outName).catch(() => {})
    for (let i = 0; i < files.length; i++) {
      await ffmpeg.deleteFile(`cat_${stamp}_${i}.mp4`).catch(() => {})
    }
  }

  try {
    if (finishing) {
      const label = `${finishing.width}×${finishing.height}`
      onProgress?.(`Finishing ${label} tajam (scale lanczos, CRF ${finishing.crf}, audio native)...`)
      const segmen: { hasAudio: boolean; durationSec: number | null }[] = []
      for (const file of files) segmen.push(await probeMedia(file))
      const args: string[] = []
      for (const name of inputNames) args.push('-i', name)
      args.push(
        '-filter_complex', filterFinishingConcat(segmen, options),
        '-map', '[vcat]', '-map', '[aout]',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(finishing.crf),
        '-profile:v', 'high', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart',
        outName,
      )
      const onFfmpegProgress = ({ progress }: { progress: number }) => {
        const pct = Math.round(Math.min(Math.max(progress, 0), 1) * 100)
        onProgress?.(`Finishing ${label} tajam (scale lanczos, CRF ${finishing.crf}, audio native)... ${pct}%`)
      }
      ffmpeg.on('progress', onFfmpegProgress)
      let code: number
      try {
        code = await ffmpeg.exec(args)
      } finally {
        ffmpeg.off('progress', onFfmpegProgress)
      }
      if (code !== 0) throw new Error(`ffmpeg finishing ${label} gagal (kode ${code})`)
    } else {
      onProgress?.('Menggabungkan video (concat tanpa re-encode)...')
      try {
        await ffmpeg.exec(['-f', 'concat', '-safe', '0', '-i', listName, '-c', 'copy', outName])
      } catch {
        // Codec/param segmen beda → concat copy gagal. Re-encode sebagai fallback.
        onProgress?.('Concat copy gagal — re-encode (lebih lambat)...')
        await ffmpeg.exec([
          '-f', 'concat', '-safe', '0', '-i', listName,
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
          '-c:a', 'aac', '-b:a', '128k',
          '-movflags', '+faststart',
          outName,
        ])
      }
    }
    const data = await ffmpeg.readFile(outName)
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    if (finishing && bytes.byteLength < 1024) {
      throw new Error(`hasil finishing ${finishing.width}×${finishing.height} terlalu kecil — dianggap gagal`)
    }
    const buf = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(buf).set(bytes)
    onProgress?.(finishing
      ? `Gabungan finishing ${finishing.width}×${finishing.height} selesai — ${formatSize(bytes.byteLength)}`
      : `Gabungan selesai — ${formatSize(bytes.byteLength)}`)
    return new File([buf], `music_avatar_storyboard_${stamp}.mp4`, { type: 'video/mp4' })
  } finally {
    await cleanup()
  }
}

// ── Motion Control: tempel kembali audio video referensi ────────────────────
// ARKX SV labs Motion Control V3 server23 (15 dtk) mengembalikan mp4 tanpa stream audio
// sama sekali, sementara server10 (30 dtk) tetap membawa suara referensinya.
// Model tidak punya parameter audio (supported_params kosong), jadi satu-satunya
// cara menormalkan yang senyap: ambil track audio dari video referensi yang
// tadi diupload dan di-mux ke hasil — video hasil di-copy, tidak re-encode.

/** Parse log `ffmpeg -i`: adakah stream audio di file ini? */
export function hasAudioStream(logLines: string[]): boolean {
  return logLines.some((l) => /Stream\s+#\d+:\d+[^:]*:\s+Audio:/i.test(l))
}

/** Parse log `ffmpeg -i`: durasi file dalam detik (null bila tidak terbaca). */
export function parseDurationSeconds(logLines: string[]): number | null {
  const m = logLines.join('\n').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i)
  if (!m) return null
  const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  return Number.isFinite(sec) && sec > 0 ? sec : null
}

/**
 * Argumen mux: video hasil di-copy apa adanya, audio dari referensi.
 * `videoSeconds` memotong audio sepanjang video hasil. `-shortest` sengaja
 * tidak dipakai: kalau hasil lebih panjang dari referensi (model kerap membulatkan
 * durasi), -shortest justru memotong VIDEO-nya.
 */
export function muxAudioArgs(resultName: string, audioName: string, outName: string, videoSeconds?: number | null): string[] {
  const args = [
    '-i', resultName,
    '-i', audioName,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', '128k',
  ]
  if (videoSeconds && videoSeconds > 0) args.push('-t', videoSeconds.toFixed(3))
  args.push('-movflags', '+faststart', outName)
  return args
}

/** Jalankan `ffmpeg -i` (sengaja exit != 0) dan kumpulkan lognya. */
async function probeLogs(file: File, tag: string): Promise<string[]> {
  const ffmpeg = await getFFmpeg()
  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase()
  const name = `probe_${tag}_${Date.now()}.${ext}`
  await ffmpeg.writeFile(name, await fetchFile(file))
  const lines: string[] = []
  const handler = ({ message }: { message: string }) => lines.push(stripAnsi(message))
  ffmpeg.on('log', handler)
  try {
    await ffmpeg.exec(['-i', name]).catch(() => {})
  } finally {
    ffmpeg.off('log', handler)
    await ffmpeg.deleteFile(name).catch(() => {})
  }
  return lines
}

/** Ada/tidaknya track audio + durasi file, dari satu kali probe. */
export async function probeMedia(file: File): Promise<{ hasAudio: boolean; durationSec: number | null }> {
  const lines = await probeLogs(file, 'probe')
  return { hasAudio: hasAudioStream(lines), durationSec: parseDurationSeconds(lines) }
}

/**
 * Tempel audio `reference` ke `result`. Panggil hanya bila result senyap dan
 * reference bersuara — kedua kondisi dicek pemanggil supaya tidak ada kerja
 * dan upload ganda untuk hasil yang memang sudah bersuara.
 */
export async function muxReferenceAudioFFmpeg(
  result: File,
  reference: File,
  videoSeconds?: number | null,
  onProgress?: (msg: string, pct?: number) => void
): Promise<File> {
  const ffmpeg = await getFFmpeg()
  const stamp = Date.now()
  const inVideo = `mux_video_${stamp}.mp4`
  const inAudio = `mux_audio_${stamp}.mp4`
  const outName = `mux_out_${stamp}.mp4`

  await ffmpeg.writeFile(inVideo, await fetchFile(result))
  await ffmpeg.writeFile(inAudio, await fetchFile(reference))
  try {
    onProgress?.('Menempel audio referensi...', 40)
    const code = await ffmpeg.exec(muxAudioArgs(inVideo, inAudio, outName, videoSeconds))
    if (code !== 0) throw new Error(`ffmpeg mux gagal (kode ${code})`)
    const data = await ffmpeg.readFile(outName)
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    if (bytes.byteLength < 1024) throw new Error('hasil mux terlalu kecil — dianggap gagal')
    const buf = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(buf).set(bytes)
    onProgress?.(`Audio menempel — ${formatSize(bytes.byteLength)}`, 100)
    return new File([buf], result.name.replace(/\.[^.]+$/, '_audio.mp4'), { type: 'video/mp4' })
  } finally {
    await ffmpeg.deleteFile(inVideo).catch(() => {})
    await ffmpeg.deleteFile(inAudio).catch(() => {})
    await ffmpeg.deleteFile(outName).catch(() => {})
  }
}

/**
 * Argumen penggantian track audio untuk satu scene Narasi Bebas.
 *
 * Audio TTS dipadatkan hanya bila lebih panjang dari scene, lalu diberi
 * silence sampai tepat `seconds`. Dengan begitu semua scene hasil mux punya
 * durasi audio yang sama dan batas scene tidak bergeser saat digabung.
 */
export interface MusikLatar {
  /** Nama file musik di filesystem ffmpeg. */
  name: string
  /** Volume musik 0..1 di bawah narator (default 0.15). */
  volume?: number
}

/** Rantai filter musik latar: loop, potong sepanjang scene, fade in/out. */
function filterMusikLatar(indexInput: number, target: number, volume?: number): string {
  const vol = Math.min(0.6, Math.max(0.01, Number.isFinite(volume) ? Number(volume) : 0.15))
  const fadeOutMulai = Math.max(0, target - 1.5)
  return `[${indexInput}:a]aresample=48000,atrim=0:${target.toFixed(3)},asetpts=N/SR/TB,volume=${vol.toFixed(3)},afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutMulai.toFixed(3)}:d=1.5[musik]`
}

/**
 * Argumen ffmpeg untuk menempel voice-over ke video scene.
 *
 * Perilaku default (Narasi Bebas): voice-over yang lebih pendek dari
 * scene diisi hening sampai tepat 15 detik (apad) — test motionAudio
 * mengunci perilaku ini, jangan diubah.
 */
export function replaceAudioArgs(
  resultName: string,
  audioName: string,
  outName: string,
  seconds: number = 15,
  audioSeconds?: number | null,
  musik?: MusikLatar | null,
): string[] {
  const target = Number.isFinite(seconds) && seconds > 0 ? seconds : 15
  let tempo = audioSeconds && audioSeconds > target
    ? Math.min(audioSeconds / target, 1.5)
    : 1
  const filters = ['aresample=48000']
  if (tempo > 1.001 || tempo < 0.999) filters.push(`atempo=${tempo.toFixed(4)}`)
  filters.push(`apad=whole_dur=${target.toFixed(3)}`, `atrim=0:${target.toFixed(3)}`, 'asetpts=N/SR/TB')

  if (musik) {
    return [
      '-i', resultName,
      '-i', audioName,
      '-stream_loop', '-1', '-i', musik.name,
      '-filter_complex',
      `[1:a]${filters.join(',')}[narator];${filterMusikLatar(2, target, musik.volume)};[narator][musik]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
      '-map', '0:v:0',
      '-map', '[aout]',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-t', target.toFixed(3),
      '-movflags', '+faststart',
      outName,
    ]
  }

  return [
    '-i', resultName,
    '-i', audioName,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-af', filters.join(','),
    '-c:a', 'aac',
    '-b:a', '128k',
    '-t', target.toFixed(3),
    '-movflags', '+faststart',
    outName,
  ]
}


/** Pecah voiceover jadi potongan subtitle pendek (maks ~6 kata per tampil). */
export function pecahSubtitle(teks: string, maksKata = 6): string[] {
  const kata = String(teks || '').trim().split(/\s+/).filter(Boolean)
  const potongan: string[] = []
  for (let i = 0; i < kata.length; i += maksKata) {
    potongan.push(kata.slice(i, i + maksKata).join(' '))
  }
  return potongan
}

export interface JadwalSubtitle { teks: string; mulai: number; selesai: number }

/**
 * Jadwal tampil tiap potongan subtitle, dibagi proporsional menurut panjang
 * teks di dalam durasi bicara. Potongan terakhir ditahan sampai akhir bicara.
 */
export function jadwalSubtitle(teks: string, durasiBicara: number, maksKata = 6): JadwalSubtitle[] {
  const potongan = pecahSubtitle(teks, maksKata)
  if (!potongan.length || !(durasiBicara > 0)) return []
  const totalHuruf = potongan.reduce((n, t) => n + t.length, 0) || 1
  let cursor = 0
  return potongan.map((t, i) => {
    const mulai = cursor
    cursor = i === potongan.length - 1
      ? durasiBicara
      : Math.min(durasiBicara, cursor + (t.length / totalHuruf) * durasiBicara)
    return { teks: t, mulai: Number(mulai.toFixed(3)), selesai: Number(cursor.toFixed(3)) }
  })
}

/**
 * Argumen tempel suara + bakar subtitle (PNG overlay per potongan).
 * Input: 0=video, 1=audio TTS, 2..=PNG subtitle transparan selebar video.
 */
export function replaceAudioSubtitleArgs(
  resultName: string,
  audioName: string,
  subtitleNames: string[],
  jadwal: JadwalSubtitle[],
  outName: string,
  seconds: number = 15,
  audioSeconds?: number | null,
  musik?: MusikLatar | null,
): string[] {
  const target = Number.isFinite(seconds) && seconds > 0 ? seconds : 15
  const tempo = audioSeconds && audioSeconds > target
    ? Math.min(audioSeconds / target, 1.5)
    : 1
  const audioFilters = ['aresample=48000']
  if (tempo > 1.001) audioFilters.push(`atempo=${tempo.toFixed(4)}`)
  audioFilters.push(`apad=whole_dur=${target.toFixed(3)}`, `atrim=0:${target.toFixed(3)}`, 'asetpts=N/SR/TB')

  const rantai: string[] = []
  let labelMasuk = '0:v'
  jadwal.forEach((j, i) => {
    const labelKeluar = i === jadwal.length - 1 ? 'vout' : `v${i}`
    rantai.push(
      `[${labelMasuk}][${i + 2}:v]overlay=0:H-h:enable='between(t,${j.mulai.toFixed(3)},${j.selesai.toFixed(3)})'[${labelKeluar}]`,
    )
    labelMasuk = labelKeluar
  })
  if (musik) {
    rantai.push(`[1:a]${audioFilters.join(',')}[narator]`)
    rantai.push(filterMusikLatar(2 + subtitleNames.length, target, musik.volume))
    rantai.push('[narator][musik]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]')
  } else {
    rantai.push(`[1:a]${audioFilters.join(',')}[aout]`)
  }

  const args = ['-i', resultName, '-i', audioName]
  for (const nama of subtitleNames) args.push('-i', nama)
  if (musik) args.push('-stream_loop', '-1', '-i', musik.name)
  args.push(
    '-filter_complex', rantai.join(';'),
    '-map', '[vout]',
    '-map', '[aout]',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '23',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-t', target.toFixed(3),
    '-movflags', '+faststart',
    outName,
  )
  return args
}

/** Ukuran frame video dari metadata browser; null bila tidak terbaca. */
async function ukuranVideo(file: File): Promise<{ w: number; h: number } | null> {
  if (typeof document === 'undefined') return null
  const url = URL.createObjectURL(file)
  try {
    return await new Promise((resolve) => {
      const video = document.createElement('video')
      video.preload = 'metadata'
      video.muted = true
      video.onloadedmetadata = () => resolve(
        video.videoWidth > 0 && video.videoHeight > 0
          ? { w: video.videoWidth, h: video.videoHeight }
          : null,
      )
      video.onerror = () => resolve(null)
      video.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Gambar satu potongan subtitle jadi PNG transparan selebar video:
 * teks putih tebal di tengah bawah dengan latar gelap semi-transparan.
 * Digambar pakai canvas browser supaya tidak butuh file font di ffmpeg.
 */
async function gambarSubtitlePng(teks: string, lebarVideo: number): Promise<Uint8Array> {
  const lebar = Math.max(320, Math.min(lebarVideo, 1080))
  const skala = lebar / 720
  const ukuranFont = Math.round(34 * skala)
  const tinggiBaris = Math.round(ukuranFont * 1.25)
  const padding = Math.round(18 * skala)

  const ukur = document.createElement('canvas').getContext('2d')
  if (!ukur) throw new Error('canvas tidak tersedia untuk subtitle')
  ukur.font = `800 ${ukuranFont}px system-ui, sans-serif`
  const maksLebarTeks = lebar - padding * 4
  const baris: string[] = []
  let barisKini = ''
  for (const kata of teks.split(/\s+/).filter(Boolean)) {
    const coba = barisKini ? `${barisKini} ${kata}` : kata
    if (ukur.measureText(coba).width > maksLebarTeks && barisKini) {
      baris.push(barisKini)
      barisKini = kata
    } else {
      barisKini = coba
    }
  }
  if (barisKini) baris.push(barisKini)

  const tinggi = baris.length * tinggiBaris + padding * 2
  const canvas = document.createElement('canvas')
  canvas.width = lebar
  canvas.height = tinggi + Math.round(48 * skala)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas tidak tersedia untuk subtitle')
  const lebarKotak = Math.min(
    lebar - padding * 2,
    Math.max(...baris.map((b) => ukur.measureText(b).width)) + padding * 2,
  )
  const xKotak = (lebar - lebarKotak) / 2
  ctx.fillStyle = 'rgba(0,0,0,0.55)'
  ctx.beginPath()
  ctx.roundRect(xKotak, 0, lebarKotak, tinggi, Math.round(16 * skala))
  ctx.fill()
  ctx.font = `800 ${ukuranFont}px system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = Math.max(3, Math.round(5 * skala))
  ctx.strokeStyle = 'rgba(0,0,0,0.85)'
  ctx.fillStyle = '#ffffff'
  baris.forEach((b, i) => {
    const y = padding + tinggiBaris * i + tinggiBaris / 2
    ctx.strokeText(b, lebar / 2, y)
    ctx.fillText(b, lebar / 2, y)
  })

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('gagal menggambar subtitle')
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * Ganti seluruh audio video dengan voice-over TTS yang sama untuk semua
 * scene. Video di-copy tanpa re-encode; hanya audio yang diproses.
 */
export async function replaceVideoAudioFFmpeg(
  result: File,
  audio: File,
  seconds: number = 15,
  onProgress?: (msg: string, pct?: number) => void,
  options?: { subtitleText?: string; musicFile?: File | null; musicVolume?: number },
): Promise<File> {
  const ffmpeg = await getFFmpeg()
  const stamp = Date.now()
  const inVideo = `voice_video_${stamp}.mp4`
  const audioExt = (audio.name.split('.').pop() || 'wav').toLowerCase()
  const inAudio = `voice_audio_${stamp}.${audioExt}`
  const outName = `voice_out_${stamp}.mp4`
  const audioSeconds = await getAudioDuration(audio).catch(() => null)

  await ffmpeg.writeFile(inVideo, await fetchFile(result))
  await ffmpeg.writeFile(inAudio, await fetchFile(audio))
  const subtitleNames: string[] = []
  let musik: MusikLatar | null = null
  let inMusik = ''
  try {
    if (options?.musicFile) {
      const musikExt = (options.musicFile.name.split('.').pop() || 'mp3').toLowerCase()
      inMusik = `musik_latar_${stamp}.${musikExt}`
      await ffmpeg.writeFile(inMusik, await fetchFile(options.musicFile))
      musik = { name: inMusik, volume: options.musicVolume }
    }
    let args = replaceAudioArgs(inVideo, inAudio, outName, seconds, audioSeconds, musik)
    const teksSubtitle = String(options?.subtitleText || '').trim()
    if (teksSubtitle) {
      // Subtitle dibakar ke video (overlay PNG). Bila langkah ini gagal,
      // pemanggil menerima error dan video berbayar tetap dipertahankan.
      const tempo = audioSeconds && audioSeconds > seconds
        ? Math.min(audioSeconds / seconds, 1.5)
        : 1
      const durasiBicara = audioSeconds
        ? Math.min(audioSeconds / tempo, seconds)
        : seconds * 0.92
      const jadwal = jadwalSubtitle(teksSubtitle, durasiBicara)
      const ukuran = await ukuranVideo(result)
      if (jadwal.length && ukuran) {
        onProgress?.('Menempel suara + subtitle otomatis...', 40)
        for (let i = 0; i < jadwal.length; i++) {
          const nama = `subtitle_${stamp}_${i}.png`
          await ffmpeg.writeFile(nama, await gambarSubtitlePng(jadwal[i].teks, ukuran.w))
          subtitleNames.push(nama)
        }
        args = replaceAudioSubtitleArgs(
          inVideo, inAudio, subtitleNames, jadwal, outName, seconds, audioSeconds, musik,
        )
      }
    }
    if (!subtitleNames.length) onProgress?.('Menempel suara narator tetap...', 40)
    const code = await ffmpeg.exec(args)
    if (code !== 0) throw new Error(`ffmpeg penggantian audio gagal (kode ${code})`)
    const data = await ffmpeg.readFile(outName)
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    if (bytes.byteLength < 1024) throw new Error('hasil penggantian audio terlalu kecil — dianggap gagal')
    const buf = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(buf).set(bytes)
    onProgress?.(`Suara narator menempel — ${formatSize(bytes.byteLength)}`, 100)
    return new File([buf], result.name.replace(/\.[^.]+$/, '_voice.mp4'), { type: 'video/mp4' })
  } finally {
    await ffmpeg.deleteFile(inVideo).catch(() => {})
    await ffmpeg.deleteFile(inAudio).catch(() => {})
    await ffmpeg.deleteFile(outName).catch(() => {})
    for (const nama of subtitleNames) await ffmpeg.deleteFile(nama).catch(() => {})
    if (inMusik) await ffmpeg.deleteFile(inMusik).catch(() => {})
  }
}

/**
 * Ambil file dari URL hasil (dipakai untuk mux). CDN hasil ARKX SV labs mengirim
 * `Access-Control-Allow-Origin: *`, jadi fetch browser dimungkinkan.
 */
export async function fetchAsVideoFile(url: string, nameHint = 'result'): Promise<File> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`unduh hasil gagal (HTTP ${res.status})`)
  const blob = await res.blob()
  if (!blob.size) throw new Error('unduh hasil: file kosong')
  const ext = (url.split('?')[0].match(/\.(mp4|webm|mov)$/i) || [])[1] || 'mp4'
  return new File([blob], `${nameHint}.${ext}`, { type: blob.type || 'video/mp4' })
}

export async function compressVideoFFmpeg(
  file: File,
  maxBytes: number = 4 * 1024 * 1024,
  onProgress?: (msg: string, pct?: number) => void
): Promise<File> {
  const SMART_FAST_TARGET = 900 * 1024
  const effectiveMax = file.size > SMART_FAST_TARGET && file.size <= maxBytes ? SMART_FAST_TARGET : maxBytes
  if (file.size <= effectiveMax) {
    console.log(`[ffmpeg] ${formatSize(file.size)} <= ${formatSize(effectiveMax)}, skip`)
    return file
  }
  if (effectiveMax !== maxBytes) console.log(`[ffmpeg] Smart fast target ${formatSize(effectiveMax)} (original ${formatSize(file.size)} >0.9MB) → compress 1.3MB→~500KB`)

  onProgress?.('Loading FFmpeg encoder...')
  const ffmpeg = await getFFmpeg()

  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase()
  const inputFile = `in_${Date.now()}.${ext}`
  const inputData = await fetchFile(file)
  await ffmpeg.writeFile(inputFile, inputData)

  const presets = [
    { crf: 28, height: 720, audio: '96k' },
    { crf: 30, height: 640, audio: '80k' },
    { crf: 32, height: 540, audio: '64k' },
    { crf: 34, height: 480, audio: '64k' },
    { crf: 36, height: 360, audio: '48k' },
  ]

  try {
    for (let i = 0; i < presets.length; i++) {
      const p = presets[i]
      const outputFile = `out_${i}.mp4`
      const need = effectiveMax !== maxBytes ? ` → target ${formatSize(effectiveMax)}` : ''
      onProgress?.(`Compressing (pass ${i + 1}/${presets.length}, ${p.height}p${need})...`, Math.round((i / presets.length) * 100))

      await ffmpeg.exec([
        '-i', inputFile,
        '-vf', `scale=-2:'min(${p.height},ih)'`,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', String(p.crf),
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-c:a', 'aac',
        '-b:a', p.audio,
        outputFile,
      ])

      const data = await ffmpeg.readFile(outputFile)
      await ffmpeg.deleteFile(outputFile).catch(() => {})

      const dataBytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
      const byteLength = dataBytes.byteLength
      console.log(`[ffmpeg] pass ${i + 1}: ${p.height}p crf=${p.crf} → ${formatSize(byteLength)}`)

      if (byteLength <= effectiveMax) {
        onProgress?.(`Done — ${formatSize(byteLength)}`, 100)
        const buf = new ArrayBuffer(byteLength)
        new Uint8Array(buf).set(dataBytes)
        const outName = file.name.replace(/\.[^.]+$/, '.mp4')
        return new File([buf], outName, { type: 'video/mp4' })
      }
    }

    throw new Error(`Video still > ${formatSize(effectiveMax)} after maximum compression. Try shortening the video.`)
  } finally {
    await ffmpeg.deleteFile(inputFile).catch(() => {})
  }
}


// ── Metadata Cleaner (REA) ──────────────────────────────────────────────
// Hapus jejak metadata AI (C2PA/EXIF/XMP/timestamps/prompt/encoder) lewat
// remux tanpa re-encode — container ISO-BMFF ditulis ulang tanpa tag/udta.

const stripAnsi = (s: string) => s.replace(/\[[0-9;]*m/g, '')

/**
 * Baca file video ke filesystem FFmpeg di memori browser. Kegagalan di sini
 * (umumnya memori HP habis untuk file besar + banyak tab) diberi konteks dan
 * saran yang jelas, bukan error mentah/"undefined".
 */
async function readVideoIntoFFmpeg(ffmpeg: FFmpeg, file: File, inputFile: string): Promise<void> {
  let inputData: Uint8Array
  try {
    inputData = await fetchFile(file)
  } catch (e) {
    throw new Error(
      `Gagal membaca file video ke memori browser (${formatUnknownError(e)}). ` +
        'Tutup tab lain atau coba file yang lebih kecil, lalu ulangi.'
    )
  }
  try {
    await ffmpeg.writeFile(inputFile, inputData)
  } catch (e) {
    throw new Error(
      `Gagal menyiapkan file video di memori browser (${formatUnknownError(e)}). ` +
        'Tutup tab lain atau coba file yang lebih kecil, lalu ulangi.'
    )
  }
}

/** Jalankan ffmpeg -i (tanpa output) dan parse blok "Metadata:" dari stderr. */
export async function scanMetadataFFmpeg(file: File): Promise<string[]> {
  const ffmpeg = await getFFmpeg()
  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase()
  const inputFile = `scan_in_${Date.now()}.${ext}`
  await readVideoIntoFFmpeg(ffmpeg, file, inputFile)

  const lines: string[] = []
  const handler = ({ message }: { type: string; message: string }) => lines.push(stripAnsi(message))
  ffmpeg.on('log', handler)
  try {
    // -i tanpa output sengaja error (exit != 0) — stderr-nya yang kita mau
    await ffmpeg.exec(['-i', inputFile]).catch(() => {})
  } finally {
    ffmpeg.off('log', handler)
    await ffmpeg.deleteFile(inputFile).catch(() => {})
  }

  const start = lines.findIndex((l) => /^\s*Metadata:/.test(l))
  if (start === -1) return []
  const found: string[] = []
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^\s{4,}([\w ()/-]+?)\s*:\s+(.*)$/)
    if (!m) break
    found.push(`${m[1].trim()}: ${m[2].trim()}`)
  }
  return found
}

/** Remux dengan -map_metadata -1: buang semua tag, udta, dan atom metadata. */
export async function stripMetadataFFmpeg(
  file: File,
  onProgress?: (msg: string, pct: number) => void
): Promise<File> {
  onProgress?.('Loading FFmpeg...', 5)
  const ffmpeg = await getFFmpeg()

  const rawExt = (file.name.split('.').pop() || 'mp4').toLowerCase()
  const ext = ['mp4', 'mov', 'm4v', 'webm', 'mkv'].includes(rawExt) ? rawExt : 'mp4'
  const isIsobmff = ['mp4', 'mov', 'm4v'].includes(ext)
  const inputFile = `clean_in_${Date.now()}.${ext}`
  const outputFile = `clean_out_${Date.now()}.${ext}`
  await readVideoIntoFFmpeg(ffmpeg, file, inputFile)

  try {
    onProgress?.('Menyusun ulang container tanpa metadata...', 25)
    const args = [
      '-i', inputFile,
      '-map_metadata', '-1',
      '-map_chapters', '-1',
      '-c', 'copy',
      '-fflags', '+bitexact',
    ]
    if (isIsobmff) args.push('-movflags', '+faststart')
    args.push(outputFile)
    const code = await ffmpeg.exec(args)
    if (code !== 0) throw new Error(`ffmpeg exec gagal (kode ${code})`)

    onProgress?.('Membaca hasil...', 85)
    const data = await ffmpeg.readFile(outputFile)
    await ffmpeg.deleteFile(outputFile).catch(() => {})
    const dataBytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    const byteLength = dataBytes.byteLength
    const buf = new ArrayBuffer(byteLength)
    new Uint8Array(buf).set(dataBytes)
    const outName = file.name.replace(/\.[^.]+$/, '_clean.' + ext)
    onProgress?.(`Selesai — ${formatSize(byteLength)}`, 100)
    return new File([buf], outName, { type: file.type || 'video/mp4' })
  } finally {
    await ffmpeg.deleteFile(inputFile).catch(() => {})
  }
}
