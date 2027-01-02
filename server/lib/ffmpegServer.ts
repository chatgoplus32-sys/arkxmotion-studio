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

/** Opsi batas satu tahap ffmpeg/ffprobe: timeout tahap + AbortSignal
 *  deadline pemanggil. Abort/timeout MEMBUNUH proses ffmpeg (execFile
 *  signal/timeout mengirim SIGTERM lalu SIGKILL), bukan Promise.race
 *  yang meninggalkan proses yatim memakan CPU sesudah scene divonis. */
export interface OpsiProsesFfmpeg {
  timeoutMs?: number
  signal?: AbortSignal
  /** Tenggat absolut epoch ms; sisa budget tahap dihitung dari sini. */
  tenggatPadaMs?: number
}

export function sisaBudgetFfmpegMs(opsi: OpsiProsesFfmpeg, bawaanMs: number): number {
  const dariTenggat = opsi.tenggatPadaMs ? opsi.tenggatPadaMs - Date.now() : Infinity
  return Math.max(0, Math.min(opsi.timeoutMs ?? bawaanMs, dariTenggat))
}

function galatDibatalkanFfmpeg(): Error & { nonRetryable?: boolean } {
  const e = new Error('ffmpeg dibatalkan (deadline finalisasi/merge habis) — proses dihentikan') as Error & { nonRetryable?: boolean }
  e.nonRetryable = true
  return e
}

/** Jalankan ffmpeg berbatas; diekspor untuk tes abort membunuh proses. */
export async function jalankanFfmpeg(args: string[], opsi: OpsiProsesFfmpeg = {}): Promise<void> {
  const timeoutMs = sisaBudgetFfmpegMs(opsi, 10 * 60_000)
  if (opsi.signal?.aborted || timeoutMs <= 0) throw galatDibatalkanFfmpeg()
  try {
    await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      signal: opsi.signal,
      maxBuffer: 16 * 1024 * 1024,
    })
  } catch (e: any) {
    if (opsi.signal?.aborted || e?.name === 'AbortError' || e?.code === 'ABORT_ERR') throw galatDibatalkanFfmpeg()
    const detail = String(e?.stderr || e?.message || e).slice(-500)
    throw new Error(`ffmpeg gagal: ${detail}`)
  }
}

async function ffmpeg(args: string[], opsi: OpsiProsesFfmpeg = {}): Promise<void> {
  return jalankanFfmpeg(args, opsi)
}

async function durasiVideoFile(file: string, opsi: OpsiProsesFfmpeg = {}): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', ['-protocol_whitelist', 'file,crypto,pipe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: Math.max(1, sisaBudgetFfmpegMs(opsi, 30_000)), killSignal: 'SIGKILL', signal: opsi.signal })
    const d = Number(String(stdout).trim())
    return Number.isFinite(d) && d > 0 ? d : 15
  } catch {
    return 15
  }
}

async function tmpdir(prefix: string): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix))
}

/** Durasi WAV dari header (byte rate + ukuran data); 0 bila tak terbaca. */
export function durasiWavDetik(buf: Buffer): number {
  try {
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') return 0
    const byteRate = buf.readUInt32LE(28)
    // Cari chunk 'data' (header bisa punya chunk tambahan sebelum data).
    let off = 12
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4)
      const ukuran = buf.readUInt32LE(off + 4)
      if (id === 'data') return byteRate > 0 ? Math.min(ukuran, buf.length - off - 8) / byteRate : 0
      off += 8 + ukuran + (ukuran % 2)
    }
    return 0
  } catch { return 0 }
}

export interface RencanaSuaraScene {
  /** Faktor atempo (1 = normal; >1 suara dipercepat halus). */
  tempo: number
  /** Durasi suara sesudah atempo. */
  durasiSuara: number
  /** Durasi akhir scene (video di-freeze-pad bila suara tetap lebih panjang). */
  durasiAkhir: number
  /** Tambahan freeze frame di ekor video. */
  freezeDetik: number
}

/**
 * Rencana tempel suara: suara lebih panjang dari video dipercepat halus
 * (atempo maks 1,3x); bila masih lebih panjang, ekor video di-freeze
 * (tpad clone) — narasi TIDAK pernah terpotong diam-diam di tengah kalimat.
 */
export function rencanaSuaraScene(durasiVideo: number, durasiSuara: number): RencanaSuaraScene {
  const video = Math.max(0.1, durasiVideo || 15)
  const suara = Math.max(0, durasiSuara || 0)
  const tempo = suara > video ? Math.min(1.3, suara / video) : 1
  const durasiSuaraAkhir = tempo > 1 ? suara / tempo : suara
  const durasiAkhir = Math.max(video, durasiSuaraAkhir)
  return { tempo, durasiSuara: durasiSuaraAkhir, durasiAkhir, freezeDetik: Math.max(0, durasiAkhir - video) }
}

export interface TempelSuaraOpts extends OpsiProsesFfmpeg {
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
    const durasi = await durasiVideoFile(videoPath, opts)
    const durasiSuara = durasiWavDetik(voiceWav) || await durasiVideoFile(voicePath, opts)
    const rencana = rencanaSuaraScene(durasi, durasiSuara)
    const total = rencana.durasiAkhir
    // Suara kepanjangan: atempo halus dulu, sisa overflow di-freeze di
    // ekor video — bukan -shortest yang memotong kalimat diam-diam.
    const atempo = rencana.tempo > 1.001 ? `atempo=${rencana.tempo.toFixed(3)},` : ''
    // apad WAJIB dibatasi: tanpa whole_dur ia tidak pernah berakhir dan
    // amix(duration=first) macet — frame video tidak mengalir.
    filter.push(`[1:a]${atempo}apad=whole_dur=${total.toFixed(3)},atrim=0:${total.toFixed(3)}[voice]`)
    let audioMap = '[voice]'
    if (opts.music) {
      // Jalur legacy (batch lama): musik per scene dengan fade + ducking
      // sidechain + normalize=0 supaya volume narator tidak turun.
      const vol = Math.min(0.4, Math.max(0.05, opts.musicVolume ?? 0.16))
      const fadeOutMulai = Math.max(0, total - 1.5)
      filter.push('[voice]asplit=2[voiceMain][voiceSc]')
      filter.push(`[2:a]atrim=0:${total.toFixed(3)},volume=${vol.toFixed(2)},afade=t=in:st=0:d=1,afade=t=out:st=${fadeOutMulai.toFixed(3)}:d=1.5[mus]`)
      filter.push('[mus][voiceSc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=300[musDuck]')
      filter.push('[voiceMain][musDuck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]')
      audioMap = '[aout]'
    }
    let videoMap = '0:v'
    const freeze = rencana.freezeDetik > 0.05 ? `tpad=stop_mode=clone:stop_duration=${rencana.freezeDetik.toFixed(3)},` : ''
    if (opts.assText) {
      const assPath = path.join(dir, 'sub.ass')
      await fsp.writeFile(assPath, opts.assText)
      filter.push(`[0:v]${freeze}ass=${assPath}[vout]`)
      videoMap = '[vout]'
    } else if (freeze) {
      filter.push(`[0:v]${freeze.replace(/,$/, '')}[vout]`)
      videoMap = '[vout]'
    }

    args.push(
      '-filter_complex', filter.join(';'),
      '-map', videoMap, '-map', audioMap,
      '-t', total.toFixed(3),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart',
      outPath,
    )
    await ffmpeg(args, { timeoutMs: opts.timeoutMs ?? 180_000, signal: opts.signal, tenggatPadaMs: opts.tenggatPadaMs })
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

export interface CueSubtitleDracin {
  start: number
  end: number
  text: string
  narasi?: boolean
}

const waktuAss = (detikKe: number): string => {
  const t = Math.max(0, detikKe)
  const jam = Math.floor(t / 3600)
  const menit = Math.floor((t % 3600) / 60)
  const detikSisa = t % 60
  return `${jam}:${String(menit).padStart(2, '0')}:${detikSisa.toFixed(2).padStart(5, '0')}`
}

const teksAssAman = (teks: string, maksPerBaris: number, maksBaris = 2): string => {
  const bersih = String(teks || '').replace(/[{}<>\\]/g, '').replace(/\s+/g, ' ').trim()
  const kata = bersih.split(' ').filter(Boolean)
  const baris: string[] = []
  let kini = ''
  for (const k of kata) {
    if (kini && (kini + ' ' + k).length > maksPerBaris) { baris.push(kini); kini = k }
    else kini = kini ? kini + ' ' + k : k
  }
  if (kini) baris.push(kini)
  return baris.slice(0, maksBaris).join('\\N')
}

/**
 * ASS subtitle Drama Cina dari timestamp dialog/narasi snapshot episode.
 * Offset tiap scene dihitung dari durasi scene hasil probe (bukan asumsi
 * 15 detik), jadi subtitle tetap sinkron walau scene upstream meleset.
 * Dialog putih tebal outline hitam; narasi miring kuning pucat.
 */
export interface ThumbnailDracin {
  judul: string
  episode?: number
  /** Durasi kartu judul di awal video gabungan (detik). */
  durasiDetik?: number
}

export const DURASI_THUMBNAIL_DRACIN = 2

export function buatAssSubtitleDracin(
  subtitlePerScene: CueSubtitleDracin[][],
  durasiPerScene: number[],
  aspectRatio: AspekDracin,
  thumbnail?: ThumbnailDracin,
): string {
  const { width, height } = dimensiFinishingDracin(aspectRatio)
  const vertikal = aspectRatio !== '16:9'
  const ukuran = vertikal ? 56 : 44
  const marginBawah = vertikal ? 260 : 70
  // Dialog maks 12 kata/baris: 3 baris subtitle supaya ekor baris
  // tidak terpotong diam-diam (2 baris x 26 karakter dulu memotongnya).
  const maksPerBaris = vertikal ? 30 : 42
  const kepala = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Dialog,Arial,${ukuran},&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,4,2,2,60,60,${marginBawah},1`,
    `Style: Narasi,Arial,${Math.round(ukuran * 0.85)},&H00B8E6FF,&H000000FF,&H00000000,&H64000000,-1,-1,0,0,100,100,0,0,1,4,2,2,60,60,${marginBawah},1`,
    `Style: KickerThumbnail,Arial,${vertikal ? 40 : 34},&H0000D4FF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,10,0,1,4,2,5,70,70,${vertikal ? 430 : 300},1`,
    `Style: JudulThumbnail,Arial,${vertikal ? 104 : 84},&H00FFFFFF,&H000000FF,&H00000000,&H90000000,-1,0,0,0,100,100,2,0,1,7,4,5,60,60,0,1`,
    `Style: EpisodeThumbnail,Arial,${vertikal ? 52 : 42},&H00101010,&H000000FF,&H0000D4FF,&H0000D4FF,-1,0,0,0,100,100,6,0,3,14,0,5,70,70,${vertikal ? 420 : 290},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  const events: string[] = []
  const durasiThumbnail = thumbnail?.judul?.trim() ? (thumbnail.durasiDetik ?? DURASI_THUMBNAIL_DRACIN) : 0
  if (durasiThumbnail > 0 && thumbnail) {
    const judulAss = teksAssAman(thumbnail.judul.toUpperCase(), vertikal ? 16 : 28, 4)
    if (judulAss) {
      // Logo cerita: kicker + ornamen emas, judul kapital besar di
      // tengah, badge EPISODE emas di bawahnya.
      events.push(`Dialogue: 1,${waktuAss(0)},${waktuAss(durasiThumbnail)},KickerThumbnail,,0,0,0,,DRAMA PENDEK\\N— ◆ —`)
      events.push(`Dialogue: 1,${waktuAss(0)},${waktuAss(durasiThumbnail)},JudulThumbnail,,0,0,0,,${judulAss}`)
      const labelEpisode = thumbnail.episode && thumbnail.episode > 0 ? `EPISODE ${Math.floor(thumbnail.episode)}` : 'EPISODE 1'
      events.push(`Dialogue: 1,${waktuAss(0)},${waktuAss(durasiThumbnail)},EpisodeThumbnail,,0,0,0,, ${labelEpisode} `)
    }
  }
  let offset = durasiThumbnail
  subtitlePerScene.forEach((cues, i) => {
    const durasiScene = Math.max(0.01, durasiPerScene[i] || 15)
    for (const cue of cues || []) {
      const teks = teksAssAman(cue.text, maksPerBaris, 3)
      if (!teks) continue
      const mulai = offset + Math.min(Math.max(0, cue.start || 0), durasiScene)
      const selesai = offset + Math.min(Math.max(cue.end || 0, (cue.start || 0) + 0.4), durasiScene)
      if (selesai <= mulai) continue
      events.push(`Dialogue: 0,${waktuAss(mulai)},${waktuAss(selesai)},${cue.narasi ? 'Narasi' : 'Dialog'},,0,0,0,,${teks}`)
    }
    offset += durasiScene
  })
  return [...kepala, ...events, ''].join('\n')
}


/** Overlay promo Product Showcase yang dibakar SERVER saat finishing. */
export interface OverlayPromoShowcaseServer {
  hargaCoret: string
  hargaPromo: string
  diskonPersen: number
  badgeDiskon: string
  cta: string
  teks: string[]
}

const teksOverlayAman = (v: unknown, maks: number): string =>
  String(typeof v === 'string' ? v : '')
    .replace(/[{}<>\\\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maks)

/**
 * Normalisasi + sanitasi overlayPromo dari klien/batch tersimpan.
 * Teks jahat (tag ASS, newline, kontrol) dibuang, panjang dibatasi,
 * diskon dikunci 0-99. Null bila tidak ada isi yang layak tampil.
 */
export function normalisasiOverlayPromoShowcase(raw: unknown): OverlayPromoShowcaseServer | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const diskonMentah = Number(r.diskonPersen)
  const diskonPersen = Number.isFinite(diskonMentah) ? Math.min(99, Math.max(0, Math.round(diskonMentah))) : 0
  const overlay: OverlayPromoShowcaseServer = {
    hargaCoret: teksOverlayAman(r.hargaCoret, 24),
    hargaPromo: teksOverlayAman(r.hargaPromo, 24),
    diskonPersen,
    badgeDiskon: teksOverlayAman(r.badgeDiskon, 12) || (diskonPersen ? `-${diskonPersen}%` : ''),
    cta: teksOverlayAman(r.cta, 80),
    teks: (Array.isArray(r.teks) ? r.teks : []).slice(0, 4).map((t) => teksOverlayAman(t, 80)).filter(Boolean),
  }
  if (!overlay.hargaCoret && !overlay.hargaPromo && !overlay.badgeDiskon && !overlay.cta) return null
  return overlay
}

/**
 * ASS overlay promo affiliator: badge diskon merah kiri-atas (di bawah
 * area UI atas TikTok), blok harga kiri-bawah di atas zona keranjang
 * kuning/subtitle, CTA pill hijau. Tampil sepanjang video.
 */
export function buatAssOverlayPromoShowcase(
  overlay: OverlayPromoShowcaseServer,
  aspectRatio: AspekDracin,
  durasiDetik: number,
): string {
  const { width, height } = dimensiFinishingDracin(aspectRatio)
  const vertikal = aspectRatio !== '16:9'
  const akhir = waktuAss(Math.max(0.5, durasiDetik))
  const kepala = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // Badge: kotak merah, teks putih, kiri-atas aman dari UI atas.
    `Style: BadgeDiskon,Arial,${vertikal ? 64 : 52},&H00FFFFFF,&H000000FF,&H000000FF,&H000000FF,-1,0,0,0,100,100,1,0,3,16,0,7,44,44,${vertikal ? 150 : 60},1`,
    // Harga coret putih dicoret, di atas harga promo.
    `Style: HargaCoret,Arial,${vertikal ? 52 : 42},&H00FFFFFF,&H000000FF,&H00000000,&H90000000,-1,0,0,-1,100,100,1,0,1,5,2,1,48,240,${vertikal ? 650 : 340},1`,
    // Harga promo kuning besar mencolok.
    `Style: HargaPromo,Arial,${vertikal ? 96 : 76},&H0000D4FF,&H000000FF,&H00000000,&H90000000,-1,0,0,0,100,100,1,0,1,7,3,1,48,240,${vertikal ? 450 : 170},1`,
    // CTA pill hijau di atas zona keranjang kuning TikTok.
    `Style: CtaPromo,Arial,${vertikal ? 46 : 38},&H00FFFFFF,&H000000FF,&H0037A816,&H0037A816,-1,0,0,0,100,100,1,0,3,14,0,1,48,240,${vertikal ? 350 : 90},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  // Posisi eksplisit \pos + \an7: margin ASS bertabrakan antar-event
  // dan libass menggesernya, urutan harga jadi kacau.
  const pos = vertikal
    ? { badge: [44, 150], coret: [48, 1170], promo: [48, 1250], cta: [48, 1420] }
    : { badge: [44, 56], coret: [56, 640], promo: [56, 710], cta: [56, 850] }
  const tag = (p: number[]) => `{\\an7\\pos(${p[0]},${p[1]})}`
  const events: string[] = []
  const badge = teksAssAman(overlay.badgeDiskon, 12, 1)
  if (badge) events.push(`Dialogue: 2,${waktuAss(0)},${akhir},BadgeDiskon,,0,0,0,,${tag(pos.badge)} ${badge} `)
  const coret = teksAssAman(overlay.hargaCoret, 24, 1)
  if (coret) events.push(`Dialogue: 2,${waktuAss(0)},${akhir},HargaCoret,,0,0,0,,${tag(pos.coret)}${coret}`)
  const promo = teksAssAman(overlay.hargaPromo, 24, 1)
  if (promo) events.push(`Dialogue: 2,${waktuAss(0)},${akhir},HargaPromo,,0,0,0,,${tag(pos.promo)}${promo}`)
  const cta = teksAssAman(overlay.cta, vertikal ? 30 : 44, 2)
  if (cta) events.push(`Dialogue: 2,${waktuAss(0)},${akhir},CtaPromo,,0,0,0,,${tag(pos.cta)} ${cta} `)
  return [...kepala, ...events, ''].join('\n')
}

const escapePathFilter = (filePath: string): string =>
  filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")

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
export function filterFinishingDracin(scenes: SceneFinishingDracin[], aspectRatio: AspekDracin, subtitlePath?: string, thumbnail?: ThumbnailDracin): string {
  if (!scenes.length) throw new Error('Finishing dracin butuh minimal 1 scene')
  const { width, height } = dimensiFinishingDracin(aspectRatio)
  const bagian: string[] = []
  const durasiThumbnail = thumbnail?.judul?.trim() ? (thumbnail.durasiDetik ?? DURASI_THUMBNAIL_DRACIN) : 0
  if (durasiThumbnail > 0) {
    // Kartu judul/thumbnail: frame scene pertama diblur + digelapkan,
    // judul + label episode dibakar via ASS di atasnya.
    bagian.push(`[0:v]split=2[vthumbSrc][vsrc0]`)
    bagian.push(
      `[vthumbSrc]trim=duration=${detik(durasiThumbnail)},setpts=PTS-STARTPTS,` +
      `scale=trunc(iw*sar/2)*2:ih:flags=lanczos,setsar=1,` +
      `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${width}:${height},boxblur=6:1,eq=brightness=-0.22:contrast=1.08:saturation=1.25,vignette=PI/4.2,` +
      `fps=24,format=yuv420p[vthumb]`,
      `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${detik(durasiThumbnail)},asetpts=PTS-STARTPTS[athumb]`,
    )
  }
  scenes.forEach((scene, i) => {
    const d = detik(scene.durasiDetik)
    bagian.push(
      `${durasiThumbnail > 0 && i === 0 ? '[vsrc0]' : `[${i}:v]`}trim=duration=${d},setpts=PTS-STARTPTS,` +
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
  const total = detik(durasiThumbnail + scenes.reduce((s, x) => s + Math.max(0.01, x.durasiDetik), 0))
  const pasangan = (durasiThumbnail > 0 ? '[vthumb][athumb]' : '') + scenes.map((_, i) => `[v${i}][a${i}]`).join('')
  bagian.push(`${pasangan}concat=n=${scenes.length + (durasiThumbnail > 0 ? 1 : 0)}:v=1:a=1[vcat][acat]`)
  if (subtitlePath) bagian.push(`[vcat]ass='${escapePathFilter(subtitlePath)}'[vout]`)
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
  subtitlePath?: string,
  thumbnail?: ThumbnailDracin,
): string[] {
  if (inputPaths.length !== scenes.length) throw new Error('Jumlah input dan scene finishing dracin tidak sama')
  const args: string[] = []
  for (const p of inputPaths) args.push('-protocol_whitelist', 'file,crypto,pipe', '-i', p)
  args.push(
    '-filter_complex', filterFinishingDracin(scenes, aspectRatio, subtitlePath, thumbnail),
    '-map', subtitlePath ? '[vout]' : '[vcat]', '-map', '[aout]',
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

async function probeSceneDracin(file: string, opsi: OpsiProsesFfmpeg = {}): Promise<SceneFinishingDracin> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-protocol_whitelist', 'file,crypto,pipe', '-v', 'error',
    '-show_entries', 'stream=codec_type,duration:format=duration',
    '-of', 'json', file,
  ], { timeout: Math.max(1, sisaBudgetFfmpegMs(opsi, 30_000)), killSignal: 'SIGKILL', signal: opsi.signal })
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
 * Finishing dracin dari FILE scene di disk ke file output: merge worker
 * mengunduh scene satu per satu ke disk, jadi memori tidak memuat semua
 * buffer scene sekaligus tanpa batas. Probe sekuensial (bukan
 * Promise.all) supaya proses ffprobe juga berbatas satu.
 */
export interface OpsiFinishingDracin extends OpsiProsesFfmpeg {
  /** Cue subtitle per scene (sejajar inputPaths); dibakar ke video. */
  subtitlePerScene?: CueSubtitleDracin[][]
  /** Kartu thumbnail judul + episode di awal video gabungan. */
  thumbnail?: ThumbnailDracin
}

export async function gabungVideoDracinDariFile(
  inputPaths: string[],
  outputPath: string,
  aspectRatio: AspekDracin = '9:16',
  opsi: OpsiFinishingDracin = {},
): Promise<void> {
  if (!inputPaths.length) throw new Error('Finishing dracin butuh minimal 1 scene')
  const scenes: SceneFinishingDracin[] = []
  for (const p of inputPaths) scenes.push(await probeSceneDracin(p, opsi))
  let subtitlePath: string | undefined
  const adaCue = (opsi.subtitlePerScene || []).some((cues) => (cues || []).some((c) => String(c.text || '').trim()))
  const adaThumbnail = Boolean(opsi.thumbnail?.judul?.trim())
  if (adaCue || adaThumbnail) {
    subtitlePath = path.join(path.dirname(outputPath), `subtitle-dracin-${Date.now()}.ass`)
    await fsp.writeFile(subtitlePath, buatAssSubtitleDracin(opsi.subtitlePerScene || [], scenes.map((x) => x.durasiDetik), aspectRatio, opsi.thumbnail), 'utf8')
  }
  try {
    await ffmpeg(argsFinishingDracin(inputPaths, outputPath, scenes, aspectRatio, subtitlePath, opsi.thumbnail),
      { timeoutMs: opsi.timeoutMs ?? 600_000, signal: opsi.signal, tenggatPadaMs: opsi.tenggatPadaMs })
  } finally {
    if (subtitlePath) await fsp.rm(subtitlePath, { force: true }).catch(() => {})
  }
}

/**
 * Gabung scene Drama Cina dengan finishing 10/10: selalu re-encode ke
 * canvas 1080 (9:16 → 1080×1920, 16:9 → 1920×1080), hard cut, audio
 * loudnorm sinkron detik 0, faststart. Satu scene pun tetap di-finishing.
 * Varian buffer dipertahankan untuk pemanggil lama/tes; worker merge
 * memakai varian file di atas.
 */
export async function gabungVideoDracin(buffers: Buffer[], aspectRatio: AspekDracin = '9:16', opsi: OpsiFinishingDracin = {}): Promise<Buffer> {
  if (!buffers.length) throw new Error('Finishing dracin butuh minimal 1 scene')
  const dir = await tmpdir('arkx-dracin-finishing-')
  try {
    const inputPaths: string[] = []
    for (let i = 0; i < buffers.length; i++) {
      const p = path.join(dir, `scene_${i}.mp4`)
      await fsp.writeFile(p, buffers[i])
      inputPaths.push(p)
    }
    const outPath = path.join(dir, 'dracin-finishing.mp4')
    await gabungVideoDracinDariFile(inputPaths, outPath, aspectRatio, opsi)
    return await fsp.readFile(outPath)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

export interface GabungVideoOpts extends OpsiProsesFfmpeg {
  /** Musik latar dipasang SEKALI di hasil gabungan (kontinu antar-scene). */
  music?: Buffer
  /** Musik latar sebagai file di disk (varian merge worker). */
  musicPath?: string
  musicVolume?: number
  /** Overlay promo showcase dibakar server ke hasil gabungan. */
  overlayPromo?: OverlayPromoShowcaseServer | null
  aspectRatio?: AspekDracin
}

/** Filter musik gabungan: loop, fade in/out, ducking di bawah narator, normalize=0. */
export function filterMusikGabungan(totalDetik: number, volume: number): string {
  const total = Math.max(0.1, totalDetik)
  const vol = Math.min(0.4, Math.max(0.05, volume || 0.16))
  const fadeOutMulai = Math.max(0, total - 2)
  return [
    '[0:a]asplit=2[main][sc]',
    `[1:a]atrim=0:${total.toFixed(3)},volume=${vol.toFixed(2)},afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeOutMulai.toFixed(3)}:d=2[mus]`,
    '[mus][sc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=300[musDuck]',
    '[main][musDuck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]',
  ].join(';')
}

/**
 * Gabung file scene di disk jadi satu MP4 di outputPath (copy dulu,
 * re-encode bila beda codec; musik sekali di gabungan bila ada).
 * Worker merge memakai varian ini: scene diunduh sekuensial ke disk,
 * bukan semua buffer dimuat Promise.all ke memori. Setiap tahap ffmpeg
 * berbatas sisa tenggat merge + signal (abort membunuh proses).
 * Catatan: concat list memakai path absolut ter-quote; nama file
 * dibuat worker sendiri (scene_<i>.mp4 di tmpdir), bukan dari user.
 */
export async function gabungVideoDariFile(
  inputPaths: string[],
  outputPath: string,
  opts: GabungVideoOpts = {},
): Promise<void> {
  if (!inputPaths.length) throw new Error('Gabung video butuh minimal 1 scene')
  const dir = await tmpdir('arkx-animasi-merge-')
  try {
    const listPath = path.join(dir, 'list.txt')
    await fsp.writeFile(listPath, inputPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n') + '\n')
    const overlay = normalisasiOverlayPromoShowcase(opts.overlayPromo)
    const perluFinishing = Boolean(opts.music || opts.musicPath || overlay)
    const rawPath = perluFinishing ? path.join(dir, 'merged-raw.mp4') : outputPath
    const batas = { timeoutMs: opts.timeoutMs ?? 600_000, signal: opts.signal, tenggatPadaMs: opts.tenggatPadaMs }
    try {
      await ffmpeg(['-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,crypto,pipe', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', rawPath], batas)
    } catch (e: any) {
      if (opts.signal?.aborted || e?.nonRetryable) throw e
      // Scene yang belum di-mux bisa beda parameter encoder — gabung ulang
      // dengan decode/encode supaya tetap jadi satu video utuh.
      await ffmpeg([
        '-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,crypto,pipe', '-i', listPath,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', rawPath,
      ], batas)
    }
    if (!perluFinishing) return
    const total = await durasiVideoFile(rawPath, opts)
    // Overlay promo dibakar server (ASS): file unduhan permanen ber-
    // overlay, tidak bergantung ffmpeg.wasm browser yang bisa gagal.
    let overlayPath = ''
    if (overlay) {
      overlayPath = path.join(dir, 'overlay-promo.ass')
      await fsp.writeFile(overlayPath, buatAssOverlayPromoShowcase(overlay, opts.aspectRatio === '16:9' ? '16:9' : '9:16', total), 'utf8')
    }
    const filterVideo = overlayPath ? `[0:v]ass='${escapePathFilter(overlayPath)}'[vout]` : ''
    if (!opts.music && !opts.musicPath) {
      await ffmpeg([
        '-protocol_whitelist', 'file,crypto,pipe', '-i', rawPath,
        '-filter_complex', filterVideo,
        '-map', '[vout]', '-map', '0:a?',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '160k',
        '-movflags', '+faststart', outputPath,
      ], batas)
      return
    }
    // Musik SEKALI di gabungan: kontinu antar-scene (tidak restart tiap
    // 15 detik), fade in/out, ducking sidechain di bawah narator.
    // Overlay (bila ada) dibakar dalam pass yang sama.
    let musicPath = opts.musicPath || ''
    if (!musicPath) {
      musicPath = path.join(dir, 'music')
      await fsp.writeFile(musicPath, opts.music!)
    }
    await ffmpeg([
      '-protocol_whitelist', 'file,crypto,pipe', '-i', rawPath,
      '-stream_loop', '-1', '-protocol_whitelist', 'file,crypto,pipe', '-i', musicPath,
      '-filter_complex', [filterVideo, filterMusikGabungan(total, opts.musicVolume ?? 0.16)].filter(Boolean).join(';'),
      '-map', overlayPath ? '[vout]' : '0:v', '-map', '[aout]',
      '-t', total.toFixed(3),
      ...(overlayPath
        ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p']
        : ['-c:v', 'copy']),
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart', outputPath,
    ], batas)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

/** Gabung beberapa video scene jadi satu MP4 (copy dulu, re-encode bila beda codec).
 *  Varian buffer untuk pemanggil lama/tes; worker merge memakai file. */
export async function gabungVideo(buffers: Buffer[], opts: GabungVideoOpts = {}): Promise<Buffer> {
  if (buffers.length === 1 && !opts.music && !opts.musicPath && !normalisasiOverlayPromoShowcase(opts.overlayPromo)) return buffers[0]
  const dir = await tmpdir('arkx-animasi-merge-')
  try {
    const inputPaths: string[] = []
    for (let i = 0; i < buffers.length; i++) {
      const p = path.join(dir, `scene_${i}.mp4`)
      await fsp.writeFile(p, buffers[i])
      inputPaths.push(p)
    }
    const outPath = path.join(dir, 'merged.mp4')
    await gabungVideoDariFile(inputPaths, outPath, opts)
    return await fsp.readFile(outPath)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}
