/**
 * Narasi affiliate: sumber suara mengikuti gaya.
 *
 * Gaya BERORANG (termasuk model berjalan): dialog diucapkan SENDIRI oleh
 * model Omni Flash 1.2 sebagai audio native dari prompt (blokUcapanAffiliate
 * di shared/affiliatePov.ts) — mulut dan suara satu sumber, lip-sync
 * sinkron. Di tahap finishing audio asli TIDAK ditimpa TTS dan TIDAK
 * di-ducking; loudnorm pembersih watermark tetap menormalkan volumenya.
 * Keluhan Citra 24 Des 2026 15:44 WIB: TTS overlay di atas ucapan model
 * membuat lip-sync jelek karena timing mulut mengikuti ucapan model,
 * sedangkan suara yang terdengar TTS dengan timing berbeda.
 *
 * Gaya POV tangan saja: tidak ada mulut, narasi tetap dijamin track
 * voiceover TTS (Gemini TTS) script+CTA persis dicampur di finishing,
 * audio asli di-ducking supaya tidak dobel.
 *
 * Jaga-jaga berorang: bila audio asli hasil Omni nyaris bisu (tidak ada
 * track audio / volume sangat rendah / hampir seluruhnya hening), barulah
 * fallback TTS overlay dicampur dan alasannya tercatat — narasi tidak
 * boleh hilang diam-diam. Deteksi ini hanya membuktikan ADA suara yang
 * terdengar, bukan isi ucapannya; audio musik keras tanpa ucapan tidak
 * terdeteksi sebagai gagal (tidak ada transkripsi di jalur ini), jadi
 * ambangnya konservatif supaya ucapan asli yang pelan tidak ditimpa.
 *
 * Biaya TTS (POV/fallback): kunci Gemini server (operator), tercatat di
 * studio_ai_usage dan ikut batas harian AI Studio. Tarif member tidak
 * berubah. Kegagalan TTS/campur TIDAK menggagalkan video yang sudah
 * dibayar: buffer asli dikembalikan + applied:false + reason.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { MAX_TEXT_CHARS, TTS_MODEL, mintaGeminiTts, wavDariJawabanTts } from './geminiTts.js'
import { pesanBatasStudioAi, recordStudioUsage, studioGeminiKey, studioQuotaStatus } from './studioAi.js'
import { gayaPovAffiliate } from '../../shared/affiliatePov.js'

const execFileAsync = promisify(execFile)

/** Suara narasi affiliate: perempuan Indonesia natural, delivery energik. */
export const SUARA_NARASI_AFFILIATE = 'Kore'
export const DELIVERY_NARASI_AFFILIATE = 'energetic'

/** Teks yang diucapkan persis: script + CTA (yang kosong dilewati). */
export function teksNarasiAffiliate(script?: string | null, cta?: string | null): string {
  return [String(script || '').trim(), String(cta || '').trim()].filter(Boolean).join(' ')
}

/**
 * Filter campuran: voiceover di depan (loudnorm -16 LUFS), audio asli
 * di-ducking ke ~12% sebagai latar. `tempo` > 1 mempercepat voiceover
 * supaya muat sebelum video berakhir.
 */
/**
 * Tempo voiceover supaya narasi TUNTAS sebelum video berakhir: target
 * selesai 0,3 detik sebelum akhir. Kelengkapan kata menang atas kualitas
 * tempo — anggaran kata script membuat tempo ekstrem praktis tidak terjadi,
 * tapi narasi tidak boleh terpotong di kata terakhir.
 */
export function hitungTempoNarasi(durasiVoiceover: number, durasiVideo: number): number {
  const target = durasiVideo > 1 ? durasiVideo - 0.3 : 0
  if (!(target > 0) || !(durasiVoiceover > target)) return 1
  return durasiVoiceover / target
}

/** Tempo paling lambat yang masih terdengar wajar (bukan slow-motion). */
export const TEMPO_MIN_NARASI = 0.8
/** Jeda antar kalimat biasa paling lama sebelum terasa kosong. */
export const JEDA_MAKS_ANTAR_KALIMAT = 1.0

export interface PacingNarasi {
  tempo: number
  /** Jeda sesudah tiap segmen kecuali segmen terakhir (detik). */
  jeda: number[]
  mulai: number
  selesai: number
  /** Detik mulai segmen terakhir (CTA). */
  ctaMulai: number
}

/**
 * Pacing narasi supaya MENGISI durasi video (revisi 24 Des 2026: narasi
 * 17 kata di video 15 detik selesai ~detik 7, CTA kepagian, separuh
 * video tanpa suara). Kombinasi tiga tuas, tidak ada stretch ekstrem:
 * tempo diperlambat paling jauh 0,8x, jeda antar kalimat didistribusikan
 * (jeda sebelum CTA paling besar supaya CTA jatuh di 2-3 detik
 * terakhir), dan narasi selesai 0,4 detik sebelum video berakhir.
 * Voiceover kepanjangan dipercepat secukupnya supaya kata terakhir
 * tidak terpotong. Segmen = kalimat-kalimat TTS (terakhir = CTA).
 */
export function hitungPacingNarasi(durasiSegmen: number[], durasiVideo: number): PacingNarasi {
  const segmen = (durasiSegmen || []).filter((d) => Number.isFinite(d) && d > 0)
  const bicara = segmen.reduce((a, b) => a + b, 0)
  if (!segmen.length || !(durasiVideo > 1) || !(bicara > 0)) {
    return { tempo: 1, jeda: segmen.slice(1).map(() => 0), mulai: 0, selesai: bicara, ctaMulai: 0 }
  }
  const mulai = Math.min(0.15, durasiVideo * 0.03)
  const targetSelesai = durasiVideo - 0.4
  const jendela = targetSelesai - mulai
  const n = segmen.length
  let tempo: number
  let jeda: number[]
  if (n === 1) {
    tempo = bicara > jendela ? Math.min(bicara / jendela, 2.5) : Math.max(TEMPO_MIN_NARASI, Math.min(1, bicara / jendela))
    jeda = []
  } else if (bicara >= jendela) {
    jeda = segmen.slice(1).map(() => 0.18)
    tempo = Math.min(bicara / Math.max(0.1, jendela - jeda.reduce((a, b) => a + b, 0)), 2.5)
  } else {
    // Perlambat secukupnya (maks 0,8x) menuju ~90% jendela, sisanya jeda.
    tempo = Math.max(TEMPO_MIN_NARASI, Math.min(1, bicara / (jendela * 0.9)))
    const sisa = Math.max(0, jendela - bicara / tempo)
    const bobot = segmen.slice(1).map((_, i) => (i === n - 2 ? 2 : 1))
    const totalBobot = bobot.reduce((a, b) => a + b, 0)
    jeda = bobot.map((b) => (sisa * b) / totalBobot)
    // Jeda antar kalimat biasa dibatasi; kelebihannya pindah ke jeda
    // sebelum CTA (produk tetap ditampilkan, CTA tetap di akhir).
    let kelebihan = 0
    jeda = jeda.map((j, i) => {
      if (i < jeda.length - 1 && j > JEDA_MAKS_ANTAR_KALIMAT) {
        kelebihan += j - JEDA_MAKS_ANTAR_KALIMAT
        return JEDA_MAKS_ANTAR_KALIMAT
      }
      return j
    })
    jeda[jeda.length - 1] += kelebihan
  }
  const selesai = mulai + bicara / tempo + jeda.reduce((a, b) => a + b, 0)
  const ctaMulai = n === 1
    ? mulai
    : mulai + segmen.slice(0, -1).reduce((a, d) => a + d / tempo, 0) + jeda.reduce((a, b) => a + b, 0)
  return { tempo, jeda, mulai, selesai, ctaMulai }
}

export interface SegmenSuara { mulai: number; selesai: number }

/**
 * Segmen bicara dari daftar silence TTS: potong jeda hening antar
 * kalimat supaya jeda pacing bisa disisipkan di antaranya. Segmen
 * sangat pendek (<0,35 dtk, mis. kata terpisah) digabung ke tetangganya.
 */
export function segmenDariSilence(
  silence: SegmenSuara[],
  durasiTotal: number,
): SegmenSuara[] {
  if (!(durasiTotal > 0)) return []
  const hening = (silence || [])
    .filter((s) => Number.isFinite(s.mulai) && Number.isFinite(s.selesai) && s.selesai > s.mulai)
    .sort((a, b) => a.mulai - b.mulai)
  const mentah: SegmenSuara[] = []
  let kursor = 0
  for (const h of hening) {
    if (h.mulai > kursor) mentah.push({ mulai: kursor, selesai: Math.min(h.mulai, durasiTotal) })
    kursor = Math.max(kursor, h.selesai)
  }
  if (kursor < durasiTotal) mentah.push({ mulai: kursor, selesai: durasiTotal })
  const segmen: SegmenSuara[] = []
  for (const s of mentah) {
    const pad = 0.04
    const seg = { mulai: Math.max(0, s.mulai - pad), selesai: Math.min(durasiTotal, s.selesai + pad) }
    if (seg.selesai - seg.mulai < 0.35 && segmen.length) {
      segmen[segmen.length - 1].selesai = seg.selesai
    } else if (seg.selesai > seg.mulai) {
      segmen.push(seg)
    }
  }
  if (segmen.length > 1 && segmen[segmen.length - 1].selesai - segmen[segmen.length - 1].mulai < 0.35) {
    segmen[segmen.length - 2].selesai = segmen[segmen.length - 1].selesai
    segmen.pop()
  }
  const totalBicara = segmen.reduce((a, s) => a + (s.selesai - s.mulai), 0)
  // Deteksi tidak meyakinkan (terlalu banyak potongan / bicara terlalu
  // sedikit): jangan segmentasi, pakai jalur tempo saja.
  if (segmen.length > 8 || totalBicara < durasiTotal * 0.55) return []
  return segmen
}

export function filterCampurNarasi(opts: {
  adaAudioAsli: boolean
  tempo?: number
  mulaiDetik?: number
  segmen?: SegmenSuara[]
  jeda?: number[]
}): string {
  const tempo = Number(opts.tempo)
  const tempoValid = Number.isFinite(tempo) && tempo > 0 ? Math.min(Math.max(tempo, 0.5), 3) : 1
  const atempo = Math.abs(tempoValid - 1) > 0.01 ? `atempo=${tempoValid.toFixed(3)},` : ''
  const mulaiMs = Math.round(Math.max(0, Number(opts.mulaiDetik) || 0) * 1000)
  const adelay = mulaiMs > 0 ? `adelay=${mulaiMs}|${mulaiMs},` : ''
  let vo: string
  const segmen = (opts.segmen || []).filter((s) => s.selesai > s.mulai)
  if (segmen.length >= 2) {
    const jeda = opts.jeda || []
    const pisah = segmen.map((_, i) => `[s${i}]`).join('')
    const bagian: string[] = [`[1:a]asplit=${segmen.length}${pisah}`]
    const urutan: string[] = []
    segmen.forEach((s, i) => {
      bagian.push(`[s${i}]atrim=start=${s.mulai.toFixed(3)}:end=${s.selesai.toFixed(3)},asetpts=PTS-STARTPTS,${atempo}aformat=sample_rates=48000:channel_layouts=stereo[v${i}]`)
      urutan.push(`[v${i}]`)
      const j = Number(jeda[i])
      if (i < segmen.length - 1 && Number.isFinite(j) && j > 0.01) {
        bagian.push(`anullsrc=r=48000:cl=stereo,atrim=0:${j.toFixed(3)},asetpts=PTS-STARTPTS[p${i}]`)
        urutan.push(`[p${i}]`)
      }
    })
    bagian.push(`${urutan.join('')}concat=n=${urutan.length}:v=0:a=1,${adelay}loudnorm=I=-16:TP=-1.5:LRA=11,apad[vo]`)
    vo = bagian.join(';')
  } else {
    vo = `[1:a]${atempo}${adelay}loudnorm=I=-16:TP=-1.5:LRA=11,apad[vo]`
  }
  if (!opts.adaAudioAsli) return `${vo};[vo]anull[a]`
  return `[0:a]volume=0.12[bg];${vo};[bg][vo]amix=inputs=2:duration=first:dropout_transition=0[a]`
}

export type ModeNarasiAffiliate = 'pov-tts' | 'berorang-omni'
export type SumberNarasiAffiliate = 'tts' | 'omni' | 'tts-fallback' | 'asli'

export interface HasilNarasiAffiliate {
  buffer: Buffer
  /** Narasi tertangani: TTS dicampur (POV/fallback) atau suara asli Omni
   *  dipertahankan (berorang). false = video asli + reason. */
  applied: boolean
  sumber?: SumberNarasiAffiliate
  reason?: string
}

/** Mode narasi dari gaya campaign: POV = TTS overlay, selain itu dialog
 *  native Omni 1.2 oleh model sendiri. Gaya kosong/asing = berorang
 *  (semua gaya affiliate selain POV menampilkan orang). */
export function modeNarasiAffiliate(style?: string | null): ModeNarasiAffiliate {
  return gayaPovAffiliate(style) ? 'pov-tts' : 'berorang-omni'
}

async function probeMedia(file: string): Promise<{ duration: number; hasAudio: boolean }> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file,
  ], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 })
  const j = JSON.parse(stdout)
  return {
    duration: Number(j.format?.duration) || 0,
    hasAudio: (j.streams || []).some((s: any) => s.codec_type === 'audio'),
  }
}

/** Deteksi segmen kalimat voiceover dari jeda hening antar kalimat TTS. */
async function deteksiSegmenSuara(file: string, durasiTotal: number): Promise<SegmenSuara[]> {
  try {
    const { stderr } = await execFileAsync('ffmpeg', [
      '-v', 'info', '-i', file, '-af', 'silencedetect=noise=-38dB:d=0.18', '-f', 'null', '-',
    ], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 })
    const silence: SegmenSuara[] = []
    let mulai: number | null = null
    for (const baris of String(stderr).split('\n')) {
      const s = baris.match(/silence_start:\s*([\d.]+)/)
      const e = baris.match(/silence_end:\s*([\d.]+)/)
      if (s) mulai = Number(s[1])
      if (e && mulai !== null) {
        silence.push({ mulai, selesai: Number(e[1]) })
        mulai = null
      }
    }
    if (mulai !== null) silence.push({ mulai, selesai: durasiTotal })
    return segmenDariSilence(silence, durasiTotal)
  } catch {
    return []
  }
}

/**
 * Campur WAV voiceover ke buffer video MP4. Video disalin (copy), audio
 * hasil AAC 160k. Pacing mengisi durasi video: tempo wajar (0,8x-1x
 * untuk memperlambat, dipercepat bila kepanjangan) + jeda antar kalimat
 * hasil deteksi silence, CTA (kalimat terakhir) di dekat akhir, narasi
 * selesai 0,4 detik sebelum video berakhir.
 */
export async function campurNarasiKeVideo(video: Buffer, wav: Buffer): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-narasi-'))
  const inFile = path.join(dir, 'in.mp4')
  const voFile = path.join(dir, 'vo.wav')
  const outFile = path.join(dir, 'out.mp4')
  try {
    fs.writeFileSync(inFile, video)
    fs.writeFileSync(voFile, wav)
    const infoVideo = await probeMedia(inFile)
    const infoVo = await probeMedia(voFile)
    const segmen = infoVideo.duration > 1
      ? await deteksiSegmenSuara(voFile, infoVo.duration)
      : []
    const pacing = hitungPacingNarasi(
      segmen.length >= 2 ? segmen.map((s) => s.selesai - s.mulai) : [infoVo.duration],
      infoVideo.duration,
    )
    const args = [
      '-y', '-i', inFile, '-i', voFile,
      '-filter_complex', filterCampurNarasi({
        adaAudioAsli: infoVideo.hasAudio,
        tempo: pacing.tempo,
        mulaiDetik: pacing.mulai,
        segmen: segmen.length >= 2 ? segmen : undefined,
        jeda: pacing.jeda,
      }),
      '-map', '0:v:0', '-map', '[a]',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
      ...(infoVideo.duration > 0 ? ['-t', String(infoVideo.duration)] : []),
      '-movflags', '+faststart',
      outFile,
    ]
    await execFileAsync('ffmpeg', ['-v', 'error', ...args], { timeout: 5 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 })
    const hasil = fs.readFileSync(outFile)
    if (!hasil.length) throw new Error('Hasil campuran narasi kosong')
    return hasil
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** Voiceover Gemini TTS untuk satu narasi affiliate (retry 429/503). */
export async function buatVoiceoverAffiliate(userId: number, text: string): Promise<Buffer> {
  const apiKey = studioGeminiKey()
  if (!apiKey) throw new Error('TTS belum dikonfigurasi admin (kunci Gemini AI Studio kosong)')
  const kuotaAi = studioQuotaStatus(userId)
  if (kuotaAi.tercapai) {
    throw new Error(`${pesanBatasStudioAi(kuotaAi.terpakai, kuotaAi.batas)} Narasi voiceover dilewati hari ini.`)
  }
  const mulai = Date.now()
  let res: globalThis.Response | null = null
  let galatTerakhir: Error | null = null
  for (let coba = 0; coba < 3; coba++) {
    try {
      res = await mintaGeminiTts(apiKey, {
        text: text.slice(0, MAX_TEXT_CHARS),
        voice: SUARA_NARASI_AFFILIATE,
        delivery: DELIVERY_NARASI_AFFILIATE,
      })
      if (res.status !== 429 && res.status !== 503) break
      galatTerakhir = new Error(`TTS sibuk (HTTP ${res.status})`)
      res = null
    } catch (e: any) {
      galatTerakhir = e instanceof Error ? e : new Error(String(e))
      res = null
    }
    if (coba < 2) await new Promise((r) => setTimeout(r, 1500 * (coba + 1)))
  }
  recordStudioUsage(userId, TTS_MODEL, 'tts', res?.status ?? 0, Date.now() - mulai)
  if (!res) throw galatTerakhir || new Error('TTS tidak menjawab')
  if (!res.ok) throw new Error(`TTS gagal (HTTP ${res.status})`)
  const wav = wavDariJawabanTts(await res.json().catch(() => null))
  if (!wav) throw new Error('TTS tidak mengembalikan audio WAV')
  return wav
}


export interface InfoAudioAsliAffiliate {
  adaAudio: boolean
  durasiDetik: number
  meanDb: number | null
  maxDb: number | null
  /** Total detik hening di bawah -38 dB (silencedetect). */
  heningDetik: number
}

/** Parse keluaran ffmpeg volumedetect+silencedetect jadi info audio. */
export function parseInfoAudioAsliAffiliate(
  stderr: string,
  durasiDetik: number,
  adaAudio: boolean,
): InfoAudioAsliAffiliate {
  const mean = String(stderr).match(/mean_volume:\s*(-?[\d.]+) dB/)
  const max = String(stderr).match(/max_volume:\s*(-?[\d.]+) dB/)
  let hening = 0
  let mulai: number | null = null
  for (const baris of String(stderr).split('\n')) {
    const a = baris.match(/silence_start:\s*([\d.]+)/)
    const b = baris.match(/silence_end:\s*([\d.]+)/)
    if (a) mulai = Number(a[1])
    if (b && mulai !== null) {
      hening += Math.max(0, Number(b[1]) - mulai)
      mulai = null
    }
  }
  if (mulai !== null && durasiDetik > mulai) hening += durasiDetik - mulai
  return {
    adaAudio,
    durasiDetik,
    meanDb: mean ? Number(mean[1]) : null,
    maxDb: max ? Number(max[1]) : null,
    heningDetik: hening,
  }
}

/**
 * Alasan fallback TTS untuk gaya berorang, atau null bila suara asli Omni
 * dipertahankan. Konservatif: hanya audio yang nyaris bisu yang ditimpa,
 * supaya ucapan asli yang pelan (lip-sync sinkron) tidak dikorbankan.
 * Tidak membuktikan isi ucapan — musik keras tanpa dialog lolos deteksi.
 */
export function alasanFallbackTtsAffiliate(info: InfoAudioAsliAffiliate): string | null {
  if (!info.adaAudio) return 'hasil Omni tidak punya track audio'
  if (info.meanDb !== null && info.meanDb <= -45) return `audio asli nyaris bisu (mean ${info.meanDb} dB)`
  if (info.maxDb !== null && info.maxDb <= -28) return `audio asli sangat pelan (max ${info.maxDb} dB)`
  if (info.durasiDetik > 1 && info.heningDetik >= info.durasiDetik * 0.88) {
    return `audio asli hampir seluruhnya hening (${info.heningDetik.toFixed(1)} dari ${info.durasiDetik.toFixed(1)} detik)`
  }
  return null
}

/** Probe audio asli buffer video (ffprobe + volumedetect/silencedetect). */
export async function probeAudioAsliAffiliate(video: Buffer): Promise<InfoAudioAsliAffiliate> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-narasi-probe-'))
  const inFile = path.join(dir, 'in.mp4')
  try {
    fs.writeFileSync(inFile, video)
    const info = await probeMedia(inFile)
    if (!info.hasAudio) {
      return { adaAudio: false, durasiDetik: info.duration, meanDb: null, maxDb: null, heningDetik: info.duration }
    }
    let stderr = ''
    try {
      const hasil = await execFileAsync('ffmpeg', [
        '-v', 'info', '-i', inFile,
        '-af', 'silencedetect=noise=-38dB:d=0.35,volumedetect',
        '-f', 'null', '-',
      ], { timeout: 60000, maxBuffer: 8 * 1024 * 1024 })
      stderr = String(hasil.stderr || '')
    } catch (e: any) {
      stderr = String(e?.stderr || '')
      if (!stderr) throw e
    }
    return parseInfoAudioAsliAffiliate(stderr, info.duration, true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export interface DepsNarasiAffiliate {
  buatVoiceover?: (userId: number, text: string) => Promise<Buffer>
  campur?: (video: Buffer, wav: Buffer) => Promise<Buffer>
  probeAudioAsli?: (video: Buffer) => Promise<InfoAudioAsliAffiliate>
}

/**
 * Tangani narasi buffer video affiliate sesuai gaya. Tidak pernah
 * melempar: kegagalan -> buffer asli + applied:false + reason supaya
 * pemanggil mencatatnya (bukan diam).
 *
 * - POV: TTS overlay script+CTA dicampur, audio asli di-ducking.
 * - Berorang: suara asli Omni 1.2 dipertahankan apa adanya (tanpa TTS,
 *   tanpa ducking) selama terdengar; nyaris bisu -> fallback TTS overlay
 *   + alasan tercatat di reason. Probe gagal -> suara asli dipertahankan
 *   (applied:true, sumber omni, reason mencatat probe gagal) karena
 *   menimpa TTS tanpa bukti bisu akan merusak lip-sync yang diminta.
 */
export async function jaminNarasiAffiliate(
  video: Buffer,
  opts: { userId: number; script?: string | null; cta?: string | null; style?: string | null; mode?: ModeNarasiAffiliate },
  deps: DepsNarasiAffiliate = {},
): Promise<HasilNarasiAffiliate> {
  const teks = teksNarasiAffiliate(opts.script, opts.cta)
  if (!teks) return { buffer: video, applied: false, sumber: 'asli', reason: 'script+CTA kosong — tidak ada narasi untuk diucapkan' }
  const mode = opts.mode || modeNarasiAffiliate(opts.style)
  const campurTts = async (sumber: 'tts' | 'tts-fallback', alasan?: string): Promise<HasilNarasiAffiliate> => {
    const wav = await (deps.buatVoiceover || buatVoiceoverAffiliate)(opts.userId, teks)
    const buffer = await (deps.campur || campurNarasiKeVideo)(video, wav)
    return { buffer, applied: true, sumber, ...(alasan ? { reason: alasan } : {}) }
  }
  try {
    if (mode === 'berorang-omni') {
      let info: InfoAudioAsliAffiliate
      try {
        info = await (deps.probeAudioAsli || probeAudioAsliAffiliate)(video)
      } catch (e: any) {
        return {
          buffer: video,
          applied: true,
          sumber: 'omni',
          reason: `probe audio asli gagal (${String(e?.message || e).slice(0, 160)}) — suara asli Omni dipertahankan tanpa TTS overlay`,
        }
      }
      const alasan = alasanFallbackTtsAffiliate(info)
      if (!alasan) return { buffer: video, applied: true, sumber: 'omni' }
      return await campurTts('tts-fallback', `fallback TTS overlay: ${alasan}`)
    }
    return await campurTts('tts')
  } catch (e: any) {
    return { buffer: video, applied: false, sumber: 'asli', reason: String(e?.message || e).slice(0, 300) }
  }
}
