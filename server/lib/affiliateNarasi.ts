/**
 * Jaminan narasi affiliate BENAR-BENAR terdengar.
 *
 * Akar masalah (live 24 Des 2026): narasi hanya diminta lewat prompt ke
 * model video ("SAY EXACTLY THIS..."). Model bisa mengabaikannya — file
 * hasil punya track audio keras (musik/ambience) tapi tidak ada ucapan
 * script, dan lip-sync pun tidak ada. Loudnorm tidak bisa menciptakan
 * suara yang tidak pernah dihasilkan.
 *
 * Jaminannya: track voiceover TTS (Gemini TTS, infrastruktur yang sama
 * dengan ARKX Animasi) dari script+CTA persis, dicampur di tahap
 * finishing untuk SEMUA gaya affiliate (POV maupun berorang/model
 * berjalan) di jalur satuan + bulk. Audio asli di-ducking keras supaya
 * tidak ada suara dobel bila model kebetulan ikut bicara.
 *
 * Biaya: kunci Gemini server (operator), tercatat di studio_ai_usage dan
 * ikut batas harian AI Studio — sama seperti TTS Animasi. Tarif member
 * tidak berubah.
 *
 * Kegagalan TTS/campur TIDAK menggagalkan video yang sudah dibayar:
 * buffer asli dikembalikan + `applied:false` + reason, pemanggil mencatat
 * di log/status (tidak diam).
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { MAX_TEXT_CHARS, TTS_MODEL, mintaGeminiTts, wavDariJawabanTts } from './geminiTts.js'
import { recordStudioUsage, studioDailyCap, studioGeminiKey, studioUsageToday } from './studioAi.js'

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

export function filterCampurNarasi(opts: { adaAudioAsli: boolean; tempo?: number }): string {
  const tempo = Number(opts.tempo)
  const atempo = Number.isFinite(tempo) && tempo > 1.01
    ? `atempo=${Math.min(tempo, 3).toFixed(3)},`
    : ''
  const vo = `[1:a]${atempo}loudnorm=I=-16:TP=-1.5:LRA=11,apad[vo]`
  if (!opts.adaAudioAsli) return `${vo};[vo]anull[a]`
  return `[0:a]volume=0.12[bg];${vo};[bg][vo]amix=inputs=2:duration=first:dropout_transition=0[a]`
}

export interface HasilNarasiAffiliate {
  buffer: Buffer
  applied: boolean
  reason?: string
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

/**
 * Campur WAV voiceover ke buffer video MP4. Video disalin (copy), audio
 * hasil AAC 160k. Voiceover yang lebih panjang dari video dipercepat
 * (atempo maks 1,6x) supaya kata terakhir tidak terpotong.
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
    const tempo = hitungTempoNarasi(infoVo.duration, infoVideo.duration)
    const args = [
      '-y', '-i', inFile, '-i', voFile,
      '-filter_complex', filterCampurNarasi({ adaAudioAsli: infoVideo.hasAudio, tempo }),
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
  if (studioUsageToday(userId) >= studioDailyCap()) {
    throw new Error('Batas harian AI Studio habis — narasi TTS dilewati hari ini')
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

export interface DepsNarasiAffiliate {
  buatVoiceover?: (userId: number, text: string) => Promise<Buffer>
  campur?: (video: Buffer, wav: Buffer) => Promise<Buffer>
}

/**
 * Jamin narasi terdengar di buffer video affiliate. Tidak pernah melempar:
 * script kosong / TTS gagal / campur gagal -> buffer asli + applied:false
 * + reason supaya pemanggil mencatatnya (bukan diam).
 */
export async function jaminNarasiAffiliate(
  video: Buffer,
  opts: { userId: number; script?: string | null; cta?: string | null },
  deps: DepsNarasiAffiliate = {},
): Promise<HasilNarasiAffiliate> {
  const teks = teksNarasiAffiliate(opts.script, opts.cta)
  if (!teks) return { buffer: video, applied: false, reason: 'script+CTA kosong — tidak ada narasi untuk diucapkan' }
  try {
    const wav = await (deps.buatVoiceover || buatVoiceoverAffiliate)(opts.userId, teks)
    const buffer = await (deps.campur || campurNarasiKeVideo)(video, wav)
    return { buffer, applied: true }
  } catch (e: any) {
    return { buffer: video, applied: false, reason: String(e?.message || e).slice(0, 300) }
  }
}
