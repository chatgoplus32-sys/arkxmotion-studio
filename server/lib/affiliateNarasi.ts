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
 * Gaya POV tangan saja: tidak ada mulut, tapi voiceover tetap
 * diucapkan LANGSUNG oleh Omni Flash 1.2 sebagai audio native dari
 * prompt (revisi 25 Des 2026: TTS overlay terdengar kaku, user minta
 * voiceover natural Omni) — finishing mempertahankan audio asli,
 * TTS hanya fallback bila audio asli nyaris bisu.
 *
 * Jaga-jaga berorang: bila audio asli hasil Omni nyaris bisu (tidak ada
 * track audio / volume sangat rendah / hampir seluruhnya hening), barulah
 * fallback TTS overlay dicampur dan alasannya tercatat — narasi tidak
 * boleh hilang diam-diam. Deteksi ini hanya membuktikan ADA suara yang
 * terdengar, bukan isi ucapannya; audio musik keras tanpa ucapan tidak
 * terdeteksi sebagai gagal (tidak ada transkripsi di jalur ini), jadi
 * ambangnya konservatif supaya ucapan asli yang pelan tidak ditimpa.
 * PENTING: probe harus membaca buffer SEBELUM loudnorm pembersih
 * watermark (-16 LUFS mengangkat audio nyaris bisu melewati ambang,
 * fallback tidak akan pernah terpicu) — pemanggil menangani narasi
 * dulu, baru membersihkan watermark.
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
import { finalizeStudioUsage, pesanBatasStudioAi, reserveStudioUsage, studioGeminiKey } from './studioAi.js'
import { ctaAffiliate, gayaHangerAffiliate, gayaPovAffiliate, targetKataNarasiAffiliate } from '../../shared/affiliatePov.js'

const execFileAsync = promisify(execFile)

/** Suara narasi affiliate: perempuan Indonesia natural, delivery energik. */
export const SUARA_NARASI_AFFILIATE = 'Kore'
export const DELIVERY_NARASI_AFFILIATE = 'energetic'

/**
 * Teks yang diucapkan persis: script + CTA wajib. CTA kosong/salah
 * (bukti live Hanger: field CTA kosong, hanya placeholder UI) selalu
 * dilengkapi "Klik keranjang sekarang jangan sampai habis." supaya prompt dan verifikasi transkrip
 * mengharapkan dialog yang sama. Script yang sudah berakhir CTA itu
 * tidak digandakan; script+CTA sama-sama kosong tetap kosong.
 */
export function teksNarasiAffiliate(script?: string | null, cta?: string | null, durasiDetik?: number): string {
  const scriptRapi = String(script || '').trim()
  const ctaRapi = String(cta || '').trim()
  if (!scriptRapi && !ctaRapi) return ''
  const scriptBersih = scriptRapi.replace(/\s*klik keranjang(?: sekarang(?: jangan sampai habis)?)?[.!?…]?$/i, '').trim()
  if (!scriptBersih) return ctaAffiliate(durasiDetik)
  const scriptTutup = scriptBersih && !/[.!?…]$/.test(scriptBersih) ? `${scriptBersih}.` : scriptBersih
  return [scriptTutup, ctaAffiliate(durasiDetik)].filter(Boolean).join(' ')
}

/**
 * Anggaran kata script+CTA: SATU sumber shared
 * (targetKataNarasiAffiliate — tempo 1,8 kata/detik, deadline
 * 4,5/9/14 dtk). Dulu server menyalin angka sendiri (5 dtk target
 * 10/maks 11) yang mustahil selesai sebelum deadline pada tempo
 * prompt, sehingga dialog dipaksa ngebut/terpotong.
 */
export function targetKataNarasiAffiliateServer(durasiDetik: number): { target: number; maks: number } {
  const { target, maks } = targetKataNarasiAffiliate(durasiDetik)
  return { target, maks }
}
export function maksKataNarasiAffiliateServer(durasiDetik: number): number {
  return targetKataNarasiAffiliateServer(durasiDetik).maks
}
export function hitungKataNarasi(teks: string): number {
  return String(teks || '').trim().split(/\s+/).filter(Boolean).length
}

const KATA_GANTUNG_AKHIR_NARASI = new Set([
  'dengan', 'dan', 'atau', 'untuk', 'yang', 'di', 'ke', 'dari', 'pada',
  'dalam', 'buat', 'agar', 'supaya', 'karena', 'tapi', 'tetapi', 'namun',
  'lebih', 'sangat', 'bisa', 'akan', 'saat', 'ketika', 'kalau',
  'jika', 'seperti', 'sebagai', 'oleh', 'tanpa', 'hingga', 'sampai',
])

export interface NarasiDipangkas { script: string; cta: string; dipangkas: boolean; kata: number; maks: number }

/**
 * Pangkas narasi kepanjangan secara aman: hanya script yang dipotong
 * (kata gantung di ekor dibuang, kalimat ditutup), CTA utuh persis.
 * Null bila CTA sendiri melebihi maks — itu harus ditolak, bukan
 * dipotong diam-diam. Tanpa durasi dikenal tidak ada pemangkasan.
 */
export function pangkasNarasiAman(
  script?: string | null,
  cta?: string | null,
  durasiDetik?: number | null,
): NarasiDipangkas | null {
  const scriptRapi = String(script || '').trim().replace(/\s*klik keranjang(?: sekarang(?: jangan sampai habis)?)?[.!?…]?$/i, '').trim()
  const ctaRapi = scriptRapi ? ctaAffiliate(Number(durasiDetik) || undefined) : String(cta || '').trim()
  if (!durasiDetik || ![5, 10, 15].includes(Number(durasiDetik))) {
    return { script: scriptRapi, cta: ctaRapi, dipangkas: false, kata: hitungKataNarasi(`${scriptRapi} ${ctaRapi}`), maks: 0 }
  }
  const maks = maksKataNarasiAffiliateServer(Number(durasiDetik))
  const kataCta = hitungKataNarasi(ctaRapi)
  if (kataCta > maks) return null
  const kata = hitungKataNarasi(scriptRapi) + kataCta
  if (kata <= maks) return { script: scriptRapi, cta: ctaRapi, dipangkas: false, kata, maks }
  const jatahScript = maks - kataCta
  let kataScript = scriptRapi.split(/\s+/).filter(Boolean).slice(0, jatahScript)
  while (kataScript.length > 1 && KATA_GANTUNG_AKHIR_NARASI.has(
    kataScript[kataScript.length - 1].toLowerCase().replace(/[^a-z-]/g, ''),
  )) kataScript = kataScript.slice(0, -1)
  let scriptBaru = kataScript.join(' ').replace(/[,;:]+$/, '')
  if (scriptBaru && !/[.!?…]$/.test(scriptBaru)) scriptBaru += '.'
  return {
    script: scriptBaru,
    cta: ctaRapi,
    dipangkas: true,
    kata: hitungKataNarasi(scriptBaru) + kataCta,
    maks,
  }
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
  // Satu segmen (segmentasi silence gagal / hanya CTA): tempo lambat
  // saja tidak cukup mengisi durasi, jadi mulai digeser supaya ucapan
  // TETAP selesai di durasi-0,4 dan CTA berada di akhir, bukan selesai
  // di tengah video.
  const mulaiAkhir = n === 1
    ? Math.max(mulai, targetSelesai - bicara / tempo)
    : mulai
  const selesai = mulaiAkhir + bicara / tempo + jeda.reduce((a, b) => a + b, 0)
  const ctaMulai = n === 1
    ? mulaiAkhir
    : mulaiAkhir + segmen.slice(0, -1).reduce((a, d) => a + d / tempo, 0) + jeda.reduce((a, b) => a + b, 0)
  return { tempo, jeda, mulai: mulaiAkhir, selesai, ctaMulai }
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

/**
 * Filter campuran dua voiceover terpisah: [1:a]=script, [2:a]=CTA.
 * CTA adalah input sendiri sehingga posisinya pasti: jeda sebelum CTA
 * menyerap sisa durasi dan CTA selesai di durasi-0,4 — tidak bergantung
 * pada segmentasi silence yang bisa gagal (audit ketat: segmentasi
 * gagal dulu membuat CTA selesai di tengah video).
 */
export function filterCampurNarasiDuaSuara(opts: {
  adaAudioAsli: boolean
  tempo?: number
  mulaiDetik?: number
  jedaSebelumCta?: number
}): string {
  const tempo = Number(opts.tempo)
  const tempoValid = Number.isFinite(tempo) && tempo > 0 ? Math.min(Math.max(tempo, 0.5), 3) : 1
  const atempo = Math.abs(tempoValid - 1) > 0.01 ? `atempo=${tempoValid.toFixed(3)},` : ''
  const mulaiMs = Math.round(Math.max(0, Number(opts.mulaiDetik) || 0) * 1000)
  const adelay = mulaiMs > 0 ? `adelay=${mulaiMs}|${mulaiMs},` : ''
  const jeda = Number(opts.jedaSebelumCta)
  const bagian = [
    `[1:a]${atempo}aformat=sample_rates=48000:channel_layouts=stereo[v0]`,
    `[2:a]${atempo}aformat=sample_rates=48000:channel_layouts=stereo[v1]`,
  ]
  const urutan = ['[v0]']
  if (Number.isFinite(jeda) && jeda > 0.01) {
    bagian.push(`anullsrc=r=48000:cl=stereo,atrim=0:${jeda.toFixed(3)},asetpts=PTS-STARTPTS[p0]`)
    urutan.push('[p0]')
  }
  urutan.push('[v1]')
  bagian.push(`${urutan.join('')}concat=n=${urutan.length}:v=0:a=1,${adelay}loudnorm=I=-16:TP=-1.5:LRA=11,apad[vo]`)
  const vo = bagian.join(';')
  if (!opts.adaAudioAsli) return `${vo};[vo]anull[a]`
  return `[0:a]volume=0.12[bg];${vo};[bg][vo]amix=inputs=2:duration=first:dropout_transition=0[a]`
}

export type ModeNarasiAffiliate = 'pov-omni' | 'berorang-omni'
export type SumberNarasiAffiliate = 'tts' | 'omni' | 'tts-fallback' | 'asli'

export interface HasilNarasiAffiliate {
  buffer: Buffer
  /** Narasi tertangani: TTS dicampur (POV/fallback) atau suara asli Omni
   *  dipertahankan (berorang). false = video asli + reason. */
  applied: boolean
  sumber?: SumberNarasiAffiliate
  reason?: string
  /** Audio Omni terbukti bermasalah (bisu/transkrip anomali): pemanggil
   *  wajib generate ulang otomatis sekali, BUKAN menimpa TTS. Gagal
   *  transkripsi infrastruktur tidak mengisi ini (fail-open). */
  anomali?: boolean
  /** Transkrip mentah audio asli (bila verifikasi transkrip jalan):
   *  pemanggil melog ringkas per attempt supaya anomali cakupan
   *  rendah bisa dibedakan ASR gagal vs audio memang beda dialog
   *  (bukti live 27 Des 2026 Varian44 cakupan 26-28% tanpa transkrip
   *  tersimpan = tidak bisa didiagnosis). */
  transkrip?: string
}

/** Mode narasi dari gaya campaign: POV = voiceover native Omni 1.2
 *  (tanpa TTS overlay), selain itu dialog native Omni 1.2 oleh model
 *  sendiri. Gaya kosong/asing = berorang (semua gaya affiliate selain
 *  POV menampilkan orang). */
export function modeNarasiAffiliate(style?: string | null): ModeNarasiAffiliate {
  return gayaPovAffiliate(style) ? 'pov-omni' : 'berorang-omni'
}

async function probeMedia(file: string): Promise<{ duration: number; hasAudio: boolean }> {
  const { stdout } = await execFileAsync('ffprobe', ['-protocol_whitelist', 'file,crypto,pipe', 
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
      '-v', 'info', '-protocol_whitelist', 'file,crypto,pipe', '-i', file, '-af', 'silencedetect=noise=-38dB:d=0.18', '-f', 'null', '-',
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
export async function campurNarasiKeVideo(video: Buffer, wav: Buffer, wavCta?: Buffer): Promise<Buffer> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'arkx-narasi-'))
  const inFile = path.join(dir, 'in.mp4')
  const voFile = path.join(dir, 'vo.wav')
  const ctaFile = path.join(dir, 'cta.wav')
  const outFile = path.join(dir, 'out.mp4')
  try {
    await fs.promises.writeFile(inFile, video)
    await fs.promises.writeFile(voFile, wav)
    if (wavCta?.length) await fs.promises.writeFile(ctaFile, wavCta)
    const infoVideo = await probeMedia(inFile)
    const infoVo = await probeMedia(voFile)
    // Dua voiceover (script + CTA terpisah): pacing dua segmen pasti,
    // CTA selesai di durasi-0,4 tanpa segmentasi silence.
    if (wavCta?.length) {
      const infoCta = await probeMedia(ctaFile)
      const pacingDua = hitungPacingNarasi([infoVo.duration, infoCta.duration], infoVideo.duration)
      const argsDua = [
        '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile, '-protocol_whitelist', 'file,crypto,pipe', '-i', voFile, '-protocol_whitelist', 'file,crypto,pipe', '-i', ctaFile,
        '-filter_complex', filterCampurNarasiDuaSuara({
          adaAudioAsli: infoVideo.hasAudio,
          tempo: pacingDua.tempo,
          mulaiDetik: pacingDua.mulai,
          jedaSebelumCta: pacingDua.jeda[0] || 0,
        }),
        '-map', '0:v:0', '-map', '[a]',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
        ...(infoVideo.duration > 0 ? ['-t', String(infoVideo.duration)] : []),
        '-movflags', '+faststart',
        outFile,
      ]
      await execFileAsync('ffmpeg', ['-v', 'error', ...argsDua], { timeout: 5 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 })
      const hasilDua = await fs.promises.readFile(outFile)
      if (!hasilDua.length) throw new Error('Hasil campuran narasi kosong')
      return hasilDua
    }
    const segmen = infoVideo.duration > 1
      ? await deteksiSegmenSuara(voFile, infoVo.duration)
      : []
    const pacing = hitungPacingNarasi(
      segmen.length >= 2 ? segmen.map((s) => s.selesai - s.mulai) : [infoVo.duration],
      infoVideo.duration,
    )
    const args = [
      '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile, '-protocol_whitelist', 'file,crypto,pipe', '-i', voFile,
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
    const hasil = await fs.promises.readFile(outFile)
    if (!hasil.length) throw new Error('Hasil campuran narasi kosong')
    return hasil
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

/** Voiceover Gemini TTS untuk satu narasi affiliate (retry 429/503). */
export async function buatVoiceoverAffiliate(userId: number, text: string): Promise<Buffer> {
  const apiKey = studioGeminiKey()
  if (!apiKey) throw new Error('TTS belum dikonfigurasi admin (kunci Gemini AI Studio kosong)')
  // Reservasi kuota atomik SEBELUM upstream (bukan cek-lalu-catat):
  // generate paralel tidak bisa sama-sama lolos melewati cap harian.
  const reservasi = reserveStudioUsage(userId, TTS_MODEL, 'tts')
  if (reservasi.ok === false) {
    throw new Error(`${pesanBatasStudioAi(reservasi.terpakai, reservasi.batas, reservasi.resetAt)} Narasi voiceover dilewati hari ini.`)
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
  finalizeStudioUsage(reservasi.id, TTS_MODEL, res?.status ?? 0, Date.now() - mulai)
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
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'arkx-narasi-probe-'))
  const inFile = path.join(dir, 'in.mp4')
  try {
    await fs.promises.writeFile(inFile, video)
    const info = await probeMedia(inFile)
    if (!info.hasAudio) {
      return { adaAudio: false, durasiDetik: info.duration, meanDb: null, maxDb: null, heningDetik: info.duration }
    }
    let stderr = ''
    try {
      const hasil = await execFileAsync('ffmpeg', [
        '-v', 'info', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile,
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
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}


/** Kata ternormalisasi untuk banding transkrip vs script. */
export function kataNormalAffiliate(teks: string): string[] {
  return String(teks || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean)
}

/**
 * Samakan varian lisan/ASR wajar sebelum banding transkrip ketat:
 * singkatan lisan, dan imbuhan -nya/-mu/-ku panjang dilucuti di
 * KEDUA sisi (transkrip "bahannya/pilihanmu" = script "bahan/
 * pilihan") supaya toleransi ASR tidak mengorbankan keketatan isi.
 */
function kataBandingKetat(teks: string): string[] {
  const peta: Record<string, string> = {
    nggak: 'tidak', enggak: 'tidak', ngga: 'tidak', gak: 'tidak', ga: 'tidak',
    keranjangnya: 'keranjang', kuningnya: 'kuning',
    // Parafrase CTA sangat dekat (bukti live Varian45 attempt 4:
    // "Klik keranjangnya sekarang, jangan sampai kehabisan" ditolak
    // hanya karena kata akhir beda bentuk) — samakan bentuk katanya
    // di kedua sisi; loop/tanpa-CTA tetap ditolak cek lain.
    kehabisan: 'habis', habisan: 'habis', kehabisannya: 'habis',
    bgt: 'banget', udah: 'sudah', aja: 'saja', kalo: 'kalau',
    blm: 'belum', sdh: 'sudah', yg: 'yang', dgn: 'dengan', utk: 'untuk', krn: 'karena',
  }
  return kataNormalAffiliate(teks)
    .flatMap((k) => (peta[k] || k).split('-')).filter(Boolean)
    .map((k) => (k.length >= 7 && /(nya|mu|ku)$/.test(k) && !/^(hanya|punya)$/.test(k)
      ? k.replace(/(nya|mu|ku)$/, '')
      : k))
}

/**
 * Nilai transkrip audio asli vs script+CTA. Null = cocok (suara asli
 * dipertahankan, lip sync utuh). String = alasan penolakan.
 *
 * Mode longgar (bawaan, dipakai Drama Cina): cakupan set >=60%, ekor
 * <=3 kata. Mode KETAT (Affiliate; diperketat lagi 27 Des 2026 atas
 * keluhan Alexander kata-kata masih salah/kacau): kata script yang
 * hilang berurutan maks 2-3 kata (toleransi ASR wajar), hook kata
 * pertama di 2 kata pertama tanpa sapaan karangan, CTA klik
 * keranjang utuh berurutan di akhir (maks 1 kata CTA hilang karena
 * ASR, kata terakhir CTA wajib di ekor), ekor sesudah CTA hanya
 * boleh 1 filler pendek, panjang maks script+3-15%, kata asing di
 * tengah maks 2, tanpa kata sulit/asing/karangan, tanpa pengulangan
 * kata isi/frasa melebihi script. Yang gagal di-generate ulang
 * otomatis oleh pemanggil dengan dialog makin mudah; hasil akhir
 * diterima dengan peringatan jujur (bukan TTS).
 */
export function alasanTranskripAffiliate(
  transkrip: string,
  scriptCta: string,
  opts?: { ketat?: boolean },
): string | null {
  const kataT = kataNormalAffiliate(transkrip)
  const kataS = kataNormalAffiliate(scriptCta)
  if (!kataS.length) return null
  if (kataT.length < 2) return 'transkrip audio asli kosong (musik/suara tanpa ucapan)'
  if (!opts?.ketat) {
    const setT = new Set(kataT)
    const cocok = kataS.filter((k) => setT.has(k)).length
    const cakupan = cocok / kataS.length
    if (cakupan < 0.6) return `transkrip tidak cocok script (cakupan ${Math.round(cakupan * 100)}%)`
    const kataTerakhir = kataS[kataS.length - 1]
    const idxTerakhir = kataT.lastIndexOf(kataTerakhir)
    if (idxTerakhir >= 0 && kataT.length - idxTerakhir - 1 > 3) {
      return `kata anomali ekor sesudah CTA (${kataT.slice(idxTerakhir + 1).join(' ').slice(0, 60)})`
    }
    if (kataT.length > kataS.length * 1.6 + 4) return 'transkrip jauh lebih panjang dari script (improvisasi/anomali)'
    return null
  }
  const t = kataBandingKetat(transkrip)
  const s = kataBandingKetat(scriptCta)
  // Sapaan ditolak di posisi MANA PUN (awal/tengah/akhir), termasuk
  // varian ejaan ASR hallo/helo/hello/haloo/haii dan gabungan
  // "halohalo" — bukti live 27 Des 2026 gaya Pamer Berjalan masih
  // bocor sapaan. Tanpa kecuali isi script: dialog affiliate tidak
  // pernah sah memuat sapaan, jadi kemunculannya selalu anomali.
  const polaSapaan = /^(ha+l+o+|he+l+o+|ha+i+|he+i+|assalamualaikum|selamat|kenalkan|perkenalkan)$/
  const sapaan = t.find((k) => polaSapaan.test(k) || /^(ha+l+o+){2,}$/.test(k))
  if (sapaan) {
    const jumlah = t.filter((k) => polaSapaan.test(k) || /^(ha+l+o+){2,}$/.test(k)).length
    return `sapaan karangan di transkrip (${sapaan}${jumlah > 1 ? ' berulang' : ''})`
  }
  if (!t.slice(0, 2).includes(s[0])) {
    return `hook tidak terucap di awal transkrip (mulai: ${t.slice(0, 4).join(' ')})`
  }
  const frasaCta = (arr: string[]) => arr.filter((k, i) => k === 'klik' && arr[i + 1] === 'keranjang').length
  if (frasaCta(t) > Math.max(1, frasaCta(s))) {
    return 'frasa klik keranjang berulang di transkrip (loop CTA)'
  }
  // Cakupan urutan LCS: kata script yang muncul berurutan di transkrip.
  const dp = new Array(t.length + 1).fill(0)
  for (const ks of s) {
    let prev = 0
    for (let j = 0; j < t.length; j++) {
      const tmp = dp[j + 1]
      dp[j + 1] = ks === t[j] ? prev + 1 : Math.max(dp[j + 1], dp[j])
      prev = tmp
    }
  }
  const cakupan = dp[t.length] / s.length
  const kataHilang = s.length - dp[t.length]
  if (kataHilang > Math.max(2, Math.floor(s.length * 0.15))) {
    return `transkrip tidak cocok script (cakupan urutan ${Math.round(cakupan * 100)}%, ${kataHilang} kata script hilang)`
  }
  if (t.length > s.length + Math.max(3, Math.floor(s.length * 0.15))) return 'transkrip jauh lebih panjang dari script (improvisasi/anomali)'
  const idxTerakhir = t.lastIndexOf(s[s.length - 1])
  const ekor = idxTerakhir >= 0 ? t.slice(idxTerakhir + 1) : []
  if (ekor.length > 1 || (ekor.length === 1 && !/^(ya|nih|tuh|deh)$/.test(ekor[0]))) {
    return `kata anomali ekor sesudah CTA (${ekor.join(' ').slice(0, 60)})`
  }
  const setS = new Set(s)
  const pemicuLoop = t.find((k) => !setS.has(k) && /^(bandingkan|kaget|kuning)$/.test(k))
  if (pemicuLoop) return `kata pemicu loop di transkrip (${pemicuLoop})`
  if (s.includes('keranjang')) {
    // CTA wajib UTUH berurutan di akhir: frasa klik/cek keranjang,
    // lalu kata CTA script berikutnya berurutan (maks 1 hilang
    // karena ASR), kata terakhir CTA di 2 kata terakhir transkrip.
    const idxKlikScript = s.lastIndexOf('klik')
    const kataCta = idxKlikScript >= 0 ? s.slice(idxKlikScript) : ['klik', 'keranjang']
    const idxKeranjang = t.lastIndexOf('keranjang')
    const adaAjakan = idxKeranjang > 0 && ['klik', 'cek'].includes(t[idxKeranjang - 1])
    let cocokCta = 0
    let posisiCta = idxKeranjang >= 0 ? idxKeranjang - 1 : 0
    for (const k of kataCta) {
      const idx = t.indexOf(k, posisiCta)
      if (idx >= 0) { cocokCta++; posisiCta = idx + 1 }
    }
    const kataAkhirCta = kataCta[kataCta.length - 1]
    if (idxKeranjang < t.length * 0.5 || !adaAjakan
      || cocokCta < kataCta.length - 1
      || !t.slice(-2).includes(kataAkhirCta)) {
      return 'CTA klik keranjang tidak terucap utuh di akhir transkrip'
    }
  }
  const terlarang = t.find((k) => !setS.has(k)
    && /^(checkout|outfit|styling|oversize|premium|review|live|link|bio|worth|limited|exclusive|trending|viral|flash|sale|scrolling|swipe|ehm|emm|anu|favorit|fashion|style|order|cart|shop|buy|wear|daily|cozy|trendy|perhatikan|diremehkan|remehkan|dilewatkan|lewatkan|mengejutkan|menentukan|sentuhan|jawab|pilihanmu|sanggup|tenggelam|ternyata|akhir|pembuka|terlihat|merupakan|terdapat|menggunakan|selanjutnya|kelihatan|kejutan|pasangan)$/.test(k))
  if (terlarang) return `kata asing/anomali di transkrip (${terlarang})`
  // Kata di luar script: maks 2 (salah dengar ASR nama varian dsb),
  // filler lisan pendek tidak dihitung.
  const asing = t.filter((k) => k.length >= 3 && !setS.has(k)
    && !/^(ya|nih|tuh|deh|sih|dong|kok|lah|kan)$/.test(k))
  if (asing.length > 2) {
    return `kata asing/anomali di tengah transkrip (${asing.slice(0, 5).join(' ')})`
  }
  if (t.some((k) => !setS.has(k) && k.length >= 3
    && (!/[aiueo]/.test(k) || /[^aiueo]{3,}/.test(k.replace(/ng|ny|kh|sy/g, 'x'))))) {
    return 'bunyi karangan di transkrip (kata tanpa pola bahasa Indonesia)'
  }
  const hitung = (arr: string[]) => {
    const m = new Map<string, number>()
    for (const k of arr) m.set(k, (m.get(k) || 0) + 1)
    return m
  }
  const hitungT = hitung(t)
  const hitungS = hitung(s)
  for (const [k, n] of hitungT) {
    // Kata isi panjang tidak boleh muncul lebih sering dari script;
    // kata 4 huruf diberi toleransi 1x salah dengar ASR.
    const batas = (hitungS.get(k) || 0) + (k.length >= 5 ? 0 : 1)
    // Kata baru di luar script dinilai cek asing/terlarang di atas,
    // bukan pengulangan (1 kata salah dengar ASR ditoleransi).
    if (k.length >= 4 && (hitungS.get(k) || 0) > 0 && n > batas) {
      return `pengulangan kata anomali di transkrip (${k} ${n}x)`
    }
  }
  // Kata yang sama berurutan ("adem adem") adalah loop model, bukan
  // toleransi ASR: toleransi kata pendek lama membiarkannya lolos.
  const pasanganSama = (arr: string[]) => {
    const m = new Map<string, number>()
    for (let i = 0; i + 1 < arr.length; i++) {
      if (arr[i].length >= 3 && arr[i] === arr[i + 1]) m.set(arr[i], (m.get(arr[i]) || 0) + 1)
    }
    return m
  }
  const samaS = pasanganSama(s)
  for (const [k, n] of pasanganSama(t)) {
    // Nama varian seperti "abu abu" sah berurutan di script; yang
    // ditolak hanya pasangan sama MELEBIHI jumlah di script.
    if (n > (samaS.get(k) || 0)) return `pengulangan kata berurutan di transkrip (${k} ${k})`
  }
  const bigramS = hitung(s.slice(0, -1).map((k, i) => `${k} ${s[i + 1]}`))
  const bigramT = hitung(t.slice(0, -1).map((k, i) => `${k} ${t[i + 1]}`))
  for (const [b, n] of bigramT) {
    // Frasa baru sekali bisa lahir dari 1 kata hilang karena ASR
    // ("jangan sampai habis" -> "jangan habis"); yang ditolak frasa
    // yang BERULANG melebihi script (loop).
    if (n > 1 && n > (bigramS.get(b) || 0)) return `pengulangan frasa anomali di transkrip (${b})`
  }
  return null
}

export interface AnomaliEkorSaja { kataDialog: number; kataTotal: number; ekor: string }

/**
 * Anomali HANYA ekor sesudah CTA? Bukti live bulk 27 Des 2026:
 * dialog+CTA terucap utuh lalu Omni mengisi sisa durasi dengan
 * pengulangan klik keranjang/gibberish ("Sini yang pertama.") di
 * semua attempt — prompt tidak bisa menghilangkan ekor dan loop
 * tengah sekaligus (tradeoff tempo). Hasil seperti ini TIDAK perlu
 * generate ulang: ekornya dibisukan di finishing.
 *
 * Syarat ketat: ada awalan transkrip yang berakhir persis kata
 * terakhir CTA dan lolos audit ketat apa adanya (hook, cakupan,
 * CTA utuh, tanpa sapaan/loop tengah/improvisasi). Sisa sesudah
 * awalan itu adalah ekor. Anomali lain mengembalikan null dan
 * tetap ditolak/retry seperti sebelumnya.
 */
export function anomaliEkorSajaAffiliate(transkrip: string, scriptCta: string): AnomaliEkorSaja | null {
  const t = kataBandingKetat(transkrip)
  const s = kataBandingKetat(scriptCta)
  if (!s.length || t.length <= s.length - 2) return null
  const kataAkhir = s[s.length - 1]
  for (let k = Math.max(4, s.length - 2); k < t.length; k++) {
    if (t[k - 1] !== kataAkhir) continue
    const awalan = t.slice(0, k).join(' ')
    if (alasanTranskripAffiliate(awalan, scriptCta, { ketat: true }) === null) {
      return { kataDialog: k, kataTotal: t.length, ekor: t.slice(k).join(' ') }
    }
  }
  return null
}

/**
 * Estimasi detik akhir CTA dari proporsi kata dialog terhadap total
 * kata transkrip, dipetakan ke segmen bicara (silence detection)
 * bila ada, selain itu ke durasi video. Ini hanya titik awal:
 * keamanan potong dibuktikan transkrip ulang sesudah mute, dan
 * titik digeser lebih akhir bila CTA ikut terpotong.
 */
export function estimasiTitikPotongEkor(
  kataDialog: number,
  kataTotal: number,
  segmen: SegmenSuara[],
  durasiDetik: number,
): number | null {
  if (!(kataTotal > 0) || !(durasiDetik > 1) || kataDialog >= kataTotal) return null
  const fraksi = kataDialog / kataTotal
  const bersih = (segmen || []).filter((x) => x.selesai > x.mulai)
  let titik: number
  if (bersih.length) {
    const totalBicara = bersih.reduce((a, x) => a + (x.selesai - x.mulai), 0)
    let target = fraksi * totalBicara
    titik = bersih[bersih.length - 1].selesai
    for (const seg of bersih) {
      const panjang = seg.selesai - seg.mulai
      if (target <= panjang) { titik = seg.mulai + target; break }
      target -= panjang
    }
  } else {
    titik = fraksi * durasiDetik
  }
  // Pad kecil supaya ekor kata terakhir CTA tidak terpotong; titik
  // harus menyisakan ekor nyata dan tidak memakan dialog.
  titik += 0.12
  if (titik < durasiDetik * 0.45 || titik > durasiDetik - 0.25) return null
  return Math.round(titik * 1000) / 1000
}

/** Bisukan audio sesudah titik potong (video utuh, durasi tetap). */
export async function bisukanEkorAudioAffiliate(video: Buffer, titikDetik: number): Promise<Buffer> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'arkx-ekor-'))
  const inFile = path.join(dir, 'in.mp4')
  const outFile = path.join(dir, 'out.mp4')
  try {
    await fs.promises.writeFile(inFile, video)
    const cut = Math.max(0.1, titikDetik)
    const fadeMulai = Math.max(0, cut - 0.08).toFixed(3)
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile,
      '-map', '0:v', '-map', '0:a',
      '-c:v', 'copy',
      '-af', `afade=t=out:st=${fadeMulai}:d=0.08,volume=0:enable='gte(t,${cut.toFixed(3)})'`,
      '-c:a', 'aac', '-b:a', '160k',
      '-movflags', '+faststart', outFile,
    ], { timeout: 5 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 })
    const hasil = await fs.promises.readFile(outFile)
    if (!hasil.length) throw new Error('Hasil bisukan ekor kosong')
    return hasil
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

/**
 * Transkripsikan audio asli video via Gemini flash-lite (audio inline,
 * model yang terbukti lolos audio di kunci server — studioAi.ts).
 * Ekstrak WAV 16k mono dulu. Melempar bila kunci kosong/upstream gagal;
 * pemanggil jatuh ke perilaku lama + reason.
 */
export async function transkripAudioAsliAffiliate(video: Buffer, userId: number): Promise<string> {
  const apiKey = studioGeminiKey()
  if (!apiKey) throw new Error('kunci Gemini kosong')
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'arkx-narasi-stt-'))
  const inFile = path.join(dir, 'in.mp4')
  const wavFile = path.join(dir, 'audio.wav')
  try {
    await fs.promises.writeFile(inFile, video)
    await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile, '-vn', '-ac', '1', '-ar', '16000', wavFile],
      { timeout: 60000, maxBuffer: 4 * 1024 * 1024 })
    const wav = await fs.promises.readFile(wavFile)
    if (!wav.length) throw new Error('ekstrak audio kosong')
    const model = 'gemini-3.1-flash-lite'
    const reservasi = reserveStudioUsage(userId, model, 'transkrip-affiliate')
    if (reservasi.ok === false) throw new Error('batas harian AI Studio tercapai')
    const mulai = Date.now()
    let status = 0
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ parts: [
            { text: 'Transkripsikan persis ucapan Bahasa Indonesia di audio ini. Tulis hanya kata-kata yang terdengar, tanpa penjelasan. Bila tidak ada ucapan manusia (hanya musik/suara alam), jawab kosong.' },
            { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } },
          ] }],
          generationConfig: { temperature: 0 },
        }),
        signal: AbortSignal.timeout(60000),
      })
      status = res.status
      if (!res.ok) throw new Error(`transkripsi gagal (HTTP ${res.status})`)
      const j: any = await res.json().catch(() => null)
      const teks = (j?.candidates?.[0]?.content?.parts || []).map((x: any) => x?.text || '').join(' ').trim()
      return teks
    } finally {
      finalizeStudioUsage(reservasi.id, model, status, Date.now() - mulai)
    }
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

export interface DepsNarasiAffiliate {
  buatVoiceover?: (userId: number, text: string) => Promise<Buffer>
  campur?: (video: Buffer, wav: Buffer, wavCta?: Buffer) => Promise<Buffer>
  probeAudioAsli?: (video: Buffer) => Promise<InfoAudioAsliAffiliate>
  potongAwalHanger?: (video: Buffer) => Promise<Buffer>
  transkripAudioAsli?: (video: Buffer, userId: number) => Promise<string>
  bisukanEkor?: (video: Buffer, titikDetik: number) => Promise<Buffer>
  segmenSuara?: (video: Buffer, durasiDetik: number) => Promise<SegmenSuara[]>
}

/** Detik awal hanger yang dibuang: frame foto referensi bocor ~0,3 dtk. */
export const POTONG_AWAL_HANGER_DETIK = 1.0

/**
 * Potong 0,4 detik pertama video hanger (frame foto referensi/close-up
 * luar ruangan bocor di frame 0, audit live 25 Des 2026) via
 * trim+atrim re-encode. Audio ikut dipotong supaya sinkron; video
 * tanpa audio tetap jalan (atrim opsional lewat probe dulu).
 * Hasil 15 dtk -> ~14,6 dtk.
 */
export async function potongAwalHangerAffiliate(video: Buffer): Promise<Buffer> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'arkx-hanger-trim-'))
  const inFile = path.join(dir, 'in.mp4')
  const outFile = path.join(dir, 'out.mp4')
  try {
    await fs.promises.writeFile(inFile, video)
    const info = await probeMedia(inFile)
    if (!(info.duration > POTONG_AWAL_HANGER_DETIK + 1)) throw new Error(`durasi video ${info.duration} detik terlalu pendek untuk dipotong`)
    const s = POTONG_AWAL_HANGER_DETIK.toFixed(1)
    const filter = info.hasAudio
      ? `[0:v]trim=start=${s},setpts=PTS-STARTPTS[v];[0:a]atrim=start=${s},asetpts=PTS-STARTPTS[a]`
      : `[0:v]trim=start=${s},setpts=PTS-STARTPTS[v]`
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile,
      '-filter_complex', filter,
      '-map', '[v]', ...(info.hasAudio ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '160k'] : []),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', outFile,
    ], { timeout: 5 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 })
    const hasil = await fs.promises.readFile(outFile)
    if (!hasil.length) throw new Error('Hasil potong awal hanger kosong')
    return hasil
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

/**
 * Tangani narasi buffer video affiliate sesuai gaya. Tidak pernah
 * melempar: kegagalan -> buffer asli + applied:false + reason supaya
 * pemanggil mencatatnya (bukan diam).
 *
 * - POV & berorang: suara asli Omni Flash 1.2 dipertahankan apa adanya
 *   (voiceover/dialog native, TANPA TTS overlay sama sekali — keputusan
 *   Alexander 26 Des 2026); audio bermasalah/anomali -> video asli +
 *   peringatan generate ulang di reason, bukan diganti TTS. Probe gagal
 *   -> suara asli dipertahankan
 *   (applied:true, sumber omni, reason mencatat probe gagal) karena
 *   menimpa TTS tanpa bukti bisu akan merusak lip-sync yang diminta.
 */
export async function jaminNarasiAffiliate(
  video: Buffer,
  opts: { userId: number; script?: string | null; cta?: string | null; style?: string | null; mode?: ModeNarasiAffiliate; durationSeconds?: number | null; audioMode?: string | null },
  deps: DepsNarasiAffiliate = {},
): Promise<HasilNarasiAffiliate> {
  // Hanger: buang frame foto referensi bocor dulu, sebelum probe/
  // fallback, supaya semua jalur sesudahnya memakai video bersih.
  // Gagal potong = video asli + reason tercatat, bukan gagal total.
  let catatanPotong = ''
  if (gayaHangerAffiliate(opts.style)) {
    try {
      video = await (deps.potongAwalHanger || potongAwalHangerAffiliate)(video)
      catatanPotong = `frame awal hanger dipotong ${String(POTONG_AWAL_HANGER_DETIK).replace('.', ',')} detik (foto referensi bocor)`
    } catch (e: any) {
      catatanPotong = `potong frame awal hanger gagal (${String(e?.message || e).slice(0, 160)}) — video asli dipakai`
    }
  }
  if (String(opts.audioMode || '').trim() === 'sinematik') return { buffer: video, applied: true, sumber: 'omni', reason: [catatanPotong, 'mode sinematik: musik latar saja, tanpa voiceover/TTS'].filter(Boolean).join('; ') }
  const teks = teksNarasiAffiliate(opts.script, opts.cta, opts.durationSeconds || undefined)
  if (!teks) return { buffer: video, applied: false, sumber: 'asli', reason: [catatanPotong, 'script+CTA kosong — tidak ada narasi untuk diucapkan'].filter(Boolean).join('; ') }
  // Kepanjangan untuk durasinya: pangkas script saja, CTA utuh; CTA
  // sendiri kepanjangan -> tolak jelas (bukan terpotong diam-diam).
  // Penolakan utama tetap di /start & bulk sebelum potong saldo; ini
  // jaring pengaman finishing untuk script lama/resume.
  const rapi = pangkasNarasiAman(opts.script, opts.cta, opts.durationSeconds)
  if (!rapi) {
    return {
      buffer: video, applied: false, sumber: 'asli',
      reason: [catatanPotong, `CTA kepanjangan untuk video ${opts.durationSeconds} detik (maks ${maksKataNarasiAffiliateServer(Number(opts.durationSeconds))} kata termasuk script) — persingkat CTA lalu Retry`].filter(Boolean).join('; '),
    }
  }
  const mode = opts.mode || modeNarasiAffiliate(opts.style)
  const catatanPangkas = [catatanPotong, rapi.dipangkas
    ? `narasi dipangkas aman ke ${rapi.kata}/${rapi.maks} kata (CTA utuh)`
    : ''].filter(Boolean).join('; ')
  try {
    if (mode === 'berorang-omni' || mode === 'pov-omni') {
      let info: InfoAudioAsliAffiliate
      try {
        info = await (deps.probeAudioAsli || probeAudioAsliAffiliate)(video)
      } catch (e: any) {
        return {
          buffer: video,
          applied: true,
          sumber: 'omni',
          reason: [catatanPangkas, `probe audio asli gagal (${String(e?.message || e).slice(0, 160)}) — suara asli Omni dipertahankan tanpa TTS overlay`].filter(Boolean).join('; '),
        }
      }
      const alasan = alasanFallbackTtsAffiliate(info)
      if (alasan) {
        return {
          buffer: video, applied: true, sumber: 'omni', anomali: true,
          reason: [catatanPangkas, `audio Omni 1.2 bermasalah (${alasan}) — TANPA TTS overlay, generate ulang otomatis`].filter(Boolean).join('; '),
        }
      }
      // Volume lolos belum membuktikan isi: transkripsikan dan bandingkan
      // script+CTA. Cocok = suara asli dipertahankan (lip sync utuh).
      // Kosong/tidak cocok/anomali ekor (termasuk musik keras tanpa
      // ucapan) = fallback TTS overlay. Gagal transkripsi = perilaku
      // lama (suara asli) + reason, bukan ditimpa tanpa bukti.
      try {
        const transkrip = await (deps.transkripAudioAsli || transkripAudioAsliAffiliate)(video, opts.userId)
        const dialogPenuh = teksNarasiAffiliate(rapi.script, rapi.cta, opts.durationSeconds || undefined)
        const alasanTranskrip = alasanTranskripAffiliate(transkrip, dialogPenuh, { ketat: true })
        if (!alasanTranskrip) {
          return { buffer: video, applied: true, sumber: 'omni', transkrip, reason: [catatanPangkas, 'transkrip audio asli cocok script+CTA (verifikasi ketat)'].filter(Boolean).join('; ') }
        }
        // Anomali hanya ekor sesudah CTA utuh: bisukan ekornya di
        // finishing, jangan generate ulang. Titik potong diestimasi
        // dari proporsi kata + segmen bicara, lalu DIBUKTIKAN aman
        // dengan transkrip ulang audit ketat; CTA ikut terpotong =
        // geser titik lebih akhir (maks 3 coba). Semua gagal =
        // perilaku lama (anomali, retry pemanggil).
        const ekorSaja = anomaliEkorSajaAffiliate(transkrip, dialogPenuh)
        if (ekorSaja && info.durasiDetik > 1) {
          try {
            const segmen = deps.segmenSuara
              ? await deps.segmenSuara(video, info.durasiDetik)
              : await (async () => {
                  const dirSeg = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'arkx-ekor-seg-'))
                  try {
                    const f = path.join(dirSeg, 'in.mp4')
                    await fs.promises.writeFile(f, video)
                    return await deteksiSegmenSuara(f, info.durasiDetik)
                  } finally {
                    await fs.promises.rm(dirSeg, { recursive: true, force: true })
                  }
                })()
            const titikAwal = estimasiTitikPotongEkor(ekorSaja.kataDialog, ekorSaja.kataTotal, segmen, info.durasiDetik)
            if (titikAwal !== null) {
              for (const geser of [0, 0.35, 0.7]) {
                const titik = titikAwal + geser
                if (titik > info.durasiDetik - 0.2) break
                const dibisukan = await (deps.bisukanEkor || bisukanEkorAudioAffiliate)(video, titik)
                const transkripUlang = await (deps.transkripAudioAsli || transkripAudioAsliAffiliate)(dibisukan, opts.userId)
                if (alasanTranskripAffiliate(transkripUlang, dialogPenuh, { ketat: true }) === null) {
                  return {
                    buffer: dibisukan, applied: true, sumber: 'omni', transkrip: transkripUlang,
                    reason: [catatanPangkas, `ekor sesudah CTA dibisukan di finishing pada detik ${titik.toFixed(2)} (ekor: ${ekorSaja.ekor.slice(0, 60)}) — transkrip ulang cocok script+CTA, tanpa generate ulang`].filter(Boolean).join('; '),
                  }
                }
              }
            }
          } catch {
            // Gagal aman: jatuh ke anomali/retry lama di bawah.
          }
        }
        return {
          buffer: video, applied: true, sumber: 'omni', anomali: true, transkrip,
          reason: [catatanPangkas, `audio Omni 1.2 bermasalah (${alasanTranskrip}) — TANPA TTS overlay, generate ulang otomatis`].filter(Boolean).join('; '),
        }
      } catch (e: any) {
        return {
          buffer: video, applied: true, sumber: 'omni',
          reason: [catatanPangkas, `transkripsi verifikasi gagal (${String(e?.message || e).slice(0, 140)}) — suara asli Omni dipertahankan`].filter(Boolean).join('; '),
        }
      }
    }
    return { buffer: video, applied: true, sumber: 'omni', reason: [catatanPangkas, 'suara asli Omni 1.2 dipertahankan, tanpa TTS'].filter(Boolean).join('; ') }
  } catch (e: any) {
    return { buffer: video, applied: false, sumber: 'asli', reason: [catatanPotong, String(e?.message || e).slice(0, 300)].filter(Boolean).join('; ') }
  }
}
